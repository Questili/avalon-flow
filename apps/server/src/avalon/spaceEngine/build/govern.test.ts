import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineCheckProgress,
  AvalonEngineCheckReport,
} from "@t3tools/contracts/avalonEngine";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../../config.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import { ENGINE_ID } from "../checker/engineId.ts";
import { fullCheck } from "../checker/full.ts";
import * as SpaceLive from "../live/SpaceLive.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import type { Cmd } from "../types.ts";
import { quietUnder, quietWith } from "../waits/goingQuiet.ts";
import { EVERYTHING, readSpaceWaits } from "../waits/query.ts";
import { makeSpaceBuild } from "./build.ts";
import { sqlDrafts } from "./drafts.ts";
import { sqlGoingBacks } from "./goingBack.ts";
import { peopleIn } from "./layer.ts";

// Invented company, people and records only.
const orgId = AvalonOrgId.make("org");
const at = "2026-12-22T00:00:00.000Z";
const CLIENTS = `space: clients
name: Clients
kinds:
  clients:
    title: name
    words: {one: Client, many: Clients}
    fields:
      name: {type: text, need: true}
roles:
  sales:
    clients: {see: all, do: [add, edit]}
screens:
  home:
    all: {list: clients, show: [name]}
`;
/** What a check asks of any Space. */
const CLIENT_STORY = `examples:
  - say: Lumen is a client.
    today: 2026-12-22
    me: zoya
    people: {zoya: sales}
    steps:
      - {add: clients, as: lumen, with: {name: Lumen}}
`;
const ORDERS = `space: orders
name: Orders
kinds:
  orders:
    title: name
    words: {one: Order, many: Orders}
    fields:
      name: {type: text, need: true}
      total: {type: money, need: true}
    stages: {open: {}, closed: {locks: true}}
    moves:
      close: {from: [open], to: closed}
    values:
      paid: "sum(payments.amount)"
      left: "total - paid"
    rules:
      not_over: {say: "That is more than the order comes to.", is: "paid <= total"}
    done: "stage = 'closed'"
  payments:
    posted: true
    title: ref
    same: [order, ref]
    words: {one: Payment, many: Payments}
    fields:
      ref: {type: text, need: true}
      order: {type: link, to: orders, need: true}
      amount: {type: money, need: true}
figures:
  received: "sum(payments.amount)"
roles:
  sales:
    orders: {see: all, show: [stage, name, total, paid, left], do: [add, edit, close]}
    payments: {see: all, do: [add]}
screens:
  home:
    now: {figures: [received]}
    do: {buttons: [add orders, add payments]}
    all: {list: orders, show: [name, total, paid, left]}
examples:
  - say: Lumen orders signs for 100 and pays 60, then the rest.
    today: 2026-12-22
    me: zoya
    people: {zoya: sales}
    steps:
      - {add: orders, as: signs, with: {name: Signs, total: 100}}
      - {add: orders, as: menus, with: {name: Menus, total: 50}}
      - {expect: {signs.paid: 0, signs.left: 100, signs.done: false, received: 0}}
      - {add: payments, with: {ref: First, order: signs, amount: 60}}
      - {expect: {signs.paid: 60, signs.left: 40, menus.left: 50, received: 60}}
      - {refuse: {add: payments, with: {ref: Again, order: signs, amount: 41}}, because: not_over}
      - {add: payments, with: {ref: Rest, order: signs, amount: 40}}
      - {move: signs, by: close}
      - {expect: {signs.left: 0, signs.done: true, menus.done: false, received: 100}}
`;
/** As it could go live before examples said who does what. */
const UNTOLD = ORDERS.replace("    people: {zoya: sales}\n", "");
/** A step to pack an order, and how each payment came. */
const PACKED = ORDERS.replace("{open: {}, closed", "{open: {}, packed: {}, closed")
  .replace(
    "      close: {from: [open], to: closed}",
    "      pack: {from: [open], to: packed}\n      close: {from: [open, packed], to: closed}",
  )
  .replace(
    "      amount: {type: money, need: true}\n",
    "      amount: {type: money, need: true}\n      how: {type: text}\n",
  )
  .replace("[add, edit, close]", "[add, edit, pack, close]")
  .replace(
    "      - {move: signs, by: close}\n",
    "      - {move: signs, by: pack}\n      - {expect: {signs.done: false}}\n      - {move: signs, by: close}\n",
  );

/** The app after an update: what was live ran on another engine, so it is checked again. */
const UPDATED = `${ENGINE_ID}-updated`;

