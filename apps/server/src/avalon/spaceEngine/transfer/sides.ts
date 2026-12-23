import type { AvalonEngineTransferColumn, AvalonEngineTransferField } from "@t3tools/contracts";

import { fold } from "../../work/nameMatch.ts";
import type { C } from "../lang.ts";
import type { Rights } from "../service/rights.ts";
import { kindWords } from "../service/words.ts";
import { guessColumns, TITLE_WORDS, transferFields } from "./columns.ts";

/**
 * What a row can hold beside its own record: one record of another kind that can't be without it, as
 * the definition has it. A field of such a kind goes by "kind.field" wherever an import names it.
 */
export type Side = {
  readonly kind: string;
  /** The link that ties it to the row's record. */
  readonly link: string;
  readonly one: string;
  readonly many: string;
  readonly fields: ReadonlyArray<AvalonEngineTransferField>;
  /** Its own name, taken from the row's record where the sheet has none. */
  readonly title: string | undefined;
};

export const inSide = (side: string, field: string) => `${side}.${field}`;
/** "contacts.emails" as its kind and its field; a field of the row's own record has no kind. */
export const splitTarget = (target: string) => {
  const dot = target.indexOf(".");
  return dot < 0
    ? { side: undefined, field: target }
    : { side: target.slice(0, dot), field: target.slice(dot + 1) };
};
export const fieldOf = (c: C, kind: string, target: string) => {
  const { side, field } = splitTarget(target);
  return c.kinds[side ?? kind]?.fields[field];
};

/** "Contact's emails", "Vendor's GSTIN". */
export const ownedLabel = (one: string, label: string) =>
  `${one}'s ${/^\p{Lu}\p{Lu}/u.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1)}`;

/** The kinds of the same Space with one needed link to this one, that this person may add and fill. */
export const sidesOf = (
  c: C,
  rights: Rights,
  kinds: ReadonlyArray<string>,
  about: string,
  numbered = false,
): ReadonlyArray<Side> =>
  kinds.flatMap((name) => {
    const kind = c.kinds[name];
    if (kind === undefined || name === about) return [];
    const links = Object.values(kind.fields).filter(
      ({ d, ty }) => ty.t === "link" && ty.to === about && d.need === true && !d.auto,
    );
    const [link] = links;
    if (link === undefined || links.length > 1) return [];
    if (!rights.opens(name) || !rights.may(name, "add") || !rights.fills(name, "add", link.name))
      return [];
    const all = transferFields(c, rights, name, numbered);
    const fields = all.filter((one) => one.name !== link.name);
    const unfillable = Object.values(kind.fields).some(
      (one) =>
        one.d.need === true &&
        one.start === undefined &&
        !all.some((field) => field.name === one.name),
    );
    if (unfillable || fields.length === 0) return [];
    const { one, many } = kindWords(name, kind.d as { words?: unknown });
    const [title] = kind.title;
    return [
      {
        kind: name,
        link: link.name,
        one,
        many,
        title: fields.some((field) => field.name === title && field.kind === "text")
          ? title
          : undefined,
        fields: fields.map((field) => ({
          ...field,
          name: inSide(name, field.name),
          label: ownedLabel(one, field.label),
        })),
      },
    ];
  });

/** What a sheet calls the firm a person is at, when the plain "Name" beside it is the person's. */
export const FIRM = ["company", "company name", "organisation", "organization", "firm", "business"];

/**
 * Matches a sheet's columns to the fields of its record, then those left over to one record beside
 * it: the kind that takes the most of them, and none where two would do as well or a needed field is
 * nowhere.
 */
