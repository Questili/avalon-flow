#!/usr/bin/env bash
# End-to-end root verification of ops/kin/host/setup.sh's agent fence on throwaway users.
# Safe to run on CI (ubuntu-24.04 under sudo) or a developer's Linux/WSL host: refuses to run
# if any real kin-agent files, /opt/kin-agent, /etc/t3code/policy.json, the nft table, or
# the throwaway users already exist, and cleans up everything it creates in an EXIT trap.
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

NFT_BIN="$(command -v nft 2>/dev/null || { [ -x /usr/sbin/nft ] && echo /usr/sbin/nft; } || true)"
HAS_NFT=0
if [ -n "$NFT_BIN" ]; then
  HAS_NFT=1
elif [ "$ALLOW_MISSING_NFT" -eq 0 ]; then
  echo "nft is not installed. Install nftables (or pass --allow-missing-nft for partial verification)." >&2
  exit 1
fi

# Never touch a machine that already has a live kin-agent fence, /opt/kin-agent,
# an existing T3 managed policy, or an existing kin_agent nft table (S9).
for existing in \
  /etc/kin-agent \
  /var/lib/kin-agent \
  /opt/kin-agent \
  /etc/t3code/policy.json \
  /etc/systemd/system/kin-agent.socket \
  /etc/systemd/system/kin-agent@.service \
  /etc/systemd/system/kin-agent-firewall.service; do
  if [ -e "$existing" ] || [ -L "$existing" ]; then
    echo "Refusing: $existing already exists on this machine." >&2
    exit 1
  fi
done
if [ "$HAS_NFT" -eq 1 ] && "$NFT_BIN" list table inet kin_agent >/dev/null 2>&1; then
  echo "Refusing: nft table inet kin_agent already exists on this machine." >&2
  exit 1
fi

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
OUTSIDE_NS="kinout$$"
OUTSIDE_VETH="ko$$"
OUTSIDE_CREATED=0

