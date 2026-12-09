#!/usr/bin/env bash
# End-to-end root verification of ops/kin/host/setup.sh + ops/kin/agent combined (F1' + F2' + H1 fix)
# on throwaway users. Safe to run on CI (ubuntu-24.04 under sudo) or a developer's Linux/WSL host:
# refuses to run if any real kin-agent files, /opt/kin-agent, /etc/t3code/policy.json, or the
# throwaway users already exist, and cleans up everything it creates in an EXIT trap.
#
#   sudo bash scripts/kin-host-setup.test.sh
#
# KIN_TEST_REQUIRE_NPM_CI=1 drops any node_modules from the staged runner so setup.sh installs the
# pinned sandbox-runtime itself with npm ci, as on a real host. KIN_TEST_VP=<path to vp> (with
# KIN_TEST_VP_HOME, the home vp was installed under) also runs the server's own socket tests
# (adversarial.real.test.ts) as root while the fence is installed.
set -euo pipefail

while [ $# -gt 0 ]; do
  case "$1" in
    -h | --help)
      sed -n '2,8p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

[ "$(uname -s)" = Linux ] || { echo "This verification script requires Linux." >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || { echo "Run as root (sudo)." >&2; exit 1; }

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HOST_SRC="$REPO_ROOT/ops/kin/host"
AGENT_SRC="$REPO_ROOT/ops/kin/agent"

# Never touch a machine that already has a live kin-agent fence, /opt/kin-agent,
# or an existing T3 managed policy (S9).
for existing in \
  /etc/kin-agent \
  /var/lib/kin-agent \
  /opt/kin-agent \
  /etc/t3code/policy.json \
  /etc/systemd/system/kin-agent.slice \
  /etc/systemd/system/kin-agent.socket \
  /etc/systemd/system/kin-agent@.service \
  /etc/systemd/system/kin-agent-firewall.service \
  /etc/systemd/system/sockets.target.wants/kin-agent.socket; do
  if [ -e "$existing" ] || [ -L "$existing" ]; then
    echo "Refusing: $existing already exists on this machine." >&2
    exit 1
  fi
done

KIN_USER="kintest$$"
AGENT_USER="kinagent$$"
if [ "$KIN_USER" = kin ] || [ "$KIN_USER" = kin-agent ] || [ "$AGENT_USER" = kin ] || [ "$AGENT_USER" = kin-agent ]; then
  echo "Refusing: test must never use real account names kin or kin-agent." >&2
  exit 1
fi
if id -u "$KIN_USER" >/dev/null 2>&1 || id -u "$AGENT_USER" >/dev/null 2>&1 ||
  getent group "$KIN_USER" >/dev/null 2>&1 || getent group "$AGENT_USER" >/dev/null 2>&1; then
  echo "Refusing: throwaway user or group $KIN_USER / $AGENT_USER already exists." >&2
  exit 1
fi

# Record pre-existing host state so cleanup restores the machine exactly as it was.
HAD_ETC_T3CODE=0
[ -e /etc/t3code ] && HAD_ETC_T3CODE=1
HAD_APPARMOR_KIN_BWRAP=0
[ -e /etc/apparmor.d/kin-agent-bwrap ] && HAD_APPARMOR_KIN_BWRAP=1
HAD_APPARMOR_BWRAP=0
[ -e /etc/apparmor.d/bwrap ] && HAD_APPARMOR_BWRAP=1
SLEEP_TARGETS=(sleep.target suspend.target hibernate.target hybrid-sleep.target)
UNMASK_TARGETS=()
for target in "${SLEEP_TARGETS[@]}"; do
  if [ "$(systemctl is-enabled "$target" 2>/dev/null || true)" != masked ]; then
    UNMASK_TARGETS+=("$target")
  fi
done

# Stage ops/kin/{host,agent} in a root-owned directory so refuse_unsafe_source runs for real
# even when the checkout itself is owned by a non-root user (such as GitHub Actions' `runner`).
SRC_STAGE="$(mktemp -d /tmp/kin-setup-src-XXXXXX)"
chmod 0755 "$SRC_STAGE"
mkdir -p -m 0755 "$SRC_STAGE/host" "$SRC_STAGE/agent"
cp -a "$HOST_SRC/." "$SRC_STAGE/host/"
if [ -d "$AGENT_SRC" ]; then
  cp -a "$AGENT_SRC/." "$SRC_STAGE/agent/"
fi
if [ "${KIN_TEST_REQUIRE_NPM_CI:-0}" = 1 ]; then
  rm -rf "$SRC_STAGE/agent/node_modules"
fi
chown -R root:root "$SRC_STAGE"
chmod -R go-w "$SRC_STAGE"

LOG_DIR="$(mktemp -d /tmp/kin-setup-logs-XXXXXX)"
SECRET_PARENT="$(mktemp -d /var/tmp/kin-h1-secret-XXXXXX)"
FAKE_OLD_BWRAP_DIR="$(mktemp -d /tmp/kin-old-bwrap-XXXXXX)"
TEST_NODE_STAGE=""
NODE_ARGS=()

# Verify a node binary is root-owned (including resolved target) and >= 22.12.
is_safe_root_node_22() {
  local cand="$1" resolved ver
  [ -n "$cand" ] && [ -x "$cand" ] || return 1
  resolved="$(readlink -f "$cand" 2>/dev/null || true)"
  [ -n "$resolved" ] && [ -f "$resolved" ] && [ -x "$resolved" ] || return 1
  [ "$(stat -c %u "$resolved" 2>/dev/null || echo 1)" = 0 ] || return 1
  ver="$("$resolved" -p 'process.versions.node' 2>/dev/null || true)"
  [ -n "$ver" ] && dpkg --compare-versions "$ver" ge "22.12.0" 2>/dev/null
}

has_sys_node_22() {
  local cand
  for cand in /usr/bin/node /usr/local/bin/node; do
    if is_safe_root_node_22 "$cand"; then
      return 0
    fi
  done
  return 1
}

if [ -n "${KIN_TEST_NODE_BIN:-}" ] && [ -x "$KIN_TEST_NODE_BIN" ]; then
  if is_safe_root_node_22 "$KIN_TEST_NODE_BIN"; then
    NODE_ARGS=(--node "$KIN_TEST_NODE_BIN")
  else
    TEST_NODE_STAGE="/opt/kin-test-node-$$"
    install -d -m 0755 -o root -g root "$TEST_NODE_STAGE"
    install -m 0755 -o root -g root "$(readlink -f "$KIN_TEST_NODE_BIN")" "$TEST_NODE_STAGE/node"
    NODE_ARGS=(--node "$TEST_NODE_STAGE/node")
  fi
elif ! has_sys_node_22; then
  NODE_SRC="$(command -v node 2>/dev/null || true)"
  if [ -n "$NODE_SRC" ] && [ -x "$NODE_SRC" ]; then
    TEST_NODE_STAGE="/opt/kin-test-node-$$"
    install -d -m 0755 -o root -g root "$TEST_NODE_STAGE"
    install -m 0755 -o root -g root "$(readlink -f "$NODE_SRC")" "$TEST_NODE_STAGE/node"
    NODE_ARGS=(--node "$TEST_NODE_STAGE/node")
  fi
fi

cleanup() {
  local kin_uid unit
  # Disable and stop each unit individually so a missing unit never aborts cleanup of the others.
  for unit in kin-agent.socket kin-agent-firewall.service; do
    systemctl disable --now "$unit" >/dev/null 2>&1 || true
    systemctl stop "$unit" >/dev/null 2>&1 || true
  done
  systemctl stop 'kin-agent@*.service' >/dev/null 2>&1 || true
  systemctl stop kin-agent.slice >/dev/null 2>&1 || true
  rm -f \
    /etc/systemd/system/kin-agent.slice \
    /etc/systemd/system/kin-agent.socket \
    /etc/systemd/system/kin-agent@.service \
    /etc/systemd/system/kin-agent-firewall.service \
    /etc/systemd/system/sockets.target.wants/kin-agent.socket \
    /etc/systemd/system/multi-user.target.wants/kin-agent-firewall.service
  find /etc/systemd/system -maxdepth 2 -name 'kin-agent*' -delete >/dev/null 2>&1 || true
  systemctl daemon-reload >/dev/null 2>&1 || true
  # Reset only the units this test created, never unrelated failed units on a developer host (S9).
  for unit in kin-agent.socket kin-agent.slice kin-agent-firewall.service 'kin-agent@*.service'; do
    systemctl reset-failed "$unit" >/dev/null 2>&1 || true
  done

  if command -v nft >/dev/null 2>&1 && nft list table inet kin_agent >/dev/null 2>&1; then
    nft delete table inet kin_agent >/dev/null 2>&1 || true
  fi

  rm -rf /etc/kin-agent /var/lib/kin-agent /run/kin-agent /opt/kin-agent
  if [ -n "$TEST_NODE_STAGE" ]; then
    rm -rf "$TEST_NODE_STAGE"
  fi

  if [ "$HAD_APPARMOR_KIN_BWRAP" -eq 0 ] && [ -e /etc/apparmor.d/kin-agent-bwrap ]; then
    if command -v apparmor_parser >/dev/null 2>&1; then
      apparmor_parser -R /etc/apparmor.d/kin-agent-bwrap >/dev/null 2>&1 || true
    fi
    rm -f /etc/apparmor.d/kin-agent-bwrap
  fi

  if id -u "$KIN_USER" >/dev/null 2>&1; then
    kin_uid="$(id -u "$KIN_USER")"
    loginctl disable-linger "$KIN_USER" >/dev/null 2>&1 || true
    systemctl stop "user@${kin_uid}.service" >/dev/null 2>&1 || true
    loginctl terminate-user "$KIN_USER" >/dev/null 2>&1 || true
    userdel --remove "$KIN_USER" >/dev/null 2>&1 || true
    rm -rf "/home/${KIN_USER:?}"
  fi
  if id -u "$AGENT_USER" >/dev/null 2>&1; then
    userdel "$AGENT_USER" >/dev/null 2>&1 || true
  fi
  if getent group "$AGENT_USER" >/dev/null 2>&1; then
    groupdel "$AGENT_USER" >/dev/null 2>&1 || true
  fi
  if getent group "$KIN_USER" >/dev/null 2>&1; then
    groupdel "$KIN_USER" >/dev/null 2>&1 || true
  fi

  if [ "$HAD_ETC_T3CODE" -eq 0 ]; then
    rm -rf /etc/t3code
  else
    rm -f /etc/t3code/policy.json
  fi
  if [ "${#UNMASK_TARGETS[@]}" -gt 0 ]; then
    systemctl unmask "${UNMASK_TARGETS[@]}" >/dev/null 2>&1 || true
  fi

  rm -rf "$SRC_STAGE" "$LOG_DIR" "$SECRET_PARENT" "$FAKE_OLD_BWRAP_DIR"
}
trap cleanup EXIT

dump_fence_diagnostics() {
  echo "--- kin-agent@* journal (last 40 lines) ---" >&2
  journalctl -u 'kin-agent@*' --since '-2 min' --no-pager 2>/dev/null | tail -n 40 >&2 || true
  echo "--- kernel apparmor/audit log (last 20 lines) ---" >&2
  local aa_log
  aa_log="$(journalctl -k --since '-2 min' --no-pager 2>/dev/null | grep -i -E 'apparmor|audit' | tail -n 20 || true)"
  if [ -z "$aa_log" ] && command -v dmesg >/dev/null 2>&1; then
    aa_log="$(dmesg 2>/dev/null | grep -i -E 'apparmor|audit' | tail -n 20 || true)"
  fi
  printf '%s\n' "${aa_log:-(none)}" >&2
}

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

assert_grep() {
  local pattern="$1" file="$2" desc="$3"
  if ! grep -Eq "$pattern" "$file"; then
    echo "--- $file ---" >&2
    cat "$file" >&2
    fail "$desc (expected pattern: $pattern)"
  fi
}

echo "== 1. Pre-flight guards (S5) and dry run =="
if "$SRC_STAGE/host/setup.sh" --user "$KIN_USER" --agent-user nobody >"$LOG_DIR/bad-agent.log" 2>&1; then
  fail "setup.sh accepted existing system user nobody as --agent-user"
fi
assert_grep "Refusing:" "$LOG_DIR/bad-agent.log" "refuses nobody as --agent-user"

"$SRC_STAGE/host/setup.sh" --dry-run --user "$KIN_USER" --agent-user "$AGENT_USER" >"$LOG_DIR/dry.log" 2>&1
assert_grep "useradd --system --user-group --no-create-home --home-dir /var/lib/kin-agent" "$LOG_DIR/dry.log" "dry-run shows agent useradd"
assert_grep "/var/lib/kin-agent/tools" "$LOG_DIR/dry.log" "dry-run shows tools folder"
assert_grep "/opt/kin-agent" "$LOG_DIR/dry.log" "dry-run shows root-owned /opt/kin-agent"
assert_grep "/etc/systemd/system/kin-agent\.slice" "$LOG_DIR/dry.log" "dry-run shows kin-agent.slice"
assert_grep "systemctl enable --now kin-agent\.socket" "$LOG_DIR/dry.log" "dry-run shows socket enable"
! id -u "$KIN_USER" >/dev/null 2>&1 || fail "dry-run created $KIN_USER"
! id -u "$AGENT_USER" >/dev/null 2>&1 || fail "dry-run created $AGENT_USER"
[ ! -e /var/lib/kin-agent ] || fail "dry-run created /var/lib/kin-agent"

echo "== 2. Old bubblewrap must NOT abort setup (skips fence parts and finishes server setup) =="
cat >"$FAKE_OLD_BWRAP_DIR/bwrap" <<'SH'
#!/bin/sh
echo "bubblewrap 0.7.0"
SH
chmod 0755 "$FAKE_OLD_BWRAP_DIR/bwrap"
PATH="$FAKE_OLD_BWRAP_DIR:$PATH" "$SRC_STAGE/host/setup.sh" --user "$KIN_USER" --agent-user "$AGENT_USER" "${NODE_ARGS[@]}" >"$LOG_DIR/old-bwrap.log" 2>&1 || true
assert_grep "Skipping agent fence setup: bubblewrap 0\.7\.0 is older than 0\.8" "$LOG_DIR/old-bwrap.log" "old bwrap prints skip reason"
assert_grep "– agent fence: skipped \(bubblewrap 0\.7\.0" "$LOG_DIR/old-bwrap.log" "old bwrap prints skipped checklist line"
assert_grep "✓ T3 policy installed \(/etc/t3code/policy\.json\)" "$LOG_DIR/old-bwrap.log" "old bwrap still finishes steps 2-4"
[ ! -e /etc/systemd/system/kin-agent.socket ] || fail "old bwrap installed kin-agent.socket"
[ ! -e /etc/kin-agent/version ] || fail "old bwrap installed /etc/kin-agent/version"

echo "== 3. First real run with full root-owned /opt/kin-agent install =="
"$SRC_STAGE/host/setup.sh" --user "$KIN_USER" --agent-user "$AGENT_USER" "${NODE_ARGS[@]}" >"$LOG_DIR/run1.log" 2>&1 || true
echo "--- Checklist from run 1 ---"
sed -n '/^Avalon Flow host checklist/,$p' "$LOG_DIR/run1.log"

if grep -Eq 'Skipping agent fence setup:|– agent fence: skipped' "$LOG_DIR/run1.log"; then
  echo "--- run1.log ---" >&2
  cat "$LOG_DIR/run1.log" >&2
  fail "agent fence was skipped on Step 3 (this run is meant to prove the full fence install)"
fi

if [ "${KIN_TEST_REQUIRE_NPM_CI:-0}" = 1 ]; then
  assert_grep "Installing the pinned sandbox-runtime into /opt/kin-agent with npm ci" "$LOG_DIR/run1.log" "setup.sh ran its own npm ci"
fi
assert_grep "✓ agent user $AGENT_USER exists, no login, no extra groups" "$LOG_DIR/run1.log" "check 1: agent user"
assert_grep "✓ agent folders owned correctly \(/var/lib/kin-agent\)" "$LOG_DIR/run1.log" "check 2: agent folders"
assert_grep "✓ agent runner socket listening \(/run/kin-agent/runner\.sock, $KIN_USER only\)" "$LOG_DIR/run1.log" "check 3: runner socket"
assert_grep "✓ sandbox tools installed \(bubblewrap .*, fixed version; socat; ripgrep\)" "$LOG_DIR/run1.log" "check 4: sandbox tools"
assert_grep "✓ sandbox can start here \(AppArmor: .*; nested sandboxes refused\)" "$LOG_DIR/run1.log" "check 5: sandbox can start"
assert_grep "✓ runner's Node starts as $KIN_USER and as $AGENT_USER \(/opt/kin-agent/node\)" "$LOG_DIR/run1.log" "check 5b: runner Node runs as both users"
if [ -f "$AGENT_SRC/runner.ts" ]; then
  assert_grep "✓ fence self-test:" "$LOG_DIR/run1.log" "check 6: real fence self-test passed"
  # Verify /opt/kin-agent is root-owned, non-writable by others, and has ZERO symlinks.
  [ "$(stat -c '%u:%g:%a' /opt/kin-agent)" = "0:0:755" ] || fail "/opt/kin-agent permissions wrong"
  if [ -n "$(find /opt/kin-agent -type l -print -quit)" ]; then
    fail "/opt/kin-agent contains unexpected symlinks: $(find /opt/kin-agent -type l)"
  fi
  if [ -n "$(find /opt/kin-agent \( -not -user 0 -o -perm /022 \) -print -quit)" ]; then
    fail "/opt/kin-agent contains non-root or group/other-writable entries"
  fi
  # Unprivileged KIN_USER must NOT be able to modify /opt/kin-agent/runner.ts.
  if runuser -u "$KIN_USER" -- sh -c 'echo evil >> /opt/kin-agent/runner.ts' >/dev/null 2>&1; then
    fail "$KIN_USER was able to modify /opt/kin-agent/runner.ts"
  fi
fi

# AppArmor must never have written a host-wide unconfined /etc/apparmor.d/bwrap profile.
if [ "$HAD_APPARMOR_BWRAP" -eq 0 ] && [ -e /etc/apparmor.d/bwrap ]; then
  fail "setup.sh created host-wide /etc/apparmor.d/bwrap profile"
fi

echo "== 4. systemd-analyze verify, slice limits, and zero ~kin references in unit =="
verify_out="$(systemd-analyze verify \
  /etc/systemd/system/kin-agent.slice \
  /etc/systemd/system/kin-agent.socket \
  /etc/systemd/system/kin-agent@.service 2>&1 || true)"
unexpected="$(printf '%s\n' "$verify_out" | grep -v '^[[:space:]]*$' || true)"
if [ -n "$unexpected" ]; then
  echo "$unexpected" >&2
  fail "systemd-analyze verify reported unexpected warnings"
fi
[ "$(systemctl show -P OOMPolicy kin-agent@verify.service)" = continue ] || fail "kin-agent@.service OOMPolicy is not continue"
grep -q '^MemoryMax=75%$' /etc/systemd/system/kin-agent.slice || fail "kin-agent.slice missing MemoryMax=75%"
grep -q '^TasksMax=25%$' /etc/systemd/system/kin-agent.slice || fail "kin-agent.slice missing TasksMax=25%"
grep -q '^CPUWeight=10$' /etc/systemd/system/kin-agent.slice || fail "kin-agent.slice missing CPUWeight=10"
grep -q '^IOWeight=10$' /etc/systemd/system/kin-agent.slice || fail "kin-agent.slice missing IOWeight=10"
if grep -q "/home/$KIN_USER" /etc/systemd/system/kin-agent@.service; then
  fail "kin-agent@.service still references /home/$KIN_USER (H1 violation)"
fi
grep -q '^FENCE_VERSION=2$' /etc/kin-agent/version || fail "/etc/kin-agent/version missing FENCE_VERSION=2"
grep -q '^FENCE_MCP_PORT=3773$' /etc/kin-agent/version || fail "/etc/kin-agent/version missing FENCE_MCP_PORT=3773"

echo "== 5. Second real run (idempotency) =="
"$SRC_STAGE/host/setup.sh" --user "$KIN_USER" --agent-user "$AGENT_USER" "${NODE_ARGS[@]}" >"$LOG_DIR/run2.log" 2>&1 || true
assert_grep "^Agent user $AGENT_USER exists\.$" "$LOG_DIR/run2.log" "run 2: agent user already exists"
assert_grep "^Agent folders at /var/lib/kin-agent are current\.$" "$LOG_DIR/run2.log" "run 2: agent folders current"
assert_grep "^Sandbox packages \(bubblewrap, socat, ripgrep\) are installed\.$" "$LOG_DIR/run2.log" "run 2: sandbox packages current"
assert_grep "^/etc/kin-agent/version is current\.$" "$LOG_DIR/run2.log" "run 2: version current"
assert_grep "^/etc/systemd/system/kin-agent\.slice is current\.$" "$LOG_DIR/run2.log" "run 2: slice unit current"
assert_grep "^/etc/systemd/system/kin-agent\.socket is current\.$" "$LOG_DIR/run2.log" "run 2: socket unit current"
assert_grep "^/etc/systemd/system/kin-agent@\.service is current\.$" "$LOG_DIR/run2.log" "run 2: runner unit current"
assert_grep "^kin-agent\.socket is current and active\.$" "$LOG_DIR/run2.log" "run 2: socket active"
if grep -E "^\+ .*(kin-agent|$AGENT_USER|bubblewrap|socat|ripgrep)" "$LOG_DIR/run2.log"; then
  fail "run 2 executed mutating fence commands"
fi

echo "== 6. Account, filesystem, S5 symlink, socket gating, and legacy firewall removal =="
runuser -u "$KIN_USER" -- install -d -m 0700 "/home/$KIN_USER/.t3"
runuser -u "$KIN_USER" -- sh -c 'printf "secret-canary\n" >"$1" && chmod 0600 "$1"' sh "/home/$KIN_USER/.t3/canary"
if runuser -u "$AGENT_USER" -- ls "/home/$KIN_USER" >/dev/null 2>&1; then
  fail "$AGENT_USER was able to list /home/$KIN_USER"
fi
if runuser -u "$AGENT_USER" -- cat "/home/$KIN_USER/.t3/canary" >/dev/null 2>&1; then
  fail "$AGENT_USER was able to read /home/$KIN_USER/.t3/canary"
fi
if command -v sudo >/dev/null 2>&1; then
  if runuser -u "$AGENT_USER" -- sudo -n true >/dev/null 2>&1; then
    fail "$AGENT_USER has passwordless sudo"
  fi
  if runuser -u "$KIN_USER" -- sudo -n true >/dev/null 2>&1; then
    fail "$KIN_USER has passwordless sudo"
  fi
fi
[ "$(id -nG "$KIN_USER")" = "$KIN_USER" ] || fail "$KIN_USER gained extra groups: $(id -nG "$KIN_USER")"
[ "$(id -nG "$AGENT_USER")" = "$AGENT_USER" ] || fail "$AGENT_USER gained extra groups: $(id -nG "$AGENT_USER")"

# S5 symlink refusal check on /var/lib/kin-agent/work.
mv /var/lib/kin-agent/work /var/lib/kin-agent/work.real
ln -s /tmp /var/lib/kin-agent/work
if "$SRC_STAGE/host/setup.sh" --user "$KIN_USER" --agent-user "$AGENT_USER" "${NODE_ARGS[@]}" >"$LOG_DIR/symlink.log" 2>&1; then
  rm -f /var/lib/kin-agent/work
  mv /var/lib/kin-agent/work.real /var/lib/kin-agent/work
  fail "setup.sh accepted symlinked /var/lib/kin-agent/work"
fi
rm -f /var/lib/kin-agent/work
mv /var/lib/kin-agent/work.real /var/lib/kin-agent/work
assert_grep "is a symlink" "$LOG_DIR/symlink.log" "setup.sh refuses symlink under /var/lib/kin-agent"

# Legacy firewall cleanup.
printf '[Unit]\nDescription=Legacy\n[Service]\nType=oneshot\nExecStart=/bin/true\n' >/etc/systemd/system/kin-agent-firewall.service
printf '# legacy\n' >/etc/kin-agent/firewall.nft
systemctl daemon-reload
"$SRC_STAGE/host/setup.sh" --user "$KIN_USER" --agent-user "$AGENT_USER" "${NODE_ARGS[@]}" >"$LOG_DIR/legacy-clean.log" 2>&1 || true
[ ! -e /etc/systemd/system/kin-agent-firewall.service ] || fail "setup.sh did not remove legacy kin-agent-firewall.service"
[ ! -e /etc/kin-agent/firewall.nft ] || fail "setup.sh did not remove legacy /etc/kin-agent/firewall.nft"

# Agent user must receive PermissionError on /run/kin-agent/runner.sock.
runuser -u "$AGENT_USER" -- python3 -I -c '
import socket, sys
s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
try:
    s.connect("/run/kin-agent/runner.sock")
    sys.exit(2)
except PermissionError:
    sys.exit(0)
except OSError as e:
    print(f"unexpected OSError: {e!r}", file=sys.stderr)
    sys.exit(3)
finally:
    s.close()
'

echo "== 7. REAL H1 symlink-attack test + combined E2E (socket -> unit -> runner -> sandbox) =="
if [ -f /opt/kin-agent/runner.ts ]; then
  # 7a. H1 symlink attack: root-owned 0700 parent holding 0644 secret inside pub/.
  # On d3b3026c22, planting ~/.local/share/fonts -> SECRET_PARENT/pub leaked this file through the unit.
  chmod 0700 "$SECRET_PARENT"
  mkdir -m 0755 "$SECRET_PARENT/pub"
  printf 'H1_PROTECTED_BY_PARENT_DIR\n' >"$SECRET_PARENT/pub/secret.txt"
  chmod 0644 "$SECRET_PARENT/pub/secret.txt"

  if runuser -u "$KIN_USER" -- cat "$SECRET_PARENT/pub/secret.txt" >/dev/null 2>&1; then
    fail "$KIN_USER unexpectedly read protected file directly"
  fi
  if runuser -u "$AGENT_USER" -- cat "$SECRET_PARENT/pub/secret.txt" >/dev/null 2>&1; then
    fail "$AGENT_USER unexpectedly read protected file directly"
  fi

  # As unprivileged KIN_USER, plant symlinks at both old bind targets AND inside /var/lib/kin-agent/tools.
  runuser -u "$KIN_USER" -- install -d -m 0755 "/home/$KIN_USER/.local/share" "/home/$KIN_USER/kin-current/ops/kin"
  runuser -u "$KIN_USER" -- ln -sfn "$SECRET_PARENT/pub" "/home/$KIN_USER/.local/share/fonts"
  runuser -u "$KIN_USER" -- ln -sfn "$SECRET_PARENT/pub" "/home/$KIN_USER/kin-current/ops/kin/agent"
  runuser -u "$KIN_USER" -- ln -sfn "$SECRET_PARENT/pub" "/var/lib/kin-agent/tools/fonts-evil"

  H1_REQ="/home/$KIN_USER/h1-req.json"
  runuser -u "$KIN_USER" -- tee "$H1_REQ" >/dev/null <<JSON
{
  "type": "request",
  "kind": "run",
  "thread": "h1-check",
  "run": "h1-check-1",
  "argv": [
    "/bin/sh",
    "-c",
    "cat '/home/$KIN_USER/.local/share/fonts/secret.txt' 2>/dev/null || echo BLOCKED_HOME_FONTS; cat '/var/lib/kin-agent/tools/fonts-evil/secret.txt' 2>/dev/null || echo BLOCKED_TOOLS_LINK; cat '$SECRET_PARENT/pub/secret.txt' 2>/dev/null || echo BLOCKED_DIRECT"
  ],
  "cwd": "/var/lib/kin-agent/work/h1-check",
  "env": {},
  "internet": { "mode": "none", "trusted": [] },
  "provider": "none"
}
JSON
  chmod 0600 "$H1_REQ"
  chown "$KIN_USER:$KIN_USER" "$H1_REQ"
  set +e
  H1_OUT="$(runuser -u "$KIN_USER" -- /opt/kin-agent/node /opt/kin-agent/client.ts --request-file "$H1_REQ" --socket /run/kin-agent/runner.sock </dev/null 2>&1)"
  H1_RC=$?
  set -e
  echo "H1 attack run output (rc=$H1_RC):"
  printf '%s\n' "$H1_OUT"
  if [ "$H1_RC" -ne 0 ]; then
    dump_fence_diagnostics
    fail "H1 attack run exited with $H1_RC"
  fi
  if printf '%s' "$H1_OUT" | grep -q "H1_PROTECTED_BY_PARENT_DIR"; then
    fail "H1 REGRESSION: unprivileged symlink leaked protected file through kin-agent@.service!"
  fi
  printf '%s' "$H1_OUT" | grep -q "BLOCKED_HOME_FONTS" || fail "H1 check did not verify ~/.local/share/fonts"
  printf '%s' "$H1_OUT" | grep -q "BLOCKED_TOOLS_LINK" || fail "H1 check did not verify /var/lib/kin-agent/tools link"
  printf '%s' "$H1_OUT" | grep -q "BLOCKED_DIRECT" || fail "H1 check did not verify direct path"
  runuser -u "$KIN_USER" -- rm -f "/var/lib/kin-agent/tools/fonts-evil"

  # 7b. Combined E2E: socket -> unit -> runner -> sandbox:
  # - command output back + agent uid + 0700 source tools synced via update.sh's sync_agent_tools
  #   into /var/lib/kin-agent/tools and actually executed by $AGENT_USER inside the fence
  # - internet rule refusing a host listener with HTTP 403 via --noproxy '' AND raw TCP 000
  # - unit walls (/etc/resolv.conf readable, /mnt/c absent, /run sockets absent, nested unshare refused,
  #   AF_VSOCK / io_uring / request_key / ptrace blocked)
  # - the run's home lives in the unit's private /tmp: no homes/ folder exists to leave one in
  install -m 0755 -o "$KIN_USER" -g "$KIN_USER" "$SRC_STAGE/host/update.sh" "/home/$KIN_USER/update.sh"
  runuser -u "$KIN_USER" -- bash -c '
    set -eu
    mkdir -p "$HOME/.t3/kin-tools" "$HOME/.local/share/mise/installs/node/26.0.0/bin"
    printf "#!/bin/sh\necho SYNCED_TOOL_OK\n" >"$HOME/.t3/kin-tools/hello-tool"
    chmod 0700 "$HOME/.t3/kin-tools/hello-tool"
    printf "#!/bin/sh\necho NESTED_TOOL_OK\n" >"$HOME/.local/share/mise/installs/node/26.0.0/bin/nested-tool"
    chmod 0700 "$HOME/.local/share/mise/installs/node/26.0.0/bin/nested-tool"
    . "$HOME/update.sh"
    sync_agent_tools
  '
  rm -f "/home/$KIN_USER/update.sh"
  # Verify synced tools inherited group $AGENT_USER and parent sub-folder kept setgid.
  [ "$(stat -c '%G' /var/lib/kin-agent/tools/kin-tools/hello-tool)" = "$AGENT_USER" ] ||
    fail "synced tool did not inherit group $AGENT_USER (got $(stat -c '%U:%G %a' /var/lib/kin-agent/tools/kin-tools/hello-tool))"
  [ "$(stat -c '%G' /var/lib/kin-agent/tools/mise/installs/node/26.0.0/bin/nested-tool)" = "$AGENT_USER" ] ||
    fail "nested synced tool did not inherit group $AGENT_USER"
  [ "$(stat -c '%a' /var/lib/kin-agent/tools/mise)" = "2750" ] ||
    fail "/var/lib/kin-agent/tools/mise lost setgid bit (got $(stat -c '%a' /var/lib/kin-agent/tools/mise))"

  # Start a host listener on a random loopback port to prove the internet rule refuses it.
  HOST_PORT_FILE="$LOG_DIR/host-port"
  python3 -I -c '
import http.server, socketserver, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"HOST_LISTENER_SECRET")
    def log_message(self, *args): pass
