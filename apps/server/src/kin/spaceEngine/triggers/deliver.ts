import {
  KinAgentId,
  KinChatError,
  KinChatId,
  KinEvent,
  KinEventId,
  KinMemoryItemId,
  KinMessageId,
  KinPersonId,
  type KinEngineTriggerWhen,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { KinChatHub } from "../../chat/KinChatHub.ts";
import { KinChatRepository } from "../../chat/KinChatRepository.ts";
import { KinChatService } from "../../chat/KinChatServiceKey.ts";
import { iso } from "../../dayText.ts";
import { HOUR_MS } from "../../durations.ts";
import {
  KinEventQueue,
  KinEventQueueConflict,
  KinEventQueueRetiredAgent,
  KinEventQueueUnknownAgent,
  KinEventQueueUnknownEvent,
} from "../../lead/KinEventQueue.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../../lead/orgLeads.ts";
import { outsideSource, stampEvent, stampNotice, stampReads } from "../../lead/OutsideContent.ts";
import { ownerLevel } from "../../people/KinAccess.ts";
import { shortHash } from "../../shortHash.ts";
import { quoteLine } from "../../text.ts";
import { directChatWith } from "../../triggers/deferralOrigin.ts";
import { outsideIn } from "../build/outside.ts";
import { namedIn, shownRows } from "../build/records.ts";
import type { Company, FigureAsk, SpaceStore } from "../types.ts";
import {
  figureNumber,
  figureWord,
  formatAgentPrompt,
  formatFigureValue,
  formatNoticeBody,
  kindOneWord,
  stageWord,
  TITLE_MAX,
  type FireContext,
} from "./evaluate.ts";
import { readLate } from "./late.ts";
import { decodeChain, encodeChain, type DecodedTrigger, type StoredFireStatus } from "./schema.ts";
import { TRIGGER_WAKE } from "./wake.ts";

/**
 * How far one agent turn may lead to another through Spaces. What a woken agent changes waits for a
 * tap (`triggerMaker`), so this holds only for a turn a person joined.
 */
export const MAX_CHAIN_DEPTH = 2;
/** What one trigger may do in an hour. At the limit it turns itself off and says so. */
export const MAX_AGENT_TURNS_PER_HOUR = 20;
export const MAX_NOTICES_PER_HOUR = 60;

const decodeEvent = Schema.decodeUnknownEffect(KinEvent);
const isChatError = Schema.is(KinChatError);
const isQueueRefusal = Schema.is(
  Schema.Union([
    KinEventQueueConflict,
    KinEventQueueRetiredAgent,
    KinEventQueueUnknownAgent,
    KinEventQueueUnknownEvent,
  ]),
);
/** An answer that trying again won't change. Anything else is trouble that passes. */
export const isRefusal = (error: unknown) =>
  isQueueRefusal(error) || (isChatError(error) && error.reason !== "unavailable");

export type ChainInfo = {
  readonly depth: number;
  readonly triggers: ReadonlyArray<string>;
};

export const emptyChain: ChainInfo = { depth: 0, triggers: [] };

/**
 * Traces a Space change's `via` ("turn:<wakeupId>") back to any Space trigger that woke that turn.
 * Survives restarts because both `kin_events` and `kin_engine_trigger_fires` live in SQLite.
 */
export const traceChain = Effect.fn("SpaceTriggers.traceChain")(function* (
  orgId: KinOrgId,
  via: string | undefined,
) {
  if (via === undefined || !via.startsWith("turn:")) return emptyChain;
  const wakeupId = via.slice("turn:".length);
  if (wakeupId.length === 0) return emptyChain;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    triggerId: string;
    chainDepth: number;
    chainJson: string;
  }>`SELECT f.trigger_id AS "triggerId", f.chain_depth AS "chainDepth", f.chain_json AS "chainJson"
    FROM kin_events e
    JOIN kin_engine_trigger_fires f
      ON f.org_id = e.org_id AND f.event_id = e.event_id
    WHERE e.org_id = ${orgId} AND e.wakeup_id = ${wakeupId}`;
  if (rows.length === 0) return emptyChain;
  let maxDepth = 0;
  const triggers = new Set<string>();
  for (const row of rows) {
    maxDepth = Math.max(maxDepth, row.chainDepth + 1);
    triggers.add(row.triggerId);
    const prev = Option.getOrElse(decodeChain(row.chainJson), () => []);
    for (const id of prev) triggers.add(id);
  }
  return { depth: maxDepth, triggers: [...triggers] };
});

