import * as AvalonShell from "./AvalonShell.ts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { SECTIONS, sectionOfList, type SectionId } from "./sections.ts";
import {
  type AvalonShell as Shell,
  type AvalonDateRow,
  type AvalonMoney,
  type AvalonMoneyAbout,
  type AvalonMoneySummary,
  type AvalonOrgId,
  type AvalonRecordRef,
  AvalonRecordId,
} from "@t3tools/contracts";
import { companyMoney } from "../../../work/companyProfile.ts";
import {
  aboutTotal,
  addUp,
  dayIn,
  financialYearOf,
  financialYearStart,
  monthOf,
  shiftMonth,
} from "../../../work/money.ts";
import {
  countedEntry,
  endOfDay,
  startOfDay,
  fieldDateAt,
  countedPayment,
  isSuggestion,
  iso,
  keptEntry,
  moneyDay,
  owedInvoices,
  ownerZone,
  type RecordRow,
  selectRecords,
  toRecord,
} from "./recordRows.ts";
import { LISTS, parseFields, TEAM_LIST_RESERVED } from "./lists.ts";
import { effectiveRates, type EffectiveRate } from "../../../work/referenceRates.ts";
import { companyCashOut, partnerRepaidDay, repaidDay } from "./reimbursement.ts";
import { findBankList } from "./bankList.ts";
import {
  allLists,
  isBuiltIn,
  isFieldDate,
  type ListDef,
  listEntryFor,
  stateLabel,
} from "./registers.ts";
import { idsIn, listMoneySeenBy, seenBy, type AvalonViewer } from "./teamView.ts";
import { DAY_MS } from "../../../durations.ts";

/**
 * Read views over every list: the dates view and the Money summary, computed from stored
 * integer amounts by code. Whole for the owner; for anyone else, of what `personSees` gives them.
 */

const DATES_CAP = 200;

type DateHit = {
  readonly id: string;
  readonly key: string;
  readonly kind: "due" | "date";
  readonly at: number;
  readonly field?: { readonly key: string; readonly label: string; readonly allDay: boolean };
};

const order = (a: DateHit, b: DateHit) =>
  a.at - b.at ||
  (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) ||
  (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) ||
  (a.field?.key ?? "").localeCompare(b.field?.key ?? "");

/** An invoice nobody has issued: no money is due on it, whatever day it carries. */
const draftInvoice = (sql: SqlClient.SqlClient) =>
  sql`(r.register_id = 'invoices' AND r.state = 'open')`;

/** The lists whose entries keep an amount, of those `asked` (all with none); never deals. */
const moneyLists = (
  lists: ReadonlyMap<string, ListDef>,
  asked: ReadonlyArray<string> | undefined,
) =>
  [...lists.values()]
    .filter(
      (def) =>
        def.amount &&
        def.id !== "deals" &&
        (asked === undefined || asked.length === 0 || asked.includes(def.id)),
    )
    .map((def) => def.id);