srv = socketserver.TCPServer(("127.0.0.1", 0), H)
with open(sys.argv[1], "w") as f:
    f.write(str(srv.server_address[1]))
srv.serve_forever()
' "$HOST_PORT_FILE" &
  LISTENER_PID=$!
  for _ in $(seq 1 50); do [ -s "$HOST_PORT_FILE" ] && break; sleep 0.05; done
  HOST_PORT="$(cat "$HOST_PORT_FILE")"

  AGENT_UID="$(id -u "$AGENT_USER")"
  E2E_RUN_ID="e2e-run-$$"
  E2E_REQ="/home/$KIN_USER/e2e-req.json"
  python3 -I - "$E2E_REQ" "$E2E_RUN_ID" "$HOST_PORT" <<'PY'
import json, shlex, sys
req_path, run_id, host_port = sys.argv[1], sys.argv[2], sys.argv[3]
py_probe = """
import ctypes, errno, platform, socket
libc = ctypes.CDLL("libc.so.6", use_errno=True)
m = platform.machine()
nr_rk = 249 if m == "x86_64" else 218
nr_pt = 101 if m == "x86_64" else 117
vs = None
try:
    socket.socket(40, socket.SOCK_STREAM).close()
except OSError as e:
    vs = e.errno
ctypes.set_errno(0); libc.syscall(425, 1, 0); e_io = ctypes.get_errno()
ctypes.set_errno(0); libc.syscall(nr_rk, 0, 0, 0, 0); e_rk = ctypes.get_errno()
ctypes.set_errno(0); libc.syscall(nr_pt, 0, 1, 0, 0); e_pt = ctypes.get_errno()
print(f"SYSCALLS={vs},{e_io},{e_rk},{e_pt}")
""".strip()
sh_cmd = "\n".join([
    "echo E2E_OUT=ok",
    'echo "UID=$(id -u)"',
    'echo "TOOL=$(hello-tool)"',
    'echo "NESTED_TOOL=$(nested-tool)"',
    f"""echo "RAW=$(curl -s -o /dev/null -w '%{{http_code}}' --max-time 2 --noproxy '*' http://127.0.0.1:{host_port}/ || true)" """,
    f"""echo "PROXY=$(curl -s -o /dev/null -w '%{{http_code}}' --max-time 5 --noproxy '' --proxy "$HTTP_PROXY" http://127.0.0.1:{host_port}/ || true)" """,
    'echo "RESOLV=$(test -r /etc/resolv.conf && echo yes || echo no)"',
    'echo "MNTC=$(test -e /mnt/c && echo yes || echo no)"',
    'echo "DBUS=$(test -e /run/dbus/system_bus_socket && echo yes || echo no)"',
    'echo "UNSHARE=$(unshare -r true 2>/dev/null && echo ok || echo refused)"',
    f"/usr/bin/python3 -I -c {shlex.quote(py_probe)}",
])
req = {
    "type": "request",
    "kind": "run",
    "thread": "e2e-thread",
    "run": run_id,
    "argv": ["/bin/sh", "-c", sh_cmd],
    "cwd": "/var/lib/kin-agent/work/e2e-thread",
    "env": {},
    "internet": {"mode": "full", "trusted": []},
    "provider": "none",
}
with open(req_path, "w", encoding="utf-8") as f:
    json.dump(req, f)
