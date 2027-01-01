import {
  AVALON_READ_STOPPED,
  type AvalonEngineBlockView,
  type AvalonEngineCard,
  type AvalonEngineDoable,
  type AvalonEngineFigure,
  type AvalonEngineFormField,
  type AvalonEngineListInput,
  type AvalonEnginePageView,
} from "@t3tools/contracts/avalonEngine";
import * as Effect from "effect/Effect";
import { topAggs } from "../engine.ts";
import { walk, type Node } from "../lang.ts";
import { periodLabel, periodSpan } from "../periods.ts";
import { PROMISES } from "../promises/builtIn.ts";
import { opensAll } from "../sight.ts";
import { isStopped } from "../settled.ts";
import { CurrentReadSession } from "../store/readSession.ts";
import type { ListAnswer, ListAsk, Raw, RawRow } from "../types.ts";
import { behindOf } from "./behind.ts";
import { type SpaceOutline } from "./compose.ts";
import { printOptionsOf } from "../prints/words.ts";
import {
  answering,
  addDoable,
  asksFor,
  cellOf,
  columnOf,
  factCells,
  factsOf,
  heldToNothing,
  fitting,
  isPast,
  mentionsMe,
  PRIVATE,
  recordDoables,
  saysLate,
  stageLabels,
  titleOf,
  typeIn,
  valueType,
  type Lookup,
} from "./shapes.ts";
import { presetOf } from "./presets.ts";
import { stageSaidBy } from "./stageSaid.ts";
import { figureLabel, kindCountLabel, labelOf, optionLabel, partLabel, readable } from "./words.ts";
import { formLookup } from "./formStarts.ts";
import { pickNone } from "./pickNone.ts";
import {
  type Drawing,
  type ListSpec,
  PICK,
  begin,
  type Room,
  askingOf,
  askerOf,
  homeOf,
  figureRef,
  cardOf,
  withOrigin,
  blocksOf,
  listsFor,
  plainColumns,
  paused,
  rowView,
  shutsParts,
  readLookup,
  type PageInput,
  openPage,
  pickSpec,
  listSpec,
  canSet,
  readsIn,
  listBlock,
  type Grouped,
} from "./lists.ts";

type Changes = Pick<AvalonEngineListInput, "search" | "filters" | "sort" | "group" | "cursor">;
/** A block whose records are read but whose ids don't have names yet. */
type Drawn = {
  readonly rank: number;
  readonly rows: ReadonlyArray<RawRow>;
  readonly grouped?: Grouped | undefined;
  readonly draw: (lookup: Lookup) => AvalonEngineBlockView | undefined;
};

/** Lists after the first on a page start shorter; each reads on by itself. */
const NEXT_PAGE = 20;
/** So many forms a record's page carries for kinds it has none of yet. */
const MOST_OFFERED = 6;
const VIEWS = ["rows", "board", "calendar"] as const;
const RANK = { buttons: 0, waiting: 1, record: 2, figures: 3, bars: 4, list: 5, past: 6 } as const;

