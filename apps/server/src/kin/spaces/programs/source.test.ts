import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { KinChatError, KinOrgId, KinPersonId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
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
import type { Process } from "./model.ts";
import { eventInputs } from "./source.ts";

// Invented company, people and records only.
const orgId = KinOrgId.make("org");
const otherOrgId = KinOrgId.make("org-other");
const at = "2026-12-01T00:00:00.000Z";
const rhea = KinPersonId.make("rhea");
const meera = KinPersonId.make("meera");
const zoya = KinPersonId.make("zoya");
const isChatError = Schema.is(KinChatError);
const ownerWriter: KinRecords.Writer = {
  actor: { _tag: "person", personId: rhea },
  via: "owner",
  askedBy: rhea,
};

const layer = Layer.mergeAll(KinRecords.layer, KinRefreshHub.layer, KinShell.layer).pipe(
  Layer.provideMerge(KinEventQueue.layer),
  Layer.provideMerge(KinPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_ENABLED: true }))),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "kin-process-source-" })),
  Layer.provideMerge(NodeServices.layer),
);

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Invented Ambermill', ${at}), (${otherOrgId}, 'Invented Other', ${at})`;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${rhea}, ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
      (${meera}, ${orgId}, 'meera', 'Meera', ${at}, 'co_owner'),
      (${zoya}, ${orgId}, 'zoya', 'Zoya', ${at}, 'member')`;
  yield* scopesNamed(orgId);
});

const latestChangeSeq = (recordId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ seq: number }>`SELECT MAX(seq) AS seq FROM kin_record_changes
      WHERE org_id = ${orgId} AND record_id = ${recordId}`;
    return row!.seq;
  });

const chatReason = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flip(effect).pipe(
    Effect.map((error) => {
      if (!isChatError(error)) assert.fail("expected KinChatError");
      return error.reason;
    }),
  );

const createRecord = (input: Omit<KinRecords.CreateInput, "owner">) =>
  Effect.gen(function* () {
    const records = yield* KinRecords.KinRecords;
    const made = yield* records.create(orgId, ownerWriter, {
      owner: { _tag: "person", personId: rhea },
      ...input,
    });
    return made.row;
  });

const updateRecord = (
  key: string,
  patch: Parameters<KinRecords.KinRecords["Service"]["update"]>[3],
  expectedRev?: number,
) =>
  Effect.gen(function* () {
    const records = yield* KinRecords.KinRecords;
    return yield* records.update(orgId, ownerWriter, key, patch, expectedRev);
  });

const makeProcess = (start: Process["start"], extra: Partial<Process> = {}): Process => ({
  name: "Test workflow",
  start,
  steps: [{ action: "sendMessage", with: { text: { field: "title" } } }],
  ...extra,
});

describe("process eventInputs source projection", () => {
  it.effect(
    "matches A->B->A transitions, overrides changed fields at first step, refreshes current values on wait, and hides notes",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const client = yield* createRecord({
          list: "clients",
          title: "Invented Kestrel",
          originKey: "party-kestrel",
        });
        const project = yield* createRecord({
          list: "projects",
          partyId: client.recordId,
          title: "Invented Rollout",
          originKey: "proj-rollout",
        });
        const created = yield* createRecord({
          list: "work",
          title: "Original title",
          notes: "Private raw notes never exposed",
          team: true,
          projectId: project.recordId,
          partyId: client.recordId,
          originKey: "task-aba",
        });
        const seqCreate = yield* latestChangeSeq(created.recordId);

        // Move A -> B (open -> doing) at rev 2.
        yield* updateRecord(created.key, { state: "doing" }, 1);
        const seqAB = yield* latestChangeSeq(created.recordId);

        // Move B -> A (doing -> open) and rename title at rev 3 before the run checks seqAB.
        yield* updateRecord(created.key, { state: "open", title: "Renamed later" }, 2);
        const seqBA = yield* latestChangeSeq(created.recordId);

        const watchOpenToDoing = makeProcess({
          when: "changed",
          list: "work",
          field: "state",
          from: "open",
          becomes: "doing",
        });

        // First step (refresh = false): matches A->B even after B->A, overrides changed fields & honors event rev.
        const first = yield* eventInputs(orgId, rhea, watchOpenToDoing, seqAB, false);
        assert.isNotNull(first);
        assert.strictEqual(first.key, created.key);
        assert.strictEqual(first.list, "work");
        assert.strictEqual(first.rev, 2);
        assert.strictEqual(first["before.rev"], 1);
        assert.strictEqual(first.state, "doing");
        assert.strictEqual(first["before.state"], "open");
        // Read the values at the triggering revision; only a later wait refreshes them.
        assert.strictEqual(first.title, "Original title");
        assert.strictEqual(first["before.title"], "Original title");
        assert.strictEqual(first.owner, `person:${rhea}`);
        assert.strictEqual(first.project, project.key);
        assert.strictEqual(first.client, client.key);
        assert.isFalse(Object.hasOwn(first, "notes"));
        assert.isFalse(Object.hasOwn(first, "before.notes"));

        // Wait refresh (refresh = true): keeps before.* from event, uses current state and current rev.
        const refreshed = yield* eventInputs(orgId, rhea, watchOpenToDoing, seqAB, true);
        assert.isNotNull(refreshed);
        assert.strictEqual(refreshed.rev, 3);
        assert.strictEqual(refreshed["before.rev"], 1);
        assert.strictEqual(refreshed.state, "open");
        assert.strictEqual(refreshed["before.state"], "open");
        assert.strictEqual(refreshed.title, "Renamed later");
        assert.strictEqual(refreshed["before.title"], "Original title");

        // Non-matching transitions return null.
        assert.isNull(
          yield* eventInputs(
            orgId,
            rhea,
            makeProcess({
              when: "changed",
              list: "work",
              field: "state",
              from: "waiting",
              becomes: "doing",
            }),
            seqAB,
            false,
          ),
        );
        assert.isNull(
          yield* eventInputs(
            orgId,
            rhea,
            makeProcess({ when: "created", list: "work" }),
            seqAB,
            false,
          ),
        );
        assert.isNull(
          yield* eventInputs(
            orgId,
            rhea,
            makeProcess({ when: "changed", list: "work" }),
            seqCreate,
            false,
          ),
        );
        assert.isNull(
          yield* eventInputs(
            orgId,
            rhea,
            makeProcess({ when: "changed", list: "projects" }),
            seqBA,
            false,
          ),
        );

        // Update that only edits notes does not trigger an unqualified changed process.
        yield* updateRecord(created.key, { notes: "Updated secret notes" }, 3);
        const seqNotesOnly = yield* latestChangeSeq(created.recordId);
        assert.isNull(
          yield* eventInputs(
            orgId,
            rhea,
            makeProcess({ when: "changed", list: "work" }),
            seqNotesOnly,
            false,
          ),
        );

        // Coding-agent-keyed change does not match.
        yield* sql`UPDATE kin_record_changes SET coding_agent_key = 'agent-key-1'
          WHERE org_id = ${orgId} AND seq = ${seqAB}`;
        assert.isNull(yield* eventInputs(orgId, rhea, watchOpenToDoing, seqAB, false));
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "matches created events against exact committed initial fields even after later updates",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const created = yield* createRecord({
          list: "work",
          title: "Fresh task",
          team: true,
          originKey: "task-created",
        });
        const seqCreate = yield* latestChangeSeq(created.recordId);
        yield* updateRecord(
          created.key,
          { state: "done", dueAt: Date.parse("2026-12-20T00:00:00.000Z") },
          1,
        );

        const createdOpen = makeProcess({
          when: "created",
          list: "work",
          field: "state",
          becomes: "open",
        });
        const first = yield* eventInputs(orgId, rhea, createdOpen, seqCreate, false);
        assert.isNotNull(first);
        assert.strictEqual(first.state, "open");
        assert.strictEqual(first.rev, 1);
        assert.strictEqual(first.due, null);
        assert.strictEqual(first["before.state"], null);
        assert.strictEqual(first["before.rev"], null);

        const refreshed = yield* eventInputs(orgId, rhea, createdOpen, seqCreate, true);
        assert.isNotNull(refreshed);
        assert.strictEqual(refreshed.state, "done");
        assert.strictEqual(refreshed.rev, 2);
        assert.strictEqual(refreshed.due, "2026-12-20T00:00:00.000Z");
        assert.strictEqual(refreshed["before.state"], null);

        // Field that was empty at creation does not match "created with field filled in" after a later update.
        assert.isNull(
          yield* eventInputs(
            orgId,
            rhea,
            makeProcess({ when: "created", list: "work", field: "due" }),
            seqCreate,
            false,
          ),
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "projects custom team registers safely, redacts sensitive links, and blocks sensitive/money/note fields",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const publicClient = yield* createRecord({
          list: "clients",
          title: "Invented Public Client",
          originKey: "party-pub",
        });
        const secretClient = yield* createRecord({
          list: "clients",
          title: "Invented Secret Client",
          sensitive: true,
          originKey: "party-sec",
        });

        const sharedProposal = yield* proposalFor(orgId, {
          name: "Quality Checks",
          fields: [
            { label: "Score", type: "number" },
            { label: "Severity", type: "choice", choices: ["Low", "Critical"] },
            { label: "Account", type: "link", link: "clients" },
            { label: "Repair cost", type: "money" },
            { label: "Secret code", type: "text", sensitive: true },
          ],
          team: true,
        });
        yield* defineList(orgId, sharedProposal, 0);
        const sharedId = sharedProposal.id;

        const entry = yield* createRecord({
          list: sharedId,
          title: "Lathe inspection",
          notes: "Raw note must stay hidden",
          fields: {
            score: "10",
            severity: "Low",
            account: publicClient.recordId,
            repairCost: { minor: 12_000, currency: "USD" },
            secretCode: "TOP-SECRET",
          },
          originKey: "check-1",
        });

        // Change number 10 -> 25 and link to sensitive client, then bounce score 25 -> 10.
        yield* updateRecord(
          entry.key,
          { fields: { score: "25", account: secretClient.recordId } },
          1,
        );
        const seqSpike = yield* latestChangeSeq(entry.recordId);
        yield* updateRecord(entry.key, { fields: { score: "10" } }, 2);

        const list = `list:${sharedId}`;
        const process = makeProcess({
          when: "changed",
          list,
          field: "score",
          from: 10,
          becomes: 25,
        });
        const first = yield* eventInputs(orgId, rhea, process, seqSpike, false);
        assert.isNotNull(first);
        assert.strictEqual(first.list, list);
        assert.strictEqual(first.score, 25);
        assert.strictEqual(first["before.score"], 10);
        assert.strictEqual(first.severity, "Low");
        // Sensitive link target is redacted to null; prior public client link stays visible.
        assert.strictEqual(first.account, null);
        assert.strictEqual(first["before.account"], publicClient.key);
        assert.isFalse(Object.hasOwn(first, "repairCost"));
        assert.isFalse(Object.hasOwn(first, "secretCode"));
        assert.isFalse(Object.hasOwn(first, "amount"));
        assert.isFalse(Object.hasOwn(first, "notes"));

        const refreshed = yield* eventInputs(orgId, rhea, process, seqSpike, true);
        assert.isNotNull(refreshed);
        assert.strictEqual(refreshed.score, 10);
        assert.strictEqual(refreshed.rev, 3);
        assert.strictEqual(refreshed.account, null);

        // A redacted sensitive link must never falsely match `becomes: null`.
        assert.isNull(
          yield* eventInputs(
            orgId,
            rhea,
            makeProcess({ when: "changed", list, field: "account", becomes: null }),
            seqSpike,
            false,
          ),
        );

        // Referencing sensitive, money, amount, or raw note fields fails anywhere in the process tree.
        for (const badField of ["notes", "before.notes", "repairCost", "secretCode", "amount"]) {
          const bad = makeProcess(
            { when: "changed", list, field: "score" },
            { steps: [{ action: "createTask", with: { title: { field: badField } } }] },
          );
          assert.strictEqual(
            yield* chatReason(eventInputs(orgId, rhea, bad, seqSpike, false)),
            "not_allowed",
          );
        }
        const hiddenInRoutine = makeProcess(
          { when: "changed", list, field: "score" },
          {
            steps: [{ follow: "leak" }],
            routines: { leak: [{ remember: "x", value: { field: "secretCode" } }] },
          },
        );
        assert.strictEqual(
          yield* chatReason(eventInputs(orgId, rhea, hiddenInRoutine, seqSpike, false)),
          "not_allowed",
        );

        // Pre-teamSince entries on a custom team list are rejected as private.
        yield* sql`UPDATE kin_registers SET definition_json = json_set(definition_json, '$.teamSince', ${entry.createdAt + 10_000})
          WHERE org_id = ${orgId} AND register_id = ${sharedId}`;
        assert.strictEqual(
          yield* chatReason(eventInputs(orgId, rhea, process, seqSpike, false)),
          "not_allowed",
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "enforces governance: rejects private, sensitive, inherited-sensitive, unconfirmed, held, disallowed lists, and non-owners",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const now = yield* Clock.currentTimeMillis;

        const privateProposal = yield* proposalFor(orgId, {
          name: "Owner Ledger",
          fields: [{ label: "Memo", type: "text" }],
          team: false,
        });
        yield* defineList(orgId, privateProposal, 0);

        const sharedTask = yield* createRecord({
          list: "work",
          title: "Shared task",
          team: true,
          originKey: "shared-task",
        });
        const seqShared = yield* latestChangeSeq(sharedTask.recordId);

        // Private task (team_shared = 0) is rejected so private data cannot reach team actions.
        const privateTask = yield* createRecord({
          list: "work",
          title: "Owner-only task",
          originKey: "private-task",
        });
        const seqPrivate = yield* latestChangeSeq(privateTask.recordId);

        const workCreated = makeProcess({ when: "created", list: "work" });

        // Active co-owner is allowed; member and removed owner are rejected.
        assert.isNotNull(yield* eventInputs(orgId, meera, workCreated, seqShared, false));
        assert.strictEqual(
          yield* chatReason(eventInputs(orgId, zoya, workCreated, seqShared, false)),
          "not_allowed",
        );
        yield* sql`UPDATE kin_people SET removed_at = ${at} WHERE org_id = ${orgId} AND person_id = ${meera}`;
        assert.strictEqual(
          yield* chatReason(eventInputs(orgId, meera, workCreated, seqShared, false)),
          "not_allowed",
        );

        // Non-event process rejected.
        assert.strictEqual(
          yield* chatReason(
            eventInputs(orgId, rhea, makeProcess({ when: "button" }), seqShared, false),
          ),
          "invalid_state",
        );

        // Disallowed lists rejected.
        for (const badList of [
          "invoices",
          "clients",
          "docs",
          "deals",
          `list:${privateProposal.id}`,
        ]) {
          assert.strictEqual(
            yield* chatReason(
              eventInputs(
                orgId,
                rhea,
                makeProcess({ when: "created", list: badList }),
                seqShared,
                false,
              ),
            ),
            "not_allowed",
          );
        }

        // Missing / cross-org seq fails cleanly.
        assert.strictEqual(
          yield* chatReason(eventInputs(orgId, rhea, workCreated, 999_999, false)),
          "not_found",
        );
        assert.strictEqual(
          yield* chatReason(eventInputs(otherOrgId, rhea, workCreated, seqShared, false)),
          "not_allowed",
        );

        // Private task rejected.
        assert.strictEqual(
          yield* chatReason(eventInputs(orgId, rhea, workCreated, seqPrivate, false)),
          "not_allowed",
        );

        // Unconfirmed suggestion rejected.
        yield* sql`UPDATE kin_records SET confirmed = 0 WHERE org_id = ${orgId} AND record_id = ${sharedTask.recordId}`;
        assert.strictEqual(
          yield* chatReason(eventInputs(orgId, rhea, workCreated, seqShared, false)),
          "not_allowed",
        );
        yield* sql`UPDATE kin_records SET confirmed = 1 WHERE org_id = ${orgId} AND record_id = ${sharedTask.recordId}`;

        // Sensitive record rejected (both first step and wait refresh).
        yield* sql`UPDATE kin_records SET sensitive = 1 WHERE org_id = ${orgId} AND record_id = ${sharedTask.recordId}`;
        assert.strictEqual(
          yield* chatReason(eventInputs(orgId, rhea, workCreated, seqShared, true)),
          "not_allowed",
        );
        yield* sql`UPDATE kin_records SET sensitive = 0 WHERE org_id = ${orgId} AND record_id = ${sharedTask.recordId}`;

        // Direct hold in kin_holds rejects reading; lifting it allows reading again.
        yield* sql`INSERT INTO kin_holds (hold_id, org_id, record_id, for_person_id, until_at, set_by_kind, set_by_id, set_at)
          VALUES ('hold-1', ${orgId}, ${sharedTask.recordId}, NULL, ${now + 60_000}, 'person', ${rhea}, ${now})`;
        assert.strictEqual(
          yield* chatReason(eventInputs(orgId, rhea, workCreated, seqShared, false)),
          "not_allowed",
        );
        yield* sql`UPDATE kin_holds SET lifted_at = ${now} WHERE hold_id = 'hold-1'`;
        assert.isNotNull(yield* eventInputs(orgId, rhea, workCreated, seqShared, false));

        // Inherited sensitivity and transitive holds via client/project.
        const client = yield* createRecord({
          list: "clients",
          title: "Invented Client",
          originKey: "party-gov",
        });
        const project = yield* createRecord({
          list: "projects",
          partyId: client.recordId,
          title: "Invented Project",
          originKey: "proj-gov",
        });
        const projSeq = yield* latestChangeSeq(project.recordId);
        const projectTask = yield* createRecord({
          list: "work",
          title: "Project task",
          team: true,
          projectId: project.recordId,
          partyId: client.recordId,
          originKey: "task-proj-gov",
        });
        const projTaskSeq = yield* latestChangeSeq(projectTask.recordId);

        // Project reads work when Clients is on, and project commercial fields are refused.
        const projValues = yield* eventInputs(
          orgId,
          rhea,
          makeProcess({ when: "created", list: "projects" }),
          projSeq,
          false,
        );
        assert.isNotNull(projValues);
        assert.strictEqual(projValues.client, client.key);
        assert.strictEqual(
          yield* chatReason(
            eventInputs(
              orgId,
              rhea,
              makeProcess(
                { when: "created", list: "projects" },
                { steps: [{ action: "createTask", with: { title: { field: "hourlyRate" } } }] },
              ),
              projSeq,
              false,
            ),
          ),
          "not_allowed",
        );

        // Holding the client transitively blocks tasks under its project.
        yield* sql`INSERT INTO kin_holds (hold_id, org_id, record_id, for_person_id, until_at, set_by_kind, set_by_id, set_at)
          VALUES ('hold-client', ${orgId}, ${client.recordId}, NULL, ${now + 60_000}, 'person', ${rhea}, ${now})`;
        assert.strictEqual(
          yield* chatReason(eventInputs(orgId, rhea, workCreated, projTaskSeq, false)),
          "not_allowed",
        );
        yield* sql`UPDATE kin_holds SET lifted_at = ${now} WHERE hold_id = 'hold-client'`;

        // Marking the client sensitive blocks both the project and tasks under it.
        yield* sql`UPDATE kin_records SET sensitive = 1 WHERE org_id = ${orgId} AND record_id = ${client.recordId}`;
        assert.strictEqual(
          yield* chatReason(
            eventInputs(
              orgId,
              rhea,
              makeProcess({ when: "created", list: "projects" }),
              projSeq,
              false,
            ),
          ),
          "not_allowed",
        );
        assert.strictEqual(
          yield* chatReason(eventInputs(orgId, rhea, workCreated, projTaskSeq, false)),
          "not_allowed",
        );
        yield* sql`UPDATE kin_records SET sensitive = 0 WHERE org_id = ${orgId} AND record_id = ${client.recordId}`;

        // Turning Clients section off blocks projects and any work process referencing client/project.
        yield* KinShell.set(orgId, rhea, 0, [{ id: "clients", on: false }]);
        assert.strictEqual(
          yield* chatReason(
            eventInputs(
              orgId,
              rhea,
              makeProcess({ when: "created", list: "projects" }),
              projSeq,
              false,
            ),
          ),
          "not_allowed",
        );
        assert.strictEqual(
          yield* chatReason(
            eventInputs(
              orgId,
              rhea,
              makeProcess(
                { when: "created", list: "work" },
                { steps: [{ action: "sendMessage", with: { text: { field: "client" } } }] },
              ),
              projTaskSeq,
              false,
            ),
          ),
          "not_allowed",
        );
        const workNoClients = yield* eventInputs(orgId, rhea, workCreated, projTaskSeq, false);
        assert.isNotNull(workNoClients);
        assert.isFalse(Object.hasOwn(workNoClients, "client"));
        assert.isFalse(Object.hasOwn(workNoClients, "project"));
      }).pipe(Effect.provide(layer)),
  );
});
