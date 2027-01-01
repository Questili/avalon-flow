// oxlint-disable-next-line effecttsgo/node-builtin-import -- Fixtures are read while tests are being listed.
import * as NodeFS from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import { access } from "./access.ts";
import { roleGlance, roleGlances } from "./build/roleGlance.ts";
import { leastOf, usualRole, withoutTwins } from "./build/grants.ts";
import { roleSays } from "./build/roleWords.ts";
import { check, QUICK } from "./check.ts";
import { closedNotes } from "./checker/closedNotes.ts";
import { fullCheck } from "./checker/full.ts";
import { roleGaps } from "./checker/roleGaps.ts";
import { roleNotes } from "./checker/roleNotes.ts";
import { trapsIn } from "./checker/traps.ts";
import { proveRole } from "./checker/roleProof.ts";
import { compileSources } from "./company.ts";
import {
  addDate,
  checksOf,
  decide,
  decideInTurns,
  empty,
  PLAIN,
  put,
  run,
  cx,
  view,
  type Answer,
  type Rec,
  type State,
  type Who,
} from "./engine.ts";
import { playExamples } from "./examples.ts";
import { rightsOf } from "./service/rights.ts";
import { fitting } from "./service/shapes.ts";
import { compile, type C, type Def } from "./lang.ts";
import { anyDefinition } from "./fixtures/anyDefinition.ts";
import { itselfSays } from "./build/can.ts";
import { asMet } from "./asleep.ts";
import { defsOf } from "./build/whole.ts";
import { BILLS, SALON, STUDIO } from "./fixtures/firstMonths.ts";
import { LEAVE } from "./fixtures/leave.ts";
import { parity, randomly } from "./parity.ts";
import { heldIn, offeredIn, withAlso, withHeldRoles } from "./roles.ts";
import { holding, recIn, withRec } from "./recList.ts";
import { eyes, fieldFor, seer } from "./sight.ts";
import { takesNotes } from "./takes.ts";
import type { Cmd, Raw } from "./types.ts";
import { yaml } from "./yaml.ts";

const HERE = import.meta.dirname;
const starter = (space: string) => ({
  space,
  body: NodeFS.readFileSync(`${HERE}/starters/${space}.yaml`, "utf8"),
});
const owner: Who = { id: "rhea", owner: true, roles: [] };
const person = (...roles: string[]): Who => ({ id: "zoya", owner: false, roles });
const TODAY = "2026-12-22";

const company = (...bodies: string[]): C => {
  const { c, problems } = compileSources(
    bodies.map((body) => ({ space: /space: (\w+)/.exec(body)![1]!, body })),
  );
  expect(problems.map((p) => `${p.place}: ${p.message}`)).toEqual([]);
  return c;
};
const said = (...bodies: string[]) =>
  compileSources(bodies.map((body) => ({ space: /space: (\w+)/.exec(body)![1]!, body })))
    .problems.map((p) => `${p.place}: ${p.message}`)
    .join("\n");
const add = (kind: string, given: Record<string, unknown>, as?: string): Cmd => ({
  do: "add",
  kind,
  with: given,
  ...(as ? { as } : {}),
});
const saved = (a: Answer): State => {
  if (!("ok" in a)) throw new Error(JSON.stringify(a));
  return a.state;
};
const world = (c: C, cmds: Cmd[], today = TODAY) => saved(decide(c, empty(c, today), owner, cmds));
const value = (c: C, s: State, id: string, name: string, me = "rhea") => {
  const kind = id.split(":")[0]!;
  const n = c.kinds[kind]!.values[name]!.node;
  return run(
    cx(c, s, me),
    n,
    s.by[kind]!.find((r) => r.id === id),
  );
};

const starters = NodeFS.readdirSync(`${HERE}/starters`)
  .filter((f) => f.endsWith(".yaml"))
  .map((f) => f.slice(0, -".yaml".length));
it("stops on the way through a long request, and decides the same", () => {
  const { c } = compileSources(starters.map(starter));
  const cmds = Array.from({ length: 300 }, (_, at) => add("clients", { name: `Client ${at}` }));
  const deciding = decideInTurns(c, empty(c, TODAY), owner, cmds);
  let stops = 0;
  let step = deciding.next();
  for (; !step.done; step = deciding.next()) stops += 1;
  expect(stops).toBeGreaterThan(5);
  expect(step.value).toEqual(decide(c, empty(c, TODAY), owner, cmds));
});
describe("the shipped Spaces as one company", () => {
  const { c, problems } = compileSources(starters.map(starter));
  it("includes the four that run the work and plans", () => {
    expect(starters).toEqual(
      expect.arrayContaining(["clients", "deals", "plans", "projects", "tasks"]),
    );
  });
  it("compiles and plays every story", () => {
    expect(problems.map((p) => `${p.place}: ${p.message}`)).toEqual([]);
    expect(playExamples(c)).toEqual([]);
    expect(c.def.examples!.length).toBeGreaterThanOrEqual(12);
  });
  it("shows each person what today's app shows them", () => {
    expect(access(c).wrong).toEqual([]);
  });
  it("says which Space is missing when one is left out", () => {
    expect(compileSources([starter("tasks")]).problems[0]!.message).toContain("projects");
  });
});

it.each(NodeFS.readdirSync(`${HERE}/fixtures`).filter((f) => f.endsWith(".json")))(
  "%s plays its own story",
  (file) => {
    const def = JSON.parse(NodeFS.readFileSync(`${HERE}/fixtures/${file}`, "utf8")) as Def;
    const { c, problems } = compile(def);
    expect(problems).toEqual([]);
    expect(playExamples(c)).toEqual([]);
  },
);

describe("what the app files by itself", () => {
  const costs = (space: string, name: string, takes: string) => `space: ${space}
name: ${name}
kinds:
  ${space}_bills:
    title: heading
    fields:
      heading: { type: text, need: true }
      total: { type: money }
      on: { type: date }
      bucket: { type: choice, of: [lab, rent] }
    stages: { open: {}, cancelled: {} }
    moves: { cancel: { from: [open], to: cancelled } }
    done: "stage = 'cancelled'"
    takes: { ${takes} }
  ${space}_paid:
    posted: true
    title: at
    fields:
      bill: { type: link, to: ${space}_bills, need: true }
      instead_of: { type: link, to: ${space}_bills }
      sum: { type: money }
      at: { type: date }
  ${space}_talks:
    posted: true
    title: at
    fields:
      bill: { type: link, to: ${space}_bills }
      other: { type: link, to: ${space}_bills }
      sum: { type: money }
      at: { type: date }
`;
  const saysOf = (...bodies: ReadonlyArray<string>) =>
    compileSources(
      bodies.map((body) => ({ space: /^space: (.*)$/m.exec(body)![1]!, version: 1, body })),
    ).problems.map((one) => `${one.place}: ${one.message}`);
  const good =
    "bills: { amount: total, day: on, from: heading, category: bucket, void_move: cancel }";

  it("goes to one place, and only into fields that can hold it", () => {
    expect(saysOf(costs("clinic", "Clinic", good))).toEqual([]);
    expect(saysOf(costs("clinic", "Clinic", good), costs("annex", "Annex", good))).toEqual([
      "kinds.annex_bills.takes.bills: Only one place can take new bills. Clinic (clinic_bills) and Annex (annex_bills) both do, so take it out of one.",
    ]);
    expect(
      saysOf(
        costs(
          "clinic",
          "Clinic",
          "bills: { amount: heading, day: nowhere, shade: total, void_move: burn }",
        ),
      ),
    ).toEqual([
      "kinds.clinic_bills.takes.bills: Say which field holds from.",
      `kinds.clinic_bills.takes.bills.amount: "heading" can't hold this. It needs an amount.`,
      `kinds.clinic_bills.takes.bills.day: clinic_bills has no field "nowhere".`,
      `kinds.clinic_bills.takes.bills.shade: "shade" isn't part of new bills.`,
      `kinds.clinic_bills.takes.bills.void_move: clinic_bills has no move "burn".`,
    ]);
    const paidBy = (kind: string) =>
      saysOf(costs("clinic", "Clinic", good.replace("void_move", `payment: ${kind}, void_move`)));
    expect(paidBy("clinic_paid")).toEqual([]);
    expect(paidBy("clinic_pay")).toEqual([
      `kinds.clinic_bills.takes.bills.payment: There is no kind "clinic_pay".`,
    ]);
    expect(paidBy("clinic_talks")).toEqual([
      `kinds.clinic_bills.takes.bills.payment: "clinic_talks" can't hold a payment. It needs one link to clinic_bills, one amount and one date. If it has more of one, mark the right one \`need\`.`,
    ]);
    expect(saysOf(costs("clinic", "Clinic", "faxes: { to: heading }"))).toEqual([
      `kinds.clinic_bills.takes.faxes: The app has nothing called "faxes" to put here.`,
    ]);
    expect(
      saysOf(costs("clinic", "Clinic", "sent_mail: { about: heading, how: bucket, how_is: fax }")),
    ).toEqual([
      `kinds.clinic_bills.takes.sent_mail.about: "heading" can't hold this. It needs a link.`,
      `kinds.clinic_bills.takes.sent_mail.how_is: bucket has no choice "fax".`,
    ]);
    expect(
      saysOf(costs("clinic", "Clinic", "received_mail: { from: heading, about: bucket }")),
    ).toEqual([
      `kinds.clinic_bills.takes.received_mail.about: "bucket" can't hold this. It needs a link.`,
    ]);
  });

  it("says when mail from an address a Space keeps would count as a stranger's", () => {
    const notes = (more: string) =>
      takesNotes(
        compileSources([
          {
            space: "care",
            body: `{space: care, name: Care, kinds: {patients: {fields: {name: {type: text}, mail: {type: text, as: email}${more}}}`,
          },
        ]).c,
      );
    expect(notes("}}")).toEqual([
      `Mail from an address in patients.mail counts as a stranger's. If those are people you deal with: {"set": {"kinds.patients.takes.received_mail": {"from": "mail"}}}, with "about" for the link it is about.`,
    ]);
    expect(notes("}, takes: {received_mail: {from: mail}}}")).toEqual([]);
    expect(notes(", number: {type: serial, pattern: 'P/{000}'}}}")).toEqual([]);
  });
});

const SHOP = `
space: shop
name: Shop
kinds:
  orders:
    words: { one: { en: Order, hi: ऑर्डर }, many: Orders }
    only_if:
      not_ahead: { say: Not for a day still to come., is: "day <= today" }
    fields:
      day: { type: date, start: today }
      note: { type: text }
      emails: { type: text, many: true, as: email }
      seller: { type: person, start: me }
      tax: { type: number, places: 1, start: "0" }
      secret: { type: number, places: 0, start: "7" }
    stages: { open: {}, sent: { locks: true } }
    moves:
      send:
        from: [open]
        to: sent
        only_if: { say: Too late to send., is: "days(day, today) <= 30" }
    values:
      net: "sum(items.amount)"
      total: "net + round(net * tax / 100)"
      share: "round(net / 3)"
      last_paid: "latest(payments.at)"
      first_paid: "earliest(payments.at)"
      quiet: "days(changed_at, today)"
      mine: "if(added_by = me and stage_since <= today, 'yes', 'no')"
      to_ana: "if(emails has 'ana@shop.test', 'yes', 'no')"
    rules:
      has_items: { say: Add an item first., is: "stage = 'open' or net > 0" }
      not_over: { say: That is more than the order., is: "paid <= total" }
    done: "stage = 'sent'"
    waits:
      ship: { on: seller, by: day, say: Send it }
      quiet: { on: added_by, while: "quiet > 14", say: Gone quiet }
  items:
    fields:
      order: { type: link, to: orders, part: true, need: true }
      qty: { type: number }
      each: { type: money }
    values:
      amount: "round(qty * each)"
  payments:
    posted: true
    fields:
      order: { type: link, to: orders, need: true }
      amount: { type: money }
      at: { type: date }
roles:
  seller:
    orders: { see: "seller = me", show: all, do: [add, edit, send] }
  clerk:
    orders: { see: all, show: [day, note, stage] }
figures:
  secrets: "sum(orders.secret)"
  days: "count(orders where not blank(day))"
`.replace(
  '      net: "sum(items.amount)"',
  '      net: "sum(items.amount)"\n      paid: "sum(payments.amount)"',
);

