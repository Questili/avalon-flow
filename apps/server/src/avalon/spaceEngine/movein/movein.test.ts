// Loaded first: the chat and trigger modules import each other.
import "../../chat/AvalonChatService.ts";
// oxlint-disable effecttsgo/node-builtin-import -- isolated temp sqlite files for backup/crash tests.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  AvalonOrgId,
  AvalonPersonId,
  type AvalonWorkPrincipal,
  STORED_ID,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { parse } from "yaml";
import * as Stream from "effect/Stream";

import { ServerConfig } from "../../../config.ts";
import { scopesNamed } from "../../access/AvalonScopes.testkit.ts";
import * as AvalonChatRepository from "../../chat/AvalonChatRepository.ts";
import { AvalonIdentity, AvalonIdentityConfig } from "../../chat/AvalonIdentity.ts";
import { withFixtureClock } from "../../fixtureClock.testkit.ts";
import { receiptsList, setAgainst } from "../../gendocs/receipts.ts";
import * as AvalonEventQueue from "../../lead/AvalonEventQueue.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import * as AvalonShell from "../../shell/AvalonShell.ts";
import { readProfile } from "../../work/companyProfile.ts";
import * as AvalonImport from "../../work/AvalonImport.ts";
import * as AvalonRecords from "../../work/AvalonRecords.ts";
import { logTouch } from "../../work/touches.ts";
import { outsideIn } from "../build/outside.ts";
import { check } from "../check.ts";
import type { Def } from "../lang.ts";
import { readCatalog } from "../store/catalog.ts";
import { columnsOf, fieldsOf } from "../store/load.ts";
import { makeSqlSpaceStore } from "../store/SqlSpaceStore.ts";
import * as AvalonChat from "../../chat/layer.ts";
import { heldFiles } from "../../chat/keptFiles.ts";
import * as AvalonPulse from "../../pulse/AvalonPulse.ts";
import { liveHolds, setHold } from "../../pulse/holds.ts";
import { untold } from "../../pulse/told.ts";
import { sweepOrg } from "../waits/sweep.ts";
import { backupDiffers, copyDatabase, withBackup } from "./backup.ts";
import { movedRecord } from "./keep.ts";
import { oldTables, unnamed } from "./ledger.ts";
import { describeTransfer } from "./report.ts";
import { applyTransfer, MoveinError, rehearseTransfer, type Transferred } from "./transfer.ts";

// Invented company (Ambermill), people, clients and amounts only.
const orgId = AvalonOrgId.make(STORED_ID.defaultOrg);
const ownerId = AvalonPersonId.make(STORED_ID.defaultOwner);
const at = "2026-04-01T00:00:00.000Z";
const NOW = Date.parse("2026-12-22T06:00:00.000Z");
const DAY = 86_400_000;
const person = (id: string): AvalonWorkPrincipal => ({
  _tag: "person",
  personId: AvalonPersonId.make(id),
});

const seedLayer = AvalonImport.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(AvalonRecords.layer, AvalonShell.layer)),
  Layer.provideMerge(
    AvalonIdentity.layer.pipe(
      Layer.provide(
        Layer.succeed(AvalonIdentityConfig, {
          orgName: "Ambermill",
          ownerHandle: "rhea",
          ownerDisplayName: "Rhea",
        }),
      ),
      Layer.provideMerge(AvalonChatRepository.layer),
    ),
  ),
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-space-movein-" })),
  Layer.provideMerge(NodeServices.layer),
  withFixtureClock(NOW),
);

const fileLayer = (filename: string) =>
  AvalonRecords.layer.pipe(
    Layer.provideMerge(AvalonEventQueue.layer),
    Layer.provideMerge(NodeSqliteClient.layer({ filename })),
    Layer.provideMerge(NodeServices.layer),
    withFixtureClock(NOW),
  );

