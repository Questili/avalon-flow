// oxlint-disable effecttsgo/node-builtin-import -- Sources the real host script in bash against a throwaway home.
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

const SCRIPT = NodePath.resolve(import.meta.dirname, "../ops/avalon/host/wipe-company.sh");

// A throwaway host: id, getent, hostname and systemctl are injectable stubs; every path stays
// inside $FAKE_ROOT (never the developer's real $HOME or ~/.t3).
const HARNESS = String.raw`
set -u
ROOT="$(cd -P "$FAKE_ROOT" && pwd)"
AVALON_HOME_STUB="$ROOT/home/avalon"
SIBLING_DIR="$ROOT/home/sibling-keep"
OFFBOX_DIR="$ROOT/offbox-backup/acme"
RECEIPT_OUT="$ROOT/receipts"
AGENT_IN_STUB="$ROOT/var-lib-avalon-agent-in"
LITESTREAM_ENV_STUB="$ROOT/etc-avalon-litestream/litestream.env"

mkdir -p \
  "$AVALON_HOME_STUB/.t3/userdata/attachments" \
  "$AVALON_HOME_STUB/.t3/userdata/kin/blobs/ab" \
  "$AVALON_HOME_STUB/.t3/userdata/kin/workspaces/recipes" \
  "$AVALON_HOME_STUB/.t3/userdata/secrets" \
  "$AVALON_HOME_STUB/.t3/userdata/logs" \
  "$AVALON_HOME_STUB/.t3/worktrees/kin-documents/job-1" \
  "$AVALON_HOME_STUB/.t3/workflows" \
  "$AVALON_HOME_STUB/.t3/caches/worktree-checkouts" \
  "$AVALON_HOME_STUB/avalon-update-backups" \
  "$AVALON_HOME_STUB/.cache/avalon-tmp/restore-drill.abc" \
  "$AVALON_HOME_STUB/.config/avalon" \
  "$AVALON_HOME_STUB/.claude" \
  "$AVALON_HOME_STUB/.codex" \
  "$AVALON_HOME_STUB/.config/gh" \
  "$SIBLING_DIR" \
  "$OFFBOX_DIR/avalon-2026-12-14" \
  "$RECEIPT_OUT" \
  "$AGENT_IN_STUB/thread-1" \
  "$(dirname "$LITESTREAM_ENV_STUB")"

export HOME="$AVALON_HOME_STUB"

sqlite3 "$AVALON_HOME_STUB/.t3/userdata/statev2.sqlite" "
  CREATE TABLE avalon_orgs (org_id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE avalon_company_profile (org_id TEXT PRIMARY KEY, profile_json TEXT NOT NULL, rev INTEGER, updated_at INTEGER, updated_by_kind TEXT, updated_by_id TEXT);
  CREATE TABLE notes (body TEXT);
  INSERT INTO avalon_orgs VALUES ('${STORED_ID.defaultOrg}', 'Default Org', '2026-01-01T00:00:00Z');
  INSERT INTO avalon_company_profile VALUES ('${STORED_ID.defaultOrg}', '{\"tradeName\":\"Acme Studio\",\"legalName\":\"Acme Holdings Ltd\"}', 1, 1000, 'person', '${STORED_ID.defaultOwner}');
  INSERT INTO notes VALUES ('CONFIDENTIAL-ROW-CONTENT');
"

printf 'fake pdf bytes' >"$AVALON_HOME_STUB/.t3/userdata/attachments/secret-invoice-2026.pdf"
printf 'blob-content' >"$AVALON_HOME_STUB/.t3/userdata/kin/blobs/ab/abcdef0123456789"
printf 'recipe-content' >"$AVALON_HOME_STUB/.t3/userdata/kin/workspaces/recipes/invoice.typ"
printf '{"privateKeyPem":"INVENTED-app-key-999"}' >"$AVALON_HOME_STUB/.t3/userdata/secrets/${STORED_ID.githubAppDash}1.bin"
printf 'log line\n' >"$AVALON_HOME_STUB/.t3/userdata/logs/server.trace.ndjson"
printf 'doc worktree\n' >"$AVALON_HOME_STUB/.t3/worktrees/kin-documents/job-1/doc.txt"
printf 'wf\n' >"$AVALON_HOME_STUB/.t3/workflows/daily.txt"
printf 'cache\n' >"$AVALON_HOME_STUB/.t3/caches/worktree-checkouts/c1"
printf 'ANTHROPIC_API_KEY=INVENTED-service-api-key-111\nAVALON_APNS_KEY=INVENTED-apns-key-222\nAVALON_PUBLIC_URL=https://h01.example.invalid\n' >"$AVALON_HOME_STUB/.t3/service.env"
printf 'update backup bytes' >"$AVALON_HOME_STUB/avalon-update-backups/statev2-20261214T000000Z-aaaaaaaaaaaa.sqlite"
printf 'temp staging bytes' >"$AVALON_HOME_STUB/.cache/avalon-tmp/restore-drill.abc/staging.tmp"
printf 'AVALON_BACKUP_DEST=/mnt/backup/acme\nAVALON_BACKUP_PASSWORD=INVENTED-backup-cred-333\n' >"$AVALON_HOME_STUB/.config/avalon/backup.env"
printf 'AVALON_LITESTREAM_BUCKET=acme-wal\nAVALON_LITESTREAM_ENDPOINT=https://r2.example.invalid\nAVALON_LITESTREAM_PATH=avalon-flow/statev2.sqlite\nAWS_ACCESS_KEY_ID=INVENTED-litestream-id-444\nAWS_SECRET_ACCESS_KEY=INVENTED-litestream-secret-555\n' >"$LITESTREAM_ENV_STUB"
printf '{"oauth":"INVENTED-claude-oauth-666"}\n' >"$AVALON_HOME_STUB/.claude/.credentials.json"
printf '{"token":"INVENTED-codex-token-777"}\n' >"$AVALON_HOME_STUB/.codex/auth.json"
printf 'github.com:\n  oauth_token: INVENTED-gh-token-888\n' >"$AVALON_HOME_STUB/.config/gh/hosts.yml"
printf 'staged thread input\n' >"$AGENT_IN_STUB/thread-1/input.txt"
printf 'must-stay-sibling\n' >"$SIBLING_DIR/keep.txt"
printf 'must-stay-offbox\n' >"$OFFBOX_DIR/avalon-2026-12-14/keep.txt"

STUB_USER=avalon
STUB_UID=1001
STUB_HOST=h01-acme
FAIL_STOP_SERVER=0
FAIL_STOP_LITESTREAM=0
SERVER_STOPPED=0
LITESTREAM_STOPPED=0
CALLS_LOG="$ROOT/calls"
: >"$CALLS_LOG"

id() {
  case "$1" in
    -un) echo "$STUB_USER" ;;
    -u) echo "$STUB_UID" ;;
    *) command id "$@" ;;
  esac
}
getent() {
  if [ "$1" = passwd ] && [ "$2" = avalon ]; then
    echo "avalon:x:1001:1001::$AVALON_HOME_STUB:/bin/bash"
    return 0
  fi
  return 2
}
hostname() { echo "$STUB_HOST"; }
systemctl() {
  echo "systemctl $*" >>"$CALLS_LOG"
  case "$*" in
    *"show -P LoadState"*) echo loaded ;;
    *"show -P ActiveState avalon-server"*) if [ "$SERVER_STOPPED" = 1 ]; then echo inactive; else echo active; fi ;;
    *"show -P MainPID avalon-server"*) if [ "$SERVER_STOPPED" = 1 ]; then echo 0; else echo 4242; fi ;;
    *"show -P ActiveState avalon-litestream"*) if [ "$LITESTREAM_STOPPED" = 1 ]; then echo inactive; else echo active; fi ;;
    *"show -P ActiveState"*) echo inactive ;;
    *"is-active --quiet avalon-litestream"*) [ "$LITESTREAM_STOPPED" = 0 ] ;;
    *"is-enabled --quiet avalon-litestream"*) return 0 ;;
    *"cat avalon-litestream"*) return 0 ;;
    *"stop avalon-server"*)
      if [ "$FAIL_STOP_SERVER" = 1 ]; then return 1; fi
      SERVER_STOPPED=1 ;;
    *"stop avalon-litestream"*)
      if [ "$FAIL_STOP_LITESTREAM" = 1 ]; then return 1; fi
      LITESTREAM_STOPPED=1 ;;
    *"stop "* | *"disable "* | *"reset-failed "*) return 0 ;;
  esac
}

source "$SCRIPT" || exit 98
LITESTREAM_DIR="$(dirname "$LITESTREAM_ENV_STUB")"
LITESTREAM_ENV="$LITESTREAM_ENV_STUB"
AGENT_IN_DIR="$AGENT_IN_STUB"
RECEIPT_DIR="$RECEIPT_OUT"
`;

