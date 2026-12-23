import type { AvalonMoney } from "@t3tools/contracts";
import { stringify } from "yaml";

import { type FieldValue, isMoney } from "../../work/lists.ts";
import type { FieldDef } from "../lang.ts";
import type { Raw, Source } from "../types.ts";
import type { Brought } from "./bringOver.ts";

/** A field as it is written: these two are read off the definition, not by the language. */
type OwnField = FieldDef & { readonly long?: boolean; readonly agents?: boolean };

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
  | { readonly is: "link"; readonly value: string; readonly to: string };
export type OwnEntry = {
  readonly id: string;
  readonly title: string;
  readonly state: string;
  readonly currency: string | null;
  readonly values: ReadonlyMap<string, Given>;
  readonly since: number | null;
  readonly from: Brought["from"];
  /** What was recorded against it over time: a day, a number and where it came from. */
  readonly readings: ReadonlyArray<{
    readonly day: string;
    readonly value: string;
    readonly source: string | null;
    readonly from: Brought["from"];
  }>;
};
export type OwnList = {
  readonly kind: string;
  readonly name: string;
  readonly noun: string;
  readonly states: ReadonlyArray<string>;
  readonly stateWords: Readonly<Record<string, string | undefined>>;
  readonly fieldWords: ReadonlyMap<string, string>;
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
const TAKEN: ReadonlySet<string> = new Set(
  "id stage me now today added_at added_by changed_at stage_since title and or not in has if on where blank count sum".split(
    " ",
  ),
);
const nameFrom = (text: string, taken: ReadonlySet<string>) => {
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
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const wordsOf = (text: string) =>
  capital(
    text
      .replaceAll("_", " ")
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .toLowerCase(),
  );
const MOST_PLACES = 6;
const placesIn = (value: string) => (value.split(".")[1] ?? "").length;
/** Whether a number field keeps this exact number; if not, it stays as the text it was. */
const exact = (value: string) =>
  /^-?\d+(\.\d+)?$/.test(value) &&
  placesIn(value) <= MOST_PLACES &&
  Math.abs(Number(value)) * 10 ** MOST_PLACES <= Number.MAX_SAFE_INTEGER;

const plainText = (one: Given): string =>
  one.is === "money"
    ? `${one.value.currency} ${one.value.minor}`
    : Array.isArray(one.value)
      ? one.value.join(", ")
      : String(one.value);

/** The one field that keeps every value given under a name; values of several sorts become text. */
const fieldFor = (
  words: string,
  given: ReadonlyArray<Given>,
): { readonly def: OwnField; readonly read: (one: Given) => Raw } => {
  const sorts = new Set(given.map((one) => one.is));
  const asText: ReturnType<typeof fieldFor> = { def: { words, type: "text" }, read: plainText };
  const many = sorts.has("texts") && [...sorts].every((one) => one === "texts" || one === "text");
  if (many)
    return {
      def: { words, type: "text", many: true },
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
    case "people":
      return {
        def: { words, type: "person", agents: true, many: true },
        read: (one) => (Array.isArray(one.value) ? [...one.value] : null),
      };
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

/**
 * One of the company's own lists as a Space of its own: its entries, its words, its stages and what
 * was recorded against each entry. No role reads it, so only owners do until they share it.
 */
export const ownSpace = (list: OwnList, fresh: (kind: string) => string): OwnSpace => {
  const { kind } = list;
  const readings = `${kind}_readings`;
  const names = new Set<string>(TAKEN);
  const fields: Record<string, OwnField> = {
    name: { words: wordsOf(list.noun), type: "text", need: true },
  };
  names.add("name");
  const read = new Map<string, { readonly name: string; readonly read: (one: Given) => Raw }>();
  const keys = [...new Set(list.entries.flatMap((one) => [...one.values.keys()]))];
  for (const key of keys) {
    const given = list.entries.flatMap((one) => one.values.get(key) ?? []);
    // The list's own fields come as `fields.x`, so one named like a common field stays apart.
    const plain = key.replace(/^fields\./, "");
    const { def, read: reads } = fieldFor(
      capital(list.fieldWords.get(key) ?? wordsOf(plain)),
      given,
    );
    const name = nameFrom(plain, names);
    names.add(name);
    fields[name] = def;
    read.set(key, { name, read: reads });
  }
  const states = [...new Set([...list.states, ...list.entries.map((one) => one.state)])];
  const ended = states.filter((one) => one === "done" || one === "dropped");
  const has = (key: string) => read.get(key)?.name;
  const due = has("due");
  const holder = has("looks_after");
  // What waits on somebody has to name them, so the field is needed there.
  const waits =
    due !== undefined &&
    holder !== undefined &&
    list.entries.every((one) => one.values.has("looks_after"));
  if (waits) fields[holder] = { ...fields[holder]!, need: true };
  const made = {
    title: "name",
    words: {
      one: wordsOf(list.noun),
      many: list.name,
      add: `Add ${list.noun.toLowerCase()}`,
    },
    ...(Object.values(fields).some((one) => one.type === "money") ? { currency: "own" } : {}),
    fields,
    stages: Object.fromEntries(
      states.map((one) => [
        one,
        { words: list.stateWords[one] ?? STATE_WORDS[one] ?? wordsOf(one) },
      ]),
    ),
    ...(states.length > 1
      ? {
          moves: Object.fromEntries(
            states.map((one) => [
              `to_${one}`,
              {
                words: list.stateWords[one] ?? STATE_WORDS[one] ?? wordsOf(one),
                from: states.filter((other) => other !== one),
                to: one,
              },
            ]),
          ),
        }
      : {}),
    ...(ended.length > 0 && ended.length < states.length
      ? {
          done: `stage in (${ended.map((one) => `'${one}'`).join(", ")})`,
          ...(waits
            ? { waits: { due: { on: holder, by: due, say: `${wordsOf(list.noun)} is due` } } }
            : {}),
        }
      : {}),
  };
  const kinds: Record<string, unknown> = { [kind]: made };
  const said = list.entries.flatMap((one) => one.readings);
  const numbers = said.every((one) => exact(one.value));
  if (said.length > 0)
    kinds[readings] = {
      title: "day",
      words: { one: "Reading", many: "Readings", add: "Add reading" },
      fields: {
        of: { words: wordsOf(list.noun), type: "link", to: kind, need: true, part: true },
        day: { words: "Day", type: "date", need: true },
        value: numbers
          ? {
              words: "Value",
              type: "number",
              need: true,
              places: Math.max(...said.map((one) => placesIn(one.value))),
            }
          : { words: "Value", type: "text", need: true },
        source: { words: "Came from", type: "text" },
      },
    };
  const others = new Set(
    Object.values(fields).flatMap((one) =>
      one.type === "link" && one.to !== undefined && one.to !== "any record" ? [one.to] : [],
    ),
  );
  others.delete(kind);
  const def = {
    space: kind,
    name: list.name,
    ...(others.size === 0
      ? {}
      : { uses: Object.fromEntries([...others].toSorted().map((one) => [one, {}])) }),
    kinds,
    screens: {
      home: {
        do: { buttons: [`add ${kind}`] },
        all: {
          list: kind,
          show: ["name", "stage", ...[due, holder].filter((one) => one !== undefined)],
        },
      },
      [`${kind}_one`]: {
        of: kind,
        top: { record: Object.keys(fields).filter((one) => one !== "name") },
        ...(states.length > 1 ? { do: { buttons: states.map((one) => `to_${one}`) } } : {}),
        ...(said.length > 0
          ? { readings: { list: readings, show: ["day", "value", "source"] } }
          : {}),
      },
    },
  };
  const records: Array<Brought> = [];
  for (const entry of list.entries) {
    const { id } = entry;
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
      reversed: false,
      from: entry.from,
    });
    for (const one of entry.readings)
      records.push({
        id: fresh(readings),
        kind: readings,
        stage: null,
        currency: null,
        cells: {
          of: id,
          day: one.day,
          value: numbers ? Number(one.value) : one.value,
          source: one.source,
        },
        since: null,
        reversed: false,
        from: one.from,
      });
  }
  return { source: { space: kind, version: 1, body: stringify(def) }, records };
};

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
        : { is: "texts", value };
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
