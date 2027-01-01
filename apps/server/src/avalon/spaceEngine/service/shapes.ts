import { AVALON_NO_CURRENCY, formatAvalonMoney } from "@t3tools/contracts/avalonCurrency";
import type {
  AvalonEngineCell,
  AvalonEngineColumn,
  AvalonEngineDoable,
  AvalonEngineFacts,
  AvalonEngineFormField,
  AvalonEngineValueType,
} from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineFile } from "@t3tools/contracts/avalonEngineFiles";
import { avalonDayName } from "@t3tools/contracts/avalonWhen";

import { allReads, cx, empty, run, type Rec } from "../engine.ts";
import { directReads } from "../sight.ts";
import {
  ANY,
  inside,
  linksOf,
  walk,
  type C,
  type CKind,
  type CList,
  type Late,
  type Def,
  type Node,
  type Read,
  type T,
  takenBy,
} from "../lang.ts";
import { isKeptIn } from "../promises/builtIn.ts";
import { printsOf } from "../prints/words.ts";
import type { Raw, RawRow } from "../types.ts";
import { restsOn } from "../world.ts";
import {
  countsOnceOut,
  drawnFrom,
  goesAfter,
  goesOutAt,
  isHappened,
  numberYear,
} from "./happened.ts";
import { owedOption } from "./ownPaid.ts";
import { mayPay, payingOf } from "./paying.ts";
import type { Rights } from "./rights.ts";
import { standInOf } from "./titleFields.ts";
import type { CompanyDetailName, CompanyDetails } from "../companyDetails.ts";
import { kindWords, labelOf, optionLabel, partLabel } from "./words.ts";

/** Names for the ids in a page: records this person can open, and people. */
export type Lookup = {
  readonly titles: ReadonlyMap<string, string>;
  readonly people: ReadonlyMap<string, string>;
  readonly files: ReadonlyMap<string, AvalonEngineFile>;
  /** The currency the company keeps its books in. */
  readonly home: string;
  /** How the company writes a day (`localeOf` its country); day before month when left out. */
  readonly locale?: string | undefined;
  /** What a new record's form may start with from other records (`formStarts.ts`). */
  readonly starts?: FormStarts | undefined;
};
/** Records read for whoever asks, so a form never starts with one they can't open. */
export type FormStarts = {
  /** By kind, the one record there is to choose. */
  readonly only: ReadonlyMap<string, RawRow>;
  /** By id, those the record a form is opened on points at. */
  readonly held: ReadonlyMap<string, RawRow>;
  /** By `lastKey`, the newest one added for the same vendor or contact. */
  readonly last: ReadonlyMap<string, RawRow>;
};
export const lastKey = (kind: string, record: string) => `${kind} ${record}`;
/** What stands in for a linked record this person can't open. */
export const PRIVATE = "Private";
/** What a file is called when Files has nothing by its id. */
export const UNNAMED_FILE = "File";

/** Long text belongs on a record, not in a row. */
export const isLong = (kind: CKind, name: string) =>
  (kind.d.fields[name] as { long?: boolean } | undefined)?.long === true;

export const typeIn = (kind: CKind, name: string): T | undefined =>
  name === "stage" && kind.stages.length > 0
    ? { t: "choice", of: kind.stages }
    : isKeptIn(kind.name, name)
      ? { t: "link", to: ANY }
      : (kind.values[name]?.node.ty ?? kind.fields[name]?.ty ?? kind.facts[name]?.ty);

const stageWords = (kind: CKind, stage: string) =>
  kind.d.stages?.[stage] as { words?: unknown } | undefined;
/** Its steps by name; given the company, also which of them finish a record. */
export const stageLabels = (kind: CKind, c?: C) =>
  kind.stages.map((id) => ({
    id,
    label: labelOf(id, stageWords(kind, id)),
    ...(c && finishes(c, kind, id) ? { done: true } : {}),
  }));

/** The field a value only repeats, such as a client's phone on their order: it is still a phone. */
const repeated = (
  c: C,
  kind: CKind,
  name: string,
): Def["kinds"][string]["fields"][string] | undefined => {
  let node = kind.values[name]?.node;
  while (node?.op === "via" || node?.op === "this" || node?.op === "value")
    node = node.op === "value" ? c.kinds[node.kind]?.values[node.name]?.node : node.x;
  return node?.op === "field" ? c.kinds[node.kind]?.d.fields[node.name] : undefined;
};

export const valueType = (type: T, kind?: CKind, name?: string, c?: C): AvalonEngineValueType => {
  const field =
    name === undefined || !kind
      ? undefined
      : (kind.d.fields[name] ?? (c && repeated(c, kind, name)));
  const more = field as { long?: boolean; as?: never } | undefined;
  switch (type.t) {
    case "num":
      return {
        _tag: "number",
        ...(type.unit === undefined ? {} : { unit: type.unit }),
        ...(type.places === undefined ? {} : { places: type.places }),
      };
    case "money":
      return { _tag: "money", ...(type.cur === "each" ? { mixed: true } : {}) };
    case "date":
      return { _tag: "date", time: type.time };
    case "choice":
      return {
        _tag: "choice",
        of:
          name === "stage" && kind
            ? stageLabels(kind, c)
            : type.of
                .filter((id) => id !== "")
                .map((id) => ({ id, label: optionLabel(id, field as never) })),
      };
    case "person":
      return { _tag: "person", many: false };
    case "people":
      return { _tag: "person", many: true };
    case "link":
      return { _tag: "link", kind: type.to === ANY ? "any" : type.to, many: false };
    case "links":
      return { _tag: "link", kind: type.to, many: true };
    case "file":
      return { _tag: "file", many: false };
    case "files":
      return { _tag: "file", many: true };
    case "bool":
      return { _tag: "yesno" };
    default:
      return {
        _tag: "text",
        ...(more?.long ? { long: true } : {}),
        ...(more?.as ? { as: more.as } : {}),
        ...(type.t === "texts" ? { many: true } : {}),
      };
  }
};

const idsIn = (value: Raw): ReadonlyArray<string> =>
  Array.isArray(value) ? value : typeof value === "string" ? [value] : [];

/** The record, person and file ids these rows mention, so names are read once for the whole page. */
export const mentioned = (c: C, rows: ReadonlyArray<RawRow>) => {
  const records = new Set<string>();
  const people = new Set<string>();
  const files = new Set<string>();
  for (const row of rows)
    for (const [name, value] of Object.entries(row.cells)) {
      const type = typeIn(c.kinds[row.kind]!, name);
      const into =
        type?.t === "link" || type?.t === "links"
          ? records
          : type?.t === "person" || type?.t === "people"
            ? people
            : type?.t === "file" || type?.t === "files"
              ? files
              : null;
      if (into) for (const id of idsIn(value)) into.add(id);
    }
  return { records, people, files };
};

const drawn = new WeakMap<C, ReadonlySet<string>>();

/** Every word this Space's pages are drawn from, so a field no page names can be told apart. */
const drawnWords = (c: C): ReadonlySet<string> => {
  const known = drawn.get(c);
  if (known) return known;
  const words = new Set<string>();
  const walk = (part: unknown): void => {
    if (typeof part === "string") for (const word of part.match(/\w+/g) ?? []) words.add(word);
    else if (Array.isArray(part)) part.forEach(walk);
    else if (part !== null && typeof part === "object") Object.values(part).forEach(walk);
  };
  walk(c.def.screens);
  drawn.set(c, words);
  return words;
};

/** Whether an auto-filled field is explicitly shown on confirmation cards and in History. */
export const shownAuto = (c: C, field: Pick<CKind["fields"][string], "name" | "d">): boolean =>
  field.d.tell === true || drawnWords(c).has(field.name);

/** Resolves `{ minor, currency }` parts for a money cell, using home currency for `currency: home` fields. */
const moneyAmounts = (
  type: Extract<T, { t: "money" }>,
  value: Raw,
  currency: string | null,
  home: string,
): ReadonlyArray<{ readonly minor: number; readonly currency: string }> => {
  if (typeof value === "number")
    return [{ minor: value, currency: type.cur === "home" ? home : (currency ?? home) }];
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const entries = Object.entries(value as Readonly<Record<string, number>>);
    const shown = type.cur === "each" ? entries.filter(([, minor]) => minor !== 0) : entries;
    return shown.map(([held, minor]) => ({ minor: Number(minor), currency: held }));
  }
  return [];
};

