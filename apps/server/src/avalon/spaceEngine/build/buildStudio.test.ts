import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineCheckReport } from "@t3tools/contracts/avalonEngine";
import { AvalonEngineBuildRpcs } from "@t3tools/contracts/avalonEngineBuild";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { ServerConfig } from "../../../config.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import { ENGINE_ID } from "../checker/engineId.ts";
import { checkOnce } from "../checker/full.ts";
import { ofThisSearch, shippedPasses } from "../checker/passes.ts";
import { rememberMany, undoMany } from "../many/batches.ts";
import { askerIn } from "../service/SpaceEngine.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import { makeMemoryStore } from "../service/memoryStore.ts";
import { bodyOf } from "../starters/bodies.ts";
import { starterSources } from "../starters/starters.ts";
import { rememberBatch, undoTransferBatch } from "../transfer/batches.ts";
import type { SpaceStore } from "../types.ts";
import { makeSpaceBuild } from "./build.ts";
import { makeBuildStudio } from "./buildStudio.ts";
import { memoryDrafts, sqlDrafts, type DraftStore } from "./drafts.ts";

const orgId = AvalonOrgId.make("org");
const owner = { orgId, personId: "rhea", owner: true };
const member = { orgId, personId: "zoya", owner: false };

const SAMPLE_YAML_V1 = `space: bookings
name: Bookings
kinds:
  visits:
    title: note
    words: { one: Visit, many: Visits, add: New visit }
    fields:
      note: { words: Note, type: text, need: true }
      staff: { words: Staff, type: person, start: me }
      fee: { words: Fee, type: money }
    stages:
      open: { words: Booked }
      done: { words: Completed }
    moves:
      finish: { words: Complete, from: [open], to: done }
    done: "stage = 'done'"
roles:
  staff:
    visits:
      see: "staff = me"
      show: [note, stage, staff]
      do: [finish]
screens:
  home:
    visits: { list: visits, show: [note, stage, staff, fee] }
examples:
  - say: Rhea books a visit for Zoya.
    today: 2026-12-22
    me: rhea
    steps:
      - { add: visits, as: v1, with: { note: Morning checkup, staff: zoya, fee: 500 } }
      - { add: visits, as: v2, with: { note: Afternoon follow-up, staff: rhea, fee: 800 } }
`;

const SAMPLE_YAML_V2 = SAMPLE_YAML_V1.replace(
  "      fee: { words: Fee, type: money }",
  "      fee: { words: Fee, type: money }\n      room: { words: Room, type: text }",
);

const makeStudio = (options?: {
  readonly store?: SpaceStore;
  readonly drafts?: DraftStore;
  /** What each check says, in place of a real search. */
  readonly says?: () => Effect.Effect<AvalonEngineCheckReport["result"]>;
}) => {
  const store = options?.store ?? makeMemoryStore({ sources: [], today: () => "2026-12-22" });
  const drafts = options?.drafts ?? memoryDrafts();
  const people = () =>
    Effect.succeed([
      { id: "rhea", name: "Rhea Kapoor", owner: true, here: true },
      { id: "meera", name: "Meera Iyer", owner: true, here: true },
      { id: "zoya", name: "Zoya Sheikh", owner: false, here: true },
    ]);
  const says = options?.says;
  const build = makeSpaceBuild({
    store,
    drafts,
    people,
    engine: ENGINE_ID,
    check: (ask) =>
      Stream.fromEffect(
        Effect.gen(function* () {
          const report: AvalonEngineCheckReport =
            says === undefined
              ? // As the app: an unchanged ready-made Space was searched before it shipped.
                checkOnce(ask, { known: ofThisSearch(shippedPasses()) }).report!
              : {
                  result: yield* says(),
                  problems: [],
                  notices: [],
                  unchecked: [],
                  states: 0,
                  ms: 0,
                  engine: ENGINE_ID,
                };
          return { _tag: "finished" as const, checkId: "chk-1", report };
        }),
      ),
  });
  const studio = makeBuildStudio({ build, store, drafts, people });
  const pick = (space: string) =>
    studio.starters(owner).pipe(
      Effect.map(({ starters }) => ({
        space,
        revision: starters.find((one) => one.space === space)!.revision!,
      })),
    );
  const add = (space: string) =>
    Effect.flatMap(pick(space), (input) => studio.starterAdd(owner, input));
  return { store, build, studio, pick, drafts, add };
};

