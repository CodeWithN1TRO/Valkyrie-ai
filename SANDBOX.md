# VALKYRIE sandbox

The workload is synthetic. The server measurements come from the Node process that hosts the dashboard. These steps keep the sandbox on your machine. Choose one runtime at a time because each uses port 8787.

## Docker Compose

From the repo root with Docker Compose v2:

```sh
docker compose up --build -d --wait
docker compose exec -T lab cat .valkyrie/operator-url
```

Open the printed private URL. The host port is bound to 127.0.0.1. Compose stores SQLite and the session files in the project volume. The image runs as UID 1000 and the application directory is read-only except for the mounted data volume. The image contains the dashboard and simulator. Use the native Node launch in the README for local Ollama.

To verify recovery after a restart, run an incident without approving it, then run:

```sh
docker compose restart lab
docker compose up -d --wait
docker compose exec -T lab cat .valkyrie/operator-url
```

Open the new link. The pending decision should still be available. Use `docker compose down` to stop the lab and retain its data.

To switch this volume to named accounts, run `docker compose exec lab node accounts.js set raunak operator` in an interactive terminal and follow the prompts. Run `docker compose restart lab` and open the printed address again. The URL file will now point to the sign-in screen. The native Node checkout and the container use separate databases.

## Named sessions and TLS

