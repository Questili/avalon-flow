import type {
  AvalonEngineTransferColumn,
  AvalonEngineTransferField,
} from "@t3tools/contracts/avalonEngineTransfer";

import { cutText } from "../../text.ts";
import { fold, matchName } from "../../work/nameMatch.ts";
import { ANY, type C, type CKind } from "../lang.ts";
import type { Rights } from "../service/rights.ts";
import { isOurs, numberFields, patternOf } from "../serials.ts";
import { stageLabels } from "../service/shapes.ts";
import { kindWords, labelOf, optionLabel } from "../service/words.ts";
import { isShortFor, numbersRecord } from "./groups.ts";
import { wayTo } from "./ways.ts";

const AS_ALIASES: Readonly<Record<string, ReadonlyArray<string>>> = {
  email: ["email", "e mail", "email address", "mail", "emails"],
  phone: [
    "phone",
    "phone number",
    "mobile",
    "telephone",
    "tel",
    "cell",
    "phones",
    "whatsapp",
    "contact no",
    "contact number",
    "mob",
    "ph",
  ],
  address: ["address", "street address", "billing address", "postal address"],
  web: ["website", "web", "url", "link", "site"],
  place: ["state", "state name", "state code"],
  postcode: ["postcode", "postal code", "zip", "zip code", "pin", "pin code", "pincode"],
};

/** What a sheet calls a value of this kind when it says no more; taken only where one field fits. */
const PLAIN_WORDS: Partial<Record<AvalonEngineTransferField["kind"], ReadonlyArray<string>>> = {
  money: ["amount", "total", "value", "price", "cost", "sum", "fee"],
  date: ["date", "day", "on"],
  datetime: ["date", "time", "when", "date and time"],
  person: ["person", "owner", "who", "assignee", "assigned to"],
  number: ["number", "quantity", "qty", "count"],
};
/** Words sheets use for one another, whatever the field itself is called. */
const SAME_WORDS = [
  ["due", "due date", "due by", "due on", "deadline"],
  ["quantity", "qty"],
  ["role", "designation", "job title", "position"],
  ["rate", "unit price", "price"],
];
export const TITLE_WORDS = [
  "name",
  "title",
  "subject",
  "description",
  "what",
  "item",
  "item name",
  "particulars",
];
/** What a sheet calls the firm a person is at, when the plain "Name" beside it is the person's. */
export const FIRM = ["company", "company name", "organisation", "organization", "firm", "business"];
const LONG_WORDS = [
  "notes",
  "note",
  "remarks",
  "remark",
  "comments",
  "comment",
  "description",
  "details",
];

const fieldKindOf = (
  field: CKind["fields"][string],
): AvalonEngineTransferField["kind"] | undefined => {
  switch (field.ty.t) {
    case "text":
      return "text";
    case "texts":
      return "texts";
    case "num":
      return "number";
    case "money":
      return "money";
    case "date":
      return field.ty.time ? "datetime" : "date";
    case "choice":
      return "choice";
    case "person":
      return "person";
    case "people":
      return "people";
    case "link":
      return "link";
    case "links":
      return "links";
    case "bool":
      return "yesno";
    default:
      return undefined;
  }
};

/**
 * Every target field of `kindName` this person may fill when importing, derived purely from the
 * compiled definition and their roles. With `numbered`, also the numbers its records already had, where
 * this person may do what gives them: only an import takes those.
 */
