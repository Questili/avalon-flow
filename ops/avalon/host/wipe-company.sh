#!/usr/bin/env bash
# Removes one company's Avalon Flow data from this host after the client leaves.
# Run as the avalon user on the host. Dry run first:
#
#   wipe-company.sh --dry-run --company "<company name>"
#   wipe-company.sh --company "<company name>" --yes-delete-this-company
#   wipe-company.sh --no-name-check --host "<hostname>" --yes-delete-this-company
#
# Plain deletion only (not secure erase): destroy the server and volumes at the provider
# for disk-level erasure. Does not touch off-box backups, DNS, TLS, or third-party accounts.
# Sourcing this file defines its functions and runs nothing (scripts/avalon-wipe-company.test.ts).

# Pin fixed paths and clear derived path variables so exported env vars cannot move targets.
AVALON_USER="avalon"
# A host set up before the rename keeps its `kin` account.
if [ "$(id -un)" = kin ]; then AVALON_USER=kin; fi
LITESTREAM_DIR="/etc/avalon-litestream"
LITESTREAM_ENV="/etc/avalon-litestream/litestream.env"
AGENT_IN_DIR="/var/lib/avalon-agent/in"
unset DATA_DIR UPDATE_BACKUPS_DIR AVALON_TMP_DIR BACKUP_ENV CLEAR_ALL_BACKUP_DIR RECEIPT_DIR
TIMERS=(avalon-backup.timer avalon-temp-clean.timer)
SERVICES=(avalon-backup.service avalon-temp-clean.service avalon-litestream.service avalon-server.service)

say() { printf 'wipe-company.sh: %s\n' "$*" >&2; }
die() { say "$*"; exit 1; }
wipe_usage() { sed -n '2,10p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

user_bus() {
  export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
  export DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-unix:path=$XDG_RUNTIME_DIR/bus}"
}

resolve_avalon_home() {
  command -v getent >/dev/null 2>&1 || return 1
  getent passwd "$AVALON_USER" | cut -d: -f6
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

refuse_if_symlink() {
  local p="$1" dest
  if [ -L "$p" ]; then
    dest="$(readlink "$p" 2>/dev/null || echo unknown)"
    die "refusing symlink $p -> $dest; move the data back or remove it by hand before wiping."
  fi
}

check_no_symlinks_under() {
  local cur base="$2"
  cur="$(strip_slashes "$1")"
  while [ "$cur" != "$base" ] && [ "$cur" != "/" ]; do
    refuse_if_symlink "$cur"
    cur="$(dirname "$cur")"
  done
}

check_tree_readable() {
  local p="$1" bad_dir=""
  [ -e "$p" ] || return 0
  refuse_if_symlink "$p"
  if [ -d "$p" ]; then
    [ -r "$p" ] && [ -x "$p" ] || die "unreadable directory $p (permission denied); fix permissions before wiping."
    bad_dir="$(find "$p" -type d \( ! -perm -u+r -o ! -perm -u+x \) -print 2>/dev/null | head -n1 || true)"
    [ -z "$bad_dir" ] || die "unreadable directory under $p (permission denied); fix permissions before wiping."
    find "$p" >/dev/null 2>&1 || die "unreadable entry under $p (permission denied); fix permissions before wiping."
  elif [ ! -r "$p" ]; then
    die "unreadable file $p (permission denied); fix permissions before wiping."
  fi
}

load_mounts() {
  MOUNTS_LIST=""
  if command -v findmnt >/dev/null 2>&1; then
    MOUNTS_LIST="$(findmnt -ln -o TARGET 2>/dev/null)" || die "could not inspect mount points with findmnt."
  else
    say "note: findmnt is not installed, so mount points under the targets were not checked."
  fi
}

check_no_mounts_under() {
  local target mp
  [ -n "${MOUNTS_LIST:-}" ] || return 0
  target="$(strip_slashes "$1")"
  while IFS= read -r mp; do
    [ -n "$mp" ] || continue
    mp="$(strip_slashes "$mp")"
    if is_same_or_under "$mp" "$target"; then
      die "refusing to wipe $target: mount point active at $mp; unmount it first."
    fi
  done <<<"$MOUNTS_LIST"
}

validate_avalon_home() {
  local raw
  raw="$(resolve_avalon_home)" || die "cannot resolve home directory for $AVALON_USER."
  reject_bad_path "$raw" "home directory"
  raw="$(strip_slashes "$raw")"
  refuse_if_symlink "$raw"
  [ -d "$raw" ] || die "home directory $raw does not exist."
  AVALON_HOME_REAL="$(cd -P "$raw" && pwd)" || die "cannot resolve home directory $raw."
  case "$AVALON_HOME_REAL" in
    "" | / | /home | /root | /tmp | /var | /etc | /usr) die "refusing unsafe home directory $AVALON_HOME_REAL." ;;
  esac
}

