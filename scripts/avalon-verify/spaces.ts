// oxlint-disable effecttsgo/node-builtin-import -- a dev CLI writing into one avalon-verify instance.
/**
 * Puts the starter Spaces live in one test company WITHOUT their check. The product has no such
 * way in: there, only a passed check and an owner's tap publish a Space. A running server reads
 * the new definition on its next call.
 */
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { layer as sqliteLayer } from "../../packages/shared/src/nodeSqliteClient.ts";
import { starterSources } from "../../apps/server/src/avalon/spaceEngine/starters/starters.ts";
import { makeSqlSpaceStore } from "../../apps/server/src/avalon/spaceEngine/store/SqlSpaceStore.ts";
import type { SpaceStore } from "../../apps/server/src/avalon/spaceEngine/types.ts";
import { type Instance, ORG } from "./instance.ts";

export const HOME = "INR";

export type SpaceRole = readonly [person: string, space: string, role: string];

export const liveStarters = Effect.fn("AvalonVerify.liveStarters")(function* (
  store: SpaceStore,
  by: string,
  roles: ReadonlyArray<SpaceRole>,
) {
  const sources = starterSources();
  const company = yield* store.company(ORG);
  const done = yield* store.publish(ORG, {
    sources: [...company.sources, ...sources],
    over: company.definition,
    checkId: "unchecked-test-seed",
    by,
  });
  if (!done.ok) return yield* Effect.die(new Error(done.say));
  const { c } = yield* store.company(ORG);
  for (const [person, space, role] of roles) {
    if (c.roles[role] === undefined) return yield* Effect.die(new Error(`no role "${role}"`));
    yield* store.setRoles(ORG, { space, person, roles: [role], by });
  }
  return sources;
});

/** Runs `use` with the instance's own Space store. */
export const withStore = <A, E>(
  instance: Instance,
  now: string,
  use: (store: SpaceStore) => Effect.Effect<A, E, SqlClient.SqlClient>,
): Promise<A> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`PRAGMA foreign_keys = ON`;
      yield* sql`PRAGMA busy_timeout = 5000`;
      return yield* use(
        yield* makeSqlSpaceStore({
          moment: () => Effect.succeed(now),
          home: () => Effect.succeed(HOME),
        }),
      );
    }).pipe(
      Effect.provide(sqliteLayer({ filename: NodePath.join(instance.userdata, "statev2.sqlite") })),
    ),
  );