/** One shared way to show a money value in its own currency across cards, records, and History. */
export const formatMoneyValue = (
  type: Extract<T, { t: "money" }>,
  value: Raw,
  currency: string | null,
  home: string,
  join = " + ",
): string => {
  const parts = moneyAmounts(type, value, currency, home);
  if (parts.length > 0)
    return parts.map(({ minor, currency: code }) => formatAvalonMoney(minor, code)).join(join);
  if (typeof value === "object" && value !== null && !Array.isArray(value))
    return formatAvalonMoney(0, home);
  return String(value);
};

export const cellOf = (
  type: T,
  value: Raw | undefined,
  currency: string | null,
  lookup: Lookup,
): AvalonEngineCell => {
  if (value === null || value === undefined) return null;
  switch (type.t) {
    case "money":
      return { _tag: "money", amounts: moneyAmounts(type, value, currency, lookup.home) };
    case "link":
    case "links":
      return {
        _tag: "links",
        to: idsIn(value).map((id) => {
          const title = lookup.titles.get(id);
          return title === undefined ? { id: null, title: PRIVATE } : { id, title };
        }),
      };
    case "person":
    case "people":
      return {
        _tag: "people",
        who: idsIn(value).map((id) => ({ id, name: lookup.people.get(id) ?? "Someone" })),
      };
    case "file":
    case "files":
      return {
        _tag: "files",
        files: idsIn(value).map((id) => lookup.files.get(id) ?? { id, name: UNNAMED_FILE }),
      };
    case "texts":
      return { _tag: "texts", texts: idsIn(value) };
    default:
      return typeof value === "object" ? null : (value as string | number | boolean);
  }
};

/** A title of two, or the one of them there is. */
const joined = (parts: ReadonlyArray<string>) => parts.join(" · ");
/** What it is called as far as its own words go: a link, a person or a file is named elsewhere. */
export const ownTitle = (kind: CKind, cells: Readonly<Record<string, unknown>>): string =>
  joined(
    kind.title.flatMap((name) => {
      const value = cells[name];
      const said = typeof value === "string" || typeof value === "number" ? String(value) : "";
      return said.trim() === "" || ["link", "person", "file"].includes(typeIn(kind, name)?.t ?? "")
        ? []
        : [said.trim()];
    }),
  );
/** What a reader is told a record is called. A part they aren't shown, or can't open, is left out. */
export const titleOf = (c: C, row: RawRow, lookup: Lookup) => {
  const kind = c.kinds[row.kind]!;
  const plain = kindWords(kind.name, kind.d as never).one;
  const isUnnumbered = kind.title.every((name) => (row.cells[name] ?? null) === null);
  const said = (isUnnumbered ? standInOf(kind) : kind.title).flatMap((name) => {
    const value = row.cells[name];
    const type = typeIn(kind, name);
    if (type === undefined || value === null || value === undefined) return [];
    if (type.t === "date" && typeof value === "string")
      return [{ day: true, words: avalonDayName(value, lookup.locale) }];
    if (type.t === "choice")
      return [{ words: optionLabel(String(value), kind.d.fields[name] as never) }];
    const cell = cellOf(type, value, row.currency, lookup);
    if (typeof cell === "string" || typeof cell === "number") return [{ words: String(cell) }];
    if (cell === null || typeof cell !== "object") return [];
    const words =
      cell._tag === "links"
        ? cell.to[0]?.title
        : cell._tag === "people"
          ? cell.who.map((one) => one.name).join(", ")
          : cell._tag === "files"
            ? cell.files.map((one) => one.name).join(", ")
            : undefined;
    return words ? [{ words, shut: cell._tag === "links" && cell.to[0]?.id === null }] : [];
  });
  const open = said.filter((one) => !("shut" in one && one.shut));
  const parts = open.length > 0 ? open : said;
  if (parts.length === 1 && "day" in parts[0]!) return `${plain}, ${parts[0].words}`;
  return joined(parts.map((one) => one.words)) || plain;
};

const changeable = (kind: CKind, name: string) => {
  const field = kind.fields[name];
  return field !== undefined && !kind.d.posted && field.d.type !== "serial" && !field.d.part;
};
/** The day that ends what starts on this one, when its reader may know it. */
export const untilOf = (kind: CKind, rights: Rights, kindName: string, name: string) => {
  const until = kind.fields[name]?.until;
  return until !== undefined && rights.reads(kindName, until) ? until : undefined;
};
/** When a field goes with only some choices of others this person can read too. */
const appliesOf = (kind: CKind, rights: Rights, kindName: string, name: string) => {
  const by = kind.fields[name]?.applies?.filter((one) => rights.reads(kindName, one.field));
  return by?.length ? { applies: by } : {};
};
export const columnOf = (
  c: C,
  rights: Rights,
  kindName: string,
  name: string,
): AvalonEngineColumn => {
  const kind = c.kinds[kindName]!;
  return {
    name,
    label: partLabel(kind, name),
    type: valueType(typeIn(kind, name)!, kind, name, c),
    worked: kind.values[name] !== undefined,
    editable:
      changeable(kind, name) &&
      rights.fills(kindName, "edit", name) &&
      answerable(rights, kind.fields[name]!),
    ...(kind.values[name]?.late === undefined ? {} : { late: kind.values[name].late }),
    ...(untilOf(kind, rights, kindName, name) === undefined
      ? {}
      : { until: untilOf(kind, rights, kindName, name) }),
    ...appliesOf(kind, rights, kindName, name),
  };
};
/** Whether an answer marked late says so now. */
export const saysLate = (late: Late | undefined, value: Raw): boolean => {
  if (late === undefined || value === null) return false;
  if (late !== true) return late.includes(String(value));
  if (typeof value === "object") return Object.values(value).some((amount) => Number(amount) > 0);
  return value === true || value === "yes" || (typeof value === "number" && value > 0);
};

const startsWith = (
  node: Node | undefined,
  { me, today, now, company }: Pick<Asking, "me" | "today" | "now" | "company">,
): Raw => {
  switch (node?.op) {
    case "lit":
      return node.v;
    case "me":
      return me;
    case "today":
      return today;
    case "now":
      return now ?? null;
    case "company":
      return company?.(node.name) ?? null;
    default:
      return null;
  }
};

const begin = (field: FormField | undefined, has?: (link: string, field?: string) => boolean) => {
  const node = field?.start ?? field?.suggest;
  // A milestone can supply the project before a task chooses between its project and deal.
  if (
    has &&
    field?.ty.t === "link" &&
    node?.op === "if" &&
    node.c.op === "blank" &&
    node.b.op === "via" &&
    node.a.op === "via"
  ) {
    const test = node.c.a;
    if (test.op === "field" && test.name === node.b.link)
      return !has(node.b.link) && has(node.a.link) ? node.a : node.b;
    if (test.op === "via" && test.link === node.b.link && test.x.op === "field")
      return !has(test.link, test.x.name) && has(node.a.link) ? node.a : node.b;
  }
  return node;
};
/** The link, and what its record says, that a field starts as: an item and its price. */
export const toldBy = (
  field: FormField | undefined,
  has?: (link: string, field?: string) => boolean,
) => {
  const node = begin(field, has);
  return node?.op === "via" && (node.x.op === "field" || node.x.op === "value")
    ? { link: node.link, name: node.x.name }
    : undefined;
};

/** What a form offers beside the company's own. All of them in every form would double a page. */
const OFFERED =
  "USD EUR GBP AED SGD AUD CAD JPY BHD BRL CHF CNY DKK HKD INR KWD MXN NOK NZD OMR PLN QAR SAR SEK ZAR".split(
    " ",
  );

type Asking = {
  readonly c: C;
  readonly rights: Rights;
  readonly me: string;
  readonly today: string;
  /** The minute it is, when whoever asks knows it. */
  readonly now?: string | undefined;
  readonly company?: (name: CompanyDetailName) => Raw;
  readonly details?: CompanyDetails | undefined;
  readonly lookup: Lookup;
};
/**
 * What a field starts as on a record added to another: with what that one already says, such as the
 * amount still owed. `link` is the field that points at it.
 */
export const beginsAs = (
  asking: Pick<Asking, "me" | "today" | "now" | "company">,
  field: CKind["fields"][string],
  link: string | undefined,
  about: Partial<Pick<RawRow, "cells">> | undefined,
): Raw => {
  const node = begin(field, (name) => name === link);
  const said = startsWith(node, asking);
  if (said !== null || node?.op !== "via" || node.link !== link) return said;
  const { x } = node;
  const value = x.op === "field" || x.op === "value" ? about?.cells?.[x.name] : undefined;
  return value === undefined || (node.ty.t === "money" && !(Number(value) > 0)) ? null : value;
};
type Via = Extract<Node, { op: "via" }>;
/**
 * The links a start is worked out through, or undefined when a form can't know all it reads.
 * `isLeft` says which of the record's own fields are surely still blank.
 */
