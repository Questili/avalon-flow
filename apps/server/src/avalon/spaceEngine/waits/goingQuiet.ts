import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { listed } from "../build/words.ts";
import type { C } from "../lang.ts";
import { hasPromises } from "../promises/builtIn.ts";
import { spaceStore } from "../service/SpaceRecords.ts";
import type { Company } from "../types.ts";
import {
  EVERYTHING,
  inOnePicture,
  readKeptEntries,
  readSpaceWaits,
  roomFor,
  rowsOver,
  type SpaceWaitItem,
} from "./query.ts";

/** Open records whose reminders stop: how many, and the first few by name, for owners only. */
export interface GoingQuiet {
  readonly count: number;
  readonly first: ReadonlyArray<string>;
  /** Promises and dates goes on reminding of them. */
  readonly goesOn?: true;
}
const NAMED = 3;

/** An owner's choice never waits on this: unreadable, the card says nothing of it. */
const orUnsaid = Effect.catchCause((cause) =>
  Effect.logWarning("Avalon couldn't count what goes quiet", { cause }).pipe(Effect.as(undefined)),
);
const now = Effect.fnUntraced(function* (orgId: string) {
  const zone = yield* ownerZone(AvalonOrgId.make(orgId));
  return timeIn(yield* Clock.currentTimeMillis, zone).slice(0, 16);
});

/** Each record once, what is due first in front. One that lacks its day is asked of nobody yet. */
const counted = (items: ReadonlyArray<SpaceWaitItem>): GoingQuiet | undefined => {
  const byId = new Map(
    items
      .filter((item) => item.state !== "undated")
      .toSorted((a, b) => ((a.by ?? "~") < (b.by ?? "~") ? 1 : -1))
      .map((item) => [item.id, item.title]),
  );
  if (byId.size === 0) return undefined;
  return { count: byId.size, first: [...byId.values()].toReversed().slice(0, NAMED) };
};

const onward = (company: Company) => (hasPromises(company) ? { goesOn: true as const } : {});

const isSame = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);

/** What is open in one Space, on or paused: what goes quiet with it. */
export const quietWith = Effect.fn("SpaceWaits.quietWith")(function* (
  orgId: string,
  space: string,
) {
  const company = yield* (yield* spaceStore()).company(orgId);
  const { c } = company;
  const kinds = new Set(
    Object.values(c.kinds).flatMap((kind) => (kind.space === space ? [kind.name] : [])),
  );
  const moment = yield* now(orgId);
  const open = yield* readSpaceWaits({ orgId, who: EVERYTHING, moment, kinds, evenPaused: true });
  if (!company.paused.has(space)) {
    const quiet = counted(open);
    return quiet && { ...quiet, ...onward(company) };
  }
  // Paused, what went on from Promises and dates can still be let go as it is put away.
  const kept = new Set((yield* readKeptEntries(orgId, moment)).map((one) => one.record));
  const goingOn = counted(open.filter((item) => kept.has(item.id)));
  return goingOn ? { ...goingOn, ...onward(company) } : counted(open);
}, orUnsaid);

/**
 * What waits on someone now, or by a day, and wouldn't once `after` is live. `sure` is false when a
 * record can't be read by the new words before they are live: a detail or a stage it hasn't got yet.
 */
export const quietUnder = Effect.fn("SpaceWaits.quietUnder")(function* (orgId: string, after: C) {
  const store = yield* spaceStore();
  const moment = yield* now(orgId);
  return yield* inOnePicture(
    Effect.gen(function* () {
      const room = yield* roomFor(orgId, store);
      const changed = Object.values(room.c.kinds).filter(
        (kind) => kind.waits.length > 0 && !isSame(kind.d, after.kinds[kind.name]?.d),
      );
      if (changed.length === 0) return undefined;
      const had = yield* readSpaceWaits({
        orgId,
        who: EVERYTHING,
        moment,
        kinds: new Set(changed.map((kind) => kind.name)),
      });
      let sure = true;
      const lost: Array<SpaceWaitItem> = [];
      for (const [name, items] of Map.groupBy(had, (item) => item.kind)) {
        const next = after.kinds[name];
        const still = new Map<string, boolean>();
        let isRead = true;
        if (next?.done !== undefined)
          for (const wait of next.waits) {
            // A formula over what isn't stored yet throws where the statement is written.
            const read = yield* Effect.suspend(() =>
              rowsOver({ ...room, c: after }, EVERYTHING, moment, next, wait, {
                ids: [...new Set(items.map((item) => item.id))],
              }),
            ).pipe(Effect.exit);
            if (Exit.isFailure(read)) isRead = false;
            else
              for (const { id, due } of read.value.rows)
                still.set(id, still.get(id) === true || due !== null);
          }
        const gone = items.filter(
          ({ id, by }) => !still.has(id) || (by !== null && still.get(id) === false),
        );
        if (gone.length === 0) continue;
        if (next !== undefined && (!isRead || !isSame(next.stages, room.c.kinds[name]!.stages)))
          sure = false;
        lost.push(...gone);
      }
      const quiet = counted(lost);
      return quiet && { ...quiet, ...onward(room.company), sure };
    }),
    orgId,
  );
}, orUnsaid);

/** "Reminders stop for 5 open things: Tripod, Lens, Light and 2 more.", or where they go on. */
export const quietSays = ({ count, first, goesOn }: GoingQuiet, sure = true) => {
  const more = count - first.length;
  const names = listed([...first, ...(more > 0 ? [`${more} more`] : [])]);
  const things = count === 1 ? "1 open thing" : `${count} open things`;
  if (goesOn) return `Reminders go on from Promises and dates for ${things}: ${names}.`;
  return `Reminders ${sure ? "stop" : "may stop"} for ${things}: ${names}.`;
};

/** Both readers, as Building is given them. */
export interface Quiet {
  readonly with: (orgId: string, space: string) => Effect.Effect<GoingQuiet | undefined>;
  readonly under: (
    orgId: string,
    after: C,
  ) => Effect.Effect<(GoingQuiet & { readonly sure: boolean }) | undefined>;
}