export const transferFields = (
  c: C,
  rights: Rights,
  kindName: string,
  numbered = false,
): ReadonlyArray<AvalonEngineTransferField> => {
  const kind = c.kinds[kindName];
  if (kind === undefined) return [];
  const fields: Array<AvalonEngineTransferField> = [];
  const said = (name: string) =>
    kind.fields[name] !== undefined &&
    !kind.fields[name].d.auto &&
    rights.fills(kindName, "add", name);
  const way = (to: string | undefined, giving: ReadonlyArray<string>) =>
    wayTo(kind, (move) => rights.may(kindName, move), to, giving, said);
  const giving = new Map(
    (numbered ? numberFields(kind) : []).flatMap(({ name, d }) => {
      const by = d.at === undefined ? [] : [d.at];
      return rights.reads(kindName, name) && way(undefined, by) ? [[name, by]] : [];
    }),
  );
  const starts = new Set(
    kind.stages.filter((stage) =>
      [[], ...giving.values()].some((by) => way(stage, by) !== undefined),
    ),
  );
  for (const field of Object.values(kind.fields)) {
    if (field.d.auto) continue;
    if (
      field.d.type === "serial"
        ? !giving.has(field.name)
        : !rights.fills(kindName, "add", field.name)
    )
      continue;
    if (field.d.need_at && !field.d.need_at.some((stage) => starts.has(stage))) continue;
    if (
      (field.ty.t === "link" || field.ty.t === "links") &&
      field.ty.to !== ANY &&
      !rights.opens(field.ty.to)
    )
      continue;
    const mappedKind = fieldKindOf(field);
    if (mappedKind === undefined) continue;
    const label = labelOf(field.name, field.d as { words?: unknown });
    const choices =
      field.ty.t === "choice"
        ? field.ty.of.map((id) => ({ id, label: optionLabel(id, field.d as { words?: unknown }) }))
        : undefined;
    const linkKind =
      (field.ty.t === "link" || field.ty.t === "links") && field.ty.to !== ANY
        ? field.ty.to
        : undefined;
    fields.push({
      name: field.name,
      label,
      kind: mappedKind,
      need: field.d.need === true,
      hasStart: field.start !== undefined,
      ...(choices === undefined ? {} : { choices }),
      ...(linkKind === undefined ? {} : { linkKind }),
    });
  }
  if (kind.cur === "@") {
    fields.push({
      name: "currency",
      label: "Currency",
      kind: "currency",
      need: false,
      hasStart: true,
    });
  }
  if (starts.size > 1)
    fields.push({
      name: "stage",
      label: "Stage",
      kind: "stage",
      need: false,
      hasStart: true,
      choices: stageLabels(kind).filter((one) => starts.has(one.id)),
    });
  return fields;
};

const isMultiTarget = (field: AvalonEngineTransferField) =>
  field.kind === "texts" || field.kind === "people" || field.kind === "links";

/** Rows enough to tell what a column holds, and how many of them have to fit. */
const LOOKED_AT = 50;
const FITS_ENOUGH = 0.8;
/** Fields that hold the same sort of thing, so what is in a column can't tell one from another. */
const familyOf = ({ name, kind, choices }: AvalonEngineTransferField) =>
  kind === "date" || kind === "datetime"
    ? "date"
    : kind === "number" || kind === "money"
      ? "amount"
      : kind === "person" || kind === "people"
        ? "person"
        : // A column of yes and no says nothing of what it is about.
          kind === "choice" && !(choices ?? []).some((one) => fold(one.label) === "yes")
          ? name
          : undefined;