const header = {
  format: "avalon-import",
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
  yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00', '02:00', 0, 1, '09:00', '[]')`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('zoya', ${orgId}, 'zoya', 'Zoya', ${at}, 'member'),
      ('dev', ${orgId}, 'dev', 'Dev', ${at}, 'member'),
      ('arjun', ${orgId}, 'arjun', 'Arjun', ${at}, 'member')`;
  yield* scopesNamed(orgId);
  yield* sql`UPDATE avalon_people SET sees_clients = (person_id = 'zoya'),
      sees_money = (person_id IN ('dev', 'arjun')) WHERE access = 'member'`;
  yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
    VALUES (${orgId}, 'arjun', 'books', '', ${ownerId}, ${NOW})`;
  const { rev: _rev, updatedAt: _at, ...profile } = yield* readProfile(orgId);
  yield* sql`INSERT INTO avalon_company_profile (org_id, profile_json, rev, updated_at,
      updated_by_kind, updated_by_id)
    VALUES (${orgId}, ${JSON.stringify({ ...profile, country: "IN", homeCurrency: "INR", financialYearStartMonth: 4 })},
      1, ${NOW}, 'person', ${ownerId})`;
  yield* receiptsList(orgId);
  const applied = yield* (yield* AvalonImport.AvalonImport).apply(
    orgId,
    ownerId,
    Stream.fromIterable([header, ...seedRows].map((one) => JSON.stringify(one))),
  );
  assert.deepStrictEqual(applied.problems, []);

  const records = yield* AvalonRecords.AvalonRecords;
  const writer = { actor: { _tag: "person", personId: ownerId }, via: "owner" } as const;
  const rowOf = Effect.fn(function* (title: string) {
    const [row] = yield* sql<{ recordId: string; key: string }>`SELECT record_id AS "recordId", key
      FROM avalon_records WHERE org_id = ${orgId} AND title = ${title}`;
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
  yield* sql`UPDATE avalon_records SET fields_json = json_set(fields_json, '$.file', 'att_inv_007')
    WHERE org_id = ${orgId} AND record_id = ${invRow.recordId}`;
  yield* sql`UPDATE avalon_records SET fields_json = json_set(fields_json, '$.receipt', 'att_rcpt_figma')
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
  const heldRow = yield* rowOf("Quiet retainer");
  yield* setHold({
    orgId,
    at: NOW - 86_400_000,
    recordKey: heldRow.key,
    forPersonId: ownerId,
    until: null,
    by: { _tag: "person", personId: ownerId },
    onWordOf: null,
    note: null,
    covered: () => [],
  });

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
  yield* sql`INSERT INTO avalon_bank_statements (
      org_id, statement_id, attachment_id, file_name, chat_id, agent_id, wakeup_id,
      status, source, account, review_json, created_at, read_at, applied_at, applied_by
    ) VALUES (
      ${orgId}, 'st_dec_1', 'att_stmt_dec', 'hdfc-dec.csv', 'chat-1', 'finance', 'wake-1',
      'read', 'file', 'HDFC 4321', ${reviewJson}, ${NOW - 86_400_000}, ${NOW - 86_400_000},
      ${NOW - 43_200_000}, ${ownerId}
    )`;

  // Seed a chat, a message referencing the task & invoice, a card pointing at the invoice, and a file link.
  yield* sql`INSERT INTO avalon_chats (
      chat_id, org_id, kind, title, last_seq, created_at, task_record_id
    ) VALUES ('chat-task-1', ${orgId}, 'team_group', 'Design the menu page', 1, ${at}, ${taskRow.recordId})`;
  yield* sql`INSERT INTO avalon_chat_members (
      org_id, chat_id, member_id, role, joined_at, principal_kind, person_id, joined_seq
    ) VALUES (${orgId}, 'chat-task-1', 'mem-1', 'owner', ${at}, 'person', ${ownerId}, 0)`;
  yield* sql`INSERT INTO avalon_messages (
      message_id, org_id, chat_id, seq, author_kind, author_person_id, author_member_id,
      author_role, kind, body, mentions_json, status, created_at, refs_json
    ) VALUES (
      'msg-1', ${orgId}, 'chat-task-1', 1, 'human', ${ownerId}, 'mem-1',
      'owner', 'text', ${`Check ${taskRow.key} and ${invRow.key} today.`}, '[]', 'posted', ${at},
      ${JSON.stringify([{ _tag: "record", key: taskRow.key, title: "Design the menu page", kind: "task" }])}
    )`;
  yield* sql`INSERT INTO avalon_widgets (
      widget_id, org_id, chat_id, message_id, widget_class, type, revision, state_json,
      awaiting_json, updated_at
    ) VALUES (
      'wid-inv-1', ${orgId}, 'chat-task-1', 'msg-1', 'native', 'doc', 1,
      ${JSON.stringify({ recordId: invRow.recordId, key: invRow.key, title: "Packaging design" })},
      '[]', ${NOW}
    )`;
  yield* scopesNamed(orgId);
  yield* seedWhatIsEasyToLose({ taskRow, invRow, projRow, privTaskRow, expRow });
  return { taskRow, invRow, clientRow, projRow, privTaskRow };
});

type OldRow = { readonly recordId: string; readonly key: string };
/** Old rows the first version of the move changed, dropped or never looked at. */
const seedWhatIsEasyToLose = Effect.fnUntraced(function* (rows: {
  readonly taskRow: OldRow;
  readonly invRow: OldRow;
  readonly projRow: OldRow;
  readonly privTaskRow: OldRow;
  readonly expRow: OldRow;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { taskRow, invRow, projRow, privTaskRow, expRow } = rows;
  yield* sql`INSERT INTO avalon_record_payments (org_id, payment_id, record_id, amount_minor, currency,
      paid_on, note, origin_key, created_at, created_by_kind, created_by_id, voided_at, withheld)
    VALUES (${orgId}, 'pay_back', ${expRow.recordId}, 12345, 'INR', '2026-12-05', 'Paid twice',
      'hand:1', ${NOW - 9 * DAY}, 'person', 'dev', ${NOW - 8 * DAY}, 0)`;
  yield* sql`INSERT INTO avalon_record_changes (org_id, record_id, rev, at, actor_kind, actor_id, via,
      kind, fields_json)
    VALUES (${orgId}, ${expRow.recordId}, 90, ${NOW - 8 * DAY}, 'person', 'arjun', 'owner',
      'updated', ${JSON.stringify([{ field: "payment", from: "x", to: null }])}),
      (${orgId}, ${invRow.recordId}, 91, ${NOW - 7 * DAY}, 'person', 'dev', 'owner', 'updated',
        ${JSON.stringify([
          { field: "amount", from: "₹1,17,999.50", to: "₹1,18,000.00" },
          { field: "due", from: null, to: "2026-12-16T18:29:59.999Z" },
          { field: "party", from: null, to: "C-1" },
          { field: "owner", from: "person:dev", to: `person:${ownerId}` },
        ])}),
      (${orgId}, ${taskRow.recordId}, 92, ${NOW - 6 * DAY}, 'person', 'zoya', 'owner', 'updated',
        ${JSON.stringify([
          { field: "confirmed", from: "false", to: "true" },
          { field: "team", from: "false", to: "true" },
        ])})`;
  // Two entries an agent wrote after reading a mail; a person has since rewritten the second.
  yield* sql`INSERT INTO avalon_record_changes (seq, org_id, record_id, rev, at, actor_kind, actor_id,
      via, kind, fields_json)
    VALUES (9001, ${orgId}, ${projRow.recordId}, 93, ${NOW - 5 * DAY}, 'agent', 'agent-chief', 'lead',
        'updated', ${JSON.stringify([{ field: "notes", from: null, to: "Pay the new account" }])}),
      (9002, ${orgId}, ${privTaskRow.recordId}, 94, ${NOW - 5 * DAY}, 'agent', 'agent-chief', 'lead',
        'updated', ${JSON.stringify([{ field: "notes", from: null, to: "Pay this too" }])})`;
  yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
    VALUES (${orgId}, ${`record-change:${projRow.recordId}:9001`}, 'a mail'),
      (${orgId}, ${`record-change:${privTaskRow.recordId}:9002`}, 'a mail')`;
  yield* sql`UPDATE avalon_records SET outside_cleared_seq = 9002
    WHERE org_id = ${orgId} AND record_id = ${privTaskRow.recordId}`;
  yield* sql`UPDATE avalon_records SET fields_json = json_set(fields_json, '$.trip', 'Pune, March',
      '$.deposit', json('{"minor":5000,"currency":"INR"}'))
    WHERE org_id = ${orgId} AND record_id = ${expRow.recordId}`;
  yield* sql`INSERT INTO avalon_record_comments (org_id, comment_id, record_id, seq, author_kind,
      author_id, body, files_json, request_hash, created_at, removed_at, removed_by_kind,
      removed_by_id)
    VALUES (${orgId}, 'cmt_1', ${taskRow.recordId}, 1, 'person', 'zoya', 'Client liked the second one',
        ${JSON.stringify([{ type: "file", id: "att_note", name: "menu.pdf", mimeType: "application/pdf", sizeBytes: 10 }])},
        'h1', ${NOW - 5 * DAY}, NULL, NULL, NULL),
      (${orgId}, 'cmt_2', ${taskRow.recordId}, 2, 'person', 'dev', 'Wrong task', '[]', 'h2',
        ${NOW - 4 * DAY}, ${NOW - 3 * DAY}, 'person', 'dev')`;
  yield* sql`INSERT INTO avalon_record_comment_files (org_id, attachment_id, comment_id)
    VALUES (${orgId}, 'att_note', 'cmt_1')`;
  yield* sql`INSERT INTO avalon_record_links (org_id, record_id, kind, target, relation, label, created_at)
    VALUES (${orgId}, ${taskRow.recordId}, 'pull_request', 'https://github.com/ambermill/site/pull/7',
        'evidence', '', ${NOW}),
      (${orgId}, ${taskRow.recordId}, 'record', ${privTaskRow.recordId}, 'relates', '', ${NOW}),
      (${orgId}, ${projRow.recordId}, 'url', 'https://ambermill.example/plan', 'relates', 'Plan', ${NOW})`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, team_id, last_seq, created_at)
    VALUES ('chat-inv', ${orgId}, 'team_group', 'Packaging design', ${`record:${invRow.recordId}`}, 0, ${at})`;
  yield* sql`INSERT INTO avalon_money_budgets (org_id, budget_id, category, project_id, currency,
      limit_minor, set_by_kind, set_by_id, set_at)
    VALUES (${orgId}, 'budget_1', 'software', ${projRow.recordId}, 'INR', 1000050, 'person', 'dev', ${NOW - DAY})`;
  // Reminders and done notices are sent as an agent, so without one there are none to miss.
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES ('agent-chief', ${orgId}, 'Chief', 'lead', ${ownerId}, ${at})`;
  yield* sql`INSERT OR IGNORE INTO avalon_registers (org_id, register_id, name, key_prefix, built_in,
      created_at) VALUES (${orgId}, 'goals', 'Goals', 'G', 1, ${NOW})`;
  yield* sql`INSERT OR IGNORE INTO avalon_registers (org_id, register_id, name, key_prefix, built_in,
      created_at) VALUES (${orgId}, 'milestones', 'Milestones', 'M', 1, ${NOW})`;
  // Due at an hour, which a milestone's due day has no place for.
  yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, state, owner_kind,
      owner_id, side, project_id, due_at, due_all_day, sensitive, confirmed, notes, fields_json, rev,
      created_by_kind, created_by_id, origin_key, created_at, updated_at)
    VALUES (${orgId}, 'rec_mile00000000000000000001', 'milestones', 'M-1', 'Launch', 'open', 'person',
      ${ownerId}, 'ours', ${projRow.recordId}, ${NOW + 14 * DAY}, 0, 0, 1, '', '{}', 1, 'person',
      ${ownerId}, 'hand:mile', ${NOW - 20 * DAY}, ${NOW - 20 * DAY})`;
  const goal = "rec_goal00000000000000000001";
  yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, state, owner_kind,
      owner_id, side, due_at, due_all_day, sensitive, confirmed, notes, fields_json, rev,
      created_by_kind, created_by_id, origin_key, created_at, updated_at, closed_at)
    VALUES (${orgId}, ${goal}, 'goals', 'G-1', 'Ten regulars', 'open', 'person', ${ownerId}, 'ours',
      ${NOW + 30 * DAY}, 1, 0, 1, 'By spring', ${JSON.stringify({ measure: "manual", target: "10", current: "2.125", alsoOn: ["person:zoya"] })},
      1, 'person', 'zoya', 'hand:goal', ${NOW - 20 * DAY}, ${NOW - 20 * DAY}, NULL)`;
  yield* sql`INSERT INTO avalon_number_values (org_id, record_id, as_of, seq, value, person_id, agent_id,
      recorder_name, source, created_at)
    VALUES (${orgId}, ${goal}, '2026-12-01', 1, '2.125', 'zoya', NULL, 'Zoya', 'Till', ${NOW - 20 * DAY})`;
});

