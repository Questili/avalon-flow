import { AvalonPersonId, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { forkParked } from "../../serverActivation.ts";
import { tell } from "../bell/bell.ts";
import { DAY_MS } from "../durations.ts";
import { clocksOf } from "../spaceEngine/waits/tell.ts";

/** "Tuesday 3:34 AM" within the week, the date after that. */
const copyTime = (at: number, now: number, zone: string, locale: string) => {
  const write = (style: Parameters<typeof formatAvalonWhen>[1]) =>
    formatAvalonWhen(at, style, { zone, locale });
  if (now - at < 6 * DAY_MS) return `${write("weekday")} ${write("time")}`;
  return write(now - at < 300 * DAY_MS ? "dateTime" : "dateTimeYear");
};

/** What everybody in the company is told after it went back to a copy. */
export const wentBackWords = (copyAt: number | null, now: number, zone: string, locale: string) =>
  copyAt === null
    ? "Restored to an earlier copy. Anything after that copy is gone from Avalon Flow."
    : `Restored to ${copyTime(copyAt, now, zone, locale)}. Anything after that is gone from Avalon Flow.`;

/** Tells everyone in each company that went back to a copy and lost something, each on their clock. */
export const tellEveryone = Effect.fn("WentBack.tellEveryone")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const untold = yield* sql<{ orgId: AvalonOrgId; history: string; copyAt: number | null }>`
    SELECT org_id AS "orgId", history_id AS history, copy_at AS "copyAt" FROM avalon_went_back
    WHERE told_at IS NULL ORDER BY put_back_at`;
  for (const { orgId, history, copyAt } of untold)
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const people = yield* sql<{ personId: string }>`SELECT person_id AS "personId"
          FROM avalon_people WHERE org_id = ${orgId} AND removed_at IS NULL ORDER BY person_id`;
        for (const person of people) {
          const personId = AvalonPersonId.make(person.personId);
          const clock = yield* clocksOf(orgId, personId, now);
          yield* tell({
            orgId,
            personId,
            news: [
              {
                id: `went-back:${history}`,
                // Going back again says where things stand now.
                about: "went-back",
                title: "Avalon Flow went back to a copy",
                line: wentBackWords(copyAt, now, clock.reader, clock.locale),
              },
            ],
          });
        }
        yield* sql`UPDATE avalon_went_back SET told_at = ${now}
          WHERE org_id = ${orgId} AND history_id = ${history}`;
      }),
    );
});

export const layer = Layer.effectDiscard(
  tellEveryone().pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon couldn't tell everyone it went back to a copy", { cause }),
    ),
    forkParked,
  ),
);
