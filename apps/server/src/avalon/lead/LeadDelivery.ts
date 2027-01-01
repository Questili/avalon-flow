import { readSchedule } from "../triggers/avalonSchedules.ts";
import { nativeLane, LOST_SETUP } from "../scheduled/personal.ts";
import { scheduledTaskIdOf } from "../scheduled/wait.ts";
import { markFrom } from "../scheduled/runMark.ts";
import { NOTHING_TO_REPORT, recordRun } from "../scheduled/runs.ts";
import {
  type AvalonAgentId,
  AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonWakeupId,
  AvalonWidgetId,
  type AvalonWidget,
} from "@t3tools/contracts/avalonChat";
import { AVALON_TROUBLE_WHY } from "@t3tools/contracts/avalonHostCare";
import {
  type AvalonEvent,
  AvalonEventId,
  AvalonCardAsker,
  AvalonReminderCard,
  AvalonScheduledTaskCard,
} from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import { oneLine } from "../text.ts";
import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import * as Scheduler from "../../scheduling/Scheduler.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonHostCare } from "../host/AvalonHostCare.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import { chatShared, historyFloor } from "../chat/sharing.ts";
import * as AvalonEventQueue from "./AvalonEventQueue.ts";
import { AvalonPresence, syncQueued } from "../reply/AvalonPresence.ts";
import { sendClientMessageId } from "../reply/turnVoice.ts";
import {
  cardTapFailureId,
  decodeCardTapAnswer,
  LATE_NOTICE_PREFIX,
  lateNoticeId,
  runsLate,
} from "./cardTapDeliveries.ts";
import { directChatWith, theirDirectChat } from "../triggers/deferralOrigin.ts";
import { iso } from "../dayText.ts";

export type DeliveryKind = "reminder" | "routine" | "scheduled_task" | "card_tap";
const CARD_TAP_DEADLINE_MS = 60 * 60_000;

/**
 * What the server does once the lead's wake-up for `eventId` ends. `reminder` and `routine`
 * attach a new card to the lead's message; `scheduled_task` records the run on its standing card.
 * A routine or scheduled run whose finished wake-up wrote nothing had nothing to report: no message.
 */
export interface Delivery {
  readonly orgId: AvalonOrgId;
  readonly eventId: AvalonEventId;
  readonly kind: DeliveryKind;
  readonly agentId: AvalonAgentId;
  /** The wake-up's lane: where the lead's message lands. */
  readonly chatId: AvalonChatId;
  readonly widget: {
    readonly widgetId: AvalonWidgetId;
    readonly type: string;
    readonly state: unknown;
  };
  /** Avalon's own line when the lead can't write it, saying so. */
  readonly fallbackBody: string;
  readonly deadlineAt: number;
  /** Avalon's line goes to everyone in the chat: a teammate's own reminder, in their chat. */
  readonly forChat?: true;
}

export class AvalonLeadDeliveryError extends Schema.TaggedError<AvalonLeadDeliveryError>()(
  "AvalonLeadDeliveryError",
  { orgId: AvalonOrgId, cause: Schema.Defect() },
) {}

export class AvalonLeadDelivery extends Context.Service<
  AvalonLeadDelivery,
  {
    /**
     * In the caller's transaction: queues the lead's wake-up and records the delivery. False when
     * the event was already queued, so a replayed fire records nothing new.
     */
    readonly handOff: (
      event: AvalonEvent,
      delivery: Delivery,
    ) => Effect.Effect<boolean, AvalonLeadDeliveryError>;
    /** Records a delivery for an event already queued or claimed. Idempotent. */
    readonly track: (delivery: Delivery) => Effect.Effect<void, AvalonLeadDeliveryError>;
    /** Posts Avalon's own line now, for when no wake-up can run. */
    readonly fallback: (delivery: Delivery) => Effect.Effect<void, AvalonLeadDeliveryError>;
    /** Settles this org's pending deliveries whose wake-up ended, failed or waited too long. */
    readonly settle: (orgId: AvalonOrgId) => Effect.Effect<void, AvalonLeadDeliveryError>;
    readonly settleCardTaps: (
      orgId: AvalonOrgId,
      eventIds: ReadonlyArray<AvalonEventId>,
    ) => Effect.Effect<void, AvalonLeadDeliveryError>;
  }
>()("t3/avalon/lead/LeadDelivery/AvalonLeadDelivery") {}

/** A reminder waits this long for its wake-up; a routine and a scheduled run wait longer. */
export const DELIVERY_DEADLINE_MS: Record<DeliveryKind, number> = {
  reminder: 10 * 60_000,
  routine: 20 * 60_000,
  scheduled_task: 30 * 60_000,
  card_tap: CARD_TAP_DEADLINE_MS,
};
const EXCERPT_MAX = 200;
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const decodeScheduledCard = Schema.decodeUnknownEffect(AvalonScheduledTaskCard);
const encodeScheduledCard = Schema.encodeEffect(AvalonScheduledTaskCard);