it.effect("lists ready-made starters, previews them by role, and drafts prerequisites on use", () =>
  Effect.gen(function* () {
    const { studio, store, build } = makeStudio();
    const denied = yield* studio.starters(member).pipe(Effect.flip);
    assert.strictEqual(denied.reason, "not_allowed");

    const { starters } = yield* studio.starters(owner);
    assert.isAbove(starters.length, 0);
    const first = starters[0]!;
    assert.strictEqual(first.status, "available");

    const preview = yield* studio.starterPage(owner, { space: first.space });
    assert.strictEqual(preview.page.space.space, first.space);
    assert.isAbove(preview.roles.length, 0);

    // Previewing a starter never writes to the live store.
    const companyBefore = yield* store.company(orgId);
    assert.strictEqual(companyBefore.sources.length, 0);

    const picked = starters.find((one) => one.needs.length > 0) ?? first;
    const used = yield* build.startReady(owner, picked.space);
    assert.strictEqual(used.draft.space, picked.space);
    for (const need of picked.needs)
      assert.include(
        used.beside.map((one) => one.space),
        need.space,
      );
  }),
);

it.effect(
  "tries sample records as any role, isolates sandbox writes, resets, and reports diffs",
  () =>
    Effect.gen(function* () {
      const { build, studio, store } = makeStudio();
      yield* build.draftSave(owner, { space: "bookings", body: SAMPLE_YAML_V1 });

      const info1 = yield* studio.studio(owner, { draftId: "bookings" });
      assert.strictEqual(info1.rev, 1);
      assert.strictEqual(info1.savedBy?.name, "Rhea Kapoor");
      assert.include(
        info1.roles.map((r) => r.id),
        "staff",
      );
      assert.isEmpty(info1.sinceLive, "nothing is live to compare it with");
      assert.strictEqual(info1.sandboxDirty, false);

      // Owner sees both visits (including fee); staff role only sees Zoya's visit and no fee column.
      const ownerPage = yield* studio.tryPage(owner, { draftId: "bookings" });
      const ownerList = ownerPage.blocks.find((b) => b._tag === "list");
      assert.isDefined(ownerList);
      if (ownerList._tag !== "list") throw new Error("expected list");
      assert.strictEqual(ownerList.rows.length, 2);

      const staffPage = yield* studio.tryPage(owner, { draftId: "bookings", role: "staff" });
      const staffList = staffPage.blocks.find((b) => b._tag === "list");
      assert.isDefined(staffList);
      if (staffList._tag !== "list") throw new Error("expected list");
      assert.strictEqual(staffList.rows.length, 1);
      assert.isFalse(staffList.columns.some((col) => col.name === "fee"));

      // Trying an add as Owner succeeds in the sandbox; staff is refused because staff can't add.
      const staffRefused = yield* studio.tryAct(owner, {
        draftId: "bookings",
        role: "staff",
        requestId: "req-1",
        commands: [{ do: "add", kind: "visits", with: { note: "Walk-in" } }],
      });
      assert.strictEqual(staffRefused._tag, "refused");

      const ownerAdded = yield* studio.tryAct(owner, {
        draftId: "bookings",
        requestId: "req-2",
        commands: [{ do: "add", kind: "visits", with: { note: "Evening walk-in" } }],
      });
      assert.strictEqual(ownerAdded._tag, "done");
      assert.isEmpty((yield* store.company(orgId)).sources);
      assert.strictEqual(
        (yield* studio.tryReset(member, { draftId: "bookings" }).pipe(Effect.flip)).reason,
        "not_allowed",
      );

      const afterAdd = yield* studio.tryPage(owner, { draftId: "bookings" });
      const afterList = afterAdd.blocks.find((b) => b._tag === "list");
      assert.isDefined(afterList);
      if (afterList._tag !== "list") throw new Error("expected list");
      assert.strictEqual(afterList.rows.length, 3);

      const dirtyInfo = yield* studio.studio(owner, { draftId: "bookings" });
      assert.strictEqual(dirtyInfo.sandboxDirty, true);

      // Reset returns to the original 2 sample records.
      yield* studio.tryReset(owner, { draftId: "bookings" });
      const afterReset = yield* studio.tryPage(owner, { draftId: "bookings" });
      const resetList = afterReset.blocks.find((b) => b._tag === "list");
      assert.isDefined(resetList);
      if (resetList._tag !== "list") throw new Error("expected list");
      assert.strictEqual(resetList.rows.length, 2);

      // Updating the draft produces a plain-word sinceLast diff.
      yield* build.draftSave(owner, { space: "bookings", body: SAMPLE_YAML_V2 });
      const info2 = yield* studio.studio(owner, { draftId: "bookings" });
      assert.strictEqual(info2.rev, 2);
      assert.isTrue(info2.sinceLast.some((line) => line.toLowerCase().includes("room")));
    }),
);