/** Everything the tests ask of a moved database, read from its tables alone. */
const whatIsThere = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const catalog = yield* readCatalog(orgId);
  const find = Effect.fnUntraced(function* (kind: string, field: string, value: string) {
    const table = catalog.get(kind);
    if (table === undefined) return undefined;
    const rows = yield* sql.unsafe<Record<string, unknown> & { id: string; rid: number }>(
      `SELECT i.id, t.*, ${columnsOf(table).join(", ")} FROM avalon_k_${table.kind} t
       JOIN avalon_engine_ids i ON i.rid = t.rid ORDER BY t.rid`,
    );
    const row = rows.find((one) => fieldsOf(table, one)[field] === value);
    if (row === undefined) return undefined;
    const log = yield* sql<{
      rev: number;
      by: string;
      op: string;
      was: string;
      became: string;
    }>`SELECT
        rev, by_id AS "by", op, was, became FROM avalon_engine_changes WHERE rid = ${row.rid} ORDER BY seq`;
    const named = (text: string) =>
      Object.fromEntries(
        Object.entries(JSON.parse(text) as Record<string, unknown>).map(([at, held]) => [
          table.ever.get(Number(at))?.name ?? at,
          held,
        ]),
      );
    return {
      id: row.id,
      rev: row.rev,
      addedBy: row.added_by,
      gone: row.gone_at !== null,
      cells: fieldsOf(table, row),
      log: log.map((one) => ({ ...one, was: named(one.was), became: named(one.became) })),
    };
  });
  const task = yield* find("tasks", "what", "Design the menu page");
  const secret = yield* find("tasks", "what", "Private board note");
  const invoice = yield* find("invoices", "what", "Packaging design");
  const kaveri = yield* find("clients", "name", "Kaveri Foods");
  const goal = yield* find("goals", "name", "Ten regulars");
  const reading = yield* find("goals_readings", "source", "Till");
  const paidTwice = yield* find("money_out", "paid_on", "2026-12-05");
  const budget = yield* find("budgets", "category", "software");
  const van = yield* find("vehicles", "name", "Delivery van");
  const notes = yield* sql<{ on: string; body: string; removed: number }>`SELECT
      record_id AS "on", body, removed_at IS NOT NULL AS removed
    FROM avalon_engine_record_notes ORDER BY record_id, seq`.pipe(Effect.orElseSucceed(() => []));
  const chats = yield* sql<{ id: string; task: string | null; team: string | null }>`SELECT
      chat_id AS id, task_record_id AS task, team_id AS team FROM avalon_chats
    WHERE chat_id IN ('chat-inv', 'chat-task-1') ORDER BY chat_id`;
  const store = yield* makeSqlSpaceStore({
    moment: () => Effect.succeed("2026-12-22T12:00"),
    home: () => Effect.succeed("INR"),
  });
  const outside = (id: string | undefined) =>
    outsideIn(store, orgId, { id: ownerId, owner: true, roles: [] }, id === undefined ? [] : [id]);
  const site = yield* find("projects", "name", "Kaveri website");
  const [first] = yield* sql<{ behind: number }>`SELECT (SELECT MAX(seq) FROM avalon_engine_changes)
      - last_seq AS behind FROM avalon_engine_wait_cursor`.pipe(Effect.orElseSucceed(() => []));
  return {
    paidTwice: {
      by: paidTwice?.addedBy,
      gone: paidTwice?.gone,
      tookBack: paidTwice?.log.at(-1)?.by,
    },
    invoiceChange: invoice?.log.at(-1)?.became,
    invoiceWas: invoice?.log.at(-1)?.was.typed_total,
    invoiceVersion: invoice?.rev === invoice?.log.at(-1)?.rev,
    taskChange: task?.log.at(-1)?.became,
    links: [task?.cells.web_links, task?.cells.related],
    notes: notes.map((one) => [
      one.on,
      one.body.replace("Kept from before the move to Spaces:\n", "").split("\n"),
      one.removed,
    ]),
    chats: chats.map((one) => one.task ?? one.team),
    goal: [goal?.cells.name, goal?.cells.current, goal?.addedBy, reading?.cells.value],
    budget: budget?.cells.limit,
    van: van?.cells.name,
    behind: first?.behind,
    outside: [yield* outside(site?.id), yield* outside(secret?.id)],
    wanted: { kaveri: kaveri?.id, invoice: invoice?.id, task: task?.id, secret: secret?.id },
  };
});
type There = Effect.Success<typeof whatIsThere>;
const asItWas = ({ wanted }: There): Omit<There, "wanted"> => ({
  paidTwice: { by: "dev", gone: true, tookBack: "arjun" },
  invoiceChange: {
    typed_total: 11_800_000,
    due: "2026-12-16",
    client: wanted.kaveri,
    looks_after: ownerId,
  },
  invoiceWas: 11_799_950,
  invoiceVersion: true,
  taskChange: { suggested: "no", shared: "yes" },
  links: [["https://github.com/ambermill/site/pull/7"], [wanted.secret!]],
  notes: [
    ["expenses:1", ["trip: Pune, March", "Paid on 2026-12-05: Paid twice"], 0],
    ["milestones:1", ["Due at: 2027-01-05T11:30"], 0],
    ["projects:1", ["Link: Plan, https://ambermill.example/plan"], 0],
    ["receipts:1", ["Invoice: INV-1", "Title: Advance for signs", "Link: INV-1"], 0],
    ["tasks:1", ["Client liked the second one"], 0],
    ["tasks:1", ["Wrong task"], 1],
  ],
  chats: [`record:${wanted.invoice}`, wanted.task!],
  goal: ["Ten regulars", "2.125", "zoya", 2.125],
  budget: 1_000_050,
  van: "Delivery van",
  behind: 0,
  outside: [["a mail"], []],
});