/** The lists' own date fields with a value in `[from, to)`, read from each entry's fields. */
const fieldHits = Effect.fn("AvalonMoneyViews.fieldHits")(function* (
  orgId: AvalonOrgId,
  lists: ReadonlyMap<string, ListDef>,
  input: {
    readonly from: number;
    readonly to: number;
    readonly lists?: ReadonlyArray<string> | undefined;
    readonly open?: boolean | undefined;
    readonly kept?: boolean | undefined;
    readonly money?: boolean | undefined;
    readonly viewer: AvalonViewer;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* ownerZone(orgId);
  const asked = input.lists === undefined || input.lists.length === 0 ? undefined : input.lists;
  const hits: Array<DateHit> = [];
  // By text first, a day either side, so the zone's exact edges are settled below.
  const fromDay = dayIn(input.from - DAY_MS, zone);
  const toDay = dayIn(input.to + DAY_MS, zone);
  for (const def of lists.values()) {
    if (asked !== undefined && !asked.includes(def.id)) continue;
    const fields = def.fields.filter((one) => one.type === "date" && one.retired !== true);
    if (fields.length === 0) continue;
    const access =
      input.viewer._tag === "ownerLevel" || TEAM_LIST_RESERVED.includes(def.id)
        ? sql`1`
        : listMoneySeenBy(sql, input.viewer);
    const rows = yield* sql<{ id: string; key: string; fieldsJson: string; full: number }>`SELECT
        r.record_id AS id, r.key, r.fields_json AS "fieldsJson", ${access} AS full FROM avalon_records r
      WHERE r.org_id = ${orgId} AND r.register_id = ${def.id}
        ${input.open === true ? sql`AND r.state NOT IN ('done', 'dropped')` : sql``}
        ${input.kept === true ? sql`AND ${keptEntry(sql)}` : sql``}
        ${input.money === true ? sql`AND NOT ${draftInvoice(sql)}` : sql``}
        AND ${seenBy(sql, input.viewer)}
        AND (${sql.or(
          fields.map(
            (one) =>
              sql`(json_extract(r.fields_json, ${`$.${one.key}`}) >= ${fromDay}
                AND json_extract(r.fields_json, ${`$.${one.key}`}) < ${toDay})`,
          ),
        )})
      ORDER BY r.key`;
    for (const row of rows) {
      const values = parseFields(row.fieldsJson);
      for (const one of fields) {
        if (one.sensitive && row.full !== 1) continue;
        const value = values[one.key];
        if (typeof value !== "string" || !isFieldDate(value)) continue;
        const { at, allDay } = fieldDateAt(value, zone);
        if (at >= input.from && at < input.to)
          hits.push({
            id: row.id,
            key: row.key,
            kind: "date",
            at,
            field: { key: one.key, label: one.label, allDay },
          });
      }
    }
  }
  return hits;
});

/** Everything due or dated in `[from, to)`, across lists, soonest first. */
export const dates = Effect.fn("AvalonMoneyViews.dates")(function* (
  orgId: AvalonOrgId,
  input: {
    readonly from: number;
    readonly to: number;
    readonly lists?: ReadonlyArray<string> | undefined;
    readonly open?: boolean | undefined;
    /** Only entries someone kept, as a figure counts them. */
    readonly kept?: boolean | undefined;
    /** Only money's dates, for people's Money: lists that keep amounts, and no draft invoice. */
    readonly money?: boolean | undefined;
    readonly shell?: Shell | undefined;
    readonly offset?: number | undefined;
    readonly limit?: number | undefined;
    readonly viewer: AvalonViewer;
  },
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const lists = yield* allLists(orgId);
  const asked = input.money === true ? moneyLists(lists, input.lists) : input.lists;
  if (input.money === true && asked?.length === 0) return { total: 0, rows: [] };
  const shell = input.shell;
  const hidden =
    shell === undefined
      ? []
      : Object.keys(SECTIONS.lists).filter((id) => {
          const section = sectionOfList(id);
          return section !== null && !AvalonShell.sectionOn(shell, section);
        });
  const where = (column: "due_at" | "date_at") =>
    sql.and([
      sql`r.org_id = ${orgId}`,
      // A deal's expected day is the pipeline's, not a date anyone owes.
      sql`r.register_id <> 'deals'`,
      sql`${sql("r")}.${sql(column)} >= ${input.from}`,
      sql`${sql("r")}.${sql(column)} < ${input.to}`,
      ...(asked === undefined || asked.length === 0
        ? []
        : [sql`r.register_id IN ${sql.in(asked)}`]),
      ...(hidden.length === 0 ? [] : [sql`r.register_id NOT IN ${sql.in(hidden)}`]),
      ...(input.open === true ? [sql`r.state NOT IN ('done', 'dropped')`] : []),
      ...(input.kept === true ? [keptEntry(sql)] : []),
      ...(input.money === true ? [sql`NOT ${draftInvoice(sql)}`] : []),
      seenBy(sql, input.viewer),
    ]);
  const hits = sql`SELECT r.record_id AS id, 'due' AS kind, r.due_at AS at, r.key FROM avalon_records r
      WHERE ${where("due_at")}
    UNION ALL
    SELECT r.record_id AS id, 'date' AS kind, r.date_at AS at, r.key FROM avalon_records r
      WHERE ${where("date_at")}`;
  const [count] = yield* sql<{ total: number }>`SELECT COUNT(*) AS total FROM (${hits})`;
  const limit = Math.min(Math.max(input.limit ?? 100, 1), DATES_CAP);
  const offset = Math.max(input.offset ?? 0, 0);
  const fielded = yield* fieldHits(
    orgId,
    hidden.length === 0 ? lists : new Map([...lists].filter(([id]) => !hidden.includes(id))),
    { ...input, lists: asked },
  );
  const page = [
    ...(yield* sql<DateHit>`SELECT id, key, kind, at FROM (${hits})
      ORDER BY at, key, kind LIMIT ${offset + limit}`),
    ...fielded,
  ]
    .toSorted(order)
    .slice(offset, offset + limit);
  const ids = [...new Set(page.map((hit) => hit.id))];
  const rows =
    ids.length === 0
      ? []
      : yield* sql<RecordRow>`${selectRecords(
          sql,
          input.viewer._tag === "ownerLevel"
            ? sql``
            : sql`, ${listMoneySeenBy(sql, input.viewer)} AS "listMoneyVisible"`,
        )}
          WHERE r.org_id = ${orgId} AND r.record_id IN ${sql.in(ids)} ORDER BY r.record_id`;
  const byId = new Map(rows.map((row) => [row.recordId, row]));
  return {
    total: (count?.total ?? 0) + fielded.length,
    rows: page.flatMap((hit): ReadonlyArray<AvalonDateRow> => {
      const row = byId.get(hit.id);
      const def = row === undefined ? undefined : lists.get(row.registerId);
      return row === undefined || def === undefined ? [] : [dateRow(row, def, hit, now)];
    }),
  };
});

/** A suggestion's or draft's day is no issue day: where its list names the day after a state, "Date". */
const dayLabel = (def: ListDef, row: RecordRow) =>
  def.dateLabel === undefined ||
  ((isSuggestion(row) || row.state === "open") &&
    def.states.some((state) => stateLabel(def, state) === def.dateLabel))
    ? "Date"
    : def.dateLabel;

const dateRow = (row: RecordRow, def: ListDef, hit: DateHit, now: number): AvalonDateRow => ({
  record: listEntryFor(toRecord(row, now), row.registerId, def, row.listMoneyVisible !== 0),
  listName: def.name,
  stateLabel: stateLabel(def, row.state),
  kind: hit.kind,
  label: hit.field?.label ?? (hit.kind === "due" ? (def.dueLabel ?? "Due") : dayLabel(def, row)),
  ...(hit.field === undefined ? {} : { field: hit.field.key }),
  at: iso(hit.at),
  allDay: hit.field?.allDay ?? (hit.kind === "due" ? row.dueAllDay : row.dateAllDay) === 1,
});

/**
 * The signed amount in `home` for each foreign expense a confirmed statement matched to one bank
 * line, while the line's foreign amount still equals the expense's and the expense still links it as
 * evidence: an edited expense, a removed link or an undone statement falls back to the rates. One
 * line to one expense, both ways. Only lines `viewer` sees.
 */
export const chargedAtBank = Effect.fn("AvalonMoneyViews.chargedAtBank")(function* (
  orgId: AvalonOrgId,
  expenseIds: ReadonlyArray<string>,
  home: string,
  viewer: AvalonViewer,
) {
  if (expenseIds.length === 0) return new Map<string, number>();
  const sql = yield* SqlClient.SqlClient;
  const bank = yield* findBankList(orgId);
  if (bank === undefined) return new Map<string, number>();
  const rows = yield* sql<{ id: string; minor: number }>`
    WITH m AS (
      SELECT e.target_record_id AS id, e.bank_record_id AS bank, e.row_index AS row,
        s.review_json AS json
      FROM avalon_bank_statement_entries e
      JOIN avalon_bank_statements s ON s.org_id = e.org_id AND s.statement_id = e.statement_id
      WHERE e.org_id = ${orgId} AND e.action IN ('expense_paid', 'expense_linked')
        AND s.applied_at IS NOT NULL AND s.undone_at IS NULL
        AND (e.target_record_id IN ${idsIn(sql, expenseIds)} OR e.bank_record_id IN (
          SELECT o.bank_record_id FROM avalon_bank_statement_entries o
          WHERE o.org_id = ${orgId} AND o.target_record_id IN ${idsIn(sql, expenseIds)}))
    )
    SELECT m.id, MAX(CASE WHEN x.amount_minor < 0 THEN -ABS(r.amount_minor) ELSE ABS(r.amount_minor) END) AS minor
    FROM m
    JOIN avalon_records x ON x.org_id = ${orgId} AND x.record_id = m.id
    JOIN avalon_records r ON r.org_id = ${orgId} AND r.record_id = m.bank
    WHERE m.id IN ${idsIn(sql, expenseIds)}
      AND (SELECT COUNT(DISTINCT o.bank) FROM m o WHERE o.id = m.id) = 1
      AND (SELECT COUNT(DISTINCT o.id) FROM m o WHERE o.bank = m.bank) = 1
      AND EXISTS (SELECT 1 FROM avalon_record_links l WHERE l.org_id = ${orgId}
        AND l.record_id = m.id AND l.kind = 'record' AND l.relation = 'evidence'
        AND l.target = m.bank)
      AND EXISTS (SELECT 1 FROM json_each(m.json, '$.statement.rows') w
        WHERE json_extract(w.value, '$.index') = m.row
          AND json_extract(w.value, '$.direction') = CASE WHEN x.amount_minor < 0 THEN 'credit' ELSE 'debit' END
          AND json_extract(w.value, '$.foreign.currency') = x.currency
          AND json_extract(w.value, '$.foreign.amountMinor') = ABS(x.amount_minor))
      AND r.register_id = ${bank.id} AND ${countedEntry(sql)}
      AND r.currency = ${home} AND r.amount_minor IS NOT NULL
      AND ${seenBy(sql, viewer)}
    GROUP BY m.id`;
  return new Map(rows.map((one) => [one.id, one.minor]));
});

/** The first instant of a month (`2026-11`) in `zone`. */
const monthStart = (month: string, zone: string) =>
  DateTime.toEpochMillis(
    DateTime.makeZonedUnsafe(
      {
        year: Number.parseInt(month.slice(0, 4), 10),
        month: Number.parseInt(month.slice(5, 7), 10),
        day: 1,
      },
      { timeZone: zone, adjustForTimeZone: true },
    ),
  );

const SUGGESTED_CAP = 20;

/** Lists whose every entry is money, amount or not yet. */
const MONEY_LISTS = ["quotes", "invoices", "expenses", "receipts", "subscriptions"];

/** The Money tab's figures: owed and overdue by client, received and spent, dates ahead, a year. */
export const moneySummary = Effect.fn("AvalonMoneyViews.summary")(function* (
  orgId: AvalonOrgId,
  now: number,
  /** For people, figures of only what all of them see, never the company's. */
  viewer: AvalonViewer,
  /** People's Money lists money's dates alone ahead; an agent's read keeps every date. */
  options: { readonly moneyDates?: boolean; readonly shell?: Shell } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const seen = seenBy(sql, viewer);
  const zone = yield* ownerZone(orgId);
  const { homeCurrency: home, financialYearStartMonth } = yield* companyMoney(orgId);
  const today = dayIn(now, zone);
  const thisMonth = monthOf(today);
  const lastMonth = shiftMonth(thisMonth, -1);
  const firstMonth = shiftMonth(thisMonth, -11);
  const financialYear = financialYearOf(today, financialYearStartMonth);
  const fyStart = financialYearStart(financialYear, financialYearStartMonth);
  const months = Array.from({ length: 12 }, (_, index) => shiftMonth(firstMonth, index));
  // The year's series and the financial year so far, whichever reaches further back.
  const since = `${firstMonth}-01` < fyStart ? `${firstMonth}-01` : fyStart;

  // Owed: issued invoices' balances. Payments are in the invoice's own currency.
  const shell = options.shell;
  const omitted = (id: SectionId) => shell !== undefined && !AvalonShell.sectionOn(shell, id);
  const invoicesOn = !omitted("invoices");
  const paidLists = invoicesOn ? ["invoices", "receipts"] : ["receipts"];
  const owing = !invoicesOn
    ? []
    : yield* owedInvoices({
        orgId,
        now,
        // A key's owner-level read is scoped too (`keyedViewer`): it leaves out what a key never carries.
        ...(viewer._tag === "ownerLevel" && viewer.keyed !== true ? {} : { seen }),
      });
  const clients = new Map<string | null, typeof owing>();
  for (const invoice of owing)
    clients.set(invoice.partyId, [...(clients.get(invoice.partyId) ?? []), invoice]);
  // An invoice they see may be a client's they don't (a sensitive client of a led project).
  const partyIds = [...clients.keys()].filter((id): id is string => id !== null);
  const named =
    viewer._tag === "ownerLevel" || partyIds.length === 0
      ? undefined
      : new Set(
          (yield* sql<{ id: string }>`SELECT r.record_id AS id FROM avalon_records r
            WHERE r.org_id = ${orgId} AND r.record_id IN ${sql.in(partyIds)} AND ${seen}
            ORDER BY r.record_id`).map((row) => row.id),
        );
  const byClient = [...clients].map(([partyId, members]) => {
    const first = members[0]!;
    const late = members.filter((one) => one.overdue);
    const party: AvalonRecordRef | null =
      partyId === null ||
      first.partyKey === null ||
      first.partyTitle === null ||
      (named !== undefined && !named.has(partyId))
        ? null
        : { recordId: AvalonRecordId.make(partyId), key: first.partyKey, title: first.partyTitle };
    const names = [...new Set(members.flatMap((one) => one.billTo ?? []))];
    return {
      party,
      ...(names.length === 0 ? {} : { billTo: names.join(", ") }),
      owed: addUp(
        members.map((one) => one.balance),
        home,
      ),
      overdue: addUp(
        late.map((one) => one.balance),
        home,
      ),
      invoices: members.length,
      oldestOverdueDays: late.length === 0 ? null : Math.max(...late.map((one) => one.daysOverdue)),
    };
  });

  // Received: payments on invoices, and advances on their own receipts, by the day they were paid,
  // already a day in the owner's zone. Other lists paid over time are money going out.
  const paid = yield* sql<{
    minor: number;
    currency: string;
    paidOn: string;
    withheld: number;
    creditNote: number;
    receivedMinor: number | null;
    receivedCurrency: string | null;
  }>`
    SELECT p.amount_minor AS minor, p.currency, p.paid_on AS "paidOn", p.withheld, p.origin_key LIKE 'credit_note:%' AS "creditNote",
      p.received_minor AS "receivedMinor", p.received_currency AS "receivedCurrency"
    FROM avalon_record_payments p
    JOIN avalon_records r ON r.org_id = p.org_id AND r.record_id = p.record_id
    WHERE p.org_id = ${orgId} AND ${countedPayment(sql)}
      AND r.register_id IN ${sql.in(paidLists)} AND p.paid_on >= ${since} AND ${seen}
    ORDER BY p.paid_on, p.payment_id`;
  // TDS a client deducted settles the invoice, but no money came in: it is shown on its own.
  const payments = paid.filter((one) => one.withheld === 0);
  const withheld = paid.filter((one) => one.withheld === 1 && one.creditNote === 0);
  const receivedIn = (month: string) =>
    addUp(
      payments.filter((one) => monthOf(one.paidOn) === month),
      home,
    );
  // The estimate takes what arrived in the home currency as it arrived; only the rest needs a rate.
  const arrivedIn = (month: string) =>
    payments
      .filter((one) => monthOf(one.paidOn) === month)
      .map(({ minor, currency, receivedMinor, receivedCurrency }) => ({
        minor,
        currency,
        ...(receivedMinor === null || receivedCurrency !== home || currency === home
          ? {}
          : { charged: { minor: receivedMinor, currency: home } }),
      }));
  const tdsIn = (month: string) =>
    addUp(
      withheld.filter((one) => monthOf(one.paidOn) === month),
      home,
    );

  // Spent: paid expenses by their date, in the owner's zone; a partner's on the day it was paid
  // back, as runway counts it, and never while owed or given.
  const expenses = yield* sql<{
    id: string;
    minor: number;
    currency: string;
    category: string | null;
    at: number;
    repaid: string | null;
  }>`SELECT r.record_id AS id, r.amount_minor AS minor, r.currency, r.category,
      ${moneyDay(sql)} AS at, ${partnerRepaidDay(sql)} AS repaid
    FROM avalon_records r
    WHERE r.org_id = ${orgId} AND r.register_id = 'expenses' AND ${countedEntry(sql)} AND ${seen}
      AND r.state = 'done' AND r.amount_minor IS NOT NULL AND ${companyCashOut(sql)}
      AND (${moneyDay(sql)} >= ${monthStart(monthOf(since), zone)} OR ${repaidDay(sql)} >= ${since})
    ORDER BY at, category`;
  const charged = yield* chargedAtBank(
    orgId,
    expenses.filter((one) => one.currency !== home).map((one) => one.id),
    home,
    viewer,
  );
  const spentRows = expenses.map(({ repaid, ...one }) => {
    const bank = charged.get(one.id);
    return {
      ...one,
      day: repaid ?? dayIn(one.at, zone),
      ...(bank === undefined ? {} : { charged: { minor: bank, currency: home } }),
    };
  });
  const spentIn = (month: string) => {
    const members = spentRows.filter((one) => monthOf(one.day) === month);
    const categories = new Map<string | null, Array<AvalonMoney>>();
    for (const one of members)
      categories.set(one.category, [...(categories.get(one.category) ?? []), one]);
    return {
      members,
      total: addUp(members, home),
      byCategory: [...categories]
        .map(([category, amounts]) => ({
          category,
          total: addUp(amounts, home),
          count: amounts.length,
        }))
        .toSorted(
          (a, b) =>
            (b.total[0]?.minor ?? 0) - (a.total[0]?.minor ?? 0) ||
            ((a.category ?? "") < (b.category ?? "") ? -1 : 1),
        )
        .map(({ category, total }) => ({ category, total })),
    };
  };

  const upcoming = yield* dates(
    orgId,
    {
      from: now,
      to: now + 30 * DAY_MS,
      open: true,
      kept: true,
      money: options.moneyDates,
      shell,
      limit: 50,
      viewer,
    },
    now,
  );
  // Suggestions in money lists, and any other with an amount: what Money's figures leave out.
  const excluded = Object.keys(SECTIONS.lists).filter((list) => {
    const section = sectionOfList(list);
    return section !== null && omitted(section);
  });
  const suggestion = sql`r.org_id = ${orgId} AND r.confirmed = 0 AND r.state <> 'dropped'
    AND (r.register_id IN ${sql.in(MONEY_LISTS)} OR r.amount_minor IS NOT NULL) AND ${seen}
    AND ${excluded.length > 0 ? sql`r.register_id NOT IN ${sql.in(excluded)}` : sql`1 = 1`}`;
  const suggested =
    viewer._tag === "ownerLevel"
      ? yield* sql<RecordRow & { listName: string | null }>`SELECT s.*, g.name AS "listName"
          FROM (${selectRecords(sql)} WHERE ${suggestion}
            ORDER BY r.created_at DESC, r.key LIMIT ${SUGGESTED_CAP}) s
          LEFT JOIN avalon_registers g ON g.org_id = ${orgId} AND g.register_id = s."registerId"
          ORDER BY s."createdAt" DESC, s.key`
      : [];
  const suggestedLists =
    viewer._tag === "ownerLevel"
      ? yield* sql<{ list: string; listName: string | null; count: number }>`
          SELECT r.register_id AS list, g.name AS "listName", COUNT(*) AS count
          FROM avalon_records r
          LEFT JOIN avalon_registers g ON g.org_id = r.org_id AND g.register_id = r.register_id
          WHERE ${suggestion}
          GROUP BY r.register_id, g.name ORDER BY COUNT(*) DESC, r.register_id`
      : [];
  const listNamed = (list: string, name: string | null) =>
    name ?? (isBuiltIn(list) ? LISTS[list].name : list);
  const owedTotal = addUp(
    owing.map((one) => one.balance),
    home,
  );
  const overdueTotal = addUp(
    owing.filter((one) => one.overdue).map((one) => one.balance),
    home,
  );
  const received = { thisMonth: receivedIn(thisMonth), lastMonth: receivedIn(lastMonth) };
  const arrived = { thisMonth: arrivedIn(thisMonth), lastMonth: arrivedIn(lastMonth) };
  const { members: thisMonthSpent, ...spentThisMonth } = spentIn(thisMonth);
  const { members: lastMonthSpent, ...spentLastMonth } = spentIn(lastMonth);
  const spent = { thisMonth: spentThisMonth, lastMonth: spentLastMonth };
  const bills = yield* sql<{ minor: number; currency: string; dueAt: number | null }>`SELECT
    r.amount_minor - (SELECT COALESCE(SUM(p.amount_minor), 0) FROM avalon_record_payments p
      WHERE p.org_id = r.org_id AND p.record_id = r.record_id AND p.voided_at IS NULL) AS minor,
    COALESCE(r.currency, ${home}) AS currency, COALESCE(r.due_at, r.date_at) AS "dueAt"
    FROM avalon_records r WHERE r.org_id = ${orgId} AND r.register_id = 'expenses'
      AND r.state = 'open' AND r.amount_minor IS NOT NULL AND ${companyCashOut(sql)}
      AND ${countedEntry(sql)} AND ${seen}
    ORDER BY r.key`;
  const sixth = DateTime.formatIsoDate(DateTime.add(DateTime.makeUnsafe(today), { days: 6 }));
  const through = endOfDay(sixth, zone);
  const todayStart = startOfDay(today, zone);
  const soon = bills.filter((one) => one.dueAt !== null && one.dueAt <= through);
  // Estimates of now at today's rates; last month's at its last day's, as fetched while it ran.
  const ratesFor = (
    totals: ReadonlyArray<ReadonlyArray<{ readonly currency: string }>>,
    day: string,
    monthEnded?: number,
  ) =>
    effectiveRates(
      orgId,
      home,
      totals.flat().map((one) => one.currency),
      day,
      monthEnded,
    ).pipe(Effect.orElseSucceed(() => ({ rates: [], held: false })));
  const current = yield* ratesFor(
    [owedTotal, overdueTotal, arrived.thisMonth, thisMonthSpent],
    today,
  );
  const ended = yield* ratesFor(
    [arrived.lastMonth, lastMonthSpent],
    DateTime.formatIsoDate(DateTime.subtract(DateTime.makeUnsafe(`${thisMonth}-01`), { days: 1 })),
    monthStart(thisMonth, zone),
  );
  const about = (totals: Parameters<typeof aboutTotal>[0], table: typeof current) =>
    aboutWith(totals, home, table);
  return {
    asOf: iso(now),
    timeZone: zone,
    thisMonth,
    lastMonth,
    financialYear,
    financialYearStartMonth,
    owed: {
      total: owedTotal,
      overdue: overdueTotal,
      invoices: owing.length,
      overdueInvoices: owing.filter((one) => one.overdue).length,
      ...(owing.length === 1
        ? {
            only: {
              recordId: AvalonRecordId.make(owing[0]!.recordId),
              key: owing[0]!.key,
              title: owing[0]!.title,
            },
          }
        : {}),
      byClient: byClient.toSorted(
        (a, b) =>
          (b.oldestOverdueDays ?? -1) - (a.oldestOverdueDays ?? -1) ||
          (b.owed[0]?.minor ?? 0) - (a.owed[0]?.minor ?? 0),
      ),
    },
    ...(bills.length === 0
      ? {}
      : {
          toPay: {
            total: addUp(bills, home),
            dueSoon: addUp(soon, home),
            bills: bills.length,
            dueSoonBills: soon.length,
            lateBills: soon.filter((one) => one.dueAt! < todayStart).length,
          },
        }),
    received,
    receivedThisFinancialYear: addUp(
      payments.filter((one) => one.paidOn >= fyStart),
      home,
    ),
    tdsDeducted: { thisMonth: tdsIn(thisMonth), lastMonth: tdsIn(lastMonth) },
    tdsDeductedThisFinancialYear: addUp(
      withheld.filter((one) => one.paidOn >= fyStart),
      home,
    ),
    spent,
    spentThisFinancialYear: addUp(
      spentRows.filter((one) => one.day >= fyStart),
      home,
    ),
    upcoming: upcoming.rows,
    upcomingTotal: upcoming.total,
    ...(viewer._tag === "ownerLevel"
      ? {
          suggested: suggested.map((row) => ({
            record: toRecord(row, now),
            listName: listNamed(row.registerId, row.listName),
          })),
          suggestedLists: suggestedLists.map((one) => ({
            list: one.list,
            listName: listNamed(one.list, one.listName),
            count: one.count,
          })),
        }
      : {}),
    series: months.map((month) => ({
      month,
      received: receivedIn(month),
      spent: spentIn(month).total,
    })),
    // Always present, so a live change that drops an estimate replaces the held one.
    about: {
      owed: about(owedTotal, current),
      overdue: about(overdueTotal, current),
      receivedThisMonth: about(arrived.thisMonth, current),
      receivedLastMonth: about(arrived.lastMonth, ended),
      spentThisMonth: about(thisMonthSpent, current),
      spentLastMonth: about(lastMonthSpent, ended),
    },
  } satisfies AvalonMoneySummary;
});

/**
 * An estimate at the effective rates. Once the host holds reference rates it could have used, it
 * says whose rates it used and the oldest reference day; before that it reads as it always did.
 */
const aboutWith = (
  totals: Parameters<typeof aboutTotal>[0],
  home: string,
  table: { readonly rates: ReadonlyArray<EffectiveRate>; readonly held: boolean },
): AvalonMoneyAbout | undefined => {
  const about = aboutTotal(totals, home, table.rates);
  if (about === undefined || !table.held) return about;
  const counted = new Set(
    totals.map((one) => (one.charged?.currency === home ? home : one.currency)),
  );
  const used = table.rates.filter((one) => counted.has(one.currency));
  const kinds = new Set(used.map((one) => one.basis));
  const [basis] = kinds;
  if (basis === undefined) return about;
  const [asOf] = used.flatMap((one) => (one.basis === "reference" ? [one.asOf] : [])).toSorted();
  return {
    ...about,
    basis: kinds.size > 1 ? "mixed" : basis,
    ...(asOf === undefined ? {} : { asOf }),
  };
};