const layer = SpaceLive.layer.pipe(
  Layer.provideMerge(SpaceEngine.layer),
  Layer.provideMerge(SpaceRecords.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-space-govern-" })),
  Layer.provideMerge(NodeServices.layer),
);
const as = (name: string) => [
  { _tag: "person" as const, orgId, personId: AvalonPersonId.make(name) },
];
const by = (name: string, owner = true) => ({ orgId, personId: AvalonPersonId.make(name), owner });
const rhea = by("rhea");

/** One role given to one person, or null for everyone, or taken: read at this version. */
const one = (
  change: {
    readonly space: string;
    readonly version: number;
    readonly role: string;
    readonly person: string | null;
  },
  has: boolean,
) => ({
  read: [{ space: change.space, version: change.version }],
  changes: [{ space: change.space, role: change.role, person: change.person, has }],
});

const started = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
  const start = DateTime.formatIso(yield* DateTime.now);
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${start}, 'owner'),
      ('meera', ${orgId}, 'meera', 'Meera', ${start}, 'co_owner'),
      ('dev', ${orgId}, 'dev', 'Dev', ${start}, 'member'),
      ('zoya', ${orgId}, 'zoya', 'Zoya', ${start}, 'member')`;
  const store = yield* SpaceRecords.SpaceRecords;
  const engine = yield* SpaceEngine.SpaceEngine;
  let checks = 0;
  /** Who was told a Space opened for them. */
  const told: string[] = [];
  const build = makeSpaceBuild({
    store,
    opened: ({ person, by, spaces }) =>
      Effect.sync(() => {
        told.push(`${person}: ${spaces.map((one) => one.name).join(", ")} from ${by}`);
      }),
    drafts: yield* sqlDrafts,
    engine: ENGINE_ID,
    quiet: {
      with: (org, space) =>
        quietWith(org, space).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      under: (org, after) =>
        quietUnder(org, after).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
    },
    people: (org) => peopleIn(org).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
    check: (ask) =>
      Stream.sync((): AvalonEngineCheckProgress => {
        checks += 1;
        const report = fullCheck(ask);
        return { _tag: "finished", checkId: `check-${checks}`, report };
      }),
  });
  const saidBy = Effect.fnUntraced(function* (space: string) {
    const last = yield* Stream.runLast(build.check(rhea, space));
    if (last._tag === "None" || last.value._tag !== "finished") throw new Error("no report");
    return last.value.report;
  });
  /** Whose people each publish asked the owner about. */
  const asks: Array<ReadonlyArray<string> | undefined> = [];
  /** Checks the draft, asks, and taps every card as the owner would. */
  const putLive = Effect.fnUntraced(function* (space: string) {
    const report = yield* saidBy(space);
    assert.strictEqual(report.result, "passed", JSON.stringify(report.problems));
    const { card } = yield* build.askToPublish(rhea, space);
    const live = yield* build.publish(rhea, { draftId: space, checkId: card.checkId });
    asks.push(live.asks);
    return card.lines;
  });
  const publishBody = Effect.fnUntraced(function* (space: string, body: string) {
    const { problems } = yield* build.draftSave(rhea, { space, body });
    assert.deepEqual(problems, []);
    return yield* putLive(space);
  });
  let asked = 0;
  const act = (name: string, ...commands: ReadonlyArray<Cmd>) =>
    engine.act(as(name), {
      orgId,
      requestId: `request-${(asked += 1)}`,
      commands,
    } as Parameters<typeof engine.act>[1]);
  const done = Effect.fnUntraced(function* (name: string, ...commands: ReadonlyArray<Cmd>) {
    const result = yield* act(name, ...commands);
    if (result._tag !== "done") throw new Error(JSON.stringify(result));
    return result.wrote.map((one) => one.id);
  });
  const opens = (name: string, space: string) =>
    Effect.map(Effect.exit(engine.page(as(name), { orgId, space })), (one) => one._tag);
  return { sql, store, engine, build, told, asks, saidBy, putLive, publishBody, act, done, opens };
});

it.effect("a role opens one Space, on an open page, until it is taken or they leave", () =>
  Effect.gen(function* () {
    const { sql, store, build, asks, publishBody, done, act, opens } = yield* started;
    yield* store.publish(orgId, {
      sources: [{ space: "clients", version: 1, body: CLIENTS }],
      over: 0,
      checkId: "check-0",
      by: "rhea",
    });
    yield* publishBody("orders", ORDERS);
    // Asked once: a new Space nobody was given yet, and never again for its next version.
    assert.deepEqual(asks, [["orders"]]);
    yield* publishBody("orders", ORDERS.replace("name: Orders", "name: Order book"));
    assert.deepEqual(asks, [["orders"], undefined]);
    const heard = yield* Queue.unbounded<boolean>();
    const live = yield* SpaceLive.SpaceLive;
    const listening = yield* live.live(as("dev"), { orgId }).pipe(
      Stream.runForEach((event) =>
        Queue.offer(heard, event._tag === "changed" && event.definition),
      ),
      Effect.forkChild,
    );
    assert.isFalse(yield* Queue.take(heard));
    /** What they hear next, once the host's short wait for more has passed. */
    const hears = Effect.gen(function* () {
      for (let i = 0; i < 6; i += 1) yield* Effect.yieldNow;
      yield* TestClock.adjust("200 millis");
      return yield* Queue.take(heard);
    });

    const shown = yield* build.people(rhea, { space: "orders" });
    assert.deepEqual(
      shown.roles.map(({ role, people }) => [role, people.length]),
      [["sales", 0]],
    );
    const { version } = shown;
    const sales = { space: "orders", version, role: "sales", person: "dev" };
    assert.strictEqual(yield* opens("dev", "orders"), "Failure");
    // Two owners at once: neither undoes the other, and giving it twice is once.
    yield* Effect.all(
      [
        build.setRoles(rhea, one(sales, true)),
        build.setRoles(by("meera"), one(sales, true)),
        build.setRoles(by("meera"), one({ ...sales, person: "zoya" }, true)),
      ],
      { concurrency: "unbounded" },
    );
    assert.isTrue(yield* hears);
    assert.strictEqual(yield* opens("dev", "orders"), "Success");
    assert.strictEqual(yield* opens("dev", "clients"), "Failure", "sales in Orders isn't Clients'");
    assert.sameMembers(
      (yield* build.people(rhea, { space: "orders" })).roles[0]!.people.map((one) => one.name),
      ["Dev", "Zoya"],
    );
    const [order] = yield* done("dev", {
      do: "add",
      kind: "orders",
      with: { name: "Signs", total: 100 },
    });

    // Nobody but an owner, whichever way they come.
    for (const attempt of [
      Effect.asVoid(build.setRoles(by("dev", false), one({ ...sales, space: "clients" }, true))),
      Effect.asVoid(build.people(by("dev", false), { space: "orders" })),
      Effect.asVoid(build.personSpaces(by("dev", false), "dev")),
      Effect.asVoid(build.versions(by("dev", false), "orders")),
      Effect.asVoid(build.goBack(by("dev", false), { space: "orders", version: 1 })),
      Effect.asVoid(build.notes(by("dev", false), { space: "orders" })),
      Effect.asVoid(build.archived(by("dev", false))),
      Effect.asVoid(build.archive(by("dev", false), "orders")),
      Effect.asVoid(build.bringBack(by("dev", false), { space: "orders" })),
      Effect.asVoid(build.propose(by("dev", false), "orders", { do: "archive" })),
      Effect.asVoid(build.manage(by("dev", false), "orders", version, { do: "archive" })),
    ])
      assert.strictEqual((yield* Effect.exit(attempt))._tag, "Failure");
    const stale = yield* Effect.flip(
      build.setRoles(rhea, one({ ...sales, version: version + 1 }, true)),
    );
    assert.include(stale.message, "changed since");
    assert.isFalse(
      yield* store.setRoles(orgId, {
        space: "orders",
        person: "dev",
        roles: (had) => [...had, "boss"],
        by: "rhea",
        version: version + 1,
      }),
      "the version is looked at where the role is written",
    );

    yield* Queue.clear(heard);
    yield* build.setRoles(rhea, one(sales, false));
    assert.isTrue(yield* hears);
    assert.strictEqual(yield* opens("dev", "orders"), "Failure");
    const refused = yield* act("dev", { do: "edit", id: order!, with: { name: "Mine" } });
    assert.strictEqual(refused._tag, "refused");
    yield* Fiber.interrupt(listening);

    // Zoya leaves and is brought back: the role isn't.
    yield* sql`UPDATE avalon_people SET removed_at = ${at} WHERE person_id = 'zoya'`;
    assert.strictEqual(
      (yield* Effect.exit(build.setRoles(rhea, one({ ...sales, person: "zoya" }, true))))._tag,
      "Failure",
    );
    yield* sql`UPDATE avalon_people SET removed_at = NULL WHERE person_id = 'zoya'`;
    assert.strictEqual(yield* opens("zoya", "orders"), "Failure");
    const said = (yield* build.notes(rhea, { space: "orders" })).notes.map((one) => one.say);
    assert.include(said, "Zoya left the company and lost Sales.");
    assert.include(said, "Took Sales from Dev.");
    assert.lengthOf(
      said.filter((say) => say === "Gave Dev Sales."),
      1,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("everyone on the team has a role, now and later, until it is taken back", () =>
  Effect.gen(function* () {
    const { sql, store, build, publishBody, opens } = yield* started;
    const other = AvalonOrgId.make("org-elsewhere");
    yield* sql`INSERT INTO avalon_orgs VALUES (${other}, 'Invented Thornby', ${at})`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('omar', ${other}, 'omar', 'Omar', ${at}, 'member')`;
    yield* publishBody("orders", ORDERS);
    const { version } = yield* build.people(rhea, { space: "orders" });
    const all = { space: "orders", version, role: "sales", person: null };
    const holders = Effect.map(store.holding(orgId), (held) => [...held.keys()].sort());
    const holds = (org: string, id: string) =>
      Effect.map(store.who(org, { id, owner: false }), (who) => who.roles.length > 0);
    assert.strictEqual(yield* opens("dev", "orders"), "Failure", "nobody was given anything");
    assert.deepEqual(yield* holders, []);

    const heard = yield* Queue.unbounded<boolean>();
    const live = yield* SpaceLive.SpaceLive;
    const listening = yield* live.live(as("dev"), { orgId }).pipe(
      Stream.runForEach((event) =>
        Queue.offer(heard, event._tag === "changed" && event.definition),
      ),
      Effect.forkChild,
    );
    assert.isFalse(yield* Queue.take(heard));
    const hears = Effect.gen(function* () {
      for (let i = 0; i < 6; i += 1) yield* Effect.yieldNow;
      yield* TestClock.adjust("200 millis");
      return yield* Queue.take(heard);
    });

    const given = yield* build.setRoles(rhea, one(all, true));
    assert.isTrue(yield* hears, "their open page follows");
    assert.strictEqual(given.roles[0]!.everyone?.by.name, "Rhea");
    assert.deepEqual(given.roles[0]!.people, []);
    assert.strictEqual(yield* opens("dev", "orders"), "Success");
    assert.strictEqual(yield* opens("zoya", "orders"), "Success");
    // Owners need none, and neither an agent, a guest nor someone from another company is everyone.
    assert.deepEqual(yield* holders, ["dev", "zoya"]);
    for (const stranger of ["lead-agent", "guest-1", "omar", "*"])
      assert.isFalse(yield* holds(orgId, stranger), stranger);
    assert.isFalse(yield* holds(other, "omar"), "another company's own Spaces");
    assert.isFalse(
      yield* store.setRoles(orgId, { space: "orders", person: "*", roles: ["sales"], by: "rhea" }),
      "nobody becomes everyone by their id",
    );

    // Whoever joins has it at once, and whoever leaves loses it at once.
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('ines', ${orgId}, 'ines', 'Ines', ${at}, 'member')`;
    assert.strictEqual(yield* opens("ines", "orders"), "Success");
    yield* sql`UPDATE avalon_people SET removed_at = ${at} WHERE person_id = 'ines'`;
    assert.isFalse(yield* holds(orgId, "ines"));
    assert.strictEqual(yield* opens("ines", "orders"), "Failure");
    assert.deepEqual(yield* holders, ["dev", "zoya"]);

    // It is kept with an archived Space, and said before it comes back.
    yield* build.archive(rhea, "orders");
    assert.deepEqual(yield* holders, []);
    assert.deepEqual((yield* build.archived(rhea)).spaces[0]!.everyone, ["Sales"]);
    const back = yield* build.propose(rhea, "orders", { do: "bring_back" });
    assert.include(back.detail, "Everyone on the team gets Sales back.");
    yield* build.bringBack(rhea, { space: "orders" });
    assert.strictEqual(yield* opens("dev", "orders"), "Success");

    // Taken back while a page is open: only whoever has it by name keeps it.
    yield* build.setRoles(rhea, one({ ...all, person: "zoya" }, true));
    for (let i = 0; i < 6; i += 1) yield* Effect.yieldNow;
    yield* TestClock.adjust("1 second");
    yield* Queue.clear(heard);
    const asked = yield* build.propose(rhea, "orders", {
      do: "take_role",
      role: "sales",
      person: null,
    });
    assert.include(asked.detail, "Zoya still has it by name.");
    assert.match(asked.detail, /^Everyone but Zoya will no longer see orders/m);
    const after = yield* build.setRoles(rhea, one(all, false));
    assert.isTrue(yield* hears);
    assert.isUndefined(after.roles[0]!.everyone);
    assert.strictEqual(yield* opens("dev", "orders"), "Failure");
    assert.strictEqual(yield* opens("zoya", "orders"), "Success");
    yield* Fiber.interrupt(listening);
    const said = (yield* build.notes(rhea, { space: "orders" })).notes.map((note) => note.say);
    assert.includeMembers(said, ["Gave everyone Sales.", "Took Sales from everyone."]);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "one place gives a role across the Spaces it holds, all or none, with what it brings",
  () =>
    Effect.gen(function* () {
      const { store, build, opens } = yield* started;
      const kept = (space: string, roles: string) =>
        `space: ${space}\nname: ${space === "bills" ? "Bills" : "Notes"}\nkinds:\n  ${space}:\n    title: name\n    fields:\n      name: {type: text, need: true}\n      cost: {type: money}\nroles:\n${roles}screens:\n  home:\n    all: {list: ${space}, show: [name]}\n`;
      yield* store.publish(orgId, {
        sources: [
          {
            space: "desk",
            version: 1,
            body: "space: desk\nname: Desk\nholds: [bills, memos]\nkinds: {}\n",
          },
          {
            space: "bills",
            version: 1,
            body: kept(
              "bills",
              "  team: {also: [reader]}\n  boss:\n    bills: {see: all, do: [add]}\n  reader:\n    bills: {see: all, show: [name], do: []}\n",
            ),
          },
          {
            space: "memos",
            version: 1,
            body: kept("memos", "  team:\n    memos: {see: all, do: []}\n"),
          },
        ],
        over: 0,
        checkId: "check-0",
        by: "rhea",
      });
      const read = [
        { space: "bills", version: 1 },
        { space: "memos", version: 1 },
      ];
      const seen = yield* build.people(rhea, { space: "desk" });
      // What another role brings is said with it, and isn't offered.
      assert.deepEqual(
        seen.roles.map((role) => [role.role, role.in.map((part) => part.space)]),
        [
          ["team", ["bills", "memos"]],
          ["boss", ["bills"]],
        ],
      );
      assert.deepEqual(seen.roles[0]!.in[0]!.says, [
        { of: "Bills", shows: "Name", sees: "All of them.", hides: "1 detail", hidden: ["Cost"] },
      ]);

      const old = yield* Effect.flip(
        build.setRoles(rhea, {
          read: [read[0]!, { space: "memos", version: 9 }],
          changes: read.map(({ space }) => ({ space, role: "team", person: "dev", has: true })),
        }),
      );
      assert.include(old.message, "Notes changed since");
      assert.strictEqual(yield* opens("dev", "bills"), "Failure", "all or none");
      assert.isFalse(
        yield* store.setRoles(orgId, [
          { space: "bills", person: "dev", roles: ["team"], by: "rhea", version: 1 },
          { space: "memos", person: "dev", roles: ["team"], by: "rhea", version: 9 },
        ]),
      );
      assert.strictEqual(yield* opens("dev", "bills"), "Failure", "all or none in the store too");

      yield* build.setRoles(rhea, {
        read,
        changes: [
          { space: "bills", role: "team", person: null, has: true },
          { space: "memos", role: "team", person: null, has: true },
          { space: "bills", role: "boss", person: "zoya", has: true },
        ],
      });
      assert.deepEqual((yield* store.who(orgId, { id: "dev", owner: false })).roles, [
        "bills/team",
        "memos/team",
        "bills/reader",
      ]);
      assert.strictEqual(yield* opens("dev", "bills"), "Success");
      assert.strictEqual(yield* opens("dev", "memos"), "Success");
      const only = yield* build.setRoles(rhea, {
        read: [],
        changes: [{ space: "memos", role: "team", person: null, has: false }],
      });
      assert.isUndefined(only.roles[0]!.everyone);
      assert.deepEqual((yield* build.people(rhea, { space: "desk" })).roles[0]!.everyone?.only, [
        "bills",
      ]);
      assert.strictEqual(yield* opens("dev", "memos"), "Failure");

      // One teammate's own page: what they hold, never who else does, and nothing for an owner.
      const { spaces: zoyas } = yield* build.personSpaces(rhea, "zoya");
      assert.deepEqual(
        zoyas.map((one) => [
          one.space,
          one.roles.map((role) => [role.role, role.everyone?.only, role.people.length]),
        ]),
        [
          [
            "desk",
            [
              ["team", ["bills"], 0],
              ["boss", undefined, 1],
            ],
          ],
        ],
      );
      const { spaces: devs } = yield* build.personSpaces(rhea, "dev");
      assert.deepEqual(
        devs[0]!.roles.map((role) => role.people),
        [[], []],
      );
      assert.notInclude(JSON.stringify(devs), "Zoya");
      assert.deepEqual((yield* build.personSpaces(rhea, "meera")).spaces, []);
    }).pipe(Effect.provide(layer)),
);

it.effect("goes back and forward without losing a payment, and archives and returns whole", () =>
  Effect.gen(function* () {
    const { store, build, saidBy, putLive, publishBody, act, done, opens } = yield* started;
    const owner = { id: "rhea", owner: true, roles: [] };
    const goBack = (version: number) => build.goBack(rhea, { space: "orders", version });
    const cells = Effect.fnUntraced(function* (id: string) {
      const row = yield* store.record(orgId, owner, id);
      assert.isDefined(row, id);
      return row!.cells;
    });
    // Version 1 went live before examples said who does what, and must still be there to go back to.
    const old = { sources: [{ space: "orders", version: 1, body: UNTOLD }], over: 0 };
    assert.isTrue((yield* store.publish(orgId, { ...old, checkId: "old", by: "rhea" })).ok);
    yield* publishBody("orders", PACKED);
    const [signs, first] = yield* done(
      "rhea",
      { do: "add", kind: "orders", as: "signs", with: { name: "Signs", total: 100 } },
      {
        do: "add",
        kind: "payments",
        with: { ref: "First", order: "$signs", amount: 60, how: "Card" },
      },
    );
    yield* done("rhea", { do: "move", id: signs!, by: "pack" });

    // Refused, naming the order at the step version 1 doesn't have; nothing moved.
    const held = yield* goBack(1);
    assert.include(held.problems.map((one) => one.say).join(" "), "“Signs”");
    assert.include(held.problems.map((one) => one.say).join(" "), "packed");
    assert.strictEqual((yield* saidBy("orders")).result, "failed");
    assert.strictEqual((yield* build.people(rhea, { space: "orders" })).version, 2);

    yield* done("rhea", { do: "move", id: signs!, by: "close" });
    assert.deepEqual((yield* goBack(1)).problems, []);
    const said = yield* putLive("orders");
    assert.include(said.join(" "), "“how” on payments", "the card says what is taken away");
    assert.include((yield* build.versions(rhea, "orders")).versions[0], { version: 3, backTo: 1 });
    assert.notProperty(yield* cells(first!), "how");

    const [menus, between] = yield* done(
      "rhea",
      { do: "add", kind: "orders", as: "menus", with: { name: "Menus", total: 50 } },
      { do: "add", kind: "payments", with: { ref: "Between", order: "$menus", amount: 20 } },
    );
    assert.deepEqual((yield* goBack(2)).problems, []);
    yield* putLive("orders");
    assert.strictEqual((yield* cells(first!)).how, "Card", "what was hidden is back");
    assert.strictEqual((yield* cells(between!)).amount, (yield* cells(menus!)).paid);
    const received = () => store.figure(orgId, owner, { name: "orders__received" });
    const before = yield* received();

    // An order packed after the card was made: the tap itself is refused.
    assert.deepEqual((yield* goBack(1)).problems, []);
    assert.strictEqual((yield* saidBy("orders")).result, "passed");
    const { card } = yield* build.askToPublish(rhea, "orders");
    yield* done("rhea", { do: "move", id: menus!, by: "pack" });
    const late = yield* Effect.flip(
      build.publish(rhea, { draftId: "orders", checkId: card.checkId }),
    );
    assert.include(late.message, "“Menus”");

    const { version } = yield* build.people(rhea, { space: "orders" });
    const dev = { space: "orders", version, role: "sales", person: "dev" };
    yield* build.setRoles(rhea, one(dev, true));
    yield* store.pause(orgId, "orders", true, "rhea");
    const away = yield* build.archive(rhea, "orders");
    assert.deepEqual(
      away.people.map(({ name, role }) => [name, role]),
      [["Dev", "Sales"]],
    );
    assert.strictEqual(yield* opens("dev", "orders"), "Failure");
    assert.strictEqual(yield* opens("rhea", "orders"), "Failure");
    // Another Space can't take its records by using its names.
    const taken = yield* build.draftSave(rhea, {
      space: "sales",
      body: ORDERS.replace("space: orders", "space: sales"),
    });
    assert.include(taken.problems.map((one) => one.say).join(" "), "is archived");
    // Nor does an older version, or an edited one, slip past the order at a step it doesn't have.
    const older = yield* build.goBack(rhea, { space: "orders", version: 1, overDraft: true });
    assert.include(older.problems.map((one) => one.say).join(" "), "“Menus”");
    yield* build.draftSave(rhea, { space: "orders", body: `${ORDERS}\n# mine\n` });
    assert.strictEqual((yield* saidBy("orders")).result, "failed");

    const back = yield* build.bringBack(rhea, { space: "orders" });
    assert.strictEqual(back._tag, "live");
    assert.isTrue((yield* store.company(orgId)).paused.has("orders"), "it was paused before");
    const still = yield* act("rhea", { do: "edit", id: menus!, with: { name: "Cards" } });
    assert.strictEqual(still._tag, "refused");
    yield* store.pause(orgId, "orders", false, "rhea");
    assert.strictEqual(yield* opens("dev", "orders"), "Success");
    assert.deepEqual(yield* received(), before);
    assert.strictEqual((yield* cells(first!)).how, "Card");
  }).pipe(Effect.provide(layer)),
);

