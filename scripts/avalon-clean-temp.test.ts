// oxlint-disable effecttsgo/node-builtin-import -- Runs the real host script in bash against a throwaway folder.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

const SCRIPT = NodePath.resolve(import.meta.dirname, "../ops/avalon/host/clean-temp.sh");

// Both roots live in a fresh `mktemp -d` folder, checked before the script runs; macOS has no
// /proc, so held_paths is stubbed. Times are UTC so the case reads the same in every time zone.
const HARNESS = String.raw`
set -u
# Named physically, as /proc names what processes hold.
FIXTURE="$(cd -P "$(mktemp -d)" && pwd)"
trap 'chmod -R u+w "$FIXTURE"; rm -rf "$FIXTURE"' EXIT
[ -d "$FIXTURE" ] && [ -z "$(ls -A "$FIXTURE")" ] || { echo "fixture is not a fresh folder"; exit 99; }
case "$(cd -P "$FIXTURE" && pwd)" in
  / | "$(cd -P /tmp && pwd)" | "$(cd -P "$TMPDIR" && pwd)" | "$(cd -P "$HOME" && pwd)") echo "fixture is a real folder"; exit 99 ;;
esac
source "$SCRIPT"
# Only folders inside the fixture, Avalon's builds and update backups included.
ROOTS=("$FIXTURE/tmp" "$FIXTURE/avalon-tmp")
BUILDS="$FIXTURE/no-builds"; CURRENT="$FIXTURE/no-current"; UPDATE_BACKUPS="$FIXTURE/no-backups"
REPO="$FIXTURE/no-repo"; DB="$FIXTURE/state/statev2.sqlite"
mkdir -p "$FIXTURE/tmp" "$FIXTURE/avalon-tmp" "$FIXTURE/outside"
NOW=1794441600 # 2026-11-12T00:00:00Z
at() { TZ=UTC touch -h -t "$1" "$2"; } # at <YYYYMMDDhhmm> <path>
DAYS_AGO=202611100000
THREE_HOURS_AGO=202611112100
JUST_NOW=202611112330
T="$FIXTURE/tmp"
mkdir "$T/old-work" "$T/busy-work" "$T/held" "$T/cache" "$T/cache/pkg" "$T/three-hours"
mkdir "$T/three-hours-checkout" "$T/three-hours-checkout/.git"
# A checkout two levels down in an agent's work folder.
mkdir -p "$T/three-hours-nested/work/repo/.git"
head -c 4096 /dev/zero >"$T/old-work/out.bin"
echo x >"$T/busy-work/live.log"
echo x >"$T/held/socket-dir-file"
echo x >"$T/cache/pkg/file"
echo x >"$T/old-file"
echo keep >"$FIXTURE/outside/keep"
ln -s "$FIXTURE/outside" "$T/link-out"
mkdir "$FIXTURE/avalon-tmp/old" "$FIXTURE/avalon-tmp/fresh"
for path in "$T"/* "$T"/*/* "$T/cache/pkg/file" "$FIXTURE/avalon-tmp"/* "$FIXTURE/outside" "$FIXTURE/outside/keep"; do
  at "$DAYS_AGO" "$path"
done
at "$JUST_NOW" "$T/busy-work/live.log"
at "$JUST_NOW" "$FIXTURE/avalon-tmp/fresh"
at "$THREE_HOURS_AGO" "$T/three-hours"
at "$THREE_HOURS_AGO" "$T/three-hours-checkout"
at "$THREE_HOURS_AGO" "$T/three-hours-checkout/.git"
for path in "$T/three-hours-nested/work/repo/.git" "$T/three-hours-nested/work/repo" "$T/three-hours-nested/work" "$T/three-hours-nested"; do
  at "$THREE_HOURS_AGO" "$path"
done
# A package cache's read-only folders.
chmod 555 "$T/cache/pkg"
held_paths() { echo "$T/held/socket-dir-file"; }
# No lock on macOS; the hourly timer and Avalon's server share one on the host.
LOCK="$FIXTURE/clean.lock"
left() { (cd "$FIXTURE" && find tmp avalon-tmp outside -mindepth 1 -maxdepth 1 | sort | tr '\n' ' '); }
`;

