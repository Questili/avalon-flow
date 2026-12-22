// Loaded first: the chat and trigger modules import each other.
import "../../chat/KinChatService.ts";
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
import { receiptsList, setAgainst } from "../../gendocs/receipts.ts";
import { withFixtureClock } from "../../fixtureClock.testkit.ts";
import * as KinEventQueue from "../../lead/KinEventQueue.ts";
import { KinLevelGate } from "../../lead/LevelGate.ts";
import * as KinPersistence from "../../persistence/KinPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import * as KinShell from "../../shell/KinShell.ts";
import { readProfile } from "../../work/companyProfile.ts";
import * as Crm from "../../work/crm.ts";
import * as KinImport from "../../work/KinImport.ts";
import * as KinRecords from "../../work/KinRecords.ts";
import { KIN_OWNER_LEVEL } from "../../work/teamView.ts";
import { logTouch } from "../../work/touches.ts";
import { compileSources } from "../company.ts";
import { starterSources } from "../starters/starters.ts";
import { bringOver } from "./bringOver.ts";
import { compareCompany, type Difference } from "./compare.ts";

// Invented company (Ambermill), people, clients and amounts only.
const orgId = KinOrgId.make("org");
const ownerId = KinPersonId.make("rhea");
const at = "2026-04-01T00:00:00.000Z";
const NOW = Date.parse("2026-12-22T06:00:00.000Z");
const person = (id: string): KinWorkPrincipal => ({
  _tag: "person",
  personId: KinPersonId.make(id),
});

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
    {
      list: "credit_notes",
      name: "Credit notes",
      noun: "Credit note",
      amount: true,
      sensitive: true,
      states: ["open", "waiting", "dropped"],
    },
    {
      list: "subscriptions",
      name: "Subscriptions",
      noun: "Subscription",
      amount: true,
      sensitive: true,
      states: ["open", "done", "dropped"],
      fields: [
        { label: "Billing cycle", type: "text" },
        { label: "Vendor", type: "text" },
      ],
    },
    { list: "vehicles", name: "Vehicles", noun: "Vehicle" },
  ],
};
const entry = (list: string, source: string, title: string, rest: object) => ({
  entry: { source, list, title, createdAt: "2026-11-02", ...rest },
});
const rows = [
  {
    client: {
      source: "kaveri",
      name: "Kaveri Foods",
      terms: "Net 15",
      gstin: "29ABCDE1234F1Z5",
      tags: ["food"],
      address: "4 Mill Road, Pune",
      placeOfSupply: "Maharashtra",
      accountsForTax: true,
      notes: "Pays late in December",
      cameFrom: "Referral",
      nickname: "Kaveri",
      createdAt: "2026-04-02",
    },
  },
  { client: { source: "orbit", name: "Orbit Dental", createdAt: "2026-04-03" } },
  { client: { source: "tide", name: "Tidewell", kind: "prospect", createdAt: "2026-10-03" } },
  { client: { source: "croma", name: "Croma Stores", kind: "vendor", createdAt: "2026-04-03" } },
  { client: { source: "quiet", name: "Quiet Harbour", sensitive: true, createdAt: "2026-04-05" } },
  { client: { source: "gone", name: "Old Mill", state: "dropped", createdAt: "2026-04-05" } },
  {
    contact: {
      source: "k1",
      client: "kaveri",
      name: "Asha Rao",
      role: "Accounts",
      emails: ["asha@kaveri.example", "bills@kaveri.example"],
      phones: ["+91 98000 00000"],
    },
  },
  { contact: { source: "q1", client: "quiet", name: "Noor Ali", emails: ["noor@quiet.example"] } },
  {
    project: {
      source: "site",
      name: "Kaveri website",
      client: "kaveri",
      target: "2027-02-01",
      createdAt: "2026-05-01",
    },
  },
  {
    project: {
      source: "care",
      name: "Orbit care plan",
      client: "orbit",
      target: "2026-12-10",
      createdAt: "2026-05-01",
    },
  },
  { project: { source: "hush", name: "Quiet rebrand", client: "quiet", createdAt: "2026-05-02" } },
  { project: { source: "app", name: "Orbit app", client: "orbit", createdAt: "2026-05-02" } },
  { project: { source: "calm", name: "Office move", createdAt: "2026-05-02" } },
  { client: { source: "dove", name: "Dove Books", createdAt: "2026-05-05" } },
  { project: { source: "dove1", name: "Dove shop", client: "dove", createdAt: "2026-05-05" } },
  { project: { source: "slow", name: "Hiring page", createdAt: "2026-05-06" } },
  {
    project: {
      source: "past",
      name: "Kaveri menu",
      client: "kaveri",
      state: "done",
      createdAt: "2026-05-02",
      closedAt: "2026-08-02",
    },
  },
  entry("work", "w1", "Design the menu page", {
    project: "site",
    due: "2026-12-20",
    urgent: true,
    notes: "Two pages, one PDF",
    steps: [
      { title: "Sketch", done: true },
      { title: "Review", done: false },
    ],
  }),
  entry("work", "w2", "Set up hosting", { project: "site", due: "2027-01-05" }),
  entry("work", "w3", "Call the clinic", { client: "orbit", due: "2026-12-22T04:00:00Z" }),
  entry("work", "w4", "Write the plan", { project: "care", state: "done", closedAt: "2026-12-01" }),
  entry("work", "w5", "Name ideas", { project: "hush", due: "2026-12-12" }),
  entry("work", "w6", "Office plants", { state: "dropped", closedAt: "2026-12-02" }),
  entry("work", "w7", "Hear from the printer", { project: "slow" }),
  entry("work", "w8", "Pay the rent", { due: "2027-01-01" }),
  entry("work", "w9", "Team lunch", {}),
  entry("work", "w10", "Maybe call Asha", { client: "kaveri", confirmed: false }),
  entry("work", "w11", "Send us the logo", { client: "kaveri", due: "2026-12-18" }),
  entry("vehicles", "v1", "Delivery van", {}),
  entry("credit_notes", "cn1", "Fewer pages", {
    state: "waiting",
    client: "kaveri",
    date: "2026-12-10",
    amount: "5000",
    fields: { invoice: "i9" },
  }),
  entry("credit_notes", "cn2", "Not sent yet", {
    state: "open",
    client: "kaveri",
    amount: "700",
    fields: { invoice: "i9" },
  }),
  entry("credit_notes", "cn3", "Taken back", {
    state: "dropped",
    client: "kaveri",
    date: "2026-12-11",
    amount: "900",
    fields: { invoice: "i9" },
  }),
  entry("invoices", "i9", "Print run", {
    state: "waiting",
    client: "kaveri",
    project: "site",
    date: "2026-12-03",
    due: "2027-01-03",
    amount: "30000",
    number: "INV/26-27/008",
    payments: [{ source: "p9", amount: "5000", paidOn: "2026-12-10", creditNote: "cn1" }],
  }),
  entry("invoices", "i10", "Signs", {
    state: "waiting",
    client: "kaveri",
    date: "2026-12-04",
    due: "2027-01-04",
    amount: "15000",
    number: "INV/26-27/009",
  }),
  entry("invoices", "i11", "Marked paid by hand", {
    state: "waiting",
    client: "orbit",
    date: "2026-11-04",
    due: "2026-11-20",
    amount: "7000",
    number: "INV/26-27/010",
  }),
  entry("receipts", "r1", "Advance for signs", {
    state: "waiting",
    client: "kaveri",
    date: "2026-12-02",
    amount: "15000",
    payments: [{ source: "p10", amount: "15000", paidOn: "2026-12-02" }],
  }),
  entry("receipts", "r2", "Advance, not used yet", {
    state: "waiting",
    client: "orbit",
    date: "2026-11-25",
    amount: "9000",
    payments: [{ source: "p11", amount: "9000", paidOn: "2026-11-25" }],
  }),
  entry("subscriptions", "s1", "Design tool", {
    due: "2027-01-05",
    amount: "4500",
    fields: { billingCycle: "monthly", vendor: "Figma" },
  }),
  entry("expenses", "e8", "Bought twice", {
    state: "dropped",
    date: "2026-12-04",
    amount: "300",
    category: "office",
  }),
  entry("invoices", "i1", "Packaging design", {
    state: "waiting",
    client: "kaveri",
    project: "site",
    date: "2026-12-01",
    due: "2026-12-16",
    amount: "118000",
    number: "INV/26-27/001",
    payments: [
      { source: "p1", amount: "40000", paidOn: "2026-12-08" },
      { source: "p2", amount: "10000", paidOn: "2026-12-08", withheld: true },
    ],
  }),
  entry("invoices", "i2", "Care plan", {
    state: "waiting",
    client: "orbit",
    project: "care",
    date: "2026-11-10",
    amount: "50000",
    number: "INV/26-27/002",
    payments: [{ source: "p3", amount: "50000", paidOn: "2026-11-20" }],
  }),
  entry("invoices", "i3", "Clinic app", {
    state: "waiting",
    client: "orbit",
    date: "2026-12-15",
    due: "2027-01-14",
    amount: "2000",
    currency: "USD",
    number: "INV/26-27/003",
    payments: [
      {
        source: "p4",
        amount: "500",
        currency: "USD",
        paidOn: "2026-12-18",
        received: { amount: "41500", currency: "INR" },
        rate: "83",
      },
    ],
  }),
  entry("invoices", "i4", "Next phase", { state: "open", client: "kaveri", amount: "75000" }),
  entry("invoices", "i5", "Rebrand", {
    state: "waiting",
    client: "quiet",
    project: "hush",
    date: "2026-12-05",
    due: "2026-12-12",
    amount: "90000",
    number: "INV/26-27/004",
  }),
  entry("invoices", "i6", "Cancelled work", {
    state: "dropped",
    client: "kaveri",
    date: "2026-10-05",
    amount: "8000",
    number: "INV/26-27/005",
  }),
  entry("invoices", "i7", "No due day", {
    state: "waiting",
    client: "kaveri",
    date: "2026-12-02",
    amount: "6000",
    number: "INV/26-27/006",
  }),
  entry("invoices", "i8", "App, first part", {
    state: "waiting",
    client: "orbit",
    project: "app",
    date: "2026-12-01",
    due: "2026-12-10",
    amount: "20000",
    number: "INV/26-27/007",
  }),
  entry("quotes", "q1", "Kaveri site, fixed price", {
    state: "done",
    client: "kaveri",
    project: "site",
    date: "2026-10-01",
    amount: "118000",
  }),
  entry("quotes", "q2", "Orbit dashboard", {
    state: "waiting",
    client: "orbit",
    date: "2026-12-10",
    due: "2027-01-09",
    amount: "354000",
  }),
  entry("quotes", "q3", "Old idea", {
    state: "dropped",
    client: "orbit",
    date: "2026-11-10",
    amount: "1000",
  }),
  entry("expenses", "e1", "Design tool", {
    state: "done",
    date: "2026-12-04",
    amount: "4500",
    category: "software",
    fields: {
      vendor: "Figma",
      paidWith: "upi",
      paidBy: "owner",
      tax: { amount: "686", currency: "INR" },
    },
  }),
  entry("expenses", "e2", "Laptop", {
    state: "open",
    client: "croma",
    due: "2026-12-26",
    amount: "94000",
    category: "hardware",
  }),
  entry("expenses", "e3", "Printer paper", {
    state: "open",
    due: "2026-12-19",
    amount: "2350",
    category: "office",
  }),
  entry("expenses", "e4", "Unused seat", {
    state: "done",
    date: "2026-12-06",
    amount: "-900",
    category: "software",
  }),
  entry("expenses", "e5", "Hosting", {
    state: "done",
    project: "site",
    date: "2026-11-06",
    amount: "30",
    currency: "USD",
    category: "software",
  }),
  entry("expenses", "e6", "Flight to Pune", {
    state: "done",
    date: "2026-12-09",
    amount: "8200",
    category: "travel",
  }),
  entry("expenses", "e7", "Rent, a guess", {
    state: "open",
    amount: "65000",
    category: "rent",
    suggested: true,
  }),
  {
    deal: {
      source: "d1",
      client: "tide",
      title: "Tidewell site",
      stage: "proposal",
      value: { amount: "450000", currency: "INR" },
      expected: "2027-01-15",
      cameFrom: "Referral",
    },
  },
  { deal: { source: "d2", client: "kaveri", title: "Kaveri app", stage: "new" } },
  {
    deal: {
      source: "d3",
      client: "quiet",
      title: "Quiet launch",
      stage: "in-talks",
      value: { amount: "90000", currency: "INR" },
    },
  },
  {
    deal: {
      source: "d5",
      client: "kaveri",
      title: "Kaveri menu cards",
      stage: "new",
      value: { amount: "12000", currency: "INR" },
    },
  },
  {
    deal: {
      source: "d4",
      client: "orbit",
      title: "Orbit refresh",
      stage: "deciding",
      value: { amount: "3000", currency: "USD" },
    },
  },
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
  yield* receiptsList(orgId);
  const applied = yield* (yield* KinImport.KinImport).apply(
    orgId,
    ownerId,
    Stream.fromIterable([header, ...rows].map((one) => JSON.stringify(one))),
  );
  assert.deepStrictEqual(applied.problems, []);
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
  yield* change("Kaveri website", {
    owner: person("dev"),
    notes: "Ship before the fair",
    fields: {
      members: ["person:zoya"],
      repos: ["ambermill/kaveri"],
      billing: "hourly",
      billableHours: "12.5",
      hourlyRate: { minor: 250_000, currency: "INR" },
      hourlyCap: { minor: 4_000_000, currency: "INR" },
      startsOn: "2026-05-01",
      renewsOn: "2027-05-01",
      noticeDays: "30",
    },
  });
  yield* change("Asha Rao", { fields: { billing: "true" } });
  yield* change("Design the menu page", { owner: person("tara") });
  yield* change("Set up hosting", { owner: person("dev"), fields: { alsoOn: ["person:arjun"] } });
  yield* change("Call the clinic", { owner: person("zoya") });
  yield* change("Name ideas", { owner: person("dev") });
  yield* change("Office plants", { state: "open" });
  yield* change("Office plants", { sensitive: true });
  yield* change("Flight to Pune", { fields: { fundedBy: "person:tara", reimbursement: "owed" } });
  yield* change("Hear from the printer", { state: "waiting", waitingOn: person("dev") });
  yield* sql`UPDATE kin_record_changes SET at = ${NOW - 9 * 86_400_000}
    WHERE org_id = ${orgId} AND record_id = (SELECT record_id FROM kin_records
      WHERE org_id = ${orgId} AND title = 'Hear from the printer')`;
  yield* change("Pay the rent", { repeat: { every: "month" } });
  yield* change("Team lunch", { team: true });
  yield* change("Send us the logo", { side: "theirs" });
  yield* change("Marked paid by hand", { state: "done" });
  const signs = yield* keyOf("Signs");
  const slip = yield* records.pay(orgId, writer, signs, {
    amount: { minor: 20_000, currency: "INR" },
    paidOn: "2026-12-11",
    originKey: "seed:slip",
  });
  yield* records.voidPayment(orgId, writer, signs, slip.paymentId);
  yield* setAgainst(orgId, writer, yield* keyOf("Advance for signs"), signs, false);
  yield* logTouch(orgId, {
    partyId: (yield* sql<{ id: string }>`SELECT record_id AS id FROM kin_records
      WHERE org_id = ${orgId} AND title = 'Dove Books'`)[0]!.id,
    kind: "call",
    at: NOW - 20 * 86_400_000,
    note: "Said they are busy",
    personId: null,
    by: { kind: "person", id: "zoya" },
    originKey: "seed:touch",
    now: NOW,
  });
  yield* change("Kaveri app", { owner: person("zoya") }, true);
  yield* change(
    "Kaveri menu cards",
    { state: "dropped", fields: { lostReason: "Too dear" } },
    true,
  );
  yield* change("Orbit refresh", { state: "done" }, true);
  yield* records.create(orgId, writer, {
    list: "milestones",
    originKey: "seed:milestone",
    title: "Menu live",
    owner: person("dev"),
    projectId: (yield* sql<{ id: string }>`SELECT record_id AS id FROM kin_records
      WHERE org_id = ${orgId} AND title = 'Kaveri website'`)[0]!.id,
    dueAt: Date.parse("2026-12-24T18:29:59.999Z"),
    dueAllDay: true,
  });
  yield* change("Design the menu page", { fields: { milestone: yield* keyOf("Menu live") } });
  yield* scopesNamed(orgId);
});

