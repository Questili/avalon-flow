#!/usr/bin/env bash
# Restores an Avalon Flow host from a backup directory created by backup.sh (or a
# whole userdata copy such as ~/avalon-clear-all-backup). Run as the avalon user:
#
#   restore.sh <backup-dir> [--replace-existing] [--different-company]
#              [--no-service-env] [--no-start] [--user avalon]
#
# Stages and checks the backup under ~/.t3 before stopping services or touching live
# state: SQLite integrity and foreign keys, migration heads not newer than the
# installed build, UUID format for environment-id (and match with the current host
# unless --different-company is passed), SHA-256 hashes of referenced blobs, and
# regular files/directories only. Refuses to overwrite existing data unless
# --replace-existing is given, moving previous files aside (never deleting them).
# Shares an exclusive flock (~/.t3/.avalon-state.lock) with backups, restores and updates.
# Exit codes: 0 restored and healthy; 3 restored, health.sh reported remaining checks;
# 1 restore failed; 2 usage error.
#
# Sourcing this file defines its functions and runs nothing (scripts/avalon-restore.test.ts).

# shellcheck source=ops/avalon/host/health.sh
source "$(dirname "${BASH_SOURCE[0]}")/health.sh" || exit 1
# shellcheck source=ops/avalon/host/went-back.sh
source "$(dirname "${BASH_SOURCE[0]}")/went-back.sh" || exit 1

RESTORE_CHECKOUT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"

restore_die() {
  echo "restore.sh: $*" >&2
  exit 1
}

# The copy itself is at fault, and nothing has been touched yet.
restore_bad_copy() {
  restore_die "$* Nothing was changed. If you copied this folder here, copy it again; otherwise restore an earlier avalon-<date>."
}

restore_usage() {
  sed -n '2,6p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

restore_check_entries_only_files_and_dirs() {
  local root="$1" label="$2" bad
  bad="$(find "$root" ! -type f ! -type d -print -quit 2>/dev/null || true)"
  if [ -n "$bad" ]; then
    restore_die "refusing non-regular entry in $label: ${bad#"$root"/}"
  fi
}

# backup.sh lists the copy's files with their sizes in files.txt, so a copy cut off on its way here shows.
# Keep in step with list_files there.
restore_check_whole() {
  local source_dir="$1" gone
  [ -f "$source_dir/files.txt" ] || return 0
  gone="$(LC_ALL=C comm -23 "$source_dir/files.txt" <(
    (cd "$source_dir" && find userdata -type f -printf '%s %p\n' && { [ ! -f service.env ] || echo service.env; }) | LC_ALL=C sort
  ))" || restore_die "cannot check the files in $source_dir. Nothing was changed."
  [ -z "$gone" ] ||
    restore_bad_copy "this copy isn't whole. Files missing or not the size they were: $(wc -l <<<"$gone"), such as $(head -n1 <<<"$gone" | sed 's/^[0-9]* //')."
}

restore_read_uuid() {
  local file="$1" size lines val
  [ -f "$file" ] && [ ! -L "$file" ] && [ -s "$file" ] || return 1
  size="$(stat -c '%s' "$file" 2>/dev/null || echo 999)"
  [ "$size" -le 128 ] || return 1
  lines="$(wc -l <"$file" 2>/dev/null || echo 99)"
  [ "$lines" -le 1 ] || return 1
  val="$(tr -d '\r\n' <"$file")"
  [[ "$val" =~ ^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$ ]] || return 1
  printf '%s' "$val"
}

restore_check_space() {
  local t3="$1" source_dir="$2" need disk mount free
  need="$(du -sb "$source_dir" 2>/dev/null | cut -f1)"
  [[ "$need" =~ ^[0-9]+$ ]] || restore_die "cannot measure backup size."
  disk="$(disk_of "$t3")" || restore_die "cannot check free space on $t3."
  mount="${disk% *}"
  free="${disk#* }"
  [[ "$free" =~ ^[0-9]+$ ]] || restore_die "cannot check free space on $t3."
  if [ "$free" -lt $((need + SPACE_HEADROOM)) ]; then
    restore_die "not enough disk space: $mount has $(numfmt --to=iec "$free") free, and the restore needs $(numfmt --to=iec $((need + SPACE_HEADROOM))) there (the staged backup and $(numfmt --to=iec "$SPACE_HEADROOM") to spare). No files were changed."
  fi
}

