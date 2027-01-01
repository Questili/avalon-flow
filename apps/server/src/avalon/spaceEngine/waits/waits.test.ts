// Loaded first: the chat and trigger modules import each other.
import "../../chat/AvalonChatService.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { AvalonAgentId, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineCommand } from "@t3tools/contracts/avalonEngine";
import { AvalonEngineWaitsResult } from "@t3tools/contracts/avalonEngineWaits";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";
import * as TestClock from "effect/testing/TestClock";
import { ownerLevel } from "../../people/AvalonAccess.ts";
import { liveHolds } from "../../pulse/holds.ts";
import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";

import { ServerConfig } from "../../../config.ts";
import { AvalonIdentity } from "../../chat/AvalonIdentity.ts";
import * as AvalonChat from "../../chat/layer.ts";
import * as AvalonOpen from "../../open/AvalonOpen.ts";
import * as OpenPeople from "../../open/people.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import * as AvalonPulse from "../../pulse/AvalonPulse.ts";
import * as SpaceTriggers from "../triggers/SpaceTriggers.ts";
import { readBell } from "../../bell/bell.ts";
import { personHoldNow } from "../../triggers/quietHold.ts";
import { compile, type Def } from "../lang.ts";
import { decide, empty, type Cmd, type Who } from "../engine.ts";
import { LEAVE } from "../fixtures/leave.ts";
import { everyRow, systemWho } from "../service/chatRefs.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import { addedTo } from "../service/told.ts";
import { starterSources } from "../starters/starters.ts";
import { planImport } from "../transfer/importPlan.ts";
import { applyImport } from "../transfer/importSave.ts";
import { view } from "../view.ts";
import { yaml } from "../yaml.ts";
import { buildPersonMorning, spaceWaitSenses } from "../brief/brief.ts";
import { readMySpaceWaits, readSpaceWaits, readWaitLoads } from "./query.ts";
import * as SpaceWaits from "./service.ts";
import { sweepOrg } from "./sweep.ts";

const orgId = AvalonOrgId.make("org");
const rhea = AvalonPersonId.make("rhea");
const dev = AvalonPersonId.make("dev");
const zoya = AvalonPersonId.make("zoya");
const nita = AvalonPersonId.make("nita");
const chief = AvalonAgentId.make("chief");
const TODAY = "2026-12-22";
const DAY_MS = 86_400_000;
const BASE_MS = Date.UTC(2026, 11, 22, 10, 0); // 2026-12-22T10:00Z
const encodeWaitsResult = Schema.encodeEffect(AvalonEngineWaitsResult);
const decodeWaitsResult = Schema.decodeEffect(AvalonEngineWaitsResult);

const CLINIC_YAML = `
space: clinic
name: Clinic
kinds:
  bookings:
    title: patient
    words: { one: Booking, many: Bookings, add: New booking }
    fields:
      patient: { words: Patient, type: text, need: true }
      doctor: { words: Doctor, type: person, need: true, start: me }
      slot: { words: Slot, type: date }
      hidden_note: { words: Private note, type: choice, of: ["yes", "no"], start: "'no'" }
    stages:
      booked: { words: Booked }
      seen: { words: Seen }
    moves:
      finish: { words: Mark seen, from: [booked], to: seen }
    done: "stage = 'seen'"
    waits: { on: doctor, by: slot, say: "See patient" }
roles:
  front_desk:
    bookings:
      see: "hidden_note = 'no'"
      show: [patient, doctor, stage]
      do: [add, finish]
  doctor_role:
    bookings:
      see: "doctor = me and hidden_note = 'no'"
      show: [patient, doctor, slot, stage]
      do: [finish]
screens:
  home:
    open: { list: bookings, where: "stage = 'booked'", show: [patient, doctor, slot] }
`;

const TRIPS_YAML = `
space: clinic
name: Trips
kinds:
  trips:
    title: name
    fields:
      name: { type: text, need: true }
      guide: { type: person, need: true }
    stages:
      open: {}
      over: {}
    values:
      leaves: "earliest(stops.day)"
    done: "stage = 'over'"
    waits: { on: guide, by: leaves }
  stops:
    fields:
      trip: { type: link, to: trips, need: true }
      day: { type: date, need: true }
      hidden: { type: choice, of: ["yes", "no"], start: "'no'" }
roles:
  front_desk:
    trips: { see: all, show: [name, guide, leaves, stage], do: [edit] }
    stops: { see: "hidden = 'no'", show: [trip, day] }
  doctor_role:
    trips: { see: all, show: [name, guide, leaves, stage], do: [edit] }
screens:
  home:
    open: { list: trips, show: [name, guide, leaves] }
`;

describe("view.ts visibleWaits (viewer sight)", () => {
  const def = yaml(CLINIC_YAML) as unknown as Def;
  const { c, problems } = compile(def);
  assert.deepStrictEqual(problems, []);

  const owner: Who = { id: "rhea", owner: true, roles: [] };
  const desk: Who = { id: "zoya", owner: false, roles: ["front_desk"] };
  const doc: Who = { id: "dev", owner: false, roles: ["doctor_role"] };
  const both: Who = { id: "dev", owner: false, roles: ["front_desk", "doctor_role"] };

  const apply = (cmds: ReadonlyArray<Cmd>) => {
    const out = decide(c, empty(c, TODAY), owner, cmds);
    if (!("ok" in out)) throw new Error(JSON.stringify(out));
    return out.state;
  };

  it("never leaks hidden records, hidden due dates, or cross-role fields through view.waits", () => {
    const s = apply([
      {
        do: "add",
        kind: "bookings",
        with: { patient: "Asha", doctor: "dev", slot: "2026-12-23" },
      },
      {
        do: "add",
        kind: "bookings",
        with: { patient: "Bina", doctor: "zoya", slot: "2026-12-24" },
      },
      {
        do: "add",
        kind: "bookings",
        with: { patient: "Secret", doctor: "dev", slot: "2026-12-23", hidden_note: "yes" },
      },
    ]);

    // Owner sees all three waits with their due dates.
    assert.deepStrictEqual(
      view(c, s, owner).waits.map((w) => [w.id, w.who, w.by]),
      [
        ["bookings:1", "dev", "2026-12-23"],
        ["bookings:2", "zoya", "2026-12-24"],
        ["bookings:3", "dev", "2026-12-23"],
      ],
    );

    // Front desk sees Asha & Bina (not Secret), and `slot` is hidden from front_desk so `by` is null.
    assert.deepStrictEqual(
      view(c, s, desk).waits.map((w) => [w.id, w.who, w.by]),
      [
        ["bookings:1", "dev", null],
        ["bookings:2", "zoya", null],
      ],
    );

    // Doctor sees only his non-hidden booking, with `slot`.
    assert.deepStrictEqual(
      view(c, s, doc).waits.map((w) => [w.id, w.who, w.by]),
      [["bookings:1", "dev", "2026-12-23"]],
    );

    // Holding BOTH roles: sees Bina via front_desk, but doctor_role's `slot` must NOT leak onto Bina!
    assert.deepStrictEqual(
      view(c, s, both).waits.map((w) => [w.id, w.who, w.by]),
      [
        ["bookings:1", "dev", "2026-12-23"],
        ["bookings:2", "zoya", null],
      ],
    );
  });

  it("omits waits when `done`, `while`, or `on` depends on a field the viewer cannot see", () => {
    const restrictedYaml = `
space: desk
name: Desk
kinds:
  items:
    title: name
    fields:
      name: { type: text, need: true }
      assignee: { type: person }
      flag: { type: choice, of: ["yes", "no"], start: "'yes'" }
      due: { type: date }
    stages:
      open: {}
      closed: {}
    done: "stage = 'closed'"
    waits:
      main: { on: assignee, by: due, while: "flag = 'yes'" }
roles:
  no_who:
    items: { see: all, show: [name, stage, flag, due] }
  no_while:
    items: { see: all, show: [name, stage, assignee, due] }
  no_done:
    items: { see: all, show: [name, assignee, flag, due] }
`;
    const compiled = compile(yaml(restrictedYaml) as unknown as Def);
    assert.deepStrictEqual(compiled.problems, []);
    const res = decide(compiled.c, empty(compiled.c, TODAY), owner, [
      {
        do: "add",
        kind: "items",
        with: { name: "Check", assignee: "dev", due: "2026-12-23" },
      },
    ]);
    assert.isTrue("ok" in res);
    if (!("ok" in res)) return;
    assert.lengthOf(view(compiled.c, res.state, owner).waits, 1);
    for (const role of ["no_who", "no_while", "no_done"]) {
      assert.deepStrictEqual(
        view(compiled.c, res.state, { id: "dev", owner: false, roles: [role] }).waits,
        [],
        `role ${role} must not see waits built on hidden fields`,
      );
    }
  });

  it("evaluates aggregated `done` expressions inside viewer sight without leaking hidden child records", () => {
    const ledgerYaml = `
space: ledger
name: Ledger
kinds:
  bills:
    title: label
    fields:
      label: { type: text, need: true }
      collector: { type: person, need: true }
      total: { type: number, need: true }
    values:
      paid: "sum(receipts.amount)"
      left: "total - paid"
    done: "left <= 0"
    waits: { on: collector, say: "Collect payment" }
  receipts:
    fields:
      bill: { type: link, to: bills, need: true }
      amount: { type: number, need: true }
      hidden: { type: choice, of: ["yes", "no"], start: "'no'" }
roles:
  clerk:
    bills: { see: all, show: [label, collector, total, paid, left] }
    receipts: { see: "hidden = 'no'", show: [bill, amount] }
`;
    const compiled = compile(yaml(ledgerYaml) as unknown as Def);
    assert.deepStrictEqual(compiled.problems, []);
    const res = decide(compiled.c, empty(compiled.c, TODAY), owner, [
      {
        do: "add",
        kind: "bills",
        as: "b",
        with: { label: "Rent", collector: "dev", total: 100 },
      },
      {
        do: "add",
        kind: "receipts",
        with: { bill: "$b", amount: 100, hidden: "yes" },
      },
    ]);
    assert.isTrue("ok" in res);
    if (!("ok" in res)) return;
    // Owner sees the hidden receipt -> bill is done -> no wait.
    assert.deepStrictEqual(view(compiled.c, res.state, owner).waits, []);
    // Clerk cannot see the hidden receipt -> within clerk's sight `left` is still 100, so wait stays visible (no hidden receipt leaked).
    assert.deepStrictEqual(
      view(compiled.c, res.state, { id: "dev", owner: false, roles: ["clerk"] }).waits.map((w) => [
        w.id,
        w.who,
      ]),
      [["bills:1", "dev"]],
    );
  });
});

/** The seeded company is this host's own: the live list answers no one else's. */
const identity = Layer.effect(
  AvalonIdentity,
  Effect.map(AvalonIdentity, (host) =>
    AvalonIdentity.of({ ...host, owner: { _tag: "person", orgId, personId: rhea } }),
  ),
);

const makeLayer = (storage?: "memory" | "file") => {
  const base = AvalonChat.layerWithWork.pipe(
    Layer.provideMerge(AvalonPersistence.layer),
    Layer.provideMerge(
      makeMigratedSqliteLayer(storage === "file" ? { storage: "file" } : undefined),
    ),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-waits-" })),
    Layer.provideMerge(NodeServices.layer),
  );
  return Layer.mergeAll(SpaceEngine.layer, SpaceWaits.layer, identity).pipe(
    Layer.provideMerge(SpaceRecords.layer),
    Layer.provideMerge(base),
  );
};

const as = (person: AvalonPersonId) => [{ _tag: "person" as const, orgId, personId: person }];

