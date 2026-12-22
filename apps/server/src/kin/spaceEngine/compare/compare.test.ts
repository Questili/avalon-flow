// Loaded first: the chat and trigger modules import each other.
import "../../chat/KinChatService.ts";
import * as NodeFS from "node:fs";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  KinAgentId,
  KinChatError,
  KinOrgId,
  KinPersonId,
  type KinWorkPrincipal,
  ThreadId,
} from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { ServerConfig } from "../../../config.ts";
import { scopesNamed } from "../../access/KinScopes.testkit.ts";
import { KinIdentity } from "../../chat/KinIdentity.ts";
import { withFixtureClock } from "../../fixtureClock.testkit.ts";
import * as KinEventQueue from "../../lead/KinEventQueue.ts";
import { KinLevelGate } from "../../lead/LevelGate.ts";
import * as KinPersistence from "../../persistence/KinPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import * as KinShell from "../../shell/KinShell.ts";
import { readProfile } from "../../work/companyProfile.ts";
import * as KinImport from "../../work/KinImport.ts";
import * as KinRecords from "../../work/KinRecords.ts";
import { compileSources } from "../company.ts";
import { starterSources } from "../starters/starters.ts";
import { bringOver } from "./bringOver.ts";
import { compareCompany, type Difference } from "./compare.ts";

// Invented company (Ambermill), people, clients and amounts only.
const orgId = KinOrgId.make("org");
const ownerId = KinPersonId.make("rhea");
const at = "2026-04-01T00:00:00.000Z";
const NOW = Date.parse("2026-12-22T06:00:00.000Z");
const person = (id: string): KinWorkPrincipal => ({ _tag: "person", personId: KinPersonId.make(id) });

const layer = KinImport.layer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      KinRecords.layer,
      Layer.mock(KinIdentity)({
        owner: { _tag: "person", orgId, personId: ownerId },
        isAgentThread: () => true,
        isLeadThread: () => true,
        resolveAgent: () =>
          Effect.succeed({
            _tag: "agent" as const,
            orgId,
            agentId: KinAgentId.make("lead"),
            ownerPersonId: ownerId,
            threadId: ThreadId.make("lead-thread"),
          }),
      }),
      Layer.mock(KinLevelGate)({
        ask: () =>
          Effect.fail(new KinChatError({ reason: "unavailable", message: "No chat here." })),
      }),
      KinShell.layer,
    ),
  ),
  Layer.provideMerge(KinEventQueue.layer),
  Layer.provideMerge(KinPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_ENABLED: true }))),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "kin-space-compare-" })),
  Layer.provideMerge(NodeServices.layer),
  withFixtureClock(NOW),
);