export const loopReason = (triggerId: string, chain: ChainInfo): string | undefined => {
  if (chain.triggers.includes(triggerId)) {
    return "Skipped to prevent a trigger loop.";
  }
  if (chain.depth > MAX_CHAIN_DEPTH) {
    return "Skipped because the trigger chain reached its safety limit.";
  }
  return undefined;
};

export const recordFire = Effect.fn("SpaceTriggers.recordFire")(function* (input: {
  readonly orgId: KinOrgId;
  readonly triggerId: string;
  readonly fireKey: string;
  readonly recordId: string | null;
  readonly status: StoredFireStatus;
  readonly summary: string;
  readonly messageId?: string | null;
  readonly eventId?: string | null;
  readonly chain: ChainInfo;
  readonly at: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const inserted = yield* sql<{ fireKey: string }>`
    INSERT INTO kin_engine_trigger_fires
      (org_id, trigger_id, fire_key, record_id, status, summary, message_id, event_id,
       chain_depth, chain_json, at)
    VALUES
      (${input.orgId}, ${input.triggerId}, ${input.fireKey}, ${input.recordId},
       ${input.status}, ${input.summary}, ${input.messageId ?? null}, ${input.eventId ?? null},
       ${input.chain.depth}, ${encodeChain(input.chain.triggers)}, ${input.at})
    ON CONFLICT (org_id, trigger_id, fire_key) DO NOTHING
    RETURNING fire_key AS "fireKey"`;
  if (inserted.length > 0 && input.status === "ran") {
    yield* sql`UPDATE kin_engine_triggers
      SET run_count = run_count + 1, last_ran_at = ${input.at}, updated_at = ${input.at}
      WHERE org_id = ${input.orgId} AND trigger_id = ${input.triggerId}`;
  }
  return inserted.length > 0;
});

export const alreadyFired = Effect.fn("SpaceTriggers.alreadyFired")(function* (
  orgId: KinOrgId,
  triggerId: string,
  fireKey: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM kin_engine_trigger_fires
    WHERE org_id = ${orgId} AND trigger_id = ${triggerId} AND fire_key = ${fireKey} LIMIT 1`;
  return rows.length > 0;
});

const underHourlyCap = Effect.fn("SpaceTriggers.underHourlyCap")(function* (
  orgId: KinOrgId,
  trigger: DecodedTrigger,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const cap =
    trigger.action._tag === "agent_turn" ? MAX_AGENT_TURNS_PER_HOUR : MAX_NOTICES_PER_HOUR;
  const [row] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_engine_trigger_fires
    WHERE org_id = ${orgId} AND trigger_id = ${trigger.triggerId} AND status = 'ran'
      AND at >= ${now - HOUR_MS} AND at > ${trigger.startedAt}`;
  return (row?.n ?? 0) < cap;
});

/** Resolves a person's active direct chat with any live lead (chief of staff preferred). */
export const personDirectChat = Effect.fn("SpaceTriggers.personDirectChat")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
  if (lead !== undefined) {
    const direct = yield* directChatWith(sql, orgId, personId, lead.agentId);
    if (direct !== undefined) return direct;
  }
  const [fallback] = yield* sql<{ chatId: string }>`SELECT c.chat_id AS "chatId"
    FROM kin_chats c
    JOIN kin_chat_members pm ON pm.org_id = c.org_id AND pm.chat_id = c.chat_id
      AND pm.principal_kind = 'person' AND pm.person_id = ${personId} AND pm.left_at IS NULL
    JOIN kin_chat_members am ON am.org_id = c.org_id AND am.chat_id = c.chat_id
      AND am.principal_kind = 'agent' AND am.left_at IS NULL
    JOIN kin_agents a ON a.org_id = am.org_id AND a.agent_id = am.agent_id AND a.retired_at IS NULL
    WHERE c.org_id = ${orgId} AND c.kind = 'direct' AND c.archived_at IS NULL
    ORDER BY c.created_at, c.chat_id LIMIT 1`;
  return fallback === undefined ? undefined : KinChatId.make(fallback.chatId);
});

const activePerson = Effect.fn("SpaceTriggers.activePerson")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ id: string }>`SELECT person_id AS id FROM kin_people
    WHERE org_id = ${orgId} AND person_id = ${personId} AND removed_at IS NULL`;
  return row !== undefined;
});

