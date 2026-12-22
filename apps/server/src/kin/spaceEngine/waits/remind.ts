import { formatKinWhen, type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { handledOf, storedRows } from "../../pulse/factState.ts";
import { asideOf, factSnoozes, liveHolds } from "../../pulse/holds.ts";
import { noticeHolder } from "../../pulse/holderNotice.ts";
import { pageComing } from "../../pulse/personMorning.ts";
import { markCounted, markTold, toldKeys } from "../../pulse/told.ts";
import { noteAbout } from "../../push/pushAbout.ts";
import { shortHash } from "../../shortHash.ts";
import { textLocale } from "../../work/companyProfile.ts";
import { timeIn } from "../../work/money.ts";
import { addDate } from "../reader.ts";
import { spaceRecordsHere } from "../service/SpaceRecords.ts";
import { waitFact } from "./facts.ts";
import { EVERYTHING, readSpaceWaits, readWaitHolders, type SpaceWaitItem } from "./query.ts";
import {
  mayTellNow,
  oneOrSeveral,
  SHOWN,
  waitAboutKey,
  type carrier,
  type Reachable,
} from "./tell.ts";

const formatDueDay = (by: string, today: string, locale: string) => {
  const day = by.slice(0, 10);
  const style = day.slice(0, 4) === today.slice(0, 4) ? "date" : "dateYear";
  const words = formatKinWhen(Date.parse(`${day}T12:00:00Z`), style, {
    zone: "UTC",
    locale,
  }).replace(/,/g, "");
  return by.length > 10 ? `${words} at ${by.slice(11, 16)}` : words;
};

/** "Asha (Clinic) is due tomorrow at 09:30." for an item that has a date. */
export const reminderLine = (
  item: Pick<SpaceWaitItem, "title" | "spaceName" | "state"> & { readonly by: string },
  today: string,
  locale: string,
) => {
  const place = `${item.title} (${item.spaceName})`;
  const time = item.by.length > 10 ? ` at ${item.by.slice(11, 16)}` : "";
  if (item.state === "late")
    return `${place} is past due (was due ${formatDueDay(item.by, today, locale)}).`;
  return `${place} is due ${item.state === "today" ? "today" : "tomorrow"}${time}.`;
};

const ended = (text: string) => (/[.!?…]["”’)]?$/.test(text) ? text : `${text}.`);

/**
 * What this person would be reminded of now, told or not: due by tomorrow in their own day, as they
 * may see it, each with the fact that says so in `kin_pulse_told`.
 */
export const dueFor = Effect.fn("SpaceWaits.dueFor")(function* (input: {
  readonly orgId: KinOrgId;
  readonly at: number;
  readonly companyMoment: string;
  readonly person: Reachable;
  readonly kinds: ReadonlySet<string>;
  readonly locale: string;
}) {
  const { orgId, at, person, kinds } = input;
  const id = person.personId;
  const store = yield* spaceRecordsHere();
  const moment = timeIn(at, person.zone).slice(0, 16);
  const today = moment.slice(0, 10);
  // Read as they may: a date they can't see must not show through when they are told.
  const seen = yield* readSpaceWaits({
    orgId,
    who: yield* store.who(orgId, { id, owner: person.owner }),
    moment,
    on: id,
    dueBy: addDate(today, 1, "days") ?? today,
    kinds,
  });
  if (seen.length === 0) return [];
  // Something finished by a record they can't open still looks open to them. Don't ask for it.
  const truly = new Set(
    (yield* readSpaceWaits({
      orgId,
      who: EVERYTHING,
      moment: input.companyMoment,
      on: id,
      ids: seen.map((item) => item.id),
      kinds,
    })).map((item) => `${item.id}\0${item.wait}`),
  );
  return seen.flatMap((item) => {
    if (item.by === null || !truly.has(`${item.id}\0${item.wait}`)) return [];
    const line = reminderLine({ ...item, by: item.by }, today, input.locale);
    return [{ item, line, fact: waitFact(item, at, person.zone, line) }];
  });
});

/**
 * Tells each person what waits on them the day before, on the day and once late: once each, one
 * message for all of it, in their own day and never in quiet hours. This is the only reminder of
 * what waits in Spaces; `kin_pulse_told` is where it, the morning page and check-ins agree on what
 * someone already heard.
 */
export const sweepReminders = Effect.fn("SpaceWaits.sweepReminders")(function* (input: {
  readonly orgId: KinOrgId;
  readonly at: number;
  readonly companyMoment: string;
  readonly people: ReadonlyMap<string, Reachable>;
  readonly by: NonNullable<Effect.Success<ReturnType<typeof carrier>>>;
}) {
  const { orgId, at } = input;
  const sql = yield* SqlClient.SqlClient;
  const holds = yield* liveHolds(orgId, at);
  const locale = yield* textLocale(orgId);
  let reminded = 0;
  for (const [id, kinds] of yield* readWaitHolders(orgId, input.companyMoment)) {
    const person = input.people.get(id);
    if (person === undefined || !(yield* mayTellNow(orgId, person, at))) continue;
    if (input.by.sendsPages && (yield* pageComing(orgId, id, person.zone, at))) continue;
    const due = yield* dueFor({ ...input, person, kinds, locale });
    if (due.length === 0) continue;
    const keys = due.map(({ fact }) => fact.key);
    const told = yield* toldKeys({ orgId, personId: id, keys, at, zone: person.zone });
    const stored = yield* storedRows(orgId, keys);
    const later = yield* factSnoozes(orgId, id, at);
    const fresh = due
      .filter(
        ({ fact }) =>
          !told.has(fact.key) &&
          !later.has(fact.key) &&
          handledOf(stored.get(fact.key), at, fact) === null &&
          asideOf(fact, holds, { _tag: "people", people: [id] }) === undefined,
      )
      .toSorted((a, b) => (a.item.by! < b.item.by! ? -1 : a.item.by! > b.item.by! ? 1 : 0));
    if (fresh.length === 0) continue;
    const say = fresh.length === 1 ? fresh[0]!.item.say : undefined;
    const body = oneOrSeveral(
      fresh.map(({ line }) => line),
      (count) => `${count} things are waiting on you:`,
      (count) => `and ${count} more, in Waiting on you.`,
    );
    // Said and noted as said together, or neither.
    const sent = yield* sql.withTransaction(
      Effect.gen(function* () {
        const messageId = yield* noticeHolder({
          orgId,
          personId: person.personId,
          agentId: input.by.agentId,
          body: say === undefined ? body : `${body} ${ended(say)}`,
          key: shortHash(
            ["engine-wait", orgId, id, at, ...fresh.map(({ fact }) => fact.key)].join("\0"),
            32,
          ),
        });
        if (messageId === undefined) return false;
        yield* noteAbout(
          orgId,
          messageId,
          fresh.map(({ item }) => waitAboutKey(item.id, item.wait)),
        );
        const mark = { orgId, personId: id, eventId: messageId, at, zone: person.zone };
        const facts = fresh.map(({ fact }) => ({ ...fact, handled: null }));
        yield* markTold({ ...mark, facts: facts.slice(0, SHOWN) });
        // Only counted, so one of the next days names them.
        yield* markCounted({ ...mark, facts: facts.slice(SHOWN) });
        return true;
      }),
    );
    if (sent) reminded += fresh.length;
  }
  return reminded;
});
