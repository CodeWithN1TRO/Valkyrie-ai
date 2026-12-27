# VALKYRIE

**An incident-response lab for testing recovery decisions before applying them.**

An overloaded checkout service starts dropping requests. Should you scale its workers, increase the connection pool, route around a bad payment service, or revert a cache change? VALKYRIE compares all four options under load, shows the evidence behind its recommendation, and waits for your decision. Everything runs against a simulated service.

[Container quick start](SANDBOX.md) · [Verification runs](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/workflows/lab.yml)

## Run locally

Use Node.js 24 or newer. The server uses built-in Node modules and SQLite. There are no npm dependencies or required AI keys.

```sh
git clone https://github.com/CodeWithN1TRO/Valkyrie-ai.git
cd Valkyrie-ai
node server.js
```

Open the full link printed in the terminal. Its fragment contains a temporary access token. Keep it private. The browser saves the token for the tab and removes it from the address bar. Each restart issues a new link. The lab binds to the local loopback interface and keeps reviews in `.valkyrie/lab.sqlite`.

**Offline option** — From the latest successful [verification run](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/workflows/lab.yml), download **VALKYRIE-offline** under Artifacts and extract the HTML file. Alternatively, open `index.html` directly, keeping the scripts and stylesheet beside it. To bundle the offline version into one file, run `python build.py` with Python 3 and open `VALKYRIE.html`. This mode uses browser storage when available and skips the server and optional AI advisers.

**Live monitoring** — The server dashboard reports process memory, uptime, API latency and error counts every three seconds. The checkout panels below it show simulated telemetry. To start the Docker Compose or local Kubernetes version and inspect Prometheus metrics, see the [sandbox guide](SANDBOX.md).

## Trace an outage

Run **Pool exhaustion**. The map marks the database as the direct fault. Following the dependency edges back to their callers shows why the cache, workers and checkout are impacted while payments remain normal. Select a service to read its measured signal and runbooks. Search for “connection pool” across all ten references or enter the runbook ID `DB-01`.

Approve the simulated recovery, then switch between **At detection** and **Current state**. The map changes snapshots without rerunning the incident. Run the same scenario with **Triple traffic** enabled, then start it once more. **Prior outcomes at detection** now includes a recovery and a rollback.

| Evidence | How VALKYRIE obtains it |
| --- | --- |
| Service impact | Traverse a five-node dependency graph in reverse from each out-of-range signal. The graph models the sandbox and does not discover a real cluster. |
| Runbooks | Rank short, bundled operating notes with BM25 plus a boost for direct faults and affected callers. Explicit searches require a matching term. |
| Incident memory | Query indexed SQLite outcomes by the classifier's nearest diagnosis, including rows older than the history panel. Show total recoveries and rollbacks, plus the last two examples of each. Declined and pending runs are excluded. Offline mode uses the browser's limited history. |
| Local model brief | When enabled, the model chooses search terms, receives up to four documents, and generates a short explanation with an ID from the retrieved set. Select the citation to inspect the source. |

The model may misinterpret a valid document. A citation must refer to a retrieved runbook relevant to the measured fault. A keyword match for a compound failure cannot introduce a second fault. This check does not verify every claim in the explanation. No generated text becomes a runbook or authorizes a change.

## Two-minute demo

| Try | What to look for |
| --- | --- |
| Run **Checkout overload**, then expand **Compare all recovery trials** | At 438 requests per second, checkout has 925 ms simulated latency and a 19.1% error rate. Six workers bring the projection to 181 ms. |
| Reload the server dashboard and approve | The pending plan survives the reload. Verification records the result. |
| Run the same scenario again | Incident memory retrieves the previous verified fix. |
| Enable **Triple traffic** before approval | Verification fails and restores the degraded snapshot. A rollback does not resolve the underlying incident. |
| Select **Compound failure** | No single action passes. Compare the six paired experiments at +10% and +100% traffic. The case stays escalated. |

Each run starts from a fresh baseline. Inspect previous runs in the history panel and export them as JSON. The server shows the latest 100 runs and retains older rows locally. Offline mode keeps up to 30 runs. Browser storage may be unavailable for file URLs.

## How a decision works

```mermaid
flowchart TD
    A[Simulated incident] --> B[Measure signals]
    B --> C[Trace affected callers]
    B --> D[Retrieve prior outcomes]
    B --> E[Compare recovery trials]
    C --> F[Retrieve relevant runbooks]
    D --> F
    F --> G[Optional local AI brief]
    E --> H{Single fix passes?}
    H -->|No| I[Escalate and show pairs]
    H -->|Yes| J[Operator review]
    G -. Advice only .-> J
    J -->|Approve| K[Verify simulation]
    J -->|Decline| L[Leave unchanged]
    K -->|Pass| M[Record recovery]
    K -->|Fail| N[Restore snapshot]
```


