import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";

import { liveScopes } from "../../access/liveScopes.ts";
import { linksFrom } from "../../access/recordLinks.ts";
import { readable, viewerOf } from "../../files/visibility.ts";
import { isOwnerLevelSql } from "../../people/AvalonAccess.ts";
import { changingCompany } from "../../work/companyHistory.ts";
import { homeCurrency } from "../../work/companyProfile.ts";
import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { PROMISES, PROMISES_STAYS } from "../promises/builtIn.ts";
import { keepingOn } from "../promises/keepOn.ts";
import { makeSqlSpaceStore } from "../store/SqlSpaceStore.ts";
import type { SpaceStore, Who } from "../types.ts";
import { companyFacts } from "./companyFacts.ts";

/** Where every company's Space records live on this host. */
export class SpaceRecords extends Context.Service<SpaceRecords, SpaceStore>()(
  "t3/avalon/spaceEngine/service/SpaceRecords",
) {}

/** Which of these files this person can open now, however they come to. */
export const filesOpenTo = Effect.fn("SpaceRecords.filesOpenTo")(function* (
  orgId: AvalonOrgId,
  person: string,
  ids: ReadonlyArray<string>,
) {
  const actor = { _tag: "person", personId: AvalonPersonId.make(person), ownTap: true } as const;
  const shown = yield* readable(orgId, yield* viewerOf(orgId, actor), ids);
  return new Set([...shown].flatMap(([id, chain]) => (chain.at(-1)!.kind === "file" ? [id] : [])));
});

const stores = new WeakMap<SqlClient.SqlClient, SpaceStore>();

/**
 * The one store over this database, for the host and for any code already holding its client.
 * One each, because a store remembers compiled definitions and tells its watchers what changed.
 */
export const spaceStore = Effect.fn("SpaceRecords.store")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const had = stores.get(sql);
  if (had !== undefined) return had;
  const made = yield* make;
  const first = stores.get(sql) ?? made;
  stores.set(sql, first);
  return first;
});

