// oxlint-disable effecttsgo/node-builtin-import -- the shipped definitions are files beside this one.
import * as NodeFS from "node:fs";

import type { Def } from "../lang.ts";
import type { Source } from "../types.ts";
import { yaml } from "../yaml.ts";

/** The Spaces a company starts with, in the order they build on each other. */
export const STARTERS = [
  "clients",
  "projects",
  "tasks",
  "deals",
  "invoices",
  "spending",
  "bank",
] as const;

export const starterSources = (): ReadonlyArray<Source> =>
  STARTERS.map((space) => ({
    space,
    version: 1,
    body: NodeFS.readFileSync(new URL(`./${space}.yaml`, import.meta.url), "utf8"),
  }));

/**
 * The starters as one company, each figure and screen named "space__name". It stands in until the
 * service composes any company's Spaces.
 */
export const starterCompany = (): Def => {
  const defs = starterSources().map((one) => yaml(one.body) as unknown as Def & Uses);
  const all = {
    space: "company",
    name: "Company",
    kinds: {} as Record<string, Parts>,
    figures: {} as Record<string, unknown>,
    roles: {} as Record<string, object>,
  };
  for (const def of defs) Object.assign(all.kinds, structuredClone(def.kinds));
  for (const def of defs) {
    for (const [kind, given] of Object.entries(def.uses ?? {}))
      for (const part of ["fields", "values"] as const)
        Object.assign((all.kinds[kind]![part] ??= {}), given?.[part] ?? {});
    for (const [name, figure] of Object.entries(def.figures ?? {}))
      all.figures[`${def.space}__${name}`] = figure;
    for (const [role, grants] of Object.entries(def.roles ?? {}))
      all.roles[role] = { ...all.roles[role], ...(grants as object) };
  }
  return all as unknown as Def;
};
type Parts = { fields?: Record<string, unknown>; values?: Record<string, unknown> };
type Uses = { readonly uses?: Readonly<Record<string, Parts | null>> };