const excerpt = (body: string) => {
  const chars = Array.from(oneLine(body));
  return chars.length > EXCERPT_MAX
    ? `${chars.slice(0, EXCERPT_MAX - 1).join("")}…`
    : chars.join("");
};

const decodeAsker = Schema.decodeUnknownOption(Schema.Struct({ askedBy: AvalonCardAsker }));
const decodeReminder = Schema.decodeUnknownOption(AvalonReminderCard);
/** Who asked for a shared chat's own card, from its state. */
const askedByOf = (state: unknown) => Option.getOrUndefined(decodeAsker(state))?.askedBy;

/** A shared chat's own card (`askedBy`) is written for everyone there; any other, for the owner. */
export const cardAudience = (
  state: unknown,
  otherwise: Repository.WriteAudience = "owner",
): Repository.WriteAudience =>
  typeof state === "object" && state !== null && "askedBy" in state ? "chat" : otherwise;

/** Server card writes shared by deliveries and the cards they settle. Runs in the caller's transaction. */
export const makeCardWriter = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* Repository.AvalonChatRepository;
  const hub = yield* Effect.serviceOption(AvalonChatHub);
  const publish = (event: Parameters<AvalonChatHub["Service"]["publish"]>[0]) =>
    Option.isSome(hub) ? sql.afterCommit(hub.value.publish(event)) : Effect.void;

  const widgetRow = (
    orgId: AvalonOrgId,
    chatId: AvalonChatId,
    messageId: AvalonMessageId,
    widget: Delivery["widget"],
    at: string,
  ): Omit<AvalonWidget, "revision"> => ({
    orgId,
    chatId,
    messageId,
    widgetId: widget.widgetId,
    widgetClass: "native",
    type: widget.type,
    state: widget.state,
    source: null,
    feed: null,
    awaiting: [],
    pinnedAt: null,
    closedAt: null,
    updatedAt: at,
  });

  /** Links a new card to an existing message, which clients then redraw with it. */
  const attach = Effect.fn("AvalonCards.attach")(function* (
    orgId: AvalonOrgId,
    chatId: AvalonChatId,
    messageId: AvalonMessageId,
    widget: Delivery["widget"],
    now: number,
  ) {
    const row = widgetRow(orgId, chatId, messageId, widget, iso(now));
    yield* repo.insertWidget({ ...row, audience: cardAudience(widget.state) });
    const message = yield* repo.getMessage({ orgId, messageId });
    if (Option.isSome(message))
      yield* publish({ type: "message.posted", orgId, message: message.value });
    yield* publish({ type: "widget.updated", orgId, widget: { ...row, revision: 1 } });
  });

  /** Posts a system line carrying a new card. Idempotent on `messageId`. */
  const post = Effect.fn("AvalonCards.post")(function* (
    orgId: AvalonOrgId,
    chatId: AvalonChatId,
    messageId: AvalonMessageId,
    body: string,
    widget: Delivery["widget"],
    now: number,
    given: Repository.WriteAudience = "owner",
  ) {
    const audience = cardAudience(widget.state, given);
    const existing = yield* repo.getWidget({ orgId, widgetId: widget.widgetId });
    if (Option.isSome(existing)) return existing.value;
    const at = iso(now);
    const message = yield* repo.insertMessage({
      orgId,
      chatId,
      audience,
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
      createdAt: at,
      editedAt: null,
    });
    const row = widgetRow(orgId, chatId, message.messageId, widget, at);
    yield* repo.insertWidget({ ...row, audience });
    yield* publish({
      type: "message.posted",
      orgId,
      message: { ...message, widgetId: widget.widgetId },
    });
    yield* publish({ type: "widget.updated", orgId, widget: { ...row, revision: 1 } });
    return { ...row, revision: 1 };
  });

  /** Rewrites a card's state in place; a closed card stays closed unless `closed` says otherwise. */
  const update = Effect.fn("AvalonCards.update")(function* (
    widget: AvalonWidget,
    state: unknown,
    now: number,
    closed?: boolean,
  ) {
    const at = iso(now);
    const updated = yield* repo.updateWidget({
      ...widget,
      audience: cardAudience(state),
      state,
      expectedRevision: widget.revision,
      closedAt: closed === undefined ? widget.closedAt : closed ? at : null,
      updatedAt: at,
    });
    yield* publish({ type: "widget.updated", orgId: widget.orgId, widget: updated });
    return updated;
  });
  return { attach, post, update };
});

