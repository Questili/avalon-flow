import { assert, it } from "@effect/vitest";
import {
  decodeAvalonAskBlocks,
  AvalonChoiceCardState,
  AvalonWakeupId,
  type AvalonChatId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { markPrivate } from "../connections/privateTurn.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { recordAudience, turnAudience } from "../lead/Audience.ts";
import { wakeEvent } from "../lead/ChatWake.ts";
import { AvalonEventQueue } from "../lead/AvalonEventQueue.ts";
import { markOutside } from "../lead/OutsideContent.ts";
import { AvalonAsks } from "../questions/AvalonAsks.ts";
import {
  agentId,
  arjun,
  askTurn,
  groupId,
  layer,
  meera,
  orgId,
  rhea,
  seed,
  started,
  threadId,
  zoya,
} from "../questions/AvalonAsks.testkit.ts";
import { toolAdmitted } from "../lead/SharedTools.ts";
import { proposeMoney } from "./moneyPropose.ts";
import { partnersOwed } from "./partnersOwed.ts";
import { presetList } from "./registers.ts";
import { REPAYMENT_FIELDS_UNAVAILABLE } from "./reimbursement.ts";
import { viewVisible } from "./teamView.ts";

const decode = Schema.decodeUnknownSync(AvalonChoiceCardState);
const charge = {
  kind: "owed_expense",
  target: "Linear",
  amount: "1650",
  day: "2026-11-03",
  person: "me",
};

const ownExpenses = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{
    key: string;
    confirmed: number;
    state: string;
    minor: number;
    funder: string;
    owed: string;
  }>`
    SELECT key, confirmed, state, amount_minor AS minor,
      json_extract(fields_json, '$.fundedBy') AS funder,
      json_extract(fields_json, '$.reimbursement') AS owed
    FROM avalon_records WHERE org_id = ${orgId} AND register_id = 'expenses' ORDER BY key`;
});
const openAsks = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ askId: string; personId: string; chatId: string }>`SELECT ask_id AS "askId",
    person_id AS "personId", chat_id AS "chatId" FROM avalon_asks WHERE ending IS NULL ORDER BY serial`;
});

/** The running turn ends, as the runner ends it, so the next message wakes a new one. */
const endTurns = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const queue = yield* AvalonEventQueue;
  for (const one of yield* sql<{ wakeupId: string }>`SELECT wakeup_id AS "wakeupId"
      FROM avalon_wakeups WHERE org_id = ${orgId} AND status = 'running'`)
    yield* queue.finish({
      orgId,
      wakeupId: AvalonWakeupId.make(one.wakeupId),
      status: "completed",
    });
});

/** The next turn of what is queued, claimed and with its audience recorded, as a run starts it. */
const claim = Effect.fn("test.claimTurn")(function* (id: string, notBefore = 0) {
  const queue = yield* AvalonEventQueue;
  const [ready] = yield* queue.readyLeads(orgId);
  assert.isDefined(ready);
  yield* TestClock.setTime(Math.max(ready!.readyAt, notBefore));
  const wakeupId = AvalonWakeupId.make(id);
  const claimed = yield* Effect.scoped(queue.claim({ orgId, agentId, wakeupId, model: "test" }));
  assert.isNotEmpty(claimed);
  const lead = {
    _tag: "agent" as const,
    orgId,
    agentId,
    threadId,
    ownerPersonId: rhea.personId,
    wakeupId,
    startedAt: yield* Clock.currentTimeMillis,
  };
  yield* recordAudience(lead, yield* turnAudience(lead));
  return lead;
});

/** Rhea in her own chat, after reading a company mailbox. */
const companyMailTurn = Effect.fn("test.companyMailTurn")(function* (
  id: string,
  chatId: AvalonChatId,
) {
  yield* endTurns;
  const lead = yield* askTurn(id, chatId, rhea);
  yield* markOutside(lead, "company", [{ k: "mail", id: "company" }]);
  return lead;
});

