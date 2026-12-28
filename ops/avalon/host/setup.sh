#!/usr/bin/env bash
# Prepares a Linux machine to be the Avalon host. Run as root (sudo) from the root-owned clone
# /root/avalon-ops only (README, "Install"): root runs what it installs from here.
# Idempotent: re-running changes nothing that is already in place and never restarts a
# running server. Creates both the `avalon` service user and the powerless `avalon-agent` user
# with its folders, root-owned runner at /opt/avalon-agent, socket-activated runner units,
# aggregate slice, and sandbox tools.
# Only the `avalon` user's home, `/var/lib/avalon-agent`, and `/opt/avalon-agent` are touched,
# never the invoking user's ~/.t3.
#
#   sudo /root/avalon-ops/ops/avalon/host/setup.sh [--dry-run] [--user avalon] [--agent-user avalon-agent] [--checkout /home/avalon/t3code] [--node /usr/bin/node]
#
# --checkout is avalon's source clone. Builds live in ~avalon/avalon-builds; update.sh makes them.
# --prepare defers the checklist until install.sh has run the first build. adopt-kin-host.sh uses the
# other two: --agent-only does the slow part, the agents' sandbox, while the old server still runs, and
# --no-start does all but start the server and check it.
set -euo pipefail

AVALON_USER=avalon
# A host set up before the rename keeps its `kin` account.
id -u avalon >/dev/null 2>&1 || ! id -u kin >/dev/null 2>&1 || AVALON_USER=kin
AGENT_USER=avalon-agent
AGENT_HOME=/var/lib/avalon-agent
AGENT_OPT_DIR=/opt/avalon-agent
AGENT_CONFIG_DIR=/etc/avalon-agent
SYSTEM_UNIT_DIR=/etc/systemd/system
CHECKOUT=""
NODE_OVERRIDE=""
DRY_RUN=0
PREPARE=0
AGENT_ONLY=0
NO_START=0
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AGENT_SRC="$(cd "$SCRIPT_DIR/.." && pwd)/agent"
ORIG_ARGS=("$@")

usage() {
  sed -n '2,17p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --prepare) PREPARE=1 ;;
    --agent-only) AGENT_ONLY=1 ;;
    --no-start) NO_START=1 ;;
    --user) AVALON_USER="${2:?--user needs a name}"; shift ;;
    --agent-user) AGENT_USER="${2:?--agent-user needs a name}"; shift ;;
    --checkout) CHECKOUT="${2:?--checkout needs a path}"; shift ;;
    --node) NODE_OVERRIDE="${2:?--node needs a path}"; shift ;;
    -h | --help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

say() { printf '%s\n' "$*"; }
refuse() { echo "Refusing: $*" >&2; exit 1; }
# Prints the command, then runs it unless --dry-run.
run() {
  printf '+ %s\n' "$*"
  if [ "$DRY_RUN" -eq 0 ]; then "$@"; fi
}

# Run a command as an unprivileged user detached from root's controlling terminal
# (prevents TIOCSTI injection on kernels where legacy_tiocsti=1).
run_as_user() {
  local account="$1"
  shift
  if command -v setsid >/dev/null 2>&1; then
    setsid -w runuser -u "$account" -- "$@" </dev/null
  else
    runuser -u "$account" -- "$@" </dev/null
  fi
}

# Run a bwrap probe under the same User, Group, NoNewPrivileges=yes, and
# AppArmorProfile=-avalon-agent-bwrap context as avalon-agent@.service so the probe
# cannot pass when the real unit would be blocked by AppArmor/NNP.
run_bwrap_unit_probe() {
  local bwrap_bin="$1"
  shift
  if command -v systemd-run >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
    systemd-run --wait --pipe --quiet --collect \
      --property="User=$AGENT_USER" \
      --property="Group=$AGENT_USER" \
      --property="NoNewPrivileges=yes" \
      --property="AppArmorProfile=-avalon-agent-bwrap" \
      -- "$bwrap_bin" \
      --unshare-user --disable-userns --unshare-net --unshare-pid \
      --ro-bind / / --proc /proc --dev /dev -- "$@"
  else
    run_as_user "$AGENT_USER" "$bwrap_bin" \
      --unshare-user --disable-userns --unshare-net --unshare-pid \
      --ro-bind / / --proc /proc --dev /dev -- "$@"
  fi
}

