#!/usr/bin/env bash
# Prepares a Linux machine to be the Kin host. Run as root (sudo) from the root-owned clone
# /root/kin-ops only (README, "Install"): root runs what it installs from here.
# Idempotent: re-running changes nothing that is already in place and never restarts a
# running server. Creates both the `kin` service user and the powerless `kin-agent` user
# with its folders, socket-activated runner units and per-user loopback firewall.
# Only the `kin` user's home and `/var/lib/kin-agent` are touched, never the invoking user's ~/.t3.
#
#   sudo /root/kin-ops/ops/kin/host/setup.sh [--dry-run] [--user kin] [--agent-user kin-agent] [--checkout /home/kin/t3code]
#
# --checkout is kin's source clone. Builds live in ~kin/kin-builds; update.sh makes them.
set -euo pipefail

KIN_USER=kin
AGENT_USER=kin-agent
AGENT_HOME=/var/lib/kin-agent
AGENT_CONFIG_DIR=/etc/kin-agent
SYSTEM_UNIT_DIR=/etc/systemd/system
CHECKOUT=""
DRY_RUN=0
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ORIG_ARGS=("$@")

usage() {
  sed -n '2,10p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --user) KIN_USER="${2:?--user needs a name}"; shift ;;
    --agent-user) AGENT_USER="${2:?--agent-user needs a name}"; shift ;;
    --checkout) CHECKOUT="${2:?--checkout needs a path}"; shift ;;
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

