import type { AvalonEnginePublishCard } from "@t3tools/contracts/avalonEngine";
import { msg, type M } from "gt-i18n";

import type { AvalonChangeGroup } from "./changeCard.ts";
import { AVALON_ENGINE_CHANGE_COPY } from "./changeCopy.ts";

export type AvalonChangeCountKind = "new" | "changed" | "access" | "automatic";

export interface AvalonChangeCount {
  readonly kind: AvalonChangeCountKind;
  /** "Access 2", with the count said in it so it translates whole. */
  readonly label: string;
}

const LABELS = {
  new: (count: number) =>
    msg({ context: "count of what a change to a Space adds" })`New ${{ count }}`,
  changed: (count: number) =>
    msg({ context: "count of what a change to a Space alters" })`Changed ${{ count }}`,
  access: (count: number) =>
    msg({
      context: "count of changes to who can see or do what in a Space",
    })`Access ${{ count }}`,
  automatic: (count: number) =>
    msg({ context: "count of what a Space will do by itself" })`Automatic ${{ count }}`,
};

/** How much of each sort a change holds, for the strip over its card. Sorts with none are left out. */
export function avalonChangeCounts(
  m: M,
  card: Pick<AvalonEnginePublishCard, "says" | "lines" | "itself">,
): ReadonlyArray<AvalonChangeCount> {
  const { says } = card;
  const counts: Record<AvalonChangeCountKind, number> =
    says === undefined
      ? { new: card.lines.length, changed: 0, access: 0, automatic: card.itself.length }
      : {
          new: says.news.length,
          changed: says.goes.length + says.rest.reduce((all, one) => all + one.lines.length, 0),
          access: says.who.length,
          automatic: says.itself.length,
        };
  return (["new", "changed", "access", "automatic"] as const).flatMap((kind) =>
    counts[kind] === 0 ? [] : [{ kind, label: m(LABELS[kind](counts[kind])) }],
  );
}

/** Lines shown of one part of a change before the rest folds. */
const AT_ONCE = 3;

/**
 * How a part of a change folds: its first lines, and how many wait. Who can see or do more is never
 * folded, as an owner has to read it before the tap.
 */
export function avalonChangeFold(m: M, group: AvalonChangeGroup) {
  const access = group.title === m(AVALON_ENGINE_CHANGE_COPY.who);
  const folds = !access && group.lines.length > AT_ONCE + 1;
  return {
    access,
    first: folds ? group.lines.slice(0, AT_ONCE) : group.lines,
    rest: folds ? group.lines.length - AT_ONCE : 0,
  };
}
