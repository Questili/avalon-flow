// oxlint-disable effecttsgo/node-builtin-import -- Tests the real host backup/restore scripts in bash against a throwaway home.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { describe, expect, it } from "vite-plus/test";

const BACKUP_SCRIPT = NodePath.resolve(import.meta.dirname, "../ops/kin/host/backup.sh");
const RESTORE_SCRIPT = NodePath.resolve(import.meta.dirname, "../ops/kin/host/restore.sh");

// Stubs for backup.sh and restore.sh passwd/mount lookups against a throwaway $HOME.
const BACKUP_STUBS = {
  getent: String.raw`#!/bin/sh
user="$2"
[ -n "$user" ] || user=kin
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

// Shared bash setup: creates a small realistic Avalon Flow state (DB row, attachment, Files blob,
// memory blob, secret file, UUID environment-id, service.env, installed build migration heads),
// runs the real backup.sh, and prepares injectable stubs for systemctl, id, curl, sleep, health.
const HARNESS = String.raw`
set -euo pipefail
mkdir -p "$HOME/.t3/userdata/attachments" "$HOME/.t3/userdata/secrets" "$HOME/backup"
chmod 700 "$HOME/.t3/userdata" "$HOME/.t3/userdata/secrets"

# Installed build at ~/kin-current with migration heads 80/K294.
BUILD_DIR="$HOME/kin-builds/current"
mkdir -p "$BUILD_DIR/apps/server/dist" \
  "$BUILD_DIR/apps/server/src/persistence/Migrations" \
  "$BUILD_DIR/apps/server/src/kin/persistence/migrations"
touch "$BUILD_DIR/apps/server/dist/bin.mjs" \
  "$BUILD_DIR/apps/server/src/persistence/Migrations/080_Last.ts" \
  "$BUILD_DIR/apps/server/src/kin/persistence/migrations/K294_UnifiedStorage.ts"
ln -sfn "$BUILD_DIR" "$HOME/kin-current"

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

printf '{"token":"INVENTED_CONN_SECRET_DO_NOT_LEAK"}\n' >"$HOME/.t3/userdata/secrets/kin-connection-c1.bin"
chmod 600 "$HOME/.t3/userdata/secrets/kin-connection-c1.bin"

printf 'T3CODE_PORT=3773\nCLAUDE_CODE_OAUTH_TOKEN=INVENTED_ENV_SECRET_DO_NOT_LEAK\n' >"$HOME/.t3/service.env"
chmod 600 "$HOME/.t3/service.env"

sqlite3 "$DB" "
  CREATE TABLE effect_sql_migrations (migration_id INTEGER, name TEXT);
  CREATE TABLE kin_sql_migrations (migration_id INTEGER, name TEXT);
  INSERT INTO effect_sql_migrations VALUES (80, 'Last');
  INSERT INTO kin_sql_migrations VALUES (294, 'UnifiedStorage');
  CREATE TABLE kin_records (record_id TEXT PRIMARY KEY, title TEXT NOT NULL);
  INSERT INTO kin_records VALUES ('rec-1', 'INVENTED_ROW_PRIVATE_NOTE');
  CREATE TABLE kin_blob_refs (org_id TEXT, ref_kind TEXT, ref_key TEXT, sha256 TEXT, scope_id TEXT, bytes INTEGER, made_at INTEGER);
  INSERT INTO kin_blob_refs VALUES ('org-1', 'file', 'file-1', '$FILE_SHA', NULL, 33, 1700000000000);
  CREATE TABLE kin_memory_slots (org_id TEXT, scope_id TEXT, path TEXT, sha256 TEXT, bytes INTEGER, updated_at INTEGER);
  INSERT INTO kin_memory_slots VALUES ('org-1', 'scope-1', 'MEMORY.md', '$MEM_SHA', 39, 1700000000000);
  CREATE TABLE kin_memory_slot_versions (seq INTEGER PRIMARY KEY, org_id TEXT, scope_id TEXT, path TEXT, sha256 TEXT, previous_sha256 TEXT, at INTEGER, by_kind TEXT);
  INSERT INTO kin_memory_slot_versions VALUES (1, 'org-1', 'scope-1', 'MEMORY.md', '$MEM_SHA', NULL, 1700000000000, 'person');
"
chmod 600 "$DB"

bash "$BACKUP_SCRIPT" --dest "$HOME/backup" --user "$(id -un)" --i-know-dest-is-encrypted >/dev/null
BACKUP_DIR_PATH="$HOME/backup/kin-$(date +%F)"

# Record checksums of every non-DB file and full SQLite dump before wiping.
hash_files() {
  (cd "$HOME/.t3" && sha256sum \
    service.env \
    userdata/environment-id \
    userdata/attachments/att-test-1.pdf \
    "userdata/kin/blobs/$FILE_SHARD/$FILE_SHA" \
    "userdata/kin/blobs/$MEM_SHARD/$MEM_SHA" \
    userdata/secrets/kin-connection-c1.bin)
}
BEFORE_FILE_HASHES="$(hash_files)"
BEFORE_DB_DUMP="$(sqlite3 -readonly "$DB" .dump)"

# Load restore.sh and stub host services like kin-update.test.ts.
source "$RESTORE_SCRIPT"
SPACE_HEADROOM=0
FAKE_UID=1000
FAKE_UNAME=kin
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
    *"-P ActiveState kin-litestream"*) echo "$LITESTREAM_STATE" ;;
    *"-P ActiveState kin-server"*) if [ "$SERVER_STOPPED" = 1 ]; then echo inactive; else echo active; fi ;;
    *"-P MainPID kin-server"*) if [ "$SERVER_STOPPED" = 1 ]; then echo 0; else echo 4242; fi ;;
    *"-P LoadState kin-server"*) echo loaded ;;
    *"stop kin-server"*) SERVER_STOPPED=1 ;;
    *"start kin-server"*) SERVER_STOPPED=0 ;;
    *"--user cat kin-litestream"*) [ "$LITESTREAM_STATE" != inactive ] || [ "$LITESTREAM_ENABLED" = 1 ] ;;
    *"is-active --quiet kin-litestream"*) [ "$LITESTREAM_STATE" = active ] ;;
    *"is-enabled --quiet kin-litestream"*) [ "$LITESTREAM_ENABLED" = 1 ] ;;
    *"stop kin-litestream"*)
      if [ "$LITESTREAM_STOP_FAIL" = 1 ]; then return 1; fi
      LITESTREAM_STATE=inactive ;;
    *"start kin-litestream"*) LITESTREAM_STATE=active ;;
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
    echo "FAIL backup: no backup; verify nightly backup.env and run systemctl --user start kin-backup"
  fi
  return "$HEALTH_EXIT"
}
`;

function onFakeHost(program: string) {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-restore-"));
  try {
    NodeFS.mkdirSync(NodePath.join(home, "stubs"));
    for (const [name, body] of Object.entries(BACKUP_STUBS)) {
      NodeFS.writeFileSync(NodePath.join(home, "stubs", name), body, { mode: 0o755 });
    }
    const result = NodeChildProcess.spawnSync("bash", ["-c", `${HARNESS}\n${program}`, "bash"], {
      encoding: "utf8",
      env: {
        ...process.env,
        FAKE_HOME: home,
        HOME: home,
        PATH: `${home}/stubs:${process.env.PATH}`,
        BACKUP_SCRIPT,
        RESTORE_SCRIPT,
        LC_ALL: "C",
      },
    });
    return {
      status: result.status,
      out: result.stdout.trim().split("\n").filter(Boolean),
      stdout: result.stdout,
      said: result.stderr,
    };
  } finally {
    NodeFS.rmSync(home, { recursive: true, force: true });
  }
}

describe("kin restore.sh", () => {
  // The host is Linux: backup.sh and restore.sh use GNU tar, stat, sha256sum, mv -T and flock.
  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "restores database, attachment, Files blob, memory blob, secrets, environment-id and service.env byte-for-byte with strict modes",
    () => {
      const { out, stdout, said, status } = onFakeHost(String.raw`