/** Guesses column mappings from a kind's own words, then from what is in the columns left over. */
export const guessColumns = (
  written: ReadonlyArray<string>,
  rows: ReadonlyArray<{ readonly cells: ReadonlyArray<string> }>,
  all: ReadonlyArray<AvalonEngineTransferField>,
  c: C,
  kindName: string,
  fits: (field: AvalonEngineTransferField, cell: string, header: string) => boolean,
  /** For what belongs to the record a row is about: only what a column's name or its addresses say. */
  beside = false,
): ReadonlyArray<AvalonEngineTransferColumn> => {
  // "Total (INR)", as an export heads its money, is Total.
  const headers = written.map((header) => header.replace(/\s*\([A-Z]{3}\)\s*$/, ""));
  const kind = c.kinds[kindName];
  const numbers = kind === undefined ? [] : numberFields(kind);
  const isNumber = (name: string) => numbers.some((one) => one.name === name);
  const fields = all.filter((field) => !isNumber(field.name));
  const own = kindWords(kindName, (kind?.d ?? {}) as { words?: unknown });
  const ownWords = ["of", "the", ...fold(`${own.one} ${own.many}`).split(" ")];
  /** What a column's name says beside the kind's own: "Invoice date" is a date, and so is "Inv date". */
  const bareOf = (header: string) =>
    fold(header)
      .split(" ")
      .filter((word) => !ownWords.some((one) => isShortFor(word, one)))
      .join(" ");
  const taken = new Set<string>();
  const aliases = fields.map((field) => {
    const defField = kind?.fields[field.name];
    const words = new Set<string>([fold(field.name), fold(field.label)]);
    if (field.name === "currency") {
      words.add("currency");
      words.add("currency code");
    }
    if (field.name === "stage") {
      words.add("stage");
      words.add("status");
    }
    const asHint = defField?.d.as;
    if (asHint && AS_ALIASES[asHint]) {
      for (const alias of AS_ALIASES[asHint]!) words.add(alias);
    }
    if (field.linkKind && c.kinds[field.linkKind]) {
      const kw = kindWords(field.linkKind, c.kinds[field.linkKind]!.d as { words?: unknown });
      words.add(fold(kw.one));
      words.add(fold(`${kw.one} name`));
      words.add(fold(field.linkKind));
    }
    for (const alike of SAME_WORDS)
      if (alike.includes(fold(field.label))) for (const word of alike) words.add(word);
    words.delete("");
    return { field, words };
  });

  const sampleOf = (index: number) =>
    cutText(
      rows
        .map((row) => row.cells[index] ?? "")
        .find((one) => one.trim() !== "")
        ?.trim() ?? "",
      80,
      { mark: "", trimEnd: true },
    );

  const heldIn = headers.map((_, index) =>
    rows.slice(0, LOOKED_AT).flatMap((row) => row.cells[index]?.trim() || []),
  );
  const holds = (field: AvalonEngineTransferField, index: number) => {
    const cells = heldIn[index]!;
    return (
      cells.length > 0 &&
      cells.filter((cell) => fits(field, cell, headers[index]!)).length >=
        cells.length * FITS_ENOUGH
    );
  };
  /** A name alone is no match where nothing in the column could be that field's value. */
  const couldHold = (field: AvalonEngineTransferField, index: number) => {
    const cells = heldIn[index]!;
    if (kind?.fields[field.name] === undefined) return true;
    return cells.length === 0 || cells.some((cell) => fits(field, cell, headers[index]!));
  };

  // Pass 1: exact alias match, then Pass 2: fuzzy name match on remaining columns.
  const targets: Array<string> = headers.map(() => "skip");
  const guessed: Array<boolean> = headers.map(() => false);

  // A number goes by what the sheet calls its records' numbers, or by being written as the app does.
  for (const field of all.filter(({ name }) => isNumber(name))) {
    const pattern = patternOf(kind!.fields[field.name]!.d);
    const alone = numbers.length === 1;
    const says: ReadonlyArray<(header: string, index: number) => boolean> = [
      // One that is called a number is it, whatever is wrong with some of what it holds.
      (header, index) =>
        ([fold(field.name), fold(field.label)].includes(fold(header)) ||
          (alone && numbersRecord(header, own))) &&
        couldHold(field, index),
      (header, index) =>
        alone && fold(header) !== "" && bareOf(header) === "" && holds(field, index),
      (_, index) =>
        /\p{L}/u.test(pattern.replace(/\{\w+\}/g, "")) &&
        heldIn[index]!.length > 0 &&
        heldIn[index]!.filter((cell) => isOurs(pattern, cell)).length >=
          heldIn[index]!.length * FITS_ENOUGH,
    ];
    for (const say of says) {
      const index = headers.findIndex((header, at) => targets[at] === "skip" && say(header, at));
      if (index < 0) continue;
      targets[index] = field.name;
      guessed[index] = true;
      break;
    }
  }

  headers.forEach((header, index) => {
    const folded = fold(header);
    if (folded === "" || targets[index] !== "skip") return;
    const hit = aliases.find(
      ({ field, words }) => (isMultiTarget(field) || !taken.has(field.name)) && words.has(folded),
    );
    if (hit !== undefined) {
      targets[index] = hit.field.name;
      guessed[index] = true;
      if (!isMultiTarget(hit.field)) taken.add(hit.field.name);
    }
  });

  headers.forEach((header, index) => {
    if (targets[index] !== "skip") return;
    const folded = fold(header);
    // One letter begins too many words to mean any.
    if (folded.length < 2) return;
    const remaining = fields
      .filter((field) => isMultiTarget(field) || !taken.has(field.name))
      .filter((field) => couldHold(field, index))
      .map((field) => ({ field, name: field.label }));
    const matched = matchName(header, remaining);
    if (matched._tag === "found") {
      targets[index] = matched.item.field.name;
      guessed[index] = true;
      if (!isMultiTarget(matched.item.field)) taken.add(matched.item.field.name);
      return;
    }
    // Check substring against `as` hints (e.g. "Work email", "Mobile phone").
    const padded = ` ${folded} `;
    const byAs = fields.find((field) => {
      if (!isMultiTarget(field) && taken.has(field.name)) return false;
      const asHint = kind?.fields[field.name]?.d.as;
      if (!asHint || !AS_ALIASES[asHint]) return false;
      // An "Email address" or a "Website address" is no place.
      if (asHint === "address" && / (?:e ?mail|web|website|url) /.test(padded)) return false;
      return AS_ALIASES[asHint]!.some((alias) => padded.includes(` ${alias} `));
    });
    if (byAs !== undefined) {
      targets[index] = byAs.name;
      guessed[index] = true;
      if (!isMultiTarget(byAs)) taken.add(byAs.name);
    }
  });

  // Where a record is only numbered, the one text it can't be without is what people call it by.
  const texts = fields.filter((field) => field.kind === "text" && field.need && !field.hasStart);
  const called = fields.some((field) => field.name === kind?.title[0])
    ? kind?.title[0]
    : texts.length === 1
      ? texts[0]!.name
      : undefined;
  // Last, a plain word such as "Amount", where only one field left could hold it.
  headers.forEach((header, index) => {
    if (targets[index] !== "skip") return;
    const folded = fold(header);
    const left = fields.filter((field) => !isMultiTarget(field) && !taken.has(field.name));
    const title = left.find((field) => field.name === called);
    // A plain "Date" is the day it happened, where the Space offers today for one of them.
    const bare = bareOf(header);
    const usual =
      bare === "date"
        ? Object.values(kind?.fields ?? {}).filter(
            ({ d, ty }) => ty.t === "date" && !d.auto && /^(?:today|now)$/.test(String(d.suggest)),
          )
        : [];
    const alike = left.filter((field) =>
      usual.length === 1
        ? field.name === usual[0]!.name
        : kind?.fields[field.name]?.d.long === true
          ? LONG_WORDS.includes(folded)
          : PLAIN_WORDS[field.kind]?.includes(folded) === true,
    );
    const only =
      alike.length > 1
        ? alike.filter((field) =>
            [...LONG_WORDS, ...(PLAIN_WORDS[field.kind] ?? [])].includes(fold(field.label)),
          )
        : alike;
    // "Client name", and "Client" by itself, name a client; so does "Contact person" a contact.
    const named =
      TITLE_WORDS.includes(bare) || bare === "" || (bare === "person" && bare !== folded);
    // Under a kind's bare name stands whatever reaches it: a number, an address, else its name.
    const reached =
      beside && folded !== "" && bare === "" && !heldIn[index]!.some((cell) => /\p{L}/u.test(cell))
        ? fields.find((field) => kind?.fields[field.name]?.d.as && holds(field, index))
        : undefined;
    const hit = reached
      ? reached
      : title !== undefined && named
        ? title
        : only.length === 1
          ? only[0]
          : undefined;
    if (hit === undefined || folded === "") return;
    targets[index] = hit.name;
    guessed[index] = true;
    if (!isMultiTarget(hit)) taken.add(hit.name);
  });

  // What is in a column says what it is, where as many columns fit as fields are still needed.
  const left = fields.filter((field) => !taken.has(field.name) && !targets.includes(field.name));
  /** Text written one way, such as an email address, tells itself apart too. */
  const familyIn = (field: AvalonEngineTransferField) => {
    const written = field.kind === "text" || field.kind === "texts";
    const as = written ? kind?.fields[field.name]?.d.as : undefined;
    return as === "place"
      ? undefined
      : as === undefined || as === "phone" || fits(field, "x", "")
        ? beside
          ? undefined
          : familyOf(field)
        : as;
  };
  for (const [family, some] of Map.groupBy(left, familyIn)) {
    if (family === undefined) continue;
    const needed = some.filter((field) => field.need && !field.hasStart);
    const want = needed.length > 0 ? needed : some;
    const others = left.filter((field) => familyIn(field) !== family);
    const found = headers.flatMap((_, index) =>
      targets[index] === "skip" &&
      want.every((field) => holds(field, index)) &&
      !others.some((field) => familyIn(field) !== undefined && holds(field, index))
        ? [index]
        : [],
    );
    // Two days are read in the order the Space asks for them; two amounts could be either.
    if (found.length !== want.length || (want.length > 1 && family !== "date")) continue;
    for (const [at, index] of found.entries()) {
      targets[index] = want[at]!.name;
      guessed[index] = true;
      taken.add(want[at]!.name);
    }
  }

  // A record that must have a name goes by its firm, else the first column of words of each row's own.
  const title = fields.find((field) => field.name === kind?.title[0]);
  const waits = fields.some(
    (field) => field.need && field.kind === "link" && !taken.has(field.name),
  );
  if (
    !beside &&
    title?.need === true &&
    title.kind === "text" &&
    !taken.has(title.name) &&
    !waits
  ) {
    const looked = Math.min(rows.length, LOOKED_AT);
    const names = headers.flatMap((_, index) => {
      const cells = heldIn[index]!;
      return targets[index] === "skip" &&
        cells.length === looked &&
        new Set(cells).size >= looked * FITS_ENOUGH &&
        cells.every((cell) => /\p{L}{2}/u.test(cell))
        ? [index]
        : [];
    });
    const at = names.find((index) => FIRM.includes(fold(headers[index]!))) ?? names[0];
    if (at !== undefined) {
      targets[at] = title.name;
      guessed[at] = true;
    }
  }

  return headers.map((header, index) => ({
    index,
    header,
    sample: sampleOf(index),
    target: targets[index]!,
    guessed: guessed[index]!,
  }));
};
