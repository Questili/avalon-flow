#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-date -- a plain CLI that runs Kin's existing checks in order.
// One release check: runs Kin's checks cheapest first, writes every failure as a stable fingerprint
// and compares them with a previous run or release, so only NEW findings matter.
//
//   node scripts/kin-release-check.ts [--quick|--full] [--against <commit|findings.json>] [--out <dir>]
//        [--base <ref>] [--only <stage,...>] [--keep-going] [--fuzz-time 2m] [--keep-traces]
//        [--lifecycle-workers N] [--here]
//   With KIN_RELEASE_REMOTE set to an ssh host, the check runs there through
//   KIN_RELEASE_REMOTE_COMMAND (scripts/kin-release-remote.sh) and falls back to this machine when
//   that one is unreachable, busy or can't fetch the commit. --here always runs it here.
//   node scripts/kin-release-check.ts --mark-released <commit> [--from <findings.json>]
//   node scripts/kin-release-check.ts --add-release <commit> [--date YYYY-MM-DD]
//
// Outputs (findings.json, summary.md, report.html, logs) go to --out, by default
// $KIN_RELEASE_CHECK_DIR/<commit>/<mode> (KIN_RELEASE_CHECK_DIR defaults to ~/.cache/kin-release-check).
// `migrate` starts this build on each of the last three releases' fixtures: the committed
// ops/kin/release-fixtures/<commit>.tar.gz that --add-release seeds at that commit, else the
// <dir>/<commit>/fixture a --full run on it kept. The release record is ops/kin/releases.json.
// See docs/operations/kin-release.md.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeUtil from "node:util";
import * as HostProcess from "@t3tools/shared/HostProcess";

import {
  summarizeRoleTrace,
  tracePathOf,
  type RoleTraceSummary,
} from "../verification/kin/ui/summarize.ts";
import { fakeHostEnv, HARNESS } from "./kin-release-check/fakeHost.ts";
import {
  completedStagesOf,
  html,
  markdown,
  runLabel,
  verdict,
} from "./kin-release-check/report.ts";

export { completedStagesOf };

const ROOT = NodePath.resolve(import.meta.dirname, "..");
const RECORD = NodePath.join(ROOT, "ops", "kin", "releases.json");
const FIXTURES = NodePath.join(ROOT, "ops", "kin", "release-fixtures");
const MIGRATE_FROM = 3;
// A committed fixture names its home and checkout by these, never by the machine's paths.
const HOME_MARK = "/kin-release-fixture/home";
const CHECKOUT_MARK = "/kin-release-fixture/checkout";
/** Tables a migration deliberately empties or drops, with the migration that does it. */
const TRIMMED_BY_MIGRATION: Readonly<Record<string, string>> = {};
const LIFECYCLE = NodePath.join(ROOT, ".agents", "skills", "verify-kin", "scripts");
const MODELS = ["send", "reply", "checkin"] as const;
const PROPERTY_TESTS = [
  "src/kin/pulse/checkIn.property.test.ts",
  "src/kin/work/nameMatch.property.test.ts",
  "src/kin/work/recordRows.property.test.ts",
  "src/kin/work/teamView.property.test.ts",
];
const FUZZ_ROLES = ["owner", "coowner", "lead", "member"];
const MIGRATE_SCRIPTS = ["relay-owner-to-member", "send-card-once"];
const STAGES = [
  "static",
  "models",
  "properties",
  "restore",
  "lifecycle",
  "connector-journeys",
  "migrate",
  "ui-fuzz",
  "lookbook",
] as const;
type Stage = (typeof STAGES)[number];
const FULL_ONLY: ReadonlyArray<Stage> = ["migrate", "ui-fuzz", "lookbook"];
const LOOKBOOK = NodePath.join(ROOT, "scripts", "kin-lookbook.ts");
// The fuzz is random: its findings gate the exit only when they are NEW.
const NONDETERMINISTIC: ReadonlyArray<Stage> = ["ui-fuzz"];

export interface Finding {
  readonly fingerprint: string;
  readonly stage: Stage;
  readonly check: string;
  readonly step: string;
  readonly role: string;
  readonly message: string;
}
/** A finding as the release record keeps it: the message is left out. */
export type Recorded = Omit<Finding, "message"> & { readonly message?: string };
export interface StageResult {
  readonly stage: Stage;
  status: "pass" | "fail" | "skipped" | "not run";
  seconds: number;
  note: string;
  /** It ran to the end and its result was read: only such a stage can call a finding FIXED. */
  complete: boolean;
}
export interface Findings {
  readonly commit: string;
  readonly mode: "quick" | "full";
  readonly base: string;
  readonly startedAt: string;
  finishedAt: string;
  readonly stages: Array<StageResult>;
  readonly findings: Array<Finding>;
  blockedProviderCalls: number;
  modelTurns: number;
  /** The mode's stages this run did not check to the end, and why. Any makes the run partial. */
  notChecked: Array<{ readonly stage: Stage; readonly why: string }>;
  partial: boolean;
}
/** A release --add-release recorded without a check run has no mode or findings. */
export interface Release {
  readonly commit: string;
  readonly date: string;
  readonly mode?: "quick" | "full";
  readonly partial?: boolean;
  readonly notChecked?: ReadonlyArray<{ readonly stage: Stage; readonly why: string }>;
  readonly findings?: ReadonlyArray<Omit<Finding, "message">>;
}

/** The stages a mode runs. */
export const stagesOf = (mode: Findings["mode"]) =>
  STAGES.filter((stage) => mode === "full" || !FULL_ONLY.includes(stage));

/** The stages `--only` picks from the mode's; a name that is no stage, or picking none, is an error. */
export const selectedStages = (only: string | undefined, mode: Findings["mode"]) => {
  if (only === undefined) return stagesOf(mode);
  const names = only.split(",");
  const unknown = names.filter((name) => !(STAGES as ReadonlyArray<string>).includes(name));
  if (unknown.length > 0)
    throw new Error(
      `--only: no stage named ${unknown.map((name) => JSON.stringify(name)).join(", ")}; the stages are ${STAGES.join(", ")}`,
    );
  const selected = stagesOf(mode).filter((stage) => names.includes(stage));
  if (selected.length === 0)
    throw new Error(
      `--only ${only}: a ${mode} check runs none of these, so nothing would be checked (${FULL_ONLY.join(", ")} need --full)`,
    );
  return selected;
};

/** The mode's stages that didn't run to the end, and why: a run with any is partial, not a verdict. */
export const notCheckedOf = (mode: Findings["mode"], stages: ReadonlyArray<StageResult>) => {
  const completed = new Set(completedStagesOf(stages));
  return stagesOf(mode)
    .filter((stage) => !completed.has(stage))
    .map((stage) => {
      const one = stages.find((result) => result.stage === stage);
      const why =
        one === undefined
          ? "not run"
          : one.status === "fail" || one.status === "pass"
            ? `did not finish: ${one.note || "no result"}`
            : one.note || one.status;
      return { stage, why };
    });
};

/** The releases `migrate` upgrades from: the last three on record, never the commit under check. */
export const releasesToMigrate = (record: ReadonlyArray<Release>, sha: string) =>
  record.filter((one) => one.commit !== sha).slice(-MIGRATE_FROM);

/** The release a run is compared with by default: the last complete check run that recorded findings. */
export const baselineOf = (record: ReadonlyArray<Release>, sha: string) =>
  record.filter((one) => one.commit !== sha && one.findings !== undefined && !one.partial).at(-1)
    ?.commit;

/** Each table with fewer rows after the upgrade than before (a dropped one has none), less declared trims. */
export const rowsLost = (
  before: Readonly<Record<string, number>>,
  after: Readonly<Record<string, number>>,
  trimmed: ReadonlyArray<string>,
) =>
  Object.entries(before)
    .filter(([table, rows]) => !trimmed.includes(table) && (after[table] ?? 0) < rows)
    .map(
      ([table, rows]) =>
        `${table}: ${rows} rows before, ${after[table] === undefined ? "table gone" : after[table]} after`,
    );

/** Strips what changes between runs of the same failure: run tokens, ids, numbers, quoted values. */
export const normalise = (message: string) =>
  message
    .replace(/\x1b\[[0-9;]*m/g, "")
    .replace(/(expected|found) "[^"]*"/g, '$1 "…"')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<id>")
    .replace(/\b[0-9a-f]{12,}\b/gi, "<hex>")
    .replace(/\d+(\.\d+)?/g, "N")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);

export const finding = (
  stage: Stage,
  check: string,
  step: string,
  role: string,
  message: string,
): Finding => {
  const normal = normalise(message);
  const fingerprint = NodeCrypto.createHash("sha256")
    .update([stage, check, normalise(step), role, normal].join("\u0000"))
    .digest("hex")
    .slice(0, 12);
  return { fingerprint, stage, check, step, role, message: normal };
};

// Findings that say their stage produced no whole result, so it can't vouch for what it didn't see.
const unfinished = new WeakSet<Finding>();
export const didNotFinish = (...args: Parameters<typeof finding>) => {
  const one = finding(...args);
  unfinished.add(one);
  return one;
};
/** True when no finding says the stage stopped short of its result. */
export const finished = (outcome: ReadonlyArray<Finding>) =>
  !outcome.some((one) => unfinished.has(one));

