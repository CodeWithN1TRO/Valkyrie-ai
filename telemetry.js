'use strict';

const {performance} = require('node:perf_hooks');

// Measure only authenticated business API requests. Exclude the monitoring
// endpoints themselves, static assets and probes. No bodies, paths or IDs.
function telemetry(clock = () => performance.now()) {
  const started = clock();
  const recent = [];
  const total = {requests:0, errors:0, active:0};
  const histogram = [5, 20, 100, 250, 1000, 5000, 30000, Infinity]
    .map(bound=>({bound,count:0}));
  let sum = 0;

  function begin() {
    const start=clock();
    total.active++;
    let done=false;
    return function finish(status) {
      if (done) return;
      done=true;
      const end=clock();
      const duration=end-start;
      total.active--;
      total.requests++;
      if (status>=500) total.errors++;
      sum+=duration;
      for (const bucket of histogram) if(duration<=bucket.bound) bucket.count++;
      recent.push({end,duration});
      if (recent.length>512) recent.shift();
    };
  }

  function snapshot() {
    const now=clock();
    const window=recent.filter(r=>r.end>now-60000).map(r=>r.duration).sort((a,b)=>a-b);
    const p95=window[Math.ceil(window.length*.95)-1];
    return {
      ...total,
      seconds:Math.floor((now-started)/1000),
      rssBytes:process.memoryUsage().rss,
      sampled:window.length,
      p95ms:p95===undefined ? null : Math.round(p95*100)/100,
      time:new Date().toISOString()
    };
  }

  function prometheus() {
    const s=snapshot();
    const lines=[];
    function metric(key,kind,help,value) {
      const name='valkyrie_'+key;
      lines.push('# HELP '+name+' '+help,'# TYPE '+name+' '+kind,name+' '+value);
    }
    metric('uptime_seconds','gauge','Time since the HTTP service started.',s.seconds);
    metric('resident_memory_bytes','gauge','Resident memory of the Node process.',s.rssBytes);
    metric('api_active','gauge','Business API requests in progress.',s.active);
    metric('api_errors_total','counter','Business API server errors and aborted requests.',s.errors);
    const name='valkyrie_api_duration_seconds';
    lines.push('# HELP '+name+' Service time for completed business API calls.',
      '# TYPE '+name+' histogram');
    for (const {bound,count} of histogram) {
      const le=Number.isFinite(bound) ? bound/1000 : '+Inf';
      lines.push(name+'_bucket{le="'+le+'"} '+count);
    }
    lines.push(name+'_sum '+sum/1000,name+'_count '+s.requests);
    return lines.join('\n')+'\n';
  }

  return {begin,snapshot,prometheus};
}

module.exports={telemetry};
