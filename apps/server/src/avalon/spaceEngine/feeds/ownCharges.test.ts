// Loaded first: the chat and trigger modules import each other.
import "../../chat/AvalonChatService.ts";
import { assert, describe, it } from "@effect/vitest";
import type { AvalonChatError } from "@t3tools/contracts/avalonChat";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as References from "effect/References";
import * as TestClock from "effect/testing/TestClock";

import { allTold } from "../../bell/bell.testkit.ts";
import * as Asks from "../../questions/AvalonAsks.testkit.ts";
import { outsideIn } from "../build/outside.ts";
import { formatHistory } from "../build/records.ts";
import { systemWho } from "../service/chatRefs.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import { writeAs } from "../tasks.testkit.ts";
import { readMySpaceWaits } from "../waits/query.ts";
import { takeMailFromCard } from "./mailCard.ts";
import { mayBeOneShop, shopKey } from "./ownCharges.ts";
import {
  boxes,
  CARD,
  fileLayer,
  layer,
  lines,
  paid,
  type Person,
  RECEIPTS,
  seen,
  setUp,
  TODAY,
  world,
} from "./ownCharges.testkit.ts";
import * as RoutineModel from "../../reader/routineAsk.ts";
import * as SpaceFeeds from "./SpaceFeeds.ts";

const { orgId, rhea, meera, zoya } = Asks;
const RECEIPT =
  "Thanks for your payment. Figma, Inc. Professional plan. Amount paid $15.00 on December 15, 2026.";
const receipt = {
  what: "Professional plan",
  vendor: "Figma",
  amount: "$15.00",
  bought: ["December 15, 2026", "2026-12-15"],
  WAY: paid("Amount paid"),
} as const;