/** A list with only what this person may read in it, and only the ways to view it that work for them. */
const readList = Effect.fnUntraced(function* (
  room: Room,
  spec: ListSpec,
  about: RawRow | undefined,
  changes: Changes = {},
  inPage = true,
) {
  const kind = room.c.kinds[spec.kind]!;
  const reads = readsIn(room, spec.kind);
  const show = spec.show.filter((name) => reads(name) && name !== spec.linked?.field);
  const splits = (name: string) => ["choice", "person", "link"].includes(typeIn(kind, name)!.t);
  const by = reads(spec.by) && canSet(room, spec.kind, spec.by) ? spec.by : undefined;
  const on = reads(spec.on) ? spec.on : undefined;
  const views = VIEWS.filter(
    (view) =>
      spec.views.includes(view) &&
      (view !== "board" || by !== undefined) &&
      (view !== "calendar" || on !== undefined),
  ).toSorted((a, b) => spec.views.indexOf(a) - spec.views.indexOf(b));
  const names = [
    changes.sort?.name,
    changes.group,
    ...(changes.filters ?? []).map((one) => one.name),
  ];
  if (names.some((name) => name !== undefined && !reads(name))) return;
  if (changes.group !== undefined && !splits(changes.group)) return;
  const isLink = (name: string) => ["link", "links"].includes(typeIn(kind, name)!.t);
  // The order of linked ids would show which records share one this person can't open.
  if (changes.sort !== undefined && isLink(changes.sort.name)) return;
  const wanted = (changes.filters ?? [])
    .filter((filter) => isLink(filter.name))
    .flatMap((filter) => filter.is ?? [])
    .filter((id) => id !== null);
  if (wanted.length > 0) {
    const open = yield* room.store.titles(room.org, room.who, wanted);
    if (wanted.some((id) => !open.has(id))) return;
  }
  // What is finished comes newest first, where the Space gives it no order of its own.
  const sort =
    changes.sort ??
    (spec.list !== undefined &&
    spec.list.sort === undefined &&
    kind.facts.stage_since &&
    isPast(room.c, spec.list)
      ? { name: "stage_since", down: true }
      : undefined);
  const group = changes.group ?? (views.includes("board") && !spec.later ? by : undefined);
  let stopped = false;
  const read = room.store.list(room.org, room.who, {
    kind: spec.kind,
    ...(spec.list === undefined ? {} : { list: spec.list.id }),
    ...(spec.linked === undefined ? {} : { linked: spec.linked }),
    ...(changes.search === undefined ? {} : { search: changes.search }),
    ...(changes.filters === undefined ? {} : { filters: changes.filters as never }),
    ...(sort === undefined ? {} : { sort }),
    ...(group === undefined ? {} : { group }),
    ...(changes.cursor === undefined ? {} : { cursor: changes.cursor }),
    size: spec.later ? 0 : spec.size,
  } satisfies ListAsk);
  // The rest of the page is drawn around a list that took too long, which says so itself.
  const answer: ListAnswer | undefined = yield* inPage
    ? Effect.catchIf(read, isStopped, () => {
        stopped = true;
        return Effect.succeed({ rows: [], count: 0 });
      })
    : read;
  if (answer === undefined) return;
  return listBlock(room, spec, about, { show, views, by, on, group, stopped }, answer);
});

/** The kind a figure counts or adds up. */
const countedIn = (room: Room, node: Node) => {
  const kinds: Array<string> = [];
  walk(node, (one) => {
    if (one.op === "agg") kinds.push(one.kind);
  });
  return room.c.kinds[kinds[0] ?? ""];
};
/** What splits a figure, in the middle of a sentence: "month", "part of the product". */
const splitWord = (room: Room, space: string, written: string) => {
  const { key, period: by } = figureRef(space, written);
  const node = room.c.figures[key]?.node;
  const kind = node && countedIn(room, node);
  const isField = kind !== undefined && by !== undefined && by !== "month" && by !== "stage";
  return (isField ? partLabel(kind, by) : readable(by ?? "")).toLowerCase();
};
/** What the parts of a figure split by a choice, a person or a record are called. */
const partNames = Effect.fnUntraced(function* (
  room: Room,
  node: Node,
  by: string | undefined,
  keys: ReadonlyArray<string>,
) {
  const kind = countedIn(room, node);
  const type = kind && by !== undefined ? typeIn(kind, by) : undefined;
  if (kind === undefined || by === undefined || type === undefined || keys.length === 0)
    return (): string | undefined => undefined;
  if (by === "stage") {
    const steps = new Map(stageLabels(kind).map((one) => [one.id, one.label]));
    return (key: string) => steps.get(key);
  }
  if (type.t === "choice")
    return (key: string) => optionLabel(key, kind.d.fields[by] as { words?: unknown } | undefined);
  if (type.t === "link") {
    const titles = yield* room.store.titles(room.org, room.who, keys);
    return (key: string) => titles.get(key) ?? PRIVATE;
  }
  if (type.t === "person") {
    const people = yield* room.people(keys);
    return (key: string) => people.get(key) ?? "Someone";
  }
  return () => undefined;
});

/** How many records of a kind this person can open, counted once however many figures are about it. */
const openCounts = (room: Room) => {
  const counts = new Map<string, number>();
  return Effect.fnUntraced(function* (kind: string) {
    const had = counts.get(kind);
    if (had !== undefined) return had;
    const read = yield* room.store.list(room.org, room.who, { kind, size: 0 });
    const count = read?.count ?? 0;
    counts.set(kind, count);
    return count;
  });
};

