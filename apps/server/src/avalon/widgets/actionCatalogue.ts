import { EnvironmentAuthorizationError } from "@t3tools/contracts/auth";
import type { AvalonAskBlock } from "@t3tools/contracts/avalonAsk";
import {
  AvalonChatError,
  type AvalonChoiceOutcome,
  type AvalonMemberId,
  type AvalonOrgId,
  AvalonPersonId,
  AvalonSendTry,
  type AvalonWidget,
} from "@t3tools/contracts/avalonChat";
import { AvalonConnectionId } from "@t3tools/contracts/avalonConnections";
import type { AvalonHandoverThing } from "@t3tools/contracts/avalonHandovers";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { SHARED_REFUSAL, aborted, peopleBehind, turnChat } from "../lead/Audience.ts";
import { requireAgentsOn } from "../lead/orgState.ts";
import { connectionAskForHolders } from "../connections/ConnectionRows.ts";
import * as Handovers from "../people/AvalonHandovers.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import * as Bills from "../bills/bills.ts";
import * as BillSenders from "../bills/billMail/billSenders.ts";
import { leaverShown, runLeaver } from "../people/leaver.ts";
import {
  HANDOVER_OWNERS_ONLY,
  handoverGone,
  handoverShown,
  serviceReachGone,
  serviceReachShown,
  runHandover,
} from "../people/handoverCard.ts";
import { claimRelay, relayBlocked, relayDone, relayShown, relayWaits } from "../lead/relayCard.ts";
import { LEAVER_OWNERS_ONLY } from "../work/deals.ts";
import { AvalonFiles } from "../files/AvalonFiles.ts";
import { MAKE_AGAIN } from "../files/printedPages.ts";
import { TapHandover } from "../work/tapHandover.ts";
import { type Lead, viewOf } from "../work/leadWork.ts";
import { REFUSAL_WORDS } from "../refusalWords.ts";
import * as Operations from "../operations/Operations.ts";

const isAuthError = Schema.is(EnvironmentAuthorizationError);
import {
  agentDisplayName,
  checkActPlan,
  prepareActCard,
  resolveSpaceStore,
  runActPlan,
  SpaceActInput,
} from "../spaceEngine/build/actCard.ts";
import { askedBuildWords } from "../spaceEngine/build/askedBuild.ts";
import { filesGiven } from "../spaceEngine/build/agentFiles.ts";
import { commandsOf } from "../spaceEngine/build/records.ts";
import { runSpaceOpen, spaceOpenGone, spaceOpenShown } from "../spaceEngine/build/askToOpen.ts";
import { runWhich, whichWaits } from "../spaceEngine/feeds/which.ts";
import { outlinesFor } from "../spaceEngine/service/compose.ts";
import { isOwnChat } from "../spaceEngine/service/ownAmounts.ts";
import { cutText } from "../text.ts";
import { companyChangeShown, ownersAnswer, runCompanyChange } from "../work/companyChange.ts";
import {
  ASK_ACTIONS,
  CARD_HANDOVERS,
  type ActionName,
  type BillSenderPlan,
  type CompanyChangePlan,
  type DuplicateBillPlan,
  type CardDraw,
  CardPlan,
  type FilingPlan,
  type HandoverPlan,
  type ServiceReachPlan,
  type LeaverPlan,
  type RelayPlan,
  type MailPlan,
  type SpaceActPlan,
  type SpaceBuildPlan,
  type SpaceOpenPlan,
  type SpaceWhichPlan,
  markStalePlan,
} from "./cardPlans.ts";

/*
 * The one catalogue of what a card's button can do, by name (`ASK_ACTIONS`). `prepare` seals a
 * plan from Avalon's records, `check` refuses a stale one at the tap, `run` does it once in the tap's
 * transaction. Only a sealed plan a person's tap names ever reaches `run`.
 */

export const refuse = (message: string) =>
  new AvalonChatError({ reason: "invalid_state", message });
export const notAllowed = (message: string) =>
  new AvalonChatError({ reason: "not_allowed", message });

/**
 * A record the plan was drawn on changed since: the tap closes the card with what wasn't done, or
 * with the entry's own words for it (`outcome`) where its card has always said them.
 */
class CardStale extends Schema.TaggedError<CardStale>()("AvalonCardStale", {
  why: Schema.String,
  outcome: Schema.optionalKey(Schema.Struct({ title: Schema.String, text: Schema.String })),
}) {}
const stale = (why: string) => new CardStale({ why });

export const NOTHING_DONE = "Nothing was done";
/** What a tap left undone, and why: the card closes with it. */
export const nothingDone = (why: string) =>
  markStalePlan({
    title: NOTHING_DONE,
    text: `${why.charAt(0).toUpperCase()}${why.slice(1)}, so nothing was done.`,
  });

/** An agent's turn drawing a card: who it acts for, and the teammates of the chat it is in. */
type DrawnTurn = {
  readonly drawn: CardDraw;
  readonly teammates: ReadonlyArray<AvalonPersonId>;
};

type DrawLead = Pick<Lead, "orgId" | "agentId" | "wakeupId">;
/** Who seals a plan: an agent's turn, or Avalon itself (the host) when it posts its own card. */
export type PrepareCtx =
  | {
      readonly by: "agent";
      readonly lead: DrawLead;
      readonly turn: DrawnTurn;
      /** The agent's live tool call, when there is one: absent when a raised card is drawn again. */
      readonly live?: Lead;
    }
  | { readonly by: "host"; readonly orgId: AvalonOrgId };

export type ActionTap = {
  readonly orgId: AvalonOrgId;
  readonly widget: AvalonWidget;
  readonly personId: AvalonPersonId;
  readonly memberId: AvalonMemberId | undefined;
  readonly now: number;
  /** The sent-mail tick the client sent with the tap, for an entry whose `tapInput` takes it. */
  readonly checkedSent?: AvalonSendTry;
};

