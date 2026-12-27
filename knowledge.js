'use strict';

// The same graph powers the map, read-only retrieval and model grounding.
// Edges point from the caller to the dependency it uses.
const knowledge = (() => {
  const services = [
    {id:'checkout', name:'Checkout', dependencies:['workers'], note:'Accepts orders and waits for a worker to complete checkout.'},
    {id:'workers', name:'Workers', dependencies:['payments','cache','database'], metric:0, note:'Handles each request and coordinates payment, reads and order writes.'},
    {id:'payments', name:'Payments', dependencies:[], metric:2, note:'Authorizes a charge using the selected payment route.'},
    {id:'cache', name:'Cache', dependencies:['database'], metric:3, note:'Serves repeated reads. Each miss sends additional work to the database.'},
    {id:'database', name:'Database', dependencies:[], metric:1, note:'Shares connection slots between order writes and cache misses.'}
  ];
  const limits = [.85,.85,0,.30];
  const docs = [
    ['WK-01','workers','Worker saturation','When worker load exceeds 85%, compare incoming requests with 110 requests per second per replica. Simulate six replicas and check database headroom.'],
    ['WK-02','workers','Traffic after scaling','A larger worker pool can shift pressure to the database. Recheck pool usage at the higher request rate before accepting a change.'],
    ['DB-01','database','Connection pool exhaustion','When pool usage exceeds 85%, inspect the connection limit. Simulate restoring 56 slots. Verify both latency and failed requests.'],
    ['DB-02','database','Read amplification','Trace cache misses before increasing the connection pool. Reads and order writes compete for the same database slots.'],
    ['PY-01','payments','Payment route failure','Any payment loss can block checkout. Simulate the standby route and verify errors fall below 1% at both loads.'],
    ['PY-02','payments','Payment and worker overlap','If payment loss and worker load are both elevated, inspect both services. Rerouting payments alone cannot fix worker saturation.'],
    ['CA-01','cache','Cache policy regression','A cache miss rate above 30% adds latency and database reads. Simulate rolling back the cache policy and compare database pressure.'],
    ['CO-01','checkout','Release criteria','Only one change can be approved. Its latency must stay below 350 ms and errors below 1% at current traffic and 10% extra traffic.'],
    ['CO-02','checkout','Compound failure','If all single changes fail, escalate. Compare paired trials as evidence only. Never submit paired changes for approval.'],
    ['CO-03','checkout','Verification and rollback','When verification fails after a traffic spike, the lab restores the degraded snapshot. Investigate the new load before retrying.']
  ].map(([id,service,title,text])=>({id,service,title,text}));

  function impact(features) {
    const direct = services.filter(s=>s.metric!==undefined && features[s.metric]>limits[s.metric])
      .map(s=>s.id);
    const affected = new Set(direct);
    for (const id of affected) {
      for (const s of services) if (s.dependencies.includes(id)) affected.add(s.id);
    }
    return {direct, affected:[...affected]};
  }

  function tokenize(text) {
    return text.toLowerCase().match(/[a-z0-9]+/g)?.filter(t=>t.length>2) || [];
  }
  // Aliases are search hints for human operators. They never alter graph
  // eligibility for a model citation.
  const aliases={
    'WK-01':'checkout overload cpu capacity replicas',
    'WK-02':'scale autoscaling throughput',
    'DB-01':'database connections exhausted timeout',
    'DB-02':'database queries reads',
    'PY-01':'payment loss payments outage declined failover',
    'PY-02':'simultaneous saturation payment',
    'CA-01':'stale cache invalidation misses',
    'CO-01':'slo threshold targets approval',
    'CO-02':'multiple faults multi incident simultaneous failures',
    'CO-03':'undo failed recovery restore'
  };
  const index = docs.map(d=>tokenize([d.service,d.title,d.title,d.text].join(' ')));
  const operatorIndex = index.map((terms,i)=>terms.concat(tokenize(aliases[docs[i].id])));

  // BM25 plus a small graph prior. For explicit searches, never return a
  // zero-overlap document solely because it belongs to an affected service.
  function search(query, features, limit=4) {
    const exact=docs.find(d=>d.id===query.trim().toUpperCase());
    return exact ? [exact] : rank(query,features,limit,operatorIndex);
  }

  function rank(query,features,limit,corpus) {
    const avgLength=corpus.reduce((n,d)=>n+d.length,0)/corpus.length;
    const {direct,affected}=impact(features);
    const terms=[...new Set(tokenize(query.slice(0,200)))];
    const idf=terms.map(t=>Math.log((docs.length+1)/(corpus.filter(d=>d.includes(t)).length+.5)));
    return docs.map((doc,i)=>{
      const words=corpus[i];
      const relevance=terms.reduce((sum,t,k)=>{
        const n=words.filter(w=>w===t).length;
        return sum+idf[k]*n*2.2/(n+1.2*(.25+.75*words.length/avgLength));
      },0);
      const prior=direct.includes(doc.service)?3:affected.includes(doc.service)?1:0;
      return {...doc,score:relevance+prior,match:relevance>0};
    }).filter(d=>!query.trim()||d.match).sort((a,b)=>b.score-a.score).slice(0,limit)
      .map(({id,service,title,text})=>({id,service,title,text}));
  }

  function evidence(proposal,query='') {
    const {features}=proposal.before;
    const {direct,affected}=impact(features);
    const primary=direct.map(id=>docs.find(d=>d.service===id));
    if (!proposal.choice) primary.unshift(docs.find(d=>d.id==='CO-02'));
    // Keyword overlap alone cannot establish a second fault. Keep all
    // runbooks browsable by humans, but limit model sources to observed faults.
    const relevant=doc=>{
      if (doc.id==='CO-02') return !proposal.choice;
      if (doc.id==='PY-02') return direct.includes('payments') && direct.includes('workers');
      if (doc.id==='DB-02') return direct.includes('database') || direct.includes('cache');
      return direct.includes(doc.service);
    };
    const matches=query.trim() ? rank(query,features,docs.length,index).filter(relevant) : [];
    const ordered=[...primary,...matches];
    const sources=[...new Map(ordered.map(d=>[d.id,d])).values()].slice(0,4);
    return {direct,affected,sources};
  }

  // Retain verified outcomes only. Never copy previous model text into prompts.
  function recall(history,hypothesis) {
    const counts={recovered:0,rolledBack:0};
    const recent=[];
    for (const item of history) {
      if (item.proposal?.hypothesis!==hypothesis || !item.verification) continue;
      const good=item.status==='Recovered';
      if (!good && item.status!=='Rolled back') continue;
      const key=good?'recovered':'rolledBack';
      counts[key]++;
      if (counts[key]<=2) recent.push({
        id:item.id, time:item.closedAt || item.time, status:item.status,
        action:item.proposal.choice.i, latency:item.verification.ms, errors:item.verification.error
      });
    }
    return {...counts,recent};
  }
  return {services,limits,docs,impact,search,evidence,recall};
})();
if(typeof module!=='undefined') module.exports=knowledge;
