#!/usr/bin/env bash
# End-to-end root verification of ops/kin/host/setup.sh's agent fence on throwaway users.
# Safe to run on CI (ubuntu-24.04 under sudo) or a clean Linux/WSL host: refuses to run if
# any kin-agent host files already exist, and cleans up every user, unit, firewall table and
# folder it creates in an EXIT trap.
#
#   sudo bash scripts/kin-host-setup.test.sh [--allow-missing-nft]
set -euo pipefail

ALLOW_MISSING_NFT=0
while [ $# -gt 0 ]; do
  case "$1" in
    --allow-missing-nft) ALLOW_MISSING_NFT=1 ;;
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

# Never touch a machine that already has a live kin-agent fence installed.
for existing in /etc/kin-agent /var/lib/kin-agent /etc/systemd/system/kin-agent.socket /etc/systemd/system/kin-agent@.service /etc/systemd/system/kin-agent-firewall.service; do
  if [ -e "$existing" ]; then
    echo "Refusing: $existing already exists on this machine." >&2
    exit 1
  fi
done

HAS_NFT=0
if command -v nft >/dev/null 2>&1; then
  HAS_NFT=1
elif [ "$ALLOW_MISSING_NFT" -eq 0 ]; then
  echo "nft is not installed. Install nftables (or pass --allow-missing-nft for partial verification)." >&2
  exit 1
fi

KIN_USER="kintest$$"
AGENT_USER="kinagent$$"
if id -u "$KIN_USER" >/dev/null 2>&1 || id -u "$AGENT_USER" >/dev/null 2>&1; then
  echo "Refusing: throwaway user $KIN_USER or $AGENT_USER already exists." >&2
  exit 1
fi

# Record pre-existing host state so cleanup restores the machine exactly as it was.
HAD_ETC_T3CODE=0
[ -e /etc/t3code ] && HAD_ETC_T3CODE=1
SLEEP_TARGETS=(sleep.target suspend.target hibernate.target hybrid-sleep.target)
UNMASK_TARGETS=()
for target in "${SLEEP_TARGETS[@]}"; do
  if [ "$(systemctl is-enabled "$target" 2>/dev/null || true)" != masked ]; then
    UNMASK_TARGETS+=("$target")
  fi
done