/** A person's tap on a sealed plan, inside the tap's transaction. */
export type TapCtx = {
  readonly tap: ActionTap;
  readonly chat: Pick<
    AvalonChatService["Service"],
    "closeReplaced" | "reopenClosed" | "notice" | "setDocCardChangesFirst" | "setDocCardChanged"
  >;
  /** The tapper's own owner level, read live. */
  readonly owner: boolean;
  /** Every draw the tap stands on: the plan's own, and any card it answers for. */
  readonly draws: ReadonlyArray<CardDraw>;
  /** The cards this tap answers, its own first. */
  readonly answering: ReadonlyArray<string>;
  /** What the client sent with the tap beyond the button, decoded by the entry's `tapInput`. */
  readonly values?: unknown;
};

type Shown = { readonly button: string; readonly line: string };
type Prepared<Plan> = Shown & {
  readonly plan: Plan;
  /** Facts drawn above the buttons, from Avalon's records. */
  readonly show?: ReadonlyArray<AvalonAskBlock>;
};
type Seal = PrepareCtx["by"];
type SealOf<S extends Seal> = Extract<PrepareCtx, { readonly by: S }>;

/**
 * One action. `tapper` is who may tap it: a handover, the owner level, or whoever the turn acted for as
 * their own screens would let them. `protected` marks money, mail out, people and connections.
 */
export interface CatalogueEntry<Input, Plan extends CardPlan, EP, RP, EC, RC, ER, RR> {
  readonly name: ActionName;
  readonly kind: Plan["kind"];
  readonly protected: boolean;
  readonly tapper: "owner_level" | "turn_people" | AvalonHandoverThing;
  /** Who seals its plan; `prepare` refuses any other. */
  readonly sealedBy: Seal;
  readonly input: Schema.Codec<Input, unknown>;
  /** Values the tap itself carries from the client, checked by the server; most taps carry none. */
  readonly tapInput?: Schema.Codec<unknown, unknown>;
  prepare(input: Input, ctx: PrepareCtx): Effect.Effect<Prepared<Plan>, EP, RP>;
  /** The button and facts line for a sealed plan, from the plan alone. */
  shown(plan: Plan): Shown;
  check(plan: Plan, ctx: TapCtx): Effect.Effect<void, EC, RC>;
  run(plan: Plan, ctx: TapCtx): Effect.Effect<AvalonChoiceOutcome, ER, RR>;
}

const FUNCTIONS = ["prepare", "shown", "check", "run"] as const;

/** The only way to make an entry: the type needs every function, and so does the server at start. */
export const define = <Input, Plan extends CardPlan, EP, RP, EC, RC, ER, RR>(
  entry: CatalogueEntry<Input, Plan, EP, RP, EC, RC, ER, RR>,
) => {
  const missing = FUNCTIONS.filter((one) => typeof Reflect.get(entry, one) !== "function");
  if (missing.length > 0)
    throw new Error(`Catalogue entry ${String(entry.name)} needs ${missing.join(", ")}.`);
  if (!Object.hasOwn(ASK_ACTIONS, entry.name) || ASK_ACTIONS[entry.name] !== entry.kind)
    throw new Error(
      `Catalogue entry ${String(entry.name)} isn't in the name index as ${entry.kind}.`,
    );
  return entry;
};
type AgentCtx = SealOf<"agent">;
type HostCtx = SealOf<"host">;

/** The people the turn acts for now, and its ceiling: owner-level, or those teammates'. */
export const drawOf = Effect.fn("AvalonActionCatalogue.drawOf")(function* (lead: Lead) {
  if (yield* aborted(lead)) return yield* notAllowed(SHARED_REFUSAL);
  const team = yield* viewOf(lead);
  if (team !== undefined)
    return {
      agentId: lead.agentId,
      wakeupId: lead.wakeupId,
      ceiling: "team",
      people: [...team.people],
      askers: [...team.askers],
    } satisfies CardDraw;
  const behind = yield* peopleBehind(lead);
  return {
    agentId: lead.agentId,
    wakeupId: lead.wakeupId,
    ceiling: "owner",
    people: [...new Set([...(behind?.readers ?? []), ...(behind?.askers ?? [])])].toSorted(),
    askers: [...(behind?.askers ?? [])].toSorted(),
  } satisfies CardDraw;
});

/** Whether whoever drew the plan could still do it: the lead is live, its people still may. */
export const drawHolds = Effect.fn("AvalonActionCatalogue.drawHolds")(function* (
  orgId: AvalonOrgId,
  d: CardDraw,
  thing?: AvalonHandoverThing,
) {
  const sql = yield* SqlClient.SqlClient;
  const [lead] = yield* sql<{ name: string }>`SELECT COALESCE(l.name, a.display_name) AS name
    FROM avalon_agents a JOIN avalon_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
    WHERE a.org_id = ${orgId} AND a.agent_id = ${d.agentId} AND a.retired_at IS NULL`;
  if (lead === undefined) return "the agent that offered it is retired";
  if (d.ceiling === "owner")
    for (const person of d.people) {
      const personId = AvalonPersonId.make(person);
      const allowed =
        thing === undefined
          ? yield* ownerLevel(orgId, personId)
          : yield* Handovers.holds(orgId, personId, thing);
      if (!allowed) return "someone it was offered for is no longer an owner";
    }
  return undefined;
});

/** The first of these draws that no longer holds, and why. */
export const drawsHold = Effect.fn("AvalonActionCatalogue.drawsHold")(function* (
  orgId: AvalonOrgId,
  draws: ReadonlyArray<CardDraw>,
  thing?: AvalonHandoverThing,
) {
  for (const one of draws) {
    const why = yield* drawHolds(orgId, one, thing);
    if (why !== undefined) return why;
  }
  return undefined;
});

