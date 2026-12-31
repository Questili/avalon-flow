// lang.ts: formulas become ONE typed tree. The in-memory reader (engine.ts) and the SQL writer (sql.ts) both walk it.
// It knows records, links, stages, posting, dates and currencies as types. It knows no business.
import { readAutomations, type Automation, type AutomationDef } from "./automations.ts";
import { combine } from "./company.ts";
import {
  COMPANY_DETAIL_TYPES,
  DATED_COMPANY_DETAILS,
  type CompanyDetailName,
} from "./companyDetails.ts";
import { print } from "./formula.ts";
import { blankHint, near, parse, Problem, type Plain } from "./parse.ts";
import { FIGURE_PERIODS, isFigurePeriod } from "./periods.ts";
import { checkPrints, printsOf, type PrintDef } from "./prints/words.ts";
import { closesProblems, closingsOf } from "./closes.ts";
import { isInterval } from "./repeatDate.ts";
import { isCounted, patternOf } from "./serials.ts";
import { shapeProblems } from "./shape.ts";
import { takesProblems } from "./takes.ts";
import { TEXT_SHAPES } from "./textShapes.ts";
import { waitProblems } from "./waits/rules.ts";

export { Problem } from "./parse.ts";

export type T =
  | { t: "num"; unit?: string | undefined; zero?: boolean; places?: number }
  | { t: "money"; cur: string; places?: number }
  | { t: "date"; time: boolean }
  | { t: "choice"; of: string[] }
  | { t: "text" }
  | { t: "person" }
  | { t: "people" }
  | { t: "texts" }
  | { t: "link"; to: string }
  | { t: "links"; to: string }
  | { t: "file" }
  | { t: "files" }
  | { t: "bool" };
// `places` is how many decimals a number keeps, and how many a money formula has gained past the smallest unit; none is 0.
// A money type's currency: "home"; "@" this record's own; "@a.b" that of the record reached by those links; "each" a list, one amount per currency.
export type Node = { ty: T } & (
  | { op: "lit"; v: string | number }
  | { op: "today" }
  | { op: "now" }
  | { op: "me" }
  | { op: "company"; name: CompanyDetailName }
  | { op: "stage"; kind: string }
  | { op: "currency"; kind: string; cur: string }
  | { op: "fact"; kind: string; name: FactName }
  | { op: "field"; kind: string; name: string }
  | { op: "value"; kind: string; name: string }
  | { op: "via"; link: string; to: string; x: Node }
  | { op: "this"; kind: string; x: Node }
  | { op: "group"; which: "item" | "by" | "alsoBy"; name: string }
  | { op: "bin"; o: "+" | "-" | "*" | "/"; a: Node; b: Node }
  | { op: "cmp"; o: "=" | "!=" | "<" | "<=" | ">" | ">="; day: boolean; a: Node; b: Node }
  | { op: "in"; not: boolean; a: Node; of: string[] }
  | { op: "has"; a: Node; b: Node }
  | { op: "and" | "or"; a: Node; b: Node }
  | { op: "not"; a: Node }
  | { op: "if"; c: Node; a: Node; b: Node }
  | { op: "round"; a: Node }
  | { op: "blank"; a: Node }
  | { op: "state_of" | "days_in"; a: Node }
  | {
      op: "days" | "workdays" | "add_workdays" | "workhours" | "add_workhours";
      a: Node;
      b: Node;
    }
  | {
      op: "agg";
      fn: "sum" | "count" | "earliest" | "latest" | "first" | "last";
      kind: string;
      link?: string | undefined;
      item?: Node | undefined;
      on?: Node | undefined;
      from?: Node | undefined;
      to?: Node | undefined;
      where?: Node | undefined;
      by?: Node | undefined;
      alsoBy?: Node;
      each?: Node | undefined;
    }
);
/** What the app keeps about every record, readable like a field unless the kind has a field of that name. */
export type FactName = "added_by" | "added_at" | "changed_at" | "stage_since";
export type Step = { up: string; to: string } | { down: string; link: string } | { all: string };
export type Read = { steps: Step[]; kind: string; name: string };

/** One label, or one for each language. */
export type Words = string | Record<string, string>;
/** A test and what is said when it fails. `tell` says it to everyone it stops, also over what they can't open. */
export type OnlyIf = { say: string; is: string; tell?: boolean };
/**
 * What a record shuts while it is at a stage: every record of these kinds that links to it, or whose day
 * falls within its own. None is added, changed, moved or removed, so what it adds up stays as it was.
 */
export type ClosesDef = {
  /** Each kind, and the day or the link on it that says which are shut. */
  of: Record<string, string>;
  from?: string;
  /** The last day, itself included. */
  to?: string;
  say: string;
  tell?: boolean;
  /** Moves those records may still make. */
  still?: Record<string, string[]>;
  /** Values of its own that may go on changing. */
  live?: string[];
};
export type WaitDef = {
  on: string;
  by?: string;
  /** From this day it is asked, and told of once in the words of `say`. It is a question: never due, never late. */
  ask_on?: string;
  while?: string;
  say?: string;
};
export type FieldDef = {
  type: string;
  words?: Words;
  /** How text is meant: a phone number to call, an address to open. */
  as?: string;
  /** Text of more than a line. */
  long?: boolean;
  /** Decimals a number keeps. */
  places?: number;
  need?: boolean;
  /** Steps a record can't be at while this is empty. */
  need_at?: string[];
  /** Filled by its start, a move or the app. No form asks for it. */
  auto?: boolean;
  /** Shown on confirmation cards and in History even though it is auto-filled. */
  tell?: boolean;
  /** The field this person was the last to change. The app writes it, however that field changed. */
  who_set?: string;
  /** What an agent writes in this field waits for a person's tap. */
  tap?: boolean;
  start?: string;
  /** What a form offers to begin with. Only the form uses it, from what its reader can open. */
  suggest?: string;
  of?: string[];
  to?: string;
  part?: boolean;
  many?: boolean;
  /** A person field that takes an agent too. */
  agents?: boolean;
  time?: boolean;
  unit?: string;
  signed?: boolean;
  lasts?: string;
  /** The date that ends the stay this one starts, itself included. */
  until?: string;
  /** The choices of another field, or a yes or no of the company's, it goes with. Pages leave it out for others; nothing refuses it. */
  applies?: Record<string, string[]>;
  currency?: string;
  pattern?: string;
  at?: string;
  /** The print of this record this file keeps, saved each time it is printed. */
  print?: string;
};
/** Settings that only some types of field read. On another they would be kept and do nothing. */
const ONLY_ON: Partial<Record<keyof FieldDef, ReadonlyArray<string>>> = {
  pattern: ["serial"],
  at: ["serial"],
  of: ["choice"],
  to: ["link"],
  part: ["link"],
  unit: ["number"],
  places: ["number"],
  signed: ["number", "money"],
  currency: ["money"],
  time: ["date"],
  lasts: ["date"],
  until: ["date"],
  agents: ["person"],
  who_set: ["person"],
  as: ["text"],
  long: ["text"],
  print: ["file"],
};
export type MakesDef = {
  kind: string;
  link?: string;
  once?: boolean;
  with?: Record<string, string>;
  /** One for each record of a kind, named in this field of what is made: `{ student: students }`. */
  each?: Record<string, string>;
  /** Which of those get one. */
  where?: string;
  parts?: { from: string; to: string; where?: string; with: Record<string, string> };
};
/** A formula, or one with its name, what its answer is counted in and when that answer means late. */
export type Worked =
  | string
  | {
      readonly is: string;
      readonly unit?: string;
      readonly words?: Words;
      readonly late?: boolean | ReadonlyArray<string>;
    };
export type Late = true | ReadonlyArray<string>;
export const formulaOf = (worked: Worked) => (typeof worked === "object" ? worked.is : worked);
export type KindDef = {
  /** What a record is called after: a field or value, or two in a list, as a product and its branch. */
  title?: string | string[];
  words?: Record<string, Words>;
  /** Asked once when a record is added, never again, so it may read today. */
  only_if?: OnlyIf | Record<string, OnlyIf>;
  /** Hidden from anyone who can't open what these links point at. */
  follows?: string | string[];
  posted?: boolean;
  currency?: string;
  fields: Record<string, FieldDef>;
  /**
   * `always` is so for as long as a record is at the stage, whatever changes anywhere. A stage `like`
   * another counts as that one wherever a formula names it, in any Space.
   */
  stages?: Record<
    string,
    {
      locks?: boolean;
      like?: string;
      always?: OnlyIf | Record<string, OnlyIf>;
      closes?: ClosesDef;
    }
  >;
  moves?: Record<
    string,
    {
      from: string[];
      to: string;
      asks?: string[];
      /** Fields the move's form shows and takes, and does without. */
      offers?: string[];
      /** Fields cleared (set to blank) when this move runs. */
      clears?: string[];
      /** What the move fills in by itself. */
      sets?: Record<string, string>;
      /** A record this move creates from the current one, optionally copying its parts. */
      makes?: MakesDef;
      tap?: boolean;
      /** What makes it by itself: `sent`, or its pull request `merged`, `closed` or `review_asked`. */
      on?: string;
      words?: Words;
      only_if?: OnlyIf | Record<string, OnlyIf>;
    }
  >;
  /** What a new one's form asks first. The rest wait under More. */
  asks?: string[];
  /** The one tap a list offers beside each record: a move that finishes it, or a yes or no to tick. */
  tick?: string;
  values?: Record<string, Worked>;
  rules?: Record<string, OnlyIf>;
  unique?:
    | string[]
    | {
        fields: string[];
        where?: string;
        say?: string;
        tell?: boolean;
        takes_over?: Record<string, string>;
      };
  same?: string[] | { fields: string[]; where?: string; say?: string };
  /** No two that share all of `by` overlap, or no two that share any one of `each`. */
  apart?: {
    by?: string[];
    each?: string[];
    from: string;
    to: string;
    where?: string;
    say?: string;
    tell?: boolean;
  };
  done?: string;
  waits?: WaitDef | Record<string, WaitDef>;
  repeats?: RepeatDef;
  /** Its printed pages by name: just names, or what each one holds. */
  prints?: string[] | Record<string, PrintDef | null>;
  takes?: Record<string, Record<string, string>>;
};
export type Grant = {
  see: string;
  show?: string | string[];
  /** Beside a list of what is shown: what is left out of it on purpose. It changes nothing by itself. */
  hides?: string[];
  /** Values worked out over every record, not only those this role opens. Shown too. */
  in_full?: string[];
  /** Fields this role is shown and never sets, whatever else it may do. */
  fixed?: string[];
  do?: string[];
};
/** The word beside the kinds of a role for the other roles whoever holds it holds too. */
const ALSO = "also";
export const alsoIn = (def: Pick<Def, "roles">, role: string): ReadonlyArray<string> => {
  const also: unknown = def.roles?.[role]?.[ALSO];
  return Array.isArray(also) ? also : [];
};
/** A role's own grants, without what else is written beside them. */
export const grantsIn = (
  def: Pick<Def, "roles">,
  role: string,
): ReadonlyArray<[string, Grant | Grant[]]> =>
  Object.entries(def.roles?.[role] ?? {}).filter(([kind]) => kind !== ALSO);
const MOST_LEAD = 3;
/** One block of a screen: a list, some figures, some buttons or a record's own fields. */
export type Block = {
  figures?: string[];
  buttons?: string[];
  record?: string[];
  /** What a record's page leads with, under its name: up to three out of `record`. */
  lead?: string[];
  list?: string;
  where?: string;
  show?: string[];
  as?: string[];
  by?: string;
  on?: string;
  /** A field or value; "-paid_on" puts the newest first. */
  sort?: string;
  total?: string;
};
export type Def = {
  space: string;
  name: string;
  /** One of `AVALON_ENGINE_ICONS`. */
  icon?: string;
  /** Other Spaces kept in this one's place, in tab order. Each stays a whole Space of its own. */
  holds?: string[];
  /** Other Spaces' kinds this one reads, and the fields and values it adds to them. */
  uses?: Record<
    string,
    { fields?: Record<string, FieldDef>; values?: Record<string, Worked> } | null
  >;
  kinds: Record<string, KindDef>;
  figures?: Record<string, Worked>;
  /**
   * What each role sees and does, by kind. A list opens some records one way and others another, as
   * one's own with more of them shown. Beside the kinds may stand `also`: read it with `alsoIn`.
   */
  roles?: Record<string, Record<string, Grant | Grant[]>>;
  screens?: Record<string, Record<string, unknown> | null>;
  /** What it does by itself, as whoever published it. */
  automations?: Record<string, AutomationDef>;
  examples?: {
    say: string;
    today: string;
    me?: string;
    /** What each of them holds here: a role of this Space, `space/role` of another, or `owner`. */
    people?: Record<string, string | string[]>;
    company?: Record<string, unknown>;
    steps: Record<string, any>[];
  }[];
};

/** What someone taking a step may fill in along with it. */
export const takenBy = (k: { readonly d: KindDef }, move: string): ReadonlyArray<string> => {
  const { asks = [], offers = [] } = k.d.moves?.[move] ?? {};
  return offers.length === 0 ? asks : [...asks, ...offers];
};

/** `from` is the Space that added it to another Space's kind. */
export type Field = {
  name: string;
  ty: T;
  d: FieldDef;
  start?: Node;
  suggest?: Node;
  /** The date field that ends the stay this one starts. */
  until?: string;
  /** The choices of other fields it goes with, all of them to hold. */
  applies?: ReadonlyArray<{ readonly field: string; readonly is: ReadonlyArray<string> }>;
  /** The company details it goes with: a company with others never meets it. */
  only?: ReadonlyArray<{ readonly detail: CompanyDetailName; readonly is: ReadonlyArray<string> }>;
  from?: string;
};
/** The fields that say who last changed one of these. */
export const whoSet = (k: CKind, names: Iterable<string>): string[] => {
  const those = Object.values(k.fields).filter((f) => f.d.who_set !== undefined);
  if (!those.length) return [];
  const set = new Set(names);
  return those.filter((f) => set.has(f.d.who_set!)).map((f) => f.name);
};
/** The links of its own record a formula goes through, also by the values it names. */
export const linksOf = (k: CKind, n: Node): string[] => {
  if (n.op === "via") return [n.link];
  if (n.op === "agg") return [n.from, n.to].flatMap((x) => (x ? linksOf(k, x) : []));
  if (n.op === "value") return linksOf(k, k.values[n.name]!.node);
  return inside(n).flatMap((m) => linksOf(k, m));
};
/** What a field was taken from where links of its record lead, and whether a new record has it already. */
export type Taken = {
  readonly name: string;
  readonly node: Node;
  readonly links: ReadonlySet<string>;
  readonly isStart: boolean;
};
const takenOf = new WeakMap<CKind, ReadonlyArray<Taken>>();
/** Fields only the app fills in through a link, always by the same formula. */
export const takenThrough = (k: CKind): ReadonlyArray<Taken> => {
  let had = takenOf.get(k);
  if (!had) {
    had = Object.values(k.fields).flatMap((f): Taken[] => {
      if (!f.d.auto) return [];
      const steps = Object.values(k.sets).flat();
      const all = [f.start, ...steps.flatMap((one) => (one.name === f.name ? [one.node] : []))];
      const [node, ...more] = all.flatMap((one) => one ?? []);
      if (!node || more.some((one) => JSON.stringify(one) !== JSON.stringify(node))) return [];
      const links = new Set(linksOf(k, node));
      return links.size ? [{ name: f.name, node, links, isStart: !!f.start }] : [];
    });
    takenOf.set(k, had);
  }
  return had;
};
/**
 * What the app took from where a link leads, such as a rate, stays as it was then whatever happens
 * there. When the link itself is changed it was another's, so it is taken again.
 */