# Verify a path and every ancestor up to / are root-owned and not group/other writable.
# When allow_tmp_root=1, /tmp itself (1777) is allowed for test staging dirs.
check_root_owned_tree_ancestors() {
  local path="$1" allow_tmp_root="${2:-0}" cur="$1" mode
  while :; do
    [ ! -L "$cur" ] || return 1
    [ "$(stat -c %u "$cur" 2>/dev/null || echo 1)" = 0 ] || return 1
    mode="$(stat -c %a "$cur" 2>/dev/null || echo 777)"
    if [ $((8#$mode & 8#022)) -ne 0 ]; then
      if [ "$allow_tmp_root" -eq 1 ] && [ "$cur" = /tmp ] && [ "$mode" = 1777 ]; then
        :
      else
        return 1
      fi
    fi
    [ "$cur" = / ] && break
    cur="$(dirname "$cur")"
  done
  return 0
}

# Verify an executable path (and its canonical target if it is a root-owned symlink)
# resides solely under root-owned, non-group/other-writable directories (never /tmp).
is_safe_root_binary() {
  local candidate="$1" resolved
  [ -n "$candidate" ] && [ "${candidate#/}" != "$candidate" ] || return 1
  [ -x "$candidate" ] || return 1
  if [ -L "$candidate" ]; then
    [ "$(stat -c %u "$candidate" 2>/dev/null || echo 1)" = 0 ] || return 1
    check_root_owned_tree_ancestors "$(dirname "$candidate")" 0 || return 1
  else
    check_root_owned_tree_ancestors "$candidate" 0 || return 1
  fi
  resolved="$(readlink -f "$candidate" 2>/dev/null || true)"
  [ -n "$resolved" ] && [ -f "$resolved" ] && [ ! -L "$resolved" ] && [ -x "$resolved" ] || return 1
  check_root_owned_tree_ancestors "$resolved" 0 || return 1
  return 0
}

RUNNER_FILES=(
  runner.ts
  client.ts
  protocol.ts
  credentialProxy.ts
  internetRule.ts
  providers.ts
  inside.sh
  selftest.sh
  package.json
  package-lock.json
)

# Root runs this script and installs units and /opt/avalon-agent from its directory, so nobody else
# may be able to change them: every file here and every directory above must be root-owned,
# not a symlink, and not writable by others. avalon owns ~avalon/t3code, so running from there hands root to avalon.
refuse_unsafe_source() {
  local file
  check_root_owned_tree_ancestors "$SCRIPT_DIR" 1 ||
    refuse "$SCRIPT_DIR (or an ancestor) isn't a root-owned, non-writable directory. Run this from /root/avalon-ops (README, \"Install\")."
  for file in "$SCRIPT_DIR"/*; do
    [ ! -L "$file" ] || refuse "$file is a symlink."
    [ "$(stat -c %u "$file")" = 0 ] || refuse "$file isn't owned by root."
    [ $((8#$(stat -c %a "$file") & 8#022)) -eq 0 ] || refuse "$file is writable by others."
  done
  if [ -e "$AGENT_SRC" ] || [ -L "$AGENT_SRC" ]; then
    [ ! -L "$AGENT_SRC" ] && [ -d "$AGENT_SRC" ] || refuse "$AGENT_SRC must be a real directory (not a symlink)."
    check_root_owned_tree_ancestors "$AGENT_SRC" 1 ||
      refuse "$AGENT_SRC (or an ancestor) isn't root-owned and non-writable."
    for file in "${RUNNER_FILES[@]}"; do
      if [ -e "$AGENT_SRC/$file" ] || [ -L "$AGENT_SRC/$file" ]; then
        [ ! -L "$AGENT_SRC/$file" ] && [ -f "$AGENT_SRC/$file" ] || refuse "$AGENT_SRC/$file must be a regular file."
        [ "$(stat -c %u "$AGENT_SRC/$file")" = 0 ] || refuse "$AGENT_SRC/$file isn't owned by root."
        [ $((8#$(stat -c %a "$AGENT_SRC/$file") & 8#022)) -eq 0 ] || refuse "$AGENT_SRC/$file is writable by others."
      fi
    done
  fi
}

if [ "$DRY_RUN" -eq 0 ]; then
  [ "$(uname -s)" = Linux ] || { echo "setup.sh needs Linux with systemd." >&2; exit 1; }
  [ "$(id -u)" -eq 0 ] || { echo "Run setup.sh as root: sudo $0 ${ORIG_ARGS[*]}" >&2; exit 1; }
  command -v systemctl >/dev/null || { echo "systemctl not found." >&2; exit 1; }
  refuse_unsafe_source
elif [ "$(uname -s)" != Linux ]; then
  say "Dry run on $(uname -s): showing the Linux actions only."
fi

user_exists() { id -u "$AVALON_USER" >/dev/null 2>&1; }
agent_exists() { id -u "$AGENT_USER" >/dev/null 2>&1; }
home_of() {
  if command -v getent >/dev/null; then getent passwd "$1" | cut -d: -f6; fi
}
shell_of() {
  if command -v getent >/dev/null; then getent passwd "$1" | cut -d: -f7; fi
}
valid_username() {
  [[ "$1" =~ ^[a-z_][a-z0-9_-]*$ ]]
}
refuse_denied_groups() {
  local account="$1" group
  for group in $(id -nG "$account"); do
    case "$group" in
      sudo | wheel | admin | root | docker | lxd | libvirt | disk) refuse "$account is in the $group group." ;;
    esac
  done
}
# Reads a file inside $AVALON_HOME as $AVALON_USER so root never follows a symlink avalon planted.
read_as_avalon() {
  if [ "$DRY_RUN" -eq 0 ] && user_exists; then
    run_as_user "$AVALON_USER" cat "$1" 2>/dev/null || true
  elif [ -f "$1" ]; then
    cat "$1" 2>/dev/null || true
  fi
}

# Guards run before anything is created: a refused run leaves no account behind.
# This script manages dedicated, unprivileged avalon and agent accounts only.
valid_username "$AVALON_USER" || refuse "--user '$AVALON_USER' is not a valid Linux username."
valid_username "$AGENT_USER" || refuse "--agent-user '$AGENT_USER' is not a valid Linux username."
AVALON_HOME="/home/$AVALON_USER"
if user_exists; then AVALON_HOME="$(home_of "$AVALON_USER")"; fi
case "$AVALON_HOME" in
  *"|"* | *"&"* | *"\\"*) refuse "$AVALON_USER's home ($AVALON_HOME) contains a forbidden template character ('|', '&', or '\\')." ;;
esac
CHECKOUT="${CHECKOUT:-$AVALON_HOME/t3code}"
CURRENT="$AVALON_HOME/avalon-current"
[ "$AVALON_USER" != root ] || refuse "$AVALON_USER is root. Use a dedicated user."
[ "$AGENT_USER" != root ] || refuse "$AGENT_USER is root. Use a dedicated agent user."
[ "$AGENT_USER" != "$AVALON_USER" ] || refuse "--agent-user ($AGENT_USER) must be different from --user ($AVALON_USER)."
[ "$AVALON_HOME" != "${HOME:-}" ] || refuse "$AVALON_USER's home ($AVALON_HOME) is this shell's \$HOME."
for invoker in "${SUDO_USER:-}" "$(id -un)"; do
  if [ -z "$invoker" ] || [ "$invoker" = root ]; then continue; fi
  [ "$AVALON_HOME" != "$(home_of "$invoker")" ] || refuse "$AVALON_USER's home ($AVALON_HOME) is $invoker's home."
  [ "$AGENT_USER" != "$invoker" ] || refuse "$AGENT_USER is the invoking user."
done
login_uid="$(cat /proc/self/loginuid 2>/dev/null || true)"
if [ -n "$login_uid" ] && [ "$login_uid" != 4294967295 ] && command -v getent >/dev/null; then
  login_entry="$(getent passwd "$login_uid" || true)"
  login_name="$(printf '%s\n' "$login_entry" | cut -d: -f1)"
  login_home="$(printf '%s\n' "$login_entry" | cut -d: -f6)"
  [ "$AVALON_HOME" != "$login_home" ] || refuse "$AVALON_USER's home ($AVALON_HOME) is the logged-in user's home."
  [ "$AGENT_USER" != "$login_name" ] || refuse "$AGENT_USER is the logged-in user."
fi
if user_exists; then
  existing_uid="$(id -u "$AVALON_USER")"
  [ "$existing_uid" -ge 1000 ] || refuse "$AVALON_USER has uid $existing_uid, a system account."
  refuse_denied_groups "$AVALON_USER"
fi
if agent_exists; then
  existing_agent_uid="$(id -u "$AGENT_USER")"
  [ "$existing_agent_uid" -ne 0 ] || refuse "$AGENT_USER has uid 0."
  [ "$existing_agent_uid" -lt 1000 ] || refuse "$AGENT_USER has uid $existing_agent_uid (>= 1000, not a system account)."
  if user_exists && [ "$existing_agent_uid" -eq "$(id -u "$AVALON_USER")" ]; then
    refuse "$AGENT_USER shares uid $existing_agent_uid with $AVALON_USER."
  fi
  existing_agent_home="$(home_of "$AGENT_USER")"
  [ "$existing_agent_home" = "$AGENT_HOME" ] || refuse "$AGENT_USER's home is '$existing_agent_home', expected $AGENT_HOME."
  existing_agent_shell="$(shell_of "$AGENT_USER")"
  case "$existing_agent_shell" in
    /usr/sbin/nologin | /sbin/nologin | /bin/false) ;;
    *) refuse "$AGENT_USER has shell '$existing_agent_shell' (expected nologin)." ;;
  esac
  refuse_denied_groups "$AGENT_USER"
  existing_agent_groups="$(id -nG "$AGENT_USER")"
  [ "$existing_agent_groups" = "$AGENT_USER" ] || refuse "$AGENT_USER has extra groups ($existing_agent_groups); expected only $AGENT_USER."
fi
if [ "$(uname -s)" = Linux ]; then
  [ ! -L "$AVALON_HOME" ] || refuse "$AVALON_HOME is a symlink."
  [ ! -L "$AGENT_HOME" ] || refuse "$AGENT_HOME is a symlink."
  if [ -e "$AGENT_HOME" ]; then
    [ -d "$AGENT_HOME" ] || refuse "$AGENT_HOME exists and is not a directory."
    [ "$(stat -c '%u:%g' "$AGENT_HOME")" = "0:0" ] || refuse "$AGENT_HOME is not owned by root:root."
    [ $((8#$(stat -c %a "$AGENT_HOME") & 8#022)) -eq 0 ] || refuse "$AGENT_HOME is writable by group or others."
  fi
  for sub in work in tools; do
    [ ! -L "$AGENT_HOME/$sub" ] || refuse "$AGENT_HOME/$sub is a symlink."
    if [ -e "$AGENT_HOME/$sub" ] && [ ! -d "$AGENT_HOME/$sub" ]; then
      refuse "$AGENT_HOME/$sub exists and is not a directory."
    fi
  done
  [ ! -L "$AGENT_OPT_DIR" ] || refuse "$AGENT_OPT_DIR is a symlink."
  if [ -e "$AGENT_OPT_DIR" ]; then
    [ -d "$AGENT_OPT_DIR" ] || refuse "$AGENT_OPT_DIR exists and is not a directory."
    [ "$(stat -c '%u:%g' "$AGENT_OPT_DIR")" = "0:0" ] || refuse "$AGENT_OPT_DIR is not owned by root:root."
    [ $((8#$(stat -c %a "$AGENT_OPT_DIR") & 8#022)) -eq 0 ] || refuse "$AGENT_OPT_DIR is writable by group or others."
  fi
  [ ! -L "$AGENT_CONFIG_DIR" ] || refuse "$AGENT_CONFIG_DIR is a symlink."
  if [ -e "$AGENT_CONFIG_DIR" ]; then
    [ -d "$AGENT_CONFIG_DIR" ] && [ "$(stat -c '%u:%g' "$AGENT_CONFIG_DIR")" = "0:0" ] &&
      [ $((8#$(stat -c %a "$AGENT_CONFIG_DIR") & 8#022)) -eq 0 ] ||
      refuse "$AGENT_CONFIG_DIR is not a root-owned, non-writable directory."
  fi
  [ ! -L /etc/t3code ] || refuse "/etc/t3code is a symlink."
  [ ! -L /etc/t3code/policy.json ] || refuse "/etc/t3code/policy.json is a symlink."
  [ ! -L /etc/avalon-litestream ] || refuse "/etc/avalon-litestream is a symlink."
  [ ! -L /etc/avalon-litestream/litestream.yml ] || refuse "/etc/avalon-litestream/litestream.yml is a symlink."
  [ ! -L /etc/avalon-litestream/litestream.env ] || refuse "/etc/avalon-litestream/litestream.env is a symlink."
fi
case "$CHECKOUT" in
  "$AVALON_HOME"/*) ;;
  *) refuse "--checkout $CHECKOUT is not under $AVALON_HOME." ;;
esac
if [ "$DRY_RUN" -eq 0 ] && [ "$(uname -s)" = Linux ] && user_exists; then
  # Check checkout as $AVALON_USER so root never resolves a symlink inside $AVALON_HOME.
  if run_as_user "$AVALON_USER" test -L "$CHECKOUT" 2>/dev/null; then
    refuse "$CHECKOUT is a symlink."
  fi
  if run_as_user "$AVALON_USER" test -e "$CHECKOUT" 2>/dev/null && ! run_as_user "$AVALON_USER" test -O "$CHECKOUT" 2>/dev/null; then
    refuse "$CHECKOUT is not owned by $AVALON_USER."
  fi
fi

# Read the server port from service.env (default 3773), matching update.sh.
# Validated before creating any user or folder so a bad port refuses cleanly.
SERVICE_ENV_CONTENT="$(read_as_avalon "$AVALON_HOME/.t3/service.env")"
AVALON_PORT="$(printf '%s\n' "$SERVICE_ENV_CONTENT" | sed -n 's/^ *\(export \)\{0,1\}T3CODE_PORT=["'\'']\{0,1\}\([0-9]*\).*/\2/p' | tail -n1)"
AVALON_PORT="${AVALON_PORT:-3773}"
if ! [[ "$AVALON_PORT" =~ ^[0-9]+$ ]] || [ "$AVALON_PORT" -lt 1 ] || [ "$AVALON_PORT" -gt 65535 ]; then
  refuse "T3CODE_PORT '$AVALON_PORT' in $AVALON_HOME/.t3/service.env is not a valid TCP port."
fi

# 1. The avalon user.
if user_exists; then
  say "User $AVALON_USER exists."
else
  run useradd --create-home --home-dir "$AVALON_HOME" --shell /bin/bash "$AVALON_USER"
fi
if [ -d "$AVALON_HOME" ] && [ ! -L "$AVALON_HOME" ] && [ "$(uname -s)" = Linux ] &&
  check_root_owned_tree_ancestors "$(dirname "$AVALON_HOME")" 0 &&
  [ $((8#$(stat -c %a "$AVALON_HOME") & 8#007)) -ne 0 ]; then
  run chmod o-rwx "$AVALON_HOME"
fi
AVALON_UID="$(id -u "$AVALON_USER" 2>/dev/null || echo '<uid>')"

# 1b. The powerless agent user, its folders, root-owned runner, sandbox tools, AppArmor handling, and units.
# Failures in sandbox prerequisites (old bubblewrap, missing tools, AppArmor conflict, missing root Node)
# skip the fence parts with a clear message instead of aborting avalon-server setup.
FENCE_SKIPPED_REASON=""
FENCE_BWRAP_BIN="/usr/bin/bwrap"
APPARMOR_DESC="restriction off"
FENCE_UNIT_CHANGED=0
SOCKET_CHANGED=0

# Remove legacy per-user nftables firewall artifacts if a host previously installed the old F1.
if [ -e "$SYSTEM_UNIT_DIR/avalon-agent-firewall.service" ] || [ -L "$SYSTEM_UNIT_DIR/avalon-agent-firewall.service" ]; then
  run systemctl disable --now avalon-agent-firewall.service || true
  run rm -f "$SYSTEM_UNIT_DIR/avalon-agent-firewall.service"
  FENCE_UNIT_CHANGED=1
fi
if [ -e "$AGENT_CONFIG_DIR/firewall.nft" ] || [ -L "$AGENT_CONFIG_DIR/firewall.nft" ]; then
  run rm -f "$AGENT_CONFIG_DIR/firewall.nft"
fi
if [ "$(uname -s)" = Linux ] && command -v nft >/dev/null 2>&1 && nft list table inet avalon_agent >/dev/null 2>&1; then
  run nft delete table inet avalon_agent || true
fi

# Distro-signed sandbox tools needed by @anthropic-ai/sandbox-runtime on Linux.
MISSING_SANDBOX_PKGS=()
if [ "$(uname -s)" != Linux ]; then
  MISSING_SANDBOX_PKGS=(bubblewrap socat ripgrep)
else
  command -v bwrap >/dev/null 2>&1 || MISSING_SANDBOX_PKGS+=(bubblewrap)
  command -v socat >/dev/null 2>&1 || MISSING_SANDBOX_PKGS+=(socat)
  command -v rg >/dev/null 2>&1 || MISSING_SANDBOX_PKGS+=(ripgrep)
fi
if [ "${#MISSING_SANDBOX_PKGS[@]}" -gt 0 ]; then
  if [ "$(uname -s)" != Linux ] || command -v apt-get >/dev/null 2>&1; then
    if [ "$DRY_RUN" -eq 1 ]; then
      run env DEBIAN_FRONTEND=noninteractive apt-get update
      run env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "${MISSING_SANDBOX_PKGS[@]}"
    else
      if ! { run env DEBIAN_FRONTEND=noninteractive apt-get update &&
        run env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "${MISSING_SANDBOX_PKGS[@]}"; }; then
        say "Could not install sandbox packages (${MISSING_SANDBOX_PKGS[*]}): install them manually and re-run setup.sh."
      fi
    fi
  else
    say "Missing sandbox packages (${MISSING_SANDBOX_PKGS[*]}): install them with your package manager and re-run setup.sh."
  fi
else
  say "Sandbox packages (bubblewrap, socat, ripgrep) are installed."
fi

# Verify bubblewrap is non-setuid, >= 0.8 (--disable-userns), and patched for CVE-2026-87766 (USN-8779-1).
bwrap_pkg_version() {
  if command -v dpkg-query >/dev/null 2>&1; then
    dpkg-query -W -f='${Version}\n' bubblewrap 2>/dev/null || true
  fi
}
bwrap_upstream_version() {
  bwrap --version 2>/dev/null | sed -n 's/^bubblewrap \([0-9][0-9.]*\).*/\1/p' | head -n1
}
version_ge() {
  if command -v dpkg >/dev/null 2>&1; then
    dpkg --compare-versions "$1" ge "$2"
  else
    [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -n1)" = "$2" ]
  fi
}
bwrap_problem() {
  local bin up pkg os_id="" os_ver=""
  bin="$(command -v bwrap 2>/dev/null || true)"
  [ -n "$bin" ] || { echo "bubblewrap is not installed."; return 0; }
  if [ -u "$bin" ]; then
    echo "$bin is setuid; bubblewrap must not be setuid. Install your distribution's standard non-setuid bubblewrap package."
    return 0
  fi
  up="$(bwrap_upstream_version)"
  if [ -z "$up" ] || ! version_ge "$up" "0.8.0"; then
    echo "bubblewrap ${up:-unknown} is older than 0.8 (needed for --disable-userns). Upgrade bubblewrap and re-run setup.sh."
    return 0
  fi
  if [ -r /etc/os-release ]; then
    os_id="$(sed -n 's/^ID=//p' /etc/os-release | tr -d '"' | head -n1)"
    os_ver="$(sed -n 's/^VERSION_ID=//p' /etc/os-release | tr -d '"' | head -n1)"
  fi
  pkg="$(bwrap_pkg_version)"
  if [ "$os_id" = ubuntu ] && [ "$os_ver" = 26.04 ] && [ -n "$pkg" ]; then
    if ! version_ge "$pkg" "0.11.1-1ubuntu0.2"; then
      echo "bubblewrap $pkg is vulnerable to CVE-2026-87766 (USN-8779-1; need >= 0.11.1-1ubuntu0.2). Run: sudo apt-get update && sudo apt-get install --only-upgrade bubblewrap"
      return 0
    fi
  elif [ "$os_id" = ubuntu ] && [ "$os_ver" = 24.04 ] && [ -n "$pkg" ]; then
    if ! version_ge "$pkg" "0.9.0-1ubuntu0.2"; then
      echo "bubblewrap $pkg is vulnerable to CVE-2026-87766 (USN-8779-1; need >= 0.9.0-1ubuntu0.2). Run: sudo apt-get update && sudo apt-get install --only-upgrade bubblewrap"
      return 0
    fi
  else
    if ! version_ge "$up" "0.12.0"; then
      echo "bubblewrap $up is vulnerable to CVE-2026-87766 (need upstream >= 0.12.0 or a patched Ubuntu package). Upgrade bubblewrap and re-run setup.sh."
      return 0
    fi
  fi
}

# The service runs .ts directly, without --experimental-strip-types.
find_root_node() {
  local cand resolved ver
  local candidates=()
  if [ -n "$NODE_OVERRIDE" ]; then
    candidates+=("$NODE_OVERRIDE")
  fi
  candidates+=(/usr/bin/node /usr/local/bin/node /root/avalon-runner-node)
  if command -v node >/dev/null 2>&1; then
    candidates+=("$(command -v node)")
  fi
  for cand in "${candidates[@]}"; do
    [ -n "$cand" ] || continue
    is_safe_root_binary "$cand" || continue
    resolved="$(readlink -f "$cand")"
    ver="$("$resolved" -p 'process.versions.node' 2>/dev/null || true)"
    if [ -n "$ver" ] && version_ge "$ver" "22.18.0"; then
      echo "$resolved"
      return 0
    fi
  done
  return 1
}

# Locate a root-owned npm binary matching the root-owned Node when available.
find_root_npm() {
  local node_bin="$1" cand
  for cand in "$(dirname "$node_bin")/npm" /usr/bin/npm /usr/local/bin/npm "$(command -v npm 2>/dev/null || true)"; do
    [ -n "$cand" ] || continue
    is_safe_root_binary "$cand" || continue
    readlink -f "$cand"
    return 0
  done
  return 1
}

if [ "$DRY_RUN" -eq 0 ]; then
  bwrap_err="$(bwrap_problem)"
  if [ -n "$bwrap_err" ]; then
    FENCE_SKIPPED_REASON="$bwrap_err"
  elif ! command -v socat >/dev/null 2>&1 || ! command -v rg >/dev/null 2>&1; then
    FENCE_SKIPPED_REASON="missing sandbox tools (need bubblewrap, socat, and ripgrep)."
  fi
fi

# Only used on root-owned parent directories ($AGENT_HOME, /opt) and their direct children, after refusing symlinks.
AGENT_DIRS_CHANGED=0
ensure_owned_dir() {
  local mode="$1" owner="$2" group="$3" dir="$4"
  [ ! -L "$dir" ] || refuse "$dir is a symlink."
  if [ -d "$dir" ] && [ "$(uname -s)" = Linux ] && [ "$(stat -c '%U:%G:%a' "$dir")" = "$owner:$group:${mode#0}" ]; then
    return
  fi
  run install -d -m "$mode" -o "$owner" -g "$group" "$dir"
  AGENT_DIRS_CHANGED=1
}

render_fence_template() {
  sed \
    -e "s|@AVALON_USER@|$AVALON_USER|g" \
    -e "s|@AVALON_HOME@|$AVALON_HOME|g" \
    -e "s|@AGENT_USER@|$AGENT_USER|g" \
    -e "s|@T3CODE_PORT@|$AVALON_PORT|g" \
    "$1"
}

install_fence_file() {
  local src="$1" dst="$2" kind="$3" tmp
  [ ! -L "$dst" ] || refuse "$dst is a symlink."
  tmp="$(mktemp)"
  render_fence_template "$src" >"$tmp"
  if [ -f "$dst" ] && cmp -s "$tmp" "$dst" && { [ "$(uname -s)" != Linux ] || [ "$(stat -c '%U:%G:%a' "$dst")" = "root:root:644" ]; }; then
    say "$dst is current."
    rm -f "$tmp"
    return 0
  fi
  printf '+ install -m 0644 -o root -g root %s %s\n' "$src" "$dst"
  if [ "$DRY_RUN" -eq 0 ]; then
    install -m 0644 -o root -g root "$tmp" "$dst"
  fi
  rm -f "$tmp"
  case "$kind" in
    socket-unit) FENCE_UNIT_CHANGED=1; SOCKET_CHANGED=1 ;;
    service-unit | slice-unit) FENCE_UNIT_CHANGED=1 ;;
  esac
}

# Install root-owned /opt/avalon-agent from root-owned $AGENT_SRC (regular files only, zero symlinks).
install_opt_runner() {
  local root_node root_npm file mode changed=0 need_modules=0 src_file dst_file stage_dir rel
  if [ ! -f "$AGENT_SRC/runner.ts" ]; then
    return 0
  fi
  if [ "$DRY_RUN" -eq 1 ]; then
    run install -d -m 0755 -o root -g root "$AGENT_OPT_DIR"
    printf '+ install root-owned agent runner files, Node, and pinned sandbox-runtime into %s\n' "$AGENT_OPT_DIR"
    return 0
  fi

  root_node="$(find_root_node || true)"
  if [ -z "$root_node" ]; then
    FENCE_SKIPPED_REASON="no root-owned Node >= 22.18.0 found (install system nodejs >= 22.18.0 or pass --node <root-owned-path>)."
    return 0
  fi

  ensure_owned_dir 0755 root root "$AGENT_OPT_DIR"

  [ ! -L "$AGENT_OPT_DIR/node" ] || refuse "$AGENT_OPT_DIR/node is a symlink."
  [ ! -L "$AGENT_OPT_DIR/bwrap" ] || refuse "$AGENT_OPT_DIR/bwrap is a symlink."
  if [ ! -f "$AGENT_OPT_DIR/node" ] || ! cmp -s "$root_node" "$AGENT_OPT_DIR/node" ||
    [ "$(stat -c '%U:%G:%a' "$AGENT_OPT_DIR/node")" != "root:root:755" ]; then
    changed=1
  fi

  for file in "${RUNNER_FILES[@]}"; do
    src_file="$AGENT_SRC/$file"
    dst_file="$AGENT_OPT_DIR/$file"
    [ -f "$src_file" ] || refuse "$src_file is missing."
    [ ! -L "$src_file" ] || refuse "$src_file is a symlink."
    [ ! -L "$dst_file" ] || refuse "$dst_file is a symlink."
    case "$file" in
      *.sh) mode=0755 ;;
      *) mode=0644 ;;
    esac
    if [ ! -f "$dst_file" ] || ! cmp -s "$src_file" "$dst_file" ||
      [ "$(stat -c '%U:%G:%a' "$dst_file")" != "root:root:${mode#0}" ]; then
      changed=1
      case "$file" in package.json | package-lock.json) need_modules=1 ;; esac
    fi
  done

  if [ ! -f "$AGENT_OPT_DIR/node_modules/@anthropic-ai/sandbox-runtime/package.json" ]; then
    need_modules=1
  elif [ -n "$(find "$AGENT_OPT_DIR/node_modules" -type l -print -quit 2>/dev/null)" ]; then
    need_modules=1
  fi

  if [ "$changed" -eq 0 ] && [ "$need_modules" -eq 0 ]; then return 0; fi

  # Keep the code, interpreter, manifests and dependencies one generation, even on a failed upgrade.
  stage_dir="$(mktemp -d "$AGENT_OPT_DIR.stage-XXXXXX")"
  trap "rm -rf -- '$stage_dir'" EXIT
  install -m 0755 -o root -g root "$root_node" "$stage_dir/node"
  for file in "${RUNNER_FILES[@]}"; do
    case "$file" in *.sh) mode=0755 ;; *) mode=0644 ;; esac
    install -m "$mode" -o root -g root "$AGENT_SRC/$file" "$stage_dir/$file"
  done
  if [ -f "$AGENT_OPT_DIR/bwrap" ]; then cp -p "$AGENT_OPT_DIR/bwrap" "$stage_dir/"; fi

  if [ "$need_modules" -eq 0 ]; then
    cp -al "$AGENT_OPT_DIR/node_modules" "$stage_dir/"
  else
    if [ ! -f "$AGENT_OPT_DIR/package-lock.json" ] && [ -f "$AGENT_SRC/node_modules/@anthropic-ai/sandbox-runtime/package.json" ]; then
      # Copy pre-installed root-owned node_modules as regular files/dirs only (skipping .bin symlinks).
      local bad_owner
      bad_owner="$(find "$AGENT_SRC/node_modules" -mindepth 1 \( -not -user 0 -o -perm /022 \) -not -type l -print -quit 2>/dev/null || true)"
      if [ -n "$bad_owner" ]; then
        rm -rf "$stage_dir"
        refuse "$bad_owner inside $AGENT_SRC/node_modules isn't root-owned and non-writable."
      fi
      mkdir -p "$stage_dir/node_modules"
      while IFS= read -r -d '' rel; do
        mkdir -p "$stage_dir/node_modules/$rel"
      done < <(cd "$AGENT_SRC/node_modules" && find . -mindepth 1 -type d -not -path './.bin' -not -path './.bin/*' -print0)
      while IFS= read -r -d '' rel; do
        local fmode=0644
        if [ -x "$AGENT_SRC/node_modules/$rel" ]; then fmode=0755; fi
        install -m "$fmode" -o root -g root "$AGENT_SRC/node_modules/$rel" "$stage_dir/node_modules/$rel"
      done < <(cd "$AGENT_SRC/node_modules" && find . -mindepth 1 -type f -not -path './.bin/*' -print0)
    else
      root_npm="$(find_root_npm "$root_node" || true)"
      if [ -z "$root_npm" ]; then
        rm -rf "$stage_dir"
        trap - EXIT
        FENCE_SKIPPED_REASON="no root-owned npm found to install pinned @anthropic-ai/sandbox-runtime into $AGENT_OPT_DIR."
        return 0
      fi
      say "Installing the pinned sandbox-runtime into $AGENT_OPT_DIR with npm ci ($root_npm)."
      if ! (cd "$stage_dir" && env PATH="$(dirname "$root_node"):/usr/bin:/bin" "$root_npm" ci --ignore-scripts --omit=dev --no-audit --no-fund --no-bin-links </dev/null); then
        rm -rf "$stage_dir"
        trap - EXIT
        FENCE_SKIPPED_REASON="npm ci failed while installing pinned @anthropic-ai/sandbox-runtime into $AGENT_OPT_DIR."
        return 0
      fi
    fi
    if [ -n "$(find "$stage_dir/node_modules" -type l -print -quit 2>/dev/null)" ]; then
      rm -rf "$stage_dir"
      refuse "unexpected symlink found in staged $AGENT_OPT_DIR/node_modules."
    fi
    chown -R root:root "$stage_dir/node_modules"
    chmod -R a+rX,go-w "$stage_dir/node_modules"
  fi
  [ -f "$stage_dir/node_modules/@anthropic-ai/sandbox-runtime/package.json" ] ||
    refuse "the staged runner is missing @anthropic-ai/sandbox-runtime."
  chmod 0755 "$stage_dir"
  # Ubuntu 24.04's mv has no --exchange. renameat2 swaps both nonempty directories in one syscall.
  /usr/bin/python3 -I - "$stage_dir" "$AGENT_OPT_DIR" <<'PY'
import ctypes, os, sys
libc = ctypes.CDLL(None, use_errno=True)
AT_FDCWD, RENAME_EXCHANGE = -100, 2
if libc.renameat2(AT_FDCWD, os.fsencode(sys.argv[1]), AT_FDCWD, os.fsencode(sys.argv[2]), RENAME_EXCHANGE):
    error = ctypes.get_errno()
    raise OSError(error, os.strerror(error))
PY
  rm -rf "$stage_dir"
  trap - EXIT
}

