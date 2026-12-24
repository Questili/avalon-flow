import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type { AvalonMoney, AvalonOrgId } from "@t3tools/contracts";
import { parseFields } from "./lists.ts";
import { addUp } from "../../../work/money.ts";
import { countedEntry, countedPayment, moneyDay } from "./recordRows.ts";
import { fundingOf, owedToPartner } from "./reimbursement.ts";

/** One expense a partner funded and the company hasn't paid back yet. */
export type OwedEntry = {
  readonly recordId: string;
  readonly key: string;
  readonly rev: number;
  readonly title: string;
  readonly at: number;
  readonly money: AvalonMoney;
};

/** What the company owes one partner: a Avalon person, or an import's address no person matches. */
export type PartnerOwed = {
  readonly personId: string | null;
  readonly name: string;
  readonly address: string | null;
  readonly owed: ReadonlyArray<AvalonMoney>;
  /** Oldest first: the order a lump-sum repayment settles them in. */
  readonly entries: ReadonlyArray<OwedEntry>;
};

/** What an expense `r` still owes its partner: an open bill's payments took their part off. */
const owedMinor = (sql: SqlClient.SqlClient) =>
  sql`(r.amount_minor - CASE WHEN r.state = 'done' THEN 0 ELSE (
    SELECT COALESCE(SUM(p.amount_minor), 0) FROM avalon_record_payments p
    WHERE p.org_id = r.org_id AND p.record_id = r.record_id AND ${countedPayment(sql)}) END)`;

/**
 * Every partner the company owes, most owed first by entry count, with each owed expense. Only
 * Paid ones can be marked paid back; `openBills` adds a partner's bills still open, for figures,
 * since To pay leaves those out as owed to the partner.
 */
export const partnersOwed = Effect.fn("AvalonPartnersOwed.read")(function* (
  orgId: AvalonOrgId,
  home: string,
  { openBills = false }: { readonly openBills?: boolean } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    recordId: string;
    key: string;
    rev: number;
    title: string;
    minor: number;
    currency: string;
    at: number;
    fieldsJson: string;
  }>`SELECT r.record_id AS "recordId", r.key, r.rev, r.title, ${owedMinor(sql)} AS minor, r.currency,
      ${moneyDay(sql)} AS at, r.fields_json AS "fieldsJson"
    FROM avalon_records r
    WHERE r.org_id = ${orgId} AND r.register_id = 'expenses'
      AND ${openBills ? sql`1 = 1` : sql`r.state = 'done'`}
      AND ${countedEntry(sql)} AND r.amount_minor IS NOT NULL AND ${owedToPartner(sql)}
    ORDER BY at, r.key`;
  const names = new Map(
    (yield* sql<{ id: string; name: string }>`SELECT person_id AS id, display_name AS name
      FROM avalon_people WHERE org_id = ${orgId} ORDER BY person_id`).map((one) => [
      one.id,
      one.name,
    ]),
  );
  const groups = new Map<
    string,
    { personId: string | null; address: string | null; entries: Array<OwedEntry> }
  >();
  for (const row of rows) {
    const funding = fundingOf(parseFields(row.fieldsJson));
    if (funding.by !== "partner") continue;
    const address = funding.personId === null ? (funding.unmatched ?? "") : null;
    const id = funding.personId === null ? `address:${address}` : `person:${funding.personId}`;
    const group = groups.get(id) ?? { personId: funding.personId, address, entries: [] };
    group.entries.push({
      recordId: row.recordId,
      key: row.key,
      rev: row.rev,
      title: row.title,
      at: row.at,
      money: { minor: row.minor, currency: row.currency },
    });
    groups.set(id, group);
  }
  return [...groups.values()]
    .map((group): PartnerOwed => ({
      personId: group.personId,
      name:
        group.personId !== null
          ? (names.get(group.personId) ?? "a former teammate")
          : group.address === ""
            ? "a partner Avalon Flow can't name"
            : group.address!,
      address: group.address === "" ? null : group.address,
      owed: addUp(
        group.entries.map((one) => one.money),
        home,
      ),
      entries: group.entries,
    }))
    .toSorted((a, b) => b.entries.length - a.entries.length || (a.name < b.name ? -1 : 1));
});
