import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

/** An owner's tap on an earlier version, over the one they saw live. */
type Tap = {
  readonly orgId: string;
  readonly space: string;
  readonly version: number;
  readonly over: number;
};
type Kept = Pick<Tap, "version" | "over"> & {
  /** What stood in the way. Null when it began and nothing says how it ended. */
  readonly say: string | null;
};

/**
 * The last going back of each Space, until it is live. It can outlast the owner's screen and the
 * app itself, so what became of it is kept for whichever owner looks next.
 */
export interface GoingBacks {
  readonly began: (tap: Tap) => Effect.Effect<void, SqlError.SqlError>;
  readonly ended: (tap: Tap, say: string | undefined) => Effect.Effect<void, SqlError.SqlError>;
  readonly last: (
    orgId: string,
    space: string,
  ) => Effect.Effect<Kept | undefined, SqlError.SqlError>;
  /** Owners' open screens hear it at each start and end, whether or not anything went live. */
  readonly tell: (orgId: string) => Effect.Effect<void>;
  /** The company of each one, as it begins and ends. */
  readonly moved: Stream.Stream<string>;
}

/** Nobody acts on an older one, and the records it speaks of have moved on. */
const KEPT_MS = 7 * 24 * 60 * 60 * 1000;

export const sqlGoingBacks = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const moved = yield* PubSub.unbounded<string>();
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_going_back (
    org_id TEXT NOT NULL,
    space TEXT NOT NULL,
    version INTEGER NOT NULL,
    over INTEGER NOT NULL,
    at INTEGER NOT NULL,
    say TEXT,
    PRIMARY KEY (org_id, space)
  ) STRICT, WITHOUT ROWID`;
  return {
    began: Effect.fn("GoingBacks.began")(function* ({ orgId, space, version, over }) {
      const at = yield* Clock.currentTimeMillis;
      yield* sql`INSERT OR REPLACE INTO avalon_engine_going_back (org_id, space, version, over, at)
        VALUES (${orgId}, ${space}, ${version}, ${over}, ${at})`;
    }),
    ended: Effect.fn("GoingBacks.ended")(function* ({ orgId, space }, say) {
      yield* say === undefined
        ? sql`DELETE FROM avalon_engine_going_back WHERE org_id = ${orgId} AND space = ${space}`
        : sql`UPDATE avalon_engine_going_back SET say = ${say}
            WHERE org_id = ${orgId} AND space = ${space}`;
    }),
    last: Effect.fn("GoingBacks.last")(function* (orgId, space) {
      const since = (yield* Clock.currentTimeMillis) - KEPT_MS;
      const [row] = yield* sql<Kept>`SELECT version, over, say FROM avalon_engine_going_back
        WHERE org_id = ${orgId} AND space = ${space} AND at > ${since}`;
      return row;
    }),
    tell: (orgId) => Effect.asVoid(PubSub.publish(moved, orgId)),
    moved: Stream.fromPubSub(moved),
  } satisfies GoingBacks;
});
