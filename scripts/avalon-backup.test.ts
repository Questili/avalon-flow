// oxlint-disable effecttsgo/node-builtin-import -- Runs the real host script in bash against a throwaway home.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { describe, expect, it } from "vite-plus/test";

const SCRIPT = NodePath.resolve(import.meta.dirname, "../ops/avalon/host/backup.sh");

// A fake host: getent and findmnt are stubs on PATH; the backup volume is $HOME/backup on
// $BACKUP_DEVICE, and avalon's data is on /dev/data.
const STUBS = {
  ...(HostProcess.Platform.defaultValue() === "darwin"
    ? {
        flock: `#!/usr/bin/env python3
import fcntl, sys
fcntl.flock(int(sys.argv[-1]), fcntl.LOCK_EX | fcntl.LOCK_NB)
`,
      }
    : {}),
  getent: `#!/bin/sh\necho "$(id -un):x:0:0::$FAKE_HOME:/bin/sh"\n`,
  findmnt: String.raw`#!/bin/sh
for last; do :; done
case "$*" in
  *TARGET*) case "$last" in "$FAKE_HOME/backup"*) echo /mnt/backup ;; *) echo /home ;; esac ;;
  *SOURCE*) case "$last" in "$FAKE_HOME/backup"*) echo "$BACKUP_DEVICE" ;; *) echo /dev/data ;; esac ;;
esac
`,
};

function onFakeHost(program: string) {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-backup-"));
  try {
    NodeFS.mkdirSync(NodePath.join(home, "stubs"));
    for (const [name, body] of Object.entries(STUBS))
      NodeFS.writeFileSync(NodePath.join(home, "stubs", name), body, { mode: 0o755 });
    const { stdout, stderr } = NodeChildProcess.spawnSync("bash", ["-c", program, "bash"], {
      encoding: "utf8",
      env: {
        ...process.env,
        FAKE_HOME: home,
        HOME: home,
        PATH: `${home}/stubs:${process.env.PATH}`,
        SCRIPT,
        LC_ALL: "C",
      },
    });
    return { out: stdout.trim().split("\n"), said: stderr };
  } finally {
    NodeFS.rmSync(home, { recursive: true, force: true });
  }
}

