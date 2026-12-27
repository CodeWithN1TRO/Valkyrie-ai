'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {once}=require('node:events');
const {DatabaseSync}=require('node:sqlite');
const {randomBytes}=require('node:crypto');
const {createService}=require('./server');
const {users}=require('./accounts');
const {openVectors}=require('./memory');
const {openEmbeddings}=require('./embeddings');
const {newIncident,resolveIncident}=require('./investigation');
const {command,respond}=require('./assistant');

const pass=()=>randomBytes(26).toString('hex');
async function lab(t,roles,transport=null,options={}) {
  const dir=mkdtempSync(join(tmpdir(),'valkyrie-accounts-'));
  const filename=join(dir,'lab.sqlite');
  const db=new DatabaseSync(filename);
  const registry=users(db);
  const passwords={};
  for(const role of roles) await registry.set(role,role,passwords[role]=pass());
  const {server,closeFeed,token}=createService(filename,transport,options);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{closeFeed();server.closeAllConnections();server.close();db.close();rmSync(dir,{recursive:true,force:true});});
  const origin='http://127.0.0.1:'+server.address().port;
  const call=(path,data,session={},extra={})=>fetch(origin+'/api/'+path,{
    method:data?'POST':'GET',body:data?JSON.stringify(data):undefined,
    headers:{Origin:origin,'Content-Type':'application/json',Cookie:session.cookie||'',
      'X-Valkyrie-CSRF':session.csrf||'',...extra}
  });
  async function login(role) {
    const response=await call('login',{username:role,password:passwords[role]});
    assert.equal(response.status,200);
    const header=response.headers.get('set-cookie');
    assert.match(header,/HttpOnly; SameSite=Strict/);
    const body=await response.json();
    assert.equal(body.role,role);
    assert.ok(!JSON.stringify(body).includes(header.split(';')[0].split('=')[1]));
    return {...body,cookie:header.split(';')[0]};
  }
  return {registry,passwords,db,call,login,token};
}

test('accounts replace demo credentials, restrict mutations and persist who made each decision',async t=>{
  const {login,call,token,db,passwords}=await lab(t,['viewer','analyst','operator']);
  assert.equal(token,null);
  assert.equal((await call('runs',null,{}, {Authorization:'Bearer null'})).status,401);
  const viewer=await login('viewer'),analyst=await login('analyst'),operator=await login('operator');
  const rows=db.prepare('SELECT * FROM users').all();
  for(const row of rows) {
    assert.equal(row.digest.length,64);
    assert.ok(!JSON.stringify(row).includes(passwords[row.name]));
  }
  for(const user of [viewer,analyst,operator]) {
    assert.equal((await call('runs',null,user)).status,200);
    assert.equal((await call('memory',{query:'cpu'},user)).status,200);
  }
  assert.equal((await call('runs',{scenario:1},viewer)).status,403);
  assert.equal((await call('runs',{scenario:1},{...operator,csrf:viewer.csrf})).status,403);
  assert.equal((await call('runs',{scenario:1},operator,{Origin:'https://example.org'})).status,403);
  const incident=await (await call('runs',{scenario:1},analyst)).json();
  assert.equal(incident.initiatedBy,'analyst');
  const input={id:incident.id,approve:true,drift:false};
  for(const who of [viewer,analyst]) {
    for(const approve of [false,true])
      assert.equal((await call('decision',{...input,approve},who)).status,403);
  }
  assert.equal((await call('decision',{...input,decidedBy:'viewer'},operator)).status,400);
  const closed=await (await call('decision',input,operator)).json();
  assert.equal(closed.decidedBy,'operator');
  assert.equal(closed.status,'Recovered');
  assert.equal((await call('logout',{},operator)).status,200);
  assert.equal((await call('session',null,operator)).status,401);
  assert.equal((await call('runs',null,viewer)).status,200);
});

test('idle expiry, account rotation, disablement and failed login limits are enforced',async t=>{
  let time=0;
  const {login,call,registry}=await lab(t,['operator'],null,{now:()=>time});
  const first=await login('operator');
  time+=29*60000;
  assert.equal((await call('telemetry',null,first)).status,200);
  time+=60000;
  assert.equal((await call('session',null,first)).status,401);
  const second=await login('operator');
  await registry.set('operator','viewer',pass());
  assert.equal((await call('session',null,second)).status,401);
  registry.disable('operator');
  for(let i=0;i<6;i++) {
    const response=await call('login',{username:'operator',password:'wrong'});
    assert.equal(response.status,i===5?429:401);
  }
  await assert.rejects(registry.set('user','admin',pass()),/role/);
  await assert.rejects(registry.set('user','viewer','short'),/passphrase/);
});