cleanup() {
  local pid kin_uid
  for pid in "${LISTENER_PIDS[@]:-}"; do
    [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
    [ -n "$pid" ] && wait "$pid" 2>/dev/null || true
  done

  if [ "$OUTSIDE_CREATED" -eq 1 ]; then
    ip netns del "$OUTSIDE_NS" >/dev/null 2>&1 || true
    ip link del "$OUTSIDE_VETH" >/dev/null 2>&1 || true
  fi

  systemctl disable --now kin-agent.socket kin-agent-firewall.service >/dev/null 2>&1 || true
  systemctl stop 'kin-agent@*.service' >/dev/null 2>&1 || true
  rm -f \
    /etc/systemd/system/kin-agent.socket \
    /etc/systemd/system/kin-agent@.service \
    /etc/systemd/system/kin-agent-firewall.service
  systemctl daemon-reload >/dev/null 2>&1 || true
  # Reset only the units this test created, never unrelated failed units on a developer host (S9).
  systemctl reset-failed kin-agent.socket kin-agent-firewall.service 'kin-agent@*.service' >/dev/null 2>&1 || true

  if [ "$HAS_NFT" -eq 1 ]; then
    "$NFT_BIN" delete table inet kin_agent >/dev/null 2>&1 || true
  fi

  rm -rf /etc/kin-agent /var/lib/kin-agent /run/kin-agent /opt/kin-agent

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

echo "== 1. Pre-flight guards (S5) and dry run =="
if "$SRC_STAGE/setup.sh" --user "$KIN_USER" --agent-user nobody >"$LOG_DIR/bad-agent.log" 2>&1; then
  fail "setup.sh accepted existing system user nobody as --agent-user"
fi
assert_grep "Refusing:" "$LOG_DIR/bad-agent.log" "refuses nobody as --agent-user"

"$SRC_STAGE/setup.sh" --dry-run --user "$KIN_USER" --agent-user "$AGENT_USER" >"$LOG_DIR/dry.log" 2>&1
assert_grep "useradd --system --user-group --no-create-home --home-dir /var/lib/kin-agent" "$LOG_DIR/dry.log" "dry-run shows agent useradd"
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
  echo "NOTE: nft is absent on this machine (--allow-missing-nft): checks 3, 4, and check 6 failed as expected (fail-closed)."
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

echo "== 5. Account, filesystem, and S4/S5 checks =="
# (a) Agent user cannot read service user's home or ~/.t3.
runuser -u "$KIN_USER" -- install -d -m 0700 "/home/$KIN_USER/.t3"
runuser -u "$KIN_USER" -- sh -c 'printf "secret-canary\n" >"$1" && chmod 0600 "$1"' sh "/home/$KIN_USER/.t3/canary"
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

# (c) S5 symlink refusal check on /var/lib/kin-agent/work.
mv /var/lib/kin-agent/work /var/lib/kin-agent/work.real
ln -s /tmp /var/lib/kin-agent/work
if "$SRC_STAGE/setup.sh" --user "$KIN_USER" --agent-user "$AGENT_USER" >"$LOG_DIR/symlink.log" 2>&1; then
  rm -f /var/lib/kin-agent/work
  mv /var/lib/kin-agent/work.real /var/lib/kin-agent/work
  fail "setup.sh accepted symlinked /var/lib/kin-agent/work"
fi
rm -f /var/lib/kin-agent/work
mv /var/lib/kin-agent/work.real /var/lib/kin-agent/work
assert_grep "is a symlink" "$LOG_DIR/symlink.log" "setup.sh refuses symlink under /var/lib/kin-agent"

if [ "$HAS_NFT" -eq 1 ]; then
  echo "== 6. Firewall table, S4 flush detection, socket gating, and REAL kin-agent@.service run =="
  "$NFT_BIN" list table inet kin_agent >"$LOG_DIR/nft.txt"
  echo "--- nft list table inet kin_agent ---"
  cat "$LOG_DIR/nft.txt"
  "$NFT_BIN" -n list table inet kin_agent >"$LOG_DIR/nft-numeric.txt"
  echo "--- nft -n list table inet kin_agent ---"
  cat "$LOG_DIR/nft-numeric.txt"

  "$NFT_BIN" list chain inet kin_agent internet >"$LOG_DIR/nft-internet.txt"
  internet_body="$(sed -n '/chain internet {/,/}/p' "$LOG_DIR/nft-internet.txt" | sed '1d;$d' | tr -d '[:space:]')"
  [ -z "$internet_body" ] || fail "chain internet is not empty: $internet_body"
  grep -q 'policy accept;' "$LOG_DIR/nft.txt" || fail "chain out does not have policy accept"
  grep -Eq 'priority (mangle|-150);' "$LOG_DIR/nft.txt" || fail "chain out is not hooked at priority -150"
  grep -q 'priority -150;' "$LOG_DIR/nft-numeric.txt" || fail "nft -n did not show priority -150"
  agent_uid="$(id -u "$AGENT_USER")"
  grep -q "meta skuid $agent_uid " "$LOG_DIR/nft-numeric.txt" || fail "nft -n did not print numeric uid $agent_uid"

  # S4: deleting table inet kin_agent (as an external `nft flush ruleset` would) must be detected
  # and restored on re-running setup.sh.
  "$NFT_BIN" delete table inet kin_agent
  "$SRC_STAGE/setup.sh" --user "$KIN_USER" --agent-user "$AGENT_USER" >"$LOG_DIR/run-after-flush.log" 2>&1 || true
  assert_grep "systemctl restart kin-agent-firewall\.service" "$LOG_DIR/run-after-flush.log" "setup.sh restores flushed nft table"
  assert_grep "✓ agent firewall loaded" "$LOG_DIR/run-after-flush.log" "firewall check passes after restore"

  # Agent user must receive PermissionError (not FileNotFoundError) on /run/kin-agent/runner.sock (S11).
  runuser -u "$AGENT_USER" -- /usr/bin/python3 -I -c '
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

  # Before F2 ships runner.py, a connection from $KIN_USER must skip cleanly via ConditionPathExists
  # and leave kin-agent.socket active with zero failed units.
  runuser -u "$KIN_USER" -- /usr/bin/python3 -I -c '
import socket
s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
s.connect("/run/kin-agent/runner.sock")
s.close()
'
  sleep 0.3
  systemctl is-active --quiet kin-agent.socket || fail "kin-agent.socket stopped after stray connection before F2"
  if systemctl list-units --state=failed --no-legend 'kin-agent*' | grep -q kin-agent; then
    fail "stray connection before F2 left a failed kin-agent unit"
  fi

  # Pick a free ephemeral port for T3CODE_PORT so we test our own allowed-port listener
  # without touching port 3773 on any host, and also prove port-change reload works.
  ALLOWED_PORT="$(/usr/bin/python3 -I -c '
import socket
s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
s.bind(("127.0.0.1", 0))
p = s.getsockname()[1]
s.close()
print(p)
')"
  runuser -u "$KIN_USER" -- sh -c 'printf "T3CODE_PORT=%s\n" "$1" >"$2" && chmod 0600 "$2"' sh "$ALLOWED_PORT" "/home/$KIN_USER/.t3/service.env"
  "$SRC_STAGE/setup.sh" --user "$KIN_USER" --agent-user "$AGENT_USER" >"$LOG_DIR/run-port.log" 2>&1 || true
  assert_grep "✓ agent firewall loaded \(agents reach only port $ALLOWED_PORT on this computer\)" "$LOG_DIR/run-port.log" "port reload check"

  # Start our own listeners:
  # 1. Allowed server port on 127.0.0.1:$ALLOWED_PORT
  /usr/bin/python3 -I -c '
import socket, sys
s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(("127.0.0.1", int(sys.argv[1])))
s.listen(8)
while True:
    c, _ = s.accept()
    try: c.sendall(b"allowed-ok")
    finally: c.close()
' "$ALLOWED_PORT" &
  LISTENER_PIDS+=("$!")

  # 2. Dual-stack "other service" listener on :: (IPV6_V6ONLY=0) -> 127.0.0.1, ::1, and host primary IP
  OTHER_PORT_FILE="$LOG_DIR/other-port"
  /usr/bin/python3 -I -c '
import os, socket, sys
pf, forbidden = sys.argv[1], int(sys.argv[2])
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
    p = s.getsockname()[1]
    if p != forbidden: break
    s.close()
s.listen(16)
open(pf + ".tmp", "w").write(f"{p} {dual}\n")
os.replace(pf + ".tmp", pf)
while True:
    c, _ = s.accept()
    try: c.sendall(b"other-ok")
    finally: c.close()
' "$OTHER_PORT_FILE" "$ALLOWED_PORT" &
  LISTENER_PIDS+=("$!")
  OTHER_PORT=""
  DUAL_STACK=0
  for _ in $(seq 1 50); do
    if [ -s "$OTHER_PORT_FILE" ]; then
      read -r OTHER_PORT DUAL_STACK <"$OTHER_PORT_FILE"
      break
    fi
    sleep 0.05
  done
  [ -n "$OTHER_PORT" ] || fail "other-service listener did not start"

  HOST_IP="$(ip -4 -o addr show scope global 2>/dev/null | awk '{sub(/\/.*/, "", $4); print $4; exit}')"

  # 3. Local stand-in for an outside (non-host-owned) internet address via a throwaway netns + veth pair
  # (RFC 5737 198.51.100.2 on peer netns; neither local, nor docker0/br-*, nor 169.254/16).
  OUTSIDE_PORT=18080
  ip netns add "$OUTSIDE_NS"
  ip link add "$OUTSIDE_VETH" type veth peer name peer0 netns "$OUTSIDE_NS"
  OUTSIDE_CREATED=1
  ip addr add 198.51.100.1/30 dev "$OUTSIDE_VETH"
  ip link set "$OUTSIDE_VETH" up
  ip -n "$OUTSIDE_NS" link set lo up
  ip -n "$OUTSIDE_NS" addr add 198.51.100.2/30 dev peer0
  ip -n "$OUTSIDE_NS" link set peer0 up
  ip -n "$OUTSIDE_NS" route add default via 198.51.100.1 dev peer0
  ip netns exec "$OUTSIDE_NS" /usr/bin/python3 -I -c '
import socket, sys
s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(("198.51.100.2", int(sys.argv[1])))
s.listen(8)
while True:
    c, _ = s.accept()
    try: c.sendall(b"outside-ok")
    finally: c.close()
' "$OUTSIDE_PORT" &
  LISTENER_PIDS+=("$!")
  sleep 0.2

  # Confirm $KIN_USER can reach every listener before running the real agent unit.
  runuser -u "$KIN_USER" -- /usr/bin/python3 -I -c '
import socket, sys
other_port, dual, host_ip, outside_port = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3], int(sys.argv[4])
checks = [(socket.AF_INET, "127.0.0.1", other_port, b"other-ok"), (socket.AF_INET, "198.51.100.2", outside_port, b"outside-ok")]
if dual: checks.append((socket.AF_INET6, "::1", other_port, b"other-ok"))
if host_ip: checks.append((socket.AF_INET, host_ip, other_port, b"other-ok"))
for fam, ip, port, want in checks:
    s = socket.socket(fam, socket.SOCK_STREAM)
    s.settimeout(3)
    try:
        s.connect((ip, port))
        got = s.recv(len(want))
        assert got == want, f"{ip}:{port} got {got!r}"
    finally:
        s.close()
' "$OTHER_PORT" "$DUAL_STACK" "$HOST_IP" "$OUTSIDE_PORT"

  # Stage a probe runner at ~kin/kin-current/ops/kin/agent/runner.py + toolchain & input canaries
  # so connecting to /run/kin-agent/runner.sock exercises the REAL installed kin-agent@.service!
  runuser -u "$KIN_USER" -- install -d -m 0755 \
    "/home/$KIN_USER/kin-builds/test/ops/kin/agent" \
    "/home/$KIN_USER/.local/share/mise/installs"
  runuser -u "$KIN_USER" -- ln -sfn "/home/$KIN_USER/kin-builds/test" "/home/$KIN_USER/kin-current"
  runuser -u "$KIN_USER" -- sh -c 'printf "toolchain-ok\n" >"$1" && chmod 0644 "$1"' sh "/home/$KIN_USER/.local/share/mise/installs/probe.txt"
  runuser -u "$KIN_USER" -- sh -c 'printf "input-ok\n" >"$1" && chmod 0640 "$1"' sh "/var/lib/kin-agent/in/input.txt"

  runuser -u "$KIN_USER" -- tee "/home/$KIN_USER/kin-builds/test/ops/kin/agent/runner.py" >/dev/null <<'PY'
import json, os, socket, sys

# Accepted socket from systemd Accept=yes arrives on fd 3 (LISTEN_FDS=1).
sock = socket.fromfd(3, socket.AF_UNIX, socket.SOCK_STREAM)
req = json.loads(sock.recv(65536).decode("utf-8"))

kin_user = req["kin_user"]
allowed_port = req["allowed_port"]
other_port = req["other_port"]
dual = req["dual"]
host_ip = req["host_ip"]
outside_port = req["outside_port"]

def try_connect(fam, addr, port, timeout=3.0):
    s = socket.socket(fam, socket.SOCK_STREAM)
    s.settimeout(timeout)
    try:
        s.connect((addr, port))
        data = s.recv(32).decode("utf-8", "replace")
        return {"ok": True, "data": data}
    except ConnectionRefusedError as e:
        return {"ok": False, "error": "refused", "errno": e.errno}
    except TimeoutError:
        return {"ok": False, "error": "timeout"}
    except OSError as e:
        return {"ok": False, "error": type(e).__name__, "errno": e.errno}
    finally:
        s.close()

# Check /run contents, /proc visibility, address families, home/toolchain/in/work isolation.
run_entries = sorted(os.listdir("/run"))
resolve_entries = sorted(os.listdir("/run/systemd/resolve")) if os.path.isdir("/run/systemd/resolve") else []
proc_pids = [int(p) for p in os.listdir("/proc") if p.isdigit()]

in_writable = False
try:
    open("/var/lib/kin-agent/in/escape", "w").close()
    in_writable = True
except OSError:
    pass

work_probe = "/var/lib/kin-agent/work/real-unit-probe"
open(work_probe, "w").write("work-ok\n")
work_read = open(work_probe).read().strip()
os.remove(work_probe)

netlink_blocked = False
try:
    nl = socket.socket(socket.AF_NETLINK, socket.SOCK_RAW)
    nl.close()
except OSError:
    netlink_blocked = True

res = {
    "uid": os.getuid(),
    "groups": sorted(os.getgroups()),
    "t3_exists": os.path.exists(f"/home/{kin_user}/.t3"),
    "toolchain": open(f"/home/{kin_user}/.local/share/mise/installs/probe.txt").read().strip(),
    "input": open("/var/lib/kin-agent/in/input.txt").read().strip(),
    "in_writable": in_writable,
    "work_read": work_read,
    "run_entries": run_entries,
    "resolve_entries": resolve_entries,
    "has_dbus_sock": os.path.exists("/run/dbus/system_bus_socket"),
    "has_journal_sock": os.path.exists("/run/systemd/journal/socket"),
    "has_runner_sock": os.path.exists("/run/kin-agent/runner.sock"),
    "proc_pids_count": len(proc_pids),
    "netlink_blocked": netlink_blocked,
    "allowed": try_connect(socket.AF_INET, "127.0.0.1", allowed_port),
    "loopback_other": try_connect(socket.AF_INET, "127.0.0.1", other_port),
    "ipv6_loopback": try_connect(socket.AF_INET6, "::1", other_port) if dual else None,
    "host_ip": try_connect(socket.AF_INET, host_ip, other_port) if host_ip else None,
    "metadata": try_connect(socket.AF_INET, "169.254.169.254", 80),
    "outside": try_connect(socket.AF_INET, "198.51.100.2", outside_port),
}
sock.sendall(json.dumps(res).encode("utf-8"))
sock.close()
PY
  runuser -u "$KIN_USER" -- chmod 0755 "/home/$KIN_USER/kin-builds/test/ops/kin/agent/runner.py"

  # Invoke the REAL installed kin-agent.socket -> kin-agent@.service as $KIN_USER!
  runuser -u "$KIN_USER" -- /usr/bin/python3 -I -c '
import json, socket, sys
kin_user, agent_uid, agent_gid, allowed_port, other_port, dual, host_ip, outside_port = (
    sys.argv[1], int(sys.argv[2]), int(sys.argv[3]),
    int(sys.argv[4]), int(sys.argv[5]), int(sys.argv[6]), sys.argv[7], int(sys.argv[8]),
)
s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
s.settimeout(15)
s.connect("/run/kin-agent/runner.sock")
s.sendall(json.dumps({
    "kin_user": kin_user,
    "allowed_port": allowed_port,
    "other_port": other_port,
    "dual": dual,
    "host_ip": host_ip,
    "outside_port": outside_port,
}).encode("utf-8"))
chunks = []
while True:
    b = s.recv(65536)
    if not b: break
    chunks.append(b)
s.close()
raw = b"".join(chunks).decode("utf-8")
assert raw, "empty response from real kin-agent@.service"
r = json.loads(raw)
print("Real kin-agent@.service probe result:", json.dumps(r, indent=2))
assert r["uid"] == agent_uid, f"uid mismatch: {r}"
assert r["groups"] == [agent_gid], f"groups mismatch: {r}"
assert r["t3_exists"] is False, f"~/.t3 leaked: {r}"
assert r["toolchain"] == "toolchain-ok", f"toolchain bind failed: {r}"
assert r["input"] == "input-ok", f"in/ read failed: {r}"
assert r["in_writable"] is False, f"in/ was writable: {r}"
assert r["work_read"] == "work-ok", f"work/ write failed: {r}"
assert r["has_dbus_sock"] is False, f"dbus socket exposed: {r}"
assert r["has_journal_sock"] is False, f"journal socket exposed: {r}"
assert r["has_runner_sock"] is False, f"runner socket exposed inside /run: {r}"
assert "io.systemd.Resolve" not in r["resolve_entries"], f"resolve control socket exposed: {r}"
assert r["proc_pids_count"] == 1, f"other PIDs visible in /proc: {r}"
assert r["netlink_blocked"] is True, f"AF_NETLINK not blocked: {r}"
assert r["allowed"] == {"ok": True, "data": "allowed-ok"}, f"allowed port blocked: {r}"
assert r["loopback_other"]["error"] == "refused", f"127.0.0.1 other port not refused: {r}"
if dual:
    assert r["ipv6_loopback"]["error"] == "refused", f"::1 other port not refused: {r}"
if host_ip:
    assert r["host_ip"]["error"] == "refused", f"host primary IP not refused: {r}"
assert r["metadata"]["error"] == "refused", f"169.254.169.254 not immediately refused: {r}"
assert r["outside"] == {"ok": True, "data": "outside-ok"}, f"outside address not accepted: {r}"
' "$KIN_USER" "$agent_uid" "$(id -g "$AGENT_USER")" "$ALLOWED_PORT" "$OTHER_PORT" "$DUAL_STACK" "$HOST_IP" "$OUTSIDE_PORT"

  # Re-verify listeners are still alive after the real unit run (no false-refused timing hole).
  runuser -u "$KIN_USER" -- /usr/bin/python3 -I -c '
import socket, sys
s = socket.create_connection(("127.0.0.1", int(sys.argv[1])), timeout=3)
assert s.recv(8) == b"other-ok"
s.close()
' "$OTHER_PORT"

  echo "== 7. Isolated unshare --net proof: priority -150 catches Docker NAT DNAT, docker0 bridge, and fd00:ec2::254 =="
  unshare --net -- bash -euo pipefail -c '
NFT="$1"
AGENT="$2"
FW_FILE="$3"
ip link set lo up
ip link add eth0 type dummy
ip link set eth0 up
ip addr add 192.0.2.10/24 dev eth0
ip route add default via 192.0.2.1 dev eth0
ip -6 addr add 2001:db8::10/64 dev eth0 nodad
ip -6 route add default via 2001:db8::1 dev eth0
ip link add docker0 type dummy
ip link set docker0 up
ip addr add 172.17.0.1/16 dev docker0

# Simulate Docker -p 5432:5432 nat OUTPUT DNAT at priority dstnat (-100)
"$NFT" -f - <<EOF
table ip docker_nat_sim {
  chain output {
    type nat hook output priority dstnat; policy accept;
    ip daddr 192.0.2.10 tcp dport 5432 dnat to 172.17.0.2:5432
  }
}
EOF
"$NFT" -f "$FW_FILE"

# Confirm Docker-published port (192.0.2.10:5432), container bridge IP (172.17.0.2:5432),
# host global IPv6 (2001:db8::10), and IPv6 metadata (fd00:ec2::254) are all rejected.
runuser -u "$AGENT" -- /usr/bin/python3 -I -c "
import socket
for label, fam, addr, port in [
    (\"docker-published\", socket.AF_INET, \"192.0.2.10\", 5432),
    (\"docker-bridge\", socket.AF_INET, \"172.17.0.2\", 5432),
    (\"host-v6\", socket.AF_INET6, \"2001:db8::10\", 5432),
    (\"imds-v6\", socket.AF_INET6, \"fd00:ec2::254\", 80),
]:
    s = socket.socket(fam, socket.SOCK_STREAM)
    s.settimeout(3)
    try:
        s.connect((addr, port))
        raise AssertionError(f\"{label} unexpectedly connected\")
    except ConnectionRefusedError:
        print(f\"  refused: {label} ({addr}:{port})\")
    finally:
        s.close()
"
' _ "$NFT_BIN" "$AGENT_USER" /etc/kin-agent/firewall.nft
fi

echo "== 8. Cleanup & verify clean machine =="
cleanup
trap - EXIT

if getent passwd "$KIN_USER" >/dev/null 2>&1 || getent passwd "$AGENT_USER" >/dev/null 2>&1; then
  fail "throwaway users still present after cleanup"
fi
if systemctl list-unit-files | grep -q kin-agent; then
  fail "kin-agent unit files still present after cleanup"
fi
if [ "$HAS_NFT" -eq 1 ] && "$NFT_BIN" list tables | grep -q kin_agent; then
  fail "kin_agent nft table still present after cleanup"
fi
for leftover in /etc/kin-agent /var/lib/kin-agent /run/kin-agent /opt/kin-agent "/home/${KIN_USER:?}"; do
  [ ! -e "$leftover" ] || fail "$leftover still present after cleanup"
done

echo "PASS: host fence setup verification succeeded and left the machine clean."