const lineOf = (one: Difference) =>
  `${one.reader} | ${one.check} | ${one.of} | ${one.what} | today ${one.today} | engine ${one.engine}`;

/** How much more home money, or how many more, the engine says. */
const more = (one: Difference) => {
  const [was, becomes] = [one.today, one.engine].map((text) =>
    Number(/^(?:INR )?(\d+)/.exec(text)?.[1] ?? Number.NaN),
  );
  return becomes! - was!;
};
/** Every difference still standing, by its cause and where the fault is. A new one fails the test. */
const KNOWN: ReadonlyArray<{
  readonly fault: "definition" | "engine" | "today's app" | "comparison";
  readonly cause: string;
  readonly is: (one: Difference, key: (title: string) => string) => boolean;
}> = [
  {
    fault: "engine",
    cause: "A formula knows today but not the time, so a task due earlier today is late tomorrow.",
    is: (one, key) =>
      one.what === "late" && [key("Call the clinic"), key("Orbit Dental")].includes(one.of),
  },
  {
    fault: "engine",
    cause: "A count named on a role's card is the whole company's, not what that person may see.",
    is: (one, key) =>
      one.reader === "zoya" &&
      one.of === key("Kaveri Foods") &&
      ["we_owe", "they_owe", "they_late"].includes(one.what),
  },
  {
    fault: "engine",
    cause: "A person gets a figure only with every record under it, so the credit note opens too.",
    is: (one) => one.reader === "dev" && one.check === "credit_notes: who can open them",
  },
  {
    fault: "today's app",
    cause: "An invoice can be marked Paid with no payment recorded. It comes back as owed.",
    is: (one, key) =>
      one.of === key("Marked paid by hand") ||
      (one.check === "money: figures" && [700_000, 1].includes(more(one))),
  },
];

