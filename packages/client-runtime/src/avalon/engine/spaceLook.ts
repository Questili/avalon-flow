import type {
  AvalonEngineColumn,
  AvalonEngineDoable,
  AvalonEngineFacts,
  AvalonEngineListBlock,
  AvalonEnginePageView,
  AvalonEngineRow,
} from "@t3tools/contracts/avalonEngine";
import { AVALON_ENGINE_BEHIND } from "@t3tools/contracts/avalonEngine";
import { avalonEndsWithDay } from "@t3tools/contracts/avalonWhen";
import { mSource } from "gt-i18n";

import {
  avalonEvenMoney,
  avalonCellLate,
  avalonCellLook,
  avalonCellText,
  avalonEngineDay,
  avalonEngineTime,
} from "./cells.ts";
import { AVALON_ENGINE_COPY as COPY } from "./copy.ts";
import { avalonLateness, avalonSaysOnlyLate } from "./late.ts";
import { avalonPanelLook } from "./panel.ts";
import { avalonDayLanes } from "./viewLook.ts";
import type {
  AvalonActionsLook,
  AvalonBlockLook,
  AvalonCellLook,
  AvalonCellRole,
  AvalonLaneLook,
  AvalonListLook,
  AvalonListView,
  AvalonLookContext,
  AvalonLookLeadKind,
  AvalonPageLook,
  AvalonRecordLook,
  AvalonRowLead,
  AvalonRowLook,
  AvalonTabsLook,
} from "./lookTypes.ts";

export type * from "./lookTypes.ts";

const STAGE = "stage";
const TABLE_COLUMNS = 4;
const SECOND_LINE = 3;
/** Fewer rows than this say what they share themselves. */
const SAID_ONCE = 4;
const MOST_DOTS = 12;
const NO_LEAD: AvalonRowLead = { _tag: "none" };

/** The order things take on a row's second line; what isn't here waits on the record. */
const SECOND: Partial<Record<AvalonCellRole, number>> = {
  person: 0,
  date: 1,
  time: 1,
  link: 2,
  choice: 3,
  yesno: 4,
  number: 4,
  text: 4,
  phone: 4,
  email: 4,
  address: 4,
  web: 4,
  amount: 5,
};

const resolver = (context: AvalonLookContext) => context.m ?? mSource;
const same = (one: AvalonEngineDoable, other: AvalonEngineDoable) =>
  one.id === other.id && one.kind === other.kind;
const distinct = (all: ReadonlyArray<AvalonEngineDoable>) =>
  all.filter((one, at) => all.findIndex((other) => same(one, other)) === at);

/** What a list's rows start with in this view: first match wins, and only the definition decides. */
function avalonListLead(
  block: Pick<AvalonEngineListBlock, "views" | "on" | "columns" | "facts">,
  view = block.views[0],
): AvalonLookLeadKind {
  const { facts, columns } = block;
  const on = columns.find((one) => one.name === block.on);
  if (facts?.posted) return "entry";
  if (view === "calendar" && on?.type._tag === "date" && on.type.time) return "time";
  if (facts?.tick !== undefined) return "tick";
  if (facts?.check !== undefined) return "name";
  if (facts?.level !== undefined) return "level";
  if (columns.some((one) => one.name === STAGE && one.type._tag === "choice")) return "stage";
  if (columns.some((one) => one.type._tag === "file")) return "file";
  return "name";
}

/** The yes or no this list's rows tick in place, when it shows it. */
export const avalonCheckColumn = (list: Pick<AvalonListLook, "block" | "lead">) =>
  list.lead === "name"
    ? (list.block.columns.find((one) => one.name === list.block.facts?.check) ?? null)
    : null;

const single = (cell: AvalonEngineRow["cells"][string] | undefined) => {
  if (typeof cell === "number") return { size: cell, currency: null };
  if (cell === null || typeof cell !== "object" || cell._tag !== "money") return null;
  const [only, another] = cell.amounts;
  return only === undefined || another !== undefined
    ? null
    : { size: only.minor, currency: only.currency };
};

function levelLead(
  row: AvalonEngineRow,
  level: NonNullable<AvalonEngineFacts["level"]>,
  columns: ReadonlyArray<AvalonEngineColumn>,
  context: AvalonLookContext,
): AvalonRowLead {
  const left = single(row.cells[level.left]);
  const whole = single(row.cells[level.of]);
  if (left === null || whole === null || left.currency !== whole.currency) return NO_LEAD;
  // An amount with nothing left that isn't finished hasn't begun: a full bar would read as paid.
  if (left.currency !== null && left.size === 0 && !row.done) return NO_LEAD;
  const used = Math.min(Math.max(whole.size - left.size, 0), Math.max(whole.size, 0));
  // With nothing used there is no share to draw.
  if (used === 0) return NO_LEAD;
  const m = resolver(context);
  const type =
    columns.find((one) => one.name === level.left)?.type ??
    (left.currency === null ? ({ _tag: "number" } as const) : ({ _tag: "money" } as const));
  const plain =
    type._tag === "number"
      ? { _tag: "number" as const, ...(type.places === undefined ? {} : { places: type.places }) }
      : type;
  const leftCell = row.cells[level.left];
  const above = left.size > whole.size;
  const text = above
    ? m(COPY.left(avalonCellText(type, leftCell, context) ?? ""))
    : m(
        COPY.leftOf(
          avalonCellText(plain, leftCell, context) ?? "",
          avalonCellText(type, row.cells[level.of], context) ?? "",
        ),
      );
  const countable =
    left.currency === null &&
    Number.isInteger(whole.size) &&
    Number.isInteger(left.size) &&
    whole.size >= 1 &&
    whole.size <= MOST_DOTS;
  const near = left.currency === null && left.size <= 1 && whole.size > 1;
  return {
    _tag: "level",
    share: whole.size <= 0 ? 0 : used / whole.size,
    dots: countable ? { on: used, of: whole.size } : null,
    text,
    tone: row.done ? "done" : near ? "near" : "active",
  };
}

function stageLead(
  row: AvalonEngineRow,
  column: AvalonEngineColumn | undefined,
  context: AvalonLookContext,
): AvalonRowLead {
  if (column?.type._tag !== "choice") return NO_LEAD;
  const text = avalonCellText(column.type, row.cells[column.name], context);
  if (text === null) return NO_LEAD;
  const at = column.type.of.findIndex((one) => one.id === row.cells[column.name]);
  return {
    _tag: "stage",
    text,
    step: at + 1,
    of: column.type.of.length,
    tone: row.done ? "done" : at > 0 ? "active" : "plain",
  };
}

const doablesOf = (row: AvalonEngineRow, can: ReadonlyArray<AvalonEngineDoable>) =>
  can.filter((one) => one.kind === row.kind && one.id !== "add" && row.can.includes(one.id));
const oneTap = (doable: AvalonEngineDoable) =>
  !doable.confirm && doable.asks.length === 0 && doable.adds === undefined;

function tickLead(
  row: AvalonEngineRow,
  tick: string,
  can: ReadonlyArray<AvalonEngineDoable>,
): AvalonRowLead {
  const moves = doablesOf(row, can).filter((one) => one.to !== undefined);
  const [back, another] = moves;
  const run = row.done
    ? another === undefined
      ? back
      : undefined
    : moves.find((one) => one.id === tick);
  return { _tag: "tick", on: row.done === true, run: run && oneTap(run) ? run : null };
}

interface ListPlan {
  readonly block: AvalonEngineListBlock;
  readonly context: AvalonLookContext;
  readonly lead: AvalonLookLeadKind;
  /** What the lead draws, so nothing says it twice. */
  readonly leadColumn: AvalonEngineColumn | undefined;
  readonly titleColumn: AvalonEngineColumn | null;
  /** The row's own title only repeats the page or the lead. */
  readonly retitled: boolean;
  /** The column of the number its rows were called by, where whom they are for heads them instead. */
  readonly number: AvalonEngineColumn | undefined;
  readonly trailing: AvalonEngineColumn | undefined;
  readonly columns: ReadonlyArray<AvalonEngineColumn>;
  readonly group: string | undefined;
  /** The day its rows stand under, each below a heading that says it. */
  readonly day: string | undefined;
}

