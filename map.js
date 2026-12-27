'use strict';

// The SVG contains only static graph geometry. User and model text always
// uses textContent, including runbook searches and generated summaries.
function createMap(get) {
  let incident, selected, snapshot;
  const positions = {
    checkout:[16,50], workers:[49,50], payments:[83,17],
    cache:[83,50], database:[83,83]
  };
  const icons = {
    checkout:'M3 4h3l2 12h11l2-8H7 M11 20h.1 M18 20h.1',
    workers:'M4 4h16v6H4z M4 14h16v6H4z M7 7h1 M7 17h1',
    payments:'M3 5h18v14H3z M3 10h18 M7 15h3',
    cache:'M14 2 4 14h7l-1 8 10-12h-7z',
    database:'M4 6c0-5 16-5 16 0s-16 5-16 0v12c0 5 16 5 16 0V6 M4 12c0 5 16 5 16 0'
  };
  const services=knowledge.services;
  const nodes=new Map();
  for(const svc of services) {
    const button=document.createElement('button');
    button.type='button';
    button.className='service';
    const [x,y]=positions[svc.id];
    button.style.left=x+'%';
    button.style.top=y+'%';
    button.dataset.service=svc.id;
    button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[svc.id]+'"/></svg>'+svc.name;
    const label=document.createElement('small');
    button.append(label);
    button.onclick=()=>{
      selected=svc.id;
      get('query').value='';
      renderMap();
    };
    get('nodes').append(button);
    nodes.set(svc.id,{button,label});
  }

  function sourceList(citation) {
    const query=get('query').value.trim();
    let hits;
    if(citation) hits=incident.evidence.sources.filter(doc=>doc.id===citation);
    else if(query) hits=knowledge.search(query,snapshot.features,6);
    else {
      const current=incident?.evidence?.sources || [];
      const all=new Map([...current,...knowledge.docs].map(d=>[d.id,d]));
      hits=[...all.values()].filter(d=>d.service===selected);
    }
    get('sourceCount').textContent=hits.length+' '+(hits.length===1?'reference':'references');
    const items=hits.map((entry,i)=>{
      const item=document.createElement('details');
      const summary=document.createElement('summary');
      summary.textContent=entry.id+'  /  '+entry.title;
      const excerpt=document.createElement('p');
      excerpt.textContent=entry.text;
      item.append(summary,excerpt);
      item.open=i===0;
      return item;
    });
    get('sources').replaceChildren(...items);
    if(!items.length)get('sources').textContent='No match. Try “payment loss” or “cache misses”.';
  }

  function edges(affected) {
    const paths=[];
    for(const source of services) for (const dependency of source.dependencies) {
      const [x1,y1]=positions[source.id], [x2,y2]=positions[dependency];
      const tone=affected.includes(source.id)&&affected.includes(dependency)?'hot':
        [source.id,dependency].includes(selected)?'selected':'normal';
      const mid=(x1+x2)/2;
      const line=y1===y2 || x1===x2 ? 'L'+x2+' '+y2 :
        'H'+(mid-2)+'Q'+mid+' '+y1+' '+mid+' '+(y1+Math.sign(y2-y1)*4)+
        'V'+(y2-Math.sign(y2-y1)*4)+'Q'+mid+' '+y2+' '+(mid+2)+' '+y2+'H'+x2;
      paths.push('<path class="'+tone+'" d="M'+x1+' '+y1+line+'"/>');
    }
    get('edges').innerHTML=paths.join('');
  }

  function renderMap(citation) {
    const original=get('phase').value==='before' && incident;
    snapshot=original ? incident.proposal.before : observe(incident?.state||normal);
    const {direct,affected}=knowledge.impact(snapshot.features);
    edges(affected);
    for(const {id} of services) {
      const {button,label}=nodes.get(id);
      const state=direct.includes(id)?'Fault':affected.includes(id)?'Impacted':'Normal';
      label.textContent=state;
      button.dataset.health=state;
      button.setAttribute('aria-pressed',String(id===selected));
    }
    const svc=services.find(s=>s.id===selected);
    const reading=svc.metric===undefined ? snapshot.ms+' ms latency' :
      signals[svc.metric]+' '+Math.round(snapshot.features[svc.metric]*100)+'%';
    get('serviceName').textContent=svc.name;
    get('reading').textContent=reading;
    get('serviceNote').textContent=svc.note;
    get('impact').textContent=direct.length ? direct.length+' direct · '+(affected.length-direct.length)+' impacted' : 'All signals normal';
    sourceList(citation);
  }

  function renderEvidence() {
    const brief=incident?.brief;
    get('brief').hidden=!brief;
    if(brief) {
      get('insight').textContent=brief.summary;
      get('reference').textContent='View '+brief.citation+' ↗';
    }
    const memory=incident?.outcomes;
    get('outcomes').hidden=!memory;
    if(!memory)return;
    get('recall').textContent=memory.recovered+' recovered · '+memory.rolledBack+' rolled back';
    const rows=memory.recent.map(item=>{
      const row=document.createElement('li');
      const date=new Date(item.time).toLocaleString();
      row.textContent=date+' · '+item.status+' · '+actions[item.action]+' · '+item.latency+' ms · '+item.errors+'% errors';
      return row;
    });
    get('examples').replaceChildren(...rows);
    if (!rows.length) get('examples').textContent='No earlier verified outcomes for this diagnosis.';
  }

  get('reference').onclick=()=>{
    const doc=incident.evidence.sources.find(s=>s.id===incident.brief.citation);
    if(!doc)return;
    selected=doc.service;
    get('query').value='';
    get('phase').value='before';
    renderMap(doc.id);
    get('sources').scrollIntoView({block:'nearest'});
  };
  get('phase').onchange=()=>renderMap();
  get('query').oninput=()=>sourceList();
  return function update(run) {
    incident=run;
    selected=run?.evidence?.direct[0] || 'checkout';
    get('query').value='';
    get('phase').disabled=!run;
    get('phase').value=run?.status==='Recovered'||!run?'current':'before';
    renderMap();
    renderEvidence();
  };
}