const canTap = (ctx: TapCtx, plan: { readonly kind: keyof typeof CARD_HANDOVERS }) =>
  Handovers.holds(ctx.tap.orgId, ctx.tap.personId, CARD_HANDOVERS[plan.kind]);

/*
 * Avalon's own cards. The host hands in the plan it drew from its own record (`HostPlan`); `prepare`
 * refuses one that no longer holds. Each runs as that card's own tap always ran it.
 */
const HostPlan = Schema.Struct({ plan: CardPlan });
const notTheKind = () => refuse("That action's details don't fit it.");

const billSenderShown = (plan: BillSenderPlan) => ({
  button: BillSenders.decisionLabel(plan.state),
  line: BillSenders.decisionLine(plan.state),
});
const billSenderWaits = Effect.fn("AvalonActionCatalogue.billSenderWaits")(function* (
  orgId: AvalonOrgId,
  address: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ state: string; widgetId: string | null }>`SELECT state,
      widget_id AS "widgetId" FROM avalon_bill_senders WHERE org_id = ${orgId} AND address = ${address}`;
  return row?.state === "candidate" ? row : undefined;
});

const duplicateBillEntry = define({
  name: "bills.duplicate",
  kind: "bill_duplicate",
  protected: true,
  tapper: CARD_HANDOVERS.bill_duplicate,
  sealedBy: "host",
  input: HostPlan,
  shown: (plan: DuplicateBillPlan) => Bills.duplicateDecision(plan),
  prepare: Effect.fn("AvalonActionCatalogue.prepareDuplicate")(function* (
    input: typeof HostPlan.Type,
    ctx: HostCtx,
  ) {
    const { plan } = input;
    if (plan.kind !== "bill_duplicate") return yield* notTheKind();
    if (!(yield* Bills.duplicateStillWaits(ctx.orgId, plan)))
      return yield* refuse("Review the bills again.");
    return { plan, ...Bills.duplicateDecision(plan) };
  }),
  check: Effect.fn("AvalonActionCatalogue.checkDuplicate")(function* (
    plan: DuplicateBillPlan,
    ctx: TapCtx,
  ) {
    if (!(yield* canTap(ctx, plan)))
      return yield* notAllowed("Only an owner can choose which bills to keep.");
    if (!(yield* Bills.duplicateStillWaits(ctx.tap.orgId, plan)))
      return yield* stale("the bills changed since this card was drawn");
  }),
  run: Effect.fn("AvalonActionCatalogue.runDuplicate")(function* (
    plan: DuplicateBillPlan,
    ctx: TapCtx,
  ) {
    // `check` held the tap to the Books handover; inside this answer, holding it is enough.
    return yield* Bills.answerDuplicate(ctx.tap.orgId, ctx.tap.personId, plan).pipe(
      Effect.provideService(TapHandover, CARD_HANDOVERS.bill_duplicate),
    );
  }),
});

const billSenderEntry = define({
  name: "bills.sender",
  kind: "bill_sender",
  protected: false,
  tapper: CARD_HANDOVERS.bill_sender,
  sealedBy: "host",
  input: HostPlan,
  shown: (plan: BillSenderPlan) => billSenderShown(plan),
  prepare: Effect.fn("AvalonActionCatalogue.prepareBillSender")(function* (
    input: typeof HostPlan.Type,
    ctx: HostCtx,
  ) {
    const plan = input.plan;
    if (plan.kind !== "bill_sender") return yield* notTheKind();
    if ((yield* billSenderWaits(ctx.orgId, plan.address)) === undefined)
      return yield* refuse(`${plan.address} isn't waiting for a decision.`);
    return { plan, ...billSenderShown(plan) };
  }),
  check: Effect.fn("AvalonActionCatalogue.checkBillSender")(function* (
    plan: BillSenderPlan,
    ctx: TapCtx,
  ) {
    if (!(yield* canTap(ctx, plan))) return yield* notAllowed(BillSenders.BILL_SENDERS_OWNER_ONLY);
    const row = yield* billSenderWaits(ctx.tap.orgId, plan.address);
    if (row?.widgetId !== ctx.tap.widget.widgetId)
      return yield* stale(`${plan.address} was decided since this card was made`);
  }),
  run: Effect.fn("AvalonActionCatalogue.runBillSender")(function* (
    plan: BillSenderPlan,
    ctx: TapCtx,
  ) {
    yield* BillSenders.decide(
      ctx.tap.orgId,
      ctx.tap.personId,
      plan.address,
      plan.state,
      ctx.tap.widget.widgetId,
    );
    return BillSenders.decisionOutcome(plan.state, plan.address);
  }),
});

const leaverPlanShown = (plan: LeaverPlan) => {
  const shown = leaverShown(plan);
  return { button: shown.label, line: shown.line };
};
/** When the removal the plan was drawn for still stands: a leaver back since is someone else's. */
const stillGone = Effect.fn("AvalonActionCatalogue.stillGone")(function* (
  orgId: AvalonOrgId,
  plan: LeaverPlan,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ removedAt: number | null }>`SELECT removed_at AS "removedAt"
    FROM avalon_people WHERE org_id = ${orgId} AND person_id = ${plan.personId}`;
  return row?.removedAt === plan.removedAt;
});

