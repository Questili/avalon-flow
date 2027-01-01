import type { C, CKind } from "../lang.ts";

/**
 * What a record goes by before it has its number, as a draft that gets one when it is issued: the
 * first link and the first words among what its form asks, who it is for and what it is about.
 */
export const standInOf = (kind: CKind): ReadonlyArray<string> => {
  if (kind.title.length !== 1 || kind.fields[kind.title[0]!]?.d.type !== "serial") return [];
  const first = (type: string) =>
    (kind.d.asks ?? []).find((name) => kind.fields[name]?.ty.t === type);
  const about = first("text");
  return about === undefined ? [] : [first("link"), about].filter((name) => name !== undefined);
};
/** The cells a record's title is made from. */
export const titleFields = (kind: CKind) => [...kind.title, ...standInOf(kind)];

/** The links that may say what a record is for: those it can't be without, then those it asks. */
export const aboutFields = (kind: CKind) => {
  const links = [...new Set([...(kind.d.asks ?? []), ...Object.keys(kind.fields)])].filter(
    (name) => !kind.title.includes(name) && kind.fields[name]?.ty.t === "link",
  );
  const needed = (name: string) => Number(kind.fields[name]!.d.need === true);
  return links.toSorted((a, b) => needed(b) - needed(a)).slice(0, 3);
};

/**
 * A number tells nobody what a record is: one known only by its number is headed by whom or what
 * it is for, where that goes by a name. A receipt for a payment, known by its day, keeps its number.
 */
export const headedBy = (
  c: C,
  kind: CKind,
): { readonly number: string; readonly for: string } | undefined => {
  const [number, another] = kind.title;
  if (number === undefined || another !== undefined || kind.fields[number]?.d.type !== "serial")
    return undefined;
  const [first] = aboutFields(kind);
  const type = first === undefined ? undefined : kind.fields[first]!.ty;
  const other = type?.t === "link" ? c.kinds[type.to] : undefined;
  const isNamed =
    other !== undefined &&
    other.title.length > 0 &&
    other.title.every((name) => other.fields[name]?.d.type === "text");
  return first !== undefined && isNamed ? { number, for: first } : undefined;
};