describe("the language", () => {
  const c = company(SHOP);
  const order = add("orders", { emails: ["ana@shop.test"], tax: 2.5, day: "2026-12-10" }, "o");
  const item = add("items", { order: "$o", qty: 1.15, each: 1000 });

  it("does sums exactly and rounds half away from zero", () => {
    const s = world(c, [order, item, add("items", { order: "$o", qty: 0.5, each: 1 })]);
    expect(value(c, s, "orders:1", "net")).toBe(1151);
    expect(value(c, s, "orders:1", "total")).toBe(1151 + 29);
    expect(value(c, s, "orders:1", "share")).toBe(384);
    // 1.005 * 100 is 100.49999999999999 in floats.
    const { c: exact } = compile({
      space: "n",
      name: "N",
      kinds: {
        n: {
          fields: { a: { type: "number", places: 3, signed: true } },
          values: { r: "round(a * 100)", h: "round(a / 2)", y: "round(a / 7 * 365)" },
        },
      },
    });
    const n = world(exact, [add("n", { a: 1.005 }), add("n", { a: -1.005 }), add("n", { a: 5 })]);
    expect([1, 2].map((i) => value(exact, n, `n:${i}`, "r"))).toEqual([101, -101]);
    expect(value(exact, n, "n:3", "h")).toBe(3);
    expect(value(exact, world(exact, [add("n", { a: 70000 })]), "n:1", "y")).toBe(3650000);
    expect(value(exact, world(exact, [add("n", { a: 100000 })]), "n:1", "y")).toBe(5214286);
    expect(decide(c, s, owner, [add("orders", { tax: 1.25 })])).toMatchObject({ field: "tax" });
  });
  it("reads who added a record, when, and the first and last linked day", () => {
    let s = world(c, [
      order,
      item,
      add("payments", { order: "$o", amount: 100, at: "2026-12-12" }),
      add("payments", { order: "$o", amount: 100, at: "2026-12-11" }),
      add("payments", { order: "$o", amount: 100 }),
    ]);
    expect(value(c, s, "orders:1", "first_paid")).toBe("2026-12-11");
    expect(value(c, s, "orders:1", "last_paid")).toBe("2026-12-12");
    expect(value(c, s, "orders:1", "to_ana")).toBe("yes");
    expect(value(c, s, "orders:1", "mine")).toBe("yes");
    expect(value(c, s, "orders:1", "mine", "dev")).toBe("no");
    s = { ...s, today: "2027-01-10" };
    expect(value(c, s, "orders:1", "quiet")).toBe(19);
    expect(view(c, s, owner).waits.map((w) => [w.wait, w.who])).toEqual([
      ["ship", "rhea"],
      ["quiet", "rhea"],
    ]);
  });
  it("asks only_if once, at that step, and never lets a rule read today", () => {
    const early = decide(c, empty(c, TODAY), owner, [add("orders", { day: "2026-12-23" })]);
    expect(early).toMatchObject({ rule: "not_ahead", field: "day" });
    const s = { ...world(c, [order, item]), today: "2027-02-01" };
    expect(decide(c, s, owner, [{ do: "move", id: "orders:1", by: "send" }])).toMatchObject({
      no: "Too late to send.",
    });
    expect(
      decide(c, s, owner, [{ do: "edit", id: "orders:1", with: { note: "x" } }]),
    ).toHaveProperty("ok");
    expect(
      said(SHOP.replace("rules:", 'rules:\n      soon: { say: No., is: "quiet < 5" }')),
    ).toContain("can't read today");
  });
  it("checks how text is meant, and what a word may be", () => {
    const bad = decide(c, empty(c, TODAY), owner, [add("orders", { emails: ["ana"] })]);
    expect(bad).toMatchObject({ field: "emails", no: "This needs an email address." });
    expect(said(SHOP.replace("as: email", "as: fax"))).toContain('"fax"');
    expect(said(SHOP.replace("many: Orders", "lots: Orders"))).toContain('"lots"');
  });
  it("supports dated sums, this., currency comparisons, first/last and grouped sums with SQL parity", () => {
    const def = `
space: sums
name: Sums
kinds:
  budgets:
    title: category
    currency: own
    fields:
      category: { type: choice, of: [travel, meals], need: true }
      month: { type: date, need: true }
      month_ends: { type: date, need: true }
      limit: { type: money, need: true }
    values:
      spent: "sum(bills.amount on paid_on from this.month to this.month_ends where category = this.category and currency = this.currency)"
      level: "if(spent >= limit, 'over', 'ok')"
  bills:
    currency: own
    fields:
      category: { type: choice, of: [travel, meals], need: true }
      paid_on: { type: date }
      amount: { type: money, need: true }
      advance: { type: link, to: advances }
      secret: { type: choice, of: ["yes", "no"], start: "'no'" }
    rules:
      whole_advance:
        say: "Use the whole advance in the same currency."
        is: "blank(advance) or (currency = advance.currency and amount = advance.amount)"
  advances:
    posted: true
    currency: own
    fields:
      amount: { type: money, need: true }
  invoices:
    title: what
    currency: own
    fields:
      what: { type: text, need: true }
    values:
      net: "sum(lines.amount)"
      tax_by_rate: "sum(lines.amount by tax_rate as round(amount * tax_rate / 100))"
      half_tax: "sum(lines.amount by tax_rate as round(amount * tax_rate / 200))"
      parts: "sum(lines.amount by tax_rate, qty as round(amount * qty / 100))"
  lines:
    currency: invoice
    fields:
      invoice: { type: link, to: invoices, need: true, part: true }
      qty: { type: number, need: true, start: "1" }
      rate: { type: money, need: true }
      tax_rate: { type: number, unit: "%", start: "0" }
    values:
      amount: "round(qty * rate)"
  numbers:
    title: name
    fields:
      name: { type: text, need: true }
    values:
      now: "last(readings.value on at)"
      first_seen: "first(readings.value on at)"
  readings:
    posted: true
    fields:
      number: { type: link, to: numbers, need: true }
      at: { type: date, time: true }
      value: { type: number, signed: true }
      secret: { type: choice, of: ["yes", "no"], start: "'no'" }
figures:
  last_week: "sum(bills.amount on paid_on from today - 7 to today)"
  newest_reading: "last(readings.value on at)"
roles:
  staff:
    budgets: { see: all, show: all }
    bills: { see: "secret = 'no'", show: all }
    advances: { see: all, show: all }
    invoices: { see: all, show: all }
    numbers: { see: all, show: all }
    readings: { see: "secret = 'no'", show: all }
screens:
  home:
    now: { figures: [last_week, newest_reading] }
    b: { list: budgets, show: [category, spent, level] }
    i: { list: invoices, show: [what, net, tax_by_rate, half_tax] }
    n: { list: numbers, show: [name, now, first_seen] }
`;
    const c2 = company(def);
    let s = empty(c2, TODAY);
    const states: State[] = [s];
    const putOne = (kind: string, w: Record<string, unknown>) => {
      s = saved(decide(c2, s, owner, [add(kind, w)]));
      states.push(s);
      return s.by[kind]!.at(-1)!.id;
    };
    putOne("budgets", {
      category: "travel",
      month: "2026-12-01",
      month_ends: "2026-12-31",
      limit: 1000000,
    });
    const aUsd = putOne("advances", { currency: "USD", amount: 10000 });
    const aInr = putOne("advances", { amount: 500000 });
    expect(
      decide(c2, s, owner, [
        add("bills", { category: "travel", paid_on: "2026-12-10", amount: 10000, advance: aUsd }),
      ]),
    ).toMatchObject({ rule: "whole_advance" });
    putOne("bills", { category: "travel", paid_on: "2026-12-10", amount: 500000, advance: aInr });
    putOne("bills", {
      category: "travel",
      currency: "USD",
      paid_on: "2026-12-15",
      amount: 10000,
      advance: aUsd,
    });
    putOne("bills", {
      category: "travel",
      paid_on: "2026-12-20",
      amount: 600000,
      secret: "yes",
    });
    const inv = putOne("invoices", { what: "Mixed rates" });
    for (const rate of [3335, 3335, 3335]) putOne("lines", { invoice: inv, rate, tax_rate: 5 });
    putOne("lines", { invoice: inv, rate: 10000, tax_rate: 18 });
    expect(value(c2, s, inv, "net")).toBe(20005);
    expect(value(c2, s, inv, "tax_by_rate")).toBe(2300);
    expect(value(c2, s, inv, "half_tax")).toBe(1150);
    putOne("lines", { invoice: inv, rate: 1000, qty: 2, tax_rate: 5 });
    expect(value(c2, s, inv, "parts")).toBe(240);
    expect(said(def.replace("by tax_rate, qty", "by tax_rate, tax_rate"))).toContain(
      "different fields",
    );
    const num = putOne("numbers", { name: "Followers" });
    putOne("readings", { number: num, at: "2026-12-10T10:00", value: 1200 });
    putOne("readings", { number: num, at: "2026-12-03T10:00", value: 900 });
    putOne("readings", { number: num, at: "2026-12-10T10:00", value: 1250, secret: "yes" });
    putOne("readings", { number: num, at: null, value: 9999 });
    expect(value(c2, s, num, "now")).toBe(1250);
    expect(value(c2, s, num, "first_seen")).toBe(900);
    expect(parity(c2, states).differ).toBeUndefined();

    // Teaching refusals for malformed uses of each new word.
    expect(
      said(
        def.replace(
          "on paid_on from this.month to this.month_ends",
          "from this.month to this.month_ends",
        ),
      ),
    ).toContain("needs `on`");
    expect(said(def.replace("to this.month_ends", ""))).toContain('Expected "to"');
    expect(said(def.replace("spent >= limit", "spent >= this.limit"))).toContain(
      'Write "limit" directly here',
    );
    expect(said(def.replace("currency = advance.currency and ", ""))).toContain("currency");
    expect(said(def.replace("last(readings.value on at)", "last(readings.value)"))).toContain(
      "needs `on`",
    );
    expect(
      said(def.replace("by tax_rate as round(amount * tax_rate / 100)", "by tax_rate")),
    ).toContain('Expected "as"');
  });
  it("never lets roleProof or the checker treat planted leaks in the new words as safe", () => {
    const leaks = [
      `
space: l1
name: L1
kinds:
  boxes:
    fields:
      starts: { type: date, need: true }
      ends: { type: date, need: true }
      tag: { type: choice, of: [a, b], need: true }
      filled: { type: number, places: 0, start: "count(notes on day from starts to ends where tag = this.tag)" }
  notes:
    fields:
      day: { type: date, need: true }
      tag: { type: choice, of: [a, b], need: true }
      secret: { type: choice, of: ["yes", "no"], start: "'no'" }
roles:
  viewer:
    boxes: { see: all, show: all, do: [add] }
    notes: { see: "secret = 'no'", show: all }
`,
      `
space: l4
name: L4
kinds:
  vaults:
    currency: own
    fields: { secret: { type: choice, of: ["yes", "no"], start: "'no'" } }
  slips:
    currency: vault
    fields:
      vault: { type: link, to: vaults, need: true }
      copied: { type: text }
    stages: { open: {}, done: {} }
    moves:
      finish: { from: [open], to: done, sets: { copied: "currency" } }
roles:
  viewer:
    vaults: { see: "secret = 'no'", show: all }
    slips: { see: all, show: all, do: [finish] }
`,
      `
space: l5
name: L5
kinds:
  boxes:
    fields:
      tag: { type: choice, of: [a, b], need: true }
      copied: { type: number, start: "last(readings.value on at where tag = this.tag)" }
  readings:
    fields:
      tag: { type: choice, of: [a, b], need: true }
      at: { type: date, need: true }
      value: { type: number, need: true }
      secret: { type: choice, of: ["yes", "no"], start: "'no'" }
roles:
  viewer:
    boxes: { see: all, show: all, do: [add] }
    readings: { see: "secret = 'no'", show: all }
`,
      `
space: l7
name: L7
kinds:
  boxes:
    fields:
      tag: { type: choice, of: [a, b], need: true }
      copied: { type: money, start: "sum(items.amount where tag = this.tag by rate as round(amount * rate / 100))" }
  items:
    fields:
      tag: { type: choice, of: [a, b], need: true }
      amount: { type: money, need: true }
      rate: { type: number, need: true }
      secret: { type: choice, of: ["yes", "no"], start: "'no'" }
roles:
  viewer:
    boxes: { see: all, show: all, do: [add] }
    items: { see: "secret = 'no'", show: all }
`,
    ];
    for (const src of leaks) {
      const def = yaml(src) as unknown as Def;
      const compiled = compile(def);
      expect(compiled.problems).toEqual([]);
      expect(
        proveRole(compiled.c, "viewer", checksOf(compiled.c).when).holes.length,
      ).toBeGreaterThan(0);
      expect(check(def, { limits: QUICK }).found.some((f) => f.law === "told")).toBe(true);
    }
  });
});

describe("what a Space does by itself", () => {
  const jobs = (automations: string, more = "") => `
space: jobs
name: Jobs
kinds:
  jobs:
    title: name
    fields:
      name: { type: text, need: true }
      holder: { type: person, need: true }
      due_on: { type: date }
      size: { type: number }
    stages: { open: {}, done: {} }
    moves: { finish: { from: [open], to: done } }
    done: stage = 'done'
    waits: { on: holder, by: due_on }
  lines:
    title: what
    fields:
      job: { type: link, to: jobs, part: true, need: true }
      what: { type: text }
figures: { size: sum(jobs.size) }
roles:
  crew: { jobs: { see: all } }
  mates: { jobs: { see: holder = me } }
  guests: {}
${more}
automations:
${automations}`;

  it("reads what to watch and whom to tell or ask", () => {
    const { automations } = company(
      jobs(`
  ready: { when: { moved: jobs, to: done }, tell: [me, crew, holder], say: Look at it. }
  chase: { when: { late: jobs, by: 10 }, agent: Draft a reminder., needs: [Mail] }
  soon: { when: { due: jobs, within: 7 }, tell: me }
  big: { when: { figure: size, above: 40 }, tell: [me, crew] }`),
    );
    expect(automations).toEqual([
      {
        name: "ready",
        space: "jobs",
        when: { on: "moved", kind: "jobs", to: "done" },
        does: { tell: ["me", "crew", "holder"], say: "Look at it." },
      },
      {
        name: "chase",
        space: "jobs",
        when: { on: "late", kind: "jobs", days: 10 },
        does: { agent: "Draft a reminder.", needs: ["mail"] },
      },
      {
        name: "soon",
        space: "jobs",
        when: { on: "late", kind: "jobs", days: -7 },
        does: { tell: ["me"] },
      },
      {
        name: "big",
        space: "jobs",
        when: { on: "figure", figure: "size", side: "above", limit: 40 },
        does: { tell: ["me", "crew"] },
      },
    ]);
  });

  it.each([
    [
      "{ when: { added: job }, tell: me }",
      'jobs: automations.a.when.added: This Space has no kind "job"',
    ],
    ["{ when: { added: lines }, tell: me }", "Watch jobs."],
    ["{ when: { moved: jobs, to: closed }, tell: me }", 'There is no stage "closed"'],
    ["{ when: { added: jobs, late: jobs }, tell: me }", "Say one thing to watch"],
    ["{ when: { added: jobs, by: 3 }, tell: me }", "`by` doesn't go with `added`"],
    ["{ when: { due: jobs }, tell: me }", "Say how many days before"],
    ["{ when: { late: lines }, tell: me }", "Nothing says when one of the lines is due"],
    ["{ when: { late: jobs }, tell: holder }", "already reminds whoever it waits on"],
    ["{ when: { figure: size }, tell: me }", "Say `above` or `below`"],
    ["{ when: { figure: size, above: 1, in: today }, tell: me }", "no date"],
    ["{ when: { figure: size, above: 1 }, tell: mates }", "can't open all the jobs"],
    ["{ when: { added: jobs }, tell: guests }", "guests can't open jobs"],
    ["{ when: { added: jobs }, tell: size }", '"size" on jobs is not a person'],
    ["{ when: { added: jobs }, tell: boss }", 'Nobody here is called "boss"'],
    ["{ when: { added: jobs }, tell: me, agent: Do it. }", "one of the two"],
    ["{ when: { added: jobs }, tell: me, needs: [mail] }", "Telling people needs no other app"],
  ])("says what is wrong with %s", (one, words) => {
    expect(said(jobs(`  a: ${one}`))).toContain(words);
  });

  it("watches a person field for whoever is newly in it", () => {
    const { automations } = company(
      jobs("  yours: { when: { given: jobs, to: holder }, tell: [holder, me] }"),
    );
    expect(automations).toEqual([
      {
        name: "yours",
        space: "jobs",
        when: { on: "given", kind: "jobs", field: "holder" },
        does: { tell: ["holder", "me"] },
      },
    ]);
  });
  it.each([
    ["{ when: { given: jobs }, tell: me }", "Say which person field it is given `to`"],
    ["{ when: { given: jobs, to: name }, tell: me }", '"name" on jobs is not a person'],
    ["{ when: { given: jobs, to: crew }, tell: me }", 'jobs have no person field "crew"'],
  ])("says what is wrong with %s", (one, words) => {
    expect(said(jobs(`  a: ${one}`))).toContain(words);
  });

  it("refuses two that would say the same thing twice, and more than anyone could follow", () => {
    expect(
      said(
        jobs("  a: { when: { added: jobs }, tell: me }\n  b: { when: { added: jobs }, tell: me }"),
      ),
    ).toContain('the same as "a"');
    const many = Array.from(
      { length: 21 },
      (_, n) => `  a${n}: { when: { late: jobs, by: ${n + 2} }, tell: me }`,
    );
    expect(said(jobs(many.join("\n")))).toContain("may have 20 automations, and this has 21");
  });
});

describe("waiting on a role", () => {
  const waits =
    'answer: { on: approver, while: "stage = \'asked\' and who != me", say: "Approve or refuse" }';
  const leave = (from: string, to: string) => {
    expect(LEAVE).toContain(from);
    return said(LEAVE.replace(from, to));
  };

  it("passes the whole check, waiting on whoever holds it but the asker", () => {
    const c = company(LEAVE);
    const s = world(c, [
      add("requests", { called: "Goa", who: "zoya", first_day: TODAY }),
      add("requests", { called: "Home", who: "dev", first_day: TODAY }),
    ]);
    const seenBy = (id: string, ...roles: string[]) =>
      view(c, s, { id, owner: false, roles }).waits.filter((w) => w.wait === "answer");
    expect(seenBy("dev", "approver").map((w) => [w.id, w.role])).toEqual([
      ["requests:1", "approver"],
    ]);
    expect(seenBy("asha", "approver")).toHaveLength(2);
    expect(
      fullCheck({
        sources: [{ space: "leave", version: 1, body: LEAVE }],
        before: [],
        depth: "full",
      }),
    ).toMatchObject({ result: "passed", problems: [] });
  });

  it("says on the card and beside the role who is asked", () => {
    const c = company(LEAVE);
    expect(itselfSays({ c, spaces: ["leave"], home: "INR" })).toEqual([
      "Reminds people of their requests the day before, that day and once late.",
      "Asks everyone with the role Approver about requests until one answers. If none can, asks the owners.",
      "Tells everyone with the role Approver when a request is added.",
      "Tells whoever is under “Person” when a request reaches Approved.",
      "Tells whoever is under “Person” when a request reaches Refused.",
    ]);
    expect(roleSays(withHeldRoles(c), "leave", "approver")).toMatchObject([
      { can: "Choose “Approve” and “Refuse”. Is asked about them until someone answers." },
    ]);
    expect(roleSays(withHeldRoles(c), "leave", "team")[0]!.can).not.toContain("asked");
  });

  it("says what would leave it waiting on nobody, or on someone who can do nothing", () => {
    expect(leave(waits, waits.replace("approver", "aprover"))).toContain(
      'Nobody here is called "aprover"',
    );
    expect(leave(waits, waits.replace("approver", "answer"))).toContain("must be one person");
    expect(leave("do: [approve, refuse]", "do: []")).toContain("approver can't do anything");
    expect(
      leave("see: all, show: all, do: [approve", "see: all, show: [called], do: [approve"),
    ).toContain("approver isn't shown");
    expect(leave(" and who != me", "")).toContain("Say in `while` who isn't asked");
    expect(leave(waits, waits.replace("on: approver", "on: who"))).toContain(
      "`me` in `while` is the person asked",
    );
    // A role with no `me` to leave anyone out is fine, and a field with a role's name is the field.
    expect(
      leave(waits, waits.replace("on: approver", "on: team").replace(" and who != me", "")),
    ).toBe("");
    const ship = company(SHOP).kinds.orders!.waits.find((wait) => wait.on === "seller");
    expect(ship?.who).toBeDefined();
  });
});

describe("one request", () => {
  const c = company(SHOP);
  it("saves all of it or nothing, and asks the rules once at the end", () => {
    const whole: Cmd[] = [
      add("orders", {}, "o"),
      add("payments", { order: "$o", amount: 500 }),
      add("items", { order: "$o", qty: 1, each: 500 }),
      { do: "move", id: "$o", by: "send" },
    ];
    const a = decide(c, empty(c, TODAY), owner, whole);
    expect(a).toMatchObject({ ok: true, names: { o: "orders:1" } });
    expect(decide(c, empty(c, TODAY), owner, whole.slice(0, 2))).toMatchObject({
      rule: "not_over",
      step: 1,
      field: "amount",
    });
    expect(
      decide(c, empty(c, TODAY), owner, [add("payments", { order: "$gone", amount: 1 })]),
    ).toMatchObject({ field: "order", step: 0 });
  });
  it("refuses a change made on an old copy", () => {
    const s = world(c, [add("orders", {}), { do: "edit", id: "orders:1", with: { note: "a" } }]);
    const late: Cmd = { do: "edit", id: "orders:1", rev: 1, with: { note: "b" } };
    expect(decide(c, s, owner, [late])).toMatchObject({ rule: "rev" });
    expect(decide(c, s, owner, [{ ...late, rev: 2 }])).toHaveProperty("ok");
  });
});

describe("several roles", () => {
  const c = company(SHOP);
  const s = world(c, [
    add("orders", { seller: "zoya", secret: 1 }),
    add("orders", { seller: "dev", secret: 100 }),
  ]);
  const both = person("clerk", "seller");
  it("never lends one role's records to another role's fields", () => {
    const v = view(c, s, both);
    expect(v.records.orders!.map((r) => r.secret)).toEqual([1, undefined]);
    expect(v.figures).toEqual({ shop__secrets: 1, shop__days: 2 });
    expect(view(c, s, person("clerk")).figures).toEqual({ shop__days: 2 });
  });
  it("gives each role's actions only on that role's records", () => {
    const edit = (id: string): Cmd => ({ do: "edit", id, with: { note: "x" } });
    expect(decide(c, s, both, [edit("orders:1")])).toHaveProperty("ok");
    expect(decide(c, s, both, [edit("orders:2")])).toMatchObject({ rule: "role" });
    expect(decide(c, s, both, [add("orders", { seller: "dev" })])).toMatchObject({ rule: "role" });
    expect(
      decide(c, s, person("seller"), [
        add("orders", {}, "o"),
        add("items", { order: "$o", qty: 1, each: 5 }),
      ]),
    ).toHaveProperty("ok");
  });
});

