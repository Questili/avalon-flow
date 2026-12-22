import { assert, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { check } from "./check.ts";
import { compileSources } from "./company.ts";
import { decide, empty, type State, type Who } from "./engine.ts";
import { playExamples } from "./examples.ts";
import { parity } from "./parity.ts";
import { makeSqlSpaceStore } from "./store/SqlSpaceStore.ts";
import type { Source } from "./types.ts";

const OWNER: Who = { id: "rhea", owner: true, roles: [] };
const TODAY = "2026-12-22";

const QUOTE_SPACE = `space: orders
name: Orders
kinds:
  quotes:
    title: what
    currency: own
    fields:
      what: { type: text, need: true }
      secret: { type: text }
      keeper: { type: person, start: me }
    stages: { draft: {}, accepted: {}, void: { locks: true } }
    moves:
      accept: { from: [draft], to: accepted }
      void: { from: [draft, accepted], to: void }
      make_bill:
        from: [draft, accepted]
        to: accepted
        makes:
          kind: bills
          link: quote
          once: true
          with: { what: what }
          parts:
            from: quote_lines
            to: bill_lines
            with: { what: what, rate: rate }
    values:
      total: "sum(quote_lines.rate)"
      billed: "count(bills)"
    done: "stage in ('accepted', 'void')"
  quote_lines:
    title: what
    currency: quote
    fields:
      quote: { type: link, to: quotes, need: true, part: true }
      what: { type: text, need: true }
      rate: { type: money, need: true }
  bills:
    title: what
    currency: own
    fields:
      what: { type: text, need: true }
      quote: { type: link, to: quotes }
      keeper: { type: person, start: me }
    stages: { draft: {}, paid: { locks: true } }
    moves:
      pay: { from: [draft], to: paid }
    values:
      total: "sum(bill_lines.rate)"
    done: "stage = 'paid'"
  bill_lines:
    title: what
    currency: bill
    fields:
      bill: { type: link, to: bills, need: true, part: true }
      what: { type: text, need: true }
      rate: { type: money, need: true }
roles:
  seller:
    quotes: { see: "keeper = me", show: [what, keeper, stage], do: [add, accept, make_bill] }
    bills: { see: "keeper = me", show: [what, quote, keeper, stage, total], do: [add, edit, pay] }
examples:
  - say: Making a bill from a quote copies its lines and currency once.
    today: 2026-12-22
    steps:
      - { add: quotes, as: q, with: { currency: USD, what: Site } }
      - { add: quote_lines, with: { quote: q, what: Design, rate: 500 } }
      - { add: quote_lines, with: { quote: q, what: Build, rate: 800 } }
      - { move: q, by: make_bill, as: b }
      - { expect: { b.total: 1300, b.stage: draft, q.billed: 1, q.done: true, b.done: false } }
      - { refuse: { move: q, by: make_bill }, because: once }
      - { move: b, by: pay }
      - { expect: { b.done: true } }
`;

describe("Word 9: move makes a record with its parts once", () => {
  it("plays, passes parity and check, and hides private clashes from non-owners", () => {
    const { c, problems } = compileSources([{ space: "orders", body: QUOTE_SPACE }]);
    expect(problems).toEqual([]);
    expect(playExamples(c)).toEqual([]);

    const s0 = empty(c, TODAY);
    const a1 = decide(c, s0, OWNER, [
      { do: "add", kind: "quotes", as: "q", with: { currency: "USD", what: "UI", keeper: "zoya" } },
      { do: "add", kind: "quote_lines", with: { quote: "$q", what: "One", rate: 50000 } },
      { do: "add", kind: "quote_lines", with: { quote: "$q", what: "Two", rate: 30000 } },
    ]);
    if (!("ok" in a1)) throw new Error(JSON.stringify(a1));
    const qId = a1.names.q!;
    const a2 = decide(c, a1.state, OWNER, [{ do: "move", id: qId, by: "make_bill", as: "b" }]);
    if (!("ok" in a2)) throw new Error(JSON.stringify(a2));
    const billId = a2.names.b!;
    expect(a2.wrote.map((r) => r.kind)).toEqual(["quotes", "bills", "bill_lines", "bill_lines"]);
    expect(a2.state.by.bills![0]!.cur).toBe("USD");

    // Non-owner who cannot see the owner's bill gets hidden refusal, never leaking billId.
    const zoya: Who = { id: "zoya", owner: false, roles: ["seller"] };
    const dup = decide(c, a2.state, zoya, [{ do: "move", id: qId, by: "make_bill" }]);
    expect("no" in dup && dup.rule).toBe("hidden");
    expect("no" in dup && dup.fix).toBeUndefined();

    // Owner gets `once` refusal with fix pointing to the existing bill.
    const ownerDup = decide(c, a2.state, OWNER, [{ do: "move", id: qId, by: "make_bill" }]);
    expect("no" in ownerDup && ownerDup.rule).toBe("once");
    expect("no" in ownerDup && ownerDup.fix).toEqual([billId]);

    // Parity between in-memory reader and SQL.
    const states: State[] = [a1.state, a2.state];
    expect(parity(c, states).differ).toBeUndefined();

    // Checker verifies the definition with no faults.
    const rep = check(c.def);
    expect(rep.found).toEqual([]);
  });

  it.effect("persists the created record and copied parts atomically in SqlSpaceStore", () =>
    Effect.gen(function* () {
      const store = yield* makeSqlSpaceStore({ moment: () => Effect.succeed("2026-12-22T10:00") });
      const sources: ReadonlyArray<Source> = [{ space: "orders", version: 1, body: QUOTE_SPACE }];
      const pub = yield* store.publish("org", {
        sources,
        over: 0,
        checkId: "c1",
        by: "rhea",
      });
      assert.isTrue(pub.ok);
      const made = yield* store.act("org", OWNER, {
        requestId: "r1",
        via: "test",
        commands: [
          { do: "add", kind: "quotes", as: "q", with: { currency: "USD", what: "Site" } },
          { do: "add", kind: "quote_lines", with: { quote: "$q", what: "A", rate: 10000 } },
          { do: "add", kind: "quote_lines", with: { quote: "$q", what: "B", rate: 25000 } },
        ],
      });
      if (!("ok" in made)) return assert.fail(JSON.stringify(made));
      const qId = made.wrote[0]!.id;
      const converted = yield* store.act("org", OWNER, {
        requestId: "r2",
        via: "test",
        commands: [{ do: "move", id: qId, by: "make_bill", as: "b" }],
      });
      if (!("ok" in converted)) return assert.fail(JSON.stringify(converted));
      assert.deepStrictEqual(
        converted.wrote.map((w) => w.kind),
        ["quotes", "bills", "bill_lines", "bill_lines"],
      );
      const bill = yield* store.record("org", OWNER, converted.wrote[1]!.id);
      assert.strictEqual(bill?.currency, "USD");
      assert.strictEqual(bill?.cells.total, 35000);
      const again = yield* store.act("org", OWNER, {
        requestId: "r3",
        via: "test",
        commands: [{ do: "move", id: qId, by: "make_bill" }],
      });
      assert.isTrue("no" in again && again.rule === "once");
    }).pipe(Effect.provide(makeMigratedSqliteLayer())),
  );
});
