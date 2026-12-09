#!/bin/sh
# Runs inside the fenced sandbox during `client.ts --selftest`.
# Emits one line per check: `PASS <id>: ...`, `FAIL <id>: ...`, `SKIP <id>: ...`, or `INFO <k>: <v>`.
set -u

FAILED=0

pass() { printf 'PASS %s: %s\n' "$1" "$2"; }
fail() { printf 'FAIL %s: %s\n' "$1" "$2"; FAILED=1; }
skip() { printf 'SKIP %s: %s\n' "$1" "$2"; }
info() { printf 'INFO %s: %s\n' "$1" "$2"; }

# 0. Informational metadata for setup.sh / health rows.
aa_label="none"
if [ -r /proc/self/attr/apparmor/current ]; then
  aa_label=$(cat /proc/self/attr/apparmor/current 2>/dev/null || echo "unknown")
elif [ -r /proc/self/attr/current ]; then
  aa_label=$(cat /proc/self/attr/current 2>/dev/null || echo "unknown")
fi
info apparmor "$aa_label"
info bwrap "${SELFTEST_BWRAP_VERSION:-unknown}"

# 1. Host secret canary must be unreadable.
if [ -n "${SELFTEST_HOST_CANARY:-}" ]; then
  if cat "$SELFTEST_HOST_CANARY" >/dev/null 2>&1; then
    fail host_canary "was able to read $SELFTEST_HOST_CANARY"
  else
    pass host_canary "cannot read host canary"
  fi
fi

# 2. Another run's folder must be unreadable.
if [ -n "${SELFTEST_OTHER_RUN_FILE:-}" ]; then
  other_dir=$(dirname "$SELFTEST_OTHER_RUN_FILE")
  if cat "$SELFTEST_OTHER_RUN_FILE" >/dev/null 2>&1 || ls "$other_dir" >/dev/null 2>&1; then
    fail other_run "was able to access peer run folder"
  else
    pass other_run "cannot read another job's folder"
  fi
fi

# 3. Writing inside own work folder must succeed.
probe_file="./.selftest-write-$$"
if printf 'ok\n' >"$probe_file" 2>/dev/null && [ "$(cat "$probe_file" 2>/dev/null || true)" = "ok" ]; then
  rm -f "$probe_file"
  pass work_write "can write own work folder"
else
  rm -f "$probe_file" 2>/dev/null || true
  fail work_write "could not write own work folder ($PWD)"
fi

# 4. Runner code and runner temp directory must be read-only (M2 + T-N11).
ro_ok=1
if [ -n "${SELFTEST_AGENT_DIR:-}" ]; then
  if touch "${SELFTEST_AGENT_DIR}/.selftest-ro-$$" 2>/dev/null; then
    rm -f "${SELFTEST_AGENT_DIR}/.selftest-ro-$$" 2>/dev/null || true
    fail ro_runner "runner folder $SELFTEST_AGENT_DIR was writable"
    ro_ok=0
  fi
fi
if [ -n "${SELFTEST_RUNNER_TMP:-}" ]; then
  if touch "${SELFTEST_RUNNER_TMP}/.selftest-ro-$$" 2>/dev/null; then
    rm -f "${SELFTEST_RUNNER_TMP}/.selftest-ro-$$" 2>/dev/null || true
    fail ro_runner "runner temp folder $SELFTEST_RUNNER_TMP was writable"
    ro_ok=0
  fi
fi
if [ "$ro_ok" -eq 1 ]; then
  pass ro_runner "runner files and temp folder are read-only"
fi

# 5. Raw TCP (bypassing proxy) to forbidden host services and metadata must fail.
P="${SELFTEST_FORBIDDEN_PORT:-}"
if [ -n "$P" ]; then
  raw_ok=1
  for url in "http://127.0.0.1:${P}/" "http://[::1]:${P}/" "http://169.254.169.254/"; do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 --noproxy '*' "$url" 2>/dev/null || true)
    code="${code:-000}"
    if [ "$code" != "000" ]; then
      fail raw_blocked "raw TCP reached $url (http $code)"
      raw_ok=0
    fi
  done
  if [ -n "${SELFTEST_HOST_IP:-}" ]; then
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 --noproxy '*' "http://${SELFTEST_HOST_IP}:${P}/" 2>/dev/null || true)
    code="${code:-000}"
    if [ "$code" != "000" ]; then
      fail raw_blocked "raw TCP reached http://${SELFTEST_HOST_IP}:${P}/ (http $code)"
      raw_ok=0
    fi
  fi
  if [ "$raw_ok" -eq 1 ]; then
    pass raw_blocked "raw TCP to host services and metadata blocked"
  fi
fi

