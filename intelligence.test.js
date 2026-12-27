'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {DatabaseSync}=require('node:sqlite');
const {openVectors}=require('./memory');
const {encode,offline}=require('./vectors');
const {newIncident,resolveIncident}=require('./investigation');
const {coordinate}=require('./agents');
const {createService}=require('./server');
const {forecastFailure}=require('./forecast');
const {observe,healthy,apply,normal}=require('./engine');
const {callTool}=require('./mcp');
const verified=(i,drift=false)=>resolveIncident(newIncident(i),true,drift);

test('cosine memory maps paraphrases to measured concepts and excludes unresolved runs',()=>{
  const history=[newIncident(4),newIncident(2),resolveIncident(newIncident(2),false),
    verified(2,true),verified(2),verified(1),verified(3),verified(0)];
  for(const [phrase,index] of [['card processor',2],['SQL connections',1],['redis',3],['replicas',0]]) {
    const hits=offline(history,phrase);
    assert.ok(hits.length>0);
    assert.ok(hits.every(h=>h.action===index && h.score>0 && h.score<=1));
    assert.ok(hits.every(h=>!('vector' in h)));
  }
  assert.deepEqual(offline(history,'card transactions rolled back').map(h=>h.id),[history[3].id]);
  assert.deepEqual(offline(history,'gateway recovered').map(h=>h.id),[history[4].id]);
  assert.deepEqual(offline(history,'unrelated query'),[]);
  assert.deepEqual(offline(history,'database rollback'),[]);
  for(const run of history.slice(3)) assert.ok(Math.abs(Math.hypot(...encode(run).vector)-1)<1e-10);
  assert.deepEqual(newIncident(4,history).similar.map(h=>h.action).sort(),[0,2,2]);
});

test('SQLite backfills old verified outcomes beyond the display window and matches offline ranking',t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('CREATE TABLE runs(id TEXT PRIMARY KEY,status TEXT,data TEXT)');
  const insert=db.prepare('INSERT INTO runs VALUES(?,?,?)');
  const seeded=[verified(2,true),resolveIncident(newIncident(1),false),...Array.from({length:104},()=>verified(0))];
  for (const r of seeded) {
    r.trace.push(['Brief','rejected model text']);
    insert.run(r.id,r.status,JSON.stringify(r));
  }
  openVectors(db);
  const store=openVectors(db);
  const history=seeded.reverse();
  for (const query of ['processor','workers','recovered',newIncident(4).proposal.before])
    assert.deepEqual(store.search(query),offline(history,query));
  assert.equal(store.search('processor')[0].status,'Rolled back');
  assert.equal(store.search('cpu').length,5);
  assert.equal(store.search('workers')[0].id,history[0].id);
  const rows=db.prepare('SELECT * FROM memory_vectors').all();
  assert.equal(rows.length,105);
  assert.doesNotMatch(JSON.stringify(rows),/rejected model text/);
});

test('only related structured evidence reaches the reviewer across different incident types',async()=>{
  const run=newIncident(4,[verified(0),verified(2,true),verified(1)]);
  assert.equal(run.similar.length,2);
  let handoff;
  await coordinate(run,async(messages,role)=>{
    if(role==='Review') handoff=JSON.parse(messages[1].content).references;
    throw Error('offline');
  });
  assert.equal(handoff.related.length,1);
  assert.deepEqual(Object.keys(handoff.related[0]).sort(),['action','shared','status']);
  assert.ok(handoff.related[0].shared.includes('Workers')||handoff.related[0].shared.includes('Payments'));
});

test('forecast detects first failure at five-second resolution without modifying plans',()=>{
  for(let i=0;i<5;i++) {
    const run=newIncident(i);
    const initial=structuredClone(run);
    for(const growth of [0,1,5,12,20]) {
      const action=run.proposal.choice?.i??null;
      const state=action===null?run.original:apply(run.original,action);
      const result=forecastFailure(run.original,growth,action);
      assert.equal(result.points.length,121);
      let expected=null;
      for(let tick=0;tick<=120;tick++) {
        const requests=state.requests*(1+growth*tick/1200);
        const m=observe({...state,requests});
        if(!healthy(m) && expected===null) expected=tick*5;
        assert.equal(result.points[tick].ms,m.ms);
        assert.equal(result.points[tick].error,m.error);
      }
      assert.equal(result.breach?.seconds??null,expected);
    }
    assert.deepEqual(run,initial);
  }
  for(const n of [-1,2.2,21,NaN,'5']) assert.throws(()=>forecastFailure(normal,n),RangeError);
  assert.equal(forecastFailure(normal,0).breach,null);
});

