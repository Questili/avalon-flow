import {
  AvalonChatError,
  AvalonWidgetId,
  type AvalonPersonId,
  type AvalonWidget,
} from "@t3tools/contracts/avalonChat";
import {
  AVALON_REMINDER_CARD_ACTIONS,
  AvalonReminderCard,
  avalonDeferralWidgetId,
  type AvalonReminderCardAction,
  avalonReminderWidgetId,
} from "@t3tools/contracts/avalonLead";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { DeferralSnapshot, deferralTriggerId } from "../triggers/deferrals.ts";
import { settleStandingReminder } from "../triggers/standingReminder.ts";
import { ownerZone } from "../work/recordRows.ts";
import { iso } from "../dayText.ts";
import { scheduledMoved } from "../scheduled/wait.ts";

const decodeCard = Schema.decodeUnknownEffect(AvalonReminderCard);
// Suspended: `deferrals.ts` reaches this module through the chat service, mid-load.
const SnapshotJson = Schema.fromJsonString(Schema.suspend(() => DeferralSnapshot));
const decodeSnapshot = Schema.decodeUnknownEffect(SnapshotJson);
const encodeSnapshot = Schema.encodeEffect(SnapshotJson);
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

/** Run states a reminder card's Done or Snooze may still settle: due, or not yet marked fired. */
export const REMINDER_LIVE_STATES: ReadonlyArray<string> = [
  "armed",
  "heads_up",
  "grace",
  "reminded",
  "snoozed",
];

const isReminderAction = (actionId: string): actionId is AvalonReminderCardAction =>
  AVALON_REMINDER_CARD_ACTIONS.some((action) => action === actionId);

/** Owner-local 9:00 on the day after `now`. */
function tomorrowAtNine(now: number, timeZone: string): number {
  const tomorrow = DateTime.add(DateTime.makeZonedUnsafe(now, { timeZone }), { days: 1 });
  return DateTime.toEpochMillis(
    DateTime.setParts(tomorrow, { hour: 9, minute: 0, second: 0, millisecond: 0 }),
  );
}

const snoozeEnd = (
  action: Exclude<AvalonReminderCardAction, "done" | "change">,
  now: number,
  timeZone: string,
) =>
  action === "snooze_10m"
    ? now + 10 * 60_000
    : action === "snooze_1h"
      ? now + 60 * 60_000
      : tomorrowAtNine(now, timeZone);

/**
 * What a tap on a reminder card says, before anything changes: the lead reads `text`. Only
 * Change wakes the lead, since it needs a new time; the server finishes Done and Snooze alone.
 */
export const describeReminderTap = Effect.fn("AvalonReminderCard.describe")(function* (
  widget: AvalonWidget,
  actionId: string,
  value: unknown,
) {
  const card = yield* decodeCard(widget.state).pipe(
    Effect.mapError(() => invalid("Invalid widget state.")),
  );
  if (
    !isReminderAction(actionId) ||
    card.itemId !== value ||
    widget.widgetId !== avalonReminderWidgetId(widget.orgId, card.itemId, Date.parse(card.dueAt))
  )
    return yield* invalid("Unknown card action.");
  return {
    card,
    action: actionId,
    text: `Tapped "${LABELS[actionId]}" on the reminder "${card.title}"`,
    wake: actionId === "change",
  };
});

/** Whose clock a reminder snoozes on: the person's own, in their chat with an agent; else the owner's. */
const reminderZone = Effect.fn("AvalonReminderCard.zone")(function* (widget: AvalonWidget) {
  const sql = yield* SqlClient.SqlClient;
  const [own] = yield* sql<{ zone: string }>`SELECT p.time_zone AS zone FROM avalon_chats c
    JOIN avalon_people p ON p.org_id = c.org_id
      AND p.person_id = substr(c.direct_key, 1, instr(c.direct_key, ':') - 1)
    WHERE c.org_id = ${widget.orgId} AND c.chat_id = ${widget.chatId} AND c.kind = 'direct'
      AND p.time_zone IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM avalon_leads l WHERE l.org_id = c.org_id
        AND l.owner_chat_id = c.chat_id)`;
  return own?.zone ?? (yield* ownerZone(widget.orgId));
});

