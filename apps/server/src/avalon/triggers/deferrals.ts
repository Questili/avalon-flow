import { scheduledMoved } from "../scheduled/wait.ts";
import { sha256Hex } from "../shortHash.ts";
import { reminderLateNoteMs } from "../handler/stale.ts";
import {
  AvalonAgentId,
  type AvalonAuthor,
  AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonWakeupId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import {
  AvalonDeferralCard,
  type AvalonDeferralCardAction,
  AvalonEvent,
  AvalonEventId,
  AvalonMemoryItemId,
  type MemoryItemHead,
  avalonDeferralWidgetId,
} from "@t3tools/contracts/avalonLead";
import { AvalonTriggerId } from "@t3tools/contracts/avalonTriggers";
import { formatAvalonWhen, avalonWhenParts } from "@t3tools/contracts/avalonWhen";

import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { extractSerialTokens, extractSpaceRecordIds } from "../spaceEngine/service/chatRefs.ts";
import type { TextClock } from "../work/companyProfile.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as AvalonLevels from "../lead/AvalonLevels.ts";
import { cardAudience } from "../lead/LeadDelivery.ts";
import { projectOncePause } from "../scheduled/cardState.ts";
import { decidersIn, trackDecision } from "./deferralDecision.ts";
import { type DeferralSource, askerOf, firingOrigin } from "./deferralOrigin.ts";
import { settleStandingReminder } from "./standingReminder.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../lead/orgLeads.ts";
import { memoryDateMillis } from "../memory/frontMatter.ts";
import { GithubLinkState } from "./deferralGithub.ts";
import { iso } from "../dayText.ts";

export type OnDue = AvalonDeferralCard["onDue"];
export type DeferralPhase = "heads_up" | "due";

export interface DeferralPlan {
  readonly armed: boolean;
  readonly dueAt: number | null;
  readonly onDue: OnDue;
  readonly phases: ReadonlyArray<{ readonly phase: DeferralPhase; readonly runAt: number }>;
}

export const deferralTriggerId = (itemId: string, phase: DeferralPhase) =>
  AvalonTriggerId.make(`deferral:${itemId}:${phase}`);
export const deferralWidgetId = avalonDeferralWidgetId;
/** The due fire's id: starting is keyed by it, so taps and replays share one start. */
const deferralStartKey = (itemId: string, dueAt: number, restarts = 0) =>
  `${deferralTriggerId(itemId, "due")}:${dueAt}${restarts === 0 ? "" : `:${restarts}`}`;

// A deferral without on_due only reminds: silence never starts work. Pre-epoch run
// times would fail every scheduler tick, so they leave the item unarmed.
export function planDeferral(
  item: MemoryItemHead & { readonly duplicate?: boolean },
): DeferralPlan {
  const onDue = item.on_due ?? "remind";
  const due = memoryDateMillis(item.due);
  const dueAt = Number.isFinite(due) ? due : null;
  const armed =
    item.kind === "deferral" &&
    item.every === undefined &&
    item.status === "open" &&
    item.invalid_at === null &&
    item.superseded_by === null &&
    item.duplicate !== true &&
    dueAt !== null;
  if (!armed || dueAt === null || dueAt < 0) return { armed: false, dueAt, onDue, phases: [] };
  return { armed, dueAt, onDue, phases: [{ phase: "due", runAt: dueAt }] };
}

/** The recheck baseline. `github` is null when GitHub couldn't be read at arm time. */
export const DeferralSnapshot = Schema.Struct({
  recordedAt: Schema.String,
  supersededBy: Schema.NullOr(AvalonMemoryItemId),
  links: Schema.Array(Schema.String),
  github: Schema.optional(Schema.NullOr(Schema.Array(GithubLinkState))),
  /** Avalon did not fire it: a person had this record set aside. */
  skipped: Schema.optional(Schema.Struct({ record: Schema.String, at: Schema.Number })),
  /** Retained for decoding old snapshots; no new grace fires are armed. */
  graceEndsAt: Schema.optional(Schema.Number),
  /** The re-armed due fire's instant while a reminder is `snoozed`. */
  snoozedUntil: Schema.optional(Schema.Number),
  /** Who snoozed it: Start again by anyone else keeps their snooze. */
  snoozedBy: Schema.optional(AvalonPersonId),
  reminderAgent: Schema.optionalKey(AvalonAgentId),
  /** The item's chat and source event, kept when its decision card is posted, for [Start now]. */
  source: Schema.optional(
    Schema.Struct({
      chat: Schema.optional(AvalonChatId),
      sourceEvent: Schema.optional(AvalonEventId),
    }),
  ),
  /** The due time memory still holds after a [Monday] tap moved the run. */
  movedFrom: Schema.optional(Schema.Number),
  /** The committed item a decision card was drawn from (`deferralFingerprint`); taps bind to it. */
  drawn: Schema.optional(Schema.Struct({ fingerprint: Schema.String })),
  /** Starts a changed item dropped before their turn; each new start takes its own key. */
  restarts: Schema.optional(Schema.Number),
  /** Who started it again after it was stopped: its due work runs with their reach. */
  restartedBy: Schema.optional(AvalonPersonId),
  /** The event the item was set from, so its due turn can name who set it (`memorySetter`). */
  setFrom: Schema.optional(AvalonEventId),
  /** Started again past this due time: it fires at once, and is late by that. */
  wasDue: Schema.optional(Schema.Number),
});
export type DeferralSnapshot = typeof DeferralSnapshot.Type;

/** The work a committed deferral hands off: what it does, its body, links, due, mode and status. */
export const deferralFingerprint = (item: {
  readonly head: MemoryItemHead;
  readonly body: string;
}) =>
  sha256Hex(
    JSON.stringify([
      item.head.title,
      item.head.what ?? null,
      item.body,
      item.head.links,
      item.head.due,
      item.head.on_due ?? null,
      item.head.status,
      item.head.invalid_at,
      item.head.superseded_by,
    ]),
  );
/** Whether a committed item still stands as an open deferral a tap may act on. */
export const deferralOpen = (head: MemoryItemHead) =>
  head.kind === "deferral" &&
  head.status === "open" &&
  head.invalid_at === null &&
  head.superseded_by === null;
export const deferralSnapshot = (
  item: MemoryItemHead,
  github: ReadonlyArray<GithubLinkState> | null,
): DeferralSnapshot => ({
  recordedAt: item.recorded_at,
  supersededBy: item.superseded_by,
  links: item.links,
  github,
  ...(item.source_event === undefined ? {} : { setFrom: item.source_event }),
});

const then: Record<OnDue, string> = {
  start: "I'll start it then.",
  remind: "I'll remind you then.",
  ask: "I'll ask you then.",
  chase: "I'll chase it then.",
};

export function confirmText(dueAt: number, onDue: OnDue, clock: TextClock): string {
  return `Deferred to ${ownerDateTime(dueAt, clock)}. ${then[onDue]}`;
}

/** Owner-local "Fri 13 Nov, 09:00", on the company's clock. */
export function ownerDateTime(at: number, clock: TextClock): string {
  return formatAvalonWhen(at, "dayTime", clock);
}

/** Owner-local "09:00", with the day when it isn't today. */
export function ownerTime(at: number, now: number, clock: TextClock): string {
  return avalonWhenParts(at, clock.zone).isoDay === avalonWhenParts(now, clock.zone).isoDay
    ? formatAvalonWhen(at, "time", clock)
    : ownerDateTime(at, clock);
}

const isLate = (dueAt: number, now: number) => now - dueAt > reminderLateNoteMs;

export const lateNote = (dueAt: number, now: number, clock: TextClock) =>
  isLate(dueAt, now) ? ` This was due at ${ownerTime(dueAt, now, clock)}.` : "";

/** Next Monday 09:00 owner time, strictly after today, as a front-matter date-time. */
export function nextMondayDue(now: number, timeZone: string): string {
  const today = DateTime.makeZonedUnsafe(now, { timeZone });
  const weekDay = DateTime.toParts(today).weekDay;
  const ahead = (8 - weekDay) % 7 || 7;
  const monday = DateTime.setParts(DateTime.add(today, { days: ahead }), {
    hour: 9,
    minute: 0,
    second: 0,
    millisecond: 0,
  });
  return DateTime.formatIsoOffset(monday);
}

/** The lead level work may start at by itself; an owner-level person's own [Start now] needs none. */
export const startsAtLevel = (level: string) => level === "L2" || level === "L3";

/** What a deferral's due work is traced back by: the chat it names and the event it came from. */

const decodeEvent = Schema.decodeUnknownEffect(AvalonEvent);

/**
 * The live lead whose promise a deferral is: the one that made it (its source event's), else the
 * chief of staff, else the first lead. One with no source event goes to its chat's lead first.
 */
export const promiserLead = Effect.fn("Deferrals.promiserLead")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  item:
    | (DeferralSource & Partial<Pick<MemoryItemHead, "said_by" | "trust" | "on_due">>)
    | undefined,
) {
  const [made] =
    item?.source_event === undefined
      ? []
      : yield* sql<{ agentId: string }>`SELECT agent_id AS "agentId" FROM avalon_events
          WHERE org_id = ${orgId} AND event_id = ${item.source_event} ORDER BY event_id`;
  return yield* liveLead(
    sql,
    orgId,
    made === undefined
      ? {
          agentId:
            item?.trust === "agent" && (item.on_due ?? "remind") === "remind"
              ? item.said_by
              : undefined,
          chatId: item?.chat,
          prefer: CHIEF_OF_STAFF_DOMAIN,
        }
      : { agentId: made.agentId, prefer: CHIEF_OF_STAFF_DOMAIN },
  );
});

