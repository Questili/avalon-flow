import type { AvalonViewQuery } from "@t3tools/client-runtime/avalon/engine/lists";
import type {
  AvalonEngineColumn,
  AvalonEnginePageView,
  AvalonEngineRow,
} from "@t3tools/contracts/avalonEngine";

export type EngineFilter = NonNullable<AvalonViewQuery["filters"]>[number];

const DAY_MS = 86_400_000;
/** The day `by` days after this one. */
export const engineDayAfter = (day: string, by: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + by * DAY_MS).toISOString().slice(0, 10);

export const engineFilterOf = (query: AvalonViewQuery, name: string): EngineFilter | undefined =>
  query.filters?.find((filter) => filter.name === name);

export function engineWithFilter(
  query: AvalonViewQuery,
  name: string,
  filter: Omit<EngineFilter, "name"> | null,
): AvalonViewQuery {
  const rest = (query.filters ?? []).filter((one) => one.name !== name);
  return { ...query, filters: filter === null ? rest : [...rest, { name, ...filter }] };
}

/** Ticks a value on or off; with none left the filter goes. */
export function engineToggled(
  query: AvalonViewQuery,
  name: string,
  value: string,
): AvalonViewQuery {
  const held = engineFilterOf(query, name)?.is ?? [];
  const next = held.includes(value) ? held.filter((one) => one !== value) : [...held, value];
  return engineWithFilter(query, name, next.length === 0 ? null : { is: next });
}

/** Clearing sort keeps any search and filters in place. */
export function engineClearSort(query: AvalonViewQuery): AvalonViewQuery {
  const { sort: _sort, ...rest } = query;
  return rest;
}

/** A null field takes the groups away; none at all goes back to the list's own. */
export function engineGrouped(
  query: AvalonViewQuery,
  group: string | null | undefined,
): AvalonViewQuery {
  const { group: _group, ...rest } = query;
  return group === undefined ? rest : { ...rest, group };
}

/** Sorting by the same field again turns it round; an explicit direction sets it directly. */
export function engineSorted(
  query: AvalonViewQuery,
  name: string,
  down?: boolean,
): AvalonViewQuery {
  const { sort } = query;
  return {
    ...query,
    sort: { name, down: down ?? (sort?.name === name ? !sort.down : false) },
  };
}

export type EngineFilterChoices =
  | { readonly kind: "values"; readonly of: ReadonlyArray<{ id: string; label: string }> }
  | { readonly kind: "days" }
  | null;

/**
 * Which lists receive a page-bar search edit. Targets every list on the page except one whose own
 * saved-view search is actively protected, so pending, zero-match, or off-tab lists never stall on
 * stale search terms.
 */
export function engineSearchTargets(input: {
  readonly lists: ReadonlyArray<{
    readonly id: string;
    readonly query: AvalonViewQuery;
    readonly savedSearch: string | undefined;
  }>;
  readonly opened: string | null;
  readonly previous: string;
}): ReadonlyArray<string> {
  const { lists, opened, previous } = input;
  if (opened !== null) return lists.some((one) => one.id === opened) ? [opened] : [];
  if (lists.length <= 1) return lists.map((one) => one.id);
  return lists.flatMap((list) => {
    const current = list.query.search ?? "";
    const hasOwnSavedSearch =
      list.savedSearch !== undefined &&
      list.savedSearch.trim() !== "" &&
      current === list.savedSearch &&
      current !== previous;
    return hasOwnSavedSearch ? [] : [list.id];
  });
}

/** Words typed while a page loaded, once it shows whether it has anything to search. */
export const engineEarlySearch = (
  page: Pick<AvalonEnginePageView, "about" | "blocks" | "unused">,
  typed: string,
): string =>
  page.about === undefined &&
  page.unused !== true &&
  page.blocks.some((block) => block._tag === "list")
    ? typed
    : "";

