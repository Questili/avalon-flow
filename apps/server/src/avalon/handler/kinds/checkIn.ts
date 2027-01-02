import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonScheduledTaskCard } from "@t3tools/contracts/avalonLead";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonConnections } from "../../connections/ConnectionsService.ts";
import * as AvalonEventQueue from "../../lead/AvalonEventQueue.ts";
import * as RoutineContent from "../../lead/RoutineContent.ts";
import { queueCheckIn } from "../../pulse/checkIn.ts";
import { fromConnections, noOutside, type OutsideSource } from "../../pulse/outside.ts";
import { NOTHING_TO_REPORT } from "../../scheduled/runs.ts";
import { textLocale } from "../../work/companyProfile.ts";

/** On its person's clock (`anchorZone`), as they read the card. */
const clockTime = (ms: number, zone: string, locale: string) =>
  formatAvalonWhen(ms, "time", { zone, locale });

export const makeCheckIn = Effect.fn("AvalonHandler.makeCheckIn")(function* (
  source?: OutsideSource,
) {
  const sql = yield* SqlClient.SqlClient;
  const queue = yield* AvalonEventQueue.AvalonEventQueue;
  const routineContent = yield* Effect.serviceOption(RoutineContent.AvalonRoutineContent);
  const connections = yield* Effect.serviceOption(AvalonConnections);
  const outsideSource =
    source ?? (Option.isNone(connections) ? noOutside : fromConnections(connections.value, sql));

  return Effect.fn("AvalonHandler.prepareCheckIn")(function* (
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
    scheduleId: string,
    manual: boolean,
    /** A teammate's own: the company's connections are the owner level's, so none are read. */
    personal = false,
  ) {
    // Outside services are read before the write transaction.
    const outside = yield* (personal ? noOutside : outsideSource).read(orgId);
    const sumUp =
      !manual &&
      scheduleId === "checkin-evening" &&
      (Option.isNone(routineContent) ||
        (yield* routineContent.value
          .eveningFacts(orgId, agentId)
          .pipe(Effect.orElseSucceed(() => ""))) !== null);

    return Effect.fn("AvalonHandler.runCheckIn")(function* <E>(
      input: Omit<Parameters<typeof queueCheckIn>[0], "outside" | "sumUp">,
      at: string,
      settleCard: (run: AvalonScheduledTaskCard["lastRun"]) => Effect.Effect<unknown, E>,
    ) {
      const result = yield* queueCheckIn({ ...input, outside, sumUp }).pipe(
        Effect.provideService(AvalonEventQueue.AvalonEventQueue, queue),
        Effect.provideService(SqlClient.SqlClient, sql),
      );
      const skipped =
        result._tag === "nothing_new" ||
        result._tag === "folded" ||
        result._tag === "past_its_day" ||
        result._tag === "unread";
      yield* settleCard(
        skipped
          ? {
              at,
              status: "skipped",
              note:
                result._tag === "folded"
                  ? result.into === "checkin-weekly"
                    ? "The weekly check-in covers it today."
                    : "The morning check-in covers it today."
                  : result._tag === "past_its_day"
                    ? "Its day is over by then, so it isn't sent."
                    : result._tag === "unread"
                      ? "The last check-in there isn't read yet; its news waits for the next one."
                      : "Nothing untold since the last check-in.",
            }
          : {
              at,
              status: "posted",
              note: `${result.facts} open facts, ${result.outside} new outside; at ${clockTime(
                result.notBefore,
                result.zone,
                yield* textLocale(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
              )}.`,
            },
      );
      // A consumed read can contain only already-handled mail or an empty calendar delta.
      const afterCommit =
        "advanceOutsideCursor" in result && result.advanceOutsideCursor
          ? outsideSource.seen(orgId, outside.seen)
          : Effect.void;
      if (skipped)
        return {
          outcome: "skipped",
          code: result._tag === "unread" ? "nothing_new" : result._tag,
          reason: NOTHING_TO_REPORT,
          afterCommit,
        } as const;
      return { outcome: "queued", afterCommit } as const;
    });
  });
});
