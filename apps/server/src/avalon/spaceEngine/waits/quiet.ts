import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";

import { markTold, SHELL_QUIET_EVENT_PREFIX } from "../../pulse/told.ts";
import { textLocale } from "../../work/companyProfile.ts";
import { spaceWaitSenses } from "../brief/brief.ts";
import { readWaitHolders } from "./query.ts";
import { dueFor } from "./remind.ts";
import { reachable } from "./tell.ts";

/**
 * Counts what is late already, and what is due that they `heard` of, as told for reminders, morning
 * pages and check-ins, though nothing was said: it came from somewhere else that did. What becomes
 * due from now on reminds as usual.
 */
export const quietLate = Effect.fn("SpaceWaits.quietLate")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly now: number;
  readonly zone: string;
  readonly moment: string;
  /** What brought it, as the marks say. */
  readonly by: string;
  /** Only these records; every one of the company's without it. */
  readonly records?: ReadonlySet<string>;
  /** Whether this person was told already that this record is due, by what it came from. */
  readonly heard?: (person: string, id: string, state: string, zone: string) => boolean;
}) {
  const { orgId, now: at, zone, records, heard = () => false } = input;
  const people = yield* reachable(orgId, zone);
  const told = { orgId, eventId: `${SHELL_QUIET_EVENT_PREFIX}${input.by}`, at };
  const locale = yield* textLocale(orgId);
  let late = 0;
  for (const [id, all] of yield* readWaitHolders(orgId, input.moment)) {
    const person = people.get(id);
    const waiting =
      records === undefined
        ? all
        : { ...all, ids: new Set([...all.ids].filter((one) => records.has(one))) };
    if (person === undefined || waiting.ids.size === 0) continue;
    const look = { orgId, at, companyZone: zone, person, waiting, locale };
    const due = (yield* dueFor(look)).filter(
      ({ item }) =>
        item.state === "late" ||
        item.asked !== undefined ||
        heard(id, item.id, item.state, person.zone),
    );
    const facts = due.map(({ fact }) => ({ ...fact, handled: null }));
    yield* markTold({ ...told, personId: id, zone: person.zone, facts });
    late += due.filter(({ item }) => item.state === "late").length;
  }
  // Owners hear of everyone's in check-ins, on the company's clock.
  const senses = yield* spaceWaitSenses({ orgId, at, zone }, records);
  for (const person of people.values()) {
    if (!person.owner) continue;
    const facts = senses.flatMap((fact) =>
      fact.key.includes(":soon=") && !heard(person.personId, fact.subject.key, "today", zone)
        ? []
        : [{ ...fact, handled: null }],
    );
    yield* markTold({ ...told, personId: person.personId, zone, facts });
  }
  return late;
});
