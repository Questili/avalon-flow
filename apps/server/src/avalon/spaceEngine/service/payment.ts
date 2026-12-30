import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import * as Effect from "effect/Effect";

import { companyDetailValue, type CompanyDetailName } from "../companyDetails.ts";
import type { C } from "../lang.ts";
import { kindOfId } from "../reader.ts";
import type { Cmd, Outcome, RawRow, Refusal, Shown, SpaceStore, Who, Written } from "../types.ts";
import { mayPay, type Paying, payingOf } from "./paying.ts";
import { rightsOf } from "./rights.ts";
import { beginsAs, toldBy } from "./shapes.ts";

type Asker = {
  readonly store: SpaceStore;
  readonly org: string;
  readonly who: Who;
  readonly home?: string | undefined;
  readonly today: string;
  readonly now?: string | undefined;
};
type Money = { readonly minor: number; readonly currency: string };
type Adding = Extract<Cmd, { readonly do: "add" }>;

/** What a payment's form offers to begin with. A field with a `start` gets it as it is saved. */
const suggestedOn = (c: C, who: Who, by: Paying) => {
  const rights = rightsOf(c, who);
  return Object.values(c.kinds[by.kind]!.fields).filter(
    (field) =>
      field.suggest &&
      !field.start &&
      ![by.link, by.amount, by.day].includes(field.name) &&
      rights.fills(by.kind, "add", field.name),
  );
};
/** What a try of the bill has to say for those to be filled in. */
const shownFor = (c: C, who: Who, by: Paying, billKind: string): Shown => ({
  [billKind]: suggestedOn(c, who, by).flatMap((field) => {
    const told = toldBy(field);
    return told?.link === by.link ? [told.name] : [];
  }),
});
/** What pays a bill in full on its own day, filled in as its form would be from what the bill says. */
const payment = Effect.fnUntraced(function* (
  { store, org, who, home = AVALON_NO_CURRENCY, today, now }: Asker,
  c: C,
  by: Paying,
  bill: {
    /** What the payment links to: its id, or "$" and its name in the request. */
    readonly to: string;
    readonly day: string;
    /** A bare number is in the bill's own currency, where a payment has no other. */
    readonly money: Money | number;
    /** The bill as it is, or would be saved. */
    readonly would: RawRow | undefined;
  },
) {
  const details = store.details && (yield* store.details(org));
  const asking = {
    me: who.id,
    today,
    now,
    company: (name: CompanyDetailName) => companyDetailValue(details, today, home, name),
  };
  return {
    do: "add",
    kind: by.kind,
    with: {
      ...Object.fromEntries(
        suggestedOn(c, who, by).flatMap((field) => {
          const value = beginsAs(asking, field, by.link, bill.would);
          return value === null ? [] : [[field.name, value]];
        }),
      ),
      ...(c.kinds[by.kind]!.cur === "@" && typeof bill.money === "object"
        ? { currency: bill.money.currency }
        : {}),
      [by.link]: bill.to,
      [by.amount]: bill.money,
      [by.day]: bill.day,
    },
  } satisfies Adding;
});

/** What pays a new bill. Undefined when the bill itself is refused, or this person may not add one. */
export const paymentFor = Effect.fn("SpaceEngine.paymentFor")(function* <E, R>(
  asker: Asker,
  by: Paying,
  bill: {
    readonly kind: string;
    readonly as: string;
    readonly day: string;
    readonly money: Money;
  },
  wouldAdd: (shown: Shown) => Effect.Effect<Outcome, E, R>,
) {
  const { c } = yield* asker.store.company(asker.org);
  if (!mayPay(rightsOf(c, asker.who), by)) return undefined;
  const tried = yield* wouldAdd(shownFor(c, asker.who, by, bill.kind));
  if (!("ok" in tried)) return undefined;
  const would = tried.would?.find((row) => row.kind === bill.kind);
  return yield* payment(asker, c, by, { ...bill, to: `$${bill.as}`, would });
});

/** What pays a bill already there. Undefined when this person may not record a payment. */
export const paymentOn = Effect.fn("SpaceEngine.paymentOn")(function* (
  asker: Asker,
  by: Paying,
  bill: { readonly row: RawRow; readonly day: string; readonly money: Money },
) {
  const { c } = yield* asker.store.company(asker.org);
  if (!mayPay(rightsOf(c, asker.who), by)) return undefined;
  return yield* payment(asker, c, by, { ...bill, to: bill.row.id, would: bill.row });
});

/** A command as a form sends it, which may say that what it adds is paid already. */
export type SentCmd = Cmd | (Adding & { readonly paid?: true });
const isPaid = (one: SentCmd): one is Adding & { readonly paid: true } =>
  one.do === "add" && "paid" in one && one.paid === true;
const isMoney = (value: unknown): value is Money =>
  typeof value === "object" && value !== null && "minor" in value && "currency" in value;

/**
 * Saves what a person sent. Something they said is paid already is saved with its payment, or not
 * at all: it is never left unpaid without a word. It goes by itself, as a form sends it, since a
 * payment finds its bill by a name, and another command could give that name to something else.
 */
