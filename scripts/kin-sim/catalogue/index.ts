// @effect-diagnostics nodeBuiltinImport:off - loads the simulator's static coverage inventory.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { CatalogueEntry } from "../types.ts";
import { ensureCatalogueCache } from "./cache.ts";
import type { Aliases, InventoryEntry } from "./model.ts";

export const REPO_CATALOGUE = import.meta.dirname;
const resolveDir = (dir: string) => (dir === REPO_CATALOGUE ? ensureCatalogueCache() : dir);
const readJson = (path: string): unknown => {
  try {
    return JSON.parse(NodeFS.readFileSync(path, "utf8"));
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw cause;
  }
};

export type LoadedEntry = CatalogueEntry &
  Partial<
    Pick<
      InventoryEntry,
      "builds" | "product" | "label" | "roleEvidence" | "platform" | "prerequisite"
    >
  >;

export function readAliases(dirs: ReadonlyArray<string> = [REPO_CATALOGUE]): Aliases {
  return Object.assign(
    {},
    ...dirs
      .toReversed()
      .map((dir) => readJson(NodePath.join(resolveDir(dir), "aliases.json")) ?? {}),
  ) as Aliases;
}

export function resolveCover(id: string, ids: ReadonlySet<string>, aliases = readAliases()) {
  if (ids.has(id)) return { status: "current", id } as const;
  const result = Object.hasOwn(aliases, id) ? aliases[id] : undefined;
  if (result && "id" in result && ids.has(result.id))
    return { status: "alias", id: result.id } as const;
  if (result && "excluded" in result)
    return { status: "excluded", id, reason: result.excluded } as const;
  return { status: "unknown", id } as const;
}

export function canonicalCovers(
  covers: Iterable<string>,
  catalogue: readonly CatalogueEntry[],
  aliases = readAliases(),
) {
  const ids = new Set(catalogue.map((entry) => entry.id));
  return new Set(
    [...covers].flatMap((id) => {
      const resolved = resolveCover(id, ids, aliases);
      return resolved.status === "current" || resolved.status === "alias" ? [resolved.id] : [];
    }),
  );
}

/** Accept older run-local catalogues as well as the split repository inventory. */
export function readCatalogue(
  dirs: ReadonlyArray<string> = [REPO_CATALOGUE],
): ReadonlyArray<LoadedEntry> {
  const byId = new Map<string, LoadedEntry>();
  const repository = dirs.includes(REPO_CATALOGUE);
  const ordered = repository
    ? [REPO_CATALOGUE, ...dirs.filter((dir) => dir !== REPO_CATALOGUE)]
    : dirs;
  const aliases = repository ? readAliases() : {};
  for (const dir of ordered) {
    const resolved = resolveDir(dir);
    for (const [primary, fallback] of [
      ["web-kin.json", "web.json"],
      ["phone-kin.json", "phone.json"],
      ["web-t3.json", undefined],
    ] as const) {
      const raw =
        readJson(NodePath.join(resolved, primary)) ??
        (fallback === undefined ? undefined : readJson(NodePath.join(resolved, fallback)));
      const list = Array.isArray(raw)
        ? raw
        : Array.isArray((raw as { entries?: unknown } | undefined)?.entries)
          ? (raw as { entries: Array<unknown> }).entries
          : [];
      for (const one of list as Array<Partial<LoadedEntry>>)
        if (typeof one?.id === "string" && !byId.has(one.id) && !Object.hasOwn(aliases, one.id))
          byId.set(one.id, {
            ...one,
            id: one.id,
            surface: one.surface ?? (primary === "phone-kin.json" ? "phone" : "web"),
            screen: one.screen ?? one.id,
            reach: one.reach ?? "",
            state: one.state ?? "unknown",
            roles: one.roles ?? [],
            source: one.source ?? "",
            cause: one.cause ?? "",
            ...(one.scenario === undefined ? {} : { scenario: one.scenario }),
          });
    }
  }
  return [...byId.values()];
}
