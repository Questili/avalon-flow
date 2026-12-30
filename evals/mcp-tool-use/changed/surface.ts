// oxlint-disable effecttsgo/node-builtin-import -- reads and decompresses the recorded CLI templates.
/**
 * What an Avalon case can receive from this checkout, hashed by part, so a comparison reruns only cases
 * whose input changed (`select.ts`). The part list was read off the runner at `REVIEWED_RUNNER`;
 * selection refuses another runner until this file is checked again.
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ORCHESTRATOR_MCP_RUNNING_TASK_NEXT } from "@t3tools/contracts/orchestratorMcp";
import {
  PreviewAutomationError,
  PreviewAutomationUnavailableError,
} from "@t3tools/contracts/previewAutomation";
import { PullRequestOperationError } from "@t3tools/contracts/pullRequest";
import { SECRET_FILE_NOTE, SECRET_REQUEST_UNSAVED_NOTE } from "@t3tools/contracts/secretRequest";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { THEME_GUIDE } from "@t3tools/shared/themeCss";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  CHILD_PULL_REQUEST_REPORT_NEXT,
  OPENED_PULL_REQUEST_NEXT,
  PullRequestsToolkit,
  UNLINKED_PULL_REQUEST_NEXT,
} from "../../../apps/server/src/mcp/toolkits/pullRequests/tools.ts";
import { PreviewControlsToolkit } from "../../../apps/server/src/mcp/toolkits/previewControls/tools.ts";
import { PreviewToolkit } from "../../../apps/server/src/mcp/toolkits/preview/tools.ts";
import { automaticFeedbackNote } from "../../../apps/server/src/feedback/FeedbackReport.ts";
import { PULL_REQUEST_ENDED_CLOSING } from "../../../apps/server/src/orchestration-v2/pullRequestWatch.ts";
import { notListedHint } from "../../../apps/server/src/peer/PeerForwarding.ts";
import { SourceControlRateLimitPausedError } from "../../../packages/source-control-core/src/server/SourceControlRateLimit.ts";
import { TURN_EVENT_TOOLS } from "../../../apps/server/src/avalon/lead/eventIds.ts";
import { CAPTION_PROMPT, RESCUE_PROMPT } from "../../../apps/server/src/avalon/reply/classify.ts";
import { AVALON_CALL_REFUSAL, avalonOptions, avalonDated, avalonRunPlacement } from "../avalon.ts";
import {
  AVALON_PLACEMENTS,
  type AvalonLayout,
  type AvalonPlacement,
} from "../avalon-session-wire.ts";
import { graderSourcesForRun, hash } from "../gate.ts";
import { filledAvalonMocks } from "../avalon-checks.ts";
import { rubricRequest } from "../rubric.ts";
import {
  type Arm,
  type Base,
  buildBase,
  buildCodexBase,
  Capture,
  CodexCapture,
  firstRequestBody,
  inWorldCwd,
  McpToolUseCase,
  normalizeToolName,
  prepareDrySample,
  prepareEvalCase,
  requestEffort,
  type RunConfig,
  t3SubagentContext,
} from "../run.ts";

const RUNNER_DIR = NodePath.join(import.meta.dirname, "..");

const hashJson = (value: unknown) => hash(JSON.stringify(value) ?? "undefined");

/** The runner and graders as run.ts's `grader` hash reads them, without the shell model. */
export const runnerHash = () => hash(graderSourcesForRun().join("\0"));

/** The runner this file's part list was checked against. */
export const REVIEWED_RUNNER = "0447f8d199ae89f3";

export const CaseSurface = Schema.Struct({
  /** The case as run.json hashes it, and its first request as run.json hashes it. */
  case: Schema.String,
  request: Schema.String,
  /** Every tool the case starts with or can load, by name: a hash of its schema. */
  schemas: Schema.Record(Schema.String, Schema.String),
  /** Checkout text that can reach the model after the first request, by label: its hash. */
  later: Schema.Record(Schema.String, Schema.String),
  /** The rubric judge's request without the turn, "" without a rubric. */
  judge: Schema.String,
  /** Why the case can receive checkout output no hash here covers: it is always rerun. */
  pinned: Schema.Array(Schema.String),
});
export type CaseSurface = typeof CaseSurface.Type;

