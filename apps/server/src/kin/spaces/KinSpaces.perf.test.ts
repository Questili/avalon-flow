import "../chat/KinChatService.ts";
import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  KinAgentId,
  KinChatError,
  KinOrgId,
  KinPersonId,
  KinRecordKey,
  KinSpaceRowsInput,
  type KinSpaceRowsResult,
  ThreadId,
} from "@t3tools/contracts";
import * as Config from "effect/Config";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../../config.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import * as KinRefreshHub from "../chat/KinRefreshHub.ts";
import * as KinEventQueue from "../lead/KinEventQueue.ts";
import { KinLevelGate } from "../lead/LevelGate.ts";
import * as KinShell from "../shell/KinShell.ts";
import * as KinPersistence from "../persistence/KinPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as Deals from "../work/deals.ts";
import * as KinRecords from "../work/KinRecords.ts";
import * as Clients from "../work/ownerClients.ts";
import * as KinSpaces from "./KinSpaces.ts";

// Invented company, people, prospects and deals only.
const orgId = KinOrgId.make("org");
const at = "2026-12-01T00:00:00.000Z";
const who = (name: string) => [
  { _tag: "person" as const, orgId, personId: KinPersonId.make(name) },
];
const owner = who("rhea")[0]!;

const layer = Layer.mergeAll(
  KinRecords.layer,
  Layer.mock(KinIdentity)({
    owner,
    isAgentThread: () => true,
    isLeadThread: () => true,
    resolveAgent: () =>
      Effect.succeed({
        _tag: "agent" as const,
        orgId,
        agentId: KinAgentId.make("chief"),
        ownerPersonId: KinPersonId.make("rhea"),
        threadId: ThreadId.make("lead-thread"),
      }),
  }),
  Layer.mock(KinLevelGate)({
    ask: () => Effect.fail(new KinChatError({ reason: "unavailable", message: "No chat here." })),
  }),
  KinRefreshHub.layer,
  KinShell.layer,
).pipe(
  Layer.provideMerge(KinEventQueue.layer),
  Layer.provideMerge(KinPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_ENABLED: true }))),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "kin-spaces-perf-" })),
  Layer.provideMerge(NodeServices.layer),
);

// From the shell that runs it: how many to seed, and where to keep the numbers.
const fromShell = <A>(config: Config.Config<A>) =>
  config.pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv())));
const SIZE = fromShell(Config.Int("KIN_PERF_PROSPECTS").pipe(Config.withDefault(5_000)));
const DEALS = 1_000;

/** `prospects` invented prospects with deals, or as many plain clients and no deal at all. */
const seedMany = (count: number, kind: "prospect" | "client") =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
    yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
      ('zoya', ${orgId}, 'zoya', 'Zoya', ${at}, NULL)`;
    yield* sql`UPDATE kin_people SET sees_clients = 1 WHERE person_id = 'zoya'`;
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
          yield* sql`INSERT INTO kin_records ${sql.insert([first!, ...rest])}`;
        }
      });
    yield* insert(clients);
    if (kind === "client") return;
    const stages = ["new", "talking", "proposal"];
    const deals = Array.from({ length: DEALS }, (_, i) =>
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

const decodeRowsInput = Schema.decodeUnknownEffect(KinSpaceRowsInput);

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
    const out = yield* fromShell(Config.option(Config.String("KIN_PERF_OUT")));
    if (out._tag === "Some")
      yield* (yield* FileSystem.FileSystem).writeFileString(
        `${out.value}.${name}.json`,
        JSON.stringify(report, null, 2),
      );
  });

describe("Prospects with thousands of invented records (numbers kept with KIN_PERF_OUT)", () => {
  it.effect("measures the view, a page of rows, the spaces list and a deal's page", () =>
    Effect.gen(function* () {
      const size = yield* SIZE;
      yield* seedMany(size, "prospect");
      const report: Record<string, string> = { size: `${size} prospects, ${DEALS} deals` };
      for (const name of ["rhea", "zoya"]) {
        const cold = yield* timed(KinSpaces.view(who(name), { orgId, space: "prospects" }));
        const warm: Array<number> = [];
        for (let i = 0; i < 5; i += 1)
          warm.push((yield* timed(KinSpaces.view(who(name), { orgId, space: "prospects" }))).ms);
        const prospects = cold.value.lists.find((one) => one.list === "clients")!;
        assert.strictEqual(prospects.total, size + 1);
        const pages: Array<number> = [];
        let cursor: string | null = null;
        for (let i = 0; i < 5; i += 1) {
          const input: KinSpaceRowsInput = yield* decodeRowsInput({
            orgId,
            space: "prospects",
            part: "prospects",
            ...(cursor === null ? {} : { cursor }),
          });
          const page: { value: KinSpaceRowsResult; ms: number } = yield* timed(
            KinSpaces.rows(who(name), input),
          );
          pages.push(page.ms);
          cursor = page.value.nextCursor;
        }
        const openKey = KinRecordKey.make("DL-501");
        const opened = yield* timed(
          KinSpaces.view(who(name), { orgId, space: "prospects", openPage: "deal", openKey }),
        );
        const dealPage = yield* timed(Deals.page(who(name), { orgId, key: openKey }));
        const list = yield* timed(KinSpaces.list(who(name), orgId));
        assert.isTrue(list.value.spaces.some((one) => one.id === "prospects"));
        const clientsPage = yield* timed(
          Clients.parties(who(name), { orgId, withoutProspects: true }),
        );
        assert.strictEqual(clientsPage.value.total, 0);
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
        key: KinRecordKey.make("CL-2"),
        rev: 1,
        notes: "Invented note",
      });
      const again = yield* timed(KinSpaces.view(who("rhea"), { orgId, space: "prospects" }));
      report.afterWrite = `owner's view after one prospect changed ${again.ms.toFixed(1)} ms`;
      yield* keep("prospects", report);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a company of plain clients finds no Prospects quickly, and Clients lists them all",
    () =>
      Effect.gen(function* () {
        const size = yield* SIZE;
        yield* seedMany(size, "client");
        const report: Record<string, string> = { size: `${size} clients, no prospect, no deal` };
        for (const name of ["rhea", "zoya"]) {
          const list = yield* timed(KinSpaces.list(who(name), orgId));
          assert.isFalse(list.value.spaces.some((one) => one.id === "prospects"));
          const clientsPage = yield* timed(
            Clients.parties(who(name), { orgId, withoutProspects: true }),
          );
          assert.strictEqual(clientsPage.value.total, size + 1);
          // The same page as it was asked for before this change, prospects included.
          const before = yield* timed(Clients.parties(who(name), { orgId }));
          report[name] =
            `spaces list (Prospects left out) ${list.ms.toFixed(1)} ms; ` +
            `Clients' default page ${clientsPage.ms.toFixed(1)} ms ` +
            `(asked as before, prospects included: ${before.ms.toFixed(1)} ms)`;
        }
        yield* keep("clients", report);
      }).pipe(Effect.provide(layer)),
  );
});
