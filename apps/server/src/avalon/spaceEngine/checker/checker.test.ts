// oxlint-disable effecttsgo/node-builtin-import -- the hurried Spaces are files beside this one.
import * as NodeFS from "node:fs";

import type { AvalonEngineCheckProgress } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { describe, expect, it } from "@effect/vitest";

import { check, FULL, QUICK, sample, type Fault, type Law } from "../check.ts";
import { playExamples } from "../examples.ts";
import { compile, type Def } from "../lang.ts";
import { unnoticed } from "../mutate.ts";
import { parity } from "../parity.ts";
import { compileSources } from "../company.ts";
import * as FIRST_MONTHS from "../fixtures/firstMonths.ts";
import { load, PLANTS } from "../plants.ts";
import { starterSources } from "../starters/starters.ts";
import { waysOut } from "./wayOut.ts";
import type { CheckAsk, Source } from "../types.ts";
import { yaml } from "../yaml.ts";
import { changesBetween } from "./changes.ts";
import { checkOnce, fullCheck } from "./full.ts";
import { undrawn } from "./pages.ts";
import { asTold } from "./stories.ts";
import { unread } from "./unread.ts";
import { CASES } from "./proof/cases.ts";
import { spacesOf } from "./proof/compare.ts";
import { CHECKER_LIMITS, checkSpaces, type CheckerLimits } from "./process.ts";

const FIXTURES = ["tasks", "invoices", "clinic", "shop", "admissions", "rental", "coaching"];
const fixture = (name: string) => load(`fixtures/${name}.json`);
const askAbout = (name: string, def: Def, depth: CheckAsk["depth"]): CheckAsk => ({
  sources: [{ space: name, version: 1, body: JSON.stringify(def) }],
  before: [],
  depth,
});

/** Small enough that everything about it is tried, and shown to be right by a search that skips nothing. */
const kennel = () => spacesOf(CASES.find((one) => one.name === "kennel")!)[0]!;

type Catcher =
  /** The definition doesn't make sense. */
  | "types"
  /** An example the author already wrote comes out differently. */
  | "example"
  /** The author is asked for an example that would settle it. */
  | "asked"
  /** The owner reads it on the card before going live. */
  | "notice"
  /** Named by comparing with the live version. */
  | "changes"
  | Law;

/** Every planted mistake and what has to catch it. A law comes before an example, since it holds for any Space. */
const CAUGHT: Record<string, Catcher> = {
  T1: "finish",
  T2: "finish",
  T3: "example",
  T4: "notice",
  T5: "version",
  T6: "example",
  T7: "types",
  I1: "posted",
  I2: "example",
  I3: "finish",
  I4: "alike",
  I5: "types",
  I6: "notice",
  I7: "finish",
  I8: "forward",
  I9: "example",
  I10: "example",
  C1: "forward",
  C2: "example",
  C3: "posted",
  C4: "asked",
  C5: "alike",
  C6: "notice",
  C7: "dead",
  C8: "example",
  C9: "version",
  S1: "example",
  S3: "period",
  S4: "finish",
  S5: "notice",
  S6: "alike",
  S7: "dead",
  S8: "finish",
  A1: "finish",
  A2: "posted",
  A3: "example",
  A4: "example",
  A5: "notice",
  A6: "alike",
  A7: "holder",
  A8: "version",
  R1: "posted",
  R2: "finish",
  R3: "finish",
  R4: "example",
  R5: "notice",
  R6: "alike",
  R7: "types",
  R8: "version",
  R9: "example",
  K1: "posted",
  K2: "finish",
  K3: "finish",
  K4: "alike",
  K5: "period",
  K6: "notice",
  K7: "example",
  K8: "example",
  K9: "version",
};
/** Mistakes nothing here refuses, and why. */
const MISSED: Record<string, string> = {
  S2: "Money given back in a later month changes the month it was taken in. Some books want exactly that, so the full check says it on the card and refuses nothing.",
};

const SMALL = QUICK;
const WIDE = { ...FULL, states: 60_000 };

function isCaught(by: Catcher, good: Def, planted: Def, live: boolean): boolean {
  const { c, problems } = compile(planted);
  if (by === "types" || problems.length) return by === "types" && problems.length > 0;
  if (by === "example") return playExamples(c).length > 0;
  if (by === "changes") return changesBetween(compile(good).c, c).problems.length > 0;
  if (by === "asked") {
    const looked = check(planted, { limits: SMALL });
    return (
      playExamples(c).length === 0 &&
      unnoticed(planted, looked.reached, looked.refused).found.length > 0
    );
  }
  if (by === "notice") {
    const before = new Set(check(good, { limits: SMALL }).notices);
    return check(planted, { limits: SMALL }).notices.some((say) => !before.has(say));
  }
  const before = live ? { before: good } : {};
  return [SMALL, WIDE].some((limits) =>
    check(planted, { limits, ...before }).found.some((f) => f.law === by),
  );
}

