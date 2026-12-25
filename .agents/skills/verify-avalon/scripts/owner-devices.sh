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
list="$(keep devices.json kv as owner rpc avalon.people.listDevices "{$OWNER}")"
me="$(node -e 'const d=JSON.parse(process.argv[1]).devices; const c=d.filter(x=>x.current); console.log(c.length===1 && !c[0].removable ? c[0].sessionId : "")' "$list")"
[[ -n "$me" ]] || fail "the owner's own device isn't the one current, unremovable device: $list"
phone="$(node -e 'const d=JSON.parse(process.argv[1]).devices.find(x=>x.label===process.argv[2]); console.log(d && d.removable ? d.sessionId : "")' "$list" "phone-$RUN")"
[[ -n "$phone" ]] || fail "the new device isn't listed as removable"
self="$(kv as owner rpc avalon.people.revokeDevice "$(device "$me")" 2>&1 || true)"
expect_in "$self" "not_found" "removing the owner's own device wasn't refused with not_found: ${self:0:200}"
for who in "chat-$RUN" zoya meera; do
  refused="$(kv as "$who" rpc avalon.people.listDevices "{$OWNER}" 2>&1 || true)"
  expect_in "$refused" "not_allowed" "$who listed the owner's devices: ${refused:0:200}"
  refused="$(kv as "$who" rpc avalon.people.revokeDevice "$(device "$phone")" 2>&1 || true)"
  expect_in "$refused" "not_allowed" "$who removed the owner's device: ${refused:0:200}"
done
expect_in "$(kv as "phone-$RUN" rpc avalon.access.me '{}')" '"access":"owner"' "the new device isn't the owner's"
removed="$(kv as owner rpc avalon.people.revokeDevice "$(device "$phone")")"
expect_in "$removed" '"revoked":true' "removing the other device failed"
ended="$(kv as "phone-$RUN" rpc avalon.access.me '{}' 2>&1 || true)"
expect_in "$ended" "revoked" "the removed device still works: ${ended:0:200}"
# A chat-only device is no browser of the owner's: it never opens one signed in as them.
refused="$(kv as "chat-$RUN" web open home 2>&1 || true)"
expect_in "$refused" "a device without a browser" "a chat-only device opened a browser: ${refused:0:200}"
web="web-$RUN"
kv device add "$web" --web >/dev/null
kv as "$web" web open "/avalon?settings=devices" >/dev/null
kv as "$web" web wait "Sign out of this browser" >/dev/null || fail "Devices & sign-in has no Sign out of this browser"
expect_in "$(kv as "$web" web snapshot --full)" "This browser ·" "Devices & sign-in doesn't mark this browser among their devices"
revoked() { kv db "select count(*) as n from auth_sessions where revoked_at is not null" | tail -1; }
before="$(revoked)"
kv as "$web" web click --name "Sign out" >/dev/null
expect_in "$(kv as "$web" web snapshot)" "other devices." "the confirm didn't count the other devices still signed in"
# The confirm is in front, so this is its Sign out.
kv as "$web" web click --name "Sign out" >/dev/null
kv as "$web" web wait "Use a recovery code" >/dev/null || fail "the signed-out browser didn't land on the pairing page"
[[ "$(revoked)" -gt "$before" ]] || fail "signing out didn't end the browser's session on the host"
expect_in "$(kv as "$web" web open home)" "/pair" "the signed-out browser is back in after a reload"
kv as owner web open "/avalon?settings=devices" >/dev/null
expect_in "$(kv as owner web snapshot --full)" "This browser ·" "the owner's first browser was signed out too"
pass "own device current and kept, the other removed and cut off, chat-only and teammate refused; a second browser signs out from Devices & sign-in and the first stays in"