restore_warn_service_env() {
  local env_file="$1" vars
  vars="$(sed -nE 's/^[[:space:]]*(export[[:space:]]+)?(PATH|LD_PRELOAD|LD_LIBRARY_PATH|LD_AUDIT|NODE_OPTIONS|NODE_PATH|BASH_ENV|ENV|ZDOTDIR|PYTHONSTARTUP|PYTHONPATH)[[:space:]]*=.*/\2/p' "$env_file" 2>/dev/null | LC_ALL=C sort -u | tr '\n' ' ' | sed 's/ $//')"
  if [ -n "$vars" ]; then
    echo "restore.sh: warning: restored service.env sets loader/environment variable(s): $vars (review before trusting)." >&2
  fi
}

restore_verify_db() {
  local candidate="$1" fk
  [ -f "$candidate" ] && [ ! -L "$candidate" ] && [ -s "$candidate" ] ||
    restore_bad_copy "the copy's database is missing or empty."
  # First: a database cut short has no tables to look for either.
  [ "$(sqlite3 -readonly "$candidate" 'PRAGMA trusted_schema=OFF; PRAGMA integrity_check;' 2>/dev/null)" = ok ] ||
    restore_bad_copy "the copy's database is damaged: it failed SQLite's integrity check."
  [ "$(avalon_rows "$candidate" 'PRAGMA trusted_schema=OFF; SELECT 1 FROM avalon_sql_migrations LIMIT 1;')" = 1 ] ||
    restore_die "that folder doesn't hold an Avalon Flow database. Nothing was changed."
  fk="$(sqlite3 -readonly "$candidate" 'PRAGMA trusted_schema=OFF; PRAGMA foreign_key_check;' 2>/dev/null)" ||
    restore_bad_copy "the copy's database failed its foreign key check."
  [ -z "$fk" ] || restore_bad_copy "the copy's database is damaged: it has rows that point at rows that aren't there."
}

restore_verify_migrations() {
  local candidate="$1" build_dir="" want want_t3 want_avalon got_t3 got_avalon
  if [ -d "$CURRENT/apps/server/src/persistence/Migrations" ] &&
    [ -d "$CURRENT/apps/server/src/avalon/persistence/migrations" ]; then
    build_dir="$CURRENT"
  elif [ -d "$RESTORE_CHECKOUT/apps/server/src/persistence/Migrations" ] &&
    [ -d "$RESTORE_CHECKOUT/apps/server/src/avalon/persistence/migrations" ]; then
    build_dir="$RESTORE_CHECKOUT"
  else
    restore_die "cannot read installed build's migrations (check $CURRENT)."
  fi
  want="$(build_heads "$build_dir" 2>/dev/null)" || restore_die "cannot read installed build's migrations."
  [[ "$want" =~ ^[1-9][0-9]*" "[1-9][0-9]*$ ]] || restore_die "cannot read installed build's migrations."
  want_t3="${want% *}"
  want_avalon="${want#* }"
  got_t3="$(sqlite3 -readonly "$candidate" 'PRAGMA trusted_schema=OFF; SELECT coalesce(max(migration_id), 0) FROM effect_sql_migrations;' 2>/dev/null || echo 0)"
  got_avalon="$(avalon_rows "$candidate" 'PRAGMA trusted_schema=OFF; SELECT coalesce(max(migration_id), 0) FROM avalon_sql_migrations;' || echo 0)"
  [[ "$got_t3" =~ ^[0-9]+$ ]] && [[ "$got_avalon" =~ ^[1-9][0-9]*$ ]] ||
    restore_die "cannot read backup migration heads."
  if [ "$got_t3" -gt "$want_t3" ] || [ "$got_avalon" -gt "$want_avalon" ]; then
    restore_die "backup migrations (${got_t3}/K${got_avalon}) are newer than the installed build (${want_t3}/K${want_avalon}); update this host before restoring."
  fi
  if [ "$got_t3" -lt "$want_t3" ] || [ "$got_avalon" -lt "$want_avalon" ]; then
    RESTORE_MIGRATION_NOTE="Note: backup migrations are ${got_t3}/K${got_avalon} (installed build is ${want_t3}/K${want_avalon}); the server will migrate forward on start."
  fi
}