export const Surface = Schema.Struct({
  runner: Schema.String,
  avalonPlacement: Schema.optional(Schema.Literals(AVALON_PLACEMENTS)),
  model: Schema.String,
  effort: Schema.String,
  shellModel: Schema.String,
  cases: Schema.Record(Schema.String, CaseSurface),
});
export type Surface = typeof Surface.Type;

// Tools whose answers carry a thread link (run.ts `withProductFields`).
const THREAD_LINK_TOOLS = new Set([
  "delegate_task",
  "task_status",
  "t3_thread_read",
  "t3_thread_launch",
  "t3_thread_send",
  "run_scheduled_task_now",
  "t3_thread_list",
  "create_threads",
  "t3_thread_search",
]);
// run.ts adds readOnly to listed/read threads and `next` to sends and launches, and can refuse sends to
// a child or a waiting thread.
const THREAD_RESPONSE_TOOLS = new Set([
  "t3_thread_read",
  "t3_thread_list",
  "create_threads",
  "t3_thread_search",
  "t3_thread_send",
  "t3_thread_send_attachments",
  "t3_thread_launch",
]);
const PREVIEW_TOOLS = new Set(
  [PreviewToolkit, PreviewControlsToolkit].flatMap((toolkit) => Object.keys(toolkit.tools)),
);
// Their answers read the PRs a shell command created (run.ts `createdPullRequests`).
const PULL_REQUEST_TOOLS = new Set(Object.keys(PullRequestsToolkit.tools));

const REPO = NodePath.join(RUNNER_DIR, "../..");
const sources = (files: ReadonlyArray<string>) =>
  hash(
    files.map((file) => `${file}\0${NodeFS.readFileSync(NodePath.join(REPO, file))}`).join("\0"),
  );
const tree = (dir: string): ReadonlyArray<string> =>
  NodeFS.readdirSync(NodePath.join(REPO, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : tree(file);
    return /\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [file] : [];
  });
/**
 * formatThreadLink's output is threadLinks.ts's code and the literal DEFAULT_HOSTED_APP_URL in
 * connectAuth.ts; it reads no contracts value. A change elsewhere cannot move a link.
 */
const THREAD_LINK_SOURCES = sources([
  "packages/shared/src/threadLinks.ts",
  "packages/shared/src/connectAuth.ts",
]);
/**
 * changeRequestsCreatedBy: its own module, the definitions list, and every forge's URL parser.
 * Contracts are left out: the parsers read forge URLs with their own patterns.
 */
const CREATED_PR_SOURCES = sources([
  "apps/server/src/orchestration-v2/PullRequestSyncReactor.ts",
  "apps/server/src/sourceControl/sourceControlDefinitions.ts",
  ...NodeFS.readdirSync(NodePath.join(REPO, "packages"))
    .filter((name) => name.startsWith("source-control-"))
    .flatMap((name) => tree(`packages/${name}/src`)),
]);
const THREAD_RESPONSE_SOURCES = sources([
  "packages/contracts/src/orchestrationV2.ts",
  "packages/contracts/src/orchestratorMcp.ts",
]);
const previewUnavailable = new PreviewAutomationUnavailableError({
  capability: "preview",
  environmentId: EnvironmentId.make("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"),
}).message;
const decodePreviewError = Schema.decodeUnknownOption(PreviewAutomationError);
const decodeForgePause = Schema.decodeUnknownOption(SourceControlRateLimitPausedError);
// run.ts appends the row layout guide to t3_theme_read and refuses a bad t3_theme_set layout.
const SIDEBAR_ROW_LAYOUT_SOURCE = sources(["packages/shared/src/sidebarRowLayout.ts"]);
const CLASSIFY_SOURCE = sources(["apps/server/src/avalon/reply/classify.ts"]);
const BUBBLES_SOURCE = sources(["packages/contracts/src/avalonPage.ts"]);
const TURN_VOICE_SOURCE = sources(["apps/server/src/avalon/reply/turnVoice.ts"]);
const CALL_ARGUMENTS_SOURCE = sources(["apps/server/src/avalon/connections/callArguments.ts"]);
const PLACE_SOURCES = sources([
  "apps/server/src/avalon/featureMap/placeTool.ts",
  "apps/server/src/avalon/featureMap/places.ts",
]);
const IMPORT_SOURCES = sources([
  "apps/server/src/avalon/spaceEngine/build/importTool.ts",
  "apps/server/src/avalon/spaceEngine/build/importWords.ts",
]);
const TOOL_EXPOSURE_SOURCE = sources(["apps/server/src/mcp/McpToolExposure.ts"]);
const QUOTED_MESSAGE = /BEGIN QUOTE: (?:owner|co-owner|member human|guest human) message/;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
/** Every result a mock can give (run.ts `nextMock`): each `$when` result, `$else`, each step. */
const mockResults = (given: unknown): ReadonlyArray<unknown> => {
  const picked =
    isRecord(given) && Array.isArray(given.$when)
      ? [...given.$when.map((rule) => (isRecord(rule) ? rule.result : undefined)), given.$else]
      : [given];
  return picked.flatMap((mock) =>
    isRecord(mock) && Array.isArray(mock.$sequence) ? mock.$sequence : [mock],
  );
};