test('read-only forecast tool distinguishes immediate failure, future breach and no breach',()=>{
  const scenario='Checkout overload';
  const query=opts=>callTool('forecast_failure',{scenario,...opts});
  assert.equal(query({preview:false}).breach.seconds,0);
  assert.equal(query({growth:0}).breach,null);
  assert.equal(query({}).breach.seconds,370);
  assert.equal(query({}).minuteSamples.length,11);
  assert.equal(query({scenario:'Compound failure'}).previewAction,null);
  for (const args of [{preview:'yes'},{growth:-1},{growth:30},{approve:true},{preview:null}])
    assert.throws(()=>query(args),{code:-32602});
});

async function start(t,transport) {
  const {server,token,closeFeed}=createService(':memory:',transport);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{closeFeed();server.close();server.closeAllConnections();});
  return (path,body,key=token)=>fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{
    method:body?'POST':'GET',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
    body:body?JSON.stringify(body):undefined
  });
}

test('search is authenticated, indexes closed decisions, and keeps detection snapshots immutable',async t=>{
  const call=await start(t);
  const query={query:'gateway'};
  assert.equal((await call('memory',query,'bad')).status,401);
  for(const input of [{query:' '},{query:5},{query:'a'.repeat(201)},{...query,limit:999}])
    assert.equal((await call('memory',input)).status,400);
  const first=await (await call('runs',{scenario:2})).json();
  assert.deepEqual(first.similar,[]);
  assert.deepEqual((await (await call('memory',query)).json()).matches,[]);
  const closed=await (await call('decision',{id:first.id,approve:true,drift:true})).json();
  assert.deepEqual(closed.similar,[]);
  const hits=(await (await call('memory',query)).json()).matches;
  assert.equal(hits[0].status,'Rolled back');
  const second=await (await call('runs',{scenario:4})).json();
  assert.equal(second.similar[0].id,first.id);
  assert.equal(second.status,'Escalated');
});

test('authenticated activity stream publishes concurrent work, reconnects and withholds rejected content',
  {timeout:8000},async t=>{
    const gate=Promise.withResolvers();
    const call=await start(t,async(_,role)=>{
      if (role==='Capacity'||role==='Dependencies') await gate.promise;
      throw Error('private provider error');
    });
    assert.equal((await call('activity',null,'bad')).status,401);
    async function subscribe() {
      const res=await call('activity');
      assert.match(res.headers.get('content-type'),/event-stream/);
      const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer='';
      return async()=>{
        while(!buffer.includes('\n\n')) {
          const {value,done}=await reader.read();
          assert.equal(done,false);
          buffer+=value;
        }
        const end=buffer.indexOf('\n\n');
        const frame=buffer.slice(0,end);
        buffer=buffer.slice(end+2);
        assert.doesNotMatch(frame,/private provider|messages|summary|content|Authorization/);
        return JSON.parse(frame.slice(6));
      };
    }
    const next=await subscribe();
    assert.equal(await next(),null);
    const pending=call('runs',{scenario:0});
    const first=await next();
    assert.equal(first.phase,'running');
    const both=await next();
    assert.equal(both.activity.roles.filter(x=>x.state==='running').length,2);
    const resume=await subscribe();
    assert.deepEqual(await resume(),both);
    gate.resolve();
    const run=await (await pending).json();
    let event;
    do {event=await resume();} while(event.phase!=='complete');
    assert.equal(event.id,run.id);
    assert.deepEqual(event.activity,run.activity);
    assert.deepEqual(run.activity.roles.map(r=>r.state),['fallback','fallback','fallback','skipped','fallback']);
    assert.deepEqual(run.activity.roles.map(r=>r.calls),[1,1,1,0,1]);
    assert.equal(run.status,'Review');
    assert.equal((await (await call('runs')).json()).runs[0].activity.roles.length,5);
  });
