#!/usr/bin/env bash
# Run from a checkout with kubectl configured for the target cluster:
#   bash scripts/seal-curves-api-key.sh dev
#   bash scripts/seal-curves-api-key.sh prod
# Override the controller location when prod uses a different installation:
#   bash scripts/seal-curves-api-key.sh prod sealed-secrets-controller infrastructure-prod
# Requires kubectl, kubeseal, awk and openssl (when generating a key).
# Writes encrypted manifests and registers them in the selected Kustomize overlay.
# Does not apply resources. Commit the generated YAML and kustomization.yaml.
set -euo pipefail
set +x
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
exec bash "$root/kustomization/scripts/seal-curves-api-key.sh" "$@"
