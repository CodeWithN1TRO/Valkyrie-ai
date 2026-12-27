'use strict';
const http = require('node:http');
const {readFileSync, mkdirSync, writeFileSync, renameSync} = require('node:fs');
const {join} = require('node:path');
const {randomBytes} = require('node:crypto');
const {DatabaseSync} = require('node:sqlite');
const {newIncident, resolveIncident} = require('./investigation');
const {telemetry} = require('./telemetry');
const {responseFormat}=require('./research');
const {openMemory,openVectors}=require('./memory');
const {activityFeed}=require('./activity');
const {coordinate} = require('./agents');

const fail = (status, message) => { throw Object.assign(Error(message), {status}); };

async function body(req) {
  if (req.headers['content-type'] !== 'application/json') fail(415, 'Expected JSON');
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 2048) fail(413, 'Request too large');
  }
  let parsed;
  try { parsed = JSON.parse(data); } catch { fail(400, 'Malformed JSON'); }
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') fail(400, 'Expected an object');
  return parsed;
}

function localModel(model) {
  return async (messages,role,format) => {
    const r = await fetch('http://127.0.0.1:11434/api/chat', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({model,messages,stream:false,format:format??responseFormat(messages,role),options:{temperature:0,num_predict:180,num_ctx:4096}}),
      redirect:'error', signal:AbortSignal.timeout(30000)
    });
    if (!r.ok) throw Error('Model unavailable');
    return JSON.parse((await r.json()).message.content);
  };
}

