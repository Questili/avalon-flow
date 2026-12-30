import type { AvalonEngineTransferField } from "@t3tools/contracts/avalonEngineTransfer";

import { fold, matchName } from "../../work/nameMatch.ts";
import type { C } from "../lang.ts";
import { isPausedFor } from "../service/lists.ts";
import type { Rights } from "../service/rights.ts";
import { kindWords } from "../service/words.ts";
import type { Turns } from "../turns.ts";
import type { Company, Who } from "../types.ts";
import { transferFields } from "./columns.ts";
import { sameFigures, type Effort } from "./matching.ts";
import { inSide, ownedLabel } from "./sides.ts";

/** Names compared before other work on this host gets a turn. */
const STRETCH = 4_000;

/** What a link's column can add: records of the kind it leads to, each called what the cell says. */
export type Linkable = {
  /** The link, as an import names it. */
  readonly field: string;
  readonly kind: string;
  readonly many: string;
  /** The field that takes the name. */
  readonly title: string;
  /** Its other fields, as "link.field". */
  readonly fields: ReadonlyArray<AvalonEngineTransferField>;
};

/** Only a kind known by one name alone, whose every needed field this person can fill. */
export const linkableBy = (
  company: Company,
  c: C,
  who: Who,
  rights: Rights,
  field: AvalonEngineTransferField,
  about: string,
): Linkable | undefined => {
  const name = field.linkKind;
  const kind = name === undefined ? undefined : c.kinds[name];
  if (name === undefined || kind === undefined || name === about) return undefined;
  if (!rights.opens(name) || !rights.may(name, "add")) return undefined;
  if (isPausedFor(company, who, name) !== undefined) return undefined;
  const all = transferFields(c, rights, name);
  const [title, ...more] = kind.title;
  if (title === undefined || more.length > 0) return undefined;
  if (!all.some((one) => one.name === title && one.kind === "text")) return undefined;
  const fields = all.filter(
    (one) => one.name !== title && !["link", "links", "stage"].includes(one.kind),
  );
  const isUnfillable = Object.values(kind.fields).some(
    (one) =>
      one.d.need === true &&
      one.start === undefined &&
      one.name !== title &&
      !fields.some((other) => other.name === one.name),
  );
  if (isUnfillable) return undefined;
  const { one, many } = kindWords(name, kind.d as { words?: unknown });
  return {
    field: field.name,
    kind: name,
    many,
    title,
    fields: fields.map((each) => ({
      ...each,
      name: inSide(field.name, each.name),
      label: ownedLabel(one, each.label),
    })),
  };
};

/**
 * Names nobody here has, as the records they are: "night owl films" and "Night Owl Films Pvt Ltd" are
 * one, under the longer name, as either would be found had the other been here.
 */
export const gathered = function* (
  typed: Iterable<string>,
  effort: Effort,
): Turns<ReadonlyMap<string, string>> {
  const as = new Map<string, string>();
  let compared = 0;
  const kept: Array<{ readonly name: string; readonly folded: string }> = [];
  const byFold = new Map<string, string>();
  const names = [...new Set(typed)].toSorted((a, b) => b.length - a.length);
  for (const name of names) {
    const folded = fold(name);
    const same = byFold.get(folded);
    if (same !== undefined && folded !== "") {
      as.set(name, same);
      continue;
    }
    const canCompare = effort.left > 0;
    if (canCompare) effort.left -= kept.length;
    else if (kept.length > 0) effort.missed = true;
    compared += canCompare ? kept.length + 1 : 1;
    if (compared > STRETCH) {
      compared = 0;
      yield;
    }
    const match = canCompare
      ? sameFigures(name, matchName(name, kept))
      : { _tag: "none" as const, nearest: [] };
    const found = match._tag === "found" ? match.item.name : name;
    as.set(name, found);
    if (found !== name) continue;
    kept.push({ name, folded });
    byFold.set(folded, name);
  }
  return as;
};
