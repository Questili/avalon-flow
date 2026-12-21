// oxlint-disable effecttsgo/node-builtin-import -- launches a child against a temporary checkout.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it, afterAll } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import {
  checkRulesWith,
  ciModelJobs,
  MODEL_COVERS,
  modelsFor,
  modelsToReconfirm,
  resolveRules,
} from "./kin-model.ts";
import { decide, readWorkspace } from "../.github/scripts/ci-changes.cjs";
import { kinChangedChecks, kinTests, kinTreeTests } from "./check-changed.kin.ts";
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";
import { expect } from "vite-plus/test";
import * as Option from "effect/Option";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { comparisonBase } from "./check-changed.ts";

it.each([
  [
    "apps/server/src/kin/persistence/migrations/K203_Watches.ts",
    ["leaver", "budgets", "wire", "kinTree", "serverTree", "migrations"],
  ],
  [
    "apps/server/src/kin/persistence/KinMigrations.ts",
    ["leaver", "budgets", "wire", "kinTree", "serverTree"],
  ],
  ["apps/server/src/kin/work/mcp/docTools.ts", ["budgets", "wire", "kinTree", "serverTree"]],
  ["apps/server/src/kin/work/leadWork.ts", ["budgets", "wire", "kinTree", "serverTree"]],
  ["apps/server/src/kin/mcp/agentContextBudget.json", ["budgets", "wire", "kinTree", "serverTree"]],
  ["apps/server/src/mcp/toolkits/thread/tools.ts", ["budgets", "seats", "serverTree", "toolkits"]],
  ["apps/server/src/kin/mcp/KinToolGate.ts", ["budgets", "wire", "seats", "kinTree", "serverTree"]],
  [
    "apps/server/src/kin/lead/AgentSession.ts",
    ["budgets", "wire", "seats", "kinTree", "serverTree"],
  ],
  ["apps/server/src/kin/lead/t3Calls.ts", ["budgets", "wire", "seats", "kinTree", "serverTree"]],
  [
    "apps/server/src/kin/lead/turn/providers/acp.ts",
    ["budgets", "wire", "seats", "kinTree", "serverTree"],
  ],
  [
    "apps/server/src/kin/lead/turn/providers/acp.testkit.ts",
    ["budgets", "wire", "seats", "kinTree", "serverTree"],
  ],
  ["packages/provider-acp/src/server/adapter.ts", ["seats"]],
  ["apps/server/src/provider/ProviderSessionManager.ts", ["seats", "serverTree"]],
  ["packages/contracts/src/kinChat.ts", ["budgets", "wire"]],
  ["packages/contracts/src/kinRpcs.ts", ["budgets", "wire", "rpc"]],
  ["evals/mcp-tool-use/cases/kin-fixture.ndjson", ["pattern", "case"]],
  ["packages/shared/src/kinVisual.ts", ["budgets"]],
  ["apps/web/src/components/sidebar/SidebarThreadRow.tsx", ["client", "web"]],
  [
    "apps/mobile/src/features/chats/widgets/KinVisual.tsx",
    ["phone", "coverage", "mobile", "chats", "chatCards"],
  ],
  ["packages/client-runtime/src/mcpApps/host.ts", ["phone", "client"]],
  ["apps/server/src/kin/people/leaver.test.ts", ["wire", "kinTree", "serverTree"]],
  [
    "apps/server/src/kin/lead/instructions.ts",
    ["budgets", "wire", "instructions", "kinTree", "serverTree"],
  ],
  [
    "apps/server/src/kin/agentWorkLimits.ts",
    ["budgets", "wire", "limits", "kinTree", "serverTree"],
  ],
  [
    "packages/client-runtime/src/kin/kinOutbox.ts",
    ["phone", "wire", "outboxMobile", "client", "places"],
  ],
] as const)("runs cross-file checks for %s", (file, checks) => {
  const tests = {
    coverage: [
      "apps/server/src/kin/work/counted.test.ts",
      "apps/server/src/kin/featureMap/featureMap.test.ts",
    ],
    wire: [
      "apps/server/src/kin/wireBudget.test.ts",
      "apps/server/src/kin/work/counted.test.ts",
      "apps/server/src/kin/featureMap/featureMap.test.ts",
      "evals/mcp-tool-use/kin-checks.test.ts",
    ],
    rpc: ["apps/server/src/kin/tasksKey/reach.test.ts", "apps/server/src/kin/rpcAccess.test.ts"],
    pattern: ["evals/mcp-tool-use/pattern.test.ts"],
    case: ["evals/mcp-tool-use/kin-checks.test.ts"],
    leaver: ["apps/server/src/kin/people/leaver.test.ts"],
    phone: [
      "apps/mobile/src/features/chats/contract/mcpAppWebView.kin-contract.test.ts",
      "apps/mobile/src/features/chats/widgets/kinVisualMessage.test.ts",
    ],
    budgets: [
      "apps/server/src/kin/lead/deferredTools.test.ts",
      "apps/server/src/kin/mcp/layer.test.ts",
    ],
    instructions: [
      "apps/server/src/kin/lead/LeadPrompt.test.ts",
      "apps/server/src/kin/lead/LeadPrompt.budget.test.ts",
    ],
    limits: [
      "apps/server/src/kin/triggers/scheduledTasks.test.ts",
      "apps/server/src/kin/work/KinRecords.test.ts",
      "apps/server/src/kin/connections/MailEndToEnd.test.ts",
      "apps/server/src/kin/host/sessionUpkeep.test.ts",
      "apps/server/src/kin/reply/KinReplyBridge.test.ts",
      "apps/server/src/kin/tasksKey/mcp.test.ts",
      "apps/server/src/kin/lead/sharedChatTools.test.ts",
    ],
    seats: [
      "apps/server/src/kin/mcp/outsideWork.test.ts",
      "apps/server/src/kin/mcp/KinToolGate.test.ts",
      "apps/server/src/kin/lead/AgentSession.test.ts",
      "apps/server/src/kin/lead/turn/conformance.test.ts",
      // A folder: every seat snapshot test beside the adapters.
      "apps/server/src/kin/lead/turn/providers/",
    ],
    outboxMobile: ["apps/mobile/src/state/use-composer-drafts.kin.test.ts"],
    kinTree: [
      "apps/server/src/kin/agentWorkLimits.inventory.test.ts",
      "apps/server/src/kin/chat/KinRefreshHub.test.ts",
      "apps/server/src/kin/chat/pins.test.ts",
      "apps/server/src/kin/durations.test.ts",
      "apps/server/src/kin/lead/KinLevels.test.ts",
      "apps/server/src/kin/triggers/KinTriggerStore.test.ts",
      "apps/server/src/kin/work/looksBoundary.test.ts",
      "apps/server/src/kin/refusalTools.test.ts",
    ],
    serverTree: [
      "apps/server/src/kin/arrivals/KinMailRules.test.ts",
      "apps/server/src/kin/lead/ChatWake.test.ts",
      "apps/server/src/kin/memory/sensitivity.test.ts",
      "apps/server/src/kin/work/statements/bankSenders.test.ts",
    ],
    migrations: ["apps/server/src/kin/persistence/migratedSqlite.test.ts"],
    toolkits: ["apps/server/src/kin/lead/AgentSession.test.ts"],
    client: ["apps/server/src/kin/featureMap/featureMap.test.ts"],
    places: ["apps/server/src/kin/featureMap/placeLabels.test.ts"],
    web: ["apps/web/src/themeCssHooks.test.ts"],
    mobile: [
      "apps/mobile/src/dependency-graph.test.ts",
      "apps/mobile/src/components/ui/Chip.kin.test.tsx",
    ],
    chats: ["apps/mobile/src/features/chats/kinPhoneChrome.test.ts"],
    chatCards: ["apps/mobile/src/features/chats/widgets/kinColourTokens.test.ts"],
  };
  if (checks.some((check) => check === "phone"))
    assert.include(decide([file], readWorkspace(), false).affected, "@t3tools/mobile");
  assert.deepStrictEqual(kinTests([file], /\.(?:[cm]?[jt]sx?|astro)$/, /\.test\.[cm]?[jt]sx?$/), [
    ...new Set(checks.flatMap((check) => tests[check])),
  ]);
});

