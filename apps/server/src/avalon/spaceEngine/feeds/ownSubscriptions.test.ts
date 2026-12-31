// Loaded first: the chat and trigger modules import each other.
import "../../chat/AvalonChatService.ts";
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";

import * as Asks from "../../questions/AvalonAsks.testkit.ts";
import * as RoutineModel from "../../reader/routineAsk.ts";
import { allTold } from "../../bell/bell.testkit.ts";
import { everyRow, systemWho } from "../service/chatRefs.ts";
import { writeAs } from "../tasks.testkit.ts";
import { sweepOrg } from "../waits/sweep.ts";
import { sayShop } from "./ownCharges.ts";
import { layer, paid, type Person, RECEIPTS, seen, setUp, world } from "./ownCharges.testkit.ts";
import * as SpaceFeeds from "./SpaceFeeds.ts";

const { orgId, rhea, zoya } = Asks;
const WHICH = "Which subscription is this for?";
const MONTHS = [
  ["2026-08-05", "August 5, 2026"],
  ["2026-09-05", "September 5, 2026"],
  ["2026-10-05", "October 5, 2026"],
  ["2026-11-05", "November 5, 2026"],
  ["2026-12-05", "December 5, 2026"],
] as const;

const setUpPlans = Effect.gen(function* () {
  const rig = yield* setUp;
  let made = 0;
  const receipt = (who: Person, day: string, printed: string, amount: string, note = "") => {
    made += 1;
    const subject = `${printed} ${amount}${note}`;
    rig.mail(
      who === rhea ? "box-rhea" : "box-zoya",
      RECEIPTS,
      subject,
      `Thanks for your payment. Figma, Inc. Receipt number ${1000 + made}. Amount paid ${amount} on ${printed}.${note}`,
      { vendor: "Figma", amount, bought: [printed, day], WAY: paid("Amount paid") },
      day,
    );
    return subject;
  };
  const subscription = (who: Person, what: string, minor: number, more: object = {}) =>
    Effect.map(
      writeAs(orgId, rhea.personId, [
        {
          do: "add",
          kind: "subscriptions",
          with: {
            currency: "USD",
            what,
            vendor: "Figma",
            amount: { minor, currency: "USD" },
            cycle: "monthly",
            renews: "2027-01-05",
            funded_by: who.personId,
            payback: "owed",
            ...more,
          },
        },
      ]),
      ([id]) => id!,
    );
  const byHand = (with_: object) =>
    Effect.map(
      writeAs(orgId, rhea.personId, [
        {
          do: "add",
          kind: "expenses",
          with: {
            currency: "USD",
            what: "Figma",
            vendor: "Figma",
            amount: { minor: 1500, currency: "USD" },
            funded_by: rhea.personId,
            payback: "owed",
            ...with_,
          },
        },
      ]),
      ([id]) => id!,
    );
  /** What each subscription holds, oldest first: "2026-08-05 1500". */
  const filed = (id: string | null) =>
    Effect.map(rig.expenses, (all) =>
      all
        .flatMap((one) => (one.subscription === id ? [`${one.bought} ${one.amount}`] : []))
        .toSorted(),
    );
  const states = (who: Person, feedId: string) =>
    Effect.map(rig.itemsOf(who, feedId), (all) => {
      const sum: Record<string, number> = {};
      for (const { state } of all) sum[state] = (sum[state] ?? 0) + 1;
      return sum;
    });
  return { ...rig, receipt, subscription, byHand, filed, states };
});