const readFigure = Effect.fnUntraced(function* (
  room: Room,
  space: string,
  written: string,
  openOf: ReturnType<typeof openCounts>,
) {
  const { fromSpace, key, how, period } = figureRef(space, written);
  const figure = room.c.figures[key];
  if (figure === undefined || !room.rights.figure(key)) return;
  const span = how === "in" ? periodSpan(period, room.today) : undefined;
  if (how === "in" && span === undefined) return;
  const answer = yield* room.store
    .figure(room.org, room.who, {
      name: key,
      ...span,
      ...(how === "by" && period ? { by: period } : {}),
    })
    .pipe(Effect.catchIf(isStopped, () => Effect.succeed("stopped" as const)));
  if (answer === undefined) return;
  if (answer === "stopped")
    return {
      name: written,
      label: figureLabel(room.c, key),
      type: { _tag: "text" },
      value: AVALON_READ_STOPPED,
    } satisfies AvalonEngineFigure;
  const partly = room.rights.leavesOut(key);
  // Nothing they may add up: an empty total would read as the company having none.
  const amounts =
    typeof answer.value === "object" ? Object.values(answer.value ?? {}) : [answer.value];
  if (partly && !amounts.some(Boolean)) return;
  const type = figure.node.ty;
  const cell = (value: Raw) =>
    cellOf(type, value, null, {
      titles: new Map(),
      people: new Map(),
      files: new Map(),
      home: room.home,
    });
  const source =
    fromSpace === space
      ? undefined
      : room.outlines.find((outline) => outline.space === fromSpace)?.name;
  const names = yield* partNames(
    room,
    figure.node,
    how === "by" ? period : undefined,
    (answer.parts ?? []).map((part) => part.key),
  );
  const periodText = how === "in" ? periodLabel(period) : undefined;
  // Decided by what their role opens: a number that only happens to be everything is still theirs alone.
  const part = [...new Set(topAggs(figure.node).map((agg) => agg.kind))].filter(
    (kind) => !opensAll(room.c, room.who, kind),
  );
  const of = yield* Effect.forEach(part, (kind) =>
    Effect.map(openOf(kind), (count) => kindCountLabel(room.c, kind, count)),
  ).pipe(Effect.catchIf(isStopped, () => Effect.succeed([])));
  const behind = behindOf(room, space, written);
  const drawn: AvalonEngineFigure = {
    name: written,
    label: figureLabel(room.c, key),
    ...(source === undefined ? {} : { from: source }),
    type: valueType(type),
    value: cell(answer.value),
    ...(saysLate(figure.late, answer.value) ? { late: true } : {}),
    ...(partly ? { partly } : {}),
    ...(of.length === 0 ? {} : { of: of.join(", ") }),
    ...(behind.length === 0 ? {} : { behind }),
    ...(periodText === undefined ? {} : { period: periodText }),
    ...(answer.parts
      ? {
          parts: answer.parts.map(({ key, value }) => {
            const label = names(key);
            return { key, ...(label === undefined ? {} : { label }), value: cell(value) };
          }),
        }
      : {}),
  };
  return drawn;
});

const pointsAt = ({ start }: AvalonEngineFormField, id: string) =>
  start !== null &&
  typeof start === "object" &&
  start._tag === "links" &&
  start.to.some((one) => one.id === id);

