import { notice } from "../../scheduled/notice.ts";
import {
  LOST_SETUP,
  ownerRoutineSetter,
  personalSetter,
  privateDirectChat,
} from "../../scheduled/personal.ts";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonDeferralCard,
  AvalonEvent,
  AvalonEventId,
  AvalonMemoryItemId,
  AvalonMessageId,
  AvalonOrgId,
  type AvalonCardAsker,
  type AvalonReminderCard,
  type AvalonTriggerFired,
  AvalonWidgetId,
  type MemoryItemHead,
  avalonReminderWidgetId,
  STORED_ID,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as Chat from "../../chat/AvalonChatService.ts";
import * as Repository from "../../chat/AvalonChatRepository.ts";
import { episodeNotice } from "../../hostBackup.ts";
import { textLocale, type TextClock } from "../../work/companyProfile.ts";
import * as AvalonBudget from "../../lead/AvalonBudget.ts";
import type * as AvalonLevels from "../../lead/AvalonLevels.ts";
import * as LeadDelivery from "../../lead/LeadDelivery.ts";
import { AvalonEventQueue } from "../../lead/AvalonEventQueue.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../../lead/orgLeads.ts";
import * as Memory from "../../memory/Memory.ts";
import * as MemoryCache from "../../memory/MemoryCache.ts";
import { holdCoversRecord, liveHolds, recordHoldScopes } from "../../pulse/holds.ts";
import { personHandledRecords } from "../../pulse/factState.ts";
import { pauseTriggers } from "../../triggers/AvalonTriggerStore.ts";
import {
  askerOf,
  askersChat,
  cardChatFor,
  directChatWith,
  sharedChatOf,
  wordsReadable,
} from "../../triggers/deferralOrigin.ts";
import {
  DeferralSnapshot,
  deferralRecordReferences,
  deferralTriggerId,
  deferralWidgetId,
  lateNote,
  ownerDateTime,
  deferralFingerprint,
  deferralLead,
  RESTARTER_LEFT,
  stopIfRestarterLeft,
  promiserLead,
  makeDeferralCards,
  hex,
} from "../../triggers/deferrals.ts";
import { iso } from "../../dayText.ts";
import { reminderPerson, scheduleRows, scheduledId } from "../../scheduled/rows.ts";

import { admit } from "../admit.ts";

interface Run {
  readonly state: string;
  readonly dueAt: number | null;
  readonly onDue: string;
  readonly snapshot: string;
}

const decodeCard = Schema.decodeUnknownEffect(AvalonDeferralCard);
const encodeReferences = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
const decodeEvent = Schema.decodeUnknownEffect(AvalonEvent);
const decodeSnapshot = Schema.decodeUnknownEffect(Schema.fromJsonString(DeferralSnapshot));
const encodeSnapshot = Schema.encodeEffect(Schema.fromJsonString(DeferralSnapshot));

