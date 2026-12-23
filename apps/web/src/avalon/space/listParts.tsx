import { avalonSpaceRowColumns } from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import type {
  AvalonSpaceField,
  AvalonSpaceList,
  AvalonSpaceListBlock,
  AvalonSpaceRow,
  AvalonSpaceRowsDelta,
  AvalonSpaceRowsResult,
  avalonSpaceGroups,
} from "@t3tools/contracts";

import { cn } from "../../lib/utils";
import { AVALON_TASK_LEAD_TONE } from "../AvalonTaskRowParts";
import { AvalonWorkPrivateMark } from "../AvalonWorkParts";
import { groupName, type Kit, type Send } from "./kit";
import { SPACE_HAIRLINE, SPACE_WELL } from "./surfaces";
import { Amount, PersonValue, choiceTone, ToneDot } from "./values";

/** What a shape needs of its page: how values read, and how a record opens or changes. */
export type DrawnKit = Pick<
  Kit,
  | "target"
  | "view"
  | "m"
  | "text"
  | "edit"
  | "currency"
  | "amount"
  | "send"
  | "mayChange"
  | "now"
  | "param"
  | "openKey"
  | "listTools"
> &
  Partial<Pick<Kit, "open" | "openLink">>;

/** What a list may add to each of its records, beyond the record's own fields. */
export interface RowSlots {
  /** A control of its own before the record, such as a tick. */
  readonly control?: (row: AvalonSpaceRow) => React.ReactNode;
  /** What the record is read by before its name, such as its time. */
  readonly before?: (row: AvalonSpaceRow) => React.ReactNode;
  /** The one coloured word: late, or nearly at a limit. */
  readonly said?: (
    row: AvalonSpaceRow,
  ) => { readonly text: string; readonly tone: "late" | "soon" } | null;
  /** Under the name and its line, such as how much is left. */
  readonly under?: (row: AvalonSpaceRow) => React.ReactNode;
  /** What this reader may do to it, after the record. */
  readonly end?: (row: AvalonSpaceRow) => React.ReactNode;
  /** Said at the end of a board lane's header, such as the finished lanes folded into it. */
  readonly lane?: (value: string | null) => React.ReactNode;
  /** Finished, good or bad: the name steps back. */
  readonly quiet?: (row: AvalonSpaceRow) => boolean;
}

/** A list block as one of its shapes draws it. */
export interface Drawn {
  readonly slots?: RowSlots;
  readonly block: AvalonSpaceListBlock;
  readonly kit: DrawnKit;
  readonly list: AvalonSpaceList;
  readonly fields: ReadonlyArray<AvalonSpaceField>;
  readonly groups: ReturnType<typeof avalonSpaceGroups>;
  /** A group's total, or the block's currency's zero when the group has none to add. */
  readonly sum: (rows: ReadonlyArray<AvalonSpaceRow>) => string | null;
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
  /** Every matching row is loaded, so counts taken from the rows themselves are whole. */
  readonly complete?: boolean;
  /** Group names this shape gives itself (a calendar's days), in place of the field's values. */
  readonly groupLabel?: (value: string | null) => { readonly text: string; readonly late: boolean };
  /** The day a row's stay ends, for a calendar that shows it under each day it covers. */
  readonly until?: (row: AvalonSpaceRow) => string | null;
  /** Every group keeps its heading, even a lone one: a calendar's day is said nowhere else. */
  readonly everyBand?: boolean;
  /** The way into a row (`avalonSpaceRowOpen`); none leaves it inert. */
  readonly opener: (row: AvalonSpaceRow) => (() => void) | undefined;
}

export const fieldOf = (props: Drawn, name: string | undefined) =>
  name === undefined ? undefined : props.fields.find((field) => field.name === name);

/** The column a row is named by: its title wherever the block puts it (`avalonSpaceRowColumns`). */
export const nameColumn = (props: Drawn) => avalonSpaceRowColumns(props.block, props.fields).name;

export const nameOf = (props: Drawn, row: AvalonSpaceRow) =>
  props.kit.text(fieldOf(props, nameColumn(props)), row.values[nameColumn(props)]) ?? row.key;

/**
 * The column every shape sets at the record's right edge: the block's total, or else its last money
 * or number column, so an amount is never folded away under the name on a phone.
 */
export const amountColumn = (props: Drawn) =>
  props.block.total ??
  avalonSpaceRowColumns(props.block, props.fields).rest.findLast((name) => {
    const kind = fieldOf(props, name)?.kind;
    return kind === "money" || kind === "number";
  });

/**
 * The columns after the name, less the one the block is grouped by (its group already says it)
 * and less the amount, which every shape sets apart.
 */
export const restColumns = (props: Drawn) =>
  avalonSpaceRowColumns(props.block, props.fields).rest.filter(
    (name) => name !== props.block.groupBy && name !== amountColumn(props),
  );

/** The row's amount, as text, when the block shows one. */
export const rowTotal = (props: Drawn, row: AvalonSpaceRow) => {
  const name = amountColumn(props);
  return name === undefined ? null : props.kit.text(fieldOf(props, name), row.values[name]);
};

