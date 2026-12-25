import type { Company, Source } from "../types.ts";
import { defsOf, neededDrafts } from "../build/whole.ts";
import { compileSources } from "../company.ts";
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

/**
 * Texts that shipped before a version put live wrote down which one it goes by, oldest first. Nothing
 * joins them: a company that started since says so itself. One may go once no company is left whose
 * Space went live before that and never took a newer one.
 */
export const BEFORE = [
  "before/bank.1",
  "before/bank.2",
  "before/clients.1",
  "before/deals.1",
  "before/invoices.1",
  "before/invoices.2",
  "before/invoices.3",
  "before/overview.1",
  "before/plans.1",
  "before/projects.1",
  "before/spending.1",
  "before/spending.2",
  "before/spending.3",
  "before/tasks.1",
] as const;

/** What each is for, in a line, for someone choosing one. */
export const STARTER_WORDS: Readonly<Record<(typeof STARTERS)[number], string>> = {
  clients: "Who you work for, the people there, and when you last spoke.",
  projects: "A piece of work: its people, milestones, dates and budget.",
  tasks: "Who does what by when, and what waits on someone else.",
  deals: "Work you might win, what it's worth, and the next step.",
  invoices: "Quotes, invoices and payments, and what you are owed.",
  spending: "Bills to pay, what was paid, and subscriptions.",
  bank: "Your accounts, and statements matched to payments.",
  plans: "Budgets, goals and dates to keep an eye on.",
  overview: "What comes in, what goes out, and what is in the bank.",
};

/** What any group may keep, a family or a school as much as a business, is offered first. */
const FOR_ANYONE: ReadonlyArray<string> = ["tasks", "projects", "plans", "spending"];
export const asOffered = <T extends { readonly space: string }>(all: ReadonlyArray<T>) => {
  const place = ({ space }: T) => FOR_ANYONE.indexOf(space) + 1 || FOR_ANYONE.length + 1;
  return all.toSorted((a, b) => place(a) - place(b));
};

export const starterWords = (space: string) =>
  STARTER_WORDS[space as (typeof STARTERS)[number]] ?? "";

export const isStarter = (space: string) => (STARTERS as ReadonlyArray<string>).includes(space);

export const starterSources = (): ReadonlyArray<Source> =>
  STARTERS.map((space) => ({
    space,
    version: 1,
    body: bodyOf(space),
  }));

/** Every text of this Space a company may have started from without a word about it, oldest first. */
export const textsBefore = (space: string): ReadonlyArray<string> => [
  ...BEFORE.flatMap((one) => (one.startsWith(`before/${space}.`) ? [bodyOf(one)] : [])),
  ...(isStarter(space) ? [bodyOf(space)] : []),
];

let read:
  | ReadonlyArray<{ readonly source: Source; readonly kinds: ReadonlyArray<string> }>
  | undefined;
/** They ship with the app, so they are read once. */
const eachStarter = () => {
  if (read === undefined) {
    const sources = starterSources();
    const defs = defsOf(sources);
    read = sources.map((source) => ({
      source,
      kinds: Object.keys(defs.get(source.space)?.kinds ?? {}),
    }));
  }
  return read;
};

/**
 * The ready-made Spaces a company could still start from: those asleep there already, and those none
 * of whose kinds is kept yet that fit what is, since a company's own Clients may lack a field ours reads.
 */
export const readyMade = (
  { sources: live, asleep }: Pick<Company, "sources" | "asleep">,
  away: ReadonlyArray<string> = [],
) => {
  const defs = defsOf(live);
  const kept = new Set([...defs.values()].flatMap((def) => Object.keys(def.kinds)));
  const taken = new Set([...live.map((one) => one.space), ...away]);
  const all = eachStarter();
  const sources = all.map((one) => one.source);
  // One that stepped aside for the company's own goes by other names now, and isn't offered beside it.
  const isOurs = ({ space }: Source) => {
    const ours = all.find((one) => one.source.space === space)?.kinds;
    return Object.keys(defs.get(space)?.kinds ?? {}).every((kind) => ours?.includes(kind));
  };
  const sleeping = live.filter(
    (one) => asleep.has(one.space) && !away.includes(one.space) && isOurs(one),
  );
  const free = all
    .filter((one) => !taken.has(one.source.space) && !one.kinds.some((kind) => kept.has(kind)))
    .map((one) => one.source);
  const fits = (some: ReadonlyArray<Source>) =>
    compileSources([...live, ...some], false, live).problems.length === 0;
  // Most companies' Spaces fit all of ours, and one compile says so.
  if (live.length === 0 || free.length === 0 || fits(free)) return [...sleeping, ...free];
  return [...sleeping, ...free.filter((one) => fits([...neededDrafts(live, one, sources), one]))];
};
