'use strict';

// Reproducible stress sweep. The baseline picks the nearest class's action.
// The gate requires both the current and +10% trials. The evaluation workload
// is hidden from both policies until after each decision.
const {inject,observe,healthy,apply,plan} = require('./engine');

function evaluate() {
  const rows=[];
  for(const drift of [0,10,25]) {
    for(const policy of ['Classifier','Simulation gate']) {
      const stats={policy,drift,incidents:0,recovered:0,failed:0,escalated:0,missed:0};
      for(let type=0;type<5;type++) {
        for(let pct=81;pct<=129;pct+=2) {
          const state=type===4 ? {...inject(0,pct/100),loss:.38} : inject(type,pct/100);
          const proposal=plan(state);
          if(!proposal) continue;
          stats.incidents++;
          const choice=policy==='Classifier' ? proposal.hypothesis : proposal.choice?.i;
          const verify=i=>healthy(observe({...apply(state,i),requests:state.requests*(1+drift/100)}));
          if(choice===undefined) {
            stats.escalated++;
            if(proposal.trials.some(t=>verify(t.i))) stats.missed++;
          } else if(verify(choice)) stats.recovered++;
          else stats.failed++;
        }
      }
      rows.push(stats);
    }
  }
  return rows;
}
if(require.main===module) {
  const rows=evaluate();
  if(process.argv.includes('--json')) console.log(JSON.stringify(rows,null,2));
  else {
    console.log('Synthetic checkout sweep. Drift is the extra traffic (%) at verification.');
    console.table(rows);
    console.log('Missed is the subset of escalations where a single fix would have worked.');
  }
}
module.exports={evaluate};
