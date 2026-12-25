import * as Schema from "effect/Schema";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert } from "@effect/vitest";
import { type AvalonEngineCheckProgress, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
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
import { watchesOf } from "../triggers/lost.ts";
import { ensureTriggerTables } from "../triggers/schema.ts";
import { keptViews } from "../views/lostViews.ts";
import { makeSpaceBuild } from "./build.ts";
import { sqlDrafts } from "./drafts.ts";
import { makeJoinedChecks } from "./joinedChecks.ts";
import { peopleIn } from "./layer.ts";

// Invented company, people and records only.

const encodeUnknown = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

export const orgId = AvalonOrgId.make("org");
export const at = "2026-12-22T00:00:00.000Z";

export const CLIENTS = `space: clients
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

export const ORDERS_V1 = `space: orders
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
export const ORDERS_PAID_TO_CLOSE = ORDERS_V1.replace(
  '      not_over: {say: "That is more than the order comes to.", is: "paid <= total"}\n',
  '      not_over: {say: "That is more than the order comes to.", is: "paid <= total"}\n      paid_to_close: {say: "Must be paid in full to close.", is: "stage != \'closed\' or paid = total"}\n',
).replace(
  "      - {move: signs, by: close}\n",
  "      - {refuse: {move: menus, by: close}, because: paid_to_close}\n      - {move: signs, by: close}\n",
);

/** v2 adds a packed step. */
export const ORDERS_PACKED = ORDERS_V1.replace("{open: {}, closed", "{open: {}, packed: {}, closed")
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
export const LINKED_ORDERS = `space: orders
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
export const VISITS = `space: visits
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

export const layer = SpaceEngine.layer.pipe(
  Layer.provideMerge(SpaceRecords.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-space-version-" })),
  Layer.provideMerge(NodeServices.layer),
);

export const as = (name: string) => [
  { _tag: "person" as const, orgId, personId: AvalonPersonId.make(name) },
];
export const by = (name: string, owner = true) => ({
  orgId,
  personId: AvalonPersonId.make(name),
  owner,
});
export const rhea = by("rhea");
export const meera = by("meera");

export const passCheck = (ask: CheckAsk, n: number): Stream.Stream<AvalonEngineCheckProgress> =>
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

export const setup = (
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
      assert.strictEqual(
        checked.report.result,
        "passed",
        yield* encodeUnknown(checked.report.problems).pipe(Effect.orDie),
      );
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
