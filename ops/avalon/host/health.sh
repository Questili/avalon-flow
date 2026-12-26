#!/usr/bin/env bash
# Read-only host checks. Only fixed text and validated numbers/commit IDs reach either format.
# shellcheck source=ops/avalon/host/update.sh
source "$(dirname "${BASH_SOURCE[0]}")/update.sh" || exit 1
PROC_DIR=/proc
# avalon-backup.service is skipped while this file is missing, and nothing else fails.
BACKUP_ENV="$HOME/.config/avalon/backup.env"

report() {
  local label=OK
  if [ "$2" = false ]; then
    if [ "${5:-}" = setup ]; then
      pending=1
      if [ "$bootstrap" = yes ]; then label=SETUP; else label=FAIL; fi
    else
      label=FAIL
      failed=1
    fi
  fi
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

# Match AvalonIdentity.resolve: a paired client with AuthStandardClientScopes, not a team
# invite, a narrow pairing (even one with access:write) or a locally issued CLI token.
owner_paired() {
  sqlite3 -readonly "$DB" "SELECT EXISTS (
    SELECT 1 FROM avalon_auth_paired_sessions p JOIN auth_sessions s USING (session_id)
    WHERE s.revoked_at IS NULL AND julianday(s.expires_at) > julianday('now')
      AND s.subject NOT IN ('kin-member','mcp-client')
      AND NOT EXISTS (VALUES
        ('orchestration:read'), ('orchestration:operate'), ('settings:write'),
        ('providers:manage'), ('environment:maintain'), ('preview:operate'),
        ('diagnostics:read'), ('terminal:read'), ('terminal:operate'),
        ('source-control:write'), ('filesystem:read'), ('filesystem:write'),
        ('relay:read'), ('access:read'), ('access:write'),
        ('relay:write')
        EXCEPT SELECT value FROM json_each(s.scopes))
      AND 'kin:chat' NOT IN (SELECT value FROM json_each(s.scopes))
  );" 2>/dev/null
}

# A database from before the move under a build that shows only Spaces, as after restoring one.
lists_unseen() { shows_spaces "$CURRENT" && [ "$(lists)" = waiting ]; }

# The host caches only public provider state. CLI login checks cannot see keys saved in Settings.
provider_account_ready() {
  local configured
  configured="$(node - "$(dirname "$SERVICE_ENV")/caches" "$SERVICE_ENV" <<'NODE'
const fs = require("node:fs");
const [, , cache, service] = process.argv;
function read(path) {
  try { return fs.readFileSync(path, "utf8"); } catch { return ""; }
}
function json(path) {
  try { return JSON.parse(read(path)); } catch { return {}; }
}
const keysOnly = json("/etc/t3code/policy.json")?.limits?.apiKeyOnly === true ||
  /^(?:1|true|yes|on)$/i.test(process.env.AVALON_API_KEY_ONLY?.trim() ?? "") ||
  /^\s*(?:export\s+)?AVALON_API_KEY_ONLY\s*=\s*["']?(?:1|true|yes|on)["']?\s*$/im.test(read(service));
const ready = fs.existsSync(cache) && fs.readdirSync(cache).some(file => {
  if (!/^[a-z][\w-]*\.json$/i.test(file)) return false;
  const provider = json(cache + "/" + file);
  return provider?.enabled && provider.installed && provider.setup?.apiKey === "configured" &&
    provider.status === "ready" && provider.auth?.status === "authenticated";
});
console.log(ready ? "ready" : keysOnly ? "needs-key" : "check-cli");
NODE
)" || return 1
  [ "$configured" = ready ] && return 0
  [ "$configured" = check-cli ] || return 1
  timeout 10 codex login status >/dev/null 2>&1 ||
    timeout 10 claude auth status --json 2>/dev/null |
      node -e "process.exit(JSON.parse(require('fs').readFileSync(0)).loggedIn === true ? 0 : 1)" >/dev/null 2>&1
}

