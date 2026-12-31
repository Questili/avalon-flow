import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import type { AvalonChoicePicks } from "@t3tools/contracts/avalonChat";
import { avalonCurrency, formatAvalonMoney } from "@t3tools/contracts/avalonCurrency";
import { avalonDayName, formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import type { SubscriptionTarget } from "../../bills/spaceTarget.ts";
import { homeCurrency, readProfile, textLocale } from "../../work/companyProfile.ts";
import { dayIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { readyFor } from "../../work/referenceRates.ts";
import { dayOfMonth, daysBetween, nextRepeatDate, TOO_FAR } from "../repeatDate.ts";
import { everyRow, isRowDone } from "../service/chatRefs.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import type { Cmd } from "../types.ts";
import {
  followShop,
  isOneShop,
  makeInHome,
  makeWorth,
  NOT_HERE,
  OWN_ROAD,
  OWN_STAMP,
  ownProblem,
  ownTargetIn,
  type OwnTarget,
} from "./ownCharges.ts";
import type {
  AheadItem,
  OwnPlanLine as Line,
  OwnPlanPayment as Payment,
  SealedOwnPlan,
} from "./ownPlanSealed.ts";
import { makeSubscriptionOf, type MayBe, pickSubscription } from "./subscriptionOf.ts";

/**
 * One card for all of a person's subscriptions: what each is, what they paid for it so far as their own
 * mail tells, and the senders and shops to follow from then on. The mail is read first and adds nothing
 * (`ahead_to`); the tap writes exactly what the card said, all of it or none.
 */

/** What the agent says of one subscription. The payments come from the mail, never from the agent. */
export type AskedLine = {
  readonly what: string;
  readonly shop: string;
  readonly minor: number;
  readonly currency: string;
  readonly every: string;
  readonly from: ReadonlyArray<string>;
  readonly began?: string | undefined;
  readonly renews?: string | undefined;
  readonly id?: string | undefined;
  readonly another?: true | undefined;
};
/** A sender's mail as far as it was read for this. */
export type ReadAhead = {
  readonly feedId: string;
  readonly address: string;
  readonly mark: string;
  readonly isNew: boolean;
  readonly found: number;
  readonly done: number;
  readonly isListing: boolean;
  /** Why it doesn't go on by itself now. */
  readonly stuck: string | null;
};
export type HeldItem = {
  readonly feedId: string;
  readonly itemId: string;
  /** The mark a turn gets that reads what this mail says. */
  readonly outside: string;
  readonly isAhead: boolean;
  /** Found, but what it says couldn't be read. */
  readonly isUnread: boolean;
  readonly same: ReadonlyArray<string>;
  readonly record: string | null;
  readonly shop: string | null;
  readonly minor: number | null;
  readonly currency: string | null;
  readonly day: string | null;
};
/** What it tells of a payment, whole. */
type HeldCharge = Pick<Payment, "shop" | "minor" | "currency" | "day"> &
  Pick<HeldItem, "feedId" | "itemId">;
type Fails = SqlError.SqlError | AvalonChatError | Schema.SchemaError;
type Deps = {
  readonly readAhead: (
    asker: SpaceAsker,
    target: OwnTarget,
    senders: ReadonlyArray<{ readonly address: string; readonly currency: string }>,
    since: string,
  ) => Effect.Effect<ReadonlyArray<ReadAhead>, Fails, SqlClient.SqlClient>;
  /** Each looked at again beside what is there by now. */
  readonly itemsOf: (
    asker: SpaceAsker,
    target: OwnTarget,
    feeds: ReadonlyArray<string>,
    since: string,
  ) => Effect.Effect<ReadonlyArray<HeldItem>, Fails, SqlClient.SqlClient>;
  /** Ends the reading ahead: kept senders go on by themselves, the rest is let go. */
  readonly settle: (
    asker: SpaceAsker,
    plan: SealedOwnPlan,
    kept: ReadonlySet<string>,
    made: ReadonlyArray<{
      readonly payment: Payment;
      readonly record: string;
    }>,
    /** What was there already, as the card said, of the lines they kept. */
    lines: ReadonlyArray<Pick<Line, "there" | "maybe">>,
  ) => Effect.Effect<void, Fails, SqlClient.SqlClient>;
  /** Whether these still wait for the card, with nothing there that they may be. */
  readonly isStillNew: (
    asker: SpaceAsker,
    target: OwnTarget,
    items: ReadonlyArray<AheadItem>,
  ) => Effect.Effect<boolean, Fails, SqlClient.SqlClient>;
};

export type OwnPlanAsked = {
  readonly space: string;
  /** Left out, the day the company began. */
  readonly since?: string | undefined;
  readonly lines: ReadonlyArray<AskedLine>;
};
export type OwnPlanTap = {
  readonly space: string;
  readonly version: number;
  readonly sealed: SealedOwnPlan;
  /** The lines they took off. */
  readonly off: ReadonlyArray<string>;
  readonly requestId: string;
};
export type PlanProposal =
  | {
      readonly _tag: "reading";
      readonly found: number;
      readonly done: number;
      readonly stuck: string | null;
    }
  | {
      readonly _tag: "ask";
      readonly question: string;
      readonly detail: string;
      readonly picks: AvalonChoicePicks;
      readonly sealed: SealedOwnPlan;
      /** Marks for the turn that is told what the card says: shops are the mail's own words. */
      readonly outside: ReadonlyArray<string>;
      /** The Space's version it was drawn for. */
      readonly version: number;
    };
export type PlanTaken = {
  readonly subscriptions: number;
  readonly payments: number;
  readonly linked: number;
  /** Owed for the old payments, each currency by itself. */
  readonly owed: ReadonlyArray<string>;
  /** What they took off the card. */
  readonly leftOut: ReadonlyArray<string>;
  readonly spaceName: string;
};

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const notAllowed = (message: string) => new AvalonChatError({ reason: "not_allowed", message });
const CHANGED = "Something here changed after this card. Ask again for one that fits.";
/** A receipt and the card's alert for one charge come this close, as elsewhere in one's own mail. */
const DAYS = 3;
/** Sixty years of weeks. */
const MOST_STEPS = 3_200;

const sumsOf = (all: ReadonlyArray<{ readonly minor: number; readonly currency: string }>) => {
  const sums = new Map<string, number>();
  for (const { minor, currency } of all) sums.set(currency, (sums.get(currency) ?? 0) + minor);
  return [...sums].map(([currency, minor]) => ({ currency, minor }));
};
const said = (all: ReadonlyArray<{ readonly minor: number; readonly currency: string }>) =>
  sumsOf(all).map(({ minor, currency }) => formatAvalonMoney(minor, currency, { cents: "always" }));
/** An estimate, in whole rupees or dollars: its cents would say it is exact. */
const roughly = (minor: number, currency: string) => {
  const one = 10 ** avalonCurrency(currency).decimals;
  return formatAvalonMoney(Math.round(minor / one) * one || Math.round(minor), currency);
};
const andAll = (some: ReadonlyArray<string>) =>
  some.length < 2 ? (some[0] ?? "") : `${some.slice(0, -1).join(", ")} and ${some.at(-1)}`;
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** The renewals from a first day to today that no payment came for. */
const renewalsWithout = (
  every: string,
  first: string,
  today: string,
  days: ReadonlyArray<string>,
) => {
  const due: Array<string> = [];
  let at = first;
  for (let steps = 0; steps < MOST_STEPS && at < today; steps += 1) {
    due.push(at);
    const next = nextRepeatDate(at, every, dayOfMonth(first));
    if (next === null || next === TOO_FAR) break;
    at = next;
  }
  const paid = new Set<number>();
  for (const day of days) {
    let best = -1;
    for (const [n, one] of due.entries())
      if (best === -1 || daysBetween(day, one) < daysBetween(day, due[best]!)) best = n;
    paid.add(best);
  }
  return due.filter((_, n) => !paid.has(n));
};

/** "Mar, Jun 2025 and Jan 2026"; days themselves for what renews by the week. */
const monthsSaid = (every: string, days: ReadonlyArray<string>, locale: string) => {
  if (every.startsWith("week")) return andAll(days.map((day) => avalonDayName(day, locale)));
  const years = new Map<string, Array<string>>();
  for (const day of days) {
    const year = day.slice(0, 4);
    years.set(year, [
      ...(years.get(year) ?? []),
      formatAvalonWhen(Date.parse(day), "month", { zone: "UTC", locale }),
    ]);
  }
  return andAll([...years].map(([year, names]) => `${names.join(", ")} ${year}`));
};

export const makeOwnPlan = (deps: Deps) => {
  /** The records the tap writes. The names it gives them say which is which. */
  const commandsFor = (
    asker: SpaceAsker,
    target: OwnTarget,
    subscription: SubscriptionTarget,
    repeat: { readonly on: string; readonly every: string } | undefined,
    lines: ReadonlyArray<Line>,
  ) => {
    const person = asker.person.personId;
    const { paybackField } = target;
    const owed = paybackField?.owed;
    return lines.flatMap((line, at): ReadonlyArray<Cmd> => {
      const mine = {
        ...(subscription.payer === undefined ? {} : { [subscription.payer]: person }),
        ...(subscription.payback === undefined || owed === undefined
          ? {}
          : { [subscription.payback]: owed }),
        ...(subscription.from === undefined ? {} : { [subscription.from]: line.shop }),
        ...(repeat === undefined ? {} : { [repeat.every]: line.every }),
        ...(repeat === undefined || line.renews === null ? {} : { [repeat.on]: line.renews }),
        [subscription.amount]: { minor: line.minor, currency: line.currency },
      };
      const id = line.existing?.id ?? `$s${at}`;
      return [
        line.existing === undefined
          ? {
              do: "add",
              kind: subscription.kind,
              as: `s${at}`,
              with: { ...mine, currency: line.currency, [subscription.title]: line.what },
            }
          : { do: "edit", id: line.existing.id, rev: line.existing.rev, with: mine },
        ...line.payments.map((one, n): Cmd => ({
          do: "add",
          kind: target.kind,
          as: `p${at}_${n}`,
          with: {
            ...(target.titleField === undefined ? {} : { [target.titleField]: line.what }),
            ...(target.cur === "@" ? { currency: one.currency } : {}),
            [target.fromField]: one.shop,
            [target.amountField]: { minor: one.minor, currency: one.currency },
            [target.dayField]: one.day,
            [target.payerField]: person,
            ...(paybackField === undefined ? {} : { [paybackField.name]: paybackField.owed }),
            [subscription.link]: id,
            ...(one.receipt === undefined || target.notesField === undefined
              ? {}
              : { [target.notesField]: `Receipt: ${said([one.receipt])[0]}.` }),
          },
          ...(one.notSameAs === undefined ? {} : { notSameAs: one.notSameAs }),
        })),
        ...line.links.map((one): Cmd => ({
          do: "edit",
          id: one.id,
          rev: one.rev,
          with: { [subscription.link]: id },
        })),
      ];
    });
  };

  const placeOf = Effect.fn("SpaceFeeds.ownPlanPlace")(function* (
    asker: SpaceAsker,
    space: string,
  ) {
    const company = yield* asker.store.company(asker.org);
    const target = ownTargetIn(company);
    if (target?.space !== space) return yield* invalid(NOT_HERE.say);
    const stopped = ownProblem(company, asker.who, target);
    if (stopped !== undefined) return yield* notAllowed(stopped.say);
    const { subscription } = target;
    const kind = subscription === undefined ? undefined : company.c.kinds[subscription.kind];
    if (subscription === undefined || kind === undefined)
      return yield* invalid(
        `${target.spaceName} is from before a payment could belong to a subscription. An owner has to tap its update first: open ${target.spaceName}, then Manage.`,
      );
    const version = company.sources.find((one) => one.space === space)?.version ?? 0;
    return { company, target: { ...target, subscription }, subscription, kind, version };
  });

  const propose = Effect.fn("SpaceFeeds.proposeOwnPlan")(function* (
    asker: SpaceAsker,
    input: OwnPlanAsked,
  ): Effect.fn.Return<PlanProposal, Fails, SqlClient.SqlClient> {
    const { orgId } = asker;
    const person: string = asker.person.personId;
    const { company, target, subscription, kind, version } = yield* placeOf(asker, input.space);
    const today = dayIn(yield* Clock.currentTimeMillis, yield* ownerZone(orgId));
    const since = input.since ?? (yield* readProfile(orgId)).startedOn ?? undefined;
    if (since === undefined)
      return yield* invalid(
        "Nobody has said which day the company began, so there is no day to read old mail from. Ask them once, keep it with company_profile, then call this again.",
      );
    if (since > today) return yield* invalid("since can't be after today.");

    // One that is there already is changed, never added a second time.
    const { on, every } = kind.repeat ?? {};
    const rows = yield* everyRow(orgId, asker.who, { kind: kind.name });
    const wordIn = (cells: Readonly<Record<string, unknown>>, field: string | undefined) => {
      const value = field === undefined ? undefined : cells[field];
      return typeof value === "string" ? value : null;
    };
    const existing = yield* Effect.forEach(
      input.lines,
      Effect.fnUntraced(function* (line) {
        if (line.id !== undefined) {
          const row = rows.find((one) => one.id === line.id);
          if (row === undefined) return yield* invalid(`There is no ${line.id} they can open.`);
          if (row.currency !== line.currency)
            return yield* invalid(
              `${line.id} is billed in ${row.currency ?? "no currency"}, not ${line.currency}. Send that currency, or another: true for one more.`,
            );
          return row;
        }
        if (line.another === true) return undefined;
        const alike = rows.filter(
          (row) =>
            !isRowDone(kind, row) &&
            !input.lines.some((other) => other.id === row.id) &&
            [null, person].includes(wordIn(row.cells, subscription.payer)) &&
            isOneShop(
              line.shop,
              wordIn(row.cells, subscription.from) ?? wordIn(row.cells, subscription.title) ?? "",
            ),
        );
        if (alike.length > 0)
          return yield* invalid(
            `“${line.what}” may be there already: ${alike.map((row) => `${row.id} “${wordIn(row.cells, subscription.title) ?? ""}”`).join(", ")}. Send its id to use that one, or another: true when it is one more.`,
          );
        return undefined;
      }),
    );

    const senders = new Map<string, string>();
    for (const line of input.lines)
      for (const address of line.from)
        if (!senders.has(address.toLowerCase())) senders.set(address.toLowerCase(), line.currency);
    const feeds = yield* deps.readAhead(
      asker,
      target,
      [...senders].map(([address, currency]) => ({ address, currency })),
      since,
    );
    const left = feeds.some((one) => one.isListing || one.done < one.found);
    if (left)
      return {
        _tag: "reading",
        found: feeds.reduce((sum, one) => sum + one.found, 0),
        done: feeds.reduce((sum, one) => sum + one.done, 0),
        stuck: feeds.find((one) => one.stuck !== null)?.stuck ?? null,
      };

    const items = yield* deps.itemsOf(
      asker,
      target,
      feeds.map((one) => one.feedId),
      since,
    );
    const told = items.flatMap((one) => {
      const { shop, minor, currency, day } = one;
      return shop === null || minor === null || minor <= 0 || currency === null || day === null
        ? []
        : [{ ...one, shop, minor, currency, day }];
    });
    const [oldest] = told.map((one) => one.day).toSorted();
    if (oldest !== undefined) yield* readyFor(oldest);
    // What an earlier receipt of one that is there already said, mail or not.
    const mine = yield* makeSubscriptionOf(orgId, asker.who, company, target);
    const had = yield* Effect.forEach(existing, (row) =>
      row === undefined ? Effect.succeed([]) : mine.receiptsOf(row.id),
    );
    const isWorth = makeWorth();
    /** Which of a pair in two currencies the shop billed: the one a plan's price says, never their order. */
    const billedOf = (pair: ReadonlyArray<HeldCharge>) => {
      const saysSo = (isPrice: (line: AskedLine, one: HeldCharge) => boolean) => {
        const some = pair.filter((one) =>
          input.lines.some(
            (line) =>
              isOneShop(one.shop, line.shop) &&
              line.currency === one.currency &&
              isPrice(line, one),
          ),
        );
        return some.length === 1 ? some[0] : undefined;
      };
      return saysSo((line, one) => line.minor === one.minor) ?? saysSo(() => true);
    };

    // A receipt and the card's alert are one payment, and what the card was charged is what they get back.
    type Paid = Payment & { readonly record: string | null };
    const paid: Array<Paid> = [];
    const asks: Array<AheadItem> = [];
    const there = [...new Set(told.flatMap((one) => one.record ?? one.same))];
    const records = yield* Effect.forEach(there, (id) =>
      asker.store.record(asker.org, asker.who, id),
    );
    const known = new Map(records.flatMap((rec) => (rec === undefined ? [] : [[rec.id, rec]])));
    const free: Array<(typeof told)[number]> = [];
    // It may be one already there: only they can tell, and its month isn't a missing one.
    const doubts: Array<(typeof told)[number]> = [];
    for (const one of told.toSorted((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))) {
      const [only, ...others] = one.same;
      if (one.isAhead || one.record !== null) free.push(one);
      else if (only !== undefined) {
        const rec = others.length === 0 ? known.get(only) : undefined;
        const minor = rec?.cells[target.amountField];
        const had = {
          minor: typeof minor === "number" ? minor : null,
          currency: rec?.currency ?? null,
        };
        const isIt =
          had.currency === one.currency
            ? had.minor === one.minor
            : had.minor !== null && (yield* isWorth(one, had, one.day)) !== false;
        // Two mails of one sender are two payments, and one record is one of them.
        const isTaken = told.some(
          (other) =>
            other !== one &&
            other.feedId === one.feedId &&
            (other.record === only || (free.includes(other) && other.same[0] === only)),
        );
        (isIt && !isTaken ? free : doubts).push(one);
      }
    }
    const used = new Set<string>();
    for (const one of free) {
      if (used.has(one.itemId)) continue;
      used.add(one.itemId);
      const record = one.record ?? one.same[0] ?? null;
      const at = record === null ? -1 : paid.findIndex((other) => other.record === record);
      if (at !== -1) {
        const { feedId, itemId } = one;
        paid[at] = { ...paid[at]!, items: [...paid[at]!.items, { feedId, itemId }] };
        continue;
      }
      let twin: (typeof free)[number] | undefined;
      for (const other of record === null ? free : []) {
        if (
          used.has(other.itemId) ||
          !other.isAhead ||
          other.same.length > 0 ||
          other.feedId === one.feedId ||
          daysBetween(one.day, other.day) > DAYS ||
          !isOneShop(one.shop, other.shop)
        )
          continue;
        const isSame =
          one.currency === other.currency
            ? one.minor === other.minor
            : (yield* isWorth(one, other, one.day)) === true;
        if (!isSame) continue;
        twin = other;
        break;
      }
      if (twin !== undefined) used.add(twin.itemId);
      let [receipt, charge]: [HeldCharge | undefined, HeldCharge] = [undefined, one];
      if (twin !== undefined && twin.currency !== one.currency) {
        receipt = billedOf([one, twin]);
        if (receipt === undefined) {
          asks.push(...[one, twin].map(({ feedId, itemId }) => ({ feedId, itemId })));
          continue;
        }
        charge = receipt === one ? twin : one;
      }
      paid.push({
        items: [one, ...(twin === undefined ? [] : [twin])].map(({ feedId, itemId }) => ({
          feedId,
          itemId,
        })),
        shop: receipt?.shop ?? one.shop,
        day: receipt?.day ?? one.day,
        minor: charge.minor,
        currency: charge.currency,
        ...(receipt === undefined
          ? {}
          : { receipt: { minor: receipt.minor, currency: receipt.currency } }),
        record,
      });
    }

    const under = input.lines.map((): Array<Paid> => []);
    let others = items.filter((one) => one.isAhead && one.minor !== null && one.minor <= 0).length;
    for (const one of paid) {
      const priced = one.receipt ?? one;
      const here = input.lines.flatMap((line, at): ReadonlyArray<MayBe<number>> =>
        isOneShop(one.shop, line.shop)
          ? [
              {
                one: at,
                now: { minor: line.minor, currency: line.currency },
                before: had[at]!,
                renews: line.renews ?? wordIn(existing[at]?.cells ?? {}, on),
                every: line.every,
                isDone: false,
              },
            ]
          : [],
      );
      const found = yield* pickSubscription(here, { ...priced, day: one.day }, isWorth);
      // Of one plan alone an older price is on the card for them to see. Of two, only they can tell.
      const at =
        found?._tag === "one" ? found.one : found?.among.length === 1 ? found.among[0] : undefined;
      if (at !== undefined) under[at]!.push(one);
      else if (found !== undefined && one.record === null) asks.push(...one.items);
      else if (one.record === null) others += 1;
    }

    const firsts: Array<{
      readonly days: ReadonlyArray<string>;
      readonly doubts: number;
      readonly line: Line;
    }> = [];
    for (const [at, line] of input.lines.entries()) {
      const row = existing[at];
      const its = under[at]!;
      const alike = doubts.filter((one) => {
        const here = input.lines.filter((other) => isOneShop(one.shop, other.shop));
        return line === (here.find((other) => other.minor === one.minor) ?? here[0]);
      });
      const days = [
        ...[...its, ...alike].map((one) => one.day),
        ...had[at]!.flatMap((one) =>
          one.day === null || its.some(({ record }) => record === one.id) ? [] : [one.day],
        ),
      ].toSorted();
      const last = days.at(-1);
      const next =
        last === undefined ? null : nextRepeatDate(last, line.every, dayOfMonth(days[0]!));
      const renews =
        line.renews ?? wordIn(row?.cells ?? {}, on) ?? (next === TOO_FAR ? null : next);
      const heard = its.flatMap((one) => one.items.map((item) => item.feedId));
      firsts.push({
        days,
        doubts: alike.length,
        line: {
          id: String(at + 1),
          what: line.what,
          shop: line.shop,
          minor: line.minor,
          currency: line.currency,
          every: line.every,
          renews,
          ...(row === undefined ? {} : { existing: { id: row.id, rev: row.rev } }),
          feeds: feeds.flatMap((one) =>
            heard.includes(one.feedId) ||
            line.from.some((a) => a.toLowerCase() === one.address.toLowerCase())
              ? [one.feedId]
              : [],
          ),
          shops: [...new Set([line.shop, ...its.map((one) => one.shop)])],
          payments: its.flatMap(({ record, ...one }) => (record === null ? [one] : [])),
          maybe: [],
          there: its.flatMap(({ items: its, record }) =>
            record === null ? [] : [{ items: its, record }],
          ),
          links: its.flatMap(({ record }) => {
            const rec = record === null ? undefined : known.get(record);
            return rec === undefined || (rec.cells[subscription.link] ?? null) !== null
              ? []
              : [{ id: rec.id, rev: rec.rev }];
          }),
        },
      });
    }

    // Said now what the tap would be refused for, and what the Space finds alike.
    const lines = firsts.map((one) => one.line);
    const repeat = on === undefined || every === undefined ? undefined : { on, every };
    const settled = yield* tryLines(asker, target, subscription, repeat, lines);

    const locale = yield* textLocale(orgId);
    const home = yield* homeCurrency(orgId);
    const inHome = makeInHome(home);
    const day = (one: string) => avalonDayName(one, locale);
    const words = yield* Effect.forEach(
      firsts,
      Effect.fnUntraced(function* ({ days, doubts: alike }, at) {
        const line = settled[at]!;
        const unsure = alike + line.maybe.length;
        const asked = input.lines[at]!;
        const its = under[at]!;
        const first = asked.began ?? days[0];
        const gaps =
          first === undefined
            ? []
            : renewalsWithout(line.every, first, today, days).filter((due) => due >= since);
        const news = line.payments;
        const foreign = news.filter((one) => one.currency !== home);
        const worth = yield* Effect.forEach(foreign, (one) => inHome(one, one.day));
        const about = worth.reduce<number | undefined>(
          (sum, one) => (sum === undefined || one === undefined ? undefined : sum + one),
          0,
        );
        const addresses = feeds.flatMap((one) =>
          line.feeds.includes(one.feedId) ? [one.address] : [],
        );
        const there = its.filter((one) => one.record !== null).length;
        const joins = line.links.length;
        return {
          title: line.what,
          amount: `${said([line])[0]}, ${line.every}`,
          lines: [
            ...(line.existing === undefined ? [] : ["Changes the one already there."]),
            news.length === 0
              ? there + unsure > 0
                ? "No old payments to add."
                : "No old payments were found in your mail."
              : `${many(news.length, "old payment")}, ${
                  news.length === 1
                    ? day(news[0]!.day)
                    : `${day(news.map((one) => one.day).toSorted()[0]!)} to ${day(
                        news
                          .map((one) => one.day)
                          .toSorted()
                          .at(-1)!,
                      )}`
                }: ${andAll(said(news))} owed to you.`,
            ...(foreign.length === 0 || about === undefined
              ? []
              : [
                  `${foreign.length === news.length ? "That is" : `${andAll(said(foreign))} of it is`} about ${roughly(about, home)} at each day's rate.`,
                ]),
            ...(joins === 0
              ? []
              : [
                  `${many(joins, "payment")} already there ${joins === 1 ? "goes" : "go"} under it and ${joins === 1 ? "isn't" : "aren't"} added again.`,
                ]),
            ...(there === joins
              ? []
              : [
                  `${many(there - joins, "payment")} already there ${there - joins === 1 ? "stays as it is and isn't" : "stay as they are and aren't"} added again.`,
                ]),
            ...(unsure === 0
              ? []
              : [
                  `${many(unsure, "payment")} may be there already: you are asked in ${target.spaceName}, under What I paid.`,
                ]),
            ...(gaps.length === 0
              ? []
              : [`No payment was found in your mail for ${monthsSaid(line.every, gaps, locale)}.`]),
            addresses.length === 0
              ? "No mail to follow: its payments have to be added by hand or from a statement."
              : `From now on: payments in mail from ${andAll(addresses)}, for ${andAll(line.shops)}.`,
            ...(line.renews === null
              ? ["No renewal date is known."]
              : line.renews >= today
                ? [`Renews ${day(line.renews)}.`]
                : gaps.includes(line.renews)
                  ? []
                  : [`Nothing yet for ${day(line.renews)}.`]),
          ],
          isShort: gaps.length > 0 || (news.length === 0 && there + unsure === 0),
        };
      }),
    );
    const news = settled.flatMap((line) => line.payments);
    const unread = items.filter((one) => one.isUnread).length;
    const before = [
      `What you pay for since ${day(since)}.`,
      ...(news.length === 0
        ? []
        : [
            `With all of these: ${many(news.length, "old payment")}, ${andAll(said(news))} owed to you.`,
          ]),
    ].join(" ");
    const after = [
      "From then on a payment these senders tell of goes under its subscription and is owed to you, without asking. Anything else you buy from these shops asks you once.",
      ...(asks.length === 0
        ? []
        : [
            `${many(asks.length, "payment")} could be for two of these: you are asked which once this is in.`,
          ]),
      ...(others === 0
        ? []
        : [
            `${many(others, "other payment")} in this mail ${others === 1 ? "is" : "are"} left out.`,
          ]),
      ...(unread === 0
        ? []
        : [
            `${many(unread, "mail")} from these senders ${unread === 1 ? "needs a look: it waits" : "need a look: they wait"} in ${target.spaceName}, under What I paid.`,
          ]),
      ...(words.some((one) => one.isShort)
        ? ["For what wasn't found, send your agent a card statement or a file."]
        : []),
      `You can see and stop each of these in ${target.spaceName}, under What I paid.`,
    ].join("\n");
    const picks: AvalonChoicePicks = {
      before,
      after,
      rows: words.map(({ title, amount, lines: its }, at) => ({
        id: settled[at]!.id,
        title,
        amount,
        lines: its,
      })),
    };
    return {
      _tag: "ask",
      question: `Add ${many(settled.length, "subscription")} you pay for, and pay you back?`,
      detail: [
        before,
        ...picks.rows.map((row) => [`${row.title}: ${row.amount}`, ...row.lines].join("\n")),
        after,
      ].join("\n\n"),
      picks,
      outside: [...new Set(items.map((one) => one.outside))],
      sealed: {
        own: person,
        lines: settled,
        feeds: feeds.map(({ feedId, mark, isNew }) => ({ feedId, mark, isNew })),
        asks,
      },
      version,
    };
  });

  /**
   * Writes nothing. Gives the lines back as the Space takes them, or fails. Two of the card's own that
   * it finds alike are two payments. One like a record already there is `maybe` it: that is asked.
   */
  const tryLines = Effect.fn("SpaceFeeds.tryOwnPlan")(function* (
    asker: SpaceAsker,
    target: OwnTarget,
    subscription: SubscriptionTarget,
    repeat: { readonly on: string; readonly every: string } | undefined,
    given: ReadonlyArray<Line>,
  ) {
    let lines = given;
    const most = given.reduce((sum, line) => sum + line.payments.length + line.links.length + 1, 0);
    for (let round = 0; round <= most; round += 1) {
      const commands = commandsFor(asker, target, subscription, repeat, lines);
      const outcome = yield* asker.store.act(asker.org, asker.who, {
        requestId: `own-plan-try:${asker.person.personId}`,
        via: OWN_ROAD,
        outside: OWN_STAMP,
        dry: true,
        commands,
      });
      if ("ok" in outcome) return lines;
      const command = commands[outcome.step];
      // Paid back by now, or not theirs to change: it stays as it is, and still isn't added again.
      const kept = command?.do === "edit" ? command.id : undefined;
      if ("no" in outcome && lines.some((line) => line.links.some((one) => one.id === kept))) {
        lines = lines.map((line) => ({
          ...line,
          links: line.links.filter((one) => one.id !== kept),
        }));
        continue;
      }
      const name = command?.do === "add" ? command.as : undefined;
      const [, line, n] = /^p(\d+)_(\d+)$/u.exec(name ?? "") ?? [];
      if (!("ask" in outcome) || line === undefined || n === undefined)
        return yield* invalid(`This wouldn't be taken: ${"no" in outcome ? outcome.no : CHANGED}`);
      const alike = outcome.ask;
      const same = [...(yield* asker.store.titles(asker.org, asker.who, alike)).keys()];
      if (same.length > 0) {
        lines = lines.map((one, at) => {
          const payment = at === Number(line) ? one.payments[Number(n)] : undefined;
          return payment === undefined
            ? one
            : {
                ...one,
                payments: one.payments.filter((other) => other !== payment),
                maybe: [...one.maybe, { items: payment.items, same }],
              };
        });
        continue;
      }
      lines = lines.map((one, at) =>
        at !== Number(line)
          ? one
          : {
              ...one,
              payments: one.payments.map((payment, place) =>
                place !== Number(n)
                  ? payment
                  : {
                      ...payment,
                      notSameAs: [...new Set([...(payment.notSameAs ?? []), ...alike])],
                    },
              ),
            },
      );
    }
    return yield* invalid(CHANGED);
  });

  /** The tap: all the lines still ticked, their old payments and the yes for each shop, or nothing. */
  const take = Effect.fn("SpaceFeeds.takeOwnPlan")(function* (
    asker: SpaceAsker,
    input: OwnPlanTap,
  ) {
    const { sealed, off } = input;
    const { orgId } = asker;
    if (sealed.own !== asker.person.personId)
      return yield* notAllowed("Only the person whose subscriptions these are can add them.");
    if (off.some((id) => !sealed.lines.some((line) => line.id === id)))
      return yield* invalid(CHANGED);
    const lines = sealed.lines.filter((line) => !off.includes(line.id));
    if (lines.length === 0) return yield* invalid("Keep at least one of them, or tap Not now.");
    const { target, subscription, kind, version } = yield* placeOf(asker, input.space);
    if (version !== input.version) return yield* invalid(CHANGED);
    const { on, every } = kind.repeat ?? {};
    const repeat = on === undefined || every === undefined ? undefined : { on, every };
    const sql = yield* SqlClient.SqlClient;
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const items = lines.flatMap((line) => line.payments.flatMap((one) => one.items));
        // One added, by mail or by hand, passed over or taken out meanwhile isn't what the card said.
        if (!(yield* deps.isStillNew(asker, target, items))) return yield* invalid(CHANGED);
        const outcome = yield* asker.store.act(asker.org, asker.who, {
          requestId: input.requestId,
          via: OWN_ROAD,
          outside: OWN_STAMP,
          commands: commandsFor(asker, target, subscription, repeat, lines),
        });
        if ("ask" in outcome) return yield* invalid(CHANGED);
        if ("no" in outcome) return yield* invalid(`Nothing was added. ${outcome.no}`);
        const ids = new Map(outcome.wrote.map((one) => [one.as, one.id]));
        for (const line of lines)
          for (const shop of line.shops) yield* followShop(orgId, asker.person.personId, shop);
        const made = lines.flatMap((line, at) =>
          line.payments.map((payment, n) => ({ payment, record: ids.get(`p${at}_${n}`)! })),
        );
        yield* deps.settle(
          asker,
          sealed,
          new Set(lines.flatMap((line) => line.feeds)),
          made,
          lines,
        );
        return {
          subscriptions: lines.length,
          payments: made.length,
          linked: lines.reduce((sum, line) => sum + line.links.length, 0),
          owed: said(made.map((one) => one.payment)),
          leftOut: sealed.lines.flatMap((line) => (off.includes(line.id) ? [line.what] : [])),
          spaceName: target.spaceName,
        } satisfies PlanTaken;
      }),
    );
  });
  return { propose, take };
};