export const RESTARTER_LEFT = "Whoever started it again has left the company.";

/**
 * What a card closed on a stopped run carries: its run is open to Start again. A card closed
 * because its item ended (done, or cancelled in memory) carries none, so no one is offered it.
 */
export const START_AGAIN_ACTIONS = ["start_again"];

/**
 * A follow-up started again by someone removed from the company since: it no longer runs for
 * them. Its run goes back to stopped, where its setter or the owner level in its chat may start
 * it again.
 */
export const stopIfRestarterLeft = Effect.fn("Deferrals.stopIfRestarterLeft")(function* (
  sql: SqlClient.SqlClient,
  cards: Pick<Effect.Success<typeof makeDeferralCards>, "close">,
  input: {
    readonly orgId: AvalonOrgId;
    readonly itemId: AvalonMemoryItemId;
    readonly dueAt: number;
    readonly from: string;
    readonly restartedBy: AvalonPersonId | undefined;
    readonly now: number;
  },
) {
  if (input.restartedBy === undefined) return false;
  const [person] = yield* sql<{ active: number }>`SELECT removed_at IS NULL AS active
    FROM avalon_people WHERE org_id = ${input.orgId} AND person_id = ${input.restartedBy}`;
  if (person?.active === 1) return false;
  // Stopped by no person: the lists say when, and name nobody.
  const stopped = yield* sql`UPDATE avalon_deferral_runs SET state = 'undone',
      snapshot_json = CASE WHEN json_valid(snapshot_json)
        THEN json_set(json_remove(snapshot_json, '$.stoppedBy', '$.hiddenFor'), '$.stoppedAt', ${input.now})
        ELSE json_object('stoppedAt', ${input.now}) END,
      updated_at = ${input.now}
    WHERE org_id = ${input.orgId} AND item_id = ${input.itemId} AND due_at = ${input.dueAt}
      AND state = ${input.from} RETURNING item_id`;
  // Its card stops offering Undo, which acts only on an armed run, and offers Start again.
  if (stopped.length > 0) {
    yield* cards.close({
      orgId: input.orgId,
      itemId: input.itemId,
      now: input.now,
      closed: "cancelled",
      restartable: true,
    });
    yield* scheduledMoved(input.orgId);
  }
  return true;
});

