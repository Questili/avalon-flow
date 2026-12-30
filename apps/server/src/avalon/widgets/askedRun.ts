import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { AvalonMemoryItemId } from "@t3tools/contracts/avalonLead";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { clearItemSource } from "../lead/OutsideContent.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import * as CheckIns from "../pulse/checkIns.ts";
import * as AvalonPulse from "../pulse/AvalonPulse.ts";
import { startHeld } from "../scheduled/controls.ts";
import { AvalonScheduled } from "../scheduled/AvalonScheduled.ts";
import { scheduledId, scheduledMoved } from "../scheduled/wait.ts";
import { SpaceTriggers } from "../spaceEngine/triggers/SpaceTriggers.ts";
import { readSchedule } from "../triggers/avalonSchedules.ts";
import { waitingSchedule } from "./askedCard.ts";
import type { ActionTap } from "./cardActions.ts";
import type { AskedPlan } from "./cardPlans.ts";

const refused = (message: string) => new AvalonChatError({ reason: "not_allowed", message });
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});
const nothing = (text: string) => ({ title: "Nothing changed", text });

type Does<K extends AskedPlan["does"]["do"]> = Extract<AskedPlan["does"], { readonly do: K }>;

const needed = <A>(service: Option.Option<A>) =>
  Effect.fromOption(service).pipe(Effect.mapError(() => unavailable));

/** Ends a schedule on its person's word: a built-in check-in is switched off, never removed. */
const end = Effect.fn("AvalonAskedCard.end")(function* (tap: ActionTap, itemId: string) {
  const { orgId, personId } = tap;
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const row = yield* readSchedule(sql, orgId, itemId);
  if (row === undefined) {
    const service = yield* needed(yield* Effect.serviceOption(AvalonScheduled));
    const person = { _tag: "person" as const, orgId, personId };
    const old = (yield* service.targets(person)).find((one) => one.itemId === itemId);
    if (old !== undefined) yield* service.delete(person, { orgId, id: old.id });
    return;
  }
  if (row.deletedAt !== null) return;
  if (row.saidBy !== personId && !(yield* ownerLevel(orgId, personId)))
    return yield* refused("Only the person who set it or an owner can change it.");
  yield* itemId.startsWith("checkin-")
    ? sql`UPDATE avalon_schedules SET pending_enabled = 0, updated_at = ${now}
        WHERE org_id = ${orgId} AND schedule_id = ${itemId}`
    : sql`UPDATE avalon_schedules SET deleted_at = ${now}, updated_at = ${now}, run_now_at = NULL
        WHERE org_id = ${orgId} AND schedule_id = ${itemId}`;
  yield* scheduledMoved(orgId);
});

const start = Effect.fn("AvalonAskedCard.start")(function* (
  tap: ActionTap,
  plan: AskedPlan,
  { itemId, replaces }: Does<"start">,
) {
  const { orgId, personId } = tap;
  const sql = yield* SqlClient.SqlClient;
  if (!plan.go) {
    // Only what still waits for this card: one started from Scheduled since stays.
    if ((yield* waitingSchedule(orgId, itemId)) !== undefined) yield* end(tap, itemId);
    return plan.says;
  }
  const started = yield* startHeld(sql, orgId, itemId, personId, yield* Clock.currentTimeMillis);
  if (started === "gone") return nothing("This was deleted in Scheduled, so nothing started.");
  if (started === "on") return nothing("It was already started in Scheduled.");
  if (started === "refused") return yield* refused("You can't start this schedule.");
  if (replaces !== undefined) yield* end(tap, replaces);
  yield* scheduledMoved(orgId);
  return plan.says;
});

const remind = Effect.fn("AvalonAskedCard.remind")(function* (
  { orgId, personId }: ActionTap,
  plan: AskedPlan,
  { itemId, replaces }: Does<"remind">,
) {
  if (plan.go) yield* clearItemSource(orgId, itemId);
  const stops = plan.go ? replaces : itemId;
  if (stops !== undefined) {
    const service = yield* needed(yield* Effect.serviceOption(AvalonScheduled));
    const person = { _tag: "person", orgId, personId } as const;
    // One that already went out, or was stopped since, leaves nothing to stop.
    yield* service.delete(person, { orgId, id: scheduledId("once", stops) }).pipe(
      Effect.catchIf(
        (error) => error.reason === "not_found",
        () => Effect.void,
      ),
    );
  }
  return plan.says;
});