validate_data_dir() {
  local dir="$1" parent base parent_real home_real=""
  reject_bad_path "$dir" "data directory"
  dir="$(strip_slashes "$dir")"
  if [ -n "${HOME:-}" ] && [ -d "${HOME:-}" ]; then home_real="$(cd -P "$HOME" 2>/dev/null && pwd || true)"; fi
  if [ "$dir" = "$AVALON_HOME_REAL" ] || [ "$dir" = "${HOME:-}" ] || { [ -n "$home_real" ] && [ "$dir" = "$home_real" ]; }; then
    die "refusing home directory as data directory ($dir)."
  fi
  refuse_if_symlink "$dir"
  parent="$(dirname "$dir")"
  base="$(basename "$dir")"
  [ ! -L "$parent" ] && [ -d "$parent" ] || die "data directory parent $parent is not a real directory."
  parent_real="$(cd -P "$parent" && pwd)" || die "cannot resolve data directory parent $parent."
  [ "$parent_real" = "$AVALON_HOME_REAL" ] && [ "$base" = ".t3" ] ||
    die "data directory ($dir) is not under expected base $AVALON_HOME_REAL/.t3."
  if [ -e "$dir" ] && [ ! -d "$dir" ]; then die "data directory $dir exists and is not a directory."; fi
  DATA_DIR="$parent_real/$base"
}

validate_owned_home_path() {
  local p="$1" label="$2" anc anc_real
  reject_bad_path "$p" "$label"
  p="$(strip_slashes "$p")"
  if [ "$p" = "$AVALON_HOME_REAL" ] || [ "$p" = "${HOME:-}" ]; then die "refusing home directory as $label ($p)."; fi
  is_same_or_under "$p" "$AVALON_HOME_REAL" || die "$label ($p) is outside $AVALON_HOME_REAL."
  check_no_symlinks_under "$p" "$AVALON_HOME_REAL"
  anc="$(dirname "$p")"
  while [ ! -e "$anc" ] && [ "$anc" != "/" ]; do anc="$(dirname "$anc")"; done
  [ -d "$anc" ] || die "$label ancestor $anc is not a directory."
  anc_real="$(cd -P "$anc" && pwd)" || die "cannot resolve $label ancestor $anc."
  is_same_or_under "$anc_real" "$AVALON_HOME_REAL" || die "$label ($p) resolves outside $AVALON_HOME_REAL."
}