/** Permission bits don't hold root back, so what a locked file makes the script say is seen only without it. */
const heldBack = process.getuid?.() !== 0;

function onFakeHost(program: string) {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-wipe-"));
  try {
    const result = NodeChildProcess.spawnSync("bash", ["-c", `${HARNESS}\n${program}`, "bash"], {
      encoding: "utf8",
      env: { ...process.env, FAKE_ROOT: root, SCRIPT, LC_ALL: "C" },
    });
    return {
      status: result.status,
      stdout: result.stdout,
      out: result.stdout.trim() === "" ? [] : result.stdout.trim().split("\n"),
      said: result.stderr,
    };
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
}

const FAKE_SECRETS = [
  "INVENTED-service-api-key-111",
  "INVENTED-apns-key-222",
  "INVENTED-backup-cred-333",
  "INVENTED-litestream-id-444",
  "INVENTED-litestream-secret-555",
  "INVENTED-claude-oauth-666",
  "INVENTED-codex-token-777",
  "INVENTED-gh-token-888",
  "INVENTED-app-key-999",
];

const COMPANY_CONTENT = ["CONFIDENTIAL-ROW-CONTENT", "secret-invoice-2026.pdf", "Acme Studio"];

describe("avalon wipe-company.sh", () => {
  it("dry run lists everything with counts, sizes, and checklist while touching nothing", () => {
    const { stdout, said } = onFakeHost(`
(wipe_main --dry-run --company "Acme Studio"); echo "status $?"
echo "calls $(wc -l <"$CALLS_LOG" | tr -d ' ')"
echo "receipts $(ls -A "$RECEIPT_OUT" | wc -l | tr -d ' ')"
test -f "$AVALON_HOME_STUB/.t3/service.env" && echo "service-env kept"
test -f "$AVALON_HOME_STUB/.t3/userdata/statev2.sqlite" && echo "db kept"
test -f "$AVALON_HOME_STUB/.t3/worktrees/kin-documents/job-1/doc.txt" && echo "worktree kept"
test -f "$AVALON_HOME_STUB/avalon-update-backups/statev2-20261214T000000Z-aaaaaaaaaaaa.sqlite" && echo "update-backups kept"
test -f "$AVALON_HOME_STUB/.cache/avalon-tmp/restore-drill.abc/staging.tmp" && echo "tmp kept"
test -f "$AVALON_HOME_STUB/.config/avalon/backup.env" && echo "backup-env kept"
test -f "$AGENT_IN_STUB/thread-1/input.txt" && echo "agent-in kept"
`);
    expect(stdout, said).toContain("status 0");
    expect(stdout).toContain("calls 0");
    expect(stdout).toContain("receipts 0");
    for (const marker of [
      "service-env kept",
      "db kept",
      "worktree kept",
      "update-backups kept",
      "tmp kept",
      "backup-env kept",
      "agent-in kept",
    ]) {
      expect(stdout).toContain(marker);
    }
    expect(stdout).toContain("DRY RUN");
    expect(stdout).toContain("plain deletion");
    expect(stdout).toContain("destroy");
    expect(stdout).toContain("/.t3/service.env");
    expect(stdout).toContain("/.t3/userdata");
    expect(stdout).toContain("/.t3/worktrees");
    expect(stdout).toContain("/avalon-update-backups");
    expect(stdout).toContain("/.cache/avalon-tmp");
    expect(stdout).toContain("/.config/avalon/backup.env");
    expect(stdout).toContain("/mnt/backup/acme");
    expect(stdout).toContain("s3://acme-wal/avalon-flow/statev2.sqlite");
    expect(stdout).toContain(".claude");
    expect(stdout).toContain(".codex");
    expect(stdout).toContain(".config/gh");
    expect(stdout).toMatch(/\d+ file\(s\), \d+ bytes/);
    const combined = `${stdout}\n${said}`;
    for (const secret of FAKE_SECRETS) expect(combined).not.toContain(secret);
    for (const content of COMPANY_CONTENT) expect(combined).not.toContain(content);
  });

  it("refuses wrong company name, missing confirmation flag, and wrong service user", () => {
    for (const [label, cmd, expectedErr] of [
      [
        "wrong company name",
        `wipe_main --company "Wrong Corp" --yes-delete-this-company`,
        "does not match",
      ],
      [
        "missing --yes-delete-this-company",
        `wipe_main --company "Acme Studio"`,
        "--yes-delete-this-company",
      ],
      ["missing --company", `wipe_main --yes-delete-this-company`, "--company"],
      [
        "wrong user",
        `STUB_USER=alice wipe_main --company "Acme Studio" --yes-delete-this-company`,
        "as avalon",
      ],
      [
        "root user",
        `STUB_USER=root STUB_UID=0 wipe_main --company "Acme Studio" --yes-delete-this-company`,
        "root",
      ],
    ] as const) {
      const { stdout, said } = onFakeHost(`
(${cmd}); echo "status $?"
echo "calls $(wc -l <"$CALLS_LOG" | tr -d ' ')"
test -f "$AVALON_HOME_STUB/.t3/userdata/statev2.sqlite" && echo "db intact"
`);
      expect(stdout, `${label}: ${said}`).toContain("status 1");
      expect(stdout, label).toContain("calls 0");
      expect(stdout, label).toContain("db intact");
      expect(said.toLowerCase(), label).toContain(expectedErr.toLowerCase());
      expect(`${stdout}\n${said}`, label).not.toContain("Acme Studio");
    }
  });

  it("refuses unsafe data paths (empty, /, home, outside base, .., symlink) and receipt inside wiped tree", () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["empty", `DATA_DIR=""`],
      ["root", `DATA_DIR="/"`],
      ["home", `DATA_DIR="$AVALON_HOME_STUB"`],
      ["outside-home", `DATA_DIR="$SIBLING_DIR"`],
      ["dotdot", `DATA_DIR="$AVALON_HOME_STUB/.t3/../sibling-keep"`],
      [
        "symlink-data-dir",
        `rm -rf "$AVALON_HOME_STUB/.t3" && ln -s "$SIBLING_DIR" "$AVALON_HOME_STUB/.t3"`,
      ],
      [
        "symlink-config-dir",
        `rm -rf "$AVALON_HOME_STUB/.config/avalon" && ln -s "$AVALON_HOME_STUB" "$AVALON_HOME_STUB/.config/avalon"`,
      ],
      ["unsafe-update-backups-root", `UPDATE_BACKUPS_DIR="/"`],
      ["unsafe-update-backups-home", `UPDATE_BACKUPS_DIR="$AVALON_HOME_STUB"`],
      ["receipt-inside-wiped", `RECEIPT_DIR="$AVALON_HOME_STUB/.t3/userdata"`],
    ];
    for (const [label, setup] of cases) {
      const { stdout, said } = onFakeHost(`
${setup}
(wipe_main --company "Acme Studio" --yes-delete-this-company); echo "status $?"
echo "calls $(wc -l <"$CALLS_LOG" | tr -d ' ')"
cat "$SIBLING_DIR/keep.txt"
`);
      expect(stdout, `${label}: ${said}`).toContain("status 1");
      expect(stdout, label).toContain("calls 0");
      expect(stdout, label).toContain("must-stay-sibling");
    }
  });

  it("requires --no-name-check plus exact hostname when DB is unreadable, and refuses --no-name-check when DB is readable", () => {
    const readableReject = onFakeHost(`
(wipe_main --no-name-check --host h01-acme --yes-delete-this-company); echo "status $?"
test -f "$AVALON_HOME_STUB/.t3/userdata/statev2.sqlite" && echo "db intact"
`);
    expect(readableReject.stdout, readableReject.said).toContain("status 1");
    expect(readableReject.stdout).toContain("db intact");
    expect(readableReject.said).toContain("--company");

    const unreadable = onFakeHost(`
printf 'not-a-sqlite-db' >"$AVALON_HOME_STUB/.t3/userdata/statev2.sqlite"
(wipe_main --company "Acme Studio" --yes-delete-this-company); echo "no-flag $?"
(wipe_main --no-name-check --yes-delete-this-company); echo "no-host $?"
(wipe_main --no-name-check --host wrong-host --yes-delete-this-company); echo "wrong-host $?"
test -f "$AVALON_HOME_STUB/.t3/service.env" && echo "still-intact"
(wipe_main --no-name-check --host h01-acme --yes-delete-this-company >/dev/null); echo "right-host $?"
test ! -e "$AVALON_HOME_STUB/.t3/service.env" && echo "wiped"
`);
    expect(unreadable.stdout, unreadable.said).toContain("no-flag 1");
    expect(unreadable.stdout).toContain("no-host 1");
    expect(unreadable.stdout).toContain("wrong-host 1");
    expect(unreadable.stdout).toContain("still-intact");
    expect(unreadable.stdout).toContain("right-host 0");
    expect(unreadable.stdout).toContain("wiped");
  });

  it("reads company name from legalName or avalon_orgs.name fallback and refuses multi-company DB", () => {
    const legalFallback = onFakeHost(String.raw`
sqlite3 "$AVALON_HOME_STUB/.t3/userdata/statev2.sqlite" "UPDATE avalon_company_profile SET profile_json = '{\"tradeName\":null,\"legalName\":\"Acme Holdings Ltd\"}';"
(wipe_main --dry-run --company "Acme Holdings Ltd"); echo "legal $?"
sqlite3 "$AVALON_HOME_STUB/.t3/userdata/statev2.sqlite" "DROP TABLE avalon_company_profile;"
(wipe_main --dry-run --company "Default Org"); echo "org $?"
sqlite3 "$AVALON_HOME_STUB/.t3/userdata/statev2.sqlite" "INSERT INTO avalon_orgs VALUES ('org-2', 'Second Co', '2026-01-02T00:00:00Z');"
(wipe_main --dry-run --company "Default Org"); echo "multi $?"
`);
    expect(legalFallback.stdout, legalFallback.said).toContain("legal 0");
    expect(legalFallback.stdout).toContain("org 0");
    expect(legalFallback.stdout).toContain("multi 1");
    expect(legalFallback.said).toContain("multiple");
  });

  it("fails closed when a service cannot stop, and wipes cleanly while writing a secret-free receipt", () => {
    for (const fault of ["FAIL_STOP_SERVER", "FAIL_STOP_LITESTREAM"] as const) {
      const blocked = onFakeHost(`
${fault}=1
(wipe_main --company "Acme Studio" --yes-delete-this-company); echo "status $?"
test -f "$AVALON_HOME_STUB/.t3/userdata/statev2.sqlite" && echo "db intact"
test -f "$AVALON_HOME_STUB/.t3/service.env" && echo "env intact"
`);
      expect(blocked.stdout, `${fault}: ${blocked.said}`).toContain("status 1");
      expect(blocked.stdout).toContain("db intact");
      expect(blocked.stdout).toContain("env intact");
    }

    const { stdout, said } = onFakeHost(`
printf 'pipe-file\\n' >"$AVALON_HOME_STUB/.t3/extra|entry"
mkdir -p "$AVALON_HOME_STUB/.t3/worktrees/ro-dir"
printf 'ro\\n' >"$AVALON_HOME_STUB/.t3/worktrees/ro-dir/f.txt"
chmod 555 "$AVALON_HOME_STUB/.t3/worktrees/ro-dir"
(wipe_main --company "Acme Studio" --yes-delete-this-company); echo "status $?"
echo "===CALLS==="
cat "$CALLS_LOG"
echo "===CHECKS==="
echo "t3-remaining $(ls -A "$AVALON_HOME_STUB/.t3" | wc -l | tr -d ' ')"
test ! -e "$AVALON_HOME_STUB/.t3/service.env" && echo "service-env removed"
test ! -e "$AVALON_HOME_STUB/.t3/userdata" && echo "userdata removed"
test ! -e "$AVALON_HOME_STUB/.t3/worktrees" && echo "worktrees removed"
test ! -e "$AVALON_HOME_STUB/.t3/workflows" && echo "workflows removed"
test ! -e "$AVALON_HOME_STUB/.t3/caches" && echo "caches removed"
test ! -e "$AVALON_HOME_STUB/avalon-update-backups" && echo "update-backups removed"
test ! -e "$AVALON_HOME_STUB/.cache/avalon-tmp" && echo "avalon-tmp removed"
test ! -e "$AVALON_HOME_STUB/.config/avalon/backup.env" && echo "backup-env removed"
test -d "$AGENT_IN_STUB" && test -z "$(ls -A "$AGENT_IN_STUB")" && echo "agent-in emptied"
cat "$SIBLING_DIR/keep.txt"
cat "$OFFBOX_DIR/avalon-2026-12-14/keep.txt"
test -f "$AVALON_HOME_STUB/.claude/.credentials.json" && echo "claude kept"
test -f "$AVALON_HOME_STUB/.codex/auth.json" && echo "codex kept"
test -f "$AVALON_HOME_STUB/.config/gh/hosts.yml" && echo "gh kept"
echo "===RECEIPT==="
receipt_file="$(ls -1 "$RECEIPT_OUT"/avalon-wipe-receipt-* | head -n1)"
echo "receipt-mode $(stat -c '%a' "$receipt_file" 2>/dev/null || stat -f '%Lp' "$receipt_file")"
cat "$receipt_file"
`);
    expect(stdout, said).toContain("status 0");
    const [beforeCalls, rest1 = ""] = stdout.split("===CALLS===");
    const [callsPart = "", rest2 = ""] = rest1.split("===CHECKS===");
    const [checksPart = "", receiptPart = ""] = rest2.split("===RECEIPT===");

    // Timers stopped before services; server stopped by unit name.
    const stopLines = callsPart
      .trim()
      .split("\n")
      .filter((line) => line.includes(" stop "));
    expect(stopLines).toEqual([
      "systemctl --user stop avalon-backup.timer",
      "systemctl --user stop avalon-temp-clean.timer",
      "systemctl --user stop avalon-backup.service",
      "systemctl --user stop avalon-temp-clean.service",
      "systemctl --user stop avalon-litestream.service",
      "systemctl --user stop avalon-server.service",
    ]);

    for (const marker of [
      "t3-remaining 0",
      "service-env removed",
      "userdata removed",
      "worktrees removed",
      "workflows removed",
      "caches removed",
      "update-backups removed",
      "avalon-tmp removed",
      "backup-env removed",
      "agent-in emptied",
      "must-stay-sibling",
      "must-stay-offbox",
      "claude kept",
      "codex kept",
      "gh kept",
    ]) {
      expect(checksPart).toContain(marker);
    }

    expect(beforeCalls).toContain("Receipt written to:");
    expect(receiptPart).toContain("receipt-mode 600");
    for (const output of [beforeCalls!, receiptPart]) {
      expect(output).toContain("Host: h01-acme");
      expect(output).toMatch(/Time \(UTC\): \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/);
      expect(output).toContain("plain deletion");
      expect(output).toContain("destroy");
      expect(output).toMatch(/\d+ file\(s\), \d+ bytes/);
      expect(output).toContain("/mnt/backup/acme");
      expect(output).toContain("s3://acme-wal/avalon-flow/statev2.sqlite");
      expect(output).toContain(".claude");
      expect(output).toContain(".codex");
      expect(output).toContain(".config/gh");
      expect(output).toContain("DNS");
      expect(output).toContain("TLS");
      for (const secret of FAKE_SECRETS) expect(output).not.toContain(secret);
      for (const content of COMPANY_CONTENT) expect(output).not.toContain(content);
    }
    for (const secret of FAKE_SECRETS) expect(said).not.toContain(secret);
  });

  it("redacts embedded URL userinfo in backup destination and avoids set -x or pattern kills", () => {
    const { stdout, said } = onFakeHost(`
printf 'AVALON_BACKUP_DEST="s3://backup-user:INVENTED-inline-pass-000@bucket.example/acme"\\n' >"$AVALON_HOME_STUB/.config/avalon/backup.env"
(wipe_main --dry-run --company "Acme Studio"); echo "status $?"
`);
    expect(stdout, said).toContain("status 0");
    expect(stdout).toContain("s3://<redacted>@bucket.example/acme");
    expect(`${stdout}\n${said}`).not.toContain("INVENTED-inline-pass-000");

    const source = NodeFS.readFileSync(SCRIPT, "utf8");
    expect(source).not.toMatch(/(^|[;&|]\s*)set\s+-[a-zA-Z]*x/);
    expect(source).not.toMatch(/\b(pkill|pgrep|killall)\b/);
  });

  it("refuses when any target or direct child of data dir is a symlink (Item 1)", () => {
    const { stdout, said } = onFakeHost(`
mkdir -p "$ROOT/big-disk/userdata"
cp -a "$AVALON_HOME_STUB/.t3/userdata/." "$ROOT/big-disk/userdata/"
rm -rf "$AVALON_HOME_STUB/.t3/userdata"
ln -s "$ROOT/big-disk/userdata" "$AVALON_HOME_STUB/.t3/userdata"
(wipe_main --dry-run --company "Acme Studio"); echo "dry-status $?"
(wipe_main --company "Acme Studio" --yes-delete-this-company); echo "live-status $?"
echo "stop-calls $(grep -c ' stop ' "$CALLS_LOG" || true)"
test -L "$AVALON_HOME_STUB/.t3/userdata" && echo "link-kept"
test -f "$ROOT/big-disk/userdata/statev2.sqlite" && echo "target-kept"
`);
    expect(stdout, said).toContain("dry-status 1");
    expect(stdout).toContain("live-status 1");
    expect(stdout).toContain("stop-calls 0");
    expect(stdout).toContain("link-kept");
    expect(stdout).toContain("target-kept");
    expect(said).toContain("userdata");
    expect(said).toContain("big-disk/userdata");
    expect(said.toLowerCase()).toMatch(/move.*back|by hand/);
  });

  it("refuses when findmnt reports a mount at or under any target (Item 2)", () => {
    const { stdout, said } = onFakeHost(`
mkdir -p "$AVALON_HOME_STUB/.t3/worktrees/bind-src"
findmnt() {
  printf '/\n/home\n%s\n' "$AVALON_HOME_STUB/.t3/worktrees/bind-src"
}
(wipe_main --dry-run --company "Acme Studio"); echo "dry-status $?"
(wipe_main --company "Acme Studio" --yes-delete-this-company); echo "live-status $?"
echo "stop-calls $(grep -c ' stop ' "$CALLS_LOG" || true)"
test -d "$AVALON_HOME_STUB/.t3/worktrees/bind-src" && echo "mount-untouched"
`);
    expect(stdout, said).toContain("dry-status 1");
    expect(stdout).toContain("live-status 1");
    expect(stdout).toContain("stop-calls 0");
    expect(stdout).toContain("mount-untouched");
    expect(said).toContain("bind-src");
    expect(said.toLowerCase()).toContain("mount");
  });

  it("ignores exported target overrides and handles not-found units via the real command entry point (Items 3, 7)", () => {
    const { stdout, said } = onFakeHost(String.raw`
mkdir -p "$ROOT/cli-bin" "$AVALON_HOME_STUB/avalon-clear-all-backup"
printf 'clear-all-copy\n' >"$AVALON_HOME_STUB/avalon-clear-all-backup/statev2.sqlite"
cat >"$ROOT/cli-bin/id" <<'SH'
#!/bin/sh
case "$1" in
  -un) echo avalon ;;
  -u) echo 1001 ;;
  *) /usr/bin/id "$@" ;;
esac
SH
cat >"$ROOT/cli-bin/getent" <<SH
#!/bin/sh
if [ "\$1" = passwd ] && [ "\$2" = avalon ]; then
  echo "avalon:x:1001:1001::$AVALON_HOME_STUB:/bin/bash"
  exit 0
fi
exit 2
SH
cat >"$ROOT/cli-bin/hostname" <<'SH'
#!/bin/sh
echo h01-cli
SH
cat >"$ROOT/cli-bin/findmnt" <<'SH'
#!/bin/sh
printf '/\n/home\n'
SH
cat >"$ROOT/cli-bin/systemctl" <<SH
#!/bin/sh
echo "systemctl \$*" >>"$ROOT/cli-calls"
case "\$*" in
  *"show -P LoadState avalon-litestream.service"* | *"show -P LoadState avalon-temp-clean.timer"*) echo not-found ;;
  *"show -P LoadState"*) echo loaded ;;
  *"show -P ActiveState avalon-server.service"*)
    if [ -f "$ROOT/srv-stopped" ]; then echo inactive; else echo active; fi ;;
  *"show -P MainPID avalon-server.service"*)
    if [ -f "$ROOT/srv-stopped" ]; then echo 0; else echo 777; fi ;;
  *"show -P ActiveState"*) echo inactive ;;
  *"is-active --quiet avalon-litestream.service"* | *"is-enabled --quiet avalon-litestream.service"* | *"cat avalon-litestream.service"*) exit 1 ;;
  *"stop avalon-server.service"*) touch "$ROOT/srv-stopped"; exit 0 ;;
  *"stop "* | *"disable "* | *"reset-failed "*) exit 0 ;;
esac
SH
chmod +x "$ROOT/cli-bin/"*

# Export hostile overrides that must be ignored when invoked as a command.
run_cli() {
  PATH="$ROOT/cli-bin:$PATH" \
  AVALON_USER=alice \
  AGENT_IN_DIR="$AVALON_HOME_STUB/.config" \
  AVALON_UPDATE_BACKUPS="$AVALON_HOME_STUB/.claude" \
  DATA_DIR="$SIBLING_DIR" \
  UPDATE_BACKUPS_DIR="$SIBLING_DIR" \
  AVALON_TMP_DIR="$SIBLING_DIR" \
  BACKUP_ENV="$SIBLING_DIR/keep.txt" \
  CLEAR_ALL_BACKUP_DIR="$SIBLING_DIR" \
  RECEIPT_DIR="$SIBLING_DIR" \
  bash "$SCRIPT" "$@"
}

run_cli --company "Wrong Corp" --yes-delete-this-company; echo "refuse-status $?"
test -f "$AVALON_HOME_STUB/.t3/service.env" && echo "refuse-intact"
run_cli --company "Acme Studio" --yes-delete-this-company; echo "wipe-status $?"
test -f "$SIBLING_DIR/keep.txt" && echo "sibling-safe"
test -f "$AVALON_HOME_STUB/.claude/.credentials.json" && echo "claude-safe"
test -f "$AVALON_HOME_STUB/.config/gh/hosts.yml" && echo "gh-safe"
test ! -e "$AVALON_HOME_STUB/.t3/userdata" && echo "userdata-wiped"
test ! -e "$AVALON_HOME_STUB/avalon-clear-all-backup" && echo "clear-all-wiped"
ls -1 "$AVALON_HOME_STUB"/avalon-wipe-receipt-* >/dev/null 2>&1 && echo "receipt-in-home"
test ! -e "$SIBLING_DIR"/avalon-wipe-receipt-* && echo "no-receipt-in-sibling"
grep -c 'stop avalon-litestream.service' "$ROOT/cli-calls" || true
`);
    expect(stdout, said).toContain("refuse-status 1");
    expect(stdout).toContain("refuse-intact");
    expect(stdout).toContain("wipe-status 0");
    expect(stdout).toContain("sibling-safe");
    expect(stdout).toContain("claude-safe");
    expect(stdout).toContain("gh-safe");
    expect(stdout).toContain("userdata-wiped");
    expect(stdout).toContain("clear-all-wiped");
    expect(stdout).toContain("receipt-in-home");
    expect(stdout).toContain("no-receipt-in-sibling");
    expect(stdout).toContain("Host: h01-cli");
  });

  it("handles custom service.env TMPDIR, custom update-backup note, unreadable Litestream config, avalon-clear-all-backup, honest CLI labels, and remaining host traces (Item 4)", () => {
    const ownedTmp = onFakeHost(`
mkdir -p "$AVALON_HOME_STUB/custom-avalon-tmp" "$AVALON_HOME_STUB/avalon-clear-all-backup"
printf 'custom-tmp-data\n' >"$AVALON_HOME_STUB/custom-avalon-tmp/export.zip"
printf 'clear-all-data\n' >"$AVALON_HOME_STUB/avalon-clear-all-backup/statev2.sqlite"
printf 'TMPDIR=%s\n' "$AVALON_HOME_STUB/custom-avalon-tmp" >>"$AVALON_HOME_STUB/.t3/service.env"
rm -rf "$AVALON_HOME_STUB/avalon-update-backups"
chmod 000 "$LITESTREAM_ENV_STUB"
# The default receipt folder is home; the tmpdir under it must still go.
RECEIPT_DIR="$AVALON_HOME_STUB"
(wipe_main --company "Acme Studio" --yes-delete-this-company); status=$?
chmod 600 "$LITESTREAM_ENV_STUB"
echo "status $status"
test ! -e "$AVALON_HOME_STUB/custom-avalon-tmp" && echo "owned-tmp-wiped"
test ! -e "$AVALON_HOME_STUB/avalon-clear-all-backup" && echo "clear-all-wiped"
`);
    expect(ownedTmp.stdout, ownedTmp.said).toContain("status 0");
    expect(ownedTmp.stdout).toContain("owned-tmp-wiped");
    expect(ownedTmp.stdout).toContain("clear-all-wiped");
    expect(ownedTmp.stdout).toContain("AVALON_UPDATE_BACKUPS");
    if (heldBack)
      expect(ownedTmp.stdout).toContain("check the replica: it holds full database copies");
    expect(ownedTmp.stdout.toLowerCase()).toContain("transcript");
    expect(ownedTmp.stdout).toContain("/tmp");
    expect(ownedTmp.stdout.toLowerCase()).toContain("journal");
    expect(ownedTmp.stdout.toLowerCase()).toContain("nginx");
    expect(ownedTmp.stdout.toLowerCase()).toContain("shell history");
    expect(ownedTmp.stdout).toContain("~/.local/share");
    expect(ownedTmp.stdout).toContain("~/.ssh");

    const externalTmp = onFakeHost(`
mkdir -p "$ROOT/srv-avalon-tmp"
printf 'outside-tmp\n' >"$ROOT/srv-avalon-tmp/file.tmp"
printf 'TMPDIR=%s\n' "$ROOT/srv-avalon-tmp" >>"$AVALON_HOME_STUB/.t3/service.env"
rm -rf "$LITESTREAM_DIR"
(wipe_main --company "Acme Studio" --yes-delete-this-company); echo "status $?"
test -f "$ROOT/srv-avalon-tmp/file.tmp" && echo "outside-tmp-kept"
`);
    expect(externalTmp.stdout, externalTmp.said).toContain("status 0");
    expect(externalTmp.stdout).toContain("outside-tmp-kept");
    expect(externalTmp.stdout).toContain("srv-avalon-tmp");
    expect(externalTmp.stdout).toContain("check the replica: it holds full database copies");
  });

  it("handles partial failure receipt, unreadable dir, post-delete data-dir check, disable failures, agent-in states, and >2 GiB sums (Item 5)", () => {
    // 5a: Partial failure writes INCOMPLETE receipt with exact re-run command.
    const partial = onFakeHost(`
rm() {
  for arg in "$@"; do
    case "$arg" in
      *avalon-update-backups*) return 1 ;;
    esac
  done
  command rm "$@"
}
(wipe_main --company "Acme Studio" --yes-delete-this-company); echo "status $?"
echo "===RECEIPT==="
cat "$RECEIPT_OUT"/avalon-wipe-receipt-*
`);
    expect(partial.stdout, partial.said).toContain("status 1");
    expect(partial.said).toContain("INCOMPLETE");
    expect(partial.said).toContain('--no-name-check --host "h01-acme" --yes-delete-this-company');
    expect(partial.stdout).toContain("INCOMPLETE");
    expect(partial.stdout).toContain('--no-name-check --host "h01-acme" --yes-delete-this-company');
    expect(partial.stdout).toContain("/.t3/userdata");

    // 5b: Unreadable directory under tree refuses plainly (even in --dry-run).
    const unreadable = onFakeHost(`
mkdir -p "$AVALON_HOME_STUB/.t3/worktrees/locked-dir"
printf 'locked\n' >"$AVALON_HOME_STUB/.t3/worktrees/locked-dir/file.txt"
chmod 000 "$AVALON_HOME_STUB/.t3/worktrees/locked-dir"
(wipe_main --dry-run --company "Acme Studio"); status=$?
chmod 700 "$AVALON_HOME_STUB/.t3/worktrees/locked-dir"
echo "status $status"
`);
    expect(unreadable.stdout, unreadable.said).toContain("status 1");
    expect(unreadable.said.toLowerCase()).toMatch(/unreadable|permission/);

    // 5c: File written into data dir after/during delete fails instead of reporting done.
    const leftover = onFakeHost(`
rm() {
  command rm "$@"
  for arg in "$@"; do
    case "$arg" in
      */.t3/caches) printf 'late-write\n' >"$AVALON_HOME_STUB/.t3/late-file.txt" ;;
    esac
  done
}
(wipe_main --company "Acme Studio" --yes-delete-this-company); echo "status $?"
`);
    expect(leftover.stdout, leftover.said).toContain("status 1");
    expect(leftover.said).toContain("late-file.txt");
    expect(leftover.stdout).toContain("INCOMPLETE");

    // 5d & 5e: Disable failure tracked separately; empty/unwritable agent-in reported accurately.
    const honest = onFakeHost(`
orig_systemctl="$(declare -f systemctl)"
eval "\${orig_systemctl/systemctl ()/systemctl_base ()}"
systemctl() {
  if [ "$*" = "--user disable avalon-backup.timer" ]; then return 1; fi
  systemctl_base "$@"
}
rm -rf "$AGENT_IN_STUB/thread-1"
(wipe_main --company "Acme Studio" --yes-delete-this-company); echo "status $?"
`);
    expect(honest.stdout, honest.said).toContain("status 0");
    expect(honest.stdout).toMatch(
      /NOT disabled.*avalon-backup\.timer|disable failed.*avalon-backup\.timer/i,
    );
    expect(honest.stdout).toContain("already empty");

    const unwritableAgentIn = onFakeHost(`
chmod 500 "$AGENT_IN_STUB"
(wipe_main --dry-run --company "Acme Studio"); status=$?
chmod 700 "$AGENT_IN_STUB"
echo "status $status"
`);
    expect(unwritableAgentIn.stdout, unwritableAgentIn.said).toContain("status 0");
    if (heldBack) expect(unwritableAgentIn.stdout.toLowerCase()).toContain("not writable");

    // 5f: >2 GiB sum prints exact integer (no scientific notation) and works in bash arithmetic.
    const bigSum = onFakeHost(String.raw`
mkdir -p "$ROOT/big-bin"
printf '#!/bin/sh\necho 2500000000\n' >"$ROOT/big-bin/stat"
chmod +x "$ROOT/big-bin/stat"
bytes="$(PATH="$ROOT/big-bin:$PATH" path_byte_size "$AVALON_HOME_STUB/.t3/worktrees")"
echo "bytes $bytes"
echo "added $((bytes + 1))"
`);
    expect(bigSum.stdout, bigSum.said).toContain("bytes 2500000000");
    expect(bigSum.stdout).toContain("added 2500000001");
  });

  it("redacts passwords containing @ or / in URLs and scp-style destinations (Item 6)", () => {
    const { stdout, said } = onFakeHost(`
for raw in \
  's3://user:INVENTED-p@ss@bucket.example/acme' \
  's3://user:INVENTED-p/w@bucket.example/acme' \
  'user:INVENTED-scp-pw@backup.example:/srv/acme' \
  'user:INVENTED-scp-p@w/1@backup.example:/srv/acme' \
  '/mnt/backup/acme'; do
  printf '%s\n' "$(sanitize_dest "$raw")"
done
`);
    expect(stdout, said).toBe(
      [
        "s3://<redacted>@bucket.example/acme",
        "s3://<redacted>@bucket.example/acme",
        "<redacted>@backup.example:/srv/acme",
        "<redacted>@backup.example:/srv/acme",
        "/mnt/backup/acme",
        "",
      ].join("\n"),
    );
    expect(`${stdout}\n${said}`).not.toContain("INVENTED");
  });
});
