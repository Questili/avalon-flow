// oxlint-disable effecttsgo/node-builtin-import -- Tests the real host backup/restore scripts in bash against a throwaway home.
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { describe, expect, it } from "vite-plus/test";

import { fakeHostEnv, HARNESS } from "./avalon-release-check/fakeHost.ts";

function onFakeHost(program: string) {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-restore-"));
  try {
    const result = NodeChildProcess.spawnSync("bash", ["-c", `${HARNESS}\n${program}`, "bash"], {
      encoding: "utf8",
      env: fakeHostEnv(home),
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

describe("avalon restore.sh", () => {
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
echo "row=$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" "SELECT title FROM avalon_records WHERE record_id='rec-1';")"
echo "mode_userdata=$(stat -c '%a' "$HOME/.t3/userdata")"
echo "mode_db=$(stat -c '%a' "$HOME/.t3/userdata/statev2.sqlite")"
echo "mode_envid=$(stat -c '%a' "$HOME/.t3/userdata/environment-id")"
echo "mode_secrets_dir=$(stat -c '%a' "$HOME/.t3/userdata/secrets")"
echo "mode_secret_file=$(stat -c '%a' "$HOME/.t3/userdata/secrets/${STORED_ID.connectionDash}c1.bin")"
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
      expect(calls).toMatch(/stop avalon-server.*start avalon-server.*health_check/);
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "says that nobody sees the lists of a backup from before Spaces until they move",
    () => {
      const { out, said } = onFakeHost(String.raw`
rm -rf "$HOME/.t3/userdata" "$HOME/.t3/service.env"
restore_main "$BACKUP_DIR_PATH" --no-start | grep -c "nobody sees it" || true
mkdir -p "$HOME/avalon-current/apps/server/src/avalon/spaceEngine"
touch "$HOME/avalon-current/apps/server/src/avalon/spaceEngine/engine.ts"
echo "" >"$HOME/calls"
restore_main "$BACKUP_DIR_PATH" --replace-existing | grep -o "nobody sees it.*update.sh .*"
grep -c "start avalon-server" "$HOME/calls" || true
`);
      expect(out[0], said).toBe("0");
      expect(out[1], said).toMatch(/^nobody sees it .*\/update\.sh [0-9a-f]{40} --rehearse$/);
      // The installed build would migrate them past the last one that can move them.
      expect(out[2], said).toBe("0");
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "refuses over existing data without --replace-existing, carries avalon-backup-status.json on same-host restore, and moves existing data aside",
    () => {
      const { out, said, status } = onFakeHost(String.raw`
sqlite3 "$HOME/.t3/userdata/statev2.sqlite" "UPDATE avalon_records SET title = 'LIVE_NEWER_DATA' WHERE record_id = 'rec-1';"
printf 'T3CODE_PORT=3773\nLIVE_MARKER=1\n' >"$HOME/.t3/service.env"

set +e
(restore_main "$BACKUP_DIR_PATH")
refused=$?
set -e
echo "refused=$refused"
echo "calls_after_refusal=$([ -f "$HOME/calls" ] && wc -l <"$HOME/calls" || echo 0)"
echo "still_live=$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" "SELECT title FROM avalon_records WHERE record_id='rec-1';")"

restore_main "$BACKUP_DIR_PATH" --replace-existing
echo "replaced_status=$?"
echo "restored_row=$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" "SELECT title FROM avalon_records WHERE record_id='rec-1';")"
prev_dir="$(ls -1d "$HOME/.t3"/before-restore-*/previous | head -n1)"
echo "prev_row=$(sqlite3 -readonly "$prev_dir/userdata/statev2.sqlite" "SELECT title FROM avalon_records WHERE record_id='rec-1';")"
grep -q 'LIVE_MARKER=1' "$prev_dir/service.env" && echo "prev_env_kept=yes"
echo "prev_dir_mode=$(stat -c '%a' "$(dirname "$prev_dir")")"
[ -f "$HOME/.t3/userdata/avalon-backup-status.json" ] && echo "backup_status_carried=yes"
echo "mark_names_replaced=$([ "$(jq -r .replaced "$HOME/.t3/userdata/avalon-went-back.json")" -ef "$prev_dir/userdata/statev2.sqlite" ] && echo yes)"
# Put back again before the server ever started: what the company last ran on is still the first one.
restore_main "$BACKUP_DIR_PATH" --replace-existing --no-start
echo "mark_keeps_first=$([ "$(jq -r .replaced "$HOME/.t3/userdata/avalon-went-back.json")" -ef "$prev_dir/userdata/statev2.sqlite" ] && echo yes)"
echo "backup_status_mode=$(stat -c '%a' "$HOME/.t3/userdata/avalon-backup-status.json")"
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
      expect(out, said).toContain("mark_names_replaced=yes");
      expect(out, said).toContain("mark_keeps_first=yes");
      expect(out, said).toContain("backup_status_mode=600");
      expect(said).toMatch(/--replace-existing/);
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "refuses corrupted database, tampered blob, missing/invalid environment-id, or any non-regular entry (nested symlink or FIFO) before stopping and leaves no stage",
    () => {
      const { out, said, status } = onFakeHost(String.raw`
sqlite3 "$HOME/.t3/userdata/statev2.sqlite" "UPDATE avalon_records SET title = 'UNTOUCHED_LIVE' WHERE record_id = 'rec-1';"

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

# 8. A copy cut off on its way here: the database came, an attachment didn't
cp -a "$BACKUP_DIR_PATH" "$HOME/bad-cut"
rm "$HOME/bad-cut/userdata/attachments/att-test-1.pdf"
set +e; (restore_main "$HOME/bad-cut" --replace-existing); echo "bad_cut=$?"; set -e

echo "live_after=$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" "SELECT title FROM avalon_records WHERE record_id='rec-1';")"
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
      expect(out, said).toContain("bad_cut=1");
      expect(said).toContain(
        "Files missing or not the size they were: 1, such as userdata/attachments/att-test-1.pdf. Nothing was changed.",
      );
      expect(out, said).toContain("live_after=UNTOUCHED_LIVE");
      expect(out, said).toContain("calls_total=0");
      expect(out, said).toContain("recovery_dirs=0");
      expect(out, said).toContain("stage_leftovers=0");
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "turns avalon-server and its timers back on for the next boot after a restore, and a failed enable does not fail the restore",
    () => {
      const { out, said, status } = onFakeHost(String.raw`
rm -rf "$HOME/.t3/userdata" "$HOME/.t3/service.env"
DISABLED_UNITS="avalon-server.service avalon-temp-clean.timer avalon-backup.timer"
mkdir -p "$HOME/.config/avalon" && touch "$HOME/.config/avalon/backup.env"
: >"$HOME/calls"
restore_main "$BACKUP_DIR_PATH"
echo "with_backup_env=$(grep -o 'enable --now .*' "$HOME/calls" | tr '\n' ',')"
echo "calls=$(tr '\n' '|' <"$HOME/calls")"

rm "$HOME/.config/avalon/backup.env"
: >"$HOME/calls"
restore_main "$BACKUP_DIR_PATH" --replace-existing
echo "without_backup_env=$(grep -o 'enable --now .*' "$HOME/calls" | tr '\n' ',')"

DISABLED_UNITS=""
: >"$HOME/calls"
restore_main "$BACKUP_DIR_PATH" --replace-existing
echo "already_enabled=$(grep -c ' enable ' "$HOME/calls" || true)"

DISABLED_UNITS="avalon-server.service"
ENABLE_FAIL=1
set +e
(restore_main "$BACKUP_DIR_PATH" --replace-existing)
echo "failed_enable_status=$?"
set -e
`);
      expect(status, said).toBe(0);
      expect(out, said).toContain(
        "with_backup_env=enable --now avalon-server.service,enable --now avalon-temp-clean.timer,enable --now avalon-backup.timer,",
      );
      const calls = out.find((line) => line.startsWith("calls=")) ?? "";
      expect(calls).toMatch(
        /start avalon-server.*enable --now avalon-server\.service.*health_check/,
      );
      expect(out, said).toContain(
        "without_backup_env=enable --now avalon-server.service,enable --now avalon-temp-clean.timer,",
      );
      expect(out, said).toContain("already_enabled=0");
      expect(out, said).toContain("failed_enable_status=0");
      expect(said).toContain(
        "restore.sh: could not turn on avalon-server.service; run: systemctl --user enable --now avalon-server.service",
      );
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "exits 3 with a clear restore-succeeded message when health.sh fails, and respects --no-start, --no-service-env, and loader-var warnings",
    () => {
      const { out, stdout, said, status } = onFakeHost(String.raw`
rm -rf "$HOME/.t3/userdata" "$HOME/.t3/service.env"
cp -a "$BACKUP_DIR_PATH" "$HOME/loader-backup"
mkdir -p "$HOME/.config/avalon"
echo '{}' >"$HOME/.config/avalon/fcm-service-account.json"
echo KIN_FCM_SERVICE_ACCOUNT_FILE=/home/kin/.config/kin/fcm-service-account.json >>"$HOME/loader-backup/service.env"
printf 'LD_PRELOAD=/tmp/invented.so\nNODE_OPTIONS=--inspect\nKIN_AGENT_FENCE=on\n' >>"$HOME/loader-backup/service.env"
HEALTH_EXIT=1
set +e
(restore_main "$HOME/loader-backup")
echo "unhealthy_status=$?"
set -e
tail -n1 "$HOME/.t3/service.env"
fcm="$(sed -n 's|^AVALON_FCM_SERVICE_ACCOUNT_FILE=/home/kin/||p' "$HOME/.t3/service.env")"
[ -f "$HOME/$fcm" ] && echo "push_key=$fcm"

# --no-service-env keeps existing service.env; --no-start skips starting and health check
printf 'T3CODE_PORT=3773\nHOST_OWN_ENV=kept\n' >"$HOME/.t3/service.env"
chmod 600 "$HOME/.t3/service.env"
: >"$HOME/calls"
DISABLED_UNITS="avalon-server.service avalon-temp-clean.timer avalon-backup.timer"
restore_main "$BACKUP_DIR_PATH" --replace-existing --no-service-env --no-start
echo "nostart_status=$?"
grep -q 'HOST_OWN_ENV=kept' "$HOME/.t3/service.env" && echo "env_preserved=yes"
echo "starts_after_nostart=$(grep -c 'start avalon-server' "$HOME/calls" || true)"
echo "health_after_nostart=$(grep -c 'health_check' "$HOME/calls" || true)"
echo "enables_after_nostart=$(grep -c ' enable ' "$HOME/calls" || true)"
`);
      expect(status, said).toBe(0);
      expect(out, said).toContain("unhealthy_status=3");
      // A backup from before the rename keeps the agents' sandbox on.
      expect(out, said).toContain("AVALON_AGENT_FENCE=on");
      expect(out, said).toContain("push_key=.config/avalon/fcm-service-account.json");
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
    "refuses a backup with newer migration heads than the installed build, and notes when a backup is older or its account had another home",
    () => {
      const { out, stdout, said, status } = onFakeHost(String.raw`
# 1. Newer Avalon migration head (99999 > 294)
cp -a "$BACKUP_DIR_PATH" "$HOME/newer-avalon"
sqlite3 "$HOME/newer-avalon/userdata/statev2.sqlite" "INSERT INTO avalon_sql_migrations VALUES (99999, 'Future');"
set +e; (restore_main "$HOME/newer-avalon" --replace-existing); echo "newer_avalon=$?"; set -e

# 2. Newer T3 migration head (99999 > 80)
cp -a "$BACKUP_DIR_PATH" "$HOME/newer-t3"
sqlite3 "$HOME/newer-t3/userdata/statev2.sqlite" "INSERT INTO effect_sql_migrations VALUES (99999, 'FutureT3');"
set +e; (restore_main "$HOME/newer-t3" --replace-existing); echo "newer_t3=$?"; set -e

echo "calls_after_newer=$([ -f "$HOME/calls" ] && wc -l <"$HOME/calls" || echo 0)"
echo "stage_leftovers=$(ls -1d "$HOME/.t3"/.restore-stage.* 2>/dev/null | wc -l)"

# 3. Older migration head (290 < 294) succeeds and prints a note, as does an account that had another home
cp -a "$BACKUP_DIR_PATH" "$HOME/older-avalon"
rm "$HOME/older-avalon/files.txt" # As in a copy an older backup.sh made.
sqlite3 "$HOME/older-avalon/userdata/statev2.sqlite" "UPDATE avalon_sql_migrations SET migration_id = 290 WHERE migration_id = 294;
  CREATE TABLE projection_projects (workspace_root TEXT); INSERT INTO projection_projects VALUES ('/home/kin/.t3/userdata/kin/org-1/lead');"
restore_main "$HOME/older-avalon" --replace-existing
echo "older_avalon=$?"
`);
      expect(status, said).toBe(0);
      expect(out, said).toContain("newer_avalon=1");
      expect(out, said).toContain("newer_t3=1");
      expect(out, said).toContain("calls_after_newer=0");
      expect(out, said).toContain("stage_leftovers=0");
      expect(out, said).toContain("older_avalon=0");
      expect(stdout).toMatch(/80\/K290.*80\/K294.*migrate forward/);
      expect(stdout).toContain("this copy has no list of its files");
      expect(stdout).toMatch(/lived in \/home\/kin, .* As root: ln -sT \S+ \/home\/kin\n/);
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "prints both environment IDs on --replace-existing and refuses a mismatch unless --different-company is passed",
    () => {
      const { out, stdout, said, status } = onFakeHost(String.raw`
printf '%s\n' "$ENV_ID_B" >"$HOME/.t3/userdata/environment-id"
sqlite3 "$HOME/.t3/userdata/statev2.sqlite" "UPDATE avalon_records SET title = 'OTHER_COMPANY_LIVE' WHERE record_id = 'rec-1';"

set +e
(restore_main "$BACKUP_DIR_PATH" --replace-existing)
echo "mismatch_refused=$?"
set -e
echo "still_other=$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" "SELECT title FROM avalon_records WHERE record_id='rec-1';")"
echo "calls_after_mismatch=$([ -f "$HOME/calls" ] && wc -l <"$HOME/calls" || echo 0)"

restore_main "$BACKUP_DIR_PATH" --replace-existing --different-company
echo "mismatch_allowed=$?"
echo "after_id=$(cat "$HOME/.t3/userdata/environment-id")"
echo "carried_status=$([ -e "$HOME/.t3/userdata/avalon-backup-status.json" ] && echo yes || echo no)"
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
sqlite3 "$HOME/.t3/userdata/statev2.sqlite" "UPDATE avalon_records SET title = 'BEFORE_SWAP' WHERE record_id = 'rec-1';"

# A swapped source must not bypass the company check made before copying.
set +e
(
  cp() { command cp "$@"; echo "$ENV_ID_B" >"$3/environment-id"; }
  restore_main "$BACKUP_DIR_PATH" --replace-existing
)
echo "changed_id_status=$?"
set -e

# 0. TERM while it copies, beside what a killed run left: nothing changes, it says so, and no copy stays.
mkdir -p "$HOME/.t3/.restore-stage.killed/stage/userdata/secrets"
set +e
(
  cp() { command cp "$@"; kill -TERM "$BASHPID"; }
  restore_main "$BACKUP_DIR_PATH" --replace-existing
)
echo "early_status=$?"
set -e
echo "live_after_early=$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" "SELECT title FROM avalon_records WHERE record_id='rec-1';")"
echo "stage_after_early=$(ls -1d "$HOME/.t3"/.restore-stage.* 2>/dev/null | wc -l)"

# 1. TERM arrives right between the two renames: Recovery directory is printed first,
#    HUP/INT/TERM are held across both renames so new data lands intact, no orphaned stage.
set +e
(
  restore_after_old_moved() { kill -TERM "$BASHPID"; }
  restore_main "$BACKUP_DIR_PATH" --replace-existing
)
echo "signal_status=$?"
set -e
echo "live_after_signal=$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" "SELECT title FROM avalon_records WHERE record_id='rec-1';")"
echo "stage_after_signal=$(ls -1d "$HOME/.t3"/.restore-stage.* 2>/dev/null | wc -l)"

# 2. Second rename fails after old userdata moved: EXIT trap puts old data back live.
sqlite3 "$HOME/.t3/userdata/statev2.sqlite" "UPDATE avalon_records SET title = 'PUT_ME_BACK' WHERE record_id = 'rec-1';"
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
echo "live_after_failed_swap=$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" "SELECT title FROM avalon_records WHERE record_id='rec-1';")"

# 3. Overlapping restore while lock is held is refused immediately.
(
  exec 9>>"$HOME/.t3/.avalon-state.lock"
  flock -n 9
  set +e
  (restore_main "$BACKUP_DIR_PATH" --replace-existing)
  echo "locked_status=$?"
  set -e
)
`);
      expect(status, said).toBe(0);
      expect(out, said).toContain("changed_id_status=1");
      expect(said).toContain("environment-id changed while staging");
      expect(out, said).toContain("early_status=1");
      expect(said).toContain("stopped before any data was changed. Run the same command again.");
      expect(out, said).toContain("live_after_early=BEFORE_SWAP");
      expect(out, said).toContain("stage_after_early=0");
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
    "restarts avalon-server when avalon-litestream fails to stop, refuses root/invalid --user, and refuses when disk space is short",
    () => {
      const { out, said, status } = onFakeHost(String.raw`
# 1. avalon-litestream refuses to stop after avalon-server stopped -> avalon-server is restarted
LITESTREAM_STATE=active
LITESTREAM_STOP_FAIL=1
set +e
(restore_main "$BACKUP_DIR_PATH" --replace-existing)
echo "ls_fail_status=$?"
set -e
echo "server_restarted=$(grep -c 'start avalon-server' "$HOME/calls")"
LITESTREAM_STATE=inactive
LITESTREAM_STOP_FAIL=0

# 2. --user root and uid 0 refused
set +e
(restore_main "$BACKUP_DIR_PATH" --user root)
echo "root_arg=$?"
(FAKE_UID=0 FAKE_UNAME=avalon restore_main "$BACKUP_DIR_PATH")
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
      expect(said).toContain("avalon-server was restarted");
      expect(said).not.toContain("Nothing was changed");
      expect(out, said).toContain("root_arg=1");
      expect(out, said).toContain("uid_zero=1");
      expect(out, said).toContain("short_space=1");
      expect(out, said).toContain("calls_after_space=0");
      expect(out, said).toContain("stage_leftovers=0");
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "restarts avalon-server (and litestream) on previous data when the second move fails after stopping active services",
    () => {
      const { out, said, status } = onFakeHost(String.raw`
sqlite3 "$HOME/.t3/userdata/statev2.sqlite" "UPDATE avalon_records SET title = 'STAY_UP_PREVIOUS' WHERE record_id = 'rec-1';"
SERVER_STOPPED=0
LITESTREAM_STATE=active
DISABLED_UNITS="avalon-server.service avalon-temp-clean.timer avalon-backup.timer"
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
echo "live_row=$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" "SELECT title FROM avalon_records WHERE record_id='rec-1';")"
echo "server_starts=$(grep -c 'start avalon-server' "$HOME/calls")"
echo "litestream_starts=$(grep -c 'start avalon-litestream' "$HOME/calls")"
echo "enables=$(grep -c ' enable ' "$HOME/calls" || true)"
`);
      expect(status, said).toBe(0);
      expect(out, said).toContain("abort_status=1");
      expect(out, said).toContain("live_row=STAY_UP_PREVIOUS");
      expect(out, said).toContain("server_starts=1");
      expect(out, said).toContain("litestream_starts=1");
      expect(out, said).toContain("enables=0");
      expect(said).toContain(
        "Nothing was restored. avalon-server is running again on the previous data.",
      );
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "does not start avalon-server when the second move fails and it was already stopped, and says it is stopped",
    () => {
      const { out, said, status } = onFakeHost(String.raw`
sqlite3 "$HOME/.t3/userdata/statev2.sqlite" "UPDATE avalon_records SET title = 'STAY_STOPPED_PREVIOUS' WHERE record_id = 'rec-1';"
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
echo "live_row=$(sqlite3 -readonly "$HOME/.t3/userdata/statev2.sqlite" "SELECT title FROM avalon_records WHERE record_id='rec-1';")"
echo "server_starts=$(grep -c 'start avalon-server' "$HOME/calls" || true)"
`);
      expect(status, said).toBe(0);
      expect(out, said).toContain("abort_status=1");
      expect(out, said).toContain("live_row=STAY_STOPPED_PREVIOUS");
      expect(out, said).toContain("server_starts=0");
      expect(said).toContain(
        "Nothing was restored. avalon-server is stopped; start it with: systemctl --user start avalon-server",
      );
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "backup.sh keeps a copy this script accepts when a newer one can't be restored, and never calls a run good that didn't finish",
    () => {
      const { out, said, status } = onFakeHost(String.raw`
BACKUP="$HOME/backup"
STATUS="$HOME/.t3/userdata/avalon-backup-status.json"
WHOLE="$HOME/whole"
mv "$BACKUP_DIR_PATH" "$WHOLE"
backup() { local code=0; bash "$BACKUP_SCRIPT" --dest "$BACKUP" --user "$(command id -un)" --i-know-dest-is-encrypted >/dev/null 2>"$HOME/said" || code=$?; echo "$1: status $code, $(ls -A "$BACKUP" | sed "s/$(date +%F)/<today>/" | tr '\n' ' ')"; }
restores() { (restore_main "$1" --replace-existing) >/dev/null && echo "$2 restores"; }

cp -a "$WHOLE" "$BACKUP/avalon-2020-01-01"
cp -a "$WHOLE" "$BACKUP/avalon-2020-01-02"
rm "$BACKUP/avalon-2020-01-02/userdata/kin/blobs/$MEM_SHARD/$MEM_SHA"
# From before the rename: its tables are still kin_*, and a file in it is damaged.
cp -a "$WHOLE" "$BACKUP/avalon-2020-01-03"
echo damaged >"$BACKUP/avalon-2020-01-03/userdata/kin/blobs/$FILE_SHARD/$FILE_SHA"
sqlite3 "$BACKUP/avalon-2020-01-03/userdata/statev2.sqlite" "
  ALTER TABLE avalon_sql_migrations RENAME TO kin_sql_migrations;
  ALTER TABLE avalon_blob_refs RENAME TO kin_blob_refs;"
rm "$HOME/.t3/userdata/kin/blobs/$FILE_SHARD/$FILE_SHA"
backup "newer copies lack files"
restores "$BACKUP/avalon-2020-01-01" "the kept copy"

rm -r "$BACKUP"/avalon-2020-01-0[23]
cp -a "$WHOLE" "$BACKUP/avalon-2020-01-02"
chmod u-w "$BACKUP/avalon-2020-01-01/userdata/kin"
rm "$HOME/.t3/userdata/kin/blobs/$FILE_SHARD/$FILE_SHA"
backup "newer copy is whole"
restores "$BACKUP/avalon-2020-01-02" "the kept copy"

rm "$BACKUP/avalon-2020-01-02/userdata/kin/blobs/$FILE_SHARD/$FILE_SHA"
cp -a "$BACKUP/avalon-2020-01-02" "$BACKUP/avalon-2020-01-01"
rm "$HOME/.t3/userdata/kin/blobs/$FILE_SHARD/$FILE_SHA"
backup "no copy is whole"
rm -r "$BACKUP"/avalon-*
cp -p "$WHOLE/userdata/kin/blobs/$FILE_SHARD/$FILE_SHA" "$HOME/.t3/userdata/kin/blobs/$FILE_SHARD/$FILE_SHA"

backup "first run today"
good="$(sed -n 's/.*"lastGoodAt":\([0-9]*\).*/\1/p' "$STATUS")"
mkdir "$HOME/nomv"
printf '#!/bin/sh\ncase "$2" in */.avalon-*) exit 1 ;; esac\nexec /bin/mv "$@"\n' >"$HOME/nomv/mv"
chmod +x "$HOME/nomv/mv"
(PATH="$HOME/nomv:$PATH" backup "second run can't publish")
grep -q "\"ok\":false,\"lastGoodAt\":$good," "$STATUS" && echo "last good time kept"
restores "$BACKUP_DIR_PATH" "today's earlier copy"
mkdir "$HOME/killed"
printf '#!/bin/sh\nkill -TERM $PPID\n' >"$HOME/killed/chmod"
chmod +x "$HOME/killed/chmod"
(PATH="$HOME/killed:$PATH" backup "third run is stopped")
grep -q "\"ok\":false,\"lastGoodAt\":$good,.*stopped before it finished" "$STATUS" && echo "not called good"

# The server links extra AI accounts' folders inside userdata.
mkdir -p "$HOME/.t3/userdata/providers/codex/two/shadow"
ln -s "$HOME/.codex/sessions" "$HOME/.t3/userdata/providers/codex/two/shadow/sessions"
# And an agent's own folder can hold them.
mkdir -p "$HOME/.t3/userdata/kin/org-1/memory-read-lead1/v/lib"
ln -s lib "$HOME/.t3/userdata/kin/org-1/memory-read-lead1/v/lib64"
backup "fourth run"
restores "$BACKUP_DIR_PATH" "today's new copy"

cp -a "$WHOLE" "$BACKUP/avalon-2020-01-01"
rm "$HOME/.t3/userdata/kin/blobs/$FILE_SHARD/$FILE_SHA"
cp -a "$WHOLE" "$BACKUP/avalon-2020-01-02"
rm "$BACKUP/avalon-2020-01-02/userdata/kin/blobs/$FILE_SHARD/$FILE_SHA"
rm -r "$BACKUP_DIR_PATH"
mkdir "$HOME/nosort"
printf '#!/bin/sh\ncase "$*" in *-u*) exit 2 ;; esac\nexec /usr/bin/sort "$@"\n' >"$HOME/nosort/sort"
chmod +x "$HOME/nosort/sort"
(PATH="$HOME/nosort:$PATH" backup "files can't be listed")
rm -r "$BACKUP"/avalon-*
cp -p "$WHOLE/userdata/kin/blobs/$FILE_SHARD/$FILE_SHA" "$HOME/.t3/userdata/kin/blobs/$FILE_SHARD/$FILE_SHA"

cp -a "$WHOLE" "$BACKUP/avalon-2020-01-01"
sqlite3 "$DB" "CREATE TABLE child (up TEXT REFERENCES avalon_records(record_id)); INSERT INTO child VALUES ('gone');"
backup "restore would refuse today's"
grep -o "restore.sh won't take it: [^.]*" "$HOME/said"
# A run that crashed while swapping left today's good copy under its other name.
rm -r "$BACKUP_DIR_PATH"
cp -a "$WHOLE" "$BACKUP_DIR_PATH.previous"
backup "and once more"
restores "$BACKUP_DIR_PATH" "today's copy from before the crash"

mv "$HOME/.t3/userdata/settings.json" "$HOME/settings.json" 2>/dev/null || echo '{}' >"$HOME/settings.json"
ln -s "$HOME/settings.json" "$HOME/.t3/userdata/settings.json"
backup "settings live elsewhere"
grep -o "restore.sh won't take the new copy: [^ ]* [^ ]* [^ ]* [^ ]* [^ ]*json" "$HOME/said"
`);
      expect(status, said).toBe(0);
      expect(out, said).toEqual([
        "newer copies lack files: status 1, avalon-2020-01-01 avalon-2020-01-02 avalon-2020-01-03 ",
        "the kept copy restores",
        "newer copy is whole: status 1, avalon-2020-01-02 ",
        "the kept copy restores",
        "no copy is whole: status 1, avalon-2020-01-01 avalon-2020-01-02 ",
        "first run today: status 0, avalon-<today> ",
        "second run can't publish: status 1, avalon-<today> ",
        "last good time kept",
        "today's earlier copy restores",
        "third run is stopped: status 143, avalon-<today> ",
        "not called good",
        "fourth run: status 0, avalon-<today> ",
        "today's new copy restores",
        "files can't be listed: status 1, avalon-2020-01-01 avalon-2020-01-02 ",
        "restore would refuse today's: status 1, avalon-2020-01-01 avalon-<today> ",
        "restore.sh won't take it: its database has rows that point at rows that aren't there",
        "and once more: status 1, avalon-<today> ",
        "today's copy from before the crash restores",
        "settings live elsewhere: status 1, avalon-<today> ",
        "restore.sh won't take the new copy: it holds a link: ./settings.json",
      ]);
    },
  );
});
