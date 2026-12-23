#!/usr/bin/env bash
# Moves a host set up while Avalon was named Kin onto today's names and its lists into Spaces, once, in
# one stop. Run as root from the root-owned clone, checked out at the release the check passed:
#
#   sudo /root/avalon-ops/ops/avalon/host/adopt-kin-host.sh --rehearse         builds the release and tries
#                                                       the move on a copy, beside the running server
#   sudo /root/avalon-ops/ops/avalon/host/adopt-kin-host.sh --agreed <code>    does it, with the code the
#                                                       rehearsal printed
#   sudo /root/avalon-ops/ops/avalon/host/adopt-kin-host.sh --finish           days later, cleans up
#
# --agreed installs what it can while the server still runs. Then it stops the server, moves the files
# update.sh and the units look for, and runs update.sh, which moves the lists and starts the new build,
# or starts the old build again on the untouched lists. Keeps the `kin` account, ~/.t3 and the build
# that runs now. Cut off anywhere, the same command goes on from there. The old settings, builds and
# agent sandbox stay for going back, until --finish.
set -euo pipefail

ACCOUNT=kin
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# For fast_forward. It defines its functions and runs nothing.
# shellcheck source=ops/avalon/host/update.sh
source "$SCRIPT_DIR/update.sh"

say() { echo "adopt-kin-host.sh: $*" >&2; }
die() { say "$*"; exit 1; }

# Adds AVALON_X beside each KIN_X in an environment file. The old build still reads KIN_X.
add_names() {
  local lines line
  [ -f "$1" ] || return 0
  lines="$(sed -n 's/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}KIN_\([A-Za-z0-9_]*=.*\)$/AVALON_\2/p' "$1")"
  [ -n "$lines" ] || return 0
  if [ -n "$(tail -c1 "$1")" ]; then echo >>"$1"; fi
  while IFS= read -r line; do
    grep -Eq "^[[:space:]]*(export[[:space:]]+)?${line%%=*}=" "$1" || printf '%s\n' "$line" >>"$1"
  done <<<"$lines"
}

# repo_home: where the account's clone is.
repo_home() {
  local named
  named="$(sed -n 's/^\(KIN\|AVALON\)_REPO=//p' "$HOME/.config/kin/kin-server.env" "$HOME/.config/avalon/avalon-server.env" 2>/dev/null | tail -n1)" || true
  echo "${named:-$HOME/t3code}"
}

# The account's clone, at the release and on today's branch. The server runs from its build, not from here.
adopt_clone() {
  REPO="$(repo_home)"
  git -C "$REPO" fetch -q origin "+refs/heads/main:refs/remotes/origin/main"
  if [ "$(git -C "$REPO" branch --show-current)" = kin ]; then git -C "$REPO" branch -M kin main; fi
  fast_forward "$1"
}

# run_update [args]: the release's own update.sh, from the account's clone.
run_update() { bash "$(repo_home)/ops/avalon/host/update.sh" "$@"; }

# Everything that can say no while the server still runs. $1: the release. $2: the code.
check_home() {
  local build="$HOME/avalon-builds/$1" repo short
  repo="$(repo_home)"
  if [ ! -f "$build/apps/server/dist/.built" ] || [ ! -s "$build/.rehearsed" ]; then
    die "this release wasn't rehearsed here yet. Nothing changed. Run this first, it stops nothing: adopt-kin-host.sh --rehearse"
  fi
  [ "$(cat "$build/.rehearsed")" = "$2" ] || die "$2 isn't the code the last rehearsal printed. Nothing changed."
  # shellcheck source=/dev/null
  short="$(source "$repo/ops/avalon/host/update.sh"; REPO="$repo"; space_short)"
  [ -z "$short" ] || die "not enough disk space: $short. Nothing changed."
}