const leaverEntry = define({
  name: "people.leaver",
  kind: "leaver",
  protected: true,
  tapper: CARD_HANDOVERS.leaver,
  sealedBy: "host",
  input: HostPlan,
  shown: (plan: LeaverPlan) => leaverPlanShown(plan),
  prepare: Effect.fn("AvalonActionCatalogue.prepareLeaver")(function* (
    input: typeof HostPlan.Type,
    ctx: HostCtx,
  ) {
    const plan = input.plan;
    if (plan.kind !== "leaver") return yield* notTheKind();
    if (!(yield* stillGone(ctx.orgId, plan)))
      return yield* refuse(`${plan.personName} is back on the team.`);
    return { plan, ...leaverPlanShown(plan) };
  }),
  check: Effect.fn("AvalonActionCatalogue.checkLeaver")(function* (plan: LeaverPlan, ctx: TapCtx) {
    if (!(yield* canTap(ctx, plan))) return yield* LEAVER_OWNERS_ONLY;
    if (!(yield* stillGone(ctx.tap.orgId, plan)))
      return yield* stale(`${plan.personName} is back on the team`);
  }),
  run: Effect.fn("AvalonActionCatalogue.runLeaver")(function* (plan: LeaverPlan, ctx: TapCtx) {
    return yield* runLeaver(ctx.tap, plan, ctx.chat);
  }),
});

const relayEntry = define({
  name: "relay.send",
  kind: "relay_send",
  protected: false,
  tapper: "turn_people",
  sealedBy: "host",
  input: HostPlan,
  shown: (plan: RelayPlan) => relayShown(plan),
  prepare: Effect.fn("AvalonActionCatalogue.prepareRelay")(function* (
    input: typeof HostPlan.Type,
    ctx: HostCtx,
  ) {
    const plan = input.plan;
    if (plan.kind !== "relay_send") return yield* notTheKind();
    if (!(yield* relayWaits(ctx.orgId, plan)))
      return yield* refuse("This message was already answered.");
    return { plan, ...relayShown(plan) };
  }),
  check: Effect.fn("AvalonActionCatalogue.checkRelay")(function* (plan: RelayPlan, ctx: TapCtx) {
    if (plan.asker === null ? !ctx.owner : ctx.tap.personId !== plan.asker)
      return yield* notAllowed("Only the person this message was written for can send it.");
    if (!(yield* relayWaits(ctx.tap.orgId, plan)))
      return yield* stale("this message was already answered");
    if (!plan.send) return;
    yield* requireAgentsOn(ctx.tap.orgId);
    const why = yield* relayBlocked(ctx.tap.orgId, plan);
    if (why !== undefined) return yield* stale(why);
  }),
  run: Effect.fn("AvalonActionCatalogue.runRelay")(function* (plan: RelayPlan, ctx: TapCtx) {
    if (!(yield* claimRelay(ctx.tap.orgId, plan)))
      return nothingDone("this message was already answered");
    return relayDone(plan);
  }),
});

const handoverPlanShown = (plan: HandoverPlan) => {
  const shown = handoverShown(plan);
  return { button: shown.label, line: shown.line };
};
const handoverEntry = define({
  name: "people.handover",
  kind: "handover",
  protected: true,
  tapper: "owner_level",
  sealedBy: "host",
  input: HostPlan,
  shown: (plan: HandoverPlan) => handoverPlanShown(plan),
  prepare: Effect.fn("AvalonActionCatalogue.prepareHandover")(function* (
    input: typeof HostPlan.Type,
    ctx: HostCtx,
  ) {
    const plan = input.plan;
    if (plan.kind !== "handover") return yield* notTheKind();
    const gone = yield* handoverGone(ctx.orgId, plan);
    if (gone !== undefined) return yield* refuse(`${gone}.`);
    return { plan, ...handoverPlanShown(plan) };
  }),
  check: Effect.fn("AvalonActionCatalogue.checkHandover")(function* (
    plan: HandoverPlan,
    ctx: TapCtx,
  ) {
    if (!ctx.owner) return yield* HANDOVER_OWNERS_ONLY;
    const gone = yield* handoverGone(ctx.tap.orgId, plan);
    if (gone !== undefined) return yield* stale(gone);
  }),
  run: Effect.fn("AvalonActionCatalogue.runHandover")(function* (plan: HandoverPlan, ctx: TapCtx) {
    return yield* runHandover(ctx.tap, plan);
  }),
});

const serviceReachEntry = define({
  name: "connections.reach",
  kind: "service_reach",
  protected: true,
  tapper: "owner_level",
  sealedBy: "host",
  input: HostPlan,
  shown: (plan: ServiceReachPlan) => serviceReachShown(plan),
  prepare: Effect.fn("AvalonActionCatalogue.prepareServiceReach")(function* (
    input: typeof HostPlan.Type,
    ctx: HostCtx,
  ) {
    const plan = input.plan;
    if (plan.kind !== "service_reach") return yield* notTheKind();
    const gone = yield* serviceReachGone(ctx.orgId, plan);
    if (gone !== undefined) return yield* refuse(`${gone}.`);
    return { plan, ...serviceReachShown(plan) };
  }),
  check: Effect.fn("AvalonActionCatalogue.checkServiceReach")(function* (
    plan: ServiceReachPlan,
    ctx: TapCtx,
  ) {
    if (!ctx.owner) return yield* HANDOVER_OWNERS_ONLY;
    const gone = yield* serviceReachGone(ctx.tap.orgId, plan);
    if (gone !== undefined) return yield* stale(gone);
  }),
  run: Effect.fn("AvalonActionCatalogue.runServiceReach")(function* (
    plan: ServiceReachPlan,
    ctx: TapCtx,
  ) {
    const { orgId, personId } = ctx.tap;
    yield* (yield* connectionsNow).setTeammatesAllowed([{ _tag: "person", orgId, personId }], {
      orgId,
      connectionId: AvalonConnectionId.make(plan.connectionId),
      teammatesAllowed: plan.open,
    });
    return plan.open
      ? { title: "Done", text: `Teammates can use ${plan.service} now.` }
      : { title: "Done", text: `Only owners can use ${plan.service} now.` };
  }),
});

const filingShown = (plan: FilingPlan) =>
  plan.apply
    ? { button: "Apply", line: "Make the changes shown in Files" }
    : { button: "Not now", line: "Keep the files where they are" };
