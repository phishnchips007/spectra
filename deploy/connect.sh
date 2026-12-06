#!/usr/bin/env bash
# Give Spectra (running on this Mac) read-only access: a reader kubeconfig plus local tunnels
# to Prometheus and Postgres. Prints the environment variables to export. Ctrl-C closes the tunnels.
set -euo pipefail
kubeconfig="$HOME/.kube/spectra-reader"
server=$(kubectl config view --minify -o jsonpath='{.clusters[0].cluster.server}')
ca=$(kubectl config view --minify --raw -o jsonpath='{.clusters[0].cluster.certificate-authority-data}')
token=$(kubectl -n demo create token spectra-reader --duration=8h)
cat > "$kubeconfig" <<KUBE
apiVersion: v1
kind: Config
clusters: [{name: spectra, cluster: {server: "$server", certificate-authority-data: "$ca"}}]
users: [{name: spectra-reader, user: {token: "$token"}}]
contexts: [{name: reader, context: {cluster: spectra, user: spectra-reader, namespace: demo}}]
current-context: reader
KUBE
chmod 600 "$kubeconfig"
reader_password=$(kubectl -n demo get secret postgres -o jsonpath='{.data.reader-password}' | base64 -d)

cat <<ENV
export SPECTRA_KUBECONFIG=$kubeconfig
export SPECTRA_PROMETHEUS_URL=http://localhost:9090
export SPECTRA_POSTGRES_DSN=postgresql://spectra_reader:${reader_password}@localhost:5432/payments
ENV
kubectl -n demo port-forward svc/prometheus 9090:9090 >/dev/null &
kubectl -n demo port-forward svc/postgres 5432:5432 >/dev/null &
trap 'kill $(jobs -p)' EXIT
wait
