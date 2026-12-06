#!/usr/bin/env bash
# Destroy the EKS cluster. Images in ECR and the budget alarm stay.
set -euo pipefail
cd "$(dirname "$0")"
export TF_PLUGIN_CACHE_DIR="$HOME/.terraform.d/plugin-cache"
terraform -chdir=terraform/cluster destroy -input=false -auto-approve
kubectl config delete-context spectra >/dev/null 2>&1 || true
