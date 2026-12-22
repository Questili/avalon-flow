#!/usr/bin/env bash
# Moves a host set up while Avalon was named Kin onto today's names, once, before its first update
# to a renamed release. Run as root from the root-owned clone, checked out at that release:
#
#   sudo /root/avalon-ops/ops/avalon/host/adopt-kin-host.sh
#
# Keeps the `kin` account, its home, ~/.t3 and the build that runs now. Stops the server, moves the
# files update.sh and the units look for, then runs setup.sh, which starts the same build again under
# avalon-server. Safe to run again after a failure. The old agent sandbox stays for that build:
# README.md, "A host from before the rename", says what to delete once an update has worked.
set -euo pipefail

ACCOUNT=kin
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

say() { echo "adopt-kin-host.sh: $*" >&2; }
die() { say "$*"; exit 1; }

# What the account does in its own home, so root never follows a link it planted. $1: the release.
adopt_home() {
  local release="$1" unit file repo node
  cd "$HOME"
  move() {
    [ -e "$1" ] || [ -L "$1" ] || return 0
    if [ -e "$2" ] || [ -L "$2" ]; then die "both ~/$1 and ~/$2 exist; remove the wrong one, then run this again."; fi
    mkdir -p "$(dirname "$2")"
    mv -T "$1" "$2"
  }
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

  if [ -e .t3/.kin-state.lock ]; then
    exec 8>>.t3/.kin-state.lock
    flock -n 8 || die "an update or restore is running (.kin-state.lock is held). Nothing changed."
  fi
  repo="$(sed -n 's/^\(KIN\|AVALON\)_REPO=//p' .config/kin/kin-server.env .config/avalon/avalon-server.env 2>/dev/null | tail -n1)" || true
  repo="${repo:-$HOME/t3code}"
  [ -z "$(git -C "$repo" status --porcelain --untracked-files=no)" ] || die "$repo has changes. Nothing changed."
  git -C "$repo" fetch origin "+refs/heads/main:refs/remotes/origin/main"
  git -C "$repo" merge-base --is-ancestor HEAD "$release" || die "$repo can't fast-forward to $release. Nothing changed."

  for unit in kin-backup.timer kin-temp-clean.timer kin-litestream.service kin-server.service; do
    systemctl --user cat "$unit" >/dev/null 2>&1 || continue
    systemctl --user disable --now "$unit" || die "couldn't stop $unit. Its files are where they were."
  done
  for unit in kin-server kin-litestream kin-backup; do
    [ "$(systemctl --user show -P MainPID "$unit")" = 0 ] || die "$unit is still running. Its files are where they were."
  done

  if [ "$(git -C "$repo" branch --show-current)" = kin ]; then git -C "$repo" branch -M kin main; fi
  git -C "$repo" merge -q --ff-only "$release"
  move .config/kin .config/avalon
  move .config/avalon/kin-server.env .config/avalon/avalon-server.env
  move kin-current avalon-current
  move kin-update-backups avalon-update-backups
  move .t3/userdata/kin-backup-status.json .t3/userdata/avalon-backup-status.json
  if [ ! -L .t3/kin-tools ]; then
    move .t3/kin-tools .t3/avalon-tools
    if [ -d .t3/avalon-tools ]; then ln -s avalon-tools .t3/kin-tools; fi
  fi
  add_names .t3/service.env
  add_names .config/avalon/backup.env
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

main() {
  local home uid release file
  [ "$(id -u)" -eq 0 ] || die "run it as root (sudo)."
  id -u "$ACCOUNT" >/dev/null 2>&1 || die "there is no $ACCOUNT account here, so nothing to move."
  ! id -u avalon >/dev/null 2>&1 || die "this host also has an avalon account; move it by hand."
  home="$(getent passwd "$ACCOUNT" | cut -d: -f6)"
  uid="$(id -u "$ACCOUNT")"
  release="$(git -C "$SCRIPT_DIR" rev-parse HEAD)"

  # shellcheck disable=SC2016 # the account's shell expands these.
  setsid -w runuser -u "$ACCOUNT" -- env -i HOME="$home" USER="$ACCOUNT" LOGNAME="$ACCOUNT" \
    PATH=/usr/local/bin:/usr/bin:/bin XDG_RUNTIME_DIR="/run/user/$uid" \
    DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$uid/bus" \
    bash -c 'set -euo pipefail; eval "$1"; adopt_home "$2"' _ "$(declare -f say die adopt_home)" "$release" </dev/null

  if [ -d /etc/kin-litestream ] && [ ! -e /etc/avalon-litestream ]; then
    mv -T /etc/kin-litestream /etc/avalon-litestream
    for file in /etc/avalon-litestream/litestream.{yml,env}; do
      if [ -f "$file" ]; then sed -i 's/KIN_LITESTREAM_/AVALON_LITESTREAM_/g' "$file"; fi
    done
  fi
  if [ -L /root/kin-runner-node ] && [ ! -e /root/avalon-runner-node ]; then
    ln -sT "$(readlink -f /root/kin-runner-node)" /root/avalon-runner-node
  fi
  if [ -f /etc/nginx/sites-enabled/kin ] && [ ! -e /etc/nginx/sites-enabled/avalon ]; then
    mv -T /etc/nginx/sites-enabled/kin /etc/nginx/sites-enabled/avalon
  fi

  say "files moved; setup.sh starts the server again."
  "$SCRIPT_DIR/setup.sh" --user "$ACCOUNT" ||
    say "setup.sh reported problems above; fix them and run it again: $SCRIPT_DIR/setup.sh"
  say "now update, as $ACCOUNT: ~/t3code/ops/avalon/host/update.sh $release"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then main "$@"; fi