health_main() {
  set -uo pipefail
  local json=no separator='{' failed=0 url sha want got version good age newest file modified free
  local bootstrap=no pending=0 paired signed_in=no
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --bootstrap) bootstrap=yes ;;
      --json) json=yes ;;
      *) echo "Usage: health.sh [--bootstrap] [--json]" >&2; return 2 ;;
    esac
    shift
  done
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
  if lists_unseen; then
    report lists false "still where they were before Spaces, so nobody sees them; run update.sh $LAST_TO_MOVE --rehearse. If that finds a newer database, restore the backup again and run it before anything starts"
  fi
  version="$(fence_version "$FENCE_MARKER")"
  if [ ! -e "$FENCE_MARKER" ] && [ ! -d "$AGENT_OPT_DIR" ]; then
    report sandbox true "absent" absent
  elif [[ "$version" =~ ^[1-9][0-9]*$ ]] && [ "$version" = "$(fence_version "$CURRENT/ops/avalon/host/fence-version")" ] &&
    grep -qx "FENCE_MCP_PORT=${url##*:}" "$FENCE_MARKER"; then
    report sandbox true "verified (version $version)" verified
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
    report backup false "nightly backups are OFF: ~/.config/avalon/backup.env is missing" off setup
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
  if provider_account_ready; then
    signed_in=yes
    report account true "signed in"
  else
    report account false "owner: sign in under Settings → AI accounts" "" setup
  fi
  if [ "$failed" = 1 ]; then
    report readiness false "unhealthy: resolve the failed host checks" unhealthy
  elif ! paired="$(owner_paired)" || ! [[ "$paired" =~ ^[01]$ ]]; then
    # An older database without pairing history can still be diagnosed, never bootstrapped.
    if [ "$bootstrap" = no ] && [ "$(sqlite3 -readonly "$DB" "
      SELECT NOT EXISTS (SELECT 1 FROM avalon_sql_migrations WHERE migration_id = 27)
        AND NOT EXISTS (SELECT 1 FROM sqlite_master WHERE name IN ('auth_sessions','avalon_auth_paired_sessions'));" 2>/dev/null)" = 1 ]; then
      report readiness true "pairing not tracked by this database" unknown
    else
      report readiness false "unhealthy: cannot verify pairing; check the database and migration history" unhealthy
    fi
  elif [ "$paired" = 0 ]; then
    if [ -n "$public" ] && [[ "$public" =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?/?$ ]]; then
      if [ ! -f "$BACKUP_ENV" ]; then
        report readiness true "ready_to_pair: 1. configure nightly backups in ~/.config/avalon/backup.env before giving the owner access; 2. as avalon run ~/.local/share/mise/shims/node ~/avalon-current/apps/server/dist/bin.mjs auth pairing create --base-url ${public%/} --ttl 30m --base-dir ~/.t3 and give the link privately to the owner; 3. owner signs in under Settings → AI accounts" ready_to_pair
      else
        report readiness true "ready_to_pair: 1. as avalon run ~/.local/share/mise/shims/node ~/avalon-current/apps/server/dist/bin.mjs auth pairing create --base-url ${public%/} --ttl 30m --base-dir ~/.t3 and give the link privately to the owner; 2. owner signs in under Settings → AI accounts" ready_to_pair
      fi
    else
      if [ ! -f "$BACKUP_ENV" ]; then
        report readiness true "ready_to_pair: 1. as root run sudo /root/avalon-ops/ops/avalon/host/public-address.sh <dns-name>; 2. configure nightly backups in ~/.config/avalon/backup.env before giving the owner access; 3. as avalon run ~/.local/share/mise/shims/node ~/avalon-current/apps/server/dist/bin.mjs auth pairing create --base-url https://<dns-name> --ttl 30m --base-dir ~/.t3 and give the link privately to the owner; 4. owner signs in under Settings → AI accounts" ready_to_pair
      else
        report readiness true "ready_to_pair: 1. as root run sudo /root/avalon-ops/ops/avalon/host/public-address.sh <dns-name>; 2. as avalon run ~/.local/share/mise/shims/node ~/avalon-current/apps/server/dist/bin.mjs auth pairing create --base-url https://<dns-name> --ttl 30m --base-dir ~/.t3 and give the link privately to the owner; 3. owner signs in under Settings → AI accounts" ready_to_pair
      fi
    fi
  elif [ "$signed_in" = no ]; then
    report readiness true "owner_setup_required: sign in under Settings → AI accounts" owner_setup_required
  elif [ "$pending" = 1 ]; then
    if [ "$bootstrap" = yes ]; then
      report readiness true "backups_pending: configure nightly backups in ~/.config/avalon/backup.env before team use" backups_pending
    else
      report readiness false "unhealthy: configure nightly backups before team use" unhealthy
    fi
  else
    report readiness true "operational" operational
  fi
  if [ "$pending" = 1 ] && [ "$bootstrap" = no ]; then failed=1; fi
  if [ "$json" = yes ]; then echo '}'; fi
  return "$failed"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then health_main "$@"; fi
