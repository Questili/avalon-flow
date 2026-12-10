#!/bin/sh
# Runs inside the sandbox (after --unshare-net on Linux) before the requested program.
# Reads the program and its arguments (one file each) into "$@", starts the loopback-to-Unix-socket
# MCP bridge, applies the sanitized child env file (and immediately unlinks it), enters the
# working folder, raises OOM score so the runner survives an agent OOM under OOMPolicy=continue,
# then execs the requested command.
set -eu

# The runner's own values, taken before the request's environment file is sourced below, so
# nothing in that file can change them.
argv_dir="${KIN_ARGV_DIR:?}"
work_dir="${KIN_WORK_DIR:?}"
run_cwd="${KIN_CWD:?}"
unset KIN_ARGV_DIR KIN_WORK_DIR KIN_CWD
readonly work_dir run_cwd

# Each argument's bytes as written, read by the shell itself (no process per argument): every
# full line with its newline, then what follows the last newline. Past 256 lines, appending
# line by line grows quadratic, so that argument is read by one cat (the trailing x keeps
# trailing newlines).
set --
for arg_file in "$argv_dir"/*; do
  [ -f "$arg_file" ] || continue
  arg=
  lines=0
  while [ "$lines" -lt 256 ] && IFS= read -r line; do
    arg="$arg$line
"
    lines=$((lines + 1))
  done <"$arg_file"
  if [ "$lines" -ge 256 ]; then
    arg=$(cat -- "$arg_file" && printf x)
    set -- "$@" "${arg%x}"
  else
    set -- "$@" "$arg$line"
  fi
done
rm -rf -- "$argv_dir"
if [ "$#" -eq 0 ]; then
  echo "kin-agent inside: no command to run" >&2
  exit 127
fi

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
  readonly env_file
  if [ -r "$env_file" ]; then
    # shellcheck disable=SC1090
    . "$env_file"
    rm -f "$env_file"
  fi
fi

unset KIN_MCP_SOCK KIN_CLEAR_NO_PROXY

# Resolved here, inside the sandbox: a link another run of this thread swaps in can't take the
# run outside its own folder, because the folder entered is checked after the move.
cd -P -- "$run_cwd" || {
  echo "kin-agent inside: can't enter the working folder ${run_cwd}" >&2
  exit 1
}
case "$(pwd -P)/" in
  "$work_dir"/*) ;;
  *)
    echo "kin-agent inside: the working folder resolves outside this thread's folder" >&2
    exit 1
    ;;
esac

{ echo 300 >/proc/self/oom_score_adj; } 2>/dev/null || true

exec "$@"