const DESK = `
space: desk
name: Desk
kinds:
  jobs:
    title: name
    words: { one: Job, many: Jobs }
    fields:
      name: { type: text, need: true }
      holder: { words: Looked after by, type: person }
      helpers: { type: person, many: true }
      size: { type: choice, of: [small, big] }
      due: { type: date }
      private: { words: Owners only, type: choice, of: ["yes", "no"], start: "'no'" }
      price: { type: money }
      cost: { type: money }
      code: { type: text }
      phone: { type: text }
      asked_by: { type: person }
    stages: { open: {}, done: {} }
    moves: { finish: { words: Mark done, from: [open], to: done } }
  notes:
    title: name
    follows: job
    fields: { name: { type: text, need: true }, job: { type: link, to: jobs } }
roles:
  team:
    also: [own_jobs]
    jobs: { see: "private = 'no' and (helpers has me or holder = me)", show: [name, holder, helpers, size, due], do: [add] }
    notes: { see: all }
  own_jobs:
    jobs: { see: "private = 'no' and holder = me", show: [name, size, due], do: [edit, finish] }
  planner:
    jobs: { see: "stage = 'open' and (blank(holder) or due <= today + 7 or size = 'big')", show: all, do: [edit] }
`;
describe("a role that brings another", () => {
  const def = yaml(DESK) as unknown as Def;
  const c = withHeldRoles(company(DESK));
  const team = { id: "zoya", owner: false, roles: withAlso(c, [heldIn("desk", "team")]) };
  const s = world(c, [
    add("jobs", { name: "Mine", holder: "zoya" }),
    add("jobs", { name: "Helped", holder: "dev", helpers: ["zoya"] }),
    add("jobs", { name: "Kept", holder: "zoya", private: "yes" }),
  ]);
  it("gives both, each on its own records, and only the one that brings is offered", () => {
    expect(team.roles).toEqual(["desk/team", "desk/own_jobs"]);
    expect(offeredIn(def)).toEqual(["team", "planner"]);
    const finish = (id: string): Cmd => ({ do: "move", id, by: "finish" });
    expect(decide(c, s, team, [finish("jobs:1")])).toHaveProperty("ok");
    expect(decide(c, s, team, [finish("jobs:2")])).toMatchObject({ rule: "role" });
    expect(view(c, s, team).records.jobs!.map((r) => r.name)).toEqual(["Mine", "Helped"]);
    const alone = { ...team, roles: [heldIn("desk", "team")] };
    expect(decide(c, s, alone, [finish("jobs:1")])).toMatchObject({ rule: "role" });
  });
  it("shows a detail it never sets, unless another of their roles does", () => {
    const kept = company(
      DESK.replace(
        "show: [name, size, due], do: [edit",
        "show: [name, size, due], fixed: [due], do: [edit",
      ),
    );
    const held = withHeldRoles(kept);
    const big = world(held, [add("jobs", { name: "Mine", holder: "zoya", size: "big" })]);
    const edit = (roles: ReadonlyArray<string>, sent: Record<string, string>) =>
      decide(held, big, { ...team, roles: roles.map((one) => heldIn("desk", one)) }, [
        { do: "edit", id: "jobs:1", with: sent },
      ]);
    const own = ["team", "own_jobs"];
    expect(edit(own, { size: "small" })).toHaveProperty("ok");
    expect(edit(own, { due: "2026-12-30" })).toMatchObject({ rule: "role", field: "due" });
    expect(edit([...own, "planner"], { due: TODAY })).toHaveProperty("ok");
    expect(roleSays(held, "desk", "team")[0]!.more).toEqual([
      "Can't change looked after by, helpers, due or owners only.",
    ]);
    const wrong = DESK.replace("show: all, do: [edit]", "show: all, fixed: [duo], do: [edit]");
    expect(said(wrong)).toContain('planner is shown no field "duo" of jobs to keep as it is.');
  });
  it("is refused when it names nobody, itself, or one that brings more", () => {
    const also = (names: string) => said(DESK.replace("also: [own_jobs]", `also: [${names}]`));
    expect(also("own_job")).toContain('No role here is called "own_job".');
    expect(also("team")).toContain("team can't bring itself.");
    expect(said(DESK.replace("  planner:\n", "  planner:\n    also: [team]\n"))).toContain(
      "team brings other roles itself.",
    );
  });
  it("says what it gives in the words of its own rule", () => {
    expect(roleSays(c, "desk", "team")).toEqual([
      {
        of: "Jobs",
        sees: "Those looked after by them, or where they are one of the helpers, except any marked “owners only”.",
        can: "Add. Edit and choose “Mark done” on those looked after by them. Can't change looked after by, helpers or owners only.",
        shows: "Name, looked after by, helpers, size and due",
        hides: "6 details",
        hidden: ["Price", "Cost", "Asked by", "Stage", "Code", "Phone"],
      },
      { of: "Notes", sees: "Those whose job they can open." },
    ]);
    expect(roleSays(c, "desk", "planner")[0]!.sees).toBe(
      "Those at “open” and either with no “looked after by”, where “due” is on or before 7 days from today, or where “size” is big.",
    );
  });
  it("fits in one line, which names amounts, what others are kept from, and letting others in", () => {
    const line = (role: string) => roleGlance(c, [{ space: "desk", role }]);
    expect(line("team")).toBe(
      "Sees some jobs and notes. Adds and changes jobs. Can't see amounts.",
    );
    expect(line("planner")).toBe(
      "Sees and changes some jobs, with amounts, even some marked “owners only”. Can open them to others.",
    );
    // The one kept for the team is what a teammate ordinarily gets.
    const all = ["planner", "own_jobs", "team"].map((role) => ({ role, spaces: ["desk"] }));
    expect(usualRole(c, all)).toBe("team");
    // Without it each of these gives something the other doesn't, so nobody is given either by default.
    expect(usualRole(c, all.slice(0, 2))).toBeUndefined();
  });
  it("takes a role for the least only when it gives nothing another doesn't, whatever the order", () => {
    // Alike in kinds, details and steps: only which records they open tells these apart.
    const roles = (some: Record<string, string>) => {
      const written = Object.entries(some).map(
        ([role, see]) => `  ${role}:\n    jobs: { see: "${see}", show: [name, due], do: [edit] }\n`,
      );
      const held = withHeldRoles(
        company(`${DESK.slice(0, DESK.indexOf("roles:"))}roles:\n${written.join("")}`),
      );
      return leastOf(
        held,
        Object.keys(some).map((role) => ({ role, spaces: ["desk"] })),
      );
    };
    const [open, own, helped] = [
      "private = 'no'",
      "private = 'no' and holder = me",
      "helpers has me",
    ];
    expect(roles({ every: open!, own: own! })).toBe("own");
    expect(roles({ own: own!, every: open! })).toBe("own");
    expect(roles({ every: open!, own: own!, helped: helped! })).toBeUndefined();
    expect(roles({ one: own!, same: own! })).toBeUndefined();
    expect(roles({ every: open! })).toBe("every");
  });
  it("says what sets two roles apart that would read the same, and never claims more than is so", () => {
    const lines = (some: Record<string, string>) => {
      const written = Object.entries(some).map(
        ([role, grants]) => `  ${role}:\n    jobs: ${grants}\n`,
      );
      const held = withHeldRoles(
        company(`${DESK.slice(0, DESK.indexOf("roles:"))}roles:\n${written.join("")}`),
      );
      return roleGlances(
        held,
        Object.keys(some).map((role) => ({ role, parts: [{ space: "desk", role }] })),
      ).map((line) => / Also .*/.exec(line)?.[0].trim());
    };
    const grant = (see: string, show: string, more = "") =>
      `{ see: "${see}", show: [${show}], do: [edit]${more} }`;
    const mine = "private = 'no' and (holder = me or helpers has me)";
    expect(
      lines({
        plain: grant(mine, "name, due, size", ", fixed: [due]"),
        planner: grant(mine, "name, due, size"),
      }),
    ).toEqual([undefined, "Also changes due on jobs, which Plain can't."]);
    // The same records, once in one rule and once in two.
    const halves = ["holder = me", "helpers has me"].map((who) =>
      grant(`private = 'no' and ${who}`, "name, due"),
    );
    expect(lines({ one: grant(mine, "name, due"), two: `[${halves.join(", ")}]` })).toEqual([
      undefined,
      undefined,
    ]);
    const all = withHeldRoles(compileSources(starters.map(starter)).c);
    const offered = Map.groupBy(Object.keys(all.roles), (role) => role.split("/")[0]!);
    for (const space of starters) {
      const roles = (offered.get(space) ?? [])
        .filter((role) => role.includes("/") && !Object.values(all.also).flat().includes(role))
        .map((held) => ({
          role: held.slice(space.length + 1),
          parts: [{ space, role: held.slice(space.length + 1) }],
        }));
      const said = roleGlances(all, roles);
      expect(new Set(said).size, `${space}: ${said.join(" | ")}`).toBe(said.length);
    }
  });
  it("leaves out a role that gives just what another does until a sleeping Space is added", () => {
    const all = withHeldRoles(compileSources(starters.map(starter)).c);
    const defs = defsOf(starters.map((space) => ({ ...starter(space), version: 1 })));
    const roles = ["sales", "team"].map((role) => ({ role, spaces: ["tasks"] }));
    const left = (...asleep: string[]) =>
      withoutTwins(asMet(all, new Set(asleep), undefined), defs, new Set(asleep), roles).map(
        ({ role }) => role,
      );
    // Sales may also say which client a task is for, which says nothing while there are none.
    expect(left("clients")).toEqual(["team"]);
    expect(left("bank")).toEqual(["sales", "team"]);
    // Written like the team's own on purpose: it stays, whatever else stands beside them.
    const tasks = defs.get("tasks")!;
    const helped = new Map(defs).set("tasks", {
      ...tasks,
      roles: { ...tasks.roles, helper: tasks.roles!.team! },
    });
    const met = asMet(all, new Set(["clients"]), undefined);
    const same = { ...met, also: { ...met.also, "tasks/helper": met.also["tasks/team"]! } };
    const three = ["sales", "helper", "team"].map((role) => ({ role, spaces: ["tasks"] }));
    expect(withoutTwins(same, helped, new Set(["clients"]), three).map(({ role }) => role)).toEqual(
      ["helper", "team"],
    );
  });
  it("says a long rule in few words, and the whole of it behind the line", () => {
    const all = withHeldRoles(compileSources(starters.map(starter)).c);
    for (const [role, fixed] of [
      ["team", "shared with the team, client or deal"],
      ["sales", "shared with the team or deal"],
    ] as const) {
      const [line] = roleSays(all, "tasks", role);
      expect(line).toMatchObject({
        sees: "Those that name them, whose project they are part of, or marked “shared with the team”. Not every one marked private.",
        can: `Add. Edit and take most actions on only some of those. Can't change ${fixed}.`,
      });
      expect(line!.more![0]).toContain("Sees: Those assigned to them, with them,");
    }
  });
});

const CREW = `
space: crew
name: Crew
kinds:
  jobs:
    title: name
    fields:
      name: { type: text, need: true }
      by: { type: person, need: true, start: me }
      fee: { type: money, need: true }
      note: { type: text }
      told: { type: money }
    stages: { open: {}, done: {} }
    moves: { finish: { from: [open], to: done, sets: { told: fee } } }
figures: { fees: "sum(jobs.fee)", jobs: "count(jobs)" }
roles:
  crew:
    jobs:
      - { see: all, show: [name, by, stage] }
      - { see: "by = me", show: all, do: [add, edit, finish] }
`;
describe("a role with more on its own records", () => {
  const c = company(CREW);
  const zoya = person("crew");
  const s = world(c, [
    add("jobs", { name: "Mine", by: "zoya", fee: 5 }),
    add("jobs", { name: "Theirs", by: "dev", fee: 700 }),
  ]);
  it("shows and does each only where that grant opens the record", () => {
    const v = view(c, s, zoya);
    expect(v.records.jobs!.map((r) => [r.name, r.fee])).toEqual([
      ["Mine", 5],
      ["Theirs", undefined],
    ]);
    // A sum of what they aren't shown on every record stands on the ones where they are.
    expect(v.figures).toEqual({ crew__fees: 5, crew__jobs: 2 });
    const edit = (id: string, sent: Record<string, unknown>): Cmd => ({
      do: "edit",
      id,
      with: sent,
    });
    expect(decide(c, s, zoya, [edit("jobs:1", { note: "x" })])).toHaveProperty("ok");
    expect(decide(c, s, zoya, [edit("jobs:2", { note: "x" })])).toMatchObject({ rule: "role" });
    expect(decide(c, s, zoya, [{ do: "move", id: "jobs:2", by: "finish" }])).toMatchObject({
      rule: "role",
    });
    // Only the owner hands one over. Its fee goes with it, and nobody takes it back by themselves.
    expect(decide(c, s, zoya, [edit("jobs:1", { by: "dev" })])).toMatchObject({ field: "by" });
    const given = saved(decide(c, s, owner, [edit("jobs:1", { by: "dev" })]));
    expect(view(c, given, zoya).records.jobs!.map((r) => r.fee)).toEqual([undefined, undefined]);
    expect(decide(c, s, zoya, [edit("jobs:2", { by: "zoya" })])).toMatchObject({ rule: "role" });
    expect(decide(c, given, zoya, [edit("jobs:1", { by: "zoya" })])).toMatchObject({
      rule: "role",
    });
  });
  it("tells of a field only by the grant that opens the record", () => {
    const c = company(`
space: files
name: Files
kinds:
  papers:
    title: name
    fields:
      name: { type: text, need: true }
      box: { type: choice, of: [a, b], need: true }
      code: { type: text, need_at: [final] }
      fee: { type: number, places: 0 }
    stages: { draft: {}, final: {} }
    moves: { settle: { from: [draft], to: final } }
    rules: { low: { say: The fee is too high., is: "stage = 'draft' or blank(fee) or fee < 10" } }
    same: { fields: [fee], where: "not blank(fee)" }
roles:
  clerk:
    papers:
      - { see: "box = 'a'", show: [name, box, stage], do: [settle] }
      - { see: "box = 'b'", show: [name, box, stage, code, fee], do: [add, settle] }
`);
    const clerk = person("clerk");
    const s = world(c, [
      add("papers", { name: "A", box: "a" }),
      add("papers", { name: "B", box: "b" }),
      add("papers", { name: "Dear", box: "a", code: "x", fee: 70 }),
      add("papers", { name: "Dear too", box: "b", code: "x", fee: 71 }),
    ]);
    const settle = (id: string) => decide(c, s, clerk, [{ do: "move", id, by: "settle" }]);
    const hidden = { no: PLAIN, rule: "hidden", step: 0 };
    expect(settle("papers:1")).toEqual(hidden);
    expect(settle("papers:2")).toMatchObject({ rule: "needs", field: "code" });
    expect(settle("papers:3")).toEqual(hidden);
    expect(settle("papers:4")).toMatchObject({ no: "The fee is too high." });
    const like = (fee: number) =>
      decide(c, s, clerk, [add("papers", { name: "New", box: "b", fee })]);
    expect(like(70)).toHaveProperty("ok");
    expect(like(71)).toMatchObject({ ask: ["papers:4"] });
  });
  it("is proven, and refused where one grant would tell what another hides", () => {
    const proof = (body: string) => {
      const made = company(body);
      return proveRole(made, "crew", checksOf(made).when).holes.map((hole) => hole.at);
    };
    expect(proof(CREW)).toEqual([]);
    // Now they may finish anyone's, which copies its fee to where they see it.
    const leaky = CREW.replace(
      "show: [name, by, stage] }",
      "show: [name, by, stage, told], do: [finish] }",
    );
    expect(proof(leaky)).toEqual(["roles.crew.jobs.told"]);
  });
  it("says so in one line, and says where a list of them is wrong", () => {
    const [line] = roleSays(withHeldRoles(c), "crew", "crew");
    expect(line).toMatchObject({
      sees: "All of them.",
      // What they see on their own alone is never said of all of them.
      shows: "Stage, name and by",
      can: expect.stringContaining("see fee, note and told on those by them"),
    });
    const sales = roleSays(
      withHeldRoles(compileSources(starters.map(starter)).c),
      "deals",
      "sales",
    );
    expect(sales[0]!.shows).not.toMatch(/value|hidden/i);
    const wrong = (from: string, to: string) => said(CREW.replace(from, to));
    expect(wrong("- { see: all,", "- { ")).toContain("roles.crew.jobs.1: Say which ones they open");
    expect(wrong("[name, by, stage] }", "[nme] }")).toContain(
      'roles.crew.jobs.1.show: jobs has no "nme".',
    );
    expect(wrong("do: [add, edit, finish] }", "do: [send] }")).toContain(
      'roles.crew.jobs.2.do: jobs has nothing called "send".',
    );
    expect(said(CREW.replace(/jobs:\n +- .*\n +- .*\n$/, "jobs: []\n"))).toContain(
      "roles.crew.jobs: Say which jobs they open, or leave jobs out.",
    );
  });
});