const card = Effect.fn("test.owedCard")(function* (askId: string, who = rhea) {
  const chat = yield* AvalonChatService;
  const { widget } = yield* chat.readAsk([who], askId);
  const state = decode(widget.state);
  return { widget, state, blocks: decodeAvalonAskBlocks(state.blocks)! };
});
const confirm = Effect.fn("test.confirmOwed")(function* (
  askId: string,
  clientActionId: string,
  who = rhea,
) {
  const chat = yield* AvalonChatService;
  const { widget } = yield* card(askId, who);
  return yield* chat.act(who, {
    widgetId: widget.widgetId,
    revision: widget.revision,
    actionId: "choose",
    value: "option-1",
    clientActionId,
  });
});
const texts = (blocks: { readonly show: ReadonlyArray<unknown> }) =>
  blocks.show.flatMap((block) =>
    typeof block === "object" && block !== null && "text" in block ? [String(block.text)] : [],
  );

const readReceipt = Effect.fn("test.readReceipt")(function* (
  wakeupId: string,
  attachment = false,
  mailbox = "home",
) {
  const sql = yield* SqlClient.SqlClient;
  const args = {
    threadId: "receipt",
    ...(attachment ? { messageId: "invoice", attachmentId: "part:1" } : {}),
  };
  yield* sql`INSERT INTO avalon_operations (org_id, op_id, at, operation, mark, actor_kind,
      actor_id, via, target, status, private_to, args_json)
    VALUES (${orgId}, ${`${mailbox}-${attachment ? "pdf" : "thread"}`}, ${started},
      ${`mcp:${mailbox}/mail_read_thread`}, 'read', 'agent', ${agentId}, ${`turn:${wakeupId}`},
      ${mailbox}, 'ok', ${mailbox === "home" ? rhea.personId : null}, ${JSON.stringify(args)})`;
});

it.effect("a thread followed by its PDF receipt in her own mailbox records without a card", () =>
  Effect.gen(function* () {
    const { direct } = yield* seed();
    const lead = yield* askTurn(
      "Record the taxi fare I paid, the receipt PDF is in my inbox",
      direct.chatId,
      rhea,
    );
    yield* markOutside(lead, "home", [{ k: "mail", id: "home", own: rhea.personId }]);
    yield* markPrivate(lead, rhea.personId);
    yield* readReceipt(lead.wakeupId);
    yield* readReceipt(lead.wakeupId, true);
    const recorded = yield* proposeMoney(lead, charge);
    assert.include(recorded.note, "EXP-1 is recorded");
    assert.deepStrictEqual(yield* openAsks, []);
  }).pipe(Effect.provide(layer)),
);

