// Loaded first: the chat and trigger modules import each other.
import "../chat/KinChatService.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  type KinChatError,
  KinOrgId,
  KinPersonId,
  type KinListDefineInput,
} from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../../config.ts";
import { KinRefreshObserver } from "../chat/KinRefreshHub.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { withFixtureClock } from "../fixtureClock.testkit.ts";
import * as KinEventQueue from "../lead/KinEventQueue.ts";
import * as KinPersistence from "../persistence/KinPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as KinShell from "../shell/KinShell.ts";
import * as KinRecords from "./KinRecords.ts";
import * as OwnerMoney from "./ownerMoney.ts";
import { listDef, proposalFor } from "./registers.ts";

const orgId = KinOrgId.make("org");
const ownerId = KinPersonId.make("owner");
const coraId = KinPersonId.make("cora");
const zoyaId = KinPersonId.make("zoya");
const at = "2026-11-11T00:00:00.000Z";
const NOW = Date.parse("2026-11-12T06:00:00.000Z");
const as = (personId: KinPersonId) => [{ _tag: "person" as const, orgId, personId }];

const touched: Array<string> = [];
const layer = Layer.mergeAll(
  KinRecords.layer,
  KinShell.layer,
  Layer.mock(KinIdentity)({
    owner: { _tag: "person" as const, orgId, personId: ownerId },
    isAgentThread: () => false,
    isLeadThread: () => false,
  }),
  Layer.succeed(KinRefreshObserver)({
    touch: (_orgId, topic) => Effect.sync(() => void touched.push(topic)),
  }),
).pipe(
  Layer.provideMerge(KinEventQueue.layer),
  Layer.provideMerge(KinPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_ENABLED: true }))),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "kin-list-new-" })),
  Layer.provideMerge(NodeServices.layer),
  withFixtureClock(NOW),
);

/** The owner, a co-owner and a member. */
const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  touched.length = 0;
  yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Invented Co', ${at})`;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${ownerId}, ${orgId}, 'owner', 'Owner', ${at}, 'owner'),
      (${coraId}, ${orgId}, 'cora', 'Cora', ${at}, 'co_owner'),
      (${zoyaId}, ${orgId}, 'zoya', 'Zoya', ${at}, NULL)`;
});

const leave: KinListDefineInput = {
  orgId,
  name: "Leave requests",
  fields: [
    { label: "Starts", type: "date" },
    { label: "Kind", type: "choice", choices: ["Sick", "Holiday"] },
  ],
  categories: ["Design"],
};

const refusal = <A, R>(effect: Effect.Effect<A, KinChatError, R>) =>
  Effect.flip(effect).pipe(Effect.map((error) => error.message));

describe("a list made with New list", () => {
  it.effect("is created at once from the owner's tap, with no proposal card", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const made = yield* OwnerMoney.defineList(as(ownerId), leave);
      assert.strictEqual(made.list, "leave_requests");
      assert.strictEqual(made.name, "Leave requests");
      assert.strictEqual(made.prefix, "LEA");
      assert.deepStrictEqual(
        made.fields.map((field) => [field.key, field.type, field.choices ?? null]),
        [
          ["starts", "date", null],
          ["kind", "choice", ["Sick", "Holiday"]],
        ],
      );
      assert.deepStrictEqual(made.categories, ["Design"]);
      assert.isFalse(made.amount);
      assert.strictEqual((yield* listDef(orgId, "leave_requests"))?.name, "Leave requests");
      assert.lengthOf(yield* sql`SELECT 1 FROM kin_list_proposals`, 0);
      assert.lengthOf(yield* sql`SELECT 1 FROM kin_widgets`, 0);
      assert.include(touched, "workLists");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("is the co-owner's to make too", () =>
    Effect.gen(function* () {
      yield* seed;
      const made = yield* OwnerMoney.defineList(as(coraId), {
        orgId,
        name: "Equipment",
        fields: [{ label: "Serial", type: "text" }],
        amount: true,
      });
      assert.strictEqual(made.list, "equipment");
      assert.isTrue(made.amount);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses a member, and makes nothing", () =>
    Effect.gen(function* () {
      yield* seed;
      assert.strictEqual(
        yield* refusal(OwnerMoney.defineList(as(zoyaId), leave)),
        "Only the owner or a co-owner can do that in Work.",
      );
      assert.isUndefined(yield* listDef(orgId, "leave_requests"));
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "refuses a taken name and Avalon Flow's own lists, and picks a free prefix automatically",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const first = yield* OwnerMoney.defineList(as(ownerId), leave);
        assert.strictEqual(first.prefix, "LEA");
        assert.match(
          yield* refusal(OwnerMoney.defineList(as(ownerId), leave)),
          /^There is already a list called Leave requests\. Choose another name\.$/,
        );
        const leads = yield* OwnerMoney.defineList(as(ownerId), {
          orgId,
          name: "Leads",
          fields: [],
        });
        assert.strictEqual(leads.list, "leads");
        assert.strictEqual(leads.prefix, "LEAD");
        const lea = yield* OwnerMoney.defineList(as(ownerId), {
          orgId,
          name: "Lea",
          fields: [],
        });
        assert.strictEqual(lea.prefix, "LEA2");
        const builtInClash = yield* OwnerMoney.defineList(as(ownerId), {
          orgId,
          name: "W 2",
          fields: [],
        });
        assert.strictEqual(builtInClash.prefix, "W2");
        // `F-…` is a file in Files: no list takes that prefix, asked for or picked.
        const fleet = yield* OwnerMoney.defineList(as(ownerId), { orgId, name: "F 9", fields: [] });
        assert.strictEqual(fleet.prefix, "F2");
        assert.strictEqual(
          (yield* Effect.flip(proposalFor(orgId, { name: "Fx", prefix: "F", fields: [] }))).message,
          "The key prefix F is Avalon Flow's own. Propose another.",
        );
        assert.match(
          yield* refusal(
            OwnerMoney.defineList(as(ownerId), { orgId, name: "  leave REQUESTS ", fields: [] }),
          ),
          /^There is already a list called Leave requests/,
        );
        assert.strictEqual(
          yield* refusal(
            OwnerMoney.defineList(as(ownerId), { orgId, name: "Projects", fields: [] }),
          ),
          "Projects is one of Avalon Flow's own lists already.",
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses a list whose section is turned off", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO kin_company_shell (org_id, shell_json, rev, set_by, set_at)
        VALUES (${orgId}, ${JSON.stringify([{ id: "money", on: false }])}, 1, ${ownerId}, 0)`;
      assert.strictEqual(
        yield* refusal(OwnerMoney.defineList(as(ownerId), { orgId, name: "Expenses", fields: [] })),
        "Money is turned off for this company.",
      );
      assert.isUndefined(yield* listDef(orgId, "expenses"));
    }).pipe(Effect.provide(layer)),
  );
});
