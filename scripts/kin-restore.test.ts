// oxlint-disable effecttsgo/node-builtin-import -- Tests the real host backup/restore scripts in bash against a throwaway home.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { describe, expect, it } from "vite-plus/test";

const BACKUP_SCRIPT = NodePath.resolve(import.meta.dirname, "../ops/kin/host/backup.sh");
const RESTORE_SCRIPT = NodePath.resolve(import.meta.dirname, "../ops/kin/host/restore.sh");

// Stubs for backup.sh's mount/passwd lookups so it runs against a throwaway $HOME.
const BACKUP_STUBS = {
  getent: `#!/bin/sh\necho "$(id -un):x:0:0::$FAKE_HOME:/bin/sh"\n`,
  findmnt: String.raw`#!/bin/sh
for last; do :; done
case "$*" in
  *TARGET*) case "$last" in "$FAKE_HOME/backup"*) echo /mnt/backup ;; *) echo /home ;; esac ;;
  *SOURCE*) case "$last" in "$FAKE_HOME/backup"*) echo /dev/backup ;; *) echo /dev/data ;; esac ;;
esac
`,
};

// Shared bash setup: creates a small realistic Avalon Flow state (DB row, attachment, Files blob,
// memory blob, secret file, environment-id, service.env), runs the real backup.sh, and prepares
// injectable stubs for systemctl, id, curl, sleep, and health_main.
const HARNESS = String.raw`
set -euo pipefail
mkdir -p "$HOME/.t3/userdata/attachments" "$HOME/.t3/userdata/secrets" "$HOME/backup"
chmod 700 "$HOME/.t3/userdata" "$HOME/.t3/userdata/secrets"

DB="$HOME/.t3/userdata/statev2.sqlite"
printf 'env-restore-test-0001\n' >"$HOME/.t3/userdata/environment-id"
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
SERVER_STOPPED=0
LITESTREAM_STATE=inactive
LITESTREAM_ENABLED=0
HEALTH_EXIT=0
SERVER_ANSWERS=1
id() { if [ "$#" -gt 0 ] && [ "$1" = -un ]; then echo kin; else command id "$@"; fi; }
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
    *"stop kin-litestream"*) LITESTREAM_STATE=inactive ;;
    *"start kin-litestream"*) LITESTREAM_STATE=active ;;
    *"reset-failed"*) : ;;
  esac
}
restore_run_health() {
  echo "health_check" >>"$HOME/calls"
  if [ "$HEALTH_EXIT" -eq 0 ]; then
    echo "OK service: active, no restarts"
  else
    echo "FAIL port: server did not answer"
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
  // The host is Linux: backup.sh and restore.sh use GNU tar, stat, sha256sum and date.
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
      // Stop before start, health check at the end.
      const calls = out.find((line) => line.startsWith("calls=")) ?? "";
      expect(calls).toMatch(/stop kin-server.*start kin-server.*health_check/);
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "refuses over existing data without --replace-existing, and moves existing data aside with it",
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
      expect(said).toMatch(/--replace-existing/);
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "refuses corrupted database, tampered blob, missing environment-id, or symlinks before stopping or replacing anything",
    () => {
      const { out, said, status } = onFakeHost(String.raw`
sqlite3 "$HOME/.t3/userdata/statev2.sqlite" "UPDATE kin_records SET title = 'UNTOUCHED_LIVE' WHERE record_id = 'rec-1';"

# 1. Corrupted SQLite database
cp -a "$BACKUP_DIR_PATH" "$HOME/bad-db"
printf 'not a sqlite database' >"$HOME/bad-db/userdata/statev2.sqlite"
set +e
(restore_main "$HOME/bad-db" --replace-existing)
echo "bad_db=$?"
set -e

# 2. Tampered Files blob (1 byte changed)
cp -a "$BACKUP_DIR_PATH" "$HOME/bad-blob"
printf 'X' >>"$HOME/bad-blob/userdata/kin/blobs/$FILE_SHARD/$FILE_SHA"
set +e
(restore_main "$HOME/bad-blob" --replace-existing)
echo "bad_blob=$?"
set -e

# 3. Missing environment-id
cp -a "$BACKUP_DIR_PATH" "$HOME/bad-envid"
rm -f "$HOME/bad-envid/userdata/environment-id"
set +e
(restore_main "$HOME/bad-envid" --replace-existing)
echo "bad_envid=$?"
set -e

# 4. Symlink planted at service.env
cp -a "$BACKUP_DIR_PATH" "$HOME/bad-symlink"
rm -f "$HOME/bad-symlink/service.env"
ln -s /etc/passwd "$HOME/bad-symlink/service.env"
set +e
(restore_main "$HOME/bad-symlink" --replace-existing)
echo "bad_symlink=$?"
set -e

echo "live_after=$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" "SELECT title FROM kin_records WHERE record_id='rec-1';")"
echo "calls_total=$([ -f "$HOME/calls" ] && wc -l <"$HOME/calls" || echo 0)"
echo "recovery_dirs=$(ls -1d "$HOME/.t3"/before-restore-* 2>/dev/null | wc -l)"
`);
      expect(status, said).toBe(0);
      expect(out, said).toContain("bad_db=1");
      expect(out, said).toContain("bad_blob=1");
      expect(out, said).toContain("bad_envid=1");
      expect(out, said).toContain("bad_symlink=1");
      expect(out, said).toContain("live_after=UNTOUCHED_LIVE");
      expect(out, said).toContain("calls_total=0");
      expect(out, said).toContain("recovery_dirs=0");
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "exits non-zero when health.sh fails, and respects --no-start and --no-service-env",
    () => {
      const { out, said, status } = onFakeHost(String.raw`
rm -rf "$HOME/.t3/userdata" "$HOME/.t3/service.env"
HEALTH_EXIT=1
set +e
(restore_main "$BACKUP_DIR_PATH")
echo "unhealthy_status=$?"
set -e

# --no-service-env keeps existing service.env; --no-start skips starting and health check
printf 'T3CODE_PORT=3773\nHOST_OWN_ENV=kept\n' >"$HOME/.t3/service.env"
chmod 600 "$HOME/.t3/service.env"
: >"$HOME/calls"
restore_main "$BACKUP_DIR_PATH" --replace-existing --no-service-env --no-start
echo "nostart_status=$?"
grep -q 'HOST_OWN_ENV=kept' "$HOME/.t3/service.env" && echo "env_preserved=yes"
echo "starts_after_nostart=$(grep -c 'start kin-server' "$HOME/calls" || true)"
echo "health_after_nostart=$(grep -c 'health_check' "$HOME/calls" || true)"
`);
      expect(status, said).toBe(0);
      expect(out, said).toContain("unhealthy_status=1");
      expect(out, said).toContain("nostart_status=0");
      expect(out, said).toContain("env_preserved=yes");
      expect(out, said).toContain("starts_after_nostart=0");
      expect(out, said).toContain("health_after_nostart=0");
    },
  );
});
