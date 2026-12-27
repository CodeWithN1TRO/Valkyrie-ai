'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {coordinate} = require('./agents');
const {newIncident} = require('./investigation');

function scripted(faults, action) {
  const calls = [];
  const ask = async (messages,role) => {
    calls.push(role);
    const turn = (messages.length-2)/2;
    if (role==='Review') {
      if (turn===0) {
        const input=JSON.parse(messages[1].content);
        assert.deepEqual(input.specialists.flatMap(x=>x.faults),faults);
        assert.ok(!messages[1].content.includes('specialist prose'));
        return {tool:'signals'};
      }
      if (turn===1) return {tool:'stress'};
      return {tool:'report',action,summary:'Checked load tests.'};
    }
    if (turn===0) return {tool:'measure'};
    const myFaults=faults.filter(i=>role==='Capacity'?i<2:i>=2);
    if (turn===1 && myFaults.length) return {tool:'simulate'};
    return {tool:'diagnosis',faults:myFaults,summary:'specialist prose'};
  };
  return {calls,ask};
}

test('coordinator starts both roles before review, handles each single fault', async()=>{
  for (let i=0;i<4;i++) {
    const run=newIncident(i);
    const {calls,ask}=scripted([i],i);
    const result=await coordinate(run,ask);
    assert.deepEqual(calls.slice(0,2),['Capacity','Dependencies']);
    assert.equal(result.advisory.action,i);
    assert.equal(result.findings.filter(f=>f.tools.includes('simulate')).length,1);
    assert.equal(result.status,'Review');
    assert.deepEqual(result.state,run.original);
  }
});

test('two independent faults reach the reviewer without enabling an approval',async()=>{
  const result=await coordinate(newIncident(4),scripted([0,2],-1).ask);
  assert.deepEqual(result.findings.map(f=>f.faults),[[0],[2]]);
  assert.equal(result.advisory.action,-1);
  assert.equal(result.status,'Escalated');
});

test('false evidence, unscoped actions and failed advice cannot change the proposal',async()=>{
  const run=newIncident(2);
  const result=await coordinate(run,async(messages,role)=>{
    if (role==='Review') return {tool:'approve'};
    if (role==='Dependencies') throw Error('timeout');
    return messages.length===2 ? {tool:'measure'} : {tool:'diagnosis',faults:[2],summary:'bad'};
  });
  assert.ok(result.findings.every(f=>f.unavailable));
  assert.equal(result.advisory,undefined);
  assert.equal(result.proposal.choice.i,2);
  assert.equal(result.status,'Review');
});

test('pair search is exhaustive, read-only, and cannot create an approvable action',()=>{
  const {decide,explore}=require('./engine');
  const run=newIncident(4);
  const initial=structuredClone(run);
  const {pairs}=explore(run.original,10);
  assert.equal(pairs.length,6);
  assert.deepEqual(pairs.filter(t=>t.pass).map(t=>t.indices),[[0,2]]);
  assert.equal(explore(run.original,100).pairs.some(t=>t.pass),false);
  assert.deepEqual(run,initial);
  assert.throws(()=>decide(run,true),/closed/);
  assert.throws(()=>explore(run.original,-1),RangeError);
});

test('stress sweep partitions incidents and exposes missed recoveries',()=>{
  const rows=require('./evaluate').evaluate();
  assert.equal(rows.length,6);
  for (const r of rows) {
    assert.equal(r.incidents,125);
    assert.equal(r.recovered+r.failed+r.escalated,r.incidents);
    assert.ok(r.missed<=r.escalated);
  }
  assert.ok(rows[1].missed>0);
  assert.equal(rows[3].failed,0);
  assert.ok(rows[5].failed>0);
});
