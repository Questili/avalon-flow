// oxlint-disable effecttsgo/node-builtin-import -- Drives the runner's real child process against a temporary log.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as HostProcess from "@t3tools/shared/HostProcess";
import { assert, describe, it } from "@effect/vitest";

import { summarizeUiFuzz } from "../verification/kin/ui/summarize.ts";
import {
  baselineOf,
  compare,
  completedStagesOf,
  didNotFinish,
  doctorFindings,
  exitOf,
  type Findings,
  finding,
  finished,
  firstError,
  gates,
  isBaselineEligible,
  lookbookFindings,
  modelFindings,
  notCheckedOf,
  readUiFuzzOutcome,
  releaseEntryFrom,
  releasesToMigrate,
  resolveAgainst,
  restoreDrill,
  rowsLost,
  run,
  selectedStages,
  type StageResult,
  staleMailbox,
  stagesOf,
  stopChildren,
  streamRemote,
  unpackFixture,
} from "./kin-release-check.ts";
import { markdown } from "./kin-release-check/report.ts";

const tempDir = (prefix: string) => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
const script = (path: string, body: string) => {
  NodeFS.writeFileSync(path, `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  return path;
};
const stage = (
  name: StageResult["stage"],
  status: StageResult["status"],
  note = "",
  extra: Partial<StageResult> = {},
): StageResult => ({
  stage: name,
  status,
  seconds: 0,
  note,
  complete: status === "pass",
  ...extra,
});
/** A run as check() finishes it: the mode's stages, the findings and what wasn't checked. */
const reportOf = (
  mode: Findings["mode"],
  stages: ReadonlyArray<StageResult>,
  findings: Array<ReturnType<typeof finding>> = [],
): Findings => {
  const notChecked = notCheckedOf(mode, stages);
  return {
    commit: "a".repeat(40),
    mode,
    base: "b",
    startedAt: "",
    finishedAt: "",
    stages: [...stages],
    findings,
    blockedProviderCalls: 0,
    modelTurns: 0,
    notChecked,
    partial: notChecked.length > 0,
  };
};

describe("kin release check", () => {
  it("gives the same failure the same fingerprint across runs, and a different one elsewhere", () => {
    const first = finding(
      "lifecycle",
      "run-all",
      "send-card-once",
      "-",
      'second confirm sent mail 2 times (expected "Card k3x9qa")',
    );
    const again = finding(
      "lifecycle",
      "run-all",
      "send-card-once",
      "-",
      'second confirm sent mail 3 times (expected "Card p0m2zz")',
    );
    assert.strictEqual(first.fingerprint, again.fingerprint);
    assert.notStrictEqual(
      first.fingerprint,
      finding("migrate", "lifecycle", "send-card-once", "-", first.message).fingerprint,
    );
    assert.notStrictEqual(
      finding("ui-fuzz", "property", "privacyMoney", "member", "violated").fingerprint,
      finding("ui-fuzz", "property", "privacyMoney", "lead", "violated").fingerprint,
    );
  });

  it("splits NEW, FIXED and STILL PRESENT, and never calls a stage that didn't run FIXED", () => {
    const kept = finding("models", "send", "SentOnce", "-", "rule broken");
    const gone = finding("properties", "teamView", "hides private", "-", "falsified");
    const fuzz = finding("ui-fuzz", "property", "noDeadControls", "owner", "violated");
    const fresh = finding("lifecycle", "run-all", "member-no-money", "-", "saw ₹47,200");
    const diff = compare([kept, fresh], [kept, gone, fuzz], ["models", "properties", "lifecycle"]);
    assert.deepStrictEqual(diff.new, [fresh]);
    assert.deepStrictEqual(diff.fixed, [gone]);
    assert.deepStrictEqual(diff.still, [kept]);
    assert.deepStrictEqual(diff.notChecked, [fuzz]);
  });

  it("credits nothing FIXED from a stage that stopped short of its result, and always fails on it", () => {
    const old = finding("ui-fuzz", "property", "noNotAvailable", "lead", "violated");
    const runner = didNotFinish("ui-fuzz", "runner", "bombadil", "-", "bombadil not found");
    const violated = finding("ui-fuzz", "property", "noDeadControls", "owner", "violated");
    assert.isFalse(finished([violated, runner]));
    assert.isTrue(finished([violated]));
    const uiFuzz = stage("ui-fuzz", "fail", "1 finding(s)", { complete: finished([runner]) });
    const report = reportOf("full", [uiFuzz], [runner]);
    const diff = compare(report.findings, [old, runner], []);
    assert.deepStrictEqual(diff.fixed, []);
    assert.deepStrictEqual(diff.notChecked, [old]);
    // Already in the baseline, a fuzz violation passes; a runner that never started never does.
    assert.isFalse(gates(violated, false));
    assert.isTrue(gates(runner, false));
    assert.strictEqual(exitOf(report, new Set([runner.fingerprint])), 1);
  });

  it("refuses --only with a name that is no stage, or none the mode runs, before doing any work", () => {
    assert.deepStrictEqual(selectedStages(undefined, "quick"), stagesOf("quick"));
    assert.deepStrictEqual(selectedStages("lifecycle,static", "quick"), ["static", "lifecycle"]);
    assert.throws(
      () => selectedStages("not-a-known-stage", "full"),
      /no stage named "not-a-known-stage"; the stages are static, models, .*lookbook/,
    );
    assert.throws(() => selectedStages("static,", "quick"), /no stage named ""/);
    assert.throws(() => selectedStages("migrate", "quick"), /runs none of these.*need --full/);
  });

  it("fails and says so when no stage ran to the end, and calls any gap partial with no deploy line", () => {
    const passed = (mode: Findings["mode"]) => stagesOf(mode).map((name) => stage(name, "pass"));
    const whole = reportOf("quick", passed("quick"));
    assert.isFalse(whole.partial);
    assert.strictEqual(exitOf(whole, new Set()), 0);
    assert.include(
      markdown(whole, { ...compare([], [], []), against: "x" }, 0),
      "Deploy this commit",
    );

    // A Mac-shaped full run (restore skipped off Linux, lookbook without an accepted set):
    // still partial in the summary with no deploy line, yet markable and usable as a baseline
    // for the stages it checked, with its unchecked stages recorded honestly.
    const macFull = reportOf(
      "full",
      stagesOf("full").map((name) =>
        name === "restore"
          ? stage(name, "skipped", "skipped: restore.sh needs Linux")
          : name === "lookbook"
            ? stage(name, "skipped", "no accepted look book at ~/.kin-lookbook/accepted")
            : stage(name, "pass"),
      ),
    );
    assert.isTrue(macFull.partial);
    assert.isTrue(isBaselineEligible(macFull));
    assert.deepStrictEqual(
      macFull.notChecked.map((one) => one.stage),
      ["restore", "lookbook"],
    );
    assert.notInclude(
      markdown(macFull, { ...compare([], [], completedStagesOf(macFull.stages)), against: "x" }, 0),
      "Deploy this commit",
    );
    const macEntry = releaseEntryFrom(macFull, macFull.commit, "findings.json");
    assert.isUndefined(macEntry.partial);
    assert.deepStrictEqual(
      macEntry.notChecked?.map((one) => one.stage),
      ["restore", "lookbook"],
    );
    assert.strictEqual(baselineOf([macEntry], "b".repeat(40)), macFull.commit);

    // --full --only restore on a Mac: the one stage picked skipped, so nothing was checked.
    const skipped = reportOf(
      "full",
      stagesOf("full").map((name) =>
        name === "restore"
          ? stage(name, "skipped", "skipped: restore.sh needs Linux")
          : stage(name, "not run", "not in --only"),
      ),
    );
    assert.isTrue(skipped.partial);
    assert.isFalse(isBaselineEligible(skipped));
    assert.strictEqual(exitOf(skipped, new Set()), 1);
    assert.throws(
      () => releaseEntryFrom(skipped, skipped.commit, "findings.json"),
      /no stage ran to the end/,
    );
    const said = markdown(skipped, { ...compare([], [], []), against: "x" }, 1);
    assert.include(said, "(full, partial)");
    assert.include(said, "Checked to the end: nothing.");
    assert.include(said, "Not checked: restore (skipped: restore.sh needs Linux).");
    assert.include(said, "Not checked: lookbook (not in --only).");
    assert.include(said, "nothing was checked");
    assert.notInclude(said, "Deploy this commit");

    // A subset that passed exits 0 but is no release: it says partial and offers no deploy.
    const subset = reportOf(
      "quick",
      passed("quick").map((one) =>
        one.stage === "static" ? one : stage(one.stage, "not run", "not in --only"),
      ),
    );
    assert.strictEqual(exitOf(subset, new Set()), 0);
    const subsetSaid = markdown(subset, { ...compare([], [], ["static"]), against: "x" }, 0);
    assert.include(subsetSaid, "(quick, partial)");
    assert.include(subsetSaid, "Partial run");
    assert.notInclude(subsetSaid, "Deploy this commit");

    // A stage that stopped short leaves that stage unchecked.
    const staticStopped = passed("quick").map((one) =>
      one.stage === "static"
        ? stage("static", "fail", "1 finding(s)", { complete: false })
        : one.stage === "models"
          ? stage("models", "not run", "stopped after static failed")
          : one,
    );
    assert.deepStrictEqual(
      notCheckedOf("quick", staticStopped).map((one) => one.stage),
      ["static", "models"],
    );
  });

  it("upgrades from the last three releases, fewer when fewer, never the commit under check", () => {
    const record = ["a1", "b2", "c3", "d4"].map((commit) => ({ commit, date: "2026-12-15" }));
    assert.deepStrictEqual(
      releasesToMigrate(record, "e5").map((one) => one.commit),
      ["b2", "c3", "d4"],
    );
    assert.deepStrictEqual(
      releasesToMigrate(record, "d4").map((one) => one.commit),
      ["a1", "b2", "c3"],
    );
    assert.deepStrictEqual(
      releasesToMigrate(record.slice(0, 1), "e5").map((one) => one.commit),
      ["a1"],
    );
  });

  it("compares with the last release a check recorded findings for, not one only added", () => {
    const record = [
      { commit: "a1", date: "2026-11-16", mode: "full" as const, findings: [] },
      { commit: "b2", date: "2026-12-15" },
    ];
    assert.strictEqual(baselineOf(record, "c3"), "a1");
    assert.strictEqual(baselineOf(record.slice(1), "c3"), undefined);
  });

  it("names each table that lost rows or went, except one a migration is declared to trim", () => {
    const before = { kin_tasks: 4, kin_wakeups: 2, kin_notes: 3, kin_old: 1 };
    const after = { kin_tasks: 4, kin_wakeups: 1, kin_notes: 5 };
    assert.deepStrictEqual(rowsLost(before, after, []), [
      "kin_wakeups: 2 rows before, 1 after",
      "kin_old: 1 rows before, table gone after",
    ]);
    assert.deepStrictEqual(rowsLost(before, after, ["kin_wakeups", "kin_old"]), []);
  });

  it("finds the mailbox an upgraded build asks the owner to sign in again", () => {
    assert.strictEqual(
      staleMailbox(
        'FAIL send-card-once: kin_connection_call: error: {"message":"hello@ambermill.example was signed in before Avalon Flow could send. The owner can sign in again in Settings to allow sending."}',
      ),
      "hello@ambermill.example",
    );
    assert.isUndefined(staleMailbox("ok   send-card-once: one Confirm sent one mail"));
  });

  it("fails on any deterministic finding, and on a fuzz finding only when it is NEW", () => {
    const model = finding("models", "send", "SentOnce", "-", "rule broken");
    const fuzz = finding("ui-fuzz", "property", "noDeadControls", "owner", "violated");
    assert.isTrue(gates(model, false));
    assert.isTrue(gates(fuzz, true));
    assert.isFalse(gates(fuzz, false));
  });

  it("names a refused start by its error, not by a stack frame that moves with the checkout", () => {
    const output = [
      "[12:48:55.321] ERROR (#2): MigrationError: This database's migration history would skip required schema migrations: 70_PeerLinks (recorded: SiteLocalMigration).",
      "    at server.runDefaultServerCommand (file:///Users/a/worktrees/x/node_modules/effect/dist/cli/internal/command.js:12:9)",
      "kin-verify: dev server exited during start.",
    ].join("\n");
    assert.match(
      firstError(output),
      /^MigrationError: This database's migration history would skip/,
    );
  });

  it("runs every lifecycle script: run-all's list is the scripts folder, less the six that aren't", () => {
    const dir = NodePath.resolve(import.meta.dirname, "../.agents/skills/verify-kin/scripts");
    // github-events drove a shell that skipped the session rules; connector-journeys has its own stage.
    const notLifecycle = [
      "lib",
      "run-all",
      "card-gallery",
      "connector-journeys",
      "provider-conformance",
      "github-events",
    ];
    const files = NodeFS.readdirSync(dir)
      .filter((file) => file.endsWith(".sh"))
      .map((file) => file.slice(0, -3))
      .filter((name) => !notLifecycle.includes(name));
    const listed = NodeChildProcess.execFileSync(
      "bash",
      [NodePath.join(dir, "run-all.sh"), "--list"],
      {
        encoding: "utf8",
      },
    )
      .trim()
      .split("\n");
    assert.deepStrictEqual(listed.toSorted(), files.toSorted());
  });

  it("keeps model failures but cannot credit an unchecked rule as fixed", () => {
    const failed = "FAIL  RuleA: counterexample";
    assert.isTrue(finished(modelFindings("send", { code: 1, output: failed })));
    const found = modelFindings("send", {
      code: 1,
      output: failed + "\nERROR RuleB: TLC could not check it.",
    });
    const prior = finding("models", "send", "RuleB", "-", "rule broken");
    assert.deepStrictEqual(found[0], finding("models", "send", "RuleA", "-", "rule broken"));
    assert.deepStrictEqual(compare(found, [prior], finished(found) ? ["models"] : []).notChecked, [
      prior,
    ]);
  });

  it("distinguishes a crashed doctor from the expected migration commit mismatch", () => {
    assert.deepStrictEqual(
      doctorFindings("from a", { code: 1, output: "- started on a, checkout is now b" }),
      [],
    );
    assert.isFalse(finished(doctorFindings("from a", { code: 1, output: "doctor: not running" })));
  });

  it("rejects an explicit partial findings file while accepting an environment skip", () => {
    const dir = tempDir("kin-against-");
    try {
      const file = NodePath.join(dir, "findings.json");
      const report = (status: "not run" | "skipped") =>
        reportOf(
          "full",
          stagesOf("full").map((name) =>
            name === "restore" ? stage(name, status) : stage(name, "pass"),
          ),
        );
      NodeFS.writeFileSync(file, JSON.stringify(report("skipped")));
      assert.deepStrictEqual(resolveAgainst(file, "b", []).notChecked, ["restore"]);
      NodeFS.writeFileSync(file, JSON.stringify(report("not run")));
      assert.throws(() => resolveAgainst(file, "b", []), /partial/);
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects an explicit partial release commit", () => {
    const commit = NodeChildProcess.execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
    const entry = { commit, date: "2026-11-16", findings: [] };
    assert.throws(() => resolveAgainst("HEAD", "b", [{ ...entry, partial: true }]), /partial/);
    assert.deepStrictEqual(resolveAgainst("HEAD", "b", [entry]).findings, []);
  });

  it("makes each look book screen that changed, is new, is missing or wasn't captured a finding", () => {
    const captured = [
      "captured 41 screens of 31f384d14f in 540 s at /tmp/lookbook/new",
      "could not capture money (narrow): Timeout waiting for the Money place",
    ].join("\n");
    const compared = [
      "same 38 · changed 1 · new 1 · missing 1 · /tmp/lookbook/compare/index.html",
      "changed\ttasks-wide.png",
      "new\tclients-narrow.png",
      "missing\tdocs-wide.png",
    ].join("\n");
    assert.deepStrictEqual(
      lookbookFindings(captured, compared).map((one) => [one.check, one.step]),
      [
        ["capture", "money (narrow)"],
        ["changed", "tasks-wide.png"],
        ["new", "clients-narrow.png"],
        ["missing", "docs-wide.png"],
      ],
    );
    assert.isTrue(finished(lookbookFindings("", compared, 1)));
    assert.isFalse(finished(lookbookFindings("", "comparison crashed", 1)));
    assert.deepStrictEqual(lookbookFindings("captured 41 screens", "same 41 · changed 0"), []);
  });

  it("records a program that can't start as a failed command instead of crashing the check", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-release-run-"));
    try {
      const ran = await run(NodePath.join(dir, "stage.log"), "kin-release-no-such-program", []);
      assert.strictEqual(ran.code, 127);
      assert.include(ran.output, "ENOENT");
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });

  // restore.sh and backup.sh need GNU tools; on another platform the stage says it skipped.
  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "restores a backup into an empty home, and fails on a missing blob, a cut database or a lost attachment",
    async () => {
      const dir = tempDir("kin-release-restore-test-");
      try {
        const said = async (breakWith?: string) => {
          const found = await restoreDrill(NodePath.join(dir, "restore.log"), breakWith);
          assert.isArray(found);
          return (found as ReadonlyArray<{ check: string; step: string; message: string }>).map(
            (one) => `${one.check} ${one.step}: ${one.message}`,
          );
        };
        assert.deepStrictEqual(await said(), []);
        assert.deepStrictEqual(await said("blob"), [
          "restore.sh refused: a file or memory blob in the backup is missing or damaged.",
        ]);
        assert.deepStrictEqual(await said("db"), [
          "restore.sh refused: backup does not contain an Avalon Flow database.",
        ]);
        assert.deepStrictEqual(await said("attachment"), [
          "files userdata/attachments/att-test-1.pdf: missing",
        ]);
        assert.match(String(await restoreDrill("", "", "darwin")), /^skipped: .*not darwin/);
      } finally {
        NodeFS.rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it("unpacks a remote run's fixture when this machine has no folder for the commit yet", () => {
    const dir = tempDir("kin-release-fixture-");
    try {
      NodeFS.mkdirSync(NodePath.join(dir, "from", "fixture"), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(dir, "from", "fixture", "statev2.sqlite"), "company");
      const tarball = NodeChildProcess.spawnSync("tar", [
        "-C",
        NodePath.join(dir, "from"),
        "-czf",
        "-",
        "fixture",
      ]).stdout;
      const fixture = NodePath.join(dir, "checks", "abcdef123456", "fixture");
      assert.isTrue(unpackFixture(fixture, tarball));
      assert.strictEqual(
        NodeFS.readFileSync(NodePath.join(fixture, "statev2.sqlite"), "utf8"),
        "company",
      );
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("stops the ssh run with the other children when the check is cancelled", async () => {
    const dir = tempDir("kin-release-ssh-");
    try {
      const never = NodePath.join(dir, "never");
      NodeChildProcess.spawnSync("mkfifo", [never]);
      // Blocks until someone writes, which nobody does: only a kill ends it.
      const ssh = script(
        NodePath.join(dir, "ssh"),
        `echo $$ > "${dir}/pid"; read -r line < "${never}"`,
      );
      const ran = streamRemote(ssh, [], NodePath.join(dir, "remote.log"));
      stopChildren();
      assert.notStrictEqual((await ran).code, 0);
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a second remote run is busy while the first is still taking the lock, and reclaims a dead one", async () => {
    const dir = tempDir("kin-release-lock-");
    try {
      NodeFS.mkdirSync(NodePath.join(dir, "scripts"));
      NodeFS.copyFileSync(
        NodePath.join(import.meta.dirname, "kin-release-remote.sh"),
        NodePath.join(dir, "scripts", "kin-release-remote.sh"),
      );
      const bin = NodePath.join(dir, "bin");
      NodeFS.mkdirSync(bin);
      const held = NodePath.join(dir, "held");
      const go = NodePath.join(dir, "go");
      NodeChildProcess.spawnSync("mkfifo", [held, go]);
      // The first run to take the lock stops right after the step that takes it, before anything else.
      const pausing = (tool: string) =>
        script(
          NodePath.join(bin, tool),
          [
            `/bin/${tool} "$@" || exit $?`,
            `if [[ "\${@: -1}" == *release-check* && ! -e "${dir}/paused" ]]; then`,
            `  touch "${dir}/paused"; echo held > "${held}"; read -r line < "${go}"`,
            "fi",
          ].join("\n"),
        );
      pausing("mkdir");
      pausing("ln");
      // Past the lock a run fetches; this one says so and stops.
      script(NodePath.join(bin, "git"), 'echo "entered $$"; exit 1');
      const env = {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        KIN_RELEASE_CHECK_DIR: dir,
      };
      const remote = NodePath.join(dir, "scripts", "kin-release-remote.sh");
      const first = new Promise<number | null>((resolve) => {
        const child = NodeChildProcess.spawn("bash", [remote, "abc123"], { env, stdio: "ignore" });
        child.on("close", resolve);
      });
      NodeFS.readFileSync(held);
      const second = NodeChildProcess.spawnSync("bash", [remote, "abc123"], {
        env,
        encoding: "utf8",
      });
      assert.strictEqual(second.status, 75, second.stdout);
      assert.include(second.stdout, "busy");
      NodeFS.writeFileSync(go, "go\n");
      assert.strictEqual(await first, 76);
      // An owner that is gone leaves its lock behind; the next run takes it over.
      const gone = NodeChildProcess.spawnSync("bash", ["-c", "echo $$"], { encoding: "utf8" });
      NodeFS.symlinkSync(gone.stdout.trim(), NodePath.join(dir, ".t3", "release-check.pid"));
      const third = NodeChildProcess.spawnSync("bash", [remote, "abc123"], {
        env,
        encoding: "utf8",
      });
      assert.strictEqual(third.status, 76, third.stdout);
      assert.include(third.stdout, "entered");
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("never trusts empty or stale ui-fuzz role summaries even on exit zero", () => {
    const dir = tempDir("kin-ui-stale-");
    try {
      const roles = ["owner", "member", "lead", "coowner"];
      for (const role of roles) {
        const path = NodePath.join(dir, role, "trace");
        NodeFS.mkdirSync(path, { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(path, "trace.jsonl"),
          JSON.stringify({
            action: "Click",
            state: { url: "http://localhost/home" },
            violations: [],
          }) + "\n",
        );
      }
      NodeFS.writeFileSync(
        NodePath.join(dir, "run.json"),
        JSON.stringify({
          summary: Object.fromEntries(roles.map((role) => [role, { exit: 0, modelTurns: 0 }])),
        }),
      );
      const { summary } = summarizeUiFuzz(dir, { roles, quiet: true });
      NodeFS.writeFileSync(
        NodePath.join(dir, "summary.json"),
        JSON.stringify({
          owner: {},
          member: { ...summary.member, violations: { old: { count: 1, first: 0 } } },
          lead: { ...summary.lead, actions: 2 },
          coowner: summary.coowner,
        }),
      );
      const { findings } = readUiFuzzOutcome({ out: dir, roles });
      assert.deepStrictEqual(
        findings.map((one) => [one.role, one.check]),
        [
          ["owner", "summary"],
          ["member", "summary"],
          ["lead", "summary"],
        ],
      );
      assert.isFalse(finished(findings));
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("marks ui-fuzz unfinished on missing or empty traces, finishes on real traces, and decodes single-file traces", () => {
    const roles = ["owner", "coowner", "lead", "member"] as const;
    const writeRunJson = (dir: string, exits: Record<string, number>) => {
      NodeFS.writeFileSync(
        NodePath.join(dir, "run.json"),
        JSON.stringify({
          people: {},
          summary: Object.fromEntries(
            roles.map((role) => [role, { exit: exits[role] ?? 0, seconds: 120, modelTurns: 0 }]),
          ),
        }),
      );
    };
    const sampleTrace = (violation?: string) =>
      [
        JSON.stringify({
          action: null,
          state: { url: "http://localhost:3773/kin/org/t/home" },
          violations: [],
        }),
        JSON.stringify({
          action: "Click",
          state: { url: "http://localhost:3773/kin/org/t/work" },
          violations: violation ? [{ name: violation }] : [],
        }),
      ].join("\n") + "\n";

    // (a) Four roles exit 2 with no trace files: must NOT finish, pass, or credit old UI findings FIXED.
    const noTraces = tempDir("kin-ui-no-traces-");
    try {
      for (const role of roles) NodeFS.mkdirSync(NodePath.join(noTraces, role));
      writeRunJson(noTraces, { owner: 2, coowner: 2, lead: 2, member: 2 });
      const cli = NodeChildProcess.spawnSync(
        process.execPath,
        [
          NodePath.resolve(import.meta.dirname, "../verification/kin/ui/summarize.ts"),
          noTraces,
          "--roles",
          roles.join(","),
        ],
        { encoding: "utf8" },
      );
      assert.strictEqual(cli.status, 1, cli.stdout + cli.stderr);
      const outcome = readUiFuzzOutcome({ out: noTraces, roles });
      assert.isFalse(finished(outcome.findings));
      assert.strictEqual(outcome.findings.length, 4);
      const priorUi = finding("ui-fuzz", "property", "noSheetOnSheet", "owner", "violated");
      const stages = stagesOf("full").map((name) =>
        name === "ui-fuzz"
          ? stage(name, "fail", `${outcome.findings.length} finding(s)`, {
              complete: finished(outcome.findings),
            })
          : stage(name, "pass"),
      );
      const report = reportOf("full", stages, outcome.findings);
      assert.isTrue(report.partial);
      assert.deepStrictEqual(
        report.notChecked.map((one) => one.stage),
        ["ui-fuzz"],
      );
      const diff = compare(report.findings, [priorUi], completedStagesOf(report.stages));
      assert.deepStrictEqual(diff.fixed, []);
      assert.deepStrictEqual(diff.notChecked, [priorUi]);
      assert.strictEqual(exitOf(report, new Set()), 1);
      assert.notInclude(markdown(report, { ...diff, against: "prev" }, 1), "Deploy this commit");
    } finally {
      NodeFS.rmSync(noTraces, { recursive: true, force: true });
    }

    // (b) One role with an empty trace: must NOT finish.
    const emptyOne = tempDir("kin-ui-empty-trace-");
    try {
      for (const role of roles) {
        const traceDir = NodePath.join(emptyOne, role, "trace");
        NodeFS.mkdirSync(traceDir, { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(traceDir, "trace.jsonl"),
          role === "member" ? "" : sampleTrace(),
        );
      }
      writeRunJson(emptyOne, { owner: 0, coowner: 0, lead: 0, member: 0 });
      const { summary, problems } = summarizeUiFuzz(emptyOne, { roles, quiet: true });
      assert.isUndefined(summary.member);
      assert.strictEqual(problems.member, "empty trace");
      const outcome = readUiFuzzOutcome({ out: emptyOne, roles });
      assert.isFalse(finished(outcome.findings));
      assert.deepStrictEqual(
        outcome.findings.map((one) => one.role),
        ["member"],
      );
    } finally {
      NodeFS.rmSync(emptyOne, { recursive: true, force: true });
    }

    // (c) Four roles with real small traces: clean exit 0 finishes, and exit 2 WITH a trace violation
    // finishes with a property finding that honours the existing baseline policy.
    const realTraces = tempDir("kin-ui-real-traces-");
    try {
      for (const role of roles) {
        const traceDir = NodePath.join(realTraces, role, "trace");
        NodeFS.mkdirSync(traceDir, { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(traceDir, "trace.jsonl"),
          role === "lead" ? sampleTrace("enabledNeverRefused") : sampleTrace(),
        );
      }
      writeRunJson(realTraces, { owner: 0, coowner: 0, lead: 2, member: 0 });
      const { summary, problems } = summarizeUiFuzz(realTraces, { roles, quiet: true });
      assert.deepStrictEqual(problems, {});
      assert.strictEqual(summary.owner?.actions, 1);
      assert.strictEqual(summary.lead?.violations.enabledNeverRefused?.count, 1);
      const outcome = readUiFuzzOutcome({ out: realTraces, roles });
      assert.isTrue(finished(outcome.findings));
      assert.deepStrictEqual(
        outcome.findings.map((one) => `${one.role}:${one.check}:${one.step}`),
        ["lead:property:enabledNeverRefused"],
      );
      assert.isFalse(gates(outcome.findings[0]!, false));
      assert.isTrue(gates(outcome.findings[0]!, true));
    } finally {
      NodeFS.rmSync(realTraces, { recursive: true, force: true });
    }

    // Bombadil 0.8+ single-file binary trace at `<role>/trace` decoded via `bombadil trace <file> --json`.
    const singleFile = tempDir("kin-ui-single-file-");
    try {
      const fakeBombadil = script(
        NodePath.join(singleFile, "bombadil"),
        [
          'if [ "$1" = "trace" ] && [ "$3" = "--json" ]; then',
          `  printf '%s\\n' '${JSON.stringify({ index: 0, metadata: { action: null, state: { url: "http://localhost:3773/kin/org/t/home" }, violations: [] } })}'`,
          `  printf '%s\\n' '${JSON.stringify({ index: 1, metadata: { action: "Click", state: { url: "http://localhost:3773/kin/org/t/work" }, violations: [] } })}'`,
          "  exit 0",
          "fi",
          "exit 1",
        ].join("\n"),
      );
      for (const role of roles) {
        NodeFS.mkdirSync(NodePath.join(singleFile, role));
        NodeFS.writeFileSync(
          NodePath.join(singleFile, role, "trace"),
          Buffer.from([0x00, 0x42, 0x4f, 0x4d, 0x42]),
        );
      }
      writeRunJson(singleFile, { owner: 0, coowner: 0, lead: 0, member: 0 });
      const { summary, problems } = summarizeUiFuzz(singleFile, {
        roles,
        bombadil: fakeBombadil,
        quiet: true,
      });
      assert.deepStrictEqual(problems, {});
      assert.strictEqual(summary.owner?.states, 2);
      assert.strictEqual(summary.owner?.actions, 1);
      const outcome = readUiFuzzOutcome({ out: singleFile, roles, bombadil: fakeBombadil });
      assert.isTrue(finished(outcome.findings));
      assert.deepStrictEqual(outcome.findings, []);

      // Corrupt/undecodable binary trace is never trusted even if summary.json claims states > 0.
      const brokenBombadil = script(NodePath.join(singleFile, "bad-bombadil"), "exit 1");
      const untrusted = readUiFuzzOutcome({ out: singleFile, roles, bombadil: brokenBombadil });
      assert.isFalse(finished(untrusted.findings));
      assert.strictEqual(untrusted.findings.length, 4);
    } finally {
      NodeFS.rmSync(singleFile, { recursive: true, force: true });
    }

    // (2a) Zero-action walk (only initial action:null state) must NOT pass.
    const zeroActions = tempDir("kin-ui-zero-actions-");
    try {
      for (const role of roles) {
        const traceDir = NodePath.join(zeroActions, role, "trace");
        NodeFS.mkdirSync(traceDir, { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(traceDir, "trace.jsonl"),
          `${JSON.stringify({ action: null, state: { url: "http://localhost:3773/kin/org/t/home" }, violations: [] })}\n`,
        );
      }
      writeRunJson(zeroActions, { owner: 0, coowner: 0, lead: 0, member: 0 });
      const { summary, problems } = summarizeUiFuzz(zeroActions, { roles, quiet: true });
      assert.deepStrictEqual(summary, {});
      assert.strictEqual(problems.owner, "no actions recorded");
      const outcome = readUiFuzzOutcome({ out: zeroActions, roles });
      assert.isFalse(finished(outcome.findings));
      assert.strictEqual(outcome.findings.length, 4);
    } finally {
      NodeFS.rmSync(zeroActions, { recursive: true, force: true });
    }

    // (2b) Malformed/changed trace line shape fails loudly as unreadable instead of dropping violations.
    const badShape = tempDir("kin-ui-bad-shape-");
    try {
      for (const role of roles) {
        const traceDir = NodePath.join(badShape, role, "trace");
        NodeFS.mkdirSync(traceDir, { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(traceDir, "trace.jsonl"),
          `${JSON.stringify({ step: "Click", state: { url: "http://localhost:3773/kin/org/t/home" }, failures: [{ name: "privacyMoney" }] })}\n`,
        );
      }
      writeRunJson(badShape, { owner: 0, coowner: 0, lead: 0, member: 0 });
      const { summary, problems } = summarizeUiFuzz(badShape, { roles, quiet: true });
      assert.deepStrictEqual(summary, {});
      assert.match(problems.owner ?? "", /no action field/);
      const outcome = readUiFuzzOutcome({ out: badShape, roles });
      assert.isFalse(finished(outcome.findings));
      assert.strictEqual(outcome.findings.length, 4);
    } finally {
      NodeFS.rmSync(badShape, { recursive: true, force: true });
    }

    // (2d) Non-zero runner exit alongside a property finding is still reported as unfinished.
    const runnerFailed = tempDir("kin-ui-runner-failed-");
    try {
      for (const role of roles) {
        const traceDir = NodePath.join(runnerFailed, role, "trace");
        NodeFS.mkdirSync(traceDir, { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(traceDir, "trace.jsonl"),
          role === "lead" ? sampleTrace("enabledNeverRefused") : sampleTrace(),
        );
      }
      writeRunJson(runnerFailed, { owner: 0, coowner: 0, lead: 2, member: 0 });
      summarizeUiFuzz(runnerFailed, { roles, quiet: true });
      const outcome = readUiFuzzOutcome({
        out: runnerFailed,
        roles,
        code: 1,
        output: "runner crashed after walk",
      });
      assert.isFalse(finished(outcome.findings));
      assert.deepStrictEqual(
        outcome.findings.map((one) => `${one.check}:${one.step}:${one.role}`),
        ["property:enabledNeverRefused:lead", "runner:run:-"],
      );
    } finally {
      NodeFS.rmSync(runnerFailed, { recursive: true, force: true });
    }

    // (g) Clean trace with exit 2 and a stale violation left in summary.json must fail unfinished
    //     and never invent a violation from summary.json alone.
    const staleSummaryDir = tempDir("kin-ui-fuzz-stale-summary-");
    try {
      for (const role of roles) {
        const traceDir = NodePath.join(staleSummaryDir, role, "trace");
        NodeFS.mkdirSync(traceDir, { recursive: true });
        NodeFS.writeFileSync(NodePath.join(traceDir, "trace.jsonl"), sampleTrace());
      }
      writeRunJson(staleSummaryDir, { owner: 0, coowner: 0, lead: 0, member: 2 });
      const { summary } = summarizeUiFuzz(staleSummaryDir, { roles, quiet: true });
      NodeFS.writeFileSync(
        NodePath.join(staleSummaryDir, "summary.json"),
        JSON.stringify({
          ...summary,
          member: { ...summary.member, violations: { noSheetOnSheet: 1 } },
        }),
      );
      const outcome = readUiFuzzOutcome({ out: staleSummaryDir, roles });
      assert.isFalse(finished(outcome.findings));
      assert.deepStrictEqual(
        outcome.findings.map((one) => `${one.check}:${one.step}:${one.role}`),
        ["summary:read:member", "bombadil:run:member"],
      );
    } finally {
      NodeFS.rmSync(staleSummaryDir, { recursive: true, force: true });
    }

    // (h) Missing summary.json still reports the trace's real violations alongside the missing-summary error.
    const noSummaryWithViolation = tempDir("kin-ui-no-summary-violation-");
    try {
      for (const role of roles) {
        const traceDir = NodePath.join(noSummaryWithViolation, role, "trace");
        NodeFS.mkdirSync(traceDir, { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(traceDir, "trace.jsonl"),
          role === "owner" ? sampleTrace("noSheetOnSheet") : sampleTrace(),
        );
      }
      writeRunJson(noSummaryWithViolation, { owner: 2, coowner: 0, lead: 0, member: 0 });
      const outcome = readUiFuzzOutcome({ out: noSummaryWithViolation, roles });
      assert.isFalse(finished(outcome.findings));
      assert.deepStrictEqual(
        outcome.findings.map((one) => `${one.check}:${one.step}:${one.role}`),
        ["runner:summary.json:-", "property:noSheetOnSheet:owner"],
      );
    } finally {
      NodeFS.rmSync(noSummaryWithViolation, { recursive: true, force: true });
    }
  });

  it("keeps models completion honest and marks Mac-shaped releases without accepting crashed baselines", () => {
    const priorModel = finding("models", "send", "SentOnce", "-", "rule broken");
    const newModel = finding("models", "reply", "SingleReply", "-", "rule broken");
    // Static-only run keeps prior model findings NOT CHECKED.
    const staticOnly = stagesOf("quick").map((name) =>
      name === "static" ? stage(name, "pass") : stage(name, "not run", "not in --only"),
    );
    assert.deepStrictEqual(compare([], [priorModel], completedStagesOf(staticOnly)).fixed, []);
    assert.deepStrictEqual(compare([], [priorModel], completedStagesOf(staticOnly)).notChecked, [
      priorModel,
    ]);

    // A models stage that did not finish (missing Java / crash) never credits prior findings FIXED.
    const unfinishedModels = stagesOf("quick").map((name) =>
      name === "models"
        ? stage(name, "fail", "1 finding(s)", { complete: false })
        : stage(name, "pass"),
    );
    assert.notInclude(completedStagesOf(unfinishedModels), "models");
    assert.deepStrictEqual(
      compare([], [priorModel], completedStagesOf(unfinishedModels)).fixed,
      [],
    );
    assert.deepStrictEqual(
      compare([], [priorModel], completedStagesOf(unfinishedModels)).notChecked,
      [priorModel],
    );

    // A models stage that ran to completion and found another broken rule still credits the fixed one.
    const completedWithFinding = stagesOf("quick").map((name) =>
      name === "models"
        ? stage(name, "fail", "1 finding(s)", { complete: true })
        : stage(name, "pass"),
    );
    assert.include(completedStagesOf(completedWithFinding), "models");
    const modelDiff = compare([newModel], [priorModel], completedStagesOf(completedWithFinding));
    assert.deepStrictEqual(modelDiff.new, [newModel]);
    assert.deepStrictEqual(modelDiff.fixed, [priorModel]);
    assert.deepStrictEqual(modelDiff.notChecked, []);

    // A stage unchecked in the baseline never credits FIXED on a later run either.
    const priorRestore = finding("restore", "database", "integrity_check", "-", "corrupt");
    const againstUnchecked = compare([], [priorRestore], ["restore"], ["restore"]);
    assert.deepStrictEqual(againstUnchecked.fixed, []);
    assert.deepStrictEqual(againstUnchecked.notChecked, [priorRestore]);

    // A crashed-stage run is recorded with partial: true so the owner stays unblocked,
    // and baselineOf skips it so it never replaces the baseline.
    const crashedReport = reportOf(
      "full",
      stagesOf("full").map((name) =>
        name === "ui-fuzz"
          ? stage(name, "fail", "1 finding(s)", { complete: false })
          : stage(name, "pass"),
      ),
      [didNotFinish("ui-fuzz", "runner", "crash", "-", "crashed")],
    );
    assert.isFalse(isBaselineEligible(crashedReport));
    const crashedEntry = releaseEntryFrom(crashedReport, crashedReport.commit, "findings.json");
    assert.isTrue(crashedEntry.partial);
    assert.deepStrictEqual(
      crashedEntry.notChecked?.map((one) => one.stage),
      ["ui-fuzz"],
    );

    const record = [
      { commit: "a1", date: "2026-11-16", mode: "full" as const, findings: [priorModel] },
      crashedEntry,
    ];
    assert.strictEqual(baselineOf(record, "c3"), "a1");

    // Subset (--only) runs are also marked partial (not a baseline), while complete runs stay clean.
    const subsetReport = reportOf(
      "full",
      stagesOf("full").map((name) =>
        name === "static" ? stage(name, "pass") : stage(name, "not run", "not in --only"),
      ),
    );
    assert.isTrue(releaseEntryFrom(subsetReport, subsetReport.commit, "findings.json").partial);

    const completeReport = reportOf(
      "quick",
      stagesOf("quick").map((name) => stage(name, "pass")),
    );
    const entry = releaseEntryFrom(completeReport, completeReport.commit, "findings.json");
    assert.strictEqual(entry.commit, completeReport.commit);
    assert.isUndefined(entry.partial);
    assert.isUndefined(entry.notChecked);
  });
});
