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

const COMPANY_SPACE = `space: taxtest
name: Tax test
kinds:
  bills:
    title: number
    fields:
      number: { type: serial, pattern: "INV/{company_year}/{000}", at: issue }
      place: { type: text }
      amount: { type: money, need: true }
    stages: { draft: {}, issued: { locks: true } }
    moves:
      issue: { from: [draft], to: issued }
    values:
      same_state: "if(place = company.state, 'yes', 'no')"
      in_year: "if(added_at >= company.year_start, 'yes', 'no')"
      tax_amount: "if(company.tax_registered = 'yes' and not blank(company.tax_rate), round(amount * company.tax_rate / 100), 0)"
    done: "stage = 'issued'"
examples:
  - say: Company details work in formulas and {company_year} resets on April 1.
    today: 2026-12-22
    company: { state: Karnataka, tax_registered: "yes", tax_rate: 18, year_start_month: 4 }
    steps:
      - { add: bills, as: a, with: { place: Karnataka, amount: 100 } }
      - { move: a, by: issue }
      - { expect: { a.number: "INV/26-27/001", a.same_state: "yes", a.in_year: "yes", a.tax_amount: 18 } }
      - { day: 2027-04-05 }
      - { add: bills, as: b, with: { place: Goa, amount: 100 } }
      - { move: b, by: issue }
      - { expect: { b.number: "INV/27-28/001", b.same_state: "no" } }
`;

describe("Word 3: company.<detail> and {company_year}", () => {
  it("matches in memory and SQL, rejects unknown details and dated details in rules, and reports company details in checker", () => {
    const { c, problems } = compileSources([{ space: "taxtest", body: COMPANY_SPACE }]);
    expect(problems).toEqual([]);
    expect(playExamples(c)).toEqual([]);

    const bad = compileSources([
      { space: "taxtest", body: COMPANY_SPACE.replace("company.state", "company.stte") },
    ]);
    expect(bad.problems[0]?.message).toContain('Company has no "stte"');
    expect(bad.problems[0]?.fits).toContain("state");

    const datedInRule = compileSources([
      {
        space: "taxtest",
        body: COMPANY_SPACE.replace(
          "    done: \"stage = 'issued'\"",
          '    rules:\n      y: { say: Bad, is: "added_at >= company.year_start" }\n    done: "stage = \'issued\'"',
        ),
      },
    ]);
    expect(datedInRule.problems.some((p) => p.message.includes("today"))).toBe(true);

    const company = {
      state: "Karnataka",
      tax_registered: "yes" as const,
      tax_rate: 18,
      year_start_month: 4,
    };
    const s0: State = { ...empty(c, TODAY), company };
    const a1 = decide(c, s0, OWNER, [
      { do: "add", kind: "bills", as: "a", with: { place: "Karnataka", amount: 10000 } },
      { do: "move", id: "$a", by: "issue" },
    ]);
    if (!("ok" in a1)) throw new Error(JSON.stringify(a1));
    expect(parity(c, [a1.state]).differ).toBeUndefined();

    // Checker discloses sampled company details for values and marks unchecked when a rule depends on them.
    const repVal = check(c.def);
    expect(repVal.found).toEqual([]);
    expect(repVal.sampled.some((line) => line.includes("Company details"))).toBe(true);

    const withRule = compileSources([
      {
        space: "taxtest",
        body: COMPANY_SPACE.replace(
          "    done: \"stage = 'issued'\"",
          "    rules:\n      reg: { say: Must be registered, is: \"stage != 'issued' or company.tax_registered = 'yes'\" }\n    done: \"stage = 'issued'\"",
        ),
      },
    ]).c;
    const repRule = check(withRule.def);
    expect(repRule.unchecked.some((line) => line.includes("company details"))).toBe(true);
  });

  it.effect("reads company details in SqlSpaceStore for formulas and {company_year}", () =>
    Effect.gen(function* () {
      let day = "2026-12-22T10:00";
      const store = yield* makeSqlSpaceStore({
        moment: () => Effect.succeed(day),
        company: () =>
          Effect.succeed({
            state: "Karnataka",
            tax_registered: "yes",
            tax_rate: 18,
            year_start_month: 4,
          }),
      });
      const pub = yield* store.publish("org", {
        sources: [{ space: "taxtest", version: 1, body: COMPANY_SPACE }],
        over: 0,
        checkId: "c1",
        by: "rhea",
      });
      assert.isTrue(pub.ok);
      const first = yield* store.act("org", OWNER, {
        requestId: "w3-1",
        via: "test",
        commands: [
          { do: "add", kind: "bills", as: "a", with: { place: "Karnataka", amount: 10000 } },
          { do: "move", id: "$a", by: "issue" },
        ],
      });
      if (!("ok" in first)) return assert.fail(JSON.stringify(first));
      const rec = yield* store.record("org", OWNER, first.wrote[0]!.id);
      assert.strictEqual(rec?.cells.number, "INV/26-27/001");
      assert.strictEqual(rec?.cells.same_state, "yes");
      assert.strictEqual(rec?.cells.tax_amount, 1800);

      day = "2027-04-02T10:00";
      const nextYear = yield* store.act("org", OWNER, {
        requestId: "w3-2",
        via: "test",
        commands: [
          { do: "add", kind: "bills", as: "b", with: { place: "Goa", amount: 10000 } },
          { do: "move", id: "$b", by: "issue" },
        ],
      });
      if (!("ok" in nextYear)) return assert.fail(JSON.stringify(nextYear));
      const rec2 = yield* store.record("org", OWNER, nextYear.wrote[0]!.id);
      assert.strictEqual(rec2?.cells.number, "INV/27-28/001");
      assert.strictEqual(rec2?.cells.same_state, "no");
    }).pipe(Effect.provide(makeMigratedSqliteLayer())),
  );
});

