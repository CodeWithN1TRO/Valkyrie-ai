// Exercise the inline scripts with minimal DOM doubles. See smoke.py for browser tests.
const vm=require('node:vm'), assert=require('node:assert/strict');
const html=require('node:fs').readFileSync('VALKYRIE.html','utf8');
const elements={};
function getElementById(id){
  return elements[id]??={replaceChildren(){},append(){},selectedOptions:[{text:'test'}]};
}
let log;
const context=vm.createContext({document:{getElementById,createElement:()=>({})},
  localStorage:{getItem:()=>null,setItem:(k,v)=>log=JSON.parse(v)}});
for(const [,code] of html.matchAll(/<script>(.*?)<\/script>/gs))vm.runInContext(code,context);
for(const [value,button,outcome] of [[0,'yes','Recovered'],[1,'no','Declined'],[2,'yes','Rolled back'],[4,null,'Escalated']]){
  elements.scenario.value=value;
  elements.launch.onclick();
  if(button){
    assert.equal(elements.status.textContent,'Review');
    getElementById('drift').checked=value===2;
    elements[button].onclick();
  }
  assert.equal(elements.status.textContent,outcome);
  assert.equal(log[0].status,outcome);
}
console.log('Offline UI logic passed');