const header = {
  format: "kin-import",
  version: 1,
  batch: "ambermill",
  lists: [
    { list: "invoices", template: "invoices" },
    { list: "expenses", template: "expenses" },
    {
      list: "quotes",
      name: "Quotes",
      noun: "Quote",
      amount: true,
      sensitive: true,
      states: ["open", "waiting", "done", "dropped"],
    },
  ],
};
const entry = (list: string, source: string, title: string, rest: object) => ({
  entry: { source, list, title, createdAt: "2026-11-02", ...rest },
});
const rows = [
  { client: { source: "kaveri", name: "Kaveri Foods", terms: "Net 15", gstin: "29ABCDE1234F1Z5", tags: ["food"], cameFrom: "Referral", nickname: "Kaveri", createdAt: "2026-04-02" } },
  { client: { source: "orbit", name: "Orbit Dental", createdAt: "2026-04-03" } },
  { client: { source: "tide", name: "Tidewell", kind: "prospect", createdAt: "2026-10-03" } },
  { client: { source: "croma", name: "Croma Stores", kind: "vendor", createdAt: "2026-04-03" } },
  { client: { source: "quiet", name: "Quiet Harbour", sensitive: true, createdAt: "2026-04-05" } },
  { client: { source: "gone", name: "Old Mill", state: "dropped", createdAt: "2026-04-05" } },
  { contact: { source: "k1", client: "kaveri", name: "Asha Rao", role: "Accounts", emails: ["asha@kaveri.example", "bills@kaveri.example"], phones: ["+91 98000 00000"] } },
  { contact: { source: "q1", client: "quiet", name: "Noor Ali", emails: ["noor@quiet.example"] } },
  { project: { source: "site", name: "Kaveri website", client: "kaveri", target: "2027-02-01", createdAt: "2026-05-01" } },
  { project: { source: "care", name: "Orbit care plan", client: "orbit", target: "2026-12-10", createdAt: "2026-05-01" } },
  { project: { source: "hush", name: "Quiet rebrand", client: "quiet", createdAt: "2026-05-02" } },
  { project: { source: "app", name: "Orbit app", client: "orbit", createdAt: "2026-05-02" } },
  { project: { source: "calm", name: "Office move", createdAt: "2026-05-02" } },
  { project: { source: "past", name: "Kaveri menu", client: "kaveri", state: "done", createdAt: "2026-05-02", closedAt: "2026-08-02" } },
  entry("work", "w1", "Design the menu page", { project: "site", due: "2026-12-20", urgent: true, steps: [{ title: "Sketch", done: true }, { title: "Review", done: false }] }),
  entry("work", "w2", "Set up hosting", { project: "site", due: "2027-01-05" }),
  entry("work", "w3", "Call the clinic", { client: "orbit", due: "2026-12-22T04:00:00Z" }),
  entry("work", "w4", "Write the plan", { project: "care", state: "done", closedAt: "2026-12-01" }),
  entry("work", "w5", "Name ideas", { project: "hush", due: "2026-12-12" }),
  entry("work", "w6", "Office plants", { state: "dropped", closedAt: "2026-12-02" }),
  entry("invoices", "i1", "Packaging design", { state: "waiting", client: "kaveri", project: "site", date: "2026-12-01", due: "2026-12-16", amount: "118000", number: "INV/26-27/001", payments: [{ source: "p1", amount: "40000", paidOn: "2026-12-08" }, { source: "p2", amount: "10000", paidOn: "2026-12-08", withheld: true }] }),
  entry("invoices", "i2", "Care plan", { state: "waiting", client: "orbit", project: "care", date: "2026-11-10", amount: "50000", number: "INV/26-27/002", payments: [{ source: "p3", amount: "50000", paidOn: "2026-11-20" }] }),
  entry("invoices", "i3", "Clinic app", { state: "waiting", client: "orbit", date: "2026-12-15", due: "2027-01-14", amount: "2000", currency: "USD", number: "INV/26-27/003", payments: [{ source: "p4", amount: "500", currency: "USD", paidOn: "2026-12-18", received: { amount: "41500", currency: "INR" }, rate: "83" }] }),
  entry("invoices", "i4", "Next phase", { state: "open", client: "kaveri", amount: "75000" }),
  entry("invoices", "i5", "Rebrand", { state: "waiting", client: "quiet", project: "hush", date: "2026-12-05", due: "2026-12-12", amount: "90000", number: "INV/26-27/004" }),
  entry("invoices", "i6", "Cancelled work", { state: "dropped", client: "kaveri", date: "2026-10-05", amount: "8000", number: "INV/26-27/005" }),
  entry("invoices", "i7", "No due day", { state: "waiting", client: "kaveri", date: "2026-12-02", amount: "6000", number: "INV/26-27/006" }),
  entry("invoices", "i8", "App, first part", { state: "waiting", client: "orbit", project: "app", date: "2026-12-01", due: "2026-12-10", amount: "20000", number: "INV/26-27/007" }),
  entry("quotes", "q1", "Kaveri site, fixed price", { state: "done", client: "kaveri", project: "site", date: "2026-10-01", amount: "118000" }),
  entry("quotes", "q2", "Orbit dashboard", { state: "waiting", client: "orbit", date: "2026-12-10", amount: "354000" }),
  entry("expenses", "e1", "Design tool", { state: "done", date: "2026-12-04", amount: "4500", category: "software", fields: { vendor: "Figma" } }),
  entry("expenses", "e2", "Laptop", { state: "open", client: "croma", due: "2026-12-26", amount: "94000", category: "hardware" }),
  entry("expenses", "e3", "Printer paper", { state: "open", due: "2026-12-19", amount: "2350", category: "office" }),
  entry("expenses", "e4", "Unused seat", { state: "done", date: "2026-12-06", amount: "-900", category: "software" }),
  entry("expenses", "e5", "Hosting", { state: "done", project: "site", date: "2026-11-06", amount: "30", currency: "USD", category: "software" }),
  entry("expenses", "e6", "Flight to Pune", { state: "done", date: "2026-12-09", amount: "8200", category: "travel" }),
  entry("expenses", "e7", "Rent, a guess", { state: "open", amount: "65000", category: "rent", suggested: true }),
  { deal: { source: "d1", client: "tide", title: "Tidewell site", stage: "proposal", value: { amount: "450000", currency: "INR" }, expected: "2027-01-15", cameFrom: "Referral" } },
  { deal: { source: "d2", client: "kaveri", title: "Kaveri app", stage: "new" } },
  { deal: { source: "d3", client: "quiet", title: "Quiet launch", stage: "in-talks", value: { amount: "90000", currency: "INR" } } },
  { deal: { source: "d4", client: "orbit", title: "Orbit refresh", stage: "deciding", value: { amount: "3000", currency: "USD" } } },
];

