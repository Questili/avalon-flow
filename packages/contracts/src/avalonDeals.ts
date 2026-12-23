import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { IsoDateTime, NonNegativeInt } from "./baseSchemas.ts";
import { AvalonRequestId } from "./avalonSchemas.ts";
import { AvalonChatError, AvalonOrgId, AvalonText, AvalonTrimmedText } from "./avalonChat.ts";
import { AvalonDay, AvalonMoney } from "./avalonMoney.ts";
import {
  AvalonRecord,
  AvalonRecordChange,
  AvalonRecordId,
  AvalonRecordKey,
  AvalonPartyCreateInput,
  AvalonPartyDetail,
  AvalonRecordRef,
  AvalonWorkPrincipal,
} from "./avalonWork.ts";

/**
 * Deals: what we hope to win from a client or prospect, and the company's stages they move
 * through. Stored as entries of the built-in `deals` list; every rule is the host's (`deals.ts`).
 */

const AVALON_DEAL_STAGES_MAX = 12;
export const AvalonDealStageId = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,39}$/));
export type AvalonDealStageId = typeof AvalonDealStageId.Type;
export const AvalonDealStageName = AvalonTrimmedText.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(40),
);
export const AvalonDealStage = Schema.Struct({ id: AvalonDealStageId, name: AvalonDealStageName });
export type AvalonDealStage = typeof AvalonDealStage.Type;
/** Open while in the pipeline; won and lost are its two fixed ends. */
export const AvalonDealState = Schema.Literals(["open", "won", "lost"]);
export type AvalonDealState = typeof AvalonDealState.Type;

const Title = AvalonTrimmedText.check(Schema.isMaxLength(280));
const Source = AvalonTrimmedText.check(Schema.isMaxLength(120));
const Reason = AvalonTrimmedText.check(Schema.isMinLength(1), Schema.isMaxLength(280));

/** The deal's soonest open follow-up of ours. */
export const AvalonDealNext = Schema.Struct({
  key: AvalonRecordKey,
  title: AvalonTrimmedText,
  dueAt: Schema.NullOr(IsoDateTime),
  dueAllDay: Schema.Boolean,
  late: Schema.Boolean,
});
export type AvalonDealNext = typeof AvalonDealNext.Type;
/** A quote linked to the deal, for a reader who may see it; `accepted` offers Mark won. */
export const AvalonDealQuote = Schema.Struct({
  ...AvalonRecordRef.fields,
  accepted: Schema.Boolean,
});
export type AvalonDealQuote = typeof AvalonDealQuote.Type;
/** What the reader may do to the deal, as the host's checks would answer each. */
export const AvalonDealCan = Schema.Struct({
  /** Title, value, expected day, came from, notes and the linked quote. */
  edit: Schema.Boolean,
  /** Its stage, Won, Lost and Reopen. */
  move: Schema.Boolean,
  /** Give it to someone else to look after. */
  give: Schema.Boolean,
  /** Keep private, or take that off. */
  mark: Schema.Boolean,
});
export type AvalonDealCan = typeof AvalonDealCan.Type;

/** A worry raised on a deal: a short label in the company's own words, and what was said. */
export const AvalonDealConcern = Schema.Struct({
  label: AvalonTrimmedText.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
  heard: Schema.optional(AvalonTrimmedText),
});
export type AvalonDealConcern = typeof AvalonDealConcern.Type;
/** One concern across the deals the reader sees: how many raised it, and how those stand. */
export const AvalonDealConcernCount = Schema.Struct({
  label: AvalonDealConcern.fields.label,
  deals: NonNegativeInt,
  open: NonNegativeInt,
  won: NonNegativeInt,
  lost: NonNegativeInt,
});
export type AvalonDealConcernCount = typeof AvalonDealConcernCount.Type;

export const AvalonDealRow = Schema.Struct({
  recordId: AvalonRecordId,
  key: AvalonRecordKey,
  title: AvalonTrimmedText,
  state: AvalonDealState,
  /** A stage id; a won or lost deal keeps the stage it left from. */
  stage: Schema.NullOr(AvalonDealStageId),
  /** In its own currency, never converted. */
  value: Schema.optional(AvalonMoney),
  /** The day it is expected; `expectedAllDay` as a task's `dueAllDay`. */
  expectedAt: Schema.NullOr(IsoDateTime),
  expectedAllDay: Schema.Boolean,
  party: Schema.Struct({
    ...AvalonRecordRef.fields,
    prospect: Schema.optional(Schema.Literal(true)),
  }),
  owner: AvalonWorkPrincipal,
  source: Schema.optional(Source),
  lostReason: Schema.optional(AvalonTrimmedText),
  /** Private, by its own label or its client's. */
  sensitive: Schema.Boolean,
  next: Schema.NullOr(AvalonDealNext),
  /** With `next` null: it has an open follow-up this reader isn't shown. Absent from older hosts. */
  nextHidden: Schema.optional(Schema.Boolean),
  quote: Schema.optional(AvalonDealQuote),
  /** The worries raised on it, in the order they were put; absent from older hosts and when none. */
  concerns: Schema.optional(Schema.Array(AvalonDealConcern)),
  can: AvalonDealCan,
  rev: NonNegativeInt,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  closedAt: Schema.NullOr(IsoDateTime),
});
export type AvalonDealRow = typeof AvalonDealRow.Type;