function inFixture(program: string) {
  const { stdout, stderr } = NodeChildProcess.spawnSync(
    "bash",
    ["-c", `${HARNESS}\n${program}`, "bash"],
    { encoding: "utf8", env: { ...process.env, SCRIPT, LC_ALL: "C" } },
  );
  return { out: stdout.trim().split("\n"), said: stderr };
}

describe("avalon clean-temp.sh", () => {
  it("removes the user's entries untouched for a day, keeps live, held and outside ones", () => {
    const { out, said } = inFixture(`
percent_left() { echo 50; }
main
echo "left $(left)"
echo "outside $(cat "$FIXTURE/outside/keep")"`);
    expect(out[0], said).toMatch(
      /^Cleared 5 old temporary item\(s\) and gave back \d+(\.\d)? (KB|MB)\.$/,
    );
    expect(out.slice(1)).toEqual([
      "left avalon-tmp/fresh outside/keep tmp/busy-work tmp/held tmp/three-hours tmp/three-hours-checkout tmp/three-hours-nested ",
      "outside keep",
    ]);
  });

  it("counts two hours as old while space is low, except for a git checkout up to two levels down", () => {
    const { out, said } = inFixture(`
percent_left() { echo 19; }
main
echo "left $(left)"`);
    expect(out[0], said).toMatch(
      /^Cleared 6 old temporary item\(s\) and gave back .+\. Space was low, so anything untouched for 2 hours counted as old\.$/,
    );
    expect(out[1]).toBe(
      "left avalon-tmp/fresh outside/keep tmp/busy-work tmp/held tmp/three-hours-checkout tmp/three-hours-nested",
    );
  });

  it("keeps the day rule when a person asks on a healthy disk, and the low-space rule after a turn failed for space", () => {
    const { out, said } = inFixture(`
percent_left() { echo 50; }
main --now
echo "left $(left)"
main --now --space-failed
echo "left $(left)"`);
    expect(out[0], said).toMatch(/^Cleared 5 old temporary item\(s\) and gave back [^.]+\.$/);
    expect(out[1]).toMatch(/^avalon-clean removed=5 freed_kb=\d+ failed=0 builds=0 backups=0$/);
    expect(out[3]).toMatch(/^Cleared 1 old temporary item\(s\) and gave back .+\. Space was low/);
    expect(out[5]).toBe(
      "left avalon-tmp/fresh outside/keep tmp/busy-work tmp/held tmp/three-hours-checkout tmp/three-hours-nested",
    );
  });

  it("looks again right before removing an entry, and keeps one that came into use", () => {
    const { out, said } = inFixture(`
percent_left() { echo 50; }
# The first look sees nothing in use; by the second, a process has opened old-work.
held_paths() {
  echo "$T/held/socket-dir-file"
  if [ -e "$FIXTURE/looked" ]; then echo "$T/old-work/out.bin"; else : >"$FIXTURE/looked"; fi
}
main
echo "left $(left)"`);
    expect(out[0], said).toMatch(/^Cleared 4 old temporary item/);
    expect(out[1]).toContain("tmp/old-work");
  });

  it("takes the lock the hourly timer takes, so two cleans never overlap", () => {
    const { out, said } = inFixture(`
percent_left() { echo 50; }
flock() { echo "flock $*" >&2; echo "waited for the lock"; }
command() { if [ "$*" = "-v flock" ]; then return 0; fi; builtin command "$@"; }
main
echo "lock $(ls "$FIXTURE" | grep -c clean.lock)"`);
    expect(out[0], said).toBe("waited for the lock");
    expect(out.at(-1)).toBe("lock 1");
  });

  it("with --now also gives back Avalon's old versions and old update backups, keeping the running and previous ones", () => {
    const { out, said } = inFixture(`
percent_left() { echo 50; }
K="$FIXTURE/home"
BUILDS="$K/avalon-builds"; CURRENT="$K/avalon-current"; UPDATE_BACKUPS="$K/avalon-update-backups"
build() { mkdir -p "$BUILDS/$1/apps/server/dist"; echo x >"$BUILDS/$1/apps/server/dist/bin.mjs"; at "$2" "$BUILDS/$1"; }
build oldest 202611050000; build older 202611060000; build previous 202611080000; build running 202611070000
# An update writing a new build: not complete yet, so never touched.
mkdir -p "$BUILDS/writing"
ln -s "$BUILDS/running" "$CURRENT"
mkdir -p "$UPDATE_BACKUPS"
for day in 01 02 03 04 05; do echo db >"$UPDATE_BACKUPS/statev2-202611\${day}T000000Z-abc123.sqlite"; done
echo mine >"$UPDATE_BACKUPS/notes.txt"
main --now
echo "builds $(ls "$BUILDS" | tr '\n' ' ')"
echo "backups $(ls "$UPDATE_BACKUPS" | tr '\n' ' ')"`);
    expect(out[0], said).toMatch(
      /^Cleared 5 old temporary item\(s\) and gave back .+\. Removed 2 old version\(s\) of Avalon Flow and 2 old backup\(s\)\.$/,
    );
    expect(out[1]).toMatch(/^avalon-clean removed=5 freed_kb=\d+ failed=0 builds=2 backups=2$/);
    expect(out[2]).toBe("builds previous running writing ");
    expect(out[3]).toBe(
      "backups notes.txt statev2-20261103T000000Z-abc123.sqlite statev2-20261104T000000Z-abc123.sqlite statev2-20261105T000000Z-abc123.sqlite",
    );
  });

  it("keeps only the newest database a rolled-back update left, every hour", () => {
    const { out, said } = inFixture(`
percent_left() { echo 50; }
mkdir "$FIXTURE/state"
for file in statev2.sqlite statev2.sqlite-wal statev2.sqlite.restoring statev2.sqlite.after-move-a notes.failed-c; do echo x >"$FIXTURE/state/$file"; done
for sha in a a-wal b c; do echo x >"$DB.failed-$sha"; done
at 202611010000 "$DB.failed-a"; at 202611010000 "$DB.after-move-a"; at 202611090000 "$DB.failed-a-wal"; at 202611050000 "$DB.failed-b"; at 202611030000 "$DB.failed-c"
# One a person is looking into stays until they close it.
held_paths() { echo "$DB.failed-c"; }
main
ls "$FIXTURE/state"
held_paths() { :; }
main --now
ls "$FIXTURE/state" | grep -c failed-`);
    expect(out[0], said).toMatch(
      / Removed 0 old version\(s\) of Avalon Flow and 1 old backup\(s\)\.$/,
    );
    expect(out.slice(1, 8)).toEqual([
      "notes.failed-c",
      "statev2.sqlite",
      "statev2.sqlite-wal",
      "statev2.sqlite.after-move-a",
      "statev2.sqlite.failed-b",
      "statev2.sqlite.failed-c",
      "statev2.sqlite.restoring",
    ]);
    expect(out[9]).toMatch(/^avalon-clean .* builds=0 backups=1$/);
    expect(out[10]).toBe("2");
  });

  it("leaves the system temp folder alone with --tmpdir-only", () => {
    const { out, said } = inFixture(`
percent_left() { echo 50; }
TMPDIR="$FIXTURE/avalon-tmp" main --tmpdir-only
echo "left $(left)"`);
    // An empty entry is 0 KB on APFS and one 4 KB block on ext4.
    expect(out[0], said).toMatch(/^Cleared 1 old temporary item\(s\) and gave back [04] KB\.$/);
    expect(out[1]).toMatch(/^left avalon-tmp\/fresh outside\/keep tmp\/busy-work tmp\/cache /);
  });

  it("never touches what another user owns", () => {
    const { out, said } = inFixture(`
percent_left() { echo 50; }
id() { if [ "$*" = -u ]; then echo 4242; else command id "$@"; fi; }
main
echo "left $(left | wc -w | tr -d ' ')"`);
    expect(out, said).toEqual(["Nothing old to clear from the temporary folders.", "left 12"]);
  });
});