const workedThrough = (
  rights: Rights,
  node: Node,
  isLeft: (name: string) => boolean,
): ReadonlyArray<Via> | undefined => {
  if (node.op === "field" && isLeft(node.name)) return [];
  if (node.op === "via")
    return node.x.op === "field" && rights.reads(node.to, node.x.name) ? [node] : undefined;
  if (["field", "value", "agg", "this", "group", "fact", "stage", "currency"].includes(node.op))
    return undefined;
  const parts = inside(node).map((one) => workedThrough(rights, one, isLeft));
  return parts.every((one) => one !== undefined) ? parts.flat() : undefined;
};
const WORKED: ReadonlySet<T["t"]> = new Set(["num", "choice", "text", "date"]);
/**
 * The answers of one field that another waits for: until it has one of them, no form shows that other.
 * A link may be filled in unseen, by the record a form is on or the only one there is.
 */
const shownOnlyBy = (kind: CKind, name: string, by: string) => {
  const field = kind.fields[name];
  return begin(field) === undefined && field?.ty.t !== "link" && field?.ty.t !== "links"
    ? field?.applies?.find((one) => one.field === by)?.is
    : undefined;
};
const readsField = (node: Node, name: string): boolean =>
  (node.op === "field" && node.name === name) || inside(node).some((one) => readsField(one, name));
/** The one link a start is worked out through beside the company's details, such as whose tax rate it is. */
const workedBy = (rights: Rights, kind: CKind, field: CKind["fields"][string]) => {
  const node = begin(field);
  const isLeft = (name: string) => shownOnlyBy(kind, name, field.name) !== undefined;
  const vias = node && WORKED.has(field.ty.t) ? workedThrough(rights, node, isLeft) : undefined;
  const links = new Set(vias?.map((one) => one.link));
  return node && vias && links.size <= 1 ? { node, link: vias[0]?.link } : undefined;
};
/** What a start comes to as the form opens, so nobody is asked for what saving it would fill in. */
const worksOutAs = (
  { c, rights, me, today, now, details, lookup }: Asking,
  kind: CKind,
  field: CKind["fields"][string],
  link: string | undefined,
  about: (Pick<RawRow, "id" | "kind"> & Partial<Pick<RawRow, "cells">>) | undefined,
): Raw => {
  const worked = workedBy(rights, kind, field);
  if (worked === undefined || (details === undefined && asksCompany(worked.node))) return null;
  // Opened on another record, whose own link says what this reads and the form doesn't.
  if (about !== undefined && worked.link !== undefined && worked.link !== link) return null;
  const state = {
    ...empty(c, today),
    ...(now && { now }),
    home: lookup.home,
    ...(details && { company: details }),
  };
  const held = about && {
    ...plainRecord(about.id, about.kind, ""),
    f: amountsIn(c.kinds[about.kind]!, about.cells ?? {}),
  };
  const by = held ? { ...state.by, [held.kind]: [held] } : state.by;
  const starts = run(cx(c, { ...state, by }, me), worked.node, {
    ...plainRecord("", "", ""),
    f: link !== undefined && held ? { [link]: held.id } : {},
  });
  // One that shows a field it was worked out from would no longer hold once that is filled in.
  const isShaky = Object.keys(kind.fields).some(
    (name) =>
      readsField(worked.node, name) &&
      shownOnlyBy(kind, name, field.name)?.includes(String(starts)),
  );
  return isShaky ? null : starts;
};
const formField = (
  { c, lookup, rights }: Asking,
  kindName: string,
  name: string,
  need: boolean,
  start: Raw | undefined,
  currency: string | null,
): AvalonEngineFormField => {
  const kind = c.kinds[kindName]!;
  const field = kind.fields[name]!;
  const cell = cellOf(field.ty, start, currency, lookup);
  return {
    name,
    label: partLabel(kind, name),
    type: valueType(field.ty, kind, name),
    need,
    ...(cell === null ? {} : { start: cell }),
    ...(field.ty.t === "money" && field.ty.cur === "home" && lookup.home !== AVALON_NO_CURRENCY
      ? { currency: lookup.home }
      : {}),
    ...(field.d.signed ? { signed: true } : {}),
    ...(isHappened(kind, name) ? { happened: { counts: true as const } } : {}),
    ...appliesOf(kind, rights, kindName, name),
  };
};
/** A link to records this person can't open would name them and offer nothing to pick. */
const answerable = (rights: Rights, field: CKind["fields"][string]) =>
  (field.ty.t !== "link" && field.ty.t !== "links") ||
  field.ty.to === ANY ||
  rights.opens(field.ty.to);

/** A form with no more than this shows all of it; a longer one shows what it needs, up to the second. */
const [WHOLE_FORM, SHORT_FORM] = [8, 6];
/** What a kind that doesn't say asks first: all it needs, and the first others there is room for. */
const asksOf = (kind: CKind): ReadonlyArray<string> => {
  if (kind.d.asks !== undefined) return kind.d.asks;
  const fields = Object.values(kind.fields).filter(
    ({ d }) =>
      d.type !== "serial" && d.auto !== true && (d.need_at?.includes(kind.stages[0] ?? "") ?? true),
  );
  if (fields.length <= WHOLE_FORM) return [];
  const needed = fields.filter(
    ({ d, start }) => d.need_at !== undefined || (d.need === true && start === undefined),
  );
  // What a later step asks for isn't known yet.
  const asked = new Set(Object.values(kind.d.moves ?? {}).flatMap((move) => move.asks ?? []));
  const others = fields.filter((one) => !needed.includes(one) && !asked.has(one.name));
  const room = Math.max(SHORT_FORM - needed.length, 0);
  const first = new Set([...needed, ...others.slice(0, room)]);
  return fields.filter((one) => first.has(one)).map((one) => one.name);
};

/** What an add form asks, in its order: what the kind says to ask first, then what it needs. */
const askedFirst = (kind: CKind) => {
  const asks = asksOf(kind);
  const start = kind.stages[0] ?? "";
  const place = (field: CKind["fields"][string]) => {
    const at = asks.indexOf(field.name);
    if (at >= 0) return at;
    // What it belongs to says most of the rest, and other Spaces add theirs at the end.
    return asks.length + (field.d.need ? 0 : field.ty.t === "link" ? 1 : 2);
  };
  return {
    /** The move out of the first stage asks for it then, so an add form doesn't. */
    later: (field: CKind["fields"][string]) =>
      kind.d.asks !== undefined &&
      !asks.includes(field.name) &&
      !field.d.need &&
      Object.values(kind.d.moves ?? {}).some(
        (move) =>
          move.from.includes(start) &&
          move.to !== start &&
          move.asks?.includes(field.name) === true,
      ),
    byPlace: (a: CKind["fields"][string], b: CKind["fields"][string]) => place(a) - place(b),
    waits: (field: CKind["fields"][string]) =>
      asks.length > 0 && !asks.includes(field.name) && !(field.d.need && !field.start),
  };
};

/** Whether a new one is asked for this in sight, not under More, and before anything else. */
export const asksFor = (kind: CKind, name: string) => ({
  inSight: !askedFirst(kind).waits(kind.fields[name]!),
  first: asksOf(kind)[0] === name,
});

/**
 * What the rows a record is made up of need to be there first, or undefined when it says all it has
 * to by itself. A row counts when it can't do without another record or an amount: an order's
 * items, not a task's steps.
 */
const heldBy = ({ c, rights }: Asking, kindName: string): ReadonlyArray<string> | undefined => {
  const rows = Object.values(c.kinds)
    .filter((kind) => kind.part?.to === kindName && rights.may(kind.name, "add"))
    .map((kind) =>
      Object.values(kind.fields).filter(
        (field) =>
          field.d.need === true &&
          field.name !== kind.part?.field &&
          ["link", "links", "money", "num"].includes(field.ty.t),
      ),
    )
    .filter((needs) => needs.length > 0);
  if (rows.length === 0) return undefined;
  return [
    ...new Set(
      rows
        .flat()
        .flatMap(({ ty }) =>
          (ty.t === "link" || ty.t === "links") && ty.to !== ANY && ty.to !== kindName
            ? [ty.to]
            : [],
        ),
    ),
  ];
};

/** What a form of something bought needs to say whether it is paid already. */
const paysOn = (
  { c, rights }: Asking,
  kind: CKind,
  fields: ReadonlyArray<CKind["fields"][string]>,
): AvalonEngineDoable["pays"] => {
  const by = payingOf(c, kind);
  const { day, payer } = kind.d.takes?.bills ?? {};
  const has = (name: string | undefined) => fields.some((field) => field.name === name);
  if (by === undefined || day === undefined || !mayPay(rights, by) || !has(day)) return undefined;
  return {
    day,
    ...(payer !== undefined && has(payer) ? { payer } : {}),
  };
};

