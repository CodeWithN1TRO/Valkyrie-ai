'use strict';
const el = id => document.getElementById(id);
const connected = document.documentElement.dataset.mode === 'server';
const accounts=connected && document.documentElement.dataset.auth==='accounts';
let session;
const key = 'valkyrie-v2';
let records = [], run, token, busy = false;
let modelOn=false, live, stream, retry, updating=false;
const names = [...faults, 'Compound failure'];
names.forEach((name, i) => el('scenario').append(new Option(name, i)));

function notice(msg = '') {
  el('notice').hidden = !msg;
  el('notice').textContent = msg;
}

async function api(path, data, signal) {
  const options = {signal,headers:accounts?{}:{Authorization:'Bearer ' + token}};
  if (data) {
    options.method = 'POST';
    if(session) options.headers['X-Valkyrie-CSRF']=session.csrf;
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(data);
  }
  const r = await fetch('/api/' + path, options);
  const result = await r.json();
  if(r.status===401 && session) location.reload();
  if (!r.ok) throw Error(result.error);
  return result;
}

async function loadRuns() {
  if (connected) {
    const info = await api('runs');
    records = info.runs;
    modelOn=info.model;
    el('model').textContent = info.model ? 'Ollama enabled' : 'Simulation';
    el('mode').textContent = info.neural?'● Neural search enabled':'● Local server';
  } else {
    try {
      records = JSON.parse(localStorage.getItem(key) || '[]');
      if (!Array.isArray(records)) records = [];
    } catch { records = []; }
  }
  run = records[0];
  if (run) el('scenario').value = names.indexOf(run.name);
}

function remember(next) {
  run = next;
  records = [run, ...records.filter(item => item.id !== run.id)].slice(0, connected ? 100 : 30);
  if (!connected) {
    try { localStorage.setItem(key, JSON.stringify(records)); }
    catch { notice('Browser storage unavailable. Export the run before closing this tab.'); }
  }
}

function controls() {
  const review = run?.status === 'Review';
  el('launch').disabled = el('scenario').disabled = busy || review || Boolean(live) || updating || session?.role==='viewer';
  el('yes').disabled = el('no').disabled = el('drift').disabled = busy || !review || (accounts && session?.role!=='operator');
  el('exportLog').disabled = busy || !records.length;
}

async function task(work, message) {
  if (busy) return;
  busy = true;
  controls();
  notice(message);
  try {
    const next = await work();
    notice();
    if (next) remember(next);
    render();
  } catch (error) {
    notice(error.message + ' Reload to sync the latest state.');
  } finally {
    busy = false;
    controls();
  }
}

function chart(){

 const samples=Array.from({length:49},(_,n)=>{
   let state=normal;
   if(run&&n>=22)state=n>=38?run.state:run.original;
   if(n===37&&run?.status==='Rolled back')return {...run.verification,requests:state.requests*3};
   if(n===48)return {...observe(state),requests:state.requests};
   const requests=state.requests*(1+.035*Math.sin(n*3.8)+.03*Math.cos(n*1.7));
   return {...observe({...state,requests}),requests};
 });
 const points=samples.map(m=>m.ms);
 const max=Math.max(400,...points)*1.08,y=v=>170-155*v/max;
 const line=points.map((v,n)=>(50+n*10)+','+y(v)).join(' ');
 el('chart').innerHTML='<defs><linearGradient id="shade" x2="0" y2="1"><stop stop-color="#ab94ff" stop-opacity=".4"/><stop offset="1" stop-color="#ab94ff" stop-opacity="0"/></linearGradient></defs>'+
 [0,.5,1].map(f=>'<path stroke="#2c3242" d="M50 '+y(f*max)+'h480"/><text x="0" fill="#99a7c2" y="'+(y(f*max)+4)+'" font-size="12">'+Math.round(f*max)+'</text>').join('')+
 '<path d="M50 170 L'+line+' L530 170Z" fill="url(#shade)"/><path stroke="#ff9279" stroke-dasharray="5 5" d="M50 '+y(350)+'h480"/><polyline fill="none" stroke="#b39aff" stroke-width="2.5" points="'+line+'"/><circle cx="530" cy="'+y(points.at(-1))+'" r="4" fill="#cdbfff"/>';
 return [points,samples.map(m=>m.error),samples.map(m=>m.requests)];
}
function sparkline(values, warn) {
  const lo = Math.min(...values);
  const span = Math.max(...values)-lo || 1;
  const coords = values.map((v,i) => (i * 3) + ',' + (35 - 30 * (v-lo) / span)).join(' ');
  return '<svg viewBox="0 0 144 42" aria-hidden="true"><polyline fill="none" stroke="' +
    (warn ? '#ff9079' : '#64e6c1') + '" stroke-width="2" points="' + coords + '"/></svg>';
}