describe("a receipt from someone's own mail and the subscription it is for", () => {
  it.effect("is told by its amount, asks once about a new price, and doubles nothing", () =>
    Effect.gen(function* () {
      const { on, later, item, choose, receipt, subscription, byHand, filed, states } =
        yield* setUpPlans;
      const pro = yield* subscription(rhea, "Figma Professional", 1500);
      const org = yield* subscription(rhea, "Figma Organization", 4500);
      const gone = yield* subscription(rhea, "Figma Weave", 900);
      yield* writeAs(orgId, rhea.personId, [{ do: "move", id: gone, by: "cancel" }]);
      // October was put in by hand, as a receipt of the plan it is for.
      yield* byHand({ bought: "2026-10-05", subscription: pro });
      const old = [MONTHS[0], MONTHS[1]].map(([day, said]) => receipt(rhea, day, said, "$12.00"));
      for (const [day, said] of MONTHS.slice(2)) receipt(rhea, day, said, "$15.00");
      for (const [day, said] of MONTHS) receipt(rhea, day, said, "$45.00");
      receipt(rhea, "2026-08-05", "August 5, 2026", "$9.00");
      const { feedId, back } = yield* on(rhea, RECEIPTS, "USD", "2026-08-01");
      assert.deepStrictEqual(back, { from: "2026-08-01", found: 0, done: 0, listing: true });
      yield* later();
      // One yes for the shop, and every old payment of it is read.
      yield* choose(rhea, feedId, "December 5, 2026 $15.00", "always");
      yield* later();
      assert.deepStrictEqual(
        yield* filed(org),
        MONTHS.map(([day]) => `${day} 4500`),
      );
      assert.deepStrictEqual(yield* filed(gone), ["2026-08-05 900"]);
      assert.deepStrictEqual(yield* filed(pro), [
        "2026-10-05 1500",
        "2026-11-05 1500",
        "2026-12-05 1500",
      ]);
      const same = yield* item(rhea, feedId, "October 5, 2026 $15.00");
      assert.include(same, { state: "skipped" });
      assert.include(same.why ?? "", "already there");

      // An older price could be a plan nobody wrote down: one answer settles all of that price.
      const asked = yield* item(rhea, feedId, old[0]!);
      assert.include(asked, { state: "held", why: WHICH });
      assert.deepStrictEqual(asked.which, [{ id: pro, title: "Figma Professional" }]);
      assert.include(yield* choose(rhea, feedId, old[0]!, "add", pro), { state: "made" });
      yield* later();
      assert.deepStrictEqual((yield* filed(pro)).slice(0, 2), [
        "2026-08-05 1200",
        "2026-09-05 1200",
      ]);
      assert.deepStrictEqual(yield* states(rhea, feedId), { made: 10, skipped: 1 });
      assert.deepStrictEqual(yield* filed(null), []);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("asks between two plans at one price, and takes 'none of them' for an answer", () =>
    Effect.gen(function* () {
      const { on, later, item, choose, receipt, subscription, byHand, filed, expenses } =
        yield* setUpPlans;
      const one = yield* subscription(rhea, "Figma for design", 1500);
      const two = yield* subscription(rhea, "Figma for the shop", 1500);
      const apart = yield* subscription(rhea, "Figma mid-month", 1500, { renews: "2027-01-20" });
      const { feedId } = yield* on(rhea, RECEIPTS, "USD", "2026-10-01");
      // By hand and with no subscription named: still that payment, whoever wrote it down.
      const hand = yield* byHand({ bought: "2026-10-20" });
      receipt(rhea, "2026-10-20", "October 20, 2026", "$15.00");
      const both = receipt(rhea, "2026-11-05", "November 5, 2026", "$15.00");
      const none = receipt(rhea, "2026-12-05", "December 5, 2026", "$15.00");
      receipt(rhea, "2026-11-20", "November 20, 2026", "$15.00");
      yield* later();
      yield* choose(rhea, feedId, "November 20, 2026 $15.00", "always");
      yield* later();
      // The one that renews about then is the one, when only one does.
      assert.deepStrictEqual(yield* filed(apart), ["2026-11-20 1500"]);
      const twice = yield* item(rhea, feedId, "October 20, 2026 $15.00");
      assert.deepStrictEqual(
        twice.same.map(({ id }) => id),
        [hand],
      );
      yield* choose(rhea, feedId, "October 20, 2026 $15.00", "skip");
      assert.deepStrictEqual(yield* filed(apart), ["2026-10-20 1500", "2026-11-20 1500"]);
      const asked = yield* item(rhea, feedId, both);
      assert.sameMembers(
        asked.which!.map(({ id }) => id),
        [one, two],
      );
      yield* choose(rhea, feedId, both, "add", two);
      assert.deepStrictEqual(yield* filed(two), ["2026-11-05 1500"]);
      yield* choose(rhea, feedId, none, "add");
      assert.deepStrictEqual(yield* filed(null), ["2026-12-05 1500"]);
      assert.lengthOf(yield* expenses, 4);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("never tells one person of another's subscription", () =>
    Effect.gen(function* () {
      const { on, later, item, choose, receipt, subscription, filed } = yield* setUpPlans;
      const hers = yield* subscription(rhea, "Rhea's own Figma", 1500);
      const { feedId } = yield* on(zoya, RECEIPTS, "USD");
      const subject = receipt(zoya, "2026-12-15", "December 15, 2026", "$15.00");
      yield* later();
      const asked = yield* item(zoya, feedId, subject);
      assert.isUndefined(asked.which);
      assert.notInclude(JSON.stringify(asked), "Rhea's own");
      const tried = yield* Effect.exit(choose(zoya, feedId, subject, "always", hers));
      assert.notInclude(JSON.stringify(tried), "Rhea's own");
      assert.deepStrictEqual(yield* filed(hers), []);
    }).pipe(Effect.provide(layer)),
  );
});

/** Shops that never send a receipt: what each sends, and what the model says of it, right or wrong. */
const SILENT = [
  {
    shop: "Notely",
    is: "paid",
    text: "Invoice N-204. Notely Team, December. USD 15.00 was charged to your Visa. Status: settled.",
    fields: { vendor: "Notely", amount: "USD 15.00", WAY: paid("Status: settled") },
  },
  {
    shop: "Papierhaus",
    is: "paid",
    text: "Papierhaus Rechnung 88. Der Betrag von 15,00 USD wurde Ihrer Karte am 12. Dezember 2026 belastet.",
    fields: {
      vendor: "Papierhaus",
      amount: "15,00 USD",
      bought: ["12. Dezember 2026", "2026-12-12"],
      WAY: paid("belastet"),
    },
  },
  {
    shop: "Pixelry",
    is: "paid",
    text: "Your Pixelry subscription renewed on December 12, 2026 for $15.00. See you next month.",
    fields: {
      vendor: "Pixelry",
      amount: "$15.00",
      bought: ["December 12, 2026", "2026-12-12"],
      WAY: paid("renewed"),
    },
  },
  {
    shop: "Orivelle",
    is: "paid",
    text: "Tu suscripción a Orivelle se ha renovado por 15,00 USD.",
    fields: { vendor: "Orivelle", amount: "15,00 USD", WAY: paid("se ha renovado") },
  },
  {
    shop: "Cloudloft",
    is: "no price",
    text: "Good news: your Cloudloft plan has renewed for another month.",
    fields: { vendor: "Cloudloft", WAY: paid("has renewed") },
  },
  {
    shop: "Librairie",
    is: "no price",
    text: "Votre abonnement Librairie a été renouvelé.",
    fields: { vendor: "Librairie", WAY: paid("a été renouvelé") },
  },
  {
    shop: "Heron",
    is: "not paid",
    text: "Heron invoice 31. Amount due: $15.00. Please pay by December 28, 2026.",
    // The day it is due, taken for the day it was paid.
    fields: {
      vendor: "Heron",
      amount: "$15.00",
      bought: ["December 28, 2026", "2026-12-28"],
      WAY: paid("Please pay"),
    },
  },
  {
    shop: "Lindwurm",
    is: "not paid",
    text: "Lindwurm Rechnung 7. Offener Betrag 15,00 USD. Bitte bis 28. Dezember 2026 überweisen.",
    fields: {
      vendor: "Lindwurm",
      amount: "15,00 USD",
      WAY: ["Offener Betrag", "Not paid yet"],
    },
  },
  {
    shop: "Brisk",
    is: "not paid",
    text: "Your Brisk plan renews on January 12, 2027. We will charge $15.00 to your card.",
    fields: {
      vendor: "Brisk",
      amount: "$15.00",
      bought: ["January 12, 2027", "2027-01-12"],
      WAY: paid("renews"),
    },
  },
  {
    shop: "Rioja",
    is: "not paid",
    text: "Tu suscripción a Rioja se renovará el 12 de enero de 2027 por 15,00 USD.",
    fields: undefined,
  },
] as const;

describe("a shop that never sends a receipt", () => {
  it.effect("counts what says it was paid, once, and asks once about the rest", () =>
    Effect.gen(function* () {
      const { on, later, itemsOf, item, choose, mail, subscription, expenses } = yield* setUpPlans;
      const plans = new Map<string, string>();
      for (const { shop } of SILENT) {
        const more = { vendor: shop, renews: "2026-12-12" };
        plans.set(shop, yield* subscription(rhea, `${shop} plan`, 1500, more));
        yield* sayShop(orgId, rhea.personId, shop, "yes");
      }
      const { feedId } = yield* on(rhea, RECEIPTS, "USD", "2026-12-01");
      for (const { shop, text, fields } of SILENT)
        mail("box-rhea", RECEIPTS, `${shop} mail`, text, fields, "2026-12-12");
      // The receipt of what an invoice already told of.
      mail(
        "box-rhea",
        RECEIPTS,
        "Notely again",
        "Notely payment received: USD 15.00, thank you.",
        { vendor: "Notely", amount: "USD 15.00", WAY: paid("payment received") },
        "2026-12-14",
      );
      yield* later();
      const shops = (is: string) => SILENT.flatMap((one) => (one.is === is ? [one.shop] : []));
      const recorded = Effect.map(expenses, (all) => all.map((one) => one.vendor).toSorted());
      assert.deepStrictEqual(yield* recorded, shops("paid").toSorted());
      assert.include(yield* item(rhea, feedId, "Notely again"), { state: "skipped" });

      // Told once what nothing came for. What waits for a look is asked about there, and not twice.
      yield* sweepOrg(orgId, Date.parse("2026-12-15T10:00:00.000Z"));
      const asked = (yield* allTold).filter((line) => line.includes("Did it renew?"));
      const waiting = (yield* itemsOf(rhea, feedId)).flatMap((one) =>
        one.state === "held" ? [one.subject.split(" ")[0]!] : [],
      );
      assert.sameMembers(waiting, [...shops("no price"), "Heron", "Brisk"]);
      assert.deepStrictEqual(
        asked,
        ["Lindwurm", "Rioja"].map(
          (shop) =>
            `rhea: ${shop} plan · ${shop} plan (Spending): Nothing came for its last renewal. Did it renew?`,
        ),
      );
      const renewals = Effect.map(everyRow(orgId, systemWho(), { kind: "subscriptions" }), (rows) =>
        rows.flatMap((row) => (row.cells.renews === "2027-01-12" ? [row.cells.vendor] : [])),
      );
      assert.sameMembers([...(yield* renewals)], shops("paid"));

      // No amount in the mail: the subscription's own, when they say so, and called that.
      const cloud = yield* item(rhea, feedId, "Cloudloft mail");
      assert.strictEqual(
        cloud.why,
        "It gives no amount. Your subscription “Cloudloft plan” is $15: add it at that price?",
      );
      yield* choose(rhea, feedId, "Cloudloft mail", "add");
      const [added] = (yield* everyRow(orgId, systemWho(), { kind: "expenses" })).filter(
        (row) => row.cells.vendor === "Cloudloft",
      );
      assert.deepInclude(added!.cells, {
        what: "Cloudloft plan (price from the subscription)",
        amount: 1500,
        subscription: plans.get("Cloudloft"),
      });

      // A shop may send both. Whichever comes first, one renewal is one payment.
      const had = (yield* expenses).length;
      const cloudAgain = { vendor: "Cloudloft", WAY: paid("renewed") };
      mail("box-rhea", RECEIPTS, "Cloudloft again", "Cloudloft renewed.", cloudAgain);
      const receipt = { vendor: "Librairie", amount: "USD 15.00", WAY: paid("Paid") };
      mail("box-rhea", RECEIPTS, "Librairie paid", "Librairie. Paid USD 15.00.", receipt);
      yield* later();
      assert.include(yield* item(rhea, feedId, "Cloudloft again"), { state: "skipped" });
      assert.include(yield* item(rhea, feedId, "Librairie mail"), { state: "skipped" });
      assert.lengthOf(yield* expenses, had + 1);
    }).pipe(Effect.provide(layer)),
  );
});

describe("old mail", () => {
  it.effect("goes on where it was after a restart, and asks a model only for a new shape", () =>
    Effect.gen(function* () {
      const { on, later, receipt, subscription, choose, filed, states, feeds, expenses } =
        yield* setUpPlans;
      const pro = yield* subscription(rhea, "Figma Professional", 1500);
      const first = receipt(rhea, "2026-12-05", "December 5, 2026", "$15.00");
      const { feedId } = yield* on(rhea, RECEIPTS, "USD", "2026-12-01");
      yield* later();
      yield* choose(rhea, feedId, first, "always");
      yield* later();
      // Each says something else at the end, so that each is a shape of its own.
      const words = ["one", "two", "three", "four", "five", "six", "seven", "eight"];
      for (const [n, word] of words.entries())
        receipt(
          rhea,
          `2026-0${n + 1}-05`,
          `${["January", "February", "March", "April", "May", "June", "July", "August"][n]!} 5, 2026`,
          "$15.00",
          ` Note ${word}.`,
        );
      const listed = yield* feeds.list([rhea], { orgId, space: "spending", own: true });
      const mark = listed.feeds[0]!.mark;
      yield* feeds.turn([rhea], { orgId, feedId, to: "on", mark, from: "2026-01-01" });

      const restart = Layer.build(
        Layer.fresh(SpaceFeeds.layer).pipe(Layer.provide(RoutineModel.layer)),
      );
      /** Runs a pass, stops the host where `at` says it is, and starts it again. */
      const stopAt = Effect.fnUntraced(function* (arm: (here: Effect.Effect<void>) => void) {
        const here = yield* Deferred.make<void>();
        arm(Effect.andThen(Deferred.succeed(here, undefined), Effect.never));
        const pass = yield* Effect.forkChild(later());
        yield* Deferred.await(here);
        yield* Fiber.interrupt(pass);
        yield* restart;
      });
      let read = 0;
      yield* stopAt((here) => {
        world.whileReading = Effect.suspend(() => ((read += 1) === 6 ? here : Effect.void));
      });
      const half = (yield* expenses).length;
      assert.isAbove(half, 1);
      assert.isBelow(half, 9);
      world.whileReading = Effect.void;
      const before = seen.prompts.length;
      yield* later();
      assert.deepStrictEqual(yield* states(rhea, feedId), { made: 9 });
      assert.lengthOf(yield* filed(pro), 9);
      // Only what wasn't done is read again.
      assert.strictEqual(seen.prompts.length - before, 9 - half);

      const back = Effect.map(
        feeds.list([rhea], { orgId, space: "spending", own: true }),
        (all) => all.feeds[0]!.back,
      );
      assert.deepStrictEqual(yield* back, { from: "2026-01-01", found: 9, done: 9 });

      // Another month in words already read twice takes no model at all.
      for (const [day, said] of [
        ["2025-12-05", "December 5, 2025"],
        ["2025-11-05", "November 5, 2025"],
        ["2025-10-05", "October 5, 2025"],
        ["2025-09-05", "September 5, 2025"],
      ] as const)
        receipt(rhea, day, said, "$15.00");
      yield* feeds.turn([rhea], { orgId, feedId, to: "on", mark, from: "2025-09-01" });
      world.pageSize = 2;
      yield* later();
      const known = seen.prompts.length;
      receipt(rhea, "2025-08-05", "August 5, 2025", "$15.00");
      receipt(rhea, "2025-07-05", "July 5, 2025", "$15.00", " Refunded in part.");
      yield* feeds.turn([rhea], { orgId, feedId, to: "on", mark, from: "2025-07-01" });
      yield* later();
      assert.strictEqual(seen.prompts.length - known, 1);
      assert.lengthOf(yield* filed(pro), 15);
    }).pipe(Effect.provide(layer)),
  );
});
