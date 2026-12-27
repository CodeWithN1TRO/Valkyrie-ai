#!/usr/bin/env bash
# Run only on a fresh hosted Linux runner. Never reuse an existing cluster.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${LAB_RUNNER:-}" == github-hosted ]]
docker compose up -d --build --wait --wait-timeout 90
docker compose exec -T lab node - prepare < deploy/check.js
docker compose restart lab
docker compose up -d --wait --wait-timeout 90
docker compose exec -T lab node - verify < deploy/check.js
"$RUNNER_TEMP/lab-env/bin/python" deploy/dashboard.py
docker compose down
export KUBECONFIG="$RUNNER_TEMP/valkyrie-kubeconfig"
kind create cluster --name valkyrie-ci --wait 150s
kind load docker-image valkyrie-ai:local --name valkyrie-ci
kubectl apply -f deploy/kind.yaml
k=(kubectl -n valkyrie-lab)
"${k[@]}" rollout status deployment/valkyrie --timeout=150s
"${k[@]}" exec -i deployment/valkyrie -- node - prepare < deploy/check.js
"${k[@]}" rollout restart deployment/valkyrie
"${k[@]}" rollout status deployment/valkyrie --timeout=150s
"${k[@]}" exec -i deployment/valkyrie -- node - verify < deploy/check.js
