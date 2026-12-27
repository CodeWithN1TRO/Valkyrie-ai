'use strict';

// All incident names and memory results are text nodes. The chart uses
// numeric coordinates computed locally from the synthetic capacity model.
function createPanels(get,make,search) {
  const growth=get('growth'), basis=get('basis'), query=get('memoryQuery');
  let incident,revision=0,timer;
  growth.value='5';
  const duration=seconds=>Math.floor(seconds/60)+'m '+String(seconds%60).padStart(2,'0')+'s';
  function project() {
    const preview=basis.value==='preview' && incident?.status==='Review';
    const state=preview?incident.original:incident?.state||normal;
    const action=preview?incident.proposal.choice.i:null;
    const {points,breach}=forecastFailure(state,Number(growth.value),action);
    get('slope').textContent='+'+growth.value+'%';
    get('horizon').className=breach?'warn':'good';
    get('horizon').textContent=!breach?'Within limits':breach.seconds===0?'Limit exceeded':duration(breach.seconds)+' to breach';
    get('breach').textContent=breach ?
      (breach.causes.includes('errors')?breach.error+'% errors':breach.ms+' ms')+' at '+Math.round(breach.requests)+' req/s' :
      'Through +10 min at '+Math.round(points.at(-1).requests)+' req/s';
    const top=Math.max(420,...points.map(p=>p.ms))*1.06;
    const x=s=>48+498*s/600, y=ms=>99-88*ms/top;
    const line=points.map(p=>x(p.seconds)+','+y(p.ms)).join(' ');
    const cut=breach?x(breach.seconds):550;
    const chart=get('projection');
    chart.setAttribute('aria-label','Projected latency from '+points[0].ms+' to '+points.at(-1).ms+' milliseconds. '+get('horizon').textContent);
    chart.innerHTML='<defs><linearGradient id="area" x2="0" y2="1"><stop stop-color="#af99ff" stop-opacity=".38"/><stop offset="1" stop-color="#af99ff" stop-opacity=".02"/></linearGradient>'+
      '<clipPath id="pastLimit"><rect x="'+cut+'" width="550" height="104"/></clipPath></defs>'+
      [0,120,240,360,480,600].map(s=>'<path class="axis" d="M'+x(s)+' 8V99"/><text x="'+x(s)+'" y="119" text-anchor="middle">'+(s?'+'+s/60+'m':'Now')+'</text>').join('')+
      '<path class="axis" d="M48 99H546"/><text x="0" y="100">0 ms</text>'+
      '<path d="M48 99 L'+line+' L546 99Z" fill="url(#area)"/>'+
      '<path stroke="#aa8397" stroke-dasharray="4 4" d="M48 '+y(350)+'H546"/><text x="0" y="'+(y(350)+4)+'">350</text>'+
      '<polyline points="'+line+'" stroke="#b5a3ff" stroke-width="2.6" fill="none"/>'+
      (breach?'<polyline points="'+line+'" stroke="#ff967f" stroke-width="2.6" fill="none" clip-path="url(#pastLimit)"/>'+
        '<path stroke="#ff967f" stroke-dasharray="3 3" d="M'+cut+' 8V99"/><circle cx="'+cut+'" cy="'+y(breach.ms)+'" r="4.6" stroke="#181824" stroke-width="2" fill="#ff967f"/>':'');
  }
  growth.oninput=basis.onchange=project;

  function display(items,typed,method='concept') {
    get('searchMethod').textContent=({hybrid:'Hybrid search',neural:'Neural similarity',
      fallback:'Concept fallback',concept:'Concept vectors'})[method]||'Concept vectors';
    get('matchCount').textContent=typed ? items.length+' search results' : 'Similar at detection';
    get('matches').replaceChildren(...items.map(item=>{
      const card=make('details','');
      const summary=make('summary',item.name);
      summary.append(make('span',item.score.toFixed(2)),make('small',item.status,item.status==='Recovered'?'good':'warn'));
      card.append(summary,make('p',actions[item.action]+' · '+item.latency+' ms · '+item.errors+'% errors'),
        make('small',item.shared.join(' · ')+' / '+new Date(item.time).toLocaleString()));
      return card;
    }));
    if(!items.length) {
      const empty=make('div','','empty');
      empty.append(make('h3',typed?'No matching outcomes':'No similar outcomes yet'),
        make('p',typed?'Try another service or outcome. Only verified recoveries and rollbacks are indexed.':
          'Approve a simulated recovery, then run a related incident to compare outcomes here.'));
      get('matches').append(empty);
    }
  }
  function updateSearch(immediate=false) {
    const current=++revision;
    clearTimeout(timer);
    const term=query.value.trim();
    if(!term) return display(incident?.similar||[],false,incident?.memoryMethod);
    get('matchCount').textContent='Searching…';
    get('matches').replaceChildren();
    timer=setTimeout(async()=>{
      try {
        const result=await search(term);
        if(current===revision) display(result.matches,true,result.method);
      } catch {
        if(current===revision) get('matchCount').textContent='Search unavailable. Try again.';
      }
    },immediate?0:180);
  }
  query.value='';
  query.oninput=()=>updateSearch();
  for (const [name,term] of [['Workers','workers'],['Card failures','card failures'],['Rollbacks','rolled back']]) {
    const chip=make('button',name);
    chip.type='button';
    chip.onclick=()=>{query.value=term;updateSearch(true);};
    get('suggestions').append(chip);
  }
  return run=>{
    const changed=incident?.id!==run?.id;
    incident=run;
    const pending=run?.status==='Review';
    get('previewOption').disabled=!pending;
    basis.disabled=!pending;
    basis.value=pending?'preview':'current';
    if (changed) query.value='';
    project();
    updateSearch(true);
  };
}

function showActivity(get,make,sample,caption) {
  get('agents').hidden=!sample && !caption;
  if (get('agents').hidden) return;
  get('agentState').textContent=caption;
  const roles=sample?.roles||['Capacity','Dependencies','Search','Brief','Review'].map(name=>({name,state:'waiting',calls:0}));
  get('agentList').replaceChildren(...roles.map(r=>{
    const card=make('div','','agent');
    card.dataset.state=r.state;
    card.append(make('h3',r.name),make('span',r.state),
      make('small',r.calls?r.calls+' call'+(r.calls===1?'':'s')+' · '+(r.ms/1000).toFixed(1)+'s':'—'));
    return card;
  }));
}

// Native EventSource cannot set the operator header. Read the server's
// single-line SSE snapshots with fetch so credentials stay out of the URL.
async function watchActivity(token,signal,receive) {
  const response=await fetch('/api/activity',{headers:token?{Authorization:'Bearer '+token}:{},signal});
  if(!response.ok) throw Error('Agent stream unavailable');
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer='';
  try {
    while(true) {
      const {done,value}=await reader.read();
      if(done) break;
      buffer+=value;
      let end;
      while((end=buffer.indexOf('\n\n'))>=0) {
        const frame=buffer.slice(0,end);
        buffer=buffer.slice(end+2);
        if(frame.startsWith('data: ')) receive(JSON.parse(frame.slice(6)));
      }
    }
  } finally { await reader.cancel(); }
}