restore_verify_blobs() {
  local userdata="$1" candidate="$2" refs="$3" table
  : >"$refs"
  # The kin_* ones: a backup from before the rename.
  for table in {avalon,kin}_{blob_refs,memory_slots,memory_slot_versions}; do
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
    done <"$refs" | sha256sum -c - >/dev/null 2>&1
  ) || restore_bad_copy "a file or memory blob in the copy is missing or damaged."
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

# The database holds agents' folders by their full path, so on a host whose account has another home (one set
# up as Kin, restored under avalon) no agent starts until the old name leads here.
restore_note_old_home() {
  local was
  was="$(sqlite3 -readonly "$1" "PRAGMA trusted_schema=OFF; SELECT workspace_root FROM projection_projects WHERE workspace_root LIKE '%/.t3/userdata/kin/%' LIMIT 1;" 2>/dev/null)" || return 0
  was="${was%%/.t3/userdata/kin/*}"
  if [ -n "$was" ] && [ ! "$was" -ef "$HOME" ]; then
    echo "Note: this company lived in $was, and its agents can't start until that name leads here. As root: ln -sT $HOME $was"
  fi
}

restore_stop_services() {
  user_bus
  if [ "$(systemctl --user show -P ActiveState avalon-server 2>/dev/null || true)" = active ]; then
    RESTORE_SERVER_WAS_ACTIVE=1
  fi
  stop_server || restore_die "could not verify avalon-server stopped. No files were changed."
  if ! stop_litestream_if_active; then
    if [ "$RESTORE_SERVER_WAS_ACTIVE" -eq 1 ]; then
      if systemctl --user start avalon-server 2>/dev/null; then
        restore_die "could not stop avalon-litestream. No files were changed; avalon-server was restarted."
      else
        restore_die "could not stop avalon-litestream. No files were changed, but avalon-server is stopped (could not restart it); check systemctl --user status avalon-server."
      fi
    else
      restore_die "could not stop avalon-litestream. No files were changed; avalon-server remains stopped."
    fi
  fi
  RESTORE_SERVICES_STOPPED=1
  if [ -n "${LITESTREAM_WAS_ACTIVE:-}" ]; then
    RESTORE_LITESTREAM_STOPPED=1
  fi
}

restore_recover_services_on_abort() {
  [ "${RESTORE_SERVICES_STOPPED:-0}" -eq 1 ] || return 0
  local restarted=0
  if [ "${RESTORE_SERVER_WAS_ACTIVE:-0}" -eq 1 ] && [ -e "${RESTORE_USERDATA:-}" ]; then
    if systemctl --user start avalon-server 2>/dev/null; then
      restarted=1
    fi
  fi
  if [ "${RESTORE_LITESTREAM_STOPPED:-0}" -eq 1 ] && [ -e "${RESTORE_USERDATA:-}" ]; then
    restart_litestream_if_needed
  fi
  if [ "$restarted" -eq 1 ]; then
    echo "Nothing was restored. avalon-server is running again on the previous data." >&2
  else
    echo "Nothing was restored. avalon-server is stopped; start it with: systemctl --user start avalon-server" >&2
  fi
}

restore_start_services() {
  user_bus
  systemctl --user start avalon-server || restore_die "could not start avalon-server after restore."
  restart_litestream_if_needed
  wait_for_answer "$(server_url)"
}

