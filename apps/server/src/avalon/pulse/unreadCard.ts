import { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { shortHash } from "../shortHash.ts";
import { whoFor } from "../spaceEngine/service/chatRefs.ts";
import { rightsOf } from "../spaceEngine/service/rights.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { peopleNames } from "../spaceEngine/store/titles.ts";
import { givenBy, whoFields } from "../spaceEngine/triggers/lateAgent.ts";
import {
  dueClock,
  EVERYTHING,
  readSpaceWaits,
  readWaitHolders,
  type SpaceWaitItem,
} from "../spaceEngine/waits/query.ts";
import { reminderLine } from "../spaceEngine/waits/remind.ts";
import { mayTellNow, reachable } from "../spaceEngine/waits/tell.ts";
import { personHoldNow } from "../triggers/quietHold.ts";
import { textLocale } from "../work/companyProfile.ts";
import { timeIn } from "../work/money.ts";
import { noticeHolder } from "./holderNotice.ts";
import type { SenseContext } from "./senses/shared.ts";
import { stoppedFor, type Unread, workdayOf } from "./unread.ts";

/** Names, in `avalon_pulse_told`, that someone was told `person` isn't reading about this wait. */
const toldKey = (person: string, { id, wait, by }: SpaceWaitItem) =>
  `unread:${person}:${id}:${wait}:${by ?? ""}`;

const SHOWN = 20;
const unreadWords = (name: string, lines: ReadonlyArray<string>) => {
  const one = lines.length === 1;
  return [
    `${name} hasn't read the last two reminders about ${one ? "this" : "these"}, so Avalon Flow stopped sending them:`,
    [
      ...lines.slice(0, SHOWN).map((line) => `- ${line}`),
      ...(lines.length > SHOWN ? [`- and ${lines.length - SHOWN} more`] : []),
    ].join("\n"),
    `Open ${one ? "it" : "one"} to give it to someone else, set a new date or drop it, or say here what you want done. ${one ? "Its date stays as it is" : "Their dates stay as they are"}, and reminders start again once ${name} is back.`,
  ].join("\n\n");
};

/**
 * What a teammate stopped reading about, said once to whoever can act on it: the person who gave it
 * to them if they may give it to someone else, else the owners. All of it goes in one notice, once
 * the teammate has had a working day with the last reminder. Nobody is told of a record they can't open.
 */
export const tellUnread = Effect.fn("AvalonPulse.tellUnread")(function* (ctx: SenseContext) {
  const { orgId, at, zone, chief } = ctx;
  if (chief === undefined) return 0;
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  const moment = timeIn(at, zone).slice(0, 16);
  const people = yield* reachable(orgId, zone);
  const stopped = new Map<string, Effect.Success<ReturnType<typeof stoppedFor>>>();
  const stoppedOn = Effect.fnUntraced(function* (person: string, item: SpaceWaitItem) {
    const known = stopped.get(person) ?? (yield* stoppedFor(orgId, person, at));
    stopped.set(person, known);
    return known(item.id, item.by ?? item.asked);
  });
  const found: Array<{ person: string; item: SpaceWaitItem; unread: Unread }> = [];
  for (const [person, waiting] of yield* readWaitHolders(orgId, moment)) {
    if (!people.has(person)) continue;
    const known = yield* stoppedFor(orgId, person, at);
    stopped.set(person, known);
    const ids = [...waiting.ids].filter((id) => known(id) !== undefined);
    if (ids.length === 0) continue;
    const workday = yield* workdayOf(orgId, person);
    if (!workday.works(at)) continue;
    for (const item of yield* readSpaceWaits({
      orgId,
      who: EVERYTHING,
      moment,
      on: person,
      withAsked: true,
      kinds: waiting.kinds,
      ids,
    })) {
      const unread = known(item.id, item.by ?? item.asked);
      if (
        unread !== undefined &&
        waiting.waits.has(`${item.id}\0${item.wait}`) &&
        workday.day(at) > workday.day(unread.last)
      )
        found.push({ person, item, unread });
    }
  }
  if (found.length === 0) return 0;

  const { c } = yield* store.company(orgId);
  const locale = yield* textLocale(orgId);
  const owners = [...people.values()].filter((one) => one.owner).map((one) => one.personId);
  const isHere = Effect.fnUntraced(function* (person: AvalonPersonId) {
    return (yield* personHoldNow(orgId, person, at)) !== "away";
  });
  /** The record as `person` may read it, in a line of their own. */
  const lineFor = Effect.fnUntraced(function* (person: AvalonPersonId, item: SpaceWaitItem) {
    const who = yield* whoFor(orgId, person);
    const clock = dueClock({ company: zone, reader: people.get(person)!.zone, at, locale });
    const seen = (yield* readSpaceWaits({ orgId, who, ...clock, ids: [item.id] })).find(
      (one) => one.wait === item.wait,
    );
    return seen && (reminderLine(seen, clock.today, locale) ?? `${seen.title} (${seen.spaceName})`);
  });
  /** Whether `person` may put someone else on this record. */
  const mayGive = Effect.fnUntraced(function* (person: AvalonPersonId, item: SpaceWaitItem) {
    const kind = c.kinds[item.kind];
    const who = yield* whoFor(orgId, person);
    const row = yield* store.record(orgId, who, item.id);
    if (kind === undefined || row === undefined) return false;
    const rights = rightsOf(c, who);
    const on = kind.waits.find((one) => one.name === item.wait)?.who;
    const fields = on === undefined ? [] : whoFields(c, on, false);
    return fields.some(
      (one) =>
        one.kind === kind.name &&
        rights.mayWith(row, "edit") &&
        rights.fills(kind.name, "edit", one.field, row),
    );
  });
  const askOf = Effect.fnUntraced(function* (person: string, item: SpaceWaitItem) {
    const kind = c.kinds[item.kind];
    const giver =
      kind === undefined
        ? undefined
        : (yield* givenBy(orgId, c, kind, item.wait, item.id, person, false))?.by;
    const by = giver === undefined ? undefined : people.get(giver)?.personId;
    if (
      by !== undefined &&
      by !== person &&
      (yield* isHere(by)) &&
      (yield* stoppedOn(by, item)) === undefined &&
      (yield* mayGive(by, item))
    )
      return [by];
    const others = owners.filter((one) => one !== person);
    const here = yield* Effect.filter(others, isHere);
    return here.length > 0 ? here : others;
  });

  const notices = new Map<
    AvalonPersonId,
    Map<string, Array<{ key: string; since: number; line: string }>>
  >();
  for (const { person, item, unread } of found) {
    // Someone else it waits on is still reminded of it.
    const others = item.holders.filter((one) => one !== person && people.has(one));
    const reading = yield* Effect.filter(others, (one) =>
      Effect.map(stoppedOn(one, item), (one) => one === undefined),
    );
    if (reading.length > 0) continue;
    const key = toldKey(person, item);
    const told = new Set(
      (yield* sql<{ by: string }>`SELECT person_id AS by FROM avalon_pulse_told
        WHERE org_id = ${orgId} AND fact_key = ${key} AND sig = ${String(unread.since)}
          AND person_id IN ${sql.in([...people.keys()])}`).map((row) => row.by),
    );
    const asked = yield* askOf(person, item);
    // Said already, to someone who could act on it then.
    if ([...told].some((one) => !asked.some((to) => to === one))) continue;
    for (const to of asked) {
      if (told.has(to) || !(yield* mayTellNow(orgId, people.get(to)!, at))) continue;
      const line = yield* lineFor(to, item);
      if (line === undefined) continue;
      const theirs = notices.get(to) ?? new Map();
      notices.set(to, theirs);
      theirs.set(person, [...(theirs.get(person) ?? []), { key, since: unread.since, line }]);
    }
  }

  let sent = 0;
  const names = yield* peopleNames(orgId, [...new Set(found.map((one) => one.person))]);
  for (const [to, about] of notices) {
    const all = [...about.values()].flat();
    const messageId = yield* noticeHolder({
      orgId,
      personId: to,
      agentId: chief,
      body: [...about]
        .map(([person, things]) =>
          unreadWords(
            names.get(person) ?? "Someone",
            things.map((one) => one.line),
          ),
        )
        .join("\n\n"),
      key: shortHash(
        [orgId, to, ...all.map((one) => `${one.key}:${one.since}`).toSorted()].join("\0"),
        32,
      ),
    });
    if (messageId === undefined) continue;
    for (const { key, since } of all)
      yield* sql`INSERT INTO avalon_pulse_told (org_id, person_id, fact_key, event_id, sig, told_at)
        VALUES (${orgId}, ${to}, ${key}, ${messageId}, ${String(since)}, ${at})
        ON CONFLICT DO NOTHING`;
    sent += 1;
  }
  return sent;
});
