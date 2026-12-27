'use strict';
// End-to-end check for the disposable CI environment only. No secret is printed.
const {readFileSync} = require('node:fs');
const assert = require('node:assert/strict');
const {join} = require('node:path');
const base = 'http://127.0.0.1:'+(process.env.PORT || '8787');
const read = name => readFileSync(join('.valkyrie',name),'utf8').trim();
async function check() {
  const url = new URL(read('operator-url'));
  assert.ok(url.origin===base);
  const auth = url.hash.slice(1);
  const metricsKey = read('metrics-key');
  async function call(path, data, key=auth) {
    const response = await fetch(base+path,{
      method:data?'POST':'GET',
      body:data?JSON.stringify(data):undefined,
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
      signal:AbortSignal.timeout(5000),redirect:'error'
    });
    assert.ok(response.ok,path+' failed with HTTP '+response.status);
    return path==='/metrics' ? response.text() : response.json();
  }
  assert.deepEqual(await call('/readyz'),{ok:true});
  if (process.argv[2]==='prepare') {
    const incident=await call('/api/runs',{scenario:0});
    assert.equal(incident.status,'Review');
  } else if (process.argv[2]==='verify') {
    const {runs}=await call('/api/runs');
    assert.equal(runs[0].status,'Review');
    const closed=await call('/api/decision',{id:runs[0].id,approve:true,drift:false});
    assert.equal(closed.status,'Recovered');
    const results=await call('/api/memory',{query:'worker overload'});
    assert.ok(results.matches.some(match=>match.id===closed.id));
    const stats=await call('/api/telemetry');
    assert.ok(stats.requests>=2);
    const text=await call('/metrics',null,metricsKey);
    assert.match(text,/valkyrie_api_duration_seconds_count/);
  } else throw Error('Choose prepare or verify');
  console.log('Deployment check passed',process.argv[2]);
}
check().catch(error=>{console.error(error.message);process.exitCode=1;});
