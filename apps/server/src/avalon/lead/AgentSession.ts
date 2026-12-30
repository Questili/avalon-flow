import type { AvalonAgentId, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Brand from "effect/Brand";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import * as AvalonBlocks from "../blocks/AvalonBlocks.ts";
import * as McpToolPolicy from "../mcp/toolPolicy.ts";
import { McpInvocationContext } from "../../mcp/McpInvocationContext.ts";
import * as McpToolExposure from "../../mcp/McpToolExposure.ts";
import { ServerConfig } from "../../config.ts";
import { toolDirectories } from "../gendocs/toolchain.ts";
import { AvalonGitHubLogin } from "../connections/GitHubLogin.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { approvalOf } from "../questions/approval.ts";
import { aborted, effectiveAudience, SESSION_REFUSAL, SHARED_THREAD_PREFIX } from "./Audience.ts";
import { markFileRead, markOutside, outsideRead, OUTSIDE_TOOLS } from "./OutsideContent.ts";
import { PAGE_NOT_GIVEN } from "../sales/text.ts";
import { type CompanyWork, AvalonAgentSessionPolicy, workOfId } from "./sessionPolicy.ts";
import { isLeadTool, listedOnSharedThread, secretAddressee } from "./SharedTools.ts";
import { BILLS_REFUSAL, BILLS_THREAD_PREFIX, BILLS_TOOLS } from "./billsOnly.ts";
import { TRIAGE_REFUSAL, TRIAGE_THREAD_PREFIX, TRIAGE_TOOLS } from "./outsideTriage.ts";
import {
  REVIEW_ASKED_THREAD_PREFIX,
  REVIEW_SEARCH_REFUSAL,
  REVIEW_THREAD_PREFIX,
  REVIEW_TOOLS,
} from "./outsideReview.ts";
import {
  alwaysOutsideWork,
  CODING_T3_TOOLS,
  isEngineeringDomain,
  LEAD_T3_TOOLS,
} from "./t3Tools.ts";
import { isT3Tool } from "./t3Calls.ts";
import { isDiscoveryTool } from "./toolCatalog.ts";
import { leadToolNames, leadToolSummaries } from "./leadToolIndex.ts";
import { wakeupOfActiveRun, wakeupOfRuns } from "../chat/wakeupRuns.ts";
import { typedSql } from "../chat/keySent.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { seatOf } from "./characterDefaults.ts";
import {
  HELPER_SESSION_REFUSAL,
  HELPER_TOOLS,
  helperAsker,
  isHelperTurn,
  AvalonResearchHelper,
} from "./helperTurn.ts";
import { leftToHome, seatHomeOf } from "./seatHome.ts";
import { LEFT } from "../pulse/leftForCheckIn.ts";

const leadT3Tools: ReadonlySet<string> = new Set(LEAD_T3_TOOLS);
const codingT3Tools: ReadonlySet<string> = new Set(CODING_T3_TOOLS);

export type RecordedToolAttempt = string & Brand.Brand<"AvalonRecordedToolAttempt">;
const knownTool = Brand.nominal<RecordedToolAttempt>();
export const toolAttempt = (name: string) =>
  isT3Tool(name) ||
  name === McpToolExposure.TOOL_CALL ||
  isLeadTool(name) ||
  Object.hasOwn(OUTSIDE_TOOLS, name)
    ? knownTool(name)
    : ("unknown_tool" as const);

type Turn = { orgId: AvalonOrgId; agentId: AvalonAgentId; wakeupId: string };

/** What `companyWork` found, the company turn the thread's tools follow, and its agent if known. */
export type Work = {
  readonly work: CompanyWork;
  readonly turn: Turn | undefined;
  readonly agent?: Agent | undefined;
};

/** `Work` plus the root delegated child thread when `work === "task"`. */
export type WorkWithTask = Work & {
  readonly taskRoot?: ThreadId | undefined;
};

/** Outside-read scope for a delegated task tree, kept apart from its parent's delegating turn. */
export const taskOutsideTurn = (turn: Turn, taskRoot: ThreadId): Turn => ({
  orgId: turn.orgId,
  agentId: turn.agentId,
  wakeupId: `task:${taskRoot}`,
});

type Agent = {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly personId: AvalonPersonId | undefined;
};

const NONE: Work = { work: "none", turn: undefined };

/** A thread Avalon started, by its agent-thread row or wake-ups; `ended` once Avalon stopped using it. */
const agentThread = Effect.fnUntraced(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<Agent & { personId: AvalonPersonId | null; ended: number }>`
    SELECT t.org_id AS "orgId", t.agent_id AS "agentId", a.owner_person_id AS "personId",
      t.ended_at IS NOT NULL AS ended
    FROM avalon_agent_threads t
    LEFT JOIN avalon_agents a ON a.org_id = t.org_id AND a.agent_id = t.agent_id
    WHERE t.thread_id = ${threadId} LIMIT 1`;
  if (row !== undefined)
    return {
      ended: row.ended === 1,
      agent: { orgId: row.orgId, agentId: row.agentId, personId: row.personId ?? undefined },
    };
  const woken = yield* sql`SELECT 1 FROM avalon_wakeups WHERE thread_id = ${threadId} LIMIT 1`;
  return woken.length > 0 || workOfId(threadId) !== "none"
    ? { ended: false, agent: undefined }
    : undefined;
});

