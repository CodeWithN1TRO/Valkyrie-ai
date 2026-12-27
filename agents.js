'use strict';

// A specialist can inspect only its own subsystem and run simulated trials.
// Its finding is accepted only if it matches a measured threshold violation.
const {actions, faults} = require('./engine');
const {research,dossier}=require('./research');
const {limits}=require('./knowledge');
const {consult} = require('./investigation');
const roles = [
  {name:'Capacity', scope:[0,1], metric:'worker utilization and connection pool saturation'},
  {name:'Dependencies', scope:[2,3], metric:'payment loss and cache misses'}
];

async function specialist(role, run, ask) {
  const {before, trials} = run.proposal;
  const readings = role.scope.map(i => ({
    index:i, fault:faults[i], observed:Math.round(before.features[i]*10000), threshold:limits[i]*10000
  }));
  const expected = role.scope.filter(i=>before.features[i]>limits[i]);
  const messages = [
    {role:'system',content:'You investigate '+role.metric+'. Use one JSON object per turn. '+
      'Request measurements, then simulations if needed. '+
      'For diagnosis, select the name of the fault whose observed value exceeds its threshold. Explain in one short sentence. '+
      'If neither exceeds its threshold choose Normal. If both exceed, choose Both. Ignore the other subsystems. '+
      'Your role is advisory and cannot change state.'},
    {role:'user',content:JSON.stringify({ms:before.ms,errorPct:before.error})}
  ];
  const tools = [];
  for (let turn=0; turn<3; turn++) {
    const reply=await ask(messages,role.name);
    const {tool,summary}=reply;
    const indices=reply.finding===undefined ? reply.faults :
      reply.finding==='Normal' ? [] : reply.finding==='Both' ? role.scope : [faults.indexOf(reply.finding)];
    let evidence;
    if (tool==='measure' && tools.length===0) evidence=readings;
    else if (tool==='simulate' && tools.length===1) {
      evidence={readings, trials:role.scope.map(i=>({
        index:i,action:actions[i],stressLatencyMs:trials[i].stress.ms,pass:trials[i].pass
      }))};
    } else if (tool==='diagnosis' && tools.includes('measure') &&
        (!expected.length || tools.includes('simulate')) &&
        Array.isArray(indices) && indices.length===expected.length && expected.every(i=>indices.includes(i)) &&
        typeof summary==='string' && summary.trim() && summary.length<=300) {
      return {name:role.name,tools,faults:expected,summary:summary.trim()};
    } else throw Error('Unsupported finding or invalid tool order');
    tools.push(tool);
    messages.push({role:'assistant',content:JSON.stringify({tool})},
      {role:'user',content:JSON.stringify({tool,evidence})});
  }
  throw Error('Specialist turn limit');
}

async function coordinate(run, ask) {
  const results = await Promise.allSettled(roles.map(role=>specialist(role,run,ask)));
  const findings = results.map((result,i)=>result.status==='fulfilled'
    ? result.value : {name:roles[i].name,unavailable:true});
  const events = findings.map(f=>[
    f.name+' adviser', f.unavailable ? 'No verified report. Using simulator evidence.' : f.summary
  ]);
  // Hand off only validated numeric fault indices. Free text stays out of prompts.
  const evidence = findings.filter(f=>!f.unavailable).map(({name,faults})=>({name,faults}));
  // The reviewer gets retrieved documents and measured outcomes only.
  // The generated explanation is untrusted display text.
  let reviewed=run;
  try {
    reviewed={...run,...await research(run,ask)};
  } catch {
    events.push(['Runbook search','Using graph-ranked references without a generated brief.']);
  }
  let advisory;
  try {
    advisory = await consult(run.proposal,run.probes,
      messages=>ask(messages,'Review'),evidence,dossier(reviewed));
    const action = advisory.action===-1 ? 'Escalate' : actions[advisory.action];
    events.push(['Review adviser',action+' — '+advisory.summary]);
  } catch {
    events.push(['Local model unavailable','No verified review. Using simulation only.']);
  }
  const trace = [...run.trace.slice(0,-1),...events,run.trace.at(-1)];
  return {...reviewed,findings,advisory,trace};
}

module.exports = {coordinate};
