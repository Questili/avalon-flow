// Loaded first: the chat and trigger modules import each other.
import "../../chat/AvalonChatService.ts";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- invented statement files.
import * as NodeFS from "node:fs";
import { assert, describe, it } from "@effect/vitest";
import type {
  AvalonEngineOwnLine,
  AvalonEngineOwnLines,
} from "@t3tools/contracts/avalonEngineFeeds";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Redacted from "effect/Redacted";
import * as References from "effect/References";
import * as Tracer from "effect/Tracer";

import * as Asks from "../../questions/AvalonAsks.testkit.ts";
import { OlderRates } from "../../work/referenceRates.ts";
import { systemWho } from "../service/chatRefs.ts";
import { writeAs } from "../tasks.testkit.ts";
import {
  CARD,
  layer,
  lines,
  paid,
  type Person,
  RECEIPTS,
  seen,
  setUp,
} from "./ownCharges.testkit.ts";
import { callsFor, linesRequest } from "./readLines.ts";
import { bankCsv, readStatementTable } from "./statementTable.ts";

const { orgId, rhea, meera, zoya } = Asks;
const place = { orgId, space: "spending" };

/** A card statement: what it began with, its lines, and what it ends with unless said otherwise. */
const card = (
  rows: ReadonlyArray<readonly [day: string, text: string, amount: number]>,
  end?: number,
) =>
  Buffer.from(
    [
      "Credit Card Statement",
      "Currency: INR",
      "Card No: XXXX XXXX XXXX 1188",
      "Previous Balance: 100.00",
      `Total Amount Due: ${(end ?? rows.reduce((sum, [, , amount]) => sum + amount, 100)).toFixed(2)}`,
      "Date,Description,Amount",
      ...rows.map(([day, text, amount]) => `${day},${text},${amount.toFixed(2)}`),
    ].join("\n"),
  ).toString("base64");
const fixture = (name: string) =>
  NodeFS.readFileSync(new URL(`../../work/statements/fixtures/${name}`, import.meta.url)).toString(
    "base64",
  );
/** The name in capitals before anything else, as a careful reader would copy it. */
const named = (text: string): readonly [string, true?] =>
  /PAYMENT|SALARY|ATM/.test(text) ? [text, true] : [/^[A-Z&]+( [A-Z&]+)*/.exec(text)?.[0] ?? text];
const linesIn = (read: AvalonEngineOwnLines) => {
  if (read._tag !== "lines") return assert.fail(JSON.stringify(read));
  return read;
};
const sentOf = ({ day, shop, minor, also }: AvalonEngineOwnLine) => ({
  day,
  shop,
  minor,
  ...(also === undefined ? {} : { also }),
});
/** What the app sends of these lines and the rest of their statement. */
const picked = (
  some: ReadonlyArray<AvalonEngineOwnLine>,
  all: ReadonlyArray<AvalonEngineOwnLine> = some,
) => ({
  lines: some.map((line) => ({
    ...sentOf(line),
    ...((line.counted ?? line.maybe) ? { again: true as const } : {}),
  })),
  rest: all.filter((line) => !some.includes(line)).map(sentOf),
});