it.effect("runs every phone test that renders through a changed shared component", () =>
  Effect.gen(function* () {
    const root = NodePath.resolve(import.meta.dirname, "..");
    const tests = yield* kinTreeTests(root, ["apps/mobile/src/components/ui/useBarInset.ts"]);
    // A widget test three imports away, through KinMessageBubble and KinAskSheet.
    assert.include(tests, "apps/mobile/src/features/chats/widgets/KinChoiceCard.test.tsx");
    assert.isTrue(tests.every((file) => /^apps\/mobile\/src\/.*\.test\.tsx?$/.test(file)));
    assert.deepStrictEqual(yield* kinTreeTests(root, ["apps/mobile/src/lib/layoutMetrics.ts"]), []);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("runs every adapter's seat snapshots when what builds a seat changes", () =>
  Effect.gen(function* () {
    const root = NodePath.resolve(import.meta.dirname, "..");
    const seats = NodeFS.readdirSync(NodePath.join(root, "apps/server/src/kin/lead/turn/providers"))
      .filter((file) => file.endsWith(".test.ts"))
      .map((file) => `apps/server/src/kin/lead/turn/providers/${file}`)
      .filter((file) =>
        NodeFS.readFileSync(NodePath.join(root, file), "utf8").includes("toMatchSnapshot("),
      );
    assert.isAtLeast(seats.length, 2);
    for (const changed of [
      "apps/server/src/kin/lead/instructions.ts",
      "apps/server/src/kin/mcp/agentContextBudget.json",
      "apps/server/src/mcp/toolkits/thread/tools.ts",
      "packages/provider-cursor/src/server/adapter.ts",
    ])
      assert.deepStrictEqual(yield* kinTreeTests(root, [changed]), seats.sort(), changed);
    assert.deepStrictEqual(yield* kinTreeTests(root, ["packages/contracts/src/kinChat.ts"]), []);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it("checks a Kin model only when its folder or its runner changed", () => {
  assert.deepStrictEqual(modelsFor(["verification/kin/checkin/CheckIn.tla"]), ["checkin"]);
  assert.deepStrictEqual(modelsFor(["verification/kin/money/view.ts"]), ["money"]);
  assert.deepStrictEqual(modelsFor(["scripts/kin-model.ts"]), Object.keys(MODEL_COVERS));
  assert.deepStrictEqual(modelsFor(["apps/server/src/kin/work/money.ts", "docs/kin/RULES.md"]), []);
});

it("shards reply across invariants and each temporal property without dropping any rule", () => {
  const root = NodePath.resolve(import.meta.dirname, "..");
  const replyCfg = NodeFS.readFileSync(
    NodePath.join(root, "verification/kin/reply/Reply.cfg"),
    "utf8",
  );
  const all = resolveRules(replyCfg, undefined);
  const jobs = ciModelJobs(["verification/kin/reply/Reply.tla"]);
  assert.deepStrictEqual(
    jobs.map((job) => job.rules),
    ["invariants", ...all.properties],
  );
  const coveredInvs = new Set<string>();
  const coveredProps = new Set<string>();
  for (const job of jobs) {
    const part = resolveRules(replyCfg, job.rules);
    for (const inv of part.invariants) coveredInvs.add(inv);
    for (const prop of part.properties) coveredProps.add(prop);
  }
  assert.deepStrictEqual([...coveredInvs].toSorted(), [...all.invariants].toSorted());
  assert.deepStrictEqual([...coveredProps].toSorted(), [...all.properties].toSorted());
  assert.throws(() => resolveRules(replyCfg, "NotARule"), /Unknown rule NotARule/);
  // Smaller models stay unsharded.
  assert.deepStrictEqual(ciModelJobs(["verification/kin/tasks/Tasks.tla"]), [
    { label: "tasks", model: "tasks", rules: "" },
  ]);
});

it("re-checks invariants cleanly when a combined TLC pass stops on a temporal property failure", async () => {
  const calls: Array<ReadonlyArray<string>> = [];
  const results = await checkRulesWith(
    { invariants: ["InvA", "InvB"], properties: ["Prop1", "Prop2"] },
    "none",
    4,
    async (keep) => {
      calls.push(keep);
      if (keep.includes("InvA") && keep.includes("Prop1")) {
        return {
          verdict: {
            _tag: "property",
            rule: null,
            trace: [],
            loop: "stutter",
            distinct: 10,
            generated: 20,
          },
          ms: 5,
        };
      }
      if (keep.includes("InvB") && !keep.includes("Prop1")) {
        return {
          verdict: {
            _tag: "invariant",
            rule: "InvB",
            trace: [],
            loop: null,
            distinct: 100,
            generated: 200,
          },
          ms: 5,
        };
      }
      if (keep.length === 1 && keep[0] === "Prop1") {
        return {
          verdict: {
            _tag: "property",
            rule: null,
            trace: [],
            loop: "stutter",
            distinct: 50,
            generated: 90,
          },
          ms: 5,
        };
      }
      return { verdict: { _tag: "pass", distinct: 100, generated: 200 }, ms: 5 };
    },
  );
  const byRule = Object.fromEntries(results.map((r) => [r.rule, r.verdict._tag]));
  assert.deepStrictEqual(byRule, {
    InvA: "pass",
    InvB: "invariant",
    Prop1: "property",
    Prop2: "pass",
  });
  assert.isTrue(
    calls.some((keep) => keep.join(",") === "InvA,InvB"),
    "invariants-only pass must run after early property failure",
  );
});

it("runs no model on a change to covered code, and still asks to re-confirm it", () => {
  const cardAnswers = "apps/server/src/kin/work/cardAnswers.ts";
  assert.deepStrictEqual(modelsFor([cardAnswers]), []);
  assert.deepStrictEqual(modelsToReconfirm([cardAnswers]), ["send", "money", "questions"]);
});

it("asks to re-confirm a model whose covered code changed without it", () => {
  const queue = "apps/server/src/kin/lead/KinEventQueue.ts";
  assert.deepStrictEqual(modelsToReconfirm([queue]), ["reply", "checkin"]);
  assert.deepStrictEqual(modelsToReconfirm([queue, "verification/kin/reply/Reply.tla"]), [
    "checkin",
  ]);
  assert.deepStrictEqual(modelsToReconfirm(["scripts/kin-model.ts"]), []);
});

it.effect("keeps branch and model steps ordered when a model is skipped", () =>
  Effect.gen(function* () {
    const root = NodePath.resolve(import.meta.dirname, "..");
    const checks = yield* kinChangedChecks(
      root,
      "HEAD",
      [
        "verification/kin/checkin/CheckIn.tla",
        "verification/kin/money/view.ts",
        "apps/server/src/kin/lead/KinEventQueue.ts",
      ],
      (name, args) => ({ name, run: Effect.succeed({ ok: true, output: args.join(" ") }) }),
    );

    assert.deepStrictEqual(
      checks.steps.map(({ name }) => name),
      ["PR reminders", "kin branch", "kin bounded work", "kin model money"],
    );
    assert.deepStrictEqual(
      yield* checks.steps.find(({ name }) => name === "kin model money")!.run,
      {
        ok: true,
        output: "exec node scripts/kin-model.ts money --if-java",
      },
    );
    assert.isFalse(checks.cacheable);
    assert.include(checks.notes[0], "checkin: NOT RUN");
    assert.include(checks.notes[1], "reply: covered code changed");
  }).pipe(
    Effect.provide([
      ConfigProvider.layer(
        ConfigProvider.fromEnv({ env: { CHECK_CHANGED_SKIP_MODELS: "checkin" } }),
      ),
      NodeServices.layer,
    ]),
  ),
);

it.effect.each([
  ["with the linters", true],
  ["without the linters", false],
] as const)(
  "runs CI's native lint for a changed Kotlin file %s, or says why not",
  ([, installed]) =>
    Effect.gen(function* () {
      const root = NodePath.resolve(import.meta.dirname, "..");
      const bin = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "native-lint-"));
      if (installed)
        for (const tool of ["ktlint", "detekt"]) NodeFS.writeFileSync(NodePath.join(bin, tool), "");
      const checks = yield* kinChangedChecks(
        root,
        "HEAD",
        ["apps/mobile/modules/t3-native-controls/android/src/main/java/Module.kt"],
        (name, args) => ({ name, run: Effect.succeed({ ok: true, output: args.join(" ") }) }),
      ).pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: { PATH: bin } }))));
      NodeFS.rmSync(bin, { recursive: true });
      const step = checks.steps.find(({ name }) => name === "mobile native lint");
      if (installed) assert.strictEqual((yield* step!.run).output, "run lint:mobile");
      else {
        assert.isUndefined(step);
        assert.isTrue(
          checks.notes.some((note) =>
            note.includes("mobile native lint: NOT RUN (ktlint, detekt not installed"),
          ),
        );
      }
    }).pipe(Effect.provide(NodeServices.layer)),
);

