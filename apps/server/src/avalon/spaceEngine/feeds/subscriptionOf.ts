import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";

import type { BillTarget } from "../../bills/spaceTarget.ts";
import { dayOfMonth, daysBetween, nextRepeatDate, TOO_FAR } from "../repeatDate.ts";
import { everyRow, isRowDone } from "../service/chatRefs.ts";
import { rightsOf } from "../service/rights.ts";
import type { Company, RawRow, Who } from "../types.ts";
import { isNearAmount, isOneShop, makeWorth } from "./ownCharges.ts";

/**
 * Which subscription a receipt is for. The shop says which it may be, and the amount which it is:
 * what it was charged before counts as its amount too, so a new price is asked about once. Kinds and
 * fields are what the Space says of them (`takes.subscriptions`).
 */
export type Subscribed = {
  readonly id: string;
  readonly title: string;
  readonly payback: string | null;
};
export type SubscriptionFound =
  | { readonly _tag: "one"; readonly one: Subscribed }
  /** Likely one of these, and only a person can tell. */
  | { readonly _tag: "ask"; readonly among: ReadonlyArray<Subscribed> }
  | undefined;
type Receipt = {
  readonly shop: string;
  readonly minor: number;
  readonly currency: string;
  readonly day: string;
  /** Who paid it themselves. Null for the company. */
  readonly payer: string | null;
};

/** How far from its renewal a receipt comes, like whatever else one charge brings. */
export const DAYS = 3;
/** A price seldom moves further than this at once: past it, it is something else from that shop. */
const TIMES = 2;
/** Fifty years of weeks. */
const MOST_STEPS = 2_600;
/** How many days a day is from the nearest renewal, past or to come. */
const fromRenewal = (day: string, renews: string | null, every: string | null) => {
  if (renews === null || every === null) return undefined;
  // Stepped from the earlier of the two to the later, by the earlier one's day of the month.
  const [from, to] = day < renews ? [day, renews] : [renews, day];
  let last = from;
  for (let steps = 0; steps < MOST_STEPS && last < to; steps += 1) {
    const next = nextRepeatDate(last, every, dayOfMonth(from));
    if (next === null || next === TOO_FAR) return undefined;
    if (next >= to) return Math.min(daysBetween(last, to), daysBetween(next, to));
    last = next;
  }
  return last === to ? 0 : undefined;
};

const textIn = (row: RawRow, field: string | undefined) => {
  const value = field === undefined ? undefined : row.cells[field];
  return typeof value === "string" ? value : null;
};
const moneyIn = (row: RawRow, field: string) => {
  const minor = row.cells[field];
  return typeof minor === "number" && row.currency !== null
    ? [{ minor, currency: row.currency }]
    : [];
};

