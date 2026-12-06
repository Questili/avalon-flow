// @effect-diagnostics nodeBuiltinImport:off - loads the simulator's static coverage inventory.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { CatalogueEntry } from "../types.ts";

export const REPO_CATALOGUE = import.meta.dirname;
const readJson = (path: string): unknown => {
  try {
    return JSON.parse(NodeFS.readFileSync(path, "utf8"));
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw cause;
  }
};

/** Catalogue entries from `web.json` and `phone.json` in each folder given; an array or `{ entries }`. */
export function readCatalogue(
  dirs: ReadonlyArray<string> = [REPO_CATALOGUE],
): ReadonlyArray<CatalogueEntry> {
  const byId = new Map<string, CatalogueEntry>();
  for (const dir of dirs)
    for (const name of ["web.json", "phone.json"]) {
      const raw = readJson(NodePath.join(dir, name));
      const list = Array.isArray(raw)
        ? raw
        : Array.isArray((raw as { entries?: unknown } | undefined)?.entries)
          ? (raw as { entries: Array<unknown> }).entries
          : [];
      for (const one of list as Array<Partial<CatalogueEntry>>)
        if (typeof one?.id === "string" && !byId.has(one.id))
          byId.set(one.id, {
            id: one.id,
            surface: one.surface ?? (name === "phone.json" ? "phone" : "web"),
            screen: one.screen ?? one.id,
            reach: one.reach ?? "",
            state: one.state ?? "unknown",
            roles: one.roles ?? [],
            source: one.source ?? "",
            cause: one.cause ?? "",
            ...(one.scenario === undefined ? {} : { scenario: one.scenario }),
          });
    }
  return [...byId.values()];
}

export function coverageByKind(
  catalogue: ReadonlyArray<CatalogueEntry>,
  covers: ReadonlySet<string>,
) {
  const groups = new Map<
    string,
    { area: string; kind: string; entries: number; covered: number }
  >();
  for (const entry of catalogue) {
    const segments = entry.id.split(".");
    const area = `${entry.surface}.${segments[1] ?? "other"}`;
    const kind = entry.state.split(":")[0]?.trim() || "unknown";
    const key = `${area}	${kind}`;
    let count = groups.get(key);
    if (count === undefined) {
      count = { area, kind, entries: 0, covered: 0 };
      groups.set(key, count);
    }
    count.entries++;
    if (covers.has(entry.id)) count.covered++;
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([, count]) => count);
}
