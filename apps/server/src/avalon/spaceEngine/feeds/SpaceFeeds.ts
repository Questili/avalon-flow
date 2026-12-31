import {
  AvalonAgentId,
  AvalonChatError,
  AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { formatAvalonMoney } from "@t3tools/contracts/avalonCurrency";
import type {
  AvalonEngineFeed,
  AvalonEngineFeedItem,
  AvalonEngineFeedItemInput,
  AvalonEngineFeedItemsInput,
  AvalonEngineFeedPlan,
  AvalonEngineFeedProblem,
  AvalonEngineFeedSample,
  AvalonEngineFeedSaveInput,
  AvalonEngineFeedsInput,
  AvalonEngineOwnLines,
  AvalonEngineOwnLinesAdded,
  AvalonEngineOwnLinesAddInput,
  AvalonEngineOwnLinesInput,
  AvalonEngineFeedTry,
  AvalonEngineFeedTryInput,
  AvalonEngineFeedTurnInput,
  AvalonEngineStatementTable,
  AvalonEngineStatementTableInput,
  AvalonEngineOwnFollow,
  AvalonEngineOwnFollowStopInput,
} from "@t3tools/contracts/avalonEngineFeeds";
import { avalonDayName, formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Function from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";

import * as Scheduler from "../../../scheduling/Scheduler.ts";
import { mailKeyOf } from "../../arrivals/ArrivalStore.ts";
import { tell, tellOwners, type News } from "../../bell/bell.ts";
import { subscribedFields } from "../../bills/spaceTarget.ts";
import type { PersonIdentity } from "../../chat/AvalonIdentity.ts";
import { AvalonChatService } from "../../chat/AvalonChatServiceKey.ts";
import { AvalonConnections } from "../../connections/ConnectionsService.ts";
import type { MailMessage } from "../../connections/MailProvider.ts";
import { mailProviderOf } from "../../connections/mailProviders.ts";
import { looksLikeSignInMail } from "../../connections/mailSecretGuard.ts";
import {
  billingSenderOf,
  isCandidateBillFile,
  normalizeAddress,
} from "../../connections/MailSignals.ts";
import { personConnections } from "../../connections/ConnectionRows.ts";
import { cappedBackoffMs, DAY_MS, HOUR_MS, MINUTE_MS } from "../../durations.ts";
import { outsideSource } from "../../lead/OutsideContent.ts";
import { AvalonBudget } from "../../lead/AvalonBudget.ts";
import { isOrgPaused } from "../../lead/orgState.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../../lead/orgLeads.ts";
import { capText, cutLine, cutText } from "../../text.ts";
import { sealWhichAdd, type SpaceWhichPlan } from "../../widgets/cardPlans.ts";
import { homeCurrency, textLocale } from "../../work/companyProfile.ts";
import { fold } from "../../work/nameMatch.ts";
import { currencyDigits, timeIn } from "../../work/money.ts";
import { ownerZone, startOfDay } from "../../work/recordRows.ts";
import { OlderRates, readyFor } from "../../work/referenceRates.ts";
import { awakeSources } from "../asleep.ts";
import { outlinesFor } from "../service/compose.ts";
import { rightsOf } from "../service/rights.ts";
import { type SpaceAsker, SpaceEngine } from "../service/SpaceEngine.ts";
import { kindWords, labelOf as wordLabel } from "../service/words.ts";
import { transferFields } from "../transfer/columns.ts";
import { bestTab } from "../transfer/fit.ts";
import { planImport } from "../transfer/importPlan.ts";
import type { Cmd, Company } from "../types.ts";
import {
  ASK_AGAIN_MS,
  CALL_MS,
  makeGapCollector,
  makeQuietMailboxes,
  makeSenderSearch,
} from "./collectMail.ts";
import { makeMailShapes } from "./mailShapes.ts";
import { type FeedMail, type Found, readField } from "./readMail.ts";
import { AHEAD, type AheadFeed, aheadOver, decodeWas, encodeWas, putBack } from "./aheadOver.ts";
import { amountIn, amountsPrinted, saysRefund } from "./amounts.ts";
import {
  AI_FULL,
  ATTACHED,
  CRASHED,
  dayFull,
  DOUBTS,
  MAIL_GONE,
  MAILBOX_UNREAD,
  NO_READER,
  OWN_READS_A_DAY,
  PASSED_OVER,
  READS_A_DAY,
  SAME_MAIL,
  SAME_RECORD,
  SIGN_IN,
  UNSURE,
} from "./mailReasons.ts";
import {
  type Charge,
  CHECK_WITH_OWNER,
  forgetPairs,
  isStatementFeed,
  NOT_HERE,
  openTo,
  OWN_RECORD,
  doubtOfPaid,
  ownAsk,
  ownMeant,
  ownPlan,
  ownProblem,
  type OwnTarget,
  ownReply,
  ownTargetIn,
  paidUnsaid,
  pairWith,
  sameCharge,
  sayShop,
  shopKey,
  shopSaid,
  shopsFollowed,
  shopsSaid,
  syncOwnFeedItems,
  TAKEN_OUT,
  tookOut,
  unfollowShop,
  OWN_ROAD,
  OWN_STAMP,
  VOIDED,
  withPayer,
} from "./ownCharges.ts";
import {
  makeOwnPlan,
  type OwnPlanAsked,
  type OwnPlanTap,
  type PlanProposal,
  type PlanTaken,
} from "./ownPlan.ts";
import { makeOwnStatement } from "./ownStatement.ts";
import { makeLineReader } from "./readLines.ts";
import {
  DAY_ORDER,
  type MailMeaningReply,
  makeMailReader,
  meantFields,
  placesOf,
  orderIn,
} from "./readMeaning.ts";
import {
  decodePlan,
  decodeSame,
  encodePlan,
  encodeSame,
  ensureFeedTables,
  markOf,
  type StoredFeed,
  type StoredItem,
} from "./schema.ts";
import { readStatementTable } from "./statementTable.ts";
import {
  DAYS as SUBSCRIPTION_DAYS,
  makeSubscriptionOf,
  type Subscribed,
} from "./subscriptionOf.ts";
import { otherNumber, recordsCalled, recordsThatFit, typedFacts } from "./which.ts";
import { isChatError, settledAs } from "../settled.ts";

type People = ReadonlyArray<PersonIdentity>;
type Answer<A> = Effect.Effect<A, AvalonChatError>;
type Feed = Omit<StoredFeed, "planJson"> & {
  readonly plan: AvalonEngineFeedPlan;
  readonly mark: string;
};

const PAGE = 50;
const SAMPLES = 3;
/** Mail read in one pass; the rest is taken on the next, seconds later. By meaning each takes a model. */
const PASS = 20;
const MEANT_PASS = 5;
/** One's own mail is a few hundred at once when they ask for old ones: so many together, for so long. */
const OWN_PASS = 20;
const AT_ONCE = 4;
const OWN_PASS_MS = 20_000;
/** The newest mails an agent's plan is tried on before anyone is asked about it. */
const PROPOSED = 6;

const ownersOnly = new AvalonChatError({
  reason: "not_allowed",
  message: "Only an owner can choose what mail becomes.",
});
const notFound = new AvalonChatError({ reason: "not_found", message: "This isn't here any more." });
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "This didn't finish. Try again.",
});
const NO_MAILBOXES = { billSearch: () => Effect.fail(unavailable) };
const settled = settledAs("Space feed failed");
const mostReads = ({ person }: Pick<Feed, "person">) =>
  person === null ? READS_A_DAY : OWN_READS_A_DAY;
const FULL = [AI_FULL, dayFull(READS_A_DAY), dayFull(OWN_READS_A_DAY)];
/** Several subscriptions at one shop, or a new price: its person says which. */
const WHICH = "Which subscription is this for?";
const ALREADY_PAID = "It is already there, as a payment of this subscription.";
const NO_AMOUNT = "It gives no amount.";
const unsaidOf = (title: string) => `${NO_AMOUNT} Your subscription “${capText(title, 60)}”`;
const dayOf = (at: number) => Math.floor(at / DAY_MS);
/** Companies whose mail is read at once, so one that waits on a model holds up no other. */
const COMPANIES = 8;
const MAILBOXES = 8;
/** Said where the mail is set up, for as long as it is so. Only an owner can do something about it. */
const MAIL_WAITS =
  "No AI model can read its mail right now. The mail waits, and is read once one works.";
const noModel = ({ person }: Pick<Feed, "person">) =>
  person === null ? `${MAIL_WAITS} Check Settings, AI accounts.` : MAIL_WAITS;
const ASK_AGAIN = {
  out: "It looks like one you took out. Add it again?",
  void: "It looks like one that was voided. Add it again?",
} as const;
const isAskAgain = (why: string | null) => why === ASK_AGAIN.out || why === ASK_AGAIN.void;
/** An agent asks again every few seconds while it reads. Past this the mail is listed afresh. */
const AHEAD_LASTS_MS = 30 * MINUTE_MS;
const hasBillFile = ({ c }: Company, kind: string, { body, subject }: MailMessage) =>
  c.kinds[kind]?.d.takes?.bills &&
  body?.attachments.some(({ name, type, inline, link, bytes }) => {
    if (inline || link || bytes === null || bytes <= 0) return false;
    return isCandidateBillFile(name, type, { automated: false, subject });
  });
type Meant = ReadonlyMap<string, Found>;
const NOTHING_MEANT: Meant = new Map();
/** How far back again each search of a person's own mailbox looks. */
const OWN_OVERLAP_MS = HOUR_MS;
/** How far back the newest mail to try a plan on may be: past a yearly renewal. */
const OWN_NEWEST_MS = 400 * DAY_MS;
const NO_ANSWERS: ReadonlyMap<string, "yes" | "no"> = new Map();
const NOT_OWNER = "The person who turned it on is no longer an owner.";
/** How long someone may be without access before what was kept of their own mail is deleted. */
const LOST_MS = 30 * DAY_MS;
/** A mail service that says it is asked too often. */
const SLOW_DOWN = /\((?:HTTP )?(?:429|503)\)/u;
const SIGN_IN_AGAIN =
  "Sign in to your mailbox again, under Settings, Connections. Then its mail is read.";
const MAILBOX_PAUSED =
  "Your mailbox is paused, under Settings, Connections. Turned on, its mail is read.";
const MAILBOX_SILENT =
  "Your mail service isn't answering, so new mail isn't read yet. It is asked again every few minutes.";
const noMailbox = "Connect your own mailbox first, under Settings, Connections.";
/** An older build lists feeds by Space alone, so a person's own is kept where it never looks. */
const kept = (space: string, person: string | null) => (person === null ? space : `own:${space}`);
type Weighed = {
  readonly values: Readonly<Record<string, string>>;
  readonly problems: ReadonlyArray<AvalonEngineFeedProblem>;
  readonly commands: ReadonlyArray<Cmd>;
  /** Records already there that it looks like. */
  readonly same: ReadonlyArray<string>;
  /** Those a link names alike, when it names more than one. */
  readonly among?: ReadonlyArray<string> | undefined;
};

const NOTHING_READ: Weighed = { values: {}, problems: [], commands: [], same: [] };

/** What a card turns on: a plan, in place of the one it was written over, if any. */
export type SealedFeed = {
  /** The Space's version the mail was tried on. */
  readonly version: number;
  readonly plan: AvalonEngineFeedPlan;
  readonly over: {
    readonly feedId: string;
    readonly mark: string;
    readonly state: string;
  } | null;
  /** Whose own mailbox it reads: only their tap turns it on. */
  readonly own?: string | undefined;
};
type FeedProposal = {
  readonly _tag: "ask";
  readonly question: string;
  /** In the app's words and the Space's, never the mail's own. */
  readonly detail: string;
  readonly sealed: SealedFeed;
};
/** What the plan made of each mail, in the mail's words: whoever hears it has read outside text. */
type FeedUnread = {
  readonly _tag: "unread";
  readonly mails: ReadonlyArray<{
    readonly received: string;
    readonly subject: string;
    readonly values: Readonly<Record<string, string>>;
    readonly problems: ReadonlyArray<string>;
  }>;
  readonly outside: ReadonlyArray<string>;
};

export class SpaceFeeds extends Context.Service<
  SpaceFeeds,
  {
    readonly list: (
      people: People,
      input: AvalonEngineFeedsInput,
    ) => Answer<{
      readonly feeds: ReadonlyArray<AvalonEngineFeed>;
      readonly senders: ReadonlyArray<string>;
      /** Asked for one person: the shops they said yes to for their subscriptions. */
      readonly follows?: ReadonlyArray<AvalonEngineOwnFollow>;
      readonly mailbox?: boolean;
      readonly statement?: AvalonEngineFeed | null;
      readonly refused?: string;
    }>;
    /** Reads the sender's newest mail by this plan and says what each would become. Saves nothing. */
    readonly tryOut: (
      people: People,
      input: AvalonEngineFeedTryInput,
    ) => Answer<AvalonEngineFeedTry>;
    /** A changed plan waits for an owner to turn it on again; its mail keeps waiting meanwhile. */
    readonly save: (people: People, input: AvalonEngineFeedSaveInput) => Answer<AvalonEngineFeed>;
    readonly turn: (people: People, input: AvalonEngineFeedTurnInput) => Answer<AvalonEngineFeed>;
    readonly items: (
      people: People,
      input: AvalonEngineFeedItemsInput,
    ) => Answer<{ readonly items: ReadonlyArray<AvalonEngineFeedItem>; readonly next?: string }>;
    readonly item: (
      people: People,
      input: AvalonEngineFeedItemInput,
    ) => Answer<AvalonEngineFeedItem>;
    /** Tries an agent's plan on the newest mail. Only one that reads it comes with a card to ask by. */
    readonly propose: (
      people: People,
      input: AvalonEngineFeedTryInput,
    ) => Answer<FeedProposal | FeedUnread>;
    /** An owner's tap on that card: turns on this plan, unless how that mail is read changed since. */
    readonly take: (
      people: People,
      input: { readonly orgId: AvalonOrgId } & SealedFeed,
    ) => Answer<AvalonEngineFeed>;
    /** Every subscription a person pays for as one card, once their old mail was read for it. */
    readonly proposePlan: (
      people: People,
      input: { readonly orgId: AvalonOrgId } & OwnPlanAsked,
    ) => Answer<PlanProposal>;
    /** Their tap on it: the lines they kept, all or nothing. */
    readonly takePlan: (
      people: People,
      input: { readonly orgId: AvalonOrgId } & OwnPlanTap,
    ) => Answer<PlanTaken>;
    /** Takes back a person's yes to one shop's subscription receipts. */
    readonly ownFollowStop: (
      people: People,
      input: AvalonEngineOwnFollowStopInput,
    ) => Answer<{ readonly follows: ReadonlyArray<AvalonEngineOwnFollow> }>;
    readonly statementTable: (
      people: People,
      input: AvalonEngineStatementTableInput,
    ) => Answer<AvalonEngineStatementTable>;
    /** A person's own statement as lines to pick from. Nothing of it is kept. */
    readonly ownLines: (
      people: People,
      input: AvalonEngineOwnLinesInput,
    ) => Answer<AvalonEngineOwnLines>;
    readonly ownLinesAdd: (
      people: People,
      input: AvalonEngineOwnLinesAddInput,
    ) => Answer<AvalonEngineOwnLinesAdded>;
    readonly tick: () => Effect.Effect<void>;
  }
