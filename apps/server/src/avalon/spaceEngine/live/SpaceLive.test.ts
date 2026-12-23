import { assert, describe, it } from "@effect/vitest";
import {
  AvalonEngineActInput,
  type AvalonEngineActResult,
  type AvalonEngineCommand,
  AvalonEngineLiveEvent,
  AvalonEngineSightChangeResult,
  AvalonEngineSightResult,
  AvalonEngineSinceLookedResult,
  AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import budget from "../../avalonWireBudget.json" with { type: "json" };
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import { wireBytes } from "../../wireBudget.testkit.ts";
import { starterSources } from "../starters/starters.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import { makeLiveCursorCodec } from "./cursor.ts";
import * as SpaceLive from "./SpaceLive.ts";

const orgId = AvalonOrgId.make("org-live");
const TODAY = "2026-12-22";
const sources = starterSources();
const readAct = Schema.decodeEffect(AvalonEngineActInput);
const encodeLiveEvent = Schema.encodeEffect(AvalonEngineLiveEvent);
const encodeSince = Schema.encodeEffect(AvalonEngineSinceLookedResult);
const encodeSight = Schema.encodeEffect(AvalonEngineSightResult);
const encodeSightChange = Schema.encodeEffect(AvalonEngineSightChangeResult);

const makeTestLayer = () =>
  SpaceLive.layer.pipe(
    Layer.provideMerge(SpaceEngine.layer),
    Layer.provideMerge(SpaceRecords.layer),
    Layer.provideMerge(makeMigratedSqliteLayer()),
  );

const as = (name: string) => [
  { _tag: "person" as const, orgId, personId: AvalonPersonId.make(name) },
];

let reqSeq = 0;
const act = Effect.fnUntraced(function* (
  name: string,
  commands: ReadonlyArray<AvalonEngineCommand>,
  via?: string,
) {
  const engine = yield* SpaceEngine.SpaceEngine;
  const input = yield* readAct({
    orgId,
    requestId: `live-req-${(reqSeq += 1)}`,
    commands,
  });
  return yield* engine.act(as(name), input, via);
});

const idOf = (result: AvalonEngineActResult, alias: string) => {
  if (result._tag !== "done") throw new Error(JSON.stringify(result));
  return result.wrote.find((one) => one.as === alias)!.id;
};

/** Flushes virtual-clock burst windows and forked stream fibers deterministically. */
const flushBursts = Effect.gen(function* () {
  for (let i = 0; i < 6; i += 1) yield* Effect.yieldNow;
  yield* TestClock.adjust("200 millis");
  for (let i = 0; i < 6; i += 1) yield* Effect.yieldNow;
});

/**
 * Rhea owns. Dev leads Booking app (client is hidden from Dev). Nita is on tasks/projects team
 * with no projects led. Mira is reach-limited (`apart`) from Dev.
 */
const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const at = `${TODAY}T00:00:00.000Z`;
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Ambermill Studio', ${at})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
      ('dev', ${orgId}, 'dev', 'Dev', ${at}, 'member'),
      ('nita', ${orgId}, 'nita', 'Nita', ${at}, 'member'),
      ('mira', ${orgId}, 'mira', 'Mira', ${at}, 'member')`;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES ('chief', ${orgId}, 'Chief of Staff', 'lead', 'rhea', ${at})`;
  yield* sql`INSERT INTO avalon_reach_limits (limit_id, org_id, one_kind, one_id, other_kind, other_id, set_by_person_id, set_at)
    VALUES ('lim-dev-mira', ${orgId}, 'person', 'dev', 'person', 'mira', 'rhea', 1000)`;

  const store = yield* SpaceRecords.SpaceRecords;
  const { definition } = yield* store.company(orgId);
  assert.isTrue(
    (yield* store.publish(orgId, { sources, over: definition, checkId: "chk", by: "rhea" })).ok,
  );
  for (const person of ["dev", "nita", "mira"]) {
    yield* store.setRoles(orgId, {
      space: "tasks",
      person,
      roles: ["team"],
      by: "rhea",
    });
    yield* store.setRoles(orgId, { space: "projects", person, roles: ["team"], by: "rhea" });
  }
  const made = yield* act("rhea", [
    { do: "add", kind: "clients", as: "client", with: { name: "HIDDEN Lumen" } },
    {
      do: "add",
      kind: "projects",
      as: "app",
      with: {
        name: "Booking app",
        client: "$client",
        lead: "dev",
        people: ["nita", "mira"],
        value: 990000,
      },
    },
    {
      do: "add",
      kind: "tasks",
      as: "api",
      with: {
        what: "Build the API",
        owner: "dev",
        with: ["mira"],
        project: "$app",
        due: "2026-12-25",
      },
    },
    {
      do: "add",
      kind: "tasks",
      as: "secret",
      with: { what: "HIDDEN pay review", project: "$app", private: "yes" },
    },
    {
      do: "add",
      kind: "deals",
      as: "deal",
      with: { name: "HIDDEN deal", client: "$client", value: 450000 },
    },
  ]);
  return {
    client: idOf(made, "client"),
    app: idOf(made, "app"),
    api: idOf(made, "api"),
    secret: idOf(made, "secret"),
    deal: idOf(made, "deal"),
  };
});