if [ -n "$FENCE_SKIPPED_REASON" ]; then
  say "Skipping agent fence setup: $FENCE_SKIPPED_REASON"
else
  NOLOGIN=/usr/sbin/nologin
  if [ ! -x "$NOLOGIN" ] && [ -x /sbin/nologin ]; then NOLOGIN=/sbin/nologin; fi
  if agent_exists; then
    say "Agent user $AGENT_USER exists."
  else
    run useradd --system --user-group --no-create-home --home-dir "$AGENT_HOME" --shell "$NOLOGIN" "$AGENT_USER"
  fi
  if [ "$DRY_RUN" -eq 0 ] && [ "$(id -u "$AGENT_USER")" -eq "$AVALON_UID" ]; then
    refuse "$AGENT_USER shares uid $AVALON_UID with $AVALON_USER."
  fi

  ensure_owned_dir 0755 root root "$AGENT_HOME"
  ensure_owned_dir 0700 "$AGENT_USER" "$AGENT_USER" "$AGENT_HOME/work"
  ensure_owned_dir 2750 "$AVALON_USER" "$AGENT_USER" "$AGENT_HOME/in"
  ensure_owned_dir 2750 "$AVALON_USER" "$AGENT_USER" "$AGENT_HOME/tools"
  if [ "$AGENT_DIRS_CHANGED" -eq 0 ]; then
    say "Agent folders at $AGENT_HOME are current."
  fi
  if [ ! -d "$AGENT_CONFIG_DIR" ] || [ "$(uname -s)" != Linux ] || [ "$(stat -c '%U:%G:%a' "$AGENT_CONFIG_DIR")" != "root:root:755" ]; then
    run install -d -m 0755 -o root -g root "$AGENT_CONFIG_DIR"
  fi

  install_opt_runner

  # AppArmor user-namespace restriction handling: never relax /usr/bin/bwrap host-wide for all users.
  # When restriction is on and no distro profile allows bwrap, scope a profile ONLY to a private
  # 0750 root:$AGENT_USER copy at /opt/avalon-agent/bwrap (unexecutable by avalon or any other user),
  # or skip the fence install cleanly if AppArmor cannot load it.
  APPARMOR_RESTRICT=0
  if [ -z "$FENCE_SKIPPED_REASON" ] && [ "$(uname -s)" = Linux ] &&
    [ -r /proc/sys/kernel/apparmor_restrict_unprivileged_userns ] &&
    [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || echo 0)" = 1 ]; then
    APPARMOR_RESTRICT=1
  fi

  if [ -z "$FENCE_SKIPPED_REASON" ] && [ "$APPARMOR_RESTRICT" -eq 1 ]; then
    has_stock_bwrap=0
    has_other_bwrap=0
    [ -f /etc/apparmor.d/bwrap-userns-restrict ] && has_stock_bwrap=1
    if [ -d /etc/apparmor.d ]; then
      for pf in /etc/apparmor.d/*; do
        [ -f "$pf" ] || continue
        case "$(basename "$pf")" in
          bwrap-userns-restrict | avalon-agent-bwrap | *.dpkg-* | *.ucf-*) continue ;;
        esac
        if grep -q '/usr/bin/bwrap' "$pf" 2>/dev/null; then
          has_other_bwrap=1
          break
        fi
      done
    fi
    if [ "$has_stock_bwrap" -eq 1 ] && [ "$has_other_bwrap" -eq 0 ]; then
      APPARMOR_DESC="Ubuntu's bubblewrap lock in force"
    elif [ "$has_stock_bwrap" -eq 1 ] && [ "$has_other_bwrap" -eq 1 ]; then
      say "Note: two AppArmor profiles claim /usr/bin/bwrap; whichever loads last is in force."
      APPARMOR_DESC="two bubblewrap profiles present"
    elif [ "$has_stock_bwrap" -eq 0 ] && [ "$has_other_bwrap" -eq 1 ]; then
      APPARMOR_DESC="existing bubblewrap profile in force"
    else
      # Case 3: restriction on and no distro /usr/bin/bwrap profile. Scope ONLY to /opt/avalon-agent/bwrap
      # (0750 root:$AGENT_USER) so avalon and other local users keep Ubuntu's restriction on /usr/bin/bwrap.
      APPARMOR_PROFILE_PATH=/etc/apparmor.d/avalon-agent-bwrap
      APPARMOR_PROFILE_CONTENT="abi <abi/4.0>,
include <tunables/global>

profile avalon-agent-bwrap $AGENT_OPT_DIR/bwrap flags=(unconfined) {
  userns,

  include if exists <local/avalon-agent-bwrap>
}"
      if [ "$DRY_RUN" -eq 1 ]; then
        run install -m 0750 -o root -g "$AGENT_USER" /usr/bin/bwrap "$AGENT_OPT_DIR/bwrap"
        printf '+ write %s (scoped only to %s/bwrap, 0750 root:%s)\n' "$APPARMOR_PROFILE_PATH" "$AGENT_OPT_DIR" "$AGENT_USER"
        run apparmor_parser -r "$APPARMOR_PROFILE_PATH"
        FENCE_BWRAP_BIN="$AGENT_OPT_DIR/bwrap"
        APPARMOR_DESC="profile scoped to $AGENT_OPT_DIR/bwrap"
      elif ! command -v apparmor_parser >/dev/null 2>&1 || ! is_safe_root_binary /usr/bin/bwrap; then
        FENCE_SKIPPED_REASON="AppArmor restricts unprivileged user namespaces and apparmor_parser is unavailable."
      else
        [ ! -L "$APPARMOR_PROFILE_PATH" ] || refuse "$APPARMOR_PROFILE_PATH is a symlink."
        [ ! -L "$AGENT_OPT_DIR/bwrap" ] || refuse "$AGENT_OPT_DIR/bwrap is a symlink."
        ensure_owned_dir 0755 root root "$AGENT_OPT_DIR"
        if [ ! -f "$AGENT_OPT_DIR/bwrap" ] || ! cmp -s /usr/bin/bwrap "$AGENT_OPT_DIR/bwrap" ||
          [ "$(stat -c '%U:%G:%a' "$AGENT_OPT_DIR/bwrap")" != "root:$AGENT_USER:750" ]; then
          run install -m 0750 -o root -g "$AGENT_USER" /usr/bin/bwrap "$AGENT_OPT_DIR/bwrap"
        fi
        tmp_aa="$(mktemp)"
        printf '%s\n' "$APPARMOR_PROFILE_CONTENT" >"$tmp_aa"
        if [ ! -f "$APPARMOR_PROFILE_PATH" ] || ! cmp -s "$tmp_aa" "$APPARMOR_PROFILE_PATH" ||
          [ "$(stat -c '%U:%G:%a' "$APPARMOR_PROFILE_PATH")" != "root:root:644" ]; then
          printf '+ write %s (scoped only to %s/bwrap)\n' "$APPARMOR_PROFILE_PATH" "$AGENT_OPT_DIR"
          install -m 0644 -o root -g root "$tmp_aa" "$APPARMOR_PROFILE_PATH"
          aa_reload=1
        fi
        rm -f "$tmp_aa"
        # A second run changes nothing: reload only a profile that was just written or is not loaded.
        if [ "${aa_reload:-0}" -eq 0 ] &&
          grep -q '^avalon-agent-bwrap ' /sys/kernel/security/apparmor/profiles 2>/dev/null; then
          FENCE_BWRAP_BIN="$AGENT_OPT_DIR/bwrap"
          APPARMOR_DESC="profile scoped to $AGENT_OPT_DIR/bwrap"
        elif run apparmor_parser -r "$APPARMOR_PROFILE_PATH"; then
          FENCE_BWRAP_BIN="$AGENT_OPT_DIR/bwrap"
          APPARMOR_DESC="profile scoped to $AGENT_OPT_DIR/bwrap"
        else
          rm -f "$APPARMOR_PROFILE_PATH" "$AGENT_OPT_DIR/bwrap"
          FENCE_SKIPPED_REASON="could not load AppArmor profile $APPARMOR_PROFILE_PATH for $AGENT_OPT_DIR/bwrap."
        fi
      fi
    fi

    # Verify the selected bwrap binary can actually start a user namespace as $AGENT_USER
    # under the same NoNewPrivileges=yes + AppArmorProfile=-avalon-agent-bwrap context used by
    # avalon-agent@.service; if AppArmor still blocks it, skip the fence cleanly.
    if [ "$DRY_RUN" -eq 0 ] && [ -z "$FENCE_SKIPPED_REASON" ]; then
      if ! run_bwrap_unit_probe "$FENCE_BWRAP_BIN" /bin/true >/dev/null 2>&1; then
        FENCE_SKIPPED_REASON="AppArmor ($APPARMOR_DESC) blocked $FENCE_BWRAP_BIN from creating a user namespace as $AGENT_USER under NoNewPrivileges=yes."
      fi
    fi
  elif [ "$DRY_RUN" -eq 0 ] && [ -z "$FENCE_SKIPPED_REASON" ] && [ -e "$AGENT_OPT_DIR/bwrap" ]; then
    # Remove stale private bwrap copy if AppArmor restriction is off or a distro profile is now active.
    run rm -f "$AGENT_OPT_DIR/bwrap"
  fi

  if [ -n "$FENCE_SKIPPED_REASON" ]; then
    say "Skipping agent fence setup: $FENCE_SKIPPED_REASON"
  else
    install_fence_file "$SCRIPT_DIR/avalon-agent.slice" "$SYSTEM_UNIT_DIR/avalon-agent.slice" slice-unit
    install_fence_file "$SCRIPT_DIR/avalon-agent.socket" "$SYSTEM_UNIT_DIR/avalon-agent.socket" socket-unit
    install_fence_file "$SCRIPT_DIR/avalon-agent@.service" "$SYSTEM_UNIT_DIR/avalon-agent@.service" service-unit

    if [ "$DRY_RUN" -eq 1 ]; then
      if [ "$FENCE_UNIT_CHANGED" -eq 1 ]; then
        run systemctl daemon-reload
      fi
      if [ "$FENCE_UNIT_CHANGED" -eq 1 ] || [ "$SOCKET_CHANGED" -eq 1 ] ||
        ! { [ "$(uname -s)" = Linux ] && systemctl is-active --quiet avalon-agent.socket 2>/dev/null; }; then
        run systemctl enable --now avalon-agent.socket
      fi
    else
      if [ "$FENCE_UNIT_CHANGED" -eq 1 ]; then
        run systemctl daemon-reload
      fi
      if ! systemctl is-enabled --quiet avalon-agent.socket 2>/dev/null || ! systemctl is-active --quiet avalon-agent.socket 2>/dev/null; then
        run systemctl enable --now avalon-agent.socket
      elif [ "$SOCKET_CHANGED" -eq 1 ]; then
        say "avalon-agent.socket unit changed; restarting it (any active fenced runs will stop)."
        run systemctl restart avalon-agent.socket
      else
        say "avalon-agent.socket is current and active."
      fi
    fi
    # Last: the server takes the version file to mean the units it names are installed and loaded.
    install_fence_file "$SCRIPT_DIR/fence-version" "$AGENT_CONFIG_DIR/version" version
  fi
fi

if [ "$AGENT_ONLY" -eq 1 ]; then exit 0; fi

as_avalon() {
  if [ "$DRY_RUN" -eq 0 ] && command -v setsid >/dev/null 2>&1; then
    setsid -w sudo -u "$AVALON_USER" -H env \
      XDG_RUNTIME_DIR="/run/user/$AVALON_UID" \
      DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$AVALON_UID/bus" \
      PATH="$AVALON_HOME/.local/bin:$AVALON_HOME/.local/share/mise/shims:/usr/local/bin:/usr/bin:/bin" \
      "$@" </dev/null
  else
    sudo -u "$AVALON_USER" -H env \
      XDG_RUNTIME_DIR="/run/user/$AVALON_UID" \
      DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$AVALON_UID/bus" \
      PATH="$AVALON_HOME/.local/bin:$AVALON_HOME/.local/share/mise/shims:/usr/local/bin:/usr/bin:/bin" \
      "$@" </dev/null
  fi
}
# All creates, checks, and writes inside $AVALON_HOME run as $AVALON_USER so root never follows a symlink avalon controls.
ensure_dir() {
  if [ "$DRY_RUN" -eq 0 ]; then
    if run_as_user "$AVALON_USER" test -d "$2" 2>/dev/null; then return; fi
  elif [ -d "$2" ]; then
    return
  fi
  run run_as_user "$AVALON_USER" install -d -m "$1" "$2"
}
avalon_file_matches() {
  local src="$1" dst="$2"
  if [ "$DRY_RUN" -eq 0 ]; then
    run_as_user "$AVALON_USER" test -f "$dst" 2>/dev/null &&
      run_as_user "$AVALON_USER" cat "$dst" 2>/dev/null | cmp -s "$src" -
  else
    [ -f "$dst" ] && cmp -s "$src" "$dst"
  fi
}
install_as_avalon() {
  local mode="$1" src="$2" dst="$3"
  printf '+ install (as %s) -m %s %s %s\n' "$AVALON_USER" "$mode" "$src" "$dst"
  if [ "$DRY_RUN" -eq 0 ]; then
    if command -v setsid >/dev/null 2>&1; then
      setsid -w runuser -u "$AVALON_USER" -- sh -c 'tmp="$(mktemp "$2.XXXXXX")" && cat >"$tmp" && chmod "$1" "$tmp" && mv -f "$tmp" "$2"' sh "$mode" "$dst" <"$src"
    else
      runuser -u "$AVALON_USER" -- sh -c 'tmp="$(mktemp "$2.XXXXXX")" && cat >"$tmp" && chmod "$1" "$tmp" && mv -f "$tmp" "$2"' sh "$mode" "$dst" <"$src"
    fi
  fi
}

# 2. Start avalon's user manager at boot, with nobody logged in.
run loginctl enable-linger "$AVALON_USER"
run systemctl start "user@$AVALON_UID.service"

# 3. Never sleep.
run systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target

# 4. Units and their environment.
NODE_VERSION=26
checkout_pkg="$(read_as_avalon "$CHECKOUT/package.json")"
if [ -n "$checkout_pkg" ]; then
  engines="$(printf '%s\n' "$checkout_pkg" | sed -n '/"engines"/,/}/s/.*"node": *"\([^"]*\)".*/\1/p' | head -n1)"
  NODE_VERSION="${engines:-$NODE_VERSION}"