describe("Space comparison", () => {
  it.effect("reads one company from both sides and catches a wrong amount and a wrong sight", () =>
    Effect.gen(function* () {
      yield* seed;
      const { c, problems } = compileSources(starterSources());
      assert.deepStrictEqual(problems, []);
      const projects = yield* Crm.projects(orgId, NOW, {}, KIN_OWNER_LEVEL);
      assert.deepStrictEqual(
        Object.fromEntries(projects.rows.map((one) => [one.name, one.health])),
        {
          "Kaveri website": "at_risk",
          "Orbit care plan": "late",
          "Quiet rebrand": "at_risk",
          "Orbit app": "at_risk",
          "Dove shop": "at_risk",
          "Hiring page": "at_risk",
          "Office move": "on_track",
        },
      );
      const brought = yield* bringOver(orgId);
      const key = (title: string) => {
        const one = brought.records.find(({ cells }) => (cells.what ?? cells.name) === title);
        if (one?.from.key == null) throw new Error(`Not brought over: ${title}`);
        return one.from.key;
      };
      const honest = yield* compareCompany({ orgId, now: NOW, c, brought });
      assert.deepStrictEqual(
        honest.differences.filter((one) => !KNOWN.some(({ is }) => is(one, key))).map(lineOf),
        [],
      );
      assert.deepStrictEqual(
        KNOWN.filter(({ is }) => !honest.differences.some((one) => is(one, key))),
        [],
      );
      assert.deepStrictEqual(honest.lines.length, 60);
      assert.deepStrictEqual(brought.leftOut.map((one) => `${one.count} ${one.what}`).toSorted(), [
        '1 Entries on the list "vehicles"',
        "1 Invoices marked Paid with less than that recorded",
        "1 Links from a record to a record of any kind",
        "1 Suggested expenses",
        "1 The history of each record",
      ]);

      // One amount is off by a rupee. One hidden client opens as another closes: the count agrees.
      const was = new Set(honest.differences.map(lineOf));
      const planted = yield* compareCompany({
        orgId,
        now: NOW,
        c,
        brought: {
          ...brought,
          records: brought.records.map((one) => {
            const cells =
              one.cells.what === "Packaging design"
                ? { typed_total: 11_800_100 }
                : one.cells.name === "Quiet Harbour"
                  ? { private: "no" }
                  : one.cells.name === "Croma Stores"
                    ? { private: "yes" }
                    : {};
            return { ...one, cells: { ...one.cells, ...cells } };
          }),
        },
      });
      const caught = planted.differences.map(lineOf).filter((line) => !was.has(line));
      for (const line of [
        `rhea (owner) | invoices: what each one says | ${key("Packaging design")} | amount | today INR 11800000 | engine INR 11800100`,
        `zoya | clients: who can open them | ${key("Quiet Harbour")} | can open (clients) | today no | engine yes`,
        `zoya | clients: who can open them | ${key("Croma Stores")} | can open (clients) | today yes | engine no`,
      ])
        assert.include(caught, line);
    }).pipe(Effect.provide(layer)),
  );
});