const filingEntry = define({
  name: "files.filing",
  kind: "filing",
  protected: true,
  tapper: CARD_HANDOVERS.filing,
  sealedBy: "host",
  input: HostPlan,
  shown: filingShown,
  prepare: Effect.fn("AvalonActionCatalogue.prepareFiling")(function* (
    input: typeof HostPlan.Type,
  ) {
    if (input.plan.kind !== "filing") return yield* notTheKind();
    return { plan: input.plan, ...filingShown(input.plan) };
  }),
  check: Effect.fn("AvalonActionCatalogue.checkFiling")(function* (plan: FilingPlan, ctx: TapCtx) {
    if (!(yield* canTap(ctx, plan)))
      return yield* notAllowed("Only an owner or whoever holds Files can apply this.");
    if (!plan.apply) return;
    const files = yield* Effect.serviceOption(AvalonFiles);
    const actor = {
      _tag: "agent",
      agentId: plan.agentId,
      wakeupId: plan.wakeupId,
      people: plan.people,
    } as const;
    const cur = Option.isSome(files)
      ? yield* files.value
          .filing(ctx.tap.orgId, actor, ctx.tap.personId, plan.changes)
          .pipe(Effect.option)
      : Option.none();
    if (Option.isNone(cur) || cur.value.seal !== plan.seal)
      return yield* stale("Files changed since this card was made");
  }),
  run: Effect.fn("AvalonActionCatalogue.runFiling")(function* (plan: FilingPlan, ctx: TapCtx) {
    if (!plan.apply) return { title: "Left as is", text: "No files changed." };
    const files = yield* Effect.serviceOption(AvalonFiles);
    if (Option.isNone(files))
      return yield* new AvalonChatError({
        reason: "unavailable",
        message: "Open Files to make this change.",
      });
    const { batchId } = yield* files.value.filing(
      ctx.tap.orgId,
      { _tag: "agent", agentId: plan.agentId, wakeupId: plan.wakeupId, people: plan.people },
      ctx.tap.personId,
      plan.changes,
      plan.seal,
    );
    return { title: "Applied", text: "The files are changed as shown.", files: { batchId } };
  }),
});

const spaceWhichShown = ({ title, line }: SpaceWhichPlan) => ({ button: title, line });
const spaceWhichEntry = define({
  name: "space.which",
  kind: "space_which",
  protected: true,
  tapper: "owner_level",
  sealedBy: "host",
  input: HostPlan,
  shown: spaceWhichShown,
  prepare: Effect.fn("AvalonActionCatalogue.prepareWhich")(function* ({ plan }) {
    if (plan.kind !== "space_which") return yield* notTheKind();
    return { plan, ...spaceWhichShown(plan) };
  }),
  check: Effect.fn("AvalonActionCatalogue.checkWhich")(function* (
    plan: SpaceWhichPlan,
    ctx: TapCtx,
  ) {
    if (!ctx.owner) return yield* notAllowed("Only an owner can answer this.");
    const why = yield* whichWaits({ ...ctx.tap, owner: ctx.owner }, plan);
    if (why !== undefined) return yield* stale(why);
  }),
  run: (plan: SpaceWhichPlan, ctx: TapCtx) => runWhich({ ...ctx.tap, owner: ctx.owner }, plan),
});

const spaceOpenEntry = define({
  name: "space.open",
  kind: "space_open",
  protected: true,
  tapper: "owner_level",
  sealedBy: "host",
  input: HostPlan,
  shown: spaceOpenShown,
  prepare: Effect.fn("AvalonActionCatalogue.prepareSpaceOpen")(function* (
    { plan }: typeof HostPlan.Type,
    ctx: HostCtx,
  ) {
    if (plan.kind !== "space_open") return yield* notTheKind();
    const gone = yield* spaceOpenGone(ctx.orgId, plan);
    if (gone !== undefined) return yield* refuse(`${gone}.`);
    return { plan, ...spaceOpenShown(plan) };
  }),
  check: Effect.fn("AvalonActionCatalogue.checkSpaceOpen")(function* (
    plan: SpaceOpenPlan,
    ctx: TapCtx,
  ) {
    if (!ctx.owner) return yield* notAllowed("Only an owner can open a Space to someone.");
    const gone = yield* spaceOpenGone(ctx.tap.orgId, plan);
    if (gone !== undefined) return yield* stale(gone);
  }),
  run: (plan: SpaceOpenPlan, ctx: TapCtx) => runSpaceOpen(ctx.tap, plan),
});

const companyChangeEntry = define({
  name: "company.change",
  kind: "company_change",
  protected: true,
  tapper: "company",
  sealedBy: "host",
  input: HostPlan,
  shown: companyChangeShown,
  prepare: Effect.fn("AvalonActionCatalogue.prepareCompanyChange")(function* (
    { plan }: typeof HostPlan.Type,
    _ctx: HostCtx,
  ) {
    if (plan.kind !== "company_change") return yield* notTheKind();
    return { plan, ...companyChangeShown(plan) };
  }),
  check: Effect.fn("AvalonActionCatalogue.checkCompanyChange")(function* (
    plan: CompanyChangePlan,
    ctx: TapCtx,
  ) {
    // Saying no changes nothing, so someone who no longer manages the company still can.
    const { orgId, personId } = ctx.tap;
    if (!ctx.owner && ownersAnswer(plan))
      return yield* notAllowed("Only an owner can open a service to everyone.");
    if (plan.apply && !ctx.owner && !(yield* Handovers.holds(orgId, personId, "company")))
      return yield* notAllowed(
        "Only owners and teammates who manage company settings can change this.",
      );
  }),
  run: (plan: CompanyChangePlan, ctx: TapCtx) => runCompanyChange(ctx.tap, plan),
});