rm -rf "$HOME/.t3/userdata" "$HOME/.t3/service.env"
restore_main "$BACKUP_DIR_PATH"
echo "restore_status=$?"
AFTER_FILE_HASHES="$(hash_files)"
[ "$BEFORE_FILE_HASHES" = "$AFTER_FILE_HASHES" ] && echo "file_hashes_match=yes"
cmp -s "$BACKUP_DIR_PATH/userdata/statev2.sqlite" "$HOME/.t3/userdata/statev2.sqlite" && echo "db_snapshot_match=yes"
AFTER_DB_DUMP="$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" .dump)"
[ "$BEFORE_DB_DUMP" = "$AFTER_DB_DUMP" ] && echo "db_dump_match=yes"
echo "row=$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" "SELECT title FROM kin_records WHERE record_id='rec-1';")"
echo "mode_userdata=$(stat -c '%a' "$HOME/.t3/userdata")"
echo "mode_db=$(stat -c '%a' "$HOME/.t3/userdata/statev2.sqlite")"
echo "mode_envid=$(stat -c '%a' "$HOME/.t3/userdata/environment-id")"
echo "mode_secrets_dir=$(stat -c '%a' "$HOME/.t3/userdata/secrets")"
echo "mode_secret_file=$(stat -c '%a' "$HOME/.t3/userdata/secrets/kin-connection-c1.bin")"
echo "mode_file_blob=$(stat -c '%a' "$HOME/.t3/userdata/kin/blobs/$FILE_SHARD/$FILE_SHA")"
echo "mode_mem_blob=$(stat -c '%a' "$HOME/.t3/userdata/kin/blobs/$MEM_SHARD/$MEM_SHA")"
echo "mode_service_env=$(stat -c '%a' "$HOME/.t3/service.env")"
LEAKED_PERMS="$(find "$HOME/.t3/userdata" "$HOME/.t3/service.env" -perm /077 | wc -l)"
echo "leaked_perms=$LEAKED_PERMS"
echo "stage_leftovers=$(ls -1d "$HOME/.t3"/.restore-stage.* 2>/dev/null | wc -l)"
echo "calls=$(tr '\n' '|' <"$HOME/calls")"
`);
      expect(status, said).toBe(0);
      expect(out, said).toContain("restore_status=0");
      expect(out, said).toContain("file_hashes_match=yes");
      expect(out, said).toContain("db_snapshot_match=yes");
      expect(out, said).toContain("db_dump_match=yes");
      expect(out, said).toContain("row=INVENTED_ROW_PRIVATE_NOTE");
      expect(out, said).toContain("mode_userdata=700");
      expect(out, said).toContain("mode_db=600");
      expect(out, said).toContain("mode_envid=600");
      expect(out, said).toContain("mode_secrets_dir=700");
      expect(out, said).toContain("mode_secret_file=600");
      expect(out, said).toContain("mode_file_blob=600");
      expect(out, said).toContain("mode_mem_blob=600");
      expect(out, said).toContain("mode_service_env=600");
      expect(out, said).toContain("leaked_perms=0");
      expect(out, said).toContain("stage_leftovers=0");
      // Never print secret values anywhere in restore output or stderr.
      expect(stdout + said).not.toContain("INVENTED_CONN_SECRET_DO_NOT_LEAK");
      expect(stdout + said).not.toContain("INVENTED_ENV_SECRET_DO_NOT_LEAK");
      // Summary includes plain counts/sizes and no row content before the explicit test echo.
      const beforeSummaryEnd = stdout.split("restore_status=")[0] ?? "";
      expect(beforeSummaryEnd).not.toContain("INVENTED_ROW_PRIVATE_NOTE");
      expect(beforeSummaryEnd).toMatch(/database:.*bytes/);
      expect(beforeSummaryEnd).toMatch(/attachments: 1 file/);
      expect(beforeSummaryEnd).toMatch(/blobs: 2 file/);
      expect(beforeSummaryEnd).toMatch(/secrets: 1 file/);
      expect(beforeSummaryEnd).toMatch(/service\.env: restored/);
      expect(beforeSummaryEnd).toContain("Restore succeeded. Health: OK.");
      // Stop before start, health check at the end.
      const calls = out.find((line) => line.startsWith("calls=")) ?? "";
      expect(calls).toMatch(/stop kin-server.*start kin-server.*health_check/);
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "refuses over existing data without --replace-existing, carries kin-backup-status.json on same-host restore, and moves existing data aside",
    () => {
      const { out, said, status } = onFakeHost(String.raw`
