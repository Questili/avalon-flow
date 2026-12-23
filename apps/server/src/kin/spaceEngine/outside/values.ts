// What someone outside typed, as the engine keeps it. Only shapes are read here; every rule is the engine's.
import { kinCurrency } from "@t3tools/contracts";

import type { CKind, Field } from "../lang.ts";
import { partLabel, optionLabel } from "../service/words.ts";
import type { Raw } from "../types.ts";

export type OutsideField = {
  readonly name: string;
  readonly label: string;
  readonly holds:
    | "text"
    | "long"
    | "email"
    | "tel"
    | "number"
    | "date"
    | "time"
    | "choice"
    | "file";
  readonly need: boolean;
  readonly many?: true;
  readonly signed?: true;
  readonly places?: number;
  /** Said beside its name: a unit or a currency. */
  readonly unit?: string;
  readonly of?: ReadonlyArray<{ readonly id: string; readonly label: string }>;
};

/** As much as a page of a form takes in one answer. */
const LONGEST = { text: 500, long: 10_000 } as const;

export const fieldOf = (k: CKind, name: string, need: boolean, home: string): OutsideField => {
  const f = k.fields[name] as Field;
  const { d, ty } = f;
  const base = { name, label: partLabel(k, name), need };
  switch (ty.t) {
    case "num":
      return {
        ...base,
        holds: "number",
        places: ty.places ?? 0,
        ...(ty.unit === undefined ? {} : { unit: ty.unit }),
        ...(d.signed ? { signed: true as const } : {}),
      };
    case "money":
      return {
        ...base,
        holds: "number",
        places: kinCurrency(home).decimals,
        unit: home,
        ...(d.signed ? { signed: true as const } : {}),
      };
    case "date":
      return { ...base, holds: ty.time ? "time" : "date" };
    case "choice":
      return {
        ...base,
        holds: "choice",
        of: ty.of.map((id) => ({ id, label: optionLabel(id, d as never) })),
      };
    case "file":
    case "files":
      return { ...base, holds: "file", ...(ty.t === "files" ? { many: true as const } : {}) };
    default:
      return {
        ...base,
        holds: d.long ? "long" : d.as === "email" ? "email" : d.as === "phone" ? "tel" : "text",
      };
  }
};

export type Typed = { readonly value: Raw } | { readonly wrong: "needed" | "unread" | "long" };

/** One answer as typed. Blank is nothing, which only a needed one minds. */
export const typedValue = (field: OutsideField, k: CKind, sent: string | undefined): Typed => {
  const text = (sent ?? "").replaceAll("\r\n", "\n").trim();
  if (text === "") return field.need ? { wrong: "needed" } : { value: null };
  switch (field.holds) {
    case "number": {
      if (!/^-?\d{1,15}(\.\d{1,8})?$/.test(text)) return { wrong: "unread" };
      const n = Number(text);
      if (k.fields[field.name]!.ty.t !== "money") return { value: n };
      const minor = n * 10 ** (field.places ?? 0);
      const whole = Math.round(minor);
      return Math.abs(minor - whole) > 1e-6 ? { wrong: "unread" } : { value: whole };
    }
    case "date":
      return /^\d{4}-\d\d-\d\d$/.test(text) ? { value: text } : { wrong: "unread" };
    case "time":
      return /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(text)
        ? { value: text.slice(0, 16) }
        : { wrong: "unread" };
    case "choice":
      return field.of!.some((one) => one.id === text) ? { value: text } : { wrong: "unread" };
    default:
      return text.length > LONGEST[field.holds === "long" ? "long" : "text"]
        ? { wrong: "long" }
        : { value: text };
  }
};

export const OUTSIDE_FILES = {
  count: 5,
  bytes: 10 * 1024 * 1024,
  together: 20 * 1024 * 1024,
} as const;
/** Kept as what they are only when their first bytes say so too. Nothing here is a page or a program. */
const SEEN_AS: Readonly<Record<string, readonly [string, (head: Uint8Array) => boolean]>> = {
  pdf: ["application/pdf", (h) => ascii(h, 0, 5) === "%PDF-"],
  png: ["image/png", (h) => h[0] === 0x89 && ascii(h, 1, 4) === "PNG"],
  jpg: ["image/jpeg", (h) => h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff],
  jpeg: ["image/jpeg", (h) => h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff],
  gif: ["image/gif", (h) => ascii(h, 0, 4) === "GIF8"],
  webp: ["image/webp", (h) => ascii(h, 0, 4) === "RIFF" && ascii(h, 8, 12) === "WEBP"],
};
const ascii = (h: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...h.subarray(from, to));
const PLAIN = new Set(
  "heic heif doc docx odt rtf txt xls xlsx ods csv ppt pptx odp pages numbers key".split(" "),
);
/** What the picker in a browser offers. */
export const OUTSIDE_ACCEPT = [...Object.keys(SEEN_AS), ...PLAIN].map((one) => `.${one}`).join(",");
/** The type a file from outside is kept as; nothing when it isn't one people send here. */
export const typeOfFile = (name: string, head: Uint8Array): string | undefined => {
  const ending = name.split(".").at(-1)?.toLowerCase() ?? "";
  const seen = SEEN_AS[ending];
  if (seen !== undefined && Object.hasOwn(SEEN_AS, ending))
    return seen[1](head) ? seen[0] : undefined;
  return name.includes(".") && PLAIN.has(ending) ? "application/octet-stream" : undefined;
};
/** Its name with nothing that would hide what it is or break where it goes. */
export const safeFileName = (name: string) => {
  const clean = name
    .normalize("NFC")
    .replace(/[\p{Cc}\\/\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu, "_")
    .replace(/^[\s.~]+|\s+$/g, "");
  const dot = clean.lastIndexOf(".");
  return dot <= 0 ? clean : `${clean.slice(0, Math.min(dot, 100))}${clean.slice(dot).slice(0, 10)}`;
};
