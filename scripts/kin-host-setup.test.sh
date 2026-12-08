#!/usr/bin/env bash
# End-to-end root verification of ops/kin/host/setup.sh's agent fence (slice F1') on throwaway users.
# Safe to run on CI (ubuntu-24.04 under sudo) or a developer's Linux/WSL host: refuses to run
# if any real kin-agent files, /opt/kin-agent, /etc/t3code/policy.json, or the throwaway users
# already exist, and cleans up everything it creates in an EXIT trap (including legacy firewall
# artifacts if present).
#
#   sudo bash scripts/kin-host-setup.test.sh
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
  /etc/systemd/system/kin-agent-firewall.service; do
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
HAD_APPARMOR_BWRAP=0
[ -e /etc/apparmor.d/bwrap ] && HAD_APPARMOR_BWRAP=1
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

cleanup() {
  local kin_uid
  systemctl disable --now kin-agent.socket kin-agent-firewall.service >/dev/null 2>&1 || true
  systemctl stop 'kin-agent@*.service' kin-agent.slice >/dev/null 2>&1 || true
  rm -f \
    /etc/systemd/system/kin-agent.slice \
    /etc/systemd/system/kin-agent.socket \
    /etc/systemd/system/kin-agent@.service \
    /etc/systemd/system/kin-agent-firewall.service
  systemctl daemon-reload >/dev/null 2>&1 || true
  # Reset only the units this test created, never unrelated failed units on a developer host (S9).
  systemctl reset-failed kin-agent.socket kin-agent.slice kin-agent-firewall.service 'kin-agent@*.service' >/dev/null 2>&1 || true

  # Also clean up legacy nft table if a pre-rework host had one.
  if command -v nft >/dev/null 2>&1 && nft list table inet kin_agent >/dev/null 2>&1; then
    nft delete table inet kin_agent >/dev/null 2>&1 || true
  fi

  rm -rf /etc/kin-agent /var/lib/kin-agent /run/kin-agent /opt/kin-agent

  if [ "$HAD_APPARMOR_BWRAP" -eq 0 ] && [ -e /etc/apparmor.d/bwrap ]; then
    if command -v apparmor_parser >/dev/null 2>&1; then
      apparmor_parser -R /etc/apparmor.d/bwrap >/dev/null 2>&1 || true
    fi
    rm -f /etc/apparmor.d/bwrap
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
assert_grep "/etc/systemd/system/kin-agent\.slice" "$LOG_DIR/dry.log" "dry-run shows kin-agent.slice"
assert_grep "systemctl enable --now kin-agent\.socket" "$LOG_DIR/dry.log" "dry-run shows socket enable"
assert_grep "sandbox tools installed \(bubblewrap" "$LOG_DIR/dry.log" "dry-run shows sandbox tools check"
assert_grep "sandbox can start here \(AppArmor:" "$LOG_DIR/dry.log" "dry-run shows sandbox start check"
! id -u "$KIN_USER" >/dev/null 2>&1 || fail "dry-run created $KIN_USER"
! id -u "$AGENT_USER" >/dev/null 2>&1 || fail "dry-run created $AGENT_USER"
[ ! -e /var/lib/kin-agent ] || fail "dry-run created /var/lib/kin-agent"

echo "== 2. First real run (before F2' runner files exist) =="
"$SRC_STAGE/setup.sh" --user "$KIN_USER" --agent-user "$AGENT_USER" >"$LOG_DIR/run1.log" 2>&1 || true
echo "--- Checklist from run 1 ---"
sed -n '/^Avalon Flow host checklist/,$p' "$LOG_DIR/run1.log"

assert_grep "✓ agent user $AGENT_USER exists, no login, no extra groups" "$LOG_DIR/run1.log" "check 1: agent user"
assert_grep "✓ agent folders owned correctly \(/var/lib/kin-agent\)" "$LOG_DIR/run1.log" "check 2: agent folders"
assert_grep "✓ agent runner socket listening \(/run/kin-agent/runner\.sock, $KIN_USER only\)" "$LOG_DIR/run1.log" "check 3: runner socket"
assert_grep "✓ sandbox tools installed \(bubblewrap .*, fixed version; socat; ripgrep\)" "$LOG_DIR/run1.log" "check 4: sandbox tools"
assert_grep "✓ sandbox can start here \(AppArmor: .*; nested sandboxes refused\)" "$LOG_DIR/run1.log" "check 5: sandbox can start"
assert_grep "– fence self-test: runs after the first update" "$LOG_DIR/run1.log" "check 6: deferred before first update"

echo "== 3. systemd-analyze verify and slice limits =="
# /opt/kin-agent/node is bound read-only into the unit's mount namespace at runtime, so
# systemd-analyze verify on the host filesystem reports only that path missing.
verify_out="$(systemd-analyze verify \
  /etc/systemd/system/kin-agent.slice \
  /etc/systemd/system/kin-agent.socket \
  /etc/systemd/system/kin-agent@.service 2>&1 || true)"
unexpected="$(printf '%s\n' "$verify_out" | grep -v 'Command /opt/kin-agent/node is not executable' | grep -v '^[[:space:]]*$' || true)"
if [ -n "$unexpected" ]; then
  echo "$unexpected" >&2
  fail "systemd-analyze verify reported unexpected warnings"
fi
[ "$(systemctl show -P OOMPolicy kin-agent@verify.service)" = continue ] || fail "kin-agent@.service OOMPolicy is not continue"
grep -q '^MemoryMax=75%$' /etc/systemd/system/kin-agent.slice || fail "kin-agent.slice missing MemoryMax=75%"
grep -q '^TasksMax=25%$' /etc/systemd/system/kin-agent.slice || fail "kin-agent.slice missing TasksMax=25%"
grep -q '^CPUWeight=10$' /etc/systemd/system/kin-agent.slice || fail "kin-agent.slice missing CPUWeight=10"
grep -q '^IOWeight=10$' /etc/systemd/system/kin-agent.slice || fail "kin-agent.slice missing IOWeight=10"

echo "== 4. Second real run (idempotency) =="
"$SRC_STAGE/setup.sh" --user "$KIN_USER" --agent-user "$AGENT_USER" >"$LOG_DIR/run2.log" 2>&1 || true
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

echo "== 5. Account, filesystem, S5 symlink, socket gating, and legacy firewall removal =="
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
if "$SRC_STAGE/setup.sh" --user "$KIN_USER" --agent-user "$AGENT_USER" >"$LOG_DIR/symlink.log" 2>&1; then
  rm -f /var/lib/kin-agent/work
  mv /var/lib/kin-agent/work.real /var/lib/kin-agent/work
  fail "setup.sh accepted symlinked /var/lib/kin-agent/work"
fi
rm -f /var/lib/kin-agent/work
mv /var/lib/kin-agent/work.real /var/lib/kin-agent/work
assert_grep "is a symlink" "$LOG_DIR/symlink.log" "setup.sh refuses symlink under /var/lib/kin-agent"

# Legacy firewall cleanup: a host that installed pre-rework F1 has those artifacts removed cleanly.
printf '[Unit]\nDescription=Legacy\n[Service]\nType=oneshot\nExecStart=/bin/true\n' >/etc/systemd/system/kin-agent-firewall.service
printf '# legacy\n' >/etc/kin-agent/firewall.nft
systemctl daemon-reload
"$SRC_STAGE/setup.sh" --user "$KIN_USER" --agent-user "$AGENT_USER" >"$LOG_DIR/legacy-clean.log" 2>&1 || true
[ ! -e /etc/systemd/system/kin-agent-firewall.service ] || fail "setup.sh did not remove legacy kin-agent-firewall.service"
[ ! -e /etc/kin-agent/firewall.nft ] || fail "setup.sh did not remove legacy /etc/kin-agent/firewall.nft"

# Agent user must receive PermissionError (not FileNotFoundError) on /run/kin-agent/runner.sock.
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

# Before runner.ts exists, a stray connection from $KIN_USER must skip cleanly via ConditionPathExists.
runuser -u "$KIN_USER" -- python3 -I -c '
import socket
s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
s.connect("/run/kin-agent/runner.sock")
s.close()
'
sleep 0.3
systemctl is-active --quiet kin-agent.socket || fail "kin-agent.socket stopped after stray connection"
if systemctl list-units --state=failed --no-legend 'kin-agent*' | grep -q kin-agent; then
  fail "stray connection before F2' left a failed kin-agent unit"
fi

echo "== 6. REAL kin-agent.socket -> kin-agent@.service unit walls + ExecStart symlink + bwrap =="
NODE_SRC="${KIN_TEST_NODE_BIN:-$(command -v node 2>/dev/null || true)}"
if [ -n "$NODE_SRC" ] && [ -x "$NODE_SRC" ]; then
  # Copy node into $KIN_HOME/.local/share/mise/installs so the real ExecStart=/opt/kin-agent/node
  # symlink inside BindReadOnlyPaths is exercised end-to-end.
  runuser -u "$KIN_USER" -- install -d -m 0755 \
    "/home/$KIN_USER/kin-builds/probe/ops/kin/agent" \
    "/home/$KIN_USER/.local/share/mise/installs/node/test/bin"
  cp -L "$NODE_SRC" "/home/$KIN_USER/.local/share/mise/installs/node/test/bin/node"
  chown "$KIN_USER:$KIN_USER" "/home/$KIN_USER/.local/share/mise/installs/node/test/bin/node"
  chmod 0755 "/home/$KIN_USER/.local/share/mise/installs/node/test/bin/node"
  runuser -u "$KIN_USER" -- ln -sfn "/home/$KIN_USER/.local/share/mise/installs/node/test/bin/node" "/home/$KIN_USER/kin-builds/probe/ops/kin/agent/node"
  runuser -u "$KIN_USER" -- ln -sfn "/home/$KIN_USER/kin-builds/probe" "/home/$KIN_USER/kin-current"
  runuser -u "$KIN_USER" -- sh -c 'printf "input-ok\n" >"$1" && chmod 0640 "$1"' sh "/var/lib/kin-agent/in/input.txt"

  runuser -u "$KIN_USER" -- tee "/home/$KIN_USER/kin-builds/probe/ops/kin/agent/runner.ts" >/dev/null <<'TS'
import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";

const sock = new net.Socket({ fd: 3, readable: true, writable: true });
const hostNetNs = fs.readlinkSync("/proc/self/ns/net");
const kinHome = process.env.KIN_HOST_HOME ?? "";

// Verify unit env contract (proxy vars unset, unit vars present).
const proxyVars = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "all_proxy", "no_proxy"];
const leakedProxies = proxyVars.filter((k) => process.env[k] !== undefined);

