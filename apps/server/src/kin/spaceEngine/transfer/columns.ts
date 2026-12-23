import type { KinEngineTransferColumn, KinEngineTransferField } from "@t3tools/contracts";

import { cutText } from "../../text.ts";
import { fold, matchName } from "../../work/nameMatch.ts";
import { ANY, type C, type CKind } from "../lang.ts";
import type { Rights } from "../service/rights.ts";
import { stageLabels } from "../service/shapes.ts";
import { kindWords, labelOf, optionLabel } from "../service/words.ts";

const AS_ALIASES: Readonly<Record<string, ReadonlyArray<string>>> = {
  email: ["email", "e mail", "email address", "mail", "emails"],
  phone: ["phone", "phone number", "mobile", "telephone", "tel", "cell", "phones"],
  address: ["address", "street address", "billing address", "postal address"],
  web: ["website", "web", "url", "link", "site"],
  place: ["state", "state name", "state code"],
  postcode: ["postcode", "postal code", "zip", "zip code", "pin", "pin code", "pincode"],
};

/** What a sheet calls a value of this kind when it says no more; taken only where one field fits. */
const PLAIN_WORDS: Partial<Record<KinEngineTransferField["kind"], ReadonlyArray<string>>> = {
  money: ["amount", "total", "value", "price", "cost", "sum", "fee"],
  date: ["date", "day", "on"],
  datetime: ["date", "time", "when", "date and time"],
  person: ["person", "owner", "who", "assignee", "assigned to"],
  number: ["number", "quantity", "qty", "count"],
};
const TITLE_WORDS = ["name", "title", "subject", "description", "what"];

const fieldKindOf = (
  field: CKind["fields"][string],
): KinEngineTransferField["kind"] | undefined => {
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
 * compiled definition and their roles.
 */
export const transferFields = (
  c: C,
  rights: Rights,
  kindName: string,
): ReadonlyArray<KinEngineTransferField> => {
  const kind = c.kinds[kindName];
  if (kind === undefined) return [];
  const fields: Array<KinEngineTransferField> = [];
  for (const field of Object.values(kind.fields)) {
    if (field.d.type === "serial" || field.d.auto) continue;
    if (!rights.fills(kindName, "add", field.name)) continue;
    if (field.d.need_at && !field.d.need_at.includes(kind.stages[0] ?? "")) continue;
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
  if (kind.stages.length > 1) {
    const start = kind.stages[0]!;
    const reachable = new Set<string>([start]);
    for (const [moveName, move] of Object.entries(kind.d.moves ?? {})) {
      if (
        move.from.includes(start) &&
        (move.asks ?? []).length === 0 &&
        rights.may(kindName, moveName)
      )
        reachable.add(move.to);
    }
    if (reachable.size > 1) {
      fields.push({
        name: "stage",
        label: "Stage",
        kind: "stage",
        need: false,
        hasStart: true,
        choices: stageLabels(kind).filter((one) => reachable.has(one.id)),
      });
    }
  }
  return fields;
};

const isMultiTarget = (field: KinEngineTransferField) =>
  field.kind === "texts" || field.kind === "people" || field.kind === "links";

/** Rows enough to tell what a column holds, and how many of them have to fit. */
const LOOKED_AT = 50;
const FITS_ENOUGH = 0.8;
/** Fields that hold the same sort of thing, so what is in a column can't tell one from another. */
const familyOf = ({ name, kind }: KinEngineTransferField) =>
  kind === "date" || kind === "datetime"
    ? "date"
    : kind === "number" || kind === "money"
      ? "amount"
      : kind === "person" || kind === "people"
        ? "person"
        : kind === "choice" || kind === "yesno"
          ? name
          : undefined;

/** Guesses column mappings from a kind's own words, then from what is in the columns left over. */
export const guessColumns = (
  headers: ReadonlyArray<string>,
  rows: ReadonlyArray<{ readonly cells: ReadonlyArray<string> }>,
  fields: ReadonlyArray<KinEngineTransferField>,
  c: C,
  kindName: string,
  fits: (field: KinEngineTransferField, cell: string, header: string) => boolean,
): ReadonlyArray<KinEngineTransferColumn> => {
  const kind = c.kinds[kindName];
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
      words.add(fold(field.linkKind));
    }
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

  // Pass 1: exact alias match, then Pass 2: fuzzy name match on remaining columns.
  const targets: Array<string> = headers.map(() => "skip");
  const guessed: Array<boolean> = headers.map(() => false);

  headers.forEach((header, index) => {
    const folded = fold(header);
    if (folded === "") return;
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
    if (folded === "") return;
    const remaining = fields
      .filter((field) => isMultiTarget(field) || !taken.has(field.name))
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
      return AS_ALIASES[asHint]!.some((alias) => padded.includes(` ${alias} `));
    });
    if (byAs !== undefined) {
      targets[index] = byAs.name;
      guessed[index] = true;
      if (!isMultiTarget(byAs)) taken.add(byAs.name);
    }
  });

  const one = kind ? fold(kindWords(kindName, kind.d as { words?: unknown }).one) : "";
  const isTitleWord = (folded: string) =>
    TITLE_WORDS.includes(folded) || ["item name", one, `${one} name`].includes(folded);
  // Last, a plain word such as "Amount", where only one field left could hold it.
  headers.forEach((header, index) => {
    if (targets[index] !== "skip") return;
    const folded = fold(header);
    const left = fields.filter((field) => !isMultiTarget(field) && !taken.has(field.name));
    const title = left.find((field) => field.name === kind?.d.title);
    const alike = left.filter((field) => PLAIN_WORDS[field.kind]?.includes(folded) === true);
    const only =
      title !== undefined && isTitleWord(folded)
        ? title
        : alike.length === 1
          ? alike[0]
          : undefined;
    if (only === undefined) return;
    targets[index] = only.name;
    guessed[index] = true;
    taken.add(only.name);
  });

  // What is in a column says what it is, where as many columns fit as fields are still needed.
  const heldIn = headers.map((_, index) =>
    rows.slice(0, LOOKED_AT).flatMap((row) => row.cells[index]?.trim() || []),
  );
  const holds = (field: KinEngineTransferField, index: number) => {
    const cells = heldIn[index]!;
    return (
      cells.length > 0 &&
      cells.filter((cell) => fits(field, cell, headers[index]!)).length >=
        cells.length * FITS_ENOUGH
    );
  };
  const left = fields.filter((field) => !taken.has(field.name) && !targets.includes(field.name));
  /** Text written one way, such as an email address, tells itself apart too. */
  const familyIn = (field: KinEngineTransferField) => {
    const as = field.kind === "text" ? kind?.fields[field.name]?.d.as : undefined;
    return as === undefined || as === "phone" || fits(field, "x", "") ? familyOf(field) : as;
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

  return headers.map((header, index) => ({
    index,
    header,
    sample: sampleOf(index),
    target: targets[index]!,
    guessed: guessed[index]!,
  }));
};
