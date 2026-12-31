import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerSettings } from "@t3tools/contracts/settings";
import { compileClaudeModelSelection } from "../../apps/server/src/claudeModelOptions.ts";
import { delegatedCompletionText } from "../../apps/server/src/orchestration-v2/NotificationMailbox.ts";
import {
  openQuestionsText,
  remoteQuestionNotice,
} from "../../apps/server/src/peer/remoteQuestion.ts";
import { CLAUDE_PROVIDER } from "../../apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import {
  QUOTE_LABELS,
  renderSessionDelta,
  TURN_DIVIDER,
  withSessionChanges,
} from "../../apps/server/src/avalon/lead/LeadPrompt.ts";
import {
  fillAvalonRules,
  sentBefore,
  hasAvalonSessionLayout,
  avalonLeadInstructions,
  avalonOwnerDay,
  avalonSessionSplit,
  avalonTurnBlocks,
  text,
  type AvalonTurnFiles,
} from "./avalon.ts";
import { avalonSeatOf } from "./avalon-seat.ts";
import type { ApiMessage, Arm, Base, Block, McpToolUseCase, Sample } from "./run.ts";

const reminder = (value: string) => text(`<system-reminder>\n${value}\n</system-reminder>`);

export const AVALON_SESSION_BETAS =
  "advanced-tool-use-2025-11-20,per-turn-control-2026-07-01,extended-cache-ttl-2025-04-11";

export const AVALON_SESSION_CACHE = { type: "ephemeral", ttl: "1h" } as const;

const MAX_HOOK_CHANGE_CHARS = 9_000;
const avalonPromptSubmitText = (delta: string) =>
  `UserPromptSubmit hook additional context: ${delta}`;
const avalonSessionStartText = (instructions: string) =>
  `SessionStart hook additional context: ${instructions}`;

const avalonCompactionSummary = (summary: string) =>
  `This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.\n\n${summary}`;

export const avalonCarrySchema = <Call extends Schema.Top>(call: Call) =>
  Schema.optional(
    Schema.Struct({
      earlier: Schema.Array(
        Schema.Struct({
          prompt: Schema.String,
          toolCalls: Schema.optional(Schema.Array(call)),
          reply: Schema.optional(Schema.String),
          changes: Schema.optional(Schema.String),
        }),
      ),
      changes: Schema.optional(Schema.String),
      compactedBefore: Schema.optional(
        Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
      ),
      summary: Schema.optional(Schema.String),
    }),
  );

const earlierCalls = (testCase: McpToolUseCase) =>
  (testCase.setup.carry?.earlier ?? []).flatMap((turn) => turn.toolCalls ?? []);

export const priorToolCalls = (testCase: McpToolUseCase, includeCarry = true) => [
  ...(testCase.setup.priorTurns ?? []).flatMap((turn) => turn.toolCalls ?? []),
  ...(includeCarry ? earlierCalls(testCase) : []),
];

const checkCarry = ({ id, setup }: McpToolUseCase) => {
  const carry = setup.carry;
  if (carry === undefined) return;
  if (setup.priorTurns !== undefined)
    throw new Error(`${id}: setup.carry and setup.priorTurns are mutually exclusive.`);
  const n = carry.compactedBefore;
  if (n !== undefined && (n > carry.earlier.length || !carry.summary?.trim()))
    throw new Error(`${id}: compactedBefore must name a turn and have a nonempty summary.`);
};

export const carryMockState = (
  testCase: McpToolUseCase,
  normalizeToolName: (name: string) => string,
) => {
  const mockCalls = new Map<string, number>();
  const mockHistory = new Map<string, ReadonlyArray<{ input: unknown; output: unknown }>>();
  for (const { tool, input, result } of earlierCalls(testCase)) {
    const name = normalizeToolName(tool);
    mockCalls.set(name, (mockCalls.get(name) ?? 0) + 1);
    mockHistory.set(name, [...(mockHistory.get(name) ?? []), { input, output: result }]);
  }
  return { mockCalls, mockHistory };
};

export const AVALON_PLACEMENTS = ["system", "first_block"] as const satisfies ReadonlyArray<
  ServerSettings["avalonInstructionPlacement"]
>;
export type AvalonPlacement = (typeof AVALON_PLACEMENTS)[number];

export const AVALON_LAYOUTS = ["legacy", "session"] as const;
export type AvalonLayout = (typeof AVALON_LAYOUTS)[number];