/** Deals counted, with their value per currency; a deal with no value counts only in `count`. */
export const AvalonDealTotals = Schema.Struct({
  count: NonNegativeInt,
  values: Schema.Array(AvalonMoney),
});
export type AvalonDealTotals = typeof AvalonDealTotals.Type;

/** A deal as "This week in deals" lists it; `from` and `to` are a move's stage names. */
export const AvalonDealWeekRow = Schema.Struct({
  key: AvalonRecordKey,
  title: AvalonTrimmedText,
  party: AvalonTrimmedText,
  owner: AvalonWorkPrincipal,
  value: Schema.optional(AvalonMoney),
  from: Schema.optional(Schema.String),
  to: Schema.optional(Schema.String),
});
export type AvalonDealWeekRow = typeof AvalonDealWeekRow.Type;
/** One person's (or agent's) deals by who looks after them. */
export const AvalonDealPersonNumbers = Schema.Struct({
  owner: AvalonWorkPrincipal,
  open: AvalonDealTotals,
  wonThisMonth: AvalonDealTotals,
  /** Open deals whose next step's day is behind today. */
  late: NonNegativeInt,
});
export type AvalonDealPersonNumbers = typeof AvalonDealPersonNumbers.Type;
/**
 * The Deals tab's figures, counted by the host over the deals the reader sees, each per currency.
 * Months, the week (from Monday) and today are the company's, in its zone.
 */
export const AvalonDealNumbers = Schema.Struct({
  /** `2026-11`, and the month before. */
  month: Schema.String,
  lastMonth: Schema.String,
  /** The week's first day, `YYYY-MM-DD`. */
  weekStart: AvalonDay,
  open: AvalonDealTotals,
  stages: Schema.Array(Schema.Struct({ name: Schema.String, ...AvalonDealTotals.fields })),
  wonThisMonth: AvalonDealTotals,
  /** The owner level only, from here on to `late`. */
  wonLastMonth: Schema.optional(AvalonDealTotals),
  lostThisMonth: Schema.optional(AvalonDealTotals),
  lostLastMonth: Schema.optional(AvalonDealTotals),
  /** Deals decided in the last 90 days, and how many of those were won. */
  winRate: Schema.optional(Schema.Struct({ won: NonNegativeInt, decided: NonNegativeInt })),
  /** Prospects added this month, by where they came from (`null`: not said). */
  sources: Schema.optional(
    Schema.Array(Schema.Struct({ source: Schema.NullOr(Schema.String), count: NonNegativeInt })),
  ),
  late: Schema.optional(NonNegativeInt),
  /** This week: the owner level's of every deal, a sales person's of their own; absent otherwise. */
  week: Schema.optional(
    Schema.Struct({
      won: Schema.Array(AvalonDealWeekRow),
      lost: Schema.Array(AvalonDealWeekRow),
      new: Schema.Array(AvalonDealWeekRow),
      moved: Schema.Array(AvalonDealWeekRow),
      /** Each group's whole count, past the 50 listed. */
      counts: Schema.Struct({
        won: NonNegativeInt,
        lost: NonNegativeInt,
        new: NonNegativeInt,
        moved: NonNegativeInt,
      }),
    }),
  ),
  /** Everyone's for the owner level; a sales person's own only. */
  people: Schema.Array(AvalonDealPersonNumbers),
});
export type AvalonDealNumbers = typeof AvalonDealNumbers.Type;

