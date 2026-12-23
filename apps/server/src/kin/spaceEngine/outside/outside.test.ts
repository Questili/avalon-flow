import { describe, expect, it } from "@effect/vitest";

import { compileSources } from "../company.ts";
import { fullCheck } from "../checker/full.ts";
import {
  decide,
  empty,
  eyes,
  fieldFor,
  find,
  PLAIN,
  type Cmd,
  type State,
  type Who,
} from "../engine.ts";
import { OUTSIDE_SOURCES, QUOTES } from "../fixtures/outside.ts";
import { asOutside, type Door } from "./doors.ts";
import { outsideId } from "./ids.ts";
import { holderOf, oversteps } from "./laws.ts";

const { c } = compileSources(OUTSIDE_SOURCES);
const RHEA: Who = { id: "rhea", owner: true, roles: [] };
const through = (door: string, record?: string): Who => ({
  id: outsideId(record),
  owner: false,
  roles: [door],
});
const after = (s: State, ...cmds: Cmd[]): State => {
  const answer = decide(c, s, RHEA, cmds);
  if (!("ok" in answer)) throw new Error(JSON.stringify(answer));
  return answer.state;
};
/** What someone holding a link is answered, as the product asks: through the company as outsiders have it. */
const asked = (s: State, who: Who, cmd: Cmd) => decide(asOutside(c), s, who, [cmd]);
const cell = (s: State, who: Who, id: string, name: string) =>
  fieldFor(eyes(asOutside(c), s, who), find(s, id)!, name);
const sees = (s: State, who: Who, id: string) => eyes(asOutside(c), s, who).see!(find(s, id)!);

const quote = (s: State, id: string): State =>
  after(
    s,
    { do: "add", kind: "quotes", as: "q", with: { client_name: id, valid_until: "2026-12-30" } },
    { do: "add", kind: "quote_lines", with: { quote: "$q", what: "Desk", amount: 200, cost: 90 } },
    { do: "move", id: "$q", by: "send" },
  );
const TWO_QUOTES = quote(quote(empty(c, "2026-12-22"), "Lumen"), "Orbit");
const ASHA = through("offers.approval", "quotes:1");

/** One Space of the fixtures with something changed, and what the compiler or the full check says of it. */
const problemsOf = (space: string, from: string | RegExp, to: string) => {
  const sources = OUTSIDE_SOURCES.map((one) =>
    one.space === space ? { ...one, body: one.body.replace(from, to) } : one,
  );
  if (sources.every((one, i) => one.body === OUTSIDE_SOURCES[i]!.body))
    throw new Error("Nothing was changed.");
  const beside = ["customers", "billing"].includes(space) ? ["customers", "billing"] : [space];
  const report = fullCheck({
    sources: sources.filter((one) => beside.includes(one.space)),
    before: [],
    depth: "quick",
  });
  return report.problems.map((one) => `${one.place} | ${one.say}`).join("\n");
};

describe("a form anyone fills in", () => {
  const anyone = through("jobs.apply");
  const sent = { name: "Asha", email: "asha@example.com", field: "workshop", cv: "f1" };

  it("adds one record by nobody in the company, and shows the sender nothing of it", () => {
    const answer = asked(empty(c, "2026-12-22"), anyone, {
      do: "add",
      kind: "applications",
      with: sent,
    });
    if (!("ok" in answer)) throw new Error(JSON.stringify(answer));
    const [made] = answer.wrote;
    expect(made).toMatchObject({ by: "outside:", stage: "new", f: sent });
    expect(sees(answer.state, anyone, made!.id)).toBe(false);
    expect(cell(answer.state, anyone, made!.id, "name")).toBeUndefined();
  });

  it("refuses everything but that: other fields, other kinds, steps and changes", () => {
    const s = after(empty(c, "2026-12-22"), { do: "add", kind: "applications", with: sent });
    const tries: Cmd[] = [
      { do: "add", kind: "applications", with: { ...sent, score: 10 } },
      { do: "add", kind: "applications", with: { ...sent, handled_by: "rhea" } },
      { do: "add", kind: "quotes", with: { client_name: "x", valid_until: "2026-12-30" } },
      { do: "move", id: "applications:1", by: "invite" },
      { do: "edit", id: "applications:1", with: { name: "Mine" } },
      { do: "reverse", id: "applications:1" },
    ];
    expect(tries.map((one) => "ok" in asked(s, anyone, one))).toEqual(tries.map(() => false));
  });
});

