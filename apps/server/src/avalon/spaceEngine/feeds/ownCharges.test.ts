// Loaded first: the chat and trigger modules import each other.
import "../../chat/AvalonChatService.ts";
import { assert, describe, it } from "@effect/vitest";
import type { AvalonChatError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { allTold } from "../../bell/bell.testkit.ts";
import * as Asks from "../../questions/AvalonAsks.testkit.ts";
import { systemWho } from "../service/chatRefs.ts";
import { writeAs } from "../tasks.testkit.ts";
import { readMySpaceWaits } from "../waits/query.ts";
import { takeMailFromCard } from "./mailCard.ts";
import { mayBeOneShop, shopKey } from "./ownCharges.ts";
import {
  boxes,
  CARD,
  layer,
  paid,
  type Person,
  RECEIPTS,
  seen,
  setUp,
  TODAY,
} from "./ownCharges.testkit.ts";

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
        assert.strictEqual(asks.why, "“Figma”: $15, 15 Dec 2026");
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
      assert.deepStrictEqual((yield* choose(rhea, feedId, "Gift card", "undo")).can, []);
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
      // Its card alert, in the card's own currency: the same charge, and nothing is worked out.
      onCard("Card", "FIGMA* MONTHLY", "INR 1,268.50");
      yield* later();
      const told = yield* item(rhea, card, "Card");
      assert.strictEqual(told.state, "skipped", told.why ?? "");
      assert.lengthOf(told.same, 1);
      assert.deepStrictEqual(told.can, ["add"]);
      assert.lengthOf(yield* expenses, 1);

      // One alert stands for one receipt. The next is a charge of its own, and asked about.
      onCard("Card again", "FIGMA* MONTHLY", "INR 1,268.50");
      yield* later();
      assert.include(yield* item(rhea, card, "Card again"), { state: "held" });
      // The receipt sent twice is asked about too, not counted twice.
      mail("box-rhea", RECEIPTS, "Receipt, resent", RECEIPT, receipt);
      yield* later();
      const again = yield* item(rhea, receipts, "Receipt, resent");
      assert.include(again, { state: "held" });
      assert.lengthOf(again.same, 1);
      assert.lengthOf(yield* expenses, 1);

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
});

describe("whose mail it is", () => {
  it.effect("is read for the one sender they chose, and nobody else sees or runs it", () =>
    Effect.gen(function* () {
      const { on, mail, later, itemsOf, item, feeds } = yield* setUp;
      mail("box-zoya", "clinic@health.example", "Your results", "Private.");
      mail("box-company", RECEIPTS, "The company's own", RECEIPT, receipt);
      const feed = yield* on(zoya, RECEIPTS, "USD");
      const { feedId, mark } = feed;
      mail("box-zoya", RECEIPTS, "Receipt", RECEIPT, receipt);
      mail("box-zoya", RECEIPTS, "Your code is 482913", "Your sign-in code is 482913.");
      mail("box-zoya", RECEIPTS, "Forged", RECEIPT, receipt);
      const forged = boxes.get("box-zoya")!.held;
      const one = forged.get("Forged")!;
      forged.set("Forged", { ...one, mail: { ...one.mail, authResults: [] } });
      yield* later();
      assert.deepStrictEqual([...new Set(seen.searched)], [`box-zoya:${RECEIPTS}`]);
      assert.isFalse(seen.prompts.some((prompt) => /results|482913|company's own/.test(prompt)));
      const mails = yield* itemsOf(zoya, feedId);
      assert.lengthOf(mails, 3);
      assert.deepStrictEqual(mails.map((each) => each.state).toSorted(), [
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
        feeds.items([zoya], company),
        feeds.item([zoya], { ...company, itemId: "any", do: "add" }),
        feeds.turn([zoya], { ...company, to: "on", mark: ofCompany.mark }),
      ])
        assert.strictEqual(
          (yield* Effect.flip(tried as Effect.Effect<object, AvalonChatError>)).reason,
          "not_allowed",
        );
      // Nor does saying it is their own make the company's one theirs.
      const asOwn = feeds.save([zoya], { ...company, plan: feed.plan, own: true });
      assert.strictEqual((yield* Effect.flip(asOwn)).reason, "not_allowed");
      yield* feeds.turn([rhea], { ...company, to: "removed", mark: ofCompany.mark });

      // An agent's card turns it on for the person whose mailbox it is, and for no one else.
      yield* feeds.turn([zoya], { orgId, feedId, to: "removed", mark });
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
      yield* role([]);
      mail("box-zoya", RECEIPTS, "After", RECEIPT, receipt);
      yield* later(20);
      assert.include(yield* mine, { state: "paused" });
      assert.include((yield* mine).why!, "An owner has to let you add");

      yield* role(["team"]);
      yield* feeds.turn([zoya], { orgId, feedId, to: "on", mark: (yield* mine).mark });
      yield* sql`UPDATE avalon_connections SET removed_at = ${TODAY}
        WHERE connection_id = 'box-zoya'`;
      seen.searched = [];
      yield* later(1);
      assert.include(yield* mine, { state: "paused" });
      assert.include((yield* mine).why!, "isn't connected");
      assert.deepStrictEqual(seen.searched, []);

      // What they paid stays the company's record. What was read of their mail goes with them.
      yield* sql`UPDATE avalon_people SET removed_at = '2027-01-20T00:00:00.000Z'
        WHERE person_id = 'zoya'`;
      yield* later(1);
      assert.lengthOf(yield* expenses, 1);
      assert.strictEqual((yield* Effect.exit(itemsOf(zoya, feedId)))._tag, "Failure");
      for (const table of [
        "avalon_engine_feeds",
        "avalon_engine_feed_items",
        "avalon_engine_own_shops",
      ])
        assert.deepStrictEqual(yield* sql`SELECT * FROM ${sql(table)}`, []);
    }).pipe(Effect.provide(layer)),
  );
});

it("knows a shop by its name, whatever number stands beside it", () => {
  assert.strictEqual(shopKey("FIGMA* 88213"), shopKey("Figma"));
  assert.notStrictEqual(shopKey("Amazon Web Services"), shopKey("Amazon"));
  assert.isTrue(mayBeOneShop("FIGMA* MONTHLY", "Figma, Inc."));
  assert.isFalse(mayBeOneShop("The Hindu", "The Economist"));
});