/**
 * Whether a person has ever typed or steered into the thread: a message T3 never deletes, so once
 * set the mark holds, whatever an agent or T3 starts in it later. Unknown authorship counts as one.
 */
const personLed = Effect.fnUntraced(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const typed = yield* sql`SELECT 1 FROM orchestration_v2_projection_messages
    WHERE thread_id = ${threadId} AND role = 'user'
      AND COALESCE(json_extract(payload_json, '$.createdBy'), 'user') NOT IN ('agent', 'system')
    LIMIT 1`;
  return typed.length > 0;
});

const findWork = Effect.fnUntraced(function* (
  threadId: ThreadId,
): Effect.fn.Return<WorkWithTask, SqlError.SqlError, SqlClient.SqlClient> {
  if (workOfId(threadId) === "dream") return { work: "dream", turn: undefined };
  const sql = yield* SqlClient.SqlClient;
  const own = yield* agentThread(threadId);
  if (own?.ended === true) return { work: "ended", turn: undefined, agent: own.agent };
  // The calling run's own wake-up, as Avalon's own tools find it: none in a run no wake-up owns.
  const [running] = yield* wakeupOfActiveRun(sql, threadId);
  if (own !== undefined || running !== undefined)
    return { work: "agent", turn: running, agent: own?.agent };
  const chain = [threadId as string];
  for (;;) {
    const current = chain.at(-1)!;
    const [link] = yield* sql<{ threadId: string; runId: string | null }>`
      SELECT s.thread_id AS "threadId", s.run_id AS "runId"
      FROM orchestration_v2_projection_subagents s
      WHERE s.child_thread_id = ${current} AND s.origin = 'app_owned' ORDER BY s.subagent_id LIMIT 1`;
    if (link === undefined) return NONE;
    if (chain.includes(link.threadId)) return { work: "ended", turn: undefined };
    const root = yield* agentThread(link.threadId);
    if (root === undefined) {
      chain.push(link.threadId);
      continue;
    }
    // Under an agent thread Avalon ended, a task keeps its turn only for work a company caller started.
    if (root.ended)
      for (const thread of chain)
        if (yield* personLed(thread)) return { work: "ended", turn: undefined, agent: root.agent };
    const [turn] =
      link.runId === null
        ? []
        : yield* wakeupOfRuns(
            sql,
            sql`SELECT run_id, thread_id, ordinal, payload_json FROM orchestration_v2_projection_runs
              WHERE run_id = ${link.runId} AND thread_id = ${link.threadId}`,
            sql`w.thread_id = ${link.threadId}`,
          );
    return { work: "task", turn, taskRoot: ThreadId.make(current), agent: root.agent };
  }
});

/**
 * What a thread is to the company, from facts that never change: a thread Avalon started (its id, its
 * agent-thread row, its wake-ups), or one delegated from such a thread at any depth. Every adapter's
 * session plan and the tool gate ask this. A lookup that fails answers `ended`, the strictest.
 */