const chatMembers = Effect.fn("SpaceTriggers.chatMembers")(function* (
  orgId: KinOrgId,
  chatId: KinChatId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [chat] = yield* sql<{ chatId: string }>`SELECT chat_id AS "chatId" FROM kin_chats
    WHERE org_id = ${orgId} AND chat_id = ${chatId} AND archived_at IS NULL`;
  if (chat === undefined) return undefined;
  const members = yield* sql<{ personId: string }>`SELECT DISTINCT person_id AS "personId"
    FROM kin_chat_members
    WHERE org_id = ${orgId} AND chat_id = ${chatId}
      AND principal_kind = 'person' AND left_at IS NULL AND person_id IS NOT NULL
    ORDER BY person_id`;
  return members.map((one) => KinPersonId.make(one.personId));
});

export type DeliveryDeps = {
  readonly store: SpaceStore;
  readonly chatService: Option.Option<KinChatService["Service"]>;
  readonly chatRepo: Option.Option<KinChatRepository["Service"]>;
  readonly chatHub: Option.Option<KinChatHub["Service"]>;
  readonly eventQueue: Option.Option<KinEventQueue["Service"]>;
};

export const postSystemNotice = Effect.fn("SpaceTriggers.postSystemNotice")(function* (
  deps: DeliveryDeps,
  orgId: KinOrgId,
  chatId: KinChatId,
  messageId: KinMessageId,
  body: string,
  at: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const existing = yield* sql`SELECT 1 FROM kin_messages
    WHERE org_id = ${orgId} AND message_id = ${messageId} LIMIT 1`;
  if (existing.length > 0) return;
  if (Option.isSome(deps.chatService)) {
    yield* deps.chatService.value.notice({ orgId, chatId, messageId, body, audience: "chat" });
    return;
  }
  if (Option.isNone(deps.chatRepo))
    return yield* new KinChatError({ reason: "unavailable", message: "Chats are unavailable." });
  const message = yield* deps.chatRepo.value.insertMessage({
    orgId,
    chatId,
    audience: "chat",
    messageId,
    author: { _tag: "system" },
    kind: "system",
    body,
    intent: null,
    mentions: [],
    replyTo: null,
    widgetId: null,
    floorRunId: null,
    status: "posted",
    sentBy: null,
    clientMessageId: null,
    createdAt: DateTime.formatIso(DateTime.makeUnsafe(at)),
    editedAt: null,
  });
  if (Option.isSome(deps.chatHub))
    yield* sql.afterCommit(deps.chatHub.value.publish({ type: "message.posted", orgId, message }));
});

/** What happened, in the trigger's own terms. Words are written later, for whoever reads them. */
export type Fact =
  | {
      readonly _tag: "record";
      readonly recordId: string;
      readonly when: Exclude<KinEngineTriggerWhen, { readonly _tag: "figure" }>;
      /** For a late record: the date it is late against. */
      readonly due?: string;
    }
  | {
      readonly _tag: "figure";
      readonly ask: FigureAsk;
      readonly when: Extract<KinEngineTriggerWhen, { readonly _tag: "figure" }>;
      readonly value: number;
      readonly home: string;
    };
export type FireCandidate = {
  readonly fireKey: string;
  readonly spaceName: string;
  readonly fact: Fact;
  readonly chain: ChainInfo;
};

type Seen = {
  readonly title: string | undefined;
  readonly stage: string | undefined;
  readonly fields: Readonly<Record<string, string>>;
};

/** What one person can read of a fact, or why it isn't theirs to be told. */
const seenBy = Effect.fn("SpaceTriggers.seenBy")(function* (
  store: SpaceStore,
  orgId: KinOrgId,
  personId: KinPersonId,
  company: Company,
  fact: Fact,
  now: string,
) {
  const who = yield* store.who(orgId, {
    id: personId,
    owner: yield* ownerLevel(orgId, personId),
  });
  if (fact._tag === "figure") {
    const answer = yield* store.figure(orgId, who, fact.ask);
    const value =
      answer === undefined ? undefined : figureNumber(answer.value, fact.when.currency, fact.home);
    if (value === undefined) return "can't open this number";
    if (value !== fact.value) return "sees this number differently";
    return { title: undefined, stage: undefined, fields: {} } satisfies Seen;
  }
  const row = yield* store.record(orgId, who, fact.recordId);
  if (row === undefined) return "can't open this record";
  const { when } = fact;
  if (when._tag === "stage" && row.stage === null) return "can't see its step";
  if (when._tag === "late") {
    const hits = yield* readLate({
      orgId,
      who,
      kind: when.kind,
      wait: when.wait,
      now,
      recordId: row.id,
    });
    if (!hits.some((hit) => hit.due === fact.due)) return "can't see that it is late";
  }
  const titles = yield* store.titles(orgId, who, [row.id]);
  const [shown] = yield* shownRows(store, orgId, who, company.c, [row]);
  return {
    title: titles.get(row.id) || undefined,
    stage: row.stage === null ? undefined : stageWord(company.c, row.kind, row.stage),
    fields: shown?.fields ?? {},
  } satisfies Seen;
});

