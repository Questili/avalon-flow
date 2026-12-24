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
import { fullCheck } from "./full.ts";

const source = (body: string): Source => ({
  space: /^space: (\w+)/m.exec(body)![1]!,
  version: 1,
  body,
});
const HARD = new Map(
  NodeFS.readFileSync(new URL("../fixtures/hardToUse.yaml", import.meta.url), "utf8")
    .split("---\n")
    .slice(1)
    .map((body) => [source(body).space, source(body)] as const),
);
const hard = (space: string) => HARD.get(space)!;
const placesOf = (lines: ReadonlyArray<{ readonly at: string }>) => lines.map((one) => one.at);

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

/** A Space with this many lists of as many kinds on its page, with a dozen records in each. */
const wide = (lists: number) => {
  const names = Array.from({ length: lists }, (_, at) => `kind_${String.fromCharCode(97 + at)}`);
  return source(`space: wide
name: Wide
kinds:
${names.map((name) => `  ${name}: {title: what, fields: {what: {type: text, need: true}, day: {type: date}}}`).join("\n")}
screens:
  home:
${names.map((name) => `    ${name}: {list: ${name}, show: [what, day]}`).join("\n")}
examples:
  - say: One of each.
    today: 2026-12-22
    steps:
${names.map((name) => `      - {add: ${name}, with: {what: ${name}, day: 2026-12-22}}`).join("\n")}
`);
};

describe("a Space that is right and hard to use", () => {
  it.each([
    ["alike", ["screens.home.open", "screens.home.arrived"], []],
    ["twins", ["screens.home", "kinds.leaves.fields", "kinds.leaves.moves"], []],
    ["private", ["screens.home.planned", "screens.home.done"], []],
    ["lost", ["kinds.complaints.stages.on_hold", "kinds.complaints.stages.settled"], []],
    ["figures", ["screens.home.now", "figures.past_reply"], []],
    ["badge", [], ["kinds.permits.waits"]],
    ["bigform", [], ["kinds.repairs.fields"]],
    ["firstday", [], ["screens.home"]],
    // The engine lays these out well whatever they say.
    ["nine", [], []],
    ["unmarked", [], []],
    ["longpage", [], []],
    // Nothing drawn says that a list can never fill for one role.
    ["emptytab", [], []],
  ])("%s", (space, block, told) => {
    const found = easeOf([hard(space)]);
    const at = (place: string) => `${space}: ${place}`;
    expect(placesOf(found.block)).toEqual(block.map(at));
    expect(placesOf(found.hard)).toEqual(told.map(at));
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

  it("stops a live one from changing only where it gets worse", () => {
    const renamed = (one: Source) => ({
      ...one,
      body: one.body.replace(/^name: .*/m, "name: New"),
    });
    const twins = easeOf([renamed(hard("twins"))], [hard("twins")]);
    expect(twins.block).toEqual([]);
    expect(twins.hard).toHaveLength(3);
    expect(easeOf([hard("twins")], [hard("twins")])).toEqual({ block: [], hard: [] });

    expect(easeOf([wide(6)]).block).toEqual([]);
    expect(easeOf([renamed(wide(12))], [wide(12)]).block).toEqual([]);
    const [longer, ...more] = easeOf([wide(13)], [wide(12)]).block;
    expect(more).toEqual([]);
    expect(longer).toMatchObject({ at: "wide: screens.home" });
    expect(longer!.say).toMatch(/begins \d\.\d screens down, after 12 others/);
  });

  it("finds nothing to refuse in the ready-made Spaces", () => {
    expect(easeOf(starterSources()).block).toEqual([]);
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
