'use strict';
// Exercise the real provider on synthetic incidents with no user database.
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {newIncident,resolveIncident}=require('./investigation');
const {openVectors}=require('./memory');
const {openEmbeddings,ollamaEmbed}=require('./embeddings');

async function evaluate() {
  const db=new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE runs(id TEXT PRIMARY KEY,status TEXT,data TEXT)');
    const store=openVectors(db);
    for(let i=0;i<4;i++) {
      const run=resolveIncident(newIncident(i),true,false);
      db.prepare('INSERT INTO runs VALUES(?,?,?)').run(run.id,run.status,JSON.stringify(run));
      store.index(run);
    }
    const model=process.env.VALKYRIE_EMBED_MODEL||'all-minilm';
    const search=openEmbeddings(db,store,ollamaEmbed(model));
    const examples=[
      'insufficient capacity to handle incoming requests',
      'exhausted available sessions for queries',
      'banking refusal at point of sale',
      'frequent retrieval from persistent storage'
    ];
    let top=0;
    for(const [expected,query] of examples.entries()) {
      assert.equal(store.search(query).length,0);
      const {method,matches}=await search(query);
      assert.equal(method,'neural');
      const hit=matches[0];
      if(hit?.action===expected) top++;
      console.log(JSON.stringify({query,expected,found:hit?.action??null,score:hit?.score??null}));
    }
    const filtered=await search('card failures');
    assert.equal(filtered.method,'hybrid');
    assert.deepEqual(filtered.matches.map(m=>m.action),[2]);
    const {n}=db.prepare('SELECT count(*) AS n FROM neural_cache').get();
    assert.equal(n,4);
    console.log('Neural evaluation',JSON.stringify({model,top,cases:examples.length,cached:n}));
    assert.ok(top>0,'No correct top results');
  } finally {db.close();}
}
evaluate().catch(e=>{console.error(e.message);process.exitCode=1;});