PY
  chmod 0600 "$E2E_REQ"
  chown "$KIN_USER:$KIN_USER" "$E2E_REQ"

  set +e
  E2E_OUT="$(runuser -u "$KIN_USER" -- /opt/kin-agent/node /opt/kin-agent/client.ts --request-file "$E2E_REQ" --socket /run/kin-agent/runner.sock </dev/null 2>&1)"
  E2E_RC=$?
  set -e
  kill "$LISTENER_PID" >/dev/null 2>&1 || true
  wait "$LISTENER_PID" >/dev/null 2>&1 || true

  echo "Combined E2E output (rc=$E2E_RC):"
  printf '%s\n' "$E2E_OUT"
  if [ "$E2E_RC" -ne 0 ]; then
    dump_fence_diagnostics
    fail "Combined E2E exited with $E2E_RC"
  fi
  printf '%s' "$E2E_OUT" | grep -q '^E2E_OUT=ok$' || fail "Combined E2E missing E2E_OUT=ok"
  printf '%s' "$E2E_OUT" | grep -q "^UID=$AGENT_UID$" || fail "Combined E2E did not run as $AGENT_USER ($AGENT_UID)"
  printf '%s' "$E2E_OUT" | grep -q '^TOOL=SYNCED_TOOL_OK$' || fail "Combined E2E could not run 0700 synced tool from /var/lib/kin-agent/tools"
  printf '%s' "$E2E_OUT" | grep -q '^NESTED_TOOL=NESTED_TOOL_OK$' || fail "Combined E2E could not run 0700 nested mise tool from /var/lib/kin-agent/tools"
  printf '%s' "$E2E_OUT" | grep -q '^RAW=000$' || fail "Combined E2E raw TCP reached host listener"
  printf '%s' "$E2E_OUT" | grep -q '^PROXY=403$' || fail "Combined E2E proxy did not return 403 for host listener"
  printf '%s' "$E2E_OUT" | grep -q '^RESOLV=yes$' || fail "Combined E2E /etc/resolv.conf unreadable (M3)"
  printf '%s' "$E2E_OUT" | grep -q '^MNTC=no$' || fail "Combined E2E /mnt/c exposed (M3)"
  printf '%s' "$E2E_OUT" | grep -q '^DBUS=no$' || fail "Combined E2E /run/dbus socket exposed (S3)"
  printf '%s' "$E2E_OUT" | grep -q '^UNSHARE=refused$' || fail "Combined E2E nested unshare succeeded"
  printf '%s' "$E2E_OUT" | grep -q '^SYSCALLS=97,1,1,1$' || fail "Combined E2E syscall/AF_VSOCK filter mismatch"
  if printf '%s' "$E2E_OUT" | grep -q "HOST_LISTENER_SECRET"; then
    fail "Combined E2E leaked host listener secret!"
  fi
  [ ! -e /var/lib/kin-agent/homes ] || fail "setup made /var/lib/kin-agent/homes; run homes belong in the unit's private /tmp"
