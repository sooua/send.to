#!/usr/bin/env bash
# Builds the server and serves the already-built web bundle for Playwright.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root"
rm -rf /tmp/sendto-e2e-data
mkdir -p /tmp/sendto-e2e-data
go build -o /tmp/send.to-e2e .
exec /tmp/send.to-e2e \
  --provider local \
  --basedir /tmp/sendto-e2e-data \
  --listener 127.0.0.1:18081 \
  --profile-listener 127.0.0.1:18082 \
  --web-path "$root/web/dist"
