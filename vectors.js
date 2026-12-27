'use strict';

// An interpretable incident embedding. Synonyms and telemetry map to the
// same axes. Neither user queries nor model prose become long-term memory.
const vectors = (() => {
  const kb = typeof module==='undefined' ? knowledge : require('./knowledge');
  const concepts = [
    ['Workers', /\b(workers?|cpu|replicas?|compute|scal\w*|overload\w*|saturation)\b/],
    ['Database', /\b(databases?|db|sql|pool|connections?|slots?)\b/],
    ['Payments', /\b(payments?|cards?|processor|gateway|transactions?|charges?|standby|authori[sz]\w*)\b/],
    ['Cache', /\b(cach\w*|redis|miss(es)?|reads?|evictions?)\b/],
    ['Latency', /\b(latency|slow\w*|timeouts?|delay\w*|lag\w*)\b/],
    ['Errors', /\b(errors?|fail\w*|drops?|loss|outages?)\b/],
    ['Multiple faults', /\b(compound|multiple|combined|simultaneous)\b/],
    ['Recovered', /\b(recover\w*|success\w*|fixed|restored|resolved|worked)\b/],
    ['Rolled back', /\b(rollbacks?|rolled back|reverted|undone)\b/]
  ];
  const unit=v=>{
    const length=Math.hypot(...v);
    return length ? v.map(x=>x/length) : null;
  };
  function signals(sample) {
    const high=sample.features.map((value,i)=>value>kb.limits[i]?1:0);
    return [...high, sample.ms>=350?.35:0, sample.error>=1?.35:0,
      high.filter(Boolean).length>1?.65:0,0,0];
  }
  function encode(run) {
    const {proposal:p,verification:v,status}=run;
    if (!v || !['Recovered','Rolled back'].includes(status) || !Number.isInteger(p?.choice?.i) ||
        p.choice.i<0 || p.choice.i>3 || p.before?.features?.length!==4 ||
        !p.before.features.every(Number.isFinite) || !Number.isFinite(v.ms) || !Number.isFinite(v.error)) return;
    const axes=signals(p.before);
    axes[status==='Recovered'?7:8]=.55;
    return {id:run.id,time:run.closedAt||run.time,name:run.name,action:p.choice.i,
      status,latency:v.ms,errors:v.error,vector:unit(axes)};
  }
  function axesFor(query) {
    const text=typeof query==='string';
    return text?concepts.map(([,pattern])=>Number(pattern.test(query.toLowerCase()))):signals(query);
  }
  function search(entries,query,limit=5,semantic=null) {
    const axes=axesFor(query);
    const target=unit(axes);
    if (!target && !semantic) return [];
    const matches=[];
    for (const {vector,...item} of entries) {
      if (!vector) continue;
      // A shared generic symptom cannot substitute for a requested service.
      if (axes.slice(0,4).some(Boolean) && !axes.slice(0,4).some((x,i)=>x && vector[i])) continue;
      if ((axes[7]||axes[8]) && !(axes[7]&&vector[7] || axes[8]&&vector[8])) continue;
      const domain=target?.reduce((sum,value,i)=>sum+value*vector[i],0)??0;
      let score=domain;
      if(semantic) {
        const cosine=semantic(vector);
        if(!domain && cosine<.25) continue;
        score=target?.length ? .6*domain+.4*Math.max(0,cosine) : cosine;
      }
      if (!(score>0)) continue;
      const shared=concepts.filter((_,i)=>axes[i] && vector[i]).map(([label])=>label);
      if(!shared.length) shared.push('Neural similarity');
      matches.push({...item,score:Math.min(1,score),shared});
      // Input is newest first. Stable sorting keeps recency as the tiebreaker.
      matches.sort((a,b)=>b.score-a.score);
      if (matches.length>limit) matches.pop();
    }
    return matches;
  }
  const offline=(history,query)=>search(history.map(encode).filter(Boolean),query);
  return {encode,search,offline,axesFor};
})();
if (typeof module!=='undefined') module.exports=vectors;