export const takenAgain = (k: CKind, changed: Iterable<string>): ReadonlyArray<Taken> => {
  const names = new Set(changed);
  return takenThrough(k).filter(
    (one) => !names.has(one.name) && [...one.links].some((link) => names.has(link)),
  );
};
export type Wait = {
  name: string;
  on: string;
  by?: string;
  /** The person a record names. Without one, `on` is a role: everyone who holds it, else the owners. `owners` nobody holds. */
  who?: Node;
  until?: Node;
  /** The day of a question. `while` holds it to that day already. */
  asked?: Node;
  while?: Node;
  say?: string;
};
/** `from` is the Space that added it to another Space's kind. */
export type Val = { name: string; node: Node; i: number; late?: Late; from?: string };
export type Rule = {
  name: string;
  say: string;
  /** Everyone it stops is told why. */
  tell?: boolean;
  kind: string;
  /** Where its kind says it, as `rules.<name>`. */
  at: string;
  /** The stage it holds at, when the kind wrote it there; its formula is then "not at that stage, or" what was written. */
  while?: string;
  node: Node;
  reads: Read[];
};
/** One stage of another kind that shuts records of this one. Its rule holds while none has. */
export type Closing = {
  readonly by: string;
  readonly stage: string;
  readonly field: string;
  readonly from?: Node;
  readonly to?: Node;
  readonly still: ReadonlySet<string>;
  readonly rule: Rule;
};
export type Uniq = {
  fields: string[];
  where?: Node | undefined;
  say: string;
  tell?: boolean;
  reads: Read[];
  takesOver?: ReadonlyArray<{ readonly name: string; readonly node: Node }> | undefined;
};
export type Apart = {
  /** Two meet when all the fields of any one of these are the same. */
  by: ReadonlyArray<string[]>;
  from: Node;
  to: Node;
  where?: Node | undefined;
  say: string;
  tell?: boolean;
  reads: Read[];
};
export type RepeatDef = string | { on: string; every: string; when?: string; roll?: boolean };
export type Repeat = {
  readonly roll?: boolean | undefined;
  readonly on: string;
  readonly every?: string | undefined;
  readonly when?: Node | undefined;
  /** What `when` reads. Where that is the day, the app makes the next one by itself when it comes. */
  reads: Read[];
};
export type Makes = {
  readonly kind: string;
  readonly link?: string | undefined;
  readonly once: boolean;
  /** Read on this record; on each of the records it makes one for when there is `each`, where `this.` is this one. */
  readonly with: ReadonlyArray<{ readonly name: string; readonly node: Node }>;
  readonly each?: {
    readonly field: string;
    readonly kind: string;
    readonly where?: Node | undefined;
  };
  readonly parts?: {
    readonly from: string;
    readonly to: string;
    readonly where?: Node | undefined;
    readonly fromField: string;
    readonly toField: string;
    readonly with: ReadonlyArray<{ readonly name: string; readonly node: Node }>;
  };
};
export type CKind = {
  name: string;
  d: KindDef;
  /** What a record is called after, the main one first. */
  title: ReadonlyArray<string>;
  fields: Record<string, Field>;
  values: Record<string, Val>;
  rules: Rule[];
  unique?: Uniq | undefined;
  apart?: Apart;
  same?: Uniq | undefined;
  repeat?: Repeat | undefined;
  done?: Node;
  waits: Wait[];
  /** What must be true at the moment of an add or a move, by "add" or the move's name. */
  only: Record<string, Rule[]>;
  closings: Closing[];
  /** For each stage at which it shuts others, its values that stay as they were. */
  kept: Record<string, ReadonlyArray<string>>;
  /** What each move fills in by itself. */
  sets: Record<string, Array<{ readonly name: string; readonly node: Node }>>;
  /** What each move creates from this record. */
  makes: Record<string, Makes>;
  follows: string[];
  facts: Record<string, Node>;
  /** The Space it belongs to. */
  space: string;
  part?: { field: string; to: string };
  stages: string[];
  cur: string;
};
export type CGrant = {
  /** Where its role says it, as `roles.staff.orders`, or `roles.staff.orders.2` in a list of them. */
  at: string;
  see?: Node | undefined;
  show?: Set<string> | undefined;
  full: Set<string>;
  fixed: Set<string>;
  do: Set<string>;
};
export type CList = {
  id: string;
  kind: string;
  where?: Node | undefined;
  show: string[];
  sort?: string | undefined;
  /** Largest or newest first. What has none comes last either way. */
  down?: boolean | undefined;
  total?: string | undefined;
};
export type C = {
  def: Def;
  kinds: Record<string, CKind>;
  figures: Record<
    string,
    { node: Node; dated: boolean; splits: string[]; late?: Late; words?: Words }
  >;
  /** What each role gives on a kind: every grant for its own records, as if each were held apart. */
  roles: Record<string, Record<string, ReadonlyArray<CGrant>>>;
  /** The roles each brings with it, by its name and by its name in its Space. Read through `roles.ts`. */
  also: Record<string, ReadonlyArray<string>>;
  lists: CList[];
  automations: Automation[];
  /** A Space in use this version can't read every rule of, so nothing may be saved by it. */
  unruled?: true;
};

/** The formula node for a named stage, fact, worked-out value, or field of a kind. */
export function fieldNode(c: C, kind: string, name: string): Node | undefined {
  const k = c.kinds[kind];
  if (!k) return undefined;
  if (name === "stage")
    return k.stages.length > 0
      ? { op: "stage", kind, ty: { t: "choice", of: k.stages } }
      : undefined;
  const fact = k.facts[name];
  if (fact) return fact;
  const value = k.values[name];
  if (value) return { op: "value", kind, name, ty: value.node.ty };
  const field = k.fields[name];
  return field ? { op: "field", kind, name, ty: field.ty } : undefined;
}

export const show = (t: T): string =>
  t.t === "money"
    ? `money (${t.cur === "home" ? "home currency" : t.cur === "each" ? "several currencies" : t.cur === "@" ? "this record's currency" : `currency of ${t.cur.slice(1)}`})`
    : t.t === "num"
      ? `a number${t.unit ? ` of ${t.unit}` : ""}`
      : t.t === "choice"
        ? `a choice of ${t.of.map((x) => `'${x}'`).join(", ")}`
        : t.t === "link"
          ? `a link to ${t.to}`
          : t.t === "date"
            ? t.time
              ? "a moment"
              : "a day"
            : t.t === "people"
              ? "a list of people"
              : t.t === "links"
                ? `a list of ${t.to}`
                : t.t === "texts"
                  ? "a list of words"
                  : t.t === "files"
                    ? "a list of files"
                    : `a ${t.t === "bool" ? "yes/no test" : t.t}`;

const FACTS: Record<FactName, T> = {
  added_by: { t: "person" },
  added_at: { t: "date", time: true },
  changed_at: { t: "date", time: true },
  stage_since: { t: "date", time: true },
};
/** A map that holds only what is put in it: "constructor" is as unknown here as any other word. */
export const named = <X>(entries: Iterable<readonly [string, X]> = []): Record<string, X> => {
  const out: Record<string, X> = Object.create(null);
  for (const [name, one] of entries) out[name] = one;
  return out;
};

/** What people look for when they compare who is there with who did something. */
const MISSING = (kind: string) =>
  ` To find which ${kind} haven't done something, give each a row of its own first: a move that \`makes\` one with \`each\`, then list and count the rows still open.`;
const PLACES = 2; // a number field that doesn't say
const RATIO = 4; // a division that isn't rounded at once
const MOST_PLACES = 10;
/** The most steps one formula takes, with every value it names worked through again each time. */
const MOST_STEPS = 20_000;
/** The most steps waiting inside one another. The database refuses at 1,000 of its own. */
const MOST_DEEP = 200;
/**
 * Each sum another stands on makes a list take the database about sixteen times as long, however few
 * records there are, and so again for each time it is named. This is eight on one another.
 */
const A_SUM = 16;
const MOST_SUMS = A_SUM ** 8;
/** What a wait is on when it is the owners themselves, whom no definition names. */
export const OWNERS = "owners";
/** What `to` says when a link may point at anything. */
export const ANY = "any record";
/** How many parts each function takes. */
const CALLS = {
  if: 3,
  round: 1,
  blank: 1,
  days: 2,
  workdays: 2,
  add_workdays: 2,
  workhours: 2,
  add_workhours: 2,
  state_of: 1,
  days_in: 1,
} as const;
export const placesOf = (t: T) => (t.t === "num" || t.t === "money" ? (t.places ?? 0) : 0);
/** A product and quotient with just one rounding, including money times a money ratio. */
export const fusedProduct = (node: Node) => {
  const n = node.op === "round" ? node.a : node;
  if (n.op !== "bin") return undefined;
  const parts =
    n.o === "/" && n.a.op === "bin" && n.a.o === "*"
      ? ([n.a.a, n.a.b, n.b] as const)
      : node.op === "round" && n.o === "*" && n.b.op === "bin" && n.b.o === "/"
        ? ([n.a, n.b.a, n.b.b] as const)
        : undefined;
  if (!parts) return undefined;
  const [a, b, d] = parts;
  const places = placesOf(node.ty);
  const shift = places + placesOf(d.ty) - placesOf(a.ty) - placesOf(b.ty);
  // Scaling the denominator is safe only when the same integer fits SQLite's long division.
  if (
    shift < 0 &&
    (d.op !== "lit" ||
      typeof d.v !== "number" ||
      Math.abs(d.v) * 10 ** (placesOf(d.ty) - shift) > Number.MAX_SAFE_INTEGER)
  )
    return undefined;
  return { a, b, d, places, shift };
};

/** Maximum magnitude of one input before its fixed-precision storage limit. */
export const BIGGEST = 10 ** 15;
/** The largest whole number kept at a count of places: past it two decimals can share one double. */
export const largest = (places: number) => (places ? 2 ** 52 : Number.MAX_SAFE_INTEGER);
const withPlaces = (t: T, places: number): T => {
  if (t.t !== "num" && t.t !== "money") return t;
  const { places: _, ...rest } = t;
  return places ? { ...rest, places } : rest;
};

/** Money that is shown or kept is in whole coins of the smallest kind; only a step on the way may be finer. */
const wholeCoins = (t: T, place: string) => {
  if (t.t === "money" && placesOf(t) > 0)
    throw new Problem(place, "This can come to a part of the smallest coin. Put it in round(...).");
};

/** Where a problem leaves every rule as it was written. */
const NO_RULE = /^(?:[a-z0-9_]+: )?(?:figures|screens|roles|automations)\b/;
/**
 * One Space, or several as one company. A name that clashes or is missing comes back as a problem.
 * `inUse` is for what a company already runs on: how much a formula may cost was decided when it was
 * published, and a limit set since must not take its rules away.
 */