const AVALON_CARD_ENTRIES = [
  billSenderEntry,
  duplicateBillEntry,
  leaverEntry,
  filingEntry,
  handoverEntry,
  serviceReachEntry,
  relayEntry,
  spaceWhichEntry,
  spaceOpenEntry,
  companyChangeEntry,
] as const;

/** A connection's Confirm card: the tap sends or drops the one proposal its plan names. */
const MailInput = Schema.Struct({ connectionAskId: Schema.String });
/** The sent-mail tick a Confirm on a mail that may have gone needs (`send.mayHaveGone`). */
const MailTap = Schema.Struct({ checkedSent: Schema.optionalKey(AvalonSendTry) });
const isMailTap = Schema.is(MailTap);
/** The connection's Confirm imports much of Avalon, so it is read at the call: at load, a cycle. */
const connectionsNow = Effect.promise(() => import("../connections/ConnectionsService.ts")).pipe(
  Effect.flatMap((module) => Effect.serviceOption(module.AvalonConnections)),
  Effect.flatMap(
    Option.match({
      onNone: () =>
        Effect.fail(
          new AvalonChatError({ reason: "unavailable", message: "Avalon Flow is unavailable." }),
        ),
      onSome: Effect.succeed,
    }),
  ),
);
const mailShown = (plan: MailPlan) =>
  plan.kind === "mail_read"
    ? { button: "Allow once", line: "Share the result of this one read." }
    : plan.kind === "mail_send"
      ? { button: "Confirm", line: "Sends what this card shows, as it shows it." }
      : { button: "Cancel", line: "Drops it, and nothing is sent." };

const mailEntry = <K extends MailPlan["kind"]>(
  name: "mail.send" | "mail.cancel" | "mail.read",
  kind: K,
) =>
  define({
    name,
    kind,
    protected: kind !== "mail_read",
    tapper: kind === "mail_read" ? "turn_people" : "owner_level",
    sealedBy: "host",
    input: MailInput,
    ...(kind === "mail_send" ? { tapInput: MailTap } : {}),
    shown: mailShown,
    // Avalon seals it as it posts the connection's card, from a proposal still waiting on it.
    prepare: Effect.fn("AvalonActionCatalogue.prepareMail")(function* (
      input: typeof MailInput.Type,
      ctx: HostCtx,
    ) {
      const sql = yield* SqlClient.SqlClient;
      const [row] = yield* sql<{ state: string }>`SELECT state FROM avalon_connection_asks
        WHERE org_id = ${ctx.orgId} AND ask_id = ${input.connectionAskId}
          AND (json_extract(payload_json, '$.mailboxPerson') IS NOT NULL) = ${kind === "mail_read" ? 1 : 0}`;
      if (row?.state !== "open") return yield* refuse("That proposal isn't waiting any more.");
      const shared = yield* connectionAskForHolders(ctx.orgId, { askId: input.connectionAskId });
      const plan: MailPlan = {
        kind,
        connectionAskId: input.connectionAskId,
        ...(shared ? { connectionCall: true as const } : {}),
      };
      return { plan, ...mailShown(plan) };
    }),
    check: Effect.fn("AvalonActionCatalogue.checkMail")(function* (plan: MailPlan, ctx: TapCtx) {
      if (
        plan.kind !== "mail_read" &&
        !ctx.owner &&
        !(
          plan.connectionCall &&
          (yield* Handovers.holds(ctx.tap.orgId, ctx.tap.personId, "connections")) &&
          (yield* connectionAskForHolders(
            ctx.tap.orgId,
            { askId: plan.connectionAskId },
            ctx.tap.personId,
          ))
        )
      )
        return yield* notAllowed(REFUSAL_WORDS.confirmSend);
      const sql = yield* SqlClient.SqlClient;
      const [row] = yield* sql<{ state: string; reason: string | null }>`SELECT state, reason
        FROM avalon_connection_asks
        WHERE org_id = ${ctx.tap.orgId} AND ask_id = ${plan.connectionAskId}
          AND widget_id = ${ctx.tap.widget.widgetId}
          AND (${plan.kind !== "mail_read" ? 1 : 0} = 1 OR
            json_extract(payload_json, '$.mailboxPerson') = ${ctx.tap.personId})`;
      // A proposal that went stale under its card (a mailbox gone, a file void) sends nothing.
      if (row?.state !== "open") {
        if (plan.kind === "mail_read") return yield* stale("the mailbox read is no longer waiting");
        const why = row?.reason ?? "It isn't waiting to be sent any more.";
        return yield* new CardStale({
          why,
          outcome: {
            title: "Not sent",
            text: /nothing was sent/i.test(why) ? why : `${why} Nothing was sent.`,
          },
        });
      }
    }),
    run: Effect.fn("AvalonActionCatalogue.runMail")(function* (plan: MailPlan, ctx: TapCtx) {
      if (plan.kind === "mail_read") {
        const answered = yield* (yield* connectionsNow).answerAsk({
          orgId: ctx.tap.orgId,
          widgetId: ctx.tap.widget.widgetId,
          askId: plan.connectionAskId,
          personId: ctx.tap.personId,
          confirmed: true,
          via: "tap",
          now: ctx.tap.now,
        });
        return answered?._tag === "send"
          ? { title: "Allowed once", text: "Only this read was allowed." }
          : nothingDone("the mailbox is no longer available");
      }
      const checked = isMailTap(ctx.values) ? ctx.values.checkedSent : undefined;
      const ops = yield* Operations.resolve();
      const outcome = yield* ops
        .run(
          plan.kind === "mail_send" ? "mail.send" : "mail.cancel",
          {
            orgId: ctx.tap.orgId,
            actor: { kind: "person", personId: ctx.tap.personId },
            via: `card:${ctx.tap.widget.widgetId}`,
            chatId: ctx.tap.widget.chatId,
            tappedBy: ctx.tap.personId,
            opId: plan.connectionAskId,
          },
          {
            target: plan.connectionAskId,
            args: { connectionAskId: plan.connectionAskId, kind: plan.kind },
            allowPersonalMailbox: plan.connectionCall,
            writeRow: false,
            execute: () =>
              connectionsNow.pipe(
                Effect.flatMap((connections) =>
                  connections.answerAsk({
                    orgId: ctx.tap.orgId,
                    widgetId: ctx.tap.widget.widgetId,
                    askId: plan.connectionAskId,
                    personId: ctx.tap.personId,
                    confirmed: plan.kind === "mail_send",
                    via: "tap",
                    now: ctx.tap.now,
                    ...(checked === undefined ? {} : { checkedSent: checked }),
                  }),
                ),
              ),
          },
        )
        .pipe(Effect.catchIf(isAuthError, (error) => notAllowed(error.message)));
      const asked = outcome.value;
      if (asked === undefined)
        return yield* refuse("Avalon Flow couldn't find what this card sends.");
      // A refusal that writes (a void file, an account moved) stands: the card says it went stale.
      // One that comes back by itself asks nothing of the person: its card says so once it has.
      if (asked._tag === "stale")
        return {
          title: "Not sent",
          text:
            asked.outdated === undefined
              ? asked.reason
              : asked.reason.replace(MAKE_AGAIN, "").trimEnd(),
        };
      if (asked._tag === "declined") return { title: "Not sent", text: "Nothing was sent." };
      return { title: "Confirmed", text: "Avalon Flow is sending it now." };
    }),
  });