/** A restarted follow-up answers where it was asked, with its restarter's reach, not its setter's. */
const restartedOrigin = (
  origin: AvalonLevels.AvalonOrigin | undefined,
  lead: { readonly agentId: AvalonAgentId; readonly ownerChatId: AvalonChatId },
  restartedBy: AvalonPersonId | undefined,
): AvalonLevels.AvalonOrigin | undefined =>
  restartedBy === undefined
    ? origin
    : {
        agentId: origin?.agentId ?? lead.agentId,
        chatId: origin?.chatId ?? lead.ownerChatId,
        personId: restartedBy,
      };

/**
 * The lead a deferral's due work goes to (`promiserLead`). Its level is the one in its owner's
 * direct chat, where a `deferral.due` wake-up runs, capped by the chat the deferral was asked from.
 */
export const deferralLead = Effect.fn("Deferrals.lead")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  item:
    | (DeferralSource & Partial<Pick<MemoryItemHead, "said_by" | "trust" | "on_due">>)
    | undefined,
  restartedBy?: AvalonPersonId,
) {
  const lead = yield* promiserLead(sql, orgId, item);
  if (lead === undefined) return undefined;
  const origin = restartedOrigin(yield* firingOrigin(sql, orgId, item, lead), lead, restartedBy);
  const level = yield* AvalonLevels.effectiveLevel({
    orgId,
    agentId: lead.agentId,
    chatId: lead.ownerChatId,
  }).pipe(
    Effect.provideService(SqlClient.SqlClient, sql),
    Effect.catchTags({ AvalonLevelRefused: () => Effect.undefined }),
  );
  if (level === undefined) return undefined;
  const asked =
    origin === undefined
      ? level
      : yield* AvalonLevels.originLevel(orgId, origin).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        );
  return { ...lead, origin, level: AvalonLevels.lowest(level, asked) };
});

