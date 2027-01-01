// ease.ts: what is right and still hard to use, measured on the pages a Space draws. No rule here
// knows what a record is about: only what a reader can tell apart, reach and do.
import type { AvalonEngineDoable } from "@t3tools/contracts/avalonEngine";

import type {
  AvalonBlockLook,
  AvalonListLook,
  AvalonPageLook,
  AvalonRowLook,
  AvalonTabsLook,
} from "../../../../../../packages/client-runtime/src/avalon/engine/lookTypes.ts";
import {
  avalonGlance,
  avalonListHolds,
  avalonPageGlance,
  avalonPageHolds,
  avalonPageTabs,
  avalonUnused,
} from "../../../../../../packages/client-runtime/src/avalon/engine/spaceLook.ts";
import { compileSources } from "../company.ts";
import { topAggs } from "../engine.ts";
import type { C, Def, Node } from "../lang.ts";
import { figureRef } from "../service/lists.ts";
import { answering, PRIVATE } from "../service/shapes.ts";
import { figureLabel, kindWords, stageLabel } from "../service/words.ts";
import { allReads } from "../sight.ts";
import type { RawRow, Source, Who } from "../types.ts";
import { yamlOf } from "../yaml.ts";
import { easeDrawing, type EaseDrawing, type Held } from "./easeDraw.ts";
import type { Hard } from "./walk.ts";

/** `blocks` when it is wrong whatever was meant. `wasSo` when what it was made from has it too. */
export type Ease = Hard & { readonly blocks: boolean; readonly wasSo: boolean };

/** Phone screens above the last thing on a record's page, the one page that keeps its lists apart. */
const MOST_SCREENS = 3.5;
/** Tabs in one row: a phone shows three, and the rest wait under More. */
const MOST_TABS = 8;
/** The part of a list's rows that may read like another, and how many rows it takes to judge. */
const [MOST_ALIKE, ROWS_TO_JUDGE] = [0.2, 4];
/** Answers a form can't be saved without, and fields it shows at once. */
const [MOST_NEEDED, MOST_ASKED] = [5, 8];

/** About what a phone gives each part, in points, and what is left for them under its bars. */
const TALL = { screen: 660, row: 48, twoLines: 68, head: 68, tabs: 56, number: 76, field: 48 };
const [CHART, BOARD] = [260, 420];

type Place = AvalonBlockLook | AvalonTabsLook;
/** The list a place opens on: its first, or when that is empty the next that holds something. */
const openIn = (place: AvalonListLook | AvalonTabsLook) =>
  place._tag === "list"
    ? place
    : (place.lists.find((one) => one.id === place.open && avalonListHolds(one)) ??
      place.lists.find(avalonListHolds) ??
      place.lists[0]!);
const tallOf = (place: Place, starts: number | undefined): number => {
  switch (place._tag) {
    case "panel":
      return (
        (place.lead === null ? 0 : TALL.number) +
        (TALL.number / 2) * place.rest.length +
        CHART * place.charts.length
      );
    case "record":
      return TALL.head + TALL.field * place.fields.length;
    default: {
      const whole = openIn(place);
      const list = (starts === undefined ? null : avalonGlance(whole, starts)) ?? whole;
      const head = place._tag === "tabs" ? TALL.tabs : TALL.head;
      if (list.view === "board") return head + BOARD;
      const lines = list.rows.map((row) =>
        row.second.length > 0 || row.lead._tag === "stage" ? TALL.twoLines : TALL.row,
      );
      const lanes = list.lanes.filter((lane) => lane.rows.length > 0).length;
      return head + lines.reduce((sum, one) => sum + one, lanes * 24);
    }
  }
};
/** Where the last thing on a page begins, in phone screens, and how many stand before it. */
const lastOn = (look: AvalonPageLook) => {
  const places = avalonPageHolds(avalonPageTabs(look));
  const starts = avalonPageGlance(look, places);
  const above = places.slice(0, -1).reduce((sum, one) => sum + tallOf(one, starts.get(one.id)), 0);
  const last = places.at(-1);
  const name = last === undefined || !("label" in last) ? undefined : last.label;
  return { at: above / TALL.screen, name: name ?? "The last list", before: places.length - 1 };
};