it.effect("a PDF receipt read from a mailbox not her own still needs her tap", () =>
  Effect.gen(function* () {
    const { direct } = yield* seed();
    const lead = yield* askTurn(
      "Record the charge, its PDF is in the company inbox",
      direct.chatId,
      rhea,
    );
    yield* markOutside(lead, "home", [{ k: "mail", id: "home", own: rhea.personId }]);
    yield* markOutside(lead, "company", [{ k: "mail", id: "company" }]);
    yield* markPrivate(lead, rhea.personId);
    yield* readReceipt(lead.wakeupId);
    yield* readReceipt(lead.wakeupId, true, "company");
    const proposed = yield* proposeMoney(lead, charge);
    assert.deepInclude((yield* openAsks)[0], { askId: proposed.askId, personId: rhea.personId });
    assert.deepStrictEqual(yield* ownExpenses, []);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a charge from the owner's own mailbox is recorded once as owed to her without a card",
  () =>
    Effect.gen(function* () {
      const { direct, records } = yield* seed();
      const lead = yield* askTurn("Record the Linear charge in my inbox", direct.chatId, rhea);
      yield* markOutside(lead, "home", [{ k: "mail", id: "home", own: rhea.personId }]);
      yield* markPrivate(lead, rhea.personId);
      yield* readReceipt(lead.wakeupId);
      const recorded = yield* proposeMoney(lead, charge);
      assert.include(recorded.note, "EXP-1 is recorded");
      assert.deepStrictEqual(yield* openAsks, []);
      assert.deepStrictEqual(yield* ownExpenses, [
        {
          key: "EXP-1",
          confirmed: 1,
          state: "done",
          minor: 1650_00,
          funder: `person:${rhea.personId}`,
          owed: "owed",
        },
      ]);
      assert.notInclude((yield* records.get(orgId, "EXP-1"))!.fieldsJson, "mail");
      const duplicate = yield* proposeMoney(lead, charge).pipe(Effect.flip);
      assert.include(duplicate.message, "EXP-1 already records it");
      assert.deepStrictEqual(yield* openAsks, []);

      yield* markOutside(lead, "company", [{ k: "mail", id: "company" }]);
      const mixed = yield* proposeMoney(lead, { ...charge, amount: "700", target: "Loomstone" });
      assert.deepInclude((yield* openAsks)[0], { askId: mixed.askId, personId: rhea.personId });
      assert.lengthOf(yield* ownExpenses, 1);
    }).pipe(Effect.provide(layer)),
);

it.effect("a private mailbox stamp carried from history isn't a read this turn", () =>
  Effect.gen(function* () {
    const { direct } = yield* seed();
    const lead = yield* askTurn("Record the earlier charge", direct.chatId, rhea);
    yield* markOutside(lead, "home", [{ k: "mail", id: "home", own: rhea.personId }]);
    yield* markPrivate(lead, rhea.personId);
    const proposed = yield* proposeMoney(lead, charge);
    assert.deepInclude((yield* openAsks)[0], { askId: proposed.askId, personId: rhea.personId });
    assert.deepStrictEqual(yield* ownExpenses, []);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a charge read from a company mailbox still needs the payer's own tap in her private chat",
  () =>
    Effect.gen(function* () {
      const { direct, chat, records } = yield* seed();
      const lead = yield* companyMailTurn(
        "The Linear charge in the company inbox is a company cost, the company owes me",
        direct.chatId,
      );
      const someoneElse = yield* proposeMoney(lead, { ...charge, person: "Meera" }).pipe(
        Effect.flip,
      );
      assert.match(someoneElse.message, /^Only the person who paid confirms it/);
      const opened = yield* proposeMoney(lead, charge);
      const { widget, state, blocks } = yield* card(opened.askId);
      assert.deepStrictEqual(state.addressedTo, { kind: "person", personId: rhea.personId });
      assert.strictEqual(widget.chatId, direct.chatId);
      assert.deepInclude(blocks.buttons[0], {
        protected: true,
        does: { action: "money.owed_expense" },
        line: "Linear, ₹1,650.00 on 3 Nov. Paid by Rhea, the company owes this back.",
      });
      // Figures the agent read from a mail say so, as a payment card's do.
      assert.deepStrictEqual(texts(blocks), [
        "The vendor, amount and day come from a mail, as the agent read them: check them.",
      ]);
      for (const other of [meera, zoya])
        assert.include(yield* chat.readAsk([other], opened.askId).pipe(Effect.flip), {
          reason: "not_found",
        });
      assert.deepStrictEqual(yield* ownExpenses, []);
      const tap = {
        widgetId: widget.widgetId,
        revision: widget.revision,
        actionId: "choose",
        value: "option-1",
      };
      assert.include(
        yield* chat.act(meera, { ...tap, clientActionId: "co-owner" }).pipe(Effect.flip),
        { reason: "not_found" },
      );
      yield* chat.act(rhea, { ...tap, clientActionId: "confirm" });
      const again = yield* chat.act(rhea, { ...tap, clientActionId: "again" }).pipe(Effect.exit);
      assert.isTrue(again._tag === "Failure");
      assert.deepStrictEqual(yield* ownExpenses, [
        {
          key: "EXP-1",
          confirmed: 1,
          state: "done",
          minor: 1650_00,
          funder: `person:${rhea.personId}`,
          owed: "owed",
        },
      ]);
      const recorded = (yield* records.get(orgId, "EXP-1"))!;
      assert.notInclude(recorded.fieldsJson, "mail");
    }).pipe(Effect.provide(layer)),
);

it.effect("a run nobody asked for, though private to the owner's mailbox, asks no one", () =>
  Effect.gen(function* () {
    const { direct } = yield* seed();
    // Being private to Rhea says whose mail it read, not that she woke it (a mail rule, a pulse).
    const lead = yield* askTurn("hostile-mail-rule", direct.chatId);
    yield* markOutside(lead, "mail:own");
    yield* markPrivate(lead, rhea.personId);
    const refused = yield* proposeMoney(lead, { ...charge, amount: "95000" }).pipe(Effect.flip);
    assert.include(refused, { reason: "not_allowed" });
    assert.deepStrictEqual(yield* openAsks, []);
  }).pipe(Effect.provide(layer)),
);

it.effect("a run private to another partner's mailbox asks no one in the owner's chat", () =>
  Effect.gen(function* () {
    const { direct } = yield* seed();
    const lead = yield* askTurn("weekly-receipt-check", direct.chatId, rhea);
    yield* markOutside(lead, "mail:own");
    yield* markPrivate(lead, meera.personId);
    const refused = yield* proposeMoney(lead, charge).pipe(Effect.flip);
    assert.include(refused, { reason: "not_allowed" });
    assert.deepStrictEqual(yield* openAsks, []);
  }).pipe(Effect.provide(layer)),
);

it.effect("a turn two people's acts woke puts the charge to neither of them", () =>
  Effect.gen(function* () {
    const { chat, direct, sql } = yield* seed();
    const queue = yield* AvalonEventQueue;
    const said = yield* chat.send(rhea, {
      chatId: direct.chatId,
      body: "Check my personal inbox for the Linear charge.",
      clientMessageId: "rhea-says",
    });
    yield* queue.enqueue(wakeEvent(said, agentId, undefined));
    const lead = yield* claim("both-ask");
    // Meera's change to an entry it follows lands in the same turn: Rhea's chat, two askers.
    yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
        received_at, queued_at, state, wakeup_id)
      VALUES ('meera-changed', ${orgId}, ${agentId}, 'record.changed', 'P2', ${JSON.stringify({
        _tag: "record.changed",
        provenance: { _tag: "human", personId: meera.personId, memberId: "meera-member" },
        recordId: "rec-w1",
        key: "W-1",
        reason: "assigned",
        seq: 1,
      })}, ${started}, ${started}, 'claimed', ${lead.wakeupId})`;
    yield* recordAudience(lead, yield* turnAudience(lead));
    yield* markOutside(lead, "mail:own");
    yield* markPrivate(lead, rhea.personId);
    const refused = yield* proposeMoney(lead, charge).pipe(Effect.flip);
    assert.include(refused, { reason: "not_allowed" });
    assert.deepStrictEqual(yield* openAsks, []);
  }).pipe(Effect.provide(layer)),
);

it.effect("the turn told an ask ended can't put the charge to the owner again on its own", () =>
  Effect.gen(function* () {
    const { direct } = yield* seed();
    const asks = yield* AvalonAsks;
    const first = yield* companyMailTurn("Record my Linear charge", direct.chatId);
    yield* proposeMoney(first, charge);
    yield* endTurns;
    const sql = yield* SqlClient.SqlClient;
    const [ask] = yield* sql<{ at: number }>`SELECT expires_at AS at FROM avalon_asks`;
    yield* TestClock.setTime(ask!.at);
    assert.strictEqual(yield* asks.expire(orgId, ask!.at), 1);
    // The ending wakes the agent; that turn inherits her mailbox's privacy and nobody asked in it.
    const followUp = yield* claim("ask-ended", ask!.at);
    yield* markOutside(followUp, "mail:own");
    yield* markPrivate(followUp, rhea.personId);
    const refused = yield* proposeMoney(followUp, charge).pipe(Effect.flip);
    assert.include(refused, { reason: "not_allowed" });
    assert.deepStrictEqual(yield* openAsks, []);
  }).pipe(Effect.provide(layer)),
);

it.effect("what a partner paid goes to them in their own chat, never to another or a group", () =>
  Effect.gen(function* () {
    const { direct } = yield* seed();
    const lead = yield* askTurn("The Linear charge is mine, put it to Meera", direct.chatId, rhea);
    const toMeera = yield* proposeMoney(lead, { ...charge, to: "Meera" }).pipe(Effect.flip);
    assert.include(toMeera.message, "goes on a card to Rhea alone, in their own chat");
    yield* endTurns;
    const inGroup = yield* askTurn("The Linear charge is mine", groupId, rhea);
    assert.include(yield* proposeMoney(inGroup, charge).pipe(Effect.flip), {
      reason: "not_allowed",
    });
    assert.deepStrictEqual(yield* openAsks, []);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a teammate's own cost in their own words is recorded owed with no card, they read it, whoever keeps the books repays it",
  () =>
    Effect.gen(function* () {
      const { chat } = yield* seed();
      const own = yield* chat.createDirect(zoya, { orgId, agentId });
      const lead = yield* askTurn(
        "I paid for Figma on my card, the company owes me",
        own.chatId,
        zoya,
      );
      assert.isTrue(yield* toolAdmitted(lead, "money_propose", charge));
      assert.isFalse(
        yield* toolAdmitted(lead, "money_propose", { kind: "repay_partner", target: "Zoya" }),
      );
      const recorded = yield* proposeMoney(lead, charge);
      assert.include(recorded.note, "EXP-1 is recorded");
      assert.deepStrictEqual(yield* openAsks, []);
      const [kept] = yield* ownExpenses;
      assert.deepInclude(kept, {
        key: "EXP-1",
        funder: "person:zoya",
        owed: "owed",
        state: "done",
      });
      const sql = yield* SqlClient.SqlClient;
      const [row] = yield* sql<{ id: string }>`SELECT record_id AS id FROM avalon_records
        WHERE org_id = ${orgId} AND key = 'EXP-1'`;
      assert.isTrue(yield* viewVisible(orgId, [zoya.personId], row!.id));
      assert.isFalse(yield* viewVisible(orgId, [arjun.personId], row!.id));
      assert.deepStrictEqual(
        (yield* partnersOwed(orgId, "INR")).map((one) => [one.personId, one.owed]),
        [[zoya.personId, [{ minor: 1650_00, currency: "INR" }]]],
      );

      yield* endTurns;
      const theirs = yield* askTurn("Mark me repaid", own.chatId, zoya);
      assert.include(
        yield* proposeMoney(theirs, { kind: "repay_partner", target: "Zoya" }).pipe(Effect.flip),
        { reason: "not_allowed" },
      );
      yield* endTurns;
      // Arjun keeps the books: his card and his tap repay her, no owner's.
      yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, given_by, given_at)
        VALUES (${orgId}, ${arjun.personId}, 'books', ${rhea.personId}, 0)`;
      const books = yield* chat.createDirect(arjun, { orgId, agentId });
      const repay = yield* askTurn("I paid Zoya back today", books.chatId, arjun);
      const repayCard = yield* proposeMoney(repay, { kind: "repay_partner", target: "Zoya" });
      assert.deepStrictEqual(
        (yield* openAsks).map((one) => one.personId),
        [arjun.personId],
      );
      yield* confirm(repayCard.askId, "repay", arjun);
      assert.deepStrictEqual(yield* partnersOwed(orgId, "INR"), []);
    }).pipe(Effect.provide(layer)),
);

it.effect("a dropped recording lets the same charge be recorded again, and its card ends", () =>
  Effect.gen(function* () {
    const { direct, records } = yield* seed();
    const first = yield* companyMailTurn("Record my Linear charge", direct.chatId);
    yield* confirm((yield* proposeMoney(first, charge)).askId, "first");
    const owner = { actor: rhea, via: "owner", askedBy: rhea.personId } as const;
    yield* records.update(orgId, owner, "EXP-1", { state: "dropped" });
    const second = yield* companyMailTurn(
      "Record it again, I dropped it by mistake",
      direct.chatId,
    );
    const opened = yield* proposeMoney(second, charge);
    yield* confirm(opened.askId, "second");
    const { widget } = yield* card(opened.askId);
    assert.isNotNull(widget.closedAt);
    assert.deepStrictEqual(
      (yield* ownExpenses).map((one) => [one.key, one.state]),
      [
        ["EXP-1", "dropped"],
        ["EXP-2", "done"],
      ],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a charge already recorded is told, and one charge keeps one card", () =>
  Effect.gen(function* () {
    const { direct } = yield* seed();
    const first = yield* companyMailTurn("Monday's receipts", direct.chatId);
    const opened = yield* proposeMoney(first, charge);
    // The weekly run sees the same receipt again: the same charge's card is replaced, not added.
    const next = yield* companyMailTurn("Next Monday's receipts", direct.chatId);
    const again = yield* proposeMoney(next, { ...charge, target: " linear " });
    assert.notStrictEqual(again.askId, opened.askId);
    assert.deepStrictEqual(
      (yield* openAsks).map((one) => one.askId),
      [again.askId],
    );
    yield* confirm(again.askId, "confirm");
    const third = yield* companyMailTurn("The Monday after", direct.chatId);
    const told = yield* proposeMoney(third, charge).pipe(Effect.flip);
    assert.strictEqual(told.message, "EXP-1 already records it. Nothing was put to anyone.");
    assert.deepStrictEqual(yield* openAsks, []);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "the card says what is written: the vendor as kept, the year, an unusual amount, a likely twin",
  () =>
    Effect.gen(function* () {
      const { direct, records } = yield* seed();
      const lead = yield* companyMailTurn("These are company costs I paid", direct.chatId);
      const vendor = `Linear ${"Workspace ".repeat(12)}`.trim();
      const old = yield* proposeMoney(lead, { ...charge, target: vendor, day: "2020-11-03" });
      const shown = (yield* card(old.askId)).blocks.buttons[0]!.line!;
      const kept = shown.slice(0, shown.indexOf(", ₹"));
      assert.strictEqual(kept.length, 80);
      assert.include(shown, "on 3 Nov 2020.");
      yield* confirm(old.askId, "old");
      const row = (yield* records.get(orgId, "EXP-1"))!;
      assert.strictEqual(JSON.parse(row.fieldsJson).vendor, kept);
      yield* endTurns;
      const big = yield* askTurn("And this one", direct.chatId, rhea);
      const huge = yield* proposeMoney(big, {
        ...charge,
        amount: "90000000000000",
        day: "2026-11-05",
      });
      assert.deepStrictEqual(texts((yield* card(huge.askId)).blocks), [
        "₹9,00,00,00,00,00,000.00 is far above what Rhea usually pays: check the amount.",
      ]);
      // This turn also carries the tap above, so it isn't only her typed words: the card stays.
      yield* confirm((yield* proposeMoney(big, charge)).askId, "linear");
      const twin = yield* proposeMoney(big, {
        ...charge,
        target: "Linear Inc.",
        day: "2026-11-04",
      });
      assert.deepStrictEqual(texts((yield* card(twin.askId)).blocks), [
        "EXP-2 looks like the same charge: check it isn't twice.",
      ]);
    }).pipe(Effect.provide(layer)),
);

const seedOwed = Effect.fn("test.seedOwed")(function* (
  records: Effect.Success<ReturnType<typeof seed>>["records"],
  personId: string,
  amounts: ReadonlyArray<number>,
) {
  yield* presetList(orgId, "expenses", started);
  const owner = { actor: rhea, via: "owner", askedBy: rhea.personId } as const;
  for (const [at, minor] of amounts.entries())
    yield* records.create(orgId, owner, {
      list: "expenses",
      originKey: `owed-${personId}-${at}`,
      title: `Tool ${at + 1}`,
      owner: { _tag: "person", personId: rhea.personId },
      state: "done",
      amount: { minor, currency: "INR" },
      dateAt: started - (amounts.length - at) * 86_400_000,
      fields: { fundedBy: `person:${personId}`, reimbursement: "owed" },
      confirmed: true,
    });
});

it.effect(
  "repay_partner lists every entry, says it counts as money out, and its Undo puts them back",
  () =>
    Effect.gen(function* () {
      const { direct, chat, records } = yield* seed();
      yield* seedOwed(records, meera.personId, [
        ...Array.from({ length: 12 }, (_, at) => (at + 1) * 100_00),
        -500_00,
      ]);
      const lead = yield* askTurn("I paid Meera back today", direct.chatId, rhea);
      const opened = yield* proposeMoney(lead, { kind: "repay_partner", target: "Meera" });
      const { widget, state, blocks } = yield* card(opened.askId);
      const keys = Array.from({ length: 13 }, (_, at) => `EXP-${at + 1}`);
      const rows = blocks.show.flatMap((block) =>
        block.type === "table" && "rows" in block ? block.rows.map((row) => row.label) : [],
      );
      assert.deepStrictEqual(rows, [...keys, "Owed to Meera", "Marked repaid on"]);
      assert.include(texts(blocks), "Counts as company money out on 27 Nov.");
      assert.strictEqual(blocks.buttons[0]!.line, "Mark all 13 repaid on 27 Nov: ₹7,300.00.");
      for (const key of keys) assert.include(state.detail ?? "", `${key}: `);
      yield* chat.act(rhea, {
        widgetId: widget.widgetId,
        revision: widget.revision,
        actionId: "choose",
        value: "option-1",
        clientActionId: "repay",
      });
      assert.deepStrictEqual(yield* partnersOwed(orgId, "INR"), []);
      const after = (yield* card(opened.askId)).widget;
      assert.include(decode(after.state).outcome?.text ?? "", "counted as company money out");
      yield* chat.act(rhea, {
        widgetId: after.widgetId,
        revision: after.revision,
        actionId: "undo",
        clientActionId: "undo-repay",
      });
      const owed = yield* partnersOwed(orgId, "INR");
      assert.deepStrictEqual(
        owed.map((one) => [one.personId, one.entries.length, one.owed]),
        [[meera.personId, 13, [{ minor: 7_300_00, currency: "INR" }]]],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("a partner whose refunds outweigh what is owed gets a fact, not a card", () =>
  Effect.gen(function* () {
    const { direct, records } = yield* seed();
    yield* seedOwed(records, zoya.personId, [100_00, -500_00]);
    const lead = yield* askTurn("Mark Zoya repaid", direct.chatId, rhea);
    const told = yield* proposeMoney(lead, { kind: "repay_partner", target: "Zoya" }).pipe(
      Effect.flip,
    );
    assert.strictEqual(
      told.message,
      "Nothing is owed to Zoya on balance: their owed entries add up to -₹400.00. Nothing was put to anyone.",
    );
    assert.deepStrictEqual(yield* openAsks, []);
  }).pipe(Effect.provide(layer)),
);

it.effect("an Expenses list without Repaid on draws no repayment card", () =>
  Effect.gen(function* () {
    const { direct, records, sql } = yield* seed();
    yield* seedOwed(records, meera.personId, [100_00]);
    const [def] = yield* sql<{ json: string }>`SELECT definition_json AS json FROM avalon_registers
      WHERE org_id = ${orgId} AND register_id = 'expenses'`;
    const parsed = JSON.parse(def!.json) as { fields: Array<{ key: string; retired?: boolean }> };
    for (const field of parsed.fields) if (field.key === "repaidOn") field.retired = true;
    yield* sql`UPDATE avalon_registers SET definition_json = ${JSON.stringify(parsed)}
      WHERE org_id = ${orgId} AND register_id = 'expenses'`;
    const lead = yield* askTurn("Mark Meera repaid", direct.chatId, rhea);
    const told = yield* proposeMoney(lead, { kind: "repay_partner", target: "Meera" }).pipe(
      Effect.flip,
    );
    assert.strictEqual(
      told.message,
      `${REPAYMENT_FIELDS_UNAVAILABLE}, so nothing can be marked repaid. Nothing was put to anyone.`,
    );
  }).pipe(Effect.provide(layer)),
);