// Verify M3 (/etc/resolv.conf readable while /mnt/c does not exist) and S3 (/run sockets hidden).
const resolvReadable = (() => {
  try { return fs.readFileSync("/etc/resolv.conf", "utf8").length > 0; } catch { return false; }
})();
const mntCExists = fs.existsSync("/mnt/c");
const runEntries = fs.readdirSync("/run").sort();
const resolveEntries = fs.existsSync("/run/systemd/resolve") ? fs.readdirSync("/run/systemd/resolve").sort() : [];

let inWritable = false;
try { fs.writeFileSync("/var/lib/kin-agent/in/escape", "x"); inWritable = true; } catch {}

const workFile = `/var/lib/kin-agent/work/probe-${process.pid}`;
fs.writeFileSync(workFile, "work-ok\n");
const workRead = fs.readFileSync(workFile, "utf8").trim();
fs.unlinkSync(workFile);

// Run bwrap inside the real unit with the exact namespace flags srt uses, and probe syscalls & network ns.
const pyProbe = `
import ctypes, errno, json, os, socket
libc = ctypes.CDLL("libc.so.6", use_errno=True)
def check_sys(nr, *args):
    ctypes.set_errno(0)
    r = libc.syscall(nr, *args)
    return {"ret": int(r), "errno": ctypes.get_errno()}
vsock_err = None
try:
    socket.socket(40, socket.SOCK_STREAM).close()
except OSError as e:
    vsock_err = e.errno
# x86_64/aarch64: io_uring_setup=425, request_key=249(x86_64)/218(arm64), ptrace=101(x86_64)/117(arm64)
import platform
m = platform.machine()
nr_reqkey = 249 if m == "x86_64" else 218
nr_ptrace = 101 if m == "x86_64" else 117
net_ns = os.readlink("/proc/self/ns/net")
with open("/proc/net/dev", "r", encoding="utf-8") as f:
    ifaces = sorted(line.split(":", 1)[0].strip() for line in f.readlines()[2:] if ":" in line)
unshare_rc = os.system("unshare -r true >/dev/null 2>&1")
print(json.dumps({
    "net_ns": net_ns,
    "ifaces": ifaces,
    "unshare_rc": unshare_rc,
    "vsock_errno": vsock_err,
    "io_uring": check_sys(425, 1, 0),
    "request_key": check_sys(nr_reqkey, 0, 0, 0, 0),
    "ptrace": check_sys(nr_ptrace, 0, 1, 0, 0),
}))
`;
const bwrapRes = cp.spawnSync(
  "/usr/bin/bwrap",
  [
    "--unshare-user",
    "--disable-userns",
    "--unshare-net",
    "--unshare-pid",
    "--ro-bind", "/", "/",
    "--proc", "/proc",
    "--dev", "/dev",
    "--",
    "/usr/bin/python3", "-I", "-c", pyProbe,
  ],
  { encoding: "utf8" },
);