const manyOf = (c: C, kind: string) => kindWords(kind, c.kinds[kind]!.d).many.toLowerCase();
const twice = (all: ReadonlyArray<string>) => {
  const seen = Map.groupBy(all, (one) => one.trim().toLowerCase());
  return [...seen.values()].flatMap((some) => (some.length > 1 && some[0] ? [some[0]] : []));
};
const listsOf = (look: AvalonPageLook) => look.blocks.filter((one) => one._tag === "list");
/** What tells a row's stage without naming it: finished or late, and any choice beside it. */
const marksOf = (row: AvalonRowLook) =>
  [
    row.tone,
    // How many days late one is tells nothing of its stage.
    row.late?.replace(/(?: · )?\d+ days? late$/, ""),
    ...row.cells.filter((one) => one.role === "choice").map((one) => one.text),
  ].join("/");

/** A finding before it is told: the same `rule` at the same place is the same finding. */
type Found = Hard & { readonly rule: string; readonly blocks: boolean };
type Tell = (found: Found) => void;

/** What one page shows one reader, with a lot on it. */
function measurePage(space: EaseDrawing, tell: Tell, screen: string, role: string, who: Who) {
  const { c } = space;
  const page = space.page(space.many, who, { screen });
  if (page === undefined) return;
  const { look, view } = page;
  const forRole = who.owner ? "" : ` for ${role}`;
  for (const one of avalonPageTabs(look)) {
    const tabs = one._tag === "tabs" ? one.lists.length : 0;
    if (tabs > MOST_TABS)
      tell({
        rule: "tabs",
        at: `screens.${screen}`,
        say: `${tabs} lists share one row of tabs${forRole}, and a phone shows three of them. Put those people open every day first, and move some to a screen of their own.`,
        blocks: false,
      });
  }

  for (const list of listsOf(look)) {
    const { rows } = list;
    const { kind } = list.block;
    const at = `screens.${list.id}`;
    const shut = rows.filter((row) => row.title === PRIVATE);
    if (shut.length > 0) {
      const isAll = shut.length === rows.length;
      const title = c.kinds[kind]!.title.join(" and ");
      tell({
        rule: "nameless",
        at,
        say: `${isAll ? "Every row reads" : "Some rows read"} “${PRIVATE}”${forRole}: ${title} links to what they can't open. Let them see it, or put something they can read in kinds.${kind}.title.`,
        // Some may be hidden on purpose. All of them never are.
        blocks: isAll,
      });
      continue;
    }
    // Another telling of a story has the same people, days and numbers in it, and two records with
    // nothing between them have nothing to show.
    const held = recordsOf(space, kind);
    const storyOf = (row: AvalonRowLook) => space.many.toldIn.get(row.id);
    const isLone = new Set(rows.map((row) => storyOf(row)?.telling)).size === rows.length;
    const told = Map.groupBy(rows, (row) => `${isLone ? "" : storyOf(row)?.telling} ${row.spoken}`);
    const alike = [...told.values()].filter(
      (some) =>
        new Set(some.map((row) => held.get(row.id)?.holds)).size > 1 &&
        (!isLone || new Set(some.map((row) => storyOf(row)?.story)).size > 1),
    );
    const same = alike.reduce((sum, some) => sum + some.length, 0);
    if (rows.length >= ROWS_TO_JUDGE && same / rows.length > MOST_ALIKE)
      tell({
        rule: "alike",
        at,
        say: `Different ${manyOf(c, kind)} read the same${forRole}, such as "${alike[0]![0]!.spoken.slice(0, 60)}". Add to \`show\` what tells them apart: a person, a day or a number.`,
        // One in each story may only be the same person met again, so that is no proof.
        blocks: !isLone,
      });
    // Who isn't shown the stage can't be told by it, so it is asked of the record itself.
    const unsaid = rows.flatMap((row) => {
      const stage = held.get(row.id)?.stage;
      const isSaid = stage === undefined || row.spoken.includes(stageLabel(c.kinds[kind], stage));
      return isSaid || row.row.cells.stage !== undefined ? [] : [{ row, stage }];
    });
    for (const some of Map.groupBy(unsaid, ({ row }) => marksOf(row)).values()) {
      const stages = [...new Set(some.map((one) => one.stage))];
      if (stages.length > 1)
        tell({
          rule: "stages",
          at,
          say: `${stages.join(", ")} look the same here${forRole}. Show the stage, or give each a list of its own.`,
          blocks: false,
        });
    }
  }

  const twins = (what: string, at: string, all: ReadonlyArray<string>) => {
    for (const word of twice(all))
      tell({
        rule: `twins ${what} ${word.toLowerCase()}`,
        at,
        say: `Two ${what} here read "${word}". Give each its own \`words\`.`,
        blocks: true,
      });
  };
  const said = new Set(
    look.blocks.flatMap((one) =>
      one._tag === "panel" ? [one.lead, ...one.rest].map((each) => each?.name) : [],
    ),
  );
  for (const block of view.blocks)
    if (block._tag === "figures")
      twins(
        "figures",
        `screens.${block.id}`,
        block.items
          .filter((one) => said.has(one.name))
          .map((one) => [one.from, one.label, one.period].filter(Boolean).join(" ")),
      );
  twins(
    "lists",
    `screens.${screen}`,
    listsOf(look).map((one) => [one.from, one.label].filter(Boolean).join(" ")),
  );
  const acts = [look.can.main, ...look.can.more].filter((one) => one !== null);
  twins(
    "buttons",
    `screens.${screen}`,
    acts.map((one) => one.label),
  );
  const adds = [...acts, ...view.blocks.flatMap((one) => (one._tag === "list" ? one.can : []))];
  for (const add of new Map(adds.map((one) => [`${one.kind} ${one.id}`, one])).values())
    if (add.id === "add") measureForm(tell, add);
}

