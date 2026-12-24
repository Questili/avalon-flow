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
import { fold } from "../../work/nameMatch.ts";
import { systemWho } from "../service/chatRefs.ts";
import { paidThemselves } from "../service/ownPaid.ts";
import { rightsOf } from "../service/rights.ts";
import { kindWords } from "../service/words.ts";
import type { Company, Who } from "../types.ts";
import type { FeedMail, Found } from "./readMail.ts";
import type { MeantField } from "./readMeaning.ts";
import { decodeSame } from "./schema.ts";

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
/** "FIGMA* MONTHLY" on a card and "Figma, Inc." on a receipt may be one shop. */
export const mayBeOneShop = (one: string, other: string) => {
  const [a, b] = [shopKey(one).split(" "), shopKey(other).split(" ")];
  const within = (few: ReadonlyArray<string>, many: ReadonlyArray<string>) =>
    few.every((word) => many.includes(word)) || (few[0]!.length > 3 && many.includes(few[0]!));
  return within(a, b) || within(b, a);
};

export const shopSaid = Effect.fn("SpaceFeeds.shopSaid")(function* (
  orgId: AvalonOrgId,
  person: string,
  shop: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ says: "yes" | "no" }>`SELECT says FROM avalon_engine_own_shops
    WHERE org_id = ${orgId} AND person_id = ${person} AND shop = ${shopKey(shop)}`;
  return row?.says;
});
/** Everything they said so, by `shopKey`. */
export const shopsSaid = Effect.fn("SpaceFeeds.shopsSaid")(function* (
  orgId: AvalonOrgId,
  person: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ shop: string; says: "yes" | "no" }>`SELECT shop, says
    FROM avalon_engine_own_shops WHERE org_id = ${orgId} AND person_id = ${person}`;
  return new Map(rows.map((row) => [row.shop, row.says]));
});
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
    ? { id: one.recordId, isAlike, isMine, isSameMoney }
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
  const used = new Set<string>();
  for (const { at, id } of pairs.toSorted((a, b) => a.rank - b.rank)) {
    if (counted.has(at) || used.has(id)) continue;
    counted.set(at, id);
    used.add(id);
  }
  return counted;
});

/**
 * Records this charge may already be. Amounts in two currencies are never worked into each other:
 * the same shop in the same days is enough to ask. `twin`: the same charge told by another of this
 * person's senders, a receipt and its card alert, each of which stands for one record only.
 */
export const sameCharge = Effect.fn("SpaceFeeds.sameCharge")(function* (
  orgId: AvalonOrgId,
  target: OwnTarget,
  charge: Charge & { readonly feedId: string },
) {
  const sql = yield* SqlClient.SqlClient;
  const from = addDays(charge.day, -DAYS);
  const near = (yield* billsNear(
    orgId,
    systemWho(),
    target,
    from,
    addDays(charge.day, DAYS),
  )).flatMap((one) => likeness(charge, one) ?? []);
  if (near.length === 0) return { twin: undefined, like: [] };
  const made = new Map(
    (yield* sql<{ record: string; feedId: string }>`SELECT i.record_id AS record,
        i.feed_id AS "feedId"
      FROM avalon_engine_feed_items i JOIN avalon_engine_feeds f USING (org_id, feed_id)
      WHERE i.org_id = ${orgId} AND f.person_id = ${charge.person} AND i.state = 'made'
        AND i.record_id IN ${sql.in(near.map((one) => one.id))}`).map((row) => [
      row.record,
      row.feedId,
    ]),
  );
  const told = new Set(
    (yield* sql<{ same: string }>`SELECT same_json AS same FROM avalon_engine_feed_items
      WHERE org_id = ${orgId} AND feed_id = ${charge.feedId} AND state = 'skipped'
        AND same_json <> '[]'`).flatMap(({ same }) => {
      const ids = decodeSame(same);
      return ids._tag === "Some" ? ids.value : [];
    }),
  );
  const twin = near.find(({ id, isAlike, isMine }) => {
    const by = made.get(id);
    return isAlike && isMine && by !== undefined && by !== charge.feedId && !told.has(id);
  });
  return {
    twin: twin?.id,
    // One sender that names two shops tells of two charges, however alike the amounts.
    like: near.flatMap(({ id, isAlike }) =>
      isAlike || made.get(id) !== charge.feedId ? [id] : [],
    ),
  };
});
