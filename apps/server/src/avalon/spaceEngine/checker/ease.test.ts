// oxlint-disable effecttsgo/node-builtin-import -- reads its made-up Spaces from disk before any runtime.
import * as NodeFS from "node:fs";

import { describe, expect, it } from "@effect/vitest";

import { avalonPageTabs } from "../../../../../../packages/client-runtime/src/avalon/engine/spaceLook.ts";
import { readWhole } from "../build/whole.ts";
import { compileSources } from "../company.ts";
import type { Def } from "../lang.ts";
import { starterSources } from "../starters/starters.ts";
import type { Source } from "../types.ts";
import { yamlOf } from "../yaml.ts";
import { easeOf } from "./ease.ts";
import { easeDrawing } from "./easeDraw.ts";
import { checkOnce, fullCheck } from "./full.ts";

const source = (body: string): Source => ({
  space: /^space: (\w+)/m.exec(body)![1]!,
  version: 1,
  body,
});
const inFile = (name: string) =>
  NodeFS.readFileSync(new URL(`../fixtures/${name}.yaml`, import.meta.url), "utf8")
    .split("---\n")
    .slice(1)
    .map((body) => [source(body).space, source(body)] as const);
const HARD = new Map(inFile("hardToUse"));
/** What stops these from going live as brand-new Spaces, before any long search. */
const stopped = (sources: ReadonlyArray<Source>) =>
  checkOnce({ sources, before: [], depth: "full" }, { known: [], searches: false }).report
    ?.problems ?? [];
const hard = (space: string) => HARD.get(space)!;
const placesOf = (lines: ReadonlyArray<{ readonly at: string }>) => lines.map((one) => one.at);

const DEBTS = (late: string, settled: string, more = "") => `space: debts
name: Debts
kinds:
  debts:
    title: who
    words: { one: Debt, many: Debts }
    fields:
      who: { type: text, need: true }
      amount: { type: money, need: true }
      size: { type: choice, of: [big, small], need: true }
    stages: { open: {}, settled: { ${settled} } }
    moves: { settle: { from: [open], to: settled } }
    done: "stage = 'settled'"
figures:
  late: { is: "${late}", late: true }
roles:
  team:
    debts: { see: all, do: [add, settle] }
screens:
  home:
    do: { buttons: [add debts] }
    ${more}
    all: { list: debts, show: [who, amount, size, stage] }
examples:
  - say: Ann settles hers and Bo has yet to.
    today: 2026-12-22
    steps:
      - { add: debts, as: a, with: { who: Ann Rao, amount: 90, size: big } }
      - { add: debts, as: b, with: { who: Bo Lind, amount: 40, size: big } }
      - { move: a, by: settle }
`;
const FRONT = `space: front
name: Front
uses: { debts: {} }
screens:
  home:
    now: { figures: [debts.late] }
`;

/** The first page and the first record's page, as an owner has them on a phone. */
const drawn = (one: Source) => {
  const def = yamlOf(one) as unknown as Def;
  const drawing = easeDrawing([one], [def], compileSources([one]).c, def);
  const kind = Object.keys(def.kinds)[0]!;
  return {
    page: drawing.page(drawing.many, drawing.owner, { screen: "home" })!.look,
    record: drawing.page(drawing.some, drawing.owner, { record: `${kind}:1` })!.look,
  };
};

