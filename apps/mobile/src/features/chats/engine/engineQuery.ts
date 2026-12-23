import type { AvalonListQuery } from "@t3tools/client-runtime/avalon/engine/lists";
import type { AvalonEngineColumn, AvalonEngineRow } from "@t3tools/contracts";

export type EngineFilter = NonNullable<AvalonListQuery["filters"]>[number];

export const engineFilterOf = (query: AvalonListQuery, name: string): EngineFilter | undefined =>
  query.filters?.find((filter) => filter.name === name);

export function engineWithFilter(
  query: AvalonListQuery,
  name: string,
  filter: Omit<EngineFilter, "name"> | null,
): AvalonListQuery {
  const rest = (query.filters ?? []).filter((one) => one.name !== name);
  return { ...query, filters: filter === null ? rest : [...rest, { name, ...filter }] };
}

/** Ticks a value on or off; with none left the filter goes. */
export function engineToggled(
  query: AvalonListQuery,
  name: string,
  value: string,
): AvalonListQuery {
  const held = engineFilterOf(query, name)?.is ?? [];
  const next = held.includes(value) ? held.filter((one) => one !== value) : [...held, value];
  return engineWithFilter(query, name, next.length === 0 ? null : { is: next });
}

/** Clearing sort keeps any search and filters in place. */
export function engineClearSort(query: AvalonListQuery): AvalonListQuery {
  const { sort: _sort, ...rest } = query;
  return rest;
}

/** Sorting by the same field again turns it round; an explicit direction sets it directly. */
export function engineSorted(
  query: AvalonListQuery,
  name: string,
  down?: boolean,
): AvalonListQuery {
  const { sort } = query;
  return {
    ...query,
    sort: { name, down: down ?? (sort?.name === name ? !sort.down : false) },
  };
}

/**
 * Columns the host can sort by. Links are excluded because their id order would leak hidden
 * targets, and multi-valued or file columns have no single sort key.
 */
export function engineSortableColumns(
  columns: ReadonlyArray<AvalonEngineColumn>,
): ReadonlyArray<AvalonEngineColumn> {
  return columns.filter((column) => {
    const { type } = column;
    if (type._tag === "file" || type._tag === "link") return false;
    if (type._tag === "text" && (type.long || type.many)) return false;
    if ("many" in type && type.many) return false;
    return true;
  });
}

export type EngineFilterChoices =
  | { readonly kind: "values"; readonly of: ReadonlyArray<{ id: string; label: string }> }
  | { readonly kind: "days" }
  | null;

/** What a column can be narrowed by. People and visible links are the ones on the rows read so far. */
export function engineFilterChoices(
  column: AvalonEngineColumn,
  rows: ReadonlyArray<AvalonEngineRow>,
  yesNo: { readonly yes: string; readonly no: string },
  selected: ReadonlyArray<string> = [],
): EngineFilterChoices {
  switch (column.type._tag) {
    case "choice":
      return { kind: "values", of: column.type.of };
    case "yesno":
      return {
        kind: "values",
        of: [
          { id: "true", label: yesNo.yes },
          { id: "false", label: yesNo.no },
        ],
      };
    case "date":
      return { kind: "days" };
    case "person": {
      const people = new Map<string, string>();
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
      const links = new Map<string, string>();
      for (const row of rows) {
        const cell = row.cells[column.name];
        if (typeof cell === "object" && cell?._tag === "links")
          for (const one of cell.to) if (one.id !== null) links.set(one.id, one.title);
      }
      for (const id of selected) if (!links.has(id)) links.set(id, id);
      return links.size < 2 && selected.length === 0
        ? null
        : { kind: "values", of: [...links].map(([id, label]) => ({ id, label })) };
    }
    default:
      return null;
  }
}
