#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# local-deploy.sh — Build, push, and deploy without GitHub Actions
#
# Runs the exact same steps as .github/workflows/ci-cd.yml locally, so you
# don't incur GitHub Actions costs. Works from any machine with docker,
# kubectl, and helm.
#
# Usage:
#   ./deploy/scripts/local-deploy.sh [TAG]
#
# Defaults to git short SHA if no TAG is provided.
#
# Requires:
#   - docker (logged in to Docker Hub)
#   - kubectl (cluster access)
#   - helm
#   - git
#
# The registry layer cache (docker4zerocool/bionic:buildcache) makes repeat
# builds minutes instead of ~30 min. It's a plain Docker image tag, so it
# works from any machine with Docker Hub access.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

cd "$(dirname "$0")/../.."  # repo root (script lives in deploy/scripts/)

TAG="${1:-$(git rev-parse --short HEAD)}"
IMAGE="docker4zerocool/bionic"
FULL="${IMAGE}:${TAG}"
CACHE="${IMAGE}:buildcache"
NAMESPACE="bionicorg"
RELEASE="bionic-org"
CHART="./deploy/helm/bionic-org"
EPOCH=$(date -u +%G-W%V)

echo "=== Local Deploy: ${FULL} ==="
echo "  Tag       : ${TAG}"
echo "  Cache     : ${CACHE}"
echo "  Namespace : ${NAMESPACE}"
echo ""

# ── Step 1: Build & push ────────────────────────────────────────────────────
echo "[1/3] Building & pushing image..."
docker buildx build . --target production \
  -t "${FULL}" \
  --build-arg CLI_TOOLS_CACHE_EPOCH="${EPOCH}" \
  --provenance=false --sbom=false \
  --cache-from "type=registry,ref=${CACHE}" \
  --cache-to "type=registry,ref=${CACHE},mode=max,image-manifest=true,oci-mediatypes=true,ignore-error=true" \
  --push
echo "  ✓ Image pushed: ${FULL}"

# ── Step 2: Deploy via Helm ─────────────────────────────────────────────────
echo ""
echo "[2/3] Deploying via Helm (atomic = auto-rollback on failure)..."
helm upgrade --install "${RELEASE}" "${CHART}" \
  --namespace "${NAMESPACE}" \
  --set "image.tag=${TAG}" \
  --set "domain=org.baisoln.com" \
  --create-namespace \
  --atomic \
  --timeout 15m
echo "  ✓ Helm release deployed"

# ── Step 3: Verify ──────────────────────────────────────────────────────────
echo ""
echo "[3/3] Verifying rollout..."
kubectl -n "${NAMESPACE}" rollout status deployment/bionic-org --timeout=300s
echo "  ✓ Deployment healthy"

echo ""
echo "=== Done ==="
echo "  Image     : ${FULL}"
echo "  Release   : ${RELEASE}"
echo "  Namespace : ${NAMESPACE}"
echo "  Ingress   : https://org.baisoln.com"
