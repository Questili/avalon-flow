#!/usr/bin/env bash
# The owner's devices: this one is marked current and can't be removed from itself; another can,
# and its access ends. Sessions without access management (a chat-only pairing, a teammate) can't
# list or remove the owner's devices.
source "$(dirname "$0")/lib.sh"
OWNER='"personId":"kin-default-owner"'
# Payloads built here: a `{a,b}` inside "$(…)" is brace-expanded into two arguments.
device() { printf '{%s,"sessionId":"%s"}' "$OWNER" "$1"; }
kv device add "phone-$RUN" >/dev/null
kv device add "chat-$RUN" --scope kin:chat >/dev/null
list="$(keep devices.json kv as owner rpc kin.people.listDevices "{$OWNER}")"
me="$(node -e 'const d=JSON.parse(process.argv[1]).devices; const c=d.filter(x=>x.current); console.log(c.length===1 && !c[0].removable ? c[0].sessionId : "")' "$list")"
[[ -n "$me" ]] || fail "the owner's own device isn't the one current, unremovable device: $list"
phone="$(node -e 'const d=JSON.parse(process.argv[1]).devices.find(x=>x.label===process.argv[2]); console.log(d && d.removable ? d.sessionId : "")' "$list" "phone-$RUN")"
[[ -n "$phone" ]] || fail "the new device isn't listed as removable"
self="$(kv as owner rpc kin.people.revokeDevice "$(device "$me")" 2>&1 || true)"
expect_in "$self" "not_found" "removing the owner's own device wasn't refused with not_found: ${self:0:200}"
for who in "chat-$RUN" zoya; do
  refused="$(kv as "$who" rpc kin.people.listDevices "{$OWNER}" 2>&1 || true)"
  expect_in "$refused" "not_allowed" "$who listed the owner's devices: ${refused:0:200}"
  refused="$(kv as "$who" rpc kin.people.revokeDevice "$(device "$phone")" 2>&1 || true)"
  expect_in "$refused" "not_allowed" "$who removed the owner's device: ${refused:0:200}"
done
expect_in "$(kv as "phone-$RUN" rpc kin.access.me '{}')" '"access":"owner"' "the new device isn't the owner's"
removed="$(kv as owner rpc kin.people.revokeDevice "$(device "$phone")")"
expect_in "$removed" '"revoked":true' "removing the other device failed"
ended="$(kv as "phone-$RUN" rpc kin.access.me '{}' 2>&1 || true)"
expect_in "$ended" "revoked" "the removed device still works: ${ended:0:200}"
pass "own device current and kept, the other removed and cut off, chat-only and teammate refused"
