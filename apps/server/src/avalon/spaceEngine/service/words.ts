import type { C, CKind } from "../lang.ts";

type Worded = { readonly words?: unknown } | undefined;

const held = (of: Worded): Readonly<Record<string, unknown>> =>
  typeof of?.words === "object" && of.words !== null
    ? (of.words as Readonly<Record<string, unknown>>)
    : typeof of?.words === "string"
      ? { one: of.words }
      : {};
/** One label, or the English one (else the first) when there is one for each language. */
const text = (value: unknown): string | undefined => {
  // A company detail's name, where no company is asked: the part's own name says more.
  if (typeof value === "string")
    return value.startsWith("company.") ? undefined : value.trim() || undefined;
  if (typeof value !== "object" || value === null) return undefined;
  const each = value as Readonly<Record<string, unknown>>;
  return (
    text(each.en) ??
    Object.values(each)
      .map(text)
      .find((one) => one !== undefined)
  );
};

const SHORT_FORMS =
  /\b(?:ach|bic|csv|cv|gst|gstin|hr|hsn|iban|id|imps|neft|pdf|qr|rtgs|sepa|sku|sms|tds|upi|url|vat)\b/g;
/** "looks_after" as a person reads it, and "upi" as "UPI". */
export const readable = (name: string) => {
  const spaced = name
    .replaceAll("_", " ")
    .trim()
    .replaceAll(SHORT_FORMS, (short) => short.toUpperCase());
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

export const labelOf = (name: string, of: Worded) => {
  const words = held(of);
  return (
    text(words.one) ??
    text(words.label) ??
    (of?.words === undefined ? undefined : text(words)) ??
    readable(name)
  );
};
/** What its Space calls a step. */
export const stageLabel = (kind: Pick<CKind, "d"> | undefined, stage: string) =>
  labelOf(stage, kind?.d.stages?.[stage] as Worded);
/** What a field or a worked-out value is called. */
export const partLabel = (kind: Pick<CKind, "d">, name: string) => {
  const from = kind.d.fields[name] ?? kind.d.values?.[name];
  return labelOf(name, typeof from === "object" ? from : undefined);
};
/** What a figure is called, without the Space it is kept in. Takes "space__figure" or "space.figure". */
export const figureLabel = (c: Pick<C, "figures">, key: string) =>
  labelOf(key.split(/__|\./).at(-1) ?? key, c.figures[key.replace(".", "__")]);
/** What a choice or a stage is called: its field's own words, else its name. */
export const optionLabel = (option: string, of: Worded) => {
  const options = held(of).options as Readonly<Record<string, unknown>> | undefined;
  return text(options?.[option]) ?? readable(option);
};
export const kindWords = (kind: string, of: Worded) => {
  const words = held(of);
  const one = text(words.one) ?? readable(kind);
  return {
    one,
    many: text(words.many) ?? readable(kind),
    add: text(words.add) ?? `Add ${one.toLowerCase()}`,
  };
};

/** Plain label for a kind in counts: `3 tasks`, `1 booking`, using the definition's `words`. */
export const kindCountLabel = (c: C, kind: string, count: number): string => {
  const cKind = c.kinds[kind];
  const words = kindWords(kind, cKind?.d);
  const noun = (count === 1 ? words.one : words.many).toLowerCase();
  return `${count} ${noun}`;
};
