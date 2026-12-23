// oxlint-disable effecttsgo/node-builtin-import -- temp folder for the Files catalogue fixture.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import {
  AVALON_ASK_BLOCKS_VERSION,
  AVALON_CHOICE_UNDO_ACTION,
  decodeAvalonAskBlocks,
  AvalonChoiceCardState,
  AvalonChatError,
  AvalonMessageId,
  type AvalonWidget,
  AvalonWidgetId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonFiles, make as makeFiles } from "../files/AvalonFiles.ts";
import * as SpaceRecords from "../spaceEngine/service/SpaceRecords.ts";
import { actCardVia } from "../spaceEngine/build/actCard.ts";
import { AvalonRecords } from "../work/AvalonRecords.ts";
import * as BlobStore from "../storage/BlobStore.ts";
import * as Bills from "../bills/bills.ts";
import { AvalonConnections } from "../connections/ConnectionsService.ts";
import { toolAdmitted } from "../lead/SharedTools.ts";
import { DAY_MS } from "../durations.ts";
import { recordReceipt } from "../gendocs/receipts.ts";
import {
  arjun,
  at,
  askTurn,
  agentId,
  groupId,
  layer,
  meera,
  orgId,
  rhea,
  seed,
  started,
  zoya,
} from "../questions/AvalonAsks.testkit.ts";
import { defineList, listDef, presetDefinition, proposalFor, propose } from "../work/registers.ts";
import { drawPayment } from "../work/statements/creditPayment.ts";
import { approveFixtureAlertSender } from "../work/statements/bankAlerts.testkit.ts";
import { ensureBankList } from "../work/statements/bankList.ts";
import { recordOwedExpense } from "../work/owedExpense.ts";
import {
  CATALOGUE,
  type PrepareCtx,
  type TapCtx,
  define,
  drawOf,
  prepare,
  runTap,
} from "./actionCatalogue.ts";
import { askQuestion, askRecipient, inAskTurn } from "../questions/askTool.ts";
import {
  ASK_ACTIONS,
  type ActionName,
  type CardPlan,
  AVALON_CARD_ACTIONS,
  type OwedExpensePlan,
  planFor,
} from "./cardPlans.ts";

const tidewater = Effect.updateService(AvalonIdentity, (identity) => ({
  ...identity,
  owner: rhea,
}));
const withFiles = Layer.effect(
  AvalonFiles,
  Effect.gen(function* () {
    const root = yield* Effect.acquireRelease(
      Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-cat-files-"))),
      (dir) => Effect.promise(() => NodeFS.promises.rm(dir, { recursive: true, force: true })),
    );
    return yield* makeFiles({
      stateDir: root,
      attachmentsDir: NodePath.join(root, "attachments"),
    }).pipe(Effect.provide(BlobStore.layer(BlobStore.hostBlobsDir(root))));
  }),
);

/** A suggestion's tap reaches Connections only to resume one, which no fixture does. */
const withConnections = SpaceRecords.layer.pipe(
  Layer.provideMerge(
    withFiles.pipe(Layer.provideMerge(Layer.merge(layer, Layer.mock(AvalonConnections)({})))),
  ),
);

type Env = Effect.Success<ReturnType<typeof seed>> & {
  readonly lead: Effect.Success<ReturnType<typeof askTurn>>;
};
const fixtureOf = (name: ActionName) =>
  Object.hasOwn(FIXTURES, name) ? FIXTURES[name] : undefined;

const writer = {
  actor: { _tag: "person", personId: rhea.personId },
  askedBy: rhea.personId,
  via: "owner",
} as const;
const system = { actor: { _tag: "system" }, via: "import" } as const;
const owner = { _tag: "person", personId: rhea.personId } as const;
const INR = (rupees: number) => ({ minor: rupees * 100, currency: "INR" });

const widgetIn = (env: Env, id: string): AvalonWidget => ({
  orgId,
  chatId: env.direct.chatId,
  widgetId: AvalonWidgetId.make(id),
  messageId: AvalonMessageId.make(`${id}-message`),
  widgetClass: "native",
  type: "choice",
  revision: 1,
  state: {},
  source: null,
  feed: null,
  awaiting: [],
  pinnedAt: null,
  closedAt: null,
  updatedAt: at,
});

const agentCtx = (env: Env) =>
  drawOf(env.lead).pipe(
    Effect.map((drawn): PrepareCtx => ({
      by: "agent",
      lead: env.lead,
      turn: { drawn, teammates: [] },
      live: env.lead,
    })),
  );

const notes = (env: Env, key: string, text: string) =>
  env.records.update(orgId, writer, key, { notes: text }).pipe(Effect.asVoid);

const invoicesList = Effect.gen(function* () {
  if ((yield* listDef(orgId, "invoices")) === undefined)
    yield* defineList(orgId, yield* proposalFor(orgId, { template: "invoices" }), started);
});

const CLIENTS: Record<string, string> = {
  "INV/26-27/031": "Juniper Cold Chain",
  "INV/26-27/032": "Meridian Reefers",
  "INV/26-27/033": "Harbor Ice Works",
  "INV/26-27/034": "Saltmarsh Foods",
};

/** A client with an issued invoice of `rupees`, numbered as printed. */
const issuedInvoice = Effect.fn("test.issuedInvoice")(function* (
  env: Env,
  number: string,
  rupees: number,
) {
  const { row: client } = yield* env.records.create(orgId, writer, {
    list: "clients",
    title: CLIENTS[number] ?? `Client ${number}`,
    owner,
    originKey: `client-${number}`,
  });
  const { row } = yield* env.records.create(orgId, writer, {
    list: "invoices",
    title: `Cold storage ${number}`,
    owner,
    partyId: client.recordId,
    amount: INR(rupees),
    originKey: `invoice-${number}`,
  });
  yield* env.sql`UPDATE avalon_records SET state = 'waiting', date_at = ${started - 10 * DAY_MS},
    fields_json = json_set(fields_json, '$.number', ${number})
    WHERE org_id = ${orgId} AND record_id = ${row.recordId}`;
  return { client, invoice: (yield* env.records.get(orgId, row.key))! };
});

