import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { markTold, SHELL_QUIET_EVENT_PREFIX } from "../../pulse/told.ts";
import { textLocale } from "../../work/companyProfile.ts";
import { spaceWaitSenses } from "../brief/brief.ts";
import { sweepDone } from "../waits/done.ts";
import { readWaitHolders } from "../waits/query.ts";
import { dueFor } from "../waits/remind.ts";
import { reachable } from "../waits/tell.ts";

/** Counts as told for reminders, morning pages and check-ins, though nothing was said. */
const BY_THE_MOVE = `${SHELL_QUIET_EVENT_PREFIX}movein`;

/**
 * The first look for what is due must not tell people about years of finished work, nor remind them
 * of what was already late: the old app did. What becomes due from now on reminds as usual.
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
  let late = 0;
  for (const [id, kinds] of yield* readWaitHolders(orgId, input.moment)) {
    const person = people.get(id);
    if (person === undefined) continue;
    const facts = (yield* dueFor({ ...look, person, kinds, locale })).flatMap(({ item, fact }) =>
      item.state === "late" ? [{ ...fact, handled: null }] : [],
    );
    yield* markTold({ ...told, personId: id, zone: person.zone, facts });
    late += facts.length;
  }
  // Owners hear of everyone's in check-ins, on the company's clock.
  const facts = (yield* spaceWaitSenses({ orgId, at, zone })).flatMap((fact) =>
    fact.key.includes(":soon=") ? [] : [{ ...fact, handled: null }],
  );
  for (const person of people.values())
    if (person.owner) yield* markTold({ ...told, personId: person.personId, zone, facts });
  return late;
});
