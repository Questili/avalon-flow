// Loaded first: the chat and trigger modules import each other.
import "../../chat/KinChatService.ts";
// oxlint-disable effecttsgo/node-builtin-import -- isolated temp sqlite files for backup/crash tests.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { KinOrgId, KinPersonId, type KinWorkPrincipal } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { ServerConfig } from "../../../config.ts";
import { scopesNamed } from "../../access/KinScopes.testkit.ts";
import * as KinChatRepository from "../../chat/KinChatRepository.ts";
import { KinIdentity, KinIdentityConfig } from "../../chat/KinIdentity.ts";
import { withFixtureClock } from "../../fixtureClock.testkit.ts";
import { receiptsList, setAgainst } from "../../gendocs/receipts.ts";
import * as KinEventQueue from "../../lead/KinEventQueue.ts";
import * as KinPersistence from "../../persistence/KinPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import * as KinShell from "../../shell/KinShell.ts";
import { readProfile } from "../../work/companyProfile.ts";
import * as KinImport from "../../work/KinImport.ts";
import * as KinRecords from "../../work/KinRecords.ts";
import { logTouch } from "../../work/touches.ts";
import { makeSqlSpaceStore } from "../store/SqlSpaceStore.ts";
import { snapshotDatabase } from "./backup.ts";
import { describeTransfer } from "./report.ts";
import { readMoveinRecord, resolveMovedLink } from "./schema.ts";
import { applyTransfer, MoveinError, rehearseTransfer } from "./transfer.ts";

// Invented company (Ambermill), people, clients and amounts only.
const orgId = KinOrgId.make("kin-default");
const ownerId = KinPersonId.make("kin-default-owner");
const at = "2026-04-01T00:00:00.000Z";
const NOW = Date.parse("2026-12-22T06:00:00.000Z");
const person = (id: string): KinWorkPrincipal => ({
  _tag: "person",
  personId: KinPersonId.make(id),
});

const seedLayer = KinImport.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(KinRecords.layer, KinShell.layer)),
  Layer.provideMerge(
    KinIdentity.layer.pipe(
      Layer.provide(
        Layer.succeed(KinIdentityConfig, {
          orgName: "Ambermill",
          ownerHandle: "rhea",
          ownerDisplayName: "Rhea",
        }),
      ),
      Layer.provideMerge(KinChatRepository.layer),
    ),
  ),
  Layer.provideMerge(KinEventQueue.layer),
  Layer.provideMerge(KinPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_ENABLED: true }))),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "kin-space-movein-" })),
  Layer.provideMerge(NodeServices.layer),
  withFixtureClock(NOW),
);

const fileLayer = (filename: string) =>
  KinRecords.layer.pipe(
    Layer.provideMerge(KinEventQueue.layer),
    Layer.provideMerge(NodeSqliteClient.layer({ filename })),
    Layer.provideMerge(NodeServices.layer),
    withFixtureClock(NOW),
  );

const header = {
  format: "kin-import",
  version: 1,
  batch: "ambermill-movein",
  lists: [
    { list: "invoices", template: "invoices" },
    { list: "expenses", template: "expenses" },
    {
      list: "quotes",
      name: "Quotes",
      noun: "Quote",
      amount: true,
      sensitive: true,
      states: ["open", "waiting", "done", "dropped"],
    },
    {
      list: "credit_notes",
      name: "Credit notes",
      noun: "Credit note",
      amount: true,
      sensitive: true,
      states: ["open", "waiting", "dropped"],
    },
    {
      list: "subscriptions",
      name: "Subscriptions",
      noun: "Subscription",
      amount: true,
      sensitive: true,
      states: ["open", "done", "dropped"],
      fields: [
        { label: "Billing cycle", type: "text" },
        { label: "Vendor", type: "text" },
      ],
    },
    { list: "vehicles", name: "Vehicles", noun: "Vehicle" },
  ],
};
const entry = (list: string, source: string, title: string, rest: object) => ({
  entry: { source, list, title, createdAt: "2026-11-02", ...rest },
});

