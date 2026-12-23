import type { AvalonFigureEntry, AvalonMoney, AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { sectionOnFor } from "./AvalonShell.ts";
import { homeCurrency } from "../../../work/companyProfile.ts";
import { addUp, dayIn } from "../../../work/money.ts";
import { chargedAtBank, dates } from "./moneyViews.ts";
import { AVALON_OWNER_LEVEL } from "./teamView.ts";
import {
  countedEntry,
  countedPayment,
  endOfDay,
  invoiceDue,
  moneyDay,
  ownerZone,
  repeatOf,
  startOfDay,
} from "./recordRows.ts";
import { nextDates, repeatsBetween } from "./repeat.ts";
import { companyCashOut, partnerRepaidDay, repaidDay } from "./reimbursement.ts";
import { partnersOwed } from "./partnersOwed.ts";
import { alertsBeside, type AlertBalance } from "./bankAlerts.ts";
import { bankKnown } from "./bankKnown.ts";
import {
  type AccountRead,
  chronologicalRows,
  openingOf,
  periodOf,
  sameAccounts,
} from "./bankAccounts.ts";
import { findBankList } from "./bankList.ts";
import { reviewOf } from "./statementReview.ts";
import type { Statement } from "../../../work/statements/statementTable.ts";
import { addDays, daysBetween } from "../../../dayText.ts";

/**
 * The owner's money questions, answered by code from what Avalon stores: cash from the statements
 * it read, what is due in and out ahead, and runway from recorded months. Every figure is exact
 * integer minor units, one per currency. Owner only; callers check that before calling.
 */

/** A closing balance older than this many days is reported as stale. */
const STALE_DAYS = 7;
const HORIZONS = [30, 60, 90] as const;
const REPEATS_PER_ENTRY = 400;

/** A statement's last stated balance and the day it stood on, if it states one. */
export const closingOf = (statement: Statement) => {
  const withBalance = statement.rows.findLast((row) => row.balanceMinor !== null);
  const lastDay = statement.rows.reduce<string | null>(
    (latest, row) => (latest === null || row.date > latest ? row.date : latest),
    null,
  );
  if (statement.closingMinor !== null) {
    const on = statement.to ?? lastDay;
    return on === null ? undefined : { minor: statement.closingMinor, on };
  }
  return withBalance?.balanceMinor == null
    ? undefined
    : {
        minor: withBalance.balanceMinor,
        on: withBalance === statement.rows.at(-1) ? lastDay! : withBalance.date,
      };
};

/** Only a statement's four digits name its account: the rest of what it says is the bank's text. */
const accountLabel = (statement: Pick<Statement, "kind" | "bank" | "account">) => {
  const digits = /^\d{4}$/.test(statement.account ?? "") ? ` ••${statement.account}` : "";
  const label = `${statement.kind === "card" ? "Card" : "Account"}${digits}`;
  return statement.bank === null ? label : `${statement.bank} ${label}`;
};

/** The currency a payment `p` reached the bank in, when that is recorded. */
const arrivedCurrency = (sql: SqlClient.SqlClient) => sql`CASE WHEN p.received_minor IS NOT NULL
      AND p.received_currency IS NOT NULL THEN p.received_currency ELSE p.currency END`;
/** A payment `p`'s money as it reached the bank: what was received, when that is recorded. */
export const arrived = (sql: SqlClient.SqlClient) => sql`CASE WHEN p.received_minor IS NOT NULL
      AND p.received_currency IS NOT NULL THEN p.received_minor ELSE p.amount_minor END AS minor,
    ${arrivedCurrency(sql)} AS currency`;

/**
 * Money in (payments on invoices and receipts, never TDS) and spent (paid expenses), by day, as
 * cash: what reached the bank, and what a matched bank line took for a foreign expense.
 */
const recordedMoney = Effect.fn("AvalonMoneyAnswers.recorded")(function* (
  orgId: AvalonOrgId,
  sinceDay: string,
  zone: string,
  /** The estimate's own day: money recorded for a later day hasn't moved yet. */
  untilDay: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const received = yield* sql<{
    key: string;
    title: string;
    minor: number;
    currency: string;
    day: string;
  }>`
    SELECT r.key, r.title, ${arrived(sql)}, p.paid_on AS day
    FROM avalon_record_payments p
    JOIN avalon_records r ON r.org_id = p.org_id AND r.record_id = p.record_id
    WHERE p.org_id = ${orgId} AND ${countedPayment(sql)} AND p.withheld = 0
      AND r.register_id IN ('invoices', 'receipts') AND p.paid_on >= ${sinceDay}
      AND p.paid_on <= ${untilDay}
    ORDER BY p.paid_on, p.payment_id`;
  // A partner's expense leaves the company's accounts on the day it is paid back, if ever.
  const spent = yield* sql<{
    id: string;
    key: string;
    title: string;
    minor: number;
    currency: string;
    at: number;
    repaid: string | null;
  }>`
    SELECT r.record_id AS id, r.key, r.title, r.amount_minor AS minor, r.currency, ${moneyDay(sql)} AS at,
      ${partnerRepaidDay(sql)} AS repaid
    FROM avalon_records r
    WHERE r.org_id = ${orgId} AND r.register_id = 'expenses' AND r.state = 'done'
      AND ${countedEntry(sql)} AND r.amount_minor IS NOT NULL AND ${companyCashOut(sql)}
      AND (${moneyDay(sql)} >= ${startOfDay(sinceDay, zone)} OR ${repaidDay(sql)} >= ${sinceDay})
    ORDER BY at, r.key`;
  const home = yield* homeCurrency(orgId);
  const charged = yield* chargedAtBank(
    orgId,
    spent.filter((one) => one.currency !== home).map((one) => one.id),
    home,
    AVALON_OWNER_LEVEL,
  );
  return {
    received,
    spent: spent
      .map((one) => {
        const bank = charged.get(one.id);
        return {
          key: one.key,
          title: one.title,
          ...(bank === undefined
            ? { minor: one.minor, currency: one.currency }
            : { minor: bank, currency: home }),
          day: one.repaid ?? dayIn(one.at, zone),
        };
      })
      .filter((one) => one.day >= sinceDay && one.day <= untilDay),
  };
});

type Read = AccountRead & {
  readonly statementId: string;
  /** Everything Avalon stores of an account: kind, bank, last four digits, and currency. */
  readonly identity: string;
  readonly label: string;
  readonly minor: number;
  readonly check: Statement["check"]["status"];
  /** Why it isn't a balance of record, or `undefined` when it is one. */
  readonly standing:
    | "not yet confirmed"
    | "its totals don't check out"
    | "its confirm was undone"
    | undefined;
};

/**
 * Per account (`sameAccounts`), the latest closing balance of a statement the owner confirmed
 * (not undone, check not off); newer reads beside it, never counted. Accounts Avalon can't tell
 * apart are listed with no total. Records carry no account, so movements are per currency.
 */
export const cashPosition = Effect.fn("AvalonMoneyAnswers.cash")(function* (
  orgId: AvalonOrgId,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* ownerZone(orgId);
  const today = dayIn(now, zone);
  const stored = yield* sql<{
    statementId: string;
    reviewJson: string;
    appliedAt: number | null;
    undoneAt: number | null;
  }>`SELECT statement_id AS "statementId", review_json AS "reviewJson", applied_at AS "appliedAt",
      undone_at AS "undoneAt"
    FROM avalon_bank_statements
    WHERE org_id = ${orgId} AND status = 'read' AND review_json IS NOT NULL
    ORDER BY read_at, statement_id`;
  const reads = stored.flatMap((row): ReadonlyArray<Read> => {
    const statement = reviewOf(row.reviewJson)?.statement;
    if (!statement) return [];
    const rows = chronologicalRows(statement);
    if (rows === null) return [];
    const closing = closingOf({ ...statement, rows });
    const period = periodOf(statement);
    if (closing === undefined || period === undefined) return [];
    const digits = /^\d{4}$/.test(statement.account ?? "") ? statement.account : null;
    return [
      {
        statementId: row.statementId,
        identity: [
          statement.kind,
          (statement.bank ?? "").toLowerCase(),
          statement.account ?? "",
          statement.currency,
        ].join("\u0000"),
        label: accountLabel(statement),
        kind: statement.kind,
        bank: statement.bank,
        digits,
        accountId: statement.accountId ?? null,
        currency: statement.currency,
        from: period.from < closing.on ? period.from : closing.on,
        on: closing.on,
        opening: openingOf(statement, rows[0]),
        closing: closing.minor,
        minor: closing.minor,
        check: statement.check.status,
        standing:
          row.appliedAt === null || row.undoneAt !== null
            ? row.undoneAt === null
              ? "not yet confirmed"
              : "its confirm was undone"
            : statement.check.status === "off"
              ? "its totals don't check out"
              : undefined,
      },
    ];
  });
  const byDay = (a: Read, b: Read) => (a.on === b.on ? 0 : a.on < b.on ? -1 : 1);
  const groups = sameAccounts(reads.filter((one) => one.standing === undefined));
  // A read not of record belongs beside the one account it could be, when there is just one.
  const candidates = (read: Read) =>
    groups.filter((group) => {
      const head = group.reads.at(-1)!;
      return (
        head.kind === read.kind &&
        head.currency === read.currency &&
        (group.digits === null || read.digits === null || group.digits === read.digits) &&
        (group.bank === null ||
          read.bank === null ||
          group.bank.toLowerCase() === read.bank.toLowerCase())
      );
    });
  // The newest read not of record per identity, unless a balance of record is as new.
  const pending = new Map<string, Read>();
  for (const read of reads.filter((one) => one.standing !== undefined).toSorted(byDay))
    if (candidates(read).every((group) => group.reads.at(-1)!.on < read.on))
      pending.set(read.identity, read);
  const statementAccounts = groups
    .map((group) => {
      const head = group.reads.at(-1)!;
      const ageDays = Math.max(daysBetween(head.on, today), 0);
      const newer = group.apart
        ? undefined
        : [...pending.values()].findLast((read) => {
            const fits = candidates(read);
            return fits.length === 1 && fits[0] === group;
          });
      return {
        ...head,
        label: accountLabel({
          kind: head.kind,
          bank: group.bank,
          account: group.digits,
        }),
        ageDays,
        stale: ageDays > STALE_DAYS,
        cannotTellApart: group.apart,
        newerRead: newer,
      };
    })
    .toSorted(
      (a, b) =>
        (a.currency === b.currency ? 0 : a.currency < b.currency ? -1 : 1) ||
        (a.label === b.label ? 0 : a.label < b.label ? -1 : 1) ||
        byDay(a, b),
    );
  const alerts = yield* alertsBeside(orgId, statementAccounts);
  const accounts = statementAccounts.map((one) => ({ ...one, alert: alerts.beside.get(one) }));
  const shownBeside = new Set(
    accounts.flatMap((one) => (one.newerRead === undefined ? [] : [one.newerRead])),
  );
  const notOfRecord = [...pending.values()]
    .filter((one) => !shownBeside.has(one))
    .toSorted((a, b) => (a.label === b.label ? byDay(a, b) : a.label < b.label ? -1 : 1));

  const held = accounts.filter((one) => one.kind === "account");
  const currencies = [...new Set(held.map((one) => one.currency))].toSorted();
  // An alert on its own is its own account, unless it could be one a statement has: then Avalon
  // can't tell one account from two, and gives no total.
  const couldBe = (alert: AlertBalance) =>
    held.some(
      (one) =>
        one.currency === alert.currency &&
        (one.digits === null || one.digits === alert.account) &&
        (one.bank === null || one.bank.toLowerCase() === alert.bank.toLowerCase()),
    );
  const alertOnly = alerts.alone.filter((one) => !couldBe(one));
  const unsure = alerts.alone.filter(couldBe);
  const partOf = (one: (typeof held)[number]): BankPart =>
    one.alert === undefined
      ? {
          label: one.label,
          minor: BigInt(one.minor),
          at: endOfDay(one.on, zone),
          from: "statement",
        }
      : alertPart(one.label, one.alert);
  const earliest = [
    ...held.map((one) => one.on),
    ...alertOnly.map((one) => dayIn(one.sentAt, zone)),
  ].toSorted()[0];
  const recorded =
    earliest === undefined
      ? { received: [], spent: [] }
      : yield* recordedMoney(orgId, earliest, zone, today);
  const byCurrency = currencies.map((currency) => {
    const these = held.filter((one) => one.currency === currency);
    const since = these.map((one) => one.on).toSorted()[0]!;
    const after = (entry: { readonly day: string; readonly currency: string }) =>
      entry.currency === currency && entry.day > since;
    const received = recorded.received.filter(after).reduce((sum, e) => sum + BigInt(e.minor), 0n);
    const spent = recorded.spent.filter(after).reduce((sum, e) => sum + BigInt(e.minor), 0n);
    const withheld = these.some((one) => one.cannotTellApart);
    const total = these.reduce((sum, one) => sum + BigInt(one.minor), 0n);
    return {
      currency,
      accounts: these.length,
      total: withheld ? null : total,
      since,
      oldest: since,
      sameDay: these.every((one) => one.on === since),
      stale: these.some((one) => one.stale),
      receivedSince: received,
      spentSince: spent,
    };
  });
  const everyAlert = [...alerts.beside.values(), ...alerts.alone];
  const bankFigures = [...new Set([...currencies, ...alertOnly.map((one) => one.currency)])]
    .toSorted()
    .flatMap((currency): ReadonlyArray<BankFigures> => {
      const these = held.filter((one) => one.currency === currency);
      if (these.some((one) => one.cannotTellApart)) return [];
      const parts = [
        ...these.map(partOf),
        ...alertOnly
          .filter((one) => one.currency === currency)
          .map((one) => alertPart(alertLabel(one), one)),
      ];
      const maybeSame = unsure.filter((one) => one.currency === currency);
      if (maybeSame.length > 0)
        return [
          {
            currency,
            withheld: [...parts, ...maybeSame.map((one) => alertPart(alertLabel(one), one))],
            unsure: maybeSame.map(alertLabel),
          },
        ];
      const oldest = Math.min(...parts.map((one) => one.at));
      const newest = Math.max(...parts.map((one) => one.at));
      const day = dayIn(oldest, zone);
      const after = (entry: { readonly day: string; readonly currency: string }) =>
        entry.currency === currency && entry.day > day;
      const inSince = recorded.received.filter(after);
      const outSince = recorded.spent.filter(after);
      const received = inSince.reduce((sum, e) => sum + BigInt(e.minor), 0n);
      const spent = outSince.reduce((sum, e) => sum + BigInt(e.minor), 0n);
      const minor = parts.reduce((sum, one) => sum + one.minor, 0n);
      const froms = new Set(parts.map((one) => one.from));
      // Only on statements over a week old, all of one day, with no bank alert since.
      const estimated =
        !froms.has("bank alert") &&
        daysBetween(dayIn(newest, zone), today) > STALE_DAYS &&
        dayIn(oldest, zone) === dayIn(newest, zone) &&
        !everyAlert.some(
          (one) => one.currency === currency && dayIn(one.sentAt, zone) > dayIn(newest, zone),
        );
      return [
        {
          currency,
          withheld: undefined,
          balance: {
            minor,
            at: oldest,
            parts,
            source: froms.size === 1 ? [...froms][0]! : "bank",
          },
          moved: {
            day,
            received,
            spent,
            entries: [
              ...inSince.map((one) => entryOf(one, { minor: one.minor, currency })),
              ...outSince.map((one) => entryOf(one, { minor: -one.minor, currency })),
            ].toSorted((a, b) =>
              a.day === b.day ? (a.key < b.key ? 1 : -1) : a.day < b.day ? 1 : -1,
            ),
          },
          estimate: estimated ? minor + received - spent : null,
        },
      ];
    });
  return {
    asOf: now,
    today,
    timeZone: zone,
    known: accounts.length > 0,
    accounts,
    notOfRecord,
    byCurrency,
    bank: yield* bankKnown(orgId, now),
    /** Bank alert balances of accounts no confirmed statement has. */
    alertAccounts: alerts.alone,
    /** Per currency whose accounts can be told apart: what the bank said last, and since. */
    bankFigures,
  };
});

type Expected = {
  readonly key: string;
  readonly title: string;
  readonly list: string;
  readonly at: number;
  readonly money: AvalonMoney;
  readonly kind: "due" | "repeat";
};

/**
 * What is expected in and out from now to `days` ahead (each of `HORIZONS` by default): issued
 * invoices by due date, with overdue ones apart and never counted as coming; open amounts we owe by
 * their due date or date, past-due ones and what partners are owed back counted as going out; and
 * the next occurrences of entries set to repeat. Then runway from the last three complete months.
 */
export const outlook = Effect.fn("AvalonMoneyAnswers.outlook")(function* (
  orgId: AvalonOrgId,
  now: number,
  days?: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* ownerZone(orgId);
  const home = yield* homeCurrency(orgId);
  const today = dayIn(now, zone);
  const horizons = days === undefined ? [...HORIZONS] : [days];
  const ends = horizons.map((one) => ({ days: one, end: endOfDay(addDays(today, one), zone) }));
  const last = Math.max(...ends.map((one) => one.end));
  const bank = (yield* findBankList(orgId))?.id ?? "bank_transactions";
  const notOutgoing = [
    "invoices",
    "credit_notes",
    "quotes",
    "receipts",
    "clients",
    "contacts",
    "projects",
    bank,
  ];

  const invoices = (yield* sectionOnFor(orgId, "invoices"))
    ? yield* sql<{
        key: string;
        title: string;
        minor: number;
        currency: string;
        paid: number;
        dueAt: number | null;
      }>`SELECT r.key, r.title, r.amount_minor AS minor, r.currency, ${invoiceDue(sql)} AS "dueAt",
      (SELECT COALESCE(SUM(p.amount_minor), 0) FROM avalon_record_payments p
        WHERE p.org_id = r.org_id AND p.record_id = r.record_id AND p.voided_at IS NULL) AS paid
    FROM avalon_records r
    WHERE r.org_id = ${orgId} AND r.register_id = 'invoices' AND r.state = 'waiting'
      AND ${countedEntry(sql)} AND r.amount_minor IS NOT NULL
    ORDER BY r.due_at, r.key`
    : [];
  const open = invoices
    .map((one) => ({ ...one, balance: one.minor - one.paid }))
    .filter((one) => one.balance > 0);
  const incoming: Array<Expected> = open.flatMap((one) =>
    one.dueAt !== null && one.dueAt >= now && one.dueAt <= last
      ? [
          {
            key: one.key,
            title: one.title,
            list: "Invoices",
            at: one.dueAt,
            money: { minor: one.balance, currency: one.currency },
            kind: "due" as const,
          },
        ]
      : [],
  );
  const overdueIn = open.filter((one) => one.dueAt !== null && one.dueAt < now);
  const undatedIn = open.filter((one) => one.dueAt === null);
  const laterIn = open.filter((one) => one.dueAt !== null && one.dueAt > last);

  const owed = yield* sql<{
    recordId: string;
    key: string;
    title: string;
    list: string;
    minor: number;
    currency: string;
    paid: number;
    at: number;
  }>`SELECT r.record_id AS "recordId", r.key, r.title, g.name AS list, r.amount_minor AS minor,
      r.currency, COALESCE(r.due_at, r.date_at) AS at,
      (SELECT COALESCE(SUM(p.amount_minor), 0) FROM avalon_record_payments p
        WHERE p.org_id = r.org_id AND p.record_id = r.record_id AND p.voided_at IS NULL) AS paid
    FROM avalon_records r
    JOIN avalon_registers g ON g.org_id = r.org_id AND g.register_id = r.register_id
    WHERE r.org_id = ${orgId} AND r.amount_minor IS NOT NULL AND ${countedEntry(sql)}
      AND r.state <> 'done' AND COALESCE(r.side, 'ours') <> 'theirs'
      AND r.register_id NOT IN ${sql.in(notOutgoing)}
      AND (r.register_id <> 'expenses' OR ${companyCashOut(sql)})
      AND COALESCE(r.due_at, r.date_at) IS NOT NULL AND COALESCE(r.due_at, r.date_at) <= ${last}
    ORDER BY at, r.key`;
  const outgoing: Array<Expected> = owed
    .filter((one) => one.minor - one.paid > 0)
    .map((one) => ({
      key: one.key,
      title: one.title,
      list: one.list,
      at: one.at,
      money: { minor: one.minor - one.paid, currency: one.currency },
      kind: "due" as const,
    }));

  // The newest entry of each repeating series: nothing was made from it yet.
  const heads = yield* sql<{
    key: string;
    title: string;
    list: string;
    minor: number;
    currency: string;
    dueAt: number | null;
    dueAllDay: number;
    dateAt: number | null;
    dateAllDay: number;
    repeatJson: string;
  }>`SELECT r.key, r.title, g.name AS list, r.amount_minor AS minor, r.currency,
      r.due_at AS "dueAt", r.due_all_day AS "dueAllDay", r.date_at AS "dateAt",
      r.date_all_day AS "dateAllDay", r.repeat_json AS "repeatJson"
    FROM avalon_records r
    JOIN avalon_registers g ON g.org_id = r.org_id AND g.register_id = r.register_id
    WHERE r.org_id = ${orgId} AND r.repeat_json IS NOT NULL AND r.amount_minor >= 0
      AND ${countedEntry(sql)} AND COALESCE(r.side, 'ours') <> 'theirs'
      AND r.register_id NOT IN ${sql.in(notOutgoing)}
      AND NOT EXISTS (SELECT 1 FROM avalon_records n WHERE n.org_id = r.org_id
        AND n.origin_key = 'repeat:' || r.record_id)
    ORDER BY r.key`;
  const incomplete: Array<string> = [];
  for (const head of heads) {
    const repeat = repeatOf(head.repeatJson);
    if (repeat === undefined) continue;
    const start = {
      repeat,
      dueAt: head.dueAt,
      dueAllDay: head.dueAllDay === 1,
      dateAt: head.dateAt,
      dateAllDay: head.dateAllDay === 1,
    };
    const startAt = start.dueAt ?? start.dateAt;
    // Repeats already past are skipped in one step, so the cap only counts the ones ahead.
    const skipped = startAt === null ? 0 : repeatsBetween(repeat.rule, startAt, now);
    const current =
      skipped === 0 ? start : { ...start, ...nextDates(repeat, start, zone, skipped) };
    let ended = false;
    for (let step = 0; step < REPEATS_PER_ENTRY; step += 1) {
      const next = nextDates(current.repeat, current, zone);
      const at = next.dueAt ?? next.dateAt;
      if (at === null || at > last) {
        ended = true;
        break;
      }
      Object.assign(current, next);
      if (at < now) continue;
      outgoing.push({
        key: head.key,
        title: head.title,
        list: head.list,
        at,
        money: { minor: head.minor, currency: head.currency },
        kind: "repeat",
      });
    }
    if (!ended) incomplete.push(head.key);
  }
  outgoing.sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1));
  const dueOut = outgoing.filter((one) => one.at >= now);
  const overdueOut = outgoing.filter((one) => one.at < now);
  const undated = yield* dates(
    orgId,
    {
      from: now,
      to: last + 1,
      lists: ["dates"],
      open: true,
      limit: 10,
      viewer: AVALON_OWNER_LEVEL,
    },
    now,
  );

  // What the company owes partners back is due now, in every window. Each partner's balance
  // stands alone: one owed back goes out, one holding refunds returns them, never netted.
  const partners = yield* partnersOwed(orgId, home, { openBills: true });
  const balances = partners.flatMap((one) => one.owed);
  const toPartners = balances.filter((money) => money.minor > 0);
  const fromPartners = balances
    .filter((money) => money.minor < 0)
    .map((money) => ({ minor: -money.minor, currency: money.currency }));

  const windows = ends.map(({ days: span, end }) => {
    const inWindow = (one: Expected) => one.at <= end;
    const expectedIn = addUp(
      [...incoming.filter(inWindow).map((one) => one.money), ...fromPartners],
      home,
    );
    const expectedOut = addUp(
      [
        ...overdueOut.map((one) => one.money),
        ...toPartners,
        ...dueOut.filter(inWindow).map((one) => one.money),
      ],
      home,
    );
    const currencies = [...new Set([...expectedIn, ...expectedOut].map((one) => one.currency))];
    return {
      days: span,
      through: dayIn(end, zone),
      expectedIn,
      expectedOut,
      net: currencies.map((currency) => ({
        currency,
        minor:
          BigInt(expectedIn.find((one) => one.currency === currency)?.minor ?? 0) -
          BigInt(expectedOut.find((one) => one.currency === currency)?.minor ?? 0),
      })),
    };
  });
  return {
    today,
    timeZone: zone,
    windows,
    incoming,
    overdueIn: overdueIn.map((one) => ({
      key: one.key,
      title: one.title,
      dueAt: one.dueAt ?? 0,
      money: { minor: one.balance, currency: one.currency },
    })),
    undatedIn: addUp(
      undatedIn.map((one) => ({ minor: one.balance, currency: one.currency })),
      home,
    ),
    laterIn: addUp(
      laterIn.map((one) => ({ minor: one.balance, currency: one.currency })),
      home,
    ),
    dueOut,
    overdueOut,
    partners,
    datesWithoutAmount: undated.rows,
    incomplete,
  };
});

