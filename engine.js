'use strict';
// One tick represents a five-second sample. All state stays in memory.
const actions = [
  'Scale checkout to 6 replicas', 'Restore the 56-slot connection pool',
  'Switch payments to the standby route','Roll back the cache policy'
];
const faults = ['Checkout overload','Pool exhaustion','Payment outage','Cache regression'];
const signals = ['Worker load','Pool usage','Payment loss','Cache misses'];
const normal = {requests:210,replicas:3,pool:56,loss:0,miss:.1};
function inject(i, load=1){
  return {...normal,...[{requests:438},{pool:12},{loss:.38},{miss:.89}][i],
    requests:Math.round((i===0?438:210)*load)};
}
function apply(state,i){
  return {...state,...[{replicas:6},{pool:56},{loss:0},{miss:.1}][i]};
}
function observe(s){
  const load=s.requests/(110*s.replicas);
  const db=s.requests*(.075+.09*s.miss)/s.pool;
  const pressure=Math.max(0,load-.85)+Math.max(0,db-.85);
  const ms=Math.round(65+load*42+db*35+pressure*1500+s.loss*3600+s.miss*650);
  const error=Math.min(100,Math.round((pressure*.4+s.loss)*1000)/10);
  return {ms,error,features:[load,db,s.loss,s.miss]};
}
const healthy = m=>m.ms<350 && m.error<1;
// Reference examples come from a separate workload sweep.
const training=faults.flatMap((_,i)=>Array.from({length:21},(_,j)=>
  ({i,x:observe(inject(i,.8+j*.02)).features})));
function predict(m){
  const ranked=training.map(({x,i})=>({i,d:Math.hypot(...x.map((v,k)=>v-m.features[k]))}))
    .sort((a,b)=>a.d-b.d).slice(0,5);
  return ranked.sort((a,b)=>ranked.filter(r=>r.i===b.i).length-ranked.filter(r=>r.i===a.i).length)[0].i;
}
// Run each experiment against the same immutable incident snapshot.
// Pair searches are explanatory only and never enter the approval path.
function trial(state, indices, increase) {
  const next = indices.reduce((snapshot, index) => apply(snapshot,index), state);
  const after = observe(next);
  const stress = observe({...next, requests:next.requests * (1 + increase / 100)});
  return {indices,action:indices.map(i=>actions[i]).join(' + '),
    after,stress,pass:healthy(after) && healthy(stress)};
}

function explore(state, increase=10) {
  if (!Number.isInteger(increase) || increase<0 || increase>100)
    throw RangeError('Traffic increase must be an integer between 0 and 100');
  const trials = actions.map((_,i)=>({...trial(state,[i],increase),i}));
  const pairs = [];
  if (!trials.some(t=>t.pass)) {
    for (let i=0; i<actions.length; i++) {
      for (let j=i+1; j<actions.length; j++) {
        pairs.push(trial(state,[i,j],increase));
      }
    }
  }
  return {increase,trials,pairs};
}

function plan(state) {
  const before = observe(state);
  if (healthy(before)) return null;
  const hypothesis = predict(before);
  const {trials,pairs} = explore(state);
  const choice = trials.find(t=>t.i===hypothesis && t.pass) || trials.find(t=>t.pass);
  return {before,hypothesis,trials,pairs,choice};
}
function start(state){
  const proposal=plan(state);
  if(!proposal)throw Error('No incident');
  return {state:{...state},proposal,status:proposal.choice?'Review':'Escalated'};
}
function decide(run,approve,drift=false){
  if(run.status!=='Review')throw Error('Decision closed');
  if(!approve)return {...run,status:'Declined'};
  const choice=plan(run.state)?.choice;
  if(!choice||choice.i!==run.proposal.choice.i)throw Error('Stale plan');
  const next=apply(run.state,choice.i);
  if(drift)next.requests*=3;
  const verification=observe(next);
  return {...run,verification,state:healthy(verification)?next:run.state,
    status:healthy(verification)?'Recovered':'Rolled back'};
}
if(typeof module!=='undefined')module.exports={actions,faults,signals,apply,normal,inject,observe,explore,plan,start,decide,healthy};