# wipe-company.sh disables these; without this a restored host stays down after its next reboot.
restore_enable_boot_units() {
  local unit units=(avalon-server.service avalon-temp-clean.timer)
  if [ -f "$BACKUP_ENV" ]; then units+=(avalon-backup.timer); fi
  for unit in "${units[@]}"; do
    systemctl --user is-enabled --quiet "$unit" 2>/dev/null ||
      systemctl --user enable --now "$unit" >/dev/null 2>&1 ||
      echo "restore.sh: could not turn on $unit; run: systemctl --user enable --now $unit" >&2
  done
}

restore_run_health() {
  health_main
}

# Overridable test hook invoked right after previous userdata moves aside and before new userdata lands.
restore_after_old_moved() { :; }

restore_cleanup() {
  if [ "${RESTORE_OLD_MOVED:-0}" -eq 1 ] && [ "${RESTORE_NEW_IN_PLACE:-0}" -eq 0 ]; then
    if [ -n "${RESTORE_RECOVERY:-}" ] && [ -e "$RESTORE_RECOVERY/previous/userdata" ] &&
      [ ! -e "${RESTORE_USERDATA:-}" ]; then
      if mv -T "$RESTORE_RECOVERY/previous/userdata" "$RESTORE_USERDATA" 2>/dev/null; then
        echo "restore.sh: swap failed; put previous userdata back at $RESTORE_USERDATA (staged copy kept at ${RESTORE_WORK:-none})." >&2
        restore_recover_services_on_abort
        return 0
      fi
    fi
    echo "restore.sh: SWAP INCOMPLETE: ${RESTORE_USERDATA:-userdata} is not in place. Recovery directory: ${RESTORE_RECOVERY:-none}/previous/userdata . Staged copy: ${RESTORE_STAGED_UD:-none} . Put old data back with: mv -T '${RESTORE_RECOVERY:-}/previous/userdata' '${RESTORE_USERDATA:-}'" >&2
    return 0
  fi
  if [ -n "${RESTORE_WORK:-}" ]; then
    rm -rf "$RESTORE_WORK"
  fi
  if [ "${RESTORE_SERVICES_STOPPED:-0}" -eq 1 ] && [ "${RESTORE_NEW_IN_PLACE:-0}" -eq 0 ]; then
    restore_recover_services_on_abort
  fi
}

