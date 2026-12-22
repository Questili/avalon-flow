import { AvalonRecordId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as Touches from "../../work/touches.ts";
import {
  agentOrOwner,
  daysAgoText,
  dayOf,
  iso,
  lateText,
  type SenseContext,
  type SensedFact,
} from "./shared.ts";

const consequence = (ctx: SenseContext, one: Touches.ClientSense) => {
  if (one.sense === "client_waiting_on_us")
    return `Something we owe them has been past due ${lateText(ctx, one.dueAt ?? ctx.at)}.`;
  const contact =
    one.lastAt === null
      ? "No personal contact logged."
      : `Last contact: ${dayOf(ctx, one.lastAt)}, ${daysAgoText(ctx, one.lastAt)} (${one.lastKind === "other" ? "personal exchange" : one.lastKind}).`;
  return one.sense === "client_quiet"
    ? `${contact} A project is open.`
    : `${contact} No open projects.`;
};

/** Contact with clients: quiet during a project, cold without one, waiting on something of ours. */
export const clientSenses = Effect.fn("AvalonPulse.clientSenses")(function* (ctx: SenseContext) {
  const sensed = yield* Touches.clientSenses(ctx.orgId, ctx.at, ctx.zone);
  return sensed.map((one): SensedFact => ({
    sense: one.sense,
    family: "work",
    key: `${one.sense}:${one.episode}`,
    subject: {
      kind: "record",
      key: one.key,
      title: one.name,
      recordId: AvalonRecordId.make(one.partyId),
    },
    scope: { clientKey: one.key, clientTitle: one.name },
    since: iso(one.since),
    measure: {
      value: one.sense === "client_waiting_on_us" ? (one.late ?? 0) : one.days,
      unit: one.sense === "client_waiting_on_us" ? "hours" : "days",
      threshold: one.limit.value,
      from: one.limit.from,
    },
    consequence: consequence(ctx, one),
    actor: agentOrOwner(ctx.chief),
    sensitive: one.sensitive,
    // The late work itself reaches its holder as task_late (`tellHolders`); this wakes the agent.
    wake: one.sense === "client_waiting_on_us" ? "now" : "sweep",
  }));
});