sqlite3 "$HOME/.t3/userdata/statev2.sqlite" "UPDATE kin_records SET title = 'LIVE_NEWER_DATA' WHERE record_id = 'rec-1';"
printf 'T3CODE_PORT=3773\nLIVE_MARKER=1\n' >"$HOME/.t3/service.env"

set +e
(restore_main "$BACKUP_DIR_PATH")
refused=$?
set -e
echo "refused=$refused"
echo "calls_after_refusal=$([ -f "$HOME/calls" ] && wc -l <"$HOME/calls" || echo 0)"
echo "still_live=$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" "SELECT title FROM kin_records WHERE record_id='rec-1';")"

restore_main "$BACKUP_DIR_PATH" --replace-existing
echo "replaced_status=$?"
echo "restored_row=$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" "SELECT title FROM kin_records WHERE record_id='rec-1';")"
prev_dir="$(ls -1d "$HOME/.t3"/before-restore-*/previous | head -n1)"
echo "prev_row=$(sqlite3 -readonly "$prev_dir/userdata/statev2.sqlite" "SELECT title FROM kin_records WHERE record_id='rec-1';")"
grep -q 'LIVE_MARKER=1' "$prev_dir/service.env" && echo "prev_env_kept=yes"
echo "prev_dir_mode=$(stat -c '%a' "$(dirname "$prev_dir")")"
[ -f "$HOME/.t3/userdata/kin-backup-status.json" ] && echo "backup_status_carried=yes"
echo "backup_status_mode=$(stat -c '%a' "$HOME/.t3/userdata/kin-backup-status.json")"
`);
      expect(status, said).toBe(0);
      expect(out, said).toContain("refused=1");
      expect(out, said).toContain("calls_after_refusal=0");
      expect(out, said).toContain("still_live=LIVE_NEWER_DATA");
      expect(out, said).toContain("replaced_status=0");
      expect(out, said).toContain("restored_row=INVENTED_ROW_PRIVATE_NOTE");
      expect(out, said).toContain("prev_row=LIVE_NEWER_DATA");
      expect(out, said).toContain("prev_env_kept=yes");
      expect(out, said).toContain("prev_dir_mode=700");
      expect(out, said).toContain("backup_status_carried=yes");
      expect(out, said).toContain("backup_status_mode=600");
      expect(said).toMatch(/--replace-existing/);
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "refuses corrupted database, tampered blob, missing/invalid environment-id, or any non-regular entry (nested symlink or FIFO) before stopping and leaves no stage",
    () => {
      const { out, said, status } = onFakeHost(String.raw`
