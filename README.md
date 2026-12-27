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

**Offline option** — Open `index.html` directly, keeping the scripts and stylesheet beside it. To bundle the offline version into one file, run `python build.py` with Python 3 and open `VALKYRIE.html`. This mode uses browser storage when available and skips the server and optional AI advisers.

**Live monitoring** — The server dashboard reports process memory, uptime, API latency and error counts every three seconds. The checkout panels below it show simulated telemetry. To start the Docker Compose or local Kubernetes version and inspect Prometheus metrics, see the [sandbox guide](SANDBOX.md).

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

1. **Observe.** A capacity model calculates worker load, pool utilization, payment losses, cache misses, latency and error rate.
2. **Diagnose.** A five-nearest-neighbours classifier matches the four signals to 84 synthetic examples. The investigator inspects outliers and retrieves previous successful recoveries with the same diagnosis.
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

With Ollama running locally and a downloaded chat model that supports JSON, set `VALKYRIE_MODEL` to its installed model name before starting the server. For example, in PowerShell, if you already have `qwen3:4b` locally:

```powershell
$env:VALKYRIE_MODEL = "qwen3:4b"
node server.js
```

The server runs two specialist conversations concurrently using the same model. Capacity checks worker and database saturation. Dependencies checks payment failures and cache misses. Each specialist must request measurements and simulate suspected fixes. Unsupported findings are dropped. Only validated fault indices pass to the reviewer, which can request signals, historical outcomes and stress tests.

Each specialist gets up to three turns. The reviewer gets up to four. Each model request times out after 15 seconds. Unavailable roles fall back to simulator evidence. The dashboard labels model commentary separately and includes it in the JSON export. A reviewer's suggestion is advisory. Only the deterministic gate can offer an action and only the operator can approve it.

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
