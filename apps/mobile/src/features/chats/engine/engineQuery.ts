import type { AvalonViewQuery } from "@t3tools/client-runtime/avalon/engine/lists";
import type { AvalonEngineColumn, AvalonEngineRow } from "@t3tools/contracts";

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

export function engineSearchTargets(input: {
  readonly lists: ReadonlyArray<{
    readonly id: string;
    readonly query: AvalonViewQuery;
    readonly savedSearch: string | undefined;
  }>;
  readonly opened: string | null;
  readonly visible: ReadonlySet<string>;
  readonly previous: string;
  readonly next: string;
}): ReadonlyArray<string> {
  const { lists, next, opened, previous, visible } = input;
  if (opened !== null) return lists.some((one) => one.id === opened) ? [opened] : [];
  if (lists.length <= 1) return lists.map((one) => one.id);
  const singleVisible = visible.size === 1;
  const clearing = next.trim() === "";
  return lists.flatMap((list) => {
    const current = list.query.search ?? "";
    const isVisible = visible.has(list.id);
    if (!isVisible) return clearing && previous !== "" && current === previous ? [list.id] : [];
    const hasOwnSavedSearch =
      list.savedSearch !== undefined &&
      list.savedSearch.trim() !== "" &&
      current === list.savedSearch &&
      current !== previous;
    if (hasOwnSavedSearch && (!singleVisible || clearing)) return [];
    return [list.id];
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
