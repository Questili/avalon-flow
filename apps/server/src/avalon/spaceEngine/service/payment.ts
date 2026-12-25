import { AVALON_NO_CURRENCY } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { companyDetailValue, type CompanyDetailName } from "../companyDetails.ts";
import type { Cmd, Outcome, Shown, SpaceStore, Who } from "../types.ts";
import { mayPay, type Paying, payingOf } from "./paying.ts";
import { rightsOf } from "./rights.ts";
import { beginsAs, toldBy } from "./shapes.ts";

/**
 * What pays a new bill in full on its own day, filled in as its form would be from what the bill
 * says. Undefined when the bill itself is refused, or this person may not add one.
 */
export const paymentFor = Effect.fn("SpaceEngine.paymentFor")(function* <E, R>(
  asker: {
    readonly store: SpaceStore;
    readonly org: string;
    readonly who: Who;
    readonly home?: string | undefined;
    readonly today: string;
    readonly now?: string | undefined;
  },
  by: Paying,
  bill: {
    readonly kind: string;
    /** Its name in the request, which the payment links to. */
    readonly as: string;
    readonly day: string;
    readonly money: { readonly minor: number; readonly currency: string };
  },
  wouldAdd: (shown: Shown) => Effect.Effect<Outcome, E, R>,
) {
  const { store, org, who, home = AVALON_NO_CURRENCY, today, now } = asker;
  const { c } = yield* store.company(org);
  const rights = rightsOf(c, who);
  if (!mayPay(rights, by)) return undefined;
  const ours = [by.link, by.amount, by.day];
  const kind = c.kinds[by.kind]!;
  // A field with a `start` gets it as it is saved; only a form fills in what one suggests.
  const suggested = Object.values(kind.fields).filter(
    (field) =>
      field.suggest &&
      !field.start &&
      !ours.includes(field.name) &&
      rights.fills(by.kind, "add", field.name),
  );
  const read = suggested.flatMap((field) => toldBy(field) ?? []);
  const tried = yield* wouldAdd({
    [bill.kind]: read.flatMap(({ link, name }) => (link === by.link ? name : [])),
  });
  if (!("ok" in tried)) return undefined;
  const would = tried.would?.find((row) => row.kind === bill.kind);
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
        suggested.flatMap((field) => {
          const value = beginsAs(asking, field, by.link, would);
          return value === null ? [] : [[field.name, value]];
        }),
      ),
      ...(kind.cur === "@" ? { currency: bill.money.currency } : {}),
      [by.link]: `$${bill.as}`,
      [by.amount]: bill.money,
      [by.day]: bill.day,
    },
  } satisfies Extract<Cmd, { readonly do: "add" }>;
});

const isMoney = (value: unknown): value is { readonly minor: number; readonly currency: string } =>
  typeof value === "object" && value !== null && "minor" in value && "currency" in value;
type Adding = Extract<Cmd, { readonly do: "add" }>;
/** A command as a form sends it, which may say that what it adds is paid already. */
export type SentCmd = Cmd | (Adding & { readonly paid?: true });
/**
 * What a person sent, with a payment after it for each new bill they said is paid already: all of
 * it is saved, or none. Says why when this person can't record payments.
 */
export const withPayments = Effect.fn("SpaceEngine.withPayments")(function* <E, R>(
  asker: Parameters<typeof paymentFor>[0],
  sent: ReadonlyArray<SentCmd>,
  wouldAdd: (commands: ReadonlyArray<Cmd>, shown: Shown) => Effect.Effect<Outcome, E, R>,
) {
  const isPaid = (one: SentCmd): one is Adding & { readonly paid: true } =>
    one.do === "add" && "paid" in one && one.paid === true;
  if (!sent.some(isPaid)) return { commands: sent };
  const { c } = yield* asker.store.company(asker.org);
  const rights = rightsOf(c, asker.who);
  const commands: Array<Cmd> = [];
  const payments: Array<Cmd> = [];
  for (const [step, one] of sent.entries()) {
    if (!isPaid(one)) {
      commands.push(one);
      continue;
    }
    const { paid: _paid, ...given } = one;
    const bill = { ...given, as: one.as ?? `paid_${step}` };
    commands.push(bill);
    const kind = c.kinds[one.kind];
    const by = kind && payingOf(c, kind);
    if (by === undefined || !mayPay(rights, by))
      return { say: "You can't record that this is paid.", step };
    const { amount = "", day = "" } = kind?.d.takes?.bills ?? {};
    const [money, on] = [one.with[amount], one.with[day]];
    // With no amount the bill itself is refused, and says so.
    if (!isMoney(money)) continue;
    const payment = yield* paymentFor(
      asker,
      by,
      {
        kind: one.kind,
        as: bill.as,
        day: typeof on === "string" ? on.slice(0, 10) : asker.today,
        money,
      },
      (shown) => wouldAdd([bill], shown),
    );
    if (payment !== undefined) payments.push(payment);
  }
  return { commands: [...commands, ...payments] };
});
