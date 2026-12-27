'use strict';

// Local MCP over stdio. No HTTP listener, database or model access.
// Every tool is a pure query over a new copy of a synthetic scenario.
const {createInterface} = require('node:readline');
const {once} = require('node:events');
const {faults,signals,explore} = require('./engine');
const {newIncident} = require('./investigation');
const {version} = require('./package.json');

const scenarios = [...faults,'Compound failure'];
const input = {type:'string', enum:scenarios, description:'Name from list_scenarios.'};
const increase = {type:'integer', minimum:0, maximum:100, default:10,
  description:'Additional traffic as an integer percentage.'};
function descriptor(name, description, properties={}, required=[]) {
  return {
    name,description,
    inputSchema:{type:'object',properties,required,additionalProperties:false},
    annotations:{readOnlyHint:true, destructiveHint:false, idempotentHint:true, openWorldHint:false}
  };
}
const tools = [
  descriptor('list_scenarios','List synthetic incidents and the two recovery limits.'),
  descriptor('inspect_incident','Inspect baseline telemetry and classifier output. No real service is queried.',
    {scenario:input},['scenario']),
  descriptor('simulate_recovery','Compare four simulated changes. If all fail, also compare six pairs. No change can be executed.',
    {scenario:input,increase},['scenario']),
  descriptor('traffic_limits','Find the highest passing extra traffic percentage from 0 to 100 for each single change. Null means it failed at baseline.',
    {scenario:input},['scenario'])
];

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function problem(code,message) {
  throw Object.assign(new Error(message),{code});
}
function callTool(name,args={}) {
  const tool = tools.find(x=>x.name===name);
  if (!tool) problem(-32602,'Unknown tool');
  if (!isObject(args) || Object.keys(args).some(k=>!Object.hasOwn(tool.inputSchema.properties,k)))
    problem(-32602,'Unexpected arguments');
  if (name==='list_scenarios') return {scenarios,limits:{latencyMsBelow:350,errorPercentBelow:1}};
  const index=scenarios.indexOf(args.scenario);
  if(index<0) problem(-32602,'Choose a scenario from list_scenarios');
  const extra = args.increase===undefined?10:args.increase;
  if(!Number.isInteger(extra)||extra<0||extra>100) problem(-32602,'Expected 0–100 percent');
  const {original,proposal:{before,hypothesis}}=newIncident(index);
  if(name==='inspect_incident') return {
    scenario:args.scenario,requestsPerSecond:original.requests,latencyMs:before.ms,errorPercent:before.error,
    signals:Object.fromEntries(signals.map((s,i)=>[s,before.features[i]])),
    closestMatch:faults[hypothesis]
  };
  if(name==='simulate_recovery') {
    const {trials,pairs}=explore(original,extra);
    const summarize = t=>({action:t.action,pass:t.pass,stressLatencyMs:t.stress.ms,stressErrorPercent:t.stress.error});
    return {scenario:args.scenario,increase:extra,single:trials.map(summarize),pairs:pairs.map(summarize)};
  }
  // Scan the whole bounded grid without assuming a monotone response curve.
  const results=explore(original,0).trials.map(t=>({action:t.action,maxExtraPercent:null}));
  for(let pct=0;pct<=100;pct++) {
    for(const trial of explore(original,pct).trials)
      if(trial.pass) results[trial.i].maxExtraPercent=pct;
  }
  return {scenario:args.scenario,results};
}

function session() {
  let phase='new';
  return function handle(message) {
    if (!isObject(message) || message.jsonrpc!=='2.0' || typeof message.method!=='string' ||
        ('id' in message && typeof message.id!=='string' && !Number.isSafeInteger(message.id)))
      problem(-32600,'Invalid request');
    const {method,params={}}=message;
    if (!('id' in message)) {
      if (method==='notifications/initialized' && phase==='negotiated') phase='ready';
      return;
    }
    if(!isObject(params)) problem(-32602,'Expected object parameters');
    if(method==='ping') return {};
    if(method==='initialize' && phase==='new') {
      if(typeof params.protocolVersion!=='string' || !isObject(params.capabilities) ||
          !isObject(params.clientInfo)) problem(-32602,'Invalid initialization');
      phase='negotiated';
      return {protocolVersion:'2025-11-25',capabilities:{tools:{listChanged:false}},
        serverInfo:{name:'valkyrie-ai',version}};
    }
    if(phase!=='ready') problem(-32002,'Initialize before using tools');
    if(method==='tools/list') return {tools};
    if(method==='tools/call') {
      const result=callTool(params.name,params.arguments);
      return {content:[{type:'text',text:JSON.stringify(result)}],structuredContent:result};
    }
    problem(-32601,'Method not found');
  };
}

async function serve() {
  const handle=session();
  const lines=createInterface({input:process.stdin,crlfDelay:Infinity});
  for await (const line of lines) {
    let message,reply;
    try {
      message=JSON.parse(line);
      const result=handle(message);
      if(result===undefined) continue;
      reply={jsonrpc:'2.0',id:message.id,result};
    } catch(e) {
      const code=e instanceof SyntaxError?-32700:Number.isInteger(e.code)?e.code:-32603;
      const id=code===-32600 ? null : message?.id ?? null;
      const description=code===-32700?'Parse error':code===-32603?'Internal error':e.message;
      reply={jsonrpc:'2.0',id,error:{code,message:description}};
    }
    if(!process.stdout.write(JSON.stringify(reply)+'\n')) await once(process.stdout,'drain');
  }
}

if(require.main===module) serve().catch(()=>{process.exitCode=1;});
module.exports={callTool,session};
