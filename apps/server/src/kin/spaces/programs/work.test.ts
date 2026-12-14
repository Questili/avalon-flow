import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  KIN_SCOPE_COMPANY,
  KIN_SCOPE_OWNERS,
  KinAgentId,
  KinOrgId,
  KinPersonId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../../../config.ts";
import { scopesNamed } from "../../access/KinScopes.testkit.ts";
import * as KinRefreshHub from "../../chat/KinRefreshHub.ts";
import * as KinEventQueue from "../../lead/KinEventQueue.ts";
import * as KinPersistence from "../../persistence/KinPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import * as KinShell from "../../shell/KinShell.ts";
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

const layer = Layer.mergeAll(KinRecords.layer, KinRefreshHub.layer, KinShell.layer).pipe(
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

const inaccessible = Effect.fnUntraced(function* (token: string, key: string, anchor: string) {
  assert.strictEqual(
    yield* refusal(
      step(token + "-upd", {
        action: "updateRecord",
        values: { key, rev: 1, title: "Should not save" },
      }),
    ),
    "not_found",
    token,
  );
  assert.strictEqual(
    yield* refusal(
      step(token + "-link", {
        action: "linkRecords",
        values: { key: anchor, other: key },
      }),
    ),
    "not_found",
    token,
  );
});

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

  it.effect(
    "enforces project governance on updateRecord and linkRecords: section off, archived, private scope, sensitive parent, and holds",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const records = yield* KinRecords.KinRecords;
        const now = yield* Clock.currentTimeMillis;
        const ownerWriter: KinRecords.Writer = {
          actor: { _tag: "person", personId: rhea },
          via: "owner",
          askedBy: rhea,
        };

        const { row: client } = yield* records.create(orgId, ownerWriter, {
          originKey: "owner:client-gov",
          list: "clients",
          title: "Invented Kestrel",
          owner: { _tag: "person", personId: rhea },
        });
        const { row: project } = yield* records.create(orgId, ownerWriter, {
          originKey: "owner:project-gov",
          list: "projects",
          partyId: client.recordId,
          title: "Invented Harbour",
          owner: { _tag: "person", personId: zoya },
        });
        const taskKey = String(
          yield* step("proj-0", { action: "createTask", values: { title: "Invented anchor" } }),
        );

        const [projectScope] = yield* sql<{ scopeId: string | null }>`SELECT scope_id AS "scopeId"
          FROM kin_records WHERE org_id = ${orgId} AND record_id = ${project.recordId}`;

        // Turning Clients section off blocks both updateRecord and linkRecords on projects.
        yield* KinShell.set(orgId, rhea, 0, [{ id: "clients", on: false }]);
        yield* inaccessible("proj-off", project.key, taskKey);
        yield* KinShell.set(orgId, rhea, 1, [{ id: "clients", on: true }]);

        // Archived projects register blocks both updateRecord and linkRecords.
        yield* sql`UPDATE kin_registers SET archived_at = ${now + 1}
          WHERE org_id = ${orgId} AND register_id = 'projects'`;
        assert.strictEqual(
          yield* refusal(
            step("proj-arch-upd", {
              action: "updateRecord",
              values: { key: project.key, rev: 1, title: "Should not save" },
            }),
          ),
          "not_found",
        );
        assert.strictEqual(
          yield* refusal(
            step("proj-arch-link", {
              action: "linkRecords",
              values: { key: project.key, other: taskKey },
            }),
          ),
          "not_found",
        );
        yield* sql`UPDATE kin_registers SET archived_at = NULL
          WHERE org_id = ${orgId} AND register_id = 'projects'`;

        // Private scopes (owners and private:*) block both updateRecord and linkRecords.
        for (const [idx, privateScope] of [KIN_SCOPE_OWNERS, `private:${rhea}`].entries()) {
          yield* sql`UPDATE kin_records SET scope_id = ${privateScope}
            WHERE org_id = ${orgId} AND record_id = ${project.recordId}`;
          yield* inaccessible(`proj-scope-${idx}`, project.key, taskKey);
        }
        yield* sql`UPDATE kin_records SET scope_id = ${projectScope?.scopeId ?? null}
          WHERE org_id = ${orgId} AND record_id = ${project.recordId}`;

        // Sensitive client blocks both updateRecord and linkRecords on its project.
        yield* sql`UPDATE kin_records SET sensitive = 1
          WHERE org_id = ${orgId} AND record_id = ${client.recordId}`;
        assert.strictEqual(
          yield* refusal(
            step("proj-sens-upd", {
              action: "updateRecord",
              values: { key: project.key, rev: 1, title: "Should not save" },
            }),
          ),
          "not_found",
        );
        assert.strictEqual(
          yield* refusal(
            step("proj-sens-link", {
              action: "linkRecords",
              values: { key: project.key, other: taskKey },
            }),
          ),
          "not_found",
        );
        yield* sql`UPDATE kin_records SET sensitive = 0
          WHERE org_id = ${orgId} AND record_id = ${client.recordId}`;

        // Direct hold on project and transitive hold on its client both block updates and links.
        yield* sql`INSERT INTO kin_holds (hold_id, org_id, record_id, for_person_id, until_at, set_by_kind, set_by_id, set_at)
          VALUES ('hold-proj', ${orgId}, ${project.recordId}, NULL, ${now + 60_000}, 'person', ${rhea}, ${now})`;
        yield* inaccessible("proj-hold", project.key, taskKey);
        yield* sql`UPDATE kin_holds SET lifted_at = ${now} WHERE hold_id = 'hold-proj'`;

        yield* sql`INSERT INTO kin_holds (hold_id, org_id, record_id, for_person_id, until_at, set_by_kind, set_by_id, set_at)
          VALUES ('hold-client', ${orgId}, ${client.recordId}, NULL, ${now + 60_000}, 'person', ${rhea}, ${now})`;
        assert.strictEqual(
          yield* refusal(
            step("proj-client-hold-upd", {
              action: "updateRecord",
              values: { key: project.key, rev: 1, title: "Should not save" },
            }),
          ),
          "not_found",
        );
        assert.strictEqual(
          yield* refusal(
            step("proj-client-hold-link", {
              action: "linkRecords",
              values: { key: project.key, other: taskKey },
            }),
          ),
          "not_found",
        );
        yield* sql`UPDATE kin_holds SET lifted_at = ${now} WHERE hold_id = 'hold-client'`;

        // Unconfirmed suggestion project is blocked.
        yield* sql`UPDATE kin_records SET confirmed = 0
          WHERE org_id = ${orgId} AND record_id = ${project.recordId}`;
        assert.strictEqual(
          yield* refusal(
            step("proj-unconf-upd", {
              action: "updateRecord",
              values: { key: project.key, rev: 1, title: "Should not save" },
            }),
          ),
          "not_found",
        );
        yield* sql`UPDATE kin_records SET confirmed = 1
          WHERE org_id = ${orgId} AND record_id = ${project.recordId}`;

        // None of the refused attempts mutated the project or created links.
        const [unchanged] = yield* sql<{ title: string; rev: number }>`SELECT title, rev
          FROM kin_records WHERE org_id = ${orgId} AND record_id = ${project.recordId}`;
        assert.deepStrictEqual(unchanged, { title: "Invented Harbour", rev: 1 });
        const [linksBefore] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_record_links
          WHERE org_id = ${orgId} AND kind = 'record'`;
        assert.strictEqual(linksBefore?.n, 0);

        // Once all governance guards pass, updating and linking an accessible project succeeds.
        assert.strictEqual(
          yield* step("proj-ok-upd", {
            action: "updateRecord",
            values: { key: project.key, rev: 1, title: "Invented Harbour Phase 2" },
          }),
          project.key,
        );
        assert.strictEqual(
          yield* step("proj-ok-link", {
            action: "linkRecords",
            values: { key: taskKey, other: project.key },
          }),
          taskKey,
        );
        const [after] = yield* sql<{ title: string; rev: number }>`SELECT title, rev
          FROM kin_records WHERE org_id = ${orgId} AND record_id = ${project.recordId}`;
        assert.deepStrictEqual(after, { title: "Invented Harbour Phase 2", rev: 2 });
        const [linksAfter] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_record_links
          WHERE org_id = ${orgId} AND kind = 'record'`;
        assert.strictEqual(linksAfter?.n, 2);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "refuses private, non-company-scoped, parent-sensitive, held tasks and pre-teamSince custom list entries",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const records = yield* KinRecords.KinRecords;
        const now = yield* Clock.currentTimeMillis;
        const ownerWriter: KinRecords.Writer = {
          actor: { _tag: "person", personId: rhea },
          via: "owner",
          askedBy: rhea,
        };

        const { row: client } = yield* records.create(orgId, ownerWriter, {
          originKey: "owner:client-task-gov",
          list: "clients",
          title: "Invented Lark",
          owner: { _tag: "person", personId: rhea },
        });
        const { row: project } = yield* records.create(orgId, ownerWriter, {
          originKey: "owner:project-task-gov",
          list: "projects",
          partyId: client.recordId,
          title: "Invented Pier",
          owner: { _tag: "person", personId: rhea },
        });
        const { row: privateTask } = yield* records.create(orgId, ownerWriter, {
          originKey: "owner:private-task",
          list: "work",
          title: "Owner-only task",
          owner: { _tag: "person", personId: rhea },
        });
        // Task linked only via projectId (no direct partyId) so transitive client holds/sensitivity are proved.
        const { row: sharedTask } = yield* records.create(orgId, ownerWriter, {
          originKey: "owner:shared-proj-task",
          list: "work",
          title: "Shared project task",
          team: true,
          projectId: project.recordId,
          owner: { _tag: "person", personId: zoya },
        });
        const anchorKey = String(
          yield* step("task-anchor", {
            action: "createTask",
            values: { title: "Invented anchor" },
          }),
        );

        // Private task (team_shared = 0) is refused on both updateRecord and linkRecords.
        yield* inaccessible("priv-task", privateTask.key, anchorKey);

        // A team-shared task narrowed off company scope is refused.
        for (const [idx, narrowScope] of [
          KIN_SCOPE_OWNERS,
          `private:${rhea}`,
          `project:${project.recordId}`,
        ].entries()) {
          yield* sql`UPDATE kin_records SET scope_id = ${narrowScope}
            WHERE org_id = ${orgId} AND record_id = ${sharedTask.recordId}`;
          yield* inaccessible(`task-scope-${idx}`, sharedTask.key, anchorKey);
        }
        yield* sql`UPDATE kin_records SET scope_id = ${KIN_SCOPE_COMPANY}
          WHERE org_id = ${orgId} AND record_id = ${sharedTask.recordId}`;

        // Parent sensitivity (project or project's client) blocks tasks via keySensitive even though work is in OWN_LABEL_LISTS.
        for (const [label, parentId] of [
          ["project", project.recordId],
          ["client", client.recordId],
        ] as const) {
          yield* sql`UPDATE kin_records SET sensitive = 1
            WHERE org_id = ${orgId} AND record_id = ${parentId}`;
          assert.strictEqual(
            yield* refusal(
              step(`task-parent-sens-upd-${label}`, {
                action: "updateRecord",
                values: { key: sharedTask.key, rev: 1, title: "Nope" },
              }),
            ),
            "not_found",
          );
          assert.strictEqual(
            yield* refusal(
              step(`task-parent-sens-link-${label}`, {
                action: "linkRecords",
                values: { key: sharedTask.key, other: anchorKey },
              }),
            ),
            "not_found",
          );
          yield* sql`UPDATE kin_records SET sensitive = 0
            WHERE org_id = ${orgId} AND record_id = ${parentId}`;
        }

        // Direct hold, owner personal hold, project hold, and project's client hold all block the task.
        for (const [id, targetRecordId, forPersonId] of [
          ["hold-task-co", sharedTask.recordId, null],
          ["hold-task-rhea", sharedTask.recordId, rhea],
          ["hold-task-proj", project.recordId, null],
          ["hold-task-client", client.recordId, null],
        ] as const) {
          yield* sql`INSERT INTO kin_holds (hold_id, org_id, record_id, for_person_id, until_at, set_by_kind, set_by_id, set_at)
            VALUES (${id}, ${orgId}, ${targetRecordId}, ${forPersonId}, ${now + 60_000}, 'person', ${rhea}, ${now})`;
          yield* inaccessible(`case-${id}`, sharedTask.key, anchorKey);
          yield* sql`UPDATE kin_holds SET lifted_at = ${now} WHERE hold_id = ${id}`;
        }

        // Another person's personal hold does not block the owner's workflow; update and link succeed.
        yield* sql`INSERT INTO kin_holds (hold_id, org_id, record_id, for_person_id, until_at, set_by_kind, set_by_id, set_at)
          VALUES ('hold-task-zoya', ${orgId}, ${sharedTask.recordId}, ${zoya}, ${now + 60_000}, 'person', ${zoya}, ${now})`;
        assert.strictEqual(
          yield* step("task-ok-upd", {
            action: "updateRecord",
            values: { key: sharedTask.key, rev: 1, state: "doing" },
          }),
          sharedTask.key,
        );
        assert.strictEqual(
          yield* step("task-ok-link", {
            action: "linkRecords",
            values: { key: anchorKey, other: sharedTask.key },
          }),
          anchorKey,
        );

        // Custom shared list entries obey teamSince, scope, and hold checks too; agent-created entries work.
        const shared = yield* proposalFor(orgId, {
          autoPrefix: true,
          team: true,
          name: "Site Audits",
          fields: [{ label: "Zone", type: "text" }],
        });
        yield* defineList(orgId, shared, 0);
        const createdEntryKey = String(
          yield* step("entry-create", {
            action: "createEntry",
            values: { list: `list:${shared.id}`, title: "Invented dock audit", zone: "North" },
          }),
        );
        const [entryRow] = yield* sql<{ recordId: string; createdAt: number }>`SELECT
            record_id AS "recordId", created_at AS "createdAt"
          FROM kin_records WHERE org_id = ${orgId} AND key = ${createdEntryKey}`;

        // Entry created before teamSince is private and refused.
        yield* sql`UPDATE kin_registers SET definition_json = json_set(definition_json, '$.teamSince', ${entryRow!.createdAt + 10_000})
          WHERE org_id = ${orgId} AND register_id = ${shared.id}`;
        yield* inaccessible("entry-pre-team", createdEntryKey, anchorKey);
        yield* sql`UPDATE kin_registers SET definition_json = json_set(definition_json, '$.teamSince', 0)
          WHERE org_id = ${orgId} AND register_id = ${shared.id}`;

        // An eligible entry created by the Chief itself can be updated and linked.
        assert.strictEqual(
          yield* step("entry-ok-upd", {
            action: "updateRecord",
            values: { key: createdEntryKey, rev: 1, title: "Invented dock audit v2" },
          }),
          createdEntryKey,
        );
        assert.strictEqual(
          yield* step("entry-ok-link", {
            action: "linkRecords",
            values: { key: anchorKey, other: createdEntryKey },
          }),
          anchorKey,
        );
      }).pipe(Effect.provide(layer)),
  );
});