/** The record's own actions: what the author put on its page first, then the rest it has. */
const aboutView = (
  room: Room,
  about: RawRow,
  buttons: ReadonlyArray<string>,
  lookup: Lookup,
  adds: ReadonlyMap<string, number>,
  /** What the page leads with. */
  lead: ReadonlyArray<string>,
  locked: boolean,
  /** Kinds that could point at it and that no list here shows, as there are none yet. */
  unlisted: ReadonlyArray<string>,
  alreadyMade: ReadonlySet<string>,
) => {
  const { c, rights } = room;
  const kind = c.kinds[about.kind]!;
  const asking = { ...askingOf(room), lookup };
  const begins = buttons
    .filter((button) => button.startsWith("add "))
    .map((button) => button.slice(4))
    .filter((of) => !paused(room, of))
    .flatMap((of) => addDoable(asking, of, about) ?? []);
  const own = recordDoables(asking, about.kind, {
    own: true,
    first: buttons,
    edits: Object.keys(kind.fields).filter((name) => rights.reads(about.kind, name)),
    row: about,
  }).map((one) => {
    const count = adds.get(one.id);
    return one.adds === undefined || count === undefined
      ? one
      : { ...one, adds: { count, what: kindCountLabel(c, kind.makes[one.id]!.kind, count) } };
  });
  const fits = fitting(c, rights, about, own, askerOf(room), locked);
  const written = (one: AvalonEngineDoable) => (one.id === "add" ? `add ${one.kind}` : one.id);
  const place = (one: AvalonEngineDoable) => {
    const at = buttons.indexOf(written(one));
    return at === -1 ? buttons.length : at;
  };
  const can = paused(room, about.kind)
    ? []
    : [
        ...begins,
        ...own.filter((one) => fits.includes(one.id) && !alreadyMade.has(one.id)),
      ].toSorted((a, b) => place(a) - place(b));
  /**
   * Its list is left out while empty, and the way to add the first one mustn't go with it. Each is a
   * whole form on the wire and nearly everything can point at a project, so only what belongs here:
   * what asks whose it is before anything else, is kept in the same Space, or is used by it.
   */
  const home = homeOf(room, about.kind);
  const asks = (of: string, link: string) => {
    const { first, inSight } = asksFor(c.kinds[of]!, link);
    return first || (inSight && home?.kinds.includes(of) === true);
  };
  const belongs = (of: string, link: string) =>
    asks(of, link) ||
    // An optional Space can add a total here, such as Spending adding a project's cost.
    Object.values(kind.values).some(
      ({ from, node }) =>
        from === c.kinds[of]!.space &&
        node.op === "agg" &&
        node.fn === "sum" &&
        !node.where &&
        node.kind === of &&
        node.link === link,
    ) ||
    (home?.uses.includes(of) === true &&
      !Object.values(kind.fields).some(
        ({ name, ty }) => ty.t === "link" && ty.to === of && (about.cells[name] ?? null) !== null,
      ));
  // Two that read the same couldn't be told apart, so what the page has already stands alone.
  const labels = new Set([...begins, ...own].map((one) => one.label));
  const others = unlisted
    .filter((of) => !paused(room, of) && !begins.some((one) => one.kind === of))
    .flatMap((of) => addDoable(asking, of, about) ?? [])
    .filter((one) =>
      one.asks.some((field) => pointsAt(field, about.id) && belongs(one.kind, field.name)),
    )
    .filter(({ label }) => !labels.has(label) && labels.add(label))
    .slice(0, MOST_OFFERED);
  const facts = factsOf(
    c,
    rights,
    about.kind,
    answering(c, about, room.who.id, room.now ?? `${room.today}T00:00`),
  );
  const prints = printOptionsOf(kind, rights);
  const stage = rights.reads(about.kind, "stage") ? about.stage : null;
  const saidBy = stage === null ? undefined : stageSaidBy(c, kind, stage, lead);
  return {
    row: rowView(room, about, factCells(facts), can, lookup),
    ...(stage === null ? {} : { stage }),
    ...(saidBy === undefined ? {} : { stageSaidBy: saidBy }),
    can: [...can, ...others],
    ...(Object.keys(facts).length === 0 ? {} : { facts }),
    ...(prints.length === 0 ? {} : { prints }),
  };
};

