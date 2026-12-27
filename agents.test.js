'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {coordinate} = require('./agents');
const {newIncident} = require('./investigation');

function scripted(faults, action) {
  const calls = [];
  const ask = async (messages,role,format) => {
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
    if (turn===0 && format?.properties.tool?.enum[0]!=='diagnosis') return {tool:'measure'};
    const myFaults=faults.filter(i=>role==='Capacity'?i<2:i>=2);
    if (turn===1 && myFaults.length) return {tool:'simulate'};
    const label=i=>myFaults.includes(i)?'high':'normal';
    const readings=role==='Capacity'?{workers:label(0),database:label(1)}:
      {payments:label(2),cache:label(3)};
    return {tool:'diagnosis',...readings,summary:'specialist prose'};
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
  assert.deepEqual(result.findings.map(f=>f.reason),['invalid_shape','model_error']);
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

test('service assessments and actions must map to in-scope evidence and passing trials',async()=>{
  const run=newIncident(2);
  async function ask(messages,role) {
    const turn=(messages.length-2)/2;
    const summary='Check the standby route.';
    if(role==='Review') return [{tool:'signals'},{tool:'stress'},
      {tool:'report',action:'Switch payments to the standby route',summary}][turn];
    if(turn===0)return {tool:'measure'};
    if(role==='Dependencies' && turn===1)return {tool:'simulate'};
    return role==='Capacity' ? {tool:'diagnosis',workers:'normal',database:'normal',summary} :
      {tool:'diagnosis',payments:'high',cache:'normal',summary};
  }
  const ok=await coordinate(run,ask);
  assert.deepEqual(ok.findings.map(f=>f.faults),[[],[2]]);
  assert.equal(ok.advisory.action,2);
  for (const action of ['Unknown','Scale checkout to 6 replicas','']) {
    const result=await coordinate(run,async(messages,role)=>{
      const reply=await ask(messages,role);
      return reply.tool==='report'?{...reply,action}:reply;
    });
    assert.equal(result.advisory,undefined);
    assert.equal(result.status,'Review');
    assert.deepEqual(result.state,run.original);
  }
});

test('each specialist sees only its services and both classifications remain possible',async()=>{
  const run=newIncident(1);
  // Worker load rounds to 85% for display, but still exceeds the raw limit.
  run.proposal.before.features=[.850001,1.1,0,.30];
  const {ask}=scripted([0,1],1);
  const formats=[],evidence=[],scopes={};
  const result=await coordinate(run,async(messages,role,format)=>{
    if (format?.properties.tool?.enum[0]==='measure') scopes[role]=JSON.parse(messages[1].content);
    if (format?.properties.workers || format?.properties.cache) {
      formats.push(format);
      evidence.push(JSON.parse(messages.at(-1).content));
    }
    return ask(messages,role);
  });
  assert.deepEqual(scopes,{Capacity:{services:['workers','database']},Dependencies:{services:['payments','cache']}});
  assert.deepEqual(result.findings.map(f=>f.faults),[[0,1],[]]);
  assert.deepEqual(result.findings.map(f=>f.tools),[['measure','simulate'],['measure']]);
  assert.equal(formats.length,2);
  for (const [i,format] of formats.entries()) {
    const keys=evidence[i].readings.map(r=>r.service);
    assert.deepEqual(keys,format.properties.workers?['workers','database']:['payments','cache']);
    assert.deepEqual(format.required,['tool',...keys,'summary']);
    for (const key of keys) assert.deepEqual(format.properties[key].enum,['normal','high']);
  }
  // No other over-limit measurement should be needed to trigger a simulation.
  run.proposal.before.features[1]=.85;
  const edge=await coordinate(run,scripted([0],1).ask);
  assert.deepEqual(edge.findings[0].tools,['measure','simulate']);
});

test('rejects partial, unscoped and incorrect diagnoses without forwarding prose',async()=>{
  const run=newIncident(0);
  const {ask}=scripted([0],0);
  for (const [invalid,reason] of [
    [{workers:'normal'},'signal_mismatch'],[{database:'high'},'signal_mismatch'],
    [{workers:'unknown'},'invalid_shape'],[{cache:'normal'},'invalid_shape'],
    [{summary:'  '},'invalid_summary'],[{summary:'x'.repeat(161)},'invalid_summary'],
    [{tool:'approve'},'tool_order'],[null,'invalid_json']
  ]) {
    let handoff;
    const result=await coordinate(run,async(messages,role,format)=>{
      if(role==='Review') {
        handoff=JSON.parse(messages[1].content);
        throw Error('stop');
      }
      const reply=await ask(messages,role,format);
      if (role!=='Capacity' || reply.tool!=='diagnosis') return reply;
      if (!invalid) throw new SyntaxError('sensitive details');
      return {...reply,...invalid};
    });
    assert.deepEqual(result.findings[0],{name:'Capacity',unavailable:true,reason});
    assert.deepEqual(result.rechecks,{});
    assert.deepEqual(handoff.specialists,[{name:'Dependencies',faults:[]}]);
    assert.equal(result.status,'Review');
    assert.doesNotMatch(JSON.stringify(result),/sensitive details/);
  }
});

test('default retries only the failed action, withholding false alarms and rejected prose', async()=>{
  const {ask}=scripted([1],1);
  let diagnoses=0,reviews=0;
  const result=await coordinate(newIncident(1),async(messages,role,format)=>{
    const reply=await ask(messages,role,format);
    if (role==='Dependencies' && reply.tool==='diagnosis') {
      diagnoses++;
      return {...reply,payments:'high',summary:'false alarm'};
    }
    if (role==='Review' && reply.tool==='report' && ++reviews===1)
      return {...reply,action:0,summary:'bad advice'};
    return reply;
  });
  assert.deepEqual([diagnoses,reviews],[1,2]);
  assert.deepEqual(result.rechecks,{Review:'failed_trial'});
  assert.equal(result.findings[1].reason,'signal_mismatch');
  assert.equal(result.advisory.action,1);
  assert.equal(result.status,'Review');
  assert.doesNotMatch(JSON.stringify(result),/false alarm|bad advice/);
});

test('optional recheck can correct a false alarm and failed action without replaying model text',async()=>{
  const run=newIncident(1);
  const baseline=structuredClone(run);
  const {ask}=scripted([1],1);
  const prompts=[];
  let diagnoses=0,reviews=0;
  const result=await coordinate(run,async(messages,role,format)=>{
    prompts.push(JSON.stringify(messages));
    const reply=await ask(messages,role,format);
    if (role==='Dependencies' && reply.tool==='diagnosis' && ++diagnoses===1)
      return {...reply,payments:'high',summary:'discarded explanation'};
    if (role==='Review' && reply.tool==='report' && ++reviews===1)
      return {...reply,action:0,summary:'discarded explanation'};
    return reply;
  },{recheckSpecialists:true});
  assert.deepEqual(result.rechecks,{Dependencies:'signal_mismatch',Review:'failed_trial'});
  assert.deepEqual([diagnoses,reviews],[2,2]);
  assert.deepEqual(result.findings.map(r=>r.faults),[[1],[]]);
  assert.equal(result.advisory.action,1);
  assert.deepEqual(run,baseline);
  assert.equal(result.status,'Review');
  assert.doesNotMatch(JSON.stringify([prompts,result]),/discarded explanation/);
});

test('persistent contradictions or new tool requests stop after one recheck',async()=>{
  const run=newIncident(4);
  for (const retry of [{tool:'report',action:0,summary:'Still failed'},{tool:'history'}]) {
    const {ask}=scripted([0,2],-1);
    let diagnoses=0,reviews=0;
    const result=await coordinate(run,async(messages,role,format)=>{
      if (role==='Review') {
        reviews++;
        return [{tool:'signals'},{tool:'stress'},{tool:'report',action:2,summary:'Bad choice'},retry][reviews-1];
      }
      const reply=await ask(messages,role,format);
      if(role==='Capacity' && reply.tool==='diagnosis') {
        diagnoses++;
        return {...reply,workers:'normal'};
      }
      return reply;
    },{recheckSpecialists:true});
    assert.deepEqual([diagnoses,reviews],[2,4]);
    assert.deepEqual(result.rechecks,{Capacity:'signal_mismatch',Review:'failed_trial'});
    assert.equal(result.findings[0].unavailable,true);
    assert.equal(result.advisory,undefined);
    assert.equal(result.status,'Escalated');
    assert.deepEqual(result.state,run.original);
  }
});

test('rechecks cover all label pairs with fixed examples independent of the incident', async()=>{
  const examples=[];
  for (const i of [0,1,2]) {
    const {ask}=scripted([i],i);
    let snapshot;
    const result=await coordinate(newIncident(i),async(messages,role,format)=>{
      const reply=await ask(messages,role,format);
      if (role!=='Capacity' || reply.tool!=='diagnosis') return reply;
      if (!snapshot) {
        snapshot=JSON.parse(messages.at(-1).content).readings;
        return {...reply,workers:reply.workers==='normal'?'high':'normal'};
      }
      examples.push(messages);
      return reply;
    },{recheckSpecialists:true});
    assert.deepEqual(result.rechecks,{Capacity:'signal_mismatch'});
    assert.deepEqual(result.findings[0].faults,i<2?[i]:[]);
    const prompt=examples.at(-1);
    const labels=prompt.filter(m=>m.role==='assistant').map(m=>JSON.parse(m.content));
    assert.deepEqual(labels.map(r=>r.workers+'/'+r.database).sort(),
      ['high/high','high/normal','normal/high','normal/normal']);
    assert.deepEqual(prompt.slice(0,-1),examples[0].slice(0,-1));
    assert.deepEqual(JSON.parse(prompt.at(-1).content),
      Object.fromEntries(snapshot.map(r=>[r.service,r.margin])));
  }
});
