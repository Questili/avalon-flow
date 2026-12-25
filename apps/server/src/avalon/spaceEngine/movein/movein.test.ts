// Loaded first: the chat and trigger modules import each other.
import { readBell } from "../../bell/bell.ts";
import { allTold } from "../../bell/bell.testkit.ts";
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
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  AvalonRecordKey,
  type AvalonWorkPrincipal,
  STORED_ID,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import { parse } from "yaml";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../../config.ts";
import { oldScopesNamed } from "./old/oldScopes.testkit.ts";
import * as AvalonChatRepository from "../../chat/AvalonChatRepository.ts";
import { AvalonIdentity, AvalonIdentityConfig } from "../../chat/AvalonIdentity.ts";
import { withFixtureClock } from "../../fixtureClock.testkit.ts";
import { receiptsList, setAgainst } from "./old/receipts.testkit.ts";
import * as AvalonEventQueue from "../../lead/AvalonEventQueue.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import * as AvalonShell from "./old/AvalonShell.ts";
import { CompanyAsOf, readProfile, setProfile } from "../../work/companyProfile.ts";
import { migrateTaskCommentsForRecord } from "../../work/taskCommentCarryOver.ts";
import * as AvalonImport from "./old/AvalonImport.testkit.ts";
import * as AvalonRecords from "./old/AvalonRecords.ts";
import { logTouch } from "./old/touches.ts";
import { originKeyOf, rowFingerprints } from "./old/bankList.ts";
import { ensureBankList, rowFields, rowTitle } from "./old/bankList.testkit.ts";
import type { Statement } from "../../work/statements/statementTable.ts";
import { outsideIn } from "../build/outside.ts";
import { check } from "../check.ts";
import type { Brought } from "../compare/bringOver.ts";
import type { Def } from "../lang.ts";
import type { Raw, Source } from "../types.ts";
import { starterSources } from "../starters/starters.ts";
import { columnOf, readCatalog, tableOf } from "../store/catalog.ts";
import { columnsOf, fieldsOf } from "../store/load.ts";
import { numberedAt } from "../prints/numberedAt.ts";
import { spaceStore } from "../service/SpaceRecords.ts";
import { makeSqlSpaceStore } from "../store/SqlSpaceStore.ts";
import * as AvalonChat from "../../chat/layer.ts";
import { heldFiles } from "../../chat/keptFiles.ts";
import { typedSql } from "../../chat/keySent.ts";
import * as AvalonPulse from "../../pulse/AvalonPulse.ts";
import { liveHolds } from "../../pulse/holds.ts";
import { untold } from "../../pulse/told.ts";
import { sweepOrg } from "../waits/sweep.ts";
import { backupDiffers, copyDatabase, removeUnusedBackup, withBackup } from "./backup.ts";
import type { OldHistory } from "./history.ts";
import { movedRecord } from "./keep.ts";
import { teamCan } from "./old/teamView.ts";
import { LEDGER, oldTables, unnamed } from "./ledger.ts";
import { describeTransfer } from "./report.ts";
import {
  applyTransfer,
  type Mistake,
  MoveinError,
  rehearseTransfer,
  type Transferred,
} from "./transfer.ts";

