import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { shortHash } from "../shortHash.ts";
import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonMessageId,
  AvalonPersonId,
  type AvalonWorkPrincipal,
} from "@t3tools/contracts";
import { AvalonToolText } from "./leadSchemas.ts";
import type { McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import {
  SHARED_REFUSAL,
  effectiveAudience,
  turnAsker,
  turnChat,
  turnPeople,
} from "../lead/Audience.ts";
import { resolveLead } from "../lead/LeadMemory.ts";
import { toolRefusal } from "../lead/SharedTools.ts";
import { rememberRefused, isCountryFirst } from "./companyProfile.ts";
import { personMiss, personNamed } from "../people/personNamed.ts";
import { keyEventSql, typedSql } from "../chat/keySent.ts";
import type { Writer } from "../docs/writer.ts";
import { isSensitiveRefusal, sensitiveShown, showsSensitive } from "./sensitiveReads.ts";
import { leadNamer, shownName } from "./toolNames.ts";

/** The lead tools' inputs, results and the one call each makes. Model-facing text lives in `mcp/tools.ts`. */

export const Who = AvalonToolText(
  120,
  '"you"; "me" for whoever asked; "owner" (in another\'s turn, with a reason only the owner can); an agentId from avalon_leads; or a name as people_read lists it (its personId when two share one).',
);

export const Client = AvalonToolText(200, "A client or vendor: its id (clients:3) or exact name.");

export const Project = AvalonToolText(200, "A project: its id (projects:2) or exact name.");

export type Lead = Effect.Success<ReturnType<typeof resolveLead>>;

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

const isAvalonChatError = Schema.is(AvalonChatError);

/**
 * Who the turn's events came from, by stored author: the owner only when every one is the owner's.
 * Being put on a task (`joined`) is nobody's ask: it counts for no one.
 */
export const askedBy = Effect.fn("AvalonWorkTools.askedBy")(function* (lead: Lead) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ person: string | null; owner: string }>`
    SELECT CASE
        WHEN json_extract(e.json, '$.origin.personId') IS NOT NULL THEN NULL
        -- What a coding agent's key sent or wrote is nobody's own ask.
        WHEN ${sql.literal(keyEventSql("e"))} THEN NULL
        WHEN e.tag IN ('chat.message', 'widget.action') AND ${sql.literal(typedSql("m"))}
          AND m.chat_id = json_extract(e.json, '$.chatId') THEN m.author_person_id
        WHEN e.tag IN ('chat.reaction', 'record.changed')
          AND json_extract(e.json, '$.provenance._tag') = 'human'
          THEN json_extract(e.json, '$.provenance.personId')
        ELSE NULL END AS person, a.owner_person_id AS owner
    FROM avalon_events e JOIN avalon_agents a ON a.org_id = e.org_id AND a.agent_id = e.agent_id
    LEFT JOIN avalon_messages m ON m.org_id = e.org_id AND e.tag IN ('chat.message', 'widget.action')
      AND m.message_id = json_extract(e.json, '$.messageId')
      AND (m.kind = 'widget_action') = (e.tag = 'widget.action')
    WHERE e.org_id = ${lead.orgId} AND e.agent_id = ${lead.agentId} AND e.wakeup_id = ${lead.wakeupId}
      AND NOT (e.tag = 'record.changed' AND json_extract(e.json, '$.reason') IS 'joined')
    ORDER BY e.event_id`;
  const owner = rows[0]?.owner;
  return owner !== undefined && rows.every((row) => row.person === owner)
    ? AvalonPersonId.make(owner)
    : null;
});

export const sourceOf = Effect.fn("AvalonWorkTools.sourceOf")(function* (
  lead: Lead,
  eventId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ tag: string; chatId: string | null; messageId: string | null }>`
    SELECT tag, json_extract(json, '$.chatId') AS "chatId",
      json_extract(json, '$.messageId') AS "messageId"
    FROM avalon_events WHERE org_id = ${lead.orgId} AND agent_id = ${lead.agentId}
      AND wakeup_id = ${lead.wakeupId} AND event_id = ${eventId} ORDER BY event_id`;
  if (row === undefined)
    return yield* invalid("sourceEventId must be one of this turn's events. Nothing was written.");
  return row.tag === "chat.message" && row.chatId !== null && row.messageId !== null
    ? { chatId: AvalonChatId.make(row.chatId), messageId: AvalonMessageId.make(row.messageId) }
    : undefined;
});

const NO_ASKER =
  '"me" is the person who asked, and no one person asked in this turn. Use "you" for yourself, or name the person.';

