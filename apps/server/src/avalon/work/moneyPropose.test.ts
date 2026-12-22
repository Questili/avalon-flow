import { assert, it } from "@effect/vitest";
import {
  decodeAvalonAskBlocks,
  AvalonChatId,
  AvalonChoiceCardState,
  AvalonMemberId,
  type AvalonWakeupId,
  type AvalonWidget,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { DAY_MS } from "../durations.ts";
import * as CreditNotes from "../gendocs/creditNotes.ts";
import { AvalonEventQueue } from "../lead/AvalonEventQueue.ts";
import { markOutside, outsideSource } from "../lead/OutsideContent.ts";
import { closeSubject } from "../open/closeSubject.ts";
import { openAskLines } from "../questions/AvalonAsks.ts";
import {
  agentId,
  arjun,
  askTurn,
  at,
  layer,
  meera,
  orgId,
  rhea,
  seed,
  started,
  zoya,
} from "../questions/AvalonAsks.testkit.ts";
import { drawOf } from "../widgets/actionCatalogue.ts";
import { proposeIssue, proposeMoney } from "./moneyPropose.ts";
import * as OwnerWork from "./ownerWork.ts";
import { defineList, proposalFor } from "./registers.ts";
import { turnSensitive } from "./sensitiveReads.ts";
import { ensureBankList } from "./statements/bankList.ts";
import { drawBill, recordBill } from "./statements/billCard.ts";

const decode = Schema.decodeUnknownSync(AvalonChoiceCardState);

it.effect("a bank payment proposal is protected, Avalon-written, and only records once", () =>
  Effect.gen(function* () {
    const { direct, chat, records, sql } = yield* seed();
    const writer = {
      actor: { _tag: "person", personId: rhea.personId },
      askedBy: rhea.personId,
      via: "owner",
    } as const;
    const owner = { _tag: "person", personId: rhea.personId } as const;
    const { row: client } = yield* records.create(orgId, writer, {
      list: "clients",
      title: "Juniper Cold Chain",
      owner,
      originKey: "client",
    });
    yield* defineList(orgId, yield* proposalFor(orgId, { template: "invoices" }), started);
    const { row: invoice } = yield* records.create(orgId, writer, {
      list: "invoices",
      title: "Shipment audit",
      owner,
      partyId: client.recordId,
      amount: { minor: 400_00, currency: "INR" },
      originKey: "invoice",
    });
    yield* sql`UPDATE avalon_records SET state = 'waiting', date_at = ${started - 10 * DAY_MS},
      fields_json = json_set(fields_json, '$.number', 'TID-1')
      WHERE org_id = ${orgId} AND record_id = ${invoice.recordId}`;
    const bankList = yield* ensureBankList(orgId, started);
    const { row: credit } = yield* records.create(
      orgId,
      { actor: { _tag: "system" }, via: "owner" },
      {
        list: bankList.id,
        title: "CR JUNIPER COLD CHAIN TID-1",
        owner,
        amount: { minor: 400_00, currency: "INR" },
        dateAt: started - DAY_MS,
        fields: { direction: "credit", reference: "INVENTED-00001", account: "Invented Bank 0001" },
        originKey: "credit",
      },
    );
    const lead = yield* askTurn("bank-check", direct.chatId);
    const input = { kind: "record_payment", target: credit.key };
    const opened = yield* proposeMoney(lead, input);
    const { widget } = yield* chat.readAsk([meera], opened.askId);
    const state = decode(widget.state);
    assert.deepStrictEqual(state.addressedTo, { kind: "owner_level" });
    const blocks = decodeAvalonAskBlocks(state.blocks)!;
    assert.deepInclude(blocks.buttons[0], {
      main: true,
      protected: true,
      does: { action: "money.record_payment" },
    });
    assert.match(blocks.buttons[0]!.label, /^Record .* TID-1$/);
    assert.include(blocks.buttons[0]!.line!, credit.key);
    assert.deepInclude(blocks.buttons[1], { label: "Not now", does: "answer" });
    assert.isTrue(yield* turnSensitive(orgId, lead.wakeupId));
    // The figures it showed aren't followed by the session's change notes: the next turn starts fresh.
    const [carry] = yield* sql<{ ends: string | null }>`SELECT
        json_extract(carry_json, '$.endsCarry') AS ends FROM avalon_wakeups WHERE wakeup_id = ${lead.wakeupId}`;
    assert.strictEqual(carry?.ends, "sensitive_read");
    const tap = {
      widgetId: widget.widgetId,
      revision: widget.revision,
      actionId: "choose",
      value: "option-1",
    };
    const refused = yield* chat.act(zoya, { ...tap, clientActionId: "member" }).pipe(Effect.flip);
    assert.include(refused, { reason: "not_found" });
    assert.strictEqual((yield* records.get(orgId, invoice.key))!.paid, 0);
    yield* chat.act(meera, { ...tap, clientActionId: "co-owner" });
    yield* chat.act(rhea, { ...tap, clientActionId: "second" }).pipe(Effect.exit);
    const again = yield* proposeMoney(lead, input);
    assert.strictEqual(again.askId, opened.askId);
    assert.match(again.note, /^Already asked, unchanged:/);
    assert.strictEqual((yield* records.get(orgId, invoice.key))!.paid, 400_00);
    assert.deepStrictEqual(
      yield* sql`SELECT created_by_id AS person FROM avalon_record_payments WHERE org_id = ${orgId}`,
      [{ person: meera.personId }],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("lists valid kinds and refuses a different addressee after outside text", () =>
  Effect.gen(function* () {
    const { direct } = yield* seed();
    const lead = yield* askTurn("Check the payment?", direct.chatId, rhea);
    const refuse = (kind: string, to?: string) =>
      proposeMoney(lead, { kind, target: "BNK-1", ...(to === undefined ? {} : { to }) }).pipe(
        Effect.flip,
      );
    const unknown = yield* refuse("move_cash");
    assert.match(unknown.message, /^Kinds: .*record_payment.*bank_line_change/);
    assert.strictEqual(
      (yield* refuse("handed_over")).message,
      "Nothing was put to anyone: that kind isn't built yet. Say in one line that this change can't be made from here yet, and leave the entry as it is.",
    );
    assert.strictEqual(
      (yield* refuse("invoice_amount")).message,
      "Use kind, target, amount, to for this kind.",
    );
    yield* markOutside(lead, "mail:test");
    assert.strictEqual(
      (yield* refuse("record_payment", "Meera")).message,
      "This turn read outside text, so it can only ask Rhea here.",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "invoice_amount posts a before/after card; Meera's tap changes it once; a payment recorded since makes the tap refuse",
  () =>
    Effect.gen(function* () {
      const { direct, chat, records, sql } = yield* seed();
      const writer = {
        actor: { _tag: "person", personId: rhea.personId },
        askedBy: rhea.personId,
        via: "owner",
      } as const;
      const owner = { _tag: "person", personId: rhea.personId } as const;
      yield* defineList(orgId, yield* proposalFor(orgId, { template: "invoices" }), started);
      const { row: invoice } = yield* records.create(orgId, writer, {
        list: "invoices",
        title: "Juniper Cold Chain cold storage",
        owner,
        amount: { minor: 400_00, currency: "INR" },
        originKey: "invoice",
      });
      yield* sql`UPDATE avalon_records SET state = 'waiting', date_at = ${started - 10 * DAY_MS},
        fields_json = json_set(fields_json, '$.number', 'INV/26-27/031')
        WHERE org_id = ${orgId} AND record_id = ${invoice.recordId}`;
      const lead = yield* askTurn("Juniper's invoice should be 450", direct.chatId);
      const opened = yield* proposeMoney(lead, {
        kind: "invoice_amount",
        target: invoice.key,
        amount: "450",
      });
      const { widget } = yield* chat.readAsk([meera], opened.askId);
      const state = decode(widget.state);
      assert.deepStrictEqual(state.addressedTo, { kind: "owner_level" });
      const blocks = decodeAvalonAskBlocks(state.blocks)!;
      assert.deepStrictEqual(blocks.show[0], {
        type: "table",
        rows: [
          { label: "Amount", value: "₹450.00", was: "₹400.00" },
          { label: "Still owed", value: "₹450.00", was: "₹400.00" },
        ],
        fallback: "INV/26-27/031: ₹400.00 becomes ₹450.00; ₹450.00 stays owed on it",
      });
      assert.include(state.detail, "Amount: ₹400.00 → ₹450.00");
      assert.deepInclude(blocks.buttons[0], {
        label: "Change INV/26-27/031 to ₹450.00",
        main: true,
        protected: true,
        does: { action: "money.invoice_amount" },
      });
      const tap = (card: Pick<AvalonWidget, "widgetId" | "revision">) => ({
        widgetId: card.widgetId,
        revision: card.revision,
        actionId: "choose",
        value: "option-1",
      });
      const first = tap(widget);
      const refused = yield* chat
        .act(zoya, { ...first, clientActionId: "member" })
        .pipe(Effect.flip);
      assert.include(refused, { reason: "not_found" });
      yield* chat.act(meera, { ...first, clientActionId: "co-owner" });
      yield* chat.act(rhea, { ...first, clientActionId: "again" }).pipe(Effect.exit);
      const changed = (yield* records.get(orgId, invoice.key))!;
      assert.strictEqual(changed.amountMinor, 450_00);
      assert.include(changed.fieldsJson, "INV/26-27/031");
      assert.deepStrictEqual(
        yield* sql`SELECT actor_id AS actor FROM avalon_record_changes
          WHERE org_id = ${orgId} AND record_id = ${invoice.recordId} AND rev > ${invoice.rev}
            AND EXISTS (SELECT 1 FROM json_each(fields_json) f
              WHERE json_extract(f.value, '$.field') = 'amount')`,
        [{ actor: meera.personId }],
      );

      const later = yield* proposeMoney(lead, {
        kind: "invoice_amount",
        target: invoice.key,
        amount: "500",
      });
      const card = (yield* chat.readAsk([meera], later.askId)).widget;
      yield* records.pay(orgId, writer, invoice.key, {
        amount: { minor: 100_00, currency: "INR" },
        paidOn: "2026-11-26",
        originKey: "juniper-part",
      });
      yield* chat.act(meera, { ...tap(card), clientActionId: "after-payment" }).pipe(Effect.exit);
      assert.strictEqual((yield* records.get(orgId, invoice.key))!.amountMinor, 450_00);
    }).pipe(Effect.provide(layer)),
);

/** Rhea's records: Juniper Cold Chain with an issued invoice of `minor` (none for null). */
const juniperInvoice = Effect.fn("test.juniperInvoice")(function* (minor: number | null) {
  const seeded = yield* seed();
  const { records, sql } = seeded;
  const writer = {
    actor: { _tag: "person", personId: rhea.personId },
    askedBy: rhea.personId,
    via: "owner",
  } as const;
  const owner = { _tag: "person", personId: rhea.personId } as const;
  yield* defineList(orgId, yield* proposalFor(orgId, { template: "invoices" }), started);
  const { row: client } = yield* records.create(orgId, writer, {
    list: "clients",
    title: "Juniper Cold Chain",
    owner,
    originKey: "client",
  });
  const { row: invoice } = yield* records.create(orgId, writer, {
    list: "invoices",
    title: "Shipment audit",
    owner,
    partyId: client.recordId,
    ...(minor === null ? {} : { amount: { minor, currency: "INR" } }),
    originKey: "invoice",
  });
  yield* sql`UPDATE avalon_records SET state = 'waiting', date_at = ${started - 10 * DAY_MS},
    fields_json = json_set(fields_json, '$.number', 'INV/26-27/031')
    WHERE org_id = ${orgId} AND record_id = ${invoice.recordId}`;
  return { ...seeded, writer, owner, client, invoice };
});

const tapOf = (card: Pick<AvalonWidget, "widgetId" | "revision">, clientActionId: string) => ({
  widgetId: card.widgetId,
  revision: card.revision,
  actionId: "choose",
  value: "option-1",
  clientActionId,
});

it.effect(
  "a bank payment card drawn for one client records nothing once the invoice moves to another",
  () =>
    Effect.gen(function* () {
      const { direct, chat, records, writer, owner, invoice } = yield* juniperInvoice(400_00);
      const bankList = yield* ensureBankList(orgId, started);
      const { row: credit } = yield* records.create(
        orgId,
        { actor: { _tag: "system" }, via: "owner" },
        {
          list: bankList.id,
          title: "CR JUNIPER COLD CHAIN INV/26-27/031",
          owner,
          amount: { minor: 400_00, currency: "INR" },
          dateAt: started - DAY_MS,
          fields: {
            direction: "credit",
            reference: "INVENTED-00031",
            account: "Invented Bank 0001",
          },
          originKey: "credit",
        },
      );
      const lead = yield* askTurn("bank-check", direct.chatId);
      const opened = yield* proposeMoney(lead, { kind: "record_payment", target: credit.key });
      const { widget } = yield* chat.readAsk([meera], opened.askId);
      const { row: other } = yield* records.create(orgId, writer, {
        list: "clients",
        title: "Meridian Reefers",
        owner,
        originKey: "other-client",
      });
      yield* records.update(orgId, writer, invoice.key, { partyId: other.recordId });
      yield* chat.act(meera, tapOf(widget, "after-move")).pipe(Effect.exit);
      assert.strictEqual((yield* records.get(orgId, invoice.key))!.paid, 0);
    }).pipe(Effect.provide(layer)),
);

it.effect("invoice_amount puts a first amount on an issued invoice that has none, on a card", () =>
  Effect.gen(function* () {
    const { direct, chat, records, invoice } = yield* juniperInvoice(null);
    const lead = yield* askTurn("INV/26-27/031 is 450", direct.chatId);
    const opened = yield* proposeMoney(lead, {
      kind: "invoice_amount",
      target: invoice.key,
      amount: "450",
    });
    const { widget } = yield* chat.readAsk([meera], opened.askId);
    const state = decode(widget.state);
    const blocks = decodeAvalonAskBlocks(state.blocks)!;
    assert.deepStrictEqual(blocks.show[0], {
      type: "table",
      rows: [
        { label: "Amount", value: "₹450.00", was: "No amount" },
        { label: "Still owed", value: "₹450.00", was: "Nothing" },
      ],
      fallback: "INV/26-27/031: no amount yet becomes ₹450.00; ₹450.00 stays owed on it",
    });
    yield* chat.act(meera, tapOf(widget, "first-amount"));
    assert.strictEqual((yield* records.get(orgId, invoice.key))!.amountMinor, 450_00);
  }).pipe(Effect.provide(layer)),
);

it.effect("a payment correction card states the old and new figures in every client's text", () =>
  Effect.gen(function* () {
    const { direct, chat, records, writer, invoice } = yield* juniperInvoice(400_00);
    const paid = yield* records.pay(orgId, writer, invoice.key, {
      amount: { minor: 350_00, currency: "INR" },
      paidOn: "2026-11-20",
      originKey: "manual",
    });
    const lead = yield* askTurn("It was 300, not 350", direct.chatId);
    const opened = yield* proposeMoney(lead, {
      kind: "correct_payment",
      target: `${invoice.key} ${paid.paymentId}`,
      amount: "300",
    });
    const { widget } = yield* chat.readAsk([meera], opened.askId);
    const state = decode(widget.state);
    const blocks = decodeAvalonAskBlocks(state.blocks)!;
    for (const text of [state.detail ?? "", blocks.buttons[0]!.line ?? ""]) {
      assert.include(text, "₹350.00");
      assert.include(text, "₹300.00");
    }
    yield* chat.act(meera, tapOf(widget, "correct"));
    assert.deepStrictEqual((yield* records.get(orgId, invoice.key))!.paid, 300_00);
  }).pipe(Effect.provide(layer)),
);

/** A bank credit from Juniper Cold Chain citing INV/26-27/031, as Avalon's statement read it. */
const juniperCredit = Effect.fn("test.juniperCredit")(function* (
  records: Effect.Success<ReturnType<typeof seed>>["records"],
  owner: { readonly _tag: "person"; readonly personId: typeof rhea.personId },
  minor: number,
) {
  const bankList = yield* ensureBankList(orgId, started);
  const { row } = yield* records.create(
    orgId,
    { actor: { _tag: "system" }, via: "owner" },
    {
      list: bankList.id,
      title: "CR JUNIPER COLD CHAIN INV/26-27/031",
      owner,
      amount: { minor, currency: "INR" },
      dateAt: started - DAY_MS,
      fields: { direction: "credit", reference: "INVENTED-00031", account: "Invented Bank 0001" },
      originKey: "credit",
    },
  );
  return row;
});

it.effect(
  "an open bank payment card with no invoice binding closes as stale, records nothing, tells its bank line again, and a fresh card records once",
  () =>
    Effect.gen(function* () {
      const { direct, chat, records, sql, owner, invoice } = yield* juniperInvoice(400_00);
      const credit = yield* juniperCredit(records, owner, 400_00);
      const lead = yield* askTurn("bank-check", direct.chatId);
      const old = yield* proposeMoney(lead, { kind: "record_payment", target: credit.key });
      const { widget } = yield* chat.readAsk([meera], old.askId);
      // The bank line as Pulse left it once told and woken for.
      const fact = `payment_seen:${credit.key}`;
      yield* sql`INSERT INTO avalon_pulse_facts (org_id, fact_key, sense, first_seen_at, last_seen_at, woke_at)
        VALUES (${orgId}, ${fact}, 'payment_seen', ${started}, ${started}, ${started})`;
      yield* sql`INSERT INTO avalon_pulse_told (org_id, fact_key, person_id, event_id, sig, told_at)
        VALUES (${orgId}, ${fact}, ${rhea.personId}, 'invented-told', 'invented-sig', ${started})`;
      // As drawn before the binding existed: the same card, without its sealed invoice.
      yield* sql`UPDATE avalon_card_plans SET plan_json = json_remove(plan_json, '$.invoiceAt')
        WHERE org_id = ${orgId} AND widget_id = ${widget.widgetId}`;
      yield* chat.act(meera, tapOf(widget, "old-card")).pipe(Effect.exit);
      assert.strictEqual((yield* records.get(orgId, invoice.key))!.paid, 0);
      assert.deepStrictEqual(
        yield* sql`SELECT ending FROM avalon_asks WHERE ask_id = ${old.askId}`,
        [{ ending: "moot" }],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT woke_at AS wokeAt, (SELECT COUNT(*) FROM avalon_pulse_told t
          WHERE t.org_id = f.org_id AND t.fact_key = f.fact_key) AS told
          FROM avalon_pulse_facts f WHERE org_id = ${orgId} AND fact_key = ${fact}`,
        [{ wokeAt: null, told: 0 }],
      );
      // The next pass offers the fresh card: closing this one readies no agent to draw another.
      const queue = yield* AvalonEventQueue;
      yield* queue.finish({ orgId, wakeupId: lead.wakeupId, status: "completed" });
      assert.deepStrictEqual(yield* queue.readyLeads(orgId), []);
      const fresh = yield* proposeMoney(yield* askTurn("bank-check again", direct.chatId), {
        kind: "record_payment",
        target: credit.key,
      });
      assert.notStrictEqual(fresh.askId, old.askId);
      const card = (yield* chat.readAsk([meera], fresh.askId)).widget;
      yield* chat.act(meera, tapOf(card, "fresh-card"));
      yield* chat.act(rhea, tapOf(card, "fresh-again")).pipe(Effect.exit);
      assert.strictEqual((yield* records.get(orgId, invoice.key))!.paid, 400_00);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a split payment card refuses the whole write when one invoice's number changed since it was drawn",
  () =>
    Effect.gen(function* () {
      const { direct, chat, records, sql, writer, owner, client, invoice } =
        yield* juniperInvoice(400_00);
      const { row: second } = yield* records.create(orgId, writer, {
        list: "invoices",
        title: "Reefer hire",
        owner,
        partyId: client.recordId,
        amount: { minor: 200_00, currency: "INR" },
        originKey: "second-invoice",
      });
      yield* sql`UPDATE avalon_records SET state = 'waiting', date_at = ${started - 9 * DAY_MS},
        fields_json = json_set(fields_json, '$.number', 'REEFER-32')
        WHERE org_id = ${orgId} AND record_id = ${second.recordId}`;
      const credit = yield* juniperCredit(records, owner, 600_00);
      const lead = yield* askTurn("bank-check", direct.chatId);
      const opened = yield* proposeMoney(lead, {
        kind: "record_payment",
        target: `${credit.key} ${invoice.key} ${second.key}`,
      });
      const { widget } = yield* chat.readAsk([meera], opened.askId);
      yield* records.update(orgId, writer, second.key, { fields: { number: "FREEZER-32" } });
      yield* chat.act(meera, tapOf(widget, "split")).pipe(Effect.exit);
      assert.deepStrictEqual(
        [
          (yield* records.get(orgId, invoice.key))!.paid,
          (yield* records.get(orgId, second.key))!.paid,
        ],
        [0, 0],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "an open correction card drawn without its figures closes as stale and changes nothing",
  () =>
    Effect.gen(function* () {
      const { direct, chat, records, sql, writer, invoice } = yield* juniperInvoice(400_00);
      const paid = yield* records.pay(orgId, writer, invoice.key, {
        amount: { minor: 350_00, currency: "INR" },
        paidOn: "2026-11-20",
        originKey: "manual",
      });
      const lead = yield* askTurn("It was 300, not 350", direct.chatId);
      const opened = yield* proposeMoney(lead, {
        kind: "correct_payment",
        target: `${invoice.key} ${paid.paymentId}`,
        amount: "300",
      });
      const { widget } = yield* chat.readAsk([meera], opened.askId);
      // As drawn before a correction card carried its before and after.
      yield* sql`UPDATE avalon_card_plans
        SET plan_json = json_remove(plan_json, '$.was', '$.now')
        WHERE org_id = ${orgId} AND widget_id = ${widget.widgetId}`;
      yield* chat.act(meera, tapOf(widget, "old-correction")).pipe(Effect.exit);
      assert.strictEqual((yield* records.get(orgId, invoice.key))!.paid, 350_00);
      assert.deepStrictEqual(
        yield* sql`SELECT ending FROM avalon_asks WHERE org_id = ${orgId} AND ask_id = ${opened.askId}`,
        [{ ending: "moot" }],
      );
    }).pipe(Effect.provide(layer)),
);

/** Everything a card shows a person, in any client: question, detail, buttons and facts. */
const cardText = (widget: Pick<AvalonWidget, "state">) => {
  const state = decode(widget.state);
  const blocks = decodeAvalonAskBlocks(state.blocks)!;
  return [
    state.question ?? "",
    state.detail ?? "",
    ...blocks.buttons.map((one) => `${one.label} ${one.line ?? ""}`),
    ...blocks.show.map((one) => JSON.stringify(one)),
  ].join("\n");
};

it.effect(
  "an invoice_amount card says when its tap marks the invoice paid in full, or owed again",
  () =>
    Effect.gen(function* () {
      const { direct, chat, records, writer, invoice } = yield* juniperInvoice(400_00);
      yield* records.pay(orgId, writer, invoice.key, {
        amount: { minor: 300_00, currency: "INR" },
        paidOn: "2026-11-20",
        originKey: "part",
      });
      const lead = yield* askTurn("INV/26-27/031 was really 300", direct.chatId);
      const settles = yield* proposeMoney(lead, {
        kind: "invoice_amount",
        target: invoice.key,
        amount: "300",
      });
      const first = (yield* chat.readAsk([meera], settles.askId)).widget;
      assert.include(cardText(first), "it is paid in full and marked Paid");
      assert.include(cardText(first), '"label":"Status","value":"Paid","was":"Owed"');
      yield* chat.act(meera, tapOf(first, "settle"));
      assert.include(yield* records.get(orgId, invoice.key), {
        amountMinor: 300_00,
        state: "done",
      });

      const reopens = yield* proposeMoney(lead, {
        kind: "invoice_amount",
        target: invoice.key,
        amount: "350",
      });
      const second = (yield* chat.readAsk([meera], reopens.askId)).widget;
      assert.include(cardText(second), "it is owed again: ₹50.00");
      assert.include(cardText(second), '"label":"Status","value":"Owed","was":"Paid"');
      yield* chat.act(meera, tapOf(second, "reopen"));
      assert.include(yield* records.get(orgId, invoice.key), {
        amountMinor: 350_00,
        state: "waiting",
      });
    }).pipe(Effect.provide(layer)),
);

// A credit note settles an invoice without money coming in: only money received is "paid in full".
it.effect.each([
  { name: "a credit note alone", received: 0, credited: 300_00 },
  { name: "a payment and a credit note", received: 200_00, credited: 100_00 },
])("an invoice_amount card settled by $name says its balance is settled, not paid", (test) =>
  Effect.gen(function* () {
    const { direct, chat, records, sql, writer, invoice } = yield* juniperInvoice(400_00);
    if (test.received > 0)
      yield* records.pay(orgId, writer, invoice.key, {
        amount: { minor: test.received, currency: "INR" },
        paidOn: "2026-11-20",
        originKey: "part",
      });
    yield* Effect.gen(function* () {
      const notes = yield* CreditNotes.CreditNotes;
      const { row } = yield* notes.draft(orgId, writer, {
        invoice: invoice.key,
        reason: "Invented reduced scope",
        originKey: "credit-note",
        amount: { minor: test.credited, currency: "INR" },
      });
      yield* notes.issue(orgId, writer, row.key);
    }).pipe(Effect.provide(CreditNotes.layer));
    const lead = yield* askTurn("INV/26-27/031 was really 300", direct.chatId);
    const below = yield* proposeMoney(lead, {
      kind: "invoice_amount",
      target: invoice.key,
      amount: "250",
    }).pipe(Effect.flip);
    assert.include(below.message, "₹300.00 of INV/26-27/031 is settled already");
    const opened = yield* proposeMoney(lead, {
      kind: "invoice_amount",
      target: invoice.key,
      amount: "300",
    });
    const { widget } = yield* chat.readAsk([meera], opened.askId);
    assert.include(cardText(widget), "its balance is settled and it is marked Paid");
    assert.notInclude(cardText(widget), "paid in full");
    yield* chat.act(meera, tapOf(widget, "settle"));
    const [saved] = yield* sql<{ outcome: string }>`SELECT json_extract(answer_json, '$.outcome')
      AS outcome FROM avalon_asks WHERE ask_id = ${opened.askId}`;
    assert.include(saved?.outcome, "Its balance is settled and it is marked Paid.");
    assert.include(yield* records.get(orgId, invoice.key), { amountMinor: 300_00, state: "done" });
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "an invoice_amount card on a taxed invoice states the tax that stays and the taxable change",
  () =>
    Effect.gen(function* () {
      const { direct, chat, records, sql, invoice } = yield* juniperInvoice(400_00);
      const tax = (minor: number) =>
        sql`UPDATE avalon_records SET fields_json = json_set(fields_json, '$.tax',
            json(${JSON.stringify({ minor, currency: "INR" })}))
          WHERE org_id = ${orgId} AND record_id = ${invoice.recordId}`;
      yield* tax(40_00);
      const lead = yield* askTurn("INV/26-27/031 is 450", direct.chatId);
      const opened = yield* proposeMoney(lead, {
        kind: "invoice_amount",
        target: invoice.key,
        amount: "450",
      });
      const { widget } = yield* chat.readAsk([meera], opened.askId);
      const text = cardText(widget);
      assert.include(text, "tax stays ₹40.00 (taxable ₹360.00 → ₹410.00)");
      assert.include(text, '"label":"Taxable","value":"₹410.00","was":"₹360.00"');
      assert.include(decode(widget.state).detail, "Tax: ₹40.00, unchanged");
      // Its tax changed under the card, even with no new revision: the tap is stale.
      yield* tax(45_00);
      yield* chat.act(meera, tapOf(widget, "after-tax")).pipe(Effect.exit);
      assert.strictEqual((yield* records.get(orgId, invoice.key))!.amountMinor, 400_00);
      const below = yield* proposeMoney(lead, {
        kind: "invoice_amount",
        target: invoice.key,
        amount: "30",
      }).pipe(Effect.flip);
      assert.strictEqual(
        below.message,
        "INV/26-27/031 carries ₹45.00 of tax, so its amount can't be less than that. Nothing was put to anyone.",
      );
      // Nothing is settled on it: zero is refused for what it is, not as below what came in.
      const zero = yield* proposeMoney(lead, {
        kind: "invoice_amount",
        target: invoice.key,
        amount: "0",
      }).pipe(Effect.flip);
      assert.strictEqual(
        zero.message,
        "An invoice's amount must be more than zero, so INV/26-27/031 can't be ₹0.00. Nothing was put to anyone.",
      );
    }).pipe(Effect.provide(layer)),
);

/** INV/26-27/031 at ₹400 with `paid` received, marked Paid by Rhea herself. */
const markedPaid = Effect.fn("test.markedPaid")(function* (paid: number) {
  const seeded = yield* juniperInvoice(400_00);
  if (paid > 0)
    yield* seeded.records.pay(orgId, seeded.writer, seeded.invoice.key, {
      amount: { minor: paid, currency: "INR" },
      paidOn: "2026-11-20",
      originKey: "part",
    });
  yield* seeded.records.update(orgId, seeded.writer, seeded.invoice.key, { state: "done" });
  return seeded;
});

it.effect.each(["450", "350"] as const)(
  "on a Paid invoice with ₹100 unpaid, a card to %s says its tap makes it owed again",
  (amount) =>
    Effect.gen(function* () {
      const { direct, chat, records, invoice } = yield* markedPaid(300_00);
      const lead = yield* askTurn(`INV/26-27/031 is ${amount}`, direct.chatId);
      const opened = yield* proposeMoney(lead, {
        kind: "invoice_amount",
        target: invoice.key,
        amount,
      });
      const { widget } = yield* chat.readAsk([meera], opened.askId);
      const shown = cardText(widget);
      assert.include(shown, '"label":"Status","value":"Owed","was":"Paid"');
      assert.include(shown, `it is owed again: ₹${Number(amount) - 300}.00`);
      yield* chat.act(meera, tapOf(widget, "tap"));
      assert.include(yield* records.get(orgId, invoice.key), {
        amountMinor: Number(amount) * 100,
        state: "waiting",
      });
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "on a Paid invoice with nothing recorded, the card says it stays Paid, owing nothing",
  () =>
    Effect.gen(function* () {
      const { direct, chat, records, invoice } = yield* markedPaid(0);
      const lead = yield* askTurn("INV/26-27/031 is 450", direct.chatId);
      const opened = yield* proposeMoney(lead, {
        kind: "invoice_amount",
        target: invoice.key,
        amount: "450",
      });
      const { widget } = yield* chat.readAsk([meera], opened.askId);
      const shown = cardText(widget);
      assert.include(shown, "it stays Paid");
      assert.notInclude(shown, "stays owed");
      assert.notInclude(shown, '"label":"Still owed"');
      yield* chat.act(meera, tapOf(widget, "tap"));
      assert.include(yield* records.get(orgId, invoice.key), {
        amountMinor: 450_00,
        state: "done",
      });
    }).pipe(Effect.provide(layer)),
);

/** Juniper's invoice kept as a Draft by its state, with the number Rhea typed herself. */
const numberedDraft = Effect.fn("test.numberedDraft")(function* (paid: number) {
  const seeded = yield* seed();
  const { records } = seeded;
  const writer = {
    actor: { _tag: "person", personId: rhea.personId },
    askedBy: rhea.personId,
    via: "owner",
  } as const;
  const owner = { _tag: "person", personId: rhea.personId } as const;
  yield* defineList(orgId, yield* proposalFor(orgId, { template: "invoices" }), started);
  const { row: client } = yield* records.create(orgId, writer, {
    list: "clients",
    title: "Juniper Cold Chain",
    owner,
    originKey: "client",
  });
  const { row: invoice } = yield* records.create(orgId, writer, {
    list: "invoices",
    title: "Shipment audit",
    owner,
    partyId: client.recordId,
    amount: { minor: 400_00, currency: "INR" },
    originKey: "invoice",
  });
  yield* records.update(orgId, writer, invoice.key, { fields: { number: "INV/26-27/031" } });
  if (paid > 0)
    yield* records.pay(orgId, writer, invoice.key, {
      amount: { minor: paid, currency: "INR" },
      paidOn: "2026-11-20",
      originKey: "part",
    });
  assert.strictEqual((yield* records.get(orgId, invoice.key))!.state, "open");
  return { ...seeded, invoice };
});

it.effect("on a numbered Draft, which owes nothing, the card says it stays a Draft", () =>
  Effect.gen(function* () {
    const { direct, chat, records, invoice } = yield* numberedDraft(0);
    const lead = yield* askTurn("INV/26-27/031 is 450", direct.chatId);
    const opened = yield* proposeMoney(lead, {
      kind: "invoice_amount",
      target: invoice.key,
      amount: "450",
    });
    const { widget } = yield* chat.readAsk([meera], opened.askId);
    const shown = cardText(widget);
    assert.include(shown, "it stays a Draft, owing nothing");
    assert.notInclude(shown, "stays owed");
    assert.notInclude(shown, '"label":"Still owed"');
    yield* chat.act(meera, tapOf(widget, "tap"));
    assert.include(yield* records.get(orgId, invoice.key), { amountMinor: 450_00, state: "open" });
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "on a numbered Draft with ₹300 paid, a card to 300 says it was a Draft and is now Paid",
  () =>
    Effect.gen(function* () {
      const { direct, chat, records, invoice } = yield* numberedDraft(300_00);
      const lead = yield* askTurn("INV/26-27/031 is 300", direct.chatId);
      const opened = yield* proposeMoney(lead, {
        kind: "invoice_amount",
        target: invoice.key,
        amount: "300",
      });
      const { widget } = yield* chat.readAsk([meera], opened.askId);
      const shown = cardText(widget);
      assert.include(shown, '"label":"Status","value":"Paid","was":"Draft"');
      assert.include(shown, "it is paid in full and marked Paid");
      assert.notInclude(shown, '"was":"Owed"');
      assert.notInclude(shown, '"label":"Still owed"');
      yield* chat.act(meera, tapOf(widget, "tap"));
      assert.include(yield* records.get(orgId, invoice.key), {
        amountMinor: 300_00,
        state: "done",
      });
    }).pipe(Effect.provide(layer)),
);

// A payment card whose bank row changed since it was drawn does nothing, and its fact is told again
// on the next pass, as a card that is not an ask is: the tap's rollback keeps that retell.
it.effect("a stale payment ask does nothing and still tells its payment again", () =>
  Effect.gen(function* () {
    const { direct, chat, records, sql } = yield* seed();
    const writer = {
      actor: { _tag: "person", personId: rhea.personId },
      askedBy: rhea.personId,
      via: "owner",
    } as const;
    const owner = { _tag: "person", personId: rhea.personId } as const;
    const { row: client } = yield* records.create(orgId, writer, {
      list: "clients",
      title: "Juniper Cold Chain",
      owner,
      originKey: "client",
    });
    yield* defineList(orgId, yield* proposalFor(orgId, { template: "invoices" }), started);
    const { row: invoice } = yield* records.create(orgId, writer, {
      list: "invoices",
      title: "Shipment audit",
      owner,
      partyId: client.recordId,
      amount: { minor: 400_00, currency: "INR" },
      originKey: "invoice",
    });
    yield* sql`UPDATE avalon_records SET state = 'waiting', date_at = ${started - 10 * DAY_MS},
      fields_json = json_set(fields_json, '$.number', 'TID-1')
      WHERE org_id = ${orgId} AND record_id = ${invoice.recordId}`;
    const bankList = yield* ensureBankList(orgId, started);
    const { row: credit } = yield* records.create(
      orgId,
      { actor: { _tag: "system" }, via: "owner" },
      {
        list: bankList.id,
        title: "CR JUNIPER COLD CHAIN TID-1",
        owner,
        amount: { minor: 400_00, currency: "INR" },
        dateAt: started - DAY_MS,
        fields: { direction: "credit", reference: "INVENTED-00001", account: "Invented Bank 0001" },
        originKey: "credit",
      },
    );
    const lead = yield* askTurn("bank-check", direct.chatId);
    const opened = yield* proposeMoney(lead, { kind: "record_payment", target: credit.key });
    const { widget } = yield* chat.readAsk([rhea], opened.askId);
    // Rhea was told of the payment.
    const fact = `payment_seen:${credit.key}`;
    yield* sql`INSERT INTO avalon_pulse_told (org_id, person_id, fact_key, event_id, sig, told_at)
      VALUES (${orgId}, ${rhea.personId}, ${fact}, 'told-1', 'sig', ${started})`;
    // The bank row changes after the card was drawn: the tap does nothing.
    yield* records.update(orgId, writer, credit.key, { notes: "Checked against the statement." });
    yield* chat
      .act(rhea, {
        widgetId: widget.widgetId,
        revision: widget.revision,
        actionId: "choose",
        value: "option-1",
        clientActionId: "stale",
      })
      .pipe(Effect.exit);
    assert.isNotNull((yield* chat.readAsk([rhea], opened.askId)).widget.closedAt);
    assert.strictEqual((yield* records.get(orgId, invoice.key))!.paid, 0);
    assert.deepStrictEqual(
      yield* sql`SELECT fact_key AS fact FROM avalon_pulse_told WHERE org_id = ${orgId}
        AND fact_key = ${fact}`,
      [],
    );
  }).pipe(Effect.provide(layer)),
);

// A bill tap refused because the bill changed since the card was drawn ends as stale, like every
// other stale tap: never as an answer.
it.effect("a stale bill ask ends as stale, not answered", () =>
  Effect.gen(function* () {
    const { direct, chat, records, sql } = yield* seed();
    const writer = {
      actor: { _tag: "person", personId: rhea.personId },
      askedBy: rhea.personId,
      via: "owner",
    } as const;
    const owner = { _tag: "person", personId: rhea.personId } as const;
    yield* defineList(orgId, yield* proposalFor(orgId, { template: "expenses" }), started);
    const { row: bill } = yield* records.create(orgId, writer, {
      list: "expenses",
      title: "Office rent",
      owner,
      amount: { minor: 450_00, currency: "INR" },
      dateAt: started + 2 * DAY_MS,
      fields: { vendor: "Office rent" },
      originKey: "bill",
    });
    yield* sql`UPDATE avalon_records SET confirmed = 0, state = 'open'
      WHERE org_id = ${orgId} AND record_id = ${bill.recordId}`;
    const lead = yield* askTurn("bill-check", direct.chatId);
    const opened = yield* proposeMoney(lead, { kind: "record_bill", target: bill.key });
    const { widget } = yield* chat.readAsk([rhea], opened.askId);
    // The bill changes after the card was drawn.
    yield* records.update(orgId, writer, bill.key, { notes: "Renewal period checked." });
    yield* chat
      .act(rhea, {
        widgetId: widget.widgetId,
        revision: widget.revision,
        actionId: "choose",
        value: "option-1",
        clientActionId: "stale-bill",
      })
      .pipe(Effect.exit);
    assert.strictEqual((yield* records.get(orgId, bill.key))!.confirmed, 0, "nothing was recorded");
    const after = decode((yield* chat.readAsk([rhea], opened.askId)).widget.state);
    const events = yield* sql<{ key: string }>`SELECT dedupe_key AS key FROM avalon_events
      WHERE org_id = ${orgId} AND dedupe_key LIKE ${`ask:${opened.askId}:%`} ORDER BY rowid`;
    assert.deepStrictEqual(
      {
        refused: after.outcome?.refused,
        decidedBy: after.decidedBy?.name,
        events: events.map((one) => one.key),
      },
      { refused: true, decidedBy: undefined, events: [`ask:${opened.askId}:stale`] },
    );
  }).pipe(Effect.provide(layer)),
);

// Voiding the invoice a payment ask would pay closes its card with the invoice: its ask ends too.
it.effect("a card closed with its record ends its ask too, and its agent is told once", () =>
  Effect.gen(function* () {
    const { direct, chat, records, sql } = yield* seed();
    const writer = {
      actor: { _tag: "person", personId: rhea.personId },
      askedBy: rhea.personId,
      via: "owner",
    } as const;
    const owner = { _tag: "person", personId: rhea.personId } as const;
    const { row: client } = yield* records.create(orgId, writer, {
      list: "clients",
      title: "Juniper Cold Chain",
      owner,
      originKey: "client",
    });
    yield* defineList(orgId, yield* proposalFor(orgId, { template: "invoices" }), started);
    const { row: invoice } = yield* records.create(orgId, writer, {
      list: "invoices",
      title: "Shipment audit",
      owner,
      partyId: client.recordId,
      amount: { minor: 400_00, currency: "INR" },
      originKey: "invoice",
    });
    yield* sql`UPDATE avalon_records SET state = 'waiting', date_at = ${started - 10 * DAY_MS},
      fields_json = json_set(fields_json, '$.number', 'TID-1')
      WHERE org_id = ${orgId} AND record_id = ${invoice.recordId}`;
    const bankList = yield* ensureBankList(orgId, started);
    const { row: credit } = yield* records.create(
      orgId,
      { actor: { _tag: "system" }, via: "owner" },
      {
        list: bankList.id,
        title: "CR JUNIPER COLD CHAIN TID-1",
        owner,
        amount: { minor: 400_00, currency: "INR" },
        dateAt: started - DAY_MS,
        fields: { direction: "credit", reference: "INVENTED-00001", account: "Invented Bank 0001" },
        originKey: "credit",
      },
    );
    // The server's own close hooks (`layer.ts`); the testkit stubs `subject`.
    yield* records.attachClosing({
      subject: (subject) =>
        closeSubject(subject, chat).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      savedFacts: () => Effect.void,
      mootAsks: ({ key, state }) =>
        chat.mootAsks({ orgId, reason: { kind: "record", key, state } }).pipe(Effect.asVoid),
    });
    const lead = yield* askTurn("bank-check", direct.chatId);
    const opened = yield* proposeMoney(lead, { kind: "record_payment", target: credit.key });
    yield* records.update(orgId, writer, invoice.key, { state: "dropped" });
    const { widget } = yield* chat.readAsk([rhea], opened.askId);
    const [row] = yield* sql<{ ending: string | null }>`SELECT ending FROM avalon_asks
      WHERE org_id = ${orgId} AND ask_id = ${opened.askId}`;
    const lines = yield* openAskLines({ orgId, agentId: lead.agentId, chatId: direct.chatId });
    assert.deepStrictEqual(
      {
        cardClosed: widget.closedAt !== null,
        askEnding: row?.ending ?? null,
        agentStillSeesItWaiting: lines.some((line) => line.startsWith(opened.askId)),
      },
      { cardClosed: true, askEnding: "moot", agentStillSeesItWaiting: false },
    );
    // The agent asked it, so it hears the ending once, as when its ask's own record closes.
    assert.deepStrictEqual(
      (yield* sql<{ key: string }>`SELECT dedupe_key AS key FROM avalon_events
        WHERE org_id = ${orgId} AND dedupe_key LIKE ${`ask:${opened.askId}:%`}`).map(
        (one) => one.key,
      ),
      [`ask:${opened.askId}:moot`],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "after outside text, issuing is Rhea's card showing what it issues; only her tap issues it, once",
  () =>
    Effect.gen(function* () {
      const { direct, chat, records, sql, repo, queue } = yield* seed();
      const writer = {
        actor: { _tag: "person", personId: rhea.personId },
        askedBy: rhea.personId,
        via: "owner",
      } as const;
      const owner = { _tag: "person", personId: rhea.personId } as const;
      yield* defineList(orgId, yield* proposalFor(orgId, { template: "invoices" }), started);
      const { row: client } = yield* records.create(orgId, writer, {
        list: "clients",
        title: "Juniper Cold Chain",
        owner,
        originKey: "client",
      });
      const { row: draft } = yield* records.create(orgId, writer, {
        list: "invoices",
        title: "Shipment audit",
        owner,
        partyId: client.recordId,
        amount: { minor: 400_00, currency: "INR" },
        originKey: "invoice",
      });
      const lead = yield* askTurn("Issue the draft the mail asks for", direct.chatId, rhea);
      yield* markOutside(
        lead,
        outsideSource("mail-rule", [
          { k: "mail", from: "accounts@juniper.example", subject: "Please issue the draft" },
        ]),
      );
      const opened = yield* proposeIssue(lead, draft.key);
      const numbered = () =>
        sql<{ number: string }>`SELECT number FROM avalon_issued_numbers WHERE org_id = ${orgId}`;
      assert.isEmpty(yield* numbered());
      const { widget } = yield* chat.readAsk([rhea], opened.askId);
      const blocks = decodeAvalonAskBlocks(decode(widget.state).blocks)!;
      const table = blocks.show[0]!;
      const rows = "rows" in table ? table.rows : [];
      const row = (label: string) => rows.find((one) => one.label === label)?.value;
      assert.strictEqual(row("Client"), "Juniper Cold Chain");
      assert.strictEqual(row("Total"), "₹400.00");
      assert.strictEqual(
        row("Asked after reading"),
        "mail from accounts@juniper.example: Please issue the draft",
      );
      const number = row("Number")!;
      assert.deepInclude(blocks.buttons[0], {
        label: `Issue as ${number}`,
        protected: true,
        does: { action: "money.issue" },
      });
      // A teammate can't answer it, and nothing is issued until Rhea taps.
      const refused = yield* chat.act(zoya, tapOf(widget, "member")).pipe(Effect.flip);
      assert.include(refused, { reason: "not_found" });
      // The turn asking again gets the card it posted, not a second one.
      assert.strictEqual((yield* proposeIssue(lead, draft.key)).askId, opened.askId);
      assert.isEmpty(yield* numbered());
      yield* chat.act(rhea, tapOf(widget, "issue"));
      assert.deepStrictEqual(yield* numbered(), [{ number }]);
      assert.strictEqual((yield* records.get(orgId, draft.key))!.state, "waiting");
      // It has no documents, so its receipt promises none.
      assert.strictEqual(
        decode((yield* chat.readAsk([rhea], opened.askId)).widget.state).outcome?.text,
        `${draft.key} is issued as ${number}.`,
      );
      const twice = yield* chat.act(rhea, tapOf(widget, "again")).pipe(Effect.flip);
      assert.isString(twice.message);
      assert.deepStrictEqual(yield* numbered(), [{ number }]);

      const mail = outsideSource("mail-rule", [
        { k: "mail", from: "accounts@juniper.example", subject: "Please issue the draft" },
      ]);
      const after = Effect.fn("test.afterMail")(function* (
        done: AvalonWakeupId,
        id: string,
        chatId: AvalonChatId,
        who?: typeof rhea,
      ) {
        yield* queue.finish({ orgId, wakeupId: done, status: "completed" });
        yield* sql`DELETE FROM avalon_events WHERE org_id = ${orgId} AND wakeup_id IS NULL`;
        const turn = yield* askTurn(id, chatId, who);
        yield* markOutside(turn, mail);
        return turn;
      });
      const issuable = (title: string, originKey: string) =>
        records
          .create(orgId, writer, {
            list: "invoices",
            title,
            owner,
            partyId: client.recordId,
            amount: { minor: 250_00, currency: "INR" },
            originKey,
          })
          .pipe(Effect.map(({ row }) => row));
      const readAfter = (card: AvalonWidget) => {
        const shown = decodeAvalonAskBlocks(decode(card.state).blocks)!.show[0]!;
        return ("rows" in shown ? shown.rows : []).find(
          (one) => one.label === "Asked after reading",
        )?.value;
      };

      // Meera asks in a group of the owners: her card, in her own chat with the agent.
      const owners = AvalonChatId.make("owners-room");
      yield* repo.createChat({
        orgId,
        chatId: owners,
        kind: "team_group",
        title: "Owners",
        teamId: null,
        directKey: null,
        lastMessageAt: null,
        createdAt: at,
        archivedAt: null,
      });
      for (const principal of [rhea, meera, { _tag: "agent", agentId } as const])
        yield* repo.addMember({
          orgId,
          chatId: owners,
          memberId: AvalonMemberId.make(
            `owners:${principal._tag === "person" ? principal.personId : agentId}`,
          ),
          principal,
          role: principal === rhea ? "owner" : "member",
          joinedAt: at,
          leftAt: null,
          mutedUntil: null,
        });
      const meeraTurn = yield* after(lead.wakeupId, "Issue the second draft", owners, meera);
      const second = yield* issuable("Second audit", "invoice-2");
      const inGroup = yield* proposeIssue(meeraTurn, second.key);
      assert.strictEqual(inGroup.where, "Meera's chat with you");
      const { widget: hers } = yield* chat.readAsk([meera], inGroup.askId);
      assert.strictEqual(hers.chatId, (yield* chat.createDirect(meera, { orgId, agentId })).chatId);
      assert.strictEqual(
        readAfter(hers),
        "mail from accounts@juniper.example: Please issue the draft",
      );
      for (const other of [rhea, zoya])
        yield* chat.act(other, tapOf(hers, `not-${other.personId}`)).pipe(Effect.flip);
      assert.lengthOf(yield* numbered(), 1);
      yield* chat.act(meera, tapOf(hers, "meera-issue"));
      yield* chat.act(meera, tapOf(hers, "meera-again")).pipe(Effect.flip);
      assert.lengthOf(yield* numbered(), 2);

      // The same proposal from three wake-ups: one open card in her chat, the latest.
      const fourth = yield* issuable("Fourth audit", "invoice-4");
      let repeat = meeraTurn;
      for (const id of ["Issue the fourth draft", "Issue it again", "And once more"]) {
        repeat = yield* after(repeat.wakeupId, id, owners, meera);
        yield* proposeIssue(repeat, fourth.key);
      }
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_asks WHERE org_id = ${orgId} AND chat_id = ${hers.chatId}
          AND ending IS NULL`,
        1,
      );

      // A schedule's turn with nobody asking: the owners' card, in Rhea's chat; any owner taps it.
      const routine = yield* after(repeat.wakeupId, "issue-routine", direct.chatId);
      const third = yield* issuable("Third audit", "invoice-3");
      const unasked = yield* proposeIssue(routine, third.key);
      assert.strictEqual(unasked.where, "Waiting on you");
      const { widget: theirs } = yield* chat.readAsk([meera], unasked.askId);
      assert.strictEqual(theirs.chatId, direct.chatId);
      assert.deepStrictEqual(decode(theirs.state).addressedTo, { kind: "owner_level" });
      assert.isDefined(readAfter(theirs));
      yield* chat.act(zoya, tapOf(theirs, "member-issue")).pipe(Effect.flip);
      assert.lengthOf(yield* numbered(), 2);
      yield* chat.act(meera, tapOf(theirs, "co-owner-issue"));
      yield* chat.act(rhea, tapOf(theirs, "owner-again")).pipe(Effect.flip);
      assert.lengthOf(yield* numbered(), 3);

      // A bill paid, nobody asking: it waits for the books, so Arjun, who holds them, taps it.
      yield* defineList(orgId, yield* proposalFor(orgId, { template: "expenses" }), started);
      const { row: rent } = yield* records.create(orgId, writer, {
        list: "expenses",
        title: "Office rent",
        state: "open",
        owner,
        amount: { minor: 450_00, currency: "INR" },
        fields: { vendor: "Harbour Properties" },
        originKey: "rent-bill",
      });
      yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
        VALUES (${orgId}, ${arjun.personId}, 'books', '', ${rhea.personId}, ${started})`;
      const billTurn = yield* after(routine.wakeupId, "bill-routine", direct.chatId);
      const pay = { kind: "mark_bill_paid", target: rent.key, day: "2026-11-20" };
      const bill = yield* proposeMoney(billTurn, pay);
      const { widget: books } = yield* chat.readAsk([arjun], bill.askId);
      yield* chat.act(zoya, tapOf(books, "member-pay")).pipe(Effect.flip);
      assert.strictEqual((yield* records.get(orgId, rent.key))!.state, "open");
      yield* chat.act(arjun, tapOf(books, "books-pay"));
      yield* chat.act(arjun, tapOf(books, "books-again")).pipe(Effect.flip);
      assert.strictEqual((yield* records.get(orgId, rent.key))!.state, "done");

      // Zoya, without the books, asking in her own chat after the mail is refused as before.
      const zoyaChat = yield* chat.createDirect(zoya, { orgId, agentId });
      const zoyaTurn = yield* after(billTurn.wakeupId, "Pay the rent", zoyaChat.chatId, zoya);
      const zoyaRefused = yield* proposeMoney(zoyaTurn, pay).pipe(Effect.flip);
      assert.strictEqual(zoyaRefused.reason, "not_allowed");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "mark_bill_paid without a bank debit posts one card; owner or books holder taps once to pay it",
  () =>
    Effect.gen(function* () {
      const { direct, chat, queue, records, sql } = yield* seed();
      const writer = {
        actor: { _tag: "person", personId: rhea.personId },
        askedBy: rhea.personId,
        via: "owner",
      } as const;
      const owner = { _tag: "person", personId: rhea.personId } as const;
      yield* defineList(orgId, yield* proposalFor(orgId, { template: "expenses" }), started);
      const due = started + 3 * DAY_MS;
      const { row: rent } = yield* records.create(orgId, writer, {
        list: "expenses",
        title: "November office rent",
        state: "open",
        owner,
        amount: { minor: 450_00, currency: "INR" },
        dueAt: due,
        fields: { vendor: "Harbour Properties" },
        originKey: "rent-bill",
      });

      const lead = yield* askTurn("Mark EXP-1 paid on 2026-11-20", direct.chatId, rhea);
      const opened = yield* proposeMoney(lead, {
        kind: "mark_bill_paid",
        target: rent.key,
        day: "2026-11-20",
      });
      // Nothing recorded before the tap, and a retry in the same turn returns the same card.
      assert.strictEqual((yield* records.get(orgId, rent.key))!.state, "open");
      assert.strictEqual(
        (yield* proposeMoney(lead, {
          kind: "mark_bill_paid",
          target: rent.key,
          day: "2026-11-20",
        })).askId,
        opened.askId,
      );

      const { widget } = yield* chat.readAsk([rhea], opened.askId);
      const state = decode(widget.state);
      const blocks = decodeAvalonAskBlocks(state.blocks)!;
      assert.deepInclude(blocks.buttons[0], {
        label: `Mark ${rent.key} paid`,
        main: true,
        does: { action: "money.mark_bill_paid" },
      });
      assert.include(blocks.buttons[0]!.line!, rent.key);
      assert.include(blocks.buttons[0]!.line!, "₹450.00");
      assert.include(blocks.buttons[0]!.line!, "20 Nov");
      assert.deepStrictEqual(
        yield* sql`SELECT protected FROM avalon_asks WHERE org_id = ${orgId} AND ask_id = ${opened.askId}`,
        [{ protected: 1 }],
      );

      // A teammate without books cannot tap it.
      const memberRefused = yield* chat.act(zoya, tapOf(widget, "member")).pipe(Effect.flip);
      assert.include(memberRefused, { reason: "not_found" });
      assert.strictEqual((yield* records.get(orgId, rent.key))!.state, "open");

      // Owner tap marks it paid once; second tap and re-proposal are refused.
      yield* chat.act(rhea, tapOf(widget, "owner-pay"));
      const paid = (yield* records.get(orgId, rent.key))!;
      assert.strictEqual(paid.state, "done");
      assert.strictEqual(paid.dueAt, due);
      // The company has no zone set, so the day is the host's.
      assert.strictEqual(new Intl.DateTimeFormat("en-CA").format(paid.dateAt!), "2026-11-20");
      const secondTap = yield* chat.act(rhea, tapOf(widget, "second-tap")).pipe(Effect.flip);
      assert.isString(secondTap.message);
      const alreadyPaid = yield* proposeMoney(lead, {
        kind: "mark_bill_paid",
        target: rent.key,
        day: "2026-11-21",
      }).pipe(Effect.flip);
      assert.include(alreadyPaid.message, "already paid");

      // Hand Zoya "books": her tap marks a second open bill paid on its own card.
      yield* queue.finish({ orgId, wakeupId: lead.wakeupId, status: "completed" });
      yield* sql`DELETE FROM avalon_events WHERE org_id = ${orgId} AND wakeup_id IS NULL`;
      yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
        VALUES (${orgId}, ${zoya.personId}, 'books', '', ${rhea.personId}, ${started})`;
      const { row: power } = yield* records.create(orgId, writer, {
        list: "expenses",
        title: "Power bill",
        state: "open",
        owner,
        amount: { minor: 120_00, currency: "INR" },
        fields: { vendor: "Grid Utility" },
        originKey: "power-bill",
      });
      const zoyaChat = yield* chat.createDirect(zoya, { orgId, agentId: lead.agentId });
      const zoyaTurn = yield* askTurn("Paid EXP-2 today", zoyaChat.chatId, zoya);
      const zoyaCard = yield* proposeMoney(zoyaTurn, {
        kind: "mark_bill_paid",
        target: power.key,
      });
      assert.strictEqual((yield* records.get(orgId, power.key))!.state, "open");
      const { widget: zoyaWidget } = yield* chat.readAsk([zoya], zoyaCard.askId);
      yield* chat.act(zoya, tapOf(zoyaWidget, "books-holder-pay"));
      assert.strictEqual((yield* records.get(orgId, power.key))!.state, "done");
      const zoyaSecond = yield* chat.act(zoya, tapOf(zoyaWidget, "books-second")).pipe(Effect.flip);
      assert.isString(zoyaSecond.message);
    }).pipe(Effect.provide(layer)),
);

// The card's tap was checked for the Books handover: that check, not edit rights, keeps the bill.
it.effect("a Books holder's Record keeps a suggested bill, and only that card keeps it", () =>
  Effect.gen(function* () {
    const { chat, records, sql } = yield* seed();
    const owner = { _tag: "person", personId: rhea.personId } as const;
    const writer = { actor: owner, askedBy: rhea.personId, via: "owner" } as const;
    yield* defineList(orgId, yield* proposalFor(orgId, { template: "expenses" }), started);
    yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
      VALUES (${orgId}, ${zoya.personId}, 'books', '', ${rhea.personId}, ${started})`;
    const suggest = (title: string) =>
      records.create(orgId, writer, {
        list: "expenses",
        title,
        state: "open",
        owner,
        amount: { minor: 120_00, currency: "INR" },
        fields: { vendor: title },
        dueAt: started + 2 * DAY_MS,
        originKey: title,
        confirmed: false,
      });
    const { row: power } = yield* suggest("Grid Utility");
    const { row: water } = yield* suggest("City Water");
    const zoyaChat = yield* chat.createDirect(zoya, { orgId, agentId });
    const lead = yield* askTurn("Please record the power bill", zoyaChat.chatId, zoya);
    const opened = yield* proposeMoney(lead, { kind: "record_bill", target: power.key });
    const { widget } = yield* chat.readAsk([zoya], opened.askId);

    const outsider = yield* chat.act(arjun, tapOf(widget, "no-books")).pipe(Effect.flip);
    assert.include(outsider, { reason: "not_found" });
    yield* chat.act(zoya, tapOf(widget, "books-record"));
    const outcome = decode((yield* chat.readAsk([zoya], opened.askId)).widget.state).outcome;
    assert.strictEqual(outcome?.title, "Recorded");
    assert.include(yield* records.get(orgId, power.key), { confirmed: 1, rev: power.rev + 1 });
    const paid = yield* proposeMoney(lead, { kind: "mark_bill_paid", target: power.key });
    assert.isString(paid.askId);

    // Outside that card she keeps nothing: not by Keep in Work, not by a write without the card.
    const keep = yield* OwnerWork.confirm([zoya], { orgId, key: water.key, rev: water.rev }).pipe(
      Effect.flip,
    );
    assert.include(keep, { reason: "not_allowed" });
    const plan = yield* drawBill(orgId, water.key, yield* drawOf(lead));
    const bare = { actor: { _tag: "person", personId: zoya.personId }, via: "owner" } as const;
    const unkept = yield* recordBill(orgId, plan, bare, records).pipe(Effect.flip);
    assert.strictEqual(
      unkept.message,
      `${water.key} wasn't recorded, so nothing changed. It is still in Money's suggestions; the owner or a co-owner can keep it there.`,
    );
    assert.include(yield* records.get(orgId, water.key), { confirmed: 0, rev: water.rev });
  }).pipe(Effect.provide(layer)),
);

// The Issue card shows an undated draft's date; a tap after midnight issues it on that date.
it.effect(
  "an undated invoice tapped after midnight keeps the date and number its card showed",
  () =>
    Effect.gen(function* () {
      const { direct, chat, records, sql } = yield* seed();
      const owner = { _tag: "person", personId: rhea.personId } as const;
      const writer = { actor: owner, askedBy: rhea.personId, via: "owner" } as const;
      yield* defineList(orgId, yield* proposalFor(orgId, { template: "invoices" }), started);
      const { row: client } = yield* records.create(orgId, writer, {
        list: "clients",
        title: "Juniper Cold Chain",
        owner,
        originKey: "client",
      });
      const draft = (title: string) =>
        records
          .create(orgId, writer, {
            list: "invoices",
            title,
            owner,
            partyId: client.recordId,
            amount: { minor: 400_00, currency: "INR" },
            originKey: title,
          })
          .pipe(Effect.map(({ row }) => row));
      const audit = yield* draft("Shipment audit");
      const survey = yield* draft("Cold room survey");
      const lead = yield* askTurn("Issue the drafts the mail asks for", direct.chatId, rhea);
      yield* markOutside(
        lead,
        outsideSource("mail-rule", [
          { k: "mail", from: "accounts@juniper.example", subject: "Please issue the drafts" },
        ]),
      );
      yield* sql`INSERT INTO avalon_trigger_settings VALUES (${orgId}, 'UTC', '08:00', '18:00', '02:00',
      0, 1, '09:00', '{}') ON CONFLICT (org_id) DO UPDATE SET time_zone = 'UTC'`;
      const midnight = Date.parse("2026-11-28T00:00:00.000Z");
      yield* TestClock.setTime(midnight - 60_000);
      const card = Effect.fn("test.issueCard")(function* (key: string) {
        const { askId } = yield* proposeIssue(lead, key);
        const { widget } = yield* chat.readAsk([rhea], askId);
        const table = decodeAvalonAskBlocks(decode(widget.state).blocks)!.show[0]!;
        const rows = "rows" in table ? table.rows : [];
        const row = (label: string) => rows.find((one) => one.label === label)?.value;
        return { askId, widget, date: row("Date"), number: row("Number") };
      });
      const first = yield* card(audit.key);
      const second = yield* card(survey.key);
      assert.deepStrictEqual([first.date, second.date], ["Fri, 27 Nov 2026", "Fri, 27 Nov 2026"]);
      assert.strictEqual(second.number, first.number);

      yield* TestClock.setTime(midnight + 30_000);
      yield* chat.act(rhea, tapOf(first.widget, "issue"));
      const issued = (yield* records.get(orgId, audit.key))!;
      const iso = (ms: number | null) =>
        ms === null ? null : DateTime.formatIso(DateTime.makeUnsafe(ms));
      assert.deepInclude(
        { state: issued.state, dateAt: iso(issued.dateAt), dueAt: iso(issued.dueAt) },
        { state: "waiting", dateAt: "2026-11-27T23:59:59.999Z", dueAt: "2026-12-12T23:59:59.999Z" },
      );
      // The other card's number went to the first invoice: it says so and issues nothing, as before.
      yield* chat.act(rhea, tapOf(second.widget, "issue")).pipe(Effect.exit);
      const closed = (yield* chat.readAsk([rhea], second.askId)).widget;
      assert.strictEqual(decode(closed.state).outcome?.refused, true);
      assert.deepStrictEqual(
        yield* sql<{
          number: string;
        }>`SELECT number FROM avalon_issued_numbers WHERE org_id = ${orgId}`,
        [{ number: first.number! }],
      );
    }).pipe(Effect.provide(layer)),
);