sqlite3 "$HOME/.t3/userdata/statev2.sqlite" "UPDATE kin_records SET title = 'UNTOUCHED_LIVE' WHERE record_id = 'rec-1';"

# 1. Corrupted SQLite database
cp -a "$BACKUP_DIR_PATH" "$HOME/bad-db"
printf 'not a sqlite database' >"$HOME/bad-db/userdata/statev2.sqlite"
set +e; (restore_main "$HOME/bad-db" --replace-existing); echo "bad_db=$?"; set -e

# 2. Tampered Files blob (1 byte changed)
cp -a "$BACKUP_DIR_PATH" "$HOME/bad-blob"
printf 'X' >>"$HOME/bad-blob/userdata/kin/blobs/$FILE_SHARD/$FILE_SHA"
set +e; (restore_main "$HOME/bad-blob" --replace-existing); echo "bad_blob=$?"; set -e

# 3. Missing environment-id
cp -a "$BACKUP_DIR_PATH" "$HOME/bad-envid"
rm -f "$HOME/bad-envid/userdata/environment-id"
set +e; (restore_main "$HOME/bad-envid" --replace-existing); echo "bad_envid=$?"; set -e

# 4. Malformed environment-id
cp -a "$BACKUP_DIR_PATH" "$HOME/bad-envid-fmt"
printf 'not a valid uuid\nsecond line\n' >"$HOME/bad-envid-fmt/userdata/environment-id"
set +e; (restore_main "$HOME/bad-envid-fmt" --replace-existing); echo "bad_envid_fmt=$?"; set -e

# 5. Symlink planted at service.env
cp -a "$BACKUP_DIR_PATH" "$HOME/bad-symlink"
rm -f "$HOME/bad-symlink/service.env"
ln -s /etc/passwd "$HOME/bad-symlink/service.env"
set +e; (restore_main "$HOME/bad-symlink" --replace-existing); echo "bad_symlink=$?"; set -e

# 6. Symlink planted outside previously checked paths (settings.json and nested under workspaces)
cp -a "$BACKUP_DIR_PATH" "$HOME/bad-settings-link"
ln -s /etc/hosts "$HOME/bad-settings-link/userdata/settings.json"
set +e; (restore_main "$HOME/bad-settings-link" --replace-existing); echo "bad_settings_link=$?"; set -e

cp -a "$BACKUP_DIR_PATH" "$HOME/bad-nested-link"
mkdir -p "$HOME/bad-nested-link/userdata/kin/workspaces/org1"
ln -s /etc/hosts "$HOME/bad-nested-link/userdata/kin/workspaces/org1/escape"
set +e; (restore_main "$HOME/bad-nested-link" --replace-existing); echo "bad_nested_link=$?"; set -e

