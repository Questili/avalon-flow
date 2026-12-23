#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import -- a dev CLI that fills one avalon-verify instance.
/**
 * Puts the starter Spaces live in one test company WITHOUT their check, and fills them with their
 * own examples, so their pages can be opened. The product has no such way in: there, only a passed
 * check and an owner's tap publish a Space. Run it with the instance stopped:
 *   avalon-verify down --instance x && node scripts/avalon-verify/engine-seed.ts x && avalon-verify up --instance x
 */
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { layer as sqliteLayer } from "../../packages/shared/src/nodeSqliteClient.ts";
import { playInto } from "../../apps/server/src/avalon/spaceEngine/build/played.ts";
import { defsOf } from "../../apps/server/src/avalon/spaceEngine/build/whole.ts";
import type { Def } from "../../apps/server/src/avalon/spaceEngine/lang.ts";
import { starterSources } from "../../apps/server/src/avalon/spaceEngine/starters/starters.ts";
import { makeSqlSpaceStore } from "../../apps/server/src/avalon/spaceEngine/store/SqlSpaceStore.ts";
import { personIdOf } from "./actors.ts";
import { instanceOf, ORG } from "./instance.ts";

const HOME = "INR";
const ROLES: ReadonlyArray<readonly [person: string, space: string, role: string]> = [
  ["zoya", "tasks", "team"],
  ["zoya", "projects", "team"],
  ["arjun", "deals", "sales"],
];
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

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`PRAGMA foreign_keys = ON`;
  yield* sql`PRAGMA busy_timeout = 5000`;
  const store = yield* makeSqlSpaceStore({
    moment: () => Effect.succeed("2026-12-22T10:00"),
    home: () => Effect.succeed(HOME),
  });
  const by = people.rhea!;
  const sources = starterSources();
  const done = yield* store.publish(ORG, {
    sources,
    over: (yield* store.company(ORG)).definition,
    checkId: "unchecked-test-seed",
    by,
  });
  if (!done.ok) return yield* Effect.die(new Error(done.say));
  for (const def of defsOf(sources).values()) {
    const example = withPeople({ ...def, kinds: {} } as Def);
    yield* playInto(store, ORG, { ...def, examples: example.examples ?? [] }, HOME);
  }
  const { c } = yield* store.company(ORG);
  for (const [person, space, role] of ROLES) {
    if (c.roles[role] === undefined) return yield* Effect.die(new Error(`no role "${role}"`));
    yield* store.setRoles(ORG, { space, person: personIdOf(instance, person), roles: [role], by });
  }
  const counts: string[] = [];
  for (const kind of Object.keys(c.kinds)) {
    const found = yield* store.list(ORG, { id: by, owner: true, roles: [] }, { kind, size: 1 });
    counts.push(`${kind} ${found?.count ?? 0}`);
  }
  return `live: ${sources.map((one) => one.space).join(", ")}\nrecords: ${counts.join(", ")}`;
});
const said = await Effect.runPromise(
  seed.pipe(
    Effect.provide(sqliteLayer({ filename: NodePath.join(instance.userdata, "statev2.sqlite") })),
  ),
);
process.stdout.write(`${said}\n`);