it.effect("sample records are read on the day their story ends", () =>
  Effect.gen(function* () {
    const { build, studio } = makeStudio();
    const body = `space: warranties
name: Warranties
kinds:
  warranties:
    title: item
    fields:
      item: {type: text, need: true}
      expires: {type: date, need: true}
      owner: {type: person, need: true, start: "me"}
    stages: {active: {}, closed: {}}
    moves:
      close: {from: [active], to: closed}
      reopen: {from: [closed], to: active}
    values:
      expired: "if(stage = 'active' and expires < today, 'yes', 'no')"
    done: "stage = 'closed'"
    waits: {on: owner, by: expires, while: "stage = 'active'"}
figures:
  expired_count: "count(warranties where expired = 'yes')"
screens:
  home:
    now: {figures: [expired_count]}
    all: {list: warranties, show: [item, expires, stage], sort: expires}
examples:
  - say: A warranty expires once its day has passed.
    today: 2026-12-22
    me: rhea
    steps:
      - {add: warranties, as: lap, with: {item: Studio laptop, expires: 2026-12-24}}
      - {day: 2026-12-26}
      - {expect: {expired_count: 1, lap.expired: "yes"}}
`;
    yield* build.draftSave(owner, { space: "warranties", body });
    const page = yield* studio.tryPage(owner, { draftId: "warranties" });
    assert.strictEqual(page.today, "2026-12-26");
    const figures = page.blocks.find((block) => block._tag === "figures");
    const list = page.blocks.find((block) => block._tag === "list");
    assert.strictEqual(figures?._tag === "figures" ? figures.items[0]?.value : undefined, 1);
    assert.strictEqual(list?._tag === "list" ? list.rows[0]?.late : undefined, true);
  }),
);

it.effect("says when a draft's examples take too much working out, and goes on answering", () =>
  Effect.gen(function* () {
    const { build, studio } = makeStudio();
    // Each is counted against every other in thirty ways.
    const ways = Array.from({ length: 30 }, (_, at) => `way${at}`);
    const unlike = Array.from({ length: 30 }, () => "name != this.name").join(" and ");
    const deep = `space: deep
name: Deep
kinds:
  items:
    title: name
    fields:
      name: {type: text, need: true}
    values:
${ways.map((way) => `      ${way}: "count(items where ${unlike})"`).join("\n")}
      others: "${ways.join(" + ")}"
roles:
  staff:
    items: {see: all, show: all, do: [add]}
screens:
  home:
    all: {list: items, show: [name, others]}
examples:
  - say: Forty of them
    today: 2026-12-22
    steps:
${Array.from({ length: 40 }, (_, at) => `      - {add: items, as: n${at}, with: {name: n${at}}}`).join("\n")}
`;
    const saved = yield* build.draftSave(owner, { space: "deep", body: deep });
    assert.deepStrictEqual(saved.problems, []);
    const no = yield* Effect.flip(studio.tryPage(owner, { draftId: "deep" }));
    assert.strictEqual(no.reason, "limit");
    assert.include(no.message, "works through too much");
    // A few of them are no trouble.
    const few = deep.split("\n").filter((line) => !/as: n(?:[5-9]|\d\d)/.test(line));
    yield* build.draftSave(owner, { space: "deep", body: few.join("\n") });
    const page = yield* studio.tryPage(owner, { draftId: "deep" });
    assert.include(JSON.stringify(page), "n4");
  }),
);