fi
# update.sh rewrites this from the build it installs.
current_pkg="$(read_as_avalon "$CURRENT/package.json")"
if [ -n "$current_pkg" ]; then
  engines="$(printf '%s\n' "$current_pkg" | sed -n '/"engines"/,/}/s/.*"node": *"\([^"]*\)".*/\1/p' | head -n1)"
  NODE_VERSION="${engines:-$NODE_VERSION}"
fi
UNIT_DIR="$AVALON_HOME/.config/systemd/user"
CONFIG_DIR="$AVALON_HOME/.config/avalon"
ensure_dir 0700 "$AVALON_HOME/.config"
ensure_dir 0755 "$AVALON_HOME/.config/systemd"
ensure_dir 0755 "$UNIT_DIR"
ensure_dir 0700 "$CONFIG_DIR"

# `avalon <command>` in an avalon shell (README, "An avalon shell").
ensure_dir 0755 "$AVALON_HOME/.local"
ensure_dir 0755 "$AVALON_HOME/.local/bin"
if avalon_file_matches "$SCRIPT_DIR/avalon" "$AVALON_HOME/.local/bin/avalon"; then
  say "avalon command is current."
else
  install_as_avalon 0755 "$SCRIPT_DIR/avalon" "$AVALON_HOME/.local/bin/avalon"
fi

UNIT_CHANGED=0
for unit in avalon-server.service avalon-backup.service avalon-backup.timer avalon-temp-clean.service avalon-temp-clean.timer avalon-litestream.service; do
  if avalon_file_matches "$SCRIPT_DIR/$unit" "$UNIT_DIR/$unit"; then
    say "$unit is current."
  else
    install_as_avalon 0644 "$SCRIPT_DIR/$unit" "$UNIT_DIR/$unit"
    if [ "$unit" = avalon-server.service ]; then UNIT_CHANGED=1; fi
  fi
done

# Avalon's temporary files go on the main disk, not a small /tmp: service.env's TMPDIR when it names
# one (this file is read after it, so the same value keeps the host's choice), else ~/.cache/avalon-tmp.
AVALON_TMP="$(printf '%s\n' "$SERVICE_ENV_CONTENT" | sed -n 's/^ *\(export \)\{0,1\}TMPDIR=["'\'']\{0,1\}\(\/[^"'\'']*\).*/\2/p' | tail -n1)"
AVALON_TMP="${AVALON_TMP:-$AVALON_HOME/.cache/avalon-tmp}"
# As avalon, so a path avalon wrote into service.env never has root resolve or create anything.
if [ "$DRY_RUN" -eq 0 ]; then
  if ! run_as_user "$AVALON_USER" test -d "$AVALON_TMP" 2>/dev/null; then
    run as_avalon mkdir -p -m 0700 "$AVALON_TMP"
  fi
elif [ ! -d "$AVALON_TMP" ]; then
  run as_avalon mkdir -p -m 0700 "$AVALON_TMP"
fi

# Keep in step with update.sh, which writes the same file.
ENV_FILE="$CONFIG_DIR/avalon-server.env"
# update.sh records the build's commit; setup has no build of its own, so it keeps that line.
EXISTING_ENV="$(read_as_avalon "$ENV_FILE")"
BUILD_COMMIT="$(printf '%s\n' "$EXISTING_ENV" | sed -n 's/^AVALON_BUILD_COMMIT=//p' | tail -n1)"
ENV_CONTENT="AVALON_ENABLED=true
PATH=$AVALON_HOME/.local/bin:$AVALON_HOME/.local/share/mise/shims:/usr/local/bin:/usr/bin:/bin
AVALON_REPO=$CHECKOUT
AVALON_CHECKOUT=$CURRENT
AVALON_NODE_VERSION=$NODE_VERSION
TMPDIR=$AVALON_TMP${BUILD_COMMIT:+
AVALON_BUILD_COMMIT=$BUILD_COMMIT}"
if [ -n "$EXISTING_ENV" ] && [ "$EXISTING_ENV" = "$ENV_CONTENT" ]; then
  say "$ENV_FILE is current."
else
  printf '+ write %s:\n%s\n' "$ENV_FILE" "$ENV_CONTENT" | sed '2,$s/^/    /'
  if [ "$DRY_RUN" -eq 0 ]; then
    if command -v setsid >/dev/null 2>&1; then
      printf '%s\n' "$ENV_CONTENT" |
        setsid -w runuser -u "$AVALON_USER" -- sh -c 'tmp="$(mktemp "$1.XXXXXX")" && cat >"$tmp" && chmod 0600 "$tmp" && mv -f "$tmp" "$1"' sh "$ENV_FILE"
    else
      printf '%s\n' "$ENV_CONTENT" |
        runuser -u "$AVALON_USER" -- sh -c 'tmp="$(mktemp "$1.XXXXXX")" && cat >"$tmp" && chmod 0600 "$tmp" && mv -f "$tmp" "$1"' sh "$ENV_FILE"
    fi
  fi
  UNIT_CHANGED=1
fi

# The rollback-compatible file loads as AVALON_HOST_POLICY on current servers. Root-owned so
# avalon can't loosen it; the server warns at startup when it isn't installed.
POLICY_FILE=/etc/t3code/policy.json
POLICY_SOURCE="$SCRIPT_DIR/policy.json"
if [ "$DRY_RUN" -eq 0 ] && [ -f "$POLICY_FILE" ] && ! cmp -s "$POLICY_SOURCE" "$POLICY_FILE"; then
  policy_node="$(find_root_node)" || refuse "Need a root-owned Node to preserve the installed policy."
  template="$POLICY_SOURCE"
  POLICY_SOURCE="$(mktemp /etc/t3code/.policy.XXXXXX)"
  trap 'rm -f "$POLICY_SOURCE"' EXIT
  "$policy_node" - "$template" "$POLICY_FILE" >"$POLICY_SOURCE" <<'NODE'
const fs = require("node:fs");
const policy = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const installed = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));
const keysOnly = installed.limits?.apiKeyOnly;
if (keysOnly !== undefined) {
  if (typeof keysOnly !== "boolean") throw new Error("limits.apiKeyOnly must be a boolean.");
  policy.limits.apiKeyOnly = keysOnly;
}
console.log(JSON.stringify(policy, null, 2));
NODE
fi
if [ -f "$POLICY_FILE" ] && cmp -s "$POLICY_SOURCE" "$POLICY_FILE"; then
  say "$POLICY_FILE is current."
else
  run install -d -m 0755 -o root -g root /etc/t3code
  run install -m 0644 -o root -g root "$POLICY_SOURCE" "$POLICY_FILE"
  UNIT_CHANGED=1
fi

run as_avalon systemctl --user daemon-reload
run as_avalon systemctl --user enable avalon-server.service
run as_avalon systemctl --user enable --now avalon-backup.timer
run as_avalon systemctl --user enable --now avalon-temp-clean.timer

LITESTREAM_CONFIG=/etc/avalon-litestream/litestream.yml
LITESTREAM_ENV=/etc/avalon-litestream/litestream.env
has_litestream_bin=0
if command -v litestream >/dev/null 2>&1; then
  has_litestream_bin=1
fi
if [ "$has_litestream_bin" -eq 1 ] && [ -f "$LITESTREAM_CONFIG" ] && [ -f "$LITESTREAM_ENV" ]; then
  run as_avalon systemctl --user enable avalon-litestream.service
  run as_avalon systemctl --user restart avalon-litestream.service
fi
if [ "$NO_START" -eq 1 ]; then exit 0; fi
has_current_build=0
if [ "$DRY_RUN" -eq 0 ]; then
  if run_as_user "$AVALON_USER" test -f "$CURRENT/apps/server/dist/bin.mjs" 2>/dev/null; then
    has_current_build=1
  fi
elif [ -f "$CURRENT/apps/server/dist/bin.mjs" ]; then
  has_current_build=1
fi
if [ "$has_current_build" -eq 1 ]; then
  # `start` is a no-op for a running server; changed settings wait for a planned restart.
  run as_avalon systemctl --user start avalon-server.service
else
  say "No build at $CURRENT yet: as $AVALON_USER, run $CHECKOUT/ops/avalon/host/update.sh <commit> (see README.md)."
fi

# 5. Checklist.
# install.sh runs the full checklist after avalon has installed the tools and built the server.
if [ "$PREPARE" = 1 ] && [ "$DRY_RUN" = 0 ]; then exit 0; fi
say ""
say "Avalon Flow host checklist ($AVALON_USER, $AVALON_HOME)"
FAILED=0
check() {
  local label="$1"
  shift
  if [ "$DRY_RUN" -eq 1 ] && ! { [ "$(id -u)" -eq 0 ] && user_exists; }; then
    printf '  ? %s (would check: %s)\n' "$label" "$*"
  elif "$@" >/dev/null 2>&1; then
    printf '  ✓ %s\n' "$label"
  else
    printf '  ✗ %s\n' "$label"
    FAILED=1
  fi
}
node_major="${NODE_VERSION%%.*}"
check "git" as_avalon git --version
check "gh" as_avalon gh --version
check "git-filter-repo" as_avalon git filter-repo --version
check "gitleaks" as_avalon gitleaks version
check "sqlite3 (backups)" as_avalon sqlite3 --version
check "libsecret-1-dev (desktop build)" as_avalon pkg-config --exists libsecret-1
check "C compiler (desktop build)" as_avalon sh -c 'command -v "${CC:-cc}"'
check "mise" as_avalon mise --version
check "Node $NODE_VERSION via mise" as_avalon sh -c "mise exec node@$NODE_VERSION -- node --version | grep -q '^v$node_major\\.'"
check "vp" as_avalon vp --version
check "Claude Code CLI" as_avalon claude --version
check "Codex CLI" as_avalon codex --version
check "clone at $CHECKOUT on branch main" as_avalon sh -c "[ \"\$(git -C '$CHECKOUT' branch --show-current)\" = main ]"
check "clone has .env (T3 Connect build config)" as_avalon test -f "$CHECKOUT/.env"
check "a build is current ($CURRENT)" as_avalon test -f "$CURRENT/apps/server/dist/bin.mjs"
check "avalon command on avalon's PATH" as_avalon sh -c 'command -v avalon'
check "linger on" sh -c "loginctl show-user '$AVALON_USER' -p Linger | grep -q 'Linger=yes'"
check "sleep targets masked" sh -c "[ \"\$(systemctl is-enabled sleep.target suspend.target hibernate.target hybrid-sleep.target | sort -u)\" = masked ]"
check "avalon-server enabled" as_avalon systemctl --user is-enabled avalon-server.service
check "avalon-server running" as_avalon systemctl --user is-active avalon-server.service
check "backup timer enabled" as_avalon systemctl --user is-enabled avalon-backup.timer
check "hourly temp clean enabled" as_avalon systemctl --user is-enabled avalon-temp-clean.timer
check "temp folder on the main disk ($AVALON_TMP)" as_avalon test -d "$AVALON_TMP"
check "backup destination set (~/.config/avalon/backup.env)" as_avalon test -f "$CONFIG_DIR/backup.env"
if [ "$has_litestream_bin" -eq 1 ] && [ -f "$LITESTREAM_CONFIG" ] && [ -f "$LITESTREAM_ENV" ]; then
  check "litestream binary installed" command -v litestream
  check "litestream config readable ($LITESTREAM_CONFIG)" as_avalon test -r "$LITESTREAM_CONFIG"
  check "litestream env readable ($LITESTREAM_ENV)" as_avalon test -r "$LITESTREAM_ENV"
  check "avalon-litestream enabled" as_avalon systemctl --user is-enabled avalon-litestream.service
  check "avalon-litestream running" as_avalon systemctl --user is-active avalon-litestream.service
else
  litestream_missing=()
  [ "$has_litestream_bin" -eq 1 ] || litestream_missing+=("litestream not installed")
  [ -f "$LITESTREAM_CONFIG" ] || litestream_missing+=("$LITESTREAM_CONFIG absent")
  [ -f "$LITESTREAM_ENV" ] || litestream_missing+=("$LITESTREAM_ENV absent")
  litestream_note=""
  for item in "${litestream_missing[@]}"; do
    litestream_note="${litestream_note:+${litestream_note}, }${item}"
  done
  printf '  – litestream WAL replication (optional): %s — see ops/avalon/host/README.md\n' "$litestream_note"
fi
check "T3 policy installed ($POLICY_FILE)" cmp -s "$POLICY_SOURCE" "$POLICY_FILE"

check_agent_user() {
  local uid shell groups home
  uid="$(id -u "$AGENT_USER" 2>/dev/null)" || return 1
  [ "$uid" -ne 0 ] && [ "$uid" -ne "$AVALON_UID" ] || return 1
  shell="$(getent passwd "$AGENT_USER" | cut -d: -f7)"
  case "$shell" in
    /usr/sbin/nologin | /sbin/nologin | /bin/false) ;;
    *) return 1 ;;
  esac
  home="$(getent passwd "$AGENT_USER" | cut -d: -f6)"
  [ "$home" = "$AGENT_HOME" ] || return 1
  groups="$(id -nG "$AGENT_USER")"
  [ "$groups" = "$AGENT_USER" ] || return 1
}