export const AVALON_DEALS_CAP = 1_000;
export const AvalonDealsInput = Schema.Struct({
  orgId: AvalonOrgId,
  /** One client's or prospect's deals, open first. */
  party: Schema.optional(AvalonRecordKey),
  owner: Schema.optional(AvalonWorkPrincipal),
  /** Only the deals that raised this concern, by its label as What we hear counts it. */
  concern: Schema.optional(AvalonDealConcern.fields.label),
  /** Default every state with `party` or `concern`, open without them. */
  state: Schema.optional(AvalonDealState),
  /** The deals a campaign's results count: those at clients and prospects that came from it. */
  campaign: Schema.optional(AvalonRecordKey),
  /**
   * A page of at most `limit` deals after the first `offset`, without the figures and concerns;
   * an older host answers with its first `AVALON_DEALS_CAP` and they're left out of the page.
   */
  offset: Schema.optional(NonNegativeInt),
  limit: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: AVALON_DEALS_CAP })),
  ),
  /**
   * Only the figures and concerns, no deals, with `owner` narrowing the figures too; an older host
   * answers with its deals and figures for everyone.
   */
  figuresOnly: Schema.optional(Schema.Literal(true)),
});
export type AvalonDealsInput = typeof AvalonDealsInput.Type;
export const AvalonDealsResult = Schema.Struct({
  stages: Schema.Array(AvalonDealStage),
  /** Open by stage and expected day; won and lost newest first. At most `AVALON_DEALS_CAP`. */
  deals: Schema.Array(AvalonDealRow),
  /** Deals past the cap, left out. */
  more: NonNegativeInt,
  /** Every open deal the reader sees under these filters, past the cap too. */
  open: AvalonDealTotals,
  /** Whether the reader may add a deal (on `party`, when given). */
  canCreate: Schema.Boolean,
  /**
   * The concerns raised on the deals the reader sees under these filters, whatever their state,
   * most deals first; absent from older hosts.
   */
  concerns: Schema.optional(Schema.Array(AvalonDealConcernCount)),
  /**
   * The figures, whatever the filters but `figuresOnly`'s owner: only without `party`, and only
   * once the reader sees a deal; absent from older hosts.
   */
  numbers: Schema.optional(AvalonDealNumbers),
  seq: NonNegativeInt,
  asOf: IsoDateTime,
});
export type AvalonDealsResult = typeof AvalonDealsResult.Type;

export const AvalonDealPageInput = Schema.Struct({ orgId: AvalonOrgId, key: AvalonRecordKey });
export type AvalonDealPageInput = typeof AvalonDealPageInput.Type;
export const AvalonDealPage = Schema.Struct({
  deal: AvalonDealRow,
  stages: Schema.Array(AvalonDealStage),
  notes: AvalonText,
  /** Newest first, at most 50, as far as the reader may read them. */
  changes: Schema.Array(AvalonRecordChange),
  /** Open follow-ups linked to it, soonest first. */
  steps: Schema.Array(AvalonDealNext),
  /** Its client's quotes the reader may see and link, newest first; only when it may edit. */
  quotes: Schema.optional(Schema.Array(AvalonDealQuote)),
  /** Promises linked to it that the reader sees, not dropped: ours, then theirs, each by day. */
  promises: Schema.optional(Schema.Array(AvalonRecord)),
  seq: NonNegativeInt,
});
export type AvalonDealPage = typeof AvalonDealPage.Type;

/** A follow-up: a task we owe the client, held by whoever makes it, linked to the deal. */
export const AvalonDealStepInput = Schema.Struct({
  title: Title,
  /** A `YYYY-MM-DD` day with `dueAllDay` is that day in the owner's zone. */
  dueAt: Schema.optional(IsoDateTime),
  dueAllDay: Schema.optional(Schema.Boolean),
});
export type AvalonDealStepInput = typeof AvalonDealStepInput.Type;

export const AvalonDealCreateInput = Schema.Struct({
  orgId: AvalonOrgId,
  /** A client's or prospect's key; a vendor is refused. */
  party: AvalonRecordKey,
  title: Title,
  /** Default the first stage. */
  stage: Schema.optional(AvalonDealStageId),
  value: Schema.optional(AvalonMoney),
  expectedOn: Schema.optional(AvalonDay),
  /** Default the client's own. */
  source: Schema.optional(Source),
  /** Default whoever adds it. */
  owner: Schema.optional(AvalonWorkPrincipal),
  sensitive: Schema.optional(Schema.Boolean),
  notes: Schema.optional(AvalonText.check(Schema.isMaxLength(4_000))),
  /** A quote of the same client to link. */
  quote: Schema.optional(AvalonRecordKey),
  /** Its first next step, made in the same step. */
  next: Schema.optional(AvalonDealStepInput),
  clientRequestId: AvalonRequestId,
});
export type AvalonDealCreateInput = typeof AvalonDealCreateInput.Type;

