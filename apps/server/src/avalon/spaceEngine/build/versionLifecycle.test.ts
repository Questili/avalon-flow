// oxlint-disable effecttsgo/node-builtin-import -- knows a text that shipped by its content.
import * as NodeCrypto from "node:crypto";
import * as NodeUtil from "node:util";

import { avalonStarterUpdates, avalonStarterNews } from "@t3tools/shared/avalonStarterUpdates";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonEngineCheckProgress } from "@t3tools/contracts/avalonEngine";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { parse as parseYaml, parseDocument, type YAMLSeq } from "yaml";

import { ServerConfig } from "../../../config.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import { setProfile } from "../../work/companyProfile.ts";
import { ENGINE_ID } from "../checker/engineId.ts";
import { compileSources } from "../company.ts";
import { brokenStories } from "../examples.ts";
import { yaml } from "../yaml.ts";
import { patchBody, treeOf } from "./body.ts";
import { harmless } from "./automatic.ts";
import { joinReady } from "./newerJoin.ts";
import { fullCheck } from "../checker/full.ts";
import { LEAVE } from "../fixtures/leave.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import type { CheckAsk, Cmd, Source } from "../types.ts";
import { readSpaceWaits } from "../waits/query.ts";
import { planFor, sealPlans } from "../../widgets/cardPlans.ts";
import { watchesOf } from "../triggers/lost.ts";
import { ensureTriggerTables } from "../triggers/schema.ts";
import { keptViews } from "../views/lostViews.ts";
import { makeSpaceBuild, SpaceBuildHost } from "./build.ts";
import { bodyOf } from "../starters/bodies.ts";
import { BEFORE, STARTERS, starterSources, textsBefore } from "../starters/starters.ts";
import * as Tools from "./tools.ts";
import { followPublishCards, publishFromCard } from "./chatCard.ts";
import { sqlOffers } from "./goesBy.ts";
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
    people: {zoya: sales}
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
    people: {zoya: desk}
    steps:
      - {add: visits, as: mill, with: {place: Mill, floor: 2}}
      - {expect: {mill.floor: 2}}
