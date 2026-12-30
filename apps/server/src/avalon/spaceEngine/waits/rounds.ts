import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";

import { ownerLevelPeople } from "../../people/AvalonAccess.ts";
import { timeIn } from "../../work/money.ts";
import { goesByDay } from "../rounds.ts";
import { spaceStore } from "../service/SpaceRecords.ts";
import { yaml } from "../yaml.ts";
import { readRounds } from "./query.ts";

const repeatsIn = (body: string, kind: string) =>
  JSON.stringify(
    (yaml(body) as { kinds?: Record<string, { repeats?: unknown }> }).kinds?.[kind]?.repeats,
  );

type Looked = { readonly stamp: string; readonly seen: Set<string> };
const looked = new Map<string, Looked>();

/**
 * Adds what this day brings: the next of each repeating record whose `when` goes by the day and has come
 * to be so. It is done by the owner who published the Space, or by another once they are none.
 */
export const sweepRounds = Effect.fn("SpaceWaits.sweepRounds")(function* (
  orgId: AvalonOrgId,
  zone: string,
  moment: string,
) {
  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  const kinds = Object.values(company.c.kinds).filter(
    (kind) => goesByDay(kind) && !company.paused.has(kind.space),
  );
  if (kinds.length === 0) return 0;
  // One that stays as it is, or is refused, isn't asked again until it changes or another day comes.
  const stamp = `${company.definition} ${moment.slice(0, 10)}`;
  const had = looked.get(orgId);
  const { seen } = had?.stamp === stamp ? had : { seen: new Set<string>() };
  looked.set(orgId, { stamp, seen });
  const owners = yield* ownerLevelPeople(orgId);
  let made = 0;
  for (const kind of kinds) {
    const due = (yield* readRounds(orgId, moment, kind)).filter(
      ({ id, rev }) => !seen.has(`${id} ${rev}`),
    );
    if (due.length === 0) continue;
    const versions = yield* store.versions(orgId, kind.space);
    const [live] = versions;
    const id = live !== undefined && owners.has(live.by) ? live.by : [...owners][0];
    if (live === undefined || id === undefined) continue;
    const said = repeatsIn(live.body, kind.name);
    const other = versions.findIndex(({ body }) => repeatsIn(body, kind.name) !== said);
    const first = versions[(other === -1 ? versions.length : other) - 1]!;
    const added = yield* store.rounds(
      orgId,
      { id, owner: true, roles: [] },
      {
        via: "repeats",
        ids: due.map((one) => one.id),
        since: timeIn(first.at, zone).slice(0, 16),
      },
    );
    for (const one of due) seen.add(`${one.id} ${one.rev}`);
    made += added.length;
  }
  return made;
});