1. **Observe.** A capacity model calculates worker load, pool utilization, payment losses, cache misses, latency and error rate.
2. **Diagnose.** A five-nearest-neighbours classifier matches the four signals to 84 synthetic examples. The investigator inspects outliers and retrieves prior recoveries and rollbacks with the same nearest diagnosis.
3. **Simulate.** Each candidate runs against a separate state copy at current traffic and 10% higher traffic. Both trials must have latency below 350 ms and errors below 1%.
4. **Review.** The operator can approve or decline one pending plan. The server rechecks the stored state. A conditional database update prevents simultaneous decisions from closing a review twice.
5. **Verify.** Check the new sample, then commit the simulated change or restore the original snapshot.

The traffic slider changes the comparison only. Single fixes and pairs are re-evaluated from the original snapshot. A paired recovery can never be submitted for approval.

## Reproduce the benchmark

Run `npm run evaluate` or `node evaluate.js --json`. Each policy sees five incident types at 25 starting loads (81% to 129% in two-point increments). The first policy always attempts the classifier's choice. The second requires both simulated trials to pass. Each proposed action is evaluated as if approved, under three different traffic changes.

| Traffic at verification | Policy | Recovered | Failed attempts | Escalated | Of those, recoverable |
| --- | --- | ---: | ---: | ---: | ---: |
| Unchanged | Classifier | 100 | 25 | 0 | 0 |
| Unchanged | Simulation gate | 85 | 0 | 40 | 15 |
| +10% | Classifier | 85 | 40 | 0 | 0 |
| +10% | Simulation gate | 85 | 0 | 40 | 0 |
| +25% | Classifier | 57 | 68 | 0 | 0 |
| +25% | Simulation gate | 57 | 28 | 40 | 0 |

At +10%, the gate turns 40 failed attempts into escalations. With steady traffic, the same policy skips 15 fixes that would have worked. At +25%, 28 approved changes still fail. Verification and rollback therefore remain necessary. The benchmark uses the same synthetic capacity model for planning and scoring. It measures the trade-off in this simulator only and does not evaluate language models.

## Optional local investigation agents