export const sessionLayout = (testCase: McpToolUseCase, layout: AvalonLayout, codex: boolean) => {
  const carry = testCase.setup.carry;
  return (
    layout === "session" &&
    !codex &&
    carry !== undefined &&
    (carry.earlier.length > 0 || carry.compactedBefore !== undefined) &&
    hasAvalonSessionLayout(testCase)
  );
};

export const expectationsForLayout = (testCase: McpToolUseCase, arm?: string, layout?: string) => {
  const expect = arm === "raw" ? (testCase.expectRaw ?? testCase.expect) : testCase.expect;
  return layout === "session" && testCase.sessionCallsMustNot !== undefined
    ? { ...expect, callsMustNot: [...(expect.callsMustNot ?? []), ...testCase.sessionCallsMustNot] }
    : expect;
};

/** Never invent a successful result or run an action again to repair an incomplete turn. */
export function checkToolResults(messages: ReadonlyArray<ApiMessage>, caseId: string) {
  const pending = new Set<string>();
  const invalid = (index: number): never => {
    throw new Error(
      `${caseId}: mismatched tool_use/tool_result at messages.${index}; request not sent`,
    );
  };
  for (const [index, message] of messages.entries()) {
    let prefix = true;
    for (const block of message.content) {
      if (block.type === "tool_result") {
        if (
          message.role !== "user" ||
          !prefix ||
          typeof block.tool_use_id !== "string" ||
          !pending.delete(block.tool_use_id)
        )
          invalid(index);
      } else {
        prefix = false;
        if (block.type === "tool_use") {
          if (
            message.role !== "assistant" ||
            typeof block.id !== "string" ||
            !block.id ||
            pending.has(block.id)
          )
            return invalid(index);
          pending.add(block.id);
        }
      }
    }
    if (pending.size && (message.role !== "assistant" || messages[index + 1]?.role !== "user"))
      invalid(index);
  }
}

export const avalonSessionWireMessages = (messages: ReadonlyArray<ApiMessage>) =>
  messages.map((message, i) => {
    if (i === messages.length - 1)
      return {
        ...message,
        content: message.content.map((block, j) =>
          j === message.content.length - 1
            ? { ...block, cache_control: AVALON_SESSION_CACHE }
            : block,
        ),
      };
    const only = message.content.length === 1 ? message.content[0] : undefined;
    return only?.type === "text" &&
      typeof only.text === "string" &&
      only.cache_control === undefined
      ? { ...message, content: only.text }
      : message;
  });

type Carry = NonNullable<McpToolUseCase["setup"]["carry"]>;
type Call = NonNullable<Carry["earlier"][number]["toolCalls"]>[number];

const recentLines = (section: string | undefined) => section?.split("\n").slice(3, -1) ?? [];
const recentLine = (line: string) => {
  const match = /^> (.+?) (?:[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2,3} )?\d{1,2}:\d{2}: (.*)$/.exec(
    line,
  );
  return match === null ? undefined : { from: match[1]!, text: match[2]! };
};
const withoutClock = (line: string) => {
  const parsed = recentLine(line);
  return parsed === undefined ? line : `${parsed.from}: ${parsed.text}`;
};
const eventBody = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ body: Schema.String })),
);
const quotedBody = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.String));

const rememberExchange = (
  message: string,
  reply: string | undefined,
  seen: Map<string, Set<string>>,
) => {
  const remember = (from: string, body: string) => {
    const bodies = seen.get(from) ?? new Set<string>();
    bodies.add(body);
    seen.set(from, bodies);
  };
  const lines = message.split("\n");
  for (const [index, line] of lines.entries()) {
    if (line !== `> BEGIN QUOTE: ${QUOTE_LABELS.ownerMessage}`) continue;
    const body = eventBody(lines[index + 1]?.slice(2));
    if (Option.isSome(body)) remember("owner", body.value.body);
  }
  if (reply !== undefined) remember("you", reply);
};

const replayRecentSeqs = (
  section: string | undefined,
  previous: string | undefined,
  seen: ReadonlyMap<string, ReadonlySet<string>>,
) => {
  const before = new Set(recentLines(previous).map(withoutClock));
  // Authored wakes have no message IDs. Give known lines a synthetic seq at the prior cursor.
  return recentLines(section).map((line) => {
    if (before.has(withoutClock(line))) return 1;
    const parsed = recentLine(line);
    if (parsed === undefined) return 2;
    const body = quotedBody(/^"(?:[^"\\]|\\.)*"/.exec(parsed.text)?.[0]);
    return Option.isSome(body) && seen.get(parsed.from.split(" ", 1)[0]!)?.has(body.value) ? 1 : 2;
  });
};