const PEOPLE = `
space: people
name: People
kinds:
  patients:
    fields: { name: { type: text }, private: { type: choice, of: ["yes", "no"], start: "'no'" } }
    stages: { active: {}, closed: {} }
    moves: { close: { from: [active], to: closed } }
    rules:
      settled: { say: Finish the visits first., is: "stage = 'active' or left = 0" }
    values: { left: "count(visits where done = 'no')" }
  visits:
    follows: patient
    fields:
      patient: { type: link, to: patients }
      done: { type: choice, of: ["yes", "no"], start: "'no'" }
      quiet: { type: choice, of: ["yes", "no"], start: "'no'" }
roles:
  nurse:
    patients: { see: "private = 'no'", show: all, do: [edit, close] }
    visits: { see: "quiet = 'no'", show: all }
`;
describe("what a person is told", () => {
  const c = company(PEOPLE);
  const nurse = person("nurse");
  const close: Cmd = { do: "move", id: "patients:1", by: "close" };
  it("hides a record whose linked one is hidden", () => {
    const s = world(c, [
      add("patients", { private: "yes" }, "p"),
      add("visits", { patient: "$p" }),
      add("visits", {}),
    ]);
    expect(view(c, s, nurse).records.visits!.map((r) => r.id)).toEqual(["visits:2"]);
  });
  it("names the records that fix a refusal, and nothing when they are hidden", () => {
    const seen = world(c, [
      add("patients", {}, "p"),
      add("visits", { patient: "$p" }),
      add("visits", { patient: "$p", done: "yes" }),
      add("visits", { patient: "$p", quiet: "yes" }),
    ]);
    expect(decide(c, seen, nurse, [close])).toMatchObject({ rule: "settled", fix: ["visits:1"] });
    const hidden = world(c, [
      add("patients", {}, "p"),
      add("visits", { patient: "$p", quiet: "yes" }),
    ]);
    expect(decide(c, hidden, nurse, [close])).toEqual({
      no: "A rule in this Space doesn't allow this.",
      rule: "hidden",
      step: 0,
    });
  });
});

describe("a rule that stays true at a stage", () => {
  const hires = (always: string, more = "") => `
space: hires
name: Hires
kinds:
  hires:
    title: name
    fields: { name: { type: text }, fee: { type: money, need: true }, on: { type: date }, by: { type: person } }
    stages: { open: {}, settled: { always: ${always} }, shut: {} }
    moves:
      settle: { from: [open], to: settled }
      shut: { from: [open], to: shut }
    values: { owed: "fee - sum(money.amount)", late: "on < today" }
${more}
  money: { posted: true, fields: { hire: { type: link, to: hires, need: true }, amount: { type: money, need: true } } }
roles:
  till: { money: { see: all, do: [add, reverse] } }
`;
  const paid = `{ say: "It isn't paid.", is: "owed = 0" }`;
  const settled = (c: C) =>
    world(c, [
      add("hires", { name: "Marquee", fee: 900 }, "h"),
      add("money", { hire: "$h", amount: 900 }),
      { do: "move", id: "$h", by: "settle" },
    ]);
  const back: Cmd = { do: "reverse", id: "money:1" };

  it("refuses any change that would break it, and asks nothing at another stage", () => {
    const c = company(hires(paid));
    const s = settled(c);
    const no = { no: "It isn't paid.", rule: "settled" };
    expect(decide(c, s, owner, [back])).toMatchObject(no);
    expect(decide(c, s, owner, [{ do: "edit", id: "hires:1", with: { fee: 901 } }])).toMatchObject(
      no,
    );
    expect(decide(c, s, owner, [add("money", { hire: "hires:1", amount: 5 })])).toMatchObject(no);
    const two = [add("hires", { fee: 5 }, "h"), { do: "move", id: "$h", by: "settle" } as const];
    expect(decide(c, s, owner, two)).toMatchObject(no);
    // Only the end counts: the money may change hands inside one request.
    const swap = [back, add("money", { hire: "hires:1", amount: 900 })];
    expect(decide(c, s, owner, swap)).toMatchObject({ ok: true });
    expect(
      decide(c, s, owner, [add("hires", { fee: 5 }, "h"), { do: "move", id: "$h", by: "shut" }]),
    ).toMatchObject({ ok: true });
  });

  it("tells a person it is hidden from nothing, or only its words when it says tell", () => {
    const till = person("till");
    const quiet = company(hires(paid));
    expect(decide(quiet, settled(quiet), till, [back])).toEqual({
      no: "A rule in this Space doesn't allow this.",
      rule: "hidden",
      step: 0,
    });
    const told = company(hires(paid.replace("}", ", tell: true }")));
    expect(decide(told, settled(told), till, [back])).toEqual({
      no: "It isn't paid.",
      rule: "hidden",
      step: 0,
    });
    expect(roleNotes(told, "till", proveRole(told, "till", checksOf(told).when)).join()).toContain(
      "told why",
    );
  });

  it("goes by nothing that can change without a save", () => {
    const always = (is: string) => said(hires(`{ say: "No.", is: "${is}" }`));
    const outside = (what: string) =>
      `kinds.hires.stages.settled.always: This has to stay true whatever changes, but it goes by ${what}, and nothing asks it again when that changes.`;
    expect(always("on > today")).toContain("kinds.hires.stages.settled.always");
    expect(always("late")).toContain("kinds.hires.stages.settled.always");
    expect(always("by = me")).toContain(outside("who is making a change (`me`)"));
    expect(always("blank(company.state)")).toContain(outside("`company.state`"));
    expect(always("workdays(on, on) > 0")).toContain("whatever changes, but it goes by");
    expect(always("owed")).toContain("kinds.hires.stages.settled.always");
    expect(said(hires(paid, `    rules: { settled: { say: "x", is: "fee > 0" } }`))).toContain(
      "Another rule of",
    );
    // A plain rule holds whoever saves next. It is asked only when what it reads changes, so it may
    // go by the company's details as they are then.
    const rule = (is: string) =>
      said(hires(paid, `    rules: { fair: { say: "x", is: "${is}" } }`));
    expect(rule("by = me")).toContain(
      "kinds.hires.rules.fair: This has to stay true whatever changes, but it goes by who is making a change (`me`)",
    );
    for (const is of ["blank(company.state)", "workdays(on, on) > 0"]) expect(rule(is)).toBe("");
  });
});

describe("removing a record added by mistake", () => {
  const c = company(`
space: jobs
name: Jobs
kinds:
  jobs: { fields: { name: { type: text } }, values: { cost: "sum(items.price)" }, stages: { open: {}, billed: { locks: true } }, moves: { bill: { from: [open], to: billed } } }
  items: { fields: { job: { type: link, to: jobs, need: true, part: true }, price: { type: number } } }
  notes: { fields: { job: { type: link, to: jobs }, item: { type: link, to: items }, secret: { type: choice, of: [yes, no], start: "'no'" } } }
roles:
  crew: { jobs: { see: all, do: [add, edit] }, notes: { see: "secret = 'no'", do: [add] } }
`);
  const crew = person("crew");
  const remove = (id: string): Cmd => ({ do: "reverse", id });
  const live = (s: State) =>
    Object.values(s.by)
      .flat()
      .filter((r) => !r.undone)
      .map((r) => r.id);

  it("takes its parts along and leaves nothing else changed", () => {
    const s = world(c, [
      add("jobs", {}, "a"),
      add("items", { job: "$a", price: 5 }),
      add("jobs", {}, "b"),
      add("items", { job: "$b", price: 7 }),
    ]);
    const after = saved(decide(c, s, owner, [remove("jobs:1")]));
    expect(live(after)).toEqual(["jobs:2", "items:2"]);
    expect(value(c, after, "jobs:2", "cost")).toBe(7);
    expect(decide(c, after, owner, [remove("jobs:1")])).toMatchObject({ rule: "reversed" });
  });
  it("stays while anything links to it or to a part of it, and while it is locked", () => {
    const s = world(c, [
      add("jobs", {}, "a"),
      add("items", { job: "$a" }, "i"),
      add("notes", { item: "$i" }),
      add("jobs", {}, "b"),
      add("notes", { job: "$b" }),
      add("jobs", {}, "d"),
      { do: "move", id: "$d", by: "bill" },
    ]);
    expect(decide(c, s, owner, [remove("jobs:1")])).toMatchObject({
      rule: "linked",
      fix: ["notes:1"],
    });
    expect(decide(c, s, owner, [remove("jobs:2")])).toMatchObject({ fix: ["notes:2"] });
    expect(decide(c, s, owner, [remove("jobs:3")])).toMatchObject({ rule: "locked" });
    // Both at once is fine: the note goes first.
    expect(decide(c, s, owner, [remove("notes:2"), remove("jobs:2")])).toMatchObject({ ok: true });
  });
  it("lets someone who isn't an owner remove only what they added, unchanged, and hides why not", () => {
    const mine = saved(
      decide(c, world(c, [add("jobs", {})]), crew, [
        add("jobs", {}),
        add("jobs", {}),
        add("jobs", {}),
      ]),
    );
    const s = saved(
      decide(c, mine, owner, [
        { do: "edit", id: "jobs:3", with: { name: "Renamed" } },
        add("notes", { job: "jobs:4", secret: "yes" }),
      ]),
    );
    expect(decide(c, s, crew, [remove("jobs:1")])).toMatchObject({ rule: "role" });
    expect(decide(c, s, crew, [remove("jobs:2")])).toMatchObject({ ok: true });
    expect(decide(c, s, crew, [remove("jobs:3")])).toMatchObject({ rule: "role" });
    expect(decide(c, s, crew, [remove("jobs:4")])).toEqual({
      no: "A rule in this Space doesn't allow this.",
      rule: "hidden",
      step: 0,
    });
  });
});

describe("a Space that adds to another's kind", () => {
  const extra = (more: string) => `
space: billing
name: Billing
kinds: {}
uses:
  patients: {}
  visits:
${more}
`;
  it("adds fields and values, and leaves the home formulas alone", () => {
    const c = company(
      PEOPLE,
      extra(
        "    fields: { payer: { type: link, to: patients } }\n    values: { free: \"if(blank(payer), 'yes', 'no')\" }",
      ),
    );
    const s = world(c, [add("patients", {}, "p"), add("visits", { payer: "$p" })]);
    expect(value(c, s, "patients:1", "left")).toBe(0);
    expect(value(c, s, "visits:1", "free")).toBe("no");
  });
  it("can't change the home Space's fields, stages, rules or access", () => {
    expect(said(PEOPLE, extra("    fields: { done: { type: text } }"))).toContain("already has");
    expect(said(PEOPLE, extra("    fields: { payer: { type: text, need: true } }"))).toContain(
      "can't be needed",
    );
    expect(said(PEOPLE, extra('    rules: { no: { say: No, is: "1 = 2" } }'))).toContain(
      "Only people may set rules",
    );
    const roles = "roles: { clerk: { visits: { see: all } } }";
    expect(said(PEOPLE, `${extra("    fields: {}")}${roles}`)).toContain("Only people says who");
    expect(
      said(
        PEOPLE,
        extra("    fields: {}").replace("kinds: {}", "kinds: { visits: { fields: {} } }"),
      ),
    ).toContain("already has a kind");
    expect(said(extra("    fields: {}"))).toContain('No Space has a kind "visits"');
  });
});

describe("the database and the checker's reader", () => {
  const some = Array.from({ length: 12 }, (_, seed) => ({ seed, c: anyDefinition(seed) }));
  it("answer alike for definitions and records made up at random", () => {
    for (const { seed, c } of some)
      expect(`${seed}: ${parity(c, [], { seed }).differ ?? "alike"}`).toBe(`${seed}: alike`);
  });
  // SQLite refuses the next `WITH` of a question that already reads 1,000 tables.
  it("answer alike for a share worked out from shares through eight links", () => {
    const kinds = Array.from({ length: 9 }, (_, i) =>
      i === 0
        ? "  k0: { fields: { n: { type: number } }, values: { v: n } }"
        : `  k${i}: { fields: { up: { type: link, to: k${i - 1} } }, values: { v: "round(up.v * up.v / 3)" } }`,
    );
    const { c, problems } = compileSources([
      { space: "deep", body: `space: deep\nname: Deep\nkinds:\n${kinds.join("\n")}\n` },
    ]);
    expect(problems).toEqual([]);
    expect(parity(c, []).differ).toBeUndefined();
  });
  const plants: ReadonlyArray<readonly [string, (text: string) => string]> = [
    ["a count that is one too many", (t) => t.replaceAll("COUNT(*)", "(COUNT(*) + 1)")],
    [
      "an amount too large to be exact",
      (t) => t.replaceAll(/9007199254740992|4503599627370497/g, "9007199254740992000"),
    ],
    [
      "money whose currency nobody can tell",
      (t) =>
        t
          .replaceAll(" AND COUNT(*) = COUNT(k)", "")
          .replaceAll(/ FILTER \(WHERE _?k IS NOT NULL\)/g, ""),
    ],
    ["a last day left out", (t) => t.replaceAll("<= substr(", "< substr(")],
    ["records with no date left out", (t) => t.replaceAll(" UNION SELECT NULL", "")],
    ["undone records counted", (t) => t.replaceAll(/x\d+\.gone_at IS NULL/g, "1")],
    ["a division rounded wrongly", (t) => t.replaceAll("2 * abs(", "abs(")],
    ["the older of two on one day", (t) => t.replaceAll("rid DESC LIMIT 1", "rid ASC LIMIT 1")],
    ["a question the database can't answer", (t) => t.replaceAll("SUM(", "SUMM(")],
  ];
  it.each(plants)("differ once planted with %s", (_, twist) => {
    expect(some.some(({ seed, c }) => parity(c, [], { seed, twist }).differ)).toBe(true);
  });
});

