// Loaded first: the chat and trigger modules import each other.
import "../../chat/AvalonChatService.ts";
import { assert, describe, it } from "@effect/vitest";
import type { AvalonChatError } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";

import { cardHiddenFrom } from "../../chat/privateCards.ts";
import * as Asks from "../../questions/AvalonAsks.testkit.ts";
import { everyRow, systemWho } from "../service/chatRefs.ts";
import { writeAs } from "../tasks.testkit.ts";
import { CARD, layer, paid, type Person, RECEIPTS, setUp } from "./ownCharges.testkit.ts";
import type { AskedLine, OwnPlanAsked, PlanProposal } from "./ownPlan.ts";

const { orgId, rhea, zoya } = Asks;
const PRO: AskedLine = {
  what: "Figma Professional",
  shop: "Figma",
  minor: 1500,
  currency: "USD",
  every: "monthly",
  from: [RECEIPTS],
};
const ORG: AskedLine = { ...PRO, what: "Figma Organization", minor: 4500 };
const DAYS = {
  "2026-08-05": "August 5, 2026",
  "2026-09-05": "September 5, 2026",
  "2026-10-05": "October 5, 2026",
  "2026-11-05": "November 5, 2026",
  "2026-12-05": "December 5, 2026",
  "2027-01-05": "January 5, 2027",
} as const;

const setUpMail = Effect.gen(function* () {
  const rig = yield* setUp;
  let made = 0;
  const receipt = (who: Person, day: keyof typeof DAYS, amount: string) => {
    made += 1;
    const subject = `${DAYS[day]} ${amount}`;
    rig.mail(
      who === rhea ? "box-rhea" : "box-zoya",
      RECEIPTS,
      subject,
      `Thanks for your payment. Figma, Inc. Receipt number ${1000 + made}. Amount paid ${amount} on ${DAYS[day]}.`,
      { vendor: "Figma", amount, bought: [DAYS[day], day], WAY: paid("Amount paid") },
      day,
    );
    return subject;
  };
  const ask = (who: Person, asked: Partial<OwnPlanAsked> & Pick<OwnPlanAsked, "lines">) =>
    rig.feeds.proposePlan([who], { orgId, space: "spending", since: "2026-08-01", ...asked });
  /** Asks as an agent does: again and again until the old mail is read. */
  const plan = Effect.fnUntraced(function* (...args: Parameters<typeof ask>) {
    let shown: PlanProposal = yield* ask(...args);
    for (let pass = 0; pass < 5 && shown._tag === "reading"; pass += 1) {
      yield* rig.later();
      shown = yield* ask(...args);
    }
    assert(shown._tag === "ask", "its old mail was never all read");
    return shown;
  });
  const tap = (
    who: Person,
    { sealed, version }: Extract<PlanProposal, { _tag: "ask" }>,
    off: ReadonlyArray<string> = [],
  ) =>
    rig.feeds.takePlan([who], {
      orgId,
      space: "spending",
      version,
      sealed,
      off,
      requestId: `tap-${sealed.own}-${off.join()}`,
    });
  const spent = Effect.map(rig.expenses, (all) =>
    all.map((one) => `${one.bought} ${one.currency} ${one.amount} ${one.subscription ?? "-"}`),
  );
  return { ...rig, receipt, ask, plan, tap, spent };
});
const said = <A>(effect: Effect.Effect<A, AvalonChatError>) =>
  Effect.map(Effect.flip(effect), ({ message }) => message);