const expensesList = (env: Env) =>
  env.sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in,
      created_at, definition_json)
    VALUES (${orgId}, 'expenses', 'Expenses', 'EXP', 0, 0, ${JSON.stringify(presetDefinition("expenses", "INR"))})
    ON CONFLICT DO NOTHING`;

const debit = Effect.fn("test.debit")(function* (
  env: Env,
  title: string,
  rupees: number,
  reference: string,
) {
  const bank = yield* ensureBankList(orgId, started);
  const { row } = yield* env.records.create(orgId, system, {
    list: bank.id,
    title,
    owner,
    amount: INR(rupees),
    dateAt: started - DAY_MS,
    fields: { direction: "debit", reference, account: "Invented Bank 0001" },
    originKey: reference,
  });
  return row;
});

/** Zoya paid `rupees` from her own card; a debit of the same repays her. */
const repayment = Effect.fn("test.repayment")(function* (env: Env, rupees: number, tag: string) {
  yield* expensesList(env);
  const { row: expense } = yield* env.records.create(orgId, writer, {
    list: "expenses",
    title: `Pallet hire ${tag}`,
    owner,
    amount: INR(rupees),
    dateAt: started - 7 * DAY_MS,
    fields: { fundedBy: "person:zoya" },
    originKey: `expense-${tag}`,
  });
  yield* env.sql`UPDATE avalon_records SET state = 'done'
    WHERE org_id = ${orgId} AND record_id = ${expense.recordId}`;
  const bank = yield* debit(env, "UPI/Zoya/reimb", rupees, `reimb-${tag}`);
  return { expense, bank };
});

const target = (input: string) => ({ target: input });
const stateOf = (env: Env, key: string) =>
  env.records.get(orgId, key).pipe(Effect.map((row) => [row?.state, row?.confirmed]));

const task = (kind: "done" | "drop") =>
  Effect.fn("test.task")(function* (env: Env) {
    const { row } = yield* env.records.create(orgId, writer, {
      list: "work",
      title: `Book the reefer truck (${kind})`,
      owner,
      originKey: `task-${kind}`,
    });
    const ctx = yield* agentCtx(env);
    return {
      ready: { input: target(row.key), ctx },
      change: notes(env, row.key, "Asked the depot."),
      again: notes(env, row.key, "").pipe(Effect.as({ input: target(row.key), ctx })),
      witness: stateOf(env, row.key),
    };
  });

/** The host seals Avalon's own cards' plans: it hands each one in whole. */
const hostCtx: PrepareCtx = { by: "host", orgId };

/** A milestone due in two days whose one open task is due in five: Avalon's card proposes its day. */
const milestoneDue = Effect.fn("test.milestoneDue")(function* (
  env: Env,
  kind: "move_due" | "keep_due",
) {
  const from = started + 2 * DAY_MS;
  const to = started + 5 * DAY_MS;
  const { row: project } = yield* env.records.create(orgId, writer, {
    list: "projects",
    title: `Pilot ${kind} project`,
    owner,
    originKey: `project-${kind}`,
  });
  const { row: milestone } = yield* env.records.create(orgId, writer, {
    list: "milestones",
    title: `Pilot ${kind}`,
    owner,
    projectId: project.recordId,
    dueAt: from,
    originKey: `milestone-${kind}`,
  });
  const { row: task } = yield* env.records.create(orgId, writer, {
    list: "work",
    title: `Load test ${kind}`,
    owner,
    projectId: project.recordId,
    dueAt: to,
    originKey: `task-${kind}`,
  });
  yield* env.sql`UPDATE avalon_records
    SET fields_json = json_set(fields_json, '$.milestone', ${milestone.key})
    WHERE org_id = ${orgId} AND record_id = ${task.recordId}`;
  const input = Effect.map(env.records.get(orgId, milestone.key), (now) => ({
    plan: {
      kind,
      factKey: `milestone_at_risk:${milestone.key}:due=${from}`,
      round: 0,
      personId: meera.personId,
      personName: "Meera",
      agentId: env.lead.agentId,
      recordId: milestone.recordId,
      key: milestone.key,
      title: milestone.title,
      rev: now!.rev,
      from,
      to,
      fromDay: "Sun 29 Nov",
      toDay: "Wed 2 Dec",
    },
  }));
  const dueAt = (at: number) => env.records.update(orgId, writer, milestone.key, { dueAt: at });
  return {
    ready: { input: yield* input, ctx: hostCtx },
    change: dueAt(from + DAY_MS),
    again: Effect.andThen(dueAt(from), input).pipe(
      Effect.map((one) => ({ input: one, ctx: hostCtx })),
    ),
    witness:
      kind === "move_due"
        ? env.records.get(orgId, milestone.key).pipe(Effect.map((one) => one?.dueAt))
        : env.sql`SELECT handled_by_id, handled_note FROM avalon_pulse_facts
            WHERE org_id = ${orgId} AND fact_key LIKE ${`milestone_%:${milestone.key}:%`}`,
  };
});

const bankAlert = (kind: "bank_alert_record" | "bank_alert_dismiss") =>
  Effect.fn("test.bankAlert")(function* (env: Env) {
    const alertId = kind;
    if (kind === "bank_alert_record") yield* approveFixtureAlertSender(orgId, rhea.personId);
    const input = {
      plan:
        kind === "bank_alert_dismiss"
          ? { kind, alertId }
          : {
              kind,
              alertId,
              address: "alerts@harborbank.example",
              bankName: "Harbor Bank",
              alert: {
                direction: "debit",
                amountMinor: 125000,
                currency: "INR",
                account: "4821",
                date: "2026-11-16",
                reference: "INV123456",
                counterparty: null,
                balanceMinor: null,
                sentAt: started,
              },
            },
    };
    yield* env.sql`INSERT INTO avalon_bank_alerts (org_id, alert_id, connection_id, thread_id, outcome, seen_at)
        VALUES (${orgId}, ${alertId}, 'box', 'thread', ${kind === "bank_alert_record" ? "unverified" : "unparsed"}, ${started})`;
    const mark = (
      value: string | null,
    ) => env.sql`UPDATE avalon_bank_alerts SET reference = ${value}
      WHERE org_id = ${orgId} AND alert_id = ${alertId}`;
    const ready = { input, ctx: hostCtx };
    return {
      ready,
      change: mark("dismissed"),
      again: mark(null).pipe(Effect.as(ready)),
      witness: env.sql`SELECT outcome, reference FROM avalon_bank_alerts WHERE org_id = ${orgId} AND alert_id = ${alertId}`,
    };
  });

/** Avalon's own cards' actions, each sealed by the host from its card's record. */
const AVALON_CARD_FIXTURES = {
  "money.bank_alert_record": bankAlert("bank_alert_record"),
  "money.bank_alert_dismiss": bankAlert("bank_alert_dismiss"),
  "bills.duplicate": Effect.fn("test.duplicate")(function* (env: Env) {
    const { card, next } = yield* possibleBill(env);
    const sealed = yield* planFor({
      orgId,
      chatId: env.direct.chatId,
      widgetId: card.widgetId,
      optionId: "option-1",
    });
    const input = { plan: sealed!.plan! };
    const change = (at: number | null) => env.sql`UPDATE avalon_bill_reads SET dismissed_at = ${at}
      WHERE org_id = ${orgId} AND sha256 = ${next}`;
    return {
      ready: { input, ctx: hostCtx },
      change: change(started),
      again: change(null).pipe(Effect.as({ input, ctx: hostCtx })),
      witness: env.sql`SELECT dismissed_at FROM avalon_bill_reads WHERE org_id = ${orgId} AND sha256 = ${next}`,
    };
  }),
  "bills.sender": Effect.fn("test.billSender")(function* (env: Env) {
    const address = "bills@inkspot.example";
    const sender = (state: string, widgetId: string | null) =>
      env.sql`INSERT INTO avalon_bill_senders (org_id, address, state, widget_id, seen_count,
          first_seen_at, last_seen_at, created_at)
        VALUES (${orgId}, ${address}, ${state}, ${widgetId}, 1, ${started}, ${started}, ${started})
        ON CONFLICT (org_id, address) DO UPDATE SET state = excluded.state,
          widget_id = excluded.widget_id`;
    yield* sender("candidate", null);
    const input = {
      plan: { kind: "bill_sender" as const, address, state: "approved" as const },
    };
    return {
      ready: { input, ctx: hostCtx },
      change: sender("declined", null),
      again: sender("candidate", "run-bills.sender").pipe(Effect.as({ input, ctx: hostCtx })),
      witness: env.sql`SELECT state FROM avalon_bill_senders WHERE org_id = ${orgId}`,
    };
  }),
  "people.leaver": Effect.fn("test.leaver")(function* (env: Env) {
    const { row: client } = yield* env.records.create(orgId, writer, {
      list: "clients",
      title: "Bluefin Cold Stores",
      owner: { _tag: "person", personId: arjun.personId },
      originKey: "arjun-client",
    });
    yield* env.sql`UPDATE avalon_records SET category = 'client', state = 'open'
      WHERE org_id = ${orgId} AND record_id = ${client.recordId}`;
    const removedAt = started - DAY_MS;
    const gone = (at: number | null) =>
      env.sql`UPDATE avalon_people SET removed_at = ${at}
        WHERE org_id = ${orgId} AND person_id = ${arjun.personId}`;
    yield* gone(removedAt);
    const input = {
      plan: {
        kind: "leaver" as const,
        personId: arjun.personId,
        personName: "Arjun",
        removedAt,
        to: { personId: meera.personId, name: "Meera" },
      },
    };
    return {
      ready: { input, ctx: hostCtx },
      change: gone(null),
      again: gone(removedAt).pipe(Effect.as({ input, ctx: hostCtx })),
      witness: env.records.get(orgId, client.key).pipe(Effect.map((row) => row?.ownerId)),
    };
  }),
  "files.filing": Effect.fn("test.filing")(function* (env: Env) {
    yield* env.sql`DELETE FROM avalon_handovers WHERE org_id = ${orgId} AND thing = 'files'`;
    const files = yield* AvalonFiles;
    const unfiled = (yield* files.list(orgId, { _tag: "system" }, {})).items.find(
      (item) => item.kind === "folder" && item.name === "Unfiled",
    )!;
    const folderId = yield* files.newFolderId(orgId);
    const changes = [{ op: "make" as const, parentId: unfiled.id, name: "Filed", id: folderId }];
    const actor = {
      _tag: "agent" as const,
      agentId: env.lead.agentId,
      wakeupId: env.lead.wakeupId,
      people: [rhea.personId],
    };
    const draw = () =>
      files.filing(orgId, actor, rhea.personId, changes).pipe(
        Effect.map(({ seal }) => ({
          input: {
            plan: {
              kind: "filing" as const,
              agentId: env.lead.agentId,
              wakeupId: env.lead.wakeupId,
              people: [rhea.personId],
              changes,
              seal,
              apply: true,
            },
          },
          ctx: hostCtx,
        })),
      );
    const ready = yield* draw();
    return {
      ready,
      change: env.sql`UPDATE avalon_files SET name = 'Inbox'
        WHERE org_id = ${orgId} AND file_id = ${unfiled.id}`.pipe(Effect.asVoid),
      again: draw(),
      witness: env.sql`SELECT file_id FROM avalon_files WHERE org_id = ${orgId} AND file_id = ${folderId}`,
    };
  }),
  "people.handover": Effect.fn("test.handover")(function* (env: Env) {
    yield* env.sql`DELETE FROM avalon_handovers WHERE org_id = ${orgId}`;
    const away = (at: number | null) =>
      env.sql`UPDATE avalon_people SET removed_at = ${at}
        WHERE org_id = ${orgId} AND person_id = ${zoya.personId}`;
    const input = {
      plan: {
        kind: "handover" as const,
        give: true,
        personId: zoya.personId,
        personName: "Zoya",
        // No other card's tapper reads files, so Zoya keeping it changes no later entry.
        thing: "files" as const,
        thingName: "files",
      },
    };
    return {
      ready: { input, ctx: hostCtx },
      change: away(started),
      again: away(null).pipe(Effect.as({ input, ctx: hostCtx })),
      witness: env.sql`SELECT thing, given_by FROM avalon_handovers
        WHERE org_id = ${orgId} AND person_id = ${zoya.personId}`,
    };
  }),
  "relay.send": (env: Env) => {
    const plan = {
      kind: "relay_send" as const,
      send: true,
      agentId: env.lead.agentId,
      wakeupId: env.lead.wakeupId,
      asker: meera.personId,
      to: { personId: zoya.personId, name: "Zoya" },
      chatId: env.direct.chatId,
      messageId: "relay-card-test",
      body: "Send the revised pilot quote today.",
      relay: { personId: meera.personId, personName: "Meera" },
    };
    const key = "relay:card:relay-card-test";
    const input = { plan };
    return Effect.succeed({
      ready: { input, ctx: hostCtx },
      change: env.sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
        VALUES (${orgId}, ${plan.wakeupId}, ${key}, 'declined')`,
      again:
        env.sql`DELETE FROM avalon_lead_tool_calls WHERE org_id = ${orgId} AND call_key = ${key}`.pipe(
          Effect.as({ input, ctx: hostCtx }),
        ),
      witness: env.sql`SELECT request_hash FROM avalon_lead_tool_calls
        WHERE org_id = ${orgId} AND call_key = ${key}`,
    });
  },
  "facts.waited": Effect.fn("test.waited")(function* (env: Env) {
    const { row } = yield* env.records.create(orgId, writer, {
      list: "work",
      title: "Revised pilot quote",
      owner: { _tag: "person", personId: zoya.personId },
      originKey: "waited-quote",
    });
    const waits = env.records.update(orgId, writer, row.key, {
      state: "waiting",
      waitingOn: { _tag: "person", personId: meera.personId },
    });
    yield* waits;
    const input = Effect.map(env.records.get(orgId, row.key), (now) => ({
      plan: {
        kind: "waited_answer" as const,
        answer: "done" as const,
        factKey: `waiting_long:${row.key}`,
        round: 0,
        personId: meera.personId,
        personName: "Meera",
        agentId: env.lead.agentId,
        recordId: row.recordId,
        key: row.key,
        title: row.title,
        rev: now!.rev,
        holder: { personId: zoya.personId, name: "Zoya" },
        until: null,
        day: null,
      },
    }));
    return {
      ready: { input: yield* input, ctx: hostCtx },
      change: env.records.update(orgId, writer, row.key, { state: "open" }),
      again: Effect.andThen(waits, input).pipe(Effect.map((one) => ({ input: one, ctx: hostCtx }))),
      witness: env.records.get(orgId, row.key).pipe(Effect.map((one) => one?.state)),
    };
  }),
  "facts.move_due": (env: Env) => milestoneDue(env, "move_due"),
  "facts.keep_due": (env: Env) => milestoneDue(env, "keep_due"),
};