/** Code posts deferral cards, never the model. */
const decodeOpenCard = Schema.decodeUnknownOption(AvalonDeferralCard);

export const makeDeferralCards = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* Repository.AvalonChatRepository;
  const hub = yield* Effect.serviceOption(AvalonChatHub);
  const publish = (event: Parameters<AvalonChatHub["Service"]["publish"]>[0]) =>
    Option.isSome(hub) ? sql.afterCommit(hub.value.publish(event)) : Effect.void;
  const track = (widget: Parameters<typeof trackDecision>[0], at: string) =>
    trackDecision(widget, at, publish).pipe(
      Effect.provideService(Repository.AvalonChatRepository, repo),
    );

  /** Updates the item's card in place, or posts it to `chatId`. */
  const write = Effect.fn("Deferrals.writeCard")(function* (input: {
    readonly orgId: AvalonOrgId;
    readonly itemId: AvalonMemoryItemId;
    readonly state: AvalonDeferralCard;
    readonly saidBy?: string | undefined;
    readonly sharedReminder?: boolean;
    readonly chatId: AvalonChatId | null;
    readonly now: number;
  }) {
    const { orgId } = input;
    const widgetId = AvalonWidgetId.make(deferralWidgetId(orgId, input.itemId));
    const existing = yield* repo.getWidget({ orgId, widgetId });
    const chatId = Option.isSome(existing) ? existing.value.chatId : input.chatId;
    if (chatId === null) return false;
    let { state } = input;
    const audience = input.sharedReminder === true ? cardAudience(state) : "owner";
    if (input.saidBy !== undefined) {
      const asker = yield* askerOf(sql, orgId, input.saidBy);
      if (asker !== undefined) {
        const [chat] = yield* sql<{ personId: string | null }>`SELECT
            coalesce(a.owner_person_id, substr(c.direct_key, 1, instr(c.direct_key, ':') - 1)) AS "personId"
          FROM avalon_chats c
          LEFT JOIN avalon_leads l ON l.org_id = c.org_id AND l.owner_chat_id = c.chat_id
          LEFT JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
          WHERE c.org_id = ${orgId} AND c.chat_id = ${chatId} ORDER BY l.agent_id`;
        // Only a direct chat has its own person. A group's card names no one here: `askedBy` makes
        // a card the room's own when the group is shared (`ChatSharing.settleCards`).
        const own = chat?.personId ?? null;
        if (own !== null && own !== asker.personId) state = { ...state, askedBy: asker };
      }
    }
    state = yield* projectOncePause(sql, orgId, state);
    const at = iso(input.now);
    // Only a card that asks waits for anyone: Home and its notice follow this.
    const awaiting =
      state.phase === "asked"
        ? yield* decidersIn(orgId, chatId).pipe(Effect.provideService(SqlClient.SqlClient, sql))
        : [];
    if (Option.isSome(existing)) {
      const widget = yield* repo.updateWidget({
        ...existing.value,
        audience,
        expectedRevision: existing.value.revision,
        state,
        awaiting,
        closedAt: null,
        updatedAt: at,
      });
      yield* track(widget, at);
      yield* publish({ type: "widget.updated", orgId, widget });
      return true;
    }
    const message = yield* repo.insertMessage({
      orgId,
      chatId,
      audience,
      messageId: AvalonMessageId.make(widgetId),
      author: { _tag: "system" },
      kind: "system",
      body: state.text,
      intent: null,
      mentions: [],
      replyTo: null,
      widgetId: null,
      floorRunId: null,
      status: "posted",
      sentBy: null,
      clientMessageId: null,
      createdAt: at,
      editedAt: null,
    });
    const widget = {
      orgId,
      chatId,
      messageId: message.messageId,
      widgetId,
      widgetClass: "native" as const,
      type: "deferral",
      state,
      source: null,
      feed: null,
      awaiting,
      pinnedAt: null,
      closedAt: null,
      updatedAt: at,
    };
    yield* repo.insertWidget({ ...widget, audience });
    yield* track({ ...widget, revision: 1 }, at);
    // The insert links the message to the card; clients only attach a card through that link.
    yield* publish({ type: "message.posted", orgId, message: { ...message, widgetId } });
    yield* publish({ type: "widget.updated", orgId, widget: { ...widget, revision: 1 } });
    return true;
  });
  const close = Effect.fn("Deferrals.closeCard")(function* (input: {
    readonly orgId: AvalonOrgId;
    readonly itemId: AvalonMemoryItemId;
    readonly now: number;
    readonly closed: AvalonDeferralCard["closed"];
    readonly fired?: true;
    /** Its run is stopped, not ended: the card offers Start again (`START_AGAIN_ACTIONS`). */
    readonly restartable?: true;
  }) {
    const { orgId, itemId } = input;
    const widgetId = AvalonWidgetId.make(deferralWidgetId(orgId, itemId));
    const existing = yield* repo.getWidget({ orgId, widgetId });
    if (Option.isNone(existing)) return;
    const at = iso(input.now);
    if (input.closed === "done" || input.closed === "undone" || input.closed === "cancelled") {
      yield* settleStandingReminder(
        { orgId, widgetId, at },
        input.closed === "done" ? "done" : "undone",
      ).pipe(
        Effect.provideService(Repository.AvalonChatRepository, repo),
        Effect.provideService(SqlClient.SqlClient, sql),
        (effect) =>
          Option.isSome(hub) ? Effect.provideService(effect, AvalonChatHub, hub.value) : effect,
      );
    }
    const previous = existing.value.state;
    const card = typeof previous === "object" && previous !== null ? previous : undefined;
    const offered: ReadonlyArray<unknown> =
      card !== undefined && "actions" in card && Array.isArray(card.actions) ? card.actions : [];
    // Closed already by a person's stop: only an end of the item itself (its agent's cancel, or
    // memory's done) changes it, taking Start again away, since nothing could start then.
    if (existing.value.closedAt !== null) {
      if (input.restartable || card === undefined || !offered.includes("start_again")) return;
    }
    const state =
      card === undefined
        ? previous
        : {
            ...card,
            closed: input.closed ?? ("closed" in card ? card.closed : undefined),
            actions: input.restartable
              ? START_AGAIN_ACTIONS
              : input.fired
                ? []
                : offered.filter((action) => action !== "start_again"),
          };
    const widget = yield* repo.updateWidget({
      ...existing.value,
      audience: "chat",
      state,
      awaiting: [],
      expectedRevision: existing.value.revision,
      closedAt: existing.value.closedAt ?? at,
      updatedAt: at,
    });
    yield* track(widget, at);
    yield* publish({ type: "widget.updated", orgId, widget });
  });
  /** Redraws an item's open card after it was paused or resumed in Scheduled. */
  const repause = Effect.fn("Deferrals.repauseCard")(function* (input: {
    readonly orgId: AvalonOrgId;
    readonly itemId: AvalonMemoryItemId;
    readonly now: number;
  }) {
    const { orgId, itemId } = input;
    const widgetId = AvalonWidgetId.make(deferralWidgetId(orgId, itemId));
    const existing = yield* repo.getWidget({ orgId, widgetId });
    if (Option.isNone(existing) || existing.value.closedAt !== null) return;
    const card = decodeOpenCard(existing.value.state);
    if (Option.isNone(card) || card.value.phase !== undefined) return;
    const widget = yield* repo.updateWidget({
      ...existing.value,
      audience: cardAudience(card.value, "chat"),
      state: yield* projectOncePause(sql, orgId, card.value),
      expectedRevision: existing.value.revision,
      updatedAt: iso(input.now),
    });
    yield* publish({ type: "widget.updated", orgId, widget });
  });
  return { write, close, repause, publish };
});

