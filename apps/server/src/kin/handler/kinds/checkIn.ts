import {
  formatKinWhen,
  type KinAgentId,
  type KinOrgId,
  type KinScheduledTaskCard,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { KinConnections } from "../../connections/ConnectionsService.ts";
import * as KinEventQueue from "../../lead/KinEventQueue.ts";
import * as RoutineContent from "../../lead/RoutineContent.ts";
import { queueCheckIn } from "../../pulse/checkIn.ts";
import { fromConnections, noOutside } from "../../pulse/outside.ts";
import { NOTHING_TO_REPORT } from "../../scheduled/runs.ts";
import { textLocale } from "../../work/companyProfile.ts";
import { alertsOnMail } from "../../work/statements/alertMail.ts";

/** On its person's clock (`anchorZone`), as they read the card. */
const clockTime = (ms: number, zone: string, locale: string) =>
  formatKinWhen(ms, "time", { zone, locale });

export const makeCheckIn = Effect.fn("KinHandler.makeCheckIn")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const queue = yield* KinEventQueue.KinEventQueue;
  const routineContent = yield* Effect.serviceOption(RoutineContent.KinRoutineContent);
  const connections = yield* Effect.serviceOption(KinConnections);
  const outsideSource = Option.isNone(connections)
    ? noOutside
    : fromConnections(connections.value, sql, yield* alertsOnMail(connections.value));

  return Effect.fn("KinHandler.prepareCheckIn")(function* (
    orgId: KinOrgId,
    agentId: KinAgentId,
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

    return Effect.fn("KinHandler.runCheckIn")(function* <E>(
      input: Omit<Parameters<typeof queueCheckIn>[0], "outside" | "sumUp">,
      at: string,
      settleCard: (run: KinScheduledTaskCard["lastRun"]) => Effect.Effect<unknown, E>,
    ) {
      const result = yield* queueCheckIn({ ...input, outside, sumUp }).pipe(
        Effect.provideService(KinEventQueue.KinEventQueue, queue),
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
                    ? "The weekly brief covers it today."
                    : "The morning brief covers it today."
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
      const afterCommit = outsideSource.seen(orgId, outside.seen);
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
