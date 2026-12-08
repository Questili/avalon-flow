import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { MIGRATIONS, kinBranchChecks, kinTrunk } from "./kin-branch-checks.ts";
import { modelsFor, modelsToReconfirm, splitSkippedModels } from "./kin-model.ts";
import type { Step } from "./check-changed.ts";

const KIN_WIRE =
  /^(apps\/server\/src\/kin\/|packages\/contracts\/src\/kin|packages\/client-runtime\/src\/kin\/)/;
const KIN_MIGRATIONS = /^apps\/server\/src\/kin\/persistence\/(migrations\/|KinMigrations\.ts$)/;
const AGENT_TOOL_INPUTS =
  /^(apps\/server\/src\/(kin\/|mcp\/|peer\/RemoteDelegation\.ts$)|packages\/(contracts|shared)\/src\/)/;

/**
 * What decides a company turn's reach and seat: the gate, `companyWork`, the session plan, each
 * provider's adapter and T3's tool registrations. Their probes sit in other folders.
 */
const COMPANY_SEATS = [
  /^apps\/server\/src\/kin\/mcp\/(KinToolGate|toolPolicy)\.ts$/,
  /^apps\/server\/src\/kin\/lead\/(AgentSession|sessionPolicy|outsideWork|t3Tools|OutsideContent)\.ts$/,
  /^apps\/server\/src\/kin\/lead\/turn\/(session\.ts$|providers\/)/,
  /^apps\/server\/src\/kin\/dreaming\/DreamIsolation\.ts$/,
  /^apps\/server\/src\/mcp\/toolkits\//,
  /^apps\/server\/src\/orchestration-v2\/Adapters\/(Claude|Codex)AdapterV2\.ts$/,
  /^apps\/server\/src\/provider\/(antigravityAuthSupport|acp\/AntigravityAcpSupport)\.ts$/,
  /^packages\/provider-acp\/src\/server\/adapter\.ts$/,
];

