# VALKYRIE

**An incident-response lab for testing recovery decisions before applying them.**

An overloaded checkout service starts dropping requests. Should you scale its workers, increase the connection pool, route around a bad payment service, or revert a cache change? VALKYRIE compares all four options under load, shows the evidence behind its recommendation, and waits for your decision. Everything runs against a simulated service.

## Run locally

Use Node.js 24 or newer. The server uses built-in Node modules and SQLite. There are no npm dependencies or required AI keys.

```sh
git clone https://github.com/CodeWithN1TRO/valkyrie-ai.git
cd valkyrie-ai
node server.js
```

Open the full link printed in the terminal. Its fragment contains a temporary access token. Keep it private. The browser saves the token for the tab and removes it from the address bar. Each restart issues a new link. The lab binds to the local loopback interface and keeps reviews in `.valkyrie/lab.sqlite`.

**Offline option** — Open `index.html` directly, keeping the scripts and stylesheet beside it. To bundle the offline version into one file, run `python build.py` with Python 3 and open `VALKYRIE.html`. This mode uses browser storage when available and skips the server and optional AI adviser.

## Two-minute demo

| Try | What to look for |
| --- | --- |
| Run **Checkout overload**, then expand **Compare all recovery trials** | At 438 requests per second, checkout has 925 ms simulated latency and a 19.1% error rate. Six workers bring the projection to 181 ms. |
| Reload the server dashboard and approve | The pending plan survives the reload. Verification records the result. |
| Run the same scenario again | Incident memory retrieves the previous verified fix. |
| Enable **Triple traffic** before approval | Verification fails and restores the degraded snapshot. A rollback does not resolve the underlying incident. |
| Select **Compound failure** | No single action passes. The lab escalates without offering approval. |

Each run starts from a fresh baseline. Inspect previous runs in the history panel and export them as JSON. The server shows the latest 100 runs and retains older rows locally. Offline mode keeps up to 30 runs. Browser storage may be unavailable for file URLs.

## How a decision works

1. **Observe.** A capacity model calculates worker load, pool utilization, payment losses, cache misses, latency and error rate.
2. **Diagnose.** A five-nearest-neighbours classifier matches the four signals to 84 synthetic examples. The investigator inspects outliers and retrieves previous successful recoveries with the same diagnosis.
3. **Simulate.** Each candidate runs against a separate state copy at current traffic and 10% higher traffic. Both trials must have latency below 350 ms and errors below 1%.
4. **Review.** The operator can approve or decline one pending plan. The server rechecks the stored state. A conditional database update prevents simultaneous decisions from closing a review twice.
5. **Verify.** Check the new sample, then commit the simulated change or restore the original snapshot.

### Optional local language model

With Ollama running locally and a downloaded chat model that supports JSON, set `VALKYRIE_MODEL` to its installed model name before starting the server. For example, in PowerShell, if you already have `qwen3:4b` locally:

```powershell
$env:VALKYRIE_MODEL = "qwen3:4b"
node server.js
```

The adviser requests read-only evidence from `signals`, `history` and `stress`. The first and last are required before it can report. The tool loop permits four turns and 15 seconds per request. The model may recommend a passing action or escalation. Its text is advisory and never controls the approval endpoint. Invalid responses or an unavailable model trigger a visible fallback to the simulator. By default the entire demo runs without a language model.

## Development

| File | Purpose |
| --- | --- |
| `engine.js` | Synthetic telemetry, classification, trial comparison and rollback |
| `investigation.js` | Evidence collection, similar incidents and bounded model loop |
| `server.js` | Loopback HTTP API, session access and SQLite persistence |
| `app.js`, `index.html`, `style.css` | Shared offline and server dashboard |
| `test.js`, `server.test.js`, `ui-test.js` | Simulator, API, model contracts and dashboard logic |

Run `npm test` with Node 24+ and Python 3 available as `python`. The suite includes 16 synthetic workload cases, restart and concurrency checks, model doubles, and dashboard scripts running with DOM doubles against a real local HTTP server. The model tests use scripted responses. The synthetic cases share the simulator's assumptions and do not measure real production accuracy.

For a separate visual browser smoke test, after building the offline file:

```sh
python -m pip install playwright
python -m playwright install chromium
python smoke.py
```

This is a single-operator sandbox. It does not connect to production infrastructure, provide multi-user authentication, or claim real-world remediation accuracy.