describe("text and names nobody expected", () => {
  const OPEN = `space: open
name: Open
kinds:
  people:
    title: name
    currency: own
    fields:
      name: { type: text, need: true }
      mail: { type: text, as: email }
      tags: { type: text, many: true }
      owed: { type: money }
  calls:
    title: about
    fields: { about: { type: text }, whom: { type: link, to: people } }
figures: { owed: "sum(people.owed)" }
`;
  const c = company(OPEN);
  const said1 = (cmd: Cmd) => {
    const answer = decide(c, empty(c, TODAY), owner, [cmd]);
    return "no" in answer ? answer.no : "ok" in answer ? "ok" : "ask";
  };
  const addOne = (fields: Record<string, unknown>) =>
    said1({ do: "add", kind: "people", with: { name: "Ana", ...fields } });

  it("reads a long address as fast as a short one", () => {
    // With a pattern that goes back over the text, this takes hours.
    expect(addOne({ mail: "@.".repeat(20_000) })).toBe("This needs an email address.");
    expect(addOne({ mail: "ana@mail.orbit.co" })).toBe("ok");
    expect(addOne({ mail: "ana@orbit" })).toBe("This needs an email address.");
    expect(addOne({ mail: "ana@orbit.co, bo@orbit.co" })).toBe("This needs an email address.");
  });
  it("never names the currency of a record they can't open", () => {
    const c = company(`space: books
name: Books
kinds:
  deals:
    title: name
    currency: own
    fields: { name: { type: text, need: true } }
  notes:
    title: name
    currency: deal
    fields: { name: { type: text, need: true }, deal: { type: link, to: deals, need: true }, amount: { type: money } }
roles:
  clerk:
    notes: { see: all, show: [name, amount], do: [edit] }
  seller:
    deals: { see: all, show: all, do: [] }
    notes: { see: all, show: all, do: [edit] }
`);
    const made = decide(c, empty(c, "2026-12-22"), { id: "rhea", owner: true, roles: [] }, [
      { do: "add", kind: "deals", as: "d", with: { name: "Shop", currency: "USD" } },
      { do: "add", kind: "notes", with: { name: "First", deal: "$d", amount: 100 } },
    ]);
    if (!("ok" in made)) throw new Error(JSON.stringify(made));
    const edit = (role: string) =>
      decide(c, made.state, { id: "ana", owner: false, roles: [role] }, [
        { do: "edit", id: "notes:1", with: { amount: { minor: 200, currency: "EUR" } } },
      ]);
    expect(edit("seller")).toMatchObject({ no: "This is kept in USD.", rule: "currency" });
    expect(edit("clerk")).toMatchObject({ rule: "hidden" });
    expect(JSON.stringify(edit("clerk"))).not.toContain("USD");
  });
  it("lets a record saved before a field was needed go on, locked or not", () => {
    const body = (more: string) => `space: bills
name: Bills
kinds:
  bills:
    title: what
    fields:
      what: { type: text, need: true }${more}
    stages: { draft: {}, sent: { locks: true }, void: { locks: true } }
    moves:
      send: { from: [draft], to: sent }
      cancel: { from: [sent], to: void }
`;
    const old = company(body(""));
    const s = saved(
      decide(old, empty(old, TODAY), owner, [
        add("bills", { what: "First" }),
        add("bills", { what: "Second" }),
        { do: "move", id: "bills:1", by: "send" },
      ]),
    );
    const now = company(
      body(`
      taxed: { type: choice, of: ["yes", "no"], need: true, start: "'no'" }
      buyer: { type: text, need: true }`),
    );
    const ask = (cmd: Cmd) => decide(now, s, owner, [cmd]);
    // Nobody can fill in a locked one, so nothing is asked of it.
    expect(ask({ do: "move", id: "bills:1", by: "cancel" })).toMatchObject({ ok: true });
    expect(ask({ do: "edit", id: "bills:2", with: { what: "Two" } })).toMatchObject({
      no: "Fill in buyer first.",
    });
    const edited = saved(ask({ do: "edit", id: "bills:2", with: { buyer: "Orbit" } }));
    expect(edited.by.bills!.find((one) => one.id === "bills:2")!.f).toMatchObject({ taxed: "no" });
  });
  it("lets one save use several roles, each for its own fields and only where it opens the record", () => {
    const c = company(`space: jobs
name: Jobs
kinds:
  jobs:
    title: what
    fields:
      what: { type: text, need: true }
      who: { type: person }
      client: { type: text }
      price: { type: number }
roles:
  team:
    jobs: { see: "who = me", show: [what, who], do: [add, edit] }
  seller:
    jobs: { see: "who = me and price < 100", show: [client, price], do: [add, edit] }
`);
    const ana = person("team", "seller");
    const job = { what: "Call", who: "zoya", client: "Orbit", price: 50 };
    const made = saved(decide(c, empty(c, TODAY), ana, [add("jobs", job)]));
    const edit = (given: Record<string, unknown>, who = ana) =>
      decide(c, made, who, [{ do: "edit", id: "jobs:1", with: given }]);
    expect(edit({ what: "Visit", client: "Luma" })).toMatchObject({ ok: true });
    expect(edit({ what: "Visit", client: "Luma" }, person("team"))).toMatchObject({
      no: "You can't change that here.",
      field: "client",
    });
    // The team may add this job, but the role that names a client doesn't open one at this price.
    expect(decide(c, empty(c, TODAY), ana, [add("jobs", { ...job, price: 500 })])).toMatchObject({
      no: "You can't change that here.",
      field: "client",
    });
  });
  it("names the field that is empty, not one they filled in", () => {
    const c = company(`space: hours
name: Hours
kinds:
  clients:
    title: name
    fields: { name: { type: text, need: true }, lead: { type: person } }
  projects:
    title: name
    fields: { name: { type: text, need: true }, lead: { type: person } }
  hours:
    title: what
    fields:
      what: { type: text, need: true }
      client: { type: link, to: clients }
      project: { type: link, to: projects }
      spent: { type: number, need: true }
    rules:
      has_project: { say: "Say which project a long day was for.", is: "spent <= 8 or not blank(project)" }
roles:
  team:
    clients: { see: all }
    projects: { see: "lead = me" }
    hours: { see: "client.lead = me or project.lead = me", do: [add] }
`);
    const made = world(c, [
      add("clients", { name: "Orbit", lead: "dev" }),
      add("projects", { name: "Signs", lead: "zoya" }),
    ]);
    const hour = { what: "Drawing", client: "clients:1", spent: 2 };
    expect(decide(c, made, person("team"), [add("hours", hour)])).toMatchObject({
      no: "You can only add ones you could open afterwards. Fill in project first.",
      field: "project",
    });
    const all = { ...hour, project: "projects:1" };
    expect(decide(c, made, person("team"), [add("hours", all)])).toMatchObject({ ok: true });
    expect(decide(c, made, owner, [add("hours", { ...hour, spent: 9 })])).toMatchObject({
      rule: "has_project",
      field: "project",
    });
  });
  it("lets nobody edit a record to where the role that lets them doesn't reach", () => {
    const c = company(`space: jobs
name: Jobs
kinds:
  places:
    title: name
    fields: { name: { type: text, need: true }, lead: { type: person } }
  jobs:
    title: what
    fields:
      what: { type: text, need: true }
      who: { type: person }
      place: { type: link, to: places }
roles:
  team:
    places: { see: all, show: all }
    jobs: { see: "who = me or place.lead = me", show: [what, who, place], fixed: [who, place], do: [edit] }
  mover:
    jobs: { see: "place.lead = me", show: [place], do: [edit] }
`);
    const ana = person("team", "mover");
    const made = world(c, [
      add("places", { name: "Hers", lead: "zoya" }),
      add("places", { name: "Hers too", lead: "zoya" }),
      add("places", { name: "Dev's", lead: "dev" }),
      add("jobs", { what: "Paint", who: "zoya", place: "places:1" }),
    ]);
    const edit = (given: Record<string, unknown>) =>
      decide(c, made, ana, [{ do: "edit", id: "jobs:1", with: given }]);
    expect(edit({ place: "places:2", what: "Paint it" })).toMatchObject({ ok: true });
    // She still opens the job as its holder, but not as someone who moves jobs.
    expect(edit({ place: null })).toMatchObject({
      no: `Your role doesn't let you empty "Place". An owner can.`,
    });
    expect(edit({ place: "places:3" })).toMatchObject({
      no: `Your role doesn't let you make this change to "Place". An owner can.`,
      field: "place",
    });
  });
  it("lets whoever holds a task pass it on, and says who gave it", () => {
    const c = company(...starters.map((one) => starter(one).body));
    const as = (id: string): Who => ({ id, owner: false, roles: [...withAlso(c, ["team"])] });
    const give = (state: State, by: string, to: string) =>
      saved(decide(c, state, as(by), [{ do: "edit", id: "tasks:1", with: { owner: to } }]));
    const task = (state: State) => recIn(state.by.tasks!, "tasks:1")!.f;
    const given = saved(
      decide(c, empty(c, TODAY), as("zoya"), [add("tasks", { what: "Resize", owner: "arjun" })]),
    );
    expect(task(given)).toMatchObject({ asked_by: "zoya", given_by: "zoya" });
    const back = give(given, "arjun", "zoya");
    expect(task(back)).toMatchObject({ owner: "zoya", asked_by: "zoya", given_by: "arjun" });
    // Passed on to someone else, it is out of the hands of whoever had it before.
    const onward = give(back, "zoya", "dev");
    expect(task(onward)).toMatchObject({ owner: "dev", given_by: "zoya" });
    expect(
      decide(c, onward, as("arjun"), [{ do: "edit", id: "tasks:1", with: { owner: "arjun" } }]),
    ).toHaveProperty("no");
  });
  it("lets whoever hid a record show it again, and nobody else", () => {
    const c = company(...starters.map((one) => starter(one).body));
    const s = world(c, [
      add("projects", { name: "Site", lead: "zoya", people: ["dev"] }),
      add("tasks", { what: "Pay review", project: "projects:1", owner: "dev" }),
    ]);
    const as = (id: string): Who => ({ id, owner: false, roles: [...withAlso(c, ["team"])] });
    const mark = (state: State, who: Who, word: string) =>
      decide(c, state, who, [{ do: "edit", id: "tasks:1", with: { private: word } }]);
    const hidden = saved(mark(s, as("zoya"), "yes"));
    expect(recIn(hidden.by.tasks!, "tasks:1")!.f.marked_by).toBe("zoya");
    expect(mark(hidden, as("dev"), "no")).toHaveProperty("no");
    const shown = saved(mark(hidden, as("zoya"), "no"));
    // Saying the same again changes nobody's name.
    expect(recIn(saved(mark(shown, owner, "no")).by.tasks!, "tasks:1")!.f.marked_by).toBe("zoya");
  });
  it("leaves whoever marked a task private, or took it out, only what they have without that", () => {
    const c = withHeldRoles(company(...starters.map((one) => starter(one).body)));
    const as = (role: string): Who => ({
      id: "dev",
      owner: false,
      roles: [...withAlso(c, [heldIn("projects", "team"), heldIn("tasks", role)])],
    });
    const dev = as("team");
    const taker = as("takes_tasks_out");
    const edit = (id: string, given: Record<string, unknown>) =>
      ({ do: "edit", id, with: given }) as const;
    const take = { do: "move", id: "tasks:1", by: "take_out" } as const;
    const does = (state: State, who: Who, ...commands: Parameters<typeof decide>[3]) =>
      saved(decide(c, state, who, commands));
    const opens = (state: State, who: Who, id = "tasks:1") =>
      seer(c, state, who)!(recIn(state.by.tasks!, id)!);
    const s = world(c, [
      add("projects", { name: "Site", people: ["dev"] }),
      add("projects", { name: "Merger" }),
      add("tasks", { what: "Deck", project: "projects:1", owner: "rhea" }),
    ]);
    const leaves = (state: State) =>
      does(
        state,
        owner,
        edit("projects:1", { people: [] }),
        edit("tasks:1", { project: "projects:2" }),
      );

    const hidden = does(s, dev, edit("tasks:1", { private: "yes" }));
    expect(opens(hidden, dev)).toBe(true);
    expect(opens(leaves(hidden), dev)).toBe(false);
    const shown = does(hidden, dev, edit("tasks:1", { private: "no" }));
    expect(opens(shown, dev)).toBe(true);
    expect(opens(leaves(shown), dev)).toBe(false);
    // One they asked for stays theirs to open again, in a project or not.
    const own = does(s, dev, add("tasks", { what: "Pay review", owner: "zoya", private: "yes" }));
    expect(opens(own, dev, "tasks:2")).toBe(true);
    expect(opens(does(own, dev, edit("tasks:2", { private: "no" })), dev, "tasks:2")).toBe(true);

    const out = does(s, taker, take);
    expect(opens(out, taker)).toBe(true);
    const back = does(out, taker, edit("tasks:1", { project: "projects:1" }));
    expect(opens(back, taker)).toBe(true);
    const gone = leaves(back);
    expect(opens(gone, taker)).toBe(false);
    expect(decide(c, gone, taker, [take])).toHaveProperty("no");
    expect(opens(does(gone, owner, edit("tasks:1", { project: null })), taker)).toBe(false);
  });
  it("takes no currency there isn't", () => {
    for (const currency of ["constructor", "__proto__", "toString", "XXX"])
      expect(addOne({ currency })).toContain("three letters");
  });
  it("reads a field called from or to inside a sum, and won't guess what a bare today means", () => {
    const body = (field: string, sum: string) => `
space: rooms
name: Rooms
kinds:
  nights: { title: t, fields: { t: { type: text }, on: { type: date }, n: { type: number } } }
  stays:
    title: t
    fields: { t: { type: text }, ${field}: { type: date }, to: { type: date } }
    values: { x: "${sum}" }
`;
    const said = (field: string, sum: string) =>
      compileSources([{ space: "rooms", body: body(field, sum) }]).problems.map((p) => p.message);
    expect(said("from", "sum(nights.n on on from from to to where n > 1)")).toEqual([]);
    expect(said("from", "sum(nights.n on on from to to)")[0]).toContain("an end date");
    expect(said("today", "if(today < now, 1, 0)")[0]).toContain('Here "today" could be');
    expect(said("now", "if(to < today, 1, 0)")).toEqual([]);
  });
  it("knows which day a stay ends on, said or from the rule that keeps two apart", () => {
    const stays = (from: string, more: string) =>
      compileSources([
        {
          space: "rooms",
          body: `
space: rooms
name: Rooms
kinds:
  stays:
    title: t
    fields: { t: { type: text }, from: { type: date${from} }, to: { type: date }, at: { type: date, time: true } }
${more}
`,
        },
      ]);
    const until = (from: string, more = "") => stays(from, more).c.kinds.stays?.fields.from?.until;
    expect(until("")).toBeUndefined();
    expect(until(", until: to")).toBe("to");
    expect(until("", `    apart: { by: [t], from: from, to: "to + 1" }`)).toBe("to");
    expect(stays(", until: at", "").problems[0]?.message).toContain("without a time");
  });
  it("refuses names every object has, like any other unknown name", () => {
    for (const name of ["constructor", "toString", "valueOf", "__proto__"]) {
      const odd = Object.fromEntries([[name, "x"]]);
      expect(said1({ do: "add", kind: name, with: { name: "x" } })).toBe("Not found.");
      expect(said1({ do: "edit", id: `${name}:1`, with: { name: "x" } })).toBe("Not found.");
      expect(said1({ do: "move", id: `${name}:1`, by: name })).toBe("Not found.");
      expect(said1({ do: "add", kind: "people", with: { name: "x", ...odd } })).not.toBe("ok");
      expect(said1({ do: "add", kind: "calls", with: { whom: `${name}:1` } })).toBe("Not found.");
      for (const text of [`sum(${name}.owed)`, `sum(people.${name})`, `count(${name})`])
        expect(said(OPEN.replace("sum(people.owed)", text))).toMatch(/no|not/i);
      expect(said(OPEN.replace("to: people", `to: ${name}`))).toContain("does not exist");
    }
  });
  it("says how much text fits, and takes that much", () => {
    expect(addOne({ name: "x".repeat(50_000) })).toBe("ok");
    expect(addOne({ name: "x".repeat(50_001) })).toBe(
      "This is too long. Up to 50,000 characters fit here.",
    );
    expect(addOne({ tags: ["x".repeat(50_001)] })).toContain("Up to 50,000 characters");
    expect(addOne({ tags: Array.from({ length: 501 }, String) })).toBe(
      "This is too many. Up to 500 fit here.",
    );
  });
  it("refuses a formula that doubles with every step before it runs out of memory", () => {
    const grown = (steps: number, end: string) => `space: grown
name: Grown
kinds:
  things:
    posted: true
    title: name
    fields: { name: { type: text }, n: { type: number }, up: { type: link, to: things }, by: { type: link, to: things } }
    values:
      v0: "n + n"
${Array.from({ length: steps }, (_, i) => `      v${i + 1}: "${end === "links" ? `up.v${i} + by.v${i}` : `v${i} + v${i}`}"`).join("\n")}
${end === "rule" || end === "links" ? `    rules: { small: { say: Too big., is: "v${steps} < 5" } }` : ""}
${end === "figure" ? `figures: { all_of: "sum(things.v${steps})" }` : ""}
${end === "role" ? `roles: { staff: { things: { see: "v${steps} < 5" } } }` : ""}
`;
    for (const end of ["rule", "links", "figure", "role"]) {
      expect(said(grown(40, end))).toContain("works through too much");
      expect(company(grown(8, end)).kinds.things).toBeDefined();
    }
  });
  it("tells two values with one formula apart, whoever read the other first", () => {
    const c = company(`space: twins
name: Twins
kinds:
  jobs:
    title: name
    fields: { name: { type: text } }
    values: { logged: added_at, opened: added_at }
roles: { rep: { jobs: { see: all, show: [name, opened] } } }
`);
    const done = decide(c, empty(c, "2026-12-22"), owner, [
      { do: "add", kind: "jobs", with: { name: "A" } },
    ]);
    if (!("ok" in done)) throw new Error("refused");
    const [job] = done.wrote;
    const rep = { id: "ana", owner: false, roles: [Object.keys(c.roles)[0]!] };
    expect(fieldFor(eyes(c, done.state, owner), job!, "logged")).toBeTruthy();
    expect(fieldFor(eyes(c, done.state, rep), job!, "opened")).toBeTruthy();
  });
  it("refuses what goes through a whole list for each record of a whole list", () => {
    const ranked = (more: string, see = "all") => `space: ranked
name: Ranked
kinds:
  deals:
    title: name
    fields: { name: { type: text }, score: { type: number }, starts: { type: date } }
    values:
      place: "1 + count(deals where score > this.score)"
${more}
roles: { rep: { deals: { see: "${see}", show: all } } }
`;
    const twice = "through a whole list again";
    expect(said(ranked(`      worse: "sum(deals.place where score > this.score)"`))).toContain(
      twice,
    );
    expect(said(ranked(`      worse: "count(deals where place > this.score)"`))).toContain(twice);
    // Worked out once for all it goes through.
    expect(
      company(ranked(`      above: "count(deals where score > this.place)"`)).kinds.deals,
    ).toBeDefined();
    // A figure is worked out once, whatever is done with its sums.
    expect(company(`${ranked("")}figures: { half: "round(sum(deals.place) / 2)" }`)).toBeDefined();
  });
  it("refuses a rule on who sees that goes through a whole list, where all it opens are gone through", () => {
    const seen = (see: string, more = "", place = "score") => `space: ranked
name: Ranked
kinds:
  vips: { title: name, fields: { name: { type: text }, score: { type: number } } }
  deals:
    title: name
    fields: { name: { type: text }, score: { type: number }, day: { type: date } }
    values: { place: "${place}" }
roles: { rep: { deals: { see: "${see}", show: all } } }
${more}`;
    const above = (kind: string) => `count(${kind} where score > this.score)`;
    const inside = `count(deals where ${above("deals")} < 9)`;
    const list = `screens: { main: { all: { list: deals, where: "${above("deals")} < 9" } } }`;
    const slow = "Together that takes too long";
    for (const see of ["place < 4", `${above("vips")} < 4`])
      expect(said(seen(see, "", above("deals")))).toContain(slow);
    for (const more of [`figures: { best: "${inside}" }`, list]) {
      expect(said(seen(`${above("vips")} < 4`, more))).toContain(slow);
      expect(company(seen("score < 4", more)).kinds.deals).toBeDefined();
    }
    // Going through them once is no more than their list does.
    const once = `figures: { since: "count(deals on day from earliest(deals.day) to today)" }`;
    expect(company(seen(`${above("vips")} < 4`, once)).kinds.deals).toBeDefined();
  });
  it("refuses sums of sums of sums past what the database plans in time", () => {
    const chain = (n: number, sums = (of: string) => `sum(${of})`) => `space: chain
name: Chain
kinds:
${Array.from(
  { length: n },
  (_, i) => `  k${i}:
    title: name
    fields: { name: { type: text }, n: { type: number }${i + 1 < n ? `, up: { type: link, to: k${i + 1} }` : ""} }
    values: { v: "${i === 0 ? "n" : sums(`k${i - 1}.v`)}" }`,
).join("\n")}
`;
    expect(company(chain(9)).kinds.k8).toBeDefined();
    expect(said(chain(10))).toContain("adds up something else");
    const twice = (of: string) => `sum(${of}) + sum(${of})`;
    expect(company(chain(7, twice)).kinds.k6).toBeDefined();
    expect(said(chain(8, twice))).toContain("adds up something else");
  });
  it("reads a formula of divisions inside divisions once, and refuses values stacked too high", () => {
    const things = (values: string[]) => `space: grown
name: Grown
kinds:
  things:
    title: name
    fields: { name: { type: text }, n: { type: number } }
    values:
${values.map((v, i) => `      v${i}: "${v}"`).join("\n")}
`;
    // Typed twice at each level, this takes hours.
    expect(said(things(["(".repeat(38) + "n" + " / 2 * 3)".repeat(38)]))).toBe("");
    const stacked = (high: number) =>
      things(Array.from({ length: high }, (_, i) => (i ? `v${i - 1} + 1` : "n + 1")));
    expect(said(stacked(90))).toBe("");
    expect(said(stacked(400))).toContain("too many times");
  });
});