export const hex = (value: string) =>
  Array.from(new TextEncoder().encode(value), (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );

export function deferralRecordReferences(title: string, links: ReadonlyArray<string> = []) {
  return new Set([
    ...links.map((value) => value.trim()).filter((value) => /^[^\s:]+(?::[1-9]\d*)?$/.test(value)),
    ...extractSerialTokens(title),
    ...extractSpaceRecordIds(title),
  ]);
}

export const makeDeferralStarter = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const queue = yield* AvalonEventQueue.AvalonEventQueue;
  const cards = yield* makeDeferralCards;
  /**
   * Marks the run started and hands the work to the lead as `deferral.due`, inside the
   * caller's transaction. The event dedupes on the due fire id, so a replay, a late fire
   * and a [Start now] tap share one start. `at` is the fire's time, so a replay enqueues
   * the same event.
   */
  return Effect.fn("Deferrals.start")(function* (input: {
    readonly orgId: AvalonOrgId;
    readonly itemId: AvalonMemoryItemId;
    readonly dueAt: number;
    readonly card: AvalonDeferralCard;
    readonly provenance: AvalonAuthor;
    readonly at: number;
    readonly now: number;
    /** The run state the caller read in this transaction. */
    readonly from: string;
    /** The item: its maker gets the work (`promiserLead`), capped by where it was asked from. */
    readonly item:
      | (DeferralSource & { readonly links?: ReadonlyArray<string>; readonly said_by?: string })
      | undefined;
    /** A start after a dropped one (`DeferralSnapshot.restarts`). */
    readonly restarts?: number;
    /** Binds a self-wake to the direct chat it was set in. */
    readonly chatId?: AvalonChatId;
    /** Self-wakes have no decision card to close. */
    readonly silent?: boolean;
  }) {
    const { orgId, itemId, dueAt, at, now } = input;
    const lead = yield* promiserLead(sql, orgId, input.item);
    if (lead === undefined) return false;
    const [run] = yield* sql<{ restartedBy: AvalonPersonId | null; wasDue: number | null }>`SELECT
        CASE WHEN json_valid(snapshot_json) THEN json_extract(snapshot_json, '$.restartedBy') END
          AS "restartedBy",
        CASE WHEN json_valid(snapshot_json) THEN json_extract(snapshot_json, '$.wasDue') END
          AS "wasDue"
      FROM avalon_deferral_runs WHERE org_id = ${orgId} AND item_id = ${itemId} AND due_at = ${dueAt}`;
    const restartedBy = run?.restartedBy ?? undefined;
    if (
      yield* stopIfRestarterLeft(sql, cards, {
        orgId,
        itemId,
        dueAt,
        from: input.from,
        restartedBy,
        now,
      })
    )
      return false;
    const origin = restartedOrigin(
      yield* firingOrigin(sql, orgId, input.item, lead),
      lead,
      restartedBy,
    );
    // The turn that set it up: what it does when due answers whoever asked there, unless
    // someone else started it again.
    const asked =
      input.item?.source_event === undefined || restartedBy !== undefined
        ? []
        : yield* sql<{ wakeupId: AvalonWakeupId }>`SELECT wakeup_id AS "wakeupId" FROM avalon_events
            WHERE org_id = ${orgId} AND event_id = ${input.item.source_event}
              AND wakeup_id IS NOT NULL ORDER BY event_id`;
    const moved = yield* sql`UPDATE avalon_deferral_runs SET state = 'started', updated_at = ${now}
      WHERE org_id = ${orgId} AND item_id = ${itemId} AND due_at = ${dueAt}
        AND state = ${input.from} RETURNING item_id`;
    if (moved.length === 0) return false;
    const dedupeKey = deferralStartKey(itemId, dueAt, input.restarts);
    yield* queue
      .enqueue(
        yield* decodeEvent({
          _tag: "deferral.due",
          eventId: AvalonEventId.make(`deferral_${hex(`${orgId.length}:${orgId}${dedupeKey}`)}`),
          orgId,
          agentId: lead.agentId,
          receivedAt: iso(at),
          provenance: input.provenance,
          dedupeKey,
          subject: { type: "deferral", itemId, phase: "due" },
          lateByMs: Math.max(0, at - (run?.wasDue ?? dueAt)),
          ...(origin === undefined ? {} : { origin }),
          ...(input.chatId === undefined ? {} : { chatId: input.chatId }),
          ...(asked.length === 0 ? {} : { askedIn: asked.map((row) => row.wakeupId) }),
        }),
      )
      .pipe(
        // A start under this key from another path (tap vs fire) already handed the work over.
        Effect.catchTags({
          AvalonEventQueueConflict: Effect.fn("Deferrals.startConflict")(function* (conflict) {
            const [stored] = yield* sql<{ agentId: string }>`SELECT agent_id AS "agentId"
              FROM avalon_events WHERE org_id = ${orgId} AND dedupe_key = ${dedupeKey}
                AND tag = 'deferral.due' ORDER BY event_id`;
            if (stored === undefined) return yield* conflict;
            if (stored.agentId !== lead.agentId) {
              yield* Effect.logWarning("Avalon deferral start went to another lead", {
                orgId,
                itemId,
                agentId: lead.agentId,
                storedAgentId: stored.agentId,
              });
              return yield* conflict;
            }
          }),
        }),
      );
    if (input.silent === true) return true;
    const { note: _note, lateSince: _lateSince, ...state } = input.card;
    yield* cards.write({
      orgId,
      itemId,
      saidBy: input.item?.said_by,
      // Its turn may still wait on the day's budget, so the card says who was asked, not that it ran.
      state: {
        ...state,
        closed: "started",
        text: `Asked ${lead.name} to start it.`,
        phase: "started",
        actions: [],
        agent: lead.name,
      },
      chatId: null,
      now,
    });
    return true;
  });
});

