#!/usr/bin/env bash
# Deploys an urgent fix to a host that still has its layout from before the rename, until
# adopt-kin-host.sh moves it. That host's own update.sh takes commits only from origin/main, and
# refuses all of them now that main has no ops/kin. The fix is a branch started from 59dd241f5, the
# last commit before the rename. Run as kin on the host; main only lends the script, and neither
# command changes the clone's files before the checks below pass:
#
#   git -C ~/t3code fetch origin main
#   bash -c "$(git -C ~/t3code show FETCH_HEAD:ops/avalon/host/update-kin-host.sh)" _ <branch> <commit>
#
# Refuses a renamed commit before the clone moves. The rest is the host's own update.sh, at the fix.
set -euo pipefail

refuse() { echo "update-kin-host.sh: $* Nothing changed." >&2; exit 1; }

[ $# -eq 2 ] || refuse "Name the fix's branch and the commit the release check passed: update-kin-host.sh <branch> <commit>."
[ -L "$HOME/kin-current" ] || refuse "This host has moved, or isn't one from before the rename; use ~/t3code/ops/avalon/host/update.sh."
KIN_REPO="$(sed -n 's/^KIN_REPO=//p' "$HOME/.config/kin/kin-server.env" 2>/dev/null | tail -n1)" || true
KIN_REPO="${KIN_REPO:-$HOME/t3code}"
case "$(git -C "$KIN_REPO" branch --show-current)" in
  main | kin) ;;
  *) refuse "$KIN_REPO is not on the release branch (main, formerly kin)." ;;
esac
FIX_REF="refs/remotes/origin/$1"
git -C "$KIN_REPO" fetch origin "+refs/heads/$1:$FIX_REF" || refuse "Couldn't fetch origin/$1."
FIX="$(git -C "$KIN_REPO" rev-parse --verify --quiet "$2^{commit}")" || refuse "$2 is not a commit on origin/$1."
git -C "$KIN_REPO" merge-base --is-ancestor "$FIX" "$FIX_REF" || refuse "$2 is not on origin/$1."
if git -C "$KIN_REPO" cat-file -e "$FIX:ops/avalon" 2>/dev/null ||
  ! git -C "$KIN_REPO" cat-file -e "$FIX:ops/kin/host/update.sh" 2>/dev/null; then
  refuse "$2 is a build from after the rename. Move the host first (adopt-kin-host.sh)."
fi
# Before update.sh is read, so the fix's own copy of it runs.
if git -C "$KIN_REPO" cat-file -e HEAD:ops/avalon 2>/dev/null; then
  # A rehearsal of the move brought the clone to the release. That is on origin, so leaving it loses nothing.
  [ -n "$(git -C "$KIN_REPO" branch -r --contains HEAD)" ] || refuse "$KIN_REPO has commits that aren't on origin."
  git -C "$KIN_REPO" reset -q --keep "$FIX" || refuse "$KIN_REPO has changes that aren't from a release."
else
  git -C "$KIN_REPO" merge --ff-only "$FIX" || refuse "$KIN_REPO can't fast-forward to $2."
fi

# shellcheck disable=SC1091
source "$KIN_REPO/ops/kin/host/update.sh"
fetch_deploy_ref() { echo "$FIX_REF"; }
main "$FIX"
