import { assert, it } from "@effect/vitest";
import {
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordKey,
  AvalonRpcs,
  AvalonWaitingId,
  STORED_ID,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import * as Numbers from "../numbers/AvalonNumbers.ts";
import { lists, updateList } from "../work/ownerMoney.ts";
import { MONEY_LISTS } from "../work/keyGuard.ts";
import * as Records from "../work/AvalonRecords.ts";
import { keyedWrite } from "../work/ownerWork.ts";
import { defineList, presetDefinition, proposalFor } from "../work/registers.ts";
import { ensureBankList } from "../work/statements/bankList.ts";
import * as Acts from "./acts.ts";
import { waitingRows } from "./acts.ts";
import { TASKS_KEY_TOOLS } from "./mcp.ts";
import {
  asPerson,
  createProject,
  createTask,
  getMine,
  setStateMine,
  updateProject,
  updateTask,
} from "./tasks.ts";
import { admitted, layer, team } from "./tasksKey.testkit.ts";
import * as TasksKeys from "./TasksKeys.ts";

const reason = <A, E extends { readonly reason?: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flip(effect).pipe(Effect.map((error) => error.reason));
const withNumbers = Numbers.layer.pipe(
  Layer.provide(Layer.succeed(AvalonRefreshObserver, { touch: () => Effect.void })),
  Layer.provideMerge(layer),
);

/** Shares a company list with the team, as the owner's list settings do. */
const shared = Effect.fn("test.shared")(function* (list: string) {
  const { owner } = yield* AvalonIdentity;
  const people = [owner];
  const def = (yield* lists(people, { orgId: owner.orgId })).lists.find((one) => one.list === list);
  yield* updateList(people, { orgId: owner.orgId, list, rev: def!.rev, team: true });
});

/** Ambermill's owner, her key, and a key-marked writer as the endpoint's calls make one. */
const setup = Effect.gen(function* () {
  const { orgId, rhea, zoya } = yield* team;
  const records = yield* Records.AvalonRecords;
  const sql = yield* SqlClient.SqlClient;
  const key = yield* admitted((yield* TasksKeys.issue(rhea.app, { orgId })).secret);
  const person = (personId: AvalonPersonId) => ({
    actor: { _tag: "person" as const, personId },
    via: "owner" as const,
    askedBy: personId,
  });
  const byKey = { ...person(rhea.personId), codingAgentKey: key.sessionId };
  for (const list of ["expenses", "invoices"] as const)
    yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in,
        created_at, definition_json)
      VALUES (${orgId}, ${list}, ${list}, ${list === "expenses" ? "EXP" : "INV"}, 0, 0,
        ${JSON.stringify(presetDefinition(list, "INR"))})`;
  const make = (originKey: string, fields: Partial<Records.CreateInput>) =>
    records
      .create(orgId, person(rhea.personId), {
        originKey,
        title: `Invented: ${originKey}`,
        owner: { _tag: "person", personId: rhea.personId },
        ...fields,
      })
      .pipe(Effect.map(({ row }) => row));
  const stateOf = (rowKey: string) =>
    records.get(orgId, rowKey).pipe(Effect.map((row) => [row?.state, row?.rev, row?.title]));
  return { orgId, rhea, zoya, key, records, sql, byKey, person, make, stateOf };
});

it.effect(
  "the repository refuses any key-marked write that drops anything or touches money, but an invoice draft",
  () =>
    Effect.gen(function* () {
      const { orgId, records, byKey, make, stateOf } = yield* setup;
      assert.deepStrictEqual(
        [...MONEY_LISTS],
        [
          "expenses",
          "invoices",
          "receipts",
          "quotes",
          "payments",
          "bank_transactions",
          "credit_notes",
          "subscriptions",
        ],
      );
      const bill = yield* make("taxi bill", { list: "expenses", state: "open" });
      const invoice = yield* make("launch invoice", { list: "invoices" });
      const task = yield* make("call the printer", {});
      const refused = <A, R>(write: Effect.Effect<A, { readonly message: string }, R>) =>
        Effect.flip(write).pipe(Effect.map((error) => error.message));
      const sentence =
        "A coding agent's key never deletes or archives anything, nor records or changes money: the person does that in Avalon Flow.";
      // Each of the review's calls, at the repository with a key-marked writer: nothing changes.
      for (const [rowKey, patch] of [
        [bill.key, { state: "done" as const }],
        [bill.key, { fields: { reimbursement: "repaid" } }],
        [invoice.key, { state: "waiting" as const, fields: { number: "MANUAL-1" } }],
        [invoice.key, { state: "done" as const }],
        [invoice.key, { title: "Invented: renamed" }],
        [task.key, { state: "dropped" as const }],
      ] as const) {
        const before = yield* stateOf(rowKey);
        assert.strictEqual(yield* refused(records.update(orgId, byKey, rowKey, patch)), sentence);
        assert.deepStrictEqual(yield* stateOf(rowKey), before);
      }
      // Made through the key: an expense or an issued invoice never; an invoice draft, yes.
      for (const input of [
        { list: "expenses", originKey: "key-expense", state: "done" as const },
        { list: "invoices", originKey: "key-issued", state: "waiting" as const },
        { list: "invoices", originKey: "key-numbered", fields: { number: "MANUAL-2" } },
      ])
        assert.strictEqual(
          yield* refused(
            records.create(orgId, byKey, {
              ...input,
              title: "Invented",
              owner: byKey.actor,
            }),
          ),
          sentence,
        );
      const draft = yield* records.create(orgId, byKey, {
        list: "invoices",
        originKey: "key-draft",
        title: "Invented: draft",
        owner: byKey.actor,
      });
      assert.strictEqual(draft.row.state, "open");
      // Priced from its own lines while it stays a draft, as draft_invoice does: its amount alone.
      const priced = yield* records.update(orgId, byKey, draft.row.key, {
        amount: { minor: 50_000, currency: "INR" },
      });
      assert.strictEqual(priced.amountMinor, 50_000);
    }).pipe(Effect.provide(layer)),
);

it.effect("each of the six groups is tried through a key, directly and the indirect way", () =>
  Effect.gen(function* () {
    const { orgId, records, key, make, stateOf, sql } = yield* setup;
    // Only the opt-in card tool may answer; no direct payment, invitation, connection or deletion.
    for (const word of [
      "confirm",
      "approve",
      "answer",
      "pay",
      "paid",
      "invite",
      "connect",
      "backup",
      "delete",
      "archive",
      "void",
      "record_expense",
      "money_in_check",
    ])
      assert.notInclude(
        TASKS_KEY_TOOLS.flatMap((tool) =>
          tool === "answer_card" ? [] : [tool, ...tool.split("_")],
        ),
        word,
      );
    // Indirect: task and entry tools named on an expense or an invoice find nothing, and nothing
    // is written (a key-started turn's avalon_issue: gendocs/documents.test.ts).
    const bill = yield* make("hotel bill", { list: "expenses", state: "open" });
    const invoice = yield* make("fair invoice", { list: "invoices" });
    for (const rowKey of [bill.key, invoice.key]) {
      const before = yield* stateOf(rowKey);
      const recordKey = AvalonRecordKey.make(rowKey);
      assert.strictEqual(
        yield* reason(setStateMine(key, { key: recordKey, state: "done" })),
        "not_found",
      );
      assert.strictEqual(yield* reason(Acts.closePromise(key, recordKey)), "not_found");
      assert.strictEqual(
        yield* reason(Acts.updateEntry(key, { key: recordKey, state: "done" })),
        "not_found",
      );
      assert.strictEqual(yield* reason(getMine(key, rowKey)), "not_found");
      assert.deepStrictEqual(yield* stateOf(rowKey), before);
    }
    // A shared list whose first state is dropped takes no entry through a key.
    yield* defineList(
      orgId,
      yield* proposalFor(orgId, {
        name: "Shelved pots",
        states: ["dropped", "done"],
        fields: [{ label: "Note", type: "text" }],
      }),
      0,
    );
    const [archive] = yield* sql<{ id: string }>`SELECT register_id AS id FROM avalon_registers
      WHERE org_id = ${orgId} AND name = 'Shelved pots'`;
    yield* shared(archive!.id);
    assert.strictEqual(
      yield* reason(Acts.addEntry(key, { list: archive!.id, title: "Invented: put away" })),
      "not_allowed",
    );
    const [count] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_records
      WHERE title = 'Invented: put away'`;
    assert.strictEqual(count?.n, 0);
    // Money lists are no company list to an entry tool, listed or named.
    assert.isFalse((yield* Acts.listLists(key)).lists.some((one) => one.list === "expenses"));
    assert.strictEqual(yield* reason(Acts.listEntries(key, { list: "invoices" })), "not_found");
    assert.strictEqual(
      yield* reason(Acts.addEntry(key, { list: "expenses", title: "Invented" })),
      "not_found",
    );
    void records;
  }).pipe(Effect.provide(layer)),
);