const mailSendEntry = mailEntry("mail.send", "mail_send");
const mailCancelEntry = mailEntry("mail.cancel", "mail_cancel");

const spaceActShown = (plan: SpaceActPlan) => ({ button: plan.button, line: plan.line });

const spaceActEntry = define({
  name: "space.act",
  kind: "space_act",
  protected: false,
  tapper: "turn_people",
  sealedBy: "agent",
  input: SpaceActInput,
  shown: spaceActShown,
  prepare: Effect.fn("AvalonActionCatalogue.prepareSpaceAct")(function* (
    input: SpaceActInput,
    ctx: AgentCtx,
  ) {
    const readers = [...new Set([...ctx.turn.drawn.people, ...ctx.turn.teammates])];
    if (readers.length > 1)
      return yield* notAllowed(
        "Others read this chat, and this is the asker's alone. Call avalon_take_private, then say here only: I'll do this with you privately, not everyone here can see it.",
      );
    const asker = ctx.turn.drawn.askers[0] ?? ctx.turn.drawn.people[0];
    if (asker === undefined)
      return yield* notAllowed(
        "I read and change Spaces for one person at a time. Ask me yourself.",
      );
    const askerId = AvalonPersonId.make(asker);
    const { orgId } = ctx.lead;
    const owner = yield* ownerLevel(orgId, askerId);
    const store = yield* resolveSpaceStore;
    const who = yield* store.who(orgId, { id: askerId, owner });
    const company = yield* store.company(orgId);
    const given = yield* filesGiven(
      ctx.lead.orgId,
      ctx.lead,
      store,
      who,
      company.c,
      input.commands,
    );
    const { commands } = yield* commandsOf(store, orgId, who, company, given.commands);
    const chat = yield* turnChat(ctx.lead);
    const prepared = yield* prepareActCard({
      orgId,
      askerId,
      owner,
      draw: ctx.turn.drawn,
      commands,
      files: given.files,
      ownChat: chat !== undefined && (yield* isOwnChat(orgId, chat.chatId)),
    });
    return {
      plan: prepared.plan,
      button: prepared.button,
      line: prepared.line,
      show: prepared.show,
    };
  }),
  check: Effect.fn("AvalonActionCatalogue.checkSpaceAct")(function* (
    plan: SpaceActPlan,
    ctx: TapCtx,
  ) {
    const verdict = yield* checkActPlan(
      { orgId: ctx.tap.orgId, personId: ctx.tap.personId, owner: ctx.owner },
      plan,
    );
    if (!verdict.ok) {
      return yield* new CardStale({
        why: verdict.why,
        outcome: { title: NOTHING_DONE, text: verdict.text },
      });
    }
    const why = yield* drawsHold(ctx.tap.orgId, ctx.draws);
    if (why !== undefined) return yield* stale(why);
  }),
  run: Effect.fn("AvalonActionCatalogue.runSpaceAct")(function* (plan: SpaceActPlan, ctx: TapCtx) {
    const done = yield* runActPlan(
      {
        orgId: ctx.tap.orgId,
        personId: ctx.tap.personId,
        widgetId: ctx.tap.widget.widgetId,
        owner: ctx.owner,
      },
      plan,
    );
    return done.stale ? markStalePlan(done.outcome) : done.outcome;
  }),
});