const fullWakeWithChanges = (full: string, changes: string | undefined) => {
  if (!changes) return full;
  const blocks = full.split("\n\n");
  const start = blocks.indexOf(TURN_DIVIDER) + 1;
  return [
    ...blocks.slice(0, start),
    withSessionChanges(blocks.slice(start).join("\n\n"), changes),
  ].join("\n\n");
};

const avalonSessionReplay = (
  { testCase, base: { codex, leadingInstructions } }: Sample,
  layout: AvalonLayout,
  reminders: ApiMessage["content"],
) => {
  checkCarry(testCase);
  if (!sessionLayout(testCase, layout, codex !== undefined)) return undefined;
  const { carry, world } = testCase.setup;
  const summary =
    carry?.compactedBefore !== undefined && carry.summary !== undefined
      ? avalonCompactionSummary(carry.summary)
      : undefined;
  const first = carry?.compactedBefore ?? 0;
  const earlier = carry?.earlier.slice(first) ?? [];
  const date = reminders.find(
    (block) => typeof block.text === "string" && /^Today's date is /.test(block.text),
  );
  let previous: ReturnType<typeof avalonSessionSplit> | undefined;
  const seen = new Map<string, Set<string>>();
  for (const turn of carry?.earlier.slice(0, first) ?? []) {
    rememberExchange(turn.prompt, turn.reply, seen);
  }
  const turns = [
    ...earlier,
    { prompt: testCase.prompt, changes: carry?.changes, reply: undefined },
  ].map(({ prompt, changes: authored, reply }) => {
    const changes = authored && fillAvalonRules(authored, world);
    const full = fillAvalonRules(prompt, world);
    const split = avalonSessionSplit(full);
    const prior = previous;
    previous = split;
    const recentChatSeqs = replayRecentSeqs(
      split.sections.recentChat,
      prior?.sections.recentChat,
      seen,
    );
    rememberExchange(split.message, reply, seen);
    if (prior === undefined) {
      const day = avalonOwnerDay({ ...testCase, prompt });
      return {
        message: fullWakeWithChanges(full, changes),
        context: day
          ? `Today's date is ${day}.`
          : typeof date?.text === "string"
            ? date.text
            : undefined,
      };
    }
    const rendered = renderSessionDelta({ ...split, recentChatSeqs }, { ...prior, chatSeq: 1 });
    const delta = withSessionChanges(rendered.delta, changes || undefined);
    return delta.length > MAX_HOOK_CHANGE_CHARS
      ? { message: `${split.message}\n\n${delta}`, context: undefined }
      : { message: split.message, context: delta ? avalonPromptSubmitText(delta) : undefined };
  });
  const last = turns.at(-1);
  if (last === undefined) throw new Error(`${testCase.id}: missing last carry turn.`);
  return {
    reminders: reminders.filter((block) => block !== date),
    earlier: turns.slice(0, -1).map((turn, i) => ({ ...earlier[i], ...turn })),
    last,
    summary,
    restoration:
      summary === undefined || leadingInstructions === undefined
        ? undefined
        : avalonSessionStartText(leadingInstructions),
  };
};

type PushMessage = (role: ApiMessage["role"], ...blocks: ReadonlyArray<Block>) => void;

export const replayOpening = (
  sample: Sample,
  layout: AvalonLayout,
  reminders: ReadonlyArray<Block>,
  notes: ReadonlyArray<string | undefined>,
  push: PushMessage,
) => {
  const session = avalonSessionReplay(sample, layout, reminders);
  const { leadingInstructions } = sample.base;
  const compacted = session?.summary !== undefined;
  const initial = [
    ...(leadingInstructions === undefined || compacted
      ? []
      : [{ ...text(leadingInstructions), cache_control: AVALON_SESSION_CACHE }]),
    ...(session?.reminders ?? reminders),
    ...notes.flatMap((note) => (note ? [reminder(note)] : [])),
  ];
  if (session?.summary !== undefined) push("user", text(session.summary));
  if (initial.length > 0 || (leadingInstructions === undefined && !compacted))
    push("user", ...initial);
  return session;
};

