'use strict';

// Index existing v0.4 runs as well as new ones. No duplication of model prose
// and no dependency on the dashboard's 100 most recent rows.
function openMemory(db) {
  db.exec(`CREATE INDEX IF NOT EXISTS incident_outcomes
    ON runs(json_extract(data,'$.proposal.hypothesis'),status)
    WHERE status IN ('Recovered','Rolled back')`);
  const query=db.prepare(`
    WITH ranked AS (
      SELECT id,status,rowid AS seq,
        count(*) OVER (PARTITION BY status) AS total,
        row_number() OVER (PARTITION BY status ORDER BY rowid DESC) AS rank
      FROM runs
      WHERE status IN ('Recovered','Rolled back')
        AND json_extract(data,'$.proposal.hypothesis')=?
        AND json_type(data,'$.verification')='object'
    )
    SELECT ranked.id,ranked.status,total,
      coalesce(json_extract(data,'$.closedAt'),json_extract(data,'$.time')) AS time,
      json_extract(data,'$.proposal.choice.i') AS action,
      json_extract(data,'$.verification.ms') AS latency,
      json_extract(data,'$.verification.error') AS errors
    FROM ranked JOIN runs ON runs.rowid=ranked.seq
    WHERE rank<=2 ORDER BY seq DESC`);
  return hypothesis=>{
    const memory={recovered:0,rolledBack:0,recent:[]};
    for (const {total,...item} of query.all(hypothesis)) {
      memory[item.status==='Recovered'?'recovered':'rolledBack']=total;
      memory.recent.push(item);
    }
    return memory;
  };
}
module.exports={openMemory};

// Exact cosine search over persisted, versioned vectors. Keeping a compact
// projection here avoids loading full transcripts on each search.
function openVectors(db) {
  const vectors=require('./vectors');
  db.exec(`CREATE TABLE IF NOT EXISTS memory_vectors(
    id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
    version INTEGER NOT NULL, entry TEXT NOT NULL)`);
  const version=1;
  const put=db.prepare('INSERT OR REPLACE INTO memory_vectors VALUES(?,?,?)');
  function index(run) {
    const entry=vectors.encode(run);
    if (entry) put.run(run.id,version,JSON.stringify(entry));
  }
  const missing=db.prepare(`SELECT r.data FROM runs r
    LEFT JOIN memory_vectors v ON v.id=r.id AND v.version=?
    WHERE r.status IN ('Recovered','Rolled back') AND v.id IS NULL`);
  for (const row of missing.iterate(version)) index(JSON.parse(row.data));
  const rows=db.prepare(`SELECT v.entry FROM runs r JOIN memory_vectors v ON v.id=r.id
    WHERE v.version=? AND r.status IN ('Recovered','Rolled back') ORDER BY r.rowid DESC`);
  function* entries() {
    for (const row of rows.iterate(version)) yield JSON.parse(row.entry);
  }
  return {index,entries,search:query=>vectors.search(entries(),query)};
}
module.exports.openVectors=openVectors;