export function compile(
  from: Def | ReadonlyArray<Def>,
  inUse = false,
  kept?: ReadonlySet<string>,
): { c: C; problems: Problem[] } {
  const alone = !Array.isArray(from);
  const defs: ReadonlyArray<Def> = alone ? [from as Def] : (from as ReadonlyArray<Def>);
  const slips = defs.flatMap((d) => shapeProblems(d, alone));
  // Nothing in a misshapen definition can be trusted, so its names aren't looked up yet.
  if (slips.length) return { c: { ...build([], alone, inUse).c, unruled: true }, problems: slips };
  return build(defs, alone, inUse, kept);
}
function build(
  defs: ReadonlyArray<Def>,
  alone: boolean,
  inUse: boolean,
  kept?: ReadonlySet<string>,
): { c: C; problems: Problem[] } {
  const joined = combine(defs, alone);
  const { def, homes, added, uses } = joined;
  const rolesIn = new Map<string | undefined, Def["roles"]>(defs.map((d) => [d?.space, d?.roles]));
  const problems: Problem[] = [...joined.problems];
  const guard = <X>(f: () => X): X | undefined => {
    try {
      return f();
    } catch (e) {
      if (!(e instanceof Problem)) throw e;
      problems.push(e);
      return undefined;
    }
  };
  const kinds: Record<string, CKind> = named();
  const kindOf = (k: string, place: string) =>
    kinds[k] ??
    (() => {
      throw new Problem(place, `There is no kind "${k}".`, near(k, Object.keys(def.kinds)));
    })();
  /** A Space says which other Spaces' kinds it stands on, so a change there checks it again. */
  const declared = (space: string | undefined, k: string, place: string) => {
    if (space && homes.get(k) !== space && !uses.get(space)?.has(k))
      throw new Problem(place, `${k} belongs to ${homes.get(k)}. Name it under uses first.`, [
        `uses: { ${k}: {} }`,
      ]);
  };
  const kindCur = (k: string, place: string, seen: string[] = []): string => {
    const cur = def.kinds[k]!.currency;
    if (!cur || cur === "home") return "home";
    if (cur === "own") return "@";
    const to = def.kinds[k]!.fields[cur]?.to;
    if (!to || !def.kinds[to])
      throw new Problem(place, `"${cur}" is not a link, so ${k} can't take its currency from it.`, [
        "home",
        "own",
        ...Object.keys(def.kinds[k]!.fields).filter(
          (f) => def.kinds[k]!.fields[f]!.type === "link",
        ),
      ]);
    if (seen.includes(k)) throw new Problem(place, `The currency of ${k} is defined by itself.`);
    return hop(cur, kindCur(to, place, [...seen, k]));
  };
  const hop = (link: string, cur: string) =>
    cur === "home" || cur === "each" ? cur : cur === "@" ? "@" + link : `@${link}.${cur.slice(1)}`;
  const fieldType = (k: string, f: string, d: FieldDef, place: string): T => {
    for (const [key, types] of Object.entries(ONLY_ON))
      if (d[key as keyof FieldDef] !== undefined && !types.includes(d.type)) {
        const those = Object.entries(def.kinds[k]!.fields).filter(([, one]) =>
          types.includes(one.type),
        );
        throw new Problem(
          `${place}.${key}`,
          `\`${key}\` does nothing on a ${d.type} field, only on ${types.join(" or ")}.`,
          those.map(([name]) => `kinds.${k}.fields.${name}`).slice(0, 6),
        );
      }
    switch (d.type) {
      case "text":
        if (d.as !== undefined && !TEXT_SHAPES.includes(d.as))
          throw new Problem(
            place,
            `Text can't be read as "${d.as}".`,
            near(d.as, [...TEXT_SHAPES]),
          );
        return { t: d.many ? "texts" : "text" };
      case "serial":
        if (!isCounted(patternOf(d)))
          throw new Problem(
            place,
            "Every number would be the same. Say where the count goes, as in INV-{000}.",
          );
        return { t: "text" };
      case "number": {
        const places = d.places ?? PLACES;
        if (!Number.isInteger(places) || places < 0 || places > 6)
          throw new Problem(place, "`places` is a whole number from 0 to 6.");
        return withPlaces({ t: "num", ...(d.unit ? { unit: d.unit } : {}) }, places);
      }
      case "money":
        return { t: "money", cur: d.currency === "home" ? "home" : kindCur(k, place) };
      case "date":
        return { t: "date", time: !!d.time };
      case "choice":
        if (!d.of?.length) throw new Problem(place, "A choice needs its options in `of`.");
        return { t: "choice", of: d.of.map(String) };
      case "person":
        return { t: d.many ? "people" : "person" };
      case "file":
        return { t: d.many ? "files" : "file" };
      case "link":
        if (d.to === ANY) {
          if (d.many || d.part) throw new Problem(place, "A link to any record holds just one.");
          return { t: "link", to: ANY };
        }
        if (!d.to || !def.kinds[d.to])
          throw new Problem(
            place,
            `This links to "${d.to}", which does not exist.`,
            near(d.to ?? "", Object.keys(def.kinds)),
          );
        declared(added.get(`${k}.${f}`) ?? homes.get(k), d.to, place);
        if (d.many && d.part) throw new Problem(place, "A part belongs to one record.");
        return { t: d.many ? "links" : "link", to: d.to };
      default:
        throw new Problem(place, `There is no field type "${d.type}".`, [
          "text",
          "number",
          "money",
          "date",
          "choice",
          "person",
          "link",
          "file",
          "serial",
        ]);
    }
  };
  type Scope = {
    kind?: string | undefined;
    place: string;
    stack: string[];
    dates?: boolean;
    space?: string | undefined;
    /** `within`: the sum it is asked in is itself inside another. */
    outer?: { kind: string; space?: string | undefined; within?: boolean } | undefined;
    allowThis?: boolean;
    sameCur?: ReadonlyArray<readonly [string, string]> | undefined;
    group?:
      | {
          item: { name: string; ty: T };
          by: { name: string; ty: T };
          alsoBy?: { name: string; ty: T };
        }
      | undefined;
  };
  const curOfNode = (n: Node): { side: "inner" | "outer"; cur: string } | undefined => {
    if (n.op === "currency") return { side: "inner", cur: n.cur };
    if (n.op === "via") {
      const inner = curOfNode(n.x);
      return inner?.side === "inner" ? { side: "inner", cur: hop(n.link, inner.cur) } : undefined;
    }
    if (n.op === "this") {
      const inner = curOfNode(n.x);
      return inner?.side === "inner" ? { side: "outer", cur: inner.cur } : undefined;
    }
    return undefined;
  };
  const curEqualities = (n: Node): Array<readonly [string, string]> => {
    if (n.op === "and") return [...curEqualities(n.a), ...curEqualities(n.b)];
    if (n.op === "cmp" && n.o === "=") {
      const a = curOfNode(n.a);
      const b = curOfNode(n.b);
      if (a && b && a.side === b.side) return [[a.cur, b.cur]];
    }
    return [];
  };
  const sameCurrency = (
    a: string,
    b: string,
    eqs?: ReadonlyArray<readonly [string, string]>,
  ): boolean => {
    if (a === b) return true;
    if (!eqs?.length) return false;
    const seen = new Set([a]);
    for (const cur of seen)
      for (const [x, y] of eqs) {
        if (x === cur && !seen.has(y)) seen.add(y);
        if (y === cur && !seen.has(x)) seen.add(x);
      }
    return seen.has(b);
  };
  const pinnedCurrency = (where: Node | undefined, itemCur: string): string | undefined => {
    if (!where) return undefined;
    if (where.op === "and")
      return pinnedCurrency(where.a, itemCur) ?? pinnedCurrency(where.b, itemCur);
    if (where.op === "cmp" && where.o === "=") {
      const a = curOfNode(where.a);
      const b = curOfNode(where.b);
      if (a?.side === "inner" && b?.side === "outer" && a.cur === itemCur) return b.cur;
      if (b?.side === "inner" && a?.side === "outer" && b.cur === itemCur) return a.cur;
    }
    return undefined;
  };
  const names = (k: string) => [
    ...(kinds[k]!.stages.length ? ["stage"] : []),
    ...Object.keys(kinds[k]!.fields),
    ...Object.keys(def.kinds[k]!.values ?? {}),
    ...Object.keys(kinds[k]!.facts),
  ];
  const sizes = new Map<Val, { steps: number; deep: number; sums: number; across: number }>();
  /** How many steps a formula takes, and how many wait inside one another. */
  const counted = (node: Node, place: string, kind: string | undefined) => {
    let steps = 0;
    const count = (n: Node): number => {
      const named = n.op === "value" ? sizes.get(kinds[n.kind]!.values[n.name]!)! : undefined;
      steps += named?.steps ?? 1;
      if (steps > MOST_STEPS && !inUse)
        throw new Problem(
          place,
          "This works through too much: the values it names each name others more than once. Name each one once, or work it out in fewer values.",
        );
      return 1 + Math.max(named?.deep ?? 0, ...inside(n).map(count));
    };
    const sizeOf = (n: Node) =>
      n.op === "value" ? sizes.get(kinds[n.kind]!.values[n.name]!)! : undefined;
    /** What its sums, and those they stand on, cost to work out. */
    const sumsIn = (n: Node): number => {
      const named = sizeOf(n);
      if (named) return named.sums;
      const within = inside(n).reduce((all, m) => all + sumsIn(m), 0);
      return n.op === "agg" ? A_SUM * Math.max(1, within) : within;
    };
    /** How many of those go through a whole kind again for each record of the one outside it. */
    const acrossIn = (n: Node, each = true): number => {
      if (n.op === "this") return 0;
      if (n.op !== "agg")
        return sizeOf(n)?.across ?? Math.max(0, ...inside(n).map((m) => acrossIn(m, each)));
      const parts = [n.item, n.on, n.where, n.by, n.alsoBy, n.each].flatMap((m) => m ?? []);
      // What it reads through `this.` is worked out once for all it goes through.
      const outer = [n.from, n.to, ...parts.flatMap(throughThis)].flatMap((m) => m ?? []);
      return Math.max(
        (each && n.link === undefined ? 1 : 0) + Math.max(0, ...parts.map((m) => acrossIn(m))),
        ...outer.map((m) => acrossIn(m, each)),
      );
    };
    const sums = sumsIn(node);
    const across = acrossIn(node, kind !== undefined);
    if (across > 1 && !inUse)
      throw new Problem(
        place,
        "For each record this goes through a whole list, and for each of those through a whole list again. Link the records so that one of them adds up only its own, or keep the inner answer in a field.",
      );
    if (sums > MOST_SUMS && !inUse)
      throw new Problem(
        place,
        "This adds up what adds up something else, too many times over. Work it out in fewer, and name each of them once.",
      );
    const deep = count(node);
    if (deep > MOST_DEEP && !inUse)
      throw new Problem(
        place,
        "This works through too much: it names a value that names another, and so on, too many times. Work it out in fewer values.",
      );
    return { steps, deep, sums, across };
  };
  /** A formula's answer with the unit and the late answers its author gave it. */
  const marked = (node: Node, worked: Worked, place: string): { node: Node; late?: Late } => {
    const { ty } = node;
    wholeCoins(ty, place);
    if (typeof worked !== "object") return { node };
    if (worked.unit !== undefined && ty.t !== "num")
      throw new Problem(`${place}.unit`, `Only a number has a unit. This is ${show(ty)}.`);
    const unit =
      worked.unit === undefined || ty.t !== "num"
        ? node
        : { ...node, ty: { ...ty, unit: worked.unit } };
    if (worked.late === undefined || worked.late === false) return { node: unit };
    if (worked.late === true) {
      const yes = ty.t === "bool" || (ty.t === "choice" && ty.of.includes("yes"));
      if (!yes && ty.t !== "num" && ty.t !== "money")
        throw new Problem(`${place}.late`, "Name the choices that mean late, such as [overdue].");
      return { node: unit, late: true };
    }
    const of = ty.t === "choice" ? ty.of : [];
    const missing = worked.late.find((one) => !of.includes(one));
    if (missing !== undefined || worked.late.length === 0)
      throw new Problem(
        `${place}.late`,
        `This never answers "${missing ?? ""}".`,
        near(missing ?? "", of),
      );
    return { node: unit, late: worked.late };
  };
  /** How many values of each kind are worked out so far. */
  const found = new Map<string, number>();
  const valueNode = (k: string, v: string, stack: string[], place: string): Val => {
    const ck = kinds[k]!,
      have = ck.values[v];
    if (have) return have;
    const me = `${k}.${v}`;
    if (stack.includes(me))
      throw new Problem(
        place,
        `These formulas go round in a circle: ${[...stack.slice(stack.indexOf(me)), me].join(" → ")}.`,
      );
    const node = type(
      parse(String(formulaOf(def.kinds[k]!.values![v]!)), `kinds.${k}.values.${v}`),
      {
        kind: k,
        place: `kinds.${k}.values.${v}`,
        stack: [...stack, me],
        space: added.get(`${k}.${v}`) ?? homes.get(k),
      },
    );
    const from = added.get(`${k}.${v}`);
    const made: Val = {
      name: v,
      i: found.get(k) ?? 0,
      ...(from ? { from } : {}),
      ...marked(node, def.kinds[k]!.values![v]!, `kinds.${k}.values.${v}`),
    };
    found.set(k, made.i + 1);
    sizes.set(made, counted(node, `kinds.${k}.values.${v}`, k));
    return (ck.values[v] = made);
  };
  const lookup = (k: string, n: string, s: Scope): Node => {
    if (n === "stage" && kinds[k]!.stages.length)
      return { op: "stage", kind: k, ty: { t: "choice", of: kinds[k]!.stages } };
    if (n === "currency") return { op: "currency", kind: k, cur: kinds[k]!.cur, ty: { t: "text" } };
    if (kinds[k]!.fields[n]) return { op: "field", kind: k, name: n, ty: kinds[k]!.fields[n]!.ty };
    if (def.kinds[k]!.values?.[n] !== undefined)
      return { op: "value", kind: k, name: n, ty: valueNode(k, n, s.stack, s.place).node.ty };
    if (kinds[k]!.facts[n]) return kinds[k]!.facts[n];
    throw new Problem(s.place, `${k} has no "${n}".`, near(n, names(k)));
  };
  const isZero = (t: T) => t.t === "num" && !!t.zero;
  const same = (a: T, b: T, s: Scope, doing: string): T => {
    if (isZero(a) && (b.t === "money" || b.t === "num")) return b;
    if (isZero(b) && (a.t === "money" || a.t === "num")) return a;
    const places = Math.max(placesOf(a), placesOf(b));
    if (a.t === "money" && b.t === "money") {
      if (!sameCurrency(a.cur, b.cur, s.sameCur))
        throw new Problem(
          s.place,
          `Can't ${doing} ${show(a)} and ${show(b)}. A kind whose amounts belong to a linked record takes its currency from there: \`currency: <that link>\` on the kind. Else check \`currency = ...\` first.`,
        );
      return withPlaces(a, places);
    }
    if (a.t === "num" && b.t === "num") {
      if (a.unit && b.unit && a.unit !== b.unit)
        throw new Problem(s.place, `Can't ${doing} ${a.unit} and ${b.unit}.`);
      return withPlaces({ t: "num", unit: a.unit ?? b.unit }, places);
    }
    if (a.t === "date" && b.t === "date") return { t: "date", time: a.time && b.time };
    if (a.t === "choice" && b.t === "choice")
      return { t: "choice", of: [...new Set([...a.of, ...b.of])] };
    if ((a.t === "text" && b.t === "choice") || (a.t === "choice" && b.t === "text"))
      return { t: "text" };
    if ((a.t === "link" || a.t === "links") && a.t === b.t && a.to !== b.to)
      throw new Problem(s.place, `Can't ${doing} ${show(a)} and ${show(b)}.`);
    if (a.t === b.t) return a;
    throw new Problem(
      s.place,
      `Can't ${doing} ${show(a)} and ${show(b)}.`,
      a.t === "money" || b.t === "money" ? ["0, or another amount in the same currency"] : [],
    );
  };
  const want = (n: Node, t: T["t"], s: Scope, what: string) => {
    if (n.ty.t !== t)
      throw new Problem(
        s.place,
        `${what} must be ${t === "bool" ? "a yes/no test" : t}, but this is ${show(n.ty)}.`,
      );
    return n;
  };
  /** The stages that count as one of these, where a formula asks for a record's stage. */
  const alikeTo = (asked: Node, of: ReadonlyArray<string>): ReadonlyArray<string> => {
    let at = asked;
    while (at.op === "via" || at.op === "this") at = at.x;
    if (at.op !== "stage") return [];
    return Object.entries(def.kinds[at.kind]?.stages ?? {}).flatMap(([name, stage]) =>
      stage?.like !== undefined && of.includes(stage.like) && !of.includes(name) ? [name] : [],
    );
  };
  // A division inside a product is read again as part of the product, so each step is typed once.
  const typed = new WeakMap<Plain, { s: Scope; node: Node }>();
  const type = (r: Plain, s: Scope): Node => {
    const before = typed.get(r);
    if (before?.s === s) return before.node;
    const node = typeAfresh(r, s);
    typed.set(r, { s, node });
    return node;
  };
  const typeAfresh = (r: Plain, s: Scope): Node => {
    switch (r.op) {
      case "num": {
        const written = String(r.v);
        const places = (written.split(".")[1] ?? "").length;
        if (written.includes("e") || places > MOST_PLACES || r.v * 10 ** places > largest(places))
          throw new Problem(s.place, "This number has too many digits to be kept exactly.");
        return {
          op: "lit",
          v: r.v,
          ty: withPlaces({ t: "num", ...(r.v === 0 ? { zero: true } : {}) }, places),
        };
      }
      case "str":
        return { op: "lit", v: r.v, ty: { t: "choice", of: [r.v] } };
      case "and": {
        const a = want(type(r.a, s), "bool", s, 'Each side of "and"');
        const eqs = curEqualities(a);
        const s2 = eqs.length ? { ...s, sameCur: [...(s.sameCur ?? []), ...eqs] } : s;
        return {
          op: "and",
          a,
          b: want(type(r.b, s2), "bool", s2, 'Each side of "and"'),
          ty: { t: "bool" },
        };
      }
      case "or":
        return {
          op: r.op,
          a: want(type(r.a, s), "bool", s, `Each side of "${r.op}"`),
          b: want(type(r.b, s), "bool", s, `Each side of "${r.op}"`),
          ty: { t: "bool" },
        };
      case "not":
        return {
          op: "not",
          a: want(type(r.a, s), "bool", s, `What follows "not"`),
          ty: { t: "bool" },
        };
      case "name": {
        const [a, b, more] = r.parts as [string, string?, string?];
        if (more)
          throw new Problem(
            s.place,
            `"${r.parts.join(".")}" takes two steps. Add a value on the record in between.`,
          );
        const own = s.kind === undefined ? undefined : def.kinds[s.kind];
        if (!b && ["today", "now", "me"].includes(a) && (own?.fields[a] ?? own?.values?.[a]))
          throw new Problem(
            s.place,
            `Here "${a}" could be ${a === "me" ? "whoever is asking" : "the time it is"} or this record's own "${a}". Give yours another name, and set its \`words\` to what people should read.`,
          );
        if (!b && a === "today") return { op: "today", ty: { t: "date", time: false } };
        if (!b && a === "now") return { op: "now", ty: { t: "date", time: true } };
        if (!b && a === "me") return { op: "me", ty: { t: "person" } };
        // A kind with a link of its own called company means that one.
        if (a === "company" && b && !(s.kind && kinds[s.kind]!.fields.company)) {
          if (!(b in COMPANY_DETAIL_TYPES))
            throw new Problem(
              s.place,
              `Company has no "${b}".`,
              near(b, Object.keys(COMPANY_DETAIL_TYPES)),
            );
          const name = b as CompanyDetailName;
          return { op: "company", name, ty: COMPANY_DETAIL_TYPES[name] };
        }
        if (a === "this") {
          if (!b)
            throw new Problem(
              s.place,
              `Name a field of this record after "this.", such as this.category. Records that link to it are found without it.${s.outer?.within ? MISSING(s.outer.kind) : ""}`,
            );
          if (s.allowThis && s.kind) return lookup(s.kind, b, s);
          if (!s.outer)
            throw new Problem(
              s.place,
              s.kind
                ? `Write "${b}" directly here; "this." is for reading this ${s.kind} inside sum or count.`
                : `"this.${b}" needs a record, and a figure isn't on one.`,
            );
          const x = lookup(s.outer.kind, b, {
            kind: s.outer.kind,
            place: s.place,
            stack: s.stack,
            space: s.outer.space ?? s.space,
          });
          return { op: "this", kind: s.outer.kind, x, ty: x.ty };
        }
        if (s.group) {
          if (!b && a === s.group.item.name)
            return { op: "group", which: "item", name: a, ty: s.group.item.ty };
          if (!b && a === s.group.alsoBy?.name)
            return { op: "group", which: "alsoBy", name: a, ty: s.group.alsoBy.ty };
          if (!b && a === s.group.by.name)
            return { op: "group", which: "by", name: a, ty: s.group.by.ty };
          throw new Problem(
            s.place,
            `Inside \`as ...\`, only "${s.group.item.name}", "${s.group.by.name}"${s.outer ? ', and "this."' : ""} are known.`,
            [s.group.item.name, s.group.by.name],
          );
        }
        if (!s.kind) {
          if (!b && a === "currency")
            throw new Problem(
              s.place,
              '"currency" belongs on a record or inside a sum\'s `where`, such as `where currency = this.currency`.',
            );
          throw new Problem(
            s.place,
            `"${r.parts.join(".")}" stands alone. A figure reads records with sum or count.`,
            Object.keys(def.kinds).map((k) => `count(${k})`),
          );
        }
        if (!b) return lookup(s.kind, a, s);
        const f = kinds[s.kind]!.fields[a];
        if (f?.ty.t === "links")
          throw new Problem(
            s.place,
            `"${a}" can hold several records, so it isn't clear whose "${b}" is meant.`,
            [`${a} has ...`],
          );
        if (f?.ty.t !== "link")
          throw new Problem(
            s.place,
            def.kinds[a]
              ? `Many ${a} can point here, so read them with sum or count.`
              : `${s.kind} has no link "${a}".`,
            def.kinds[a]
              ? [`sum(${a}.${b})`, `count(${a})`]
              : near(
                  a,
                  Object.values(kinds[s.kind]!.fields)
                    .filter((x) => x.ty.t === "link")
                    .map((x) => x.name),
                ),
          );
        if (f.ty.to === ANY)
          throw new Problem(
            s.place,
            `"${a}" can point at any kind of record, so nothing can be read through it.`,
          );
        const x = lookup(f.ty.to, b, s);
        return {
          op: "via",
          link: a,
          to: f.ty.to,
          x,
          ty: x.ty.t === "money" ? { ...x.ty, cur: hop(a, x.ty.cur) } : x.ty,
        };
      }
      case "agg": {
        const ck = kindOf(r.kind, s.place);
        declared(s.space, r.kind, s.place);
        const ordered = r.fn === "first" || r.fn === "last";
        if (r.by && r.fn !== "sum")
          throw new Problem(
            s.place,
            "`by ... as ...` belongs on `sum`, such as sum(lines.amount by tax_rate as round(amount * tax_rate / 100)).",
          );
        if (r.from && !r.on)
          throw new Problem(
            s.place,
            "`from ... to ...` needs `on` to name which date field to check.",
            [`${r.fn}(${r.kind}${r.item ? `.${r.item}` : ""} on <date> from start to end)`],
          );
        if (r.on && !s.dates && !r.from && !ordered)
          throw new Problem(
            s.place,
            "`on` belongs in a figure, or with `from ... to ...`, `first`, or `last`.",
            [`${r.fn}(${r.kind}${r.item ? `.${r.item}` : ""} on <date> from start to end)`],
          );
        const inner: Scope = {
          kind: r.kind,
          place: s.place,
          stack: s.stack,
          space: s.space,
          outer: s.kind ? { kind: s.kind, space: s.space, within: !!s.outer } : undefined,
        };
        const spanScope: Scope = { ...s, allowThis: true };
        const isSize = r.fn === "min" || r.fn === "max";
        const reads = r.fn === "sum" || isSize ? ["money", "num"] : ["date"];
        if (r.fn !== "count" && !r.item)
          throw new Problem(
            s.place,
            ordered
              ? `Say what to read from the ${r.fn === "last" ? "newest" : "oldest"} record: ${r.fn}(${r.kind}.field on date).`
              : `Say what to ${r.fn === "sum" ? "add up" : "look at"}: ${r.fn}(${r.kind}.something).`,
            ordered
              ? names(r.kind)
              : names(r.kind).filter((n) => reads.includes(lookup(r.kind, n, inner).ty.t)),
          );
        const item = r.item ? lookup(r.kind, r.item, inner) : undefined;
        if (ordered && !r.on) {
          const dates = names(r.kind).filter((n) =>
            ["date", "money", "num"].includes(lookup(r.kind, n, inner).ty.t),
          );
          throw new Problem(
            s.place,
            `"${r.fn}" needs \`on\` to know which date, number or amount orders the records, such as ${r.fn}(${r.kind}.${r.item} on ${dates[0] ?? "day"}).`,
            dates,
          );
        }
        if (item && ordered) {
          if (item.ty.t === "money" && item.ty.cur === "each")
            throw new Problem(s.place, `"${r.fn}" can't pick an amount in several currencies.`);
          if (["people", "texts", "links", "files"].includes(item.ty.t))
            throw new Problem(s.place, `"${r.fn}" needs one value, not ${show(item.ty)}.`);
        } else if (item && r.fn !== "count" && !reads.includes(item.ty.t))
          throw new Problem(
            s.place,
            r.fn === "sum"
              ? `Can't add up ${r.kind}.${r.item}: it is ${show(item.ty)}.`
              : `"${r.fn}" needs ${isSize ? "a number or an amount" : "a date"}, but ${r.kind}.${r.item} is ${show(item.ty)}.`,
          );
        const order = r.on ? type(r.on, inner) : undefined;
        const isRanked = ordered && !r.from && (order?.ty.t === "num" || order?.ty.t === "money");
        const on = order && (isRanked ? order : want(order, "date", s, "`on`"));
        const from = r.from ? want(type(r.from, spanScope), "date", s, "`from`") : undefined;
        const to = r.to ? want(type(r.to, spanScope), "date", s, "`to`") : undefined;
        const where = r.where ? want(type(r.where, inner), "bool", s, "`where`") : undefined;
        const by = r.by ? lookup(r.kind, r.by, inner) : undefined;
        const alsoBy = r.alsoBy ? lookup(r.kind, r.alsoBy, inner) : undefined;
        if (r.alsoBy && r.alsoBy === r.by)
          throw new Problem(s.place, "Choose two different fields to group by.");
        for (const [name, group] of [
          [r.by, by],
          [r.alsoBy, alsoBy],
        ] as const) {
          if (!group) continue;
          if (name === r.item)
            throw new Problem(
              s.place,
              `The group field and the summed field can't both be "${name}".`,
            );
          if (
            ["people", "texts", "links", "files"].includes(group.ty.t) ||
            (group.ty.t === "money" && group.ty.cur === "each")
          )
            throw new Problem(s.place, `Can't group by ${show(group.ty)}.`);
        }
        let usesThis = false;
        for (const part of [on, where])
          if (part)
            walk(part, (m) => {
              if (m.op === "this") usesThis = true;
            });
        let link: string | undefined;
        if (s.kind) {
          const linking = Object.values(ck.fields).filter(
            (f) => f.ty.t === "link" && f.ty.to === s.kind,
          );
          // A link another Space added later must not make a home formula unclear.
          const own = linking.filter((f) => !f.from || f.from === s.space);
          const ways = (own.length ? own : linking).map((f) => f.name);
          if (ways.length === 1) link = ways[0];
          else if (ways.length > 1)
            throw new Problem(
              s.place,
              `${r.kind} links to ${s.kind} in ${ways.length} ways, so it isn't clear which to use.`,
              ways,
            );
          else if (!from && !usesThis)
            throw new Problem(
              s.place,
              `${r.kind} has no link to ${s.kind}. Match records with \`from ... to ...\` or \`this.\` inside \`where\`.${r.fn === "count" ? MISSING(r.kind) : ""}`,
            );
        }
        const isParents = (cur: string) =>
          !!link && (cur === "@" + link || cur.startsWith(`@${link}.`));
        if (
          isRanked &&
          on?.ty.t === "money" &&
          on.ty.cur !== "home" &&
          !isParents(on.ty.cur) &&
          (on.ty.cur === "each" || pinnedCurrency(where, on.ty.cur) === undefined)
        )
          throw new Problem(
            s.place,
            `"${r.fn}" can't compare amounts in several currencies. Add \`where currency = this.currency\`.`,
          );
        let ty: T = r.fn === "count" ? { t: "num" } : item!.ty;
        if (ty.t === "money" && ty.cur !== "home") {
          const pinned = ty.cur !== "each" ? pinnedCurrency(where, ty.cur) : undefined;
          ty = {
            ...ty,
            cur:
              pinned ??
              (ty.cur !== "each" && isParents(ty.cur)
                ? "@" + ty.cur.slice(link!.length + 2)
                : "each"),
          };
          if (isSize && ty.cur === "each")
            throw new Problem(
              s.place,
              `"${r.fn}" can't compare amounts in several currencies. Add \`where currency = this.currency\`.`,
            );
        }
        let each: Node | undefined;
        if (by && r.each) {
          if (ty.t === "money" && ty.cur === "each")
            throw new Problem(
              s.place,
              "`by ... as ...` needs amounts in one currency. Add `where currency = this.currency` or link to the currency's record.",
            );
          each = type(r.each, {
            kind: undefined,
            place: s.place,
            stack: s.stack,
            space: s.space,
            outer: s.kind ? { kind: s.kind, space: s.space } : undefined,
            group: {
              item: { name: r.item!, ty },
              by: { name: r.by!, ty: by.ty },
              ...(alsoBy ? { alsoBy: { name: r.alsoBy!, ty: alsoBy.ty } } : {}),
            },
          });
          if (
            (each.ty.t !== "money" && each.ty.t !== "num") ||
            (each.ty.t === "money" && each.ty.cur === "each")
          )
            throw new Problem(
              s.place,
              `\`as\` must give a number or money in one currency, not ${show(each.ty)}.`,
            );
          ty = each.ty;
        }
        return {
          op: "agg",
          // The largest number is found as the latest date is.
          fn: r.fn === "max" ? "latest" : r.fn === "min" ? "earliest" : r.fn,
          kind: r.kind,
          link,
          item: r.fn === "count" ? undefined : item,
          on,
          from,
          to,
          where,
          by,
          ...(alsoBy ? { alsoBy } : {}),
          each,
          ty,
        };
      }
      case "call": {
        const n = Object.hasOwn(CALLS, r.fn) ? CALLS[r.fn as keyof typeof CALLS] : undefined;
        if (!n)
          throw new Problem(s.place, `There is no function "${r.fn}".${blankHint(r.fn)}`, [
            "if",
            "round",
            "blank",
            "days",
            "workdays",
            "add_workdays",
            "workhours",
            "add_workhours",
            "state_of",
            "days_in",
            "sum",
            "count",
            "earliest",
            "latest",
            "min",
            "max",
            "first",
            "last",
          ]);
        if (r.args.length !== n)
          throw new Problem(
            s.place,
            `${r.fn} takes ${n} part${n > 1 ? "s" : ""}, not ${r.args.length}.`,
          );
        if (r.fn === "if") {
          const cond = want(type(r.args[0]!, s), "bool", s, "The first part of if");
          const eqs = curEqualities(cond);
          const sThen = eqs.length ? { ...s, sameCur: [...(s.sameCur ?? []), ...eqs] } : s;
          const thenBranch = type(r.args[1]!, sThen);
          const elseBranch = type(r.args[2]!, s);
          return {
            op: "if",
            c: cond,
            a: thenBranch,
            b: elseBranch,
            ty: same(thenBranch.ty, elseBranch.ty, sThen, "choose between"),
          };
        }
        const a = r.args.map((x) => type(x, s)) as [Node, Node, Node];
        if (r.fn === "days" || r.fn === "workdays")
          return {
            op: r.fn,
            a: want(a[0], "date", s, `The first part of ${r.fn}`),
            b: want(a[1], "date", s, `The second part of ${r.fn}`),
            ty: { t: "num", unit: "days" },
          };
        if (r.fn === "add_workdays") {
          const from = want(a[0], "date", s, "The first part of add_workdays");
          const steps = want(a[1], "num", s, "The second part of add_workdays");
          if (steps.ty.t === "num" && !["days", undefined].includes(steps.ty.unit))
            throw new Problem(s.place, `Can't add ${show(steps.ty)} as working days.`, ["days"]);
          if (placesOf(steps.ty) > 0)
            throw new Problem(
              s.place,
              "add_workdays counts whole days. Give its number field `places: 0`, or round it.",
              ["places: 0", "add_workdays(asked_on, round(wait))"],
            );
          return { op: "add_workdays", a: from, b: steps, ty: from.ty };
        }
        if (r.fn === "workhours" || r.fn === "add_workhours") {
          const timed = (m: Node, what: string) => {
            want(m, "date", s, what);
            if (m.ty.t === "date" && !m.ty.time)
              throw new Problem(s.place, `${what} needs a time of day, and this is a plain day.`, [
                "now",
                "added_at",
                "time: true on its field",
              ]);
            return m;
          };
          const from = timed(a[0], `The first part of ${r.fn}`);
          if (r.fn === "workhours")
            return {
              op: r.fn,
              a: from,
              b: timed(a[1], "The second part of workhours"),
              ty: { t: "num", unit: "hours", places: 2 },
            };
          const hours = want(a[1], "num", s, "The second part of add_workhours");
          if (hours.ty.t === "num" && !["hours", undefined].includes(hours.ty.unit))
            throw new Problem(s.place, `Can't add ${show(hours.ty)} as working hours.`, ["hours"]);
          return { op: r.fn, a: from, b: hours, ty: from.ty };
        }
        if (r.fn === "blank") return { op: "blank", a: a[0], ty: { t: "bool" } };
        if (r.fn === "state_of")
          return {
            op: "state_of",
            a: want(a[0], "text", s, "What state_of reads"),
            ty: { t: "text" },
          };
        if (r.fn === "days_in")
          return {
            op: "days_in",
            a: want(a[0], "text", s, "What days_in reads"),
            ty: { t: "num", unit: "days" },
          };
        if (
          (a[0].ty.t !== "money" && a[0].ty.t !== "num") ||
          (a[0].ty.t === "money" && a[0].ty.cur === "each")
        )
          throw new Problem(s.place, `Can't round ${show(a[0].ty)}.`);
        // A division that is rounded at once is done in one step, so nothing is rounded twice.
        const inner =
          a[0].op === "bin" && a[0].o === "/" ? { ...a[0], ty: withPlaces(a[0].ty, 0) } : a[0];
        return { op: "round", a: inner, ty: withPlaces(a[0].ty, 0) };
      }
      case "bin": {
        const share =
          r.o === "*" ? [r.a, r.b].find((x) => x.op === "bin" && x.o === "/") : undefined;
        if (share?.op === "bin") {
          // a / b * c is worked out as a * c / b, so the division is the only step that rounds.
          const other = share === r.a ? r.b : r.a;
          if (type(share.a, s).ty.t !== "money" || type(other, s).ty.t !== "money") {
            const top: Plain = { op: "bin", o: "*", a: share.a, b: other };
            return type({ op: "bin", o: "/", a: top, b: share.b }, s);
          }
        }
        const a = type(r.a, s),
          b = type(r.b, s),
          o = r.o;
        if (o === "+" || o === "-") {
          if (a.ty.t === "date" && b.ty.t === "num") {
            const units = a.ty.time ? ["min", "hours", "days"] : ["days"];
            if (a.ty.time && !b.ty.unit && b.op !== "lit")
              throw new Problem(
                s.place,
                `It isn't said what "${print(b)}" counts, and here it could be minutes. Give its number field \`unit: min\`, \`hours\` or \`days\`.`,
                units.map((unit) => `unit: ${unit}`),
              );
            if (!units.includes(b.ty.unit ?? "days"))
              throw new Problem(s.place, `Can't add ${show(b.ty)} to ${show(a.ty)}.`, units);
            return { op: "bin", o, a, b, ty: a.ty };
          }
          const ty = same(a.ty, b.ty, s, o === "+" ? "add" : "subtract");
          if (ty.t !== "money" && ty.t !== "num")
            throw new Problem(s.place, `Can't ${o === "+" ? "add" : "subtract"} ${show(ty)}.`);
          return {
            op: "bin",
            o,
            a,
            b,
            ty: ty.t === "num" ? withPlaces({ t: "num", unit: ty.unit }, placesOf(ty)) : ty,
          };
        }
        if ([a, b].some((x) => x.ty.t === "money" && x.ty.cur === "each"))
          throw new Problem(s.place, "Amounts in several currencies can only be listed or added.");
        if (a.ty.t === "money" && b.ty.t === "money") {
          if (o === "*") throw new Problem(s.place, "Can't multiply money by money.");
          same(a.ty, b.ty, s, "divide");
          return { op: "bin", o, a, b, ty: { t: "num", places: RATIO } };
        }
        const places = o === "*" ? placesOf(a.ty) + placesOf(b.ty) : RATIO;
        if (places > MOST_PLACES)
          throw new Problem(s.place, "This gathers too many decimals. Round part of it first.");
        if (a.ty.t === "money" && b.ty.t === "num")
          return { op: "bin", o, a, b, ty: withPlaces(a.ty, places) };
        if (a.ty.t === "num" && b.ty.t === "money" && o === "*")
          return { op: "bin", o, a, b, ty: withPlaces(b.ty, places) };
        if (a.ty.t === "num" && b.ty.t === "num")
          return { op: "bin", o, a, b, ty: withPlaces({ t: "num" }, places) };
        throw new Problem(
          s.place,
          `Can't ${o === "*" ? "multiply" : "divide"} ${show(a.ty)} and ${show(b.ty)}.`,
        );
      }
      case "cmp": {
        const a = type(r.a, s),
          b = type(r.b, s),
          ty = same(a.ty, b.ty, s, "compare");
        if (ty.t === "money" && ty.cur === "each")
          throw new Problem(
            s.place,
            "Amounts in several currencies can't be compared with one amount.",
          );
        if (!["=", "!="].includes(r.o) && !["num", "money", "date"].includes(ty.t))
          throw new Problem(s.place, `"${r.o}" needs numbers, money or dates, not ${show(ty)}.`);
        if (["people", "texts", "links", "files"].includes(ty.t))
          throw new Problem(s.place, `Use \`has\` with ${show(ty)}.`);
        if (a.ty.t === "choice" && b.ty.t === "choice")
          for (const [x, y] of [
            [a, b],
            [b, a],
          ] as const)
            if (
              x.op === "lit" &&
              !y.ty.t.startsWith("lit") &&
              !(y.ty as { of: string[] }).of.includes(String(x.v))
            )
              throw new Problem(
                s.place,
                `"${x.v}" is never one of its choices.`,
                (y.ty as { of: string[] }).of,
              );
        if (r.o === "=" || r.o === "!=") {
          const [asked, lit] = a.op === "lit" ? [b, a] : [a, b];
          const alike = lit.op === "lit" ? alikeTo(asked, [String(lit.v)]) : [];
          if (alike.length > 0) {
            const of = [String((lit as { v: unknown }).v), ...alike];
            return { op: "in", not: r.o === "!=", a: asked, of, ty: { t: "bool" } };
          }
        }
        return {
          op: "cmp",
          o: r.o,
          a,
          b,
          day: a.ty.t === "date" && b.ty.t === "date" && !(a.ty.time && b.ty.time),
          ty: { t: "bool" },
        };
      }
      case "in": {
        const a = type(r.a, s);
        if (a.ty.t !== "choice")
          throw new Problem(s.place, `"in" needs a choice, not ${show(a.ty)}.`);
        const of = a.ty.of;
        for (const x of r.of)
          if (!of.includes(x))
            throw new Problem(s.place, `"${x}" is never one of its choices.`, of);
        return {
          op: "in",
          not: r.not,
          a,
          of: [...r.of, ...alikeTo(a, r.of)],
          ty: { t: "bool" },
        };
      }
      case "has": {
        const a = type(r.a, s);
        const b = type(r.b, s);
        const one = { people: "person", texts: "text", links: "link", files: "file" }[
          a.ty.t as "people"
        ];
        if (!one)
          throw new Problem(s.place, `Before \`has\` goes a list, but this is ${show(a.ty)}.`);
        const fits = b.ty.t === one || (one === "text" && b.ty.t === "choice");
        if (!fits || (a.ty.t === "links" && (b.ty as { to?: string }).to !== a.ty.to))
          throw new Problem(s.place, `${show(a.ty)} never holds ${show(b.ty)}.`);
        return { op: "has", a, b, ty: { t: "bool" } };
      }
    }
  };
  const formula = (src: unknown, place: string, kind?: string, dates = false, outer?: string) => {
    const node = type(parse(String(src), place), {
      kind,
      place,
      stack: [],
      dates,
      space: added.get(place) ?? (kind ? homes.get(outer ?? kind) : undefined),
      ...(outer ? { outer: { kind: outer, space: homes.get(outer) } } : {}),
    });
    counted(node, place, kind);
    return node;
  };
  const test = (src: string, place: string, kind: string, outer?: string) =>
    want(formula(src, place, kind, false, outer), "bool", { place, stack: [] }, "`where`");
  /** The kinds a formula goes through whole for each record. A figure is asked once, so not for its own. */
  const allThrough = (
    node: Node,
    each = true,
    out = new Set<string>(),
    seen = new Set<Val>(),
  ): ReadonlySet<string> => {
    if (node.op === "agg" && node.link === undefined && each) out.add(node.kind);
    const named = node.op === "value" ? kinds[node.kind]!.values[node.name] : undefined;
    if (named !== undefined && !seen.has(named)) {
      seen.add(named);
      allThrough(named.node, true, out, seen);
    }
    for (const m of inside(node)) {
      const isOnce = node.op !== "agg" || m === node.from || m === node.to;
      allThrough(m, isOnce ? each : true, out, seen);
    }
    return out;
  };
  /** The records a step makes one for each of. */
  const eachOf = (made: MakesDef, target: CKind, from: string, mp: string): Makes["each"] => {
    if (made.each === undefined) {
      if (made.where !== undefined)
        throw new Problem(
          `${mp}.where`,
          "`where` says which of `each` get one, so it needs `each`.",
        );
      return undefined;
    }
    const at = `${mp}.each`;
    const [[field, of] = ["", ""], more] = Object.entries(made.each);
    const ty = target.fields[field]?.ty;
    const ways = Object.values(target.fields).flatMap((f) =>
      f.ty.t === "link" && f.ty.to !== ANY && f.name !== made.link
        ? [`{ ${f.name}: ${f.ty.to} }`]
        : [],
    );
    if (more !== undefined || ty?.t !== "link" || ty.to !== of || field === made.link)
      throw new Problem(
        at,
        `Name one link of ${target.name} and the kind it goes to: each of those gets one.`,
        ways,
      );
    declared(homes.get(from), of, at);
    if (made.parts) throw new Problem(`${mp}.parts`, "`parts` doesn't go with `each`.");
    const own = def.kinds[of]!.currency === "own" && kinds[from]!.cur !== "home";
    if (own && kinds[target.name]!.cur === "@")
      throw new Problem(
        at,
        `${of} and ${from} each have their own currency, so it isn't clear whose is meant.`,
      );
    return {
      field,
      kind: of,
      ...(made.where === undefined ? {} : { where: test(made.where, `${mp}.where`, of, from) }),
    };
  };
  const checkWords = (w: unknown, place: string) => {
    const ok = (x: unknown) => typeof x === "string" && !!x.trim() && x.length <= 80;
    const details = [w, ...(w && typeof w === "object" ? Object.values(w) : [])].filter(
      (one): one is string => typeof one === "string" && one.startsWith("company."),
    );
    for (const one of details)
      if (COMPANY_DETAIL_TYPES[one.slice(8) as CompanyDetailName]?.t !== "text")
        problems.push(new Problem(place, `Company has no name in words called "${one.slice(8)}".`));
    if (w === undefined || ok(w)) return;
    const each = w && typeof w === "object" ? Object.entries(w) : [];
    const isOptions = (x: unknown) =>
      !!x && typeof x === "object" && Object.values(x).length > 0 && Object.values(x).every(ok);
    if (each.length && each.every(([key, one]) => ok(one) || (key === "options" && isOptions(one))))
      return;
    problems.push(
      new Problem(
        place,
        "Words are a short label, or one for each language, such as { en: Task }.",
      ),
    );
  };

  for (const [k, d] of Object.entries(def.kinds))
    kinds[k] = {
      name: k,
      d,
      title: d.title === undefined ? [] : [d.title].flat(),
      fields: named(),
      values: named(),
      rules: [],
      stages: Object.keys(d.stages ?? {}),
      cur: "home",
      waits: [],
      only: named(),
      closings: [],
      kept: named(),
      sets: named(),
      makes: named(),
      follows: [],
      space: homes.get(k)!,
      facts: named(
        (Object.keys(FACTS) as FactName[])
          .filter((n) => !d.fields?.[n] && d.values?.[n] === undefined)
          .filter((n) => n !== "stage_since" || d.stages)
          .map((n) => [n, { op: "fact", kind: k, name: n, ty: FACTS[n] } as Node] as const),
      ),
    };
  for (const [k, d] of Object.entries(def.kinds)) {
    guard(() => {
      kinds[k]!.cur = kindCur(k, `kinds.${k}.currency`);
    });
    for (const [f, fd] of Object.entries(d.fields))
      guard(() => {
        checkWords(fd.words, `kinds.${k}.fields.${f}.words`);
        const from = added.get(`${k}.${f}`);
        kinds[k]!.fields[f] = {
          name: f,
          ty: fieldType(k, f, fd, `kinds.${k}.fields.${f}`),
          d: fd.who_set === undefined ? fd : { ...fd, auto: true },
          ...(from ? { from } : {}),
        };
        if (fd.part) kinds[k]!.part = { field: f, to: fd.to! };
      });
  }
  for (const [k, d] of Object.entries(def.kinds)) {
    const ck = kinds[k]!,
      at = `kinds.${k}`;
    const needs = (list: string[], place: string) => {
      for (const f of list)
        if (!ck.fields[f])
          throw new Problem(place, `${k} has no field "${f}".`, near(f, Object.keys(ck.fields)));
      return list;
    };
    const once = (from: KindDef["only_if"], step: string, place: string) => {
      if (!from) return;
      ck.only[step] = [];
      for (const [name, { say, is, tell }] of testsIn(from, "only_if"))
        guard(() => {
          const node = want(formula(is, place, k), "bool", { place, stack: [] }, "`only_if`");
          const written = place.slice(at.length + 1);
          ck.only[step]!.push({
            name,
            say,
            kind: k,
            at: written,
            node,
            reads: [],
            ...(tell ? { tell } : {}),
          });
        });
    };
    once(d.only_if, "add", `${at}.only_if`);
    for (const [w, words] of Object.entries(d.words ?? {})) {
      if (!["one", "many", "add"].includes(w))
        problems.push(
          new Problem(`${at}.words`, `A kind has no word called "${w}".`, ["one", "many", "add"]),
        );
      checkWords(words, `${at}.words.${w}`);
    }
    guard(() => {
      if (!d.follows) return;
      const place = `${at}.follows`;
      ck.follows = needs([d.follows].flat(), place);
      for (const f of ck.follows) {
        const ty = ck.fields[f]!.ty;
        if (ty.t !== "link" || ty.to === ANY)
          throw new Problem(place, `"${f}" is not a link to one kind, so it can't be followed.`);
      }
    });
    const filling = (f: Field, src: string, p: string) => {
      const n = formula(src, p, k);
      if (
        n.ty.t === "choice" &&
        f.ty.t === "choice" &&
        n.ty.of.some((x) => !(f.ty as { of: string[] }).of.includes(x))
      )
        throw new Problem(p, `Starts with something that isn't one of its choices.`, f.ty.of);
      same(f.ty, n.ty, { place: p, stack: [] }, "start");
      wholeCoins(n.ty, p);
      if (!inUse && f.ty.t === "num" && placesOf(n.ty) > placesOf(f.ty))
        throw new Problem(
          p,
          "This can have more decimals than the field keeps. Use round(...) or increase its places.",
        );
      return n;
    };
    for (const f of Object.values(ck.fields)) {
      const src = f.d.start;
      if (src !== undefined)
        guard(() => void (f.start = filling(f, src, `${at}.fields.${f.name}.start`)));
      const { suggest } = f.d;
      if (suggest !== undefined)
        guard(() => {
          const place = `${at}.fields.${f.name}.suggest`;
          if (src !== undefined || f.d.auto)
            throw new Problem(place, "Only a field people fill in, with no `start`, has one.");
          const node = filling(f, suggest, place);
          const { op } = node.op === "via" ? node.x : node;
          if (!["lit", "me", "today", "now", "company", "field", "value"].includes(op))
            throw new Problem(
              place,
              "This is a word such as `today` or `me`, a set answer, a company detail such as `company.year_start`, or one thing a linked record says, such as `invoice.owed`. For a sum use `start`, which fills it in when it is left blank.",
            );
          f.suggest = node;
        });
      const { who_set: watched } = f.d;
      if (watched !== undefined)
        guard(() => {
          const place = `${at}.fields.${f.name}.who_set`;
          if (f.ty.t !== "person" || src !== undefined)
            throw new Problem(place, "Only a field for one person, with no `start`, has this.");
          const other = needs([watched], place).map((name) => ck.fields[name]!.d)[0]!;
          if (other.auto || other.type === "serial")
            throw new Problem(place, `"${watched}" is filled by the app, so nobody sets it.`);
        });
      if (f.d.auto && f.d.need && src === undefined)
        problems.push(
          new Problem(
            `${at}.fields.${f.name}.auto`,
            "Nobody is asked for this, so it can't be needed without a `start`.",
          ),
        );
    }
    guard(() => {
      for (const name of needs(d.asks ?? [], `${at}.asks`))
        if (ck.fields[name]!.d.auto || ck.fields[name]!.d.type === "serial")
          throw new Problem(
            `${at}.asks`,
            `"${name}" is filled by the app, so a form can't ask it.`,
          );
    });
    guard(() => {
      if (d.tick === undefined) return;
      const place = `${at}.tick`;
      const move = d.moves?.[d.tick];
      const field = ck.fields[d.tick]?.d;
      if (move !== undefined) {
        if (move.tap || move.asks?.length || !move.from.includes(ck.stages[0] ?? ""))
          throw new Problem(
            place,
            `A list's tick is a move from "${ck.stages[0]}" that asks nothing and needs no tap. "${d.tick}" isn't one.`,
          );
      } else if (field !== undefined) {
        if (d.posted || field.auto || field.type !== "choice" || field.of?.join() !== "yes,no")
          throw new Problem(place, `"${d.tick}" isn't a choice of "yes" and "no" that people set.`);
      } else
        throw new Problem(
          place,
          `${k} has no move or field called "${d.tick}".`,
          near(d.tick, [...Object.keys(d.moves ?? {}), ...Object.keys(ck.fields)]),
        );
    });
    for (const v of Object.keys(d.values ?? {}))
      guard(() => valueNode(k, v, [], `${at}.values.${v}`));
    for (const [r, x] of Object.entries(d.rules ?? {}))
      guard(() => {
        const p = `${at}.rules.${r}`,
          node = want(formula(x.is, p, k), "bool", { place: p, stack: [] }, "A rule");
        ck.rules.push({
          name: r,
          say: x.say,
          kind: k,
          at: `rules.${r}`,
          node,
          reads: [],
          ...(x.tell ? { tell: true } : {}),
        });
      });
    for (const [stage, x] of Object.entries(d.stages ?? {})) {
      const others = ck.stages.filter((one) => one !== stage && !d.stages![one]?.like);
      if (x?.like !== undefined && !others.includes(x.like))
        problems.push(
          new Problem(
            `${at}.stages.${stage}.like`,
            `Name another stage of ${k} that isn't like one itself.`,
            others,
          ),
        );
    }
    for (const [stage, x] of Object.entries(d.stages ?? {}))
      for (const [name, { say, is, tell }] of testsIn(x?.always, stage))
        guard(() => {
          const written = `stages.${stage}.always${name === stage ? "" : `.${name}`}`;
          const p = `${at}.${written}`;
          if (["unique", "apart"].includes(name) || ck.rules.some((r) => r.name === name))
            throw new Problem(
              p,
              `Another rule of ${k} is called "${name}". Give each its own name.`,
            );
          const held = want(formula(is, p, k), "bool", { place: p, stack: [] }, "`always`");
          const choices: T = { t: "choice", of: ck.stages };
          const elsewhere: Node = {
            op: "cmp",
            o: "!=",
            a: { op: "stage", kind: k, ty: choices },
            b: { op: "lit", v: stage, ty: { t: "choice", of: [stage] } },
            day: false,
            ty: { t: "bool" },
          };
          ck.rules.push({
            name,
            say,
            kind: k,
            at: written,
            while: stage,
            node: { op: "or", a: elsewhere, b: held, ty: { t: "bool" } },
            reads: [],
            ...(tell ? { tell } : {}),
          });
        });
    if (d.unique) {
      const uniqDef = d.unique;
      guard(() => {
        const u = Array.isArray(uniqDef) ? { fields: uniqDef } : uniqDef,
          p = `${at}.unique`;
        let takesOver: Uniq["takesOver"];
        if ("takes_over" in u && u.takes_over) {
          if (d.posted) throw new Problem(`${p}.takes_over`, "A posted kind can't be taken over.");
          takesOver = Object.entries(u.takes_over).map(([field, expr]) => {
            const fp = `${p}.takes_over.${field}`;
            const tf = ck.fields[field];
            if (!tf)
              throw new Problem(
                fp,
                `${k} has no field "${field}".`,
                near(field, Object.keys(ck.fields)),
              );
            if (tf.d.type === "serial" || tf.d.part)
              throw new Problem(
                fp,
                `"${field}" is filled by the app, so \`takes_over\` can't change it.`,
              );
            return { name: field, node: filling(tf, expr, fp) };
          });
        }
        ck.unique = {
          fields: needs(u.fields, p),
          where:
            "where" in u && u.where
              ? want(formula(u.where, p, k), "bool", { place: p, stack: [] }, "`where`")
              : undefined,
          say: ("say" in u && u.say) || "This is already here.",
          ...("tell" in u && u.tell ? { tell: true } : {}),
          reads: [],
          ...(takesOver ? { takesOver } : {}),
        };
      });
    }
    // `lasts` on a date turns `unique` into "no two overlap": the same check as `apart`.
    const span = ck.unique?.fields.find((f) => ck.fields[f]!.d.lasts);
    if (span)
      guard(() => {
        const p = `${at}.unique`,
          u = ck.unique!;
        if (u.takesOver)
          throw new Problem(`${p}.takes_over`, "`takes_over` can't be combined with `lasts`.");
        ck.apart = {
          by: [u.fields.filter((f) => f !== span)],
          from: formula(span, p, k),
          to: formula(`${span} + ${ck.fields[span]!.d.lasts}`, p, k),
          where: u.where,
          say: u.say,
          ...(u.tell ? { tell: true } : {}),
          reads: [],
        };
        ck.unique = undefined;
      });
    if (d.apart)
      guard(() => {
        const p = `${at}.apart`,
          u = d.apart!,
          s = { place: p, stack: [] };
        if (!u.by === !u.each)
          throw new Problem(
            p,
            "Give either `by` or `each`. `by`: no two that share all of these overlap. `each`: no two that share any one of these do, as when a person and a room are each in one place at a time.",
          );
        ck.apart = {
          by: u.each ? needs(u.each, p).map((f) => [f]) : [needs(u.by!, p)],
          from: want(formula(u.from, p, k), "date", s, "`from`"),
          to: want(formula(u.to, p, k), "date", s, "`to`"),
          where: u.where ? want(formula(u.where, p, k), "bool", s, "`where`") : undefined,
          say: u.say ?? "These overlap.",
          ...(u.tell ? { tell: true } : {}),
          reads: [],
        };
      });
    const isDay = (name: string) => {
      const ty = ck.fields[name]?.ty;
      return ty?.t === "date" && !ty.time;
    };
    for (const f of Object.values(ck.fields)) {
      const end = f.d.until;
      if (end === undefined) continue;
      guard(() => {
        const p = `${at}.fields.${f.name}.until`;
        if (!isDay(f.name) || !isDay(end) || end === f.name)
          throw new Problem(
            p,
            "`until` names the last day of what starts on this one. Both are dates without a time.",
            near(end, Object.keys(ck.fields).filter(isDay)),
          );
        f.until = end;
      });
    }
    for (const f of Object.values(ck.fields)) {
      const { applies } = f.d;
      if (applies === undefined) continue;
      guard(() => {
        const p = `${at}.fields.${f.name}.applies`;
        if (f.d.need || f.d.auto)
          throw new Problem(
            p,
            "`applies` leaves a field out of some forms, so it can't go with `need` or `auto`.",
            [],
          );
        const isChoice = (name: string) => name !== f.name && ck.fields[name]?.ty.t === "choice";
        const ofOurs = Object.entries(applies).filter(([name]) => name.startsWith("company."));
        if (ofOurs.length > 0)
          f.only = ofOurs.map(([name, some]) => {
            const detail = name.slice(8) as CompanyDetailName;
            const ty = COMPANY_DETAIL_TYPES[detail];
            const is = some.map(String);
            if (ty?.t !== "choice" || is.some((one) => !ty.of.includes(one)))
              throw new Problem(p, `"${name}" is no yes or no of the company's.`);
            return { detail, is };
          });
        const ofFields = Object.entries(applies).filter(([name]) => !name.startsWith("company."));
        if (ofFields.length === 0) return;
        f.applies = ofFields.map(([name, some]) => {
          const ty = ck.fields[name]?.ty;
          if (ty?.t !== "choice" || !isChoice(name))
            throw new Problem(
              p,
              `\`applies\` goes by another field that is a choice, and "${name}" isn't one here.`,
              near(name, Object.keys(ck.fields).filter(isChoice)),
            );
          const is = some.map(String);
          const gone = is.find((one) => !ty.of.includes(one));
          if (gone !== undefined)
            throw new Problem(p, `"${name}" has no choice "${gone}".`, near(gone, ty.of));
          return { field: name, is };
        });
      });
    }
    // Two stays that can't overlap already say where each begins and ends.
    const [, begins] = /^\s*(\w+)\s*$/.exec(d.apart?.from ?? "") ?? [];
    const [, last] = /^\s*(\w+)\s*(?:\+\s*1\s*)?$/.exec(d.apart?.to ?? "") ?? [];
    if (begins !== undefined && last !== undefined && isDay(begins) && isDay(last))
      ck.fields[begins]!.until ??= last;
    if (d.same) {
      const sameDef = d.same;
      guard(() => {
        const u = Array.isArray(sameDef) ? { fields: sameDef } : sameDef,
          p = `${at}.same`;
        ck.same = {
          fields: needs(u.fields, p),
          where:
            "where" in u && u.where
              ? want(formula(u.where, p, k), "bool", { place: p, stack: [] }, "`where`")
              : undefined,
          say: ("say" in u && u.say) || "This looks like one that is already here.",
          reads: [],
        };
      });
    }
    if (d.done)
      guard(() => {
        ck.done = want(
          formula(d.done, `${at}.done`, k),
          "bool",
          { place: `${at}.done`, stack: [] },
          "`done`",
        );
      });
    if (d.waits) {
      const single = typeof d.waits.on === "string";
      const several = (single ? { waits: d.waits } : d.waits) as Record<string, WaitDef>;
      if (!d.done)
        problems.push(
          new Problem(`${at}.waits`, "Say when a record is done, or it waits for ever."),
        );
      for (const [name, w] of Object.entries(several))
        guard(() => {
          const p = single ? `${at}.waits` : `${at}.waits.${name}`;
          const s = { place: p, stack: [] };
          if (typeof w?.on !== "string") throw new Problem(p, "Say who it waits `on`.");
          const roles = rolesIn.get(homes.get(k)) ?? {};
          // A field called what a role is called too is the field, as it is in every formula.
          const isOwn = names(k).includes(w.on);
          const isRole = !isOwn && (Object.hasOwn(roles, w.on) || w.on === OWNERS);
          if (/^[a-z]\w*$/.test(w.on) && !isOwn && !isRole && w.on !== "me")
            throw new Problem(p, `Nobody here is called "${w.on}".`, [
              ...near(w.on, [...Object.keys(roles), ...names(k), OWNERS]),
            ]);
          const who = isRole ? undefined : formula(w.on, p, k);
          if (who && who.ty.t !== "person")
            throw new Problem(p, "`on` must be one person, or a role of this Space.");
          if (w.ask_on && (w.by || !w.say))
            throw new Problem(p, "`ask_on` goes with a question in `say`, and without `by`.");
          const isAsked = w.ask_on && `(${w.ask_on}) <= today`;
          const holds = w.while && isAsked ? `(${w.while}) and ${isAsked}` : (isAsked ?? w.while);
          ck.waits.push({
            name,
            on: w.on,
            ...(who ? { who } : {}),
            ...(w.by ? { by: w.by, until: want(formula(w.by, p, k), "date", s, "`by`") } : {}),
            ...(w.ask_on ? { asked: want(formula(w.ask_on, p, k), "date", s, "`ask_on`") } : {}),
            ...(holds ? { while: want(formula(holds, p, k), "bool", s, "`while`") } : {}),
            ...(w.say ? { say: w.say } : {}),
          });
        });
    }
    if (d.posted && (d.stages || d.moves))
      problems.push(new Problem(at, "A posted record has no stages. It is added or reversed."));
    for (const [m, x] of Object.entries(d.moves ?? {}))
      guard(() => {
        const p = `${at}.moves.${m}`;
        for (const st of x.from)
          if (!ck.stages.includes(st))
            throw new Problem(p, `There is no stage "${st}".`, near(st, ck.stages));
        if (x.to !== "previous" && !ck.stages.includes(x.to))
          throw new Problem(p, `There is no stage "${x.to}".`, [
            ...near(x.to, ck.stages),
            "previous",
          ]);
        if (x.to === "previous" && !ck.stages.length)
          throw new Problem(p, "A kind with no stages can't move to `previous`.");
        needs(x.asks ?? [], p + ".asks");
        for (const f of needs(x.offers ?? [], p + ".offers")) {
          const fd = ck.fields[f]!.d;
          if (fd.type === "serial" || fd.auto || fd.part)
            throw new Problem(
              `${p}.offers`,
              `"${f}" is filled by the app, so a form can't offer it.`,
            );
          if (x.asks?.includes(f) || x.clears?.includes(f) || (x.sets && f in x.sets))
            throw new Problem(
              `${p}.offers`,
              `"${f}" is already asked for, set or cleared by this move.`,
            );
        }
        for (const f of needs(x.clears ?? [], p + ".clears")) {
          const fd = ck.fields[f]!.d;
          if (fd.type === "serial" || fd.part || fd.need)
            throw new Problem(`${p}.clears`, `"${f}" can't be cleared.`);
          if (x.asks?.includes(f) || (x.sets && f in x.sets))
            throw new Problem(
              `${p}.clears`,
              `"${f}" can't be both cleared and set in the same move.`,
            );
        }
        ck.sets[m] = needs(Object.keys(x.sets ?? {}), p + ".sets").map((name) => ({
          name,
          node: filling(ck.fields[name]!, x.sets![name]!, `${p}.sets.${name}`),
        }));
        checkWords(x.words, p + ".words");
        once(x.only_if, m, p + ".only_if");
        if (x.makes) {
          const mp = `${p}.makes`;
          const target = kindOf(x.makes.kind, `${mp}.kind`);
          declared(homes.get(k), target.name, `${mp}.kind`);
          const link = x.makes.link;
          // Rows of this very record: a mark for each student, on the test itself.
          const isOwnRow = target.part?.to === k && target.part.field === link;
          if (target.part && !isOwnRow)
            throw new Problem(
              `${mp}.kind`,
              `${target.name} is a part of ${target.part.to}. Make ${target.part.to} and copy parts under \`parts\`${target.part.to === k ? `, or name \`link: ${target.part.field}\` to add some to this one` : ""}.`,
            );
          if (link !== undefined) {
            const lf = target.fields[link];
            if (!lf || lf.ty.t !== "link" || (lf.ty.to !== k && lf.ty.to !== ANY))
              throw new Problem(
                `${mp}.link`,
                `${target.name} has no link "${link}" to ${k}.`,
                Object.values(target.fields)
                  .filter((f) => f.ty.t === "link" && (f.ty.to === k || f.ty.to === ANY))
                  .map((f) => f.name),
              );
          }
          if (x.makes.once && !link)
            throw new Problem(
              `${mp}.once`,
              "`once` needs `link` so the app can tell if one was already made.",
            );
          const fitCopy = (
            srcKind: string,
            dst: CKind,
            field: string,
            expr: string,
            fp: string,
            srcPartField?: string,
            dstPartField?: string,
            outer?: string,
          ) => {
            const tf = dst.fields[field];
            if (!tf)
              throw new Problem(
                fp,
                `${dst.name} has no field "${field}".`,
                near(field, Object.keys(dst.fields)),
              );
            if (tf.d.type === "serial" || tf.d.part)
              throw new Problem(fp, `"${field}" is filled by the app, so \`makes\` can't set it.`);
            const node = formula(expr, fp, srcKind, false, outer);
            if (
              node.ty.t === "choice" &&
              tf.ty.t === "choice" &&
              node.ty.of.some((v) => !(tf.ty as { of: string[] }).of.includes(v))
            )
              throw new Problem(fp, "Copies a choice that isn't one of its options.", tf.ty.of);
            const normCur = (t: T, pf?: string): T =>
              t.t === "money" && pf && t.cur === `@${pf}` ? { ...t, cur: "@" } : t;
            const srcTy = normCur(node.ty, srcPartField);
            const dstTy = normCur(tf.ty, dstPartField);
            same(dstTy, srcTy, { place: fp, stack: [] }, "copy into");
            return { name: field, node };
          };
          const each = eachOf(x.makes, target, k, mp);
          const withList = Object.entries(x.makes.with ?? {}).map(([field, expr]) => {
            if (field === link || field === each?.field)
              throw new Problem(
                `${mp}.with.${field}`,
                `"${field}" is already filled by \`${field === link ? "link" : "each"}\`.`,
              );
            const fp = `${mp}.with.${field}`;
            return each
              ? fitCopy(each.kind, target, field, expr, fp, undefined, undefined, k)
              : fitCopy(k, target, field, expr, fp);
          });
          let parts: Makes["parts"];
          if (x.makes.parts) {
            const pp = `${mp}.parts`;
            const srcPart = kindOf(x.makes.parts.from, `${pp}.from`);
            const dstPart = kindOf(x.makes.parts.to, `${pp}.to`);
            if (srcPart.part?.to !== k)
              throw new Problem(`${pp}.from`, `${srcPart.name} is not a part of ${k}.`);
            if (dstPart.part?.to !== target.name)
              throw new Problem(`${pp}.to`, `${dstPart.name} is not a part of ${target.name}.`);
            if (
              ck.cur !== target.cur &&
              Object.values(dstPart.fields).some((f) => f.ty.t === "money")
            )
              throw new Problem(
                pp,
                `${k} and ${target.name} don't share the same currency rule, so money parts can't be copied across.`,
              );
            parts = {
              from: srcPart.name,
              to: dstPart.name,
              fromField: srcPart.part.field,
              toField: dstPart.part.field,
              ...(x.makes.parts.where === undefined
                ? {}
                : { where: test(x.makes.parts.where, `${pp}.where`, srcPart.name) }),
              with: Object.entries(x.makes.parts.with).map(([field, expr]) =>
                fitCopy(
                  srcPart.name,
                  dstPart,
                  field,
                  expr,
                  `${pp}.with.${field}`,
                  srcPart.part!.field,
                  dstPart.part!.field,
                ),
              ),
            };
          }
          ck.makes[m] = {
            kind: target.name,
            link,
            once: x.makes.once === true,
            with: withList,
            ...(each ? { each } : {}),
            ...(parts ? { parts } : {}),
          };
        }
      });
    for (const f of Object.values(ck.fields))
      for (const stage of f.d.need_at ?? [])
        if (!ck.stages.includes(stage))
          problems.push(
            new Problem(
              `${at}.fields.${f.name}.need_at`,
              `There is no stage "${stage}".`,
              near(stage, ck.stages),
            ),
          );
    for (const one of ck.title)
      if (!names(k).includes(one))
        problems.push(new Problem(`${at}.title`, `${k} has no "${one}".`, near(one, names(k))));
    if (
      d.title !== undefined &&
      (ck.title.length < 1 || new Set(ck.title).size !== ck.title.length || ck.title.length > 2)
    )
      problems.push(
        new Problem(
          `${at}.title`,
          `A title is one name, or two different ones such as [product, branch].`,
        ),
      );
    if (d.repeats !== undefined) {
      const rep = d.repeats;
      guard(() => {
        const rp = `${at}.repeats`;
        if (typeof rep === "string") {
          if (!inUse)
            throw new Problem(
              rp,
              "Give `repeats` a date field (`on`) and an interval field (`every`), for example { on: due, every: repeat_every }. Set `when` if the kind has no `done`.",
            );
          if (ck.fields[rep]?.ty.t !== "date")
            throw new Problem(rp, "`repeats` names the date field that moves on.");
          ck.repeat = { on: rep, reads: [] };
          return;
        }
        if (d.posted) throw new Problem(rp, "A posted kind doesn't repeat on a move.");
        if (ck.fields[rep.on]?.ty.t !== "date")
          throw new Problem(`${rp}.on`, "`repeats.on` names the date field that moves on.");
        const ev = ck.fields[rep.every];
        const okEvery =
          ev &&
          ((ev.ty.t === "choice" && ev.ty.of.every(isInterval)) ||
            (ev.ty.t === "num" && (ev.ty.places ?? 0) === 0));
        if (!okEvery)
          throw new Problem(
            `${rp}.every`,
            "`repeats.every` must be a whole number of days or a choice of week, 2 weeks, month, quarter, year.",
          );
        const when = rep.when
          ? want(
              formula(rep.when, `${rp}.when`, k),
              "bool",
              { place: `${rp}.when`, stack: [] },
              "`when`",
            )
          : ck.done;
        if (!when)
          throw new Problem(
            rp,
            "`repeats` needs `when` (or `done` on the kind) so the app knows when to make the next one.",
          );
        ck.repeat = { on: rep.on, every: rep.every, when, roll: rep.roll, reads: [] };
      });
    }
    for (const f of Object.values(ck.fields))
      if (f.d.type === "serial" && f.d.at && !d.moves?.[f.d.at])
        problems.push(
          new Problem(
            `${at}.fields.${f.name}.at`,
            `There is no move "${f.d.at}".`,
            near(f.d.at, Object.keys(d.moves ?? {})),
          ),
        );
    const printed = new Set<string>();
    for (const f of Object.values(ck.fields))
      guard(() => {
        const { print } = f.d;
        if (print === undefined) return;
        const p = `${at}.fields.${f.name}.print`;
        const prints = [...printsOf(d, k).keys()];
        if (f.ty.t !== "file") throw new Problem(p, "Only a field for one file can keep a print.");
        if (d.posted)
          throw new Problem(p, "A posted record never changes, so it can't keep its print.");
        if (!prints.includes(print))
          throw new Problem(p, `${k} has no print called "${print}".`, near(print, prints));
        if (printed.has(print)) throw new Problem(p, `Another field already keeps "${print}".`);
        printed.add(print);
      });
  }
  for (const ck of Object.values(kinds))
    checkPrints(ck, {
      kindOf,
      declared: (k, place) => declared(ck.space, k, place),
      names,
      checkWords,
      guard,
    });
  closingsOf(kinds, {
    guard,
    declared: (k, to, place) => declared(homes.get(k), to, place),
    formula,
    test,
  });
  const figures: C["figures"] = named();
  for (const [f, src] of Object.entries(def.figures ?? {}))
    guard(() => {
      const place = `figures.${f}`,
        { node, late } = marked(formula(formulaOf(src), place, undefined, true), src, place);
      const days: boolean[] = [];
      walk(node, (n) => {
        if (n.op !== "agg" || n.link) return;
        days.push(!!n.on && !n.from);
        if (n.item?.op === "value" && onlyPosted(kinds, n.item))
          throw new Problem(
            place,
            `${n.kind}.${n.item.name} only adds up posted records. Add those records up here instead, so nothing that happens to ${n.kind} can hide them.`,
          );
      });
      figures[f] = {
        node,
        dated: days.length > 0 && days.every(Boolean),
        splits: [],
        ...(late === undefined ? {} : { late }),
        ...(typeof src === "object" && src.words !== undefined ? { words: src.words } : {}),
      };
    });
  const roles: C["roles"] = named();
  const sees: Array<{ kind: string; place: string; node: Node }> = [];
  for (const [r, grants] of Object.entries(def.roles ?? {})) {
    roles[r] = named();
    for (const [k, given] of Object.entries(grants)) {
      if (Array.isArray(given) && given.length === 0)
        problems.push(
          new Problem(`roles.${r}.${k}`, `Say which ${k} they open, or leave ${k} out.`),
        );
      for (const [at, g] of [given].flat().entries())
        guard(() => {
          const p = `roles.${r}.${k}${Array.isArray(given) ? `.${at + 1}` : ""}`,
            ck = kindOf(k, p),
            d = def.kinds[k]!;
          const can = [
            ...(d.posted ? ["add", "reverse"] : ["add", "edit"]),
            ...Object.keys(d.moves ?? {}),
          ];
          for (const x of g.do ?? [])
            if (!can.includes(x))
              throw new Problem(p + ".do", `${k} has nothing called "${x}".`, near(x, can));
          if (typeof g.show === "string" && g.show !== "all")
            throw new Problem(p + ".show", "`show` is all, or a list of names.", ["all"]);
          if (Array.isArray(g.show))
            for (const x of g.show)
              if (!names(k).includes(x))
                throw new Problem(p + ".show", `${k} has no "${x}".`, near(x, names(k)));
          for (const x of g.hides ?? [])
            if (!names(k).includes(x))
              throw new Problem(p + ".hides", `${k} has no "${x}".`, near(x, names(k)));
            else if (!Array.isArray(g.show) || g.show.includes(x))
              throw new Problem(
                p + ".hides",
                `This shows "${x}". List what it shows under show, without ${x}.`,
              );
          const full = g.in_full ?? [];
          for (const x of full)
            if (!ck.values[x])
              throw new Problem(
                p + ".in_full",
                `${k} has no worked-out value "${x}".`,
                near(x, Object.keys(ck.values)),
              );
          for (const x of g.fixed ?? [])
            if (!ck.fields[x] || (Array.isArray(g.show) && !g.show.includes(x)))
              throw new Problem(
                p + ".fixed",
                `${r} is shown no field "${x}" of ${k} to keep as it is.`,
                near(x, Array.isArray(g.show) ? g.show : Object.keys(ck.fields)),
              );
          if (ck.part)
            throw new Problem(
              p,
              `${k} are part of ${ck.part.to}, so leave them out here: a role that opens ${ck.part.to} opens them, and one that may edit ${ck.part.to} may add and change them. For a role that may only add them, use follows instead of part.`,
            );
          const see =
            g.see === "all"
              ? undefined
              : want(formula(g.see, p + ".see", k), "bool", { place: p, stack: [] }, "`see`");
          if (see) sees.push({ kind: k, place: `${p}.see`, node: see });
          roles[r]![k] = [
            ...(roles[r]![k] ?? []),
            {
              at: p,
              see,
              show: Array.isArray(g.show) ? new Set([...g.show, ...full]) : undefined,
              full: new Set(full),
              fixed: new Set(g.fixed ?? []),
              do: new Set(g.do ?? []),
            },
          ];
        });
    }
  }
  const also: C["also"] = named();
  for (const d of defs)
    for (const r of Object.keys(d?.roles ?? {})) {
      const more = alsoIn(d, r);
      if (more.length === 0) continue;
      const place = `${alone ? "" : `${d.space}: `}roles.${r}.${ALSO}`;
      const others = Object.keys(d.roles!).filter((other) => other !== r);
      for (const other of more)
        guard(() => {
          if (!others.includes(other))
            throw new Problem(
              place,
              other === r ? `${r} can't bring itself.` : `No role here is called "${other}".`,
              near(other, others),
            );
          if (alsoIn(d, other).length > 0)
            throw new Problem(
              place,
              `${other} brings other roles itself. Name those here instead of ${other}.`,
              [...alsoIn(d, other)],
            );
        });
      also[`${d.space}/${r}`] = more.map((other) => `${d.space}/${other}`);
      also[r] = [...new Set([...(also[r] ?? []), ...more])];
    }
  const lists: CList[] = [];
  const checkBlock = (
    x: Block,
    of: string | undefined,
    screenSpace: string | undefined,
    p: string,
  ) => {
    for (const n of x.record ?? [])
      if (!of || !names(of).includes(n))
        throw new Problem(
          p,
          of ? `${of} has no "${n}".` : "Say which kind this screen is `of` to show a record.",
          of ? near(n, names(of)) : [],
        );
    for (const n of x.lead ?? [])
      if (!x.record?.includes(n))
        throw new Problem(`${p}.lead`, `"${n}" isn't in this block's \`record\`.`, x.record ?? []);
    if ((x.lead?.length ?? 0) > MOST_LEAD)
      throw new Problem(`${p}.lead`, `A page leads with up to ${MOST_LEAD} things.`);
    const moves = of ? ["edit", "reverse", ...Object.keys(def.kinds[of]!.moves ?? {})] : [];
    const prints = Object.entries(def.kinds).flatMap(([k, d]) =>
      d.prints === undefined ? [] : [...printsOf(d, k).keys()],
    );
    for (const button of x.buttons ?? []) {
      const [verb, what = "", more] = button.split(" ");
      if ((verb === "add" || verb === "read") && what && !more) {
        kindOf(what, p);
        declared(screenSpace, what, p);
      } else if (verb === "print" && prints.includes(what) && !more) continue;
      else if (!moves.includes(button))
        throw new Problem(p, `Nothing here is called "${button}".`, [
          ...near(button, moves).slice(0, 3),
          "add a kind",
          "read a kind",
        ]);
    }
  };
  for (const [scr, blocks] of Object.entries(def.screens ?? {})) {
    const split = !alone ? scr.indexOf("__") : -1;
    const screenSpace = split === -1 ? undefined : scr.slice(0, split);
    const of = typeof blocks?.of === "string" ? blocks.of : undefined;
    if (of)
      guard(() => {
        kindOf(of, `screens.${scr}.of`);
        declared(screenSpace, of, `screens.${scr}.of`);
      });
    for (const [b, block] of Object.entries(blocks ?? {}))
      guard(() => {
        const p = `screens.${scr}.${b}`;
        const x = block as Block | string | null;
        if (b === "of" || b === "words" || x === null) return;
        if (typeof x === "string") throw new Problem(p, "This needs a block, such as a list.");
        checkBlock(x, of && kinds[of] ? of : undefined, screenSpace, p);
        for (const f of x.figures ?? []) {
          const raw =
            screenSpace !== undefined && f.startsWith(`${screenSpace}__`)
              ? f.slice(screenSpace.length + 2)
              : f;
          const m = /^(?:(\w+)\.)?(\w+)(?: (in|by) (\w+))?$/.exec(raw);
          const target = m?.[1] ?? screenSpace;
          const key = !m ? "" : alone ? m[2]! : `${target}__${m[2]!}`;
          if (!m || (alone && m[1] !== undefined) || !(def.figures ?? {})[key]) {
            const choices = Object.keys(def.figures ?? {}).map((one) => {
              if (alone || screenSpace === undefined) return one;
              return one.startsWith(`${screenSpace}__`)
                ? one.slice(screenSpace.length + 2)
                : one.replace("__", ".");
            });
            throw new Problem(p, `There is no figure "${raw}".`, near(raw, choices));
          }
          if (m[1] !== undefined && m[1] !== screenSpace && figures[key])
            walk(figures[key].node, (n) => {
              if (n.op === "agg") declared(screenSpace, n.kind, p);
            });
          const said = m[1] ? `${m[1]}.${m[2]}` : m[2]!;
          const fig = figures[key];
          if (
            m[3] === "in" &&
            !inUse &&
            // Only where sources were read; the check compiles again what already passed.
            kept !== undefined &&
            !(screenSpace !== undefined && kept.has(screenSpace)) &&
            !isFigurePeriod(m[4]!)
          )
            throw new Problem(p, `There is no period "${m[4]!}".`, [...FIGURE_PERIODS]);
          if (m[3] === "in" && fig?.dated === false)
            throw new Problem(
              p,
              `"${said}" has a part with no date, so it can't be split by period.`,
              [`add "on" to each part of figures.${said}`],
            );
          if (m[3] === "by") {
            const by = m[4]!;
            if (by === "month") {
              if (fig?.dated === false)
                throw new Problem(
                  p,
                  `"${said}" has a part with no date, so it can't be split by period.`,
                  [`add "on" to each part of figures.${said}`],
                );
            } else if (fig) {
              const aggs: Array<Extract<Node, { op: "agg" }>> = [];
              const findAggs = (node: Node) => {
                if (node.op === "agg") aggs.push(node);
                else for (const child of inside(node)) findAggs(child);
              };
              findAggs(fig.node);
              if (!aggs.length) throw new Problem(p, `"${said}" has nothing to split by "${by}".`);
              const SPLITTABLE = new Set(["choice", "text", "person", "link", "date"]);
              for (const agg of aggs) {
                const tk = kinds[agg.kind]!;
                const ty =
                  by === "stage"
                    ? tk.stages.length
                      ? ({ t: "choice", of: tk.stages } as T)
                      : undefined
                    : (tk.fields[by]?.ty ?? tk.values[by]?.node.ty ?? tk.facts[by]?.ty);
                if (!ty)
                  throw new Problem(
                    p,
                    `${agg.kind} has no "${by}" to split "${said}" by.`,
                    near(by, names(agg.kind)),
                  );
                if (!SPLITTABLE.has(ty.t) || (ty.t === "link" && ty.to === ANY))
                  throw new Problem(
                    p,
                    `"${said}" can't be split by "${by}" (${show(ty)}). Split by a choice, text, person, link, date, or stage.`,
                  );
              }
              if (!fig.splits.includes(by)) fig.splits.push(by);
            }
          }
        }
        if (!x.list) return;
        const listed = kindOf(x.list, p);
        declared(screenSpace, x.list, p);
        const all = names(x.list);
        const usual = all.filter((n) => !listed.facts[n]);
        const sort = x.sort?.replace(/^-/, "");
        for (const n of [...(x.show ?? []), ...[x.by, x.on, sort, x.total].flatMap((q) => q ?? [])])
          if (!all.includes(n)) throw new Problem(p, `${x.list} has no "${n}".`, near(n, all));
        // A value that is wrong itself has no type, and is named at its own place.
        const typeOf = (name: string): T | undefined =>
          name === "stage"
            ? { t: "choice", of: listed.stages }
            : (listed.fields[name] ?? listed.values[name]?.node ?? listed.facts[name])?.ty;
        const isList = (ty: T) => ["people", "texts", "links", "files"].includes(ty.t);
        const fitting = (key: "sort" | "total" | "on", needs: string, fits: (ty: T) => boolean) => {
          const name = key === "sort" ? sort : x[key];
          const ty = name === undefined ? undefined : typeOf(name);
          if (!ty || fits(ty)) return;
          throw new Problem(
            `${p}.${key}`,
            `\`${key}\` needs ${needs}, but ${name} is ${show(ty)}.`,
            all.filter((n) => {
              const other = typeOf(n);
              return !!other && fits(other);
            }),
          );
        };
        fitting("total", "a number or money", (ty) => ty.t === "num" || ty.t === "money");
        fitting("on", "a date", (ty) => ty.t === "date");
        fitting(
          "sort",
          "one value to go by",
          (ty) => !isList(ty) && !(ty.t === "money" && ty.cur === "each"),
        );
        lists.push({
          id: `${scr}.${b}`,
          kind: x.list,
          where: x.where
            ? want(
                formula(x.where, p + ".where", x.list),
                "bool",
                { place: p, stack: [] },
                "`where`",
              )
            : undefined,
          show: x.show ?? usual,
          sort,
          ...(x.sort?.startsWith("-") ? { down: true } : {}),
          total: x.total,
        });
      });
  }
  for (const k of Object.keys(kinds)) {
    const round = (at: string, seen: string[]): void => {
      if (seen.includes(at))
        throw new Problem(`kinds.${k}.follows`, "These kinds follow each other in a circle.");
      const ck = kinds[at]!;
      const ups = [...ck.follows, ...(ck.part ? [ck.part.field] : [])];
      for (const f of ups) round((ck.fields[f]!.ty as { to: string }).to, [...seen, at]);
    };
    guard(() => round(k, []));
  }
  // Who may see each record is asked again for every one a sum goes through.
  const wide = sees.filter((see) => allThrough(see.node).size > 0);
  if (wide.length > 0 && !inUse) {
    const through = new Map<string, string>();
    const goes = (place: string, node: Node, each = true) => {
      for (const kind of allThrough(node, each)) through.set(kind, place);
    };
    for (const [name, { node }] of Object.entries(figures)) goes(`figures.${name}`, node, false);
    for (const { id, where } of lists) if (where) goes(`screens.${id}.where`, where);
    for (const kind of Object.values(kinds))
      for (const { name, node } of Object.values(kind.values)) goes(`${kind.name}.${name}`, node);
    for (const { kind, place } of wide) {
      const by = through.get(kind);
      if (by !== undefined)
        problems.push(
          new Problem(
            place,
            `This goes through a whole list for each of ${kind}, and ${by} goes through all ${kind} for each record. Together that takes too long. Decide who sees one by its own fields or by what it links to.`,
          ),
        );
    }
  }
  const automations = defs.flatMap((d) =>
    uses.has(d?.space)
      ? readAutomations(
          d,
          alone ? "" : `${d.space}: `,
          {
            kinds,
            figures,
            names,
            figureKey: (name) => (alone ? name : `${d.space}__${name}`),
            aggregates: (node) => {
              const added: string[] = [];
              walk(node, (n) => void (n.op === "agg" && added.push(n.kind)));
              return added;
            },
          },
          guard,
        )
      : [],
  );
  const c: C = { def, kinds, figures, roles, also, lists, automations };
  if (!problems.length) problems.push(...waitProblems(c), ...closesProblems(c));
  const ruled =
    problems.length === 0 || (inUse && problems.every((one) => NO_RULE.test(one.place)));
  if (!ruled) c.unruled = true;
  if (ruled)
    for (const ck of Object.values(kinds)) {
      for (const r of [
        ...ck.rules,
        ...Object.values(ck.only).flat(),
        ...ck.closings.map((one) => one.rule),
      ])
        r.reads = reads(c, r.node, ck.name);
      for (const u of [ck.unique, ck.apart, ck.same])
        if (u)
          u.reads = [
            ...("fields" in u ? u.fields : u.by.flat()).map((name) => ({
              steps: [],
              kind: ck.name,
              name,
            })),
            ...["from", "to", "where"].flatMap((q) =>
              (u as any)[q] ? reads(c, (u as any)[q], ck.name) : [],
            ),
            ...("takesOver" in u && u.takesOver
              ? u.takesOver.flatMap((t) => [
                  { steps: [], kind: ck.name, name: t.name },
                  ...reads(c, t.node, ck.name),
                ])
              : []),
          ];
      if (ck.repeat?.when) ck.repeat.reads = reads(c, ck.repeat.when, ck.name);
      if (ck.repeat?.roll && !ck.repeat.reads.some((read) => read.name === "today"))
        problems.push(
          new Problem(
            `kinds.${ck.name}.repeats`,
            "Rolling a date forward needs a `when` that uses today.",
          ),
        );
      const always = [
        ...ck.rules.map((r) => [r.at, r.reads] as const),
        ["unique", ck.unique?.reads ?? []] as const,
        [ck.d.apart ? "apart" : "unique", ck.apart?.reads ?? []] as const,
        ["same", ck.same?.reads ?? []] as const,
      ];
      for (const [name, rs] of always)
        if (rs.some((r) => r.name === "today"))
          problems.push(
            new Problem(
              `kinds.${ck.name}.${name}`,
              "A rule can't read today or now: it would break with nobody doing anything. Ask it once with `only_if` on the add or the move.",
              ["only_if"],
            ),
          );
      for (const r of ck.rules) {
        // A plain rule is asked again only when what it reads changes, so a detail of the company set
        // since is never held against a record. Who saves is different every time.
        const outside = r.while
          ? setOutside({ kinds }, r.node)
          : asksWho({ kinds }, r.node)
            ? WHO
            : undefined;
        if (outside)
          problems.push(
            new Problem(
              `kinds.${ck.name}.${r.at}`,
              `This has to stay true whatever changes, but it goes by ${outside}, and nothing asks it again when that changes. Keep the answer on the record first, with \`start\` or a move's \`sets\`, and read that.${r.while ? "" : " Or ask it once, with `only_if` on the add or the move."}`,
              r.while ? [] : ["only_if"],
            ),
          );
      }
    }
  if (!problems.length) problems.push(...takesProblems(c, defs));
  return { c, problems };
}

