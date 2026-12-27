const assert=require('node:assert/strict');
const {normal,inject,observe,plan,start,decide,healthy}=require('./engine');
assert.equal(plan(normal),null);
let count=0;
for(let i=0;i<4;i++)for(const load of [.91,.97,1.03,1.07]){
  const state=inject(i,load), run=start(state);
  assert.equal(run.proposal.hypothesis,i);
  assert.equal(run.proposal.choice.i,i);
  const success=decide(run,true);
  assert(healthy(observe(success.state)));
  assert.throws(()=>decide(success,true));
  assert.equal(decide(run,false).status,'Declined');
  const rollback=decide(run,true,true);
  assert.equal(rollback.status,'Rolled back');
  assert.deepEqual(rollback.state,state);
  count++;
}
assert.equal(start({...inject(0),loss:.5}).status,'Escalated');
assert.throws(()=>decide({...start(inject(0)),state:inject(1)},true));
console.log(count,'synthetic scenarios passed, including rollback and rejection. Healthy, stale and compound checks passed.');
