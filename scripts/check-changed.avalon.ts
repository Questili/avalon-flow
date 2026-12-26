// oxlint-disable effecttsgo/node-builtin-import -- repo paths are POSIX whatever the host.
import * as NodePath from "node:path";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { MIGRATIONS, avalonBranchChecks, avalonTrunk } from "./avalon-branch-checks.ts";
import { modelsFor, modelsToReconfirm, splitSkippedModels } from "./avalon-model.ts";
import type { Step } from "./check-changed.ts";

const AVALON_WIRE =
  /^(apps\/server\/src\/avalon\/|packages\/contracts\/src\/avalon|packages\/client-runtime\/src\/avalon\/)/;
const AVALON_MIGRATIONS =
  /^apps\/server\/src\/avalon\/persistence\/(migrations\/|AvalonMigrations\.ts$)/;
const AGENT_TOOL_INPUTS =
  /^(apps\/server\/src\/(avalon\/|mcp\/|peer\/RemoteDelegation\.ts$)|packages\/(contracts|shared)\/src\/)/;

/**
 * What decides a company turn's reach and seat: the gate, `companyWork`, the session plan, each
 * provider's adapter and T3's tool registrations. Their probes sit in other folders.
 */
const COMPANY_SEATS = [
  /^apps\/server\/src\/avalon\/mcp\/(AvalonToolGate|toolPolicy)\.ts$/,
  /^apps\/server\/src\/avalon\/lead\/(AgentSession|sessionPolicy|outsideWork|t3Tools|t3Calls|OutsideContent)\.ts$/,
  /^apps\/server\/src\/avalon\/lead\/turn\/(session\.ts$|providers\/)/,
  /^apps\/server\/src\/avalon\/dreaming\/DreamIsolation\.ts$/,
  /^apps\/server\/src\/mcp\/toolkits\//,
  /^apps\/server\/src\/orchestration-v2\/Adapters\//,
  /^apps\/server\/src\/provider\//,
  /^packages\/provider-[^/]+\/src\/server\//,
];