check_agent_folders() {
  local tmp_ver
  tmp_ver="$(mktemp)"
  render_fence_template "$SCRIPT_DIR/fence-version" >"$tmp_ver"
  if [ "$(stat -c '%U:%G:%a' "$AGENT_HOME" 2>/dev/null)" = "root:root:755" ] &&
    [ "$(stat -c '%U:%G:%a' "$AGENT_HOME/work" 2>/dev/null)" = "$AGENT_USER:$AGENT_USER:700" ] &&
    [ "$(stat -c '%U:%G:%a' "$AGENT_HOME/in" 2>/dev/null)" = "$AVALON_USER:$AGENT_USER:2750" ] &&
    [ "$(stat -c '%U:%G:%a' "$AGENT_HOME/tools" 2>/dev/null)" = "$AVALON_USER:$AGENT_USER:2750" ] &&
    cmp -s "$tmp_ver" "$AGENT_CONFIG_DIR/version"; then
    rm -f "$tmp_ver"
    return 0
  fi
  rm -f "$tmp_ver"
  return 1
}

check_agent_socket() {
  systemctl is-active --quiet avalon-agent.socket &&
    [ -S /run/avalon-agent/runner.sock ] &&
    [ "$(stat -c '%U:%a' /run/avalon-agent/runner.sock 2>/dev/null)" = "$AVALON_USER:600" ]
}