restore_main() (
  set -euo pipefail
  umask 077

  RESTORE_WORK=""
  RESTORE_RECOVERY=""
  RESTORE_USERDATA=""
  RESTORE_STAGED_UD=""
  RESTORE_OLD_MOVED=0
  RESTORE_NEW_IN_PLACE=0
  RESTORE_SERVICES_STOPPED=0
  RESTORE_SERVER_WAS_ACTIVE=0
  RESTORE_LITESTREAM_STOPPED=0
  RESTORE_SWAP_SIGNAL=0
  RESTORE_MIGRATION_NOTE=""
  trap restore_cleanup EXIT

  local avalon_user=avalon source_dir="" replace_existing=0 different_company=0 restore_service_env=1 start_after=1
  # A host set up before the rename keeps its `kin` account.
  if [ "$(id -un)" = kin ]; then avalon_user=kin; fi
  while [ $# -gt 0 ]; do
    case "$1" in
      --replace-existing) replace_existing=1 ;;
      --different-company) different_company=1 ;;
      --no-service-env) restore_service_env=0 ;;
      --no-start) start_after=0 ;;
      --user)
        [ $# -ge 2 ] || { echo "restore.sh: --user needs a name" >&2; exit 2; }
        avalon_user="$2"
        shift
        ;;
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
  [[ "$avalon_user" =~ ^[a-z_][a-z0-9_-]*$ ]] && [ "$avalon_user" != "root" ] ||
    restore_die "invalid service user '$avalon_user'."
  [ "$(id -u)" -ne 0 ] || restore_die "refusing to run as root; run as $avalon_user."
  [ "$(id -un)" = "$avalon_user" ] || restore_die "run this as $avalon_user, not $(id -un)."

  local avalon_home
  avalon_home="$(getent passwd "$avalon_user" | cut -d: -f6)" || restore_die "cannot resolve home directory for $avalon_user."
  [ -n "$avalon_home" ] && [[ "$avalon_home" = /* ]] && [ ! -L "$avalon_home" ] && [ -d "$avalon_home" ] ||
    restore_die "invalid home directory for $avalon_user."
  case "$avalon_home" in / | /home | /root | /tmp | /var | /etc | /usr)
    restore_die "refusing unsafe home directory $avalon_home."
    ;;
  esac
  HOME="$avalon_home"
  export HOME
  export PATH="$HOME/.local/bin:$HOME/.local/share/mise/shims:$PATH"

  ENV_FILE="$HOME/.config/avalon/avalon-server.env"
  UNIT_DIR="$HOME/.config/systemd/user"
  CURRENT="$HOME/avalon-current"
  BUILDS="$HOME/avalon-builds"
  DB="$HOME/.t3/userdata/statev2.sqlite"
  BACKUP_DIR="${AVALON_UPDATE_BACKUPS:-$HOME/avalon-update-backups}"
  SERVICE_ENV="$HOME/.t3/service.env"
  STATE_LOCK="$HOME/.t3/.avalon-state.lock"
  BACKUP_STATUS="$HOME/.t3/userdata/avalon-backup-status.json"
  BACKUP_ENV="$HOME/.config/avalon/backup.env"

  local t3="$HOME/.t3" userdata="$HOME/.t3/userdata" service_env="$HOME/.t3/service.env"
  RESTORE_USERDATA="$userdata"
  acquire_state_lock "$STATE_LOCK" ||
    restore_die "cannot lock $STATE_LOCK. Check whether another restore, backup or update is already running."

  local seen
  for seen in "$source_dir" "$source_dir/userdata"; do
    [ ! -L "$seen" ] || restore_die "$seen is a symlink; give the folder itself."
    # A volume from another server can number its users differently, and nobody but root sees into /root.
    [ -d "$seen" ] && [ -r "$seen" ] && [ -x "$seen" ] ||
      restore_die "$avalon_user can't open $seen. Check the path and that the volume is mounted. If the folder is there, it isn't $avalon_user's: as root, move it out of /root if it is in there, then run chown -R $avalon_user:$avalon_user on it (on a backup volume, on the whole avalon folder)."
  done
  restore_check_entries_only_files_and_dirs "$source_dir/userdata" "backup userdata"
  restore_check_whole "$source_dir"
  [ -f "$source_dir/userdata/statev2.sqlite" ] && [ -s "$source_dir/userdata/statev2.sqlite" ] ||
    restore_bad_copy "the copy has no database (userdata/statev2.sqlite)."
  local backup_env_id
  backup_env_id="$(restore_read_uuid "$source_dir/userdata/environment-id")" ||
    restore_bad_copy "the copy's environment-id is missing or damaged."
  if [ "$restore_service_env" -eq 1 ] && { [ -e "$source_dir/service.env" ] || [ -L "$source_dir/service.env" ]; }; then
    [ ! -L "$source_dir/service.env" ] && [ -f "$source_dir/service.env" ] ||
      restore_die "backup service.env must be a regular file, not a symlink."
  fi

  local src_real src_ud_real ud_real
  src_real="$(realpath "$source_dir")" || restore_die "cannot resolve $source_dir."
  src_ud_real="$(realpath "$source_dir/userdata")" || restore_die "cannot resolve $source_dir/userdata."
  if [ -e "$userdata" ]; then
    ud_real="$(realpath "$userdata")" || restore_die "cannot resolve $userdata."
    if [ "$src_real" = "$ud_real" ] || [ "$src_ud_real" = "$ud_real" ] || [[ "$src_real/" == "$ud_real/"* ]]; then
      restore_die "backup directory cannot be inside $userdata."
    fi
  fi

  local has_existing_userdata=0 has_existing_env=0 same_env_id=0 live_env_id=""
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

  if [ "$has_existing_userdata" -eq 1 ] && [ -d "$userdata" ] && { [ -e "$userdata/environment-id" ] || [ -L "$userdata/environment-id" ]; }; then
    live_env_id="$(restore_read_uuid "$userdata/environment-id" || echo '<invalid>')"
    printf 'Environment id: backup=%s current=%s\n' "$backup_env_id" "$live_env_id"
    if [ "$live_env_id" = "$backup_env_id" ]; then
      same_env_id=1
    elif [ "$different_company" -eq 0 ]; then
      restore_die "environment-id mismatch (current: $live_env_id, backup: $backup_env_id). Pass --different-company if you are replacing a fresh install or another company's host."
    fi
  fi

  # A restore that was killed or lost power left its staged copy, secrets and all. The lock says none runs now.
  if [ -d "$userdata" ]; then rm -rf "$t3"/.restore-stage.*; fi
  restore_check_space "$t3" "$source_dir"

  # Until the swap, which holds these back.
  trap 'echo "restore.sh: stopped before any data was changed. Run the same command again." >&2; exit 1' HUP INT TERM
  RESTORE_WORK="$(mktemp -d "$t3/.restore-stage.XXXXXX")" || restore_die "cannot create staging directory under $t3."
  mkdir "$RESTORE_WORK/stage"

  cp -a "$source_dir/userdata" "$RESTORE_WORK/stage/userdata" ||
    restore_die "couldn't copy $source_dir to $t3; cp says why above. If that disk is full, make room on it. Nothing was changed."
  local staged_ud="$RESTORE_WORK/stage/userdata"
  RESTORE_STAGED_UD="$staged_ud"
  restore_check_entries_only_files_and_dirs "$staged_ud" "staged userdata"
  [ "$(restore_read_uuid "$staged_ud/environment-id")" = "$backup_env_id" ] ||
    restore_bad_copy "the copy's environment-id changed while staging."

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
    install -m 600 "$source_dir/service.env" "$RESTORE_WORK/stage/service.env"
    # A backup from before the rename names its settings KIN_*, which the server no longer reads.
    (source "$RESTORE_CHECKOUT/ops/avalon/host/adopt-kin-host.sh" && add_names "$RESTORE_WORK/stage/service.env") ||
      restore_die "couldn't rename the settings in the backup's service.env."
    restore_warn_service_env "$RESTORE_WORK/stage/service.env"
    env_state="restored"
  elif [ -f "$service_env" ]; then
    env_state="kept"
  fi

  restore_verify_db "$staged_ud/statev2.sqlite"
  restore_verify_migrations "$staged_ud/statev2.sqlite"
  restore_verify_blobs "$staged_ud" "$staged_ud/statev2.sqlite" "$RESTORE_WORK/refs"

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
    RESTORE_RECOVERY="$(mktemp -d "$t3/before-restore-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")" ||
      restore_die "cannot create recovery directory under $t3."
    mkdir "$RESTORE_RECOVERY/previous"
    printf 'Recovery directory: %s\n' "$RESTORE_RECOVERY"
  fi
  # While still staged, so the server never starts on this copy without knowing that it is one.
  local replaced=""
  if [ "$same_env_id" -eq 1 ]; then replaced="$RESTORE_RECOVERY/previous/userdata/statev2.sqlite"; fi
  mark_went_back "$staged_ud" "$staged_ud/statev2.sqlite" restore "$replaced" "$userdata/avalon-went-back.json" ||
    restore_die "couldn't mark the copy as an earlier one. If the disk is full, make room on it."

  # Hold HUP/INT/TERM across the swap so an SSH drop cannot leave no live userdata.
  trap 'RESTORE_SWAP_SIGNAL=1' HUP INT TERM

  if [ "$need_prev_ud" -eq 1 ]; then
    mv -T "$userdata" "$RESTORE_RECOVERY/previous/userdata" ||
      restore_die "could not move existing userdata aside."
    RESTORE_OLD_MOVED=1
    restore_after_old_moved
  elif [ -d "$userdata" ]; then
    rmdir "$userdata" || restore_die "could not remove empty userdata directory."
  fi

  if ! mv -T "$staged_ud" "$userdata"; then
    restore_die "could not move restored userdata into place."
  fi
  RESTORE_NEW_IN_PLACE=1

  # Carry this host's own backup status across a same-company restore so health.sh stays green.
  if [ "$same_env_id" -eq 1 ] && [ "$different_company" -eq 0 ] && [ -n "$RESTORE_RECOVERY" ] &&
    [ -f "$RESTORE_RECOVERY/previous/userdata/avalon-backup-status.json" ] &&
    [ ! -L "$RESTORE_RECOVERY/previous/userdata/avalon-backup-status.json" ] &&
    [ ! -e "$userdata/avalon-backup-status.json" ]; then
    install -m 600 "$RESTORE_RECOVERY/previous/userdata/avalon-backup-status.json" \
      "$userdata/avalon-backup-status.json" || true
  fi

  if [ "$env_state" = restored ]; then
    if [ "$need_prev_env" -eq 1 ]; then
      mv -T "$service_env" "$RESTORE_RECOVERY/previous/service.env" ||
        restore_die "could not move existing service.env aside; userdata was restored and previous userdata is in ${RESTORE_RECOVERY:-none}."
    fi
    if ! mv -T "$RESTORE_WORK/stage/service.env" "$service_env"; then
      if [ -n "$RESTORE_RECOVERY" ] && [ -e "$RESTORE_RECOVERY/previous/service.env" ]; then
        mv -T "$RESTORE_RECOVERY/previous/service.env" "$service_env" || true
      fi
      restore_die "could not move restored service.env into place."
    fi
  fi

  trap - HUP INT TERM

  rm -rf "$RESTORE_WORK"
  RESTORE_WORK=""

  if [ "$RESTORE_SWAP_SIGNAL" -eq 1 ]; then
    echo "restore.sh: interrupted during swap; restored data is in place (previous state: ${RESTORE_RECOVERY:-none}). Services remain stopped; start with: systemctl --user start avalon-server, then run health.sh." >&2
    return 143
  fi

  if [ -n "$RESTORE_MIGRATION_NOTE" ]; then
    printf '%s\n' "$RESTORE_MIGRATION_NOTE"
  fi
  restore_print_summary "$source_dir" "$userdata" "$env_state" "$RESTORE_RECOVERY"
  [ -f "$source_dir/files.txt" ] ||
    echo "Note: this copy has no list of its files, so nothing can tell whether one was missing. Check the counts above."
  restore_note_old_home "$userdata/statev2.sqlite"
  if lists_unseen; then
    # Started here, a newer build could bring the database past what the build that moves them reads.
    echo "Restore succeeded. Services left stopped: this backup is from before the lists moved into Spaces. Everything in them is here, but nobody sees it in the installed build until they move: $RESTORE_CHECKOUT/ops/avalon/host/update.sh $LAST_TO_MOVE --rehearse"
    return 0
  fi

  if [ "$start_after" -eq 0 ]; then
    echo "Restore succeeded. Services left stopped (--no-start)."
    return 0
  fi

  local answered=0 health_out="" health_rc=0 fail_summary=""
  if restore_start_services; then
    answered=1
  fi
  restore_enable_boot_units

  health_out="$(restore_run_health)" || health_rc=$?
  if [ -n "$health_out" ]; then
    printf '%s\n' "$health_out"
  fi
  if [ "$answered" -eq 1 ] && [ "$health_rc" -eq 0 ]; then
    echo "Restore succeeded. Health: OK."
    return 0
  fi
  fail_summary="$(printf '%s\n' "$health_out" | grep '^FAIL ' | paste -sd '|' - | sed 's/|/; /g' || true)"
  if [ -z "$fail_summary" ] && [ "$answered" -ne 1 ]; then
    fail_summary="server did not answer on $(server_url) within ${ANSWER_TIMEOUT}s"
  elif [ -z "$fail_summary" ]; then
    fail_summary="health.sh exited with status $health_rc"
  fi
  printf 'Restore succeeded. Health says: %s\n' "$fail_summary"
  return 3
)

if [ "${BASH_SOURCE[0]}" = "$0" ]; then restore_main "$@"; fi
