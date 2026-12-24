import { avalonDueElsewhere, type AvalonOrgId, type AvalonPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import { DAY_MS } from "../../durations.ts";
import { ownerLevel } from "../../people/AvalonAccess.ts";
import { quoteLine } from "../../text.ts";
import { textLocale } from "../../work/companyProfile.ts";
import { listed } from "../build/words.ts";
import { figureLabel, labelOf } from "../service/words.ts";
import type { Company, SpaceStore } from "../types.ts";
import { dueClock, type DueClock } from "../waits/query.ts";
import { formatDueDay, formatDueTime } from "../waits/tell.ts";
import {
  formatFigureValue,
  kindManyWord,
  kindOneWord,
  stageWord,
  TITLE_MAX,
  type FireContext,
} from "./evaluate.ts";
import type { Fact, RecordFact } from "./facts.ts";
import type { FireCandidate, Seen } from "./readers.ts";
import { dateLabel } from "./say.ts";

const isPast = (due: string, moment: string) => due < moment.slice(0, due.length);
const lateSays = (
  { c }: Company,
  fact: RecordFact,
  one: string,
  moment: string,
  locale: string,
) => {
  const today = moment.slice(0, 10);
  const due = fact.due ?? today;
  const day = formatDueDay(due, today, locale);
  const over = Math.round((Date.parse(today) - Date.parse(due.slice(0, 10))) / DAY_MS);
  const date = dateLabel(c, fact.when.kind, fact.wait);
  const of = date === undefined ? one : `“${date}” on ${one}`;
  if (!isPast(due, moment))
    return over === 0
      ? `${of} is due today${formatDueTime(due, locale)}`
      : `${of} is due on ${day}`;
  return over < 2 ? `${of} is late (due ${day})` : `${of} is ${over} days late (due ${day})`;
};

/**
 * What happened to one thing, for a row in someone's bell: its name and what it is for are said
 * beside it. A day is a date, which stays true.
 */
export const whatHappened = (
  { c }: Company,
  fact: RecordFact,
  /** Whoever reads it, their zone, and who gave it. */
  to: { readonly personId: string; readonly giver: string; readonly zone: string },
  now: Pick<DueClock, "company" | "at"> & { readonly locale: string },
) => {
  const { when } = fact;
  if (when._tag === "added") return `New ${kindOneWord(c, when.kind).toLowerCase()}`;
  if (when._tag === "stage") return stageWord(c, when.kind, when.stage);
  if (when._tag === "late") {
    const { moment, today } = dueClock({ ...now, reader: now.company });
    const due = fact.due ?? today;
    const date = dateLabel(c, when.kind, fact.wait);
    const over = isPast(due, moment);
    const zone = avalonDueElsewhere(due, now.company, to.zone, now.at, now.locale)?.zone;
    const day = formatDueDay(due, today, now.locale, zone);
    return date === undefined
      ? `${over ? "Was due" : "Due"} ${day}`
      : `${date} ${over ? "was due" : "is due"} ${day}`;
  }
  const field = c.kinds[when.kind]?.fields[when.field];
  if (fact.given?.to.includes(to.personId) !== true)
    return `Someone new under “${labelOf(when.field, field?.d)}”`;
  const back = fact.given.back.includes(to.personId);
  return field?.ty.t === "people"
    ? `${to.giver} put you ${back ? "back " : ""}on it`
    : `${to.giver} gave it ${back ? "back " : ""}to you`;
};

/** "Rhea gave you job “A”", to the agent it was given to. */
const givenTo = (
  { c }: Company,
  some: ReadonlyArray<FireCandidate>,
  seen: Seen | undefined,
  giver: string,
) => {
  const { when } = some[0]!.fact;
  if (when._tag !== "given") return "";
  const kind = kindOneWord(c, when.kind).toLowerCase();
  const what =
    some.length > 1
      ? `${some.length} ${kindManyWord(c, when.kind).toLowerCase()}`
      : seen?.title === undefined
        ? `a ${kind}`
        : `${kind} ${quoteLine(seen.title, TITLE_MAX)}`;
  const people = c.kinds[when.kind]?.fields[when.field]?.ty.t === "people";
  return `${giver} ${people ? "put you on" : "gave you"} ${what}`;
};

/** Many at once, as one line: how many of what. */
export const manyContext = (
  company: Company,
  spaceName: string,
  some: ReadonlyArray<FireCandidate>,
  moment: string,
): FireContext & { readonly said: string } => {
  const { c } = company;
  const facts = some.flatMap(({ fact }) => (fact._tag === "record" ? [fact] : []));
  const { when } = facts[0]!;
  const many = kindManyWord(c, when.kind).toLowerCase();
  const late = facts.filter((fact) => isPast(fact.due ?? moment, moment)).length;
  const said =
    when._tag === "added"
      ? `${facts.length} new ${many}`
      : when._tag === "stage"
        ? `${facts.length} ${many} reached ${stageWord(c, when.kind, when.stage)}`
        : when._tag === "given"
          ? `${facts.length} ${many} have someone new under “${labelOf(when.field, c.kinds[when.kind]?.fields[when.field]?.d)}”`
          : `${facts.length} ${many} are ${late === facts.length ? "late" : late === 0 ? "due soon" : "late or due soon"}`;
  return {
    said,
    headline: `${spaceName}: ${said}.`,
    records: facts.map((fact) => fact.recordId),
  };
};

const BEHIND = 3;
/**
 * The records a count is of, as this person may open them, where the Space keeps a list of the same:
 * "Gloves, Masks and 2 more" says what is low, and "4, above 0" doesn't.
 */
export const behindFigure = Effect.fn("SpaceTriggers.behindFigure")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  { c }: Company,
  personId: AvalonPersonId,
  figure: string,
) {
  const node = c.figures[figure]?.node;
  if (node?.op !== "agg" || node.fn !== "count" || node.where === undefined) return undefined;
  const { kind, where } = node;
  const list = c.lists.find((one) => one.kind === kind && Equal.equals(one.where, where));
  if (list === undefined) return undefined;
  const who = yield* store.who(orgId, {
    id: personId,
    owner: yield* ownerLevel(orgId, personId),
  });
  const page = yield* store.list(orgId, who, { kind, list: list.id, size: BEHIND });
  if (page === undefined || page.rows.length === 0) return undefined;
  const titles = yield* store.titles(
    orgId,
    who,
    page.rows.map((row) => row.id),
  );
  const names = page.rows.map((row) => titles.get(row.id) || kindOneWord(c, kind));
  const left = page.count - names.length;
  return left > 0 ? `${names.join(", ")} and ${left} more` : listed(names);
});