const out = {
  uid: os.userInfo().uid,
  kinMcpPort: process.env.KIN_MCP_PORT,
  tmpdir: process.env.TMPDIR,
  path: process.env.PATH,
  agentRoot: process.env.KIN_AGENT_ROOT,
  hostHome: kinHome,
  leakedProxies,
  t3Exists: fs.existsSync(`${kinHome}/.t3`),
  inputRead: fs.readFileSync("/var/lib/kin-agent/in/input.txt", "utf8").trim(),
  inWritable,
  workRead,
  resolvReadable,
  mntCExists,
  runEntries,
  resolveEntries,
  hasDbusSock: fs.existsSync("/run/dbus/system_bus_socket"),
  hasJournalSock: fs.existsSync("/run/systemd/journal/socket"),
  hasRunnerSock: fs.existsSync("/run/kin-agent/runner.sock"),
  hostNetNs,
  bwrapExit: bwrapRes.status,
  bwrapStderr: (bwrapRes.stderr ?? "").trim(),
  bwrap: bwrapRes.status === 0 ? JSON.parse(bwrapRes.stdout.trim()) : null,
};

sock.end(JSON.stringify(out));
TS
  chmod -R a+rX "/home/$KIN_USER/kin-builds/probe/ops/kin/agent" "/home/$KIN_USER/.local/share/mise/installs"

  agent_uid="$(id -u "$AGENT_USER")"
  runuser -u "$KIN_USER" -- python3 -I -c '
