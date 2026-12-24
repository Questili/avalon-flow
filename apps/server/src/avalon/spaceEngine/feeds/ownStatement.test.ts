// Loaded first: the chat and trigger modules import each other.
import "../../chat/AvalonChatService.ts";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- invented statement files.
import * as NodeFS from "node:fs";
import { assert, describe, it } from "@effect/vitest";
import type { AvalonEngineOwnLine, AvalonEngineOwnLines } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import * as Redacted from "effect/Redacted";
import * as Tracer from "effect/Tracer";

import * as Asks from "../../questions/AvalonAsks.testkit.ts";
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
const picked = (some: ReadonlyArray<AvalonEngineOwnLine>) =>
  some.map(({ day, shop, minor, also, counted }) => ({
    day,
    shop,
    minor,
    ...(also === undefined ? {} : { also }),
    ...(counted === undefined ? {} : { again: true as const }),
  }));
const known = (all: ReadonlyArray<AvalonEngineOwnLine>) =>
  all.flatMap(({ counted }) => (counted === undefined ? [] : [counted]));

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
      const read = linesIn(yield* feeds.ownLines([zoya], { ...place, data }));
      // Paying off the card is no payment to anyone, and is said to be left out.
      assert.strictEqual(read.left, 1);
      assert.include(read.check, "It adds up");
      assert.deepStrictEqual(
        read.lines.map(({ shop, minor }) => [shop, minor]),
        [
          ["FIGMA", 126_850],
          ["PETAL & STEM", 90_000],
          ["CLOUDLOFT REFUND", -25_000],
        ],
      );
      const currency = read.currencies?.[0] ?? read.currency;
      const [figma, , refund] = read.lines;
      const add = {
        ...place,
        requestId: "tap-1",
        currency,
        lines: picked([figma!, refund!]),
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
      const theirs = items.find((one) => one.subject.startsWith("FIGMA"))!;
      assert.deepStrictEqual(theirs.can, ["undo", "never"]);
      yield* feeds.item([zoya], {
        orgId,
        feedId: statement!.feedId,
        itemId: theirs.itemId,
        do: "undo",
      });
      assert.lengthOf(yield* expenses, 1);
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
        assert.isFalse(/PETAL|PAYMENT RECEIVED|SAN FRANCISCO|1188/.test(rows), name);
      }
      // The list can be let go. What was added stays.
      yield* feeds.turn([zoya], {
        orgId,
        feedId: statement!.feedId,
        to: "removed",
        mark: statement!.mark,
      });
      assert.isNull((yield* feeds.list([zoya], own)).statement);
      assert.lengthOf(yield* expenses, 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("marks what mails and people already counted, one line for one record", () =>
    Effect.gen(function* () {
      const { feeds, on, mail, later, choose, item, expenses } = yield* setUp;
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
      assert.deepStrictEqual(
        read.lines.map((line) => [line.shop, line.like, line.said]),
        [
          ["ORBIT CABS", "Ride", undefined],
          ["ORBIT CABS", undefined, undefined],
          ["FIGMA", "Figma", "yes"],
          ["FIGMA", undefined, "yes"],
          ["NOTELY", undefined, undefined],
        ],
      );
      const send = (requestId: string, some: ReadonlyArray<AvalonEngineOwnLine>) =>
        feeds.ownLinesAdd([rhea], {
          ...place,
          requestId,
          currency: "INR",
          lines: picked(some),
          known: known(read.lines),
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
      assert.deepStrictEqual(both, { _tag: "counted", lines: [1] });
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
    }).pipe(Effect.provide(layer)),
  );

  it.effect("opens with a password, reads another currency, and shows no line it can't trust", () =>
    Effect.gen(function* () {
      const { feeds, role } = yield* setUp;
      lines.says = named;
      const read = (data: string, password?: string, who: Person = rhea) =>
        feeds.ownLines([who], {
          ...place,
          data,
          ...(password === undefined ? {} : { password: Redacted.make(password) }),
        });
      const locked = fixture("statement-layout-a-locked.pdf");
      assert.deepStrictEqual(yield* read(locked), { _tag: "password", wrong: false });
      assert.deepStrictEqual(yield* read(locked, "lake0000"), { _tag: "password", wrong: true });
      const opened = linesIn(yield* read(locked, "lake4821"));
      assert.strictEqual(opened.lines.length + opened.left, 20);
      assert.strictEqual(opened.currency, "INR");

      // Both amounts of a foreign purchase, so a receipt in dollars is found by its own.
      const abroad = linesIn(yield* read(fixture("statement-layout-b.pdf")));
      assert.deepStrictEqual(
        abroad.lines.find((line) => line.text.startsWith("PIXELQUILL"))?.also,
        { minor: 1_500, currency: "USD" },
      );
      const dollars = Buffer.from(
        "Credit Card Statement\nCurrency: USD\nCard No: XXXX XXXX XXXX 7777\nDate,Description,Amount\n2026-12-01,NOTELY,20.00\n2026-12-03,NOTELY REFUND,-5.00",
      ).toString("base64");
      const usd = linesIn(yield* read(dollars));
      assert.strictEqual(usd.currency, "USD");
      // It prints no totals, which is said.
      assert.include(usd.check, "aren't enough balances");
      assert.deepStrictEqual(
        usd.lines.map((line) => line.minor),
        [2_000, -500],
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
      lines.says = null;
      assert.include(yield* says(dollars), "No model could read it");
      yield* role([]);
      assert.include(yield* says(dollars, zoya), "An owner has to let you add");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("reads three hundred lines in a few questions, and stops at the day's limit", () =>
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
      assert.strictEqual(read.lines[299]!.shop, shops[299 % 90]);
      // One shop's lines differ in their numbers alone, and are asked about once.
      assert.lengthOf(seen.prompts, 3);
      const all = yield* feeds.ownLinesAdd([rhea], {
        ...place,
        requestId: "all",
        currency: "INR",
        lines: picked(read.lines),
        known: [],
      });
      assert.deepStrictEqual(all, { _tag: "added", count: 300 });

      yield* sql`UPDATE avalon_engine_feed_reads SET n = 198`;
      const full = yield* feeds.ownLines([rhea], { ...place, data });
      assert.strictEqual(full._tag, "problem");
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
            lines: picked(some).map((line) => ({ ...line, day })),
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
        assert.isFalse(/VELVETROPE|7731|4321|432109|4,321|SECRET/.test(said), said.slice(0, 400));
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