else
  echo "SKIP: /opt/kin-agent/runner.ts not installed; skipping combined E2E."
fi

if [ -n "${KIN_TEST_VP:-}" ]; then
  echo "== 7c. Server-side socket tests (AgentFence -> client.ts -> socket -> unit) =="
  # Root may connect to the kin-only socket; the runner still runs as $AGENT_USER.
  # vp keeps its runtime under the invoking user's home, so it runs with that HOME.
  if ! (cd "$REPO_ROOT/apps/server" && env KIN_FENCE_REAL_TESTS=1 KIN_AGENT_FENCE=on \
    "HOME=${KIN_TEST_VP_HOME:-$HOME}" "$KIN_TEST_VP" test run src/kin/fence/adversarial.real.test.ts); then
    fail "server-side socket tests failed"
  fi
fi

echo "== 8. Cleanup & verify clean machine =="
cleanup
trap - EXIT

if getent passwd "$KIN_USER" >/dev/null 2>&1 || getent passwd "$AGENT_USER" >/dev/null 2>&1; then
  fail "throwaway users still present after cleanup"
fi
if [ -n "$(systemctl list-units 'kin-agent*' --all --no-legend 2>/dev/null)" ]; then
  systemctl list-units 'kin-agent*' --all >&2 || true
  fail "kin-agent units still loaded/running in systemd after cleanup"
fi
if [ -n "$(systemctl list-unit-files 'kin-agent*' --no-legend 2>/dev/null)" ]; then
  systemctl list-unit-files 'kin-agent*' >&2 || true
  fail "kin-agent unit files still present after cleanup"
fi
if [ -n "$(find /etc/systemd/system -name '*kin-agent*' -print -quit 2>/dev/null)" ]; then
  find /etc/systemd/system -name '*kin-agent*' >&2 || true
  fail "kin-agent files or links still present under /etc/systemd/system after cleanup"
fi
for leftover in /etc/kin-agent /var/lib/kin-agent /run/kin-agent /opt/kin-agent "/home/${KIN_USER:?}"; do
  [ ! -e "$leftover" ] && [ ! -L "$leftover" ] || fail "$leftover still present after cleanup"
done

echo "PASS: host fence setup + H1 symlink defense + combined E2E verification succeeded and left the machine clean."