/**
 * The asked card's words under its title. `text`, for older apps, also names the taps; `note` is
 * only why Avalon won't or can't start it, since the buttons say the rest.
 */
export function askCopy(input: {
  readonly dueAt: number;
  readonly now: number;
  readonly clock: TextClock;
  readonly startable: boolean;
  readonly why: ReadonlyArray<string>;
}) {
  const taps = input.startable
    ? "Tap Start now to start it, Monday to move it, or Cancel."
    : "Tap Monday to move it, or Cancel.";
  const reason =
    input.why.length === 0
      ? ""
      : input.startable
        ? ` I won't start it on my own: ${input.why.join("; ")}.`
        : ` I can't start it now: ${input.why.join("; ")}.`;
  return {
    text: `Due at ${ownerTime(input.dueAt, input.now, input.clock)}. ${taps}${reason}${lateNote(input.dueAt, input.now, input.clock)}`,
    note: reason.trim(),
    ...(isLate(input.dueAt, input.now) ? { lateSince: iso(input.dueAt) } : {}),
  };
}

/** An explicit terminal status in memory supplies the close reason. */
export const memoryCloseReason = (head: MemoryItemHead | undefined) =>
  head?.status === "done" || head?.status === "cancelled" ? head.status : undefined;

/** Whether an agent is paused: a person's [Start now] never queues work for it then. */
export const agentPaused = Effect.fn("Deferrals.agentPaused")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  agentId: string,
) {
  const rows =
    yield* sql`SELECT 1 FROM avalon_agents WHERE org_id = ${orgId} AND agent_id = ${agentId}
    AND paused_at IS NOT NULL`;
  return rows.length > 0;
});