/** NEW, FIXED and STILL PRESENT; only a stage checked in both runs can call a finding FIXED. */
export const compare = (
  current: ReadonlyArray<Finding>,
  previous: ReadonlyArray<Recorded>,
  completeStages: ReadonlyArray<Stage>,
  previousNotChecked: ReadonlyArray<Stage> = [],
) => {
  const before = new Set(previous.map((one) => one.fingerprint));
  const now = new Set(current.map((one) => one.fingerprint));
  const checkedInBoth = (stage: Stage) =>
    completeStages.includes(stage) && !previousNotChecked.includes(stage);
  return {
    new: current.filter((one) => !before.has(one.fingerprint)),
    fixed: previous.filter((one) => checkedInBoth(one.stage) && !now.has(one.fingerprint)),
    still: current.filter((one) => before.has(one.fingerprint)),
    notChecked: previous.filter((one) => !checkedInBoth(one.stage) && !now.has(one.fingerprint)),
  };
};

/** A deterministic or unfinished finding always fails the run; a fuzz finding only when it is NEW. */
export const gates = (findingItem: Finding, isNew: boolean) =>
  isNew || !NONDETERMINISTIC.includes(findingItem.stage) || unfinished.has(findingItem);

/** 1 when a finding gates, a model was reached, or no stage ran to the end: nothing checked is no pass. */
export const exitOf = (report: Findings, previous: ReadonlySet<string>) =>
  report.findings.some((one) => gates(one, !previous.has(one.fingerprint))) ||
  report.modelTurns > 0 ||
  !report.stages.some((one) => one.complete)
    ? 1
    : 0;

const git = (...args: string[]) =>
  NodeChildProcess.execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
const short = (sha: string) => sha.slice(0, 12);
const fixtureOf = (sha: string) => NodePath.join(checkDir(), short(sha), "fixture");
/** Each worker runs a server, a web build and a Chrome per person: about three cores each. */
export const lifecycleWorkersOf = (flag: string | undefined) => {
  const asked = flag === undefined ? Number.NaN : Number(flag);
  if (Number.isInteger(asked) && asked >= 1) return asked;
  return Math.min(4, Math.max(1, Math.floor(NodeOS.availableParallelism() / 3)));
};
const checkDir = () =>
  NodePath.resolve(
    process.env.KIN_RELEASE_CHECK_DIR ??
      NodePath.join(NodeOS.homedir(), ".cache", "kin-release-check"),
  );
const refuseLive = (dir: string) => {
  if (NodePath.resolve(dir).startsWith(NodePath.join(NodeOS.homedir(), ".t3")))
    throw new Error(`refusing to write under ~/.t3: ${dir}`);
};
const readRecord = (): Array<Release> =>
  NodeFS.existsSync(RECORD) ? JSON.parse(NodeFS.readFileSync(RECORD, "utf8")) : [];
const readJson = <T>(path: string): T | undefined => {
  try {
    return JSON.parse(NodeFS.readFileSync(path, "utf8")) as T;
  } catch {
    return undefined;
  }
};
const findingsFor = (sha: string, options: { readonly allowPartial?: boolean } = {}) =>
  ["full", "quick"]
    .map((mode) => NodePath.join(checkDir(), short(sha), mode, "findings.json"))
    .find((path) => {
      const file = readJson<Findings>(path);
      return file?.commit === sha && (options.allowPartial || isBaselineEligible(file));
    });

interface Ran {
  readonly code: number;
  readonly output: string;
}
/** Runs a command to completion, teeing its output to a log and returning it. */
export const run = (
  log: string,
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
) =>
  new Promise<Ran>((resolve) => {
    const out = NodeFS.createWriteStream(log, { flags: "a" });
    out.write(`\n$ ${command} ${args.join(" ")}\n`);
    let output = "";
    // Its own process group, so a hung or interrupted stage is stopped as a whole, by the pid we spawned.
    const child = NodeChildProcess.spawn(command, args, {
      cwd: options.cwd ?? ROOT,
      env: options.env ?? env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (child.pid !== undefined) children.add(child.pid);
    const take = (chunk: Buffer) => {
      output += chunk.toString();
      if (!out.writableEnded) out.write(chunk);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    let settled = false;
    const settle = (code: number) => {
      if (settled) return;
      settled = true;
      if (child.pid !== undefined) children.delete(child.pid);
      // The log opens asynchronously: answer once it is closed, so a caller may remove its folder.
      out.end(() => resolve({ code, output }));
    };
    // A program that can't start (not on PATH, not executable) is a failed stage, not a crashed check.
    child.on("error", (error) => {
      take(Buffer.from(`${command}: ${error.message}\n`));
      settle(127);
    });
    child.on("close", (code) => settle(code ?? 1));
  });
const children = new Set<number>();
export const stopChildren = () => {
  for (const pid of children) {
    try {
      process.kill(-pid, "SIGTERM");
    } catch {}
  }
};

// Provider CLIs resolve through PATH: these stubs fail every one and count the calls, so no stage can
// reach a model even if a check goes wrong. The scripted kin-verify agent runs on node, not a CLI.
let env: NodeJS.ProcessEnv = process.env;
const blockModels = (out: string) => {
  const stubs = NodePath.join(out, "no-models");
  NodeFS.mkdirSync(stubs, { recursive: true });
  const calls = NodePath.join(stubs, "calls.log");
  NodeFS.writeFileSync(calls, "");
  for (const cli of [
    "claude",
    "codex",
    "cursor-agent",
    "opencode",
    "grok",
    "kiro-cli",
    "gemini",
    "agy",
  ])
    NodeFS.writeFileSync(
      NodePath.join(stubs, cli),
      `#!/bin/sh\necho "${cli} $*" >> ${JSON.stringify(calls)}\necho 'kin-release-check: model calls are off' >&2\nexit 1\n`,
      { mode: 0o755 },
    );
  env = {
    ...process.env,
    // kin-verify puts these first on its server's PATH instead of its own, so they are counted.
    KIN_VERIFY_NO_MODELS: stubs,
    PATH: [
      stubs,
      NodePath.join(NodeOS.homedir(), ".local/share/vite-plus/fallback-bin"),
      process.env.PATH,
    ].join(":"),
  };
  for (const name of [
    "VITE_HTTP_URL",
    "VITE_WS_URL",
    "ANTHROPIC_API_KEY",
    "OPENAI_API_KEY",
    "T3CODE_HOME",
  ])
    delete env[name];
  return () => NodeFS.readFileSync(calls, "utf8").split("\n").filter(Boolean).length;
};

interface Context {
  readonly out: string;
  readonly log: (stage: Stage) => string;
  readonly sha: string;
  readonly base: string;
  readonly releases: ReadonlyArray<Release>;
  readonly fuzzTime: string;
  readonly keepTraces: boolean;
  readonly lifecycleWorkers: number;
  readonly report: Findings;
}

const kv = (ctx: Context, stage: Stage, instance: string, ...args: string[]) =>
  run(ctx.log(stage), process.execPath, [
    NodePath.join(ROOT, "scripts", "kin-verify.ts"),
    "--instance",
    instance,
    ...args,
  ]);

const staticChecks = async (ctx: Context): Promise<Finding[]> => {
  // A release spans many PRs, so its changed-file tests take far longer than one PR's.
  const { code, output } = await run(ctx.log("static"), "vp", [
    "run",
    "check:changed",
    ctx.base,
    "--timeout",
    "3600",
  ]);
  const failed = [
    ...output.matchAll(/^\s+(FAIL|TIMEOUT)\s+(.+?)\s+(?:[\d.]+s|killed after \d+s)$/gm),
  ].map(([, outcome, step]) =>
    (outcome === "TIMEOUT" ? didNotFinish : finding)(
      "static",
      "check:changed",
      step!,
      "-",
      outcome!,
    ),
  );
  if (code !== 0 && failed.length === 0)
    failed.push(
      didNotFinish(
        "static",
        "check:changed",
        "run",
        "-",
        output.trim().split("\n").at(-1) ?? `exit ${code}`,
      ),
    );
  return failed;
};

export const modelFindings = (name: string, { code, output }: Ran) => {
  const broken = [...output.matchAll(/^FAIL\s+(\w+):\s*(.*)$/gm)].map(([, rule]) =>
    finding("models", name, rule!, "-", "rule broken"),
  );
  for (const [, rule, message] of output.matchAll(/^ERROR\s+(\w+):\s*(.*)$/gm))
    broken.push(didNotFinish("models", name, rule!, "-", message!));
  if (code !== 0 && broken.length === 0)
    broken.push(
      didNotFinish("models", name, "run", "-", output.trim().split("\n").at(-1) ?? `exit ${code}`),
    );
  return broken;
};

const models = async (ctx: Context): Promise<Finding[]> => {
  const found: Finding[] = [];
  for (const name of MODELS) {
    const { code, output } = await run(ctx.log("models"), process.execPath, [
      NodePath.join(ROOT, "scripts", "kin-model.ts"),
      name,
    ]);
    found.push(...modelFindings(name, { code, output }));
  }
  return found;
};

const properties = async (ctx: Context): Promise<Finding[]> => {
  const report = NodePath.join(ctx.out, "properties.json");
  NodeFS.rmSync(report, { force: true });
  const { code, output } = await run(
    ctx.log("properties"),
    "vp",
    ["test", "run", ...PROPERTY_TESTS, "--reporter=json", `--outputFile=${report}`],
    { cwd: NodePath.join(ROOT, "apps", "server") },
  );
  const json = readJson<{
    testResults: Array<{
      name: string;
      message?: string;
      assertionResults: Array<{ title: string; ancestorTitles: string[]; status: string }>;
    }>;
  }>(report);
  const found = (json?.testResults ?? []).flatMap((file) => {
    const fileName = NodePath.relative(ROOT, file.name);
    const failedTests = file.assertionResults
      .filter((test) => test.status === "failed")
      .map((test) =>
        finding(
          "properties",
          fileName,
          [...test.ancestorTitles, test.title].join(" > "),
          "-",
          "falsified",
        ),
      );
    if (failedTests.length === 0 && file.message)
      failedTests.push(
        didNotFinish("properties", fileName, "load", "-", file.message.split("\n")[0]!),
      );
    return failedTests;
  });
  if ((code !== 0 || !json?.testResults.length) && found.length === 0)
    found.push(
      didNotFinish(
        "properties",
        "vp test",
        "run",
        "-",
        code !== 0
          ? (output.trim().split("\n").at(-1) ?? `exit ${code}`)
          : `no test results in ${report}`,
      ),
    );
  return found;
};

export const RESTORE_BREAKS = ["blob", "db", "attachment"] as const;

// After fakeHost.ts's HARNESS: adds what a host also keeps in userdata, backs it up as
// kin-backup.service does, breaks the copy when asked, then restores it into an empty home.
const RESTORE_DRILL = String.raw`
mkdir -p "$HOME/.t3/userdata/kin/org-1/recipes" "$HOME/.t3/userdata/kin/org-1/memory-read-lead-1"
printf '{"kin":{"weekStartsOn":"monday"}}\n' >"$HOME/.t3/userdata/settings.json"
printf '[]\n' >"$HOME/.t3/userdata/keybindings.json"
printf '# Invoice\nInvented recipe.\n' >"$HOME/.t3/userdata/kin/org-1/recipes/invoice.md"
printf '# Team memory\nInvented note.\n' >"$HOME/.t3/userdata/kin/org-1/memory-read-lead-1/MEMORY.md"
bash "$BACKUP_SCRIPT" --dest "$HOME/backup" --user "$(command id -un)" --i-know-dest-is-encrypted
case "$DRILL_BREAK" in
  blob) rm "$BACKUP_DIR_PATH/userdata/kin/blobs/$FILE_SHARD/$FILE_SHA" ;;
  db) truncate -s -4096 "$BACKUP_DIR_PATH/userdata/statev2.sqlite" ;;
  attachment) rm "$BACKUP_DIR_PATH/userdata/attachments/att-test-1.pdf" ;;
esac
mkdir "$HOME/clean-host"
FAKE_HOME="$HOME/clean-host" restore_main "$BACKUP_DIR_PATH" --no-start
`;

/** Every file under `dir`, by its path from `dir`, with its sha256. */
const filesUnder = (dir: string) =>
  new Map(
    NodeFS.readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const path = NodePath.join(entry.parentPath, entry.name);
        const hash = NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(path));
        return [NodePath.relative(dir, path), hash.digest("hex")] as const;
      }),
  );