/** "me" is the one person whose act the turn carries out (`turnAsker`); "you" is the calling lead. */
export const resolveWho = Effect.fn("AvalonWorkTools.resolveWho")(function* (
  lead: Lead,
  shown: string,
) {
  const sql = yield* SqlClient.SqlClient;
  // A name as `toolName` shows it reads back: "Rhea (owner)", "Lead (you)", "Finance (a-1)".
  const read = shownName(shown);
  const tag = read?.mark;
  const who = tag === "you" || tag === "owner" ? tag : shown;
  if (tag !== undefined && who === shown) {
    // "Finance (a-1)" is that agent, unless a person is called exactly that.
    const [agent] = yield* sql<{ id: string }>`SELECT agent_id AS id FROM avalon_agents
      WHERE org_id = ${lead.orgId} AND retired_at IS NULL AND agent_id = ${tag}
        AND NOT EXISTS (SELECT 1 FROM avalon_people WHERE org_id = ${lead.orgId}
          AND removed_at IS NULL AND trim(display_name) = ${shown.trim()})`;
    if (agent !== undefined)
      return { _tag: "agent", agentId: AvalonAgentId.make(agent.id) } satisfies AvalonWorkPrincipal;
  }
  if (who === "you") return { _tag: "agent", agentId: lead.agentId } satisfies AvalonWorkPrincipal;
  if (who === "me") {
    const asker = yield* turnAsker(lead);
    if (asker === null) return yield* invalid(NO_ASKER);
    return { _tag: "person", personId: asker } satisfies AvalonWorkPrincipal;
  }
  if (who === "owner") {
    const [row] = yield* sql<{ owner: string }>`SELECT owner_person_id AS owner FROM avalon_agents
      WHERE org_id = ${lead.orgId} AND agent_id = ${lead.agentId}`;
    if (row === undefined) return yield* invalid("No owner found.");
    return {
      _tag: "person",
      personId: AvalonPersonId.make(row.owner),
    } satisfies AvalonWorkPrincipal;
  }
  const [agent] = yield* sql<{ id: string }>`SELECT agent_id AS id FROM avalon_agents
    WHERE org_id = ${lead.orgId} AND retired_at IS NULL
      AND (agent_id = ${who} OR lower(display_name) = lower(${who})
        OR lower(display_name) = lower(${tag === "agent" ? read!.name : who}))
    ORDER BY agent_id = ${who} DESC, lower(display_name) = lower(${who}) DESC, agent_id LIMIT 1`;
  if (agent !== undefined && agent.id !== who)
    return { _tag: "agent", agentId: AvalonAgentId.make(agent.id) } satisfies AvalonWorkPrincipal;
  if (agent === undefined) {
    const person = yield* personNamed(lead.orgId, who);
    if (person._tag === "found")
      return { _tag: "person", personId: person.item.id } satisfies AvalonWorkPrincipal;
    return yield* new AvalonChatError({
      reason: person._tag === "ambiguous" ? "invalid_state" : "not_found",
      message: personMiss(who, person),
    });
  }
  return { _tag: "agent", agentId: AvalonAgentId.make(who) } satisfies AvalonWorkPrincipal;
});

export const namer = (lead: Lead) => leadNamer(lead.orgId, lead.agentId);

/**
 * In a turn others read, the people Work answers for (`turnPeople`): only tasks every one of them
 * sees, shaped as their own screens show them. `undefined` in the owner's own turn.
 */
export const viewOf = Effect.fn("AvalonWorkTools.viewOf")(function* (lead: Lead) {
  if ((yield* effectiveAudience(lead)) === "owner_only") return undefined;
  const behind = yield* turnPeople(lead);
  // A chat once shared that only the owner reads now gets none of his Work either.
  if (behind === undefined || behind.people.length === 0)
    return yield* new AvalonChatError({ reason: "not_allowed", message: SHARED_REFUSAL });
  return behind;
});

type View = NonNullable<Effect.Success<ReturnType<typeof viewOf>>>;

/** A writer acting for the people behind a shared turn; the one who asked is its assigner. */
export const viewWriter = (writer: Writer, view: View): Writer => ({
  ...writer,
  askedBy: view.askers.length === 1 ? view.askers[0]! : null,
  view: { people: view.people, askers: view.askers },
});

/** Refused, as the gate does, if the turn became one others read since the call was admitted. */
export const admitted = Effect.fn("AvalonWorkTools.admitted")(function* (
  lead: Lead,
  tool: string,
  args: unknown,
) {
  const message = yield* toolRefusal(lead, tool, args);
  if (message !== undefined) return yield* new AvalonChatError({ reason: "not_allowed", message });
});

/**
 * `Writer.since` from the wake-up's stored events: its newest message or tap from a person, steered
 * in or not; with none, its earliest trigger (a fire, a hand-off or assignment sent, a question's
 * asking for its default). Only that trigger's own record changes are not after it (`woke`).
 */
