'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {createService}=require('./server');
const {telemetry}=require('./telemetry');

test('time window expires, calls finish once and histogram buckets accumulate',()=>{
  let time=0;
  const stats=telemetry(()=>time);
  for(let ms=1;ms<=20;ms++){
    const finish=stats.begin();
    assert.equal(stats.snapshot().active,1);
    time+=ms;
    finish(ms===20?500:200);
    finish(500);
  }
  assert.equal(stats.snapshot().p95ms,19);
  assert.equal(stats.snapshot().errors,1);
  assert.equal(stats.snapshot().requests,20);
  assert.equal(stats.snapshot().active,0);
  assert.match(stats.prometheus(),/_bucket\{le="0.005"\} 5\n/);
  assert.match(stats.prometheus(),/_bucket\{le="\+Inf"\} 20\n/);
  time+=60000;
  assert.equal(stats.snapshot().p95ms,null);
  assert.equal(stats.snapshot().sampled,0);
  for(let i=0;i<550;i++) stats.begin()(200);
  assert.equal(stats.snapshot().sampled,512);
  assert.equal(stats.snapshot().requests,570);
});

test('health, dashboard and Prometheus endpoints have separate access and do not inflate counts',async t=>{
  const {server,token,metricsKey}=createService(':memory:');
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port;
  const get=(path,key)=>fetch(base+path,{headers:key?{Authorization:'Bearer '+key}:{}});
  for(const path of ['/healthz','/readyz']) assert.deepEqual(await (await get(path)).json(),{ok:true});
  for(const path of ['/api/runs','/api/telemetry','/metrics']) assert.equal((await get(path)).status,401);
  assert.equal((await get('/api/runs',metricsKey)).status,401);
  assert.equal((await get('/metrics',token)).status,401);
  assert.equal((await (await get('/api/telemetry',token)).json()).requests,0);
  await get('/api/runs',token);
  const metrics=await get('/metrics',metricsKey);
  assert.match(metrics.headers.get('content-type'),/version=0.0.4/);
  const body=await metrics.text();
  assert.match(body,/valkyrie_api_duration_seconds_count 1\n/);
  assert.ok(!body.includes(token) && !body.includes(metricsKey));
  const stats=await (await get('/api/telemetry',token)).json();
  assert.equal(stats.requests,1);
  assert.ok(stats.rssBytes>0 && stats.p95ms>=0);
});