type Kept = { readonly stage: string | undefined; readonly holds: string };
const keptIn = new WeakMap<EaseDrawing, Map<string, ReadonlyMap<string, Kept>>>();
/** Each record a full page may hold: its stage, and all that people wrote on it. */
function recordsOf(space: EaseDrawing, kind: string): ReadonlyMap<string, Kept> {
  const known = keptIn.get(space) ?? new Map<string, ReadonlyMap<string, Kept>>();
  keptIn.set(space, known);
  const had = known.get(kind);
  if (had !== undefined) return had;
  const fields = Object.values(space.c.kinds[kind]!.fields).filter((one) => !one.d.auto);
  const records = new Map(
    space.rows(space.many, kind).map((row): readonly [string, Kept] => [
      row.id,
      {
        stage: row.stage ?? undefined,
        holds: JSON.stringify([
          row.stage,
          row.currency,
          ...fields.map((one) => row.cells[one.name]),
        ]),
      },
    ]),
  );
  known.set(kind, records);
  return records;
}

function measureForm(tell: Tell, { kind, label, asks }: AvalonEngineDoable) {
  const shown = asks.filter((one) => one.more !== true);
  const needed = asks.filter((one) => one.need && one.start === undefined);
  if (needed.length > MOST_NEEDED)
    tell({
      rule: "form",
      at: `kinds.${kind}.fields`,
      say: `"${label}" can't be saved without ${needed.length} answers. Keep need: true for what is known when one is added, and let a later move ask for the rest.`,
      blocks: false,
    });
  else if (shown.length > MOST_ASKED)
    tell({
      rule: "form",
      at: `kinds.${kind}.asks`,
      say: `"${label}" shows ${shown.length} fields at once. Name the 3 to 6 that matter first.`,
      blocks: false,
    });
  for (const word of twice(asks.map((one) => one.label)))
    tell({
      rule: `twins fields ${word.toLowerCase()}`,
      at: `kinds.${kind}.fields`,
      say: `Two fields read "${word}". Give each its own \`words\`.`,
      blocks: true,
    });
}

