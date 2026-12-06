#!/usr/bin/env bash
# Ship a payments-api version: L1 (connection leak), L2 (memory over limit), or reset (healthy).
set -euo pipefail
cd "$(dirname "$0")"
case "${1:-}" in
  L1) tag=2.1.0 ;;
  L2) tag=2.2.0 ;;
  reset) tag=2.0.3 ;;
  *) echo "usage: $0 L1|L2|reset" >&2; exit 1 ;;
esac
registry=$(terraform -chdir=terraform/base output -raw registry)
kubectl -n demo set image deploy/payments-api "payments-api=${registry}/spectra/payments-api:${tag}"
kubectl -n demo annotate deploy/payments-api kubernetes.io/change-cause="ship payments-api ${tag}" --overwrite