type FormField = CKind["fields"][string];
/** The record a form is opened on. */
type About = Pick<RawRow, "id" | "kind"> &
  Partial<Pick<RawRow, "cells" | "currency" | "stage" | "closed">>;

/** What an add form asks this person. What a later step needs is asked by the move that gets there. */
const addFields = ({ rights }: Pick<Asking, "rights">, kind: CKind): ReadonlyArray<FormField> => {
  const first = askedFirst(kind);
  return Object.values(kind.fields)
    .filter(
      (field) =>
        field.d.type !== "serial" &&
        !first.later(field) &&
        answerable(rights, field) &&
        (!field.d.need_at || field.d.need_at.includes(kind.stages[0] ?? "")) &&
        rights.fills(kind.name, "add", field.name),
    )
    .toSorted(first.byPlace);
};
/** The field that points at the record the form is opened on. */
const hereIn = (fields: ReadonlyArray<FormField>, about: Pick<About, "kind"> | undefined) =>
  fields.find(({ ty }) => (ty.t === "link" || ty.t === "links") && ty.to === about?.kind);

/** The record's own link of the same name to the same kind: a deal's client is its project's too. */
const alikeOn = (c: C, field: FormField, about: About | undefined): Raw | undefined => {
  if (about === undefined || field.ty.t !== "link" || field.ty.to === ANY) return undefined;
  const type = typeIn(c.kinds[about.kind]!, field.name);
  return type?.t === "link" && type.to === field.ty.to ? about.cells?.[field.name] : undefined;
};
/** What a form opened on this record could take over from it, as the ids of the records it points at. */
export const pointedAt = (
  asking: Pick<Asking, "c" | "rights">,
  kindName: string,
  about: About,
): ReadonlyArray<string> => {
  const fields = addFields(asking, asking.c.kinds[kindName]!);
  const here = hereIn(fields, about);
  return fields.flatMap((field) => {
    if (field === here || field.ty.t !== "link") return [];
    const told = toldBy(field);
    const id =
      told !== undefined && told.link === here?.name
        ? about.cells?.[told.name]
        : alikeOn(asking.c, field, about);
    return typeof id === "string" && id !== "" ? [id] : [];
  });
};
/** Whether the form starts with the one record there is: only where it asks for it in sight. */
const takesOnly = (kind: CKind, field: FormField, about: About | undefined) =>
  field.ty.t === "link" &&
  field.ty.to !== ANY &&
  (begin(field) === undefined ||
    (about === undefined && field.start !== undefined && linksOf(kind, field.start).length > 0)) &&
  !askedFirst(kind).waits(field);
/** The kinds of which one record alone would be what a form starts with. */
export const onlyWanted = (
  asking: Pick<Asking, "c" | "rights">,
  kindName: string,
  about: About | undefined,
): ReadonlyArray<string> => {
  const kind = asking.c.kinds[kindName]!;
  const fields = addFields(asking, kind);
  const here = hereIn(fields, about);
  return fields.flatMap((field) =>
    field !== here && field.ty.t === "link" && takesOnly(kind, field, about) ? [field.ty.to] : [],
  );
};

/** The record each link of an add form starts with, by the field's name. */
const linksBegun = (
  asking: Asking,
  kind: CKind,
  fields: ReadonlyArray<FormField>,
  about: About | undefined,
): ReadonlyMap<string, About> => {
  const { c, lookup } = asking;
  const here = hereIn(fields, about);
  const begun = new Map<string, About>();
  if (here?.ty.t === "link" && about !== undefined) begun.set(here.name, about);
  const others = fields.filter((field) => field !== here && field.ty.t === "link");
  for (const field of others) {
    const id = beginsAs(asking, field, here?.name, about) ?? alikeOn(c, field, about);
    const row = typeof id === "string" ? lookup.starts?.held.get(id) : undefined;
    if (row !== undefined) begun.set(field.name, row);
  }
  /** It belongs to another client than the form is about, or to one nobody has picked yet. */
  const belongsElsewhere = (field: FormField, row: RawRow, given: ReadonlyMap<string, About>) =>
    others.concat(here ?? []).some((other) => {
      if (other === field || other.ty.t !== "link") return false;
      const type = typeIn(c.kinds[row.kind]!, other.name);
      if (type?.t !== "link" || type.to !== other.ty.to) return false;
      const [its, ours] = [row.cells[other.name] ?? null, given.get(other.name)?.id ?? null];
      return ours === null ? its !== null && other.d.need !== true : its !== ours;
    });
  const sole = new Map<string, About>();
  for (const field of others) {
    if (field.ty.t !== "link" || begun.has(field.name) || !takesOnly(kind, field, about)) continue;
    // This record has one, and it isn't this person's to open: another would be wrong.
    if ((alikeOn(c, field, about) ?? null) !== null) continue;
    const row = lookup.starts?.only.get(field.ty.to);
    if (row === undefined || belongsElsewhere(field, row, new Map([...begun, ...sole]))) continue;
    if (!refusesNew(asking, kind, new Map([...begun, [field.name, row]])))
      sole.set(field.name, row);
  }
  const fixed = [...begun];
  for (const [name, row] of sole) {
    // A bank line is money in or money out. With one of each there is a choice after all.
    const clashes = [...sole].some(
      ([other, its]) =>
        other !== name && refusesNew(asking, kind, new Map([...fixed, [name, row], [other, its]])),
    );
    if (!clashes && !refusesNew(asking, kind, new Map([...begun, [name, row]])))
      begun.set(name, row);
  }
  return begun;
};

/** The choices a kind's own rules turn on, or that make it repeat: never filled in from another record. */
const ruledIn = (c: C, kind: CKind): ReadonlySet<string> =>
  new Set([
    ...[...kind.rules, ...(kind.only.add ?? [])].flatMap(({ node }) =>
      allReads(c, node, kind.name).flatMap(({ steps, name }) => (steps.length === 0 ? [name] : [])),
    ),
    ...(kind.repeat?.every === undefined ? [] : [kind.repeat.every]),
  ]);
/**
 * What is mostly the same each time for one vendor or contact, and the link that says which: what a
 * bill was for and how it was paid, or how somebody was spoken to.
 */
const sameEachTime = (
  { c, rights }: Pick<Asking, "c" | "rights">,
  kind: CKind,
  fields: ReadonlyArray<FormField>,
  begun: ReadonlyMap<string, unknown>,
): { readonly by: string; readonly names: ReadonlySet<string> } | undefined => {
  const { bills, sent_mail: mail } = kind.d.takes ?? {};
  const links = [bills?.from_link, mail?.contact, mail?.about].filter(
    (name) =>
      fields.some((field) => field.name === name && field.ty.t === "link") &&
      rights.reads(kind.name, name!),
  );
  const by = links.find((name) => begun.has(name!)) ?? links.at(-1);
  if (by === undefined) return undefined;
  const ruled = ruledIn(c, kind);
  const names = fields.flatMap((field) =>
    field.ty.t === "choice" &&
    begin(field) === undefined &&
    field.applies === undefined &&
    !ruled.has(field.name) &&
    rights.reads(kind.name, field.name) &&
    (bills !== undefined || field.name === mail?.how)
      ? [field.name]
      : [],
  );
  return names.length === 0 ? undefined : { by, names: new Set(names) };
};
/** Whose newest record this form would start from: the link that says so, and the record it is on. */
export const lastWanted = (
  asking: Asking,
  kindName: string,
  about: About | undefined,
): { readonly field: string; readonly to: string } | undefined => {
  const kind = asking.c.kinds[kindName]!;
  const fields = addFields(asking, kind);
  const begun = linksBegun(asking, kind, fields, about);
  const field = sameEachTime(asking, kind, fields, begun)?.by;
  const to = field === undefined ? undefined : begun.get(field)?.id;
  return field === undefined || to === undefined ? undefined : { field, to };
};

/**
 * The number of days that count while a date is blank, as "if(blank(due), issued + days_to_pay, due)"
 * says, where another record gives it: a client's own terms. The date itself stays blank, as it is
 * counted from the day the record is issued and not from the day it is written.
 */
const termsOf = (
  c: C,
  kind: CKind,
  linked: ReadonlyMap<string, string | undefined>,
): ReadonlySet<string> => {
  const days = new Set<string>();
  for (const { node } of Object.values(kind.values)) {
    if (node.op !== "if" || node.c.op !== "blank" || node.c.a.op !== "field") continue;
    if (node.b.op !== "field" || node.b.name !== node.c.a.name || node.ty.t !== "date") continue;
    for (const { steps, name } of allReads(c, node.a, kind.name))
      if (steps.length === 0 && kind.fields[name]?.ty.t === "num" && linked.get(name) !== undefined)
        days.add(name);
  }
  return days;
};

