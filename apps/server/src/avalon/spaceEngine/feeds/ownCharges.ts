import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineFeedPlan,
  AvalonEngineFeedProblem,
} from "@t3tools/contracts/avalonEngineFeeds";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import {
  type BillNear,
  type BillTarget,
  billsNear,
  billTargetIn,
} from "../../bills/spaceTarget.ts";
import { addDays } from "../../dayText.ts";
import { DAY_MS } from "../../durations.ts";
import { outsideSource } from "../../lead/OutsideContent.ts";
import { currencyDigits } from "../../work/money.ts";
import { fold } from "../../work/nameMatch.ts";
import { perEuroOn } from "../../work/referenceRates.ts";
import { kindOfId } from "../engine.ts";
import { systemWho } from "../service/chatRefs.ts";
import { paidThemselves } from "../service/ownPaid.ts";
import { rightsOf } from "../service/rights.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { spaceStore } from "../service/SpaceRecords.ts";
import { kindWords } from "../service/words.ts";
import { readCatalog, tableOf } from "../store/catalog.ts";
import type { Company, Who } from "../types.ts";
import { parseDayCell } from "../transfer/csvFile.ts";
import type { FeedMail, Found } from "./readMail.ts";
import { DAY_ORDER, figuresIn, type MailMeaningReply, type MeantField } from "./readMeaning.ts";
import { decodeSame, encodeSame } from "./schema.ts";

/**
 * What a person paid themselves, read from their own mailbox. Which kind takes it, and which of its
 * fields hold the shop, the amount, who paid and that it is owed back, is what the Space says of the
 * bills it takes (`takes.bills`): nothing here knows a kind or a field by name.
 */
export type OwnTarget = BillTarget & { readonly payerField: string };

export const ownTargetIn = (company: Company): OwnTarget | undefined => {
  const target = billTargetIn(company);
  const payerField = target?.payerField;
  return target === undefined || payerField === undefined ? undefined : { ...target, payerField };
};

/**
 * How a change made for a person from their own mail is logged. An owner reads it as one made by
 * hand: how the person keeps track is theirs. `outside.ts` marks its words as a stranger's.
 */
export const OWN_ROAD = "own";
export const OWN_STAMP = outsideSource("space", [{ k: "space" }]);

export const NOT_HERE = { say: "This Space doesn't take what people paid themselves." };
/** Why this person can't have what they paid added here, if so. */
export const ownProblem = (
  company: Company,
  who: Who,
  { space, kind }: Pick<AvalonEngineFeedPlan, "space" | "kind">,
): AvalonEngineFeedProblem | undefined => {
  const target = ownTargetIn(company);
  if (target?.space !== space || target.kind !== kind) return NOT_HERE;
  if (paidThemselves(company.c, who)?.may) return undefined;
  const { many } = kindWords(kind, company.c.kinds[kind]!.d as { words?: unknown });
  return {
    say: `An owner has to let you add ${many.toLowerCase()} in ${target.spaceName} first.`,
  };
};

/** The whole plan for one sender: the Space says which fields, and the mail what stands in them. */
export const ownPlan = (
  company: Company,
  who: Who,
  target: OwnTarget,
  { address, subject, currency }: Pick<AvalonEngineFeedPlan, "address" | "subject" | "currency">,
  home: string,
): AvalonEngineFeedPlan => {
  const rights = rightsOf(company.c, who);
  const { titleField, amountField, dayField, fromField, taxField, categoryField } = target;
  const read = [titleField, amountField, dayField, fromField, taxField, categoryField?.name];
  return {
    space: target.space,
    kind: target.kind,
    address,
    ...(subject === undefined ? {} : { subject }),
    // "$" is several currencies: which one, when it isn't the company's own, is theirs to say.
    currency: currency ?? home,
    fields: [],
    meant: [...new Set(read)].flatMap((name) =>
      name !== undefined && rights.fills(target.kind, "add", name) ? [name] : [],
    ),
  };
};

/** The plan with what no mail says: whose mailbox it is, and that they get it back. */
export const withPayer = (
  plan: AvalonEngineFeedPlan,
  { payerField, paybackField }: OwnTarget,
  person: string,
): AvalonEngineFeedPlan => ({
  ...plan,
  fields: [
    { field: payerField, read: { _tag: "always", value: person } },
    ...(paybackField === undefined
      ? []
      : [
          { field: paybackField.name, read: { _tag: "always" as const, value: paybackField.owed } },
        ]),
  ],
});

/** What the reader is told to look for in a person's own mail, whatever the Space calls its records. */
export const OWN_RECORD =
  "payment made to a shop or service, as told by a receipt, a paid invoice, a card alert or word that a subscription has renewed (paid, even when no amount is given), or refund of one (paying off a card or loan is neither)";
/** Asked beside a Space's own fields, whose names are all in small letters. */
const WAY = "WAY";
const REFUNDED = "Refunded";
const NOT_YET = "Not paid yet";
const wayField: MeantField = {
  name: WAY,
  label: "Whether the shop was paid, gave money back, or is still to be paid",
  kind: "choice",
  choices: [
    { id: "paid", label: "Paid" },
    { id: "refunded", label: REFUNDED },
    { id: "not_yet", label: NOT_YET },
  ],
  need: true,
  hasStart: false,
};
/** What is still to be paid is no payment, however much of one the mail tells. */
export const ownReply = (reply: MailMeaningReply): MailMeaningReply =>
  reply.kind === "record" &&
  reply.fields.some((one) => one.field === WAY && fold(one.means ?? "") === fold(NOT_YET))
    ? { kind: "other" }
    : reply;

/**
 * What is asked of the mail. A card alert names no thing bought: the shop then stands for it. An
 * amount isn't asked as needed, or a mail that only says a plan renewed is taken for no payment.
 */
export const ownAsk = (
  { fromField }: OwnTarget,
  fields: ReadonlyArray<MeantField>,
): ReadonlyArray<MeantField> => [
  ...fields.map((one) => ({ ...one, need: one.name === fromField })),
  wayField,
];

