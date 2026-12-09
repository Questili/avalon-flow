import type {
  KinSpaceField,
  KinSpaceList,
  KinSpaceListBlock,
  KinSpaceRow,
  KinSpaceRowsDelta,
  kinSpaceGroups,
} from "@t3tools/contracts";

import { KinWorkPrivateMark } from "../KinWorkParts";
import { groupName, type Kit } from "./kit";
import { PersonValue, choiceTone, ToneDot } from "./values";

/** A list block as one of its shapes draws it. */
export interface Drawn {
  readonly block: KinSpaceListBlock;
  readonly kit: Kit;
  readonly list: KinSpaceList;
  readonly fields: ReadonlyArray<KinSpaceField>;
  readonly groups: ReturnType<typeof kinSpaceGroups>;
  /** A group's total, or the block's currency's zero when the group has none to add. */
  readonly sum: (rows: ReadonlyArray<KinSpaceRow>) => string | null;
  /** Server-computed total across all matching records, when available. */
  readonly totalText?: string | null;
  /** Server-computed group count across all matching records, when available. */
  readonly groupCount?: (value: string | null) => number | undefined;
  /** Server-computed group sum across all matching records, when available. */
  readonly groupSum?: (value: string | null) => string | null | undefined;
  /** Whether the underlying list has more rows on the host and supports per-column paging. */
  readonly paging?: boolean;
  /** Changes when the host's rows moved, so paged board lanes refresh their loaded cards in place. */
  readonly refreshKey?: string;
}

export const fieldOf = (props: Drawn, name: string | undefined) =>
  name === undefined ? undefined : props.fields.find((field) => field.name === name);

export const nameOf = (props: Drawn, row: KinSpaceRow) =>
  props.kit.text(
    fieldOf(props, props.block.columns[0] ?? "title"),
    row.values[props.block.columns[0] ?? "title"],
  ) ?? row.key;

/**
 * The column every shape sets at the record's right edge: the block's total, or else its last money
 * or number column, so an amount is never folded away under the name on a phone.
 */
export const amountColumn = (props: Drawn) =>
  props.block.total ??
  props.block.columns.slice(1).findLast((name) => {
    const kind = fieldOf(props, name)?.kind;
    return kind === "money" || kind === "number";
  });

/**
 * The columns after the name, less the one the block is grouped by (its group already says it)
 * and less the amount, which every shape sets apart.
 */
export const restColumns = (props: Drawn) =>
  props.block.columns
    .slice(1)
    .filter((name) => name !== props.block.groupBy && name !== amountColumn(props));

export const openRow = (props: Drawn, row: KinSpaceRow) =>
  props.block.opens === undefined ? undefined : () => props.kit.open(props.block.opens!, row.key);

/** The row's amount, as text, when the block shows one. */
export const rowTotal = (props: Drawn, row: KinSpaceRow) => {
  const name = amountColumn(props);
  return name === undefined ? null : props.kit.text(fieldOf(props, name), row.values[name]);
};

/**
 * What a paged list holds after loading one more page: the older change number, so a later
 * `sinceSeq` still covers rows read earlier, and its stamp only while every page agrees on it.
 */
export const heldAfterPage = (
  held: { readonly seq: number | undefined; readonly stamp: string | undefined },
  page: { readonly seq: number; readonly stamp?: string | undefined },
) => ({
  seq: held.seq === undefined ? undefined : Math.min(held.seq, page.seq),
  stamp: held.stamp === page.stamp ? held.stamp : "",
});

/** Applies an incremental host delta (`sinceSeq`) onto an already-loaded row prefix. */
export function applySpaceRowsDelta(
  prev: ReadonlyArray<KinSpaceRow>,
  delta: KinSpaceRowsDelta,
  limit: number,
): ReadonlyArray<KinSpaceRow> {
  if (delta.updated.length === 0 && delta.removed.length === 0) return prev;
  const drop = new Set<string>(delta.removed);
  for (const item of delta.updated) drop.add(item.row.key);
  const next = prev.filter((row) => !drop.has(row.key));
  for (const item of delta.updated) {
    const at = Math.max(0, Math.min(item.index, next.length));
    next.splice(at, 0, item.row);
  }
  return next.length > limit ? next.slice(0, limit) : next;
}

/** The record's name, with its private mark. */
export function RowName(props: {
  readonly drawn: Drawn;
  readonly row: KinSpaceRow;
  readonly className?: string;
}) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className={props.className ?? "truncate text-sm font-medium text-foreground"}>
        {nameOf(props.drawn, props.row)}
      </span>
      {props.row.sensitive === true ? <KinWorkPrivateMark /> : null}
    </span>
  );
}

/** A group's name as its kind draws it: a person with their initials, a choice with its shade. */
export function GroupLabel(props: { readonly drawn: Drawn; readonly value: string | null }) {
  const { drawn, value } = props;
  const field = fieldOf(drawn, drawn.block.groupBy);
  const name = groupName(drawn.kit, field, value);
  if (field?.kind === "person" && value !== null)
    return <PersonValue id={value} name={name} className="font-semibold text-foreground" />;
  return (
    <span className="flex min-w-0 items-center gap-2">
      {field?.kind === "choice" ? <ToneDot tone={choiceTone(field, value)} /> : null}
      <span className="truncate font-semibold text-foreground">{name}</span>
    </span>
  );
}