function leadColumnOf(block: AvalonEngineListBlock, lead: AvalonLookLeadKind) {
  const { columns } = block;
  if (lead === "entry") return columns.find((one) => one.type._tag === "date");
  if (lead === "time") return columns.find((one) => one.name === block.on);
  if (lead === "stage") return columns.find((one) => one.name === STAGE);
  if (lead === "file") return columns.find((one) => one.type._tag === "file");
  return undefined;
}

function rowLead(plan: ListPlan, row: AvalonEngineRow): AvalonRowLead {
  const { block, context, lead, leadColumn } = plan;
  const cell = leadColumn === undefined ? undefined : row.cells[leadColumn.name];
  switch (lead) {
    case "entry":
      return typeof cell === "string"
        ? { _tag: "date", text: avalonEngineDay(cell, context) }
        : NO_LEAD;
    case "time": {
      const text = typeof cell === "string" ? avalonEngineTime(cell, context) : null;
      const lasts = block.lasts === undefined ? undefined : row.cells[block.lasts];
      return text === null
        ? NO_LEAD
        : { _tag: "time", text, minutes: typeof lasts === "number" ? lasts : null };
    }
    case "tick":
      return tickLead(row, block.facts?.tick ?? "", block.can);
    case "level":
      return block.facts?.level === undefined
        ? NO_LEAD
        : levelLead(row, block.facts.level, block.columns, context);
    case "stage":
      // Its lane is headed by the step already.
      return plan.group === STAGE || cell === leadColumn?.quiet
        ? NO_LEAD
        : stageLead(row, leadColumn, context);
    case "file": {
      if (leadColumn === undefined) return NO_LEAD;
      const { parts } = avalonCellLook(leadColumn, cell, context);
      return parts.length === 0 ? NO_LEAD : { _tag: "file", files: parts };
    }
    case "name":
      return NO_LEAD;
  }
}

function leadSpoken(lead: AvalonRowLead, context: AvalonLookContext): string | null {
  const m = resolver(context);
  switch (lead._tag) {
    case "date":
    case "level":
    case "stage":
      return lead.text;
    case "time":
      return lead.minutes === null ? lead.text : `${lead.text}, ${m(COPY.minutes(lead.minutes))}`;
    case "tick":
      return m(lead.on ? COPY.done : COPY.notDone);
    default:
      return null;
  }
}

/** A bare number says nothing by itself: "Quantity 300". */
const bare = (cell: AvalonCellLook) =>
  cell.role === "amount" ||
  (cell.column.type._tag === "number" && cell.column.type.unit === undefined);
/** A definition writes yes or no as a choice of the two. */
const isYesNo = (cell: AvalonCellLook) =>
  cell.role === "yesno" ||
  (cell.column.type._tag === "choice" &&
    cell.column.type.of.length === 2 &&
    cell.column.type.of.every((one) => one.id === "yes" || one.id === "no"));
const isNothing = (value: AvalonEngineRow["cells"][string] | undefined) =>
  value === 0 ||
  (value !== null &&
    typeof value === "object" &&
    value._tag === "money" &&
    value.amounts.every((one) => one.minor === 0));
/** "Urgent" says it; "No" says nothing, nor does a count of none. */
const saysNothing = (cell: AvalonCellLook, value: AvalonEngineRow["cells"][string] | undefined) =>
  cell.text === null ||
  (isYesNo(cell) && (value === "no" || value === false)) ||
  (cell.column.worked && isNothing(value));
/** "Days 3", and "Rating out of 5: 4" where the label ends in a number of its own. */
const withLabel = (label: string, text: string | null) =>
  `${label}${/\d$/.test(label) ? ":" : ""} ${text}`;
const labelled = (cell: AvalonCellLook) =>
  bare(cell) ? withLabel(cell.label, cell.text) : (cell.text ?? "");

/**
 * What a definition calls the thing it marks: a choice such as "Overdue", the name of what is a
 * "Yes", or a count with its name. Nothing when what it marks is a day, which "Late" says.
 */
function markWord(cells: ReadonlyArray<AvalonCellLook>, marks: ReadonlySet<string>) {
  const said = cells.filter((one) => marks.has(one.name));
  const choice = said.find((one) => one.column.type._tag === "choice");
  if (choice) return isYesNo(choice) ? choice.label : (choice.text ?? undefined);
  const count = said.find((one) => one.column.type._tag === "number");
  return count && labelled(count);
}

function rowTitle(
  plan: ListPlan,
  row: AvalonEngineRow,
  cells: ReadonlyArray<AvalonCellLook>,
): string {
  const m = resolver(plan.context);
  const { titleColumn } = plan;
  // One with no number yet keeps the words it goes by: a draft is "Orbit · Booking app".
  if (plan.number !== undefined)
    return (
      (numberOf(plan, row) === null ? null : headedName(row, plan.block.facts)) ??
      (row.title.trim() || m(COPY.untitled))
    );
  if (!plan.retitled) {
    const shown =
      titleColumn === null
        ? null
        : avalonCellText(titleColumn.type, row.cells[titleColumn.name], plan.context);
    return shown ?? (row.title.trim() || m(COPY.untitled));
  }
  const own =
    titleColumn === null
      ? null
      : avalonCellText(titleColumn.type, row.cells[titleColumn.name], plan.context);
  const { leadColumn, trailing } = plan;
  // What the lead and the end already say isn't said again; then the row does without a name.
  const others = cells.filter(
    (one) => one.text !== null && one.name !== leadColumn?.name && one.name !== trailing?.name,
  );
  // Whoever looks after it isn't its name; "Draft" is nearer, and what the host calls it next.
  const isKeeper = (one: AvalonCellLook) =>
    one.column.type._tag === "person" && !row.title.includes(one.text ?? "");
  const other =
    others.find((one) => !isKeeper(one))?.text ?? (others.length > 0 ? row.title.trim() : "");
  return own ?? (other || (leadColumn === undefined ? m(COPY.untitled) : ""));
}

/** All a row goes by, where its title stands alone: "Orbit Dental Care, INV/26-27/001". */
export const avalonRowName = ({ number, row, title }: AvalonRowLook) =>
  [title || row.title, number].filter(Boolean).join(", ");

const numberOf = ({ context, number }: ListPlan, row: AvalonEngineRow) =>
  number === undefined
    ? null
    : avalonCellText(number.type, row.cells[number.name], context)?.trim() || null;

/** Whom a numbered record is for, in its number's place. Null for none, or one this reader may not know. */
function headedName(row: AvalonEngineRow, facts: AvalonEngineFacts | undefined): string | null {
  const cell = facts?.headed === undefined ? null : row.cells[facts.headed.for];
  if (cell === null || typeof cell !== "object" || cell._tag !== "links") return null;
  const [only, another] = cell.to;
  return only === undefined || another !== undefined || only.id === null
    ? null
    : only.title.trim() || null;
}

/** A stay said once, "Dec 28 – Dec 30", in place of its first and last day. One day is just that day. */
function stays(
  cells: ReadonlyArray<AvalonCellLook>,
  row: AvalonEngineRow,
  context: AvalonLookContext,
  /** The day said above the row, of which only a time is left to say. */
  day: string | undefined,
) {
  const ends = new Map<string, AvalonCellLook>();
  for (const first of cells) {
    const { until } = first.column;
    if (until === undefined || first.text === null || typeof row.cells[until] !== "string")
      continue;
    ends.set(until, first);
  }
  return cells.flatMap((one) => {
    const { until } = one.column;
    if (ends.has(one.name)) return [];
    const last = until === undefined ? undefined : row.cells[until];
    if (until === undefined || ends.get(until) !== one || last === row.cells[one.name]) {
      const said = row.cells[one.name];
      if (one.name !== day || typeof said !== "string") return [one];
      const text = avalonEngineTime(said, context);
      return text === null ? [] : [{ ...one, label: "", text }];
    }
    const end = avalonCellLook({ ...one.column, name: until }, last, context, one.tone);
    // Its words are its own: another row may end on the same day and start on another.
    const column = { ...end.column, type: { _tag: "text" as const } };
    return [{ ...one, name: until, column, text: `${one.text} – ${end.text}` }];
  });
}

