import { assert, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId, AvalonShellRpcs } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as RefreshHub from "../chat/AvalonRefreshHub.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { AVALON_OWNER_LEVEL, type AvalonViewer, viewerOfPeople } from "../work/teamView.ts";
import * as AvalonShell from "./AvalonShell.ts";
import { shellFor } from "./listSections.ts";

const layer = AvalonShell.layer.pipe(
  Layer.provideMerge(RefreshHub.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
);
const orgId = AvalonOrgId.make("ambermill");
const decodeSet = Schema.decodeEffect(AvalonShellRpcs[0].payloadSchema);
const rhea = AvalonPersonId.make("rhea");
const meera = AvalonPersonId.make("meera");
const zoya = AvalonPersonId.make("zoya");

it.effect("defaults on; only owner level can set Deals on or off at the current revision", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const shell = yield* AvalonShell.AvalonShell;
    const refresh = yield* RefreshHub.AvalonRefreshHub;
    yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Ambermill', '2026-11-22')`;
    yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, access, created_at)
      VALUES (${orgId}, ${rhea}, 'rhea', 'Rhea', 'owner', '2026-11-22'),
      (${orgId}, ${meera}, 'meera', 'Meera', 'member', '2026-11-22'),
      (${orgId}, ${zoya}, 'zoya', 'Zoya', 'co_owner', '2026-11-22')`;
    const off = [{ id: "deals", on: false }];
    const refusal = (person: AvalonPersonId, rev: number, sections: typeof off) =>
      shell.set(orgId, person, rev, sections).pipe(Effect.flip);
    assert.deepStrictEqual(yield* shell.get(orgId), {
      rev: 0,
      sections: ["clients", "deals", "money", "invoices", "docs"].map((id) => ({ id, on: true })),
    });
    assert.equal((yield* refusal(meera, 0, off)).reason, "not_allowed");
    const strangers = AvalonOrgId.make("strangers");
    assert.equal((yield* Effect.flip(shell.set(strangers, rhea, 0, off))).reason, "not_allowed");
    assert.equal((yield* refusal(rhea, 0, [{ id: "docs", on: false }])).reason, "invalid_state");
    const first = yield* shell.set(orgId, rhea, 0, [...off, { id: "unknown", on: false }]);
    assert.equal(first.rev, 1);
    assert.isFalse(yield* shell.sectionOn(orgId, "deals"));
    assert.isFalse(first.sections.some(({ id }) => id === "unknown"));
    const stale = yield* refusal(rhea, 0, [{ id: "deals", on: true }]);
    assert.equal(stale.reason, "conflict");
    assert.equal(
      stale.message,
      "Someone else changed the sections just now, so nothing was saved. Check them and save again.",
    );
    assert.deepStrictEqual(yield* shell.get(orgId), first);
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* shell.set(orgId, rhea, 1, [{ id: "deals", on: true }]);
          assert.isTrue(yield* shell.sectionOn(orgId, "deals"));
          return yield* Effect.fail("rollback");
        }),
      )
      .pipe(Effect.flip);
    assert.deepStrictEqual(yield* shell.get(orgId), first);
    assert.equal((yield* shell.set(orgId, zoya, 1, [{ id: "deals", on: true }])).rev, 2);
    assert.isTrue(yield* shell.sectionOn(orgId, "deals"));
    const saves = yield* Effect.all(
      [
        Effect.result(shell.set(orgId, rhea, 2, off)),
        Effect.result(shell.set(orgId, zoya, 2, [{ id: "deals", on: true }])),
      ],
      { concurrency: 2 },
    );
    const winner = saves.find((result) => result._tag === "Success");
    const loser = saves.find((result) => result._tag === "Failure");
    assert.equal(winner?.success.rev, 3);
    assert.equal(loser?.failure.reason, "conflict");
    assert.equal(
      loser?.failure.message,
      "Someone else changed the sections just now, so nothing was saved. Check them and save again.",
    );
    assert.deepStrictEqual(yield* shell.get(orgId), winner?.success);
    yield* sql`UPDATE avalon_people SET removed_at = 1 WHERE org_id = ${orgId} AND person_id = ${zoya}`;
    assert.equal((yield* refusal(zoya, 3, off)).reason, "not_allowed");
    assert.equal(Option.getOrUndefined(yield* Stream.runHead(refresh.changes(orgId)))?.shell, 3);
    const moneyOff = yield* shell.set(orgId, rhea, 3, [
      { id: "money", on: false },
      { id: "clients", on: true, name: "Donors" },
    ]);
    assert.deepStrictEqual(
      moneyOff.sections.find(({ id }) => id === "invoices"),
      {
        id: "invoices",
        on: true,
      },
    );
    assert.isFalse(AvalonShell.sectionOn(moneyOff, "invoices"));
    assert.isTrue(AvalonShell.sectionOn(moneyOff, "deals"));
    const clientsOff = yield* shell.set(orgId, rhea, 4, [
      { id: "clients", on: false, name: "Donors", noun: "donor" },
      { id: "money", on: true },
      { id: "invoices", on: true },
    ]);
    assert.isFalse(AvalonShell.sectionOn(clientsOff, "deals"));
    assert.isTrue(AvalonShell.sectionOn(clientsOff, "invoices"));
    const bothOff = yield* shell.set(orgId, rhea, 5, [
      { id: "clients", on: false },
      { id: "invoices", on: false },
    ]);
    assert.isFalse(AvalonShell.sectionOn(bothOff, "invoices"));
    const invoicesOn = yield* shell.set(orgId, rhea, 6, [
      { id: "clients", on: false },
      { id: "invoices", on: true },
    ]);
    assert.isFalse(AvalonShell.sectionOn(invoicesOn, "clients"));
    assert.isTrue(AvalonShell.sectionOn(invoicesOn, "invoices"));
    const resetInput = yield* decodeSet({
      orgId,
      rev: 7,
      shell: { sections: [{ id: "clients", on: true, name: "  ", noun: "" }] },
    });
    const reset = yield* shell.set(orgId, rhea, 7, resetInput.shell.sections);
    assert.deepStrictEqual(reset.sections[0], { id: "clients", on: true });
    yield* sql`DROP TABLE avalon_company_shell`;
    assert.equal((yield* refusal(rhea, 8, off)).reason, "unavailable");
    assert.equal(Option.getOrUndefined(yield* Stream.runHead(refresh.changes(orgId)))?.shell, 8);
  }).pipe(Effect.provide(layer)),
);

it.effect("returns one-line service errors for bad section names from the set wire", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const shell = yield* AvalonShell.AvalonShell;
    yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Ambermill', '2026-11-22')`;
    yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, access, created_at)
      VALUES (${orgId}, ${rhea}, 'rhea', 'Rhea', 'owner', '2026-11-22')`;
    for (const [labels, message] of [
      [{ name: "Patients\nStaff" }, "A name is one line of plain text."],
      [{ noun: "patient\t" }, "A name is one line of plain text."],
      [{ name: "Patients\u0000" }, "A name is one line of plain text."],
      [{ noun: "p".repeat(41) }, "A name can be at most 40 characters."],
    ] as const) {
      const decoded = yield* decodeSet({
        orgId,
        rev: 0,
        shell: { sections: [{ id: "clients", on: true, ...labels }] },
      });
      const result = yield* shell.set(orgId, rhea, 0, decoded.shell.sections).pipe(Effect.result);
      assert.deepInclude(result, { _tag: "Failure" });
      if (result._tag === "Failure") assert.equal(result.failure.message, message);
    }
    assert.equal((yield* shell.get(orgId)).rev, 0);
  }).pipe(Effect.provide(layer)),
);

it.effect("limits newly docked lists and lets an overfull dock be edited", () =>
  Effect.gen(function* () {
    yield* seedDock;
    const shell = yield* AvalonShell.AvalonShell;
    const [stock, bookings, visits] = dockLists;
    const clientsOff = { id: "clients", on: false };
    const moneyOff = { id: "money", on: false };
    let current = yield* shell.get(orgId);
    for (const [label, sections, saved] of [
      ["both built-ins on, add one", [stock], false],
      ["Clients off, add one", [clientsOff, stock], true],
      ["Clients off, add a second", [clientsOff, stock, bookings], false],
      ["both built-ins off, add a second", [clientsOff, moneyOff, stock, bookings], true],
      [
        "both built-ins off, store a third switched off",
        [clientsOff, moneyOff, stock, bookings, { ...visits, on: false }],
        true,
      ],
      [
        "both built-ins off, switch on the third",
        [clientsOff, moneyOff, stock, bookings, visits],
        false,
      ],
      ["turn Clients back on", [moneyOff, stock, bookings], true],
      [
        "rename Clients with the dock already overfull",
        [{ id: "clients", on: true, name: "Donors" }, moneyOff, stock, bookings],
        true,
      ],
      ["turn Money back on", [{ id: "clients", on: true, name: "Donors" }, stock, bookings], true],
      [
        "turn a docked list off",
        [{ id: "clients", on: true, name: "Donors" }, stock, { ...bookings, on: false }],
        true,
      ],
    ] as const) {
      const result = yield* Effect.result(shell.set(orgId, rhea, current.rev, sections));
      assert.strictEqual(result._tag, saved ? "Success" : "Failure", label);
      if (result._tag === "Success") {
        assert.equal(result.success.rev, current.rev + 1, label);
        assert.deepInclude(result.success.sections, stock, label);
        current = result.success;
      } else {
        assert.strictEqual(
          result.failure.message,
          "The dock holds five places. Take one out of the dock first.",
          label,
        );
      }
      assert.deepStrictEqual(yield* shell.get(orgId), current, label);
    }
  }).pipe(Effect.provide(layer)),
);

const dockLists = [
  { id: "list:stock", on: true, dock: true },
  { id: "list:bookings", on: true, dock: true },
  { id: "list:visits", on: true, dock: true },
] as const;

const seedDock = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Tidewater Freight', '2026-11-22')`;
  yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, access, created_at)
    VALUES (${orgId}, ${rhea}, 'rhea', 'Rhea', 'owner', '2026-11-22')`;
  yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in,
    created_at, definition_json)
    VALUES (${orgId}, 'stock', 'Stock', 'STK', 0, 1, '{}'),
      (${orgId}, 'bookings', 'Bookings', 'BK', 0, 1, '{}'),
      (${orgId}, 'visits', 'Visits', 'VIS', 0, 1, '{}')`;
});