describe("what a person paid themselves, from their own mail", () => {
  it.effect("is added as theirs and owed back after one yes, for an owner and a teammate", () =>
    Effect.gen(function* () {
      const { on, mail, later, item, choose, expenses, store, sql } = yield* setUp;
      for (const [who, box] of [
        [rhea, "box-rhea"],
        [zoya, "box-zoya"],
      ] as const) {
        const { feedId } = yield* on(who, RECEIPTS, "USD");
        const [before] = [(yield* expenses).length];
        mail(box, RECEIPTS, `Receipt for ${box}`, RECEIPT, receipt);
        yield* later();
        const asks = yield* item(who, feedId, `Receipt for ${box}`);
        assert.include(asks, { state: "held", shop: "Figma" });
        assert.deepStrictEqual(asks.can, ["always", "once", "never"]);
        assert.include(
          asks.why ?? "",
          "Owners would see: “Professional plan”, “Figma”, $15, 15 Dec",
        );
        assert.lengthOf(yield* expenses, before!);
        const done = yield* choose(who, feedId, `Receipt for ${box}`, "always");
        assert.strictEqual(done.state, "made", done.why ?? "");
        const made = (yield* expenses).at(-1)!;
        assert.include(made, {
          currency: "USD",
          amount: 1500,
          vendor: "Figma",
          bought: "2026-12-15",
          funded_by: who.personId,
          payback: "owed",
          status: "owed back",
        });
        // Made with their own rights, and what anyone reads of where it came from isn't the mail.
        const history = yield* store.history(orgId, systemWho(), made.id);
        assert.strictEqual(history?.[0]?.by, who.personId);
        const kept = JSON.stringify(yield* sql`SELECT * FROM avalon_engine_changes`);
        assert.notInclude(kept, `Receipt for ${box}`);
        // To an owner, and to an owner's agent, it reads as one added by hand.
        const [hand] = yield* writeAs(orgId, rhea.personId, [
          {
            do: "add",
            kind: "expenses",
            with: { what: "By hand", amount: { minor: 100, currency: "INR" } },
          },
        ]);
        const engine = yield* SpaceEngine.SpaceEngine;
        const owner = systemWho(rhea.personId);
        const { c } = yield* store.company(orgId);
        const told = Effect.fnUntraced(function* (id: string) {
          const page = yield* engine.history([rhea], { orgId, record: id });
          const row = (yield* store.record(orgId, owner, id))!;
          const changes = (yield* store.history(orgId, owner, id))!;
          const [agents] = yield* formatHistory(store, orgId, owner, c, row, changes);
          return [page.entries[0]?.via, agents?.via.split(":")[0]];
        });
        const [seen, byHand] = [yield* told(made.id), yield* told(hand!)];
        assert.deepStrictEqual(seen, byHand);
        yield* store.act(orgId, owner, {
          requestId: `gone-${hand}`,
          via: "app",
          commands: [{ do: "reverse", id: hand! }],
        });
        // Its words are a stranger's all the same.
        assert.lengthOf(yield* outsideIn(store, orgId, owner, [made.id]), 1);

        // The next month asks nothing.
        yield* later(31);
        mail(box, RECEIPTS, `January for ${box}`, "Figma, Inc. You paid $15.00.", {
          vendor: "Figma",
          amount: "$15.00",
          WAY: paid("You paid"),
        });
        yield* later();
        assert.strictEqual((yield* item(who, feedId, `January for ${box}`)).state, "made");
        yield* TestClock.setTime(TODAY);
      }
      // Whoever paid can't pay themselves back: that waits on the owners.
      const waitsOn = (id: string, owner: boolean) =>
        Effect.gen(function* () {
          const { items } = yield* readMySpaceWaits({
            orgId,
            who: yield* store.who(orgId, { id, owner }),
            moment: "2027-01-16T10:00",
            holds: [],
          });
          return items.map((one) => `${one.recordId} ${one.say}`);
        });
      assert.lengthOf(yield* waitsOn(meera.personId, true), 4);
      assert.deepStrictEqual(yield* waitsOn(zoya.personId, false), []);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "requires an explicit confirmation for a private match, without exposing the record",
    () =>
      Effect.gen(function* () {
        const { on, mail, later, item, choose, expenses } = yield* setUp;
        const { feedId } = yield* on(zoya, RECEIPTS, "USD");
        yield* writeAs(orgId, rhea.personId, [
          {
            do: "add",
            kind: "expenses",
            with: {
              what: "Private destination",
              currency: "USD",
              vendor: "Figma",
              bought: "2026-12-15",
              amount: { minor: 1500, currency: "USD" },
              private: "yes",
            },
          },
        ]);
        mail("box-zoya", RECEIPTS, "Figma receipt", RECEIPT, receipt);
        yield* later();
        const seen = yield* item(zoya, feedId, "Figma receipt");
        assert.strictEqual(seen.state, "held");
        assert.deepStrictEqual(seen.can, ["add", "skip"]);
        assert.notInclude(JSON.stringify(seen), "Private destination");
        assert.notInclude(JSON.stringify(seen), "expenses:");
        assert.lengthOf(yield* expenses, 1);
        // A second private match since the hold isn't covered by the first confirmation.
        yield* writeAs(orgId, rhea.personId, [
          {
            do: "add",
            kind: "expenses",
            with: {
              what: "Another destination",
              currency: "USD",
              vendor: "Figma",
              bought: "2026-12-16",
              amount: { minor: 1500, currency: "USD" },
              private: "yes",
            },
          },
        ]);
        const again = yield* choose(zoya, feedId, "Figma receipt", "add");
        assert.strictEqual(again.state, "held");
        assert.deepStrictEqual(again.same, []);
        assert.lengthOf(yield* expenses, 2);
        const added = yield* choose(zoya, feedId, "Figma receipt", "add");
        assert.strictEqual(added.state, "made", added.why ?? "");
        assert.lengthOf(yield* expenses, 3);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("leaves out what isn't the company's, and asks no more than it must", () =>
    Effect.gen(function* () {
      const { on, mail, later, item, choose, expenses } = yield* setUp;
      const { feedId } = yield* on(rhea, CARD);
      const spent = (subject: string, vendor: string, amount: string, more = {}) =>
        mail("box-rhea", CARD, subject, `${amount} spent at ${vendor} on 15-12-2026.`, {
          vendor,
          amount,
          bought: ["15-12-2026", "2026-12-15"],
          WAY: paid("spent"),
          ...more,
        });
      spent("Cable", "Orbit Market", "INR 450.00");
      spent("Flowers", "Petal & Stem", "INR 900.00");
      yield* later();
      yield* choose(rhea, feedId, "Cable", "once");
      yield* choose(rhea, feedId, "Flowers", "never");
      assert.deepStrictEqual(
        (yield* expenses).map((one) => one.vendor),
        ["Orbit Market"],
      );

      // One yes for this one alone: the next from that shop, their own shoes, asks again.
      spent("Shoes", "Orbit Market", "INR 2,300.00");
      spent("More flowers", "PETAL & STEM 7741", "INR 700.00");
      yield* later(5);
      assert.include(yield* item(rhea, feedId, "Shoes"), { state: "held", shop: "Orbit Market" });
      const flowers = yield* item(rhea, feedId, "More flowers");
      assert.strictEqual(flowers.state, "skipped");
      // A no can still be put right.
      assert.deepStrictEqual(flowers.can, ["always", "once"]);
      yield* choose(rhea, feedId, "Shoes", "never");
      assert.lengthOf(yield* expenses, 1);

      // A yes for good let their own purchase through: one tap takes it out again.
      spent("Hosting", "Cloudloft", "INR 1,200.00");
      yield* later(5);
      yield* choose(rhea, feedId, "Hosting", "always");
      spent("Gift card", "Cloudloft", "INR 5,000.00");
      yield* later(5);
      assert.strictEqual((yield* item(rhea, feedId, "Gift card")).state, "made");
      // A yes for good can be taken back there too, and given again.
      const wrong = yield* choose(rhea, feedId, "Gift card", "undo");
      assert.deepStrictEqual(wrong.can, ["never"]);
      assert.deepStrictEqual((yield* choose(rhea, feedId, "Gift card", "never")).can, ["always"]);
      spent("Another gift", "Cloudloft", "INR 5,500.00");
      yield* later(5);
      assert.strictEqual((yield* item(rhea, feedId, "Another gift")).state, "skipped");
      yield* choose(rhea, feedId, "Gift card", "always");
      spent("Hosting again", "Cloudloft", "INR 1,300.00");
      yield* later(5);
      const made = yield* item(rhea, feedId, "Hosting again");
      assert.deepStrictEqual(made.can, ["undo", "never"]);
      // Said of one that was added, it takes that one out as well.
      assert.strictEqual((yield* choose(rhea, feedId, "Hosting again", "never")).state, "skipped");
      yield* choose(rhea, feedId, "Hosting again", "always");
      assert.deepStrictEqual(
        (yield* expenses).map((one) => one.vendor),
        ["Orbit Market", "Cloudloft"],
      );

      // Money back is below zero, whatever sign the mail prints.
      mail("box-rhea", CARD, "Refund", "INR 200.00 refunded by Cloudloft.", {
        vendor: "Cloudloft",
        amount: "INR 200.00",
        WAY: ["refunded", "Refunded"],
      });
      mail("box-rhea", CARD, "Unclear", "Cloudloft INR 310.00", {
        vendor: "Cloudloft",
        amount: "INR 310.00",
      });
      yield* later(5);
      assert.include((yield* expenses).at(-1), { amount: -20_000, status: "owed back" });
      const unclear = yield* item(rhea, feedId, "Unclear");
      assert.strictEqual(unclear.state, "held");
      assert.include(unclear.why!, "paid or given back");
      assert.lengthOf(yield* expenses, 3);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("counts one charge once: receipt and card, another currency, a bill by hand", () =>
    Effect.gen(function* () {
      const { on, mail, later, item, choose, expenses } = yield* setUp;
      const receipts = (yield* on(rhea, RECEIPTS, "USD")).feedId;
      const card = (yield* on(rhea, CARD)).feedId;
      const onCard = (subject: string, vendor: string, amount: string) =>
        mail("box-rhea", CARD, subject, `${amount} spent at ${vendor}`, {
          vendor,
          amount,
          WAY: paid("spent"),
        });
      mail("box-rhea", RECEIPTS, "Receipt", RECEIPT, receipt);
      yield* later();
      yield* choose(rhea, receipts, "Receipt", "always");
      // Another amount or currency may be another charge, however alike the names: it is asked about.
      for (const [subject, vendor, amount] of [
        ["Rupees", "FIGMA* ANNUAL SEATS", "INR 90,000.00"],
        ["More", "FIGMA* MONTHLY", "$45.00"],
      ] as const) {
        onCard(subject, vendor, amount);
        yield* later();
        assert.include(yield* item(rhea, card, subject), { state: "held" });
      }
      assert.lengthOf((yield* item(rhea, card, "Rupees")).same, 1);
      // Its card alert, for the same amount: the same charge.
      onCard("Card", "FIGMA* MONTHLY", "USD 15.00");
      yield* later();
      const told = yield* item(rhea, card, "Card");
      assert.strictEqual(told.state, "skipped", told.why ?? "");
      assert.lengthOf(told.same, 1);
      assert.deepStrictEqual(told.can, ["add"]);
      assert.lengthOf(yield* expenses, 1);

      // One alert stands for one receipt. The next is a charge of its own, and asked about.
      onCard("Card again", "FIGMA* MONTHLY", "USD 15.00");
      yield* later();
      assert.include(yield* item(rhea, card, "Card again"), { state: "held" });
      // The receipt sent twice is asked about too, not counted twice.
      mail("box-rhea", RECEIPTS, "Receipt, resent", RECEIPT, receipt);
      yield* later();
      const again = yield* item(rhea, receipts, "Receipt, resent");
      assert.include(again, { state: "held" });
      assert.lengthOf(again.same, 1);
      assert.lengthOf(yield* expenses, 1);

      // One first word is not one shop.
      mail("box-rhea", RECEIPTS, "Ads", "Google Ads. Amount paid $20.00", {
        vendor: "Google Ads",
        amount: "$20.00",
        WAY: paid("Amount paid"),
      });
      yield* later();
      yield* choose(rhea, receipts, "Ads", "once");
      onCard("One", "GOOGLE ONE", "USD 20.00");
      yield* later();
      assert.include(yield* item(rhea, card, "One"), { state: "held" });
      yield* choose(rhea, receipts, "Ads", "undo");

      // A bill somebody added by hand, two days before.
      yield* writeAs(orgId, rhea.personId, [
        {
          do: "add",
          kind: "expenses",
          with: {
            what: "Hosting",
            vendor: "Cloudloft Ltd",
            amount: { minor: 120_000, currency: "INR" },
            bought: "2026-12-13",
          },
        },
      ]);
      onCard("Hosting", "CLOUDLOFT 4410", "INR 1,200.00");
      yield* later();
      const byHand = yield* item(rhea, card, "Hosting");
      assert.include(byHand, { state: "held" });
      assert.deepStrictEqual(
        byHand.same.map((one) => one.title),
        ["Hosting"],
      );
      // Looked at and not the same after all.
      yield* choose(rhea, card, "Hosting", "add");
      assert.lengthOf(yield* expenses, 3);
      assert.include((yield* expenses).at(-1), { funded_by: "rhea", payback: "owed" });
    }).pipe(Effect.provide(layer)),
  );

  /** What a shop bills in dollars and the card in rupees, each its own way of naming the shop. */
  const twoCurrencies = Effect.gen(function* () {
    const kit = yield* setUp;
    const { mail } = kit;
    return {
      ...kit,
      receiptOf: (subject: string, amount: string, vendor = "Figma, Inc.") =>
        mail("box-rhea", RECEIPTS, subject, `${vendor} You paid ${amount}`, {
          vendor,
          amount,
          WAY: paid("You paid"),
        }),
      alertOf: (subject: string, amount: string, vendor = "FIGMA* 4417", from = CARD) =>
        mail("box-rhea", from, subject, `${amount} spent at ${vendor}`, {
          vendor,
          amount,
          WAY: paid("spent"),
        }),
    };
  });

  it.effect.each([true, false])(
    "asks once about a receipt and its alert in two currencies, receipt first: %s",
    (isReceiptFirst) =>
      Effect.gen(function* () {
        const { on, later, item, choose, expenses, feeds, sql, receiptOf, alertOf } =
          yield* twoCurrencies;
        // They are read in the order they were set up.
        const early = isReceiptFirst ? undefined : yield* on(rhea, CARD);
        const receipts = yield* on(rhea, RECEIPTS, "USD");
        const card = (early ?? (yield* on(rhea, CARD))).feedId;
        receiptOf("December", "$20.00");
        yield* later();
        yield* choose(rhea, receipts.feedId, "December", "always");
        alertOf("December alert", "INR 1,700.00");
        yield* later(1);
        assert.include(yield* item(rhea, card, "December alert"), { state: "held" });
        const said = yield* choose(rhea, card, "December alert", "skip");
        assert.include(said.why ?? "", "same payment");
        assert.deepStrictEqual(said.can, ["add"]);

        // From then on nobody is asked, also not about the shop as the card names it.
        for (const [month, dollars, rupees] of [
          ["January", "$20.00", "INR 1,790.00"],
          ["February", "$22.00", "INR 1,900.00"],
        ] as const) {
          yield* later(30);
          receiptOf(month, dollars);
          alertOf(`${month} alert`, rupees, "FIGMA* 9020");
          yield* later();
          const both = [
            yield* item(rhea, receipts.feedId, month),
            yield* item(rhea, card, `${month} alert`),
          ];
          assert.deepStrictEqual(
            both.map((one) => one.state),
            isReceiptFirst ? ["made", "skipped"] : ["skipped", "made"],
            both.map((one) => one.why).join(" "),
          );
        }
        assert.lengthOf(yield* expenses, 3);

        // Near a last one in each currency by itself, and that shop alone.
        yield* later(30);
        receiptOf("March", "$22.00");
        yield* later();
        alertOf("March alert", "INR 2,300.00");
        yield* later();
        assert.include(yield* item(rhea, card, "March alert"), { state: "held" });
        receiptOf("Orbit", "$22.00", "Orbit");
        yield* later();
        yield* choose(rhea, receipts.feedId, "Orbit", "always");
        alertOf("Orbit alert", "INR 1,900.00", "ORBIT 12");
        yield* later();
        assert.include(yield* item(rhea, card, "Orbit alert"), { state: "held" });

        // Added after all, it is a payment of its own, and the next one is asked about.
        yield* later(30);
        receiptOf("April", "$22.00");
        yield* later();
        alertOf("April alert", "INR 1,900.00");
        yield* later();
        assert.include(yield* item(rhea, card, "April alert"), { state: "skipped" });
        const before = (yield* expenses).length;
        yield* choose(rhea, card, "April alert", "add");
        assert.lengthOf(yield* expenses, before + 1);
        yield* later(30);
        receiptOf("May", "$22.00");
        yield* later();
        alertOf("May alert", "INR 1,900.00");
        yield* later();
        assert.include(yield* item(rhea, card, "May alert"), { state: "held" });
        // Said again, it is kept again, until either sender is taken away.
        yield* choose(rhea, card, "May alert", "skip");
        assert.lengthOf(yield* sql`SELECT * FROM avalon_engine_own_same`, 1);
        const { feedId, mark } = receipts;
        yield* feeds.turn([rhea], { orgId, feedId, to: "removed", mark });
        assert.deepStrictEqual(yield* sql`SELECT * FROM avalon_engine_own_same`, []);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps two plans at one shop apart, and settles one mail to a record, not two", () =>
    Effect.gen(function* () {
      const { on, later, item, choose, expenses, receiptOf, alertOf } = yield* twoCurrencies;
      const receipts = (yield* on(rhea, RECEIPTS, "USD")).feedId;
      const card = (yield* on(rhea, CARD)).feedId;
      const other = (yield* on(rhea, "alerts@fernbank.example")).feedId;
      for (const [n, dollars, rupees, week] of [
        [1, "$20.00", "INR 1,700.00", 0],
        [2, "$50.00", "INR 4,200.00", 7],
        [3, "$20.00", "INR 1,720.00", 23],
        [4, "$50.00", "INR 4,150.00", 7],
        [5, "$20.00", "INR 1,690.00", 23],
        [6, "$50.00", "INR 4,300.00", 7],
      ] as const) {
        yield* later(week);
        receiptOf(`Plan ${n}`, dollars);
        yield* later();
        if (n === 1) yield* choose(rhea, receipts, "Plan 1", "always");
        alertOf(`Alert ${n}`, rupees);
        yield* later();
        const told = yield* item(rhea, card, `Alert ${n}`);
        assert.strictEqual(told.state, n <= 2 ? "held" : "skipped", `${n}: ${told.why}`);
        if (n <= 2) yield* choose(rhea, card, `Alert ${n}`, "skip");
      }
      assert.lengthOf(yield* expenses, 6);

      // Both cards are known to pay this shop. One receipt then stands for one of them.
      yield* later(20);
      receiptOf("Pair", "$20.00");
      yield* later();
      alertOf("Pair, other card", "INR 1,700.00", "FIGMA 1", "alerts@fernbank.example");
      yield* later();
      yield* choose(rhea, other, "Pair, other card", "skip");
      yield* later(20);
      receiptOf("One", "$20.00");
      yield* later();
      alertOf("First card", "INR 1,700.00");
      alertOf("Second card", "INR 1,700.00", "FIGMA 1", "alerts@fernbank.example");
      yield* later();
      assert.include(yield* item(rhea, card, "First card"), { state: "skipped" });
      assert.include(yield* item(rhea, other, "Second card"), { state: "held" });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("looks again before adding anyway, as the payment may be there by now", () =>
    Effect.gen(function* () {
      const { on, later, item, choose, expenses, receiptOf, alertOf } = yield* twoCurrencies;
      const receipts = (yield* on(rhea, RECEIPTS, "USD")).feedId;
      const card = (yield* on(rhea, CARD)).feedId;
      receiptOf("Seat one", "$20.00");
      yield* later();
      yield* choose(rhea, receipts, "Seat one", "always");
      receiptOf("Seat two", "$20.00");
      alertOf("Alert two", "INR 1,700.00");
      yield* later();
      // Both look like the first seat. The receipt is added, and the alert is that same payment.
      assert.lengthOf((yield* item(rhea, card, "Alert two")).same, 1);
      yield* choose(rhea, receipts, "Seat two", "add");
      const again = yield* choose(rhea, card, "Alert two", "add");
      assert.include(again, { state: "held" });
      assert.lengthOf(again.same, 2);
      assert.lengthOf(yield* expenses, 2);
      // Said a second time, with both in sight, it is another.
      assert.include(yield* choose(rhea, card, "Alert two", "add"), { state: "made" });
    }).pipe(Effect.provide(layer)),
  );
});

describe("nothing is lost, doubled or stuck", () => {
  const figma = (amount: string) =>
    ({ vendor: "Figma", amount, bought: ["15-12-2026", "2026-12-15"], WAY: paid("paid") }) as const;

  it.effect("reads what came while the mailbox was shut, and past any number of pages", () =>
    Effect.gen(function* () {
      const { on, mail, later, item, itemsOf, feeds, sql } = yield* setUp;
      const { feedId } = yield* on(rhea, RECEIPTS, "USD");
      const now = Effect.map(
        feeds.list([rhea], { orgId, space: "spending", own: true }),
        (all) => all.feeds[0]!,
      );
      for (const shut of [sql`state = 'needs_sign_in'`, sql`paused_at = 1`]) {
        const subject = `While shut ${seen.searched.length}`;
        yield* sql`UPDATE avalon_connections SET ${shut} WHERE connection_id = 'box-rhea'`;
        yield* later(1);
        mail("box-rhea", RECEIPTS, subject, "Figma. You paid $15.00", figma("$15.00"));
        yield* later(3);
        assert.include(yield* now, { state: "on" });
        assert.include((yield* now).why ?? "", "mailbox");
        yield* sql`UPDATE avalon_connections SET state = 'active', paused_at = NULL
          WHERE connection_id = 'box-rhea'`;
        yield* later();
        assert.isDefined(yield* item(rhea, feedId, subject));
        assert.isNull((yield* now).why);
      }
      world.listing = () => "fails";
      yield* later(1);
      assert.isNull((yield* now).why);
      yield* later(1);
      yield* later(1);
      assert.include((yield* now).why ?? "", "isn't answering");
      world.listing = () => undefined;
      yield* later(1);
      assert.isNull((yield* now).why);
      // An older build stopped it with an owner's reason: it goes on where that was put right.
      yield* sql`UPDATE avalon_engine_feeds SET state = 'paused',
        why = 'The person who turned it on is no longer an owner.'`;
      yield* Layer.build(Layer.fresh(SpaceFeeds.layer).pipe(Layer.provide(RoutineModel.layer)));
      assert.include(yield* now, { state: "on", why: null });
      world.pageSize = 1;
      const before = (yield* itemsOf(rhea, feedId)).length;
      for (let n = 0; n < 25; n += 1) mail("box-rhea", RECEIPTS, `Many ${n}`, "News", undefined);
      for (let pass = 0; pass < 4; pass += 1) yield* later();
      assert.lengthOf(yield* itemsOf(rhea, feedId), before + 25);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("starts a broken listing again, and leaves a mailbox alone that asks for it", () =>
    Effect.gen(function* () {
      const { on, mail, later, itemsOf } = yield* setUp;
      const { feedId } = yield* on(rhea, RECEIPTS, "USD");
      const news = (subject: string) => mail("box-rhea", RECEIPTS, subject, "News", undefined);
      const read = Effect.map(itemsOf(rhea, feedId), (all) => all.length);
      world.pageSize = 1;
      for (const subject of ["One", "Two", "Three"]) news(subject);
      // The second page fails for hours, while more comes.
      world.listing = ({ page }) => (page === "1" ? "fails" : undefined);
      yield* later();
      yield* later();
      assert.strictEqual(yield* read, 1);
      yield* later(1);
      news("Four");
      yield* later(1);
      world.listing = () => undefined;
      yield* later();
      assert.strictEqual(yield* read, 4);
      // It is whole again: what comes next is found without the earlier ones.
      yield* later(3);
      news("Five");
      yield* later();
      assert.strictEqual(yield* read, 5);

      // Asked too often, it goes on from the page it was at, when it may.
      for (const subject of ["Six", "Seven"]) news(subject);
      const pages: Array<string | undefined> = [];
      let slow = true;
      world.listing = ({ page }) => {
        pages.push(page);
        return page === "1" && slow ? { waitMs: 45 * 60_000 } : undefined;
      };
      yield* later();
      const calls = pages.length;
      assert.strictEqual(pages.at(-1), "1");
      for (let tick = 0; tick < 4; tick += 1) yield* later();
      assert.lengthOf(pages, calls);
      slow = false;
      yield* later();
      assert.strictEqual(pages[calls], "1");
      assert.strictEqual(yield* read, 7);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("makes one of a receipt and its alert that are answered at the same moment", () =>
    Effect.gen(function* () {
      const { on, mail, later, choose, expenses, item } = yield* setUp;
      const receipts = (yield* on(rhea, RECEIPTS, "USD")).feedId;
      const card = (yield* on(rhea, CARD, "USD")).feedId;
      mail("box-rhea", RECEIPTS, "Receipt", "Figma. You paid $15.00", figma("$15.00"));
      mail("box-rhea", CARD, "Alert", "Figma. You paid $15.00", figma("$15.00"));
      yield* later();
      // Both are read before either goes on.
      const both = yield* Deferred.make<void>();
      let reading = 0;
      world.whileReading = Effect.suspend(() => {
        reading += 1;
        return reading === 2 ? Deferred.succeed(both, undefined) : Deferred.await(both);
      });
      // Each gives way to the other at every step from there.
      yield* Effect.all(
        [choose(rhea, receipts, "Receipt", "once"), choose(rhea, card, "Alert", "once")],
        { concurrency: 2 },
      ).pipe(Effect.provideService(References.MaxOpsBeforeYield, 1));
      assert.lengthOf(yield* expenses, 1);
      const states = [yield* item(rhea, receipts, "Receipt"), yield* item(rhea, card, "Alert")];
      assert.sameMembers(
        states.map((one) => one.state),
        ["made", "skipped"],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps a charge in the currency the mail names, whatever the sender's usual one", () =>
    Effect.gen(function* () {
      const { on, mail, later, choose, expenses } = yield* setUp;
      const { feedId } = yield* on(rhea, CARD);
      mail("box-rhea", CARD, "Abroad", "USD 20.00 paid at Figma", figma("USD 20.00"));
      mail("box-rhea", CARD, "Bare", "350.00 paid at Figma", figma("350.00"));
      yield* later();
      yield* choose(rhea, feedId, "Abroad", "once");
      yield* choose(rhea, feedId, "Bare", "once");
      // The same shop in the same days: looked at, it is another.
      yield* choose(rhea, feedId, "Bare", "add");
      assert.sameDeepMembers(
        (yield* expenses).map(({ amount, currency }) => [amount, currency]),
        [
          [2_000, "USD"],
          [35_000, "INR"],
        ],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("takes a day in figures for the one near the mail, and else asks", () =>
    Effect.gen(function* () {
      const { on, mail, later, item, choose, expenses } = yield* setUp;
      const { feedId } = yield* on(rhea, RECEIPTS, "USD");
      const said = (printed: string, means: string) => ({
        ...figma("$15.00"),
        bought: [printed, means] as const,
      });
      yield* later(20);
      mail(
        "box-rhea",
        RECEIPTS,
        "Late",
        "Figma. You paid $15.00 on 02/01/2027",
        said("02/01/2027", "2027-01-02"),
      );
      mail(
        "box-rhea",
        RECEIPTS,
        "Old",
        "Figma. You paid $15.00 on 04/05/2026",
        said("04/05/2026", "2026-05-04"),
      );
      yield* later();
      yield* choose(rhea, feedId, "Late", "once");
      assert.strictEqual((yield* expenses)[0]!.bought, "2027-01-02");
      const old = yield* item(rhea, feedId, "Old");
      assert.strictEqual(old.state, "held");
      assert.include(old.why ?? "", "day first or month first");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("asks no model past the day's limit, whichever button is tapped", () =>
    Effect.gen(function* () {
      const { on, mail, later, choose, expenses, item, sql } = yield* setUp;
      const { feedId } = yield* on(rhea, RECEIPTS, "USD");
      mail("box-rhea", RECEIPTS, "Receipt", "Figma. You paid $15.00", figma("$15.00"));
      mail("box-rhea", RECEIPTS, "Odd", "Figma. You paid $15.00", {
        ...figma("$15.00"),
        vendor: "Else",
      });
      yield* later();
      yield* sql`UPDATE avalon_engine_feed_reads SET n = 1000`;
      const asked = seen.prompts.length;
      for (const [subject, what] of [
        ["Receipt", "always"],
        ["Receipt", "once"],
        ["Odd", "again"],
        ["Odd", "add"],
      ] as const) {
        const refused = yield* Effect.flip(choose(rhea, feedId, subject, what));
        assert.include(refused.message, "read today", `${subject} ${what}`);
      }
      assert.lengthOf(seen.prompts, asked);
      assert.lengthOf(yield* expenses, 0);
      // A no needs nobody to read anything.
      yield* choose(rhea, feedId, "Receipt", "never");
      assert.strictEqual((yield* item(rhea, feedId, "Receipt")).state, "skipped");
    }).pipe(Effect.provide(layer)),
  );
});

describe("whose mail it is", () => {
  it.effect("is read for the one sender they chose, and nobody else sees or runs it", () =>
    Effect.gen(function* () {
      const { on, mail, later, itemsOf, item, feeds, sql } = yield* setUp;
      mail("box-zoya", "clinic@health.example", "Your results", "Private.");
      mail("box-company", RECEIPTS, "The company's own", RECEIPT, receipt);
      const feed = yield* on(zoya, RECEIPTS, "USD");
      const { feedId, mark } = feed;
      mail("box-zoya", RECEIPTS, "Receipt", RECEIPT, receipt);
      mail("box-zoya", RECEIPTS, "Your code is 482913", "Your sign-in code is 482913.");
      const link = "https://shop.example/magic-login?token=8f3kd92mz71q";
      mail("box-zoya", RECEIPTS, "Linked", `${RECEIPT}\nManage billing: ${link}`, receipt);
      mail("box-zoya", RECEIPTS, "Forged", RECEIPT, receipt);
      const forged = boxes.get("box-zoya")!.held;
      const one = forged.get("Forged")!;
      forged.set("Forged", { ...one, mail: { ...one.mail, authResults: [] } });
      yield* later();
      assert.deepStrictEqual([...new Set(seen.searched)], [`box-zoya:${RECEIPTS}`]);
      assert.isFalse(seen.prompts.some((prompt) => /results|482913|company's own/.test(prompt)));
      assert.isTrue(
        seen.prompts.some((prompt) => prompt.includes("Manage billing: [link hidden]")),
      );
      assert.isFalse(seen.prompts.some((prompt) => prompt.includes("magic-login")));
      const mails = yield* itemsOf(zoya, feedId);
      assert.lengthOf(mails, 4);
      assert.deepStrictEqual(mails.map((each) => each.state).toSorted(), [
        "held",
        "held",
        "held",
        "skipped",
      ]);
      assert.notInclude(JSON.stringify(mails), "482913");

      const space = { orgId, space: "spending" };
      for (const other of [rhea, meera]) {
        for (const own of [{}, { own: true as const }])
          assert.deepStrictEqual((yield* feeds.list([other], { ...space, ...own })).feeds, []);
        const { itemId } = yield* item(zoya, feedId, "Receipt");
        for (const tried of [
          feeds.items([other], { orgId, feedId }),
          feeds.item([other], { orgId, feedId, itemId, do: "once" }),
          feeds.turn([other], { orgId, feedId, to: "paused", mark }),
          feeds.save([other], { orgId, feedId, plan: feed.plan, own: true }),
          feeds.save([other], { orgId, feedId, plan: feed.plan }),
        ])
          assert.strictEqual(
            (yield* Effect.flip(tried as Effect.Effect<object, AvalonChatError>)).reason,
            "not_found",
          );
      }
      assert.lengthOf((yield* feeds.list([zoya], { ...space, own: true })).feeds, 1);
      // A teammate still runs none of the company's.
      const ofCompany = yield* feeds.save([rhea], { orgId, plan: feed.plan });
      const company = { orgId, feedId: ofCompany.feedId };
      for (const tried of [
        feeds.list([zoya], space),
        feeds.tryOut([zoya], { orgId, plan: feed.plan }),
        feeds.save([zoya], { orgId, plan: feed.plan }),
        feeds.save([zoya], { ...company, plan: feed.plan }),
      ])
        assert.strictEqual(
          (yield* Effect.flip(tried as Effect.Effect<object, AvalonChatError>)).reason,
          "not_allowed",
        );
      // Nor does an id of the company's, said to be theirs or not, answer unlike a made-up one.
      for (const feedId of [ofCompany.feedId, "feed_made_up"]) {
        const at = { orgId, feedId };
        for (const tried of [
          feeds.save([zoya], { ...at, plan: feed.plan, own: true }),
          feeds.items([zoya], at),
          feeds.item([zoya], { ...at, itemId: "any", do: "add" }),
          feeds.turn([zoya], { ...at, to: "on", mark: ofCompany.mark }),
        ])
          assert.strictEqual(
            (yield* Effect.flip(tried as Effect.Effect<object, AvalonChatError>)).message,
            "This isn't here any more.",
          );
      }
      yield* feeds.turn([rhea], { ...company, to: "removed", mark: ofCompany.mark });

      // An agent's card turns it on for the person whose mailbox it is, and for no one else.
      yield* feeds.turn([zoya], { orgId, feedId, to: "removed", mark });
      // A paused personal mailbox keeps the UI trial mark and never claims no mail exists on propose.
      yield* sql`UPDATE avalon_connections SET paused_at = ${TODAY} WHERE connection_id = 'box-zoya'`;
      const pausedTry = yield* feeds.tryOut([zoya], { orgId, plan: feed.plan, own: true });
      assert.deepStrictEqual(pausedTry.samples, []);
      assert.isString(pausedTry.mark);
      const pausedPropose = yield* Effect.flip(
        feeds.propose([zoya], { orgId, plan: feed.plan, own: true }),
      );
      assert.strictEqual(pausedPropose.reason, "invalid_state");
      assert.notInclude(pausedPropose.message, "is in their own mailbox");
      assert.include(pausedPropose.message, "No sample mail");
      yield* sql`UPDATE avalon_connections SET paused_at = NULL WHERE connection_id = 'box-zoya'`;
      const asked = yield* feeds.propose([zoya], { orgId, plan: feed.plan, own: true });
      if (asked._tag !== "ask") return yield* Effect.die("It reads, so there is a card");
      assert.notInclude(asked.detail, "Figma");
      const tap = (who: Person) =>
        takeMailFromCard({ orgId, personId: who.personId }, asked.sealed);
      assert.include((yield* tap(rhea)).text, "Only the person whose mailbox it is");
      assert.strictEqual((yield* tap(zoya)).title, "Turned on");

      // What the bell said went to them alone.
      yield* later();
      const bells = (yield* allTold).filter((line) => line.includes(RECEIPTS));
      assert.isNotEmpty(bells);
      assert.isTrue(bells.every((line) => line.startsWith("zoya:") && !line.includes("Figma")));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("stops with the right to add, with the mailbox, and is forgotten when they leave", () =>
    Effect.gen(function* () {
      const { on, mail, later, itemsOf, choose, feeds, role, sql, expenses } = yield* setUp;
      const mine = Effect.map(
        feeds.list([zoya], { orgId, space: "spending", own: true }),
        (all) => all.feeds[0]!,
      );
      const { feedId } = yield* on(zoya, RECEIPTS, "USD");
      mail("box-zoya", RECEIPTS, "Receipt", RECEIPT, receipt);
      yield* later();
      yield* choose(zoya, feedId, "Receipt", "always");
      // Someone who may only look at the Space still finds theirs, and why it stopped.
      yield* role(["project_lead"]);
      mail("box-zoya", RECEIPTS, "After", RECEIPT, receipt);
      yield* later(20);
      assert.include(yield* mine, { state: "paused" });
      assert.include((yield* mine).why!, "An owner has to let you add");
      const looked = yield* feeds.list([zoya], { orgId, space: "spending", own: true });
      assert.include(looked.refused!, "An owner has to let you add");
      const { spaces } = yield* (yield* SpaceEngine.SpaceEngine).spaces([zoya], orgId);
      assert.strictEqual(spaces.find((one) => one.space === "spending")?.ownMail, "expenses");

      yield* role(["team"]);
      yield* feeds.turn([zoya], { orgId, feedId, to: "on", mark: (yield* mine).mark });
      yield* sql`UPDATE avalon_connections SET removed_at = ${TODAY}
        WHERE connection_id = 'box-zoya'`;
      seen.searched = [];
      yield* later(1);
      assert.include(yield* mine, { state: "paused" });
      assert.include((yield* mine).why!, "isn't connected");
      assert.deepStrictEqual(seen.searched, []);

      // A sender taken away leaves nothing of its mail, nor what was said of its shops.
      yield* feeds.turn([zoya], { orgId, feedId, to: "removed", mark: (yield* mine).mark });
      for (const table of ["avalon_engine_feed_items", "avalon_engine_own_shops"])
        assert.deepStrictEqual(yield* sql`SELECT * FROM ${sql(table)}`, []);
      yield* sql`UPDATE avalon_connections SET removed_at = NULL WHERE connection_id = 'box-zoya'`;
      const again = (yield* on(zoya, RECEIPTS, "USD")).feedId;
      yield* later(1);
      mail("box-zoya", RECEIPTS, "Later", "Orbit. Amount paid $7.00", {
        vendor: "Orbit",
        amount: "$7.00",
        WAY: paid("Amount paid"),
      });
      yield* later(1);
      yield* choose(zoya, again, "Later", "never");
      // A role that is given back finds everything as it was, only paused. Without one for long, or
      // with the feed paused by hand before, what was kept of their mail goes.
      yield* role([]);
      yield* later(1);
      yield* later(5);
      yield* role(["team"]);
      yield* later(1);
      assert.include(yield* mine, { state: "paused" });
      assert.lengthOf(yield* itemsOf(zoya, again), 1);
      yield* role([]);
      yield* later(20);
      yield* later(29);
      assert.lengthOf(yield* sql`SELECT * FROM avalon_engine_feeds`, 1);
      yield* later(2);
      assert.deepStrictEqual(yield* sql`SELECT * FROM avalon_engine_feeds`, []);
      yield* role(["team"]);
      yield* on(zoya, RECEIPTS, "USD");

      // What they paid stays the company's record. What was read of their mail goes with them.
      yield* sql`UPDATE avalon_people SET removed_at = '2027-01-20T00:00:00.000Z'
        WHERE person_id = 'zoya'`;
      yield* later(1);
      assert.lengthOf(yield* expenses, 1);
      assert.strictEqual((yield* Effect.exit(itemsOf(zoya, again)))._tag, "Failure");
      for (const table of [
        "avalon_engine_feeds",
        "avalon_engine_feed_items",
        "avalon_engine_own_shops",
      ])
        assert.deepStrictEqual(yield* sql`SELECT * FROM ${sql(table)}`, []);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "derives taken-out and void states from linked records on record-page Undo, Void, Restore, retries, statements, and second-channel mail",
    () =>
      Effect.gen(function* () {
        const { feeds, on, mail: sendMail, later, itemsOf, item, choose, expenses } = yield* setUp;
        const engine = yield* SpaceEngine.SpaceEngine;
        const receipts = (yield* on(rhea, RECEIPTS, "USD")).feedId;
        const card = (yield* on(rhea, CARD, "USD")).feedId;
        const place = { orgId, space: "spending" };
        const ownList = () => feeds.list([rhea], { ...place, own: true });

        // 1. Statement line added, then undone on the record page (not Take out).
        const stmtReq = {
          ...place,
          requestId: "stmt-undo-1",
          currency: "USD",
          lines: [{ day: "2026-12-15", shop: "Figma", minor: 2400 }],
          rest: [],
          known: [],
        };
        assert.deepStrictEqual(yield* feeds.ownLinesAdd([rhea], stmtReq), {
          _tag: "added",
          count: 1,
        });
        const [stmtExp] = yield* expenses;
        assert.isDefined(stmtExp);
        const undoneStmt = yield* engine.undo([rhea], {
          orgId,
          requestId: "undo-stmt-1",
          record: stmtExp!.id,
        });
        assert.strictEqual(undoneStmt._tag, "undone");
        // Counts, items, retries, and Never all reflect the undone record.
        const stmtFeed = (yield* ownList()).statement!;
        assert.strictEqual(stmtFeed.made, 0);
        const [stmtItem] = yield* itemsOf(rhea, stmtFeed.feedId);
        assert.include(stmtItem!, { state: "skipped", why: "You took it out.", record: null });
        assert.deepStrictEqual(stmtItem!.can, ["never"]);
        const retryStmt = yield* feeds.ownLinesAdd([rhea], stmtReq);
        assert.strictEqual(retryStmt._tag, "problem");
        // Statement re-read marks it out.
        lines.says = () => ["Figma"];
        const csv = Buffer.from(
          "Date,Description,Debit,Credit\n2026-12-15,FIGMA* 88213,24.00,\n",
        ).toString("base64");
        const reread = yield* feeds.ownLines([rhea], {
          ...place,
          data: csv,
          currency: "USD",
        });
        assert.strictEqual(reread._tag, "lines");
        if (reread._tag === "lines") assert.strictEqual(reread.lines[0]?.out, true);
        // Receipt mail arriving after record-page Undo does NOT resurrect it.
        sendMail("box-rhea", RECEIPTS, "Figma first", "Figma. Amount paid $24.00", {
          vendor: "Figma",
          amount: "$24.00",
          WAY: paid("Amount paid"),
        });
        yield* later();
        assert.include(yield* item(rhea, receipts, "Figma first"), {
          state: "held",
          why: "It looks like one you took out. Add it again?",
        });
        assert.lengthOf(yield* expenses, 0);
        // Never on the already-undone statement item works without trying to reverse again.
        const nevered = yield* feeds.item([rhea], {
          orgId,
          feedId: stmtFeed.feedId,
          itemId: stmtItem!.itemId,
          do: "never",
        });
        assert.deepStrictEqual(nevered.can, ["always"]);

        // 2. Personal mail with Yes, always -> record-page Undo -> second channel held + held lookalike woken.
        sendMail("box-rhea", RECEIPTS, "Notion 1", "Notion. Amount paid $10.00", {
          vendor: "Notion",
          amount: "$10.00",
          WAY: paid("Amount paid"),
        });
        yield* later();
        yield* choose(rhea, receipts, "Notion 1", "always");
        yield* later(10);
        sendMail("box-rhea", RECEIPTS, "Notion 2", "Notion. Amount paid $44.00", {
          vendor: "Notion",
          amount: "$44.00",
          WAY: paid("Amount paid"),
        });
        // Held lookalike referencing notionExp is re-evaluated on the next pass after record-page Undo.
        sendMail("box-rhea", CARD, "Notion part", "NOTION 4401. USD 20.00 charged.", {
          vendor: "Notion",
          amount: "USD 20.00",
          WAY: paid("charged"),
        });
        yield* later();
        const notionExp = (yield* expenses).find((one) => one.amount === 4400)!;
        assert.include(yield* item(rhea, card, "Notion part"), { state: "held" });
        const undoneMail = yield* engine.undo([rhea], {
          orgId,
          requestId: "undo-notion-2",
          record: notionExp.id,
        });
        assert.strictEqual(undoneMail._tag, "undone");
        const notionItem = yield* item(rhea, receipts, "Notion 2");
        assert.include(notionItem, { state: "skipped", why: "You took it out.", record: null });
        assert.deepStrictEqual(notionItem.can, ["never"]);
        // Statement upload after mail -> record-page Undo marks it out too.
        lines.says = () => ["Notion"];
        const notionCsv = Buffer.from(
          `Date,Description,Debit,Credit\n${String(notionExp.bought)},NOTION 4401,44.00,\n`,
        ).toString("base64");
        const notionStmt = yield* feeds.ownLines([rhea], {
          ...place,
          data: notionCsv,
          currency: "USD",
        });
        assert.strictEqual(notionStmt._tag, "lines");
        if (notionStmt._tag === "lines") assert.strictEqual(notionStmt.lines[0]?.out, true);
        // Card alert for the exact undone charge is held as taken out, and the held $20 lookalike wakes and adds.
        sendMail("box-rhea", CARD, "Notion alert", "NOTION 4401. USD 44.00 charged.", {
          vendor: "Notion",
          amount: "USD 44.00",
          WAY: paid("charged"),
        });
        yield* later();
        assert.include(yield* item(rhea, card, "Notion alert"), {
          state: "held",
          why: "It looks like one you took out. Add it again?",
        });
        assert.strictEqual((yield* item(rhea, card, "Notion part")).state, "made");
        assert.lengthOf(
          (yield* expenses).filter((one) => one.amount === 4400),
          0,
        );

        // 3. Personal mail with Yes, always -> Void -> shown as void, not counted/out, card alert asks, restore brings it back.
        sendMail("box-rhea", RECEIPTS, "Linear 1", "Linear. Amount paid $12.00", {
          vendor: "Linear",
          amount: "$12.00",
          WAY: paid("Amount paid"),
        });
        yield* later();
        yield* choose(rhea, receipts, "Linear 1", "always");
        yield* later(10);
        sendMail("box-rhea", RECEIPTS, "Linear 2", "Linear. Amount paid $32.00", {
          vendor: "Linear",
          amount: "$32.00",
          WAY: paid("Amount paid"),
        });
        yield* later();
        const linearExp = (yield* expenses).find((one) => one.amount === 3200)!;
        const voided = yield* engine.act([rhea], {
          orgId,
          requestId: "void-linear-2",
          commands: [{ do: "move", id: linearExp.id, by: "void" }],
        });
        assert.strictEqual(voided._tag, "done");
        const linearItem = yield* item(rhea, receipts, "Linear 2");
        assert.include(linearItem, { state: "skipped", why: "Void.", record: linearExp.id });
        assert.deepStrictEqual(linearItem.can, ["never"]);
        // Statement upload does NOT mark a voided charge as counted or out.
        lines.says = () => ["Linear"];
        const linearCsv = Buffer.from(
          `Date,Description,Debit,Credit\n${String(linearExp.bought)},LINEAR,32.00,\n`,
        ).toString("base64");
        const linearStmt = yield* feeds.ownLines([rhea], {
          ...place,
          data: linearCsv,
          currency: "USD",
        });
        assert.strictEqual(linearStmt._tag, "lines");
        if (linearStmt._tag === "lines") {
          assert.isUndefined(linearStmt.lines[0]?.counted);
          assert.isUndefined(linearStmt.lines[0]?.out);
        }
        // Card alert for the exact voided charge asks instead of auto-adding.
        sendMail("box-rhea", CARD, "Linear alert", "LINEAR. USD 32.00 charged.", {
          vendor: "Linear",
          amount: "USD 32.00",
          WAY: paid("charged"),
        });
        yield* later();
        assert.include(yield* item(rhea, card, "Linear alert"), {
          state: "held",
          why: "It looks like one that was voided. Add it again?",
        });
        // A deliberate replacement on a voided charge goes through when confirmed.
        yield* choose(rhea, card, "Linear alert", "once");
        assert.lengthOf(
          (yield* expenses).filter((one) => one.amount === 3200 && one.status !== "void"),
          1,
        );
        // Restoring the voided expense brings the feed item back to made naturally.
        const restored = yield* engine.act([rhea], {
          orgId,
          requestId: "restore-linear-2",
          commands: [{ do: "move", id: linearExp.id, by: "restore" }],
        });
        assert.strictEqual(restored._tag, "done");
        assert.include(yield* item(rhea, receipts, "Linear 2"), {
          state: "made",
          why: null,
          record: linearExp.id,
        });

        // 4. By hand -> Undo -> mail: undoing a hand-entered expense lets the incoming mail record it cleanly.
        const handAdded = yield* engine.act([rhea], {
          orgId,
          requestId: "hand-vercel-1",
          commands: [
            {
              do: "add",
              kind: "expenses",
              with: {
                what: "Vercel",
                vendor: "Vercel",
                currency: "USD",
                amount: { minor: 2000, currency: "USD" },
                bought: String(linearExp.bought),
              },
            },
          ],
        });
        assert.strictEqual(handAdded._tag, "done");
        if (handAdded._tag === "done") {
          const undoneHand = yield* engine.undo([rhea], {
            orgId,
            requestId: "undo-hand-vercel-1",
            record: handAdded.wrote[0]!.id,
          });
          assert.strictEqual(undoneHand._tag, "undone");
        }
        sendMail("box-rhea", RECEIPTS, "Vercel 1", "Vercel. Amount paid $20.00", {
          vendor: "Vercel",
          amount: "$20.00",
          WAY: paid("Amount paid"),
        });
        yield* later();
        assert.include(yield* item(rhea, receipts, "Vercel 1"), { state: "held" });
        assert.notInclude((yield* item(rhea, receipts, "Vercel 1")).why ?? "", "took out");
        yield* choose(rhea, receipts, "Vercel 1", "once");
        assert.lengthOf(
          (yield* expenses).filter((one) => one.vendor === "Vercel"),
          1,
        );
      }).pipe(Effect.provide(fileLayer)),
  );

  it.effect(
    "handles in-flight Undo/Void, same-sender resend, auto-skipped twin wake, Add-it-again actions, archived Space, and taken-out restore",
    () =>
      Effect.gen(function* () {
        const {
          feeds,
          on,
          mail: sendMail,
          later,
          item,
          choose,
          expenses,
          sql,
          store,
        } = yield* setUp;
        const engine = yield* SpaceEngine.SpaceEngine;
        const receipts = (yield* on(rhea, RECEIPTS, "USD")).feedId;
        const place = { orgId, space: "spending" };
        // Approve Figma on receipts first.
        sendMail("box-rhea", RECEIPTS, "Figma seed", "Figma. Amount paid $5.00 on 2026-12-01", {
          vendor: "Figma",
          amount: "$5.00",
          bought: "2026-12-01",
          WAY: paid("Amount paid"),
        });
        yield* later();
        yield* choose(rhea, receipts, "Figma seed", "always");
        yield* later(10);

        const tickLater = Effect.gen(function* () {
          yield* TestClock.adjust("11 minutes");
          yield* feeds.tick();
        });
        // Problem 4 (Undo during read) + Problem 8 (can = [once, skip], no shop):
        yield* TestClock.adjust("11 minutes");
        assert.deepStrictEqual(
          yield* feeds.ownLinesAdd([rhea], {
            ...place,
            currency: "USD",
            requestId: "stmt-inflight-undo",
            known: [],
            lines: [{ day: "2026-12-25", shop: "Figma", minor: 2400 }],
            rest: [],
          }),
          { _tag: "added", count: 1 },
        );
        const stmtExp1 = (yield* expenses).find((one) => one.amount === 2400)!;
        sendMail("box-rhea", RECEIPTS, "Figma inflight undo", "Figma. Amount paid $24.00", {
          vendor: "Figma",
          amount: "$24.00",
          WAY: paid("Amount paid"),
        });
        let inflightUndoTag = "";
        world.whileReading = Effect.gen(function* () {
          world.whileReading = Effect.void;
          const u = yield* engine.undo([rhea], {
            orgId,
            requestId: "undo-during-read",
            record: stmtExp1.id,
          });
          inflightUndoTag = u._tag;
        }).pipe(Effect.orDie);
        yield* feeds.tick();
        assert.strictEqual(inflightUndoTag, "undone");
        const heldUndo = yield* item(rhea, receipts, "Figma inflight undo");
        assert.strictEqual(heldUndo.state, "held");
        assert.strictEqual(heldUndo.why, "It looks like one you took out. Add it again?");
        assert.deepStrictEqual(heldUndo.can, ["once", "skip"]);
        assert.isUndefined(heldUndo.shop);
        assert.lengthOf(
          (yield* expenses).filter((one) => one.amount === 2400),
          0,
        );
        // Tapping skip skips ONLY this mail (does not mark Figma as "never").
        const skippedOne = yield* feeds.item([rhea], {
          orgId,
          feedId: receipts,
          itemId: heldUndo.itemId,
          do: "skip",
        });
        assert.strictEqual(skippedOne.state, "skipped");

        // Problem 4 (Void during read):
        assert.deepStrictEqual(
          yield* feeds.ownLinesAdd([rhea], {
            ...place,
            currency: "USD",
            requestId: "stmt-inflight-void",
            known: [],
            lines: [{ day: "2026-12-25", shop: "Figma", minor: 2800 }],
            rest: [],
          }),
          { _tag: "added", count: 1 },
        );
        const stmtExp2 = (yield* expenses).find(
          (one) => one.amount === 2800 && one.status !== "void",
        )!;
        sendMail("box-rhea", RECEIPTS, "Figma inflight void", "Figma. Amount paid $28.00", {
          vendor: "Figma",
          amount: "$28.00",
          WAY: paid("Amount paid"),
        });
        world.whileReading = Effect.gen(function* () {
          world.whileReading = Effect.void;
          yield* engine.act([rhea], {
            orgId,
            requestId: "void-during-read",
            commands: [{ do: "move", id: stmtExp2.id, by: "void" }],
          });
        }).pipe(Effect.orDie);
        yield* tickLater;
        const heldVoid = yield* item(rhea, receipts, "Figma inflight void");
        assert.strictEqual(heldVoid.state, "held");
        assert.strictEqual(heldVoid.why, "It looks like one that was voided. Add it again?");
        assert.deepStrictEqual(heldVoid.can, ["once", "skip"]);
        assert.isUndefined(heldVoid.shop);
        assert.lengthOf(
          (yield* expenses).filter((one) => one.amount === 2800 && one.status !== "void"),
          0,
        );

        // Problem 5: resent receipt from the SAME approved sender after Undo asks instead of auto-adding.
        sendMail("box-rhea", RECEIPTS, "Figma resend 1", "Figma. Amount paid $19.00", {
          vendor: "Figma",
          amount: "$19.00",
          WAY: paid("Amount paid"),
        });
        yield* tickLater;
        const resendExp = (yield* expenses).find((one) => one.amount === 1900)!;
        yield* engine.undo([rhea], {
          orgId,
          requestId: "undo-resend-1",
          record: resendExp.id,
        });
        sendMail("box-rhea", RECEIPTS, "Figma resend 2", "Figma. Amount paid $19.00", {
          vendor: "Figma",
          amount: "$19.00",
          WAY: paid("Amount paid"),
        });
        yield* tickLater;
        const heldResend = yield* item(rhea, receipts, "Figma resend 2");
        assert.strictEqual(heldResend.state, "held");
        assert.strictEqual(heldResend.why, "It looks like one you took out. Add it again?");
        assert.deepStrictEqual(heldResend.can, ["once", "skip"]);

        // Problem 7 (second half): auto-skipped twin wakes back when its target statement is undone.
        yield* TestClock.adjust("11 minutes");
        assert.deepStrictEqual(
          yield* feeds.ownLinesAdd([rhea], {
            ...place,
            currency: "USD",
            requestId: "stmt-twin-33",
            known: [],
            lines: [{ day: "2026-12-25", shop: "Figma", minor: 3300 }],
            rest: [],
          }),
          { _tag: "added", count: 1 },
        );
        const stmtExp33 = (yield* expenses).find((one) => one.amount === 3300)!;
        sendMail("box-rhea", RECEIPTS, "Figma twin 33", "Figma. Amount paid $33.00", {
          vendor: "Figma",
          amount: "$33.00",
          WAY: paid("Amount paid"),
        });
        yield* feeds.tick();
        assert.include(yield* item(rhea, receipts, "Figma twin 33"), {
          state: "skipped",
          why: "Another mail told of the same payment, and it is recorded.",
        });
        const undone33 = yield* engine.undo([rhea], {
          orgId,
          requestId: "undo-twin-33",
          record: stmtExp33.id,
        });
        assert.strictEqual(undone33._tag, "undone");
        // Opening What I paid wakes the auto-skipped twin to waiting (no false "recorded" claim).
        assert.strictEqual((yield* item(rhea, receipts, "Figma twin 33")).state, "waiting");
        yield* tickLater;
        assert.include(yield* item(rhea, receipts, "Figma twin 33"), {
          state: "held",
          why: "It looks like one you took out. Add it again?",
        });

        // (a) Taking out a charge from What I paid, putting it back, and taking it out a second time
        // must actually reverse the restored record instead of replaying the first removal's requestId.
        const back = yield* store.putBack(
          orgId,
          { id: rhea.personId, owner: true, roles: [] },
          { via: "test", records: [{ id: resendExp.id, rev: 2 }] },
        );
        assert.isFalse("no" in back);
        const restoredItem = yield* item(rhea, receipts, "Figma resend 1");
        assert.include(restoredItem, { state: "made", why: null, record: resendExp.id });
        // First take-out from What I paid (records rev 3 -> 4).
        yield* feeds.item([rhea], {
          orgId,
          feedId: receipts,
          itemId: restoredItem.itemId,
          do: "undo",
        });
        assert.include(yield* item(rhea, receipts, "Figma resend 1"), {
          state: "skipped",
          why: "You took it out.",
          record: null,
        });
        // Put back again (rev 4 -> 5), then take out a SECOND time from What I paid!
        const back2 = yield* store.putBack(
          orgId,
          { id: rhea.personId, owner: true, roles: [] },
          { via: "test", records: [{ id: resendExp.id, rev: 4 }] },
        );
        assert.isFalse("no" in back2);
        assert.include(yield* item(rhea, receipts, "Figma resend 1"), {
          state: "made",
          why: null,
          record: resendExp.id,
        });
        yield* feeds.item([rhea], {
          orgId,
          feedId: receipts,
          itemId: restoredItem.itemId,
          do: "undo",
        });
        assert.include(yield* item(rhea, receipts, "Figma resend 1"), {
          state: "skipped",
          why: "You took it out.",
          record: null,
        });
        assert.isUndefined((yield* expenses).find((one) => one.id === resendExp.id));

        // (b) Archiving the Space (retiring `expenses` while its table remains in catalog) leaves a
        // voided statement item as skipped / Void., not flipped back to made.
        assert.deepStrictEqual(
          yield* feeds.ownLinesAdd([rhea], {
            ...place,
            currency: "USD",
            requestId: "stmt-archive-19",
            known: [],
            lines: [{ day: "2026-12-25", shop: "Loom", minor: 1900 }],
            rest: [],
          }),
          { _tag: "added", count: 1 },
        );
        const loomExp = (yield* expenses).find((one) => one.amount === 1900)!;
        yield* engine.act([rhea], {
          orgId,
          requestId: "void-loom-19",
          commands: [{ do: "move", id: loomExp.id, by: "void" }],
        });
        const [stmtRow] = yield* sql<{ feedId: string; itemId: string }>`SELECT feed_id AS "feedId",
            item_id AS "itemId"
          FROM avalon_engine_feed_items WHERE org_id = ${orgId} AND record_id = ${loomExp.id}`;
        const loomItem = () =>
          Effect.map(feeds.items([rhea], { orgId, feedId: stmtRow!.feedId }), (page) =>
            page.items.find((one) => one.itemId === stmtRow!.itemId),
          );
        assert.include(yield* loomItem(), { state: "skipped", why: "Void." });
        const company = yield* store.company(orgId);
        const archived = yield* store.publish(orgId, {
          sources: company.sources.filter((s) =>
            ["clients", "deals", "invoices", "projects", "tasks"].includes(s.space),
          ),
          over: company.definition,
          checkId: "archive-spending",
          by: rhea.personId,
        });
        assert.isTrue(archived.ok, JSON.stringify(archived));
        assert.include(yield* loomItem(), { state: "skipped", why: "Void." });
      }).pipe(Effect.provide(fileLayer)),
  );
});

it("knows a shop by its name, whatever number stands beside it", () => {
  assert.strictEqual(shopKey("FIGMA* 88213"), shopKey("Figma"));
  assert.notStrictEqual(shopKey("Amazon Web Services"), shopKey("Amazon"));
  // A yes to one of two shops is no yes to the other.
  assert.notStrictEqual(shopKey("Studio 24"), shopKey("Studio 54"));
  assert.isTrue(mayBeOneShop("FIGMA* MONTHLY", "Figma, Inc."));
  assert.isFalse(mayBeOneShop("The Hindu", "The Economist"));
});