export const makeDeferralReads = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const memory = yield* Memory.Memory;
  const repo = yield* Repository.AvalonChatRepository;
  const cards = yield* makeDeferralCards;
  const readRun = (orgId: AvalonOrgId, itemId: AvalonMemoryItemId) =>
    sql<Run>`SELECT state, due_at AS "dueAt", on_due AS "onDue", snapshot_json AS snapshot
      FROM avalon_deferral_runs WHERE org_id = ${orgId} AND item_id = ${itemId} ORDER BY item_id`.pipe(
      Effect.map((rows) => rows[0]),
    );
  /** The committed item with its body, which a decision card's fingerprint covers. */
  const readCommitted = (orgId: AvalonOrgId, itemId: AvalonMemoryItemId) =>
    memory.readItemQuietly(orgId, itemId, "triggers").pipe(
      Effect.map((item): { head: MemoryItemHead; body: string } | undefined => item),
      Effect.catchTags({
        MemoryNotFound: () => Effect.undefined,
        MemoryDuplicateId: () => Effect.undefined,
      }),
    );
  // The item's chat when it belongs to the org and was never shared, else an owner chat: the
  // owner chat of the lead it fires with once that chat was shared, else the first lead's.
  const cardChat = Effect.fn("AvalonHandler.cardChat")(function* (
    orgId: AvalonOrgId,
    item: MemoryItemHead | undefined,
  ) {
    if (item?.chat !== undefined) {
      const lead = yield* promiserLead(sql, orgId, item);
      const chatId = yield* cardChatFor(sql, orgId, item.chat, lead?.ownerChatId ?? null);
      if (chatId !== null) return chatId;
    }
    const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
    return lead === undefined ? null : lead.ownerChatId;
  });

  const recordSetAside = Effect.fn("AvalonHandler.recordSetAside")(function* (
    orgId: AvalonOrgId,
    item: MemoryItemHead | undefined,
    now: number,
  ) {
    if (item === undefined || item.trust === "owner" || item.trust === "member") return undefined;
    const references = deferralRecordReferences(item.title, item.links);
    if (references.size === 0) return undefined;
    const rows = yield* sql<{ recordId: string; key: string; number: string | null }>`
      WITH wanted AS (SELECT value FROM json_each(${yield* encodeReferences([...references])}))
      SELECT record_id AS "recordId", key, json_extract(fields_json, '$.number') AS number
      FROM avalon_records WHERE org_id = ${orgId}
        AND (key IN (SELECT upper(value) FROM wanted)
          OR json_extract(fields_json, '$.number') IN (SELECT value FROM wanted))
      UNION ALL SELECT id, id, NULL FROM avalon_engine_ids WHERE org_id = ${orgId}
        AND id IN (SELECT value FROM wanted)
      ORDER BY 2`;
    const keys = new Map(rows.map((row) => [row.key, row]));
    const numbers = new Map<string, (typeof rows)[number] | null>();
    for (const row of rows)
      if (row.number !== null) numbers.set(row.number, numbers.has(row.number) ? null : row);
    const records = new Map<string, string>();
    for (const reference of references) {
      const record =
        keys.get(reference) ?? keys.get(reference.toUpperCase()) ?? numbers.get(reference);
      if (record != null) records.set(record.recordId, record.key);
    }
    const firstKey = [...records.values()].sort()[0];
    if (firstKey === undefined) return undefined;
    const pending = new Set(records.keys());
    const holds = (yield* liveHolds(orgId, now)).filter(
      (hold) => hold.forPersonId === null && (hold.byKind === "person" || hold.onWordOf !== null),
    );
    if (holds.length > 0) {
      const scopes = yield* recordHoldScopes(orgId, [...records.values()]);
      for (const row of scopes)
        if (holds.some((hold) => holdCoversRecord(hold, row))) pending.delete(row.recordId);
      if (pending.size === 0) return firstKey;
    }

    const handled = yield* personHandledRecords(orgId, pending, now);
    return handled.size === pending.size ? firstKey : undefined;
  });

  const skipSetAside = Effect.fn("AvalonHandler.skipSetAside")(function* (
    orgId: AvalonOrgId,
    itemId: AvalonMemoryItemId,
    run: Run,
    snapshot: DeferralSnapshot,
    skippedRecord: string,
    now: number,
  ) {
    const json = yield* encodeSnapshot({
      ...snapshot,
      skipped: { record: skippedRecord, at: now },
    });
    yield* sql`UPDATE avalon_deferral_runs SET state = 'undone', snapshot_json = ${json},
              updated_at = ${now}
            WHERE org_id = ${orgId} AND item_id = ${itemId} AND due_at = ${run.dueAt}
              AND state = ${run.state}`;
    yield* pauseTriggers(
      orgId,
      [deferralTriggerId(itemId, "heads_up"), deferralTriggerId(itemId, "due")],
      now,
    ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    const widgetId = AvalonWidgetId.make(deferralWidgetId(orgId, itemId));
    const existing = yield* repo.getWidget({ orgId, widgetId });
    if (Option.isSome(existing) && existing.value.closedAt === null) {
      const widget = existing.value;
      const card = yield* decodeCard(widget.state);
      const at = iso(now);
      const closed = yield* repo.updateWidget({
        ...widget,
        audience: "chat",
        expectedRevision: widget.revision,
        state: { ...card, actions: [] },
        closedAt: at,
        updatedAt: at,
      });
      yield* cards.publish({ type: "widget.updated", orgId, widget: closed });
    }
    yield* Effect.logInfo("Avalon follow-up skipped: its record is set aside", {
      orgId,
      itemId,
      record: skippedRecord,
    });
  });
  return { readRun, readCommitted, cardChat, recordSetAside, skipSetAside };
});