export const addDoable = (
  asking: Asking,
  kindName: string,
  about?: About,
): AvalonEngineDoable | undefined => {
  const { c, rights } = asking;
  const kind = c.kinds[kindName];
  if (kind === undefined || !rights.may(kindName, "add")) return;
  // Nothing can be added to a record that is closed, or whose step locks its parts.
  if (
    about?.kind === kind.part?.to &&
    (about?.closed || c.kinds[about?.kind ?? ""]?.d.stages?.[about?.stage ?? ""]?.locks)
  )
    return;
  const first = askedFirst(kind);
  const fields = addFields(asking, kind);
  // Someone who can't fill what it needs can't add one, so the button isn't offered.
  const needed = Object.values(kind.fields).filter((field) => field.d.need && !field.start);
  if (needed.some((field) => !fields.includes(field))) return;
  const link = hereIn(fields, about);
  if (link?.ty.t === "link" && about && refusesNew(asking, kind, new Map([[link.name, about]])))
    return;
  // Someone who opens only what names them adds their own, and what they paid is owed to them.
  const own = rights.ownOn(kindName);
  const bills = kind.d.takes?.bills;
  /** Who paid, and that it is owed to them, when that is whoever is asking. */
  const paidByMe = ({ name, ty }: CKind["fields"][string]): Raw =>
    bills?.payer === undefined
      ? null
      : ty.t === "person" && name === bills.payer
        ? asking.me
        : ty.t === "choice" && name === bills.payback
          ? (owedOption(ty.of) ?? null)
          : null;
  const ownStart = (field: CKind["fields"][string]): Raw =>
    bills?.payer !== undefined && own.has(bills.payer) && paidByMe(field) !== null
      ? paidByMe(field)
      : field.ty.t === "person" && own.has(field.name)
        ? asking.me
        : null;
  const ownCell = (field: CKind["fields"][string]) => {
    const cell = cellOf(field.ty, paidByMe(field), null, asking.lookup);
    return cell === null ? {} : { own: cell };
  };
  const begun = linksBegun(asking, kind, fields, about);
  const has = (name: string, detail?: string) =>
    detail === undefined ? begun.has(name) : (begun.get(name)?.cells?.[detail] ?? null) !== null;
  const linked = new Map<string, string | undefined>(
    fields.map((field) => [
      field.name,
      toldBy(field, has)?.link ?? workedBy(rights, kind, field)?.link,
    ]),
  );
  const same = sameEachTime(asking, kind, fields, begun);
  const last =
    same && asking.lookup.starts?.last.get(lastKey(kindName, begun.get(same.by)?.id ?? ""));
  /** What this person chose last time, while it is still there to choose. */
  const lastTime = ({ name, ty }: FormField): Raw => {
    const value = same?.names.has(name) ? last?.cells[name] : undefined;
    return ty.t === "choice" && typeof value === "string" && ty.of.includes(value) ? value : null;
  };
  const beginsWith = (field: FormField): Raw => {
    if (field === link) return field.ty.t === "links" ? [about!.id] : about!.id;
    // What it is told by may be picked already, by this record or as the only one there is.
    const via = linked.get(field.name);
    const by = via === undefined ? undefined : begun.get(via);
    const [from, record] = by === undefined ? [link?.name, about] : [via, by];
    return (
      beginsAs(asking, field, from, record) ??
      begun.get(field.name)?.id ??
      ownStart(field) ??
      worksOutAs(asking, kind, field, from, record) ??
      lastTime(field)
    );
  };
  const terms = termsOf(c, kind, linked);
  const sent = goesAfter(c, kind);
  /** What a payment is for, and the day that went out, when this form already knows which it is. */
  const happened = (): AvalonEngineFormField["happened"] => {
    const first = sent && begun.get(sent.link);
    const day = sent && first?.cells?.[sent.day];
    const drawn = sent === undefined ? [] : drawnFrom(c, kind);
    return {
      counts: true,
      ...(sent === undefined ? {} : { by: sent.link }),
      ...(drawn.length === 0 ? {} : { drawn }),
      ...(first === undefined || typeof day !== "string"
        ? {}
        : { after: { day, title: asking.lookup.titles.get(first.id) ?? "" } }),
    };
  };
  const asks = fields.map((field) => {
    const here = field === link;
    const via =
      linked.get(field.name) ?? (same?.names.has(field.name) === true ? same.by : undefined);
    const from = fields.find((one) => one.name === via && one.ty.t === "link")?.name;
    const begins = beginsWith(field);
    const asked = {
      ...formField(
        asking,
        kindName,
        field.name,
        // Left blank, it starts as the Space says once it is saved.
        field.d.need === true && (field.start === undefined || begins !== null),
        begins,
        about?.currency ?? null,
      ),
      ...(from === undefined ? {} : { from }),
      ...(isHappened(kind, field.name) ? { happened: happened() } : {}),
      ...ownCell(field),
    };
    // Taken over from another record, so it is in sight and not under More.
    const isTaken =
      (begun.has(field.name) &&
        (field.start?.op === "if" || beginsAs(asking, field, link?.name, about) === null)) ||
      (begins !== null && (same?.names.has(field.name) === true || terms.has(field.name)));
    // An amount in the company's own currency says the same again unless the record is in another.
    const isTwice =
      field.ty.t === "money" &&
      field.ty.cur === "home" &&
      kind.cur !== "home" &&
      field.d.need !== true &&
      about?.currency === asking.lookup.home;
    return !here && !isTaken && (isTwice || first.waits(field)) ? { ...asked, more: true } : asked;
  });
  if (kind.cur === "@" && asks.some((field) => field.type._tag === "money")) {
    // With none to start from, an amount typed brings the country question, and choosing it settles
    // this record's too (`settleCurrency`). Without an amount there is nothing to say it of.
    const { home } = asking.lookup;
    const known = home === AVALON_NO_CURRENCY ? [] : [home];
    asks.push({
      name: "currency",
      label: "Currency",
      type: {
        _tag: "choice",
        of: [...new Set([...known, ...OFFERED])].map((id) => ({ id, label: id })),
      },
      need: known.length > 0,
      ...(known.length === 0 ? {} : { start: home }),
      more: true,
    });
  }
  const label = kindWords(kindName, kind.d as never).add;
  const holds = heldBy(asking, kindName);
  const pays = paysOn(asking, kind, fields);
  return {
    id: "add",
    kind: kindName,
    label,
    asks,
    confirm: false,
    ...(holds === undefined ? {} : { holds }),
    ...(pays === undefined ? {} : { pays }),
  };
};

/** Shortest sequence of one-tap moves this person may run from `start` back to each stage in `targets`. */
const backPaths = (
  asking: Asking,
  kind: CKind,
  start: string,
  targets: ReadonlyArray<string>,
): Readonly<Record<string, ReadonlyArray<string>>> => {
  const wanted = new Set(targets.filter((stage) => stage !== start));
  if (wanted.size === 0) return {};
  const allowed = Object.entries(kind.d.moves ?? {}).filter(
    ([id, one]) =>
      asking.rights.may(kind.name, id) &&
      one.tap !== true &&
      one.makes === undefined &&
      (one.asks ?? []).length === 0 &&
      one.to !== start,
  );
  const found: Record<string, ReadonlyArray<string>> = {};
  const seen = new Set<string>([start]);
  // Right after a move, `previous` is the stage it came from, whichever that was.
  const previous = allowed.find(([, one]) => one.to === "previous" && one.from.includes(start));
  if (previous)
    for (const stage of wanted) {
      found[stage] = [previous[0]];
      seen.add(stage);
    }
  const queue: Array<{ readonly at: string; readonly path: ReadonlyArray<string> }> = [
    { at: start, path: [] },
  ];
  for (const current of queue) {
    if (current.path.length >= 4) continue;
    for (const [id, one] of allowed) {
      if (one.to === "previous" || !one.from.includes(current.at) || seen.has(one.to)) continue;
      // Never route an undo path through a finished stage such as void or dropped.
      if (!wanted.has(one.to) && finishes(asking.c, kind, one.to)) continue;
      const path = [...current.path, id];
      seen.add(one.to);
      if (wanted.has(one.to)) found[one.to] = path;
      queue.push({ at: one.to, path });
    }
  }
  return found;
};