describe("one record to answer", () => {
  it("shows what the definition says, worked out in full, and nothing else", () => {
    expect(cell(TWO_QUOTES, ASHA, "quotes:1", "total")).toBe(200);
    expect(cell(TWO_QUOTES, ASHA, "quotes:1", "margin")).toBeUndefined();
    expect(cell(TWO_QUOTES, ASHA, "quotes:1", "added_by")).toBeUndefined();
    expect(sees(TWO_QUOTES, ASHA, "quotes:2")).toBe(false);
    expect(sees(TWO_QUOTES, ASHA, "quote_lines:2")).toBe(false);
  });

  it("answers another's quote exactly as one that isn't there", () => {
    const move = (id: string): Cmd => ({
      do: "move",
      id,
      by: "accept",
      with: { answered_by: "A" },
    });
    expect(asked(TWO_QUOTES, ASHA, move("quotes:2"))).toEqual(
      asked(TWO_QUOTES, ASHA, move("quotes:9")),
    );
  });

  it("takes the answer with a name and a note, once, and no step it doesn't offer", () => {
    const answer = asked(TWO_QUOTES, ASHA, {
      do: "move",
      id: "quotes:1",
      by: "accept",
      with: { answered_by: "Asha Rao", note: "Start in May" },
    });
    if (!("ok" in answer)) throw new Error(JSON.stringify(answer));
    expect(answer.wrote).toHaveLength(1);
    expect(answer.wrote[0]).toMatchObject({
      stage: "accepted",
      f: { answered_by: "Asha Rao", note: "Start in May", answered_on: "2026-12-22" },
    });
    expect(
      asked(answer.state, ASHA, {
        do: "move",
        id: "quotes:1",
        by: "decline",
        with: { answered_by: "Asha" },
      }),
    ).toMatchObject({ rule: "from" });
    expect(asked(TWO_QUOTES, ASHA, { do: "move", id: "quotes:1", by: "send" })).toMatchObject({
      rule: "role",
    });
    expect(
      asked(TWO_QUOTES, ASHA, {
        do: "move",
        id: "quotes:1",
        by: "accept",
        with: { answered_by: "Asha", margin: 1 },
      }),
    ).toMatchObject({ rule: "role" });
  });

  it("opens nothing while `where` doesn't hold", () => {
    const draft = after(empty(c, "2026-12-22"), {
      do: "add",
      kind: "quotes",
      with: { client_name: "Lumen", valid_until: "2026-12-30" },
    });
    expect(sees(draft, ASHA, "quotes:1")).toBe(false);
  });

  it("says why only where the rule says to tell", () => {
    const late = { ...TWO_QUOTES, today: "2026-12-31" };
    const accept: Cmd = {
      do: "move",
      id: "quotes:1",
      by: "accept",
      with: { answered_by: "Asha" },
    };
    expect(asked(late, ASHA, accept)).toMatchObject({ no: "This quote has run out." });
    const { c: untold } = compileSources([
      { space: "offers", body: QUOTES.replace(", tell: true}", "}") },
    ]);
    expect(decide(asOutside(untold), late, ASHA, [accept])).toMatchObject({ no: PLAIN });
  });
});

describe("someone's own few things", () => {
  const LUMEN = through("billing.account", "customers:1");
  const S = after(
    empty(c, "2026-12-22"),
    { do: "add", kind: "customers", as: "a", with: { name: "Lumen", notes: "Slow to pay" } },
    { do: "add", kind: "customers", as: "b", with: { name: "Orbit" } },
    { do: "add", kind: "bills", as: "x", with: { customer: "$a", total: 500, due: "2026-12-30" } },
    { do: "add", kind: "bills", as: "y", with: { customer: "$b", total: 700, due: "2026-12-30" } },
    { do: "add", kind: "bills", as: "z", with: { customer: "$a", total: 900, due: "2026-12-30" } },
    { do: "move", id: "$x", by: "send" },
    { do: "move", id: "$y", by: "send" },
    { do: "add", kind: "receipts", with: { bill: "$x", amount: 200 } },
  );

  it("shows theirs that are out, never a draft, another's, or the payments behind them", () => {
    const shown = ["bills:1", "bills:2", "bills:3", "customers:1", "customers:2", "receipts:1"];
    expect(shown.filter((id) => sees(S, LUMEN, id))).toEqual(["bills:1", "customers:1"]);
    expect(cell(S, LUMEN, "customers:1", "notes")).toBeUndefined();
    expect(cell(S, LUMEN, "bills:1", "remark")).toBeUndefined();
  });

  it("says what is owed as an owner reads it, though the payments aren't theirs to see", () => {
    expect(cell(S, LUMEN, "customers:1", "owed")).toBe(300);
    expect(cell(S, LUMEN, "bills:1", "owed")).toBe(300);
  });
});

