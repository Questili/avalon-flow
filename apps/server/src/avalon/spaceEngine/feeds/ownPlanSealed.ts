import * as Schema from "effect/Schema";

/** What one card for all of a person's subscriptions holds sealed (`ownPlan.ts`). */

const Money = { minor: Schema.Int, currency: Schema.String };
const Item = Schema.Struct({ feedId: Schema.String, itemId: Schema.String });
export type AheadItem = typeof Item.Type;
const Payment = Schema.Struct({
  /** The mails that tell of it: a receipt, and the card's own alert. */
  items: Schema.Array(Item),
  shop: Schema.String,
  day: Schema.String,
  /** What they get back: what the card was charged, where a mail says so. */
  ...Money,
  /** What the receipt says, when that is another currency. */
  receipt: Schema.optionalKey(Schema.Struct(Money)),
  /** Others of this card the Space finds alike, as it was tried: they are two payments. */
  notSameAs: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type OwnPlanPayment = typeof Payment.Type;
const Line = Schema.Struct({
  id: Schema.String,
  what: Schema.String,
  shop: Schema.String,
  ...Money,
  every: Schema.String,
  renews: Schema.NullOr(Schema.String),
  /** The one already there that it is. */
  existing: Schema.optionalKey(Schema.Struct({ id: Schema.String, rev: Schema.Int })),
  feeds: Schema.Array(Schema.String),
  shops: Schema.Array(Schema.String),
  payments: Schema.Array(Payment),
  /** Payments already there, which go under it. */
  links: Schema.Array(Schema.Struct({ id: Schema.String, rev: Schema.Int })),
  /** The mails that tell of a payment already there, as the card said: they aren't asked about again. */
  there: Schema.Array(Schema.Struct({ items: Schema.Array(Item), record: Schema.String })),
  /** Payments the Space finds like one already there: their person is asked about each. */
  maybe: Schema.Array(
    Schema.Struct({ items: Schema.Array(Item), same: Schema.Array(Schema.String) }),
  ),
});
export type OwnPlanLine = typeof Line.Type;
/** What the card's tap does, whole. */
export const SealedOwnPlan = Schema.Struct({
  /** Whose mailbox and money it is: only their tap does it. */
  own: Schema.String,
  lines: Schema.Array(Line),
  /** Every sender that was read for it, as it was read. */
  feeds: Schema.Array(
    Schema.Struct({ feedId: Schema.String, mark: Schema.String, isNew: Schema.Boolean }),
  ),
  /** Payments that fit two of the lines: their person is asked once the rest is in. */
  asks: Schema.Array(Item),
});
export type SealedOwnPlan = typeof SealedOwnPlan.Type;