/** Applies an incremental host delta (`sinceSeq`) onto an already-loaded row prefix. */
function applySpaceRowsDelta(
  prev: ReadonlyArray<AvalonSpaceRow>,
  delta: AvalonSpaceRowsDelta,
  limit: number,
): ReadonlyArray<AvalonSpaceRow> {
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

const SPACE_WINDOW_PAGE_SIZE = 50;

/** Refreshes a loaded row window in place, trying a `sinceSeq` delta before cursor-paging. */
export async function fetchSpaceRowsWindow(args: {
  readonly send: Send;
  readonly part: AvalonSpaceListBlock["id"];
  readonly param?: string | undefined;
  readonly groupValue?: string | null | undefined;
  readonly targetCount: number;
  readonly since?:
    | {
        readonly seq: number | undefined;
        readonly stamp: string | undefined;
      }
    | null
    | undefined;
  readonly getBaseRows: () => ReadonlyArray<AvalonSpaceRow>;
  readonly isCurrent: () => boolean;
}): Promise<{
  readonly rows: ReadonlyArray<AvalonSpaceRow>;
  readonly total: number;
  readonly cursor: string | null;
  readonly seq: number | undefined;
  readonly stamp: string | undefined;
} | null> {
  const { send, part, param, groupValue, targetCount, since, getBaseRows, isCurrent } = args;
  const base = {
    part,
    ...(param === undefined ? {} : { param }),
    ...(groupValue === undefined ? {} : { groupValue }),
  };
  const collected: Array<AvalonSpaceRow> = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  let total = 0;
  let nextCursor: string | null = null;
  let lastSeq: number | undefined;
  let lastStamp: string | undefined;
  let keepReading = true;
  const read = (out: AvalonSpaceRowsResult) => {
    total = out.total;
    nextCursor = out.nextCursor;
    lastSeq = lastSeq === undefined ? out.seq : Math.min(lastSeq, out.seq);
    lastStamp = lastStamp === undefined || lastStamp === out.stamp ? out.stamp : "";
    for (const row of out.rows) {
      if (!seen.has(row.key)) {
        seen.add(row.key);
        collected.push(row);
      }
    }
    cursor = nextCursor ?? undefined;
    return nextCursor !== null && collected.length < targetCount;
  };
  if (since?.seq !== undefined) {
    const out = await send.rows({
      ...base,
      window: targetCount,
      sinceSeq: since.seq,
      ...(since.stamp === undefined ? {} : { sinceStamp: since.stamp }),
    });
    if (!isCurrent() || !out.ok) return null;
    const delta = out.value.delta;
    if (delta !== undefined) {
      const nextRows = applySpaceRowsDelta(getBaseRows(), delta, targetCount);
      // A delta that leaves a different number of rows than the host holds is re-read whole.
      if (nextRows.length === Math.min(out.value.total, targetCount)) {
        return {
          rows: nextRows,
          total: out.value.total,
          cursor: out.value.nextCursor,
          seq: out.value.seq,
          stamp: out.value.stamp,
        };
      }
    } else {
      // The host sends the held rows again a page at a time; the rest follow its cursor.
      keepReading = read(out.value);
    }
  }
  while (keepReading) {
    const remaining = targetCount - collected.length;
    const limit = Math.max(SPACE_WINDOW_PAGE_SIZE, Math.min(remaining, 100));
    const out = await send.rows({
      ...base,
      limit,
      ...(cursor === undefined ? {} : { cursor }),
    });
    if (!isCurrent() || !out.ok) return null;
    keepReading = read(out.value);
  }
  return { rows: collected, total, cursor: nextCursor, seq: lastSeq, stamp: lastStamp };
}

/** The record's name, with its private mark. */
export function RowName(props: {
  readonly drawn: Drawn;
  readonly row: AvalonSpaceRow;
  readonly className?: string;
}) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className={props.className ?? "truncate text-sm font-medium text-foreground"}>
        {nameOf(props.drawn, props.row)}
      </span>
      {props.row.sensitive === true ? <AvalonWorkPrivateMark /> : null}
    </span>
  );
}

/** A group's name as its kind draws it: a person with their initials, a choice with its shade. */
export function GroupLabel(props: { readonly drawn: Drawn; readonly value: string | null }) {
  const { drawn, value } = props;
  const own = drawn.groupLabel?.(value);
  if (own !== undefined)
    return (
      <span
        className={cn(
          "truncate font-semibold",
          own.late ? AVALON_TASK_LEAD_TONE.late : "text-foreground",
        )}
      >
        {own.text}
      </span>
    );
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

/** A group's heading over its rows: its name, how many, and its total where it has one. */
export function GroupBand(props: {
  readonly label: React.ReactNode;
  readonly count: number | null;
  readonly sum: string | null;
}) {
  return (
    <h3
      className={cn(
        "flex min-h-9 items-center gap-2 border-b px-4 text-xs",
        SPACE_WELL,
        SPACE_HAIRLINE,
      )}
    >
      {props.label}
      {props.count === null ? null : (
        <span className="tabular-nums text-foreground/70">{props.count}</span>
      )}
      {props.sum === null || props.sum === "" ? null : (
        <Amount text={props.sum} className="ms-auto font-semibold text-foreground" />
      )}
    </h3>
  );
}

/** Whether more than one group has rows; a lone group's heading would only repeat the list's. */
export const bandsShown = (groups: Drawn["groups"]) =>
  groups.filter((group) => group.rows.length > 0).length > 1;