/** "now ₹6,000 (went above ₹5,000)" */
export const figureSays = ({ c }: Company, fact: Extract<Fact, { readonly _tag: "figure" }>) => {
  const said = (value: number) =>
    formatFigureValue(c, fact.ask.name, value, fact.when.currency, fact.home);
  return `${said(fact.value)}, ${fact.when.side} ${said(fact.when.threshold)}`;
};

const contextOf = (
  company: Company,
  spaceName: string,
  { fact }: FireCandidate,
  seen: Seen,
  moment: string,
  locale: string,
): FireContext => {
  const { c } = company;
  if (fact._tag === "figure") {
    return {
      headline: `${spaceName}: ${figureLabel(c, fact.ask.name)} is ${figureSays(company, fact)}.`,
    };
  }
  const { when, recordId } = fact;
  const kind = kindOneWord(c, when.kind).toLowerCase();
  const one =
    seen.title === undefined ? `a ${kind}` : `${kind} ${quoteLine(seen.title, TITLE_MAX)}`;
  const said =
    when._tag === "added"
      ? seen.title === undefined
        ? `a new ${kind}`
        : `new ${one}`
      : when._tag === "stage"
        ? `${one} reached ${stageWord(c, when.kind, when.stage)}`
        : when._tag === "given"
          ? `${one} has someone new under “${labelOf(when.field, c.kinds[when.kind]?.fields[when.field]?.d)}”`
          : lateSays(company, fact, one, moment, locale);
  return {
    headline: `${spaceName}: ${said}.`,
    record: { id: recordId, ...seen },
  };
};

/** What happened, in words for whoever reads `seen`: one thing, or many with their count. */
export const contextFor = Effect.fn("SpaceTriggers.contextFor")(function* (
  orgId: AvalonOrgId,
  company: Company,
  spaceName: string,
  some: ReadonlyArray<FireCandidate>,
  seen: Seen | undefined,
  moment: string,
  /** Who gave it, to the agent it was given to. */
  giver?: string,
) {
  const about =
    seen === undefined
      ? manyContext(company, spaceName, some, moment)
      : contextOf(company, spaceName, some[0]!, seen, moment, yield* textLocale(orgId));
  const context: FireContext =
    giver === undefined
      ? about
      : { ...about, headline: `${spaceName}: ${givenTo(company, some, seen, giver)}.` };
  return context;
});
