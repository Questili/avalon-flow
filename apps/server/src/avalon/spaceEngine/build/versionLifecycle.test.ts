import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { type AvalonEngineCheckProgress, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../../../config.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import { ENGINE_ID } from "../checker/engineId.ts";
import { fullCheck } from "../checker/full.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import type { CheckAsk, Cmd } from "../types.ts";
import { makeSpaceBuild } from "./build.ts";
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
      },
      engine: ENGINE_ID,
      people: (org) => peopleIn(org).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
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
      const { draft, cards } = yield* build.askToPublish(who, space);
      for (const card of cards) {
        const answer = card.question === undefined ? {} : { answer: draft.asked?.answer };
        yield* build.publish(who, { draftId: space, checkId: card.checkId, ...answer });
      }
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
      const { draft, cards } = yield* build.askToPublish(rhea, "orders");
      const lastCard = cards.at(-1)!;
      const answer = lastCard.question === undefined ? {} : { answer: draft.asked?.answer };
      for (const card of cards.slice(0, -1))
        yield* build.publish(rhea, { draftId: "orders", checkId: card.checkId });
      const err = yield* Effect.flip(
        build.publish(rhea, { draftId: "orders", checkId: lastCard.checkId, ...answer }),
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
    const { draft, cards } = yield* build.askToPublish(rhea, "orders");

    // Meanwhile, under v1, someone closes an unpaid order (legal in v1, breaks v2).
    const meanwhile = yield* act("rhea", [
      { do: "add", kind: "orders", as: "late", with: { name: "Meanwhile", total: 1000 } },
      { do: "move", id: "$late", by: "close" },
    ]);
    assert.strictEqual(meanwhile._tag, "done");

    for (const card of cards.slice(0, -1))
      yield* build.publish(rhea, { draftId: "orders", checkId: card.checkId });
    const lastCard = cards.at(-1)!;
    const answer = lastCard.question === undefined ? {} : { answer: draft.asked?.answer };
    const err = yield* Effect.flip(
      build.publish(rhea, { draftId: "orders", checkId: lastCard.checkId, ...answer }),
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
      const { cards } = yield* build.askToPublish(rhea, "orders");
      const lastCard = cards.at(-1)!;
      for (const card of cards.slice(0, -1))
        yield* build.publish(rhea, { draftId: "orders", checkId: card.checkId });

      // Meanwhile someone packs Menus, so going back to v1 fails at tap time.
      assert.strictEqual(
        (yield* act("rhea", [{ do: "move", id: menusId, by: "pack" }]))._tag,
        "done",
      );
      const failed = yield* Effect.flip(
        build.publish(rhea, { draftId: "orders", checkId: lastCard.checkId }),
      );
      assert.include(failed.message, "Menus");

      // The draft is NOT live, so its card must still be shown (not hidden as already tapped).
      const afterFail = yield* build.draft(rhea, "orders");
      assert.isNotNull(afterFail.card, "publish card disappeared after a refused publish");
      assert.strictEqual(afterFail.card?.checkId, lastCard.checkId);

      // Once Menus is closed, tapping the same card succeeds.
      assert.strictEqual(
        (yield* act("rhea", [{ do: "move", id: menusId, by: "close" }]))._tag,
        "done",
      );
      const live = yield* build.publish(rhea, { draftId: "orders", checkId: lastCard.checkId });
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
    const { draft, cards } = yield* build.askToPublish(rhea, "orders");
    assert.isNotNull((yield* build.draft(rhea, "orders")).card);

    // Now slow check #1 (def=0) finishes!
    yield* Deferred.succeed(releaseSlow, undefined);
    yield* Fiber.join(slowFiber);

    // Fresh report and publish card must still be intact, and tapping must publish!
    const view = yield* build.draft(rhea, "orders");
    assert.isDefined(view.report, "stale check wiped the newer passing report");
    assert.isNotNull(view.card, "stale check wiped the active publish card");
    for (const card of cards) {
      const answer = card.question === undefined ? {} : { answer: draft.asked?.answer };
      yield* build.publish(rhea, { draftId: "orders", checkId: card.checkId, ...answer });
    }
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
    assert.include(d2.say, "changed since");
    const row = yield* store.record(orgId, { id: "rhea", owner: true, roles: [] }, orderId);
    assert.strictEqual(row?.cells.name, "Device 1");

    // Rhea checks & asks to publish PACKED; Meera publishes Clients first -> Rhea's tap is stale.
    yield* build.draftSave(rhea, { space: "orders", body: ORDERS_PACKED });
    assert.strictEqual((yield* runCheck("orders")).report.result, "passed");
    const { draft, cards } = yield* build.askToPublish(rhea, "orders");
    yield* publishBody("clients", CLIENTS, meera);
    const lastCard = cards.at(-1)!;
    const answer = lastCard.question === undefined ? {} : { answer: draft.asked?.answer };
    const stale = yield* Effect.flip(
      build.publish(rhea, { draftId: "orders", checkId: lastCard.checkId, ...answer }),
    );
    assert.include(stale.message, "out of date");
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
      const { draft, cards } = yield* build.askToPublish(rhea, "orders");
      for (const card of cards.slice(0, -1))
        yield* build.publish(rhea, { draftId: "orders", checkId: card.checkId });
      const lastCard = cards.at(-1)!;
      const answer = lastCard.question === undefined ? {} : { answer: draft.asked?.answer };

      // Rhea and Meera tap the final publish card concurrently -> strictly one version 1.
      const [a, b] = yield* Effect.all(
        [
          Effect.exit(
            build.publish(rhea, { draftId: "orders", checkId: lastCard.checkId, ...answer }),
          ),
          Effect.exit(
            build.publish(meera, { draftId: "orders", checkId: lastCard.checkId, ...answer }),
          ),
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
    const { drafts, race, build, runCheck } = yield* setup(passCheck);
    yield* build.draftSave(rhea, { space: "orders", body: ORDERS_V1 });
    yield* runCheck("orders");
    const { draft, cards } = yield* build.askToPublish(rhea, "orders");
    const three = ["one", "two", "three"].map((checkId) => {
      const { question: _, ...card } = cards[0]!;
      return { ...card, checkId };
    });
    yield* drafts.save({ ...draft, asked: { ...draft.asked!, cards: three } }, draft);
    const tap = (who: typeof rhea, checkId: string) =>
      build.publish(who, { draftId: "orders", checkId });

    // Meera reads and taps two cards between Rhea's look and Rhea's save.
    race.between = tap(meera, "one").pipe(
      Effect.andThen(tap(meera, "two")),
      Effect.asVoid,
      Effect.orDie,
    );
    yield* tap(rhea, "one");
    assert.strictEqual((yield* build.draft(rhea, "orders")).card?.checkId, "three");
    assert.deepEqual((yield* drafts.get(orgId, "orders"))?.asked?.tapped, ["one", "two"]);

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

    // Two owners tap the last card together: one version, and both are told it is live.
    yield* runCheck("orders");
    const last = (yield* build.askToPublish(rhea, "orders")).cards.at(-1)!;
    const answer = (yield* drafts.get(orgId, "orders"))?.asked?.answer;
    const tapLast = (who: typeof rhea) =>
      build.publish(who, { draftId: "orders", checkId: last.checkId, answer });
    race.publishing = tapLast(meera).pipe(Effect.asVoid, Effect.orDie);
    assert.strictEqual((yield* tapLast(rhea)).version, 1);
  }).pipe(Effect.provide(layer)),
);