const seedRows = [
  {
    client: {
      source: "kaveri",
      name: "Kaveri Foods",
      terms: "Net 15",
      gstin: "29ABCDE1234F1Z5",
      createdAt: "2026-04-02",
    },
  },
  { client: { source: "quiet", name: "Quiet Harbour", sensitive: true, createdAt: "2026-04-05" } },
  {
    contact: {
      source: "k1",
      client: "kaveri",
      name: "Asha Rao",
      role: "Accounts",
      emails: ["asha@kaveri.example"],
    },
  },
  {
    project: {
      source: "site",
      name: "Kaveri website",
      client: "kaveri",
      target: "2027-02-01",
      createdAt: "2026-05-01",
    },
  },
  { project: { source: "hush", name: "Quiet rebrand", client: "quiet", createdAt: "2026-05-02" } },
  entry("work", "w1", "Design the menu page", {
    project: "site",
    due: "2026-12-20",
    urgent: true,
    steps: [
      { title: "Sketch", done: true },
      { title: "Review", done: false },
    ],
  }),
  entry("work", "w2", "Private board note", {
    project: "hush",
    due: "2026-12-28",
  }),
  entry("vehicles", "v1", "Delivery van", {}),
  entry("invoices", "i1", "Packaging design", {
    state: "waiting",
    client: "kaveri",
    project: "site",
    date: "2026-12-01",
    due: "2026-12-16",
    amount: "118000",
    number: "INV/26-27/007",
    payments: [
      { source: "p1", amount: "40000", paidOn: "2026-12-08" },
      { source: "p2", amount: "10000", paidOn: "2026-12-08", withheld: true },
    ],
  }),
  entry("invoices", "i2", "Quiet retainer", {
    state: "waiting",
    client: "quiet",
    project: "hush",
    date: "2026-12-05",
    due: "2026-12-12",
    amount: "90000",
    number: "INV/26-27/008",
  }),
  entry("receipts", "r1", "Advance for signs", {
    state: "waiting",
    client: "kaveri",
    project: "site",
    date: "2026-12-02",
    amount: "15000",
    payments: [{ source: "p10", amount: "15000", paidOn: "2026-12-02" }],
  }),
  entry("quotes", "q1", "Kaveri site, fixed price", {
    state: "done",
    client: "kaveri",
    project: "site",
    date: "2026-10-01",
    amount: "118000",
  }),
  entry("expenses", "e1", "Design tool", {
    state: "done",
    date: "2026-12-04",
    amount: "4500",
    category: "software",
    fields: { vendor: "Figma", paidWith: "upi" },
  }),
  entry("subscriptions", "s1", "Design tool", {
    due: "2027-01-05",
    amount: "4500",
    fields: { billingCycle: "monthly", vendor: "Figma" },
  }),
  {
    deal: {
      source: "d1",
      client: "kaveri",
      title: "Kaveri phase 2",
      stage: "proposal",
      value: { amount: "450000", currency: "INR" },
      expected: "2027-01-15",
    },
  },
];