# 7. FIFO planted inside userdata
cp -a "$BACKUP_DIR_PATH" "$HOME/bad-fifo"
mkfifo "$HOME/bad-fifo/userdata/named-pipe"
set +e; (restore_main "$HOME/bad-fifo" --replace-existing); echo "bad_fifo=$?"; set -e

echo "live_after=$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" "SELECT title FROM kin_records WHERE record_id='rec-1';")"
echo "calls_total=$([ -f "$HOME/calls" ] && wc -l <"$HOME/calls" || echo 0)"
echo "recovery_dirs=$(ls -1d "$HOME/.t3"/before-restore-* 2>/dev/null | wc -l)"
echo "stage_leftovers=$(ls -1d "$HOME/.t3"/.restore-stage.* 2>/dev/null | wc -l)"
`);
      expect(status, said).toBe(0);
      expect(out, said).toContain("bad_db=1");
      expect(out, said).toContain("bad_blob=1");
      expect(out, said).toContain("bad_envid=1");
      expect(out, said).toContain("bad_envid_fmt=1");
      expect(out, said).toContain("bad_symlink=1");
      expect(out, said).toContain("bad_settings_link=1");
      expect(out, said).toContain("bad_nested_link=1");
      expect(out, said).toContain("bad_fifo=1");
      expect(out, said).toContain("live_after=UNTOUCHED_LIVE");
      expect(out, said).toContain("calls_total=0");
      expect(out, said).toContain("recovery_dirs=0");
      expect(out, said).toContain("stage_leftovers=0");
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "turns kin-server and its timers back on for the next boot after a restore, and a failed enable does not fail the restore",
    () => {
      const { out, said, status } = onFakeHost(String.raw`
rm -rf "$HOME/.t3/userdata" "$HOME/.t3/service.env"
DISABLED_UNITS="kin-server.service kin-temp-clean.timer kin-backup.timer"
mkdir -p "$HOME/.config/kin" && touch "$HOME/.config/kin/backup.env"
: >"$HOME/calls"
restore_main "$BACKUP_DIR_PATH"
echo "with_backup_env=$(grep -o 'enable --now .*' "$HOME/calls" | tr '\n' ',')"
echo "calls=$(tr '\n' '|' <"$HOME/calls")"

rm "$HOME/.config/kin/backup.env"
: >"$HOME/calls"
restore_main "$BACKUP_DIR_PATH" --replace-existing
echo "without_backup_env=$(grep -o 'enable --now .*' "$HOME/calls" | tr '\n' ',')"

DISABLED_UNITS=""
: >"$HOME/calls"
restore_main "$BACKUP_DIR_PATH" --replace-existing
echo "already_enabled=$(grep -c ' enable ' "$HOME/calls" || true)"

DISABLED_UNITS="kin-server.service"
ENABLE_FAIL=1
set +e
(restore_main "$BACKUP_DIR_PATH" --replace-existing)
echo "failed_enable_status=$?"
set -e
`);
      expect(status, said).toBe(0);
      expect(out, said).toContain(
        "with_backup_env=enable --now kin-server.service,enable --now kin-temp-clean.timer,enable --now kin-backup.timer,",
      );
      const calls = out.find((line) => line.startsWith("calls=")) ?? "";
      expect(calls).toMatch(/start kin-server.*enable --now kin-server\.service.*health_check/);
      expect(out, said).toContain(
        "without_backup_env=enable --now kin-server.service,enable --now kin-temp-clean.timer,",
      );
      expect(out, said).toContain("already_enabled=0");
      expect(out, said).toContain("failed_enable_status=0");
      expect(said).toContain(
        "restore.sh: could not turn on kin-server.service; run: systemctl --user enable --now kin-server.service",
      );
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "exits 3 with a clear restore-succeeded message when health.sh fails, and respects --no-start, --no-service-env, and loader-var warnings",
    () => {
      const { out, stdout, said, status } = onFakeHost(String.raw`
rm -rf "$HOME/.t3/userdata" "$HOME/.t3/service.env"
cp -a "$BACKUP_DIR_PATH" "$HOME/loader-backup"
printf 'LD_PRELOAD=/tmp/invented.so\nNODE_OPTIONS=--inspect\n' >>"$HOME/loader-backup/service.env"
HEALTH_EXIT=1
set +e
(restore_main "$HOME/loader-backup")
echo "unhealthy_status=$?"
set -e

