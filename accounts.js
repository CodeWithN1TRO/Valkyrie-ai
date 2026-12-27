'use strict';

const {randomBytes,scrypt,timingSafeEqual}=require('node:crypto');
const {promisify}=require('node:util');
const derive=promisify(scrypt);
const {DatabaseSync}=require('node:sqlite');
const roles=['viewer','analyst','operator'];
const lifetime=8*60*60*1000;
const idle=30*60*1000;
const secret=()=>randomBytes(32).toString('hex');
const nameOf=name=>typeof name==='string'?name.trim().toLowerCase():'';
const validName=name=>/^[a-z0-9][a-z0-9_.-]{1,47}$/.test(name);
const hash=(password,salt)=>derive(password,salt,64,{N:131072,r:8,p:1,maxmem:192*1024*1024});

function users(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS users(
    name TEXT PRIMARY KEY, role TEXT NOT NULL, salt TEXT NOT NULL, digest BLOB NOT NULL,
    revision TEXT NOT NULL, disabled INTEGER NOT NULL DEFAULT 0)`);
  const get=db.prepare('SELECT * FROM users WHERE name=?');
  async function set(raw,role,password) {
    const name=nameOf(raw);
    if (!validName(name) || !roles.includes(role)) throw Error('Use a valid username and role.');
    if (typeof password!=='string' || password.length<15 || password.length>256)
      throw Error('Use 15 to 256 characters for the passphrase.');
    const salt=secret();
    const digest=await hash(password,salt);
    db.prepare('INSERT OR REPLACE INTO users(name,role,salt,digest,revision) VALUES(?,?,?,?,?)')
      .run(name,role,salt,digest,secret());
  }
  function disable(raw) {
    if (!db.prepare('UPDATE users SET disabled=1,revision=? WHERE name=?').run(secret(),nameOf(raw)).changes)
      throw Error('Unknown account.');
  }
  return {get:name=>get.get(name),set,disable,
    configured:()=>Boolean(db.prepare('SELECT 1 FROM users LIMIT 1').get())};
}

function access(db,{requireAccounts=false,secure=false,now=Date.now}={}) {
  const registry=users(db);
  const enabled=requireAccounts || registry.configured();
  const token=enabled?null:secret();
  const sessions=new Map(),attempts=new Map();
  const fakeSalt=secret();
  let checking=false;
  const cookieName=req=>(secure?'__Host-':'')+'valkyrie_'+req.socket.localPort;
  function setCookie(req,res,id) {
    res.setHeader('Set-Cookie',cookieName(req)+'='+id+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+
      (id?lifetime/1000:0)+(secure?'; Secure':''));
  }
  function revoke(session) {
    sessions.delete(session.id);
    for(const stream of session.streams) stream.end();
  }
  function valid(session) {
    if(!session) return false;
    if(!enabled) return !registry.configured();
    const user=registry.get(session.name);
    if(!sessions.has(session.id) || now()>=session.expires || now()-session.last>=idle ||
        !user || user.disabled || user.revision!==session.revision || user.role!==session.role) {
      revoke(session);
      return false;
    }
    return true;
  }
  function identify(req) {
    if (!enabled) return req.headers.authorization==='Bearer '+token && !registry.configured()?
      {name:'local',role:'operator'}:null;
    const prefix=cookieName(req)+'=';
    const id=req.headers.cookie?.split(/;\s*/).find(c=>c.startsWith(prefix))?.slice(prefix.length);
    const session=sessions.get(id);
    return valid(session)?session:null;
  }
  function info({name,role,csrf,expires}) {return {name,role,csrf,expires};}
  async function login(req,res,input,fail) {
    const name=nameOf(input.username);
    if(!validName(name)||typeof input.password!=='string'||input.password.length>256||
        Object.keys(input).length!==2) fail(401,'Sign-in failed.');
    for(const [key,bucket] of attempts) if(now()>=bucket.until) attempts.delete(key);
    // A short per-user limit and a process-wide budget bound work on this local server.
    if(checking || attempts.get(name)?.count>=5 || attempts.get('*')?.count>=30)
      fail(429,'Sign-in paused. Try again in a minute.');
    for(const key of [name,'*']) {
      const bucket=attempts.get(key)||{count:0,until:now()+60000};
      bucket.count++;
      attempts.set(key,bucket);
    }
    checking=true;
    let result;
    const account=registry.get(name);
    try {result=await hash(input.password,account?.salt??fakeSalt);}
    finally {checking=false;}
    const matched=timingSafeEqual(result,account?.digest??Buffer.alloc(64));
    if(!matched || !account || account.disabled || !roles.includes(account.role) ||
       registry.get(name)?.revision!==account.revision) fail(401,'Sign-in failed.');
    attempts.delete(name);
    const old=identify(req);
    if(old) revoke(old);
    for(const session of sessions.values()) valid(session);
    if(sessions.size>=128) revoke(sessions.values().next().value);
    const session={id:secret(),name,role:account.role,revision:account.revision,csrf:secret(),
      expires:now()+lifetime,last:now(),streams:new Set()};
    sessions.set(session.id,session);
    setCookie(req,res,session.id);
    return info(session);
  }
  function logout(req,res,session) {
    revoke(session);
    setCookie(req,res,'');
  }
  function watch(session,res) {
    if(!enabled) return;
    session.streams.add(res);
    const check=setInterval(()=>valid(session),5000);
    check.unref();
    res.on('close',()=>{session.streams.delete(res);clearInterval(check);});
  }
  return {enabled,token,login,identify,valid,info,logout,watch,
    touch:session=>{session.last=now();}};
}

async function cli() {
  const {join}=require('node:path');
  const {mkdirSync}=require('node:fs');
  const [command,name,role]=process.argv.slice(2);
  if (!validName(nameOf(name)) || !['set','disable'].includes(command) ||
      (command==='set'?!roles.includes(role):role!==undefined) || process.argv.length>5)
    throw Error('Use node accounts.js set NAME viewer|analyst|operator or node accounts.js disable NAME');
  const folder=join(__dirname,'.valkyrie');
  mkdirSync(folder,{recursive:true,mode:0o700});
  const db=new DatabaseSync(join(folder,'lab.sqlite'));
  try {
    const registry=users(db);
    if(command==='disable') registry.disable(name);
    else {
      const {createInterface}=require('node:readline/promises');
      const {Writable}=require('node:stream');
      const terminal=Boolean(process.stdin.isTTY);
      const input=createInterface({input:process.stdin,terminal,historySize:0,
        output:new Writable({write(_chunk,_encoding,done){done();}})});
      let password;
      try {
        if(terminal) process.stderr.write('Passphrase (15–256 characters, hidden)\n');
        password=await input.question('');
        if(terminal) {
          process.stderr.write('Repeat passphrase\n');
          if(password!==await input.question('')) throw Error('Passphrases differ.');
        }
      } finally {input.close();}
      await registry.set(name,role,password);
    }
    console.log('Account updated. Restart the server after creating the first account.');
  } finally {db.close();}
}
if(require.main===module) cli().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={users,access};