it.effect("an earlier version is live again at one tap, or stays away and says why", () =>
  Effect.gen(function* () {
    const { sql, store, build, publishBody, done } = yield* started;
    const owner = { id: "rhea", owner: true, roles: [] };
    const back = (version: number, over: number, who = rhea) =>
      build.restore(who, { space: "orders", version, over });
    const says = (version: number, over: number) =>
      Effect.map(Effect.flip(back(version, over)), (one) => one.message);
    const live = Effect.map(store.company(orgId), ({ sources }) =>
      sources.find((one) => one.space === "orders")!,
    );
    const old = { sources: [{ space: "orders", version: 1, body: UNTOLD }], over: 0 };
    assert.isTrue((yield* store.publish(orgId, { ...old, checkId: "old", by: "rhea" })).ok);
    yield* publishBody("orders", PACKED);
    assert.strictEqual((yield* Effect.flip(back(1, 2, by("dev", false)))).reason, "not_allowed");

    // Nothing recorded since stands in the way, and nobody is left with a draft that isn't one.
    yield* store.pause(orgId, "orders", true, "rhea");
    const undone = yield* back(1, 2, by("meera"));
    assert.isTrue((yield* store.company(orgId)).paused.has("orders"));
    const pauses = yield* sql`SELECT by_id FROM avalon_engine_changes
      WHERE org_id = ${orgId} AND op = 'pause'`;
    assert.deepStrictEqual(
      pauses.map((one) => one.by_id),
      ["rhea"],
    );
    yield* store.pause(orgId, "orders", false, "rhea");
    assert.include(undone, { version: 3, was: 2 });
    assert.strictEqual((yield* live).body, UNTOLD);
    assert.deepEqual(yield* build.draftCards(rhea), []);
    assert.include((yield* build.versions(rhea, "orders")).versions[0], {
      version: 3,
      live: true,
      backTo: 1,
    });
    // Tapped twice, or its answer was lost: it is one change.
    assert.include(yield* back(1, 2), { version: 3, was: 2 });
    // The same way forward again.
    assert.include(yield* back(2, 3), { version: 4, was: 3 });
    assert.strictEqual((yield* live).body, PACKED);

    const [signs, first] = yield* done(
      "rhea",
      { do: "add", kind: "orders", as: "signs", with: { name: "Signs", total: 100 } },
      {
        do: "add",
        kind: "payments",
        with: { ref: "First", order: "$signs", amount: 60, how: "Card" },
      },
    );
    assert.strictEqual(
      yield* says(1, 4),
      "1 payment has how filled in since, which version 1 doesn't have: “First”.",
    );
    yield* done("rhea", { do: "move", id: signs!, by: "pack" });
    assert.include(yield* says(1, 4), "a stage version 1 doesn't have");
    assert.strictEqual((yield* live).version, 4);
    assert.strictEqual((yield* store.record(orgId, owner, first!))!.cells.how, "Card");
    assert.include(yield* says(1, 3), "changed since then", "read before the last change");

    // What the checker refuses today, or can't finish, stays away too, and so does what comes in meanwhile.
    yield* publishBody("orders", PACKED.replace("[add, edit, pack, close]", "[add, pack, close]"));
    const answers = Effect.fnUntraced(function* (
      report: Partial<AvalonEngineCheckReport>,
      /** Comes in while its first check, which passes, still runs. */
      meanwhile?: Effect.Effect<unknown>,
    ) {
      let checked = 0;
      const next = Effect.suspend(() =>
        (checked += 1) === 1 && meanwhile !== undefined
          ? Effect.as(meanwhile, { result: "passed" as const, problems: [] })
          : Effect.succeed(report),
      );
      const other = makeSpaceBuild({
        store,
        drafts: yield* sqlDrafts,
        engine: UPDATED,
        people: () => Effect.succeed([]),
        check: (ask) =>
          Stream.fromEffect(
            Effect.map(next, (said) => ({
              _tag: "finished" as const,
              checkId: "again",
              report: { ...fullCheck({ ...ask, depth: "quick" }), ...said },
            })),
          ),
      });
      const tap = other.restore(rhea, { space: "orders", version: 4, over: 5 });
      return yield* Effect.match(tap, { onFailure: (e) => e.message, onSuccess: () => "live" });
    });
    const problems = [{ place: "examples", say: "Nobody can finish it.", fits: [] }];
    assert.include(yield* answers({ result: "failed", problems }), "Nobody can finish it.");
    const story = [
      { place: "examples", say: "story 1 of orders, step 5: received is 0", fits: [] },
    ];
    assert.include(
      yield* answers({ result: "failed", problems: story }),
      "nothing changed: This example no longer holds: Lumen orders signs for 100",
    );
    assert.include(yield* answers({ result: "unfinished", problems: [] }), "didn't finish");
    // It passed beside the Spaces there were: one that changed since has it checked once more.
    const beside = Effect.orDie(publishBody("clients", CLIENTS + CLIENT_STORY));
    assert.include(yield* answers({ result: "failed", problems }, beside), "Nobody can finish it.");

    // Records a version gave their first stage, which nobody moved since, need no place for it.
    yield* done("rhea", { do: "add", kind: "clients", with: { name: "Lumen" } });
    const staged =
      "    title: name\n    stages: {new: {}, active: {}}\n    moves: {start: {from: [new], to: active}}\n";
    yield* publishBody("clients", CLIENTS.replace("    title: name\n", staged) + CLIENT_STORY);
    yield* build.restore(rhea, { space: "clients", version: 1, over: 2 });

    const left = Effect.orDie(
      sql`UPDATE avalon_people SET access = 'member' WHERE person_id = 'rhea'`,
    );
    assert.include(yield* answers({ result: "passed", problems: [] }, left), "Only an owner");
    assert.strictEqual((yield* live).version, 5);
  }).pipe(Effect.provide(layer)),
);

