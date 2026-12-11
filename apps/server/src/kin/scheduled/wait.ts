import { KinScheduledId, type KinOrgId, type KinTriggerFired } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as SqlClient from "effect/sql/SqlClient";
import { KinRefreshObserver } from "../chat/KinRefreshHub.ts";

/** Open Scheduled screens read again once the caller's transaction commits. */
export const scheduledMoved = Effect.fn("KinScheduled.moved")(function* (orgId: KinOrgId) {
  yield* (yield* KinRefreshObserver).touch(orgId, "scheduled");
});

/** A one-time run still to come: Stop, Cancel and a delete from Scheduled stop only these. */
export const LIVE_RUN_STATES = ["armed", "heads_up", "asked", "grace", "snoozed"];

/** The follow-up lists read a run's stop and its hiding; they move when either changes. */
export const followUpsMoved = (orgId: KinOrgId) =>
  Effect.serviceOption(KinRefreshObserver).pipe(
    Effect.flatMap(
      Option.match({ onNone: () => Effect.void, onSome: (obs) => obs.touch(orgId, "watches") }),
    ),
  );

export const scheduledId = (kind: "native" | "memory" | "once", itemId: string) =>
  KinScheduledId.make(
    kind === "native"
      ? `native:${itemId}`
      : kind === "memory"
        ? `schedule:${itemId}`
        : `deferral:${itemId}:due`,
  );

export const scheduledTaskIdOf = (triggerId: string, itemId: string) =>
  scheduledId(triggerId.startsWith("native:") ? "native" : "memory", itemId);

// Apart from runs.ts: the trigger inbox needs these, and runs.ts's imports lead back to the inbox.
export const targetOf = (fire: KinTriggerFired) => {
  const p = fire.payload;
  if (p.kind !== "time") return undefined;
  const subject = p.subject;
  if (subject.type === "deferral" || subject.type === "reminder")
    return {
      id: scheduledId("once", subject.itemId),
      headsUp: subject.type === "deferral" && subject.phase === "heads_up",
    };
  if (subject.type !== "scheduled_task") return undefined;
  return {
    id: scheduledTaskIdOf(p.triggerId, subject.itemId),
    headsUp: false,
  };
};

export const clearWait = Effect.fn("KinScheduled.clearWait")(function* (
  sql: SqlClient.SqlClient,
  fire: KinTriggerFired,
) {
  const target = targetOf(fire);
  if (target === undefined) return;
  const cleared =
    yield* sql`UPDATE kin_scheduled_control SET waiting_until = NULL, waiting_fire = NULL
    WHERE org_id = ${fire.orgId} AND id = ${target.id} AND waiting_fire = ${fire.fireId}
    RETURNING id`;
  if (cleared.length > 0) yield* scheduledMoved(fire.orgId);
});