describe("what a page works out from the cells it was given", () => {
  const c = company(`space: stays
name: Stays
kinds:
  stays:
    title: name
    currency: own
    fields:
      name: { type: text, need: true }
  notes:
    title: name
    currency: stay
    fields:
      name: { type: text, need: true }
      stay: { type: link, to: stays }
      amount: { type: money }
      who: { type: person }
      day: { type: date }
      stage_note: { type: text }
    stages: { open: {}, paid: {} }
    done: "stage = 'paid'"
    moves:
      pay: { from: [open], to: paid, only_if: { say: Give it an amount., is: "amount > 0" } }
      mine: { from: [open], to: paid, only_if: { say: Only theirs., is: "who = me" } }
      past: { from: [open], to: paid, only_if: { say: Not yet., is: "day <= today" } }
      lone: { from: [open], to: paid, only_if: { say: It has some., is: "kids = 0" } }
    values: { kids: "count(marks)" }
  marks:
    title: name
    fields:
      name: { type: text, need: true }
      note: { type: link, to: notes }
      who: { type: person }
roles:
  part: { notes: { see: all, do: [lone] }, marks: { see: "who = me" } }
  full: { notes: { see: all, show: all, in_full: [kids], do: [lone] }, marks: { see: "who = me" } }
`);
  const row = (kind: string, cells: Record<string, Raw>, stage: string | null = null) => ({
    id: `${kind}:1`,
    kind,
    rev: 1,
    stage,
    currency: null,
    cells,
  });
  const now = `${TODAY}T10:00`;
  it("offers a step by its amount, its person and today, and holds back the others", () => {
    const can = ["pay", "mine", "past"].map((id) => ({
      id,
      kind: "notes",
      label: id,
      asks: [],
      confirm: false,
    }));
    const offered = (cells: Record<string, Raw>) =>
      fitting(c, rightsOf(c, owner), row("notes", { stage: "open", ...cells }, "open"), can, {
        me: "rhea",
        now,
      });
    expect(offered({ amount: { USD: 500 }, who: "rhea", day: TODAY })).toEqual([
      "pay",
      "mine",
      "past",
    ]);
    expect(offered({ amount: { USD: 0 }, who: "zoya", day: "2026-12-23" })).toEqual([]);
  });
  it("holds back a step by a worked out value, but never by a person's own part of one", () => {
    const lone = [{ id: "lone", kind: "notes", label: "lone", asks: [], confirm: false }];
    const offered = (who: Who, kids: number) =>
      fitting(c, rightsOf(c, who), row("notes", { stage: "open", kids }, "open"), lone, {
        me: "zoya",
        now,
      }).length;
    const [part, full] = ["part", "full"].map((role) => ({
      ...owner,
      owner: false,
      roles: [role],
    }));
    expect([offered(owner, 0), offered(owner, 2)]).toEqual([1, 0]);
    expect([offered(full!, 0), offered(full!, 2)]).toEqual([1, 0]);
    expect(offered(part!, 2)).toBe(1);
  });
});

describe("what a definition says about how it looks", () => {
  it("takes a field that goes with some choices of another, and says what is wrong with one", () => {
    const body = (applies: string, more = "") => `space: visits
name: Visits
kinds:
  visits:
    title: what
    fields:
      what: { type: text, need: true }
      how: { type: choice, of: [call, meeting], start: "'call'" }
      place: { type: text, applies: ${applies}${more} }
`;
    const { place } = company(body("{ how: [meeting] }")).kinds.visits!.fields;
    expect(place!.applies).toEqual([{ field: "how", is: ["meeting"] }]);
    expect(said(body("{ how: [meting] }"))).toContain('"how" has no choice "meting"');
    expect(said(body("{ what: [x] }"))).toContain("goes by another field that is a choice");
    expect(said(body("{ how: [meeting] }", ", need: true"))).toContain("can't go with `need`");
  });
  const body = `space: desk
name: Desk
kinds:
  jobs:
    title: name
    fields: { name: { type: text, need: true }, due: { type: date } }
    stages: { open: {}, shut: {} }
    moves: { shut: { from: [open], to: shut } }
    values: { state: { is: "if(due < today, 'late', 'fine')", late: [late] } }
figures:
  rate: { is: "100 * count(jobs where stage = 'shut') / count(jobs)", unit: "%" }
  late: { is: "count(jobs where state = 'late')", late: true }
`;
  it("reads a unit and what means late", () => {
    const c = company(body);
    expect(c.figures.desk__rate!.node.ty).toMatchObject({ t: "num", unit: "%" });
    expect(c.figures.desk__late!.late).toBe(true);
    expect(c.kinds.jobs!.values.state!.late).toEqual(["late"]);
  });
  it.each([
    ["late: [late]", "late: [lte]", 'This never answers "lte".'],
    ["late: [late]", "unit: days", "Only a number has a unit."],
    ["late: [late]", "late: true", "Name the choices that mean late"],
  ])("refuses %s written as %s", (was, now, say) => {
    expect(said(body.replace(was, now))).toContain(say);
  });
});

describe("a long list of records", () => {
  it("finds what looking through it finds, in every list made from it", () => {
    let seed = 11;
    const upTo = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
    // Each is first asked about late, when many lists already go on from each other.
    const fields = ["client", ...Array.from({ length: 60 }, (_, i) => `link${i}`)];
    const rec = (n: number): Rec => ({
      id: `jobs:${n}`,
      kind: "jobs",
      rev: 1,
      stage: "",
      cur: "INR",
      f: Object.fromEntries(
        fields.map((name) => [name, upTo(5) === 0 ? null : `clients:${upTo(9)}`]),
      ),
      by: "",
      at: "",
      changed: "",
      since: "",
    });
    const lists: Rec[][] = [Array.from({ length: 20 }, (_, i) => rec(i))];
    for (let turn = 0; turn < 600; turn++) {
      const list = lists[upTo(lists.length)]!;
      const fresh = upTo(3) > 0;
      const one = rec(fresh ? list.length : upTo(list.length));
      const next = withRec(list, one, fresh);
      expect(next).toEqual(fresh ? [...list, one] : list.map((o) => (o.id === one.id ? one : o)));
      // Two lists can go on from the same one, so an earlier list is asked again after each change.
      const late = fields[Math.floor(turn / 10)]!;
      for (const [some, field] of [
        [next, "client"],
        [list, late],
        [next, late],
      ] as const) {
        const client = `clients:${upTo(9)}`;
        expect(holding(some, field, client)).toEqual(some.filter((o) => o.f[field] === client));
        const id = `jobs:${upTo(some.length + 2)}`;
        expect(recIn(some, id)).toBe(some.find((o) => o.id === id));
      }
      if (lists.length < 12) lists.push(next);
      else lists[upTo(12)] = next;
    }
  });
});

it("says so when a definition is nested too deep to read", () => {
  expect(() => yaml(`a: ${"[".repeat(5000)}${"]".repeat(5000)}`)).toThrow(
    "This definition has too many lists inside each other.",
  );
});

it("refuses money worked out to less than its smallest coin", () => {
  const priced = (each: string, start = "round(paid / qty)", mean = "round(sum(jobs.paid) / 3)") =>
    said(`space: jobs
name: Jobs
kinds:
  jobs:
    fields:
      paid: { type: money, need: true }
      qty: { type: number, need: true }
      kept: { type: money, start: "${start}" }
    values:
      each: "${each}"
      dear: "if(paid / qty < paid, 'yes', 'no')"
figures:
  mean: "${mean}"
`);
  const told = "This can come to a part of the smallest coin. Put it in round(...).";
  expect(priced("round(paid / qty)")).toBe("");
  expect(priced("paid / qty")).toBe(`kinds.jobs.values.each: ${told}`);
  expect(priced("paid * 1.5")).toBe(`kinds.jobs.values.each: ${told}`);
  expect(priced("round(paid / qty)", "paid / qty")).toBe(`kinds.jobs.fields.kept.start: ${told}`);
  expect(priced("round(paid / qty)", undefined, "sum(jobs.paid) / 3")).toBe(
    `figures.jobs__mean: ${told}`,
  );
});

it("takes words that are only spaces as nothing written", () => {
  const { c } = compile({
    space: "names",
    name: "Names",
    kinds: {
      names: { fields: { name: { type: "text", need: true }, note: { type: "text" } } },
    },
    roles: {},
  } as unknown as Def);
  const s = empty(c, "2026-12-22");
  const add = (name: string, note: string) =>
    decide(c, s, { id: "rhea", owner: true, roles: [] }, [
      { do: "add", kind: "names", with: { name, note } },
    ]);
  expect(add("", "Hi")).toMatchObject({ rule: "needs", field: "name" });
  expect(add("  ", "Hi")).toMatchObject({ rule: "needs", field: "name" });
  const kept = add("Ana", " ");
  expect("ok" in kept && kept.state.by.names![0]!.f.note).toBe(null);
});
it("lets a role take a step that makes a record, and says when it never could", () => {
  const boxes = (moved: string, rows: string) => `space: boxes
name: Boxes
kinds:
  vans:
    fields:
      sent_by: { type: person, need: true }
      how_many: { type: number, places: 0, need: true, words: Boxes }
      left_on: { type: date }
    stages: { ready: {}, gone: {} }
    moves:
      send: { from: [ready], to: gone, asks: [left_on], makes: { kind: rows, link: van, with: { how_many: how_many } } }
  rows:
    fields:
      van: { type: link, to: vans, ${moved} }
      how_many: { type: number, places: 0, need: true }
roles:
  driver:
    vans: { see: "sent_by = me", do: [send] }
    rows: { see: all, ${rows} }
`;
  const send = (c: C, given = {}) => {
    const s = world(c, [add("vans", { sent_by: "zoya", how_many: 4 })]);
    const cmd: Cmd = { do: "move", id: "vans:1", by: "send", with: given };
    return decide(c, s, person("driver"), [cmd]);
  };
  const never = (c: C) =>
    roleGaps(c)
      .problems.map(({ at, why }) => `${at}: ${why}`)
      .join();
  const day = { left_on: TODAY };
  const filled = company(boxes("auto: true", "do: [add]"));
  expect(send(filled, day)).toMatchObject({ ok: true });
  expect(send(filled)).toMatchObject({ no: "Fill in left on first.", field: "left_on" });
  expect(never(filled)).toBe("");
  const typed: Cmd = { do: "add", kind: "rows", with: { van: "vans:1", how_many: 1 } };
  expect(
    decide(
      filled,
      world(filled, [add("vans", { sent_by: "zoya", how_many: 4 })]),
      person("driver"),
      [typed],
    ),
  ).toMatchObject({ no: "You can't change that here." });
  const looks = company(boxes("auto: true", "do: []"));
  expect(send(looks, day)).toMatchObject({ rule: "role" });
  expect(never(looks)).toContain("roles.driver.vans.do.send: driver is given vans.send");
  expect(never(looks)).toContain("which they may not add");
  // Said of the role people are given, with all it brings.
  const both = company(
    `${boxes("auto: true", "do: []")}  packer: { rows: { see: all, do: [add] } }\n  lead: { also: [driver, packer] }\n`,
  );
  expect(never(both)).toBe("");
  const fixed = company(boxes("need: false", "fixed: [how_many], do: [add]"));
  expect(send(fixed, day)).toMatchObject({ rule: "role" });
  expect(never(fixed)).toContain("rows.how_many, which they may not set");
  // A step of a part is taken by whoever edits what it belongs to.
  const crates = (rows: string) =>
    company(`space: crates
name: Crates
kinds:
  loads: { title: name, fields: { name: { type: text, need: true } } }
  crates:
    fields: { load: { type: link, to: loads, need: true, part: true } }
    stages: { full: {}, lost: {} }
    moves: { lose: { from: [full], to: lost, makes: { kind: claims, link: crate } } }
  claims: { fields: { crate: { type: link, to: crates, auto: true } } }
roles:
  hand: { loads: { see: all, do: [edit] }, claims: { see: all, do: [${rows}] } }
`);
  expect(never(crates("add"))).toBe("");
  expect(never(crates(""))).toMatch(/hand is given crates.lose.*Whoever may edit loads/);
});
it("names what is written correctly and seldom means what it says", () => {
  const jobs = (moves: string, more = "") => `space: jobs
name: Jobs
kinds:
  jobs:
    fields:
      holder: { type: person }
      last: { type: person, auto: true }
      kept: { type: text, words: Kept }
    stages: { open: {}, doing: {}, done: {} }
    moves:
      start: { from: [open], to: doing }
      finish: { from: [doing], to: done }
      ${moves}
${more}`;
  const traps = (moves: string, more?: string) => trapsIn(company(jobs(moves, more)));
  expect(traps("reopen: { from: [done], to: previous }")).toEqual({ problems: [], notices: [] });
  expect(traps("note: { from: [open, doing], to: previous, asks: [kept] }").problems).toMatchObject(
    [
      {
        at: "kinds.jobs.moves.note.to",
        why: expect.stringContaining('a new one at "open" has none'),
      },
    ],
  );
  expect(traps("note: { from: [doing], to: previous, asks: [kept] }").notices.join()).toContain(
    'back to the step it was at before "doing"',
  );
  const roles = "roles: { hand: { jobs: { see: all } }, lead: { also: [hand] } }";
  expect(traps("reopen: { from: [done], to: previous }", roles).notices.join()).toContain(
    "Nobody can be given hand (comes with lead) alone",
  );
  const comma = jobs("stop: { from: [doing], to: open }").replace(
    "words: Kept }",
    "words: Kept back, still to come, later }",
  );
  expect(said(comma)).toBe(
    'jobs: kinds.jobs.fields.kept: "still to come" stands alone here, because a comma ended the words of `words` before it. Put them in quotes: words: "Kept back, still to come, later".',
  );
  // What a step clears can be kept by the same step, and asked about by it.
  const c = company(
    jobs(
      'give_up: { from: [doing], to: open, clears: [holder], sets: { last: holder }, only_if: { say: Not yours., is: "holder = me" } }',
    ),
  );
  const s = world(c, [
    add("jobs", { holder: "rhea" }, "a"),
    { do: "move", id: "$a", by: "start" },
    { do: "move", id: "$a", by: "give_up" },
  ]);
  expect(s.by.jobs![0]!.f).toMatchObject({ holder: null, last: "rhea" });
});
describe("a step nobody takes on what they entered", () => {
  const slips = (is: string, by = "me") => `space: slips
name: Slips
kinds:
  slips:
    title: what
    fields:
      what: { type: text, need: true }
      amount: { type: money, need: true }
      helper: { type: person }
      entered_by: { type: person, auto: true, start: me }
      amount_by: { type: person, who_set: amount }
    stages: { entered: {}, approved: {} }
    moves:
      correct: { from: [entered], to: entered, asks: [amount], sets: { entered_by: ${by} } }
      approve: { from: [entered], to: approved, only_if: { say: Not your own., is: "${is}" } }
      undo: { from: [approved], to: entered }
      copy: { from: [entered, approved], to: entered, makes: { kind: slips, with: { what: what, amount: amount } } }
`;
  const SAFE = "added_by != me and entered_by != me and amount_by != me";
  const who = (id: string): Who => ({ id, owner: true, roles: [] });
  const did = (c: C, s: State, id: string, ...cmds: Cmd[]) => saved(decide(c, s, who(id), cmds));
  const may = (c: C, s: State, id: string, slip = "slips:1") =>
    "ok" in decide(c, s, who(id), [{ do: "move", id: slip, by: "approve" }]);

  it("isn't passed on by a correction, a copy, or taking one back", () => {
    const c = company(slips(SAFE));
    const entered = did(c, empty(c, TODAY), "ana", add("slips", { what: "Crane", amount: 900 }));
    const corrected = did(c, entered, "ben", {
      do: "move",
      id: "slips:1",
      by: "correct",
      with: { amount: 700 },
    });
    expect(["ana", "ben", "cara"].map((id) => may(c, corrected, id))).toEqual([false, false, true]);
    // Approved and taken back again, nobody's part in it is forgotten.
    const again = did(
      c,
      did(c, corrected, "cara", { do: "move", id: "slips:1", by: "approve" }),
      "cara",
      { do: "move", id: "slips:1", by: "undo" },
    );
    expect(["ana", "ben", "cara"].map((id) => may(c, again, id))).toEqual([false, false, true]);
    // A copy is entered by whoever made it.
    const copied = did(c, corrected, "ben", { do: "move", id: "slips:1", by: "copy" });
    expect(["ben", "cara"].map((id) => may(c, copied, id, "slips:2"))).toEqual([false, true]);
  });

  it("is refused in a definition where who entered it can change hands", () => {
    const why = (is: string) =>
      trapsIn(company(slips(is))).problems.map((one) => [one.at, one.why]);
    expect(why("entered_by != me")).toEqual([
      ["kinds.slips.moves.approve.only_if", expect.stringContaining("added_by != me")],
    ]);
    expect(why("amount_by != me")).toHaveLength(1);
    expect(why("not (entered_by = me)")).toHaveLength(1);
    expect(why(SAFE)).toEqual([]);
    expect(why("added_by != me")).toEqual([]);
    // Beside it in every way through, or it doesn't hold.
    expect(why("added_by != me or entered_by != me")).toHaveLength(1);
    expect(why("blank(helper) or entered_by != me and added_by != me")).toEqual([]);
    expect(why("added_by != me and (blank(helper) or entered_by != me)")).toEqual([]);
    // Handing it to anyone, not only to whoever takes the step.
    const handed = (by: string) => trapsIn(company(slips("entered_by != me", by))).problems;
    expect(handed("helper")).toHaveLength(1);
    expect(handed("added_by")).toEqual([]);
    const ready = [
      "bank",
      "clients",
      "deals",
      "invoices",
      "overview",
      "plans",
      "projects",
      "spending",
      "tasks",
    ];
    const { c } = compileSources(ready.map(starter));
    expect(trapsIn(c).problems).toEqual([]);
  });
});
it("takes the best and the worst of a number, blank while there is none", () => {
  const marks = (more = "", school = "") => `space: school
name: School
kinds:
  pupils:
    title: name
    fields: { name: { type: text, need: true }, owner_note: { type: text } }
    values: { best: "max(marks.mark)", worst: "min(marks.mark where mark > 0)" }
  marks:
    fields:
      pupil: { type: link, to: pupils, need: true }
      mark: { type: number, places: 1, signed: true }
      seen: { type: choice, of: ["yes", "no"], start: "'no'" }
    done: "seen = 'yes'"
    waits: { on: ${more || "owners"} }
figures: { top: "max(marks.mark)" }
${school}`;
  const c = company(marks());
  const s = world(c, [
    add("pupils", { name: "Ana" }, "a"),
    add("pupils", { name: "Ben" }),
    ...[71.5, null, -3, 64].map((mark) => add("marks", { pupil: "$a", mark })),
  ]);
  expect(["best", "worst"].map((name) => value(c, s, "pupils:1", name))).toEqual([71.5, 64]);
  expect(value(c, s, "pupils:2", "best")).toBe(null);
  expect(run(cx(c, s), c.figures.school__top!.node)).toBe(71.5);
  expect(parity(c, [s]).differ).toBeUndefined();
  expect(said(marks().replace("max(marks.mark)", "max(marks.seen)"))).toContain(
    '"max" needs a number or an amount',
  );
  // It can wait on the owners by name, and only where no role is called that.
  expect(view(c, s, owner).waits[0]).toMatchObject({ role: "owners" });
  expect(said(marks("nobody"))).toContain('Nobody here is called "nobody"');
  expect(said(marks("owners", "roles: { owners: { pupils: { see: all } } }"))).toContain(
    "owners can't open marks",
  );
  // What one Space adds to another's kind is written as it is at home.
  const more = `space: club
name: Club
uses:
  pupils: { values: { hopeful: { is: "if(best > 60, 'yes', 'no')", words: Could join, late: true } } }
kinds: {}
`;
  const both = company(marks(), more);
  expect(both.kinds.pupils!.values.hopeful).toMatchObject({ late: true });
  expect(value(both, s, "pupils:1", "hopeful")).toBe("yes");
  expect(itselfSays({ c, spaces: ["school"], home: "INR" })).toEqual([
    "Asks the owners about marks until one answers.",
  ]);
});
it("asks whether something that is over should still be given new ones", () => {
  const sites = (stages: string, more = "") =>
    closedNotes(
      company(`space: sites
name: Sites
kinds:
  sites:
    fields: { name: { type: text, need: true } }
    stages: { open: {}, ${stages} }
    moves: { close: { from: [open], to: closed } }
    done: "stage = 'closed'"
  bills: { fields: { site: { type: link, to: sites, need: true } }${more} }
`),
    );
  const [asks] = sites("closed: {}");
  expect(asks).toContain('New bills can still be added to sites at "closed".');
  const paste = JSON.parse(/\{.*\}/.exec(asks!)![0]) as { set: Record<string, unknown> };
  const only = JSON.stringify(paste.set["kinds.bills.only_if"]);
  expect(sites("closed: { locks: true }", `, only_if: ${only}`)).toEqual([]);
});
it("says when a role never sees a list, and only loses the order when just that is hidden", () => {
  const jobs = (show: string, more = "") =>
    company(`space: jobs
name: Jobs
kinds:
  jobs:
    title: what
    fields: { what: { type: text, need: true }, due: { type: date } }
    stages: { open: {}, done: {} }
    moves: { finish: { from: [open], to: done } }
    done: "stage = 'done'"
roles:
  hand: { jobs: { see: all, show: [${show}], do: [add] } }
screens:
  home:
    open: { list: jobs, where: "stage = 'open'", show: [what], sort: due }
${more}`);
  const all = "    all: { instead_of: open, list: jobs, show: [what], sort: -due }\n";
  const [lost] = roleGaps(jobs("what, due")).problems;
  expect(lost!.at).toBe("roles.hand.jobs.show");
  expect(lost!.why).toContain("screens.home.open goes by jobs.stage");
  expect(lost!.why).toContain("Add stage to `show` in roles.hand.jobs");
  expect(roleGaps(jobs("what, due", all)).problems).toEqual([]);
  expect(roleGaps(jobs("what, due", all)).notices.join()).toContain(
    "isn't shown screens.home.open",
  );
  expect(roleGaps(jobs("what, due, stage"))).toEqual({ problems: [], notices: [] });
  // When a job reached its step goes with the step; nothing else a list goes by does.
  const since = (show: string, test: string) =>
    jobs(show, `    lately: { list: jobs, show: [what], where: "${test}" }\n`);
  const lately = "stage = 'done' and stage_since >= today - 14";
  const some = since("what, due, stage", lately);
  const ended: Cmd = { do: "move", id: "jobs:1", by: "finish" };
  const held = world(some, [
    add("jobs", { what: "Ended" }),
    add("jobs", { what: "Not yet" }),
    ended,
  ]);
  expect(view(some, held, person("hand")).lists["jobs__home.lately"]!.count).toBe(1);
  expect(parity(some, [held]).differ).toBeUndefined();
  const lists = (one: C) => Object.keys(view(one, world(one, []), person("hand")).lists).join();
  expect(lists(some)).toContain("home.lately");
  expect(roleGaps(some).notices).toEqual([]);
  expect(lists(since("what, due", "stage_since >= today - 14"))).not.toContain("home.lately");
  expect(lists(since("what, stage", `${lately} and due > today`))).not.toContain("home.lately");
  expect(lists(since("what, due, stage", "changed_at >= today - 14"))).not.toContain("lately");
  const c = jobs("what, stage");
  expect(roleGaps(c).problems).toEqual([]);
  expect(roleGaps(c).notices.join()).toContain(
    "without its order, since they aren't shown jobs.due",
  );
  const s = world(c, [
    add("jobs", { what: "Later", due: "2027-02-01" }),
    add("jobs", { what: "Sooner", due: "2027-01-01" }),
  ]);
  const names = (who: Who) => view(c, s, who).lists["jobs__home.open"]!.rows.map((row) => row.what);
  expect(names(owner)).toEqual(["Sooner", "Later"]);
  expect(names(person("hand"))).toEqual(["Later", "Sooner"]);
  expect(parity(c, [s]).differ).toBeUndefined();
});