const dayColumn = (name: string, label: string): AvalonEngineColumn => ({
  name,
  label,
  type: { _tag: "date", time: false },
  worked: true,
  editable: false,
});

/** The fields that say late now, and whether it is. What a definition marks late decides over a passed day. */
function lateness(
  columns: ReadonlyArray<AvalonEngineColumn>,
  row: AvalonEngineRow,
  facts: AvalonEngineFacts | undefined,
) {
  const marks = columns.filter((one) => one.late !== undefined);
  const saysSo = new Set(
    marks.filter((one) => avalonCellLate(one, row.cells[one.name])).map((one) => one.name),
  );
  const isLate = row.done !== true && (marks.length > 0 ? saysSo.size > 0 : row.late === true);
  // What the record's own day makes late speaks first: its days are the ones counted.
  const apart = facts?.lateApart ?? [];
  const own = [...saysSo].filter((name) => !apart.includes(name));
  return { isLate, saysSo, sayers: own.length > 0 ? new Set(own) : saysSo };
}

/**
 * What a late record says: how many days, in place of a word that says only that. A word of its own,
 * such as "Nothing yet", stays, with the days beside it when its day has passed too. A word about
 * another day, as an overdue service beside a sign-off, stays alone: these aren't its days.
 */
function lateSaid(
  row: AvalonEngineRow,
  facts: AvalonEngineFacts | undefined,
  word: string | undefined,
  saysSo: ReadonlySet<string>,
  context: AvalonLookContext,
) {
  const m = resolver(context);
  const apart = facts?.lateApart ?? [];
  const isApart = apart.length > 0 && [...saysSo].every((name) => apart.includes(name));
  const due = facts?.due === undefined ? null : row.cells[facts.due];
  const said = word ?? facts?.late ?? m(COPY.late);
  const isOnly = avalonSaysOnlyLate(said, context.m);
  const since =
    context.uncounted !== true &&
    typeof due === "string" &&
    !isApart &&
    (isOnly || row.late === true)
      ? avalonLateness(due, context)
      : null;
  const days = since !== null && since.days > 0 ? since.late : null;
  return {
    /** "due Dec 20", for its day beside the words. */
    due: since?.due ?? null,
    days,
    text: days === null ? said : isOnly ? days : `${said}${PARTED}${days}`,
  };
}

/** A row nothing is used of: how many it has is worth saying, but not that one is one, or an amount twice. */
function wholeOf({ block }: ListPlan, row: AvalonEngineRow): "all" | "said" | null {
  const { level } = block.facts ?? {};
  if (level === undefined) return null;
  const left = single(row.cells[level.left]);
  if (left === null || left.size === 0 || left.size !== single(row.cells[level.of])?.size)
    return null;
  return left.currency !== null || left.size === 1 ? "said" : "all";
}

/** A day that is named otherwise says so: a quote is valid until its day, and isn't due. */
const isDueLabel = (label: string) => /^due(?: (?:on|by|day|date))?$/i.test(label.trim());

/** "Due back tomorrow", "Paid on Dec 20": a day in a row says which day it is. */
function namedDay(one: AvalonCellLook, context: AvalonLookContext): string {
  const m = resolver(context);
  const text = one.text ?? "";
  const isNear = [COPY.today, COPY.tomorrow, COPY.yesterday].some((day) => text.startsWith(m(day)));
  return isNear
    ? m(
        COPY.onDay(
          one.label.replace(/ on$/, ""),
          text.charAt(0).toLocaleLowerCase() + text.slice(1),
        ),
      )
    : m(COPY.onDay(one.label, text));
}

/**
 * What the day a late row counts from is called. One worked out from another, as a bill's from "Due",
 * goes by that one's name. Any other on the same day, as the day it was issued, lends it none.
 */
const dayLabel = ({ block, context }: ListPlan, row: AvalonEngineRow, day: string): string => {
  if (context.uncounted === true) return "";
  const own = block.columns.find((one) => one.name === day);
  const due = block.columns.find(
    (one) =>
      one.type._tag === "date" && isDueLabel(one.label) && row.cells[one.name] === row.cells[day],
  );
  return (own ?? due)?.label ?? "";
};