export const makeReminder = Effect.fn("AvalonHandler.makeReminder")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const cache = yield* MemoryCache.MemoryCache;
  const chat = yield* Chat.AvalonChatService;
  const cards = yield* makeDeferralCards;
  const repo = yield* Repository.AvalonChatRepository;
  const deliveries = yield* LeadDelivery.AvalonLeadDelivery;
  const budget = yield* AvalonBudget.AvalonBudget;
  const queue = yield* AvalonEventQueue;
  const { readRun, readCommitted, cardChat, recordSetAside, skipSetAside } =
    yield* makeDeferralReads;

  /**
   * Hands a due reminder to its lead, who writes it in its own voice; the server attaches the
   * card. Without a lead, budget or a running Avalon, Avalon posts its own line with the card at once.
   */
  const remind = Effect.fn("AvalonHandler.remind")(function* (input: {
    readonly orgId: AvalonOrgId;
    readonly itemId: AvalonMemoryItemId;
    readonly title: string;
    readonly fire: AvalonTriggerFired;
    readonly fireAt: number;
    readonly runDueAt: number;
    /** When it was due: earlier than `fireAt` once started again past its due (`wasDue`). */
    readonly dueWas: number;
    readonly now: number;
    readonly clock: TextClock;
    readonly fixed: boolean;
    /** Set when a wake-up can run now. */
    readonly lead:
      | {
          readonly agentId: AvalonAgentId;
          readonly ownerChatId: AvalonChatId;
          readonly origin: AvalonLevels.AvalonOrigin | undefined;
        }
      | undefined;
    readonly leadName: string | undefined;
    readonly fallbackChat: AvalonChatId | null;
    /** Set when someone set it in their own chat with the lead: Avalon reminds them there. */
    readonly askersChat: { readonly chatId: AvalonChatId; readonly theirs: boolean } | undefined;
    /**
     * A shared chat's own (`sharedChatOf`): its lead writes it there. Once it can't (`moved`),
     * Avalon's line goes to whoever asked, saying where it was meant for.
     */
    readonly inChat:
      | {
          readonly chatId: AvalonChatId;
          readonly askedBy: AvalonCardAsker | undefined;
          readonly moved: { readonly to: AvalonChatId; readonly why: string } | undefined;
          /** The chat's bare line, when someone there now couldn't read where it was set. */
          readonly bare: string | undefined;
          /** One bare line for the owner, when neither the chat nor the asker can be reached. */
          readonly owner: { readonly to: AvalonChatId; readonly body: string } | undefined;
        }
      | undefined;
  }) {
    const { orgId, itemId, title, fire, fireAt, now } = input;
    const card = {
      itemId,
      title,
      dueAt: iso(fireAt),
      ...(input.runDueAt === fireAt ? {} : { runDueAt: iso(input.runDueAt) }),
      status: "due",
    } as const satisfies AvalonReminderCard;
    const widgetId = AvalonWidgetId.make(avalonReminderWidgetId(orgId, itemId, fireAt));
    const reminder = `Reminder: ${title}.${lateNote(input.dueWas, now, input.clock)}`;
    const fallbackBody = input.fixed
      ? reminder
      : `${reminder} (${input.leadName ?? "Your agent"} couldn't write this one, so Avalon Flow sent it.)`;
    if (input.inChat !== undefined) {
      const { chatId, askedBy, moved, bare, owner } = input.inChat;
      const state = { ...card, ...(askedBy === undefined ? {} : { askedBy }) };
      if (bare !== undefined)
        yield* chat.notice({
          orgId,
          chatId,
          messageId: AvalonMessageId.make(`reminder-bare-${fire.fireId}`),
          audience: "chat",
          body: bare,
        });
      if (owner !== undefined)
        yield* chat.notice({
          orgId,
          chatId: owner.to,
          messageId: AvalonMessageId.make(`reminder-unreached-${fire.fireId}`),
          audience: "owner",
          body: owner.body,
        });
      if (bare !== undefined || owner !== undefined || moved !== undefined) {
        if (moved === undefined) return;
        yield* deliveries.fallback({
          orgId,
          eventId: AvalonEventId.make(`reminder-moved-${fire.fireId}`),
          kind: "reminder",
          agentId: AvalonAgentId.make(STORED_ID.self),
          chatId: moved.to,
          widget: { widgetId, type: "reminder", state: card },
          fallbackBody: `${reminder} ${moved.why}`,
          deadlineAt: now,
          forChat: true,
        });
        return;
      }
      if (input.lead !== undefined) {
        const dedupeKey = fire.fireId;
        const eventId = AvalonEventId.make(
          `reminder_${hex(`${orgId.length}:${orgId}${dedupeKey}`)}`,
        );
        const event = yield* decodeEvent({
          _tag: "deferral.due",
          eventId,
          orgId,
          agentId: input.lead.agentId,
          receivedAt: fire.firedAt,
          provenance: { _tag: "system" },
          dedupeKey,
          subject: { type: "reminder", itemId },
          lateByMs: Math.max(0, now - input.dueWas),
          origin: input.lead.origin ?? { agentId: input.lead.agentId, chatId },
          chatId,
        });
        yield* deliveries.handOff(event, {
          orgId,
          eventId,
          kind: "reminder",
          agentId: input.lead.agentId,
          chatId,
          widget: { widgetId, type: "reminder", state },
          fallbackBody,
          deadlineAt: now + LeadDelivery.DELIVERY_DEADLINE_MS.reminder,
        });
        return;
      }
      yield* deliveries.fallback({
        orgId,
        eventId: AvalonEventId.make(`reminder-fallback-${fire.fireId}`),
        kind: "reminder",
        agentId: AvalonAgentId.make(STORED_ID.self),
        chatId,
        widget: {
          widgetId,
          type: "reminder",
          state: input.fixed ? state : { ...state, fallback: true },
        },
        fallbackBody,
        deadlineAt: now,
        forChat: true,
      });
      return;
    }
    // The lead's wake-up answers in its owner's chat, so a teammate's own reminder is Avalon's line.
    if (input.askersChat !== undefined) {
      const theirs = input.askersChat.theirs;
      yield* deliveries.fallback({
        orgId,
        eventId: AvalonEventId.make(`reminder-own-${fire.fireId}`),
        kind: "reminder",
        agentId: AvalonAgentId.make(STORED_ID.self),
        chatId: input.askersChat.chatId,
        widget: { widgetId, type: "reminder", state: { ...card, theirs } },
        fallbackBody: reminder,
        deadlineAt: now,
        forChat: true,
      });
      return;
    }
    if (input.lead !== undefined) {
      const dedupeKey = fire.fireId;
      const eventId = AvalonEventId.make(`reminder_${hex(`${orgId.length}:${orgId}${dedupeKey}`)}`);
      const event = yield* decodeEvent({
        _tag: "deferral.due",
        eventId,
        orgId,
        agentId: input.lead.agentId,
        receivedAt: fire.firedAt,
        provenance: { _tag: "system" },
        dedupeKey,
        subject: { type: "reminder", itemId },
        lateByMs: Math.max(0, now - input.dueWas),
        ...(input.lead.origin === undefined ? {} : { origin: input.lead.origin }),
      });
      yield* deliveries.handOff(event, {
        orgId,
        eventId,
        kind: "reminder",
        agentId: input.lead.agentId,
        chatId: input.lead.ownerChatId,
        widget: { widgetId, type: "reminder", state: card },
        fallbackBody,
        deadlineAt: now + LeadDelivery.DELIVERY_DEADLINE_MS.reminder,
      });
      return;
    }
    if (input.fallbackChat === null) return false;
    yield* deliveries.fallback({
      orgId,
      eventId: AvalonEventId.make(`reminder-fallback-${fire.fireId}`),
      kind: "reminder",
      agentId: AvalonAgentId.make(STORED_ID.self),
      chatId: input.fallbackChat,
      widget: {
        widgetId,
        type: "reminder",
        state: input.fixed ? card : { ...card, fallback: true },
      },
      fallbackBody,
      deadlineAt: now,
    });
  });
  /**
   * Where a shared chat's own reminder goes and who asked. Its words go to the chat only while
   * everyone reading it now could read where it was set (`wordsReadable`); else the chat gets a
   * bare line and the asker the reminder, in their own chat with a live agent. Gone, archived or
   * left by its agent: the asker alone; with no chat of theirs, the owner one bare line.
   */
  const inChatReminder = Effect.fn("AvalonHandler.inChatReminder")(function* (
    orgId: AvalonOrgId,
    item: MemoryItemHead | undefined,
    chat: NonNullable<Effect.Success<ReturnType<typeof sharedChatOf>>>,
    clock: TextClock,
  ) {
    const askedBy = item === undefined ? undefined : yield* askerOf(sql, orgId, item.said_by);
    const readable =
      item?.source_event !== undefined && (yield* wordsReadable(sql, orgId, item.source_event));
    const base = {
      chatId: chat.chatId,
      askedBy,
      moved: undefined,
      bare: undefined,
      owner: undefined,
    };
    if (chat.open && readable) return base;
    const agent =
      chat.lead === undefined
        ? (yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN }))?.agentId
        : chat.agentId;
    const theirs =
      askedBy === undefined || askedBy.left === true || agent === undefined
        ? undefined
        : yield* directChatWith(sql, orgId, askedBy.personId, agent);
    const name = askedBy?.left === true ? "Someone who has left" : (askedBy?.name ?? "Someone");
    const set =
      item === undefined ? "" : ` on ${ownerDateTime(Date.parse(item.recorded_at), clock)}`;
    if (chat.open)
      return {
        ...base,
        bare: `A reminder ${name} set${set} is due.`,
        moved:
          theirs === undefined
            ? undefined
            : {
                to: theirs,
                why: `${chat.name} got only that it is due: someone there now couldn't read where you set it.`,
              },
      };
    if (theirs !== undefined)
      return {
        ...base,
        moved: {
          to: theirs,
          why: `It was for ${chat.name}, which ${chat.lead?.name ?? "its agent"} can no longer post in.`,
        },
      };
    const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
    if (lead === undefined) return base;
    const [inRoom] = yield* sql`SELECT 1 FROM avalon_chat_members WHERE org_id = ${orgId}
      AND chat_id = ${chat.chatId} AND principal_kind = 'person'
      AND person_id = ${lead.ownerPersonId} AND left_at IS NULL LIMIT 1`;
    return {
      ...base,
      owner: {
        to: lead.ownerChatId,
        body: `A reminder ${name} set${set}${inRoom === undefined ? "" : ` for ${chat.name}`} is due, but it couldn't reach them or that chat.`,
      },
    };
  });

  const prepareAct = Effect.fn("AvalonHandler.prepareReminderAct")(function* (
    fire: AvalonTriggerFired,
    itemId: AvalonMemoryItemId,
    phase: string,
    run: Run,
    committed: { head: MemoryItemHead; body: string } | undefined,
    now: number,
  ) {
    const { orgId } = fire;
    const snapshot = yield* decodeSnapshot(run.snapshot);
    const fireAt = Date.parse(fire.dueAt);
    const dueAt = run.dueAt;
    const currentRun = Effect.gen(function* () {
      const current = yield* readRun(orgId, itemId);
      return (
        current?.onDue === run.onDue &&
        current.state === run.state &&
        current.dueAt === dueAt &&
        current.snapshot === run.snapshot
      );
    });
    if (
      phase !== "due" ||
      dueAt === null ||
      !(
        (fireAt === dueAt && run.state === "armed") ||
        (fireAt !== dueAt && run.state === "snoozed" && fireAt === snapshot.snoozedUntil)
      )
    )
      return Effect.gen(function* () {
        if (yield* currentRun)
          return {
            outcome: "skipped",
            reason: "the reminder is no longer due.",
            countsAsFailure: true,
          } as const;
      });

    const item = committed?.head;
    const skippedRecord = yield* recordSetAside(orgId, item, now).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      NodeSqliteClient.readOnly,
    );
    const clock = {
      zone: yield* cache.ownerTimeZone(orgId),
      locale: yield* textLocale(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
    };
    const forPerson = item !== undefined && (yield* reminderPerson(sql, item)) !== undefined;
    const selfLead =
      !forPerson && item !== undefined && skippedRecord === undefined
        ? yield* deferralLead(sql, orgId, item, snapshot.restartedBy)
        : undefined;
    const chatOwn =
      forPerson && skippedRecord === undefined ? yield* sharedChatOf(sql, orgId, item) : undefined;
    const inChat =
      chatOwn === undefined ? undefined : yield* inChatReminder(orgId, item, chatOwn, clock);
    const ownChat =
      forPerson && skippedRecord === undefined && chatOwn === undefined
        ? yield* askersChat(sql, orgId, item)
        : undefined;
    const reminderLead =
      forPerson && skippedRecord === undefined && ownChat === undefined
        ? chatOwn === undefined
          ? yield* deferralLead(sql, orgId, item, snapshot.restartedBy)
          : inChat?.moved === undefined &&
              inChat?.bare === undefined &&
              inChat?.owner === undefined &&
              chatOwn.lead !== undefined
            ? {
                agentId: chatOwn.agentId,
                ...chatOwn.lead,
                origin:
                  snapshot.restartedBy === undefined
                    ? undefined
                    : {
                        agentId: chatOwn.agentId,
                        chatId: chatOwn.chatId,
                        personId: snapshot.restartedBy,
                      },
              }
            : undefined
        : undefined;
    return Effect.gen(function* () {
      if (!(yield* currentRun)) return;
      const title = item?.title ?? itemId;
      if (skippedRecord !== undefined) {
        yield* skipSetAside(orgId, itemId, run, snapshot, skippedRecord, now);
        return {
          outcome: "skipped",
          reason: "its record is set aside",
          countsAsFailure: true,
        } as const;
      }
      if (
        yield* stopIfRestarterLeft(sql, cards, {
          orgId,
          itemId,
          dueAt,
          from: run.state,
          restartedBy: snapshot.restartedBy,
          now,
        })
      )
        return { outcome: "skipped", reason: RESTARTER_LEFT, countsAsFailure: false } as const;
      const [scheduled] = yield* scheduleRows(sql, orgId, { id: scheduledId("once", itemId) });
      const personal = yield* personalSetter(sql, orgId, itemId, "deferral", item?.source_event);
      if (
        scheduled?.setupMissing ||
        (personal === undefined &&
          item?.trust === "member" &&
          item.for_chat !== true &&
          item.source_event !== undefined &&
          (scheduled === undefined || !(yield* ownerRoutineSetter(sql, orgId, scheduled.ownerId))))
      )
        return { outcome: "skipped", reason: LOST_SETUP, countsAsFailure: false } as const;
      if (
        personal !== undefined &&
        (scheduled?.ownerId !== personal ||
          scheduled.agentId === null ||
          scheduled.chatId === null ||
          ownChat?.chatId !== scheduled.chatId ||
          !(yield* privateDirectChat(sql, orgId, scheduled.chatId, personal, scheduled.agentId)))
      )
        return {
          outcome: "skipped",
          reason: "The reminder can't reach its original chat.",
          countsAsFailure: true,
        } as const;

      const stillForPerson = item !== undefined && (yield* reminderPerson(sql, item)) !== undefined;
      if (
        forPerson !== stillForPerson ||
        (scheduled !== undefined && (scheduled.agentRuns === 0) !== forPerson)
      )
        return;
      if (selfLead !== undefined) {
        const queued = yield* decodeEvent({
          _tag: "deferral.due",
          eventId: AvalonEventId.make(`deferral_${hex(`${orgId.length}:${orgId}${fire.fireId}`)}`),
          orgId,
          agentId: selfLead.agentId,
          receivedAt: fire.firedAt,
          provenance: { _tag: "system" },
          dedupeKey: fire.fireId,
          subject: { type: "deferral", itemId, phase: "due" },
          lateByMs: Math.max(0, now - (fireAt === dueAt ? (snapshot.wasDue ?? fireAt) : fireAt)),
          ...(selfLead.origin === undefined ? {} : { origin: selfLead.origin }),
        });
        yield* queue.enqueue(queued);
      }
      const fixed = scheduled?.agentRuns === 0;
      const reason =
        reminderLead === undefined || fixed
          ? undefined
          : yield* admit(orgId, reminderLead, "P1").pipe(
              Effect.provideService(AvalonBudget.AvalonBudget, budget),
              Effect.provideService(SqlClient.SqlClient, sql),
            );
      const lead = reason === undefined && !fixed ? reminderLead : undefined;
      const delivered =
        forPerson &&
        (yield* remind({
          orgId,
          itemId,
          title,
          fire,
          fireAt,
          runDueAt: dueAt,
          dueWas: fireAt === dueAt ? (snapshot.wasDue ?? fireAt) : fireAt,
          now,
          clock,
          fixed,
          lead,
          leadName: reminderLead?.name,
          fallbackChat: reminderLead?.ownerChatId ?? (yield* cardChat(orgId, item)),
          askersChat: ownChat,
          inChat,
        }));
      const kept: DeferralSnapshot =
        committed === undefined
          ? snapshot
          : {
              ...snapshot,
              links: committed.head.links,
              source: {
                ...(committed.head.chat === undefined ? {} : { chat: committed.head.chat }),
                ...(committed.head.source_event === undefined
                  ? {}
                  : { sourceEvent: committed.head.source_event }),
              },
              drawn: { fingerprint: deferralFingerprint(committed) },
            };
      yield* sql`UPDATE avalon_deferral_runs SET state = 'reminded',
        snapshot_json = ${yield* encodeSnapshot(kept)}, updated_at = ${now}
        WHERE org_id = ${orgId} AND item_id = ${itemId}`;
      yield* cards.close({ orgId, itemId, now, closed: undefined, fired: true });
      if (selfLead !== undefined) return { outcome: "queued", settledOnHandoff: "agent" } as const;
      return delivered === false
        ? ({
            outcome: "skipped",
            reason: "there is no chat to remind in.",
            countsAsFailure: true,
          } as const)
        : ({ outcome: lead === undefined ? "posted" : "queued" } as const);
    });
  });
  const prepare = Effect.fn("AvalonHandler.prepareReminder")(function* (
    fire: AvalonTriggerFired,
    now: number,
  ) {
    const { orgId, payload } = fire;
    if (payload.kind !== "time" || payload.subject.type !== "deferral") return;
    const { itemId, phase } = payload.subject;
    const run = yield* readRun(orgId, itemId).pipe(NodeSqliteClient.readOnly);
    if (run?.onDue !== "remind") return;
    const committed = yield* readCommitted(orgId, itemId);
    const prepared = yield* prepareAct(fire, itemId, phase, run, committed, now).pipe(
      Effect.result,
    );
    return {
      act: prepared._tag === "Success" ? prepared.success : Effect.fail(prepared.failure),
      chatId: committed?.head.chat,
      ...(committed !== undefined && (yield* reminderPerson(sql, committed.head)) !== undefined
        ? { title: committed.head.title }
        : {}),
    };
  });
  const giveUp = Effect.fn("AvalonHandler.giveUpReminder")(function* (
    fire: AvalonTriggerFired,
    now: number,
    _permanent: boolean,
    title?: string,
  ) {
    const { orgId, payload } = fire;
    if (
      payload.kind !== "time" ||
      payload.subject.type !== "deferral" ||
      payload.subject.phase !== "due"
    )
      return;
    if (title === undefined) return;
    const run = yield* readRun(orgId, payload.subject.itemId);
    if (run?.onDue !== "remind" || (run.state !== "armed" && run.state !== "snoozed")) return;
    const name =
      (title ?? payload.subject.itemId).replace(/\s+/g, " ").trim() || payload.subject.itemId;
    const snapshot = yield* decodeSnapshot(run.snapshot);
    const itemId = payload.subject.itemId;
    const personal = yield* personalSetter(
      sql,
      orgId,
      itemId,
      "deferral",
      snapshot?.source?.sourceEvent,
    );
    if (personal !== undefined) {
      const [row] = yield* scheduleRows(sql, orgId, { id: scheduledId("once", itemId) });
      if (
        row?.chatId != null &&
        row.agentId !== null &&
        (yield* privateDirectChat(sql, orgId, row.chatId, personal, row.agentId))
      )
        yield* notice(
          orgId,
          AvalonChatId.make(row.chatId),
          fire.fireId,
          `Reminder "${name}" did not run.`,
          now,
          "chat",
        ).pipe(Effect.provideService(Repository.AvalonChatRepository, repo));
      return;
    }
    const [row] = yield* scheduleRows(sql, orgId, { id: scheduledId("once", itemId) });
    if (row?.setupMissing || (row === undefined && snapshot.source?.sourceEvent !== undefined))
      return;
    yield* episodeNotice(
      orgId,
      STORED_ID.reminderFailed,
      { id: hex(fire.fireId), body: `Reminder "${name}" did not run.` },
      { informational: true },
    ).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(Repository.AvalonChatRepository, repo),
      Effect.provideService(Chat.AvalonChatService, chat),
    );
  });
  return {
    prepare,
    giveUp,
    failureMessage: "Avalon reminder fire processing failed",
    matches: (payload: AvalonTriggerFired["payload"]) =>
      payload.kind === "time" && payload.subject.type === "deferral",
  };
});