/** The one day its figures can mean in the week the mail came: 04/05 in May is 4 May, not 5 April. */
const dayNear = (mail: FeedMail) => {
  const received = mail.received.slice(0, 10);
  const days = figuresIn(`${mail.subject}\n${mail.text}`)
    .flatMap((one) => [parseDayCell(one, "dmy") ?? [], parseDayCell(one, "mdy") ?? []].flat())
    .filter((day) => daysFrom(day, received) >= -1 && daysFrom(day, received) <= 7);
  const [one, ...others] = new Set(days);
  return others.length === 0 ? one : undefined;
};

/** Whom the mail says they paid, where it doesn't say how much. */
export const paidUnsaid = (
  { amountField, dayField, fromField }: OwnTarget,
  meant: ReadonlyMap<string, Found>,
) => {
  const [shop, day] = [meant.get(fromField), meant.get(dayField)];
  return !meant.has(amountField) && shop && "value" in shop && day && "value" in day
    ? { shop: shop.value, day: day.value }
    : undefined;
};
const STILL_TO_COME = "The day it gives is still to come, so this may not be paid yet.";
/** What makes it doubtful that anything was paid, which only their own look settles. */
export const doubtOfPaid = (meant: ReadonlyMap<string, Found>) => {
  const way = meant.get(WAY);
  return way !== undefined && "say" in way ? way.say : undefined;
};

/** What the mail says of a charge, with a refund below zero whatever sign the mail prints. */
export const ownMeant = (
  { amountField, taxField, dayField, fromField, titleField }: OwnTarget,
  mail: FeedMail,
  meant: ReadonlyMap<string, Found>,
): ReadonlyMap<string, Found> => {
  const out = new Map(meant);
  const way = out.get(WAY);
  out.delete(WAY);
  const amount = out.get(amountField);
  if (way === undefined || "say" in way) {
    if (amount === undefined || "value" in amount)
      out.set(amountField, { say: "The mail doesn't say whether this was paid or given back." });
  } else
    for (const name of [amountField, taxField]) {
      const found = name === undefined ? undefined : out.get(name);
      if (name === undefined || found === undefined || "say" in found) continue;
      const bare = found.value.replace(/^\s*[-−–—]\s*/u, "");
      out.set(name, { value: way.value === REFUNDED ? `-${bare}` : bare });
    }
  const from = out.get(fromField) ?? { say: "The mail doesn't say who was paid." };
  out.set(fromField, from);
  if (titleField !== undefined && out.get(titleField) === undefined) out.set(titleField, from);
  // Such a mail comes with the charge, unless it names a day in an order that can't be told.
  const day = out.get(dayField);
  if (day !== undefined && "say" in day && day.say === DAY_ORDER) {
    const near = dayNear(mail);
    if (near !== undefined) out.set(dayField, { value: near });
  } else if (day === undefined || "say" in day)
    out.set(dayField, { value: mail.received.slice(0, 10) });
  else if (daysFrom(mail.received.slice(0, 10), day.value.slice(0, 10)) > 1) {
    // No mail tells of a payment before it is made, whatever the reader took it for.
    out.set(dayField, { value: mail.received.slice(0, 10) });
    out.set(WAY, { say: STILL_TO_COME });
  }
  return out;
};

/**
 * A shop as it is remembered: without the long numbers a card or a receipt adds to its name each
 * time. "Studio 24" and "Studio 54" are two shops: a yes to one never stands for the other.
 */
export const shopKey = (name: string) => {
  const words = fold(name).split(" ");
  const named = words.filter((word) => (word.match(/\p{N}/gu) ?? []).length < 4);
  return (named.some((word) => /\p{L}/u.test(word)) ? named : words).join(" ");
};
/** Looser, for what may be the same charge: that is only ever asked about. */
const shopWords = (name: string) => {
  const words = fold(name).split(" ");
  const named = words.filter((word) => !/\p{N}/u.test(word));
  return named.length > 0 ? named : words;
};
/** "FIGMA* MONTHLY" is Figma. "Google Ads" and "Google One" share a word and are two. */
export const isOneShop = (one: string, other: string) => {
  const [a, b] = [shopWords(one), shopWords(other)];
  return a.every((word) => b.includes(word)) || b.every((word) => a.includes(word));
};
/** "FIGMA* MONTHLY" on a card and "Figma, Inc." on a receipt may be one shop. */
export const mayBeOneShop = (one: string, other: string) => {
  const [a, b] = [shopWords(one), shopWords(other)];
  const within = (few: ReadonlyArray<string>, many: ReadonlyArray<string>) =>
    few.every((word) => many.includes(word)) || (few[0]!.length > 3 && many.includes(few[0]!));
  return within(a, b) || within(b, a);
};

/**
 * Everything they said so, by `shopKey`. Two names whose mails they said tell of one payment are one
 * shop: a yes to either holds for both, unless they said otherwise of the other.
 */
export const shopsSaid = Effect.fn("SpaceFeeds.shopsSaid")(function* (
  orgId: AvalonOrgId,
  person: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const theirs = sql`org_id = ${orgId} AND person_id = ${person}`;
  const rows = yield* sql<{ shop: string; says: "yes" | "no" }>`SELECT shop, says
    FROM avalon_engine_own_shops WHERE ${theirs}`;
  const pairs = yield* sql<{ one: string; other: string }>`SELECT DISTINCT shop AS one,
      other_shop AS other FROM avalon_engine_own_same WHERE ${theirs}`;
  const said = new Map(rows.map((row) => [row.shop, row.says]));
  const all = new Map(said);
  for (const { one, other } of pairs)
    for (const [from, to] of [
      [one, other],
      [other, one],
    ] as const)
      if (said.get(from) === "yes" && !said.has(to)) all.set(to, "yes");
  return all;
});
export const shopSaid = (orgId: AvalonOrgId, person: string, shop: string) =>
  Effect.map(shopsSaid(orgId, person), (all) => all.get(shopKey(shop)));
