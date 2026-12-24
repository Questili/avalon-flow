import { formatAvalonMoney, type AvalonMoney } from "@t3tools/contracts";
import { stringify } from "yaml";

import { type FieldValue, isMoney } from "../movein/old/lists.ts";
import type { FieldDef } from "../lang.ts";
import type { Raw, Source } from "../types.ts";
import type { Brought } from "./bringOver.ts";

/** A field as it is written: these two are read off the definition, not by the language. */
type Written = FieldDef & { readonly long?: boolean; readonly agents?: boolean };

/** One value of an old entry, as plainly as it was stored. */
export type Given =
  | { readonly is: "text"; readonly value: string }
  | { readonly is: "long"; readonly value: string }
  | { readonly is: "texts"; readonly value: ReadonlyArray<string> }
  | { readonly is: "number"; readonly value: string }
  | { readonly is: "yesno"; readonly value: "yes" | "no" }
  | { readonly is: "day"; readonly value: string }
  | { readonly is: "moment"; readonly value: string }
  | { readonly is: "money"; readonly value: AvalonMoney }
  | { readonly is: "person"; readonly value: string }
  | { readonly is: "people"; readonly value: ReadonlyArray<string> }
  | { readonly is: "file"; readonly value: string }
  | { readonly is: "files"; readonly value: ReadonlyArray<string> }
  | { readonly is: "link"; readonly value: string; readonly to: string };
type Line = { readonly from: Brought["from"] };
export type OwnEntry = {
  readonly id: string;
  readonly title: string;
  readonly state: string;
  readonly currency: string | null;
  readonly values: ReadonlyMap<string, Given>;
  readonly since: number | null;
  readonly before: string | null;
  readonly from: Brought["from"];
  readonly steps: ReadonlyArray<{ readonly what: string; readonly ticked: boolean }>;
  /** What was recorded against it over time: a day, a number and where it came from. */
  readonly readings: ReadonlyArray<
    Line & { readonly day: string; readonly value: string; readonly source: string | null }
  >;
  readonly payments: ReadonlyArray<
    Line & {
      readonly id: string;
      readonly amount: number;
      readonly paidOn: string;
      readonly note: string | null;
      readonly withheld: boolean;
      readonly reversed: boolean;
    }
  >;
};
export type OwnField = {
  readonly key: string;
  readonly words: string;
  readonly type: string;
  readonly choices: ReadonlyArray<string>;
  /** The kind a link goes to, where the list says one. */
  readonly to?: string | undefined;
  /** Money and what the owner kept from people without Money. */
  readonly private: boolean;
};
export type OwnList = {
  readonly kind: string;
  readonly name: string;
  readonly noun: string;
  readonly states: ReadonlyArray<string>;
  readonly stateWords: Readonly<Record<string, string | undefined>>;
  /** The only ways from one state to another, when the list says which. */
  readonly moves: ReadonlyArray<{ readonly from: string; readonly to: string }> | undefined;
  /** Its fields as the list defines them, whether or not an entry uses one yet. */
  readonly fields: ReadonlyArray<OwnField>;
  readonly categories: ReadonlyArray<string>;
  readonly dueWords: string | undefined;
  readonly dateWords: string | undefined;
  readonly amount: boolean;
  readonly steps: boolean;
  readonly payments: boolean;
  /** A step is taken by one of the list's own actions, never by hand. */
  readonly acts: boolean;
  /** The whole team reads its shared entries. */
  readonly team: boolean;
  readonly entries: ReadonlyArray<OwnEntry>;
};