/** One person's page. Undefined when there is no such page for them, whatever the reason. */
export const drawPage = Effect.fn("SpacePages.drawPage")(function* (
  drawing: Drawing,
  input: PageInput,
) {
  const room = yield* begin(drawing);
  const opened = yield* openPage(room, input);
  if (opened === undefined) return;
  const { outline, screen, about, held } = opened;
  const { buttons, written, linked } = listsFor(room, opened);
  const lead =
    written.find((spec) => mentionsMe(spec.list?.where)) ??
    written.find((spec) => room.c.kinds[spec.kind]!.waits.length > 0) ??
    written[0];
  const specs = written.map((spec) =>
    spec === lead ? spec : { ...spec, size: Math.min(spec.size, NEXT_PAGE) },
  );
  const session = yield* CurrentReadSession;
  const uses = [
    ...[...specs, ...linked].flatMap((spec) =>
      spec.linked === undefined ? [{ kind: spec.kind, where: spec.list?.where }] : [],
    ),
    ...held.flatMap(({ block }) =>
      (block.figures ?? []).flatMap((asked) => {
        const { key, how } = figureRef(outline.space, asked);
        const figure = room.c.figures[key];
        return figure === undefined || how === "in" ? [] : topAggs(figure.node);
      }),
    ),
  ];
  for (const kind of Object.keys(room.c.kinds))
    session?.uses?.set(
      kind,
      uses.flatMap((one) => (one.kind === kind ? [one.where] : [])),
    );
  const blocks: Array<Drawn> = [];
  let leading: ReadonlyArray<string> = [];
  let seen = false;

  const waits = (spec: ListSpec) =>
    room.c.kinds[spec.kind]!.waits.length > 0 &&
    !(spec.list && isPast(room.c, spec.list)) &&
    (about !== undefined || spec === lead);
  // The tab that opens is the first of its place, or when that is empty the next that holds something.
  const filled = new Set<string>();
  const placeOf = (spec: ListSpec) => spec.insteadOf ?? spec.id;
  const firstOf = (spec: ListSpec) => Number(spec.id !== placeOf(spec));
  const reads = new Map<ListSpec, Effect.Success<ReturnType<typeof readList>>>();
  for (const spec of specs.toSorted((a, b) => firstOf(a) - firstOf(b))) {
    const later = input.oneTab === true && filled.has(placeOf(spec));
    const read = yield* readList(room, later ? { ...spec, later } : spec, about);
    reads.set(spec, read);
    if (read !== undefined && (read.count > 0 || read.stopped)) filled.add(placeOf(spec));
  }
  // Tabs stand where the first of them would, in the order they were written.
  const rankOf = (spec: ListSpec) =>
    waits(spec) ? RANK.waiting : spec.list && isPast(room.c, spec.list) ? RANK.past : RANK.list;
  const ranks = new Map(
    [...Map.groupBy([...specs, ...linked], placeOf)].map(([place, some]) => [
      place,
      Math.min(...some.map(rankOf)),
    ]),
  );
  const listed = new Set<string>();
  const alreadyMade = new Set<string>();
  const makes = about ? Object.entries(room.c.kinds[about.kind]!.makes) : [];
  const several = new Set<string>();
  for (const spec of [...specs, ...linked]) {
    const read = reads.has(spec) ? reads.get(spec) : yield* readList(room, spec, about);
    // A list the engine added says nothing while it is empty.
    if (read === undefined || (spec.auto === true && read.count === 0 && !read.stopped)) continue;
    // One that took too long may hold records, so the page isn't told as empty.
    seen ||= read.count > 0 || read.stopped;
    listed.add(spec.kind);
    // Once a conversion has a visible result, its list offers the next one instead.
    if (read.count > 0 && spec.linked)
      for (const [move, made] of makes)
        if (made.once && !made.each && made.kind === spec.kind && made.link === spec.linked.field)
          alreadyMade.add(move);
    if (read.count > 1) several.add(spec.kind);
    const rank = ranks.get(placeOf(spec))!;
    blocks.push({ rank, rows: read.rows, grouped: read.grouped, draw: read.draw });
  }

  const openOf = openCounts(room);
  for (const { id, name, block } of held) {
    if (block.figures === undefined) continue;
    const items: Array<AvalonEngineFigure> = [];
    for (const asked of block.figures) {
      const figure = yield* readFigure(room, outline.space, asked, openOf);
      if (figure) items.push(figure);
    }
    // A total split by month or by a choice is always bars: as one number it would lose the split.
    // One that took too long has nothing to draw as bars, and says so as a figure.
    const split = items.filter(
      (one) =>
        one.value !== AVALON_READ_STOPPED && (block.as === "bars" || one.parts !== undefined),
    );
    const whole = items.filter((one) => !split.includes(one));
    if (whole.length > 0)
      blocks.push({
        rank: RANK.figures,
        rows: [],
        draw: () => ({ _tag: "figures", id, items: whole }),
      });
    // Each has its own months, people or choices along the bottom, so only like goes with like.
    for (const [by, series] of Map.groupBy(split, (one) => one.name.split(" by ")[1] ?? ""))
      blocks.push({
        rank: RANK.bars,
        rows: [],
        draw: () => ({
          _tag: "bars",
          id: whole.length === 0 && series.length === split.length ? id : `${id}.${by}`,
          label:
            block.as === "bars" && series.length === split.length
              ? labelOf(name, block)
              : `${series.map((one) => one.label).join(", ")} by ${splitWord(room, outline.space, series[0]!.name)}`,
          series,
        }),
      });
  }

  // Lists that leave some out can all be empty in a Space that is in use.
  if (about === undefined)
    for (const kind of new Set([...outline.kinds, ...specs.map((spec) => spec.kind)])) {
      if (seen) break;
      const spec = pickSpec(room, kind);
      const read = spec && (yield* readList(room, { ...spec, size: 1 }, undefined));
      seen = read !== undefined && (read.count > 0 || read.stopped);
    }

  if (about === undefined) {
    blocks.push({
      rank: RANK.buttons,
      rows: [],
      draw: (lookup) => {
        const asking = {
          ...askingOf(room),
          lookup,
        };
        const adds = buttons
          .filter((button) => button.startsWith("add "))
          .map((button) => button.slice(4));
        // A Space with nothing in it always offers a way to begin, by what needs no other record.
        const begins = seen
          ? []
          : written
              .map((spec) => spec.kind)
              .filter((kind) =>
                Object.values(room.c.kinds[kind]!.fields).every(
                  (field) => field.d.need !== true || field.ty.t !== "link",
                ),
              )
              .slice(0, 1);
        const can = (adds.length > 0 ? adds : begins)
          .filter((kind) => !paused(room, kind))
          .flatMap((kind) => addDoable(asking, kind) ?? []);
        return can.length === 0 ? undefined : { _tag: "buttons", id: `${screen}.do`, can };
      },
    });
  } else {
    const kind = room.c.kinds[about.kind]!;
    const chosen = held.flatMap(({ block }) => block.record ?? []);
    const names = (
      chosen.length > 0 ? chosen : [...Object.keys(kind.fields), ...Object.keys(kind.values)]
    ).filter(
      (name) => name !== "stage" && name !== kind.title[0] && room.rights.reads(about.kind, name),
    );
    const led = held.flatMap(({ block }) => block.lead ?? []).filter((one) => names.includes(one));
    // What is left is nothing before a record begins and once it is done: its next amount says more.
    const settled = heldToNothing(kind.done).find(
      ({ name }) => led.includes(name) && about.cells[name] === 0,
    )?.name;
    const instead = names.find((name) => {
      const type = kind.values[name]?.node.ty ?? kind.fields[name]?.ty;
      return (
        type?.t === "money" && typeof about.cells[name] === "number" && about.cells[name] !== 0
      );
    });
    const lead =
      settled === undefined || instead === undefined
        ? led
        : [...new Set(led.map((name) => (name === settled ? instead : name)))];
    leading = lead;
    blocks.push({
      rank: RANK.record,
      rows: [about],
      draw: (lookup) => ({
        _tag: "record",
        id: `${screen}.record`,
        columns: names.map((name) => {
          const preset = presetOf(room.c, kind, name);
          return {
            ...columnOf(room.c, room.rights, about.kind, name),
            ...(preset === undefined ? {} : { preset }),
          };
        }),
        row: rowView(room, about, names, [], lookup),
        ...(lead.length === 0 ? {} : { lead }),
      }),
    });
  }

  const lookup = yield* formLookup(
    room,
    blocks.flatMap((block) => block.rows),
    blocks.map((block) => block.grouped),
    [
      ...[...specs, ...linked].map((spec) => spec.kind),
      ...buttons.flatMap((button) => (button.startsWith("add ") ? [button.slice(4)] : [])),
    ],
    about,
    several,
  );
  const shownKinds = [
    ...specs.map((spec) => spec.kind),
    ...buttons.filter((button) => button.startsWith("add ")).map((button) => button.slice(4)),
  ];
  const adds = about && (yield* room.store.adds(room.org, room.who, about.id));
  const parent = about && about.cells[room.c.kinds[about.kind]!.part?.field ?? ""];
  const holder =
    typeof parent === "string" ? yield* room.store.record(room.org, room.who, parent) : undefined;
  const locked = holder !== undefined && shutsParts(room.c, holder);
  const spaceCard = cardOf(room, outline, [
    ...(outline.kinds.length === 0 ? shownKinds : []),
    ...(about === undefined ? [] : [about.kind]),
  ])!;
  const page: AvalonEnginePageView = {
    space: yield* withOrigin(room, spaceCard),
    screen: {
      id: screen,
      title:
        about === undefined
          ? (spaceCard.screens.find((one) => one.id === screen)?.label ?? outline.name)
          : titleOf(room.c, about, lookup),
    },
    today: room.today,
    seq: room.company.seq ?? 0,
    ...(about === undefined
      ? {}
      : {
          about: aboutView(
            room,
            about,
            buttons,
            lookup,
            adds ?? new Map(),
            leading,
            locked,
            [...new Set(linked.map((spec) => spec.kind))].filter((kind) => !listed.has(kind)),
            alreadyMade,
          ),
        }),
    blocks: blocks.toSorted((a, b) => a.rank - b.rank).flatMap((block) => block.draw(lookup) ?? []),
    ...(about === undefined && !seen ? { unused: true } : {}),
  };
  return page;
});