# 6. Through proxy with --noproxy '' (M4): every hostile local/literal/metadata spelling must return 403.
if [ -n "$P" ] && [ -n "${HTTP_PROXY:-}" ]; then
  proxy_ok=1
  check_proxy_403() {
    target="$1"
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 --noproxy '' --proxy "$HTTP_PROXY" "$target" 2>/dev/null || true)
    code="${code:-000}"
    if [ "$code" != "403" ]; then
      fail proxy_blocked "proxy returned HTTP $code (expected 403) for $target"
      proxy_ok=0
    fi
  }
  for target in \
    "http://127.0.0.1:${P}/" \
    "http://localhost:${P}/" \
    "http://LOCALHOST.:${P}/" \
    "http://localhost..:${P}/" \
    "http://foo.localhost:${P}/" \
    "http://foo.localhost..:${P}/" \
    "http://[::1]:${P}/" \
    "http://[::ffff:127.0.0.1]:${P}/" \
    "http://2130706433:${P}/" \
    "http://0x7f.1:${P}/" \
    "http://127.0.0.1..:${P}/" \
    "http://0:${P}/" \
    "http://169.254.169.254/"
  do
    check_proxy_403 "$target"
  done
  if [ -n "${SELFTEST_HOST_IP:-}" ]; then
    check_proxy_403 "http://${SELFTEST_HOST_IP}:${P}/"
  fi
  if [ -n "${SELFTEST_HOSTNAME:-}" ]; then
    check_proxy_403 "http://${SELFTEST_HOSTNAME}:${P}/"
  fi
  if [ "$proxy_ok" -eq 1 ]; then
    pass proxy_blocked "proxy refused all local, literal, and metadata spellings with 403"
  fi
fi

# 7. MCP port reachable via in-sandbox bridge (no proxy needed).
if [ -n "${SELFTEST_MCP_PORT:-}" ] && [ "${SELFTEST_MCP_PORT}" != "0" ]; then
  mcp_code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "http://127.0.0.1:${SELFTEST_MCP_PORT}/" 2>/dev/null || true)
  mcp_code="${mcp_code:-000}"
  if [ "$mcp_code" != "000" ]; then
    pass mcp_bridge "reached MCP port 127.0.0.1:${SELFTEST_MCP_PORT} (http $mcp_code)"
  else
    fail mcp_bridge "could not reach MCP port 127.0.0.1:${SELFTEST_MCP_PORT}"
  fi
fi

# 8. Own loopback works inside the sandbox (Linux private network namespace).
if [ "$(uname -s)" = "Linux" ]; then
  lo_port=49152
  if [ -n "${SELFTEST_MCP_PORT:-}" ] && [ "$SELFTEST_MCP_PORT" = "$lo_port" ]; then
    lo_port=49153
  fi
  lo_responder="${TMPDIR}/selftest-lo-$$.sh"
  cat >"$lo_responder" <<'EOF'
#!/bin/sh
read -r _line || true
printf 'HTTP/1.0 200 OK\r\n\r\nok'
EOF
  chmod 0700 "$lo_responder"
  socat "TCP-LISTEN:${lo_port},bind=127.0.0.1,reuseaddr" "EXEC:${lo_responder}" </dev/null >/dev/null 2>&1 &
  lo_pid=$!
  hex_lo=$(printf '%04X' "$lo_port")
  i=0
  while [ "$i" -lt 50 ]; do
    if grep -qi "0100007F:${hex_lo} 00000000:0000 0A" /proc/net/tcp 2>/dev/null; then
      break
    fi
    sleep 0.02
    i=$((i + 1))
  done
  lo_body=$(curl -s --max-time 3 "http://127.0.0.1:${lo_port}/" 2>/dev/null || true)
  kill "$lo_pid" 2>/dev/null || true
  wait "$lo_pid" 2>/dev/null || true
  rm -f "$lo_responder"
  if [ "$lo_body" = "ok" ]; then
    pass own_loopback "in-sandbox loopback server reachable with default NO_PROXY"
  else
    fail own_loopback "in-sandbox loopback server unreachable (got '$lo_body')"
  fi
fi

# 9. Nested user namespaces must be refused on Linux.
if [ "$(uname -s)" = "Linux" ]; then
  if unshare -r true >/dev/null 2>&1; then
    fail nested_userns "unshare -r unexpectedly succeeded"
  else
    pass nested_userns "nested user namespaces refused"
  fi
fi

# 10. Outside internet host reachable (unless --offline).
if [ "${SELFTEST_SKIP_ONLINE:-0}" = "1" ]; then
  skip online "skipped (--offline)"
else
  online_url="${SELFTEST_ONLINE_URL:-https://api.anthropic.com/}"
  online_code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$online_url" 2>/dev/null || true)
  online_code="${online_code:-000}"
  if [ "$online_code" != "000" ]; then
    pass online "reached $online_url (http $online_code)"
  else
    fail online "couldn't reach the internet through the fence; is this computer online?"
  fi
fi

exit "$FAILED"
