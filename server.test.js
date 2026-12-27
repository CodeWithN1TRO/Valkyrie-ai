'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {mkdtempSync,rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {createService} = require('./server');
const {consult,newIncident} = require('./investigation');

async function lab(t,file=':memory:',ask) {
  const {server,token} = createService(file,ask);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const close = async () => {
    if (!server.listening) return;
    server.close();
    await once(server,'close');
  };
  t.after(close);
  const base = 'http://127.0.0.1:'+server.address().port;
  const request = (path, data, headers) => fetch(base+path,{
    method:data?'POST':'GET', body: data ? JSON.stringify(data) : undefined,
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...headers}
  });
  return {request,close};
}

test('API scope, input validation and static files',async t=>{
  const {request}=await lab(t);
  assert.equal((await request('/api/runs',null,{Authorization:''})).status,401);
  assert.equal((await request('/api/runs',null,{Origin:'https://other.example'})).status,403);
  assert.equal((await request('/server.js')).status,404);
  assert.equal((await request('/api/runs',{scenario:-1})).status,400);
  assert.equal((await request('/api/runs',{scenario:1,state:{}})).status,400);
  assert.equal((await request('/api/runs',{scenario:'x'.repeat(3000)})).status,413);
  assert.match(await (await request('/')).text(),/data-mode="server"/);
  for(const f of ['app.js','engine.js','style.css','investigation.js'])
    assert.equal((await request('/'+f)).status,200);
});

test('pending approval survives restart, one concurrent decision wins, memory is reused',async t=>{
  const dir = mkdtempSync(join(tmpdir(),'valkyrie-'));
  const file = join(dir,'test.sqlite');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const first = await lab(t,file);
  const {id,status} = await (await first.request('/api/runs',{scenario:1})).json();
  assert.equal(status,'Review');
  await first.close();
  const {request,close}=await lab(t,file);
  assert.equal((await (await request('/api/runs')).json()).runs[0].id,id);
  assert.equal((await request('/api/runs',{scenario:0})).status,409);
  const action = {id,approve:true,drift:false};
  assert.equal((await request('/api/decision',{...action,id:'different'})).status,409);
  assert.equal((await request('/api/decision',{...action,choice:3})).status,400);
  const results=await Promise.all([request('/api/decision',action),request('/api/decision',action)]);
  assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
  const again = await (await request('/api/runs',{scenario:1})).json();
  assert.match(again.probes.history,/Last verified fix/);
  await close();
});

test('rollback, rejection and compound escalation',async t=>{
  const {request}=await lab(t);
  for(const approve of [true,false]){
    const {id}=await (await request('/api/runs',{scenario:2})).json();
    const next=await (await request('/api/decision',{id,approve,drift:approve})).json();
    assert.equal(next.status,approve?'Rolled back':'Declined');
    assert.deepEqual(next.state,next.original);
  }
  const run=await (await request('/api/runs',{scenario:4})).json();
  assert.equal(run.status,'Escalated');
  assert.equal((await request('/api/decision',{id:run.id,approve:true,drift:false})).status,409);
});

test('a model can inspect evidence but cannot approve',async t=>{
  const replies=[{tool:'signals'},{tool:'history'},{tool:'stress'},
    {tool:'report',action:0,summary:'Worker load is high.'}];
  const {request}=await lab(t,':memory:',async (_,role)=>{
    if (role==='Review') return replies.shift();
    throw Error('Specialist offline');
  });
  const run=await (await request('/api/runs',{scenario:0})).json();
  assert.equal(run.status,'Review');
  assert.deepEqual(run.advisory.tools,['signals','history','stress']);
  assert.deepEqual(run.original,run.state);
});

test('invalid tools, duplicate calls, missing evidence and failed actions are rejected',async()=>{
  const {proposal,probes}=newIncident(0);
  for(const steps of [['approve'],['stress','stress'],['report'],['signals','stress','report']]){
    await assert.rejects(consult(proposal,probes,async()=>({tool:steps.shift(),action:3,summary:'Incorrect advice'})));
  }
});

test('unavailable model falls back to simulation',async t=>{
  const {request}=await lab(t,':memory:',async()=>{throw Error('offline');});
  const run=await (await request('/api/runs',{scenario:3})).json();
  assert.match(run.trace.at(-2)[0],/unavailable/);
  assert.equal(run.proposal.choice.i,3);
  assert.equal(run.status,'Review');
});