export const companyWorkWithTask = Effect.fn("AvalonAgentSession.companyWorkWithTask")(
  findWork,
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon couldn't tell whose work a thread is; treating it as ended", {
      cause,
    }).pipe(Effect.as<WorkWithTask>({ work: "ended", turn: undefined })),
  ),
);

export const companyWork = Effect.fn("AvalonAgentSession.companyWork")(function* (
  threadId: ThreadId,
) {
  const { taskRoot: _taskRoot, ...found } = yield* companyWorkWithTask(threadId);
  return found satisfies Work;
});

/** The company turn a thread's built-in tools follow, if any. */
const governingTurn = (threadId: ThreadId) =>
  Effect.map(companyWork(threadId), (found) => found.turn);

const ANSWER_REFUSAL =
  "Not started: someone else's answer woke you, and this starts only on the owner's word. Tell the owner what you would start and ask in one line whether to go on.";

const followsOthersAnswer = Effect.fn("AvalonAgentSession.followsOthersAnswer")(function* (
  turn: Turn,
) {
  const sql = yield* SqlClient.SqlClient;
  // The first card carries the asking turn. A card raised again cannot replace that provenance.
  const rows = yield* sql`SELECT 1 FROM avalon_events e
    LEFT JOIN avalon_questions q ON q.org_id = e.org_id AND q.agent_id = e.agent_id
      AND q.question_id = json_extract(e.json, '$.subject.questionId')
    LEFT JOIN avalon_agents a ON a.org_id = e.org_id AND a.agent_id = e.agent_id
    LEFT JOIN avalon_widgets card ON card.org_id = q.org_id AND card.widget_id = q.widget_id
    LEFT JOIN avalon_messages m ON m.org_id = card.org_id AND m.message_id = card.message_id
    LEFT JOIN avalon_wakeups asked ON asked.org_id = q.org_id AND asked.agent_id = q.agent_id
      AND asked.wakeup_id = m.source_wakeup_id
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId} AND e.wakeup_id = ${turn.wakeupId}
      AND e.tag = 'deferral.due' AND json_extract(e.json, '$.subject.type') = 'question'
      AND json_extract(e.json, '$.subject.answered') = 1
      AND (q.person_id IS NOT a.owner_person_id
        OR (q.for_person_id IS NOT NULL AND q.for_person_id IS NOT a.owner_person_id)
        OR asked.audience IS NOT 'owner_only' OR asked.shared_since IS NOT NULL
        OR asked.aborted_at IS NOT NULL)
    LIMIT 1`;
  if (rows.length > 0) return true;
  const left = yield* sql`SELECT 1 FROM avalon_events e
    JOIN avalon_agents a ON a.org_id = e.org_id AND a.agent_id = e.agent_id
    JOIN avalon_pulse_told t ON t.org_id = e.org_id AND t.event_id = e.event_id
    JOIN avalon_held_posts h ON h.org_id = t.org_id AND t.fact_key = ${LEFT} || h.hold_id
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId} AND e.wakeup_id = ${turn.wakeupId}
      AND e.tag = 'pulse' AND h.relay_json IS NOT NULL
      AND json_extract(h.relay_json, '$.personId') IS NOT a.owner_person_id
    LIMIT 1`;
  return left.length > 0;
});