// Invented company (Ambermill), people, clients and amounts only.
const orgId = AvalonOrgId.make(STORED_ID.defaultOrg);
const ownerId = AvalonPersonId.make(STORED_ID.defaultOwner);
const whose = Effect.succeed({ orgId, by: ownerId });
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
  yield* oldScopesNamed(orgId);
  yield* sql`UPDATE avalon_people SET sees_clients = (person_id = 'zoya'),
      sees_money = (person_id IN ('dev', 'arjun')) WHERE access = 'member'`;
  yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
    VALUES (${orgId}, 'arjun', 'books', '', ${ownerId}, ${NOW})`;
  const { rev: _rev, updatedAt: _at, ...profile } = yield* readProfile(orgId);
  yield* sql`INSERT INTO avalon_company_profile (org_id, profile_json, rev, updated_at,
      updated_by_kind, updated_by_id)
    VALUES (${orgId}, ${JSON.stringify({ ...profile, country: "IN", gstin: "29AABCT1234F1Z5", homeCurrency: "INR", financialYearStartMonth: 4 })},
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
  yield* sql`INSERT INTO avalon_holds (hold_id, org_id, record_id, set_by_kind, set_by_id,
      for_person_id, set_at)
    VALUES ('hold-old', ${orgId}, ${heldRow.recordId}, 'person', ${ownerId}, ${ownerId},
      ${NOW - DAY})`;

  yield* logTouch(orgId, {
    partyId: clientRow.recordId,
    kind: "call",
    at: NOW - 2 * 86_400_000,
    note: "Reviewed packaging draft",
    personId: "dev",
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
  yield* seedWhatIsEasyToLose({ taskRow, invRow, projRow, privTaskRow, expRow });
  yield* oldScopesNamed(orgId);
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
      removed_by_id, coding_agent_key)
    VALUES (${orgId}, 'cmt_1', ${taskRow.recordId}, 1, 'person', 'zoya', 'Client liked the second one',
        ${JSON.stringify([{ type: "file", id: "att_note", name: "menu.pdf", mimeType: "application/pdf", sizeBytes: 10 }])},
        'h1', ${NOW - 5 * DAY}, NULL, NULL, NULL, 'key-zoya'),
      (${orgId}, 'cmt_2', ${taskRow.recordId}, 2, 'person', 'dev', 'Wrong task', '[]', 'h2',
        ${NOW - 4 * DAY}, ${NOW - 3 * DAY}, 'person', 'dev', NULL)`;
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

/** One moved record by what a field of it says, with its history, read from its tables alone. */
const foundIn = Effect.fnUntraced(function* (kind: string, field: string, value: string) {
  const sql = yield* SqlClient.SqlClient;
  const catalog = yield* readCatalog(orgId);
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

/** Everything the tests ask of a moved database, read from its tables alone. */
const whatIsThere = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = foundIn;
  const task = yield* find("tasks", "what", "Design the menu page");
  const secret = yield* find("tasks", "what", "Private board note");
  const invoice = yield* find("invoices", "what", "Packaging design");
  const kaveri = yield* find("clients", "name", "Kaveri Foods");
  const goal = yield* find("goals", "what", "Ten regulars");
  const reading = yield* find("readings", "source", "Till");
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
  const tool = yield* find("expenses", "what", "Design tool");
  const launch = yield* find("milestones", "name", "Launch");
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
    notes: notes.map((one) => [one.on, one.body, one.removed]),
    ownFields: [tool?.cells.trip, tool?.cells.deposit, launch?.cells.due_time, site?.cells.links],
    chats: chats.map((one) => one.task ?? one.team),
    goal: [goal?.cells.what, goal?.cells.so_far, goal?.addedBy, reading?.cells.value],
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
    ["tasks:1", "Client liked the second one", 0],
    ["tasks:1", "Wrong task", 1],
  ],
  ownFields: ["Pune, March", 5000, "2027-01-05T11:30", ["Plan: https://ambermill.example/plan"]],
  chats: [`record:${wanted.invoice}`, wanted.task!],
  goal: ["Ten regulars", 2.125, "zoya", 2.125],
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
const seeded = Effect.fnUntraced(function* (
  dir: string,
  more: typeof seedEveryday | Effect.Effect<void> = Effect.void,
) {
  const dbPath = NodePath.join(dir, "statev2.sqlite");
  const rows = yield* seedCompany.pipe(
    Effect.tap(() => more),
    Effect.tap(() => SqlClient.SqlClient.use((sql) => sql`VACUUM INTO ${dbPath}`)),
    Effect.provide(seedLayer),
  );
  return { dbPath, rows };
});
const at_ = (dbPath: string) => Effect.provide(fileLayer(dbPath));
/** The moved company with its chats and reminders, as the server runs it. */
const inUse = (dbPath: string) =>
  Effect.provide(
    AvalonChat.layerWithWork.pipe(
      Layer.provideMerge(NodeSqliteClient.layer({ filename: dbPath })),
      Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-movein-" })),
      Layer.provideMerge(NodeServices.layer),
      withFixtureClock(NOW),
    ),
  );
/** Every name as the app had it when it was called Kin. */
const underTheOldName = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const old = (text: string) => text.replace(/avalon(?=_)|(?<=_)avalon/g, "kin");
  const parts = yield* sql<{ type: string; name: string; sql: string }>`SELECT type, name, sql
    FROM sqlite_schema WHERE type IN ('index', 'trigger') AND sql LIKE '%avalon%'`;
  for (const { type, name } of parts) yield* sql.unsafe(`DROP ${type} "${name}"`);
  const tables = yield* sql<{ name: string }>`SELECT name FROM pragma_table_list
    WHERE schema = 'main' AND type IN ('table', 'virtual') AND name LIKE 'avalon%'`;
  for (const { name } of tables)
    yield* sql.unsafe(`ALTER TABLE "${name}" RENAME TO "${old(name)}"`);
  for (const part of parts) yield* sql.unsafe(old(part.sql));
});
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

type BankRow = readonly [
  day: string,
  what: string,
  way: "credit" | "debit",
  minor: number,
  dollars?: number,
];
/** A bank's file as the app kept it once the owner had confirmed what it matched. */
const bankFile = Effect.fnUntraced(function* (
  name: string,
  {
    account,
    from,
    to,
    opening,
    first = 0,
    rows,
    answer,
  }: {
    readonly account: string;
    readonly from: string;
    readonly to: string;
    readonly opening: number;
    /** How many of the account's lines came before, where the bank numbers them on. */
    readonly first?: number;
    readonly rows: ReadonlyArray<BankRow>;
    /** What the first line turned out to be. */
    readonly answer?: {
      readonly action: "payment" | "expense_linked";
      readonly category: string;
      readonly entry: string;
      readonly payment?: string;
    };
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const records = yield* AvalonRecords.AvalonRecords;
  const writer = { actor: person(ownerId), via: "owner" } as const;
  const kind = account.startsWith("Card") ? ("card" as const) : ("account" as const);
  let left = opening;
  const read = rows.map(([date, description, direction, amountMinor, dollars], index) => {
    left += (direction === "credit") === (kind === "account") ? amountMinor : -amountMinor;
    return {
      index,
      date,
      description,
      reference: `${account}-${first + index}`,
      amountMinor,
      direction,
      balanceMinor: left,
      foreign: dollars === undefined ? null : { currency: "USD", amountMinor: dollars },
    };
  });
  const statement: Statement = {
    kind,
    bank: "HDFC Bank",
    account: account.slice(-4),
    accountId: account,
    currency: "INR",
    from,
    to,
    openingMinor: opening,
    closingMinor: left,
    balanceStep: 1,
    rows: read,
    check: { status: "adds_up", line: "Adds up" },
  };
  const list = yield* ensureBankList(orgId, NOW);
  const statementId = `st_${name}`;
  const known: Array<readonly [number, unknown]> = [];
  const lines: Array<{ readonly recordId: string; readonly key: string }> = [];
  for (const [index, print] of rowFingerprints(statement, statementId).entries()) {
    const line = read[index]!;
    const { created, row } = yield* records.create(orgId, writer, {
      list: list.id,
      title: rowTitle(line),
      owner: person(ownerId),
      originKey: originKeyOf(print),
      amount: { minor: line.amountMinor, currency: "INR" },
      dateAt: Date.parse(`${line.date}T18:29:59.999Z`),
      dateAllDay: true,
      fields: rowFields(list, statement, line),
    });
    if (!created) known.push([index, { recordId: row.recordId, key: row.key, state: row.state }]);
    lines.push(row);
  }
  yield* sql`INSERT INTO avalon_bank_statements ${sql.insert({
    org_id: orgId,
    statement_id: statementId,
    attachment_id: `att_${name}`,
    file_name: name,
    chat_id: "lead-chat",
    agent_id: "lead",
    wakeup_id: "wake-bank",
    status: "read",
    source: "file",
    account: statement.account,
    review_json: JSON.stringify({ statement, format: "csv", source: "file", known, matches: [] }),
    created_at: NOW - DAY,
    read_at: NOW,
    applied_at: NOW,
    applied_by: ownerId,
  })}`;
  if (answer === undefined) return;
  const line = lines[0]!;
  const [entry] = yield* sql<{ id: string; key: string }>`SELECT record_id AS id, key
    FROM avalon_records WHERE org_id = ${orgId} AND title = ${answer.entry}`;
  yield* records.update(orgId, writer, line.key, { state: "done", category: answer.category });
  yield* records.link(orgId, writer, line.recordId, {
    kind: "record",
    target: entry!.id,
    relation: "relates",
    label: entry!.key,
  });
  yield* records.link(orgId, writer, entry!.id, {
    kind: "record",
    target: line.recordId,
    relation: "evidence",
    label: `HDFC Bank ••${statement.account} · ${read[0]!.date} · ${line.key}`,
  });
  yield* sql`INSERT INTO avalon_bank_statement_entries ${sql.insert({
    org_id: orgId,
    statement_id: statementId,
    seq: 1,
    row_index: 0,
    bank_record_id: line.recordId,
    action: answer.action,
    target_record_id: entry!.id,
    prior_json: JSON.stringify({
      bank: { state: "open", category: null },
      ...(answer.payment === undefined ? {} : { matched: answer.payment }),
    }),
    after_json: "{}",
  })}`;
});

/** What a company does with the app in a year, each by the path people really take. */
const seedEveryday = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const records = yield* AvalonRecords.AvalonRecords;
  const writer = { actor: person(ownerId), via: "owner" } as const;
  // The hand-made rows above took their numbers without asking the list.
  yield* sql`UPDATE avalon_registers SET next_number = next_number + 100 WHERE org_id = ${orgId}`;
  yield* sql`INSERT OR IGNORE INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES ('lead', ${orgId}, 'Chief of staff', 'lead', ${ownerId}, ${at})`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
    VALUES ('lead-chat', ${orgId}, 'direct', 'owner:lead', 0, ${at})`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
    VALUES ('lead-chat-owner', ${orgId}, 'lead-chat', 'person', ${ownerId}, NULL, 'owner', ${at}),
      ('lead-chat-lead', ${orgId}, 'lead-chat', 'agent', NULL, 'lead', 'member', ${at})`;
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, thread_id, models_json,
      worker_projects_json, owner_chat_id)
    VALUES ('lead', ${orgId}, 'Chief of staff', 0, 'lead-thread', '{}', '[]', 'lead-chat')`;
  yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at, status,
      event_ids, audience)
    VALUES ('wake-bank', ${orgId}, 'lead', 'lead-thread', 'test', ${NOW}, 'completed', '[]', 'owner_only')`;
  const [site] = yield* sql<{ id: string }>`SELECT record_id AS id FROM avalon_records
    WHERE org_id = ${orgId} AND title = 'Kaveri website'`;
  const make = (title: string, more: Partial<AvalonRecords.CreateInput>) =>
    records
      .create(orgId, writer, {
        title,
        owner: person(ownerId),
        originKey: `everyday:${title}`,
        ...more,
      })
      .pipe(Effect.map(({ row }) => row));
  const day = (iso: string) => ({
    dateAt: Date.parse(`${iso}T18:29:59.999Z`),
    dateAllDay: true,
  });
  // A task in a milestone, which its teammates open.
  const beta = yield* make("Beta live", {
    list: "milestones",
    projectId: AvalonRecordId.make(site!.id),
  });
  const [menu] = yield* sql<{ key: string }>`SELECT key FROM avalon_records
    WHERE org_id = ${orgId} AND title = 'Design the menu page'`;
  yield* records.update(orgId, writer, menu!.key, { fields: { milestone: beta.key } });
  // The old log says a contact's main number and the list of several apart, and only what changed.
  const [kaveri] = yield* sql<{ id: string }>`SELECT record_id AS id FROM avalon_records
    WHERE org_id = ${orgId} AND title = 'Kaveri Foods'`;
  const ravi = yield* make("Ravi Nair", {
    list: "contacts",
    partyId: AvalonRecordId.make(kaveri!.id),
    fields: { phones: ["+91 90000 00001", "+91 90000 00002"], email: "ravi@kaveri.example" },
  });
  for (const fields of [
    { phones: ["+91 90000 00001"] },
    { phones: ["+91 90000 00001", "+91 90000 00003"] },
    { phone: "+91 90000 00004" },
    { emails: ["ravi@kaveri.example", "accounts@kaveri.example"] },
    { emails: ["accounts@kaveri.example"], phones: [] },
  ])
    yield* records.update(orgId, writer, ravi.key, { fields });
  // One whose log never named the number it had all along.
  const [asha] = yield* sql<{ id: string; key: string }>`SELECT record_id AS id, key
    FROM avalon_records WHERE org_id = ${orgId} AND title = 'Asha Rao'`;
  yield* sql`UPDATE avalon_records SET fields_json = json_set(fields_json, '$.phone', '+91 90000 00005')
    WHERE record_id = ${asha!.id}`;
  yield* records.update(orgId, writer, asha!.key, {
    fields: { phones: ["+91 90000 00005", "+91 90000 00006"] },
  });
  // A trip the owner paid for, owed back since.
  const trip = yield* make("Pune trip", {
    list: "expenses",
    state: "done",
    category: "travel",
    amount: { minor: 1_240_000, currency: "INR" },
    ...day("2026-11-25"),
    fields: { fundedBy: `person:${ownerId}` },
  });
  yield* records.update(orgId, writer, trip.key, { fields: { reimbursement: "owed" } });
  yield* make("Cloud bill", {
    list: "expenses",
    state: "done",
    category: "software",
    amount: { minor: 6_000, currency: "USD" },
    ...day("2026-11-07"),
    fields: { vendor: "Cloudmill", paidWith: "card" },
  });
  // A draft whoever leads the project works on.
  yield* make("Second batch", {
    list: "invoices",
    state: "open",
    projectId: AvalonRecordId.make(site!.id),
    amount: { minor: 250_000, currency: "INR" },
  });
  // Its day has passed and nobody has paid it yet.
  yield* make("Domain", {
    list: "subscriptions",
    amount: { minor: 150_000, currency: "INR" },
    dueAt: Date.parse("2026-12-10T18:29:59.999Z"),
    dueAllDay: true,
    fields: { billingCycle: "yearly", vendor: "Registrar" },
  });
  yield* make("Six new clients", {
    list: "goals",
    dueAt: Date.parse("2027-03-31T18:29:59.999Z"),
    dueAllDay: true,
    fields: { measure: "clients_won", target: "6", startsOn: "2026-04-01" },
  });
  // Whoever keeps the company's details sets its goals as well.
  yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
    VALUES (${orgId}, 'zoya', 'company', '', ${ownerId}, ${NOW})`;
  const [paid] = yield* sql<{ id: string }>`SELECT payment_id AS id FROM avalon_record_payments
    WHERE amount_minor = 4000000 AND withheld = 0`;
  // The later file first, as they are sent; one line of each is left for another day.
  yield* bankFile("hdfc-dec.csv", {
    account: "Current 4821",
    from: "2026-12-01",
    to: "2026-12-20",
    opening: 49_000_000,
    first: 1,
    rows: [
      ["2026-12-08", "NEFT KAVERI FOODS INV 007", "credit", 4_000_000],
      ["2026-12-19", "UPI UNKNOWN 9812", "debit", 45_000],
    ],
    answer: {
      action: "payment",
      category: "payment received",
      entry: "Packaging design",
      payment: paid!.id,
    },
  });
  yield* bankFile("hdfc-nov.csv", {
    account: "Current 4821",
    from: "2026-11-01",
    to: "2026-11-30",
    opening: 40_000_000,
    rows: [["2026-11-20", "CASH COUNTER 12", "credit", 9_000_000]],
  });
  // Two files that share a day, and so a line.
  const shared: BankRow = ["2026-12-10", "CHQ 000123", "debit", 700_000];
  yield* bankFile("save-1.csv", {
    account: "Savings 5521",
    from: "2026-12-01",
    to: "2026-12-10",
    opening: 5_000_000,
    rows: [shared],
  });
  yield* bankFile("save-2.csv", {
    account: "Savings 5521",
    from: "2026-12-10",
    to: "2026-12-20",
    opening: 5_000_000,
    rows: [shared, ["2026-12-18", "INTEREST Q3", "credit", 12_300]],
  });
  yield* bankFile("card-nov.csv", {
    account: "Card 9090",
    from: "2026-11-01",
    to: "2026-11-30",
    opening: 0,
    rows: [
      ["2026-11-07", "CLOUDMILL USD 60.00", "debit", 512_345, 6_000],
      ["2026-11-21", "INDIGO AIR", "debit", 880_000],
    ],
    answer: { action: "expense_linked", category: "expense", entry: "Cloud bill" },
  });
  // A company's bank list in its own words.
  yield* sql`UPDATE avalon_records SET fields_json = json_set(fields_json, '$.direction', 'Deposit')
    WHERE org_id = ${orgId} AND title LIKE '%CASH COUNTER%'`;
  yield* oldScopesNamed(orgId);
});