const control = Effect.fn("AvalonAskedCard.control")(function* (
  tap: ActionTap,
  plan: AskedPlan,
  { itemId, action }: Does<"schedule">,
) {
  const { orgId, personId } = tap;
  const person = { _tag: "person" as const, orgId, personId };
  const service = yield* needed(yield* Effect.serviceOption(AvalonScheduled));
  const item = (yield* service.targets(person)).find((one) => one.itemId === itemId);
  if (item === undefined) return nothing("It is no longer in Scheduled.");
  yield* controlItem(person, item, action);
  return plan.says;
});

/** Pauses, resumes or runs one schedule or check-in as `person`, whose own rights decide. */
export const controlItem = Effect.fn("AvalonAskedCard.controlItem")(function* (
  person: Parameters<AvalonScheduled["Service"]["targets"]>[0],
  item: Pick<
    Effect.Success<ReturnType<AvalonScheduled["Service"]["targets"]>>[number],
    "id" | "itemId" | "checkIn"
  >,
  action: Does<"schedule">["action"],
) {
  const { orgId } = person;
  if (!item.checkIn) {
    const service = yield* needed(yield* Effect.serviceOption(AvalonScheduled));
    return yield* service[action](person, { orgId, id: item.id });
  }
  const actions = { pause: "turn_off", resume: "turn_on", runNow: "run_now" } as const;
  yield* CheckIns.act([person], {
    orgId,
    scheduleId: AvalonMemoryItemId.make(item.itemId),
    action: actions[action],
  });
});

/**
 * The tap on a card for what its person asked for (`askedCard.ts`): theirs alone, and run as them,
 * so each service checks again what they may do now.
 */
export const runAsked = Effect.fn("AvalonAskedCard.run")(function* (
  tap: ActionTap,
  plan: AskedPlan,
) {
  const { orgId, personId } = tap;
  if (personId !== plan.personId)
    return yield* refused("Only the person who asked for this can answer it.");
  const { does } = plan;
  if (does.do === "start") return yield* start(tap, plan, does);
  if (does.do === "remind") return yield* remind(tap, plan, does);
  if (!plan.go) return plan.says;
  if (does.do === "schedule") return yield* control(tap, plan, does);
  const people = [{ _tag: "person" as const, orgId, personId }];
  if (does.do === "hold") {
    const at = yield* Clock.currentTimeMillis;
    if (does.until !== null && does.until <= at) return nothing("That day has already come.");
    const ask = {
      orgId,
      at,
      viewer: (yield* ownerLevel(orgId, personId))
        ? ({ _tag: "owner" } as const)
        : ({ _tag: "people", people: [personId] } as const),
      by: { _tag: "person", personId } as const,
      holding: { _tag: "may", forPersonId: personId, onWordOf: personId } as const,
      note: does.note,
    };
    if ("recordKey" in does)
      yield* AvalonPulse.aside({
        ...ask,
        recordKey: does.recordKey,
        action: does.set ? "set" : "lift",
        until: does.until,
      });
    else
      yield* AvalonPulse.handle({
        ...ask,
        factKey: does.factKey,
        action: does.set ? "set_aside" : "undo",
        until: does.until ?? undefined,
        note: does.note ?? undefined,
        orPlain: true,
      });
    return plan.says;
  }
  const watches = yield* needed(yield* Effect.serviceOption(SpaceTriggers));
  if (does.do === "watch_add")
    yield* watches.create(people, { ...does.watch, orgId, sourceEvent: does.sourceEvent });
  else if (does.action === "remove")
    yield* watches.remove(people, { orgId, triggerId: does.triggerId });
  else
    yield* watches.pause(people, {
      orgId,
      triggerId: does.triggerId,
      paused: does.action === "pause",
    });
  return plan.says;
});