it.effect("the bank's list is no company list to a key, however it is named or shaped", () =>
  Effect.gen(function* () {
    const { orgId, key, make, stateOf } = yield* setup;
    // The owner's own list, with no money field, once named as the bank: Avalon adopts and marks it.
    yield* defineList(
      orgId,
      yield* proposalFor(orgId, {
        name: "Invented ledger",
        prefix: "LDG",
        fields: [{ label: "Note", type: "text" }],
      }),
      0,
    );
    const people = [(yield* AvalonIdentity).owner];
    const named = (name: string) =>
      Effect.gen(function* () {
        const def = (yield* lists(people, { orgId })).lists.find(
          (one) => one.list === "invented_ledger",
        );
        yield* updateList(people, { orgId, list: "invented_ledger", rev: def!.rev, name });
      });
    yield* named("Bank transactions");
    const bank = yield* ensureBankList(orgId, 0);
    assert.strictEqual(bank.id, "invented_ledger");
    yield* named("Invented ledger");
    const line = yield* make("bank line", { list: bank.id });
    const before = yield* stateOf(line.key);
    assert.isFalse((yield* Acts.listLists(key)).lists.some((one) => one.list === bank.id));
    assert.strictEqual(yield* reason(Acts.listEntries(key, { list: bank.id })), "not_found");
    assert.strictEqual(
      yield* reason(Acts.addEntry(key, { list: bank.id, title: "Invented" })),
      "not_found",
    );
    assert.strictEqual(
      yield* reason(
        Acts.updateEntry(key, { key: AvalonRecordKey.make(line.key), title: "Invented" }),
      ),
      "not_found",
    );
    assert.deepStrictEqual(yield* stateOf(line.key), before);
  }).pipe(Effect.provide(layer)),
);

it.effect("task tools take only tasks, and a promise tool only promises", () =>
  Effect.gen(function* () {
    const { key, make, orgId, records } = yield* setup;
    const client = yield* make("Invented Kilnworks", { list: "clients" });
    const task = yield* make("glaze the pots", {});
    const promise = yield* make("samples by Friday", {
      category: "obligation",
      partyId: client.recordId,
    });
    assert.strictEqual(yield* reason(getMine(key, client.key)), "not_found");
    assert.strictEqual(
      yield* reason(Acts.closePromise(key, AvalonRecordKey.make(task.key))),
      "not_found",
    );
    assert.strictEqual(
      (yield* Acts.closePromise(key, AvalonRecordKey.make(promise.key))).state,
      "done",
    );
    assert.strictEqual((yield* records.get(orgId, task.key))?.state, "open");
  }).pipe(Effect.provide(layer)),
);

