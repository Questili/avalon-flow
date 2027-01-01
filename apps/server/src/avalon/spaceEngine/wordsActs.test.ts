import { assert, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { check } from "./check.ts";
import { proveRole } from "./checker/roleProof.ts";
import { compileSources } from "./company.ts";
import { checksOf, decide, empty, type Cmd, type State, type Who } from "./engine.ts";
import { playExamples } from "./examples.ts";
import type { C } from "./lang.ts";
import { parity } from "./parity.ts";
import { rounds } from "./rounds.ts";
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
      year_days: "days(company.year_start, company.year_end) + 1"
      tax_amount: "if(company.tax_registered = 'yes' and not blank(company.tax_rate), round(amount * company.tax_rate / 100), 0)"
    done: "stage = 'issued'"
examples:
  - say: Company details work in formulas and {company_year} resets on April 1.
    today: 2026-12-22
    company: { state: Karnataka, tax_registered: "yes", tax_rate: 18, year_start_month: 4 }
    steps:
      - { add: bills, as: a, with: { place: Karnataka, amount: 100 } }
      - { move: a, by: issue }
      - { expect: { a.number: "INV/26-27/001", a.same_state: "yes", a.in_year: "yes", a.year_days: 365, a.tax_amount: 18 } }
      - { day: 2027-04-05 }
      - { add: bills, as: b, with: { place: Goa, amount: 100 } }
      - { move: b, by: issue }
      - { expect: { b.number: "INV/27-28/001", b.same_state: "no" } }
`;

describe("Word 3: company.<detail> and {company_year}", () => {
  it("matches in memory and SQL, rejects unknown details and dated details in rules, and checks a rule about them for every company", () => {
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

    const repVal = check(c.def);
    expect(repVal.found).toEqual([]);
    expect(repVal.sampled.some((line) => line.includes("company details"))).toBe(true);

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
    // Tried in one company it holds; in one that isn't registered an invoice could never be finished.
    expect(repRule.found.map((one) => [one.law, one.at])).toContainEqual([
      "finish",
      "kinds.bills.stages.draft",
    ]);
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

/** Fees that payments settle, and that come every month whether or not anybody pays. */
const FEES = (when: string) => `space: tuition
name: Tuition
kinds:
  students:
    title: name
    fields: { name: { type: text, need: true } }
  fees:
    title: student
    fields:
      student: { type: link, to: students, need: true }
      amount: { type: money, need: true }
      due: { type: date, need: true }
      every: { type: choice, of: [month] }
    values: { owed: "amount - sum(payments.amount)" }
    done: "owed = 0"
    repeats: { on: due, every: every, when: "${when}" }
  payments:
    posted: true
    fields:
      fee: { type: link, to: fees, need: true }
      amount: { type: money, need: true }
    same: [fee, amount]
figures:
  charged: "sum(fees.amount)"
  fees_now: "count(fees)"
roles:
  desk:
    students: { see: all }
    fees: { see: all, do: [] }
    payments: { see: all, do: [add] }
`;
const compiled = (body: string) => {
  const { c, problems } = compileSources([{ space: /^space: (\w+)/.exec(body)![1]!, body }]);
  expect(problems.map((p) => `${p.place}: ${p.message}`)).toEqual([]);
  return c;
};
const stateAfter = (c: C, s: State, who: Who, ...cmds: Cmd[]): State => {
  const answer = decide(c, s, who, cmds);
  if (!("ok" in answer)) throw new Error(JSON.stringify(answer));
  return answer.state;
};

describe("the next one of a record that repeats", () => {
  const firstFee: Cmd[] = [
    { do: "add", kind: "students", as: "ana", with: { name: "Ana" } },
    {
      do: "add",
      kind: "fees",
      as: "jan",
      with: { student: "$ana", amount: 50_000, due: "2027-01-31", every: "month" },
    },
  ];
  const duesOf = (s: State) => s.by.fees!.filter((r) => !r.undone).map((r) => r.f.due);

  it("comes when another record settles this one, once however often that is undone", () => {
    const c = compiled(FEES("owed = 0"));
    const desk: Who = { id: "zoya", owner: false, roles: ["desk"] };
    const pay = (amount: number): Cmd => ({
      do: "add",
      kind: "payments",
      with: { fee: "fees:1", amount },
    });
    let s = stateAfter(c, empty(c, "2027-01-10"), OWNER, ...firstFee);
    s = stateAfter(c, s, desk, pay(20_000));
    expect(duesOf(s)).toEqual(["2027-01-31"]);
    s = stateAfter(c, s, desk, pay(30_000));
    expect(duesOf(s)).toEqual(["2027-01-31", "2027-02-28"]);
    s = stateAfter(c, s, OWNER, { do: "reverse", id: "payments:2" });
    s = stateAfter(c, s, desk, pay(30_000));
    expect(duesOf(s)).toEqual(["2027-01-31", "2027-02-28"]);
    // Settled in the very save that adds it.
    s = stateAfter(c, empty(c, "2027-01-10"), OWNER, ...firstFee, {
      do: "add",
      kind: "payments",
      with: { fee: "$jan", amount: 50_000 },
    });
    expect(duesOf(s)).toEqual(["2027-01-31", "2027-02-28"]);
  });

  it("comes by itself when its day comes, for a fee nobody pays", () => {
    const c = compiled(FEES("owed = 0 or due <= today"));
    const since = "2026-12-01T09:00";
    const on = (s: State, day: string) => rounds(c, { ...s, today: day }, OWNER, since);
    const start = stateAfter(c, empty(c, "2027-01-10"), OWNER, ...firstFee);
    expect(duesOf(on(start, "2027-01-30"))).toEqual(["2027-01-31"]);
    const feb = on(start, "2027-01-31");
    expect(duesOf(feb)).toEqual(["2027-01-31", "2027-02-28"]);
    expect(on(feb, "2027-02-01")).toEqual({ ...feb, today: "2027-02-01" });
    // A host that was off for two months makes up for them.
    expect(duesOf(on(start, "2027-04-02"))).toEqual([
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
    ]);
    // One paid early has made its next one, and its day brings no second.
    const paid = stateAfter(c, start, OWNER, {
      do: "add",
      kind: "payments",
      with: { fee: "fees:1", amount: 50_000 },
    });
    expect(duesOf(on(paid, "2027-01-31"))).toEqual(["2027-01-31", "2027-02-28"]);
  });

  it("leaves old ones that came in together alone, but for the last", () => {
    const c = compiled(FEES("due <= today"));
    const old = (due: string): Cmd => ({
      do: "add",
      kind: "fees",
      with: { student: "$ana", amount: 50_000, due, every: "month" },
    });
    const dues = ["2026-10-05", "2026-11-05", "2026-12-05"];
    const s = stateAfter(c, empty(c, TODAY), OWNER, firstFee[0]!, ...dues.map(old));
    const next = rounds(c, s, OWNER, "2026-12-01T09:00");
    expect(duesOf(next)).toEqual([...dues, "2027-01-05"]);
    // A matching fee entered by hand stands in for the next one, a different amount doesn't.
    const withJanuary = (amount: number) =>
      stateAfter(c, s, OWNER, {
        do: "add",
        kind: "fees",
        with: { student: "students:1", amount, due: "2027-01-05", every: "month" },
      });
    expect(duesOf(rounds(c, withJanuary(50_000), OWNER, "2026-12-01T09:00"))).toEqual([
      ...dues,
      "2027-01-05",
    ]);
    expect(duesOf(rounds(c, withJanuary(60_000), OWNER, "2026-12-01T09:00"))).toEqual([
      ...dues,
      "2027-01-05",
      "2027-01-05",
    ]);
  });

  it("tells nobody what they aren't shown", () => {
    const holes = (body: string) => {
      const c = compiled(body);
      return proveRole(c, "desk", checksOf(c).when).holes.map((one) => one.at);
    };
    const body = FEES("owed = 0");
    expect(holes(body)).toEqual([]);
    // The next fee comes only when it is set to repeat, which this role would learn by paying one.
    expect(
      holes(body.replace("fees: { see: all, do: [] }", "fees: { see: all, show: [due, owed] }")),
    ).toContain("roles.desk.fees");
  });

  it("is a problem for the check when nothing could ever bring it", () => {
    const wrong = (when: string) =>
      check(compiled(FEES(when)).def).found.filter((one) => one.at === "kinds.fees.repeats");
    expect(wrong("amount >= 0")).toHaveLength(1);
    expect(wrong("owed = 0")).toEqual([]);
    expect(wrong("owed = 0 or due <= today")).toEqual([]);
  });
});

/** A month whose one step makes a fee for each student still coming. */
const MONTHS = `space: tuition
name: Tuition
kinds:
  students:
    title: name
    fields:
      name: { type: text, need: true }
      fee: { type: money, need: true }
      teacher: { type: person, start: me }
    stages: { coming: {}, left: {} }
    moves: { leave: { from: [coming], to: left } }
  months:
    title: day
    fields: { day: { type: date, need: true } }
    stages: { open: {}, closed: {} }
    moves:
      make_fees:
        from: [open]
        to: open
        makes:
          kind: fees
          link: month
          once: true
          each: { student: students }
          where: "stage = 'coming'"
          with: { amount: fee, due: this.day }
      close: { from: [open], to: closed }
    done: "stage = 'closed'"
  fees:
    title: student
    fields:
      student: { type: link, to: students, need: true }
      month: { type: link, to: months }
      amount: { type: money, need: true }
      due: { type: date, need: true }
    unique: { fields: [student, month], say: "This student has one for that month." }
figures:
  charged: "sum(fees.amount)"
  fees_now: "count(fees)"
roles:
  teacher:
    students: { see: "teacher = me", do: [] }
    months: { see: all, do: [make_fees] }
    fees: { see: "student.teacher = me", do: [add] }
examples:
  - say: Ana and Ben each owe for January. Cal left in December.
    today: 2026-12-22
    steps:
      - { add: students, as: ana, with: { name: Ana, fee: 500 } }
      - { add: students, as: ben, with: { name: Ben, fee: 600 } }
      - { add: students, as: cal, with: { name: Cal, fee: 700 } }
      - { move: cal, by: leave }
      - { add: months, as: jan, with: { day: 2027-01-01 } }
      - { expect: { jan.done: false, charged: 0, fees_now: 0 } }
      - { move: jan, by: make_fees }
      - { expect: { charged: 1100, fees_now: 2 } }
      - { refuse: { add: fees, with: { student: ana, month: jan, amount: 1, due: 2027-01-01 } }, because: unique }
      - { add: students, as: dia, with: { name: Dia, fee: 50 } }
      - { move: jan, by: make_fees }
      - { expect: { charged: 1150, fees_now: 3 } }
      - { move: jan, by: close }
      - { expect: { jan.done: true } }
`;

describe("a step that makes one for each of a list", () => {
  it("makes what is missing, filled in from each and from the record it is on", () => {
    const c = compiled(MONTHS);
    expect(playExamples(c)).toEqual([]);
    expect(check(c.def).found).toEqual([]);
    expect(proveRole(c, "teacher", checksOf(c).when).holes).toEqual([]);
  });

  it("adds rows to the record it is on", () => {
    const c = compiled(
      MONTHS.replace(
        "month: { type: link, to: months }",
        "month: { type: link, to: months, need: true, part: true }",
      )
        .replace(/    fees: \{ see: "student[^\n]*\n/, "")
        .replace("do: [make_fees]", "do: [edit, make_fees]"),
    );
    expect(playExamples(c)).toEqual([]);
    expect(check(c.def).found).toEqual([]);
  });

  it("goes by what the one who takes it opens", () => {
    const c = compiled(MONTHS);
    const student = (name: string, teacher: string): Cmd => ({
      do: "add",
      kind: "students",
      with: { name, fee: 100, teacher },
    });
    let s = stateAfter(c, empty(c, TODAY), OWNER, student("Ana", "zoya"), student("Ben", "dev"), {
      do: "add",
      kind: "months",
      with: { day: "2027-01-01" },
    });
    const step: Cmd = { do: "move", id: "months:1", by: "make_fees" };
    s = stateAfter(c, s, { id: "zoya", owner: false, roles: ["teacher"] }, step);
    expect(s.by.fees!.map((r) => r.f)).toMatchObject([
      { student: "students:1", month: "months:1", amount: 100, due: "2027-01-01" },
    ]);
    s = stateAfter(c, s, OWNER, step);
    expect(s.by.fees!.map((r) => r.f.student)).toEqual(["students:1", "students:2"]);
  });

  it("says what is wrong with how it is written", () => {
    const saysOf = (from: string, to: string) =>
      compileSources([{ space: "tuition", body: MONTHS.replace(from, to) }]).problems.map(
        (p) => `${p.place}: ${p.message}`,
      )[0];
    const at = "kinds.months.moves.make_fees.makes";
    expect(saysOf("{ student: students }", "{ student: months }")).toContain(
      `${at}.each: Name one link`,
    );
    expect(saysOf("amount: fee,", "amount: fee, student: name,")).toContain(
      "already filled by `each`",
    );
    expect(saysOf("          each: { student: students }\n", "")).toContain(`${at}.where: `);
  });
});

it("refuses a setting that does nothing on its type of field, and names those it is for", () => {
  const body = MONTHS.replace(
    "name: { type: text, need: true }",
    'ref: { type: serial, pattern: "S-{000}" }\n      name: { type: text, need: true, pattern: "N-{000}" }',
  );
  expect(compileSources([{ space: "tuition", body }]).problems[0]).toMatchObject({
    place: "kinds.students.fields.name.pattern",
    message: "`pattern` does nothing on a text field, only on serial.",
    fits: ["kinds.students.fields.ref"],
  });
});

const REPEAT_SPACE = `space: chores
name: Chores
kinds:
  chores:
    title: name
    words: { one: Chore, many: Chores }
    fields:
      name: { type: text, need: true }
      owner: { type: person, need: true, start: "me" }
      due: { type: date }
      every: { type: choice, of: [week, 2 weeks, month, quarter, year] }
    stages: { open: {}, done: {}, dropped: {} }
    moves:
      finish: { from: [open], to: done }
      drop: { from: [open], to: dropped }
      reopen: { from: [done, dropped], to: open }
    done: "stage in ('done', 'dropped')"
    repeats: { on: due, every: every, when: "stage = 'done'" }
figures:
  open: "count(chores where stage = 'open')"
roles:
  worker:
    chores: { see: "owner = me", show: [name, owner, due, every, stage], do: [finish] }
screens:
  home:
    now: { figures: [open] }
    list: { list: chores, show: [name, due, stage] }
examples:
  - say: Monthly chore on Jan 31 moves to Feb 28 then back to Mar 31; dropping makes no next one.
    today: 2027-01-15
    me: rhea
    steps:
      - { add: chores, as: jan, with: { name: Pay rent, due: 2027-01-31, every: month } }
      - { move: jan, by: finish, as: feb }
      - { expect: { feb.due: 2027-02-28, feb.stage: open, open: 1 } }
      - { move: feb, by: finish, as: mar }
      - { expect: { mar.due: 2027-03-31, mar.stage: open, open: 1 } }
      - { move: mar, by: drop }
      - { expect: { open: 0 } }
`;

/** A visit made every month: what to do there, the pages it left, and what was paid for it. */
const VISITS = `space: visits
name: Visits
kinds:
  visits:
    title: place
    fields:
      place: { type: text, need: true }
      starts: { type: date, time: true, need: true }
      ends: { type: date, time: true }
      customer_since: { type: date }
      report: { type: file }
      every: { type: choice, of: [month] }
    stages: { planned: {}, done: {} }
    moves: { finish: { from: [planned], to: done } }
    values: { left: "count(jobs where ticked = 'no')" }
    done: "stage = 'done'"
    repeats: { on: starts, every: every, when: "stage = 'done'" }
  jobs:
    title: what
    tick: ticked
    fields:
      visit: { type: link, to: visits, need: true, part: true }
      what: { type: text, need: true }
      ticked: { type: choice, of: ["yes", "no"], start: "'no'" }
      photo: { type: file }
    rules:
      named: { say: "Say what.", is: "what != visit.place" }
  tools:
    title: name
    fields:
      job: { type: link, to: jobs, need: true, part: true }
      name: { type: text, need: true }
  takings:
    posted: true
    fields:
      visit: { type: link, to: visits, need: true, part: true }
      amount: { type: money, need: true }
figures:
  taken: "sum(takings.amount)"
`;

describe("what comes along with the next one of a record that repeats", () => {
  const cmds: Cmd[] = [
    {
      do: "add",
      kind: "visits",
      as: "mill",
      with: {
        place: "Mill",
        starts: "2027-01-10T09:00",
        ends: "2027-01-10T11:00",
        customer_since: "2020-05-01",
        report: "blob:report",
        every: "month",
      },
    },
    { do: "add", kind: "jobs", as: "oil", with: { visit: "$mill", what: "Oil", ticked: "yes" } },
    { do: "add", kind: "jobs", with: { visit: "$mill", what: "Wipe", photo: "blob:photo" } },
    { do: "add", kind: "tools", with: { job: "$oil", name: "Can" } },
    { do: "add", kind: "takings", with: { visit: "$mill", amount: 5_000 } },
  ];
  const expected = {
    visits: [
      { starts: "2027-02-10T09:00", ends: "2027-02-10T11:00", customer_since: "2020-05-01" },
    ],
    jobs: [
      { visit: "visits:2", what: "Oil", ticked: "no" },
      { visit: "visits:2", what: "Wipe", ticked: "no" },
    ],
    tools: [{ job: "jobs:3", name: "Can" }],
  };

  it("is its parts unticked and its own dates, not its files or its money", () => {
    const c = compiled(VISITS);
    const s = stateAfter(c, empty(c, TODAY), OWNER, ...cmds, {
      do: "move",
      id: "visits:1",
      by: "finish",
    });
    expect(s.by.visits!.slice(1).map((r) => r.f)).toMatchObject(expected.visits);
    expect(s.by.jobs!.slice(2).map((r) => r.f)).toMatchObject(expected.jobs);
    expect(s.by.tools!.slice(1).map((r) => r.f)).toMatchObject(expected.tools);
    expect(s.by.visits![1]!.f.report ?? s.by.jobs![3]!.f.photo ?? null).toBeNull();
    expect(s.by.takings).toHaveLength(1);
  });

  it.effect("is found by the database, which reads only what a save needs", () =>
    Effect.gen(function* () {
      const store = yield* makeSqlSpaceStore({ moment: () => Effect.succeed("2026-12-22T10:00") });
      const sources = [{ space: "visits", version: 1, body: VISITS }];
      yield* store.publish("org", { sources, over: 0, checkId: "c1", by: "rhea" });
      for (const [n, commands] of [
        cmds,
        [{ do: "move", id: "visits:1", by: "finish" }] satisfies Cmd[],
      ].entries()) {
        const answer = yield* store.act("org", OWNER, {
          requestId: `r${n}`,
          via: "test",
          commands,
        });
        assert.isTrue("ok" in answer, JSON.stringify(answer));
      }
      for (const [kind, rows] of Object.entries(expected)) {
        const found = yield* store.list("org", OWNER, { kind, size: 9 });
        const after = found!.rows.filter((one) => !["1", "2"].includes(one.id.split(":")[1]!));
        const news = kind === "jobs" ? after : found!.rows.filter((one) => one.id.endsWith(":2"));
        expect(news.map((one) => one.cells)).toMatchObject(rows);
      }
    }).pipe(Effect.provide(makeMigratedSqliteLayer())),
  );
});

describe("G5: repeats keeping the original day of the month", () => {
  it("keeps anchor day across short months, never double-spawns on reopen, and passes parity + checker", () => {
    const { c, problems } = compileSources([{ space: "chores", body: REPEAT_SPACE }]);
    expect(problems).toEqual([]);
    expect(playExamples(c)).toEqual([]);

    const s0 = empty(c, "2027-01-15");
    const a1 = decide(c, s0, OWNER, [
      {
        do: "add",
        kind: "chores",
        as: "jan",
        with: { name: "Rent", due: "2027-01-31", every: "month", owner: "zoya" },
      },
    ]);
    if (!("ok" in a1)) throw new Error(JSON.stringify(a1));
    // Non-owner worker who only has `finish` still spawns the next occurrence.
    const zoya: Who = { id: "zoya", owner: false, roles: ["worker"] };
    const a2 = decide(c, a1.state, zoya, [
      { do: "move", id: a1.names.jan!, by: "finish", as: "feb" },
    ]);
    if (!("ok" in a2)) throw new Error(JSON.stringify(a2));
    expect(a2.state.by.chores!).toHaveLength(2);
    expect(a2.state.by.chores![1]!.f.due).toBe("2027-02-28");
    expect(a2.state.by.chores![1]!.anchorDay).toBe(31);
    // Reopening and finishing jan again must not spawn a duplicate.
    const a3 = decide(c, a2.state, OWNER, [
      { do: "move", id: a1.names.jan!, by: "reopen" },
      { do: "move", id: a1.names.jan!, by: "finish" },
    ]);
    if (!("ok" in a3)) throw new Error(JSON.stringify(a3));
    expect(a3.state.by.chores!).toHaveLength(2);
    // Finishing feb returns to the 31st of March.
    const a4 = decide(c, a3.state, zoya, [
      { do: "move", id: a2.names.feb!, by: "finish", as: "mar" },
    ]);
    if (!("ok" in a4)) throw new Error(JSON.stringify(a4));
    expect(a4.state.by.chores![2]!.f.due).toBe("2027-03-31");
    expect(parity(c, [a1.state, a2.state, a4.state]).differ).toBeUndefined();
    expect(check(c.def).found).toEqual([]);
  });

  it("begins the next one with whoever this one began with, and leaves empty what was empty", () => {
    const body = `space: rounds
name: Rounds
kinds:
  areas:
    title: name
    fields: { name: { type: text, need: true }, lead: { type: text } }
  rounds:
    title: name
    fields:
      name: { type: text, need: true }
      area: { type: link, to: areas }
      asked_by: { type: person, auto: true, start: "me" }
      lead: { type: text, start: "area.lead" }
      due: { type: date, need: true }
      every: { type: number, places: 0, need: true }
    stages: { open: {}, finished: {} }
    moves: { finish: { from: [open], to: finished } }
    done: "stage = 'finished'"
    repeats: { on: due, every: every }
`;
    const { c, problems } = compileSources([{ space: "rounds", body }]);
    expect(problems).toEqual([]);
    const did = (s: State, who: Who, cmd: Cmd) => {
      const answer = decide(c, s, who, [cmd]);
      if (!("ok" in answer)) throw new Error(JSON.stringify(answer));
      return answer.state;
    };
    const other: Who = { id: "zoya", owner: true, roles: [] };
    let s = did(empty(c, "2027-01-15"), OWNER, {
      do: "add",
      kind: "areas",
      with: { name: "East" },
    });
    const round = { name: "Bins", area: "areas:1", due: "2027-01-15", every: 7 };
    s = did(s, OWNER, { do: "add", kind: "rounds", with: round });
    s = did(s, OWNER, { do: "edit", id: "areas:1", with: { lead: "Asha" } });
    s = did(s, other, { do: "move", id: "rounds:1", by: "finish" });
    expect(s.by.rounds![1]!.f).toMatchObject({
      asked_by: OWNER.id,
      lead: null,
      area: "areas:1",
      due: "2027-01-22",
    });
    // A next one no calendar here reaches is refused in words.
    for (const every of [3_000_000, 99_999_999, 9_000_000_000]) {
      const far = did(s, OWNER, {
        do: "add",
        kind: "rounds",
        with: { name: "Far", due: "2027-01-15", every },
      });
      expect(decide(c, far, OWNER, [{ do: "move", id: "rounds:3", by: "finish" }])).toEqual({
        step: 0,
        no: "The next one would come after the year 9999. Make it come sooner.",
        rule: "type",
        field: "every",
      });
    }
  });

  it.effect("persists anchor_day and repeated across SqlSpaceStore transactions", () =>
    Effect.gen(function* () {
      const store = yield* makeSqlSpaceStore({ moment: () => Effect.succeed("2027-01-15T10:00") });
      const pub = yield* store.publish("org", {
        sources: [{ space: "chores", version: 1, body: REPEAT_SPACE }],
        over: 0,
        checkId: "c1",
        by: "rhea",
      });
      assert.isTrue(pub.ok);
      const r1 = yield* store.act("org", OWNER, {
        requestId: "g5-1",
        via: "test",
        commands: [
          {
            do: "add",
            kind: "chores",
            as: "jan",
            with: { name: "Rent", due: "2027-01-31", every: "month" },
          },
        ],
      });
      if (!("ok" in r1)) return assert.fail(JSON.stringify(r1));
      const janId = r1.wrote[0]!.id;
      const r2 = yield* store.act("org", OWNER, {
        requestId: "g5-2",
        via: "test",
        commands: [{ do: "move", id: janId, by: "finish" }],
      });
      if (!("ok" in r2)) return assert.fail(JSON.stringify(r2));
      const febId = r2.wrote.find((w) => w.id !== janId)!.id;
      const feb = yield* store.record("org", OWNER, febId);
      assert.strictEqual(feb?.cells.due, "2027-02-28");
      const r3 = yield* store.act("org", OWNER, {
        requestId: "g5-3",
        via: "test",
        commands: [{ do: "move", id: febId, by: "finish" }],
      });
      if (!("ok" in r3)) return assert.fail(JSON.stringify(r3));
      const marId = r3.wrote.find((w) => w.id !== febId)!.id;
      const mar = yield* store.record("org", OWNER, marId);
      assert.strictEqual(mar?.cells.due, "2027-03-31");
      // Reopening jan and finishing again does not spawn a fourth chore.
      const r4 = yield* store.act("org", OWNER, {
        requestId: "g5-4",
        via: "test",
        commands: [
          { do: "move", id: janId, by: "reopen" },
          { do: "move", id: janId, by: "finish" },
        ],
      });
      if (!("ok" in r4)) return assert.fail(JSON.stringify(r4));
      assert.strictEqual(r4.wrote.length, 1);
    }).pipe(Effect.provide(makeMigratedSqliteLayer())),
  );
});

const ORDINARY_SAME_SPACE = `space: dir
name: Directory
kinds:
  orgs:
    title: name
    words: { one: Org, many: Orgs }
    fields:
      name: { type: text, need: true }
      private: { type: choice, of: ["yes", "no"], start: "'no'" }
    stages: { active: {}, closed: {} }
    moves:
      close: { from: [active], to: closed }
    same: { fields: [name], where: "stage = 'active'", say: "There is already an active org with this name." }
    done: "stage = 'closed'"
roles:
  staff:
    orgs: { see: "private = 'no'", show: [name, stage], do: [add] }
screens:
  home:
    all: { list: orgs, show: [name, stage] }
examples:
  - say: A duplicate active org asks instead of refusing, confirming adds it, and a closed one doesn't ask.
    today: 2026-12-22
    me: rhea
    steps:
      - { add: orgs, as: a, with: { name: Orbit } }
      - { ask: { add: orgs, with: { name: Orbit } } }
      - { add: orgs, as: b, with: { name: Orbit }, notSameAs: [a] }
      - { move: a, by: close }
      - { move: b, by: close }
      - { add: orgs, as: c, with: { name: Orbit } }
`;

describe("G6: same asks instead of refusing on ordinary kinds", () => {
  it("asks on visible duplicate, skips hidden records, passes parity and checker", () => {
    const { c, problems } = compileSources([{ space: "dir", body: ORDINARY_SAME_SPACE }]);
    expect(problems).toEqual([]);
    expect(playExamples(c)).toEqual([]);

    const s0 = empty(c, TODAY);
    const a1 = decide(c, s0, OWNER, [
      { do: "add", kind: "orgs", as: "secret", with: { name: "Vault", private: "yes" } },
      { do: "add", kind: "orgs", as: "pub", with: { name: "Orbit" } },
    ]);
    if (!("ok" in a1)) throw new Error(JSON.stringify(a1));
    const staff: Who = { id: "zoya", owner: false, roles: ["staff"] };
    // Duplicate of hidden org never asks (never leaks hidden record).
    const hiddenTry = decide(c, a1.state, staff, [
      { do: "add", kind: "orgs", with: { name: "Vault" } },
    ]);
    expect("ok" in hiddenTry).toBe(true);
    // Duplicate of visible org asks, then confirming with notSameAs succeeds.
    const dup = decide(c, a1.state, staff, [{ do: "add", kind: "orgs", with: { name: "Orbit" } }]);
    if (!("ask" in dup)) throw new Error(JSON.stringify(dup));
    expect(dup.ask).toEqual([a1.names.pub]);
    const confirmed = decide(c, a1.state, staff, [
      { do: "add", kind: "orgs", with: { name: "Orbit" }, notSameAs: dup.ask },
    ]);
    expect("ok" in confirmed).toBe(true);
    expect(parity(c, [a1.state]).differ).toBeUndefined();
    const report = check(c.def);
    expect(report.found).toEqual([]);
    expect(report.exercised.alike).toBeGreaterThan(0);
  });

  it.effect("asks and accepts notSameAs in SqlSpaceStore", () =>
    Effect.gen(function* () {
      const store = yield* makeSqlSpaceStore({ moment: () => Effect.succeed("2026-12-22T10:00") });
      const pub = yield* store.publish("org", {
        sources: [{ space: "dir", version: 1, body: ORDINARY_SAME_SPACE }],
        over: 0,
        checkId: "c1",
        by: "rhea",
      });
      assert.isTrue(pub.ok);
      const r1 = yield* store.act("org", OWNER, {
        requestId: "g6-1",
        via: "test",
        commands: [{ do: "add", kind: "orgs", with: { name: "Orbit" } }],
      });
      if (!("ok" in r1)) return assert.fail(JSON.stringify(r1));
      const id = r1.wrote[0]!.id;
      const r2 = yield* store.act("org", OWNER, {
        requestId: "g6-2",
        via: "test",
        commands: [{ do: "add", kind: "orgs", with: { name: "Orbit" } }],
      });
      if (!("ask" in r2)) return assert.fail(JSON.stringify(r2));
      assert.deepStrictEqual(r2.ask, [id]);
      const r3 = yield* store.act("org", OWNER, {
        requestId: "g6-3",
        via: "test",
        commands: [{ do: "add", kind: "orgs", with: { name: "Orbit" }, notSameAs: [id] }],
      });
      assert.isTrue("ok" in r3);
    }).pipe(Effect.provide(makeMigratedSqliteLayer())),
  );
});

const SPLIT_FIGURE_SPACE = `space: sales
name: Sales
kinds:
  accounts:
    title: name
    words: { one: Account, many: Accounts }
    fields:
      name: { type: text, need: true }
      private: { type: choice, of: ["yes", "no"], start: "'no'" }
  tickets:
    title: subject
    words: { one: Ticket, many: Tickets }
    fields:
      subject: { type: text, need: true }
      account: { type: link, to: accounts }
      topic: { type: choice, of: [price, timing, scope], need: true }
      owner: { type: person, need: true, start: "me" }
      amount: { type: money, need: true }
      secret_tag: { type: text }
    stages: { open: {}, closed: {} }
    moves:
      close: { from: [open], to: closed }
    values:
      on_price: { is: "if(topic = 'price', topic, '')", words: On price }
    done: "stage = 'closed'"
figures:
  total_amount: "sum(tickets.amount)"
  open_count: "count(tickets where stage = 'open')"
roles:
  rep:
    accounts: { see: "private = 'no'", show: [name] }
    tickets: { see: all, show: [subject, account, topic, owner, amount, stage, on_price] }
screens:
  home:
    by_topic: { figures: ["total_amount by topic", "open_count by owner", "open_count by account", "open_count by stage", "open_count by on_price"], as: bars }
    list: { list: tickets, show: [subject, topic, amount, stage] }
examples:
  - say: Figures split by choice, person, and stage.
    today: 2026-12-22
    me: rhea
    steps:
      - { add: accounts, as: acme, with: { name: Acme } }
      - { add: tickets, as: t1, with: { subject: One, account: acme, topic: price, owner: zoya, amount: 100 } }
      - { add: tickets, as: t2, with: { subject: Two, account: acme, topic: price, owner: rhea, amount: 250 } }
      - { add: tickets, as: t3, with: { subject: Three, topic: timing, owner: zoya, amount: 50 } }
      - { move: t3, by: close }
      - {
          expect:
            {
              "total_amount by topic": { price: 350, timing: 50 },
              "open_count by owner": { rhea: 1, zoya: 1 },
              "open_count by stage": { open: 2 },
              "open_count by on_price": { price: 2 },
            },
        }
`;

describe("G10: figure split by any field", () => {
  it("matches memory and SQL for owner and roles, masks hidden links, and passes checker", () => {
    const { c, problems } = compileSources([{ space: "sales", body: SPLIT_FIGURE_SPACE }]);
    expect(problems).toEqual([]);
    expect(playExamples(c)).toEqual([]);

    const s0 = empty(c, TODAY);
    const a1 = decide(c, s0, OWNER, [
      { do: "add", kind: "accounts", as: "pub", with: { name: "Acme" } },
      { do: "add", kind: "accounts", as: "sec", with: { name: "Secret", private: "yes" } },
      {
        do: "add",
        kind: "tickets",
        with: { subject: "T1", account: "$pub", topic: "price", owner: "zoya", amount: 10000 },
      },
      {
        do: "add",
        kind: "tickets",
        with: { subject: "T2", account: "$sec", topic: "timing", owner: "rhea", amount: 20000 },
      },
    ]);
    if (!("ok" in a1)) throw new Error(JSON.stringify(a1));
    // Parity verifies owner and `rep` role agree across all screen figure splits, including hidden link masking!
    expect(parity(c, [a1.state]).differ).toBeUndefined();
    expect(check(c.def).found).toEqual([]);
  });

  it.effect(
    "returns split parts in SqlSpaceStore and hides restricted split fields from roles",
    () =>
      Effect.gen(function* () {
        const store = yield* makeSqlSpaceStore({
          moment: () => Effect.succeed("2026-12-22T10:00"),
        });
        const pub = yield* store.publish("org", {
          sources: [{ space: "sales", version: 1, body: SPLIT_FIGURE_SPACE }],
          over: 0,
          checkId: "c1",
          by: "rhea",
        });
        assert.isTrue(pub.ok);
        const added = yield* store.act("org", OWNER, {
          requestId: "g10-1",
          via: "test",
          commands: [
            { do: "add", kind: "accounts", as: "pub", with: { name: "Acme" } },
            { do: "add", kind: "accounts", as: "sec", with: { name: "Secret", private: "yes" } },
            {
              do: "add",
              kind: "tickets",
              with: {
                subject: "T1",
                account: "$pub",
                topic: "price",
                owner: "zoya",
                amount: 10000,
                secret_tag: "vip",
              },
            },
            {
              do: "add",
              kind: "tickets",
              with: {
                subject: "T2",
                account: "$sec",
                topic: "price",
                owner: "rhea",
                amount: 25000,
                secret_tag: "vip",
              },
            },
            {
              do: "add",
              kind: "tickets",
              with: { subject: "T3", topic: "timing", owner: "zoya", amount: 5000 },
            },
          ],
        });
        if (!("ok" in added)) return assert.fail(JSON.stringify(added));
        const byTopic = yield* store.figure("org", OWNER, {
          name: "sales__total_amount",
          by: "topic",
        });
        assert.deepStrictEqual(byTopic, {
          value: 40000,
          parts: [
            { key: "price", value: 35000 },
            { key: "timing", value: 5000 },
          ],
        });
        // What a formula calls '' is none, so no part goes by that name.
        const onPrice = yield* store.figure("org", OWNER, {
          name: "sales__open_count",
          by: "on_price",
        });
        assert.deepStrictEqual(onPrice, { value: 3, parts: [{ key: "price", value: 2 }] });
        const rep: Who = { id: "zoya", owner: false, roles: ["rep"] };
        // Role cannot split by a field it cannot read (`secret_tag`).
        const denied = yield* store.figure("org", rep, {
          name: "sales__open_count",
          by: "secret_tag",
        });
        assert.strictEqual(denied, undefined);
        // Role splitting by `account` does not see the hidden account's id as a bucket.
        const byAccount = yield* store.figure("org", rep, {
          name: "sales__open_count",
          by: "account",
        });
        assert.strictEqual(byAccount?.parts?.length, 1);
        assert.strictEqual(byAccount?.parts?.[0]?.value, 1);
      }).pipe(Effect.provide(makeMigratedSqliteLayer())),
  );
});

const TAKES_OVER_SPACE = `space: desk
name: Desk
kinds:
  teams:
    title: name
    words: { one: Team, many: Teams }
    fields:
      name: { type: text, need: true }
  seats:
    title: holder
    words: { one: Seat, many: Seats }
    fields:
      team: { type: link, to: teams, need: true }
      holder: { type: text, need: true }
      primary: { type: choice, of: ["yes", "no"], start: "'no'" }
      private: { type: choice, of: ["yes", "no"], start: "'no'" }
    stages: { active: {}, locked: { locks: true } }
    moves:
      freeze: { from: [active], to: locked }
    unique:
      {
        fields: [team],
        where: "primary = 'yes' and stage = 'active'",
        say: "This team already has a primary seat.",
        takes_over: { primary: "'no'" },
      }
    done: "stage = 'locked'"
roles:
  manager:
    teams: { see: all, show: all }
    seats: { see: "private = 'no'", show: [team, holder, primary, stage], do: [add, edit] }
  viewer:
    teams: { see: all, show: all }
    seats: { see: "private = 'no'", show: [team, holder, primary, stage], do: [add] }
screens:
  home:
    list: { list: seats, show: [team, holder, primary, stage] }
examples:
  - say: A new primary seat takes over from the previous holder on the same team.
    today: 2026-12-22
    me: rhea
    steps:
      - { add: teams, as: eng, with: { name: Eng } }
      - { add: seats, as: ana, with: { team: eng, holder: Ana, primary: "yes" } }
      - { add: seats, as: ben, with: { team: eng, holder: Ben, primary: "yes" } }
      - { expect: { ana.primary: "no", ben.primary: "yes" } }
      - { edit: ana, with: { primary: "yes" } }
      - { expect: { ana.primary: "yes", ben.primary: "no" } }
`;

describe("G9: unique.takes_over", () => {
  it("clears previous holder, protects hidden clashes and edit permissions, and passes parity + checker", () => {
    const { c, problems } = compileSources([{ space: "desk", body: TAKES_OVER_SPACE }]);
    expect(problems).toEqual([]);
    expect(playExamples(c)).toEqual([]);

    const s0 = empty(c, TODAY);
    const a1 = decide(c, s0, OWNER, [
      { do: "add", kind: "teams", as: "t", with: { name: "Ops" } },
      {
        do: "add",
        kind: "seats",
        as: "secret",
        with: { team: "$t", holder: "Hidden", primary: "yes", private: "yes" },
      },
    ]);
    if (!("ok" in a1)) throw new Error(JSON.stringify(a1));
    const manager: Who = { id: "zoya", owner: false, roles: ["manager"] };
    // Hidden holder cannot be silently taken over by non-owner; gets plain hidden refusal.
    const hiddenTry = decide(c, a1.state, manager, [
      { do: "add", kind: "seats", with: { team: a1.names.t!, holder: "Ben", primary: "yes" } },
    ]);
    expect("no" in hiddenTry && hiddenTry.rule === "hidden").toBe(true);
    // Role without edit permission cannot take over even a visible holder.
    const a2 = decide(c, a1.state, OWNER, [
      {
        do: "add",
        kind: "seats",
        as: "pub",
        with: { team: a1.names.t!, holder: "Ana", primary: "yes" },
      },
    ]);
    if (!("ok" in a2)) throw new Error(JSON.stringify(a2));
    const viewer: Who = { id: "dev", owner: false, roles: ["viewer"] };
    const noEdit = decide(c, a2.state, viewer, [
      { do: "add", kind: "seats", with: { team: a1.names.t!, holder: "Carl", primary: "yes" } },
    ]);
    expect("no" in noEdit && noEdit.rule === "role").toBe(true);
    // Manager with edit permission CAN take over visible holder Ana.
    const okTake = decide(c, a2.state, manager, [
      {
        do: "add",
        kind: "seats",
        as: "carl",
        with: { team: a1.names.t!, holder: "Carl", primary: "yes" },
      },
    ]);
    if (!("ok" in okTake)) throw new Error(JSON.stringify(okTake));
    expect(okTake.state.by.seats!.find((r) => r.id === a2.names.pub)!.f.primary).toBe("no");
    expect(okTake.state.by.seats!.find((r) => r.id === okTake.names.carl)!.f.primary).toBe("yes");
    expect(parity(c, [a2.state, okTake.state]).differ).toBeUndefined();
    // Two in one save: the last one asked for keeps the place, and it is never left empty.
    const seat = (holder: string) => ({
      do: "add" as const,
      kind: "seats",
      with: { team: a1.names.t!, holder, primary: "yes" },
    });
    const both = decide(c, a2.state, OWNER, [seat("Dev"), seat("Eli")]);
    if (!("ok" in both)) throw new Error(JSON.stringify(both));
    expect(
      both.state.by.seats!.filter((r) => r.f.primary === "yes" && r.f.private === "no"),
    ).toMatchObject([{ f: { holder: "Eli" } }]);
    expect(check(c.def).found).toEqual([]);
  });

  it.effect("persists both the new holder and cleared previous holder in SqlSpaceStore", () =>
    Effect.gen(function* () {
      const store = yield* makeSqlSpaceStore({ moment: () => Effect.succeed("2026-12-22T10:00") });
      const pub = yield* store.publish("org", {
        sources: [{ space: "desk", version: 1, body: TAKES_OVER_SPACE }],
        over: 0,
        checkId: "c1",
        by: "rhea",
      });
      assert.isTrue(pub.ok);
      const r1 = yield* store.act("org", OWNER, {
        requestId: "g9-1",
        via: "test",
        commands: [
          { do: "add", kind: "teams", as: "t", with: { name: "Eng" } },
          {
            do: "add",
            kind: "seats",
            as: "ana",
            with: { team: "$t", holder: "Ana", primary: "yes" },
          },
        ],
      });
      if (!("ok" in r1)) return assert.fail(JSON.stringify(r1));
      const teamId = r1.wrote[0]!.id;
      const anaId = r1.wrote[1]!.id;
      const r2 = yield* store.act("org", OWNER, {
        requestId: "g9-2",
        via: "test",
        commands: [
          { do: "add", kind: "seats", with: { team: teamId, holder: "Ben", primary: "yes" } },
        ],
      });
      if (!("ok" in r2)) return assert.fail(JSON.stringify(r2));
      const benId = r2.wrote.find((w) => w.id !== anaId)!.id;
      const ana = yield* store.record("org", OWNER, anaId);
      const ben = yield* store.record("org", OWNER, benId);
      assert.strictEqual(ana?.cells.primary, "no");
      assert.strictEqual(ben?.cells.primary, "yes");
    }).pipe(Effect.provide(makeMigratedSqliteLayer())),
  );
});

it("rejects a date alone as a repeat schedule but can still read a published version", () => {
  const body = REPEAT_SPACE.replace(/repeats: .+/, "repeats: due");
  const old = { space: "chores", version: 1, body };
  const [problem] = compileSources([old]).problems;
  expect(problem?.place).toBe("kinds.chores.repeats");
  expect(problem?.message).toContain("every");
  const running = compileSources([old], true);
  expect(running.problems).toEqual([]);
  expect(running.c.unruled).toBeFalsy();
  expect(running.c.kinds.chores?.repeat?.every).toBeUndefined();
  expect(compileSources([old], false, [old]).problems).toEqual([]);
  expect(compileSources([{ ...old, body: REPEAT_SPACE }], false, [old]).problems).toEqual([]);
});
