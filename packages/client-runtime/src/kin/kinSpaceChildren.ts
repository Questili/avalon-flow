import {
  type KinSpaceChildRowsResult,
  type KinSpaceField,
  type KinSpaceOpenedRecord,
  type KinSpaceRow,
  type KinSpaceValues,
  type KinSpaceView,
} from "@t3tools/contracts";

import { kinSpaceListView } from "./kinSpace.ts";

/** One child table of an opened record, as the host sent it with the record. */
export type KinSpaceChildTable = NonNullable<KinSpaceOpenedRecord["children"]>[number];

export const KIN_SPACE_CHILD_PAGE = 50;
/** The most rows the host sends in one page (`KinPageInputFields.limit`). */
const PAGE_CAP = 100;

/** One authoritative first page and any subsequent pages fetched by this reader. */
export interface KinSpaceChildState {
  readonly rows: ReadonlyArray<KinSpaceRow>;
  readonly total: number;
  /** Undefined until the host answered; null once every row is here. */
  readonly nextCursor: string | null | undefined;
  /** Null until the host said what this reader may do, or on a host without child writes. */
  readonly can: KinSpaceChildRowsResult["can"] | null;
  readonly editable: ReadonlyArray<string>;
}

export const kinSpaceChildStart = (table: KinSpaceChildTable): KinSpaceChildState => ({
  rows: table.rows,
  total: table.total,
  nextCursor: table.nextCursor,
  can: table.can ?? null,
  editable: table.editableFields ?? [],
});

/** A page the host sent: the first replaces what is shown, a later one is added under it. */
export function kinSpaceChildPage(
  held: KinSpaceChildState,
  page: KinSpaceChildRowsResult,
  more: boolean,
): KinSpaceChildState {
  const seen = new Set(page.rows.map((row) => row.key));
  return {
    rows: more ? [...held.rows.filter((row) => !seen.has(row.key)), ...page.rows] : page.rows,
    total: page.total,
    nextCursor: page.nextCursor,
    can: page.can,
    editable: page.editableFields,
  };
}

export const kinSpaceChildHasMore = (state: KinSpaceChildState) =>
  typeof state.nextCursor === "string" && state.rows.length < state.total;

/** Read again what is shown, so a change lands where the person was looking. */
export const kinSpaceChildReloadLimit = (state: KinSpaceChildState) =>
  Math.min(PAGE_CAP, Math.max(KIN_SPACE_CHILD_PAGE, state.rows.length + 1));

export const kinSpaceChildRowCan = (can: KinSpaceChildRowsResult["can"], row: KinSpaceRow) => ({
  edit: can.edit && row.can.edit,
  remove: can.remove && row.can.remove,
});

/** Whether the table offers any change to this reader. */
export const kinSpaceChildWrites = (state: KinSpaceChildState) =>
  state.can !== null && (state.can.add || state.can.edit || state.can.remove);

/**
 * The fields a child row's form writes: only the host's editable ones, described by the table's
 * columns or the child list's fields in this view. Files and fields this view can't describe are
 * left out rather than guessed at.
 */
export function kinSpaceChildFields(
  view: KinSpaceView,
  table: KinSpaceChildTable,
  editable: ReadonlyArray<string>,
): ReadonlyArray<KinSpaceField> {
  const offered = [...table.fields, ...kinSpaceListView(view, table.list).fields];
  return editable.flatMap((name) => {
    const field = offered.find((one) => one.name === name);
    return field && !field.attachment ? [{ ...field, writes: true }] : [];
  });
}

/** A row being typed before it exists: the field editors draw it like any other row. */
export const kinSpaceDraftRow = (values: KinSpaceValues): KinSpaceRow => ({
  key: "DRAFT-1",
  rev: 0,
  values,
  can: { edit: true, remove: false },
});

/** Only values that say something: a cleared field is left out of a new row. */
export const kinSpaceDraftValues = (values: KinSpaceValues): KinSpaceValues =>
  Object.fromEntries(
    Object.entries(values).filter(
      ([, value]) => value !== null && value !== undefined && value !== "",
    ),
  );