/** Whose or what a record is, where its form asks that up front and still lets it be left empty. */
const optionalLinks = ({ rights }: Asking, kind: CKind) =>
  (kind.d.asks ?? []).flatMap((name) => {
    const field = kind.fields[name];
    return field?.ty.t === "link" && !field.d.need && !field.d.part && rights.reads(kind.name, name)
      ? [field]
      : [];
  });

const blanksOf = (
  asking: Asking,
  kind: CKind,
  row: RawRow | undefined,
): Pick<AvalonEngineDoable, "blanks"> => {
  const links = optionalLinks(asking, kind);
  if (links.length === 0) return {};
  if (row === undefined) return { blanks: {} };
  // One of them filled in says whose it is: a receipt is for a payment or for an advance.
  return links.some(({ name }) => (row.cells[name] ?? null) !== null)
    ? {}
    : { blanks: { labels: links.map(({ name }) => partLabel(kind, name)) } };
};

/**
 * What goes with a posted record, for the question before it does: "₹20,000, Orbit Dental Care".
 * The name is whoever the linked record's own page is made out to, as a payment's invoice is, where
 * the record says it, and else what the linked record is called.
 */
const removesOf = (
  { c, lookup }: Asking,
  kind: CKind,
  row: RawRow | undefined,
): Pick<AvalonEngineDoable, "removes"> => {
  const needed = Object.values(kind.fields).filter(({ d }) => d.need === true);
  const amounts = needed.filter(({ ty }) => ty.t === "money");
  const amount = amounts.length === 1 ? amounts[0] : undefined;
  const link = needed.find(({ ty }) => ty.t === "link");
  if (amount === undefined && link === undefined) return {};
  if (row === undefined) return { removes: {} };
  const paid = amount && row.cells[amount.name];
  const to = link && row.cells[link.name];
  const other = link?.ty.t === "link" ? c.kinds[link.ty.to] : undefined;
  const madeOutTo = new Set(
    other && [...printsOf(other.d, other.name).values()].flatMap((print) => print?.to?.name ?? []),
  );
  const named = Object.values(kind.values).find(
    ({ node }) =>
      node.op === "via" &&
      node.link === link?.name &&
      (node.x.op === "value" || node.x.op === "field") &&
      madeOutTo.has(node.x.name),
  );
  const name =
    (named && row.cells[named.name]) || (typeof to === "string" ? lookup.titles.get(to) : null);
  const what = [
    amount?.ty.t === "money" && paid !== null && paid !== undefined
      ? formatMoneyValue(
          amount.ty,
          paid,
          row.currencies?.[amount.name] ?? row.currency,
          lookup.home,
        )
      : null,
    typeof name === "string" ? name : null,
  ].filter((one) => one !== null);
  return what.length === 0 ? {} : { removes: { what: what.join(", ") } };
};

const moveDoable = (
  asking: Asking,
  kind: CKind,
  id: string,
  { row, numbered }: { readonly row?: RawRow; readonly numbered?: boolean } = {},
): AvalonEngineDoable | undefined => {
  const move = kind.d.moves?.[id];
  if (move === undefined || !asking.rights.may(kind.name, id)) return;
  const adds = move.makes?.kind;
  // It would always be refused: what it adds isn't this person's to add.
  if (adds !== undefined && !asking.rights.may(adds, "add")) return;
  const each = kind.makes[id]?.each !== undefined;
  const removes = adds !== undefined && asking.rights.may(adds, "reverse");
  const stays = move.from.every((stage) => stage === move.to);
  const backs = Object.entries(kind.d.moves ?? {}).filter(
    ([other, one]) =>
      (move.to === "previous" || one.from.includes(move.to)) &&
      (one.to === "previous" ? other !== id : move.from.includes(one.to)) &&
      asking.rights.may(kind.name, other),
  );
  const paths =
    (adds === undefined ? move.tap === true : !removes) || move.to === "previous"
      ? {}
      : backPaths(asking, kind, move.to, move.from);
  const direct = Object.entries(paths).flatMap(([stage, path]) =>
    path.length === 1 && path[0] !== undefined ? ([[stage, path[0]]] as const) : [],
  );
  const multi = Object.entries(paths).filter(([, path]) => path.length > 1);
  // What it added can be removed, and the step itself be taken back or taken again. The host takes
  // one for each of many back itself, by a single move.
  const final =
    adds === undefined
      ? backs.length === 0 && multi.length === 0
      : !removes ||
        (!stays &&
          (each
            ? !move.from.every(
                (stage) =>
                  stage === move.to ||
                  paths[stage]?.length === 1 ||
                  backs.some(([, one]) => one.to === stage),
              )
            : backs.length === 0 && multi.length === 0));
  return {
    id,
    kind: kind.name,
    label: labelOf(id, move as { words?: unknown }),
    asks: takenBy(kind, id).map((name) => {
      const field = kind.fields[name];
      const isNeeded = move.asks?.includes(name) === true;
      const start = startsWith(begin(field), asking);
      const asked = formField(asking, kind.name, name, isNeeded, start, null);
      if (name !== goesOutAt(kind, id)) return asked;
      const number = numbered
        ? undefined
        : numberYear(kind, id, asking.today, asking.details, row?.cells);
      return {
        ...asked,
        happened: {
          ...(countsOnceOut(asking.c, kind) ? { counts: true as const } : {}),
          ...(number === undefined ? {} : { number }),
        },
      };
    }),
    confirm: final || (move.tap === true && (adds === undefined || each)),
    ...(final ? { final } : {}),
    ...(final && adds === undefined ? blanksOf(asking, kind, row) : {}),
    ...(move.to === "previous" ? {} : { to: move.to }),
    ...(stays && (move.clears?.length ?? 0) > 0 ? { empties: true } : {}),
    ...(adds === undefined || each || !asking.rights.opens(adds) ? {} : { makes: adds }),
    ...(adds === undefined || !each
      ? {}
      : { adds: { what: kindWords(adds, asking.c.kinds[adds]!.d as never).many.toLowerCase() } }),
    ...(direct.length === 0 ? {} : { back: Object.fromEntries(direct) }),
    ...(multi.length === 0 ? {} : { backSteps: Object.fromEntries(multi) }),
  };
};

/** Everything but adding: the moves in the order given, then steps forward, then steps back. */
export const recordDoables = (
  asking: Asking,
  kindName: string,
  options: {
    readonly first?: ReadonlyArray<string>;
    readonly edits: ReadonlyArray<string>;
    readonly row?: RawRow;
    /** For several at once: none of them gets a number any more. */
    readonly numbered?: boolean;
    /** For the record's own page: removing one is offered there, and in a list only for an entry in a ledger. */
    readonly own?: boolean;
  },
): ReadonlyArray<AvalonEngineDoable> => {
  const { c, rights } = asking;
  const kind = c.kinds[kindName]!;
  const one = kindWords(kindName, kind.d as never).one.toLowerCase();
  const stages = Object.keys(kind.d.stages ?? {});
  const at = stages.indexOf(options.row?.stage ?? "");
  const goesBack = (move: string) =>
    kind.d.moves![move]!.to === "previous" || stages.indexOf(kind.d.moves![move]!.to) < at;
  const written = Object.keys(kind.d.moves ?? {});
  const moves = [
    ...new Set([
      ...(options.first ?? []),
      ...written.filter((move) => !goesBack(move)),
      ...written.filter(goesBack),
    ]),
  ];
  const can = moves.flatMap((move) => moveDoable(asking, kind, move, options) ?? []);
  const { waits } = askedFirst(kind);
  const edits = options.edits.filter(
    (name) =>
      changeable(kind, name) &&
      rights.fills(kindName, "edit", name, options.row) &&
      answerable(rights, kind.fields[name]!),
  );
  if (edits.length > 0)
    can.push({
      id: "edit",
      kind: kindName,
      label: `Edit ${one}`,
      asks: edits.map((name) => {
        const field = kind.fields[name]!;
        const asked = formField(
          asking,
          kindName,
          name,
          field.d.need ?? false,
          options.row?.cells[name],
          options.row?.currency ?? null,
        );
        const from = workedBy(rights, kind, field)?.link;
        return {
          ...asked,
          ...(from !== undefined && edits.includes(from) ? { from } : {}),
          ...(waits(field) ? { more: true } : {}),
        };
      }),
      confirm: false,
    });
  if ((kind.d.posted || options.own) && rights.may(kindName, "reverse"))
    can.push({
      id: "reverse",
      kind: kindName,
      label: `Remove ${one}`,
      asks: [],
      confirm: true,
      final: true,
      ...(kind.d.posted ? removesOf(asking, kind, options.row) : {}),
    });
  return can;
};

