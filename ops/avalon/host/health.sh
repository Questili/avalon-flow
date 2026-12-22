#!/usr/bin/env bash
# Read-only host checks. Only fixed text and validated numbers/commit IDs reach either format.
# shellcheck source=ops/avalon/host/update.sh
source "$(dirname "${BASH_SOURCE[0]}")/update.sh" || exit 1
PROC_DIR=/proc
FENCE_MARKER=/etc/avalon-agent/version
# avalon-backup.service is skipped while this file is missing, and nothing else fails.
BACKUP_ENV="$HOME/.config/avalon/backup.env"

report() {
  local label=OK
  if [ "$2" = false ]; then label=FAIL; failed=1; fi
  if [ "$json" = yes ]; then
    printf '%s"%s":{"ok":%s,"detail":"%s"' "$separator" "$1" "$2" "$3"
    if [ -n "${4:-}" ]; then printf ',"value":"%s"' "$4"; fi
    printf '}'
    separator=,
  else
    echo "$label $1: $3"
  fi
}

# The link may have moved since systemd started the process.
running_commit() {
  local pid sha
  pid="$(systemctl --user show -P MainPID avalon-server 2>/dev/null)" || return 1
  [[ "$pid" =~ ^[1-9][0-9]*$ ]] || return 1
  sha="$(tr '\0' '\n' 2>/dev/null <"$PROC_DIR/$pid/environ" | sed -n 's/^AVALON_BUILD_COMMIT=//p')" || return 1
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || return 1
  echo "$sha"
}

health_main() {
  set -uo pipefail
  local json=no separator='{' failed=0 url sha want got version good age newest file modified free
  if [ "${1:-}" = --json ]; then json=yes; shift; fi
  [ "$#" -eq 0 ] || { echo "Usage: health.sh [--json]" >&2; return 2; }
  [[ "$(id -un)" =~ ^(avalon|kin)$ ]] || { echo "Run health.sh as avalon." >&2; return 2; }
  export PATH="$HOME/.local/bin:$HOME/.local/share/mise/shims:$PATH"
  user_bus
  if [ -n "$(service_problem 2>/dev/null)" ]; then
    report service false "not stable; check journalctl --user -u avalon-server"
  elif ! systemctl --user is-enabled --quiet avalon-server 2>/dev/null; then
    report service false "running, but won't start after a reboot: systemctl --user enable avalon-server"
  else
    report service true "active, no restarts"
  fi
  url="$(server_url)"
  if ANSWER_TIMEOUT=0 wait_for_answer "$url"; then
    report port true "$url answered"
  else
    report port false "$url did not answer; check T3CODE_PORT and restart avalon-server"
  fi

  local public=""
  if [ -f "$SERVICE_ENV" ]; then
    public="$(sed -nE "s/^[[:space:]]*(export[[:space:]]+)?AVALON_PUBLIC_URL[[:space:]]*=[[:space:]]*['\"]?([^'\"]*)['\"]?[[:space:]]*$/\\2/p" "$SERVICE_ENV" | tail -n1)"
  fi
  if [ -n "$public" ]; then
    if [[ "$public" =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?/?$ ]] &&
      curl -fs --max-time 5 --location --max-redirs 0 -o /dev/null -w '%{certs}' "${public%/}/.well-known/t3/environment" |
        openssl x509 -noout -checkend 1209600 >/dev/null 2>&1; then
      report public true "HTTPS answered, certificate valid for more than 14 days"
    else
      report public false "check public address and certificate"
    fi
  fi
  if ! sha="$(running_commit)"; then
    report commit false "cannot verify running build; check avalon-server and its AVALON_BUILD_COMMIT"
  elif [ "$(readlink "$CURRENT")" != "$BUILDS/$sha" ] || [ ! -f "$CURRENT/apps/server/dist/bin.mjs" ]; then
    report commit false "$sha running; check avalon-current before restarting" "$sha"
  else
    report commit true "$sha"
  fi
  want="$(build_heads "$CURRENT" 2>/dev/null)"
  got="$(db_heads)"
  if [[ "$want" =~ ^[1-9][0-9]*" "[1-9][0-9]*$ ]] && [ "$got" = "$want" ]; then
    report migrations true "${got% *}/K${got#* }"
  else
    local heads=""
    if [[ "$got" =~ ^[0-9]+" "[0-9]+$ ]]; then heads="${got% *}/K${got#* }"; fi
    report migrations false "cannot confirm both migration heads; check avalon-server logs before updating" "$heads"
  fi
  version="$(fence_version "$FENCE_MARKER")"
  if [ ! -e "$FENCE_MARKER" ] && [ ! -d "$AGENT_OPT_DIR" ]; then
    report sandbox true "not installed"
  elif [[ "$version" =~ ^[1-9][0-9]*$ ]] && [ "$version" = "$(fence_version "$CURRENT/ops/avalon/host/fence-version")" ] &&
    grep -qx "FENCE_MCP_PORT=${url##*:}" "$FENCE_MARKER"; then
    report sandbox true "version $version"
  else
    report sandbox false "version or port mismatch; rerun setup.sh as root"
  fi

  good="$(sed -n 's/.*"lastGoodAt":\([0-9]*\).*/\1/p' "$BACKUP_STATUS" 2>/dev/null)"
  newest=0
  if [[ "$good" =~ ^[1-9][0-9]{12}$ ]]; then newest=$((good / 1000)); fi
  for file in "$BACKUP_DIR"/statev2-*.sqlite; do
    [ -s "$file" ] || continue
    modified="$(stat -c %Y "$file")"
    if [ "$modified" -gt "$newest" ]; then newest="$modified"; fi
  done
  age="no backup"
  if [ "$newest" -gt 0 ]; then age="$(( ($(date +%s) - newest) / 60 )) min old"; fi
  if [ ! -f "$BACKUP_ENV" ]; then
    report backup false "nightly backups are OFF: ~/.config/avalon/backup.env is missing" off
  elif ! systemctl --user is-enabled --quiet avalon-backup.timer 2>/dev/null; then
    report backup false "$age; nightly backups won't run: systemctl --user enable --now avalon-backup.timer" "$age"
  elif [[ "$good" =~ ^[1-9][0-9]{12}$ ]] && [ "$newest" -le "$(date +%s)" ] && [ "$(backups_to_keep)" = "$KEEP_BACKUPS_BACKED_UP" ]; then
    report backup true "$age"
  else
    report backup false "$age; verify nightly backup.env and run systemctl --user start avalon-backup" "$age"
  fi
  free="$(disk_of "$(dirname "$DB")" 2>/dev/null)"
  free="${free##* }"
  if ! [[ "$free" =~ ^[0-9]+$ ]]; then
    report disk false "check the database volume with df"
  elif [ "$free" -ge "$SPACE_HEADROOM" ]; then
    report disk true "$((free / 1048576)) MiB free"
  else
    free="$((free / 1048576)) MiB free"
    report disk false "$free; leave at least 1 GiB on the database volume" "$free"
  fi
  if timeout 10 codex login status >/dev/null 2>&1 ||
    timeout 10 claude auth status --json 2>/dev/null |
      node -e "process.exit(JSON.parse(require('fs').readFileSync(0)).loggedIn === true ? 0 : 1)" >/dev/null 2>&1; then
    report account true "signed in"
  else
    report account false "owner: sign in under Settings → This computer → AI accounts (phone: Settings → Agents & automation → Providers)"
  fi
  if [ "$json" = yes ]; then echo '}'; fi
  return "$failed"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then health_main "$@"; fi