check_sandbox_tools() {
  command -v bwrap >/dev/null 2>&1 &&
    command -v socat >/dev/null 2>&1 &&
    command -v rg >/dev/null 2>&1 &&
    [ -z "$(bwrap_problem)" ]
}

# The server runs client.ts and the unit runs runner.ts with /opt/avalon-agent/node, each as its own
# user; root starting it proves nothing (a copied launcher, a library or folder only root can read).
check_runner_node_as_users() {
  run_as_user "$AVALON_USER" "$AGENT_OPT_DIR/node" -e 'require("node:fs").readFileSync(process.argv[1])' \
    "$AGENT_OPT_DIR/client.ts" &&
    run_as_user "$AGENT_USER" "$AGENT_OPT_DIR/node" -e 'for (const f of process.argv.slice(1)) require("node:fs").readFileSync(f)' \
      "$AGENT_OPT_DIR/runner.ts" "$AGENT_OPT_DIR/node_modules/@anthropic-ai/sandbox-runtime/package.json"
}

check_sandbox_can_start() {
  [ -x "$FENCE_BWRAP_BIN" ] || return 1
  run_bwrap_unit_probe "$FENCE_BWRAP_BIN" /bin/sh -c '! unshare -r true 2>/dev/null'
}

print_selftest_diagnostics() {
  local rc="$1" out="$2" unit_log aa_log
  printf '    self-test exit code: %s\n' "$rc"
  if [ -n "$out" ]; then
    printf '    self-test output:\n'
    printf '%s\n' "$out" | sed 's/^/      /'
  else
    printf '    self-test output: (none)\n'
  fi
  if command -v journalctl >/dev/null 2>&1; then
    unit_log="$(journalctl -u 'avalon-agent@*' --since '-2 min' --no-pager 2>/dev/null | tail -n 40 || true)"
    if [ -n "$unit_log" ]; then
      printf '    avalon-agent@* journal (last 40 lines):\n'
      printf '%s\n' "$unit_log" | sed 's/^/      /'
    fi
    aa_log="$(journalctl -k --since '-2 min' --no-pager 2>/dev/null | grep -i -E 'apparmor|audit' | tail -n 20 || true)"
  fi
  if [ -z "${aa_log:-}" ] && command -v dmesg >/dev/null 2>&1; then
    aa_log="$(dmesg 2>/dev/null | grep -i -E 'apparmor|audit' | tail -n 20 || true)"
  fi
  if [ -n "${aa_log:-}" ]; then
    printf '    kernel apparmor/audit log (last 20 lines):\n'
    printf '%s\n' "$aa_log" | sed 's/^/      /'
  fi
}

