import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { tell } from "../../bell/bell.ts";
import { handledOf, storedRows } from "../../pulse/factState.ts";
import { asideOf, factSnoozes, liveHolds } from "../../pulse/holds.ts";
import { pageComing } from "../../pulse/personMorning.ts";
import { markTold, toldKeys } from "../../pulse/told.ts";
import { stoppedFor } from "../../pulse/unread.ts";
import { textLocale } from "../../work/companyProfile.ts";
import { mailMayTell } from "../feeds/mailMayTell.ts";
import { addDate } from "../reader.ts";
import { spaceStore } from "../service/SpaceRecords.ts";
import { waitFact } from "./facts.ts";
import {
  dueClock,
  readSpaceWaits,
  readWaitHolders,
  type SpaceWaitItem,
  type Waiting,
} from "./query.ts";
import { formatDue, mayTellNow, type Reachable } from "./tell.ts";

/** "Asha (Clinic) is due tomorrow at 09:30.", a question in its own words, or nothing without a day. */
export const reminderLine = (item: SpaceWaitItem, today: string, locale: string) => {
  const place = `${item.title} (${item.spaceName})`;
  if (item.asked !== undefined) return `${place}: ${item.say}`;
  if (item.by === null) return undefined;
  const due = formatDue({ ...item, by: item.by }, today, locale);
  return item.state === "late"
    ? `${place} is past due (was due ${due}).`
    : `${place} is due ${due}.`;
};

const dayOf = (item: SpaceWaitItem) => item.by ?? item.asked ?? "";

/**
 * What this person would be reminded of now, told or not: due by tomorrow in their own day, a time
 * of day late for everyone at once, as they may see it, each with the fact that says so in `avalon_pulse_told`.
 */
export const dueFor = Effect.fn("SpaceWaits.dueFor")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly at: number;
  readonly companyZone: string;
  readonly person: Reachable;
  /** What truly waits on them: no more is looked at. */
  readonly waiting: Waiting;
  readonly locale: string;
}) {
  const { orgId, at, person, waiting } = input;
  const id = person.personId;
  const store = yield* spaceStore();
  const clock = dueClock({
    company: input.companyZone,
    reader: person.zone,
    at,
    locale: input.locale,
  });
  const { today } = clock;
  // Read as they may: a date they can't see must not show through when they are told.
  const seen = yield* readSpaceWaits({
    orgId,
    who: yield* store.who(orgId, { id, owner: person.owner }),
    ...clock,
    on: id,
    dueBy: addDate(today, 1, "days") ?? today,
    withAsked: true,
    kinds: waiting.kinds,
    ids: [...waiting.ids],
  });
  return seen.flatMap((item) => {
    // Something finished by a record they can't open still looks open to them. Don't ask for it.
    if (!waiting.waits.has(`${item.id}\0${item.wait}`)) return [];
    const line = reminderLine(item, today, input.locale);
    if (line === undefined) return [];
    return [{ item, line, fact: waitFact(item, at, person.zone, line) }];
  });
});

/**
 * Tells each person what waits on them the day before, on the day and once late, and a question on
 * its day: once each, one row for each record's wait, in their own day and never in quiet hours. This
 * is the only reminder of what waits in Spaces; `avalon_pulse_told` is where it, the morning page and
 * check-ins agree on what someone already heard.
 */
export const sweepReminders = Effect.fn("SpaceWaits.sweepReminders")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly at: number;
  readonly companyMoment: string;
  readonly companyZone: string;
  readonly people: ReadonlyMap<string, Reachable>;
  /** Whether anyone sends morning pages here, which tell the same things. */
  readonly pages: boolean;
}) {
  const { orgId, at } = input;
  const sql = yield* SqlClient.SqlClient;
  const holds = yield* liveHolds(orgId, at);
  const locale = yield* textLocale(orgId);
  let reminded = 0;
  for (const [id, waiting] of yield* readWaitHolders(orgId, input.companyMoment)) {
    const person = input.people.get(id);
    if (person === undefined || !(yield* mayTellNow(orgId, person, at))) continue;
    if (input.pages && (yield* pageComing(orgId, id, person.zone, at))) continue;
    const due = yield* dueFor({ ...input, person, waiting, locale });
    if (due.length === 0) continue;
    const keys = due.map(({ fact }) => fact.key);
    const told = yield* toldKeys({ orgId, personId: id, keys, at, zone: person.zone });
    const stored = yield* storedRows(orgId, keys);
    const later = yield* factSnoozes(orgId, id, at);
    const untold = due
      .filter(
        ({ fact }) =>
          !told.has(fact.key) &&
          !later.has(fact.key) &&
          handledOf(stored.get(fact.key), at) === null &&
          asideOf(fact, holds, { _tag: "people", people: [id] }) === undefined,
      )
      .toSorted((a, b) => dayOf(a.item).localeCompare(dayOf(b.item)));
    if (untold.length === 0) continue;
    // Not told, so it goes once they are back.
    const stopped = yield* stoppedFor(orgId, id, at);
    // Their own mail may answer a question before they are asked it.
    const fresh = yield* Effect.filter(untold, ({ item }) =>
      stopped(item.id, item.by ?? item.asked) !== undefined
        ? Effect.succeed(false)
        : item.asked === undefined
          ? Effect.succeed(true)
          : Effect.map(
              mailMayTell({
                orgId,
                person: id,
                title: item.title,
                asked: item.asked,
                at,
                zone: person.zone,
              }),
              (may) => !may,
            ),
    );
    if (fresh.length === 0) continue;
    // Said and noted as said together, or neither.
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const news = fresh.map(({ item, line, fact }) => ({
          id: `wait:${fact.key}`,
          about: `${item.id}:${item.wait}`,
          title: item.title,
          line,
          records: [item.id],
          wait: item.wait,
        }));
        yield* tell({ orgId, personId: id, news });
        yield* markTold({
          orgId,
          personId: id,
          eventId: news[0]!.id,
          at,
          zone: person.zone,
          facts: fresh.map(({ fact }) => ({ ...fact, handled: null })),
        });
      }),
    );
    reminded += fresh.length;
  }
  return reminded;
});