/** Records no chain of taps leads an owner to, from any page of the Space. */
function measureLost(space: EaseDrawing, tell: Tell) {
  const { c, def, homes, owner, records, some } = space;
  const [first] = Object.keys(def.kinds ?? {});
  if (homes.length === 0 && first !== undefined)
    tell({
      rule: "no page",
      at: "screens",
      say: `Nobody can open this Space: it has no page of its own. Add a \`home\` screen with a list of ${manyOf(c, first)} and a button that adds one.`,
      blocks: true,
    });
  if (homes.length === 0) return;
  const wanted = new Set(records.map((row) => row.id));
  const met = new Set<string>();
  const next: Array<string> = [];
  const meet = (id: string | null) => {
    if (id === null || met.has(id)) return;
    met.add(id);
    wanted.delete(id);
    next.push(id);
  };
  const visit = (ask: { readonly screen?: string; readonly record?: string }) => {
    const view = space.page(some, owner, ask)?.view;
    for (const block of view?.blocks ?? []) {
      const rows = block._tag === "list" ? block.rows : block._tag === "record" ? [block.row] : [];
      for (const row of rows) {
        meet(row.id);
        for (const cell of Object.values(row.cells))
          if (typeof cell === "object" && cell?._tag === "links")
            for (const one of cell.to) meet(one.id);
      }
      if (block._tag === "list")
        for (const id of space.further(some, owner, block, { screen: view!.screen.id, ...ask }))
          meet(id);
    }
  };
  for (const screen of homes) visit({ screen });
  for (let at = 0; at < next.length && wanted.size > 0; at++) visit({ record: next[at]! });
  const lost = records.filter((row) => wanted.has(row.id));
  for (const [kind, rows] of Map.groupBy(lost, (row) => row.kind)) {
    const stages = [...new Set(rows.flatMap((row) => (row.stage ? [row.stage] : [])))];
    const isAll =
      stages.length === 0 || records.every((row) => row.kind !== kind || wanted.has(row.id));
    const many = manyOf(c, kind);
    if (isAll)
      tell({
        rule: "lost",
        at: `kinds.${kind}`,
        say: `No page leads to ${many}. Add a list of them to a screen.`,
        blocks: true,
      });
    else
      for (const stage of stages)
        tell({
          rule: "lost",
          at: `kinds.${kind}.stages.${stage}`,
          say: `No page leads to ${many} at "${stageLabel(c.kinds[kind], stage)}". Add a list with where: "stage = '${stage}'": it becomes a tab beside the others.`,
          blocks: true,
        });
  }
}

/** One record at each stage, as its own page is drawn for each reader. */
function measureRecords(space: EaseDrawing, tell: Tell) {
  const { owner, people, records, some } = space;
  const first = new Map(records.map((row) => [`${row.kind} ${row.stage}`, row]));
  for (const row of first.values())
    for (const who of [owner, ...people.map(([, one]) => one)]) {
      const page = space.page(some, who, { record: row.id });
      if (page === undefined) continue;
      const at = `kinds.${row.kind}`;
      const last = lastOn(page.look);
      if (last.at > MOST_SCREENS)
        tell({
          rule: "reach",
          at,
          say: `On a phone, "${last.name}" begins ${last.at.toFixed(1)} screens down its page, after ${last.before} others. Link fewer kinds to it, or show fewer fields and lists on its screen.`,
          blocks: false,
        });
      const can = page.view.about?.can ?? [];
      const fields = page.look.blocks.flatMap((one) =>
        one._tag === "record" ? [...one.fields, ...one.folded] : [],
      );
      for (const [what, group, all] of [
        ["buttons", "moves", can.map((one) => one.label)],
        ["fields", "fields", fields.map((one) => one.label)],
      ] as const)
        for (const word of twice(all))
          tell({
            rule: `twins ${what} ${word.toLowerCase()}`,
            at: `${at}.${group}`,
            say: `Two ${what} on its page read "${word}". Give each its own \`words\`.`,
            blocks: true,
          });
    }
}

