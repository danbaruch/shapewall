#!/usr/bin/env bash
set -euo pipefail

# Package mirrors can briefly refuse an apt update during browser setup.
# Retry the install once, keeping this separate from all test commands.
if ! npx playwright install --with-deps "$@"; then
  echo "::warning::Browser installation failed. Retrying once in 10 seconds."
  sleep 10
  npx playwright install --with-deps "$@"
fi