describe("a Space that is right and hard to use", () => {
  it.each([
    ["alike", ["screens.home.open"], []],
    ["twins", ["screens.home", "kinds.leaves.fields", "kinds.leaves.moves"], []],
    ["private", ["screens.home.planned", "screens.home.done"], []],
    ["lost", ["kinds.complaints.stages.on_hold", "kinds.complaints.stages.settled"], []],
    ["figures", ["screens.home.now", "screens.home.now", "figures.past_reply"], []],
    ["bigform", [], ["kinds.repairs.fields"]],
    ["firstday", [], ["screens.home"]],
    ["nine", [], ["screens.home"]],
    // The engine lays these out well whatever they say.
    ["unmarked", [], []],
    ["longpage", [], []],
    // Nothing drawn says that a list can never fill for one role.
    ["emptytab", [], []],
  ])("%s", (space, block, told) => {
    const found = Map.groupBy(easeOf([hard(space)]), (one) => one.blocks);
    const at = (place: string) => `${space}: ${place}`;
    expect(placesOf(found.get(true) ?? [])).toEqual(block.map(at));
    expect(placesOf(found.get(false) ?? [])).toEqual(told.map(at));
  });

  it.each([
    // The amount could be written over, and a settled debt still counts until somebody does that.
    ["sum(debts.amount)", "", [true]],
    ["count(debts where size = 'big')", "", [false]],
    ["count(debts where size = 'big')", "locks: true", [true]],
    ["sum(debts.amount where stage = 'open')", "", []],
  ])("counts finished ones in red: %s {%s}", (late, settled, blocks) => {
    const red = (...sources: ReadonlyArray<Source>) =>
      easeOf(sources).flatMap((one) => (one.at === "debts: figures.late" ? [one.blocks] : []));
    const shown = source(DEBTS(late, settled, "now: { figures: [late] }"));
    expect(red(shown)).toEqual(blocks);
    // It is as red on the page of another Space.
    const unshown = source(DEBTS(late, settled));
    expect(red(unshown)).toEqual([]);
    expect(red(unshown, source(FRONT))).toEqual(blocks);
  });

  it("is only told that records read the same when each example adds one", () => {
    const one = hard("alike");
    const def = yamlOf(one) as unknown as Def;
    const [story] = def.examples!;
    const [today, ...adds] = [story!, ...story!.steps.filter((step) => "add" in step)] as const;
    const examples = adds.map((step, at) => ({ ...today, say: `Request ${at}.`, steps: [step] }));
    expect(easeOf([{ ...one, body: JSON.stringify({ ...def, examples }) }])).toEqual([
      expect.objectContaining({
        at: "alike: screens.home.open",
        blocks: false,
        say: expect.stringMatching(/^Different requests read the same, such as "Toner/),
      }),
    ]);
    // The same request told once has nothing to be told apart from.
    const alone = { ...def, examples: examples.slice(0, 1) };
    expect(easeOf([{ ...one, body: JSON.stringify(alone) }])).toEqual([]);
  });

  it("is refused by the check before the long search", () => {
    const report = fullCheck({ sources: [hard("lost")], before: [], depth: "full" });
    expect(report.result).toBe("failed");
    expect(report.states).toBe(0);
    expect(report.problems[0]).toEqual({
      place: "lost: kinds.complaints.stages.on_hold",
      say: 'No page leads to complaints at "On hold". Add a list with where: "stage = \'on_hold\'": it becomes a tab beside the others.',
      fits: [],
    });
  });

  it("stops a live one from changing only by what the change makes worse", () => {
    const live = hard("twins");
    const changed = (from: string, to: string) => ({ ...live, body: live.body.replace(from, to) });
    const renamed = easeOf([changed("name: Leave", "name: Time off")], [live]);
    expect(renamed.map((one) => one.wasSo)).toEqual([true, true, true]);
    expect(easeOf([live], [live])).toEqual([]);
    const worse = easeOf([changed("refuse: {", "refuse: { words: Edit leave,")], [live]);
    expect(worse.filter((one) => !one.wasSo)).toEqual([
      {
        blocks: true,
        wasSo: false,
        at: "twins: kinds.leaves.moves",
        say: 'Two buttons on its page read "Edit leave". Give each its own `words`.',
      },
    ]);
  });

  it("only tells a gap a live one had, when a new example is the first to come to it", () => {
    const now = hard("lost");
    const def = yamlOf(now) as unknown as Def;
    const examples = def.examples!.map((one) => ({ ...one, steps: one.steps.slice(0, 1) }));
    const live = { ...now, body: JSON.stringify({ ...def, examples }) };
    expect(easeOf([live]).filter((one) => one.blocks)).toEqual([]);
    expect(easeOf([now], [live]).filter((one) => one.blocks)).toEqual([
      expect.objectContaining({ at: "lost: kinds.complaints.stages.on_hold", wasSo: true }),
      expect.objectContaining({ at: "lost: kinds.complaints.stages.settled", wasSo: true }),
    ]);
  });

  it("is refused without a page of its own", () => {
    const { screens: _, ...def } = yamlOf(hard("alike")) as unknown as Def;
    const [first] = stopped([{ ...hard("alike"), body: JSON.stringify(def) }]);
    expect(first).toMatchObject({ place: "alike: screens" });
  });
});

describe("a Space nobody would find hard", () => {
  it.each(inFile("easyToUse"))("%s", (_, one) => {
    expect(stopped([one])).toEqual([]);
  });

  it("is each ready-made one, as if a company had just written all of them", () => {
    expect(stopped(starterSources())).toEqual([]);
  });
});

describe("a page the engine lays out", () => {
  it("has one row of tabs for lists of one kind, in the order written", () => {
    const [only, ...more] = avalonPageTabs(drawn(hard("nine")).page);
    expect(more).toEqual([]);
    expect(only).toMatchObject({ _tag: "tabs", open: "home.today" });
    expect(only?._tag === "tabs" && only.lists.map((one) => one.label)).toEqual([
      "Today",
      "Mine",
      "Inside",
      "Upcoming",
      "Contractors",
      "Couriers",
      "Missed",
      "Left",
      "Everything",
    ]);
    const tasks = starterSources().filter((one) => one.space === "tasks");
    expect(JSON.stringify(yamlOf(tasks[0]!))).not.toContain("instead_of");
  });

  it("says the stage where a list mixes them, and folds a long record and a long form", () => {
    const { page } = drawn(hard("unmarked"));
    expect(page.blocks[0]).toMatchObject({ _tag: "list", lead: "stage" });
    const [record] = drawn(hard("longpage")).record.blocks.filter((one) => one._tag === "record");
    expect(record?._tag === "record" && [record.fields.length, record.folded.length]).toEqual([
      15, 11,
    ]);
    // It says no `asks`, so all it needs is shown and the rest waits under More.
    const { main } = drawn(hard("bigform")).page.can;
    expect(main?.asks.filter((one) => one.more !== true)).toHaveLength(10);
    expect(main?.asks).toHaveLength(14);
  });
});

describe("a word that is no longer written", () => {
  const old = (one: Source): Source => ({
    ...one,
    body: one.body.replace(/(shipped:\s*\{)(\s*list)/, "$1 instead_of: mine, as: [rows, table],$2"),
  });

  it("is refused in a new Space, by its place", () => {
    const orders = old(hard("emptytab"));
    expect(readWhole([], orders).problems).toEqual([
      expect.objectContaining({ place: "screens.home.shipped.instead_of" }),
      expect.objectContaining({
        place: "screens.home.shipped.as",
        say: "A list is drawn as rows, board or calendar, not table.",
      }),
    ]);
    const many = hard("figures").body.replace("past_reply]", "past_reply, by_phone, by_web]");
    expect(
      placesOf(readWhole([], source(many)).problems.map(({ place }) => ({ at: place }))),
    ).toEqual(["screens.home.now.figures"]);
  });

  it("still loads and looks right where it is live, and on the way back to it", () => {
    const live = old(hard("emptytab"));
    const changed = { space: live.space, body: live.body.replace("name: Orders", "name: Sales") };
    expect(readWhole([live], changed).problems).toEqual([]);
    expect(readWhole([], { ...live, back: 1 }).problems).toEqual([]);
    expect(avalonPageTabs(drawn(live).page)).toHaveLength(1);
  });
});

describe("where a record stands", () => {
  const jobs = source(`space: jobs
name: Jobs
kinds:
  jobs:
    title: name
    words: { one: Job, many: Jobs, add: New job }
    fields:
      name: { words: Name, type: text, need: true }
      size: { words: Size, type: choice, of: [small, large] }
    stages: { open: { words: Open }, on_hold: { words: On hold }, sent: { words: Sent }, done: { words: Done } }
    moves:
      hold: { words: Hold, from: [open], to: on_hold }
      send: { words: Send, from: [open], to: sent }
      finish: { words: Finish, from: [open], to: done }
    values:
      health: "if(size = 'large', 'at risk', 'on track')"
      standing: "if(stage = 'sent', if(size = 'large', 'overdue', 'waiting'), if(size = 'large', 'at risk', 'on track'))"
      running: "if(stage in ('open', 'on_hold'), 'yes', 'no')"
    done: "stage = 'done'"
roles: { staff: { jobs: { see: all, show: all, do: [add, edit, hold, send, finish] } } }
screens:
  home:
    all: { list: jobs, show: [name, health] }
    running: { words: Running, list: jobs, where: "running = 'yes' and size = 'small'", show: [name] }
    waiting: { words: Waiting, list: jobs, where: "stage = 'sent'", show: [name] }
  job:
    of: jobs
    top: { record: [size, health, standing], lead: [health, standing] }
examples:
  - say: Four jobs, one at each stage.
    today: 2026-12-22
    me: rhea
    steps:
      - { add: jobs, as: a, with: { name: Alder, size: small } }
      - { add: jobs, as: b, with: { name: Birch, size: small } }
      - { move: b, by: hold }
      - { add: jobs, as: c, with: { name: Cedar, size: large } }
      - { move: c, by: send }
      - { add: jobs, as: d, with: { name: Damson, size: small } }
      - { move: d, by: finish }
`);
  const def = yamlOf(jobs) as unknown as Def;
  const drawing = easeDrawing([jobs], [def], compileSources([jobs]).c, def);

  it("is said on its page past the first stage, unless a word there already says it", () => {
    const heads = [1, 2, 3, 4].map((id) => {
      const page = drawing.page(drawing.some, drawing.owner, { record: `jobs:${id}` });
      return [page?.look.head?.text, page?.look.head?.key.map((one) => one.text)];
    });
    expect(heads).toEqual([
      ["On track", ["On track"]],
      ["On hold", []],
      ["Overdue", []],
      ["Done", []],
    ]);
    // What stood there before goes among the details, and says nothing once it is finished.
    const details = [2, 3, 4].map((id) => {
      const page = drawing.page(drawing.some, drawing.owner, { record: `jobs:${id}` });
      const [own] = page!.look.blocks.filter((one) => one._tag === "record");
      return own?.fields.map((one) => one.text);
    });
    expect(details).toEqual([["Small", "On track", "On track"], ["Large", "At risk"], ["Small"]]);
  });

  it("is said on the rows of a list that mixes stages, but for the first of them", () => {
    const { blocks } = drawing.page(drawing.some, drawing.owner, { screen: "home" })!.look;
    const said = blocks.flatMap((one) =>
      one._tag === "list" ? [[one.id, one.rows.map((row) => row.spoken).toSorted()]] : [],
    );
    expect(Object.fromEntries(said)).toEqual({
      "home.all": [
        "Alder, On track",
        "Done, Damson, On track",
        "On hold, Birch, On track",
        "Sent, Cedar, At risk",
      ],
      "home.running": ["Alder", "On hold, Birch"],
      "home.waiting": ["Cedar"],
    });
  });
});
