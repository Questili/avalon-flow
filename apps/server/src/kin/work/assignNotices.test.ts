import { assert, it } from "@effect/vitest";
import { KinAgentId, KinChatError, KinOrgId, KinPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as SqlClient from "effect/sql/SqlClient";

import * as ChatRepository from "../chat/KinChatRepository.ts";
import { KinChatService } from "../chat/KinChatServiceKey.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as KinPersistence from "../persistence/KinPersistence.ts";
import { tellHolding } from "./assignNotices.ts";
import { byId } from "./recordRows.ts";

const orgId = KinOrgId.make("org-notices");
const lead = KinAgentId.make("lead");
const mate = KinPersonId.make("mate");
const at = "2026-11-16T00:00:00.000Z";

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Invented Co', ${at})`;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at)
    VALUES ('owner', ${orgId}, 'owner', 'Owner', ${at}), (${mate}, ${orgId}, 'mate', 'Mate Invented', ${at})`;
  yield* sql`INSERT INTO kin_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES (${lead}, ${orgId}, 'Lead', 'lead', 'owner', ${at})`;
  yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
    VALUES ('owner-chat', ${orgId}, 'direct', ${`owner:${lead}`}, 0, ${at})`;
  yield* sql`INSERT INTO kin_leads (agent_id, org_id, name, level_since, models_json,
      worker_projects_json, owner_chat_id)
    VALUES (${lead}, ${orgId}, 'Lead', 0, '{}', '[]', 'owner-chat')`;
  // The lead may message the teammate, who has no direct chat with it yet.
  yield* sql`INSERT INTO kin_lead_access (org_id, agent_id, person_id, granted_by, granted_at)
    VALUES (${orgId}, ${lead}, ${mate}, 'owner', 0)`;
  yield* sql`INSERT INTO kin_registers (org_id, register_id, name, key_prefix, built_in, created_at)
    VALUES (${orgId}, 'work', 'Work', 'W', 1, 0) ON CONFLICT DO NOTHING`;
  yield* sql`INSERT INTO kin_records (org_id, record_id, register_id, key, title, owner_kind,
      owner_id, created_by_kind, origin_key, created_at, updated_at)
    VALUES (${orgId}, 'r-W-1', 'work', 'W-1', 'Invented secret plan', 'person', ${mate}, 'agent',
      'r-W-1', 0, 0)`;
  return (yield* byId(orgId, "r-W-1"))!;
});

const posted = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ body: string }>`SELECT body FROM kin_messages WHERE org_id = ${orgId}
    ORDER BY created_at`;
});

it.effect(
  "task news whose chat can't be opened says so in the log, by ids only, and tells no one",
  () => {
    const logs: Array<unknown> = [];
    let attempts = 0;
    return Effect.gen(function* () {
      const row = yield* seed;
      const turn = { orgId, agentId: lead, wakeupId: "wake" };
      const notices = [{ personId: mate, kind: "given" as const, row, why: null }];
      for (const pass of [1, 2]) {
        const { told } = yield* tellHolding(turn, notices);
        assert.strictEqual(told.size, 0);
        assert.strictEqual(attempts, pass);
        assert.deepStrictEqual(yield* posted, []);
        const failed = logs.filter((entry) =>
          JSON.stringify(entry).includes("couldn't open a chat"),
        );
        assert.strictEqual(failed.length, pass);
      }
      const said = JSON.stringify(logs);
      assert.include(said, orgId);
      assert.include(said, mate);
      for (const secret of ["Mate Invented", "Invented secret plan", "W-1"])
        assert.notInclude(said, secret);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          ChatRepository.layer,
          Layer.mock(KinChatService)({
            createDirect: () =>
              Effect.suspend(() => {
                attempts += 1;
                return Effect.fail(
                  new KinChatError({ reason: "unavailable", message: "Invented outage." }),
                );
              }),
          }),
          Logger.layer([
            Logger.make((entry) => {
              logs.push(entry.message);
            }),
          ]),
        ).pipe(
          Layer.provideMerge(KinPersistence.layer),
          Layer.provideMerge(makeMigratedSqliteLayer()),
        ),
      ),
    );
  },
);
