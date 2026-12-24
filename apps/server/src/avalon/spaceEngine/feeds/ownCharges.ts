import type {
  AvalonEngineFeedPlan,
  AvalonEngineFeedProblem,
  AvalonOrgId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import {
  type BillNear,
  type BillTarget,
  billsNear,
  billTargetIn,
} from "../../bills/spaceTarget.ts";
import { addDays } from "../../dayText.ts";
import { outsideSource } from "../../lead/OutsideContent.ts";
import { fold } from "../../work/nameMatch.ts";
import { systemWho } from "../service/chatRefs.ts";
import { paidThemselves } from "../service/ownPaid.ts";
import { rightsOf } from "../service/rights.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { kindWords } from "../service/words.ts";
import type { Company, Who } from "../types.ts";
import type { FeedMail, Found } from "./readMail.ts";
import type { MeantField } from "./readMeaning.ts";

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
  "purchase from a shop or service, or refund of one (paying off a card or loan is neither)";
/** Asked beside a Space's own fields, whose names are all in small letters. */
const WAY = "WAY";
const REFUNDED = "Refunded";
const wayField: MeantField = {
  name: WAY,
  label: "Whether the shop was paid or gave money back",
  kind: "choice",
  choices: [
    { id: "paid", label: "Paid" },
    { id: "refunded", label: REFUNDED },
  ],
  need: true,
  hasStart: false,
};

/** What is asked of the mail. A card alert names no thing bought: the shop then stands for it. */
export const ownAsk = (
  { amountField, fromField }: OwnTarget,
  fields: ReadonlyArray<MeantField>,
): ReadonlyArray<MeantField> => [
  ...fields.map((one) => ({ ...one, need: one.name === amountField || one.name === fromField })),
  wayField,
];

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
  // Such a mail comes with the charge. A day it writes in an order that can't be told is that day.
  const day = out.get(dayField);
  if (day === undefined || "say" in day) out.set(dayField, { value: mail.received.slice(0, 10) });
  return out;
};