// Tests that read a whole tree instead of importing it: no changed file sits beside them, so
// any change in the tree they scan runs them.
const WHOLE_TREE: ReadonlyArray<readonly [RegExp, ...Array<string>]> = [
  [
    /^apps\/server\/src\/avalon\//,
    "apps/server/src/avalon/agentWorkLimits.inventory.test.ts",
    "apps/server/src/avalon/chat/AvalonRefreshHub.test.ts",
    "apps/server/src/avalon/chat/pins.test.ts",
    "apps/server/src/avalon/durations.test.ts",
    "apps/server/src/avalon/lead/AvalonLevels.test.ts",
    "apps/server/src/avalon/triggers/AvalonTriggerStore.test.ts",
    "apps/server/src/avalon/work/looksBoundary.test.ts",
    "apps/server/src/avalon/refusalTools.test.ts",
  ],
  [
    /^apps\/server\/src\//,
    "apps/server/src/avalon/arrivals/AvalonMailRules.test.ts",
    "apps/server/src/avalon/lead/ChatWake.test.ts",
    "apps/server/src/avalon/memory/sensitivity.test.ts",
  ],
  [
    /^apps\/server\/src\/(persistence\/Migrations|avalon\/persistence\/migrations)\//,
    "apps/server/src/avalon/persistence/migratedSqlite.test.ts",
  ],
  [/^apps\/server\/src\/mcp\/toolkits\//, "apps/server/src/avalon/lead/AgentSession.test.ts"],
  [
    /^(packages\/client-runtime|apps\/(web|mobile))\/src\//,
    "apps/server/src/avalon/featureMap/featureMap.test.ts",
  ],
  [
    /^(apps\/web|packages\/client-runtime)\/src\/avalon\//,
    "apps/server/src/avalon/featureMap/placeLabels.test.ts",
  ],
  [/^apps\/web\/src\//, "apps/web/src/themeCssHooks.test.ts"],
  [
    /^apps\/mobile\/src\//,
    "apps/mobile/src/dependency-graph.test.ts",
    "apps/mobile/src/components/ui/Chip.avalon.test.tsx",
  ],
  [
    /^apps\/mobile\/src\/features\/chats\//,
    "apps/mobile/src/features/chats/avalonPhoneChrome.test.ts",
  ],
  [
    /^apps\/mobile\/src\/features\/chats\/(widgets|components)\//,
    "apps/mobile/src/features/chats/widgets/avalonColourTokens.test.ts",
  ],
];

// What a company agent's session is built from: Avalon's lead, its tools and the provider adapters.
const SEAT_INPUTS =
  /^(apps\/server\/src\/(avalon\/lead\/|avalon\/mcp\/|mcp\/|provider\/|orchestration-v2\/Adapters\/)|packages\/provider-[^/]+\/src\/server\/)/;

export const avalonTests = (files: ReadonlyArray<string>, code: RegExp, test: RegExp) => {
  const tests: string[] = [];
  if (files.some((file) => /^(apps\/mobile|packages\/client-runtime)\/src\//.test(file)))
    tests.push(
      "apps/mobile/src/features/chats/contract/mcpAppWebView.avalon-contract.test.ts",
      "apps/mobile/src/features/chats/widgets/avalonVisualMessage.test.ts",
    );
  if (files.some((file) => AVALON_MIGRATIONS.test(file)))
    tests.push("apps/server/src/avalon/people/leaver.test.ts");
  // The wire list also uses shared schemas and the T3 tools that Avalon exposes.
  if (
    files.some(
      (file) =>
        file === "apps/server/src/avalon/mcp/agentContextBudget.json" ||
        (AGENT_TOOL_INPUTS.test(file) && code.test(file) && !test.test(file)),
    )
  )
    tests.push(
      "apps/server/src/avalon/lead/deferredTools.test.ts",
      "apps/server/src/avalon/mcp/layer.test.ts",
    );
  // The passes that ship hold for the engine as it was; it says to remake them once that changed.
  if (
    files.some((file) => /^apps\/server\/src\/avalon\/spaceEngine\/.*(?<!\.test)\.ts$/.test(file))
  )
    tests.push("apps/server/src/avalon/spaceEngine/checker/passes.test.ts");
  const wire = files.some((file) => AVALON_WIRE.test(file));
  if (wire) tests.push("apps/server/src/avalon/wireBudget.test.ts");
  // Each reads all of Avalon (amount queries; routes, screens and agent tools), so nothing beside selects it.
  if (wire || files.some((file) => /^apps\/(web|mobile)\/src\/.*avalon/i.test(file))) {
    tests.push("apps/server/src/avalon/featureMap/featureMap.test.ts");
  }
  if (
    files.some((file) => /^evals\/mcp-tool-use\/(?:cases\/[^/]+\.ndjson|pattern\.ts)$/.test(file))
  )
    tests.push("evals/mcp-tool-use/pattern.test.ts");
  // It checks every Avalon case's mocks and headings against Avalon's tools and prompt, so either moves it.
  if (wire || files.some((file) => /^evals\/mcp-tool-use\/cases\/avalon[^/]*\.ndjson$/.test(file)))
    tests.push("evals/mcp-tool-use/avalon-checks.test.ts");
  // Its scenarios quote production's refusals and are played through it, and its cases are the MCP eval's.
  const runner = files.some(
    (file) => /^evals\/mcp-tool-use\/[^/]+\.(ts|txt)$/.test(file) && !test.test(file),
  );
  if (wire || runner || files.some((file) => /^evals\/avalon-seats\/.*\.ts$/.test(file)))
    tests.push(
      "evals/avalon-seats/compile.test.ts",
      "evals/avalon-seats/offline.test.ts",
      "evals/avalon-seats/scenarios.test.ts",
    );
  if (
    files.some((file) =>
      /^packages\/contracts\/src\/avalonRpcs\.ts$|^apps\/server\/src\/avalon\/(?:rpcHandlers\.ts|tasksKey\/mcp\.ts)$/.test(
        file,
      ),
    )
  )
    tests.push("apps/server/src/avalon/rpcAccess.test.ts");
  // It checks REVIEWED_RUNNER against the runner's files, so any of them moves it.
  if (runner) tests.push("evals/mcp-tool-use/changed/surface.test.ts");
  if (files.includes("apps/server/src/avalon/lead/instructions.ts"))
    tests.push(
      "apps/server/src/avalon/lead/LeadPrompt.test.ts",
      "apps/server/src/avalon/lead/LeadPrompt.budget.test.ts",
    );
  if (files.includes("apps/server/src/avalon/agentWorkLimits.ts"))
    tests.push(
      "apps/server/src/avalon/triggers/scheduledTasks.test.ts",
      "apps/server/src/avalon/connections/MailEndToEnd.test.ts",
      "apps/server/src/avalon/host/sessionUpkeep.test.ts",
      "apps/server/src/avalon/reply/AvalonReplyBridge.test.ts",
      "apps/server/src/avalon/tasksKey/mcp.test.ts",
      "apps/server/src/avalon/lead/sharedChatTools.test.ts",
    );
  if (files.includes("packages/client-runtime/src/avalon/avalonOutbox.ts"))
    tests.push("apps/mobile/src/state/use-composer-drafts.avalon.test.ts");
  if (files.includes("scripts/avalon-model.ts")) tests.push("scripts/check-changed.avalon.test.ts");
  if (
    files.some(
      (file) =>
        file === "scripts/avalon-t3-footprint.json" || file === "scripts/avalon-pr-reminders.mjs",
    )
  )
    tests.push("scripts/avalon-pr-reminders.test.mjs");
  if (files.some((file) => COMPANY_SEATS.some((seat) => seat.test(file))))
    tests.push(
      "apps/server/src/avalon/mcp/outsideWork.test.ts",
      "apps/server/src/avalon/mcp/AvalonToolGate.test.ts",
      "apps/server/src/avalon/lead/AgentSession.test.ts",
      "apps/server/src/avalon/lead/turn/conformance.test.ts",
      // A folder: every seat snapshot test beside the adapters.
      "apps/server/src/avalon/lead/turn/providers/",
    );
  for (const [tree, ...scans] of WHOLE_TREE)
    if (files.some((file) => tree.test(file))) tests.push(...scans);
  return [...new Set(tests)];
};

const SEAT_TESTS = "apps/server/src/avalon/lead/turn/providers/";
const PHONE_SRC = "apps/mobile/src/";
const PHONE_UI = /^apps\/mobile\/src\/components\/ui\/[^/]+\.tsx?$/;
const IMPORT = /(?:^|\n)\s*(?:import|export)(?!\s+type\b)[^;]*?from\s+"(\.{1,2}\/[^"]+)"/g;
const PHONE_EXTENSIONS = [".ts", ".tsx", ".ios.tsx", ".ios.ts", ".android.tsx", ".android.ts"];

/**
 * Phone tests that render through a changed shared component, by the relative import graph
 * (a sheet test reaches Button through three screens), and every rig test when the rig changes:
 * its tests drive browsers and recorders, so nothing beside a changed helper selects them.
 */
export const avalonTreeTests = Effect.fn("checkChanged.avalonTreeTests")(function* (
  root: string,
  files: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const listed = (dir: string) =>
    fs.readDirectory(path.join(root, dir), { recursive: true }).pipe(
      Effect.map((entries) => entries.map((entry) => `${dir}${entry.replaceAll("\\", "/")}`)),
      Effect.orElseSucceed((): Array<string> => []),
    );
  const tests: Array<string> = [];
  // Each adapter's byte-for-byte seat snapshots prove an agent's session carries no outside tools.
  if (files.some((file) => SEAT_INPUTS.test(file)))
    for (const file of (yield* listed(SEAT_TESTS)).sort())
      if (
        /^[^/]+\.test\.ts$/.test(file.slice(SEAT_TESTS.length)) &&
        (yield* fs
          .readFileString(path.join(root, file))
          .pipe(Effect.orElseSucceed(() => ""))).includes("toMatchSnapshot(")
      )
        tests.push(file);
  const changedUi = files.filter((file) => PHONE_UI.test(file));
  if (changedUi.length === 0) return tests;
  const sources = (yield* listed(PHONE_SRC)).filter(
    (file) => /\.tsx?$/.test(file) && !file.endsWith(".d.ts"),
  );
  const known = new Set(sources);
  const importers = new Map<string, Array<string>>();
  yield* Effect.forEach(
    sources,
    (file) =>
      fs.readFileString(path.join(root, file)).pipe(
        Effect.map((source) => {
          for (const [, specifier] of source.matchAll(IMPORT)) {
            const base = NodePath.posix.join(NodePath.posix.dirname(file), specifier!);
            const target = [base, ...PHONE_EXTENSIONS.map((ext) => `${base}${ext}`)].find((one) =>
              known.has(one),
            );
            if (target !== undefined)
              importers.set(target, [...(importers.get(target) ?? []), file]);
          }
        }),
        Effect.ignore,
      ),
    { concurrency: 16, discard: true },
  );
  const seen = new Set(changedUi);
  const queue = [...changedUi];
  for (let file = queue.shift(); file !== undefined; file = queue.shift())
    for (const importer of importers.get(file) ?? [])
      if (!seen.has(importer)) {
        seen.add(importer);
        queue.push(importer);
      }
  tests.push(...[...seen].filter((file) => /\.test\.tsx?$/.test(file)).sort());
  return tests;
});

export const avalonChangedChecks = Effect.fn("checkChanged.avalonChecks")(function* (
  root: string,
  ref: string,
  files: ReadonlyArray<string>,
  command: (name: string, args: ReadonlyArray<string>) => Step<never>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const avalonBranch = (yield* fs.exists(path.join(root, MIGRATIONS)))
    ? [
        {
          name: "avalon branch",
          run: avalonBranchChecks(root, ref, 14).pipe(
            Effect.map(({ problems, notes }) => ({
              ok: problems.length === 0,
              output: [...notes, ...problems].join("\n"),
            })),
            Effect.catch((message) => Effect.succeed({ ok: false, output: String(message) })),
          ),
        },
      ]
    : [];

  const boundedWork =
    avalonBranch.length === 0
      ? []
      : [command("avalon bounded work", ["exec", "node", "scripts/avalon-bounded-work.ts", ref])];

  const reminders =
    avalonBranch.length === 0
      ? []
      : [
          {
            name: "PR reminders",
            run: avalonTrunk(root, ref).pipe(
              Effect.flatMap(
                ({ ref }) =>
                  command("PR reminders", ["exec", "node", "scripts/avalon-pr-reminders.mjs", ref])
                    .run,
              ),
              Effect.catch((message) => Effect.succeed({ ok: false, output: String(message) })),
            ),
          },
        ];

  // Avalon's TLA+ models, each only when a file it stands for changed; skipped without Java.
  // CHECK_CHANGED_SKIP_MODELS names models a local run leaves to the end of a stack; CI never sets it.
  const { run: modelsToRun, skipped } = splitSkippedModels(
    modelsFor(files),
    Option.getOrElse(yield* Config.option(Config.String("CHECK_CHANGED_SKIP_MODELS")), () => ""),
  );
  const avalonModels = modelsToRun.map((name) =>
    command(`avalon model ${name}`, ["exec", "node", "scripts/avalon-model.ts", name, "--if-java"]),
  );

  const notes: string[] = [];
  // CI's Mobile Native Static Analysis job: a changed Kotlin or Swift file runs it here too.
  const kotlin = files.some((file) => /^apps\/mobile\/.*\.kts?$/.test(file));
  const swift = files.some((file) => /^apps\/mobile\/.*\.swift$/.test(file));
  const nativeLint: Array<Step<never>> = [];
  if (kotlin || swift) {
    const dirs = Option.getOrElse(yield* Config.option(Config.String("PATH")), () => "")
      .split(NodePath.delimiter)
      .filter(Boolean);
    const onPath = (tool: string) =>
      Effect.forEach(dirs, (dir) =>
        fs.exists(path.join(dir, tool)).pipe(Effect.orElseSucceed(() => false)),
      ).pipe(Effect.map((found) => found.includes(true)));
    const needed = [...(kotlin ? ["ktlint", "detekt"] : []), ...(swift ? ["swiftlint"] : [])];
    const missing = yield* Effect.filter(needed, (tool) => Effect.map(onPath(tool), (has) => !has));
    if (missing.length === 0)
      nativeLint.push(command("mobile native lint", ["run", "lint:mobile"]));
    else
      notes.push(
        `  mobile native lint: NOT RUN (${missing.join(", ")} not installed; brew bundle install --file apps/mobile/Brewfile); CI's Mobile Native Static Analysis runs it`,
      );
  }
  if (skipped.length > 0)
    notes.push(
      `  avalon model ${skipped.join(", ")}: NOT RUN (CHECK_CHANGED_SKIP_MODELS); run it before the stack lands its last change`,
    );
  const reconfirm = modelsToReconfirm(files);
  if (reconfirm.length > 0)
    notes.push(
      `  avalon model ${reconfirm.join(", ")}: covered code changed, the model didn't; re-confirm it against the change (verification/avalon/<name>/README.md)`,
    );
  return {
    steps: [...reminders, ...avalonBranch, ...boundedWork, ...avalonModels, ...nativeLint],
    notes,
    cacheable: skipped.length === 0,
  };
});
