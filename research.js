'use strict';
const kb=require('./knowledge');
const {actions}=require('./engine');

const schema = properties=>({
  type:'object',additionalProperties:false,properties,required:Object.keys(properties)
});
const text={type:'string',minLength:1,maxLength:160};
const choices=values=>({type:'string',enum:values});

// Ollama constrains syntax. Independent server checks in agents.js and
// investigation.js still decide whether a finding or action is admissible.
function responseFormat(messages,role) {
  if (role==='Review') {
    const used=new Set(messages.filter(m=>m.role==='assistant').map(m=>JSON.parse(m.content).tool));
    const missing=['signals','stress'].filter(k=>!used.has(k));
    if (missing.length) return schema({tool:choices(missing)});
    return schema({tool:choices(['report']),action:choices([...actions,'Escalate']),summary:text});
  }
  return 'json';
}

function specialistFormat(tool,readings) {
  const fields={tool:choices([tool])};
  if (tool==='diagnosis') {
    for (const {service} of readings) fields[service]=choices(['normal','high']);
    fields.summary=text;
  }
  return schema(fields);
}

async function research(run,ask,searchComplete=()=>{}) {
  const {proposal,outcomes,probes}=run;
  const context={signals:probes.signals,impact:run.evidence.affected,
    recovered:outcomes.recovered,rolledBack:outcomes.rolledBack,
    pass:proposal.choice?.action ?? 'No safe single action'};
  const messages=[
    {role:'system',content:'Search an incident runbook. Return JSON with a query of 2–6 English keywords based on the symptoms. Do not issue commands.'},
    {role:'user',content:JSON.stringify(context)}
  ];
  const first=await ask(messages,'Search',schema({query:{...text,maxLength:80}}));
  if (typeof first.query!=='string' || !first.query.trim() || first.query.length>80)
    throw Error('Invalid retrieval query');
  const query=first.query.trim();
  const evidence=kb.evidence(proposal,query);
  const sources=evidence.sources;
  searchComplete();
  const prompt=[
    {role:'system',content:'Summarize the observed incident in one short sentence using the supplied evidence. Cite one relevant runbook ID from the list. Do not invent facts, instructions, or actions.'},
    {role:'user',content:JSON.stringify({context,query,sources})}
  ];
  const {citation,summary}=await ask(prompt,'Brief',schema({citation:choices(sources.map(d=>d.id)),summary:text}));
  if(!sources.some(s=>s.id===citation) || typeof summary!=='string' ||
     !summary.trim() || summary.length>240) throw Error('Missing or invalid citation');
  return {evidence,brief:{query,citation,summary:summary.trim()}};
}

function dossier(run) {
  // Related incidents may share only one fault. Keep them distinct from
  // exact classifier history and expose no free-form historical content.
  const related=(run.similar||[]).filter(m=>!run.outcomes.recent.some(r=>r.id===m.id))
    .slice(0,3).map(m=>({action:actions[m.action],status:m.status,shared:m.shared}));
  return {
    ...(related.length?{related}:{}),
    sources:run.evidence.sources.map(({id,text})=>({id,text})),
    outcomes:run.outcomes.recent.map(({action,status,latency,errors})=>
      ({action:actions[action],status,latency,errors}))
  };
}
module.exports={responseFormat,specialistFormat,research,dossier};