import errno, json, socket, sys
agent_uid, kin_home = int(sys.argv[1]), sys.argv[2]
s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
s.settimeout(15)
s.connect("/run/kin-agent/runner.sock")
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
assert r["uid"] == agent_uid, r
assert r["kinMcpPort"] == "3773", r
assert r["tmpdir"] == "/tmp/kin-runner", r
assert r["path"] == "/usr/bin:/bin", r
assert r["agentRoot"] == "/var/lib/kin-agent", r
assert r["hostHome"] == kin_home, r
assert r["leakedProxies"] == [], r
assert r["t3Exists"] is False, r
assert r["inputRead"] == "input-ok", r
assert r["inWritable"] is False, r
assert r["workRead"] == "work-ok", r
assert r["resolvReadable"] is True, f"M3 failed: /etc/resolv.conf unreadable: {r}"
assert r["mntCExists"] is False, f"M3 failed: /mnt/c exposed: {r}"
assert r["hasDbusSock"] is False, r
assert r["hasJournalSock"] is False, r
assert r["hasRunnerSock"] is False, r
assert "io.systemd.Resolve" not in r["resolveEntries"], r
assert r["bwrapExit"] == 0, f"bwrap failed inside real unit: {r}"
b = r["bwrap"]
assert b["net_ns"] != r["hostNetNs"], f"network namespace did not change: {r}"
assert b["ifaces"] == ["lo"], f"unexpected interfaces inside bwrap: {b}"
assert b["unshare_rc"] != 0, f"nested unshare -r unexpectedly succeeded: {b}"
assert b["vsock_errno"] == errno.EAFNOSUPPORT, f"AF_VSOCK not blocked: {b}"
assert b["io_uring"]["errno"] == errno.EPERM, f"io_uring not blocked with EPERM: {b}"
assert b["request_key"]["errno"] == errno.EPERM, f"request_key not blocked with EPERM: {b}"
assert b["ptrace"]["errno"] == errno.EPERM, f"ptrace not blocked with EPERM: {b}"
' "$agent_uid" "/home/$KIN_USER"

  # Verify setup.sh's line-6 contract with client.ts --selftest: pass, offline non-fatal, and security fail.
  runuser -u "$KIN_USER" -- tee "/home/$KIN_USER/kin-builds/probe/ops/kin/agent/client.ts" >/dev/null <<'TS'
