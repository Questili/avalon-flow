// oxlint-disable-next-line effecttsgo/node-builtin-import -- Fixtures are read while tests are being listed.
import * as NodeFS from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import { access } from "./access.ts";
import { compileSources } from "./company.ts";
import { decide, empty, run, cx, view, type Answer, type State, type Who } from "./engine.ts";
import { playExamples } from "./examples.ts";
import { compile, type C, type Def } from "./lang.ts";
import type { Cmd } from "./types.ts";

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
describe("the shipped Spaces as one company", () => {
  const { c, problems } = compileSources(starters.map(starter));
  it("includes the four that run the work", () => {
    expect(starters).toEqual(expect.arrayContaining(["clients", "deals", "projects", "tasks"]));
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
      share: "net / 3"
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
    expect(value(c, s, "orders:1", "share")).toBe(383.6667);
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