/**
 * Applies a described tap in the tap's transaction. Done and Snooze change the deferral run
 * here and finish there. Returns the card's next state, or null.
 */
export const applyReminderTap = Effect.fn("AvalonReminderCard.apply")(function* (
  widget: AvalonWidget,
  tap: Effect.Success<ReturnType<typeof describeReminderTap>>,
  now: number,
  /** Who tapped: a snooze is theirs, so a later Start again by someone else keeps it. */
  by: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const { card, action } = tap;
  if (action === "change") return null;
  if (card.status === "done") return yield* invalid("This reminder is already done.");
  const orgId = widget.orgId;
  yield* scheduledMoved(orgId);
  const [run] = yield* sql<{ state: string; dueAt: number | null; snapshot: string }>`SELECT
      state, due_at AS "dueAt", snapshot_json AS snapshot FROM avalon_deferral_runs
    WHERE org_id = ${orgId} AND item_id = ${card.itemId} AND on_due = 'remind' ORDER BY item_id`;
  // A pre-upgrade snooze card only carries its firing time. Match it against the last
  // snooze in this run, never against the fact that some later run has fired too.
  const current =
    run !== undefined &&
    REMINDER_LIVE_STATES.includes(run.state) &&
    (run.dueAt === Date.parse(card.runDueAt ?? card.dueAt) ||
      (card.runDueAt === undefined &&
        run.state === "reminded" &&
        (yield* decodeSnapshot(run.snapshot).pipe(Effect.orElseSucceed(() => null)))
          ?.snoozedUntil === Date.parse(card.dueAt)));
  const triggerId = deferralTriggerId(card.itemId, "due");
  if (action === "done") {
    if (current && run !== undefined) {
      yield* sql`UPDATE avalon_deferral_runs SET state = 'done', updated_at = ${now}
        WHERE org_id = ${orgId} AND item_id = ${card.itemId} AND state = ${run.state}`;
      yield* sql`UPDATE avalon_triggers SET next_run_at = NULL, updated_at = max(updated_at, ${now})
        WHERE org_id = ${orgId} AND trigger_id = ${triggerId}`;
      yield* settleStandingReminder(
        {
          orgId,
          widgetId: AvalonWidgetId.make(avalonDeferralWidgetId(orgId, card.itemId)),
          at: iso(now),
        },
        "done",
      );
    }
    const { snoozedUntil: _until, ...rest } = card;
    return { ...rest, status: "done" } satisfies AvalonReminderCard;
  }
  if (!current || run === undefined)
    return yield* invalid("This reminder changed. Check it again.");
  const until = snoozeEnd(action, now, yield* reminderZone(widget));
  const snapshot = yield* decodeSnapshot(run.snapshot).pipe(
    Effect.mapError(() => invalid("This reminder changed. Check it again.")),
  );
  const snoozed = yield* encodeSnapshot({ ...snapshot, snoozedUntil: until, snoozedBy: by });
  yield* sql`UPDATE avalon_deferral_runs SET state = 'snoozed', snapshot_json = ${snoozed},
      updated_at = ${now}
    WHERE org_id = ${orgId} AND item_id = ${card.itemId} AND state = ${run.state}`;
  yield* sql`UPDATE avalon_triggers SET enabled = 1, next_run_at = ${until},
      updated_at = max(updated_at, ${now})
    WHERE org_id = ${orgId} AND trigger_id = ${triggerId}`;
  return { ...card, status: "snoozed", snoozedUntil: iso(until) } satisfies AvalonReminderCard;
});

const LABELS: Record<AvalonReminderCardAction, string> = {
  done: "Done",
  snooze_10m: "Snooze 10 min",
  snooze_1h: "Snooze 1 h",
  snooze_tomorrow: "Snooze to tomorrow 9:00",
  change: "Change",
};