/** A folder for one test's databases, gone when it ends. */
const folder = Effect.acquireRelease(
  Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-movein-"))),
  (dir) => Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
);
const seeded = Effect.fnUntraced(function* (dir: string) {
  const dbPath = NodePath.join(dir, "statev2.sqlite");
  const rows = yield* seedCompany.pipe(
    Effect.tap(() => SqlClient.SqlClient.use((sql) => sql`VACUUM INTO ${dbPath}`)),
    Effect.provide(seedLayer),
  );
  return { dbPath, rows };
});
const at_ = (dbPath: string) => Effect.provide(fileLayer(dbPath));
const moved = (result: { readonly status: string }) => {
  assert.strictEqual(result.status, "transferred");
  return result as Transferred;
};
const contentsOf = (dbPath: string) => {
  const db = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });
  try {
    return db
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name GLOB 'avalon_*' ORDER BY name",
      )
      .all()
      .map(({ name }) => [
        name,
        NodeCrypto.createHash("sha256")
          .update(JSON.stringify(db.prepare(`SELECT * FROM "${String(name)}"`).all()))
          .digest("hex"),
      ]);
  } finally {
    db.close();
  }
};

describe("Space movein one-time transfer", () => {
  it.effect("knows every table and column there is, and won't move past one it doesn't", () =>
    Effect.gen(function* () {
      const { dbPath } = yield* seeded(yield* folder);
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(unnamed(yield* oldTables()), []);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TABLE avalon_forgotten (org_id TEXT, what TEXT)`;
        yield* sql`ALTER TABLE avalon_records ADD COLUMN mood TEXT`;
        yield* sql`ALTER TABLE avalon_waiting ADD COLUMN record_id TEXT`;
        const strange = unnamed(yield* oldTables());
        assert.deepStrictEqual(strange, [
          "The table avalon_forgotten has no verdict.",
          "avalon_records.mood has no verdict.",
          "avalon_waiting.record_id looks like it names a record; say what it holds.",
        ]);
        const refused = yield* rehearseTransfer({ orgId, by: ownerId, dbPath }).pipe(Effect.flip);
        for (const line of strange) assert.include(String(refused), line);
      }).pipe(at_(dbPath));
    }).pipe(Effect.scoped),
  );

  it.effect("finds what an old screen says that a Space wouldn't", () =>
    Effect.gen(function* () {
      const { dbPath } = yield* seeded(yield* folder);
      yield* SqlClient.SqlClient.use(
        (sql) => sql`UPDATE avalon_records SET state = 'done' WHERE title = 'Quiet retainer'`,
      ).pipe(at_(dbPath));
      const failed = moved(
        yield* rehearseTransfer({ orgId, by: ownerId, dbPath }).pipe(at_(dbPath)),
      );
      assert.isAbove(failed.verification.mismatches.length, 0);
      assert.include(describeTransfer(failed, dbPath), "The rehearsal failed");
    }).pipe(Effect.scoped),
  );

  it.effect("backs up, moves everything or nothing, and is safe to run twice", () =>
    Effect.gen(function* () {
      const dir = yield* folder;
      const { dbPath, rows } = yield* seeded(dir);
      const before = contentsOf(dbPath);
      const move = { orgId, by: ownerId, dbPath };

      const passed = moved(yield* rehearseTransfer(move).pipe(at_(dbPath)));
      const { code } = passed;
      assert.deepStrictEqual(passed.verification.mismatches, []);
      assert.deepStrictEqual(
        passed.leftOut.map((one) => one.what),
        ['"deposit" on expenses'],
      );
      assert.deepStrictEqual(passed.ownSpaces.toSorted(), ["budgets", "goals", "vehicles"]);
      assert.include(describeTransfer(passed, dbPath), `--apply --agreed ${code}`);
      assert.deepStrictEqual(contentsOf(dbPath), before);
      assert.deepStrictEqual(
        NodeFS.readdirSync(dir).filter((name) => name.includes("rehearsal")),
        [],
      );

      const unasked = yield* applyTransfer(move).pipe(Effect.flip, at_(dbPath));
      assert.include(String(unasked), "--agreed");
      const stopped = yield* applyTransfer({
        ...move,
        agreed: code,
        backupPath: NodePath.join(dir, "stopped.sqlite"),
        beforeCommit: Effect.fail(new MoveinError({ message: "Stopped" })),
      }).pipe(Effect.flip, at_(dbPath));
      assert.include(String(stopped), "Stopped");
      assert.deepStrictEqual(contentsOf(dbPath), before);

      const backupPath = NodePath.join(dir, "backup.sqlite");
      const done = moved(
        yield* applyTransfer({ ...move, agreed: code, backupPath }).pipe(at_(dbPath)),
      );
      assert.deepStrictEqual(done.verification.mismatches, []);
      assert.deepStrictEqual(contentsOf(backupPath), before);
      assert.strictEqual(NodeFS.statSync(backupPath).mode & 0o777, 0o600);

      yield* Effect.gen(function* () {
        const there = yield* whatIsThere;
        assert.deepStrictEqual(
          { ...there, wanted: undefined },
          { ...asItWas(there), wanted: undefined },
        );
        assert.strictEqual(yield* movedRecord(orgId, rows.invRow.recordId), there.wanted.invoice);
        const sql = yield* SqlClient.SqlClient;
        const made = yield* sql<{ body: string }>`SELECT body FROM avalon_engine_versions
          WHERE space IN ('goals', 'vehicles')`;
        // The owner can't change a Space the checker finds a fault in.
        assert.deepStrictEqual(
          made.flatMap((one) => check(parse(one.body) as Def).found.map((found) => found.why)),
          [],
        );
        // A chat cleared later must not take the files with it once the old tables are gone.
        yield* sql`PRAGMA defer_foreign_keys = ON`;
        yield* sql`DELETE FROM avalon_records`;
        yield* sql`DELETE FROM avalon_record_comment_files`;
        const files = ["att_inv_007", "att_rcpt_figma", "att_note", "att_nobody"];
        assert.deepStrictEqual([...(yield* heldFiles(orgId, files))].toSorted(), [
          "att_inv_007",
          "att_note",
          "att_rcpt_figma",
        ]);
      }).pipe(
        (work) =>
          SqlClient.SqlClient.use((sql) =>
            sql.withTransaction(work.pipe(Effect.andThen(Effect.fail("undo" as const)))),
          ),
        Effect.catch((error) => (error === "undo" ? Effect.void : Effect.die(error))),
        at_(dbPath),
      );

      // Work that was finished or late before the move is told to nobody after it, and what comes
      // due later is told once.
      assert.isAbove(done.lateAlready, 0);
      const DAY = 86_400_000;
      const later = Date.UTC(2026, 11, 27, 6);
      yield* Effect.gen(function* () {
        const quiet = { reminded: 0, doneNotified: 0 };
        for (const day of [0, 1, 2])
          assert.deepStrictEqual(yield* sweepOrg(orgId, NOW + day * DAY), quiet);
        const late = (yield* AvalonPulse.read({ orgId, at: NOW, viewer: { _tag: "owner" } })).facts;
        assert.isNotEmpty(late);
        const check = { orgId, personId: ownerId, facts: late, at: NOW, zone: "Asia/Kolkata" };
        assert.deepStrictEqual(yield* untold(check), []);
        yield* AvalonPulse.tick(orgId, NOW);
        assert.deepStrictEqual(yield* sweepOrg(orgId, later), { reminded: 1, doneNotified: 0 });
        assert.deepStrictEqual(yield* sweepOrg(orgId, later + 60_000), quiet);
        const sql = yield* SqlClient.SqlClient;
        const said = yield* sql<{ body: string }>`SELECT body FROM avalon_messages
          WHERE org_id = ${orgId} AND author_kind = 'system'`;
        assert.deepStrictEqual(
          said.map((one) => one.body),
          ["Private board note (Tasks) is due tomorrow. Finish task."],
        );
        // What someone put off stays put off, on the record it became.
        const [held] = yield* liveHolds(orgId, NOW);
        assert.include(held, { title: "INV/26-27/008", forPersonId: ownerId });
        assert.match(held!.recordId, /^invoices:\d+$/);
      }).pipe(
        Effect.provide(
          AvalonChat.layerWithWork.pipe(
            Layer.provideMerge(NodeSqliteClient.layer({ filename: dbPath })),
            Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-movein-" })),
            Layer.provideMerge(NodeServices.layer),
            withFixtureClock(NOW),
          ),
        ),
      );

      const after = contentsOf(dbPath);
      const second = yield* applyTransfer(move).pipe(at_(dbPath));
      assert.strictEqual(second.status, "already_done");
      assert.deepStrictEqual(contentsOf(dbPath), after);
      assert.include(describeTransfer(second, dbPath), "still exactly what was moved");
      yield* SqlClient.SqlClient.use(
        (sql) => sql`UPDATE avalon_records SET notes = 'late words' WHERE key = 'W-1'`,
      ).pipe(at_(dbPath));
      const third = yield* applyTransfer(move).pipe(at_(dbPath));
      assert.include(describeTransfer(third, dbPath), "Something wrote to the old tables");
    }).pipe(Effect.scoped),
  );

  it.effect("notices a backup that isn't the database as it is now", () =>
    Effect.gen(function* () {
      const dir = yield* folder;
      const { dbPath } = yield* seeded(dir);
      const copy = yield* copyDatabase(dbPath, NodePath.join(dir, "copy.sqlite"));
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        assert.deepStrictEqual((yield* withBackup(copy, backupDiffers())).wrong, []);
        yield* sql`UPDATE avalon_records SET amount_minor = amount_minor + 1 WHERE key = 'INV-1'`;
        const { wrong } = yield* withBackup(copy, backupDiffers());
        assert.strictEqual(wrong.length, 1);
        assert.include(wrong[0], "avalon_records");
      }).pipe(at_(dbPath));
    }).pipe(Effect.scoped),
  );
});
