'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {newIncident,resolveIncident}=require('./investigation');
const {openMemory}=require('./memory');
const {impact,search,recall}=require('./knowledge');
const {research}=require('./research');
const {coordinate}=require('./agents');

test('impact follows callers transitively and excludes unrelated dependencies',()=>{
  const db=impact(newIncident(1).proposal.before.features);
  assert.deepEqual(db.direct,['database']);
  assert.deepEqual(db.affected.sort(),['cache','checkout','database','workers']);
  const combined=newIncident(4).evidence;
  assert.deepEqual(combined.direct,['workers','payments']);
  assert.equal(combined.sources[0].id,'CO-02');
  assert.deepEqual(impact([0,0,0,0]).affected,[]);
});

test('ranked runbooks have no result for unknown terms and cover all injected signals',()=>{
  const inputs=['worker saturation','connection pool','payment loss','cache policy'];
  for(const [i,key] of ['WK-01','DB-01','PY-01','CA-01'].entries()){
    const run=newIncident(i);
    assert.equal(run.evidence.sources[0].id,key);
    assert.equal(search(inputs[i],run.proposal.before.features)[0].id,key);
    assert.deepEqual(search('unrelatedxyz',run.proposal.before.features),[]);
  }
});

test('indexed recall includes old runs before the UI window, filters noise and bounds examples',t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('CREATE TABLE runs(id TEXT PRIMARY KEY,status TEXT,data TEXT)');
  const history=[];
  function insert(r) {
    history.unshift(r);
    db.prepare('INSERT INTO runs VALUES (?,?,?)').run(r.id,r.status,JSON.stringify(r));
  }
  insert(resolveIncident(newIncident(0),true));
  for(let i=0;i<105;i++) insert(resolveIncident(newIncident(3),true));
  const read=openMemory(db);
  assert.equal(newIncident(0,read).outcomes.recovered,1);
  insert(resolveIncident(newIncident(0),false));
  for(let i=0;i<4;i++)insert(resolveIncident(newIncident(0),true,true));
  assert.deepEqual(read(0),recall(history,0));
  assert.equal(read(0).rolledBack,4);
  assert.equal(read(0).recent.length,3);
  assert.equal(read(3).recovered,105);
  assert.deepEqual(read(1).recent,[]);
});

test('retrieval rejects invented citations and sends only bounded documents to the reviewer',async()=>{
  const run=newIncident(3);
  await assert.rejects(research(run,async(_,role)=>role==='Search'?{query:'cache policy'}:
    {citation:'made-up',summary:'bad'}),/citation/);
  let handoff;
  const result=await coordinate(run,async(messages,role)=>{
    if(role==='Search') return {query:'cache reads'};
    if(role==='Brief') return {citation:'CA-01',summary:'Private model prose'};
    if(role==='Review') handoff=messages[1].content;
    throw Error('Offline');
  });
  assert.equal(result.brief.citation,'CA-01');
  assert.ok(handoff.includes('CA-01'));
  assert.ok(!handoff.includes(result.brief.summary));
  assert.equal(result.status,'Review');
});