`;

const onDisk = SpaceEngine.layer.pipe(
  Layer.provideMerge(SpaceRecords.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-space-version-" })),
  Layer.provideMerge(NodeServices.layer),
);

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
      offers: yield* sqlOffers,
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
      // Date-only repeats are no longer publishable. Load the versions an older host had already kept.
      for (const { space, version, body } of sources) {
        if (!/^    repeats: due$/m.test(body)) continue;
        yield* sql`INSERT OR IGNORE INTO avalon_engine_companies (org_id) VALUES (${orgId})`;
        yield* sql`INSERT OR IGNORE INTO avalon_engine_versions (org_id, space, version, body, check_id, by_id, at)
          VALUES (${orgId}, ${space}, ${version}, ${body}, 'seed-check', 'rhea', 0)`;
      }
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
    assert.strictEqual(added._tag, "done", JSON.stringify(added));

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
      "It changed after this card. Open it under Spaces to publish it.",
    ]);

    // Published from its own page, not from this card.
    const { checkId } = yield* post("live");
    yield* build.publish(rhea, { draftId: "orders", checkId });
    assert.deepEqual(yield* Queue.take(closed), ["live", "Published on its own page."]);

    yield* build.draftSave(rhea, { space: "orders", body: ORDERS_PACKED });
    yield* post("dropped");
    yield* build.discard(rhea, { space: "orders" });
    assert.deepEqual(yield* Queue.take(closed), ["dropped", "It was discarded."]);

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
      "Another Space changed after this card. Open it under Spaces to publish it.",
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
      "Dev will see all roles and candidates and can add and edit roles and add, edit and choose “Hire” on candidates. That includes pay offered on candidates.",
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
    assert.strictEqual(added._tag, "done", JSON.stringify(added));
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

    // It neither offers a task nor asks for one while Tasks sleeps.
    const { about } = yield* engine.page(people, {
      orgId,
      space: "projects",
      record: "projects:1",
    });
    assert.notInclude(
      about!.can.map((one) => one.kind),
      "tasks",
    );
    const waiting = readSpaceWaits({
      orgId,
      who: { id: "rhea", owner: true, roles: [] },
      moment: "2100-01-01T00:00",
      kinds: new Set(["projects"]),
    });
    const says = Effect.map(waiting, (all) => all.map((one) => one.say));
    assert.notInclude(yield* says, "Project has no tasks yet");
    const tasks = yield* askFor("tasks");
    yield* tap("tasks", tasks.checkId);
    assert.include(yield* says, "Project has no tasks yet");
  }).pipe(Effect.provide(layer)),
);

it.effect("a company's own takes the place of a sleeping one, or has it step aside", () =>
  Effect.gen(function* () {
    const { act, askFor, asleep, build, engine, map, publishBody, store } = yield* invoicesAlone;
    const names = Effect.map(engine.spaces(as("rhea"), orgId), ({ spaces }) =>
      spaces.map((one) => one.name),
    );
    // Everything that reads a deal still fits this one, so it just takes that one's place.
    yield* publishBody("deals", OWN_DEALS);
    assert.sameMembers(yield* names, ["Clients", "Invoices", "Our bids"]);
    assert.deepEqual(yield* asleep, ["projects", "tasks"]);

    // Projects reads more of a task than this one has, so the sleeping one goes by another name.
    // Someone's card to open it goes on waiting, though its text changes.
    yield* askFor("projects");
    const { lines } = yield* publishBody("tasks", OWN_TASKS);
    assert.include((yield* build.draft(rhea, "projects")).body, "space: projects");
    assert.deepEqual(lines, ["Only owners can open it until you share it."]);
    assert.sameMembers(yield* names, ["Clients", "Invoices", "Our bids", "Our jobs"]);
    assert.deepEqual(yield* asleep, ["projects", "tasks_2"]);
    const { c } = yield* store.company(orgId);
    assert.strictEqual(c.kinds.tasks!.space, "tasks");
    assert.isEmpty((yield* build.archived(rhea)).spaces);
    // Two of one kind would only be a riddle, so that one isn't offered any more.
    assert.notInclude((yield* map).ready?.join("\n") ?? "", "tasks");
    const added = yield* act("rhea", [{ do: "add", kind: "tasks", with: { name: "Paint" } }]);
    assert.strictEqual(added._tag, "done", JSON.stringify(added));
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
    people: {zoya: team}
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

const FIRST = (space: string) => bodyOf(`before/${space}.1`);
const nowReady = (space: string) => starterSources().find((one) => one.space === space)!.body;
const partAt = (tree: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((here, key) => treeOf(here)[key], tree);
/** What owners change, by the place of each part: undefined takes it out. */
const OWNERS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  bank: {
    "kinds.accounts.words": { one: "Wallet", many: "Wallets", add: "Add wallet" },
    "kinds.accounts.fields.branch": { words: "Branch", type: "text" },
    "kinds.accounts.values.stale":
      "if(blank(last_confirmed), 'yes', if(days(last_confirmed, today) > 14, 'yes', 'no'))",
    "kinds.statements.stages.asked": { words: "Asked the bank" },
    "kinds.statements.moves.ask": { words: "Ask", from: ["to_check"], to: "asked" },
    "kinds.statements.moves.undo.from": ["to_check", "asked", "confirmed", "no_balance"],
    "roles.bookkeeper": { accounts: { see: "all", show: ["name", "bank"], do: [] } },
    "screens.home.accounts.show": ["name", "bank", "branch", "balance", "last_confirmed"],
    "screens.home.all_lines": undefined,
  },
  spending: {
    "kinds.expenses.words": { one: "Bill", many: "Bills", add: "New bill" },
    "kinds.expenses.stages.disputed": { words: "Disputed" },
    "kinds.expenses.moves.dispute": { words: "Dispute", from: ["open"], to: "disputed" },
    "kinds.expenses.moves.settle": { words: "Settled", from: ["disputed"], to: "open" },
    "figures.due_soon": "sum(expenses.to_pay where pay_on <= today + 13)",
    "roles.bookkeeper.expenses.do": ["add", "edit"],
    "screens.home.all.words": "Every bill",
    "screens.home.partners": undefined,
  },
};
/** Where the newer text and the owner changed the same part, which their card has to say. */
const BOTH: Readonly<Record<string, string>> = {
  bank: "“stale” on wallets and the role Bookkeeper",
};
/** Lists each side added to: theirs keeps its own words, with what is new put in. */
const JOINED = new Set(["screens.home.accounts.show"]);

it("a harmless label never excuses a change to money, access, a default or what was visible", () => {
  const before = {
    space: "sales",
    name: "Sales",
    kinds: {
      sales: { fields: { state: { type: "choice", of: ["open", "paid"] } } },
    },
    figures: { total: "sum(sales.cost)" },
    screens: { sale: { of: "sales", top: { record: [] } } },
  };
  const after = { ...before, icon: "people" };
  assert.isTrue(harmless(before, after));
  assert.isFalse(harmless(before, { ...after, figures: { total: "sum(sales.net)" } }));
  assert.isFalse(harmless(before, { ...after, roles: { team: { sales: { see: "all" } } } }));
  assert.isFalse(
    harmless(before, {
      ...after,
      kinds: {
        sales: { fields: { state: { type: "choice", of: ["paid", "open"] } } },
      },
    }),
  );
  assert.isFalse(
    harmless(before, { ...after, screens: { sale: { of: "sales", top: { record: ["state"] } } } }),
  );
});

/** Every older text that shipped differs by more than labels, so one that doesn't is known for a test. */
const onlyLabelsOlder = Effect.acquireRelease(
  Effect.sync(() => {
    const space = "deals";
    const body = nowReady(space).replace("icon: target", "icon: tasks");
    const known = avalonStarterUpdates[space] as Array<readonly [string, string | null]>;
    known.push([NodeCrypto.createHash("sha256").update(body).digest("hex").slice(0, 16), null]);
    return { space, body, known };
  }),
  ({ known }) => Effect.sync(() => void known.pop()),
);

it.effect("only harmless ready-made updates go live once, and Undo survives another start", () =>
  Effect.gen(function* () {
    const { build, seedLive, store } = yield* setup(passCheck);
    const { space, body: older } = yield* onlyLabelsOlder;
    yield* seedLive(
      starterSources().map((one) =>
        [space, "plans", "bank", "spending", "clients"].includes(one.space)
          ? { ...one, body: one.space === space ? older : FIRST(one.space) }
          : one,
      ),
    );
    const dev = by("dev", false);
    assert.strictEqual((yield* Effect.flip(build.updateStarters(dev))).reason, "not_allowed");
    yield* build.updateStarters(rhea);
    yield* build.updateStarters(meera);
    const versions = yield* store.versions(orgId, space);
    assert.lengthOf(versions, 2);
    assert.include(versions[0], { body: nowReady(space), by: "rhea" });
    const seen = yield* build.newer(rhea, space, true);
    assert.deepInclude(seen.applied, { space, previous: 1, version: 2 });
    assert.isUndefined(seen.offer);
    yield* build.dismissNewer(rhea, { space, revision: seen.applied!.revision });
    assert.deepEqual(yield* build.newer(rhea, space, true), {});
    assert.deepEqual(yield* build.newer(meera, space, true), seen);
    for (const other of ["plans", "bank", "spending", "clients"]) {
      assert.lengthOf(yield* store.versions(orgId, other), 1);
      assert.isDefined((yield* build.newer(rhea, other)).offer);
    }
    yield* build.restore(meera, { space, version: 1, over: 2 });
    yield* build.updateStarters(rhea);
    assert.deepEqual(yield* build.newer(meera, space, true), {});
    const undone = yield* store.versions(orgId, space);
    assert.lengthOf(undone, 3);
    assert.include(undone[0], { body: older, backTo: 1 });
  }).pipe(Effect.provide(layer)),
);

it.effect("a ready-made update that changes a word on people's records waits for an owner", () =>
  Effect.gen(function* () {
    const { build, seedLive, store, act } = yield* setup(passCheck);
    const space = "deals";
    const older = nowReady(space)
      .replace("in_talks: { words: In talks }", "in_talks: { words: Talking }")
      .replace("words: Move to In talks", "words: Move to Talking");
    const known = avalonStarterUpdates[space] as Array<readonly [string, string | null]>;
    known.push([NodeCrypto.createHash("sha256").update(older).digest("hex").slice(0, 16), null]);
    yield* Effect.addFinalizer(() => Effect.sync(() => void known.pop()));
    yield* seedLive(
      starterSources().map((one) => (one.space === space ? { ...one, body: older } : one)),
    );
    const added = yield* act("rhea", [
      { do: "add", kind: "clients", as: "c", with: { name: "Invented Harbour" } },
      { do: "add", kind: "deals", as: "d", with: { name: "Signs", client: "$c" } },
      { do: "move", id: "$d", by: "to_in_talks" },
    ]);
    assert.strictEqual(added._tag, "done", JSON.stringify(added));
    if (added._tag !== "done") return;
    yield* build.updateStarters(rhea);
    assert.lengthOf(yield* store.versions(orgId, space), 1);

    // Back at New, its button still says "Move to Talking".
    const id = added.wrote.find((one) => one.as === "d")!.id;
    const back = yield* act("rhea", [{ do: "move", id, by: "to_new" }]);
    assert.strictEqual(back._tag, "done", JSON.stringify(back));
    yield* build.updateStarters(rhea);
    assert.lengthOf(yield* store.versions(orgId, space), 1);

    // Nobody reads that word any more, so nobody has to be asked.
    const won = yield* act("rhea", [
      { do: "move", id, by: "win", with: { closed_on: "2026-12-22" } },
    ]);
    assert.strictEqual(won._tag, "done", JSON.stringify(won));
    yield* build.updateStarters(rhea);
    assert.lengthOf(yield* store.versions(orgId, space), 2);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("an update that only says a name by country doesn't wait where it reads the same", () =>
  Effect.gen(function* () {
    const { build, seedLive, store, act } = yield* setup(passCheck);
    const space = "clients";
    const older = nowReady(space).replace(
      "words: company.foreign_tax_id_name",
      "words: Tax number abroad",
    );
    assert.notStrictEqual(older, nowReady(space));
    const known = avalonStarterUpdates[space] as Array<readonly [string, string | null]>;
    known.push([NodeCrypto.createHash("sha256").update(older).digest("hex").slice(0, 16), null]);
    yield* Effect.addFinalizer(() => Effect.sync(() => void known.pop()));
    yield* seedLive(
      starterSources().map((one) => (one.space === space ? { ...one, body: older } : one)),
    );
    yield* setProfile(
      orgId,
      { _tag: "person", personId: rhea.personId },
      { country: "IN", homeCurrency: "INR" },
      undefined,
    );
    const added = yield* act("rhea", [
      { do: "add", kind: "clients", with: { name: "Invented Harbour", tax_number: "T-77" } },
    ]);
    assert.strictEqual(added._tag, "done", JSON.stringify(added));
    yield* build.updateStarters(rhea);
    assert.lengthOf(yield* store.versions(orgId, space), 2);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("what a country calls things is no change of names, and only filled in counts", () =>
  Effect.gen(function* () {
    const { act, build, seedLive } = yield* setup(passCheck);
    yield* seedLive(starterSources());
    yield* setProfile(
      orgId,
      { _tag: "person", personId: rhea.personId },
      { country: "IN", homeCurrency: "INR" },
      undefined,
    );
    const added = yield* act("rhea", [
      {
        do: "add",
        kind: "clients",
        as: "c",
        with: { name: "Invented Harbour", tax_number: "T-77" },
      },
      {
        do: "add",
        kind: "expenses",
        with: {
          what: "Paper",
          amount: 4000,
          currency: "INR",
          paid_with: "payment app",
        },
      },
      { do: "add", kind: "projects", as: "p", with: { name: "Signs", people: ["dev"] } },
      { do: "add", kind: "projects", with: { name: "Menus", people: ["dev"] } },
    ]);
    assert.strictEqual(added._tag, "done", JSON.stringify(added));
    if (added._tag !== "done") return;
    const icon = { space: "tasks", version: 1, patch: { icon: "target" as const } };
    assert.isUndefined((yield* build.adjustPreview(rhea, icon)).words);
    assert.strictEqual((yield* build.adjustApply(rhea, icon))._tag, "applied");

    // A list that was emptied says nothing of what it is called.
    const id = added.wrote.find((one) => one.as === "p")!.id;
    const emptied = yield* act("rhea", [{ do: "edit", id, with: { people: [] } }]);
    assert.strictEqual(emptied._tag, "done", JSON.stringify(emptied));
    const { words } = yield* build.adjustPreview(rhea, {
      space: "projects",
      version: 1,
      patch: { kinds: [{ kind: "projects", fieldLabels: { people: "Crew" } }] },
    });
    assert.deepEqual(
      words?.renames.map((one) => [one.id, one.records]),
      [["projects.fields.people: Crew", 1]],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a card tapped after more names came into use is written again, not published", () =>
  Effect.gen(function* () {
    const { act, build, runCheck, seedLive, sql, store } = yield* setup(passCheck);
    yield* sql`PRAGMA foreign_keys = OFF`;
    yield* seedLive([{ space: "orders", version: 1, body: ORDERS_V1 }]);
    const swapped = ORDERS_V1.replace(
      "{open: {}, closed: {locks: true}}",
      "{open: {words: Closed}, closed: {words: Open, locks: true}}",
    );
    const chatId = AvalonChatId.make("chat");
    const ask = Effect.fnUntraced(function* (widgetId: string, body: string) {
      yield* build.draftSave(rhea, { space: "orders", body });
      yield* runCheck("orders");
      const { card } = yield* build.askToPublish(rhea, "orders");
      yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class,
          type, revision, state_json, awaiting_json, updated_at)
        VALUES (${widgetId}, ${orgId}, ${chatId}, ${widgetId}, 'native', 'choice', 1, '{}', '[]', ${at})`;
      yield* sealPlans({
        orgId,
        chatId,
        widgetId: AvalonWidgetId.make(widgetId),
        now: 0,
        plans: [
          {
            optionId: "option-1",
            plan: { kind: "space_publish", draftId: "orders", checkId: card.checkId },
          },
        ],
      });
      return card;
    });
    const closed = yield* Queue.unbounded<string | undefined>();
    const redrawn = yield* Queue.unbounded<string | null>();
    // A look over the open cards that began before the tap, and judges its card after the redraw.
    const late: {
      began?: Deferred.Deferred<void>;
      drawn?: Deferred.Deferred<void>;
      next?: Deferred.Deferred<void>;
    } = {};
    const host: typeof build = {
      ...build,
      cardStands: Effect.fnUntraced(function* (...card) {
        const { began, drawn, next } = late;
        if (began && drawn) {
          delete late.began;
          yield* Deferred.succeed(began, undefined);
          yield* Deferred.await(drawn);
        } else if (next) yield* Deferred.succeed(next, undefined);
        return yield* build.cardStands(...card);
      }),
      recheck: (...draft) =>
        build
          .recheck(...draft)
          .pipe(
            Effect.tap(() => (late.drawn ? Deferred.succeed(late.drawn, undefined) : Effect.void)),
          ),
    };
    yield* ask("older", `${ORDERS_V1}# Older.\n`);
    yield* followPublishCards(orgId, {
      closeReplaced: ({ widgetId, outcome }) =>
        sql`UPDATE avalon_widgets SET closed_at = ${at} WHERE widget_id = ${widgetId}`.pipe(
          Effect.andThen(Queue.offer(closed, outcome?.text)),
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
    }).pipe(Effect.provideService(SpaceBuildHost, host), Effect.forkChild);
    const before = yield* ask("swap", swapped);
    assert.include(yield* Queue.take(closed), "changed after this card");
    assert.notInclude(before.lines.join("\n"), "instead of");

    const order = (name: string) =>
      Effect.map(
        act("rhea", [
          {
            do: "add",
            kind: "orders",
            with: { name, total: 100 },
          },
        ]),
        (done) => assert.strictEqual(done._tag, "done", JSON.stringify(done)),
      );
    const live = Effect.map(store.versions(orgId, "orders"), (all) => all.length);
    const tap = Effect.gen(function* () {
      const sealed = yield* planFor({ orgId, chatId, widgetId: "swap", optionId: "option-1" });
      if (sealed?.plan?.kind !== "space_publish") throw new Error("no plan");
      // As in a chat: a refused tap undoes all it wrote.
      return yield* sql.withTransaction(
        publishFromCard({ orgId, personId: rhea.personId, chatId }, sealed.plan).pipe(
          Effect.provideService(SpaceBuildHost, build),
        ),
      );
    });
    yield* order("Signs");
    const [began, next] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
    Object.assign(late, { began, next, drawn: yield* Deferred.make<void>() });
    yield* build.draftSave(rhea, { space: "clients", body: CLIENTS });
    yield* Deferred.await(began);
    const refused = yield* Effect.flip(tap);
    assert.include(refused.message, "Read the card again");
    assert.strictEqual(yield* live, 1);
    assert.include(yield* Queue.take(redrawn), "1 order will say “Closed” instead of “Open”.");

    // The next look finds it still open, so that one didn't close it.
    assert.isUndefined(yield* Effect.raceFirst(Queue.take(closed), Deferred.await(next)));

    // One more order at the same step is no other name, so the card still answers.
    yield* order("Menus");
    assert.deepInclude(yield* tap, { title: "Orders is updated" });
    assert.strictEqual(yield* live, 2);
  }).pipe(Effect.provide(layer)),
);

