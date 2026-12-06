#!/usr/bin/env bash
# Connect Spectra (running on this Mac) to the demo cluster for a work session:
#   - a read-only kubeconfig (spectra-reader) for investigations
#   - a patch-deployments-only kubeconfig (spectra-remediator) for approved fixes
#   - local tunnels to Prometheus, Postgres, and payments-api
# Writes the settings to deploy/.session.env (git-ignored). Ctrl-C closes the tunnels.
set -euo pipefail
cd "$(dirname "$0")"

server=$(kubectl config view --minify -o jsonpath='{.clusters[0].cluster.server}')
ca=$(kubectl config view --minify --raw -o jsonpath='{.clusters[0].cluster.certificate-authority-data}')

kubeconfig_for() {
  local account=$1 file="$HOME/.kube/$1"
  local token
  token=$(kubectl -n demo create token "$account" --duration=8h)
  cat > "$file" <<KUBE
apiVersion: v1
kind: Config
clusters: [{name: spectra, cluster: {server: "$server", certificate-authority-data: "$ca"}}]
users: [{name: $account, user: {token: "$token"}}]
contexts: [{name: $account, context: {cluster: spectra, user: $account, namespace: demo}}]
current-context: $account
KUBE
  chmod 600 "$file"
  echo "$file"
}

reader=$(kubeconfig_for spectra-reader)
remediator=$(kubeconfig_for spectra-remediator)
reader_password=$(kubectl -n demo get secret postgres -o jsonpath='{.data.reader-password}' | base64 -d)
registry=$(terraform -chdir=terraform/base output -raw registry)

umask 077
cat > .session.env <<ENV
SPECTRA_KUBECONFIG=$reader
SPECTRA_REMEDIATOR_KUBECONFIG=$remediator
SPECTRA_PROMETHEUS_URL=http://localhost:9090
SPECTRA_POSTGRES_DSN=postgresql://spectra_reader:${reader_password}@localhost:5432/payments
SPECTRA_APP_URL=http://localhost:8081
SPECTRA_REGISTRY=$registry
SPECTRA_FAULTS_ENABLED=true
SPECTRA_REMEDIATION_ENABLED=true
ENV
echo "Session settings written to deploy/.session.env"

# A port-forward is pinned to one pod and dies when a rollout replaces it, so each tunnel reconnects.
forward() {
  while true; do
    kubectl -n demo port-forward "svc/$1" "$2" >/dev/null 2>&1 || true
    sleep 1
  done
}
forward prometheus 9090:9090 &
forward postgres 5432:5432 &
forward payments-api 8081:8000 &
trap 'kill 0' EXIT
wait
