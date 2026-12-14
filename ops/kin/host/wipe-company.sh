#!/usr/bin/env bash
# Removes one company's Avalon Flow data from this host after the client leaves.
# Run as the kin user on the host. Dry run first:
#
#   wipe-company.sh --dry-run --company "<company name>"
#   wipe-company.sh --company "<company name>" --yes-delete-this-company
#   wipe-company.sh --no-name-check --host "<hostname>" --yes-delete-this-company
#
# Plain deletion only (not secure erase): destroy the server and volumes at the provider
# for disk-level erasure. Does not touch off-box backups, DNS, TLS, or third-party accounts.
# Sourcing this file defines its functions and runs nothing (scripts/kin-wipe-company.test.ts).

KIN_USER="${KIN_USER:-kin}"
LITESTREAM_ENV="${LITESTREAM_ENV:-/etc/kin-litestream/litestream.env}"
AGENT_IN_DIR="${AGENT_IN_DIR:-/var/lib/kin-agent/in}"
TIMERS=(kin-backup.timer kin-temp-clean.timer)
SERVICES=(kin-backup.service kin-temp-clean.service kin-litestream.service kin-server.service)

say() { printf 'wipe-company.sh: %s\n' "$*" >&2; }
die() { say "$*"; exit 1; }
wipe_usage() { sed -n '2,10p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

user_bus() {
  export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
  export DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-unix:path=$XDG_RUNTIME_DIR/bus}"
}

resolve_kin_home() {
  command -v getent >/dev/null 2>&1 || return 1
  getent passwd "$KIN_USER" | cut -d: -f6
}

strip_slashes() {
  local p="$1"
  while [ "$p" != "/" ] && [ "${p%/}" != "$p" ]; do p="${p%/}"; done
  printf '%s' "$p"
}