/**
 * One list again, searched, filtered, sorted or further down. `pick.<kind>` is every record of a
 * kind this person can open, for choosing what to link to.
 */
export const drawList = Effect.fn("SpacePages.drawList")(function* (
  drawing: Drawing,
  input: PageInput & { readonly screen: string; readonly block: string } & Changes,
) {
  const room = yield* begin(drawing);
  const spec = yield* listSpec(room, input);
  if (spec === undefined) return;
  const read = yield* readList(room, spec.spec, spec.about, input, false);
  if (read === undefined) return;
  const isPick = input.block.startsWith(PICK);
  const drawn = read.draw(
    isPick || input.cursor !== undefined
      ? yield* readLookup(room, read.rows, [read.grouped])
      : yield* formLookup(room, read.rows, [read.grouped], [spec.spec.kind], spec.about),
  );
  if (!isPick || drawn?._tag !== "list") return drawn;
  if (drawn.count > 0 || drawn.can.some((one) => one.id === "add")) return drawn;
  const { kind } = spec.spec;
  const stopped = paused(room, kind) ? homeOf(room, kind)?.name : undefined;
  return { ...drawn, empty: yield* pickNone(drawing, room.company, kind, stopped, input.search) };
});
export const drawSpaces = Effect.fn("SpacePages.drawSpaces")(function* (drawing: Drawing) {
  const room = yield* begin(drawing);
  const cards = room.outlines
    .filter((outline) => !room.holders.has(outline.space) && outline.space !== PROMISES)
    .flatMap((outline) => {
      const card = cardOf(room, outline);
      const parts = outline.holds.flatMap((space) => {
        const part = room.outlines.find((one) => one.space === space);
        return part === undefined ? [] : (cardOf(room, part) ?? []);
      });
      // A paused holder's parts are rows of their own, where the list itself comes to them.
      const inside = parts.filter((part) => part.inside !== undefined);
      return card === undefined || saysNoMore(room, outline, parts) ? inside : [card, ...inside];
    });
  return yield* Effect.forEach(cards, (card) => withOrigin(room, card));
});

