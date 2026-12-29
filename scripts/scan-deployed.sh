#!/usr/bin/env bash
# Scans the image that an environment runs. Fails if it has a HIGH or CRITICAL vulnerability
# with a fix, the same rule that blocks a merge in ci.yml.
# Usage: scan-deployed.sh <url of the environment's values file> <image without tag>
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)

# The same locked Trivy as the pipeline, so there is one place to update it.
TRIVY=$(sed -n 's/^  TRIVY: //p' "$ROOT/.github/workflows/ci.yml")
[[ $TRIVY = *@sha256:* ]] || { echo "No locked Trivy version in ci.yml" >&2; exit 2; }

VALUES=$(curl -fsS --retry 3 --max-time 30 "$1")
DIGEST=$(sed -n 's/^  digest: //p' <<<"$VALUES")
[[ $DIGEST =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "No image digest in $1" >&2; exit 2; }

echo "Scanning $(sed -n 's/^  tag: //p' <<<"$VALUES") ($DIGEST)"
docker run --rm -v trivy-cache:/root/.cache/trivy "$TRIVY" \
  image --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 --no-progress "$2@$DIGEST"
