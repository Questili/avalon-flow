// paidNow.ts: something added already paid is saved with its payment, both or neither.
import { AVALON_NO_CURRENCY } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { companyDetailValue } from "../companyDetails.ts";
import { kindOfId } from "../engine.ts";
import type { Cmd, Outcome, Shown } from "../types.ts";
import type { Drawing } from "./lists.ts";
import { ALREADY_PAID, alreadyPaid, payingOf, type Paying } from "./ownPaid.ts";
import { rightsOf } from "./rights.ts";
import { beginsAs, toldBy } from "./shapes.ts";

type Asker = Pick<Drawing, "store" | "org" | "who" | "today" | "now" | "home">;
type Adding = Extract<Cmd, { readonly do: "add" }>;
type Money = { readonly minor: number; readonly currency: string };

/**
 * What pays a new record in full on this day, filled in as its form would be from what that record
 * says. Undefined when this person may not add one, or the record itself is refused.
 */
export const paymentFor = Effect.fn("SpaceEngine.paymentFor")(function* <E, R>(
  one: Asker,
  paying: Paying,
  bill: Adding & { readonly as: string },
  paid: { readonly money: Money; readonly day: string },
  /** What adding that record would come to, saving nothing. */
  wouldAdd: (shown: Shown) => Effect.Effect<Outcome, E, R>,
) {
  const { store, org, who, today, now } = one;
  const { c } = yield* store.company(org);
  const rights = rightsOf(c, who);
  const fills = (name: string) => rights.fills(paying.kind, "add", name);
  const ours = [paying.link, paying.amount, paying.day];
  if (!rights.may(paying.kind, "add") || !ours.every(fills)) return undefined;
  const kind = c.kinds[paying.kind]!;
  // A field with a `start` gets it as it is saved; only a form fills in what one suggests.
  const suggested = Object.values(kind.fields).filter(
    (field) => field.suggest && !field.start && !ours.includes(field.name) && fills(field.name),
  );
  const read = suggested.flatMap((field) => toldBy(field) ?? []);
  const tried = yield* wouldAdd({
    [bill.kind]: read.flatMap(({ link, name }) => (link === paying.link ? name : [])),
  });
  // The record itself is refused, and says why on its own.
  if (!("ok" in tried)) return undefined;
  const saved = tried.would?.find((row) => row.kind === bill.kind);
  const details = store.details && (yield* store.details(org));
  const asking = {
    me: who.id,
    today,
    now,
    company: (name: Parameters<typeof companyDetailValue>[3]) =>
      companyDetailValue(details, today, one.home ?? AVALON_NO_CURRENCY, name),
  };
  return {
    do: "add",
    kind: paying.kind,
    with: {
      ...Object.fromEntries(
        suggested.flatMap((field) => {
          const value = beginsAs(asking, field, paying.link, saved);
          return value === null ? [] : [[field.name, value]];
        }),
      ),
      ...(kind.cur === "@" ? { currency: paid.money.currency } : {}),
      [paying.link]: `$${bill.as}`,
      [paying.amount]: paid.money,
      [paying.day]: paid.day,
    },
  } satisfies Adding;
});

/** Saves a new record and what pays it. The record is new, so its payment is too, whatever it looks like. */
export const savedWith = Effect.fn("SpaceEngine.savedWith")(function* <E, R>(
  bill: Adding,
  payment: Adding,
  act: (commands: ReadonlyArray<Cmd>) => Effect.Effect<Outcome, E, R>,
) {
  const both = yield* act([bill, payment]);
  return "ask" in both && both.step === 1
    ? yield* act([bill, { ...payment, notSameAs: both.ask }])
    : both;
});

/** The payments added in the same save as what they pay. One recorded since is somebody's own word. */
export const paidWith = Effect.fn("SpaceEngine.paidWith")(function* (
  { store, org, who }: Pick<Asker, "store" | "org" | "who">,
  paying: Paying,
  id: string,
  /** Only where that save came from here. */
  via?: RegExp,
) {
  const addOf = Effect.fnUntraced(function* (of: string) {
    return (yield* store.history(org, who, of))?.find((change) => change.op === "add");
  });
  const kept = yield* addOf(id);
  if (kept === undefined || via?.test(kept.via) === false) return [];
  const paid = yield* store.list(org, who, {
    kind: paying.kind,
    linked: { field: paying.link, to: id },
    size: 200,
  });
  const same: Array<string> = [];
  for (const row of paid?.rows ?? []) {
    const added = yield* addOf(row.id);
    if (added?.at === kept.at && added.by === kept.by && added.via === kept.via) same.push(row.id);
  }
  return same;
});

/**
 * Runs what a form sent. One added already paid goes in with its payment, and taking it back takes
 * that along. The answer speaks of the one command that was sent.
 */
export const actPaid = Effect.fn("SpaceEngine.actPaid")(function* <E, R>(
  one: Asker,
  commands: ReadonlyArray<Cmd>,
  act: (commands: ReadonlyArray<Cmd>, shown?: Shown) => Effect.Effect<Outcome, E, R>,
) {
  const [sent, another] = commands;
  if (sent === undefined || another !== undefined) return yield* act(commands);
  if (sent.do !== "add" && sent.do !== "reverse") return yield* act(commands);
  const { c } = yield* one.store.company(one.org);
  const kind = c.kinds[sent.do === "add" ? sent.kind : kindOfId(sent.id)];
  const paying = kind && payingOf(c, kind);
  if (kind === undefined || paying === undefined) return yield* act(commands);
  if (sent.do === "reverse") {
    const paid = yield* paidWith(one, paying, sent.id);
    if (paid.length === 0) return yield* act(commands);
    const gone = yield* act([...paid.map((id) => ({ do: "reverse" as const, id })), sent]);
    return "ok" in gone ? gone : { ...gone, step: 0 };
  }
  if (!(ALREADY_PAID in sent.with) || !alreadyPaid(c, rightsOf(c, one.who), kind))
    return yield* act(commands);
  const { [ALREADY_PAID]: said, ...fields } = sent.with;
  const slots = kind.d.takes!.bills!;
  const money = fields[slots.amount!] as Money | null | undefined;
  const isTheirs = slots.payer !== undefined && Boolean(fields[slots.payer]);
  // Without an amount it is refused for that, or there is nothing to have paid.
  if (said !== true || isTheirs || !money) return yield* act([{ ...sent, with: fields }]);
  const bill = { ...sent, as: "bill", with: fields };
  const day = fields[slots.day!];
  const payment = yield* paymentFor(
    one,
    paying,
    bill,
    { money, day: typeof day === "string" ? day.slice(0, 10) : one.today },
    (shown) => act([bill], shown),
  );
  if (payment === undefined) return yield* act([bill]);
  const both = yield* savedWith(bill, payment, act);
  if ("ok" in both || both.step === 0) return both;
  const { step: _step, ...why } = both;
  if ("ask" in why) return { ...why, step: 0 };
  const { field, ...refused } = why;
  const asked = { [paying.amount]: slots.amount, [paying.day]: slots.day }[field ?? ""];
  return { ...refused, step: 0, ...(asked === undefined ? {} : { field: asked }) };
});
