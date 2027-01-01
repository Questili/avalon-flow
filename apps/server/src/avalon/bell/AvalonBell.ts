import type { AvalonBellPage } from "@t3tools/contracts/avalonBell";
import {
  type AvalonChatError,
  type AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as Scheduler from "../../scheduling/Scheduler.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { MINUTE_MS } from "../durations.ts";
import { AvalonPushSender } from "../push/AvalonPushSenderService.ts";
import { dismissedLately } from "../questions/dismissed.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { settledAs } from "../spaceEngine/settled.ts";
import { personHoldNow } from "../triggers/quietHold.ts";
import { markBellRead, markNamedRead, readBell, unreadBell } from "./bell.ts";

/** While records keep changing, how long one look at what still stands covers them. */
const REST_MS = 10_000;

/** The bell's one loop: nothing else tells open screens or devices of what `tell` wrote. */
export class AvalonBell extends Context.Service<
  AvalonBell,
  {
    /** Tells open screens what is new or gone, and rings whoever may be rung now. Never fails. */
    readonly tick: Effect.Effect<void>;
    /** One page of what this person was told, newest first, from before `before`. */
    readonly list: (
      orgId: AvalonOrgId,
      personId: AvalonPersonId,
      before?: number,
    ) => Effect.Effect<AvalonBellPage, AvalonChatError>;
    readonly markRead: (
      orgId: AvalonOrgId,
      personId: AvalonPersonId,
      upTo: number,
    ) => Effect.Effect<void, AvalonChatError>;
    /** This person has the record and its comments open. */
    readonly opened: (
      orgId: AvalonOrgId,
      personId: AvalonPersonId,
      recordId: string,
    ) => Effect.Effect<void, AvalonChatError>;
  }
>()("t3/avalon/bell/AvalonBell") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const push = yield* AvalonPushSender;
  const { touch } = yield* AvalonRefreshObserver;
  const scope = yield* Effect.scope;
  const withSql = Effect.provideService(SqlClient.SqlClient, sql);
  const looks = new Map<
    AvalonOrgId,
    {
      readonly told: number;
      readonly changed: number;
      readonly at: number;
      /** Null once screens or devices heard of more than the last look saw. */
      readonly stands: string | null;
    }
  >();

  const peopleWith = (orgId: AvalonOrgId, unrung: boolean) =>
    sql<{ personId: string }>`SELECT DISTINCT person_id AS "personId" FROM avalon_bell
      WHERE org_id = ${orgId} AND replaced = 0 AND read_at IS NULL
        ${unrung ? sql`AND ring IS NULL` : sql``}
      ORDER BY person_id`.pipe(
      Effect.map((rows) => rows.map((row) => AvalonPersonId.make(row.personId))),
    );

  /** One push for all that waited for this person, or only what can't wait while they are away. */
  const ring = Effect.fn("AvalonBell.ring")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
  ) {
    const held = (yield* personHoldNow(orgId, personId)) !== undefined;
    const waiting = yield* sql<{ seq: number }>`SELECT seq FROM avalon_bell
      WHERE org_id = ${orgId} AND person_id = ${personId} AND replaced = 0 AND read_at IS NULL
        AND ring IS NULL ${held ? sql`AND urgent = 1` : sql``}
      ORDER BY seq DESC`;
    const [newest] = waiting;
    if (newest === undefined) return;
    const claimed = yield* sql`UPDATE avalon_bell SET ring = ${newest.seq}
      WHERE org_id = ${orgId} AND person_id = ${personId}
        AND ring IS NULL AND replaced = 0 AND read_at IS NULL
        AND seq IN ${sql.in(waiting.map((one) => one.seq))} RETURNING seq`;
    if (claimed.length === 0) return;
    yield* push.notify({ _tag: "bell", orgId, personId, ring: newest.seq });
  });

  /** A record that goes takes its lines with it, read or not, on screens that are open now. */
  const follow = Effect.fn("AvalonBell.follow")(function* (orgId: AvalonOrgId, after: number) {
    const store = yield* spaceStore();
    let seen = after;
    yield* store.changes(orgId, after).pipe(
      Stream.runForEach(({ seq }) =>
        Effect.gen(function* () {
          const gone = yield* sql`SELECT 1 FROM avalon_engine_changes
            WHERE org_id = ${orgId} AND seq > ${seen} AND op = 'reverse' LIMIT 1`;
          seen = Math.max(seen, seq);
          if (gone.length > 0) yield* touch(orgId, "bell");
        }),
      ),
    );
  }, withSql);

  const tickOrg = Effect.fn("AvalonBell.tickOrg")(function* (orgId: AvalonOrgId, told: number) {
    const now = yield* Clock.currentTimeMillis;
    const before = looks.get(orgId);
    const [last] = yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) AS seq
      FROM avalon_engine_changes WHERE org_id = ${orgId}`;
    const changed = last?.seq ?? 0;
    for (const personId of yield* peopleWith(orgId, true)) yield* ring(orgId, personId);
    if (before === undefined)
      yield* follow(orgId, changed).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Avalon's bell stopped hearing of records", { orgId, cause }),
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
      stand.push(
        ...(yield* unreadBell(orgId, personId)).map((one) => `${one.seq} ${one.title} ${one.line}`),
      );
    const stands = stand.join("\n");
    looks.set(orgId, { told, changed, at: now, stands });
    if (before === undefined || before.stands === stands) return;
    yield* touch(orgId, "bell");
    yield* push.settle(orgId, { kinds: ["b"] });
  }, withSql);

  const tick = Effect.gen(function* () {
    // The host's own loop over every company it holds.
    const orgs = yield* sql<{ orgId: AvalonOrgId; told: number }>`SELECT org_id AS "orgId",
        MAX(seq) AS told FROM avalon_bell GROUP BY org_id ORDER BY org_id`;
    for (const { orgId, told } of orgs)
      yield* tickOrg(orgId, told).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Avalon's bell couldn't look at a company", { orgId, cause }),
        ),
      );
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("Avalon's bell couldn't look", { cause })),
    Effect.withSpan("AvalonBell.tick"),
  );

  const list = Effect.fn("AvalonBell.list")(
    function* (orgId: AvalonOrgId, personId: AvalonPersonId, before?: number) {
      const page = yield* readBell(orgId, personId, before);
      return before === undefined
        ? { ...page, dismissed: yield* dismissedLately(orgId, personId) }
        : page;
    },
    settledAs("The bell didn't load"),
    withSql,
  );

  const markedRead = Effect.fnUntraced(
    function* (
      orgId: AvalonOrgId,
      personId: AvalonPersonId,
      mark: ReturnType<typeof markBellRead>,
    ) {
      if (!(yield* mark)) return;
      yield* touch(orgId, "bell");
      yield* push.settle(orgId, { kinds: ["b"], personId });
    },
    settledAs("The bell wasn't marked read"),
    withSql,
  );
  const markRead = (orgId: AvalonOrgId, personId: AvalonPersonId, upTo: number) =>
    markedRead(orgId, personId, markBellRead(orgId, personId, upTo));
  const opened = (orgId: AvalonOrgId, personId: AvalonPersonId, recordId: string) =>
    markedRead(orgId, personId, markNamedRead(orgId, personId, recordId));

  yield* (yield* Scheduler.Scheduler).register("avalon-bell", tick);

  return AvalonBell.of({ tick, list, markRead, opened });
});

export const layer = Layer.effect(AvalonBell, make);
