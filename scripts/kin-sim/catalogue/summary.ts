import type { InventoryEntry } from "./model.ts";

export function summary(entries: readonly InventoryEntry[]) {
  const count = (
    list: readonly InventoryEntry[],
    keys: (entry: InventoryEntry) => readonly string[],
  ) => {
    const counts = new Map<string, number>();
    for (const entry of list)
      for (const key of keys(entry)) counts.set(key, (counts.get(key) ?? 0) + 1);
    return Object.fromEntries([...counts].sort(([a], [b]) => a.localeCompare(b, "en")));
  };
  return Object.fromEntries(
    ["avalon-flow", "t3-coding"].map((product) => {
      const list = entries.filter((entry) => entry.product === product);
      return [
        product,
        {
          total: list.length,
          builds: count(list, (entry) => entry.builds),
          surfaces: count(list, (entry) => [entry.surface]),
          states: count(list, (entry) => [entry.state.split(":")[0] ?? "unknown"]),
          roles: count(list, (entry) => entry.roles),
        },
      ];
    }),
  );
}

export function authoredSummary(
  rows: readonly import("./index.ts").LoadedEntry[],
  authored: ReadonlySet<string>,
) {
  const variants = ["avalon-flow", "t3-coding"] as const;
  return variants.map((product) => ({
    product,
    entries: rows.filter((entry) => entry.product === product).length,
    authored: rows.filter((entry) => entry.product === product && authored.has(entry.id)).length,
  }));
}