/** Its type is said here, as what keeps reminders going reads through this store itself. */
const make: Effect.Effect<SpaceStore, SqlError.SqlError, SqlClient.SqlClient> = Effect.gen(
  function* () {
    const sql = yield* SqlClient.SqlClient;
    const moment = Effect.fn("SpaceRecords.moment")(
      function* (org: string) {
        const zone = yield* ownerZone(AvalonOrgId.make(org));
        return timeIn(yield* Clock.currentTimeMillis, zone).slice(0, 16);
      },
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    const home = (org: string) =>
      homeCurrency(AvalonOrgId.make(org)).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    const company = (org: string) =>
      companyFacts(org).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    const filesOpen = (org: string, who: Who, ids: ReadonlyArray<string>) =>
      filesOpenTo(AvalonOrgId.make(org), who.id, ids).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
    const peopleHere = (org: string, ids: ReadonlyArray<string>) =>
      sql<{ id: string }>`SELECT person_id AS id FROM avalon_people
      WHERE org_id = ${org} AND removed_at IS NULL AND person_id IN ${sql.in(ids)}
      UNION ALL SELECT agent_id AS id FROM avalon_agents
      WHERE org_id = ${org} AND retired_at IS NULL AND agent_id IN ${sql.in(ids)}`.pipe(
        Effect.map((rows) => new Set(rows.map((row) => row.id))),
      );
    // A person's row stays when they leave, so an id without one is the app's own.
    const personNow = (org: string, id: string) =>
      sql<{ here: number; owner: number }>`SELECT p.removed_at IS NULL AS here,
        ${sql.literal(isOwnerLevelSql("p"))} AS owner
      FROM avalon_people p WHERE p.org_id = ${org} AND p.person_id = ${id}`.pipe(
        Effect.map(([row]) => row && { here: row.here === 1, owner: row.owner === 1 }),
      );
    const store = yield* makeSqlSpaceStore({
      moment,
      home,
      company,
      filesOpen,
      peopleHere,
      personNow,
    });
    // Docs, folders and task chats open to whoever opens the record they are filed under, so who
    // that is changes in the record's own transaction. `followSpaces` keeps the rest: a new
    // definition, and rules that read further than one link.
    const follow = (org: string, records?: ReadonlyArray<string>) =>
      liveScopes(sql).followRecords(AvalonOrgId.make(org), records);
    const near = (org: string, ids: ReadonlyArray<string>) =>
      linksFrom(org, ids).pipe(
        Effect.map((links) => [...new Set([...ids, ...links.map((link) => link.to)])]),
        Effect.provideService(SqlClient.SqlClient, sql),
      );
    const returning = (done: ReturnType<SpaceStore["takeBack"]>, org: string) =>
      sql.withTransaction(
        Effect.tap(done, (went) =>
          "gone" in went && went.gone.length > 0 ? follow(org, went.gone) : Effect.void,
        ),
      );
    const changing = <A, E>(org: string, by: string | undefined, change: Effect.Effect<A, E>) =>
      changingCompany({ orgId: AvalonOrgId.make(org), by: by ?? null }, change).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
    const withSql = Effect.provideService(SqlClient.SqlClient, sql);
    return {
      ...store,
      act: (org, who, ask) =>
        ask.dry === true
          ? store.act(org, who, ask)
          : sql.withTransaction(
              Effect.tap(store.act(org, who, ask), (done) =>
                "ok" in done && done.ok && !done.repeat && done.wrote.length > 0
                  ? Effect.flatMap(
                      near(
                        org,
                        done.wrote.map((one) => one.id),
                      ),
                      (ids) => follow(org, ids),
                    )
                  : Effect.void,
              ),
            ),
      rounds: (org, who, ask) =>
        store.rounds(org, who, ask).pipe(
          // A sweep asks one kind at a time. Keep the other kinds running and refresh every successful write.
          Effect.catchTags({
            RepeatRefused: ({ id, rule, saved }) =>
              Effect.as(
                Effect.logError("A repeating record needs attention", { org, id, rule }),
                saved,
              ),
          }),
          Effect.tap((made) =>
            made.length > 0
              ? Effect.flatMap(near(org, made), (ids) => follow(org, ids))
              : Effect.void,
          ),
        ),
      takeBack: (org, who, ask) => returning(store.takeBack(org, who, ask), org),
      putBack: (org, who, ask) => returning(store.putBack(org, who, ask), org),
      // Who may open what: a role given, and a Space put live, put away or brought back.
      setRoles: (org, input) =>
        changing(
          org,
          [input].flat()[0]?.by,
          Effect.tap(store.setRoles(org, input), (set) => (set ? follow(org) : Effect.void)),
        ),
      // Nothing still due goes quiet with either: it goes on from Promises and dates, unless let go.
      publish: Effect.fn("SpaceRecords.publish")(function* (org, ask) {
        const live = (yield* store.company(org)).sources.find((one) => one.space === PROMISES);
        const next = ask.sources.find((one) => one.space === PROMISES);
        if (live !== undefined && next !== undefined && live.body !== next.body)
          return { ok: false as const, say: PROMISES_STAYS };
        const all =
          live === undefined || next !== undefined
            ? ask
            : { ...ask, sources: [live, ...ask.sources] };
        const put = store.publish(org, all);
        const kept = keepingOn(org, ask.by, all, put, ({ ok }) => ok, ask.letGo);
        return yield* changing(org, ask.by, withSql(kept));
      }),
      pause: (org, space, paused, by, quiet) => {
        const put = store.pause(org, space, paused, by, quiet);
        if (!paused) return put;
        return withSql(keepingOn(org, by, { space }, put, (done) => done, quiet !== undefined));
      },
      // Read before anything else, so a page never claims to have seen more than it has.
      company: Effect.fn("SpaceRecords.company")(function* (org) {
        const [last] = yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) AS seq
        FROM avalon_engine_changes WHERE org_id = ${org}`;
        return { ...(yield* store.company(org)), seq: last?.seq ?? 0 };
      }),
    } satisfies SpaceStore;
  },
);

export const layer = Layer.effect(SpaceRecords, spaceStore());