describe("SpaceLive (E4, E13, E14)", () => {
  it.effect("cursor codec seals opaque cursors bound to org and viewer", () =>
    Effect.sync(() => {
      const codec = makeLiveCursorCodec();
      const c1 = codec.seal("org-1", "dev", TODAY, 10);
      const c2 = codec.seal("org-1", "dev", TODAY, 16);
      assert.notStrictEqual(c1, c2);
      // Neither raw sequence nor simple difference is visible in the opaque token.
      assert.notInclude(c1, "10");
      assert.notInclude(c2, "16");
      assert.strictEqual(codec.open("org-1", "dev", TODAY, c1), 10);
      assert.strictEqual(codec.open("org-1", "dev", TODAY, c2), 16);
      // Bound to org and person: cannot be replayed by another viewer or org.
      assert.isUndefined(codec.open("org-1", "nita", TODAY, c1));
      assert.isUndefined(codec.open("org-2", "dev", TODAY, c1));
      assert.isUndefined(codec.open("org-1", "dev", TODAY, `${c1}tamper`));
    }),
  );

  it.effect(
    "E4: updates only for visible changes on this page, coalesces bursts, never leaks hidden records",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(1_797_919_200_000);
        const { app, api, secret, deal } = yield* seed;
        const live = yield* SpaceLive.SpaceLive;
        const store = yield* SpaceRecords.SpaceRecords;

        // Dev watches the tasks page.
        const collected: Array<AvalonEngineLiveEvent> = [];
        const devFiber = yield* live.live(as("dev"), { orgId, space: "tasks" }).pipe(
          Stream.runForEach((event) =>
            Effect.gen(function* () {
              yield* encodeLiveEvent(event);
              collected.push(event);
            }),
          ),
          Effect.forkChild,
        );

        yield* flushBursts;
        assert.lengthOf(collected, 1);
        assert.strictEqual(collected[0]!._tag, "ready");
        const firstCursor = collected[0]!.cursor;

        // 1) Hidden task added, hidden task edited, unrelated deal edited, hidden field on visible project edited,
        //    and another person's role changed: Dev MUST hear ZERO events!
        yield* act("rhea", [
          { do: "add", kind: "tasks", with: { what: "HIDDEN executive memo", private: "yes" } },
          { do: "edit", id: secret, with: { what: "HIDDEN pay review v2" } },
          { do: "edit", id: deal, with: { name: "HIDDEN deal v2" } },
          { do: "edit", id: app, with: { value: 1234567 } },
        ]);
        const ownerHeard: Array<AvalonEngineLiveEvent> = [];
        const ownerFiber = yield* live.live(as("rhea"), { orgId }).pipe(
          Stream.runForEach((event) => Effect.sync(() => ownerHeard.push(event))),
          Effect.forkChild,
        );
        yield* flushBursts;
        assert.deepEqual(
          ownerHeard.map((event) => event._tag),
          ["ready"],
        );
        yield* store.setRoles(orgId, {
          space: "deals",
          person: "nita",
          roles: ["sales"],
          by: "rhea",
        });
        yield* flushBursts;
        // The owner's pages list who has which role, so they hear every one that moves.
        assert.isTrue(ownerHeard[1]?._tag === "changed" && ownerHeard[1].definition);
        yield* Fiber.interrupt(ownerFiber);
        assert.lengthOf(
          collected,
          1,
          `Dev must receive zero events for hidden/unrelated writes, got: ${JSON.stringify(collected)}`,
        );

        // 2) Burst of 12 visible edits on Dev's task -> coalesced into ONE small `changed` event!
        for (let i = 0; i < 12; i += 1) {
          yield* act("rhea", [{ do: "edit", id: api, with: { what: `Build the API v${i}` } }]);
        }
        yield* flushBursts;
        assert.lengthOf(collected, 2);
        const burst = collected[1]!;
        assert.strictEqual(burst._tag, "changed");
        if (burst._tag === "changed") {
          assert.deepEqual(burst.kinds, ["tasks"]);
          assert.deepEqual(burst.records, [api]);
          assert.isFalse(burst.definition);
          assert.isAtMost(wireBytes(AvalonEngineLiveEvent, burst), 160);
        }

        // 3) Visible task marked private and reassigned away -> Dev LOSES sight, so Dev MUST be notified to drop it!
        yield* act("rhea", [
          { do: "edit", id: api, with: { private: "yes", owner: "rhea", with: [] } },
        ]);
        yield* flushBursts;
        assert.lengthOf(collected, 3);
        assert.strictEqual(collected[2]!._tag, "changed");
        if (collected[2]!._tag === "changed") {
          assert.include(collected[2]!.kinds, "tasks");
          assert.include(collected[2]!.records, api);
        }

        // 4) Subsequent edit on that now-private task -> Dev hears ZERO events!
        yield* act("rhea", [{ do: "edit", id: api, with: { what: "HIDDEN now" } }]);
        yield* flushBursts;
        assert.lengthOf(collected, 3);

        // 5) Reconnect with opaque cursor after ONLY hidden writes -> returns `ready`, NOT `changed`!
        const afterLostCursor = collected[2]!.cursor;
        const [resumeEvent] = yield* live
          .live(as("dev"), { orgId, space: "tasks", after: afterLostCursor })
          .pipe(Stream.take(1), Stream.runCollect);
        assert.strictEqual(resumeEvent?._tag, "ready");

        // 6) Reconnect with the earlier cursor from before the visible burst -> catches up with `changed`!
        const [catchupEvent] = yield* live
          .live(as("dev"), { orgId, space: "tasks", after: firstCursor })
          .pipe(Stream.take(1), Stream.runCollect);
        assert.strictEqual(catchupEvent?._tag, "changed");

        // 7) Reconnect with an unrecognized/post-restart cursor -> clean `reload: true`.
        const [staleEvent] = yield* live
          .live(as("dev"), { orgId, space: "tasks", after: "v1.stale-cursor" })
          .pipe(Stream.take(1), Stream.runCollect);
        assert.strictEqual(staleEvent?._tag, "changed");
        if (staleEvent?._tag === "changed") assert.isTrue(staleEvent.reload);

        // 8) Revoking Dev's own role emits `definition: true` immediately; future edits emit nothing.
        yield* store.setRoles(orgId, { space: "tasks", person: "dev", roles: [], by: "rhea" });
        yield* flushBursts;
        assert.lengthOf(collected, 4);
        assert.strictEqual(collected[3]!._tag, "changed");
        if (collected[3]!._tag === "changed") assert.isTrue(collected[3]!.definition);
        yield* act("rhea", [
          { do: "add", kind: "tasks", with: { what: "After revoke", owner: "dev" } },
        ]);
        yield* flushBursts;
        assert.lengthOf(collected, 4);

        yield* Fiber.interrupt(devFiber);
      }).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect("an open page, and one that slept, asks again once the company's day turns", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse(`${TODAY}T10:00:00Z`));
      yield* seed;
      const live = yield* SpaceLive.SpaceLive;
      const heard: Array<AvalonEngineLiveEvent> = [];
      yield* live.live(as("dev"), { orgId, space: "tasks" }).pipe(
        Stream.runForEach((event) => Effect.sync(() => heard.push(event))),
        Effect.forkChild,
      );
      yield* flushBursts;
      yield* TestClock.adjust("1 hour");
      assert.deepEqual(
        heard.map((event) => event._tag),
        ["ready"],
      );
      const resumed = live
        .live(as("dev"), { orgId, space: "tasks", after: heard[0]!.cursor })
        .pipe(Stream.take(1), Stream.runCollect);
      assert.strictEqual((yield* resumed)[0]?._tag, "ready");
      yield* TestClock.adjust("24 hours");
      assert.lengthOf(heard, 2);
      assert.isTrue(heard[1]?._tag === "changed" && heard[1].definition && heard[1].reload);
      assert.strictEqual((yield* resumed)[0]?._tag, "changed");
    }).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect("E4 scale & wire budget: 25 subscribers on a 10,000-record Space", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_797_919_200_000);
      const { app } = yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const store = yield* SpaceRecords.SpaceRecords;
      const live = yield* SpaceLive.SpaceLive;

      // Add 24 more active members (25 subscribers total: rhea + 24 teammates).
      const at = `${TODAY}T00:00:00.000Z`;
      const subscribers: Array<string> = ["rhea"];
      for (let i = 1; i <= 24; i += 1) {
        const id = `member_${i}`;
        subscribers.push(id);
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES (${id}, ${orgId}, ${id}, ${`Member ${i}`}, ${at}, 'member')`;
        yield* store.setRoles(orgId, {
          space: "tasks",
          person: id,
          roles: ["team"],
          by: "rhea",
        });
        yield* store.setRoles(orgId, {
          space: "projects",
          person: id,
          roles: ["team"],
          by: "rhea",
        });
      }

      // Seed 10,000 tasks in one SQLite transaction so the table really has 10,000 records.
      const [kindRow] = yield* sql<{ kind: number }>`
        SELECT kind FROM avalon_engine_kinds WHERE org_id = ${orgId} AND name = 'tasks'`;
      const [whatCol] = yield* sql<{ field: number }>`
        SELECT field FROM avalon_engine_fields WHERE kind = ${kindRow!.kind} AND name = 'what'`;
      const [ownerCol] = yield* sql<{ field: number }>`
        SELECT field FROM avalon_engine_fields WHERE kind = ${kindRow!.kind} AND name = 'owner'`;
      const [projectCol] = yield* sql<{ field: number }>`
        SELECT field FROM avalon_engine_fields WHERE kind = ${kindRow!.kind} AND name = 'project'`;
      const [appRidRow] = yield* sql<{ rid: number }>`
        SELECT rid FROM avalon_engine_ids WHERE org_id = ${orgId} AND id = ${app}`;
      const [maxRidRow] = yield* sql<{ maxRid: number }>`
        SELECT COALESCE(MAX(rid), 0) AS "maxRid" FROM avalon_engine_ids`;
      const baseRid = (maxRidRow?.maxRid ?? 0) + 1;
      const table = `avalon_k_${kindRow!.kind}`;

      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql.unsafe(
            `WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 10000)
             INSERT INTO avalon_engine_ids (rid, org_id, kind, id, made_at, made_by)
             SELECT ? + n, ?, ?, 'tasks:bulk-' || n, 1797919200000, 'rhea' FROM seq`,
            [baseRid, orgId, kindRow!.kind],
          );
          yield* sql.unsafe(
            `WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 10000)
             INSERT INTO ${table} (rid, rev, stage, cur, added_by, added_at, changed_at, stage_since, f_${whatCol!.field}, f_${ownerCol!.field}, f_${projectCol!.field})
             SELECT ? + n, 1, 'open', 'INR', 'rhea', '2026-12-22T00:00', '2026-12-22T00:00', '2026-12-22T00:00',
               'Bulk task ' || n, 'member_' || ((n % 24) + 1), ? FROM seq`,
            [baseRid, appRidRow!.rid],
          );
        }),
      );

      // Confirm 10,000+ rows exist in the tasks table.
      const [counted] = yield* sql.unsafe<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`, []);
      assert.isAtLeast(counted!.n, 10_000);

      // Start all 25 concurrent subscribers on `tasks`.
      const inbox = new Map<string, Array<AvalonEngineLiveEvent>>();
      const fibers: Array<Fiber.Fiber<void, unknown>> = [];
      for (const person of subscribers) {
        const list: Array<AvalonEngineLiveEvent> = [];
        inbox.set(person, list);
        const fiber = yield* live.live(as(person), { orgId, space: "tasks" }).pipe(
          Stream.runForEach((event) => Effect.sync(() => void list.push(event))),
          Effect.forkChild,
        );
        fibers.push(fiber);
      }

      yield* flushBursts;
      for (const person of subscribers) {
        assert.lengthOf(inbox.get(person)!, 1, `${person} should have received ready`);
      }

      // 1) Hidden task added on the 10,000-record table: ONLY owner (rhea) hears it; all 24 members get 0 bytes!
      yield* act("rhea", [
        { do: "add", kind: "tasks", with: { what: "HIDDEN 10k secret", private: "yes" } },
      ]);
      yield* flushBursts;
      assert.lengthOf(inbox.get("rhea")!, 2);
      for (const person of subscribers.slice(1)) {
        assert.lengthOf(
          inbox.get(person)!,
          1,
          `${person} must receive 0 events for hidden 10k task`,
        );
      }

      // 2) Visible task burst (5 writes) for member_1: owner + member_1 each get ONE small event within wire budget!
      const added = yield* act("rhea", [
        {
          do: "add",
          kind: "tasks",
          as: "t",
          with: { what: "Visible 10k task", owner: "member_1" },
        },
      ]);
      const taskId = idOf(added, "t");
      for (let i = 0; i < 4; i += 1) {
        yield* act("rhea", [{ do: "edit", id: taskId, with: { what: `Visible 10k task v${i}` } }]);
      }
      yield* flushBursts;

      assert.lengthOf(inbox.get("rhea")!, 3);
      assert.lengthOf(inbox.get("member_1")!, 2);
      // Other 23 members cannot open member_1's task (no project shared), so they STILL get 0 events!
      for (const person of subscribers.slice(2)) {
        assert.lengthOf(inbox.get(person)!, 1, `${person} must not hear member_1's unshared task`);
      }

      // 3) Shared task visible to ALL 25 subscribers: each receives ONE compact event within wire budget!
      yield* act("rhea", [
        { do: "add", kind: "tasks", with: { what: "Company-wide standup", shared: "yes" } },
      ]);
      yield* flushBursts;
      let totalFanoutBytes = 0;
      for (const person of subscribers) {
        const events = inbox.get(person)!;
        const last = events.at(-1)!;
        assert.strictEqual(last._tag, "changed");
        const bytes = wireBytes(AvalonEngineLiveEvent, last);
        assert.isAtMost(bytes, budget["engine.change.bytes"]);
        totalFanoutBytes += bytes;
      }
      // All 25 fan-out events combined stay tiny (< 4 KB total across 25 open screens).
      assert.isAtMost(totalFanoutBytes, 4_096);

      for (const fiber of fibers) yield* Fiber.interrupt(fiber);
    }).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect("E13: new since you last looked per person per Space, strictly in their sight", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_797_919_200_000);
      const { app, api, secret, deal } = yield* seed;
      const live = yield* SpaceLive.SpaceLive;

      // First visit before any `look`: lookedAt is null and total is 0.
      const beforeLook = yield* live.sinceLooked(as("dev"), { orgId, space: "tasks" });
      yield* encodeSince(beforeLook);
      assert.lengthOf(beforeLook.spaces, 1);
      assert.isNull(beforeLook.spaces[0]!.lookedAt);
      assert.strictEqual(beforeLook.spaces[0]!.total, 0);

      // Dev marks tasks and projects as looked.
      const marked = yield* live.look(as("dev"), { orgId, space: "tasks" });
      assert.isAbove(marked.lookedAt, 0);
      yield* live.look(as("dev"), { orgId, space: "projects" });

      // Dev cannot look at a Space he can't open (deals).
      const denied = yield* Effect.flip(live.look(as("dev"), { orgId, space: "deals" }));
      assert.strictEqual(denied.message, "You can't open this.");

      // Activity after Dev looked:
      // - Dev edits his own task directly (must be EXCLUDED from Dev's sinceLooked)
      yield* act("dev", [{ do: "edit", id: api, with: { what: "Build the API (mine)" } }]);
      // - Rhea adds a HIDDEN task and edits the hidden task (must be EXCLUDED)
      yield* act("rhea", [
        { do: "add", kind: "tasks", with: { what: "HIDDEN bonus", private: "yes" } },
        { do: "edit", id: secret, with: { what: "HIDDEN pay review v3" } },
      ]);
      // - Rhea edits ONLY the hidden `value` field on Dev's visible project (must be EXCLUDED!)
      yield* act("rhea", [{ do: "edit", id: app, with: { value: 7777777 } }]);
      // - Rhea edits a deal in an inaccessible Space (must be EXCLUDED)
      yield* act("rhea", [{ do: "edit", id: deal, with: { name: "HIDDEN deal v3" } }]);

      const noneVisible = yield* live.sinceLooked(as("dev"), { orgId });
      const tasksNone = noneVisible.spaces.find((one) => one.space === "tasks")!;
      const projectsNone = noneVisible.spaces.find((one) => one.space === "projects")!;
      assert.strictEqual(tasksNone.total, 0);
      assert.strictEqual(projectsNone.total, 0);
      // Inaccessible Spaces (deals, clients, invoices, ...) are omitted from Dev's list.
      assert.isUndefined(noneVisible.spaces.find((one) => one.space === "deals"));
      assert.notInclude(JSON.stringify(noneVisible), "HIDDEN");

      // - Now Rhea adds a visible task for Dev, and Chief of Staff (agent) edits `api`!
      const visibleAdd = yield* act("rhea", [
        {
          do: "add",
          kind: "tasks",
          as: "t2",
          with: { what: "Ship webhooks", owner: "dev", project: app },
        },
      ]);
      const t2 = idOf(visibleAdd, "t2");
      yield* act("rhea", [{ do: "move", id: api, by: "finish" }], "chief");

      const afterVisible = yield* live.sinceLooked(as("dev"), { orgId, space: "tasks" });
      yield* encodeSince(afterVisible);
      const summary = afterVisible.spaces[0]!;
      assert.strictEqual(summary.total, 2);
      assert.strictEqual(summary.added, 1);
      assert.strictEqual(summary.changed, 1);
      assert.lengthOf(summary.items, 2);
      assert.include(summary.items[0]!.summary, "via Chief of Staff");
      assert.strictEqual(summary.items[1]!.id, t2);
      assert.include(summary.items[1]!.summary, "Rhea added Ship webhooks");
      assert.notInclude(JSON.stringify(afterVisible), "HIDDEN");

      // Per-record `sinceLooked` works too.
      yield* live.look(as("dev"), { orgId, space: "tasks", record: t2 });
      yield* act("rhea", [{ do: "edit", id: t2, with: { what: "Ship webhooks today" } }]);
      const recSince = yield* live.sinceLooked(as("dev"), { orgId, space: "tasks", record: t2 });
      assert.strictEqual(recSince.spaces[0]!.total, 1);
      assert.strictEqual(recSince.spaces[0]!.items[0]!.id, t2);
    }).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect(
    "E14: who can see this (respecting reach limits) and who loses sight before a change",
    () =>
      Effect.gen(function* () {
        const { client, app, api, secret } = yield* seed;
        const live = yield* SpaceLive.SpaceLive;

        // 1) Owner checks who can see `api`: sees Rhea (Owner), Dev (Named as Owner), Nita (On its Project), Mira (Included in With / On its Project).
        const ownerSight = yield* live.sight(as("rhea"), { orgId, space: "tasks", record: api });
        yield* encodeSight(ownerSight);
        assert.sameMembers(
          ownerSight.people.map((p) => p.id),
          ["rhea", "dev", "nita", "mira"],
        );
        const rheaEntry = ownerSight.people.find((p) => p.id === "rhea")!;
        assert.strictEqual(rheaEntry.why, "Owner");
        assert.isTrue(rheaEntry.owner);
        const devEntry = ownerSight.people.find((p) => p.id === "dev")!;
        assert.strictEqual(devEntry.why, "Assigned to");

        // 2) Dev checks who can see `api`: Mira is reach-limited (`apart`) from Dev, so Mira MUST NOT appear!
        const devSight = yield* live.sight(as("dev"), { orgId, space: "tasks", record: api });
        yield* encodeSight(devSight);
        assert.sameMembers(
          devSight.people.map((p) => p.id),
          ["rhea", "dev", "nita"],
        );
        assert.notInclude(JSON.stringify(devSight), "Mira");

        // 3) Owner checks who can see `secret` (private task): ONLY Rhea!
        const secretSight = yield* live.sight(as("rhea"), {
          orgId,
          space: "tasks",
          record: secret,
        });
        assert.deepEqual(
          secretSight.people.map((p) => p.id),
          ["rhea"],
        );

        // 4) Dev cannot ask who can see `secret`: exact same error as a nonexistent record.
        const deniedSecret = yield* Effect.flip(
          live.sight(as("dev"), { orgId, space: "tasks", record: secret }),
        );
        const deniedMissing = yield* Effect.flip(
          live.sight(as("dev"), { orgId, space: "tasks", record: "tasks:does-not-exist" }),
        );
        assert.strictEqual(deniedSecret.message, deniedMissing.message);

        // 5) Pre-change sight loss: marking `api` private hides it from Nita (who only sees it via the project),
        //    and also reassigning owner/with hides it from Dev and Mira too — without mutating DB!
        const beforePrivateOnly = yield* live.sightChange(as("rhea"), {
          orgId,
          commands: [{ do: "edit", id: api, with: { private: "yes" } }],
        });
        yield* encodeSightChange(beforePrivateOnly);
        assert.deepEqual(
          beforePrivateOnly.loses.map((one) => one.personId),
          ["nita"],
        );

        const beforePrivate = yield* live.sightChange(as("rhea"), {
          orgId,
          commands: [{ do: "edit", id: api, with: { private: "yes", owner: "rhea", with: [] } }],
        });
        yield* encodeSightChange(beforePrivate);
        assert.sameMembers(
          beforePrivate.loses.map((one) => one.personId),
          ["dev", "nita", "mira"],
        );
        assert.isEmpty(beforePrivate.gains);
        // Confirm DB was NOT modified by the preview: Dev still sees `api`.
        const stillVisible = yield* live.sight(as("rhea"), { orgId, space: "tasks", record: api });
        assert.include(
          stillVisible.people.map((p) => p.id),
          "dev",
        );

        // 6) Pre-change sight loss on parent project: removing Nita from `app`'s people loses `app` AND counts linked task `api`!
        const beforeProjectEdit = yield* live.sightChange(as("rhea"), {
          orgId,
          commands: [{ do: "edit", id: app, with: { people: ["mira"] } }],
        });
        yield* encodeSightChange(beforeProjectEdit);
        assert.deepEqual(
          beforeProjectEdit.loses.map((one) => one.personId),
          ["nita"],
        );
        assert.strictEqual(beforeProjectEdit.loses[0]!.alsoCount, 1);

        // 7) Dev previews removing Mira & Nita by setting private+with=[]: Mira is reach-limited from Dev, so Mira is NOT in Dev's `loses`!
        const devPreview = yield* live.sightChange(as("dev"), {
          orgId,
          commands: [{ do: "edit", id: api, with: { private: "yes", with: [] } }],
        });
        assert.include(
          devPreview.loses.map((one) => one.personId),
          "nita",
        );
        assert.notInclude(
          devPreview.loses.map((one) => one.personId),
          "mira",
        );

        // 8) Cross-Space sight loss: making `client` private warns that Dev/Nita/Mira lose sight of `app` (even though they never saw `client`)!
        const beforeClientPrivate = yield* live.sightChange(as("rhea"), {
          orgId,
          commands: [{ do: "edit", id: client, with: { private: "yes" } }],
        });
        assert.include(
          beforeClientPrivate.loses.map((one) => one.personId),
          "dev",
        );
        assert.strictEqual(
          beforeClientPrivate.loses.find((one) => one.personId === "dev")!.recordId,
          app,
        );
      }).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect(
    "E4 record-page narrowing, indirect parent sight loss, reversals, and removed-person termination",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(1_797_919_200_000);
        const { client, app, api } = yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const live = yield* SpaceLive.SpaceLive;

        // Add a second project and a task on it.
        const extra = yield* act("rhea", [
          {
            do: "add",
            kind: "projects",
            as: "other_app",
            with: { name: "Website redesign", client },
          },
          {
            do: "add",
            kind: "tasks",
            as: "other_task",
            with: { what: "Draw wireframes", project: "$other_app", owner: "rhea" },
          },
        ]);
        const otherApp = idOf(extra, "other_app");
        const otherTask = idOf(extra, "other_task");

        // 1) Rhea opens record page for `app`. Edits to `otherApp` or `otherTask` must emit ZERO events!
        const appEvents: Array<AvalonEngineLiveEvent> = [];
        const appFiber = yield* live
          .live(as("rhea"), { orgId, space: "projects", record: app })
          .pipe(
            Stream.runForEach((e) => Effect.sync(() => void appEvents.push(e))),
            Effect.forkChild,
          );
        yield* flushBursts;
        assert.lengthOf(appEvents, 1);

        yield* act("rhea", [
          { do: "edit", id: otherApp, with: { name: "Website redesign v2" } },
          { do: "edit", id: otherTask, with: { what: "Draw wireframes v2" } },
        ]);
        yield* flushBursts;
        assert.lengthOf(appEvents, 1);

        // Moving `api` OUT of `app` to `otherApp` MUST notify `app` (because `was` pointed at `app`)!
        yield* act("rhea", [{ do: "edit", id: api, with: { project: otherApp } }]);
        yield* flushBursts;
        assert.lengthOf(appEvents, 2);
        assert.strictEqual(appEvents[1]!._tag, "changed");
        // Move `api` back to `app`.
        yield* act("rhea", [{ do: "edit", id: api, with: { project: app } }]);
        yield* flushBursts;
        assert.lengthOf(appEvents, 3);

        // A task elsewhere counts here once one of its links names this project.
        yield* act("rhea", [
          { do: "add", kind: "task_links", with: { task: otherTask, record: app } },
        ]);
        yield* flushBursts;
        assert.lengthOf(appEvents, 4);
        yield* act("rhea", [{ do: "edit", id: otherTask, with: { what: "Draw wireframes v3" } }]);
        yield* flushBursts;
        assert.lengthOf(appEvents, 5);
        yield* Fiber.interrupt(appFiber);

        // 2) Indirect parent sight loss: Nita watches `tasks`; editing a secret parent (`otherApp`)
        // she isn't on emits ZERO events, while removing Nita from `app.people` notifies her!
        const nitaEvents: Array<AvalonEngineLiveEvent> = [];
        const nitaFiber = yield* live.live(as("nita"), { orgId, space: "tasks" }).pipe(
          Stream.runForEach((e) => Effect.sync(() => void nitaEvents.push(e))),
          Effect.forkChild,
        );
        yield* flushBursts;
        assert.lengthOf(nitaEvents, 1);
        yield* act("rhea", [{ do: "edit", id: otherApp, with: { people: ["mira"] } }]);
        yield* flushBursts;
        assert.lengthOf(nitaEvents, 1);
        yield* act("rhea", [{ do: "edit", id: app, with: { people: ["mira"] } }]);
        yield* flushBursts;
        assert.lengthOf(nitaEvents, 2);
        assert.strictEqual(nitaEvents[1]!._tag, "changed");
        yield* Fiber.interrupt(nitaFiber);

        // 3) Reversing a posted record notifies viewers who saw it and shows in `sinceLooked`.
        yield* live.look(as("rhea"), { orgId, space: "invoices" });
        const inv = yield* act("rhea", [
          {
            do: "add",
            kind: "invoices",
            as: "inv",
            with: { what: "Design sprint", client, typed_total: { minor: 10000, currency: "INR" } },
          },
        ]);
        const invId = idOf(inv, "inv");
        yield* act("rhea", [{ do: "move", id: invId, by: "issue", with: { issued: TODAY } }]);
        const paid = yield* act("rhea", [
          {
            do: "add",
            kind: "payments",
            as: "pay",
            with: {
              invoice: invId,
              how: "money received",
              amount: { minor: 5000, currency: "INR" },
              paid_on: TODAY,
            },
          },
        ]);
        const payId = idOf(paid, "pay");
        yield* live.look(as("rhea"), { orgId, space: "invoices" });
        const invEvents: Array<AvalonEngineLiveEvent> = [];
        const invFiber = yield* live.live(as("rhea"), { orgId, space: "invoices" }).pipe(
          Stream.runForEach((e) => Effect.sync(() => void invEvents.push(e))),
          Effect.forkChild,
        );
        yield* flushBursts;
        yield* act("rhea", [{ do: "reverse", id: payId }], "chief");
        yield* flushBursts;
        assert.lengthOf(invEvents, 2);
        const sinceInv = yield* live.sinceLooked(as("rhea"), { orgId, space: "invoices" });
        assert.strictEqual(sinceInv.spaces[0]!.total, 1);
        assert.include(sinceInv.spaces[0]!.items[0]!.summary, "removed");
        yield* Fiber.interrupt(invFiber);

        // 4) Removing a person terminates their open live stream on the next burst instead of leaking.
        const devFiber = yield* live
          .live(as("dev"), { orgId, space: "tasks" })
          .pipe(Stream.runDrain, Effect.exit, Effect.forkChild);
        yield* flushBursts;
        yield* sql`UPDATE avalon_people SET removed_at = ${`${TODAY}T01:00:00.000Z`}
          WHERE org_id = ${orgId} AND person_id = 'dev'`;
        yield* act("rhea", [{ do: "edit", id: api, with: { what: "After removal" } }]);
        yield* flushBursts;
        const exit = yield* Fiber.join(devFiber);
        assert.strictEqual(exit._tag, "Failure");
      }).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect(
    "WAL reader pool: live, sinceLooked, sight, and sightChange run read-only on file SQLite",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(1_797_919_200_000);
        const { api } = yield* seed;
        const live = yield* SpaceLive.SpaceLive;

        // Write on writer (`look`), then read on WAL reader pool (`live`, `sinceLooked`, `sight`, `sightChange`).
        yield* live.look(as("dev"), { orgId, space: "tasks" });
        yield* act("rhea", [{ do: "edit", id: api, with: { what: "WAL reader test" } }]);

        const [first] = yield* live
          .live(as("dev"), { orgId, space: "tasks" })
          .pipe(Stream.take(1), Stream.runCollect);
        assert.strictEqual(first?._tag, "ready");

        const since = yield* live.sinceLooked(as("dev"), { orgId, space: "tasks" });
        assert.strictEqual(since.spaces[0]!.total, 1);

        const who = yield* live.sight(as("dev"), { orgId, space: "tasks", record: api });
        assert.include(
          who.people.map((p) => p.id),
          "dev",
        );

        const preview = yield* live.sightChange(as("rhea"), {
          orgId,
          commands: [{ do: "edit", id: api, with: { private: "yes" } }],
        });
        assert.deepEqual(
          preview.loses.map((one) => one.personId),
          ["nita"],
        );
      }).pipe(
        Effect.provide(
          SpaceLive.layer.pipe(
            Layer.provideMerge(SpaceEngine.layer),
            Layer.provideMerge(SpaceRecords.layer),
            Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })),
          ),
        ),
      ),
  );
});