/** A shop as it is remembered: without the numbers a card or a receipt adds to its name each time. */
export const shopKey = (name: string) => {
  const words = fold(name).split(" ");
  const named = words.filter((word) => !/\p{N}/u.test(word));
  return (named.length > 0 ? named : words).join(" ");
};
/** "FIGMA* MONTHLY" is Figma. "Google Ads" and "Google One" share a word and are two. */
const isOneShop = (one: string, other: string) => {
  const [a, b] = [shopKey(one).split(" "), shopKey(other).split(" ")];
  return a.every((word) => b.includes(word)) || b.every((word) => a.includes(word));
};
/** "FIGMA* MONTHLY" on a card and "Figma, Inc." on a receipt may be one shop. */
export const mayBeOneShop = (one: string, other: string) => {
  const [a, b] = [shopKey(one).split(" "), shopKey(other).split(" ")];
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

/** How far an amount may be from a last one, each currency by itself: rates and plans move a bit. */
const NEAR_PERCENT = 15;
const isNear = (now: Told, last: { readonly minor: number; readonly currency: string }) =>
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
      isNear(a, last) && isNear(b, { minor: last.otherMinor, currency: last.otherCurrency }),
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
const likeness = (charge: Charge, one: BillNear) => {
  const { minor } = one;
  if (minor === null || (one.payer !== null && one.payer !== charge.person)) return undefined;
  const isAlike = mayBeOneShop(charge.shop, one.vendor ?? one.title);
  const said = [charge, ...(charge.also === undefined ? [] : [charge.also])];
  const isSameMoney = said.some((each) => each.minor === minor && each.currency === one.currency);
  const isOtherMoney =
    said.every((each) => each.currency !== one.currency) &&
    Math.sign(minor) === Math.sign(charge.minor);
  const isMine = one.payer !== null;
  return (isSameMoney && (isAlike || isMine)) || (isOtherMoney && isAlike)
    ? {
        id: one.recordId,
        isAlike,
        isMine,
        isSameMoney,
        isSure: isSameMoney && isOneShop(charge.shop, one.vendor ?? one.title),
      }
    : undefined;
};

/**
 * Which record each line of a statement already is, by its place: the likeliest first, and one
 * record for one line only, so two rides of one price are two.
 */
export const countedLines = Effect.fn("SpaceFeeds.countedLines")(function* (
  orgId: AvalonOrgId,
  target: OwnTarget,
  lines: ReadonlyArray<Charge>,
  opens: Opens,
  /** Records other lines of it already are. */
  isTaken: (record: string) => boolean = () => false,
) {
  const counted = new Map<number, string>();
  const days = lines.map((line) => line.day).toSorted();
  const [first, last] = [days[0], days.at(-1)];
  if (first === undefined || last === undefined) return counted;
  const byDay = new Map<string, Array<BillNear>>();
  const [from, to] = [addDays(first, -DAYS), addDays(last, DAYS)];
  for (const one of yield* billsNear(orgId, systemWho(), target, from, to))
    for (const day of new Set(one.days)) byDay.set(day, [...(byDay.get(day) ?? []), one]);
  const pairs = lines.flatMap((line, at) =>
    Array.from({ length: DAYS * 2 + 1 }, (_, day) => day - DAYS).flatMap((apart) =>
      (byDay.get(addDays(line.day, apart)) ?? []).flatMap((one) => {
        const like = likeness(line, one);
        if (like === undefined || isTaken(like.id)) return [];
        const rank = like.isAlike ? (like.isSameMoney ? 0 : 1) : 2;
        return [{ at, id: like.id, rank: rank * 10 + Math.abs(apart) }];
      }),
    ),
  );
  const open = yield* opens([...new Set(pairs.map((one) => one.id))]);
  const used = new Set<string>();
  for (const { at, id } of pairs.toSorted((a, b) => a.rank - b.rank)) {
    if (counted.has(at) || used.has(id) || !open.has(id)) continue;
    counted.set(at, id);
    used.add(id);
  }
  return counted;
});

/**
 * Records this charge may already be. Amounts in two currencies are never worked into each other:
 * the same shop in the same days is enough to ask. `twin`: the same amount at the same shop, told by
 * another of this person's senders, a receipt and its alert, while no other mail was settled to it.
 * `pair`: the only one it may be, told by a sender they said tells of the same payments.
 */
export const sameCharge = Effect.fn("SpaceFeeds.sameCharge")(function* (
  orgId: AvalonOrgId,
  target: OwnTarget,
  charge: Charge & { readonly feedId: string },
  opens: Opens,
  /** Off while somebody looks for themselves: nothing is settled for them. */
  settles = true,
) {
  const sql = yield* SqlClient.SqlClient;
  const from = addDays(charge.day, -DAYS);
  const all = (yield* billsNear(
    orgId,
    systemWho(),
    target,
    from,
    addDays(charge.day, DAYS),
  )).flatMap((one) => likeness(charge, one) ?? []);
  const open = yield* opens(all.map((one) => one.id));
  const near = all.filter((one) => open.has(one.id));
  if (near.length === 0) return { twin: undefined, pair: undefined, like: [] };
  const made = new Map(
    (yield* toldOf(
      orgId,
      charge.person,
      near.map((one) => one.id),
    )).map((row) => [row.record, row]),
  );
  // Whichever sender told of it: a second payment looks just like another mail of the first.
  const told = new Set(
    (yield* sql<{ record: string }>`SELECT DISTINCT same.value AS record
      FROM avalon_engine_feed_items i JOIN avalon_engine_feeds f USING (org_id, feed_id),
        json_each(i.same_json) same
      WHERE i.org_id = ${orgId} AND f.person_id = ${charge.person} AND i.state = 'skipped'
        AND i.same_json <> '[]'`).map((row) => row.record),
  );
  const twin = near.find(({ id, isMine, isSure }) => {
    const by = made.get(id)?.feedId;
    return isSure && isMine && by !== undefined && by !== charge.feedId && !told.has(id);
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
    (yield* settlePair(orgId, charge.person, charge, other));
  return { twin: twin?.id, pair: isOne ? only : undefined, like };
});