it.effect("a going back nobody waited for says what became of it to every owner", () =>
  Effect.gen(function* () {
    const { store, publishBody } = yield* started;
    yield* publishBody("orders", ORDERS);
    yield* publishBody("orders", PACKED);
    const goingBacks = yield* sqlGoingBacks;
    const heard = yield* Stream.toQueue(goingBacks.moved, { capacity: "unbounded" });
    const checks = yield* Queue.unbounded<Partial<AvalonEngineCheckReport>>();
    /** The app as it is after each start: what is kept is all it knows. */
    const app = Effect.map(sqlDrafts, (drafts) =>
      makeSpaceBuild({
        store,
        drafts,
        goingBacks,
        engine: UPDATED,
        people: () => Effect.succeed([]),
        check: (ask) =>
          Stream.fromEffect(
            Effect.map(Queue.take(checks), (report) => ({
              _tag: "finished" as const,
              checkId: "again",
              report: { ...fullCheck({ ...ask, depth: "quick" }), ...report },
            })),
          ),
      }),
    );
    const build = yield* app;
    const seen = Effect.fnUntraced(function* (from: typeof build) {
      const { going, refused } = yield* from.versions(by("meera"), "orders");
      return { going, refused };
    });
    const tapAndLeave = Effect.fnUntraced(function* () {
      const tap = yield* Effect.forkChild(
        build.restore(rhea, { space: "orders", version: 1, over: 2 }),
      );
      yield* Queue.take(heard);
      yield* Fiber.interrupt(tap);
      assert.deepEqual(yield* seen(build), { going: 1, refused: undefined });
    });
    yield* tapAndLeave();
    const problems = [{ place: "examples", say: "Nobody can finish it.", fits: [] }];
    yield* Queue.offer(checks, { result: "failed", problems });
    yield* Queue.take(heard);
    const { going, refused } = yield* seen(build);
    assert.deepEqual([going, refused?.version], [undefined, 1]);
    assert.include(refused!.say, "Nobody can finish it.");

    // The app stops in the middle of the next one: whoever looks afterwards reads that nothing changed.
    yield* tapAndLeave();
    const after = (yield* seen(yield* app)).refused;
    assert.strictEqual(after?.version, 1);
    assert.include(after!.say, "restarted");
    yield* Queue.offer(checks, { result: "passed", problems: [] });
    yield* Queue.take(heard);
    assert.deepEqual(yield* seen(yield* app), { going: undefined, refused: undefined });
    assert.strictEqual((yield* store.company(orgId)).sources[0]!.version, 3);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("a published change stops waiting, and one that waits outlives going back", () =>
  Effect.gen(function* () {
    const { store, build, publishBody } = yield* started;
    yield* publishBody("orders", ORDERS);
    yield* publishBody("orders", PACKED);
    const waits = Effect.gen(function* () {
      const [card] = yield* build.draftCards(rhea);
      const { draftWaits } = yield* build.adjustRead(rhea, "orders");
      assert.strictEqual(draftWaits, card !== undefined);
      return card !== undefined;
    });
    // Whoever saves this label leaves the moment it is live.
    const isOut = yield* Deferred.make<void>();
    const leaving = makeSpaceBuild({
      store: {
        ...store,
        publish: (...ask) =>
          store.publish(...ask).pipe(
            Effect.tap(() => Deferred.succeed(isOut, undefined)),
            Effect.tap(Effect.yieldNow),
          ),
      },
      drafts: yield* sqlDrafts,
      engine: ENGINE_ID,
      people: () => Effect.succeed([]),
      check: () => Stream.empty,
    });
    const saving = yield* leaving
      .adjustApply(rhea, { space: "orders", version: 2, patch: { name: "Order book" } })
      .pipe(Effect.forkChild);
    yield* Deferred.await(isOut);
    yield* Fiber.interrupt(saving);
    assert.isFalse(
      yield* waits,
      "what was published is no change that waits once a label is saved",
    );
    const [live] = (yield* store.company(orgId)).sources;
    const patched = yield* build.patch(rhea, {
      space: "orders",
      set: { "roles.sales.payments": { see: "all" } },
    });
    assert.include(patched.draft.body, "Order book", "and nobody works on from it either");
    assert.strictEqual(live!.version, 3);
    // One left from before, or by a stop in between, goes when the app starts.
    const old = { ...patched.draft, body: PACKED };
    assert.isTrue(yield* (yield* sqlDrafts).save(old, patched.draft));
    assert.isUndefined(yield* (yield* sqlDrafts).get(orgId, "orders"));

    // An agent's own way back, waiting for a tap, is somebody's change like any other.
    yield* build.goBack(rhea, { space: "orders", version: 1 });
    yield* build.restore(rhea, { space: "orders", version: 2, over: 3 });
    assert.isTrue(yield* waits);
    assert.strictEqual((yield* build.draft(rhea, "orders")).backTo, 1);
  }).pipe(Effect.provide(layer)),
);

it.effect("Undo of the last publish asks for no check, and after any other publish it does", () =>
  Effect.gen(function* () {
    const { store, publishBody } = yield* started;
    let checks = 0;
    const build = makeSpaceBuild({
      store,
      drafts: yield* sqlDrafts,
      engine: ENGINE_ID,
      people: () => Effect.succeed([]),
      // No pass is left from before an update, and a whole check would take minutes.
      check: (ask) =>
        Stream.sync(() => {
          checks += 1;
          return { _tag: "finished" as const, checkId: "whole", report: fullCheck(ask) };
        }),
    });
    const back = (version: number, over: number) =>
      build.restore(rhea, { space: "orders", version, over });
    yield* publishBody("orders", ORDERS);
    yield* publishBody("orders", PACKED);
    assert.strictEqual((yield* back(1, 2))._tag, "live");
    assert.strictEqual((yield* back(2, 3))._tag, "live", "and Undo of that");
    assert.strictEqual(checks, 0);
    yield* publishBody("clients", CLIENTS + CLIENT_STORY);
    assert.strictEqual((yield* back(3, 4))._tag, "live");
    assert.strictEqual(checks, 1);
  }).pipe(Effect.provide(layer)),
);

/** Orders whose payments keep how they were paid, one of these. */
const paidBy = (...of: ReadonlyArray<string>) =>
  ORDERS.replace(
    "      amount: {type: money, need: true}\n",
    `      amount: {type: money, need: true}\n      how: {type: choice, of: [${of.join(", ")}]}\n`,
  );
const SIGNS: Cmd = { do: "add", kind: "orders", as: "signs", with: { name: "Signs", total: 100 } };
const pay = (ref: string, how: string): Cmd => ({
  do: "add",
  kind: "payments",
  with: { ref, order: "$signs", amount: 40, how },
});
const owner = { id: "rhea", owner: true, roles: [] };

it.effect("going back never leaves a detail blank that a record had filled in", () =>
  Effect.gen(function* () {
    const { store, build, publishBody, done } = yield* started;
    yield* publishBody("orders", paidBy("card", "cash"));
    yield* publishBody("orders", paidBy("card", "cash", "bank"));
    const [, first, second] = yield* done(
      "rhea",
      SIGNS,
      pay("First", "card"),
      pay("Second", "bank"),
    );
    yield* publishBody("orders", ORDERS);
    const back = build.restore(rhea, { space: "orders", version: 1, over: 3 });
    assert.strictEqual(
      (yield* Effect.flip(back)).message,
      "1 payment had how “bank”, a choice version 1 doesn't have: “Second”.",
    );
    assert.strictEqual((yield* store.company(orgId)).sources[0]!.version, 3);
    // One that is gone needs no place, and takes nobody else's with it.
    yield* done("rhea", { do: "reverse", id: second! });
    yield* back;
    assert.strictEqual((yield* store.record(orgId, owner, first!))!.cells.how, "card");
  }).pipe(Effect.provide(layer)),
);

it.effect("an agent's way back stops where a detail would be blank, and loses nothing", () =>
  Effect.gen(function* () {
    const { store, build, publishBody, putLive, saidBy, done } = yield* started;
    yield* publishBody("orders", paidBy("card", "cash"));
    yield* publishBody("orders", paidBy("card", "cash", "bank"));
    const [, first, second] = yield* done(
      "rhea",
      SIGNS,
      pay("First", "card"),
      pay("Second", "bank"),
    );
    yield* publishBody("orders", ORDERS);
    const why = "1 payment had how “bank”, a choice version 1 doesn't have: “Second”.";
    const back = yield* build.goBack(rhea, { space: "orders", version: 1 });
    assert.deepStrictEqual(
      back.problems.map((one) => one.say),
      [why],
    );
    assert.deepStrictEqual(
      (yield* saidBy("orders")).problems.map((one) => one.say),
      [why],
    );
    // It waits, though its text was live once, so nobody else's way back takes its place unsaid.
    const other = { space: "orders", version: 2 };
    assert.include(
      (yield* Effect.flip(build.goBack(by("meera"), other))).message,
      "isn't live yet",
    );
    yield* build.goBack(rhea, { ...other, overDraft: true });
    yield* putLive("orders");
    for (const [id, how] of [
      [first!, "card"],
      [second!, "bank"],
    ] as const)
      assert.strictEqual((yield* store.record(orgId, owner, id))!.cells.how, how);
  }).pipe(Effect.provide(layer)),
);

/** Orders with one more detail, and what each of them holds in it. */
const withHow = (how: string) =>
  ORDERS.replace(
    "      total: {type: money, need: true}\n",
    `      total: {type: money, need: true}\n      how: {${how}}\n`,
  );

it.effect("going back never undoes what people wrote or cleared, nor does Undo right after", () =>
  Effect.gen(function* () {
    const { store, build, publishBody, done } = yield* started;
    const add = (name: string, how: string): Cmd => ({
      do: "add",
      kind: "orders",
      with: { name, total: 10, how },
    });
    const publish = (body: string) =>
      Effect.andThen(TestClock.adjust("1 minute"), publishBody("orders", body));
    const back = (version: number, over: number) =>
      Effect.andThen(
        TestClock.adjust("1 minute"),
        build.restore(rhea, { space: "orders", version, over }),
      );
    yield* publish(withHow("type: choice, of: [card, cash, bank]"));
    const ids = yield* done("rhea", add("A", "card"), add("B", "bank"), add("C", "card"));
    const write = (id: string, how: string | null) =>
      done("rhea", { do: "edit", id, with: { how } });
    const hows = Effect.forEach(ids, (id) =>
      Effect.map(store.record(orgId, owner, id), (one) => one!.cells.how ?? null),
    );
    yield* publish(ORDERS);
    yield* back(1, 2);
    assert.deepEqual(yield* hows, ["card", "bank", "card"]);
    // What came back with that version is no news to the one before it, and stops nobody.
    yield* back(2, 3);
    yield* publish(withHow("type: choice, of: [card, cash]"));
    assert.deepEqual(yield* hows, [null, null, null], "a new detail starts blank");
    yield* write(ids[0]!, "cash");
    yield* write(ids[2]!, "cash");
    yield* write(ids[2]!, null);

    yield* back(1, 5);
    assert.deepEqual(yield* hows, ["cash", "bank", null], "a cleared one stays cleared");
    yield* back(5, 6);
    assert.deepEqual(yield* hows, ["cash", null, null]);

    // The last word counts, whatever kind of detail it was written in, or it stops the way back.
    yield* publish(ORDERS);
    yield* publish(withHow("type: text"));
    yield* write(ids[1]!, "card");
    yield* write(ids[2]!, "by hand");
    yield* publish(ORDERS);
    assert.strictEqual(
      (yield* Effect.flip(back(1, 10))).message,
      "1 order had a how version 1 can't keep: “C”.",
    );
    yield* back(9, 10);
    yield* write(ids[2]!, null);
    yield* back(1, 11);
    assert.deepEqual(yield* hows, ["cash", "card", null]);
  }).pipe(Effect.provide(layer)),
);

it.effect("what a new version did to records by itself goes back with it", () =>
  Effect.gen(function* () {
    const { store, build, publishBody, putLive, done } = yield* started;
    const staged = (stages: string, moves: string, ...by: ReadonlyArray<string>) =>
      CLIENTS.replace(
        "      name: {type: text, need: true}\n",
        `      name: {type: text, need: true}\n      kind: {type: choice, of: [shop, cafe]}\n    stages: {${stages}}\n    moves: {${moves}}\n`,
      ).replace("do: [add, edit]", `do: [add, edit, ${by.join(", ")}]`) +
      CLIENT_STORY +
      by.map((move) => `      - {move: lumen, by: ${move}}\n`).join("");
    const back = (version: number, over: number) =>
      build.restore(rhea, { space: "clients", version, over });
    yield* publishBody("clients", CLIENTS + CLIENT_STORY);
    const ids = yield* done(
      "rhea",
      { do: "add", kind: "clients", with: { name: "Lumen" } },
      { do: "add", kind: "clients", with: { name: "Hall" } },
    );
    const look = Effect.forEach(ids, (id) =>
      Effect.map(store.record(orgId, owner, id), (one) => [one!.stage, one!.cells.kind ?? null]),
    );
    yield* publishBody(
      "clients",
      staged("new: {}, active: {}", "start: {from: [new], to: active}", "start"),
    );
    // Stages go with the version that had them, and come back with it.
    yield* back(1, 2);
    assert.deepEqual(yield* look, [
      [null, null],
      [null, null],
    ]);
    yield* back(2, 3);
    assert.deepEqual(
      (yield* look).map(([stage]) => stage),
      ["new", "new"],
    );
    yield* back(1, 4);
    yield* publishBody(
      "clients",
      staged(
        "lead: {}, talks: {}, won: {}",
        "talk: {from: [lead], to: talks}, win: {from: [lead, talks], to: won}",
        "talk",
        "win",
      ),
    );
    assert.deepEqual(
      (yield* look).map(([stage]) => stage),
      ["lead", "lead"],
    );

    const [lumen, hall] = ids;
    yield* done(
      "rhea",
      { do: "edit", id: lumen!, with: { kind: "cafe" } },
      { do: "move", id: hall!, by: "talk" },
    );
    const before = yield* look;
    yield* build.adjustApply(rhea, {
      space: "clients",
      version: 6,
      patch: {
        kinds: [
          {
            kind: "clients",
            choices: [{ field: "kind", options: ["shop"] }],
            stages: [
              { id: "lead", label: "Lead" },
              { id: "won", label: "Won" },
            ],
            stageMoves: [{ from: "talks", to: "won" }],
            choiceMoves: [{ field: "kind", from: "cafe", to: "shop" }],
          },
        ],
      },
    });
    yield* putLive("clients");
    const moved = [
      ["lead", "shop"],
      ["won", null],
    ];
    assert.deepEqual(yield* look, moved);
    yield* back(6, 7);
    assert.deepEqual(yield* look, before);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "nobody is shown what was written while hidden before an owner has read who and what",
  () =>
    Effect.gen(function* () {
      const { store, build, publishBody, saidBy, done } = yield* started;
      const noted = (show: string, note = "      note: {type: text}\n") =>
        CLIENTS.replace(
          "      name: {type: text, need: true}\n",
          `      name: {type: text, need: true}\n${note}`,
        ).replace("clients: {see: all, do", `clients: {see: all, show: [${show}], do`) +
        CLIENT_STORY;
      const back = (version: number, over: number, shown?: ReadonlyArray<string>) =>
        build.restore(rhea, { space: "clients", version, over, ...(shown ? { shown } : {}) });
      const sales = { id: "dev", owner: false, roles: ["clients/sales"] };
      yield* publishBody("clients", noted("name, note"));
      yield* store.setRoles(orgId, {
        space: "clients",
        person: "dev",
        roles: ["sales"],
        by: "rhea",
      });
      const [id] = yield* done("rhea", {
        do: "add",
        kind: "clients",
        with: { name: "Lumen", note: "Open" },
      });
      yield* publishBody("clients", noted("name"));
      assert.strictEqual((yield* back(1, 2))._tag, "live", "nothing was written since");
      yield* back(2, 3);
      const says = ["Sales will see note on clients, also what was written since."];
      // One that was removed can be put back, with all it held.
      const [hall] = yield* done("rhea", {
        do: "add",
        kind: "clients",
        with: { name: "Hall", note: "Paid late" },
      });
      yield* done("rhea", { do: "reverse", id: hall! });
      assert.deepEqual(yield* back(1, 4), { _tag: "asks", says });
      yield* done("rhea", { do: "edit", id: id!, with: { note: "Owes us" } });

      assert.deepEqual(yield* back(1, 4), { _tag: "asks", says });
      assert.deepEqual(yield* back(1, 4, ["Sales will see nothing."]), { _tag: "asks", says });
      assert.strictEqual((yield* store.company(orgId)).sources[0]!.version, 4);
      // An agent's way back has it on the card, which is what its owner reads before the tap.
      yield* build.goBack(rhea, { space: "clients", version: 1 });
      assert.strictEqual((yield* saidBy("clients")).result, "passed");
      assert.include((yield* build.askToPublish(rhea, "clients")).card.lines, says[0]);
      assert.strictEqual((yield* back(1, 4, says))._tag, "live");
      assert.strictEqual((yield* store.record(orgId, sales, id!))!.cells.note, "Owes us");

      // Another detail by that name tells nobody but an owner what the one before it held.
      yield* publishBody("clients", noted("name", ""));
      yield* publishBody(
        "clients",
        noted("name, note", "      note: {type: choice, of: [good, bad]}\n"),
      );
      yield* done("rhea", { do: "edit", id: id!, with: { note: "bad" } });
      const lines = (who: typeof sales) =>
        Effect.map(store.history(orgId, who, id!), (all) =>
          all!.flatMap(({ became }) => (became.note === undefined ? [] : [became.note])),
        );
      assert.deepEqual(yield* lines(sales), ["bad"]);
      assert.deepEqual(yield* lines(owner), ["Open", "Owes us", "bad"]);
    }).pipe(Effect.provide(layer)),
);

it.effect("whoever got a role or came since is named before they are shown what was there", () =>
  Effect.gen(function* () {
    const { sql, store, build, publishBody, done } = yield* started;
    const noted = (show: string) =>
      CLIENTS.replace(
        "      name: {type: text, need: true}\n",
        "      name: {type: text, need: true}\n      note: {type: text}\n",
      ).replace("clients: {see: all, do", `clients: {see: all, show: [${show}], do`) + CLIENT_STORY;
    const back = (version: number, over: number, shown: ReadonlyArray<string> = []) =>
      Effect.andThen(
        TestClock.adjust("1 minute"),
        build.restore(rhea, { space: "clients", version, over, shown }),
      );
    const give = (person: string | null) =>
      Effect.andThen(
        TestClock.adjust("1 minute"),
        store.setRoles(orgId, { space: "clients", person, roles: ["sales"], by: "rhea" }),
      );
    yield* publishBody("clients", noted("name, note"));
    const client = { name: "Lumen", note: "Owes us 900" };
    yield* done("rhea", { do: "add", kind: "clients", with: client });
    yield* TestClock.adjust("1 minute");
    yield* publishBody("clients", noted("name"));
    yield* give("dev");
    const says = ["Dev will see note on clients, also what was written before."];
    assert.deepEqual(yield* back(1, 2), { _tag: "asks", says });
    assert.strictEqual((yield* back(1, 2, says))._tag, "live");

    yield* give(null);
    assert.strictEqual((yield* back(2, 3))._tag, "live");
    assert.strictEqual((yield* back(3, 4))._tag, "live", "all of them had it by then");
    yield* back(2, 5);
    yield* TestClock.adjust("1 minute");
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('arjun', ${orgId}, 'arjun', 'Arjun',
        ${DateTime.formatIso(yield* DateTime.now)}, 'member')`;
    assert.deepEqual(yield* back(5, 6), {
      _tag: "asks",
      says: ["Arjun will see note on clients, also what was written before."],
    });
  }).pipe(Effect.provide(layer)),
);

it.effect("versions from before columns were noted give back their own, or stay away", () =>
  Effect.gen(function* () {
    const { sql, store, build, publishBody, done } = yield* started;
    const publish = (body: string) =>
      Effect.andThen(TestClock.adjust("1 minute"), publishBody("orders", body));
    yield* publish(withHow("type: choice, of: [card, cash]"));
    const [id] = yield* done("rhea", {
      do: "add",
      kind: "orders",
      with: { name: "A", total: 10, how: "card" },
    });
    const how = Effect.map(store.record(orgId, owner, id!), (one) => one!.cells.how);
    yield* publish(ORDERS);
    // It can't read what the one before it holds, so it is a new one and starts blank.
    yield* publish(withHow("type: choice, of: [bank]"));
    assert.isNull(yield* how);
    // Another Space keeps a detail on orders too, and was archived before and brought back after.
    const sizes = `space: sizes
name: Sizes
uses:
  orders:
    fields:
      size: {type: text}
examples:
  - say: An order has a size.
    today: 2026-12-22
    me: zoya
    steps:
      - {add: orders, as: signs, with: {name: Signs, total: 100, size: Wide}}
      - {expect: {signs.size: Wide}}
`;
    yield* publishBody("sizes", sizes);
    yield* done("rhea", { do: "edit", id: id!, with: { size: "Tall" } });
    yield* TestClock.adjust("1 minute");
    yield* build.archive(rhea, "sizes");
    // As the build before left it: which column a version read was never said.
    yield* sql`DROP TRIGGER avalon_engine_versions_fixed`;
    yield* sql`UPDATE avalon_engine_versions SET columns = NULL`;
    yield* sql`UPDATE avalon_engine_fields SET had_left_at = retired_at`;
    const back = (version: number, over: number) =>
      Effect.andThen(
        TestClock.adjust("1 minute"),
        build.restore(rhea, { space: "orders", version, over }),
      );
    yield* TestClock.adjust("1 minute");
    yield* build.bringBack(rhea, { space: "sizes" });
    yield* TestClock.adjust("1 minute");
    yield* publishBody(
      "sizes",
      sizes.replaceAll("size", "width").replace("space: widths", "space: sizes"),
    );
    yield* build.restore(rhea, { space: "sizes", version: 1, over: 2 });
    assert.strictEqual((yield* store.record(orgId, owner, id!))!.cells.size, "Tall");
    yield* back(1, 3);
    assert.strictEqual(yield* how, "card");
    yield* back(3, 4);
    assert.isNull(yield* how, "not the first one's, though that is the one live just before");
    // Where a clock set back leaves no telling them apart, it says so and changes nothing.
    yield* sql`UPDATE avalon_engine_versions SET at = 0 WHERE version = 2`;
    assert.strictEqual(
      (yield* Effect.flip(back(1, 5))).message,
      "Orders had more than one how, and nobody can tell any more which was in version 1.",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a role that would show nothing says so, and is given with the one that opens it", () =>
  Effect.gen(function* () {
    const { store, engine, build, told, done } = yield* started;
    const flats = `space: flats
name: Flats
kinds:
  flats:
    title: name
    words: {one: Flat, many: Flats}
    fields:
      name: {type: text, need: true}
      lead: {type: person}
roles:
  boss:
    flats: {see: all, do: [add, edit]}
  team:
    flats: {see: all, show: [name], do: []}
  lead:
    flats: {see: "lead = me", do: [edit]}
  guest: {}
screens:
  home:
    all: {list: flats, show: [name]}
`;
    const site = `space: site
name: Site
uses: {flats: {}}
kinds:
  visits:
    title: why
    words: {one: Visit, many: Visits}
    follows: flat
    fields:
      why: {type: text, need: true}
      flat: {type: link, to: flats, need: true}
      who: {type: person}
  orders:
    title: item
    words: {one: Material, many: Materials}
    follows: flat
    fields:
      item: {type: text, need: true}
      flat: {type: link, to: flats}
  snags:
    title: what
    words: {one: Snag, many: Snags}
    fields:
      what: {type: text, need: true}
      flat: {type: link, to: flats, need: true}
  tours:
    title: day
    words: {one: Tour, many: Tours}
    fields:
      day: {type: date, need: true}
  stops:
    title: flat
    words: {one: Stop, many: Stops}
    fields:
      tour: {type: link, to: tours, need: true, part: true}
      flat: {type: link, to: flats, need: true}
roles:
  crew:
    visits: {see: "who = me", do: [add, edit]}
    orders: {see: all, do: []}
  fixer:
    snags: {see: all, do: [add]}
    tours: {see: all, do: [edit]}
screens:
  home:
    all: {list: visits, show: [why, flat, who]}
`;
    yield* store.publish(orgId, {
      sources: [
        { space: "flats", version: 1, body: flats },
        { space: "site", version: 1, body: site },
      ],
      over: 0,
      checkId: "check-0",
      by: "rhea",
    });
    const [flat, other] = yield* done(
      "rhea",
      { do: "add", kind: "flats", with: { name: "Lake flat", lead: "zoya" } },
      { do: "add", kind: "flats", with: { name: "Hill flat" } },
    );
    const visit = (to: string) => ({ why: "Measure", flat: to, who: "zoya" });
    const made = yield* done(
      "rhea",
      { do: "add", kind: "visits", with: visit(flat!) },
      { do: "add", kind: "visits", with: visit(other!) },
      { do: "add", kind: "orders", with: { item: "Tiles", flat: other! } },
      { do: "add", kind: "orders", with: { item: "Tape" } },
    );
    const names = ["lake", "hill", "tiles", "tape"];
    const sees = Effect.fnUntraced(function* (name = "zoya") {
      const who = yield* store.who(orgId, { id: name, owner: false });
      const rows = yield* Effect.forEach(made, (id) => store.record(orgId, who, id));
      return names.filter((_, at) => rows[at] !== undefined);
    });
    // As the form sends it: every person and link picked is a list, one or many.
    const asks = ({ flat: to, who }: Record<string, string>, name = "rhea", kind = "visits") =>
      Effect.map(
        engine.unseen(as(name), {
          orgId,
          kind,
          given: { flat: [to!], who: [who!] },
        }),
        (one) => one.people,
      );
    const flatWord = "flat";
    assert.deepEqual(yield* asks(visit(flat!)), [{ person: "zoya", name: "Zoya", link: flatWord }]);

    const crew = Effect.map(build.people(rhea, { space: "site" }), (one) => one.roles[0]!.in[0]!);
    const needs = (yield* crew).needs!;
    assert.deepEqual(
      needs.map((one) => ({ ...one, roles: one.roles.map(({ role }) => role) })),
      [
        {
          follow: "flats",
          none: "visits",
          some: "materials",
          space: "flats",
          name: "Flats",
          version: 1,
          // What gives least of those that open them all is offered first.
          roles: ["team", "boss", "lead"],
          people: ["dev", "zoya"],
          everyone: true,
        },
      ],
    );

    // One who sees every snag still can't add one: it must name a flat they can't pick.
    const fix = { do: "give_role", role: "fixer", person: "zoya" } as const;
    const snags = yield* build.propose(rhea, "site", fix);
    assert.include(snags.detail, "Zoya can't open flats yet, so they can't add snags or stops.");
    assert.deepEqual(snags.beside!.roles, [{ space: "flats", version: 1, role: "team" }]);

    // The card says it, and gives neither role before the owner's tap picks which.
    const give = { do: "give_role", role: "crew", person: "zoya" } as const;
    const card = yield* build.propose(rhea, "site", give);
    assert.include(
      card.detail,
      "Zoya can't open flats yet, so they would see no visits, and only the materials that aren't linked to one.",
    );
    assert.include(
      card.detail,
      "aren't linked to one. With Team in Flats they see those of the flats it opens.\nVisits: sees",
    );
    assert.include(card.detail, "\nTeam in Flats gives this:\nFlats: sees name on all of them.");
    assert.strictEqual(card.beside!.yes, "Give both");
    assert.strictEqual(card.beside!.only, "Only Crew");
    assert.deepEqual(card.beside!.roles, [{ space: "flats", version: 1, role: "team" }]);
    // Asked for together they are one card, and what it needs is there already.
    const asked = yield* build.propose(rhea, "site", give, [{ space: "flats", role: "team" }]);
    assert.strictEqual(asked.question, "Give Zoya Crew in Site and Team in Flats?");
    assert.deepEqual(asked.also, card.beside!.roles);
    assert.isUndefined(asked.beside);
    assert.notInclude(asked.detail, "can't open flats");
    yield* build.manage(rhea, "site", 1, give);
    assert.deepEqual(yield* sees(), ["tape"], "alone it shows only what names no flat");
    yield* build.setRoles(
      rhea,
      one({ space: "site", version: 1, role: "crew", person: "zoya" }, false),
    );

    const both = yield* build.manage(rhea, "site", 1, { ...give, beside: card.beside!.roles });
    assert.strictEqual(both.text, "Zoya has Crew in Site and Team in Flats now.");
    assert.deepEqual(told.slice(-2), ["zoya: Site from Rhea", "zoya: Site, Flats from Rhea"]);
    assert.deepEqual(yield* sees(), names);
    assert.deepEqual(
      (yield* crew).needs!.map((one) => one.people),
      [["dev"]],
    );
    assert.deepEqual(yield* asks(visit(flat!)), []);

    // One who opens only some of them: nothing is missing from the role, and each record tells.
    const swap = (role: string, has: boolean) => ({ space: "flats", role, person: "zoya", has });
    yield* build.setRoles(rhea, {
      read: [{ space: "flats", version: 1 }],
      changes: [swap("team", false), swap("lead", true)],
    });
    assert.deepEqual(yield* sees(), ["lake", "tape"]);
    assert.deepEqual(
      (yield* crew).needs!.map((one) => one.people),
      [["dev"]],
    );
    assert.deepEqual(yield* asks(visit(flat!)), []);
    assert.deepEqual(yield* asks(visit(other!)), [
      { person: "zoya", name: "Zoya", link: flatWord },
    ]);
    // Someone who can't open that flat, or can't add here, isn't told who can.
    assert.deepEqual(yield* asks({ ...visit(other!), who: "dev" }, "zoya"), [
      { person: "dev", name: "Dev" },
    ]);
    assert.deepEqual(yield* asks(visit(other!), "dev"), []);
    assert.deepEqual(yield* asks(visit(flat!), "zoya", "taken_out"), []);

    // The same for everyone, each of whom may still hold a role of their own.
    const all = { ...give, person: null };
    const everyone = yield* build.propose(rhea, "site", all);
    assert.include(
      everyone.detail,
      "Not everyone can open flats yet, and whoever can't would see no visits,",
    );
    yield* build.manage(rhea, "site", 1, { ...all, beside: everyone.beside!.roles });
    assert.deepEqual(
      (yield* crew).needs!.map(({ people, everyone: still }) => [people, still]),
      [[[], false]],
    );
    assert.deepEqual(yield* sees("dev"), ["tiles", "tape"]);
    assert.isUndefined(
      (yield* build.propose(rhea, "flats", { ...give, role: "lead", person: "dev" })).beside,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("one Space holds others: moved, undone, and back on their own when it stops", () =>
  Effect.gen(function* () {
    const { store, engine, build, publishBody, saidBy, opens } = yield* started;
    const HOME = `space: work\nname: Work\nuses: {clients: {}}\nscreens:\n  home:\n    all: {list: clients, show: [name]}\n`;
    yield* store.publish(orgId, {
      sources: [
        { space: "clients", version: 1, body: CLIENTS },
        { space: "work", version: 1, body: `# Kept words\n${HOME}` },
      ],
      over: 0,
      checkId: "check-0",
      by: "rhea",
    });
    yield* publishBody("orders", ORDERS);
    const seen = (name: string) =>
      Effect.map(engine.spaces(as(name), orgId), ({ spaces }) =>
        spaces.map((one) => (one.inside ? `${one.inside.space}/${one.space}` : one.space)),
      );
    const refused = (...args: Parameters<typeof build.place>) =>
      Effect.map(Effect.flip(build.place(...args)), (one) => one.message);

    // Orders goes in, then clients before it is asked for twice, inside itself, or a level down.
    assert.deepEqual(yield* build.place(rhea, { space: "orders", into: "work" }), {
      into: "work",
      was: null,
    });
    yield* build.place(rhea, { space: "clients", into: "work" });
    assert.deepEqual(yield* seen("rhea"), ["work", "work/orders", "work/clients"]);
    // Taking the first one out and undoing it puts it back first.
    const { was } = yield* build.place(rhea, { space: "orders", into: null });
    assert.deepEqual(was, { space: "work", at: 0 });
    assert.sameMembers(yield* seen("rhea"), ["orders", "work", "work/clients"]);
    yield* build.place(rhea, { space: "orders", into: was!.space, at: was!.at });
    assert.deepEqual(yield* seen("rhea"), ["work", "work/orders", "work/clients"]);
    const body = (yield* store.company(orgId)).sources.find((one) => one.space === "work")!.body;
    assert.include(body, "# Kept words");
    assert.include(body, "holds: [ orders, clients ]");
    assert.include(yield* refused(rhea, { space: "orders", into: "work" }), "already inside Work");
    assert.include(yield* refused(rhea, { space: "work", into: "work" }), "inside itself");
    assert.include(
      yield* refused(rhea, { space: "work", into: "clients" }),
      "holds Orders and Clients",
    );
    assert.include(yield* refused(by("dev", false), { space: "orders", into: null }), "owner");
    // The same said by the check when it is written by hand.
    const says = Effect.fnUntraced(function* (holds: string, of = HOME, space = "work") {
      const { problems } = yield* build.draftSave(rhea, { space, body: `${of}holds: ${holds}\n` });
      return problems.map((one) => `${one.place}: ${one.say}`).join(" ");
    });
    assert.include(yield* says("[work]"), "holds: Work can't be inside itself.");
    assert.include(yield* says("[orders, orders]"), "holds: Orders is here twice.");
    assert.include(yield* says("[ordrs]"), 'holds: There is no Space called "ordrs".');
    const second = HOME.replace("space: work", "space: desk").replace("name: Work", "name: Desk");
    assert.include(yield* says("[orders]", second, "desk"), "already inside");
    assert.include(yield* says("[work]", second, "desk"), "Work holds other Spaces");
    assert.strictEqual((yield* saidBy("desk")).result, "failed");

    // A role in one part shows that part, under the holder's name, and nothing of the rest.
    const { version } = yield* build.people(rhea, { space: "orders" });
    yield* build.setRoles(
      rhea,
      one({ space: "orders", version, role: "sales", person: "dev" }, true),
    );
    assert.deepEqual(yield* seen("dev"), ["work/orders"]);
    assert.deepEqual(yield* seen("zoya"), []);
    assert.strictEqual(yield* opens("dev", "clients"), "Failure");

    // Paused or archived, the holder keeps nobody waiting: its parts are rows of their own.
    const ask = yield* build.propose(rhea, "work", { do: "pause" });
    assert.include(ask.detail, "Orders and Clients stay on and get rows of their own.");
    yield* engine.pause(as("rhea"), { orgId, space: "work", paused: true });
    assert.deepEqual(yield* seen("dev"), ["orders"]);
    assert.include(yield* refused(rhea, { space: "orders", into: "work" }), "Work is paused");
    yield* engine.pause(as("rhea"), { orgId, space: "work", paused: false });
    assert.deepEqual(yield* seen("dev"), ["work/orders"]);
    yield* build.archive(rhea, "work");
    assert.sameMembers(yield* seen("rhea"), ["clients", "orders"]);
    assert.strictEqual((yield* build.bringBack(rhea, { space: "work" }))._tag, "live");
    assert.deepEqual(yield* seen("dev"), ["work/orders"]);
    // A part put away comes back to its tab.
    yield* build.archive(rhea, "orders");
    assert.deepEqual(yield* seen("rhea"), ["work", "work/clients"]);
    assert.strictEqual((yield* build.bringBack(rhea, { space: "orders" }))._tag, "live");
    assert.deepEqual(yield* seen("rhea"), ["work", "work/orders", "work/clients"]);

    // An agent's card, tapped by the owner, and the way back.
    const out = yield* build.propose(rhea, "orders", { do: "take_out" });
    assert.strictEqual(out.question, "Take Orders out of Work?");
    yield* build.manage(rhea, "orders", out.version, { do: "take_out" });
    assert.sameMembers(yield* seen("rhea"), ["work", "work/clients", "orders"]);
    yield* build.manage(rhea, "orders", out.version, { do: "move_into", into: "work" });
    assert.deepEqual(yield* seen("dev"), ["work/orders"]);
    assert.include(
      (yield* build.notes(rhea, { space: "work" })).notes.map((one) => one.say).join(" "),
      "Published version",
    );
    assert.strictEqual(
      (yield* build.people(rhea, { space: "orders" })).version,
      version,
      "parts keep theirs",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a card says who gets a role back in every Space it publishes", () =>
  Effect.gen(function* () {
    const { store, build, saidBy, publishBody } = yield* started;
    const clients = `${CLIENTS}examples:
  - say: A client is kept.
    today: 2026-12-22
    me: zoya
    people: {zoya: sales}
    steps:
      - {add: clients, as: one, with: {name: Lumen}}
      - {expect: {one.name: Lumen}}
`;
    yield* publishBody("clients", clients);
    yield* store.setRoles(orgId, {
      space: "clients",
      person: "zoya",
      roles: ["sales"],
      by: "rhea",
    });
    yield* build.archive(rhea, "clients");
    yield* build.draftSave(rhea, { space: "clients", body: clients });
    yield* build.draftSave(rhea, {
      space: "calls",
      body: `space: calls
name: Calls
uses: {clients: {}}
kinds:
  calls:
    title: about
    fields:
      about: {type: text, need: true}
      client: {type: link, to: clients}
screens:
  home:
    all: {list: calls, show: [about, client]}
examples:
  - say: A call is kept.
    today: 2026-12-22
    steps:
      - {add: calls, as: one, with: {about: Signs}}
      - {expect: {one.about: Signs}}
`,
    });
    const report = yield* saidBy("calls");
    assert.strictEqual(report.result, "passed", JSON.stringify(report.problems));
    const { card } = yield* build.askToPublish(rhea, "calls");
    assert.deepEqual(card.lines, ["Owners and Zoya (Sales) can open them."]);
  }).pipe(Effect.provide(layer)),
);

it.effect("giving or taking a role says what it changes for them, beside the roles they keep", () =>
  Effect.gen(function* () {
    const { store, build, publishBody } = yield* started;
    yield* publishBody(
      "freelancers",
      `space: freelancers
name: Freelancers
kinds:
  freelancers:
    title: name
    fields:
      name: {type: text, need: true}
      trade: {type: text}
      phone: {type: text}
roles:
  team:
    freelancers: {see: all, show: [name, trade], hides: [phone], do: []}
  phones:
    freelancers: {see: all, show: [name, phone], hides: [trade], do: []}
  names:
    freelancers: {see: all, show: [name], do: []}
screens:
  home:
    all: {list: freelancers, show: [name, trade, phone]}
examples:
  - say: A freelancer is kept.
    today: 2026-12-22
    steps:
      - {add: freelancers, as: one, with: {name: Lumen}}
      - {expect: {one.name: Lumen}}
`,
    );
    const hold = (person: string | null, roles: ReadonlyArray<string>) =>
      store.setRoles(orgId, { space: "freelancers", person, roles, by: "rhea" });
    const asks = (change: "give_role" | "take_role", role: string) =>
      Effect.map(
        build.propose(rhea, "freelancers", { do: change, role, person: "zoya" }),
        (one) => one.detail,
      );
    // With nothing else there, the role's own words say it.
    assert.strictEqual(
      yield* asks("give_role", "phones"),
      "Freelancers: sees name and phone on all of them. Can only look. Can't see 1 detail.",
    );
    yield* hold(null, ["team"]);
    assert.strictEqual(yield* asks("give_role", "phones"), "Zoya will see “phone” on freelancers.");
    assert.strictEqual(
      yield* asks("give_role", "names"),
      "It adds nothing to what they can see and do already.",
    );
    yield* hold("zoya", ["phones", "names"]);
    assert.strictEqual(
      yield* asks("take_role", "phones"),
      "Zoya will no longer see “phone” on freelancers.\nWhat they added stays.",
    );
    assert.strictEqual(
      yield* asks("take_role", "names"),
      "Nothing changes in what they see and do: another role gives them the same.\nWhat they added stays.",
    );
  }).pipe(Effect.provide(layer)),
);

const LOANS = `space: loans
name: Camera kit
kinds:
  loans:
    title: what
    fields:
      what: {type: text, need: true}
      who: {type: person, need: true}
      back: {type: date}
    stages: {out: {}, home: {}}
    moves:
      return: {from: [out], to: home}
    done: "stage = 'home'"
    waits: {on: who, by: back, say: Return it}
screens:
  home:
    all: {list: loans, show: [what, who, back]}
examples:
  - say: A lens is lent and comes back.
    today: 2026-12-22
    people: {zoya: owner}
    steps:
      - {add: loans, as: one, with: {what: Lens, who: zoya, back: 2026-12-24}}
      - {expect: {one.done: false}}
      - {move: one, by: return}
      - {expect: {one.done: true}}
`;
it.effect("whoever pauses, archives or changes a Space is told whose reminders stop", () =>
  Effect.gen(function* () {
    const { engine, build, saidBy, putLive, publishBody, done } = yield* started;
    yield* publishBody("loans", LOANS);
    const lend = (what: string, back?: string) =>
      done("rhea", {
        do: "add",
        kind: "loans",
        with: { what, who: "zoya", ...(back === undefined ? {} : { back }) },
      });
    yield* lend("Tripod", "1970-01-03");
    yield* lend("Lens", "1969-12-20");
    const [light] = yield* lend("Light", "1970-01-09");
    // With no day yet nobody is asked for it.
    yield* lend("Someday");
    const ask = (action: "pause" | "archive") => build.propose(rhea, "loans", { do: action });
    const all = "3 open things: Lens, Tripod and Light.";

    // Only the owner hears, before the tap, and the way out keeps it on.
    const pause = yield* ask("pause");
    assert.include(pause.detail, `Reminders stop for ${all}`);
    assert.strictEqual(pause.no, "Keep it running");
    assert.include((yield* ask("archive")).detail, `Reminders stop for ${all}`);
    const shown = yield* build.people(rhea, { space: "loans" });
    assert.deepEqual(shown.quiet, { count: 3, first: ["Lens", "Tripod", "Light"] });

    // A change that asks for them no more, or without a day, says so; other words don't.
    const cardOf = Effect.fnUntraced(function* (body: string) {
      const { problems } = yield* build.draftSave(rhea, { space: "loans", body });
      assert.deepEqual(problems, []);
      const report = yield* saidBy("loans");
      assert.strictEqual(report.result, "passed", JSON.stringify(report.problems));
      return (yield* build.askToPublish(rhea, "loans")).card.lines.join("\n");
    });
    const wait = "    waits: {on: who, by: back, say: Return it}\n";
    assert.include(yield* cardOf(LOANS.replace(wait, "")), `Reminders stop for ${all}`);
    assert.include(
      yield* cardOf(LOANS.replace("by: back, say", "say")),
      `Reminders stop for ${all}`,
    );
    assert.include(
      yield* cardOf(LOANS.replace("by: back, say", "by: back, while: \"what != 'Lens'\", say")),
      "Reminders stop for 1 open thing: Lens.",
    );
    // What isn't stored yet can't be worked out before it is live.
    const fresh = LOANS.replace("      back:", "      note: {type: text}\n      back:");
    assert.include(
      yield* cardOf(fresh.replace("by: back, say", 'by: back, while: "not blank(note)", say')),
      `Reminders may stop for ${all}`,
    );
    assert.notInclude(yield* cardOf(LOANS.replace("Return it", "Bring it back")), "Reminders");
    yield* putLive("loans");

    // Paused, they can still be found, and what came back meanwhile is nobody's any more.
    const asked = readSpaceWaits({ orgId, who: EVERYTHING, moment: "1970-01-01T10:00" });
    assert.lengthOf(yield* asked, 4);
    yield* engine.pause(as("rhea"), { orgId, space: "loans", paused: true });
    assert.lengthOf(yield* asked, 0, "nobody is reminded while it is paused");
    assert.strictEqual((yield* build.people(rhea, { space: "loans" })).quiet?.count, 3);
    yield* engine.pause(as("rhea"), { orgId, space: "loans", paused: false });
    yield* done("rhea", { do: "move", id: light!, by: "return" });
    assert.strictEqual((yield* build.archive(rhea, "loans")).quiet, 2);
    assert.strictEqual((yield* build.archived(rhea)).spaces[0]?.quiet, 2);
    yield* build.bringBack(rhea, { space: "loans" });
    const { notes } = yield* build.notes(rhea, { space: "loans" });
    const said = notes.map((note) => note.say);
    assert.include(said, "Paused it. Reminders stopped for 3 open things.");
    assert.include(said, "Archived it. Reminders stopped for 2 open things.");
  }).pipe(Effect.provide(layer)),
);