it.effect("one tap puts an unchanged ready-made Space live, and never one somebody changed", () =>
  Effect.gen(function* () {
    const { build, store, studio, pick } = makeStudio();
    const clients = yield* pick("clients");
    const live = Effect.map(store.company(orgId), ({ sources }) => sources.map((one) => one.space));
    assert.strictEqual(
      (yield* studio.starterAdd(member, clients).pipe(Effect.flip)).reason,
      "not_allowed",
    );

    const stale = { ...clients, revision: "earlier" };
    assert.strictEqual(
      (yield* studio.starterPage(owner, stale).pipe(Effect.flip)).reason,
      "invalid_state",
    );
    assert.strictEqual(
      (yield* studio.starterAdd(owner, stale).pipe(Effect.flip)).reason,
      "invalid_state",
    );
    assert.deepStrictEqual(yield* live, []);

    // What Projects can't do without is being changed, so its tap would put that live unread.
    yield* build.startReady(owner, "clients");
    const { body } = yield* build.draft(owner, "clients");
    yield* build.draftSave(owner, {
      space: "clients",
      body: body.replace("name: Clients", "name: Buyers"),
    });
    assert.strictEqual(
      (yield* studio.starterAdd(owner, clients).pipe(Effect.flip)).reason,
      "invalid_state",
    );
    assert.strictEqual(
      (yield* studio.starterAdd(owner, yield* pick("projects")).pipe(Effect.flip)).reason,
      "invalid_state",
    );
    assert.deepStrictEqual(yield* live, []);

    yield* build.draftSave(owner, { space: "clients", body });
    for (const tap of ["first", "again"])
      assert.deepStrictEqual(yield* studio.starterAdd(owner, clients), {
        _tag: "added",
        space: "clients",
        ...(tap === "first" ? { asks: ["clients"] } : {}),
      });
    assert.include(yield* live, "clients");
    const { starters } = yield* studio.starters(owner);
    assert.strictEqual(starters.find((one) => one.space === "clients")?.status, "live");
    // A late tap from an old list cannot undo another owner's Archive.
    yield* build.archive(owner, "clients");
    assert.strictEqual(
      (yield* studio.starterAdd(owner, clients).pipe(Effect.flip)).reason,
      "invalid_state",
    );
    assert.notInclude(yield* live, "clients");
  }),
);

it.effect("an older phone calling starterAdd without revision is told plainly to update", () =>
  Effect.gen(function* () {
    const decodeStarterAdd = Schema.decodeUnknownEffect(
      AvalonEngineBuildRpcs.find((one) => one._tag === "avalon.engine.build.starterAdd")!
        .payloadSchema,
    );
    const decoded = yield* decodeStarterAdd({ orgId, space: "clients" } as unknown);
    const { studio, store } = makeStudio();
    const refused = yield* studio.starterAdd(owner, decoded).pipe(Effect.flip);
    assert.strictEqual(refused.reason, "invalid_state");
    assert.strictEqual(refused.message, "Update Avalon Flow to add ready-made Spaces.");
    assert.deepStrictEqual((yield* store.company(orgId)).sources, []);
  }),
);