const floor = `space: floor
name: Floor
kinds:
  floors:
    title: name
    fields:
      name: { type: text, need: true }
      boss: { type: person }
  boards:
    title: name
    fields:
      name: { type: text, need: true }
      crew: { type: person, many: true }
      floor: { type: link, to: floors }
    values:
      boss: floor.boss
  cards:
    title: name
    fields:
      name: { type: text, need: true }
      keeper: { words: Keeper, type: person }
      board: { type: link, to: boards }
  slips:
    title: name
    fields:
      name: { type: text, need: true }
      keeper: { words: Keeper, type: person }
  pots:
    title: name
    fields:
      name: { type: text, need: true }
      keeper: { type: person }
      amount: { type: number }
      open_to: { type: person }
    values:
      double: "amount * 2"
    stages: { full: {}, empty: {} }
    moves:
      pour: { from: [full], to: empty }
      fill: { from: [empty], to: full, asks: [name] }
  drops:
    title: name
    fields:
      name: { type: text, need: true }
      pot: { type: link, to: pots }
roles:
  hand:
    cards: { see: "keeper = me or board.crew has me or board.boss = me", do: [] }
    slips: { see: "keeper = me", do: [] }
  passer:
    slips: { see: all, show: [name], do: [] }
  taster:
    pots:
      - { see: all, show: [name], do: [] }
      - { see: "keeper = me", show: [name, amount], do: [] }
    drops: { see: "pot.open_to = me", do: [] }
  counter:
    pots: { see: all, show: [name, double], in_full: [double], do: [] }
screens:
  home:
    all: { list: cards, show: [name] }
`;