export const replayAvalonWakes = (
  { base, testCase, avalonFiles }: Sample,
  session: ReturnType<typeof avalonSessionReplay>,
  appServer: boolean,
  push: PushMessage,
  replayCalls: (calls: ReadonlyArray<Call> | undefined) => void,
) => {
  let firstWake = true;
  // The CLI's per-turn system position does not replay across all Messages routes. Keep its
  // context beside the same user content instead; the tail mark still follows the context.
  const pushContext = (context: string) => {
    if (session?.summary !== undefined) push("user", reminder(context));
    else push("system", text(context));
  };
  const pushPrompt = (prompt: string, files?: AvalonTurnFiles, context?: string) => {
    push("user", ...avalonTurnBlocks(files, prompt, base.codex !== undefined));
    const restoration = firstWake ? session?.restoration : undefined;
    if (firstWake && base.avalonClaude && !appServer && avalonSeatOf(testCase) === undefined) {
      const { cwd, platform, date } = base.environment;
      const environment = [
        `# Environment\nYou have been invoked in the following environment: \n - Primary working directory: ${cwd}\n - Platform: ${platform}`,
        base.deferredAnnouncement,
        "<total_tokens>15000000 tokens left</total_tokens>",
        context ?? (date === undefined ? undefined : `Today's date is ${date}.`),
        restoration,
      ]
        .filter(Boolean)
        .join("\n\n");
      pushContext(environment);
    } else {
      // A seat with its own system prompt still receives any deferred tool announcement.
      const deferredHere =
        firstWake && avalonSeatOf(testCase) !== undefined ? base.deferredAnnouncement : undefined;
      const perTurn = [deferredHere, context, restoration].filter(Boolean).join("\n\n");
      if (perTurn) pushContext(perTurn);
    }
    firstWake = false;
  };
  for (const turn of session?.earlier ?? []) {
    pushPrompt(turn.message, undefined, turn.context);
    replayCalls(turn.toolCalls);
    const sent = turn.reply ? sentBefore(testCase, turn.reply) : undefined;
    if (sent !== undefined) replayCalls([sent]);
    else if (turn.reply) push("assistant", text(turn.reply));
  }
  const { world } = testCase.setup;
  return {
    message: session?.last.message ?? fillAvalonRules(testCase.prompt, world),
    // Codex has no lead session to carry the instructions, so its prompt opens with them.
    leadPrefix:
      world?.avalonLead === true && base.codex !== undefined ? `${avalonLeadInstructions}\n\n` : "",
    finish: (prompt: () => string) => {
      if (testCase.prompt !== "") pushPrompt(prompt(), avalonFiles, session?.last.context);
      else if (session?.last.context) pushContext(session.last.context);
    },
  };
};

export const prepareEvalCase = Effect.fn("evaluateMcpToolUse.prepareCase")(function* (
  testCase: McpToolUseCase,
  arm: Arm = "tools",
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const question = testCase.setup.remoteQuestion;
  const leftOpen =
    question === undefined
      ? ""
      : openQuestionsText([
          {
            id: question.taskId,
            status: "completed",
            remoteChild: question,
            openQuestionRequestIds: [question.requestId],
          },
        ]);
  const withLeftOpen = (call: Call): Call =>
    question?.taskEnded === "result" &&
    Predicate.isObject(call.result) &&
    "taskId" in call.result &&
    call.result.taskId === question.taskId
      ? { ...call, result: { ...call.result, next: leftOpen.trimEnd() } }
      : call;
  const loadCalls = (calls: ReadonlyArray<Call> = []) =>
    Effect.forEach(calls, (call) =>
      call.resultFile === undefined
        ? Effect.succeed(withLeftOpen(call))
        : fs
            .readFileString(path.resolve(import.meta.dirname, "../..", call.resultFile))
            .pipe(Effect.map((result) => ({ ...call, result }))),
    );
  checkCarry(testCase);
  const setup = { ...testCase.setup };
  const loadTurn = <T extends { readonly toolCalls?: ReadonlyArray<Call> | undefined }>(turn: T) =>
    loadCalls(turn.toolCalls).pipe(Effect.map((toolCalls) => ({ ...turn, toolCalls })));
  if (setup.carry === undefined)
    setup.priorTurns = yield* Effect.forEach(setup.priorTurns ?? [], loadTurn);
  else
    setup.carry = { ...setup.carry, earlier: yield* Effect.forEach(setup.carry.earlier, loadTurn) };
  return {
    ...testCase,
    prompt:
      question === undefined || question.taskEnded === "result"
        ? testCase.prompt
        : question.taskEnded === "message"
          ? leftOpen + delegatedCompletionText([question.taskId])
          : remoteQuestionNotice(
              question.taskId,
              question.environmentId,
              question.threadId,
              question.requestId,
            ),
    expect: expectationsForLayout(testCase, arm),
    setup,
  };
});

export const requestEffort = (base: Base, explicit?: string) =>
  explicit ??
  base.codex?.reasoning.effort ??
  (base.avalonClaude
    ? compileClaudeModelSelection({
        instanceId: ProviderInstanceId.make(CLAUDE_PROVIDER),
        model: base.model,
      }).effort
    : undefined) ??
  "high";
