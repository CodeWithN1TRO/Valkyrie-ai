'use strict';

// A specialist can inspect only its own subsystem and run simulated trials.
// Its finding is accepted only if it matches a measured threshold violation.
const {actions} = require('./engine');
const {research,dossier,specialistFormat}=require('./research');
const {limits,services}=require('./knowledge');
const {consult} = require('./investigation');
const roles = [
  {name:'Capacity', scope:[0,1], metric:'worker utilization and connection pool saturation'},
  {name:'Dependencies', scope:[2,3], metric:'payment loss and cache misses'}
];

// Expose fixed reason codes only. Provider errors and rejected prose stay local.
class RejectedReport extends Error {}

function validateReply(reply,tool,format) {
  if (reply?.tool!==tool) throw new RejectedReport('tool_order');
  if (Object.keys(reply).length!==format.required.length ||
      !format.required.every(k=>Object.hasOwn(reply,k))) throw new RejectedReport('invalid_shape');
  if (tool!=='diagnosis') return;
  if (typeof reply.summary!=='string' || !reply.summary.trim() || reply.summary.length>160)
    throw new RejectedReport('invalid_summary');
  for (const key of format.required) {
    if (key!=='summary' && !format.properties[key].enum.includes(reply[key]))
      throw new RejectedReport('invalid_shape');
  }
}

async function specialist(role, run, ask, onRecheck) {
  const {before,trials}=run.proposal;
  const readings=role.scope.map(i=>{
    const delta=before.features[i]-limits[i];
    const points=Math.abs(delta*100);
    return {
      service:services.find(s=>s.metric===i).id,
      observedPct:+(before.features[i]*100).toFixed(2), limitPct:limits[i]*100,
      margin:delta===0 ? 'at limit' : (points<.01?'less than 0.01':points.toFixed(2))+
        ' percentage points '+(delta>0?'above':'below')+' limit'
    };
  });
  // Use raw telemetry for both the simulation requirement and validation.
  const expected=role.scope.filter(i=>before.features[i]>limits[i]);
  const messages=[
    {role:'system',content:'You investigate '+role.metric+'. Request measurements first. '+
      'Classify each service independently from the original measurements. '+
      'Above limit means high. At or below limit means normal. '+
      'A simulation tests a possible fix and does not change the measurements. '+
      'Reply with one JSON object per turn. You cannot change state.'},
    // Global latency and error rates belong to the reviewer. An incident
    // elsewhere must not imply that either of these services is unhealthy.
    {role:'user',content:JSON.stringify({services:readings.map(r=>r.service)})}
  ];
  const tools=expected.length ? ['measure','simulate'] : ['measure'];
  for (const tool of [...tools,'diagnosis']) {
    const format=specialistFormat(tool,readings);
    let reply=await ask(messages,role.name,format);
    validateReply(reply,tool,format);
    if (tool==='diagnosis') {
      const matches=report=>readings.every(({service},j)=>
        (report[service]==='high')===expected.includes(role.scope[j]));
      if (!matches(reply)) {
        onRecheck();
        // Re-read the same sample in a clean context. Neither the rejected
        // prose nor a list of correct labels is supplied to the model.
        const secondLook=[
          {role:'system',content:'Double-check two sensor readings independently. A previous report conflicted with the measurements. '+
            'Above limit means high. Below or at limit means normal. Both readings can be normal.'},
          {role:'user',content:readings.map(r=>r.service+' is '+r.margin+'.').join(' ')+
            ' Return the two labels and a summary in at most 12 words.'}
        ];
        reply=await ask(secondLook,role.name,format);
        validateReply(reply,tool,format);
        if (!matches(reply)) throw new RejectedReport('signal_mismatch');
      }
      return {name:role.name,tools,faults:expected,summary:reply.summary.trim()};
    }
    const evidence={tool};
    if (tool==='simulate') evidence.trials=role.scope.map(i=>({
      action:actions[i],stressLatencyMs:trials[i].stress.ms,pass:trials[i].pass
    }));
    evidence.readings=readings;
    if (tool===tools.at(-1))
      evidence.instruction='Start with normal for both services. Change a service to high only if its own reading is above limit. Summarize in at most 12 words.';
    messages.push({role:'assistant',content:JSON.stringify({tool})},
      {role:'user',content:JSON.stringify(evidence)});
  }
}

async function coordinate(run, ask) {
  const rechecks={};
  const results = await Promise.allSettled(roles.map(role=>
    specialist(role,run,ask,()=>{rechecks[role.name]='signal_mismatch';})));
  const findings = results.map((result,i)=>result.status==='fulfilled'
    ? result.value : {name:roles[i].name,unavailable:true,
      reason:result.reason instanceof RejectedReport ? result.reason.message :
        result.reason instanceof SyntaxError ? 'invalid_json' : 'model_error'});
  const events = findings.map(f=>[
    f.name+' adviser'+(rechecks[f.name]?' (rechecked)':''),
    f.unavailable ? 'No verified report. Using simulator evidence.' : f.summary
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
      messages=>ask(messages,'Review'),evidence,dossier(reviewed),
      ()=>{rechecks.Review='failed_trial';});
    const action = advisory.action===-1 ? 'Escalate' : actions[advisory.action];
    events.push([rechecks.Review?'Review adviser (rechecked)':'Review adviser',action+' — '+advisory.summary]);
  } catch {
    events.push([rechecks.Review?'Review recheck failed':'Local model unavailable','No verified review. Using simulation only.']);
  }
  const trace = [...run.trace.slice(0,-1),...events,run.trace.at(-1)];
  return {...reviewed,findings,advisory,rechecks,trace};
}

module.exports = {coordinate};