const PREV_STAGE_SPACE = `space: pipe
name: Pipeline
kinds:
  deals:
    title: name
    fields:
      name: { type: text, need: true }
      reason: { type: text, need_at: [lost] }
    stages: { lead: {}, quoted: {}, won: {}, lost: {} }
    moves:
      quote: { from: [lead], to: quoted }
      win: { from: [lead, quoted], to: won }
      lose: { from: [lead, quoted], to: lost, asks: [reason] }
      reopen: { from: [won, lost], to: previous, clears: [reason] }
    done: "stage in ('won', 'lost')"
examples:
  - say: Reopening a lost deal returns it to the stage it had and clears the reason.
    today: 2026-12-22
    steps:
      - { add: deals, as: d, with: { name: Website } }
      - { move: d, by: quote }
      - { move: d, by: lose, with: { reason: Too pricey } }
      - { expect: { d.stage: lost, d.reason: Too pricey, d.done: true } }
      - { move: d, by: reopen }
      - { expect: { d.stage: quoted, d.reason: null, d.done: false } }
      - { move: d, by: win }
      - { expect: { d.stage: won, d.done: true } }
`;

describe("G8: move to previous stage and clears", () => {
  it("restores previous stage, clears fields, and passes parity and checker", () => {
    const { c, problems } = compileSources([{ space: "pipe", body: PREV_STAGE_SPACE }]);
    expect(problems).toEqual([]);
    expect(playExamples(c)).toEqual([]);

    const s0 = empty(c, TODAY);
    const a1 = decide(c, s0, OWNER, [
      { do: "add", kind: "deals", as: "d", with: { name: "App" } },
      { do: "move", id: "$d", by: "quote" },
      { do: "move", id: "$d", by: "lose", with: { reason: "No budget" } },
    ]);
    if (!("ok" in a1)) throw new Error(JSON.stringify(a1));
    const a2 = decide(c, a1.state, OWNER, [{ do: "move", id: a1.names.d!, by: "reopen" }]);
    if (!("ok" in a2)) throw new Error(JSON.stringify(a2));
    expect(a2.state.by.deals![0]!.stage).toBe("quoted");
    expect(a2.state.by.deals![0]!.f.reason).toBeNull();
    expect(parity(c, [a1.state, a2.state]).differ).toBeUndefined();
    expect(check(c.def).found).toEqual([]);
  });

  it.effect("persists prev_stage across SqlSpaceStore transactions", () =>
    Effect.gen(function* () {
      const store = yield* makeSqlSpaceStore({ moment: () => Effect.succeed("2026-12-22T10:00") });
      const pub = yield* store.publish("org", {
        sources: [{ space: "pipe", version: 1, body: PREV_STAGE_SPACE }],
        over: 0,
        checkId: "c1",
        by: "rhea",
      });
      assert.isTrue(pub.ok);
      const r1 = yield* store.act("org", OWNER, {
        requestId: "g8-1",
        via: "test",
        commands: [
          { do: "add", kind: "deals", as: "d", with: { name: "Site" } },
          { do: "move", id: "$d", by: "quote" },
        ],
      });
      if (!("ok" in r1)) return assert.fail(JSON.stringify(r1));
      const id = r1.wrote[0]!.id;
      const r2 = yield* store.act("org", OWNER, {
        requestId: "g8-2",
        via: "test",
        commands: [{ do: "move", id, by: "lose", with: { reason: "Timing" } }],
      });
      assert.isTrue("ok" in r2);
      const r3 = yield* store.act("org", OWNER, {
        requestId: "g8-3",
        via: "test",
        commands: [{ do: "move", id, by: "reopen" }],
      });
      assert.isTrue("ok" in r3);
      const rec = yield* store.record("org", OWNER, id);
      assert.strictEqual(rec?.stage, "quoted");
      assert.strictEqual(rec?.cells.reason, null);
    }).pipe(Effect.provide(makeMigratedSqliteLayer())),
  );
});
