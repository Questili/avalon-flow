// Loaded first: the chat and trigger modules import each other.
import "../../chat/AvalonChatService.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AvalonChatError, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../../config.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import { AvalonChatHub } from "../../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../../chat/AvalonChatService.ts";
import { AvalonIdentity } from "../../chat/AvalonIdentity.ts";
import { AvalonConnections } from "../../connections/ConnectionsService.ts";
import { AvalonDocRenderer } from "../../gendocs/render.ts";
import { AvalonWorkspace } from "../../gendocs/workspace.ts";
import { AvalonBudget } from "../../lead/AvalonBudget.ts";
import * as AvalonEventQueue from "../../lead/AvalonEventQueue.ts";
import { AvalonLevelGate } from "../../lead/LevelGate.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import * as AvalonRecords from "../AvalonRecords.ts";
import { ensureBankList } from "./bankList.ts";
import { billMatch, billMatches } from "./debitBill.ts";

const orgId = AvalonOrgId.make("ambermill-vendor-bills");
const rhea = AvalonPersonId.make("ambermill-rhea");
const NOW = Date.parse("2026-11-24T12:00:00Z");
const layer = Layer.mergeAll(
  AvalonRecords.layer,
  Layer.mock(AvalonIdentity)({
    owner: { _tag: "person" as const, orgId, personId: rhea },
    isAgentThread: () => true,
    isLeadThread: () => true,
  }),
  Layer.mock(AvalonLevelGate)({
    ask: () =>
      Effect.fail(new AvalonChatError({ reason: "unavailable", message: "No chat here." })),
  }),
  Layer.mock(AvalonChatService)({}),
  Layer.mock(AvalonChatHub)({}),
  Layer.mock(AvalonChatRepository)({}),
  Layer.mock(AvalonDocRenderer)({}),
  Layer.mock(AvalonWorkspace)({}),
  Layer.mock(AvalonBudget)({}),
  Layer.mock(AvalonConnections)({}),
).pipe(
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-debit-bill-" })),
  Layer.provideMerge(NodeServices.layer),
);

const day = (iso: string) => Date.parse(`${iso}T12:00:00Z`);

it.layer(layer)((it) => {
  it.effect("offers only an unambiguous bill for a debit no agent wrote", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Ambermill Studio', '2026-11-01')`;
      yield* sql`INSERT INTO avalon_trigger_settings VALUES (${orgId}, 'UTC', '08:00',
        '18:00', '02:00', 0, 1, '09:00', '{}')`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES (${rhea}, ${orgId}, 'rhea', 'Rhea', '2026-11-01', 'owner')`;
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
        VALUES (${orgId}, 'expenses', 'expenses', 'EXP', 1, 0)`;
      const bank = yield* ensureBankList(orgId, NOW);
      const row = (key: string, list: string, fields: string, by = "person") =>
        sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, state,
          owner_kind, owner_id, date_at, amount_minor, currency, confirmed, created_by_kind,
          created_by_id, origin_key, created_at, updated_at, fields_json)
        VALUES (${orgId}, ${key}, ${list}, ${key}, 'Acme Hosting', 'open',
          'person', ${rhea}, ${day("2026-11-24")}, 450000, 'USD', 1, ${by}, ${rhea},
          ${key}, 0, 0, ${fields})`;
      yield* row("BNK-4", bank.id, '{"direction":"debit"}');
      yield* row("BNK-5", bank.id, '{"direction":"debit"}', "agent");
      yield* row("EXP-7", "expenses", '{"vendor":"Acme Hosting"}');
      const pairs = billMatches(orgId, NOW).pipe(
        Effect.map((matches) => matches.map(({ debit, bill }) => [debit.key, bill.key])),
      );
      assert.deepStrictEqual(yield* pairs, [["BNK-4", "EXP-7"]]);
      yield* row("EXP-8", "expenses", '{"vendor":"Acme Hosting"}');
      assert.deepStrictEqual(yield* pairs, []);
      yield* sql`UPDATE avalon_records SET state = 'dropped' WHERE org_id = ${orgId} AND record_id = 'EXP-8'`;
      yield* row("BNK-6", bank.id, '{"direction":"debit"}');
      assert.deepStrictEqual(
        [
          yield* pairs,
          (yield* billMatch(orgId, "BNK-4"))?.bill.key,
          (yield* billMatch(orgId, "BNK-6"))?.bill.key,
        ],
        [[], undefined, undefined],
      );
    }),
  );
});