describe("SpaceLive over a made-up Space", () => {
  const floorSeed = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const at = `${TODAY}T00:00:00.000Z`;
    yield* TestClock.setTime(1_797_919_200_000);
    yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Floor', ${at})`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
        ('dev', ${orgId}, 'dev', 'Dev', ${at}, 'member'),
        ('mira', ${orgId}, 'mira', 'Mira', ${at}, 'member')`;
    const store = yield* SpaceRecords.SpaceRecords;
    const published = yield* store.publish(orgId, {
      sources: [{ space: "floor", version: 1, body: floor }],
      over: 0,
      checkId: "c1",
      by: "rhea",
    });
    assert.isTrue(published.ok, JSON.stringify(published));
    for (const [person, roles] of [
      ["dev", ["hand", "passer"]],
      ["mira", ["hand"]],
    ] as const)
      yield* store.setRoles(orgId, { space: "floor", person, roles, by: "rhea" });
    const made = yield* act("rhea", [
      { do: "add", kind: "floors", as: "floor", with: { name: "Ground" } },
      {
        do: "add",
        kind: "boards",
        as: "board",
        with: { name: "Plan", floor: "$floor", crew: ["dev"] },
      },
    ]);
    return { floor: idOf(made, "floor"), board: idOf(made, "board") };
  });
  const cards = Effect.fnUntraced(function* (count: number, cells: Record<string, string>) {
    for (let at = 0; at < count; at += 50)
      yield* act(
        "rhea",
        Array.from({ length: Math.min(50, count - at) }, (_, i) => ({
          do: "add" as const,
          kind: "cards",
          with: { name: `Card ${at + i}`, ...cells },
        })),
      );
  });
  const watch = Effect.fnUntraced(function* (name: string) {
    const live = yield* SpaceLive.SpaceLive;
    const heard: Array<AvalonEngineLiveEvent> = [];
    yield* live.live(as(name), { orgId, space: "floor" }).pipe(
      Stream.runForEach((event) => Effect.sync(() => void heard.push(event))),
      Effect.forkChild,
    );
    yield* flushBursts;
    return heard;
  });

  it.effect(
    "hears of the one card lost behind hundreds that stay, and counts every card lost",
    () =>
      Effect.gen(function* () {
        const { board } = yield* floorSeed;
        yield* cards(520, { board, keeper: "dev" });
        yield* cards(260, { board, keeper: "rhea" });
        const live = yield* SpaceLive.SpaceLive;
        const commands: ReadonlyArray<AvalonEngineCommand> = [
          { do: "edit", id: board, with: { crew: [] } },
        ];
        const { loses } = yield* live.sightChange(as("rhea"), { orgId, commands });
        assert.lengthOf(loses, 1);
        assert.strictEqual(loses[0]!.personId, "dev");
        assert.strictEqual(loses[0]!.kind, "cards");
        assert.strictEqual(loses[0]!.alsoCount, 259);

        const heard = yield* watch("dev");
        yield* act("rhea", commands);
        yield* flushBursts;
        assert.lengthOf(heard, 2);
        assert.deepStrictEqual(heard[1]?._tag === "changed" && heard[1].kinds, ["cards"]);
      }).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect("hears of a card won or lost two links up", () =>
    Effect.gen(function* () {
      const made = yield* floorSeed;
      yield* act("rhea", [{ do: "edit", id: made.board, with: { crew: [] } }]);
      yield* cards(1, { board: made.board, keeper: "rhea" });
      const heard = yield* watch("mira");
      yield* act("rhea", [{ do: "edit", id: made.floor, with: { name: "Ground floor" } }]);
      yield* flushBursts;
      assert.lengthOf(heard, 1);
      yield* act("rhea", [{ do: "edit", id: made.floor, with: { boss: "mira" } }]);
      yield* flushBursts;
      assert.lengthOf(heard, 2);
      const live = yield* SpaceLive.SpaceLive;
      const { loses } = yield* live.sightChange(as("rhea"), {
        orgId,
        commands: [{ do: "edit", id: made.floor, with: { boss: "dev" } }],
      });
      assert.deepStrictEqual(
        loses.map((one) => [one.personId, one.recordTitle]),
        [["mira", "Card 0"]],
      );
    }).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect("says a record changed only when what this person sees of it did", () =>
    Effect.gen(function* () {
      yield* floorSeed;
      const store = yield* SpaceRecords.SpaceRecords;
      const live = yield* SpaceLive.SpaceLive;
      for (const [person, role] of [
        ["dev", "taster"],
        ["mira", "counter"],
      ] as const)
        yield* store.setRoles(orgId, { space: "floor", person, roles: [role], by: "rhea" });
      const made = yield* act("rhea", [
        { do: "add", kind: "pots", as: "pot", with: { name: "Blue", amount: 1, keeper: "mira" } },
        { do: "add", kind: "drops", with: { name: "First", pot: "$pot" } },
      ]);
      const pot = idOf(made, "pot");
      yield* live.look(as("dev"), { orgId, space: "floor" });
      const dev = yield* watch("dev");
      const mira = yield* watch("mira");
      /** Which kinds each of them hears changed. */
      const heard = Effect.fnUntraced(function* (command: AvalonEngineCommand) {
        const from = [dev.length, mira.length];
        assert.strictEqual((yield* act("rhea", [command]))._tag, "done");
        yield* flushBursts;
        return [dev, mira].map((all, at) =>
          all.slice(from[at]).flatMap((event) => (event._tag === "changed" ? event.kinds : [])),
        );
      });
      const edit = (cells: Record<string, string | number>): AvalonEngineCommand => ({
        do: "edit",
        id: pot,
        with: cells,
      });
      // Dev reads amounts only on his own pots. Mira never does, but what she reads is worked out from it.
      assert.deepStrictEqual(yield* heard(edit({ amount: 5 })), [[], ["pots"]]);
      assert.deepStrictEqual(yield* heard({ do: "move", id: pot, by: "pour" }), [[], []]);
      assert.deepStrictEqual(yield* heard(edit({ keeper: "rhea" })), [[], []]);
      const { spaces } = yield* live.sinceLooked(as("dev"), { orgId, space: "floor" });
      assert.strictEqual(spaces[0]!.total, 0);
      // A field he can't read opens a record under it to him, then more of the pot itself.
      assert.deepStrictEqual(yield* heard(edit({ open_to: "dev" })), [["drops"], []]);
      assert.deepStrictEqual(yield* heard(edit({ keeper: "dev" })), [["pots"], []]);
      assert.deepStrictEqual(yield* heard(edit({ amount: 6 })), [["pots"], ["pots"]]);
      assert.deepStrictEqual(yield* heard(edit({ keeper: "mira" })), [["pots"], []]);
      // A move that fills in a field they read is news of that field.
      assert.deepStrictEqual(
        yield* heard({ do: "move", id: pot, by: "fill", with: { name: "Green" } }),
        [["pots"], ["pots"]],
      );
    }).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect("a long run of hidden changes says nothing and hides nothing", () =>
    Effect.gen(function* () {
      yield* floorSeed;
      const live = yield* SpaceLive.SpaceLive;
      yield* live.look(as("dev"), { orgId, space: "floor" });
      const [opened] = yield* watch("dev");
      const since = () =>
        live
          .live(as("dev"), { orgId, space: "floor", after: opened!.cursor })
          .pipe(Stream.take(1), Stream.runCollect);

      const engine = yield* SpaceEngine.SpaceEngine;
      const { seq } = yield* engine.page(as("dev"), { orgId, space: "floor" });
      const sincePage = live
        .live(as("dev"), { orgId, space: "floor", seq })
        .pipe(Stream.take(1), Stream.runCollect);

      yield* cards(510, { keeper: "rhea" });
      assert.strictEqual((yield* since())[0]?._tag, "ready");
      assert.strictEqual((yield* sincePage)[0]?._tag, "ready");

      yield* cards(1, { keeper: "dev" });
      yield* cards(510, { keeper: "rhea" });
      const [event] = yield* since();
      assert.strictEqual((yield* sincePage)[0]?._tag, "changed");
      assert.deepStrictEqual(event?._tag === "changed" && [event.kinds, event.reload], [
        ["cards"],
        undefined,
      ]);
      const { spaces } = yield* live.sinceLooked(as("dev"), { orgId, space: "floor" });
      assert.strictEqual(spaces[0]!.total, 1);
      assert.isFalse(spaces[0]!.capped);
    }).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect("tells someone who can open a record but not change it only that they may not", () =>
    Effect.gen(function* () {
      const { board } = yield* floorSeed;
      const made = yield* act("rhea", [
        { do: "add", kind: "cards", as: "card", with: { name: "Card", keeper: "mira", board } },
      ]);
      const commands: ReadonlyArray<AvalonEngineCommand> = [
        { do: "edit", id: idOf(made, "card"), with: { keeper: "rhea" } },
      ];
      const live = yield* SpaceLive.SpaceLive;
      const asked = yield* live.sightChange(as("dev"), { orgId, commands });
      const done = yield* act("dev", commands);
      assert.deepStrictEqual(asked, {
        loses: [],
        gains: [],
        refused: done._tag === "refused" ? done.say : "",
      });
      const owner = yield* live.sightChange(as("rhea"), { orgId, commands });
      assert.deepStrictEqual(
        owner.loses.map((one) => one.personId),
        ["mira"],
      );
    }).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect("never explains someone's sight by a field the asker can't read on that record", () =>
    Effect.gen(function* () {
      yield* floorSeed;
      const made = yield* act("rhea", [
        { do: "add", kind: "slips", as: "slip", with: { name: "Slip", keeper: "mira" } },
      ]);
      const live = yield* SpaceLive.SpaceLive;
      const whyMira = (asker: string) =>
        Effect.map(
          live.sight(as(asker), { orgId, space: "floor", record: idOf(made, "slip") }),
          ({ people }) => people.find((one) => one.id === "mira")?.why,
        );
      assert.strictEqual(yield* whyMira("rhea"), "Keeper");
      assert.strictEqual(yield* whyMira("dev"), "Role in Floor");
    }).pipe(Effect.provide(makeTestLayer())),
  );
});

describe("who may ask what a change would do to sight", () => {
  it.effect("answers only those who could make the change, and saves nothing", () =>
    Effect.gen(function* () {
      const { api, secret } = yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const live = yield* SpaceLive.SpaceLive;
      const engine = yield* SpaceEngine.SpaceEngine;
      const hide = (id: string): ReadonlyArray<AvalonEngineCommand> => [
        { do: "edit", id, with: { private: "yes" } },
      ];
      const ask = (name: string, commands: ReadonlyArray<AvalonEngineCommand>) =>
        live.sightChange(as(name), { orgId, commands });
      const saved = sql`SELECT
        (SELECT COUNT(*) FROM avalon_engine_changes) AS changes,
        (SELECT COUNT(*) FROM avalon_engine_requests) AS requests,
        (SELECT COUNT(*) FROM avalon_engine_ids) AS ids`;
      const before = yield* saved;

      // The owner and the person whose task it is may make this change, so they are told.
      for (const name of ["rhea", "dev"])
        assert.include(
          (yield* ask(name, hide(api))).loses.map((one) => one.personId),
          "nita",
        );
      // Dev can't open the secret task, so it answers as one that isn't there.
      const hidden = yield* ask("dev", hide(secret));
      const missing = yield* ask("dev", hide("tasks:99999"));
      assert.deepStrictEqual(hidden, missing);
      assert.isEmpty(hidden.loses);
      assert.isEmpty(hidden.gains);
      assert.deepStrictEqual(yield* saved, before);
      const done = yield* act("dev", hide(secret));
      assert.strictEqual(done._tag === "refused" && done.say, hidden.refused);

      yield* engine.pause(as("rhea"), { orgId, space: "tasks", paused: true });
      const paused = yield* act("rhea", hide(api));
      assert.deepStrictEqual(yield* ask("rhea", hide(api)), {
        loses: [],
        gains: [],
        refused: paused._tag === "refused" ? paused.say : "",
      });

      // Someone removed, and someone from nowhere, get no answer.
      yield* sql`UPDATE avalon_people SET removed_at = ${`${TODAY}T01:00:00.000Z`}
        WHERE person_id = 'dev'`;
      for (const name of ["dev", "stranger"]) {
        const refused = yield* Effect.flip(ask(name, hide(api)));
        assert.strictEqual(refused._tag, "AvalonChatError");
        assert.notStrictEqual(refused.reason, "unavailable");
      }
      const outside = yield* Effect.flip(live.sightChange([], { orgId, commands: hide(api) }));
      assert.notStrictEqual(outside.reason, "unavailable");
    }).pipe(Effect.provide(makeTestLayer())),
  );
});