BWRAP_LABEL="bubblewrap"
if [ "$(uname -s)" = Linux ] && command -v bwrap >/dev/null 2>&1; then
  bwrap_ver="$(bwrap_pkg_version)"
  bwrap_ver="${bwrap_ver:-$(bwrap_upstream_version)}"
  if [ -n "$bwrap_ver" ]; then
    if [ -z "$(bwrap_problem)" ]; then
      BWRAP_LABEL="bubblewrap $bwrap_ver, fixed version"
    else
      BWRAP_LABEL="bubblewrap $bwrap_ver"
    fi
  fi
fi

if [ -n "$FENCE_SKIPPED_REASON" ]; then
  printf '  – agent fence: skipped (%s)\n' "$FENCE_SKIPPED_REASON"
else
  check "agent user $AGENT_USER exists, no login, no extra groups" check_agent_user
  check "agent folders owned correctly ($AGENT_HOME)" check_agent_folders
  check "agent runner socket listening (/run/avalon-agent/runner.sock, $AVALON_USER only)" check_agent_socket
  check "sandbox tools installed ($BWRAP_LABEL; socat; ripgrep)" check_sandbox_tools
  NODE_LABEL="runner's Node starts as $AVALON_USER and as $AGENT_USER ($AGENT_OPT_DIR/node)"
  if [ "$DRY_RUN" -eq 0 ] && [ ! -x "$AGENT_OPT_DIR/node" ]; then
    printf '  – %s: runs once %s is installed\n' "$NODE_LABEL" "$AGENT_OPT_DIR"
  else
    check "$NODE_LABEL" check_runner_node_as_users
  fi
  check "sandbox can start here (AppArmor: $APPARMOR_DESC; nested sandboxes refused)" check_sandbox_can_start

  SELFTEST_LABEL="fence self-test: an agent run can't read ~$AVALON_USER/.t3 or another job's folder, can't reach this computer's services, reaches Avalon's MCP port and the internet, can't start a sandbox of its own"
  if [ "$DRY_RUN" -eq 1 ]; then
    printf '  ? %s (would check: %s/client.ts --selftest)\n' "$SELFTEST_LABEL" "$AGENT_OPT_DIR"
  elif [ ! -x "$AGENT_OPT_DIR/node" ] || [ ! -f "$AGENT_OPT_DIR/client.ts" ] || [ ! -f "$AGENT_OPT_DIR/runner.ts" ]; then
    printf '  – fence self-test: runs once %s is installed\n' "$AGENT_OPT_DIR"
  else
    selftest_out=""
    selftest_rc=0
    if selftest_out="$(run_as_user "$AVALON_USER" "$AGENT_OPT_DIR/node" "$AGENT_OPT_DIR/client.ts" --selftest --socket /run/avalon-agent/runner.sock --mcp-port "$AVALON_PORT" --canary "$AVALON_HOME/.t3/.avalon-fence-selftest" 2>&1)"; then
      printf '  ✓ %s\n' "$SELFTEST_LABEL"
    else
      selftest_rc=$?
      other_fails="$(printf '%s\n' "$selftest_out" | grep '^FAIL ' | grep -Ev '^FAIL (online|internet)\b' || true)"
      has_online_fail="$(printf '%s\n' "$selftest_out" | grep -E '^FAIL (online|internet)\b' || true)"
      has_pass="$(printf '%s\n' "$selftest_out" | grep '^PASS ' || true)"
      if [ -z "$other_fails" ] && [ -n "$has_online_fail" ] && [ -n "$has_pass" ]; then
        # Online reachability is non-fatal on an offline host once every local isolation check passes.
        printf '  ✓ fence self-test: local walls passed (offline: couldn'\''t reach the internet through the fence; is this computer online?)\n'
      else
        printf '  ✗ %s (exit %s)\n' "$SELFTEST_LABEL" "$selftest_rc"
        print_selftest_diagnostics "$selftest_rc" "$selftest_out"
        FAILED=1
      fi
    fi
  fi
fi

if [ "$UNIT_CHANGED" -eq 1 ] && [ "$DRY_RUN" -eq 0 ] && as_avalon systemctl --user is-active --quiet avalon-server.service; then
  say ""
  say "Settings changed. Apply them at a quiet moment: sudo -u $AVALON_USER XDG_RUNTIME_DIR=/run/user/$AVALON_UID systemctl --user restart avalon-server"
fi
if [ "$DRY_RUN" -eq 1 ]; then
  say ""
  say "Dry run: nothing was changed."
  exit 0
fi
exit "$FAILED"