export const sayShop = Effect.fn("SpaceFeeds.sayShop")(function* (
  orgId: AvalonOrgId,
  person: string,
  shop: string,
  says: "yes" | "no",
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_engine_own_shops (org_id, person_id, shop, says, said_at)
    VALUES (${orgId}, ${person}, ${shopKey(shop)}, ${says}, ${yield* Clock.currentTimeMillis})
    ON CONFLICT DO UPDATE SET says = excluded.says, said_at = excluded.said_at`;
});

/**
 * Shops whose receipts are added without asking, but only onto a subscription they are for: a yes given
 * on the card for a whole plan. Whatever else is bought there still asks.
 */
export const shopsFollowed = Effect.fn("SpaceFeeds.shopsFollowed")(function* (
  orgId: AvalonOrgId,
  person: string,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ shop: string; name: string }>`SELECT shop, name
    FROM avalon_engine_own_follows WHERE org_id = ${orgId} AND person_id = ${person} ORDER BY name`;
});
export const followShop = Effect.fn("SpaceFeeds.followShop")(function* (
  orgId: AvalonOrgId,
  person: string,
  name: string,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_engine_own_follows (org_id, person_id, shop, name, said_at)
    VALUES (${orgId}, ${person}, ${shopKey(name)}, ${name}, ${yield* Clock.currentTimeMillis})
    ON CONFLICT DO NOTHING`;
});
export const unfollowShop = Effect.fn("SpaceFeeds.unfollowShop")(function* (
  orgId: AvalonOrgId,
  person: string,
  shop: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const theirs = sql`org_id = ${orgId} AND person_id = ${person} AND shop = ${shop}`;
  yield* sql`DELETE FROM avalon_engine_own_follows WHERE ${theirs}`;
  // A yes to all of that shop would go on adding what they just stopped.
  yield* sql`DELETE FROM avalon_engine_own_shops WHERE ${theirs} AND says = 'yes'`;
});

/** What one sender told of a charge, as its mail printed it. */
export type Told = {
  readonly feedId: string;
  readonly shop: string;
  readonly minor: number;
  readonly currency: string;
};
const inOrder = (one: Told, other: Told) =>
  one.feedId < other.feedId ? ([one, other] as const) : ([other, one] as const);

/** What a person's senders told of the charges that made these records. */
const toldOf = Effect.fn("SpaceFeeds.toldOf")(function* (
  orgId: AvalonOrgId,
  person: string,
  records: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<Told & { readonly record: string }>`SELECT i.record_id AS record,
      i.feed_id AS "feedId", COALESCE(i.shop, '') AS shop, COALESCE(i.minor, 0) AS minor,
      COALESCE(i.currency, '') AS currency
    FROM avalon_engine_feed_items i JOIN avalon_engine_feeds f USING (org_id, feed_id)
    WHERE i.org_id = ${orgId} AND f.person_id = ${person} AND i.state = 'made'
      AND i.record_id IN ${sql.in(records)}`;
});

const statementRecords = Effect.fn("SpaceFeeds.statementRecords")(function* (
  orgId: AvalonOrgId,
  person: string,
  ids: readonly string[],
) {
  if (!ids.length) return new Set<string>();
  return new Set(
    (yield* toldOf(orgId, person, ids)).flatMap((row) =>
      isStatementFeed(row.feedId) ? [row.record] : [],
    ),
  );
});

/** Posted personal-statement records in `near` that match a bill, sharing `likeness` and `isWorth`. */
export const matchingStatementBills = Effect.fn("SpaceFeeds.matchingStatementBills")(function* (
  orgId: AvalonOrgId,
  near: ReadonlyArray<BillNear>,
  vendor: string,
  day: string,
  money: Money,
  paidBy?: string,
) {
  const [from, to] = [addDays(day, -DAYS), addDays(day, POSTED)];
  const base = { title: vendor, vendor, ...money, payer: paidBy ?? null, days: [day] };
  const candidates = near.flatMap((one) => {
    const { payer: person, day: d, minor, currency } = one;
    if (!person || minor === null || !currency || !d || d < from || d > to) return [];
    const posted: Charge = { person, shop: one.vendor ?? one.title, day: d, minor, currency };
    const like = likeness(posted, { recordId: one.recordId, ...base });
    return like?.isAlike ? [{ one, posted, isSameMoney: like.isSameMoney }] : [];
  });
  const matched = new Set<string>();
  if (!candidates.length) return matched;
  const isWorth = makeWorth();
  for (const [payer, rows] of Map.groupBy(candidates, (r) => r.one.payer!)) {
    yield* syncOwnFeedItems(orgId, payer, day);
    const postedIds = yield* statementRecords(
      orgId,
      payer,
      rows.map((r) => r.one.recordId),
    );
    for (const { one, posted, isSameMoney } of rows)
      if (
        postedIds.has(one.recordId) &&
        (isSameMoney || (yield* isWorth(posted, money, posted.day)) !== false)
      )
        matched.add(one.recordId);
  }
  return matched;
});

/** How far an amount may be from a last one, each currency by itself: rates and plans move a bit. */
const NEAR_PERCENT = 15;
export const isNearAmount = (now: Money, last: Money) =>
  now.currency === last.currency &&
  Math.abs(now.minor - last.minor) * 100 <= Math.abs(last.minor) * NEAR_PERCENT;
/** Amounts kept of a pair, the newest: a shop can bill two plans, and give one back. */
const KEPT = 5;

