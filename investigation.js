'use strict';

// Both policies have the same read-only tool surface. The model can order the
// investigation. It cannot write state, approve an action or supply code.
const engine = typeof module === 'undefined'
  ? { inject, decide, actions, faults, signals, observe, plan, apply, healthy }
  : require('./engine.js');

const kb = typeof module==='undefined' ? knowledge : require('./knowledge');

function investigate(state, history = []) {
  const proposal = engine.plan(state);
  if (!proposal) throw Error('Healthy workload');
  const { before, hypothesis, trials, choice } = proposal;
  const evidence=kb.evidence(proposal);
  const outliers=before.features.flatMap((v,i)=>v>kb.limits[i]?[i]:[]);
  const outcomes=typeof history==='function'?history(hypothesis):kb.recall(history,hypothesis);
  const last=outcomes.recent.find(item=>item.status==='Recovered');
  const memory=(last ? outcomes.recovered+' similar recoveries. Last verified fix: '+
    engine.actions[last.action]+'.' : 'No verified recovery for this diagnosis yet.')+
    (outcomes.rolledBack?' Previous rollbacks: '+outcomes.rolledBack+'.':'');
  const probes = {
    signals: outliers.map(i => engine.signals[i] + ' at ' +
      Math.round(before.features[i] * 100) + '%').join(' · ') || 'No isolated signal.',
    history: memory,
    stress: trials.filter(t => t.pass).length + ' of 4 changes passed at both loads.',
  };
  const trace = [
    ['Observer', before.ms + ' ms latency · ' + before.error + '% errors.'],
    ['Diagnosis', engine.faults[hypothesis] + ' is the closest match among 84 synthetic samples.']
  ];
  // Traverse only affected dependencies, then verify every candidate.
  for (const i of outliers) {
    const target = ['workers', 'database', 'payments', 'cache'][i];
    const detail = [
      state.requests + ' req/s across ' + state.replicas + ' replicas.',
      state.pool + ' connection slots available.',
      Math.round(state.loss * 100) + '% of payment attempts failed.',
      Math.round(state.miss * 100) + '% of reads reached the database.'
    ][i];
    trace.push(['Inspect ' + target, detail]);
  }
  trace.push(['Incident memory', memory], ['Simulator', probes.stress],
    ['Policy', choice ? 'Operator approval required.' :
      'No single action satisfies both limits. Escalated to an operator.']);
  if (proposal.pairs.length) {
    const candidate = proposal.pairs.find(t=>t.pass);
    const summary = candidate ? candidate.action+' passes in simulation. This pair cannot be approved.'
      : 'No pair passed the stress test.';
    trace.splice(-1,0,['Paired experiments',summary]);
  }
  return {trace, probes, proposal, evidence, outcomes};
}

// The caller supplies a local model transport so protocol tests can run offline.
async function consult(proposal, probes, ask, specialists = [], references = {}, onRecheck = null) {
  const messages = [
    {role: 'system', content: 'Investigate a simulated checkout incident. Return one JSON object per turn. First request evidence with {"tool":"signals"}, {"tool":"history"}, or {"tool":"stress"}. Each tool is read-only, one use each. After checking signals and stress, copy the exact name of a PASS action into the action field of your report. Choose Escalate if all actions FAIL. Explain in at most twelve words. Never invent evidence.'},
    {role: 'user', content: JSON.stringify({ms:proposal.before.ms, errorPct:proposal.before.error,
      specialists, references, actions:engine.actions, limits:'latency < 350 ms and errors < 1% at both loads'})}
  ];
  const used = new Set();
  let rechecking=false;
  // Up to three evidence requests, one report and one optional correction.
  for (let turn = 0; turn < 5; turn++) {
    const response = await ask(messages);
    const {tool, summary} = response;
    const action=typeof response.action!=='string' ? response.action :
      response.action==='Escalate' ? -1 :
      engine.actions.includes(response.action) ? engine.actions.indexOf(response.action) : undefined;
    if (tool === 'report') {
      if (!used.has('signals') || !used.has('stress') ||
          !Number.isInteger(action) || action < -1 || action > 3 ||
          typeof summary !== 'string' || !summary.trim() || summary.length > 600)
        throw Error('Malformed or incomplete report');
      if (action !== -1 && !proposal.trials[action]?.pass) {
        if (rechecking || !onRecheck) throw Error('Failed trial');
        rechecking=true;
        onRecheck();
        // Keep the tool history, but never replay an untrusted explanation.
        messages.push(
          {role:'assistant',content:JSON.stringify({tool,action:engine.actions[action]})},
          {role:'user',content:'That action failed its trial. Check these results again. '+
            proposal.trials.map(t=>(t.pass?'PASS':'FAIL')+' — '+t.action).join('. ')+
            '. Return a report naming a PASS action exactly, or Escalate if all failed.'}
        );
        continue;
      }
      return {tools:[...used], action, summary:summary.trim()};
    }
    if (rechecking || !['signals','stress','history'].includes(tool) || used.has(tool))
      throw Error('Invalid tool');
    used.add(tool);
    const result = tool === 'stress' ? proposal.trials.map(t=>({
      action:t.action,result:t.pass?'PASS':'FAIL',ms:t.stress.ms,errorPct:t.stress.error
    })) : probes[tool];
    const evidence={tool,result};
    if (used.has('signals') && used.has('stress')) {
      evidence.decision=proposal.trials.map(t=>t.action+' — '+(t.pass?'PASS':'FAIL'));
      evidence.instruction='Copy a PASS action exactly. If all FAIL choose Escalate.';
    }
    messages.push({role:'assistant', content:JSON.stringify({tool})},
      {role:'user', content:JSON.stringify(evidence)});
  }
  throw Error('Investigation limit');
}

function newIncident(index, history = [], search) {
  const original = index === 4 ? {...engine.inject(0),loss:.38} : engine.inject(index);
  const {proposal,trace,probes,evidence,outcomes} = investigate(original,history);
  const memory=typeof module==='undefined'?vectors:require('./vectors');
  const similar=search ? search(proposal.before) :
    Array.isArray(history) ? memory.offline(history,proposal.before) : [];
  return {
    id:crypto.randomUUID(), time:new Date().toISOString(),
    name:engine.faults[index] || 'Compound failure', original, state:{...original},
    proposal, trace, probes, evidence, outcomes, similar, status:proposal.choice ? 'Review' : 'Escalated'
  };
}

function resolveIncident(run, approve, drift) {
  const result = engine.decide(run, approve, drift);
  const message = !approve ? 'Operator declined the plan. No change applied.'
    : result.status === 'Recovered' ? 'Verification passed at ' + result.verification.ms + ' ms.'
    : 'Observed ' + result.verification.ms + ' ms. Restored the degraded snapshot.';
  result.trace = [...run.trace,[approve ? 'Verification' : 'Decision',message]];
  result.closedAt = new Date().toISOString();
  return result;
}

if (typeof module !== 'undefined') module.exports = {newIncident,resolveIncident,consult};