const seedCompany = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO kin_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00', '02:00', 0, 1, '09:00', '[]')`;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('zoya', ${orgId}, 'zoya', 'Zoya', ${at}, 'member'),
      ('dev', ${orgId}, 'dev', 'Dev', ${at}, 'member'),
      ('arjun', ${orgId}, 'arjun', 'Arjun', ${at}, 'member')`;
  yield* scopesNamed(orgId);
  yield* sql`UPDATE kin_people SET sees_clients = (person_id = 'zoya'),
      sees_money = (person_id IN ('dev', 'arjun')) WHERE access = 'member'`;
  yield* sql`INSERT INTO kin_handovers (org_id, person_id, thing, scope, given_by, given_at)
    VALUES (${orgId}, 'arjun', 'books', '', ${ownerId}, ${NOW})`;
  const { rev: _rev, updatedAt: _at, ...profile } = yield* readProfile(orgId);
  yield* sql`INSERT INTO kin_company_profile (org_id, profile_json, rev, updated_at,
      updated_by_kind, updated_by_id)
    VALUES (${orgId}, ${JSON.stringify({ ...profile, country: "IN", homeCurrency: "INR", financialYearStartMonth: 4 })},
      1, ${NOW}, 'person', ${ownerId})`;
  yield* receiptsList(orgId);
  const applied = yield* (yield* KinImport.KinImport).apply(
    orgId,
    ownerId,
    Stream.fromIterable([header, ...seedRows].map((one) => JSON.stringify(one))),
  );
  assert.deepStrictEqual(applied.problems, []);

  const records = yield* KinRecords.KinRecords;
  const writer = { actor: { _tag: "person", personId: ownerId }, via: "owner" } as const;
  const rowOf = Effect.fn(function* (title: string) {
    const [row] = yield* sql<{ recordId: string; key: string }>`SELECT record_id AS "recordId", key
      FROM kin_records WHERE org_id = ${orgId} AND title = ${title}`;
    if (row === undefined) throw new Error(`Not seeded: ${title}`);
    return row;
  });

  const taskRow = yield* rowOf("Design the menu page");
  const invRow = yield* rowOf("Packaging design");
  const clientRow = yield* rowOf("Kaveri Foods");
  const projRow = yield* rowOf("Kaveri website");
  const privTaskRow = yield* rowOf("Private board note");
  const advRow = yield* rowOf("Advance for signs");
  const expRow = yield* rowOf("Design tool");

  // Attach invoice PDF and expense receipt files as the live app stores them.
  yield* sql`UPDATE kin_records SET fields_json = json_set(fields_json, '$.file', 'att_inv_007')
    WHERE org_id = ${orgId} AND record_id = ${invRow.recordId}`;
  yield* sql`UPDATE kin_records SET fields_json = json_set(fields_json, '$.receipt', 'att_rcpt_figma')
    WHERE org_id = ${orgId} AND record_id = ${expRow.recordId}`;

  yield* records.update(orgId, writer, taskRow.key, {
    owner: person("zoya"),
    notes: "Ready for client sign-off",
  });
  yield* records.update(orgId, writer, projRow.key, {
    owner: person("dev"),
    fields: { members: ["person:zoya"] },
  });
  yield* records.update(orgId, writer, privTaskRow.key, { sensitive: true });
  yield* setAgainst(orgId, writer, advRow.key, invRow.key, false);

  yield* logTouch(orgId, {
    partyId: clientRow.recordId,
    kind: "call",
    at: NOW - 2 * 86_400_000,
    note: "Reviewed packaging draft",
    personId: null,
    by: { kind: "person", id: "zoya" },
    originKey: "movein:touch:1",
    now: NOW,
  });

  // Seed one confirmed bank statement with two lines that add up cleanly.
  const reviewJson = JSON.stringify({
    statement: {
      kind: "account",
      bank: "HDFC",
      account: "4321",
      currency: "INR",
      from: "2026-12-01",
      to: "2026-12-18",
      openingMinor: 5_000_000,
      closingMinor: 8_550_000,
      rows: [
        {
          index: 0,
          date: "2026-12-08",
          description: "NEFT KAVERI FOODS",
          reference: "UTR1001",
          amountMinor: 4_000_000,
          direction: "credit",
          balanceMinor: 9_000_000,
          foreign: null,
        },
        {
          index: 1,
          date: "2026-12-04",
          description: "UPI FIGMA",
          reference: "UPI2002",
          amountMinor: 450_000,
          direction: "debit",
          balanceMinor: 8_550_000,
          foreign: null,
        },
      ],
      check: { status: "adds_up", line: "Adds up" },
    },
    format: "csv",
    source: "file",
    known: [],
    matches: [],
  });
  yield* sql`INSERT INTO kin_bank_statements (
      org_id, statement_id, attachment_id, file_name, chat_id, agent_id, wakeup_id,
      status, source, account, review_json, created_at, read_at, applied_at, applied_by
    ) VALUES (
      ${orgId}, 'st_dec_1', 'att_stmt_dec', 'hdfc-dec.csv', 'chat-1', 'finance', 'wake-1',
      'read', 'file', 'HDFC 4321', ${reviewJson}, ${NOW - 86_400_000}, ${NOW - 86_400_000},
      ${NOW - 43_200_000}, ${ownerId}
    )`;

  // Seed a chat, a message referencing the task & invoice, a card pointing at the invoice, and a file link.
  yield* sql`INSERT INTO kin_chats (
      chat_id, org_id, kind, title, last_seq, created_at, task_record_id
    ) VALUES ('chat-task-1', ${orgId}, 'team_group', 'Design the menu page', 1, ${at}, ${taskRow.recordId})`;
  yield* sql`INSERT INTO kin_chat_members (
      org_id, chat_id, member_id, role, joined_at, principal_kind, person_id, joined_seq
    ) VALUES (${orgId}, 'chat-task-1', 'mem-1', 'owner', ${at}, 'person', ${ownerId}, 0)`;
  yield* sql`INSERT INTO kin_messages (
      message_id, org_id, chat_id, seq, author_kind, author_person_id, author_member_id,
      author_role, kind, body, mentions_json, status, created_at, refs_json
    ) VALUES (
      'msg-1', ${orgId}, 'chat-task-1', 1, 'human', ${ownerId}, 'mem-1',
      'owner', 'text', ${`Check ${taskRow.key} and ${invRow.key} today.`}, '[]', 'posted', ${at},
      ${JSON.stringify([{ _tag: "record", key: taskRow.key, title: "Design the menu page", kind: "task" }])}
    )`;
  yield* sql`INSERT INTO kin_widgets (
      widget_id, org_id, chat_id, message_id, widget_class, type, revision, state_json,
      awaiting_json, updated_at
    ) VALUES (
      'wid-inv-1', ${orgId}, 'chat-task-1', 'msg-1', 'native', 'doc', 1,
      ${JSON.stringify({ recordId: invRow.recordId, key: invRow.key, title: "Packaging design" })},
      '[]', ${NOW}
    )`;
  yield* scopesNamed(orgId);
  return { taskRow, invRow, clientRow, projRow, privTaskRow };
});

describe("Space movein one-time transfer", () => {
  it.effect(
    "rehearses on a copy, catches a planted mismatch, and leaves the live database untouched",
    () =>
      Effect.gen(function* () {
        const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-movein-rehearse-"));
        const dbPath = NodePath.join(tmpDir, "statev2.sqlite");
        const badDbPath = NodePath.join(tmpDir, "bad.sqlite");

        return yield* Effect.gen(function* () {
          yield* Effect.gen(function* () {
            yield* seedCompany;
            yield* snapshotDatabase(dbPath);
          }).pipe(Effect.provide(seedLayer));

          const rehearsal = yield* rehearseTransfer({ orgId, by: ownerId }).pipe(
            Effect.provide(fileLayer(dbPath)),
          );
          assert.strictEqual(rehearsal.status, "transferred");
          if (rehearsal.status !== "transferred") throw new Error("unreachable");
          assert.strictEqual(rehearsal.dryRun, true);
          assert.deepStrictEqual(rehearsal.verification.mismatches, []);
          assert.strictEqual(rehearsal.verification.ok, true);
          assert.strictEqual(rehearsal.counts.clients, 2);
          assert.strictEqual(rehearsal.counts.invoices, 2);
          assert.strictEqual(rehearsal.counts.accounts, 1);
          assert.strictEqual(rehearsal.counts.statements, 1);
          assert.strictEqual(rehearsal.counts.bank_lines, 2);
          assert.isAbove(rehearsal.historyEntries, 10);
          assert.include(
            rehearsal.leftOut.map((one) => one.what),
            'Entries on the list "vehicles"',
          );
          const rehearsalText = describeTransfer(rehearsal, dbPath);
          assert.include(rehearsalText, "Rehearsal passed on a copy of the database");
          assert.include(rehearsalText, "Bank statements: 1");

          const afterRehearse = yield* readMoveinRecord(orgId).pipe(
            Effect.provide(NodeSqliteClient.layer({ filename: dbPath, readonly: true })),
          );
          assert.isUndefined(afterRehearse);

          NodeFS.copyFileSync(dbPath, badDbPath);
          yield* Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* sql`UPDATE kin_records SET state = 'done'
              WHERE org_id = ${orgId} AND title = 'Quiet retainer'`;
          }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: badDbPath })));

          const failedRehearsal = yield* rehearseTransfer({ orgId, by: ownerId }).pipe(
            Effect.provide(fileLayer(badDbPath)),
          );
          assert.strictEqual(failedRehearsal.status, "transferred");
          if (failedRehearsal.status !== "transferred") throw new Error("unreachable");
          assert.strictEqual(failedRehearsal.verification.ok, false);
          assert.isAbove(failedRehearsal.verification.mismatches.length, 0);
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              NodeFS.rmSync(tmpDir, { recursive: true, force: true });
            }),
          ),
        );
      }),
  );

  it.effect(
    "backs up, applies atomically, stays idempotent, preserves privacy/history/chat links, and rolls back on crash",
    () =>
      Effect.gen(function* () {
        const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-movein-apply-"));
        const dbPath = NodePath.join(tmpDir, "statev2.sqlite");
        const backupPath = NodePath.join(tmpDir, "statev2.backup.sqlite");
        const crashDbPath = NodePath.join(tmpDir, "crash.sqlite");
        const crashBackupPath = NodePath.join(tmpDir, "crash.backup.sqlite");

        return yield* Effect.gen(function* () {
          const seeded = yield* Effect.gen(function* () {
            const info = yield* seedCompany;
            yield* snapshotDatabase(dbPath);
            return info;
          }).pipe(Effect.provide(seedLayer));

          NodeFS.copyFileSync(dbPath, crashDbPath);
          const crashed = yield* applyTransfer({
            orgId,
            by: ownerId,
            dbPath: crashDbPath,
            backupPath: crashBackupPath,
            beforeCommit: () =>
              Effect.fail(new MoveinError({ message: "Simulated crash before COMMIT" })),
          }).pipe(Effect.provide(fileLayer(crashDbPath)), Effect.result);
          assert.strictEqual(crashed._tag, "Failure");
          assert.strictEqual(NodeFS.existsSync(crashBackupPath), true);

          const crashState = yield* Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const [spaces] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_engine_spaces`;
            const [ids] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_engine_ids`;
            const movein = yield* readMoveinRecord(orgId);
            return { spaces: spaces?.n ?? 0, ids: ids?.n ?? 0, movein };
          }).pipe(
            Effect.provide(NodeSqliteClient.layer({ filename: crashDbPath, readonly: true })),
          );
          assert.strictEqual(crashState.spaces, 0);
          assert.strictEqual(crashState.ids, 0);
          assert.isUndefined(crashState.movein);

          const applied = yield* applyTransfer({
            orgId,
            by: ownerId,
            dbPath,
            backupPath,
          }).pipe(Effect.provide(fileLayer(dbPath)));
          assert.strictEqual(applied.status, "transferred");
          if (applied.status !== "transferred") throw new Error("unreachable");
          assert.strictEqual(applied.verification.ok, true);
          assert.strictEqual(applied.backupPath, backupPath);
          assert.strictEqual(NodeFS.existsSync(backupPath), true);

          const backupSpaces = yield* SqlClient.SqlClient.use(
            (sql) => sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_engine_spaces`,
          ).pipe(Effect.provide(NodeSqliteClient.layer({ filename: backupPath, readonly: true })));
          assert.strictEqual(backupSpaces[0]?.n, 0);

          const second = yield* applyTransfer({
            orgId,
            by: ownerId,
            dbPath,
          }).pipe(Effect.provide(fileLayer(dbPath)));
          assert.strictEqual(second.status, "already_done");
          assert.include(describeTransfer(second, dbPath), "Already moved to Spaces");

          yield* Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            const store = yield* makeSqlSpaceStore({
              moment: () => Effect.succeed("2026-12-22T11:30"),
              home: () => Effect.succeed("INR"),
            });
            const ownerWho = { id: ownerId, owner: true, roles: [] };
            const zoyaWho = yield* store.who(orgId, { id: "zoya", owner: false });

            const taskLink = yield* resolveMovedLink(orgId, seeded.taskRow.key);
            const invLink = yield* resolveMovedLink(orgId, seeded.invRow.recordId);
            const privLink = yield* resolveMovedLink(orgId, seeded.privTaskRow.key);
            assert.isDefined(taskLink);
            assert.isDefined(invLink);
            assert.isDefined(privLink);

            const inv = yield* store.record(orgId, ownerWho, invLink!.engineId);
            assert.strictEqual(inv?.cells.file, "att_inv_007");
            assert.strictEqual(inv?.cells.number, "INV/26-27/007");
            const taskHist = yield* store.history(orgId, ownerWho, taskLink!.engineId);
            assert.isAbove(taskHist?.length ?? 0, 1);

            const [counter] = yield* sql<{ n: number }>`SELECT n FROM kin_engine_counters
              WHERE org_id = ${orgId} AND name = 'invoices.number'`;
            assert.isAtLeast(counter?.n ?? 0, 8);

            const zoyaTask = yield* store.record(orgId, zoyaWho, taskLink!.engineId);
            assert.strictEqual(zoyaTask?.cells.what, "Design the menu page");
            const zoyaPrivTask = yield* store.record(orgId, zoyaWho, privLink!.engineId);
            assert.isUndefined(zoyaPrivTask);
            const zoyaPrivHist = yield* store.history(orgId, zoyaWho, privLink!.engineId);
            assert.isUndefined(zoyaPrivHist);
            const zoyaInv = yield* store.record(orgId, zoyaWho, invLink!.engineId);
            assert.isUndefined(zoyaInv);
          }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              NodeFS.rmSync(tmpDir, { recursive: true, force: true });
            }),
          ),
        );
      }),
  );
});