is_safe_owned_custom_tmpdir() {
  local p="$1" anc anc_real cur
  [ -n "$p" ] || return 1
  case "$p" in *$'\n'* | *$'\r'*) return 1 ;; esac
  [[ "$p" = /* ]] || return 1
  p="$(strip_slashes "$p")"
  [ "$p" != "/" ] || return 1
  case "/$p/" in */../* | */./*) return 1 ;; esac
  [ "$p" != "$AVALON_HOME_REAL" ] && [ "$p" != "${HOME:-}" ] || return 1
  is_same_or_under "$p" "$AVALON_HOME_REAL" || return 1
  # Never delete unowned config/CLI/ssh dirs or receipt dir via service.env TMPDIR.
  # The receipt folder is home by default, so only a receipt folder inside the tmpdir rules it out.
  if is_same_or_under "$RECEIPT_DIR" "$p"; then return 1; fi
  for cur in "$DATA_DIR" "$UPDATE_BACKUPS_DIR" "$CLEAR_ALL_BACKUP_DIR" "$AVALON_TMP_DIR" \
    "$AVALON_HOME_REAL/.config" "$AVALON_HOME_REAL/.claude" "$AVALON_HOME_REAL/.codex" "$AVALON_HOME_REAL/.ssh" "$AVALON_HOME_REAL/.local"; do
    if is_same_or_under "$p" "$cur" || is_same_or_under "$cur" "$p"; then return 1; fi
  done
  cur="$p"
  while [ "$cur" != "$AVALON_HOME_REAL" ] && [ "$cur" != "/" ]; do
    [ ! -L "$cur" ] || return 1
    cur="$(dirname "$cur")"
  done
  [ -d "$p" ] && [ ! -L "$p" ] && [ -O "$p" ] && [ -w "$p" ] || return 1
  anc="$(cd -P "$p" 2>/dev/null && pwd)" || return 1
  is_same_or_under "$anc" "$AVALON_HOME_REAL" || return 1
  anc_real="$anc"
  [ "$anc_real" != "$AVALON_HOME_REAL" ]
}

validate_receipt_dir() {
  local dir="$1" real
  reject_bad_path "$dir" "receipt directory"
  dir="$(strip_slashes "$dir")"
  [ ! -L "$dir" ] && [ -d "$dir" ] && [ -w "$dir" ] || die "receipt directory $dir is not a writable non-symlink directory."
  real="$(cd -P "$dir" && pwd)" || die "cannot resolve receipt directory $dir."
  if is_same_or_under "$real" "$DATA_DIR" || is_same_or_under "$real" "$UPDATE_BACKUPS_DIR" ||
    is_same_or_under "$real" "$CLEAR_ALL_BACKUP_DIR" || is_same_or_under "$real" "$AVALON_TMP_DIR" ||
    is_same_or_under "$real" "$AGENT_IN_DIR"; then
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
  [ ! -L "$target" ] || { say "refusing symlink target $target."; return 1; }
  [ -d "$allowed_base" ] && [ ! -L "$allowed_base" ] || { say "removal base $allowed_base is not a real directory."; return 1; }
  base_real="$(cd -P "$allowed_base" && pwd)" || return 1
  [ "$target" != "$base_real" ] && [ "$target" != "$AVALON_HOME_REAL" ] && [ "$target" != "${HOME:-}" ] ||
    { say "refusing to remove base directory $target."; return 1; }
  base_name="$(basename "$target")"
  [ -n "$base_name" ] && [ "$base_name" != "." ] && [ "$base_name" != ".." ] || return 1
  parent_real="$(cd -P "$(dirname "$target")" && pwd)" || return 1
  is_same_or_under "$parent_real" "$base_real" || { say "refusing to remove $target outside $base_real."; return 1; }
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
  local v
  v="$(printf '%s' "$1" | tr -d '\000-\037\177')"
  case "$v" in
    [a-zA-Z]*://*@*)
      printf '%s' "$v" | sed -E 's#^([a-zA-Z][a-zA-Z0-9+.-]*://).*@#\1<redacted>@#' ;;
    /*)
      printf '%s' "$v" ;;
    *@*:*)
      printf '%s' "$v" | sed -E 's#^.*@([^@/]+:)#<redacted>@\1#' ;;
    *)
      printf '%s' "$v" ;;
  esac
}

read_company_name() {
  local db="$DATA_DIR/userdata/statev2.sqlite" count="" has_profile="0" name=""
  COMPANY_DB_STATE="unreadable"
  STORED_COMPANY=""
  [ -f "$db" ] && [ ! -L "$db" ] && [ -r "$db" ] || return 1
  count="$(sqlite3 -init /dev/null -readonly -batch -noheader "$db" \
    "PRAGMA trusted_schema=OFF; SELECT count(*) FROM avalon_orgs;" 2>/dev/null)" || return 1
  [[ "$count" =~ ^[0-9]+$ ]] && [ "$count" -gt 0 ] || return 1
  if [ "$count" -gt 1 ]; then COMPANY_DB_STATE="multiple"; return 1; fi
  has_profile="$(sqlite3 -init /dev/null -readonly -batch -noheader "$db" \
    "PRAGMA trusted_schema=OFF; SELECT count(*) FROM sqlite_master WHERE type='table' AND name='avalon_company_profile';" 2>/dev/null || echo 0)"
  if [ "$has_profile" = "1" ]; then
    name="$(sqlite3 -init /dev/null -readonly -batch -noheader "$db" \
      "PRAGMA trusted_schema=OFF; SELECT coalesce(
         nullif(CASE WHEN json_valid(p.profile_json) AND json_type(p.profile_json, '\$.tradeName') = 'text' THEN trim(json_extract(p.profile_json, '\$.tradeName')) ELSE '' END, ''),
         nullif(CASE WHEN json_valid(p.profile_json) AND json_type(p.profile_json, '\$.legalName') = 'text' THEN trim(json_extract(p.profile_json, '\$.legalName')) ELSE '' END, ''),
         trim(o.name)) FROM avalon_orgs o LEFT JOIN avalon_company_profile p ON p.org_id = o.org_id ORDER BY o.org_id LIMIT 1;" 2>/dev/null)" || return 1
  else
    name="$(sqlite3 -init /dev/null -readonly -batch -noheader "$db" \
      "PRAGMA trusted_schema=OFF; SELECT trim(name) FROM avalon_orgs ORDER BY org_id LIMIT 1;" 2>/dev/null)" || return 1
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
      find "$1" -type f -exec stat -c '%s' {} + 2>/dev/null | awk '{s+=$1} END {printf "%.0f\n", s+0}'
    else
      find "$1" -type f -exec stat -f '%z' {} + 2>/dev/null | awk '{s+=$1} END {printf "%.0f\n", s+0}'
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

disable_unit_tracked() {
  local unit="$1"
  if systemctl --user disable "$unit" >/dev/null 2>&1; then
    DISABLED_UNITS+=("$unit")
  else
    DISABLE_FAILED_UNITS+=("$unit")
  fi
}

stop_unit_checked() {
  local unit="$1" load state pid
  load="$(systemctl --user show -P LoadState "$unit" 2>/dev/null || true)"
  state="$(systemctl --user show -P ActiveState "$unit" 2>/dev/null || true)"
  if [ "$unit" = "avalon-server.service" ]; then
    if [ "$load" = "not-found" ] && [ "$state" = "inactive" ]; then
      NOT_FOUND_UNITS+=("$unit")
      return 0
    fi
    if ! systemctl --user stop "$unit"; then
      [ "$load" = "not-found" ] && [ "$state" = "inactive" ] || die "could not stop $unit."
      NOT_FOUND_UNITS+=("$unit")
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
    STOPPED_UNITS+=("$unit")
    disable_unit_tracked "$unit"
    return 0
  fi
  if [ "$unit" = "avalon-litestream.service" ]; then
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
      STOPPED_UNITS+=("$unit")
      disable_unit_tracked "$unit"
    else
      NOT_FOUND_UNITS+=("$unit")
    fi
    return 0
  fi
  if [ "$load" = "not-found" ] && [ "$state" != "active" ] && [ "$state" != "activating" ] && [ "$state" != "deactivating" ]; then
    NOT_FOUND_UNITS+=("$unit")
    return 0
  fi
  systemctl --user stop "$unit" || die "could not stop $unit."
  state="$(systemctl --user show -P ActiveState "$unit" 2>/dev/null || true)"
  case "$state" in active | activating | reloading | deactivating) die "$unit is still $state after stop." ;; esac
  STOPPED_UNITS+=("$unit")
  disable_unit_tracked "$unit"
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

  [[ "$AVALON_USER" =~ ^[a-z_][a-z0-9_-]*$ ]] && [ "$AVALON_USER" != "root" ] || die "invalid service user '$AVALON_USER'."
  [ "$(id -u)" -ne 0 ] || die "refusing to run as root; run as $AVALON_USER."
  [ "$(id -un)" = "$AVALON_USER" ] || die "run this as $AVALON_USER, not $(id -un)."

  validate_avalon_home
  if [ -z "${DATA_DIR+x}" ]; then DATA_DIR="$AVALON_HOME_REAL/.t3"; fi
  if [ -z "${UPDATE_BACKUPS_DIR+x}" ]; then UPDATE_BACKUPS_DIR="$AVALON_HOME_REAL/avalon-update-backups"; fi
  if [ -z "${CLEAR_ALL_BACKUP_DIR+x}" ]; then CLEAR_ALL_BACKUP_DIR="$AVALON_HOME_REAL/avalon-clear-all-backup"; fi
  if [ -z "${AVALON_TMP_DIR+x}" ]; then AVALON_TMP_DIR="$AVALON_HOME_REAL/.cache/avalon-tmp"; fi
  if [ -z "${BACKUP_ENV+x}" ]; then BACKUP_ENV="$AVALON_HOME_REAL/.config/avalon/backup.env"; fi
  if [ -n "$receipt_arg" ]; then RECEIPT_DIR="$receipt_arg"; elif [ -z "${RECEIPT_DIR+x}" ]; then RECEIPT_DIR="$AVALON_HOME_REAL"; fi

  validate_data_dir "$DATA_DIR"
  validate_owned_home_path "$UPDATE_BACKUPS_DIR" "update backups directory"
  validate_owned_home_path "$CLEAR_ALL_BACKUP_DIR" "chats clear-all backup"
  validate_owned_home_path "$AVALON_TMP_DIR" "temporary staging directory"
  validate_owned_home_path "$BACKUP_ENV" "backup config"
  validate_receipt_dir "$RECEIPT_DIR"

  # Refuse symlinks on data dir children before reading the DB or stopping anything.
  local entry name
  if [ -d "$DATA_DIR" ]; then
    check_tree_readable "$DATA_DIR"
    while IFS= read -r -d '' entry; do
      [ -n "$entry" ] || continue
      refuse_if_symlink "$entry"
    done < <(find "$DATA_DIR" -mindepth 1 -maxdepth 1 -print0 2>/dev/null | LC_ALL=C sort -z)
  fi
  refuse_if_symlink "$DATA_DIR/userdata"
  refuse_if_symlink "$DATA_DIR/userdata/statev2.sqlite"
  refuse_if_symlink "$DATA_DIR/service.env"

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

  # Read backup destinations and custom TMPDIR BEFORE deleting configs; never read credentials.
  local backup_dest="" ls_bucket="" ls_endpoint="" ls_path="" ls_dest="" litestream_present=0 ls_load=""
  local service_tmpdir="" custom_tmpdir_wipe="" custom_tmpdir_manual="" agent_in_manual=""
  backup_dest="$(sanitize_dest "$(read_env_value "$BACKUP_ENV" "AVALON_BACKUP_DEST")")"
  ls_bucket="$(sanitize_dest "$(read_env_value "$LITESTREAM_ENV" "AVALON_LITESTREAM_BUCKET")")"
  ls_endpoint="$(sanitize_dest "$(read_env_value "$LITESTREAM_ENV" "AVALON_LITESTREAM_ENDPOINT")")"
  ls_path="$(sanitize_dest "$(read_env_value "$LITESTREAM_ENV" "AVALON_LITESTREAM_PATH")")"
  if [ -d "$LITESTREAM_DIR" ] || [ -e "$LITESTREAM_ENV" ] || [ -n "$ls_bucket" ] || [ -n "$ls_endpoint" ] || [ -n "$ls_path" ]; then
    litestream_present=1
  else
    ls_load="$(user_bus; systemctl --user show -P LoadState avalon-litestream.service 2>/dev/null || true)"
    if [ -n "$ls_load" ] && [ "$ls_load" != "not-found" ]; then litestream_present=1; fi
  fi
  if [ "$litestream_present" -eq 1 ]; then
    if [ -n "$ls_bucket" ]; then
      ls_dest="s3://${ls_bucket}${ls_path:+/$ls_path}${ls_endpoint:+ (endpoint: $ls_endpoint)}"
    elif [ -n "$ls_endpoint" ] || [ -n "$ls_path" ]; then
      ls_dest="endpoint=${ls_endpoint:-unknown} path=${ls_path:-unknown} (bucket unreadable — check the replica: it holds full database copies)"
    else
      ls_dest="destination unreadable from $LITESTREAM_ENV — check the replica: it holds full database copies"
    fi
  fi

  service_tmpdir="$(read_env_value "$DATA_DIR/service.env" "TMPDIR")"
  if [ -n "$service_tmpdir" ]; then
    local clean_tmp
    clean_tmp="$(strip_slashes "$(printf '%s' "$service_tmpdir" | tr -d '\000-\037\177')")"
    if [ "$clean_tmp" != "$AVALON_TMP_DIR" ] && ! is_same_or_under "$clean_tmp" "$DATA_DIR"; then
      if is_safe_owned_custom_tmpdir "$clean_tmp"; then
        custom_tmpdir_wipe="$clean_tmp"
      else
        custom_tmpdir_manual="$clean_tmp"
      fi
    fi
  fi

  local -a t_paths=() t_bases=() t_labels=() t_modes=() t_files=() t_bytes=() status_notes=() manual_cli=()
  local total_files=0 total_bytes=0

  record_target() {
    local p="$1" base="$2" label="$3" mode="${4:-remove}" absent_note="${5:-not present}" c b
    if [ "$mode" = "empty-dir" ]; then
      refuse_if_symlink "$p"
      if [ ! -e "$p" ]; then
        status_notes+=("$p ($label: not present)")
        return 0
      fi
      [ -d "$p" ] || die "$p ($label) exists and is not a directory."
      if [ ! -O "$p" ]; then
        status_notes+=("$p ($label: exists, not owned by $AVALON_USER — skipped)")
        agent_in_manual="$p (exists, not owned by $AVALON_USER)"
        return 0
      fi
      if [ ! -w "$p" ]; then
        status_notes+=("$p ($label: exists, not writable by $AVALON_USER — skipped)")
        agent_in_manual="$p (exists, not writable by $AVALON_USER)"
        return 0
      fi
      check_tree_readable "$p"
      if [ -z "$(ls -A "$p" 2>/dev/null)" ]; then
        status_notes+=("$p ($label: already empty)")
        return 0
      fi
      while IFS= read -r -d '' entry; do
        [ -n "$entry" ] || continue
        refuse_if_symlink "$entry"
      done < <(find "$p" -mindepth 1 -maxdepth 1 -print0 2>/dev/null | LC_ALL=C sort -z)
      c="$(path_file_count "$p")"; b="$(path_byte_size "$p")"
      t_paths+=("$p"); t_bases+=("$base"); t_labels+=("$label"); t_modes+=("$mode"); t_files+=("$c"); t_bytes+=("$b")
      total_files=$((total_files + c)); total_bytes=$((total_bytes + b))
      return 0
    fi
    refuse_if_symlink "$p"
    if [ -e "$p" ]; then
      check_tree_readable "$p"
      c="$(path_file_count "$p")"; b="$(path_byte_size "$p")"
      t_paths+=("$p"); t_bases+=("$base"); t_labels+=("$label"); t_modes+=("$mode"); t_files+=("$c"); t_bytes+=("$b")
      total_files=$((total_files + c)); total_bytes=$((total_bytes + b))
    else
      status_notes+=("$p ($label: $absent_note)")
    fi
  }

  record_target "$DATA_DIR/service.env" "$DATA_DIR" "service environment file (secrets)"
  record_target "$DATA_DIR/userdata" "$DATA_DIR" "company state (database, attachments, Files blobs, memory, secrets, logs)"
  record_target "$DATA_DIR/worktrees" "$DATA_DIR" "server worktrees"
  record_target "$DATA_DIR/workflows" "$DATA_DIR" "workflows"
  record_target "$DATA_DIR/caches" "$DATA_DIR" "server caches"
  if [ -d "$DATA_DIR" ]; then
    while IFS= read -r -d '' entry; do
      [ -n "$entry" ] || continue
      name="$(basename "$entry")"
      case "$name" in service.env | userdata | worktrees | workflows | caches) continue ;; esac
      record_target "$entry" "$DATA_DIR" "other data directory entry"
    done < <(find "$DATA_DIR" -mindepth 1 -maxdepth 1 -print0 2>/dev/null | LC_ALL=C sort -z)
  fi
  record_target "$UPDATE_BACKUPS_DIR" "$AVALON_HOME_REAL" "update backups directory" "remove" \
    "default directory absent — check if AVALON_UPDATE_BACKUPS was used elsewhere"
  record_target "$CLEAR_ALL_BACKUP_DIR" "$AVALON_HOME_REAL" "chats clear-all backup"
  record_target "$AVALON_TMP_DIR" "$AVALON_HOME_REAL" "local temporary/staging directory"
  if [ -n "$custom_tmpdir_wipe" ]; then
    record_target "$custom_tmpdir_wipe" "$AVALON_HOME_REAL" "service.env TMPDIR"
  fi
  record_target "$BACKUP_ENV" "$AVALON_HOME_REAL" "nightly backup config"
  # Only hosts that back up to another server have these.
  for entry in "$AVALON_HOME_REAL/.cache/avalon-backup" "$(dirname "$BACKUP_ENV")/backup-password"; do
    if [ -e "$entry" ] || [ -L "$entry" ]; then record_target "$entry" "$AVALON_HOME_REAL" "backup to another server"; fi
  done
  if [ -n "$AGENT_IN_DIR" ]; then
    reject_bad_path "$AGENT_IN_DIR" "agent input directory"
    AGENT_IN_DIR="$(strip_slashes "$AGENT_IN_DIR")"
    if [ "$AGENT_IN_DIR" != "$AVALON_HOME_REAL" ] && [ "$AGENT_IN_DIR" != "${HOME:-}" ]; then
      record_target "$AGENT_IN_DIR" "$AGENT_IN_DIR" "fenced agent staged inputs" "empty-dir"
    fi
  fi

  # Check mount points across data dir and every target before stopping anything.
  load_mounts
  check_no_mounts_under "$DATA_DIR"
  local idx
  for ((idx = 0; idx < ${#t_paths[@]}; idx++)); do
    check_no_mounts_under "${t_paths[$idx]}"
  done

  for entry in "$AVALON_HOME_REAL/.claude" "$AVALON_HOME_REAL/.claude.json" "$AVALON_HOME_REAL/.codex"; do
    if [ -e "$entry" ] || [ -L "$entry" ]; then
      manual_cli+=("$entry (provider CLI sign-in state and company conversation transcripts)")
    fi
  done
  if [ -e "$AVALON_HOME_REAL/.config/gh" ] || [ -L "$AVALON_HOME_REAL/.config/gh" ]; then
    manual_cli+=("$AVALON_HOME_REAL/.config/gh (GitHub CLI sign-in state)")
  fi

  local utc_now stamp
  utc_now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"

  render_checklist() {
    local item
    printf 'Not touched — operator checklist:\n'
    if [ -n "$backup_dest" ]; then
      printf '  - Off-box backups: delete backups at %s after agreed retention, plus any provider volume snapshots or images.\n' "$backup_dest"
    else
      printf '  - Off-box backups: delete the backup volume (no AVALON_BACKUP_DEST was set in backup.env) and any provider volume snapshots or images.\n'
    fi
    printf '  - Custom update backups: if AVALON_UPDATE_BACKUPS was ever set outside ~/avalon-update-backups, delete that directory by hand.\n'
    if [ -n "$custom_tmpdir_manual" ]; then
      printf '  - Custom service.env TMPDIR (not wiped automatically): remove %s by hand.\n' "$custom_tmpdir_manual"
    fi
    if [ -n "$agent_in_manual" ]; then
      printf '  - Fenced agent staged inputs (skipped): review and remove %s as root.\n' "$agent_in_manual"
    fi
    if [ "$litestream_present" -eq 1 ]; then
      printf '  - Litestream WAL replica: delete %s, revoke its bucket access key, and remove /etc/avalon-litestream/ as root.\n' "$ls_dest"
    fi
    printf '  - Cloud server and volumes: destroy the server and every attached volume at the provider (plain deletion on the host is not disk-level erasure).\n'
    printf '  - DNS and network: remove DNS records before releasing the IP address (or remove from Tailscale) and remove this host from your hosts file.\n'
    printf '  - TLS certificates and nginx: not touched (removed when the server is destroyed; remove nginx site and /etc/letsencrypt if reusing the host).\n'
    printf '  - Third-party accounts: confirm the owner signed out/revoked AI providers, revoked tokens that were in service.env, disconnected GitHub/deleted the GitHub App, and removed Google/Microsoft mail access.\n'
    if [ "${#manual_cli[@]}" -gt 0 ]; then
      printf '  - Unowned local CLI folders (hold provider sign-ins and company conversation transcripts; not deleted automatically — remove manually if reusing host):\n'
      for item in "${manual_cli[@]}"; do printf '      * %s\n' "$item"; done
    fi
    printf '  - Other host traces: avalon-owned entries in /tmp, systemd journals (the service user'\''s journal and the system journal for avalon-agent@* units), nginx logs if the public address was set up, the service user'\''s shell history, OS keyring entries, /var/lib/avalon-agent/work, Avalon Flow app push keys (replace if anyone else had shell access), and other tools'\'' folders under ~/.config, ~/.local/share, and ~/.ssh (destroying the server and its volumes removes all of them).\n'
  }

  render_unit_status() {
    if [ "${#STOPPED_UNITS[@]}" -gt 0 ]; then
      printf 'Units stopped: %s\n' "${STOPPED_UNITS[*]}"
    else
      printf 'Units stopped: (none loaded)\n'
    fi
    if [ "${#DISABLED_UNITS[@]}" -gt 0 ]; then
      printf 'Units disabled: %s\n' "${DISABLED_UNITS[*]}"
    fi
    if [ "${#DISABLE_FAILED_UNITS[@]}" -gt 0 ]; then
      printf 'Units stopped but NOT disabled (disable failed — disable manually): %s\n' "${DISABLE_FAILED_UNITS[*]}"
    fi
    if [ "${#NOT_FOUND_UNITS[@]}" -gt 0 ]; then
      printf 'Units not installed (not-found): %s\n' "${NOT_FOUND_UNITS[*]}"
    fi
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
    if [ "${#status_notes[@]}" -gt 0 ]; then
      printf 'Skipped / not present:\n'
      for item in "${status_notes[@]}"; do printf '  - %s\n' "$item"; done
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
  DISABLED_UNITS=()
  DISABLE_FAILED_UNITS=()
  NOT_FOUND_UNITS=()
  local unit
  for unit in "${TIMERS[@]}" "${SERVICES[@]}"; do stop_unit_checked "$unit"; done

  local -a done_paths=() done_labels=() done_files=() done_bytes=()
  local done_total_files=0 done_total_bytes=0 wipe_phase="deleting" wipe_idx=0 incomplete_handled=0

  write_incomplete_receipt() {
    local reason="$1" code="${2:-1}" j receipt_body receipt_file rerun_cmd
    if [ "$incomplete_handled" -eq 1 ]; then exit "$code"; fi
    incomplete_handled=1
    trap - ERR INT TERM
    rerun_cmd="wipe-company.sh --no-name-check --host \"$this_host\" --yes-delete-this-company"
    say "WIPE INCOMPLETE ($reason)."
    say "State: units stopped=${#STOPPED_UNITS[@]}, targets removed=${#done_paths[@]}/${#t_paths[@]}."
    say "Re-run after resolving the issue: $rerun_cmd"
    say "If that is refused because the database is still readable, re-run with --company \"<name>\" instead of --no-name-check --host."
    receipt_body="$({
      printf 'Avalon Flow company wipe receipt — INCOMPLETE\nStatus: INCOMPLETE (%s)\nHost: %s\nTime (UTC): %s\n' "$reason" "$this_host" "$utc_now"
      printf 'Deletion method: plain deletion (not secure erase; destroy the server and volumes at the provider for disk-level erasure)\n'
      render_unit_status
      printf 'Removed before failure:\n'
      if [ "${#done_paths[@]}" -gt 0 ]; then
        for ((j = 0; j < ${#done_paths[@]}; j++)); do
          printf '  - %s (%s): %s file(s), %s bytes (%s)\n' "${done_paths[$j]}" "${done_labels[$j]}" "${done_files[$j]}" "${done_bytes[$j]}" "$(format_bytes "${done_bytes[$j]}")"
        done
      else
        printf '  - (none)\n'
      fi
      printf 'Total removed so far: %s file(s), %s bytes (%s)\n' "$done_total_files" "$done_total_bytes" "$(format_bytes "$done_total_bytes")"
      if [ "$wipe_idx" -lt "${#t_paths[@]}" ]; then
        printf 'Not yet removed / failed:\n'
        for ((j = wipe_idx; j < ${#t_paths[@]}; j++)); do
          printf '  - %s (%s)\n' "${t_paths[$j]}" "${t_labels[$j]}"
        done
      fi
      printf 'Re-run command: %s\n' "$rerun_cmd"
      render_checklist
    })"
    if receipt_file="$(umask 077 && mktemp "$RECEIPT_DIR/avalon-wipe-receipt-${stamp}.XXXXXX" 2>/dev/null)" &&
      (umask 077 && printf '%s\n' "$receipt_body" >"$receipt_file"); then
      printf '%s\nReceipt written to: %s\n' "$receipt_body" "$receipt_file"
    else
      printf '%s\n' "$receipt_body"
      say "warning: could not write incomplete receipt file in $RECEIPT_DIR."
    fi
    exit "$code"
  }

  set -E
  trap 'write_incomplete_receipt "interrupted by SIGINT during $wipe_phase" 130' INT
  trap 'write_incomplete_receipt "terminated by SIGTERM during $wipe_phase" 143' TERM
  trap 'write_incomplete_receipt "command failed during $wipe_phase" 1' ERR

  local child
  for ((wipe_idx = 0; wipe_idx < ${#t_paths[@]}; wipe_idx++)); do
    if [ "${t_modes[$wipe_idx]}" = "empty-dir" ]; then
      while IFS= read -r -d '' child; do
        [ -n "$child" ] || continue
        safe_remove_under "$child" "${t_bases[$wipe_idx]}" ||
          write_incomplete_receipt "failed removing $child" 1
      done < <(find "${t_paths[$wipe_idx]}" -mindepth 1 -maxdepth 1 -print0 2>/dev/null | LC_ALL=C sort -z)
    else
      safe_remove_under "${t_paths[$wipe_idx]}" "${t_bases[$wipe_idx]}" ||
        write_incomplete_receipt "failed removing ${t_paths[$wipe_idx]}" 1
    fi
    done_paths+=("${t_paths[$wipe_idx]}")
    done_labels+=("${t_labels[$wipe_idx]}")
    done_files+=("${t_files[$wipe_idx]}")
    done_bytes+=("${t_bytes[$wipe_idx]}")
    done_total_files=$((done_total_files + t_files[wipe_idx]))
    done_total_bytes=$((done_total_bytes + t_bytes[wipe_idx]))
  done

  wipe_phase="verifying"
  if [ -d "$DATA_DIR" ] && [ ! -L "$DATA_DIR" ]; then
    local leftover=""
    leftover="$(find "$DATA_DIR" -mindepth 1 -maxdepth 1 -exec basename {} \; 2>/dev/null | LC_ALL=C sort | tr '\n' ' ' | sed 's/ $//')"
    if [ -n "$leftover" ]; then
      write_incomplete_receipt "data directory $DATA_DIR is not empty after deletion (found: $leftover)" 1
    fi
  fi

  trap - ERR INT TERM
  local receipt_body receipt_file
  receipt_body="$({
    printf 'Avalon Flow company wipe receipt\nHost: %s\nTime (UTC): %s\n' "$this_host" "$utc_now"
    printf 'Deletion method: plain deletion (not secure erase; destroy the server and volumes at the provider for disk-level erasure)\n'
    render_unit_status
    render_items "Removed:"
    render_checklist
  })"
  receipt_file="$(umask 077 && mktemp "$RECEIPT_DIR/avalon-wipe-receipt-${stamp}.XXXXXX")" ||
    die "could not create receipt file in $RECEIPT_DIR."
  (umask 077 && printf '%s\n' "$receipt_body" >"$receipt_file") || die "could not write receipt file $receipt_file."
  printf '%s\nReceipt written to: %s\n' "$receipt_body" "$receipt_file"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then wipe_main "$@"; fi
