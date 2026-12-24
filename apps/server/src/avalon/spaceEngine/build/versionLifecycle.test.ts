import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  AvalonChatId,
  type AvalonEngineCheckProgress,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWidgetId,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../../config.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import { ENGINE_ID } from "../checker/engineId.ts";
import { fullCheck } from "../checker/full.ts";
import { LEAVE } from "../fixtures/leave.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import type { CheckAsk, Cmd } from "../types.ts";
import { planFor, sealPlans } from "../../widgets/cardPlans.ts";
import { watchesOf } from "../triggers/lost.ts";
import { ensureTriggerTables } from "../triggers/schema.ts";
import { keptViews } from "../views/lostViews.ts";
import { makeSpaceBuild, SpaceBuildHost } from "./build.ts";
import { starterSources } from "../starters/starters.ts";
import * as Tools from "./tools.ts";
import { followPublishCards } from "./chatCard.ts";
import { sqlDrafts } from "./drafts.ts";
import { makeJoinedChecks } from "./joinedChecks.ts";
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
      status: {type: choice, of: [active, closed], need: true, start: "'active'"}
roles:
  sales:
    clients: {see: all, do: [add, edit]}
screens:
  home:
    all: {list: clients, show: [name, status]}
examples:
  - say: Lumen starts active.
    today: 2026-12-22
    me: zoya
    steps:
      - {add: clients, as: lumen, with: {name: Lumen}}
      - {edit: lumen, with: {status: closed}}
`;

const ORDERS_V1 = `space: orders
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
    do: {buttons: [add orders]}
    all: {list: orders, show: [name, total, paid, left]}
examples:
  - say: Lumen orders signs for 100 and pays 60, then the rest.
    today: 2026-12-22
    me: zoya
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

/** v2 adds a stricter rule requiring an order to be paid in full before closing. */
const ORDERS_PAID_TO_CLOSE = ORDERS_V1.replace(
  '      not_over: {say: "That is more than the order comes to.", is: "paid <= total"}\n',
  '      not_over: {say: "That is more than the order comes to.", is: "paid <= total"}\n      paid_to_close: {say: "Must be paid in full to close.", is: "stage != \'closed\' or paid = total"}\n',
).replace(
  "      - {move: signs, by: close}\n",
  "      - {refuse: {move: menus, by: close}, because: paid_to_close}\n      - {move: signs, by: close}\n",
);

/** v2 adds a packed step. */
const ORDERS_PACKED = ORDERS_V1.replace("{open: {}, closed", "{open: {}, packed: {}, closed")
  .replace(
    "      close: {from: [open], to: closed}",
    "      pack: {from: [open], to: packed}\n      close: {from: [open, packed], to: closed}",
  )
  .replace("[add, edit, close]", "[add, edit, pack, close]")
  .replace(
    "      - {move: signs, by: close}\n",
    "      - {move: signs, by: pack}\n      - {expect: {signs.done: false}}\n      - {move: signs, by: close}\n",
  );

/** Cross-Space orders requiring an active client while open. */
const LINKED_ORDERS = `space: orders
name: Orders
uses: {clients: {}}
kinds:
  orders:
    title: name
    words: {one: Order, many: Orders}
    fields:
      name: {type: text, need: true}
      client: {type: link, to: clients, need: true}
    stages: {open: {}, closed: {locks: true}}
    moves:
      close: {from: [open], to: closed}
    rules:
      active_client: {say: "The client must be active.", is: "stage != 'open' or client.status = 'active'"}
    done: "stage = 'closed'"
roles:
  sales:
    orders: {see: all, do: [add, edit, close]}
screens:
  home:
    all: {list: orders, show: [name, client]}
examples:
  - say: An open order needs an active client.
    today: 2026-12-22
    me: zoya
    steps:
      - {add: clients, as: lumen, with: {name: Lumen}}
      - {add: orders, as: signs, with: {name: Signs, client: lumen}}
      - {expect: {signs.done: false}}
      - {refuse: {edit: lumen, with: {status: closed}}, because: active_client}
      - {move: signs, by: close}
      - {expect: {signs.done: true}}
      - {edit: lumen, with: {status: closed}}
`;

/** Linked to nothing above, not even by the name of a role. */
const VISITS = `space: visits
name: Site visits
kinds:
  visits:
    title: place
    words: {one: Visit, many: Visits}
    fields:
      place: {type: text, need: true}
      floor: {type: number}
roles:
  desk:
    visits: {see: all, do: [add, edit]}
screens:
  home:
    all: {list: visits, show: [place, floor]}
examples:
  - say: A visit is written down.
    today: 2026-12-22
    me: zoya
    steps:
      - {add: visits, as: mill, with: {place: Mill, floor: 2}}
      - {expect: {mill.floor: 2}}
`;