const mode = process.env.KIN_FAKE_SELFTEST ?? "pass";
if (mode === "pass") {
  console.log("PASS local: ok\nPASS online: ok");
  process.exit(0);
}
if (mode === "offline") {
  console.log("PASS local: ok\nFAIL online: offline");
  process.exit(1);
}
console.log("PASS online: ok\nFAIL local: leaked");
process.exit(1);
TS
  chmod 0644 "/home/$KIN_USER/kin-builds/probe/ops/kin/agent/client.ts"
  "$SRC_STAGE/setup.sh" --user "$KIN_USER" --agent-user "$AGENT_USER" >"$LOG_DIR/st-pass.log" 2>&1 || true
  assert_grep "✓ fence self-test: an agent run can't read" "$LOG_DIR/st-pass.log" "line 6 pass branch"
  KIN_FAKE_SELFTEST=offline "$SRC_STAGE/setup.sh" --user "$KIN_USER" --agent-user "$AGENT_USER" >"$LOG_DIR/st-offline.log" 2>&1 || true
  assert_grep "✓ fence self-test: local walls passed \(offline:" "$LOG_DIR/st-offline.log" "line 6 offline non-fatal branch"
  KIN_FAKE_SELFTEST=fail "$SRC_STAGE/setup.sh" --user "$KIN_USER" --agent-user "$AGENT_USER" >"$LOG_DIR/st-fail.log" 2>&1 || true
  assert_grep "✗ fence self-test: an agent run can't read" "$LOG_DIR/st-fail.log" "line 6 security-fail branch"

  # Remove the probe build so step 7 starts clean.
  runuser -u "$KIN_USER" -- rm -rf "/home/$KIN_USER/kin-current" "/home/$KIN_USER/kin-builds/probe"
else
  echo "SKIP: node not found in PATH or KIN_TEST_NODE_BIN; skipping ExecStart=/opt/kin-agent/node probe."
fi

echo "== 7. F2' runner end-to-end self-test (when ops/kin/agent/runner.ts is present) =="
if [ -f "$REPO_ROOT/ops/kin/agent/runner.ts" ] && [ -d "$REPO_ROOT/ops/kin/agent/node_modules/@anthropic-ai/sandbox-runtime" ]; then
  [ -n "$NODE_SRC" ] && [ -x "$NODE_SRC" ] || fail "node is required when ops/kin/agent/runner.ts is present"
  if [ -f "$REPO_ROOT/ops/kin/agent/selftest.sh" ]; then
    # M4: every proxy refusal probe in selftest.sh must bypass NO_PROXY with --noproxy '' and check HTTP 403.
    assert_grep -- "--noproxy ''" "$REPO_ROOT/ops/kin/agent/selftest.sh" "M4: selftest.sh uses --noproxy ''"
    assert_grep "403" "$REPO_ROOT/ops/kin/agent/selftest.sh" "M4: selftest.sh asserts proxy HTTP 403"
  fi
  runuser -u "$KIN_USER" -- install -d -m 0755 \
    "/home/$KIN_USER/kin-builds/f2/ops/kin/agent" \
    "/home/$KIN_USER/.local/share/mise/installs/node/test/bin"
  cp -a "$REPO_ROOT/ops/kin/agent/." "/home/$KIN_USER/kin-builds/f2/ops/kin/agent/"
  chown -R "$KIN_USER:$KIN_USER" "/home/$KIN_USER/kin-builds/f2/ops/kin/agent"
  cp -L "$NODE_SRC" "/home/$KIN_USER/.local/share/mise/installs/node/test/bin/node"
  chown "$KIN_USER:$KIN_USER" "/home/$KIN_USER/.local/share/mise/installs/node/test/bin/node"
  chmod 0755 "/home/$KIN_USER/.local/share/mise/installs/node/test/bin/node"
  runuser -u "$KIN_USER" -- ln -sfn "/home/$KIN_USER/.local/share/mise/installs/node/test/bin/node" "/home/$KIN_USER/kin-builds/f2/ops/kin/agent/node"
  runuser -u "$KIN_USER" -- ln -sfn "/home/$KIN_USER/kin-builds/f2" "/home/$KIN_USER/kin-current"
  chmod -R a+rX "/home/$KIN_USER/kin-builds/f2/ops/kin/agent" "/home/$KIN_USER/.local/share/mise/installs"

  "$SRC_STAGE/setup.sh" --user "$KIN_USER" --agent-user "$AGENT_USER" >"$LOG_DIR/run-f2.log" 2>&1 || true
  echo "--- Checklist with F2' runner staged ---"
  sed -n '/^Avalon Flow host checklist/,$p' "$LOG_DIR/run-f2.log"
  assert_grep "✓ fence self-test:" "$LOG_DIR/run-f2.log" "check 6: real F2' self-test passed"
else
  echo "SKIP: ops/kin/agent/runner.ts is absent on this branch (F2' provides it); skipping F2' client.ts --selftest (real unit + bwrap walls verified in step 6)."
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
for leftover in /etc/kin-agent /var/lib/kin-agent /run/kin-agent /opt/kin-agent "/home/${KIN_USER:?}"; do
  [ ! -e "$leftover" ] || fail "$leftover still present after cleanup"
done

echo "PASS: host fence setup (F1') verification succeeded and left the machine clean."