function box(tag, text, className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function compare() {
  if (!run) return;
  const increase = Number(el('traffic').value);
  const {trials,pairs} = explore(run.original, increase);
  const count = trials.filter(t=>t.pass).length;
  el('percent').textContent = '+'+increase+'%';
  el('forecast').textContent = count+' of 4 single changes pass. Approval always uses the original +10% test.';
  function resultRow(t) {
    const row = box('div',t.action,'row');
    row.append(box('small',t.stress.ms+' ms · '+t.stress.error+'% errors · '+
      (t.pass?'Pass':'Fail'),t.pass?'good':'warn'));
    return row;
  }
  el('trials').replaceChildren(...trials.map(resultRow));
  el('paired').hidden = !pairs.length;
  el('pairs').replaceChildren(...pairs.map(resultRow));
}
el('traffic').oninput = compare;

const showMap=createMap(el);
const searchMemory=async query=>connected?
  api('memory',{query}) : {method:'concept',matches:vectors.offline(records,query)};
const panels=createPanels(el,box,searchMemory);
const resetAssistant=incidentAssistant.attach(el,box,()=>({
  run,activity:live?.activity||run?.activity,search:searchMemory,
  forecast(growth) {
    const preview=run?.status==='Review' && el('basis').value==='preview';
    const rate=growth??Number(el('growth').value);
    const state=preview?run.original:run?.state||normal;
    const {breach}=forecastFailure(state,rate,preview?run.proposal.choice.i:null);
    const basis=preview?'After the proposed fix':'In the current state';
    return basis+' at '+rate+'% growth per minute, '+(!breach?'both targets hold for ten minutes.':
      breach.causes.join(' and ')+' reach the limit '+(breach.seconds===0?'now':
        'in '+Math.floor(breach.seconds/60)+' minutes '+breach.seconds%60+' seconds')+'.');
  }
}));

function paintActivity() {
  const activity=live?.activity||run?.activity;
  const caption=live?'Live · '+live.name:activity?'Recorded · '+(activity.ms/1000).toFixed(1)+'s':
    modelOn?'Waiting for an incident':'';
  showActivity(el,box,activity,caption);
}

function receiveActivity(frame) {
  live=frame?.phase==='running'?frame:null;
  // A refresh or a second tab can join an investigation midway through.
  // Sync once after the server commits the completed run.
  if (frame?.phase==='complete' && records[0]?.id!==frame.id && !busy && !updating) {
    updating=true;
    loadRuns().then(render).catch(()=>notice('Reload to recover the latest investigation.'))
      .finally(()=>{updating=false;controls();});
  }
  paintActivity();
  controls();
}

function connectActivity() {
  if(!modelOn || stream) return;
  const controller=new AbortController();
  stream=controller;
  function reconnect() {
    if(controller.signal.aborted) return;
    stream=null;
    el('agentState').textContent='Disconnected · reconnecting';
    retry=setTimeout(connectActivity,2000);
  }
  watchActivity(token,controller.signal,receiveActivity).then(reconnect,reconnect);
}

function render() {
  resetAssistant();
  showMap(run);
  panels(run);
  paintActivity();
  const m = observe(run?.state || normal);
  const p = run?.proposal, choice = p?.choice;
  const pending = run?.status === 'Review';
  const status = run?.status || 'Ready';
  el('status').textContent = el('status').dataset.state = status;
  const series = chart();
  const metrics = [['Latency',m.ms,'ms',m.ms>=350],['Error rate',m.error,'%',m.error>=1],
    ['Traffic',run?.state.requests || normal.requests,'req/s',false]];
  el('metrics').innerHTML = metrics.map(([title,value,unit,warn],i) =>
    '<article><small>'+title+'</small><b class="'+(warn?'warn':'')+'">'+Number(value)+
    ' <i>'+unit+'</i></b>'+sparkline(series[i],warn)+'</article>').join('');
  el('signals').innerHTML = signals.map((s,i) => {
    const v = Math.round(m.features[i]*100), warn = v > [85,85,0,30][i];
    return '<div class="row"><small style="width:100px">'+s+
      '</small><div class="meter"><span style="width:'+Math.min(100,v)+'%;background:'+
      (warn?'#ff9079':'#64e6c1')+'"></span></div><small style="width:38px;text-align:right">'+v+'%</small></div>';
  }).join('');
  const events = run?.trace || [['Observer','Checkout is healthy. Select a scenario and run an incident to start.'],
    ['Investigation','Inspect service signals and compare similar verified recoveries.'],
    ['Simulation','Test four possible changes at current traffic and 10% above it.'],
    ['Approval','Review the evidence and choose whether to apply the proposed change.']];
  el('trace').replaceChildren(...events.map(([name, detail]) => {
    const node = box('div','');
    node.append(box('span',name),detail);
    return node;
  }));
  el('headline').textContent = !run ? 'Recovery preview' : pending ? choice.action : status;
  el('scenarioLabel').textContent = run?.name || '';
  const outcomes = {
    Ready:'Run an incident to compare simulated recovery options here.',
    Recovered:'Both targets passed. Latency fell from '+p?.before.ms+' to '+m.ms+' ms.',
    'Rolled back':'Verification failed under higher traffic. The original degraded state was restored.',
    Declined:'The simulated service remains degraded. No change was applied.',
    Escalated:'No single change satisfies both limits. Inspect the failed trials before intervening.'
  };
  el('summary').textContent = pending ? 'Projected latency falls from '+p.before.ms+' to '+choice.after.ms+
    ' ms. At 10% more traffic, the forecast is '+choice.stress.ms+' ms with '+choice.stress.error+'% errors.' : outcomes[status];
  const restricted=accounts && session?.role!=='operator';
  el('decision').hidden = !pending || restricted;
  const actors=[run?.initiatedBy?'Started by '+run.initiatedBy:'',
    run?.decidedBy?'Decision by '+run.decidedBy:'',pending && restricted?'An operator must approve or decline.':''].filter(Boolean);
  el('attribution').hidden=!actors.length;
  el('attribution').textContent=actors.join(' · ');
  el('drift').checked = false;
  el('comparison').hidden = !run;
  el('comparison').open = status === 'Escalated';
  el('traffic').value = '10';
  compare();
  el('history').replaceChildren(...records.map(item => {
    const row = box('div',new Date(item.time).toLocaleString()+' · '+item.name+' · '+item.status,'row');
    const view = box('button', item.id===run?.id ? 'Selected' : 'Inspect');
    view.disabled = pending || item.id===run?.id;
    view.onclick = () => {
      if (busy || run?.status==='Review') return;
      run = item;
      el('scenario').value = names.indexOf(run.name);
      render();
      window.scrollTo(0,0);
    };
    row.append(view);
    return row;
  }));
  if (!records.length) el('history').textContent = 'No runs yet.';
  controls();
}

el('launch').onclick = () => {
  const scenario = Number(el('scenario').value);
  return task(() => connected ? api('runs',{scenario}) : newIncident(scenario,records),
    'Investigating service signals and testing recovery actions…');
};
for (const id of ['yes','no']) el(id).onclick = () => {
  const approve = id==='yes';
  const drift = approve && el('drift').checked;
  return task(() => connected ? api('decision',{id:run.id,approve,drift}) :
    resolveIncident(run,approve,drift),'Recording decision…');
};
el('exportLog').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(records,null,2)],{type:'application/json'}));
  a.download = 'valkyrie-runs.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href),1000);
};
if (connected && !accounts) {
  token = /^#[0-9a-f]{64}$/.test(location.hash) ? location.hash.slice(1) : sessionStorage.getItem(key);
  if (token) sessionStorage.setItem(key,token);
  history.replaceState(null,'',location.pathname);
}
// Keep the server monitor separate from the currently selected simulation.
// Schedule only after the preceding poll so a slow connection cannot queue polls.
let paused=false, pollTimer, generation=0;
function freshness(text,style) {
  el('freshness').textContent=text;
  el('freshness').className=style;
}