# What the account does in its own home, so root never follows a link it planted. The server stops here.
adopt_home() {
  local unit file repo node dest item
  cd "$HOME"
  move() {
    [ -e "$1" ] || [ -L "$1" ] || return 0
    if [ -e "$2" ] || [ -L "$2" ]; then die "both ~/$1 and ~/$2 exist; remove the wrong one, then run this again."; fi
    if [ -n "${3:-}" ]; then return; fi
    mkdir -p "$(dirname "$2")"
    mv -T "$1" "$2"
  }
  renames() { # [look]: only looks for two of the same, which has to be known before the server stops
    move .config/kin .config/avalon "$@"
    move .config/avalon/kin-server.env .config/avalon/avalon-server.env "$@"
    move kin-current avalon-current "$@"
    move kin-update-backups avalon-update-backups "$@"
    move .t3/userdata/kin-backup-status.json .t3/userdata/avalon-backup-status.json "$@"
    if [ ! -L .t3/kin-tools ]; then move .t3/kin-tools .t3/avalon-tools "$@"; fi
  }
  renames look

  if [ -e .t3/.kin-state.lock ]; then
    exec 8>>.t3/.kin-state.lock
    flock -n 8 || die "an update or restore is running (.kin-state.lock is held). Nothing changed."
  fi
  repo="$(repo_home)"
  # shellcheck source=/dev/null
  if [ -L kin-current ]; then (source "$repo/ops/avalon/host/update.sh"; wait_for_turns); fi

  for unit in kin-backup.timer kin-temp-clean.timer kin-litestream.service kin-server.service; do
    systemctl --user cat "$unit" >/dev/null 2>&1 || continue
    systemctl --user disable --now "$unit" || die "couldn't stop $unit. Its files are where they were."
  done
  for unit in kin-server kin-litestream kin-backup; do
    [ "$(systemctl --user show -P MainPID "$unit")" = 0 ] || die "$unit is still running. Its files are where they were."
  done

  renames
  if [ -d .t3/avalon-tools ] && [ ! -L .t3/kin-tools ]; then ln -s avalon-tools .t3/kin-tools; fi
  add_names .t3/service.env
  add_names .config/avalon/backup.env
  # backup.sh prunes by this name.
  if [ -f .config/avalon/backup.env ]; then
    dest="$(sed -n 's/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}AVALON_BACKUP_DEST=//p' .config/avalon/backup.env | tail -n1)"
    dest="${dest%[\"\']}"; dest="${dest#[\"\']}"
    if [ -n "$dest" ] && [ ! -d "$dest" ]; then
      say "$dest isn't mounted: rename its kin-<date> folders to avalon-<date> yourself, or they are never pruned."
    fi
    for item in "$dest"/kin-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*; do
      if [ -e "$item" ]; then mv -nT "$item" "$dest/avalon-${item##*/kin-}"; fi
    done
  fi
  # setup.sh rewrites this file and keeps the build's commit.
  file=.config/avalon/avalon-server.env
  if [ -f "$file" ]; then sed -i 's/^KIN_/AVALON_/' "$file"; fi
  node="$(sed -n 's/^AVALON_NODE_VERSION=//p' "$file" 2>/dev/null | tail -n1)" || true
  mkdir -p .config/systemd/user/avalon-server.service.d
  printf '%s\n' "# For the build from before the rename; later builds don't read these." "[Service]" \
    "Environment=KIN_ENABLED=true" "Environment=KIN_REPO=$repo" "Environment=KIN_CHECKOUT=%h/avalon-current" \
    "Environment=KIN_NODE_VERSION=$node" >.config/systemd/user/avalon-server.service.d/kin.conf
  rm -f .config/systemd/user/kin-{server,litestream,backup,temp-clean}.{service,timer} .local/bin/kin
  systemctl --user daemon-reload
}

old_names_home() { [ -L "$HOME/kin-current" ]; }

# After adopt_home gave up: the old server runs again if none of its files have moved yet.
old_again_home() {
  if ! old_names_home || [ ! -f "$HOME/.config/kin/kin-server.env" ]; then return 1; fi
  systemctl --user enable --now kin-server
  systemctl --user enable --now kin-backup.timer kin-temp-clean.timer 2>/dev/null || true
}

# After an update that stopped before it touched the server: never leave it off.
start_home() {
  if systemctl --user --quiet is-active avalon-server; then return 0; fi
  [ -e "$HOME/avalon-current" ] || return 1
  systemctl --user start avalon-server
}

