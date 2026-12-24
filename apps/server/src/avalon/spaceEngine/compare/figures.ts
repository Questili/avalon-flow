import { formatAvalonMoney, type AvalonMoney, type AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { budgetsView } from "../movein/old/budgets.ts";
import { goalsNow } from "../movein/old/goals.ts";
import { dayIn } from "../../work/money.ts";
import { cashPosition, outlook } from "../movein/old/moneyAnswers.ts";
import { moneySummary } from "../movein/old/moneyViews.ts";
import * as ProjectSpine from "../movein/old/projectSpine.ts";
import { AVALON_OWNER_LEVEL } from "../movein/old/teamView.ts";
import type { C } from "../lang.ts";
import { cx, run } from "../reader.ts";
import { eyes, fieldFor } from "../sight.ts";
import { heldIn, withHeldRoles } from "../roles.ts";
import type { BroughtOver } from "./bringOver.ts";
import { stateOf } from "./compare.ts";
import { LEFT, type LeftOut, leftovers, type Topic } from "./left.ts";
import type { Member, RoleGiven } from "./members.ts";

/** The numbers today's screens show, by today's own services, read before anything is moved. */
export const todaysFigures = Effect.fn("SpaceCompare.todaysFigures")(function* (
  orgId: AvalonOrgId,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const projects = yield* sql<{ id: string; name: string }>`SELECT record_id AS id, title AS name
    FROM avalon_records WHERE org_id = ${orgId} AND register_id = 'projects' ORDER BY record_id`;
  const money = [];
  for (const one of projects)
    money.push({ ...one, is: yield* ProjectSpine.moneyOf(orgId, one.id, AVALON_OWNER_LEVEL) });
  return {
    cash: yield* cashPosition(orgId, now),
    ...(yield* goalsNow(orgId, now, { money: true })),
    budgets: (yield* budgetsView(orgId, now)).budgets,
    outlook: yield* outlook(orgId, now, SPAN),
    summary: yield* moneySummary(orgId, now, AVALON_OWNER_LEVEL),
    projects: money,
  };
});
export type TodaysFigures = Effect.Success<ReturnType<typeof todaysFigures>>;

const SPAN = 30;
/** How far short of its line the Plans Space calls a goal behind, in percent. */
const BEHIND = 20;
type Purse = Readonly<Record<string, number>>;
const purse = (
  money: ReadonlyArray<{ readonly currency: string; readonly minor: number | bigint }>,
) => {
  const sums: Record<string, number> = {};
  for (const { currency, minor } of money) sums[currency] = (sums[currency] ?? 0) + Number(minor);
  return sums;
};
const isPurse = (value: unknown): value is Purse =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const some = (money: Purse) =>
  Object.entries(money)
    .filter(([, minor]) => minor !== 0)
    .toSorted(([a], [b]) => (a < b ? -1 : 1));
const same = (a: Purse, b: Purse) => JSON.stringify(some(a)) === JSON.stringify(some(b));
const plus = (a: Purse, b: Purse) =>
  purse([a, b].flatMap((one) => some(one).map(([currency, minor]) => ({ currency, minor }))));
const words = (money: Purse) =>
  some(money)
    .map(([currency, minor]) => formatAvalonMoney(BigInt(minor), currency, { cents: "always" }))
    .join(" + ") || "nothing";
const MONTHS =
  "January February March April May June July August September October November December".split(
    " ",
  );
const monthWords = (month: string) =>
  `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

/**
 * Every number today's app shows against the same one in Spaces. It is the same, or it is named with
 * both numbers and why, or it stops the move. An account's balance is never let off.
 */
export const compareFigures = (input: {
  readonly now: number;
  readonly c: C;
  readonly ownerId: string;
  readonly brought: BroughtOver;
  readonly today: TodaysFigures;
  readonly leftOut: ReadonlyArray<LeftOut>;
  readonly members: ReadonlyArray<Member>;
  readonly roles: ReadonlyArray<RoleGiven>;
}) => {
  const { now, brought, today } = input;
  const { home, zone, idOf } = brought;
  const c = withHeldRoles(input.c);
  const state = stateOf(c, brought.records, home, zone, now);
  const x = cx(c, state, input.ownerId);
  const recs = new Map(Object.values(state.by).flatMap((all) => all.map((rec) => [rec.id, rec])));
  const recOf = (old: string) => recs.get(idOf.get(old) ?? "");
  const wrong: Array<string> = [];
  const named = leftovers();
  let checked = 0;

  const amounts = (value: unknown, currency = home): Purse =>
    isPurse(value) ? value : { [currency]: Number(value ?? 0) };
  const figure = (name: string, month?: string) =>
    amounts(
      run(
        month === undefined
          ? x
          : { ...x, from: `${month}-01`, to: `${after(month)}-01`, memo: new Map() },
        c.figures[name]!.node,
      ),
    );
  const of = (old: string, value: string) => {
    const rec = recOf(old);
    const node = rec === undefined ? undefined : c.kinds[rec.kind]!.values[value]?.node;
    return rec === undefined || node === undefined ? undefined : { rec, is: run(x, node, rec) };
  };

  /** What the owner is told of already that this number stands on. */
  const because = (topics: ReadonlyArray<Topic>) =>
    topics.filter((topic) => input.leftOut.some((one) => one.topic === topic));
  const money = (
    name: string,
    was: Purse,
    is: Purse,
    why: {
      /** What each reason takes from today's number or adds to it: together, to the last paisa. */
      readonly exact?: ReadonlyArray<readonly [string, Purse]>;
      readonly told?: ReadonlyArray<Topic>;
    } = {},
  ) => {
    checked += 1;
    if (same(was, is)) return;
    const both = `${name}: ${words(was)} today, ${words(is)} after.`;
    const parts = (why.exact ?? []).filter(([, part]) => some(part).length > 0);
    const left = parts.reduce((sum, [, part]) => plus(sum, part), was);
    const told = because(why.told ?? []);
    if (same(left, is))
      named.leave("figures", name, `${both} ${parts.map(([say]) => say).join(" ")}`);
    else if (told.length > 0)
      named.leave(
        "figures",
        name,
        `${both} ${[...parts.map(([say]) => say), ...told.map((topic) => `See "${LEFT[topic].what}".`)].join(" ")}`,
      );
    else wrong.push(`${both} Nothing says why.`);
  };
  const plain = (name: string, was: string, is: string, why?: string) => {
    checked += 1;
    if (was === is) return;
    if (why === undefined) wrong.push(`${name}: ${was} today, ${is} after. Nothing says why.`);
    else named.leave("figures", name, `${name}: ${was} today, ${is} after. ${why}`);
  };

  // Each account closes at what its newest confirmed statement says. Nothing explains another number.
  const accounts = new Map<string, Array<(typeof today.cash.accounts)[number]>>();
  for (const one of today.cash.accounts) {
    const id = String(recOf(one.statementId)?.f.account);
    accounts.set(id, [...(accounts.get(id) ?? []), one]);
  }
  for (const rec of state.by.accounts ?? []) {
    const is = Number(run(x, c.kinds.accounts!.values.balance!.node, rec));
    const all = accounts.get(rec.id) ?? [];
    const newest = all.toSorted((a, b) => (a.on < b.on ? 1 : a.on > b.on ? -1 : 0))[0];
    const name = String(rec.f.name);
    checked += 1;
    const was = newest === undefined ? 0 : newest.kind === "card" ? 0 - newest.minor : newest.minor;
    const [before, becomes] = [was, is].map((minor) => words({ [rec.cur]: minor }));
    if (was !== is)
      wrong.push(
        newest === undefined
          ? `${name}: no balance today, ${becomes} after.`
          : `${name}: its last statement closed at ${before}, and it would hold ${becomes}.`,
      );
    else if (all.some((one) => one.cannotTellApart))
      named.leave(
        "figures",
        name,
        `${name}: no total today, ${becomes} after. Two of its files share days, so today's app won't add it up. After the move it holds what the newest one closed at.`,
      );
    accounts.delete(rec.id);
  }
  for (const [one] of accounts.values()) wrong.push(`${one!.label}: its account didn't come over.`);
  const inBank = figure("bank__in_the_bank");
  for (const currency of new Set([
    ...today.cash.byCurrency.map((one) => one.currency),
    ...today.cash.bankFigures.map((one) => one.currency),
    ...Object.keys(inBank),
  ])) {
    const total = today.cash.byCurrency.find((one) => one.currency === currency);
    const is = { [currency]: inBank[currency] ?? 0 };
    const name = `In the bank, ${currency}`;
    if (total?.total !== null)
      money(`${name}, by statements`, { [currency]: Number(total?.total ?? 0) }, is);
    const shown = today.cash.bankFigures.find((one) => one.currency === currency);
    if (shown?.withheld !== undefined)
      plain(
        name,
        "no total",
        words(is),
        "Today's app can't tell a mailed balance from a statement's. A Space starts from the statements.",
      );
    else if (shown !== undefined) {
      const mailed = shown.balance.parts.some((one) => one.from !== "statement");
      const statements = { [currency]: Number(total?.total ?? 0) };
      money(name, { [currency]: Number(shown.balance.minor) }, is, {
        exact: mailed
          ? [
              [
                "Today it takes in what the bank mailed you. A Space does so again once its mail is turned on. Until then, send it your newest statement.",
                plus(statements, { [currency]: -Number(shown.balance.minor) }),
              ],
            ]
          : [],
      });
      if (shown.estimate !== null)
        named.leave(
          "figures",
          `${name}, about now`,
          `${name}: today also shows about ${words({ [currency]: Number(shown.estimate) })} by now, with what was recorded since. A Space shows only what the statement closed at.`,
        );
    }
  }

  const owing = ["paid_short", "credit_differs", "paid_over"] as const;
  const { summary } = today;
  money("Owed to you", purse(summary.owed.total), figure("invoices__owed"), { told: owing });
  money("Overdue", purse(summary.owed.overdue), figure("invoices__overdue"), { told: owing });
  money("To pay", purse(summary.toPay?.total ?? []), figure("spending__to_pay"), {
    told: ["spent_day", "no_amount"],
  });
  for (const one of summary.series) {
    const month = monthWords(one.month);
    money(`Received in ${month}`, purse(one.received), figure("invoices__received", one.month), {
      told: owing,
    });
    money(`Spent in ${month}`, purse(one.spent), figure("spending__spent", one.month), {
      told: ["spent_day", "paid_no_day"],
    });
  }

  const [window] = today.outlook.windows;
  const end = window!.through;
  const known = new Set(
    brought.records.flatMap((one) =>
      ["expenses", "subscriptions", "dates"].includes(one.kind) ? (one.from.key ?? []) : [],
    ),
  );
  const going = [...today.outlook.dueOut, ...today.outlook.overdueOut].filter(
    (one) => one.at < now || dayIn(one.at, zone) <= end,
  );
  const less = (items: ReadonlyArray<{ readonly money: AvalonMoney }>) =>
    purse(items.map((one) => ({ currency: one.money.currency, minor: -one.money.minor })));
  const repeats = going.filter((one) => one.kind === "repeat");
  const others = going.filter((one) => one.kind !== "repeat" && !known.has(one.key));
  const refunds = purse(
    today.outlook.partners.flatMap((one) => one.owed.filter((money) => money.minor < 0)),
  );
  money(`Coming in, ${SPAN} days`, purse(window!.expectedIn), figure("plans__coming_in"), {
    exact: [["Today it counts refunds a partner still holds.", refunds]],
    told: owing,
  });
  money(`Going out, ${SPAN} days`, purse(window!.expectedOut), figure("plans__going_out"), {
    exact: [
      [
        `Today it also counts the next time of ${list(repeats)}, before there is a bill for it.`,
        less(repeats),
      ],
      [`Today it also counts ${list(others)}, on a list of your own.`, less(others)],
      ["A refund a partner still holds comes off it now.", refunds],
    ],
    told: ["spent_day", "no_amount"],
  });

  for (const goal of today.goals) {
    const counts = goal.currency === undefined ? "counted" : "reached_so_far";
    const [is, behind] = [of(goal.recordId, counts), of(goal.recordId, "behind")];
    if (is === undefined || behind === undefined) {
      wrong.push(`The goal ${goal.title} didn't come over.`);
      continue;
    }
    const name = `The goal ${goal.title}`;
    if (goal.currency !== undefined)
      money(
        name,
        { [goal.currency]: goal.current },
        { [goal.currency]: Number(is.is) },
        { told: owing },
      );
    else plain(name, `${goal.current}`, `${Number(is.is)}`);
    const line = (yes: boolean) => (yes ? "behind" : "not behind");
    // Pace is by the hour today and by the day in a Space, so a goal just on its line may fall over it.
    const pace = goal.expected * (1 - today.behindPercent / 100);
    const near = goal.dueOn !== null && Math.abs(goal.current - pace) <= perDay(goal);
    plain(
      `${name}, its pace`,
      line(goal.behind),
      line(behind.is === "yes"),
      today.behindPercent !== BEHIND
        ? `You had it say so at ${today.behindPercent}% short of the line. A Space says it at ${BEHIND}%, until you ask for another.`
        : near
          ? "It is right on the line, which a Space draws by the day, not the hour."
          : undefined,
    );
    if (goal.currency !== undefined) continue;
    for (const { id, name: person } of input.members) {
      const roles = input.roles.flatMap((one) =>
        one.person === id ? [heldIn(one.space, one.role)] : [],
      );
      const seen = eyes(c, state, { id, owner: false, roles });
      if (seen.see?.(is.rec) !== true) continue;
      plain(
        `${name}, as ${person} reads it`,
        `${goal.current}`,
        `${Number(fieldFor(seen, is.rec, counts))}`,
      );
    }
  }

  for (const one of today.budgets) {
    const [spent, level] = [of(one.budgetId, "spent"), of(one.budgetId, "level")];
    const name = `The budget for ${[one.category, one.projectTitle].filter(Boolean).join(", ")}`;
    if (spent === undefined || level === undefined) {
      wrong.push(`${name} didn't come over.`);
      continue;
    }
    money(
      `${name}, spent this month`,
      { [one.currency]: Number(one.spent) },
      amounts(spent.is, one.currency),
      { told: ["spent_day", "paid_no_day"] },
    );
    if (Number(one.spent) === Number(spent.is))
      plain(`${name}, how near its limit`, one.status, String(level.is));
  }

  const behind = new Set(
    input.leftOut.flatMap((one) =>
      one.topic === "suggestions" || one.topic === "suggestions_dropped" ? one.ids : [],
    ),
  );
  for (const { id, name, is } of today.projects.filter((one) => !behind.has(one.id)))
    for (const [what, value, was, told] of [
      ["quoted", "quoted", is.quoted, []],
      ["quotes waiting for a yes", "awaiting_answer", is.awaitingAcceptance, []],
      ["billed", "billed", is.invoiced, []],
      ["received", "received", is.received, owing],
      ["unpaid", "owed", is.unpaid, owing],
    ] as const) {
      const found = of(id, value);
      if (found === undefined) wrong.push(`The project ${name} didn't come over.`);
      else money(`${name}, ${what}`, purse(was), amounts(found.is), { told });
    }
  return { checked, wrong, named: named.all() };
};

const list = (items: ReadonlyArray<{ readonly title: string }>) => {
  const names = [...new Set(items.map((one) => one.title))];
  return `${names.slice(0, 5).join(", ")}${names.length > 5 ? ` and ${names.length - 5} more` : ""}`;
};
const after = (month: string) => {
  const [year, number] = month.split("-").map(Number) as [number, number];
  return number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, "0")}`;
};
/** What a goal's line rises by in a day. */
const perDay = (goal: TodaysFigures["goals"][number]) =>
  (goal.target * 86_400_000) /
  Math.max(86_400_000, Date.parse(goal.dueOn ?? goal.startsOn) - Date.parse(goal.startsOn));