/** Only the fields given change; `null` clears one. `owner` hands it over. */
export const AvalonDealUpdateInput = Schema.Struct({
  orgId: AvalonOrgId,
  key: AvalonRecordKey,
  rev: NonNegativeInt,
  title: Schema.optional(Title),
  notes: Schema.optional(AvalonText.check(Schema.isMaxLength(4_000))),
  value: Schema.optional(Schema.NullOr(AvalonMoney)),
  expectedOn: Schema.optional(Schema.NullOr(AvalonDay)),
  source: Schema.optional(Schema.NullOr(Source)),
  owner: Schema.optional(AvalonWorkPrincipal),
  sensitive: Schema.optional(Schema.Boolean),
  quote: Schema.optional(Schema.NullOr(AvalonRecordKey)),
  /** The whole list as it should stand, such as one taken off; empty or null clears them. */
  concerns: Schema.optional(Schema.NullOr(Schema.Array(AvalonDealConcern))),
});
export type AvalonDealUpdateInput = typeof AvalonDealUpdateInput.Type;

export const AvalonDealMove = Schema.Union([
  Schema.TaggedStruct("stage", { stage: AvalonDealStageId }),
  Schema.TaggedStruct("won", {}),
  /** One line on why. */
  Schema.TaggedStruct("lost", { reason: Reason }),
  /** Back to open, in its last stage if that is still there. */
  Schema.TaggedStruct("reopen", {}),
]);
export type AvalonDealMove = typeof AvalonDealMove.Type;
export const AvalonDealMoveInput = Schema.Struct({
  orgId: AvalonOrgId,
  key: AvalonRecordKey,
  rev: NonNegativeInt,
  to: AvalonDealMove,
});
export type AvalonDealMoveInput = typeof AvalonDealMoveInput.Type;
export const AvalonDealResult = Schema.Struct({
  deal: AvalonDealRow,
  /** Winning it made its prospect a client, in the same step. */
  becameClient: Schema.optional(Schema.Literal(true)),
});
export type AvalonDealResult = typeof AvalonDealResult.Type;

/** A new client's first deal, made with it: what it is and about how much. */
export const AvalonPartyFirstDeal = Schema.Struct({
  title: Title,
  value: AvalonMoney,
  /** Default the first stage. */
  stage: Schema.optional(AvalonDealStageId),
  expectedOn: Schema.optional(AvalonDay),
  next: Schema.optional(AvalonDealStepInput),
});
export type AvalonPartyFirstDeal = typeof AvalonPartyFirstDeal.Type;
/** A new client and its deal in one step when Deals is on. */
export const AvalonPartyWithDealCreateInput = Schema.Struct({
  ...AvalonPartyCreateInput.fields,
  deal: AvalonPartyFirstDeal,
  acceptDealLeftOut: Schema.optional(Schema.Literal(true)),
});
export type AvalonPartyWithDealCreateInput = typeof AvalonPartyWithDealCreateInput.Type;
export const AvalonPartyWithDealResult = Schema.Union([
  Schema.Struct({ party: AvalonPartyDetail, deal: AvalonDealRow }),
  Schema.Struct({ party: AvalonPartyDetail, dealLeftOut: AvalonTrimmedText }),
]);
export type AvalonPartyWithDealResult = typeof AvalonPartyWithDealResult.Type;

export const AvalonDealAddStepInput = Schema.Struct({
  orgId: AvalonOrgId,
  key: AvalonRecordKey,
  step: AvalonDealStepInput,
  clientRequestId: AvalonRequestId,
});
export type AvalonDealAddStepInput = typeof AvalonDealAddStepInput.Type;

export const AvalonDealStagesInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonDealStagesInput = typeof AvalonDealStagesInput.Type;
export const AvalonDealStagesResult = Schema.Struct({
  stages: Schema.Array(AvalonDealStage),
  /** The stages' version; a change names the one it was made on. */
  rev: NonNegativeInt,
  /** A Prospects editor may add, rename and reorder, but not remove or set quiet days. */
  editStages: Schema.optional(Schema.Literal(true)),
  /** Full controls, including migration and quiet days, for owners and co-owners. */
  can: Schema.Boolean,
  /** Open deals in each stage, by stage id, of every deal in the company. */
  open: Schema.Record(Schema.String, NonNegativeInt),
  /** Days with no contact, note, stage move or next-step change before a deal is quiet; absent from older hosts. */
  quietDays: Schema.optional(NonNegativeInt),
});
export type AvalonDealStagesResult = typeof AvalonDealStagesResult.Type;