function rowLook(plan: ListPlan, row: AvalonEngineRow): AvalonRowLook {
  const { block, context } = plan;
  const m = resolver(context);
  const lead = rowLead(plan, row);
  const due = block.facts?.due;
  const dueShown =
    plan.columns.some((one) => one.name === due) || [plan.leadColumn?.name, plan.day].includes(due);
  const { isLate, saysSo, sayers } = lateness(
    plan.block.columns,
    row,
    context.uncounted === true ? undefined : block.facts,
  );
  const cells = plan.columns.map((column) => {
    const cell = avalonCellLook(
      column,
      row.cells[column.name],
      context,
      isLate && (saysSo.has(column.name) || column.name === due) ? "late" : "plain",
    );
    return isYesNo(cell) && saysNothing(cell, row.cells[column.name])
      ? { ...cell, text: null, tone: "quiet" as const }
      : cell;
  });
  const word = markWord(cells, sayers);
  const lateBy = isLate ? lateSaid(row, block.facts, word, sayers, context) : null;
  const late = lateBy?.text ?? null;
  const title = rowTitle(plan, row, cells);
  // A row whose own amount is blank, or works out to nothing, says another it does have.
  const says = (one: AvalonCellLook) => !saysNothing(one, row.cells[one.name]);
  const whole = wholeOf(plan, row);
  const own = cells.find(
    (one) =>
      one.name === plan.trailing?.name &&
      one.text !== null &&
      !(whole === "said" && one.column.type._tag === "number"),
  );
  const last =
    own !== undefined && says(own)
      ? own
      : (cells.findLast((one) => one.column.type._tag === "money" && says(one)) ?? own);
  // "7.5 hrs" beside "40 hrs" has to say which is which.
  const isTwin = ({ name, column: { type } }: AvalonCellLook) =>
    type._tag === "number" &&
    type.unit !== undefined &&
    plan.block.columns.some(
      (other) =>
        other.name !== name && other.type._tag === "number" && other.type.unit === type.unit,
    );
  const named = (one: AvalonCellLook) =>
    isTwin(one) && one.text !== null ? withLabel(one.label, one.text) : labelled(one);
  // Beside another amount, or in place of the list's own, an amount has to say which it is.
  const isOneOfSome =
    last?.name !== plan.trailing?.name ||
    cells.filter((one) => one.column.type._tag === "money" && says(one)).length > 1;
  const trailing = last && (isOneOfSome || isTwin(last)) ? { ...last, text: named(last) } : last;
  const led = lead._tag === "none" ? undefined : plan.leadColumn?.name;
  const level = lead._tag === "level" ? block.facts?.level?.left : undefined;
  const rank = (one: AvalonCellLook) => (one.name === level ? -1 : SECOND[one.role]!);
  // A list that shows no day still says since when a late one is late.
  const since =
    late && !dueShown && due !== undefined && row.cells[due] != null
      ? [avalonCellLook(dayColumn(due, dayLabel(plan, row, due)), row.cells[due], context, "late")]
      : [];
  const line = [...since, ...stays(cells, row, context, plan.day)];
  const dueOn = line.some((one) => one.name === due && one.text !== null) ? row.cells[due!] : null;
  // Beside the day it is due, the day it began is only looked for on the record.
  const isBefore = (one: AvalonCellLook) => {
    const day = row.cells[one.name];
    return (
      one.name !== due &&
      one.column.type._tag === "date" &&
      !one.column.worked &&
      typeof dueOn === "string" &&
      typeof day === "string" &&
      day.slice(0, 10) <= dueOn.slice(0, 10)
    );
  };
  // "Late" already says what its day is, and a stay is its own days.
  const isNamedDay = (one: AvalonCellLook) =>
    one.column.type._tag === "date" &&
    one.label !== "" &&
    one.column.until === undefined &&
    !(
      late !== null &&
      one.name === due &&
      (context.uncounted === true || (lateBy?.due != null && isDueLabel(one.label)))
    );
  const isLateWord = (one: AvalonCellLook) =>
    late !== null && (isYesNo(one) ? one.label : labelled(one)) === word;
  // Beside a warning, none left is what it is about.
  const isNoneLeft = (one: AvalonCellLook) =>
    late !== null && one.column.type._tag === "number" && row.cells[one.name] === 0;
  // An open circle already says it hasn't moved from its first step, as a ticked one says it is done.
  const isStepSaid = (one: AvalonCellLook) =>
    (one.column.quiet !== undefined && row.cells[one.name] === one.column.quiet) ||
    (lead._tag === "tick" &&
      one.name === STAGE &&
      one.column.type._tag === "choice" &&
      (row.cells[STAGE] === one.column.type.of[0]?.id ||
        (one.column.quiet !== undefined &&
          block.can.some((can) => can.id === block.facts?.tick && can.to === row.cells[STAGE]))));
  // The lane it stands in is its stage; a status worked out from that says the same word again.
  const by =
    plan.group === undefined ? undefined : block.columns.find((one) => one.name === plan.group);
  const lane = by === undefined ? null : avalonCellText(by.type, row.cells[by.name], context);
  const isLaneSaid = (one: AvalonCellLook) =>
    one.column.worked &&
    one.column.type._tag === "choice" &&
    one.text !== null &&
    one.text === lane;
  // A job known by its number and its name needs both before any other fact.
  const names = row.title.split(PARTED);
  const isNamePart = (one: AvalonCellLook) =>
    names.length > 1 && one.text !== null && names.includes(one.text);
  const isNumber = (one: AvalonCellLook) => one.name === plan.number?.name;
  const beside = line
    .filter(
      (one) =>
        !isBefore(one) &&
        !(
          one.parts.length > 0 &&
          one.parts.every((part) => part.id === null && part.upload === undefined)
        ) &&
        !(whole === "said" && one.name === block.facts?.level?.left) &&
        !(saysNothing(one, row.cells[one.name]) && one.name !== level && !isNoneLeft(one)) &&
        // One with no number yet goes by such words of its own: "Orbit · Booking app".
        !(one.text !== null && [title, ...title.split(PARTED)].includes(one.text)) &&
        one !== last &&
        one.name !== led &&
        one.name !== plan.group &&
        !isLateWord(one) &&
        !isStepSaid(one) &&
        !isLaneSaid(one) &&
        SECOND[one.role] !== undefined,
    )
    .sort((a, b) => Number(isNamePart(b)) - Number(isNamePart(a)) || rank(a) - rank(b));
  // Its number comes right after its days: a long line is cut from the end, and two bills of one
  // client differ by it.
  const number = beside.filter(isNumber);
  const others = beside.filter((one) => !isNumber(one)).slice(0, SECOND_LINE - number.length);
  const isDay = (one: AvalonCellLook) => number.length > 0 && one.column.type._tag === "date";
  const second = [...others.filter(isDay), ...number, ...others.filter((one) => !isDay(one))].map(
    (one) => ({
      ...one,
      // Its words are its own: one finished may have the same day and say it another way.
      ...(one.name === due && lateBy?.due != null && isDueLabel(one.label)
        ? { column: { ...one.column, type: { _tag: "text" as const } } }
        : {}),
      text:
        one.name === due && lateBy?.due != null && isDueLabel(one.label)
          ? lateBy.due
          : one.name === level && lead._tag === "level"
            ? lead.text
            : isYesNo(one)
              ? one.label
              : whole === "all" && one.name === block.facts?.level?.left
                ? m(COPY.left(one.text ?? ""))
                : isNamedDay(one)
                  ? namedDay(one, context)
                  : named(one),
    }),
  );
  const spoken = [
    leadSpoken(lead, context),
    title,
    ...second.filter((one) => one.name !== level).map((one) => one.text),
    last === undefined || last.name === level ? null : named(last),
    // Three facts may leave no room for the word itself.
    late !== null && second.some((one) => one.text === late) ? null : late,
  ].filter((one) => one !== null);
  return {
    id: row.id,
    row,
    lead,
    title,
    number: number[0]?.text ?? null,
    second,
    trailing: trailing ?? null,
    tone: row.done ? "done" : late !== null ? "late" : "plain",
    late,
    cells,
    can: doablesOf(row, block.can),
    spoken: spoken.join(", "),
  };
}

/** What a row ends with: what its list adds up, else its last amount, or number that says what it counts. */
const trailingOf = ({ columns, totals }: AvalonEngineListBlock) =>
  columns.find((one) => one.name === totals && one.type._tag === "money") ??
  columns.findLast((one) => one.type._tag === "money") ??
  columns.findLast((one) => one.type._tag === "number" && one.type.unit !== undefined);

/** What stands between the parts of a title. */
const PARTED = " · ";
/** The column a row's title is written from: the same text in every row that has it filled. */
function titleColumnOf(block: AvalonEngineListBlock, context: AvalonLookContext) {
  if (block.rows.length === 0) return block.columns.find((one) => one.type._tag === "text") ?? null;
  const says = (column: AvalonEngineColumn, row: AvalonEngineRow) => {
    const cell = row.cells[column.name];
    if (cell === null || cell === undefined) return null;
    if (column.type._tag === "date" && typeof cell === "string")
      return !row.title.includes(PARTED) && avalonEndsWithDay(row.title, cell);
    return cell === row.title || avalonCellText(column.type, cell, context) === row.title;
  };
  const whole = block.columns.find((column) => {
    const answers = block.rows.map((row) => says(column, row));
    return answers.includes(true) && !answers.includes(false);
  });
  if (whole !== undefined) return whole;
  // Known by several things, each with a column of its own: the first names it, the rest are beside it.
  const titles = block.rows.map((row) => row.title.split(PARTED));
  const shown = titles[0]!.map((_, at) =>
    block.columns.find((column) =>
      block.rows.every((row, index) => {
        const cell = row.cells[column.name] ?? null;
        const part = titles[index]![at];
        return column.type._tag === "date" && typeof cell === "string"
          ? part !== undefined && avalonEndsWithDay(part, cell)
          : part !== undefined && avalonCellText(column.type, cell, context) === part;
      }),
    ),
  );
  const isEach = titles.every((one) => one.length === shown.length);
  return isEach && shown.every((one) => one !== undefined) ? (shown[0] ?? null) : null;
}

const linksTo = (row: AvalonEngineRow, name: string, id: string) => {
  const cell = row.cells[name];
  return (
    cell !== null &&
    typeof cell === "object" &&
    cell._tag === "links" &&
    cell.to.length === 1 &&
    cell.to[0]?.id === id
  );
};

export interface AvalonListLookOptions {
  /** The record whose page this list is on. */
  readonly about?: AvalonEngineRow | undefined;
  /** The field the reader grouped by, when it isn't the list's own `by` (null for ungrouped). */
  readonly group?: string | null | undefined;
  /** The view the reader picked, when it isn't the first. */
  readonly view?: AvalonListView | undefined;
  /** The date its rows are drawn under, day by day. */
  readonly day?: string | undefined;
  /** Label for records with no date when shown as a calendar. */
  readonly undated?: string | undefined;
}