/** The tests written in one place: one that goes by `called`, or several by name. */
export const testsIn = (
  from: OnlyIf | Record<string, OnlyIf> | undefined,
  called: string,
): ReadonlyArray<readonly [string, OnlyIf]> => {
  if (from === undefined) return [];
  return typeof from.is === "string"
    ? [[called, from as OnlyIf]]
    : Object.entries(from as Record<string, OnlyIf>);
};
const WHO = "who is making a change (`me`)";
/** What a formula stands on that changes without any record changing, apart from the day. */
export function setOutside(c: Pick<C, "kinds">, n: Node): string | undefined {
  if (n.op === "me") return WHO;
  if (n.op === "company") return `\`company.${n.name}\``;
  if (n.op === "workdays" || n.op === "add_workdays") return "the company's days off";
  if (n.op === "workhours" || n.op === "add_workhours") return "the company's working hours";
  if (n.op === "state_of") return "the company's country";
  if (n.op === "value") return setOutside(c, c.kinds[n.kind]!.values[n.name]!.node);
  for (const m of inside(n)) {
    const found = setOutside(c, m);
    if (found) return found;
  }
  return undefined;
}

/** Whether an answer depends on who is asking, itself or through a value it names. */
export function asksWho(c: Pick<C, "kinds">, n: Node): boolean {
  if (n.op === "me") return true;
  const named = n.op === "value" ? c.kinds[n.kind]?.values[n.name]?.node : undefined;
  return (named !== undefined && asksWho(c, named)) || inside(n).some((m) => asksWho(c, m));
}