# --no-service-env keeps existing service.env; --no-start skips starting and health check
printf 'T3CODE_PORT=3773\nHOST_OWN_ENV=kept\n' >"$HOME/.t3/service.env"
chmod 600 "$HOME/.t3/service.env"
: >"$HOME/calls"
DISABLED_UNITS="kin-server.service kin-temp-clean.timer kin-backup.timer"
restore_main "$BACKUP_DIR_PATH" --replace-existing --no-service-env --no-start
echo "nostart_status=$?"
grep -q 'HOST_OWN_ENV=kept' "$HOME/.t3/service.env" && echo "env_preserved=yes"
echo "starts_after_nostart=$(grep -c 'start kin-server' "$HOME/calls" || true)"
echo "health_after_nostart=$(grep -c 'health_check' "$HOME/calls" || true)"
echo "enables_after_nostart=$(grep -c ' enable ' "$HOME/calls" || true)"
`);
      expect(status, said).toBe(0);
      expect(out, said).toContain("unhealthy_status=3");
      expect(stdout).toContain("Restore succeeded. Health says: FAIL backup:");
      expect(said).toMatch(/warning:.*service\.env.*LD_PRELOAD/);
      expect(said).toMatch(/warning:.*service\.env.*NODE_OPTIONS/);
      expect(stdout + said).not.toContain("INVENTED_ENV_SECRET_DO_NOT_LEAK");
      expect(out, said).toContain("nostart_status=0");
      expect(out, said).toContain("env_preserved=yes");
      expect(out, said).toContain("starts_after_nostart=0");
      expect(out, said).toContain("health_after_nostart=0");
      expect(out, said).toContain("enables_after_nostart=0");
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "refuses a backup with newer migration heads than the installed build, and notes when a backup is older",
    () => {
      const { out, stdout, said, status } = onFakeHost(String.raw`
# 1. Newer Kin migration head (99999 > 294)
cp -a "$BACKUP_DIR_PATH" "$HOME/newer-kin"
sqlite3 "$HOME/newer-kin/userdata/statev2.sqlite" "INSERT INTO kin_sql_migrations VALUES (99999, 'Future');"
set +e; (restore_main "$HOME/newer-kin" --replace-existing); echo "newer_kin=$?"; set -e

# 2. Newer T3 migration head (99999 > 80)
cp -a "$BACKUP_DIR_PATH" "$HOME/newer-t3"
sqlite3 "$HOME/newer-t3/userdata/statev2.sqlite" "INSERT INTO effect_sql_migrations VALUES (99999, 'FutureT3');"
set +e; (restore_main "$HOME/newer-t3" --replace-existing); echo "newer_t3=$?"; set -e

echo "calls_after_newer=$([ -f "$HOME/calls" ] && wc -l <"$HOME/calls" || echo 0)"
echo "stage_leftovers=$(ls -1d "$HOME/.t3"/.restore-stage.* 2>/dev/null | wc -l)"

# 3. Older migration head (290 < 294) succeeds and prints a note
cp -a "$BACKUP_DIR_PATH" "$HOME/older-kin"
sqlite3 "$HOME/older-kin/userdata/statev2.sqlite" "UPDATE kin_sql_migrations SET migration_id = 290 WHERE migration_id = 294;"
restore_main "$HOME/older-kin" --replace-existing
echo "older_kin=$?"
`);
      expect(status, said).toBe(0);
      expect(out, said).toContain("newer_kin=1");
      expect(out, said).toContain("newer_t3=1");
      expect(out, said).toContain("calls_after_newer=0");
      expect(out, said).toContain("stage_leftovers=0");
      expect(out, said).toContain("older_kin=0");
      expect(stdout).toMatch(/80\/K290.*80\/K294.*migrate forward/);
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "prints both environment IDs on --replace-existing and refuses a mismatch unless --different-company is passed",
    () => {
      const { out, stdout, said, status } = onFakeHost(String.raw`
printf '%s\n' "$ENV_ID_B" >"$HOME/.t3/userdata/environment-id"
sqlite3 "$HOME/.t3/userdata/statev2.sqlite" "UPDATE kin_records SET title = 'OTHER_COMPANY_LIVE' WHERE record_id = 'rec-1';"

set +e
(restore_main "$BACKUP_DIR_PATH" --replace-existing)
echo "mismatch_refused=$?"
set -e
echo "still_other=$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" "SELECT title FROM kin_records WHERE record_id='rec-1';")"
echo "calls_after_mismatch=$([ -f "$HOME/calls" ] && wc -l <"$HOME/calls" || echo 0)"

