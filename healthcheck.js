'use strict';
const target = process.argv[2]==='live' ? 'healthz' : 'readyz';
fetch('http://127.0.0.1:'+(process.env.PORT || 8787)+'/'+target,{
  redirect:'error',signal:AbortSignal.timeout(2000)
}).then(response=>process.exit(response.status===200?0:1)).catch(()=>process.exit(1));
