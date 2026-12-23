import type { KinEngineTransferField, KinImportDateFormat } from "@t3tools/contracts";

import { fold } from "../../work/nameMatch.ts";
import { EMAIL } from "../email.ts";
import type { CKind } from "../lang.ts";
import { parseDateTimeCell, parseMoneyValue, parseNumberCell, parseYesNoCell } from "./csv.ts";
import type { Named, nameFinder } from "./matching.ts";

const AS_PATTERNS: Readonly<Record<string, readonly [RegExp, string]>> = {
  email: [EMAIL, "This needs an email address."],
  phone: [/^(?=(?:\D*\d){5})[\d\s()+\-.x]+$/, "This needs a phone number."],
  web: [/^https?:\/\/\S+$/, "This needs a web address that starts with http."],
};
const FITS = 5;

export const splitMany = (raw: string) =>
  raw
    .split(/[;,]/)
    .map((one) => one.trim())
    .filter((one) => one !== "");

/** What a cell can't be, in words, with what would fit. */
export type Unfit = {
  readonly say: string;
  readonly value?: string;
  readonly fits?: ReadonlyArray<string>;
  readonly needsCurrency?: true;
};
export type CellRead = { readonly value: unknown } | Unfit;

/** The choice a cell names, also with a word of its column's beside it: "Sick leave" under "Leave type". */
export const choiceIn = (field: KinEngineTransferField, raw: string, header: string) => {
  const own = new Set(fold(`${field.label} ${header}`).split(" "));
  const said = fold(raw);
  const bare = said
    .split(" ")
    .filter((word) => !own.has(word))
    .join(" ");
  const named = (words: string) =>
    (field.choices ?? []).find((one) => fold(one.id) === words || fold(one.label) === words);
  return named(said) ?? named(bare);
};
export const choicesOf = (field: KinEngineTransferField): Unfit => {
  const fits = (field.choices ?? []).map((one) => one.label);
  return { say: `Choose one of ${fits.join(", ")}.`, fits };
};

/** "6 days" as 6, when days is what the field counts in. */
const withoutUnit = (raw: string, unit: string) => {
  const [, amount, word] = /^(.*\d)\s*(\D+)$/u.exec(raw.trim()) ?? [];
  const one = (text: string) => text.trim().toLowerCase().replace(/s$/, "");
  return amount !== undefined && word !== undefined && one(word) === one(unit) ? amount : raw;
};

/** Reads one cell as its field's type. Links and stages, which need more than the cell, are read elsewhere. */
export const readCell = (
  kind: CKind,
  field: KinEngineTransferField,
  raw: string,
  how: {
    /** What the sheet calls this column; nothing when the words came another way. */
    readonly header: string;
    readonly people: ReturnType<typeof nameFinder<Named>>;
    /** The currency this amount is kept in, when something already says. */
    readonly kept: string | undefined;
    /** The one to take when the cell names none. */
    readonly currency: string | undefined;
    readonly home: string;
    readonly decimalMark: "." | "," | undefined;
    readonly dateFormat: KinImportDateFormat | undefined;
  },
): CellRead => {
  const def = kind.fields[field.name]!;
  const shape = def.d.as === undefined ? undefined : AS_PATTERNS[def.d.as];
  switch (field.kind) {
    case "texts": {
      const items = splitMany(raw);
      const bad = shape && items.find((one) => !shape[0].test(one));
      return bad === undefined ? { value: items } : { say: shape![1], value: bad };
    }
    case "number": {
      const unit = def.ty.t === "num" ? def.ty.unit : undefined;
      const read = parseNumberCell(unit === undefined ? raw : withoutUnit(raw, unit), {
        decimalMark: how.decimalMark,
        places: def.ty.t === "num" ? def.ty.places : 0,
        signed: def.d.signed,
      });
      return read.ok ? { value: read.value } : { say: read.say };
    }
    case "money": {
      const read = parseMoneyValue(raw, {
        rowCurrency: how.kept,
        currency: how.currency,
        fallbackCurrency: how.home,
        decimalMark: how.decimalMark,
        signed: def.d.signed,
      });
      return read.ok
        ? { value: { minor: read.minor, currency: read.currency } }
        : { say: read.say, ...(read.needsCurrency ? { needsCurrency: true as const } : {}) };
    }
    case "date":
    case "datetime": {
      const read = parseDateTimeCell(raw, how.dateFormat, field.kind === "datetime");
      return read === undefined
        ? { say: "This doesn't read as a date (use YYYY-MM-DD)." }
        : { value: read };
    }
    case "choice": {
      const one = choiceIn(field, raw, how.header);
      return one ? { value: one.id } : choicesOf(field);
    }
    case "yesno": {
      const read = parseYesNoCell(raw);
      return read === undefined
        ? { say: "Choose Yes or No.", fits: ["Yes", "No"] }
        : { value: read };
    }
    case "person":
    case "people": {
      const ids: Array<string> = [];
      for (const typed of field.kind === "people" ? splitMany(raw) : [raw]) {
        const found = how.people.match(typed.replace(/^@/, ""));
        if (found._tag === "found") ids.push(found.item.id);
        else if (found._tag === "ambiguous")
          return {
            say: `"${typed}" matches more than one person.`,
            value: typed,
            fits: found.items.slice(0, FITS).map((one) => one.name),
          };
        else
          return {
            say: `No one on the team is named "${typed}".`,
            value: typed,
            ...(found.nearest.length > 0 ? { fits: found.nearest.map((one) => one.name) } : {}),
          };
      }
      return { value: field.kind === "people" ? ids : ids[0] };
    }
    default:
      return shape && !shape[0].test(raw) ? { say: shape[1] } : { value: raw };
  }
};
