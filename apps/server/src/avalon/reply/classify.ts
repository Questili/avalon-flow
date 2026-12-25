// oxlint-disable-next-line effecttsgo/node-builtin-import -- Reuse the HTTP status phrase table; this does not make HTTP calls.
import * as NodeHttp from "node:http";

import {
  ORCHESTRATION_V2_PROVIDER_PROCESS_START_FAILURE_CODE,
  type OrchestrationV2ProviderFailure,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
  type RunId,
} from "@t3tools/contracts";

/**
 * A failure no retry fixes: the model account needs signing in again (`signin`), cannot use
 * the lead's model (`access`), the provider doesn't know that model (`model`), or its program
 * exited before the turn began, such as a binary path to nothing (`program`). The codes and the
 * last message are the adapters'.
 */
export type SetupFailure = "signin" | "access" | "model" | "program";
export function setupFailure(failure: OrchestrationV2ProviderFailure): SetupFailure | null {
  if (failure.code === ORCHESTRATION_V2_PROVIDER_PROCESS_START_FAILURE_CODE) return "program";
  if (failure.message.includes("program exited before the turn started")) return "program";
  if (failure.code === "authentication_failed" || failure.code === "api_error_401") return "signin";
  if (failure.code === "api_error_403" || failure.class === "permission_error") return "access";
  if (
    ((failure.code === "api_error_400" || failure.code === "api_error_404") &&
      /\bmodel\b/i.test(failure.message)) ||
    (failure.class === "provider_error" && isExplicitModelError(failure))
  )
    return "model";
  return null;
}
/** Some adapters carry only a protocol error name or JSON-RPC code, not the HTTP status. */
export const isExplicitModelError = (failure: {
  readonly code: string | null | undefined;
  readonly message: string | null | undefined;
}) =>
  failure.code === "model_not_found" ||
  /\b(?:unknown model|model (?:not found|not supported)|model [^\s]+ (?:does not exist|is not supported|not found))\b/i.test(
    failure.message ?? "",
  );

/** A harness can write its HTTP diagnostic as assistant text without projecting a failure item. */
const isProviderHttpDiagnostic = (text: string) => {
  if (text.length > 600 || /[\r\n\u2028\u2029]/u.test(text)) return false;
  const match = /^API Error:[ \t]+([45]\d{2})(?:[ \t]+(.+))?$/u.exec(text);
  if (match === null) return false;
  const [, code, detail] = match;
  if (detail === undefined) return true;
  const phrase = Number(code) === 529 ? "Overloaded" : NodeHttp.STATUS_CODES[Number(code)];
  if (detail.toLowerCase() === phrase?.toLowerCase()) return true;
  if (!detail.startsWith("{") && !detail.startsWith("[")) return false;
  try {
    JSON.parse(detail);
    return true;
  } catch {
    return false;
  }
};

/** Some harnesses also put their terminal diagnostic in the assistant transcript. */
export function isProviderErrorText(text: string, failure: OrchestrationV2ProviderFailure) {
  const line = normalized(text);
  return (
    line !== "" &&
    (line === normalized(failure.message) ||
      line.startsWith("API Error:") ||
      // Claude's sign-in lines, such as "Your apiKeyHelper script is failing · … · Run /status …".
      (setupFailure(failure) === "signin" &&
        !text.trim().includes("\n") &&
        / · .*(?:\/login|\/status|re-authenticate|API key)\b/i.test(line)))
  );
}
/** The setup failure that ended a run from `rootRunId` on, if one did. */
export function setupFailureIn(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "turnItems">,
  rootRunId: RunId,
): SetupFailure | null {
  const root = projection.runs.find((run) => run.id === rootRunId);
  if (root === undefined) return null;
  const runs = new Set(
    projection.runs.filter((run) => run.ordinal >= root.ordinal).map((run) => run.id),
  );
  for (const item of projection.turnItems) {
    // A retry the provider recovered from leaves its error item `completed`: it ended nothing.
    if (item.type !== "error" || item.status !== "failed") continue;
    if (item.runId === null || !runs.has(item.runId)) continue;
    const found = setupFailure(item.failure);
    if (found !== null) return found;
  }
  return null;
}