const layer = SpaceEngine.layer.pipe(
  Layer.provideMerge(SpaceRecords.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-space-version-" })),
  Layer.provideMerge(NodeServices.layer),
);

const as = (name: string) => [
  { _tag: "person" as const, orgId, personId: AvalonPersonId.make(name) },
];
const by = (name: string, owner = true) => ({ orgId, personId: AvalonPersonId.make(name), owner });
const rhea = by("rhea");
const meera = by("meera");

const passCheck = (ask: CheckAsk, n: number): Stream.Stream<AvalonEngineCheckProgress> =>
  Stream.sync((): AvalonEngineCheckProgress => ({
    _tag: "finished",
    checkId: `pass-${n}`,
    report: {
      result: "passed",
      problems: [],
      notices: [],
      unchecked: [],
      states: 1,
      ms: 0,
      engine: ENGINE_ID,
    },
  }));

const setup = (
  customCheck?: (ask: CheckAsk, n: number) => Stream.Stream<AvalonEngineCheckProgress>,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
        ('meera', ${orgId}, 'meera', 'Meera', ${at}, 'co_owner'),
        ('dev', ${orgId}, 'dev', 'Dev', ${at}, 'member')`;
    const store = yield* SpaceRecords.SpaceRecords;
    const engine = yield* SpaceEngine.SpaceEngine;
    const scope = yield* Scope.make();
    let checks = 0;
    const drafts = yield* sqlDrafts;
    yield* ensureTriggerTables();
    const race: {
      between?: Effect.Effect<void>;
      publishing?: Effect.Effect<void>;
    } = {};
    const build = makeSpaceBuild({
      store: {
        ...store,
        publish: Effect.fnUntraced(function* (org, ask) {
          const { publishing } = race;
          delete race.publishing;
          if (publishing !== undefined) yield* publishing;
          return yield* store.publish(org, ask);
        }),
      },
      drafts: {
        ...drafts,
        save: Effect.fnUntraced(function* (draft, was) {
          const { between } = race;
          delete race.between;
          if (between !== undefined) yield* between;
          return yield* drafts.save(draft, was);
        }),
        drop: Effect.fnUntraced(function* (draft) {
          const { between } = race;
          delete race.between;
          if (between !== undefined) yield* between;
          return yield* drafts.drop(draft);
        }),
      },
      engine: ENGINE_ID,
      people: (org) => peopleIn(org).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      views: (org) => keptViews(org).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      watches: (org) => watchesOf(org).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      checks: makeJoinedChecks(scope),
      check: (ask) => {
        checks += 1;
        const n = checks;
        if (customCheck !== undefined) return customCheck(ask, n);
        return Stream.sync((): AvalonEngineCheckProgress => ({
          _tag: "finished",
          checkId: `check-${n}`,
          report: fullCheck(ask),
        }));
      },
    });
    const runCheck = Effect.fnUntraced(function* (space: string, who = rhea) {
      const last = yield* Stream.runLast(build.check(who, space));
      if (last._tag === "None" || last.value._tag !== "finished") throw new Error("no report");
      return last.value;
    });
    const publishBody = Effect.fnUntraced(function* (space: string, body: string, who = rhea) {
      const saved = yield* build.draftSave(who, { space, body });
      assert.deepEqual(saved.problems, []);
      const checked = yield* runCheck(space, who);
      assert.strictEqual(checked.report.result, "passed", JSON.stringify(checked.report.problems));
      const { card } = yield* build.askToPublish(who, space);
      yield* build.publish(who, { draftId: space, checkId: card.checkId });
      return card;
    });
    const seedLive = Effect.fnUntraced(function* (
      sources: ReadonlyArray<{
        readonly space: string;
        readonly version: number;
        readonly body: string;
      }>,
    ) {
      const { definition } = yield* store.company(orgId);
      const res = yield* store.publish(orgId, {
        sources,
        over: definition,
        checkId: "seed-check",
        by: "rhea",
      });
      assert.isTrue(res.ok, res.ok ? "" : res.say);
    });
    let reqs = 0;
    const act = (name: string, commands: ReadonlyArray<Cmd>, requestId = `req-${(reqs += 1)}`) =>
      engine.act(as(name), {
        orgId,
        requestId,
        commands,
      } as Parameters<typeof engine.act>[1]);
    return { sql, drafts, race, store, engine, build, scope, runCheck, publishBody, seedLive, act };
  });

// Bug #1 (upgrade-skips-holds): ordinary v1 -> v2 upgrade must not go live when live records
// violate v2's new rules (uses REAL fullCheck to prove fullCheck passes v1 -> v2).
it.effect("upgrade to a stricter rule refuses when a live record breaks it", () =>
  Effect.gen(function* () {
    const { build, seedLive, runCheck, act } = yield* setup();
    yield* seedLive([{ space: "orders", version: 1, body: ORDERS_V1 }]);

    // Record closed unpaid under v1 (locked!); violates v2's paid_to_close rule.
    const added = yield* act("rhea", [
      { do: "add", kind: "orders", as: "unpaid", with: { name: "Unpaid", total: 1000 } },
      { do: "move", id: "$unpaid", by: "close" },
    ]);
    assert.strictEqual(added._tag, "done");

    const saved = yield* build.draftSave(rhea, { space: "orders", body: ORDERS_PAID_TO_CLOSE });
    assert.deepEqual(saved.problems, []);
    const checked = yield* runCheck("orders");
    // Even if check passes (or if it refuses early), publishing MUST NOT put v2 live over "Unpaid".
    if (checked.report.result === "passed") {
      const { card } = yield* build.askToPublish(rhea, "orders");
      const err = yield* Effect.flip(
        build.publish(rhea, { draftId: "orders", checkId: card.checkId }),
      );
      assert.include(err.message, "Unpaid");
      assert.include(err.message, "paid in full");
    } else {
      assert.include(checked.report.problems.map((one) => one.say).join(" "), "Unpaid");
    }
    assert.strictEqual((yield* build.people(rhea, { space: "orders" })).version, 1);
  }).pipe(Effect.provide(layer)),
);

// Bug #1b (records written meanwhile during an ordinary upgrade): check passes while no records
// violate v2, then a v1-legal unpaid closed order is added before tap -> tap must refuse.
it.effect("upgrade tap refuses when a record written after check breaks v2's rules", () =>
  Effect.gen(function* () {
    const { build, seedLive, runCheck, act } = yield* setup(passCheck);
    yield* seedLive([{ space: "orders", version: 1, body: ORDERS_V1 }]);

    const saved = yield* build.draftSave(rhea, { space: "orders", body: ORDERS_PAID_TO_CLOSE });
    assert.deepEqual(saved.problems, []);
    const checked = yield* runCheck("orders");
    assert.strictEqual(checked.report.result, "passed", JSON.stringify(checked.report.problems));
    const { card } = yield* build.askToPublish(rhea, "orders");

    // Meanwhile, under v1, someone closes an unpaid order (legal in v1, breaks v2).
    const meanwhile = yield* act("rhea", [
      { do: "add", kind: "orders", as: "late", with: { name: "Meanwhile", total: 1000 } },
      { do: "move", id: "$late", by: "close" },
    ]);
    assert.strictEqual(meanwhile._tag, "done");

    const err = yield* Effect.flip(
      build.publish(rhea, { draftId: "orders", checkId: card.checkId }),
    );
    assert.include(err.message, "Meanwhile");
    assert.strictEqual((yield* build.people(rhea, { space: "orders" })).version, 1);
  }).pipe(Effect.provide(layer)),
);

// Bug #2 (bringback-was-includes-away): bringing back an archived Space must check its rules
// against current records, catching cross-Space edits made while it was archived.
it.effect("bringBack refuses when a linked Space changed while archived and broke a rule", () =>
  Effect.gen(function* () {
    const { build, seedLive, act } = yield* setup(passCheck);
    yield* seedLive([
      { space: "clients", version: 1, body: CLIENTS },
      { space: "orders", version: 1, body: LINKED_ORDERS },
    ]);

    const made = yield* act("rhea", [
      { do: "add", kind: "clients", as: "lumen", with: { name: "Lumen" } },
      { do: "add", kind: "orders", as: "signs", with: { name: "Signs", client: "$lumen" } },
    ]);
    if (made._tag !== "done") throw new Error(`expected done, got ${made._tag}`);
    const lumenId = made.wrote.find((one) => one.as === "lumen")!.id;

    // Archive orders; now closing Lumen is allowed because orders isn't live.
    yield* build.archive(rhea, "orders");
    const closed = yield* act("rhea", [{ do: "edit", id: lumenId, with: { status: "closed" } }]);
    assert.strictEqual(closed._tag, "done");

    // Bringing orders back must refuse because open order "Signs" now violates active_client.
    const err = yield* Effect.flip(build.bringBack(rhea, { space: "orders" }));
    assert.include(err.message, "Signs");
    assert.include(err.message, "active");
    assert.isTrue(
      (yield* build.archived(rhea)).spaces.some((one) => one.space === "orders"),
      "orders must remain archived",
    );
  }).pipe(Effect.provide(layer)),
);

// Bug #3 (tap-marks-before-publish): a failed store.publish must not leave the publish card
// marked tapped and hidden on an unpublished draft.
it.effect(
  "failed publish tap keeps the card visible so the owner can retry after fixing records",
  () =>
    Effect.gen(function* () {
      const { build, seedLive, publishBody, runCheck, act } = yield* setup(passCheck);
      yield* seedLive([{ space: "orders", version: 1, body: ORDERS_V1 }]);
      yield* publishBody("orders", ORDERS_PACKED);

      const made = yield* act("rhea", [
        { do: "add", kind: "orders", as: "menus", with: { name: "Menus", total: 5000 } },
      ]);
      if (made._tag !== "done") throw new Error(`expected done, got ${made._tag}`);
      const menusId = made.wrote[0]!.id;

      yield* build.goBack(rhea, { space: "orders", version: 1 });
      assert.strictEqual((yield* runCheck("orders")).report.result, "passed");
      const { card } = yield* build.askToPublish(rhea, "orders");

      // Meanwhile someone packs Menus, so going back to v1 fails at tap time.
      assert.strictEqual(
        (yield* act("rhea", [{ do: "move", id: menusId, by: "pack" }]))._tag,
        "done",
      );
      const failed = yield* Effect.flip(
        build.publish(rhea, { draftId: "orders", checkId: card.checkId }),
      );
      assert.include(failed.message, "Menus");

      // The draft is NOT live, so its card must still be shown (not hidden as already tapped).
      const afterFail = yield* build.draft(rhea, "orders");
      assert.isNotNull(afterFail.card, "publish card disappeared after a refused publish");
      assert.strictEqual(afterFail.card?.checkId, card.checkId);

      // Once Menus is closed, tapping the same card succeeds.
      assert.strictEqual(
        (yield* act("rhea", [{ do: "move", id: menusId, by: "close" }]))._tag,
        "done",
      );
      const live = yield* build.publish(rhea, { draftId: "orders", checkId: card.checkId });
      assert.strictEqual(live.version, 3);
    }).pipe(Effect.provide(layer)),
);

// Bug #4 (stale-check-overwrites): a slower background check started against an older company
// definition must not overwrite a newer passing check or wipe its active publish card.
it.effect("a slow stale check does not overwrite a newer check or wipe its publish card", () =>
  Effect.gen(function* () {
    const releaseSlow = yield* Deferred.make<void>();
    const slowStarted = yield* Deferred.make<void>();
    const { build, publishBody, runCheck } = yield* setup((ask, n) => {
      if (n === 1) {
        // First check (on orders against def=0): pauses until released.
        return Stream.unwrap(
          Effect.gen(function* () {
            yield* Deferred.succeed(slowStarted, undefined);
            yield* Deferred.await(releaseSlow);
            const finished: AvalonEngineCheckProgress = {
              _tag: "finished",
              checkId: "check-stale",
              report: {
                result: "passed",
                problems: [],
                notices: [],
                unchecked: [],
                states: 1,
                ms: 0,
                engine: ENGINE_ID,
              },
            };
            return Stream.make(finished);
          }),
        );
      }
      return passCheck(ask, n);
    });

    // Draft orders at rev=1 while def=0 and start slow check #1.
    yield* build.draftSave(rhea, { space: "orders", body: ORDERS_V1 });
    const slowFiber = yield* Stream.runLast(build.check(rhea, "orders")).pipe(Effect.forkChild);
    yield* Deferred.await(slowStarted);

    // Second owner publishes Clients (bumps def from 0 -> 1).
    yield* publishBody("clients", CLIENTS, meera);

    // Run fresh check #2 on orders (rev=1, def=1) and ask to publish.
    const fresh = yield* runCheck("orders");
    assert.strictEqual(fresh.report.result, "passed");
    const { card } = yield* build.askToPublish(rhea, "orders");
    assert.isNotNull((yield* build.draft(rhea, "orders")).card);

    // Now slow check #1 (def=0) finishes!
    yield* Deferred.succeed(releaseSlow, undefined);
    yield* Fiber.join(slowFiber);

    // Fresh report and publish card must still be intact, and tapping must publish!
    const view = yield* build.draft(rhea, "orders");
    assert.isDefined(view.report, "stale check wiped the newer passing report");
    assert.isNotNull(view.card, "stale check wiped the active publish card");
    yield* build.publish(rhea, { draftId: "orders", checkId: card.checkId });
    assert.strictEqual((yield* build.people(rhea, { space: "orders" })).version, 1);
  }).pipe(Effect.provide(layer)),
);

it.effect("a slow stale beside-draft check does not overwrite a newer check or card", () =>
  Effect.gen(function* () {
    const releaseSlow = yield* Deferred.make<void>();
    const slowStarted = yield* Deferred.make<void>();
    const { build, runCheck } = yield* setup((ask, n) => {
      if (n === 1) {
        return Stream.unwrap(
          Effect.gen(function* () {
            yield* Deferred.succeed(slowStarted, undefined);
            yield* Deferred.await(releaseSlow);
            const finished: AvalonEngineCheckProgress = {
              _tag: "finished",
              checkId: "check-stale-beside",
              report: {
                result: "passed",
                problems: [],
                notices: [],
                unchecked: [],
                states: 1,
                ms: 0,
                engine: ENGINE_ID,
              },
            };
            return Stream.make(finished);
          }),
        );
      }
      return passCheck(ask, n);
    });

    // Draft clients@1 and orders@1 (uses clients); start slow check #1 with beside=["clients@1"].
    yield* build.draftSave(rhea, { space: "clients", body: CLIENTS });
    yield* build.draftSave(rhea, { space: "orders", body: LINKED_ORDERS });
    const slowFiber = yield* Stream.runLast(build.check(rhea, "orders")).pipe(Effect.forkChild);
    yield* Deferred.await(slowStarted);

    // Edit clients draft (clients@1 -> clients@2) without publishing (def stays 0).
    yield* build.draftSave(rhea, { space: "clients", body: `${CLIENTS}\n` });

    // Run fresh check #2 on orders@1 with beside=["clients@2"] and ask to publish.
    assert.strictEqual((yield* runCheck("orders")).report.result, "passed");
    yield* build.askToPublish(rhea, "orders");
    assert.isNotNull((yield* build.draft(rhea, "orders")).card);

    // Slow check #1 (beside=["clients@1"]) finishes after check #2.
    yield* Deferred.succeed(releaseSlow, undefined);
    yield* Fiber.join(slowFiber);

    const view = yield* build.draft(rhea, "orders");
    assert.isDefined(view.report, "stale beside check wiped the newer passing report");
    assert.isNotNull(view.card, "stale beside check wiped the active publish card");
  }).pipe(Effect.provide(layer)),
);

// Bug #5 (pause-before-dedupe): retrying an already-committed requestId after a Space is paused
// must return the committed result (not a pause refusal that causes clients to double-apply).
it.effect("retrying a committed requestId after pause returns done instead of refused", () =>
  Effect.gen(function* () {
    const { engine, seedLive, act } = yield* setup(passCheck);
    yield* seedLive([{ space: "orders", version: 1, body: ORDERS_V1 }]);

    const added = yield* act("rhea", [
      { do: "add", kind: "orders", as: "signs", with: { name: "Signs", total: 10000 } },
    ]);
    if (added._tag !== "done") throw new Error(`expected done, got ${added._tag}`);
    const orderId = added.wrote[0]!.id;

    // Device 1 records a payment under reqId "pay-1"; server commits, reply lost on wire.
    const payCmd: ReadonlyArray<Cmd> = [
      { do: "add", kind: "payments", with: { ref: "P1", order: orderId, amount: 4000 } },
    ];
    const first = yield* act("rhea", payCmd, "pay-1");
    assert.strictEqual(first._tag, "done");

    // Owner pauses Orders before Device 1 retries.
    yield* engine.pause(as("rhea"), { orgId, space: "orders", paused: true });

    // Device 1 retries "pay-1": must receive done (idempotent), NOT refused!
    const retry = yield* act("rhea", payCmd, "pay-1");
    assert.strictEqual(retry._tag, "done", JSON.stringify(retry));

    // Meanwhile a brand-new request while paused is still refused with the Space's name.
    const freshWhilePaused = yield* act(
      "rhea",
      [{ do: "add", kind: "payments", with: { ref: "P2", order: orderId, amount: 1000 } }],
      "pay-2",
    );
    if (freshWhilePaused._tag !== "refused")
      throw new Error(`expected refused, got ${freshWhilePaused._tag}`);
    assert.include(freshWhilePaused.say, "Orders is paused");
  }).pipe(Effect.provide(layer)),
);

// Clean-design confirmation: two offline devices editing the same record rev clash cleanly,
// and a stale publish tap after a second owner publishes changes nothing.
it.effect("two offline devices clash on stale rev and a stale publish tap changes nothing", () =>
  Effect.gen(function* () {
    const { store, build, seedLive, publishBody, runCheck, act } = yield* setup(passCheck);
    yield* seedLive([{ space: "orders", version: 1, body: ORDERS_V1 }]);

    const added = yield* act("rhea", [
      { do: "add", kind: "orders", with: { name: "Signs", total: 10000 } },
    ]);
    if (added._tag !== "done") throw new Error(`expected done, got ${added._tag}`);
    const orderId = added.wrote[0]!.id;
    const rev1 = added.wrote[0]!.rev;

    // Both devices captured rev1 offline; device 1 arrives first, device 2 arrives late.
    const d1 = yield* act(
      "rhea",
      [{ do: "edit", id: orderId, rev: rev1, with: { name: "Device 1" } }],
      "dev-1",
    );
    assert.strictEqual(d1._tag, "done");
    const d2 = yield* act(
      "rhea",
      [{ do: "edit", id: orderId, rev: rev1, with: { name: "Device 2" } }],
      "dev-2",
    );
    if (d2._tag !== "refused") throw new Error(`expected refused, got ${d2._tag}`);
    assert.include(d2.say, "changed this since you opened it");
    const row = yield* store.record(orgId, { id: "rhea", owner: true, roles: [] }, orderId);
    assert.strictEqual(row?.cells.name, "Device 1");

    // Rhea checks & asks to publish PACKED; Meera publishes Clients first -> Rhea's tap is stale.
    yield* build.draftSave(rhea, { space: "orders", body: ORDERS_PACKED });
    assert.strictEqual((yield* runCheck("orders")).report.result, "passed");
    const { card } = yield* build.askToPublish(rhea, "orders");
    yield* publishBody("clients", CLIENTS, meera);
    const stale = yield* Effect.flip(
      build.publish(rhea, { draftId: "orders", checkId: card.checkId }),
    );
    assert.include(stale.message, "being checked again");
    assert.strictEqual((yield* build.people(rhea, { space: "orders" })).version, 1);
  }).pipe(Effect.provide(layer)),
);

// Concurrent two-owner publish race, offline retry across version swap, and pause privacy.
it.effect(
  "concurrent owner taps publish once, retries survive swap, and pause hides unknown records",
  () =>
    Effect.gen(function* () {
      const { store, engine, build, publishBody, runCheck, act } = yield* setup(passCheck);
      yield* build.draftSave(rhea, { space: "orders", body: ORDERS_V1 });
      assert.strictEqual((yield* runCheck("orders")).report.result, "passed");
      const { card } = yield* build.askToPublish(rhea, "orders");

      // Rhea and Meera tap the final publish card concurrently -> strictly one version 1.
      const [a, b] = yield* Effect.all(
        [
          Effect.exit(build.publish(rhea, { draftId: "orders", checkId: card.checkId })),
          Effect.exit(build.publish(meera, { draftId: "orders", checkId: card.checkId })),
        ],
        { concurrency: "unbounded" },
      );
      assert.isTrue(a._tag === "Success" && b._tag === "Success");
      const versions = yield* store.versions(orgId, "orders");
      assert.lengthOf(versions, 1);
      assert.strictEqual(versions[0]!.version, 1);

      // Offline retry with same requestId after a version swap (v1 -> v2) returns done once.
      const added = yield* act("rhea", [
        { do: "add", kind: "orders", with: { name: "Signs", total: 10000 } },
      ]);
      if (added._tag !== "done") throw new Error(`expected done, got ${added._tag}`);
      const orderId = added.wrote[0]!.id;
      const payCmd: ReadonlyArray<Cmd> = [
        { do: "add", kind: "payments", with: { ref: "SwapPay", order: orderId, amount: 2500 } },
      ];
      assert.strictEqual((yield* act("rhea", payCmd, "swap-pay-1"))._tag, "done");
      yield* publishBody("orders", ORDERS_PACKED);
      const retryAfterSwap = yield* act("rhea", payCmd, "swap-pay-1");
      assert.strictEqual(retryAfterSwap._tag, "done");
      const received = yield* store.figure(
        orgId,
        { id: "rhea", owner: true, roles: [] },
        { name: "orders__received" },
      );
      assert.strictEqual(received?.value, 2500);

      // Dev (no role in Orders) editing a record while Orders is paused must not learn it is paused.
      yield* engine.pause(as("rhea"), { orgId, space: "orders", paused: true });
      const blind = yield* act("dev", [{ do: "edit", id: orderId, with: { name: "Probe" } }]);
      if (blind._tag !== "refused") throw new Error(`expected refused, got ${blind._tag}`);
      assert.strictEqual(blind.say, "Not found.");
    }).pipe(Effect.provide(layer)),
);

it.effect("what two people save on one draft at the same moment is all kept, or refused", () =>
  Effect.gen(function* () {
    const { race, build, runCheck } = yield* setup(passCheck);
    yield* build.draftSave(rhea, { space: "orders", body: ORDERS_V1 });
    yield* runCheck("orders");
    // A change of words made meanwhile is never written over.
    race.between = build
      .patch(meera, { space: "orders", set: { name: "Meera's orders" } })
      .pipe(Effect.asVoid, Effect.orDie);
    const lost = yield* Effect.flip(
      build.patch(rhea, { space: "orders", set: { name: "Rhea's orders" } }),
    );
    assert.include(lost.message, "at rev 2");
    // Nor is another person's draft, by someone who never read it.
    const blind = yield* Effect.flip(build.draftSave(rhea, { space: "orders", body: ORDERS_V1 }));
    assert.include(blind.message, "Someone else");
    assert.include((yield* build.draft(rhea, "orders")).body, "Meera's orders");

    // Sent again because the answer never came, a save is the one already made.
    const mine = { space: "orders", body: ORDERS_V1, rev: 2 };
    const first = yield* build.draftSave(rhea, mine);
    assert.strictEqual((yield* build.draftSave(rhea, mine)).rev, first.rev);

    // Two owners tap the card together: one version, and both are told it is live.
    yield* runCheck("orders");
    const { card } = yield* build.askToPublish(rhea, "orders");
    const tapLast = (who: typeof rhea) =>
      build.publish(who, { draftId: "orders", checkId: card.checkId });
    race.publishing = tapLast(meera).pipe(Effect.asVoid, Effect.orDie);
    assert.strictEqual((yield* tapLast(rhea)).version, 1);
  }).pipe(Effect.provide(layer)),
);

it.effect("an open publish card closes by itself however its draft moves on or goes live", () =>
  Effect.gen(function* () {
    const { build, sql, runCheck, seedLive } = yield* setup();
    const closed = yield* Queue.unbounded<readonly [string, string | undefined]>();
    yield* sql`PRAGMA foreign_keys = OFF`;
    const post = Effect.fnUntraced(function* (id: string, space = "orders") {
      yield* runCheck(space);
      const { card } = yield* build.askToPublish(rhea, space);
      const chatId = AvalonChatId.make("chat");
      yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
          revision, state_json, awaiting_json, updated_at)
        VALUES (${id}, ${orgId}, ${chatId}, ${id}, 'native', 'choice', 1, '{}', '[]', ${at})`;
      const plan = { kind: "space_publish" as const, draftId: space, checkId: card.checkId };
      yield* sealPlans({
        orgId,
        chatId,
        widgetId: AvalonWidgetId.make(id),
        now: 0,
        plans: [{ optionId: "option-1", plan }],
      });
      return card;
    });
    yield* build.draftSave(rhea, { space: "orders", body: ORDERS_V1 });
    yield* post("edited");
    yield* followPublishCards(orgId, {
      closeReplaced: ({ widgetId, outcome }) =>
        sql`UPDATE avalon_widgets SET closed_at = ${at} WHERE widget_id = ${widgetId}`.pipe(
          Effect.andThen(Queue.offer(closed, [widgetId, outcome?.text] as const)),
          Effect.orDie,
        ),
      reviseChoice: () => Effect.die("no card here reads differently"),
    }).pipe(Effect.provideService(SpaceBuildHost, build), Effect.forkChild);

    yield* build.draftSave(rhea, { space: "orders", body: `${ORDERS_V1}# Again.\n` });
    assert.deepEqual(yield* Queue.take(closed), [
      "edited",
      "Its draft changed after this card. Open the draft under Spaces to check it again.",
    ]);

    // Published from its own page, not from this card.
    const { checkId } = yield* post("live");
    yield* build.publish(rhea, { draftId: "orders", checkId });
    assert.deepEqual(yield* Queue.take(closed), ["live", "Published from its draft."]);

    yield* build.draftSave(rhea, { space: "orders", body: ORDERS_PACKED });
    yield* post("dropped");
    yield* build.discard(rhea, { space: "orders" });
    assert.deepEqual(yield* Queue.take(closed), ["dropped", "The draft was discarded."]);

    // Something it works with goes live and leaves no room for it, so it can't be published.
    yield* build.draftSave(rhea, { space: "visits", body: VISITS });
    yield* post("behind", "visits");
    const live = yield* build.store.company(orgId);
    yield* seedLive([
      ...live.sources,
      {
        space: "bookings",
        version: 1,
        body: VISITS.replace("space: visits", "space: bookings"),
      },
    ]);
    assert.deepEqual(yield* Queue.take(closed), [
      "behind",
      "Another Space changed after this card. Open the draft under Spaces to check it again.",
    ]);
    assert.strictEqual(yield* Queue.size(closed), 0);
  }).pipe(Effect.provide(layer)),
);

