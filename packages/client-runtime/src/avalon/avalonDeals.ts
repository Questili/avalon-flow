import {
  avalonOwnerLevel,
  AVALON_DEAL_QUIET_DAYS_MAX,
  AVALON_DEAL_STEP_FIELD,
  type AvalonDealMove,
  type AvalonDealNumbers,
  type AvalonDealPage,
  type AvalonDealPersonNumbers,
  type AvalonDealRow,
  type AvalonDealStage,
  type AvalonDealStagesSetInput,
  type AvalonDealState,
  type AvalonDealsInput,
  type AvalonDealsResult,
  type AvalonDealTotals,
  type AvalonDealUpdateInput,
  type AvalonDealWeekRow,
  type AvalonMoney,
  type AvalonOrgId,
  type AvalonPersonAccess,
  type AvalonPersonId,
  type AvalonRecordChange,
  type AvalonRecordKey,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { type M, mSource, msg } from "gt-i18n";

import { avalonTotalsEstimate, type AvalonRates } from "./avalonCurrency.ts";
import { avalonHostLacksCall } from "./avalonHost.ts";
import { avalonMoneyText, avalonParseMoney } from "./avalonLists.ts";
import {
  avalonWorkActorName,
  avalonWorkAllDay,
  avalonWorkChangeText,
  avalonWorkDueText,
  avalonWorkName,
  type AvalonWorkNames,
} from "./avalonWork.ts";
import type { AvalonWorkReadState } from "./avalonWorkForms.ts";
import type { AvalonMineCount } from "./avalonWorkClients.ts";

/** A deal's key: the built-in Deals list's fixed prefix. */
export const avalonIsDealKey = (key: string) => key.startsWith("DL-");

/** The deals a list's own search box keeps: its title or client has the words, or its key is typed whole. */
export function avalonDealsMatching(deals: ReadonlyArray<AvalonDealRow>, text: string) {
  const folded = text.trim().toLocaleLowerCase();
  if (folded === "") return deals;
  return deals.filter(
    (deal) =>
      deal.key.toLocaleLowerCase() === folded ||
      deal.title.toLocaleLowerCase().includes(folded) ||
      deal.party.title.toLocaleLowerCase().includes(folded),
  );
}

/** Every word Deals shows, on the web and the phone alike. */
export const AVALON_DEALS = {
  stagesFailed: "Stages didn't load",
  title: "Deals",
  newDeal: "New deal",
  search: "Search deals",
  open: "Open",
  won: "Won",
  lost: "Lost",
  reopen: "Reopen",
  markWon: "Mark won",
  moveTo: "Move to…",
  stage: "Stage",
  noNextStep: "No next step",
  nextHidden: "Next step isn't shared with you",
  noneYet: "None yet",
  mine: "Mine",
  everyone: "Everyone",
  me: "Me",
  someone: "Someone…",
  whose: "Whose deals",
  showEveryone: "Clear to show everyone's",
  /** The By person row a list was opened from, as its chip names it. */
  personChip: (name: string) => `Looked after by ${name}`,
  clearPerson: "Clear it",
  which: "Which deals",
  dropWon: "Drop to win",
  dropLost: "Drop to lose",
  lostAsk: "Why was it lost?",
  lostHint: "In a word or a line, for the next time.",
  lostConfirm: "Mark lost",
  startProject: "Start a project",
  details: "Details",
  clientField: "Client",
  lookedAfterBy: "Looked after by",
  nextStep: "Next step",
  cameFrom: "Came from",
  quote: "Quote",
  lastStage: "Last stage",
  activity: "Activity",
  addStep: "Add a next step",
  stepNeeded: "Add a next step, or choose None yet.",
  what: "What",
  whatPlaceholder: "What the deal is for",
  value: "Value",
  valuePlaceholder: "Such as 90k or 9 lakh",
  expected: "Expected",
  valueHint: "A rough figure is fine. Leave it empty if you don't know yet.",
  notAmount: "That isn't an amount.",
  readAs: (amount: string) => `Read as ${amount}`,
  notes: "Notes",
  notesPlaceholder: "Prices mentioned, rough numbers",
  notesHint: "Anything to remember when you talk numbers.",
  privateLabel: "Keep private",
  privateOn: "Private. Only owners see this deal and the promises made on it.",
  privateOff: "Whoever sees the client sees this deal and its promises.",
  stepPlaceholder: "What happens next",
  cameFromPlaceholder: "Such as a referral or an event",
  add: "Add deal",
  boardHint: "Each deal keeps its own currency. Dragging a card changes its stage; Lost asks why.",
  section: "Deals",
  sectionNone: "No deals with them yet.",
  loadFailed: "Deals didn't load.",
  gone: "This deal is gone, or no longer yours to see.",
  olderHost: {
    title: "Deals need a newer Avalon Flow",
    detail: "The computer Avalon Flow runs on is older than this app. Update it to see deals here.",
  },
  refused: {
    title: "Deals aren't yours to see",
    detail: "They're for owners and teammates with Clients on.",
  },
  more: (n: number) => `${n} more not shown; narrow the filters to see them.`,
  estimate: (about: string) => `${about}, an estimate at the company's rates`,
  dealCount: (n: number) => (n === 1 ? "1 deal" : `${n} deals`),
  late: (title: string) => `Late: ${title}`,
  next: (title: string, due: string | null) => `Next: ${title}${due === null ? "" : `, ${due}`}`,
  moveToStage: (stage: string) => `Move to ${stage}`,
  invoiceFrom: (quote: string) => `Invoice from ${quote}`,
  becameClient: (party: string) => `${party} was a prospect and is now a client.`,
  whatNext: "What comes next is yours to start:",
  lostWhy: (reason: string) => `Why: ${reason}`,
  quoteAccepted: (quote: string) => `${quote} · accepted`,
  quoteAcceptedHint: (quote: string) => `${quote} was accepted. Mark the deal won?`,
  edit: "Edit",
  editTitle: (key: string) => `Edit ${key}`,
  save: "Save",
  change: "Change",
  changeOwner: "Change who looks after it",
  changeQuote: "Change quote",
  none: "None",
  noQuotes: (party: string) => `No quotes for ${party} to link.`,
  openQuote: (quote: string) => `Open ${quote}`,
  clientStays: "A deal stays with its client. For another, add a new deal.",
  concernsRaised: "Concerns raised",
  whatWeHear: "What we hear",
  whatWeHearHint:
    "Concerns are the words your team and agents put on deals, counted across the deals you see.",
  heard: (words: string) => `“${words}”`,
  removeConcern: (label: string) => `Remove ${label}`,
  concernStands: (open: number, won: number, lost: number) =>
    `${open} open · ${won} won · ${lost} lost`,
  raisedBy: "The deals that raised it, as you see them.",
  openConcern: (label: string) => `Deals that raised ${label}`,
  close: "Close",
} as const;

export function avalonDealWinQuestion(deal: AvalonDealRow, client: string, resolve: M) {
  if (!deal.can.move || deal.state !== "open" || !deal.party.prospect) return null;
  return {
    title: resolve(msg`Mark as won and make ${{ party: deal.party.title }} a ${{ client }}.`),
    detail: resolve(msg("Reopening the deal won’t undo this change.")),
    action: AVALON_DEALS.markWon,
  };
}

/** An open promise of ours is also a step. Show it once, with its source under Promises. */
export function avalonDealSteps(page: AvalonDealPage) {
  if (page.deal.state !== "open") return null;
  if (!page.promises?.length || !page.steps.length) return page.steps;
  const promises = new Set(page.promises.map((promise) => promise.key));
  const steps = page.steps.filter((step) => !promises.has(step.key));
  return steps.length || page.deal.can.edit ? steps : null;
}

/** Under a new deal's next step while Add deal waits on it: a step or None yet. */
export function avalonDealStepHint(step: string, noneYet: boolean) {
  return noneYet || step.trim() !== "" ? undefined : AVALON_DEALS.stepNeeded;
}

/**
 * What Deals says in place of deals it couldn't read: refused, or a host that has no deals at all
 * (it lacks the call). Null for any other failure, which offers Retry.
 */
export function avalonDealsNotRead(state: AvalonWorkReadState<unknown>) {
  if (state._tag === "refused" || state._tag === "gone") return AVALON_DEALS.refused;
  if (state._tag === "failed" && Cause.isCause(state.cause) && avalonHostLacksCall(state.cause))
    return AVALON_DEALS.olderHost;
  return null;
}

/** A deal's change that takes one concern off, through the deal's own edit. */
export function avalonDealWithoutConcern(deal: AvalonDealRow, label: string) {
  return {
    key: deal.key,
    rev: deal.rev,
    concerns: (deal.concerns ?? []).filter((concern) => concern.label !== label),
  };
}

/** One line of What we hear: the concern, how many deals raised it, and how those stand. */
export function avalonDealConcernRows(concerns: AvalonDealsResult["concerns"]) {
  return (concerns ?? []).map((concern) => ({
    label: concern.label,
    deals: AVALON_DEALS.dealCount(concern.deals),
    stands: AVALON_DEALS.concernStands(concern.open, concern.won, concern.lost),
  }));
}

/** Settings → Deals. */
export const AVALON_DEAL_STAGES = {
  title: "Deals",
  detail:
    "Owners and Prospects editors can add, rename and reorder stages. Only owners can remove them.",
  stages: "Stages",
  ends: "Closing stages",
  add: "Add a stage",
  rename: "Rename",
  remove: "Remove…",
  up: "Move up",
  down: "Move down",
  save: "Save stages",
  hint: "Renaming keeps every deal where it is. Removing a stage asks where its deals go first.",
  readOnly: "Ask an owner or a Prospects editor to change a stage.",
  openDeals: (n: number) => (n === 1 ? "1 open deal" : `${n} open deals`),
  removeTitle: (stage: string) => `Remove “${stage}”?`,
  removeDetail: (n: number) =>
    n === 1 ? "1 open deal is in it. It moves to:" : `${n} open deals are in it. They move to:`,
  removeNote: "Each move is logged on its deal.",
  removeConfirm: (n: number) => (n === 0 ? "Remove" : `Move ${n} and remove`),
  stageName: "Stage name",
  limit: "At most 12 stages.",
  searchTerms: ["deals", "stages", "pipeline", "won", "lost"],
} as const;

/** Settings → Deals on the web: each stage changes in its own dialog. */
export const AVALON_DEAL_STAGES_SETTINGS = {
  purposeReadOnly: "Owners and Prospects editors set the stages for the team.",
  addSubmit: "Add stage",
  add: "Add stage",
  edit: "Edit stage",
  save: "Save stage",
  remove: "Remove stage",
  name: "Name",
  nameHelp: "Renaming keeps every deal where it is.",
  place: "Place",
  placeOf: (n: number, of: number) => `${n} of ${of}`,
  removeEmptyDetail: "No open deals are in it. You can add it again later.",
  moveTo: "Move them to",
  failed: "Couldn't change the stages.",
  quietTitle: "Quiet deals",
  wonDetail: "Turns a prospect into a client",
  lostDetail: "Asks why, in a word",
} as const;

/** The quiet-day lengths offered, with the one in use kept when it is none of them. */
export function avalonDealQuietChoices(days: number): ReadonlyArray<number> {
  // Hermes has no `toSorted`.
  return [...new Set([7, 14, 21, 30, days])].sort((a, b) => a - b);
}

/** One stage's change, made in its own dialog and saved on its own. */
export type AvalonDealStageChange =
  | { readonly _tag: "add"; readonly name: string }
  | { readonly _tag: "edit"; readonly id: string; readonly name: string; readonly place: number }
  | { readonly _tag: "remove"; readonly id: string; readonly moveTo: string | null };

/** The whole list a stage's change sends, on the version it was made on; only that stage differs. */
export function avalonDealStagesAfter(
  held: { readonly stages: ReadonlyArray<AvalonDealStage>; readonly rev: number },
  change: AvalonDealStageChange,
): Omit<AvalonDealStagesSetInput, "orgId"> {
  const kept = held.stages.map((stage): { id?: string; name: string } => ({
    id: stage.id,
    name: stage.name,
  }));
  if (change._tag === "add")
    return { rev: held.rev, stages: [...kept, { name: change.name.trim() }] };
  if (change._tag === "remove")
    return {
      rev: held.rev,
      stages: kept.filter((stage) => stage.id !== change.id),
      ...(change.moveTo === null ? {} : { moveTo: { [change.id]: change.moveTo } }),
    };
  const others = kept.filter((stage) => stage.id !== change.id);
  const place = Math.max(0, Math.min(change.place, others.length));
  others.splice(place, 0, { id: change.id, name: change.name.trim() });
  return { rev: held.rev, stages: others };
}

/** Settings → Deals: when a deal with nothing moving reaches whoever looks after it. */
export const AVALON_DEAL_QUIET = {
  title: "A deal goes quiet after",
  label: "Days before a deal is quiet",
  days: (n: number) => (n === 1 ? "1 day" : `${n} days`),
  unit: (text: string) => (text.trim() === "1" ? "day" : "days"),
  detail:
    "No contact, note, stage move or next-step change for this long, and whoever looks after it hears.",
  readOnly: "Owners set this.",
  save: "Save",
} as const;

/** Why a number of quiet days can't be saved, or null when it can. */
export function avalonDealQuietProblem(text: string): string | null {
  const days = Number(text.trim());
  return text.trim() === "" ||
    !Number.isInteger(days) ||
    days < 1 ||
    days > AVALON_DEAL_QUIET_DAYS_MAX
    ? `Say a whole number of days, 1 to ${AVALON_DEAL_QUIET_DAYS_MAX}.`
    : null;
}

/** Why a stage list can't be saved, or null when it can. */
export function avalonDealStagesProblem(names: ReadonlyArray<string>): string | null {
  if (names.length === 0) return "Keep at least one stage.";
  if (names.length > 12) return AVALON_DEAL_STAGES.limit;
  const seen = new Set<string>();
  for (const raw of names) {
    const name = raw.trim();
    if (name === "") return "Every stage needs a name.";
    if (name.length > 40) return "Keep a stage's name to 40 letters.";
    const folded = name.toLocaleLowerCase();
    if (seen.has(folded)) return `“${name}” is there twice.`;
    seen.add(folded);
  }
  return null;
}

export type AvalonDealsWho =
  | { readonly _tag: "everyone" }
  | { readonly _tag: "me" }
  | { readonly _tag: "person"; readonly personId: AvalonPersonId };

export interface AvalonDealsFilter {
  readonly who: AvalonDealsWho;
  readonly state: AvalonDealState;
}

/**
 * Where the tab starts: the owner level on everyone's deals, a teammate on their own ("Mine").
 * Null while the host hasn't said which the viewer is (`undefined`), so nothing is read on a guess.
 */
export function avalonDealsStartFilter(
  access: AvalonPersonAccess | null | undefined,
): AvalonDealsFilter | null {
  if (access === undefined) return null;
  return {
    who: avalonOwnerLevel(access ?? undefined) ? { _tag: "everyone" } : { _tag: "me" },
    state: "open",
  };
}

/**
 * What the tab reads: the person's own choice once they make one, else where it starts. Null
 * while either is unknown: who the viewer is, or (for "Mine") their own id.
 */
export function avalonDealsQuery(
  orgId: AvalonOrgId,
  chosen: AvalonDealsFilter | null,
  start: AvalonDealsFilter | null,
  me: AvalonPersonId | null,
): { readonly filter: AvalonDealsFilter; readonly input: AvalonDealsInput } | null {
  const filter = chosen ?? start;
  if (filter === null) return null;
  const personId =
    filter.who._tag === "person" ? filter.who.personId : filter.who._tag === "me" ? me : null;
  if (filter.who._tag === "me" && personId === null) return null;
  return {
    filter,
    input: {
      orgId,
      state: filter.state,
      ...(personId === null ? {} : { owner: { _tag: "person", personId } }),
    },
  };
}

/** How many deals a read finds under its filters, the ones past the cap included. */
export const avalonDealsCount = (
  result: Pick<AvalonDealsResult, "deals" | "more" | "open">,
  state: AvalonDealState,
): AvalonMineCount => ({
  n: state === "open" ? result.open.count : result.deals.length + result.more,
});

export const AVALON_DEALS_STATES: ReadonlyArray<{
  readonly id: AvalonDealState;
  readonly label: string;
}> = [
  { id: "open", label: AVALON_DEALS.open },
  { id: "won", label: AVALON_DEALS.won },
  { id: "lost", label: AVALON_DEALS.lost },
];

/** Per-currency totals, each in its own currency: never added across them. */
const avalonDealValues = (values: ReadonlyArray<AvalonMoney>): string =>
  values.map((money) => avalonMoneyText(money)).join(" · ");

export interface AvalonDealsHeader {
  readonly count: string;
  /** One line per currency. */
  readonly values: ReadonlyArray<string>;
  /** "about €142,500 in all", only for the owner level with rates for every currency. */
  readonly estimate: string | null;
  readonly estimateBasis: ReadonlyArray<string>;
}

export function avalonDealsHeader(
  open: AvalonDealsResult["open"],
  rates: AvalonRates | null,
): AvalonDealsHeader {
  const estimate = open.values.length > 1 ? avalonTotalsEstimate(open.values, rates) : null;
  return {
    count: AVALON_DEALS.dealCount(open.count),
    values: open.values.map((money) => avalonMoneyText(money)),
    estimate: estimate?.all ?? null,
    estimateBasis: estimate?.basis ?? [],
  };
}

export type AvalonDealNextTone = "plain" | "missing" | "late";

export interface AvalonDealNextView {
  readonly tone: AvalonDealNextTone;
  readonly text: string;
}

/**
 * An open deal's next step, or that it has none (amber), or that it is late (red); one the reader
 * isn't shown reads as such, plainly, for it isn't missing.
 */
export function avalonDealNext(
  deal: Pick<AvalonDealRow, "state" | "next" | "nextHidden">,
  names: Pick<AvalonWorkNames, "zone">,
  now: Date,
): AvalonDealNextView | null {
  if (deal.state !== "open") return null;
  if (deal.next === null)
    return deal.nextHidden === true
      ? { tone: "plain", text: AVALON_DEALS.nextHidden }
      : { tone: "missing", text: AVALON_DEALS.noNextStep };
  if (deal.next.late) return { tone: "late", text: AVALON_DEALS.late(deal.next.title) };
  return {
    tone: "plain",
    text: AVALON_DEALS.next(
      deal.next.title,
      avalonWorkDueText({ dueAt: deal.next.dueAt, dueAllDay: deal.next.dueAllDay }, names, now),
    ),
  };
}

export const avalonDealStageName = (
  stages: ReadonlyArray<AvalonDealStage>,
  id: string | null,
): string | null => (id === null ? null : (stages.find((stage) => stage.id === id)?.name ?? null));

/** The status pill: its stage while open, then Won or Lost. */
export function avalonDealPill(
  deal: AvalonDealRow,
  stages: ReadonlyArray<AvalonDealStage>,
): string {
  if (deal.state === "won") return AVALON_DEALS.won;
  if (deal.state === "lost") return AVALON_DEALS.lost;
  return avalonDealStageName(stages, deal.stage) ?? stages[0]?.name ?? AVALON_DEALS.open;
}

/** "expected 15 Jan", "won Wed 18 Nov", "lost today"; null with nothing to say. */
export function avalonDealWhen(
  deal: Pick<AvalonDealRow, "state" | "expectedAt" | "expectedAllDay" | "closedAt">,
  names: Pick<AvalonWorkNames, "zone">,
  now: Date,
): string | null {
  if (deal.state !== "open") {
    const day = avalonWorkDueText({ dueAt: deal.closedAt, dueAllDay: true }, names, now);
    return day === null ? null : `${deal.state} ${day}`;
  }
  const day = avalonWorkDueText(
    { dueAt: deal.expectedAt, dueAllDay: deal.expectedAllDay },
    names,
    now,
  );
  return day === null ? null : `expected ${day}`;
}

export interface AvalonDealRowView {
  readonly key: AvalonRecordKey;
  readonly title: string;
  /** "Brightwater Clinics · Zoya · expected 15 Jan", leaving out what the place already says. */
  readonly line: string;
  readonly value: string | null;
  readonly next: AvalonDealNextView | null;
  readonly owner: string;
  readonly private: boolean;
  readonly accessibilityLabel: string;
}

export function avalonDealRow(
  deal: AvalonDealRow,
  names: AvalonWorkNames,
  now: Date,
  within?: { readonly party?: AvalonRecordKey },
): AvalonDealRowView {
  const owner = avalonWorkName(deal.owner, names);
  const line = [
    deal.party.key === within?.party ? null : deal.party.title,
    owner,
    avalonDealWhen(deal, names, now),
  ]
    .filter((part) => part !== null)
    .join(" · ");
  const value = deal.value === undefined ? null : avalonMoneyText(deal.value);
  const next = avalonDealNext(deal, names, now);
  return {
    key: deal.key,
    title: deal.title,
    line,
    value,
    next,
    owner,
    private: deal.sensitive,
    accessibilityLabel: [
      deal.title,
      value,
      line,
      next?.text ?? null,
      deal.sensitive ? "Private" : null,
    ]
      .filter((part) => part !== null)
      .join(". "),
  };
}

export interface AvalonDealsColumn {
  readonly id: string;
  readonly name: string;
  readonly count: number;
  /** Its open value, per currency. */
  readonly total: string;
  readonly rows: ReadonlyArray<AvalonDealRowView>;
  readonly deals: ReadonlyArray<AvalonDealRow>;
}

/**
 * Open deals under the company's stages, in order. A deal whose stage was removed under it shows in
 * the first stage until the host moves it.
 */
export function avalonDealsByStage(
  stages: ReadonlyArray<AvalonDealStage>,
  deals: ReadonlyArray<AvalonDealRow>,
  names: AvalonWorkNames,
  now: Date,
): ReadonlyArray<AvalonDealsColumn> {
  const known = new Set(stages.map((stage) => stage.id));
  const first = stages[0]?.id ?? null;
  return stages.map((stage) => {
    const held = deals.filter(
      (deal) =>
        deal.state === "open" &&
        (deal.stage === stage.id ||
          (stage.id === first && (deal.stage === null || !known.has(deal.stage)))),
    );
    return {
      id: stage.id,
      name: stage.name,
      count: held.length,
      total: avalonDealValues(avalonDealSum(held)),
      rows: held.map((deal) => avalonDealRow(deal, names, now)),
      deals: held,
    };
  });
}

/** Values added up within each currency only. */
function avalonDealSum(
  deals: ReadonlyArray<Pick<AvalonDealRow, "value">>,
): ReadonlyArray<AvalonMoney> {
  const sums = new Map<string, number>();
  for (const deal of deals) {
    if (deal.value === undefined) continue;
    sums.set(deal.value.currency, (sums.get(deal.value.currency) ?? 0) + deal.value.minor);
  }
  return [...sums.entries()].map(([currency, minor]) => ({ currency, minor }));
}

export type AvalonDealMoveChoice =
  | {
      readonly id: string;
      readonly label: string;
      readonly to: AvalonDealMove;
      readonly current: boolean;
    }
  | { readonly id: "lost"; readonly label: string; readonly to: null; readonly current: false };

/**
 * "Move to…": each stage (the current one checked), then Won, then Lost, which asks why. A won or
 * lost deal has only Reopen.
 */
export function avalonDealMoves(
  deal: Pick<AvalonDealRow, "state" | "stage">,
  stages: ReadonlyArray<AvalonDealStage>,
): ReadonlyArray<AvalonDealMoveChoice> {
  if (deal.state !== "open")
    return [{ id: "reopen", label: AVALON_DEALS.reopen, to: { _tag: "reopen" }, current: false }];
  return [
    ...stages.map((stage) => ({
      id: `stage:${stage.id}`,
      label: stage.name,
      to: { _tag: "stage", stage: stage.id } as const,
      current: stage.id === deal.stage,
    })),
    { id: "won", label: AVALON_DEALS.won, to: { _tag: "won" }, current: false },
    { id: "lost", label: `${AVALON_DEALS.lost}…`, to: null, current: false },
  ];
}

/** The page's one forward move: the stage after this one, while there is one. */
export function avalonDealNextStage(
  deal: Pick<AvalonDealRow, "state" | "stage">,
  stages: ReadonlyArray<AvalonDealStage>,
): AvalonDealStage | null {
  if (deal.state !== "open") return null;
  const at = stages.findIndex((stage) => stage.id === deal.stage);
  return stages[at + 1] ?? null;
}

/** The stage strip: each stage, reached or not, with the current one named. */
export function avalonDealStrip(
  deal: Pick<AvalonDealRow, "stage">,
  stages: ReadonlyArray<AvalonDealStage>,
): ReadonlyArray<{
  readonly id: string;
  readonly name: string;
  readonly reached: boolean;
  readonly current: boolean;
}> {
  const at = stages.findIndex((stage) => stage.id === deal.stage);
  return stages.map((stage, index) => ({
    id: stage.id,
    name: stage.name,
    reached: index <= at,
    current: index === at,
  }));
}

/** The client page's Deals section: open ones first, at most a handful. */
export function avalonDealsSection(
  deals: ReadonlyArray<AvalonDealRow>,
  names: AvalonWorkNames,
  now: Date,
  party: AvalonRecordKey,
  limit = 5,
): {
  readonly rows: ReadonlyArray<
    AvalonDealRowView & { readonly pill: string; readonly state: AvalonDealState }
  >;
  readonly more: number;
} {
  const ordered = [...deals].sort(
    (a, b) => Number(a.state !== "open") - Number(b.state !== "open"),
  );
  return {
    rows: ordered.slice(0, limit).map((deal) => ({
      ...avalonDealRow(deal, names, now, { party }),
      pill:
        deal.state === "open"
          ? AVALON_DEALS.open
          : deal.state === "won"
            ? AVALON_DEALS.won
            : AVALON_DEALS.lost,
      state: deal.state,
    })),
    more: Math.max(0, ordered.length - limit),
  };
}

/** What a row of What we hear opens: the deals that raised it, under the same whose as its count. */
export function avalonDealsRaisedInput(input: AvalonDealsInput, concern: string): AvalonDealsInput {
  return {
    orgId: input.orgId,
    ...(input.owner === undefined ? {} : { owner: input.owner }),
    concern,
  };
}

/** Those deals as rows, each marked with its stage while open, else Won or Lost. */
export function avalonDealsRaised(
  stages: ReadonlyArray<AvalonDealStage>,
  deals: ReadonlyArray<AvalonDealRow>,
  names: AvalonWorkNames,
  now: Date,
): ReadonlyArray<AvalonDealRowView & { readonly pill: string }> {
  return deals.map((deal) => ({
    ...avalonDealRow(deal, names, now),
    pill:
      deal.state === "won"
        ? AVALON_DEALS.won
        : deal.state === "lost"
          ? AVALON_DEALS.lost
          : (stages.find((stage) => stage.id === deal.stage)?.name ?? AVALON_DEALS.open),
  }));
}

/** Why the board shows nothing. */
export function avalonDealsNothing(filter: AvalonDealsFilter): {
  readonly title: string;
  readonly detail: string;
} {
  if (filter.state === "won")
    return { title: "Nothing won yet", detail: "Deals you win show up here." };
  if (filter.state === "lost")
    return { title: "Nothing lost", detail: "Deals you lose show up here, with why." };
  if (filter.who._tag !== "everyone")
    return {
      title: "No open deals here",
      detail: "Deals looked after by someone else are under Everyone.",
    };
  return {
    title: "No deals yet",
    detail:
      "A deal is something you hope to sell to a prospect or a client: what, how much, and when you expect a yes. Each one moves through your stages until it's won or lost.",
  };
}

/** One line of a deal's activity: its moves in the deal's own words, anything else as a task's. */
/** When a change happened, "today, 8:59 AM", on this device's clock as chat reads it. */
export const avalonDealChangeWhen = (change: Pick<AvalonRecordChange, "at">, now: Date) =>
  avalonWorkDueText({ dueAt: change.at, dueAllDay: false }, { zone: null }, now);

export function avalonDealChangeText(
  change: AvalonRecordChange,
  names: AvalonWorkNames,
  now: Date,
): string {
  const who = avalonWorkActorName(change.by, names);
  if (change.kind === "created") return `${who} added this deal`;
  const field = (name: string) => change.fields.find((held) => held.field === name);
  const state = field("state");
  const reason = field("lostReason")?.to ?? null;
  if (state?.to === "done") return `${who} marked it won`;
  if (state?.to === "dropped")
    return `${who} marked it lost${reason === null ? "" : `: ${reason}`}`;
  if (state !== undefined && (state.from === "done" || state.from === "dropped"))
    return `${who} reopened it`;
  const stage = field("stage");
  if (stage !== undefined && stage.to !== null)
    return stage.from === null
      ? `${who} put it in ${stage.to}`
      : `${who} moved it ${stage.from} → ${stage.to}`;
  const concerns = field("concerns");
  if (concerns !== undefined) {
    const before = concernLabels(concerns.from);
    const after = concernLabels(concerns.to);
    const removed = [...before].filter((label) => !after.has(label));
    const added = [...after].some((label) => !before.has(label));
    if (removed.length === 0 || added)
      return concerns.to === null ? `${who} cleared the concerns` : `${who} noted the concerns`;
    const shown = removed.slice(0, 3);
    const rest = removed.length - shown.length;
    const named =
      rest > 0
        ? `${shown.join(", ")} and ${rest} more`
        : shown.length === 1
          ? shown[0]!
          : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
    return `${who} removed ${removed.length === 1 ? "the concern" : "the concerns"} ${named}`;
  }
  const steps = change.fields.flatMap((held) =>
    held.field === AVALON_DEAL_STEP_FIELD && held.to !== null ? [held.to] : [],
  );
  const line = avalonWorkChangeText(change, names, now);
  if (steps.length === 0) return line;
  const listed =
    steps.length === 1 ? steps[0]! : `${steps.slice(0, -1).join(", ")} and ${steps.at(-1)}`;
  return `${line}, with ${steps.length === 1 ? "its next step" : "its next steps"} ${listed}`;
}

/** A concerns change's labels: the host keeps one a line; a label never holds ": ". */
const concernLabels = (text: string | null) =>
  text === null
    ? new Set<string>()
    : new Set(text.split("\n").map((item) => item.split(": ")[0]!.trim()));

/** What the Value field read from what was typed, and the line shown under it. */
export function avalonDealValueRead(
  typed: string,
  currency: string | null | undefined,
  resolve: M = mSource,
) {
  const text = typed.trim();
  if (text === "") return { money: null, bad: false, hint: AVALON_DEALS.valueHint };
  // Without a fallback, only an amount that names its currency can be used.
  const money = avalonParseMoney(text, currency ?? "");
  if (money === null && currency == null)
    return {
      money,
      bad: true,
      hint: resolve(msg("Include the currency with the amount, or leave it blank.")),
    };
  return money === null
    ? { money, bad: true, hint: AVALON_DEALS.notAmount }
    : { money, bad: false, hint: AVALON_DEALS.readAs(avalonMoneyText(money)) };
}

// Editing a deal

/** What the Edit form holds, as typed. The client stays: a deal never moves to another. */
export interface AvalonDealEditDraft {
  readonly title: string;
  readonly value: string;
  /** A `YYYY-MM-DD` day, or null for none. */
  readonly expected: string | null;
  readonly source: string;
  readonly quote: AvalonRecordKey | null;
  /** What was said about price and the like: the deal page's notes. */
  readonly notes: string;
  /** Keep private: only the owner level sees it and the promises made on it. */
  readonly private: boolean;
}

/** A deal as Edit opens it: its row, with the notes its page carries. */
type AvalonDealEditable = Pick<
  AvalonDealRow,
  "title" | "value" | "expectedAt" | "expectedAllDay" | "source" | "quote" | "sensitive"
> & { readonly notes?: string };

export function avalonDealEditDraft(
  deal: AvalonDealEditable,
  names: AvalonWorkNames,
): AvalonDealEditDraft {
  return {
    title: deal.title,
    value: deal.value === undefined ? "" : avalonMoneyText(deal.value),
    expected: avalonWorkAllDay(deal.expectedAt, deal.expectedAllDay, names),
    source: deal.source ?? "",
    quote: deal.quote?.key ?? null,
    notes: deal.notes ?? "",
    private: deal.sensitive,
  };
}

export type AvalonDealEditRequest =
  | { readonly ok: true; readonly input: Omit<AvalonDealUpdateInput, "orgId"> }
  | { readonly ok: false; readonly problem: string | null };

/**
 * The update both clients send for a draft: only what changed, an emptied field cleared. A value
 * typed without a currency takes the deal's own, else the company's.
 */
export function avalonDealEditRequest(
  deal: AvalonDealEditable & Pick<AvalonDealRow, "key" | "rev">,
  draft: AvalonDealEditDraft,
  names: AvalonWorkNames,
  home: string | null,
): AvalonDealEditRequest {
  const was = avalonDealEditDraft(deal, names);
  const title = draft.title.trim();
  if (title === "") return { ok: false, problem: null };
  const {
    money: value,
    bad,
    hint,
  } = avalonDealValueRead(draft.value, deal.value?.currency ?? home);
  if (bad) return { ok: false, problem: hint };
  const source = draft.source.trim();
  const notes = draft.notes.trim();
  const sameValue =
    value === null
      ? deal.value === undefined
      : deal.value !== undefined &&
        value.minor === deal.value.minor &&
        value.currency === deal.value.currency;
  return {
    ok: true,
    input: {
      key: deal.key as AvalonRecordKey,
      rev: deal.rev,
      ...(title === deal.title ? {} : { title }),
      ...(sameValue ? {} : { value }),
      ...(draft.expected === was.expected ? {} : { expectedOn: draft.expected }),
      ...(source === was.source ? {} : { source: source === "" ? null : source }),
      ...(draft.quote === was.quote ? {} : { quote: draft.quote }),
      ...(notes === was.notes.trim() ? {} : { notes }),
      ...(draft.private === was.private ? {} : { sensitive: draft.private }),
    },
  };
}

export interface AvalonDealQuoteChoice {
  /** Null unlinks. */
  readonly key: AvalonRecordKey | null;
  readonly label: string;
  readonly current: boolean;
}

/**
 * The quotes a deal may link: None, then its client's quotes the viewer sees, newest first. With
 * none to offer and none linked, `empty` says so and there is nothing to pick. Null when the host
 * offers no list (the viewer doesn't read quotes) and none is linked: the deal has no Quote row.
 */
export function avalonDealQuoteChoices(
  page: Pick<AvalonDealPage, "deal" | "quotes">,
  linked: AvalonRecordKey | null = page.deal.quote?.key ?? null,
): {
  readonly choices: ReadonlyArray<AvalonDealQuoteChoice>;
  readonly empty: string | null;
} | null {
  const held = page.deal.quote;
  // The host sends no list to someone who doesn't read quotes; with none linked, there's no row.
  if (page.quotes === undefined && held === undefined) return null;
  const offered = [...(page.quotes ?? [])];
  if (held !== undefined && !offered.some((quote) => quote.key === held.key)) offered.push(held);
  if (offered.length === 0 && linked === null)
    return { choices: [], empty: AVALON_DEALS.noQuotes(page.deal.party.title) };
  return {
    choices: [
      { key: null, label: AVALON_DEALS.none, current: linked === null },
      ...offered.map((quote) => ({
        key: quote.key,
        label: quote.accepted ? AVALON_DEALS.quoteAccepted(quote.title) : quote.title,
        current: quote.key === linked,
      })),
    ],
    empty: null,
  };
}

// The Deals tab's figures: every number counted by the host; these only put them in words.

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
/** "November" for `2026-11`. */
const avalonMonthName = (month: string) => MONTHS[Number(month.slice(5, 7)) - 1] ?? month;
/** "Monday 16 November": the host's week always starts on a Monday. */
const avalonWeekStartName = (day: string) =>
  `Monday ${Number(day.slice(8, 10))} ${avalonMonthName(day.slice(0, 7))}`;

/** Every word the figures show, on the web and the phone alike. */
export const AVALON_DEAL_NUMBERS = {
  wonIn: (month: string) => `Won in ${avalonMonthName(month)}`,
  lostIn: (month: string) => `Lost in ${avalonMonthName(month)}`,
  thisWeek: "This week",
  weekLine: (added: number, won: number, lost: number) =>
    `+${added} new · ${won} won · ${lost} lost`,
  seeWhatChanged: "See what changed",
  thisWeekInDeals: "This week in deals",
  since: (day: string) => `From ${avalonWeekStartName(day)}`,
  group: (label: string, count: number) => `${label} · ${count}`,
  new: "New",
  moved: "Moved",
  more: (n: number) => `${n} more`,
  byPerson: "By person",
  yours: "Yours",
  person: "Looked after by",
  openValue: "Open",
  wonThisMonth: "Won this month",
  lateFollowUps: "Follow-ups late",
  month: "This month and last",
  winRate: "Win rate, 90 days",
  noneDecided: "None decided yet",
  sources: "New prospects this month",
  notSaid: "Source not recorded",
  nothing: "Nothing",
  openDeals: (name: string) => `Open deals looked after by ${name}`,
  basis: "Each deal keeps its own currency; figures are added up within a currency only.",
} as const;

/** With fewer decided than this, the rate is a count: "2 won of 3". */
const AVALON_WIN_RATE_MIN = 5;

/** Totals in words: each currency on its own line, or the count alone with no value. */
const avalonTotalsLines = (totals: AvalonDealTotals) => ({
  values: totals.values.map((money) => avalonMoneyText(money)),
  count: AVALON_DEALS.dealCount(totals.count),
});

/** "2 won of 3" for a few; "40% (8 won of 20)" from five decided on. */
export function avalonWinRateText(rate: { readonly won: number; readonly decided: number }) {
  if (rate.decided === 0) return AVALON_DEAL_NUMBERS.noneDecided;
  const count = `${rate.won} won of ${rate.decided}`;
  return rate.decided < AVALON_WIN_RATE_MIN
    ? count
    : `${Math.round((rate.won / rate.decided) * 100)}% (${count})`;
}

interface AvalonDealFigure {
  readonly label: string;
  readonly values: ReadonlyArray<string>;
  readonly count: string;
}

/**
 * The headline after Open: won this month, then this week in one line. Null when the host sent no
 * figures (an older host, or no deal yet), so nothing shows.
 */
export function avalonDealFigures(numbers: AvalonDealNumbers | undefined) {
  if (numbers === undefined) return null;
  const week = numbers.week;
  return {
    won: {
      label: AVALON_DEAL_NUMBERS.wonIn(numbers.month),
      ...avalonTotalsLines(numbers.wonThisMonth),
    },
    lost:
      numbers.lostThisMonth === undefined
        ? null
        : {
            label: AVALON_DEAL_NUMBERS.lostIn(numbers.month),
            ...avalonTotalsLines(numbers.lostThisMonth),
          },
    week:
      week === undefined
        ? null
        : AVALON_DEAL_NUMBERS.weekLine(week.counts.new, week.counts.won, week.counts.lost),
  } satisfies {
    readonly won: AvalonDealFigure;
    readonly lost: AvalonDealFigure | null;
    readonly week: string | null;
  };
}

interface AvalonDealWeekLine {
  readonly key: AvalonRecordKey;
  /** "Kestrel Freight: warehouse app". */
  readonly title: string;
  readonly value: string | null;
  /** A move: "In talks → Proposal · Zoya". */
  readonly line: string | null;
}

/** "This week in deals": won, lost, new and moved, each with its count and the deals listed. */
export function avalonDealWeekGroups(numbers: AvalonDealNumbers, names: AvalonWorkNames) {
  const week = numbers.week;
  if (week === undefined) return [];
  const row = (deal: AvalonDealWeekRow): AvalonDealWeekLine => ({
    key: deal.key,
    title: deal.party === "" ? deal.title : `${deal.party}: ${deal.title}`,
    value: deal.value === undefined ? null : avalonMoneyText(deal.value),
    line:
      deal.from === undefined || deal.to === undefined
        ? null
        : `${deal.from} → ${deal.to} · ${avalonWorkName(deal.owner, names)}`,
  });
  return (
    [
      ["won", AVALON_DEALS.won, week.won, week.counts.won],
      ["lost", AVALON_DEALS.lost, week.lost, week.counts.lost],
      ["new", AVALON_DEAL_NUMBERS.new, week.new, week.counts.new],
      ["moved", AVALON_DEAL_NUMBERS.moved, week.moved, week.counts.moved],
    ] as const
  ).map(([id, label, rows, count]) => ({
    id,
    title: AVALON_DEAL_NUMBERS.group(label, count),
    rows: rows.map(row),
    more: Math.max(0, count - rows.length),
  }));
}

interface AvalonDealPersonRow {
  readonly id: string;
  readonly owner: AvalonDealPersonNumbers["owner"];
  readonly name: string;
  readonly open: ReadonlyArray<string>;
  readonly openCount: number;
  readonly won: ReadonlyArray<string>;
  readonly late: number;
  /** The list's own filter for their open deals, when they are a person. */
  readonly filter: AvalonDealsFilter | null;
}

/** The per-person table: everyone's for the owner level, a sales person's own row. */
export function avalonDealPeopleRows(
  numbers: AvalonDealNumbers,
  names: AvalonWorkNames,
): ReadonlyArray<AvalonDealPersonRow> {
  return numbers.people.map((one) => ({
    id: one.owner._tag === "person" ? one.owner.personId : one.owner.agentId,
    owner: one.owner,
    name: avalonWorkName(one.owner, names),
    open:
      one.open.values.length === 0 ? [String(one.open.count)] : avalonTotalsLines(one.open).values,
    openCount: one.open.count,
    won:
      one.wonThisMonth.values.length === 0
        ? [String(one.wonThisMonth.count)]
        : avalonTotalsLines(one.wonThisMonth).values,
    late: one.late,
    filter:
      one.owner._tag !== "person"
        ? null
        : one.owner.personId === names.me
          ? { who: { _tag: "me" }, state: "open" }
          : { who: { _tag: "person", personId: one.owner.personId }, state: "open" },
  }));
}

/** The owner level's month figures: won and lost this month and last, the rate, and sources. */
export function avalonDealMonthRows(numbers: AvalonDealNumbers) {
  const totals = (totals: AvalonDealTotals | undefined) =>
    totals === undefined
      ? null
      : totals.count === 0
        ? AVALON_DEAL_NUMBERS.nothing
        : [
            AVALON_DEALS.dealCount(totals.count),
            ...totals.values.map((money) => avalonMoneyText(money)),
          ].join(" · ");
  const rows = [
    [AVALON_DEAL_NUMBERS.wonIn(numbers.month), totals(numbers.wonThisMonth)],
    [AVALON_DEAL_NUMBERS.wonIn(numbers.lastMonth), totals(numbers.wonLastMonth)],
    [AVALON_DEAL_NUMBERS.lostIn(numbers.month), totals(numbers.lostThisMonth)],
    [AVALON_DEAL_NUMBERS.lostIn(numbers.lastMonth), totals(numbers.lostLastMonth)],
    [
      AVALON_DEAL_NUMBERS.winRate,
      numbers.winRate === undefined ? null : avalonWinRateText(numbers.winRate),
    ],
    [AVALON_DEAL_NUMBERS.lateFollowUps, numbers.late === undefined ? null : String(numbers.late)],
  ] as const;
  return {
    rows: rows.flatMap(([label, value]) => (value === null ? [] : [{ label, value }])),
    sources: (numbers.sources ?? []).map((one) => ({
      label: one.source ?? AVALON_DEAL_NUMBERS.notSaid,
      value: String(one.count),
    })),
  };
}