/** Whether who somebody is can leave each of those a wait asks out of it, so that it asks nobody. */
export const canLeaveAllOut = (c: Pick<C, "kinds">, wait: Wait) =>
  wait.who === undefined && wait.while !== undefined && asksWho(c, wait.while);

/** What a sum's own parts read on the record it stands on. A sum further in has its own. */
const throughThis = (n: Node): Node[] =>
  n.op === "this" ? [n.x] : n.op === "agg" ? [] : inside(n).flatMap(throughThis);
/** The formulas directly inside this one. */
export const inside = (n: Node): Node[] => {
  switch (n.op) {
    case "via":
    case "this":
      return [n.x];
    case "agg":
      return [n.item, n.on, n.from, n.to, n.where, n.by, n.alsoBy, n.each].flatMap((x) => x ?? []);
    case "if":
      return [n.c, n.a, n.b];
    case "bin":
    case "cmp":
    case "has":
    case "and":
    case "or":
    case "days":
    case "workdays":
    case "add_workdays":
    case "workhours":
    case "add_workhours":
      return [n.a, n.b];
    case "in":
    case "not":
    case "round":
    case "blank":
    case "state_of":
    case "days_in":
      return [n.a];
    default:
      return [];
  }
};
export function walk(n: Node, f: (n: Node) => void) {
  f(n);
  for (const m of inside(n)) walk(m, f);
}
/** True when every amount in it comes from posted records, however it is filtered. */
function onlyPosted(kinds: Record<string, CKind>, n: Node): boolean {
  switch (n.op) {
    case "agg":
      return n.fn === "sum" && !n.by && !!kinds[n.kind]!.d.posted;
    case "value":
      return (
        !!kinds[n.kind]!.values[n.name] && onlyPosted(kinds, kinds[n.kind]!.values[n.name]!.node)
      );
    case "bin":
      return onlyPosted(kinds, n.a) && onlyPosted(kinds, n.b);
    case "round":
      return onlyPosted(kinds, n.a);
    case "if": {
      const z = (x: Node) => x.op === "lit" && x.v === 0;
      return (
        (z(n.a) || onlyPosted(kinds, n.a)) &&
        (z(n.b) || onlyPosted(kinds, n.b)) &&
        !(z(n.a) && z(n.b))
      );
    }
  }
  return false;
}
/** Everything a formula depends on, with the way there. This is how the records a write affects are found. */
export function reads(
  c: C,
  n: Node,
  kind: string,
  steps: Step[] = [],
  out: Read[] = [],
  /** Whether to go on into the values it names, or stop at their names. */
  into = true,
  outer?: { kind: string; steps: Step[] },
): Read[] {
  switch (n.op) {
    case "field":
      out.push({ steps, kind: n.kind, name: n.name });
      break;
    case "stage":
      out.push({ steps, kind: n.kind, name: "stage" });
      break;
    case "currency": {
      // Even the company's own currency is blank when the record it is asked of isn't there.
      out.push({ steps, kind: n.kind, name: "#" });
      if (n.cur === "home") break;
      let atKind = n.kind;
      const curSteps: Step[] = [...steps];
      for (const link of n.cur.startsWith("@") ? n.cur.slice(1).split(".").filter(Boolean) : []) {
        const ty = c.kinds[atKind]!.fields[link]?.ty;
        if (ty?.t !== "link") break;
        out.push({ steps: curSteps.slice(), kind: atKind, name: link });
        curSteps.push({ up: link, to: ty.to });
        out.push({ steps: curSteps.slice(), kind: ty.to, name: "#" });
        atKind = ty.to;
      }
      break;
    }
    case "fact":
      out.push({ steps, kind: n.kind, name: n.name });
      break;
    case "today":
    case "now":
      out.push({ steps, kind: "", name: "today" });
      break;
    case "company":
      if (DATED_COMPANY_DETAILS.has(n.name)) out.push({ steps, kind: "", name: "today" });
      break;
    case "value":
      if (into) reads(c, c.kinds[n.kind]!.values[n.name]!.node, n.kind, steps, out);
      else out.push({ steps, kind: n.kind, name: n.name });
      break;
    case "via":
      out.push({ steps, kind, name: n.link });
      reads(c, n.x, n.to, [...steps, { up: n.link, to: n.to }], out, into, outer);
      break;
    case "this":
      if (outer) reads(c, n.x, outer.kind, outer.steps, out, into);
      break;
    case "agg": {
      if (n.from) reads(c, n.from, kind, steps, out, into, outer);
      if (n.to) reads(c, n.to, kind, steps, out, into, outer);
      const s: Step[] = [...steps, n.link ? { down: n.kind, link: n.link } : { all: n.kind }];
      out.push({ steps: s, kind: n.kind, name: n.link ?? "#" });
      const nextOuter = kind ? { kind, steps } : outer;
      for (const x of [n.item, n.on, n.where, n.by, n.alsoBy, n.each])
        if (x) reads(c, x, n.kind, s, out, into, nextOuter);
      break;
    }
    default:
      for (const m of inside(n)) reads(c, m, kind, steps, out, into, outer);
  }
  return out;
}