restore_main "$BACKUP_DIR_PATH" --replace-existing --different-company
echo "mismatch_allowed=$?"
echo "after_id=$(cat "$HOME/.t3/userdata/environment-id")"
echo "carried_status=$([ -e "$HOME/.t3/userdata/kin-backup-status.json" ] && echo yes || echo no)"
`);
      expect(status, said).toBe(0);
      expect(out, said).toContain("mismatch_refused=1");
      expect(out, said).toContain("still_other=OTHER_COMPANY_LIVE");
      expect(out, said).toContain("calls_after_mismatch=0");
      expect(stdout + said).toContain("11111111-1111-4111-8111-111111111111");
      expect(stdout + said).toContain("22222222-2222-4222-8222-222222222222");
      expect(said).toContain("--different-company");
      expect(out, said).toContain("mismatch_allowed=0");
      expect(out, said).toContain("after_id=11111111-1111-4111-8111-111111111111");
      // Never carry another company's backup status file onto a different-company restore.
      expect(out, said).toContain("carried_status=no");
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "protects the swap window against TERM signals, rolls back if the second rename fails, and refuses overlapping runs with flock",
    () => {
      const { out, stdout, said, status } = onFakeHost(String.raw`
sqlite3 "$HOME/.t3/userdata/statev2.sqlite" "UPDATE kin_records SET title = 'BEFORE_SWAP' WHERE record_id = 'rec-1';"

# 1. TERM arrives right between the two renames: Recovery directory is printed first,
#    HUP/INT/TERM are held across both renames so new data lands intact, no orphaned stage.
set +e
(
  restore_after_old_moved() { kill -TERM "$BASHPID"; }
  restore_main "$BACKUP_DIR_PATH" --replace-existing
)
echo "signal_status=$?"
set -e
echo "live_after_signal=$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" "SELECT title FROM kin_records WHERE record_id='rec-1';")"
echo "stage_after_signal=$(ls -1d "$HOME/.t3"/.restore-stage.* 2>/dev/null | wc -l)"

# 2. Second rename fails after old userdata moved: EXIT trap puts old data back live.
sqlite3 "$HOME/.t3/userdata/statev2.sqlite" "UPDATE kin_records SET title = 'PUT_ME_BACK' WHERE record_id = 'rec-1';"
set +e
(
  mv() {
    if [ "$#" -ge 3 ] && [ "$1" = -T ] && [ "$3" = "$HOME/.t3/userdata" ] && [[ "$2" == *".restore-stage."* ]]; then
      return 1
    fi
    command mv "$@"
  }
  restore_main "$BACKUP_DIR_PATH" --replace-existing
)
echo "failed_swap_status=$?"
set -e
echo "live_after_failed_swap=$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" "SELECT title FROM kin_records WHERE record_id='rec-1';")"

# 3. Overlapping restore while lock is held is refused immediately.
(
  exec 9>>"$HOME/.t3/.kin-state.lock"
  flock -n 9
  set +e
  (restore_main "$BACKUP_DIR_PATH" --replace-existing)
  echo "locked_status=$?"
  set -e
)
`);
      expect(status, said).toBe(0);
      expect(out, said).toContain("signal_status=143");
      expect(stdout).toMatch(/Recovery directory: .+\/before-restore-/);
      expect(out, said).toContain("live_after_signal=INVENTED_ROW_PRIVATE_NOTE");
      expect(out, said).toContain("stage_after_signal=0");
      expect(out, said).toContain("failed_swap_status=1");
      expect(out, said).toContain("live_after_failed_swap=PUT_ME_BACK");
      expect(out, said).toContain("locked_status=1");
      expect(said).toMatch(/already running/i);
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "restarts kin-server when kin-litestream fails to stop, refuses root/invalid --user, and refuses when disk space is short",
    () => {
      const { out, said, status } = onFakeHost(String.raw`
# 1. kin-litestream refuses to stop after kin-server stopped -> kin-server is restarted
LITESTREAM_STATE=active
LITESTREAM_STOP_FAIL=1
set +e
(restore_main "$BACKUP_DIR_PATH" --replace-existing)
echo "ls_fail_status=$?"
set -e
echo "server_restarted=$(grep -c 'start kin-server' "$HOME/calls")"
LITESTREAM_STATE=inactive
LITESTREAM_STOP_FAIL=0

# 2. --user root and uid 0 refused
set +e
(restore_main "$BACKUP_DIR_PATH" --user root)
echo "root_arg=$?"
(FAKE_UID=0 FAKE_UNAME=kin restore_main "$BACKUP_DIR_PATH")
echo "uid_zero=$?"
set -e