/** More of what a company holds, so that every mistake below has something to damage. */
const seedForMistakes = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const ids = new Map(
    (yield* sql<{ id: string; title: string }>`SELECT record_id AS id, title FROM avalon_records
      WHERE org_id = ${orgId}`).map((one) => [one.title, one.id]),
  );
  const [kaveri, quiet, site] = ["Kaveri Foods", "Quiet Harbour", "Kaveri website"].map((title) =>
    ids.get(title)!,
  );
  const idOf = (key: string) => `rec_${key.replace("-", "").padEnd(22, "0")}`;
  const add = (key: string, list: string, title: string, more: Readonly<Record<string, unknown>>) =>
    sql`INSERT INTO avalon_records ${sql.insert({
      org_id: orgId,
      record_id: idOf(key),
      register_id: list,
      key,
      title,
      state: "open",
      owner_kind: "person",
      owner_id: ownerId,
      created_by_kind: "person",
      created_by_id: ownerId,
      origin_key: `hand:${key}`,
      created_at: NOW - 30 * DAY,
      updated_at: NOW - 10 * DAY,
      ...more,
    })}`;
  const json = (value: unknown) => JSON.stringify(value);
  yield* add("INV-70", "invoices", "Dollar work", {
    state: "waiting",
    party_id: kaveri,
    amount_minor: 100_000,
    currency: "USD",
    date_at: NOW - 40 * DAY,
    due_at: NOW - 20 * DAY,
    due_all_day: 1,
    fields_json: json({ number: "INV/26-27/070", tax: { minor: 15_254, currency: "USD" } }),
  });
  yield* sql`INSERT INTO avalon_record_payments (org_id, payment_id, record_id, amount_minor, currency,
      received_minor, received_currency, rate, paid_on, note, origin_key, created_at,
      created_by_kind, created_by_id)
    VALUES (${orgId}, 'pay_usd', ${idOf("INV-70")}, 40000, 'USD', 3350000, 'INR', '83.75',
      '2026-12-01', 'wire', 'hand:usd', ${NOW - DAY}, 'person', 'dev')`;
  yield* add("INV-73", "invoices", "Lowered after it was paid", {
    state: "waiting",
    party_id: kaveri,
    amount_minor: 3000,
    currency: "INR",
    date_at: NOW - 9 * DAY,
    fields_json: json({ number: "INV/26-27/073" }),
  });
  yield* sql`INSERT INTO avalon_record_payments (org_id, payment_id, record_id, amount_minor, currency,
      paid_on, note, origin_key, created_at, created_by_kind, created_by_id)
    VALUES (${orgId}, 'pay_over', ${idOf("INV-73")}, 3500, 'INR', '2026-12-14', '', 'hand:over',
      ${NOW - DAY}, 'person', 'dev')`;
  yield* add("INV-71", "invoices", "Sent and taken back", {
    state: "dropped",
    party_id: kaveri,
    amount_minor: 5000,
    currency: "INR",
    fields_json: json({ number: "INV/26-27/071" }),
  });
  yield* add("INV-72", "invoices", "Sent with no day", {
    state: "waiting",
    party_id: kaveri,
    amount_minor: 7000,
    currency: "INR",
    fields_json: json({ number: "INV/26-27/072" }),
  });
  yield* add("W-70", "work", "Kick-off", {
    category: "meeting",
    owner_id: "zoya",
    assigned_by_person_id: ownerId,
    due_at: NOW + 5 * DAY,
    project_id: site,
    party_id: kaveri,
    fields_json: json({ attendees: ["person:dev"], alsoOn: ["person:arjun"] }),
  });
  yield* add("W-71", "work", "For everyone", { owner_id: "zoya", team_shared: 1 });
  yield* sql`INSERT INTO avalon_record_links (org_id, record_id, kind, target, relation, label, created_at)
    VALUES (${orgId}, ${idOf("W-71")}, 'record', ${quiet}, 'blocks', '', ${NOW})`;
  yield* add("VEH-70", "vehicles", "Second van", {
    owner_id: "dev",
    notes: "blue",
    steps_json: json([{ title: "Insure it", done: true }]),
  });
  yield* sql`INSERT INTO avalon_number_values (org_id, record_id, as_of, seq, value, person_id, agent_id,
      recorder_name, source, created_at)
    VALUES (${orgId}, ${idOf("VEH-70")}, '2026-12-01', 1, '41200', 'zoya', NULL, 'Zoya', 'Dial',
      ${NOW - 20 * DAY})`;
  yield* sql`UPDATE avalon_registers SET definition_json = json_set(definition_json,
      '$.fields', json(${json([{ key: "colour", label: "Colour", type: "choice", choices: ["Red", "Blue"], sensitive: false }])}))
    WHERE org_id = ${orgId} AND register_id = 'vehicles'`;
  yield* sql`UPDATE avalon_records SET fields_json = json_set(fields_json, '$.paidBy', 'person:dev',
      '$.tax', json('{"minor":500,"currency":"INR"}'))
    WHERE org_id = ${orgId} AND register_id = 'expenses'`;
  yield* sql`UPDATE avalon_records SET notes = 'Fixed at 4,50,000. Do not go under 4 lakh.'
    WHERE org_id = ${orgId} AND record_id = ${site}`;
  // A credit note for one invoice that is linked to another as well.
  yield* add("CRE-70", "credit_notes", "Two boxes short", {
    state: "waiting",
    party_id: kaveri,
    amount_minor: 2000,
    currency: "USD",
    date_at: NOW - 12 * DAY,
    fields_json: json({ number: "CN/26-27/070", invoice: "INV-70" }),
  });
  yield* sql`INSERT INTO avalon_record_links (org_id, record_id, kind, target, relation, label, created_at)
    VALUES (${orgId}, ${idOf("CRE-70")}, 'record', ${idOf("INV-71")}, 'relates', '', ${NOW})`;
  yield* add("CRE-71", "credit_notes", "Never taken off", {
    state: "waiting",
    party_id: kaveri,
    amount_minor: 100,
    currency: "INR",
    fields_json: json({ number: "CN/26-27/071", invoice: "INV-72" }),
  });
  yield* sql`INSERT INTO avalon_record_payments (org_id, payment_id, record_id, amount_minor, currency,
      paid_on, note, origin_key, created_at, created_by_kind, created_by_id, withheld)
    VALUES (${orgId}, 'pay_credit', ${idOf("INV-70")}, 2000, 'USD', '2026-12-10', '',
      ${`credit_note:${idOf("CRE-70")}`}, ${NOW - DAY}, 'person', 'dev', 1)`;
  yield* add("G-70", "goals", "More walk-ins", {
    due_at: NOW + 30 * DAY,
    due_all_day: 1,
    fields_json: json({ measure: "manual", target: "about ten", current: "3" }),
  });
  // A field no Space has, then a link: the first closes what the second is then added to.
  yield* sql`UPDATE avalon_records SET fields_json = ${json({ codeword: "Blue door" })}
    WHERE org_id = ${orgId} AND key = 'M-1'`;
  yield* sql`INSERT INTO avalon_record_links (org_id, record_id, kind, target, relation, label, created_at)
    SELECT org_id, record_id, 'url', 'https://ambermill.example/launch', 'relates', 'Launch page', ${NOW}
    FROM avalon_records WHERE org_id = ${orgId} AND key = 'M-1'`;
  yield* sql`INSERT INTO avalon_number_series (org_id, register_id, series, last_seq)
    VALUES (${orgId}, 'invoices', '26-27', 72)`;
  yield* add("INV-90", "invoices", "Menus and signs", {
    state: "waiting",
    party_id: kaveri,
    amount_minor: 7_155_500,
    currency: "INR",
    date_at: NOW - 12 * DAY,
    due_at: NOW + 9 * DAY,
    due_all_day: 1,
    fields_json: json({ number: "INV/26-27/071", tax: { minor: 945_500, currency: "INR" } }),
  });
  yield* add("INV-91", "invoices", "Site, tax paid", {
    state: "waiting",
    amount_minor: 118_000,
    currency: "USD",
    date_at: NOW - 5 * DAY,
    fields_json: json({
      number: "INV/26-27/072",
      billToName: "Brightwater LLC",
      billToPlace: "United States",
    }),
  });
  yield* add("INV-92", "invoices", "Priced later", { party_id: kaveri });
  // As the app files them: a job for each page, which names the version of the doc it made.
  const page = Effect.fnUntraced(function* (
    key: string,
    given: object,
    pages: ReadonlyArray<string | null>,
    figures?: readonly [total: number, tax: number, currency: string, taxes: object],
  ) {
    const doc = `rec_doc${key.replace("-", "")}`;
    const [entryId, files] = [idOf(key), `recipe:invoice:${idOf(key)}`];
    const job = (worker: string, more: Readonly<Record<string, unknown>>) =>
      sql`INSERT INTO avalon_doc_jobs ${sql.insert({
        org_id: orgId,
        worker_id: worker,
        agent_id: "finance",
        wakeup_id: "wake",
        mode: "recipe",
        recipe_commit: "x",
        entry_record_id: entryId,
        inputs_sha256: "x",
        sensitive: 1,
        doc_origin: files,
        worktree_path: "",
        branch: "",
        audience: "owner_only",
        created_at: NOW - 40 * DAY,
        given_json: json(given),
        ...more,
      })}`;
    yield* job(`typed-invoice:${entryId}`, { doc_origin: `typed-invoice:${entryId}` });
    if (pages.length === 0) return;
    yield* sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind, owner_id,
        created_by_kind, origin_key, created_at, updated_at)
      VALUES (${orgId}, ${doc}, ${`D-${key}`}, 'Invoice', 'person', ${ownerId}, 'person',
        ${`${files}:invoice.pdf`}, ${NOW}, ${NOW})`;
    yield* sql`INSERT INTO avalon_record_links (org_id, record_id, kind, target, relation, label, created_at)
      VALUES (${orgId}, ${entryId}, 'record', ${doc}, 'relates', '', ${NOW})`;
    for (const [n, number] of pages.entries()) {
      const worker = `rd-${key}-${n + 1}`;
      yield* job(worker, {
        recipe: "invoice",
        number,
        created_at: NOW - (30 - n) * DAY,
        outcome_json: json({
          draft: number === null,
          documents: [{ recordId: doc, key: `D-${key}`, title: "Invoice", version: n + 1 }],
        }),
      });
      yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body_kind, title, kind,
          summary, operations_json, actor_kind, via, origin_key, created_at, file_attachment_id,
          file_json)
        VALUES (${orgId}, ${doc}, ${n + 1}, 'file', 'Invoice', ${n === 0 ? "created" : "rewritten"},
          'Made', '[]', 'person', 'owner', ${worker}, ${NOW - (30 - n) * DAY},
          ${`${STORED_ID.attachmentDash}${key}-${n + 1}`}, ${json({ workerId: worker, number, draft: number === null })})`;
      if (number !== null && figures !== undefined)
        yield* sql`INSERT INTO avalon_doc_job_figures (org_id, worker_id, entry_record_id, number,
            total_minor, tax_minor, currency, taxes_json, rendered_at)
          VALUES (${orgId}, ${worker}, ${entryId}, ${number}, ${figures[0]}, ${figures[1]},
            ${figures[2]}, ${json(figures[3])}, ${NOW})`;
    }
  });
  const halved = (rate: string, minor: number, currency = "INR") =>
    ["CGST", "SGST"].map((name) => ({ name, rate, amount: { minor, currency } }));
  yield* page("INV-70", {}, ["INV/26-27/070"], [100_000, 15_254, "USD", halved("9", 7_627, "USD")]);
  yield* page(
    "INV-90",
    {
      gstRate: "18",
      notes: "Thank you",
      lines: [
        { description: "Menus", quantity: "1", rate: "₹50,000", sac: "998391" },
        {
          description: "Signs",
          quantity: "200",
          rate: "₹45.50",
          sac: "4911",
          unit: "pcs",
          taxRate: "5",
        },
        { description: "Books", quantity: "10", rate: "₹300", sac: "4901", taxRate: "0" },
      ],
    },
    [null, "INV/26-27/071", "INV/26-27/071"],
    [7_155_500, 945_500, "INR", [...halved("9", 450_000), ...halved("2.5", 22_750)]],
  );
  yield* page(
    "INV-91",
    {
      exportUnderLut: false,
      lines: [{ description: "Build", quantity: "1", rate: "$1,000", sac: null }],
    },
    ["INV/26-27/072"],
    [
      118_000,
      18_000,
      "USD",
      [{ name: "IGST", rate: "18", amount: { minor: 18_000, currency: "USD" } }],
    ],
  );
  yield* page(
    "INV-92",
    { gstRate: "12", lines: [{ description: "Sign", quantity: "1", rate: "₹8,000", sac: "4911" }] },
    [],
  );
  // The task's brief is a doc linked to it one way only.
  yield* sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind, owner_id,
      created_by_kind, origin_key, created_at, updated_at)
    VALUES (${orgId}, 'rec_docbrief', 'D-71', 'Kick-off brief', 'person', ${ownerId}, 'person',
      'hand:brief', ${NOW}, ${NOW})`;
  yield* sql`INSERT INTO avalon_record_links (org_id, record_id, kind, target, relation, label, created_at)
    VALUES (${orgId}, ${idOf("W-70")}, 'record', 'rec_docbrief', 'source', '', ${NOW})`;
  yield* oldScopesNamed(orgId);
});

type Loose<T> = { -readonly [K in keyof T]: T[K] };
type LooseRecord = Omit<Loose<Brought>, "cells" | "from"> & {
  cells: Record<string, Raw>;
  from: Loose<Brought["from"]>;
};
type LooseEntry = Omit<Loose<OldHistory["entries"][number]>, "became"> & {
  became: Record<string, Raw>;
};
const listOf = <A>(all: ReadonlyArray<A>) => all as Array<A>;
const found = <A>(one: A | undefined): A => {
  if (one === undefined) throw new Error("There is nothing here to damage.");
  return one;
};
const damage = (
  kind: string,
  how: (rec: LooseRecord, all: ReadonlyArray<LooseRecord>) => void,
  which: (rec: LooseRecord) => boolean = () => true,
): Mistake => ({
  brought: ({ records }) => {
    const all = records as unknown as ReadonlyArray<LooseRecord>;
    how(found(all.find((rec) => rec.kind === kind && which(rec))), all);
  },
});
const cell = (kind: string, name: string, value: Raw, which?: (rec: LooseRecord) => boolean) =>
  damage(kind, (rec) => void (rec.cells[name] = value), which);
const oneMore = (kind: string, name: string, which?: (rec: LooseRecord) => boolean) =>
  damage(kind, (rec) => void (rec.cells[name] = Number(rec.cells[name]) + 1), which);
/** Forgotten whole: the record, its parts and its history. */
const gone = (kind: string): Mistake => {
  let lost: ReadonlyArray<string> = [];
  return {
    brought: ({ records, idOf }) => {
      const first = found(records.find((rec) => rec.kind === kind)).id;
      const parts = records.filter((rec) => Object.values(rec.cells).includes(first));
      lost = [first, ...parts.map((rec) => rec.id)];
      const left = records.filter((rec) => !lost.includes(rec.id));
      listOf(records).splice(0, records.length, ...left);
      for (const [old, id] of idOf)
        if (lost.includes(id)) (idOf as Map<string, string>).delete(old);
    },
    history: ({ entries }) => {
      const left = entries.filter((one) => !lost.includes(one.id));
      listOf(entries).splice(0, entries.length, ...left);
    },
  };
};
const past = (how: (entry: LooseEntry) => void): Mistake => ({
  history: ({ entries }) =>
    how(
      found(
        (entries as unknown as ReadonlyArray<LooseEntry>).find(
          (one) => one.op === "edit" && Object.keys(one.became).length > 0,
        ),
      ),
    ),
});
const db = (...lines: ReadonlyArray<string>): Mistake => ({
  written: SqlClient.SqlClient.use((sql) =>
    Effect.forEach(lines, (line) => sql.unsafe(line), { discard: true }),
  ),
});
/** One stored value changed in the table itself, past everything that wrote it. */
const stored = (kind: string, field: string, value: string, was = "$"): Mistake => ({
  written: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const table = (yield* readCatalog(orgId)).get(kind)!;
    const [name, column] = [tableOf(table.kind), columnOf(table.live.get(field)!.field)];
    yield* sql.unsafe(`UPDATE ${name} SET ${column} = ${value.replaceAll("$", column)}
      WHERE rid = (SELECT MIN(rid) FROM ${name} WHERE ${column} IS ${was.replaceAll("$", column)}
        AND ${column} IS NOT NULL)`);
  }),
});
const dollars = (rec: LooseRecord) => rec.currency === "USD";
const has = (name: string) => (rec: LooseRecord) => {
  const value = rec.cells[name];
  return Array.isArray(value) ? value.length > 0 : value != null;
};
const named = (name: string) => (rec: LooseRecord) =>
  rec.cells.what === name || rec.cells.name === name;
const swap = (kind: string, from: string, to: string): Mistake => ({
  brought: ({ sources }) => {
    const source = found(sources.find((one) => one.space === kind)) as Loose<Source>;
    assert.include(source.body, from);
    source.body = source.body.replace(from, to);
  },
});

/** One mistake each. The reviewer's own first, then the ones found since. All have to be noticed. */
const MISTAKES: Readonly<Record<string, Mistake>> = {
  "task: another owner": cell("tasks", "owner", "dev", (rec) => rec.cells.owner === "zoya"),
  "task: another person with it": cell("tasks", "with", ["zoya"], has("with")),
  "task: who asked for it": cell("tasks", "asked_by", "dev"),
  "task: who gave it": cell("tasks", "given_by", "dev", has("given_by")),
  "expense: who paid": cell("expenses", "paid_by", "arjun"),
  "invoice: one paisa": oneMore("invoices", "typed_total"),
  "payment: one paisa": oneMore("payments", "amount"),
  "payment: one paisa of what arrived": oneMore("payments", "arrived", dollars),
  "payment: rate": cell("payments", "rate_used", "84.75", dollars),
  "payment: note lost": cell("payments", "note", null, dollars),
  "payment: cash called tax withheld": damage(
    "payments",
    ({ cells }) => {
      cells.how = "tax withheld";
      cells.arrived = null;
    },
    (rec) => rec.cells.how === "money received",
  ),
  "payment: on another invoice": damage(
    "payments",
    (rec, all) => {
      rec.cells.invoice = found(
        all.find((one) => one.kind === "invoices" && one.id !== rec.cells.invoice),
      ).id;
    },
    (rec) => rec.cells.how === "money received",
  ),
  "payment: who added it": damage("payments", ({ from }) => void (from.addedBy = "zoya"), dollars),
  "payment: when it was added": damage(
    "payments",
    ({ from }) => void (from.addedAt -= DAY),
    dollars,
  ),
  "payment: who took it back": damage(
    "money_out",
    ({ from }) => void (from.takenBackBy = "zoya"),
    (rec) => rec.reversed,
  ),
  "advance: one paisa": oneMore("advances", "amount"),
  "advance: another client": cell("advances", "client", "clients:2"),
  "advance: another day": cell("advances", "paid_on", "2026-11-02"),
  "advance: what it was towards": cell("advances", "towards", "x"),
  "invoice: due day": cell("invoices", "due", "2026-12-17"),
  "invoice: issued day": cell("invoices", "issued", "2026-12-02"),
  "invoice: file lost": cell("invoices", "file", null, has("file")),
  "expense: receipt lost": cell("expenses", "receipt", null, has("receipt")),
  "invoice: project lost": cell("invoices", "project", null, has("project")),
  "invoice: a quote it isn't from": cell("invoices", "quote", "quotes:1"),
  "task: web link lost": cell("tasks", "web_links", [], has("web_links")),
  "task: related task lost": cell("tasks", "related", [], has("related")),
  "task: due hour": cell("tasks", "due", "2026-12-21"),
  "task: it repeats": cell("tasks", "repeat_every", "week"),
  "milestone: due day": cell("milestones", "due", "2027-01-06"),
  "subscription: how it is billed": cell("subscriptions", "cycle", "yearly"),
  "contact made: when and by whom": damage("touches", ({ cells }) => {
    cells.at = "2026-12-19T11:30";
    cells.by = "dev";
  }),
  "contact made: who of us spoke": cell("touches", "spoke", "zoya"),
  "invoice: the PDF the app made": cell("invoices", "file", null, dollars),
  "invoice: the page it was sent as, for an older one": cell(
    "invoices",
    "file",
    `${STORED_ID.attachmentDash}INV-90-2`,
    named("Menus and signs"),
  ),
  "invoice: its earlier pages": cell("invoices", "earlier_pages", null, named("Menus and signs")),
  "invoice: an answer its Space asks for": cell(
    "invoices",
    "export_taxed",
    null,
    named("Packaging design"),
  ),
  "quote: an answer its Space asks for": cell("quotes", "prices_include_tax", null),
  "invoice: that tax was paid on an export": cell(
    "invoices",
    "export_taxed",
    "no",
    named("Site, tax paid"),
  ),
  "invoice: its note to the client": cell("invoices", "message", null, named("Menus and signs")),
  "line: lost": gone("lines"),
  "line: its code": cell("lines", "code", null, named("Signs")),
  "line: its own rate": cell("lines", "tax_percent", null, named("Signs")),
  "line: one paisa": oneMore("lines", "rate", named("Signs")),
  "table: a record's link to a doc": db(
    "DELETE FROM avalon_doc_links WHERE record_id = 'rec_docbrief'",
  ),
  "step: ticked the wrong way": cell("steps", "ticked", "no", (rec) => rec.cells.ticked === "yes"),
  "step: on another task": cell("steps", "task", "tasks:2"),
  "step: its words": cell("steps", "what", "zzz"),
  "goal: how far": cell("goals", "so_far", 9),
  "goal: a target in words": damage(
    "goals",
    ({ cells }) => {
      for (const [name, value] of Object.entries(cells))
        if (value === "about ten") cells[name] = null;
    },
    named("More walk-ins"),
  ),
  "goal: due day": cell("goals", "due", "2027-02-02"),
  "number: a reading one off": cell("readings", "value", 2.126),
  "number: a reading lost": gone("readings"),
  "own list: an entry's name": cell("vehicles", "name", "zzz"),
  "own list: an entry's owner": cell("vehicles", "looks_after", "zoya"),
  "own list: an entry lost": gone("vehicles"),
  "own list: a step ticked the wrong way": cell("vehicles_steps", "ticked", "no"),
  "own list: a reading one off": cell("vehicles_readings", "value", "41201"),
  "own list: a reading lost": gone("vehicles_readings"),
  "receipt: another advance's": cell("receipts", "advance", null, has("advance")),
  "receipt: what paid it": cell("receipts", "mode", "card"),
  "budget: one paisa": oneMore("budgets", "limit"),
  "budget: lost": gone("budgets"),
  "bank line: one paisa": oneMore("bank_lines", "amount"),
  "bank line: in called out": cell(
    "bank_lines",
    "direction",
    "out",
    (rec) => rec.cells.direction === "in",
  ),
  "bank line: lost": gone("bank_lines"),
  "statement: closing balance": oneMore("statements", "closing"),
  "account: its name": cell("accounts", "name", "x"),
  "task: since when, a year off": damage("tasks", (rec) => void (rec.since = NOW - 365 * DAY)),
  "task: when it changed": damage("tasks", ({ from }) => void (from.changedAt -= 40 * DAY)),
  "receipt: its day": cell("receipts", "dated", "2026-01-01"),
  "nothing said of what stays": { leftOut: (left) => void left.splice(0, left.length) },
  "one name of what stays isn't said": {
    leftOut: (left) => {
      const at = left.findIndex((one) => one.ids.length > 1);
      left[at] = { ...left[at]!, ids: left[at]!.ids.slice(1) };
    },
  },
  "history: a line lost": {
    history: ({ entries }) =>
      void listOf(entries).splice(
        entries.findIndex((one) => one.rev > 1),
        1,
      ),
  },
  "history: who": past((one) => void (one.by = "dev-x")),
  "history: when": past((one) => void (one.at -= DAY)),
  "history: a value": past((one) => void (one.became[Object.keys(one.became)[0]!] = "zzz")),
  "history: a value lost": past((one) => void delete one.became[Object.keys(one.became)[0]!]),
  "role: one reader too many": {
    roles: [{ person: "zoya", space: "invoices", role: "project_lead" }],
  },
  "role: one reader too many, in the table": db(`INSERT INTO avalon_engine_roles
    (org_id, space, person, role, by_id, at)
    VALUES ('${orgId}', 'invoices', 'zoya', 'project_lead', 'x', 1)`),
  "table: a task's owner": stored("tasks", "owner", "'dev'"),
  "table: an invoice's paisa": stored("invoices", "typed_total", "$ + 1"),
  "table: a link": db(
    "DELETE FROM avalon_engine_links WHERE (from_rid, field, to_rid) = (SELECT from_rid, field, to_rid FROM avalon_engine_links LIMIT 1)",
  ),
  "table: a line of history": db(
    "DROP TRIGGER avalon_engine_changes_kept",
    "DELETE FROM avalon_engine_changes WHERE seq = (SELECT MIN(seq) + 3 FROM avalon_engine_changes)",
  ),
  "table: a comment's words": db(
    "UPDATE avalon_engine_record_notes SET body = 'zz' WHERE author_id = 'zoya'",
  ),
  "table: a coding agent's comment as the person's own": db(
    "UPDATE avalon_engine_record_notes SET coding_agent_key = NULL",
  ),
  "table: a word to search by": db(
    "DELETE FROM avalon_engine_words_of WHERE word_id = (SELECT MIN(word_id) FROM avalon_engine_words_of)",
  ),
  "table: an old row": db(
    "UPDATE avalon_records SET amount_minor = amount_minor + 1 WHERE key = 'INV-1'",
  ),
  "table: a chat of another task": db(
    "UPDATE avalon_chats SET task_record_id = 'tasks:2' WHERE chat_id = 'chat-task-1'",
  ),
  "table: an old id that opens another": db(
    "DROP TRIGGER avalon_engine_moved_no_update",
    "UPDATE avalon_engine_moved SET rid = (SELECT MAX(rid) FROM avalon_engine_moved) WHERE old_id = 'pay_usd'",
  ),

  "invoice: the step before it was voided": damage(
    "invoices",
    (rec) => void (rec.before = "draft"),
    named("Sent and taken back"),
  ),
  "invoice: the step before it was voided, lost": damage(
    "invoices",
    (rec) => void (rec.before = null),
    named("Sent and taken back"),
  ),
  "invoice: issued with no day": cell("invoices", "issued", null, named("Sent with no day")),
  "invoice: the day it got isn't said": {
    leftOut: (left) =>
      void left.splice(
        left.findIndex((one) => one.topic === "no_issued_day"),
        1,
      ),
  },
  "invoice: its number": cell("invoices", "number", "INV/26-27/099", has("number")),
  "invoice: its currency": damage("invoices", (rec) => void (rec.currency = "INR"), dollars),
  "invoice: its key": damage("invoices", ({ from }) => void (from.key = "INV-999")),
  "counts: the next number was used": {
    brought: ({ serialCounters }) =>
      void ((serialCounters as Record<string, number>)["invoices.number.26-27"] = 7),
  },
  "task: what it blocks called related": cell("task_links", "how", "about"),
  "task: who attends": cell("tasks", "attending", [], has("attending")),
  "leak: the project's terms where everyone on it reads": damage(
    "projects",
    ({ cells }) => {
      cells.note_for_tasks = cells.notes!;
      cells.notes = null;
    },
    named("Kaveri website"),
  ),
  "leak: a hidden client's name in a shared task": cell(
    "tasks",
    "notes",
    "Link: Quiet Harbour",
    named("For everyone"),
  ),
  "leak: a private client no longer private": cell(
    "clients",
    "private",
    "no",
    named("Quiet Harbour"),
  ),
  "leak: a Space that shows more": swap("projects", "repos, private,", "repos, notes, private,"),
  "leak: a table that shows more": stored("clients", "private", "'no'", "'yes'"),
  "own list: a choice lost": swap("vehicles", "- Blue", "- Green"),
  "Space: another definition live": db(
    "DROP TRIGGER avalon_engine_versions_fixed",
    "UPDATE avalon_engine_versions SET body = body || ' ' WHERE space = 'invoices'",
  ),
  "Space: paused": db("UPDATE avalon_engine_spaces SET paused = 1 WHERE space = 'invoices'"),
  "table: a file of another record": db(
    "UPDATE avalon_widgets SET state_json = json_set(state_json, '$.x', 1)",
    "UPDATE avalon_chats SET team_id = 'record:invoices:2' WHERE chat_id = 'chat-inv'",
  ),
  "table: a comment on another task": db(
    "UPDATE avalon_engine_record_notes SET record_id = 'tasks:2'",
  ),
  "table: the order of links": db(
    "UPDATE avalon_engine_links SET place = place + 1 WHERE (from_rid, field, to_rid) = (SELECT from_rid, field, to_rid FROM avalon_engine_links LIMIT 1)",
  ),
};

/** The table runs in parts, so that each stays well inside the time one test has. */
/** What to change in a Space so that somebody reads or does something else, by what has to be said. */
const WRONG_AFTER: Readonly<Record<string, Mistake>> = {
  "HDFC Bank 4821: its last statement closed at": swap(
    "bank",
    "last(statements.closing",
    "first(statements.closing",
  ),
  "The goal Six new clients": swap("plans", "standing = 'client'", "standing = 'vendor'"),
  "Kaveri website (P-1) (Lead)": swap(
    "projects",
    "show: [ name, client, target, starts,",
    "show: [ name, client, lead, target, starts,",
  ),
};
const PARTS = 10;
/** What nobody but one check sees, as both readings of the old rows agree on it. */
const ONLY_SEEN_IN_USE: Readonly<Record<string, Mistake>> = {
  // A Space that gains an answer the move doesn't give: nothing else is wrong until somebody taps.
  'came over without "Code", and no step can be taken': swap(
    "invoices",
    'code: { words: company.item_code_name, type: text, start: "company.tax_code" }',
    'code: { words: company.item_code_name, type: text, need: true, start: "company.tax_code" }',
  ),
  "INV-90 would print a tax of": swap(
    "invoices",
    "tax_on_top + tax_inside",
    "tax_on_top + tax_on_top",
  ),
  "INV-90 would print tax rates of": swap(
    "invoices",
    "if(blank(tax_percent), invoice.tax_percent, tax_percent)",
    "invoice.tax_percent",
  ),
};

/**
 * After the move the old tables are frozen, so code that reads one shows stale facts. Who may still
 * name one, and which: take a line out when its code goes, never put one in.
 */
const STILL_NAMES_OLD_TABLES: Readonly<Record<string, ReadonlyArray<string>>> = {
  // Clearing a chat also clears what the old rows say of it.
  "avalon/chat/AvalonChatRepository.ts": [
    "avalon_amount_notices",
    "avalon_list_proposals",
    "avalon_receipt_proposals",
  ],
  "avalon/chat/clearAllChats.ts": [
    "avalon_amount_notices",
    "avalon_list_proposals",
    "avalon_receipt_proposals",
    "avalon_record_changes",
    "avalon_record_comment_files",
    "avalon_record_comments",
    "avalon_record_cursors",
    "avalon_record_links",
    "avalon_records",
  ],
  "avalon/chat/clearedRefs.ts": [
    "avalon_list_proposals",
    "avalon_receipt_proposals",
    "avalon_records",
    "avalon_social_posts",
  ],
  // A file an old row holds stays on disk.
  "avalon/chat/keptFiles.ts": ["avalon_record_comment_files", "avalon_social_posts"],
};

/** Shapes a company's old data really had. Each is seeded, moved with no difference, then read back. */
type Kept = {
  readonly seed: Effect.Effect<
    unknown,
    Effect.Error<typeof seedEveryday>,
    SqlClient.SqlClient | AvalonRecords.AvalonRecords
  >;
  readonly there: Effect.Effect<void, SqlError, SqlClient.SqlClient>;
  readonly says?: (moved: Transferred) => void;
};
const byOwner = { actor: person(ownerId), via: "owner" } as const;
const spent = (title: string, fields: Readonly<Record<string, unknown>>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { row } = yield* (yield* AvalonRecords.AvalonRecords).create(orgId, byOwner, {
      list: "expenses",
      title,
      owner: person(ownerId),
      originKey: `kept:${title}`,
      state: "done",
      amount: { minor: 387_600, currency: "INR" },
      dateAt: Date.parse("2026-11-12T18:29:59.999Z"),
      dateAllDay: true,
    });
    yield* sql`UPDATE avalon_records SET fields_json = json_patch(fields_json, ${JSON.stringify(fields)})
      WHERE record_id = ${row.recordId}`;
    return row;
  });
const REALLY_KEPT: Readonly<Record<string, Kept>> = {
  "an expense in rupees with what its bill said in dollars": {
    seed: Effect.gen(function* () {
      yield* SqlClient.SqlClient.use(
        (sql) => sql`UPDATE avalon_registers SET definition_json = json_insert(definition_json,
            '$.fields[#]', json('{"key":"originalAmount","label":"Original amount","type":"money","sensitive":true}'))
          WHERE register_id = 'expenses'`,
      );
      yield* spent("Cloud seats", { originalAmount: { minor: 4530, currency: "USD" } });
      yield* spent("Stand hire", { originalAmount: { minor: 31_500, currency: "AED" } });
    }),
    there: Effect.gen(function* () {
      const seats = yield* foundIn("expenses", "what", "Cloud seats");
      assert.include(seats?.cells, { amount: 387_600, original_amount: "USD $45.30" });
      const stand = yield* foundIn("expenses", "what", "Stand hire");
      assert.include(stand?.cells, { original_amount: "AED\u00a0315.00" });
    }),
  },
  "one refund a bank's file and the old list both hold, under other words": {
    // The bank printed noughts for its number, and the app gave the entry a title of its own.
    seed: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* bankFile("hdfc-aug.csv", {
        account: "Current 4821",
        from: "2026-08-01",
        to: "2026-08-31",
        opening: 500_000,
        rows: [
          ["2026-08-11", "POS 400000******0002 MAPLE ADS", "debit", 1_250],
          ["2026-08-14", "CRV POS 400000******0002 MAPLE ADS", "credit", 1_250],
        ],
      });
      yield* sql`UPDATE avalon_bank_statements SET review_json = json_set(review_json,
          '$.statement.rows[1].reference', '000000000000')
        WHERE file_name = 'hdfc-aug.csv'`;
      yield* sql`UPDATE avalon_records SET title = 'Money in on 2026-08-14',
          fields_json = json_set(fields_json, '$.reference', '000000000000')
        WHERE title LIKE 'CRV POS%'`;
      const { statement } = JSON.parse(
        (yield* sql<{ review: string }>`SELECT review_json AS review FROM avalon_bank_statements
          WHERE file_name = 'hdfc-aug.csv'`)[0]!.review,
      ) as { readonly statement: Statement };
      yield* sql`UPDATE avalon_records SET origin_key = ${originKeyOf(rowFingerprints(statement, "st_hdfc-aug.csv")[1]!)}
        WHERE title = 'Money in on 2026-08-14'`;
    }),
    says: ({ counts }) => assert.include(counts, { accounts: 2, statements: 2, bank_lines: 4 }),
    there: Effect.gen(function* () {
      const line = yield* foundIn("bank_lines", "what", "Money in on 2026-08-14");
      assert.include(line?.cells, { amount: 1_250, direction: "in", day: "2026-08-14" });
    }),
  },
  "a bank line that names whose money it was": {
    seed: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* bankFile("hdfc-oct.csv", {
        account: "Current 4821",
        from: "2026-10-01",
        to: "2026-10-31",
        opening: 500_000,
        rows: [["2026-10-07", "NEFT KAVERI FOODS", "credit", 4_217_500]],
      });
      yield* sql`UPDATE avalon_records SET (party_id, project_id) = (SELECT party_id, record_id
          FROM avalon_records WHERE title = 'Kaveri website')
        WHERE title = 'NEFT KAVERI FOODS' AND register_id = 'bank_transactions'`;
    }),
    there: Effect.gen(function* () {
      const client = yield* foundIn("clients", "name", "Kaveri Foods");
      const project = yield* foundIn("projects", "name", "Kaveri website");
      const line = yield* foundIn("bank_lines", "client", client!.id);
      assert.include(line?.cells, { amount: 4_217_500, project: project!.id });
    }),
  },
  "receipts kept as a list of files, as a bill that is read leaves them": {
    seed: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_registers SET definition_json = json_set(definition_json, '$.fields',
          json('[{"key":"papers","label":"Papers","type":"file","sensitive":false}]'))
        WHERE name = 'Vehicles'`;
      yield* spent("Team lunch", { receipt: ["avalon-chat-lunch"] });
      yield* spent("Two-page bill", { receipt: ["avalon-chat-front", "avalon-chat-back"] });
      yield* sql`UPDATE avalon_records SET fields_json = json_set(fields_json, '$.papers',
          json('["avalon-chat-lease"]')) WHERE title = 'Delivery van'`;
    }),
    there: Effect.gen(function* () {
      const lunch = yield* foundIn("expenses", "what", "Team lunch");
      assert.include(lunch?.cells, { receipt: "avalon-chat-lunch" });
      const bill = yield* foundIn("expenses", "what", "Two-page bill");
      assert.deepInclude(bill?.cells, {
        receipt_as_written: ["avalon-chat-front", "avalon-chat-back"],
      });
      const van = yield* foundIn("vehicles", "name", "Delivery van");
      assert.deepInclude(van?.cells, { papers: ["avalon-chat-lease"] });
    }),
  },
  "an expense an agent wrote from a mail, and its payment that says nothing": {
    seed: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const row = yield* spent("Seats, from the mail", { vendor: "Cloudmill" });
      yield* sql`UPDATE avalon_record_changes SET actor_kind = 'agent', actor_id = 'agent-chief'
        WHERE record_id = ${row.recordId}`;
      yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
        SELECT org_id, 'record-change:' || record_id || ':' || seq, 'a mail'
        FROM avalon_record_changes WHERE record_id = ${row.recordId}`;
    }),
    there: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const expense = yield* foundIn("expenses", "what", "Seats, from the mail");
      const paid = yield* foundIn("money_out", "expense", expense!.id);
      assert.include(paid?.cells, { amount: 387_600 });
      assert.isNull(paid?.cells.note ?? null);
      const store = yield* makeSqlSpaceStore({ moment: () => Effect.succeed("2026-12-22T12:00") });
      const owner = { id: ownerId, owner: true, roles: [] };
      assert.deepStrictEqual(yield* outsideIn(store, orgId, owner, [expense!.id]), ["a mail"]);
      const marked = yield* sql`SELECT 1 FROM avalon_event_outside
        WHERE event_id GLOB ${`space-change:${paid!.id}:*`}`;
      assert.deepStrictEqual(marked, []);
    }),
  },
  "a deal whose client an agent suggested and nobody tapped Keep on": {
    seed: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const suggested = (id: string, list: string, key: string, title: string, more: object = {}) =>
        sql`INSERT INTO avalon_records ${sql.insert({
          org_id: orgId,
          record_id: `rec_${id.padEnd(22, "0")}`,
          register_id: list,
          key,
          title,
          state: "open",
          owner_kind: "person",
          owner_id: ownerId,
          created_by_kind: "agent",
          created_by_id: "agent-chief",
          origin_key: `hand:${id}`,
          created_at: NOW - 9 * DAY,
          updated_at: NOW - 9 * DAY,
          confirmed: 0,
          ...more,
        })}`;
      const [maple, stall] = ["rec_maple00000000000000000", "rec_stall00000000000000000"];
      yield* suggested("maple", "clients", "C-80", "Maple Mills", { category: "prospect" });
      yield* suggested("stall", "projects", "P-80", "Market stall", { party_id: maple });
      yield* suggested("booth", "projects", "P-81", "Second booth");
      yield* suggested("twice", "projects", "P-82", "Stall, again", { state: "dropped" });
      yield* suggested("rope", "work", "W-80", "Buy rope", {
        project_id: "rec_booth00000000000000000",
      });
      yield* sql`UPDATE avalon_records SET party_id = ${maple} WHERE title = 'Kaveri phase 2'`;
      yield* sql`UPDATE avalon_records SET party_id = NULL, project_id = ${stall}
        WHERE title = 'Private board note'`;
    }),
    says: ({ leftOut }) => {
      const said = (topic: string) => leftOut.find((one) => one.topic === topic)?.names ?? [];
      assert.deepStrictEqual(said("suggestions_named"), [
        "Maple Mills (C-80)",
        "Market stall (P-80)",
      ]);
      assert.deepStrictEqual(said("suggestions"), ["Second booth (P-81)"]);
      assert.deepStrictEqual(said("suggestions_dropped"), ["Stall, again (P-82)"]);
      assert.deepStrictEqual(said("link_lost"), ["Buy rope (W-80) to Second booth (P-81)"]);
    },
    there: Effect.gen(function* () {
      const client = yield* foundIn("clients", "name", "Maple Mills");
      assert.include(client?.cells, { prospect: "yes" });
      const deal = yield* foundIn("deals", "name", "Kaveri phase 2");
      assert.include(deal?.cells, { client: client!.id });
      const project = yield* foundIn("projects", "name", "Market stall");
      assert.include(project?.cells, { client: client!.id });
    }),
  },
  "a team's own list and screen, said in words its people know": {
    seed: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_registers SET name = 'GRN Queue', definition_json = json_set(
          definition_json, '$.team', json('true'), '$.teamSince', 1, '$.categories',
          json('["Stock"]')) WHERE name = 'Vehicles'`;
      yield* sql`UPDATE avalon_records SET category = 'Stock' WHERE title = 'Delivery van'`;
      const shape = (rev: number, body: string | null) =>
        sql`INSERT INTO avalon_space_shapes (org_id, space_id, person_id, rev, body_json, set_by, via, set_at)
          VALUES (${orgId}, 'team-grnqueue00001', '', ${rev}, ${body}, ${ownerId}, 'owner', ${NOW})`;
      yield* shape(1, JSON.stringify({ name: "GRN Desk", version: 1, pages: [] }));
      yield* shape(2, null);
      yield* sql`INSERT INTO avalon_space_bars (org_id, audience, rev, tabs_json)
        VALUES (${orgId}, 'person:zoya', 1, '["tasks"]')`;
      // The app keeps this copy of every bill for itself; only one of these has no bill.
      const book = (id: string, source: string | null) =>
        sql`INSERT INTO avalon_money_entries (org_id, entry_id, kind, status, title, currency,
            subtotal_minor, total_minor, source_record_id, created_at, updated_at)
          VALUES (${orgId}, ${id}, 'expense', 'open', ${id}, 'INR', 100, 100, ${source}, ${NOW}, ${NOW})`;
      const [bill] = yield* sql<{ id: string }>`SELECT record_id AS id FROM avalon_records
        WHERE register_id = 'expenses' LIMIT 1`;
      yield* book("Copy of a bill", bill!.id);
      yield* book("On its own", null);
    }),
    says: (moved) => {
      const said = (topic: string) => moved.leftOut.find((one) => one.topic === topic)?.names ?? [];
      // Only an owner puts an entry of a team's list in another category today, so nobody loses it.
      assert.deepStrictEqual(said("changes_less"), []);
      assert.deepStrictEqual(said("screens"), ["GRN Desk", "The sections Zoya picked for the bar"]);
      assert.deepStrictEqual(said("ledger_entries"), ["On its own"]);
      const report = describeTransfer(moved, "/x/statev2.sqlite");
      assert.include(report, "Spaces of their own now: GRN Queue.");
      assert.include(report, "  GRN Queue: 1\n");
    },
    there: Effect.gen(function* () {
      const van = yield* foundIn("vehicles", "name", "Delivery van");
      assert.include(van?.cells, { category: "Stock" });
    }),
  },
};

