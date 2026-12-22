import {
  KinAgentId,
  KinChatId,
  KinEvent,
  KinEventId,
  KinMemoryItemId,
  KinMessageId,
  KinPersonId,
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
import { KinEventQueue } from "../../lead/KinEventQueue.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../../lead/orgLeads.ts";
import { ownerLevel } from "../../people/KinAccess.ts";
import { shortHash } from "../../shortHash.ts";
import { directChatWith } from "../../triggers/deferralOrigin.ts";
import { agentQuietUntil, personQuietUntil } from "../../triggers/quietHold.ts";
import { shownRows } from "../build/records.ts";
import type { C } from "../lang.ts";
import type { Company, FigureAsk, RawRow, SpaceStore, Who } from "../types.ts";
import {
  figureKeyOf,
  figureLabelOf,
  formatAgentPrompt,
  formatFigureValue,
  formatNoticeBody,
  type FireContext,
} from "./evaluate.ts";
import { decodeChain, encodeChain, type DecodedTrigger, type StoredFireStatus } from "./schema.ts";

/** Hard ceiling on trigger -> agent turn -> Space write -> trigger cascades. */
export const MAX_CHAIN_DEPTH = 2;
export const MAX_AGENT_TURNS_PER_HOUR = 20;
export const MAX_NOTICES_PER_HOUR = 60;

const decodeEvent = Schema.decodeUnknownEffect(KinEvent);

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
  triggerId: string,
  isAgentTurn: boolean,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const since = now - HOUR_MS;
  const cap = isAgentTurn ? MAX_AGENT_TURNS_PER_HOUR : MAX_NOTICES_PER_HOUR;
  const [row] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_engine_trigger_fires
    WHERE org_id = ${orgId} AND trigger_id = ${triggerId} AND status = 'ran' AND at >= ${since}`;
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

const whoForPerson = Effect.fn("SpaceTriggers.whoForPerson")(function* (
  store: SpaceStore,
  orgId: KinOrgId,
  personId: KinPersonId,
) {
  const owner = yield* ownerLevel(orgId, personId);
  return yield* store.who(orgId, { id: personId, owner });
});

/** Verifies `personId` can open the record or figure so no hidden Space data ever leaks. */
const canViewTarget = Effect.fn("SpaceTriggers.canViewTarget")(function* (
  store: SpaceStore,
  orgId: KinOrgId,
  personId: KinPersonId,
  target:
    | { readonly kind: "record"; readonly recordId: string }
    | { readonly kind: "figure"; readonly ask: FigureAsk },
) {
  const who = yield* whoForPerson(store, orgId, personId);
  if (target.kind === "record") {
    const row = yield* store.record(orgId, who, target.recordId);
    return row === undefined ? undefined : { who, row };
  }
  const ans = yield* store.figure(orgId, who, target.ask);
  return ans === undefined ? undefined : { who, figure: ans };
});

export type DeliveryDeps = {
  readonly store: SpaceStore;
  readonly chatService: Option.Option<KinChatService["Service"]>;
  readonly chatRepo: Option.Option<KinChatRepository["Service"]>;
  readonly chatHub: Option.Option<KinChatHub["Service"]>;
  readonly eventQueue: Option.Option<KinEventQueue["Service"]>;
};

const postSystemNotice = Effect.fn("SpaceTriggers.postSystemNotice")(function* (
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
  if (existing.length > 0) return true;
  if (Option.isSome(deps.chatService)) {
    yield* deps.chatService.value.notice({
      orgId,
      chatId,
      messageId,
      body,
      audience: "chat",
    });
    return true;
  }
  if (Option.isSome(deps.chatRepo)) {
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
    if (Option.isSome(deps.chatHub)) {
      yield* sql.afterCommit(
        deps.chatHub.value.publish({ type: "message.posted", orgId, message }),
      );
    }
    return true;
  }
  return false;
});

const buildRecordContext = Effect.fn("SpaceTriggers.buildRecordContext")(function* (
  store: SpaceStore,
  orgId: KinOrgId,
  who: Who,
  c: C,
  spaceName: string,
  kindLabel: string,
  row: RawRow,
  headline: string,
  due?: string,
) {
  const [shown] = yield* shownRows(store, orgId, who, c, [row]);
  return {
    kind: "record" as const,
    spaceName,
    kindLabel,
    recordId: row.id,
    title: shown?.title ?? row.id,
    ...(shown?.stage === undefined ? {} : { stage: shown.stage }),
    ...(due === undefined ? {} : { due }),
    fields: shown?.fields ?? {},
    headline,
  } satisfies FireContext;
});

export type FireCandidate =
  | {
      readonly fireKey: string;
      readonly kind: "record";
      readonly recordId: string;
      readonly row: RawRow;
      readonly spaceName: string;
      readonly kindLabel: string;
      readonly headline: string;
      readonly due?: string;
      readonly chain: ChainInfo;
    }
  | {
      readonly fireKey: string;
      readonly kind: "figure";
      readonly ask: FigureAsk;
      readonly spaceName: string;
      readonly figureValue: number;
      readonly threshold: number;
      readonly currency?: string;
      readonly side: "above" | "below";
      readonly home: string;
      readonly chain: ChainInfo;
    };

/**
 * Executes one trigger firing with loop protection, maker & recipient visibility enforcement,
 * rate limiting, and durable once-only deduplication across restarts.
 */
export const deliverFire = Effect.fn("SpaceTriggers.deliverFire")(function* (
  deps: DeliveryDeps,
  orgId: KinOrgId,
  company: Company,
  trigger: DecodedTrigger,
  makerWho: Who,
  candidate: FireCandidate,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  if (yield* alreadyFired(orgId, trigger.triggerId, candidate.fireKey)) return false;

  const recordId = candidate.kind === "record" ? candidate.recordId : null;
  const skip = (summary: string) =>
    recordFire({
      orgId,
      triggerId: trigger.triggerId,
      fireKey: candidate.fireKey,
      recordId,
      status: "skipped",
      summary,
      chain: candidate.chain,
      at: now,
    });

  const loop = loopReason(trigger.triggerId, candidate.chain);
  if (loop !== undefined) return yield* skip(loop);

  const isAgentTurn = trigger.action._tag === "agent_turn";
  if (!(yield* underHourlyCap(orgId, trigger.triggerId, isAgentTurn, now))) {
    return yield* skip(
      isAgentTurn
        ? "Skipped because this trigger reached its hourly agent-turn limit."
        : "Skipped because this trigger reached its hourly notice limit.",
    );
  }

  const target =
    candidate.kind === "record"
      ? ({ kind: "record", recordId: candidate.recordId } as const)
      : ({ kind: "figure", ask: candidate.ask } as const);

  const buildContextFor = Effect.fnUntraced(function* (viewerWho: Who, viewerRow?: RawRow) {
    if (candidate.kind === "record") {
      return yield* buildRecordContext(
        deps.store,
        orgId,
        viewerWho,
        company.c,
        candidate.spaceName,
        candidate.kindLabel,
        viewerRow ?? candidate.row,
        candidate.headline,
        candidate.due,
      );
    }
    const key = figureKeyOf(trigger.space, candidate.ask.name.replace("__", "."));
    const label = figureLabelOf(trigger.space, candidate.ask.name.replace("__", "."));
    const valueText = formatFigureValue(
      company.c,
      key,
      candidate.figureValue,
      candidate.currency,
      candidate.home,
    );
    const thresholdText = formatFigureValue(
      company.c,
      key,
      candidate.threshold,
      candidate.currency,
      candidate.home,
    );
    const dir = candidate.side === "above" ? "went above" : "dropped below";
    return {
      kind: "figure",
      spaceName: candidate.spaceName,
      figure: label,
      valueText,
      thresholdText,
      side: candidate.side,
      headline: `${candidate.spaceName}: ${label} is now ${valueText} (${dir} ${thresholdText}).`,
    } satisfies FireContext;
  });

  if (trigger.action._tag === "tell_person") {
    const { personId, say } = trigger.action;
    if (!(yield* activePerson(orgId, personId))) {
      return yield* skip("Skipped because the recipient is no longer in the company.");
    }
    const visible = yield* canViewTarget(deps.store, orgId, personId, target);
    if (visible === undefined) {
      return yield* skip("Skipped because the recipient can't open this record.");
    }
    const chatId = yield* personDirectChat(orgId, personId);
    if (chatId === undefined) {
      return yield* skip("Skipped because the recipient has no active direct chat.");
    }
    const ctx = yield* buildContextFor(visible.who, "row" in visible ? visible.row : undefined);
    const body = formatNoticeBody(ctx, say);
    const messageId = KinMessageId.make(
      `space-trig:${shortHash(`${orgId}\0${trigger.triggerId}\0${candidate.fireKey}`, 32)}`,
    );
    const posted = yield* postSystemNotice(deps, orgId, chatId, messageId, body, now).pipe(
      Effect.catch((error) =>
        Effect.logWarning("Space trigger notice failed", {
          orgId,
          triggerId: trigger.triggerId,
          error: String(error),
        }).pipe(Effect.as(false)),
      ),
    );
    return yield* recordFire({
      orgId,
      triggerId: trigger.triggerId,
      fireKey: candidate.fireKey,
      recordId,
      status: posted ? "ran" : "failed",
      summary: posted ? ctx.headline : "Could not deliver the notice.",
      messageId: posted ? messageId : null,
      chain: candidate.chain,
      at: now,
    });
  }

  if (trigger.action._tag === "tell_chat") {
    const { chatId, say } = trigger.action;
    const members = yield* chatMembers(orgId, chatId);
    if (members === undefined || members.length === 0) {
      return yield* skip("Skipped because that chat is no longer available.");
    }
    if (!makerWho.owner && !members.includes(trigger.madeBy)) {
      return yield* skip("Skipped because the person who set this is no longer in that chat.");
    }
    // Every human in the chat must be allowed to see the record or figure.
    let narrowWho = makerWho;
    let narrowRow = candidate.kind === "record" ? candidate.row : undefined;
    for (const memberId of members) {
      const visible = yield* canViewTarget(deps.store, orgId, memberId, target);
      if (visible === undefined) {
        return yield* skip("Skipped because someone in that chat can't open this record.");
      }
      if (!visible.who.owner && narrowWho.owner) {
        narrowWho = visible.who;
        if ("row" in visible) narrowRow = visible.row;
      }
    }
    const ctx = yield* buildContextFor(narrowWho, narrowRow);
    const body = formatNoticeBody(ctx, say);
    const messageId = KinMessageId.make(
      `space-trig:${shortHash(`${orgId}\0${trigger.triggerId}\0${candidate.fireKey}`, 32)}`,
    );
    const posted = yield* postSystemNotice(deps, orgId, chatId, messageId, body, now).pipe(
      Effect.catch((error) =>
        Effect.logWarning("Space trigger chat notice failed", {
          orgId,
          triggerId: trigger.triggerId,
          error: String(error),
        }).pipe(Effect.as(false)),
      ),
    );
    return yield* recordFire({
      orgId,
      triggerId: trigger.triggerId,
      fireKey: candidate.fireKey,
      recordId,
      status: posted ? "ran" : "failed",
      summary: posted ? ctx.headline : "Could not deliver the notice to that chat.",
      messageId: posted ? messageId : null,
      chain: candidate.chain,
      at: now,
    });
  }

  // agent_turn
  const { agentId, chatId: wantedChatId, say } = trigger.action;
  if (Option.isNone(deps.eventQueue)) {
    return yield* recordFire({
      orgId,
      triggerId: trigger.triggerId,
      fireKey: candidate.fireKey,
      recordId,
      status: "failed",
      summary: "Agent queue is unavailable.",
      chain: candidate.chain,
      at: now,
    });
  }
  const [leadRow] = yield* sql<{ agentId: string; ownerChatId: string }>`
    SELECT l.agent_id AS "agentId", l.owner_chat_id AS "ownerChatId"
    FROM kin_leads l
    JOIN kin_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
    WHERE l.org_id = ${orgId} AND l.agent_id = ${agentId}
      AND a.role = 'lead' AND a.retired_at IS NULL AND a.paused_at IS NULL`;
  if (leadRow === undefined) {
    return yield* skip("Skipped because that agent is paused or retired.");
  }
  const chatId =
    wantedChatId ??
    (yield* directChatWith(sql, orgId, trigger.madeBy, agentId)) ??
    (makerWho.owner ? KinChatId.make(leadRow.ownerChatId) : undefined);
  if (chatId === undefined) {
    return yield* skip("Skipped because no direct chat with that agent is open.");
  }
  const members = yield* chatMembers(orgId, chatId);
  if (members === undefined || !members.includes(trigger.madeBy)) {
    return yield* skip("Skipped because the person who set this is no longer in that chat.");
  }
  for (const memberId of members) {
    if (memberId === trigger.madeBy) continue;
    const visible = yield* canViewTarget(deps.store, orgId, memberId, target);
    if (visible === undefined) {
      return yield* skip("Skipped because someone in that chat can't open this record.");
    }
  }
  const ctx = yield* buildContextFor(
    makerWho,
    candidate.kind === "record" ? candidate.row : undefined,
  );
  const prompt = formatAgentPrompt(trigger.name, ctx, say);
  const dedupeKey = `space_trigger:${trigger.triggerId}:${candidate.fireKey}`;
  const eventId = KinEventId.make(`space-trig-${shortHash(`${orgId}\0${dedupeKey}`, 32)}`);
  const notBefore =
    (yield* personQuietUntil(orgId, trigger.madeBy, now)) ??
    (yield* agentQuietUntil(orgId, agentId, now));
  const event = yield* decodeEvent({
    _tag: "pulse",
    orgId,
    eventId,
    agentId: KinAgentId.make(leadRow.agentId),
    receivedAt: iso(now),
    dedupeKey,
    provenance: { _tag: "system" },
    factKeys: [dedupeKey],
    chatId,
    // Origin pins the turn's asker and audience strictly to `madeBy`, never with more rights.
    origin: { agentId: KinAgentId.make(leadRow.agentId), chatId, personId: trigger.madeBy },
    checkIn: {
      scheduleId: KinMemoryItemId.make(`space-trig-${trigger.triggerId}`),
      title: trigger.name.slice(0, 200),
      what: prompt,
      slot: candidate.fireKey.slice(0, 200),
    },
  });
  const enqueued = yield* deps.eventQueue.value
    .enqueue(event, notBefore === undefined ? undefined : { notBefore })
    .pipe(
      Effect.as(true),
      Effect.catch((error) =>
        Effect.logWarning("Space trigger agent wake failed", {
          orgId,
          triggerId: trigger.triggerId,
          error: String(error),
        }).pipe(Effect.as(false)),
      ),
    );
  return yield* recordFire({
    orgId,
    triggerId: trigger.triggerId,
    fireKey: candidate.fireKey,
    recordId,
    status: enqueued ? "ran" : "failed",
    summary: enqueued ? `Woke agent: ${ctx.headline}` : "Could not queue the agent turn.",
    eventId: enqueued ? eventId : null,
    chain: candidate.chain,
    at: now,
  });
});
