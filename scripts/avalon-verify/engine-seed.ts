#!/usr/bin/env node
/**
 * Puts the starter Spaces live in one test company and fills them with their own examples, so
 * their pages can be opened. For an `empty` company: `lifecycle` has them live already, with its
 * own records. Run it with the instance stopped:
 *   avalon-verify down --instance x && node scripts/avalon-verify/engine-seed.ts x && avalon-verify up --instance x
 */
import * as Effect from "effect/Effect";

import { playInto } from "../../apps/server/src/avalon/spaceEngine/build/played.ts";
import { defsOf } from "../../apps/server/src/avalon/spaceEngine/build/whole.ts";
import type { Def } from "../../apps/server/src/avalon/spaceEngine/lang.ts";
import type { SpaceStore } from "../../apps/server/src/avalon/spaceEngine/types.ts";
import { personIdOf } from "./actors.ts";
import { instanceOf, ORG } from "./instance.ts";
import { HOME, liveStarters, withStore } from "./spaces.ts";

const [name] = process.argv.slice(2);
if (name === undefined) throw new Error("engine-seed needs an instance name");
const instance = instanceOf(name);
const people: Readonly<Record<string, string>> = Object.fromEntries(
  [
    ["rhea", "owner"],
    ["ana", "arjun"],
    ["meera", "meera"],
    ["dev", "dev"],
    ["zoya", "zoya"],
    ["arjun", "arjun"],
  ].map(([said, person]) => [said!, personIdOf(instance, person!)]),
);
/** The examples name made-up people; the pages need ones this company has. */
const withPeople = (def: Def): Def =>
  JSON.parse(JSON.stringify(def), (_key, value: unknown) =>
    typeof value === "string" ? (people[value] ?? value) : value,
  ) as Def;

const fill = Effect.fnUntraced(function* (store: SpaceStore) {
  const by = people.rhea!;
  const sources = yield* liveStarters(store, by, [
    [people.zoya!, "tasks", "team"],
    [people.zoya!, "projects", "team"],
    [people.arjun!, "deals", "sales"],
  ]);
  for (const def of defsOf(sources).values()) {
    const example = withPeople({ ...def, kinds: {} } as Def);
    yield* playInto(store, ORG, { ...def, examples: example.examples ?? [] }, HOME);
  }
  const { c } = yield* store.company(ORG);
  const counts: string[] = [];
  for (const kind of Object.keys(c.kinds)) {
    const found = yield* store.list(ORG, { id: by, owner: true, roles: [] }, { kind, size: 1 });
    counts.push(`${kind} ${found?.count ?? 0}`);
  }
  return `live: ${sources.map((one) => one.space).join(", ")}\nrecords: ${counts.join(", ")}`;
});
process.stdout.write(`${await withStore(instance, "2026-12-22T10:00", fill)}\n`);