/** Rhea owns it; Zoya sells; Dev leads the site and sees money; Arjun keeps the books; Tara only works. */
const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
  yield* sql`INSERT INTO kin_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00', '02:00', 0, 1, '09:00', '[]')`;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${ownerId}, ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
      ('zoya', ${orgId}, 'zoya', 'Zoya', ${at}, 'member'),
      ('dev', ${orgId}, 'dev', 'Dev', ${at}, 'member'),
      ('arjun', ${orgId}, 'arjun', 'Arjun', ${at}, 'member'),
      ('tara', ${orgId}, 'tara', 'Tara', ${at}, 'member')`;
  yield* scopesNamed(orgId);
  yield* sql`UPDATE kin_people SET sees_clients = (person_id = 'zoya'),
      sees_money = (person_id IN ('dev', 'arjun')) WHERE access = 'member'`;
  yield* sql`INSERT INTO kin_handovers (org_id, person_id, thing, scope, given_by, given_at)
    VALUES (${orgId}, 'arjun', 'books', '', ${ownerId}, ${NOW})`;
  const { rev: _rev, updatedAt: _at, ...profile } = yield* readProfile(orgId);
  yield* sql`INSERT INTO kin_company_profile (org_id, profile_json, rev, updated_at,
      updated_by_kind, updated_by_id)
    VALUES (${orgId}, ${JSON.stringify({ ...profile, country: "IN", homeCurrency: "INR", financialYearStartMonth: 4 })},
      1, ${NOW}, 'person', ${ownerId})`;
  const applied = yield* (yield* KinImport.KinImport).apply(
    orgId,
    ownerId,
    Stream.fromIterable([header, ...rows].map((one) => JSON.stringify(one))),
  );
  const records = yield* KinRecords.KinRecords;
  const writer = { actor: { _tag: "person", personId: ownerId }, via: "owner" } as const;
  const keyOf = Effect.fn(function* (title: string) {
    const [row] = yield* sql<{ key: string }>`SELECT key FROM kin_records
      WHERE org_id = ${orgId} AND title = ${title}`;
    if (row === undefined) throw new Error(`Not seeded: ${title}. ${JSON.stringify(applied)}`);
    return row.key;
  });
  const change = (title: string, patch: KinRecords.Patch, deal?: true) =>
    Effect.flatMap(keyOf(title), (key) =>
      records.update(orgId, deal === true ? { ...writer, deal } : writer, key, patch),
    );
  yield* change("Kaveri website", { owner: person("dev"), fields: { members: ["person:zoya"] } });
  yield* change("Design the menu page", { owner: person("tara") });
  yield* change("Set up hosting", { owner: person("dev"), fields: { alsoOn: ["person:arjun"] } });
  yield* change("Call the clinic", { owner: person("zoya") });
  yield* change("Name ideas", { owner: person("dev") });
  yield* change("Office plants", { state: "open" });
  yield* change("Office plants", { sensitive: true });
  yield* change("Flight to Pune", { fields: { fundedBy: "person:tara", reimbursement: "owed" } });
  yield* change("Kaveri app", { owner: person("zoya") }, true);
  yield* change("Orbit refresh", { state: "done" }, true);
  yield* records.create(orgId, writer, {
    list: "milestones",
    originKey: "seed:milestone",
    title: "Menu live",
    owner: person("dev"),
    projectId: (yield* sql<{ id: string }>`SELECT record_id AS id FROM kin_records
      WHERE org_id = ${orgId} AND title = 'Kaveri website'`)[0]!.id,
    dueAt: NOW + 3 * 86_400_000,
  });
  yield* change("Design the menu page", { fields: { milestone: yield* keyOf("Menu live") } });
  yield* scopesNamed(orgId);
});

const lineOf = (one: Difference) =>
  `${one.check} | ${one.reader} | ${one.of} | ${one.what} | today ${one.today} | engine ${one.engine}`;

describe("Space comparison", () => {
  it.effect("reads one company from both sides and catches a wrong amount and a wrong sight", () =>
    Effect.gen(function* () {
      yield* seed;
      const { c, problems } = compileSources(starterSources());
      assert.deepStrictEqual(problems, []);
      const brought = yield* bringOver(orgId);
      const honest = yield* compareCompany({ orgId, now: NOW, c, brought });
      const report = [
        `lines ${honest.lines.length}: ${honest.lines.join(" ")}`,
        `compared ${JSON.stringify(honest.compared)}`,
        `readers ${honest.readers.join(", ")}`,
        ...brought.leftOut.map((one) => `left out ${one.count} ${one.what}: ${one.why} ${one.keys.join(", ")}`),
        ...honest.differences.map(lineOf),
      ].join("\n");
      NodeFS.writeFileSync("/tmp/starters-scratch/report.txt", report);

      const seen = new Set(honest.differences.map(lineOf));
      const planted = yield* compareCompany({
        orgId,
        now: NOW,
        c,
        brought: {
          ...brought,
          records: brought.records.map((one) =>
            one.cells.what === "Packaging design"
              ? { ...one, cells: { ...one.cells, typed_total: 11_800_100 } }
              : one.cells.name === "Quiet Harbour"
                ? { ...one, cells: { ...one.cells, private: "no" } }
                : one,
          ),
        },
      });
      const caught = planted.differences.map(lineOf).filter((line) => !seen.has(line));
      NodeFS.writeFileSync("/tmp/starters-scratch/caught.txt", caught.join("\n"));
      const invoice = brought.records.find((one) => one.cells.what === "Packaging design")!;
      const client = brought.records.find((one) => one.cells.name === "Quiet Harbour")!;
      assert.include(
        caught,
        `invoices: what each one says | rhea (owner) | ${invoice.from.key} | amount | today INR 11800000 | engine INR 11800100`,
      );
      assert.include(
        caught,
        `clients: who can open them | zoya | ${client.from.key} | can open (clients) | today no | engine yes`,
      );
    }).pipe(Effect.provide(layer)),
  );
});