export const kinTests = (files: ReadonlyArray<string>, code: RegExp, test: RegExp) => {
  const tests: string[] = [];
  if (files.some((file) => /^(apps\/mobile|packages\/client-runtime)\/src\//.test(file)))
    tests.push(
      "apps/mobile/src/features/chats/contract/mcpAppWebView.kin-contract.test.ts",
      "apps/mobile/src/features/chats/widgets/kinVisualMessage.test.ts",
    );
  if (files.some((file) => KIN_MIGRATIONS.test(file)))
    tests.push(
      "apps/server/src/kin/people/leaver.test.ts",
      "apps/server/src/kin/replay/import.test.ts",
    );
  // The wire list also uses shared schemas and the T3 tools that Kin exposes.
  if (
    files.some(
      (file) =>
        file === "apps/server/src/kin/mcp/agentContextBudget.json" ||
        (AGENT_TOOL_INPUTS.test(file) && code.test(file) && !test.test(file)),
    )
  )
    tests.push(
      "apps/server/src/kin/lead/deferredTools.test.ts",
      "apps/server/src/kin/mcp/layer.test.ts",
    );
  const wire = files.some((file) => KIN_WIRE.test(file));
  if (wire) tests.push("apps/server/src/kin/wireBudget.test.ts");
  // Each reads all of Kin (amount queries; routes, screens and agent tools), so nothing beside selects it.
  if (wire || files.some((file) => /^apps\/(web|mobile)\/src\/.*kin/i.test(file))) {
    tests.push("apps/server/src/kin/work/counted.test.ts");
    tests.push("apps/server/src/kin/featureMap/featureMap.test.ts");
  }
  if (
    files.some((file) => /^evals\/mcp-tool-use\/(?:cases\/[^/]+\.ndjson|pattern\.ts)$/.test(file))
  )
    tests.push("evals/mcp-tool-use/pattern.test.ts");
  // It checks every Kin case's mocks and headings against Kin's tools and prompt, so either moves it.
  if (wire || files.some((file) => /^evals\/mcp-tool-use\/cases\/kin[^/]*\.ndjson$/.test(file)))
    tests.push("evals/mcp-tool-use/kin-checks.test.ts");
  if (
    files.some((file) =>
      /^packages\/contracts\/src\/kinRpcs\.ts$|^apps\/server\/src\/kin\/(?:rpcHandlers\.ts|tasksKey\/mcp\.ts)$/.test(
        file,
      ),
    )
  )
    tests.push(
      "apps/server/src/kin/tasksKey/reach.test.ts",
      "apps/server/src/kin/rpcAccess.test.ts",
    );
  // It checks REVIEWED_RUNNER against the runner's files, so any of them moves it.
  if (files.some((file) => /^evals\/mcp-tool-use\/[^/]+\.(ts|txt)$/.test(file) && !test.test(file)))
    tests.push("evals/mcp-tool-use/changed/surface.test.ts");
  if (files.includes("apps/server/src/kin/lead/instructions.ts"))
    tests.push(
      "apps/server/src/kin/lead/LeadPrompt.test.ts",
      "apps/server/src/kin/lead/LeadPrompt.budget.test.ts",
    );
  if (files.includes("apps/server/src/kin/agentWorkLimits.ts"))
    tests.push(
      "apps/server/src/kin/triggers/scheduledTasks.test.ts",
      "apps/server/src/kin/work/KinRecords.test.ts",
      "apps/server/src/kin/connections/MailEndToEnd.test.ts",
      "apps/server/src/kin/host/sessionUpkeep.test.ts",
      "apps/server/src/kin/reply/KinReplyBridge.test.ts",
      "apps/server/src/kin/tasksKey/mcp.test.ts",
      "apps/server/src/kin/pictures/picture.test.ts",
      "apps/server/src/kin/lead/sharedChatTools.test.ts",
    );
  if (files.some((file) => /^\.agents\/skills\/verify-kin\/scripts\/[^/]+\.sh$/.test(file)))
    tests.push("scripts/kin-release-check.test.ts");
  if (files.includes("packages/client-runtime/src/kin/kinOutbox.ts"))
    tests.push("apps/mobile/src/state/use-composer-drafts.kin.test.ts");
  if (files.includes("scripts/kin-model.ts")) tests.push("scripts/check-changed.kin.test.ts");
  if (
    files.some(
      (file) => file === "scripts/kin-t3-footprint.json" || file === "scripts/kin-pr-reminders.mjs",
    )
  )
    tests.push("scripts/kin-pr-reminders.test.mjs");
  if (files.some((file) => COMPANY_SEATS.some((seat) => seat.test(file))))
    tests.push(
      "apps/server/src/kin/mcp/outsideWork.test.ts",
      "apps/server/src/kin/mcp/KinToolGate.test.ts",
      "apps/server/src/kin/lead/AgentSession.test.ts",
      "apps/server/src/kin/lead/turn/conformance.test.ts",
      "apps/server/src/kin/lead/turn/providers/claude.test.ts",
      "apps/server/src/kin/lead/turn/providers/codex.test.ts",
    );
  return tests;
};

export const kinChangedChecks = Effect.fn("checkChanged.kinChecks")(function* (
  root: string,
  ref: string,
  files: ReadonlyArray<string>,
  command: (name: string, args: ReadonlyArray<string>) => Step<never>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const kinBranch = (yield* fs.exists(path.join(root, MIGRATIONS)))
    ? [
        {
          name: "kin branch",
          run: kinBranchChecks(root, ref, 14).pipe(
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
    kinBranch.length === 0
      ? []
      : [command("kin bounded work", ["exec", "node", "scripts/kin-bounded-work.ts", ref])];

  const reminders =
    kinBranch.length === 0
      ? []
      : [
          {
            name: "PR reminders",
            run: kinTrunk(root, ref).pipe(
              Effect.flatMap(
                ({ ref }) =>
                  command("PR reminders", ["exec", "node", "scripts/kin-pr-reminders.mjs", ref])
                    .run,
              ),
              Effect.catch((message) => Effect.succeed({ ok: false, output: String(message) })),
            ),
          },
        ];

  // Kin's TLA+ models, each only when a file it stands for changed; skipped without Java.
  // CHECK_CHANGED_SKIP_MODELS names models a local run leaves to the end of a stack; CI never sets it.
  const { run: modelsToRun, skipped } = splitSkippedModels(
    modelsFor(files),
    Option.getOrElse(yield* Config.option(Config.String("CHECK_CHANGED_SKIP_MODELS")), () => ""),
  );
  const kinModels = modelsToRun.map((name) =>
    command(`kin model ${name}`, ["exec", "node", "scripts/kin-model.ts", name, "--if-java"]),
  );

  const notes: string[] = [];
  if (skipped.length > 0)
    notes.push(
      `  kin model ${skipped.join(", ")}: NOT RUN (CHECK_CHANGED_SKIP_MODELS); run it before the stack lands its last change`,
    );
  const reconfirm = modelsToReconfirm(files);
  if (reconfirm.length > 0)
    notes.push(
      `  kin model ${reconfirm.join(", ")}: covered code changed, the model didn't; re-confirm it against the change (verification/kin/<name>/README.md)`,
    );
  return {
    steps: [...reminders, ...kinBranch, ...boundedWork, ...kinModels],
    notes,
    cacheable: skipped.length === 0,
  };
});