/** Two Spaces that pass every rule, written in a hurry: people were stuck in both. */
const inYaml = (name: string) => ({
  space: name,
  version: 1,
  body: NodeFS.readFileSync(new URL(`../fixtures/${name}.yaml`, import.meta.url), "utf8"),
});
/** The same Space as written before its examples said who does what. */
const untold = (source: Source): Source => ({
  ...source,
  body: source.body.replace(/^ +people: .*\n/gm, "").replaceAll(/,\s+who: \w+/g, ""),
});
const lines = (all: ReadonlyArray<{ readonly at: string; readonly say: string }> = []) =>
  all.map(({ at, say }) => `${at} ${say}`);
const inBody = (source: Source, from: string, to: string): Source => {
  expect(source.body).toContain(from);
  return { ...source, body: source.body.replace(from, to) };
};
const checked = (source: Source, before: ReadonlyArray<Source> = []) => {
  const { result, problems, hard } = fullCheck({ sources: [source], before, depth: "full" });
  return { result, hard: lines(hard), stops: problems.map(({ place, say }) => `${place} ${say}`) };
};

describe("what people would find hard", () => {
  const repairs = inYaml("repairs");
  const leave = inYaml("leave");
  const FINISH = "do: [edit, start, wait_parts]";

  it("stops a Space whose own example has someone take a step they can't", () => {
    const { result, stops, hard } = checked(repairs);
    expect(result).toBe("failed");
    expect(stops).toEqual([
      expect.stringMatching(
        /^repairs: roles\.technician\.jobs .*zoya .*"finish" on jobs.*isn't in do/,
      ),
    ]);
    expect(hard).toEqual([
      expect.stringMatching(/kinds\.jobs\.moves .*"Finish".*front_desk or technician/),
      expect.stringMatching(/kinds\.jobs\.waits At "In repair" or "Waiting parts", jobs wait on/),
    ]);
    const mended = checked(inBody(repairs, FINISH, "do: [edit, start, wait_parts, finish]"));
    expect(mended).toEqual({ result: "passed", hard: [], stops: [] });
  });

  it("only tells the builder what may be meant", () => {
    const { result, hard } = checked(leave);
    expect(result).toBe("passed");
    expect(hard).toEqual([
      expect.stringMatching(/screens\.home "Add request" needs a record staff can't add/),
      expect.stringMatching(/roles\.staff\.requests .*never correct one/),
      expect.stringMatching(/roles\.manager\.requests .*never correct one/),
      expect.stringMatching(/figures\.to_approve "To approve" also counts/),
    ]);
  });

  it("wants an example of each job, and lets a live Space without them take a fix", () => {
    const old = untold(repairs);
    const missing = [
      expect.stringMatching(/roles\.front_desk No example shows/),
      expect.stringMatching(/roles\.technician No example shows/),
    ];
    expect(checked(old)).toMatchObject({ result: "failed", stops: missing });
    const fix = inBody(old, FINISH, "do: [edit, start, wait_parts, finish]");
    expect(checked(fix, [old])).toEqual({ result: "passed", stops: [], hard: missing });
    expect(fullCheck({ sources: [fix], before: [old], depth: "full" }).hard).toEqual([
      expect.objectContaining({ before: true }),
      expect.objectContaining({ before: true }),
    ]);
    // What only this change breaks still stops it.
    const mended = inBody(repairs, FINISH, "do: [edit, start, wait_parts, finish]");
    expect(checked(repairs, [mended]).result).toBe("failed");
    // Unless an owner made it so by hand: then it goes on to the search.
    const ask: CheckAsk = { sources: [repairs], before: [mended], depth: "full", byHand: true };
    expect(checkOnce(ask, { known: [], searches: false }).key).toBeDefined();
    expect(checked(inBody(repairs, "name: Repairs", "name: Repair desk"), [repairs]).result).toBe(
      "passed",
    );
  });
});

describe("a field a change adds", () => {
  it("is refused where nobody finds it and nothing goes by it, and told where a role isn't shown it", () => {
    // A newcomer had her agent add this to the ready-made Projects, and no screen showed it.
    const sources = starterSources();
    const shipped = sources.find((one) => one.space === "projects")!;
    const told = (body: string) => {
      const all = sources.map((one) => (one === shipped ? { ...one, body } : one));
      const { c, problems } = compileSources(all);
      expect(problems).toEqual([]);
      const read = (text: string) => yaml(text) as unknown as Def;
      const defs = all.map((one) => read(one.body));
      const found = unread(c, read(body), read(shipped.body), defs);
      return found.map((one) => [one.blocks, ...lines([one])]);
    };
    const field = "      target: { words: Target day, type: date }\n";
    const more = `${field}      site_contact: { words: Site contact, type: text }\n`;
    const added = inBody(shipped, field, more);
    expect(told(shipped.body)).toEqual([]);
    expect(told(added.body)).toEqual([
      [
        true,
        expect.stringMatching(
          /^screens\.project\.top\.record .*finds "Site contact".*Add site_contact here/,
        ),
      ],
      [
        false,
        expect.stringMatching(
          /^roles\.on_projects\.projects team, sales, .* can read projects but not "Site contact"\. Add site_contact to show here, or to hides/,
        ),
      ],
    ]);
    // That bills are added up by a field of this name says nothing of one here.
    const agreed = inBody(shipped, field, `${field}      amount: { words: Agreed, type: money }\n`);
    expect(told(agreed.body)[0]).toEqual([true, expect.stringMatching(/finds "Agreed"/)]);
    // One a rule goes by has done its work unseen.
    const rule = `    rules:\n      has_contact: { say: "Say who is there.", is: "not blank(site_contact) or blank(starts)" }\n`;
    expect(told(inBody(added, "    rules:\n", rule).body)[0]).toEqual([
      false,
      expect.stringMatching(/finds "Site contact"/),
    ]);
    const found = inBody(
      added,
      "            audience,\n          ],\n        lead:",
      "            audience,\n            site_contact,\n          ],\n        lead:",
    );
    const grant = "            campaign,\n            deal,\n          ],\n";
    expect(
      told(inBody(found, grant, grant.replace("deal,", "deal,\n            site_contact,")).body),
    ).toEqual([]);
    expect(told(inBody(found, grant, `${grant}        hides: [site_contact],\n`).body)).toEqual([]);
  });

  it("stops an update to a live Space, which may keep the gaps it had", () => {
    const live = inBody(untold(inYaml("repairs")), "        hides: [quote, deposit],\n", "");
    const next = inBody(live, "      quote:", "      shelf: { type: text }\n      quote:");
    const { result, stops, hard } = checked(next, [live]);
    expect(result).toBe("failed");
    expect(stops).toEqual([expect.stringMatching(/screens\.job\.info\.record .*finds "Shelf"/)]);
    expect(hard[0]).toMatch(/roles\.technician\.jobs technician can read jobs but not "Shelf"/);
  });
});

it("everyone in a ready-made Space's own examples can do what they do there", () => {
  const sources = starterSources();
  const { c } = compileSources(sources);
  for (const { space, body } of sources)
    expect(lines(asTold(c, sources, yaml(body) as unknown as Def, "INR").broken), space).toEqual(
      [],
    );
});

describe("a planted mistake", () => {
  const all = Object.entries(PLANTS).flatMap(([name, plants]) =>
    plants.map((plant) => ({ name, plant })),
  );

  it("has a catcher or a reason in the table", () => {
    expect(all.map((x) => x.plant.id).toSorted()).toEqual(
      [...Object.keys(CAUGHT), ...Object.keys(MISSED)].toSorted(),
    );
  });

  it.each(
    all
      .filter((x) => CAUGHT[x.plant.id])
      .map((x) => [x.plant.id, x.name, CAUGHT[x.plant.id]!, x.plant] as const),
  )("%s in %s is caught by %s", (_, name, by, plant) => {
    const planted = fixture(name);
    plant.edit(planted);
    expect(isCaught(by, fixture(name), planted, plant.live === true)).toBe(true);
  });
});

describe("a correct Space", () => {
  it.each(FIXTURES)("%s has no problems", (name) => {
    const def = fixture(name);
    expect(compile(def).problems).toEqual([]);
    expect(playExamples(compile(def).c)).toEqual([]);
    expect(check(def, { limits: SMALL }).found).toEqual([]);
    const next = fixture(name);
    const [first] = Object.values(next.kinds);
    first!.fields = { ...first!.fields, remark: { type: "text" } };
    expect(check(next, { limits: SMALL, before: def }).found).toEqual([]);
  });

  it("may start to need a field that live records lack", () => {
    const next = fixture("tasks");
    next.kinds.tasks!.fields = {
      ...next.kinds.tasks!.fields,
      level: { type: "choice", of: ["easy", "hard"], need: true },
    };
    const found = check(next, { limits: SMALL, before: fixture("tasks") }).found;
    expect(found.filter((f) => f.law === "version")).toEqual([]);
  });

  it("leaves every record in the eight starters a way to finish, also where deals now need a value", () => {
    const live = starterSources();
    const next = live.map((one) => ({
      ...one,
      body: one.body.replace(
        "{ words: Value, type: money }",
        "{ words: Value, type: money, need: true }",
      ),
    }));
    expect(next).not.toEqual(live);
    const { c } = compileSources(live);
    for (const ways of [waysOut(c), waysOut(compileSources(next).c, c)])
      expect(ways).toMatchObject({ traps: [], unknown: [] });
  });

  it("isn't left with payments anyone can change, unless an example shows that is meant", () => {
    const plan = fixture("coaching");
    delete plan.kinds.fees!.posted;
    const ask = askAbout("coaching", plan, "quick");
    const asked = (more: Partial<CheckAsk>) =>
      fullCheck({ ...ask, ...more }).problems.filter(({ say }) => say.includes("`posted: true`"));
    expect(asked({}).map(({ place }) => place)).toEqual(["coaching: kinds.fees.posted"]);
    // Neither can be settled: a live kind can't become posted, and an earlier version comes back as it was.
    expect(asked({ before: ask.sources })).toEqual([]);
    expect(asked({ written: [] })).toEqual([]);
    const { steps } = plan.examples!.find((one) => one.steps.some((step) => step.as === "fees_1"))!;
    const at = steps.findIndex((step) => step.as === "fees_1");
    steps.splice(
      at + 1,
      0,
      { edit: "fees_1", with: { amount: 90 } },
      { edit: "fees_1", with: { amount: 100 } },
    );
    expect(asked({ sources: askAbout("coaching", plan, "quick").sources })).toEqual([]);
  });

  it("passes a full check", () => {
    const report = fullCheck(askAbout("kennel", kennel(), "full"));
    expect(report).toMatchObject({ result: "passed", problems: [] });
  });

  it("draws every page the examples lead to, also with a link to any record or a formula with no words", () => {
    const body = `space: kit
name: Kit
kinds:
  things:
    title: name
    fields: { name: { type: text, need: true }, n: { type: number, places: 0 }, about: { type: link, to: any record } }
    values: { state: "if(n > 5, 'much', '')" }
roles: { hand: { things: { see: all, show: all, do: [add] } } }
screens: { home: { do: { buttons: [add things] } } }
examples:
  - say: One thing.
    today: 2026-12-22
    steps: [{ add: things, with: { name: Rope, n: 4 } }]
`;
    const def = yaml(body) as unknown as Def;
    expect(undrawn([{ space: "kit", version: 1, body }], [def])).toEqual([]);
  });

  it("tries a record that has to be linked to any other", () => {
    const { worlds } = check({
      space: "kit",
      name: "Kit",
      kinds: {
        notes: {
          title: "name",
          fields: {
            name: { type: "text", need: true },
            about: { type: "link", to: "any record", need: true },
          },
        },
        things: { title: "name", fields: { name: { type: "text", need: true } } },
      },
    } as unknown as Def);
    // Nothing, a thing, a note about it, and the thing removed again.
    expect(worlds.map((one) => one.states)).toContain(4);
  });

  it("tries a record whose tax number has to say which state it is in", () => {
    const def = {
      space: "sites",
      name: "Sites",
      kinds: {
        sites: {
          title: "name",
          fields: {
            name: { type: "text", need: true },
            number: { type: "text", as: "tax_number" },
            town: { type: "text", as: "place" },
          },
          values: { from: "state_of(number)" },
          stages: { open: {}, known: {}, dropped: {} },
          moves: {
            drop: { from: ["open"], to: "dropped" },
            settle: {
              from: ["open"],
              to: "known",
              only_if: { read: { say: "Fill in the number.", is: "not blank(from)" } },
            },
          },
          done: "stage != 'open'",
        },
      },
      figures: { known: "count(sites where stage = 'known')" },
    } as unknown as Def;
    const looked = check(def, { limits: SMALL });
    expect(looked.notices.filter((line) => line.includes("known"))).toEqual([]);
    expect(looked.found).toEqual([]);
    const { drafts } = unnoticed(def, looked.reached, looked.refused, { draft: true });
    expect(drafts.length).toBeGreaterThan(0);
    // What it writes as the missing examples has to play as it stands.
    expect(playExamples(compile({ ...def, examples: drafts }).c)).toEqual([]);
  });

  it("tries working days over a weekend and a holiday, and knows there are never more than days", () => {
    const def = {
      space: "help",
      name: "Help",
      kinds: {
        requests: {
          title: "what",
          fields: {
            what: { type: "text", need: true },
            asked_on: { type: "date", need: true },
            answered_on: { type: "date", need: true },
            took: { type: "number", places: 0, auto: true },
          },
          values: {
            due: "add_workdays(asked_on, 2)",
            worked: "workdays(asked_on, answered_on)",
          },
          stages: { open: {}, done: { locks: true } },
          moves: {
            finish: {
              from: ["open"],
              to: "done",
              sets: { took: "workdays(asked_on, answered_on)" },
            },
          },
          rules: {
            whole: {
              say: "That is more than there are.",
              is: "blank(took) or took <= days(asked_on, answered_on) + 1",
            },
            order: { say: "Answered before it was asked.", is: "answered_on >= asked_on" },
          },
          done: "stage = 'done'",
        },
      },
    } as unknown as Def;
    // Whatever the days off and holidays, finishing one can't break a rule about every day in between.
    expect(waysOut(compile(def).c)).toMatchObject({ traps: [], unknown: [] });
    const looked = check(def, { limits: SMALL });
    expect(looked.found).toEqual([]);
    const spans = looked.reached.flatMap(({ s }) =>
      s.by.requests!.map((r) => `${r.f.asked_on} to ${r.f.answered_on}`),
    );
    const holiday = looked.reached[0]!.s.company!.holidays![0]!;
    expect(spans).toContain("2026-12-26 to 2026-12-26");
    expect(spans).toContain(`${holiday} to ${holiday}`);
    const { found, drafts } = unnoticed(def, looked.reached, looked.refused, { draft: true });
    for (const value of ["due", "worked"])
      expect(found.map((one) => one.at)).toContain(`kinds.requests.values.${value}`);
    expect(playExamples(compile({ ...def, examples: drafts }).c)).toEqual([]);
  });

  it("says a value stands on every record when what it is worked out from does", () => {
    const said = (inFull: string[]) =>
      check({
        space: "full",
        name: "Full",
        kinds: {
          shelves: {
            title: "name",
            fields: { name: { type: "text", need: true } },
            values: { held: "count(books)", used: "if(held > 0, 'yes', 'no')" },
          },
          books: {
            title: "name",
            fields: {
              shelf: { type: "link", to: "shelves", need: true },
              name: { type: "text", need: true },
            },
          },
        },
        roles: {
          hand: {
            shelves: { see: "all", show: ["name", "held", "used"], in_full: inFull, do: ["add"] },
          },
        },
      } as unknown as Def).notices.filter((line) => line.includes("shelves.used"));
    expect(said(["held"])).toEqual([
      "hand will see shelves.used, worked out from books they can't open",
    ]);
    expect(said([])).toEqual([
      "hand will see shelves.used counting only the books they can open, so an owner's may differ. To show them the same figure as an owner, put used in roles.hand.shelves.in_full",
    ]);
  });
  it("says how a stage it can write no example for is answered today", () => {
    const def = {
      space: "trips",
      name: "Trips",
      kinds: {
        trips: {
          fields: { name: { type: "text" } },
          stages: { out: {}, lost: {} },
          moves: { lose: { from: ["out"], to: "lost" } },
          done: "stage = 'lost'",
        },
      },
      roles: {},
    } as unknown as Def;
    const { reached, refused } = check(def, { limits: SMALL });
    const told = unnoticed(
      def,
      reached.map((seen) => ({ ...seen, path: () => undefined })),
      refused,
    ).found.filter(({ at }) => at.includes(".stages."));
    expect(told.map(({ say }) => /done: (\w+)/.exec(say)?.[1])).toEqual(["false", "true"]);
  });
  it("says when a role sees records and not what they are called", () => {
    const said = (show: string[]) =>
      check({
        space: "rooms",
        name: "Rooms",
        kinds: {
          rooms: {
            title: "name",
            fields: { name: { type: "text", need: true }, floor: { type: "number" } },
          },
        },
        roles: { hand: { rooms: { see: "all", show, do: [] } } },
      } as unknown as Def).notices.filter((line) => line.includes("called"));
    expect(said(["floor", "name"])).toEqual([]);
    expect(said(["floor"])).toEqual([
      "hand will see rooms and not what each is called, so every one reads the same. Unless that is meant, add name to roles.hand.rooms.show",
    ]);
  });
  it("says a field another Space adds is shown to nobody, and where its example belongs", () => {
    const shop = (show: ReadonlyArray<string>) =>
      ({
        space: "shop",
        name: "Shop",
        kinds: {
          visits: {
            title: "why",
            fields: { why: { type: "text", need: true } },
            stages: { booked: {}, done: {} },
            moves: { finish: { from: ["booked"], to: "done" } },
          },
        },
        roles: { desk: { visits: { see: "all", show, do: ["add"] } } },
        examples: [
          { say: "One.", today: "2026-12-22", steps: [{ add: "visits", with: { why: "Cut" } }] },
        ],
      }) as unknown as Def;
    const passes = {
      space: "passes",
      name: "Passes",
      uses: { visits: { fields: { pass: { type: "link", to: "passes" } } } },
      kinds: {
        passes: {
          title: "name",
          fields: { name: { type: "text", need: true } },
          values: { used: "count(visits where stage = 'done')" },
          rules: { few: { say: "Used up.", is: "used <= 1" } },
        },
      },
    } as unknown as Def;
    const said = (show: ReadonlyArray<string>) =>
      check([shop(show), passes], { limits: SMALL }).notices.filter((one) =>
        one.startsWith("Only owners"),
      );
    expect(said(["why", "stage"])).toEqual([
      "Only owners will see or fill in visits.pass, which passes adds: no role in shop shows it. Unless that is meant, draft shop again with pass in roles.desk.visits.show",
    ]);
    expect(said(["why", "stage", "pass"])).toEqual([]);
    const sources = [shop(["why", "stage", "pass"]), passes].map((def) => ({
      space: def.space!,
      version: 1,
      body: JSON.stringify(def),
    }));
    const report = fullCheck({ sources, before: [], was: sources, depth: "full" });
    const used = report.problems.find((one) => one.place === "passes: kinds.passes.values.used");
    expect(used?.say).toContain("Paste under examples of passes (");
  });
  it("says when everything a role sees is called by records it can't open", () => {
    const def = (opens: boolean) =>
      ({
        space: "gate",
        name: "Gate",
        kinds: {
          homes: { title: "name", fields: { name: { type: "text", need: true } } },
          reads: {
            title: "home",
            fields: { home: { type: "link", to: "homes", need: true }, at: { type: "date" } },
          },
        },
        roles: {
          desk: {
            reads: { see: "all", do: ["add"] },
            ...(opens ? { homes: { see: "all", do: [] } } : {}),
          },
        },
      }) as unknown as Def;
    const said = (opens: boolean) =>
      check(def(opens), { limits: SMALL }).notices.filter((line) => line.includes("Private"));
    expect(said(true)).toEqual([]);
    expect(said(false)).toEqual([
      "desk will see every one of the reads called “Private” until they also hold a role that opens homes. Tell the owner to give both, or add something they can read to kinds.reads.title",
    ]);
  });
  it("says a role shows nothing by itself, with a fix that works as pasted", () => {
    const flats = {
      space: "flats",
      name: "Flats",
      kinds: { flats: { title: "name", fields: { name: { type: "text", need: true } } } },
      roles: { team: { flats: { see: "all", do: [] } }, guest: {} },
    } as unknown as Def;
    const site = (follows: Record<string, unknown>) =>
      ({
        space: "site",
        name: "Site",
        uses: { flats: {} },
        kinds: {
          visits: {
            title: "why",
            fields: {
              why: { type: "text", need: true },
              flat: { type: "link", to: "flats", need: true },
            },
            ...follows,
          },
        },
        roles: { crew: { visits: { see: "all", do: ["add"] } } },
      }) as unknown as Def;
    const said = (now: Def, before?: Def) =>
      check([flats, now], before === undefined ? {} : { before: [flats, before] }).notices.filter(
        (line) => line.startsWith("By itself"),
      );
    const follows = site({ follows: "flat" });
    const [note, ...more] = said(follows);
    expect(more).toEqual([]);
    expect(note).toContain("By itself crew shows no visits: they follow flats");
    expect(note).toContain("Whoever gets crew needs a role in flats too (team).");
    expect(note).toContain('{"clear":["kinds.visits.follows"]}');
    expect(said(site({}))).toEqual([]);
    expect(said(follows, follows)).toEqual([]);
  });
  it("takes one answer each on a posted kind as meant, and still asks about a plain double", () => {
    const poll = (unique: ReadonlyArray<string>) =>
      ({
        space: "polls",
        name: "Polls",
        kinds: {
          questions: { title: "what", fields: { what: { type: "text", need: true } } },
          answers: {
            title: "who",
            posted: true,
            fields: {
              question: { type: "link", to: "questions", need: true },
              who: { type: "person", need: true, start: "me" },
              said: { type: "choice", of: ["for", "against"], need: true },
            },
            unique: { fields: unique, say: "Already answered." },
          },
        },
        roles: {},
      }) as unknown as Def;
    const alike = (unique: ReadonlyArray<string>) =>
      check(poll(unique), { limits: SMALL }).found.filter((one) => one.law === "alike");
    expect(alike(["question", "who"])).toEqual([]);
    expect(alike(["question", "who", "said"])).toHaveLength(1);
  });
  it("does not pass while a rule never refused anything", () => {
    const def = kennel();
    def.kinds.payments!.fields = {
      ...def.kinds.payments!.fields,
      ...Object.fromEntries(
        ["paid_by", "paid_at", "paid_in"].map((name) => [
          name,
          { type: "choice", of: ["a", "b", "c", "d", "e", "f", "g", "h", "i"], need: true },
        ]),
      ),
    };
    def.kinds.payments!.same = ["stay", "amount", "paid_by", "paid_at", "paid_in"];
    def.kinds.payments!.rules = {
      odd: { say: "No.", is: "paid_by != 'e' or paid_at != 'e' or paid_in != 'e'" },
    };
    def.examples = [];
    const report = fullCheck(askAbout("kennel", def, "full"));
    expect(report.problems.map((one) => one.place)).toContain("kennel: kinds.payments.rules.odd");
    expect(report.result).toBe("failed");
    // An owner who changes a number in Settings has nowhere to add the example this asks for.
    const asksFor = (byHand: boolean) =>
      check(def, { limits: SMALL, byHand }).found.some((one) => one.at.endsWith("rules.odd"));
    expect([asksFor(false), asksFor(true)]).toEqual([true, false]);
  });
});

describe("what a company asks for in its first months", () => {
  const { STUDIO, SALON, BILLS, SOCIETY, FACTORY } = FIRST_MONTHS;
  const named = Object.entries({ SOCIETY, STUDIO, SALON, FACTORY });
  const full = (body: string) =>
    fullCheck({
      sources: [{ space: /space: (\w+)/.exec(body)![1]!, version: 1, body }],
      before: [],
      depth: "full",
    });
  it.each(named)("%s can be written, used over two months and published", (_, body) => {
    const report = full(body);
    expect(report.problems).toEqual([]);
    expect(report.result).toBe("passed");
  });

  const wrongs = (body: string, swap: ReadonlyArray<readonly [string, string]>) => {
    const written = swap.reduce((text, [from, to]) => {
      expect(text).toContain(from);
      return text.replace(from, to);
    }, body);
    return compile(yaml(written) as unknown as Def).problems.map((p) => `${p.place}: ${p.message}`);
  };
  it.each([
    [STUDIO, "spent * rate", "spent * who.rate", "it goes by people.rate"],
    [
      STUDIO,
      "reopen: {from: [closed], to: open}",
      "reopen: {from: [open], to: open}",
      "Nothing opens one again",
    ],
    [STUDIO, "sum(hours.spent on day from starts to ends)", "sum(hours.spent)", "has no link"],
    [
      STUDIO,
      "hours.spent on day from starts to ends",
      "hours.spent on day from starts to ends + 1",
      "hours outside the days it closes",
    ],
    [STUDIO, "locks: true, ", "", "Add `locks: true`"],
    [STUDIO, "still: {hours: [bill]}", "still: {hours: [pay]}", 'has no move "pay"'],
    [
      STUDIO,
      'on day from starts to ends)"\n      worth',
      "on day from starts to ends where stage = 'logged')\"\n      worth",
      '"bill" changes stage',
    ],
    [BILLS, "round(spent * rate)", "round(spent * who.rate)", "it goes by people.rate"],
    [FACTORY, "of: {output: counts_on}", "of: {output: item}", "Name a day on output"],
  ])("refuses at drafting a closing that couldn't keep its word %#", (body, from, to, says) => {
    const [first = "", ...more] = wrongs(body, [[from, to]]);
    expect([first, ...more].join(" | ")).toContain(says);
  });

  it("sees a closed total move when the engine lets it", () => {
    const def = yaml(STUDIO) as unknown as Def;
    expect(check(def, { limits: SMALL }).exercised.closed).toBeGreaterThan(0);
    const found = check(def, { limits: SMALL, faults: ["closed can change"] }).found;
    expect(found.some((one) => one.law === "closed")).toBe(true);
  });

  it("shows a kept share only to whoever is shown where it came from", () => {
    const holes = (...swap: ReadonlyArray<readonly [string, string]>) => {
      const body = swap.reduce((text, [from, to]) => text.replace(from, to), SALON);
      return full(body).problems.filter((one) => one.place.includes("share_then"));
    };
    expect(holes()).toEqual([]);
    // Every visit, or somebody else's share: then what the desk fills in would tell them.
    expect(holes(['visits: {see: "stylist.person = me"}', "visits: {see: all}"])).not.toEqual([]);
    expect(holes(['{see: "person = me"}', '{see: "person = me", show: [name]}'])).not.toEqual([]);
  });

  it("points whoever looks for the ones missing at a row for each", () => {
    const missing = wrongs(SOCIETY, [
      ["count(receipts where stage = 'unread')", "count(flats) - count(receipts)"],
    ]);
    expect(missing.join()).toContain("give each a row of its own first");
    const figure = "flats_not_paid: \"count(flats where unpaid = 'yes')\"";
    const by = SOCIETY.replace(figure, 'flats_not_paid: "count(flats) - count(receipts)"');
    const { notices } = check(yaml(by) as unknown as Def, { limits: SMALL });
    expect(notices.join()).toContain("not which");
  });
});

describe("a law", () => {
  const faults: ReadonlyArray<readonly [Law, Fault]> = [
    ["paging", "total of the page"],
    ["period", "both ends of a period"],
    ["alike", "alike accepted"],
    ["alike", "alike refused"],
    ["hidden", "hidden counted"],
    ["told", "hidden told"],
  ];
  it.each(faults)('"%s" notices an engine with "%s"', (law, fault) => {
    const noticed = [SMALL, WIDE].some((limits) =>
      ["tasks", "invoices", "clinic", "shop"].some((name) =>
        check(fixture(name), { limits, faults: [fault] }).found.some((f) => f.law === law),
      ),
    );
    expect(noticed).toBe(true);
  });

  it("about the database notices a question that counts wrongly", () => {
    const { c } = compile(fixture("tasks"));
    const states = sample(check(fixture("tasks"), { limits: SMALL }).reached, 200).map((x) => x.s);
    expect(parity(c, states).differ).toBeUndefined();
    const twist = (text: string) => text.replaceAll(/COUNT\(\*\)(?! FILTER)/g, "(COUNT(*) + 1)");
    expect(parity(c, states, { twist }).differ).toBeDefined();
  });

  it("asks the database for every record of a company with many kinds", () => {
    const thing = { title: "name", fields: { name: { type: "text", need: true } } };
    const { c, problems } = compile({
      space: "big",
      name: "Big",
      kinds: Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`things_${i}`, thing])),
    } as Def);
    expect(problems).toEqual([]);
    expect(parity(c, []).differ).toBeUndefined();
  });
});

