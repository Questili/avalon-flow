import { avalonSpaceRowColumns } from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import { groupName } from "@t3tools/client-runtime/avalon/avalonSpaceDisplay";
import type {
  AvalonSpaceField,
  AvalonSpaceList,
  AvalonSpaceListBlock,
  AvalonSpaceRow,
  avalonSpaceGroups,
} from "@t3tools/contracts";

import { cn } from "../../lib/utils";
import { avalonRow } from "../avalonRowMotion";
import type { Kit } from "./kit";
import { SPACE_HAIRLINE, SPACE_WELL } from "./surfaces";
import { Amount, PersonValue, choiceTone, ToneDot } from "./values";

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
  /** What was just done to it is still being saved. */
  readonly saving?: (row: AvalonSpaceRow) => boolean;
  /** Rows are being chosen, so none leads anywhere. */
  readonly choosing?: boolean;
  /** Said at the end of a board lane's header, such as the finished lanes folded into it. */
  readonly lane?: (value: string | null) => React.ReactNode;
  /** Finished, good or bad: the name steps back. */
  readonly quiet?: (row: AvalonSpaceRow) => boolean;
}

/** A list block as one of its shapes draws it. */
export interface Drawn {
  readonly slots?: RowSlots;
  readonly block: AvalonSpaceListBlock;
  readonly kit: Kit;
  readonly list: AvalonSpaceList;
  readonly fields: ReadonlyArray<AvalonSpaceField>;
  readonly groups: ReturnType<typeof avalonSpaceGroups>;
  /** The host's total across all matching records. */
  readonly totalText: string | null;
  /** The host's count of a group, across all matching records. */
  readonly groupCount?: (value: string | null) => number | undefined;
  /** The host's total of a group, across all matching records. */
  readonly groupSum?: (value: string | null) => string | null | undefined;
  /** Group names this shape gives itself (a calendar's days), in place of the field's values. */
  readonly groupLabel?: (value: string | null) => string;
  /** Said after a day a calendar is headed by, such as the zone its times are in. */
  readonly dayNote?: (day: string) => string | undefined;
  /** The day a row's stay ends, for a calendar that shows it under each day it covers. */
  readonly until?: (row: AvalonSpaceRow) => string | null;
  /** Every group keeps its heading, even a lone one: a calendar's day is said nowhere else. */
  readonly everyBand?: boolean;
  /** The way into a row; none leaves it inert. */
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

/** The record's name. */
export function RowName(props: {
  readonly drawn: Drawn;
  readonly row: AvalonSpaceRow;
  readonly className: string;
}) {
  return <span className={props.className}>{nameOf(props.drawn, props.row)}</span>;
}

/** A group's name as its kind draws it: a person with their initials, a choice with its shade. */
export function GroupLabel(props: { readonly drawn: Drawn; readonly value: string | null }) {
  const { drawn, value } = props;
  const own = drawn.groupLabel?.(value);
  if (own !== undefined)
    return <span className="truncate font-semibold text-foreground">{own}</span>;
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
      ref={avalonRow}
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