export const AVALON_DEAL_QUIET_DAYS_MAX = 365;
/** "A deal goes quiet after N days": written to the playbook that sets it. Owner and co-owners. */
export const AvalonDealQuietDaysSetInput = Schema.Struct({
  orgId: AvalonOrgId,
  days: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: AVALON_DEAL_QUIET_DAYS_MAX })),
});
export type AvalonDealQuietDaysSetInput = typeof AvalonDealQuietDaysSetInput.Type;
/**
 * The whole list in its new order: a stage without an id is new. A stage left out is removed, and
 * its open deals move to `moveTo[id]`, each logged.
 */
export const AvalonDealStagesSetInput = Schema.Struct({
  orgId: AvalonOrgId,
  rev: NonNegativeInt,
  stages: Schema.Array(
    Schema.Struct({ id: Schema.optional(AvalonDealStageId), name: AvalonDealStageName }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(AVALON_DEAL_STAGES_MAX)),
  moveTo: Schema.optional(Schema.Record(AvalonDealStageId, AvalonDealStageId)),
});
export type AvalonDealStagesSetInput = typeof AvalonDealStagesSetInput.Type;

const AVALON_DEAL_WS_METHODS = {
  deals: "avalon.work.deals",
  deal: "avalon.work.deal",
  createDeal: "avalon.work.createDeal",
  createPartyWithDeal: "avalon.work.createPartyWithDeal",
  updateDeal: "avalon.work.updateDeal",
  moveDeal: "avalon.work.moveDeal",
  dealStep: "avalon.work.dealStep",
  dealStages: "avalon.work.dealStages",
  setDealStages: "avalon.work.setDealStages",
  setDealQuietDays: "avalon.work.setDealQuietDays",
} as const;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);
export const AvalonDealRpcs = [
  Rpc.make(AVALON_DEAL_WS_METHODS.deals, {
    payload: AvalonDealsInput,
    success: AvalonDealsResult,
    error,
  }),
  Rpc.make(AVALON_DEAL_WS_METHODS.deal, {
    payload: AvalonDealPageInput,
    success: AvalonDealPage,
    error,
  }),
  Rpc.make(AVALON_DEAL_WS_METHODS.createDeal, {
    payload: AvalonDealCreateInput,
    success: AvalonDealResult,
    error,
  }),
  Rpc.make(AVALON_DEAL_WS_METHODS.createPartyWithDeal, {
    payload: AvalonPartyWithDealCreateInput,
    success: AvalonPartyWithDealResult,
    error,
  }),
  Rpc.make(AVALON_DEAL_WS_METHODS.updateDeal, {
    payload: AvalonDealUpdateInput,
    success: AvalonDealResult,
    error,
  }),
  Rpc.make(AVALON_DEAL_WS_METHODS.moveDeal, {
    payload: AvalonDealMoveInput,
    success: AvalonDealResult,
    error,
  }),
  Rpc.make(AVALON_DEAL_WS_METHODS.dealStep, {
    payload: AvalonDealAddStepInput,
    success: AvalonDealResult,
    error,
  }),
  Rpc.make(AVALON_DEAL_WS_METHODS.dealStages, {
    payload: AvalonDealStagesInput,
    success: AvalonDealStagesResult,
    error,
  }),
  Rpc.make(AVALON_DEAL_WS_METHODS.setDealStages, {
    payload: AvalonDealStagesSetInput,
    success: AvalonDealStagesResult,
    error,
  }),
  Rpc.make(AVALON_DEAL_WS_METHODS.setDealQuietDays, {
    payload: AvalonDealQuietDaysSetInput,
    success: AvalonDealStagesResult,
    error,
  }),
] as const;

export const AVALON_DEAL_RPC_SCOPES = {
  // A teammate's session reaches deals; the service shows and changes only what is theirs.
  [AVALON_DEAL_WS_METHODS.deals]: AuthAvalonChatScope,
  [AVALON_DEAL_WS_METHODS.deal]: AuthAvalonChatScope,
  [AVALON_DEAL_WS_METHODS.createDeal]: AuthAvalonChatScope,
  [AVALON_DEAL_WS_METHODS.createPartyWithDeal]: AuthAvalonChatScope,
  [AVALON_DEAL_WS_METHODS.updateDeal]: AuthAvalonChatScope,
  [AVALON_DEAL_WS_METHODS.moveDeal]: AuthAvalonChatScope,
  [AVALON_DEAL_WS_METHODS.dealStep]: AuthAvalonChatScope,
  [AVALON_DEAL_WS_METHODS.dealStages]: AuthAvalonChatScope,
  [AVALON_DEAL_WS_METHODS.setDealStages]: AuthAvalonChatScope,
  [AVALON_DEAL_WS_METHODS.setDealQuietDays]: AuthAvalonChatScope,
} as const;