function lanesOf(
  plan: ListPlan,
  block: AvalonEngineListBlock,
  group: string,
): ReadonlyArray<AvalonLaneLook> {
  const { context } = plan;
  const m = resolver(context);
  const column = block.columns.find((one) => one.name === group);
  const keyOf = (row: AvalonEngineRow): string => {
    const cell = row.cells[group];
    if (cell === null || cell === undefined) return "";
    if (typeof cell !== "object") return String(cell);
    if (cell._tag === "people") return cell.who.map((one) => one.id).join(",");
    if (cell._tag === "links") return cell.to.map((one) => one.id ?? one.title).join(",");
    return "";
  };
  const labelOf = (row: AvalonEngineRow) =>
    (column === undefined ? null : avalonCellText(column.type, row.cells[group], context)) ??
    m(COPY.none);
  const held = new Map<string, Array<AvalonEngineRow>>();
  for (const row of block.rows) held.set(keyOf(row), [...(held.get(keyOf(row)) ?? []), row]);

  const choices = column?.type._tag === "choice" ? column.type.of : [];
  const known: ReadonlyArray<{
    readonly value: string;
    readonly label: string;
    readonly count?: number;
    readonly total?: AvalonEngineRow["cells"][string] | undefined;
  }> = [
    // A board keeps a lane for every step, so a card can be dropped on an empty one.
    ...choices.map(
      (one) =>
        block.groups?.find((other) => other.value === one.id) ?? {
          value: one.id,
          label: one.label,
          ...(block.groups === undefined ? {} : { count: 0 }),
        },
    ),
    ...(block.groups ?? []).filter((one) => !choices.some((other) => other.id === one.value)),
  ];
  const others = [...held]
    .filter(([value]) => !known.some((one) => one.value === value))
    .map(([value, rows]) => ({ value, label: labelOf(rows[0]!), count: rows.length }));
  const ended = new Set(
    group === STAGE ? choices.flatMap((one) => (one.done ? [one.id] : [])) : [],
  );
  // A list of finished records keeps its lanes: folding all of them would show nothing.
  const folds = known.some((one) => !ended.has(one.value));
  const grouped: ListPlan = { ...plan, group };
  return [...known, ...others].map((one) => ({
    value: one.value === "" ? null : one.value,
    label: one.label,
    count: one.count ?? held.get(one.value)?.length ?? 0,
    total: "total" in one ? avalonCellText({ _tag: "money" }, one.total, context) : null,
    rows: (held.get(one.value) ?? []).map((row) => rowLook(grouped, row)),
    folded: folds && ended.has(one.value),
  }));
}

export function avalonListLook(
  block: AvalonEngineListBlock,
  given: AvalonLookContext,
  options: AvalonListLookOptions = {},
): AvalonListLook {
  const { rows } = block;
  const context = avalonEvenMoney(given, [
    block.total,
    ...(block.groups ?? []).map((one) => one.total),
    ...rows.flatMap((row) => Object.values(row.cells)),
  ]);
  const { about } = options;
  const group = options.group === null ? undefined : (options.group ?? block.by);
  const isQuiet = ({ name, quiet }: AvalonEngineColumn) =>
    quiet !== undefined && name !== group && rows.every((row) => row.cells[name] === quiet);
  // What no row has to say leaves the list as if it had no such column.
  const said = { ...block, columns: block.columns.filter((one) => !isQuiet(one)) };
  const whole = rows.length === block.count;
  // A step every row is at tells none of them apart: it is said once above them, and what it stood
  // in front of has the room.
  const isOneStep =
    whole &&
    group !== STAGE &&
    rows.length >= SAID_ONCE &&
    rows.every((row) => row.cells[STAGE] === rows[0]?.cells[STAGE]);
  const lead = avalonListLead(
    isOneStep ? { ...said, columns: said.columns.filter((one) => one.name !== STAGE) } : said,
    options.view,
  );
  const leadColumn = leadColumnOf(said, lead);
  const written = titleColumnOf(block, context);
  const repeats =
    rows.length > 0 &&
    ((about !== undefined && rows.every((one) => one.title === about.title)) ||
      (written !== null &&
        written === leadColumn &&
        (lead === "entry" || lead === "time" || lead === "stage")));
  const trailing = trailingOf(said);
  // Under its own name, or on its own page, whom they are all for tells none of them apart.
  const { headed } = block.facts ?? {};
  const columnOf = (name: string | undefined) => block.columns.find((one) => one.name === name);
  const isHeaded =
    !repeats &&
    written !== null &&
    written.name === headed?.number &&
    headed.for !== group &&
    rows.some((row) => headedName(row, block.facts) !== null) &&
    !(about !== undefined && rows.every((row) => linksTo(row, headed.for, about.id)));
  const headedColumn = isHeaded ? columnOf(headed.for) : undefined;
  const titleColumn =
    headedColumn !== undefined
      ? headedColumn
      : repeats
        ? (said.columns.find(
            (one) =>
              one !== written &&
              one !== leadColumn &&
              one !== trailing &&
              one.type._tag !== "file" &&
              one.type._tag !== "person" &&
              rows.some((row) => avalonCellText(one.type, row.cells[one.name], context) !== null),
          ) ?? null)
        : written;

  const spare = said.columns.filter((one) => one !== titleColumn && !(repeats && one === written));
  const shared = spare.flatMap(
    (column): Array<{ column: AvalonEngineColumn; say: AvalonCellLook | null }> => {
      const [first, ...rest] = rows;
      if (first === undefined || column === leadColumn || column === trailing) return [];
      if (about !== undefined && rows.every((row) => linksTo(row, column.name, about.id)))
        return [{ column, say: null }];
      if (!whole || rest.length === 0 || column.name === group) return [];
      if (column.name === block.facts?.due && rows.some((row) => row.late)) return [];
      const look = avalonCellLook(column, first.cells[column.name], context);
      const alike = rest.every(
        (row) => avalonCellText(column.type, row.cells[column.name], context) === look.text,
      );
      if (!alike) return [];
      if (look.tone === "quiet" || saysNothing(look, first.cells[column.name]))
        return [{ column, say: null }];
      if (rows.length < SAID_ONCE) return [];
      // A stage is said by its word alone, as at the head of a lane.
      return [{ column, say: column.name === STAGE ? { ...look, label: "" } : look }];
    },
  );
  const columns = spare.filter((one) => !shared.some((other) => other.column === one));

  const views = block.views.filter(
    (one) =>
      one === "rows" ||
      (one === "board" && block.by !== undefined) ||
      (one === "calendar" && block.on !== undefined),
  );
  const open = views[0] ?? "rows";
  const picked = options.view;
  const resolvedView = picked !== undefined && views.includes(picked) ? picked : open;
  const plan: ListPlan = {
    block,
    context,
    lead,
    leadColumn,
    titleColumn,
    retitled: repeats,
    number: headedColumn === undefined ? undefined : (written ?? undefined),
    trailing,
    columns,
    group: undefined,
    day: options.day ?? (resolvedView === "calendar" ? block.on : undefined),
  };
  const rowLooks = rows.map((row) => rowLook(plan, row));
  const isDay =
    group !== undefined && block.columns.find((one) => one.name === group)?.type._tag === "date";
  const dayField =
    resolvedView === "calendar" ? block.on : resolvedView !== "board" && isDay ? group : undefined;
  const lanes =
    dayField !== undefined
      ? avalonDayLanes(
          { block, rows: rowLooks },
          dayField,
          context,
          options.undated ?? "No date",
          group === dayField,
        )
      : group === undefined
        ? []
        : lanesOf(plan, block, group);
  return {
    _tag: "list",
    id: block.id,
    label: block.label,
    block,
    from: block.from ?? null,
    lead,
    view: resolvedView,
    views: views.length === 0 ? ["rows"] : views,
    table: columns.length + 1 >= TABLE_COLUMNS,
    titleColumn,
    columns,
    ends: trailing ?? null,
    same: shared.flatMap((one) => (one.say === null ? [] : [one.say])),
    rows: rowLooks,
    lanes,
    add: block.can.find((one) => one.id === "add" && one.kind === block.kind) ?? null,
    count: block.count,
    total: avalonCellText({ _tag: "money" }, block.total, context),
    empty: block.empty,
    next: block.next ?? null,
  };
}

/**
 * Whether a record's main move is what its page asks for. One that jumps past other steps to the
 * last, such as cancelling what was approved, is there to be found and not urged.
 */