/** Where words from outside the company in this record came from, read as its maker. */
const outsideBehind = Effect.fn("SpaceTriggers.outsideBehind")(function* (
  store: SpaceStore,
  orgId: KinOrgId,
  maker: KinPersonId,
  company: Company,
  fact: Fact,
) {
  if (fact._tag === "figure") return [];
  const who = yield* store.who(orgId, { id: maker, owner: yield* ownerLevel(orgId, maker) });
  const row = yield* store.record(orgId, who, fact.recordId);
  return row === undefined ? [] : yield* outsideIn(store, orgId, who, namedIn(company.c, [row]));
});

/** Only what every one of them reads, in the same words. */
const inCommon = ([first, ...others]: ReadonlyArray<Seen>): Seen => ({
  title: others.every((one) => one.title === first?.title) ? first?.title : undefined,
  stage: others.every((one) => one.stage === first?.stage) ? first?.stage : undefined,
  fields: Object.fromEntries(
    Object.entries(first?.fields ?? {}).filter(([name, value]) =>
      others.every((one) => one.fields[name] === value),
    ),
  ),
});

const contextOf = (
  company: Company,
  { fact, spaceName }: FireCandidate,
  seen: Seen,
): FireContext => {
  const { c } = company;
  if (fact._tag === "figure") {
    const { when } = fact;
    const said = (value: number) =>
      formatFigureValue(c, fact.ask.name, value, when.currency, fact.home);
    const way = when.side === "above" ? "went above" : "dropped below";
    return {
      headline: `${spaceName}: ${figureWord(when.figure)} is now ${said(fact.value)} (${way} ${said(when.threshold)}).`,
    };
  }
  const { when, recordId } = fact;
  const kind = kindOneWord(c, when.kind).toLowerCase();
  const one =
    seen.title === undefined ? `a ${kind}` : `${kind} ${quoteLine(seen.title, TITLE_MAX)}`;
  const said =
    when._tag === "added"
      ? seen.title === undefined
        ? `a new ${kind}`
        : `new ${one}`
      : when._tag === "stage"
        ? `${one} reached ${stageWord(c, when.kind, when.stage)}`
        : `${one} is late (due ${fact.due ?? ""})`;
  return { headline: `${spaceName}: ${said}.`, record: { id: recordId, ...seen } };
};

/** The chat a trigger speaks in and everyone who reads it there, or why it can't. */
const destinationOf = Effect.fn("SpaceTriggers.destination")(function* (
  orgId: KinOrgId,
  trigger: DecodedTrigger,
) {
  const sql = yield* SqlClient.SqlClient;
  const { action } = trigger;
  if (action._tag === "tell_person") {
    if (!(yield* activePerson(orgId, action.personId)))
      return "the recipient is no longer in the company";
    const chatId = yield* personDirectChat(orgId, action.personId);
    if (chatId === undefined) return "the recipient has no active direct chat";
    return { chatId, readers: [action.personId], agentId: undefined };
  }
  let chatId = action.chatId;
  let agentId: KinAgentId | undefined;
  if (action._tag === "agent_turn") {
    const [lead] = yield* sql<{ agentId: string; ownerChatId: string }>`
      SELECT l.agent_id AS "agentId", l.owner_chat_id AS "ownerChatId"
      FROM kin_leads l
      JOIN kin_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
      WHERE l.org_id = ${orgId} AND l.agent_id = ${action.agentId}
        AND a.role = 'lead' AND a.retired_at IS NULL AND a.paused_at IS NULL`;
    if (lead === undefined) return "that agent is paused or retired";
    agentId = KinAgentId.make(lead.agentId);
    chatId ??=
      (yield* directChatWith(sql, orgId, trigger.madeBy, action.agentId)) ??
      KinChatId.make(lead.ownerChatId);
  }
  const readers = chatId === undefined ? undefined : yield* chatMembers(orgId, chatId);
  if (chatId === undefined || readers === undefined) return "that chat is no longer available";
  if (!readers.includes(trigger.madeBy)) return "the person who set this is no longer in that chat";
  return { chatId, readers, agentId };
});

/**
 * Executes one trigger firing: loop protection, what everyone it reaches may read, the hourly limit,
 * and once only. The message or wake and the note that it ran are saved together or not at all, so
 * trouble that passes fails here and the next tick tries again. "limit" when it may do no more.
 */
