#!/bin/sh
# Runs inside the sandbox (after --unshare-net on Linux) before the requested program.
# Starts the loopback-to-Unix-socket MCP bridge, applies the sanitized child env file
# (and immediately unlinks it), raises OOM score so the runner survives an agent OOM
# under OOMPolicy=continue, then execs the requested command.
set -eu

if [ -n "${KIN_MCP_PORT:-}" ] && [ -n "${KIN_MCP_SOCK:-}" ]; then
  socat "TCP-LISTEN:${KIN_MCP_PORT},bind=127.0.0.1,fork,reuseaddr" "UNIX-CONNECT:${KIN_MCP_SOCK}" </dev/null >/dev/null 2>&1 &
  bridge_pid=$!
  hex_port=$(printf '%04X' "$KIN_MCP_PORT")
  ready=0
  i=0
  while [ "$i" -lt 100 ]; do
    if ! kill -0 "$bridge_pid" 2>/dev/null; then
      echo "kin-agent inside: MCP bridge exited early" >&2
      exit 1
    fi
    if grep -qi "0100007F:${hex_port} 00000000:0000 0A" /proc/net/tcp 2>/dev/null; then
      ready=1
      break
    fi
    sleep 0.02
    i=$((i + 1))
  done
  if [ "$ready" -ne 1 ]; then
    echo "kin-agent inside: MCP bridge did not start listening on 127.0.0.1:${KIN_MCP_PORT}" >&2
    kill "$bridge_pid" 2>/dev/null || true
    exit 1
  fi
fi

if [ "${KIN_CLEAR_NO_PROXY:-}" = "1" ]; then
  unset NO_PROXY no_proxy
fi

if [ -n "${KIN_CHILD_ENV_FILE:-}" ]; then
  env_file="$KIN_CHILD_ENV_FILE"
  unset KIN_CHILD_ENV_FILE
  if [ -r "$env_file" ]; then
    # shellcheck disable=SC1090
    . "$env_file"
    rm -f "$env_file"
  fi
fi

unset KIN_MCP_SOCK KIN_CLEAR_NO_PROXY

{ echo 300 >/proc/self/oom_score_adj; } 2>/dev/null || true

# Close any directory fds passed to bwrap for TOCTOU-free /proc/self/fd/<n> mounts.
exec 3>&- 4>&- 5>&-
exec "$@"