const undocked = (id: string) => ({ id, on: true, dock: false });
const dockFull = "The dock holds five places. Take one out of the dock first.";

it.effect.each([
  { ids: [], room: 0, label: "no built-ins" },
  { ids: ["money"], room: 1, label: "money" },
  { ids: ["money", "clients"], room: 2, label: "money and clients" },
  { ids: ["docs"], room: 1, label: "docs" },
] as const)("fits $room docked lists with $label out of the dock", ({ ids, room }) =>
  Effect.gen(function* () {
    yield* seedDock;
    const shell = yield* AvalonShell.AvalonShell;
    const sections = [...ids.map(undocked), ...dockLists.slice(0, room)];
    const saved = yield* Effect.result(shell.set(orgId, rhea, 0, sections));
    assert.strictEqual(saved._tag, "Success", `fits ${room} docked lists`);
    if (saved._tag === "Failure") return;
    assert.isTrue(AvalonShell.builtInsOn(saved.success));
    assert.deepStrictEqual(saved.success.sections.slice(5), dockLists.slice(0, room));
    const over = yield* Effect.flip(
      shell.set(orgId, rhea, saved.success.rev, [...saved.success.sections, dockLists[room]]),
    );
    assert.strictEqual(over.message, dockFull, `refuses ${room + 1} docked lists`);
    assert.deepStrictEqual(yield* shell.get(orgId), saved.success);
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  { section: { id: "docs", on: false, dock: false }, message: "Docs can't be turned off." },
  { section: undocked("deals"), message: "Only Money, Clients and Docs have a place in the dock." },
  {
    section: { id: "invoices", on: true, dock: true },
    message: "Only Money, Clients and Docs have a place in the dock.",
  },
] as const)("refuses the unsupported $section.id setting", ({ section, message }) =>
  Effect.gen(function* () {
    yield* seedDock;
    const error = yield* Effect.result(AvalonShell.set(orgId, rhea, 0, [section]));
    assert.deepInclude(error, { _tag: "Failure" });
    if (error._tag === "Failure") assert.strictEqual(error.failure.message, message);
  }).pipe(Effect.provide(layer)),
);

it.effect("keeps a held list when editing and refuses to put Money back into a full dock", () =>
  Effect.gen(function* () {
    yield* seedDock;
    const sql = yield* SqlClient.SqlClient;
    const money = undocked("money");
    const [stock] = dockLists;
    yield* sql`INSERT INTO avalon_company_shell (org_id, shell_json, rev, set_by, set_at)
      VALUES (${orgId}, ${JSON.stringify([money, stock])}, 1, ${rhea}, 0)`;
    const off = yield* AvalonShell.set(orgId, rhea, 1, [{ ...money, on: false }, stock]);
    assert.deepInclude(off.sections, { ...money, on: false });
    const on = yield* AvalonShell.set(orgId, rhea, off.rev, [money, stock]);
    assert.deepInclude(on.sections, money);
    const error = yield* Effect.result(
      AvalonShell.set(orgId, rhea, on.rev, [{ ...money, dock: true }, stock]),
    );
    assert.deepInclude(error, { _tag: "Failure" });
    if (error._tag === "Failure") assert.strictEqual(error.failure.message, dockFull);
    assert.deepStrictEqual(yield* AvalonShell.get(orgId), on);
    const restored = yield* AvalonShell.set(orgId, rhea, on.rev, [
      { ...money, dock: true },
      { ...stock, dock: false },
    ]);
    assert.deepInclude(restored.sections, { ...money, dock: true });
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "keeps a company list as a section after the built-ins, shown only where it reaches",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const shell = yield* AvalonShell.AvalonShell;
      yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Ambermill', '2026-11-22')`;
      yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, access, created_at,
        sees_money)
      VALUES (${orgId}, ${rhea}, 'rhea', 'Rhea', 'owner', '2026-11-22', 0),
      (${orgId}, ${meera}, 'meera', 'Meera', 'member', '2026-11-22', 1)`;
      const list = (id: string, prefix: string, more: object, archivedAt: number | null = null) =>
        sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at,
          definition_json, archived_at)
        VALUES (${orgId}, ${id}, ${id[0]!.toUpperCase() + id.slice(1)}, ${prefix}, 0, 1,
          ${JSON.stringify({ sensitive: false, ...more })}, ${archivedAt})`;
      yield* list("bookings", "BK", { team: true, teamSince: 0 });
      yield* list("payroll", "PAY", { sensitive: true });
      yield* list("stock", "STK", {});
      yield* list("visits", "VIS", {}, 5);
      yield* list("expenses", "EXP", { payments: true });
      const refusal = (sections: ReadonlyArray<{ id: string; on: boolean }>) =>
        shell.set(orgId, rhea, 0, sections).pipe(
          Effect.flip,
          Effect.map((error) => error.message),
        );
      assert.equal(
        yield* refusal([{ id: "list:visits", on: true }]),
        "There is no list visits to show as a section.",
      );
      assert.equal(
        yield* refusal([{ id: "list:shelves", on: true }]),
        "There is no list shelves to show as a section.",
      );
      assert.equal(
        yield* refusal([{ id: "list:expenses", on: true }]),
        "Expenses has its place in Avalon Flow already, so it can't be a section of its own.",
      );
      assert.equal(
        yield* refusal([
          { id: "list:stock", on: true },
          { id: "list:stock", on: false },
        ]),
        "A section can only be set once.",
      );
      const saved = yield* shell.set(orgId, rhea, 0, [
        { id: "clients", on: false },
        { id: "list:stock", on: true, dock: true, name: "Inventory" } as never,
        { id: "deals", on: false },
        { id: "list:payroll", on: true },
        { id: "list:bookings", on: false },
      ]);
      assert.deepStrictEqual(saved.sections.slice(5), [
        { id: "list:stock", on: true, dock: true },
        { id: "list:payroll", on: true },
        { id: "list:bookings", on: false },
      ]);
      assert.isTrue(AvalonShell.listSectionOn(saved, "stock"));
      assert.isFalse(AvalonShell.listSectionOn(saved, "bookings"));
      assert.isFalse(AvalonShell.listSectionOn(saved, "visits"));
      assert.isFalse(AvalonShell.builtInsOn(saved));
      const lists = (viewer: AvalonViewer) =>
        shellFor(orgId, viewer).pipe(
          Effect.map(({ sections }) =>
            sections.flatMap(({ id }) => AvalonShell.listOfSection(id) ?? []),
          ),
        );
      assert.deepStrictEqual(yield* lists(AVALON_OWNER_LEVEL), ["stock", "payroll", "bookings"]);
      // A teammate reaches the team list; never a sensitive one, nor one they see nothing of.
      assert.deepStrictEqual(yield* lists(viewerOfPeople([meera])), ["bookings"]);
      // An archived list's section is gone for everyone, and comes back with the list.
      yield* sql`UPDATE avalon_registers SET archived_at = 9 WHERE register_id = 'stock'`;
      assert.deepStrictEqual(yield* lists(AVALON_OWNER_LEVEL), ["payroll", "bookings"]);
      yield* sql`UPDATE avalon_registers SET archived_at = NULL WHERE register_id = 'stock'`;
      assert.deepStrictEqual(yield* lists(AVALON_OWNER_LEVEL), ["stock", "payroll", "bookings"]);
      // A list section gates no Work row: open pages hear it on the shell topic, and Work
      // restarts only for a built-in switch that takes effect.
      let restarts = 0;
      const counted = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.provideService(effect, RefreshHub.AvalonWorkRefresh, () =>
          Effect.sync(() => {
            restarts += 1;
          }),
        );
      const refresh = yield* RefreshHub.AvalonRefreshHub;
      const shellTopic = Effect.map(
        Stream.runHead(refresh.changes(orgId)),
        (head) => Option.getOrUndefined(head)?.shell,
      );
      const docked = yield* counted(
        AvalonShell.set(orgId, rhea, 1, [
          { id: "deals", on: false },
          { id: "clients", on: false },
          { id: "list:stock", on: true, dock: false },
          { id: "list:payroll", on: true },
          { id: "list:bookings", on: true },
        ]),
      );
      assert.deepStrictEqual([restarts, yield* shellTopic], [0, docked.rev]);
      const shown = yield* counted(
        sql.withTransaction(AvalonShell.showList(orgId, "bookings", true, rhea)),
      );
      assert.deepStrictEqual([restarts, yield* shellTopic], [0, shown.rev]);
      yield* counted(
        AvalonShell.set(orgId, rhea, shown.rev, [
          { id: "deals", on: true },
          ...shown.sections.slice(5),
        ]),
      );
      assert.strictEqual(restarts, 1);
      // Taken out again: the setter given the sections without it.
      const out = yield* shell.set(orgId, rhea, 4, [{ id: "list:payroll", on: true }]);
      assert.deepStrictEqual(out.sections.slice(5), [{ id: "list:payroll", on: true }]);
      assert.isTrue(AvalonShell.builtInsOn(out));
      // A put-away list's section isn't shown to the setter: a save without it keeps it, in its
      // place, and another list is still shown as a section meanwhile.
      const both = yield* shell.set(orgId, rhea, out.rev, [
        { id: "list:stock", on: true },
        { id: "list:payroll", on: true },
      ]);
      yield* sql`UPDATE avalon_registers SET archived_at = 9 WHERE register_id = 'stock'`;
      const without = yield* shell.set(orgId, rhea, both.rev, [{ id: "list:payroll", on: false }]);
      assert.deepStrictEqual(without.sections.slice(5), [
        { id: "list:stock", on: true },
        { id: "list:payroll", on: false },
      ]);
      const more = yield* sql.withTransaction(
        AvalonShell.showList(orgId, "bookings", undefined, rhea),
      );
      assert.deepStrictEqual(
        more.sections.slice(5).map(({ id }) => id),
        ["list:stock", "list:payroll", "list:bookings"],
      );
      yield* sql`UPDATE avalon_registers SET archived_at = NULL WHERE register_id = 'stock'`;
      assert.deepStrictEqual(yield* lists(AVALON_OWNER_LEVEL), ["stock", "payroll", "bookings"]);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "display read carries the stored rev when shell_json fails to decode so an owner can heal it, while a real rev conflict is still refused",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const shell = yield* AvalonShell.AvalonShell;
      yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Ambermill', '2026-11-22')`;
      yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, access, created_at)
        VALUES (${orgId}, ${rhea}, 'rhea', 'Rhea', 'owner', '2026-11-22'),
        (${orgId}, ${zoya}, 'zoya', 'Zoya', 'co_owner', '2026-11-22')`;
      yield* sql`INSERT INTO avalon_company_shell (org_id, shell_json, rev, set_by, set_at)
        VALUES (${orgId}, 'broken', 3, ${rhea}, 10)`;

      // Strict reads still fail on corrupt storage; display reads fall back to defaults with rev 3.
      assert.strictEqual((yield* Effect.result(shell.get(orgId)))._tag, "Failure");
      const display = yield* AvalonShell.getForDisplay(orgId);
      assert.deepStrictEqual(display, { ...AvalonShell.defaultShell(), rev: 3 });
      assert.deepStrictEqual(yield* shellFor(orgId, AVALON_OWNER_LEVEL), display);

      // Saving with the carried rev overwrites the corrupt row at rev 4 and restores strict reads.
      const healed = yield* shell.set(orgId, rhea, display.rev, [{ id: "deals", on: false }]);
      assert.strictEqual(healed.rev, 4);
      assert.isFalse(AvalonShell.sectionOn(healed, "deals"));
      assert.deepStrictEqual(yield* shell.get(orgId), healed);

      // Counterexample: a concurrent saver still holding stale rev 3 is refused on rev conflict.
      const stale = yield* Effect.flip(
        shell.set(orgId, zoya, display.rev, [{ id: "deals", on: true }]),
      );
      assert.strictEqual(stale.reason, "conflict");
      assert.deepStrictEqual(yield* shell.get(orgId), healed);

      // A database-level failure (not a decode error) still falls back to rev 0 defaults.
      yield* AvalonShell.invalidate(orgId);
      yield* sql`DROP TABLE avalon_company_shell`;
      assert.deepStrictEqual(yield* AvalonShell.getForDisplay(orgId), AvalonShell.defaultShell());
    }).pipe(Effect.provide(layer)),
);