/**
 * Draws a pending run's decision card again from its committed item, with a new revision: the
 * run asks, keeps the item's chat, source event, links and fingerprint, and lists the taps it can
 * take. A gone or closed item closes the card instead. In the caller's transaction; no memory I/O.
 */
export const makeDeferralRedraw = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const cards = yield* makeDeferralCards;
  const encodeSnapshot = Schema.encodeEffect(Schema.fromJsonString(DeferralSnapshot));
  return Effect.fn("Deferrals.redraw")(function* (input: {
    readonly orgId: AvalonOrgId;
    readonly itemId: AvalonMemoryItemId;
    readonly run: {
      readonly state: string;
      readonly dueAt: number;
      readonly onDue: AvalonDeferralCard["onDue"];
      readonly snapshot: DeferralSnapshot;
    };
    readonly item: { readonly head: MemoryItemHead; readonly body: string } | undefined;
    readonly why: ReadonlyArray<string>;
    readonly clock: TextClock;
    readonly now: number;
  }) {
    const { orgId, itemId, run, item, now } = input;
    if (item === undefined || !deferralOpen(item.head))
      return yield* cards.close({ orgId, itemId, now, closed: memoryCloseReason(item?.head) });
    const lead = yield* deferralLead(sql, orgId, item.head, input.run.snapshot.restartedBy);
    const snapshot: DeferralSnapshot = {
      ...run.snapshot,
      links: item.head.links,
      source: {
        ...(item.head.chat === undefined ? {} : { chat: item.head.chat }),
        ...(item.head.source_event === undefined ? {} : { sourceEvent: item.head.source_event }),
      },
      drawn: { fingerprint: deferralFingerprint(item) },
      ...(run.state === "started" ? { restarts: (run.snapshot.restarts ?? 0) + 1 } : {}),
    };
    const { graceEndsAt: _grace, ...kept } = snapshot;
    const json = yield* encodeSnapshot(kept);
    yield* sql`UPDATE avalon_deferral_runs SET state = 'asked', snapshot_json = ${json},
        updated_at = ${now}
      WHERE org_id = ${orgId} AND item_id = ${itemId} AND due_at = ${run.dueAt}
        AND state = ${run.state}`;
    const startable = lead !== undefined;
    yield* cards.write({
      orgId,
      itemId,
      saidBy: item.head.said_by,
      state: {
        itemId,
        title: item.head.title,
        dueAt: iso(run.dueAt),
        onDue: run.onDue,
        ...askCopy({
          dueAt: run.dueAt,
          now,
          clock: input.clock,
          startable,
          why: lead === undefined ? [...input.why, "there is no active agent"] : input.why,
        }),
        phase: "asked",
        actions: decisionActions(startable),
        ...(lead === undefined ? {} : { agent: lead.name }),
      },
      chatId: null,
      now,
    });
  });
});

/** What a decision card offers: [Start now] only when the tap has what a start needs. */
export const decisionActions = (startable: boolean): ReadonlyArray<AvalonDeferralCardAction> =>
  startable ? ["start_now", "monday", "cancel"] : ["monday", "cancel"];