export const savedWithPayment = Effect.fn("SpaceEngine.savedWithPayment")(function* <E, R>(
  asker: Asker,
  sent: ReadonlyArray<SentCmd>,
  attempt: (commands: ReadonlyArray<Cmd>, shown?: Shown) => Effect.Effect<Outcome, E, R>,
) {
  const step = sent.findIndex(isPaid);
  const one = sent[step];
  if (one === undefined || !isPaid(one)) return yield* attempt(sent);
  const no = (say: string): Refusal => ({ no: say, rule: "paid", step });
  if (sent.length > 1) return no("Add what is already paid on its own.");
  const { c } = yield* asker.store.company(asker.org);
  const kind = c.kinds[one.kind];
  const by = kind && payingOf(c, kind);
  if (by === undefined || !mayPay(rightsOf(c, asker.who), by))
    return no("You can't record that this is paid.");
  const { paid: _paid, ...given } = one;
  const bill = { ...given, as: "paid_bill" };
  const tried = yield* attempt([bill], shownFor(c, asker.who, by, one.kind));
  if (!("ok" in tried)) {
    // Sent again once it was saved, it may be refused now. The second command names nothing, so
    // this can only answer what was saved then, and never saves the bill alone.
    const again = yield* attempt([bill, { do: "reverse", id: "$" }]);
    return "ok" in again ? again : tried;
  }
  const { amount = "", day = "", payer } = kind?.d.takes?.bills ?? {};
  const would = tried.would?.find((row) => row.kind === one.kind);
  const paidBy = payer === undefined ? undefined : (would?.cells[payer] ?? one.with[payer]);
  if (paidBy != null && !(Array.isArray(paidBy) && paidBy.length === 0))
    return no("A personal expense can't be marked as paid by the company.");
  const [minor, on, said] = [would?.cells[amount], would?.cells[day], one.with[amount]];
  const [ofBill, ofPayment] = [kind?.fields[amount]?.ty, c.kinds[by.kind]!.fields[by.amount]?.ty];
  const currency = isMoney(said)
    ? said.currency
    : ofBill?.t !== "money"
      ? undefined
      : ofBill.cur === "home"
        ? asker.home
        : ofBill.cur === "@"
          ? (would?.currency ?? undefined)
          : undefined;
  const isSameCurrency = ofPayment?.t === "money" && ofPayment.cur === `@${by.link}`;
  if (typeof minor !== "number" || (currency === undefined && !isSameCurrency))
    return no("The payment for this couldn't be worked out, so nothing was saved.");
  const pays = yield* payment(asker, c, by, {
    to: `$${bill.as}`,
    day: typeof on === "string" ? on.slice(0, 10) : asker.today,
    money: currency === undefined ? minor : { minor, currency },
    would,
  });
  let both = yield* attempt([bill, pays]);
  // The bill is new, so what pays it is too, whatever it looks like.
  if ("ask" in both && both.step === 1)
    both = yield* attempt([bill, { ...pays, notSameAs: both.ask }]);
  if (!("no" in both) || both.step === 0) return both;
  // Nobody sent the payment itself, so what stops it is said of the form.
  const { field: _field, ...rest } = both;
  return { ...rest, step: 0 };
});

/** What Bank calls the match of a line with a payment. Its rule `match_stands` keeps the payment there. */
const BANK_MATCH = "explanations";
type Reversing = Extract<Cmd, { readonly do: "reverse" }>;
/** Most matches one payment is looked up with. With more, the rule says to remove them by hand. */
const MOST_MATCHES = 50;

/**
 * Tries these. What was refused because a bank line is matched to a payment that goes is tried once
 * more with the matches going in the same save, so the line is free again and never half of it is done.
 */
export const takingMatches = Effect.fn("SpaceEngine.takingMatches")(function* <
  S extends SentCmd,
  E,
  R,
>(
  { store, org, who }: Pick<Asker, "store" | "org" | "who">,
  commands: ReadonlyArray<S>,
  attempt: (commands: ReadonlyArray<S | Reversing>) => Effect.Effect<Outcome, E, R>,
) {
  const tried = yield* attempt(commands);
  // Hidden: the rule reads money received and paid, and they may open only one of the two.
  if (!("no" in tried) || (tried.rule !== "match_stands" && tried.rule !== "hidden")) return tried;
  const goes = new Set(commands.flatMap((one) => (one.do === "reverse" ? [one.id] : [])));
  const { fields = {} } = (yield* store.company(org)).c.kinds[BANK_MATCH] ?? {};
  const matches = new Set<string>();
  for (const to of goes)
    for (const { name, ty } of Object.values(fields)) {
      if (ty.t !== "link" || ty.to !== kindOfId(to)) continue;
      const linked = { field: name, to };
      const found = yield* store.list(org, who, { kind: BANK_MATCH, linked, size: MOST_MATCHES });
      for (const { id } of found?.rows ?? []) if (!goes.has(id)) matches.add(id);
    }
  if (matches.size === 0) return tried;
  const both = yield* attempt([
    ...[...matches].map((id) => ({ do: "reverse" as const, id })),
    ...commands,
  ]);
  return "ok" in both ? both : tried;
});

/** Said of a save that took a bank match along nobody named: one it wrote that was there before. */
export const alsoUnmatched = (
  commands: ReadonlyArray<SentCmd>,
  wrote: ReadonlyArray<Pick<Written, "id" | "kind" | "rev">>,
) =>
  wrote.some(
    ({ id, kind, rev }) =>
      kind === BANK_MATCH &&
      rev > 1 &&
      !commands.some((one) => one.do === "reverse" && one.id === id),
  )
    ? "Also removed the bank match."
    : undefined;