const SpaceBuildInput = Schema.Struct({
  space: Schema.String,
  places: Schema.Array(Schema.String),
  button: Schema.String,
});
const spaceBuildEntry = define({
  name: "space.build",
  kind: "space_build",
  protected: true,
  tapper: "owner_level",
  sealedBy: "agent",
  input: SpaceBuildInput,
  shown: (plan: SpaceBuildPlan) => ({ button: plan.button, line: plan.line }),
  prepare: Effect.fn("AvalonActionCatalogue.prepareSpaceBuild")(function* (
    input: typeof SpaceBuildInput.Type,
    ctx: AgentCtx,
  ) {
    const { orgId, agentId } = ctx.lead;
    const store = yield* resolveSpaceStore;
    const company = yield* store.company(orgId);
    const name = outlinesFor(company).find((one) => one.space === input.space)?.name;
    const whole = input.places.find(
      (place) => name !== undefined && company.c.kinds[place.replace(/^kinds\./, "")] !== undefined,
    );
    if (whole !== undefined)
      return yield* refuse(`${whole} is already there: name the new part of it.`);
    const words = askedBuildWords(company.c, input.places);
    const agent = yield* agentDisplayName(orgId, agentId);
    const line = cutText(
      `${agent} drafts only this${name === undefined ? "" : ` in ${name}`}: ${words}. You publish it on the next card.`,
      200,
    );
    const plan: SpaceBuildPlan = {
      kind: "space_build",
      ...input,
      line,
      draw: ctx.turn.drawn,
    };
    return { plan, button: input.button, line };
  }),
  check: Effect.fn("AvalonActionCatalogue.checkSpaceBuild")(function* (
    plan: SpaceBuildPlan,
    ctx: TapCtx,
  ) {
    if (!ctx.owner) return yield* notAllowed("Only an owner can have a Space changed.");
    const [lead] = ctx.draws;
    const why = yield* drawsHold(ctx.tap.orgId, ctx.draws);
    if (why !== undefined || lead?.agentId !== plan.draw.agentId)
      return yield* stale(why ?? "another agent asked for it");
  }),
  run: Effect.fn("AvalonActionCatalogue.runSpaceBuild")(function* (
    plan: SpaceBuildPlan,
    ctx: TapCtx,
  ) {
    const agent = yield* agentDisplayName(ctx.tap.orgId, plan.draw.agentId);
    return {
      title: "You said yes",
      text: `${agent} is drafting it. Nothing changes until you tap Update on the next card.`,
    } satisfies AvalonChoiceOutcome;
  }),
});

const ENTRIES = [
  ...AVALON_CARD_ENTRIES,
  mailEntry("mail.read", "mail_read"),
  mailSendEntry,
  mailCancelEntry,
  spaceActEntry,
  spaceBuildEntry,
] as const;

type Entry = (typeof ENTRIES)[number];
type Parts<T> =
  T extends CatalogueEntry<
    infer _I,
    infer _P,
    infer EP,
    infer RP,
    infer EC,
    infer RC,
    infer ER,
    infer RR
  >
    ? {
        readonly EP: EP;
        readonly RP: RP;
        readonly EC: EC;
        readonly RC: RC;
        readonly ER: ER;
        readonly RR: RR;
      }
    : never;
type Of<K extends "EP" | "RP" | "EC" | "RC" | "ER" | "RR"> = Parts<Entry>[K];
type AnyEntry = CatalogueEntry<
  unknown,
  CardPlan,
  Of<"EP">,
  Of<"RP">,
  Of<"EC">,
  Of<"RC">,
  Of<"ER">,
  Of<"RR">
>;

/** Every action a button can do, by name: exactly the names of `ASK_ACTIONS`, each once. */
export const CATALOGUE: ReadonlyMap<ActionName, AnyEntry> = (() => {
  const byName = new Map<ActionName, AnyEntry>();
  for (const entry of ENTRIES) {
    if (byName.has(entry.name)) throw new Error(`Catalogue entry ${entry.name} is defined twice.`);
    byName.set(entry.name, entry);
  }
  const missing = Object.keys(ASK_ACTIONS).filter((name) => !byName.has(name as ActionName));
  if (missing.length > 0) throw new Error(`The catalogue has no entry for ${missing.join(", ")}.`);
  return byName;
})();

const DECODE_INPUT = new Map(
  ENTRIES.map((entry) => [entry.name, Schema.decodeUnknownOption(entry.input)] as const),
);
const DECODE_TAP = new Map(
  ENTRIES.flatMap((entry: AnyEntry) =>
    entry.tapInput === undefined
      ? []
      : [[entry.name, Schema.decodeUnknownOption(entry.tapInput)] as const],
  ),
);

const BY_KIND: ReadonlyMap<string, AnyEntry> = new Map(
  [...CATALOGUE.values()].map((entry) => [entry.kind, entry]),
);

/** The entry that runs a sealed plan, or undefined for a plan the catalogue doesn't hold. */
export const entryFor = (plan: Pick<CardPlan, "kind">) => BY_KIND.get(plan.kind);

/**
 * Prepares an action by its name, as the one who seals it: its input is checked by the entry's
 * own schema, and an entry sealed only by Avalon is never prepared by an agent's turn.
 */
export const prepare = Effect.fn("AvalonActionCatalogue.prepare")(function* (
  name: ActionName,
  input: unknown,
  ctx: PrepareCtx,
) {
  const entry = CATALOGUE.get(name);
  if (entry === undefined || entry.sealedBy !== ctx.by)
    return yield* refuse("This action can't be offered from here.");
  const decoded = DECODE_INPUT.get(name)!(input);
  if (decoded._tag === "None") return yield* refuse("That action's details don't fit it.");
  return yield* entry.prepare(decoded.value, ctx);
});

/**
 * A person's tap on a sealed plan: its check, then its run, once, in the tap's transaction. A
 * record changed since closes the card with what was not done; a tapper who may not refuses.
 */
export const runTap = Effect.fn("AvalonActionCatalogue.runTap")(function* (
  entry: AnyEntry,
  plan: CardPlan,
  ctx: TapCtx,
) {
  const decodeTap = DECODE_TAP.get(entry.name);
  if (decodeTap !== undefined) {
    const values = decodeTap(ctx.values);
    if (values._tag === "None") return yield* refuse("Tap it again on the card.");
    ctx = { ...ctx, values: values.value };
  }
  const refused = yield* entry
    .check(plan, ctx)
    .pipe(
      Effect.as(undefined),
      Effect.catchTags({ AvalonCardStale: (one: CardStale) => Effect.succeed(one) }),
    );
  if (refused === undefined) return yield* entry.run(plan, ctx);
  // A stale refusal is stale in its entry's own words too: an ask ends as stale, never answered.
  return refused.outcome === undefined ? nothingDone(refused.why) : markStalePlan(refused.outcome);
});
