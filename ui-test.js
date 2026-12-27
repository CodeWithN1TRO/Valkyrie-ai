'use strict';
// Exercise the actual bundled scripts with DOM doubles, including refresh.
const vm = require('node:vm'), assert = require('node:assert/strict');
const html = require('node:fs').readFileSync('VALKYRIE.html','utf8');
let log;

async function openPage(service) {
  const mode = service ? 'server' : 'offline';
  const elements = {};
  function node() {
    return {style:{},setAttribute(){},dataset:{}, replaceChildren(){}, append(){}};
  }
  function getElementById(id) {
    assert.ok(html.includes('id="'+id+'"'),id+' missing from HTML');
    return elements[id] ??= node();
  }
  const context = vm.createContext({
    document:{getElementById,createElement:node,documentElement:{dataset:{mode}}},
    Option: function(){}, crypto, AbortSignal, setTimeout:()=>1,clearTimeout:()=>{},
    location:{hash:'#'+service?.token,pathname:'/'},
    sessionStorage:{setItem(){}},history:{replaceState(){}},
    fetch:(path,config)=>fetch('http://127.0.0.1:'+service.server.address().port+path,config),
    localStorage:{getItem:()=>log,setItem:(_,v)=>log=v}
  });
  for (const [,code] of html.matchAll(/<script>(.*?)<\/script>/gs)) vm.runInContext(code,context);
  await vm.runInContext('ready',context);
  assert.equal(elements.notice.hidden,true,elements.notice.textContent);
  return elements;
}
async function test() {
  let page = await openPage();
  assert.equal(page.runtime.hidden,true);
  for (const [value,button,outcome] of [[0,'yes','Recovered'],[1,'no','Declined'],[2,'yes','Rolled back'],[4,null,'Escalated']]) {
    page.scenario.value=value;
    await page.launch.onclick();
    assert.equal(page.notice.hidden,true,page.notice.textContent);
    if (button) {
      page=await openPage();
      assert.equal(page.status.textContent,'Review');
      assert.equal(page.launch.disabled,true);
      page.drift.checked=value===2;
      await page[button].onclick();
    }
    if (outcome==='Escalated') {
      assert.equal(page.paired.hidden,false);
      page.traffic.value='100';
      page.traffic.oninput();
      assert.equal(page.percent.textContent,'+100%');
      assert.equal(page.decision.hidden,true);
      assert.equal(page.yes.disabled,true);
    }
    assert.equal(page.status.textContent,outcome);
    assert.equal(JSON.parse(log)[0].status,outcome);
  }
  console.log('Offline UI and review persistence passed');
  const service = require('./server').createService(':memory:');
  service.server.listen(0,'127.0.0.1');
  await require('node:events').once(service.server,'listening');
  try {
    page = await openPage(service);
    assert.equal(page.runtime.hidden,false);
    assert.match(page.ram.textContent,/MiB/);
    assert.equal(page.calls.textContent,1);
    page.pause.onclick();
    assert.equal(page.freshness.textContent,'Paused');
    await page.pause.onclick();
    assert.match(page.freshness.textContent,/Live/);
    page.scenario.value=3;
    await page.launch.onclick();
    assert.equal(page.status.textContent,'Review');
    page = await openPage(service);
    assert.equal(page.status.textContent,'Review');
    await page.yes.onclick();
    page = await openPage(service);
    assert.equal(page.status.textContent,'Recovered');
    assert.equal(page.scenarioLabel.textContent,'Cache regression');
    console.log('UI scripts with a live HTTP server and SQLite passed');
  } finally {
    service.server.close();
  }
}
test().catch(e=>{ console.error(e); process.exitCode=1; });
