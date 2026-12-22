import type {
  KinEngineColumn,
  KinEngineListBlock,
  KinEngineListInput,
  KinEngineRow,
} from "@t3tools/contracts";

export type EngineListQuery = Pick<KinEngineListInput, "search" | "filters" | "sort">;
export type EngineFilter = NonNullable<KinEngineListInput["filters"]>[number];

export const engineQueryIsPlain = (query: EngineListQuery) =>
  !query.search && !query.filters?.length && query.sort === undefined;

export const engineFilterOf = (query: EngineListQuery, name: string): EngineFilter | undefined =>
  query.filters?.find((filter) => filter.name === name);

export function engineWithFilter(
  query: EngineListQuery,
  name: string,
  filter: Omit<EngineFilter, "name"> | null,
): EngineListQuery {
  const rest = (query.filters ?? []).filter((one) => one.name !== name);
  return { ...query, filters: filter === null ? rest : [...rest, { name, ...filter }] };
}

/** Ticks a value on or off; with none left the filter goes. */
export function engineToggled(
  query: EngineListQuery,
  name: string,
  value: string,
): EngineListQuery {
  const held = engineFilterOf(query, name)?.is ?? [];
  const next = held.includes(value) ? held.filter((one) => one !== value) : [...held, value];
  return engineWithFilter(query, name, next.length === 0 ? null : { is: next });
}

/** Sorting by the same field again turns it round. */
export function engineSorted(query: EngineListQuery, name: string): EngineListQuery {
  const { sort } = query;
  return { ...query, sort: { name, down: sort?.name === name ? !sort.down : false } };
}

export type EngineFilterChoices =
  | { readonly kind: "values"; readonly of: ReadonlyArray<{ id: string; label: string }> }
  | { readonly kind: "days" }
  | null;

/** What a column can be narrowed by. People are the ones on the rows read so far. */
export function engineFilterChoices(
  column: KinEngineColumn,
  rows: ReadonlyArray<KinEngineRow>,
  yesNo: { readonly yes: string; readonly no: string },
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
      return people.size < 2
        ? null
        : { kind: "values", of: [...people].map(([id, label]) => ({ id, label })) };
    }
    default:
      return null;
  }
}

/** A fresh first page over the rows already read, so a list someone scrolled doesn't jump back. */
export function engineMerged(
  held: KinEngineListBlock,
  fresh: KinEngineListBlock,
): KinEngineListBlock {
  if (fresh.next === undefined || held.rows.length <= fresh.rows.length) return fresh;
  const seen = new Set(fresh.rows.map((row) => row.id));
  return {
    ...fresh,
    rows: [...fresh.rows, ...held.rows.filter((row) => !seen.has(row.id))],
    ...(held.next === undefined ? {} : { next: held.next }),
  };
}

export function engineAppended(
  held: KinEngineListBlock,
  more: KinEngineListBlock,
): KinEngineListBlock {
  const seen = new Set(held.rows.map((row) => row.id));
  const { next: _spent, ...rest } = held;
  return {
    ...rest,
    rows: [...held.rows, ...more.rows.filter((row) => !seen.has(row.id))],
    ...(more.next === undefined ? {} : { next: more.next }),
  };
}