it("keeps each of several things in one booking at a time", () => {
  const visits = (rule: string) => `space: visits
name: Visits
kinds:
  visits:
    fields:
      who: { type: person, need: true }
      room: { type: text }
      starts: { type: date, time: true, need: true, lasts: minutes }
      minutes: { type: number, places: 0, unit: min, need: true, start: "45" }
    stages: { booked: {}, cancelled: {} }
    moves: { cancel: { from: [booked], to: cancelled } }
    apart: { ${rule}, from: starts, to: starts + minutes, where: "stage != 'cancelled'", say: Taken. }
`;
  const c = company(visits("each: [who, room]"));
  const visit = (who: string, room: string | null, at: string) =>
    add("visits", { who, room, minutes: 45, starts: `2026-12-22T${at}` });
  const s = world(c, [visit("dev", "Blue", "09:00")]);
  const next = (who: string, room: string | null, at: string) =>
    decide(c, s, owner, [visit(who, room, at)]);
  const taken = { no: "Taken.", rule: "apart", field: "starts", fix: ["visits:1"] };
  expect(next("dev", "Green", "09:30")).toMatchObject(taken);
  expect(next("zoya", "Blue", "09:30")).toMatchObject(taken);
  expect(next("dev", null, "09:30")).toMatchObject(taken);
  expect(next("zoya", "Green", "09:30")).toMatchObject({ ok: true });
  expect(next("zoya", null, "09:30")).toMatchObject({ ok: true });
  expect(next("dev", "Blue", "09:45")).toMatchObject({ ok: true });
  expect(said(visits("each: [who], by: [room]"))).toContain("either `by` or `each`");
  expect(said(visits("by: [who]").replace("by: [who], ", ""))).toContain("either `by` or `each`");
});

it("counts a booking with no hour as the whole day when two may not overlap", () => {
  const rooms = (fields: string, rule: string) =>
    company(`space: rooms
name: Rooms
kinds:
  stays:
    fields:
      room: { type: text, need: true }
      ${fields}
    ${rule}
`);
  const apart = rooms(
    "from: { type: date, time: true, need: true }\n      to: { type: date, time: true, need: true }",
    'apart: { by: [room], from: from, to: to, say: "That room is taken." }',
  );
  const both = (c: C, a: Record<string, string>, b: Record<string, string>) =>
    "no" in
    decide(c, empty(c, TODAY), owner, [
      add("stays", { room: "Blue", ...a }),
      add("stays", { room: "Blue", ...b }),
    ]);
  const day = { from: "2026-12-22", to: "2026-12-22" };
  const next = { from: "2026-12-23", to: "2026-12-23" };
  expect(both(apart, day, day)).toBe(true);
  expect(both(apart, day, { from: "2026-12-22T10:00", to: "2026-12-22T11:00" })).toBe(true);
  expect(both(apart, { from: "2026-12-20", to: "2026-12-22" }, day)).toBe(true);
  expect(both(apart, day, next)).toBe(false);
  expect(both(apart, next, { from: "2026-12-22T10:00", to: "2026-12-23T00:00" })).toBe(false);

  for (const [unit, long, taken] of [
    ["min", 60, false],
    ["days", 1, false],
    ["days", 2, true],
  ] as const) {
    const c = rooms(
      `at: { type: date, time: true, need: true, lasts: long }
      long: { type: number, unit: ${unit}, start: "${long}" }`,
      "unique: [room, at]",
    );
    const on = `${long} ${unit}`;
    expect(both(c, { at: "2026-12-22" }, { at: "2026-12-22" }), on).toBe(true);
    expect(both(c, { at: "2026-12-22" }, { at: "2026-12-22T18:00" }), on).toBe(true);
    expect(both(c, { at: "2026-12-22" }, { at: "2026-12-23" }), on).toBe(taken);
  }
});