/**
 * Checkout text a case can receive after its first request, and why it can receive checkout output
 * no hash here covers. `tools` are the names of every tool it starts with or can load, as graded.
 */
export const laterParts = (testCase: McpToolUseCase, tools: ReadonlySet<string>) => {
  const has = (set: ReadonlySet<string>) => [...tools].some((tool) => set.has(tool));
  const { setup, expect } = testCase;
  const later: Record<string, string> = {
    // The reply checks and follow-up prompts read Avalon's reply classifier.
    "avalon/reply/classify.ts": CLASSIFY_SOURCE,
    TURN_EVENT_TOOLS: hashJson([...TURN_EVENT_TOOLS].toSorted()),
  };
  const pinned: Array<string> = [];
  // An Avalon mock's answer is filled in by Avalon's own builders, so it moves when they do.
  const avalonMocks = filledAvalonMocks(setup);
  if (avalonMocks.length > 0) later.avalonMocks = hashJson(avalonMocks);
  if (setup.world?.avalonLead === true) {
    later["contracts/avalonPage.ts"] = BUBBLES_SOURCE;
    later["avalon/reply/turnVoice.ts"] = TURN_VOICE_SOURCE;
    later.avalonTriggerSendOnly = hashJson(DEFAULT_SERVER_SETTINGS.avalonTriggerSendOnly);
    if (QUOTED_MESSAGE.test(testCase.prompt)) {
      later.RESCUE_PROMPT = hash(RESCUE_PROMPT);
      later.CAPTION_PROMPT = hash(CAPTION_PROMPT);
    }
  }
  // A connection call's text arguments are read as Avalon reads them; text with no object is refused.
  if (tools.has("avalon_connection_call"))
    later["avalon/connections/callArguments.ts"] = hash(
      CALL_ARGUMENTS_SOURCE + AVALON_CALL_REFUSAL,
    );
  // avalon_place runs the matcher over the generated map, whether or not the case has mocks.
  if (tools.has("avalon_place")) later["avalon/featureMap/placeTool.ts"] = PLACE_SOURCES;
  // A space_import mock can refuse the rows as Avalon does, which depends on the rows sent.
  if (setup.mocks?.space_import !== undefined)
    later["avalon/spaceEngine/build/importTool.ts"] = IMPORT_SOURCES;
  if (tools.has("tool_search")) later["mcp/McpToolExposure.ts"] = TOOL_EXPOSURE_SOURCE;
  if (tools.has("t3_theme_read")) later.THEME_GUIDE = hash(THEME_GUIDE);
  if (tools.has("t3_theme_read") || tools.has("t3_theme_set"))
    later["shared/sidebarRowLayout.ts"] = SIDEBAR_ROW_LAYOUT_SOURCE;
  if (tools.has("t3_feedback")) later.automaticFeedbackNote = hash(automaticFeedbackNote(true));
  // A pull_request_read mock that is a forge rate-limit pause answers with that pause's message.
  if (tools.has("pull_request_read"))
    later.forgePause = hashJson(
      mockResults(setup.mocks?.pull_request_read).map((mock) =>
        Option.match(decodeForgePause(mock), {
          onNone: () => null,
          onSome: (pause) =>
            new PullRequestOperationError({ operation: "detail", detail: pause.detail }).message,
        }),
      ),
    );
  if (tools.has("request_secret"))
    later.SECRET_REQUEST_UNSAVED_NOTE = hashJson([SECRET_REQUEST_UNSAVED_NOTE, SECRET_FILE_NOTE]);
  if (tools.has("delegate_task") || tools.has("task_status"))
    later.ORCHESTRATOR_MCP_RUNNING_TASK_NEXT = hash(ORCHESTRATOR_MCP_RUNNING_TASK_NEXT);
  if (setup.role === "delegated-child" && has(PULL_REQUEST_TOOLS))
    later.CHILD_PULL_REQUEST_REPORT_NEXT = hash(CHILD_PULL_REQUEST_REPORT_NEXT);
  if (tools.has("pull_request_create"))
    later.OPENED_PULL_REQUEST_NEXT = hash(OPENED_PULL_REQUEST_NEXT);
  if (tools.has("unlink_pull_request"))
    later.UNLINKED_PULL_REQUEST_NEXT = hash(UNLINKED_PULL_REQUEST_NEXT);
  if (tools.has("pull_request_merge"))
    later.PULL_REQUEST_ENDED_CLOSING = hash(PULL_REQUEST_ENDED_CLOSING);
  if (tools.has("t3_environment_links")) later.notListedHint = hash(notListedHint("here"));
  if (has(THREAD_LINK_TOOLS)) later.formatThreadLink = THREAD_LINK_SOURCES;
  if (has(THREAD_RESPONSE_TOOLS)) later.threadResponses = THREAD_RESPONSE_SOURCES;
  if (has(PREVIEW_TOOLS)) {
    later.previewUnavailable = hash(previewUnavailable);
    // A preview mock that is a T3 preview error answers with that error's message.
    later.previewErrors = hashJson(
      [...PREVIEW_TOOLS].toSorted().map((name) =>
        mockResults(setup.mocks?.[name]).map((mock) =>
          Option.match(decodePreviewError(mock), {
            onNone: () => null,
            onSome: (error) => error.message,
          }),
        ),
      ),
    );
  }
  if (
    tools.has("Bash") &&
    (has(PULL_REQUEST_TOOLS) || expect.linked !== undefined || expect.linkedNumbers !== undefined)
  )
    later.changeRequestsCreatedBy = CREATED_PR_SOURCES;
  // The file-link grader reads shared link parsers that import far into the checkout.
  if (expect.fileLinks !== undefined) pinned.push("file links: graded by shared link parsers");
  if (setup.world?.devices !== undefined) pinned.push("devices: T3's device service answers");
  if (setup.world?.backgroundTasks !== undefined)
    pinned.push("background tasks: T3's orchestrator answers t3_background_wait");
  if (setup.world?.pullRequestMachine !== undefined)
    pinned.push("pull request machine: real commands and T3's patch files answer");
  return { later, pinned };
};

