import {
  type KinBellPage,
  type KinChatError,
  type KinOrgId,
  KinPersonId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { backgroundLoopsEnabled } from "../backgroundLoops.ts";
import { KinRefreshObserver } from "../chat/KinRefreshHub.ts";
import { MINUTE_MS } from "../durations.ts";
import { KinPushSender } from "../push/KinPushSenderService.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { settledAs } from "../spaceEngine/settled.ts";
import { personHoldNow } from "../triggers/quietHold.ts";
import { markBellRead, readBell, unreadBell } from "./bell.ts";

const EVERY = Duration.seconds(5);
/** While records keep changing, how long one look at what still stands covers them. */
const REST_MS = 10_000;

/** The bell's one loop: nothing else tells open screens or devices of what `tell` wrote. */
export class KinBell extends Context.Service<
  KinBell,
  {
    /** Tells open screens what is new or gone, and rings whoever may be rung now. Never fails. */
    readonly tick: Effect.Effect<void>;
    /** One page of what this person was told, newest first, from before `before`. */
    readonly list: (
      orgId: KinOrgId,
      personId: KinPersonId,
      before?: number,
    ) => Effect.Effect<KinBellPage, KinChatError>;
    readonly markRead: (
      orgId: KinOrgId,
      personId: KinPersonId,
      upTo: number,
    ) => Effect.Effect<void, KinChatError>;
  }
>()("t3/kin/bell/KinBell") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const push = yield* KinPushSender;
  const { touch } = yield* KinRefreshObserver;
  const scope = yield* Effect.scope;
  const withSql = Effect.provideService(SqlClient.SqlClient, sql);
  const looks = new Map<
    KinOrgId,
    {
      readonly told: number;
      readonly changed: number;
      readonly at: number;
      /** Null once screens or devices heard of more than the last look saw. */
      readonly stands: string | null;
    }
  >();

  const peopleWith = (orgId: KinOrgId, unrung: boolean) =>
    sql<{ personId: string }>`SELECT DISTINCT person_id AS "personId" FROM kin_bell
      WHERE org_id = ${orgId} AND replaced = 0 AND read_at IS NULL
        ${unrung ? sql`AND ring IS NULL` : sql``}
      ORDER BY person_id`.pipe(
      Effect.map((rows) => rows.map((row) => KinPersonId.make(row.personId))),
    );

  /** One push for all that waited for this person, or only what can't wait while they are away. */
  const ring = Effect.fn("KinBell.ring")(function* (orgId: KinOrgId, personId: KinPersonId) {
    const held = (yield* personHoldNow(orgId, personId)) !== undefined;
    const waiting = yield* sql<{ seq: number }>`SELECT seq FROM kin_bell
      WHERE org_id = ${orgId} AND person_id = ${personId} AND replaced = 0 AND read_at IS NULL
        AND ring IS NULL ${held ? sql`AND urgent = 1` : sql``}
      ORDER BY seq DESC`;
    const [newest] = waiting;
    if (newest === undefined) return;
    yield* sql`UPDATE kin_bell SET ring = ${newest.seq}
      WHERE org_id = ${orgId} AND person_id = ${personId}
        AND seq IN ${sql.in(waiting.map((one) => one.seq))}`;
    yield* push.notify({ _tag: "bell", orgId, personId, ring: newest.seq });
  });

  /** A record that goes takes its lines with it, read or not, on screens that are open now. */
  const follow = Effect.fn("KinBell.follow")(function* (orgId: KinOrgId, after: number) {
    const store = yield* spaceStore();
    let seen = after;
    yield* store.changes(orgId, after).pipe(
      Stream.runForEach(({ seq }) =>
        Effect.gen(function* () {
          const gone = yield* sql`SELECT 1 FROM kin_engine_changes
            WHERE org_id = ${orgId} AND seq > ${seen} AND op = 'reverse' LIMIT 1`;
          seen = Math.max(seen, seq);
          if (gone.length > 0) yield* touch(orgId, "bell");
        }),
      ),
    );
  }, withSql);

  const tickOrg = Effect.fn("KinBell.tickOrg")(function* (orgId: KinOrgId, told: number) {
    const now = yield* Clock.currentTimeMillis;
    const before = looks.get(orgId);
    const [last] = yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) AS seq
      FROM kin_engine_changes WHERE org_id = ${orgId}`;
    const changed = last?.seq ?? 0;
    for (const personId of yield* peopleWith(orgId, true)) yield* ring(orgId, personId);
    if (before === undefined)
      yield* follow(orgId, changed).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Kin's bell stopped hearing of records", { orgId, cause }),
        ),
        Effect.forkIn(scope),
      );
    // The first look too: what it finds may be the first this company was ever told.
    if (before?.told !== told) yield* touch(orgId, "bell");
    const rest = before === undefined ? 0 : now - before.at;
    // A day that ends or a role taken away also changes what stands, with no record changed.
    if (
      before !== undefined &&
      rest >= 0 &&
      rest < (before.changed === changed && before.told === told ? MINUTE_MS : REST_MS)
    ) {
      looks.set(orgId, { ...before, told, stands: before.told === told ? before.stands : null });
      return;
    }
    const stand: Array<string> = [];
    for (const personId of yield* peopleWith(orgId, false))
      stand.push(...(yield* unreadBell(orgId, personId)).map((one) => `${one.seq} ${one.line}`));
    const stands = stand.join("\n");
    looks.set(orgId, { told, changed, at: now, stands });
    if (before === undefined || before.stands === stands) return;
    yield* touch(orgId, "bell");
    yield* push.settle(orgId, { kinds: ["b"] });
  }, withSql);

  const tick = Effect.gen(function* () {
    // The host's own loop over every company it holds.
    const orgs = yield* sql<{ orgId: KinOrgId; told: number }>`SELECT org_id AS "orgId",
        MAX(seq) AS told FROM kin_bell GROUP BY org_id ORDER BY org_id`;
    for (const { orgId, told } of orgs)
      yield* tickOrg(orgId, told).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Kin's bell couldn't look at a company", { orgId, cause }),
        ),
      );
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("Kin's bell couldn't look", { cause })),
    Effect.withSpan("KinBell.tick"),
  );

  const list = Effect.fn("KinBell.list")(
    (orgId: KinOrgId, personId: KinPersonId, before?: number) => readBell(orgId, personId, before),
    settledAs("The bell didn't load"),
    withSql,
  );

  const markRead = Effect.fn("KinBell.markRead")(
    function* (orgId: KinOrgId, personId: KinPersonId, upTo: number) {
      if (!(yield* markBellRead(orgId, personId, upTo))) return;
      yield* touch(orgId, "bell");
      yield* push.settle(orgId, { kinds: ["b"], personId });
    },
    settledAs("The bell wasn't marked read"),
    withSql,
  );

  if (yield* backgroundLoopsEnabled)
    yield* tick.pipe(Effect.repeat(Schedule.spaced(EVERY)), Effect.forkScoped);

  return KinBell.of({ tick, list, markRead });
});

export const layer = Layer.effect(KinBell, make);