export const deliverFire = Effect.fn("SpaceTriggers.deliverFire")(function* (
  deps: DeliveryDeps,
  orgId: KinOrgId,
  company: Company,
  trigger: DecodedTrigger,
  candidate: FireCandidate,
  /** The company's own time, "2026-12-22T10:00". */
  moment: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const { triggerId, action } = trigger;
  const { fact, fireKey, chain } = candidate;
  if (yield* alreadyFired(orgId, triggerId, fireKey)) return "done" as const;
  const note = (
    status: StoredFireStatus,
    summary: string,
    ids: { readonly messageId?: string; readonly eventId?: string } = {},
  ) =>
    recordFire({
      orgId,
      triggerId,
      fireKey,
      recordId: fact._tag === "record" ? fact.recordId : null,
      status,
      summary,
      ...ids,
      chain,
      at: now,
    });
  const skip = (why: string) => Effect.as(note("skipped", why), "done" as const);

  // Only a woken agent can change a Space again. A message to people ends there.
  const loop = action._tag === "agent_turn" ? loopReason(triggerId, chain) : undefined;
  if (loop !== undefined) return yield* skip(loop);
  const to = yield* destinationOf(orgId, trigger);
  if (typeof to === "string") return yield* skip(`Skipped because ${to}.`);
  const seen: Array<Seen> = [];
  for (const reader of to.readers) {
    const one = yield* seenBy(deps.store, orgId, reader, company, fact, moment);
    if (typeof one === "string")
      return yield* skip(
        `Skipped because ${action._tag === "tell_person" ? "the recipient" : "someone in that chat"} ${one}.`,
      );
    seen.push(one);
  }
  if (!(yield* underHourlyCap(orgId, trigger, now))) return "limit" as const;

  const ctx = contextOf(company, candidate, inCommon(seen));
  const outside = yield* outsideBehind(deps.store, orgId, trigger.madeBy, company, fact);
  const tell = Effect.gen(function* () {
    const messageId = KinMessageId.make(
      `space-trig:${shortHash(`${orgId}\0${triggerId}\0${fireKey}`, 32)}`,
    );
    const body = formatNoticeBody(ctx, action.say);
    yield* postSystemNotice(deps, orgId, to.chatId, messageId, body, now);
    yield* stampNotice(orgId, messageId, outside);
    yield* note("ran", ctx.headline, { messageId });
  });
  const wake = Effect.fnUntraced(function* (agentId: KinAgentId, say: string) {
    if (Option.isNone(deps.eventQueue))
      return yield* new KinChatError({ reason: "unavailable", message: "Agents are unavailable." });
    const dedupeKey = `${TRIGGER_WAKE}${triggerId}:${fireKey}`;
    const eventId = KinEventId.make(`space-trig-${shortHash(`${orgId}\0${dedupeKey}`, 32)}`);
    const event = yield* decodeEvent({
      _tag: "pulse",
      orgId,
      eventId,
      agentId,
      receivedAt: iso(now),
      dedupeKey,
      provenance: { _tag: "system" },
      factKeys: [dedupeKey],
      chatId: to.chatId,
      // Pins the turn's asker and audience to the maker: `triggerMaker` reads who that is again.
      origin: { agentId, chatId: to.chatId, personId: trigger.madeBy },
      checkIn: {
        scheduleId: KinMemoryItemId.make(`space-trig-${triggerId}`),
        title: trigger.name.slice(0, 200),
        what: formatAgentPrompt(trigger.name, ctx, say),
        slot: fireKey.slice(0, 200),
      },
    });
    yield* deps.eventQueue.value.enqueue(event);
    // The turn it starts holds other people's words, and is held to what such a turn may do.
    if (ctx.record !== undefined)
      yield* stampEvent(
        orgId,
        eventId,
        outsideSource("space", [
          { k: "space", name: candidate.spaceName },
          ...outside.flatMap(stampReads),
        ]),
      );
    yield* note("ran", `Woke agent: ${ctx.headline}`, { eventId });
  });
  const send =
    action._tag === "agent_turn" && to.agentId !== undefined ? wake(to.agentId, action.say) : tell;
  yield* sql.withTransaction(send).pipe(
    Effect.catchIf(isRefusal, (error) =>
      Effect.logWarning("Space trigger was refused", {
        orgId,
        triggerId,
        error: String(error),
      }).pipe(
        Effect.andThen(
          note(
            "failed",
            action._tag === "agent_turn"
              ? "Could not queue the agent turn."
              : "Could not deliver the notice.",
          ),
        ),
      ),
    ),
  );
  return "done" as const;
});
