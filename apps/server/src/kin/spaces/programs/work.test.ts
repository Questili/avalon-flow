import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { KinAgentId, KinOrgId, KinPersonId } from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../../../config.ts";
import { scopesNamed } from "../../access/KinScopes.testkit.ts";
import * as KinEventQueue from "../../lead/KinEventQueue.ts";
import * as KinPersistence from "../../persistence/KinPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import * as KinRecords from "../../work/KinRecords.ts";
import { defineList, proposalFor } from "../../work/registers.ts";
import type { PendingAction } from "./model.ts";
import { runWork } from "./work.ts";

// Invented company, people and work only.
const orgId = KinOrgId.make("org");
const at = "2026-12-01T00:00:00.000Z";
const rhea = KinPersonId.make("rhea");
const zoya = KinPersonId.make("zoya");
const chief = KinAgentId.make("chief");

const layer = KinRecords.layer.pipe(
  Layer.provideMerge(KinEventQueue.layer),
  Layer.provideMerge(KinPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_ENABLED: true }))),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "kin-process-work-" })),
  Layer.provideMerge(NodeServices.layer),
);

/** Rhea owns, Zoya is a member; the company's Chief of staff is live. */
const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${rhea}, ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
      (${zoya}, ${orgId}, 'zoya', 'Zoya', ${at}, 'member')`;
  yield* scopesNamed(orgId);
  yield* sql`INSERT INTO kin_agents (agent_id, org_id, display_name, role, owner_person_id, created_at, retired_at)
    VALUES (${chief}, ${orgId}, 'Chief of staff', 'lead', ${rhea}, ${at}, NULL)`;
  yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
    VALUES ('own-chat', ${orgId}, 'direct', 'own', 0, ${at})`;
  yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
    VALUES ('own-chat-person', ${orgId}, 'own-chat', 'person', ${rhea}, 'owner', ${at})`;
  yield* sql`INSERT INTO kin_leads (agent_id, org_id, name, domain, level_since, thread_id,
      models_json, worker_projects_json, owner_chat_id)
    VALUES (${chief}, ${orgId}, 'Chief of staff', 'chief-of-staff', 0, 'lead-thread', '{}', '[]',
      'own-chat')`;
});

const step = (
  token: string,
  effect: PendingAction,
  who: { readonly personId?: KinPersonId } = {},
) => runWork({ orgId, personId: who.personId ?? rhea, agentId: chief, token, effect });

const refusal = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flip(effect).pipe(
    Effect.map((error) => ("reason" in error ? (error.reason as string) : error._tag)),
  );

describe("process work steps", () => {
  it.effect("creates a team task once per token, then closes it through the guarded writer", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const make: PendingAction = {
        action: "createTask",
        values: { title: "Invented: call the venue", notes: "Ask about Friday." },
      };
      const key = yield* step("run-1:0", make);
      assert.strictEqual(yield* step("run-1:0", make), key);
      const rows = yield* sql<{
        n: number;
        team: number;
        ownerId: string;
        by: string;
        sensitive: number;
      }>`SELECT COUNT(*) AS n, MAX(team_shared) AS team, MAX(owner_id) AS "ownerId",
          MAX(created_by_id) AS by, MAX(sensitive) AS sensitive
        FROM kin_records WHERE org_id = ${orgId} AND key = ${key}`;
      assert.deepStrictEqual(rows[0], { n: 1, team: 1, ownerId: rhea, by: chief, sensitive: 0 });
      const [op] = yield* sql<{ via: string; status: string }>`SELECT via, status
        FROM kin_operations WHERE org_id = ${orgId} AND op_id = 'process:run-1:0'`;
      assert.deepStrictEqual(op, { via: "process:run-1:0", status: "ok" });

      const done: PendingAction = {
        action: "updateRecord",
        values: { key: String(key), rev: 1, state: "done" },
      };
      assert.strictEqual(yield* step("run-1:1", done), key);
      // A retried step after it saved changes nothing and doesn't trip on the old revision.
      assert.strictEqual(yield* step("run-1:1", done), key);
      const [after] = yield* sql<{ state: string; rev: number }>`SELECT state, rev
        FROM kin_records WHERE org_id = ${orgId} AND key = ${key}`;
      assert.deepStrictEqual(after, { state: "done", rev: 2 });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("adds plain entries to a shared list and links them, refusing what isn't plain", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const shared = yield* proposalFor(orgId, {
        autoPrefix: true,
        team: true,
        name: "Equipment Checks",
        fields: [
          { label: "Asset tag", type: "text" },
          { label: "Severity", type: "choice", choices: ["Low", "Critical"] },
          { label: "Repair cost", type: "money" },
        ],
      });
      yield* defineList(orgId, shared, 0);
      const closed = yield* proposalFor(orgId, {
        autoPrefix: true,
        name: "Owner Notes",
        fields: [{ label: "Note", type: "text" }],
      });
      yield* defineList(orgId, closed, 0);
      const list = `list:${shared.id}`;
      const made = yield* step("run-2:0", {
        action: "createEntry",
        values: { list, title: "Invented lathe", assetTag: "L-7", severity: "Low" },
      });
      const [entry] = yield* sql<{ registerId: string; fields: string; confirmed: number }>`SELECT
          register_id AS "registerId", fields_json AS fields, confirmed
        FROM kin_records WHERE org_id = ${orgId} AND key = ${made}`;
      assert.strictEqual(entry?.registerId, shared.id);
      assert.strictEqual(entry?.confirmed, 1);
      assert.deepStrictEqual(JSON.parse(entry?.fields ?? "{}"), {
        assetTag: "L-7",
        severity: "Low",
      });

      assert.strictEqual(
        yield* refusal(
          step("run-2:1", {
            action: "createEntry",
            values: { list, title: "Invented drill", repairCost: "120" },
          }),
        ),
        "input",
      );
      assert.strictEqual(
        yield* refusal(
          step("run-2:2", { action: "createEntry", values: { list, title: "X", state: "done" } }),
        ),
        "input",
      );
      assert.strictEqual(
        yield* refusal(
          step("run-2:3", {
            action: "createEntry",
            values: { list: `list:${closed.id}`, title: "Invented note" },
          }),
        ),
        "scope",
      );

      const task = yield* step("run-2:4", { action: "createTask", values: { title: "Invented" } });
      const records = yield* KinRecords.KinRecords;
      const { row: kept } = yield* records.create(
        orgId,
        { actor: { _tag: "person", personId: rhea }, via: "owner", askedBy: rhea },
        {
          originKey: "owner:invented-press",
          list: shared.id,
          title: "Invented press",
          owner: { _tag: "person", personId: rhea },
        },
      );
      assert.strictEqual(
        yield* step("run-2:5", {
          action: "linkRecords",
          values: { key: String(task), other: kept.key },
        }),
        task,
      );
      const links = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_record_links
        WHERE org_id = ${orgId} AND kind = 'record'`;
      assert.isAtLeast(links[0]?.n ?? 0, 2);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses lapsed identities, sensitive entries and steps that aren't work", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const make: PendingAction = { action: "createTask", values: { title: "Invented" } };
      assert.strictEqual(yield* refusal(step("run-3:0", make, { personId: zoya })), "identity");
      assert.strictEqual(
        yield* refusal(step("run-3:1", { action: "createTask", values: { title: "X", due: "y" } })),
        "input",
      );
      assert.strictEqual(
        yield* refusal(step("run-3:2", { action: "requestApproval", values: { question: "?" } })),
        "scope",
      );
      assert.strictEqual(yield* refusal(step("bad token!", make)), "input");

      const key = String(yield* step("run-3:3", make));
      yield* sql`UPDATE kin_records SET sensitive = 1 WHERE org_id = ${orgId} AND key = ${key}`;
      assert.strictEqual(
        yield* refusal(
          step("run-3:4", { action: "updateRecord", values: { key, rev: 1, title: "Renamed" } }),
        ),
        "not_found",
      );

      yield* sql`UPDATE kin_agents SET retired_at = ${at} WHERE agent_id = ${chief}`;
      assert.strictEqual(yield* refusal(step("run-3:5", make)), "identity");
      const [count] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_records
        WHERE org_id = ${orgId} AND origin_key = 'process:run-3:5'`;
      assert.strictEqual(count?.n, 0);
    }).pipe(Effect.provide(layer)),
  );
});
