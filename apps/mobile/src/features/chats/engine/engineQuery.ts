import type { KinViewQuery } from "@t3tools/client-runtime/kin/engine/lists";
import type { KinEngineColumn, KinEngineRow } from "@t3tools/contracts";

export type EngineFilter = NonNullable<KinViewQuery["filters"]>[number];

const DAY_MS = 86_400_000;
/** The day `by` days after this one. */
export const engineDayAfter = (day: string, by: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + by * DAY_MS).toISOString().slice(0, 10);

export const engineFilterOf = (query: KinViewQuery, name: string): EngineFilter | undefined =>
  query.filters?.find((filter) => filter.name === name);

export function engineWithFilter(
  query: KinViewQuery,
  name: string,
  filter: Omit<EngineFilter, "name"> | null,
): KinViewQuery {
  const rest = (query.filters ?? []).filter((one) => one.name !== name);
  return { ...query, filters: filter === null ? rest : [...rest, { name, ...filter }] };
}

/** Ticks a value on or off; with none left the filter goes. */
export function engineToggled(query: KinViewQuery, name: string, value: string): KinViewQuery {
  const held = engineFilterOf(query, name)?.is ?? [];
  const next = held.includes(value) ? held.filter((one) => one !== value) : [...held, value];
  return engineWithFilter(query, name, next.length === 0 ? null : { is: next });
}

/** Clearing sort keeps any search and filters in place. */
export function engineClearSort(query: KinViewQuery): KinViewQuery {
  const { sort: _sort, ...rest } = query;
  return rest;
}

/** A null field takes the groups away; none at all goes back to the list's own. */
export function engineGrouped(query: KinViewQuery, group: string | null | undefined): KinViewQuery {
  const { group: _group, ...rest } = query;
  return group === undefined ? rest : { ...rest, group };
}

/** Sorting by the same field again turns it round; an explicit direction sets it directly. */
export function engineSorted(query: KinViewQuery, name: string, down?: boolean): KinViewQuery {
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

/** The values a column can be ticked for. Visible links are the ones on the rows read so far. */
export function engineFilterChoices(
  column: KinEngineColumn,
  rows: ReadonlyArray<KinEngineRow>,
  yesNo: { readonly yes: string; readonly no: string },
  selected: ReadonlyArray<string> = [],
  everyone: ReadonlyMap<string, string> = new Map(),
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
      const people = new Map(everyone);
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
