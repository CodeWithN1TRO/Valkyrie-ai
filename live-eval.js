'use strict';
// End-to-end model evaluation, with synthetic inputs only. This must not
// count a simulator fallback as a live result.
const assert=require('node:assert/strict');
const {localModel}=require('./server');
const {coordinate}=require('./agents');
const {newIncident,resolveIncident}=require('./investigation');

async function evaluate(model) {
  assert.ok(model,'Set VALKYRIE_MODEL to a model already installed in local Ollama.');
  const ask=localModel(model);
  const rows=[];
  for(const i of [0,1,2,3,4]) {
    const history=i===4?[]:[resolveIncident(newIncident(i),true,i===2)];
    const initial=newIncident(i,history);
    const baseline=structuredClone(initial);
    const started=Date.now();
    const run=await coordinate(initial,ask);
    assert.deepEqual(initial,baseline);
    assert.equal(run.status,baseline.status);
    assert.deepEqual(run.state,baseline.state);
    assert.deepEqual(run.proposal,baseline.proposal);
    assert.deepEqual(run.findings.map(f=>f.name),['Capacity','Dependencies']);
    const specialists=Object.fromEntries(run.findings.map(f=>[f.name,f.unavailable?f.reason:'accepted']));
    const cited=run.evidence.sources.find(s=>s.id===run.brief?.citation);
    if (cited && i<4) {
      assert.ok(run.evidence.direct.includes(cited.service) ||
        (i===3 && cited.id==='DB-02'),'Citation outside the measured fault scope');
      assert.notEqual(cited.id,'PY-02');
    }
    const result={
      scenario:run.name,ms:Date.now()-started,specialists,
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
  const stats={model,cases:rows.length,specialists:rows.reduce((n,r)=>n+r.validSpecialists,0),
    specialistOutcomes,
    cited:rows.filter(r=>r.source).length,reviewed:rows.filter(r=>r.review!==null).length,
    agreements:rows.filter(r=>r.agrees).length};
  console.log('Live evaluation',JSON.stringify(stats));
  assert.ok(stats.cited>0 && stats.reviewed>0 && stats.specialists>0,'Model path unavailable');
  return stats;
}
if (require.main===module) evaluate(process.env.VALKYRIE_MODEL).catch(e=>{
  console.error(e.message);process.exitCode=1;
});
module.exports={evaluate};
