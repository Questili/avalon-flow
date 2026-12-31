import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { ownerLevelPeople } from "../../people/AvalonAccess.ts";
import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { compileSources } from "../company.ts";
import { kindOfId } from "../engine.ts";
import { PRIVATE } from "../service/shapes.ts";
import { spaceStore } from "../service/SpaceRecords.ts";
import type { Cmd, Company, Source, Who } from "../types.ts";
import {
  EVERYTHING,
  readDone,
  readKeptEntries,
  readSpaceWaits,
  type SpaceWaitItem,
} from "../waits/query.ts";
import { hasPromises, PROMISES } from "./builtIn.ts";

const VIA = "promises";
/** As many as go in with one write. */
const AT_ONCE = 200;

const nowIn = Effect.fnUntraced(function* (orgId: string) {
  const zone = yield* ownerZone(AvalonOrgId.make(orgId));
  return timeIn(yield* Clock.currentTimeMillis, zone).slice(0, 16);
});

/** The kinds whose reminders a change could end: of one Space, or of whatever reads differently. */
const touchedKinds = (
  { c }: Company,
  change: { readonly space: string } | { readonly sources: ReadonlyArray<Source> },
) => {
  const after = "sources" in change ? compileSources(change.sources, true).c : undefined;
  return new Set(
    Object.values(c.kinds).flatMap((kind) =>
      kind.waits.length > 0 &&
      kind.name !== PROMISES &&
      ("space" in change
        ? kind.space === change.space
        : JSON.stringify(kind.d) !== JSON.stringify(after!.kinds[kind.name]?.d))
        ? [kind.name]
        : [],
    ),
  );
};

/** One entry for each record, by whoever looked after it, in words they could read before. */
const entriesFor = Effect.fn("SpacePromises.entries")(function* (
  orgId: string,
  by: string,
  items: ReadonlyArray<SpaceWaitItem>,
) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  const owners = yield* ownerLevelPeople(AvalonOrgId.make(orgId));
  const here = new Set(
    (yield* sql<{ id: string }>`SELECT person_id AS id FROM avalon_people
      WHERE org_id = ${orgId} AND removed_at IS NULL`).map((row) => row.id),
  );
  const entries = [...Map.groupBy(items, (item) => item.id).values()].map((some) => {
    const [first] = some.toSorted((a, b) => ((a.by ?? "~") < (b.by ?? "~") ? -1 : 1));
    const people = [...new Set(some.flatMap((one) => one.holders))].filter((one) => here.has(one));
    const [only, ...others] = people;
    // Asked of several, or of an agent alone, it is the owners' to pass on.
    const holder = only !== undefined && others.length === 0 ? only : by;
    return { item: first!, holder };
  });
  const titles = new Map<string, ReadonlyMap<string, string>>();
  for (const [holder, some] of Map.groupBy(entries, (one) => one.holder))
    titles.set(
      holder,
      yield* store.titles(
        orgId,
        yield* store.who(orgId, { id: holder, owner: owners.has(holder) }),
        some.map(({ item }) => item.id),
      ),
    );
  return entries.map(({ item, holder }): Cmd => {
    const title = titles.get(holder)?.get(item.id)?.trim();
    return {
      do: "add",
      kind: PROMISES,
      with: {
        what: title === undefined || title === "" || title === PRIVATE ? item.kindLabel : title,
        sort: "other",
        holder,
        record: item.id,
        ...(item.by === null ? {} : { due: item.by }),
      },
    };
  });
});

/**
 * Makes a change that could end reminders, and puts whatever is still open and no longer asked for
 * into Promises and dates, so it goes on being asked for. Let go instead, what was kept there about
 * the same records is called off. Both are saved, or neither.
 */
export const keepingOn = Effect.fn("SpacePromises.keepingOn")(function* <A, E, R>(
  orgId: string,
  by: string,
  change: { readonly space: string } | { readonly sources: ReadonlyArray<Source> },
  make: Effect.Effect<A, E, R>,
  isDone: (made: A) => boolean,
  letGo = false,
) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  const kinds = hasPromises(company) ? touchedKinds(company, change) : new Set<string>();
  if (kinds.size === 0) return yield* make;
  const moment = yield* nowIn(orgId);
  const open = (some: ReadonlySet<string>) =>
    Effect.map(readSpaceWaits({ orgId, who: EVERYTHING, moment, kinds: some }), (items) =>
      items.filter((item) => item.state !== "undated"),
    );
  if (!letGo && (yield* open(kinds)).length === 0) return yield* make;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const before = letGo ? [] : yield* open(kinds);
      const entries = yield* readKeptEntries(orgId, moment);
      const made = yield* make;
      if (!isDone(made)) return made;
      const owners = yield* ownerLevelPeople(AvalonOrgId.make(orgId));
      const id = owners.has(by) ? by : [...owners][0];
      if (id === undefined) return made;
      const still = new Set((yield* open(kinds)).map((item) => item.id));
      const kept = new Set(entries.map((one) => one.record));
      const commands: ReadonlyArray<Cmd> = letGo
        ? entries
            .filter(({ record }) => kinds.has(kindOfId(record)) && !still.has(record))
            .map((one) => ({ do: "move", id: one.id, by: "call_off" }))
        : yield* entriesFor(
            orgId,
            id,
            before.filter((item) => !still.has(item.id) && !kept.has(item.id)),
          );
      // Pausing again is another request, though the definition is the same.
      const { seq } = yield* store.company(orgId);
      for (let at = 0; at < commands.length; at += AT_ONCE) {
        const done = yield* store.act(
          orgId,
          { id, owner: true, roles: [] },
          {
            requestId: `keep-on:${seq}:${at}`,
            via: VIA,
            commands: commands.slice(at, at + AT_ONCE),
          },
        );
        // Never in silence: the change is undone, and an owner can let its reminders go instead.
        if (!("ok" in done))
          return yield* Effect.die(new Error("What is still due couldn't be kept on the list."));
      }
      return made;
    }),
  );
});

/** Finishes each entry whose own record is finished, so nothing is asked for twice or for ever. */
export const settleKept = Effect.fn("SpacePromises.settle")(function* (
  orgId: AvalonOrgId,
  moment: string,
) {
  const entries = yield* readKeptEntries(orgId, moment);
  if (entries.length === 0) return 0;
  const store = yield* spaceStore();
  const [owner] = yield* ownerLevelPeople(orgId);
  if (owner === undefined) return 0;
  const who: Who = { id: owner, owner: true, roles: [] };
  let settled = 0;
  for (const [kind, some] of Map.groupBy(entries, (one) => kindOfId(one.record))) {
    if (kind === PROMISES) continue;
    const ids = [...new Set(some.map((one) => one.record))];
    const done = yield* readDone({ orgId, who: EVERYTHING, moment, kind, ids });
    for (const { id, record } of some) {
      if (!done.has(record)) continue;
      const row = yield* store.record(orgId, who, id);
      if (row === undefined) continue;
      const said = yield* store.act(orgId, who, {
        requestId: `settled:${id}:${row.rev}`,
        via: VIA,
        commands: [{ do: "move", id, by: "finish" }],
      });
      if ("ok" in said) settled++;
    }
  }
  return settled;
});