/** What the two said before, and which of it is near what they say now. */
const pairBefore = Effect.fn("SpaceFeeds.pairBefore")(function* (
  orgId: AvalonOrgId,
  person: string,
  one: Told,
  other: Told,
) {
  const sql = yield* SqlClient.SqlClient;
  const [a, b] = inOrder(one, other);
  const pair = sql`org_id = ${orgId} AND person_id = ${person} AND feed_id = ${a.feedId}
    AND shop = ${shopKey(a.shop)} AND other_feed = ${b.feedId} AND other_shop = ${shopKey(b.shop)}`;
  const rows = yield* sql<{
    readonly minor: number;
    readonly currency: string;
    readonly otherMinor: number;
    readonly otherCurrency: string;
  }>`SELECT minor, currency, other_minor AS "otherMinor", other_currency AS "otherCurrency"
    FROM avalon_engine_own_same WHERE ${pair} ORDER BY said_at DESC`;
  const near = rows.filter(
    (last) =>
      isNearAmount(a, last) &&
      isNearAmount(b, { minor: last.otherMinor, currency: last.otherCurrency }),
  );
  return { a, b, pair, rows, near };
});
/** Keeps what the two say now, in place of what was near it. */
const sayPair = Effect.fn("SpaceFeeds.sayPair")(function* (
  orgId: AvalonOrgId,
  person: string,
  one: Told,
  other: Told,
) {
  const sql = yield* SqlClient.SqlClient;
  const { a, b, pair, rows, near } = yield* pairBefore(orgId, person, one, other);
  const kept = rows.filter((row) => !near.includes(row)).slice(0, KEPT - 1);
  for (const row of rows)
    if (!kept.includes(row))
      yield* sql`DELETE FROM avalon_engine_own_same WHERE ${pair} AND minor = ${row.minor}
        AND currency = ${row.currency} AND other_minor = ${row.otherMinor}
        AND other_currency = ${row.otherCurrency}`;
  yield* sql`INSERT INTO avalon_engine_own_same (org_id, person_id, feed_id, shop, minor, currency,
      other_feed, other_shop, other_minor, other_currency, said_at)
    VALUES (${orgId}, ${person}, ${a.feedId}, ${shopKey(a.shop)}, ${a.minor}, ${a.currency},
      ${b.feedId}, ${shopKey(b.shop)}, ${b.minor}, ${b.currency}, ${yield* Clock.currentTimeMillis})
    ON CONFLICT DO UPDATE SET said_at = excluded.said_at`;
});
/**
 * Their word that a mail tells of the payment this record is. Kept when another sender of theirs
 * made the record: the next two like them are then one as well. True when it was kept.
 */
