/**
 * What the Avalon dry run checks beyond the case schema: that each mocked answer is one Avalon's tool could
 * really give, and that the prompt's headings and quote labels are ones Avalon's prompt can carry.
 * Checks only, so not part of the grader hash.
 */
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import {
  humanMessageLabel,
  PROMPT_HEADINGS,
  QUOTE_LABELS,
} from "../../apps/server/src/avalon/lead/LeadPrompt.ts";
import {
  OPEN_QUESTION_HEADINGS,
  openQuestionsHeading,
} from "../../apps/server/src/avalon/questions/openQuestions.ts";
import { fillAvalonMock, isAvalonCase, AVALON_KEY_TOOLKIT, AVALON_TOOLKITS } from "./avalon.ts";
import type { McpToolUseCase } from "./run.ts";

type AvalonTool = {
  readonly successSchema: Schema.Top;
  readonly failureSchema: Schema.Top;
};
const AVALON_TOOLS: ReadonlyMap<string, AvalonTool> = new Map(
  AVALON_TOOLKITS.flatMap((toolkit) => Object.entries(toolkit.tools as Record<string, AvalonTool>)),
);
// A person's key has tools of its own, some named as an agent's are (`money_summary`).
const AVALON_KEY_TOOLS: ReadonlyMap<string, AvalonTool> = new Map(
  Object.entries(AVALON_KEY_TOOLKIT.tools as Record<string, AvalonTool>),
);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Sets "arg" at a call-input path, making the arrays and objects on the way. */
const echo = (
  into: Record<string, unknown>,
  [step, ...rest]: ReadonlyArray<string>,
  value: string,
): void => {
  if (step === undefined) return;
  if (rest.length === 0) {
    into[step] = value;
    return;
  }
  const next = (into[step] ??= /^\d+$/.test(rest[0]!) ? [] : {}) as Record<string, unknown>;
  echo(next, rest, value);
};

/**
 * An Avalon mock's answer as Avalon's code fills it in, with each field it echoes from the call standing
 * for any string the agent could send: `sent`, a time by default, so time builders run too.
 */
export const filledAvalonMock = (
  raw: unknown,
  world?: Parameters<typeof fillAvalonMock>[2],
  sent = "2026-11-18T19:00:00+05:30",
) => {
  const echoed: Record<string, unknown> = {};
  for (const [, path] of JSON.stringify(raw ?? null).matchAll(/\{\{ARG:([\w.]+)\}\}/g))
    echo(echoed, path!.split("."), sent);
  return fillAvalonMock(raw, echoed, world);
};

/** Each answer a mock can give, with where it sits in the mock. */
const answers = (mock: unknown, at: string): ReadonlyArray<{ at: string; answer: unknown }> => {
  if (isRecord(mock) && Array.isArray(mock.$sequence))
    return mock.$sequence.flatMap((one, n) => answers(one, `${at}.$sequence[${n}]`));
  if (isRecord(mock) && Array.isArray(mock.$when))
    return [
      ...mock.$when.flatMap((rule, n) =>
        answers(isRecord(rule) ? rule.result : undefined, `${at}.$when[${n}].result`),
      ),
      ...(mock.$else === undefined ? [] : answers(mock.$else, `${at}.$else`)),
    ];
  return [{ at, answer: mock }];
};

// Strict on extra keys: the tool's encoder never writes a key its schema lacks.
const STRICT = { onExcessProperty: "error", errors: "first" } as const;
const decoders = new Map<Schema.Top, (value: unknown) => string | undefined>();
const problemWith = (schema: Schema.Top, value: unknown) => {
  let decode = decoders.get(schema);
  if (decode === undefined) {
    const decodeExit = Schema.decodeUnknownExit(Schema.toCodecJson(schema as never), STRICT);
    decode = (one) => {
      const exit = decodeExit(one);
      if (Exit.isSuccess(exit)) return undefined;
      const error: unknown = Cause.squash(exit.cause);
      return (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").trim();
    };
    decoders.set(schema, decode);
  }
  return decode(value);
};

/**
 * Mocked answers no Avalon tool could give: each Avalon tool's answer must decode with its own success
 * schema, and a `$error` with its failure schema, which reaches the agent as that JSON. A mocked
 * tool that is neither Avalon's nor one the turn's catalog knows is a problem too.
 */
export const avalonMockProblems = (
  mocks: Readonly<Record<string, unknown>> | undefined,
  known: ReadonlySet<string>,
  world?: Parameters<typeof fillAvalonMock>[2],
): ReadonlyArray<string> =>
  Object.entries(mocks ?? {}).flatMap(([name, mock]) => {
    const tool = (world?.avalonKey === true ? AVALON_KEY_TOOLS : AVALON_TOOLS).get(name);
    if (tool === undefined && !known.has(name))
      return [`mocks ${name}, which no Avalon Flow toolkit or catalog has`];
    return answers(mock, name).flatMap(({ at, answer: raw }) => {
      if (raw === "default" && tool !== undefined)
        return [`${at} is "default", answered {"ok":true}, which ${name} never returns`];
      const answer = filledAvalonMock(raw, world, "arg");
      const unfilled = JSON.stringify(answer ?? null).match(/\{\{[^}]*\}\}/);
      if (unfilled !== null)
        return [`${at} has a placeholder Avalon Flow's code doesn't fill: ${unfilled[0]}`];
      if (tool === undefined) return [];
      const failed = isRecord(answer) && "$error" in answer;
      const problem = failed
        ? problemWith(tool.failureSchema, answer.$error)
        : problemWith(tool.successSchema, answer);
      return problem === undefined
        ? []
        : [`${at}${failed ? ".$error" : ""} is not an answer ${name} gives: ${problem}`];
    });
  });