const STATE_WORDS: Record<string, string> = {
  open: "Open",
  doing: "In progress",
  waiting: "Waiting",
  done: "Done",
  dropped: "Dropped",
};
// Names the language reads as something else.
export const TAKEN: ReadonlySet<string> = new Set(
  "id stage me now today added_at added_by changed_at stage_since title and or not in has if on where blank count sum".split(
    " ",
  ),
);
export const nameFrom = (text: string, taken: ReadonlySet<string>) => {
  const plain = text
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+|_+$/g, "")
    .slice(0, 40);
  const base = plain === "" ? "field" : plain;
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base}_${n}`;
  return name;
};
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const wordsOf = (text: string) =>
  capital(
    text
      .replaceAll("_", " ")
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .toLowerCase(),
  );
const MOST_PLACES = 6;
export const placesIn = (value: string) => (value.split(".")[1] ?? "").length;
/** Whether a number field keeps this just as it was written ("007" isn't 7); if not, it stays text. */
export const exact = (value: string) =>
  /^(?!-0(\.0+)?$)-?(0|[1-9]\d*)(\.\d+)?$/.test(value) &&
  placesIn(value) <= MOST_PLACES &&
  Math.abs(Number(value)) * 10 ** MOST_PLACES <= Number.MAX_SAFE_INTEGER;

/** An amount with the currency it is in, said once: `USD $45.30`, `AED 315.00`. */
export const moneyWords = ({ minor, currency }: AvalonMoney) => {
  const said = formatAvalonMoney(BigInt(minor), currency, { cents: "always" });
  return said.includes(currency) ? said : `${currency} ${said}`;
};
const plainText = (one: Given): string =>
  one.is === "money"
    ? moneyWords(one.value)
    : Array.isArray(one.value)
      ? one.value.join(", ")
      : String(one.value);

const EMPTY: Readonly<Record<string, (one: OwnField) => FieldDef>> = {
  number: () => ({ type: "number", signed: true }),
  money: () => ({ type: "money", signed: true }),
  date: () => ({ type: "date" }),
  person: () => ({ type: "person", agents: true }) as Written,
  file: () => ({ type: "file" }),
  yesno: () => ({ type: "choice", of: ["yes", "no"] }),
  choice: (one) => ({ type: "choice", of: [...one.choices] }),
  link: (one) => ({ type: "link", to: one.to ?? "any record" }),
};

/** The one field that keeps every value given under a name; values of several sorts become text. */
export const fieldFor = (
  words: string,
  given: ReadonlyArray<Given>,
  listed?: OwnField,
): { readonly def: Written; readonly read: (one: Given) => Raw } => {
  const sorts = new Set(given.map((one) => one.is));
  const asText: ReturnType<typeof fieldFor> = { def: { words, type: "text" }, read: plainText };
  if (given.length === 0) {
    const made = listed && EMPTY[listed.type]?.(listed);
    if (made === undefined || made.of?.length === 0) return asText;
    return { def: { words, ...made }, read: plainText };
  }
  if (listed?.type === "choice" && sorts.size === 1 && sorts.has("text"))
    return {
      def: {
        words,
        type: "choice",
        of: [...new Set([...listed.choices, ...given.map(plainText)])],
      },
      read: plainText,
    };
  const many = sorts.has("texts") && [...sorts].every((one) => one === "texts" || one === "text");
  if (many)
    return {
      def: { words, type: "text", many: true },
      read: (one) => (Array.isArray(one.value) ? [...one.value] : [String(one.value)]),
    };
  const people =
    sorts.has("people") && [...sorts].every((one) => one === "people" || one === "person");
  if (people)
    return {
      def: { words, type: "person", agents: true, many: true },
      read: (one) => (Array.isArray(one.value) ? [...one.value] : [String(one.value)]),
    };
  if (sorts.has("files") && [...sorts].every((one) => one === "files" || one === "file"))
    return {
      def: { words, type: "file", many: true },
      read: (one) => (Array.isArray(one.value) ? [...one.value] : [String(one.value)]),
    };
  const days = [...sorts].every((one) => one === "day" || one === "moment");
  if (days)
    return {
      def: { words, type: "date", ...(sorts.has("moment") ? { time: true } : {}) },
      read: plainText,
    };
  if (sorts.size !== 1) return asText;
  const [first] = given;
  switch (first!.is) {
    case "long":
      return { def: { words, type: "text", long: true }, read: plainText };
    case "number":
      if (!given.every((one) => exact(plainText(one)))) return asText;
      return {
        def: {
          words,
          type: "number",
          signed: true,
          places: Math.max(...given.map((one) => placesIn(plainText(one)))),
        },
        read: (one) => Number(one.value),
      };
    case "yesno":
      return { def: { words, type: "choice", of: ["yes", "no"] }, read: plainText };
    case "money":
      return {
        def: { words, type: "money", signed: true },
        read: (one) => (one.is === "money" ? one.value.minor : null),
      };
    case "person":
      return { def: { words, type: "person", agents: true }, read: plainText };
    case "file":
      return { def: { words, type: "file" }, read: plainText };
    case "link": {
      const to = new Set(given.flatMap((one) => (one.is === "link" ? [one.to] : [])));
      return {
        def: { words, type: "link", to: to.size === 1 ? [...to][0]! : "any record" },
        read: plainText,
      };
    }
    default:
      return asText;
  }
};

/** The name a list's kind and Space get, clear of every other. */
export const ownKind = (id: string, taken: ReadonlySet<string>) =>
  nameFrom(id, new Set([...taken, ...TAKEN]));

export type OwnSpace = {
  readonly source: Source;
  readonly records: ReadonlyArray<Brought>;
};

/** What every entry of a list may hold beside the list's own fields, in the order a page shows it. */
const COMMON = [
  "amount",
  "due",
  "date",
  "ends",
  "category",
  "client",
  "project",
  "looks_after",
  "waiting_on",
  "repository",
] as const;
const DROPS = "to_dropped";
/** What only an owner changes of an entry on the team's list, or whoever holds it. */
const OWNERS_KEEP: ReadonlySet<string> = new Set([
  "due",
  "date",
  "ends",
  "category",
  "client",
  "project",
  "looks_after",
  "waiting_on",
  "repository",
  "private",
  "shared",
]);
const YES_NO = { type: "choice", of: ["yes", "no"], start: "'no'" };

/**
 * One of the company's own lists as a Space of its own, made from the list's definition: every
 * field, choice and stage it has, used or not, then its entries with their steps, readings and
 * payments. A list the team read keeps its shared entries readable, without its private fields.
 */
export const ownSpace = (list: OwnList, fresh: (kind: string) => string): OwnSpace => {
  const { kind } = list;
  const parts = {
    steps: `${kind}_steps`,
    readings: `${kind}_readings`,
    payments: `${kind}_payments`,
  };
  const names = new Set<string>([...TAKEN, "name", "notes", "private", "shared", ...COMMON]);
  const fields: Record<string, Written> = {
    name: { words: wordsOf(list.noun), type: "text", need: true },
  };
  const read = new Map<string, { readonly name: string; readonly read: (one: Given) => Raw }>();
  const closed = new Set<string>();
  const given = (key: string) => list.entries.flatMap((one) => one.values.get(key) ?? []);
  const put = (key: string, name: string, words: string, listed?: OwnField) => {
    const made = fieldFor(words, given(key), listed);
    fields[name] = made.def;
    read.set(key, { name, read: made.read });
    if (listed?.private === true || made.def.type === "money") closed.add(name);
  };
  const always: Readonly<Record<string, OwnField | undefined>> = {
    ...(list.amount ? { amount: common("amount", "money") } : {}),
    ...(list.dueWords === undefined ? {} : { due: common("due", "date") }),
    ...(list.dateWords === undefined ? {} : { date: common("date", "date") }),
    ...(list.categories.length === 0
      ? {}
      : { category: { ...common("category", "choice"), choices: list.categories } }),
    looks_after: common("looks_after", "person"),
  };
  for (const key of COMMON)
    if (always[key] !== undefined || given(key).length > 0)
      put(
        key,
        key,
        (key === "due" ? list.dueWords : key === "date" ? list.dateWords : undefined) ??
          wordsOf(key),
        always[key],
      );
  const listed = new Map(list.fields.map((one) => [`fields.${one.key}`, one]));
  for (const key of new Set([
    ...listed.keys(),
    ...list.entries.flatMap((one) =>
      [...one.values.keys()].filter((key) => key.startsWith("fields.")),
    ),
  ])) {
    const plain = key.slice("fields.".length);
    const name = nameFrom(plain, names);
    names.add(name);
    put(key, name, capital(listed.get(key)?.words ?? wordsOf(plain)), listed.get(key));
  }
  fields.notes = { words: "Notes", type: "text", long: true };
  read.set("notes", { name: "notes", read: plainText });
  fields.private = { words: "Owners only", ...YES_NO };
  read.set("private", { name: "private", read: plainText });
  if (list.team) {
    // One added to the team's list is the team's.
    fields.shared = { words: "Shared with the team", ...YES_NO, start: "'yes'" };
    read.set("shared", { name: "shared", read: plainText });
  }

  const states = [...new Set([...list.states, ...list.entries.map((one) => one.state)])];
  const stageWords = (one: string) => list.stateWords[one] ?? STATE_WORDS[one] ?? wordsOf(one);
  const moves = states.flatMap((to) => {
    const from = states.filter(
      (one) =>
        one !== to && (list.moves?.some((move) => move.from === one && move.to === to) ?? true),
    );
    return from.length === 0 ? [] : [{ to, from }];
  });
  const ended = states.filter((one) => one === "done" || one === "dropped");
  // What waits on somebody has to name them, so the field is needed there.
  const waits =
    fields.due !== undefined && list.entries.every((one) => one.values.has("looks_after"));
  if (waits) fields.looks_after = { ...fields.looks_after!, need: true };
  const made = {
    title: "name",
    words: {
      one: wordsOf(list.noun),
      many: list.name,
      add: `Add ${list.noun.toLowerCase()}`,
    },
    ...(list.payments || Object.values(fields).some((one) => one.type === "money")
      ? { currency: "own" }
      : {}),
    fields,
    stages: Object.fromEntries(states.map((one) => [one, { words: stageWords(one) }])),
    ...(moves.length > 0
      ? {
          moves: Object.fromEntries(
            moves.map(({ to, from }) => [`to_${to}`, { words: stageWords(to), from, to }]),
          ),
        }
      : {}),
    ...(ended.length > 0 && ended.length < states.length
      ? {
          done: `stage in (${ended.map((one) => `'${one}'`).join(", ")})`,
          ...(waits
            ? {
                waits: {
                  due: { on: "looks_after", by: "due", say: `${wordsOf(list.noun)} is due` },
                },
              }
            : {}),
        }
      : {}),
  };
  const kinds: Record<string, unknown> = { [kind]: made };
  const of = { words: wordsOf(list.noun), type: "link", to: kind, need: true, part: true };
  const has = {
    steps: list.steps || list.entries.some((one) => one.steps.length > 0),
    readings: list.entries.some((one) => one.readings.length > 0),
    payments: list.payments || list.entries.some((one) => one.payments.length > 0),
  };
  if (has.steps)
    kinds[parts.steps] = {
      title: "what",
      words: { one: "Step", many: "Steps", add: "Add step" },
      fields: {
        of,
        what: { words: "Step", type: "text", need: true },
        ticked: { words: "Done", ...YES_NO },
      },
    };
  const said = list.entries.flatMap((one) => one.readings);
  const numbers = said.every((one) => exact(one.value));
  if (has.readings)
    kinds[parts.readings] = {
      title: "day",
      words: { one: "Reading", many: "Readings", add: "Add reading" },
      fields: {
        of,
        day: { words: "Day", type: "date", need: true },
        value: numbers
          ? {
              words: "Value",
              type: "number",
              need: true,
              signed: true,
              places: Math.max(...said.map((one) => placesIn(one.value))),
            }
          : { words: "Value", type: "text", need: true },
        source: { words: "Came from", type: "text" },
      },
    };
  if (has.payments)
    kinds[parts.payments] = {
      title: "paid_on",
      words: { one: "Payment", many: "Payments", add: "Record payment" },
      currency: "of",
      fields: {
        of,
        amount: { words: "Amount", type: "money", need: true, signed: true },
        paid_on: { words: "Paid on", type: "date", need: true },
        note: { words: "Note", type: "text" },
        tax_held_back: { words: "Tax held back", ...YES_NO },
      },
    };
  const others = new Set(
    Object.values(fields).flatMap((one) =>
      one.type === "link" && one.to !== undefined && one.to !== "any record" ? [one.to] : [],
    ),
  );
  others.delete(kind);
  // Parts follow their entry to whoever opens it, so a list with payments is for Money readers only.
  const open = Object.keys(fields).filter((one) => !closed.has(one));
  const shared = "private = 'no' and shared = 'yes'";
  const onProject = fields.project?.to === "projects" ? "project.theirs = 'yes'" : undefined;
  const money = [
    ...(list.team ? ["shared = 'yes'"] : []),
    ...(onProject === undefined ? [] : [onProject]),
  ].join(" or ");
  const steps = list.acts ? [] : moves.map(({ to }) => `to_${to}`);
  const [archives, goesOn] = [
    steps.filter((one) => one === DROPS),
    steps.filter((one) => one !== DROPS),
  ];
  const roles = {
    // Everyone on the team keeps what an entry says and moves it on. Whoever holds it gives it
    // away, and only they or whoever made it drop it.
    ...(list.team && !has.payments
      ? {
          team: {
            also: ["keeps_entries", "gives_own", ...(archives.length > 0 ? ["drops_own"] : [])],
            [kind]: { see: shared, show: [...open, "stage"], do: ["add"] },
          },
          keeps_entries: {
            [kind]: {
              see: shared,
              show: open.filter((one) => !OWNERS_KEEP.has(one)),
              do: ["edit", ...goesOn],
            },
          },
          gives_own: {
            [kind]: { see: `${shared} and looks_after = me`, show: ["looks_after"], do: ["edit"] },
          },
          ...(archives.length > 0
            ? {
                drops_own: {
                  [kind]: {
                    see: `${shared} and (looks_after = me or added_by = me)`,
                    show: ["name"],
                    do: archives,
                  },
                },
              }
            : {}),
        }
      : {}),
    ...(money === ""
      ? {}
      : { project_lead: { [kind]: { see: `private = 'no' and (${money})`, do: [] } } }),
  };
  const def = {
    space: kind,
    name: list.name,
    ...(others.size === 0
      ? {}
      : { uses: Object.fromEntries([...others].toSorted().map((one) => [one, {}])) }),
    kinds,
    ...(Object.keys(roles).length === 0 ? {} : { roles }),
    screens: {
      home: {
        do: { buttons: [`add ${kind}`] },
        all: {
          list: kind,
          show: ["name", "stage", ...["due", "looks_after"].filter((one) => one in fields)],
        },
      },
      [`${kind}_one`]: {
        of: kind,
        top: { record: Object.keys(fields).filter((one) => one !== "name") },
        do: { buttons: [...(states.length > 1 ? states.map((one) => `to_${one}`) : []), "edit"] },
        ...(has.steps ? { steps: { list: parts.steps, show: ["what", "ticked"] } } : {}),
        ...(has.readings
          ? { readings: { list: parts.readings, show: ["day", "value", "source"] } }
          : {}),
        ...(has.payments
          ? { payments: { list: parts.payments, show: ["paid_on", "amount", "note"] } }
          : {}),
      },
    },
  };
  const records: Array<Brought> = [];
  for (const entry of list.entries) {
    const { id } = entry;
    const part = (
      name: string,
      cells: Brought["cells"],
      from: Brought["from"],
      more: { readonly id?: string; readonly currency?: string | null; reversed?: boolean } = {},
    ) =>
      records.push({
        id: more.id ?? fresh(name),
        kind: name,
        stage: null,
        currency: more.currency ?? null,
        cells: { of: id, ...cells },
        since: null,
        before: null,
        anchorDay: null,
        repeated: false,
        reversed: more.reversed ?? false,
        from,
      });
    records.push({
      id,
      kind,
      stage: entry.state,
      currency: entry.currency,
      cells: {
        name: entry.title,
        ...Object.fromEntries(
          [...entry.values].map(([key, value]) => {
            const field = read.get(key)!;
            return [field.name, field.read(value)];
          }),
        ),
      },
      since: entry.since,
      before: entry.before,
      anchorDay: null,
      repeated: false,
      reversed: false,
      from: entry.from,
    });
    for (const one of entry.steps)
      part(
        parts.steps,
        { what: one.what, ticked: one.ticked ? "yes" : "no" },
        {
          ...entry.from,
          key: null,
          closedAt: null,
        },
      );
    for (const one of entry.readings)
      part(
        parts.readings,
        { day: one.day, value: numbers ? Number(one.value) : one.value, source: one.source },
        one.from,
      );
    for (const one of entry.payments)
      part(
        parts.payments,
        {
          amount: one.amount,
          paid_on: one.paidOn,
          note: one.note,
          tax_held_back: one.withheld ? "yes" : "no",
        },
        one.from,
        { id: one.id, currency: entry.currency, reversed: one.reversed },
      );
  }
  return {
    source: { space: kind, version: 1, body: stringify(def, { aliasDuplicateObjects: false }) },
    records,
  };
};
const common = (key: string, type: string): OwnField => ({
  key,
  words: wordsOf(key),
  type,
  choices: [],
  private: false,
});

/** A field's value by what its list says it is, or by how it is stored when the list doesn't say. */
export const givenBy = (
  value: FieldValue,
  type: string | undefined,
  linkOf: (id: string) => { readonly id: string; readonly kind: string } | undefined,
): Given => {
  if (typeof value !== "string")
    return isMoney(value)
      ? { is: "money", value }
      : type === "person"
        ? { is: "people", value: value.map(bare) }
        : { is: type === "file" ? "files" : "texts", value };
  if (type === "number") return { is: "number", value };
  if (type === "yesno" && (value === "yes" || value === "no")) return { is: "yesno", value };
  if (type === "file") return { is: "file", value };
  if (type === "person" || value.startsWith("person:") || value.startsWith("agent:"))
    return { is: "person", value: bare(value) };
  if (type === "date" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return { is: "day", value };
  const link = type === "link" ? linkOf(value) : undefined;
  if (link !== undefined) return { is: "link", value: link.id, to: link.kind };
  return { is: "text", value };
};
const bare = (text: string) => (text.startsWith("person:") ? text.slice("person:".length) : text);
