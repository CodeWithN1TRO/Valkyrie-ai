'use strict';
const test=require('node:test');
const {spawn,execFile}=require('node:child_process');
const {once}=require('node:events');
const {createInterface}=require('node:readline');
const {mkdtempSync,rmSync,copyFileSync,readFileSync,statSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const assert=require('node:assert/strict');
const exec=require('node:util').promisify(execFile);

test('image file set runs standalone, hides access links and persists a pending review', {timeout:20000},async t=>{
  const cwd=mkdtempSync(join(tmpdir(),'valkyrie-image-'));
  let processUnderTest;
  t.after(()=>{
    processUnderTest?.kill();
    rmSync(cwd,{recursive:true,force:true});
  });
  const dockerfile=readFileSync('Dockerfile','utf8');
  for(const line of dockerfile.split('\n').filter(l=>l.startsWith('COPY '))){
    for(const file of line.split(' ').slice(1,-1)) copyFileSync(file,join(cwd,file));
  }
  let previous;
  for(const phase of ['prepare','verify']) {
    const env={...process.env,VALKYRIE_CONTAINER:'1',PORT:'0',VALKYRIE_MODEL:''};
    const child=spawn(process.execPath,['server.js'],{cwd,env,stdio:['ignore','pipe','inherit']});
    processUnderTest=child;
    const line=await Promise.race([
      once(createInterface({input:child.stdout}),'line').then(([msg])=>msg),
      once(child,'exit').then(()=>{throw Error('Exited before startup');})
    ]);
    assert.match(line,/VALKYRIE ready/);
    assert.doesNotMatch(line,/#|[a-f0-9]{64}/);
    const file=join(cwd,'.valkyrie','operator-url');
    const url=new URL(readFileSync(file,'utf8').trim());
    if(process.platform!=='win32') assert.equal(statSync(file).mode & 0o777,0o600);
    assert.ok(url.hash!==previous);
    previous=url.hash;
    env.PORT=url.port;
    await exec(process.execPath,['healthcheck.js'],{cwd,env});
    await exec(process.execPath,[join(__dirname,'deploy/check.js'),phase],{cwd,env});
    const exit=once(child,'exit');
    child.kill();
    await exit;
    processUnderTest=null;
  }
});