it.effect("two owners who add at once are both told it is there", () =>
  Effect.gen(function* () {
    const meera = { orgId, personId: "meera", owner: true };
    // The same Space, and one that stands on it.
    for (const second of ["clients", "projects"]) {
      // Neither check answers before both owners are waiting for one, so each publishes over the other.
      const both = yield* Latch.make();
      let checking = 0;
      const { studio, store, pick } = makeStudio({
        says: () =>
          Effect.suspend(() => ((checking += 1) === 2 ? both.open : both.await)).pipe(
            Effect.as("passed" as const),
          ),
      });
      const clients = yield* pick("clients");
      const added = yield* Effect.all(
        [studio.starterAdd(owner, clients), studio.starterAdd(meera, yield* pick(second))],
        { concurrency: "unbounded" },
      );
      assert.deepStrictEqual(
        added.map(({ _tag, space }) => ({ _tag, space })),
        [
          { _tag: "added", space: "clients" },
          { _tag: "added", space: second },
        ],
      );
      const live = (yield* store.company(orgId)).sources.map((one) => one.space);
      assert.strictEqual(new Set(live).size, live.length);
    }
  }),
);

it.effect("a check that didn't finish is tried again by the next tap", () =>
  Effect.gen(function* () {
    let checks = 0;
    const { studio, store, pick } = makeStudio({
      says: () => Effect.sync(() => ((checks += 1) === 1 ? "unfinished" : "passed")),
    });
    const clients = yield* pick("clients");
    const first = yield* studio.starterAdd(owner, clients);
    assert.strictEqual(first._tag, "failed");
    assert.deepStrictEqual((yield* store.company(orgId)).sources, []);
    const again = yield* studio.starterAdd(owner, clients);
    assert.strictEqual(again._tag, "added");
  }),
);

const fileLayer = SpaceRecords.layer.pipe(
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-starter-" })),
  Layer.provideMerge(NodeServices.layer),
);