export const guessTargets = (
  headers: ReadonlyArray<string>,
  rows: ReadonlyArray<{ readonly cells: ReadonlyArray<string> }>,
  about: { readonly kind: string; readonly fields: ReadonlyArray<AvalonEngineTransferField> },
  sides: ReadonlyArray<Side>,
  c: C,
  fitsIn: (
    kind: string,
  ) => (field: AvalonEngineTransferField, cell: string, header: string) => boolean,
): ReadonlyArray<AvalonEngineTransferColumn> => {
  const own = guessColumns(headers, rows, about.fields, c, about.kind, fitsIn(about.kind));
  // A number isn't what anything is called.
  const [titled = ""] = c.kinds[about.kind]?.title ?? [];
  const ownTitle = c.kinds[about.kind]?.fields[titled]?.d.type === "serial" ? undefined : titled;
  const free = own.map((one) => one.target === "skip");
  const tried = sides.map((side) => {
    // Its step and its own number are only ever said by a person: a "Status" is the row's own.
    const bare = side.fields.flatMap((field) => {
      const { field: name } = splitTarget(field.name);
      const isCounted = c.kinds[side.kind]?.fields[name]?.d.type === "serial";
      return isCounted || field.kind === "stage" ? [] : [{ ...field, name }];
    });
    const only = (cells: ReadonlyArray<string>) =>
      cells.map((cell, index) => (free[index] ? cell : ""));
    const guessed = guessColumns(
      only(headers),
      rows.map((row) => ({ cells: only(row.cells) })),
      bare,
      c,
      side.kind,
      fitsIn(side.kind),
      true,
    );
    const targets = guessed.map((one) => (free[one.index] ? one.target : "skip"));
    const has = (field: string) => targets.includes(field);
    const reach = bare.filter(({ name }) => {
      const as = c.kinds[side.kind]?.fields[name]?.d.as;
      return (as === "email" || as === "phone") && has(name);
    });
    // "Company, Name, Email": the name is the person's, and the firm is who the row is about.
    const firm = own.findIndex((one) => free[one.index] && FIRM.includes(fold(one.header)));
    const name = own.findIndex((one) => one.target === ownTitle && fold(one.header) === "name");
    const swaps =
      reach.length > 0 && side.title !== undefined && !has(side.title) && firm >= 0 && name >= 0;
    const names = reach.length > 0 && firm >= 0 && !own.some((one) => one.target === ownTitle);
    if (swaps) targets[name] = side.title!;
    // "Description" may have gone to the record itself, where a line has no other name.
    const title = bare.find((field) => field.name === c.kinds[side.kind]?.title[0]);
    const found = targets.filter((one) => one !== "skip").length;
    const named = own.findIndex(
      (one) =>
        TITLE_WORDS.includes(fold(one.header)) &&
        one.target !== ownTitle &&
        c.kinds[about.kind]?.fields[one.target]?.ty.t === "text",
    );
    const lends = title?.need === true && !has(title.name) && found >= 2 && named >= 0;
    if (lends) targets[named] = title.name;
    const lacks = bare.filter(
      (field) => field.need && !field.hasStart && !has(field.name) && field.name !== title?.name,
    );
    const anchored =
      reach.length > 0 ||
      bare.some((field) => has(field.name) && (field.need || field.name === side.title));
    const count = targets.filter((one) => one !== "skip").length;
    // A line with no words of its own is still a line when two of its columns say so.
    const borrows =
      side.title !== undefined && about.fields.some((field) => field.name === ownTitle);
    const nameless = title?.need === true && !has(title.name) && !borrows;
    const sure = lacks.length === 0 && anchored && count > (nameless ? 1 : 0);
    return {
      side,
      targets,
      firm: (swaps || names) && about.fields.some((one) => one.name === ownTitle) ? firm : -1,
      count: sure ? count : 0,
    };
  });
  const [best, next] = tried.toSorted((a, b) => b.count - a.count);
  if (best === undefined || best.count === 0 || best.count === next?.count) return own;
  return own.map((one, index) => {
    if (index === best.firm) return { ...one, target: ownTitle!, guessed: true };
    const target = best.targets[index]!;
    return target === "skip"
      ? one
      : { ...one, target: inSide(best.side.kind, target), guessed: true };
  });
};
