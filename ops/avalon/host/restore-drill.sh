#!/usr/bin/env bash
# Verify a private copy, never swap files or stop the server.
# shellcheck source=ops/avalon/host/health.sh
source "$(dirname "${BASH_SOURCE[0]}")/health.sh" || exit 1

fail_drill() { echo "restore-drill.sh: $*" >&2; exit 1; }

drill_main() (
  set -euo pipefail
  umask 077
  local days=2 dest="" config="$HOME/.config/avalon/backup.env" file newest="" kind sha heads tmp data work="" away=""
  if [ "$#" -eq 2 ] && [ "$1" = --max-days ] && [[ "$2" =~ ^[1-9][0-9]{0,4}$ ]]; then
    days="$2"
  elif [ "$#" -ne 0 ]; then
    echo "Usage: restore-drill.sh [--max-days N]" >&2
    exit 2
  fi
  [[ "$(id -un)" =~ ^(avalon|kin)$ ]] || fail_drill "run as avalon"
  export PATH="$HOME/.local/bin:$HOME/.local/share/mise/shims:$PATH"
  if [ -f "$config" ]; then
    # Read only the destination, never execute a systemd environment file.
    dest="$(sed -n 's/^ *AVALON_BACKUP_DEST= *//p' "$config" | tail -n1)" || fail_drill "cannot read backup.env"
    dest="${dest%\"}"; dest="${dest#\"}"
    dest="${dest%\'}"; dest="${dest#\'}"
    if [[ "$dest" = sftp:* ]]; then
      away="$(mktemp -d "$(avalon_tmpdir)/restore-drill.XXXXXX")" || fail_drill "cannot create the temporary directory"
      trap 'rm -rf "$away" || fail_drill "cannot remove the temporary copy"' EXIT
      restic --repo "$dest" --password-file "$HOME/.config/avalon/backup-password" --quiet restore latest \
        --tag avalon-nightly --include '/avalon-*/userdata/statev2.sqlite' --target "$away" ||
        fail_drill "cannot fetch the newest backup from $dest"
      dest="$away"
    fi
    [[ "$dest" = /* ]] || fail_drill "check AVALON_BACKUP_DEST in backup.env"
    for file in "$dest"/avalon-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]/userdata/statev2.sqlite; do
      if [ -f "$file" ] && [[ "$file" -nt "$newest" ]]; then newest="$file"; kind=nightly; fi
    done
  fi
  for file in "$BACKUP_DIR"/statev2-*.sqlite; do
    if [ -f "$file" ] && [[ "$file" -nt "$newest" ]]; then newest="$file"; kind=update; fi
  done
  [ -n "$newest" ] || fail_drill "no backup found"
  [ ! -L "$newest" ] && [ ! "$newest" -ef "$DB" ] || fail_drill "expected a separate backup file"

  user_bus
  sha="$(running_commit)" || fail_drill "cannot identify the running build"
  heads="$(build_heads "$BUILDS/$sha" 2>/dev/null)" || fail_drill "cannot read the running build's migrations"
  [[ "$heads" =~ ^[1-9][0-9]*" "[1-9][0-9]*$ ]] || fail_drill "cannot read the running build's migrations"
  tmp="$(realpath "$(avalon_tmpdir)")" || fail_drill "check the host's temporary directory"
  data="$(realpath "$(dirname "$DB")")" || fail_drill "cannot find the live database directory"
  [[ "$tmp/" != "$data/"* ]] || fail_drill "choose a temporary directory outside userdata"
  work="$(mktemp -d "$tmp/restore-drill.XXXXXX")" || fail_drill "cannot create the temporary directory"
  trap 'rm -rf "$work" "${away:-$work}" || fail_drill "cannot remove the temporary copy"' EXIT
  node --input-type=module - "$newest" "$kind" "$work" "$DB" "$days" "${heads% *}" "${heads#* }" "$SPACE_HEADROOM" <<'NODE'
import { copyFileSync, statSync, statfsSync } from "node:fs";
import { setPriority } from "node:os";
import { DatabaseSync } from "node:sqlite";

const [, , source, kind, work, database, days, t3, avalon, headroom] = process.argv;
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
  // A pre-update snapshot may lag, but must not skip or rename any migration.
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
  console.log(kind + ": integrity and foreign keys OK; migrations " + levels.join("/K") +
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
  [ "$(running_commit)" = "$sha" ] || fail_drill "build changed during the drill; run again"
)

if [ "${BASH_SOURCE[0]}" = "$0" ]; then drill_main "$@"; fi
