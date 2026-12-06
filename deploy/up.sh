#!/usr/bin/env bash
# Create the EKS cluster and deploy the demo. Takes about 15 minutes. AWS billing starts here.
set -euo pipefail
cd "$(dirname "$0")"
export TF_PLUGIN_CACHE_DIR="$HOME/.terraform.d/plugin-cache"

terraform -chdir=terraform/cluster init -input=false >/dev/null
terraform -chdir=terraform/cluster apply -input=false -auto-approve
aws eks update-kubeconfig --name spectra --region us-east-1 --alias spectra

registry=$(terraform -chdir=terraform/base output -raw registry)
kubectl apply -f k8s/namespace.yaml
kubectl -n demo get secret postgres >/dev/null 2>&1 || kubectl -n demo create secret generic postgres \
  --from-literal=password="$(openssl rand -hex 16)" --from-literal=reader-password="$(openssl rand -hex 16)"
kubectl kustomize k8s | sed "s#REGISTRY#${registry}#g" | kubectl apply -f -
kubectl -n demo rollout status deploy/postgres deploy/payments-api deploy/prometheus deploy/loadgen --timeout=5m