/** Which of these fit this record now, for this person. */
export const fitting = (
  c: C,
  rights: Rights,
  row: RawRow,
  can: ReadonlyArray<AvalonEngineDoable>,
  asker: { readonly me: string; readonly now: string },
  locked = false,
): ReadonlyArray<string> => {
  const kind = c.kinds[row.kind]!;
  return can.flatMap(({ id, kind: of }) => {
    if (of !== row.kind || id === "add" || !rights.mayWith(row, id)) return [];
    if (row.closed?.some((at) => !kind.closings[at]?.still.has(id))) return [];
    if (id === "reverse" && kind.d.posted) return [id];
    if (id === "edit" || (id === "reverse" && !kind.d.posted))
      return locked || (row.stage !== null && kind.d.stages?.[row.stage]?.locks) ? [] : [id];
    // A role that isn't shown the stage may still take the step: the act itself answers.
    return (row.stage === null || kind.d.moves?.[id]?.from.includes(row.stage)) &&
      !refusedNow(c, rights, kind, id, row, asker)
      ? [id]
      : [];
  });
};
/**
 * Whether a move's own `only_if` or the kind's rules already say no, from what they are shown. A
 * worked out value counts when nothing of it is hidden and the move changes nothing it goes by.
 */
const refusedNow = (
  c: C,
  rights: Rights,
  kind: CKind,
  move: string,
  row: RawRow,
  { me, now }: { readonly me: string; readonly now: string },
): boolean => {
  const { to, asks = [], clears = [] } = kind.d.moves![move]!;
  const sets = new Set((kind.sets[move] ?? []).map((one) => one.name));
  const told = (name: string, after: boolean) =>
    name === "today" ||
    (name === "stage"
      ? to !== "previous"
      : name in row.cells &&
        name in kind.fields &&
        !asks.includes(name) &&
        (!after || !(sets.has(name) || clears.includes(name))));
  const stays = (name: string) => {
    const value = kind.values[name];
    return (
      value !== undefined &&
      name in row.cells &&
      rights.whole(kind.name, name) &&
      !allReads(c, value.node, kind.name).some(
        (read) =>
          read.kind === kind.name &&
          (asks.includes(read.name) || (read.name === "stage" && to !== row.stage)),
      )
    );
  };
  const rec = {
    ...plainRecord(row.id, kind.name, to),
    cur: row.currency ?? "",
    f: amountsIn(kind, row.cells),
  };
  const day = { ...empty(c, now.slice(0, 10)), now };
  const at = cx(c, day, me);
  const shown = cx(c, day, me);
  standOn(shown, kind, rec);
  const blocked = (node: Node, after: boolean) => {
    const reads = allReads(c, node, kind.name);
    if (after && !reads.some((read) => read.name === "stage" && !read.steps.length)) return false;
    if (asksCompany(node)) return false;
    if (reads.every((read) => !read.steps.length && told(read.name, after)))
      return run(at, node, rec) === false;
    return (
      !after &&
      directReads(c, node, kind.name).every(
        (read) => !read.steps.length && (told(read.name, after) || stays(read.name)),
      ) &&
      run(shown, node, rec) === false
    );
  };
  return (
    (kind.only[move] ?? []).some(({ node }) => blocked(node, false)) ||
    kind.rules.some(({ node }) => blocked(node, true))
  );
};

/**
 * Whether a kind's own rules refuse any record that links to these, whatever else is filled in, from
 * what is shown of them alone: money can't be recorded on a draft, nor a receipt be for two things.
 */
const refusesNew = (
  { c, me, today, now }: Asking,
  kind: CKind,
  links: ReadonlyMap<string, About>,
): boolean => {
  const told = ({ steps: [step, ...further], name }: Read) => {
    if (step === undefined) return links.has(name);
    const row = "up" in step && further.length === 0 ? links.get(step.up) : undefined;
    if (row === undefined) return false;
    return name === "stage"
      ? row.stage != null
      : name in (row.cells ?? {}) && name in c.kinds[row.kind]!.fields;
  };
  const by = { ...empty(c, today).by };
  for (const row of new Map([...links.values()].map((one) => [one.id, one])).values())
    by[row.kind] = [
      ...by[row.kind]!,
      {
        ...plainRecord(row.id, row.kind, row.stage ?? ""),
        cur: row.currency ?? "",
        f: amountsIn(c.kinds[row.kind]!, row.cells ?? {}),
      },
    ];
  const at = cx(c, { ...empty(c, today), ...(now && { now }), by }, me);
  const added = {
    ...plainRecord(`${kind.name}:0`, kind.name, ""),
    f: Object.fromEntries([...links].map(([name, row]) => [name, row.id])),
  };
  return kind.rules.some(
    ({ node }) =>
      allReads(c, node, kind.name).every(told) &&
      !asksCompany(node) &&
      run(at, node, added) === false,
  );
};

const readsCompany = (one: Node) => one.op === "company" || restsOn(one);
/** The books' own currency and the company's details aren't on a row, so nothing is guessed from them. */
const asksCompany = (node: Node) => {
  let found = false;
  walk(node, (one) => {
    found ||= readsCompany(one) || (one.op === "currency" && one.cur !== "@");
  });
  return found;
};
/** Cells as formulas read them: an amount kept beside its one currency is a number again. */
const amountsIn = (kind: CKind, cells: RawRow["cells"]): Record<string, Raw> =>
  Object.fromEntries(
    Object.entries(cells).map(([name, value]) => {
      const ty = typeIn(kind, name);
      const beside = typeof value === "object" && value !== null && !Array.isArray(value);
      return ty?.t === "money" && ty.cur !== "each" && beside
        ? [name, Object.values(value)[0] ?? 0]
        : [name, value];
    }),
  );
const plainRecord = (id: string, kind: string, stage: string): Rec => ({
  id,
  kind,
  stage,
  rev: 1,
  cur: "",
  f: {},
  by: "",
  at: "2000-01-01T00:00",
  changed: "2000-01-01T00:00",
  since: "2000-01-01T00:00",
});
export const stageOnly = (c: C, kind: CKind, node: Node) =>
  allReads(c, node, kind.name).every((read) => read.name === "stage" && read.steps.length === 0);
export const atStage = (c: C, kind: CKind, node: Node, stage: string) => {
  return run(cx(c, empty(c, "2000-01-01")), node, plainRecord(`${kind.name}:0`, kind.name, stage));
};
export const finishes = (c: C, kind: CKind, stage: string) =>
  kind.done !== undefined &&
  stageOnly(c, kind, kind.done) &&
  atStage(c, kind, kind.done, stage) === true;

/** True when every stage this list can hold is a finished one, so it is history. */
export const isPast = (c: C, list: CList) => {
  const kind = c.kinds[list.kind]!;
  if (list.where === undefined || kind.stages.length === 0) return false;
  const held = kind.stages.filter((stage) => atStage(c, kind, list.where!, stage) !== false);
  return held.length > 0 && held.every((stage) => finishes(c, kind, stage));
};
export const mentionsMe = (node: Node | undefined) => {
  let found = false;
  if (node) walk(node, (one) => (found ||= one.op === "me"));
  return found;
};

/** The field or value a formula simply names, when that is all it is. */
export const nameOf = (node: Node | undefined) =>
  node?.op === "field" || node?.op === "value" ? node.name : undefined;

/** The record's own amount a rule holds to nothing: never one inside a sum or through a link. */
export const heldToNothing = (
  rule: Node | undefined,
): ReadonlyArray<Node & { op: "field" | "value" }> => {
  switch (rule?.op) {
    case "and":
    case "or":
      return [...heldToNothing(rule.a), ...heldToNothing(rule.b)];
    case "not":
      return heldToNothing(rule.a);
    case "cmp": {
      const isNothing = (one: Node) => one.op === "lit" && one.v === 0;
      const left = isNothing(rule.b) ? rule.a : isNothing(rule.a) ? rule.b : undefined;
      if (left?.op !== "value" && left?.op !== "field") return [];
      return left.ty.t === "money" && left.ty.cur !== "each" ? [left] : [];
    }
    default:
      return [];
  }
};

/** Reads other records, so it moves as they are added: a discount off a price never does. */
const countsOthers = (c: C, kind: CKind, node: Node) =>
  allReads(c, node, kind.name).some((read) => read.steps.some((step) => "down" in step));