The default dashboard runs without AI keys or model downloads. To use local generation, start [Ollama](https://ollama.com/) and use these commands in PowerShell. The first command downloads model weights if needed.

```powershell
ollama pull qwen2.5:1.5b
$env:VALKYRIE_MODEL = "qwen2.5:1.5b"
node server.js
```

On macOS or Linux, run `VALKYRIE_MODEL=qwen2.5:1.5b node server.js` once the same model is available. The server calls Ollama on loopback. The Compose image runs the deterministic sandbox by default.

Two specialist conversations share the model. Capacity checks workers and the database pool. Dependencies checks payment loss and cache misses. Specialists start with their assigned service names. The reviewer gets the overall latency and error rate. Each specialist requests measurements, then simulated fixes if a reading exceeds its limit. The measurement tool supplies percentages and describes how far each reading is above or below its limit. The model labels each service `normal` or `high` and summarizes its findings.

The server uses unrounded readings to decide when to require a simulation and to check both labels. A reading exactly at its limit counts as normal. If either label disagrees with the measurements, the server excludes the entire report. The other specialist can still contribute.

A search call retrieves graph-ranked runbooks, followed by a cited brief. The reviewer receives numeric findings, the retrieved texts and measured outcomes without past model prose. It checks signals and stress trials. If the reviewer picks a failed trial, it gets one more chance to read the trial results and submit a report. It cannot call another tool during that correction. Each model request times out after 30 seconds.

The trace marks rechecks. Tool errors, malformed specialist replies and unavailable models trigger a fallback to simulation. Rejected explanations stay out of the next prompt. Even a valid recommendation is advisory. Only the deterministic gate can offer an action and only the operator can approve it.

### Evaluate the model

With `VALKYRIE_MODEL` set and the model available, run `npm run evaluate:live`. The [live evaluation workflow](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/workflows/model.yml) runs the same code with a temporary loopback model, using only synthetic incidents. To compare the default policy with an experimental second attempt for specialists, run `npm run evaluate:live -- --recheck-specialists`. This gives a specialist whose labels conflicted with telemetry one fresh look at the same margins with four fixed examples. The experiment covers all four combinations of two labels. It is disabled in the dashboard.

- `validSpecialists` counts how many of the two reports passed the tool, format and telemetry checks. A correct report can identify zero faults.
- `specialists` gives each role's outcome. A `signal_mismatch` means at least one label disagreed with the readings. Other codes distinguish tool order, report shape, empty or overlong summaries, JSON parsing and model availability. The aggregate `specialistOutcomes` counts these results without logging rejected text.
- `byScope` separates reports from specialists with at least one injected fault from reports where both services were healthy. The evaluator checks accepted reports against the injected faults independently of the telemetry validator.
- `rechecks` records which roles received a second attempt and why. The summary counts those extra model requests in `extraCalls` and gives the number of successful second attempts in `corrections`.
- `firstPass` counts accepted specialist reports and matching reviewer recommendations before each role's own recheck. In the optional experiment, the reviewer can see specialist findings that passed on their second attempt.
- `source` is the validated citation ID or null when no valid brief was returned.
- `recommendation` gives the action name when a report passes validation.
- `review` is the index of a passing simulated action, -1 for an escalation recommendation, or null for a rejected or missing report.
- `agrees` compares that recommendation with the deterministic plan. Missing recommendations count as disagreements.

The test independently verifies that the model leaves the proposed action, service state and approval status unchanged. It runs one example per scenario. For the four single faults it seeds one prior outcome, including a rollback for payment loss. The compound case starts without a prior outcome. The generated summary is never scored as a successful recovery.

### Measured results · Qwen2.5 1.5B

The [named-action run](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/runs/52077939678) used Ollama 0.6.8 and model digest prefix `65ec06548149`. Timings measure one entire investigation on the hosted runner.

| Scenario | Source | Accepted specialist reports | Validated recommendation | Time |
| --- | --- | ---: | --- | ---: |
| Checkout overload | WK-01 | 0/2 | Scale checkout to six replicas | 42.5 s |
| Pool exhaustion | DB-01 | 0/2 | No valid review. Simulator fallback | 40.2 s |
| Payment outage | PY-01 | 0/2 | Switch to standby | 34.1 s |
| Cache regression | CA-01 | 1/2 | Roll back cache policy | 39.0 s |
| Compound failure | WK-01 | 0/2 | Escalate | 50.2 s |

The [earlier numeric-action run](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/runs/52077198223) produced one matching recommendation out of five and four accepted specialist reports out of ten. The named version produced four matching recommendations but only one accepted specialist report. Both runs returned five in-scope citations. The prompts and response formats changed together, so these small runs cannot isolate a causal effect. These are validation counts on synthetic inputs, not an accuracy estimate for real services.

**Known limitation:** the small model frequently fails specialist validation. A missing or invalid report is displayed as unavailable. The reviewer can still use the measured signals and trial results. A successful workflow means the model ran and the safeguards held, not that all AI answers were correct.

## Read-only MCP server

Run `node mcp.js` through a local MCP client supporting the [2025-11-25 protocol](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle). The process waits for newline-delimited JSON-RPC messages on standard input. It creates fresh synthetic scenarios and has no connection to your run history, model or approval server. No access token is required.

Example client configuration (replace the path with your absolute checkout path on the machine running the client):

```json
{
  "mcpServers": {
    "valkyrie": {
      "command": "node",
      "args": ["C:/projects/valkyrie-ai/mcp.js"]
    }
  }
}
```

| Tool | Inputs | Output |
| --- | --- | --- |
| `list_scenarios` | None | Scenario names and target limits |
| `inspect_incident` | `scenario` | Telemetry and nearest class |
| `simulate_recovery` | `scenario`, optional `increase` from 0 to 100 | Trial outcomes and any paired experiments |
| `traffic_limits` | `scenario` | Maximum passing extra traffic for each single fix at 1% increments |

Try asking the client “For Compound failure, which pair passes at 10% extra traffic? Does it still work at 100%?” The server only simulates changes. It has no write tools.

For the independent MCP interoperability check, install the optional test dependency in a Python virtual environment and run:

```sh
python -m pip install mcp==1.29.0
npm run test:mcp
```

## Development

| File | Purpose |
| --- | --- |
| `engine.js` | Synthetic telemetry, classification, trial comparison and rollback |
| `investigation.js` | Evidence collection, similar incidents and bounded model loop |
| `knowledge.js`, `map.js` | Dependency traversal, runbook search and interactive inspection |
| `memory.js` | Indexed recall of prior verified outcomes |
| `research.js`, `live-eval.js` | Structured generation, citation checks and live evaluation |
| `agents.js` | Concurrent specialists and validated reviewer handoff |
| `mcp.js` | Read-only tool interface over standard input and output |
| `evaluate.js` | Reproducible policy benchmark |
| `server.js` | Loopback HTTP API, session access and SQLite persistence |
| `telemetry.js` | Server measurements and Prometheus histograms |
| `Dockerfile`, `compose.yaml`, `deploy/kind.yaml` | Disposable deployment options |
| `app.js`, `index.html`, `style.css` | Shared offline and server dashboard |
| `test.js`, `*.test.js`, `ui-test.js` | Simulator, API, model contracts and dashboard logic |

Run `npm test` with Node 24+ and Python 3 available as `python`. The suite includes 16 synthetic workload cases, restart and concurrency checks, model doubles, and dashboard scripts running with DOM doubles against a real local HTTP server. The model tests use scripted responses. The synthetic cases share the simulator's assumptions and do not measure real production accuracy.

For a separate visual browser smoke test, after building the offline file:

```sh
python -m pip install playwright
python -m playwright install chromium
python smoke.py
```

This is a single-operator sandbox. It does not connect to production infrastructure, provide multi-user authentication, or claim real-world remediation accuracy.
