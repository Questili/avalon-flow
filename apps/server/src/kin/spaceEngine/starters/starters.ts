// oxlint-disable effecttsgo/node-builtin-import -- the shipped definitions are files beside this one.
import * as NodeFS from "node:fs";

import type { Source } from "../types.ts";

/** The Spaces a company starts with, in the order they build on each other. */
export const STARTERS = [
  "clients",
  "projects",
  "tasks",
  "deals",
  "invoices",
  "spending",
  "bank",
  "plans",
  "overview",
] as const;

export const starterSources = (): ReadonlyArray<Source> =>
  STARTERS.map((space) => ({
    space,
    version: 1,
    body: NodeFS.readFileSync(new URL(`./${space}.yaml`, import.meta.url), "utf8"),
  }));