it.effect("a waiting card outlives another Space going live, checked again only when linked", () =>
  Effect.gen(function* () {
    const release = yield* Deferred.make<void>();
    const again = yield* Deferred.make<void>();
    let isSlow = false;
    let isFailing = false;
    let asked = 0;
    const { build, drafts, publishBody, runCheck } = yield* setup((ask, n) => {
      asked = n;
      if (isFailing && ask.sources.some((one) => one.space === "orders"))
        return passCheck(ask, n).pipe(
          Stream.map((step) =>
            step._tag === "finished"
              ? { ...step, report: { ...step.report, result: "failed" as const } }
              : step,
          ),
        );
      return isSlow
        ? Stream.unwrap(
            Deferred.succeed(again, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.as(passCheck(ask, n)),
            ),
          )
        : passCheck(ask, n);
    });
    yield* publishBody("clients", CLIENTS);
    yield* build.draftSave(rhea, { space: "orders", body: LINKED_ORDERS });
    yield* runCheck("orders");
    const { card } = yield* build.askToPublish(rhea, "orders");
    const tap = build.publish(rhea, { draftId: "orders", checkId: card.checkId });

    // Nothing in Visits reaches Orders or its clients, so the check still says what would go live.
    yield* publishBody("visits", VISITS);
    const before = asked;
    assert.strictEqual((yield* build.draft(rhea, "orders")).card?.checkId, card.checkId);
    assert.deepEqual(yield* build.waiting(orgId), []);

    // A new version of Clients can change what an order may do.
    yield* publishBody("clients", `${CLIENTS}# Again.\n`);
    assert.strictEqual(asked, before + 1);
    assert.strictEqual(yield* build.cardStands(orgId, "orders", card.checkId), "waiting");
    isSlow = true;
    const rechecked = yield* build.recheck(orgId, "orders").pipe(Effect.forkChild);
    yield* Deferred.await(again);
    assert.include((yield* Effect.flip(tap)).message, "being checked again");
    yield* Deferred.succeed(release, undefined);
    yield* Fiber.join(rechecked);
    // It says the same, so it is the card already in the chat that answers. One that no longer
    // passes says another Space changed.
    const { asked: waiting } = (yield* drafts.get(orgId, "orders"))!;
    assert.strictEqual((yield* build.draft(rhea, "orders")).card?.checkId, card.checkId);
    assert.isTrue((yield* drafts.get(orgId, "orders"))?.check?.checkId !== card.checkId);
    assert.isUndefined(waiting?.lost);
    isFailing = true;
    yield* publishBody("clients", `${CLIENTS}# Once more.\n`);
    yield* build.recheck(orgId, "orders");
    assert.strictEqual(yield* build.cardStands(orgId, "orders", card.checkId), "overtaken");
    isFailing = false;
    yield* publishBody("clients", `${CLIENTS}# Put right.\n`);
    yield* runCheck("orders");
    const { card: next } = yield* build.askToPublish(rhea, "orders");
    assert.strictEqual(
      (yield* build.publish(rhea, { draftId: "orders", checkId: next.checkId })).version,
      1,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a discarded draft is gone for good, and only that", () =>
  Effect.gen(function* () {
    const release = yield* Deferred.make<void>();
    const started = yield* Deferred.make<void>();
    let isSlow = false;
    const { act, build, drafts, publishBody, race, runCheck, store } = yield* setup((ask, n) =>
      isSlow
        ? Stream.unwrap(
            Effect.as(
              Effect.andThen(Deferred.succeed(started, undefined), Deferred.await(release)),
              passCheck(ask, n),
            ),
          )
        : passCheck(ask, n),
    );
    yield* publishBody("orders", ORDERS_V1);
    yield* act("rhea", [{ do: "add", kind: "orders", with: { name: "Signs", total: 100 } }]);
    const before = yield* store.company(orgId);

    // Nobody loses words they saved meanwhile, or a draft that isn't theirs, unread.
    yield* build.draftSave(rhea, { space: "orders", body: ORDERS_PACKED });
    const mine = yield* build.draft(rhea, "orders");
    race.between = build
      .patch(meera, { space: "orders", set: { name: "Meera's orders" } })
      .pipe(Effect.asVoid, Effect.orDie);
    yield* Effect.flip(build.discard(rhea, { space: "orders", rev: mine.rev }));
    yield* Effect.flip(build.discard(rhea, { space: "orders" }));
    const theirs = yield* build.draft(rhea, "orders");
    assert.include(theirs.body, "Meera's orders");
    yield* Effect.flip(build.discard(by("dev", false), { space: "orders", rev: theirs.rev }));

    // Another made while its check still runs is not what that check passed.
    isSlow = true;
    const slow = yield* runCheck("orders").pipe(Effect.forkChild);
    yield* Deferred.await(started);
    yield* build.discard(rhea, { space: "orders", rev: theirs.rev });
    assert.strictEqual((yield* Effect.flip(build.draft(rhea, "orders"))).reason, "not_found");
    const after = yield* store.company(orgId);
    assert.deepEqual([after.definition, after.sources], [before.definition, before.sources]);
    assert.strictEqual(
      yield* build.store
        .list(orgId, { id: "rhea", owner: true, roles: [] }, { kind: "orders", size: 1 })
        .pipe(Effect.map((one) => one?.count)),
      1,
    );
    yield* TestClock.adjust("1 second");
    while ((yield* drafts.get(orgId, "orders"))?.rev !== theirs.rev)
      yield* build.draftSave(rhea, { space: "orders", body: ORDERS_PAID_TO_CLOSE });
    yield* Deferred.succeed(release, undefined);
    yield* Fiber.join(slow);
    assert.isUndefined((yield* build.draft(rhea, "orders")).report);
    // What is live already is no draft.
    yield* build.discard(rhea, { space: "orders" });
    yield* Effect.flip(build.discard(rhea, { space: "orders" }));
  }).pipe(Effect.provide(layer)),
);

it.effect("what came along with a ready-made Space goes when nothing left needs it", () =>
  Effect.gen(function* () {
    const { build, drafts } = yield* setup(passCheck);
    const left = Effect.map(drafts.all(orgId), (all) => all.map((one) => one.space));
    yield* build.startReady(rhea, "invoices");
    const alone = yield* left;
    assert.include(alone, "clients");
    yield* build.startReady(rhea, "projects");
    // Invoices can't be read without it, so it only stops being anyone's own.
    yield* build.discard(rhea, { space: "projects" });
    assert.sameMembers(yield* left, alone);
    assert.isEmpty((yield* build.draft(rhea, "invoices")).problems);
    assert.deepEqual(
      (yield* build.drafts(rhea)).map((one) => one.space),
      ["invoices"],
    );
    yield* build.discard(rhea, { space: "invoices" });
    assert.isEmpty(yield* left);
  }).pipe(Effect.provide(layer)),
);

const HIRING = `space: hiring
name: Hiring
kinds:
  roles:
    fields: {name: {type: text, need: true}}
  candidates:
    title: name
    fields:
      name: {type: text, need: true}
      pay: {type: money, words: Pay offered}
      notes: {type: text}
    stages: {applied: {}, hired: {}}
    moves:
      hire: {from: [applied], to: hired}
roles:
  viewer:
    roles: {see: all, do: []}
    candidates: {see: all, show: [name, stage], do: []}
  manager:
    roles: {see: all, do: [add, edit]}
    candidates: {see: all, do: [add, edit, hire]}
`;

it.effect("a publish card says when a wait can ask nobody", () =>
  Effect.gen(function* () {
    const { sql, build, runCheck } = yield* setup(passCheck);
    yield* build.draftSave(rhea, { space: "leave", body: LEAVE });
    yield* runCheck("leave");
    const gives = [{ role: "approver", person: "dev" }];
    const { card } = yield* build.askToPublish(rhea, "leave", gives);
    assert.include(
      card.lines,
      "If everyone asked about requests is left out of one, nobody is asked about it.",
    );
    // Two people of one name are still two who can be asked.
    yield* sql`UPDATE avalon_people SET display_name = 'Rhea' WHERE person_id = 'meera'`;
    const alike = yield* build.askToPublish(rhea, "leave", []);
    assert.notInclude(alike.card.lines.join(" "), "Only Rhea");
    yield* sql`UPDATE avalon_people SET removed_at = ${at} WHERE person_id <> 'rhea'`;
    const { brief } = yield* build.askToPublish(rhea, "leave", []);
    assert.include(
      brief,
      "Only Rhea can be asked about requests, so nobody is asked about one that leaves them out.",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a publish card names the watches a change switches off", () =>
  Effect.gen(function* () {
    const { sql, build, runCheck, publishBody } = yield* setup(passCheck);
    const body = HIRING.concat(
      "figures: {waiting: \"count(candidates where stage = 'applied')\"}\n",
    );
    yield* publishBody("hiring", body);
    const watch = (id: string, name: string, when: string) =>
      sql`INSERT INTO avalon_engine_triggers (org_id, trigger_id, space, name, when_json,
          action_json, made_by, state, cursor_seq, started_at, created_at, updated_at)
        VALUES (${orgId}, ${id}, 'hiring', ${name}, ${when}, '{}', 'rhea', 'active', 0, 0, 0, 0)`;
    yield* watch(
      "a",
      "Many waiting",
      '{"_tag":"figure","figure":"waiting","side":"above","threshold":3}',
    );
    yield* watch("b", "Somebody new", '{"_tag":"added","kind":"candidates"}');
    yield* build.draftSave(rhea, { space: "hiring", body: HIRING });
    yield* runCheck("hiring");
    const { card, brief } = yield* build.askToPublish(rhea, "hiring");
    assert.include(card.lines, "Switches off “Many waiting”: what it watches goes.");
    assert.include(brief, "Switches off 1 automation: what it watches goes.");
    assert.notInclude(card.lines.join(" "), "Somebody new");
  }).pipe(Effect.provide(layer)),
);

it.effect("a publish card counts the saved views it breaks, and says no more of them", () =>
  Effect.gen(function* () {
    const { sql, build, runCheck, publishBody } = yield* setup(passCheck);
    const body = HIRING.concat("screens:\n  home:\n    all: {list: candidates, show: [name]}\n");
    yield* publishBody("hiring", body);
    const keep = (id: string, owner: string, spec: string) =>
      sql`INSERT INTO avalon_engine_saved_views (org_id, view_id, space, screen, block, owner_id,
          shared, name, spec, updated_at)
        VALUES (${orgId}, ${id}, 'hiring', 'home', 'home.all', ${owner}, 0,
          'Private words', ${spec}, 0)`;
    yield* keep("sorted", "dev", '{"sort":{"name":"notes","down":true}}');
    yield* keep("other", "dev", '{"sort":{"name":"name","down":true}}');
    yield* sql`UPDATE avalon_people SET removed_at = ${at} WHERE person_id = 'meera'`;
    yield* keep("left", "meera", '{"filters":[{"name":"notes","contains":"x"}]}');
    yield* build.draftSave(rhea, {
      space: "hiring",
      body: body.replace("      notes: {type: text}\n", ""),
    });
    yield* runCheck("hiring");
    const { card } = yield* build.askToPublish(rhea, "hiring");
    const { lines } = card;
    assert.include(lines, "1 saved view uses something this removes, so it goes too.");
    assert.notInclude(lines.join(" "), "Private words");
    yield* keep("filtered", "dev", '{"filters":[{"name":"notes","contains":"x"}]}');
    const again = yield* build.askToPublish(rhea, "hiring");
    assert.include(again.brief, "2 saved views use something this removes, so they go too.");
  }).pipe(Effect.provide(layer)),
);

it.effect("one owner's tap publishes a Space and gives its roles, together or not at all", () =>
  Effect.gen(function* () {
    const { sql, store, build, runCheck, race } = yield* setup(passCheck);
    const opens = (person: string) =>
      Effect.map(store.who(orgId, { id: person, owner: false }), ({ roles }) =>
        roles.some((role) => role.startsWith("hiring/")),
      );
    yield* build.draftSave(rhea, { space: "hiring", body: HIRING });
    yield* runCheck("hiring");
    const { card: alone } = yield* build.askToPublish(rhea, "hiring");
    assert.deepStrictEqual(alone.lines, ["Only owners can open it until you share it."]);
    const gives = [
      { role: "viewer", person: null },
      { role: "manager", person: "dev" },
    ];
    const { card } = yield* build.askToPublish(rhea, "hiring", gives);
    assert.deepStrictEqual(card.lines, [
      "Everyone but Dev, now and later, will see all roles and candidates. Can't see pay offered and notes on candidates.",
      "Dev will see all roles and candidates and can add and edit roles and add, edit and choose “Hire” on candidates.",
    ]);
    // Asked again from the draft's page, it is the same card.
    assert.strictEqual((yield* build.askToPublish(rhea, "hiring")).card.checkId, card.checkId);

    // The card that gave nobody anything can't stand in for the one that does.
    const tap = (who: typeof rhea, checkId = card.checkId) =>
      build.publish(who, { draftId: "hiring", checkId });
    yield* Effect.flip(tap(rhea, alone.checkId));
    yield* Effect.flip(tap(by("dev", false)));
    assert.lengthOf((yield* store.company(orgId)).sources, 0);

    // Dev leaves just before the tap: nothing goes live and nobody was given anything.
    const leaves = (removed: string | null) =>
      sql`UPDATE avalon_people SET removed_at = ${removed} WHERE person_id = 'dev'`;
    race.publishing = leaves(at).pipe(Effect.asVoid, Effect.orDie);
    const gone = yield* Effect.flip(tap(rhea));
    assert.include(gone.message, "has left");
    assert.lengthOf((yield* store.company(orgId)).sources, 0);
    assert.lengthOf(yield* store.held(orgId), 0);
    yield* leaves(null);

    const live = yield* tap(rhea);
    assert.isUndefined(live.asks, "who should have it was answered already");
    assert.isTrue(yield* opens("dev"));
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('zoya', ${orgId}, 'zoya', 'Zoya', ${at}, 'member')`;
    assert.isTrue(yield* opens("zoya"), "whoever joins later has it too");
  }).pipe(Effect.provide(layer)),
);

/** Tasks a company wrote itself: nothing ours reads is in it. */
const OWN_TASKS = `space: tasks
name: Our jobs
kinds:
  tasks:
    title: name
    words: {one: Job, many: Jobs}
    fields:
      name: {type: text, need: true}
    stages: {open: {}, done: {}}
    moves:
      finish: {from: [open], to: done}
    done: "stage = 'done'"
roles:
  crew:
    tasks: {see: all, do: [add, edit, finish]}
screens:
  home:
    all: {list: tasks, show: [name]}
`;

/** Ours, changed: everything the others read of it is still there. */
const OWN_DEALS = starterSources()
  .find((one) => one.space === "deals")!
  .body.replace("name: Deals\n", "name: Our bids\n");

/** Invoices asked for alone, over a company with nothing in it. */
const invoicesAlone = Effect.gen(function* () {
  const all = yield* setup(passCheck);
  const { build, runCheck, store } = all;
  const turn = {
    build,
    orgId,
    asker: { ...rhea, home: "INR" },
    own: true,
    wakeupId: "w",
    woken: false,
  };
  const askFor = Effect.fnUntraced(function* (space: string) {
    const drafted = yield* Tools.draftSpace(turn, { space, ready: true });
    assert.deepEqual(drafted.problems, []);
    const { checkId } = yield* runCheck(space);
    // One that sleeps was proven with the rest, so its card is there at once.
    const isAsleep = (yield* store.company(orgId)).asleep.has(space);
    assert.strictEqual(checkId.startsWith("asleep-"), isAsleep);
    return (yield* build.askToPublish(rhea, space)).card;
  });
  const tap = (space: string, checkId: string) => build.publish(rhea, { draftId: space, checkId });
  const asleep = Effect.map(store.kept(orgId), (kept) =>
    kept.flatMap((one) => (one.asleep ? [one.space] : [])).toSorted(),
  );
  const map = Effect.map(Tools.mapSpaces(turn, {}), (one): typeof Tools.SpaceMapResult.Type => one);
  const card = yield* askFor("invoices");
  yield* tap("invoices", card.checkId);
  return { ...all, askFor, tap, asleep, map, card };
});

it.effect(
  "of two cards asked together, the second says what it gives now and still takes a tap",
  () =>
    Effect.gen(function* () {
      const { build, sql } = yield* invoicesAlone;
      yield* sql`PRAGMA foreign_keys = OFF`;
      const chatId = AvalonChatId.make("chat");
      const gives = [{ role: "team", person: null }];
      const post = Effect.fnUntraced(function* (space: string) {
        yield* Stream.runDrain(build.check(rhea, space));
        const { card } = yield* build.askToPublish(rhea, space, gives);
        yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
          revision, state_json, awaiting_json, updated_at)
        VALUES (${space}, ${orgId}, ${chatId}, ${space}, 'native', 'choice', 1, '{}', '[]', ${at})`;
        const plan = { kind: "space_publish" as const, draftId: space, checkId: card.checkId };
        yield* sealPlans({
          orgId,
          chatId,
          widgetId: AvalonWidgetId.make(space),
          now: 0,
          plans: [{ optionId: "option-1", plan }],
        });
        return card;
      });
      for (const space of ["projects", "tasks"]) yield* build.startReady(rhea, space);
      const projects = yield* post("projects");
      const tasks = yield* post("tasks");
      const redrawn = yield* Queue.unbounded<string | null>();
      yield* followPublishCards(orgId, {
        closeReplaced: ({ widgetId }) =>
          sql`UPDATE avalon_widgets SET closed_at = ${at} WHERE widget_id = ${widgetId}`.pipe(
            Effect.asVoid,
            Effect.orDie,
          ),
        reviseChoice: ({ widgetId, state, rebind }) => {
          const widget = { widgetId } as Parameters<typeof rebind>[0];
          return rebind(widget).pipe(
            Effect.andThen(Queue.offer(redrawn, state.detail)),
            Effect.as(widget),
            Effect.orDie,
          );
        },
      }).pipe(Effect.provideService(SpaceBuildHost, build), Effect.forkChild);

      yield* build.publish(rhea, { draftId: "projects", checkId: projects.checkId });
      assert.include(yield* Queue.take(redrawn), "projects");
      const plan = yield* planFor({ orgId, chatId, widgetId: "tasks", optionId: "option-1" });
      if (plan?.plan?.kind !== "space_publish") throw new Error("no plan");
      assert.notStrictEqual(plan.plan.checkId, tasks.checkId);
      assert.strictEqual((yield* build.publish(rhea, plan.plan)).name, "Tasks");
    }).pipe(Effect.provide(layer)),
);

it.effect("asking for one Space gives that and what it can't do without; the rest sleeps", () =>
  Effect.gen(function* () {
    const { act, asleep, askFor, build, card, engine, map, store, tap } = yield* invoicesAlone;
    assert.strictEqual(card.name, "Invoices and Clients");
    assert.deepEqual(yield* asleep, ["deals", "projects", "tasks"]);

    // Nobody is told of the rest: not by the app, an agent, a list's columns or a form.
    const unmet = /project|deal|milestone|\btask/i;
    const people = as("rhea");
    const { spaces } = yield* engine.spaces(people, orgId);
    assert.deepEqual(
      spaces.map((one) => one.space),
      ["clients", "invoices"],
    );
    assert.notMatch(JSON.stringify(spaces), unmet);
    const seen = yield* map;
    assert.notMatch(JSON.stringify([seen.spaces, seen.links]), unmet);
    assert.include(seen.ready?.join("\n") ?? "", "projects:");
    assert.isEmpty((yield* build.archived(rhea)).spaces);
    const added = yield* act("rhea", [
      { do: "add", kind: "clients", as: "lumen", with: { name: "Lumen" } },
      { do: "add", kind: "invoices", as: "one", with: { what: "Signs", client: "$lumen" } },
    ]);
    assert.strictEqual(added._tag, "done");
    for (const record of ["clients:1", "invoices:1"])
      assert.notMatch(
        JSON.stringify(yield* engine.page(people, { orgId, space: record.split(":")[0]!, record })),
        unmet,
      );
    const home = yield* engine.page(people, { orgId, space: "invoices" });
    assert.notMatch(JSON.stringify(home), unmet);

    // A role that only opens a project's invoices has nothing to give yet.
    const offered = Effect.map(build.people(rhea, { space: "invoices" }), ({ roles }) =>
      roles.map((one) => one.role),
    );
    assert.deepEqual(yield* offered, ["bookkeeper"]);

    // Named all the same, it is as if there were none.
    const refused = [
      [{ do: "add", kind: "projects", with: { name: "Signs" } }],
      [{ do: "edit", id: "invoices:1", with: { project: "projects:1" } }],
      [{ do: "move", id: "invoices:1", by: "file_under", with: {} }],
    ] as ReadonlyArray<ReadonlyArray<Cmd>>;
    for (const commands of refused)
      assert.strictEqual((yield* act("rhea", commands))._tag, "refused", JSON.stringify(commands));
    const page = engine.page(people, { orgId, space: "projects" });
    assert.isTrue(yield* Effect.isFailure(page));

    // Wanted, it asks like any other, and its links come with it.
    const asked = yield* askFor("projects");
    assert.strictEqual(asked.name, "Projects");
    assert.isTrue(asked.isNew);
    const { definition, sources, c } = yield* store.company(orgId);
    assert.notProperty({ ...c.kinds.invoices!.fields }, "project");
    // Published again word for word, nothing it was checked for is different, so its card answers.
    yield* store.publish(orgId, { sources, over: definition, checkId: "else", by: "meera" });
    yield* tap("projects", asked.checkId);
    assert.deepEqual(yield* asleep, ["deals", "tasks"]);
    const woken = yield* store.company(orgId);
    assert.property({ ...woken.c.kinds.invoices!.fields }, "project");
    assert.deepEqual(yield* offered, ["project_lead", "bookkeeper"]);
    assert.isTrue(woken.sources.every((one) => one.version === 1));
    const [first] = (yield* build.versions(rhea, "projects")).versions;
    assert.isNotEmpty(first!.says);

    // Empty, it can go again. With a record in it, it stays.
    yield* build.archive(rhea, "projects");
    assert.deepEqual(yield* asleep, ["deals", "projects", "tasks"]);
    assert.deepEqual(
      (yield* build.archived(rhea)).spaces.map((one) => one.space),
      ["projects"],
    );
    yield* build.bringBack(rhea, { space: "projects" });
    assert.deepEqual(yield* asleep, ["deals", "tasks"]);
    yield* act("rhea", [{ do: "add", kind: "projects", with: { name: "Signs" } }]);
    assert.isTrue(yield* Effect.isFailure(build.archive(rhea, "projects")));
  }).pipe(Effect.provide(layer)),
);

it.effect("a company's own takes the place of a sleeping one, or has it step aside", () =>
  Effect.gen(function* () {
    const { act, asleep, build, engine, map, publishBody, store } = yield* invoicesAlone;
    const names = Effect.map(engine.spaces(as("rhea"), orgId), ({ spaces }) =>
      spaces.map((one) => one.name),
    );
    // Everything that reads a deal still fits this one, so it just takes that one's place.
    yield* publishBody("deals", OWN_DEALS);
    assert.sameMembers(yield* names, ["Clients", "Invoices", "Our bids"]);
    assert.deepEqual(yield* asleep, ["projects", "tasks"]);

    // Projects reads more of a task than this one has, so the sleeping one goes by another name.
    const { lines } = yield* publishBody("tasks", OWN_TASKS);
    assert.deepEqual(lines, ["Only owners can open it until you share it."]);
    assert.sameMembers(yield* names, ["Clients", "Invoices", "Our bids", "Our jobs"]);
    assert.deepEqual(yield* asleep, ["projects", "tasks_2"]);
    const { c } = yield* store.company(orgId);
    assert.strictEqual(c.kinds.tasks!.space, "tasks");
    assert.isEmpty((yield* build.archived(rhea)).spaces);
    // Two of one kind would only be a riddle, so that one isn't offered any more.
    assert.notInclude((yield* map).ready?.join("\n") ?? "", "tasks");
    const added = yield* act("rhea", [{ do: "add", kind: "tasks", with: { name: "Paint" } }]);
    assert.strictEqual(added._tag, "done");
    // Bids named the tasks that moved over: it says so in its history, and works as it did.
    const [bids] = (yield* build.versions(rhea, "deals")).versions;
    assert.include(bids!.says.join(), "made room");
    assert.isTrue(bids!.live);
  }).pipe(Effect.provide(layer)),
);

it.effect("what sleeps goes with what it stands on, and comes back asleep", () =>
  Effect.gen(function* () {
    const { asleep, build, engine, store } = yield* invoicesAlone;
    const names = Effect.map(engine.spaces(as("rhea"), orgId), ({ spaces }) =>
      spaces.map((one) => one.name),
    );
    const { sources } = yield* store.company(orgId);
    // An invoice needs a client, so Clients can't go first. Clients only names invoices.
    assert.isTrue(yield* Effect.isFailure(build.archive(rhea, "clients")));
    yield* build.archive(rhea, "invoices");
    assert.deepEqual(yield* names, ["Clients"]);
    yield* build.archive(rhea, "clients");
    assert.isEmpty((yield* store.company(orgId)).sources);
    yield* build.bringBack(rhea, { space: "clients" });
    assert.deepEqual(yield* names, ["Clients"]);
    assert.deepEqual(yield* asleep, ["deals", "invoices", "projects", "tasks"]);
    yield* build.bringBack(rhea, { space: "invoices" });
    assert.deepEqual(yield* names, ["Clients", "Invoices"]);
    assert.sameDeepMembers([...(yield* store.company(orgId)).sources], [...sources]);
  }).pipe(Effect.provide(layer)),
);

/** Tips are added up and nothing ever locks one. */
const TIPS = (space: string, more = "") => `space: ${space}
name: ${space === "front" ? "Front" : "Desk"}
${more}kinds:
  ${space}_tips:
    title: why
    fields:
      why: {type: text, need: true}
      amount: {type: money, need: true}
figures:
  tipped: "sum(${space}_tips.amount)"
roles:
  team:
    ${space}_tips: {see: all, do: [add]}
screens:
  home:
    now: {figures: [tipped]}
    all: {list: ${space}_tips, show: [why, amount]}
examples:
  - say: Two tips add up.
    today: 2026-12-22
    me: zoya
    steps:
      - {add: ${space}_tips, with: {why: Lunch, amount: 10}}
      - {add: ${space}_tips, with: {why: Dinner, amount: 20}}
      - {expect: {tipped: 30}}
`;

it.effect("money left open is asked about in what is new, not in a version coming back", () =>
  Effect.gen(function* () {
    const { build, seedLive, runCheck } = yield* setup();
    const desk = {
      space: "desk",
      version: 1,
      body: ORDERS_V1.replace("space: orders", "space: desk"),
    };
    yield* seedLive([{ space: "front", version: 1, body: TIPS("front", "holds: [desk]\n") }, desk]);
    yield* seedLive([{ space: "front", version: 2, body: TIPS("front") }, desk]);
    yield* build.archive(rhea, "desk");
    yield* build.draftSave(rhea, { space: "desk", body: TIPS("desk") });

    // Version 1 of Front holds Desk, so Desk's new draft would go live with it.
    yield* build.goBack(rhea, { space: "front", version: 1 });
    const { report } = yield* runCheck("front");
    assert.deepEqual(
      report.problems.map((one) => one.place),
      ["desk: kinds.desk_tips.posted"],
    );
  }).pipe(Effect.provide(layer)),
);