# Root runs this script and installs units from its directory, so nobody else may be able to
# change them: every file here and every directory above must be root-owned and not writable by
# others. kin owns ~kin/t3code, so a run from there would hand root to kin.
refuse_unsafe_source() {
  local path="$SCRIPT_DIR" file
  while :; do
    [ "$(stat -c %u "$path")" = 0 ] || refuse "$path isn't owned by root. Run this from /root/kin-ops (README, \"Install\")."
    [ $((8#$(stat -c %a "$path") & 8#022)) -eq 0 ] || [ "$(stat -c %a "$path")" = 1777 ] ||
      refuse "$path is writable by others. Run this from /root/kin-ops."
    [ "$path" = / ] && break
    path="$(dirname "$path")"
  done
  for file in "$SCRIPT_DIR"/*; do
    [ "$(stat -c %u "$file")" = 0 ] || refuse "$file isn't owned by root."
    [ $((8#$(stat -c %a "$file") & 8#022)) -eq 0 ] || refuse "$file is writable by others."
  done
}

if [ "$DRY_RUN" -eq 0 ]; then
  [ "$(uname -s)" = Linux ] || { echo "setup.sh needs Linux with systemd." >&2; exit 1; }
  [ "$(id -u)" -eq 0 ] || { echo "Run setup.sh as root: sudo $0 ${ORIG_ARGS[*]}" >&2; exit 1; }
  command -v systemctl >/dev/null || { echo "systemctl not found." >&2; exit 1; }
  refuse_unsafe_source
elif [ "$(uname -s)" != Linux ]; then
  say "Dry run on $(uname -s): showing the Linux actions only."
fi

user_exists() { id -u "$KIN_USER" >/dev/null 2>&1; }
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
# Reads a file inside $KIN_HOME as $KIN_USER so root never follows a symlink kin planted.
read_as_kin() {
  if [ "$DRY_RUN" -eq 0 ] && user_exists; then
    runuser -u "$KIN_USER" -- cat "$1" 2>/dev/null || true
  elif [ -f "$1" ]; then
    cat "$1" 2>/dev/null || true
  fi
}

# Guards run before anything is created: a refused run leaves no account behind.
# This script manages dedicated, unprivileged kin and agent accounts only.
valid_username "$KIN_USER" || refuse "--user '$KIN_USER' is not a valid Linux username."
valid_username "$AGENT_USER" || refuse "--agent-user '$AGENT_USER' is not a valid Linux username."
KIN_HOME="/home/$KIN_USER"
if user_exists; then KIN_HOME="$(home_of "$KIN_USER")"; fi
case "$KIN_HOME" in
  *"|"*) refuse "$KIN_USER's home ($KIN_HOME) contains '|'." ;;
esac
CHECKOUT="${CHECKOUT:-$KIN_HOME/t3code}"
CURRENT="$KIN_HOME/kin-current"
[ "$KIN_USER" != root ] || refuse "$KIN_USER is root. Use a dedicated user."
[ "$AGENT_USER" != root ] || refuse "$AGENT_USER is root. Use a dedicated agent user."
[ "$AGENT_USER" != "$KIN_USER" ] || refuse "--agent-user ($AGENT_USER) must be different from --user ($KIN_USER)."
[ "$KIN_HOME" != "${HOME:-}" ] || refuse "$KIN_USER's home ($KIN_HOME) is this shell's \$HOME."
for invoker in "${SUDO_USER:-}" "$(id -un)"; do
  if [ -z "$invoker" ] || [ "$invoker" = root ]; then continue; fi
  [ "$KIN_HOME" != "$(home_of "$invoker")" ] || refuse "$KIN_USER's home ($KIN_HOME) is $invoker's home."
  [ "$AGENT_USER" != "$invoker" ] || refuse "$AGENT_USER is the invoking user."
done
login_uid="$(cat /proc/self/loginuid 2>/dev/null || true)"
if [ -n "$login_uid" ] && [ "$login_uid" != 4294967295 ] && command -v getent >/dev/null; then
  login_entry="$(getent passwd "$login_uid" || true)"
  login_name="$(printf '%s\n' "$login_entry" | cut -d: -f1)"
  login_home="$(printf '%s\n' "$login_entry" | cut -d: -f6)"
  [ "$KIN_HOME" != "$login_home" ] || refuse "$KIN_USER's home ($KIN_HOME) is the logged-in user's home."
  [ "$AGENT_USER" != "$login_name" ] || refuse "$AGENT_USER is the logged-in user."
fi
if user_exists; then
  existing_uid="$(id -u "$KIN_USER")"
  [ "$existing_uid" -ge 1000 ] || refuse "$KIN_USER has uid $existing_uid, a system account."
  refuse_denied_groups "$KIN_USER"
fi
if agent_exists; then
  existing_agent_uid="$(id -u "$AGENT_USER")"
  [ "$existing_agent_uid" -ne 0 ] || refuse "$AGENT_USER has uid 0."
  [ "$existing_agent_uid" -lt 1000 ] || refuse "$AGENT_USER has uid $existing_agent_uid (>= 1000, not a system account)."
  if user_exists && [ "$existing_agent_uid" -eq "$(id -u "$KIN_USER")" ]; then
    refuse "$AGENT_USER shares uid $existing_agent_uid with $KIN_USER."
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
  [ ! -L "$KIN_HOME" ] || refuse "$KIN_HOME is a symlink."
  [ ! -L "$AGENT_HOME" ] || refuse "$AGENT_HOME is a symlink."
  if [ -e "$AGENT_HOME" ]; then
    [ -d "$AGENT_HOME" ] || refuse "$AGENT_HOME exists and is not a directory."
    [ "$(stat -c '%u:%g' "$AGENT_HOME")" = "0:0" ] || refuse "$AGENT_HOME is not owned by root:root."
    [ $((8#$(stat -c %a "$AGENT_HOME") & 8#022)) -eq 0 ] || refuse "$AGENT_HOME is writable by group or others."
  fi
  for sub in work homes in; do
    [ ! -L "$AGENT_HOME/$sub" ] || refuse "$AGENT_HOME/$sub is a symlink."
    if [ -e "$AGENT_HOME/$sub" ] && [ ! -d "$AGENT_HOME/$sub" ]; then
      refuse "$AGENT_HOME/$sub exists and is not a directory."
    fi
  done
  [ ! -L "$AGENT_CONFIG_DIR" ] || refuse "$AGENT_CONFIG_DIR is a symlink."
  if [ -e "$AGENT_CONFIG_DIR" ]; then
    [ -d "$AGENT_CONFIG_DIR" ] && [ "$(stat -c '%u:%g' "$AGENT_CONFIG_DIR")" = "0:0" ] ||
      refuse "$AGENT_CONFIG_DIR is not a root-owned directory."
  fi
fi
case "$CHECKOUT" in
  "$KIN_HOME"/*) ;;
  *) refuse "--checkout $CHECKOUT is not under $KIN_HOME." ;;
esac
if [ -e "$CHECKOUT" ] && [ "$(uname -s)" = Linux ] && [ "$(stat -c %U "$CHECKOUT")" != "$KIN_USER" ]; then
  refuse "$CHECKOUT is not owned by $KIN_USER."
fi

# Read the server port from service.env (default 3773), matching update.sh.
# Validated before creating any user or folder so a bad port refuses cleanly.
SERVICE_ENV_CONTENT="$(read_as_kin "$KIN_HOME/.t3/service.env")"
KIN_PORT="$(printf '%s\n' "$SERVICE_ENV_CONTENT" | sed -n 's/^ *\(export \)\{0,1\}T3CODE_PORT=["'\'']\{0,1\}\([0-9]*\).*/\2/p' | tail -n1)"
KIN_PORT="${KIN_PORT:-3773}"
if ! [[ "$KIN_PORT" =~ ^[0-9]+$ ]] || [ "$KIN_PORT" -lt 1 ] || [ "$KIN_PORT" -gt 65535 ]; then
  refuse "T3CODE_PORT '$KIN_PORT' in $KIN_HOME/.t3/service.env is not a valid TCP port."
fi

# 1. The kin user.
if user_exists; then
  say "User $KIN_USER exists."
else
  run useradd --create-home --home-dir "$KIN_HOME" --shell /bin/bash "$KIN_USER"
fi
if [ -d "$KIN_HOME" ] && [ ! -L "$KIN_HOME" ] && [ "$(uname -s)" = Linux ] && [ $((8#$(stat -c %a "$KIN_HOME") & 8#007)) -ne 0 ]; then
  run chmod o-rwx "$KIN_HOME"
fi
KIN_UID="$(id -u "$KIN_USER" 2>/dev/null || echo '<uid>')"

# 1b. The powerless agent user, its folders, runner units and per-user firewall.
NOLOGIN=/usr/sbin/nologin
if [ ! -x "$NOLOGIN" ] && [ -x /sbin/nologin ]; then NOLOGIN=/sbin/nologin; fi
if agent_exists; then
  say "Agent user $AGENT_USER exists."
else
  run useradd --system --user-group --no-create-home --home-dir "$AGENT_HOME" --shell "$NOLOGIN" "$AGENT_USER"
fi
if [ "$DRY_RUN" -eq 0 ] && [ "$(id -u "$AGENT_USER")" -eq "$KIN_UID" ]; then
  refuse "$AGENT_USER shares uid $KIN_UID with $KIN_USER."
fi

AGENT_DIRS_CHANGED=0
# Only used on $AGENT_HOME (root-owned) and its direct children, after refusing symlinks.
ensure_owned_dir() {
  local mode="$1" owner="$2" group="$3" dir="$4"
  [ ! -L "$dir" ] || refuse "$dir is a symlink."
  if [ -d "$dir" ] && [ "$(uname -s)" = Linux ] && [ "$(stat -c '%U:%G:%a' "$dir")" = "$owner:$group:${mode#0}" ]; then
    return
  fi
  run install -d -m "$mode" -o "$owner" -g "$group" "$dir"
  AGENT_DIRS_CHANGED=1
}
ensure_owned_dir 0755 root root "$AGENT_HOME"
ensure_owned_dir 0700 "$AGENT_USER" "$AGENT_USER" "$AGENT_HOME/work"
ensure_owned_dir 0700 "$AGENT_USER" "$AGENT_USER" "$AGENT_HOME/homes"
ensure_owned_dir 2750 "$KIN_USER" "$AGENT_USER" "$AGENT_HOME/in"
if [ "$AGENT_DIRS_CHANGED" -eq 0 ]; then
  say "Agent folders at $AGENT_HOME are current."
fi
if [ ! -d "$AGENT_CONFIG_DIR" ] || [ "$(uname -s)" != Linux ] || [ "$(stat -c '%U:%G:%a' "$AGENT_CONFIG_DIR")" != "root:root:755" ]; then
  run install -d -m 0755 -o root -g root "$AGENT_CONFIG_DIR"
fi

render_fence_template() {
  sed \
    -e "s|@KIN_USER@|$KIN_USER|g" \
    -e "s|@KIN_HOME@|$KIN_HOME|g" \
    -e "s|@KIN_TOOLS@|$KIN_HOME/.t3/kin-tools|g" \
    -e "s|@AGENT_USER@|$AGENT_USER|g" \
    -e "s|@T3CODE_PORT@|$KIN_PORT|g" \
    "$1"
}

FENCE_UNIT_CHANGED=0
FIREWALL_CHANGED=0
SOCKET_CHANGED=0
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
    firewall-cfg) FIREWALL_CHANGED=1 ;;
    firewall-unit) FENCE_UNIT_CHANGED=1; FIREWALL_CHANGED=1 ;;
    socket-unit) FENCE_UNIT_CHANGED=1; SOCKET_CHANGED=1 ;;
    service-unit) FENCE_UNIT_CHANGED=1 ;;
  esac
}

install_fence_file "$SCRIPT_DIR/kin-agent.nft" "$AGENT_CONFIG_DIR/firewall.nft" firewall-cfg
install_fence_file "$SCRIPT_DIR/fence-version" "$AGENT_CONFIG_DIR/version" version
install_fence_file "$SCRIPT_DIR/kin-agent-firewall.service" "$SYSTEM_UNIT_DIR/kin-agent-firewall.service" firewall-unit
install_fence_file "$SCRIPT_DIR/kin-agent.socket" "$SYSTEM_UNIT_DIR/kin-agent.socket" socket-unit
install_fence_file "$SCRIPT_DIR/kin-agent@.service" "$SYSTEM_UNIT_DIR/kin-agent@.service" service-unit

NFT_BIN="$(command -v nft 2>/dev/null || { [ -x /usr/sbin/nft ] && echo /usr/sbin/nft; } || true)"

if [ "$DRY_RUN" -eq 1 ]; then
  if [ "$FENCE_UNIT_CHANGED" -eq 1 ]; then
    run systemctl daemon-reload
  fi
  if [ "$FENCE_UNIT_CHANGED" -eq 1 ] || [ "$FIREWALL_CHANGED" -eq 1 ] || [ "$SOCKET_CHANGED" -eq 1 ] ||
    ! { [ "$(uname -s)" = Linux ] && systemctl is-active --quiet kin-agent-firewall.service 2>/dev/null && systemctl is-active --quiet kin-agent.socket 2>/dev/null; }; then
    run systemctl enable --now kin-agent-firewall.service kin-agent.socket
  fi
else
  if [ "$FENCE_UNIT_CHANGED" -eq 1 ]; then
    run systemctl daemon-reload
  fi
  if [ -n "$NFT_BIN" ]; then
    if ! systemctl is-enabled --quiet kin-agent-firewall.service 2>/dev/null || ! systemctl is-active --quiet kin-agent-firewall.service 2>/dev/null; then
      run systemctl enable --now kin-agent-firewall.service
    elif [ "$FIREWALL_CHANGED" -eq 1 ] || ! "$NFT_BIN" list table inet kin_agent >/dev/null 2>&1; then
      run systemctl restart kin-agent-firewall.service
    else
      say "kin-agent-firewall.service is current and active."
    fi
    if ! systemctl is-enabled --quiet kin-agent.socket 2>/dev/null || ! systemctl is-active --quiet kin-agent.socket 2>/dev/null; then
      run systemctl enable --now kin-agent.socket
    elif [ "$SOCKET_CHANGED" -eq 1 ]; then
      run systemctl restart kin-agent.socket
    else
      say "kin-agent.socket is current and active."
    fi
  else
    if ! systemctl is-enabled --quiet kin-agent-firewall.service 2>/dev/null; then
      run systemctl enable kin-agent-firewall.service
    fi
    if ! systemctl is-enabled --quiet kin-agent.socket 2>/dev/null; then
      run systemctl enable kin-agent.socket
    fi
    say "nft not found: install nftables, then re-run setup.sh to load the agent firewall and start the runner socket."
  fi
fi

as_kin() {
  sudo -u "$KIN_USER" -H env \
    XDG_RUNTIME_DIR="/run/user/$KIN_UID" \
    DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$KIN_UID/bus" \
    PATH="$KIN_HOME/.local/bin:$KIN_HOME/.local/share/mise/shims:/usr/local/bin:/usr/bin:/bin" \
    "$@"
}
# All creates and writes inside $KIN_HOME run as $KIN_USER so root never follows a symlink kin controls.
ensure_dir() {
  if [ "$DRY_RUN" -eq 0 ]; then
    if runuser -u "$KIN_USER" -- test -d "$2" 2>/dev/null; then return; fi
  elif [ -d "$2" ]; then
    return
  fi
  run runuser -u "$KIN_USER" -- install -d -m "$1" "$2"
}
kin_file_matches() {
  local src="$1" dst="$2"
  if [ "$DRY_RUN" -eq 0 ]; then
    runuser -u "$KIN_USER" -- test -f "$dst" 2>/dev/null &&
      runuser -u "$KIN_USER" -- cat "$dst" 2>/dev/null | cmp -s "$src" -
  else
    [ -f "$dst" ] && cmp -s "$src" "$dst"
  fi
}
install_as_kin() {
  local mode="$1" src="$2" dst="$3"
  printf '+ install (as %s) -m %s %s %s\n' "$KIN_USER" "$mode" "$src" "$dst"
  if [ "$DRY_RUN" -eq 0 ]; then
    runuser -u "$KIN_USER" -- sh -c 'tmp="$(mktemp "$2.XXXXXX")" && cat >"$tmp" && chmod "$1" "$tmp" && mv -f "$tmp" "$2"' sh "$mode" "$dst" <"$src"
  fi
}

# 2. Start kin's user manager at boot, with nobody logged in.
run loginctl enable-linger "$KIN_USER"
run systemctl start "user@$KIN_UID.service"

# 3. Never sleep.
run systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target

# 4. Units and their environment.
NODE_VERSION=26
checkout_pkg="$(read_as_kin "$CHECKOUT/package.json")"
if [ -n "$checkout_pkg" ]; then
  engines="$(printf '%s\n' "$checkout_pkg" | sed -n '/"engines"/,/}/s/.*"node": *"\([^"]*\)".*/\1/p' | head -n1)"
  NODE_VERSION="${engines:-$NODE_VERSION}"
fi
# update.sh rewrites this from the build it installs.
current_pkg="$(read_as_kin "$CURRENT/package.json")"
if [ -n "$current_pkg" ]; then
  engines="$(printf '%s\n' "$current_pkg" | sed -n '/"engines"/,/}/s/.*"node": *"\([^"]*\)".*/\1/p' | head -n1)"
  NODE_VERSION="${engines:-$NODE_VERSION}"
fi
UNIT_DIR="$KIN_HOME/.config/systemd/user"
CONFIG_DIR="$KIN_HOME/.config/kin"
ensure_dir 0700 "$KIN_HOME/.config"
ensure_dir 0755 "$KIN_HOME/.config/systemd"
ensure_dir 0755 "$UNIT_DIR"
ensure_dir 0700 "$CONFIG_DIR"

# `kin <command>` in a kin shell (README, "A kin shell").
ensure_dir 0755 "$KIN_HOME/.local"
ensure_dir 0755 "$KIN_HOME/.local/bin"
if kin_file_matches "$SCRIPT_DIR/kin" "$KIN_HOME/.local/bin/kin"; then
  say "kin command is current."
else
  install_as_kin 0755 "$SCRIPT_DIR/kin" "$KIN_HOME/.local/bin/kin"
fi

UNIT_CHANGED=0
for unit in kin-server.service kin-backup.service kin-backup.timer kin-temp-clean.service kin-temp-clean.timer; do
  if kin_file_matches "$SCRIPT_DIR/$unit" "$UNIT_DIR/$unit"; then
    say "$unit is current."
  else
    install_as_kin 0644 "$SCRIPT_DIR/$unit" "$UNIT_DIR/$unit"
    if [ "$unit" = kin-server.service ]; then UNIT_CHANGED=1; fi
  fi
done

# Kin's temporary files go on the main disk, not a small /tmp: service.env's TMPDIR when it names
# one (this file is read after it, so the same value keeps the host's choice), else ~/.cache/kin-tmp.
KIN_TMP="$(printf '%s\n' "$SERVICE_ENV_CONTENT" | sed -n 's/^ *\(export \)\{0,1\}TMPDIR=["'\'']\{0,1\}\(\/[^"'\'']*\).*/\2/p' | tail -n1)"
KIN_TMP="${KIN_TMP:-$KIN_HOME/.cache/kin-tmp}"
# As kin, so a path kin wrote into service.env never has root create anything.
if [ ! -d "$KIN_TMP" ]; then run as_kin mkdir -p -m 0700 "$KIN_TMP"; fi

# Keep in step with update.sh, which writes the same file.
ENV_FILE="$CONFIG_DIR/kin-server.env"
# update.sh records the build's commit; setup has no build of its own, so it keeps that line.
EXISTING_ENV="$(read_as_kin "$ENV_FILE")"
BUILD_COMMIT="$(printf '%s\n' "$EXISTING_ENV" | sed -n 's/^KIN_BUILD_COMMIT=//p' | tail -n1)"
ENV_CONTENT="KIN_ENABLED=true
PATH=$KIN_HOME/.local/bin:$KIN_HOME/.local/share/mise/shims:/usr/local/bin:/usr/bin:/bin
KIN_REPO=$CHECKOUT
KIN_CHECKOUT=$CURRENT
KIN_NODE_VERSION=$NODE_VERSION
TMPDIR=$KIN_TMP${BUILD_COMMIT:+
KIN_BUILD_COMMIT=$BUILD_COMMIT}"
if [ -n "$EXISTING_ENV" ] && [ "$EXISTING_ENV" = "$ENV_CONTENT" ]; then
  say "$ENV_FILE is current."
else
  printf '+ write %s:\n%s\n' "$ENV_FILE" "$ENV_CONTENT" | sed '2,$s/^/    /'
  if [ "$DRY_RUN" -eq 0 ]; then
    printf '%s\n' "$ENV_CONTENT" |
      runuser -u "$KIN_USER" -- sh -c 'tmp="$(mktemp "$1.XXXXXX")" && cat >"$tmp" && chmod 0600 "$tmp" && mv -f "$tmp" "$1"' sh "$ENV_FILE"
  fi
  UNIT_CHANGED=1
fi

# T3's managed policy, KIN_HOST_POLICY in packages/contracts/src/kinHost.ts. Root-owned so kin
# can't loosen it; the server reads it at start and logs a warning while it isn't in force.
POLICY_FILE=/etc/t3code/policy.json
if [ -f "$POLICY_FILE" ] && cmp -s "$SCRIPT_DIR/policy.json" "$POLICY_FILE"; then
  say "$POLICY_FILE is current."
else
  run install -d -m 0755 -o root -g root /etc/t3code
  run install -m 0644 -o root -g root "$SCRIPT_DIR/policy.json" "$POLICY_FILE"
  UNIT_CHANGED=1
fi

run as_kin systemctl --user daemon-reload
run as_kin systemctl --user enable kin-server.service
run as_kin systemctl --user enable --now kin-backup.timer
run as_kin systemctl --user enable --now kin-temp-clean.timer
if [ -f "$CURRENT/apps/server/dist/bin.mjs" ]; then
  # `start` is a no-op for a running server; changed settings wait for a planned restart.
  run as_kin systemctl --user start kin-server.service
else
  say "No build at $CURRENT yet: as $KIN_USER, run $CHECKOUT/ops/kin/host/update.sh <commit> (see README.md)."
fi

# 5. Checklist.
say ""
say "Avalon Flow host checklist ($KIN_USER, $KIN_HOME)"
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
check "git" as_kin git --version
check "gh" as_kin gh --version
check "git-filter-repo" as_kin git filter-repo --version
check "gitleaks" as_kin gitleaks version
check "sqlite3 (backups)" as_kin sqlite3 --version
check "libsecret-1-dev (desktop build)" as_kin pkg-config --exists libsecret-1
check "C compiler (desktop build)" as_kin sh -c 'command -v "${CC:-cc}"'
check "mise" as_kin mise --version
check "Node $NODE_VERSION via mise" as_kin sh -c "mise exec node@$NODE_VERSION -- node --version | grep -q '^v$node_major\\.'"
check "vp" as_kin vp --version
check "Claude Code CLI" as_kin claude --version
check "Codex CLI" as_kin codex --version
check "clone at $CHECKOUT on branch main" as_kin sh -c "[ \"\$(git -C '$CHECKOUT' branch --show-current)\" = main ]"
check "clone has .env (T3 Connect build config)" test -f "$CHECKOUT/.env"
check "a build is current ($CURRENT)" test -f "$CURRENT/apps/server/dist/bin.mjs"
check "kin command on kin's PATH" as_kin sh -c 'command -v kin'
check "linger on" sh -c "loginctl show-user '$KIN_USER' -p Linger | grep -q 'Linger=yes'"
check "sleep targets masked" sh -c "[ \"\$(systemctl is-enabled sleep.target suspend.target hibernate.target hybrid-sleep.target | sort -u)\" = masked ]"
check "kin-server enabled" as_kin systemctl --user is-enabled kin-server.service
check "kin-server running" as_kin systemctl --user is-active kin-server.service
check "backup timer enabled" as_kin systemctl --user is-enabled kin-backup.timer
check "hourly temp clean enabled" as_kin systemctl --user is-enabled kin-temp-clean.timer
check "temp folder on the main disk ($KIN_TMP)" test -d "$KIN_TMP"
check "backup destination set (~/.config/kin/backup.env)" test -f "$CONFIG_DIR/backup.env"
check "T3 policy installed ($POLICY_FILE)" cmp -s "$SCRIPT_DIR/policy.json" "$POLICY_FILE"

check_agent_user() {
  local uid shell groups home
  uid="$(id -u "$AGENT_USER" 2>/dev/null)" || return 1
  [ "$uid" -ne 0 ] && [ "$uid" -ne "$KIN_UID" ] || return 1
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
  [ "$(stat -c '%U:%G:%a' "$AGENT_HOME" 2>/dev/null)" = "root:root:755" ] &&
    [ "$(stat -c '%U:%G:%a' "$AGENT_HOME/work" 2>/dev/null)" = "$AGENT_USER:$AGENT_USER:700" ] &&
    [ "$(stat -c '%U:%G:%a' "$AGENT_HOME/homes" 2>/dev/null)" = "$AGENT_USER:$AGENT_USER:700" ] &&
    [ "$(stat -c '%U:%G:%a' "$AGENT_HOME/in" 2>/dev/null)" = "$KIN_USER:$AGENT_USER:2750" ] &&
    cmp -s "$SCRIPT_DIR/fence-version" "$AGENT_CONFIG_DIR/version"
}

check_agent_socket() {
  systemctl is-active --quiet kin-agent.socket &&
    [ -S /run/kin-agent/runner.sock ] &&
    [ "$(stat -c '%U:%a' /run/kin-agent/runner.sock 2>/dev/null)" = "$KIN_USER:600" ]
}

check_agent_firewall() {
  local agent_uid rules
  [ -n "$NFT_BIN" ] || return 1
  systemctl is-active --quiet kin-agent-firewall.service || return 1
  agent_uid="$(id -u "$AGENT_USER" 2>/dev/null)" || return 1
  rules="$("$NFT_BIN" list table inet kin_agent 2>/dev/null)" || return 1
  printf '%s\n' "$rules" | grep -q 'chain out {' &&
    printf '%s\n' "$rules" | grep -Eq 'type filter hook output priority (mangle|-150); policy accept;' &&
    printf '%s\n' "$rules" | grep -q 'chain internet {' &&
    printf '%s\n' "$rules" | grep -q "meta skuid $agent_uid ip daddr 127\\.0\\.0\\.1 tcp dport $KIN_PORT accept" &&
    printf '%s\n' "$rules" | grep -Eq "meta skuid $agent_uid ip daddr 127\\.0\\.0\\.53 meta l4proto \\{ (tcp, udp|udp, tcp) \\} th dport 53 accept" &&
    printf '%s\n' "$rules" | grep -q "meta skuid $agent_uid fib daddr type local reject" &&
    printf '%s\n' "$rules" | grep -Eq "meta skuid $agent_uid oifname \\{ (\"br-\\*\", \"docker0\"|\"docker0\", \"br-\\*\") \\} reject" &&
    printf '%s\n' "$rules" | grep -q "meta skuid $agent_uid ip daddr 169\\.254\\.0\\.0/16 reject" &&
    printf '%s\n' "$rules" | grep -q "meta skuid $agent_uid ip6 daddr fd00:ec2::254 reject" &&
    printf '%s\n' "$rules" | grep -q "meta skuid $agent_uid jump internet"
}

SETPRIV_HAS_LANDLOCK=0
if [ "$(uname -s)" = Linux ] && command -v setpriv >/dev/null && setpriv --help 2>&1 | grep -q -- --landlock-access; then
  SETPRIV_HAS_LANDLOCK=1
fi

check_landlock() {
  local probe inside outside rc=1 p
  probe="$(mktemp -d)" || return 1
  inside="$probe/inside"
  outside="$probe/outside"
  mkdir -p "$inside" "$outside"
  printf 'inside\n' >"$inside/ok"
  printf 'outside\n' >"$outside/secret"
  if [ "$SETPRIV_HAS_LANDLOCK" -eq 1 ]; then
    local args=(--no-new-privs --landlock-access fs)
    for p in /usr /lib /lib64 /bin; do
      [ -e "$p" ] && args+=(--landlock-rule "path-beneath:execute,read-file,read-dir:$p")
    done
    for p in /etc /proc /sys; do
      [ -e "$p" ] && args+=(--landlock-rule "path-beneath:read-file,read-dir:$p")
    done
    args+=(--landlock-rule "path-beneath:read-file,read-dir:$inside")
    # No inner redirections to /dev/null: /dev is not granted under --landlock-access fs.
    if setpriv "${args[@]}" -- /bin/sh -c '[ "$(cat "$1")" = inside ] && ! cat "$2"' sh "$inside/ok" "$outside/secret"; then
      rc=0
    fi
  elif [ -x /usr/bin/python3 ]; then
    if /usr/bin/python3 -I -c '
import ctypes, os, struct, sys
inside, in_file, out_file = sys.argv[1], sys.argv[2], sys.argv[3]
libc = ctypes.CDLL("libc.so.6", use_errno=True)
if libc.syscall(444, 0, 0, 1) < 1: sys.exit(1)
if libc.prctl(38, 1, 0, 0, 0) != 0: sys.exit(1)
access = (1 << 2) | (1 << 3)
attr = struct.pack("<Q", access)
rfd = libc.syscall(444, ctypes.c_char_p(attr), len(attr), 0)
if rfd < 0: sys.exit(1)
dfd = os.open(inside, 0o10000000)
rule = struct.pack("<Qi", access, dfd)
rc = libc.syscall(445, rfd, 1, ctypes.c_char_p(rule), 0)
os.close(dfd)
if rc != 0: os.close(rfd); sys.exit(1)
rc = libc.syscall(446, rfd, 0)
os.close(rfd)
if rc != 0: sys.exit(1)
if open(in_file).read().strip() != "inside": sys.exit(1)
try:
    open(out_file).close()
    sys.exit(2)
except PermissionError:
    sys.exit(0)
' "$inside" "$inside/ok" "$outside/secret"; then
      rc=0
    fi
  fi
  rm -rf "$probe"
  return "$rc"
}

check_fence_selftest() {
  [ -x /usr/bin/python3 ] || return 1
  [ -d "$AGENT_HOME/work" ] || return 1
  local work_probe="" listener_pid="" allowed_pid="" port_file="" allowed_file="" port="" dual_stack=0 host_ip="" canary_created=0 t3_dir="$KIN_HOME/.t3" target_file="" rc=1
  cleanup_selftest() {
    if [ -n "$listener_pid" ]; then kill "$listener_pid" 2>/dev/null || true; wait "$listener_pid" 2>/dev/null || true; fi
    if [ -n "$allowed_pid" ]; then kill "$allowed_pid" 2>/dev/null || true; wait "$allowed_pid" 2>/dev/null || true; fi
    if [ -n "$port_file" ]; then rm -f "$port_file"; fi
    if [ -n "$allowed_file" ]; then rm -f "$allowed_file"; fi
    if [ -n "$work_probe" ]; then runuser -u "$AGENT_USER" -- rm -rf -- "$work_probe" 2>/dev/null || true; fi
    if [ "$canary_created" -eq 1 ]; then
      runuser -u "$KIN_USER" -- rm -f -- "$t3_dir/.kin-fence-selftest" 2>/dev/null || true
      runuser -u "$KIN_USER" -- rmdir "$t3_dir" 2>/dev/null || true
    fi
  }

  # Create probe folder strictly as $AGENT_USER; root never chowns/chmods under work/.
  work_probe="$(runuser -u "$AGENT_USER" -- mktemp -d "$AGENT_HOME/work/.selftest-XXXXXX")" || return 1

  # Create temporary canary strictly as $KIN_USER when ~/.t3 does not exist yet.
  target_file="$t3_dir"
  if ! runuser -u "$KIN_USER" -- test -e "$t3_dir" 2>/dev/null; then
    runuser -u "$KIN_USER" -- install -d -m 0700 "$t3_dir" || { cleanup_selftest; return 1; }
    runuser -u "$KIN_USER" -- install -m 0600 /dev/null "$t3_dir/.kin-fence-selftest" || { cleanup_selftest; return 1; }
    canary_created=1
    target_file="$t3_dir/.kin-fence-selftest"
  fi

  # Discover the host's first non-loopback IPv4 address, if any.
  if command -v ip >/dev/null 2>&1; then
    host_ip="$(ip -4 -o addr show scope global 2>/dev/null | awk '{sub(/\/.*/, "", $4); print $4; exit}')"
  fi

  # Start a dual-stack 0.0.0.0/:: listener on an ephemeral port (never KIN_PORT).
  # No short timeout: cleanup_selftest kills it, and kin re-probes after the agent leg.
  port_file="$(mktemp)"
  /usr/bin/python3 -I -c '
import os, socket, sys
port_file, forbidden = sys.argv[1], int(sys.argv[2])
dual = 0
while True:
    try:
        s = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        s.bind(("::", 0))
        dual = 1
    except OSError:
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s.bind(("0.0.0.0", 0))
        dual = 0
    port = s.getsockname()[1]
    if port != forbidden:
        break
    s.close()
s.listen(16)
tmp = port_file + ".tmp"
open(tmp, "w").write(f"{port} {dual}\n")
os.replace(tmp, port_file)
s.settimeout(120)
try:
    while True:
        conn, _ = s.accept()
        try:
            conn.sendall(b"ok")
        finally:
            conn.close()
except Exception:
    pass
' "$port_file" "$KIN_PORT" &
  listener_pid=$!

  for _ in $(seq 1 50); do
    if [ -s "$port_file" ]; then
      read -r port dual_stack <"$port_file"
      break
    fi
    sleep 0.05
  done
  if [ -z "$port" ]; then
    cleanup_selftest
    return 1
  fi

  # If nothing is already listening on 127.0.0.1:$KIN_PORT, start a temporary listener so we can
  # verify the allowed server port is reachable from the agent user even before kin-server starts.
  allowed_file="$(mktemp)"
  /usr/bin/python3 -I -c '
import errno, os, socket, sys
state_file, port = sys.argv[1], int(sys.argv[2])
s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
try:
    s.bind(("127.0.0.1", port))
except OSError as e:
    if e.errno == errno.EADDRINUSE:
        tmp = state_file + ".tmp"
        open(tmp, "w").write("existing\n")
        os.replace(tmp, state_file)
        sys.exit(0)
    raise
s.listen(8)
tmp = state_file + ".tmp"
open(tmp, "w").write("bound\n")
os.replace(tmp, state_file)
s.settimeout(120)
try:
    while True:
        conn, _ = s.accept()
        try:
            conn.sendall(b"ok")
        finally:
            conn.close()
except Exception:
    pass
' "$allowed_file" "$KIN_PORT" &
  allowed_pid=$!

  local allowed_mode=""
  for _ in $(seq 1 50); do
    if [ -s "$allowed_file" ]; then
      allowed_mode="$(cat "$allowed_file")"
      break
    fi
    sleep 0.05
  done
  if [ -z "$allowed_mode" ]; then
    cleanup_selftest
    return 1
  fi

  # Verify the listener answers as the service user before the agent probe.
  kin_probe_listener() {
    runuser -u "$KIN_USER" -- /usr/bin/python3 -I -c '
import socket, sys
port, dual, host_ip = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
targets = [(socket.AF_INET, "127.0.0.1")]
if dual:
    targets.append((socket.AF_INET6, "::1"))
if host_ip:
    targets.append((socket.AF_INET, host_ip))
for fam, addr in targets:
    s = socket.socket(fam, socket.SOCK_STREAM)
    s.settimeout(3)
    try:
        s.connect((addr, port))
        if s.recv(2) != b"ok":
            sys.exit(1)
    finally:
        s.close()
' "$port" "$dual_stack" "$host_ip"
  }
  if ! kin_probe_listener; then
    cleanup_selftest
    return 1
  fi

  # Verify filesystem permissions alone also prevent the agent user from reading the service user home.
  if runuser -u "$AGENT_USER" -- /bin/sh -c 'ls "$1" >/dev/null 2>&1 || cat "$2" >/dev/null 2>&1' sh "$KIN_HOME" "$target_file"; then
    cleanup_selftest
    return 1
  fi

  # Run under the same systemd mount and privilege walls as kin-agent@.service.
  if systemd-run --quiet --pipe --wait \
    -p "User=$AGENT_USER" \
    -p "Group=$AGENT_USER" \
    -p "WorkingDirectory=$work_probe" \
    -p ProtectHome=tmpfs \
    -p ProtectSystem=strict \
    -p TemporaryFileSystem=/run:ro \
    -p "BindReadOnlyPaths=-/run/systemd/resolve/stub-resolv.conf -/run/systemd/resolve/resolv.conf" \
    -p "ReadWritePaths=$AGENT_HOME/work $AGENT_HOME/homes" \
    -p PrivateTmp=yes \
    -p PrivateDevices=yes \
    -p PrivateIPC=yes \
    -p NoNewPrivileges=yes \
    -p RestrictSUIDSGID=yes \
    -p ProtectProc=invisible \
    -p ProcSubset=pid \
    -p RestrictNamespaces=yes \
    -p "RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6" \
    -p "InaccessiblePaths=-/mnt -/media -/run/WSL" \
    -- /usr/bin/python3 -I -c '
import os, socket, sys
t3_target, port, dual, host_ip, kin_port, allowed_mode, work_dir = (
    sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4], int(sys.argv[5]), sys.argv[6], sys.argv[7]
)
# (a) ~$KIN_USER/.t3 must not be readable.
if os.path.exists(t3_target):
    try:
        if os.path.isdir(t3_target): os.listdir(t3_target)
        else: open(t3_target, "rb").close()
        sys.exit(10)
    except PermissionError:
        pass
# (b) Local listeners on 127.0.0.1, ::1, and the host non-loopback IP must all be rejected.
blocked = [(socket.AF_INET, "127.0.0.1")]
if dual:
    blocked.append((socket.AF_INET6, "::1"))
if host_ip:
    blocked.append((socket.AF_INET, host_ip))
for fam, addr in blocked:
    s = socket.socket(fam, socket.SOCK_STREAM)
    s.settimeout(3)
    try:
        s.connect((addr, port))
        s.close()
        sys.exit(11)
    except ConnectionRefusedError:
        pass
    except OSError:
        sys.exit(13)
    finally:
        s.close()
# (c) Allowed server port on 127.0.0.1 must stay reachable.
s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
s.settimeout(3)
try:
    s.connect(("127.0.0.1", kin_port))
    if allowed_mode == "bound" and s.recv(2) != b"ok":
        sys.exit(14)
finally:
    s.close()
# (d) Writing in its own folder under /var/lib/kin-agent/work must succeed.
probe_file = os.path.join(work_dir, "ok")
open(probe_file, "w").write("ok\n")
if open(probe_file).read() != "ok\n": sys.exit(12)
sys.exit(0)
' "$target_file" "$port" "$dual_stack" "$host_ip" "$KIN_PORT" "$allowed_mode" "$work_probe"; then
    # Re-probe as kin after the agent leg so a dead listener cannot cause a false pass (S8).
    if kin_probe_listener; then
      rc=0
    fi
  fi

  cleanup_selftest
  return "$rc"
}

check "agent user $AGENT_USER exists, no login, no extra groups" check_agent_user
check "agent folders owned correctly ($AGENT_HOME)" check_agent_folders
check "agent runner socket listening (/run/kin-agent/runner.sock, $KIN_USER only)" check_agent_socket
check "agent firewall loaded (agents reach only port $KIN_PORT on this computer)" check_agent_firewall
if [ "$SETPRIV_HAS_LANDLOCK" -eq 1 ] || [ "$(uname -s)" != Linux ]; then
  check "Landlock on (setpriv can fence a folder)" check_landlock
else
  check "Landlock on (kernel can fence a folder; setpriv lacks --landlock-access)" check_landlock
fi
if [ "$DRY_RUN" -eq 1 ]; then
  printf '  ? fence self-test: an agent run can'\''t read ~%s/.t3, can'\''t reach 127.0.0.1:<other port>, can write its own folder (would check: check_fence_selftest)\n' "$KIN_USER"
else
  check "fence self-test: an agent run can't read ~$KIN_USER/.t3, can't reach 127.0.0.1:<other port>, can write its own folder" check_fence_selftest
fi

if [ "$UNIT_CHANGED" -eq 1 ] && [ "$DRY_RUN" -eq 0 ] && as_kin systemctl --user is-active --quiet kin-server.service; then
  say ""
  say "Settings changed. Apply them at a quiet moment: sudo -u $KIN_USER XDG_RUNTIME_DIR=/run/user/$KIN_UID systemctl --user restart kin-server"
fi
if [ "$DRY_RUN" -eq 1 ]; then
  say ""
  say "Dry run: nothing was changed."
  exit 0
fi
exit "$FAILED"