# Runs one of this script's functions as an account, in its own session and environment.
HOME_PARTS=(say die add_names fast_forward repo_home adopt_clone run_update check_home adopt_home old_names_home old_again_home start_home finish_home)
in_home() {
  local account="$1" uid home
  shift
  uid="$(id -u "$account")"
  home="$(getent passwd "$account" | cut -d: -f6)"
  # shellcheck disable=SC2016 # the account's shell expands these.
  setsid -w runuser -u "$account" -- env -i HOME="$home" USER="$account" LOGNAME="$account" \
    PATH="$home/.local/bin:$home/.local/share/mise/shims:/usr/local/bin:/usr/bin:/bin" XDG_RUNTIME_DIR="/run/user/$uid" \
    DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$uid/bus" \
    bash -c 'set -euo pipefail; eval "$1"; shift; "$@"' _ "$(declare -f "${HOME_PARTS[@]}")" "$@" </dev/null
}

# What only the old build used, in the account's own home.
finish_home() {
  local file repo
  cd "$HOME"
  [[ "$(readlink -f avalon-current)" == "$(readlink -f "$HOME")"/avalon-builds/* ]] ||
    die "the server still runs the old build; run update.sh first. Nothing changed."
  systemctl --user --quiet is-active avalon-server || die "avalon-server isn't running. Nothing changed."
  repo="$(sed -n 's/^AVALON_REPO=//p' .config/avalon/avalon-server.env | tail -n1)"
  for file in .t3/service.env .config/avalon/backup.env; do
    if [ -f "$file" ]; then sed -i '/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}KIN_/d' "$file"; fi
  done
  rm -rf kin-builds .cache/kin-tmp
  rm -f .t3/kin-tools .config/systemd/user/avalon-server.service.d/kin.conf
  git -C "${repo:-$HOME/t3code}" worktree prune
  systemctl --user daemon-reload
  systemctl --user restart avalon-server
}

finish() {
  [ -L "$(getent passwd "$ACCOUNT" | cut -d: -f6)/avalon-current" ] || die "this host hasn't moved; run this without --finish first."
  # The clone this runs from may still be the old one, and then nothing else could run setup.sh.
  if [ -e /root/kin-ops ] && { [ ! -d /root/avalon-ops ] || [[ "$SCRIPT_DIR/" == /root/kin-ops/* ]]; }; then
    die "clone this repository to /root/avalon-ops and run it from there (README.md, \"A host from before the rename\")."
  fi
  in_home "$ACCOUNT" finish_home
  if [ -f /etc/systemd/system/kin-agent.socket ]; then systemctl disable --now kin-agent.socket; fi
  rm -f /etc/systemd/system/kin-agent.{slice,socket} /etc/systemd/system/kin-agent@.service \
    /etc/apparmor.d/kin-agent-bwrap
  systemctl daemon-reload
  if id -u kin-agent >/dev/null 2>&1; then userdel kin-agent; fi
  rm -rf /var/lib/kin-agent /opt/kin-agent /etc/kin-agent /root/kin-ops
  say "done: this host has nothing left from before the rename but its account's name and the values saved in its data."
}

main() {
  local release file done=0 begun=""
  [ "$(id -u)" -eq 0 ] || die "run it as root (sudo)."
  case "${1:-}" in
    --finish) finish; return ;;
    --rehearse) ;;
    --agreed) [ -n "${2:-}" ] || die "add the code the rehearsal printed: --agreed <code>. Nothing changed." ;;
    *) die "run it with --rehearse first: it stops nothing, and prints what to run next." ;;
  esac
  release="$(git -C "$SCRIPT_DIR" rev-parse HEAD)"
  id -u "$ACCOUNT" >/dev/null 2>&1 || die "there is no $ACCOUNT account here, so nothing to move."
  # The other scripts look for avalon first.
  ! id -u avalon >/dev/null 2>&1 || die "this host also has an avalon account; move it by hand."
  in_home "$ACCOUNT" adopt_clone "$release"
  if [ "$1" = --rehearse ]; then
    in_home "$ACCOUNT" run_update "$release" "$@"
    return
  fi
  in_home "$ACCOUNT" check_home "$release" "$2"

  say "installing what the new version needs. The server still runs."
  if [ -L /root/kin-runner-node ] && [ ! -e /root/avalon-runner-node ]; then
    ln -sT "$(readlink -f /root/kin-runner-node)" /root/avalon-runner-node
  fi
  "$SCRIPT_DIR/setup.sh" --agent-only || die "setup.sh couldn't prepare the agents' sandbox; see above. The server still runs. Then run this again."
  in_home "$ACCOUNT" run_update --sync-tools
  # The sandboxed agents' own files, which no backup has. A resumed one looks in the new folder. Copied
  # now, and only what has changed once more when nothing runs.
  local from=/var/lib/kin-agent/work to=/var/lib/avalon-agent/work copying=""
  # setup.sh leaves the sandbox out where it can't work. A host that had one would lose its agents.
  if [ -d "$from" ] && [ ! -d "$to" ]; then
    die "the agents' sandbox couldn't be set up; setup.sh says why above. The server still runs. Put that right, then run this again."
  fi
  if [ -d "$from" ] && [ -d "$to" ] && [ -z "$(ls -A "$to")" ]; then
    copying=1
    mkdir -p "$to.moving"
    cp -au --reflink=auto "$from/." "$to.moving/" 2>/dev/null || true
  fi

  # With today's names already, by an earlier run, update.sh stops the server itself, if it has to.
  if in_home "$ACCOUNT" old_names_home; then
    begun="$(date +%s)"
    say "stopping the server. From here until it says so, Avalon Flow is away."
  fi
  if ! in_home "$ACCOUNT" adopt_home; then
    if in_home "$ACCOUNT" old_again_home; then die "nothing changed; the server runs as before."; fi
    die "the server is stopped, with its data as it was. Put right what is said above, then run the same command again."
  fi
  if [ -d /etc/kin-litestream ] && [ ! -e /etc/avalon-litestream ]; then
    for file in /etc/kin-litestream/litestream.{yml,env}; do
      if [ -f "$file" ]; then sed -i 's/KIN_LITESTREAM_/AVALON_LITESTREAM_/g' "$file"; fi
    done
    mv -T /etc/kin-litestream /etc/avalon-litestream
  fi
  if [ -n "$copying" ]; then
    cp -au --reflink=auto "$from/." "$to.moving/"
    chown -Rh avalon-agent:avalon-agent "$to.moving"
    rmdir "$to"
    mv -T "$to.moving" "$to"
  fi
  "$SCRIPT_DIR/setup.sh" --no-start || say "setup.sh reported problems above; going on, and it runs again at the end."

  in_home "$ACCOUNT" run_update "$release" "$@" || done=$?
  # 42: updated, and its sandbox is newer than the one before. setup.sh did that part already.
  if [ "$done" != 0 ] && [ "$done" != 42 ]; then
    in_home "$ACCOUNT" start_home || true
    die "this host has its new names, and the update didn't finish: see above. When that is put right, run the same command again."
  fi
  if [ -n "$begun" ]; then say "Avalon Flow is back, on the new version. It was away for $(($(date +%s) - begun)) s."; fi

  if [ -f /etc/nginx/sites-enabled/kin ] && [ ! -e /etc/nginx/sites-enabled/avalon ]; then
    mv -T /etc/nginx/sites-enabled/kin /etc/nginx/sites-enabled/avalon
  fi
  # The link stays: nginx, until public-address.sh runs again, and every certificate renewal use it.
  if [ -d /var/www/kin-acme ] && [ ! -e /var/www/avalon-acme ]; then mv -T /var/www/kin-acme /var/www/avalon-acme; fi
  if [ -d /var/www/avalon-acme ] && [ ! -e /var/www/kin-acme ]; then ln -sT avalon-acme /var/www/kin-acme; fi
  "$SCRIPT_DIR/setup.sh" || say "setup.sh reported problems above; the server runs. Fix them and run it again: $SCRIPT_DIR/setup.sh"
  if [ -e /etc/nginx/sites-enabled/avalon ]; then say "this host has a public address: run $SCRIPT_DIR/public-address.sh <name> once more, so nginx guards the new addresses."; fi
  say "done. In a few days, when all is well: $SCRIPT_DIR/adopt-kin-host.sh --finish"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then main "$@"; fi
