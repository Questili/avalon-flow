// headedBy.ts: whom or what a record is for, for the apps to show. Apart from `titleFields.ts`, which the
// check's search runs: a change here never makes the kept passes worthless.
import type { C, CKind } from "../lang.ts";

const linksOf = (kind: CKind) => {
  const links = [...new Set([...(kind.d.asks ?? []), ...Object.keys(kind.fields)])].filter(
    (name) => !kind.title.includes(name) && kind.fields[name]?.ty.t === "link",
  );
  const needed = (name: string) => Number(kind.fields[name]!.d.need === true);
  return links.toSorted((a, b) => needed(b) - needed(a));
};
/** The links that may say what a record is for: those it can't be without, then those it asks. */
export const aboutFields = (kind: CKind) => linksOf(kind).slice(0, 3);

/** Kinds of people the company deals with: those whose mail is filed, and whom it is filed under. */
const peopleKinds = (c: C) =>
  new Set(
    Object.values(c.kinds).flatMap((kind) => {
      const mail = kind.d.takes?.["received_mail"];
      if (mail === undefined) return [];
      const about = mail["about"] === undefined ? undefined : kind.fields[mail["about"]]?.ty;
      return about?.t === "link" ? [kind.name, about.to] : [kind.name];
    }),
  );

/**
 * A number tells nobody what a record is: one known only by its number is headed by the client or
 * person it is for. One for anything else, as an order for a warehouse, keeps its number.
 */
export const headedBy = (
  c: C,
  kind: CKind,
): { readonly number: string; readonly for: string } | undefined => {
  const [number, another] = kind.title;
  if (number === undefined || another !== undefined || kind.fields[number]?.d.type !== "serial")
    return undefined;
  const people = peopleKinds(c);
  const whom = linksOf(kind).find((name) => {
    const { ty } = kind.fields[name]!;
    const other = ty.t === "link" && people.has(ty.to) ? c.kinds[ty.to] : undefined;
    return (
      other !== undefined &&
      other.title.length > 0 &&
      other.title.every((part) => other.fields[part]?.d.type === "text")
    );
  });
  return whom === undefined ? undefined : { number, for: whom };
};
