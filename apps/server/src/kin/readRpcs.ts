import type { KinAccessEnded, KinChatError, KinRefreshes, KinRpcs } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "./chat/KinIdentity.ts";
import { workFailure } from "./work/recordRows.ts";

/**
 * Kin's hot screen reads, served on SQLite's reader pool so a slow screen never holds the one
 * writer. Each read is fresh and sees every commit before it. None may write (a write on a reader
 * fails as readonly); `readRpcs.test.ts` runs each on a database with readers.
 */
const READS = [
  "kin.work.summary",
  "kin.work.list",
  "kin.work.subscribe",
  "kin.pulse.read",
  "kin.pulse.subscribe",
  "kin.money.subscribe",
  // The Money stream's own builders, asked one at a time.
  "kin.work.money",
  "kin.work.cash",
  "kin.work.outlook",
  "kin.work.budgets",
  "kin.work.receipts",
  "kin.work.lists",
  // What a teammate's screens should read again, Money's lists among it.
  "kin.refreshes.subscribe",
  // What Kin keeps watch on, and its log.
  "kin.watches.list",
  "kin.watches.followUps",
  "kin.watches.log",
  // Whether Kin is stopped, and the agents a person may chat with.
  "kin.org.get",
  "kin.leads.list",
  "kin.asks.get",
  "kin.host.statusList",
  // The owner's developer panel.
  "kin.blocks.top",
  "kin.blocks.recent",
  "kin.why.turns",
  "kin.why.health",
  "kin.why.held",
  "kin.why.push",
  "kin.why.chat",
  "kin.why.triggers",
] as const satisfies ReadonlyArray<(typeof KinRpcs)[number]["_tag"]>;
export type KinReadRpc = (typeof READS)[number];
export const KIN_READ_RPCS: ReadonlySet<string> = new Set(READS);

// `readOnly` marks the context it runs in; taken alone, the mark covers a stream's every pull.
const readerMark = NodeSqliteClient.readOnly(Effect.context<never>()).pipe(
  Effect.updateContext((_: Context.Context<never>) => Context.empty()),
);

/** `NodeSqliteClient.readOnly` for a whole stream: its first read and every one a change starts. */
export const readOnlyStream = <A, E, R>(stream: Stream.Stream<A, E, R>) =>
  Stream.unwrap(Effect.map(readerMark, (mark) => Stream.provideContext(stream, mark)));

/**
 * The viewer was authenticated when the stream opened. Recheck their membership before
 * delivering its first refresh or a refresh that moves People. Filtered refreshes can omit that
 * revision, so they always recheck.
 */
export const finishRefreshesOnAccessEnded = <E, R>(
  viewer: PersonIdentity,
  refreshes: Stream.Stream<KinRefreshes, E, R>,
) =>
  Stream.suspend(() => {
    let people: number | undefined;
    return refreshes.pipe(
      Stream.mapEffect(
        Effect.fn("KinReadRpcs.checkMembership")(function* (
          refresh: KinRefreshes,
        ): Effect.fn.Return<KinRefreshes | KinAccessEnded, KinChatError, SqlClient.SqlClient> {
          if (refresh.people !== undefined && refresh.people === people) return refresh;
          const sql = yield* SqlClient.SqlClient;
          const active = yield* sql`SELECT 1 FROM kin_people
            WHERE org_id = ${viewer.orgId} AND person_id = ${viewer.personId}
            AND removed_at IS NULL`.pipe(workFailure);
          people = refresh.people;
          return active.length === 0 ? { _tag: "access_ended", orgId: viewer.orgId } : refresh;
        }),
      ),
      Stream.takeUntil((frame) => "_tag" in frame && frame._tag === "access_ended"),
    );
  });