export const avalonActLeads = (
  act: AvalonEngineDoable,
  stages: ReadonlyArray<string>,
  stage: string | null | undefined,
): boolean => {
  const from = stages.indexOf(stage ?? "");
  const to = stages.indexOf(act.to ?? "");
  return from < 0 || to < stages.length - 1 || to - from <= 1;
};

/**
 * One button stands out: a step on before a step back, never an edit or a way out. A done record
 * asks for nothing (a paid invoice), but to make the next record from it until the page lists one.
 */
function pageActions(page: AvalonEnginePageView): AvalonActionsLook {
  const { about } = page;
  const done = about?.row.done === true;
  const buttons = page.blocks.flatMap((one) => (one._tag === "buttons" ? one.can : []));
  const adds = page.blocks.flatMap((one) =>
    one._tag === "list" && one.from === undefined ? one.can.filter((can) => can.id === "add") : [],
  );
  const all = distinct([...buttons, ...(page.about?.can ?? adds)]);
  const ends = (one: AvalonEngineDoable) => {
    const last = page.space.kinds.find((kind) => kind.kind === one.kind)?.stages.at(-1);
    return (one.confirm || done) && one.to !== undefined && one.to === last?.id;
  };
  const settled = (one: AvalonEngineDoable) =>
    done &&
    (one.id === "add" || (one.asks.length > 0 && one.to !== undefined && one.to === about?.stage));
  // A list whose read was stopped may hold it already, so making another isn't what leads.
  const isMade = (kind: string) =>
    page.blocks.some(
      (one) =>
        one._tag === "list" && one.kind === kind && (one.count > 0 || one.stopped !== undefined),
    );
  const makes = all.filter((one) => one.makes !== undefined && !isMade(one.makes));
  const next = done ? distinct([...buttons, ...makes]) : all;
  const open = next.filter(
    (one) => one.id !== "edit" && one.id !== "reverse" && !ends(one) && !settled(one),
  );
  const put = open.filter((one) => buttons.includes(one));
  const stages = (page.space.kinds.find((kind) => kind.kind === about?.row.kind)?.stages ?? []).map(
    (one) => one.id,
  );
  const urged = (put.length > 0 ? put : open).filter(
    (one) => about === undefined || avalonActLeads(one, stages, about.stage),
  );
  const back = (one: AvalonEngineDoable) =>
    one.to !== undefined && stages.indexOf(one.to) < stages.indexOf(about?.stage ?? "");
  const main = urged.find((one) => !back(one)) ?? urged[0] ?? null;
  const opener = (done && main === null && all.find((one) => one.reopens === true)) || null;
  const rest = all.filter((one) => one !== main && one !== opener);
  // What ends the record is never in the middle of a menu, where a finger could slip onto it.
  return { main, back: opener, more: [...rest.filter((one) => !ends(one)), ...rest.filter(ends)] };
}

/** The main button adds what the open tab shows; what it stood for waits behind it. */
export function avalonTabActs(
  can: AvalonActionsLook,
  { block }: AvalonListLook,
): AvalonActionsLook {
  const all = can.main === null ? can.more : [can.main, ...can.more];
  const main = all.find((one) => one.id === "add" && one.kind === block.kind);
  return main === undefined ? can : { ...can, main, more: all.filter((one) => one !== main) };
}

/** Fewer lines than this aren't worth a tap to see. */
const WORTH_CUTTING = 3;
/** A record says this much of itself; the rest of a long one is a tap away. */
const MOST_FIELDS = 15;

type RecordBlock = Extract<AvalonEnginePageView["blocks"][number], { readonly _tag: "record" }>;

const cellsOf = (page: AvalonEnginePageView, block: RecordBlock, given: AvalonLookContext) => {
  const context = avalonEvenMoney(given, Object.values(block.row.cells));
  const { isLate, saysSo } = lateness(block.columns, block.row, page.about?.facts);
  return block.columns.map((column) =>
    avalonCellLook(
      column,
      block.row.cells[column.name],
      context,
      isLate && (saysSo.has(column.name) || column.name === page.about?.facts?.due)
        ? "late"
        : "plain",
    ),
  );
};
/** Nobody chose it: the record only started with it. */
const isPreset = (block: RecordBlock, { column, name }: AvalonCellLook) =>
  column.preset !== undefined && block.row.cells[name] === column.preset;
/** A blank field that goes with another choice than this record's has nothing to say here. */
const applies = (block: RecordBlock, cell: AvalonCellLook) =>
  (cell.text !== null && !isPreset(block, cell)) ||
  (cell.column.applies ?? []).every((by) => {
    const said = block.row.cells[by.field];
    return typeof said !== "string" || by.is.includes(said);
  });
/** Worked out only to say late or not: the head of the record's own page says that by its day. */
const isLateMark = (page: AvalonEnginePageView, cell: AvalonCellLook) =>
  page.about !== undefined && cell.column.worked && cell.column.late !== undefined && isYesNo(cell);
const leads = (block: RecordBlock, cell: AvalonCellLook) =>
  cell.text !== null && block.lead?.includes(cell.name) === true;

const stagesOf = (page: AvalonEnginePageView) =>
  page.space.kinds.find((one) => one.kind === page.about?.row.kind)?.stages ?? [];

/**
 * What a page leads with, and which of it stands in its step's place: "Overdue" says more than the step
 * it was worked out from. "On track" says nothing of one on hold, so past the first step only a word that
 * says the step may, and the others step `aside`.
 */
function leadsOf(page: AvalonEnginePageView, context: AvalonLookContext) {
  const own = page.blocks.filter((one) => one._tag === "record");
  const columns = own.flatMap((one) => one.columns);
  // What the page says of the record holds only its facts; its fields stand in its own block.
  const row: AvalonEngineRow | undefined = page.about && {
    ...page.about.row,
    cells: Object.assign({}, ...own.map((one) => one.row.cells), page.about.row.cells),
  };
  const none = new Set<string>();
  const { isLate, saysSo, sayers } =
    row === undefined
      ? { isLate: false, saysSo: none, sayers: none }
      : lateness(columns, row, page.about?.facts);
  const key = own.flatMap((block) => {
    const cells = cellsOf(page, block, context).filter((one) => leads(block, one));
    return (block.lead ?? []).flatMap((name) => cells.find((one) => one.name === name) ?? []);
  });
  const marks = key.filter(
    (one) => one.column.type._tag === "choice" && (saysSo.has(one.name) ? isLate : !isYesNo(one)),
  );
  const isMoved = stagesOf(page).findIndex(({ id }) => id === page.about?.stage) > 0;
  const status = isMoved ? marks.find((one) => one.name === page.about?.stageSaidBy) : marks[0];
  const aside = marks.filter(
    (one, at) => isMoved && one !== status && (at === 0 || one.column.worked),
  );
  return { row, columns, isLate, saysSo, sayers, key, marks, isMoved, status, aside };
}

function recordLook(
  page: AvalonEnginePageView,
  block: RecordBlock,
  context: AvalonLookContext,
): AvalonRecordLook {
  const { aside, row } = leadsOf(page, context);
  const cells = cellsOf(page, block, context).filter(
    (one) =>
      (one.text !== null || one.column.editable) &&
      // Once nothing is left to do, how it was going is over.
      (!leads(block, one) || (row?.done !== true && aside.some(({ name }) => name === one.name))) &&
      !isLateMark(page, one) &&
      applies(block, one),
  );
  const holder = holderOf(page, context)?.name;
  const folded = cells.filter(
    (one) =>
      saysNothing(one, block.row.cells[one.name]) || isPreset(block, one) || one.name === holder,
  );
  const fields = cells.filter((one) => !folded.includes(one));
  const most = fields.length - MOST_FIELDS < WORTH_CUTTING ? fields.length : MOST_FIELDS;
  return {
    _tag: "record",
    id: block.id,
    row: block.row,
    fields: fields.slice(0, most),
    folded: [...fields.slice(most), ...folded],
    cut: fields.length > most,
  };
}

/** The button to what a record's fields leave out: to fill it in, or only to read it. */
export const avalonDetailsCopy = ({ cut }: Pick<AvalonRecordLook, "cut">, mayEdit: boolean) =>
  mayEdit && !cut ? COPY.addDetails : COPY.moreDetails;