describe("words with a shape of their own where the company is", () => {
  const c = company(`space: sites
name: Sites
kinds:
  sites:
    fields:
      at: { type: text, as: place }
      others: { type: text, as: place, many: true }
      tax: { type: text, as: tax_number }
      bank: { type: text, as: bank_code }
      post: { type: text, as: postcode }
      any: { type: text }
    values:
      state: "state_of(at)"
      tax_state: "state_of(tax)"
      any_state: "state_of(any)"
      away: "if(not blank(at) and blank(state_of(at)), 'yes', 'no')"
`);
  const within = (country: string | null): State => ({
    ...empty(c, TODAY),
    company: { country },
  });
  const kept = (field: string, given: unknown, country: string | null = "IN") => {
    const a = decide(c, within(country), owner, [add("sites", { [field]: given })]);
    return "no" in a ? a.no : saved(a).by.sites![0]!.f[field];
  };

  it("keeps a place by its one name, however it was written", () => {
    for (const text of [
      "Karnataka",
      " karnataka ",
      "KARNATAKA",
      "29",
      "29-Karnataka",
      "Karnataka (29)",
      "KA",
    ])
      expect(kept("at", text), text).toBe("Karnataka");
    expect(kept("at", "Orissa")).toBe("Odisha");
    expect(kept("at", "Jammu & Kashmir")).toBe("Jammu and Kashmir");
    expect(kept("at", "UAE")).toBe("United Arab Emirates");
    expect(kept("at", "united states of america")).toBe("United States");
    expect(kept("others", ["goa", "Kerala"])).toEqual(["Goa", "Kerala"]);
    expect(kept("at", "Upstairs", "GB")).toBe("Upstairs");
    expect(kept("at", "Upstairs", null)).toBe("Upstairs");
  });

  it("refuses a misspelt place and names the ones it could be", () => {
    expect(kept("at", "Karnatka")).toBe(
      'There is no place called "Karnatka". Did you mean Karnataka?',
    );
    // A state's own code is read at home, though a country abroad shares it.
    expect(kept("at", "GA")).toBe("Goa");
    expect(kept("others", ["Goa", "Karnatka"])).toContain("Karnataka");
  });

  it("checks a number against the shape it has in the company's country, and no other", () => {
    expect(kept("tax", "29ABCDE1234F1Z5")).toBe("29ABCDE1234F1Z5");
    expect(kept("tax", " 29 abcde1234f1z5 ")).toBe("29ABCDE1234F1Z5");
    expect(kept("tax", "29ABCDE1234F1Z")).toBe(
      "That isn't a GSTIN. It has 15 letters and digits, like 29ABCDE1234F1Z5.",
    );
    expect(kept("tax", "GB 123 4567 89", "GB")).toBe("GB 123 4567 89");
    expect(kept("tax", "anything", null)).toBe("anything");
    expect(kept("bank", "hdfc0001234")).toBe("HDFC0001234");
    expect(kept("bank", "HDFC1234")).toMatch(/^That isn't an IFSC\./);
    expect(kept("post", "560 001")).toBe("560001");
    expect(kept("post", "056001")).toMatch(/^That isn't a PIN code\./);
  });

  it("reads the state a place or a number is in, the same in both readers", () => {
    const s = within("IN");
    const one = (given: Record<string, unknown>) => {
      const after = saved(decide(c, s, owner, [add("sites", given)]));
      const r = after.by.sites![0]!;
      const { values } = c.kinds.sites!;
      return Object.fromEntries(
        Object.values(values).map((v) => [v.name, run(cx(c, after, "rhea"), v.node, r)]),
      );
    };
    expect(one({ at: "Karnataka", tax: "27ABCDE1234F1Z5" })).toEqual({
      state: "Karnataka",
      tax_state: "Maharashtra",
      any_state: null,
      away: "no",
    });
    expect(one({ at: "Japan", any: "29ABCDE1234F1Z5" })).toMatchObject({
      state: null,
      any_state: "Karnataka",
      away: "yes",
    });
    // Two digits at the front of some other number say nothing.
    expect(one({ any: "12-3456789" })).toMatchObject({ any_state: null, away: "no" });
  });

  it("reads the days out of terms that say only that, the same in both readers", () => {
    const c = company(`space: a
name: A
kinds:
  k:
    fields: { terms: { type: text } }
    values: { due_in: "days_in(terms)" }
`);
    const days = (terms: string) => {
      const after = saved(decide(c, empty(c, TODAY), owner, [add("k", { terms })]));
      return run(cx(c, after, "rhea"), c.kinds.k!.values.due_in!.node, after.by.k![0]!);
    };
    for (const terms of [" Net 15 ", "net-15", "NET15", "15 days", "15-day", "Within 15 days"])
      expect(days(terms), terms).toBe(15);
    for (const terms of [
      "50% now, net 30",
      "2/10 net 30",
      "2 weeks",
      "On receipt",
      "15",
      "15th",
      "Day 15",
      "7-9 days",
      "Net 1 5",
      "15 days, net 5",
      "Net 1500",
      "Order 15",
    ])
      expect(days(terms), terms).toBeNull();
  });

  it("takes only words in state_of", () => {
    expect(
      said(`space: a
name: A
kinds:
  k:
    fields: { n: { type: number }, t: { type: text, as: plaice } }
    values: { s: "state_of(n)" }
`),
    ).toMatch(/state_of|as "plaice"/);
  });
});

describe("working days", () => {
  const LEAVE = `space: leave
name: Leave
kinds:
  requests:
    title: why
    fields:
      why: { type: text }
      first_day: { type: date, need: true }
      last_day: { type: date, need: true }
      days_off: { type: number, places: 1, unit: days, need: true, start: "workdays(first_day, last_day)" }
      asked_at: { type: date, time: true }
      within: { type: number, places: 0, signed: true }
    stages: { asked: {}, approved: {}, cancelled: {} }
    moves:
      approve: { from: [asked], to: approved, only_if: { say: Too soon., is: "first_day > add_workdays(today, 1)" } }
      cancel: { from: [asked, approved], to: cancelled }
    values:
      worked: "workdays(first_day, last_day)"
      reply_by: "add_workdays(asked_at, within)"
      due: "add_workdays(first_day, within)"
      answer_by: "add_workhours(asked_at, within)"
      took: "workhours(asked_at, answer_by)"
    rules:
      some_days: { say: Those are all days off already., is: "days_off > 0" }
      fits: { say: That is more working days than there are., is: "days_off <= workdays(first_day, last_day)" }
figures: { away: "sum(requests.days_off on first_day where workdays(first_day, last_day) > 1)" }
`;
  const c = company(LEAVE);
  const at = (company: State["company"], today = "2026-12-10"): State => ({
    ...empty(c, today),
    ...(company ? { company } : {}),
  });
  const ask = (s: State, given: Record<string, unknown>) =>
    decide(c, s, owner, [add("requests", given)]);
  const read = (s: State, name: string) =>
    run(cx(c, s, "rhea"), c.kinds.requests!.values[name]!.node, s.by.requests![0]!);

  it("leaves out days off and holidays, both ends counted", () => {
    const span = { first_day: "2026-12-18", last_day: "2026-12-21" };
    expect(read(saved(ask(at(undefined), span)), "worked")).toBe(2);
    const holiday = at({ holidays: ["2026-12-21"] });
    expect(read(saved(ask(holiday, span)), "worked")).toBe(1);
    expect(read(saved(ask(at({ days_off: ["fri", "sat"] }), span)), "worked")).toBe(2);
    expect(read(saved(ask(at({ days_off: [] }), span)), "worked")).toBe(4);
    // Half days still go in by hand, and a weekend alone is refused in the Space's own words.
    expect("ok" in ask(at(undefined), { ...span, days_off: 1.5 })).toBe(true);
    expect(ask(at(undefined), { ...span, days_off: 3 })).toMatchObject({ rule: "fits" });
    expect(ask(at(undefined), { first_day: "2026-12-19", last_day: "2026-12-20" })).toMatchObject({
      no: "Those are all days off already.",
    });
  });

  it("finds the day some working days on, and back, and keeps the hour", () => {
    const due = (first_day: string, within: number | null, company?: State["company"]) =>
      read(
        saved(ask(at(company), { first_day, last_day: "2027-01-20", days_off: 1, within })),
        "due",
      );
    expect(due("2026-12-18", 1)).toBe("2026-12-21");
    expect(due("2026-12-18", 2, { holidays: ["2026-12-21"] })).toBe("2026-12-23");
    expect(due("2026-12-19", 1)).toBe("2026-12-21");
    expect(due("2026-12-21", -1)).toBe("2026-12-18");
    expect(due("2026-12-20", -1)).toBe("2026-12-18");
    expect(due("2026-12-19", 0)).toBe("2026-12-19");
    expect(due("2026-12-18", null)).toBe(null);
    const s = saved(
      ask(at(undefined), {
        first_day: "2026-12-18",
        last_day: "2026-12-18",
        asked_at: "2026-12-18T16:30",
        within: 2,
      }),
    );
    expect(read(s, "reply_by")).toBe("2026-12-22T16:30");
  });

  it("counts hours only while the company is open", () => {
    const answer = (asked_at: string, within: number, company?: State["company"]) => {
      const given = { first_day: "2026-12-18", last_day: "2027-01-20", days_off: 1 };
      const s = saved(ask(at(company), { ...given, asked_at, within }));
      return [read(s, "answer_by"), read(s, "took")];
    };
    // Nine to five until it says otherwise. The 18th is a Friday.
    expect(answer("2026-12-18T10:20", 4)).toEqual(["2026-12-18T14:20", 4]);
    expect(answer("2026-12-18T15:00", 2)).toEqual(["2026-12-18T17:00", 2]);
    expect(answer("2026-12-18T15:00", 4)).toEqual(["2026-12-21T11:00", 4]);
    expect(answer("2026-12-19T23:10", 1)).toEqual(["2026-12-21T10:00", 1]);
    const shop = {
      hours: ["10:00", "20:30"],
      days_off: ["sun"],
      holidays: ["2026-12-21"],
    } as const;
    expect(answer("2026-12-18T20:00", 11, shop)).toEqual(["2026-12-19T20:30", 11]);
    expect(answer("2026-12-18T20:00", 12, shop)).toEqual(["2026-12-22T11:00", 12]);
    expect(answer("2026-12-22T10:30", -1, shop)).toEqual(["2026-12-19T20:00", 0]);
    expect(answer("2026-12-18T20:00", 0)).toEqual(["2026-12-18T20:00", 0]);
  });

  it("keeps what is stored when a holiday is added later, and never holds it against the record", () => {
    const before = saved(ask(at(undefined), { first_day: "2026-12-18", last_day: "2026-12-21" }));
    const after = { ...before, company: { holidays: ["2026-12-21"] } };
    expect(after.by.requests![0]!.f.days_off).toBe(2);
    expect(read(after, "worked")).toBe(1);
    const move = (by: string): Cmd => ({ do: "move", id: "requests:1", by });
    const approved = saved(decide(c, after, owner, [move("approve")]));
    expect("ok" in decide(c, approved, owner, [move("cancel")])).toBe(true);
  });

  it("agrees with counting day by day, in both readers, on spans made up at random", () => {
    const week = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
    const { below, chance } = randomly(7);
    const day = (n: number) => addDate("2025-06-01", n, "days")!;
    for (let round = 0; round < 12; round++) {
      const days_off = week.filter(() => chance(0.3)).slice(0, 6);
      const holidays = Array.from({ length: round * 4 }, () => day(below(900)));
      const opens = below(1000);
      const shuts = opens + 1 + below(1439 - opens);
      const clock = (minute: number) =>
        `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
      const hours = [clock(opens), clock(shuts)] as const;
      const isOff = (d: string) =>
        holidays.includes(d) ||
        (days_off as ReadonlyArray<string>).includes(week[(Date.parse(d) / 864e5 + 4) % 7]!);
      let s = at({ days_off, holidays, hours }, "2026-08-01");
      for (let i = 0; i < 40; i++) {
        const from = below(800);
        const [first_day, last_day] = [day(from), day(from + below(60) - 5)];
        const within = below(41) - 20;
        const given = {
          first_day,
          last_day,
          days_off: 1,
          within,
          asked_at: `${last_day}T${clock((i * 397) % 1440)}`,
        };
        const r = {
          ...saved(ask(at({ days_off: [] }), { first_day, last_day: first_day })).by.requests![0]!,
        };
        s = put(s, { ...r, id: `requests:${i + 1}`, f: { ...r.f, ...given } }, true);
        const x = cx(c, s, "rhea");
        const said = (name: string) =>
          run(x, c.kinds.requests!.values[name]!.node, s.by.requests![i]!);
        let worked = 0;
        for (let d = first_day; d <= last_day; d = addDate(d, 1, "days")!) if (!isOff(d)) worked++;
        const onward = (start: string) => {
          let d = start;
          for (let left = Math.abs(within); left > 0; left -= isOff(d) ? 0 : 1)
            d = addDate(d, Math.sign(within), "days")!;
          return d;
        };
        const told = `${first_day} ${last_day} ${within} ${days_off.join()} ${holidays.join()}`;
        expect(said("worked"), told).toBe(worked);
        expect(said("due"), told).toBe(onward(first_day));
        expect(said("reply_by"), told).toBe(`${onward(last_day)}${given.asked_at.slice(10)}`);
        let [d, minute] = [last_day, (i * 397) % 1440];
        const ahead = within > 0;
        for (let left = Math.abs(within) * 60; left > 0;) {
          const [from, to] = ahead
            ? [Math.max(minute, opens), shuts]
            : [opens, Math.min(minute, shuts)];
          const some = isOff(d) ? 0 : Math.max(0, Math.min(left, to - from));
          left -= some;
          if (left === 0) minute = ahead ? from + some : to - some;
          else [d, minute] = ahead ? [addDate(d, 1, "days")!, 0] : [addDate(d, -1, "days")!, 1440];
        }
        expect(said("answer_by"), told).toBe(`${d}T${clock(minute)}`);
        expect(said("took"), told).toBe(Math.max(0, within));
      }
      expect(parity(c, [s]).differ).toBeUndefined();
    }
  });

  it("refuses what it can't count, in words that say what to write", () => {
    const value = (is: string) =>
      said(LEAVE.replace('worked: "workdays(first_day, last_day)"', `worked: "${is}"`));
    expect(value("add_workdays(first_day, days_off)")).toMatch(/whole days.*places: 0/);
    expect(value("workdays(first_day)")).toContain("workdays takes 2 parts, not 1.");
    expect(value("workdays(first_day, 3)")).toContain("The second part of workdays");
    expect(value("workhours(first_day, asked_at)")).toMatch(/needs a time of day.*plain day/);
    const story = (details: string) =>
      playExamples(
        company(`${LEAVE}examples:
  - say: One
    today: 2026-12-10
    company: ${details}
    steps:
      - { add: requests, as: a, with: { first_day: 2026-12-18, last_day: 2026-12-21 } }
      - { expect: { a.days_off: 1 } }
`),
      ).join("\n");
    expect(story("{ holidays: [2026-12-21] }")).toBe("");
    expect(story("{ days_off: [sunday], holidays: [2026-12-21] }")).toContain('"sunday"');
    expect(story("{ holidays: [Christmas] }")).toContain('"Christmas"');
    expect(story('{ holidays: [2026-12-21], hours: ["18:00", "09:00"] }')).toContain(
      "opens and shuts",
    );
  });
});

describe("what is kept as it was", () => {
  const ana = (...roles: string[]): Who => ({ id: "ana", owner: false, roles });
  /** Does each of these in turn, and stops at one that is refused. */
  const after = (c: C, cmds: ReadonlyArray<Cmd>, from = empty(c, TODAY)) =>
    cmds.reduce((s, cmd) => {
      const done = decide(c, s, owner, [cmd]);
      if (!("ok" in done)) throw new Error(JSON.stringify(done));
      return done.state;
    }, from);
  const refused = (answer: Answer) => {
    if (!("no" in answer)) throw new Error("It was let through.");
    return answer;
  };
  const add = (kind: string, fields: Record<string, unknown>): Cmd => ({
    do: "add",
    kind,
    with: fields,
  });

  it("tells whoever may know which month is closed, with it to open, and only its words to others", () => {
    const c = company(STUDIO);
    const month = { name: "November", starts: "2026-11-01", ends: "2026-11-30" };
    const s = after(c, [
      add("people", { name: "Ana", rate: 1000 }),
      add("months", month),
      add("hours", { what: "Logo", who: "people:1", day: "2026-11-30", spent: 1 }),
      { do: "move", id: "months:1", by: "close" },
    ]);
    const late = [add("hours", { what: "Late", who: "people:1", day: "2026-11-02", spent: 1 })];
    expect(refused(decide(c, s, owner, late))).toMatchObject({
      no: "That month is closed.",
      rule: "closed",
      field: "day",
    });
    const fix: Cmd = { do: "edit", id: "hours:1", with: { spent: 2 } };
    expect(refused(decide(c, s, owner, [fix])).fix).toEqual(["months:1"]);
    expect(refused(decide(c, s, person("team"), [fix]))).toMatchObject({
      no: "That month is closed.",
      rule: "hidden",
    });
    // Opened, put right and closed again in one request, by whoever may.
    const steps: ReadonlyArray<Cmd> = [
      { do: "move", id: "months:1", by: "reopen" },
      fix,
      { do: "move", id: "months:1", by: "close" },
    ];
    expect(decide(c, s, owner, steps)).toMatchObject({ ok: true });
  });

  it("shuts what links to a sent bill, and its parts, but not the step that was left open", () => {
    const c = company(BILLS);
    const hour = { what: "Logo", who: "people:1", bill: "bills:1", spent: 1 };
    const s = after(c, [
      add("people", { name: "Ana", rate: 1000 }),
      add("bills", { name: "First" }),
      add("hours", hour),
      add("hours", { ...hour, bill: null }),
      add("notes", { hour: "hours:1", text: "Long" }),
      { do: "move", id: "bills:1", by: "send" },
    ]);
    const stops: ReadonlyArray<Cmd> = [
      { do: "edit", id: "hours:1", with: { bill: null } },
      { do: "edit", id: "hours:2", with: { bill: "bills:1" } },
      { do: "move", id: "hours:1", by: "agree" },
      { do: "reverse", id: "hours:1" },
      { do: "edit", id: "notes:1", with: { text: "Short" } },
      add("notes", { hour: "hours:1", text: "More" }),
    ];
    for (const cmd of stops)
      expect(refused(decide(c, s, owner, [cmd])), JSON.stringify(cmd)).toMatchObject({
        no: "These hours are billed.",
        rule: "closed",
      });
    expect(decide(c, s, owner, [{ do: "move", id: "hours:1", by: "praise" }])).toMatchObject({
      ok: true,
    });
    // Whoever can't open bills reads no more than that a rule stops it, and the card says so.
    const [first] = stops;
    expect(refused(decide(c, s, person("team"), [first!])).no).toBe(PLAIN);
    const notes = roleNotes(c, "team", proveRole(c, "team", checksOf(c).when)).join();
    expect(notes).toContain("hours.closed. It only says a rule doesn't allow it");
    expect(
      refused(decide(c, s, owner, [{ do: "edit", id: "bills:1", with: { name: "x" } }])).no,
    ).toBe("This is at “Sent”, where nothing can be changed.");
  });

  it("keeps a rate through a rise and takes the other's when it was somebody else", () => {
    const c = company(STUDIO);
    const s = after(c, [
      add("people", { name: "Ana", rate: 1000 }),
      add("people", { name: "Ben", rate: 2000 }),
      add("hours", { what: "Logo", who: "people:1", spent: 1 }),
      { do: "edit", id: "people:1", with: { rate: 1500 } },
      { do: "edit", id: "hours:1", with: { what: "Site" } },
    ]);
    expect(s.by.hours![0]!.f.rate).toBe(1000);
    const moved = after(c, [{ do: "edit", id: "hours:1", with: { who: "people:2" } }], s);
    expect(moved.by.hours![0]!.f.rate).toBe(2000);
  });

  it("lets the desk finish a visit without a share to be seen, and its stylist see it", () => {
    const c = company(SALON);
    const visit = { client: "Bea", stylist: "stylists:1", starts: "2026-12-22T10:00" };
    const s = after(c, [
      add("stylists", { name: "Ana", person: "ana", share: 40 }),
      add("visits", { ...visit, minutes: 30, price: 10_000 }),
    ]);
    const done = decide(c, s, person("desk"), [{ do: "move", id: "visits:1", by: "finish" }]);
    if (!("ok" in done)) throw new Error(JSON.stringify(done));
    const later = after(c, [{ do: "edit", id: "stylists:1", with: { share: 50 } }], done.state);
    const [atDesk] = view(c, later, person("desk")).records.visits!;
    expect(atDesk).toMatchObject({ client: "Bea" });
    expect(Object.keys(atDesk!)).not.toContain("share_then");
    expect(Object.keys(atDesk!)).not.toContain("earned");
    expect(view(c, later, ana("stylist")).records.visits).toMatchObject([
      { share_then: 40, earned: 4000 },
    ]);
  });

  it.each([false, true])(
    "does not clear repeated when reversing a lookalike hand-typed task while own repeatOf child is alive (renameChild=%s)",
    (renameChild) => {
      const c = company(`space: chores
name: Chores
kinds:
  tasks:
    title: what
    fields:
      what: { type: text, need: true }
      due: { type: date, need: true }
      repeat_every: { type: choice, of: [month] }
    stages:
      open: {}
      done: {}
    moves:
      finish: { from: [open], to: done }
      reopen: { from: [done], to: open }
    repeats: { on: due, every: repeat_every, when: "stage = 'done'" }
`);
      let s = after(c, [
        add("tasks", { what: "Rent", due: "2027-01-31", repeat_every: "month" }),
        { do: "move", id: "tasks:1", by: "finish" },
      ]);
      if (renameChild) {
        s = after(c, [{ do: "edit", id: "tasks:2", with: { what: "February Rent" } }], s);
      }
      s = after(c, [add("tasks", { what: "Rent", due: "2027-02-28", repeat_every: "month" })], s);
      s = after(
        c,
        [
          { do: "move", id: "tasks:1", by: "reopen" },
          { do: "reverse", id: "tasks:3" },
        ],
        s,
      );
      expect(s.by.tasks!.find((r) => r.id === "tasks:1")?.repeated).toBe(true);
      s = after(c, [{ do: "move", id: "tasks:1", by: "finish" }], s);
      expect(s.by.tasks!.filter((r) => !r.undone).map((r) => r.id)).toEqual(["tasks:1", "tasks:2"]);
    },
  );
});

it("loads a live Space with a legacy decimal formula, but rejects it for publication", () => {
  const def: Def = {
    space: "school",
    name: "School",
    kinds: {
      classes: {
        title: "name",
        fields: {
          name: { type: "text" },
          sessions: { type: "number" },
          weeks: { type: "number" },
          weekly: { type: "number", places: 2, start: "sessions / weeks" },
        },
      },
    },
  };
  expect(compile(def).problems[0]?.message).toContain("more decimals");
  const { c, problems } = compile(def, true);
  expect(problems).toEqual([]);
  expect(c.unruled).not.toBe(true);
  expect(
    decide(c, empty(c, TODAY), owner, [add("classes", { name: "Piano", sessions: 3, weeks: 2 })]),
  ).toMatchObject({ ok: true });
  expect(
    decide(c, empty(c, TODAY), owner, [add("classes", { name: "Violin", sessions: 1, weeks: 3 })]),
  ).toMatchObject({ rule: "type", field: "weekly" });
});

it("asks about matching payments earlier in the batch; reversal never needs a later field", () => {
  const source = `space: books
name: Books
kinds:
  payments:
    posted: true
    title: what
    fields:
      what: { type: text, need: true }
      amount: { type: money, need: true }
    same: [what, amount]
`;
  const c = company(source);
  const cmd = add("payments", { what: "Deposit", amount: 120 });
  expect(decide(c, empty(c, TODAY), owner, [cmd, cmd])).toMatchObject({
    ask: ["payments:1"],
    step: 1,
    earlierStep: 0,
  });
  const now = company(
    source.replace("    same:", "      ref: {type: text, need: true}\n    same:"),
  );
  expect(decide(now, world(c, [cmd]), owner, [{ do: "reverse", id: "payments:1" }])).toMatchObject({
    ok: true,
  });
  expect(
    said(
      source.replace(
        "    same:",
        '      qty: {type: number, places: 0, start: "1 / 2"}\n    same:',
      ),
    ),
  ).toContain("more decimals");
});

it("rounds a share only once even when the numerator is larger than a SQLite integer", () => {
  const c = company(`space: books
name: Books
kinds:
  orders:
    title: what
    fields:
      what: {type: text}
      amount: {type: money, signed: true}
      tax: {type: money}
      total: {type: money}
    values:
      share: "round(amount * (tax / total))"
      shown: "tax * 100000 / total"
`);
  const state = world(c, [
    add("orders", {
      what: "Big",
      amount: 999999999999999,
      tax: 100000000000000,
      total: 300000000000000,
    }),
  ]);
  expect(value(c, state, "orders:1", "share")).toBe(333333333333333);
  expect(value(c, state, "orders:1", "shown")).toBe(33333.3333);
  expect(parity(c, [state]).differ).toBeUndefined();
});