# 3. Free space short -> refused before stopping anything
: >"$HOME/calls"
set +e
(
  df() { echo "Filesystem 1-blocks Used Available Capacity Mounted"; echo "/dev/data 0 0 100 0% /home"; }
  SPACE_HEADROOM=$((1024 * 1024 * 1024))
  restore_main "$BACKUP_DIR_PATH" --replace-existing
)
echo "short_space=$?"
set -e
echo "calls_after_space=$(wc -l <"$HOME/calls")"
echo "stage_leftovers=$(ls -1d "$HOME/.t3"/.restore-stage.* 2>/dev/null | wc -l)"
`);
      expect(status, said).toBe(0);
      expect(out, said).toContain("ls_fail_status=1");
      expect(out, said).toContain("server_restarted=1");
      expect(said).toContain("kin-server was restarted");
      expect(said).not.toContain("Nothing was changed");
      expect(out, said).toContain("root_arg=1");
      expect(out, said).toContain("uid_zero=1");
      expect(out, said).toContain("short_space=1");
      expect(out, said).toContain("calls_after_space=0");
      expect(out, said).toContain("stage_leftovers=0");
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "restarts kin-server (and litestream) on previous data when the second move fails after stopping active services",
    () => {
      const { out, said, status } = onFakeHost(String.raw`
sqlite3 "$HOME/.t3/userdata/statev2.sqlite" "UPDATE kin_records SET title = 'STAY_UP_PREVIOUS' WHERE record_id = 'rec-1';"
SERVER_STOPPED=0
LITESTREAM_STATE=active
DISABLED_UNITS="kin-server.service kin-temp-clean.timer kin-backup.timer"
FAIL_SECOND_MV=0
set +e
(
  restore_after_old_moved() { FAIL_SECOND_MV=1; }
  mv() {
    if [ "$FAIL_SECOND_MV" = 1 ] && [ "$#" -ge 3 ] && [ "$1" = -T ] && [ "$3" = "$HOME/.t3/userdata" ]; then
      FAIL_SECOND_MV=0
      return 1
    fi
    command mv "$@"
  }
  restore_main "$BACKUP_DIR_PATH" --replace-existing
)
echo "abort_status=$?"
set -e
echo "live_row=$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" "SELECT title FROM kin_records WHERE record_id='rec-1';")"
echo "server_starts=$(grep -c 'start kin-server' "$HOME/calls")"
echo "litestream_starts=$(grep -c 'start kin-litestream' "$HOME/calls")"
echo "enables=$(grep -c ' enable ' "$HOME/calls" || true)"
`);
      expect(status, said).toBe(0);
      expect(out, said).toContain("abort_status=1");
      expect(out, said).toContain("live_row=STAY_UP_PREVIOUS");
      expect(out, said).toContain("server_starts=1");
      expect(out, said).toContain("litestream_starts=1");
      expect(out, said).toContain("enables=0");
      expect(said).toContain(
        "Nothing was restored. kin-server is running again on the previous data.",
      );
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "does not start kin-server when the second move fails and it was already stopped, and says it is stopped",
    () => {
      const { out, said, status } = onFakeHost(String.raw`
sqlite3 "$HOME/.t3/userdata/statev2.sqlite" "UPDATE kin_records SET title = 'STAY_STOPPED_PREVIOUS' WHERE record_id = 'rec-1';"
SERVER_STOPPED=1
LITESTREAM_STATE=inactive
FAIL_SECOND_MV=0
set +e
(
  restore_after_old_moved() { FAIL_SECOND_MV=1; }
  mv() {
    if [ "$FAIL_SECOND_MV" = 1 ] && [ "$#" -ge 3 ] && [ "$1" = -T ] && [ "$3" = "$HOME/.t3/userdata" ]; then
      FAIL_SECOND_MV=0
      return 1
    fi
    command mv "$@"
  }
  restore_main "$BACKUP_DIR_PATH" --replace-existing
)
echo "abort_status=$?"
set -e
echo "live_row=$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" "SELECT title FROM kin_records WHERE record_id='rec-1';")"
echo "server_starts=$(grep -c 'start kin-server' "$HOME/calls" || true)"
`);
      expect(status, said).toBe(0);
      expect(out, said).toContain("abort_status=1");
      expect(out, said).toContain("live_row=STAY_STOPPED_PREVIOUS");
      expect(out, said).toContain("server_starts=0");
      expect(said).toContain(
        "Nothing was restored. kin-server is stopped; start it with: systemctl --user start kin-server",
      );
    },
  );
});