interface Row {
  readonly eventId: string;
  readonly kind: DeliveryKind;
  readonly agentId: string;
  readonly chatId: string;
  readonly widgetId: string;
  readonly widgetType: string;
  readonly state: string;
  readonly fallbackBody: string;
  readonly deadlineAt: number;
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* Repository.AvalonChatRepository;
  const queue = yield* AvalonEventQueue.AvalonEventQueue;
  const care = yield* Effect.serviceOption(AvalonHostCare);
  const chat = yield* Effect.serviceOption(AvalonChatService);
  const presence = yield* Effect.serviceOption(AvalonPresence);
  const hub = yield* Effect.serviceOption(AvalonChatHub);
  const cards = yield* makeCardWriter;

  const record = Effect.fn("AvalonLeadDelivery.record")(function* (
    delivery: Delivery,
    now: number,
    status: "pending" | "fallback" = "pending",
  ) {
    const state = yield* encodeJson(delivery.widget.state);
    yield* sql`INSERT INTO avalon_lead_deliveries (org_id, event_id, kind, agent_id, chat_id, widget_id,
        widget_type, state_json, fallback_body, deadline_at, status, message_id, created_at, updated_at)
      VALUES (${delivery.orgId}, ${delivery.eventId}, ${delivery.kind}, ${delivery.agentId},
        ${delivery.chatId}, ${delivery.widget.widgetId}, ${delivery.widget.type}, ${state},
        ${delivery.fallbackBody}, ${delivery.deadlineAt}, ${status}, NULL, ${now}, ${now})
      ON CONFLICT (org_id, event_id) DO NOTHING`;
  });

  // A scheduled run settles on its standing card: the run's result, or why there is none.
  const settleRun = Effect.fn("AvalonLeadDelivery.settleRun")(function* (
    orgId: AvalonOrgId,
    widgetId: AvalonWidgetId,
    lastRun: AvalonScheduledTaskCard["lastRun"],
    now: number,
  ) {
    const widget = yield* repo.getWidget({ orgId, widgetId });
    if (Option.isNone(widget) || widget.value.type !== "scheduled_task") return;
    const card = yield* decodeScheduledCard(widget.value.state);
    yield* cards.update(widget.value, yield* encodeScheduledCard({ ...card, lastRun }), now);
  });

  /** Why a scheduled run can't land where it was set, or undefined when it still can. */
  const unreachedSchedule = Effect.fnUntraced(function* (
    delivery: Delivery,
    card: AvalonScheduledTaskCard,
  ) {
    const { orgId } = delivery;
    const source = yield* readSchedule(sql, orgId, card.itemId);
    const [nativeEvent] =
      source === undefined
        ? yield* sql`SELECT 1 FROM avalon_events WHERE org_id = ${orgId}
          AND event_id = ${delivery.eventId}
          AND json_extract(json, '$.subject.triggerId') = ${`native:${card.itemId}`}
          ORDER BY event_id`
        : [];
    const lane =
      source === undefined
        ? nativeEvent === undefined
          ? "owner"
          : "missing"
        : yield* nativeLane(sql, source);
    if (lane === "missing" || (source !== undefined && source.deletedAt !== null))
      return LOST_SETUP;
    if (
      lane === "closed" ||
      (lane === "personal" &&
        (delivery.chatId !== source?.chatId || delivery.agentId !== source.agentId))
    )
      return "The schedule can't reach its original chat.";
    return undefined;
  });

