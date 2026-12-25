#!/usr/bin/env bash
# Restore the pre-release dev overlay in a clean checkout of main.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
overlay=kustomization/metabase/overlays/dev
revision=$(git rev-parse --verify "${1:?Usage: rollback-factor-analysis.sh <pre-release revision>}^{commit}")
git merge-base --is-ancestor "$revision" HEAD
if [[ -n $(git status --porcelain -- "$overlay") || -e "$overlay/rollback.pin" ]]; then
  echo "Dev overlay has local changes or is already pinned." >&2
  exit 1
fi
temp=$(mktemp -d)
trap 'rm -rf -- "$temp"' EXIT
git archive "$revision" kustomization/metabase | tar -xf - -C "$temp"
previous="$temp/$overlay/kustomization.yaml"
if ! grep -Eq 'newTag: sha-[0-9a-f]{40}$' "$previous" || grep -q 'factor-analysis' "$previous"; then
  echo "Expected a pre-release overlay with a pinned Metabase image." >&2
  exit 1
fi
kubectl kustomize "$temp/$overlay" > /dev/null
cp "$previous" "$overlay/kustomization.yaml"
if ! kubectl kustomize "$overlay" > /dev/null; then
  git restore --worktree -- "$overlay/kustomization.yaml"
  exit 1
fi
printf '%s\n' "$revision" > "$overlay/rollback.pin"
git diff -- "$overlay/kustomization.yaml"
echo "Review and commit $overlay/kustomization.yaml and $overlay/rollback.pin together."