test('revocation during a model call prevents a stale session committing a run',async t=>{
  const gate=Promise.withResolvers(),active=Promise.withResolvers();
  const {registry,call,login,db}=await lab(t,['analyst'],async()=>{
    active.resolve();
    await gate.promise;
    throw Error('offline');
  });
  const session=await login('analyst');
  const pending=call('runs',{scenario:0},session);
  await active.promise;
  registry.disable('analyst');
  gate.resolve();
  assert.equal((await pending).status,401);
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM runs').get().total,0);
});

test('no implicit bootstrap access when account mode is required',async t=>{
  const {call,token}=await lab(t,[],null,{requireAccounts:true});
  assert.equal(token,null);
  assert.equal((await call('runs')).status,401);
  assert.equal((await call('login',{username:'operator',password:'not a password'})).status,401);
});

function fixture(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('CREATE TABLE runs(id TEXT PRIMARY KEY,status TEXT,data TEXT)');
  const store=openVectors(db);
  for(const i of [0,2,2,3]) {
    const run=resolveIncident(newIncident(i),true,false);
    run.trace.push(['Private','never embed prose']);
    db.prepare('INSERT INTO runs VALUES(?,?,?)').run(run.id,run.status,JSON.stringify(run));
    store.index(run);
  }
  return {db,store};
}

test('neural ranker finds out-of-vocabulary matches, keeps domain filters and caches descriptions by model',async t=>{
  const {db,store}=fixture(t);
  const batches=[];
  let model='model-v1';
  const search=openEmbeddings(db,store,{
    identity:async()=>model,embed:async input=>{
      batches.push(input);
      return input.map(s=>/banking|bank|card/i.test(s)?[10,0]:[0,1]);
    }
  });
  const q='bank refused';
  assert.deepEqual(store.search(q),[]);
  const result=await search(q);
  assert.equal(result.method,'neural');
  assert.deepEqual(result.matches.map(m=>m.action),[2,2]);
  assert.deepEqual(batches[0].length,4);
  const limited=await search('bank redis');
  assert.equal(limited.method,'hybrid');
  assert.deepEqual(limited.matches.map(m=>m.action),[3]);
  assert.deepEqual(batches[1],['bank redis']);
  assert.equal((await search(newIncident(4).proposal.before)).matches.length,3);
  model='model-v2';
  await search(q);
  assert.equal(batches.at(-1).length,4);
  const cache=db.prepare('SELECT * FROM neural_cache').all();
  assert.equal(cache.length,6);
  assert.doesNotMatch(JSON.stringify(cache),/bank refused|never embed prose/);
  assert.doesNotMatch(JSON.stringify(batches),/never embed prose/);
});

test('unavailable, inconsistent or invalid neural output always falls back to concept search',async t=>{
  const {db,store}=fixture(t);
  for (const response of [null,[],[[1],[1],[1],[0]],[[1],[1],[1],[NaN]],[[1],[1],[1],[1,1]]]) {
    const search=openEmbeddings(db,store,{identity:async()=>'provider',embed:async()=>response});
    assert.deepEqual(await search('cards'),{method:'fallback',matches:store.search('cards')});
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM neural_cache').get().n,0);
});

test('voice and text commands only inspect evidence, including searches and bounded forecasts',async()=>{
  for(const q of ['Approve recovery','run incident','please decline it','apply the fix','launch','start now','delete logs'])
    assert.equal(command(q).type,'blocked');
  assert.deepEqual(command('Forecast at 8%?'),{type:'forecast',growth:8});
  assert.equal(command('Predict at 200%').type,'range');
  const run=newIncident(0),initial=structuredClone(run);
  const context={run,search:async q=>({matches:q==='cards'?[]:null}),forecast:n=>String(n)};
  assert.match(await respond('recovery plan',context),/Pending operator/);
  assert.match(await respond('Find cards',context),/No verified/);
  assert.equal(await respond('Forecast at 12 percent',context),'12');
  assert.deepEqual(run,initial);
});
