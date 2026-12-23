import {
  type AvalonSpaceChildRowsResult,
  type AvalonSpaceField,
  type AvalonSpaceOpenedRecord,
  type AvalonSpaceRow,
  type AvalonSpaceValues,
  type AvalonSpaceView,
} from "@t3tools/contracts";

import { avalonSpaceListView } from "./avalonSpace.ts";

/** One child table of an opened record, as the host sent it with the record. */
export type AvalonSpaceChildTable = NonNullable<AvalonSpaceOpenedRecord["children"]>[number];

export const AVALON_SPACE_CHILD_PAGE = 50;
/** The most rows the host sends in one page (`AvalonPageInputFields.limit`). */
const PAGE_CAP = 100;

/** One authoritative first page and any subsequent pages fetched by this reader. */
export interface AvalonSpaceChildState {
  readonly rows: ReadonlyArray<AvalonSpaceRow>;
  readonly total: number;
  /** Undefined until the host answered; null once every row is here. */
  readonly nextCursor: string | null | undefined;
  /** Null until the host said what this reader may do, or on a host without child writes. */
  readonly can: AvalonSpaceChildRowsResult["can"] | null;
  readonly editable: ReadonlyArray<string>;
}

export const avalonSpaceChildStart = (table: AvalonSpaceChildTable): AvalonSpaceChildState => ({
  rows: table.rows,
  total: table.total,
  nextCursor: table.nextCursor,
  can: table.can ?? null,
  editable: table.editableFields ?? [],
});

/** A page the host sent: the first replaces what is shown, a later one is added under it. */
export function avalonSpaceChildPage(
  held: AvalonSpaceChildState,
  page: AvalonSpaceChildRowsResult,
  more: boolean,
): AvalonSpaceChildState {
  const seen = new Set(page.rows.map((row) => row.key));
  return {
    rows: more ? [...held.rows.filter((row) => !seen.has(row.key)), ...page.rows] : page.rows,
    total: page.total,
    nextCursor: page.nextCursor,
    can: page.can,
    editable: page.editableFields,
  };
}

export const avalonSpaceChildHasMore = (state: AvalonSpaceChildState) =>
  typeof state.nextCursor === "string" && state.rows.length < state.total;

/** Read again what is shown, so a change lands where the person was looking. */
export const avalonSpaceChildReloadLimit = (state: AvalonSpaceChildState) =>
  Math.min(PAGE_CAP, Math.max(AVALON_SPACE_CHILD_PAGE, state.rows.length + 1));

export const avalonSpaceChildRowCan = (
  can: AvalonSpaceChildRowsResult["can"],
  row: AvalonSpaceRow,
) => ({
  edit: can.edit && row.can.edit,
  remove: can.remove && row.can.remove,
});

/** Whether the table offers any change to this reader. */
export const avalonSpaceChildWrites = (state: AvalonSpaceChildState) =>
  state.can !== null && (state.can.add || state.can.edit || state.can.remove);

/**
 * The fields a child row's form writes: only the host's editable ones, described by the table's
 * columns or the child list's fields in this view. Files and fields this view can't describe are
 * left out rather than guessed at.
 */
export function avalonSpaceChildFields(
  view: AvalonSpaceView,
  table: AvalonSpaceChildTable,
  editable: ReadonlyArray<string>,
): ReadonlyArray<AvalonSpaceField> {
  const offered = [...table.fields, ...avalonSpaceListView(view, table.list).fields];
  return editable.flatMap((name) => {
    const field = offered.find((one) => one.name === name);
    return field && !field.attachment ? [{ ...field, writes: true }] : [];
  });
}

/** A row being typed before it exists: the field editors draw it like any other row. */
export const avalonSpaceDraftRow = (values: AvalonSpaceValues): AvalonSpaceRow => ({
  key: "DRAFT-1",
  rev: 0,
  values,
  can: { edit: true, remove: false },
});

/** Only values that say something: a cleared field is left out of a new row. */
export const avalonSpaceDraftValues = (values: AvalonSpaceValues): AvalonSpaceValues =>
  Object.fromEntries(
    Object.entries(values).filter(
      ([, value]) => value !== null && value !== undefined && value !== "",
    ),
  );