const seedOrg = Effect.fn("test.seedOrg")(function* (extraYaml?: string, includeStarters = true) {
  const sql = yield* SqlClient.SqlClient;
  yield* TestClock.setTime(BASE_MS);
  const stamp = "2026-12-01T00:00:00.000Z";
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Ambermill', ${stamp})`;
  yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'UTC', '08:30', '18:00', '02:00', 0, 1, '09:00', '[]')`;
  for (const [person, access] of [
    [rhea, "owner"],
    [dev, "member"],
    [zoya, "member"],
    [nita, "member"],
  ] as const)
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES (${person}, ${orgId}, ${person}, ${person[0]!.toUpperCase() + person.slice(1)}, ${stamp}, ${access})`;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES (${chief}, ${orgId}, 'Chief', 'lead', ${rhea}, ${stamp})`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
    VALUES ('chat-chief', ${orgId}, 'team_group', 0, ${stamp})`;
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json,
      worker_projects_json, owner_chat_id, domain)
    VALUES (${chief}, ${orgId}, 'Chief', 0, '{}', '[]', 'chat-chief', 'chief-of-staff')`;

  const store = yield* SpaceRecords.SpaceRecords;
  const sources = [
    ...(includeStarters ? starterSources() : []),
    ...(extraYaml === undefined ? [] : [{ space: "clinic", version: 1, body: extraYaml }]),
  ];
  const published = yield* store.publish(orgId, {
    sources,
    over: 0,
    checkId: "check-1",
    by: rhea,
  });
  assert.isTrue(published.ok, JSON.stringify(published));

  if (includeStarters) {
    yield* store.setRoles(orgId, {
      space: "tasks",
      person: dev,
      roles: ["team"],
      by: rhea,
    });
    yield* store.setRoles(orgId, {
      space: "tasks",
      person: zoya,
      roles: ["team"],
      by: rhea,
    });
  }
  if (extraYaml !== undefined) {
    yield* store.setRoles(orgId, {
      space: "clinic",
      person: dev,
      roles: ["front_desk", "doctor_role"],
      by: rhea,
    });
    yield* store.setRoles(orgId, {
      space: "clinic",
      person: zoya,
      roles: ["front_desk"],
      by: rhea,
    });
  }
});

let reqCounter = 0;
const actAs = Effect.fn("test.actAs")(function* (
  person: AvalonPersonId,
  commands: ReadonlyArray<AvalonEngineCommand>,
) {
  const engine = yield* SpaceEngine.SpaceEngine;
  const out = yield* engine.act(as(person), {
    orgId,
    requestId: `req-${(reqCounter += 1)}`,
    commands,
  });
  assert.strictEqual(out._tag, "done", JSON.stringify(out));
  if (out._tag !== "done") throw new Error(JSON.stringify(out));
  return out;
});

/** What this person's bell says at `at`, newest first. */
const bellOf = Effect.fn("test.bellOf")(function* (personId: AvalonPersonId, at?: number) {
  if (at !== undefined) yield* TestClock.setTime(at);
  const page = yield* readBell(orgId, personId);
  assert.strictEqual(page.unread, page.items.length);
  return page.items.map((item) => `${item.title} · ${item.line}`);
});

/** What the app itself wrote in chats this person is in. */
const linesFor = Effect.fn("test.linesFor")(function* (personId: AvalonPersonId) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ body: string }>`SELECT m.body
    FROM avalon_messages m
    JOIN avalon_chat_members cm ON cm.org_id = m.org_id AND cm.chat_id = m.chat_id
    WHERE m.org_id = ${orgId} AND cm.principal_kind = 'person' AND cm.person_id = ${personId}
      AND m.author_kind = 'system' AND m.status = 'posted'
    ORDER BY m.rowid ASC`;
  return rows.map((row) => row.body);
});

describe("what a day brings by itself", () => {
  const BILLS = `
space: clinic
name: Rent
kinds:
  bills:
    title: tenant
    fields:
      tenant: { type: text, need: true }
      amount: { type: number, need: true }
      due: { type: date, need: true }
      every: { type: choice, of: [month] }
    stages: { open: {}, paid: {} }
    moves: { pay: { from: [open], to: paid } }
    done: "stage = 'paid'"
    waits:
      pay: { on: added_by, by: due }
      agree: { on: owners, while: "amount > 100", say: Agree to it }
    repeats: { on: due, every: every, when: "due <= today" }
roles:
  front_desk: { bills: { see: all, do: [add, pay] } }
  doctor_role: { bills: { see: all } }