const fileStudio = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Acme', '2026-12-22T00:00:00.000Z')`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', '2026-12-22T00:00:00.000Z', 'owner')`;
  return makeStudio({ store: yield* SpaceRecords.SpaceRecords, drafts: yield* sqlDrafts });
});

it.effect("Add names the archived Space that stopped it, then works after Bring back", () =>
  Effect.gen(function* () {
    const { build, add, store } = yield* fileStudio;
    assert.strictEqual((yield* add("clients"))._tag, "added");
    yield* store.pause(orgId, "clients", true, "rhea");
    const archived = yield* build.archive(owner, "clients");
    for (const space of ["tasks", "invoices"]) {
      const error = yield* add(space).pipe(Effect.flip);
      assert.strictEqual(error.message, "Clients is archived. Bring it back first.");
    }
    assert.deepStrictEqual((yield* build.archived(owner)).spaces, [archived]);
    assert.strictEqual((yield* build.bringBack(owner, { space: "clients" }))._tag, "live");
    assert.isTrue((yield* store.company(orgId)).paused.has("clients"));
    assert.strictEqual((yield* add("tasks"))._tag, "added");
    yield* build.archive(owner, "tasks");
    assert.strictEqual((yield* add("projects"))._tag, "added");
  }).pipe(Effect.provide(fileLayer)),
);

it.effect("Add uses today's Projects after Invoices brought an older copy along", () =>
  Effect.gen(function* () {
    const { add, store, drafts, build } = yield* fileStudio;
    const old = bodyOf("before/projects.1");
    const asleep = ["projects", "deals", "tasks"];
    const sources = starterSources()
      .filter(({ space }) => ["clients", "invoices", ...asleep].includes(space))
      .map((one) => (one.space === "projects" ? { ...one, body: old } : one));
    const seeded = yield* store.publish(orgId, {
      sources,
      over: 0,
      checkId: "old-host",
      by: "rhea",
      notes: asleep.map((space) => ({ did: "asleep" as const, space, engine: ENGINE_ID })),
    });
    assert.isTrue(seeded.ok);
    yield* drafts.save(
      {
        orgId,
        space: "projects",
        body: old,
        rev: 1,
        at: 0,
        by: "rhea",
        brought: true,
        keepBoth: [],
      },
      undefined,
    );
    assert.deepStrictEqual(yield* build.draftCards(owner), []);
    // Add's own draft from a check that didn't finish is not someone's change.
    const stopped = makeStudio({ store, drafts, says: () => Effect.succeed("unfinished") });
    assert.strictEqual((yield* stopped.add("projects"))._tag, "failed");
    assert.strictEqual((yield* add("projects"))._tag, "added");
    const company = yield* store.company(orgId);
    assert.isFalse(company.asleep.has("projects"));
    assert.strictEqual(
      company.sources.find((one) => one.space === "projects")?.body,
      bodyOf("projects"),
    );
  }).pipe(Effect.provide(fileLayer)),
);

it.effect("a new Space cannot inherit a removed task by replacing archived Tasks", () =>
  Effect.gen(function* () {
    const { add, build, store } = yield* fileStudio;
    yield* add("clients");
    yield* add("tasks");
    const who = { id: "rhea", owner: true, roles: [] };
    const task = yield* store.act(orgId, who, {
      requestId: "task",
      via: "app",
      commands: [{ do: "add", kind: "tasks", with: { what: "Check the roof" } }],
    });
    if (!("wrote" in task)) throw new Error(JSON.stringify(task));
    const id = task.wrote[0]!.id;
    yield* store.act(orgId, who, {
      requestId: "remove",
      via: "app",
      commands: [{ do: "reverse", id }],
    });
    yield* build.archive(owner, "tasks");
    const body = bodyOf("tasks")
      .replace("space: tasks", "space: chores")
      .replace("name: Tasks", "name: Chores");
    const company = yield* store.company(orgId);
    const result = yield* store.publish(orgId, {
      sources: company.sources.map((one) =>
        one.space === "tasks" ? { space: "chores", version: 1, body } : one,
      ),
      over: company.definition,
      checkId: "chores",
      by: "rhea",
    });
    assert.isFalse(result.ok);
    if (!result.ok) assert.include(result.say, "Tasks");
    assert.strictEqual((yield* build.bringBack(owner, { space: "tasks" }))._tag, "live");
  }).pipe(Effect.provide(fileLayer)),
);

it.effect("bulk and import Undo wait until the Space is brought back", () =>
  Effect.gen(function* () {
    const { add, build, store } = yield* fileStudio;
    yield* add("tasks");
    const asker = yield* askerIn(
      store,
      [{ _tag: "person", orgId, personId: AvalonPersonId.make("rhea") }],
      orgId,
    );
    const added = yield* store.act(orgId, asker.who, {
      requestId: "from-file",
      via: "app",
      commands: [{ do: "add", kind: "tasks", with: { what: "Check the roof" } }],
    });
    if (!("wrote" in added)) throw new Error(JSON.stringify(added));
    yield* rememberBatch(asker, "file", added.seq, added.wrote, {
      space: "tasks",
      kind: "tasks",
      kindLabel: "Tasks",
      skipped: 0,
      file: null,
    });
    const undoImport = undoTransferBatch(asker, { orgId, batch: "file" });
    yield* build.archive(owner, "tasks");
    const message = "Tasks is archived. Bring it back first.";
    assert.strictEqual((yield* Effect.flip(undoImport)).message, message);
    yield* build.bringBack(owner, { space: "tasks" });
    yield* add("clients");
    const id = added.wrote[0]!.id;
    const removed = yield* store.act(orgId, asker.who, {
      requestId: "bulk",
      via: "many:bulk",
      commands: [{ do: "reverse", id }],
    });
    if (!("wrote" in removed)) throw new Error(JSON.stringify(removed));
    yield* rememberMany(asker, "bulk", removed.seq, removed.wrote, {
      did: "remove",
      changes: 1,
      undo: true,
    });
    yield* build.archive(owner, "tasks");
    assert.strictEqual((yield* Effect.flip(undoMany(asker, "bulk"))).message, message);
    assert.strictEqual((yield* Effect.flip(undoImport)).message, message);
    assert.deepStrictEqual(
      yield* store.takeBack(orgId, asker.who, { dry: true, via: "dry", records: added.wrote }),
      { no: message },
    );
    yield* build.bringBack(owner, { space: "tasks" });
    assert.strictEqual((yield* undoMany(asker, "bulk")).changes, 1);
    assert.strictEqual((yield* store.record(orgId, asker.who, id))?.cells.what, "Check the roof");
  }).pipe(Effect.provide(fileLayer)),
);