describe("avalon backup.sh", () => {
  it("refuses both destinations while a restore owns the state lock, before touching either", () => {
    const { out, said } = onFakeHost(String.raw`
mkdir -p "$HOME/.t3/userdata" "$HOME/backup" "$HOME/.config/avalon"
touch "$HOME/.t3/userdata/statev2.sqlite"
echo password >"$HOME/.config/avalon/backup-password"
export BACKUP_DEVICE=/dev/backup
printf '#!/bin/sh\ntouch "$HOME/contacted"\n' >"$HOME/stubs/restic"
chmod +x "$HOME/stubs/restic"
exec 7>>"$HOME/.t3/.avalon-state.lock"
flock -n 7 || exit 1
for dest in "$HOME/backup" sftp:away:/repo; do
  bash "$SCRIPT" --dest "$dest" --user "$(id -un)" --i-know-dest-is-encrypted
  echo "status $?"
done
[ ! -e "$HOME/contacted" ] && [ ! -e "$HOME/.t3/userdata/avalon-backup-status.json" ] && echo untouched`);
    expect(out, said).toEqual(["status 1", "status 1", "untouched"]);
    expect(said.match(/cannot lock/g)).toHaveLength(2);
  });

  it("clears expired copies before copying, and keeps the newest good one when the copy fails", () => {
    const { out, said } = onFakeHost(String.raw`
set -u
mkdir -p "$HOME/.t3/userdata"
: > "$HOME/.t3/userdata/statev2.sqlite"
export BACKUP_DEVICE=/dev/backup
for day in 2020-01-01 2020-01-02 2020-01-03; do
  mkdir -p "$HOME/backup/avalon-$day/userdata"
  sqlite3 "$HOME/backup/avalon-$day/userdata/statev2.sqlite" "PRAGMA journal_mode = WAL; CREATE TABLE avalon_sql_migrations (migration_id INTEGER); INSERT INTO avalon_sql_migrations VALUES (1); PRAGMA wal_checkpoint(TRUNCATE);" >/dev/null
  echo 11111111-1111-4111-8111-111111111111 > "$HOME/backup/avalon-$day/userdata/environment-id"
  # macOS keeps an empty log beside a closed database.
  rm -f "$HOME/backup/avalon-$day/userdata"/*-wal "$HOME/backup/avalon-$day/userdata"/*-shm
done
: > "$HOME/backup/avalon-2020-01-03/userdata/statev2.sqlite"
backup() { bash "$SCRIPT" --dest "$HOME/backup" --user "$(id -un)" --i-know-dest-is-encrypted >/dev/null; echo "status $?"; }
backup
ls -A "$HOME/backup" "$HOME/backup/avalon-2020-01-02/userdata"
: > "$HOME/backup/avalon-2020-01-02/userdata/statev2.sqlite"
mkdir "$HOME/backup/avalon-2020-01-01"
backup
ls -A "$HOME/backup"`);
    // It removes only what is older than a good copy, so with no good one it removes none.
    expect(
      out.map((line) => line.replace(/^.*(?=\/backup.*:$)/, "<home>")),
      said,
    ).toEqual([
      "status 1",
      "<home>/backup:",
      "avalon-2020-01-02",
      "avalon-2020-01-03",
      "",
      "<home>/backup/avalon-2020-01-02/userdata:",
      "environment-id",
      "statev2.sqlite",
      "status 1",
      "avalon-2020-01-01",
      "avalon-2020-01-02",
      "avalon-2020-01-03",
    ]);
    expect(said).toContain("backup does not contain an Avalon Flow database.");
  });

  // The host is Linux: backup.sh uses GNU tar and date, which macOS lacks.
  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "records each run's outcome where Avalon reads it, keeping the last good time through a failure and 14 days of backups",
    () => {
      const { out, said } = onFakeHost(String.raw`
set -u
mkdir -p "$HOME/.t3/userdata" "$HOME/backup"
DB="$HOME/.t3/userdata/statev2.sqlite"
sqlite3 "$DB" "CREATE TABLE avalon_sql_migrations (migration_id INTEGER); INSERT INTO avalon_sql_migrations VALUES (1);"
STATUS="$HOME/.t3/userdata/avalon-backup-status.json"
export BACKUP_DEVICE=/dev/backup
mkdir "$HOME/.t3/userdata/outside-media-cache" "$HOME/.t3/userdata/kin"
echo 11111111-1111-4111-8111-111111111111 > "$HOME/.t3/userdata/environment-id"
touch "$HOME/.t3/userdata/outside-media-cache/clip" "$DB.failed-abc" "$DB.failed-abc-wal" "$DB.after-move-abc" "$HOME/.t3/userdata/kin/kept"
backup() { bash "$SCRIPT" --dest "$HOME/backup" --user "$(id -un)" --i-know-dest-is-encrypted >/dev/null; echo "status $?"; }
for days in 3 20; do mkdir "$HOME/backup/avalon-$(date -d "-$days days" +%F)"; done
backup
for days in 3 20; do [ -d "$HOME/backup/avalon-$(date -d "-$days days" +%F)" ] && echo "kept $days"; done
ls -A "$HOME/backup/avalon-$(date +%F)/userdata"
good="$(sed -n 's/.*"lastGoodAt":\([0-9]*\).*/\1/p' "$STATUS")"
sed 's/[0-9]\{13\}/<ms>/g; s/"bytes":[0-9]*/"bytes":<n>/' "$STATUS"
[ -e "$HOME/backup/avalon-$(date +%F)/userdata/avalon-backup-status.json" ] || echo "not in the backup"
echo 'PORT=1234' > "$HOME/.t3/service.env"
cat > "$HOME/stubs/cp" <<'SH'
#!/bin/bash
/bin/cp "$@" || exit 1
exec 7>>"$HOME/.t3/.avalon-state.lock"
if flock -n 7; then echo unlocked >&2; fi
echo 22222222-2222-4222-8222-222222222222 > "$(dirname "$3")/userdata/environment-id"
SH
chmod +x "$HOME/stubs/cp"
backup
rm "$HOME/stubs/cp"
echo 22222222-2222-4222-8222-222222222222 > "$HOME/.t3/userdata/environment-id"
backup
cat "$HOME/backup/avalon-$(date +%F)/userdata/environment-id"
echo 11111111-1111-4111-8111-111111111111 > "$HOME/.t3/userdata/environment-id"
mv "$DB" "$DB.good"
: > "$DB"
backup
sqlite3 -readonly "$HOME/backup/avalon-$(date +%F)/userdata/statev2.sqlite" "SELECT migration_id FROM avalon_sql_migrations;"
mv "$DB.good" "$DB"
BACKUP_DEVICE=/dev/data backup
sed 's/"ranAt":[0-9]*/"ranAt":<ms>/' "$STATUS" | sed "s/$good/<the good run>/; s|$HOME|<home>|g"
rm "$STATUS"
BACKUP_DEVICE=/dev/data backup
sed 's/[0-9]\{13\}/<ms>/g; s|"error":".*"|"error":<said>|' "$STATUS"`);
      expect(out, said).toEqual([
        "status 0",
        "kept 3",
        "environment-id",
        "kin",
        "statev2.sqlite",
        '{"ranAt":<ms>,"ok":true,"lastGoodAt":<ms>,"bytes":<n>,"error":""}',
        "not in the backup",
        "status 1",
        "status 1",
        "11111111-1111-4111-8111-111111111111",
        "status 1",
        "1",
        "status 1",
        '{"ranAt":<ms>,"ok":false,"lastGoodAt":<the good run>,"bytes":null,"error":"<home>/backup is on /dev/data (/mnt/backup), the same disk as avalon\'s data or the root filesystem.\\nMount the backup volume there first."}',
        "status 1",
        '{"ranAt":<ms>,"ok":false,"lastGoodAt":null,"bytes":null,"error":<said>}',
      ]);
      expect(said).toContain("environment-id changed while taking the backup");
      expect(said).not.toContain("unlocked");
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "sends a copy to another server, never drops old ones for a failed or refused one, and leaves nothing readable behind",
    () => {
      const { out, said } = onFakeHost(String.raw`
set -u
mkdir -p "$HOME/.t3/userdata" "$HOME/.config/avalon" "$HOME/.cache/avalon-backup/.avalon-2020-01-01.left"
DB="$HOME/.t3/userdata/statev2.sqlite"
sqlite3 "$DB" "CREATE TABLE avalon_sql_migrations (migration_id INTEGER); INSERT INTO avalon_sql_migrations VALUES (1);"
echo 11111111-1111-4111-8111-111111111111 > "$HOME/.t3/userdata/environment-id"
cat > "$HOME/stubs/restic" <<'SH'
#!/bin/bash
shift 5
for last; do :; done
echo "$*" | sed -E 's/[0-9]{4}-[0-9]{2}-[0-9]{2}/<day>/; s|[0-9]+/14|<n>/14|' >> "$HOME/sent"
case "$1" in
  backup) [ -s "$last/userdata/statev2.sqlite" ] && [ ! -e "$HOME/down" ] ;;
  snapshots) echo '[{"paths":["/stage/.avalon-2020-01-01.a/avalon-2020-01-01"]},{"paths":["/stage/.avalon-2020-01-02.b/avalon-2020-01-02"]}]' ;;
  dump) [ "$last" = /avalon-2020-01-02/userdata/environment-id ] && cat "$HOME/theirs" ;;
esac
SH
chmod +x "$HOME/stubs/restic"
backup() {
  : > "$HOME/sent"
  bash "$SCRIPT" --dest sftp:away:/repo --user "$(id -un)" >/dev/null
  echo "status $?"; cat "$HOME/sent"; ls -A "$HOME/.cache/avalon-backup"
  sed 's/.*\("ok":[a-z]*\).*"error":\(.*\)}/\1 \2/' "$HOME/.t3/userdata/avalon-backup-status.json"
}
backup
echo secret > "$HOME/.config/avalon/backup-password"
backup
touch "$HOME/down"; backup; rm "$HOME/down"
echo 22222222-2222-4222-8222-222222222222 > "$HOME/theirs"; backup; rm "$HOME/theirs"
rm "$HOME/.t3/userdata/environment-id"; backup`);
      expect(
        out.map((line) => line.replace(/"no password at .*"/, "<no password>")),
        said,
      ).toEqual([
        "status 1",
        ".avalon-2020-01-01.left",
        '"ok":false <no password>',
        "status 0",
        "snapshots --tag avalon-nightly --json",
        "dump --tag avalon-nightly latest /avalon-<day>/userdata/environment-id",
        "unlock",
        "backup --tag avalon-nightly avalon-<day>",
        "forget --tag avalon-nightly --tag avalon-refused --group-by tags --keep-daily 14 --prune",
        "check --read-data-subset <n>/14",
        "lock",
        '"ok":true ""',
        "status 1",
        "snapshots --tag avalon-nightly --json",
        "dump --tag avalon-nightly latest /avalon-<day>/userdata/environment-id",
        "unlock",
        "backup --tag avalon-nightly avalon-<day>",
        "lock",
        `"ok":false "couldn't send the copy to sftp:away:/repo."`,
        "status 1",
        "snapshots --tag avalon-nightly --json",
        "dump --tag avalon-nightly latest /avalon-<day>/userdata/environment-id",
        "lock",
        `"ok":false "the newest copy at sftp:away:/repo is another company's (environment-id 22222222-2222-4222-8222-222222222222, this host's is 11111111-1111-4111-8111-111111111111). To bring that company back here, run restore.sh first. Otherwise give this host a folder of its own."`,
        "status 1",
        "snapshots --tag avalon-nightly --json",
        "dump --tag avalon-nightly latest /avalon-<day>/userdata/environment-id",
        "unlock",
        "backup --tag avalon-refused avalon-<day>",
        "lock",
        `"ok":false "today's copy is at sftp:away:/repo, but restore.sh won't take it: its environment-id is missing or damaged."`,
      ]);
    },
  );
});
