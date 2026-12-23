import "../chat/AvalonChatService.ts";
import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AvalonAgentId,
  AvalonChatError,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordKey,
  AvalonSpaceRowsInput,
  AvalonSpaceChildRowsResult,
  AvalonSpaceView,
  AvalonSpaceOpenedRecord,
  type AvalonSpaceRowsResult,
  ThreadId,
} from "@t3tools/contracts";
import { scopesNamed } from "../access/AvalonScopes.testkit.ts";
import * as Config from "effect/Config";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Tracer from "effect/Tracer";
import * as TestClock from "effect/testing/TestClock";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../../config.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import * as AvalonRefreshHub from "../chat/AvalonRefreshHub.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import * as AvalonShell from "../shell/AvalonShell.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as Deals from "../work/deals.ts";
import * as AvalonRecords from "../work/AvalonRecords.ts";
import * as Clients from "../work/ownerClients.ts";
import * as Money from "../work/ownerMoney.ts";
import * as Work from "../work/ownerWork.ts";
import { wireBytes } from "../wireBudget.testkit.ts";
import budget from "../avalonWireBudget.json" with { type: "json" };
import { listDef } from "../work/registers.ts";
import { baseRows } from "./workSources.ts";
import { registerRelations } from "./registerRelations.ts";
import * as AvalonSpaces from "./AvalonSpaces.ts";

// Invented company, people, prospects and deals only.
const orgId = AvalonOrgId.make("org");
const at = "2026-12-01T00:00:00.000Z";
const who = (name: string) => [
  { _tag: "person" as const, orgId, personId: AvalonPersonId.make(name) },
];
const owner = who("rhea")[0]!;

const database = (storage: "memory" | "file") =>
  Layer.mergeAll(
    AvalonRecords.layer,
    Layer.mock(AvalonIdentity)({
      owner,
      isAgentThread: () => true,
      isLeadThread: () => true,
      resolveAgent: () =>
        Effect.succeed({
          _tag: "agent" as const,
          orgId,
          agentId: AvalonAgentId.make("chief"),
          ownerPersonId: AvalonPersonId.make("rhea"),
          threadId: ThreadId.make("lead-thread"),
        }),
    }),
    Layer.mock(AvalonLevelGate)({
      ask: () =>
        Effect.fail(new AvalonChatError({ reason: "unavailable", message: "No chat here." })),
    }),
    AvalonRefreshHub.layer,
    AvalonShell.layer,
  ).pipe(
    Layer.provideMerge(AvalonEventQueue.layer),
    Layer.provideMerge(AvalonPersistence.layer),
    Layer.provideMerge(makeMigratedSqliteLayer({ storage })),
    Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-spaces-perf-" })),
    Layer.provideMerge(NodeServices.layer),
  );

const layer = database("memory");

// From the shell that runs it: how many to seed, and where to keep the numbers.
const fromShell = <A>(config: Config.Config<A>) =>
  config.pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv())));
const SIZE = fromShell(Config.Int("AVALON_PERF_PROSPECTS").pipe(Config.withDefault(5_000)));
/** One deal for every five prospects, and never fewer than a thousand. */
const dealsFor = (size: number) => Math.max(1_000, Math.floor(size / 5));