/** A Space's own word for someone who answers for a thing, and needn't have it: a camera is lent. */
const ANSWERS_FOR =
  /\b(?:look\w* after|assigned|owners?|lead|checked|handled|responsible|charge)\b/i;

/** The one person a record waits on, and the field that says so. */
function holderOf(page: AvalonEnginePageView, context: AvalonLookContext) {
  const { about } = page;
  const name = about?.facts?.who;
  if (about === undefined || name === undefined || about.row.done === true) return null;
  const cell = about.row.cells[name];
  if (cell === null || typeof cell !== "object" || cell._tag !== "people") return null;
  const [only, another] = cell.who;
  if (only === undefined || another !== undefined) return null;
  const m = resolver(context);
  const isMine = only.id === context.me;
  const words = ANSWERS_FOR.test(about.facts?.whoSays ?? "")
    ? isMine
      ? COPY.youLookAfter
      : COPY.looksAfter(only.name)
    : isMine
      ? COPY.youHaveIt
      : COPY.hasIt(only.name);
  return { name, text: m(words) };
}

/** What a record's page is called: whom it is for, and its number beside that. */
function headingOf(page: AvalonEnginePageView): {
  readonly title: string;
  readonly number: string | null;
} {
  const title = page.screen.title.trim() || page.space.name;
  const { about } = page;
  const headed = about?.facts?.headed;
  const number = headed === undefined ? null : about?.row.cells[headed.number];
  const name = about === undefined ? null : headedName(about.row, about.facts);
  return name !== null && typeof number === "string" && number === title
    ? { title: name, number }
    : { title, number: null };
}

function headOf(page: AvalonEnginePageView, context: AvalonLookContext): AvalonPageLook["head"] {
  const { about } = page;
  if (about === undefined) return null;
  const { facts } = about;
  const led = leadsOf(page, context);
  const { aside, columns, isLate, isMoved, marks, row = about.row, saysSo, sayers, status } = led;
  const stages = stagesOf(page);
  const key = led.key.filter((one) => !aside.includes(one));
  const word = status && isYesNo(status) ? status.label : status?.text;
  const levelled =
    facts?.level === undefined || led.key.length > 0
      ? NO_LEAD
      : levelLead(row, facts.level, columns, context);
  const step =
    about.stage === undefined || stages.length === 0
      ? NO_LEAD
      : stageLead(
          { ...row, cells: { ...row.cells, [STAGE]: about.stage } },
          {
            name: STAGE,
            label: STAGE,
            type: { _tag: "choice", of: stages },
            worked: false,
            editable: false,
          },
          context,
        );
  const stands =
    levelled._tag !== "level"
      ? step
      : isMoved && step._tag === "stage"
        ? { ...levelled, text: `${step.text}${PARTED}${levelled.text}` }
        : levelled;
  const said = markWord(
    columns.map((one) => avalonCellLook(one, row.cells[one.name], context, "late")),
    sayers,
  );
  const lateBy = isLate ? lateSaid(row, facts, said, sayers, context) : null;
  // Its word in the step's place gives way to how many days it is.
  const isStatusSaid = word != null && stands._tag === "stage" && word === said;
  const stood: AvalonRowLead =
    word == null || stands._tag !== "stage"
      ? stands
      : {
          ...stands,
          text: isStatusSaid && lateBy !== null ? lateBy.text : word,
          tone: isLate ? "late" : stands.tone,
        };
  // "Client" under a client's own name, or on a page headed Client, says nothing.
  const named = [page.screen.title, page.space.kinds.find((one) => one.kind === row.kind)?.one];
  const isNamed =
    stood._tag === "stage" &&
    named.some((one) => one?.trim().toLocaleLowerCase() === stood.text.toLocaleLowerCase());
  const lead = isNamed ? NO_LEAD : stood;
  // A number at the top already says it, in red, but not for how long.
  const isSaid = key.some((one) => saysSo.has(one.name) && !isYesNo(one) && one !== status);
  const big = key.filter(
    (one) =>
      (one !== status || stood._tag !== "stage") &&
      // Beside a step, a yes that means late is said as late.
      !(isYesNo(one) && marks.includes(one)) &&
      !(isYesNo(one) && saysNothing(one, row.cells[one.name])),
  );
  const holder = holderOf(page, context)?.text ?? null;
  const { number } = headingOf(page);
  if (lead._tag === "none" && !isLate && big.length === 0 && holder === null && number === null)
    return null;
  return {
    number,
    holder,
    lead,
    key: big,
    text: lead._tag === "level" || lead._tag === "stage" ? lead.text : null,
    late:
      lateBy === null || (isStatusSaid && lead._tag === "stage")
        ? null
        : isSaid
          ? lateBy.days
          : lateBy.text,
  };
}

/**
 * Figures and charts, then the record's own fields, then ledgers and lists, then what other Spaces link
 * here. On a record's page its charts come last: it is opened for what it says itself.
 */
function place(block: AvalonBlockLook, record: boolean): number {
  if (block._tag === "panel")
    return record && block.lead === null && block.rest.length === 0 ? 5 : 0;
  if (block._tag === "record") return 1;
  if (block.from !== null) return 4;
  return record && block.lead === "entry" ? 2 : 3;
}

/**
 * One button for each thing a record's page adds: the main one, else the first list of them, and
 * the menu only what no list there offers.
 */
export function avalonOneAdd(look: AvalonPageLook): AvalonPageLook {
  if (!isRecordPage(look)) return look;
  const { back, main, more } = look.can;
  const offered = new Set(main?.id === "add" ? [main.kind] : []);
  const blocks = look.blocks.map((block) => {
    if (block._tag !== "list" || block.add === null) return block;
    if (offered.has(block.add.kind)) return { ...block, add: null };
    offered.add(block.add.kind);
    return block;
  });
  return {
    ...look,
    blocks,
    can: { main, back, more: more.filter((one) => one.id !== "add" || !offered.has(one.kind)) },
  };
}

/** With no records anywhere, the first thing to add is the one that needs no other to be there. */
function needsFirst(
  kind: string,
  adds: ReadonlyArray<AvalonEngineDoable | null>,
  met: ReadonlySet<string> = new Set(),
): string {
  const seen = new Set([...met, kind]);
  const add = adds.find((one) => one?.kind === kind);
  const needs = [
    ...(add?.asks ?? []).flatMap(({ need, type }) =>
      need && type._tag === "link" ? [type.kind] : [],
    ),
    ...(add?.holds ?? []),
  ];
  const before = needs.find((one) => !seen.has(one) && adds.some((other) => other?.kind === one));
  return before === undefined ? kind : needsFirst(before, adds, seen);
}

/** In an unused Space, no button for a record that needs another one there first: it can't be saved. */
function startable({ back, main, more }: AvalonActionsLook): AvalonActionsLook {
  const all = main === null ? more : [main, ...more];
  const adds = all.filter((one) => one.id === "add");
  // Two that ask for each other are both kept, so there is one to start with.
  const starts = new Set(adds.map((one) => needsFirst(one.kind, adds)));
  const [first = null, ...rest] = all.filter((one) => one.id !== "add" || starts.has(one.kind));
  return { main: first, back, more: rest };
}

/**
 * A Space nobody has used yet says so, and leads to the first record. Null when it holds any.
 * What its first list shows comes first: other records often need one of those.
 * A page whose lists are all closed to the reader says that instead.
 */
