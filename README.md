# VALKYRIE

**A local incident-response lab for testing how AI agents investigate outages and recommend fixes.**

An overloaded checkout service starts dropping requests. Should you scale its workers, increase the connection pool, route around a bad payment service, or revert a cache change? VALKYRIE compares all four options under load, shows the evidence behind its recommendation, and waits for your decision. Everything runs against a simulated service.

[What changed in 0.7](#accounts-neural-search-and-voice) · [Container quick start](SANDBOX.md) · [Model evaluation](#evaluate-the-model) · [Verification runs](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/workflows/lab.yml)

![Pool exhaustion in the offline dashboard with a ten-minute forecast, two verified outcomes and a dependency map](docs/dashboard.png)

[Mobile view](docs/mobile.png) · [Sign-in screen](docs/signin.png) · [v0.7.0 verification](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/runs/52156445301)

## Run locally

Use Node.js 24 or newer. The server uses built-in Node modules and SQLite. There are no npm dependencies or required AI keys.

```sh
git clone https://github.com/CodeWithN1TRO/Valkyrie-ai.git
cd Valkyrie-ai
node server.js
```

On a fresh installation the server starts in solo demo mode. Open the full link printed in the terminal. Its fragment contains a temporary access token. Keep it private. The browser saves the token for the tab and removes it from the address bar. Each restart issues a new link. The lab binds to the local loopback interface and keeps reviews in `.valkyrie/lab.sqlite`.

**Offline option** — From the latest successful [verification run](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/workflows/lab.yml), download **VALKYRIE-offline** under Artifacts and extract the HTML file. Alternatively, open `index.html` directly, keeping the scripts and stylesheet beside it. To bundle the offline version into one file, run `python build.py` with Python 3 and open `VALKYRIE.html`. This mode uses browser storage when available and skips the server and optional AI advisers.

**Live monitoring** — The server dashboard reports process memory, uptime, API latency and error counts every three seconds. When a model is enabled, a separate event stream tracks its work. The checkout panels below it show simulated telemetry. To start the Docker Compose or local Kubernetes version and inspect Prometheus metrics, see the [sandbox guide](SANDBOX.md).

## Accounts, neural search and voice

### Named accounts

Stop the native Node server and create the first operator in the checkout. The command prompts for a hidden passphrase twice. Supply 15–256 characters. There are no preset passwords.

```sh
node accounts.js set raunak operator
node accounts.js set investigator analyst
node accounts.js set observer viewer
node server.js
```

Only the first command is necessary to enable accounts. Once a user exists, the server switches to the sign-in page and disables the demo bearer link. To require accounts even on an empty database, set `VALKYRIE_AUTH=accounts`. The offline file is an independent simulator with its own history. It cannot access this server's runs.

| Permission | Viewer | Analyst | Operator |
| --- | :---: | :---: | :---: |
| Inspect and export the shared lab history | Yes | Yes | Yes |
| Query memory and inspect forecasts | Yes | Yes | Yes |
| Launch an incident | No | Yes | Yes |
| Approve or decline a recovery | No | No | Yes |

Start an incident as the analyst, then sign out and sign back in as the operator. Approve or decline the pending recovery. The completed record identifies who started the incident and who decided the outcome. The server checks permissions again when an investigation completes. An operator can also review their own incident.

Use `node accounts.js set NAME ROLE` to reset an account and its passphrase. Use `node accounts.js disable NAME` to revoke access. Account administration requires access to the local filesystem. See the [session and TLS guide](SANDBOX.md#named-sessions-and-tls) for deployment boundaries.

### Local neural search

Install [Ollama](https://ollama.com/) on the machine serving the dashboard. The embedding model is independent of the optional chat model. Start the server with these commands in PowerShell.

```powershell
ollama pull all-minilm
$env:VALKYRIE_EMBED_MODEL = "all-minilm"
node server.js
```

On Linux or macOS, pull the same model and run `VALKYRIE_EMBED_MODEL=all-minilm node server.js`. Approve several different simulated recoveries, then search incident memory for `banking refusal at point of sale`. The search method appears alongside the results. Run `npm run evaluate:embeddings` for a four-query synthetic check against a fresh in-memory database.

- **Neural similarity** ranks queries outside the built-in vocabulary by cosine similarity. A score below 0.25 is excluded for a result with no shared concept.
- **Hybrid search** combines 60% concept similarity with 40% positive neural similarity. Explicit service and outcome filters still apply.
- **Concept fallback** handles an unavailable encoder, invalid vectors, a 15-second timeout or two ongoing embedding requests. Without an encoder, the default is concept search.

Search sends the query and standardized descriptions of the observed fault and outcome to the local Ollama endpoint. SQLite caches only the standardized descriptions and their embeddings, keyed by model name and digest. Search queries, account names and old model prose stay out of the embedding cache. Scores rank outcomes by similarity.

### Incident assistant

Open **Incident assistant** and type a question or select **Start mic** for one English utterance. The browser may send audio to its speech provider. Use text for private questions. Voice recognition support varies. Read-aloud uses a local English voice when available. VALKYRIE never starts recording automatically.

| Ask | Result |
| --- | --- |
| What happened? | Current status, latency, errors and the model brief if present |
| Forecast at 8 percent | Time to the first breach using the selected forecast basis |
| Find card failures | Closest verified outcome and the measurements after applying the fix |
| Agent status | Live or recorded agent states |
| Recovery plan | The proposed action, stress test and decision status |

The same limited command parser handles voice and text. It reads lab evidence and can query incident memory. It has no action to launch, approve or decline a change. Recognition transcripts stay in the current page unless the question explicitly searches memory, in which case the search term is submitted to the lab.

## Forecast, search and live progress

**Predict the next failure.** Run **Checkout overload** and switch the forecast between **Current state** and **After proposed fix**. At 5% growth per minute, six workers pass the short stress test, but the model projects an error rate of 1.1% at 6m 10s, around 573 requests per second. Set growth to zero to compare. The graph draws latency in milliseconds. A vertical marker shows the first sample where latency reaches 350 ms or errors reach 1%, whichever comes first.

The forecast evaluates 121 samples, including the starting point and the ten-minute endpoint. Each minute adds a constant percentage of starting traffic. It holds all other inputs fixed. A zero-second breach means the starting state already fails. No breach only covers this horizon. This is a scenario projection under a chosen traffic ramp, with no external telemetry or learned demand model. Forecast settings never affect the approval test.

**Find a similar incident.** Approve **Payment outage** and **Checkout overload**, then launch **Compound failure**. Incident memory can retrieve both outcomes even though the classifier selects one nearest diagnosis. Expand a result to inspect its verified action, timestamp, latency, errors and shared evidence. Search for `card processor` to find payments, `SQL connections` for the database or `rolled back` to inspect failed recoveries. Clear the field to restore the ranking saved at detection.

The built-in encoder maps telemetry and a small domain vocabulary into nine dimensions. Four represent the services, two capture latency and error breaches, one captures simultaneous faults and two represent recovery or rollback. Search ranks by exact cosine similarity and returns at most five results, breaking ties by recency. An explicit service or outcome must match. Scores express similarity on these axes. Unknown vocabulary can return no matches.

SQLite stores versioned vectors alongside closed runs and backfills older verified outcomes on startup. Each decision and its vector commit together. Search scans the vectors, so cost grows linearly with verified history. Offline mode computes the same ranking over retained browser records. The reviewer can see up to three related outcomes beyond the existing diagnosis history, without receiving historical model prose.

**Watch a live investigation.** [Enable the optional local model](#optional-local-investigation-agents) and run an incident. Capacity and Dependencies start together. Search, Brief and Review follow. The activity panel updates on each model call and validation result. It shows call counts and elapsed time at the last transition. A fallback keeps invalid advice out of the decision. Reload during a run to reconnect. Completed activity is saved with the incident. The offline file makes no Ollama calls. The server can run neural search independently of these agents.

## Trace an outage

Run **Pool exhaustion**. The map marks the database as the direct fault. Following the dependency edges back to their callers shows why the cache, workers and checkout are impacted while payments remain normal. Select a service to read its measured signal and runbooks. Search for “connection pool” across all ten references or enter the runbook ID `DB-01`.

Approve the simulated recovery, then switch between **At detection** and **Current state**. The map changes snapshots without rerunning the incident. Run the same scenario with **Triple traffic** enabled, then start it once more. **Prior outcomes at detection** now includes a recovery and a rollback.

| Evidence | How VALKYRIE obtains it |
| --- | --- |
| Service impact | Traverse a five-node dependency graph in reverse from each out-of-range signal. The graph models the sandbox and does not discover a real cluster. |
| Runbooks | Rank short, bundled operating notes with BM25 plus a boost for direct faults and affected callers. Explicit searches require a matching term. |
| Prior outcomes | Query indexed SQLite outcomes by the classifier's nearest diagnosis, including rows older than the history panel. Show total recoveries and rollbacks, plus the last two examples of each. Declined and pending runs are excluded. Offline mode uses the browser's limited history. |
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

Each run starts from a fresh baseline. Inspect previous runs in the history panel and export them as JSON. The server shows the latest 100 runs and retains older rows locally for retrieval. Offline mode keeps up to 30 runs. Browser storage may be unavailable for file URLs.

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

With `VALKYRIE_MODEL` set and the model available, run `npm run evaluate:live`. The [live evaluation workflow](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/workflows/model.yml) runs the same code with a temporary loopback model, using only synthetic incidents.

To compare the default policy with an experimental second attempt for specialists, run `npm run evaluate:live -- --recheck-specialists`. This gives a specialist whose labels conflicted with telemetry one fresh look at the same margins with four fixed examples. The experiment covers all four combinations of two labels. It is disabled in the dashboard.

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

### Measured results · MiniLM retrieval

The [v0.7.0 evaluation](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/runs/52156445282) seeded a fresh database with four verified outcomes. The built-in vocabulary returned no matches for these four phrases. With `all-minilm` (digest prefix `1b226e2802db`), the expected outcome ranked first for all four.

| Search phrase | Top outcome | Cosine similarity |
| --- | --- | ---: |
| insufficient capacity to handle incoming requests | Checkout overload | 0.578 |
| exhausted available sessions for queries | Pool exhaustion | 0.453 |
| banking refusal at point of sale | Payment outage | 0.455 |
| frequent retrieval from persistent storage | Cache regression | 0.296 |

The hybrid query `card failures` returned only the payment outcome. Four document vectors remained in the cache. These fixed examples demonstrate retrieval on a tiny synthetic history. More varied histories and ambiguous requests need separate evaluation.

### Measured results · Qwen2.5 1.5B

The [v0.7.0 evaluation](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/runs/52156445282) used Ollama 0.6.8 and model digest prefix `65ec06548149`. Each row covers one synthetic incident. Timings include the complete investigation on the hosted runner. The monitor recorded 52 model calls and 77 state transitions across the five incidents, including one completion event for each role in each incident.

| Scenario | Source | Capacity | Dependencies | Reviewer recommendation | Time |
| --- | --- | --- | --- | --- | ---: |
| Checkout overload | WK-01 | Accepted | Rejected | Scale checkout to 6 replicas | 49.1 s |
| Pool exhaustion | DB-01 | Accepted | Rejected | Restore the 56-slot connection pool (rechecked) | 56.4 s |
| Payment outage | PY-01 | Rejected | Accepted | Switch payments to the standby route | 45.2 s |
| Cache regression | CA-01 | Rejected | Accepted | Roll back the cache policy | 45.9 s |
| Compound failure | CO-02 | Accepted | Accepted | Escalate | 63.6 s |

**The reviewer matched the simulator on four of five first attempts.** For pool exhaustion, the first choice failed its trial. After one recheck the reviewer selected the 56-slot pool, bringing agreement to five of five. The operator still decides whether to apply a simulated fix.

**Healthy services remain a weak spot.** The validator accepted all six reports covering an injected fault. All four reports covering only healthy services raised a false alarm. The server excluded those reports before review. A rejected report in this table means the model's labels disagreed with the readings.

#### Comparing the experiments

Every run used the same five scenarios. Two specialists reported per scenario. A matching recommendation includes escalation when no single fix passed. Extra calls count only model requests for corrections.

| Run | Reports accepted | Recommendations matching simulator | In-scope citations | Extra calls |
| --- | ---: | ---: | ---: | ---: |
| [Numeric actions](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/runs/52077198223) | 4/10 | 1/5 | 5/5 | 0 |
| [Named actions](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/runs/52077939678) | 1/10 | 4/5 | 5/5 | 0 |
| [Labels per service](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/runs/52082212197) | 6/10 | 4/5 | 5/5 | 0 |
| [Separate service inputs](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/runs/52082908771) | 6/10 | 4/5 | 5/5 | 0 |
| [One recheck per role](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/runs/52115498571) | 6/10 | 5/5 | 5/5 | 5 |
| [Recheck with examples](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/runs/52116323577) | 6/10 | 5/5 | 5/5 | 5 |
| [Reviewer recheck only](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/runs/52117063773) | 6/10 | 5/5 | 5/5 | 1 |

Each experiment with specialist retries spent four additional calls on false alarms and corrected none. The default keeps only the reviewer recheck. The [v0.6.0 run](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/runs/52139406731) and v0.7.0 run reproduced the same aggregate scores. Follow the links for the logs and exact code used in each experiment.

These five examples were also used to refine the prompts. The tool describes each reading’s position relative to its limit, and the reviewer sees the simulator’s pass and fail results. The scores measure how well the agents use that evidence. They cannot establish production accuracy or the truth of every generated explanation.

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
| `forecast_failure` | `scenario`, optional `growth` from 0 to 20, `preview` boolean | Ten-minute projection, first breach and minute samples. Defaults to 5% growth and the proposed fix when available. |
| `traffic_limits` | `scenario` | Maximum passing extra traffic for each single fix at 1% increments |

Try asking the client “For Compound failure, which pair passes at 10% extra traffic? Does it still work at 100%?” The server only simulates changes. It has no write tools.

For the independent MCP interoperability check, install the optional test dependency in a Python virtual environment and run:

```sh
python -m pip install mcp==1.29.0
npm run test:mcp
```

## Development

The [v0.7.0 checks](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/runs/52156445301) passed 44 automated tests, 16 simulator cases and 21 calls through an independent MCP client. Browser checks covered desktop and mobile layouts, analyst-to-operator handoff, search, forecasts and rejoining a live investigation. The speech test supplies a scripted recognition result. Microphone quality and browser speech services require separate device testing. Docker Compose and Kubernetes checks verified that a pending review survived a restart and that its approved outcome became searchable.

| File | Purpose |
| --- | --- |
| `engine.js` | Synthetic telemetry, classification, trial comparison and rollback |
| `investigation.js` | Evidence collection, similar incidents and bounded model loop |
| `knowledge.js`, `map.js` | Dependency traversal, runbook search and interactive inspection |
| `memory.js`, `vectors.js` | SQLite storage, concept vectors and cosine retrieval |
| `forecast.js`, `panels.js` | Time to first breach, forecast chart, incident search and progress display |
| `activity.js` | Per-role timings and authenticated server-sent events |
| `research.js`, `live-eval.js` | Structured generation, citation checks and live evaluation |
| `agents.js` | Concurrent specialists and validated reviewer handoff |
| `mcp.js` | Read-only tool interface over standard input and output |
| `evaluate.js` | Reproducible policy benchmark |
| `server.js`, `accounts.js` | Loopback HTTP or HTTPS, sign-in, revocation, access checks and SQLite |
| `embeddings.js`, `embed-eval.js` | Local neural embeddings, hybrid retrieval and evaluation |
| `assistant.js` | Read-only command parser, microphone controls and speech playback |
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

This is a local incident lab with a shared history and one pending review at a time. All recovery actions are simulated. The hosted checks measure behavior on synthetic workloads only.