/** What a backup carries besides the database; the backup status describes the host that took it. */
const carried = (t3: string) =>
  new Map(
    [...filesUnder(t3)].filter(
      ([path]) =>
        (path === "service.env" || path.startsWith("userdata/")) &&
        !/^userdata\/(statev2\.sqlite(-wal|-shm)?|kin-backup-status\.json)$/.test(path),
    ),
  );
const databaseFacts = (path: string) =>
  readOnly(path, (db) => ({
    heads: HEADS.map(
      ([table]) =>
        (
          db.prepare(`SELECT coalesce(max(migration_id), 0) AS n FROM ${table}`).get() as {
            n: number;
          }
        ).n,
    ),
    problems: (db.prepare("PRAGMA integrity_check").all() as Array<{ integrity_check: string }>)
      .map((one) => one.integrity_check)
      .filter((one) => one !== "ok"),
    brokenLinks: db.prepare("PRAGMA foreign_key_check").all().length,
    rows: rowCounts(db),
  }));

/**
 * The invented company kin-restore.test.ts uses, backed up with backup.sh and restored with
 * restore.sh into an empty home, then compared with the original: database and every file.
 */
export const restoreDrill = async (
  log: string,
  breakWith = "",
  platform: string = HostProcess.Platform.defaultValue(),
): Promise<Finding[] | string> => {
  if (platform !== "linux")
    return `skipped: restore.sh needs Linux (GNU tar, stat, sha256sum, mv -T, flock), not ${platform}; run the check on a Linux machine to cover it`;
  if (breakWith !== "" && !(RESTORE_BREAKS as ReadonlyArray<string>).includes(breakWith))
    throw new Error(`KIN_RELEASE_RESTORE_BREAK must be one of ${RESTORE_BREAKS.join(", ")}`);
  const fail = (check: string, step: string, message: string) =>
    finding("restore", check, step, "-", message);
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-release-restore-"));
  try {
    const { code, output } = await run(
      log,
      "bash",
      ["-c", `${HARNESS}\n${RESTORE_DRILL}`, "bash"],
      {
        env: { ...fakeHostEnv(home), DRILL_BREAK: breakWith },
      },
    );
    if (code !== 0) {
      const said = [...output.matchAll(/^(backup|restore)\.sh: (.*)$/gm)].at(-1);
      return [
        said
          ? didNotFinish("restore", `${said[1]}.sh`, "refused", "-", said[2]!)
          : didNotFinish(
              "restore",
              "drill",
              "run",
              "-",
              output.trim().split("\n").at(-1) ?? `exit ${code}`,
            ),
      ];
    }
    const t3 = NodePath.join(home, ".t3");
    const restoredT3 = NodePath.join(home, "clean-host", ".t3");
    const before = databaseFacts(databaseOf(t3));
    const after = databaseFacts(databaseOf(restoredT3));
    const found = after.problems.map((problem) => fail("database", "integrity_check", problem));
    if (after.brokenLinks > 0)
      found.push(fail("database", "foreign_key_check", `${after.brokenLinks} rows`));
    HEADS.forEach(([table, , , prefix], index) => {
      if (after.heads[index] !== before.heads[index])
        found.push(
          fail(
            "database",
            `${table} head`,
            `restored at ${prefix}${after.heads[index]}, original at ${prefix}${before.heads[index]}`,
          ),
        );
    });
    for (const table of new Set([...Object.keys(before.rows), ...Object.keys(after.rows)]))
      if (before.rows[table] !== after.rows[table])
        found.push(
          fail(
            "database",
            table,
            `${before.rows[table] ?? "no table"} rows before, ${after.rows[table] ?? "no table"} after`,
          ),
        );
    const original = carried(t3);
    const restored = carried(restoredT3);
    for (const [path, hash] of original)
      if (restored.get(path) !== hash)
        found.push(fail("files", path, restored.has(path) ? "changed by the restore" : "missing"));
    const kinds = new Map<string, number>();
    for (const path of original.keys()) {
      const kind = /^userdata\/kin\/blobs\//.test(path)
        ? "blobs"
        : /^userdata\/kin\//.test(path)
          ? "memory and recipe files"
          : path.replace(/^userdata\//, "").split("/")[0]!;
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    }
    const summary = `restored ${HEADS.map(([, , , prefix], index) => `${prefix}${after.heads[index]}`).join("/")}, ${Object.keys(after.rows).length} tables, ${[...kinds].map(([kind, count]) => `${kind} ${count}`).join(", ")}`;
    NodeFS.appendFileSync(log, `${summary}\n`);
    console.log(`[release-check] restore: ${summary}`);
    return found;
  } finally {
    NodeFS.rmSync(home, { recursive: true, force: true });
  }
};

const restore = (ctx: Context) =>
  restoreDrill(ctx.log("restore"), process.env.KIN_RELEASE_RESTORE_BREAK ?? "");

/** FAIL and known lines from lifecycle scripts, plus a script that failed without saying why. */
const lifecycleFindings = (stage: Stage, output: string, check: string) => {
  const found: Finding[] = [];
  const failedScripts = new Set<string>();
  for (const [, script, message] of output.matchAll(/^FAIL ([\w-]+): (.*)$/gm)) {
    failedScripts.add(script!);
    found.push(finding(stage, check, script!, "-", message!));
  }
  for (const [, script, message] of output.matchAll(/^known ([\w-]+): (.*)$/gm))
    found.push(finding(stage, check, script!, "-", `known: ${message}`));
  for (const [, script] of output.matchAll(/^\s+([\w-]+) failed in \d+s$/gm))
    if (!failedScripts.has(script!))
      found.push(didNotFinish(stage, check, script!, "-", "exited non-zero"));
  return found;
};

/** One instance per worker; the first keeps the company the next release's migration starts from. */
export const lifecycleInstances = (workers: number) =>
  Array.from({ length: workers }, (_, index) =>
    index === 0 ? "release-check" : `release-check-${index + 1}`,
  );

/** Every lifecycle script, shared out to the workers through a queue: each takes the next one left. */
const lifecycle = async (ctx: Context): Promise<Finding[]> => {
  const instances = lifecycleInstances(ctx.lifecycleWorkers);
  const queue = NodePath.join(ctx.out, "lifecycle-queue");
  NodeFS.rmSync(queue, { recursive: true, force: true });
  NodeFS.mkdirSync(NodePath.join(queue, "todo"), { recursive: true });
  const listed = await run(ctx.log("lifecycle"), "bash", [
    NodePath.join(LIFECYCLE, "run-all.sh"),
    "--list",
  ]);
  const scripts = listed.output.split("\n").filter(Boolean);
  if (listed.code !== 0 || scripts.length === 0)
    return [didNotFinish("lifecycle", "run-all", "list", "-", `run-all.sh --list gave no scripts`)];
  scripts.forEach((name, index) =>
    NodeFS.writeFileSync(
      NodePath.join(queue, "todo", `${String(index).padStart(3, "0")}-${name}`),
      "",
    ),
  );
  try {
    const ran = await Promise.all(
      instances.map((instance) =>
        run(NodePath.join(ctx.out, `lifecycle-${instance}.log`), "bash", [
          NodePath.join(LIFECYCLE, "run-all.sh"),
          "--instance",
          instance,
          "--queue",
          queue,
        ]),
      ),
    );
    const output = ran.map((one) => one.output).join("\n");
    NodeFS.appendFileSync(ctx.log("lifecycle"), output);
    const found = lifecycleFindings("lifecycle", output, "run-all");
    ran.forEach(({ code, output: own }, index) => {
      if (code !== 0 && lifecycleFindings("lifecycle", own, "run-all").length === 0)
        found.push(
          didNotFinish(
            "lifecycle",
            "run-all",
            "up",
            "-",
            `${instances[index]}: ${own.trim().split("\n").at(-1) ?? `exit ${code}`}`,
          ),
        );
    });
    const left = NodeFS.readdirSync(NodePath.join(queue, "todo"));
    for (const file of left)
      found.push(didNotFinish("lifecycle", "run-all", file.replace(/^\d+-/, ""), "-", "never ran"));
    if (ctx.report.mode === "full") keepFixture(ctx, instances[0]!);
    return found;
  } finally {
    for (const instance of instances) await kv(ctx, "lifecycle", instance, "down", "--wipe");
  }
};

/** Standing connector & mailbox journey grid (reconciled against connector-journeys.known-gaps.json). */
const connectorJourneys = async (ctx: Context): Promise<Finding[]> => {
  const instance = "release-connectors";
  try {
    const res = await kv(
      ctx,
      "connector-journeys",
      instance,
      "verify",
      "connector-journeys",
      "--fresh",
      "--down",
    );
    const found = lifecycleFindings("connector-journeys", res.output, "connector-journeys");
    if (res.code !== 0 && found.length === 0) {
      found.push(
        finding("connector-journeys", "connector-journeys", "run", "-", firstError(res.output)),
      );
    }
    return found;
  } finally {
    await kv(ctx, "connector-journeys", instance, "down", "--wipe");
  }
};

const instanceHome = (name: string) => NodePath.join(ROOT, ".t3", "kin-verify", name);

/** The first lifecycle instance's company after its scripts, kept outside git for the next release's migration check. */
const keepFixture = (ctx: Context, instance: string) => {
  const fixture = fixtureOf(ctx.sha);
  NodeFS.rmSync(fixture, { recursive: true, force: true });
  NodeFS.cpSync(instanceHome(instance), fixture, {
    recursive: true,
    // Chrome profiles keep the sign-ins; their caches and the logs are not needed.
    filter: (source) =>
      !/\/(Cache|Code Cache|GPUCache|GrShaderCache|ShaderCache|Service Worker|logs)(\/|$)|\.log$/.test(
        source,
      ),
  });
  NodeFS.writeFileSync(NodePath.join(fixture, "commit"), `${ctx.sha}\n`);
  NodeFS.writeFileSync(NodePath.join(fixture, "home"), `${instanceHome(instance)}\n`);
};

/**
 * The server stores absolute paths into its home (thread workspaces, memory repos). A fixture
 * restored elsewhere gets them rewritten, in the database and in small text files under `home`.
 */
const relocate = (home: string, from: string, to = home) => {
  if (from === "" || from === to) return;
  const db = new NodeSqlite.DatabaseSync(NodePath.join(home, "userdata", "statev2.sqlite"));
  try {
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%'",
      )
      .all() as Array<{ name: string }>;
    for (const { name } of tables)
      for (const { name: column } of db.prepare(`PRAGMA table_info("${name}")`).all() as Array<{
        name: string;
      }>)
        try {
          db.prepare(
            `UPDATE "${name}" SET "${column}" = replace("${column}", ?, ?) WHERE typeof("${column}") = 'text' AND instr("${column}", ?) > 0`,
          ).run(from, to, from);
        } catch {
          // FTS shadow tables and generated columns refuse updates; they hold no paths a turn reads.
        }
  } finally {
    db.close();
  }
  const walk = (dir: string) => {
    for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
      const path = NodePath.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (path !== NodePath.join(home, "verify", "chrome")) walk(path);
      } else if (
        entry.isFile() &&
        !/\.sqlite(-wal|-shm)?$/.test(entry.name) &&
        NodeFS.statSync(path).size < 1_000_000
      ) {
        const text = NodeFS.readFileSync(path, "utf8");
        if (!text.includes("\u0000") && text.includes(from))
          NodeFS.writeFileSync(path, text.replaceAll(from, to));
      }
    }
  };
  walk(home);
};