/** Read the case sources; surfaceOf shares the runner’s preparation. */
export const readCases = (files: ReadonlyArray<string>) => {
  const decode = Schema.decodeUnknownSync(Schema.fromJsonString(McpToolUseCase));
  return files.flatMap((file) =>
    NodeFS.readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => decode(line)),
  );
};

type Model = RunConfig["model"];

const decodeClaudeCapture = Schema.decodeEffect(Schema.fromJsonString(Capture));
const decodeCodexCapture = Schema.decodeEffect(Schema.fromJsonString(CodexCapture));
const readTemplate = (name: "claude" | "codex") =>
  NodeZlib.gunzipSync(
    NodeFS.readFileSync(NodePath.join(RUNNER_DIR, `templates/${name}.json.gz`)),
  ).toString("utf8");

/**
 * Builds each case's base and first request as run.ts's `main` does for captured harnesses, and
 * hashes its parts. run.json's own `case` and `request` hashes check that this build is the run's.
 */
export const surfaceOf = Effect.fn("changedCases.surfaceOf")(function* (input: {
  readonly cases: ReadonlyArray<McpToolUseCase>;
  readonly model: Model;
  readonly effort?: string | undefined;
  readonly shellModel: string;
  readonly avalonPlacement?: AvalonPlacement | undefined;
  readonly avalonLayout?: AvalonLayout | undefined;
  readonly arm?: Arm | undefined;
}) {
  const { model, effort, avalonLayout = "legacy", arm = "tools" } = input;
  const codex = model.startsWith("gpt-");
  const native = codex
    ? {
        codex: true as const,
        request: (yield* decodeCodexCapture(readTemplate("codex"))).request.provider_native,
      }
    : {
        codex: false as const,
        request: (yield* decodeClaudeCapture(readTemplate("claude"))).request.provider_native,
      };
  // run.ts `baseKey` for a Claude model.
  const options = (testCase: McpToolUseCase) => ({
    role: testCase.setup.role,
    deviceAccess: testCase.setup.world?.deviceAgentAccess !== false,
    browserAccess: testCase.setup.world?.browserAgentAccess !== false,
    forge: testCase.setup.forge !== false,
    agentFeedback: testCase.setup.world?.agentFeedback ?? "off",
    ...avalonOptions(testCase),
  });
  const bases = new Map<string, Base>();
  const sharedBaseFor = Effect.fnUntraced(function* (testCase: McpToolUseCase) {
    const { role, ...seat } = options(testCase);
    const key = hashJson(options(testCase));
    const cached = bases.get(key);
    if (cached !== undefined) return cached;
    const baseOptions = {
      model,
      arm,
      keepUserInstructions: false,
      subagent: role === "delegated-child",
      outsideClient: role === "outside-client",
      ...seat,
    };
    const built = native.codex
      ? buildCodexBase(native.request, {
          ...baseOptions,
          effort: effort === "mixed" ? undefined : effort,
        })
      : buildBase(native.request, {
          ...baseOptions,
          avalonPlacement: input.avalonPlacement,
          nativeSubagent: role === "native-subagent",
        });
    const base: Base =
      !native.codex && role === "native-subagent"
        ? {
            ...built,
            subagentContext: yield* Effect.promise(() =>
              t3SubagentContext(model, seat.deviceAccess, seat.browserAccess),
            ),
          }
        : built;
    bases.set(key, base);
    return base;
  });
  const cases: Record<string, CaseSurface> = {};
  const efforts = new Set<string>();
  for (const fixture of input.cases) {
    const testCase = yield* prepareEvalCase(fixture, arm);
    const shared = yield* sharedBaseFor(testCase);
    const sample = yield* prepareDrySample(
      testCase,
      avalonDated(testCase, inWorldCwd(shared, testCase.setup.world?.cwd)),
    );
    const { base, tools } = sample;
    const wireEffort = requestEffort(base, effort === "mixed" ? undefined : effort);
    efforts.add(wireEffort);
    const { body } = firstRequestBody(sample, wireEffort, avalonLayout);
    const schemas: Record<string, string> = {};
    for (const tool of [...tools, ...base.deferred]) schemas[tool.name] = hashJson(tool);
    const names = new Set(Object.keys(schemas).map(normalizeToolName));
    const { rubric } = testCase.expect;
    const judge =
      rubric === undefined
        ? ""
        : hashJson(rubricRequest(input.shellModel, rubric, { text: "", calls: [] }));
    cases[testCase.id] = {
      case: hashJson(testCase),
      request: hashJson(body),
      schemas,
      ...laterParts(testCase, names),
      judge,
    };
  }
  return {
    runner: runnerHash(),
    avalonPlacement: avalonRunPlacement(codex ? "codex" : "claudeAgent", input.avalonPlacement),
    model,
    effort: effort ?? (efforts.size === 1 ? [...efforts][0]! : "mixed"),
    shellModel: input.shellModel,
    cases,
  } satisfies Surface;
});