/** Whether somebody could still take this record out of what a figure asks for. A day passed stays passed. */
const mayChange = (c: C, row: RawRow, where: Node | undefined) => {
  const { d } = c.kinds[row.kind]!;
  if (where === undefined || d.posted || d.stages?.[row.stage ?? ""]?.locks) return false;
  return allReads(c, where, row.kind).some(({ kind, name }) => {
    const field = c.kinds[kind]?.fields[name];
    return field !== undefined && !field.d.auto && field.ty.t !== "date";
  });
};

/** Numbers shown as late that finished records keep up, so they never go down. */
function measureRed(space: EaseDrawing, tell: Tell) {
  const { c, def, defs, later, owner, records, some } = space;
  // Any Space's page may show it. One shown for a day or a month starts over with the next.
  const shown = new Set(
    defs.flatMap((one) =>
      Object.values(one.screens ?? {})
        .flatMap((screen) => Object.values(screen ?? {}))
        .flatMap(
          (block) => (block as { readonly figures?: ReadonlyArray<string> } | null)?.figures ?? [],
        )
        .map((written) => figureRef(one.space, written))
        .flatMap(({ how, key }) => (how === undefined ? [key] : [])),
    ),
  );
  for (const [key, figure] of Object.entries(c.figures)) {
    if (figure.late === undefined || !shown.has(key) || !key.startsWith(`${def.space}__`)) continue;
    for (const agg of topAggs(figure.node)) {
      const done = c.kinds[agg.kind]?.done;
      if (done === undefined) continue;
      const counts = (at: Held, row: RawRow | undefined) => {
        if (row === undefined) return false;
        const answer = answering(c, row, owner.id, `${at.today}T09:00`);
        return (
          answer(done) === true &&
          (agg.where === undefined || answer(agg.where) === true) &&
          (agg.item === undefined || Number(answer(agg.item) ?? 0) !== 0)
        );
      };
      const afterwards = new Map(space.rows(later, agg.kind).map((row) => [row.id, row]));
      const kept = records.filter(
        (row) =>
          row.kind === agg.kind && counts(some, row) && counts(later, afterwards.get(row.id)),
      );
      if (kept.length === 0) continue;
      const blocks = kept.some((row) => !mayChange(c, row, agg.where));
      tell({
        rule: "red",
        at: `figures.${key.slice(def.space.length + 2)}`,
        say: `"${figureLabel(c, key)}" shows in red and counts finished ${manyOf(c, agg.kind)}, so it ${blocks ? "never goes down" : "goes down only when somebody changes those"}. Leave them out in its \`where\`.`,
        blocks,
      });
    }
  }
}