Use the [account setup instructions](README.md#named-accounts) to create the first operator. Set `VALKYRIE_AUTH=accounts` at startup to require sign-in even when the database is empty. Create an operator through the CLI before attempting to sign in. Disabling every account keeps the demo token disabled. Restore access with `node accounts.js set NAME operator`.

The server stores per-user salts and scrypt password hashes in the lab database. It checks one passphrase at a time and limits attempts to five per username and 30 overall in 60-second windows. A successful sign-in clears the username counter. Overlapping checks and exceeded limits return HTTP 429.

Sessions live in the server process. They expire after eight hours or 30 minutes of inactivity. Metrics polling and activity streams do not extend the idle timeout. A restart ends all sessions. Changing a passphrase or role, or disabling an account, invalidates its old sessions. The server rechecks open activity streams every five seconds.

For native HTTPS, use a locally trusted certificate valid for the IP address `127.0.0.1`. Keep the private key outside the checkout. For example, on Linux or macOS start the native server with both paths set.

```sh
VALKYRIE_AUTH=accounts \
VALKYRIE_TLS_CERT=/absolute/path/to/loopback.crt \
VALKYRIE_TLS_KEY=/absolute/path/to/loopback.key \
node server.js
```

Open `https://127.0.0.1:8787/` using the port printed at startup. Session cookies use `HttpOnly`, `SameSite=Strict` and path `/`. HTTPS adds the `Secure` flag and `__Host-` prefix. The bundled container probes use HTTP. Keep this shared lab on a trusted machine. Anyone with write access to the database can administer accounts and change the history. The lab has no MFA, external identity provider or independent audit log.

## Kubernetes with kind

Use a new, disposable local cluster. These commands assume Docker, kind and kubectl are installed, the cluster name is unused and the default storage class supports a ReadWriteOnce claim. Specify the context to avoid changes to any other cluster.

```sh
docker build -t valkyrie-ai:local .
kind create cluster --name valkyrie-lab
kind load docker-image valkyrie-ai:local --name valkyrie-lab
kubectl --context kind-valkyrie-lab apply -f deploy/kind.yaml
kubectl --context kind-valkyrie-lab -n valkyrie-lab rollout status deployment/valkyrie
kubectl --context kind-valkyrie-lab -n valkyrie-lab exec deployment/valkyrie -- cat .valkyrie/operator-url
kubectl --context kind-valkyrie-lab -n valkyrie-lab port-forward --address 127.0.0.1 deployment/valkyrie 8787:8787
```

Keep port forwarding running while using the link. The deployment uses a single SQLite writer and replaces the pod on rollout. After a pod replacement, repeat the last two commands. The manifest requests no public ingress, service or service account token. The deny-all NetworkPolicy requires a network plugin that enforces it. Use this configuration only on a trusted local machine.

Stop port forwarding with Ctrl+C. The cluster retains history until deleted. To discard the entire disposable cluster **including all its history**, use `kind delete cluster --name valkyrie-lab` only when finished.

## Reading the live panel

The server dashboard refreshes every three seconds. Pausing updates leaves the simulator and approval controls active. A failed poll marks the panel stale. After a restart, sign in again or open the new solo link.

| Field | Measurement |
| --- | --- |
| Memory | Resident memory of this Node process in MiB |
| API calls | Completed authenticated calls to the runs and decision routes since startup, including aborted calls |
| In progress | Requests to those routes still in flight |
| API p95 | Nearest-rank 95th percentile duration from up to 512 completed calls over the last minute. A dash means no samples. |
| Server errors | Server-side 5xx responses and aborted calls since startup |
| Uptime | Time since service initialization |

Probes, static assets and monitoring calls are excluded. Counters reset when the server restarts. Incident history is persisted separately.

## Dashboard API

In solo mode, supply the token from the private URL fragment in the `Authorization: Bearer TOKEN` header. With named accounts, use the session cookie. The monitoring key cannot access the dashboard API.

1. Send `POST /api/login` with JSON fields `username` and `password`. Every named-account POST requires an `Origin` matching the server scheme, numeric loopback address and port.
2. Retain the cookie. Use the `csrf` field from the login response or `GET /api/session` as the `X-Valkyrie-CSRF` header on subsequent POST requests.
3. Analysts and operators may start a run with `POST /api/runs`. Only operators may submit `POST /api/decision`. Insufficient permissions return HTTP 403.
4. Send `POST /api/logout` with the session cookie, CSRF header and an empty JSON object to sign out.

All three roles can read the following evidence.

- `POST /api/memory` accepts a JSON object such as `{"query":"card failures"}`. The query must be a nonempty string of up to 200 characters. Results include up to five verified outcomes with shared concepts and cosine scores. The server does not save search text.
- `GET /api/activity` streams server-sent events for model investigations. The first frame contains the current snapshot or null. Subsequent frames carry a run ID, scenario name, phase and role measurements. A failed run can send only its phase. The stream omits prompts, generated content and provider errors. A slow or reconnecting client receives the latest snapshot. Pausing the three-second server metrics refresh leaves agent events active.

## Health and Prometheus

`GET /healthz` checks process responsiveness. `GET /readyz` also queries SQLite. Both return a simple status without credentials. Telemetry and Prometheus use separate credentials.

- `GET /api/telemetry` serves the dashboard session.
- `GET /metrics` serves Prometheus text metrics with the dedicated local file `.valkyrie/metrics-key`. This key cannot fetch runs or approve plans.

To test the exporter inside the Compose container without printing any keys:

```sh
docker compose exec -T lab node -e "const key=require('node:fs').readFileSync('.valkyrie/metrics-key','utf8').trim(); fetch('http://127.0.0.1:8787/metrics',{headers:{Authorization:'Bearer '+key}}).then(r=>r.text()).then(console.log)"
```

For a Prometheus process running directly on the same host as the native Node server, add a scrape job and replace the absolute credentials path. Use the numeric loopback address. Restrict access to the key and never commit it.

```yaml
scrape_configs:
  - job_name: valkyrie
    static_configs:
      - targets: ['127.0.0.1:8787']
    authorization:
      type: Bearer
      credentials_file: /absolute/path/to/Valkyrie-ai/.valkyrie/metrics-key
```

## Verification workflow

[Verify VALKYRIE](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/workflows/lab.yml) runs on demand and on pushes to main affecting the workflow, Dockerfile, Compose file, deploy directory, top-level JavaScript, HTML, CSS, build.py or smoke.py. The job runs on a hosted Ubuntu runner with a 12-minute cap and read-only repository permissions. It runs the core tests, MCP client, browser smoke tests, Compose restart and a disposable kind rollout with SQLite recovery. No image is published. No persistent cluster or external cloud credentials are used. GitHub Actions usage counts against the account's allowance.

After all checks pass, the job makes a seven-day **VALKYRIE-offline** artifact available in the GitHub run summary. Extract it and open `VALKYRIE.html` in Chrome. The artifact is generated from source without the server database or access keys.

[Evaluate local advisers](https://github.com/CodeWithN1TRO/Valkyrie-ai/actions/workflows/model.yml) runs separately on demand and when its workflow, `live-eval.js`, `embeddings.js` or `embed-eval.js` changes on main. It pulls Qwen2.5 1.5B and all-minilm into a disposable Ollama container. The retrieval check requires at least one correct top result on four queries and verifies the hybrid filter and embedding cache. The generation check requires at least one validated result from each generation path and verifies that the simulator's decision stayed unchanged. Read the per-case logs for coverage. Neither check accesses your lab history.