export const pairWith = Effect.fn("SpaceFeeds.pairWith")(function* (
  orgId: AvalonOrgId,
  person: string,
  { feedId, itemId }: { readonly feedId: string; readonly itemId: string },
  record: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [one] = yield* sql<Told>`SELECT feed_id AS "feedId", shop, minor, currency
    FROM avalon_engine_feed_items WHERE org_id = ${orgId} AND feed_id = ${feedId}
      AND item_id = ${itemId} AND shop IS NOT NULL AND minor IS NOT NULL`;
  const [other] = yield* toldOf(orgId, person, [record]);
  if (one === undefined || other === undefined || other.currency === "" || other.feedId === feedId)
    return false;
  // A part of it, or it with a tip: the next two like them can be two payments.
  if (one.currency === other.currency && one.minor !== other.minor) return false;
  yield* sayPair(orgId, person, one, other);
  return true;
});
/** They are asked again about this sender and shop. */
export const forgetPairs = Effect.fn("SpaceFeeds.forgetPairs")(function* (
  orgId: AvalonOrgId,
  person: string,
  feedId: string,
  shop: string,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM avalon_engine_own_same WHERE org_id = ${orgId} AND person_id = ${person}
    AND ((feed_id = ${feedId} AND shop = ${shopKey(shop)})
      OR (other_feed = ${feedId} AND other_shop = ${shopKey(shop)}))`;
});
/** Whether they said before that two such mails are one, with amounts near these. */
const settlePair = Effect.fn("SpaceFeeds.settlePair")(function* (
  orgId: AvalonOrgId,
  person: string,
  one: Told,
  other: Told,
) {
  if ((yield* pairBefore(orgId, person, one, other)).near.length === 0) return false;
  yield* sayPair(orgId, person, one, other);
  return true;
});

export const CHECK_WITH_OWNER =
  "This charge may already be recorded. Add it only if it is a separate payment.";
/** A receipt, the card and a bill of one charge come within so many days of each other. */
const DAYS = 3;
type Money = { readonly minor: number; readonly currency: string };
export type Charge = Money & {
  readonly person: string;
  readonly shop: string;
  readonly day: string;
  /** What it was before the card's own currency, where a statement prints both. */
  readonly also?: Money | undefined;
};
/** One they can't open isn't told of: a mail could name any shop to find out what is there. */
export const openTo = (asker: SpaceAsker) => (ids: ReadonlyArray<string>) =>
  asker.store.titles(asker.org, asker.who, ids);
type Opens = ReturnType<typeof openTo>;
/** How far a record is like this charge, or undefined when it can't be the same. */
type Near = Pick<
  BillNear,
  "recordId" | "title" | "vendor" | "minor" | "currency" | "payer" | "days"
>;
const likeness = (charge: Charge, one: Near) => {
  const { minor } = one;
  if (minor === null || (one.payer !== null && one.payer !== charge.person)) return undefined;
  const isAlike = mayBeOneShop(charge.shop, one.vendor ?? one.title);
  const said = [charge, ...(charge.also === undefined ? [] : [charge.also])];
  const isSameMoney = said.some((each) => each.minor === minor && each.currency === one.currency);
  const isOtherMoney =
    said.every((each) => each.currency !== one.currency) &&
    Math.sign(minor) === Math.sign(charge.minor);
  const isMine = one.payer !== null;
  const isNamed = isOneShop(charge.shop, one.vendor ?? one.title);
  return (isSameMoney && (isAlike || isMine)) || (isOtherMoney && isAlike)
    ? {
        id: one.recordId,
        isAlike,
        isMine,
        isSameMoney,
        isNamed,
        isSure: isSameMoney && isNamed,
      }
    : undefined;
};

/**
 * Whether a record of theirs may be this charge, or it a part of that, though nothing of `likeness`
 * holds: a split bill, a tip added after, or a name and a currency that are both others.
 */
const isLoose = (charge: Charge, one: Near): "part" | "rate" | undefined => {
  const { minor } = one;
  if (minor === null || one.payer !== charge.person) return undefined;
  if (Math.sign(minor) !== Math.sign(charge.minor)) return undefined;
  const said = [charge, ...(charge.also === undefined ? [] : [charge.also])];
  if (said.some((each) => each.currency === one.currency))
    return said.every((each) => each.minor !== minor || each.currency !== one.currency) &&
      mayBeOneShop(charge.shop, one.vendor ?? one.title)
      ? "part"
      : undefined;
  return "rate";
};

/** Why an item is no longer added: its person took its record back. */
export const TAKEN_OUT = "You took it out.";
export const VOIDED = "Void.";
type SyncRow = Record<"feedId" | "itemId" | "state" | "sameJson", string> &
  Record<"why" | "recordId", string | null>;
/** Brings a person's personal feed items in line with their linked records (gone, void, or back). */
export const syncOwnFeedItems = Effect.fn("SpaceFeeds.syncOwnFeedItems")(function* (
  orgId: AvalonOrgId,
  person: string,
  aroundDay?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<SyncRow>`SELECT i.feed_id AS "feedId", i.item_id AS "itemId", i.state,
      i.why, i.record_id AS "recordId", i.same_json AS "sameJson"
    FROM avalon_engine_feed_items i JOIN avalon_engine_feeds f USING (org_id, feed_id)
    WHERE i.org_id = ${orgId} AND f.person_id = ${person}
      ${aroundDay ? sql`AND (i.day IS NULL OR i.day BETWEEN ${addDays(aroundDay, -DAYS)} AND ${addDays(aroundDay, POSTED)})` : sql``}
      AND ((i.record_id IS NOT NULL AND (i.state = 'made' OR (i.state = 'skipped' AND i.why IN (${VOIDED}, ${TAKEN_OUT}))))
        OR ((i.state = 'held' OR (i.state = 'skipped' AND i.done_by IS NULL)) AND i.same_json <> '[]'))`;
  if (!rows.length) return;
  const sameOf = (s: string) => (s === "[]" ? [] : Option.getOrElse(decodeSame(s), () => []));
  const ids = [
    ...new Set(rows.flatMap((r) => [...(r.recordId ? [r.recordId] : []), ...sameOf(r.sameJson)])),
  ];
  const company = yield* (yield* spaceStore()).company(orgId);
  const catalog = yield* readCatalog(orgId);
  const states = new Map<string, "live" | "void" | "gone">();
  for (const [kind, some] of Map.groupBy(ids, kindOfId)) {
    const table = catalog.get(kind);
    const def = company.c.kinds[kind]?.d;
    if (!table || !def) continue;
    for (const id of some) states.set(id, "gone");
    const voidStage = def.moves?.[def.takes?.bills?.void_move ?? ""]?.to;
    const found = yield* sql.unsafe<{ id: string; gone_at: string | null; stage: string | null }>(
      `SELECT i.id, t.gone_at, t.stage FROM avalon_engine_ids i
        LEFT JOIN ${tableOf(table.kind)} t ON t.rid = i.rid
        WHERE i.org_id = ? AND i.id IN (SELECT value FROM json_each(?))`,
      [orgId, encodeSame(some)],
    );
    for (const r of found)
      states.set(r.id, r.gone_at ? "gone" : voidStage && r.stage === voidStage ? "void" : "live");
  }
  const now = yield* Clock.currentTimeMillis;
  for (const r of rows) {
    const at = sql`org_id = ${orgId} AND feed_id = ${r.feedId} AND item_id = ${r.itemId} AND state = ${r.state}`;
    const same = sameOf(r.sameJson);
    if (same.length && !r.recordId) {
      if (same.every((id) => states.get(id) === "gone" || states.get(id) === "void"))
        yield* sql`UPDATE avalon_engine_feed_items SET state = 'waiting', why = NULL, same_json = '[]', next_at = ${now} WHERE ${at}`;
      continue;
    }
    const st = r.recordId ? states.get(r.recordId) : undefined;
    if (!st) continue;
    const [state, why] =
      st === "live" ? ["made", null] : ["skipped", st === "void" ? VOIDED : TAKEN_OUT];
    if (state !== r.state || why !== r.why)
      yield* sql`UPDATE avalon_engine_feed_items SET state = ${state}, why = ${why}, done_at = ${now} WHERE ${at}`;
  }
});
/** A statement gives the day a charge was posted, some days after it was made. */
const POSTED = 5;
export const STATEMENT_WINDOW = { before: DAYS, after: POSTED } as const;
/** And seldom as late as this, when only its person can tell that it is the one. */
const LATE = 10;
/** What a person picked from a statement is kept beside their senders, and read by nothing. */
export const isStatementFeed = (feedId: string) => feedId.startsWith("lines_");
const daysFrom = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY_MS;

/** `rank`: how unlikely, by the name and money first and then by the days between. */
type Edge = {
  readonly id: string;
  readonly rank: number;
  /** Its amount is in another currency; `isWorth`: about the same by that day's rate, if one is held. */
  readonly other?: { readonly isWorth: boolean | undefined };
};
/** How far apart the ranks of one kind of likeness are from the next; the days fit in between. */
const KIND = 10;
/** A card adds its own few percent to the day's rate. */
const RATE_PERCENT = 10;
/** An amount in another currency's units, at its day's rate, where the host holds one. */
export const makeInHome = (home: string) =>
  Effect.fn("SpaceFeeds.inHome")(function* ({ minor, currency }: Money, day: string) {
    if (currency === home) return minor;
    const [from, to] = [yield* perEuroOn(currency, day), yield* perEuroOn(home, day)];
    return from === undefined || to === undefined
      ? undefined
      : (minor / 10 ** currencyDigits(currency) / from) * to * 10 ** currencyDigits(home);
  });
/** Whether two amounts in two currencies are about the same on a day, where the host holds rates. */
export const makeWorth = () => {
  const held = new Map<string, number | undefined>();
  const inEuros = Effect.fn("SpaceFeeds.inEuros")(function* (
    { minor, currency }: Pick<Near, "minor" | "currency">,
    day: string,
  ) {
    if (minor === null || currency === null) return undefined;
    const key = `${currency} ${day}`;
    if (!held.has(key)) held.set(key, yield* perEuroOn(currency, day));
    const per = held.get(key);
    return per === undefined ? undefined : minor / 10 ** currencyDigits(currency) / per;
  });
  return Effect.fn("SpaceFeeds.isWorth")(function* (
    one: Money,
    other: Pick<Near, "minor" | "currency">,
    day: string,
  ) {
    const [a, b] = [yield* inEuros(one, day), yield* inEuros(other, day)];
    return a === undefined || b === undefined
      ? undefined
      : Math.abs(a - b) * 100 <= Math.max(Math.abs(a), Math.abs(b)) * RATE_PERCENT;
  });
};
/**
 * Lines that a record in another currency may be, when it could as well be the line beside it: by
 * its place, with that record. One the day's rate picks out keeps the record, and the rest may be it.
 */
const unsureLines = (
  edges: ReadonlyArray<ReadonlyArray<Edge>>,
  of: ReadonlyMap<number, string>,
  /** Likely no payment, so it makes nothing else unsure. */
  isNone: (at: number) => boolean,
) => {
  const by = new Map([...of].map(([at, id]) => [id, at]));
  const edgeOf = (at: number, id: string) => edges[at]!.find((edge) => edge.id === id)?.other;
  const unsure = new Map<number, string>();
  const next: Array<number> = [];
  for (const at of edges.keys()) {
    const id = of.get(at);
    if (id !== undefined && edgeOf(at, id)?.isWorth === false) unsure.set(at, id);
    if (id === undefined && !isNone(at)) next.push(at);
  }
  const seen = new Set(next);
  for (let at = next.pop(); at !== undefined; at = next.pop())
    for (const { id, other } of edges[at]!) {
      const holder = other === undefined ? undefined : by.get(id);
      if (holder === undefined || holder === at) continue;
      const held = edgeOf(holder, id);
      // One of the very same amount has it, though this may be the one of two at that price.
      const isOther = held === undefined && other?.isWorth === false;
      if (!of.has(at) && !isOther) unsure.set(at, unsure.get(at) ?? id);
      if (held === undefined || held.isWorth === true) continue;
      unsure.set(holder, id);
      if (!seen.has(holder)) next.push(holder);
      seen.add(holder);
    }
  return unsure;
};
/**
 * Gives as many lines a record as can have one, each record to one line: a line that finds its
 * record taken moves the other to another of its own. The likeliest are settled first, and an amount
 * in another currency moves nothing that fits better: `unsureLines` says of it that it may be there.
 */
const matchLines = (edges: ReadonlyArray<ReadonlyArray<Edge>>, order: ReadonlyArray<number>) => {
  const of = new Map<number, string>();
  const by = new Map<string, number>();
  const take = (at: number, id: string) => {
    of.set(at, id);
    by.set(id, at);
  };
  const place = (at: number, rank: number, tried: Set<string>, isMoved = false): boolean => {
    const mine = edges[at]!.filter(
      (edge) =>
        edge.rank <= rank &&
        !tried.has(edge.id) &&
        (isMoved ||
          edge.other === undefined ||
          Math.floor(edge.rank / KIND) === Math.floor(rank / KIND)),
    );
    const free = mine.find((edge) => !by.has(edge.id));
    if (free !== undefined) {
      take(at, free.id);
      return true;
    }
    for (const { id } of mine) {
      if (tried.has(id)) continue;
      tried.add(id);
      if (!place(by.get(id)!, rank, tried, true)) continue;
      take(at, id);
      return true;
    }
    return false;
  };
  const ranks = [
    ...new Set([...new Set(edges)].flatMap((some) => some.map((edge) => edge.rank))),
  ].toSorted((a, b) => a - b);
  for (const rank of ranks) {
    // Where one search ended, the next ends as well, until one succeeds and moves something. Lines
    // that say the same share their edges, so of a thousand alike one is looked at.
    let tried = new Set<string>();
    let failed = new Set<ReadonlyArray<Edge>>();
    for (const at of order) {
      if (of.has(at) || failed.has(edges[at]!)) continue;
      if (place(at, rank, tried)) [tried, failed] = [new Set(), new Set()];
      else failed.add(edges[at]!);
    }
  }
  return of;
};

/**
 * Which record each line of a statement already is, by its place, and every record any of them may
 * be. One record is one line only, so two rides of one price are two. `out`: lines they took out.
 * `maybe`: lines a record may be, or have as a part, which nobody but its person can tell.
 */
export const countedLines = Effect.fn("SpaceFeeds.countedLines")(function* (
  orgId: AvalonOrgId,
  target: OwnTarget,
  /**
   * `own`: likely no payment, so only a record of the same name counts, and only one left over.
   * `turn`: whose turn to keep a record comes first. `picked`: what they took out stops it only
   * when they hadn't yet as they looked, which `isKnown` tells.
   */
  lines: ReadonlyArray<
    Charge & {
      readonly own?: boolean | undefined;
      readonly turn?: number;
      readonly picked?: boolean;
    }
  >,
  opens: Opens,
  isKnown: (record: string) => boolean = () => false,
) {
  const sql = yield* SqlClient.SqlClient;
  const days = lines.map((line) => line.day).toSorted();
  const [first, last] = [days[0], days.at(-1)];
  if (first === undefined || last === undefined)
    return {
      held: new Map<number, readonly string[]>(),
      counted: new Map<number, string>(),
      maybe: new Map<number, string>(),
      out: new Set<number>(),
      facts: new Map<string, Money & { readonly day: string }>(),
      near: [],
    };
  const byDay = new Map<string, Array<Near>>();
  const [from, to] = [addDays(first, -LATE), addDays(last, DAYS)];
  const person = lines[0]!.person;
  // What they took out stands for its line too, or that line takes the record of another.
  const out = new Map(
    (yield* sql<{
      item: string;
      shop: string;
      minor: number;
      currency: string;
      day: string;
    }>`SELECT i.item_id AS item, i.shop, i.minor, i.currency, i.day
      FROM avalon_engine_feed_items i JOIN avalon_engine_feeds f USING (org_id, feed_id)
      WHERE i.org_id = ${orgId} AND f.person_id = ${person} AND i.state = 'skipped'
        AND i.why = ${TAKEN_OUT} AND i.shop IS NOT NULL AND i.minor IS NOT NULL
        AND i.day BETWEEN ${from} AND ${to}`).map((row) => [`out:${row.item}`, row]),
  );
  const facts = new Map<string, Money & { readonly day: string }>();
  const put = (day: string, one: Near) => {
    const those = byDay.get(day);
    if (those === undefined) byDay.set(day, [one]);
    else those.push(one);
  };
  for (const [recordId, { shop, day, minor, currency }] of out)
    put(day, { recordId, title: shop, vendor: shop, minor, currency, payer: person, days: [day] });
  for (const one of yield* billsNear(orgId, systemWho(), target, from, to)) {
    const [day] = one.days;
    if (one.minor !== null && one.currency !== null && day !== undefined)
      facts.set(one.recordId, { minor: one.minor, currency: one.currency, day });
    for (const each of new Set(one.days)) put(each, one);
  }
  const isWorth = makeWorth();
  type Line = (typeof lines)[number];
  const edgesOf = Effect.fn("SpaceFeeds.edgesOf")(function* (line: Line) {
    const found = new Map<string, Edge>();
    /** Records that may be it all the same, the nearest first, and whether as a part of one. */
    const loose = new Map<string, "part" | "rate" | "late">();
    for (let apart = DAYS; apart >= -LATE; apart -= 1)
      for (const one of byDay.get(addDays(line.day, apart)) ?? []) {
        const like = likeness(line, one);
        const isOut = out.has(one.recordId);
        const fits =
          like !== undefined && !(line.own === true && !like.isAlike) && !(isOut && !like.isNamed);
        if (!fits) {
          if (line.own === true || isOut || apart < -POSTED) continue;
          const how = isLoose(line, one);
          if (how === "part" || (how === "rate" && (yield* isWorth(line, one, line.day)) === true))
            loose.set(one.recordId, how);
          continue;
        }
        if (apart < -POSTED) {
          loose.set(like.id, "late");
          continue;
        }
        const money = like.isSameMoney ? 0 : 1;
        const kind = isOut ? 3 + money : like.isAlike ? money : 2;
        // It is made before it is posted, so a record of a later day is the less likely one.
        const near = kind * KIND + (apart > 0 ? apart * 2 : -apart);
        const other = like.isSameMoney
          ? undefined
          : { isWorth: yield* isWorth(line, one, line.day) };
        const rank = other?.isWorth === false ? kind * KIND + 9 : near;
        if (rank < (found.get(like.id)?.rank ?? Infinity))
          found.set(like.id, { id: like.id, rank, ...(other === undefined ? {} : { other }) });
      }
    for (const id of found.keys()) loose.delete(id);
    return { edges: [...found.values()].toSorted((a, b) => a.rank - b.rank), loose };
  });
  // Lines that say the same are looked at once, and share what was found.
  const kinds = new Map<string, { readonly line: Line; readonly at: Array<number> }>();
  for (const [at, line] of lines.entries()) {
    const { also, currency, day, minor, own, picked, shop } = line;
    const key = [
      shop,
      minor,
      currency,
      day,
      also?.minor,
      also?.currency,
      own === true,
      picked === true,
    ].join("\0");
    const those = kinds.get(key);
    if (those === undefined) kinds.set(key, { line, at: [at] });
    else those.at.push(at);
  }
  // A long statement beside many records is a second's work: others are let in between its lines.
  const seen = yield* Effect.forEach(kinds.values(), ({ at, line }) =>
    edgesOf(line).pipe(
      Effect.map((found) => ({ ...found, at, line })),
      Effect.tap(() => Effect.yieldNow),
    ),
  );
  const open = yield* opens([
    ...new Set(
      seen.flatMap(({ edges, loose }) =>
        [...edges.map((edge) => edge.id), ...loose.keys()].filter((id) => !out.has(id)),
      ),
    ),
  ]);
  const held = new Map<number, readonly string[]>();
  const shown: Array<ReadonlyArray<Edge>> = [];
  const looseAt: Array<ReadonlyMap<string, "part" | "rate" | "late">> = [];
  const isShown = (line: Line, id: string) =>
    out.has(id) ? line.picked !== true || !isKnown(id) : open.has(id);
  for (const { at, edges, line, loose } of seen) {
    const hidden = edges.flatMap(({ id, rank }) =>
      rank < KIND && !open.has(id) && !out.has(id) ? [id] : [],
    );
    if (hidden.length) for (const each of at) held.set(each, hidden);
    const those = edges.filter(({ id }) => isShown(line, id));
    const rest = new Map([...loose].filter(([id]) => isShown(line, id)));
    for (const each of at) [shown[each], looseAt[each]] = [those, rest];
  }
  const order = lines
    .map((line, at) => ({
      at,
      day: line.day,
      turn: (line.turn ?? 0) * 2 + Number(line.own === true),
    }))
    .toSorted((a, b) => a.turn - b.turn || a.day.localeCompare(b.day))
    .map((one) => one.at);
  const of = matchLines(shown, order);
  const unsure = unsureLines(shown, of, (at) => lines[at]!.own === true);
  // A record no line is may still be one of those left. Two lines of statements are two charges.
  const taken = new Set(of.values());
  const spare = [...new Set(looseAt.flatMap((some) => [...some.keys()]))].filter(
    (id) => !taken.has(id),
  );
  const posted = yield* statementRecords(orgId, person, spare);
  for (const [at, some] of looseAt.entries()) {
    if (of.has(at) || unsure.has(at)) continue;
    for (const [id, how] of some)
      if (!taken.has(id) && !(how === "part" && posted.has(id))) unsure.set(at, id);
  }
  const maybe = new Map([...unsure].filter(([, id]) => !out.has(id)));
  return {
    held,
    counted: new Map([...of].filter(([at, id]) => !out.has(id) && !maybe.has(at))),
    maybe,
    out: new Set([...of, ...unsure].flatMap(([at, id]) => (out.has(id) ? [at] : []))),
    facts,
    near: [...open.keys(), ...out.keys()],
  };
});

/**
 * Whether another sender, or a statement, told of this money and they took it out. In another
 * currency it may be that one, unless the day's rate says otherwise.
 */
export const tookOut = Effect.fn("SpaceFeeds.tookOut")(function* (
  orgId: AvalonOrgId,
  charge: Charge & { readonly feedId: string; readonly itemId: string },
) {
  const { person, shop, day, minor, currency, feedId, itemId } = charge;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<Money & { shop: string; why: string }>`SELECT i.shop, i.minor,
      i.currency, i.why
    FROM avalon_engine_feed_items i JOIN avalon_engine_feeds f USING (org_id, feed_id)
    WHERE i.org_id = ${orgId} AND f.person_id = ${person}
      AND NOT (i.feed_id = ${feedId} AND i.item_id = ${itemId})
      AND i.state = 'skipped' AND i.why IN (${TAKEN_OUT}, ${VOIDED}) AND i.shop IS NOT NULL
      AND ((i.minor = ${minor} AND i.currency = ${currency}) OR i.currency <> ${currency})
      AND i.day BETWEEN ${addDays(day, -DAYS)} AND ${addDays(day, POSTED)}`;
  const isWorth = makeWorth();
  let voided = false;
  for (const row of rows) {
    if (!isOneShop(shop, row.shop) || Math.sign(row.minor) !== Math.sign(minor)) continue;
    const same = row.currency === currency;
    const worth = same ? row.minor === minor : yield* isWorth(charge, row, day);
    if (row.why === TAKEN_OUT && (same || worth !== false)) return "out" as const;
    if (row.why === VOIDED && worth === true) voided = true;
  }
  return voided ? ("void" as const) : undefined;
});

/**
 * Records this charge may already be; one shop in the same days is enough, whatever the currency.
 * `twin`: the same money there, told by another sender and settled to by no mail yet. `pair`: the
 * only one it may be, told by a sender said to tell of the same payments. A statement's record of an
 * earlier day is neither: a charge is posted after it is made.
 */
export const sameCharge = Effect.fn("SpaceFeeds.sameCharge")(function* (
  orgId: AvalonOrgId,
  target: OwnTarget,
  charge: Charge & { readonly feedId: string },
  opens: Opens,
  /** Off while somebody looks for themselves: nothing is settled for them. */
  settles = true,
) {
  yield* syncOwnFeedItems(orgId, charge.person, charge.day);
  const sql = yield* SqlClient.SqlClient;
  const from = addDays(charge.day, -DAYS);
  const isWorth = makeWorth();
  const bills = yield* billsNear(orgId, systemWho(), target, from, addDays(charge.day, LATE));
  const apartOf = (one: Near) => Math.min(...one.days.map((day) => daysFrom(charge.day, day)));
  const all = bills.flatMap((one) => {
    const like = likeness(charge, one);
    return like === undefined
      ? []
      : [{ ...like, apart: apartOf(one), day: daysFrom(charge.day, one.days[0] ?? charge.day) }];
  });
  const loose = yield* Effect.filter(bills, (one) =>
    Effect.gen(function* () {
      if (apartOf(one) > POSTED || all.some((each) => each.id === one.recordId)) return false;
      const how = isLoose(charge, one);
      return how === "rate" ? (yield* isWorth(charge, one, charge.day)) === true : how === "part";
    }),
  );
  const open = yield* opens([...all.map((one) => one.id), ...loose.map((one) => one.recordId)]);
  const hidden = all.flatMap((one) =>
    one.isAlike && one.isSameMoney && one.apart <= POSTED && !open.has(one.id) ? [one.id] : [],
  );
  if (hidden.length)
    return { held: hidden, twin: undefined, pair: undefined, like: [...hidden, ...open.keys()] };
  if (open.size === 0) return { twin: undefined, pair: undefined, like: [] };
  const made = new Map(
    (yield* toldOf(orgId, charge.person, [...open.keys()])).map((row) => [row.record, row]),
  );
  const isPosted = (id: string) => isStatementFeed(made.get(id)?.feedId ?? "");
  const near = all
    .filter(({ id, apart }) => open.has(id) && (apart <= DAYS || (apart <= POSTED && isPosted(id))))
    .toSorted((a, b) => Math.abs(a.day) - Math.abs(b.day));
  const isEarlier = (one: { readonly id: string; readonly day: number }) =>
    isPosted(one.id) && one.day < 0;
  // Whichever sender told of it: a second payment looks just like another mail of the first.
  const tellings = yield* sql<Money & { readonly record: string }>`SELECT same.value AS record,
      COALESCE(i.minor, 0) AS minor, COALESCE(i.currency, '') AS currency
      FROM avalon_engine_feed_items i JOIN avalon_engine_feeds f USING (org_id, feed_id),
        json_each(i.same_json) same
      WHERE i.org_id = ${orgId} AND f.person_id = ${charge.person} AND i.state = 'skipped'
        AND i.same_json <> '[]'`;
  const told = new Set(tellings.map((row) => row.record));
  const twin = near.find((one) => {
    const by = made.get(one.id)?.feedId;
    return (
      one.isSure &&
      one.isMine &&
      by !== undefined &&
      by !== charge.feedId &&
      !told.has(one.id) &&
      !isEarlier(one)
    );
  });
  // One sender that names two shops tells of two charges, however alike the amounts.
  const like = near.flatMap(({ id, isAlike }) =>
    isAlike || made.get(id)?.feedId !== charge.feedId ? [id] : [],
  );
  const [only] = like;
  const other = only === undefined || like.length > 1 ? undefined : made.get(only);
  const isOne =
    settles &&
    twin === undefined &&
    other !== undefined &&
    other.feedId !== charge.feedId &&
    !told.has(other.record) &&
    !near.some((one) => one.id === other.record && isEarlier(one)) &&
    (yield* settlePair(orgId, charge.person, charge, other));
  // Posted later than a charge ever surely is, or a part of one another sender told of. One whose own
  // mail came is whole: the next amount there is another payment.
  const isWhole = ({ recordId, minor, currency }: Near) =>
    tellings.some(
      (row) => row.record === recordId && (row.minor === minor || row.currency !== currency),
    );
  const maybe = [
    ...all.flatMap(({ id, apart }) => (open.has(id) && apart > POSTED && isPosted(id) ? [id] : [])),
    ...loose.flatMap((one) =>
      open.has(one.recordId) &&
      made.get(one.recordId)?.feedId !== charge.feedId &&
      (apartOf(one) <= DAYS || isPosted(one.recordId)) &&
      !isWhole(one)
        ? [one.recordId]
        : [],
    ),
  ];
  return { twin: twin?.id, pair: isOne ? only : undefined, like: [...like, ...maybe] };
});
