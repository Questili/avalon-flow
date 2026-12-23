import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { DAY_MS } from "../../durations.ts";
import { markTold, SHELL_QUIET_EVENT_PREFIX } from "../../pulse/told.ts";
import { textLocale } from "../../work/companyProfile.ts";
import { dayIn } from "../../work/money.ts";
import { spaceWaitSenses } from "../brief/brief.ts";
import { sweepDone } from "../waits/done.ts";
import { readWaitHolders } from "../waits/query.ts";
import { dueFor } from "../waits/remind.ts";
import { reachable } from "../waits/tell.ts";

/** Counts as told for reminders, morning pages and check-ins, though nothing was said. */
const BY_THE_MOVE = `${SHELL_QUIET_EVENT_PREFIX}movein`;

/**
 * What each person was told in the last days about an entry that is due, on the date it has now. The
 * old app said it was coming up and said it again on its day, so what counts for today is today's.
 */
const toldAlready = Effect.fn("SpaceMovein.toldAlready")(function* (
  orgId: AvalonOrgId,
  at: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ person: string; id: string; key: string; due: number; at: number }>`
    WITH told AS (
      SELECT t.person_id, t.fact_key, t.told_at,
        substr(t.fact_key, instr(t.fact_key, ':') + 1) || ':' AS rest
      FROM avalon_pulse_told t
      LEFT JOIN avalon_events e ON e.org_id = t.org_id AND e.event_id = t.event_id
      WHERE t.org_id = ${orgId} AND t.told_at > ${at - 7 * DAY_MS}
        AND t.sig NOT GLOB 'counted:*' AND (e.state IS NULL OR e.state <> 'failed')
        AND t.event_id NOT GLOB ${`${SHELL_QUIET_EVENT_PREFIX}*`})
    SELECT told.person_id AS person, i.id, told.fact_key AS key, r.due_at AS due, told.told_at AS at
    FROM told
    JOIN avalon_records r ON r.org_id = ${orgId} AND r.due_at IS NOT NULL
      AND r.key = substr(told.rest, 1, instr(told.rest, ':') - 1)
    JOIN avalon_engine_moved m ON m.org_id = r.org_id AND m.old_id = r.record_id
    JOIN avalon_engine_ids i ON i.org_id = m.org_id AND i.rid = m.rid`;
  return (person: string, id: string, state: string, zone: string) =>
    rows.some(
      (row) =>
        row.person === person &&
        row.id === id &&
        [String(row.due), dayIn(row.due, zone)].some((due) => row.key.endsWith(`=${due}`)) &&
        (state === "coming" || dayIn(row.at, zone) === dayIn(at, zone)),
    );
});

/**
 * The first look for what is due must not tell people about years of finished work, nor remind them
 * of what was already late, nor of what the old app told them was due. What becomes due from now on
 * reminds as usual.
 */
export const startQuietly = Effect.fn("SpaceMovein.startQuietly")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly now: number;
  readonly zone: string;
  readonly moment: string;
}) {
  const { orgId, now: at, zone } = input;
  const people = yield* reachable(orgId, zone);
  const look = { orgId, at, companyMoment: input.moment, people };
  // With nobody to say it, the first look only takes note of what is open.
  yield* sweepDone({ ...look, by: undefined });
  const told = { orgId, eventId: BY_THE_MOVE, at };
  const locale = yield* textLocale(orgId);
  const heard = yield* toldAlready(orgId, at);
  let late = 0;
  for (const [id, kinds] of yield* readWaitHolders(orgId, input.moment)) {
    const person = people.get(id);
    if (person === undefined) continue;
    const due = (yield* dueFor({ ...look, person, kinds, locale })).filter(
      ({ item }) => item.state === "late" || heard(id, item.id, item.state, person.zone),
    );
    const facts = due.map(({ fact }) => ({ ...fact, handled: null }));
    yield* markTold({ ...told, personId: id, zone: person.zone, facts });
    late += due.filter(({ item }) => item.state === "late").length;
  }
  // Owners hear of everyone's in check-ins, on the company's clock.
  const all = yield* spaceWaitSenses({ orgId, at, zone });
  for (const person of people.values()) {
    if (!person.owner) continue;
    const facts = all.flatMap((fact) =>
      fact.key.includes(":soon=") && !heard(person.personId, fact.subject.key, "today", zone)
        ? []
        : [{ ...fact, handled: null }],
    );
    yield* markTold({ ...told, personId: person.personId, zone, facts });
  }
  return late;
});