# Copy ops/kin/host into a root-owned directory so refuse_unsafe_source runs for real even when
# the checkout itself is owned by a non-root user (such as GitHub Actions' `runner`).
SRC_STAGE="$(mktemp -d /tmp/kin-setup-src-XXXXXX)"
chmod 0755 "$SRC_STAGE"
cp -a "$HOST_SRC/." "$SRC_STAGE/"
chown -R root:root "$SRC_STAGE"
chmod go-w "$SRC_STAGE" "$SRC_STAGE"/*

LOG_DIR="$(mktemp -d /tmp/kin-setup-logs-XXXXXX)"
LISTENER_PIDS=()

cleanup() {
  local pid target kin_uid
  for pid in "${LISTENER_PIDS[@]:-}"; do
    [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
    [ -n "$pid" ] && wait "$pid" 2>/dev/null || true
  done

  systemctl disable --now kin-agent.socket kin-agent-firewall.service >/dev/null 2>&1 || true
  systemctl stop 'kin-agent@*.service' >/dev/null 2>&1 || true
  rm -f \
    /etc/systemd/system/kin-agent.socket \
    /etc/systemd/system/kin-agent@.service \
    /etc/systemd/system/kin-agent-firewall.service
  systemctl daemon-reload >/dev/null 2>&1 || true
  systemctl reset-failed >/dev/null 2>&1 || true

  if [ "$HAS_NFT" -eq 1 ]; then
    nft delete table inet kin_agent >/dev/null 2>&1 || true
  fi

  rm -rf /etc/kin-agent /var/lib/kin-agent /run/kin-agent /opt/kin-agent

  if id -u "$KIN_USER" >/dev/null 2>&1; then
    kin_uid="$(id -u "$KIN_USER")"
    loginctl disable-linger "$KIN_USER" >/dev/null 2>&1 || true
    systemctl stop "user@${kin_uid}.service" >/dev/null 2>&1 || true
    loginctl terminate-user "$KIN_USER" >/dev/null 2>&1 || true
    userdel --remove "$KIN_USER" >/dev/null 2>&1 || true
    rm -rf "/home/$KIN_USER"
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
  fi
  if [ "${#UNMASK_TARGETS[@]}" -gt 0 ]; then
    systemctl unmask "${UNMASK_TARGETS[@]}" >/dev/null 2>&1 || true
  fi

  rm -rf "$SRC_STAGE" "$LOG_DIR"
}
trap cleanup EXIT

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

echo "== 1. Dry run (no changes) =="
"$SRC_STAGE/setup.sh" --dry-run --user "$KIN_USER" --agent-user "$AGENT_USER" >"$LOG_DIR/dry.log" 2>&1
assert_grep "useradd --system --no-create-home --home-dir /var/lib/kin-agent" "$LOG_DIR/dry.log" "dry-run shows agent useradd"
assert_grep "/etc/kin-agent/firewall\.nft" "$LOG_DIR/dry.log" "dry-run shows firewall.nft"
assert_grep "systemctl enable --now kin-agent-firewall\.service kin-agent\.socket" "$LOG_DIR/dry.log" "dry-run shows unit enable"
assert_grep "agent firewall loaded \(agents reach only port 3773 on this computer\)" "$LOG_DIR/dry.log" "dry-run shows firewall checklist line"
! id -u "$KIN_USER" >/dev/null 2>&1 || fail "dry-run created $KIN_USER"
! id -u "$AGENT_USER" >/dev/null 2>&1 || fail "dry-run created $AGENT_USER"
[ ! -e /var/lib/kin-agent ] || fail "dry-run created /var/lib/kin-agent"

echo "== 2. First real run =="
# Optional user tools (claude, codex, mise, vp, kin-current) are absent on the throwaway user,
# so setup.sh exits 1 on those unrelated checklist items; we assert every fence check explicitly.
"$SRC_STAGE/setup.sh" --user "$KIN_USER" --agent-user "$AGENT_USER" >"$LOG_DIR/run1.log" 2>&1 || true
echo "--- Checklist from run 1 ---"
sed -n '/^Avalon Flow host checklist/,$p' "$LOG_DIR/run1.log"

assert_grep "✓ agent user $AGENT_USER exists, no login, no extra groups" "$LOG_DIR/run1.log" "check 1: agent user"
assert_grep "✓ agent folders owned correctly \(/var/lib/kin-agent\)" "$LOG_DIR/run1.log" "check 2: agent folders"
assert_grep "✓ Landlock on \((setpriv|kernel) can fence a folder" "$LOG_DIR/run1.log" "check 5: Landlock"

if [ "$HAS_NFT" -eq 1 ]; then
  assert_grep "✓ agent runner socket listening \(/run/kin-agent/runner\.sock, $KIN_USER only\)" "$LOG_DIR/run1.log" "check 3: runner socket"
  assert_grep "✓ agent firewall loaded \(agents reach only port 3773 on this computer\)" "$LOG_DIR/run1.log" "check 4: firewall loaded"
  assert_grep "✓ fence self-test: an agent run can't read ~$KIN_USER/\.t3, can't reach 127\.0\.0\.1:<other port>, can write its own folder" "$LOG_DIR/run1.log" "check 6: fence self-test"
else
  echo "NOTE: nft is absent on this machine (--allow-missing-nft): checks 3, 4, and the loopback part of check 6 failed as expected (fail-closed)."
  assert_grep "✗ agent runner socket listening \(/run/kin-agent/runner\.sock, $KIN_USER only\)" "$LOG_DIR/run1.log" "fail-closed socket without nft"
  assert_grep "✗ agent firewall loaded \(agents reach only port 3773 on this computer\)" "$LOG_DIR/run1.log" "firewall check reports missing nft"
  assert_grep "✗ fence self-test:" "$LOG_DIR/run1.log" "self-test fails honestly without nft"
fi

echo "== 3. systemd-analyze verify =="
if [ "$HAS_NFT" -eq 1 ]; then
  systemd-analyze verify \
    /etc/systemd/system/kin-agent-firewall.service \
    /etc/systemd/system/kin-agent.socket \
    /etc/systemd/system/kin-agent@.service
else
  # Without nftables installed, systemd-analyze verify flags only the missing /usr/sbin/nft binary.
  verify_out="$(systemd-analyze verify \
    /etc/systemd/system/kin-agent-firewall.service \
    /etc/systemd/system/kin-agent.socket \
    /etc/systemd/system/kin-agent@.service 2>&1 || true)"
  unexpected="$(printf '%s\n' "$verify_out" | grep -v 'Command /usr/sbin/nft is not executable' | grep -v '^[[:space:]]*$' || true)"
  if [ -n "$unexpected" ]; then
    echo "$unexpected" >&2
    fail "systemd-analyze verify reported unexpected warnings"
  fi
fi

echo "== 4. Second real run (idempotency) =="
"$SRC_STAGE/setup.sh" --user "$KIN_USER" --agent-user "$AGENT_USER" >"$LOG_DIR/run2.log" 2>&1 || true
assert_grep "^Agent user $AGENT_USER exists\.$" "$LOG_DIR/run2.log" "run 2: agent user already exists"
assert_grep "^Agent folders at /var/lib/kin-agent are current\.$" "$LOG_DIR/run2.log" "run 2: agent folders current"
assert_grep "^/etc/kin-agent/firewall\.nft is current\.$" "$LOG_DIR/run2.log" "run 2: firewall.nft current"
assert_grep "^/etc/kin-agent/version is current\.$" "$LOG_DIR/run2.log" "run 2: version current"
assert_grep "^/etc/systemd/system/kin-agent-firewall\.service is current\.$" "$LOG_DIR/run2.log" "run 2: firewall unit current"
assert_grep "^/etc/systemd/system/kin-agent\.socket is current\.$" "$LOG_DIR/run2.log" "run 2: socket unit current"
assert_grep "^/etc/systemd/system/kin-agent@\.service is current\.$" "$LOG_DIR/run2.log" "run 2: runner unit current"
if grep -E "^\+ .*(kin-agent|firewall\.nft|$AGENT_USER)" "$LOG_DIR/run2.log"; then
  fail "run 2 executed mutating fence commands"
fi
if [ "$HAS_NFT" -eq 1 ]; then
  assert_grep "^kin-agent-firewall\.service is current and active\.$" "$LOG_DIR/run2.log" "run 2: firewall active"
  assert_grep "^kin-agent\.socket is current and active\.$" "$LOG_DIR/run2.log" "run 2: socket active"
fi

echo "== 5. Security boundary assertions =="
# (a) Agent user cannot read service user's home or ~/.t3.
install -d -m 0700 -o "$KIN_USER" -g "$KIN_USER" "/home/$KIN_USER/.t3"
printf 'secret-canary\n' >"/home/$KIN_USER/.t3/canary"
chown "$KIN_USER:$KIN_USER" "/home/$KIN_USER/.t3/canary"
chmod 0600 "/home/$KIN_USER/.t3/canary"
if runuser -u "$AGENT_USER" -- ls "/home/$KIN_USER" >/dev/null 2>&1; then
  fail "$AGENT_USER was able to list /home/$KIN_USER"
fi
if runuser -u "$AGENT_USER" -- cat "/home/$KIN_USER/.t3/canary" >/dev/null 2>&1; then
  fail "$AGENT_USER was able to read /home/$KIN_USER/.t3/canary"
fi

# (b) Neither agent user nor service user has sudo or any privileged group.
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

# (c) Unit walls: ProtectHome=tmpfs hides ~kin while BindReadOnlyPaths exposes only a bound toolchain dir,
# and work/ is writable while in/ is read-only to kin-agent.
install -d -m 0755 -o "$KIN_USER" -g "$KIN_USER" "/home/$KIN_USER/.local/share/mise/installs"
printf 'toolchain-ok\n' >"/home/$KIN_USER/.local/share/mise/installs/probe.txt"
chown "$KIN_USER:$KIN_USER" "/home/$KIN_USER/.local/share/mise/installs/probe.txt"
chmod 0644 "/home/$KIN_USER/.local/share/mise/installs/probe.txt"
printf 'input-ok\n' >"/var/lib/kin-agent/in/input.txt"
chown "$KIN_USER:$AGENT_USER" "/var/lib/kin-agent/in/input.txt"
chmod 0640 "/var/lib/kin-agent/in/input.txt"

systemd-run --quiet --pipe --wait \
  -p "User=$AGENT_USER" \
  -p "Group=$AGENT_USER" \
  -p WorkingDirectory=/var/lib/kin-agent/work \
  -p ProtectHome=tmpfs \
  -p ProtectSystem=strict \
  -p "ReadWritePaths=/var/lib/kin-agent/work /var/lib/kin-agent/homes" \
  -p ReadOnlyPaths=/var/lib/kin-agent/in \
  -p "BindReadOnlyPaths=-/home/$KIN_USER/.local/share/mise/installs" \
  -p PrivateTmp=yes \
  -p PrivateDevices=yes \
  -p NoNewPrivileges=yes \
  -p RestrictSUIDSGID=yes \
  -p "InaccessiblePaths=-/mnt -/media -/run/WSL" \
  -- /usr/bin/python3 -c '
import os, sys
kin_user = sys.argv[1]
assert not os.path.exists(f"/home/{kin_user}/.t3"), "~/.t3 leaked past ProtectHome=tmpfs"
assert open(f"/home/{kin_user}/.local/share/mise/installs/probe.txt").read().strip() == "toolchain-ok"
assert open("/var/lib/kin-agent/in/input.txt").read().strip() == "input-ok"
try:
    open("/var/lib/kin-agent/in/escape", "w").close()
    sys.exit(20)
except OSError:
    pass
p = "/var/lib/kin-agent/work/write-test"
open(p, "w").write("ok\n")
assert open(p).read() == "ok\n"
os.remove(p)
' "$KIN_USER"

# (d) Firewall table, empty chain internet, and socket permissions (when nft is available).
if [ "$HAS_NFT" -eq 1 ]; then
  nft -n list table inet kin_agent >"$LOG_DIR/nft.txt"
  echo "--- nft -n list table inet kin_agent ---"
  cat "$LOG_DIR/nft.txt"
  nft -n list chain inet kin_agent internet >"$LOG_DIR/nft-internet.txt"
  # chain internet must exist and contain zero rules (empty = full internet accepted).
  internet_body="$(sed -n '/chain internet {/,/}/p' "$LOG_DIR/nft-internet.txt" | sed '1d;$d' | tr -d '[:space:]')"
  [ -z "$internet_body" ] || fail "chain internet is not empty: $internet_body"
  grep -q 'policy accept;' "$LOG_DIR/nft.txt" || fail "chain out does not have policy accept"

  # Agent user must not be able to connect to the kin-only runner socket.
  if runuser -u "$AGENT_USER" -- /usr/bin/python3 -c '
import socket, sys
s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
try:
    s.connect("/run/kin-agent/runner.sock")
    s.close()
    sys.exit(0)
except PermissionError:
    sys.exit(1)
'; then
    fail "$AGENT_USER was able to connect to /run/kin-agent/runner.sock"
  fi

  # Before F2 ships runner.py, a connection from $KIN_USER must skip cleanly and leave the socket active with no failed units.
  runuser -u "$KIN_USER" -- /usr/bin/python3 -c '
import socket
s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
s.connect("/run/kin-agent/runner.sock")
s.close()
'
  sleep 0.2
  systemctl is-active --quiet kin-agent.socket || fail "kin-agent.socket stopped after stray connection before F2"
  if systemctl list-units --state=failed --no-legend 'kin-agent*' | grep -q kin-agent; then
    fail "stray connection before F2 left a failed kin-agent unit"
  fi
fi

echo "== 6. Cleanup & verify clean machine =="
cleanup
trap - EXIT

if getent passwd "$KIN_USER" >/dev/null 2>&1 || getent passwd "$AGENT_USER" >/dev/null 2>&1; then
  fail "throwaway users still present after cleanup"
fi
if systemctl list-unit-files | grep -q kin-agent; then
  fail "kin-agent unit files still present after cleanup"
fi
if [ "$HAS_NFT" -eq 1 ] && nft list tables | grep -q kin_agent; then
  fail "kin_agent nft table still present after cleanup"
fi
for leftover in /etc/kin-agent /var/lib/kin-agent /run/kin-agent "/home/$KIN_USER"; do
  [ ! -e "$leftover" ] || fail "$leftover still present after cleanup"
done

echo "PASS: host fence setup verification succeeded and left the machine clean."