/** Whether `text` is `shape` of some non-empty value, as Avalon fills a heading or label in. */
const fits = (text: string, shape: (value: string) => string) => {
  const [head = "", tail = ""] = shape("\u0000").split("\u0000");
  return text.length > head.length + tail.length && text.startsWith(head) && text.endsWith(tail);
};
const HEADINGS: ReadonlySet<string> = new Set([
  ...Object.values(PROMPT_HEADINGS),
  ...Object.values(OPEN_QUESTION_HEADINGS),
]);
const LABELS: ReadonlySet<string> = new Set(Object.values(QUOTE_LABELS));
const isHeading = (line: string) => HEADINGS.has(line) || fits(line, openQuestionsHeading);

/**
 * Headings and quote labels in an Avalon case's own text that Avalon's prompt never writes. The owner's
 * rules file is theirs, so headings under Standing rules, up to Avalon's next heading, are not checked;
 * text a `{{…}}` placeholder fills in is Avalon's own by construction.
 */
export const avalonPromptProblems = (text: string): ReadonlyArray<string> => {
  const problems: Array<string> = [];
  let inRules = false;
  for (const line of text.split("\n")) {
    if (line.startsWith("# ")) {
      if (isHeading(line)) inRules = line === PROMPT_HEADINGS.standingRules;
      else if (!inRules) problems.push(`heading Avalon Flow's prompt never writes: ${line}`);
    }
    const label = /^> BEGIN QUOTE: (.*)$/.exec(line)?.[1];
    if (label !== undefined && !LABELS.has(label) && !fits(label, humanMessageLabel))
      problems.push(`quote label Avalon Flow's prompt never writes: ${label}`);
  }
  return problems;
};

/** The text of an Avalon case Avalon's prompt writes: its prompt and the user turns before it. */
export const avalonCaseText = (testCase: {
  readonly prompt: string;
  readonly setup: {
    readonly carry?: { readonly earlier: ReadonlyArray<{ readonly prompt: string }> } | undefined;
    readonly priorTurns?:
      | ReadonlyArray<{ readonly role: string; readonly text?: string | undefined }>
      | undefined;
  };
}) =>
  [
    testCase.prompt,
    ...(testCase.setup.carry?.earlier ?? []).map((turn) => turn.prompt),
    ...(testCase.setup.priorTurns ?? [])
      .filter((turn) => turn.role === "user")
      .map((turn) => turn.text ?? ""),
  ].join("\n\n");

/** Kinds of fact Avalon Flow made before Spaces; a wait's key now starts `space_wait:`. */
const GONE_FACT =
  /\b(?:task_late|task_due_soon|task_stalled|waiting_long|theirs_late|to_confirm|invoice_overdue|quote_unanswered|retainer_due|renewal_due|budget_over|budget_near|worker_failed|client_quiet|client_cold|client_waiting_on_us|goal_behind|pr_open_long|pr_failing|pr_review_waiting|pr_ready|milestone_late|milestone_at_risk|project_no_plan|project_quiet|spec_changed|meeting_passed|meeting_soon|holder_removed|statement_missing|bank_alerts_unreadable|bank_sender_waiting|deal_no_next_step|deal_quiet|deal_date_passed|number_off|number_stale|entry_late|entry_check|sense_overflow|notice_due|payment_seen|repaid_seen|bill_due|bill_paid_seen|bill_mail_skipped):[\w-]+/g;
/** Pulse facts an Avalon case carries that nothing makes any more, so no agent is ever handed them. */
export const avalonFactProblems = (testCase: Pick<McpToolUseCase, "prompt" | "setup" | "expect">) =>
  [
    ...new Set(
      JSON.stringify([testCase.prompt, testCase.setup, testCase.expect]).match(GONE_FACT) ?? [],
    ),
  ].map((key) => `a fact Avalon Flow no longer makes: ${key}`);

/** What `avalon:dry` refuses in an Avalon case beyond the case schema: its mocks, headings, labels and facts. */
export const avalonCaseProblems = (testCase: McpToolUseCase, tools: ReadonlySet<string>) =>
  isAvalonCase(testCase)
    ? [
        ...avalonMockProblems(testCase.setup.mocks, tools, testCase.setup.world),
        ...avalonPromptProblems(avalonCaseText(testCase)),
        ...avalonFactProblems(testCase),
      ]
    : [];

/** Every answer of each mock a Avalon case has, filled in by Avalon's own builders, by tool name. */
export const filledAvalonMocks = (setup: McpToolUseCase["setup"]) =>
  Object.keys(setup.mocks ?? {})
    .toSorted()
    .map((name) => [
      name,
      answers(setup.mocks?.[name], name).map(({ answer }) => filledAvalonMock(answer, setup.world)),
    ]);
