import type { CKind } from "../lang.ts";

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
