#!/usr/bin/env bash
# At 390 px with touch, the owner's view menu on Tasks, and the drawer's row menu, are each still open in the next command.
source "$(dirname "$0")/lib.sh"
restore() {
  kv as owner web view --width 1280 --height 900 --mouse >/dev/null
  rm -f "$ROOT/.t3/avalon-verify/${AVALON_VERIFY_INSTANCE:-default}/verify/chrome/owner/avalon-verify-view.json"
}
trap restore EXIT
expect_in "$(kv as owner web view --width 390 --height 844 --touch)" "390×844 touch" "view didn't take the phone size and touch"
kv as owner web open engine/tasks >/dev/null
kv as owner web wait "Beta release to two pilot clinics" >/dev/null || fail "the owner's Tasks never loaded"
kv as owner web click --name "View: Mine, List" >/dev/null
seen="$(kv as owner web snapshot)"
for way in List Board Calendar Table; do
  expect_in "$seen" "menuitemradio \"$way\"" "the view menu closed before the next command, or has no $way"
done
# The drawer's row menu opens over the drawer, and a later snapshot lists its items.
kv as owner web open engine/tasks >/dev/null
kv as owner web click --name "Toggle main sidebar" >/dev/null
kv as owner web click --name "Actions for Tasks" >/dev/null
menu="$(kv as owner web snapshot)"
expect_in "$menu" "Move down" "the drawer's row menu isn't in the next command's snapshot"
expect_in "$menu" "Hide for me" "the drawer's row menu has no Hide for me"
pass "at 390 px with touch, the view menu on Tasks and the drawer's row menu each stay open into the next command"
