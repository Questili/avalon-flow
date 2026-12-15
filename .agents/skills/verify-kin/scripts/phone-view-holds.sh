#!/usr/bin/env bash
# At 390 px with touch, the owner's Filter and view popup on Tasks is still open in the next command, with Mine and Team in it.
source "$(dirname "$0")/lib.sh"
restore() { kv as owner web view --width 1280 --height 900 --mouse >/dev/null; }
trap restore EXIT
expect_in "$(kv as owner web view --width 390 --height 844 --touch)" "390×844 touch" "view didn't take the phone size and touch"
kv as owner web open tasks >/dev/null
# The popup's toggle exists only at phone width: a wide page has Mine and Team in its own toolbar.
kv as owner web click --name "Filter and view" >/dev/null
seen="$(kv as owner web snapshot)"
expect_in "$seen" "Whose list" "the Filter and view popup closed before the next command"
expect_in "$seen" "Team" "the popup has no Mine and Team switch"
pass "at 390 px with touch, Filter and view on Tasks stays open into the next command with Mine and Team"
