#!/usr/bin/env bash
# Restores an Avalon Flow host from a backup directory created by backup.sh (or a
# whole userdata copy such as ~/kin-clear-all-backup). Run as the kin user:
#
#   restore.sh <backup-dir> [--replace-existing] [--no-service-env] [--no-start] [--user kin]
#
# Validates the backup (database integrity, foreign keys, environment-id, referenced
# blobs, no symlinks) in a private staging directory before stopping services or
# touching live state. Refuses to overwrite existing data unless --replace-existing
# is given, in which case existing files are moved aside (never deleted). Starts
# services and runs health.sh at the end, exiting non-zero if health fails.
#
# Sourcing this file defines its functions and runs nothing (scripts/kin-restore.test.ts).

# shellcheck source=ops/kin/host/health.sh
source "$(dirname "${BASH_SOURCE[0]}")/health.sh" || exit 1

restore_die() {
  echo "restore.sh: $*" >&2
  exit 1
}

restore_usage() {
  sed -n '2,6p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

restore_has_symlinks() {
  [ -L "$1" ] || [ -n "$(find "$1" -type l -print -quit 2>/dev/null)" ]
}

restore_verify_db() {
  local candidate="$1" fk
  [ -f "$candidate" ] && [ ! -L "$candidate" ] && [ -s "$candidate" ] ||
    restore_die "backup database is missing or empty."
  [ "$(sqlite3 -readonly "$candidate" 'PRAGMA trusted_schema=OFF; SELECT 1 FROM kin_sql_migrations LIMIT 1;' 2>/dev/null)" = 1 ] ||
    restore_die "backup does not contain an Avalon Flow database."
  [ "$(sqlite3 -readonly "$candidate" 'PRAGMA trusted_schema=OFF; PRAGMA integrity_check;' 2>/dev/null)" = ok ] ||
    restore_die "backup database failed its SQLite integrity check."
  fk="$(sqlite3 -readonly "$candidate" 'PRAGMA trusted_schema=OFF; PRAGMA foreign_key_check;' 2>/dev/null)" ||
    restore_die "backup database failed its foreign key check."
  [ -z "$fk" ] || restore_die "backup database failed its foreign key check."
}

restore_verify_blobs() {
  local userdata="$1" candidate="$2" refs="$3" table
  : >"$refs"
  for table in kin_blob_refs kin_memory_slots kin_memory_slot_versions; do
    if [ "$(sqlite3 -readonly "$candidate" "PRAGMA trusted_schema=OFF; SELECT count(*) FROM sqlite_master WHERE type='table' AND name='$table';" 2>/dev/null)" = 1 ]; then
      sqlite3 -readonly "$candidate" "PRAGMA trusted_schema=OFF; SELECT sha256 FROM $table;" >>"$refs" ||
        restore_die "could not read blob references from $table."
    fi
  done
  [ -s "$refs" ] || return 0
  LC_ALL=C sort -u "$refs" -o "$refs"
  (
    cd "$userdata" || exit 1
    [ ! -L kin ] && [ ! -L kin/blobs ] || exit 1
    while IFS= read -r hash; do
      [ -n "$hash" ] || continue
      [[ "$hash" =~ ^[0-9a-f]{64}$ ]] || exit 1
      dir="kin/blobs/${hash:0:2}"
      [ ! -L "$dir" ] && [ ! -L "$dir/$hash" ] && [ -f "$dir/$hash" ] || exit 1
      printf '%s  %s/%s\n' "$hash" "$dir" "$hash" || exit 1
    done <"$refs" | sha256sum -c - >/dev/null
  ) || restore_die "a file or memory blob in the backup is missing or damaged."
}

restore_count_dir() {
  local dir="$1" count=0 bytes=0 size
  if [ -d "$dir" ]; then
    while IFS= read -r size; do
      count=$((count + 1))
      bytes=$((bytes + size))
    done < <(find "$dir" -type f -printf '%s\n' 2>/dev/null)
  fi
  echo "$count $bytes"
}

restore_print_summary() {
  local source_dir="$1" userdata="$2" env_state="$3" recovery="$4"
  local db_bytes tables att_stats blob_stats sec_stats
  db_bytes="$(stat -c '%s' "$userdata/statev2.sqlite")"
  tables="$(sqlite3 -readonly "$userdata/statev2.sqlite" \
    "PRAGMA trusted_schema=OFF; SELECT count(*) FROM pragma_table_list WHERE schema='main' AND type='table' AND name NOT GLOB 'sqlite_*';" 2>/dev/null || echo 0)"
  att_stats="$(restore_count_dir "$userdata/attachments")"
  blob_stats="$(restore_count_dir "$userdata/kin/blobs")"
  sec_stats="$(restore_count_dir "$userdata/secrets")"
  printf 'Restored from %s\n' "$source_dir"
  printf '  database: %s bytes (%s tables)\n' "$db_bytes" "$tables"
  printf '  attachments: %s files (%s bytes)\n' "${att_stats% *}" "${att_stats#* }"
  printf '  blobs: %s files (%s bytes)\n' "${blob_stats% *}" "${blob_stats#* }"
  printf '  secrets: %s files\n' "${sec_stats% *}"
  printf '  service.env: %s\n' "$env_state"
  printf '  environment-id: present\n'
  if [ -n "$recovery" ]; then
    printf '  previous state: %s\n' "$recovery"
  fi
}

restore_stop_services() {
  user_bus
  stop_server || restore_die "could not verify kin-server stopped. Nothing was changed."
  stop_litestream_if_active || restore_die "could not stop kin-litestream. Nothing was changed."
}

restore_start_services() {
  user_bus
  systemctl --user start kin-server || restore_die "could not start kin-server after restore."
  restart_litestream_if_needed
  wait_for_answer "$(server_url)"
}

restore_run_health() {
  health_main
}

restore_main() (
  set -euo pipefail
  umask 077

  local kin_user=kin source_dir="" replace_existing=0 restore_service_env=1 start_after=1
  while [ $# -gt 0 ]; do
    case "$1" in
      --replace-existing) replace_existing=1 ;;
      --no-service-env) restore_service_env=0 ;;
      --no-start) start_after=0 ;;
      --user) kin_user="${2:?--user needs a name}"; shift ;;
      -h | --help) restore_usage; exit 0 ;;
      -*) echo "restore.sh: unknown option: $1" >&2; restore_usage >&2; exit 2 ;;
      *)
        if [ -n "$source_dir" ]; then
          echo "restore.sh: unexpected argument: $1" >&2
          restore_usage >&2
          exit 2
        fi
        source_dir="$1"
        ;;
    esac
    shift
  done

  [ -n "$source_dir" ] || { restore_usage >&2; exit 2; }
  [ "$(id -un)" = "$kin_user" ] || restore_die "run this as $kin_user, not $(id -un)."
  export PATH="$HOME/.local/bin:$HOME/.local/share/mise/shims:$PATH"

  local t3="$HOME/.t3" userdata="$HOME/.t3/userdata" service_env="$HOME/.t3/service.env"
  [ ! -L "$source_dir" ] && [ -d "$source_dir" ] || restore_die "backup directory $source_dir does not exist or is a symlink."
  [ ! -L "$source_dir/userdata" ] && [ -d "$source_dir/userdata" ] ||
    restore_die "backup directory $source_dir has no userdata folder."
  [ ! -L "$source_dir/userdata/statev2.sqlite" ] && [ -f "$source_dir/userdata/statev2.sqlite" ] && [ -s "$source_dir/userdata/statev2.sqlite" ] ||
    restore_die "backup has no statev2.sqlite."
  [ ! -L "$source_dir/userdata/environment-id" ] && [ -f "$source_dir/userdata/environment-id" ] && [ -s "$source_dir/userdata/environment-id" ] ||
    restore_die "backup has no environment-id."
  if [ "$restore_service_env" -eq 1 ] && { [ -e "$source_dir/service.env" ] || [ -L "$source_dir/service.env" ]; }; then
    [ ! -L "$source_dir/service.env" ] && [ -f "$source_dir/service.env" ] ||
      restore_die "backup service.env must be a regular file, not a symlink."
  fi

  mkdir -p "$t3"
  local src_real src_ud_real ud_real
  src_real="$(realpath "$source_dir")" || restore_die "cannot resolve $source_dir."
  src_ud_real="$(realpath "$source_dir/userdata")" || restore_die "cannot resolve $source_dir/userdata."
  if [ -e "$userdata" ]; then
    ud_real="$(realpath "$userdata")" || restore_die "cannot resolve $userdata."
    if [ "$src_real" = "$ud_real" ] || [ "$src_ud_real" = "$ud_real" ] || [[ "$src_real/" == "$ud_real/"* ]]; then
      restore_die "backup directory cannot be inside $userdata."
    fi
  fi

  local has_existing_userdata=0 has_existing_env=0
  if [ -L "$userdata" ] || { [ -e "$userdata" ] && [ ! -d "$userdata" ]; } ||
    { [ -d "$userdata" ] && [ -n "$(ls -A "$userdata" 2>/dev/null)" ]; }; then
    has_existing_userdata=1
  fi
  if [ "$restore_service_env" -eq 1 ] && [ -f "$source_dir/service.env" ] &&
    { [ -e "$service_env" ] || [ -L "$service_env" ]; }; then
    has_existing_env=1
  fi
  if [ "$replace_existing" -eq 0 ] && { [ "$has_existing_userdata" -eq 1 ] || [ "$has_existing_env" -eq 1 ]; }; then
    restore_die "existing data found under $t3. Re-run with --replace-existing to move it aside safely first."
  fi

  local work="" recovery=""
  work="$(mktemp -d "$t3/.restore-stage.XXXXXX")" || restore_die "cannot create staging directory under $t3."
  trap 'rm -rf "$work"' EXIT
  mkdir "$work/stage"

  cp -a "$source_dir/userdata" "$work/stage/userdata"
  local staged_ud="$work/stage/userdata"
  local check_path
  for check_path in statev2.sqlite environment-id secrets attachments kin kin/blobs; do
    if [ -e "$staged_ud/$check_path" ] || [ -L "$staged_ud/$check_path" ]; then
      if restore_has_symlinks "$staged_ud/$check_path"; then
        restore_die "refusing symlink under backup userdata/$check_path."
      fi
    fi
  done

  chmod -R go-rwx "$staged_ud"
  chmod 700 "$staged_ud"
  chmod 600 "$staged_ud/statev2.sqlite" "$staged_ud/environment-id"
  if [ -d "$staged_ud/secrets" ]; then
    find "$staged_ud/secrets" -type d -exec chmod 700 {} +
    find "$staged_ud/secrets" -type f -exec chmod 600 {} +
  fi
  if [ -d "$staged_ud/kin/blobs" ]; then
    find "$staged_ud/kin/blobs" -type d -exec chmod 700 {} +
    find "$staged_ud/kin/blobs" -type f -exec chmod 600 {} +
  fi

  local env_state="absent"
  if [ "$restore_service_env" -eq 0 ]; then
    if [ -f "$service_env" ]; then env_state="kept"; fi
  elif [ -f "$source_dir/service.env" ]; then
    install -m 600 "$source_dir/service.env" "$work/stage/service.env"
    env_state="restored"
  elif [ -f "$service_env" ]; then
    env_state="kept"
  fi

  restore_verify_db "$staged_ud/statev2.sqlite"
  restore_verify_blobs "$staged_ud" "$staged_ud/statev2.sqlite" "$work/refs"

  restore_stop_services

  local need_prev_ud=0 need_prev_env=0
  if [ -L "$userdata" ] || { [ -e "$userdata" ] && [ ! -d "$userdata" ]; } ||
    { [ -d "$userdata" ] && [ -n "$(ls -A "$userdata" 2>/dev/null)" ]; }; then
    need_prev_ud=1
  fi
  if [ "$env_state" = restored ] && { [ -e "$service_env" ] || [ -L "$service_env" ]; }; then
    need_prev_env=1
  fi
  if [ "$replace_existing" -eq 0 ] && { [ "$need_prev_ud" -eq 1 ] || [ "$need_prev_env" -eq 1 ]; }; then
    restore_die "existing data appeared under $t3 before swap. Re-run with --replace-existing."
  fi

  if [ "$need_prev_ud" -eq 1 ] || [ "$need_prev_env" -eq 1 ]; then
    recovery="$(mktemp -d "$t3/before-restore-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")" ||
      restore_die "cannot create recovery directory under $t3."
    mkdir "$recovery/previous"
  fi

  if [ "$need_prev_ud" -eq 1 ]; then
    mv "$userdata" "$recovery/previous/userdata" || restore_die "could not move existing userdata aside."
  elif [ -d "$userdata" ]; then
    rmdir "$userdata" || restore_die "could not remove empty userdata directory."
  fi

  if ! mv "$staged_ud" "$userdata"; then
    if [ -n "$recovery" ] && [ -e "$recovery/previous/userdata" ]; then
      mv "$recovery/previous/userdata" "$userdata" || true
    fi
    restore_die "could not move restored userdata into place."
  fi

  if [ "$env_state" = restored ]; then
    if [ "$need_prev_env" -eq 1 ]; then
      mv "$service_env" "$recovery/previous/service.env" ||
        restore_die "could not move existing service.env aside; userdata was restored and previous userdata is in ${recovery:-none}."
    fi
    if ! mv "$work/stage/service.env" "$service_env"; then
      if [ -n "$recovery" ] && [ -e "$recovery/previous/service.env" ]; then
        mv "$recovery/previous/service.env" "$service_env" || true
      fi
      restore_die "could not move restored service.env into place."
    fi
  fi

  rm -rf "$work"
  work=""

  restore_print_summary "$source_dir" "$userdata" "$env_state" "$recovery"

  if [ "$start_after" -eq 0 ]; then
    echo "Services left stopped (--no-start)."
    return 0
  fi

  local answered=0
  if restore_start_services; then
    answered=1
  fi

  local health_rc=0
  restore_run_health || health_rc=$?
  if [ "$answered" -ne 1 ] && [ "$health_rc" -eq 0 ]; then
    echo "restore.sh: server did not answer on $(server_url) within ${ANSWER_TIMEOUT}s." >&2
    return 1
  fi
  return "$health_rc"
)

if [ "${BASH_SOURCE[0]}" = "$0" ]; then restore_main "$@"; fi
