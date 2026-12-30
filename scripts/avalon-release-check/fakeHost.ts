// oxlint-disable effecttsgo/node-builtin-import -- Writes bash stubs for the host backup/restore scripts into a throwaway home.
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export const BACKUP_SCRIPT = NodePath.resolve(
  import.meta.dirname,
  "../../ops/avalon/host/backup.sh",
);
export const RESTORE_SCRIPT = NodePath.resolve(
  import.meta.dirname,
  "../../ops/avalon/host/restore.sh",
);

// Stubs for backup.sh and restore.sh passwd/mount lookups against a throwaway $HOME.
const BACKUP_STUBS = {
  getent: String.raw`#!/bin/sh
user="$2"
[ -n "$user" ] || user=avalon
echo "$user:x:1000:1000::$FAKE_HOME:/bin/sh"
`,
  findmnt: String.raw`#!/bin/sh
for last; do :; done
case "$*" in
  *TARGET*) case "$last" in "$FAKE_HOME/backup"*) echo /mnt/backup ;; *) echo /home ;; esac ;;
  *SOURCE*) case "$last" in "$FAKE_HOME/backup"*) echo /dev/backup ;; *) echo /dev/data ;; esac ;;
esac
`,
};

// Shared by scripts/avalon-restore.test.ts and the release check's restore stage: creates a small
// realistic Avalon Flow state (DB row, attachment, Files blob, memory blob, secret file, UUID
// environment-id, service.env, installed build migration heads), runs the real backup.sh, and
// prepares injectable stubs for systemctl, id, curl, sleep, health.
export const HARNESS = String.raw`
set -euo pipefail
mkdir -p "$HOME/.t3/userdata/attachments" "$HOME/.t3/userdata/secrets" "$HOME/backup"
chmod 700 "$HOME/.t3/userdata" "$HOME/.t3/userdata/secrets"

# Installed build at ~/avalon-current with migration heads 80/K294.
BUILD_DIR="$HOME/avalon-builds/current"
mkdir -p "$BUILD_DIR/apps/server/dist" \
  "$BUILD_DIR/apps/server/src/persistence/Migrations" \
  "$BUILD_DIR/apps/server/src/avalon/persistence/migrations"
touch "$BUILD_DIR/apps/server/dist/bin.mjs" \
  "$BUILD_DIR/apps/server/src/persistence/Migrations/080_Last.ts" \
  "$BUILD_DIR/apps/server/src/avalon/persistence/migrations/K294_UnifiedStorage.ts"
ln -sfn "$BUILD_DIR" "$HOME/avalon-current"

ENV_ID_A='11111111-1111-4111-8111-111111111111'
ENV_ID_B='22222222-2222-4222-8222-222222222222'

DB="$HOME/.t3/userdata/statev2.sqlite"
printf '%s\n' "$ENV_ID_A" >"$HOME/.t3/userdata/environment-id"
chmod 600 "$HOME/.t3/userdata/environment-id"

printf 'PDF-FAKE-ATTACHMENT-BYTES-0123456789\n' >"$HOME/.t3/userdata/attachments/att-test-1.pdf"
chmod 600 "$HOME/.t3/userdata/attachments/att-test-1.pdf"

FILE_CONTENT='uploaded-files-blob-content-alpha'
FILE_SHA="$(printf '%s' "$FILE_CONTENT" | sha256sum | awk '{print $1}')"
FILE_SHARD="$(printf '%s' "$FILE_SHA" | cut -c1-2)"
mkdir -p "$HOME/.t3/userdata/kin/blobs/$FILE_SHARD"
printf '%s' "$FILE_CONTENT" >"$HOME/.t3/userdata/kin/blobs/$FILE_SHARD/$FILE_SHA"
chmod 600 "$HOME/.t3/userdata/kin/blobs/$FILE_SHARD/$FILE_SHA"

MEM_CONTENT='# Team memory\nPrefer quarterly reviews.\n'
MEM_SHA="$(printf '%b' "$MEM_CONTENT" | sha256sum | awk '{print $1}')"
MEM_SHARD="$(printf '%s' "$MEM_SHA" | cut -c1-2)"
mkdir -p "$HOME/.t3/userdata/kin/blobs/$MEM_SHARD"
printf '%b' "$MEM_CONTENT" >"$HOME/.t3/userdata/kin/blobs/$MEM_SHARD/$MEM_SHA"
chmod 600 "$HOME/.t3/userdata/kin/blobs/$MEM_SHARD/$MEM_SHA"

printf '{"token":"INVENTED_CONN_SECRET_DO_NOT_LEAK"}\n' >"$HOME/.t3/userdata/secrets/${STORED_ID.connectionDash}c1.bin"
chmod 600 "$HOME/.t3/userdata/secrets/${STORED_ID.connectionDash}c1.bin"

printf 'T3CODE_PORT=3773\nCLAUDE_CODE_OAUTH_TOKEN=INVENTED_ENV_SECRET_DO_NOT_LEAK\n' >"$HOME/.t3/service.env"
chmod 600 "$HOME/.t3/service.env"

sqlite3 "$DB" "
  CREATE TABLE effect_sql_migrations (migration_id INTEGER, name TEXT);
  CREATE TABLE avalon_sql_migrations (migration_id INTEGER, name TEXT);
  INSERT INTO effect_sql_migrations VALUES (80, 'Last');
  INSERT INTO avalon_sql_migrations VALUES (294, 'UnifiedStorage');
  CREATE TABLE avalon_records (record_id TEXT PRIMARY KEY, title TEXT NOT NULL);
  INSERT INTO avalon_records VALUES ('rec-1', 'INVENTED_ROW_PRIVATE_NOTE');
  -- As a Space keeps its records: a computed column beside a CHECK.
  CREATE TABLE avalon_k_1 (rid INTEGER PRIMARY KEY, kind INTEGER GENERATED ALWAYS AS (1) VIRTUAL, f_1 INTEGER CHECK (abs(f_1) <= 9007199254740991)) STRICT;
  INSERT INTO avalon_k_1 (rid, f_1) VALUES (1, 4200);
  CREATE TABLE avalon_blob_refs (org_id TEXT, ref_kind TEXT, ref_key TEXT, sha256 TEXT, scope_id TEXT, bytes INTEGER, made_at INTEGER);
  INSERT INTO avalon_blob_refs VALUES ('org-1', 'file', 'file-1', '$FILE_SHA', NULL, 33, 1700000000000);
  CREATE TABLE avalon_memory_slots (org_id TEXT, scope_id TEXT, path TEXT, sha256 TEXT, bytes INTEGER, updated_at INTEGER);
  INSERT INTO avalon_memory_slots VALUES ('org-1', 'scope-1', 'MEMORY.md', '$MEM_SHA', 39, 1700000000000);
  CREATE TABLE avalon_memory_slot_versions (seq INTEGER PRIMARY KEY, org_id TEXT, scope_id TEXT, path TEXT, sha256 TEXT, previous_sha256 TEXT, at INTEGER, by_kind TEXT);
  INSERT INTO avalon_memory_slot_versions VALUES (1, 'org-1', 'scope-1', 'MEMORY.md', '$MEM_SHA', NULL, 1700000000000, 'person');
"
chmod 600 "$DB"

bash "$BACKUP_SCRIPT" --dest "$HOME/backup" --user "$(id -un)" --i-know-dest-is-encrypted >/dev/null
BACKUP_DIR_PATH="$HOME/backup/avalon-$(date +%F)"

# Record checksums of every non-DB file and full SQLite dump before wiping.
hash_files() {
  (cd "$HOME/.t3" && sha256sum \
    service.env \
    userdata/environment-id \
    userdata/attachments/att-test-1.pdf \
    "userdata/kin/blobs/$FILE_SHARD/$FILE_SHA" \
    "userdata/kin/blobs/$MEM_SHARD/$MEM_SHA" \
    userdata/secrets/${STORED_ID.connectionDash}c1.bin)
}
BEFORE_FILE_HASHES="$(hash_files)"
BEFORE_DB_DUMP="$(sqlite3 -readonly "$DB" .dump)"

# Load restore.sh and stub host services like avalon-update.test.ts.
source "$RESTORE_SCRIPT"
SPACE_HEADROOM=0
FAKE_UID=1000
FAKE_UNAME=avalon
SERVER_STOPPED=0
LITESTREAM_STATE=inactive
LITESTREAM_ENABLED=0
LITESTREAM_STOP_FAIL=0
HEALTH_EXIT=0
SERVER_ANSWERS=1
DISABLED_UNITS=""
ENABLE_FAIL=0
id() {
  if [ "$#" -gt 0 ] && [ "$1" = -un ]; then echo "$FAKE_UNAME"
  elif [ "$#" -gt 0 ] && [ "$1" = -u ]; then echo "$FAKE_UID"
  else command id "$@"; fi
}
sleep() { :; }
curl() { [ "$SERVER_ANSWERS" = 1 ]; }
systemctl() {
  echo "systemctl $*" >>"$HOME/calls"
  case "$*" in
    *"-P ActiveState avalon-litestream"*) echo "$LITESTREAM_STATE" ;;
    *"-P ActiveState avalon-server"*) if [ "$SERVER_STOPPED" = 1 ]; then echo inactive; else echo active; fi ;;
    *"-P MainPID avalon-server"*) if [ "$SERVER_STOPPED" = 1 ]; then echo 0; else echo 4242; fi ;;
    *"-P LoadState avalon-server"*) echo loaded ;;
    *"stop avalon-server"*) SERVER_STOPPED=1 ;;
    *"start avalon-server"*) SERVER_STOPPED=0 ;;
    *"--user cat avalon-litestream"*) [ "$LITESTREAM_STATE" != inactive ] || [ "$LITESTREAM_ENABLED" = 1 ] ;;
    *"is-active --quiet avalon-litestream"*) [ "$LITESTREAM_STATE" = active ] ;;
    *"is-enabled --quiet avalon-litestream"*) [ "$LITESTREAM_ENABLED" = 1 ] ;;
    *"stop avalon-litestream"*)
      if [ "$LITESTREAM_STOP_FAIL" = 1 ]; then return 1; fi
      LITESTREAM_STATE=inactive ;;
    *"start avalon-litestream"*) LITESTREAM_STATE=active ;;
    *"is-enabled --quiet "*) local unit; for unit; do :; done; [[ " $DISABLED_UNITS " != *" $unit "* ]] ;;
    *"enable --now "*) [ "$ENABLE_FAIL" = 0 ] ;;
    *"reset-failed"*) : ;;
  esac
}
restore_run_health() {
  echo "health_check" >>"$HOME/calls"
  if [ "$HEALTH_EXIT" -eq 0 ]; then
    echo "OK service: active, no restarts"
  else
    echo "FAIL backup: no backup; verify nightly backup.env and run systemctl --user start avalon-backup"
  fi
  return "$HEALTH_EXIT"
}
`;

/** Writes the stubs into `home` and returns the environment that runs HARNESS there. */
export const fakeHostEnv = (home: string): NodeJS.ProcessEnv => {
  NodeFS.mkdirSync(NodePath.join(home, "stubs"));
  for (const [name, body] of Object.entries(BACKUP_STUBS)) {
    NodeFS.writeFileSync(NodePath.join(home, "stubs", name), body, { mode: 0o755 });
  }
  return {
    ...process.env,
    FAKE_HOME: home,
    HOME: home,
    PATH: `${home}/stubs:${process.env.PATH}`,
    BACKUP_SCRIPT,
    RESTORE_SCRIPT,
    LC_ALL: "C",
  };
};