it.effect("nothing a key can't reach comes back by a side door", () =>
  Effect.gen(function* () {
    const { orgId, key, make, records, sql, person, rhea } = yield* setup;
    // Decision 7: an invoice's lines come only from a document the key reaches.
    const invoice = yield* make("pottery invoice", { list: "invoices" });
    yield* sql`INSERT INTO avalon_doc_jobs (org_id, worker_id, agent_id, wakeup_id, mode, recipe,
        recipe_commit, entry_record_id, inputs_sha256, sensitive, doc_origin, worktree_path,
        branch, audience, created_at, given_json, outcome_json)
      VALUES (${orgId}, 'w-1', 'finance', 'turn', 'recipe', 'invoice', 'c', ${invoice.recordId},
        'h', 0, 'origin-1', '', '', 'owner_only', 0,
        ${JSON.stringify({ lines: [{ description: "Invented mug", sac: null, quantity: "2", rate: "₹100" }] })},
        '{}')`;
    const doc = yield* make("invoice pdf", { list: "docs", originKey: "origin-1:invoice.pdf" });
    const linesOf = Acts.openInvoice(key, AvalonRecordKey.make(invoice.key)).pipe(
      Effect.map((one) => one.lines?.length ?? null),
    );
    assert.strictEqual(yield* linesOf, 1);
    yield* records.update(orgId, person(rhea.personId), doc.key, { sensitive: true });
    assert.strictEqual(yield* linesOf, null);

    // Decision 12: no money aggregate and no card about an entry the key can't reach.
    yield* TestClock.setTime(20 * 86_400_000);
    const late = yield* make("late invoice", {
      list: "invoices",
      amount: { minor: 70_000, currency: "INR" },
      dueAt: 86_400_000,
    });
    yield* sql`UPDATE avalon_records SET state = 'waiting' WHERE record_id = ${late.recordId}`;
    yield* records.update(orgId, person(rhea.personId), late.key, { sensitive: true });
    yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES ('finance', ${orgId}, 'Finance', 'lead', ${rhea.personId}, '1970-01-01')`;
    const waiting = (yield* Acts.listWaiting(key)).waiting;
    assert.isFalse(waiting.some((row) => (row.what as string) === "money"));

    // A link to an entry the key can't reach is left out of a read and refused in a write.
    yield* defineList(
      orgId,
      yield* proposalFor(orgId, {
        name: "Loan book",
        fields: [{ label: "Lender", type: "link", link: "clients" }],
      }),
      0,
    );
    const [loans] = yield* sql<{ id: string }>`SELECT register_id AS id FROM avalon_registers
      WHERE org_id = ${orgId} AND name = 'Loan book'`;
    yield* shared(loans!.id);
    const hidden = yield* make("Invented Quiet Client", { list: "clients", sensitive: true });
    const open = yield* make("Invented Open Client", { list: "clients" });
    assert.strictEqual(
      yield* reason(
        Acts.addEntry(key, {
          list: loans!.id,
          title: "Invented: kiln",
          fields: { lender: hidden.recordId },
        }),
      ),
      "not_found",
    );
    const lent = yield* Acts.addEntry(key, {
      list: loans!.id,
      title: "Invented: wheel",
      fields: { lender: open.recordId },
    });
    yield* records.update(orgId, person(rhea.personId), open.key, { sensitive: true });
    const listed = (yield* Acts.listEntries(key, { list: loans!.id })).entries.find(
      (one) => one.key === lent.key,
    );
    assert.notProperty(listed?.fields ?? {}, "lender");

    // Decision 13: replayed after the entry was labelled, a create answers not found; a name
    // clash or an open blocker names nothing the key can't reach.
    const stocked = yield* Acts.addEntry(key, { list: loans!.id, title: "Invented: kiln shelf" });
    yield* records.update(orgId, person(rhea.personId), stocked.key, { sensitive: true });
    assert.strictEqual(
      yield* reason(Acts.addEntry(key, { list: loans!.id, title: "Invented: kiln shelf" })),
      "not_found",
    );
    const clash = yield* Effect.flip(
      Acts.createClient(key, { name: "Invented: Invented Quiet Client" }),
    );
    assert.strictEqual(clash.message, "Another entry already has that name.");
    const project = yield* createProject(key, { title: "Invented: fair stall" });
    const blocker = yield* make("Invented: private stall task", {
      projectId: (yield* records.get(orgId, project.key))!.recordId,
      sensitive: true,
    });
    const closing = yield* Effect.flip(
      updateProject(key, { key: AvalonRecordKey.make(project.key), state: "done" }),
    );
    assert.notInclude(closing.message, blocker.key);
    assert.include(closing.message, "open entries you cannot see here");
  }).pipe(Effect.provide(layer)),
);

it.effect("checks run inside the write, and one change is one transaction", () =>
  Effect.gen(function* () {
    const { orgId, key, records } = yield* setup;
    const { connection, people } = asPerson(key);
    const live = yield* keyedWrite({ person: people[0]!, teammate: true }, connection, (viewer) =>
      Effect.succeed(viewer.teammate),
    );
    assert.isFalse(live);

    // Decision 16: a refused hand-over saves none of the change it came with.
    const task = yield* createTask(key, { title: "Invented: wrap mugs" });
    yield* setStateMine(key, { key: AvalonRecordKey.make(task.key), state: "done" });
    assert.isDefined(
      yield* Effect.flip(
        updateTask(key, {
          key: AvalonRecordKey.make(task.key),
          title: "Invented: renamed",
          holder: "Zoya",
        }),
      ),
    );
    assert.strictEqual((yield* records.get(orgId, task.key))?.title, "Invented: wrap mugs");
  }).pipe(Effect.provide(layer)),
);

it.effect("a watched number reports what was recorded, and computed ones carry no value", () =>
  Effect.gen(function* () {
    const { orgId, key, sql } = yield* setup;
    const goal = (number: string, fields: object) =>
      sql`INSERT INTO avalon_records (org_id, record_id, key, title, register_id, owner_kind,
          owner_id, created_by_kind, origin_key, fields_json, created_at, updated_at, confirmed)
        VALUES (${orgId}, ${number}, ${number}, ${number}, 'goals', 'person', ${STORED_ID.defaultOwner},
          'system', ${number}, ${JSON.stringify({ measure: "manual", ...fields })}, 0, 0, 1)`;
    yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
      VALUES (${orgId}, 'goals', 'Goals', 'G', 1, 0) ON CONFLICT DO NOTHING`;
    yield* goal("G-1", { unit: "users" });
    yield* goal("G-2", { spec: '{"builtin":"overdue_over_30"}' });
    const number = AvalonRecordKey.make("G-1");
    assert.deepStrictEqual(
      yield* Acts.recordNumber(key, { number, value: "9", day: "1970-01-01" }),
      { number, recorded: true },
    );
    // The same value again, however the store would spell it ("09" is 9), records nothing.
    for (const value of ["9", "09"])
      assert.deepStrictEqual(yield* Acts.recordNumber(key, { number, value, day: "1970-01-01" }), {
        number,
        recorded: false,
      });
    // Its history shows it came through her coding agent.
    assert.match(
      (yield* Acts.readNumbers(key, { number, from: "1970-01-01", to: "1970-01-01" })).values?.[0]
        ?.by ?? "",
      / \(coding agent\)$/,
    );
    const listed = (yield* Acts.readNumbers(key, {})).numbers ?? [];
    assert.deepInclude(
      listed.find((one) => one.key === "G-2"),
      { computed: true, value: null },
    );
    assert.strictEqual(
      yield* reason(Acts.readNumbers(key, { number: AvalonRecordKey.make("G-2") })),
      "not_allowed",
    );
  }).pipe(Effect.provide(withNumbers)),
);