const levelOf = (c: C, kind: CKind) => {
  for (const value of Object.values(kind.values)) {
    const node = value.node;
    if (node.op !== "bin" || node.o !== "-" || node.a.op !== "field") continue;
    if (node.ty.t !== "num" && node.ty.t !== "money") continue;
    if (!countsOthers(c, kind, node.b)) continue;
    const of = node.a.name;
    const part = "name" in node.b ? node.b.name : undefined;
    const bounded = kind.rules.some((rule) => {
      const names = new Set<string>();
      walk(rule.node, (one) => {
        if (one.op === "field" || one.op === "value") names.add(one.name);
      });
      return names.has(value.name) || (names.has(of) && part !== undefined && names.has(part));
    });
    if (bounded) return { left: value.name, of };
  }
  return undefined;
};

/** The day that makes something late, where what is marked late turns on one day of its own. */
const lateBy = (kind: CKind, { late, node }: CKind["values"][string]): string | undefined => {
  if (late === undefined) return undefined;
  const days = new Set<string>();
  walk(node, (one) => {
    if (one.op === "field" && kind.fields[one.name]?.ty.t === "date") days.add(one.name);
  });
  return days.size === 1 ? [...days][0] : undefined;
};

/**
 * What decides how a kind is drawn. A fact resting on something this person can't see is left out.
 * With one record's `answer`, its days are those of what it waits for now.
 */
/** The days of its own a formula stands on, however many values lie between. */
const ownDays = (c: C, kind: CKind, node: Node) =>
  allReads(c, node, kind.name)
    .filter((read) => read.steps.length === 0 && typeIn(kind, read.name)?.t === "date")
    .map((read) => read.name);

/** What marks it late without standing on the day it is due: "Service overdue" beside a sign-off. */
const lateApartOf = (c: C, kind: CKind, due: string): ReadonlyArray<string> => {
  const worked = kind.values[due];
  const days = new Set([due, ...(worked === undefined ? [] : ownDays(c, kind, worked.node))]);
  return Object.values(kind.values).flatMap(({ late, name, node }) =>
    late === undefined || ownDays(c, kind, node).some((day) => days.has(day)) ? [] : [name],
  );
};

/** What a late one is called, where one word says so whatever made it late. */
const lateWord = (kind: CKind, reads: (name: string) => boolean): string | undefined => {
  const mark = Object.values(kind.values).find(
    ({ late, name, node }) => late !== undefined && node.ty.t === "choice" && reads(name),
  );
  if (mark?.late === undefined) return undefined;
  if (mark.late === true) return partLabel(kind, mark.name);
  const [only, another] = mark.late;
  return another === undefined && only !== undefined ? optionLabel(only, undefined) : undefined;
};
/** The field that says who, also where someone else stands in while it is blank. */
const keeperOf = (node: Node | undefined): string | undefined =>
  node?.op === "field"
    ? node.name
    : node?.op === "if" && node.c.op === "blank" && node.b.op === "field"
      ? node.b.name
      : undefined;
export const factsOf = (
  c: C,
  rights: Rights,
  kindName: string,
  answer?: (node: Node) => Raw | undefined,
): AvalonEngineFacts => {
  const kind = c.kinds[kindName]!;
  const reads = (name: string) => rights.reads(kindName, name);
  const { tick } = kind.d;
  const isMove = tick !== undefined && kind.d.moves?.[tick] !== undefined;
  const level = levelOf(c, kind);
  const due = [
    ...kind.waits.map((wait) =>
      wait.while !== undefined && answer?.(wait.while) === false ? undefined : nameOf(wait.until),
    ),
    ...Object.values(kind.values).map((value) => lateBy(kind, value)),
  ].find((name) => name !== undefined && reads(name));
  const apart = due === undefined ? [] : lateApartOf(c, kind, due).filter(reads);
  const late = lateWord(kind, reads);
  // Only a record's own page can say which of its waits is on.
  const who =
    answer &&
    kind.waits
      .filter((wait) => wait.while === undefined || answer(wait.while) === true)
      .map((wait) => keeperOf(wait.who))
      .find((name) => name !== undefined && reads(name));
  return {
    ...(kind.d.posted ? { posted: true } : {}),
    ...(tick !== undefined && isMove && reads("stage") ? { tick } : {}),
    ...(tick !== undefined && !isMove && reads(tick) ? { check: tick } : {}),
    ...(level && reads(level.left) && reads(level.of) ? { level } : {}),
    ...(due === undefined ? {} : { due }),
    ...(who === undefined ? {} : { who, whoSays: partLabel(kind, who) }),
    ...(late === undefined ? {} : { late }),
    ...(apart.length === 0 ? {} : { lateApart: apart }),
  };
};
export const factCells = (facts: AvalonEngineFacts) => [
  ...(facts.level ? [facts.level.left, facts.level.of] : []),
  ...(facts.due === undefined ? [] : [facts.due]),
  ...(facts.who === undefined ? [] : [facts.who]),
];

/**
 * Whether this can be worked out from the cells this person was given. A value that isn't among
 * them is followed down to the fields it reads, so nothing hidden is ever answered from.
 */
const knownFrom = (c: C, row: RawRow, node: Node): boolean => {
  let known = true;
  walk(node, (one) => {
    if (one.op === "agg" || one.op === "via" || readsCompany(one)) known = false;
    if (one.op === "currency" && one.cur !== "@") known = false;
    if (one.op === "stage" && row.stage === null) known = false;
    if ((one.op === "field" || one.op === "fact") && row.cells[one.name] === undefined)
      known = false;
    if (one.op === "value" && row.cells[one.name] === undefined)
      known &&= knownFrom(c, row, c.kinds[one.kind]!.values[one.name]!.node);
  });
  return known;
};
/** Takes a record's worked out values as they were shown: what they count isn't here to count again. */
const standOn = (at: ReturnType<typeof cx>, kind: CKind, record: Rec) => {
  const worked: Array<Raw> = [];
  for (const value of Object.values(kind.values)) {
    const cell = record.f[value.name];
    if (cell !== undefined) worked[value.i] = cell;
  }
  at.memo.set(record, worked);
};
/** Works formulas out over only the cells this person was given; undefined when those aren't enough. */
export const answering = (c: C, row: RawRow, me: string, now: string) => {
  const cells = amountsIn(c.kinds[row.kind]!, row.cells);
  const record: Rec = {
    ...plainRecord(row.id, row.kind, row.stage ?? ""),
    cur: row.currency ?? "",
    f: cells,
    by: String(cells.added_by ?? ""),
    at: String(cells.added_at ?? ""),
    changed: String(cells.changed_at ?? ""),
    since: String(cells.stage_since ?? ""),
  };
  const at = cx(c, { ...empty(c, now.slice(0, 10)), now }, me);
  standOn(at, c.kinds[row.kind]!, record);
  return (node: Node) => (knownFrom(c, row, node) ? run(at, node, record) : undefined);
};
export const standing = (
  c: C,
  row: RawRow,
  me: string,
  now: string,
): { readonly done?: boolean; readonly late?: boolean } => {
  const kind = c.kinds[row.kind]!;
  if (kind.done === undefined) return {};
  const answer = answering(c, row, me, now);
  const finished = answer(kind.done);
  if (finished === undefined) return {};
  const done = finished === true;
  const marks = Object.values(kind.values).filter(
    (value) => value.late !== undefined && row.cells[value.name] !== undefined,
  );
  // A definition that says when it is late counts by that, so a passed day can't say otherwise.
  const timed = marks.some(({ node }) =>
    allReads(c, node, kind.name).some(
      (read) => read.steps.length === 0 && typeIn(kind, read.name)?.t === "date",
    ),
  );
  const late =
    !done &&
    (marks.some((value) => saysLate(value.late, row.cells[value.name]!)) ||
      (!timed &&
        kind.waits.some((wait) => {
          if (wait.until === undefined) return false;
          if (wait.while !== undefined && answer(wait.while) !== true) return false;
          const due = answer(wait.until);
          return typeof due === "string" && due < now.slice(0, due.length);
        })));
  return { done, ...(late ? { late } : {}) };
};
/** The day a late record was due, where that is what makes it late: what its days are counted from. */
export const lateSince = (c: C, row: RawRow, me: string, now: string): string | undefined => {
  const kind = c.kinds[row.kind]!;
  const answer = answering(c, row, me, now);
  for (const wait of kind.waits) {
    if (wait.until === undefined) continue;
    if (wait.while !== undefined && answer(wait.while) !== true) continue;
    const due = answer(wait.until);
    if (typeof due !== "string" || due >= now.slice(0, due.length)) continue;
    const apart = new Set(lateApartOf(c, kind, nameOf(wait.until) ?? ""));
    const marks = Object.values(kind.values).filter(
      (value) =>
        value.late !== undefined &&
        row.cells[value.name] !== undefined &&
        saysLate(value.late, row.cells[value.name]!),
    );
    return marks.length > 0 && marks.every((value) => apart.has(value.name)) ? undefined : due;
  }
  return undefined;
};
