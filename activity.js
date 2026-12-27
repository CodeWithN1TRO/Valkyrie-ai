'use strict';

// The monitor receives only server-owned stage names, counts and timings.
// It never serializes model input, output, exceptions or transport headers.
function monitorAgents(ask,publish=()=>{}) {
  const roles=['Capacity','Dependencies','Search','Brief','Review'];
  const stages=new Map(roles.map(name=>[name,{name,state:'waiting',calls:0}]));
  const start=performance.now();
  function snapshot() {
    const now=performance.now();
    return {ms:Math.round(now-start),roles:[...stages.values()].map(({name,state,calls,started,ended})=>({
      name,state,calls,ms:started===undefined?0:Math.round((ended??now)-started)
    }))};
  }
  function finish(role,state) {
    const item=stages.get(role);
    if (item.state!=='running' && item.state!=='waiting') return;
    item.state=state;
    item.ended=performance.now();
    publish(snapshot());
  }
  function request(messages,role,format) {
    const item=stages.get(role);
    item.started??=performance.now();
    item.state='running';
    item.calls++;
    publish(snapshot());
    return ask(messages,role,format);
  }
  return {request,finish,snapshot};
}

// One snapshot per transition. Slow readers skip intermediate frames and
// receive the latest state on drain. Reconnecting clients get it immediately.
function activityFeed() {
  const clients=new Set();
  let latest=null;
  function subscribe(res) {
    res.writeHead(200,{'Content-Type':'text/event-stream','X-Accel-Buffering':'no'});
    const write=()=>{
      if (!res.destroyed && !res.writableEnded && !res.writableNeedDrain)
        res.write('data: '+JSON.stringify(latest)+'\n\n');
    };
    const client={write,res};
    clients.add(client);
    res.on('drain',write);
    res.on('close',()=>{clients.delete(client);res.off('drain',write);});
    write();
  }
  function send(value) {
    latest=value;
    for (const c of clients) c.write();
  }
  function close() {
    for (const c of clients) c.res.end();
    clients.clear();
  }
  return {subscribe,send,close};
}
module.exports={monitorAgents,activityFeed};