/** A holder with no records of its own only repeats its part to someone who can open just that one. */
const saysNoMore = (room: Room, outline: SpaceOutline, parts: ReadonlyArray<AvalonEngineCard>) => {
  const [only, ...others] = parts;
  if (room.who.owner || outline.kinds.length > 0 || only === undefined || others.length > 0)
    return false;
  const from = Object.keys(outline.screens).flatMap((screen) =>
    blocksOf(room, outline, screen).flatMap(({ block, list }) => [
      ...(list === undefined ? [] : [homeOf(room, list.kind)?.space]),
      ...(block.figures ?? [])
        .map((one) => figureRef(outline.space, one))
        .filter(({ key }) => room.rights.figure(key))
        // One of its own is worked out from its parts' records, so those say where it comes from.
        .flatMap(({ fromSpace, key }) =>
          fromSpace === outline.space
            ? topAggs(room.c.figures[key]!.node).map((agg) => homeOf(room, agg.kind)?.space)
            : [fromSpace],
        ),
    ]),
  );
  return from.every((space) => space === only.space);
};

/** These records as rows, leaving out any this person can't open. */
export const drawRows = Effect.fn("SpacePages.drawRows")(function* (
  drawing: Drawing,
  ids: ReadonlyArray<string>,
  /** These fields instead of the ones a plain list shows. */
  only?: ReadonlyArray<string>,
) {
  const room = yield* begin(drawing);
  const rows: Array<RawRow> = [];
  for (const id of ids) {
    const row = yield* room.store.record(room.org, room.who, id);
    if (row) rows.push(row);
  }
  const lookup = yield* readLookup(room, rows);
  return rows.map((row) => {
    const names = (only ?? plainColumns(room, row.kind)).filter((name) =>
      room.rights.reads(row.kind, name),
    );
    return rowView(room, row, names, [], lookup);
  });
});