reject_bad_path() {
  local p="$1" label="$2"
  [ -n "$p" ] || die "$label path is empty."
  case "$p" in *$'\n'* | *$'\r'*) die "$label path contains a newline." ;; esac
  [[ "$p" = /* ]] || die "$label path ($p) must be absolute."
  p="$(strip_slashes "$p")"
  [ "$p" != "/" ] || die "refusing / as $label."
  case "/$p/" in */../* | */./*) die "$label path ($p) contains dot segments." ;; esac
}

is_same_or_under() {
  [ -n "$2" ] && { [ "$1" = "$2" ] || [[ "$1" == "$2/"* ]]; }
}

check_no_symlinks_under() {
  local cur base="$2" label="$3"
  cur="$(strip_slashes "$1")"
  while [ "$cur" != "$base" ] && [ "$cur" != "/" ]; do
    [ ! -L "$cur" ] || die "$label path ($cur) is a symlink."
    cur="$(dirname "$cur")"
  done
}

validate_kin_home() {
  local raw
  raw="$(resolve_kin_home)" || die "cannot resolve home directory for $KIN_USER."
  reject_bad_path "$raw" "home directory"
  raw="$(strip_slashes "$raw")"
  [ ! -L "$raw" ] && [ -d "$raw" ] || die "home directory $raw must be an existing non-symlink directory."
  KIN_HOME_REAL="$(cd -P "$raw" && pwd)" || die "cannot resolve home directory $raw."
  case "$KIN_HOME_REAL" in
    "" | / | /home | /root | /tmp | /var | /etc | /usr) die "refusing unsafe home directory $KIN_HOME_REAL." ;;
  esac
}

validate_data_dir() {
  local dir="$1" parent base parent_real home_real=""
  reject_bad_path "$dir" "data directory"
  dir="$(strip_slashes "$dir")"
  if [ -n "${HOME:-}" ] && [ -d "${HOME:-}" ]; then home_real="$(cd -P "$HOME" 2>/dev/null && pwd || true)"; fi
  if [ "$dir" = "$KIN_HOME_REAL" ] || [ "$dir" = "${HOME:-}" ] || { [ -n "$home_real" ] && [ "$dir" = "$home_real" ]; }; then
    die "refusing home directory as data directory ($dir)."
  fi
  [ ! -L "$dir" ] || die "data directory $dir is a symlink."
  parent="$(dirname "$dir")"
  base="$(basename "$dir")"
  [ ! -L "$parent" ] && [ -d "$parent" ] || die "data directory parent $parent is not a real directory."
  parent_real="$(cd -P "$parent" && pwd)" || die "cannot resolve data directory parent $parent."
  [ "$parent_real" = "$KIN_HOME_REAL" ] && [ "$base" = ".t3" ] ||
    die "data directory ($dir) is not under expected base $KIN_HOME_REAL/.t3."
  if [ -e "$dir" ] && [ ! -d "$dir" ]; then die "data directory $dir exists and is not a directory."; fi
  DATA_DIR="$parent_real/$base"
}

validate_owned_home_path() {
  local p="$1" label="$2" anc anc_real
  reject_bad_path "$p" "$label"
  p="$(strip_slashes "$p")"
  if [ "$p" = "$KIN_HOME_REAL" ] || [ "$p" = "${HOME:-}" ]; then die "refusing home directory as $label ($p)."; fi
  is_same_or_under "$p" "$KIN_HOME_REAL" || die "$label ($p) is outside $KIN_HOME_REAL."
  check_no_symlinks_under "$p" "$KIN_HOME_REAL" "$label"
  anc="$(dirname "$p")"
  while [ ! -e "$anc" ] && [ "$anc" != "/" ]; do anc="$(dirname "$anc")"; done
  [ -d "$anc" ] || die "$label ancestor $anc is not a directory."
  anc_real="$(cd -P "$anc" && pwd)" || die "cannot resolve $label ancestor $anc."
  is_same_or_under "$anc_real" "$KIN_HOME_REAL" || die "$label ($p) resolves outside $KIN_HOME_REAL."
}

validate_receipt_dir() {
  local dir="$1" real
  reject_bad_path "$dir" "receipt directory"
  dir="$(strip_slashes "$dir")"
  [ ! -L "$dir" ] && [ -d "$dir" ] && [ -w "$dir" ] || die "receipt directory $dir is not a writable non-symlink directory."
  real="$(cd -P "$dir" && pwd)" || die "cannot resolve receipt directory $dir."
  if is_same_or_under "$real" "$DATA_DIR" || is_same_or_under "$real" "$UPDATE_BACKUPS_DIR" ||
    is_same_or_under "$real" "$KIN_TMP_DIR" || is_same_or_under "$real" "$AGENT_IN_DIR"; then
    die "receipt directory ($real) must be outside the wiped paths."
  fi
  RECEIPT_DIR="$real"
}

safe_remove_under() {
  local target="$1" allowed_base="$2" base_real parent_real base_name
  reject_bad_path "$target" "removal target"
  reject_bad_path "$allowed_base" "removal base"
  target="$(strip_slashes "$target")"
  allowed_base="$(strip_slashes "$allowed_base")"
  [ -d "$allowed_base" ] && [ ! -L "$allowed_base" ] || die "removal base $allowed_base is not a real directory."
  base_real="$(cd -P "$allowed_base" && pwd)" || die "cannot resolve removal base $allowed_base."
  [ "$target" != "$base_real" ] && [ "$target" != "$KIN_HOME_REAL" ] && [ "$target" != "${HOME:-}" ] ||
    die "refusing to remove base directory $target."
  base_name="$(basename "$target")"
  [ -n "$base_name" ] && [ "$base_name" != "." ] && [ "$base_name" != ".." ] || die "refusing unsafe basename for $target."
  parent_real="$(cd -P "$(dirname "$target")" && pwd)" || die "cannot resolve parent of $target."
  is_same_or_under "$parent_real" "$base_real" || die "refusing to remove $target outside $base_real."
  target="$parent_real/$base_name"
  if [ -d "$target" ] && [ ! -L "$target" ]; then
    find "$target" -type d ! -perm -u+w -exec chmod u+w -- {} + 2>/dev/null || true
  fi
  rm -rf -- "${target:?}"
}

read_env_value() {
  local file="$1" key="$2" raw=""
  [ -f "$file" ] && [ ! -L "$file" ] && [ -r "$file" ] || return 0
  raw="$(awk -v k="$key" '{
    line=$0; sub(/\r$/,"",line); sub(/^[[:space:]]+/,"",line)
    if (line ~ /^#/ || line == "") next
    sub(/^export[[:space:]]+/,"",line)
    if (substr(line,1,length(k)+1) == k "=") { val=substr(line,length(k)+2); sub(/[[:space:]]+$/,"",val); found=val }
  } END { if (found != "") print found }' "$file")"
  case "$raw" in
    \"*\") raw="${raw#\"}"; raw="${raw%\"}" ;;
    \'*\') raw="${raw#\'}"; raw="${raw%\'}" ;;
  esac
  printf '%s' "$raw"
}

sanitize_dest() {
  printf '%s' "$1" | tr -d '\000-\037\177' | sed -E 's#([a-zA-Z][a-zA-Z0-9+.-]*://)[^/@]+@#\1<redacted>@#g'
}

read_company_name() {
  local db="$DATA_DIR/userdata/statev2.sqlite" count="" has_profile="0" name=""
  COMPANY_DB_STATE="unreadable"
  STORED_COMPANY=""
  [ -f "$db" ] && [ ! -L "$db" ] && [ -r "$db" ] || return 1
  count="$(sqlite3 -init /dev/null -readonly -batch -noheader "$db" \
    "PRAGMA trusted_schema=OFF; SELECT count(*) FROM kin_orgs;" 2>/dev/null)" || return 1
  [[ "$count" =~ ^[0-9]+$ ]] && [ "$count" -gt 0 ] || return 1
  if [ "$count" -gt 1 ]; then COMPANY_DB_STATE="multiple"; return 1; fi
  has_profile="$(sqlite3 -init /dev/null -readonly -batch -noheader "$db" \
    "PRAGMA trusted_schema=OFF; SELECT count(*) FROM sqlite_master WHERE type='table' AND name='kin_company_profile';" 2>/dev/null || echo 0)"
  if [ "$has_profile" = "1" ]; then
    name="$(sqlite3 -init /dev/null -readonly -batch -noheader "$db" \
      "PRAGMA trusted_schema=OFF; SELECT coalesce(
         nullif(CASE WHEN json_valid(p.profile_json) AND json_type(p.profile_json, '\$.tradeName') = 'text' THEN trim(json_extract(p.profile_json, '\$.tradeName')) ELSE '' END, ''),
         nullif(CASE WHEN json_valid(p.profile_json) AND json_type(p.profile_json, '\$.legalName') = 'text' THEN trim(json_extract(p.profile_json, '\$.legalName')) ELSE '' END, ''),
         trim(o.name)) FROM kin_orgs o LEFT JOIN kin_company_profile p ON p.org_id = o.org_id ORDER BY o.org_id LIMIT 1;" 2>/dev/null)" || return 1
  else
    name="$(sqlite3 -init /dev/null -readonly -batch -noheader "$db" \
      "PRAGMA trusted_schema=OFF; SELECT trim(name) FROM kin_orgs ORDER BY org_id LIMIT 1;" 2>/dev/null)" || return 1
  fi
  [ -n "$name" ] || return 1
  COMPANY_DB_STATE="ok"
  STORED_COMPANY="$name"
}

path_file_count() {
  if [ -L "$1" ] || [ -f "$1" ]; then echo 1
  elif [ -d "$1" ]; then find "$1" \( -type f -o -type l \) 2>/dev/null | wc -l | tr -d ' '
  else echo 0; fi
}

path_byte_size() {
  if [ -L "$1" ]; then echo 0
  elif [ -f "$1" ]; then wc -c <"$1" | tr -d ' '
  elif [ -d "$1" ]; then
    if stat -c '%s' "$1" >/dev/null 2>&1; then
      find "$1" -type f -exec stat -c '%s' {} + 2>/dev/null | awk '{s+=$1} END {print s+0}'
    else
      find "$1" -type f -exec stat -f '%z' {} + 2>/dev/null | awk '{s+=$1} END {print s+0}'
    fi
  else echo 0; fi
}

format_bytes() {
  awk -v b="${1:-0}" 'BEGIN {
    if (b < 1024) printf "%d B\n", b
    else if (b < 1048576) printf "%.1f KiB\n", b / 1024
    else if (b < 1073741824) printf "%.1f MiB\n", b / 1048576
    else printf "%.2f GiB\n", b / 1073741824
  }'
}

stop_unit_checked() {
  local unit="$1" load state pid
  load="$(systemctl --user show -P LoadState "$unit" 2>/dev/null || true)"
  state="$(systemctl --user show -P ActiveState "$unit" 2>/dev/null || true)"
  if [ "$unit" = "kin-server.service" ]; then
    if ! systemctl --user stop "$unit"; then
      [ "$load" = "not-found" ] && [ "$state" = "inactive" ] || die "could not stop $unit."
      return 0
    fi
    state="$(systemctl --user show -P ActiveState "$unit")" || die "could not verify $unit state."
    pid="$(systemctl --user show -P MainPID "$unit")" || die "could not verify $unit MainPID."
    [ "$pid" = "0" ] || die "$unit still has MainPID=$pid after stop."
    case "$state" in
      inactive) ;;
      failed) systemctl --user reset-failed "$unit" 2>/dev/null || true ;;
      *) die "$unit is still $state after stop." ;;
    esac
    systemctl --user disable "$unit" 2>/dev/null || true
    STOPPED_UNITS+=("$unit")
    return 0
  fi
  if [ "$unit" = "kin-litestream.service" ]; then
    if [ "$state" = "active" ] || [ "$state" = "activating" ] || [ "$state" = "reloading" ] || [ "$state" = "deactivating" ] ||
      systemctl --user is-active --quiet "$unit" 2>/dev/null ||
      systemctl --user is-enabled --quiet "$unit" 2>/dev/null ||
      systemctl --user cat "$unit" >/dev/null 2>&1; then
      systemctl --user stop "$unit" || die "could not stop $unit."
      state="$(systemctl --user show -P ActiveState "$unit" 2>/dev/null || true)"
      if systemctl --user is-active --quiet "$unit" 2>/dev/null ||
        [ "$state" = "active" ] || [ "$state" = "activating" ] || [ "$state" = "reloading" ] || [ "$state" = "deactivating" ]; then
        die "$unit is still ${state:-active} after stop."
      fi
      systemctl --user disable "$unit" 2>/dev/null || true
      STOPPED_UNITS+=("$unit")
    fi
    return 0
  fi
  if [ "$load" != "not-found" ] || [ "$state" = "active" ] || [ "$state" = "activating" ] || [ "$state" = "deactivating" ]; then
    systemctl --user stop "$unit" || die "could not stop $unit."
    state="$(systemctl --user show -P ActiveState "$unit" 2>/dev/null || true)"
    case "$state" in active | activating | reloading | deactivating) die "$unit is still $state after stop." ;; esac
    systemctl --user disable "$unit" 2>/dev/null || true
    STOPPED_UNITS+=("$unit")
  fi
}

wipe_main() {
  set -euo pipefail
  local dry_run=0 yes_delete=0 no_name_check=0 company_arg="" host_arg="" receipt_arg=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --dry-run) dry_run=1 ;;
      --yes-delete-this-company) yes_delete=1 ;;
      --no-name-check) no_name_check=1 ;;
      --company) [ $# -ge 2 ] || { say "--company needs a value"; exit 2; }; company_arg="$2"; shift ;;
      --host) [ $# -ge 2 ] || { say "--host needs a value"; exit 2; }; host_arg="$2"; shift ;;
      --receipt-dir) [ $# -ge 2 ] || { say "--receipt-dir needs a directory"; exit 2; }; receipt_arg="$2"; shift ;;
      -h | --help) wipe_usage; exit 0 ;;
      *) say "unknown option: $1"; wipe_usage >&2; exit 2 ;;
    esac
    shift
  done

  [[ "$KIN_USER" =~ ^[a-z_][a-z0-9_-]*$ ]] && [ "$KIN_USER" != "root" ] || die "invalid service user '$KIN_USER'."
  [ "$(id -u)" -ne 0 ] || die "refusing to run as root; run as $KIN_USER."
  [ "$(id -un)" = "$KIN_USER" ] || die "run this as $KIN_USER, not $(id -un)."

  validate_kin_home
  if [ -z "${DATA_DIR+x}" ]; then DATA_DIR="$KIN_HOME_REAL/.t3"; fi
  if [ -z "${UPDATE_BACKUPS_DIR+x}" ]; then UPDATE_BACKUPS_DIR="${KIN_UPDATE_BACKUPS:-$KIN_HOME_REAL/kin-update-backups}"; fi
  if [ -z "${KIN_TMP_DIR+x}" ]; then KIN_TMP_DIR="$KIN_HOME_REAL/.cache/kin-tmp"; fi
  if [ -z "${BACKUP_ENV+x}" ]; then BACKUP_ENV="$KIN_HOME_REAL/.config/kin/backup.env"; fi
  if [ -n "$receipt_arg" ]; then RECEIPT_DIR="$receipt_arg"; elif [ -z "${RECEIPT_DIR+x}" ]; then RECEIPT_DIR="$KIN_HOME_REAL"; fi

  validate_data_dir "$DATA_DIR"
  validate_owned_home_path "$UPDATE_BACKUPS_DIR" "update backups directory"
  validate_owned_home_path "$KIN_TMP_DIR" "temporary staging directory"
  validate_owned_home_path "$BACKUP_ENV" "backup config"
  validate_receipt_dir "$RECEIPT_DIR"

  local this_host
  this_host="$(hostname)"
  [ -n "$this_host" ] || die "cannot determine hostname."
  [ "$no_name_check" -eq 0 ] || [ -z "$company_arg" ] || die "use either --company <name> or --no-name-check --host <hostname>, not both."

  COMPANY_DB_STATE=""
  STORED_COMPANY=""
  if read_company_name; then
    [ "$no_name_check" -eq 0 ] || die "database is readable; omit --no-name-check and pass --company <name>."
    [ -n "$company_arg" ] || die "pass --company <name> matching the company stored on this host."
    [ "$company_arg" = "$STORED_COMPANY" ] || die "company name does not match this host."
  elif [ "$COMPANY_DB_STATE" = "multiple" ]; then
    die "database contains multiple companies; wipe-company.sh only removes a single-company host."
  else
    [ "$no_name_check" -eq 1 ] || die "cannot read company name from database; pass --no-name-check --host <hostname> to confirm this host."
    [ -n "$host_arg" ] || die "--no-name-check requires --host <hostname>."
    [ "$host_arg" = "$this_host" ] || die "hostname does not match this host ($this_host)."
  fi
  if [ "$dry_run" -eq 0 ] && [ "$yes_delete" -ne 1 ]; then
    die "refusing without --yes-delete-this-company (run with --dry-run first to inspect)."
  fi

  # Read backup destinations BEFORE backup.env is deleted; never read or print credentials.
  local backup_dest="" ls_bucket="" ls_endpoint="" ls_path="" ls_dest=""
  backup_dest="$(sanitize_dest "$(read_env_value "$BACKUP_ENV" "KIN_BACKUP_DEST")")"
  ls_bucket="$(sanitize_dest "$(read_env_value "$LITESTREAM_ENV" "KIN_LITESTREAM_BUCKET")")"
  ls_endpoint="$(sanitize_dest "$(read_env_value "$LITESTREAM_ENV" "KIN_LITESTREAM_ENDPOINT")")"
  ls_path="$(sanitize_dest "$(read_env_value "$LITESTREAM_ENV" "KIN_LITESTREAM_PATH")")"
  if [ -n "$ls_bucket" ]; then ls_dest="s3://${ls_bucket}${ls_path:+/$ls_path}${ls_endpoint:+ (endpoint: $ls_endpoint)}"; fi

  local -a t_paths=() t_bases=() t_labels=() t_modes=() t_files=() t_bytes=() missing=() manual_paths=()
  local entry name total_files=0 total_bytes=0

  record_target() {
    local p="$1" base="$2" label="$3" mode="${4:-remove}" c b
    if [ "$mode" = "empty-dir" ]; then
      if [ -d "$p" ] && [ ! -L "$p" ] && [ -O "$p" ] && [ -w "$p" ] && [ -n "$(ls -A "$p" 2>/dev/null)" ]; then
        c="$(path_file_count "$p")"; b="$(path_byte_size "$p")"
        t_paths+=("$p"); t_bases+=("$base"); t_labels+=("$label"); t_modes+=("$mode"); t_files+=("$c"); t_bytes+=("$b")
        total_files=$((total_files + c)); total_bytes=$((total_bytes + b))
      else
        missing+=("$p ($label)")
      fi
      return 0
    fi
    if [ -e "$p" ] || [ -L "$p" ]; then
      c="$(path_file_count "$p")"; b="$(path_byte_size "$p")"
      t_paths+=("$p"); t_bases+=("$base"); t_labels+=("$label"); t_modes+=("$mode"); t_files+=("$c"); t_bytes+=("$b")
      total_files=$((total_files + c)); total_bytes=$((total_bytes + b))
    else
      missing+=("$p ($label)")
    fi
  }

  record_target "$DATA_DIR/service.env" "$DATA_DIR" "service environment file (secrets)"
  record_target "$DATA_DIR/userdata" "$DATA_DIR" "company state (database, attachments, Files blobs, memory, secrets, logs)"
  record_target "$DATA_DIR/worktrees" "$DATA_DIR" "server worktrees"
  record_target "$DATA_DIR/workflows" "$DATA_DIR" "workflows"
  record_target "$DATA_DIR/caches" "$DATA_DIR" "server caches"
  if [ -d "$DATA_DIR" ] && [ ! -L "$DATA_DIR" ]; then
    while IFS= read -r -d '' entry; do
      [ -n "$entry" ] || continue
      name="$(basename "$entry")"
      case "$name" in service.env | userdata | worktrees | workflows | caches) continue ;; esac
      record_target "$entry" "$DATA_DIR" "other data directory entry"
    done < <(find "$DATA_DIR" -mindepth 1 -maxdepth 1 -print0 2>/dev/null | LC_ALL=C sort -z)
  fi
  record_target "$UPDATE_BACKUPS_DIR" "$KIN_HOME_REAL" "update backups directory"
  record_target "$KIN_TMP_DIR" "$KIN_HOME_REAL" "local temporary/staging directory"
  record_target "$BACKUP_ENV" "$KIN_HOME_REAL" "nightly backup config"
  if [ -n "$AGENT_IN_DIR" ]; then
    reject_bad_path "$AGENT_IN_DIR" "agent input directory"
    AGENT_IN_DIR="$(strip_slashes "$AGENT_IN_DIR")"
    if [ "$AGENT_IN_DIR" != "$KIN_HOME_REAL" ] && [ "$AGENT_IN_DIR" != "${HOME:-}" ]; then
      record_target "$AGENT_IN_DIR" "$AGENT_IN_DIR" "fenced agent staged inputs" "empty-dir"
    fi
  fi
  for entry in "$KIN_HOME_REAL/.claude" "$KIN_HOME_REAL/.claude.json" "$KIN_HOME_REAL/.codex" "$KIN_HOME_REAL/.config/gh" "$KIN_HOME_REAL/kin-clear-all-backup"; do
    if [ -e "$entry" ] || [ -L "$entry" ]; then manual_paths+=("$entry"); fi
  done

  local utc_now stamp
  utc_now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"

  render_checklist() {
    local mp
    printf 'Not touched — operator checklist:\n'
    if [ -n "$backup_dest" ]; then
      printf '  - Off-box backups: delete backups at %s after agreed retention, plus any provider volume snapshots or images.\n' "$backup_dest"
    else
      printf '  - Off-box backups: delete the backup volume (no KIN_BACKUP_DEST was set in backup.env) and any provider volume snapshots or images.\n'
    fi
    if [ -n "$ls_dest" ]; then
      printf '  - Litestream WAL replica: delete %s, revoke its bucket access key, and remove /etc/kin-litestream/ as root.\n' "$ls_dest"
    fi
    printf '  - Cloud server and volumes: destroy the server and every attached volume at the provider (plain deletion on the host is not disk-level erasure).\n'
    printf '  - DNS and network: remove DNS records before releasing the IP address (or remove from Tailscale) and remove this host from your hosts file.\n'
    printf '  - TLS certificates and nginx: not touched (removed when the server is destroyed; remove nginx site and /etc/letsencrypt if reusing the host).\n'
    printf '  - Third-party accounts: confirm the owner signed out/revoked AI providers, revoked tokens that were in service.env, disconnected GitHub/deleted the GitHub App, and removed Google/Microsoft mail access.\n'
    if [ "${#manual_paths[@]}" -gt 0 ]; then
      printf '  - Unowned local sign-in/backup paths (not deleted automatically; review or remove manually if reusing host):\n'
      for mp in "${manual_paths[@]}"; do printf '      * %s\n' "$mp"; done
    fi
    printf '  - Other host state: OS keyring entries (if any), /var/lib/kin-agent/work (owned by kin-agent), and Avalon Flow app push keys if anyone else had shell access.\n'
  }

  render_items() {
    local heading="$1" i item
    printf '%s\n' "$heading"
    if [ "${#t_paths[@]}" -gt 0 ]; then
      for ((i = 0; i < ${#t_paths[@]}; i++)); do
        printf '  - %s (%s): %s file(s), %s bytes (%s)\n' "${t_paths[$i]}" "${t_labels[$i]}" "${t_files[$i]}" "${t_bytes[$i]}" "$(format_bytes "${t_bytes[$i]}")"
      done
    else
      printf '  - (none)\n'
    fi
    printf 'Total: %s file(s), %s bytes (%s)\n' "$total_files" "$total_bytes" "$(format_bytes "$total_bytes")"
    if [ "${#missing[@]}" -gt 0 ]; then
      printf 'Not present:\n'
      for item in "${missing[@]}"; do printf '  - %s\n' "$item"; done
    fi
  }

  if [ "$dry_run" -eq 1 ]; then
    printf 'Avalon Flow company wipe — DRY RUN (nothing will be stopped or removed)\nHost: %s\nTime (UTC): %s\n' "$this_host" "$utc_now"
    printf 'Deletion method: plain deletion (not secure erase; destroy the server and volumes at the provider for disk-level erasure)\n'
    printf 'Units that would be stopped and disabled: %s %s\n' "${TIMERS[*]}" "${SERVICES[*]}"
    render_items "Paths that would be removed:"
    render_checklist
    printf 'Dry run: nothing was stopped or removed. Re-run with --yes-delete-this-company to delete.\n'
    return 0
  fi

  user_bus
  STOPPED_UNITS=()
  local unit i child
  for unit in "${TIMERS[@]}" "${SERVICES[@]}"; do stop_unit_checked "$unit"; done
  for ((i = 0; i < ${#t_paths[@]}; i++)); do
    if [ "${t_modes[$i]}" = "empty-dir" ]; then
      while IFS= read -r -d '' child; do
        [ -n "$child" ] || continue
        safe_remove_under "$child" "${t_bases[$i]}"
      done < <(find "${t_paths[$i]}" -mindepth 1 -maxdepth 1 -print0 2>/dev/null | LC_ALL=C sort -z)
    else
      safe_remove_under "${t_paths[$i]}" "${t_bases[$i]}"
    fi
  done

  local receipt_body receipt_file
  receipt_body="$({
    printf 'Avalon Flow company wipe receipt\nHost: %s\nTime (UTC): %s\n' "$this_host" "$utc_now"
    printf 'Deletion method: plain deletion (not secure erase; destroy the server and volumes at the provider for disk-level erasure)\n'
    if [ "${#STOPPED_UNITS[@]}" -gt 0 ]; then
      printf 'Units stopped and disabled: %s\n' "${STOPPED_UNITS[*]}"
    else
      printf 'Units stopped and disabled: (none loaded)\n'
    fi
    render_items "Removed:"
    render_checklist
  })"
  receipt_file="$(umask 077 && mktemp "$RECEIPT_DIR/kin-wipe-receipt-${stamp}.XXXXXX")" ||
    die "could not create receipt file in $RECEIPT_DIR."
  (umask 077 && printf '%s\n' "$receipt_body" >"$receipt_file") || die "could not write receipt file $receipt_file."
  printf '%s\nReceipt written to: %s\n' "$receipt_body" "$receipt_file"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then wipe_main "$@"; fi
