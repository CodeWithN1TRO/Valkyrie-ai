'use strict';
const http = require('node:http');
const {readFileSync, mkdirSync} = require('node:fs');
const {join} = require('node:path');
const {randomBytes} = require('node:crypto');
const {DatabaseSync} = require('node:sqlite');
const {newIncident, resolveIncident, consult} = require('./investigation');
const {actions} = require('./engine');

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
  return async messages => {
    const r = await fetch('http://127.0.0.1:11434/api/chat', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({model,messages,stream:false,format:'json',options:{temperature:0,num_predict:240}}),
      redirect:'error', signal:AbortSignal.timeout(15000)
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
  const token = randomBytes(32).toString('hex');
  const files = new Map(['index.html','engine.js','investigation.js','app.js','style.css'].map(file =>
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
      if (req.headers.authorization !== 'Bearer '+token) fail(401,'Open the full link printed by the server.');
      if (req.method==='GET' && path==='/api/runs')
        return send(200,{runs:recent(),model:Boolean(ask)});
      if (req.method !== 'POST') fail(404,'Unknown endpoint');
      const input = await body(req);
      if (path==='/api/runs') {
        if (Object.keys(input).length!==1 || !Number.isInteger(input.scenario)
          || input.scenario<0 || input.scenario>4) fail(400,'Invalid scenario');
        if (planning || current()) fail(409,'Finish the active investigation first.');
        planning=true;
        try {
          const run=newIncident(input.scenario,recent());
          if (ask) {
            try {
              const report = await consult(run.proposal,run.probes,ask);
              run.advisory = report;
              const advice = report.action === -1 ? 'Escalate' : actions[report.action];
              run.trace.splice(-1,0,['Local model · '+report.tools.join(' / '),advice+' — '+report.summary]);
            } catch {
              run.trace.splice(-1,0,['Local model unavailable','Model timed out or returned an invalid report. Using verified simulation only.']);
            }
          }
          if (current()) fail(409,'A second investigation is active.');
          db.prepare('INSERT INTO runs VALUES(?,?,?)').run(run.id,run.status,JSON.stringify(run));
          return send(201,run);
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
        const saved=db.prepare("UPDATE runs SET status=?,data=? WHERE id=? AND status='Review'")
          .run(result.status,JSON.stringify(result),id);
        if (!saved.changes) fail(409,'Decision already applied.');
        return send(200,result);
      }
      fail(404,'Unknown endpoint');
    } catch(e) {
      if (!e.status) console.error(e);
      send(e.status||500,{error:e.status?e.message:'Internal server error'});
    }
  });
  server.on('close',()=>db.close());
  return {server,token};
}

if (require.main === module) {
  const folder=join(__dirname,'.valkyrie');
  mkdirSync(folder,{recursive:true,mode:0o700});
  const model=process.env.VALKYRIE_MODEL;
  const {server,token}=createService(join(folder,'lab.sqlite'), model ? localModel(model) : null);
  server.listen(Number(process.env.PORT||8787),'127.0.0.1',()=>{
    console.log('VALKYRIE • Keep this local link private. Open it in your browser.');
    console.log('http://127.0.0.1:'+server.address().port+'/#'+token);
  });
}
module.exports={createService,localModel};
