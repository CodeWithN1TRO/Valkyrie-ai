'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {callTool,session}=require('./mcp');

test('stdio handles initialization, invalid JSON, notifications and multiple tools',()=>{
  const rpc=(id,method,params)=>JSON.stringify({jsonrpc:'2.0',id,method,params});
  const input=['{', rpc(1,'tools/list'),
    rpc(2,'initialize',{clientInfo:{name:'tester',version:'1'},capabilities:{},protocolVersion:'2025-11-25'}),
    rpc(undefined,'notifications/initialized'),rpc(3,'ping'),rpc(4,'tools/list'),
    rpc(5,'tools/call',{name:'simulate_recovery',arguments:{scenario:'Compound failure'}}),
    rpc(6,'tools/call',{name:'approve'}),rpc(7,'tools/call',{name:'list_scenarios'})
  ].join('\n')+'\n';
  const child=spawnSync(process.execPath,['mcp.js'],{input,cwd:__dirname,encoding:'utf8',timeout:5000});
  assert.equal(child.status,0,child.stderr);
  const res=child.stdout.trim().split('\n').map(line=>JSON.parse(line));
  assert.deepEqual(res.map(x=>x.id),[null,1,2,3,4,5,6,7]);
  assert.equal(res[0].error.code,-32700);
  assert.equal(res[1].error.code,-32002);
  assert.equal(res[2].result.protocolVersion,'2025-11-25');
  assert.ok(res[4].result.tools.every(t=>t.annotations.readOnlyHint));
  assert.equal(res[5].result.structuredContent.pairs.length,6);
  assert.equal(res[6].error.code,-32602);
  assert.equal(res[7].result.structuredContent.scenarios.length,5);
});

test('traffic limits match every simulated point for every workload',()=>{
  for (const scenario of callTool('list_scenarios').scenarios) {
    const {results}=callTool('traffic_limits',{scenario});
    for(let increase=0;increase<=100;increase++) {
      const {single}=callTool('simulate_recovery',{scenario,increase});
      single.forEach((t,i)=>assert.equal(t.pass,(results[i].maxExtraPercent??-1)>=increase));
    }
  }
});

test('tool schema forbids unknown keys, invalid traffic and write requests',()=>{
  const scenario='Pool exhaustion';
  for(const args of [{scenario,approve:true},{scenario,increase:-1},{scenario,increase:null},
      {scenario,increase:101},{scenario,increase:0.5},{scenario:'Unknown'},null]){
    assert.throws(()=>callTool('simulate_recovery',args),{code:-32602});
  }
  assert.throws(()=>callTool('apply',{scenario}),{code:-32602});
  assert.throws(()=>session()([]),{code:-32600});
});
