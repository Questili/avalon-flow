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

/** What each is for, in a line, for someone choosing one. */
export const STARTER_WORDS: Readonly<Record<(typeof STARTERS)[number], string>> = {
  clients: "Who you work for, the people there, and when you last spoke.",
  projects: "The work for a client: its milestones, dates and budget.",
  tasks: "Who does what by when, and what waits on someone else.",
  deals: "Work you might win, what it's worth, and the next step.",
  invoices: "Quotes, invoices and payments, and what you are owed.",
  spending: "Bills to pay, what was paid, and subscriptions.",
  bank: "Your accounts, and statements matched to payments.",
  plans: "Budgets, goals and dates to keep an eye on.",
  overview: "Invoices, Spending and Bank in one place.",
};

export const starterSources = (): ReadonlyArray<Source> =>
  STARTERS.map((space) => ({
    space,
    version: 1,
    body: NodeFS.readFileSync(new URL(`./${space}.yaml`, import.meta.url), "utf8"),
  }));
