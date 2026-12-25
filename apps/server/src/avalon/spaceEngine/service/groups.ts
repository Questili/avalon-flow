import type { C } from "../lang.ts";
import type { ListAnswer, Raw } from "../types.ts";
import { PRIVATE, typeIn, valueType, type Lookup } from "./shapes.ts";
import { readable } from "./words.ts";

/** The group of everything linked to what the reader can't open. Never a record's id. */
const NOT_SHOWN = "private";

type Groups = NonNullable<ListAnswer["groups"]>;
type Total = Groups[number]["total"];
export interface Group {
  readonly value: string;
  readonly label: string;
  readonly count: number;
  readonly total?: Raw;
}

/** Two groups' totals as one. If either is not shown, or can't be told, neither is the sum. */
const together = (a: Total, b: Total): Total => {
  if (a === undefined || b === undefined) return undefined;
  if (a === null || b === null) return null;
  if (typeof a === "number" && typeof b === "number") return a + b;
  if (typeof a !== "object" || typeof b !== "object" || Array.isArray(a) || Array.isArray(b))
    return null;
  const sum: Record<string, number> = { ...(a as Record<string, number>) };
  for (const [code, minor] of Object.entries(b as Record<string, number>))
    sum[code] = (sum[code] ?? 0) + minor;
  return sum;
};

/** In the field's own order, or by name where it has none. Records linked to things this person can't open are one group. */
export const groupsOf = (
  c: C,
  kindName: string,
  name: string,
  groups: Groups,
  lookup: Lookup,
): ReadonlyArray<Group> => {
  const held = c.kinds[kindName]!;
  const type = typeIn(held, name)!;
  const shown = valueType(type, held, name);
  const options = shown._tag === "choice" ? shown.of : [];
  const out: Array<Group> = [];
  let hidden: { readonly count: number; readonly total: Total } | undefined;
  for (const { value, count, total } of groups) {
    const id = value === null ? "" : String(value);
    if (type.t === "link" && id !== "" && !lookup.titles.has(id)) {
      hidden =
        hidden === undefined
          ? { count, total }
          : { count: hidden.count + count, total: together(hidden.total, total) };
      continue;
    }
    const label =
      id === ""
        ? "None"
        : type.t === "bool"
          ? id === "true"
            ? "Yes"
            : "No"
          : type.t === "date"
            ? id
            : (lookup.titles.get(id) ??
              options.find((option) => option.id === id)?.label ??
              (type.t === "person" ? (lookup.people.get(id) ?? "Someone") : readable(id)));
    out.push({ value: id, label, count, ...(total === undefined ? {} : { total }) });
  }
  if (hidden !== undefined)
    out.push({
      value: NOT_SHOWN,
      label: PRIVATE,
      count: hidden.count,
      ...(hidden.total === undefined ? {} : { total: hidden.total }),
    });
  if (type.t === "date")
    return out.toSorted((a, b) =>
      a.value === "" ? 1 : b.value === "" ? -1 : a.value.localeCompare(b.value),
    );
  const place = (one: Group) => {
    if (one.value === "") return Number.MAX_SAFE_INTEGER;
    if (one.value === NOT_SHOWN && type.t === "link") return Number.MAX_SAFE_INTEGER - 1;
    if (type.t === "bool") return one.value === "true" ? 0 : 1;
    const at = options.findIndex((option) => option.id === one.value);
    return at === -1 ? Number.MAX_SAFE_INTEGER - 2 : at;
  };
  return out.toSorted(
    (a, b) => place(a) - place(b) || a.label.localeCompare(b.label, "en", { numeric: true }),
  );
};