/**
 * One entry's records, by its name: drawn as offered (`ready`), changed under the card (`change`),
 * then restored and offered again (`again`); `witness` is what a run changes.
 */
/** A company mailbox's proposal waiting on its card, as `AvalonConnections.askFor` stores it. */
const mailFixture = Effect.fn("test.mailFixture")(function* (env: Env, name: ActionName) {
  const askId = `ask_${name.replace(".", "_")}`;
  const read = name === "mail.read";
  yield* env.sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind,
      url_host, auth, reach, state, created_at, updated_at)
    VALUES (${orgId}, 'juniper-mail', 'google', 'Gmail', 'builtin', '', 'oauth', 'closed',
      'active', ${started}, ${started})
    ON CONFLICT DO NOTHING`;
  yield* env.sql`INSERT INTO avalon_connection_asks (org_id, ask_id, connection_id, tool_name,
      pin_digest, payload_json, agent_id, wakeup_id, chat_id, widget_id, proposed_at)
    VALUES (${orgId}, ${askId}, 'juniper-mail', ${read ? "mail_search" : "mail_send"}, 'pin',
      ${read ? JSON.stringify({ _tag: "call", mailboxPerson: meera.personId, args: { query: "venue" } }) : "{}"}, ${env.lead.agentId},
      ${env.lead.wakeupId}, ${env.direct.chatId}, ${`guard-${name}`}, ${started})`;
  const ctx: PrepareCtx = { by: "host", orgId };
  return {
    ready: { input: { connectionAskId: askId }, ctx },
    change: env.sql`UPDATE avalon_connection_asks SET state = 'stale',
        reason = 'The mailbox it would go from was disconnected, so nothing was sent.'
      WHERE org_id = ${orgId} AND ask_id = ${askId}`.pipe(Effect.asVoid),
    again: env.sql`UPDATE avalon_connection_asks SET state = 'open', reason = NULL,
        widget_id = ${`run-${name}`}
      WHERE org_id = ${orgId} AND ask_id = ${askId}`.pipe(
      Effect.as({ input: { connectionAskId: askId }, ctx }),
    ),
    witness: env.sql`SELECT state, decided_by AS "decidedBy" FROM avalon_connection_asks
      WHERE org_id = ${orgId} AND ask_id = ${askId}`,
  };
});
/**
 * The connection's own Confirm, as far as a mail entry reaches it: the proposal moves once, as the
 * person who tapped. Its checks are `MailEndToEnd.test.ts`'s.
 */
const connectionsStub = Layer.unwrap(
  Effect.map(SqlClient.SqlClient, (sql) =>
    Layer.mock(AvalonConnections)({
      answerAsk: (input) =>
        sql<{ askId: string }>`UPDATE avalon_connection_asks
            SET state = ${input.confirmed ? "sending" : "declined"}, decided_by = ${input.personId}
          WHERE org_id = ${input.orgId} AND ask_id = ${input.askId ?? ""}
            AND widget_id = ${input.widgetId} AND state = 'open'
          RETURNING ask_id AS "askId"`.pipe(
          Effect.orDie,
          Effect.flatMap(([moved]) =>
            moved === undefined
              ? Effect.fail(new AvalonChatError({ reason: "widget_changed", message: "Answered." }))
              : Effect.succeed({
                  _tag: input.confirmed ? ("send" as const) : ("declined" as const),
                  askId: moved.askId,
                }),
          ),
        ),
    }),
  ),
);

const FIXTURES = {
  ...AVALON_CARD_FIXTURES,
  "task.done": task("done"),
  "task.drop": task("drop"),
  "list.create": Effect.fn("test.list")(function* (env: Env) {
    const proposal = yield* proposalFor(orgId, {
      name: "Reefer checks",
      noun: "check",
      prefix: "RFC",
      fields: [{ label: "Truck", type: "text" }],
    });
    const proposalId = yield* propose({
      orgId,
      agentId: env.lead.agentId,
      wakeupId: env.lead.wakeupId,
      chatId: env.direct.chatId,
      proposal,
      now: started,
    });
    const ctx = yield* agentCtx(env);
    const defined = (at: number | null) =>
      env.sql`UPDATE avalon_list_proposals SET defined_at = ${at}
        WHERE org_id = ${orgId} AND proposal_id = ${proposalId}`.pipe(Effect.asVoid);
    return {
      ready: { input: target(proposalId), ctx },
      change: defined(started),
      again: defined(null).pipe(Effect.as({ input: target(proposalId), ctx })),
      witness: env.sql`SELECT register_id FROM avalon_registers
        WHERE org_id = ${orgId} AND name = 'Reefer checks'`,
    };
  }),
  "money.record_payment": Effect.fn("test.recordPayment")(function* (env: Env) {
    yield* invoicesList;
    const { invoice } = yield* issuedInvoice(env, "INV/26-27/031", 400);
    const bank = yield* ensureBankList(orgId, started);
    const { row: credit } = yield* env.records.create(orgId, system, {
      list: bank.id,
      title: "CR JUNIPER COLD CHAIN INV/26-27/031",
      owner,
      amount: INR(400),
      dateAt: started - DAY_MS,
      fields: { direction: "credit", reference: "INVENTED-00031", account: "Invented Bank 0001" },
      originKey: "credit-031",
    });
    const ctx = yield* agentCtx(env);
    return {
      ready: { input: target(credit.key), ctx },
      change: notes(env, credit.key, "Seen on the statement."),
      again: notes(env, credit.key, "").pipe(Effect.as({ input: target(credit.key), ctx })),
      witness: env.records.get(orgId, invoice.key).pipe(Effect.map((row) => row?.paid)),
    };
  }),
  "money.apply_credit": Effect.fn("test.applyCredit")(function* (env: Env) {
    yield* invoicesList;
    const { client, invoice } = yield* issuedInvoice(env, "INV/26-27/032", 400);
    const advance = yield* recordReceipt({
      orgId,
      writer,
      advance: {
        client: client.key,
        amount: INR(150),
        receivedOn: "2026-11-20",
        originKey: "advance-032",
      },
      extras: {},
    });
    const input = target(`${advance.key} ${invoice.key}`);
    const ctx = yield* agentCtx(env);
    return {
      ready: { input, ctx },
      change: notes(env, invoice.key, "Client asked for a copy."),
      again: notes(env, invoice.key, "").pipe(Effect.as({ input, ctx })),
      witness: env.records.get(orgId, advance.key).pipe(Effect.map((row) => row?.fieldsJson)),
    };
  }),
  "money.mark_repaid": Effect.fn("test.markRepaid")(function* (env: Env) {
    const { expense, bank } = yield* repayment(env, 4_200, "mark");
    const ctx = yield* agentCtx(env);
    return {
      ready: { input: target(bank.key), ctx },
      change: notes(env, expense.key, "Receipt filed."),
      again: notes(env, expense.key, "").pipe(Effect.as({ input: target(bank.key), ctx })),
      witness: env.records.get(orgId, expense.key).pipe(Effect.map((row) => row?.fieldsJson)),
    };
  }),
  "money.undo_repaid": Effect.fn("test.undoRepaid")(function* (env: Env) {
    const entry = CATALOGUE.get("money.mark_repaid")!;
    const ctx = yield* agentCtx(env);
    /** A repayment marked on its own card, and the Undo that tap sealed there. */
    const marked = Effect.fn("test.marked")(function* (rupees: number, tag: string) {
      const { expense, bank } = yield* repayment(env, rupees, tag);
      const { plan } = yield* prepare("money.mark_repaid", target(bank.key), ctx);
      const widget = widgetIn(env, `undo-${tag}`);
      yield* entry.run(plan, tapCtx(env, widget, plan));
      const sealed = yield* planFor({
        orgId,
        chatId: env.direct.chatId,
        widgetId: widget.widgetId,
        optionId: AVALON_CHOICE_UNDO_ACTION,
      });
      const host: PrepareCtx = { by: "host", orgId };
      return { expense, ready: { input: { undo: sealed!.plan }, ctx: host } };
    });
    const first = yield* marked(3_100, "first");
    const second = yield* marked(2_700, "second");
    return {
      ready: first.ready,
      change: notes(env, first.expense.key, "Checked with Zoya."),
      again: Effect.succeed(second.ready),
      witness: env.records
        .get(orgId, second.expense.key)
        .pipe(Effect.map((row) => row?.fieldsJson)),
    };
  }),
  "money.record_bill": Effect.fn("test.recordBill")(function* (env: Env) {
    yield* expensesList(env);
    const { row: bill } = yield* env.records.create(orgId, writer, {
      list: "expenses",
      title: "Cold room rent",
      state: "open",
      owner,
      amount: INR(450),
      dueAt: started + 5 * DAY_MS,
      fields: { vendor: "Cold room rent" },
      originKey: "suggested-bill",
      confirmed: false,
    });
    const ctx = yield* agentCtx(env);
    return {
      ready: { input: target(bill.key), ctx },
      change: notes(env, bill.key, "Renewal checked."),
      again: notes(env, bill.key, "").pipe(Effect.as({ input: target(bill.key), ctx })),
      witness: stateOf(env, bill.key),
    };
  }),
  "money.mark_bill_paid": Effect.fn("test.markBillPaid")(function* (env: Env) {
    yield* expensesList(env);
    const { row: bill } = yield* env.records.create(orgId, writer, {
      list: "expenses",
      title: "Office rent",
      state: "open",
      owner,
      amount: INR(450),
      dueAt: started + DAY_MS,
      fields: { vendor: "Office rent" },
      originKey: "office-rent",
    });
    const bank = yield* debit(env, "Office rent", 450, "office-rent-debit");
    const ctx = yield* agentCtx(env);
    return {
      ready: { input: target(bank.key), ctx },
      change: notes(env, bank.key, "Checked against the bank."),
      again: notes(env, bank.key, "").pipe(Effect.as({ input: target(bank.key), ctx })),
      witness: stateOf(env, bill.key),
    };
  }),
  "money.correct_payment": Effect.fn("test.correctPayment")(function* (env: Env) {
    yield* invoicesList;
    const { invoice } = yield* issuedInvoice(env, "INV/26-27/033", 400);
    const paid = yield* env.records.pay(orgId, writer, invoice.key, {
      amount: INR(350),
      paidOn: "2026-11-20",
      originKey: "manual-033",
    });
    const extra = { paymentId: "" };
    const ctx = yield* agentCtx(env);
    const corrected = (amount: string) => ({
      input: { target: `${invoice.key} ${paid.paymentId}`, amount },
      ctx,
    });
    return {
      ready: corrected("300"),
      change: env.records
        .pay(orgId, writer, invoice.key, {
          amount: INR(20),
          paidOn: "2026-11-21",
          originKey: "manual-033-more",
        })
        .pipe(
          Effect.map((more) => {
            extra.paymentId = more.paymentId;
          }),
        ),
      again: Effect.suspend(() =>
        env.records.voidPayment(orgId, writer, invoice.key, extra.paymentId),
      ).pipe(Effect.as(corrected("250"))),
      witness: env.sql`SELECT amount_minor AS minor FROM avalon_record_payments
        WHERE org_id = ${orgId} AND record_id = ${invoice.recordId} AND voided_at IS NULL
        ORDER BY amount_minor`,
    };
  }),
  "money.invoice_amount": Effect.fn("test.invoiceAmount")(function* (env: Env) {
    yield* invoicesList;
    const { invoice } = yield* issuedInvoice(env, "INV/26-27/034", 400);
    const ctx = yield* agentCtx(env);
    const input = { target: invoice.key, amount: "450" };
    const payment = { id: "" };
    return {
      ready: { input, ctx },
      change: env.records
        .pay(orgId, writer, invoice.key, {
          amount: INR(100),
          paidOn: "2026-11-22",
          originKey: "part-034",
        })
        .pipe(
          Effect.map((paid) => {
            payment.id = paid.paymentId;
          }),
        ),
      again: Effect.suspend(() =>
        env.records.voidPayment(orgId, writer, invoice.key, payment.id),
      ).pipe(Effect.as({ input, ctx })),
      witness: env.records.get(orgId, invoice.key).pipe(Effect.map((row) => row?.amountMinor)),
    };
  }),
  "money.owed_expense": Effect.fn("test.owedExpense")(function* (env: Env) {
    yield* expensesList(env);
    const drawn = yield* drawOf(env.lead);
    // Meera, who taps every fixture, is the one who paid: only the payer confirms.
    const ctx: PrepareCtx = {
      by: "agent",
      lead: env.lead,
      turn: {
        drawn: { ...drawn, askers: [meera.personId], people: [meera.personId] },
        teammates: [],
      },
      live: env.lead,
    };
    const input = { target: "Linear", amount: "800", day: "2026-11-03", person: "me" };
    return {
      ready: { input, ctx },
      change: prepare("money.owed_expense", input, ctx).pipe(
        Effect.flatMap(({ plan }) =>
          recordOwedExpense(orgId, plan as OwedExpensePlan, writer, env.records),
        ),
      ),
      again: Effect.succeed({ input: { ...input, day: "2026-11-04" }, ctx }),
      witness: env.sql`SELECT key, amount_minor AS minor,
          json_extract(fields_json, '$.fundedBy') AS funder,
          json_extract(fields_json, '$.reimbursement') AS owed
        FROM avalon_records WHERE org_id = ${orgId} AND register_id = 'expenses' ORDER BY key`,
    };
  }),
  "money.repay_partner": Effect.fn("test.repayPartner")(function* (env: Env) {
    const { expense } = yield* repayment(env, 1_500, "repay");
    const ctx = yield* agentCtx(env);
    return {
      ready: { input: target("Zoya"), ctx },
      change: notes(env, expense.key, "Receipt filed."),
      again: notes(env, expense.key, "").pipe(Effect.as({ input: target("Zoya"), ctx })),
      witness: env.records.get(orgId, expense.key).pipe(Effect.map((row) => row?.fieldsJson)),
    };
  }),
  "money.issue": Effect.fn("test.issue")(function* (env: Env) {
    yield* invoicesList;
    const { row: client } = yield* env.records.create(orgId, writer, {
      list: "clients",
      title: "Client draft 035",
      owner,
      originKey: "client-draft-035",
    });
    const { row: draft } = yield* env.records.create(orgId, writer, {
      list: "invoices",
      title: "Cold storage draft 035",
      owner,
      partyId: client.recordId,
      amount: INR(500),
      originKey: "invoice-draft-035",
    });
    const ctx = yield* agentCtx(env);
    const input = { target: draft.key };
    return {
      ready: { input, ctx },
      change: env.records.update(orgId, writer, draft.key, { notes: "Checked the figures." }),
      again: Effect.succeed({ input, ctx }),
      witness: env.sql`SELECT number FROM avalon_issued_numbers
        WHERE org_id = ${orgId} AND record_id = ${draft.recordId}`,
    };
  }),
  "mail.read": (env: Env) => mailFixture(env, "mail.read"),
  "mail.send": (env: Env) => mailFixture(env, "mail.send"),
  "mail.cancel": (env: Env) => mailFixture(env, "mail.cancel"),
  "space.act": Effect.fn("test.spaceAct")(function* (env: Env) {
    const store = yield* SpaceRecords.SpaceRecords;
    const body = `space: orders
name: Orders
kinds:
  orders:
    title: name
    words: {one: Order, many: Orders}
    fields:
      name: {type: text, need: true}
      amount: {type: money, need: true}
      note: {type: text}
    stages: {draft: {}, approved: {locks: true}}
    moves:
      approve: {words: Approve, from: [draft], to: approved, tap: true}
    done: "stage = 'approved'"
`;
    const company = yield* store.company(orgId);
    yield* store.publish(orgId, {
      sources: [{ space: "orders", version: 1, body }],
      over: company.definition,
      checkId: "cat-check-1",
      by: rhea.personId,
    });
    const who = yield* store.who(orgId, { id: rhea.personId, owner: true });
    const added = yield* store.act(orgId, who, {
      requestId: "cat-seed-order",
      via: "app",
      commands: [{ do: "add", kind: "orders", with: { name: "Paper stock", amount: 50000 } }],
    });
    if (!("ok" in added))
      return yield* new AvalonChatError({ reason: "invalid_state", message: "seed failed" });
    const id = added.wrote[0]!.id;
    const ctx = yield* agentCtx(env);
    const input = { commands: [{ do: "move" as const, id, by: "approve" }] };
    return {
      ready: { input, ctx },
      change: store.act(orgId, who, {
        requestId: "cat-mutate-order",
        via: "app",
        commands: [{ do: "edit", id, with: { note: "Changed before tap" } }],
      }),
      again: Effect.succeed({ input, ctx }),
      witness: store.record(orgId, who, id).pipe(Effect.map((row) => [row?.stage, row?.rev])),
    };
  }),
} satisfies Record<ActionName, unknown>;

/** Meera's tap, as the co-owner, on a card in Rhea's chat. */
const tapCtx = (env: Env, widget: AvalonWidget, plan: CardPlan): TapCtx => ({
  tap: { orgId, widget, personId: meera.personId, memberId: undefined, now: started },
  records: env.records,
  chat: env.chat,
  owner: true,
  draws: "draw" in plan ? [plan.draw] : [],
  answering: [widget.widgetId],
});

const decodeCard = Schema.decodeUnknownSync(AvalonChoiceCardState);
const giveBooks = Effect.fn("test.giveBooks")(function* (person: typeof zoya) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, given_by, given_at)
    VALUES (${orgId}, ${person.personId}, 'books', ${rhea.personId}, ${started})`;
});