export function avalonUnused(
  page: AvalonEnginePageView,
  context: AvalonLookContext,
): {
  readonly title: string;
  readonly detail: string | null;
  readonly add: AvalonEngineDoable | null;
} | null {
  const m = resolver(context);
  // A total over the records they may open is left out while there are none, and a blank page would
  // look broken.
  if (page.unused !== true)
    return page.about === undefined && page.blocks.every((one) => one._tag === "buttons")
      ? { title: m(COPY.pageClosed), detail: m(COPY.pageClosedAsk), add: null }
      : null;
  const { main, more } = pageActions(page);
  const adds = [main, ...more].filter((one) => one !== null && one.id === "add");
  const kinds = page.blocks.flatMap((one) => (one._tag === "list" ? [one.kind] : []));
  const wanted =
    kinds.find((one) => adds.some((add) => add?.kind === one)) ??
    adds[0]?.kind ??
    kinds[0] ??
    page.space.kinds[0]?.kind;
  const kind = wanted === undefined ? undefined : needsFirst(wanted, adds);
  const many = page.space.kinds.find((one) => one.kind === kind)?.many;
  if (many === undefined) return null;
  const add = adds.find((one) => one?.kind === kind) ?? null;
  return {
    title: m(COPY.nothingYet(many.toLocaleLowerCase())),
    detail: add === null ? m(COPY.noneAdded) : null,
    add,
  };
}

const isRecordPage = (look: AvalonPageLook) => look.blocks.some((one) => one._tag === "record");

/**
 * Every list of a page is a tab in one row, whatever it holds, so the open one is the only list there.
 * A record's page keeps its parts apart, as its lines and its payments: only ways in to one place
 * share a row there.
 */
export function avalonPageTabs(
  look: AvalonPageLook,
): ReadonlyArray<AvalonBlockLook | AvalonTabsLook> {
  const isRecord = isRecordPage(look);
  const lists = look.blocks.filter((one) => one._tag === "list");
  const [first] = lists;
  if (first === undefined) return look.blocks;
  const placeOf = (list: AvalonListLook) =>
    // What a number counts of several kinds is read together, so each list stands on its own.
    isRecord || first.id.startsWith(AVALON_ENGINE_BEHIND)
      ? (list.block.insteadOf ?? list.id)
      : first.id;
  return look.blocks.flatMap((block): ReadonlyArray<AvalonBlockLook | AvalonTabsLook> => {
    if (block._tag !== "list") return [block];
    const beside = lists.filter((one) => placeOf(one) === placeOf(block));
    if (beside[0] !== block) return [];
    if (beside.length < 2) return [block];
    const open = beside.find((one) => one.block.insteadOf === undefined) ?? block;
    return [{ _tag: "tabs", id: open.id, open: open.id, lists: beside }];
  });
}

/** Tabs that fit a line; past them the rest wait under More, but never the open one. */
const TABS_IN_LINE = { wide: 6, narrow: 3 };
export interface AvalonTabLook {
  readonly id: string;
  readonly label: string;
  readonly count: number;
}
/** The tabs of a row in order, and those that wait under More where they have to fit a line. */
export function avalonTabRow(
  { lists }: Pick<AvalonTabsLook, "lists">,
  open: string,
  width: keyof typeof TABS_IN_LINE = "wide",
  limit?: number,
  /** The lists that come first where few fit, settled as the page opens (`avalonTabsHeld`). */
  held: ReadonlyArray<string> = [],
): {
  readonly all: ReadonlyArray<AvalonTabLook>;
  readonly shown: ReadonlyArray<AvalonTabLook>;
  readonly more: ReadonlyArray<AvalonTabLook>;
} {
  // Where few fit, the others wait behind these; the first stays.
  const keeps = (one: AvalonListLook) => one === lists[0] || held.includes(one.id);
  const ordered =
    width === "wide" ? lists : [...lists.filter(keeps), ...lists.filter((one) => !keeps(one))];
  const all: ReadonlyArray<AvalonTabLook> = ordered.map(({ id, label, count }) => ({
    id,
    label,
    count,
  }));
  // One more tab is no longer than the button that would stand for it.
  const most = limit === undefined ? TABS_IN_LINE[width] : Math.max(1, limit);
  if (limit === undefined ? all.length <= most + 1 : all.length <= most)
    return { all, shown: all, more: [] };
  const picked = all.slice(most).filter((one) => one.id === open);
  // One from under More takes the last place; on a phone it needs the room of two to be read whole.
  const kept =
    picked.length === 0
      ? most
      : limit === undefined && width === "narrow"
        ? Math.max(0, most - 2)
        : Math.max(0, most - 1);
  const shown = [...all.slice(0, kept), ...picked];
  return { all, shown, more: all.filter((one) => !shown.includes(one)) };
}

/** One whose read was stopped may hold records, and says so instead of stepping aside. */
export const avalonListHolds = (list: AvalonListLook) =>
  list.count > 0 || list.block.stopped !== undefined;

/** A page's empty lists step aside while another list on it holds something. */
export function avalonPageHolds(
  blocks: ReadonlyArray<AvalonBlockLook | AvalonTabsLook>,
): ReadonlyArray<AvalonBlockLook | AvalonTabsLook> {
  const holds = (block: AvalonBlockLook | AvalonTabsLook) =>
    block._tag === "list"
      ? avalonListHolds(block)
      : block._tag === "tabs" && block.lists.some(avalonListHolds);
  return blocks.some(holds)
    ? blocks.filter((one) => (one._tag !== "list" && one._tag !== "tabs") || holds(one))
    : blocks;
}

/** Rows each list of a record's page starts with: its lines, its payments and its own fields share it. */
const GLANCE = 4;

/**
 * How many rows each place's list starts with, by the place. Only on a record's page: anywhere else
 * the open list is the only one, and simply scrolls.
 */
export function avalonPageGlance(
  look: AvalonPageLook,
  places: ReadonlyArray<AvalonBlockLook | AvalonTabsLook>,
): ReadonlyMap<string, number> {
  if (!isRecordPage(look)) return new Map();
  return new Map(
    places.flatMap((one) =>
      (one._tag === "list" && avalonListHolds(one)) ||
      (one._tag === "tabs" && one.lists.some(avalonListHolds))
        ? [[one.id, GLANCE] as const]
        : [],
    ),
  );
}

/** The list's first rows, or null when it is short enough to show whole. */
export function avalonGlance(list: AvalonListLook, rows: number): AvalonListLook | null {
  // One row more is no longer than the button that would stand for it.
  if (list.rows.length <= rows + 1 || list.view === "board" || list.view === "calendar")
    return null;
  let left = rows;
  const lanes = list.lanes.flatMap((lane) => {
    const some = lane.rows.slice(0, left);
    left -= some.length;
    return some.length === 0 ? [] : [{ ...lane, rows: some }];
  });
  // Its first rows are those of its first groups, whatever order the list itself came in.
  const first = lanes.length > 0 ? lanes.flatMap((lane) => lane.rows) : list.rows.slice(0, rows);
  return { ...list, lanes, rows: first };
}

/** From a page to how it is drawn. One function for every app; it never names a colour or a size. */
export function spaceLook(page: AvalonEnginePageView, context: AvalonLookContext): AvalonPageLook {
  const about = page.about?.row;
  const panel = avalonPanelLook(page, context);
  const figures = page.blocks.find((one) => one._tag === "figures" || one._tag === "bars");
  const blocks = page.blocks.flatMap((block): ReadonlyArray<AvalonBlockLook> => {
    switch (block._tag) {
      case "figures":
      case "bars":
        if (block !== figures || panel === null) return [];
        return about === undefined ||
          panel.charts.length === 0 ||
          (panel.lead === null && panel.rest.length === 0)
          ? [panel]
          : [
              { ...panel, charts: [] },
              { ...panel, id: `${panel.id}/charts`, lead: null, rest: [], none: [], fresh: null },
            ];
      case "buttons":
        return [];
      case "record":
        return [recordLook(page, block, context)];
      case "list": {
        const look = avalonListLook(block, context, { about });
        // A list from the Space the reader is already in doesn't name it.
        return [look.from === page.space.name ? { ...look, from: null } : look];
      }
    }
  });
  return avalonOneAdd({
    title: headingOf(page).title,
    head: headOf(page, context),
    can: page.unused === true ? startable(pageActions(page)) : pageActions(page),
    blocks: blocks
      .map((block, at) => ({ block, at }))
      .sort(
        (a, b) =>
          place(a.block, about !== undefined) - place(b.block, about !== undefined) || a.at - b.at,
      )
      .map((one) => one.block),
  });
}