/** Short text before a tool needs evidence of an answer beyond its formatting. */
const NOTE_MAX_CHARS = 160;
/** Presence labels are cut to this length. */
const LABEL_MAX_CHARS = 60;

/** Avalon asks this once when a turn owed words and ended with none (`AvalonReplyBridge.complete`). */
export const UPDATES_RESCUE_PROMPT =
  "You ended with only updates, and an update is not your reply. Write your reply now as plain text.";

export const RESCUE_PROMPT =
  "You ended without a reply anyone can see: your thinking is never shown. Write your reply now as plain text.";
/** The same, when the turn's only answer was a chart, visual or file with no words beside it. */
export const CAPTION_PROMPT =
  "What you posted is in the chat with no words beside it. Say in one line what it shows.";

export const normalized = (text: string) => text.trim().replace(/\s+/g, " ");
// Only case, spacing and the closing ? or . differ: "$1.00?" and "$100." stay different.
const comparable = (text: string) =>
  normalized(text)
    .toLowerCase()
    .replace(/[?.]+$/u, "")
    .trimEnd();
// Words that carry a sentence's meaning: three letters or more, or any with a digit.
const meaningful = (text: string) =>
  new Set(
    normalized(text)
      .toLowerCase()
      .split(/[\s,;:!?()"“”]+/u)
      .map((word) => word.replace(/^[.'’]+|[.'’]+$/gu, ""))
      .filter((word) => word.length >= 3 || /\d/.test(word)),
  );
/** Most of what the sentence says, the question already says: a restatement, not news. */
const restates = (sentence: string, earlier: ReadonlySet<string>) => {
  const words = [...meaningful(sentence)];
  return (
    words.length >= 3 && words.filter((word) => earlier.has(word)).length / words.length >= 0.6
  );
};
// Odd entries are the separators, kept so a shortened text reads as it was written.
const SENTENCE_BREAK = /((?<=[.?!])[ \t]+|\n+)/;
const sentencesOf = (text: string) =>
  text.split(SENTENCE_BREAK).filter((part, index) => index % 2 === 0 && part.trim() !== "");
// The eval grader still uses segment-level comparison for its historical status-inclusive view.
export const repeats = (text: string, said: string) => {
  const earlier = new Set(sentencesOf(said).map(comparable));
  const parts = sentencesOf(text);
  const length = (list: ReadonlyArray<string>) => list.reduce((sum, one) => sum + one.length, 0);
  const repeated = length(parts.filter((part) => earlier.has(comparable(part))));
  return parts.length > 0 && repeated >= 0.8 * length(parts);
};
export function uniqueParagraphs(text: string): string {
  const seen = new Set<string>();
  const parts = text.split(/(\r?\n(?:[ \t]*\r?\n)+)/);
  const kept: Array<string> = [];
  let fence: string | undefined;
  for (let index = 0; index < parts.length; index += 2) {
    const part = parts[index]!;
    // Blank lines inside code fences do not separate prose paragraphs.
    let code = fence !== undefined;
    for (const [, marker, tail] of part.matchAll(/^ {0,3}(`{3,}|~{3,})(.*)$/gm)) {
      if (fence === undefined) {
        if (marker![0] === "`" && tail!.includes("`")) continue;
        fence = marker;
      } else if (marker![0] === fence[0] && marker!.length >= fence.length && tail!.trim() === "") {
        fence = undefined;
      }
      code = true;
    }
    const key = normalized(part);
    if (!code && (key === "" || seen.has(key))) continue;
    if (!code) seen.add(key);
    if (kept.length > 0) kept.push(parts[index - 1]!);
    kept.push(part);
  }
  return kept.join("");
}

/** A reply less the sentences that repeat or restate a card's question, which the card asks. */
export const withoutAsked = (text: string, questions: ReadonlyArray<string>) => {
  const wanted = new Set(questions.map(comparable).filter((one) => one !== ""));
  if (wanted.size === 0) return text;
  const earlier = questions.map(meaningful);
  const parts = text.split(SENTENCE_BREAK);
  const kept: Array<string> = [];
  let dropped = false;
  // The widest break since the last kept sentence: a dropped one never joins two lines.
  let gap = "";
  for (let index = 0; index < parts.length; index += 2) {
    const sentence = parts[index]!;
    const before = parts[index - 1] ?? "";
    if (before.split("\n").length >= gap.split("\n").length) gap = before;
    if (wanted.has(comparable(sentence)) || earlier.some((words) => restates(sentence, words)))
      dropped = true;
    else if (sentence.trim() !== "") {
      kept.push(`${kept.length === 0 ? "" : gap}${sentence}`);
      gap = "";
    }
  }
  return dropped ? kept.join("").trim() : text;
};

/** What follows a segment in its run. */
export type SegmentNext = "ask" | "tool" | "text" | "end";
export type SegmentClass = "post" | "note" | "empty" | "dropped";

const INSPECTION_VERB = /^(?:read|check|look|pull|fetch|search|open|inspect)(ing)?\b/i;
const INSPECTION_TARGET =
  /^\s+(?:at|for|up|through|into|the|its|this|that|your|our|my|these|those|\S+['’]s|files?|docs?|fields?|invoices?|payments?|records?|rows?)\b/i;
/** Work about to start, unlike "for now", "by now" or "from now on". */
const AT_ONCE =
  /(?<!\b(?:for|from|by|until|till)\s)\bnow\b(?!\s+on\b)|\bimmediately\b|\bfirst[.!?…]*$/i;
/** After a listed verb, words only a step has: "Check the invoices", "Check if CI is green". */
const STEP_TARGET =
  /^\s+(?:the|its|this|that|your|our|my|these|those|if|whether|what|which|who|why|how|when|where)\b/i;
/**
 * A listed fact whose first word only looks like a step: "Pull request #7 approved", "Search console
 * up 40%", "Open invoices 2", "Check suite green".
 */
const LISTED_FACT = new RegExp(
  [
    String.raw`^pull requests?\b(?!\s+(?:from|for|list|details)\b)`,
    String.raw`\d\s?%`,
    String.raw`\b(?:up|down)\s+\p{Sc}?\d`,
    String.raw`s\s+(?:\p{Pd}\s+)?\p{Sc}?\d[\d,.]*$`,
    String.raw`[✅✔✓❌✗🟢🔴]`,
    String.raw`(?<!\b(?:is|are)\s)\b(?:approved|blocked|cancelled|cleared|closed|completed?|declined|delivered|deployed|disabled|done|enabled|expired|failed|failing|fixed|flat|green|live|merged|passed|passing|pending|ready|rebuilt|red|rejected|resolved|settled|steady|unchanged|verified)[.!]?$`,
  ].join("|"),
  "iu",
);
const preToolSentence = (sentence: string, listed = false) => {
  const line = sentence.trim().replace(/^(?:ok(?:ay)?|alright)[,:]?\s+/i, "");
  const step = line.replace(/^(?:now|first|next)[,:]?\s+/i, "");
  const promised = /^i(?:['’]ll| will)\s+/i.exec(step);
  if (promised !== null) {
    if (step !== line) return "note";
    // "I'll leave it there for now" or "I'll pay Orbit first" closes an answer; a check starts work.
    return INSPECTION_VERB.test(step.slice(promised[0].length)) && AT_ONCE.test(step)
      ? "note"
      : "post";
  }
  const action = step.replace(/^(?:let me|i(?: need to|['’]m going to|['’]m| am))\s+/i, "");
  const verb = INSPECTION_VERB.exec(action);
  if (verb === null) return null;
  if (action !== step) return "note";
  const target = action.slice(verb[0].length);
  if (verb[1] !== undefined) return INSPECTION_TARGET.test(target) ? "note" : null;
  if (!listed || !/^\s/.test(target) || target.includes(":")) return null;
  return STEP_TARGET.test(target) || !LISTED_FACT.test(action.trim()) ? "note" : null;
};

const isSubstantive = (text: string) => {
  if (text.length > NOTE_MAX_CHARS || text.includes("```")) return true;
  const closing = preToolSentence(sentencesOf(text).at(-1) ?? "");
  if (closing === "note") return false;
  const list = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/m.exec(text);
  if (list === null) return /\n[ \t]*\r?\n/.test(text);
  // A checklist can name the action in its introduction or in the first step itself.
  const intro = text.slice(0, list.index);
  const first = text.slice(list.index + list[0].length).split("\n", 1)[0]!;
  return (
    preToolSentence(sentencesOf(intro).at(-1) ?? "") !== "note" &&
    preToolSentence(first, true) !== "note"
  );
};

/** Short text before a tool is usually status, except before a person's question card. */
export function classifySegment(
  text: string,
  next: SegmentNext | null,
  startedByPerson = false,
  finalAnswer = false,
): SegmentClass | null {
  const trimmed = text.trim();
  if (trimmed === "") return "empty";
  if (isProviderHttpDiagnostic(trimmed)) return "dropped";
  if (finalAnswer) return "post";
  if (next === "end" || next === "text" || (next === "ask" && startedByPerson)) return "post";
  if (isSubstantive(trimmed)) return "post";
  // Unknown yet: a short segment waits for the next item or the run's end.
  return next === null ? null : "note";
}

export function cutLabel(text: string): string {
  const line = text.trim().split("\n")[0]?.trim() ?? "";
  const chars = Array.from(line);
  return chars.length <= LABEL_MAX_CHARS
    ? line
    : `${chars.slice(0, LABEL_MAX_CHARS - 1).join("")}…`;
}

const TOOL_TYPES: ReadonlySet<OrchestrationV2TurnItem["type"]> = new Set([
  "command_execution",
  "file_change",
  "file_search",
  "web_search",
  "dynamic_tool",
  "subagent",
]);
export const isToolItem = (item: OrchestrationV2TurnItem) => TOOL_TYPES.has(item.type);

const ASK_TOOL = /(?:^|__|\.)avalon_ask$/;
const SKIP_TOOL = /(?:^|__|\.)avalon_skip$/;
const TOOL_CALL = /(?:^|__|\.)tool_call$/;

/** Unwraps a `tool_call` proxy item to the real tool name and arguments for all Avalon readers. */
export function resolveToolItem(item: OrchestrationV2TurnItem): OrchestrationV2TurnItem {
  if (item.type !== "dynamic_tool" || !TOOL_CALL.test(item.toolName ?? "")) return item;
  const input = item.input;
  if (typeof input !== "object" || input === null || Array.isArray(input)) return item;
  const name = "name" in input && typeof input.name === "string" ? input.name.trim() : "";
  if (name === "") return item;
  return {
    ...item,
    toolName: name as typeof item.toolName,
    input: "arguments" in input ? input.arguments : undefined,
  };
}

export const replyNextForTool = (name: string): "ask" | "tool" | "end" =>
  SKIP_TOOL.test(name) ? "end" : ASK_TOOL.test(name) ? "ask" : "tool";
export const toolNext = (item: OrchestrationV2TurnItem) => {
  const resolved = resolveToolItem(item);
  return replyNextForTool(resolved.type === "dynamic_tool" ? (resolved.toolName ?? "") : "");
};

// The presence line's only words, as a colleague would say them: fixed text, never tool
// arguments or model text, and never a tool's name or how Avalon works inside.
export const PHASE_LABELS = {
  queued: "Finishing something else",
  held: "Waiting until tomorrow",
  preparing: "Catching up",
  // Its agent is paused: the message waits for Resume, with no timer and no Stop.
  paused: "Waiting until it's resumed",
  thinking: "Thinking",
  writing: "Writing a reply",
  tool: "Working",
  attachments: "Looking at what you sent",
  bills: "Reading bills",
  // A secret request waits on the owner's answer, however long, not on the agent.
  secret: "Waiting for you",
} as const;
// Null leaves the line as it was: the call is bookkeeping, not work the owner waits on.
const TOOL_LABELS: ReadonlyArray<readonly [RegExp, string | null]> = [
  [/(?:^|__|\.)(?:memory_search|memory_read|Read|Grep|Glob)$/, "Checking my notes"],
  [/(?:^|__|\.)memory_\w+$/, "Making a note"],
  [/(?:^|__|\.)avalon_defer$/, "Setting a reminder"],
  [/(?:^|__|\.)avalon_leads$/, "Checking who handles this"],
  [/(?:^|__|\.)avalon_computer$/, "Checking Avalon Flow's computer"],
  [/(?:^|__|\.)avalon_why_read$/, "Looking up why"],
  [/(?:^|__|\.)people_read$/, "Checking who's on the team"],
  [/(?:^|__|\.)people_update$/, "Updating a profile"],
  [/(?:^|__|\.)away_set$/, "Noting when you're away"],
  [/(?:^|__|\.)avalon_hand_off$/, "Passing this on"],
  [/(?:^|__|\.)handover$/, "Preparing an access card"],
  [/(?:^|__|\.)(?:delegate_task|Agent)$/, "Starting a task"],
  [/(?:^|__|\.)avalon_helpers$/, "Starting helpers"],
  [/(?:^|__|\.)team_(?:open|say)$/, "Talking it over with the team"],
  [/(?:^|__|\.)avalon_take_private$/, "Answering you directly"],
  [/(?:^|__|\.)avalon_relay$/, "Passing this on"],
  [/(?:^|__|\.)people_read$/, "Checking who's on the team"],
  [/(?:^|__|\.)pulse_read$/, "Checking what needs attention"],
  [/(?:^|__|\.)pulse_handle$/, null],
  [/(?:^|__|\.)pulse_nudge$/, "Nudging a teammate"],
  [ASK_TOOL, "Writing a question"],
  [/(?:^|__|\.)message_withdraw$/, "Taking back a message"],
  [/(?:^|__|\.)message_replace$/, "Updating a message"],
  [/(?:^|__|\.)agent_update$/, "Updating an agent"],
  [/(?:^|__|\.)avalon_chart$/, "Drawing a chart"],
  [/(?:^|__|\.)avalon_visual$/, "Putting a visual together"],
  [/(?:^|__|\.)avalon_schedule$/, "Setting up a schedule"],
  [/(?:^|__|\.)avalon_schedule_control$/, "Updating a schedule"],
  [/(?:^|__|\.)avalon_cancel$/, "Cancelling it"],
  [/(?:^|__|\.)avalon_github_review$/, "Reviewing a pull request"],
  [/(?:^|__|\.)avalon_github_diff$/, "Reading a pull request"],
  [/(?:^|__|\.)avalon_github_read$/, "Reading a repository"],
  [/(?:^|__|\.)avalon_github_review_ask$/, "Starting a pull request review"],
  [/(?:^|__|\.)avalon_github_link$/, "Linking GitHub to a record"],
  [/(?:^|__|\.)avalon_github_watch$/, "Checking which repos Avalon Flow watches"],
  [/(?:^|__|\.)avalon_github_\w+$/, "Checking GitHub"],
  [/(?:^|__|\.)files_(?:list|read)$/, "Reading files"],
  [/(?:^|__|\.)avalon_chat_search$/, "Searching chat"],
  [/(?:^|__|\.)avalon_chat_read$/, "Reading the chat"],
  [/(?:^|__|\.)avalon_chat_post$/, "Writing"],
  [
    /(?:^|__|\.)(?:avalon_react|avalon_journal|avalon_send|avalon_skip|tool_search|tool_call)$/,
    null,
  ],
  [/(?:^|__|\.)(?:space_map|space_guide|space_find)$/, "Looking in your Spaces"],
  [/(?:^|__|\.)space_draft$/, "Drafting a Space"],
  [/(?:^|__|\.)space_check$/, "Checking the draft"],
  [/(?:^|__|\.)space_publish_ask$/, "Preparing the publish card"],
  [/(?:^|__|\.)space_manage_ask$/, "Preparing a card for an owner"],
  [/(?:^|__|\.)space_do$/, "Updating a Space"],
  [/(?:^|__|\.)space_import$/, "Checking the rows to add"],
  [/(?:^|__|\.)space_trigger$/, "Managing Space triggers"],
  [/(?:^|__|\.)company_\w+$/, "Reading the company profile"],
  [/(?:^|__|\.)(?:doc_create|avalon_document)$/, "Making a doc"],
  [/(?:^|__|\.)(?:doc_read|doc_history)$/, "Reading a doc"],
  [/(?:^|__|\.)docs_search$/, "Searching docs"],
  [/(?:^|__|\.)doc_\w+$/, "Editing a doc"],
  [/(?:^|__|\.)mail_rule$/, "Suggesting a mail rule"],
  [/(?:^|__|\.)bills_add$/, "Adding a bill"],
  [/(?:^|__|\.)bills_list$/, "Checking the bill batch"],
  [/(?:^|__|\.)bill_set$/, "Updating bills"],
  [/(?:^|__|\.)bill_recut$/, "Sending a photo back to be cut"],
  [/(?:^|__|\.)bill_read$/, "Reading bills"],
  [/(?:^|__|\.)bill_cut$/, "Splitting a page of bills"],
  [/(?:^|__|\.)avalon_recipes$/, "Checking how files are made"],
  [/(?:^|__|\.)avalon_recipe_undo$/, "Undoing a change"],
  [/(?:^|__|\.)web_page$/, "Reading a web page"],
  [/(?:^|__|\.)avalon_connection_tools$/, "Checking connected apps"],
  [/(?:^|__|\.)avalon_connection_offer$/, "Asking you to connect an app"],
  [/(?:^|__|\.)avalon_connection_note$/, "Noting what an account is for"],
  [/(?:^|__|\.)avalon_connection_key$/, "Asking you for a connection's key"],
];
// A connected app's call reads by what it touches: its tool name picks the words, never shows.
const CONNECTION_LABELS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(?:mail_send|mail_reply)$/, "Writing an email"],
  [/^mail_/, "Reading mail"],
  [/^calendar_/, "Checking the calendar"],
];
const TYPE_LABELS: Partial<Record<OrchestrationV2TurnItem["type"], string>> = {
  file_search: "Checking my notes",
  command_execution: "Running a step",
  file_change: "Editing files",
  web_search: "Searching the web",
};
const CONNECTION_CALL = /(?:^|__|\.)avalon_connection_call$/;
const connectionLabel = (input: unknown) => {
  const tool =
    typeof input === "object" && input !== null && "tool" in input && typeof input.tool === "string"
      ? input.tool
      : "";
  return CONNECTION_LABELS.find(([pattern]) => pattern.test(tool))?.[1] ?? "Using a connected app";
};
export function toolLabel(item: OrchestrationV2TurnItem): string | null {
  const resolved = resolveToolItem(item);
  const byType = TYPE_LABELS[resolved.type];
  if (byType !== undefined) return byType;
  const name =
    resolved.type === "dynamic_tool" ? (resolved.toolName ?? "") : (resolved.title ?? "");
  if (resolved.type === "dynamic_tool" && CONNECTION_CALL.test(name))
    return connectionLabel(resolved.input);
  return listedToolLabel(name);
}

export function toolNameLabel(name: string): string | null {
  return CONNECTION_CALL.test(name) ? connectionLabel(undefined) : listedToolLabel(name);
}

function listedToolLabel(name: string): string | null {
  const found = TOOL_LABELS.find(([pattern]) => pattern.test(name));
  return found === undefined ? PHASE_LABELS.tool : found[1];
}
