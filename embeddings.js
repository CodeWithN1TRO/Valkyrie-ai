'use strict';
const vectors=require('./vectors');

// Only these canonical labels describe stored incidents to the local encoder.
// Equal signatures reuse the same embedding, regardless of the incident ID.
const descriptions=[
  'Worker overload. Too few replicas to handle incoming requests.',
  'Database connection pool exhausted. SQL queries wait for an available slot.',
  'Payment outage. Banking transactions and credit card charges are declined.',
  'Cache regression. Repeated reads miss cached data and hit storage.',
  'Slow response time.', 'Requests failed.', 'Multiple simultaneous faults.',
  'Recovered after the fix.', 'Verification failed and the fix was rolled back.'
];
function describe(axes) {
  return descriptions.filter((_,i)=>axes[i]>0).join(' ');
}
function normalize(row) {
  if(!Array.isArray(row)||!row.length||row.length>16384||!row.every(Number.isFinite))
    throw Error('Invalid embedding');
  const length=Math.hypot(...row);
  if(!Number.isFinite(length)||!length) throw Error('Invalid embedding norm');
  return row.map(value=>value/length);
}

function ollamaEmbed(model) {
  const endpoint='http://127.0.0.1:11434/api/';
  async function call(path,signal,body) {
    const response=await fetch(endpoint+path,{signal,redirect:'error',
      ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
    if(!response.ok) throw Error('Local encoder unavailable');
    return response.json();
  }
  return {
    async identity(signal) {
      const {models}=await call('tags',signal);
      const tag=models.find(t=>t.name===model||t.name===model+':latest');
      if(!tag?.digest || tag.remote_host || tag.remote_model || /[-:]cloud$/i.test(model))
        throw Error('Select an installed local embedding model');
      return tag.name+'@'+tag.digest;
    },
    async embed(input,signal) {
      return (await call('embed',signal,{model,input,truncate:false})).embeddings;
    }
  };
}

function openEmbeddings(db,store,provider) {
  const basic=(query,method='concept')=>({method,matches:store.search(query)});
  if(!provider) return async query=>basic(query);
  db.exec(`CREATE TABLE IF NOT EXISTS neural_cache(
    model TEXT NOT NULL, description TEXT NOT NULL, vector TEXT NOT NULL,
    PRIMARY KEY(model,description))`);
  const get=db.prepare('SELECT vector FROM neural_cache WHERE model=? AND description=?');
  const put=db.prepare('INSERT OR REPLACE INTO neural_cache VALUES(?,?,?)');
  let active=0;
  return async query=>{
    if(active>=2) return basic(query,'fallback');
    active++;
    try {
      const docs=new Set();
      for(const entry of store.entries()) docs.add(describe(entry.vector));
      if(!docs.size) return basic(query);
      const signal=AbortSignal.timeout(15000);
      const model=await provider.identity(signal);
      const cache=new Map(), missing=[];
      for(const text of docs) {
        const cached=get.get(model,text);
        if(cached) cache.set(text,normalize(JSON.parse(cached.vector)));
        else missing.push(text);
      }
      const axes=vectors.axesFor(query);
      const input=typeof query==='string'?query:describe(axes);
      // Query vectors are ephemeral. Only canonical document vectors are cached.
      const batch=await provider.embed([input,...missing],signal);
      if(!Array.isArray(batch)||batch.length!==missing.length+1) throw Error('Unexpected batch');
      const [target,...rows]=batch.map(normalize);
      missing.forEach((text,i)=>cache.set(text,rows[i]));
      const similarities=new Map();
      for(const [text,row] of cache) {
        if(row.length!==target.length) throw Error('Dimension mismatch');
        similarities.set(text,target.reduce((sum,value,i)=>sum+value*row[i],0));
      }
      for(const text of missing) put.run(model,text,JSON.stringify(cache.get(text)));
      const matches=vectors.search(store.entries(),query,5,vector=>{
        const score=similarities.get(describe(vector));
        if(score===undefined) throw Error('Index changed during search');
        return score;
      });
      return {method:axes.some(Boolean)?'hybrid':'neural',matches};
    } catch {
      return basic(query,'fallback');
    } finally {active--;}
  };
}
module.exports={openEmbeddings,ollamaEmbed};