/** The first "SomethingError: why" line of a failed start; a stack frame changes with every path. */
export const firstError = (output: string) =>
  /\b([A-Z]\w*Error\b:?.*)$/m.exec(
    output
      .split("\n")
      .filter((line) => !/^\s*at /.test(line))
      .join("\n"),
  )?.[1] ??
  output.trim().split("\n").at(-1) ??
  "failed";

/** The highest migration in this build's source: T3's (NNN_Name.ts) or Kin's (KNNN_Name.ts). */
const buildMigrationHead = (folder: string, pattern: RegExp) =>
  Math.max(
    ...NodeFS.readdirSync(NodePath.join(ROOT, folder))
      .map((file) => pattern.exec(file)?.[1])
      .filter((id) => id !== undefined)
      .map(Number),
  );
const HEADS = [
  ["effect_sql_migrations", "apps/server/src/persistence/Migrations", /^0*(\d+)_.*\.ts$/, ""],
  ["kin_sql_migrations", "apps/server/src/kin/persistence/migrations", /^K0*(\d+)_.*\.ts$/, "K"],
] as const;

const databaseOf = (home: string) => NodePath.join(home, "userdata", "statev2.sqlite");
const readOnly = <A>(path: string, read: (db: NodeSqlite.DatabaseSync) => A) => {
  const db = new NodeSqlite.DatabaseSync(path, { readOnly: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
};

/** Rows in each ordinary table; FTS indexes and their shadow tables are rebuilt, not kept. */
const rowCounts = (db: NodeSqlite.DatabaseSync) => {
  const tables = db
    .prepare(
      "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    )
    .all() as Array<{ name: string; sql: string }>;
  const virtual = tables.filter((one) => /^CREATE VIRTUAL/i.test(one.sql)).map((one) => one.name);
  const counts: Record<string, number> = {};
  for (const { name } of tables)
    if (!virtual.some((one) => name === one || name.startsWith(`${one}_`)))
      counts[name] = (db.prepare(`SELECT count(*) AS n FROM "${name}"`).get() as { n: number }).n;
  return counts;
};

/** Migration heads, integrity, foreign keys and kept rows on the upgraded database. */
const upgradedDatabase = (
  path: string,
  before: Readonly<Record<string, number>>,
  fail: (check: string, step: string, message: string) => Finding,
) =>
  readOnly(path, (db) => {
    const found: Finding[] = [];
    for (const [table, folder, pattern, prefix] of HEADS) {
      const want = buildMigrationHead(folder, pattern);
      const got = (
        db.prepare(`SELECT coalesce(max(migration_id), 0) AS n FROM ${table}`).get() as {
          n: number;
        }
      ).n;
      if (got !== want)
        found.push(
          fail(
            "migrations",
            `${table} head`,
            `database at ${prefix}${got}, build expects ${prefix}${want}`,
          ),
        );
    }
    for (const { integrity_check: problem } of db.prepare("PRAGMA integrity_check").all() as Array<{
      integrity_check: string;
    }>)
      if (problem !== "ok") found.push(fail("integrity", "integrity_check", problem));
    const broken = new Map<string, number>();
    for (const { table, parent } of db.prepare("PRAGMA foreign_key_check").all() as Array<{
      table: string;
      parent: string;
    }>)
      broken.set(`${table} → ${parent}`, (broken.get(`${table} → ${parent}`) ?? 0) + 1);
    for (const [link, rows] of broken)
      found.push(fail("integrity", "foreign_key_check", `${link}: ${rows} rows`));
    for (const lost of rowsLost(before, rowCounts(db), Object.keys(TRIMMED_BY_MIGRATION)))
      found.push(fail("rows", lost.split(":")[0]!, lost));
    return found;
  });

/** A release's fixture into `home`: the committed one, else one a --full run kept on this machine. */
const restoreFixture = (sha: string, home: string) => {
  const committed = NodePath.join(FIXTURES, `${short(sha)}.tar.gz`);
  if (NodeFS.existsSync(committed)) {
    NodeFS.mkdirSync(home, { recursive: true });
    if (NodeChildProcess.spawnSync("tar", ["-xzf", committed, "-C", home]).status !== 0)
      return false;
  } else if (NodeFS.existsSync(databaseOf(fixtureOf(sha))))
    NodeFS.cpSync(fixtureOf(sha), home, { recursive: true });
  else return false;
  relocate(home, NodeFS.readFileSync(NodePath.join(home, "home"), "utf8").trim());
  relocate(home, CHECKOUT_MARK, ROOT);
  return true;
};

/** The mailbox a script found signed in before this build could send from it. */
export const staleMailbox = (output: string) =>
  /([\w.+-]+@[\w.-]+?) was signed in before Avalon Flow could send/.exec(output)?.[1];

export const doctorFindings = (from: string, doctor: Ran) => {
  const found: Finding[] = [];
  // The fixture was started on another commit; doctor says so, and that is the point.
  const problems = [...doctor.output.matchAll(/^- (.+)$/gm)];
  if (doctor.code !== 0 && (doctor.code !== 1 || problems.length === 0))
    found.push(didNotFinish("migrate", "doctor", "run", from, firstError(doctor.output)));
  for (const [, problem] of problems)
    if (!/^started on /.test(problem!))
      found.push(finding("migrate", "doctor", "doctor", from, problem!));
  return found;
};

/** This build started on one release's fixture, then checked as it was before the upgrade. */
const migrateFrom = async (ctx: Context, release: Release): Promise<Finding[]> => {
  const from = `from ${short(release.commit)}`;
  const fail = (check: string, step: string, message: string) =>
    finding("migrate", check, step, from, message);
  const stopped = (check: string, step: string, message: string) =>
    didNotFinish("migrate", check, step, from, message);
  const instance = "release-migrate";
  const home = instanceHome(instance);
  try {
    await kv(ctx, "migrate", instance, "down", "--wipe");
    if (!restoreFixture(release.commit, home))
      return [
        stopped(
          "fixture",
          "restore",
          `no fixture: node scripts/kin-release-check.ts --add-release ${release.commit}`,
        ),
      ];
    NodeFS.rmSync(NodePath.join(home, "verify", "instance.json"), { force: true });
    // People sign in again through the new build rather than trusting cookies an older one set.
    const chrome = NodePath.join(home, "verify", "chrome");
    for (const person of NodeFS.existsSync(chrome) ? NodeFS.readdirSync(chrome) : [])
      NodeFS.rmSync(NodePath.join(chrome, person, "kin-verify-signed-in"), { force: true });
    const before = readOnly(databaseOf(home), rowCounts);
    const started = await kv(ctx, "migrate", instance, "up");
    if (started.code !== 0)
      return [stopped("up", "start on the release's database", firstError(started.output))];
    const found: Finding[] = [];
    const doctor = await kv(ctx, "migrate", instance, "doctor");
    found.push(...doctorFindings(from, doctor));
    found.push(...upgradedDatabase(databaseOf(home), before, fail));
    for (const script of MIGRATE_SCRIPTS) {
      const once = () =>
        run(ctx.log("migrate"), "bash", [NodePath.join(LIFECYCLE, `${script}.sh`)], {
          env: { ...env, KIN_VERIFY_INSTANCE: instance },
        });
      let { code, output } = await once();
      // A mailbox signed in before a later build needed more of it waits for the owner to sign it
      // in again, as the build tells them; the check does that, then the script once more.
      const stale = staleMailbox(output);
      if (stale !== undefined) {
        const signedIn = await kv(ctx, "migrate", instance, "mail", "signin", stale);
        if (signedIn.code !== 0)
          found.push(stopped("mail", "sign in again", firstError(signedIn.output)));
        else ({ code, output } = await once());
      }
      const scriptFindings = lifecycleFindings("migrate", output, "lifecycle").map((one) =>
        (finished([one]) ? fail : stopped)(one.check, one.step, one.message),
      );
      if (code !== 0 && scriptFindings.length === 0)
        scriptFindings.push(stopped("lifecycle", script, "exited non-zero"));
      found.push(...scriptFindings);
    }
    return found;
  } finally {
    await kv(ctx, "migrate", instance, "down", "--wipe");
  }
};

/** One release after another, so a failure names the release it came from. */
const migrate = async (ctx: Context): Promise<Finding[] | string> => {
  const releases = releasesToMigrate(ctx.releases, ctx.sha);
  if (releases.length === 0) return "skipped: no previous release in ops/kin/releases.json";
  const found: Finding[] = [];
  for (const release of releases) {
    console.log(`[release-check] migrate from ${short(release.commit)} (${release.date})…`);
    found.push(...(await migrateFrom(ctx, release)));
  }
  return found;
};

/** Reads UI stress results; missing/empty traces or incomplete role outputs mark the stage unfinished. */
export const readUiFuzzOutcome = (options: {
  readonly out: string;
  readonly roles?: ReadonlyArray<string>;
  readonly code?: number;
  readonly output?: string;
  readonly bombadil?: string;
}): { readonly findings: Finding[]; readonly modelTurns: number } => {
  const roles = options.roles ?? FUZZ_ROLES;
  const output = options.output ?? "";
  const found: Finding[] = [];
  let modelTurns = 0;
  // run.ts throws when any agent turn produced a token: the guard that keeps the fuzz free.
  const tokens = /(\w+): (\d+) agent turns reached a model/.exec(output);
  if (tokens) {
    modelTurns += Number(tokens[2]);
    found.push(
      finding("ui-fuzz", "guard", "model tokens", tokens[1]!, "agent turns reached a model"),
    );
  }
  const runJson = readJson<{ summary?: Record<string, { exit: number; modelTurns: number }> }>(
    NodePath.join(options.out, "run.json"),
  );
  const summary = readJson<Record<string, unknown>>(NodePath.join(options.out, "summary.json"));
  if (!runJson?.summary)
    found.push(
      didNotFinish("ui-fuzz", "runner", "run.json", "-", "missing or unreadable run.json"),
    );
  if (summary === undefined)
    found.push(
      didNotFinish("ui-fuzz", "runner", "summary.json", "-", "missing or unreadable summary.json"),
    );
  for (const role of roles) {
    const one = runJson?.summary?.[role];
    if (one !== undefined) modelTurns += one.modelTurns;
    else if (runJson?.summary !== undefined)
      found.push(
        didNotFinish("ui-fuzz", "runner", "result", role, "missing role result in run.json"),
      );

    const roleDir = NodePath.join(options.out, role);
    const roleSummary = summary?.[role];
    let decoded: RoleTraceSummary | undefined;
    let traceError: string | undefined;
    try {
      decoded = summarizeRoleTrace(roleDir, options.bombadil);
    } catch (error) {
      traceError = (error as Error).message;
    }

    if (traceError !== undefined || decoded === undefined) {
      found.push(
        didNotFinish(
          "ui-fuzz",
          "trace",
          "read",
          role,
          one !== undefined
            ? `${traceError} (bombadil exit ${one.exit})`
            : (traceError ?? "no trace file"),
        ),
      );
    } else {
      const traceViolations = Object.keys(decoded.violations);
      for (const property of traceViolations)
        found.push(finding("ui-fuzz", "property", property, role, "violated"));
      if (summary !== undefined && !NodeUtil.isDeepStrictEqual(roleSummary, decoded))
        found.push(
          didNotFinish(
            "ui-fuzz",
            "summary",
            "read",
            role,
            roleSummary === undefined
              ? "missing role summary"
              : "summary.json does not match the decoded trace",
          ),
        );
      if (one !== undefined && one.exit === 2 && traceViolations.length === 0)
        found.push(
          didNotFinish(
            "ui-fuzz",
            "bombadil",
            "run",
            role,
            "bombadil exited 2 with no violations in trace",
          ),
        );
    }

    if (one !== undefined && one.exit !== 0 && one.exit !== 2)
      found.push(
        didNotFinish(
          "ui-fuzz",
          "bombadil",
          "run",
          role,
          one.exit === 1 ? "bombadil error" : `bombadil exited ${one.exit}`,
        ),
      );
  }
  if ((options.code ?? 0) !== 0)
    found.push(
      didNotFinish(
        "ui-fuzz",
        "runner",
        "run",
        "-",
        output.trim().split("\n").at(-1) || `exit ${options.code}`,
      ),
    );
  return { findings: found, modelTurns };
};

const uiFuzz = async (ctx: Context): Promise<Finding[] | string> => {
  const bombadil = process.env.BOMBADIL ?? "bombadil";
  const which = NodeChildProcess.spawnSync("sh", ["-c", `command -v "$0"`, bombadil], { env });
  if (which.status !== 0)
    return [
      didNotFinish(
        "ui-fuzz",
        "runner",
        "bombadil",
        "-",
        `bombadil not found: set BOMBADIL to its path`,
      ),
    ];
  const out = NodePath.join(ctx.out, "ui-fuzz");
  NodeFS.rmSync(out, { recursive: true, force: true });
  const { code, output } = await run(ctx.log("ui-fuzz"), process.execPath, [
    NodePath.join(ROOT, "verification", "kin", "ui", "run.ts"),
    "--out",
    out,
    "--roles",
    FUZZ_ROLES.join(","),
    "--time",
    ctx.fuzzTime,
  ]);
  const { findings: found, modelTurns } = readUiFuzzOutcome({
    out,
    roles: FUZZ_ROLES,
    code,
    output,
    bombadil,
  });
  ctx.report.modelTurns += modelTurns;
  // The taps before each violation survive the trace, which is deleted to save disk.
  for (const role of FUZZ_ROLES) {
    const dir = NodePath.join(out, role);
    if (tracePathOf(dir) === undefined) continue;
    const explained = await run(
      NodePath.join(dir, "explain.txt"),
      process.execPath,
      [NodePath.join(ROOT, "verification", "kin", "ui", "explain.ts"), dir],
      { env: { ...env, BOMBADIL: bombadil } },
    );
    if (explained.code !== 0)
      NodeFS.appendFileSync(
        NodePath.join(dir, "explain.txt"),
        `explain exited ${explained.code}\n`,
      );
    if (!ctx.keepTraces)
      NodeFS.rmSync(NodePath.join(dir, "trace"), { recursive: true, force: true });
  }
  return found;
};

/** Each screen the look book could not capture, or that differs from the accepted set. */
export const lookbookFindings = (captured: string, compared: string, compareCode = 0) => {
  const found = [
    ...[...captured.matchAll(/^could not capture (\S+) \((\w+)\): (.*)$/gm)].map(
      ([, screen, size, error]) =>
        didNotFinish("lookbook", "capture", `${screen} (${size})`, "-", error!),
    ),
    ...[...compared.matchAll(/^(changed|new|missing)\t(.+)$/gm)].map(([, verdict, screen]) =>
      finding("lookbook", verdict!, screen!, "-", "differs from the set the owner accepted"),
    ),
  ];
  if (compareCode !== 0 && (compareCode !== 1 || !found.some((one) => one.check !== "capture")))
    found.push(didNotFinish("lookbook", "compare", "run", "-", firstError(compared)));
  return found;
};

/** The look book against the owner's accepted set; his yes (`kin-lookbook accept`) clears it. */
const lookbook = async (ctx: Context): Promise<Finding[] | string> => {
  const accepted =
    process.env.KIN_LOOKBOOK_ACCEPTED ??
    NodePath.join(NodeOS.homedir(), ".kin-lookbook", "accepted");
  if (!NodeFS.existsSync(NodePath.join(accepted, "manifest.json")))
    return `no accepted look book at ${accepted}`;
  const shots = NodePath.join(ctx.out, "lookbook");
  NodeFS.rmSync(shots, { recursive: true, force: true });
  const captured = await run(ctx.log("lookbook"), process.execPath, [
    LOOKBOOK,
    "capture",
    "--out",
    NodePath.join(shots, "new"),
  ]);
  // Exit 2: some screens failed and are named; anything else non-zero captured nothing.
  if (captured.code !== 0 && captured.code !== 2)
    return [didNotFinish("lookbook", "capture", "run", "-", firstError(captured.output))];
  const compared = await run(ctx.log("lookbook"), process.execPath, [
    LOOKBOOK,
    "compare",
    "--accepted",
    accepted,
    "--new",
    NodePath.join(shots, "new"),
    "--out",
    NodePath.join(shots, "compare"),
  ]);
  return lookbookFindings(captured.output, compared.output, compared.code);
};

const RUNNERS: Record<Stage, (ctx: Context) => Promise<Finding[] | string>> = {
  static: staticChecks,
  models,
  properties,
  restore,
  lifecycle,
  "connector-journeys": connectorJourneys,
  migrate,
  "ui-fuzz": uiFuzz,
  lookbook,
};

export const resolveAgainst = (
  against: string | undefined,
  sha: string,
  releases: ReadonlyArray<Release>,
): {
  readonly label: string;
  readonly findings: ReadonlyArray<Recorded>;
  readonly notChecked: ReadonlyArray<Stage>;
} => {
  if (against !== undefined && NodeFS.existsSync(against)) {
    const file = readJson<Findings>(against);
    if (!file || !Array.isArray(file.findings))
      throw new Error(`--against ${against}: not a findings file`);
    if (!Array.isArray(file.stages) || !isBaselineEligible(file))
      throw new Error(`--against ${against}: partial or missing check results`);
    return {
      label: `${against} (${short(file.commit)})`,
      findings: file.findings,
      notChecked: (file.notChecked ?? []).map((one) => one.stage),
    };
  }
  const target =
    against === undefined
      ? baselineOf(releases, sha)
      : git("rev-parse", "--verify", `${against}^{commit}`);
  if (target === undefined || target === sha)
    return {
      label: "nothing (no previous release): every finding is NEW",
      findings: [],
      notChecked: [],
    };
  const file = findingsFor(target);
  if (file) {
    const read = readJson<Findings>(file)!;
    return {
      label: `${short(target)} (${file})`,
      findings: read.findings,
      notChecked: (read.notChecked ?? []).map((one) => one.stage),
    };
  }
  const release = releases.find((one) => one.commit === target);
  if (release?.partial) throw new Error(`--against ${against}: partial release is not a baseline`);
  if (release?.findings)
    return {
      label: `${short(target)} (release record)`,
      findings: release.findings,
      notChecked: (release.notChecked ?? []).map((one) => one.stage),
    };
  throw new Error(
    `--against ${against}: no findings for ${short(target)} in ${checkDir()} or ops/kin/releases.json`,
  );
};

const check = async (args: Record<string, string | boolean | undefined>) => {
  const mode = args.full ? "full" : "quick";
  const sha = git("rev-parse", "HEAD");
  if (git("status", "--porcelain", "--untracked-files=no") !== "")
    console.warn(
      "kin-release-check: the checkout has uncommitted changes; findings are recorded against HEAD.",
    );
  const releases = readRecord();
  const previousRelease = releases.filter((one) => one.commit !== sha).at(-1)?.commit;
  const base = (args.base as string | undefined) ?? previousRelease ?? "HEAD~1";
  const out = NodePath.resolve(
    (args.out as string | undefined) ?? NodePath.join(checkDir(), short(sha), mode),
  );
  refuseLive(out);
  refuseLive(checkDir());
  NodeFS.mkdirSync(out, { recursive: true });
  for (const file of NodeFS.readdirSync(out))
    if (file.endsWith(".log")) NodeFS.rmSync(NodePath.join(out, file));
  const blocked = blockModels(out);
  const against = resolveAgainst(args.against as string | undefined, sha, releases);
  const selected = selectedStages(args.only as string | undefined, mode);
  const report: Findings = {
    commit: sha,
    mode,
    base,
    startedAt: new Date().toISOString(),
    finishedAt: "",
    stages: [],
    findings: [],
    blockedProviderCalls: 0,
    modelTurns: 0,
    notChecked: [],
    partial: true,
  };
  const ctx: Context = {
    out,
    log: (stage) => NodePath.join(out, `${stage}.log`),
    sha,
    base,
    releases,
    fuzzTime: (args["fuzz-time"] as string | undefined) ?? "2m",
    keepTraces: Boolean(args["keep-traces"]),
    lifecycleWorkers: lifecycleWorkersOf(args["lifecycle-workers"] as string | undefined),
    report,
  };
  const previousFingerprints = new Set(against.findings.map((one) => one.fingerprint));
  let stopped: string | undefined;
  for (const stage of STAGES) {
    const result: StageResult = {
      stage,
      status: "not run",
      seconds: 0,
      note: "",
      complete: false,
    };
    report.stages.push(result);
    if (mode === "quick" && FULL_ONLY.includes(stage)) {
      result.note = "full only";
      continue;
    }
    if (!selected.includes(stage)) {
      result.note = "not in --only";
      continue;
    }
    if (stopped !== undefined) {
      result.note = `stopped after ${stopped} failed (--keep-going runs everything)`;
      continue;
    }
    const started = Date.now();
    console.log(`[release-check] ${stage}…`);
    let outcome: Finding[] | string;
    try {
      outcome = await RUNNERS[stage](ctx);
    } catch (error) {
      outcome = [didNotFinish(stage, "runner", "crash", "-", (error as Error).message)];
    }
    result.seconds = Math.round((Date.now() - started) / 1000);
    if (typeof outcome === "string") {
      result.status = "skipped";
      result.note = outcome;
    } else {
      report.findings.push(...outcome);
      result.complete = finished(outcome);
      result.status = outcome.length === 0 ? "pass" : "fail";
      result.note = outcome.length === 0 ? "" : `${outcome.length} finding(s)`;
      const blocking = outcome.some((one) =>
        gates(one, !previousFingerprints.has(one.fingerprint)),
      );
      if (blocking && !NONDETERMINISTIC.includes(stage) && !args["keep-going"]) stopped = stage;
    }
    console.log(
      `[release-check] ${stage}: ${result.status} in ${result.seconds}s${result.note ? ` · ${result.note}` : ""}`,
    );
  }
  report.finishedAt = new Date().toISOString();
  report.blockedProviderCalls = blocked();
  report.notChecked = notCheckedOf(mode, report.stages);
  report.partial = report.notChecked.length > 0;
  const complete = completedStagesOf(report.stages);
  const diff = {
    ...compare(report.findings, against.findings, complete, against.notChecked),
    against: against.label,
  };
  const exit = exitOf(report, previousFingerprints);
  NodeFS.writeFileSync(NodePath.join(out, "findings.json"), `${JSON.stringify(report, null, 2)}\n`);
  NodeFS.writeFileSync(NodePath.join(out, "summary.md"), markdown(report, diff, exit));
  NodeFS.writeFileSync(NodePath.join(out, "report.html"), html(report, diff, exit));
  console.log(
    `\n[release-check] ${short(sha)} ${runLabel(report)}: ${diff.new.length} NEW, ${diff.fixed.length} FIXED, ${diff.still.length} STILL PRESENT, ${diff.notChecked.length} NOT CHECKED · exit ${exit}\n${verdict(report, exit)}\n  ${out}/summary.md\n  ${out}/report.html`,
  );
  return exit;
};

const ENV_SKIPPABLE: ReadonlySet<Stage> = new Set(["restore", "lookbook", "migrate"]);
/**
 * Whether a run may serve as a comparison baseline for future runs: at least one stage ran to the
 * end, and every unchecked stage was skipped by environment or an owner-held baseline (`restore`
 * off Linux, `lookbook` without an accepted set, or `migrate` with no prior release).
 */
export const isBaselineEligible = (findings: Findings): boolean => {
  if (completedStagesOf(findings.stages).length === 0) return false;
  const unchecked =
    (findings.notChecked ?? []).length > 0
      ? findings.notChecked
      : notCheckedOf(findings.mode, findings.stages);
  return unchecked.every((one) => {
    const result = findings.stages.find((stage) => stage.stage === one.stage);
    return result?.status === "skipped" && ENV_SKIPPABLE.has(one.stage);
  });
};

/**
 * Builds a release-record entry; refuses only when nothing was checked. Environment/baseline skips
 * stay baseline-eligible with `notChecked` recorded; omitted or unfinished runs record `partial: true`.
 */
export const releaseEntryFrom = (
  findings: Findings,
  sha: string,
  file: string | undefined,
  existingDate?: string,
): Release => {
  if (findings.commit !== sha)
    throw new Error(`${file} is for ${short(findings.commit)}, not ${short(sha)}`);
  if (completedStagesOf(findings.stages).length === 0) {
    throw new Error(
      `refusing to mark ${short(sha)} released: no stage ran to the end (${runLabel({ ...findings, partial: true })})`,
    );
  }
  const unchecked =
    (findings.notChecked ?? []).length > 0
      ? findings.notChecked
      : notCheckedOf(findings.mode, findings.stages);
  const eligible = isBaselineEligible(findings);
  return {
    commit: sha,
    date: existingDate ?? new Date().toISOString().slice(0, 10),
    mode: findings.mode,
    ...(eligible ? {} : { partial: true }),
    ...(unchecked.length === 0 ? {} : { notChecked: unchecked }),
    findings: findings.findings.map(({ message: _message, ...rest }) => rest),
  };
};

const markReleased = (commit: string, from: string | undefined) => {
  const sha = git("rev-parse", "--verify", `${commit}^{commit}`);
  const file = from ?? findingsFor(sha, { allowPartial: true });
  const findings = file === undefined ? undefined : readJson<Findings>(file);
  if (findings === undefined)
    throw new Error(
      `no findings for ${short(sha)}: run the release check on it first, or pass --from <findings.json>`,
    );
  const record = readRecord();
  const entry = releaseEntryFrom(
    findings,
    sha,
    file,
    record.find((one) => one.commit === sha)?.date,
  );
  // A release --add-release already recorded keeps its place: the record is in the order the host ran them.
  const at = record.findIndex((one) => one.commit === sha);
  if (at === -1) record.push(entry);
  else record[at] = entry;
  NodeFS.writeFileSync(RECORD, `${JSON.stringify(record, null, 2)}\n`);
  const fixture = NodeFS.existsSync(NodePath.join(checkDir(), short(sha), "fixture"));
  const note = entry.partial
    ? `partial — not a comparison baseline; not checked: ${entry.notChecked?.map((one) => one.stage).join(", ") ?? "unknown"}`
    : entry.notChecked && entry.notChecked.length > 0
      ? `not checked: ${entry.notChecked.map((one) => one.stage).join(", ")}`
      : "";
  console.log(
    `marked ${short(sha)} released (${runLabel(findings)}, ${findings.findings.length} findings${note ? `; ${note}` : ""}) in ops/kin/releases.json; commit it.` +
      (fixture
        ? ""
        : `\nNo fixture at ${checkDir()}/${short(sha)}/fixture: the next --full run can't check migrations from this release.`),
  );
};

/**
 * A release's committed fixture: that commit's own kin-verify seeds its invented company in a
 * checkout beside this one, and the database (with the fake connections' sign-ins) is packed.
 */
const buildFixture = async (sha: string, tarball: string) => {
  const out = NodePath.join(checkDir(), short(sha), "add-release");
  refuseLive(out);
  NodeFS.rmSync(out, { recursive: true, force: true });
  NodeFS.mkdirSync(out, { recursive: true });
  blockModels(out);
  const log = NodePath.join(out, "add-release.log");
  const checkout = NodePath.join(NodePath.dirname(ROOT), `release-fixture-${short(sha)}`);
  const step = async (cwd: string, command: string, ...args: string[]) => {
    const { code } = await run(log, command, args, { cwd });
    if (code !== 0) throw new Error(`${command} ${args.join(" ")} failed; see ${log}`);
  };
  const oldKv = (...args: string[]) =>
    step(
      checkout,
      process.execPath,
      NodePath.join(checkout, "scripts", "kin-verify.ts"),
      "--instance",
      "release-fixture",
      ...args,
    );
  // A run stopped half way leaves its checkout and server; the next one clears them first.
  const removeCheckout = async () => {
    if (!NodeFS.existsSync(checkout)) return;
    await run(
      log,
      process.execPath,
      [
        NodePath.join(checkout, "scripts", "kin-verify.ts"),
        "--instance",
        "release-fixture",
        "down",
        "--wipe",
      ],
      { cwd: checkout },
    );
    await run(log, "git", ["worktree", "remove", "--force", checkout]);
  };
  console.log(`[add-release] seeding ${short(sha)}'s company in ${checkout} (log: ${log})`);
  await removeCheckout();
  try {
    await step(ROOT, "git", "worktree", "add", "--detach", checkout, sha);
    await step(checkout, "vp", "i");
    await oldKv("up", "--seed", "lifecycle", "--fresh");
    await oldKv("down");
    const home = NodePath.join(checkout, ".t3", "kin-verify", "release-fixture");
    const fixture = NodePath.join(out, "fixture");
    NodeFS.mkdirSync(NodePath.join(fixture, "userdata", "secrets"), { recursive: true });
    NodeFS.mkdirSync(NodePath.join(fixture, "verify"), { recursive: true });
    readOnly(databaseOf(home), (db) =>
      db.exec(`VACUUM INTO '${databaseOf(fixture).replaceAll("'", "''")}'`),
    );
    const keep = [
      "userdata/environment-id",
      "userdata/kin-fake-mail.json",
      "verify/seed.json",
      // The invented mail accounts' sign-ins; the server makes its own keys on start.
      ...(NodeFS.existsSync(NodePath.join(home, "userdata", "secrets"))
        ? NodeFS.readdirSync(NodePath.join(home, "userdata", "secrets"))
        : []
      )
        .filter((name) => /^kin-(connection|oauth-client)-/.test(name))
        .map((name) => `userdata/secrets/${name}`),
    ];
    for (const path of keep)
      if (NodeFS.existsSync(NodePath.join(home, path)))
        NodeFS.cpSync(NodePath.join(home, path), NodePath.join(fixture, path));
    // Memory folders and stored files; the GitHub wrappers are written again on every start.
    if (NodeFS.existsSync(NodePath.join(home, "userdata", "kin")))
      NodeFS.cpSync(
        NodePath.join(home, "userdata", "kin"),
        NodePath.join(fixture, "userdata", "kin"),
        {
          recursive: true,
          filter: (source) => !source.includes(`${NodePath.sep}gh-sign`),
        },
      );
    NodeFS.writeFileSync(NodePath.join(fixture, "home"), `${HOME_MARK}\n`);
    NodeFS.writeFileSync(NodePath.join(fixture, "commit"), `${sha}\n`);
    relocate(fixture, home, HOME_MARK);
    relocate(fixture, checkout, CHECKOUT_MARK);
    // The rewrite leaves the old paths in free pages until the file is rebuilt.
    const packed = new NodeSqlite.DatabaseSync(databaseOf(fixture));
    packed.exec("VACUUM");
    packed.close();
    NodeFS.mkdirSync(NodePath.dirname(tarball), { recursive: true });
    await step(fixture, "tar", "-czf", tarball, ".");
  } finally {
    await removeCheckout();
  }
};

/** A deployed commit's fixture, built and committed, and its entry at the end of the record. */
const addRelease = async (commit: string, date: string | undefined) => {
  const sha = git("rev-parse", "--verify", `${commit}^{commit}`);
  const tarball = NodePath.join(FIXTURES, `${short(sha)}.tar.gz`);
  if (!NodeFS.existsSync(tarball)) await buildFixture(sha, tarball);
  const record = readRecord();
  if (!record.some((one) => one.commit === sha)) {
    record.push({ commit: sha, date: date ?? new Date().toISOString().slice(0, 10) });
    NodeFS.writeFileSync(RECORD, `${JSON.stringify(record, null, 2)}\n`);
  }
  console.log(
    `${short(sha)}: fixture ${NodePath.relative(ROOT, tarball)} (${Math.round(NodeFS.statSync(tarball).size / 1024)} KB) and its entry in ops/kin/releases.json; commit both.`,
  );
};

/** Exits of kin-release-remote.sh (busy, can't fetch, install failed) and of ssh (no connection). */
const RUN_HERE_ON = new Set([75, 76, 77, 255]);
const BETWEEN =
  /@@kin-release-findings\n([\s\S]*?)\n@@kin-release-summary\n([\s\S]*?)\n@@kin-release-end/;

/** The remote run's output, teed to `log`, shown here up to its findings. */
export const streamRemote = (command: string, args: string[], logPath: string) =>
  new Promise<Ran>((resolve) => {
    const log = NodeFS.createWriteStream(logPath);
    let text = "";
    // Its own process group, as in `run`, so stopChildren's kill of -pid reaches it.
    const child = NodeChildProcess.spawn(command, args, {
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (child.pid !== undefined) children.add(child.pid);
    const take = (chunk: Buffer) => {
      text += chunk.toString();
      log.write(chunk);
      if (!BETWEEN.test(text) && !text.includes("@@kin-release-findings"))
        process.stdout.write(chunk);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("close", (exit) => {
      if (child.pid !== undefined) children.delete(child.pid);
      log.end(() => resolve({ code: exit ?? 255, output: text }));
    });
  });

/** A fixture tarball from the remote, in place of `fixture`. */
export const unpackFixture = (fixture: string, tarball: Buffer) => {
  NodeFS.rmSync(fixture, { recursive: true, force: true });
  // tar's -C changes into the folder; it doesn't make it.
  NodeFS.mkdirSync(NodePath.dirname(fixture), { recursive: true });
  return (
    NodeChildProcess.spawnSync("tar", ["-C", NodePath.dirname(fixture), "-xzf", "-"], {
      input: tarball,
    }).status === 0
  );
};

/** The check on KIN_RELEASE_REMOTE over ssh; undefined when it should run on this machine instead. */
const onRemote = async (
  args: Record<string, string | boolean | undefined>,
  argv: ReadonlyArray<string>,
): Promise<number | undefined> => {
  const host = process.env.KIN_RELEASE_REMOTE;
  if (host === undefined || host === "" || args.here) return undefined;
  const here = (why: string) => {
    console.log(`[release-check] ${host}: ${why}; running on this machine`);
    return undefined;
  };
  if (typeof args.against === "string" && NodeFS.existsSync(args.against))
    return here("--against names a file on this machine");
  if (git("status", "--porcelain", "--untracked-files=no") !== "")
    return here("this checkout has uncommitted changes");
  const passed = argv.filter(
    (arg, index) => arg !== "--here" && arg !== "--out" && argv[index - 1] !== "--out",
  );
  if (passed.some((arg) => !/^[\w.,:=/@+-]+$/.test(arg)))
    return here("an argument needs quoting over ssh");
  const reach = NodeChildProcess.spawnSync(
    "ssh",
    ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", host, "exit 0"],
    { stdio: "ignore", timeout: 30_000 },
  );
  if (reach.status !== 0) return here("not reachable");
  const sha = git("rev-parse", "HEAD");
  const out = NodePath.resolve(
    (args.out as string | undefined) ??
      NodePath.join(checkDir(), short(sha), args.full ? "full" : "quick"),
  );
  refuseLive(out);
  NodeFS.mkdirSync(out, { recursive: true });
  const command =
    process.env.KIN_RELEASE_REMOTE_COMMAND ?? "bash t3code/scripts/kin-release-remote.sh";
  const ssh = (remote: string, input?: Buffer) =>
    NodeChildProcess.spawnSync("ssh", ["-o", "BatchMode=yes", host, remote], {
      input,
      maxBuffer: 2 ** 31,
      timeout: 600_000,
    });
  const previous = readRecord()
    .filter((one) => one.commit !== sha)
    .at(-1)?.commit;
  if (args.full && previous !== undefined && NodeFS.existsSync(fixtureOf(previous))) {
    const tarball = NodeChildProcess.spawnSync(
      "tar",
      ["--no-xattrs", "-C", NodePath.dirname(fixtureOf(previous)), "-czf", "-", "fixture"],
      // macOS tar otherwise adds ._ AppleDouble files, which a fixture copy trips over.
      { maxBuffer: 2 ** 31, env: { ...process.env, COPYFILE_DISABLE: "1" } },
    ).stdout;
    if (ssh(`${command} --fixture-in ${previous}`, tarball).status !== 0)
      console.log(
        `[release-check] ${host}: couldn't take ${short(previous)}'s fixture; its migrate may skip`,
      );
  }
  console.log(`[release-check] running on ${host}; this machine takes over if it can't`);
  const { code, output } = await streamRemote(
    "ssh",
    [
      "-o",
      "BatchMode=yes",
      "-o",
      "ServerAliveInterval=30",
      host,
      [command, sha, ...passed].join(" "),
    ],
    NodePath.join(out, "remote.log"),
  );
  const found = BETWEEN.exec(output);
  if (RUN_HERE_ON.has(code) || found === null)
    return here(
      `its run ended without results (exit ${code}; see ${NodePath.join(out, "remote.log")})`,
    );
  NodeFS.writeFileSync(NodePath.join(out, "findings.json"), `${found[1]!}\n`);
  NodeFS.writeFileSync(NodePath.join(out, "summary.md"), `${found[2]!}\n`);
  console.log(`  ${NodePath.join(out, "summary.md")} (from ${host})`);
  if (args.full) {
    const fixture = ssh(`${command} --fixture-out ${sha}`);
    const unpacked = fixture.status === 0 && unpackFixture(fixtureOf(sha), fixture.stdout);
    if (!unpacked) console.log(`[release-check] ${host}: no fixture came back for ${short(sha)}`);
  }
  return code;
};

if (import.meta.main) {
  const { values } = NodeUtil.parseArgs({
    options: {
      quick: { type: "boolean" },
      full: { type: "boolean" },
      against: { type: "string" },
      out: { type: "string" },
      base: { type: "string" },
      only: { type: "string" },
      "keep-going": { type: "boolean" },
      "keep-traces": { type: "boolean" },
      "fuzz-time": { type: "string" },
      "lifecycle-workers": { type: "string" },
      here: { type: "boolean" },
      "mark-released": { type: "string" },
      from: { type: "string" },
      "add-release": { type: "string" },
      date: { type: "string" },
    },
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.on(signal, () => {
      stopChildren();
      for (const instance of [
        ...lifecycleInstances(lifecycleWorkersOf(values["lifecycle-workers"])),
        "release-connectors",
        "release-migrate",
        "lookbook",
      ])
        NodeChildProcess.spawnSync(
          process.execPath,
          [NodePath.join(ROOT, "scripts", "kin-verify.ts"), "--instance", instance, "down"],
          { stdio: "ignore" },
        );
      process.exit(130);
    });
  try {
    if (values["mark-released"]) markReleased(values["mark-released"], values.from);
    else if (values["add-release"]) await addRelease(values["add-release"], values.date);
    else {
      selectedStages(values.only, values.full ? "full" : "quick");
      process.exitCode = (await onRemote(values, process.argv.slice(2))) ?? (await check(values));
    }
  } catch (error) {
    console.error(`kin-release-check: ${(error as Error).message}`);
    process.exitCode = 2;
  }
}