function createService(filename, ask = null) {
  const db = new DatabaseSync(filename);
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, status TEXT NOT NULL, data TEXT NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS single_review ON runs(status) WHERE status='Review';`);
  const recall=openMemory(db);
  const store=openVectors(db);
  const feed=activityFeed();
  const monitor = telemetry();
  const metricsKey = randomBytes(32).toString('hex');
  const token = randomBytes(32).toString('hex');
  const files = new Map(['index.html','engine.js','knowledge.js','vectors.js','forecast.js','investigation.js','map.js','panels.js','app.js','style.css'].map(file =>
    ['/'+file,readFileSync(join(__dirname,file),'utf8')]));
  files.set('/index.html', files.get('/index.html').replace('data-mode="offline"', 'data-mode="server"'));
  const recent = () => db.prepare('SELECT data FROM runs ORDER BY rowid DESC LIMIT 100')
    .all().map(row => JSON.parse(row.data));
  const current = () => db.prepare("SELECT data FROM runs WHERE status='Review'").get();
  let planning = false;
  const server = http.createServer(async (req,res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    function send(code,value) {
      res.writeHead(code,{'Content-Type':'application/json'});
      res.end(JSON.stringify(value));
    }
    try {
      const host = '127.0.0.1:'+server.address().port;
      if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://'+host))
        fail(403,'Local access only');
      const path = req.url === '/' ? '/index.html' : req.url;
      if (req.method === 'GET' && files.has(path)) {
        const type = path.endsWith('html')?'text/html':path.endsWith('css')?'text/css':'text/javascript';
        res.writeHead(200,{'Content-Type':type+'; charset=utf-8'});
        return res.end(files.get(path));
      }
      if (req.method==='GET' && path==='/healthz') return send(200,{ok:true});
      if (req.method==='GET' && path==='/readyz') {
        try {
          db.prepare('SELECT id FROM runs LIMIT 1').get();
          return send(200,{ok:true});
        } catch { return send(503,{ok:false}); }
      }
      if (req.method==='GET' && path==='/metrics') {
        if(req.headers.authorization !== 'Bearer '+metricsKey) fail(401,'Metrics key required');
        res.writeHead(200,{'Content-Type':'text/plain; version=0.0.4; charset=utf-8'});
        return res.end(monitor.prometheus());
      }
      if (req.headers.authorization !== 'Bearer '+token) fail(401,'Open the full link printed by the server.');
      if (req.method==='GET' && path==='/api/telemetry') return send(200,monitor.snapshot());
      if (req.method==='GET' && path==='/api/activity') return feed.subscribe(res);
      if (path==='/api/runs' || path==='/api/decision') {
        const finish=monitor.begin();
        res.once('finish',()=>finish(res.statusCode));
        res.once('close',()=>finish(500));
      }
      if (req.method==='GET' && path==='/api/runs')
        return send(200,{runs:recent(),model:Boolean(ask)});
      if (req.method !== 'POST') fail(404,'Unknown endpoint');
      const input = await body(req);
      if (path==='/api/memory') {
        if (Object.keys(input).length!==1 || typeof input.query!=='string' ||
            !input.query.trim() || input.query.length>200) fail(400,'Enter a search of 1–200 characters.');
        return send(200,{matches:store.search(input.query.trim())});
      }
      if (path==='/api/runs') {
        if (Object.keys(input).length!==1 || !Number.isInteger(input.scenario)
          || input.scenario<0 || input.scenario>4) fail(400,'Invalid scenario');
        if (planning || current()) fail(409,'Finish the active investigation first.');
        planning=true;
        try {
          const initial = newIncident(input.scenario,recall,store.search);
          const onProgress=activity=>feed.send({id:initial.id,name:initial.name,phase:'running',activity});
          const run = ask ? await coordinate(initial,ask,{onProgress}) : initial;
          if (current()) fail(409,'A second investigation is active.');
          db.prepare('INSERT INTO runs VALUES(?,?,?)').run(run.id,run.status,JSON.stringify(run));
          if (ask) feed.send({id:run.id,name:run.name,phase:'complete',activity:run.activity});
          return send(201,run);
        } catch (err) {
          if (ask) feed.send({phase:'failed'});
          throw err;
        } finally { planning=false; }
      }
      if (path==='/api/decision') {
        const {id,approve,drift}=input;
        if (Object.keys(input).length!==3 || typeof id!=='string' ||
            typeof approve!=='boolean' || typeof drift!=='boolean') fail(400,'Expected id, approve and drift');
        const row=current();
        if (!row || JSON.parse(row.data).id!==id) fail(409,'This review is closed or stale.');
        // Recompute from persisted state. Client never supplies an action or trial result.
        const result=resolveIncident(JSON.parse(row.data),approve,drift);
        db.exec('BEGIN IMMEDIATE');
        try {
          const saved=db.prepare("UPDATE runs SET status=?,data=? WHERE id=? AND status='Review'")
            .run(result.status,JSON.stringify(result),id);
          if (!saved.changes) fail(409,'Decision already applied.');
          store.index(result);
          db.exec('COMMIT');
        } catch(err) {
          db.exec('ROLLBACK');
          throw err;
        }
        return send(200,result);
      }
      fail(404,'Unknown endpoint');
    } catch(e) {
      if (!e.status) console.error(e);
      send(e.status||500,{error:e.status?e.message:'Internal server error'});
    }
  });
  server.on('close',()=>db.close());
  return {server,token,metricsKey,closeFeed:feed.close};
}

if (require.main === module) {
  const folder=join(__dirname,'.valkyrie');
  mkdirSync(folder,{recursive:true,mode:0o700});
  const model=process.env.VALKYRIE_MODEL;
  const {server,token,metricsKey,closeFeed}=createService(join(folder,'lab.sqlite'), model ? localModel(model) : null);
  const container=process.env.VALKYRIE_CONTAINER==='1';
  const port=Number(process.env.PORT ?? 8787);
  server.listen(port,container ? '0.0.0.0' : '127.0.0.1',()=>{
    const link='http://127.0.0.1:'+server.address().port+'/#'+token;
    // Generate new local credentials on each start. Container logs stay public-safe.
    for (const [name,value] of [['metrics-key',metricsKey],['operator-url',link]]) {
      const target=join(folder,name);
      const temp=target+'.'+randomBytes(8).toString('hex');
      writeFileSync(temp,value+'\n',{mode:0o600,flag:'wx'});
      renameSync(temp,target);
    }
    if (container) console.log('VALKYRIE ready. Read .valkyrie/operator-url inside the container.');
    else console.log('VALKYRIE • Open this private link in your browser.\n'+link);
  });
  const shutdown=()=>{closeFeed();server.close();};
  process.once('SIGINT',shutdown);
  process.once('SIGTERM',shutdown);
}
module.exports={createService,localModel};