describe("the checker's own process", () => {
  const run = (ask: CheckAsk, limits?: Partial<CheckerLimits>) =>
    checkSpaces(ask, { limits: { ...CHECKER_LIMITS[ask.depth], ...limits } }).pipe(
      Stream.runCollect,
      Effect.map((items): ReadonlyArray<AvalonEngineCheckProgress> => [...items]),
    );
  const last = (items: ReadonlyArray<AvalonEngineCheckProgress>) => {
    const item = items.at(-1);
    return item?._tag === "finished" ? item.report : undefined;
  };

  it.live("streams its steps and ends with a passed report", () =>
    Effect.gen(function* () {
      const items = yield* run(askAbout("kennel", kennel(), "full"));
      expect(items.filter((x) => x._tag === "working").length).toBeGreaterThan(3);
      expect(last(items)).toMatchObject({ result: "passed", problems: [] });
    }),
  );

  const stops: ReadonlyArray<{ how: string; limits: Partial<CheckerLimits> }> = [
    { how: "killed for time", limits: { timeoutMs: 300 } },
    { how: "killed for memory", limits: { residentMb: 1 } },
    { how: "crashed", limits: { heapMb: 24 } },
  ];
  it.live.each(stops)("is unfinished when $how", ({ limits }) =>
    Effect.gen(function* () {
      const report = last(yield* run(askAbout("invoices", fixture("invoices"), "full"), limits));
      expect(report?.result).toBe("unfinished");
      expect(report?.unchecked).toHaveLength(1);
    }),
  );
  it.live("keeps the problems it had found when it is stopped", () =>
    Effect.gen(function* () {
      // All of them together take minutes, so the time runs out long after the first problem.
      const sources = starterSources().map((one) => ({
        ...one,
        body: one.body.replace(/^examples:[\s\S]*$/m, ""),
      }));
      const ask: CheckAsk = { sources, before: [], was: sources, depth: "full" };
      const items = yield* run(ask, { timeoutMs: 20_000 });
      expect(last(items)).toMatchObject({
        result: "failed",
        unchecked: ["The check ran out of time and was stopped."],
      });
      expect(last(items)?.problems[0]?.say).toContain("There are no examples.");
    }),
  );
});