it("covers, for each Kin model, exactly the files its README's Covers names, and each exists", () => {
  const root = NodePath.resolve(import.meta.dirname, "..");
  for (const [name, covers] of Object.entries(MODEL_COVERS)) {
    const readme = NodeFS.readFileSync(
      NodePath.join(root, "verification/kin", name, "README.md"),
      "utf8",
    );
    const block = readme.slice(readme.indexOf("**Covers**")).split(/\n\n(?!- )/)[0]!;
    const named = [...block.matchAll(/`((?:apps|packages)\/[^`]+)`/g)].flatMap(([, path]) => {
      const braces = /^(.*)\{([^}]*)\}(.*)$/.exec(path!);
      return braces === null
        ? [path!]
        : braces[2]!.split(",").map((one) => `${braces[1]}${one}${braces[3]}`);
    });
    assert.deepStrictEqual([...covers].toSorted(), [...new Set(named)].toSorted(), name);
    for (const file of covers) assert.isTrue(NodeFS.existsSync(NodePath.join(root, file)), file);
  }
});

// Hooks export GIT_DIR and GIT_INDEX_FILE, and user config or the default
// ~/.config/git/ignore can ignore or sign fixture files.
// Git for Windows rejects the null device as a config path, so use an empty file.
const emptyConfigDir = NodeFS.mkdtempSync(
  NodePath.join(NodeOS.tmpdir(), "t3-check-changed-config-"),
);

const emptyConfig = NodePath.join(emptyConfigDir, "empty.gitconfig");
NodeFS.writeFileSync(emptyConfig, "");
afterAll(() => NodeFS.rmSync(emptyConfigDir, { recursive: true, force: true }));

const fixtureConfig = {
  "core.excludesFile": emptyConfig,
  "user.name": "Fixture",
  "user.email": "fixture@example.invalid",
};

const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))),
  GIT_CONFIG_GLOBAL: emptyConfig,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_COUNT: String(Object.keys(fixtureConfig).length),
  ...Object.fromEntries(
    Object.entries(fixtureConfig).flatMap(([key, value], index) => [
      [`GIT_CONFIG_KEY_${index}`, key],
      [`GIT_CONFIG_VALUE_${index}`, value],
    ]),
  ),
};

// History A -> B -> C, with HEAD at C. Each remote's main points at A or B.
function fixture(remotes: Record<string, "A" | "B">) {
  const root = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-check-changed-")),
  );
  const commits: Record<string, string> = {};
  try {
    const write = (file: string, content: string) => {
      const path = NodePath.join(root, file);
      NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
      NodeFS.writeFileSync(path, content);
    };
    const git = (...args: Array<string>) =>
      NodeChildProcess.execFileSync("git", args, { cwd: root, encoding: "utf8", env }).trim();
    git("init");
    for (const name of ["A", "B", "C"]) {
      write(`${name}.txt`, name);
      git("add", ".");
      git("commit", "-m", name);
      commits[name] = git("rev-parse", "HEAD");
    }
    for (const [remote, commit] of Object.entries(remotes)) {
      git("remote", "add", remote, NodePath.join(root, "missing"));
      git("update-ref", `refs/remotes/${remote}/main`, commits[commit]!);
    }
  } catch (error) {
    NodeFS.rmSync(root, { recursive: true, force: true });
    throw error;
  }
  return {
    commits,
    root,
    [Symbol.dispose]() {
      NodeFS.rmSync(root, { recursive: true, force: true });
    },
  };
}

const inFixture = <A, E>(effect: Effect.Effect<A, E, ChildProcessSpawner.ChildProcessSpawner>) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    return yield* effect.pipe(
      Effect.provideService(
        ChildProcessSpawner.ChildProcessSpawner,
        ChildProcessSpawner.make((command) => spawner.spawn(ChildProcess.setEnv(command, env))),
      ),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.runPromise);

const compare = (root: string, ref: Option.Option<string>) => inFixture(comparisonBase(root, ref));

function launcherFixture(extraFiles: Record<string, string> = {}) {
  const root = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3 checks & (fixture) ")),
  );
  const write = (file: string, content: string) => {
    const path = NodePath.join(root, file);
    NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
    NodeFS.writeFileSync(path, content);
  };
  for (const file of [
    "scripts/check-changed.ts",
    "scripts/check-changed-command.ts",
    "scripts/check-changed.kin.ts",
    "scripts/kin-branch-checks.ts",
    "scripts/kin-model.ts",
    ".github/scripts/ci-changes.cjs",
  ]) {
    write(file, NodeFS.readFileSync(NodePath.join(import.meta.dirname, "..", file), "utf8"));
  }
  write(".gitignore", "node_modules/\nrecords/\n");
  write("pnpm-workspace.yaml", "packages:\n  - packages/*\n");
  write("package.json", JSON.stringify({ type: "module" }));
  write("packages/example/package.json", JSON.stringify({ name: "example" }));
  const source = "packages/example/space & (draft) %PATH% ! 研究.ts";
  write(source, "export const value = 1;\n");
  write(
    "node_modules/vite-plus/package.json",
    JSON.stringify({ type: "module", exports: { "./bin": "./cli.js" } }),
  );
  write(
    "node_modules/vite-plus/cli.js",
    `
    import fs from 'node:fs';
    import path from 'node:path';
    const args = process.argv.slice(2);
    fs.writeFileSync(path.join(process.env.RECORDS, process.pid + '.json'), JSON.stringify({ args, cwd: process.cwd() }));
    console.log('fixture stdout: ' + args[0]);
    console.error('fixture stderr: ' + args[0]);
    process.exit(args[0] === process.env.FAIL_STEP ? 23 : 0);
  `,
  );
  // Select the Windows launcher without changing the Effect runtime's host platform.
  write(
    "scripts/check-changed.ts",
    NodeFS.readFileSync(NodePath.join(import.meta.dirname, "check-changed.ts"), "utf8").replace(
      "vitePlusCommand(args, platform)",
      'vitePlusCommand(args, "win32")',
    ),
  );
  for (const name of ["effect", "@effect/platform-node", "@t3tools/shared", "typescript-legacy"]) {
    const dest = NodePath.join(root, "node_modules", name);
    NodeFS.mkdirSync(NodePath.dirname(dest), { recursive: true });
    NodeFS.symlinkSync(
      NodeFS.realpathSync(NodePath.join(import.meta.dirname, "node_modules", name)),
      dest,
      "junction",
    );
  }
  for (const [file, content] of Object.entries(extraFiles)) write(file, content);
  const git = (...args: Array<string>) =>
    NodeChildProcess.execFileSync("git", args, { cwd: root, stdio: "pipe", env });
  git("init");
  git("add", ".");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "-c",
    "core.hooksPath=",
    "commit",
    "-m",
    "fixture",
  );
  const records = NodePath.join(root, "records");
  NodeFS.mkdirSync(records);
  return {
    root,
    source,
    write,
    run(failStep = "") {
      return NodeChildProcess.spawnSync(process.execPath, ["scripts/check-changed.ts", "HEAD"], {
        cwd: root,
        encoding: "utf8",
        env: { ...env, TEMP: NodeOS.tmpdir(), RECORDS: records, FAIL_STEP: failStep },
      });
    },
    calls: (): Array<{ args: Array<string>; cwd: string }> =>
      NodeFS.readdirSync(records).map((file) =>
        JSON.parse(NodeFS.readFileSync(NodePath.join(records, file), "utf8")),
      ),
    [Symbol.dispose]() {
      NodeFS.rmSync(root, { recursive: true, force: true });
    },
  };
}

const pulse = "apps/server/src/kin/pulse";

const pulseSource = `${pulse}/weekMeasure.ts`;

const pulseHelper = `${pulse}/weekMeasure.testkit.ts`;

const measureTest = `${pulse}/weekMeasure.test.ts`;

const weeklyTest = `${pulse}/weekly.test.ts`;

it("ignores the old fork tracking ref even when it is closer than main", async () => {
  using project = fixture({ origin: "A" });
  NodeChildProcess.execFileSync(
    "git",
    ["update-ref", "refs/remotes/origin/kin", project.commits.B!],
    { cwd: project.root, env },
  );
  const result = await compare(project.root, Option.none());
  assert.strictEqual(result.base, project.commits.A);
  assert.strictEqual(result.ref, "origin/main");
});

it.each([
  { changed: pulseSource, pulseTests: [measureTest] },
  { changed: pulseHelper, pulseTests: [measureTest, weeklyTest] },
])("selects the tests for $changed", ({ changed, pulseTests }) => {
  const fromRepo = (file: string) =>
    NodeFS.readFileSync(NodePath.join(import.meta.dirname, "..", file), "utf8");
  using project = launcherFixture({
    "pnpm-workspace.yaml": "packages:\n  - apps/*\n  - packages/*\n",
    "apps/server/package.json": JSON.stringify({ name: "@t3tools/server" }),
    ...Object.fromEntries(
      [pulseSource, pulseHelper, measureTest, weeklyTest].map((file) => [file, fromRepo(file)]),
    ),
  });
  project.write(changed, fromRepo(changed) + "\n");
  const result = project.run();
  expect(result.status, result.stdout + result.stderr).toBe(0);
  const tests = project
    .calls()
    .find(({ args }) => args[0] === "test")
    ?.args.slice(3);
  expect(tests?.sort()).toEqual(
    [
      ...pulseTests,
      "apps/server/src/kin/lead/deferredTools.test.ts",
      "apps/server/src/kin/mcp/layer.test.ts",
      "apps/server/src/kin/wireBudget.test.ts",
      "apps/server/src/kin/work/counted.test.ts",
      "apps/server/src/kin/featureMap/featureMap.test.ts",
      "evals/mcp-tool-use/kin-checks.test.ts",
      // Whole-tree tests that read all of apps/server/src (kin) rather than import it.
      "apps/server/src/kin/agentWorkLimits.inventory.test.ts",
      "apps/server/src/kin/chat/KinRefreshHub.test.ts",
      "apps/server/src/kin/chat/pins.test.ts",
      "apps/server/src/kin/durations.test.ts",
      "apps/server/src/kin/lead/KinLevels.test.ts",
      "apps/server/src/kin/triggers/KinTriggerStore.test.ts",
      "apps/server/src/kin/work/looksBoundary.test.ts",
      "apps/server/src/kin/refusalTools.test.ts",
      "apps/server/src/kin/arrivals/KinMailRules.test.ts",
      "apps/server/src/kin/lead/ChatWake.test.ts",
      "apps/server/src/kin/memory/sensitivity.test.ts",
      "apps/server/src/kin/work/statements/bankSenders.test.ts",
    ].sort(),
  );
});