  /**
   * A scheduled run or card tap past its time: tells the person what holds it up, if anything, and
   * leaves the event queued, so the agent still does it. False when it can't land anyway, so the
   * caller gives it up as before. Idempotent on `lateNoticeId`.
   */
  const lateIn = Effect.fn("AvalonLeadDelivery.lateIn")(function* (
    delivery: Delivery,
    now: number,
  ) {
    const { orgId } = delivery;
    const messageId = lateNoticeId(delivery.eventId);
    if (Option.isSome(yield* repo.getMessage({ orgId, messageId }))) return true;
    const why = Option.isSome(care)
      ? yield* care.value.causeFor(orgId, delivery.agentId)
      : undefined;
    // A pause holds the queue until it is lifted, so the line says which one it waits on.
    const [held] = yield* sql<{ agent: string | null; company: number }>`SELECT
        (SELECT display_name FROM avalon_agents WHERE org_id = ${orgId}
          AND agent_id = ${delivery.agentId} AND paused_at IS NOT NULL) AS agent,
        EXISTS (SELECT 1 FROM avalon_org_state WHERE org_id = ${orgId} AND paused = 1) AS company`;
    const because =
      held?.company === 1
        ? ": Avalon Flow is paused until the owner resumes it"
        : held?.agent != null
          ? `: ${held.agent} is paused until the owner resumes it`
          : why === undefined
            ? ""
            : `: ${AVALON_TROUBLE_WHY[why.cause]}`;
    let body: string;
    let audience: Repository.WriteAudience;
    if (delivery.kind === "card_tap") {
      if (Option.isNone(chat)) return false;
      if (yield* chatShared(sql, { orgId, chatId: delivery.chatId })) {
        const [below] = yield* sql<{ ok: number }>`SELECT 1 AS ok
          FROM avalon_widgets w
          JOIN avalon_messages anchor ON anchor.org_id = w.org_id AND anchor.message_id = w.message_id
          WHERE w.org_id = ${orgId} AND w.widget_id = ${delivery.widget.widgetId}
            AND anchor.seq < COALESCE(${historyFloor(sql, orgId, delivery.chatId)}, 0)
          LIMIT 1`;
        if (below !== undefined) return false;
      }
      const { agentName, label } = yield* decodeCardTapAnswer(delivery.widget.state);
      body = `${agentName} hasn't got to your “${label}” yet${because}. It will act on it when it can and say it's late; no need to tap again.`;
      audience = "chat";
    } else {
      const card = Option.getOrUndefined(
        yield* decodeScheduledCard(delivery.widget.state).pipe(Effect.option),
      );
      if (card === undefined || (yield* unreachedSchedule(delivery, card)) !== undefined)
        return false;
      if (because === "") return true;
      const [agent] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_agents
        WHERE org_id = ${orgId} AND agent_id = ${delivery.agentId}`;
      const name = agent?.name ?? "The agent";
      const title = /"(.*)"/.exec(delivery.fallbackBody)?.[1];
      const asker = askedByOf(delivery.widget.state);
      // A room's own routine: its title stays out of the room, as in the fallback.
      body =
        asker !== undefined
          ? `A routine ${asker.left === true ? "someone who has left" : asker.name} set is running late. It will still run.`
          : title === undefined
            ? `A scheduled run is running late${because}. ${name} will still do it and post when it does.`
            : `"${title}" is running late${because}. ${name} will still do it and post when it does.`;
      audience = cardAudience(
        delivery.widget.state,
        (yield* theirDirectChat(sql, orgId, delivery.chatId, delivery.agentId)) === undefined
          ? "owner"
          : "chat",
      );
    }
    const message = yield* repo.insertMessage({
      orgId,
      chatId: delivery.chatId,
      audience,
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
      createdAt: iso(now),
      editedAt: null,
      ...(why?.told === true ? { silent: true as const } : {}),
    });
    if (Option.isSome(hub))
      yield* sql.afterCommit(hub.value.publish({ type: "message.posted", orgId, message }));
    return true;
  });

  const fallbackIn = Effect.fn("AvalonLeadDelivery.fallbackIn")(function* (
    delivery: Delivery,
    now: number,
  ) {
    const { orgId } = delivery;
    if (delivery.kind === "card_tap") {
      if (Option.isNone(chat)) return;
      if (yield* chatShared(sql, { orgId, chatId: delivery.chatId })) {
        const [below] = yield* sql<{ ok: number }>`SELECT 1 AS ok
          FROM avalon_widgets w
          JOIN avalon_messages anchor ON anchor.org_id = w.org_id AND anchor.message_id = w.message_id
          WHERE w.org_id = ${orgId} AND w.widget_id = ${delivery.widget.widgetId}
            AND anchor.seq < COALESCE(${historyFloor(sql, orgId, delivery.chatId)}, 0)
          LIMIT 1`;
        if (below !== undefined) return;
      }
      const answer = yield* decodeCardTapAnswer(delivery.widget.state);
      const messageId = cardTapFailureId(delivery.eventId);
      if (Option.isSome(yield* repo.getMessage({ orgId, messageId }))) return;
      const reopened = yield* chat.value.reopenAnswered({
        ...answer,
        orgId,
        widgetId: delivery.widget.widgetId,
      });
      if (!reopened) return;
      const why = Option.isSome(care)
        ? yield* care.value.causeFor(orgId, delivery.agentId)
        : undefined;
      const { agentName, label } = answer;
      const body =
        why === undefined
          ? `${agentName} didn't get to your “${label}” this time. Nothing was done, and the card takes your tap again.`
          : `${agentName} didn't get to your “${label}”: ${AVALON_TROUBLE_WHY[why.cause]}. Nothing was done, and the card takes your tap again.`;
      const message = yield* repo.insertMessage({
        orgId,
        chatId: delivery.chatId,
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
        createdAt: iso(now),
        editedAt: null,
      });
      if (Option.isSome(hub)) yield* hub.value.publish({ type: "message.posted", orgId, message });
      return;
    }
    if (delivery.kind === "scheduled_task") {
      const card = Option.getOrUndefined(
        yield* decodeScheduledCard(delivery.widget.state).pipe(Effect.option),
      );
      if (card === undefined) return;
      const settleFailure = (note: string) =>
        settleRun(
          orgId,
          delivery.widget.widgetId,
          {
            at: card.lastRun?.at ?? iso(now),
            status: "failed",
            note,
          },
          now,
        );
      const unreached = yield* unreachedSchedule(delivery, card);
      if (unreached !== undefined) {
        yield* settleFailure(unreached);
        return;
      }
      // Why the run didn't happen, when an open trouble knows it; once the owner was told of
      // that trouble, this line rings no one.
      const why = Option.isSome(care)
        ? yield* care.value.causeFor(orgId, delivery.agentId)
        : undefined;
      const title = /"(.*)"/.exec(delivery.fallbackBody)?.[1];
      const asker = askedByOf(delivery.widget.state);
      // A room's own routine: its title stays out of the room, whoever reads it now.
      const body =
        asker !== undefined
          ? `A routine ${asker.left === true ? "someone who has left" : asker.name} set didn't run this time.`
          : why === undefined
            ? delivery.fallbackBody
            : title === undefined
              ? `${delivery.fallbackBody.replace(/\.$/, "")}: ${AVALON_TROUBLE_WHY[why.cause]}.`
              : `"${title}" didn't run: ${AVALON_TROUBLE_WHY[why.cause]}.`;
      yield* repo
        .insertMessage({
          orgId,
          chatId: delivery.chatId,
          audience: cardAudience(
            delivery.widget.state,
            (yield* theirDirectChat(sql, orgId, delivery.chatId, delivery.agentId)) === undefined
              ? "owner"
              : "chat",
          ),
          messageId: AvalonMessageId.make(`${STORED_ID.runFailed}${delivery.eventId}`),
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
          createdAt: iso(now),
          editedAt: null,
          ...(why?.told === true ? { silent: true as const } : {}),
        })
        .pipe(
          Effect.tap((message) =>
            Option.isSome(hub)
              ? sql.afterCommit(hub.value.publish({ type: "message.posted", orgId, message }))
              : Effect.void,
          ),
        );
      yield* settleFailure(excerpt(body));
      return;
    }
    const { widget } = delivery;
    const asker = askedByOf(widget.state);
    if (delivery.kind === "reminder" && delivery.forChat === undefined && asker !== undefined)
      return yield* roomReminder(delivery, asker, now);
    const marked =
      delivery.kind === "reminder" &&
      delivery.forChat === undefined &&
      typeof widget.state === "object" &&
      widget.state !== null
        ? { ...widget, state: { ...widget.state, fallback: true } }
        : widget;
    yield* cards.post(
      orgId,
      delivery.chatId,
      AvalonMessageId.make(widget.widgetId),
      delivery.fallbackBody,
      marked,
      now,
      delivery.forChat === undefined ? "owner" : "chat",
    );
  });
  /**
   * A room's own reminder its lead didn't write, re-resolved now: the room gets only that it is
   * due, while its agent still posts there; the asker the reminder, in their own chat with that
   * agent; with neither, the owner one bare line. Nothing goes to anyone else's chat.
   */
  const roomReminder = Effect.fn("AvalonLeadDelivery.roomReminder")(function* (
    delivery: Delivery,
    asker: AvalonCardAsker,
    now: number,
  ) {
    const { orgId, widget } = delivery;
    const name = asker.left === true ? "Someone who has left" : asker.name;
    const [room] = yield* sql<{ title: string | null }>`SELECT c.title FROM avalon_chats c
      WHERE c.org_id = ${orgId} AND c.chat_id = ${delivery.chatId} AND c.archived_at IS NULL
        AND EXISTS (SELECT 1 FROM avalon_chat_members m WHERE m.org_id = c.org_id
          AND m.chat_id = c.chat_id AND m.principal_kind = 'agent'
          AND m.agent_id = ${delivery.agentId} AND m.left_at IS NULL)`;
    const line = (
      chatId: AvalonChatId,
      id: string,
      body: string,
      audience: Repository.WriteAudience,
    ) =>
      repo
        .insertMessage({
          orgId,
          chatId,
          audience,
          messageId: AvalonMessageId.make(`${widget.widgetId}:${id}`),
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
          createdAt: iso(now),
          editedAt: null,
        })
        .pipe(
          Effect.tap((message) =>
            Option.isSome(hub)
              ? sql.afterCommit(hub.value.publish({ type: "message.posted", orgId, message }))
              : Effect.void,
          ),
        );
    if (room !== undefined)
      yield* line(delivery.chatId, "bare", `A reminder ${name} set is due.`, "chat");
    const theirs =
      asker.left === true
        ? undefined
        : yield* directChatWith(sql, orgId, asker.personId, delivery.agentId);
    const card = Option.getOrUndefined(decodeReminder(widget.state));
    if (theirs !== undefined && card !== undefined) {
      const { askedBy: _askedBy, ...state } = card;
      return yield* cards.post(
        orgId,
        theirs,
        AvalonMessageId.make(widget.widgetId),
        delivery.fallbackBody,
        { ...widget, state: { ...state, fallback: true } },
        now,
        "chat",
      );
    }
    if (room !== undefined) return;
    const [lead] = yield* sql<{ ownerChatId: string }>`SELECT owner_chat_id AS "ownerChatId"
      FROM avalon_leads WHERE org_id = ${orgId} AND agent_id = ${delivery.agentId}`;
    if (lead !== undefined)
      yield* line(
        AvalonChatId.make(lead.ownerChatId),
        "unreached",
        `A reminder ${name} set is due, but it couldn't reach them or that chat.`,
        "owner",
      );
  });
  const liveForStop = (alias: string) =>
    sql`(${sql.literal(alias)}.kind NOT IN ('reminder', 'routine') OR NOT EXISTS (
      SELECT 1 FROM avalon_org_state s WHERE s.org_id = ${sql.literal(alias)}.org_id AND s.paused = 1))`;
  const settleOne = Effect.fn("AvalonLeadDelivery.settleOne")(function* (
    orgId: AvalonOrgId,
    row: Row,
    now: number,
  ) {
    const delivery: Delivery = {
      orgId,
      eventId: AvalonEventId.make(row.eventId),
      kind: row.kind,
      agentId: row.agentId as AvalonAgentId,
      chatId: AvalonChatId.make(row.chatId),
      widget: {
        widgetId: AvalonWidgetId.make(row.widgetId),
        type: row.widgetType,
        state: yield* decodeJson(row.state),
      },
      fallbackBody: row.fallbackBody,
      deadlineAt: row.deadlineAt,
    };
    // A held turn that passed its time leaves its trouble's count.
    let lapsed = false;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const [pending] = yield* sql<{
          rowId: number;
        }>`SELECT rowid AS "rowId" FROM avalon_lead_deliveries d
          WHERE d.org_id = ${orgId} AND d.event_id = ${row.eventId} AND d.status = 'pending'
            AND ${liveForStop("d")}
          ORDER BY d.event_id`;
        if (pending === undefined) return;
        const [event] = yield* sql<{
          state: string;
          runId: string | null;
          triggerId: string | null;
          itemId: string | null;
          byMail: number;
          budgetDeferred: number;
          wakeupId: string | null;
        }>`SELECT e.state, json_type(e.json, '$.mail') IS NOT NULL AS "byMail", json_extract(e.json, '$.subject.runId') AS "runId",
            COALESCE(json_extract(e.json, '$.subject.triggerId'),
              CASE WHEN json_valid(i.payload_json) THEN json_extract(i.payload_json, '$.payload.triggerId') END
            ) AS "triggerId",
            json_extract(e.json, '$.subject.itemId') AS "itemId", e.budget_deferred AS "budgetDeferred", w.wakeup_id AS "wakeupId"
          FROM avalon_events e
          LEFT JOIN avalon_wakeups w ON w.org_id = e.org_id AND w.wakeup_id = e.wakeup_id
          LEFT JOIN avalon_trigger_inbox i ON ${row.kind === "scheduled_task" ? 1 : 0}
            AND i.org_id = e.org_id AND i.fire_id = json_extract(e.json, '$.subject.runId')
          WHERE e.org_id = ${orgId} AND e.event_id = ${row.eventId} ORDER BY e.event_id`;
        const finish = Effect.fnUntraced(function* (
          status: "delivered" | "fallback",
          messageId: string | null,
        ) {
          yield* sql`UPDATE avalon_lead_deliveries SET status = ${status}, message_id = ${messageId},
            updated_at = ${now} WHERE org_id = ${orgId} AND event_id = ${row.eventId}`;
          if (
            row.kind === "scheduled_task" &&
            event?.runId != null &&
            event.itemId != null &&
            event.triggerId != null
          ) {
            const runId = event.runId;
            yield* recordRun(
              { sql, repo, hub },
              orgId,
              scheduledTaskIdOf(event.triggerId, event.itemId),
              runId,
              now,
              markFrom(
                status === "fallback"
                  ? {
                      outcome: "failed",
                      reason: "The agent couldn't finish this run.",
                      // What they asked to hear of their own mail goes on until they stop it.
                      ...(event.byMail === 1 ? { countsAsFailure: false } : {}),
                    }
                  : messageId === null
                    ? { outcome: "skipped", reason: NOTHING_TO_REPORT }
                    : { outcome: "posted" },
              ),
            );
          }
          if (status !== "delivered" || row.kind !== "card_tap" || Option.isNone(chat)) return;
          // Several taps can be recorded in the same millisecond. Row IDs reflect insertion order.
          const earlier = yield* sql<{ eventId: AvalonEventId }>`SELECT event_id AS "eventId"
            FROM avalon_lead_deliveries WHERE org_id = ${orgId} AND chat_id = ${row.chatId}
              AND widget_id = ${row.widgetId} AND kind = 'card_tap' AND status = 'fallback'
              AND rowid < ${pending.rowId}`;
          yield* chat.value.dismissCardTapFailures({
            orgId,
            chatId: delivery.chatId,
            eventIds: earlier.map(({ eventId }) => eventId),
          });
        });
        const fallback = Effect.gen(function* () {
          yield* fallbackIn(delivery, now);
          yield* finish("fallback", null);
        });
        if (row.kind === "card_tap" && event?.state === "failed") {
          // Failed after a visible step (`finish`'s partway): something may have been done.
          if (event.wakeupId !== null) return yield* finish("delivered", null);
          // A card given back must not also run later: a release or Try again requeues failed events.
          yield* sql`UPDATE avalon_events SET state = 'expired'
            WHERE org_id = ${orgId} AND event_id = ${row.eventId} AND state = 'failed'`;
          lapsed = true;
        }
        if (event === undefined || event.state === "failed" || event.state === "expired")
          return yield* fallback;
        if (event.state === "claimed") return;
        if (event.state === "queued") {
          if (event.budgetDeferred !== 1 && now < row.deadlineAt) return;
          // Past its time: a scheduled run or a card tap still happens late. A reminder's moment
          // has passed and a brief's fallback carries all of it, so those, and anything out of
          // budget, Avalon says now and the lead won't later.
          if (runsLate(row.kind, event.budgetDeferred) && (yield* lateIn(delivery, now))) return;
          const expired = yield* sql`UPDATE avalon_events SET state = 'expired'
            WHERE org_id = ${orgId} AND event_id = ${row.eventId} AND state = 'queued'
            RETURNING event_id`;
          if (expired.length === 0) return;
          lapsed = true;
          return yield* fallback;
        }
        if (row.kind === "card_tap") return yield* finish("delivered", null);
        // Schedules link to the lead's message; reminders and routines need a free card slot.
        const sendKey =
          event.wakeupId === null
            ? null
            : Repository.storedClientId(
                "send",
                sendClientMessageId(AvalonWakeupId.make(event.wakeupId)),
              );
        const continuation = Repository.isContinuation(sql, "m");
        // The turn's own message, never one posted here meanwhile by another turn or by Avalon.
        const [message] = yield* sql<{ messageId: string; body: string }>`
          SELECT message_id AS "messageId", body FROM avalon_messages m
          WHERE org_id = ${orgId} AND chat_id = ${row.chatId} AND author_kind = 'agent'
            AND author_agent_id = ${row.agentId} AND status = 'posted'
            AND (posting_wakeup_id = ${event.wakeupId} OR source_wakeup_id = ${event.wakeupId})
            ${
              row.kind === "scheduled_task"
                ? sql`AND NOT ${continuation}`
                : sql`AND kind = 'text' AND widget_id IS NULL`
            }
          ORDER BY CASE WHEN source_wakeup_id = ${event.wakeupId}
            AND (client_message_id = ${sendKey}
              OR (${continuation} AND substr(client_message_id, 1, length(${sendKey}) + 2) = ${sendKey} || '~b'))
            THEN 0 ELSE 1 END, seq DESC LIMIT 1`;
        if (message === undefined) {
          // A reminder is owed; a routine or scheduled run that found nothing to say posts nothing.
          if (row.kind === "reminder") return yield* fallback;
          if (row.kind === "scheduled_task") {
            const state = yield* decodeScheduledCard(delivery.widget.state);
            yield* settleRun(
              orgId,
              delivery.widget.widgetId,
              { at: state.lastRun?.at ?? iso(now), status: "skipped", note: NOTHING_TO_REPORT },
              now,
            );
          }
          return yield* finish("delivered", null);
        }
        const messageId = AvalonMessageId.make(message.messageId);
        if (row.kind === "scheduled_task") {
          const state = yield* decodeScheduledCard(delivery.widget.state);
          yield* settleRun(
            orgId,
            delivery.widget.widgetId,
            {
              at: state.lastRun?.at ?? iso(now),
              status: "posted",
              note: excerpt(message.body),
              messageId,
            },
            now,
          );
        } else yield* cards.attach(orgId, delivery.chatId, messageId, delivery.widget, now);
        yield* finish("delivered", message.messageId);
      }),
    );
    if (lapsed && Option.isSome(care)) yield* care.value.refresh(orgId);
    if (lapsed && row.kind === "card_tap" && Option.isSome(presence))
      yield* syncQueued(presence.value, orgId, delivery.agentId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
  });

  const settle = Effect.fn("AvalonLeadDelivery.settle")(
    function* (orgId: AvalonOrgId, cardTapIds?: ReadonlyArray<AvalonEventId>) {
      const now = yield* Clock.currentTimeMillis;
      const rows = yield* sql<Row>`SELECT event_id AS "eventId", kind, agent_id AS "agentId",
          chat_id AS "chatId", widget_id AS "widgetId", widget_type AS "widgetType",
          state_json AS state, fallback_body AS "fallbackBody", deadline_at AS "deadlineAt"
        FROM avalon_lead_deliveries d WHERE org_id = ${orgId} AND status = 'pending'
          AND ${liveForStop("d")}
          -- Skips what has nothing to settle yet, so runs waiting late never crowd out the rest.
          AND NOT EXISTS (SELECT 1 FROM avalon_events e WHERE e.org_id = d.org_id
            AND e.event_id = d.event_id AND (e.state = 'claimed' OR (e.state = 'queued'
              AND COALESCE(e.budget_deferred, 0) <> 1 AND (d.deadline_at > ${now}
                OR EXISTS (SELECT 1 FROM avalon_messages m WHERE m.org_id = d.org_id
                  AND m.message_id = ${LATE_NOTICE_PREFIX} || d.event_id)))))
        ${
          cardTapIds === undefined
            ? sql`ORDER BY deadline_at, rowid LIMIT 100`
            : sql`AND kind = 'card_tap' AND event_id IN ${sql.in(cardTapIds)}
            ORDER BY created_at, event_id`
        }`;
      for (const row of rows)
        yield* settleOne(orgId, row, now).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Avalon lead delivery failed", {
              orgId,
              eventId: row.eventId,
              cause,
            }),
          ),
        );
    },
    (effect, orgId, _cardTapIds?: ReadonlyArray<AvalonEventId>) =>
      effect.pipe(
        Effect.mapError(
          (cause) =>
            new AvalonLeadDeliveryError({
              orgId,
              cause: SqlError.isSqlError(cause)
                ? toPersistenceSqlError("AvalonLeadDelivery")(cause)
                : cause,
            }),
        ),
      ),
  );

  const wrap = (orgId: AvalonOrgId) =>
    Effect.mapError(
      (cause: unknown) =>
        new AvalonLeadDeliveryError({
          orgId,
          cause: SqlError.isSqlError(cause)
            ? toPersistenceSqlError("AvalonLeadDelivery")(cause)
            : cause,
        }),
    );

  return AvalonLeadDelivery.of({
    handOff: Effect.fn("AvalonLeadDelivery.handOff")((event, delivery) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const queued = yield* queue.enqueue(event);
        if (queued.duplicate) return false;
        yield* record(delivery, now);
        return true;
      }).pipe(wrap(delivery.orgId)),
    ),
    track: Effect.fn("AvalonLeadDelivery.track")((delivery) =>
      Effect.gen(function* () {
        yield* record(delivery, yield* Clock.currentTimeMillis);
      }).pipe(wrap(delivery.orgId)),
    ),
    fallback: Effect.fn("AvalonLeadDelivery.fallback")((delivery) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const fallback = fallbackIn(delivery, now);
        if (delivery.kind === "card_tap")
          yield* sql.withTransaction(
            fallback.pipe(Effect.andThen(record(delivery, now, "fallback"))),
          );
        else yield* fallback;
      }).pipe(wrap(delivery.orgId)),
    ),
    settle,
    settleCardTaps: Effect.fn("AvalonLeadDelivery.settleCardTaps")((orgId, eventIds) =>
      eventIds.length === 0 ? Effect.void : settle(orgId, eventIds),
    ),
  });
});

export const serviceLayer = Layer.effect(AvalonLeadDelivery, make);
export const sweepLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const ticks = yield* Scheduler.Scheduler;
    const delivery = yield* AvalonLeadDelivery;
    yield* ticks.register(
      "avalon-lead-deliveries",
      Effect.gen(function* () {
        const orgs = yield* sql<{ orgId: string }>`SELECT DISTINCT org_id AS "orgId"
          FROM avalon_lead_deliveries WHERE status = 'pending' ORDER BY org_id`;
        for (const { orgId } of orgs)
          yield* delivery
            .settle(AvalonOrgId.make(orgId))
            .pipe(
              Effect.catch((cause) =>
                Effect.logWarning("Avalon lead deliveries failed", { orgId, cause }),
              ),
            );
      }).pipe(
        Effect.catch((cause) => Effect.logWarning("Avalon lead delivery scan failed", { cause })),
      ),
    );
  }),
);
export const layer = sweepLayer.pipe(Layer.provideMerge(serviceLayer));
