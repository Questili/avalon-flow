import type { KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { markTold } from "../../pulse/told.ts";
import { timeIn } from "../../work/money.ts";
import { spaceWaitSenses } from "../brief/brief.ts";
import { spaceStore } from "../service/SpaceRecords.ts";
import { sweepDone } from "../waits/done.ts";
import { waitFact } from "../waits/facts.ts";
import { readSpaceWaits, readWaitHolders } from "../waits/query.ts";
import { reachable } from "../waits/tell.ts";

/**
 * The first look for what is due must not tell people about years of finished work, nor remind them
 * of what was already late: the old app did. What becomes due from now on reminds as usual.
 */
export const startQuietly = Effect.fn("SpaceMovein.startQuietly")(function* (input: {
  readonly orgId: KinOrgId;
  readonly now: number;
  readonly zone: string;
  readonly moment: string;
}) {
  const { orgId, now: at, zone } = input;
  const people = yield* reachable(orgId, zone);
  // With nobody to carry it, this first look only notes what is open.
  yield* sweepDone({ orgId, at, companyMoment: input.moment, people, by: undefined });
  const store = yield* spaceStore();
  const told = { orgId, eventId: "movein", at };
  let late = 0;
  for (const [id, kinds] of yield* readWaitHolders(orgId, input.moment)) {
    const person = people.get(id);
    if (person === undefined) continue;
    const moment = timeIn(at, person.zone).slice(0, 16);
    const waits = yield* readSpaceWaits({
      orgId,
      who: yield* store.who(orgId, { id, owner: person.owner }),
      moment,
      on: id,
      dueBy: moment.slice(0, 10),
      kinds,
    });
    const facts = waits.flatMap((item) =>
      item.state === "late" ? [{ ...waitFact(item, at, person.zone, ""), handled: null }] : [],
    );
    yield* markTold({ ...told, personId: id, zone: person.zone, facts });
    late += facts.length;
  }
  // Owners hear about everyone's late work in check-ins.
  const facts = (yield* spaceWaitSenses({
    orgId,
    at,
    zone,
    chief: undefined,
    finance: undefined,
    tech: undefined,
    liveAgents: new Set(),
  })).flatMap((fact) => (fact.key.includes(":soon=") ? [] : [{ ...fact, handled: null }]));
  for (const person of people.values())
    if (person.owner) yield* markTold({ ...told, personId: person.personId, zone, facts });
  return late;
});