it("changes nothing for the people in the company", () => {
  expect(Object.keys(c.roles).toSorted()).toEqual(["desk", "hiring", "sales"]);
});

describe("an engine that gave more than the definition says", () => {
  const slipsWith = (change: (door: Door) => Door["grants"], cmds: Cmd[] = []) => {
    const door = c.doors["offers.approval"]!;
    const faulty = { ...door, grants: change(door) };
    const company = { ...c, doors: { "offers.approval": faulty } };
    return [...oversteps(company, faulty, TWO_QUOTES, holderOf(faulty), cmds)].map((x) => x.why);
  };
  const more = (part: object) => (door: Door) => ({
    quotes: [{ ...door.grants.quotes![0]!, ...part }],
  });

  it("is noticed, whether it shows another record, another field or takes another step", () => {
    expect(slipsWith((door) => door.grants)).toEqual([]);
    expect(slipsWith(more({ see: undefined })).join()).toContain("quotes:2");
    expect(slipsWith(more({ show: undefined })).join()).toContain("quotes.");
    expect(
      slipsWith(more({ do: new Set(["edit"]) }), [
        { do: "edit", id: "quotes:1", with: { client_name: "Mine" } },
      ]).join(),
    ).toContain("doesn't offer");
  });
});

describe("what the check refuses", () => {
  it("passes the three as they are", () => {
    const report = fullCheck({ sources: OUTSIDE_SOURCES, before: [], depth: "full" });
    expect({ result: report.result, problems: report.problems }).toEqual({
      result: "passed",
      problems: [],
    });
  });

  it.each([
    {
      name: "a form that would tell strangers who has applied",
      space: "jobs",
      from: '    done: "stage',
      to: '    unique: {fields: [email], say: "You applied before."}\n    done: "stage',
      says: "applications.unique",
    },
    {
      name: "an answer refused over a margin nobody mentioned",
      space: "offers",
      from: "    values:\n      total",
      to: '    rules:\n      thin: {say: "Too thin.", is: "stage != \'accepted\' or margin > 0 or blank(margin)"}\n    values:\n      total',
      says: "quotes.margin",
    },
    {
      name: "a step refused while something they aren't shown is empty",
      space: "offers",
      from: "margin: {type: money}",
      to: "margin: {type: money, need_at: [accepted]}",
      says: "quotes.margin is empty",
    },
  ])("fails $name", ({ space, from, to, says }) => {
    expect(problemsOf(space, from, to)).toContain(says);
  });

  it("lets a rule through once its author says they may be told", () => {
    const told = problemsOf(
      "jobs",
      '    done: "stage',
      '    unique: {fields: [email], say: "You applied before.", tell: true}\n    done: "stage',
    );
    expect(told).not.toContain("someone outside learns");
  });

  it.each([
    ["a field that isn't there", "jobs", "asks: [name,", "asks: [nome,", 'no field "nome"'],
    [
      "a needed field left out",
      "jobs",
      "asks: [name, email, field, cv,",
      "asks: [name, email, field,",
      "needs cv",
    ],
    [
      "the team as choices",
      "jobs",
      "photos, why]",
      "photos, why, handled_by]",
      "everyone in the company",
    ],
    [
      "a link to another record",
      "billing",
      "show: [number, due,",
      "show: [number, customer, due,",
      "leads to another record",
    ],
    [
      "a move that isn't there",
      "offers",
      "do: [accept, decline]\n    by",
      "do: [accept, refuse]\n    by",
      'no move "refuse"',
    ],
    [
      "a role that isn't there",
      "offers",
      "by: [sales]",
      "by: [everyone]",
      'No role here is called "everyone"',
    ],
    ["a life without end", "offers", "days: 14", "days: 9999", "from 1 to 365"],
    [
      "another Space's steps",
      "billing",
      "    show: [name, owed]",
      "    do: [close]\n    show: [name, owed]",
      "Only customers says",
    ],
    ["a word it doesn't know", "offers", "days: 14", "expires: 14", 'nothing called "expires"'],
  ])("refuses %s", (_, space, from, to, says) => {
    expect(problemsOf(space, from, to)).toContain(says);
  });
});