/** `prospects` invented prospects with deals, or as many plain clients and no deal at all. */
const seedMany = (count: number, kind: "prospect" | "client") =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
      ('zoya', ${orgId}, 'zoya', 'Zoya', ${at}, NULL)`;
    yield* scopesNamed(orgId);
    yield* sql`UPDATE avalon_people SET sees_clients = 1 WHERE person_id = 'zoya'`;
    yield* scopesNamed(orgId);
    // One through the services first, so the lists exist as they would.
    const first = yield* Clients.createParty([owner], {
      orgId,
      name: "Invented First Company",
      clientRequestId: "first",
      ...(kind === "prospect" ? { prospect: true as const } : {}),
    });
    if (kind === "prospect")
      yield* Deals.create([owner], {
        orgId,
        party: first.key,
        title: "Invented first deal",
        clientRequestId: "first-deal",
        value: { minor: 1_000, currency: "EUR" },
      });
    const base = Date.parse(at);
    type Row = Record<string, string | number | null>;
    const record = (n: number, register: string, extra: Row): Row => ({
      org_id: orgId,
      record_id: `rec-${register}-${n}`,
      register_id: register,
      key: register === "clients" ? `CL-${n + 1}` : `DL-${n + 1}`,
      title: register === "clients" ? `Invented Company ${n}` : `Invented deal ${n}`,
      state: "open",
      owner_kind: "person",
      owner_id: n % 3 === 0 ? "zoya" : "rhea",
      side: "ours",
      category: register === "clients" ? kind : null,
      sensitive: 0,
      confirmed: 1,
      notes: "",
      fields_json: "{}",
      rev: 1,
      created_by_kind: "person",
      created_by_id: "rhea",
      origin_key: `perf-${register}-${n}`,
      created_at: base + n,
      updated_at: base + n,
      ...extra,
    });
    const clients = Array.from({ length: count }, (_, i) => record(i + 1, "clients", {}));
    const insert = (rows: ReadonlyArray<Row>) =>
      Effect.gen(function* () {
        for (let i = 0; i < rows.length; i += 500) {
          const [first, ...rest] = rows.slice(i, i + 500);
          yield* sql`INSERT INTO avalon_records ${sql.insert([first!, ...rest])}`;
          yield* scopesNamed(orgId);
        }
      });
    yield* insert(clients);
    if (kind === "client") return;
    const stages = ["new", "talking", "proposal"];
    const deals = Array.from({ length: dealsFor(count) }, (_, i) =>
      record(i + 1, "deals", {
        party_id: `rec-clients-${(i % count) + 1}`,
        due_at: base + 86_400_000 * (i % 90),
        fields_json: JSON.stringify({
          stage: stages[i % 3],
          value: { minor: 10_000 * ((i % 50) + 1), currency: i % 10 === 0 ? "USD" : "EUR" },
        }),
      }),
    );
    yield* insert(deals);
  });

const decodeRowsInput = Schema.decodeUnknownEffect(AvalonSpaceRowsInput);
const isChatError = Schema.is(AvalonChatError);

const timed = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    // Reports elapsed time for a fixed workload without making it a pass condition.
    // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- this file measures read time.
    const start = performance.now();
    const value = yield* effect;
    // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- this file measures read time.
    return { value, ms: performance.now() - start };
  });

const median = (values: ReadonlyArray<number>) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

const keep = (name: string, report: Record<string, string>) =>
  Effect.gen(function* () {
    const out = yield* fromShell(Config.option(Config.String("AVALON_PERF_OUT")));
    if (out._tag === "Some")
      yield* (yield* FileSystem.FileSystem).writeFileString(
        `${out.value}.${name}.json`,
        JSON.stringify(report, null, 2),
      );
  });

it.effect("a Space, opened record and 100 authorized child rows fit their wire budgets", () =>
  Effect.gen(function* () {
    yield* seedMany(0, "client");
    const edge = { from: "order_lines", via: "order" };
    yield* Money.defineList([owner], {
      orgId,
      name: "Orders",
      team: true,
      fields: [],
      children: [
        {
          ...edge,
          label: "Lines",
          columns: ["title", "qty", "price"],
          writable: { add: true, edit: true, remove: true },
        },
      ],
      rollups: [{ ...edge, name: "total", op: "sum", field: "price" }],
      discussion: true,
      steps: true,
    });
    yield* Money.defineList([owner], {
      orgId,
      name: "Order lines",
      team: true,
      fields: [
        { label: "Order", type: "link", link: "list", linkList: "orders" },
        { label: "Qty", type: "number" },
        { label: "Price", type: "money" },
      ],
    });
    const space = "team-orders0000000000";
    const caller = AvalonSpaces.personCaller([owner], orgId, "avalon.spaces.shape");
    if (isChatError(caller)) return yield* caller;
    const shaped = yield* AvalonSpaces.shape(caller, {
      orgId,
      space: "tasks",
      team: true,
      rev: 0,
      create: { id: space, name: "Orders", list: "list:orders" },
    });
    assert.isTrue(shaped.ok);
    const order = yield* Work.create([owner], {
      orgId,
      list: "orders",
      title: "Invented order",
      clientRequestId: "order",
    });
    const editing = "team-orders0000000001";
    const made = yield* AvalonSpaces.shape(caller, {
      orgId,
      space: "tasks",
      team: true,
      rev: 0,
      create: { id: editing, name: "Order entry", list: "list:orders" },
    });
    assert.isTrue(made.ok);
    const added = yield* AvalonSpaces.shape(caller, {
      orgId,
      space: editing,
      team: true,
      rev: 1,
      ops: [
        {
          op: "add",
          into: "home",
          part: {
            type: "list",
            id: "lines",
            title: "Lines",
            layout: "table",
            columns: ["title"],
            source: { list: "list:order_lines" },
          },
        },
      ],
    });
    assert.isTrue(added.ok, JSON.stringify(added));
    const target = { orgId, space, parentKey: order.key, childId: "order_lines:order" };
    for (let i = 0; i < 101; i++)
      yield* AvalonSpaces.childMutate([owner], {
        ...target,
        space: editing,
        op: "add",
        clientRequestId: "item-" + i,
        fields: {
          title: "Invented line " + i,
          qty: 2,
          price: { minor: 100, currency: i % 2 ? "USD" : "EUR" },
        },
      });
    const view = yield* AvalonSpaces.view([owner], {
      orgId,
      space,
      openPage: "entry",
      openKey: order.key,
    });
    const opened = view.opened![0]!;
    // The writer has hidden every line but has not committed. A reader must still see the
    // original page and total, without waiting for, or borrowing, the reserved writer.
    const sql = yield* SqlClient.SqlClient;
    const page = yield* Effect.scoped(
      Effect.gen(function* () {
        const writer = yield* sql.reserve;
        return yield* Effect.acquireUseRelease(
          writer.execute("BEGIN IMMEDIATE", [], undefined),
          () =>
            Effect.gen(function* () {
              yield* writer.execute(
                "UPDATE avalon_records SET state='dropped' WHERE org_id=? AND register_id='order_lines'",
                [orgId],
                undefined,
              );
              return yield* AvalonSpaces.childRows([owner], target);
            }),
          () => writer.execute("ROLLBACK", [], undefined).pipe(Effect.orDie),
        );
      }),
    );
    assert.lengthOf(page.rows, 100);
    assert.strictEqual(page.total, 101);
    assert.deepStrictEqual(opened.children![0]!.rows, page.rows);
    const measured = {
      "spaces.view.bytes": wireBytes(AvalonSpaceView, view),
      "spaces.opened.bytes": wireBytes(AvalonSpaceOpenedRecord, opened),
      "spaces.childRows.bytes": wireBytes(AvalonSpaceChildRowsResult, page),
    };
    yield* keep("wire", { bytes: JSON.stringify(measured) });
    const pinned = Object.fromEntries(
      Object.entries(budget).filter(([key]) => key.startsWith("spaces.")),
    );
    assert.sameMembers(Object.keys(measured), Object.keys(pinned));
    for (const [key, bytes] of Object.entries(measured))
      assert.isAtMost(bytes, pinned[key]!, JSON.stringify(measured));
  }).pipe(Effect.provide(database("file"))),
);

describe("Prospects with thousands of invented records (numbers kept with AVALON_PERF_OUT)", () => {
  it.effect("measures the view, a page of rows, the spaces list and a deal's page", () =>
    Effect.gen(function* () {
      const size = yield* SIZE;
      yield* seedMany(size, "prospect");
      const report: Record<string, string> = {
        size: `${size} prospects, ${dealsFor(size)} deals`,
      };
      for (const name of ["rhea", "zoya"]) {
        const cold = yield* timed(AvalonSpaces.view(who(name), { orgId, space: "prospects" }));
        const warm: Array<number> = [];
        for (let i = 0; i < 5; i += 1)
          warm.push((yield* timed(AvalonSpaces.view(who(name), { orgId, space: "prospects" }))).ms);
        const prospects = cold.value.lists.find((one) => one.list === "clients")!;
        assert.strictEqual(prospects.total, size + 1);
        const pages: Array<number> = [];
        let cursor: string | null = null;
        for (let i = 0; i < 5; i += 1) {
          const input: AvalonSpaceRowsInput = yield* decodeRowsInput({
            orgId,
            space: "prospects",
            part: "prospects",
            ...(cursor === null ? {} : { cursor }),
          });
          const page: { value: AvalonSpaceRowsResult; ms: number } = yield* timed(
            AvalonSpaces.rows(who(name), input),
          );
          pages.push(page.ms);
          cursor = page.value.nextCursor;
        }
        const openKey = AvalonRecordKey.make("DL-501");
        const opened = yield* timed(
          AvalonSpaces.view(who(name), { orgId, space: "prospects", openPage: "deal", openKey }),
        );
        const dealPage = yield* timed(Deals.page(who(name), { orgId, key: openKey }));
        const list = yield* timed(AvalonSpaces.list(who(name), orgId));
        assert.isTrue(list.value.spaces.some((one) => one.id === "prospects"));
        const clientsPage = yield* timed(
          Clients.parties(who(name), { orgId, withoutProspects: true }),
        );
        assert.strictEqual(clientsPage.value.total, 0);
        // Looked after by Zoya: the view and a page of its deals, and Deals' figures alone.
        const zoya = { _tag: "person" as const, personId: AvalonPersonId.make("zoya") };
        const narrowed = yield* timed(
          AvalonSpaces.view(who(name), { orgId, space: "prospects", narrow: { owner: zoya } }),
        );
        const narrowedRows = yield* timed(
          AvalonSpaces.rows(
            who(name),
            yield* decodeRowsInput({
              orgId,
              space: "prospects",
              part: "pipeline",
              narrow: { owner: zoya },
            }),
          ),
        );
        const figures: Array<number> = [];
        const figuresNarrowed: Array<number> = [];
        for (let i = 0; i < 5; i += 1) {
          figures.push(
            (yield* timed(Deals.deals(who(name), { orgId, state: "open", figuresOnly: true }))).ms,
          );
          figuresNarrowed.push(
            (yield* timed(
              Deals.deals(who(name), { orgId, state: "open", figuresOnly: true, owner: zoya }),
            )).ms,
          );
        }
        report[`${name}Figures`] =
          `narrowed view ${narrowed.ms.toFixed(1)} ms (${narrowed.value.lists.find((one) => one.list === "deals")?.total} deals); ` +
          `narrowed pipeline page ${narrowedRows.ms.toFixed(1)} ms; ` +
          `Deals' figures median ${median(figures).toFixed(1)} ms, narrowed ${median(figuresNarrowed).toFixed(1)} ms`;
        report[name] =
          `view cold ${cold.ms.toFixed(1)} ms, warm median ${median(warm).toFixed(1)} ms; ` +
          `rows page median ${median(pages).toFixed(1)} ms; ` +
          `opened deal view ${opened.ms.toFixed(1)} ms; deal page ${dealPage.ms.toFixed(1)} ms; ` +
          `spaces list ${list.ms.toFixed(1)} ms; Clients' default page ${clientsPage.ms.toFixed(1)} ms; ` +
          `view bytes ${JSON.stringify(cold.value).length}`;
      }
      // A write moves every reader's view on; the next one is built again.
      yield* Clients.updateParty([owner], {
        orgId,
        key: AvalonRecordKey.make("CL-2"),
        rev: 1,
        notes: "Invented note",
      });
      const again = yield* timed(AvalonSpaces.view(who("rhea"), { orgId, space: "prospects" }));
      report.afterWrite = `owner's view after one prospect changed ${again.ms.toFixed(1)} ms`;
      yield* keep("prospects", report);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("reads an opened record's fields without the space's rows or summaries", () =>
    Effect.gen(function* () {
      const size = yield* SIZE;
      yield* seedMany(size, "prospect");
      const caller = AvalonSpaces.personCaller(who("rhea"), orgId, "avalon.spaces.shape");
      if (isChatError(caller)) return yield* caller;
      const added = yield* AvalonSpaces.shape(caller, {
        orgId,
        space: "prospects",
        team: true,
        rev: 0,
        field: { _tag: "add", list: "deals", kind: "choice", label: "Tier", choices: ["A", "B"] },
      });
      assert.isTrue(added.ok);
      const input = {
        orgId,
        space: "prospects",
        openPage: "deal",
        openKey: AvalonRecordKey.make("DL-501"),
      };
      const report: Record<string, string> = { size: `${size} prospects, ${dealsFor(size)} deals` };
      for (const name of ["rhea", "zoya"]) {
        const full = yield* timed(AvalonSpaces.view(who(name), input));
        const only = yield* timed(AvalonSpaces.view(who(name), { ...input, fieldsOnly: true }));
        // The same governed row and fields the whole view gives this reader, and nothing else.
        assert.isDefined(only.value.opened?.find((one) => one.list === "deals"));
        assert.deepStrictEqual(only.value.opened, full.value.opened);
        for (const one of only.value.lists) {
          assert.deepStrictEqual(one.rows, []);
          assert.deepStrictEqual(
            one.fields,
            full.value.lists.find((whole) => whole.list === one.list)?.fields,
          );
        }
        assert.isTrue(
          only.value.lists.some((one) => one.fields.some((f) => f.name.startsWith("xSpace"))),
        );
        assert.isUndefined(only.value.summaries);
        assert.isUndefined(only.value.seq);
        assert.deepStrictEqual(only.value.history, []);
        assert.strictEqual(only.value.rev, full.value.rev);
        assert.strictEqual(only.value.team?.rev, full.value.team?.rev);
        report[name] =
          `whole view ${full.ms.toFixed(1)} ms, ${JSON.stringify(full.value).length} bytes; ` +
          `fields only ${only.ms.toFixed(1)} ms, ${JSON.stringify(only.value).length} bytes`;
      }
      // Another record written leaves the fields view as it was, so the stream sends nothing.
      const before = yield* AvalonSpaces.view(who("rhea"), { ...input, fieldsOnly: true });
      const wholeBefore = yield* AvalonSpaces.view(who("rhea"), input);
      yield* Clients.updateParty([owner], {
        orgId,
        key: AvalonRecordKey.make("CL-2"),
        rev: 1,
        notes: "Invented note",
      });
      assert.deepStrictEqual(
        yield* AvalonSpaces.view(who("rhea"), { ...input, fieldsOnly: true }),
        before,
      );
      assert.notStrictEqual((yield* AvalonSpaces.view(who("rhea"), input)).seq, wholeBefore.seq);
      yield* keep("fields", report);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("rebuilds a reader's view after each write, and says what it holds", () =>
    Effect.gen(function* () {
      const size = yield* SIZE;
      yield* seedMany(size, "prospect");
      const sql = yield* SqlClient.SqlClient;
      const report: Record<string, string> = {
        size: `${size} prospects, ${dealsFor(size)} deals`,
      };
      // The two reads alone, as the owner makes them: every row the reader may see.
      const reads: Array<number> = [];
      for (let i = 0; i < 5; i += 1) {
        const read = yield* timed(
          Effect.all([
            sql`SELECT c.key, c.rev, c.title, c.category, c.notes, c.owner_kind, c.owner_id,
                c.fields_json, c.sensitive, c.created_at, c.updated_at
              FROM avalon_records c
              WHERE c.org_id = ${orgId} AND c.register_id = 'clients' AND c.state = 'open'
              ORDER BY c.updated_at DESC, c.key`,
            sql`SELECT r.key, r.rev, r.title, r.fields_json, r.due_at, p.key, p.title
              FROM avalon_records r
              LEFT JOIN avalon_records p ON p.org_id = r.org_id AND p.record_id = r.party_id
              WHERE r.org_id = ${orgId} AND r.register_id = 'deals' AND r.state = 'open'
              ORDER BY r.due_at IS NULL, r.due_at, r.created_at, r.key`,
          ]),
        );
        reads.push(read.ms);
      }
      report.sqlReadsOnly = `owner's two SELECTs, median ${median(reads).toFixed(1)} ms`;
      // Two in three deals closed, won or lost, as a company that has sold for a while.
      yield* sql`UPDATE avalon_records SET
          state = CASE WHEN rowid % 3 = 0 THEN 'done' ELSE 'dropped' END, closed_at = updated_at
        WHERE org_id = ${orgId} AND register_id = 'deals' AND rowid % 3 != 1`;
      for (const name of ["rhea", "zoya"]) {
        const closedPages: Array<number> = [];
        let won = 0;
        for (let i = 0; i < 5; i += 1) {
          const page = yield* timed(
            Deals.deals(who(name), { orgId, state: "won", limit: 50, offset: i * 50 }),
          );
          closedPages.push(page.ms);
          won = page.value.deals.length + page.value.more + i * 50;
        }
        report[`${name}Closed`] =
          `a page of 50 won deals (of ${won} they see), median ${median(closedPages).toFixed(1)} ms`;
      }
      for (const name of ["rhea", "zoya"]) {
        const rebuilds: Array<number> = [];
        const held: Array<number> = [];
        for (let i = 0; i < 5; i += 1) {
          yield* Clients.updateParty([owner], {
            orgId,
            key: AvalonRecordKey.make(`CL-${i + 2}`),
            rev: name === "rhea" ? 1 : 2,
            notes: `Invented note ${name} ${i}`,
          });
          const before = process.memoryUsage().heapUsed;
          const view = yield* timed(AvalonSpaces.view(who(name), { orgId, space: "prospects" }));
          held.push(process.memoryUsage().heapUsed - before);
          rebuilds.push(view.ms);
        }
        const mb = (bytes: number) => (bytes / 1_048_576).toFixed(1);
        report[name] =
          `view rebuilt after a write, median ${median(rebuilds).toFixed(1)} ms ` +
          `(max ${Math.max(...rebuilds).toFixed(1)} ms); heap grown by the rebuild, median ` +
          `${mb(median(held))} MB (max ${mb(Math.max(...held))} MB); ` +
          `process heap after ${mb(process.memoryUsage().heapUsed)} MB`;
      }
      yield* keep("rebuild", report);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a company of plain clients keeps Prospects out of the dock quickly, and Clients lists them all",
    () =>
      Effect.gen(function* () {
        const size = yield* SIZE;
        yield* seedMany(size, "client");
        const report: Record<string, string> = { size: `${size} clients, no prospect, no deal` };
        for (const name of ["rhea", "zoya"]) {
          const list = yield* timed(AvalonSpaces.list(who(name), orgId));
          assert.deepInclude(
            list.value.spaces.find((one) => one.id === "prospects"),
            { dock: false },
          );
          const clientsPage = yield* timed(
            Clients.parties(who(name), { orgId, withoutProspects: true }),
          );
          assert.strictEqual(clientsPage.value.total, size + 1);
          // The same page as it was asked for before this change, prospects included.
          const before = yield* timed(Clients.parties(who(name), { orgId }));
          report[name] =
            `spaces list (Prospects out of the dock) ${list.ms.toFixed(1)} ms; ` +
            `Clients' default page ${clientsPage.ms.toFixed(1)} ms ` +
            `(asked as before, prospects included: ${before.ms.toFixed(1)} ms)`;
        }
        yield* keep("clients", report);
      }).pipe(Effect.provide(layer)),
  );
});

// f98cd8f4804: 1, 4 and 8 builds per unrelated write for 1, 4 and 8 readers, respectively.
// Count work, not just stream emissions: the old hash still suppressed unchanged payloads.
it.effect("an unrelated write rebuilds no subscribed viewer, a relevant write rebuilds each", () =>
  Effect.gen(function* () {
    yield* seedMany(5, "prospect");
    const sql = yield* SqlClient.SqlClient;
    const settle = Effect.gen(function* () {
      yield* Effect.yieldNow;
      yield* TestClock.adjust("1 second");
      yield* TestClock.adjust("1 second");
    });
    let builds = 0;
    const tracer = Tracer.make({
      span(options) {
        if (options.name === "AvalonSpaces.viewWithMeta") builds++;
        return new Tracer.NativeSpan(options);
      },
    });
    const report: Record<string, string> = {};
    for (let n = 1; n <= 8; n++) {
      const name = "reader" + n;
      yield* sql`INSERT INTO avalon_people(person_id,org_id,handle,display_name,created_at,sees_clients)
        VALUES (${name},${orgId},${name},${name},${at},1)`;
      yield* scopesNamed(orgId);
      const queue = yield* AvalonSpaces.subscribe(who(name), { orgId, space: "prospects" }).pipe(
        Stream.toQueue({ capacity: "unbounded" }),
        Effect.withTracer(tracer),
      );
      yield* Queue.take(queue);
      if (![1, 4, 8].includes(n)) continue;
      yield* settle;
      const counts = [];
      for (let i = 0; i < 5; i++) {
        builds = 0;
        yield* Work.create([owner], {
          orgId,
          title: "Other work",
          clientRequestId: "work-" + n + "-" + i,
        });
        yield* settle;
        counts.push(builds);
      }
      builds = 0;
      yield* Clients.createParty([owner], {
        orgId,
        name: "Invented " + n,
        prospect: true,
        clientRequestId: "shown-" + n,
      });
      yield* settle;
      assert.deepStrictEqual(counts, [0, 0, 0, 0, 0]);
      report[n] = JSON.stringify({ unrelated: counts, relevant: builds });
      assert.strictEqual(builds, n);
    }
    yield* keep("subscribe", report);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("a milestone change still rebuilds a subscribed Tasks space", () =>
  Effect.gen(function* () {
    yield* seedMany(1, "client");
    const project = yield* Clients.createProject([owner], {
      orgId,
      name: "Release",
      clientRequestId: "proj-ms",
    });
    const milestone = yield* Work.create([owner], {
      orgId,
      list: "milestones",
      project: project.key,
      title: "Launch beta",
      clientRequestId: "ms-1",
    });
    const settle = Effect.gen(function* () {
      yield* Effect.yieldNow;
      yield* TestClock.adjust("1 second");
      yield* TestClock.adjust("1 second");
    });
    let builds = 0;
    const tracer = Tracer.make({
      span(options) {
        if (options.name === "AvalonSpaces.viewWithMeta") builds++;
        return new Tracer.NativeSpan(options);
      },
    });
    const queue = yield* AvalonSpaces.subscribe([owner], { orgId, space: "tasks" }).pipe(
      Stream.toQueue({ capacity: "unbounded" }),
      Effect.withTracer(tracer),
    );
    yield* Queue.take(queue);
    yield* settle;
    builds = 0;
    yield* Work.update([owner], {
      orgId,
      key: milestone.key,
      title: "Launch GA",
    });
    yield* settle;
    assert.isAtLeast(builds, 1);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

// f98cd8f4804 projected 999 owner rows and 998 teammate rows per count. The counts
// stay identical, including the dropped line and the line visible only to the owner.
it.effect("a count-only rollup avoids projecting the entire child fan-out", () =>
  Effect.gen(function* () {
    yield* seedMany(0, "client");
    const sql = yield* SqlClient.SqlClient;
    yield* Money.defineList([owner], {
      orgId,
      name: "Bundles",
      team: true,
      fields: [],
      rollups: [{ from: "items", via: "bundle", op: "count", name: "items" }],
    });
    yield* Money.defineList([owner], {
      orgId,
      name: "Items",
      team: true,
      fields: [{ label: "Bundle", type: "link", link: "list", linkList: "bundles" }],
    });
    const bundle = yield* Work.create([owner], {
      orgId,
      list: "bundles",
      title: "Box",
      clientRequestId: "box",
    });
    yield* sql`WITH RECURSIVE items(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM items WHERE n<1000)
      INSERT INTO avalon_records(org_id,record_id,register_id,key,title,state,owner_kind,owner_id,created_by_kind,origin_key,created_at,updated_at,fields_json,sensitive)
      SELECT r.org_id,'item-'||n,'items','ITEM-'||n,'Item '||n,CASE WHEN n=1 THEN 'dropped' ELSE 'open' END,
        'person','rhea','system','item-'||n,r.created_at,r.updated_at,json_object('bundle',r.record_id),n=2
      FROM items,avalon_records r WHERE r.org_id=${orgId} AND r.key=${bundle.key}`;
    yield* scopesNamed(orgId);
    const def = (yield* listDef(orgId, "bundles"))!;
    const report: Record<string, string> = {};
    for (const name of ["rhea", "zoya"]) {
      const viewer = yield* AvalonSpaces.viewerFor(who(name), orgId);
      const parents = yield* baseRows(orgId, viewer, "list:bundles", undefined, []);
      let projected = 0;
      const load: typeof baseRows = (...args) =>
        baseRows(...args).pipe(
          Effect.tap((result) =>
            Effect.sync(() => {
              projected += result.rows.length;
            }),
          ),
        );
      const samples = [];
      for (let i = 0; i < 5; i++) {
        const read = yield* timed(registerRelations(orgId, viewer, def, parents.rows, load));
        assert.strictEqual(read.value[0]?.rollups?.items?.count, name === "rhea" ? 999 : 998);
        samples.push(read.ms);
      }
      assert.strictEqual(projected, 0);
      report[name] = JSON.stringify({ projected: projected / 5, ms: samples });
    }
    yield* keep("rollup", report);
  }).pipe(Effect.provide(layer)),
);