describe("all of a person's subscriptions on one card", () => {
  it.effect(
    "reads first and adds nothing, says what is missing, then does what was left ticked",
    () =>
      Effect.gen(function* () {
        const { receipt, ask, plan, tap, spent, later, feeds, item } = yield* setUpMail;
        // September was put in by hand long ago, and October has no receipt at all.
        yield* writeAs(orgId, rhea.personId, [
          {
            do: "add",
            kind: "expenses",
            with: {
              currency: "USD",
              what: "Figma",
              vendor: "Figma",
              amount: { minor: 1500, currency: "USD" },
              bought: "2026-09-05",
              funded_by: rhea.personId,
              payback: "owed",
            },
          },
        ]);
        for (const day of ["2026-08-05", "2026-09-05", "2026-11-05", "2026-12-05"] as const)
          receipt(rhea, day, "$15.00");
        receipt(rhea, "2026-11-05", "$45.00");
        const other = receipt(rhea, "2026-12-05", "$7.00");
        assert.strictEqual((yield* ask(rhea, { lines: [PRO, ORG] }))._tag, "reading");
        const shown = yield* plan(rhea, { lines: [PRO, ORG] });
        assert.deepStrictEqual(yield* spent, ["2026-09-05 USD 1500 -"]);
        const [pro, org] = shown.picks.rows;
        assert.include(pro!.lines.join("\n"), "3 old payments");
        assert.include(pro!.lines.join("\n"), "No receipt was found in your mail for Oct 2026.");
        assert.include(pro!.lines.join("\n"), "1 payment already there goes under it");
        assert.include(pro!.lines.join("\n"), RECEIPTS);
        assert.include(shown.picks.after, "1 other payment in this mail is left out.");
        for (const line of [...pro!.lines, ...org!.lines]) assert.include(shown.detail, line);

        const taken = yield* tap(rhea, shown, [org!.id]);
        assert.include(taken, { subscriptions: 1, payments: 3, linked: 1 });
        const [sub, ...more] = yield* everyRow(orgId, systemWho(), { kind: "subscriptions" });
        assert.lengthOf(more, 0);
        assert.include(sub!.cells, { what: "Figma Professional", renews: "2027-01-05" });
        assert.sameMembers(
          [...(yield* spent)],
          ["08", "09", "11", "12"].map((month) => `2026-${month}-05 USD 1500 ${sub!.id}`),
        );
        const [feed] = (yield* feeds.list([rhea], { orgId, space: "spending", own: true })).feeds;
        assert.include(feed, { state: "on" });
        assert.include(yield* item(rhea, feed!.feedId, other), { state: "skipped" });

        // From now on its receipts need no word, and anything else from that shop asks once.
        receipt(rhea, "2026-10-05", "$15.00");
        yield* feeds.turn([rhea], {
          orgId,
          feedId: feed!.feedId,
          to: "on",
          mark: feed!.mark,
          from: "2026-08-01",
        });
        yield* later();
        assert.lengthOf(yield* spent, 5);
        const extra = receipt(rhea, "2026-10-05", "$6.00");
        yield* feeds.turn([rhea], {
          orgId,
          feedId: feed!.feedId,
          to: "on",
          mark: feed!.mark,
          from: "2026-08-01",
        });
        yield* later();
        assert.include(yield* item(rhea, feed!.feedId, extra), { state: "held" });
        assert.lengthOf(yield* spent, 5);

        // The yes can be seen, and taken back: the next receipt asks again.
        const mine = feeds.list([rhea], { orgId, space: "spending", own: true });
        assert.deepStrictEqual((yield* mine).follows, [{ shop: "figma", name: "Figma" }]);
        yield* feeds.ownFollowStop([zoya], { orgId, shop: "figma" });
        assert.lengthOf((yield* mine).follows!, 1);
        yield* feeds.ownFollowStop([rhea], { orgId, shop: "figma" });
        assert.deepStrictEqual((yield* mine).follows, []);
        const next = receipt(rhea, "2027-01-05", "$15.00");
        yield* later(31);
        assert.include(yield* item(rhea, feed!.feedId, next), { state: "held" });
        assert.lengthOf(yield* spent, 5);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("pays back what the card was charged, and counts a receipt and its alert once", () =>
    Effect.gen(function* () {
      const { sql, receipt, mail, plan, tap, expenses } = yield* setUpMail;
      for (const [currency, per] of [
        ["USD", "1.10"],
        ["INR", "99.00"],
      ])
        for (const day of ["2026-11-05", "2026-12-04"])
          yield* sql`INSERT INTO avalon_reference_rates (source, day, currency, per_eur, fetched_at)
            VALUES ('ECB', ${day}, ${currency}, ${per}, 0)`;
      for (const [day, amount] of [
        ["2026-11-05", "INR 1,370.00"],
        ["2026-12-05", "INR 1,385.50"],
      ] as const) {
        receipt(rhea, day, "$15.00");
        mail(
          "box-rhea",
          CARD,
          `Alert ${day}`,
          `${amount} spent at FIGMA`,
          {
            vendor: "FIGMA",
            amount,
            WAY: paid("spent"),
          },
          day,
        );
      }
      const shown = yield* plan(rhea, { lines: [{ ...PRO, from: [RECEIPTS, CARD] }] });
      assert.include(shown.detail, "₹2,755.50 owed to you");
      yield* tap(rhea, shown);
      assert.deepStrictEqual(
        (yield* expenses).map(({ currency, amount }) => `${currency} ${String(amount)}`),
        ["INR 137000", "INR 138550"],
      );
      const [first] = yield* expenses;
      const rows = yield* everyRow(orgId, systemWho(), { kind: "expenses" });
      assert.include(rows.find(({ id }) => id === first!.id)!.cells, { notes: "Receipt: $15.00." });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("is one person's, all or nothing, and stale once a payment of it changed", () =>
    Effect.gen(function* () {
      const { receipt, plan, tap, spent, feeds, choose, later } = yield* setUpMail;
      receipt(rhea, "2026-11-05", "$15.00");
      const last = receipt(rhea, "2026-12-05", "$15.00");
      receipt(zoya, "2026-12-05", "$15.00");
      const shown = yield* plan(rhea, { lines: [PRO] });
      assert.include(yield* said(tap(zoya, shown)), "Only the person");
      assert.notInclude(
        JSON.stringify(yield* feeds.list([zoya], { orgId, space: "spending", own: true })),
        RECEIPTS,
      );
      assert.include(yield* said(tap(rhea, shown, ["1"])), "Keep at least one");
      assert.include(yield* said(tap(rhea, shown, ["9"])), "changed after this card");
      // A part that is refused takes the whole of it back.
      const broken = {
        ...shown,
        sealed: {
          ...shown.sealed,
          lines: shown.sealed.lines.map((line) => ({
            ...line,
            links: [{ id: "expenses:999", rev: 1 }],
          })),
        },
      };
      assert.include(yield* said(tap(rhea, broken)), "Nothing was added.");
      assert.deepStrictEqual(yield* spent, []);
      const [feed] = (yield* feeds.list([rhea], { orgId, space: "spending", own: true })).feeds;
      assert.strictEqual(feed!.state, "proposed");

      // One of them was dealt with elsewhere while the card stood there.
      yield* feeds.turn([rhea], { orgId, feedId: feed!.feedId, to: "on", mark: feed!.mark });
      yield* later();
      yield* choose(rhea, feed!.feedId, last, "always");
      const before = yield* spent;
      assert.lengthOf(before, 1);
      assert.include(yield* said(tap(rhea, shown)), "changed after this card");
      assert.deepStrictEqual(yield* spent, before);
      // A teammate's own plan is theirs, and asking again counts what is there already.
      const again = yield* plan(rhea, { lines: [PRO] });
      yield* tap(rhea, again);
      const hers = yield* plan(zoya, { lines: [PRO] });
      yield* tap(zoya, hers);
      yield* later();
      assert.lengthOf(yield* spent, 3);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("asks for the company's first day, and for which one when one like it is there", () =>
    Effect.gen(function* () {
      const { ask, plan, tap, receipt } = yield* setUpMail;
      assert.include(
        yield* said(ask(rhea, { lines: [PRO], since: undefined })),
        "Nobody has said which day the company began",
      );
      receipt(rhea, "2026-12-05", "$15.00");
      yield* tap(rhea, yield* plan(rhea, { lines: [PRO] }));
      const why = yield* said(ask(rhea, { lines: [PRO] }));
      assert.include(why, "may be there already");
      const id = /subscriptions:\d+/u.exec(why)![0];
      const changed = yield* plan(rhea, { lines: [{ ...PRO, id }] });
      assert.include(changed.detail, "Changes the one already there.");
      assert.lengthOf(changed.sealed.lines[0]!.payments, 0);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("says what it couldn't place or read, never that nothing came, and only to them", () =>
    Effect.gen(function* () {
      const { receipt, mail, plan, tap, spent } = yield* setUpMail;
      const byHand = {
        do: "add",
        kind: "expenses",
        with: {
          currency: "USD",
          what: "Figma",
          vendor: "Figma",
          amount: { minor: 1500, currency: "USD" },
          bought: "2026-11-05",
          funded_by: zoya.personId,
          payback: "owed",
        },
      } as const;
      yield* writeAs(orgId, zoya.personId, [
        { ...byHand, as: "a" },
        { ...byHand, notSameAs: ["$a"] },
        { ...byHand, with: { ...byHand.with, bought: "2026-10-05" } },
      ]);
      for (const day of ["2026-10-05", "2026-11-05", "2026-12-05"] as const)
        receipt(zoya, day, "$15.00");
      mail("box-zoya", RECEIPTS, "Hello", "Amount $15.00", { vendor: "Figma" }, "2026-12-05");
      const shown = yield* plan(zoya, { lines: [PRO] });
      assert.include(shown.detail, "1 old payment,");
      // Their role adds payments and changes none.
      assert.include(shown.detail, "1 payment already there stays as it is and isn't added again");
      assert.include(shown.detail, "1 payment may be there already");
      assert.include(shown.detail, "1 mail from these senders couldn't be read");
      assert.notInclude(shown.detail, "No receipt was found");
      const hidden = (who: Person, isOwner: boolean) =>
        cardHiddenFrom({
          orgId,
          personId: who.personId,
          isOwner,
          card: { question: shown.question, detail: shown.detail, options: [], answer: null },
          ask: undefined,
          plans: [
            {
              kind: "space_manage",
              space: "spending",
              version: shown.version,
              change: { do: "take_subscriptions", plan: shown.sealed },
            },
          ],
        });
      assert.isUndefined(yield* hidden(zoya, false));
      assert.isDefined(yield* hidden(rhea, true));
      yield* tap(zoya, shown);
      assert.lengthOf(yield* spent, 4);
    }).pipe(Effect.provide(layer)),
  );
});