const addressedAt = Effect.fn("AvalonWorkTools.addressedAt")(function* (lead: Lead) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    said: number | null;
    tap: number;
    by: string | null;
    at: number;
    woke: number | null;
  }>`
    SELECT (e.tag IN ('chat.message', 'widget.action') AND m.author_kind = 'human'
        AND json_extract(e.json, '$.origin') IS NULL) AS said,
      e.tag = 'widget.action' AS tap, m.author_person_id AS by,
      COALESCE(q.asked_at, e.received_at) AS at,
      CASE WHEN e.tag = 'record.changed' AND json_extract(e.json, '$.reason') <> 'commented'
        THEN json_extract(e.json, '$.seq') END AS woke
    FROM avalon_events e
    LEFT JOIN avalon_messages m ON m.org_id = e.org_id AND e.tag IN ('chat.message', 'widget.action')
      AND m.chat_id = json_extract(e.json, '$.chatId')
      AND m.message_id = json_extract(e.json, '$.messageId')
    LEFT JOIN avalon_questions q ON q.org_id = e.org_id AND e.tag = 'deferral.due'
      AND json_extract(e.json, '$.subject.type') = 'question'
      AND json_extract(e.json, '$.subject.undone') IS NULL
      AND q.question_id = json_extract(e.json, '$.subject.questionId')
    WHERE e.org_id = ${lead.orgId} AND e.agent_id = ${lead.agentId} AND e.wakeup_id = ${lead.wakeupId}
    ORDER BY e.received_at, e.event_id`;
  const newest = rows
    .filter((row) => row.said === 1)
    .reduce<(typeof rows)[number] | undefined>(
      (had, row) => (had === undefined || row.at >= had.at ? row : had),
      undefined,
    );
  // Set by a person's word or tap, the cutoff excuses no record change made at or after it.
  if (newest !== undefined)
    return {
      at: newest.at,
      woke: [],
      ...(newest.tap === 1 && newest.by !== null
        ? { tappedBy: AvalonPersonId.make(newest.by) }
        : {}),
    };
  if (rows.length === 0) return { at: lead.startedAt, woke: [] };
  const at = Math.min(...rows.map((row) => row.at));
  return {
    at,
    woke: rows.flatMap((row) => (row.woke === null || row.at !== at ? [] : [row.woke])),
  };
});

export const writerFor = Effect.fn("AvalonWorkTools.writer")(function* (lead: Lead) {
  const chat = yield* turnChat(lead);
  return {
    actor: { _tag: "agent", agentId: lead.agentId },
    via: "lead",
    wakeupId: lead.wakeupId,
    ...(chat === undefined ? {} : { chatId: AvalonChatId.make(chat.chatId) }),
    askedBy: yield* askedBy(lead),
    since: yield* addressedAt(lead),
  } satisfies Writer;
});

/**
 * Every lead-facing Work tool is one of these: a result that shows the lead a sensitive entry,
 * whatever the tool, marks its wake-up, so work it then starts unlinked is gated. Its span names
 * the call, so the bodies are untraced.
 */
export const leadTool = <I, A, E, R>(
  name: string,
  body: (lead: Lead, input: I) => Effect.Effect<A, E, R>,
) =>
  Effect.fn(name)(function* (scope: McpInvocationScope, input: I) {
    const lead = yield* resolveLead(scope);
    const marked = sensitiveShown({ orgId: lead.orgId, wakeupId: lead.wakeupId });
    // A refusal's own write rolled back, so its mark is made here, after it.
    const result = yield* body(lead, input).pipe(
      Effect.tapError((error) => (isSensitiveRefusal(error) ? marked : Effect.void)),
      Effect.tapError((error) =>
        isAvalonChatError(error) && isCountryFirst(error) ? refusedForCountry(lead) : Effect.void,
      ),
    );
    if (showsSensitive(result)) yield* marked;
    return result;
  });

/** Avalon wakes this agent in this turn's chat once the company's country is chosen. */
const refusedForCountry = Effect.fn("AvalonWorkTools.refusedForCountry")(
  function* (lead: Lead) {
    const chat = yield* turnChat(lead);
    if (chat === undefined) return;
    yield* rememberRefused({
      orgId: lead.orgId,
      agentId: lead.agentId,
      chatId: chat.chatId,
      personId: yield* turnAsker(lead),
      wakeupId: lead.wakeupId,
    });
  },
  Effect.catchCause((cause) => Effect.logWarning("Avalon couldn't note a country refusal", cause)),
);

export const retryKey = (value: string) => shortHash(value, 32);