/**
 * Synchronizes a newly opened tab with an active page-bar search unless the tab holds its own
 * saved-view search.
 */
export function engineTabSearch(
  list: {
    readonly query: AvalonViewQuery;
    readonly savedSearch: string | undefined;
  },
  barSearch: string,
): AvalonViewQuery | null {
  if (barSearch.trim() === "") return null;
  const current = list.query.search ?? "";
  if (current === barSearch) return null;
  const hasOwnSavedSearch =
    list.savedSearch !== undefined &&
    list.savedSearch.trim() !== "" &&
    current === list.savedSearch;
  if (hasOwnSavedSearch) return null;
  return { ...list.query, search: barSearch };
}

/**
 * Returns the list's search term when it differs from the page search bar, so stacked sections and
 * list headers can surface an explicit removable search chip.
 */
export function engineSectionSearchChip(
  listSearch: string | undefined,
  barSearch: string,
): string | null {
  const term = listSearch?.trim() ?? "";
  return term !== "" && term !== barSearch.trim() ? term : null;
}

/**
 * Computes query updates needed when returning from an opened list to a multi-list page so every
 * unprotected list matches the active page search bar.
 */
export function engineReturnSearch(
  lists: ReadonlyArray<{
    readonly id: string;
    readonly query: AvalonViewQuery;
    readonly savedSearch: string | undefined;
  }>,
  barSearch: string,
): ReadonlyArray<{ readonly id: string; readonly query: AvalonViewQuery }> {
  if (barSearch.trim() === "") return [];
  return lists.flatMap((list) => {
    const synced = engineTabSearch(list, barSearch);
    return synced === null ? [] : [{ id: list.id, query: synced }];
  });
}

/** The kind of record a column's filter finds by name on the host; null when no one kind says. */
export const engineFindsKind = ({ type }: AvalonEngineColumn): string | null =>
  type._tag === "link" && type.kind !== "any" ? type.kind : null;

/**
 * The values a column can be ticked for. A link found by name lists only what is ticked; one to
 * records of any kind has the ones on the rows read so far.
 */
export function engineFilterChoices(
  column: AvalonEngineColumn,
  rows: ReadonlyArray<AvalonEngineRow>,
  words: { readonly yes: string; readonly no: string; readonly chosen: string },
  selected: ReadonlyArray<string> = [],
  /** Names already known by id: everyone here, or the records picked in a filter. */
  known: ReadonlyMap<string, string> = new Map(),
): EngineFilterChoices {
  switch (column.type._tag) {
    case "choice":
      return { kind: "values", of: column.type.of };
    case "yesno":
      return {
        kind: "values",
        of: [
          { id: "true", label: words.yes },
          { id: "false", label: words.no },
        ],
      };
    case "date":
      return { kind: "days" };
    case "person": {
      const people = new Map(known);
      for (const row of rows) {
        const cell = row.cells[column.name];
        if (typeof cell === "object" && cell?._tag === "people")
          for (const one of cell.who) people.set(one.id, one.name);
      }
      for (const id of selected) if (!people.has(id)) people.set(id, id);
      return people.size < 2 && selected.length === 0
        ? null
        : { kind: "values", of: [...people].map(([id, label]) => ({ id, label })) };
    }
    case "link": {
      const links = new Map(known);
      for (const row of rows) {
        const cell = row.cells[column.name];
        if (typeof cell === "object" && cell?._tag === "links")
          for (const one of cell.to) if (one.id !== null) links.set(one.id, one.title);
      }
      if (engineFindsKind(column) !== null)
        return {
          kind: "values",
          of: selected.map((id) => ({ id, label: links.get(id) ?? words.chosen })),
        };
      for (const id of selected) if (!links.has(id)) links.set(id, words.chosen);
      return links.size < 2 && selected.length === 0
        ? null
        : { kind: "values", of: [...links].map(([id, label]) => ({ id, label })) };
    }
    default:
      return null;
  }
}