`;
  const bills = Effect.fn("test.bills")(function* () {
    const store = yield* SpaceRecords.SpaceRecords;
    const list = yield* store.list(
      orgId,
      { id: rhea, owner: true, roles: [] },
      { kind: "bills", sort: { name: "due" } },
    );
    return list!.rows.map(({ cells }) => `${cells.tenant} ${cells.due}`);
  });

  it.effect("asks the owners, and only them, where a wait is on them", () =>
    Effect.gen(function* () {
      yield* seedOrg(BILLS, false);
      const bill = (tenant: string, amount: number): AvalonEngineCommand => ({
        do: "add",
        kind: "bills",
        with: { tenant, amount, due: "2027-03-01" },
      });
      yield* actAs(zoya, [bill("Small", 5), bill("Large", 500)]);
      const asked = Effect.fnUntraced(function* (person: AvalonPersonId) {
        const store = yield* SpaceRecords.SpaceRecords;
        const who = yield* store.who(orgId, { id: person, owner: person === rhea });
        const all = yield* readSpaceWaits({ orgId, who, moment: `${TODAY}T10:00`, on: person });
        return all.filter((one) => one.wait === "agree").map((one) => [one.title, one.role]);
      });
      assert.deepStrictEqual(yield* asked(rhea), [["Large", "owners"]]);
      for (const person of [zoya, dev]) assert.deepStrictEqual(yield* asked(person), []);
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("adds next month's once its day comes, and says nothing changed on this one", () =>
    Effect.gen(function* () {
      yield* seedOrg(BILLS, false);
      const old = ["2026-10-24", "2026-11-24", "2026-12-24"].map((due): AvalonEngineCommand => ({
        do: "add",
        kind: "bills",
        with: { tenant: "Orbit", amount: 5, due, every: "month" },
      }));
      const { wrote } = yield* actAs(zoya, old);
      yield* sweepOrg(orgId);
      assert.lengthOf(yield* bills(), 3);
      const sweepAfter = Effect.fnUntraced(function* (days: number) {
        yield* TestClock.setTime(BASE_MS + days * DAY_MS);
        yield* sweepOrg(orgId);
      });
      for (const days of [2, 2.01, 3]) yield* sweepAfter(days);
      assert.deepStrictEqual(yield* bills(), [
        "Orbit 2026-10-24",
        "Orbit 2026-11-24",
        "Orbit 2026-12-24",
        "Orbit 2027-01-24",
      ]);
      const store = yield* SpaceRecords.SpaceRecords;
      const owner: Who = { id: rhea, owner: true, roles: [] };
      const last = wrote.at(-1)!.id;
      assert.lengthOf((yield* store.history(orgId, owner, last))!, 1);
      // Whoever publishes a Space is who it acts as.
      const [made] = (yield* store.history(orgId, owner, "bills:4"))!;
      assert.include(made, { by: rhea, via: "repeats", op: "add" });
      // Off for two months: each of them still comes.
      yield* sweepAfter(68);
      assert.deepStrictEqual((yield* bills()).slice(3), [
        "Orbit 2027-01-24",
        "Orbit 2027-02-24",
        "Orbit 2027-03-24",
      ]);
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect(
    "keeps repeating after editing an overdue expense while keeping main's rules for imports, backdated entries, month-end shifts, and tasks",
    () =>
      Effect.gen(function* () {
        yield* seedOrg();
        const store = yield* SpaceRecords.SpaceRecords;
        const owner: Who = { id: rhea, owner: true, roles: [] };
        const duesFor = (what: string) =>
          Effect.map(store.list(orgId, owner, { kind: "expenses", size: 200 }), (page) =>
            (page?.rows ?? [])
              .filter((row) => row.cells.what === what)
              .map((row) => String(row.cells.due))
              .toSorted(),
          );

        // 1. Overdue repeating rent of Jan 31 (created Jan 1) edited in April still goes on.
        yield* TestClock.setTime(Date.UTC(2027, 0, 1, 10, 0));
        const { wrote } = yield* actAs(rhea, [
          {
            do: "add",
            kind: "expenses",
            as: "rent",
            with: { what: "Office rent", amount: 5000, due: "2027-01-31", repeat_every: "month" },
          },
        ]);
        const rentId = wrote.find((row) => row.as === "rent")!.id;
        yield* TestClock.setTime(Date.UTC(2027, 3, 10, 10, 0));
        yield* actAs(rhea, [{ do: "edit", id: rentId, with: { notes: "Updated landlord note" } }]);
        yield* sweepOrg(orgId);
        assert.deepStrictEqual(yield* duesFor("Office rent"), [
          "2027-01-31",
          "2027-02-28",
          "2027-03-31",
          "2027-04-30",
        ]);

        // 2. Backdated lone entry added in April does NOT backfill missed months (as on main).
        yield* actAs(rhea, [
          {
            do: "add",
            kind: "expenses",
            with: { what: "Studio lease", amount: 8000, due: "2027-02-15", repeat_every: "month" },
          },
        ]);
        yield* sweepOrg(orgId);
        assert.deepStrictEqual(yield* duesFor("Studio lease"), ["2027-02-15"]);

        // 3. Astra case 1: 24 monthly rents (Jan 2025-Dec 2026) with a 1-cent rent increase halfway,
        // added on Jan 15, 2027: stays 24 rows (no extra catch-up rows spawned).
        yield* TestClock.setTime(Date.UTC(2027, 0, 15, 10, 0));
        const rent24 = Array.from({ length: 24 }, (_, idx) => {
          const year = 2025 + Math.floor(idx / 12);
          const month = String((idx % 12) + 1).padStart(2, "0");
          return {
            do: "add" as const,
            kind: "expenses",
            with: {
              what: "Historical rent",
              amount: idx < 12 ? 5000 : 5001,
              due: `${year}-${month}-10`,
              repeat_every: "month",
            },
          };
        });
        yield* actAs(rhea, rent24);
        yield* sweepOrg(orgId);
        assert.lengthOf(yield* duesFor("Historical rent"), 24);

        // 4. Astra case 2: Oct 31, Dec 1 (Nov 30 + 1 business day), Dec 31 -> one Jan 31, one Feb 28.
        yield* actAs(rhea, [
          {
            do: "add",
            kind: "expenses",
            with: { what: "Shifted rent", amount: 5000, due: "2026-10-31", repeat_every: "month" },
          },
          {
            do: "add",
            kind: "expenses",
            with: { what: "Shifted rent", amount: 5000, due: "2026-12-01", repeat_every: "month" },
          },
          {
            do: "add",
            kind: "expenses",
            with: { what: "Shifted rent", amount: 5000, due: "2026-12-31", repeat_every: "month" },
          },
        ]);
        yield* sweepOrg(orgId);
        yield* TestClock.setTime(Date.UTC(2027, 1, 15, 10, 0));
        yield* sweepOrg(orgId);
        assert.deepStrictEqual(yield* duesFor("Shifted rent"), [
          "2026-10-31",
          "2026-12-01",
          "2026-12-31",
          "2027-01-31",
          "2027-02-28",
        ]);

        // 5. Astra case 3: monthly 'Site visit' at HQ Dec 10 09:00 + one-off 'Site visit' at Warehouse
        // Jan 10 16:00 keeps BOTH January appointments (3 tasks total).
        const visitAdded = yield* actAs(rhea, [
          {
            do: "add",
            kind: "tasks",
            as: "hq",
            with: {
              what: "Site visit",
              type: "meeting",
              place: "HQ",
              due: "2026-12-10T09:00",
              repeat_every: "month",
            },
          },
          {
            do: "add",
            kind: "tasks",
            with: {
              what: "Site visit",
              type: "meeting",
              place: "Warehouse",
              due: "2027-01-10T16:00",
            },
          },
        ]);
        const hqId = visitAdded.wrote.find((row) => row.as === "hq")!.id;
        yield* actAs(rhea, [{ do: "move", id: hqId, by: "finish" }]);
        const visits = (yield* store.list(orgId, owner, { kind: "tasks", size: 50 }))!.rows
          .filter((row) => row.cells.what === "Site visit")
          .map((row) => `${row.cells.place}@${row.cells.due}`)
          .toSorted();
        assert.deepStrictEqual(visits, [
          "HQ@2026-12-10T09:00",
          "HQ@2027-01-10T09:00",
          "Warehouse@2027-01-10T16:00",
        ]);
      }).pipe(Effect.provide(makeLayer("file"))),
  );
});

/** What waits on this person now, as `AvalonOpen` reads it for their screens. */
const waitingOn = Effect.fn("test.waitingOn")(function* (id: AvalonPersonId) {
  const store = yield* SpaceRecords.SpaceRecords;
  const at = yield* Clock.currentTimeMillis;
  return yield* readMySpaceWaits({
    orgId,
    who: yield* store.who(orgId, { id, owner: yield* ownerLevel(orgId, id) }),
    moment: timeIn(at, yield* ownerZone(orgId)).slice(0, 16),
    holds: yield* liveHolds(orgId, at),
  });
});

describe("SpaceWaits: Waiting on you, counts, reminders, and done notices", () => {
  it.effect(
    "each budget over its limit waits on the owners until spending or the period changes",
    () =>
      Effect.gen(function* () {
        yield* seedOrg();
        const budgets = (id: AvalonPersonId) =>
          Effect.map(waitingOn(id), ({ bySpace }) => bySpace.plans ?? 0);
        const { wrote } = yield* actAs(rhea, [
          { do: "add", kind: "budgets", with: { limit: 90, category: "meals", alerts: null } },
          { do: "add", kind: "budgets", with: { limit: 100 } },
          {
            do: "add",
            kind: "expenses",
            as: "meal",
            with: { what: "Lunch", category: "meals", amount: 110 },
          },
          { do: "add", kind: "money_out", with: { expense: "$meal", amount: 90, paid_on: TODAY } },
        ]);
        const expense = wrote.find((row) => row.as === "meal")!.id;
        const pay = (amount: number) =>
          actAs(rhea, [
            { do: "add", kind: "money_out", with: { expense, amount, paid_on: TODAY } },
          ]);
        assert.strictEqual(yield* budgets(rhea), 0);
        yield* pay(10);
        assert.strictEqual(yield* budgets(rhea), 1);
        const last = yield* pay(9);
        assert.strictEqual(yield* budgets(rhea), 2);
        assert.strictEqual(yield* budgets(dev), 0);
        const morning = yield* buildPersonMorning({
          orgId,
          personId: rhea,
          owner: true,
          at: BASE_MS,
          zone: "UTC",
        });
        assert.lengthOf(
          morning.needsYou.filter(({ line }) => line.includes("Budget over limit")),
          2,
        );
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE org_id = ${orgId} AND person_id = ${dev}`;
        assert.strictEqual(yield* budgets(dev), 2);
        const mute = (alerts: string) =>
          actAs(dev, [{ do: "edit", id: "budgets:1", with: { alerts } }]);
        yield* sweepOrg(orgId, BASE_MS);
        yield* mute("off");
        assert.strictEqual(yield* budgets(rhea), 1);
        assert.deepStrictEqual(yield* sweepOrg(orgId, BASE_MS + 60_000), {
          reminded: 0,
          doneNotified: 0,
        });
        assert.deepStrictEqual(yield* bellOf(rhea), []);
        yield* mute("on");
        assert.strictEqual(yield* budgets(rhea), 2);
        yield* actAs(rhea, [{ do: "reverse", id: last.wrote[0]!.id }]);
        assert.strictEqual(yield* budgets(rhea), 1);
        yield* TestClock.setTime(Date.UTC(2027, 0, 1, 10));
        assert.strictEqual(yield* budgets(rhea), 0);
      }).pipe(Effect.provide(makeLayer())),
  );

  it.effect(
    "what was late already in an imported list reminds nobody, what comes due after does",
    () =>
      Effect.gen(function* () {
        yield* seedOrg(CLINIC_YAML, false);
        const store = yield* SpaceRecords.SpaceRecords;
        const booked = (patient: string, slot: string) => [patient, dev, slot];
        const asker = yield* SpaceEngine.askerIn(store, as(rhea), orgId);
        const list = {
          orgId,
          space: "clinic",
          kind: "bookings",
          source: {
            _tag: "rows",
            headers: ["patient", "doctor", "slot"],
            rows: [booked("Old", "2026-11-02"), booked("Soon", "2026-12-24")],
          },
          mapping: { columns: ["patient", "doctor", "slot"] },
        } as const;
        const { check } = yield* planImport(asker, list, true);
        yield* applyImport(asker, { ...list, fingerprint: check.fingerprint, requestId: "r" });
        // Theirs from before the file still is news.
        yield* actAs(rhea, [
          {
            do: "add",
            kind: "bookings",
            with: { patient: "Typed", doctor: dev, slot: "2026-12-20" },
          },
        ]);
        const told = Effect.map(readBell(orgId, dev), (bell) =>
          bell.items.map((item) => item.title).toSorted(),
        );
        yield* sweepOrg(orgId);
        assert.deepStrictEqual(yield* told, ["Typed"]);
        yield* TestClock.setTime(BASE_MS + DAY_MS);
        yield* sweepOrg(orgId);
        assert.deepStrictEqual(yield* told, ["Soon", "Typed"]);
      }).pipe(Effect.provide(makeLayer())),
  );

  // Where a rule, or a record's rules together, name two amounts, neither is surely the one.
  const RENTS = `
space: clinic
name: Rents
kinds:
  rents:
    title: label
    currency: own
    fields:
      label: { type: text, need: true }
      total: { type: money, need: true }
      paid: { type: money, need: true }
    values: { left: "total - paid" }
    done: "left = 0"
    waits:
      one: { on: added_by, while: "(label = 'one' or label = 'two rules') and left != 0" }
      twice: { on: added_by, while: "label = 'same twice' and left > 0 and left != 0" }
      paid_first: { on: added_by, while: "label = 'paid first' and paid > 0 and left != 0" }
      left_first: { on: added_by, while: "label = 'left first' and left != 0 and paid > 0" }
      other: { on: added_by, while: "label = 'two rules' and paid != 0" }
`;
  it.effect("says how much is still to pay, and nothing where money isn't what it waits for", () =>
    Effect.gen(function* () {
      yield* seedOrg(RENTS);
      const usd = (minor: number) => ({ minor, currency: "USD" });
      const bought = { currency: "USD", bought: "2026-12-20" };
      yield* actAs(rhea, [
        {
          do: "add",
          kind: "expenses",
          as: "power",
          with: { ...bought, what: "Power", amount: usd(9_000) },
        },
        {
          do: "add",
          kind: "money_out",
          with: {
            expense: "$power",
            how: "company paid",
            amount: usd(2_500),
            paid_on: "2026-12-21",
          },
        },
        {
          do: "add",
          kind: "expenses",
          with: { ...bought, what: "Shoes", amount: usd(4_000), funded_by: dev, payback: "owed" },
        },
        {
          do: "add",
          kind: "tasks",
          with: { what: "Call the plumber", owner: rhea, due: "2026-12-22" },
        },
        ...["one", "same twice", "paid first", "left first", "two rules"].map(
          (label): AvalonEngineCommand => ({
            do: "add",
            kind: "rents",
            with: { currency: "USD", label, total: usd(9_000), paid: usd(2_500) },
          }),
        ),
      ]);
      const { items } = yield* decodeWaitsResult(yield* encodeWaitsResult(yield* waitingOn(rhea)));
      assert.deepStrictEqual(Object.fromEntries(items.map((item) => [item.title, item.amount])), {
        Power: usd(6_500),
        Shoes: usd(4_000),
        "Call the plumber": undefined,
        one: usd(6_500),
        "same twice": usd(6_500),
        "paid first": undefined,
        "left first": undefined,
        "two rules": undefined,
      });
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect(
    "feeds Waiting on you, AvalonOpen counts, and per-Space badges across live Spaces without leaks",
    () =>
      Effect.gen(function* () {
        yield* seedOrg(CLINIC_YAML);
        yield* actAs(rhea, [
          {
            do: "add",
            kind: "tasks",
            with: { what: "Send deck", owner: dev, due: "2026-12-20" },
          },
          {
            do: "add",
            kind: "tasks",
            with: { what: "Later this week", owner: dev, due: "2026-12-25" },
          },
          { do: "add", kind: "tasks", with: { what: "Someday", owner: dev } },
          {
            do: "add",
            kind: "tasks",
            with: { what: "Private review", owner: rhea, due: "2026-12-22", private: "yes" },
          },
          {
            do: "add",
            kind: "bookings",
            with: { patient: "Asha", doctor: dev, slot: "2026-12-22" },
          },
          {
            do: "add",
            kind: "bookings",
            with: { patient: "Bina", doctor: zoya, slot: "2026-12-24" },
          },
          {
            do: "add",
            kind: "bookings",
            with: { patient: "Hidden VIP", doctor: dev, slot: "2026-12-22", hidden_note: "yes" },
          },
        ]);

        // Dev is somewhere it is tomorrow already: a Space's dates go by the company's day.
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE avalon_people SET time_zone = 'Pacific/Kiritimati' WHERE person_id = ${dev}`;

        // Dev sees his late task + today's booking, not what is due later or has no day yet (NOT Hidden VIP, NOT Rhea's private task).
        const devWaits = yield* waitingOn(dev);
        // Contract schema round-trip check.
        const decoded = yield* decodeWaitsResult(yield* encodeWaitsResult(devWaits));
        assert.deepStrictEqual(decoded, devWaits);
        assert.strictEqual(devWaits.total, 2);
        assert.strictEqual(devWaits.late, 1);
        assert.deepStrictEqual(devWaits.bySpace, { tasks: 1, clinic: 1 });
        assert.deepStrictEqual(
          devWaits.items.map((item) => [item.space, item.title, item.late, item.by]),
          [
            ["tasks", "Send deck", true, "2026-12-20"],
            ["clinic", "Asha", false, "2026-12-22"],
          ],
        );

        // Zoya has front_desk (which hides `slot`): she sees Bina waiting on her with NO leaked due date!
        const zoyaWaits = yield* waitingOn(zoya);
        assert.strictEqual(zoyaWaits.total, 1);
        assert.deepStrictEqual(zoyaWaits.bySpace, { clinic: 1 });
        assert.strictEqual(zoyaWaits.items[0]!.title, "Bina");
        assert.isUndefined(zoyaWaits.items[0]!.by);

        // SQL parity check with multi-role viewer Dev (front_desk + doctor_role): Bina's `slot` stays hidden!
        const devAllVisible = yield* readSpaceWaits({
          orgId,
          who: yield* (yield* SpaceRecords.SpaceRecords).who(orgId, { id: dev, owner: false }),
          moment: "2026-12-22T10:00",
        });
        const bina = devAllVisible.find((row) => row.title === "Bina");
        assert.isDefined(bina);
        assert.isNull(bina!.by);

        // Nita has no roles -> zero waits, nothing leaked.
        const nitaWaits = yield* waitingOn(nita);
        assert.strictEqual(nitaWaits.total, 0);
        assert.deepStrictEqual(nitaWaits.bySpace, {});

        // AvalonOpen integrates Space waits into counts.needsYou, counts.spaceWaits, counts.spaces, and rows!
        const devOpen = yield* AvalonOpen.compute({
          orgId,
          viewer: { personId: dev, ownerLevel: false },
          at: BASE_MS,
          acceptSenses: ["entry_late", "entry_check"],
        });
        assert.strictEqual(devOpen.counts.spaceWaits, 2);
        assert.deepStrictEqual(devOpen.counts.spaces, { tasks: 1, clinic: 1 });
        // What is due later or never is his work too, and Hidden VIP and Rhea's stay unknown here.
        assert.deepStrictEqual(devOpen.counts.yours, { tasks: 3, clinic: 1 });
        // The pulse holds the late one as a fact too: it is still one row, counted once.
        assert.strictEqual(devOpen.counts.needsYou, 2);
        assert.deepStrictEqual(
          devOpen.rows.flatMap((row) =>
            row.item._tag === "spaceWait" ? [row.item.wait.title] : [],
          ),
          ["Send deck", "Asha"],
        );

        // Pausing Clinic removes its waiting records from Waiting on you and badges immediately.
        const engine = yield* SpaceEngine.SpaceEngine;
        yield* engine.pause(as(rhea), { orgId, space: "clinic", paused: true });
        const afterPause = yield* waitingOn(dev);
        assert.strictEqual(afterPause.total, 1);
        assert.deepStrictEqual(afterPause.bySpace, { tasks: 1 });
      }).pipe(Effect.provide(makeLayer())),
  );

  it.effect(
    "reminds before, on, and when late once each across restarts and clock changes, and tells whoever asked when done",
    () =>
      Effect.gen(function* () {
        yield* seedOrg(CLINIC_YAML);

        const added = yield* actAs(rhea, [
          {
            do: "add",
            kind: "bookings",
            as: "b1",
            with: { patient: "Asha", doctor: dev, slot: "2026-12-24" },
          },
          // Hidden `slot` for Zoya (front_desk): must NEVER send a reminder leaking `slot`!
          {
            do: "add",
            kind: "bookings",
            as: "b2",
            with: { patient: "Bina", doctor: zoya, slot: "2026-12-23" },
          },
        ]);
        const bookingId = added.wrote.find((w) => w.as === "b1")!.id;

        // 2 days before (Dec 22): too early for Dec 24 booking.
        const dayMinus2 = Date.UTC(2026, 11, 22, 10, 0);
        assert.deepStrictEqual(yield* sweepOrg(orgId, dayMinus2), {
          reminded: 0,
          doneNotified: 0,
        });
        assert.deepStrictEqual(yield* bellOf(dev, dayMinus2), []);
        assert.deepStrictEqual(yield* bellOf(zoya), []);

        // 1 day before (Dec 23): reminds Dev ONCE ("due tomorrow"). Zoya still gets nothing (slot hidden).
        const dayBefore = Date.UTC(2026, 11, 23, 10, 0);
        assert.deepStrictEqual(yield* sweepOrg(orgId, dayBefore), {
          reminded: 1,
          doneNotified: 0,
        });
        // Re-sweeping (e.g. after a restart) sends nothing more!
        assert.deepStrictEqual(yield* sweepOrg(orgId, dayBefore + 60_000), {
          reminded: 0,
          doneNotified: 0,
        });
        assert.deepStrictEqual(yield* bellOf(dev, dayBefore), ["Asha · Clinic · Due tomorrow"]);
        assert.deepStrictEqual(yield* bellOf(zoya), []);
        const sql = yield* SqlClient.SqlClient;

        // On the day (Dec 24): reminds Dev ONCE ("due today").
        const dayOn = Date.UTC(2026, 11, 24, 9, 0);
        assert.deepStrictEqual(yield* sweepOrg(orgId, dayOn), {
          reminded: 1,
          doneNotified: 0,
        });
        assert.deepStrictEqual(yield* sweepOrg(orgId, dayOn + 3_600_000), {
          reminded: 0,
          doneNotified: 0,
        });
        // One row for one record: today takes the place of tomorrow.
        assert.deepStrictEqual(yield* bellOf(dev, dayOn), ["Asha · Clinic · Due today"]);

        // Clock jumps BACKWARD to Dec 23 after "on" was already sent: must NOT re-send "before" or "on"!
        assert.deepStrictEqual(yield* sweepOrg(orgId, dayBefore), {
          reminded: 0,
          doneNotified: 0,
        });
        assert.lengthOf(yield* bellOf(dev, dayBefore), 1);

        // Late (Dec 25): reminds Dev ONCE ("past due").
        const dayLate = Date.UTC(2026, 11, 25, 9, 0);
        assert.deepStrictEqual(yield* sweepOrg(orgId, dayLate), {
          reminded: 1,
          doneNotified: 0,
        });
        // Subsequent days, restarts, or backward clock jumps NEVER remind again!
        assert.deepStrictEqual(yield* sweepOrg(orgId, dayLate + 3 * DAY_MS), {
          reminded: 0,
          doneNotified: 0,
        });
        assert.deepStrictEqual(yield* sweepOrg(orgId, dayBefore), {
          reminded: 0,
          doneNotified: 0,
        });
        assert.deepStrictEqual(yield* bellOf(dev, dayLate), ["Asha · Clinic · Was due 24 Dec"]);

        // Verify quiet hours policy integration: during Dev's quiet hours, personHoldNow reports "quiet".
        yield* sql`UPDATE avalon_people SET quiet_hours_json = ${JSON.stringify({ from: "22:00", to: "07:00" })}
          WHERE org_id = ${orgId} AND person_id = ${dev}`;
        assert.strictEqual(
          yield* personHoldNow(orgId, dev, Date.UTC(2026, 11, 25, 23, 0)),
          "quiet",
        );

        // Dev finishes the booking -> Rhea (who asked/added it) is told ONCE!
        yield* actAs(dev, [{ do: "move", id: bookingId, by: "finish" }]);
        assert.deepStrictEqual(yield* sweepOrg(orgId, dayLate + 60_000), {
          reminded: 0,
          doneNotified: 1,
        });
        // Never twice across restarts or clock changes!
        assert.deepStrictEqual(yield* sweepOrg(orgId, dayLate + 120_000), {
          reminded: 0,
          doneNotified: 0,
        });
        assert.deepStrictEqual(yield* sweepOrg(orgId, dayBefore), {
          reminded: 0,
          doneNotified: 0,
        });
        assert.deepStrictEqual(yield* bellOf(rhea, dayLate), ["Asha · Clinic · Dev finished it"]);
        // And what asked Dev for it has left his bell by itself.
        assert.deepStrictEqual(yield* bellOf(dev), []);
        for (const person of [rhea, dev, zoya]) assert.deepStrictEqual(yield* linesFor(person), []);

        // Rescheduling due date on a new booking triggers reminders for the new due_key once each.
        const rescheduled = yield* actAs(rhea, [
          {
            do: "add",
            kind: "bookings",
            as: "b3",
            with: { patient: "Cira", doctor: dev, slot: "2026-12-26" },
          },
        ]);
        const b3Id = rescheduled.wrote.find((w) => w.as === "b3")!.id;
        assert.deepStrictEqual(yield* sweepOrg(orgId, Date.UTC(2026, 11, 25, 10, 0)), {
          reminded: 1,
          doneNotified: 0,
        });
        // Move slot out to Dec 29: Dec 28 sends "before" once for the new due date.
        yield* actAs(rhea, [{ do: "edit", id: b3Id, with: { slot: "2026-12-29" } }]);
        assert.deepStrictEqual(yield* sweepOrg(orgId, Date.UTC(2026, 11, 28, 10, 0)), {
          reminded: 1,
          doneNotified: 0,
        });
        assert.deepStrictEqual(yield* sweepOrg(orgId, Date.UTC(2026, 11, 28, 11, 0)), {
          reminded: 0,
          doneNotified: 0,
        });
      }).pipe(Effect.provide(makeLayer())),
  );

  it.effect(
    "asks once whether a renewal nothing came for happened, and again only on the day they choose",
    () =>
      Effect.gen(function* () {
        yield* seedOrg();
        const store = yield* SpaceRecords.SpaceRecords;
        const all = { space: "spending", person: null, roles: ["team"], by: rhea };
        assert.isTrue(yield* store.setRoles(orgId, all));
        const mine = { funded_by: dev, payback: "owed" };
        const added = yield* actAs(dev, [
          {
            do: "add",
            kind: "subscriptions",
            with: { what: "Figma", amount: 15, cycle: "monthly", renews: "2026-12-23", ...mine },
          },
          {
            do: "add",
            kind: "expenses",
            with: { what: "Figma, November", amount: 15, bought: "2026-11-23", ...mine },
          },
        ]);
        const [figma, november] = added.wrote.map(({ id }) => id) as [string, string];
        const reminded = (day: number, hour = 10) =>
          Effect.map(sweepOrg(orgId, Date.UTC(2026, 11, day, hour, 0)), (out) => out.reminded);
        yield* TestClock.setTime(Date.UTC(2026, 11, 25, 10, 0));
        yield* reminded(25);
        assert.deepStrictEqual(yield* bellOf(dev), []);

        // Not at night. Then once, in its own words, to whoever pays for it and nobody else.
        assert.strictEqual(yield* reminded(26, 3), 0);
        assert.strictEqual(yield* reminded(26), 1);
        const asked = ["Figma · Spending · Did it renew? Nothing came for it."];
        assert.deepStrictEqual(yield* bellOf(dev, Date.UTC(2026, 11, 26, 11, 0)), asked);
        assert.deepStrictEqual(yield* bellOf(rhea), []);
        for (const day of [27, 28, 30, 40]) assert.strictEqual(yield* reminded(day), 0);

        // "Look again" takes it away until that day, and asks once more then.
        yield* TestClock.setTime(Date.UTC(2026, 11, 28, 10, 0));
        yield* actAs(dev, [
          { do: "move", id: figma, by: "later", with: { look_again: "2026-12-31" } },
        ]);
        assert.deepStrictEqual(yield* bellOf(dev), []);
        assert.strictEqual(yield* reminded(30), 0);
        assert.strictEqual(yield* reminded(31), 1);
        assert.strictEqual(yield* reminded(31, 12), 0);
        assert.deepStrictEqual(yield* bellOf(dev, Date.UTC(2026, 11, 31, 11, 0)), asked);
        yield* actAs(dev, [{ do: "move", id: figma, by: "renewed" }]);
        assert.deepStrictEqual(yield* bellOf(dev), []);
        assert.strictEqual(yield* reminded(32), 0);

        // The one thing a teammate may change of a payment already there is what it goes under.
        const who = yield* store.who(orgId, { id: dev, owner: false });
        const put = (fields: Record<string, string | number>) =>
          store.act(orgId, who, {
            requestId: `put-${JSON.stringify(fields)}`,
            via: "test",
            commands: [{ do: "edit", id: november, with: fields }],
          });
        for (const fields of [
          { amount: 1500 },
          { bought: "2026-12-23" },
          { payback: "not reimbursable" },
          { subscription: figma, what: "Figma" },
        ])
          assert.deepInclude(yield* put(fields), { rule: "role" });
        assert.property(yield* put({ subscription: figma }), "ok");
        // Someone else's payment stays closed to them.
        const theirs = yield* store.who(orgId, { id: zoya, owner: false });
        assert.notProperty(
          yield* store.act(orgId, theirs, {
            requestId: "not-mine",
            via: "test",
            commands: [{ do: "edit", id: november, with: { subscription: null } }],
          }),
          "ok",
        );

        // A payment moves its renewal on with nobody doing anything.
        yield* TestClock.setTime(Date.UTC(2027, 0, 25, 10, 0));
        yield* actAs(dev, [
          {
            do: "add",
            kind: "expenses",
            with: { what: "Figma", amount: 15, bought: "2027-01-23", subscription: figma, ...mine },
          },
        ]);
        yield* sweepOrg(orgId);
        const [row] = yield* everyRow(orgId, systemWho(), { kind: "subscriptions" });
        assert.strictEqual(row!.cells.renews, "2027-02-23");
      }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("calls a time of day late for everyone at once, in words right where they are", () =>
    Effect.gen(function* () {
      yield* seedOrg();
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_trigger_settings SET time_zone = 'America/New_York'`;
      for (const [person, zone] of [
        [rhea, "Asia/Kolkata"],
        [dev, "Pacific/Auckland"],
        [zoya, "America/Los_Angeles"],
      ] as const)
        yield* sql`UPDATE avalon_people SET time_zone = ${zone} WHERE person_id = ${person}`;
      const task = (what: string, owner: string, due: string): AvalonEngineCommand => ({
        do: "add",
        kind: "tasks",
        with: { what, owner, due },
      });
      // 22:00 on the 24th in UTC: already the 25th in Kolkata and Auckland.
      yield* actAs(rhea, [
        task("Payroll", rhea, "2026-12-24T17:00"),
        task("Report", dev, "2026-12-24T17:00"),
        task("Notes", dev, "2026-12-24"),
        task("Call", zoya, "2026-12-24T17:00"),
      ]);
      const told = Effect.fn("test.told")(function* (person: AvalonPersonId, at: string) {
        yield* sweepOrg(orgId, Date.parse(at));
        return yield* bellOf(person, Date.parse(at));
      });

      // 17:30 on the 24th in Auckland, 23:30 on the 23rd in New York.
      assert.sameMembers(yield* told(dev, "2026-12-24T04:30Z"), [
        "Report · Tasks · Due tomorrow at 5:00 pm Eastern Time",
        "Notes · Tasks · Due today",
      ]);
      // Today in New York and tomorrow in Kolkata, so the day itself is said.
      assert.deepStrictEqual(yield* told(rhea, "2026-12-24T14:00Z"), [
        "Payroll · Tasks · Due 24 Dec at 5:00 pm Eastern Time",
      ]);
      // A minute before it is due, then half an hour past it.
      assert.deepStrictEqual(yield* told(zoya, "2026-12-24T21:59Z"), [
        "Call · Tasks · Due today at 5:00 pm Eastern Time",
      ]);
      assert.deepStrictEqual(yield* told(zoya, "2026-12-24T22:30Z"), [
        "Call · Tasks · Was due 24 Dec at 5:00 pm Eastern Time",
      ]);
      // His own page of the morning says so of a time; the day alone is over where he is.
      const morning = (at: string) =>
        buildPersonMorning({
          orgId,
          personId: dev,
          owner: false,
          at: Date.parse(at),
          zone: "Pacific/Auckland",
        }).pipe(Effect.map(({ needsYou }) => needsYou.map(({ line }) => line)));
      assert.deepStrictEqual(yield* morning("2026-12-24T19:00Z"), [
        "Notes (Tasks), 1 day overdue: Finish task.",
        "Report (Tasks), due today at 5:00 pm Eastern Time: Finish task.",
      ]);
      // Home goes by the same minute.
      const home = Effect.fn("test.home")(function* (at: string, personId = zoya) {
        const { rows } = yield* AvalonOpen.compute({
          orgId,
          viewer: { personId, ownerLevel: false },
          at: Date.parse(at),
          acceptSenses: [],
        });
        return rows.flatMap(({ item }) =>
          item._tag === "spaceWait" ? [[item.wait.late, item.wait.dueToday, item.wait.zone]] : [],
        );
      });
      assert.deepStrictEqual(yield* home("2026-12-24T21:59Z"), [[false, true, "America/New_York"]]);
      assert.deepStrictEqual(yield* home("2026-12-24T22:30Z"), [[true, false, "America/New_York"]]);
      // Still the 23rd in New York: what is due on his own today is on his Home already.
      assert.deepStrictEqual(yield* home("2026-12-24T04:30Z", dev), [[false, true, undefined]]);
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect(
    "never sends a done notice to the person who finished it or to an asker who lost sight",
    () =>
      Effect.gen(function* () {
        yield* seedOrg(CLINIC_YAML);

        // 1. Dev adds and finishes his own task -> no done notice to Dev.
        const own = yield* actAs(dev, [
          { do: "add", kind: "tasks", as: "self", with: { what: "Own chore", owner: dev } },
        ]);
        const selfId = own.wrote.find((w) => w.as === "self")!.id;
        yield* sweepOrg(orgId, BASE_MS);
        yield* actAs(dev, [{ do: "move", id: selfId, by: "finish" }]);
        assert.deepStrictEqual(yield* sweepOrg(orgId, BASE_MS + 60_000), {
          reminded: 0,
          doneNotified: 0,
        });
        assert.deepStrictEqual(yield* bellOf(dev), []);

        // 2. Zoya adds a task for Dev, Rhea marks it private (hiding it from Zoya), Dev finishes it -> Zoya gets NO notice!
        const priv = yield* actAs(zoya, [
          { do: "add", kind: "tasks", as: "secret", with: { what: "Salary check", owner: dev } },
        ]);
        const secretId = priv.wrote.find((w) => w.as === "secret")!.id;
        yield* sweepOrg(orgId, BASE_MS + 120_000);
        yield* actAs(rhea, [{ do: "edit", id: secretId, with: { private: "yes" } }]);
        yield* actAs(dev, [{ do: "move", id: secretId, by: "finish" }]);
        assert.deepStrictEqual(yield* sweepOrg(orgId, BASE_MS + 180_000), {
          reminded: 0,
          doneNotified: 0,
        });
        assert.deepStrictEqual(yield* bellOf(zoya), []);

        // 3. Fast add -> finish between sweeps (never seen open by sweep): still notifies asker Rhea once!
        const fast = yield* actAs(rhea, [
          { do: "add", kind: "tasks", as: "quick", with: { what: "Quick fix", owner: dev } },
        ]);
        const quickId = fast.wrote.find((w) => w.as === "quick")!.id;
        yield* actAs(dev, [{ do: "move", id: quickId, by: "finish" }]);
        assert.deepStrictEqual(yield* sweepOrg(orgId, BASE_MS + 240_000), {
          reminded: 0,
          doneNotified: 1,
        });
        assert.deepStrictEqual(yield* sweepOrg(orgId, BASE_MS + 300_000), {
          reminded: 0,
          doneNotified: 0,
        });
        assert.deepStrictEqual(yield* bellOf(rhea), ["Quick fix · Dev finished it"]);

        // 4. Child record completing a parent (payment settling an issued invoice) notifies asker once.
        const store = yield* SpaceRecords.SpaceRecords;
        yield* store.setRoles(orgId, {
          space: "invoices",
          person: dev,
          roles: ["bookkeeper"],
          by: rhea,
        });
        const invMade = yield* actAs(rhea, [
          {
            do: "add",
            kind: "invoices",
            as: "inv",
            with: { what: "Design sprint", typed_total: { minor: 50_000, currency: "INR" } },
          },
          { do: "move", id: "$inv", by: "issue", with: { issued: "2026-12-22" } },
        ]);
        const invId = invMade.wrote.find((w) => w.as === "inv")!.id;
        yield* sweepOrg(orgId, BASE_MS + 360_000);
        yield* actAs(dev, [
          {
            do: "add",
            kind: "payments",
            with: {
              invoice: invId,
              how: "money received",
              amount: { minor: 50_000, currency: "INR" },
              paid_on: "2026-12-22",
            },
          },
        ]);
        assert.deepStrictEqual(yield* sweepOrg(orgId, BASE_MS + 420_000), {
          reminded: 0,
          doneNotified: 1,
        });
        assert.deepStrictEqual(yield* sweepOrg(orgId, BASE_MS + 480_000), {
          reminded: 0,
          doneNotified: 0,
        });
        const [paid, ...before] = yield* bellOf(rhea);
        assert.match(paid!, /^INV\/.* · Invoices · Dev finished it$/);
        assert.deepStrictEqual(before, ["Quick fix · Dev finished it"]);
      }).pipe(Effect.provide(makeLayer())),
  );

  it.effect(
    "is the one reminder: in the person's day, by the dates they may see, and never twice",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* seedOrg(TRIPS_YAML);
        yield* sql`UPDATE avalon_people SET morning_json = '{"at":"09:00","days":[1,2,3,4,5],"on":true}',
          quiet_hours_json = '{"from":"22:00","to":"09:10"}'
          WHERE org_id = ${orgId} AND person_id = ${zoya}`;
        yield* sql`UPDATE avalon_people SET morning_json = '{"at":"09:00","days":[1],"on":false}'
          WHERE org_id = ${orgId} AND person_id = ${dev}`;
        const night = Date.UTC(2026, 11, 22, 2, 0);
        yield* actAs(rhea, [
          { do: "add", kind: "trips", as: "t", with: { name: "Goa", guide: dev } },
          // Dev may not see this stop, so its earlier day must not be what he is reminded by.
          { do: "add", kind: "stops", with: { trip: "$t", day: "2026-12-22", hidden: "yes" } },
          { do: "add", kind: "stops", with: { trip: "$t", day: "2026-12-24" } },
          { do: "add", kind: "tasks", with: { what: "Send deck", owner: dev, due: "2026-12-22" } },
          { do: "add", kind: "tasks", with: { what: "Call Ira", owner: dev, due: "2026-12-23" } },
          { do: "add", kind: "tasks", with: { what: "Book hall", owner: zoya, due: "2026-12-22" } },
          { do: "add", kind: "tasks", with: { what: "Pay rent", owner: zoya, due: "2026-12-23" } },
        ]);

        // No quiet hours are set, and still nobody is written to at two in the morning.
        assert.strictEqual((yield* sweepOrg(orgId, night)).reminded, 0);
        yield* AvalonPulse.tick(orgId, night);
        assert.deepStrictEqual(yield* bellOf(dev, night), []);

        // In the day it is one message for both, and the pulse adds none of its own.
        const morning = Date.UTC(2026, 11, 22, 9, 1);
        yield* TestClock.setTime(morning);
        assert.strictEqual((yield* sweepOrg(orgId, morning)).reminded, 2);
        yield* AvalonPulse.tick(orgId, morning);
        assert.strictEqual((yield* sweepOrg(orgId, morning + 60_000)).reminded, 0);
        assert.sameMembers(
          [...(yield* bellOf(dev))],
          ["Send deck · Due today", "Call Ira · Due tomorrow"],
        );
        // Zoya's page waits for her quiet hours to end, then says both, and no reminder does.
        assert.deepStrictEqual(yield* linesFor(zoya), []);
        const after = Date.UTC(2026, 11, 22, 9, 11);
        yield* TestClock.setTime(after);
        yield* sweepOrg(orgId, after);
        yield* AvalonPulse.tick(orgId, after);
        yield* sweepOrg(orgId, after + 60_000);
        const zoyas = yield* linesFor(zoya);
        assert.lengthOf(zoyas, 1);
        assert.include(zoyas[0]!, "Needs you:");
        assert.include(zoyas[0]!, "Pay rent");
        assert.deepStrictEqual(yield* bellOf(zoya), []);

        // Dev's own date for the trip is the 24th: he hears of it on the 23rd, as due tomorrow.
        yield* sweepOrg(orgId, morning + DAY_MS);
        const rows = yield* bellOf(dev, morning + DAY_MS);
        assert.include(rows, "Goa · Trips · Due tomorrow");
        assert.include(rows, "Send deck · Was due 22 Dec");
        assert.lengthOf(rows, 3);
        assert.deepStrictEqual(yield* linesFor(dev), []);
      }).pipe(Effect.provide(makeLayer())),
  );

  it.effect(
    "tells the asker each time theirs is finished, by whom, and never of what was done before",
    () =>
      Effect.gen(function* () {
        yield* seedOrg(CLINIC_YAML);
        const told = Effect.fnUntraced(function* (at: number) {
          const sql = yield* SqlClient.SqlClient;
          const [last] = yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) AS seq
            FROM avalon_bell WHERE org_id = ${orgId}`;
          yield* sweepOrg(orgId, at);
          return (yield* readBell(orgId, rhea)).items
            .filter((item) => item.seq > last!.seq)
            .map((item) => `${item.title} · ${item.line}`);
        });
        const old = yield* actAs(rhea, [
          { do: "add", kind: "tasks", as: "old", with: { what: "Old work", owner: dev } },
        ]);
        const oldId = old.wrote.find((one) => one.as === "old")!.id;
        yield* actAs(dev, [{ do: "move", id: oldId, by: "finish" }]);
        // What was finished before anyone looked is not news.
        assert.deepStrictEqual(yield* told(BASE_MS), []);

        // Reopened and finished again is told again, even when both happen at once.
        yield* actAs(rhea, [{ do: "move", id: oldId, by: "reopen" }]);
        yield* sweepOrg(orgId, BASE_MS + 60_000);
        yield* actAs(dev, [{ do: "move", id: oldId, by: "finish" }]);
        assert.deepStrictEqual(yield* told(BASE_MS + 120_000), ["Old work · Dev finished it"]);
        yield* actAs(rhea, [{ do: "move", id: oldId, by: "reopen" }]);
        yield* sweepOrg(orgId, BASE_MS + 180_000);
        yield* actAs(dev, [{ do: "move", id: oldId, by: "finish" }]);
        assert.deepStrictEqual(yield* told(BASE_MS + 240_000), ["Old work · Dev finished it"]);

        // A bill sent and paid between two looks, while Rhea herself is busy elsewhere.
        yield* (yield* SpaceRecords.SpaceRecords).setRoles(orgId, {
          space: "invoices",
          person: dev,
          roles: ["bookkeeper"],
          by: rhea,
        });
        const made = yield* actAs(rhea, [
          {
            do: "add",
            kind: "invoices",
            as: "inv",
            with: { what: "Design sprint", typed_total: { minor: 50_000, currency: "INR" } },
          },
          { do: "move", id: "$inv", by: "issue", with: { issued: "2026-12-22" } },
        ]);
        const invoice = made.wrote.find((one) => one.as === "inv")!.id;
        yield* sweepOrg(orgId, BASE_MS + 300_000);
        yield* actAs(dev, [
          {
            do: "add",
            kind: "payments",
            with: {
              invoice,
              how: "money received",
              amount: { minor: 50_000, currency: "INR" },
              paid_on: "2026-12-22",
            },
          },
        ]);
        yield* actAs(rhea, [
          {
            do: "add",
            kind: "bookings",
            with: { patient: "Asha", doctor: dev, slot: "2026-12-30" },
          },
        ]);
        // At night it waits; in the morning it is told, and Rhea's own work is not taken for it.
        assert.deepStrictEqual(yield* told(Date.UTC(2026, 11, 22, 23, 30)), []);
        const paid = yield* told(Date.UTC(2026, 11, 23, 9, 0));
        assert.lengthOf(paid, 1);
        assert.match(paid[0]!, /^INV\/.* · Invoices · Dev finished it$/);
      }).pipe(Effect.provide(makeLayer())),
  );

  it.effect(
    "pushes live AvalonOpenPeople stream updates when Space waits are added and finished",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          yield* seedOrg(CLINIC_YAML, false);
          // A stream that is refused or breaks ends this queue, so the test fails and never waits.
          const events = yield* Stream.toQueue(OpenPeople.subscribe(as(dev), { orgId }), {
            capacity: "unbounded",
          });
          // The change reaches the stream before its settle wait runs out.
          const settle = Effect.forEach(
            Array.from({ length: 16 }),
            () => AvalonPulse.yieldToLoop,
          ).pipe(Effect.andThen(TestClock.adjust(OpenPeople.AVALON_OPEN_SETTLE)));
          const first = yield* Queue.take(events);
          assert.strictEqual(first._tag, "snapshot");
          if (first._tag !== "snapshot") return;
          assert.strictEqual(first.read.counts.spaceWaits ?? 0, 0);

          const made = yield* actAs(rhea, [
            {
              do: "add",
              kind: "bookings",
              as: "live",
              with: { patient: "Diya", doctor: dev, slot: "2026-12-20" },
            },
          ]);
          const liveId = made.wrote.find((w) => w.as === "live")!.id;
          yield* settle;
          const added = yield* Queue.take(events);
          assert.strictEqual(added._tag, "changed");
          if (added._tag !== "changed") return;
          assert.strictEqual(added.counts.spaceWaits, 1);
          assert.deepStrictEqual(added.counts.spaces, { clinic: 1 });
          assert.include(
            added.updated.map((row) => row.id),
            `space:${liveId}:waits`,
          );

          yield* actAs(dev, [{ do: "move", id: liveId, by: "finish" }]);
          yield* settle;
          const done = yield* Queue.take(events);
          assert.strictEqual(done._tag, "changed");
          if (done._tag !== "changed") return;
          assert.strictEqual(done.counts.spaceWaits ?? 0, 0);
          assert.include(done.removed, `space:${liveId}:waits`);
        }),
      ).pipe(Effect.provide(makeLayer())),
  );

  it.effect("gives each of many late things its own row, once", () =>
    Effect.gen(function* () {
      yield* seedOrg();
      const waits = yield* SpaceWaits.SpaceWaits;
      const names = Array.from({ length: 11 }, (_, i) => `Job ${i + 10}`);
      const made = yield* actAs(
        rhea,
        names.map((what) => ({
          do: "add" as const,
          kind: "tasks",
          with: { what, owner: dev, due: "2026-12-21" },
        })),
      );
      for (const at of [0, 3_600_000, DAY_MS]) yield* waits.sweep(orgId, BASE_MS + at);
      const rows = (left: ReadonlyArray<string>) =>
        left.map((name) => `${name} · Tasks · Was due 21 Dec`);
      assert.sameMembers([...(yield* bellOf(dev))], rows(names));
      yield* actAs(dev, [{ do: "move", id: made.wrote[0]!.id, by: "finish" }]);
      assert.sameMembers([...(yield* bellOf(dev))], rows(names.slice(1)));
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("says what a waiting record is for, but not to someone who can't open that", () =>
    Effect.gen(function* () {
      yield* seedOrg();
      yield* actAs(rhea, [
        { do: "add", kind: "clients", as: "c", with: { name: "Invented Lumen" } },
        { do: "add", kind: "projects", as: "p", with: { name: "Booking app", client: "$c" } },
        {
          do: "add",
          kind: "tasks",
          with: { what: "Build it", owner: dev, project: "$p", due: "2026-12-20" },
        },
        {
          do: "add",
          kind: "tasks",
          with: { what: "Call them", owner: rhea, client: "$c", due: "2026-12-20" },
        },
      ]);
      const forWhat = (person: AvalonPersonId) =>
        Effect.map(waitingOn(person), ({ items }) => items.map((item) => [item.title, item.of]));
      assert.deepStrictEqual(yield* forWhat(rhea), [["Call them", "Invented Lumen"]]);
      assert.deepStrictEqual(yield* forWhat(dev), [["Build it", undefined]]);
      yield* (yield* SpaceRecords.SpaceRecords).setRoles(orgId, {
        space: "projects",
        person: dev,
        roles: ["team"],
        by: rhea,
      });
      assert.deepStrictEqual(yield* forWhat(dev), [["Build it", "Booking app"]]);

      // A bill is known only by its number: its row is headed by who owes it, where there is one.
      const typed_total = { minor: 100_000, currency: "INR" };
      const { wrote } = yield* actAs(rhea, [
        { do: "add", kind: "clients", as: "c", with: { name: "Invented Orbit" } },
        ...["$c", undefined].flatMap((client, at) => [
          {
            do: "add" as const,
            kind: "invoices",
            as: `bill${at}`,
            with: { what: "Site", typed_total, due: "2026-12-20", ...(client && { client }) },
          },
          {
            do: "move" as const,
            id: `$bill${at}`,
            by: "issue",
            with: { issued: "2026-12-01" },
          },
        ]),
      ]);
      const bills = (yield* waitingOn(rhea)).items.filter((item) => item.kind === "invoices");
      assert.sameDeepMembers(
        bills.map(({ recordId, title, of, for: whom }) => [
          recordId === wrote.find((one) => one.kind === "invoices")?.id,
          title.startsWith("INV/"),
          of,
          whom,
        ]),
        [
          [true, true, "Invented Orbit", "Invented Orbit"],
          [false, true, undefined, undefined],
        ],
      );
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect(
    "falls to the owners when whoever holds it has left, or may only look at it or not even that",
    () =>
      Effect.gen(function* () {
        yield* seedOrg();
        yield* actAs(rhea, [
          { do: "add", kind: "tasks", with: { what: "Late", owner: dev, due: "2026-12-20" } },
          { do: "add", kind: "tasks", with: { what: "Soon", owner: dev, due: "2026-12-23" } },
          { do: "add", kind: "tasks", with: { what: "Hers", owner: zoya, due: "2026-12-20" } },
        ]);
        const lists = (person: AvalonPersonId) =>
          waitingOn(person).pipe(Effect.map(({ items }) => items.map((item) => item.title)));
        assert.deepStrictEqual(yield* lists(rhea), []);

        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE avalon_people SET removed_at = '2026-12-22T09:00:00.000Z'
        WHERE org_id = ${orgId} AND person_id = ${dev}`;
        assert.deepStrictEqual(yield* lists(rhea), ["Late"]);
        assert.deepStrictEqual(yield* lists(zoya), ["Hers"]);
        const loads = yield* readWaitLoads(orgId, "2026-12-22T10:00", "2026-12-29");
        assert.strictEqual(loads.get(dev), undefined);
        assert.deepStrictEqual(loads.get(rhea), { open: 2, late: 1, soon: 2 });
        yield* sweepOrg(orgId, BASE_MS);
        assert.sameMembers(
          [...(yield* bellOf(rhea))],
          ["Late · Tasks · Was due 20 Dec", "Soon · Tasks · Due tomorrow"],
        );

        const store = yield* SpaceRecords.SpaceRecords;
        for (const roles of [["opens_tasks"], []]) {
          yield* store.setRoles(orgId, { space: "tasks", person: zoya, roles, by: rhea });
          assert.deepStrictEqual(yield* lists(rhea), ["Late", "Hers"]);
          assert.deepStrictEqual(yield* lists(zoya), []);
        }

        // An agent's own work is no person's until it is retired.
        yield* actAs(rhea, [
          { do: "add", kind: "tasks", with: { what: "Its", owner: chief, due: "2026-12-20" } },
        ]);
        assert.notInclude(yield* lists(rhea), "Its");
        yield* sql`UPDATE avalon_agents SET retired_at = '2026-12-22T09:00:00.000Z'
          WHERE org_id = ${orgId} AND agent_id = ${chief}`;
        assert.include(yield* lists(rhea), "Its");
      }).pipe(Effect.provide(makeLayer())),
  );
});

describe("SpaceWaits: what can be done from Home", () => {
  const JOBS = `
space: clinic
name: Jobs
kinds:
  jobs:
    title: what
    tick: finish
    fields:
      what: { type: text, need: true }
      owner: { type: person, need: true }
      due: { type: date }
      ready: { type: choice, of: ["yes", "no"], start: "'yes'" }
    stages: { open: {}, done: { words: All done } }
    moves:
      finish: { words: Mark done, from: [open], to: done, only_if: { say: "It isn't ready.", is: "ready = 'yes'" } }
      reopen: { from: [done], to: open }
    done: "stage = 'done'"
    waits:
      due: { on: owner, by: due, while: "not blank(due)", say: "Do it" }
      agree: { on: owner, while: "blank(due)", say: "Say when" }
  letters:
    title: what
    fields: { what: { type: text, need: true }, owner: { type: person, need: true }, due: { type: date } }
    stages: { draft: {}, posted: {} }
    moves:
      post: { words: Send letter, from: [draft], to: posted, tap: true }
      unpost: { from: [posted], to: draft }
    done: "stage = 'posted'"
    waits: { on: owner, by: due }
  burns:
    title: what
    tick: burn
    fields: { what: { type: text, need: true }, owner: { type: person, need: true }, due: { type: date } }
    stages: { whole: {}, burnt: {} }
    moves: { burn: { from: [whole], to: burnt } }
    done: "stage = 'burnt'"
    waits: { on: owner, by: due }
  claims:
    title: what
    fields:
      what: { type: text, need: true }
      owner: { type: person, need: true }
      due: { type: date }
      why: { type: text }
    stages: { asked: {}, closed: {} }
    moves:
      close: { from: [asked], to: closed, asks: [why] }
      reopen: { from: [closed], to: asked }
    done: "stage = 'closed'"
    waits: { on: owner, by: due }
  fees:
    title: what
    currency: own
    fields:
      what: { type: text, need: true }
      owner: { type: person, need: true }
      total: { type: money, need: true }
    values: { left: "total - sum(takings.amount)" }
    done: "left = 0"
    waits: { on: owner }
  takings:
    posted: true
    currency: fee
    words: { one: Taking, many: Takings, add: Record fee }
    fields:
      fee: { type: link, to: fees, need: true }
      amount: { type: money, need: true, suggest: "fee.left" }
      day: { type: date, need: true, suggest: "today" }
roles:
  front_desk:
    jobs: { see: all, do: [add, edit] }
    fees: { see: all, do: [add, edit] }
    takings: { see: all, do: [] }
  doctor_role:
    jobs: { see: all, do: [add, edit, finish, reopen] }
    takings: { see: all, do: [add] }
`;
  const DUE = "2026-12-20";
  const nextOf = Effect.fnUntraced(function* (person: AvalonPersonId) {
    const { items } = yield* decodeWaitsResult(yield* encodeWaitsResult(yield* waitingOn(person)));
    return Object.fromEntries(items.map((item) => [item.title, item.next]));
  });

  it.effect("offers the one-tap finish only to whoever may make it, and takes it back", () =>
    Effect.gen(function* () {
      yield* seedOrg(JOBS);
      const added = yield* actAs(rhea, [
        { do: "add", kind: "jobs", with: { what: "Doctor's", owner: dev, due: DUE } },
        { do: "add", kind: "jobs", with: { what: "Not ready", owner: dev, due: DUE, ready: "no" } },
        { do: "add", kind: "jobs", with: { what: "No day", owner: dev } },
        { do: "add", kind: "jobs", with: { what: "Desk's", owner: zoya, due: DUE } },
        ...[dev, zoya].map((owner) => ({
          do: "add" as const,
          kind: "fees",
          with: { what: "Fee", owner, currency: "USD", total: { minor: 500, currency: "USD" } },
        })),
      ]);
      const finish = {
        kind: "jobs",
        label: "Mark done",
        tap: { move: "finish", rev: 1, done: "All done", back: ["reopen"] },
      };
      const theirs = {
        "Doctor's": finish,
        "Not ready": undefined,
        "No day": undefined,
        Fee: { kind: "takings", label: "Record fee" },
      };
      assert.deepStrictEqual(yield* nextOf(dev), theirs);

      // Dev may record a fee and not take one back, so what is saved says so, and an owner's doesn't.
      const usd = { minor: 100, currency: "USD" };
      const takes = (person: AvalonPersonId, day: string) =>
        actAs(person, [
          { do: "add", kind: "takings", with: { fee: added.wrote[4]!.id, amount: usd, day } },
        ]);
      const [his] = (yield* takes(dev, "2026-12-21")).wrote;
      assert.isTrue(his?.final);
      const reversed = yield* (yield* SpaceEngine.SpaceEngine).act(as(dev), {
        orgId,
        requestId: "his-to-stay",
        commands: [{ do: "reverse", id: his!.id }],
      });
      assert.strictEqual(reversed._tag, "refused");
      const [owners] = (yield* takes(rhea, "2026-12-22")).wrote;
      assert.isUndefined(owners?.final);
      // It is saved by the time that is asked, so when it can't be read there is only no Undo.
      const store = yield* SpaceRecords.SpaceRecords;
      const unread = yield* addedTo(
        {
          store: { ...store, record: () => Effect.die("unreadable") },
          org: orgId,
          who: { id: dev, owner: false, roles: ["doctor_role"] },
        },
        [{ id: his!.id, kind: "takings", rev: 1 }],
      );
      assert.deepStrictEqual(unread, [{ id: his!.id, kind: "takings", rev: 1, final: true }]);
      yield* actAs(rhea, [{ do: "reverse", id: owners!.id }]);

      // Zoya may change hers, so it waits on her, but not finish it: never offered, and refused.
      const hers = { "Desk's": undefined, Fee: undefined };
      assert.deepStrictEqual(yield* nextOf(zoya), hers);
      const refused = yield* (yield* SpaceEngine.SpaceEngine).act(as(zoya), {
        orgId,
        requestId: "not-hers",
        commands: [{ do: "move", id: added.wrote[3]!.id, by: "finish" }],
      });
      assert.strictEqual(refused._tag, "refused");
      assert.deepStrictEqual(yield* nextOf(zoya), hers);

      const id = added.wrote[0]!.id;
      yield* actAs(dev, [{ do: "move", id, by: finish.tap.move }]);
      assert.deepStrictEqual(Object.keys(yield* nextOf(dev)), ["Not ready", "Fee", "No day"]);
      yield* actAs(
        dev,
        finish.tap.back.map((by) => ({ do: "move" as const, id, by })),
      );
      assert.deepStrictEqual(yield* nextOf(dev), {
        ...theirs,
        "Doctor's": { ...finish, tap: { ...finish.tap, rev: 3 } },
      });
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("never offers one press for what asks, confirms, sends or can't be taken back", () =>
    Effect.gen(function* () {
      yield* seedOrg(JOBS);
      const mine = { owner: rhea, due: DUE };
      const usd = (minor: number) => ({ minor, currency: "USD" });
      yield* actAs(rhea, [
        { do: "add", kind: "letters", with: { what: "Letter", ...mine } },
        { do: "add", kind: "burns", with: { what: "Burn", ...mine } },
        { do: "add", kind: "claims", with: { what: "Claim", ...mine } },
        { do: "add", kind: "tasks", with: { what: "Task", ...mine } },
        {
          do: "add",
          kind: "subscriptions",
          with: { what: "Renewal", currency: "USD", amount: usd(900), renews: "2026-12-18" },
        },
        {
          do: "add",
          kind: "expenses",
          with: { what: "Power", currency: "USD", amount: usd(9_000), bought: DUE },
        },
        { do: "add", kind: "clients", as: "c", with: { name: "Lumen" } },
        { do: "add", kind: "projects", as: "p", with: { name: "Site", lead: rhea } },
        { do: "add", kind: "milestones", with: { project: "$p", name: "Launch", due: DUE } },
        {
          do: "add",
          kind: "invoices",
          as: "bill",
          with: {
            what: "Site",
            client: "$c",
            typed_total: { minor: 5_000, currency: "INR" },
            due: DUE,
          },
        },
        { do: "move", id: "$bill", by: "issue", with: { issued: "2026-12-01" } },
      ]);
      assert.deepStrictEqual(yield* nextOf(rhea), {
        Letter: undefined,
        Burn: undefined,
        Claim: undefined,
        Renewal: undefined,
        Task: {
          kind: "tasks",
          label: "Mark done",
          tap: { move: "finish", rev: 1, done: "Done", back: ["reopen"] },
        },
        Launch: {
          kind: "milestones",
          label: "Mark done",
          tap: { move: "finish", rev: 1, done: "Done", back: ["reopen"] },
        },
        // Paying asks how much and when, so it opens its form.
        Power: { kind: "money_out", label: "Mark paid" },
        "INV/26-27/001": { kind: "payments", label: "Record payment" },
      });
    }).pipe(Effect.provide(makeLayer())),
  );

  /** One kind as its finish and its way back are written, with `held` as what its records may say. */
  const finishing = (
    kind: string,
    { more = "", finish = "", reopen = "" }: Partial<Record<"more" | "finish" | "reopen", string>>,
  ) => `
  ${kind}:
    title: what
    tick: finish
    fields:
      what: { type: text, need: true }
      owner: { type: person, need: true }
      due: { type: date }
      note: { type: text }
      ended: { type: date }
      again: { type: choice, of: [week, month] }
    stages: { open: {}, done: {} }
    moves:
      finish: { words: Mark done, from: [open], to: done${finish} }
      reopen: { from: [done], to: open${reopen} }
    done: "stage = 'done'"
    waits: { on: owner, by: due }${more}`;

  it.effect("offers one press only where Undo puts everything back and is sure to be allowed", () =>
    Effect.gen(function* () {
      yield* seedOrg(`
space: clinic
name: Back
kinds:${finishing("empties", { finish: ", clears: [note]" })}${finishing("stamps", {
        finish: ', sets: { ended: "today" }',
        reopen: ", clears: [ended]",
      })}${finishing("leaves", { finish: ', sets: { ended: "today" }' })}${finishing("guards", {
        reopen: `, only_if: { say: It stays done., is: "blank(note)" }`,
      })}${finishing("waited", {
        reopen: `, only_if: { say: Too soon., is: "days(stage_since, today) > 2" }`,
      })}${finishing("sights", {})}${finishing("repeats", {
        finish: `, sets: { again: "'month'" }`,
        reopen: ", clears: [again]",
        more: `\n    repeats: { on: due, every: again, when: "stage = 'done'" }`,
      })}
roles:
  front_desk:
    empties: { see: all, do: [] }
  doctor_role:
    sights: { see: "stage = 'open'", do: [edit, finish, reopen] }
    guards: { see: all, do: [edit, finish, reopen] }
`);
      const kinds = ["empties", "stamps", "leaves", "guards", "waited", "repeats"];
      const add = (kind: string, what: string, more: Record<string, string> = {}) => ({
        do: "add" as const,
        kind,
        with: { what, owner: rhea, due: DUE, ...more },
      });
      const { wrote } = yield* actAs(rhea, [
        ...kinds.flatMap((kind) => [
          add(kind, kind),
          add(kind, `${kind}, noted`, { note: "Kept" }),
        ]),
        add("sights", "Dev's own", { owner: dev }),
        add("guards", "Dev's guarded", { owner: dev }),
        add("sights", "Rhea's own"),
        add("tasks", "Once"),
        add("tasks", "Monthly", { repeat_every: "month" }),
        { ...add("tasks", "Dev's task", { owner: dev }), as: "begun" },
        { do: "move", id: "$begun", by: "wait" },
      ]);
      const offered = Object.entries(yield* nextOf(rhea)).flatMap(([title, next]) =>
        next?.tap === undefined ? [] : [title],
      );
      assert.sameMembers(offered, [
        "empties",
        "stamps",
        "stamps, noted",
        "guards",
        "Rhea's own",
        "Once",
      ]);
      // The role that opens it only while it is open would lose it by finishing it.
      const devs = yield* nextOf(dev);
      assert.isUndefined(devs["Dev's own"]);
      assert.isDefined(devs["Dev's guarded"]?.tap);
      assert.deepStrictEqual(devs["Dev's task"]?.tap?.back, ["reopen", "wait"]);

      const store = yield* SpaceRecords.SpaceRecords;
      const read = Effect.fnUntraced(function* (id: string) {
        const row = yield* store.record(orgId, { id: rhea, owner: true, roles: [] }, id);
        return { stage: row?.stage, cells: row?.cells };
      });
      const titled = new Map<string, string>();
      for (const { id } of wrote) {
        const { cells } = yield* read(id);
        titled.set(String(cells?.what), id);
      }
      const there = (title: string) => {
        const id = titled.get(title)!;
        return [{ do: "move" as const, id, by: "finish" }];
      };
      const back = (title: string) => there(title).map((one) => ({ ...one, by: "reopen" }));
      for (const title of offered) {
        const before = yield* read(titled.get(title)!);
        yield* actAs(rhea, there(title));
        yield* actAs(rhea, back(title));
        assert.deepStrictEqual(yield* read(titled.get(title)!), before, title);
      }
      // What isn't offered is what going back would have lost, or been refused.
      yield* actAs(rhea, there("empties, noted"));
      yield* actAs(rhea, back("empties, noted"));
      assert.isNull((yield* read(titled.get("empties, noted")!)).cells?.note);
      const engine = yield* SpaceEngine.SpaceEngine;
      for (const [person, title] of [
        [rhea, "guards, noted"],
        [rhea, "waited"],
        [dev, "Dev's own"],
      ] as const) {
        yield* actAs(person, there(title));
        const said = yield* engine.act(as(person), {
          orgId,
          requestId: `back-${title}`,
          commands: back(title),
        });
        assert.strictEqual(said._tag, "refused", title);
      }
      // One repeats already, the other only once it is finished: the next one stays either way.
      for (const title of ["Monthly", "repeats"]) {
        assert.lengthOf((yield* actAs(rhea, there(title))).wrote, 2, title);
        assert.lengthOf((yield* actAs(rhea, back(title))).wrote, 1, title);
      }
      // Noted by someone else after it was offered: finishing it would lose the note for good.
      const { empties } = yield* nextOf(rhea);
      const id = titled.get("empties")!;
      yield* actAs(rhea, [{ do: "edit", id, with: { note: "Just now" } }]);
      const { move, rev } = empties!.tap!;
      const late = yield* engine.act(as(rhea), {
        orgId,
        requestId: "late-press",
        commands: [{ do: "move", id, by: move, rev }],
      });
      assert.strictEqual(late._tag, "refused");
      assert.strictEqual((yield* read(id)).cells?.note, "Just now");
    }).pipe(Effect.provide(makeLayer())),
  );
});

describe("SpaceWaits: a wait on a role", () => {
  /** Leave beside nothing else: Dev and Nita approve, Zoya asks, Rhea owns the company. */
  const seedLeave = Effect.fn("test.seedLeave")(function* (
    approvers: ReadonlyArray<AvalonPersonId> = [dev, nita],
  ) {
    yield* seedOrg(CLINIC_YAML, false);
    const store = yield* SpaceRecords.SpaceRecords;
    const published = yield* store.publish(orgId, {
      sources: [{ space: "leave", version: 1, body: LEAVE }],
      over: (yield* store.company(orgId)).definition,
      checkId: "check-2",
      by: rhea,
    });
    assert.isTrue(published.ok, JSON.stringify(published));
    yield* holds(zoya, ["team"]);
    for (const person of approvers) yield* holds(person, ["team", "approver"]);
  });
  const holds = Effect.fn("test.holds")(function* (
    person: AvalonPersonId,
    roles: ReadonlyArray<string>,
  ) {
    yield* (yield* SpaceRecords.SpaceRecords).setRoles(orgId, {
      space: "leave",
      person,
      roles: [...roles],
      by: rhea,
    });
  });
  const ask = Effect.fn("test.ask")(function* (
    person: AvalonPersonId,
    called: string,
    first_day = "2026-12-24",
  ) {
    const out = yield* actAs(person, [
      { do: "add", kind: "requests", with: { called, first_day } },
    ]);
    return out.wrote[0]!.id;
  });
  /** What waits on each of them, by name, as Waiting on you lists it. */
  const lists = Effect.fn("test.lists")(function* () {
    const out: Record<string, ReadonlyArray<string>> = {};
    for (const person of [rhea, dev, nita, zoya])
      out[person] = (yield* waitingOn(person)).items.map((item) => item.title);
    return out;
  });
  const NOBODY = { rhea: [], dev: [], nita: [], zoya: [] };

  it.effect("waits on everyone who holds it but the asker, until one of them answers", () =>
    Effect.gen(function* () {
      yield* seedLeave();
      const goa = yield* ask(zoya, "Goa");
      assert.deepStrictEqual(yield* lists(), { ...NOBODY, dev: ["Goa"], nita: ["Goa"] });
      // An approver's own waits on the others.
      const home = yield* ask(dev, "Home");
      assert.deepStrictEqual(yield* lists(), { ...NOBODY, dev: ["Goa"], nita: ["Goa", "Home"] });

      // Every other reader counts the same people.
      const moment = "2026-12-22T10:00";
      const all = yield* readSpaceWaits({
        orgId,
        who: { id: "", owner: true, roles: [] },
        moment,
      });
      assert.deepStrictEqual(
        all.map((one) => [one.title, one.wait, one.holders]),
        [
          ["Goa", "answer", ["dev", "nita"]],
          ["Home", "answer", ["nita"]],
          ["Goa", "starts", ["dev", "nita"]],
          ["Home", "starts", ["nita"]],
        ],
      );
      const loads = yield* readWaitLoads(orgId, moment, "2026-12-29");
      assert.deepStrictEqual(loads.get(dev), { open: 1, late: 0, soon: 1 });
      assert.deepStrictEqual(loads.get(nita), { open: 2, late: 0, soon: 2 });
      assert.strictEqual(loads.get(rhea), undefined);
      const brief = yield* buildPersonMorning({
        orgId,
        personId: nita,
        owner: false,
        at: BASE_MS,
        zone: "UTC",
      });
      assert.deepStrictEqual(
        brief.needsYou.map((one) => one.line),
        ["Goa (Leave): Approve or refuse.", "Home (Leave): Approve or refuse."],
      );

      yield* actAs(nita, [{ do: "move", id: goa, by: "approve" }]);
      assert.deepStrictEqual(yield* lists(), { ...NOBODY, nita: ["Home"] });
      // Called after two things, it is listed by both.
      const store = yield* SpaceRecords.SpaceRecords;
      const body = LEAVE.replace("title: called", "title: [called, first_day]");
      const named = yield* store.publish(orgId, {
        sources: [{ space: "leave", version: 2, body }],
        over: (yield* store.company(orgId)).definition,
        checkId: "check-3",
        by: rhea,
      });
      assert.isTrue(named.ok, JSON.stringify(named));
      assert.deepStrictEqual(yield* lists(), { ...NOBODY, nita: ["Home · 24 Dec 2026"] });
      // Called after a day alone, it is named as a link to it would be.
      const byDay = yield* store.publish(orgId, {
        sources: [
          { space: "leave", version: 3, body: LEAVE.replace("title: called", "title: first_day") },
        ],
        over: (yield* store.company(orgId)).definition,
        checkId: "check-4",
        by: rhea,
      });
      assert.isTrue(byDay.ok, JSON.stringify(byDay));
      assert.deepStrictEqual(yield* lists(), { ...NOBODY, nita: ["Request, 24 Dec 2026"] });
      yield* actAs(nita, [{ do: "move", id: home, by: "refuse", with: { answer: "Busy" } }]);
      assert.deepStrictEqual(yield* lists(), NOBODY);
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("falls to the owners when nobody who holds it may answer, and follows the role", () =>
    Effect.gen(function* () {
      yield* seedLeave([]);
      yield* ask(zoya, "Goa");
      assert.deepStrictEqual(yield* lists(), { ...NOBODY, rhea: ["Goa"] });
      // The role given while it waits, and taken away again.
      yield* holds(dev, ["team", "approver"]);
      assert.deepStrictEqual(yield* lists(), { ...NOBODY, dev: ["Goa"] });
      // The only approver's own waits on the owner, not on nobody.
      yield* ask(dev, "Home");
      assert.deepStrictEqual(yield* lists(), { ...NOBODY, rhea: ["Home"], dev: ["Goa"] });
      yield* holds(dev, ["team"]);
      assert.deepStrictEqual(yield* lists(), { ...NOBODY, rhea: ["Goa", "Home"] });
      // Someone who left is asked nothing, and what they alone were asked goes on.
      yield* holds(nita, ["approver"]);
      assert.deepStrictEqual(yield* lists(), { ...NOBODY, nita: ["Goa", "Home"] });
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_people SET removed_at = '2026-12-22T09:00:00.000Z'
        WHERE org_id = ${orgId} AND person_id = ${nita}`;
      assert.strictEqual((yield* waitingOn(rhea)).total, 2);

      yield* (yield* SpaceRecords.SpaceRecords).pause(orgId, "leave", true, rhea);
      assert.strictEqual((yield* waitingOn(rhea)).total, 0);
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect(
    "asks nobody of a record their role doesn't open, and says who holds it to nobody",
    () =>
      Effect.gen(function* () {
        const store = yield* SpaceRecords.SpaceRecords;
        yield* seedLeave();
        const { definition } = yield* store.company(orgId);
        const only = LEAVE.replace(
          "requests: { see: all, show: all, do: [approve, refuse] }",
          "requests: { see: \"called != 'Secret'\", show: all, do: [approve, refuse] }",
        );
        assert.isTrue(
          (yield* store.publish(orgId, {
            sources: [{ space: "leave", version: 2, body: only }],
            over: definition,
            checkId: "check-3",
            by: rhea,
          })).ok,
        );
        yield* ask(zoya, "Secret");
        assert.deepStrictEqual(yield* lists(), { ...NOBODY, rhea: ["Secret"] });
        yield* ask(zoya, "Goa");
        const seen = yield* readSpaceWaits({
          orgId,
          who: yield* store.who(orgId, { id: zoya, owner: false }),
          moment: "2026-12-22T10:00",
        });
        assert.deepStrictEqual(
          seen.map((one) => one.holders),
          seen.map(() => []),
        );
        assert.lengthOf(seen, 4);
      }).pipe(Effect.provide(makeLayer())),
  );

  it.effect(
    "an agent asking for someone asks the same people, and only the asker is left out",
    () =>
      Effect.gen(function* () {
        yield* seedLeave();
        const store = yield* SpaceRecords.SpaceRecords;
        const out = yield* store.act(orgId, yield* store.who(orgId, { id: dev, owner: false }), {
          requestId: "agent-asks",
          via: "turn:wake-1",
          commands: [{ do: "add", kind: "requests", with: { called: "Goa", first_day: TODAY } }],
        });
        assert.isTrue("ok" in out, JSON.stringify(out));
        assert.deepStrictEqual(yield* lists(), { ...NOBODY, nita: ["Goa"] });
      }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("reminds each of them once, and the reminder leaves their bells once one answers", () =>
    Effect.gen(function* () {
      yield* seedLeave();
      const goa = yield* ask(zoya, "Goa", "2026-12-23");
      assert.strictEqual((yield* sweepOrg(orgId, BASE_MS)).reminded, 2);
      assert.strictEqual((yield* sweepOrg(orgId, BASE_MS + 60_000)).reminded, 0);
      for (const person of [dev, nita])
        assert.deepStrictEqual(yield* bellOf(person), ["Goa · Leave · Due tomorrow"]);
      assert.deepStrictEqual(yield* bellOf(rhea), []);
      // A check-in reads it once, and knows it is any of the two who can act.
      const facts = yield* spaceWaitSenses({ orgId, at: BASE_MS + DAY_MS, zone: "UTC" });
      assert.deepStrictEqual(
        facts.map((fact) => fact.actor),
        [{ _tag: "people", personIds: [dev, nita] }],
      );

      // Approved but not over, so not done: the wait has ended all the same.
      yield* actAs(nita, [{ do: "move", id: goa, by: "approve" }]);
      for (const person of [dev, nita]) assert.deepStrictEqual(yield* bellOf(person), []);
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect("asks whoever holds it through another role, and everyone when everyone has it", () =>
    Effect.gen(function* () {
      yield* seedLeave([]);
      const store = yield* SpaceRecords.SpaceRecords;
      const body = LEAVE.replace("automations:", "  manager: { also: [approver] }\nautomations:");
      const published = yield* store.publish(orgId, {
        sources: [{ space: "leave", version: 2, body }],
        over: (yield* store.company(orgId)).definition,
        checkId: "check-3",
        by: rhea,
      });
      assert.isTrue(published.ok, JSON.stringify(published));
      yield* ask(zoya, "Goa");
      assert.deepStrictEqual(yield* lists(), { ...NOBODY, rhea: ["Goa"] });
      yield* holds(dev, ["manager"]);
      assert.deepStrictEqual(yield* lists(), { ...NOBODY, dev: ["Goa"] });
      const all = { space: "leave", person: null, roles: ["approver"], by: rhea };
      assert.isTrue(yield* store.setRoles(orgId, all));
      // Zoya has it too now, and is still not asked about her own.
      assert.deepStrictEqual(yield* lists(), { ...NOBODY, dev: ["Goa"], nita: ["Goa"] });
    }).pipe(Effect.provide(makeLayer())),
  );

  it.effect(
    "the asker hears the answer once, in one line, and no approver hears of their own",
    () =>
      Effect.gen(function* () {
        const triggers = yield* SpaceTriggers.SpaceTriggers;
        yield* seedLeave([nita]);
        yield* triggers.tickOrg(orgId);
        const told = Effect.fnUntraced(function* (person: AvalonPersonId) {
          yield* triggers.tickOrg(orgId);
          yield* sweepOrg(orgId, BASE_MS);
          yield* triggers.tickOrg(orgId);
          return yield* bellOf(person);
        });
        const goa = yield* ask(zoya, "Goa", "2027-03-01");
        const home = yield* ask(zoya, "Home", "2027-03-01");
        yield* ask(nita, "Own", "2027-03-01");
        assert.deepStrictEqual(yield* told(nita), [
          "Home · Leave · New request",
          "Goa · Leave · New request",
        ]);
        assert.deepStrictEqual(yield* told(zoya), []);
        const refuse = (id: string) =>
          actAs(nita, [{ do: "move", id, by: "refuse", with: { answer: "Too busy" } }]);
        yield* actAs(nita, [{ do: "move", id: goa, by: "approve" }]);
        yield* refuse(home);
        const heard = ["Home · Leave · Refused", "Goa · Leave · Approved"];
        assert.deepStrictEqual(yield* told(zoya), heard);

        // Switched off, the app still says that what they asked for is over.
        const { triggers: all } = yield* triggers.list(as(rhea), { orgId, space: "leave" });
        const { triggerId } = all.find((one) => one.part === "refused")!;
        yield* triggers.pause(as(rhea), { orgId, triggerId, paused: true });
        const sea = yield* ask(zoya, "Sea", "2027-03-01");
        yield* told(zoya);
        yield* refuse(sea);
        assert.deepStrictEqual(yield* told(zoya), ["Sea · Leave · Nita finished it", ...heard]);
      }).pipe(Effect.provide(SpaceTriggers.layer.pipe(Layer.provideMerge(makeLayer())))),
  );

  it.effect("reads a thousand of them in as many queries as one", () =>
    Effect.gen(function* () {
      yield* seedLeave();
      const store = yield* SpaceRecords.SpaceRecords;
      const who = yield* store.who(orgId, { id: zoya, owner: false });
      const add = Effect.fnUntraced(function* (count: number) {
        const out = yield* store.act(orgId, who, {
          requestId: `many-${count}`,
          via: "test",
          commands: Array.from({ length: count }, (_, i) => ({
            do: "add" as const,
            kind: "requests",
            with: { called: `Trip ${count}-${i}`, first_day: TODAY },
          })),
        });
        assert.isTrue("ok" in out, JSON.stringify(out));
      });
      let queries = 0;
      const tracer = Tracer.make({
        span(options) {
          const span = new Tracer.NativeSpan(options);
          const end = span.end.bind(span);
          span.end = (endTime, exit) => {
            end(endTime, exit);
            if (typeof span.attributes.get("db.query.text") === "string") queries += 1;
          };
          return span;
        },
      });
      const read = Effect.fnUntraced(function* () {
        queries = 0;
        const { total } = yield* waitingOn(dev).pipe(Effect.withTracer(tracer));
        return { total, queries };
      });
      yield* add(1);
      yield* read();
      const one = yield* read();
      assert.strictEqual(one.total, 1);
      assert.isAbove(one.queries, 0);
      yield* add(499);
      yield* add(500);
      assert.deepStrictEqual(yield* read(), { total: 1000, queries: one.queries });
      assert.strictEqual((yield* waitingOn(rhea)).total, 0);
    }).pipe(Effect.provide(makeLayer())),
  );
});
