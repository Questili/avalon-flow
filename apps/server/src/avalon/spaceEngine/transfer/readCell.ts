import { isAvalonCurrency } from "@t3tools/contracts/avalonCurrency";
import type { AvalonEngineTransferField } from "@t3tools/contracts/avalonEngineTransfer";
import type { AvalonImportDateFormat } from "@t3tools/contracts/avalonImport";

import { fold } from "../../work/nameMatch.ts";
import type { CKind } from "../lang.ts";
import { patternOf, readNumber } from "../serials.ts";
import { readText } from "../textShapes.ts";
import {
  isTooLong,
  parseDateTimeCell,
  parseMoneyValue,
  parseNumberCell,
  parseYesNoCell,
} from "./csv.ts";
import type { Named, nameFinder } from "./matching.ts";

const FITS = 5;

/** Several in one cell. Addresses and phone numbers are also parted by a slash, a bar or a new line. */
export const splitMany = (raw: string, as?: string) =>
  raw
    .split(
      as === "email" ? /[;,/|\s]+(?:(?:and|or|&)\s+)?/ : as === "phone" ? /[;,/|\r\n]/ : /[;,]/,
    )
    .map((one) => one.trim())
    .filter((one) => one !== "");

/** What a cell can't be, in words, with what would fit. */
export type Unfit = {
  readonly say: string;
  readonly value?: string;
  readonly fits?: ReadonlyArray<string>;
  readonly ask?: "currency" | "decimal" | undefined;
};
export type CellRead =
  | { readonly value: unknown; readonly inferredCurrency?: boolean | undefined }
  | Unfit;

/** The choice a cell names, also with a word of its column's beside it: "Sick leave" under "Leave type". */
export const choiceIn = (field: AvalonEngineTransferField, raw: string, header: string) => {
  const own = new Set(fold(`${field.label} ${header}`).split(" "));
  const said = fold(raw);
  const bare = said
    .split(" ")
    .filter((word) => !own.has(word))
    .join(" ");
  const named = (words: string) =>
    (field.choices ?? []).find((one) => fold(one.id) === words || fold(one.label) === words);
  const tick = parseYesNoCell(raw);
  return (
    named(said) ??
    named(bare) ??
    // A tick means yes where yes and no are what there is to choose from.
    (tick === undefined || !named("yes") || !named("no") ? undefined : named(tick ? "yes" : "no"))
  );
};
export const choicesOf = (field: AvalonEngineTransferField): Unfit => {
  const fits = (field.choices ?? []).map((one) => one.label);
  return { say: `Choose one of ${fits.join(", ")}.`, fits };
};

/** A phone number a sheet took for a number: 9876543210.0, or 9.19877E+11 with its end gone. */
const LOST = "The spreadsheet cut this number short. Type it again in full.";
const asTyped = (as: string | undefined, raw: string): { readonly text: string } | Unfit => {
  const text = raw.replace(/^'\s*/, "").trim();
  if (as !== "phone") return { text: raw };
  const [, one, rest = "", power] = /^(\d)(?:\.(\d+))?E\+?(\d{1,2})$/i.exec(text) ?? [];
  if (one !== undefined)
    return rest.length >= Number(power)
      ? { text: one + rest.slice(0, Number(power)) }
      : { say: LOST };
  return { text: text.replace(/^(\d{5,})\.0+$/, "$1") };
};

/** "6 days" as 6, when days is what the field counts in. */
const withoutUnit = (raw: string, unit: string) => {
  if (isTooLong(raw)) return raw;
  const [, amount, word] = /^(.*\d)\s*(\D+)$/u.exec(raw.trim()) ?? [];
  const one = (text: string) => text.trim().toLowerCase().replace(/s$/, "");
  return amount !== undefined && word !== undefined && one(word) === one(unit) ? amount : raw;
};

/** Reads one cell as its field's type. Links and stages, which need more than the cell, are read elsewhere. */
export const readCell = (
  def: CKind["fields"][string],
  field: AvalonEngineTransferField,
  raw: string,
  how: {
    /** What the sheet calls this column; nothing when the words came another way. */
    readonly header: string;
    readonly people: ReturnType<typeof nameFinder<Named>>;
    /** The currency this amount is kept in, when something already says. */
    readonly kept: string | undefined;
    readonly bank?: boolean;
    /** The one to take when the cell names none. */
    readonly currency: string | undefined;
    readonly home: string;
    /** The company's own, which says how its places and numbers are written. */
    readonly country: string | null | undefined;
    readonly decimalMark: "." | "," | undefined;
    readonly dateFormat: AvalonImportDateFormat | undefined;
    /** The year meant by a day that names none. */
    readonly year: string;
    readonly zone: string;
    /** Only telling what a column holds: a bare number there is no day. */
    readonly guessing?: boolean;
  },
): CellRead => {
  if (def.d.type === "serial") return readNumber(patternOf(def.d), raw);
  switch (field.kind) {
    case "texts": {
      const items: Array<string> = [];
      for (const one of splitMany(raw, def.d.as)) {
        const typed = asTyped(def.d.as, one);
        const read = "say" in typed ? typed : readText(def.d.as, typed.text, how.country);
        if ("say" in read) return { ...read, value: one };
        items.push(read.value);
      }
      return { value: items };
    }
    case "number": {
      const unit = def.ty.t === "num" ? def.ty.unit : undefined;
      const text = unit === undefined ? raw : withoutUnit(raw, unit);
      const read = parseNumberCell(text, {
        // No rate is nineteen thousand percent: "19,000" is 19 with its decimals written out.
        decimalMark:
          how.decimalMark ?? (unit === "%" && /^\D*\d+,\d{3}\D*$/.test(text) ? "," : undefined),
        places: def.ty.t === "num" ? def.ty.places : 0,
        signed: def.d.signed,
      });
      return read.ok ? { value: read.value } : { say: read.say, ask: read.ask };
    }
    case "money": {
      const code = /\(([a-z]{3})\)\s*$/iu.exec(how.header)?.[1]?.toUpperCase();
      const read = parseMoneyValue(raw, {
        columnCurrency: code && isAvalonCurrency(code) ? code : undefined,
        bank: how.bank,
        rowCurrency: how.kept,
        currency: how.currency,
        fallbackCurrency: how.home,
        decimalMark: how.decimalMark,
        signed: def.d.signed,
      });
      return read.ok
        ? {
            value: { minor: read.minor, currency: read.currency },
            inferredCurrency: read.inferredCurrency,
          }
        : { say: read.say, ask: read.ask };
    }
    case "date":
    case "datetime": {
      const read = parseDateTimeCell(raw, how.dateFormat, field.kind === "datetime", {
        year: how.year,
        zone: how.zone,
        serial: how.guessing !== true,
      });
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
        else {
          const near = found.nearest.length > 0 ? found.nearest : how.people.few;
          return {
            say: `No one on the team is named "${typed}".`,
            value: typed,
            fits: near.map((one) => one.name),
          };
        }
      }
      return { value: field.kind === "people" ? ids : ids[0] };
    }
    default: {
      const typed = asTyped(def.d.as, raw);
      return "say" in typed ? typed : readText(def.d.as, typed.text, how.country);
    }
  }
};