async function monitor() {
  const seq=++generation;
  el('runtime').hidden=false;
  try {
    const sample=await api('telemetry',null,AbortSignal.timeout(5000));
    if (seq!==generation) return;
    el('ram').textContent=(sample.rssBytes/1048576).toFixed(1)+' MiB';
    el('calls').textContent=sample.requests;
    el('active').textContent=sample.active;
    el('failures').textContent=sample.errors;
    el('failures').className=sample.errors?'warn':'';
    el('p95').textContent=sample.p95ms===null?'—':sample.p95ms+' ms';
    el('p95').title=sample.sampled+' recent API calls (up to 512)';
    el('uptime').textContent=Math.floor(sample.seconds/60)+'m '+sample.seconds%60+'s';
    freshness('● Live · '+new Date(sample.time).toLocaleTimeString(),'good');
  } catch {
    if (seq===generation) freshness('Stale · retrying','warn');
  } finally {
    if (seq===generation && !paused) pollTimer=setTimeout(monitor,3000);
  }
}

el('pause').onclick=()=>{
  paused=!paused;
  el('pause').textContent=paused?'Resume updates':'Pause updates';
  if(!paused) return monitor();
  generation++;
  clearTimeout(pollTimer);
  freshness('Paused','');
};
el('runtime').hidden=true;
function boot() {return task(loadRuns,'Loading incident history…').then(()=>{
  if(modelOn) {
    connectActivity();
    window.addEventListener('pagehide',()=>{
      clearTimeout(retry);
      stream?.abort();
      stream=null;
    });
    window.addEventListener('pageshow',connectActivity);
  }
  if (connected && (token||session) && el('notice').hidden) return monitor();
});}

function signedIn(user) {
  session=user;
  document.documentElement.dataset.signedIn='yes';
  el('identity').hidden=false;
  el('signedIn').textContent=user.name+' · '+user.role;
  return boot();
}
async function authenticate() {
  sessionStorage.removeItem(key);
  history.replaceState(null,'',location.pathname);
  el('signOut').onclick=async()=>{
    try {await api('logout',{});location.reload();}
    catch {notice('Sign-out failed. Refresh the page and try again.');}
  };
  el('enter').disabled=true;
  el('signIn').onsubmit=async event=>{
    event.preventDefault();
    if(el('enter').disabled) return;
    el('enter').disabled=true;
    el('loginError').textContent='';
    try {
      const user=await api('login',{username:el('username').value,password:el('password').value});
      el('password').value='';
      await signedIn(user);
    } catch(err) {el('loginError').textContent=err.message;}
    finally {el('password').value='';el('enter').disabled=false;}
  };
  try {return await signedIn(await api('session'));}
  catch {el('enter').disabled=false;}
}
const ready=accounts?authenticate():boot();
