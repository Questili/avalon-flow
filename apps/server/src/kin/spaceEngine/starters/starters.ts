import type { Source } from "../types.ts";
import { bodyOf } from "./bodies.ts";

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
    body: bodyOf(space),
  }));
