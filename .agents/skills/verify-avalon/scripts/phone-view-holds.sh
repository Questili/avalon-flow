#!/usr/bin/env bash
# At 390 px with touch, the owner's Filter and view popup on Tasks, and the drawer's row menu, are each still open in the next command.
source "$(dirname "$0")/lib.sh"
restore() {
  kv as owner web view --width 1280 --height 900 --mouse >/dev/null
  rm -f "$ROOT/.t3/avalon-verify/${AVALON_VERIFY_INSTANCE:-default}/verify/chrome/owner/avalon-verify-view.json"
}
trap restore EXIT
expect_in "$(kv as owner web view --width 390 --height 844 --touch)" "390×844 touch" "view didn't take the phone size and touch"
kv as owner web open tasks >/dev/null
# The popup's toggle exists only at phone width: a wide page has Mine and Team in its own toolbar.
kv as owner web click --name "Filter and view" >/dev/null
seen="$(kv as owner web snapshot)"
expect_in "$seen" "Whose list" "the Filter and view popup closed before the next command"
expect_in "$seen" "Team" "the popup has no Mine and Team switch"
# The drawer's row menu opens over the drawer, and a later snapshot lists its items.
kv as owner web open tasks >/dev/null
kv as owner web click --name "Toggle main sidebar" >/dev/null
kv as owner web click --name "Actions for Tasks" >/dev/null
menu="$(kv as owner web snapshot)"
expect_in "$menu" "Move down" "the drawer's row menu isn't in the next command's snapshot"
expect_in "$menu" "Unpin" "the drawer's row menu has no Unpin"
pass "at 390 px with touch, Filter and view on Tasks and the drawer's row menu each stay open into the next command"