/** With nothing there yet, somebody can begin: by a button whose own needs they can add as well. */
function measureFirstDay(space: EaseDrawing, tell: Tell) {
  const { c, def, homes, none, owner, people } = space;
  if (homes.length === 0 || Object.keys(def.kinds ?? {}).length === 0) return;
  const begins = (
    who: Who,
    add: AvalonEngineDoable | null | undefined,
    met: ReadonlyArray<string> = [],
  ): boolean =>
    add != null &&
    add.asks.every(({ need, start, type }) => {
      if (!need || start !== undefined || type._tag !== "link" || met.includes(type.kind))
        return true;
      return begins(who, space.adds(none, who, type.kind), [...met, type.kind]);
    });
  for (const [role, who] of [["owner", owner] as const, ...people]) {
    const mayAdd = Object.values(c.kinds).some(
      (kind) =>
        kind.space === def.space &&
        kind.part === undefined &&
        (who.owner ||
          who.roles.some((one) =>
            space.roled.roles[one]?.[kind.name]?.some((grant) => grant.do.has("add")),
          )),
    );
    const pages = homes.flatMap((screen) => space.page(none, who, { screen }) ?? []);
    if (!mayAdd || pages.length === 0) continue;
    const firsts = pages.flatMap(({ view }) => avalonUnused(view, space.context(none)) ?? []);
    if (firsts.some((one) => begins(who, one.add))) continue;
    const button = firsts.find((one) => one.add !== null)?.add;
    const at = `screens.${homes[0]}`;
    if (who.owner)
      tell({
        rule: "first day",
        at,
        say: "On the first day an owner finds nothing here to begin with. Put an add button for what comes first in a `buttons` block.",
        blocks: true,
      });
    // Whoever has no button at all works on what others add.
    else if (button)
      tell({
        rule: `first day ${role}`,
        at,
        say: `"${button.label}" needs a record ${role} can't add, so on the first day they are stuck. Let them add that too, or make the link optional.`,
        blocks: false,
      });
  }
}

const defOf = (sources: ReadonlyArray<Source>, space: string) => {
  const found = sources.find((one) => one.space === space);
  return found && (yamlOf(found) as unknown as Def);
};
/** With `examples`, as it would be with those in place of its own. */
function measure(
  sources: ReadonlyArray<Source>,
  space: string,
  examples?: Def["examples"],
): ReadonlyArray<Found> {
  const { c, problems } = compileSources(sources);
  const own = defOf(sources, space);
  if (problems.length > 0 || own === undefined) return [];
  const defs = sources.map((one) => yamlOf(one) as unknown as Def);
  const def = examples === undefined ? own : { ...own, examples };
  const drawing = easeDrawing(sources, defs, c, def);
  const found = new Map<string, Found>();
  // What several roles meet at one place is told once, as an owner meets it where they do.
  const tell: Tell = (one) => {
    // A page may offer another Space's form, which is that Space's to mend.
    const [part, kind = ""] = one.at.split(".");
    if (part === "kinds" && c.kinds[kind]?.space !== space) return;
    const key = `${one.at} ${one.rule}`;
    const had = found.get(key);
    if (had === undefined || (one.blocks && !had.blocks)) found.set(key, one);
  };
  for (const screen of drawing.homes)
    for (const [role, who] of [["owner", drawing.owner] as const, ...drawing.people])
      measurePage(drawing, tell, screen, role, who);
  measureLost(drawing, tell);
  measureRecords(drawing, tell);
  measureRed(drawing, tell);
  measureFirstDay(drawing, tell);
  return [...found.values()];
}

/**
 * Every Space here that isn't as it was in `made`, what these were made from. A new example may be the
 * first to come to a gap that was there all along, so what it was made from is asked with that one too.
 */
export const easeOf = (
  sources: ReadonlyArray<Source>,
  made: ReadonlyArray<Source> = [],
): ReadonlyArray<Ease> =>
  sources.flatMap(({ body, space }) => {
    const old = made.find((one) => one.space === space);
    if (old?.body === body) return [];
    const found = measure(sources, space);
    const were =
      old === undefined || found.length === 0
        ? []
        : [...measure(made, space), ...measure(made, space, defOf(sources, space)?.examples)];
    const had = new Set(were.map((one) => `${one.at} ${one.rule}`));
    return found.map(({ at, blocks, rule, say }) => ({
      at: `${space}: ${at}`,
      say,
      blocks,
      wasSo: had.has(`${at} ${rule}`),
    }));
  });