describe("Space movein one-time transfer", () => {
  it("lets nothing but the move read an old table", () => {
    const server = NodePath.join(import.meta.dirname, "../../..");
    // The old lists' search index is stale too; the docs' own is not.
    const old = Object.entries(LEDGER).flatMap(([table, { is }]) =>
      is === "moves" || is === "ended" || table.startsWith("avalon_search") ? [table] : [],
    );
    const naming = NodeFS.readdirSync(server, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !/\.(test|testkit)\.|\/testkit\//.test(file))
      .filter((file) => !/\/(movein|compare|migrations)\//.test(file))
      .flatMap((file) => {
        const words = new Set(
          NodeFS.readFileSync(NodePath.join(server, file), "utf8").match(/\bavalon_\w+/g),
        );
        const named = old.filter((table) => words.has(table)).toSorted();
        return named.length === 0 ? [] : [[file, named] as const];
      });
    assert.deepStrictEqual(Object.fromEntries(naming), STILL_NAMES_OLD_TABLES);
  });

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
        const refused = yield* rehearseTransfer({ whose, dbPath }).pipe(Effect.flip);
        for (const line of strange) assert.include(String(refused), line);
      }).pipe(at_(dbPath));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "moves what a company did with the app all year, with every figure as its screens said",
    () =>
      Effect.gen(function* () {
        const dir = yield* folder;
        const { dbPath } = yield* seeded(dir, seedEveryday);
        const move = { whose, dbPath };
        const passed = moved(yield* rehearseTransfer(move).pipe(at_(dbPath)));
        assert.deepStrictEqual(passed.verification.mismatches, []);
        const said = (topic: string) =>
          passed.leftOut.find((one) => one.topic === topic)?.names ?? [];
        // Two of the lines came with the company the test starts from.
        assert.include(passed.counts, { accounts: 4, statements: 6, bank_lines: 10 });
        assert.deepStrictEqual(said("bank_twice"), ["CHQ 000123 on 2026-12-10, in save-2.csv"]);
        assert.deepStrictEqual(said("sees_less"), []);
        assert.deepStrictEqual(said("changes_less"), []);
        assert.deepStrictEqual(said("changes_more"), [
          "Dev: take one out of its project, on 1 entry in Invoices",
          "Dev: take one out of its project, on 1 entry in Work",
          "Zoya: take one out of its project, on 1 entry in Work",
        ]);

        // Both readings of the old lists can't see a formula that is wrong, or a role that gives more.
        const quiet: Array<string> = [];
        for (const [name, mistake] of Object.entries(WRONG_AFTER)) {
          const noticed = yield* rehearseTransfer({ ...move, mistake }).pipe(
            Effect.map((result) => moved(result).verification.mismatches.join("\n")),
            at_(dbPath),
          );
          if (!noticed.includes(name)) quiet.push(`${name}: ${noticed}`);
        }
        assert.deepStrictEqual(quiet, []);

        const backupPath = NodePath.join(dir, "backup.sqlite");
        yield* applyTransfer({ ...move, agreed: passed.code, backupPath }).pipe(at_(dbPath));
        yield* Effect.gen(function* () {
          const cash = yield* foundIn("bank_lines", "what", "CASH COUNTER 12");
          assert.strictEqual(cash?.cells.direction, "in");
          const linked = yield* foundIn("explanations", "line", cash?.id ?? "");
          assert.isUndefined(linked);
          const paid = yield* foundIn("bank_lines", "what", "NEFT KAVERI FOODS INV 007");
          const answer = yield* foundIn("explanations", "line", paid!.id);
          const payment = yield* foundIn("payments", "how", "money received");
          assert.strictEqual(answer?.cells.money_in, payment!.id);
          assert.strictEqual(payment!.cells.amount, 4_000_000);
          // The old lists are closed: nothing can be added there that no Space would have.
          const late = yield* (yield* AvalonRecords.AvalonRecords)
            .create(
              orgId,
              { actor: person(ownerId), via: "owner" },
              { title: "Added too late", owner: person(ownerId), originKey: "late" },
            )
            .pipe(Effect.flip);
          assert.include(String(late.cause ?? late), "Work is unavailable");
        }).pipe(at_(dbPath));
      }).pipe(Effect.scoped),
  );

  it.effect.each(Object.entries(REALLY_KEPT).map(([name, kept]) => ({ name, kept })))(
    "moves $name",
    ({ kept }) =>
      Effect.gen(function* () {
        const dir = yield* folder;
        const { dbPath } = yield* seeded(dir);
        yield* kept.seed.pipe(at_(dbPath));
        yield* SqlClient.SqlClient.use(() => oldScopesNamed(orgId)).pipe(at_(dbPath));
        const move = { whose, dbPath };
        const passed = moved(yield* rehearseTransfer(move).pipe(at_(dbPath)));
        assert.deepStrictEqual(passed.verification.mismatches, []);
        kept.says?.(passed);
        const backupPath = NodePath.join(dir, "backup.sqlite");
        yield* applyTransfer({ ...move, agreed: passed.code, backupPath }).pipe(at_(dbPath));
        yield* kept.there.pipe(at_(dbPath));
      }).pipe(Effect.scoped),
  );

  it.effect("names an invoice marked paid by hand, and moves it as still owed", () =>
    Effect.gen(function* () {
      const { dbPath } = yield* seeded(yield* folder);
      yield* SqlClient.SqlClient.use(
        (sql) => sql`UPDATE avalon_records SET state = 'done' WHERE title = 'Quiet retainer'`,
      ).pipe(at_(dbPath));
      const passed = moved(yield* rehearseTransfer({ whose, dbPath }).pipe(at_(dbPath)));
      assert.deepStrictEqual(passed.verification.mismatches, []);
      const said = passed.leftOut.find((one) => one.topic === "paid_short");
      assert.match(said?.names.join() ?? "", /^Quiet retainer \(INV-\d+\)$/);
      // A yes to that one is no yes to another: each adds to what clients owe.
      yield* SqlClient.SqlClient.use(
        (sql) => sql`UPDATE avalon_records SET state = 'done' WHERE title = 'Packaging design'`,
      ).pipe(at_(dbPath));
      const more = moved(yield* rehearseTransfer({ whose, dbPath }).pipe(at_(dbPath)));
      assert.deepStrictEqual(more.verification.mismatches, []);
      assert.notStrictEqual(more.code, passed.code);
    }).pipe(Effect.scoped),
  );

  it.effect("names whose files somebody can't open any more, and stops if anybody gains one", () =>
    Effect.gen(function* () {
      const { dbPath, rows } = yield* seeded(yield* folder);
      const { clientRow, projRow, taskRow } = rows;
      let serial = 0;
      const file = (id: string, parent: string | null, more: object = {}) =>
        SqlClient.SqlClient.use((sql) => {
          serial += 1;
          const name = parent === null ? "" : id;
          return sql`INSERT INTO avalon_files ${sql.insert({
            org_id: orgId,
            file_id: id,
            serial,
            kind: "folder",
            parent_id: parent,
            name,
            name_key: name,
            disk_name: name,
            disk_key: name,
            created_at: NOW,
            changed_at: NOW,
            changed_by_kind: "system",
            ...more,
          })}`;
        });
      const doc = (id: string) =>
        SqlClient.SqlClient.use(
          (sql) => sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind, owner_id,
              project_id, created_by_kind, origin_key, created_at, updated_at)
            VALUES (${orgId}, ${id}, ${id}, ${id}, 'person', ${ownerId}, ${projRow.recordId},
              'person', ${`hand:${id}`}, ${NOW}, ${NOW})`,
        );
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const [row] = yield* sql<{ id: string }>`SELECT record_id AS id FROM avalon_records
          WHERE title = 'Quiet Harbour'`;
        yield* file("root", null);
        yield* file("Company", "root", { role: "company" });
        yield* file("handbook.pdf", "Company", { kind: "file" });
        yield* file("Kaveri", "root", { role: `client:${clientRow.recordId}` });
        yield* file("contract.pdf", "Kaveri", { kind: "file" });
        yield* file("Site", "Kaveri", { role: `project:${projRow.recordId}` });
        yield* file("Drafts", "Site");
        yield* file("menu.pdf", "Drafts", { kind: "file" });
        yield* file("binned.pdf", "Site", { kind: "file", trashed_at: NOW });
        yield* file("Task", "Site", { role: `task:${taskRow.recordId}` });
        yield* file("sketch.pdf", "Task", { kind: "file" });
        yield* doc("rec_filed");
        yield* file("brief.md", "Site", { kind: "file", record_id: "rec_filed", doc_version: 1 });
        yield* doc("rec_unfiled");
        yield* file("Quiet", "root", { role: `client:${row!.id}` });
        yield* file("secret.pdf", "Quiet", { kind: "file" });
      }).pipe(at_(dbPath));

      const passed = moved(yield* rehearseTransfer({ whose, dbPath }).pipe(at_(dbPath)));
      assert.deepStrictEqual(passed.verification.mismatches, []);
      const said = passed.leftOut.find((one) => one.topic === "files_less");
      assert.deepStrictEqual(said?.names, [
        "Arjun: 1 file in the folder of Kaveri Foods (C-1)",
        "Arjun: 3 files in the folder of Kaveri website (P-1)",
        "Dev: 1 file in the folder of Kaveri Foods (C-1)",
      ]);

      // The private client's folder kept what is in it from everyone; now the nearest folder says.
      yield* file("Moved", "Quiet", { role: `project:${projRow.recordId}~Moved` }).pipe(
        Effect.andThen(file("quiet.pdf", "Moved", { kind: "file" })),
        at_(dbPath),
      );
      const gained = moved(yield* rehearseTransfer({ whose, dbPath }).pipe(at_(dbPath)));
      assert.deepStrictEqual(gained.verification.mismatches, [
        "Dev can't open 1 file in the folder of Kaveri website (P-1) today and would: quiet.pdf",
        "Zoya can't open 1 file in the folder of Kaveri website (P-1) today and would: quiet.pdf",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("moves a payment from abroad that reached the bank with paise in it", () =>
    Effect.gen(function* () {
      const { dbPath } = yield* seeded(yield* folder);
      yield* seedForMistakes.pipe(at_(dbPath));
      yield* SqlClient.SqlClient.use(
        (sql) => sql`UPDATE avalon_record_payments SET received_minor = 3350055, rate = '83.751375'
          WHERE payment_id = 'pay_usd'`,
      ).pipe(at_(dbPath));
      const passed = moved(yield* rehearseTransfer({ whose, dbPath }).pipe(at_(dbPath)));
      assert.deepStrictEqual(passed.verification.mismatches, []);
    }).pipe(Effect.scoped),
  );

  it.effect("says what to put right first when tax was held on an invoice that is void", () =>
    Effect.gen(function* () {
      const { dbPath } = yield* seeded(yield* folder);
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE avalon_records SET state = 'dropped' WHERE title = 'Quiet retainer'`;
        yield* sql`INSERT INTO avalon_record_payments (org_id, payment_id, record_id, amount_minor,
            currency, paid_on, note, origin_key, created_at, created_by_kind, created_by_id, withheld)
          SELECT org_id, 'pay_held', record_id, 5000, 'INR', '2026-12-10', '', 'hand:held',
            ${NOW - DAY}, 'person', 'dev', 1 FROM avalon_records WHERE title = 'Quiet retainer'`;
      }).pipe(at_(dbPath));
      const stuck = moved(yield* rehearseTransfer({ whose, dbPath }).pipe(at_(dbPath)));
      const said = describeTransfer(stuck, dbPath);
      assert.match(said, /on 2026-12-10, on Quiet retainer \(INV-2\)\. Put them right/);
      // The tax figure differs for the same reason, so the owner isn't told it is hopeless.
      assert.include(said, "Tax withheld");
      assert.include(said, "Do that, then rehearse again");
      assert.notInclude(said, "Nothing you change in the app puts this right");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "brings a place over by its one name, and names the places and numbers it can't read",
    () =>
      Effect.gen(function* () {
        const { dbPath } = yield* seeded(yield* folder);
        const say = (title: string, fields: object) =>
          SqlClient.SqlClient.use(
            (sql) => sql`UPDATE avalon_records
            SET fields_json = json_patch(fields_json, ${JSON.stringify(fields)})
            WHERE title = ${title}`,
          );
        yield* Effect.all([
          say("Kaveri Foods", { placeOfSupply: "ka" }),
          say("Quiet Harbour", { placeOfSupply: "Karnatka", gstin: "29ABC" }),
          say("Packaging design", { billToPlace: " karnataka " }),
          say("Quiet retainer", { billToPlace: "MH" }),
        ]).pipe(at_(dbPath));
        const passed = moved(yield* rehearseTransfer({ whose, dbPath }).pipe(at_(dbPath)));
        assert.deepStrictEqual(passed.verification.mismatches, []);
        const named = (topic: string) =>
          passed.leftOut
            .filter((one) => one.topic === topic)
            .flatMap((one) => one.names.map((name) => name.replace(/ \(.*/, "")));
        assert.deepStrictEqual(named("place_unknown"), ["Quiet Harbour", "Quiet retainer"]);
        assert.deepStrictEqual(named("tax_number_odd"), ["Quiet Harbour"]);
      }).pipe(Effect.scoped),
  );

  it.effect.each(Array.from({ length: PARTS }, (_, part) => ({ part })))(
    "notices every planted mistake, part $part",
    ({ part }) =>
      Effect.gen(function* () {
        const { dbPath } = yield* seeded(yield* folder);
        yield* seedForMistakes.pipe(at_(dbPath));
        // A move that breaks down on its own is no proof that anything was noticed.
        const tried = (mistake?: Mistake) =>
          rehearseTransfer({ whose, dbPath, mistake }).pipe(
            at_(dbPath),
            Effect.map((result) => moved(result).verification.mismatches),
            Effect.catchTags({ MoveinError: (stopped) => Effect.succeed([stopped.message]) }),
          );
        if (part === 0) assert.deepStrictEqual(yield* tried(), []);
        const missed: Array<string> = [];
        for (const [at, [name, mistake]] of Object.entries(MISTAKES).entries()) {
          if (at % PARTS !== part) continue;
          const said = yield* tried(mistake);
          if (said.length === 0) missed.push(name);
        }
        assert.deepStrictEqual(missed, []);
      }).pipe(Effect.scoped),
  );

  it.effect("stops when an owner would be stuck, or a page would say something else", () =>
    Effect.gen(function* () {
      const { dbPath } = yield* seeded(yield* folder);
      yield* seedForMistakes.pipe(at_(dbPath));
      const move = { whose, dbPath };
      const quiet: Array<string> = [];
      for (const [says, mistake] of Object.entries(ONLY_SEEN_IN_USE)) {
        const result = moved(yield* rehearseTransfer({ ...move, mistake }).pipe(at_(dbPath)));
        const noticed = result.verification.mismatches.join("\n");
        if (!noticed.includes(says)) quiet.push(`${says}: ${noticed}`);
      }
      assert.deepStrictEqual(quiet, []);

      const passed = moved(yield* rehearseTransfer(move).pipe(at_(dbPath)));
      const said = (topic: string) =>
        passed.leftOut.find((one) => one.topic === topic)?.names ?? [];
      assert.deepStrictEqual(said("lines_priced"), ["Priced later (INV-92)"]);
      assert.include(said("tax_worked_out"), "Packaging design (INV-1)");
      assert.deepStrictEqual(
        said("asks_first").map((one) => one.replace(/:.*/, "")),
        ["Lowered after it was paid (INV-73)", "More walk-ins (G-70)"],
      );

      // More of the same between the rehearsal and the move is no news; something of a new kind is.
      const again = Effect.gen(function* () {
        return moved(yield* rehearseTransfer(move).pipe(at_(dbPath))).code;
      });
      const change = (line: string) =>
        SqlClient.SqlClient.use((sql) => sql.unsafe(line)).pipe(at_(dbPath));
      yield* change("UPDATE avalon_records SET amount_minor = 20000000 WHERE key = 'INV-1'");
      assert.strictEqual(yield* again, passed.code);
      yield* change(`UPDATE avalon_records SET repeat_json = '{"rule":{"every":"days","days":3}}'
        WHERE key = 'W-1'`);
      assert.notStrictEqual(yield* again, passed.code);

      // What is published before the move would be in its way, so nothing can be.
      const body = "# Plans\nspace: plans\n";
      const early = yield* Effect.gen(function* () {
        const store = yield* makeSqlSpaceStore({
          moment: () => Effect.succeed("2026-12-22T12:00"),
        });
        const ask = {
          sources: [{ space: "plans", version: 1, body }],
          over: 0,
          checkId: "c",
          by: "o",
        };
        return yield* store.publish(orgId, ask);
      }).pipe(at_(dbPath));
      assert.match(JSON.stringify(early), /haven't moved to Spaces yet/);

      // A name the app goes by with an old id in it, in a place nobody told the move of.
      yield* change("ALTER TABLE avalon_chats ADD COLUMN filed_as TEXT");
      yield* change("UPDATE avalon_chats SET filed_as = 'recipe:brief:' || task_record_id");
      const strange = moved(yield* rehearseTransfer(move).pipe(at_(dbPath)));
      assert.include(
        strange.verification.mismatches.join(),
        "avalon_chats.filed_as goes by an old",
      );
      assert.include(describeTransfer(strange, dbPath), "the move itself needs a fix");

      yield* change("UPDATE avalon_records SET scope_id = NULL WHERE key = 'W-1'");
      const unscoped = yield* rehearseTransfer(move).pipe(Effect.flip, at_(dbPath));
      assert.include(String(unscoped), "Restart it");
    }).pipe(Effect.scoped),
  );

  it.effect("backs up, moves everything or nothing, and is safe to run twice", () =>
    Effect.gen(function* () {
      const dir = yield* folder;
      const { dbPath, rows } = yield* seeded(dir);
      yield* SqlClient.SqlClient.use(
        (sql) => sql`UPDATE avalon_records SET source_chat_id = 'chat-task-1',
          source_message_id = 'msg-1' WHERE key = 'W-1'`,
      ).pipe(at_(dbPath));
      // As the version before this one leaves it: the move brings it up to date by itself.
      const latest = SqlClient.SqlClient.use(
        (sql) => sql<{ n: number }>`SELECT MAX(migration_id) AS n FROM avalon_sql_migrations`,
      ).pipe(Effect.map(([row]) => row!.n));
      const newest = yield* latest.pipe(at_(dbPath));
      yield* SqlClient.SqlClient.use((sql) =>
        sql`DROP INDEX idx_avalon_scopes_ref`.pipe(
          Effect.andThen(sql`DELETE FROM avalon_sql_migrations WHERE migration_id >= 321`),
        ),
      ).pipe(at_(dbPath));
      const before = contentsOf(dbPath);
      const move = { whose, dbPath };

      const passed = moved(yield* rehearseTransfer(move).pipe(at_(dbPath)));
      const { code } = passed;
      assert.deepStrictEqual(passed.verification.mismatches, []);
      assert.deepStrictEqual(
        passed.leftOut.map((one) => one.what),
        [
          "Things that said which chat they came from",
          "Invoices and quotes with an amount and no word about the tax in it",
          "Budgets for every month",
          "Kinds of old change the history can't say in full",
          "What someone can change after the move and can't today",
          "Invoices, quotes, credit notes and receipts that go by another name",
        ],
      );
      assert.deepStrictEqual(passed.ownSpaces, ["vehicles"]);
      const list = describeTransfer(passed, dbPath);
      assert.include(list, `--apply --agreed ${code}`);
      assert.match(list, /^Nothing is lost: /);
      const parts = [
        "nothing you must do first",
        "Money, the same before and after:",
        "These change and need nothing from you:",
        "people are without it for about a minute",
        "In detail:",
        "Checked:",
        "By hand:",
      ].map((part) => list.indexOf(part));
      assert.notInclude(parts, -1);
      assert.deepStrictEqual(
        parts,
        parts.toSorted((a, b) => a - b),
      );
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
      assert.isFalse(NodeFS.existsSync(NodePath.join(dir, "stopped.sqlite")));

      const backupPath = NodePath.join(dir, "backup.sqlite");
      const done = moved(
        yield* applyTransfer({ ...move, agreed: code, backupPath }).pipe(at_(dbPath)),
      );
      assert.deepStrictEqual(done.verification.mismatches, []);
      // Whatever fails after the move is saved, its only way back stays.
      removeUnusedBackup(dbPath, backupPath);
      assert.deepStrictEqual(contentsOf(backupPath), before);
      assert.strictEqual(yield* latest.pipe(at_(backupPath)), 320);
      assert.strictEqual(yield* latest.pipe(at_(dbPath)), newest);
      assert.strictEqual(NodeFS.statSync(backupPath).mode & 0o777, 0o600);

      yield* Effect.gen(function* () {
        const there = yield* whatIsThere;
        assert.deepStrictEqual(
          { ...there, wanted: undefined },
          { ...asItWas(there), wanted: undefined },
        );
        assert.strictEqual(yield* movedRecord(orgId, rows.invRow.recordId), there.wanted.invoice);
        const sql = yield* SqlClient.SqlClient;
        // They went out before anything was kept of the company: its next change alters none of them.
        const now = yield* readProfile(orgId);
        yield* setProfile(
          orgId,
          { _tag: "person", personId: ownerId },
          { address: "Moved away" },
          undefined,
        );
        const store = yield* spaceStore();
        const out = yield* store.list(
          orgId,
          { id: ownerId, owner: true, roles: [] },
          { kind: "invoices", size: 200 },
        );
        const issued = out!.rows.filter((row) => row.stage !== "draft");
        assert.isNotEmpty(issued);
        for (const { id } of issued) {
          const asOf = yield* numberedAt(store, orgId, id);
          assert.isDefined(asOf, id);
          const then = yield* readProfile(orgId).pipe(Effect.provideService(CompanyAsOf, asOf));
          assert.deepStrictEqual([id, then.address], [id, now.address]);
        }
        const made = yield* sql<{ body: string }>`SELECT body FROM avalon_engine_versions
          WHERE space IN ('plans', 'vehicles')`;
        // A later release needs what each ready-made one was before the move made it fit.
        const began = yield* sql<{ space: string; text: string }>`SELECT v.space,
            IFNULL(json_extract(c.became, '$.ready.text'), v.body) AS text
          FROM avalon_engine_versions v JOIN avalon_engine_changes c ON c.org_id = v.org_id
            AND json_extract(c.became, '$.space') = v.space
          WHERE c.via = 'movein' AND json_extract(c.became, '$.ready') IS NOT NULL`;
        assert.sameDeepMembers(
          began.map((one) => ({ ...one })),
          starterSources().map(({ space, body }) => ({ space, text: body })),
        );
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
        // What Zoya's coding agent wrote is never taken for what Zoya typed.
        const chatId = AvalonChatId.make("chat-task-1");
        yield* migrateTaskCommentsForRecord(orgId, there.wanted.task!, chatId);
        assert.deepStrictEqual(
          yield* sql`SELECT body, ${sql.literal(typedSql("m"))} AS typed FROM avalon_messages m
            WHERE author_person_id = 'zoya' AND chat_id = ${chatId}`,
          [{ body: "Client liked the second one", typed: 0 }],
        );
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
        assert.deepStrictEqual(yield* allTold, [
          `${ownerId}: Private board note · Private board note (Tasks) is due tomorrow.`,
        ]);
        // What someone put off stays put off, on the record it became.
        const [held] = yield* liveHolds(orgId, NOW);
        assert.include(held, { title: "INV/26-27/008", forPersonId: ownerId });
        assert.match(held!.recordId, /^invoices:\d+$/);
      }).pipe(inUse(dbPath));

      const after = contentsOf(dbPath);
      const second = yield* applyTransfer(move).pipe(at_(dbPath));
      assert.strictEqual(second.status, "already_done");
      assert.deepStrictEqual(contentsOf(dbPath), after);
      assert.include(describeTransfer(second, dbPath), "still exactly what was moved");
      const write = SqlClient.SqlClient.use(
        (sql) => sql`UPDATE avalon_records SET notes = 'late words' WHERE key = 'W-1'`,
      );
      const refused = yield* write.pipe(
        Effect.flip,
        Effect.map((error) => String(error.reason.cause)),
        at_(dbPath),
      );
      assert.include(refused, "These lists are Spaces now");
      // The chat an old record came from can still be cleared.
      yield* AvalonChatRepository.AvalonChatRepository.use((chats) =>
        chats.clearChat({
          orgId,
          chatId: AvalonChatId.make("chat-task-1"),
          clearedAt: at,
          clearedAtMs: NOW,
        }),
      ).pipe(
        Effect.provide(
          AvalonChatRepository.layer.pipe(
            Layer.provideMerge(NodeSqliteClient.layer({ filename: dbPath })),
            Layer.provideMerge(NodeServices.layer),
          ),
        ),
      );
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const closed = yield* sql<{ name: string }>`SELECT name FROM sqlite_schema
          WHERE type = 'trigger' AND sql LIKE '%These lists are Spaces now%'`;
        assert.lengthOf(closed, 4);
        for (const { name } of closed) yield* sql.unsafe(`DROP TRIGGER "${name}"`);
        yield* write;
      }).pipe(at_(dbPath));
      const third = yield* applyTransfer(move).pipe(at_(dbPath));
      assert.include(describeTransfer(third, dbPath), "Something wrote to the old tables");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "moves a company still under the app's old name, and rehearses it without a change",
    () =>
      Effect.gen(function* () {
        const dir = yield* folder;
        const { dbPath } = yield* seeded(dir);
        yield* underTheOldName.pipe(at_(dbPath));
        const before = contentsOf(dbPath);
        // Asked too early, this finds no company: the tables have today's names only once it is renamed.
        const asked = SqlClient.SqlClient.use(
          (sql) => sql<{ org_id: string }>`SELECT org_id FROM avalon_orgs`,
        ).pipe(Effect.map(([org]) => ({ orgId: AvalonOrgId.make(org!.org_id), by: ownerId })));
        const move = { whose: asked, dbPath };
        const passed = moved(yield* rehearseTransfer(move).pipe(at_(dbPath)));
        assert.deepStrictEqual(passed.verification.mismatches, []);
        assert.deepStrictEqual(contentsOf(dbPath), before);
        const backupPath = NodePath.join(dir, "backup.sqlite");
        yield* applyTransfer({ ...move, agreed: passed.code, backupPath }).pipe(at_(dbPath));
        assert.deepStrictEqual(contentsOf(backupPath), before);
        assert.strictEqual((yield* applyTransfer(move).pipe(at_(dbPath))).status, "already_done");
      }).pipe(Effect.scoped),
  );

  it.effect("tells nobody again what the old app told them is due, and tells what it didn't", () =>
    Effect.gen(function* () {
      const dir = yield* folder;
      const { dbPath } = yield* seeded(dir);
      const due = Date.parse("2026-12-22T18:29:59.999Z");
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE avalon_records SET due_at = ${due}, owner_kind = 'person',
            owner_id = ${ownerId}, state = 'open'
          WHERE title IN ('Design the menu page', 'Private board note')`;
        yield* sql`INSERT INTO avalon_pulse_told (org_id, person_id, fact_key, event_id, sig, told_at)
          SELECT org_id, ${ownerId}, 'task_due_soon:' || key || ':due=' || due_at, 'old-check-in',
            '|open|due:2026-12-22', ${NOW - 3_600_000}
          FROM avalon_records WHERE title = 'Design the menu page'`;
      }).pipe(at_(dbPath));
      const move = { whose, dbPath };
      const { code } = moved(yield* rehearseTransfer(move).pipe(at_(dbPath)));
      const backupPath = NodePath.join(dir, "backup.sqlite");
      yield* applyTransfer({ ...move, agreed: code, backupPath }).pipe(at_(dbPath));
      yield* Effect.gen(function* () {
        const { facts } = yield* AvalonPulse.read({ orgId, at: NOW, viewer: { _tag: "owner" } });
        const check = { orgId, personId: ownerId, facts, at: NOW, zone: "Asia/Kolkata" };
        const news = (yield* untold(check)).map((fact) => fact.subject.title);
        assert.include(news, "Private board note");
        assert.notInclude(news, "Design the menu page");
        yield* sweepOrg(orgId, NOW);
        const said = (yield* readBell(orgId, ownerId)).items.map((one) => one.title);
        assert.include(said, "Private board note");
        assert.notInclude(said, "Design the menu page");
      }).pipe(inUse(dbPath));
    }).pipe(Effect.scoped),
  );

  it.effect("copies the database whole while a busy server goes on writing to it", () =>
    Effect.gen(function* () {
      const dir = yield* folder;
      const { dbPath } = yield* seeded(dir);
      const server = new NodeSqlite.DatabaseSync(dbPath);
      server.exec(`PRAGMA journal_mode = WAL; CREATE TABLE busy (words);
        INSERT INTO busy SELECT randomblob(1000000) FROM json_each('[${Array(40).fill(1)}]')`);
      let writes = 0;
      const write = Effect.sync(() => {
        server.exec("INSERT INTO busy VALUES ('one more')");
        writes += 1;
      });
      // oxlint-disable-next-line t3code/no-real-time-wait-in-tests -- the copy runs outside Effect, on the real clock.
      const pause = TestClock.withLive(Effect.sleep("1 millis"));
      // Enough to say the copy never ends, without writing for ever.
      const writing = yield* Effect.forkChild(
        write.pipe(Effect.andThen(pause), Effect.repeat({ times: 1_999 })),
      );
      yield* copyDatabase(dbPath, NodePath.join(dir, "copy.sqlite"));
      yield* Fiber.interrupt(writing);
      server.close();
      assert.isBelow(writes, 2_000);
    }).pipe(Effect.scoped),
  );

  it.effect("reads what a teammate may do on more records than one statement takes ids", () =>
    Effect.gen(function* () {
      const { dbPath, rows } = yield* seeded(yield* folder);
      const one = (recordId: string) => ({
        recordId: AvalonRecordId.make(recordId),
        key: AvalonRecordKey.make("W-1"),
        state: "open" as const,
        states: ["done" as const],
        owner: person("zoya"),
      });
      const many = [
        ...Array.from({ length: 33_000 }, (_, n) => one(`rec_nobody_${n}`)),
        one(rows.taskRow.recordId),
      ];
      const cans = yield* teamCan(orgId, AvalonPersonId.make("zoya"), many, true).pipe(at_(dbPath));
      assert.deepStrictEqual(cans.get(AvalonRecordId.make(rows.taskRow.recordId))?.states, [
        "done",
      ]);
      assert.deepStrictEqual(cans.get(AvalonRecordId.make("rec_nobody_7"))?.states, []);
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