>()("t3/avalon/spaceEngine/feeds/SpaceFeeds") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const engine = yield* SpaceEngine;
  const connections = yield* Effect.serviceOption(AvalonConnections);
  const chat = yield* Effect.serviceOption(AvalonChatService);
  const scheduler = yield* Effect.serviceOption(Scheduler.Scheduler);
  // Both from here: whoever calls has neither, and without the second no older rate is fetched.
  const olderRates = yield* OlderRates;
  const withSql = Function.flow(
    Effect.provideService(SqlClient.SqlClient, sql),
    Effect.provideService(OlderRates, olderRates),
  );
  const readMeaning = yield* makeMailReader;
  const readLines = yield* makeLineReader;
  const mailboxes = Option.getOrElse(connections, () => NO_MAILBOXES);
  const quiet = makeQuietMailboxes();
  const search = makeSenderSearch(mailboxes, quiet);
  const collectGaps = yield* makeGapCollector(mailboxes, quiet);
  const budget = yield* Effect.serviceOption(AvalonBudget);
  yield* ensureFeedTables();
  const shapes = yield* makeMailShapes;
  // An older build knows only an owner's rules, and stops a teammate's own with their reason.
  yield* sql`UPDATE avalon_engine_feeds SET state = 'on', why = NULL
    WHERE person_id IS NOT NULL AND state = 'paused' AND why = ${NOT_OWNER}`;

  /** When each person's own feed is next looked at, and how far each of its mailboxes was read. */
  const ownNext = new Map<string, number>();
  const ownRead = new Map<string, Map<string, number>>();

  const owner = Effect.fn("SpaceFeeds.owner")(function* (people: People, orgId: AvalonOrgId) {
    const asker = yield* engine.asker(people, orgId);
    if (!asker.who.owner) return yield* ownersOnly;
    return asker;
  });

  /** Feeds whose mail is read: those that are on, and those read ahead for a card. */
  const isRead = sql.literal(
    "(f.state = 'on' OR (f.state = 'proposed' AND f.ahead_to IS NOT NULL))",
  );
  const load = Effect.fn("SpaceFeeds.load")(function* (
    orgId: AvalonOrgId,
    which:
      | { readonly feedId: string }
      | { readonly space: string; readonly person: string | null }
      | "live",
  ) {
    const rows = yield* sql<StoredFeed>`SELECT f.feed_id AS "feedId", f.plan_json AS "planJson",
        f.state, f.why, f.on_by AS "onBy", p.display_name AS "onByName", f.since,
        f.updated_at AS "updatedAt", f.person_id AS person, f.read_to AS "readTo",
        f.back_to AS "backTo", f.ahead_to AS "aheadTo"
      FROM avalon_engine_feeds f
      LEFT JOIN avalon_people p ON p.org_id = f.org_id AND p.person_id = f.on_by
      WHERE f.org_id = ${orgId} AND ${
        which === "live"
          ? isRead
          : "feedId" in which
            ? sql`f.feed_id = ${which.feedId}`
            : sql`f.space = ${kept(which.space, which.person)} AND f.person_id IS ${which.person}
                AND f.state <> 'removed'`
      } ORDER BY f.created_at, f.feed_id`;
    return yield* Effect.forEach(rows, ({ planJson, ...row }) =>
      Effect.map(decodePlan(planJson), (plan): Feed => ({ ...row, plan, mark: markOf(planJson) })),
    );
  });
  const loadOne = Effect.fn("SpaceFeeds.loadOne")(function* (orgId: AvalonOrgId, feedId: string) {
    const [feed] = yield* load(orgId, { feedId });
    if (feed === undefined || feed.state === "removed") return yield* notFound;
    return feed;
  });
  /** The feed for whoever runs it: an owner the company's, and each person alone their own. */
  const mine = Effect.fn("SpaceFeeds.mine")(function* (
    people: People,
    orgId: AvalonOrgId,
    feedId: string,
  ) {
    const asker = yield* engine.asker(people, orgId);
    const feed = yield* loadOne(orgId, feedId);
    // Whatever isn't theirs looks unknown: someone else's own to an owner, the company's to a teammate.
    if (feed.person === null ? !asker.who.owner : feed.person !== asker.person.personId)
      return yield* notFound;
    return { asker, feed };
  });
  /** Their own mailboxes that can be read now, and whether they have any at all. */
  const ownBoxes = Effect.fn("SpaceFeeds.ownBoxes")(function* (orgId: AvalonOrgId, person: string) {
    const all = (yield* personConnections(orgId, person)).filter(
      (row) => mailProviderOf(row) !== undefined,
    );
    return {
      all,
      any: all.length > 0,
      open: all.filter((row) => row.state === "active" && row.pausedAt === null),
    };
  });
  /** Whether the old mail they asked for was all found: a mailbox read past that day was. */
  const isListed = ({ backTo, readTo }: Pick<Feed, "backTo" | "readTo">) =>
    backTo === null || (readTo !== null && readTo > backTo + OWN_OVERLAP_MS);
  /** How far the old mail they asked for is. */
  const readBack = Effect.fn("SpaceFeeds.readBack")(function* (
    orgId: AvalonOrgId,
    { feedId, backTo, readTo }: Feed,
  ) {
    if (backTo === null) return {};
    const [row] = yield* sql<{ all: number; left: number }>`SELECT COUNT(*) AS "all",
        COALESCE(SUM(state = 'waiting'), 0) AS "left" FROM avalon_engine_feed_items
      WHERE org_id = ${orgId} AND feed_id = ${feedId} AND received_at >= ${backTo}`;
    const { all, left } = row ?? { all: 0, left: 0 };
    return {
      back: {
        from: timeIn(backTo, yield* ownerZone(orgId)).slice(0, 10),
        found: all,
        done: all - left,
        ...(isListed({ backTo, readTo }) ? {} : { listing: true as const }),
      },
    };
  });
  const wire = Effect.fn("SpaceFeeds.wire")(function* (orgId: AvalonOrgId, feed: Feed) {
    const counts = new Map(
      (yield* sql<{ state: string; n: number }>`SELECT state, COUNT(*) AS n
        FROM avalon_engine_feed_items WHERE org_id = ${orgId} AND feed_id = ${feed.feedId}
        GROUP BY state`).map((row) => [row.state, row.n]),
    );
    return {
      feedId: feed.feedId,
      plan: feed.plan,
      mark: feed.mark,
      state: feed.state,
      why: feed.why,
      onBy:
        feed.onBy === null
          ? null
          : { id: AvalonPersonId.make(feed.onBy), name: feed.onByName ?? "Someone" },
      waiting: counts.get("waiting") ?? 0,
      held: counts.get("held") ?? 0,
      made: counts.get("made") ?? 0,
      updatedAt: feed.updatedAt,
      ...(feed.person === null ? {} : { own: true as const }),
      ...(yield* readBack(orgId, feed)),
    } satisfies AvalonEngineFeed;
  });

  /** Records already there that these would be the same as, by the Space's own rule. */
  const alike = Effect.fn("SpaceFeeds.alike")(function* (
    asker: SpaceAsker,
    commands: ReadonlyArray<Cmd>,
  ) {
    const outcome = yield* asker.store.act(asker.org, asker.who, {
      requestId: "feed-look",
      via: "feed-look",
      commands,
      dry: true,
    });
    return "ask" in outcome ? outcome.ask : [];
  });

  /** What the plan asks of the Space as it is now, and what no mail could put right. */
  const planAgainst = (asker: SpaceAsker, company: Company, plan: AvalonEngineFeedPlan) => {
    const outline = outlinesFor(company).find((space) => space.space === plan.space);
    if (outline === undefined || !outline.kinds.includes(plan.kind))
      return {
        fields: [],
        problems: [{ say: "This Space no longer has the kind of record this mail becomes." }],
      };
    const fields = transferFields(company.c, rightsOf(company.c, asker.who), plan.kind);
    const known = new Map<string, (typeof fields)[number]>(fields.map((one) => [one.name, one]));
    const problems: Array<AvalonEngineFeedProblem> = [];
    const filled = new Set<string>();
    for (const field of [...plan.fields.map((one) => one.field), ...(plan.meant ?? [])]) {
      if (!known.has(field))
        problems.push({ field, say: `This kind of record no longer has “${field}”.` });
      else if (filled.has(field))
        problems.push({ field, label: known.get(field)!.label, say: "This is filled twice." });
      filled.add(field);
    }
    for (const field of fields)
      // Which record it belongs to is asked, mail by mail, when nothing says where to read it.
      if (field.need && !field.hasStart && !filled.has(field.name) && field.kind !== "link")
        problems.push({
          field: field.name,
          label: field.label,
          say: `${field.label} has to be filled. Say where it is read from.`,
        });
    return { fields, problems };
  };

  /** What a record of the plan's kind is called, in the middle of a sentence. */
  const oneOf = (c: Company["c"], kind: string) =>
    kindWords(kind, c.kinds[kind]!.d as { words?: unknown }).one.toLowerCase();

  /** A record called a refund, or read with a word for one ("How: Refund"), keeps its amount as printed. */
  const namesRefunds = (asker: SpaceAsker, { c }: Company, plan: AvalonEngineFeedPlan) => {
    const read = [...plan.fields.map((one) => one.field), ...(plan.meant ?? [])];
    return [
      oneOf(c, plan.kind),
      ...transferFields(c, rightsOf(c, asker.who), plan.kind)
        .filter(({ name }) => read.includes(name))
        .flatMap(({ label, choices = [] }) => [label, ...choices.map((one) => one.label)]),
    ].some(saysRefund);
  };

  /** Starts as the moment it is added, which for a mail is when it came. No model is asked. */
  const isWhenItCame = (c: Company["c"], kind: string, name: string) =>
    c.kinds[kind]?.fields[name]?.start?.op === "now";
  /** What a model is asked of a mail for the fields read by meaning, or undefined with none. */
  const meaningAsk = (
    asker: SpaceAsker,
    company: Company,
    { kind, meant = [] }: AvalonEngineFeedPlan,
    mail: FeedMail,
    isOwn = false,
  ) => {
    const { c } = company;
    const fields = transferFields(c, rightsOf(c, asker.who), kind)
      .filter(({ name }) => meant.includes(name) && !isWhenItCame(c, kind, name))
      .map((field) => ({
        ...field,
        signed: c.kinds[kind]!.fields[field.name]?.d.signed,
        of: field.linkKind === undefined ? undefined : oneOf(c, field.linkKind),
      }));
    const target = isOwn ? ownTargetIn(company) : undefined;
    if (target !== undefined) return { record: OWN_RECORD, fields: ownAsk(target, fields), mail };
    return fields.length === 0 ? undefined : { record: oneOf(c, kind), fields, mail };
  };
  /** What the reader said, held to the mail's own words. */
  const meantBy = Effect.fn("SpaceFeeds.meantBy")(function* (
    asker: SpaceAsker,
    company: Company,
    plan: AvalonEngineFeedPlan,
    mail: FeedMail,
    reply: MailMeaningReply | undefined,
    isOwn = false,
  ) {
    const ask = meaningAsk(asker, company, plan, mail, isOwn);
    if (ask === undefined || reply?.kind !== "record") return NOTHING_MEANT;
    const meant = meantFields(ask, reply.fields, plan, {
      bank: company.c.kinds[plan.kind]?.d.takes?.mail_read?.lone_amount !== undefined,
      home: yield* homeCurrency(asker.orgId),
      zone: yield* ownerZone(asker.orgId),
      own: isOwn,
      refunds: namesRefunds(asker, company, plan),
    });
    const target = isOwn ? ownTargetIn(company) : undefined;
    return target === undefined ? meant : ownMeant(target, mail, meant);
  });
  const noneIn = (company: Company, plan: AvalonEngineFeedPlan) =>
    `The reader found no ${oneOf(company.c, plan.kind)} in it.`;

  /** What one mail becomes by the plan: the record to add, or everything that stops it. */
  const weigh = Effect.fn("SpaceFeeds.weigh")(function* (
    asker: SpaceAsker,
    plan: AvalonEngineFeedPlan,
    mail: FeedMail,
    meant: Meant,
    lenient: boolean,
    /** A record someone, or the app for them, says it belongs to, whatever the mail reads. */
    chosen?: { readonly field: string; readonly id: string },
  ) {
    const problems: Array<AvalonEngineFeedProblem> = [];
    const values: Record<string, string> = {};
    const cells: Array<readonly [string, string]> = [];
    const missed = new Set<string>();
    if (chosen !== undefined) cells.push([chosen.field, chosen.id]);
    const company = yield* asker.store.company(asker.org);
    const { c } = company;
    const all = transferFields(c, rightsOf(c, asker.who), plan.kind);
    const keepsAmount = namesRefunds(asker, company, plan);
    const lone = c.kinds[plan.kind]?.d.takes?.mail_read?.lone_amount;
    for (const { field, read } of plan.fields) {
      if (field === chosen?.field) continue;
      let found = readField(mail, read);
      if (
        read._tag === "from" &&
        "value" in found &&
        all.some((one) => one.name === field && one.kind === "money")
      ) {
        const text = mail[read.part];
        const { value, at } = found;
        // The rule says which one: the same figure elsewhere in the mail is no second answer.
        const places = placesOf(text, value, "amount");
        found = amountIn(
          text,
          at === undefined ? places : places.filter(({ index }) => index === at),
          plan.currency ?? asker.home ?? "",
          { source: field === lone ? "bank" : "file", decimalMark: plan.decimalMark },
          lone === undefined && !keepsAmount ? mail.subject : undefined,
        );
      }
      if ("say" in found) {
        missed.add(field);
        if (!lenient) problems.push({ field, say: found.say });
      }
      const value = "say" in found ? "" : found.value;
      values[field] = value;
      cells.push([field, value]);
    }
    const labels = new Map<string, string>(all.map((one) => [one.name, one.label]));
    const labelled = () =>
      problems.map((problem) =>
        problem.field === undefined || problem.label !== undefined
          ? problem
          : { ...problem, label: labels.get(problem.field) ?? problem.field },
      );
    for (const name of plan.meant ?? []) {
      if (name === chosen?.field || isWhenItCame(c, plan.kind, name)) continue;
      const found = meant.get(name);
      const field = all.find((one) => one.name === name);
      if (found === undefined && (field?.need !== true || field.hasStart)) continue;
      if (found !== undefined && "value" in found) {
        values[name] = found.value;
        cells.push([name, found.value]);
        continue;
      }
      missed.add(name);
      if (!lenient) problems.push({ field: name, say: found?.say ?? "The mail doesn't say it." });
    }
    // What the Space says counts alone only as the one amount there: a payer's remark can say anything.
    const set = plan.fields.flatMap(({ field, read }) => (read._tag === "always" ? [field] : []));
    const isAlone = all.every(
      ({ name, need, hasStart }) =>
        name === lone || need || hasStart || set.includes(name) || !values[name],
    );
    if (
      lone !== undefined &&
      values[lone] &&
      isAlone &&
      !lenient &&
      amountsPrinted(mail.text, mail.subject, values[lone]) > 1
    ) {
      missed.add(lone);
      problems.push({
        field: lone,
        say: `The mail prints more than one amount, so “${capText(values[lone], 60)}” may be another's word.`,
      });
    }
    /** The one record each link names in full, which leaves the import nothing to guess. */
    const links: Record<string, string> = {};
    let among: ReadonlyArray<string> | undefined;
    for (const { name, kind, linkKind } of all) {
      const written = values[name];
      if (kind !== "link" || linkKind === undefined || !written) continue;
      const [first, ...more] = yield* recordsCalled(asker, c, linkKind, written);
      if (first === undefined) continue;
      if (more.length === 0) {
        const others = Object.entries(values).flatMap(([field, value]) =>
          field === name ? [] : [value],
        );
        const text = `${mail.subject}\n${mail.text}`;
        const other = yield* otherNumber(asker, c, linkKind, first, text, others);
        if (other === undefined) links[name] = first;
        else {
          missed.add(name);
          problems.push({
            field: name,
            say: `The mail says ${other}, which “${capText(written, 60)}” doesn't have.`,
          });
        }
        continue;
      }
      among = [first, ...more];
      missed.add(name);
      cells.splice(
        cells.findIndex(([field]) => field === name),
        1,
      );
      problems.push({
        field: name,
        say: `More than one record answers to “${capText(written, 60)}”.`,
      });
    }
    if (chosen !== undefined) links[chosen.field] = chosen.id;
    const nothing = {
      values,
      problems:
        problems.length > 0
          ? labelled()
          : [{ say: "Nothing in this mail fits a field of the record." }],
      commands: [],
      same: [],
      among,
    } satisfies Weighed;
    if (cells.every(([, value]) => value === "")) return nothing;
    for (const { name } of all)
      if (isWhenItCame(c, plan.kind, name) && !plan.fields.some((one) => one.field === name)) {
        values[name] = mail.received;
        cells.push([name, mail.received]);
      }
    const { check, commands } = yield* planImport(asker, {
      orgId: asker.orgId,
      space: plan.space,
      kind: plan.kind,
      source: {
        _tag: "rows",
        bank: lone !== undefined,
        headers: cells.map(([name]) => name),
        rows: [cells.map(([, value]) => value)],
      },
      mapping: {
        columns: cells.map(([field]) => field),
        ...(plan.currency === undefined ? {} : { currency: plan.currency }),
        ...(plan.decimalMark === undefined ? {} : { decimalMark: plan.decimalMark }),
        ...(plan.dateFormat === undefined ? {} : { dateFormat: plan.dateFormat }),
      },
      links: { "1": links },
      // A name read before is no reason to stop: whether two are one is the Space's own rule.
      keepBoth: [1],
    });
    for (const problem of check.problems)
      if (problem.field === undefined || lenient || !missed.has(problem.field))
        problems.push({
          ...(problem.field === undefined ? {} : { field: problem.field }),
          ...(problem.fieldLabel === undefined ? {} : { label: problem.fieldLabel }),
          say:
            problem.value === "" ? problem.say : `“${capText(problem.value, 60)}”: ${problem.say}`,
        });
    for (const field of check.asks.fields ?? []) {
      const label = labels.get(field) ?? field;
      if (lenient || !missed.has(field))
        problems.push({ field, label, say: `Fill in ${label.toLowerCase()} first.` });
    }
    if (check.asks.dateFormat === true)
      problems.push({ say: "Say whether dates are written day first or month first." });
    // The import goes on asking after an answer, so a person can still change it. A plan has answered.
    if (check.asks.currency === true && plan.currency === undefined)
      problems.push({ say: "Choose the currency of the amounts." });
    if (check.asks.decimalMark === true && plan.decimalMark === undefined)
      problems.push({ say: "Choose the decimal mark of the amounts." });
    for (const ask of check.asks.links)
      problems.push({
        field: ask.field,
        label: ask.fieldLabel,
        say: `More than one record is called “${capText(ask.typed, 60)}”.`,
      });
    for (const ask of check.asks.lookAlikes)
      if (ask.uniqueBlock) problems.push({ say: ask.reason });

    const [add] = commands;
    if (add?.do === "add") {
      // The import takes a near name because a person looks at each row; here nobody does.
      for (const field of check.fields) {
        if (field.name === chosen?.field) continue;
        const given = add.with[field.name];
        const ids = [given].flat().filter((id): id is string => typeof id === "string");
        const isLink = field.kind === "link" || field.kind === "links";
        if (ids.length === 0 || (!isLink && field.kind !== "person" && field.kind !== "people"))
          continue;
        const names = isLink
          ? yield* asker.store.titles(asker.org, asker.who, ids)
          : yield* asker.people(ids);
        const written = values[field.name] ?? "";
        if (links[field.name] !== undefined) {
          values[field.name] = names.get(ids[0]!) ?? written;
          continue;
        }
        const said =
          field.kind === "links" || field.kind === "people" ? written.split(/[;,]/u) : [written];
        const near = ids.find(
          (id, at) => id !== said[at] && fold(names.get(id) ?? "") !== fold(said[at] ?? ""),
        );
        if (near === undefined) values[field.name] = ids.map((id) => names.get(id)!).join(", ");
        else
          problems.push({
            field: field.name,
            label: field.label,
            say: `“${capText(written, 60)}” is not exactly the name of a record. The nearest is “${names.get(near) ?? "one you can't open"}”.`,
          });
      }
    }
    if (problems.length > 0) return { ...nothing, problems: labelled() };
    const same = check.asks.lookAlikes.flatMap((ask) =>
      ask.existing.map((existing) => existing.id),
    );
    if (same.length > 0) return { ...nothing, problems: [], same };
    if (commands.length === 0) return nothing;
    return {
      ...nothing,
      problems: [],
      commands: commands.map((command) => {
        if (command.do !== "add") return command;
        const { notSameAs: _passed, ...bare } = command;
        const came = Object.keys(bare.with).filter(
          (name) => values[name] === mail.received && isWhenItCame(c, plan.kind, name),
        );
        return mail.came === undefined
          ? bare
          : {
              ...bare,
              with: { ...bare.with, ...Object.fromEntries(came.map((name) => [name, mail.came!])) },
            };
      }),
    };
  });

  /** The link that is all this mail leaves open, if it is. */
  const onlyLink = (
    asker: SpaceAsker,
    company: Company,
    plan: AvalonEngineFeedPlan,
    problems: ReadonlyArray<AvalonEngineFeedProblem>,
  ) => {
    const [open, ...others] = new Set(problems.map((one) => one.field));
    if (open === undefined || others.length > 0) return undefined;
    return transferFields(company.c, rightsOf(company.c, asker.who), plan.kind).find(
      (field) => field.name === open && field.kind === "link" && field.linkKind !== undefined,
    );
  };

  /**
   * Asks the owners which record a mail's new one belongs to, when that is all it leaves open.
   * True when they were asked: with no record it fits, there is nothing to choose.
   */
  const askWhich = Effect.fn("SpaceFeeds.askWhich")(function* (
    asker: SpaceAsker,
    feed: Feed,
    itemId: string,
    mail: FeedMail,
    meant: Meant,
    { problems, among }: Pick<Weighed, "problems" | "among">,
    outside: string,
  ) {
    const { orgId } = asker;
    const { plan } = feed;
    const company = yield* asker.store.company(asker.org);
    const field = onlyLink(asker, company, plan, problems);
    if (field?.linkKind === undefined || Option.isNone(chat)) return false;
    const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
    if (lead === undefined) return false;
    const { fits, more } = yield* recordsThatFit({
      asker,
      kind: field.linkKind,
      text: `${mail.subject} ${mail.text}`,
      among,
      linkedTo: Effect.fnUntraced(function* (id) {
        const read = yield* weigh(asker, plan, mail, meant, false, {
          field: field.name,
          id,
        });
        const add = Option.getOrUndefined(sealWhichAdd(read.commands[0]));
        if (add === undefined) return undefined;
        const tried = yield* asker.store.act(asker.org, asker.who, {
          requestId: "feed-which",
          via: "feed-which",
          commands: [add],
          dry: true,
        });
        return "ok" in tried ? add : undefined;
      }),
    });
    const [likeliest] = fits;
    if (likeliest === undefined) return false;
    const word = oneOf(company.c, field.linkKind);
    const spaceName =
      outlinesFor(company).find((space) => space.space === plan.space)?.name ?? "the Space";
    // Only what the Space keeps as amounts, days and choices: the mail's own words stay out.
    const lines = yield* typedFacts(asker, company, likeliest.command, field.name);
    const plans = [
      ...fits.map((fit): SpaceWhichPlan => ({
        kind: "space_which",
        feedId: feed.feedId,
        itemId,
        spaceName,
        title: cutText(fit.title, 80),
        line: fit.line || `Adds it to ${fit.title}`,
        command: fit.command,
        outside,
      })),
      {
        kind: "space_which" as const,
        feedId: feed.feedId,
        itemId,
        spaceName,
        title: "None of these",
        line: "Adds nothing",
        command: null,
        outside,
      },
    ];
    const rest = more
      ? ` Other ${word} records could fit too. For one of those, add it in ${spaceName} yourself.`
      : "";
    const detail = `${lines.join("\n")}\nFrom mail sent by ${plan.address}. Nothing is added until you choose.${rest}`;
    return yield* chat.value
      .openHostAsk({
        source: "host",
        orgId,
        agentId: AvalonAgentId.make(lead.agentId),
        to: { level: "owner" },
        about: [itemId],
        clientId: `space-which:${feed.feedId}:${itemId}:${yield* Clock.currentTimeMillis}`,
        render: () => ({
          question: cutText(`Which ${word} is this ${oneOf(company.c, plan.kind)} for?`, 240),
          detail,
          options: plans.map(({ title }) => ({ label: title })),
          plans: plans.map((one) => ({ plan: one, label: one.title, line: one.line })),
          blocks: {
            v: 1,
            show: [{ type: "text", text: detail, fallback: cutText(detail, 600) }],
            ask: [],
            buttons: plans.map(({ title, line }, at) => ({
              id: `option-${at + 1}`,
              label: title,
              does: "answer" as const,
              line,
            })),
          },
        }),
      })
      .pipe(
        Effect.as(true),
        Effect.catch((error) =>
          Effect.logWarning("Space feed question failed", { orgId, error: String(error) }).pipe(
            Effect.as(false),
          ),
        ),
      );
  });

  /** Why this message can't count as mail from the sender, however it reads. */
  const doubt = (plan: AvalonEngineFeedPlan, message: MailMessage) => {
    const sender = billingSenderOf(message);
    if (sender === undefined) return DOUBTS.forwarded;
    if (sender.address !== plan.address) return DOUBTS.other;
    if (sender.check === "passed") return undefined;
    return sender.check === "failed" ? DOUBTS.failed : DOUBTS.unknown;
  };
  const misses = (plan: AvalonEngineFeedPlan, message: MailMessage) =>
    plan.subject !== undefined && !fold(message.subject).includes(fold(plan.subject));
  const isSignIn = (message: MailMessage) =>
    looksLikeSignInMail(message.subject, message.body?.text ?? message.preview);
  /**
   * One mail of a chosen sender, for whoever reads it next: shown, kept or sent to a model. Every
   * way to one goes through here, so a mail with a sign-in code never gets further.
   */
  const openMail = Effect.fn("SpaceFeeds.openMail")(function* (
    orgId: AvalonOrgId,
    connectionId: string,
    messageId: string,
    person: AvalonPersonId | null,
  ) {
    if (Option.isNone(connections)) return yield* unavailable;
    const message = yield* connections.value.billMessage(
      orgId,
      connectionId,
      messageId,
      person ?? undefined,
    );
    return message !== null && isSignIn(message) ? ("sign-in" as const) : message;
  });
  const partsOf = (message: MailMessage, receivedAt: number, zone: string): FeedMail => ({
    subject: message.subject,
    text: (message.body?.text ?? message.preview).replace(/\r\n?/gu, "\n"),
    sender:
      message.from?.split("<", 1)[0]?.trim().replace(/^"|"$/gu, "") || (message.fromAddress ?? ""),
    address: message.fromAddress ?? "",
    received: timeIn(receivedAt, zone).slice(0, 16),
    came: timeIn(receivedAt, zone).slice(0, 23),
  });

  /** Why this person can't add what they paid here now, for a list they may still look at. */
  const mayNot = Effect.fn("SpaceFeeds.mayNot")(function* (asker: SpaceAsker, space: string) {
    const company = yield* asker.store.company(asker.org);
    const target = ownTargetIn(company);
    const no =
      target?.space === space
        ? ownProblem(company, asker.who, target)
        : (NOT_HERE as typeof NOT_HERE);
    return no === undefined ? {} : { refused: no.say };
  });
  /** Only with something in it. What was taken out counts: its shop's answer is changed there. */
  const withItems = Effect.fn("SpaceFeeds.withItems")(function* (
    orgId: AvalonOrgId,
    feed: AvalonEngineFeed | undefined,
  ) {
    if (feed === undefined) return null;
    const some = yield* sql`SELECT 1 FROM avalon_engine_feed_items
      WHERE org_id = ${orgId} AND feed_id = ${feed.feedId} LIMIT 1`;
    return some.length > 0 ? feed : null;
  });
  const list = Effect.fn("SpaceFeeds.list")(
    function* (people: People, input: AvalonEngineFeedsInput) {
      const asker = yield* input.own === true
        ? engine.asker(people, input.orgId)
        : owner(people, input.orgId);
      const person = input.own === true ? asker.person.personId : null;
      if (person !== null) yield* syncOwnFeedItems(input.orgId, person);
      const feeds = yield* Effect.forEach(
        yield* load(input.orgId, { space: input.space, person }),
        (feed) => wire(input.orgId, feed),
      );
      if (person !== null)
        return {
          feeds: feeds.filter((feed) => !isStatementFeed(feed.feedId)),
          senders: [],
          mailbox: (yield* ownBoxes(input.orgId, person)).any,
          follows: yield* shopsFollowed(input.orgId, person),
          statement: yield* withItems(
            input.orgId,
            feeds.find((feed) => isStatementFeed(feed.feedId)),
          ),
          ...(yield* mayNot(asker, input.space)),
        };
      const senders = yield* sql<{ address: string }>`SELECT a.from_address AS address
        FROM avalon_arrivals a JOIN avalon_connections c
          ON c.org_id = a.org_id AND c.connection_id = a.connection_id
        WHERE a.org_id = ${input.orgId} AND a.from_address IS NOT NULL
          AND c.person_id IS NULL AND c.removed_at IS NULL
        GROUP BY a.from_address ORDER BY MAX(a.received_at) DESC LIMIT 200`;
      return { feeds, senders: senders.map((row) => row.address) };
    },
    settled,
    withSql,
  );

  const checkedPlan = Effect.fn("SpaceFeeds.checkedPlan")(function* (plan: AvalonEngineFeedPlan) {
    const address = normalizeAddress(plan.address);
    if (address === undefined) return yield* invalid("Give the sender's full email address.");
    const { meant, ...rest } = plan;
    const clean: AvalonEngineFeedPlan = {
      ...rest,
      address,
      ...(meant === undefined || meant.length === 0 ? {} : { meant }),
    };
    return { plan: clean, json: yield* encodePlan(clean) };
  });

  /** Whether the company's limit for AI leaves room to read mail by meaning. */
  const hasRoom = (orgId: AvalonOrgId) =>
    Option.isNone(budget)
      ? Effect.succeed(true)
      : Effect.map(budget.value.admit(orgId, "P2"), ({ allowed }) => allowed);

  /** Who asks and the plan they mean. One's own is the Space's to say, but for whose mail it is. */
  const asked = Effect.fn("SpaceFeeds.asked")(function* (
    people: People,
    input: AvalonEngineFeedTryInput,
  ) {
    if (input.own !== true) {
      const asker = yield* owner(people, input.orgId);
      const checked = yield* checkedPlan(input.plan);
      return { asker, person: null, company: yield* asker.store.company(asker.org), ...checked };
    }
    const asker = yield* engine.asker(people, input.orgId);
    const company = yield* asker.store.company(asker.org);
    const target = ownTargetIn(company);
    if (target?.space !== input.plan.space) return yield* invalid(NOT_HERE.say);
    const home = yield* homeCurrency(input.orgId);
    const checked = yield* checkedPlan(ownPlan(company, asker.who, target, input.plan, home));
    return { asker, person: asker.person.personId, company, ...checked };
  });
  /** What stops this plan here, for whoever's rights its records are made with. */
  const problemsOf = (
    asker: SpaceAsker,
    company: Company,
    plan: AvalonEngineFeedPlan,
    person: string | null,
  ) => {
    const stopped = person === null ? undefined : ownProblem(company, asker.who, plan);
    return stopped === undefined
      ? planAgainst(asker, company, runs(company, plan, person))
      : { fields: [], problems: [stopped] };
  };
  /** The plan as it is read: a person's own names who paid. */
  const runs = (company: Company, plan: AvalonEngineFeedPlan, person: string | null) => {
    const target = person === null ? undefined : ownTargetIn(company);
    return person === null || target === undefined ? plan : withPayer(plan, target, person);
  };
  /** What a charge is, as far as finding it twice goes. */
  const chargeIn = (company: Company, commands: ReadonlyArray<Cmd>) => {
    const target = ownTargetIn(company);
    const add = commands.find((one) => one.do === "add");
    if (target === undefined || add?.do !== "add") return undefined;
    const {
      [target.amountField]: money,
      [target.dayField]: day,
      [target.fromField]: shop,
    } = add.with;
    if (
      typeof money !== "object" ||
      money === null ||
      !("minor" in money && "currency" in money) ||
      typeof money.minor !== "number" ||
      typeof day !== "string" ||
      typeof shop !== "string"
    )
      return undefined;
    const title = target.titleField === undefined ? undefined : add.with[target.titleField];
    return {
      target,
      ...(typeof title === "string" ? { title } : {}),
      shop,
      day: day.slice(0, 10),
      minor: money.minor,
      currency: String(money.currency),
    };
  };

  /** The sender's newest mail in the company's mailboxes, as the arrival feed noted it. */
  const newestHere = (orgId: AvalonOrgId, address: string, most: number) =>
    sql<{
      connectionId: string;
      messageId: string;
      receivedAt: number;
    }>`SELECT a.connection_id AS "connectionId", a.message_id AS "messageId",
        a.received_at AS "receivedAt"
      FROM avalon_arrivals a JOIN avalon_connections c
        ON c.org_id = a.org_id AND c.connection_id = a.connection_id
      WHERE a.org_id = ${orgId} AND a.from_address = ${address}
        AND a.received_at IS NOT NULL AND a.class IS NOT 'sign_in'
        AND a.reason IS NOT 'also recorded in another connected mailbox'
        AND c.person_id IS NULL AND c.removed_at IS NULL
      ORDER BY a.received_at DESC LIMIT ${most}`;
  /** The same in a person's own, which are asked for this sender's mail and no other. */
  const newestOwn = Effect.fn("SpaceFeeds.newestOwn")(function* (
    orgId: AvalonOrgId,
    person: AvalonPersonId,
    address: string,
    most: number,
  ) {
    const mailboxes = Option.getOrThrow(connections);
    const { any, open } = yield* ownBoxes(orgId, person);
    if (!any) return yield* invalid(noMailbox);
    const since = (yield* Clock.currentTimeMillis) - OWN_NEWEST_MS;
    const pages = yield* Effect.forEach(open, ({ connectionId }) =>
      mailboxes.billSearch(orgId, connectionId, address, since, undefined, undefined, person),
    );
    return pages
      .flatMap((page) => ("messages" in page ? page.messages : []))
      .toSorted((a, b) => b.receivedAt - a.receivedAt)
      .slice(0, most);
  });

  /** What the plan makes of the sender's newest mail, newest first. Saves nothing. */
  const look = Effect.fn("SpaceFeeds.look")(function* (
    asker: SpaceAsker,
    company: Company,
    plan: AvalonEngineFeedPlan,
    most: number,
    person: AvalonPersonId | null,
  ) {
    const { orgId } = asker;
    if (Option.isNone(connections)) return yield* unavailable;
    if (plan.meant !== undefined && !(yield* hasRoom(orgId)))
      return yield* invalid(
        "Today's limit for AI is nearly used up. Try again once there is room.",
      );
    const isOwn = person !== null;
    const newest = yield* isOwn
      ? newestOwn(orgId, person, plan.address, most)
      : newestHere(orgId, plan.address, most);
    const zone = yield* ownerZone(orgId);
    const blank = plan.fields.length === 0 && plan.meant === undefined;
    const mailsRead = (yield* Effect.forEach(
      newest,
      Effect.fnUntraced(function* ({ connectionId, messageId, receivedAt }) {
        const message = yield* openMail(orgId, connectionId, messageId, person);
        if (message === null || message === "sign-in") return [];
        const parts = partsOf(message, receivedAt, zone);
        const isMissed = misses(plan, message);
        const passed = isMissed
          ? "Its subject doesn't have these words, so it would be passed over."
          : doubt(plan, message);
        const ask =
          passed === undefined ? meaningAsk(asker, company, plan, parts, isOwn) : undefined;
        const reply =
          ask === undefined
            ? undefined
            : yield* readMeaning(ask).pipe(
                Effect.map((said) => (isOwn ? ownReply(said) : said)),
                Effect.catchTags({
                  MailReaderUnavailable: () => Effect.succeed("nobody" as const),
                }),
              );
        const attached = hasBillFile(company, plan.kind, message);
        return [{ parts, connectionId, isMissed, passed, reply, attached }];
      }),
      { concurrency: 3 },
    )).flat();
    const { c } = company;
    const isDay = (name: string) => c.kinds[plan.kind]?.fields[name]?.ty.t === "date";
    // One day that reads one way says how this sender writes them all.
    const order = isOwn
      ? undefined
      : (plan.dateFormat ??
        orderIn(
          mailsRead.flatMap(({ parts, reply }) => [
            ...plan.fields.flatMap(({ field, read }) => {
              const found = isDay(field) ? readField(parts, read) : undefined;
              return found !== undefined && "value" in found ? [found.value] : [];
            }),
            ...(typeof reply === "object" && reply.kind === "record"
              ? reply.fields.flatMap((one) => (isDay(one.field) ? [one.printed] : []))
              : []),
          ]),
        ));
    const dated = order === undefined || order === "ask" ? plan : { ...plan, dateFormat: order };
    const weighed = Effect.fnUntraced(function* ({
      parts,
      attached,
      isMissed,
      passed,
      reply,
    }: (typeof mailsRead)[number]): Effect.fn.Return<
      Pick<Looked, "fate" | "read">,
      Effect.Error<ReturnType<typeof weigh>>,
      Effect.Services<ReturnType<typeof weigh>>
    > {
      const says = (fate: Looked["fate"], say: string, read: Weighed = NOTHING_READ) => ({
        fate,
        read: { ...read, problems: [{ say }, ...read.problems], commands: [], same: [] },
      });
      const fate = isMissed ? ("skipped" as const) : ("unsure" as const);
      if (passed !== undefined && (blank || plan.meant !== undefined)) return says(fate, passed);
      // Before anything is mapped there is only the mail to show.
      if (blank) return { fate: "held", read: NOTHING_READ };
      if (reply === "nobody") return says("held", `${NO_READER} Try again.`);
      if (reply?.kind === "other" && attached) return says("skipped", ATTACHED);
      if (reply?.kind === "other")
        return says("skipped", `${noneIn(company, plan)} It would be passed over.`);
      if (reply?.kind === "unsure") return says("unsure", `${UNSURE} It would wait for you.`);
      const meant = yield* meantBy(asker, company, dated, parts, reply, isOwn);
      const read = yield* weigh(asker, runs(company, dated, person), parts, meant, false);
      const doubt = isOwn ? doubtOfPaid(meant) : undefined;
      if (doubt !== undefined) return says("held", doubt, read);
      if (passed !== undefined) return says(fate, passed, read);
      const charge = isOwn ? chargeIn(company, read.commands) : undefined;
      const matches =
        charge === undefined || person === null
          ? { like: [] }
          : yield* sameCharge(
              orgId,
              charge.target,
              { ...charge, person, feedId: "" },
              openTo(asker),
            );
      if ("held" in matches) return says("held", CHECK_WITH_OWNER, read);
      const same =
        read.commands.length === 0
          ? read.same
          : [...matches.like, ...(yield* alike(asker, read.commands))];
      return {
        fate: read.problems.length > 0 ? "held" : same.length > 0 ? "same" : "made",
        read: { ...read, same },
      };
    });
    const looked = yield* Effect.forEach(mailsRead, (one) =>
      Effect.map(weighed(one), (as): Looked => ({
        parts: one.parts,
        connectionId: one.connectionId,
        ...as,
      })),
    );
    return { looked, plan: dated, asksOrder: order === "ask" };
  });
  type Looked = {
    readonly parts: FeedMail;
    readonly connectionId: string;
    /** `unsure` says something of that mail, not of the plan. */
    readonly fate: "made" | "same" | "skipped" | "held" | "unsure";
    readonly read: Weighed;
  };

  const tryOut = Effect.fn("SpaceFeeds.tryOut")(
    function* (people: People, input: AvalonEngineFeedTryInput) {
      const { asker, company, plan, person } = yield* asked(people, input);
      const { fields, problems } = problemsOf(asker, company, plan, person);
      const { fields: given, meant } = runs(company, plan, person);
      const read = new Set([...given.map((one) => one.field), ...(meant ?? [])]);
      const {
        looked,
        plan: dated,
        asksOrder,
      } = fields.length === 0
        ? { looked: [], plan, asksOrder: false }
        : yield* look(asker, company, plan, SAMPLES, person);
      // An app that knows of `meant` takes the order learned. Another has to be told by its owner.
      const isLearned = dated.dateFormat !== plan.dateFormat;
      const tried = isLearned && input.plan.meant !== undefined ? dated : plan;
      const samples = yield* Effect.forEach(
        looked,
        Effect.fnUntraced(function* ({ parts, read }) {
          const titles = yield* asker.store.titles(asker.org, asker.who, read.same);
          return {
            subject: parts.subject,
            sender: parts.sender,
            received: parts.received,
            text: parts.text,
            values: read.values,
            problems: [
              ...read.problems,
              ...(onlyLink(asker, company, plan, read.problems) === undefined
                ? []
                : [{ say: "Owners are asked which one, if any fits." }]),
            ],
            same: read.same.flatMap((id) => {
              const title = titles.get(id) ?? (person === null ? "A record" : undefined);
              return title === undefined ? [] : [{ id, title }];
            }),
          } satisfies AvalonEngineFeedSample;
        }),
      );
      return {
        // One's own has nothing to choose, so only what is filled is shown.
        fields: person === null ? [...fields] : fields.filter((one) => read.has(one.name)),
        samples,
        problems:
          asksOrder || (isLearned && tried === plan) ? [...problems, { say: DAY_ORDER }] : problems,
        mark: markOf(yield* encodePlan(tried)),
        ...(tried.dateFormat === undefined ? {} : { dateFormat: tried.dateFormat }),
      };
    },
    settled,
    withSql,
  );

  const save = Effect.fn("SpaceFeeds.save")(
    function* (people: People, input: AvalonEngineFeedSaveInput) {
      const { asker, plan, json, person } = yield* asked(people, input);
      const now = yield* Clock.currentTimeMillis;
      if (input.feedId === undefined) {
        const feedId = `feed_${SecureRandom.uuidV4Unsafe().replaceAll("-", "").slice(0, 16)}`;
        yield* sql`INSERT INTO avalon_engine_feeds (org_id, feed_id, space, address, plan_json, state,
            created_by, created_at, updated_at, person_id)
          VALUES (${input.orgId}, ${feedId}, ${kept(plan.space, person)}, ${plan.address}, ${json},
            'proposed', ${asker.person.personId}, ${now}, ${now}, ${person})`;
        return yield* wire(input.orgId, yield* loadOne(input.orgId, feedId));
      }
      const { feed } = yield* mine(people, input.orgId, input.feedId);
      if (feed.person !== person || isStatementFeed(feed.feedId)) return yield* notFound;
      if (feed.plan.address !== plan.address || feed.plan.space !== plan.space)
        return yield* invalid("Another sender takes one of its own. Add it beside this one.");
      if (feed.plan.meant !== undefined && input.plan.meant === undefined)
        return yield* invalid("Update the app to change this. It reads some fields by meaning.");
      if (feed.mark !== markOf(json))
        yield* sql`UPDATE avalon_engine_feeds SET plan_json = ${json}, state = 'proposed', why = NULL,
            ahead_to = NULL, ahead_was = NULL, updated_at = ${now}
          WHERE org_id = ${input.orgId} AND feed_id = ${feed.feedId}`;
      return yield* wire(input.orgId, yield* loadOne(input.orgId, feed.feedId));
    },
    settled,
    withSql,
  );

  const turn = Effect.fn("SpaceFeeds.turn")(
    function* (people: People, input: AvalonEngineFeedTurnInput) {
      const { asker, feed } = yield* mine(people, input.orgId, input.feedId);
      if (isStatementFeed(feed.feedId) && input.to !== "removed") return yield* notFound;
      if (feed.mark !== input.mark)
        return yield* invalid("Someone changed this since you looked. Look at it again first.");
      const now = yield* Clock.currentTimeMillis;
      const at = sql`org_id = ${input.orgId} AND feed_id = ${feed.feedId}`;
      if (input.to === "removed" && feed.person !== null) {
        const gone = { ...(yield* wire(input.orgId, feed)), state: "removed" as const, why: null };
        yield* forget(input.orgId, feed.person, feed);
        return gone;
      }
      if (input.to !== "on") {
        yield* sql`UPDATE avalon_engine_feeds SET state = ${input.to}, why = NULL, updated_at = ${now}
          WHERE ${at}`;
        return { ...(yield* wire(input.orgId, feed)), state: input.to, why: null, updatedAt: now };
      }
      const company = yield* asker.store.company(asker.org);
      const { problems } = problemsOf(asker, company, feed.plan, feed.person);
      if (problems.length > 0) return yield* invalid(problems[0]!.say);
      if (feed.person !== null && !(yield* ownBoxes(input.orgId, feed.person)).any)
        return yield* invalid(noMailbox);
      // As if it had been on since the month began, so what came since is read too, once.
      const zone = yield* ownerZone(input.orgId);
      const today = timeIn(now, zone).slice(0, 10);
      const fromDay = input.from ?? (input.month === true ? `${today.slice(0, 7)}-01` : undefined);
      if (fromDay !== undefined && fromDay > today)
        return yield* invalid("Choose a day that isn't after today.");
      const back = fromDay === undefined ? undefined : startOfDay(fromDay, zone);
      const readFrom =
        back === undefined
          ? sql`COALESCE(read_to, ${now})`
          : sql`MIN(COALESCE(read_to, ${back + OWN_OVERLAP_MS}), ${back + OWN_OVERLAP_MS})`;
      ownNext.delete(feed.feedId);
      if (back !== undefined) {
        ownRead.delete(feed.feedId);
        search.forget(feed.feedId);
      }
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`UPDATE avalon_engine_feeds SET state = 'on', why = NULL, ahead_to = NULL,
              ahead_was = NULL, on_by = ${asker.person.personId}, updated_at = ${now}, ${
                feed.person === null
                  ? sql`since = COALESCE(since, ${now})`
                  : sql`read_to = ${readFrom}, back_to = ${
                      back === undefined
                        ? sql`back_to`
                        : sql`MIN(COALESCE(back_to, ${back}), ${back})`
                    }`
              }
            WHERE ${at}`;
          // A pass may have gone over mail of this moment before this rule was on.
          if (feed.person === null && feed.since === null)
            yield* sql`UPDATE avalon_arrivals SET feeds_done = 0 WHERE org_id = ${input.orgId}
              AND from_address = ${feed.plan.address} AND noticed_at >= ${now}`;
          // What the last plan couldn't read is read again by this one; look-alikes stay a person's call.
          yield* sql`UPDATE avalon_engine_feed_items SET state = 'waiting', why = NULL, next_at = ${now}
            WHERE ${at} AND state = 'held' AND ((same_json = '[]' AND shop IS NULL)
              OR why = ${AHEAD})`;
        }),
      );
      return yield* wire(input.orgId, yield* loadOne(input.orgId, feed.feedId));
    },
    settled,
    withSql,
  );

  /** Nothing of a sender is kept once its person takes it away: no subject, shop or answer. */
  const forget = Effect.fn("SpaceFeeds.forget")(function* (
    orgId: AvalonOrgId,
    person: string,
    { feedId }: Pick<Feed, "feedId">,
  ) {
    ownRead.delete(feedId);
    search.forget(feedId);
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const shopsOf = (whose: Statement.Fragment) =>
          Effect.map(
            sql<{ shop: string }>`SELECT DISTINCT i.shop FROM avalon_engine_feed_items i
              JOIN avalon_engine_feeds f USING (org_id, feed_id)
              WHERE i.org_id = ${orgId} AND f.person_id = ${person} AND i.shop IS NOT NULL
                AND ${whose}`,
            (rows) => new Set(rows.map((row) => shopKey(row.shop))),
          );
        const theirs = yield* shopsOf(sql`i.feed_id = ${feedId}`);
        const others = yield* shopsOf(sql`i.feed_id <> ${feedId}`);
        for (const shop of theirs)
          if (!others.has(shop))
            for (const table of ["avalon_engine_own_shops", "avalon_engine_own_follows"])
              yield* sql`DELETE FROM ${sql(table)} WHERE org_id = ${orgId}
                AND person_id = ${person} AND shop = ${shop}`;
        yield* sql`DELETE FROM avalon_engine_own_same WHERE org_id = ${orgId}
          AND (feed_id = ${feedId} OR other_feed = ${feedId})`;
        for (const table of [
          "avalon_engine_feed_items",
          "avalon_engine_feed_reads",
          "avalon_engine_feed_shapes",
          "avalon_engine_feeds",
        ])
          yield* sql`DELETE FROM ${sql(table)} WHERE org_id = ${orgId} AND feed_id = ${feedId}`;
      }),
    );
  });

  /** When mail that waited for a card was asked about again, until the bell says so. */
  const askedAgain = new Map<string, number>();
  const letGo = Effect.fn("SpaceFeeds.letGoAhead")(function* (feed: AheadFeed) {
    const { orgId, feedId, person } = feed;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const did = yield* putBack(feed);
        if (did === "new") yield* forget(orgId, person, feed);
        if (did !== "back") return;
        askedAgain.set(feedId, yield* Clock.currentTimeMillis);
        ownNext.delete(feedId);
        ownRead.delete(feedId);
        search.forget(feedId);
      }),
    );
  });
  /** The feed that already makes records of this kind out of this sender's mail. */
  const feedLike = Effect.fn("SpaceFeeds.feedLike")(function* (
    orgId: AvalonOrgId,
    plan: AvalonEngineFeedPlan,
    person: string | null,
  ) {
    const alike = (yield* load(orgId, { space: plan.space, person })).filter(
      (feed) => feed.plan.address === plan.address && feed.plan.kind === plan.kind,
    );
    const [only, ...others] = alike;
    return others.length === 0 ? only : alike.find((feed) => feed.plan.subject === plan.subject);
  });

  const versionOf = ({ sources }: Company, space: string) =>
    sources.find((one) => one.space === space)?.version ?? 0;

  const propose = Effect.fn("SpaceFeeds.propose")(
    function* (
      people: People,
      input: AvalonEngineFeedTryInput,
    ): Effect.fn.Return<FeedProposal | FeedUnread, unknown, SqlClient.SqlClient> {
      const { asker, company, plan: given, person } = yield* asked(people, input);
      const { orgId } = asker;
      const { address } = given;
      const [problem] = problemsOf(asker, company, given, person).problems;
      if (problem !== undefined) return yield* invalid(problem.say);
      const { looked, plan, asksOrder } = yield* look(asker, company, given, PROPOSED, person);
      if (looked.length === 0 && person !== null)
        return yield* invalid(
          `No sample mail from ${address} could be read from their own mailbox. Check the address and whether their mailbox is signed in and unpaused, then try again. They can still set it up in the Space under What I paid.`,
        );
      if (looked.length === 0)
        return yield* invalid(
          `No mail from ${address} is in the company's mailboxes yet, so there is nothing to try this on. An owner can still set it up under Manage, From mail.`,
        );
      if (asksOrder) return yield* invalid(`${DAY_ORDER} Send dates: dmy or mdy.`);
      const over = yield* feedLike(orgId, plan, person);
      if (over?.state === "on" && over.mark === markOf(yield* encodePlan(plan)))
        return yield* invalid(`Mail from ${address} already becomes this on its own.`);
      const asksWhich = (one: Looked) =>
        one.read.among !== undefined &&
        onlyLink(asker, company, plan, one.read.problems) !== undefined;
      const works = looked.some(
        (one) => one.fate === "made" || one.fate === "same" || asksWhich(one),
      );
      if (!works || looked.some((one) => one.fate === "held" && !asksWhich(one)))
        return {
          _tag: "unread",
          mails: looked.map(({ parts, fate, read }) => ({
            received: parts.received,
            subject: parts.subject,
            values: read.values,
            problems:
              fate === "same"
                ? [SAME_RECORD]
                : read.problems.map((one) =>
                    one.label === undefined ? one.say : `${one.label}: ${one.say}`,
                  ),
          })),
          outside: looked.map(({ connectionId, parts }) =>
            outsideSource(connectionId, [
              {
                k: "mail",
                id: connectionId,
                from: address,
                subject: parts.subject,
                ...(person === null ? {} : { own: person }),
              },
            ]),
          ),
        };
      const locale = yield* textLocale(orgId);
      const lines = yield* Effect.forEach(
        looked,
        Effect.fnUntraced(function* (one) {
          const add = Option.getOrUndefined(sealWhichAdd(one.read.commands[0]));
          const facts = add === undefined ? [] : yield* typedFacts(asker, company, add);
          const became =
            one.fate === "made"
              ? facts.join(", ")
              : one.fate === "same"
                ? "already there"
                : one.fate === "skipped"
                  ? "passed over"
                  : asksWhich(one)
                    ? "asks an owner which one it is for"
                    : "waits for an owner";
          return `${avalonDayName(one.parts.received.slice(0, 10), locale)}: ${became}`;
        }),
      );
      const labelIn = (field: string) => {
        const held = company.c.kinds[plan.kind]!.fields[field];
        return held === undefined ? field : wordLabel(field, held.d);
      };
      const words = kindWords(
        plan.kind,
        company.c.kinds[plan.kind]!.d as { words?: unknown },
      ).many.toLowerCase();
      const name =
        outlinesFor(company).find((space) => space.space === plan.space)?.name ?? plan.space;
      return {
        _tag: "ask",
        question: cutText(
          person === null
            ? `Turn mail from ${address} into ${words} in ${name}?`
            : `Add what you paid to ${name}, from your own mail by ${address}?`,
          240,
        ),
        detail: [
          person === null
            ? `Each new one is added on its own, with the rights of whoever taps. One that doesn't read cleanly waits for an owner.`
            : `You are asked once about each new shop, and only what you say yes to is added, as paid by you and owed back to you. Only mail from this sender is read. Others see the record, never the mail.`,
          ...(plan.subject === undefined
            ? []
            : [`Only with “${cutLine(plan.subject, 120)}” in the subject.`]),
          ...plan.fields.flatMap(({ field, read }) =>
            read._tag === "always"
              ? [`${labelIn(field)} is always ${cutLine(read.value, 80)}.`]
              : [],
          ),
          ...(plan.currency === undefined
            ? []
            : [`Amounts with no currency are ${plan.currency}.`]),
          ...(plan.dateFormat === undefined
            ? []
            : [`Days are read ${plan.dateFormat === "mdy" ? "month" : "day"} first.`]),
          ...(over === undefined ? [] : ["This replaces how that mail is read now."]),
          "What the newest ones would have become:",
          ...lines,
        ].join("\n"),
        sealed: {
          version: versionOf(company, plan.space),
          plan,
          over:
            over === undefined ? null : { feedId: over.feedId, mark: over.mark, state: over.state },
          ...(person === null ? {} : { own: person }),
        },
      };
    },
    settled,
    withSql,
  );

  const take = Effect.fn("SpaceFeeds.take")(
    function* (people: People, input: { readonly orgId: AvalonOrgId } & SealedFeed) {
      const { orgId, plan, over, version, own } = input;
      const asker = yield* own === undefined ? owner(people, orgId) : engine.asker(people, orgId);
      if (own !== undefined && own !== asker.person.personId)
        return yield* new AvalonChatError({
          reason: "not_allowed",
          message: "Only the person whose mailbox it is can turn this on.",
        });
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          const now = yield* feedLike(orgId, plan, own ?? null);
          if (
            now?.feedId !== over?.feedId ||
            now?.mark !== over?.mark ||
            now?.state !== over?.state
          )
            return yield* invalid("How this mail is read changed since this was asked. Ask again.");
          if (versionOf(yield* asker.store.company(asker.org), plan.space) !== version)
            return yield* invalid("This Space changed since this was asked. Ask again.");
          const saved = yield* save(people, {
            orgId,
            plan: { ...plan, meant: plan.meant ?? [] },
            ...(own === undefined ? {} : { own: true as const }),
            ...(over === null ? {} : { feedId: over.feedId }),
          });
          return yield* turn(people, { orgId, feedId: saved.feedId, to: "on", mark: saved.mark });
        }),
      );
    },
    settled,
    withSql,
  );

  /** Why no more of a rule's mail is read by a model for now, if so. */
  const readsFull = Effect.fn("SpaceFeeds.readsFull")(function* (
    orgId: AvalonOrgId,
    feed: Feed,
    now: number,
  ) {
    // The company's AI use: while its limit holds turns, the mail waits too.
    if (!(yield* hasRoom(orgId))) return AI_FULL;
    const [today] = yield* sql<{ n: number }>`SELECT n FROM avalon_engine_feed_reads
      WHERE org_id = ${orgId} AND feed_id = ${feed.feedId} AND day = ${dayOf(now)}`;
    const most = mostReads(feed);
    return (today?.n ?? 0) < most ? undefined : dayFull(most);
  });
  const isHeldUp = Effect.fn("SpaceFeeds.isHeldUp")(function* (orgId: AvalonOrgId, feed: Feed) {
    return (
      feed.plan.meant !== undefined &&
      (yield* readsFull(orgId, feed, yield* Clock.currentTimeMillis)) !== undefined
    );
  });

  const itemColumns = sql.literal(`item_id AS "itemId", connection_id AS "connectionId",
    message_ref AS "messageRef", subject, received_at AS "receivedAt", state, why,
    record_id AS "recordId", same_json AS "sameJson", tries, shop, minor, currency, day`);
  /** What can be done about a mail. One the reader couldn't tell gives nothing to add. */
  const canDo = (
    { state, why, sameJson, shop }: StoredItem,
    isOwn: boolean,
    /** The limit holds what waits, so nobody's tap reads it before there is room. */
    isFull: boolean,
    /** What its person says of the shop now, which any mail of it can change. */
    says: "yes" | "no" | undefined,
  ): AvalonEngineFeedItem["can"] => {
    const answers =
      says === "no" ? (["always"] as const) : shop === null ? [] : (["never"] as const);
    if (isOwn && state === "made") return ["undo", ...answers];
    if (why === TAKEN_OUT || why === VOIDED) return answers;
    if (state === "held" && isAskAgain(why)) return ["once", "skip"];
    if (isOwn && why === CHECK_WITH_OWNER && state === "held") return ["add", "skip"];
    if (why === WHICH && state === "held") return ["add", "skip", "never"];
    if (isOwn && sameJson !== "[]" && state !== "waiting")
      return state === "held" ? ["add", "skip"] : ["add"];
    if (shop !== null && state === "held") return ["always", "once", "never"];
    if (shop !== null && state === "skipped") return ["always", "once"];
    if (state === "skipped") return why === SIGN_IN ? [] : ["again"];
    if (state === "waiting") return why === null || isFull ? ["skip"] : ["again", "skip"];
    if (state !== "held") return [];
    return [
      ...(sameJson === "[]" ? (["again"] as const) : []),
      ...(why === UNSURE ? [] : (["add"] as const)),
      "skip",
    ];
  };
  const paidOf = ({ feedId }: Feed, { shop, minor, currency, day }: StoredItem) =>
    !isStatementFeed(feedId) || shop === null || minor === null || currency === null || day === null
      ? {}
      : { paid: { shop, minor, currency, day } };
  const answersOf = (orgId: AvalonOrgId, { person }: Feed) =>
    person === null ? Effect.succeed(NO_ANSWERS) : shopsSaid(orgId, person);
  /** The person's subscriptions a charge may be for. */
  const subscriptionsOf = Effect.fn("SpaceFeeds.subscriptionsOf")(function* (asker: SpaceAsker) {
    const company = yield* asker.store.company(asker.org);
    const target = ownTargetIn(company);
    return target && (yield* makeSubscriptionOf(asker.orgId, asker.who, company, target));
  });
  /**
   * A shop that only says a subscription renewed: its price stands for what was paid, and is called
   * that wherever the payment is shown.
   */
  const priceUnsaid = Effect.fn("SpaceFeeds.priceUnsaid")(function* (
    asker: SpaceAsker,
    person: string,
    company: Company,
    meant: Map<string, Found>,
  ) {
    const target = ownTargetIn(company);
    const said = target && paidUnsaid(target, meant);
    const mine = said && (yield* subscriptionsOf(asker));
    const found = said && mine && (yield* mine.renewed({ ...said, payer: person }));
    if (target === undefined || found === undefined) return undefined;
    const { title, minor, currency } = found;
    const digits = currencyDigits(currency);
    meant.set(target.amountField, {
      value: `${currency} ${(minor / 10 ** digits).toFixed(digits)}`,
    });
    if (target.titleField !== undefined)
      meant.set(target.titleField, { value: `${title} (price from the subscription)` });
    const price = formatAvalonMoney(minor, currency);
    return { isThere: found.isThere, why: `${unsaidOf(title)} is ${price}: add it at that price?` };
  });
  /** Whichever came first, the payment answers a mail that gave no amount for that renewal. */
  const settleUnsaid = Effect.fn("SpaceFeeds.settleUnsaid")(function* (
    orgId: AvalonOrgId,
    person: string,
    { title }: Subscribed,
    day: string,
  ) {
    const at = Date.parse(`${day}T00:00:00.000Z`);
    const near = (SUBSCRIPTION_DAYS + 1) * DAY_MS;
    yield* sql`UPDATE avalon_engine_feed_items SET state = 'skipped', why = ${ALREADY_PAID},
        done_at = ${yield* Clock.currentTimeMillis}
      WHERE org_id = ${orgId} AND state = 'held' AND instr(why, ${unsaidOf(title)}) = 1
        AND received_at BETWEEN ${at - near} AND ${at + near}
        AND feed_id IN (SELECT feed_id FROM avalon_engine_feeds
          WHERE org_id = ${orgId} AND person_id = ${person})`;
  });
  const whichOf = Effect.fn("SpaceFeeds.whichOf")(function* (
    asker: SpaceAsker,
    { person }: Feed,
    { shop, minor, currency, day }: StoredItem,
  ) {
    if (shop === null || minor === null || currency === null || day === null) return [];
    const mine = yield* subscriptionsOf(asker);
    const found = yield* (
      mine?.find({ shop, minor, currency, day, payer: person }) ?? Effect.undefined
    );
    const among = found === undefined ? [] : found._tag === "one" ? [found.one] : found.among;
    return among.map(({ id, title }) => ({ id, title }));
  });
  /**
   * The payment was already there, written down by hand, say. It is that subscription's receipt all the
   * same, unless it says another or its person may no longer change it.
   */
  const linkAlready = Effect.fn("SpaceFeeds.linkAlready")(function* (
    asker: SpaceAsker,
    record: string,
    subscription: Subscribed,
    paid: Pick<Charge, "minor" | "currency">,
  ) {
    const target = ownTargetIn(yield* asker.store.company(asker.org));
    const rec = yield* asker.store.record(asker.org, asker.who, record);
    const link = target?.subscription?.link;
    if (target === undefined || link === undefined || rec === undefined) return;
    const was = rec.cells[target.amountField];
    // Their receipt made it, in the shop's currency, and this mail says what their card was charged.
    const [ours] = yield* sql`SELECT 1 FROM avalon_engine_feed_items
      WHERE org_id = ${asker.orgId} AND record_id = ${record} AND state = 'made'`;
    const isCharge =
      ours !== undefined &&
      target.cur === "@" &&
      typeof was === "number" &&
      rec.currency !== null &&
      rec.currency !== paid.currency &&
      rec.currency === subscription.currency;
    const change = {
      ...((rec.cells[link] ?? null) === null ? { [link]: subscription.id } : {}),
      ...(isCharge
        ? {
            currency: paid.currency,
            [target.amountField]: { minor: paid.minor, currency: paid.currency },
            ...(target.notesField === undefined || (rec.cells[target.notesField] ?? null) !== null
              ? {}
              : {
                  [target.notesField]: `Receipt: ${formatAvalonMoney(was, rec.currency!, { cents: "always" })}.`,
                }),
          }
        : {}),
    };
    if (Object.keys(change).length === 0) return;
    // One paid back or closed by now refuses it, and stays as it is.
    yield* asker.store.act(asker.org, asker.who, {
      requestId: `feed-link:${record}:${rec.rev}`,
      via: OWN_ROAD,
      commands: [{ do: "edit", id: record, with: change }],
    });
  });
  const wireItem = Effect.fn("SpaceFeeds.wireItem")(function* (
    asker: SpaceAsker,
    feed: Feed,
    row: StoredItem,
    isFull: boolean,
    says: ReadonlyMap<string, "yes" | "no">,
  ) {
    const isOwn = feed.person !== null;
    const same = Option.getOrElse(decodeSame(row.sameJson), () => []);
    const titles = yield* asker.store.titles(asker.org, asker.who, same);
    const which = row.state === "held" && row.why === WHICH ? yield* whichOf(asker, feed, row) : [];
    return {
      itemId: row.itemId,
      subject: row.subject ?? "",
      receivedAt: row.receivedAt,
      state: row.state,
      why: row.why,
      record: row.why === TAKEN_OUT ? null : row.recordId,
      // A teammate may not open what a charge of theirs looks like; what is said of it names nothing.
      same: same.flatMap((id) => {
        const title = titles.get(id) ?? (isOwn ? undefined : "A record");
        return title === undefined ? [] : [{ id, title }];
      }),
      can:
        feed.state === "proposed" && feed.aheadTo !== null
          ? []
          : canDo(row, isOwn, isFull, row.shop === null ? undefined : says.get(shopKey(row.shop))),
      ...(which.length === 0 ? {} : { which }),
      ...(row.shop === null ||
      row.state !== "held" ||
      same.length > 0 ||
      isAskAgain(row.why) ||
      row.why === WHICH
        ? {}
        : { shop: row.shop }),
      ...paidOf(feed, row),
    } satisfies AvalonEngineFeedItem;
  });
  const itemRow = Effect.fn("SpaceFeeds.itemRow")(function* (
    orgId: AvalonOrgId,
    feedId: string,
    itemId: string,
  ) {
    const [row] = yield* sql<StoredItem>`SELECT ${itemColumns} FROM avalon_engine_feed_items
      WHERE org_id = ${orgId} AND feed_id = ${feedId} AND item_id = ${itemId}`;
    if (row === undefined) return yield* notFound;
    return row;
  });

  const items = Effect.fn("SpaceFeeds.items")(
    function* (people: People, input: AvalonEngineFeedItemsInput) {
      const { asker, feed } = yield* mine(people, input.orgId, input.feedId);
      if (feed.person !== null) yield* syncOwnFeedItems(input.orgId, feed.person);
      const from =
        input.before === undefined
          ? undefined
          : yield* itemRow(input.orgId, feed.feedId, input.before);
      const rows = yield* sql<StoredItem>`SELECT ${itemColumns} FROM avalon_engine_feed_items
        WHERE org_id = ${input.orgId} AND feed_id = ${feed.feedId}
          ${from === undefined ? sql`` : sql`AND (received_at, item_id) < (${from.receivedAt}, ${from.itemId})`}
        ORDER BY received_at DESC, item_id DESC LIMIT ${PAGE + 1}`;
      const shown = rows.slice(0, PAGE);
      const isFull = yield* isHeldUp(input.orgId, feed);
      const says = yield* answersOf(input.orgId, feed);
      return {
        items: yield* Effect.forEach(shown, (row) => wireItem(asker, feed, row, isFull, says)),
        ...(rows.length > PAGE ? { next: shown.at(-1)!.itemId } : {}),
      };
    },
    settled,
    withSql,
  );

  /** In the words of the app only, never the mail's own. */
  const say = (orgId: AvalonOrgId, feed: Feed, key: string, line: string, owners = false) => {
    const news: News = {
      id: `space-feed:${feed.feedId}:${key}`,
      about: `${feed.feedId}:feed`,
      title: `Mail from ${feed.plan.address}`,
      line,
      to: { _tag: "space", space: feed.plan.space },
    };
    if (owners) return tellOwners({ orgId, news, coOwners: true });
    return feed.onBy === null ? Effect.void : tell({ orgId, personId: feed.onBy, news: [news] });
  };
  const stop = Effect.fn("SpaceFeeds.stop")(function* (
    orgId: AvalonOrgId,
    feed: Feed,
    why: string,
    /** Who turned it on can't turn it on again, so whoever can is told. */
    owners = false,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const stopped = yield* sql`UPDATE avalon_engine_feeds SET state = 'paused', why = ${why},
        updated_at = ${now}
      WHERE org_id = ${orgId} AND feed_id = ${feed.feedId} AND state = 'on' RETURNING feed_id`;
    if (stopped.length > 0)
      yield* say(orgId, feed, `stop:${now}`, `Stopped becoming records. ${why}`, owners);
  });

  /** What a mail of one's own said was paid, kept to know the next one like it. */
  type Said = {
    readonly minor: number | null;
    readonly currency: string | null;
    readonly day: string | null;
  };
  type End =
    | {
        readonly state: "made";
        readonly record: string;
        readonly shop?: string | undefined;
        readonly money?: Said | undefined;
      }
    | {
        readonly state: "held" | "skipped";
        readonly why: string;
        readonly same?: ReadonlyArray<string>;
        readonly shop?: string | undefined;
        readonly money?: Said | undefined;
      };
  /** Says how a mail ended, unless someone settled it meanwhile. True when this did. */
  const end = Effect.fn("SpaceFeeds.end")(function* (
    orgId: AvalonOrgId,
    feed: Feed,
    { itemId, state }: StoredItem,
    result: End,
    by: string | null,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const ended = yield* sql`UPDATE avalon_engine_feed_items SET state = ${result.state},
        why = ${"why" in result ? result.why : null},
        record_id = ${result.state === "made" ? result.record : null},
        same_json = ${encodeSame(result.state === "made" ? [] : (result.same ?? []))},
        shop = ${result.shop ?? null},
        minor = ${result.money?.minor ?? null}, currency = ${result.money?.currency ?? null},
        day = ${result.money?.day ?? null},
        done_at = ${now}, done_by = ${by}
      WHERE org_id = ${orgId} AND feed_id = ${feed.feedId} AND item_id = ${itemId}
        AND state = ${state} RETURNING item_id`;
    // A question about it is over, however the mail ended.
    if (ended.length > 0 && Option.isSome(chat))
      yield* chat.value.mootAsks({
        orgId,
        reason: { kind: "record", key: itemId, state: result.state },
      });
    return ended.length > 0;
  });
  /** Whether this mail still waits for this rule. A model takes a while, and owners act meanwhile. */
  const stands = Effect.fn("SpaceFeeds.stands")(function* (
    orgId: AvalonOrgId,
    feed: Feed,
    { itemId, state }: StoredItem,
  ) {
    const [still] = yield* sql<{ planJson: string }>`SELECT f.plan_json AS "planJson"
      FROM avalon_engine_feed_items i JOIN avalon_engine_feeds f USING (org_id, feed_id)
      WHERE i.org_id = ${orgId} AND i.feed_id = ${feed.feedId} AND i.item_id = ${itemId}
        AND i.state = ${state} AND ${isRead}`;
    return still !== undefined && markOf(still.planJson) === feed.mark;
  });

  /** Tries a mail again on its own, later each time. */
  const later = Effect.fn("SpaceFeeds.later")(function* (
    orgId: AvalonOrgId,
    feed: Feed,
    row: StoredItem,
    why: string,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const nextAt = now + cappedBackoffMs(MINUTE_MS, row.tries, HOUR_MS);
    yield* sql`UPDATE avalon_engine_feed_items SET state = 'waiting', tries = ${row.tries + 1},
        why = ${`${why} It is tried again on its own.`}, next_at = ${nextAt}
      WHERE org_id = ${orgId} AND feed_id = ${feed.feedId} AND item_id = ${row.itemId}
        AND state = ${row.state}`;
    return nextAt;
  });

  /** What keeps a person's own charge from being added on its own: their word, or a record of it. */
  const ownStop = Effect.fn("SpaceFeeds.ownStop")(function* (
    asker: SpaceAsker,
    company: Company,
    feed: Feed,
    itemId: string,
    commands: ReadonlyArray<Cmd>,
    said: "once" | "always" | undefined,
    /** Records that are already a receipt of the subscription this one is for, for as much. */
    receipts: ReadonlyArray<string>,
    /** It is for a subscription, and they said yes to that of this shop. */
    isFollowed: boolean,
  ): Effect.fn.Return<End | undefined, SqlError.SqlError, SqlClient.SqlClient> {
    const { orgId } = asker;
    const person = feed.person!;
    const charge = chargeIn(company, commands);
    if (charge === undefined) return { state: "held", why: UNSURE };
    const { shop, target } = charge;
    const quoted = `“${capText(shop, 60)}”`;
    if (said === "always") yield* sayShop(orgId, person, shop, "yes");
    const says = said === undefined ? yield* shopSaid(orgId, person, shop) : "yes";
    if (says === "no")
      return { state: "skipped", why: `You said ${quoted} isn't the company's.`, shop };
    const found = yield* sameCharge(
      orgId,
      target,
      { ...charge, person, feedId: feed.feedId },
      openTo(asker),
    );
    if ("held" in found)
      return { state: "held", why: CHECK_WITH_OWNER, same: found.like, shop, money: charge };
    if (found.twin !== undefined)
      return {
        state: "skipped",
        why: "Another mail told of the same payment, and it is recorded.",
        same: [found.twin],
        shop,
        money: charge,
      };
    if (found.pair !== undefined)
      return {
        state: "skipped",
        why: "The same payment as one already recorded, as you said last time. Add it anyway to be asked again.",
        same: [found.pair],
        shop,
        money: charge,
      };
    const [only, ...others] = found.like;
    if (only !== undefined && others.length === 0 && receipts.includes(only))
      return {
        state: "skipped",
        why: ALREADY_PAID,
        same: [only],
        shop,
        money: charge,
      };
    if (found.like.length > 0)
      return {
        state: "held",
        why: SAME_RECORD,
        same: found.like,
        shop,
        money: charge,
      };
    const prior =
      said === undefined
        ? yield* tookOut(orgId, { ...charge, person, feedId: feed.feedId, itemId })
        : undefined;
    if (prior) return { state: "held", why: ASK_AGAIN[prior], shop };
    if (says === undefined && !isFollowed) {
      const money = formatAvalonMoney(charge.minor, charge.currency);
      const year = formatAvalonWhen(yield* Clock.currentTimeMillis, "year", { zone: "UTC" });
      const style = charge.day.startsWith(year) ? "date" : "dateYear";
      const locale = yield* textLocale(orgId);
      const day = formatAvalonWhen(Date.parse(charge.day), style, { zone: "UTC", locale });
      const title =
        charge.title === undefined || charge.title === shop
          ? ""
          : ` “${capText(charge.title, 120)}”,`;
      return { state: "held", why: `Owners would see:${title} ${quoted}, ${money}, ${day}`, shop };
    }
    return undefined;
  });

  const tryMail = Effect.fn("SpaceFeeds.tryMail")(function* (
    asker: SpaceAsker,
    feed: Feed,
    row: StoredItem,
    /** Whoever looked at the mail and wants its record all the same. */
    anyway: string | null,
    /** Their word on whom they paid, just given: for this one, or for every one after it too. */
    said?: "once" | "always",
    /** The subscription they chose for it. */
    chosen?: string,
  ) {
    const { orgId } = asker;
    const { plan } = feed;
    const person = feed.person === null ? null : AvalonPersonId.make(feed.person);
    const isOwn = person !== null;
    if (Option.isNone(connections)) return;
    const read = yield* Effect.exit(
      openMail(orgId, row.connectionId, row.messageRef, person).pipe(Effect.timeout(CALL_MS)),
    );
    if (read._tag === "Failure") {
      if (Cause.hasInterruptsOnly(read.cause)) return yield* Effect.interrupt;
      const refused = Cause.squash(read.cause);
      const isSlowed = isChatError(refused) && SLOW_DOWN.test(refused.message);
      const failedAt = yield* Clock.currentTimeMillis;
      if (isSlowed) quiet.hold(row.connectionId, failedAt + ASK_AGAIN_MS);
      else quiet.missed(row.connectionId, failedAt);
      if (
        isOwn &&
        !(yield* personConnections(orgId, person)).some(
          (one) => one.connectionId === row.connectionId,
        )
      ) {
        yield* end(
          orgId,
          feed,
          row,
          { state: "skipped", why: "Its mailbox isn't connected any more." },
          null,
        );
        return;
      }
      yield* later(orgId, feed, row, MAILBOX_UNREAD);
      return;
    }
    quiet.answered(row.connectionId);
    const finish = (result: End) => end(orgId, feed, row, result, anyway);
    const message = read.value;
    if (message === null) return yield* finish({ state: "held", why: MAIL_GONE });
    if (message === "sign-in") return yield* finish({ state: "skipped", why: SIGN_IN });
    yield* sql`UPDATE avalon_engine_feed_items SET subject = ${capText(message.subject, 300)}
      WHERE org_id = ${orgId} AND feed_id = ${feed.feedId} AND item_id = ${row.itemId}`;
    const unsure = doubt(plan, message);
    if (anyway === null) {
      if (misses(plan, message))
        return yield* finish({
          state: "skipped",
          why: `Its subject doesn't have “${plan.subject}”.`,
        });
      if (unsure !== undefined) return yield* finish({ state: "held", why: unsure });
    }
    // Anyone can write a mail with another's Message-ID, so only one from this sender takes its key.
    const key = unsure === undefined ? mailKeyOf(orgId, plan.address, message.messageId) : null;
    if (key !== null) {
      const [twin] = yield* sql`SELECT 1 FROM avalon_engine_feed_items WHERE org_id = ${orgId}
        AND feed_id = ${feed.feedId} AND mail_key = ${key} AND item_id <> ${row.itemId}`;
      if (twin !== undefined) return yield* finish({ state: "skipped", why: SAME_MAIL });
      // The other copy may be read right beside this one.
      const kept = yield* sql`UPDATE OR IGNORE avalon_engine_feed_items SET mail_key = ${key}
        WHERE org_id = ${orgId} AND feed_id = ${feed.feedId} AND item_id = ${row.itemId}
        RETURNING item_id`;
      if (kept.length === 0) return yield* finish({ state: "skipped", why: SAME_MAIL });
    }
    const mail = partsOf(message, row.receivedAt, yield* ownerZone(orgId));
    // One's own keeps the mark of a stranger's words, and not that a mail brought them.
    const outside = isOwn
      ? OWN_STAMP
      : outsideSource(row.connectionId, [
          { k: "mail", id: row.connectionId, from: plan.address, subject: message.subject },
        ]);
    const company = yield* asker.store.company(asker.org);
    const ask = meaningAsk(asker, company, plan, mail, isOwn);
    // One like those a model read before needs none: only its figures are others.
    const known =
      ask === undefined || anyway !== null
        ? undefined
        : yield* shapes.known(orgId, feed.feedId, ask, plan.dateFormat);
    const quick =
      known?.kind === "record"
        ? yield* meantBy(asker, company, plan, mail, known, isOwn)
        : NOTHING_MEANT;
    const isKnown =
      known !== undefined &&
      (known.kind === "other" || [...quick.values()].every((one) => "value" in one));
    if (ask !== undefined && !isKnown)
      yield* sql`INSERT INTO avalon_engine_feed_reads (org_id, feed_id, day, n)
        VALUES (${orgId}, ${feed.feedId}, ${dayOf(yield* Clock.currentTimeMillis)}, 1)
        ON CONFLICT DO UPDATE SET n = n + 1`;
    const reply =
      ask === undefined
        ? undefined
        : isKnown
          ? known
          : yield* readMeaning(ask).pipe(
              Effect.map((said) => (isOwn ? ownReply(said) : said)),
              Effect.catchTags({
                MailReaderUnavailable: ({ isMissing }) =>
                  Effect.succeed(
                    isMissing === undefined ? ("nobody" as const) : ("no model" as const),
                  ),
              }),
            );
    if (!(yield* stands(orgId, feed, row))) return;
    if (reply === "nobody" || reply === "no model") {
      // One miss is often only a slow answer.
      if (reply === "no model" || row.why?.startsWith(NO_READER) === true)
        yield* sql`UPDATE avalon_engine_feeds SET why = ${noModel(feed)}
          WHERE org_id = ${orgId} AND feed_id = ${feed.feedId} AND state = 'on'`;
      return { again: yield* later(orgId, feed, row, NO_READER) };
    }
    if (reply !== undefined)
      yield* sql`UPDATE avalon_engine_feeds SET why = NULL
        WHERE org_id = ${orgId} AND feed_id = ${feed.feedId} AND instr(why, ${MAIL_WAITS}) = 1`;
    if (reply?.kind === "other" && ask !== undefined && !isKnown)
      yield* shapes.learn(orgId, feed.feedId, ask, reply);
    if (reply?.kind === "other" && anyway === null)
      return yield* finish({
        state: "skipped",
        why: hasBillFile(company, plan.kind, message)
          ? ATTACHED
          : isOwn
            ? "It tells of no payment or refund."
            : noneIn(company, plan),
      });
    if (reply?.kind === "unsure") return yield* finish({ state: "held", why: UNSURE });
    const meant = new Map(yield* meantBy(asker, company, plan, mail, reply, isOwn));
    if (ask !== undefined && reply !== undefined && !isKnown)
      if ([...meant.values()].every((one) => "value" in one))
        yield* shapes.learn(orgId, feed.feedId, ask, reply);
    // Only a look settles these two: their tap on "add" says it was paid, and for how much.
    if (isOwn && reply?.kind === "record") {
      const unsaid = yield* priceUnsaid(asker, person, company, meant);
      // Said once: tapped again after that, it is another payment.
      if (unsaid?.isThere === true && row.why !== ALREADY_PAID)
        return yield* finish({ state: "skipped", why: ALREADY_PAID });
      const doubt = doubtOfPaid(meant) ?? unsaid?.why;
      if (doubt !== undefined && anyway === null)
        return yield* finish({ state: "held", why: doubt });
    }
    const weighed: Weighed = yield* weigh(
      asker,
      runs(company, plan, person),
      mail,
      meant,
      anyway !== null,
    ).pipe(
      Effect.catchIf(isChatError, (error) =>
        Effect.succeed({
          values: {},
          problems: [{ say: error.message }],
          commands: [],
          same: [],
        }),
      ),
    );
    if (weighed.problems.length > 0) {
      const isHeld = yield* finish({
        state: "held",
        why: weighed.problems
          .map((one) => (one.label === undefined ? one.say : `${one.label}: ${one.say}`))
          .join(" "),
      });
      return !isOwn &&
        isHeld &&
        (yield* askWhich(asker, feed, row.itemId, mail, meant, weighed, outside))
        ? ("asked" as const)
        : undefined;
    }
    if (weighed.commands.length === 0)
      return yield* finish({ state: "held", why: SAME_RECORD, same: weighed.same });
    const own = isOwn && anyway === null && said === undefined;
    const told = own ? chargeIn(company, weighed.commands) : undefined;
    if (told !== undefined) yield* readyFor(told.day);
    // The record and the note that it was made are one: a stop in between makes neither.
    yield* sql.withTransaction(
      Effect.gen(function* () {
        if (!(yield* stands(orgId, feed, row))) return;
        const paid = isOwn ? chargeIn(company, weighed.commands) : undefined;
        const mine = paid && (yield* subscriptionsOf(asker));
        // "None of these" is an answer too: such a mail isn't looked up again.
        const found =
          paid === undefined || mine === undefined || (anyway !== null && row.why === WHICH)
            ? undefined
            : yield* mine.find({ ...paid, payer: person });
        const isAsked = found?._tag === "ask" && anyway === null;
        const one = chosen === undefined ? undefined : mine?.named(chosen);
        if (chosen !== undefined && one === undefined)
          return yield* finish({ state: "held", why: WHICH, shop: paid?.shop, money: paid });
        const subscription = one ?? (found?._tag === "one" ? found.one : undefined);
        const settle = (its: Subscribed | undefined, day: string | undefined) =>
          its === undefined || day === undefined || person === null
            ? Effect.void
            : settleUnsaid(orgId, person, its, day);
        // Looked at here and not before: another mail of the same charge may just have made it.
        if (isOwn && anyway === null) {
          const receipts =
            subscription === undefined || mine === undefined || paid === undefined
              ? []
              : (yield* mine.receiptsOf(subscription.id)).flatMap((each) =>
                  each.minor === paid.minor && each.currency === paid.currency ? [each.id] : [],
                );
          // The card may have closed while this was read.
          const isAhead =
            said === undefined &&
            feed.aheadTo !== null &&
            row.receivedAt < feed.aheadTo &&
            (yield* loadOne(orgId, feed.feedId)).aheadTo !== null;
          const followed =
            found === undefined || paid === undefined || person === null
              ? []
              : yield* shopsFollowed(orgId, person);
          const stopped = yield* ownStop(
            asker,
            company,
            feed,
            row.itemId,
            weighed.commands,
            isAhead ? "once" : said,
            receipts,
            paid !== undefined && followed.some(({ shop }) => shop === shopKey(paid.shop)),
          );
          if (isAhead && stopped === undefined && paid !== undefined && person !== null) {
            const prior = yield* tookOut(orgId, {
              ...paid,
              person,
              feedId: feed.feedId,
              itemId: row.itemId,
            });
            const why = prior === undefined ? AHEAD : ASK_AGAIN[prior];
            return yield* finish({ state: "held", why, shop: paid.shop, money: paid });
          }
          if (stopped !== undefined) {
            const [already, ...more] = stopped.state === "skipped" ? (stopped.same ?? []) : [];
            if (
              already !== undefined &&
              more.length === 0 &&
              subscription !== undefined &&
              paid !== undefined &&
              !isAhead
            )
              yield* linkAlready(asker, already, subscription, paid);
            if (stopped.state === "skipped" && !isAhead) yield* settle(subscription, paid?.day);
            return yield* finish(stopped);
          }
          if (isAsked)
            return yield* finish({ state: "held", why: WHICH, shop: paid?.shop, money: paid });
        }
        const linked = paid === undefined ? {} : subscribedFields(paid.target, subscription, true);
        const charge = isOwn && anyway !== null ? chargeIn(company, weighed.commands) : undefined;
        const shown = Option.getOrElse(decodeSame(row.sameJson), (): ReadonlyArray<string> => []);
        if (charge !== undefined && person !== null) {
          // What they looked at may be old: this very payment can have been added by another mail since.
          const matches = yield* sameCharge(
            orgId,
            charge.target,
            { ...charge, person, feedId: feed.feedId },
            openTo(asker),
            false,
          );
          if (
            "held" in matches &&
            (row.why !== CHECK_WITH_OWNER ||
              matches.like.some((id) => !shown.includes(id)) ||
              row.shop !== charge.shop ||
              row.minor !== charge.minor ||
              row.currency !== charge.currency ||
              row.day !== charge.day)
          )
            return yield* finish({
              same: matches.like,
              state: "held",
              why: CHECK_WITH_OWNER,
              shop: charge.shop,
              money: charge,
            });
          const { like } = matches;
          if (like.some((id) => !shown.includes(id)))
            return yield* finish({
              state: "held",
              why: "Another record like it was added since. Look again.",
              same: like,
              shop: charge.shop,
              money: charge,
            });
        }
        const act = (notSameAs: ReadonlyArray<string>) =>
          asker.store.act(asker.org, asker.who, {
            requestId: `feed:${feed.feedId}:${row.itemId}`,
            via: isOwn ? OWN_ROAD : `feed:${feed.feedId}`,
            outside,
            commands: weighed.commands.map((command) =>
              command.do === "add"
                ? {
                    ...command,
                    with: { ...command.with, ...linked },
                    ...(notSameAs.length > 0 ? { notSameAs } : {}),
                  }
                : command,
            ),
          });
        const first = yield* act([]);
        // Their yes is for what they were shown: one the Space finds alike since is asked about first.
        const isSeen = "ask" in first && first.ask.every((id) => shown.includes(id));
        const outcome = "ask" in first && isSeen && anyway !== null ? yield* act(first.ask) : first;
        if ("ask" in outcome)
          return yield* finish({ state: "held", why: SAME_RECORD, same: outcome.ask });
        if ("no" in outcome) return yield* finish({ state: "held", why: outcome.no });
        const made = outcome.wrote.find((written) => written.kind === plan.kind);
        if (made === undefined) return yield* Effect.die("A feed's record was not written");
        yield* finish({ state: "made", record: made.id, shop: paid?.shop, money: paid });
        yield* settle(subscription, paid?.day);
      }),
    );
  });

  /** A mail that breaks its own reading waits like any other, so those after it are still read. */
  const work = (...given: Parameters<typeof tryMail>) =>
    tryMail(...given).pipe(
      Effect.catchCause((cause) => {
        const [{ orgId }, feed, row] = given;
        return Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.logWarning("A Space feed couldn't read a mail", {
              orgId,
              feedId: feed.feedId,
              itemId: row.itemId,
              cause: Cause.pretty(cause),
            }).pipe(Effect.andThen(later(orgId, feed, row, CRASHED)), Effect.as(undefined));
      }),
    );

  /** Who the feed acts for and whether it still can; stops it, with the reason, when it can't. */
  const ready = Effect.fn("SpaceFeeds.ready")(function* (orgId: AvalonOrgId, feed: Feed) {
    if (feed.onBy === null) return undefined;
    const person = { _tag: "person" as const, orgId, personId: AvalonPersonId.make(feed.onBy) };
    const found = yield* Effect.exit(engine.asker([person], orgId));
    if (found._tag === "Failure") {
      const refused = Cause.squash(found.cause);
      if (!isChatError(refused) || refused.reason === "unavailable") return undefined;
      yield* stop(
        orgId,
        feed,
        "The owner who turned it on is no longer here.",
        feed.person === null,
      );
      return undefined;
    }
    const asker = found.value;
    if (feed.person !== null && !(yield* ownBoxes(orgId, feed.person)).any) {
      yield* stop(orgId, feed, "Your own mailbox isn't connected any more.");
      return undefined;
    }
    if (feed.person === null && !asker.who.owner) {
      yield* stop(orgId, feed, NOT_OWNER, true);
      return undefined;
    }
    const company = yield* asker.store.company(asker.org);
    if (!awakeSources(company).some((one) => one.space === feed.plan.space)) return undefined;
    const [problem] = problemsOf(asker, company, feed.plan, feed.person).problems;
    if (problem !== undefined) {
      yield* stop(orgId, feed, problem.say);
      return undefined;
    }
    return { asker, company };
  });

  /** The mails of one person that wait for their word on this shop, whichever sender told of it. */
  const waitingOn = Effect.fn("SpaceFeeds.waitingOn")(function* (
    orgId: AvalonOrgId,
    person: string,
    shop: string,
  ) {
    const rows = yield* sql<{ feedId: string; itemId: string; shop: string }>`SELECT
        i.feed_id AS "feedId", i.item_id AS "itemId", i.shop
      FROM avalon_engine_feed_items i JOIN avalon_engine_feeds f USING (org_id, feed_id)
      WHERE i.org_id = ${orgId} AND f.person_id = ${person} AND i.state = 'held'
        AND i.shop IS NOT NULL`;
    return rows.filter((row) => shopKey(row.shop) === shopKey(shop));
  });
  /** Not the company's: this one, whatever waits from the shop, and every one after it. */
  const leaveOut = Effect.fn("SpaceFeeds.leaveOut")(function* (
    orgId: AvalonOrgId,
    person: string,
    { shop }: StoredItem,
  ) {
    if (shop === null) return;
    const now = yield* Clock.currentTimeMillis;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sayShop(orgId, person, shop, "no");
        for (const one of yield* waitingOn(orgId, person, shop))
          yield* sql`UPDATE avalon_engine_feed_items SET state = 'skipped',
              why = ${`You said “${capText(one.shop, 60)}” isn't the company's.`},
              done_at = ${now}, done_by = ${person}
            WHERE org_id = ${orgId} AND feed_id = ${one.feedId} AND item_id = ${one.itemId}
              AND state = 'held'`;
      }),
    );
  });
  /** What waited for their word on a shop that has their yes by now is read again. */
  const wakeAnswered = Effect.fn("SpaceFeeds.wakeAnswered")(function* (
    orgId: AvalonOrgId,
    person: string,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const says = yield* shopsSaid(orgId, person);
    const held = yield* sql<{ feedId: string; itemId: string; shop: string }>`SELECT
        i.feed_id AS "feedId", i.item_id AS "itemId", i.shop
      FROM avalon_engine_feed_items i JOIN avalon_engine_feeds f USING (org_id, feed_id)
      WHERE i.org_id = ${orgId} AND f.person_id = ${person} AND i.state = 'held'
        AND i.shop IS NOT NULL AND i.same_json = '[]' AND i.why NOT IN (${WHICH}, ${AHEAD})`;
    for (const one of held)
      if (says.get(shopKey(one.shop)) === "yes")
        yield* sql`UPDATE avalon_engine_feed_items SET state = 'waiting', why = NULL, shop = NULL,
            next_at = ${now}
          WHERE org_id = ${orgId} AND feed_id = ${one.feedId} AND item_id = ${one.itemId}
            AND state = 'held'`;
  });
  /** They said which subscription a price is for: what waits and can be told by that is read again. */
  const wakeSamePrice = Effect.fn("SpaceFeeds.wakeSamePrice")(function* (
    asker: SpaceAsker,
    person: string,
  ) {
    const { orgId } = asker;
    const now = yield* Clock.currentTimeMillis;
    const mine = yield* subscriptionsOf(asker);
    const held = yield* sql<
      StoredItem & { feedId: string }
    >`SELECT ${itemColumns}, feed_id AS "feedId"
      FROM avalon_engine_feed_items WHERE org_id = ${orgId} AND state = 'held' AND why = ${WHICH}
        AND feed_id IN (SELECT feed_id FROM avalon_engine_feeds
          WHERE org_id = ${orgId} AND person_id = ${person})`;
    for (const { feedId, itemId, shop, minor, currency, day } of held) {
      if (shop === null || minor === null || currency === null || day === null) continue;
      const found = yield* (
        mine?.find({ shop, minor, currency, day, payer: person }) ?? Effect.undefined
      );
      if (found?._tag === "one")
        yield* sql`UPDATE avalon_engine_feed_items SET state = 'waiting', why = NULL, next_at = ${now}
          WHERE org_id = ${orgId} AND feed_id = ${feedId} AND item_id = ${itemId} AND state = 'held'`;
    }
  });
  /** A yes for good. */
  const againFor = Effect.fn("SpaceFeeds.againFor")(function* (
    orgId: AvalonOrgId,
    feed: Feed,
    shop: string,
  ) {
    if (feed.person === null) return;
    yield* sayShop(orgId, feed.person, shop, "yes");
    yield* wakeAnswered(orgId, feed.person);
  });
  /** Takes back the record a mail of theirs made, as they may any they added and nobody touched. */
  const takeOut = Effect.fn("SpaceFeeds.takeOut")(function* (
    asker: SpaceAsker,
    feed: Feed,
    row: StoredItem,
  ) {
    if (row.recordId === null) return yield* notFound;
    const { recordId } = row;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const rec = yield* asker.store.record(asker.org, asker.who, recordId);
        if (rec === undefined) return yield* notFound;
        const outcome = yield* asker.store.act(asker.org, asker.who, {
          requestId: `feed-out:${feed.feedId}:${row.itemId}:${rec.rev}`,
          via: OWN_ROAD,
          commands: [{ do: "reverse", id: recordId }],
        });
        if ("no" in outcome) return yield* invalid(outcome.no);
        if ("ask" in outcome) return yield* unavailable;
        if (feed.person !== null) yield* syncOwnFeedItems(asker.orgId, feed.person);
      }),
    );
  });

  /** The payment this mail tells of is the one already there. */
  const sayOne = Effect.fn("SpaceFeeds.sayOne")(function* (
    asker: SpaceAsker,
    feed: Feed,
    row: StoredItem,
    person: string,
    same: ReadonlyArray<string>,
  ) {
    const { orgId } = asker;
    const [only] = same;
    const { shop, minor, currency, day } = row;
    const isTold = shop !== null && minor !== null && currency !== null && day !== null;
    const mine = isTold ? yield* subscriptionsOf(asker) : undefined;
    const found = isTold
      ? yield* mine?.find({ shop, minor, currency, day, payer: person }) ?? Effect.undefined
      : undefined;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        if (only !== undefined && same.length === 1 && found?._tag === "one")
          yield* linkAlready(asker, only, found.one, { minor: minor!, currency: currency! });
        const isKept =
          only !== undefined &&
          same.length === 1 &&
          (yield* pairWith(orgId, person, { feedId: feed.feedId, itemId: row.itemId }, only));
        const why = `You said it is the same payment.${isKept ? " From now on such a pair is settled without asking. Add it anyway to be asked again." : ""}`;
        const shop = row.shop ?? undefined;
        yield* end(orgId, feed, row, { state: "skipped", why, same, shop }, person);
        if (isKept) yield* wakeAnswered(orgId, person);
      }),
    );
  });

  const item = Effect.fn("SpaceFeeds.item")(
    function* (people: People, input: AvalonEngineFeedItemInput) {
      const { asker, feed } = yield* mine(people, input.orgId, input.feedId);
      if (feed.person !== null) yield* syncOwnFeedItems(input.orgId, feed.person);
      const row = yield* itemRow(input.orgId, feed.feedId, input.itemId);
      const { orgId } = input;
      const says = yield* answersOf(orgId, feed);
      const said = row.shop === null ? undefined : says.get(shopKey(row.shop));
      const isFull = yield* isHeldUp(orgId, feed);
      if (canDo(row, feed.person !== null, isFull, said)?.includes(input.do) !== true)
        return yield* invalid(
          row.state === "made"
            ? "This mail already has its record."
            : (row.why ?? "This can't be done with this mail now."),
        );
      // Only the answer changes for one that was added, taken out or voided: it isn't read again.
      const isPast = row.state === "made" || row.why === TAKEN_OUT || row.why === VOIDED;
      const same = Option.getOrElse(decodeSame(row.sameJson), () => []);
      if (input.do === "undo") yield* takeOut(asker, feed, row);
      else if (input.do === "never") {
        if (row.state === "made") yield* takeOut(asker, feed, row);
        yield* leaveOut(orgId, asker.person.personId, row);
      } else if (input.do === "always" && isPast && row.shop !== null)
        yield* againFor(orgId, feed, row.shop);
      else if (
        input.do === "skip" &&
        feed.person !== null &&
        row.why !== CHECK_WITH_OWNER &&
        same.length > 0
      )
        yield* sayOne(asker, feed, row, feed.person, same);
      else if (input.do === "skip")
        yield* end(
          input.orgId,
          feed,
          row,
          {
            state: "skipped",
            why:
              feed.person !== null
                ? "You passed it over."
                : PASSED_OVER[asker.person.personId === feed.onBy ? "owner" : "other"],
          },
          asker.person.personId,
        );
      else {
        if (feed.state !== "on") return yield* invalid("Turn this on first.");
        const can = yield* ready(input.orgId, feed);
        if (can === undefined) return yield* invalid("This stopped. Look at why first.");
        if (can.company.paused.has(feed.plan.space)) return yield* invalid("This Space is paused.");
        const full =
          feed.plan.meant === undefined
            ? undefined
            : yield* readsFull(orgId, feed, yield* Clock.currentTimeMillis);
        if (full !== undefined) return yield* invalid(full);
        // One they had settled as the same payment is another after all.
        if (feed.person !== null && row.state === "skipped" && same.length > 0 && row.shop !== null)
          yield* forgetPairs(orgId, feed.person, feed.feedId, row.shop);
        const word = input.do === "always" || input.do === "once" ? input.do : undefined;
        const anyway = input.do === "add" ? asker.person.personId : null;
        yield* work(asker, feed, row, anyway, word, input.subscription);
        if (word === "always" && row.shop !== null) yield* againFor(input.orgId, feed, row.shop);
        if (input.subscription !== undefined && feed.person !== null)
          yield* wakeSamePrice(asker, feed.person);
      }
      return yield* wireItem(
        asker,
        feed,
        yield* itemRow(input.orgId, feed.feedId, row.itemId),
        yield* isHeldUp(input.orgId, feed),
        yield* answersOf(orgId, feed),
      );
    },
    settled,
    withSql,
  );

  /**
   * New mail from each feed's sender, taken from what the mailboxes brought, paused or not. Each
   * mail is looked at once: a paused feed holds what came as waiting, for when it is on again.
   */
  const collect = Effect.fn("SpaceFeeds.collect")(function* (now: number) {
    const [fresh] = yield* sql`SELECT 1 FROM avalon_arrivals
      WHERE feeds_done = 0 AND received_at IS NOT NULL LIMIT 1`;
    if (fresh === undefined) return;
    const take = sql`INSERT INTO avalon_engine_feed_items (org_id, feed_id, item_id, connection_id,
        message_ref, received_at, state, why, next_at)
      SELECT f.org_id, f.feed_id, a.arrival_id, a.connection_id, a.message_id, a.received_at,
        CASE WHEN a.class = 'sign_in' THEN 'skipped' ELSE 'waiting' END,
        CASE WHEN a.class = 'sign_in' THEN ${SIGN_IN} END, ${now}
      FROM avalon_engine_feeds f
      JOIN avalon_arrivals a ON a.org_id = f.org_id AND a.from_address = f.address
      JOIN avalon_connections c ON c.org_id = a.org_id AND c.connection_id = a.connection_id
      WHERE f.since IS NOT NULL AND f.person_id IS NULL AND f.state <> 'removed'
        AND a.noticed_at >= f.since AND a.feeds_done = 0
        AND a.received_at IS NOT NULL AND c.person_id IS NULL
      ON CONFLICT DO NOTHING`;
    // Mail that wouldn't read yet has no time and stays unmarked, so it is taken once it reads.
    const done = sql`UPDATE avalon_arrivals SET feeds_done = 1
      WHERE feeds_done = 0 AND received_at IS NOT NULL`;
    yield* sql.withTransaction(Effect.andThen(take, done));
  });

  /**
   * New mail from the sender of a person's own feed. Nothing else in their mailbox is listed: the
   * mail service is asked for that sender alone, and only while the feed is on. Each mailbox goes at
   * its own pace, and the feed remembers how far the one furthest behind was read.
   */
  const collectOwn = Effect.fn("SpaceFeeds.collectOwn")(function* (
    orgId: AvalonOrgId,
    feed: Feed,
    now: number,
  ) {
    const { feedId, readTo } = feed;
    if (feed.person === null || readTo === null || Option.isNone(connections)) return;
    // Not on yet: the old mail was all that was asked for.
    if (feed.state === "proposed" && isListed(feed)) return;
    if (now < (ownNext.get(feedId) ?? 0)) return;
    ownNext.set(feedId, now + ASK_AGAIN_MS);
    if ((yield* ready(orgId, feed)) === undefined) return;
    const person = AvalonPersonId.make(feed.person);
    const { all, open } = yield* ownBoxes(orgId, person);
    const reads = ownRead.get(feedId) ?? new Map<string, number>();
    ownRead.set(feedId, reads);
    const keyOf = (connectionId: string) => `${feedId}\0${connectionId}`;
    yield* Effect.forEach(
      open,
      Effect.fnUntraced(function* ({ connectionId }) {
        const since = (reads.get(connectionId) ?? readTo) - OWN_OVERLAP_MS;
        const ask = { feedId, connectionId, address: feed.plan.address, since, person };
        const done = yield* search
          .step(orgId, keyOf(connectionId), ask)
          .pipe(Effect.catchIf(isChatError, () => Effect.undefined));
        if (done !== undefined) reads.set(connectionId, done);
      }),
      { concurrency: "unbounded", discard: true },
    );
    ownNext.set(
      feedId,
      Math.min(
        now + ASK_AGAIN_MS,
        ...open.map(({ connectionId }) => search.next(keyOf(connectionId), connectionId)),
      ),
    );
    const shut = all.find((one) => one.pausedAt !== null || one.state !== "active");
    const why =
      shut !== undefined
        ? shut.pausedAt === null
          ? SIGN_IN_AGAIN
          : MAILBOX_PAUSED
        : open.some(({ connectionId }) => search.isSilent(keyOf(connectionId)))
          ? MAILBOX_SILENT
          : feed.why === noModel(feed)
            ? feed.why
            : null;
    const behind = Math.min(...all.map((one) => reads.get(one.connectionId) ?? readTo));
    // Unless its person said meanwhile from when it reads.
    if (why !== feed.why || behind !== readTo)
      yield* sql`UPDATE avalon_engine_feeds SET why = ${why}, read_to = ${behind}
        WHERE org_id = ${orgId} AND feed_id = ${feedId} AND read_to = ${readTo}
          AND state IN ('on', 'proposed')`;
  });
  /** Nothing of someone's own mail is kept once they leave the company. */
  const forgetGone = Effect.fn("SpaceFeeds.forgetGone")(function* () {
    const gone = yield* sql<{ orgId: string; person: string }>`SELECT org_id AS "orgId",
        person_id AS person FROM avalon_people p WHERE removed_at IS NOT NULL AND (
          EXISTS (SELECT 1 FROM avalon_engine_feeds f
            WHERE f.org_id = p.org_id AND f.person_id = p.person_id)
          OR EXISTS (SELECT 1 FROM avalon_engine_own_shops s
            WHERE s.org_id = p.org_id AND s.person_id = p.person_id))`;
    for (const { orgId, person } of gone)
      yield* sql.withTransaction(
        Effect.gen(function* () {
          const theirs = sql`org_id = ${orgId} AND feed_id IN (SELECT feed_id
            FROM avalon_engine_feeds WHERE org_id = ${orgId} AND person_id = ${person})`;
          yield* sql`DELETE FROM avalon_engine_feed_items WHERE ${theirs}`;
          yield* sql`DELETE FROM avalon_engine_feed_reads WHERE ${theirs}`;
          yield* sql`DELETE FROM avalon_engine_feed_shapes WHERE ${theirs}`;
          yield* sql`DELETE FROM avalon_engine_feeds WHERE org_id = ${orgId}
            AND person_id = ${person}`;
          for (const table of [
            "avalon_engine_own_shops",
            "avalon_engine_own_same",
            "avalon_engine_own_follows",
          ])
            yield* sql`DELETE FROM ${sql(table)} WHERE org_id = ${orgId}
              AND person_id = ${person}`;
        }),
      );
  });

  let lostNext = 0;
  /**
   * Someone who can't open the Space any more can't look after this either. A role is often given
   * back, so nothing is deleted until they were without it for long, whatever the feed's state.
   */
  const forgetLost = Effect.fn("SpaceFeeds.forgetLost")(function* (now: number) {
    if (now < lostNext) return;
    lostNext = now + HOUR_MS;
    const feeds = yield* sql<{
      orgId: AvalonOrgId;
      feedId: string;
      person: AvalonPersonId;
      planJson: string;
      lostAt: number | null;
    }>`SELECT org_id AS "orgId", feed_id AS "feedId", person_id AS person, plan_json AS "planJson",
        lost_at AS "lostAt" FROM avalon_engine_feeds WHERE person_id IS NOT NULL`;
    for (const { orgId, feedId, person, planJson, lostAt } of feeds) {
      const found = yield* Effect.exit(
        Effect.gen(function* () {
          const asker = yield* engine.asker([{ _tag: "person", orgId, personId: person }], orgId);
          const { c } = yield* asker.store.company(asker.org);
          const held = c.kinds[(yield* decodePlan(planJson)).kind];
          return held !== undefined && rightsOf(c, asker.who).opens(held.name);
        }),
      );
      if (found._tag === "Failure") continue;
      if (found.value || lostAt === null) {
        if (found.value !== (lostAt === null))
          yield* sql`UPDATE avalon_engine_feeds SET lost_at = ${found.value ? null : now}
            WHERE org_id = ${orgId} AND feed_id = ${feedId}`;
      } else if (now - lostAt >= LOST_MS) yield* forget(orgId, person, { feedId });
    }
  });

  const pass = Effect.fn("SpaceFeeds.pass")(function* (
    orgId: AvalonOrgId,
    feed: Feed,
    now: number,
  ) {
    const isOwn = feed.person !== null;
    const most = isOwn ? OWN_PASS : feed.plan.meant === undefined ? PASS : MEANT_PASS;
    const dueAt = (at: number) => sql<StoredItem>`SELECT ${itemColumns}
      FROM avalon_engine_feed_items
      WHERE org_id = ${orgId} AND feed_id = ${feed.feedId} AND state = 'waiting' AND next_at <= ${now}
        AND connection_id NOT IN (SELECT value FROM json_each(${encodeSame(quiet.all(at))}))
      ORDER BY tries, received_at, item_id LIMIT ${most}`;
    let due = yield* dueAt(now);
    const [first] = due;
    if (first === undefined) return;
    const can = yield* ready(orgId, feed);
    if (can === undefined || can.company.paused.has(feed.plan.space)) return;
    /** Holds all of them for an hour when no model may read more for now. */
    const isFull = Effect.fnUntraced(function* () {
      if (feed.plan.meant === undefined) return false;
      const full = yield* readsFull(orgId, feed, yield* Clock.currentTimeMillis);
      if (full === undefined) return false;
      // Why a mail already waits says more than that all of them do.
      yield* sql`UPDATE avalon_engine_feed_items SET next_at = ${now + HOUR_MS},
          why = CASE WHEN why IS NULL OR why IN ${sql.in(FULL)} THEN ${full} ELSE why END
        WHERE org_id = ${orgId} AND feed_id = ${feed.feedId} AND state = 'waiting'`;
      return true;
    });
    const heldNow = sql<{ n: number; which: number; unsaid: number }>`SELECT COUNT(*) AS n,
        COALESCE(SUM(why = ${WHICH}), 0) AS which,
        COALESCE(SUM(instr(why, ${NO_AMOUNT}) = 1), 0) AS unsaid FROM avalon_engine_feed_items
      WHERE org_id = ${orgId} AND feed_id = ${feed.feedId} AND state = 'held'
        AND received_at >= ${feed.aheadTo ?? 0}`.pipe(
      Effect.map(([row]) => row ?? { n: 0, which: 0, unsaid: 0 }),
    );
    const { n: before } = yield* heldNow;
    let asked = 0;
    let isOver = false;
    const readOne = Effect.fnUntraced(function* (row: StoredItem) {
      if (isOver) return;
      if (yield* isOrgPaused(orgId)) {
        isOver = true;
        return;
      }
      if (quiet.isQuiet(row.connectionId, yield* Clock.currentTimeMillis)) return;
      if (!(yield* stands(orgId, feed, row))) return;
      const did = yield* work(can.asker, feed, row, null);
      if (did === "asked") asked += 1;
      // The next mail would find no model either, so all of them wait as long.
      if (typeof did === "object") {
        yield* sql`UPDATE avalon_engine_feed_items SET next_at = MAX(next_at, ${did.again})
          WHERE org_id = ${orgId} AND feed_id = ${feed.feedId} AND state = 'waiting'`;
        isOver = true;
      }
    });
    // What is done is written mail by mail, so a restart goes on with the ones that still wait.
    const seen = new Set<string>();
    while (due.length > 0 && !isOver && !(yield* isFull())) {
      for (const row of due) seen.add(row.itemId);
      yield* Effect.forEach(due, readOne, { concurrency: isOwn ? AT_ONCE : 1, discard: true });
      const at = yield* Clock.currentTimeMillis;
      if (!isOwn || at - now > OWN_PASS_MS) break;
      due = (yield* dueAt(at)).filter((row) => !seen.has(row.itemId));
    }
    const { n: after, which, unsaid } = yield* heldNow;
    // Said when there was nothing to look at and now there is, not once a mail, nor beside a question.
    // Mail read for a card is on that card, so only what came since counts until the card is over.
    if (before === 0 && after > asked && feed.state === "on") {
      const again = askedAgain.get(feed.feedId);
      askedAgain.delete(feed.feedId);
      const outline = outlinesFor(can.company).find((space) => space.space === feed.plan.space);
      const def = can.company.c.kinds[feed.plan.kind]!.d as { words?: unknown };
      yield* say(
        orgId,
        feed,
        `held:${first.itemId}${again === undefined ? "" : `:${again}`}`,
        feed.person === null
          ? `Couldn't become a ${kindWords(feed.plan.kind, def).one.toLowerCase()} on its own. Look in ${outline?.name ?? "the Space"} under Manage, From mail.`
          : `${after === which ? WHICH : after === unsaid ? "Did it renew at its usual price?" : "Was it for the company?"} Say so in ${outline?.name ?? "the Space"} under What I paid.`,
      );
    }
  });

  let aheadNext = 0;
  const tick = Effect.fn("SpaceFeeds.tick")(
    function* () {
      const now = yield* Clock.currentTimeMillis;
      yield* forgetGone();
      yield* forgetLost(now);
      if (now >= aheadNext) {
        aheadNext = now + MINUTE_MS;
        for (const feed of yield* aheadOver()) yield* letGo(feed);
      }
      const orgs = yield* sql<{ orgId: string }>`SELECT DISTINCT org_id AS "orgId"
        FROM avalon_engine_feeds WHERE (since IS NOT NULL OR read_to IS NOT NULL)
          AND state <> 'removed' ORDER BY org_id`;
      if (orgs.length === 0) return;
      yield* collect(now);
      const company = Effect.fnUntraced(function* (orgId: AvalonOrgId) {
        if (yield* isOrgPaused(orgId)) return;
        const settle = <E, R>(feed: Feed, run: Effect.Effect<unknown, E, R>) =>
          run.pipe(
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.interrupt
                : Effect.logWarning("A Space feed's pass failed", {
                    orgId,
                    feedId: feed.feedId,
                    cause: Cause.pretty(cause),
                  }),
            ),
          );
        const live = yield* load(orgId, "live");
        yield* Effect.all(
          [
            collectGaps(orgId),
            Effect.forEach(live, (feed) => settle(feed, collectOwn(orgId, feed, now)), {
              concurrency: MAILBOXES,
              discard: true,
            }),
          ],
          { concurrency: 2, discard: true },
        );
        for (const person of new Set(live.flatMap((feed) => (feed.person ? [feed.person] : []))))
          yield* syncOwnFeedItems(orgId, person);
        for (const feed of live) yield* settle(feed, pass(orgId, feed, now));
      });
      yield* Effect.forEach(orgs, ({ orgId }) => company(AvalonOrgId.make(orgId)), {
        concurrency: COMPANIES,
        discard: true,
      });
    },
    withSql,
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : Effect.logWarning("Space feeds tick failed", { cause: Cause.pretty(cause) }),
    ),
  );

  const statementTable = Effect.fn("SpaceFeeds.statement")(
    function* (people: People, input: AvalonEngineStatementTableInput) {
      const asker = yield* engine.asker(people, input.orgId);
      const { into } = input;
      return yield* readStatementTable(
        Buffer.from(input.data, "base64"),
        yield* homeCurrency(input.orgId),
        input.password,
        input.sheet,
        (tabs) => (into === undefined ? Effect.undefined : bestTab(asker, into, tabs)),
      );
    },
    settled,
    withSql,
  );

  const ownStatement = makeOwnStatement({ engine, readLines, hasRoom });

  /** Reads what these senders sent this person since a day, and holds it all for one card. */
  const readAhead = Effect.fn("SpaceFeeds.readAhead")(function* (
    asker: SpaceAsker,
    { space, kind }: OwnTarget,
    senders: ReadonlyArray<{ readonly address: string; readonly currency: string }>,
    since: string,
  ) {
    const { orgId } = asker;
    const person = asker.person.personId;
    const people = [{ _tag: "person" as const, orgId, personId: person }];
    if (senders.length > 0 && !(yield* ownBoxes(orgId, person)).any)
      return yield* invalid(noMailbox);
    const back = startOfDay(since, yield* ownerZone(orgId));
    // An older card may just have closed, and its end is not this one's.
    for (const feed of yield* aheadOver(orgId)) yield* letGo(feed);
    return yield* Effect.forEach(
      senders,
      Effect.fnUntraced(function* ({ address, currency }) {
        const now = yield* Clock.currentTimeMillis;
        const plan = { space, kind, address, fields: [], meant: [], currency };
        const had = yield* feedLike(orgId, plan, person);
        const feedId =
          had?.feedId ?? (yield* save(people, { orgId, plan, own: true as const })).feedId;
        const at = sql`org_id = ${orgId} AND feed_id = ${feedId}`;
        const isAsked =
          had !== undefined &&
          had.aheadTo !== null &&
          had.backTo !== null &&
          had.backTo <= back &&
          now - had.aheadTo < AHEAD_LASTS_MS;
        if (!isAsked) {
          ownNext.delete(feedId);
          ownRead.delete(feedId);
          search.forget(feedId);
          if (had !== undefined && had.aheadTo === null) {
            const [first] = yield* sql<{ at: number | null }>`SELECT MIN(received_at) AS at
              FROM avalon_engine_feed_items WHERE ${at}`;
            const { state, why, backTo, readTo } = had;
            const from = [backTo, first?.at, readTo === null ? null : readTo - OWN_OVERLAP_MS];
            const was = encodeWas({
              state,
              why,
              backTo,
              readTo,
              from: Math.min(now, ...from.filter((one) => typeof one === "number")),
            });
            yield* sql`UPDATE avalon_engine_feeds SET ahead_was = ${was} WHERE ${at}`;
          }
          yield* sql`UPDATE avalon_engine_feeds SET ahead_to = ${now}, on_by = ${person},
              back_to = MIN(COALESCE(back_to, ${back}), ${back}), read_to = ${back + OWN_OVERLAP_MS},
              state = CASE WHEN state = 'on' THEN 'on' ELSE 'proposed' END, why = NULL
            WHERE ${at}`;
          // What waited for their word on its shop goes on the card too.
          yield* sql`UPDATE avalon_engine_feed_items SET state = 'waiting', why = NULL,
              next_at = ${now}
            WHERE ${at} AND state = 'held' AND same_json = '[]' AND received_at >= ${back}
              AND why IS NOT ${AHEAD}`;
        }
        const feed = yield* loadOne(orgId, feedId);
        const { back: far } = yield* readBack(orgId, feed);
        const [stuck] = yield* sql<{ why: string }>`SELECT why FROM avalon_engine_feed_items
          WHERE ${at} AND state = 'waiting' AND why IS NOT NULL AND next_at > ${now} LIMIT 1`;
        return {
          feedId,
          address: feed.plan.address,
          mark: feed.mark,
          isNew: feed.state !== "on",
          found: far?.found ?? 0,
          done: far?.done ?? 0,
          isListing: far?.listing === true,
          stuck: stuck?.why ?? feed.why,
        };
      }),
    );
  });
  /** Records a held payment may be by now: some can have come since its mail was read. */
  const alikeNow = Effect.fn("SpaceFeeds.alikeNow")(function* (
    asker: SpaceAsker,
    target: OwnTarget,
    { feedId, shop, minor, currency, day }: StoredItem & { readonly feedId: string },
  ) {
    if (shop === null || minor === null || currency === null || day === null) return undefined;
    const charge = { person: asker.person.personId, feedId, shop, minor, currency, day };
    const found = yield* sameCharge(asker.orgId, target, charge, openTo(asker), false);
    if (found.like.length === 0) return undefined;
    return {
      why: "held" in found ? CHECK_WITH_OWNER : SAME_RECORD,
      same: found.twin === undefined ? found.like : [found.twin],
    };
  });
  const ownPlans = makeOwnPlan({
    readAhead,
    itemsOf: Effect.fn("SpaceFeeds.aheadItems")(function* (asker, target, feeds, since) {
      const {
        orgId,
        person: { personId: person },
      } = asker;
      if (feeds.length === 0) return [];
      const back = startOfDay(since, yield* ownerZone(orgId));
      const read = yield* sql<StoredItem & { feedId: string }>`SELECT ${itemColumns},
          feed_id AS "feedId" FROM avalon_engine_feed_items
        WHERE org_id = ${orgId} AND feed_id IN ${sql.in(feeds)} AND received_at >= ${back}
        ORDER BY received_at, item_id`;
      const rows = yield* Effect.forEach(
        read,
        Effect.fnUntraced(function* (row) {
          const now =
            row.state === "held" && row.why === AHEAD
              ? yield* alikeNow(asker, target, row)
              : undefined;
          if (now === undefined) return row;
          const sameJson = encodeSame(now.same);
          yield* sql`UPDATE avalon_engine_feed_items SET why = ${now.why}, same_json = ${sameJson}
            WHERE org_id = ${orgId} AND feed_id = ${row.feedId} AND item_id = ${row.itemId}
              AND state = 'held' AND why = ${AHEAD}`;
          return { ...row, why: now.why, sameJson };
        }),
      );
      const from = new Map<string, string>();
      for (const feedId of feeds) from.set(feedId, (yield* loadOne(orgId, feedId)).plan.address);
      return rows.map(({ why, recordId, sameJson, ...row }) => ({
        ...row,
        outside: outsideSource(row.connectionId, [
          { k: "mail", id: row.connectionId, from: from.get(row.feedId)!, own: person },
        ]),
        isAhead: row.state === "held" && why === AHEAD,
        isUnread: row.state === "held" && (row.shop === null || row.minor === null),
        same: row.state === "made" ? [] : Option.getOrElse(decodeSame(sameJson), () => []),
        record: row.state === "made" ? recordId : null,
      }));
    }),
    isStillNew: Effect.fn("SpaceFeeds.isStillNew")(function* (asker, target, items) {
      for (const { feedId, itemId } of items) {
        const [row] = yield* sql<StoredItem>`SELECT ${itemColumns} FROM avalon_engine_feed_items
          WHERE org_id = ${asker.orgId} AND feed_id = ${feedId} AND item_id = ${itemId}
            AND state = 'held' AND why = ${AHEAD}`;
        if (row === undefined) return false;
        if ((yield* alikeNow(asker, target, { ...row, feedId })) !== undefined) return false;
      }
      return true;
    }),
    settle: Effect.fn("SpaceFeeds.settleAhead")(function* (asker, plan, kept, made, lines) {
      const { orgId } = asker;
      const person = asker.person.personId;
      const people = [{ _tag: "person" as const, orgId, personId: person }];
      const now = yield* Clock.currentTimeMillis;
      for (const { payment, record } of made)
        for (const [n, { feedId, itemId }] of payment.items.entries())
          yield* sql`UPDATE avalon_engine_feed_items SET done_at = ${now}, done_by = ${person}, ${
            n === 0
              ? sql`state = 'made', why = NULL, record_id = ${record}`
              : sql`state = 'skipped', same_json = ${encodeSame([record])},
                  why = 'Another mail told of the same payment, and it is recorded.'`
          } WHERE org_id = ${orgId} AND feed_id = ${feedId} AND item_id = ${itemId}`;
      for (const { items, record } of lines.flatMap((line) => line.there))
        for (const { feedId, itemId } of items)
          yield* sql`UPDATE avalon_engine_feed_items SET state = 'skipped', done_at = ${now},
              done_by = ${person}, same_json = ${encodeSame([record])},
              why = 'It was already there when you said yes to the plan.'
            WHERE org_id = ${orgId} AND feed_id = ${feedId} AND item_id = ${itemId}
              AND state = 'held'`;
      for (const { items, same } of lines.flatMap((line) => line.maybe))
        for (const { feedId, itemId } of items)
          yield* sql`UPDATE avalon_engine_feed_items SET why = ${SAME_RECORD},
              same_json = ${encodeSame(same)}
            WHERE org_id = ${orgId} AND feed_id = ${feedId} AND item_id = ${itemId}
              AND state = 'held'`;
      for (const { feedId, mark, isNew } of plan.feeds) {
        const feed = yield* loadOne(orgId, feedId);
        if (feed.mark !== mark) return yield* invalid("How this mail is read changed. Ask again.");
        const { aheadTo } = feed;
        // Its only subscription was taken off the card, so nothing of that is kept.
        if (isNew && !kept.has(feedId)) {
          if (aheadTo !== null) yield* letGo({ orgId, feedId, person, aheadTo });
          continue;
        }
        const at = sql`org_id = ${orgId} AND feed_id = ${feedId}`;
        const [row] = yield* sql<{ was: string | null }>`SELECT ahead_was AS was
          FROM avalon_engine_feeds WHERE ${at}`;
        const was = Option.getOrUndefined(decodeWas(row?.was));
        yield* sql`UPDATE avalon_engine_feeds SET ahead_to = NULL, ahead_was = NULL WHERE ${at}`;
        // What came while the card stood there is looked at again: they said yes to its shop now.
        if (aheadTo !== null)
          yield* sql`UPDATE avalon_engine_feed_items SET state = 'waiting', why = NULL,
              next_at = ${now}
            WHERE ${at} AND state = 'held' AND same_json = '[]' AND shop IS NOT NULL
              AND received_at >= ${aheadTo}`;
        const asked = plan.asks.flatMap((one) => (one.feedId === feedId ? [one.itemId] : []));
        if (asked.length > 0)
          yield* sql`UPDATE avalon_engine_feed_items SET state = 'waiting', why = NULL,
              next_at = ${now}
            WHERE ${at} AND state = 'held' AND why = ${AHEAD} AND item_id IN ${sql.in(asked)}`;
        // The card only borrowed what this sender already asked them about, so it asks again.
        if (was !== undefined)
          yield* sql`UPDATE avalon_engine_feed_items SET state = 'waiting', why = NULL,
              next_at = ${now}
            WHERE ${at} AND state = 'held' AND why = ${AHEAD} AND received_at >= ${was.from}`;
        yield* sql`UPDATE avalon_engine_feed_items SET state = 'skipped', done_at = ${now},
            done_by = ${person}, why = 'It was left out of the plan you said yes to.'
          WHERE ${at} AND state = 'held' AND why = ${AHEAD}`;
        if (feed.state !== "on") yield* turn(people, { orgId, feedId, to: "on", mark });
      }
    }),
  });
  const ownFollowStop = Effect.fn("SpaceFeeds.ownFollowStop")(
    function* (people: People, { orgId, shop }: AvalonEngineOwnFollowStopInput) {
      const { person } = yield* engine.asker(people, orgId);
      yield* sql.withTransaction(unfollowShop(orgId, person.personId, shop));
      return { follows: yield* shopsFollowed(orgId, person.personId) };
    },
    settled,
    withSql,
  );
  const proposePlan = Effect.fn("SpaceFeeds.proposePlan")(
    function* (people: People, input: { readonly orgId: AvalonOrgId } & OwnPlanAsked) {
      return yield* ownPlans.propose(yield* engine.asker(people, input.orgId), input);
    },
    settled,
    withSql,
  );
  const takePlan = Effect.fn("SpaceFeeds.takePlan")(
    function* (people: People, input: { readonly orgId: AvalonOrgId } & OwnPlanTap) {
      return yield* ownPlans.take(yield* engine.asker(people, input.orgId), input);
    },
    settled,
    withSql,
  );

  if (Option.isSome(scheduler)) yield* scheduler.value.register("avalon-engine-feeds", tick());
  return SpaceFeeds.of({
    list,
    tryOut,
    save,
    turn,
    propose,
    take,
    proposePlan,
    takePlan,
    items,
    item,
    statementTable,
    ownLines: Effect.fn("SpaceFeeds.statementRead")(ownStatement.read, settled, withSql),
    ownFollowStop,
    ownLinesAdd: Effect.fn("SpaceFeeds.statementAdd")(ownStatement.add, settled, withSql),
    tick,
  });
});

export const layer = Layer.effect(SpaceFeeds, make);
