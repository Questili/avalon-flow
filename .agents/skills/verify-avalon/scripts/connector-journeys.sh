#!/usr/bin/env bash
# Standing connector & mailbox journey grid (no model, no real sends).
# Driven from `scripts/avalon-verify/connector-journeys.table.ts` with expected gaps in
# `scripts/avalon-verify/connector-journeys.known-gaps.json`. Writes GRID.md and grid.json
# into `$KV_SCENARIO_EVIDENCE` when run through `avalon-verify verify connector-journeys`.
set -euo pipefail
ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
exec node "$ROOT/scripts/avalon-verify.ts" \
  --instance "${AVALON_VERIFY_INSTANCE:-default}" \
  connector-journeys-run \
  ${KV_SCENARIO_EVIDENCE:+--evidence "$KV_SCENARIO_EVIDENCE"}
