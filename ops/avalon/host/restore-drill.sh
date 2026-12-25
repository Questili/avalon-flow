#!/usr/bin/env bash
# Verify a private copy, never swap files or stop the server.
# shellcheck source=ops/avalon/host/restore.sh
source "$(dirname "${BASH_SOURCE[0]}")/restore.sh" || exit 1
# shellcheck source=ops/avalon/host/backup-layout.sh
source "$(dirname "${BASH_SOURCE[0]}")/backup-layout.sh" || exit 1

fail_drill() { echo "restore-drill.sh: $*" >&2; exit 1; }

drill_main() (
  set -euo pipefail
  umask 077
  local days=2 dest copy newest="" sha heads tmp data work userdata source_id live_id
  if [ "$#" -eq 2 ] && [ "$1" = --max-days ] && [[ "$2" =~ ^[1-9][0-9]{0,4}$ ]]; then
    days="$2"
  elif [ "$#" -ne 0 ]; then
    echo "Usage: restore-drill.sh [--max-days N]" >&2
    exit 2
  fi
  [[ "$(id -un)" =~ ^(avalon|kin)$ ]] || fail_drill "run as avalon"
  export PATH="$HOME/.local/bin:$HOME/.local/share/mise/shims:$PATH"
  [ -f "$BACKUP_ENV" ] || fail_drill "nightly backup is not configured"
  # Read only the destination, never execute a systemd environment file.
  dest="$(sed -n 's/^ *AVALON_BACKUP_DEST= *//p' "$BACKUP_ENV" | tail -n1)" || fail_drill "cannot read backup.env"
  dest="${dest%\"}"; dest="${dest#\"}"
  dest="${dest%\'}"; dest="${dest#\'}"
  tmp="$(realpath "$(avalon_tmpdir)")" || fail_drill "check the host's temporary directory"
  data="$(realpath "$(dirname "$DB")")" || fail_drill "cannot find the live database directory"
  [[ "$tmp/" != "$data/"* ]] || fail_drill "choose a temporary directory outside userdata"
  work="$(mktemp -d "$tmp/restore-drill.XXXXXX")" || fail_drill "cannot create the temporary directory"
  trap 'rm -rf "$work" || fail_drill "cannot remove the temporary copy"' EXIT
  if [[ "$dest" = sftp:* ]]; then
    local repo=(restic --repo "$dest" --password-file "$HOME/.config/avalon/backup-password" --quiet)
    local stats bytes free
    stats="$("${repo[@]}" stats latest --tag avalon-nightly --json)" ||
      fail_drill "cannot measure the newest backup from $dest"
    bytes="$(node -p 'JSON.parse(process.argv[1]).total_size' "$stats")" || fail_drill "invalid backup size"
    free="$(disk_of "$work")" || fail_drill "cannot check temporary space"
    free="${free#* }"
    [[ "$bytes" =~ ^[0-9]+$ && "$free" =~ ^[0-9]+$ ]] || fail_drill "cannot compare sizes"
    (( free >= bytes + SPACE_HEADROOM )) || fail_drill "not enough room for the nightly backup and 1 GiB to spare"
    "${repo[@]}" restore latest --tag avalon-nightly --target "$work/fetched" ||
      fail_drill "cannot fetch the newest backup from $dest"
    dest="$work/fetched"
  else
    [[ "$dest" = /* ]] || fail_drill "check AVALON_BACKUP_DEST in backup.env"
    check_backup_volume "$dest" "$data" fail_drill
  fi
  # Pick by the published date before looking inside. A broken newest copy must fail the drill.
  for copy in "$dest"/avalon-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]; do
    if [ -e "$copy" ] || [ -L "$copy" ]; then newest="$copy"; fi
  done
  [ -n "$newest" ] || fail_drill "no nightly backup found"
  userdata="$newest/userdata"
  [[ -d "$userdata" && ! -L "$newest" && ! -L "$userdata" ]] ||
    fail_drill "missing or linked nightly backup directory"
  restore_check_entries_only_files_and_dirs "$newest" "nightly backup"
  [[ -f "$userdata/statev2.sqlite" && ! "$userdata/statev2.sqlite" -ef "$DB" ]] ||
    fail_drill "expected a separate backup file"
  source_id="$(restore_read_uuid "$userdata/environment-id")" || fail_drill "missing or invalid backup environment-id"
  live_id="$(restore_read_uuid "$data/environment-id")" || fail_drill "missing or invalid live environment-id"
  [ "$source_id" = "$live_id" ] || fail_drill "backup belongs to another environment"
  [ ! -f "$SERVICE_ENV" ] || [ -f "$newest/service.env" ] || fail_drill "missing backup service.env"
  [ ! -d "$data/secrets" ] || [ -d "$userdata/secrets" ] || fail_drill "missing backup secrets directory"
  [ -s "$newest/files.txt" ] || fail_drill "missing nightly files.txt"
  list_files "$newest" | cmp -s - "$newest/files.txt" ||
    fail_drill "nightly backup does not match files.txt"

  user_bus
  sha="$(running_commit)" || fail_drill "cannot identify the running build"
  heads="$(build_heads "$BUILDS/$sha" 2>/dev/null)" || fail_drill "cannot read the running build's migrations"
  [[ "$heads" =~ ^[1-9][0-9]*" "[1-9][0-9]*$ ]] || fail_drill "cannot read the running build's migrations"
  node --input-type=module - "$userdata/statev2.sqlite" "$work" "$DB" "$days" "${heads% *}" "${heads#* }" "$SPACE_HEADROOM" <<'NODE' || exit 1
import { copyFileSync, statSync, statfsSync } from "node:fs";
import { setPriority } from "node:os";
import { DatabaseSync } from "node:sqlite";

const [, , source, work, database, days, t3, avalon, headroom] = process.argv;
let reason = "cannot read the backup file";
function requireCheck(ok) {
  if (!ok) throw new Error(reason);
}

function totals(db) {
  const tables = db.prepare(`SELECT name FROM pragma_table_list
    WHERE schema='main' AND type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name`).all();
  return new Map(tables.map(({ name }) => {
    const quoted = name.replaceAll('"', '""');
    return [name, db.prepare('SELECT count(*) AS n FROM "' + quoted + '"').get().n];
  }));
}

try {
  setPriority(10);
  const { size, mtimeMs } = statSync(source);
  const age = Date.now() - mtimeMs;
  reason = "backup timestamp is in the future";
  requireCheck(age >= 0);
  reason = "backup older than " + days + " days";
  requireCheck(age <= Number(days) * 86400000);
  reason = "not enough room for the temporary copy and 1 GiB to spare";
  const { bavail, bsize } = statfsSync(work);
  requireCheck(bavail * bsize >= size + Number(headroom));
  reason = "could not copy the backup";
  const path = work + "/statev2.sqlite";
  copyFileSync(source, path);
  requireCheck(statSync(path).size === size);

  reason = "backup failed the SQLite integrity check";
  requireCheck(size > 0);
  using copy = new DatabaseSync(path, { readOnly: true });
  copy.exec("PRAGMA trusted_schema=OFF");
  requireCheck(copy.prepare("PRAGMA integrity_check").get()?.integrity_check === "ok");
  reason = "backup failed the foreign key check";
  requireCheck(!copy.prepare("PRAGMA foreign_key_check").get());

  reason = "cannot open the live database read-only";
  using live = new DatabaseSync(database, { readOnly: true, timeout: 250 });
  const levels = [];
  // A nightly snapshot may lag, but must not skip or rename any migration.
  for (const [table, head] of [["effect_sql_migrations", t3], ["avalon_sql_migrations", avalon]]) {
    const sql = "SELECT migration_id, name FROM " + table + " ORDER BY migration_id";
    reason = "live migrations do not match the running build";
    const current = live.prepare(sql).all();
    requireCheck(current.at(-1)?.migration_id === Number(head));
    reason = "backup has incompatible migrations: " + table;
    // A backup from before the rename keeps the same history in kin_sql_migrations.
    const old = table === "avalon_sql_migrations" &&
      !copy.prepare("SELECT 1 FROM sqlite_schema WHERE name = ?").get(table);
    const saved = copy.prepare(old ? sql.replace(table, "kin_sql_migrations") : sql).all();
    requireCheck(saved.length && saved.every(({ migration_id, name }, index) =>
      migration_id === current[index]?.migration_id && name === current[index].name));
    levels.push(saved.at(-1).migration_id);
  }
  reason = "could not count backup rows";
  const saved = totals(copy);
  reason = "could not count live rows; retry when the host is quieter";
  const current = totals(live);
  console.log("Backup modified " + new Date(mtimeMs).toISOString());
  console.log("nightly: integrity and foreign keys OK; migrations " + levels.join("/K") +
    " (running " + t3 + "/K" + avalon + ")");
  console.log("table backup live");
  for (const table of new Set([...saved.keys(), ...current.keys()])) {
    console.log(table.replace(/[^a-zA-Z0-9_]/g, "_"), saved.get(table) ?? "-", current.get(table) ?? "-");
  }
} catch {
  console.error("restore-drill.sh: " + reason);
  process.exitCode = 1;
}
NODE
  restore_verify_blobs "$userdata" "$work/statev2.sqlite" "$work/refs"
  echo "Nightly files, host identity and referenced blobs OK"
  [ "$(running_commit)" = "$sha" ] || fail_drill "build changed during the drill; run again"
)

if [ "${BASH_SOURCE[0]}" = "$0" ]; then drill_main "$@"; fi