/** Reads the subscriptions this person may open once, for however many receipts follow. */
export const makeSubscriptionOf = Effect.fn("SpaceFeeds.makeSubscriptionOf")(function* (
  orgId: AvalonOrgId,
  who: Who,
  company: Company,
  target: BillTarget,
) {
  const { subscription } = target;
  const kind = subscription === undefined ? undefined : company.c.kinds[subscription.kind];
  const rows =
    subscription === undefined ||
    kind === undefined ||
    !rightsOf(company.c, who).fills(target.kind, "add", subscription.link)
      ? []
      : yield* everyRow(orgId, who, { kind: kind.name });
  const isWorth = makeWorth();
  type Paid = { id: string; minor: number; currency: string; day: string | null };
  const held = new Map<string, ReadonlyArray<Paid>>();
  /** Its receipts so far, with what each says was paid. */
  const receiptsOf = Effect.fn("SpaceFeeds.receiptsOf")(function* (id: string) {
    const had = held.get(id);
    if (had !== undefined || subscription === undefined) return had ?? [];
    const linked = { field: subscription.link, to: id };
    const found = (yield* everyRow(orgId, who, { kind: target.kind, linked })).flatMap((row) =>
      moneyIn(row, target.amountField).map((money) => ({
        ...money,
        id: row.id,
        day: textIn(row, target.dayField),
      })),
    );
    held.set(id, found);
    return found;
  });
  const asOne = (row: RawRow): Subscribed => ({
    id: row.id,
    title: textIn(row, subscription?.title) ?? "",
    payback: textIn(row, subscription?.payback),
  });
  /** One they chose themselves, if they may. */
  const named = (id: string) => {
    const row = rows.find((one) => one.id === id);
    return row && asOne(row);
  };
  /**
   * The one of theirs with this shop that renews about then, for a mail that gives no amount, and
   * whether that renewal's payment is there already.
   */
  const renewed = Effect.fn("SpaceFeeds.renewedOf")(function* ({
    shop,
    day,
    payer,
  }: Pick<Receipt, "shop" | "day" | "payer">) {
    if (subscription === undefined || kind === undefined) return undefined;
    const { title, amount, from } = subscription;
    const { on, every } = kind.repeat ?? {};
    const [only, ...others] = rows.filter((row) => {
      const off = fromRenewal(day, textIn(row, on), textIn(row, every));
      return (
        !isRowDone(kind, row) &&
        textIn(row, subscription.payer) === payer &&
        isOneShop(shop, textIn(row, from) ?? textIn(row, title) ?? "") &&
        off !== undefined &&
        off <= DAYS
      );
    });
    const [money] = only === undefined ? [] : moneyIn(only, amount);
    if (only === undefined || others.length > 0 || money === undefined) return undefined;
    const isThere = (yield* receiptsOf(only.id)).some(
      (one) => one.minor > 0 && one.day !== null && daysBetween(day, one.day) <= DAYS,
    );
    return { title: asOne(only).title, isThere, ...money };
  });
  const find = Effect.fn("SpaceFeeds.subscriptionOf")(function* ({
    shop,
    minor,
    currency,
    day,
    payer,
  }: Receipt) {
    if (subscription === undefined || kind === undefined || minor <= 0) return undefined;
    const { title, amount, from } = subscription;
    const here = rows.filter(
      (row) =>
        textIn(row, subscription.payer) === payer &&
        isOneShop(shop, textIn(row, from) ?? textIn(row, title) ?? ""),
    );
    const money = { minor, currency };
    const all = yield* Effect.forEach(
      here,
      Effect.fnUntraced(function* (row) {
        const before = yield* receiptsOf(row.id);
        const [now] = moneyIn(row, amount);
        const { on, every } = kind.repeat ?? {};
        const off = fromRenewal(day, textIn(row, on), textIn(row, every));
        const isDue = off === undefined || off <= DAYS;
        const isSame = now?.currency === currency;
        return {
          one: asOne(row),
          off,
          isDone: isRowDone(kind, row),
          isExact: [...(now === undefined ? [] : [now]), ...before].some(
            (one) => one.minor === minor && one.currency === currency,
          ),
          isNear:
            now !== undefined &&
            isDue &&
            (isSame ? isNearAmount(money, now) : (yield* isWorth(money, now, day)) === true),
          mayBe:
            now !== undefined &&
            isDue &&
            (!isSame || (minor <= now.minor * TIMES && now.minor <= minor * TIMES)),
        };
      }),
    );
    type One = (typeof all)[number];
    const asks = (some: ReadonlyArray<One>): SubscriptionFound => ({
      _tag: "ask",
      among: some.map((each) => each.one),
    });
    const sure = (some: ReadonlyArray<One>): SubscriptionFound => {
      // Two at one price: those that renew about then, and any that can't be told by its day.
      const dated = some.some((each) => each.off !== undefined && each.off <= DAYS)
        ? some.filter((each) => each.off === undefined || each.off <= DAYS)
        : some;
      const [only, ...others] = dated;
      if (only === undefined) return undefined;
      return others.length === 0 ? { _tag: "one", one: only.one } : asks(dated);
    };
    const live = all.filter((each) => !each.isDone);
    const exact =
      sure(live.filter((each) => each.isExact)) ??
      // An old payment of one cancelled since.
      sure(all.filter((each) => each.isDone && each.isExact));
    if (exact !== undefined) return exact;
    const near = live.filter((each) => each.isNear);
    if (near.length === 1) return sure(near);
    const maybe = live.filter((each) => each.isNear || each.mayBe);
    return maybe.length === 0 ? undefined : asks(maybe);
  });
  return { find, named, receiptsOf, renewed };
});