const entryOf = (
  one: { readonly key: string; readonly title: string; readonly day: string },
  money: AvalonMoney,
): AvalonFigureEntry => ({ key: one.key, title: one.title, day: one.day, money });

/** One account's newest bank figure: an alert from after its statement's day, else its closing. */
type BankPart = {
  readonly label: string;
  readonly minor: bigint;
  /** When the bank said it: an alert's sending, the end of a statement's day. */
  readonly at: number;
  readonly from: "bank alert" | "statement";
};
const alertPart = (label: string, alert: AlertBalance): BankPart => ({
  label,
  minor: BigInt(alert.balanceMinor),
  at: alert.sentAt,
  from: "bank alert",
});
type BankFigures =
  | {
      readonly currency: string;
      /** No total: what the bank said of each account, one of which may be another's. */
      readonly withheld: ReadonlyArray<BankPart>;
      /** The alerts that may be an account a statement has. */
      readonly unsure: ReadonlyArray<string>;
    }
  | BankTotal;
type BankTotal = {
  readonly currency: string;
  readonly withheld: undefined;
  /** Every account's newest bank figure, summed; as old as the oldest of them. */
  readonly balance: {
    readonly minor: bigint;
    readonly at: number;
    readonly parts: ReadonlyArray<BankPart>;
    readonly source: "bank alert" | "statement" | "bank";
  };
  /** Recorded after the balance's day, newest first: never part of the balance. */
  readonly moved: {
    readonly day: string;
    readonly received: bigint;
    readonly spent: bigint;
    readonly entries: ReadonlyArray<AvalonFigureEntry>;
  };
  /** Balance plus moved, only when the balance is a week-old statement figure. */
  readonly estimate: bigint | null;
};

const alertLabel = (one: AlertBalance) => `${one.bank} ••${one.account}`;