/** Whether `person` typed a chat message this turn answers: a schedule or card tap asks no shell. */
const typedInTurn = Effect.fnUntraced(function* (turn: Turn, person: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_events e
    JOIN avalon_messages m ON m.org_id = e.org_id
      AND m.message_id = json_extract(e.json, '$.messageId')
      AND m.chat_id = json_extract(e.json, '$.chatId')
      AND ${sql.literal(typedSql("m"))} AND m.kind IS NOT 'widget_action'
      AND m.author_person_id = ${person}
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId}
      AND e.wakeup_id = ${turn.wakeupId} AND e.tag = 'chat.message' LIMIT 1`;
  return rows.length > 0;
});

/**
 * Why a thread's built-in tools (shell, edits, web, sub-agents) may not run now, or `undefined`
 * when they may. A delegated task follows its asking turn, including its provenance.
 */
export const fullSessionRefusal = Effect.fn("AvalonAgentSession.fullSessionRefusal")(
  function* (threadId: ThreadId) {
    const { work, turn, taskRoot } = yield* companyWorkWithTask(threadId);
    if (turn === undefined) return SESSION_REFUSAL.none;
    // A helper started for one owner-level asker has the shell their own chat would give them.
    const helper = work === "task" && (yield* isHelperTurn(turn));
    const asker = helper ? yield* helperAsker(turn) : undefined;
    if (
      helper &&
      (asker === undefined ||
        !(yield* ownerLevel(turn.orgId, asker)) ||
        !(yield* typedInTurn(turn, asker)))
    )
      return HELPER_SESSION_REFUSAL;
    if ((yield* approvalOf(turn))._tag !== "none") return SESSION_REFUSAL.approved;
    if (yield* aborted(turn)) return SESSION_REFUSAL.aborted;
    if (asker === undefined && (yield* effectiveAudience(turn)) !== "owner_only")
      return SESSION_REFUSAL.shared;
    if (yield* followsOthersAnswer(turn)) return ANSWER_REFUSAL;
    if (yield* outsideRead(turn)) return SESSION_REFUSAL.outside;
    if (taskRoot !== undefined && (yield* outsideRead(taskOutsideTurn(turn, taskRoot))))
      return SESSION_REFUSAL.outside;
    return undefined;
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon full-session check failed; refusing", { cause }).pipe(
      Effect.as<string | undefined>(SESSION_REFUSAL.none),
    ),
  ),
);

/**
 * A session's own web search or page fetch: its results are outside text, so the turn it follows
 * is marked before they reach the model, by the page's host when it has one. No such turn, or a
 * failed mark, refuses it.
 */
export const webSearchRefusal = Effect.fn("AvalonAgentSession.webSearchRefusal")(
  function* (threadId: ThreadId, host?: string) {
    const { work, turn, taskRoot } = yield* companyWorkWithTask(threadId);
    if (turn === undefined) return SESSION_REFUSAL.none;
    if (yield* aborted(turn)) return SESSION_REFUSAL.aborted;
    if (work === "task" && (yield* isHelperTurn(turn))) return HELPER_SESSION_REFUSAL;
    const target = taskRoot === undefined ? turn : taskOutsideTurn(turn, taskRoot);
    yield* markOutside(target, host === undefined ? "web search" : `web:${host.slice(0, 120)}`);
    return undefined;
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon web search check failed; refusing", { cause }).pipe(
      Effect.as<string | undefined>(SESSION_REFUSAL.none),
    ),
  ),
);

export const workerToolScope = (name: string) => {
  // A delegated task talks to no one in a chat, so no card there would reach the owner.
  if (name === "request_secret") return "none";
  if (codingT3Tools.has(name)) return "engineering";
  return leadT3Tools.has(name) || name === McpToolExposure.TOOL_SEARCH ? "any" : "none";
};

/** The remit of the lead whose live own thread this is, and those of its org's other live leads. */
const threadSeat = Effect.fn("AvalonAgentSession.threadSeat")(
  function* (threadId: ThreadId) {
    const services = Option.flatMap(
      yield* Effect.serviceOption(AvalonServer),
      (avalon) => avalon.services,
    );
    if (Option.isNone(services)) return undefined;
    const sql = Context.get(services.value, SqlClient.SqlClient);
    // A thread id is unique across orgs; the joins keep every lead in the thread's own org.
    const leads = yield* sql<{ domain: string; own: number }>`SELECT l.domain,
        l.agent_id = t.agent_id AS own FROM avalon_agent_threads t
      JOIN avalon_leads l ON l.org_id = t.org_id
      JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id AND a.retired_at IS NULL
      WHERE t.thread_id = ${threadId} AND t.ended_at IS NULL ORDER BY own DESC, l.agent_id`;
    const own = leads[0];
    if (own === undefined || own.own !== 1) return undefined;
    const seat = isEngineeringDomain(own.domain) ? "engineering" : seatOf(own.domain);
    return { seat, others: leads.slice(1).map((lead) => seatOf(lead.domain)) };
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon seat tool visibility failed", { cause }).pipe(Effect.as(undefined)),
  ),
);

/** The name of the lead whose thread this is, or whose turn delegated this task. */
export const leadNameOf = Effect.fn("AvalonAgentSession.leadNameOf")(
  function* (threadId: ThreadId) {
    const sql = yield* SqlClient.SqlClient;
    const [own] = yield* sql<{ name: string }>`SELECT l.name FROM avalon_wakeups w
      JOIN avalon_leads l ON l.org_id = w.org_id AND l.agent_id = w.agent_id
      WHERE w.thread_id = ${threadId} ORDER BY w.started_at DESC, w.wakeup_id LIMIT 1`;
    if (own !== undefined) return own.name;
    const turn = yield* governingTurn(threadId);
    if (turn === undefined) return undefined;
    const [lead] = yield* sql<{ name: string }>`SELECT name FROM avalon_leads
      WHERE org_id = ${turn.orgId} AND agent_id = ${turn.agentId} ORDER BY agent_id`;
    return lead?.name;
  },
  Effect.orElseSucceed((): string | undefined => undefined),
);

/** Avalon's GitHub tools work through the owner's own login, so they show only while it's connected. */
const isAvalonGitHubTool = (name: string) => name.startsWith("avalon_github_");
const LOGIN_GITHUB_TOOLS = new Set([
  "avalon_github_review",
  "avalon_github_comment",
  "avalon_github_diff",
  "avalon_github_read",
  "avalon_github_review_ask",
  "avalon_github_watch",
  "avalon_github_link",
]);
const loginConnected = Effect.gen(function* () {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return false;
  return yield* Context.get(avalon.value.services.value, AvalonGitHubLogin).connected();
});

/**
 * What the Avalon endpoint lists, per thread so every turn of it sends the same list (prompt cache).
 * Shared threads list what shared turns may run, an outside review's `REVIEW_TOOLS`, a bills
 * turn's `BILLS_TOOLS`; T3 tools only an owner-only thread, its coding ones only an engineering
 * lead's (`SEAT_HOME`'s). `AvalonToolGate` checks each call.
 */
export const visibleOnAvalonEndpoint = Effect.fn("AvalonAgentSession.visible")(function* (
  name: string,
  threadId: ThreadId,
) {
  const leadTool = leadT3Tools.has(name);
  if (!leadTool && (isT3Tool(name) || !isLeadTool(name))) return false;
  // A bills turn's reader may be any lead: it lists the bills tools whatever its seat.
  if (threadId.startsWith(BILLS_THREAD_PREFIX)) return BILLS_TOOLS.has(name);
  if (threadId.startsWith(TRIAGE_THREAD_PREFIX)) return TRIAGE_TOOLS.has(name);
  const shared = threadId.startsWith(SHARED_THREAD_PREFIX);
  if (shared && name === "request_secret" && !threadId.startsWith(REVIEW_THREAD_PREFIX)) {
    const services = Option.flatMap(
      yield* Effect.serviceOption(AvalonServer),
      (avalon) => avalon.services,
    );
    if (Option.isNone(services)) return false;
    const sql = Context.get(services.value, SqlClient.SqlClient);
    return yield* governingTurn(threadId).pipe(
      Effect.flatMap((turn) => (turn === undefined ? Effect.undefined : secretAddressee(turn))),
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.map((person) => person !== undefined),
      Effect.orElseSucceed(() => false),
    );
  }
  if (
    threadId.startsWith(REVIEW_THREAD_PREFIX)
      ? !REVIEW_TOOLS.has(name) &&
        !(threadId.startsWith(REVIEW_ASKED_THREAD_PREFIX) && name === "avalon_send")
      : shared && !listedOnSharedThread(name)
  )
    return false;
  if (isAvalonGitHubTool(name)) return LOGIN_GITHUB_TOOLS.has(name) && (yield* loginConnected);
  if (seatHomeOf(name) !== undefined) {
    const lead = yield* threadSeat(threadId);
    return lead === undefined || !leftToHome(name, lead);
  }
  if (!leadTool) return true;
  if (shared) return false;
  return !codingT3Tools.has(name) || (yield* threadSeat(threadId))?.seat === "engineering";
});

const helperVisible = (name: string, thread: ThreadId) =>
  HELPER_TOOLS.has(name) ? visibleOnAvalonEndpoint(name, thread) : Effect.succeed(false);

/** A stable index for a thread's current configuration, with no records or turn/user text. */
export const leadCatalog = Effect.fn("AvalonAgentSession.toolCatalog")(function* (
  thread: ThreadId,
  helper = false,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const services = Option.flatMap(avalon, (entry) => entry.services);
  if (Option.isNone(services) || Context.getOption(services.value, AvalonIdentity)._tag === "None")
    return "";
  const names = yield* Effect.filter(leadToolNames, (name) =>
    helper ? helperVisible(name, thread) : visibleOnAvalonEndpoint(name, thread),
  );
  return names.map((name) => `${name}: ${leadToolSummaries[name]}`).join("\n");
});

export const discovery = Effect.fn("AvalonAgentSession.discovery")(function* (name: string) {
  const scope = yield* Effect.serviceOption(McpInvocationContext);
  const thread = Option.getOrUndefined(scope)?.thread?.threadId;
  if (thread === undefined) return false;
  if (Option.isSome(yield* Effect.serviceOption(AvalonResearchHelper)))
    return yield* helperVisible(name, thread);
  if (alwaysOutsideWork(name) !== undefined) return false;
  return yield* visibleOnAvalonEndpoint(name, thread);
});

export const endpointVisibility = McpToolPolicy.toolVisibility((name, method) =>
  Effect.gen(function* () {
    const scope = yield* Effect.serviceOption(McpInvocationContext);
    const thread = Option.getOrUndefined(scope)?.thread?.threadId;
    if (thread === undefined) return false;
    if (isDiscoveryTool(name)) return true;
    // A helper runs as its lead's turn, so the lead's own tools are not its to see or call.
    if (Option.isSome(yield* Effect.serviceOption(AvalonResearchHelper))) {
      if (yield* helperVisible(name, thread)) return true;
      if (method !== "tools/list") yield* recordHiddenTool(thread, name);
      return false;
    }
    if (method === "tools/list") return yield* visibleOnAvalonEndpoint(name, thread);
    // Calls on a triage thread get the running turn's refusal from AvalonToolGate.
    if (thread.startsWith(TRIAGE_THREAD_PREFIX)) return true;
    const visible = yield* visibleOnAvalonEndpoint(name, thread);
    if (!visible) yield* recordHiddenTool(thread, name);
    return visible;
  }),
);

export const confinedPlace = (
  thread: ThreadId | undefined,
): "bills" | "review" | "triage" | undefined => {
  if (thread?.startsWith(BILLS_THREAD_PREFIX)) return "bills";
  if (thread?.startsWith(REVIEW_THREAD_PREFIX)) return "review";
  if (thread?.startsWith(TRIAGE_THREAD_PREFIX)) return "triage";
  return undefined;
};

const recordHiddenTool = Effect.fn("AvalonAgentSession.recordHiddenTool")(
  function* (thread: ThreadId, name: string) {
    const services = Option.flatMap(
      yield* Effect.serviceOption(AvalonServer),
      (avalon) => avalon.services,
    );
    if (Option.isNone(services)) return;
    const sql = Context.get(services.value, SqlClient.SqlClient);
    const identity = Context.get(services.value, AvalonIdentity);
    const turn = yield* governingTurn(thread).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    yield* Effect.gen(function* () {
      yield* AvalonBlocks.record({
        ...turn,
        orgId: turn?.orgId ?? identity.owner.orgId,
        personId: turn === undefined ? undefined : yield* AvalonBlocks.turnAsker(turn),
        threadId: thread,
        rule: "tool.hidden",
        attempted: toolAttempt(name),
        place:
          confinedPlace(thread) ?? (thread.startsWith(SHARED_THREAD_PREFIX) ? "shared" : "owner"),
      });
    }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  },
  Effect.catchCause(() =>
    Effect.logWarning("Avalon Flow couldn't identify a hidden tool call", { dropped: 1 }),
  ),
);

export const recordRefusal = Effect.fn("AvalonAgentSession.recordRefusal")(
  function* (
    thread: ThreadId,
    attempted: string,
    why: string | undefined,
    hostOrgId?: AvalonOrgId,
  ) {
    const { work, turn, agent } = yield* companyWork(thread);
    const orgId = turn?.orgId ?? agent?.orgId ?? hostOrgId;
    if (orgId === undefined) return;
    const confined = confinedPlace(thread);
    const reason = (["none", "approved", "aborted", "shared", "outside"] as const).find(
      (key) => SESSION_REFUSAL[key] === why,
    );
    // A refusal with words this table doesn't know is not a shared-chat block: count it apart.
    const rule =
      confined ??
      (why === ANSWER_REFUSAL
        ? "answer"
        : why === PAGE_NOT_GIVEN
          ? "outside"
          : (reason ?? (why === undefined ? "shared" : "other")));
    const place =
      work === "task" || work === "ended"
        ? "delegated"
        : (confined ??
          (thread.startsWith(SHARED_THREAD_PREFIX) || rule === "shared" || rule === "aborted"
            ? "shared"
            : "owner"));
    yield* AvalonBlocks.record({
      agentId: agent?.agentId,
      ...turn,
      orgId,
      personId: turn === undefined ? agent?.personId : yield* AvalonBlocks.turnAsker(turn),
      threadId: thread,
      rule: `session.${rule}`,
      detail:
        rule === "other"
          ? "unclassified"
          : why === undefined
            ? "no_reason"
            : why === REVIEW_SEARCH_REFUSAL
              ? "review_search"
              : why === BILLS_REFUSAL
                ? "bills_only"
                : why === TRIAGE_REFUSAL
                  ? "issue_only"
                  : why === SESSION_REFUSAL.shared
                    ? "shared_session"
                    : undefined,
      attempted: AvalonBlocks.providerAttempt(attempted),
      place,
    });
  },
  Effect.catchCause(() => Effect.logWarning("Avalon Flow couldn't identify a blocked session")),
);

export const sessionPolicyLayer = Layer.effect(
  AvalonAgentSessionPolicy,
  Effect.gen(function* () {
    const login = yield* AvalonGitHubLogin;
    const sql = yield* SqlClient.SqlClient;
    const identity = yield* AvalonIdentity;
    const config = yield* ServerConfig;
    return AvalonAgentSessionPolicy.of({
      toolCatalog: Effect.fn("AvalonAgentSessionPolicy.toolCatalog")((thread, server, helper) =>
        leadCatalog(thread, helper).pipe(Effect.provideService(AvalonServer, server)),
      ),
      recordRefusal: Effect.fn("AvalonAgentSessionPolicy.recordRefusal")(
        (thread: ThreadId, attempted: string, why: string | undefined) =>
          recordRefusal(thread, attempted, why, identity.owner.orgId),
        Effect.provideService(SqlClient.SqlClient, sql),
      ),
      refusal: Effect.fn("AvalonAgentSessionPolicy.refusal")((threadId: ThreadId) =>
        fullSessionRefusal(threadId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      ),
      webSearch: Effect.fn("AvalonAgentSessionPolicy.webSearch")(
        (threadId: ThreadId, host?: string) =>
          webSearchRefusal(threadId, host).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      ),
      fileRead: Effect.fn("AvalonAgentSessionPolicy.fileRead")(
        function* (threadId: ThreadId) {
          const turn = yield* governingTurn(threadId);
          if (turn === undefined) return SESSION_REFUSAL.none;
          yield* markFileRead(turn, "file");
          return undefined;
        },
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.catchCause((cause) =>
          Effect.logWarning("Avalon file-read check failed; refusing", { cause }).pipe(
            Effect.as<string | undefined>(SESSION_REFUSAL.none),
          ),
        ),
      ),
      work: Effect.fn("AvalonAgentSessionPolicy.work")((threadId: ThreadId) =>
        companyWork(threadId).pipe(
          Effect.map(({ work }) => work),
          Effect.provideService(SqlClient.SqlClient, sql),
        ),
      ),
      toolDirectories: [login.ghDirectory, ...toolDirectories(config.baseDir)],
      agentName: Effect.fn("AvalonAgentSessionPolicy.agentName")((threadId: ThreadId) =>
        leadNameOf(threadId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      ),
    });
  }),
);
