import type {
  KinEngineListBlock,
  KinEngineListInput,
  KinEngineRow,
  KinEngineValueType,
} from "@t3tools/contracts";

/** What a reader has narrowed a list to. The empty one shows the list as its page has it. */
export type KinListQuery = Pick<KinEngineListInput, "search" | "filters" | "sort" | "group">;
export const KIN_LIST_QUERY: KinListQuery = {};

/** The query without what says nothing, so the same view always asks the same thing. */
export function kinListQuery(query: KinListQuery): KinListQuery {
  const search = query.search?.trim().slice(0, 200);
  const filters = query.filters?.filter(
    (one) => (one.is?.length ?? 0) > 0 || one.from !== undefined || one.before !== undefined,
  );
  return {
    ...(search ? { search } : {}),
    ...(filters?.length ? { filters } : {}),
    ...(query.sort === undefined ? {} : { sort: query.sort }),
    ...(query.group === undefined ? {} : { group: query.group }),
  };
}

export const kinListNarrowed = (query: KinListQuery) =>
  query.search !== undefined || query.filters !== undefined;

/** Which columns can filter, sort and group a list. Amounts and long text can't. */
export function kinListControls(block: Pick<KinEngineListBlock, "columns">) {
  const tags = (...all: ReadonlyArray<KinEngineValueType["_tag"]>) =>
    block.columns.filter((one) => all.includes(one.type._tag));
  return {
    filter: tags("choice", "person", "link", "yesno", "date"),
    sort: block.columns.filter(
      (one) => one.type._tag !== "file" && !(one.type._tag === "text" && one.type.long),
    ),
    group: tags("choice", "person", "link", "yesno").filter(
      (one) => !("many" in one.type && one.type.many),
    ),
  };
}

/** A next page under the ones already read. The newest page's counts win; no record shows twice. */
export function kinListMore(
  held: KinEngineListBlock,
  page: KinEngineListBlock,
): KinEngineListBlock {
  const { next: _next, ...rest } = held;
  const fresh = new Map(page.rows.map((row) => [row.id, row]));
  const known = new Set(held.rows.map((row) => row.id));
  return {
    ...rest,
    count: page.count,
    ...(page.total === undefined ? {} : { total: page.total }),
    ...(page.groups === undefined ? {} : { groups: page.groups }),
    rows: [
      ...held.rows.map((row) => fresh.get(row.id) ?? row),
      ...page.rows.filter((row) => !known.has(row.id)),
    ],
    ...(page.next === undefined ? {} : { next: page.next }),
  };
}

export interface KinHeldList {
  readonly block: KinEngineListBlock;
  /** New records waiting behind "3 new". */
  readonly fresh: number;
  /** Shown in their old place though they left the list; nothing can be done to them there. */
  readonly gone: ReadonlySet<string>;
  /** Showing the newest would move rows. */
  readonly moved: boolean;
}

/**
 * The newest answer in the order already on screen: values change where they stand, and nothing
 * moves under a finger until the reader asks for it.
 */
export function kinHoldList(
  shown: ReadonlyArray<KinEngineRow>,
  newest: KinEngineListBlock,
): KinHeldList {
  const fresh = new Map(newest.rows.map((row) => [row.id, row]));
  const known = new Set(shown.map((row) => row.id));
  const gone = new Set(shown.filter((row) => !fresh.has(row.id)).map((row) => row.id));
  const added = newest.rows.filter((row) => !known.has(row.id)).length;
  const moved =
    shown.length !== newest.rows.length ||
    shown.some((row, at) => newest.rows[at]?.id !== row.id);
  return {
    block: {
      ...newest,
      rows: shown.map((row) => fresh.get(row.id) ?? { ...row, can: [] }),
    },
    fresh: added,
    gone,
    moved,
  };
}