it.effect("a card tapped in the app is written again before the tap is answered", () =>
  Effect.gen(function* () {
    const { act, build, runCheck, seedLive } = yield* setup(passCheck);
    yield* seedLive([{ space: "orders", version: 1, body: ORDERS_V1 }]);
    const body = ORDERS_V1.replace("{open: {}, closed", "{open: {words: Running}, closed");
    yield* build.draftSave(rhea, { space: "orders", body });
    yield* runCheck("orders");
    const { card } = yield* build.askToPublish(rhea, "orders");
    const added = yield* act("rhea", [
      {
        do: "add",
        kind: "orders",
        with: { name: "Signs", total: 100 },
      },
    ]);
    assert.strictEqual(added._tag, "done", JSON.stringify(added));
    const tap = (checkId: string) => build.publish(rhea, { draftId: "orders", checkId });
    assert.strictEqual((yield* Effect.flip(tap(card.checkId))).reason, "unavailable");
    const now = (yield* build.draft(rhea, "orders")).card;
    assert.include(now?.lines.join("\n"), "1 order will say “Running” instead of “Open”.");
    assert.strictEqual((yield* Effect.flip(tap(card.checkId))).reason, "invalid_state");
    assert.strictEqual((yield* tap(now!.checkId)).version, 2);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a harmless update waits through a pause, an unfinished check and an unknown release",
  () =>
    Effect.gen(function* () {
      const { space, body: older } = yield* onlyLabelsOlder;
      const checks: CheckAsk[] = [];
      const { build, seedLive, store, engine } = yield* setup((ask) => {
        checks.push(ask);
        return Stream.empty;
      });
      const sources = starterSources().map((one) =>
        one.space === space ? { ...one, body: older } : one,
      );
      yield* seedLive(sources);
      yield* engine.pause(as("rhea"), { orgId, space, paused: true });
      yield* build.updateStarters(rhea);
      assert.isEmpty(checks);
      yield* engine.pause(as("rhea"), { orgId, space, paused: false });
      yield* build.updateStarters(rhea);
      assert.lengthOf(checks, 1);
      assert.strictEqual(checks[0]?.depth, "full");
      assert.lengthOf(yield* store.versions(orgId, space), 1);
      const future = nowReady(space).replace("name: Deals", "name: Sales");
      const company = yield* store.company(orgId);
      const done = yield* store.publish(orgId, {
        sources: sources.map((one) =>
          one.space === space ? { space, version: 2, body: future } : one,
        ),
        over: company.definition,
        by: "rhea",
        checkId: "seed-check",
        notes: [{ did: "published", space, version: 2, said: [], ready: {} }],
      });
      assert.isTrue(done.ok);
      yield* build.updateStarters(rhea);
      assert.lengthOf(checks, 1);
    }).pipe(Effect.provide(layer)),
);

it.effect("a draft arriving during a harmless update keeps the live Space as it was", () =>
  Effect.gen(function* () {
    const { build, seedLive, store, race, drafts } = yield* setup(passCheck);
    const { space, body: older } = yield* onlyLabelsOlder;
    yield* seedLive(
      starterSources().map((one) => (one.space === space ? { ...one, body: older } : one)),
    );
    const mine = older.replace("name: Deals", "name: Sales");
    race.publishing = drafts
      .save({ space, orgId, body: mine, by: "meera", rev: 1, at: 1, keepBoth: [] }, undefined)
      .pipe(Effect.orDie, Effect.asVoid);
    yield* build.updateStarters(rhea);
    assert.strictEqual((yield* drafts.get(orgId, space))?.body, mine);
    assert.lengthOf(yield* store.versions(orgId, space), 1);
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["bank", "spending"])(
  "an owner takes what is new in a ready-made %s, and all they changed themselves stays",
  (space) =>
    Effect.gen(function* () {
      const { build, seedLive, runCheck, store } = yield* setup(passCheck);
      const others = starterSources().filter((one) => one.space !== space);
      yield* seedLive([...others, { space, version: 1, body: FIRST(space) }]);
      const theirs = Object.entries(OWNERS[space]!);
      const patched = patchBody(FIRST(space), {
        set: Object.fromEntries(theirs.filter(([, value]) => value !== undefined)),
        clear: theirs.flatMap(([path, value]) => (value === undefined ? [path] : [])),
      });
      assert.isEmpty(patched.problems);
      // A story a change by hand makes untrue goes with it, as Settings has it.
      const doc = parseDocument(patched.body);
      const { c } = compileSources([...others, { space, version: 2, body: patched.body }]);
      const untrue = brokenStories(c, space);
      const stories = doc.get("examples", true) as YAMLSeq;
      stories.items = stories.items.filter((_, index) => !untrue.includes(index));
      const mine = doc.toString({ lineWidth: 0 });
      yield* seedLive([...others, { space, version: 2, body: mine }]);
      const offered = yield* build.newer(rhea, "overview", true);
      assert.strictEqual(offered.offer?.space, space);
      assert.isNotEmpty(offered.offer?.lines);
      assert.deepEqual(yield* build.newer(rhea, space, true), {});
      const dev = by("dev", false);
      assert.strictEqual(
        (yield* Effect.flip(build.newer(dev, "overview", true))).reason,
        "not_allowed",
      );
      const tap = { space, revision: offered.offer!.revision };
      assert.strictEqual((yield* Effect.flip(build.dismissNewer(dev, tap))).reason, "not_allowed");
      yield* build.dismissNewer(rhea, tap);
      assert.deepEqual(yield* build.newer(rhea, "overview", true), {});
      assert.deepEqual(yield* build.newer(meera, "overview", true), offered);
      assert.deepEqual(yield* build.newer(rhea, space), offered);

      const first = yield* build.takeNewer(meera, { space });
      if (first._tag !== "draft") throw new Error("another draft is there");
      assert.isTrue(first.draft.starterUpdate);
      assert.strictEqual(first.draft.starterRevision, tap.revision);
      assert.isTrue(
        (yield* build.draftCards(meera)).find((one) => one.draftId === space)?.starterUpdate,
      );
      const retire = { rev: first.draft.rev, savedAt: first.draft.savedAt! };
      yield* Effect.flip(
        build.dismissNewer(meera, { ...tap, retire: { ...retire, savedAt: retire.savedAt + 1 } }),
      );
      yield* build.dismissNewer(meera, { ...tap, retire });
      assert.deepEqual(yield* build.newer(meera, "overview", true), {});
      assert.deepEqual(yield* build.newer(meera, space), offered);
      assert.isEmpty(yield* build.draftCards(meera));
      const taken = yield* build.takeNewer(rhea, { space });
      if (taken._tag !== "draft") throw new Error("another draft is there");
      assert.deepEqual(taken.draft.problems, []);
      const [now, ready, had] = [taken.draft.body, nowReady(space), mine].map((body) => yaml(body));
      for (const [path, value] of theirs)
        if (!JOINED.has(path)) assert.deepEqual(partAt(now, path), value, path);
      const shown = partAt(now, "screens.home.accounts.show");
      if (space === "bank") assert.deepEqual(shown, ["name", "bank", "branch", "balance", "as_of"]);
      // Everything they left alone reads as it does in the newer text.
      const left = patchBody(ready === undefined ? "" : nowReady(space), {
        set: Object.fromEntries(
          theirs.flatMap(([path]) => {
            const value = partAt(now, path);
            return value === undefined ? [] : [[path, value]];
          }),
        ),
        clear: theirs.flatMap(([path, value]) => (value === undefined ? [path] : [])),
      });
      const bare = (tree: unknown) => ({ ...treeOf(tree), examples: undefined });
      assert.deepEqual(bare(now), bare(yaml(left.body)));
      assert.notDeepEqual(bare(now), bare(had));
      const whole = compileSources([...others, { space, version: 3, body: taken.draft.body }]);
      assert.isEmpty(brokenStories(whole.c, space));

      yield* runCheck(space);
      const { card } = yield* build.askToPublish(rhea, space);
      const both = card.lines.filter((line) => line.startsWith("Stays as you have it"));
      assert.deepEqual(both, BOTH[space] ? [`Stays as you have it: ${BOTH[space]}.`] : []);
      yield* build.publish(rhea, { draftId: space, checkId: card.checkId });
      assert.isUndefined((yield* build.newer(rhea, space)).name);
      // Undone, by a tap or by a draft of the version before it, it isn't offered again.
      yield* build.restore(rhea, { space, version: 2, over: 3 });
      assert.isUndefined((yield* build.newer(rhea, space)).name);
      yield* build.restore(rhea, { space, version: 3, over: 4 });
      yield* build.goBack(rhea, { space, version: 2 });
      yield* runCheck(space);
      const back = yield* build.askToPublish(rhea, space);
      yield* build.publish(rhea, { draftId: space, checkId: back.card.checkId });
      assert.isUndefined((yield* build.newer(rhea, space)).name);
      const [last] = yield* store.versions(orgId, space);
      assert.include(last, { version: 6, body: mine });
    }).pipe(Effect.provide(layer)),
);

/** A ready-made Spending as an earlier release might have had it, with more in it than today's. */
const HAD_MORE = patchBody(nowReady("spending"), {
  set: {
    "kinds.expenses.stages.on_hold": { words: "On hold" },
    "kinds.expenses.moves.hold": { words: "Hold", from: ["open"], to: "on_hold" },
    "kinds.expenses.moves.go_on": { words: "Go on", from: ["on_hold"], to: "open" },
    "kinds.expenses.fields.po": { words: "PO number", type: "text" },
    "kinds.expenses.fields.colour": { words: "Colour", type: "text" },
    "kinds.expenses.values.has_day": "if(blank(due), 'no', 'yes')",
  },
})
  // Untrue already, as after a change to the engine: it holds nothing back.
  .body.replace(
    "\nexamples:\n",
    "\nexamples:\n  - {say: Untrue., today: 2026-12-22, steps: [{expect: {to_pay: 5}}]}\n",
  );

it.effect.each(["partial", "none"])(
  "a field with records stays when a newer ready-made Space drops it (fit: %s)",
  (fit) =>
    Effect.gen(function* () {
      const { build, store, act } = yield* setup(passCheck);
      const body =
        fit === "partial"
          ? HAD_MORE
          : patchBody(nowReady("spending"), {
              set: { "kinds.expenses.fields.po": { words: "PO number", type: "text" } },
            }).body;
      const sources = starterSources().map((one) =>
        one.space === "spending" ? { ...one, body } : one,
      );
      const ready = {
        did: "published" as const,
        space: "spending",
        version: 1,
        said: [],
        ready: {},
      };
      const seed = { sources, over: 0, checkId: "seed", by: "rhea", notes: [ready] };
      assert.deepEqual(yield* store.publish(orgId, seed), { ok: true, definition: 1 });
      const added = yield* act("rhea", [
        {
          do: "add",
          kind: "expenses",
          with: { what: "Desk", amount: 4000, currency: "INR", po: "PO-1" },
        },
      ]);
      assert.strictEqual(added._tag, "done", JSON.stringify(added));

      if (fit === "none") {
        const error = yield* Effect.flip(build.takeNewer(rhea, { space: "spending" }));
        assert.isTrue(error.updateConflict);
        assert.deepEqual(error.conflicts, { stays: ["“PO number” on expenses"], leaves: [] });
        assert.isEmpty(yield* build.draftCards(rhea));
        return;
      }
      const taken = yield* build.takeNewer(rhea, { space: "spending" });
      if (taken._tag !== "draft") throw new Error("another draft is there");
      const { fields, stages, moves, values } = treeOf(
        partAt(yaml(taken.draft.body), "kinds.expenses"),
      );
      assert.includeMembers(Object.keys(treeOf(fields)), ["po"]);
      assert.notInclude(Object.keys(treeOf(fields)), "colour");
      assert.notInclude(Object.keys(treeOf(values)), "has_day");
      // Whoever is at the step can still leave it.
      assert.include(Object.keys(treeOf(stages)), "on_hold");
      assert.includeMembers(Object.keys(treeOf(moves)), ["hold", "go_on"]);

      const owner = {
        build,
        orgId,
        asker: { ...rhea, home: "INR" },
        own: true,
        wakeupId: "w",
        woken: false,
      };
      const waiting = yield* build.draftSave(rhea, {
        space: "spending",
        body: `# Mine\n${taken.draft.body}`,
        rev: taken.draft.rev,
      });
      assert.isEmpty(waiting.problems);
      assert.isNotEmpty(taken.draft.conflicts?.stays);
      assert.isUndefined(waiting.starterUpdate);
      assert.isUndefined(waiting.conflicts);
      yield* Effect.flip(
        build.dismissNewer(rhea, {
          space: "spending",
          revision: taken.draft.starterRevision!,
          retire: { rev: waiting.rev, savedAt: waiting.savedAt! },
        }),
      );
      assert.strictEqual((yield* build.takeNewer(rhea, { space: "spending" }))._tag, "waits");
      const refused = yield* Effect.flip(
        Tools.draftSpace(owner, { space: "spending", ready: true }),
      );
      assert.include(refused.message, "isn't live yet");
      yield* build.discard(rhea, { space: "spending", rev: waiting.rev });
      const drafted = yield* Tools.draftSpace(owner, { space: "spending", ready: true });
      assert.isTrue(drafted.ok);
      assert.include(
        drafted.next,
        "Stays as you have it: “on hold” on expenses and “PO number” on expenses.",
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "starter update does not offer or draft an update when live records violate an owner rule via a changed value",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-12-22T12:00:00.000Z"));
      const { seedLive, act, build } = yield* setup(passCheck);
      // Real shipped Bank before/bank.2 -> bank.yaml changes last_mailed from last arrival to latest alert date.
      const ownBank = patchBody(bodyOf("before/bank.2"), {
        set: {
          "kinds.accounts.fields.closed_on": { words: "Closed on", type: "date" },
          "kinds.accounts.rules.closed": {
            say: "Closing day can't be before the last balance alert.",
            is: "blank(closed_on) or blank(last_mailed) or closed_on >= last_mailed",
          },
        },
      }).body;
      yield* seedLive(
        starterSources().map((one) => (one.space === "bank" ? { ...one, body: ownBank } : one)),
      );
      // Oct 3 alert arrived first, Oct 1 alert arrived later -> old last_mailed is Oct 1, so Oct 2 closing passes;
      // under shipped bank.yaml last_mailed becomes Oct 3, breaking the owner's closed rule.
      const added = yield* act("rhea", [
        {
          do: "add",
          kind: "accounts",
          as: "acc",
          with: { name: "Reserve", opened_on: "2026-09-01", closed_on: "2026-10-02" },
        },
        {
          do: "add",
          kind: "bank_alerts",
          with: {
            account: "$acc",
            at: "2026-10-03T10:00",
            balance: 500,
            came: "2026-10-03T10:01",
          },
        },
        {
          do: "add",
          kind: "bank_alerts",
          with: {
            account: "$acc",
            at: "2026-10-01T10:00",
            balance: 400,
            came: "2026-10-04T10:01",
          },
        },
      ]);
      assert.strictEqual(added._tag, "done", JSON.stringify(added));

      // Must neither offer the breaking update nor save a failing draft.
      assert.isUndefined((yield* build.newer(rhea, "bank")).offer);
      const err = yield* build.takeNewer(rhea, { space: "bank" }).pipe(Effect.flip);
      assert.isTrue(err.updateConflict);
      assert.deepStrictEqual(yield* build.draftCards(rhea), []);
    }).pipe(
      Effect.provide(
        SpaceEngine.layer.pipe(
          Layer.provideMerge(SpaceRecords.layer),
          Layer.provideMerge(AvalonPersistence.layer),
          Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })),
          Layer.provideMerge(
            ServerConfig.layerTest(process.cwd(), { prefix: "avalon-space-bank-" }),
          ),
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    ),
);

/** What a company's old lists had that no ready-made Space has a place for, as the move added it. */
const TEXT = { type: "text" };
const DAY = { type: "date" };
const PERSON = { type: "person", agents: true };
const MOVED: ReadonlyArray<{
  readonly space: string;
  readonly kind: string;
  readonly fields: Readonly<Record<string, object>>;
  /** The lists of names the move added them to. */
  readonly named: ReadonlyArray<string>;
  readonly also?: Readonly<Record<string, unknown>>;
}> = [
  {
    space: "bank",
    kind: "accounts",
    fields: { branch_client: { type: "link", to: "clients" }, signed_by: PERSON },
    named: [],
    also: { "uses.clients": {} },
  },
  {
    space: "clients",
    kind: "contacts",
    fields: { birthday: DAY },
    named: ["roles.sales.contacts.show", "screens.contact.top.record"],
  },
  {
    space: "plans",
    kind: "dates",
    fields: { portal: TEXT, filed_by: PERSON },
    named: ["roles.team.dates.show", "screens.date.body.record"],
  },
  {
    space: "tasks",
    kind: "tasks",
    fields: { sprint: TEXT, points: { type: "number", signed: true, places: 0 }, reviewer: PERSON },
    named: ["screens.task.top.record"],
    also: { "kinds.tasks.words.many": "To-dos" },
  },
  {
    space: "invoices",
    kind: "invoices",
    fields: {
      po: TEXT,
      cost_centre: TEXT,
      sent_on: DAY,
      agent: { type: "link", to: "contacts" },
    },
    named: ["roles.project_lead.invoices.show", "screens.invoice.top.record"],
    also: { "uses.contacts": {} },
  },
  {
    space: "spending",
    kind: "expenses",
    fields: Object.fromEntries([..."abcdefghijklmn"].map((one) => [`extra_${one}`, TEXT])),
    named: [
      "roles.team.expenses.show",
      "roles.project_lead.expenses.show",
      "screens.expense.top.record",
    ],
  },
];
/** A company as the move made it before versions wrote down what they go by. */
const movedCompany = (one: (typeof BEFORE)[number] = "before/bank.1"): ReadonlyArray<Source> => {
  const began = [
    one,
    "before/bank.1",
    "before/invoices.2",
    "before/overview.1",
    "before/plans.1",
    "before/spending.2",
  ] as const;
  return STARTERS.map((space) => {
    const body = bodyOf(began.find((had) => had.startsWith(`before/${space}.`)) ?? space);
    const moved = MOVED.find((one) => one.space === space);
    if (moved === undefined) return { space, version: 1, body };
    const { kind, fields, named, also } = moved;
    const names = Object.keys(fields);
    const tree: unknown = parseYaml(body);
    const at = (path: string) =>
      path.split(".").reduce<unknown>((held, step) => treeOf(held)[step], tree) as string[];
    const { body: grown, problems } = patchBody(body, {
      set: {
        ...also,
        ...Object.fromEntries(
          names.map((name) => [`kinds.${kind}.fields.${name}`, { words: name, ...fields[name] }]),
        ),
        ...Object.fromEntries(named.map((path) => [path, [...at(path), ...names]])),
      },
    });
    assert.isEmpty(problems);
    // The move changed the numbers and left the examples as they were, so theirs are wrong since.
    return { space, version: 1, body: grown.replace("INV/{company_year}/{000}", "AMB/{0000}") };
  });
};

it.effect.each([
  {
    space: "bank",
    kind: "accounts",
    says: "Mail can now add bank alerts, only from senders you turn on",
  },
  {
    space: "spending",
    kind: "expenses",
    says: "A bill that comes in paid now also adds to payments made",
  },
  { space: "invoices", kind: "invoices", says: "“issue” works differently on invoices" },
  { space: "tasks", kind: "tasks", says: undefined },
])("a moved company that wrote nothing down is offered a newer $space", ({ space, kind, says }) =>
  Effect.gen(function* () {
    const { build, runCheck, seedLive } = yield* setup(passCheck);
    const sources = movedCompany();
    yield* seedLive(sources);
    const { name: newer } = yield* build.newer(rhea, space);
    if (says === undefined) {
      const none = yield* Effect.flip(build.takeNewer(rhea, { space }));
      assert.include(none.message, "Nothing is new");
      return assert.isUndefined(newer);
    }
    assert.isDefined(newer);
    const taken = yield* build.takeNewer(rhea, { space });
    if (taken._tag !== "draft") throw new Error("another draft is there");
    assert.isEmpty(taken.draft.problems);
    const at = (body: string) => treeOf(partAt(yaml(body), `kinds.${kind}.fields`));
    const [now, mine] = [
      at(taken.draft.body),
      at(sources.find((one) => one.space === space)!.body),
    ];
    // A field they left as it shipped takes the newer one; one of their own stays word for word.
    const [ours, shipped] = [at(nowReady(space)), textsBefore(space).map(at)];
    for (const [name, field] of Object.entries(mine)) {
      const isShipped = shipped.some((one) => NodeUtil.isDeepStrictEqual(one[name], field));
      assert.deepEqual(now[name], isShipped && ours[name] ? ours[name] : field, name);
      // Even when a shipped field changes, none of the existing choices can disappear.
      const had = treeOf(field).of;
      if (Array.isArray(had)) assert.includeMembers(treeOf(now[name]).of as string[], had, name);
    }
    assert.includeMembers(
      Object.keys(now),
      MOVED.flatMap((one) => (one.kind === kind ? Object.keys(one.fields) : [])),
    );
    assert.includeMembers(Object.keys(now), Object.keys(at(nowReady(space))));
    yield* runCheck(space);
    const { card } = yield* build.askToPublish(rhea, space);
    assert.isTrue(
      card.lines.some((line) => line.startsWith(says)),
      card.lines.join("\n"),
    );
    assert.isFalse(card.lines.some((line) => line.includes("can't name")));
    if (space !== "bank") return;
    // Our own words first, what mail may do in sight, and no name of what nobody is shown.
    assert.deepEqual(card.says?.news, [
      "Bookkeepers can now see account balances.",
      "Statement lines must fall within the statement period. Remove a bank match before reversing a payment.",
      "New accounts start today. Bookkeepers can match bank lines to income.",
    ]);
    assert.deepEqual(card.says?.itself, [
      "Mail can now add bank alerts, only from senders you turn on under Manage, From mail.",
    ]);
    assert.deepEqual(
      card.says?.rest.map((one) => one.about),
      [undefined, "Accounts", "Statements", "Totals"],
    );
    assert.include(card.says?.who.join(" "), "Can't see last mailed on accounts.");
    assert.notMatch(
      JSON.stringify({ ...card.says, who: undefined }),
      /last mailed|by mail|stale|mail read/,
    );
  }).pipe(Effect.provide(layer)),
);

it("every starter change says what people get, or explicitly says nothing changes for them", () => {
  for (const { space, body } of starterSources()) {
    const revision = NodeCrypto.createHash("sha256").update(body).digest("hex").slice(0, 16);
    const updates = avalonStarterUpdates[space];
    assert.strictEqual(
      updates?.[0]?.[0],
      revision,
      `Prepend ["${revision}", msg("…")] for ${space} in avalonStarterUpdates, or null for no visible change.`,
    );
    for (const [, line] of updates!) if (line !== null) assert.isNotEmpty(line.trim());
  }
});

it("an owner sees up to three changes since the starter they took, newest first", () => {
  const updates = [
    ["5", "five"],
    ["4", null],
    ["3", "three"],
    ["2", "two"],
    ["1", "one"],
  ] as const;
  assert.deepEqual(avalonStarterNews(updates, "0"), ["five", "three", "two"]);
  assert.deepEqual(avalonStarterNews(updates, "2"), ["five", "three"]);
  assert.deepEqual(avalonStarterNews(updates, "5"), []);
});

/** What shipped before versions wrote down the text they go by. Nothing is ever added here. */
const SHIPPED = {
  bank: ["a893c65e5c739d83", "4a36cc0b31d7715a"],
  clients: ["632aeffba5e21314"],
  deals: ["08faacc8e0197d33"],
  invoices: ["e01a45abb54cccb1", "1efbb29c48243fe5", "d7ba904f1dc0c152"],
  overview: ["dd3570047f1dc671"],
  plans: ["0dec51f66fa565fc"],
  projects: ["0d9d4cdcb5d2d373"],
  spending: ["0d890faa45b00738", "8916bd7fb0c1dfc0", "bc921e60938fafbc"],
  tasks: ["8a8114569b947057"],
};
it("a ready-made Space that is changed leaves the text it had behind, in starters/before", () => {
  for (const [space, shipped] of Object.entries(SHIPPED)) {
    const held = textsBefore(space).map((body) =>
      NodeCrypto.createHash("sha256").update(body).digest("hex").slice(0, 16),
    );
    assert.includeMembers(held, shipped, space);
  }
});

/** What the examples say of tips, with one that isn't so. */
const UNTRUE = TIPS("desk").replace("tipped: 30", "tipped: 31");
it.effect(
  "an example untrue already in a Space nobody touches stops no other, and shows nothing",
  () =>
    Effect.gen(function* () {
      const { build, seedLive, runCheck } = yield* setup();
      yield* seedLive([
        { space: "front", version: 1, body: TIPS("front") },
        { space: "desk", version: 1, body: UNTRUE },
      ]);
      const told = Effect.fnUntraced(function* (space: string, body: string) {
        yield* build.draftSave(rhea, { space, body });
        return (yield* runCheck(space)).report;
      });
      const plain = yield* told("front", TIPS("front").replace("name: Front", "name: Reception"));
      assert.strictEqual(plain.result, "passed");
      assert.include(plain.notices.join(" "), "examples in Desk were untrue already");
      // Always untrue, it would be of any mistake too, so it notices none.
      const more = TIPS("front").replace(
        "figures:\n",
        `    values:\n      twice: "amount + amount"\nfigures:\n`,
      );
      const unshown = yield* told("front", more);
      assert.strictEqual(unshown.result, "failed");
      assert.include(unshown.problems[0]!.say, "No example would notice");
      // Its own still has to come out as told.
      const own = yield* told("desk", UNTRUE.replace("name: Desk", "name: Bar"));
      assert.strictEqual(own.result, "failed");
    }).pipe(Effect.provide(layer)),
);

/** Adds what a tip comes to with the house's share, to the tips another Space keeps. */
const SHARE = (more: string) => `space: share
name: Share
uses:
  desk_tips:
    values:
      half: "round(amount / 2)"
${more}figures: {}
examples:
  - say: Half of ten is five.
    today: 2026-12-22
    steps:
      - {add: desk_tips, as: a, with: {why: Lunch, amount: 10}}
      - {expect: {a.half: 5}}
`;
it.effect("going back can't break an example that is true live in another Space", () =>
  Effect.gen(function* () {
    const { build, seedLive, runCheck } = yield* setup();
    const reads = TIPS("desk")
      .replace("- {expect: {tipped: 30}}", "- {expect: {tipped: 30, first.fee: 2}}")
      .replace(
        "{add: desk_tips, with: {why: Lunch",
        "{add: desk_tips, as: first, with: {why: Lunch",
      );
    yield* seedLive([
      { space: "desk", version: 1, body: TIPS("desk") },
      { space: "share", version: 1, body: SHARE("") },
    ]);
    yield* seedLive([
      { space: "desk", version: 2, body: reads },
      { space: "share", version: 2, body: SHARE('      fee: "round(amount / 5)"\n') },
    ]);
    yield* build.goBack(rhea, { space: "share", version: 1 });
    const { report } = yield* runCheck("share");
    assert.strictEqual(report.result, "failed");
    assert.include(JSON.stringify(report.problems), "fee");
  }).pipe(Effect.provide(layer)),
);

const JOB = (role: string, more = "", example = "expect: {a.big: 'yes'}") => `space: jobs
name: Jobs
kinds:
  jobs:
    title: name
    fields:
      name: {type: text, need: true}
      size: {type: number, need: true}
      pay: {type: money}
    values:
      big: "if(size > 5, 'yes', 'no')"
${more}roles:
  team:
    jobs: ${role}
examples:
  - say: A big one.
    today: 2026-12-22
    steps:
      - {add: jobs, as: a, with: {name: Hall, size: 9}}
      - {${example}}
`;
const joinedText = Effect.fnUntraced(function* (base: string, mine: string, ready: string) {
  const joined = yield* joinReady({ base, mine, ready });
  const told = joined.stories.map((story) => ({ story, pick: 0 }));
  return {
    stays: joined.stays,
    stories: joined.stories,
    now: yaml(joined.write(joined.parts, told)),
  };
});
it.effect("a role both changed stays as the owner has it, whole", () =>
  Effect.gen(function* () {
    // Without a list a role is shown all, so theirs narrowed it.
    const { now, stays } = yield* joinedText(
      JOB("{see: all, do: []}"),
      JOB("{see: all, show: [name], do: []}"),
      JOB("{see: all, show: [name, size, pay], do: [add]}", '      small: "size < 2"\n'),
    );
    assert.deepEqual(partAt(now, "roles.team.jobs"), { see: "all", show: ["name"], do: [] });
    assert.deepInclude(stays, ["roles", "team", "jobs"]);
    assert.isDefined(partAt(now, "kinds.jobs.values.small"));
  }),
);
it.effect("an example an owner edited is never lost to a newer text", () =>
  Effect.gen(function* () {
    const old = JOB("{see: all, do: []}");
    const mine = old.replace("size: 9", "size: 7");
    const newer = JOB("{see: all, do: []}", '      small: "size < 2"\n');
    const { now } = yield* joinedText(old, mine, newer);
    assert.include(JSON.stringify(partAt(now, "examples")), '"size":7');
    // Even where the newer text tells it another way or no longer: it then holds back what breaks it.
    for (const other of [
      newer.replace("size: 9", "size: 8"),
      newer.replace("A big one.", "Else."),
    ]) {
      const { stories } = yield* joinedText(old, mine, other);
      assert.isTrue(stories.find((one) => one.say === "A big one.")!.holds);
    }
  }),
);

it.effect(
  "a change made to the draft ends what its card said, and a new text goes by nothing",
  () =>
    Effect.gen(function* () {
      const { build, runCheck, seedLive } = yield* setup(passCheck);
      const others = starterSources().filter((one) => one.space !== "bank");
      const stale =
        "if(blank(last_confirmed), 'yes', if(days(last_confirmed, today) > 14, 'yes', 'no'))";
      const mine = patchBody(FIRST("bank"), { set: { "kinds.accounts.values.stale": stale } }).body;
      yield* seedLive([...others, { space: "bank", version: 1, body: FIRST("bank") }]);
      yield* seedLive([...others, { space: "bank", version: 2, body: mine }]);
      const lines = Effect.gen(function* () {
        yield* runCheck("bank");
        return (yield* build.askToPublish(rhea, "bank")).card;
      });
      yield* build.takeNewer(rhea, { space: "bank" });
      assert.include((yield* lines).lines.join(" "), "Stays as you have it: “stale”");
      yield* build.patch(rhea, { space: "bank", set: { name: "Money box" } });
      assert.notInclude((yield* lines).lines.join(" "), "Stays as you have it");
      const { rev } = yield* build.draft(rhea, "bank");
      yield* build.draftSave(rhea, {
        space: "bank",
        body: mine.replace("name: Bank", "name: Box"),
        rev,
      });
      const card = yield* lines;
      yield* build.publish(rhea, { draftId: "bank", checkId: card.checkId });
      assert.isDefined((yield* build.newer(rhea, "bank")).name);
    }).pipe(Effect.provide(layer)),
);

it.effect.each(BEFORE)("a moved company that changed nothing in %s is told of no change", (began) =>
  Effect.gen(function* () {
    const { build, runCheck, seedLive } = yield* setup(passCheck);
    const [, space = ""] = /^before\/(\w+)\./.exec(began)!;
    yield* seedLive(movedCompany(began));
    yield* build.takeNewer(rhea, { space });
    yield* runCheck(space);
    const { card } = yield* build.askToPublish(rhea, space);
    assert.notInclude(card.lines.join(" "), "may be your own change");
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a budget already on the books stays active and keeps its chosen days after upgrading Plans",
  () =>
    Effect.gen(function* () {
      const { seedLive, act, build, runCheck, store } = yield* setup(passCheck);
      const space = "plans";
      yield* seedLive(
        starterSources().map((one) => (one.space === space ? { ...one, body: FIRST(space) } : one)),
      );
      const days = { month: "2026-12-01", month_ends: "2026-12-31" };
      const old = yield* act("rhea", [
        { do: "add", kind: "budgets", with: { ...days, category: "meals", limit: 100 } },
      ]);
      assert.strictEqual(old._tag, "done", JSON.stringify(old));
      yield* build.takeNewer(rhea, { space });
      yield* runCheck(space);
      const { card } = yield* build.askToPublish(rhea, space);
      yield* build.publish(rhea, { draftId: space, checkId: card.checkId });
      const owner = { id: "rhea", owner: true, roles: [] };
      const budget = yield* store.record(orgId, owner, "budgets:1");
      assert.strictEqual(budget?.stage, "active");
      assert.include(budget?.cells, { ...days, alerts: null, runs: "chosen days" });
    }).pipe(Effect.provide(layer)),
);

it.effect("Spending keeps old repayments without a payee and locks new ones to the recipient", () =>
  Effect.gen(function* () {
    const { seedLive, act, build, runCheck, store } = yield* setup(passCheck);
    const space = "spending";
    yield* seedLive(
      starterSources().map((one) =>
        one.space === space ? { ...one, body: bodyOf("before/spending.3") } : one,
      ),
    );
    const old = yield* act("rhea", [
      {
        do: "add",
        kind: "expenses",
        as: "taxi",
        with: {
          what: "Taxi",
          amount: 100,
          funded_by: "rhea",
          payback: "owed",
          bought: "2026-12-19",
        },
      },
      {
        do: "add",
        kind: "money_out",
        with: {
          expense: "$taxi",
          how: "paid back",
          amount: 40,
          paid_on: "2026-12-22",
        },
      },
    ]);
    assert.strictEqual(old._tag, "done", JSON.stringify(old));
    yield* build.takeNewer(rhea, { space });
    yield* runCheck(space);
    const { card } = yield* build.askToPublish(rhea, space);
    yield* build.publish(rhea, { draftId: space, checkId: card.checkId });
    const owner = { id: "rhea", owner: true, roles: [] };
    assert.isNull((yield* store.record(orgId, owner, "money_out:1"))?.cells.payee);
    const id = "expenses:1";
    const paid = yield* act("rhea", [
      { do: "edit", id, with: { notes: "Airport", category: "travel" } },
      { do: "add", kind: "money_out", with: { expense: id, amount: 60, paid_on: "2026-12-22" } },
    ]);
    assert.strictEqual(paid._tag, "done", JSON.stringify(paid));
    assert.strictEqual((yield* store.record(orgId, owner, "money_out:2"))?.cells.payee, "rhea");
    assert.include(yield* act("rhea", [{ do: "edit", id, with: { funded_by: "meera" } }]), {
      _tag: "refused",
      say: "Take the payment back before changing who paid.",
    });
  }).pipe(Effect.provide(layer)),
);

it.effect("what an owner put back to an older wording is named on the card", () =>
  Effect.gen(function* () {
    const { build, seedLive } = yield* setup(passCheck);
    const sources = movedCompany("before/spending.3").map((one) =>
      one.space === "spending"
        ? {
            ...one,
            body: patchBody(one.body, { set: { "screens.home.all.total": "amount" } }).body,
          }
        : one,
    );
    yield* seedLive(sources);
    yield* build.takeNewer(rhea, { space: "spending" });
    yield* Stream.runDrain(build.check(rhea, "spending"));
    const { card } = yield* build.askToPublish(rhea, "spending");
    assert.include(card.lines.join(" "), "Replaces what may be your own change: “All expenses”.");
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "Invoices keeps old sent invoices and credit notes intact after upgrading, freezes blanks and reverse charge, and shows project leads issued details",
  () =>
    Effect.gen(function* () {
      const { store, engine, build, seedLive, runCheck, act } = yield* setup(passCheck);
      const space = "invoices";
      const owner = { id: "rhea", owner: true, roles: [] };
      const lead = { id: "meera", owner: false, roles: ["project_lead"] };
      const prior: Readonly<Record<string, string>> = {
        bank: "before/bank.1",
        invoices: "before/invoices.3",
        overview: "before/overview.1",
        plans: "before/plans.1",
        spending: "before/spending.2",
      };
      yield* seedLive(
        STARTERS.map((s) => ({
          space: s,
          version: 1,
          body: bodyOf(prior[s] ?? s),
        })),
      );
      yield* setProfile(
        orgId,
        { _tag: "person", personId: rhea.personId },
        {
          country: "IN",
          gstin: "29AAAAA1111A1Z5",
          placeOfSupply: "Karnataka",
          homeCurrency: "INR",
          tax: { name: "GST", rate: "18", pricesInclude: false },
        },
        undefined,
      );
      const before = yield* act("rhea", [
        {
          do: "add",
          kind: "clients",
          as: "c",
          with: {
            name: "Kaveri Foods",
            address: "Old Road",
            gstin: "29BBBBB2222B1Z5",
            place_of_supply: "Karnataka",
          },
        },
        { do: "add", kind: "clients", as: "bare", with: { name: "Bare Co" } },
        {
          do: "add",
          kind: "clients",
          as: "rc",
          with: { name: "Freight Desk", accounts_for_tax: "yes", place_of_supply: "Karnataka" },
        },
        {
          do: "add",
          kind: "projects",
          as: "proj",
          with: { name: "Retainer work", client: "$c", lead: "meera", people: ["meera"] },
        },
        {
          do: "add",
          kind: "invoices",
          as: "oldInv",
          with: { what: "Old work", client: "$c", typed_total: 118_000, tax_percent: 18 },
        },
        { do: "move", id: "$oldInv", by: "issue", with: { issued: "2026-12-01" } },
        {
          do: "add",
          kind: "invoices",
          as: "oldBare",
          with: { what: "Old exempt", client: "$bare", typed_total: 50_000, tax_percent: 0 },
        },
        { do: "move", id: "$oldBare", by: "issue", with: { issued: "2026-12-01" } },
        {
          do: "add",
          kind: "credit_notes",
          as: "oldCn",
          with: { invoice: "$oldBare", amount: 10_000 },
        },
        { do: "move", id: "$oldCn", by: "issue", with: { issued: "2026-12-02" } },
        {
          do: "add",
          kind: "invoices",
          as: "oldRc",
          with: { what: "Old freight", client: "$rc", typed_total: 100_000, tax_percent: 0 },
        },
        { do: "move", id: "$oldRc", by: "issue", with: { issued: "2026-12-01" } },
      ]);
      assert.strictEqual(before._tag, "done", JSON.stringify(before));
      if (before._tag !== "done") return;
      const idOf = (alias: string) => before.wrote.find((w) => w.as === alias)!.id;
      const clientId = idOf("c");
      const bareId = idOf("bare");
      const rcId = idOf("rc");
      const projId = idOf("proj");
      const oldInvId = idOf("oldInv");
      const oldBareId = idOf("oldBare");
      const oldCnId = idOf("oldCn");
      const oldRcId = idOf("oldRc");
      assert.strictEqual(
        (yield* act("rhea", [
          { do: "move", id: oldInvId, by: "correct", with: { typed_total: 120_000 } },
        ]))._tag,
        "done",
      );
      assert.strictEqual(
        (yield* act("rhea", [
          { do: "move", id: oldInvId, by: "correct_tax", with: { typed_tax: 20_000 } },
        ]))._tag,
        "done",
      );

      // Fill in Bare Co's Karnataka place BEFORE upgrading: old credit note keeps blank place and old invoice keeps same_state='no'.
      assert.strictEqual(
        (yield* act("rhea", [
          {
            do: "edit",
            id: bareId,
            with: { address: "Later St", gstin: "29DDDDD4444D1Z5", place_of_supply: "Karnataka" },
          },
        ]))._tag,
        "done",
      );
      assert.isNull((yield* store.record(orgId, owner, oldCnId))?.cells.place);
      assert.strictEqual((yield* store.record(orgId, owner, oldBareId))?.cells.same_state, "no");

      yield* build.takeNewer(rhea, { space });
      yield* runCheck(space);
      const { card } = yield* build.askToPublish(rhea, space);
      yield* build.publish(rhea, { draftId: space, checkId: card.checkId });

      // Old credit note keeps blank place and old invoice keeps same_state='no' after update.
      assert.isNull((yield* store.record(orgId, owner, oldCnId))?.cells.place);
      assert.strictEqual((yield* store.record(orgId, owner, oldBareId))?.cells.same_state, "no");
      assert.strictEqual(
        (yield* act("rhea", [{ do: "edit", id: rcId, with: { accounts_for_tax: "no" } }]))._tag,
        "done",
      );
      assert.include((yield* store.record(orgId, owner, oldRcId))?.cells, {
        pays_own_tax: "yes",
        reverse_charge: "Yes",
      });

      // New repeating invoice + new invoice with blank address/tax number.
      const added = yield* act("rhea", [
        { do: "add", kind: "clients", as: "empty", with: { name: "Empty Co" } },
        {
          do: "add",
          kind: "invoices",
          as: "blankNew",
          with: { what: "No details", client: "$empty", typed_total: 40_000, tax_percent: 0 },
        },
        { do: "move", id: "$blankNew", by: "issue", with: { issued: "2027-01-31" } },
        {
          do: "add",
          kind: "invoices",
          as: "jan",
          with: {
            what: "Retainer",
            client: clientId,
            project: projId,
            typed_total: 118_000,
            tax_percent: 18,
            due: "2027-01-31",
            repeat_every: "month",
          },
        },
      ]);
      assert.strictEqual(added._tag, "done", JSON.stringify(added));
      if (added._tag !== "done") return;
      const emptyId = added.wrote.find((w) => w.as === "empty")!.id;
      const blankNewId = added.wrote.find((w) => w.as === "blankNew")!.id;
      const janId = added.wrote.find((w) => w.as === "jan")!.id;
      const issuedJan = yield* act("rhea", [
        { do: "move", id: janId, by: "issue", with: { issued: "2027-01-31" } },
      ]);
      assert.strictEqual(issuedJan._tag, "done", JSON.stringify(issuedJan));
      if (issuedJan._tag !== "done") return;
      const febId = issuedJan.wrote.find((w) => w.kind === "invoices" && w.id !== janId)!.id;
      // Issuing a client-linked draft shows the four nonblank saved billing details in History, not the tax flag.
      const janHistory = yield* engine.history(as("rhea"), { orgId, record: janId, limit: 10 });
      const issueFields = janHistory.entries[0]?.changes.map((c) => c.field) ?? [];
      assert.includeMembers(issueFields, [
        "issued_to_name",
        "issued_to_address",
        "issued_to_tax_number",
        "issued_to_place",
      ]);
      assert.notInclude(issueFields, "customer_pays_tax");

      // Move Kaveri and turn on reverse charge; fill in Empty Co's details later.
      assert.strictEqual(
        (yield* act("rhea", [
          {
            do: "edit",
            id: clientId,
            with: {
              name: "Kaveri Kitchens",
              address: "New Street",
              gstin: "27CCCCC3333C1Z5",
              place_of_supply: "Maharashtra",
              accounts_for_tax: "yes",
            },
          },
          {
            do: "edit",
            id: emptyId,
            with: { address: "Added Rd", gstin: "27EEEEE5555E1Z5", place_of_supply: "Maharashtra" },
          },
        ]))._tag,
        "done",
      );

      // Old sent invoice, new sent invoice, and blank-details sent invoice all stay frozen.
      const oldRow = yield* store.record(orgId, owner, oldInvId);
      const janRow = yield* store.record(orgId, owner, janId);
      const febRow = yield* store.record(orgId, owner, febId);
      const blankNewRow = yield* store.record(orgId, owner, blankNewId);
      assert.include(oldRow?.cells, {
        billed_name: "Kaveri Foods",
        billed_address: "Old Road",
        billed_tax_number: "29BBBBB2222B1Z5",
        billed_place: "Karnataka",
        total: 120_000,
        tax: 20_000,
      });
      // Old History entries from removed correct/correct_tax moves still load cleanly and Undo refuses safely.
      const oldHistory = yield* engine.history(as("rhea"), { orgId, record: oldInvId, limit: 20 });
      assert.include(
        oldHistory.entries.map((e) => e.summary),
        "Changed Tax",
      );
      assert.include(
        oldHistory.entries.map((e) => e.summary),
        "Changed Total, tax included",
      );
      assert.include(
        yield* engine.undo(as("rhea"), { orgId, requestId: "undo-old-correct", record: oldInvId }),
        {
          _tag: "refused",
          say: "This is Issued, so nothing in it can change. There is no way back from there.",
        },
      );
      assert.strictEqual(
        (yield* act("rhea", [
          { do: "move", id: oldInvId, by: "correct", with: { typed_total: 100_000 } },
        ]))._tag,
        "refused",
      );
      assert.include(janRow?.cells, {
        billed_name: "Kaveri Foods",
        billed_address: "Old Road",
        billed_tax_number: "29BBBBB2222B1Z5",
        billed_place: "Karnataka",
        same_state: "yes",
        in_halves: "yes",
        pays_own_tax: "no",
        reverse_charge: "No",
      });
      assert.isNull(blankNewRow?.cells.billed_address);
      assert.isNull(blankNewRow?.cells.billed_tax_number);
      assert.isNull(blankNewRow?.cells.billed_place);
      // Next repeat draft follows Kaveri's current details.
      assert.isNull(febRow?.cells.bill_to_address);
      assert.include(febRow?.cells, {
        billed_name: "Kaveri Kitchens",
        billed_address: "New Street",
        billed_tax_number: "27CCCCC3333C1Z5",
        billed_place: "Maharashtra",
        same_state: "no",
        in_halves: "no",
        pays_own_tax: "yes",
      });
      // Project lead sees the four frozen issued_to_* fields on the project's issued invoice.
      const leadRow = yield* store.record(orgId, lead, janId);
      assert.include(leadRow?.cells, {
        issued_to_name: "Kaveri Foods",
        issued_to_address: "Old Road",
        issued_to_tax_number: "29BBBBB2222B1Z5",
        issued_to_place: "Karnataka",
      });
    }).pipe(Effect.provide(onDisk)),
);

it.effect(
  "a customized Invoices that edited Correct upgrades cleanly without breaking old records",
  () =>
    Effect.gen(function* () {
      const { store, build, seedLive, runCheck, act } = yield* setup(passCheck);
      const owner = { id: "rhea", owner: true, roles: [] };
      const prior: Readonly<Record<string, string>> = {
        bank: "before/bank.1",
        invoices: "before/invoices.3",
        overview: "before/overview.1",
        plans: "before/plans.1",
        spending: "before/spending.2",
      };
      const customInvoices = patchBody(bodyOf("before/invoices.3"), {
        set: {
          "kinds.invoices.moves.correct.words": "Fix amount",
          "kinds.invoices.values.note_now":
            "if(tax > 0, if(abroad = 'yes', company.taxed_export_note, ''), if(pays_own_tax = 'yes', 'Customer remits GST.', if(company.tax_registered = 'no', company.not_registered_note, if(abroad = 'yes', company.export_note, ''))))",
        },
      }).body;
      yield* seedLive(
        STARTERS.map((s) => ({
          space: s,
          version: 1,
          body: s === "invoices" ? customInvoices : bodyOf(prior[s] ?? s),
        })),
      );
      yield* setProfile(
        orgId,
        { _tag: "person", personId: rhea.personId },
        {
          country: "IN",
          gstin: "29AAAAA1111A1Z5",
          placeOfSupply: "Karnataka",
          homeCurrency: "INR",
          tax: { name: "GST", rate: "18", pricesInclude: false },
        },
        undefined,
      );
      const made = yield* act("rhea", [
        {
          do: "add",
          kind: "clients",
          as: "rc",
          with: { name: "Freight Desk", accounts_for_tax: "yes" },
        },
        {
          do: "add",
          kind: "invoices",
          as: "inv",
          with: { what: "Audit", typed_total: 50_000, tax_percent: 0 },
        },
        { do: "move", id: "$inv", by: "issue", with: { issued: "2026-12-01" } },
        {
          do: "add",
          kind: "invoices",
          as: "oldRc",
          with: { what: "Old haul", client: "$rc", typed_total: 100_000, tax_percent: 0 },
        },
        { do: "move", id: "$oldRc", by: "issue", with: { issued: "2026-12-01" } },
      ]);
      assert.strictEqual(made._tag, "done", JSON.stringify(made));
      if (made._tag !== "done") return;
      const rcId = made.wrote.find((w) => w.as === "rc")!.id;
      const invId = made.wrote.find((w) => w.as === "inv")!.id;
      const oldRcId = made.wrote.find((w) => w.as === "oldRc")!.id;
      assert.strictEqual(
        (yield* act("rhea", [
          { do: "move", id: invId, by: "correct", with: { typed_total: 45_000 } },
        ]))._tag,
        "done",
      );

      yield* build.takeNewer(rhea, { space: "invoices" });
      yield* runCheck("invoices");
      const { card } = yield* build.askToPublish(rhea, "invoices");
      yield* build.publish(rhea, { draftId: "invoices", checkId: card.checkId });

      // Both old and newly issued custom-note reverse-charge invoices keep reverse_charge='Yes'.
      const freshRc = yield* act("rhea", [
        {
          do: "add",
          kind: "invoices",
          as: "newRc",
          with: { what: "New haul", client: rcId, typed_total: 100_000, tax_percent: 0 },
        },
        { do: "move", id: "$newRc", by: "issue", with: { issued: "2026-12-02" } },
      ]);
      assert.strictEqual(freshRc._tag, "done", JSON.stringify(freshRc));
      if (freshRc._tag !== "done") return;
      const newRcId = freshRc.wrote.find((w) => w.as === "newRc")!.id;
      assert.include((yield* store.record(orgId, owner, invId))?.cells, { total: 45_000 });
      assert.include((yield* store.record(orgId, owner, oldRcId))?.cells, {
        pays_own_tax: "yes",
        reverse_charge: "Yes",
      });
      assert.include((yield* store.record(orgId, owner, newRcId))?.cells, {
        pays_own_tax: "yes",
        reverse_charge: "Yes",
      });
    }).pipe(Effect.provide(onDisk)),
);

it.effect(
  "starter update preserves an owner's custom starting stage and first choice, and cards name starting-stage changes",
  () =>
    Effect.gen(function* () {
      const { seedLive, act, build, runCheck, store } = yield* setup(passCheck);
      // Real shipped Plans update: before/plans.1 has stageless budgets; shipped plans.yaml adds Active/Ended.
      const basePlans = bodyOf("before/plans.1");
      const ownPlans = patchBody(basePlans, {
        set: {
          "kinds.budgets.stages": {
            draft: { words: "Draft" },
            ended: { words: "Ended" },
          },
          "kinds.budgets.moves": {
            close: { words: "Close", from: ["draft"], to: "ended" },
          },
          "kinds.budgets.fields.category.of": ["supplies", "everything", "travel", "food"],
        },
      }).body;
      // Pure stage reorder on before/deals.1 (in_talks before new) must not take the isPlain shortcut.
      const dealsStages = treeOf(treeOf(treeOf(yaml(bodyOf("before/deals.1"))).kinds).deals).stages;
      const reorderedDeals = patchBody(bodyOf("before/deals.1"), {
        set: {
          "kinds.deals.stages": {
            in_talks: treeOf(dealsStages).in_talks,
            new: treeOf(dealsStages).new,
            proposal: treeOf(dealsStages).proposal,
            deciding: treeOf(dealsStages).deciding,
            won: treeOf(dealsStages).won,
            lost: treeOf(dealsStages).lost,
          },
        },
      }).body;
      yield* seedLive(
        starterSources().map((one) =>
          one.space === "plans"
            ? { ...one, body: ownPlans }
            : one.space === "deals"
              ? { ...one, body: reorderedDeals }
              : one,
        ),
      );
      const owner = { id: "rhea", owner: true, roles: [] };
      const days = { month: "2026-12-01", month_ends: "2026-12-31" };
      const beforeAdd = yield* act("rhea", [
        { do: "add", kind: "budgets", with: { ...days, category: "supplies", limit: 1000 } },
      ]);
      assert.strictEqual(beforeAdd._tag, "done", JSON.stringify(beforeAdd));
      assert.strictEqual((yield* store.record(orgId, owner, "budgets:1"))?.stage, "draft");

      yield* build.takeNewer(rhea, { space: "plans" });
      yield* runCheck("plans");
      const { card } = yield* build.askToPublish(rhea, "plans");
      yield* build.publish(rhea, { draftId: "plans", checkId: card.checkId });

      // Owner's custom first stage "draft" and first choice "supplies" survive at position 0.
      const afterAdd = yield* act("rhea", [
        { do: "add", kind: "budgets", with: { ...days, category: "travel", limit: 2000 } },
      ]);
      assert.strictEqual(afterAdd._tag, "done", JSON.stringify(afterAdd));
      assert.strictEqual((yield* store.record(orgId, owner, "budgets:2"))?.stage, "draft");
      const livePlans = (yield* store.company(orgId)).sources.find((s) => s.space === "plans")!;
      const catChoices = (
        treeOf(treeOf(treeOf(treeOf(yaml(livePlans.body)).kinds).budgets).fields).category as {
          of?: ReadonlyArray<string>;
        }
      ).of;
      assert.strictEqual(catChoices?.[0], "supplies");

      // Pure stage-order change on before/deals.1 keeps in_talks first on Take Update.
      const dealsTaken = yield* build.takeNewer(rhea, { space: "deals" });
      assert.strictEqual(dealsTaken._tag, "draft");
      if (dealsTaken._tag === "draft") {
        const stages = Object.keys(
          treeOf(treeOf(treeOf(treeOf(yaml(dealsTaken.draft.body)).kinds).deals).stages),
        );
        assert.strictEqual(stages[0], "in_talks");
      }

      // When a draft actually changes the starting stage, the publish card says so explicitly.
      const reordered = patchBody(livePlans.body, {
        set: {
          "kinds.budgets.stages": {
            active: { words: "Active" },
            draft: { words: "Draft" },
            ended: { words: "Ended" },
          },
        },
      }).body;
      yield* build.draftSave(rhea, { space: "plans", body: reordered });
      yield* runCheck("plans");
      const reorderCard = yield* build.askToPublish(rhea, "plans");
      assert.include(reorderCard.card.lines.join(" "), "New budgets now start at “active”.");
    }).pipe(
      Effect.provide(
        SpaceEngine.layer.pipe(
          Layer.provideMerge(SpaceRecords.layer),
          Layer.provideMerge(AvalonPersistence.layer),
          Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })),
          Layer.provideMerge(
            ServerConfig.layerTest(process.cwd(), { prefix: "avalon-space-stage-" }),
          ),
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    ),
);
