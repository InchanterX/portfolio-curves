#!/usr/bin/env bash
# Encrypts only the /api/v1/curves API key into a SealedSecret for dev or prod.
#
# Usage:
#   bash kustomization/scripts/seal-curves-api-key.sh dev
#   bash kustomization/scripts/seal-curves-api-key.sh prod [controller-name] [controller-namespace]
#
# Storage model:
#   - Git stores only the SealedSecret ciphertext (curves-api-key.yaml). With --scope strict the ciphertext
#     is bound to both the secret name (curves-api-key) and namespace (curves-metabase-<env>).
#   - Only the sealed-secrets controller in the target cluster can decrypt it into a Kubernetes Secret.
#   - The plaintext key is passed via a private temp file (never command-line args) and deleted on exit.
#   - If you leave the prompt empty, a random key is generated and printed once on success; save it in your
#     password manager and share it with the external system.
set -euo pipefail
set +x
umask 077

environment=${1:?Usage: bash seal-curves-api-key.sh dev|prod [controller-name] [controller-namespace]}
controller_name=${2:-sealed-secrets-controller}
controller_namespace=${3:-infrastructure-dev}
case "$environment" in dev|prod) ;; *) printf 'Environment must be dev or prod\n' >&2; exit 1 ;; esac
for tool in kubectl kubeseal awk; do
  command -v "$tool" >/dev/null || { printf 'Missing command: %s\n' "$tool" >&2; exit 1; }
done

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
namespace="curves-metabase-${environment}"
read -r -s -p 'Curves API key for /api/v1/curves (URL-safe, at least 16 characters; leave empty to generate): ' api_key
printf '\n'
generated=''
if [[ -z "$api_key" ]]; then
  command -v openssl >/dev/null || { printf 'Missing command: openssl (required to generate the key)\n' >&2; exit 1; }
  api_key=$(openssl rand -hex 32)
  generated=1
else
  [[ "$api_key" =~ ^[A-Za-z0-9_-]{16,}$ ]] || { printf 'Invalid API key\n' >&2; exit 1; }
fi

temporary=$(mktemp -d)
cleanup() {
  unset api_key generated
  rm -rf -- "$temporary"
}
trap cleanup EXIT

kubeseal --controller-name "$controller_name" --controller-namespace "$controller_namespace" --fetch-cert > "$temporary/controller.pem"
printf '%s' "$api_key" > "$temporary/api-key"
kubectl create secret generic curves-api-key --namespace "$namespace" \
  --from-file="MB_CURVES_API_KEY=$temporary/api-key" --dry-run=client -o json |
  kubeseal --cert "$temporary/controller.pem" --scope strict --format yaml > "$temporary/curves-api-key.yaml"

destination="$root/metabase/overlays/$environment"
mv -- "$temporary/curves-api-key.yaml" "$destination/curves-api-key.yaml"
awk -v entry="curves-api-key.yaml" '
  { sub(/\r$/, ""); lines[NR] = $0; if ($0 ~ "^[[:space:]]*-[[:space:]]+" entry "[[:space:]]*$") found = 1 }
  END { for (i=1; i<=NR; i++) { print lines[i]; if (!found && lines[i] ~ /^resources:[[:space:]]*$/) print "- " entry } }
' "$destination/kustomization.yaml" > "$temporary/kustomization.yaml"
mv -- "$temporary/kustomization.yaml" "$destination/kustomization.yaml"

printf 'Sealed secret curves-api-key prepared for %s. Commit curves-api-key.yaml and kustomization.yaml.\n' "$environment"
if [[ -n "$generated" ]]; then
  printf 'Generated MB_CURVES_API_KEY (shown once, store it and share with the external system): %s\n' "$api_key"
fi