describe("a person's own statement", () => {
  it.effect("adds the lines they pick as theirs, once, and takes one out again", () =>
    Effect.gen(function* () {
      const { feeds, expenses, store, sql, itemsOf } = yield* setUp;
      lines.says = named;
      const data = card([
        ["2026-12-02", "FIGMA* 88213 SAN FRANCISCO", 1268.5],
        ["2026-12-04", "PETAL & STEM", 900],
        ["2026-12-05", "PAYMENT RECEIVED THANK YOU", -5000],
        ["2026-12-09", "CLOUDLOFT REFUND", -250],
      ]);
      // The payment takes this card from debt to a credit balance.
      assert.deepStrictEqual(yield* feeds.ownLines([zoya], { ...place, data }), {
        _tag: "way",
        text: "FIGMA* 88213 SAN FRANCISCO, 1268.50",
      });
      const read = linesIn(yield* feeds.ownLines([zoya], { ...place, data, way: "paid" }));
      // Paying off the card is no payment to anyone, which is said of it, and no model is asked.
      assert.deepStrictEqual(
        read.lines.map(({ shop, minor, own }) => [shop, minor, own]),
        [
          ["Figma", 126_850, undefined],
          ["Petal & Stem", 90_000, undefined],
          ["Payment Received Thank You", -500_000, true],
          ["Cloudloft Refund", -25_000, undefined],
        ],
      );
      assert.isFalse(seen.prompts.some((one) => /PAYMENT RECEIVED|88213|1268|5000/.test(one)));
      const { currency } = read;
      const [figma, , , refund] = read.lines;
      const add = {
        ...place,
        requestId: "tap-1",
        currency,
        ...picked([figma!, refund!], read.lines),
        known: [],
      };
      const added = { _tag: "added", count: 2 } as const;
      assert.deepStrictEqual(yield* feeds.ownLinesAdd([zoya], add), added);
      // The answer was lost and the app asks again.
      assert.deepStrictEqual(yield* feeds.ownLinesAdd([zoya], add), added);
      const made = yield* expenses;
      assert.deepStrictEqual(
        made.map(({ amount, bought, funded_by, status }) => [amount, bought, funded_by, status]),
        [
          [126_850, "2026-12-02", "zoya", "owed back"],
          [-25_000, "2026-12-09", "zoya", "owed back"],
        ],
      );
      const history = yield* store.history(orgId, systemWho(), made[0]!.id);
      assert.strictEqual(history?.[0]?.by, "zoya");

      // What they picked is theirs to see and take out. What they didn't pick is nowhere.
      const own = { ...place, own: true as const };
      const { feeds: senders, statement } = yield* feeds.list([zoya], own);
      assert.deepStrictEqual(senders, []);
      assert.strictEqual(statement?.made, 2);
      const items = yield* itemsOf(zoya, statement!.feedId);
      const theirs = items.find((one) => one.paid?.shop === "Figma")!;
      assert.deepStrictEqual(theirs.can, ["undo", "never"]);
      yield* feeds.item([zoya], {
        orgId,
        feedId: statement!.feedId,
        itemId: theirs.itemId,
        do: "undo",
      });
      assert.lengthOf(yield* expenses, 1);
      const left = { _tag: "added", count: 1 } as const;
      assert.deepStrictEqual(yield* feeds.ownLinesAdd([zoya], add), left);
      for (const other of [rhea, meera]) {
        assert.isNull((yield* feeds.list([other], own)).statement);
        const looked = yield* Effect.flip(
          feeds.items([other], { orgId, feedId: statement!.feedId }),
        );
        assert.strictEqual(looked.reason, "not_found");
      }
      for (const { name } of yield* sql<{ name: string }>`SELECT name FROM sqlite_master
        WHERE type = 'table' AND name LIKE 'avalon%'`) {
        const rows = JSON.stringify(yield* sql`SELECT * FROM ${sql(name)}`);
        assert.isFalse(
          /PETAL|Petal & Stem|PAYMENT RECEIVED|Payment Received|SAN FRANCISCO|1188/.test(rows),
          name,
        );
      }
      // The list can be let go. What was added stays.
      yield* feeds.turn([zoya], {
        orgId,
        feedId: statement!.feedId,
        to: "removed",
        mark: statement!.mark,
      });
      assert.isNull((yield* feeds.list([zoya], own)).statement);
      // Asked once more after that, what is still there is said to be, and the list stays gone.
      assert.include(yield* feeds.ownLinesAdd([zoya], add), { _tag: "counted" });
      assert.isNull((yield* feeds.list([zoya], own)).statement);
      assert.lengthOf(yield* expenses, 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("does not duplicate an owner's payable or show its private details to a claimant", () =>
    Effect.gen(function* () {
      const { feeds, expenses } = yield* setUp;
      lines.says = named;
      yield* writeAs(orgId, rhea.personId, [
        {
          do: "add",
          kind: "expenses",
          with: {
            what: "Private destination",
            vendor: "Orbit Cabs",
            bought: "2026-12-14",
            amount: { minor: 25000, currency: "INR" },
            private: "yes",
          },
        },
      ]);
      const data = card([
        ["2026-12-14", "PARKING", 50],
        ["2026-12-15", "ORBIT CABS", 250],
      ]);
      const shown = linesIn(yield* feeds.ownLines([zoya], { ...place, data }));
      assert.isUndefined(shown.lines[1]?.like);
      assert.isUndefined(shown.lines[1]?.near);
      assert.notInclude(JSON.stringify(shown), "Private destination");
      const saved = yield* feeds.ownLinesAdd([zoya], {
        ...place,
        requestId: "duplicate",
        currency: "INR",
        ...picked(shown.lines),
        known: shown.seen,
      });
      if (saved._tag !== "counted") return assert.fail(JSON.stringify(saved));
      assert.deepStrictEqual(saved.lines, [1]);
      assert.notInclude(JSON.stringify(saved), "expenses:");
      assert.notInclude(JSON.stringify(saved), "Private destination");
      assert.lengthOf(yield* expenses, 1);
      const confirmed = yield* feeds.ownLinesAdd([zoya], {
        ...place,
        requestId: "confirmed",
        currency: "INR",
        ...picked(shown.lines),
        known: saved.seen,
      });
      assert.deepStrictEqual(confirmed, { _tag: "added", count: 2 });
      assert.lengthOf(yield* expenses, 3);
    }).pipe(Effect.provide(layer)),
  );

  const olderDays: Array<string> = [];
  it.effect("marks what mails and people already counted, one line for one record", () =>
    Effect.gen(function* () {
      const { feeds, on, mail, later, choose, item, expenses, sql } = yield* setUp;
      lines.says = named;
      const receipts = (yield* on(rhea, RECEIPTS, "USD")).feedId;
      mail("box-rhea", RECEIPTS, "Receipt", "Figma. Amount paid $15.00", {
        vendor: "Figma",
        amount: "$15.00",
        WAY: paid("Amount paid"),
      });
      yield* later();
      yield* choose(rhea, receipts, "Receipt", "always");
      yield* writeAs(orgId, rhea.personId, [
        {
          do: "add",
          kind: "expenses",
          with: {
            what: "Ride",
            vendor: "Orbit Cabs",
            amount: { minor: 25_000, currency: "INR" },
            bought: "2026-12-14",
          },
        },
      ]);
      const data = card([
        ["2026-12-14", "ORBIT CABS", 250],
        ["2026-12-14", "ORBIT CABS", 250],
        ["2026-12-15", "FIGMA* MONTHLY", 1268.5],
        ["2026-12-15", "FIGMA* MONTHLY", 420],
        ["2026-12-15", "NOTELY", 99],
      ]);
      const read = linesIn(yield* feeds.ownLines([rhea], { ...place, data }));
      const marked = ({ lines: some }: typeof read) =>
        some.map(({ shop, like, said, counted, maybe }) => [
          shop,
          like,
          said,
          counted ? "counted" : maybe && "maybe",
        ]);
      const [first, second, , , last] = marked(read);
      assert.deepStrictEqual(marked(read), [
        ["Orbit Cabs", "Ride", undefined, "counted"],
        ["Orbit Cabs", undefined, undefined, undefined],
        // Fifteen dollars are one of these two, and only their person can say which.
        ["Figma", "Figma", "yes", "maybe"],
        ["Figma", "Figma", "yes", "maybe"],
        ["Notely", undefined, undefined, undefined],
      ]);
      const rates = Effect.fnUntraced(function* (day: string) {
        for (const [currency, rate] of [
          ["USD", "1.1"],
          ["INR", "95"],
        ])
          yield* sql`INSERT INTO avalon_reference_rates (source, day, currency, per_eur, fetched_at)
            VALUES ('ECB', ${day}, ${currency}, ${rate}, 0)`;
      });
      // A day before those held is asked for, whoever called, and the file is shown without it.
      yield* rates("2026-12-20");
      const unrated = linesIn(yield* feeds.ownLines([rhea], { ...place, data }));
      assert.deepStrictEqual(marked(unrated), marked(read));
      assert.include(olderDays, "2026-12-14");
      // The day's rate can, and the other is still not taken for a payment of its own.
      yield* rates("2026-12-14");
      const rated = linesIn(yield* feeds.ownLines([rhea], { ...place, data }));
      assert.deepStrictEqual(marked(rated), [
        first,
        second,
        ["Figma", "Figma", "yes", "counted"],
        ["Figma", "Figma", "yes", "maybe"],
        last,
      ]);
      const send = (requestId: string, some: ReadonlyArray<AvalonEngineOwnLine>) =>
        feeds.ownLinesAdd([rhea], {
          ...place,
          requestId,
          currency: "INR",
          ...picked(some, read.lines),
          known: read.seen,
        });
      // The second ride is a ride of its own, though the first one's record looks just like it.
      const ride = yield* send("ride", [read.lines[1]!]);
      assert.deepStrictEqual(ride, { _tag: "added", count: 1 });
      // Somebody counted it between the look and the tap, so nothing is added until they look again.
      yield* writeAs(orgId, rhea.personId, [
        {
          do: "add",
          kind: "expenses",
          with: {
            what: "Notely",
            vendor: "Notely",
            amount: { minor: 9_900, currency: "INR" },
            bought: "2026-12-15",
          },
        },
      ]);
      const before = (yield* expenses).length;
      const both = yield* send("late", [read.lines[3]!, read.lines[4]!]);
      assert.deepInclude(both, { _tag: "counted", lines: [1] });
      assert.lengthOf(yield* expenses, before);
      yield* send("late-2", [read.lines[3]!]);
      assert.lengthOf(yield* expenses, before + 1);

      // The card's alert for that line comes after all: it is the same payment.
      const alerts = (yield* on(rhea, CARD)).feedId;
      mail("box-rhea", CARD, "Alert", "INR 420.00 spent at FIGMA* MONTHLY", {
        vendor: "FIGMA* MONTHLY",
        amount: "INR 420.00",
        WAY: paid("spent"),
      });
      yield* later();
      assert.strictEqual((yield* item(rhea, alerts, "Alert")).state, "skipped");
      assert.lengthOf(yield* expenses, before + 1);
    }).pipe(
      Effect.provide(
        layer.pipe(
          Layer.provide(
            Layer.succeed(OlderRates, (day) => {
              olderDays.push(day);
              return undefined;
            }),
          ),
        ),
      ),
    ),
  );

  const rides = (days: ReadonlyArray<number>) =>
    card(days.map((day) => [`2026-12-${day}`, "ORBIT CABS", 250] as const));
  const ride = (day: number, vendor = "Orbit Cabs") => ({
    do: "add" as const,
    kind: "expenses",
    with: {
      what: "Ride",
      vendor,
      amount: { minor: 25_000, currency: "INR" },
      bought: `2026-12-${day}`,
    },
  });

  it.effect("gives as many lines a record as can have one, however late each was posted", () =>
    Effect.gen(function* () {
      const { feeds, expenses } = yield* setUp;
      lines.says = named;
      yield* writeAs(
        orgId,
        rhea.personId,
        [15, 16, 17, 18].map((day) => ride(day)),
      );
      const all = linesIn(
        yield* feeds.ownLines([rhea], { ...place, data: rides([16, 17, 18, 19]) }),
      );
      assert.deepStrictEqual(
        all.lines.map((line) => line.counted),
        [true, true, true, true],
      );
      const later = linesIn(yield* feeds.ownLines([rhea], { ...place, data: rides([22, 23]) }));
      assert.deepStrictEqual(
        later.lines.map((line) => line.counted),
        [true, true],
      );

      // One was added by hand meanwhile: it stands for one of two such lines, and not for both.
      const two = linesIn(yield* feeds.ownLines([rhea], { ...place, data: rides([27, 27]) }));
      yield* writeAs(orgId, rhea.personId, [ride(27)]);
      const add = (requestId: string, count: number, known: ReadonlyArray<string>) =>
        feeds.ownLinesAdd([rhea], {
          ...place,
          requestId,
          currency: "INR",
          ...picked(two.lines.slice(0, count), two.lines),
          known,
        });
      const stopped = yield* add("both", 2, two.seen);
      if (stopped._tag !== "counted") return assert.fail(stopped._tag);
      assert.lengthOf(stopped.lines, 1);
      const before = (yield* expenses).length;
      assert.deepStrictEqual(yield* add("one", 1, [...two.seen, ...stopped.seen]), {
        _tag: "added",
        count: 1,
      });
      assert.lengthOf(yield* expenses, before + 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "says it may be there: a part of it, one posted late, or another name and currency",
    () =>
      Effect.gen(function* () {
        const { feeds, on, mail, later, item, itemsOf, choose, expenses, sql } = yield* setUp;
        lines.says = named;
        const charge = (vendor: string, minor: number, bought: string, currency = "INR") => ({
          do: "add" as const,
          kind: "expenses",
          with: {
            what: vendor,
            vendor,
            currency,
            amount: { minor, currency },
            bought,
            funded_by: rhea.personId,
            payback: "owed",
          },
        });
        for (const [currency, rate] of [
          ["USD", "1.1"],
          ["INR", "95"],
        ])
          yield* sql`INSERT INTO avalon_reference_rates (source, day, currency, per_eur, fetched_at)
          VALUES ('ECB', '2026-12-01', ${currency}, ${rate}, 0)`;
        yield* writeAs(orgId, rhea.personId, [
          charge("Lantern House", 100_000, "2026-12-10"),
          charge("Orbit Cabs", 25_000, "2026-12-01"),
          charge("Skyforge", 2_000, "2026-12-10", "USD"),
          charge("Petal", 32_000, "2026-12-10"),
        ]);
        const read = linesIn(
          yield* feeds.ownLines([rhea], {
            ...place,
            data: card([
              ["2026-12-11", "LANTERN HOUSE", 300],
              ["2026-12-11", "LANTERN HOUSE", 700],
              ["2026-12-08", "ORBIT CABS", 250],
              ["2026-12-10", "NIMBUS AI", 1730],
              ["2026-12-10", "PETAL", 320],
              // Another coffee in the same days: the first one's record is that line's.
              ["2026-12-11", "PETAL", 280],
            ]),
          }),
        );
        assert.deepStrictEqual(
          read.lines.map(({ shop, maybe, near }) => [shop, maybe, near]),
          [
            ["Lantern House", true, { minor: 100_000, currency: "INR", day: "2026-12-10" }],
            ["Lantern House", true, { minor: 100_000, currency: "INR", day: "2026-12-10" }],
            ["Orbit Cabs", true, { minor: 25_000, currency: "INR", day: "2026-12-01" }],
            ["Nimbus AI", true, { minor: 2_000, currency: "USD", day: "2026-12-10" }],
            ["Petal", undefined, undefined],
            ["Petal", undefined, undefined],
          ],
        );

        // The same of mails: a receipt, then the two cards it was split over.
        const receipts = (yield* on(rhea, RECEIPTS)).feedId;
        const alerts = (yield* on(rhea, CARD)).feedId;
        const tell = (from: string, subject: string, amount: string) =>
          mail("box-rhea", from, subject, `Quarry Print. You paid INR ${amount}`, {
            vendor: "Quarry Print",
            amount: `INR ${amount}`,
            WAY: paid("You paid"),
          });
        tell(RECEIPTS, "Whole", "1,000.00");
        yield* later();
        yield* choose(rhea, receipts, "Whole", "always");
        const before = (yield* expenses).length;
        tell(CARD, "Six", "600.00");
        tell(CARD, "Four", "400.00");
        yield* later();
        for (const subject of ["Six", "Four"])
          assert.include(yield* item(rhea, alerts, subject), { state: "held" });
        const [six] = yield* itemsOf(rhea, alerts);
        yield* feeds.item([rhea], { orgId, feedId: alerts, itemId: six!.itemId, do: "skip" });
        yield* later();
        assert.lengthOf(yield* expenses, before);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("matches a thousand lines alike with five hundred records at once", () =>
    Effect.gen(function* () {
      const { feeds } = yield* setUp;
      lines.says = named;
      for (let at = 0; at < 500; at += 50)
        yield* writeAs(
          orgId,
          rhea.personId,
          Array.from({ length: 50 }, () => ride(15)),
        );
      const data = card(
        Array.from({ length: 1000 }, () => ["2026-12-15", "ORBIT CABS", 250] as const),
      );
      const read = linesIn(yield* feeds.ownLines([rhea], { ...place, data }));
      assert.lengthOf(
        read.lines.filter((line) => line.counted),
        500,
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("adds a line once when two devices add it at the same moment", () =>
    Effect.gen(function* () {
      const { feeds, expenses, itemsOf, on, mail, later, item } = yield* setUp;
      lines.says = named;
      const receipts = (yield* on(rhea, RECEIPTS)).feedId;
      const look = Effect.map(feeds.ownLines([rhea], { ...place, data: rides([12]) }), (answer) =>
        linesIn(answer),
      );
      const read = yield* look;
      const add = (requestId: string) =>
        feeds.ownLinesAdd([rhea], {
          ...place,
          requestId,
          currency: "INR",
          ...picked(read.lines),
          known: read.seen,
        });
      const both = yield* Effect.all([add("phone"), add("laptop")], { concurrency: 2 }).pipe(
        Effect.provideService(References.MaxOpsBeforeYield, 1),
      );
      assert.deepStrictEqual(both.map((one) => one._tag).toSorted(), ["added", "counted"]);
      assert.lengthOf(yield* expenses, 1);

      // Taken out, it is no longer said to be added, and neither its line nor its mail brings it back.
      const { statement } = yield* feeds.list([rhea], { ...place, own: true });
      const [{ itemId } = assert.fail("nothing was added")] = yield* itemsOf(
        rhea,
        statement!.feedId,
      );
      yield* feeds.item([rhea], { orgId, feedId: statement!.feedId, itemId, do: "never" });
      yield* feeds.item([rhea], { orgId, feedId: statement!.feedId, itemId, do: "always" });
      const again = yield* add(both[0]._tag === "added" ? "phone" : "laptop");
      assert.strictEqual(again._tag, "problem");
      assert.include((yield* look).lines[0], { out: true, said: "yes" });
      // With no model to ask, a line of nothing but its name is still that shop's.
      lines.says = null;
      const rough = yield* Effect.map(
        feeds.ownLines([rhea], {
          ...place,
          data: card([
            ["2026-12-20", "POS 4411 ORBIT CABS", 90],
            ["2026-12-20", "ORBIT CABS WATERLOO", 90],
          ]),
        }),
        linesIn,
      );
      assert.isTrue(rough.rough);
      assert.deepStrictEqual(
        rough.lines.map((line) => [line.shop, line.said]),
        [
          ["POS Orbit Cabs", "yes"],
          ["Orbit Cabs Waterloo", undefined],
        ],
      );
      lines.says = named;
      mail("box-rhea", RECEIPTS, "Its receipt", "Orbit Cabs. You paid INR 250.00 on 2026-12-11", {
        vendor: "Orbit Cabs",
        amount: "INR 250.00",
        bought: ["2026-12-11", "2026-12-11"],
        WAY: paid("You paid"),
      });
      yield* later();
      const receipt = yield* item(rhea, receipts, "Its receipt");
      assert.include(receipt, { state: "held" }, receipt.why ?? "");
      assert.include(receipt.why ?? "", "you took out");
      assert.lengthOf(yield* expenses, 0);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("asks about a mail of a later day than the record a statement made", () =>
    Effect.gen(function* () {
      const { feeds, on, mail, later, item, expenses } = yield* setUp;
      lines.says = named;
      const receipts = (yield* on(rhea, RECEIPTS)).feedId;
      const read = linesIn(yield* feeds.ownLines([rhea], { ...place, data: rides([13]) }));
      yield* feeds.ownLinesAdd([rhea], {
        ...place,
        requestId: "ride",
        currency: "INR",
        ...picked(read.lines),
        known: [],
      });
      for (const [subject, day] of [
        ["Made after it was posted", "2026-12-15"],
        ["Posted four days on", "2026-12-09"],
      ] as const)
        mail("box-rhea", RECEIPTS, subject, `Orbit Cabs. You paid INR 250.00 on ${day}`, {
          vendor: "Orbit Cabs",
          amount: "INR 250.00",
          bought: [day, day],
          WAY: paid("You paid"),
        });
      yield* later();
      const held = yield* item(rhea, receipts, "Made after it was posted");
      assert.include(held, { state: "held" }, held.why ?? "");
      assert.lengthOf(held.same, 1);
      const same = yield* item(rhea, receipts, "Posted four days on");
      assert.include(same, { state: "skipped" }, same.why ?? "");
      assert.lengthOf(yield* expenses, 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("asks how the days are written when nothing in the file says it", () =>
    Effect.gen(function* () {
      const { feeds } = yield* setUp;
      lines.says = named;
      const read = (head: string, dates?: "dmy" | "mdy") =>
        feeds.ownLines([rhea], {
          ...place,
          data: Buffer.from(
            `Credit Card Statement\nCurrency: USD\n${head}\nDate,Description,Debit,Credit\n12/01/2026,NOTELY,20.00,\n12/03/2026,TRANSFER TO CHASE,9.00,\n12/09/2026,NOTELY REFUND,,5.00`,
          ).toString("base64"),
          ...(dates === undefined ? {} : { dates }),
        });
      assert.deepStrictEqual(yield* read(""), {
        _tag: "dates",
        text: "12/01/2026",
        days: [
          { order: "dmy", day: "2026-01-12" },
          { order: "mdy", day: "2026-12-01" },
        ],
      });
      assert.lengthOf(seen.prompts, 0);
      const days = (answer: AvalonEngineOwnLines) => linesIn(answer).lines.map((line) => line.day);
      const december = ["2026-12-01", "2026-12-03", "2026-12-09"];
      assert.deepStrictEqual(days(yield* read("", "mdy")), december);
      assert.deepStrictEqual(days(yield* read("", "dmy")), [
        "2026-01-12",
        "2026-03-12",
        "2026-09-12",
      ]);
      // What it prints of itself settles it.
      for (const head of [
        "Statement period: 11/15/2026 to 12/14/2026",
        "Statement date: 12/10/2026",
        "Closing date 10 December 2026",
      ])
        assert.deepStrictEqual(days(yield* read(head)), december, head);

      // So are its currency, the company's own first, and what an amount without a sign is.
      const bare = {
        ...place,
        data: Buffer.from(
          "Date;Description;Amount\n2026-12-01;NOTELY;1500\n2026-12-09;NOTELY REFUND;-500",
        ).toString("base64"),
      };
      assert.deepStrictEqual(yield* feeds.ownLines([rhea], bare), {
        _tag: "currency",
        first: ["INR", "USD", "EUR", "GBP"],
      });
      const yen = { ...bare, currency: "JPY" };
      assert.deepStrictEqual(yield* feeds.ownLines([rhea], yen), {
        _tag: "way",
        text: "NOTELY, 1500",
      });
      const minors = (answer: AvalonEngineOwnLines) =>
        linesIn(answer).lines.map((one) => one.minor);
      assert.deepStrictEqual(
        minors(yield* feeds.ownLines([rhea], { ...yen, way: "paid" })),
        [1_500, -500],
      );
      assert.deepStrictEqual(
        minors(yield* feeds.ownLines([rhea], { ...yen, way: "back" })),
        [-1_500, 500],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("says that a file's balances don't agree, under What I paid and in an import", () =>
    Effect.gen(function* () {
      const { feeds } = yield* setUp;
      lines.says = named;
      const bytes = Buffer.from(
        "Currency: INR\nOpening Balance: 100.00\nDate,Description,Debit,Credit,Balance\n2026-12-01,Opening Balance,,950.00,950.00\n2026-12-02,NOTELY,50.00,,900.00",
      );
      const read = linesIn(
        yield* feeds.ownLines([rhea], { ...place, data: bytes.toString("base64") }),
      );
      assert.isTrue(read.balancesDiffer);
      assert.deepStrictEqual(
        read.lines.map((line) => line.minor),
        [5_000],
      );
      const table = yield* readStatementTable(
        bytes,
        "INR",
        undefined,
        undefined,
        () => Effect.undefined,
      );
      for (const one of [table, yield* bankCsv(bytes, "INR")]) {
        if (one === undefined || !("said" in one)) return assert.fail(JSON.stringify(one));
        assert.include(one.said, "balances in this statement don't agree");
        // The opening balance is no payment.
        assert.notInclude(one.csv, "Opening Balance");
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect("sends the AI names and no amounts, days, addresses or long numbers", () =>
    Effect.gen(function* () {
      const texts = [
        "NUAGE INR 450",
        "Rs.450.00 NUAGE",
        "NUAGE 45,300円 12月8日",
        "NUAGE EUR 49,90 08.12.2026",
        "45,- EUR NUAGE",
        "NUAGE 1 234,56 €",
        "NUAGE 45 руб",
        "NUAGE US$50",
        "NUAGE CA$ 15",
        "NUAGE Fr.45",
        "45zl NUAGE",
        "NUAGE 500원 12월 5일",
        "₹१२.५० NUAGE",
        "NUAGE BAL 950",
        "NUAGE DEC 12, 2026 14:32",
        "NUAGE 8 décembre",
        "NUAGE 5 gru 26",
        "5 декабря NUAGE",
        "NUAGE 06 12 34 56 78",
        "415-555- NUAGE",
        "+91 98765 43210 NUAGE",
        "123-456-789 NUAGE",
        "NUAGE DE89 3704 0044 0532 0130 00",
        "NEFT-INVB0001234-NUAGE billing@nuage.example 4029357733",
        "WIRE NUAGE billing@north-star.example",
        "NUAGE 7-eleven@north-star.भारत",
        "UPI-RAJ-raj@okbank-OKBK0001234-4029357733-NUAGE.COM",
      ];
      const sent = yield* linesRequest(texts.map((text) => ({ text, way: "out" as const }))).data;
      assert.isFalse(
        /\p{Nd}|@|\p{Sc}|EUR|INR|руб|DEC|déc|gru|дек|star|भारत/iu.test(
          sent.replace(/"n":\d+/g, ""),
        ),
        sent,
      );
      assert.lengthOf(sent.match(/NUAGE/g) ?? [], texts.length);
      // A shop's own number stays, and a purchase worded as a card payment is no card paid off.
      const kept = [
        { text: "CARD PAYMENT TO 7-ELEVEN 4411", way: "out" as const },
        { text: "SPOTIFY AUTOPAY", way: "out" as const, card: true },
      ];
      assert.include(yield* linesRequest(kept).data, "7-ELEVEN");
      assert.strictEqual(callsFor(kept), 1);
    }),
  );

  it.effect("opens with a password, reads another currency, and shows no line it can't trust", () =>
    Effect.gen(function* () {
      const { feeds, role } = yield* setUp;
      lines.says = named;
      const read = (data: string, password?: string, who: Person = rhea) =>
        feeds.ownLines([who], {
          ...place,
          data,
          // Used where the file only names a bank of that country.
          currency: "INR",
          ...(password === undefined ? {} : { password: Redacted.make(password) }),
        });
      const locked = fixture("statement-layout-a-locked.pdf");
      assert.deepStrictEqual(yield* read(locked), { _tag: "password", wrong: false });
      assert.deepStrictEqual(yield* read(locked, "lake0000"), { _tag: "password", wrong: true });
      const opened = linesIn(yield* read(locked, "lake4821"));
      assert.strictEqual(opened.lines.length, 20);
      assert.strictEqual(opened.currency, "INR");

      // Both amounts of a foreign purchase, so a receipt in dollars is found by its own.
      const abroad = linesIn(yield* read(fixture("statement-layout-b.pdf")));
      assert.deepStrictEqual(
        abroad.lines.find((line) => line.text.startsWith("PIXELQUILL"))?.also,
        { minor: 1_500, currency: "USD" },
      );
      const dollars = Buffer.from(
        "Credit Card Statement\nCurrency: USD\nCard No: XXXX XXXX XXXX 7777\nDate,Description,Debit,Credit\n2026-12-01,NOTELY,20.00,\n2026-12-03,NOTELY REFUND,,5.00\n2026-12-04,,7.00,",
      ).toString("base64");
      const usd = linesIn(yield* read(dollars));
      assert.strictEqual(usd.currency, "USD");
      assert.deepStrictEqual(
        usd.lines.map((line) => [line.shop, line.minor]),
        [
          ["Notely", 2_000],
          ["Notely Refund", -500],
          ["Unnamed payment", 700],
        ],
      );

      const says = Effect.fnUntraced(function* (data: string, who?: Person) {
        const answer = yield* read(data, undefined, who);
        return answer._tag === "problem" ? answer.say : assert.fail(JSON.stringify(answer));
      });
      const off = yield* says(
        card(
          [
            ["2026-12-02", "NOTELY", 20],
            ["2026-12-03", "ORBIT CABS", 250],
            ["2026-12-05", "PAYMENT RECEIVED", -50],
          ],
          999,
        ),
      );
      assert.include(off, "It doesn't add up");
      assert.include(off, "none are shown");
      assert.include(yield* says(fixture("scanned.pdf")), "is a scan");
      const list = Buffer.from("Name,Email\nZoya,zoya@invented.example").toString("base64");
      yield* says(list);
      yield* role([]);
      assert.include(yield* says(dollars, zoya), "An owner has to let you add");
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "reads three hundred lines in a few questions, and in the bank's words past the day's limit",
    () =>
      Effect.gen(function* () {
        const { feeds, sql } = yield* setUp;
        lines.says = named;
        const shops = Array.from(
          { length: 90 },
          (_, n) =>
            `SHOP ${String.fromCharCode(65 + (n % 26))}${String.fromCharCode(65 + Math.floor(n / 26))}`,
        );
        const data = card(
          Array.from({ length: 300 }, (_, n) => [
            `2026-12-${String((n % 28) + 1).padStart(2, "0")}`,
            `${shops[n % 90]!} ${1000 + n}`,
            10 + n,
          ]),
        );
        const read = linesIn(yield* feeds.ownLines([rhea], { ...place, data }));
        assert.lengthOf(read.lines, 300);
        assert.strictEqual(read.lines[299]!.shop.toUpperCase(), shops[299 % 90]);
        // One shop's lines differ in their numbers alone, and are asked about once.
        assert.lengthOf(seen.prompts, 3);
        const all = yield* feeds.ownLinesAdd([rhea], {
          ...place,
          requestId: "all",
          currency: "INR",
          ...picked(read.lines),
          known: [],
        });
        assert.deepStrictEqual(all, { _tag: "added", count: 300 });

        yield* sql`UPDATE avalon_engine_feed_reads SET n = 198`;
        const full = linesIn(yield* feeds.ownLines([rhea], { ...place, data }));
        assert.isTrue(full.rough);
        assert.lengthOf(full.lines, 300);
        assert.lengthOf(seen.prompts, 3);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("writes nothing of it down where others read: no log, no trace, no error", () =>
    Effect.gen(function* () {
      const heard: Array<string> = [];
      const spans: Array<Tracer.NativeSpan> = [];
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options);
          spans.push(span);
          return span;
        },
      });
      const logger = Logger.layer([
        Logger.make(
          (entry) => void heard.push(JSON.stringify([entry.message, String(entry.cause)])),
        ),
      ]);
      const { feeds, sql } = yield* setUp;
      const row = ["2026-12-02", "VELVETROPE CLINIC 7731", 4321.09] as const;
      const each = Effect.gen(function* () {
        const read = (data: string) =>
          feeds.ownLines([rhea], { ...place, data, password: Redacted.make("lakeSECRET") });
        lines.says = named;
        const { lines: some } = linesIn(yield* read(card([row])));
        const send = (requestId: string, day: string) =>
          feeds.ownLinesAdd([rhea], {
            ...place,
            requestId,
            currency: "INR",
            ...picked(some.map((line) => ({ ...line, day }))),
            known: [],
          });
        // Refused by the Space, and then by a store that breaks half way.
        const refused = yield* send("bad-day", "2026-02-31").pipe(Effect.exit);
        yield* sql`ALTER TABLE avalon_engine_feed_items RENAME TO held_aside`;
        const broken = yield* send("broken", row[0]).pipe(Effect.exit);
        yield* sql`ALTER TABLE held_aside RENAME TO avalon_engine_feed_items`;
        yield* read(card([row], 1));
        lines.says = null;
        yield* read(card([row]));
        return [refused, broken];
      }).pipe(Effect.provide(logger), Effect.withTracer(tracer));
      const ended = yield* each;
      assert.strictEqual(ended[1]!._tag, "Failure");
      const failure = JSON.stringify(ended[1]);
      // What a call answers isn't written down with it, only why one failed (`formatTraceExit`).
      const traced = spans.map((span) => {
        const end = span.status;
        const status =
          end._tag === "Ended" && end.exit._tag === "Failure" ? JSON.stringify(end.exit) : "";
        return `${span.name} ${JSON.stringify([...span.attributes])} ${JSON.stringify(span.events)} ${status}`;
      });
      assert.isAbove(traced.length, 10);
      for (const said of [failure, ...heard, ...traced])
        assert.isFalse(/VELVETROPE|7731|4321|432109|4,321|SECRET/i.test(said), said.slice(0, 400));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a sender turned on with this month's mail takes what came since it began, once", () =>
    Effect.gen(function* () {
      const { on, mail, later, itemsOf } = yield* setUp;
      const says = { vendor: "Figma", amount: "$15.00", WAY: paid("paid") };
      mail("box-rhea", RECEIPTS, "Earlier", "Figma. You paid $15.00", says);
      mail("box-zoya", RECEIPTS, "Earlier", "Figma. You paid $15.00", says);
      yield* later(3);
      const month = (yield* on(rhea, RECEIPTS, "USD", true)).feedId;
      const plain = (yield* on(zoya, RECEIPTS, "USD")).feedId;
      yield* later();
      yield* later();
      assert.lengthOf(yield* itemsOf(rhea, month), 1);
      assert.lengthOf(yield* itemsOf(zoya, plain), 0);
      // A month's worth and no more.
      yield* later(30);
      const next = (yield* on(rhea, CARD, "USD", true)).feedId;
      yield* later();
      assert.lengthOf(yield* itemsOf(rhea, next), 0);
    }).pipe(Effect.provide(layer)),
  );
});
