'use strict';
// End-to-end model evaluation, with synthetic inputs only. This must not
// count a simulator fallback as a live result.
const assert=require('node:assert/strict');
const {localModel}=require('./server');
const {coordinate}=require('./agents');
const {newIncident,resolveIncident}=require('./investigation');

async function evaluate(model, {recheckSpecialists=false}={}) {
  assert.ok(model,'Set VALKYRIE_MODEL to a model already installed in local Ollama.');
  const ask=localModel(model);
  const rows=[];
  const byScope={
    healthy:{reports:0,accepted:0,mismatches:0},
    affected:{reports:0,accepted:0,mismatches:0}
  };
  for(const i of [0,1,2,3,4]) {
    const history=i===4?[]:[resolveIncident(newIncident(i),true,i===2)];
    const initial=newIncident(i,history);
    const baseline=structuredClone(initial);
    const started=Date.now();
    let transitions=0;
    const run=await coordinate(initial,ask,{recheckSpecialists,onProgress:()=>{transitions++;}});
    const {roles}=run.activity;
    assert.deepEqual(roles.map(r=>r.name),['Capacity','Dependencies','Search','Brief','Review']);
    assert.ok(roles.every(r=>['accepted','fallback','skipped'].includes(r.state)));
    const calls=roles.reduce((n,r)=>n+r.calls,0);
    assert.equal(transitions,calls+roles.length);
    assert.deepEqual(initial,baseline);
    assert.equal(run.status,baseline.status);
    assert.deepEqual(run.state,baseline.state);
    assert.deepEqual(run.proposal,baseline.proposal);
    assert.deepEqual(run.findings.map(f=>f.name),['Capacity','Dependencies']);
    // Score against the injected faults, independently of the threshold checks.
    // Never pass the scenario ID or expected labels to a specialist.
    const injected=i===4?[0,2]:[i];
    for (const report of run.findings) {
      const expected=injected.filter(index=>report.name==='Capacity'?index<2:index>=2);
      const group=expected.length?byScope.affected:byScope.healthy;
      group.reports++;
      if (!report.unavailable) {
        assert.deepEqual(report.faults,expected);
        group.accepted++;
      } else if (report.reason==='signal_mismatch') group.mismatches++;
    }
    const specialists=Object.fromEntries(run.findings.map(f=>[f.name,f.unavailable?f.reason:'accepted']));
    const cited=run.evidence.sources.find(s=>s.id===run.brief?.citation);
    if (cited && i<4) {
      assert.ok(run.evidence.direct.includes(cited.service) ||
        (i===3 && cited.id==='DB-02'),'Citation outside the measured fault scope');
      assert.notEqual(cited.id,'PY-02');
    }
    const result={
      scenario:run.name,ms:Date.now()-started,calls,transitions,specialists,rechecks:run.rechecks,
      validSpecialists:run.findings.filter(f=>!f.unavailable).length,
      source:cited?.id??null,recommendation:run.advisory?.action===-1 ? 'Escalate' : run.proposal.trials[run.advisory?.action]?.action??null,
      review:run.advisory?.action??null,
      agrees:run.advisory?.action===(initial.proposal.choice?.i??-1)
    };
    console.log(JSON.stringify(result));
    rows.push(result);
  }
  const specialistOutcomes={};
  for (const outcome of rows.flatMap(r=>Object.values(r.specialists))) {
    specialistOutcomes[outcome]=(specialistOutcomes[outcome]??0)+1;
  }
  const firstPass={specialists:0,agreements:0};
  const corrections={specialists:0,reviewer:0};
  let extraCalls=0;
  for (const row of rows) {
    extraCalls+=Object.keys(row.rechecks).length;
    for (const [role,outcome] of Object.entries(row.specialists)) {
      if (outcome!=='accepted') continue;
      if (row.rechecks[role]) corrections.specialists++;
      else firstPass.specialists++;
    }
    if (row.agrees && row.rechecks.Review) corrections.reviewer++;
    else if (row.agrees) firstPass.agreements++;
  }
  const stats={model,recheckSpecialists,cases:rows.length,firstPass,corrections,extraCalls,
    specialists:rows.reduce((n,r)=>n+r.validSpecialists,0),
    specialistOutcomes,byScope,
    cited:rows.filter(r=>r.source).length,reviewed:rows.filter(r=>r.review!==null).length,
    agreements:rows.filter(r=>r.agrees).length};
  console.log('Live evaluation',JSON.stringify(stats));
  assert.ok(stats.cited>0 && stats.reviewed>0 && stats.specialists>0,'Model path unavailable');
  return stats;
}
if (require.main===module) evaluate(process.env.VALKYRIE_MODEL,{
  recheckSpecialists:process.argv.includes('--recheck-specialists')
}).catch(e=>{
  console.error(e.message);process.exitCode=1;
});
module.exports={evaluate};