it.effect.each(["direct", "group"])(
  "payment_record requires books for every reader in a %s chat",
  (kind) =>
    Effect.gen(function* () {
      const group = kind === "group";
      const { chat } = yield* seed();
      const chatId = group ? groupId : (yield* chat.createDirect(zoya, { orgId, agentId })).chatId;
      const turn = yield* askTurn("Record the payment", chatId, zoya);
      const admitted = toolAdmitted(turn, "payment_record", {});
      assert.isFalse(yield* admitted);
      yield* giveBooks(zoya);
      assert.strictEqual(yield* admitted, !group);
      if (group) yield* giveBooks(arjun);
      assert.isTrue(yield* admitted);
      assert.isFalse(yield* toolAdmitted(turn, "money_query", {}));
      // What owners keep stays refused with books held: issuing, statements, bills, budgets.
      for (const kept of ["avalon_issue", "statement_read", "bills_add", "budget_set"])
        assert.isFalse(yield* toolAdmitted(turn, kept, {}), kept);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "one payment raised by a teammate waits for the books holders and only a live holder can tap",
  () =>
    Effect.gen(function* () {
      const env = yield* seed();
      const { asks, chat, sql } = env;
      const home = yield* chat.createDirect(arjun, { orgId, agentId });
      const lead = yield* askTurn("Ask about this payment", home.chatId, arjun);
      yield* giveBooks(zoya);
      const { ready } = yield* FIXTURES["money.record_payment"]({ ...env, lead });
      const plan = yield* drawPayment(orgId, ready.input.target, yield* drawOf(lead));
      const { target } = yield* askRecipient(lead, home.chatId, undefined, true);
      const result = yield* asks.open({
        source: "agent",
        orgId,
        agentId,
        clientId: "books-card",
        question: "Record the payment?",
        options: [{ label: "Record" }, { label: "Cancel" }],
        about: [],
        wakeupId: lead.wakeupId,
        askerChatId: home.chatId,
        to: target,
        plans: [{ plan, label: "Record payment", line: "Record this receipt" }],
      });
      for (const person of [rhea, meera, zoya])
        assert.include(
          (yield* asks.waiting(person)).map((row) => row.askId),
          result.askId,
        );
      assert.isEmpty(yield* asks.waiting(arjun));
      const { widget } = yield* chat.readAsk([zoya], result.askId);
      const card = decodeCard(widget.state);
      assert.deepStrictEqual(card.addressedTo, { kind: "person", personId: zoya.personId });
      assert.isUndefined(decodeAvalonAskBlocks(card.blocks)!.buttons[0]!.protected);
      assert.propertyVal(
        yield* Effect.flip(
          chat.history([zoya], { chatId: widget.chatId, beforeSeq: 99, limit: 10 }),
        ),
        "reason",
        "not_found",
      );
      assert.propertyVal(
        yield* Effect.flip(
          asks.answer({
            orgId,
            agentId,
            askId: result.askId,
            personId: zoya.personId,
            button: "option-1",
            via: "words",
            wakeupId: lead.wakeupId,
            words: "Record payment",
          }),
        ),
        "reason",
        "not_allowed",
      );
      const tap = {
        widgetId: widget.widgetId,
        revision: widget.revision,
        actionId: "choose",
        value: "option-1",
        clientActionId: "confirm",
      };
      assert.propertyVal(yield* Effect.flip(chat.act([arjun], tap)), "reason", "not_found");
      yield* sql`DELETE FROM avalon_handovers WHERE person_id = ${zoya.personId}`;
      assert.isEmpty(yield* asks.waiting(zoya));
      assert.propertyVal(yield* Effect.flip(chat.act([zoya], tap)), "reason", "not_found");
      yield* giveBooks(zoya);
      // A protected card also needs a live holder to decline. Confirm is exercised at the catalogue below.
      yield* chat.act([zoya], { ...tap, value: "option-2" });
      assert.isEmpty(yield* asks.waiting(rhea));
    }).pipe(tidewater, Effect.provide(withConnections)),
);

it.effect("a books holder can confirm a sealed payment at the catalogue", () =>
  Effect.gen(function* () {
    const seeded = yield* seed();
    const lead = yield* askTurn("Record the payment", seeded.direct.chatId, rhea);
    const env = { ...seeded, lead };
    const { ready, witness } = yield* FIXTURES["money.record_payment"](env);
    const entry = CATALOGUE.get("money.record_payment")!;
    const { plan } = yield* prepare(entry.name, ready.input, ready.ctx);
    const ctx = tapCtx(env, widgetIn(env, "payment"), plan);
    const tap = runTap(entry, plan, {
      ...ctx,
      owner: false,
      draws: ctx.draws.map((draw) => ({ ...draw, people: [zoya.personId] })),
      tap: { ...ctx.tap, personId: zoya.personId },
    });
    assert.propertyVal(yield* Effect.flip(tap), "reason", "not_allowed");
    yield* giveBooks(zoya);
    const before = yield* witness;
    yield* env.sql.withTransaction(tap);
    assert.notDeepEqual(yield* witness, before);
  }).pipe(tidewater, Effect.provide(withConnections)),
);

it.effect("every catalogue entry prepares a card, refuses a stale record, and runs once", () =>
  Effect.gen(function* () {
    const seeded = yield* seed();
    const sql = yield* SqlClient.SqlClient;
    const lead = yield* askTurn("Sort out Juniper's money", seeded.direct.chatId);
    const env: Env = { ...seeded, lead };
    assert.sameMembers([...CATALOGUE.keys()], Object.keys(ASK_ACTIONS));
    for (const [name, entry] of CATALOGUE) {
      const fixture = fixtureOf(name);
      if (fixture === undefined) return assert.fail(`${name} needs a fixture`);
      const { ready, change, again, witness } = yield* fixture(env);
      const drawn = yield* prepare(name, ready.input, ready.ctx);
      assert.isNotEmpty(drawn.button, name);
      assert.isNotEmpty(drawn.line, name);
      assert.strictEqual(drawn.plan.kind, entry.kind, name);
      assert.deepStrictEqual(entry.shown(drawn.plan), { button: drawn.button, line: drawn.line });

      const widget = widgetIn(env, `guard-${name}`);
      if (entry.tapper !== "turn_people") {
        const member = tapCtx(env, widget, drawn.plan);
        const notTheirs = yield* entry
          .check(drawn.plan, {
            ...member,
            owner: false,
            tap: { ...member.tap, personId: zoya.personId },
          })
          .pipe(Effect.flip);
        assert.include(notTheirs, { reason: "not_allowed" }, name);
      }

      yield* change;
      const refused = yield* entry
        .check(drawn.plan, tapCtx(env, widget, drawn.plan))
        .pipe(Effect.flip);
      assert.oneOf(
        (refused as { readonly _tag?: string })._tag,
        ["AvalonCardStale", "AvalonChatError"],
        name,
      );
      const staleTap = yield* runTap(entry, drawn.plan, tapCtx(env, widget, drawn.plan)).pipe(
        Effect.result,
      );
      if (staleTap._tag === "Success")
        assert.match(staleTap.success.title, /^(Nothing was done|Not recorded|Not sent)$/, name);

      const fresh = yield* again;
      const offered = yield* prepare(name, fresh.input, fresh.ctx);
      const ctx = tapCtx(env, widgetIn(env, `run-${name}`), offered.plan);
      yield* entry.check(offered.plan, ctx);
      const before = JSON.stringify(yield* witness);
      yield* sql.withTransaction(entry.run(offered.plan, ctx));
      const once = JSON.stringify(yield* witness);
      assert.notStrictEqual(once, before, `${name} applied`);
      yield* sql.withTransaction(entry.run(offered.plan, ctx)).pipe(Effect.exit);
      assert.strictEqual(JSON.stringify(yield* witness), once, `${name} applied once`);
    }
  }).pipe(
    tidewater,
    Effect.provide(
      SpaceRecords.layer.pipe(
        Layer.provideMerge(
          withFiles.pipe(Layer.provideMerge(connectionsStub.pipe(Layer.provideMerge(layer)))),
        ),
      ),
    ),
  ),
);

// Avalon's own cards' actions are the host's alone: no agent turn seals one, through the catalogue,
// through avalon_ask's tool handler, or by carrying the host's own plan on an agent's ask.
it.effect("no agent turn or avalon_ask input reaches an action of Avalon's own cards", () =>
  Effect.gen(function* () {
    const seeded = yield* seed();
    const lead = yield* askTurn("Sort out the cards", seeded.direct.chatId, rhea);
    const env: Env = { ...seeded, lead };
    const asks = env.sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_asks`;
    for (const [name, kind] of Object.entries(AVALON_CARD_ACTIONS)) {
      const { ready } = yield* fixtureOf(name as ActionName)!(env);
      const refused = yield* prepare(name as ActionName, ready.input, yield* agentCtx(env)).pipe(
        Effect.flip,
      );
      assert.strictEqual(refused.message, "This action can't be offered from here.", name);
      const before = yield* asks;
      const input = {
        question: "Go ahead?",
        answers: [{ label: "Yes", run: kind }, { label: "No" }],
        about: ["P-12"],
      };
      yield* inAskTurn(lead, "avalon_ask", input, (turn, here) =>
        askQuestion(turn, here, input as never),
      ).pipe(Effect.flip);
      const sealed = yield* prepare(name as ActionName, ready.input, ready.ctx);
      const carried = yield* env.asks
        .open({
          source: "agent",
          wakeupId: lead.wakeupId,
          orgId,
          agentId: lead.agentId,
          askerChatId: env.direct.chatId,
          to: rhea.personId,
          about: [],
          clientId: `carry-${name}`,
          question: "Go ahead?",
          options: [{ label: "Yes" }, { label: "No" }],
          plans: [{ plan: sealed.plan, label: sealed.button, line: sealed.line }],
        })
        .pipe(Effect.flip);
      assert.strictEqual(carried.message, "This action can't run from an ask.", name);
      assert.deepStrictEqual(yield* asks, before, name);
    }
  }).pipe(tidewater, Effect.provide(withConnections)),
);

it("an entry without check can't be defined", () => {
  const entry = CATALOGUE.get("task.done")!;
  assert.throws(
    () =>
      // @ts-expect-error: an entry needs its check, so the type refuses it too.
      define({
        name: entry.name,
        kind: entry.kind,
        protected: entry.protected,
        tapper: entry.tapper,
        sealedBy: entry.sealedBy,
        input: entry.input,
        prepare: entry.prepare,
        shown: entry.shown,
        run: entry.run,
      }),
    /needs check/,
  );
});

it("each action names its handover, owner level or the turn’s people", () => {
  assert.deepStrictEqual(
    Object.fromEntries(
      [...CATALOGUE].map(([name, entry]) => [name, [entry.tapper, entry.protected]]),
    ),
    {
      "money.bank_alert_record": ["books", true],
      "money.bank_alert_dismiss": ["books", true],
      "bills.sender": ["books", false],
      "bills.duplicate": ["books", true],
      "people.leaver": ["people", true],
      "files.filing": ["files", true],
      // Giving or taking back a handover is never itself handed over.
      "people.handover": ["owner_level", true],
      "relay.send": ["turn_people", false],
      "facts.waited": ["turn_people", false],
      "facts.move_due": ["turn_people", false],
      "facts.keep_due": ["turn_people", false],
      "task.done": ["turn_people", false],
      "task.drop": ["turn_people", false],
      "list.create": ["turn_people", false],
      "money.record_payment": ["books", true],
      "money.apply_credit": ["books", true],
      "money.mark_repaid": ["books", true],
      "money.undo_repaid": ["books", true],
      "money.record_bill": ["books", true],
      "money.mark_bill_paid": ["books", true],
      "money.correct_payment": ["books", true],
      "money.invoice_amount": ["books", true],
      "money.owed_expense": ["turn_people", true],
      "money.repay_partner": ["books", true],
      "money.issue": ["owner_level", true],
      "mail.read": ["turn_people", false],
      "mail.send": ["owner_level", true],
      "mail.cancel": ["owner_level", true],
      "space.act": ["turn_people", false],
    },
  );
});

it.effect("a stale list card says whether the list was made or the proposal changed", () =>
  Effect.gen(function* () {
    const seeded = yield* seed();
    const lead = yield* askTurn("Track the reefer checks", seeded.direct.chatId);
    const env: Env = { ...seeded, lead };
    const ctx = yield* agentCtx(env);
    const entry = CATALOGUE.get("list.create")!;
    const proposed = Effect.fn("test.proposed")(function* (name: string, prefix: string) {
      const proposalId = yield* propose({
        orgId,
        agentId: lead.agentId,
        wakeupId: lead.wakeupId,
        chatId: seeded.direct.chatId,
        proposal: yield* proposalFor(orgId, {
          name,
          noun: "check",
          prefix,
          fields: [{ label: "Truck", type: "text" }],
        }),
        now: started,
      });
      const { plan } = yield* prepare("list.create", target(proposalId), ctx);
      return { proposalId, plan };
    });
    const made = yield* proposed("Reefer checks", "RFC");
    yield* seeded.sql`UPDATE avalon_list_proposals SET defined_at = ${started}
      WHERE org_id = ${orgId} AND proposal_id = ${made.proposalId}`;
    const changed = yield* proposed("Dock checks", "DCK");
    yield* seeded.sql`UPDATE avalon_list_proposals SET definition_json = '{}'
      WHERE org_id = ${orgId} AND proposal_id = ${changed.proposalId}`;
    const tap = (plan: CardPlan, id: string) =>
      runTap(entry, plan, tapCtx(env, widgetIn(env, id), plan));
    assert.strictEqual(
      (yield* tap(made.plan, "made")).text,
      "The list was already made, so nothing was done.",
    );
    assert.strictEqual(
      (yield* tap(changed.plan, "changed")).text,
      "The proposal changed, so nothing was done.",
    );
  }).pipe(Effect.provide(withConnections)),
);

const billEnv = Effect.gen(function* () {
  const seeded = yield* seed();
  return { ...seeded, lead: yield* askTurn("Review expenses", seeded.direct.chatId) };
});

type PriorBill = "open" | "paid" | "payment" | "matched" | "suggested";
const tieBill = Effect.fn("test.tieBill")(function* ({ sql }: Env, id: string, tie: PriorBill) {
  if (tie === "payment")
    yield* sql`INSERT INTO avalon_record_payments
    (org_id,payment_id,record_id,amount_minor,currency,paid_on,origin_key,created_at,created_by_kind)
    VALUES (${orgId},'part',${id},100,'INR','2026-11-20','payment',${started},'person')`;
  if (tie === "matched") {
    yield* sql`INSERT INTO avalon_bank_statements
      (org_id,statement_id,attachment_id,file_name,chat_id,agent_id,wakeup_id,status,created_at)
      VALUES (${orgId},'s1','attachment','statement.csv','chat','finance','wake','read',${started})`;
    yield* sql`INSERT INTO avalon_bank_statement_entries
      (org_id,statement_id,seq,row_index,bank_record_id,action,target_record_id)
      VALUES (${orgId},'s1',1,1,'bank','expense_linked',${id})`;
  }
});

const possibleBill = Effect.fn("test.possibleBill")(function* (
  env: Env,
  automatic = false,
  prior: PriorBill = "open",
) {
  yield* expensesList(env);
  const { sql, direct } = env;
  const entered = {
    vendor: "Harbor Cafe",
    date: "2026-11-20",
    amount: "12.00",
    currency: "INR",
    number: "HC-12",
  };
  const first = "a".repeat(64);
  const next = "b".repeat(64);
  const message = yield* env.chat.send(rhea, {
    chatId: direct.chatId,
    clientMessageId: "bill-files",
    body: "Check these two invoices.",
  });
  for (const hash of [first, next])
    yield* sql`INSERT INTO avalon_message_attachments (attachment_id, org_id, chat_id, message_id)
      VALUES (${hash}, ${orgId}, ${direct.chatId}, ${message.messageId})`;
  const { row } = yield* env.records.create(orgId, writer, {
    list: "expenses",
    title: entered.vendor,
    owner,
    amount: INR(12),
    dateAt: prior === "paid" ? Date.parse("2026-11-20T12:00:00Z") : null,
    state: prior === "paid" ? "done" : "open",
    confirmed: prior !== "suggested",
    fields: { vendor: entered.vendor },
    originKey: `bill:${first}`,
  });
  yield* tieBill(env, row.recordId, prior);
  for (const [hash, address] of [
    [first, "invoice@harbor.example"],
    [next, "sales@harbor.example"],
  ] as const)
    yield* sql`INSERT INTO avalon_bill_reads (org_id,sha256,attachment_id,chat_id,message_id,name,file_type,
      mime_type,size_bytes,batch_id,position,agent_id,card_chat_id,widget_id,added_by_person_id,added_at,state,
      record_id,read_json,mail_from,mail_at)
      VALUES (${orgId},${hash},${hash},${direct.chatId},${message.messageId},'bill.pdf','file','application/pdf',10,
        ${hash},1,'finance',${direct.chatId},'batch',${rhea.personId},${started},${hash === first ? "read" : "unreadable"},
        ${hash === first ? row.recordId : null},${hash === first ? JSON.stringify(entered) : null},${address},${started})`;
  if (automatic) {
    yield* sql`INSERT INTO avalon_events (event_id,org_id,agent_id,tag,priority,json,received_at,queued_at,state,wakeup_id)
        VALUES ('reader',${orgId},'finance','bills.read','P2',${JSON.stringify({ bills: [next] })},${started},${started},'claimed',${env.lead.wakeupId})`;
    yield* sql`UPDATE avalon_bill_reads SET state='reading', event_id='reader',
        said_json=${JSON.stringify({ values: { amount: "12.00" }, by: { amount: rhea.personId } })}
      WHERE org_id=${orgId} AND sha256=${next}`;
    const answer = yield* Bills.answer(env.lead, {
      bill: "B1",
      readable: true,
      read: { ...entered, number: "HC-13", amount: "120.00" },
    });
    assert.include(answer.result, "looks like an expense already recorded");
  } else {
    const matched = yield* Bills.keepEntered([rhea], {
      orgId,
      sha256: next,
      clientRequestId: "entered",
      entered: { ...entered, number: "HC-13" },
    });
    assert.deepStrictEqual(matched, { duplicateOf: row.key });
  }
  const [card] = yield* sql<{
    widgetId: AvalonWidgetId;
    state: string;
    recipient: string;
    silent: number;
  }>`SELECT a.widget_id AS "widgetId", w.state_json AS state, a.recipient,m.silent
    FROM avalon_asks a JOIN avalon_widgets w ON a.org_id=w.org_id AND a.widget_id=w.widget_id
    JOIN avalon_messages m ON w.org_id=m.org_id AND w.message_id=m.message_id
    WHERE a.org_id=${orgId} AND a.ending IS NULL AND w.state_json LIKE '%HC-13%'`;
  assert.isDefined(card);
  return { card: card!, row, next };
});

it.effect.each(["existing", "both", "new", "changed"] as const)(
  "a possible second bill shows both sides and waits for the owner's tap: %s",
  (choice) =>
    Effect.gen(function* () {
      const env = yield* billEnv;
      const { card, row, next } = yield* possibleBill(env, choice === "both");
      const { chat, sql } = env;
      const state = JSON.parse(card.state) as {
        blocks: { show: Array<{ rows: Array<{ label: string; value: string }> }> };
        options: Array<{ label: string }>;
      };
      assert.deepStrictEqual(state.blocks.show[0]?.rows, [
        { label: "Recorded", value: "New bill" },
        { label: "HC-12", value: "HC-13" },
        { label: "2026-11-20", value: "2026-11-20" },
        { label: "INR 12.00", value: "INR 12.00" },
        { label: "invoice@harbor.example", value: "sales@harbor.example" },
      ]);
      assert.deepStrictEqual(
        state.options.map((o) => o.label),
        ["Keep recorded bill", "Keep both", "Keep new bill"],
      );
      assert.strictEqual(card.recipient, "owner_level");
      assert.strictEqual(card.silent, 1);
      const decision = sql`SELECT state, dismissed_at IS NOT NULL AS dismissed, record_id IS NOT NULL AS added
      FROM avalon_bill_reads WHERE org_id=${orgId} AND sha256=${next}`;
      const waiting = [{ state: "duplicate", dismissed: 0, added: 0 }];
      const expenses = sql`SELECT state,confirmed FROM avalon_records WHERE org_id=${orgId} AND register_id='expenses' AND state <> 'dropped'`;
      const answer = (who: typeof rhea, option: string) =>
        chat.act(who, {
          widgetId: card.widgetId,
          revision: 1,
          actionId: "choose",
          value: option,
          clientActionId: "owner-choice",
        });
      assert.isTrue(yield* Effect.isFailure(answer(zoya, "option-2")));
      assert.deepStrictEqual(yield* decision, waiting);
      assert.lengthOf(yield* expenses, 1);
      if (choice === "changed") {
        yield* notes(env, row.key, "Updated elsewhere");
        assert.isTrue(yield* Effect.isFailure(answer(rhea, "option-2")));
        assert.deepStrictEqual(yield* decision, waiting);
        assert.lengthOf(yield* expenses, 1);
        return;
      }
      const tap = answer(
        rhea,
        choice === "existing" ? "option-1" : choice === "both" ? "option-2" : "option-3",
      );
      yield* tap;
      yield* tap;
      assert.deepStrictEqual(
        yield* decision,
        choice === "existing"
          ? [{ state: "duplicate", dismissed: 1, added: 0 }]
          : [{ state: "read", dismissed: 0, added: 1 }],
      );
      const kept = yield* expenses;
      assert.lengthOf(kept, choice === "both" ? 2 : 1);
      assert.isTrue(kept.every((r) => r.confirmed === 1));
      assert.isEmpty(
        yield* sql`SELECT 1 FROM avalon_records WHERE org_id=${orgId} AND register_id='expenses' AND amount_minor <> 1200`,
      );
      assert.strictEqual(
        (yield* env.records.get(orgId, row.key))?.state,
        choice === "new" ? "dropped" : "open",
      );
    }).pipe(tidewater, Effect.provide(withConnections)),
);

// The card's check admits whoever keeps the books; its answer then stores what the card says.
it.effect.each(["existing", "both", "new"] as const)(
  "a possible second bill answered by whoever keeps the books is stored as chosen: %s",
  (choice) =>
    Effect.gen(function* () {
      const env = yield* billEnv;
      const { card, row, next } = yield* possibleBill(env);
      const { chat, sql } = env;
      yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
        VALUES (${orgId}, ${zoya.personId}, 'books', '', ${rhea.personId}, ${started})`;
      const option =
        choice === "existing" ? "option-1" : choice === "both" ? "option-2" : "option-3";
      yield* chat.act(zoya, {
        widgetId: card.widgetId,
        revision: 1,
        actionId: "choose",
        value: option,
        clientActionId: "books-choice",
      });
      assert.deepStrictEqual(
        yield* sql`SELECT state, dismissed_at IS NOT NULL AS dismissed, record_id IS NOT NULL AS added
          FROM avalon_bill_reads WHERE org_id=${orgId} AND sha256=${next}`,
        choice === "existing"
          ? [{ state: "duplicate", dismissed: 1, added: 0 }]
          : [{ state: "read", dismissed: 0, added: 1 }],
      );
      const kept = yield* sql<{ confirmed: number }>`SELECT confirmed FROM avalon_records
        WHERE org_id=${orgId} AND register_id='expenses' AND state <> 'dropped'`;
      assert.deepStrictEqual(
        kept.map((one) => one.confirmed),
        choice === "both" ? [1, 1] : [1],
      );
      assert.strictEqual(
        (yield* env.records.get(orgId, row.key))?.state,
        choice === "new" ? "dropped" : "open",
      );
    }).pipe(tidewater, Effect.provide(withConnections)),
);

it.effect("whoever keeps the books still can't add or dismiss a second bill outside its card", () =>
  Effect.gen(function* () {
    const env = yield* billEnv;
    const { next } = yield* possibleBill(env);
    yield* env.sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
      VALUES (${orgId}, ${zoya.personId}, 'books', '', ${rhea.personId}, ${started})`;
    const add = Bills.addAnyway([zoya], { orgId, sha256: next, clientRequestId: "outside" });
    assert.isTrue(yield* Effect.isFailure(add));
    assert.isTrue(yield* Effect.isFailure(Bills.dismiss([zoya], { orgId, sha256: next })));
  }).pipe(tidewater, Effect.provide(withConnections)),
);

it.effect.each(["paid", "payment", "matched"] as const)(
  "a possible second bill cannot replace a tied expense: %s",
  (tie) =>
    Effect.gen(function* () {
      const env = yield* billEnv;
      const { card, row } = yield* possibleBill(env, false, tie);
      const state = JSON.parse(card.state) as {
        options: Array<{ label: string }>;
        blocks: { show: Array<{ text?: string }> };
      };
      assert.deepStrictEqual(
        state.options.map((o) => o.label),
        ["Keep recorded bill", "Keep both"],
      );
      assert.strictEqual(
        state.blocks.show.at(-1)?.text,
        "The recorded bill is already paid or matched to the bank, so it stays.",
      );
      const option = (optionId: string) =>
        planFor({ orgId, chatId: env.direct.chatId, widgetId: card.widgetId, optionId });
      assert.isUndefined(yield* option("option-3"));
      const plan = (yield* option("option-1"))?.plan;
      if (plan?.kind !== "bill_duplicate") return yield* Effect.die("missing comparison");
      assert.isTrue(
        yield* Effect.isFailure(
          Bills.answerDuplicate(orgId, rhea.personId, { ...plan, keep: "new" }),
        ),
      );
      assert.strictEqual((yield* env.records.get(orgId, row.key))?.state, row.state);
    }).pipe(tidewater, Effect.provide(withConnections)),
);

it.effect("a possible second bill cannot replace an expense matched after the card was drawn", () =>
  Effect.gen(function* () {
    const env = yield* billEnv;
    const { card, row } = yield* possibleBill(env);
    yield* tieBill(env, row.recordId, "matched");
    assert.isTrue(
      yield* Effect.isFailure(
        env.chat.act(rhea, {
          widgetId: card.widgetId,
          revision: 1,
          actionId: "choose",
          value: "option-3",
          clientActionId: "replace",
        }),
      ),
    );
    assert.strictEqual((yield* env.records.get(orgId, row.key))?.state, "open");
  }).pipe(tidewater, Effect.provide(withConnections)),
);

it.effect.each(["add", "dismiss"] as const)(
  "Review ends a possible second bill question: %s",
  (action) =>
    Effect.gen(function* () {
      const env = yield* billEnv;
      const { card, next } = yield* possibleBill(env);
      if (action === "add")
        yield* Bills.addAnyway([rhea], { orgId, sha256: next, clientRequestId: "from-review" });
      else yield* Bills.dismiss([rhea], { orgId, sha256: next });
      assert.deepStrictEqual(
        yield* env.sql`SELECT ending FROM avalon_asks WHERE org_id=${orgId} AND widget_id=${card.widgetId}`,
        [{ ending: "moot" }],
      );
    }).pipe(tidewater, Effect.provide(withConnections)),
);

it.effect("a possible second bill calls an unconfirmed expense a suggestion", () =>
  Effect.gen(function* () {
    const env = yield* billEnv;
    const { card, row } = yield* possibleBill(env, false, "suggested");
    const state = JSON.parse(card.state) as { options: Array<{ label: string }> };
    assert.strictEqual(state.options[0]?.label, "Keep suggested bill");
    yield* env.chat.act(rhea, {
      widgetId: card.widgetId,
      revision: 1,
      actionId: "choose",
      value: "option-1",
      clientActionId: "suggestion",
    });
    assert.strictEqual((yield* env.records.get(orgId, row.key))?.confirmed, 1);
  }).pipe(tidewater, Effect.provide(withConnections)),
);

it.effect(
  "space.act works end to end through AvalonAsks, AvalonChatService.act, AvalonAskBlocks and SqlSpaceStore",
  () =>
    Effect.gen(function* () {
      const seeded = yield* seed();
      const { asks, chat, records } = seeded;
      const store = yield* SpaceRecords.SpaceRecords;
      const services = yield* Effect.context<
        | SpaceRecords.SpaceRecords
        | SqlClient.SqlClient
        | AvalonIdentity
        | typeof AvalonConnections
        | AvalonChatHub
        | AvalonChatRepository
        | AvalonChatService
        | AvalonRecords
      >();
      // Bind choice answers with SpaceRecords in scope, matching avalon/layer.ts.
      yield* chat.attachChoiceAnswers((input) =>
        input.plan === undefined
          ? Effect.undefined
          : Effect.flatMap(Effect.succeed(input.plan), (plan) =>
              runTap(CATALOGUE.get("space.act")!, plan, {
                tap: {
                  orgId: input.orgId,
                  widget: input.widget,
                  personId: input.personId,
                  memberId: input.memberId,
                  now: input.now,
                },
                records,
                chat,
                owner: input.personId === rhea.personId || input.personId === meera.personId,
                draws: "draw" in plan ? [plan.draw] : [],
                answering: [input.widget.widgetId],
              }),
            ).pipe(Effect.provide(services)),
      );
      const lead = yield* askTurn("Propose a Space act", seeded.direct.chatId, rhea);
      const env: Env = { ...seeded, lead };
      const { ready } = yield* FIXTURES["space.act"](env);
      const prepared = yield* prepare("space.act", ready.input, ready.ctx);
      const opened = yield* asks.open({
        source: "agent",
        orgId,
        agentId,
        wakeupId: lead.wakeupId,
        askerChatId: seeded.direct.chatId,
        to: rhea.personId,
        about: [],
        clientId: "space-act-e2e",
        question: "Approve order Paper stock?",
        options: [{ label: prepared.button }, { label: "Not now" }],
        blocks: {
          v: AVALON_ASK_BLOCKS_VERSION,
          show: [...(prepared.show ?? [])],
          ask: [],
          buttons: [
            {
              id: "option-1",
              label: prepared.button,
              line: prepared.line,
              main: true,
              does: { action: "space.act" },
            },
            { id: "option-2", label: "Not now", does: "answer" },
          ],
        },
        plans: [{ plan: prepared.plan, label: prepared.button, line: prepared.line }],
      });
      const { widget } = yield* chat.readAsk([rhea], opened.askId);
      const blocks = decodeAvalonAskBlocks(decodeCard(widget.state).blocks)!;
      assert.isAbove(blocks.show.length, 0);
      const table = blocks.show.find((b) => b.type === "table");
      assert.isDefined(table);
      if (table !== undefined && "rows" in table) {
        assert.deepStrictEqual(table.rows[0], { label: "Step", was: "Draft", value: "Approved" });
      }
      // Rhea taps once: applies to real SQLite SpaceStore and records agent in history.
      yield* chat.act([rhea], {
        widgetId: widget.widgetId,
        revision: widget.revision,
        actionId: "choose",
        value: "option-1",
        clientActionId: "space-act-tap-1",
      });
      // Tapping a second time is rejected as already answered -> acts once.
      const second = yield* chat
        .act([rhea], {
          widgetId: widget.widgetId,
          revision: widget.revision,
          actionId: "choose",
          value: "option-1",
          clientActionId: "space-act-tap-2",
        })
        .pipe(Effect.flip);
      assert.propertyVal(second, "reason", "widget_changed");
      const orderId = ready.input.commands[0]!.id;
      const rheaWho = yield* store.who(orgId, { id: rhea.personId, owner: true });
      const row = yield* store.record(orgId, rheaWho, orderId);
      assert.strictEqual(row?.stage, "approved");
      const hist = yield* store.history(orgId, rheaWho, orderId);
      const tapEntry = (hist ?? []).filter(
        (h) => h.via === actCardVia(lead.wakeupId, agentId, "Finance"),
      );
      assert.lengthOf(tapEntry, 1);
      assert.strictEqual(tapEntry[0]?.by, rhea.personId);
    }).pipe(tidewater, Effect.provide(withConnections)),
);