it("Needs you through a key: no money aggregate, and no card about an entry it can't reach", () => {
  const card = (waitingId: string, question: string) => ({
    id: `waiting:${waitingId}`,
    late: false,
    item: {
      _tag: "waiting" as const,
      waiting: {
        waitingId: AvalonWaitingId.make(waitingId),
        orgId: AvalonOrgId.make("ambermill"),
        personId: AvalonPersonId.make("rhea"),
        chatId: AvalonChatId.make("chat"),
        messageId: null,
        widgetId: null,
        reason: "question" as const,
        createdAt: "1970-01-01T00:00:00.000Z",
        resolvedAt: null,
        resolution: null,
        question,
      },
    },
  });
  const rows = waitingRows(
    [
      { id: "money:overdue", late: true, item: { _tag: "money", invoices: 2 } },
      card("about-private", "Invented: chase INV-9?"),
      card("plain", "Invented: which day suits you?"),
    ],
    new Set(["INV-9"]),
    new Map([
      ["about-private", ["INV-9"]],
      ["plain", []],
    ]),
  );
  assert.deepStrictEqual(
    rows.map((row) => [row.what, row.text]),
    [["card", "Invented: which day suits you?"]],
  );
});

const reach: Readonly<Record<string, ReadonlyArray<string> | string>> = {
  "avalon.orgs.list":
    "not a person action (screens only: which companies this session belongs to; a key is one company)",
  "avalon.chats.subscribe": ["list_chats", "search"],
  "avalon.chats.createDirect": ["ask_agent"],
  "avalon.chats.withPerson":
    "not reached yet: direct chat with a teammate; ask_agent reaches Avalon Flow's agents only",
  "avalon.chats.mute": "not a person action (screens only: notification preference of a screen)",
  "avalon.chats.pin": "not a person action (screens only: screen ordering preference)",
  "avalon.chats.markUnread": "not a person action (screens only: the caller's own read mark)",
  "avalon.chats.clear": "stays in the app: 6 (deleting or archiving)",
  "avalon.chat.members": "not a person action (screens only: member list of an open chat)",
  "avalon.chat.pins": "not a person action (screens only: pinned sources in an open chat)",
  "avalon.chat.pin": "stays in the app: 1 (pinning a live card)",
  "avalon.chat.unpin": "stays in the app: 1 (unpinning a live card)",
  "avalon.chat.working": "not a person action (screens only: live 'agent is working' line)",
  "avalon.chat.stopAll": "stays in the app: 5 (running agent turns)",
  "avalon.chat.typing": "not a person action (screens only: live typing indicator)",
  "avalon.chat.subscribe": "not a person action (screens only: live chat stream)",
  "avalon.chat.history": ["read_chat", "get_agent_reply", "list_needs_you"],
  "avalon.messages.retry":
    "stays in the app: 1 (one failed reply line; ask_agent starts a fresh request)",
  "avalon.messages.send": ["ask_agent", "send_message"],
  "avalon.messages.markRead": "not a person action (screens only: read receipts)",
  "avalon.asks.get": ["read_chat", "list_needs_you"],
  "avalon.asks.dismissAll": "stays in the app: 1 (tapping a card)",
  "avalon.widgets.act": ["answer_card"],
  "avalon.taskCard.cancel": "stays in the app: 5 (running agent turns)",
  "avalon.taskCard.steer": "stays in the app: 5 (running agent turns)",
  "avalon.messages.react":
    "stays in the app: 1 (tapping a card) (a reaction is an answer to an agent's ask)",
  "avalon.groups.create": "stays in the app: 3 (people, roles, switches, invitations, removing)",
  "avalon.groups.setCompany": "stays in the app: 5 (host, company sections and settings)",
  "avalon.groups.addMember": "stays in the app: 3 (people, roles, switches, invitations, removing)",
  "avalon.groups.removeMember":
    "stays in the app: 3 (people, roles, switches, invitations, removing)",
  "avalon.groups.setLead": "stays in the app: 3 (people, roles, switches, invitations, removing)",
  "avalon.groups.rename": "stays in the app: 5 (host, company sections and settings)",
  "avalon.groups.delete": "stays in the app: 6 (deleting or archiving)",
  "avalon.budget.get": "not a person action (screens only: Settings → Company details daily limit)",
  "avalon.budget.set": "stays in the app: 5 (host, company sections and settings)",
  "avalon.org.get": "not a person action (screens only: company settings screen)",
  "avalon.org.pause": "stays in the app: 5 (host, company sections and settings)",
  "avalon.org.resume": "stays in the app: 5 (host, company sections and settings)",
  "avalon.lead.access.list": "stays in the app: 3 (people, roles, switches, invitations, removing)",
  "avalon.lead.access.grant":
    "stays in the app: 3 (people, roles, switches, invitations, removing)",
  "avalon.lead.access.revoke":
    "stays in the app: 3 (people, roles, switches, invitations, removing)",
  "avalon.reach.list": "stays in the app: 3 (people, roles, switches, invitations, removing)",
  "avalon.reach.set": "stays in the app: 3 (people, roles, switches, invitations, removing)",
  "avalon.leads.list": ["list_people"],
  "avalon.lead.update":
    "stays in the app: 5 (host, company sections and settings) (an agent's setup)",
  "avalon.lead.retire": "stays in the app: 6 (deleting or archiving)",
  "avalon.lead.restore": "stays in the app: 5 (agent setup)",
  "avalon.lead.page": "not a person action (screens only: an agent's page)",
  "avalon.lead.undoChange": "stays in the app: 5 (host, company sections and settings)",
  "avalon.lead.character.set": "stays in the app: 5 (host, company sections and settings)",
  "avalon.lead.instructions": "not a person action (screens only: an agent's page)",
  "avalon.lead.instructions.set": ["ask_agent"],
  "avalon.lead.instructions.appendLine": ["ask_agent"],
  "avalon.lead.pause": "stays in the app: 5 (host, company sections and settings)",
  "avalon.lead.resume": "stays in the app: 5 (host, company sections and settings)",
  "avalon.agents.defaults": "not a person action (screens only: Settings → Agents)",
  "avalon.agents.defaults.set": "stays in the app: 5 (host, company sections and settings)",
  "avalon.lead.interrupt": "stays in the app: 5 (running agent turns)",
  "avalon.lead.create":
    "stays in the app: 5 (host, company sections and settings) (adding an agent)",
  "avalon.triggers.getTimeZone": "not a person action (screens only: settings screen)",
  "avalon.triggers.setTimeZone": "stays in the app: 5 (host, company sections and settings)",
  "avalon.visuals.hosts.list": "not a person action (screens only: settings screen)",
  "avalon.visuals.hosts.allow": "stays in the app: 5 (host, company sections and settings)",
  "avalon.visuals.hosts.remove": "stays in the app: 5 (host, company sections and settings)",
  "avalon.visuals.seal.set": "stays in the app: 5 (host, company sections and settings)",
  "avalon.visuals.outside.load": "stays in the app: a person's own tap on a page they see",
  "avalon.ui.subscribe": "not a person action (screens only: a figure in a chat)",
  "avalon.ui.propose": "stays in the app: 1 (tapping a figure's control)",
  "avalon.ui.confirm": "stays in the app: 1 (tapping a card)",
  "avalon.ui.cancel": "stays in the app: 1 (tapping a card)",
  "avalon.levels.get": "not a person action (screens only: agent levels screen)",
  "avalon.levels.lower": "stays in the app: 5 (host, company sections and settings)",
  "avalon.levels.raise": "stays in the app: 5 (host, company sections and settings)",
  "avalon.memory.undo": ["undo_memory_change"],
  "avalon.memory.list": ["search_memory"],
  "avalon.memory.setVisibility": "stays in the app: 3 (access to memory)",
  "avalon.memory.confirmSuggestions": "stays in the app: 1 (tapping a card)",
  "avalon.memory.forget": "stays in the app: 6 (deleting or archiving)",
  "avalon.memory.restore":
    "not reached yet: forgetting ends the sharing approval and search_memory only reads current lines",
  "avalon.memory.readRules": "stays in the app: 5 (host, company sections and settings)",
  "avalon.memory.saveRules": "stays in the app: 5 (host, company sections and settings)",
  "avalon.memory.setTeamMemory": "stays in the app: 5 (host, company sections and settings)",
  "avalon.work.summary": "not a person action (screens only: Tasks screen counts)",
  "avalon.work.list": ["list_tasks", "list_my_tasks", "list_invoices", "list_entries"],
  "avalon.work.get": ["get_task", "open_invoice"],
  "avalon.work.looked": "stays in the app: a person opened the screen",
  "avalon.work.subscribe": "not a person action (screens only: live Tasks stream)",
  "avalon.work.create": ["create_task", "add_promise", "add_entry"],
  "avalon.work.assign": ["update_task"],
  "avalon.work.update": ["update_task", "set_task_state", "close_promise", "update_entry"],
  "avalon.work.tickStep": ["tick_task_step"],
  "avalon.work.chatPromises":
    "stays in the app: 3 (private promises belong only to the author of the message)",
  "avalon.work.changeChatPromise":
    "stays in the app: 3 (only the original author may correct a private promise)",
  "avalon.work.handBack": ["hand_task_back"],
  "avalon.work.nudge": ["nudge_task"],
  "avalon.work.handOver": ["hand_over_tasks"],
  "avalon.work.discuss": ["send_message", "read_chat"],
  "avalon.work.linkAdd": ["add_link"],
  "avalon.work.linkRemove": "stays in the app: 6 (deleting or archiving)",
  "avalon.work.projectNote": ["set_project_note"],
  "avalon.work.confirm": "stays in the app: 1 (tapping a card) (keeping an agent's suggestion)",
  "avalon.work.share":
    "stays in the app: 3 (people, roles, switches, invitations, removing) (sharing tasks with the team: who sees what)",
  "avalon.work.decline": "stays in the app: 1 (tapping a card) (declining an agent's suggestion)",
  "avalon.work.parties": ["find"],
  "avalon.work.party": ["open_client"],
  "avalon.work.projects": ["find"],
  "avalon.work.project": ["open_project"],
  "avalon.work.history": "not a person action (screens only: a client's history timeline)",
  "avalon.work.createParty": ["create_client"],
  "avalon.work.updateParty": ["update_client"],
  "avalon.work.createContact": ["update_client"],
  "avalon.work.updateContact": ["update_client"],
  "avalon.work.createProject": ["create_project"],
  "avalon.work.updateProject": ["update_project"],
  "avalon.work.projectPeople": "stays in the app: 3 (project membership and access)",
  "avalon.work.logTouch": ["log_contact"],
  "avalon.work.removeTouch": "stays in the app: 6 (deleting or archiving)",
  "avalon.work.deals": ["list_deals"],
  "avalon.work.deal": ["create_deal", "update_deal"],
  "avalon.work.createDeal": ["create_deal"],
  "avalon.work.createPartyWithDeal": ["create_client", "create_deal"],
  "avalon.work.updateDeal": ["update_deal"],
  "avalon.work.moveDeal": ["update_deal"],
  "avalon.work.dealStep": ["update_deal"],
  "avalon.work.dealStages": "not a person action (screens only: Settings → Deals)",
  "avalon.work.setDealStages": "stays in the app: 5 (host, company sections and settings)",
  "avalon.work.setDealQuietDays": "stays in the app: 5 (host, company sections and settings)",
  "avalon.import.check": "not reached yet: importing a file needs an uploaded file; not exposed",
  "avalon.import.apply": "not reached yet: importing a file; not exposed",
  "avalon.import.undo": "stays in the app: 6 (deleting or archiving)",
  "avalon.import.runs": "not a person action (screens only: import history screen)",
  "avalon.docs.get": ["read_doc"],
  "avalon.docs.history": "not a person action (screens only: a doc's version list)",
  "avalon.docs.diff": "not a person action (screens only: version comparison view)",
  "avalon.docs.restore": ["restore_doc_version"],
  "avalon.search": ["search", "find", "search_memory"],
  "avalon.docs.recipes": "not a person action (screens only: document recipe picker)",
  "avalon.docs.render":
    "not reached yet: making a document file from a recipe; agents do this (ask_agent)",
  "avalon.docs.undoRecipe": "not reached yet: undoing a recipe change; not exposed",
  "avalon.docs.label": "stays in the app: 3 (access to documents)",
  "avalon.docs.clearRecipeLabel": "stays in the app: 3 (access to documents)",
  "avalon.docs.labelRecipe": "stays in the app: 3 (access to documents)",
  "avalon.docs.setDefaultRecipe": "stays in the app: 5 (host, company sections and settings)",
  "avalon.docs.startWhatWeSell": "stays in the app: 5 (host, company sections and settings)",
  "avalon.docs.editSection": ["write_doc"],
  "avalon.docs.readers": "stays in the app: 3 (access to documents)",
  "avalon.docs.sendUp":
    "not reached yet: sending a draft doc up to an agent; ask_agent is the nearest",
  "avalon.files.list":
    "not reached yet: Files through a key comes with its agent tools, decided there",
  "avalon.files.get":
    "not reached yet: Files through a key comes with its agent tools, decided there",
  "avalon.files.search":
    "not reached yet: Files through a key comes with its agent tools, decided there",
  "avalon.files.makeFolder":
    "not reached yet: Files through a key comes with its agent tools, decided there",
  "avalon.files.upload":
    "not reached yet: Files through a key comes with its agent tools, decided there",
  "avalon.files.move":
    "not reached yet: Files through a key comes with its agent tools, decided there",
  "avalon.files.copy":
    "not reached yet: Files through a key comes with its agent tools, decided there",
  "avalon.files.rename":
    "not reached yet: Files through a key comes with its agent tools, decided there",
  "avalon.files.trash":
    "not reached yet: Files through a key comes with its agent tools, decided there",
  "avalon.files.restore":
    "not reached yet: Files through a key comes with its agent tools, decided there",
  "avalon.files.undo":
    "not reached yet: Files through a key comes with its agent tools, decided there",
  "avalon.files.bringBack":
    "not reached yet: Files through a key comes with its agent tools, decided there",
  "avalon.files.activity":
    "not reached yet: Files through a key comes with its agent tools, decided there",
  "avalon.files.subscribe": "not a person action (screens only: live Files stream)",
  "avalon.files.chips":
    "not a person action (screens only: drawing a mentioned file for its reader)",
  "avalon.files.reach":
    "not a person action (screens only: who can't open a file before sending it)",
  "avalon.files.emptyTrash": "stays in the app: 6 (deleting or archiving)",
  "avalon.files.setAudience": "stays in the app: 3 (access to documents)",
  "avalon.files.label": "stays in the app: 3 (access to documents)",
  "avalon.files.check": "stays in the app: 5 (host, company sections and settings)",
  "avalon.scheduled.list": "not a person action (screens only: Scheduled list)",
  "avalon.scheduled.get": "not a person action (screens only: Scheduled detail)",
  "avalon.scheduled.pause": "stays in the app: 5 (pausing a scheduled item)",
  "avalon.scheduled.resume": "stays in the app: 5 (resuming a scheduled item)",
  "avalon.scheduled.delete": "stays in the app: 6 (deleting or archiving)",
  "avalon.scheduled.runNow": "stays in the app: 5 (running a scheduled item now)",
  "avalon.scheduled.edit": "stays in the app: 5 (editing a scheduled item)",
  "avalon.work.lists": ["list_lists"],
  "avalon.work.updateList":
    "stays in the app: 5 (host, company sections and settings) (a list's definition)",
  "avalon.work.defineList":
    "stays in the app: 5 (host, company sections and settings) (a new list's definition)",
  "avalon.work.dates": "not a person action (screens only: Money dates screen)",
  "avalon.work.money": ["money_summary"],
  "avalon.work.cash":
    "not reached yet: statement and bank alert balances have no per-entry breakdown that can exclude private transactions",
  "avalon.money.subscribe": "not a person action (screens only: live Money stream)",
  "avalon.work.outlook":
    "not reached yet: runway includes the same unfilterable statement balances as cash and uses them in its figures",
  "avalon.work.budgets": ["budgets"],
  "avalon.work.setBudget": "stays in the app: 5 (host, company sections and settings)",
  "avalon.work.entryLines": ["open_invoice"],
  "avalon.work.invoiceFromQuote":
    "not reached yet: its unnumbered draft adds a backlink to the quote and writes to its money-list history",
  "avalon.work.newInvoice": ["draft_invoice"],
  "avalon.work.newExpense": "stays in the app: 2 (money)",
  "avalon.work.matchPartner":
    "not reached yet: matching an import's partner to a person; not exposed",
  "avalon.work.recordPayment": "stays in the app: 2 (money or mail leaving, money paid/received)",
  "avalon.work.voidPayment": "stays in the app: 2 (money or mail leaving, money paid/received)",
  "avalon.work.undoCreditPayment":
    "stays in the app: 2 (money or mail leaving, money paid/received)",
  "avalon.work.unapplyCredit": "stays in the app: 2 (money or mail leaving, money paid/received)",
  "avalon.work.draftCreditNote":
    "not reached yet: drafting a credit note on an invoice; not exposed",
  "avalon.work.files": "not a person action (screens only: file picker for a form)",
  "avalon.work.companyProfile": "not a person action (screens only: Settings → Company)",
  "avalon.work.exportLink":
    "stays in the app: 2 (money or mail leaving, money paid/received) (data leaving as a download)",
  "avalon.work.setCompanyProfile": "stays in the app: 5 (host, company sections and settings)",
  "avalon.work.answerCountryCard":
    "stays in the app: 5 (company country is an owner-level setting)",
  "avalon.shell.set": "stays in the app: 5 (host, company sections and settings)",
  "avalon.work.issue":
    "stays in the app: 2 (money or mail leaving, money paid/received) (numbering and issuing)",
  "avalon.work.nextNumber": "not a person action (screens only: next number preview)",
  "avalon.work.void": "stays in the app: 6 (deleting or archiving)",
  "avalon.work.unvoid": "stays in the app: 2 (money state)",
  "avalon.work.receipts": "not a person action (screens only: receipts list)",
  "avalon.work.makeReceipt": "stays in the app: 2 (money or mail leaving, money paid/received)",
  "avalon.work.statementUnlock":
    "stays in the app: 4 (connections, sign-ins, keys) (statement passwords)",
  "avalon.work.statementForgetPassword": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.work.statementApply":
    "stays in the app: 2 (money or mail leaving, money paid/received) (recording bank money)",
  "avalon.work.statementUndo": "stays in the app: 6 (deleting or archiving)",
  "avalon.work.statementReread": "not reached yet: rereading a statement; not exposed",
  "avalon.work.statementSelect": "not a person action (screens only: statement row selection)",
  "avalon.work.statementRows": "not a person action (screens only: statement rows view)",
  "avalon.work.statementPasswords": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.work.statementForgetAccount": "stays in the app: 6 (deleting or archiving)",
  "avalon.bills.add": "stays in the app: 2 (money)",
  "avalon.bills.list": "not a person action (screens only: Money bills list)",
  "avalon.bills.keepRead": "stays in the app: 2 (money)",
  "avalon.bills.addAnyway": "stays in the app: 2 (money)",
  "avalon.bills.keepEntered": "stays in the app: 2 (money)",
  "avalon.bills.dismiss": "stays in the app: 6 (deleting or archiving)",
  "avalon.bills.readAgain": "not reached yet: reading bills again; not exposed",
  "avalon.push.registerDevice": "not a person action (screens only: this device's notifications)",
  "avalon.push.unregisterDevice": "not a person action (screens only: this device's notifications)",
  "avalon.push.desktopNotices": "not a person action (screens only: notification stream)",
  "avalon.push.watch": "not a person action (screens only: notification stream)",
  "avalon.people.listInvites":
    "stays in the app: 3 (people, roles, switches, invitations, removing)",
  "avalon.people.revokeInvite":
    "stays in the app: 3 (people, roles, switches, invitations, removing)",
  "avalon.people.list": ["list_people"],
  "avalon.people.createInvite":
    "stays in the app: 3 (people, roles, switches, invitations, removing)",
  "avalon.people.listDevices": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.people.revokeDevice": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.people.letDeviceBackIn": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.people.linkDevice": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.people.recoveryCode": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.people.makeRecoveryCode": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.people.removeRecoveryCode": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.people.removeAccess":
    "stays in the app: 3 (people, roles, switches, invitations, removing)",
  "avalon.people.setGithubLogin": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.people.setAccess": "stays in the app: 3 (people, roles, switches, invitations, removing)",
  "avalon.people.setPlaces": "stays in the app: 3 (people, roles, switches, invitations, removing)",
  "avalon.handovers.give": "stays in the app: 3 (people, roles, switches, invitations, removing)",
  "avalon.handovers.takeBack":
    "stays in the app: 3 (people, roles, switches, invitations, removing)",
  "avalon.scopes.transfer": "stays in the app: 3 (people, roles, switches, invitations, removing)",
  "avalon.access.me": "not a person action (screens only: what the signed-in screen may show)",
  "avalon.tasksKeys.issue": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.tasksKeys.list": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.tasksKeys.revoke": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.refreshes.subscribe": "not a person action (screens only: live refresh stream)",
  "avalon.pulse.read": ["list_waiting"],
  "avalon.pulse.subscribe": "not a person action (screens only: live Pulse stream)",
  "avalon.pulse.handle": "stays in the app: 1 (tapping a card) (marking a Pulse item handled)",
  "avalon.pulse.aside": "stays in the app: 1 (tapping a card) (setting a Pulse item aside)",
  "avalon.open.subscribe": "not a person action (screens only: live Needs you stream)",
  "avalon.bankSenders.list": "not a person action (screens only: Settings → Bank alert addresses)",
  "avalon.bankSenders.add": "stays in the app: 5 (host, company sections and settings)",
  "avalon.bankSenders.remove": "stays in the app: 5 (host, company sections and settings)",
  "avalon.bankSenders.approve": "stays in the app: 5 (host, company sections and settings)",
  "avalon.bankSenders.decline": "stays in the app: 5 (host, company sections and settings)",
  "avalon.billSenders.list": "not a person action (screens only: Settings → Billing senders)",
  "avalon.billSenders.approve": "stays in the app: 5 (host, company sections and settings)",
  "avalon.billSenders.decline": "stays in the app: 5 (host, company sections and settings)",
  "avalon.billSenders.remove": "stays in the app: 5 (host, company sections and settings)",
  "avalon.billSenders.add": "stays in the app: 5 (host, company sections and settings)",
  "avalon.billSenders.readSince": "stays in the app: 5 (host, company sections and settings)",
  "avalon.host.cacheDaily": "not a person action (owner-only Usage read)",
  "avalon.host.status": "not a person action (screens only: host screen)",
  "avalon.host.statusList": "not a person action (owner-only host status read)",
  "avalon.host.restartHandled": "stays in the app: 5 (host, company sections and settings)",
  "avalon.host.freeSpace": "stays in the app: 5 (host, company sections and settings)",
  "avalon.host.backUpNow": "stays in the app: 5 (host, company sections and settings)",
  "avalon.host.retry": "stays in the app: 5 (host, company sections and settings)",
  "avalon.goals.list": "not a person action (screens only: goals screen)",
  "avalon.goals.save": ["save_goal"],
  "avalon.checkIns.list": "not a person action (screens only: Settings → Check-ins)",
  "avalon.checkIns.save": "stays in the app: 5 (host, company sections and settings)",
  "avalon.checkIns.act": "stays in the app: 1 (tapping a card)",
  "avalon.briefs.list": "not a person action (screens only: Settings → Briefs)",
  "avalon.briefs.save": "stays in the app: 5 (host, company sections and settings)",
  "avalon.people.setOwnerName":
    "stays in the app: 3 (people, roles, switches, invitations, removing)",
  "avalon.refreshes.announce": "not a person action (screens only: screen refresh announcement)",
  "avalon.people.profiles": ["list_people"],
  "avalon.people.updateProfile":
    "stays in the app: 3 (people, roles, switches, invitations, removing) (a person's profile)",
  "avalon.org.setTeamAgent": "stays in the app: 3 (people, roles, switches, invitations, removing)",
  "avalon.connections.list": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.get": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.add": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.setKey": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.refreshTools": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.setToolModes": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.setToolAudience": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.setTeammatesAllowed": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.acceptToolChanges": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.update": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.setReach": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.remove": "stays in the app: 4 (connections, sign-ins, keys) / 6",
  "avalon.mailRules.create": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.mailRules.pause": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.mailRules.setLimit": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.mailRules.update": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.mailRules.resume": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.mailRules.remove": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.mailRules.list": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.mailRules.history": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.mailRules.preview": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.mailRules.runNow": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.calls": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.signInStart": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.signInFinish": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.setSignInClient": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.setSendFrom": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.sendEdited":
    "stays in the app: 2 (money or mail leaving, money paid/received) (sending mail)",
  "avalon.connections.saveEdited": "stays in the app: 1 (tapping a card) (editing a send card)",
  "avalon.connections.mine": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.mineSignInStart": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.mineSignInFinish": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.mineCalendar":
    "not a person action (screens only: calendar events beside Dates)",
  "avalon.connections.mineRemove": "stays in the app: 4 (connections, sign-ins, keys) / 6",
  "avalon.connections.moveMailbox": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.mineAdd": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.connections.mineSetKey": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.github.connect.status": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.github.connect.start": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.github.connect.cancel": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.github.disconnect": "stays in the app: 4 (connections, sign-ins, keys) / 6",
  "avalon.github.repos": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.github.repos.set": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.github.app.repos.set": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.github.guard.set": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.github.app.create": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.github.app.disconnect": "stays in the app: 4 (connections, sign-ins, keys) / 6",
  "avalon.github.app.hook.allow": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.github.app.look": "stays in the app: 4 (connections, sign-ins, keys)",
  "avalon.media.issueUrl":
    "not a person action (screens only: signed own-server URL for outside media and site icons)",
  "avalon.push.reconcile": "not a person action (screens only: refresh device push state)",
  "avalon.companySettings.get": "stays in the app: 5 (host, company sections and settings)",
  "avalon.companySettings.set": "stays in the app: 5 (host, company sections and settings)",
  "avalon.app.requirement":
    "not a person action (screens only: whether this phone app is new enough)",
  "kin.app.requirement": "not a person action (an old phone app asks it, and is told to update)",
  "kin.orgs.list": "not a person action (an old phone app asks it, and is told to update)",
  "avalon.app.builds": "not a person action (screens only: which phone apps are in use)",
  "avalon.app.help": "not a person action (screens only: the host's support contact and build)",
  "avalon.spaces.setBar": "stays in the app: a phone navigation preference, like pinning a chat",
  "avalon.spaces.list": "not a person action (screens only: the spaces in the dock)",
  "avalon.spaces.subscribe": "not a person action (screens only: live space stream)",
  "avalon.spaces.rows": "not a person action (screens only: paged rows for a space block)",
  "avalon.spaces.shape":
    "not a person action (screens only: a person's own layout; their agent shapes it in chat)",
  "avalon.spaces.childRows": "stays in the app: a person opens or changes a linked entry",
  "avalon.spaces.childMutate": "stays in the app: a person opens or changes a linked entry",
  "avalon.spaces.proposeAction": "stays in the app: a person starts the register action",
  "avalon.spaces.confirmAction": "stays in the app: only the proposer can confirm a held action",
  "avalon.spaces.cancelAction": "stays in the app: only the proposer can cancel a held action",
  "avalon.spaces.change":
    "not a person action (screens only: a space's forms; keys use create_client, update_client and update_deal)",
};

/** Tools with no Avalon RPC behind them: Numbers left the apps, so people use them through an agent. */
const withoutRpc: Readonly<Record<string, string>> = {
  read_numbers: "a person reads watched numbers through their agent",
  record_number: "a person records a number's value through their agent",
};

it("the reach table covers every Avalon RPC and names exactly the coding agent tools", () => {
  assert.sameMembers(
    Object.keys(reach),
    AvalonRpcs.map((rpc) => rpc._tag),
  );
  const tools = [
    ...Object.values(reach).flatMap((entry) => (typeof entry === "string" ? [] : entry)),
    ...Object.keys(withoutRpc),
  ];
  assert.sameMembers([...new Set(tools)], TASKS_KEY_TOOLS);
});
