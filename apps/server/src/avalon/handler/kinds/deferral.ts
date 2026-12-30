import { AvalonMessageId, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import {
  AvalonDeferralCard,
  type AvalonMemoryItemId,
  type MemoryItemHead,
} from "@t3tools/contracts/avalonLead";
import type { AvalonTriggerFired } from "@t3tools/contracts/avalonTriggers";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import * as Chat from "../../chat/AvalonChatServiceKey.ts";
import { iso } from "../../dayText.ts";
import * as MemoryCache from "../../memory/MemoryCache.ts";
import {
  DeferralSnapshot,
  ownerDateTime,
  askCopy,
  decisionActions,
  deferralFingerprint,
  deferralLead,
  RESTARTER_LEFT,
  stopIfRestarterLeft,
  deferralOpen,
  memoryCloseReason,
  startsAtLevel,
  makeDeferralCards,
  makeDeferralStarter,
} from "../../triggers/deferrals.ts";
import { textLocale, type TextClock } from "../../work/companyProfile.ts";
import { LOST_SETUP, personalSetter, privateDirectChat } from "../../scheduled/personal.ts";
import { personQuiet } from "../../triggers/quietHold.ts";
import { makeDeferralReads } from "./reminder.ts";

// The lead runtime supplies the sweep without pulling its watchdog dependencies into the handler.
export class AvalonDeferralSweep extends Context.Service<
  AvalonDeferralSweep,
  {
    readonly sweep: (orgId: AvalonOrgId, onlyRequested?: boolean) => Effect.Effect<void>;
    readonly request: (orgId: AvalonOrgId) => Effect.Effect<void>;
    readonly prepareChase: (
      orgId: AvalonOrgId,
      item: MemoryItemHead,
      dueAt: number,
      clock: TextClock,
    ) => Effect.Effect<string | null, SqlError.SqlError>;
  }
>()("t3/avalon/handler/kinds/deferral/AvalonDeferralSweep") {}

function dueForFire(
  run: Effect.Success<ReturnType<Effect.Success<typeof makeDeferralReads>["readRun"]>>,
  phase: "heads_up" | "due",
  fireAt: number,
): number | undefined {
  if (run === undefined || run.dueAt === null) return undefined;
  // Pre-deployment heads_up fires are no-ops; any run left in heads_up still starts at dueAt.
  if (phase === "heads_up") return undefined;
  return fireAt === run.dueAt && (run.state === "armed" || run.state === "heads_up")
    ? run.dueAt
    : undefined;
}

const decodeOnDue = Schema.decodeUnknownEffect(AvalonDeferralCard.fields.onDue);
const decodeSnapshot = Schema.decodeUnknownEffect(Schema.fromJsonString(DeferralSnapshot));
const encodeSnapshot = Schema.encodeEffect(Schema.fromJsonString(DeferralSnapshot));
const skipped = { outcome: "skipped", countsAsFailure: true } as const;
// Decision history settles at the durable hand-off, not the eventual agent or ping delivery.
const handedOff = { outcome: "queued", settledOnHandoff: true } as const;

export const makeDeferral = Effect.fn("AvalonHandler.makeDeferral")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const cache = yield* MemoryCache.MemoryCache;
  const chat = yield* Chat.AvalonChatService;
  const sweeps = yield* AvalonDeferralSweep;
  const cards = yield* makeDeferralCards;
  const start = yield* makeDeferralStarter;
  const { readRun, readCommitted, cardChat, recordSetAside, skipSetAside, failureRecipient } =
    yield* makeDeferralReads;

  const clockFor = Effect.fn("AvalonHandler.deferralClock")(function* (orgId: AvalonOrgId) {
    return {
      zone: yield* cache.ownerTimeZone(orgId),
      locale: yield* textLocale(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
    };
  });

  /** Whether the item asks a person here other than whoever asked for it. */
  const asksAnother = Effect.fn("AvalonHandler.asksAnother")(function* (
    orgId: AvalonOrgId,
    item: MemoryItemHead,
  ) {
    if (item.owner === undefined || item.owner === item.said_by) return false;
    const [person] = yield* sql`SELECT 1 FROM avalon_people WHERE org_id = ${orgId}
      AND handle = ${item.owner} AND removed_at IS NULL ORDER BY person_id LIMIT 1`;
    return person !== undefined;
  });

  const prepareAct = Effect.fn("AvalonHandler.prepareDeferralAct")(function* (
    fire: AvalonTriggerFired,
    itemId: AvalonMemoryItemId,
    dueAt: number,
    run: NonNullable<Effect.Success<ReturnType<typeof readRun>>>,
    committed: Effect.Success<ReturnType<typeof readCommitted>>,
    now: number,
  ) {
    const { orgId } = fire;
    const snapshot = yield* decodeSnapshot(run.snapshot);
    const item = committed?.head;
    const skippedRecord = yield* recordSetAside(orgId, item, now).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      NodeSqliteClient.readOnly,
    );
    const onDue = yield* decodeOnDue(run.onDue);
    const clock = yield* clockFor(orgId);
    // No memory I/O inside the handler's write transaction.
    return Effect.gen(function* () {
      const current = yield* readRun(orgId, itemId);
      // Moved or handled since the reads above: classify again on the next tick.
      if (
        current?.onDue !== run.onDue ||
        current.state !== run.state ||
        current.dueAt !== run.dueAt ||
        current.snapshot !== run.snapshot
      )
        return;
      const title = item?.title ?? itemId;
      if (skippedRecord !== undefined) {
        yield* skipSetAside(orgId, itemId, run, snapshot, skippedRecord, now);
        return {
          outcome: "skipped",
          code: "record_set_aside",
          chatId: item?.chat,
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
      const lead = yield* deferralLead(sql, orgId, item, snapshot.restartedBy);
      // A tap's start needs the item's chat and source event, which the run keeps from here on.
      const startable = item !== undefined && lead !== undefined;
      // What the card is drawn from: the links just checked and the committed work, which a
      // tap must still find (`deferralFingerprint`).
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
      const card = (phase: "asked" | "started", text: string) => ({
        itemId,
        title,
        dueAt: iso(dueAt),
        onDue,
        text,
        phase,
        actions: phase === "started" ? [] : decisionActions(startable),
        ...(lead === undefined ? {} : { agent: lead.name }),
      });
      const setState = Effect.fn("AvalonHandler.setState")(function* (state: string) {
        const json = yield* encodeSnapshot(kept);
        yield* sql`UPDATE avalon_deferral_runs SET state = ${state}, snapshot_json = ${json},
          updated_at = ${now}
        WHERE org_id = ${orgId} AND item_id = ${itemId} AND due_at = ${dueAt}
          AND state = ${run.state}`;
      });
      const post = Effect.fn("AvalonHandler.post")(function* (state: AvalonDeferralCard) {
        const chatId = yield* cardChat(orgId, item);
        return yield* cards.write({ orgId, itemId, state, chatId, now, saidBy: item?.said_by });
      });
      const ask = Effect.fn("AvalonHandler.ask")(function* (why: ReadonlyArray<string>) {
        // Started again past its due: how late is counted from the due it was meant for.
        const copy = askCopy({ dueAt: snapshot.wasDue ?? dueAt, now, clock, startable, why });
        const posted = yield* post({ ...card("asked", copy.text), ...copy });
        yield* setState("asked");
        return posted ? ({ outcome: "posted" } as const) : skipped;
      });

      const ownSelfWake =
        (onDue === "start" || onDue === "ask") &&
        item !== undefined &&
        item.trust === "member" &&
        item.for_chat !== true &&
        item.chat !== undefined;
      if (ownSelfWake) {
        const personal = yield* personalSetter(sql, orgId, itemId, "deferral", item.source_event);
        if (personal === undefined)
          return { outcome: "skipped", reason: LOST_SETUP, countsAsFailure: false } as const;
        if (
          lead === undefined ||
          !(yield* privateDirectChat(sql, orgId, item.chat, personal, lead.agentId))
        )
          return {
            outcome: "skipped",
            reason: "The check-back can't reach its original chat.",
            countsAsFailure: true,
          } as const;
        const started = yield* start({
          orgId,
          itemId,
          dueAt,
          card: card("started", ""),
          provenance: { _tag: "system" },
          at: Date.parse(fire.firedAt),
          now,
          from: run.state,
          item,
          chatId: item.chat,
          silent: true,
        });
        return started ? handedOff : skipped;
      }

      if (onDue === "start") {
        if (item === undefined || !deferralOpen(item)) {
          yield* cards.close({ orgId, itemId, now, closed: memoryCloseReason(item) });
          return skipped;
        }
        if (lead === undefined) return yield* ask(["there is no active agent"]);
        if (!startsAtLevel(lead.level)) return yield* ask(["starting work isn't open to me here"]);
        const started = yield* start({
          orgId,
          itemId,
          dueAt,
          card: card("started", ""),
          provenance: { _tag: "system" },
          at: Date.parse(fire.firedAt),
          now,
          from: run.state,
          item,
        });
        return started ? handedOff : skipped;
      } else if (onDue === "ask") {
        // A promise to ask someone else: its lead asks them itself. Asking the asker is a card.
        const started =
          item !== undefined &&
          (yield* asksAnother(orgId, item)) &&
          (yield* start({
            orgId,
            itemId,
            dueAt,
            card: card("started", ""),
            provenance: { _tag: "system" },
            at: Date.parse(fire.firedAt),
            now,
            from: run.state,
            item,
          }));
        if (started) return handedOff;
        return yield* ask([]);
      } else if (onDue === "chase") {
        // Inside the transaction, so a chased run always has its ping row.
        const failure =
          item === undefined
            ? "the item is gone"
            : yield* sweeps.prepareChase(orgId, item, dueAt, clock);
        if (failure !== null) return yield* ask([failure]);
        yield* setState("chased");
        return {
          ...handedOff,
          afterCommit: sweeps.request(orgId),
        };
      }
      return skipped;
    });
  });

  const prepare = Effect.fn("AvalonHandler.prepareDeferral")(function* (
    fire: AvalonTriggerFired,
    now: number,
  ) {
    const { orgId, payload } = fire;
    if (payload.kind !== "time" || payload.subject.type !== "deferral") return;
    const { itemId, phase } = payload.subject;
    const run = yield* readRun(orgId, itemId).pipe(NodeSqliteClient.readOnly);
    if (run?.onDue === "remind") return;
    const dueAt = dueForFire(run, phase, Date.parse(fire.dueAt));
    if (run === undefined || dueAt === undefined)
      return { act: Effect.succeed(skipped), obsolete: true } as const;
    const committed = yield* readCommitted(orgId, itemId);
    const prepared = yield* Effect.result(prepareAct(fire, itemId, dueAt, run, committed, now));
    return {
      act: prepared._tag === "Success" ? prepared.success : Effect.fail(prepared.failure),
      chatId: committed?.head.chat,
      title: committed?.head.title ?? itemId,
    };
  });

  const giveUp = Effect.fn("AvalonHandler.giveUpDeferral")(
    function* (fire: AvalonTriggerFired, now: number, _permanent: boolean, title?: string) {
      const { orgId, payload } = fire;
      if (payload.kind !== "time" || payload.subject.type !== "deferral") return;
      const { itemId } = payload.subject;
      const run = yield* readRun(orgId, itemId);
      if (run === undefined || !["start", "ask", "chase"].includes(run.onDue)) return;
      const snapshot = yield* decodeSnapshot(run.snapshot).pipe(
        Effect.catch(() => Effect.undefined),
      );
      const recipient = snapshot && (yield* failureRecipient(orgId, itemId, snapshot));
      if (recipient === null) return;
      const chatId = recipient?.chatId ?? (yield* cardChat(orgId, undefined));
      if (chatId === null) return;
      const dueAt = run.dueAt ?? Date.parse(fire.dueAt);
      const clock = yield* clockFor(orgId);
      if (recipient !== undefined)
        clock.zone = (yield* personQuiet(orgId, recipient.personId, now).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        )).zone;
      const name = snapshot === undefined ? itemId : (title ?? itemId);
      yield* chat.notice({
        orgId,
        chatId,
        messageId: AvalonMessageId.make(`deferral-failed:${orgId}:${fire.fireId}`),
        audience: recipient === undefined ? "owner" : "chat",
        body: `I couldn't handle the deferral ${name} due ${ownerDateTime(dueAt, clock)}.`,
      });
    },
    (effect, fire) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Avalon deferral failure notice failed", {
            orgId: fire.orgId,
            fireId: fire.fireId,
            cause,
          }),
        ),
      ),
  );

  return {
    prepare,
    giveUp,
    failureMessage: "Avalon deferral fire processing failed",
    matches: (payload: AvalonTriggerFired["payload"]) =>
      payload.kind === "time" && payload.subject.type === "deferral",
  };
});
