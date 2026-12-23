import {
  AVALON_CAMPAIGN_SOURCE,
  AvalonDocumentLine,
  type AvalonMoney,
  type AvalonOrgId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { entryInputs } from "../../gendocs/entryInputs.ts";
import { waitingSince } from "../../work/crm.ts";
import { homeCurrency } from "../../work/companyProfile.ts";
import {
  type FieldValues,
  fieldList,
  fieldText,
  isMoney,
  parseFields,
  shownField,
} from "../../work/lists.ts";
import { allLists } from "../../work/registers.ts";
import { dayIn, parseAmount } from "../../work/money.ts";
import { playbookClientValues } from "../../work/playbooks.ts";
import { projectNoteOf } from "../../work/recordComments.ts";
import {
  ownerZone,
  type RecordRow,
  repeatOf,
  selectRecords,
  stepsOf,
  termsDays,
} from "../../work/recordRows.ts";
import { fundingOf } from "../../work/reimbursement.ts";
import { reviewOf } from "../../work/statements/statementReview.ts";
import { AVALON_OWNER_LEVEL, seenBy } from "../../work/teamView.ts";
import { STARTERS } from "../starters/starters.ts";
import type { Raw, Source } from "../types.ts";
import { type Given, givenBy, type OwnEntry, ownKind, ownSpace } from "./ownLists.ts";

export type BringOverOptions = {
  /**
   * For the one-time move: the bank and the company's own lists come too, and what no field holds
   * is said in a note on its record. Without it, only what the starter Spaces hold is compared.
   */
  readonly whole?: boolean;
};

/** A record of today as the engine will hold it, with what it was before. */
export type Brought = {
  readonly id: string;
  readonly kind: string;
  readonly stage: string | null;
  readonly currency: string | null;
  readonly cells: Readonly<Record<string, Raw>>;
  /** When it reached its stage, where today's change log says so. */
  readonly since: number | null;
  /** Taken back: kept with its history, and counted nowhere. */
  readonly reversed: boolean;
  readonly from: {
    readonly recordId: string;
    /** Links in chats and files use this, so it must keep opening the record. */
    readonly key: string | null;
    readonly addedBy: string | null;
    readonly addedAt: number;
    readonly changedAt: number;
    readonly closedAt: number | null;
    /** Who took a payment back, where the entry's own log says so. */
    readonly takenBackBy?: string | null;
  };
};
export type LeftOut = {
  readonly what: string;
  readonly why: string;
  readonly count: number;
  /** The records it concerns, by the key people know. */
  readonly keys: ReadonlyArray<string>;
};
export type BroughtOver = {
  readonly records: ReadonlyArray<Brought>;
  readonly leftOut: ReadonlyArray<LeftOut>;
  /** An engine id by the id the record, payment, touch or statement has today. */
  readonly idOf: ReadonlyMap<string, string>;
  /** What a record said that no field holds, one line each, by the id it has today. */
  readonly told: ReadonlyMap<string, ReadonlyArray<string>>;
  /** Spaces made from the company's own lists. */
  readonly ownSpaces: ReadonlyArray<Source>;
  readonly home: string;
  readonly zone: string;
  /** Highest issued serial counter per `<kind>.<field>`, so new numbers never reuse an old one. */
  readonly serialCounters?: Readonly<Record<string, number>>;
  /** The register id that held bank transactions, when one existed. */
  readonly bankRegisterId?: string | null;
};

type Payment = {
  readonly id: string;
  readonly recordId: string;
  readonly minor: number;
  readonly currency: string;
  readonly paidOn: string;
  readonly note: string;
  readonly originKey: string;
  readonly createdAt: number;
  readonly byKind: string;
  readonly byId: string | null;
  readonly voidedAt: number | null;
  readonly withheld: number;
  readonly receivedMinor: number | null;
  readonly receivedCurrency: string | null;
  readonly rate: string | null;
};
type Touch = {
  readonly id: string;
  readonly partyId: string;
  readonly at: number;
  readonly kind: string;
  readonly personId: string | null;
  readonly note: string;
  readonly byKind: string;
  readonly byId: string;
  readonly createdAt: number;
  readonly removedAt: number | null;
};

const CREDIT_NOTE = "credit_note:";
const FROM_RECEIPT = "receipt:";
const FOR_PAYMENT = "receipt:payment:";
const PAID_WITH = ["bank transfer", "UPI", "card", "cash", "cheque", "other"];
const EXPENSE_CATEGORIES = [
  "travel",
  "software",
  "hardware",
  "office",
  "meals",
  "contractors",
  "rent",
  "fees",
  "taxes",
  "salaries",
  "other",
];
const BANK_SORTS = new Set([
  "payment received",
  "expense",
  "transfer",
  "salary",
  "tax",
  "charges",
  "interest",
  "other",
]);
const trailingNumber = (value: string | null): number => {
  if (value === null) return 0;
  const match = /(\d+)\s*$/.exec(value);
  return match === null ? 0 : Number(match[1]);
};
const DEAL_STAGES: Record<string, string> = {
  new: "new",
  "in-talks": "in_talks",
  proposal: "proposal",
  deciding: "deciding",
};
const CYCLES: Record<string, string> = {
  weekly: "weekly",
  monthly: "monthly",
  quarterly: "quarterly",
  "every 6 months": "every 6 months",
  "half-yearly": "every 6 months",
  yearly: "yearly",
};
/** Each list's fields a cell is made from; any other with a value is named in `leftOut`. */
const READ: Record<string, ReadonlyArray<string>> = {
  work: [
    "milestone",
    "size",
    "reason",
    "attendees",
    "where",
    "from",
    "alsoOn",
    "promisedTo",
    "mistaken",
  ],
  clients: [
    "terms",
    "address",
    "gstin",
    "accountsForTax",
    "placeOfSupply",
    "source",
    "tags",
    "nickname",
  ],
  contacts: ["role", "email", "phone", "emails", "phones", "tags", "billing"],
  projects: [
    "repos",
    "billing",
    "value",
    "billableHours",
    "hourlyRate",
    "hourlyCap",
    "agreedTotal",
    "startsOn",
    "renewsOn",
    "noticeDays",
    "members",
    "audience",
  ],
  milestones: [],
  deals: ["stage", "value", "source", "lostReason", "concerns"],
  invoices: [
    "number",
    "tax",
    "file",
    "billToName",
    "billToAddress",
    "billToTaxNumber",
    "billToPlace",
    "billToEmail",
  ],
  quotes: [
    "number",
    "tax",
    "file",
    "billToName",
    "billToAddress",
    "billToTaxNumber",
    "billToPlace",
    "billToEmail",
  ],
  credit_notes: ["number", "invoice", "reason", "file"],
  receipts: ["number", "towards", "mode", "reference", "payment", "file"],
  expenses: [
    "vendor",
    "tax",
    "paidWith",
    "paidBy",
    "receipt",
    "fundedBy",
    "reimbursement",
    "repaidOn",
    "paidPersonallyBy",
  ],
  subscriptions: ["billingCycle", "vendor", "usedFor", "usedBy", "paidWith"],
};
/** The app's own marks on an entry, which say nothing to a person; the move keeps them as they were. */
const MARKS = new Set(["untold", "fromHash"]);
/** Columns a list's records keep in a field; a value in any other is told in a note, never dropped. */
type Extra = "date" | "due" | "party" | "project" | "category" | "repo" | "repeat" | "waiting";
const HELD: Record<string, ReadonlyArray<Extra>> = {
  work: ["due", "party", "project", "category", "repo", "repeat", "waiting"],
  clients: ["category"],
  contacts: ["party"],
  projects: ["due", "party", "category"],
  milestones: ["due", "project"],
  deals: ["due", "party"],
  invoices: ["due", "date", "party", "project", "repeat"],
  quotes: ["due", "date", "party", "project"],
  credit_notes: ["date"],
  receipts: ["date"],
  expenses: ["due", "date", "party", "project", "category", "repeat"],
  subscriptions: ["due", "project"],
};
const LISTS_WITHOUT_A_SPACE: Record<string, string> = {
  docs: "Docs stay in Files.",
  goals: "No starter Space holds goals yet.",
  dates: "No starter Space holds filings and dates yet.",
  bank_transactions: "The bank's lines come from its statements, which stay in the app for now.",
};

const yes = (value: boolean): Raw => (value ? "yes" : "no");
/** A person by id, an agent as "agent:<id>", as the engine tells them apart. */
const who = (kind: string | null, id: string | null): string | null =>
  id === null || kind === "system" ? null : kind === "agent" ? `agent:${id}` : id;
const personText = (text: string | null): string | null =>
  text === null ? null : text.startsWith("person:") ? text.slice("person:".length) : text;
const people = (fields: FieldValues, key: string) =>
  fieldList(fields, key).flatMap((text) => personText(text) ?? []);
const minorOf = (fields: FieldValues, key: string): AvalonMoney | null => {
  const value = fields[key];
  return value !== undefined && isMoney(value) ? value : null;
};
const decodeLines = Schema.decodeUnknownOption(Schema.Array(AvalonDocumentLine));

/** A moment as the engine holds one: the company's own day and clock. */
export const momentIn = (zone: string) => (ms: number) =>
  DateTime.formatIsoZoned(DateTime.makeZonedUnsafe(ms, { timeZone: zone })).slice(0, 16);
const repeats = (row: RecordRow, week: boolean): Raw | undefined => {
  const rule = repeatOf(row.repeatJson)?.rule;
  if (rule === undefined) return row.repeatJson === null ? null : undefined;
  if (rule.every !== "days") return rule.every;
  if (week && rule.days === 7) return "week";
  if (week && rule.days === 14) return "2 weeks";
  return undefined;
};

/** An invoice's or quote's lines as its last document had them; none when they can't be read. */
const linesOf = Effect.fn("SpaceBringOver.lines")(function* (orgId: AvalonOrgId, row: RecordRow) {
  const given = yield* entryInputs(orgId, row.key, { includeTypedDraft: true });
  if (!Array.isArray(given.lines)) return undefined;
  const said = given.lines.map((line: unknown) =>
    typeof line === "object" && line !== null
      ? Object.fromEntries(
          Object.entries(line).map(([name, cell]) => [
            name,
            typeof cell === "number" ? String(cell) : cell,
          ]),
        )
      : line,
  );
  const rate = typeof given.gstRate === "number" ? String(given.gstRate) : given.gstRate;
  return {
    lines: Option.getOrUndefined(decodeLines(said)),
    tax: typeof rate === "string" && /^\d{1,3}(\.\d+)?$/.test(rate) ? Number(rate) : null,
  };
});

/**
 * One company's clients, contacts, projects, tasks, deals and money as engine records. It only
 * reads. What it can't carry is in `leftOut` with the reason and how many, never dropped quietly.
 */
export const bringOver = Effect.fn("SpaceEngine.bringOver")(function* (
  orgId: AvalonOrgId,
  options: BringOverOptions = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* ownerZone(orgId);
  const home = yield* homeCurrency(orgId);
  const rows = yield* sql<RecordRow>`${selectRecords(sql)}
    WHERE r.org_id = ${orgId} AND ${seenBy(sql, AVALON_OWNER_LEVEL)}
    ORDER BY r.created_at, r.record_id`;
  const more = new Map(
    (yield* sql<{
      id: string;
      endAt: number | null;
      askedBy: string | null;
    }>`SELECT record_id AS id, end_at AS "endAt", asked_by_person_id AS "askedBy"
      FROM avalon_records WHERE org_id = ${orgId}`).map((one) => [one.id, one]),
  );
  // The last time its state changed; a deal's stage is a field of its own.
  const moved = new Map(
    (yield* sql<{ id: string; at: number }>`SELECT c.record_id AS id, MAX(c.at) AS at
      FROM avalon_record_changes c, json_each(c.fields_json) f
      WHERE c.org_id = ${orgId} AND json_extract(f.value, '$.field') IN ('state', 'stage')
      GROUP BY c.record_id`).map((one) => [one.id, one.at]),
  );
  const tookBack = new Map(
    (yield* sql<{
      id: string;
      at: number;
      byKind: string;
      byId: string | null;
    }>`SELECT c.record_id AS id, c.at, c.actor_kind AS "byKind", c.actor_id AS "byId"
      FROM avalon_record_changes c JOIN avalon_record_payments p
        ON p.org_id = c.org_id AND p.record_id = c.record_id AND p.voided_at = c.at
      WHERE c.org_id = ${orgId} ORDER BY c.seq`).map((one) => [
      `${one.id}@${one.at}`,
      who(one.byKind, one.byId),
    ]),
  );
  const takenBack = (one: Payment) => tookBack.get(`${one.recordId}@${one.voidedAt}`) ?? null;
  const [bankReg] = yield* sql<{ id: string }>`SELECT register_id AS id FROM avalon_registers
    WHERE org_id = ${orgId} AND built_in = 0
      AND (bank_register = 1 OR register_id = 'bank_transactions')
    ORDER BY bank_register DESC LIMIT 1`;
  const bankRegisterId = bankReg?.id ?? null;
  const issuedNumbers = new Map(
    (yield* sql<{ recordId: string; number: string; seq: number; registerId: string }>`SELECT
        record_id AS "recordId", number, seq, register_id AS "registerId"
      FROM avalon_issued_numbers WHERE org_id = ${orgId}`).map((one) => [one.recordId, one]),
  );
  const numberSeries = yield* sql<{ registerId: string; lastSeq: number }>`SELECT
      register_id AS "registerId", MAX(last_seq) AS "lastSeq"
    FROM avalon_number_series WHERE org_id = ${orgId} GROUP BY register_id`;
  const docFiles = new Map<string, string>();
  const jobDocs = yield* sql<{ entryId: string; attachmentId: string }>`SELECT
      j.entry_record_id AS "entryId", v.file_attachment_id AS "attachmentId"
    FROM avalon_doc_jobs j
    JOIN avalon_records d ON d.org_id = j.org_id AND d.origin_key = j.doc_origin
    JOIN avalon_doc_versions v ON v.org_id = d.org_id AND v.record_id = d.record_id
    WHERE j.org_id = ${orgId} AND j.entry_record_id IS NOT NULL
      AND v.file_attachment_id IS NOT NULL
    ORDER BY v.version ASC`;
  for (const one of jobDocs) docFiles.set(one.entryId, one.attachmentId);
  const payments = yield* sql<Payment>`SELECT p.payment_id AS id, p.record_id AS "recordId",
      p.amount_minor AS minor, p.currency, p.paid_on AS "paidOn", p.note,
      p.origin_key AS "originKey", p.created_at AS "createdAt", p.created_by_kind AS "byKind",
      p.created_by_id AS "byId", p.voided_at AS "voidedAt", p.withheld,
      p.received_minor AS "receivedMinor", p.received_currency AS "receivedCurrency", p.rate
    FROM avalon_record_payments p WHERE p.org_id = ${orgId} ORDER BY p.created_at, p.payment_id`;
  const touches = yield* sql<Touch>`SELECT t.touch_id AS id, t.party_id AS "partyId", t.at, t.kind,
      t.person_id AS "personId", t.note, t.logged_by_kind AS "byKind", t.logged_by_id AS "byId",
      t.created_at AS "createdAt", t.removed_at AS "removedAt"
    FROM avalon_client_touches t WHERE t.org_id = ${orgId} ORDER BY t.created_at, t.touch_id`;
  const left = new Map<string, { what: string; why: string; count: number; keys: Set<string> }>();
  const checkIn = yield* playbookClientValues(orgId, "client_checkin_days");
  if (checkIn.value !== 14)
    left.set("days", {
      what: "The company's own check-in days",
      why: "The starter says 14; set it in the Clients Space.",
      count: 1,
      keys: new Set([`${checkIn.value} days`]),
    });
  const labelledLists = new Set(
    (yield* sql<{ id: string }>`SELECT register_id AS id FROM avalon_registers
      WHERE org_id = ${orgId} AND built_in = 0
        AND json_extract(definition_json, '$.sensitive') = 1 ORDER BY register_id`).map(
      (one) => one.id,
    ),
  );
  const links = yield* sql<{
    recordId: string;
    kind: string;
    target: string;
    label: string | null;
  }>`SELECT l.record_id AS "recordId", l.kind, l.target, l.label FROM avalon_record_links l
    WHERE l.org_id = ${orgId} ORDER BY l.created_at, l.record_id, l.kind, l.target`;
  const waits = new Map(
    (yield* sql<{ id: string; since: number }>`SELECT r.record_id AS id,
        ${waitingSince(sql, "r")} AS since
      FROM avalon_records r WHERE r.org_id = ${orgId} AND r.state = 'waiting'
        AND ${seenBy(sql, AVALON_OWNER_LEVEL)} ORDER BY r.record_id`).map((one) => [
      one.id,
      one.since,
    ]),
  );
  const comments = yield* sql<{ key: string }>`SELECT r.key FROM avalon_record_comments c
    JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
    WHERE c.org_id = ${orgId} AND c.removed_at IS NULL ORDER BY r.key`;

  const out: Array<Brought> = [];
  const leave = (what: string, why: string, key: string) => {
    const at = `${what}\n${why}`;
    const one = left.get(at) ?? { what, why, count: 0, keys: new Set<string>() };
    one.count += 1;
    one.keys.add(key);
    left.set(at, one);
  };
  const told = new Map<string, Array<string>>();
  const whole = options.whole === true;
  const tell = (recordId: string, line: string) =>
    told.set(recordId, [...(told.get(recordId) ?? []), line]);
  /** Says it in a note on the record where the move is whole; else names it as left out. */
  const aside = (row: RecordRow, what: string, why: string, line: string) =>
    whole ? tell(row.recordId, line) : leave(what, why, row.key);
  const lists = yield* allLists(orgId);
  const ownerOnlyField = (register: string, key: string) =>
    lists.get(register)?.fields.find((one) => one.key === key)?.sensitive === true;
  const next = new Map<string, number>();
  const fresh = (kind: string) => {
    const n = (next.get(kind) ?? 0) + 1;
    next.set(kind, n);
    return `${kind}:${n}`;
  };

  const KIND: Record<string, string> = {
    clients: "clients",
    contacts: "contacts",
    projects: "projects",
    milestones: "milestones",
    work: "tasks",
    deals: "deals",
    invoices: "invoices",
    quotes: "quotes",
    credit_notes: "credit_notes",
    receipts: "receipts",
    expenses: "expenses",
    subscriptions: "subscriptions",
  };
  const idOf = new Map<string, string>();
  const byKey = new Map<string, RecordRow>();
  const byRecord = new Map<string, RecordRow>();
  const kept: Array<RecordRow> = [];
  const bankRows: Array<RecordRow> = [];
  const ownRows = new Map<string, { readonly kind: string; readonly rows: Array<RecordRow> }>();
  const takenKinds = new Set([
    ...Object.values(KIND),
    "steps",
    "concerns",
    "lines",
    "quote_lines",
    "advances",
    "payments",
    "touches",
    "money_out",
    "accounts",
    "statements",
    "bank_lines",
    "explanations",
    "company",
    ...STARTERS,
  ]);
  for (const row of rows) {
    if (whole && bankRegisterId !== null && row.registerId === bankRegisterId) {
      bankRows.push(row);
      byKey.set(row.key, row);
      byRecord.set(row.recordId, row);
      continue;
    }
    const kind = KIND[row.registerId];
    if (kind === undefined && whole && row.registerId !== "docs") {
      if (row.confirmed === 0) {
        leave(
          `Suggested entries on "${lists.get(row.registerId)?.name ?? row.registerId}"`,
          "A Space can't hold a suggestion yet. Keep or drop it first.",
          row.key,
        );
        continue;
      }
      const own = ownRows.get(row.registerId) ?? {
        kind: ownKind(row.registerId, takenKinds),
        rows: [],
      };
      takenKinds.add(own.kind);
      ownRows.set(row.registerId, own);
      own.rows.push(row);
      idOf.set(row.recordId, fresh(own.kind));
      byKey.set(row.key, row);
      byRecord.set(row.recordId, row);
      continue;
    }
    if (kind === undefined) {
      leave(
        `Entries on the list "${row.registerId}"`,
        LISTS_WITHOUT_A_SPACE[row.registerId] ??
          "The company made this list; it needs its own Space.",
        row.key,
      );
      continue;
    }
    if (row.confirmed === 0 && row.registerId !== "work") {
      leave(
        `Suggested ${kind.replace("_", " ")}`,
        "The engine can't hold a suggestion yet, and bringing one in would make it count.",
        row.key,
      );
      continue;
    }
    idOf.set(row.recordId, fresh(kind));
    byKey.set(row.key, row);
    byRecord.set(row.recordId, row);
    kept.push(row);
  }
  const moneyOutByPayment = new Map<string, string>();
  const moneyOutByExpense = new Map<string, string>();
  const serialCounters: Record<string, number> = {};
  const bumpSerial = (kind: string, n: number) => {
    const key = `${kind}.number`;
    if (n > (serialCounters[key] ?? 0)) serialCounters[key] = n;
  };
  for (const one of numberSeries) {
    const kind = KIND[one.registerId];
    if (kind !== undefined) bumpSerial(kind, one.lastSeq);
  }
  const keyOf = new Map(rows.map((row) => [row.recordId, row.key]));
  /** With the record it is on, a link whose other end stays behind is named, not dropped quietly. */
  const to = (recordId: string | null | undefined, on?: RecordRow): string | null => {
    if (recordId == null) return null;
    const found = idOf.get(recordId);
    if (found === undefined && on !== undefined)
      leave(
        "Links to an entry that stays behind",
        "Its other end isn't moving, so the link has nowhere to point.",
        `${on.key} to ${keyOf.get(recordId) ?? recordId}`,
      );
    return found ?? null;
  };
  const linkTo = (recordId: string, register: string) =>
    links.find(
      (link) =>
        link.recordId === recordId &&
        link.kind === "record" &&
        byRecord.get(link.target)?.registerId === register,
    )?.target;
  const day = (ms: number | null) => (ms === null ? null : dayIn(ms, zone));
  const moment = momentIn(zone);
  const when = (ms: number | null, allDay: number) =>
    ms === null ? null : allDay === 1 ? dayIn(ms, zone) : moment(ms);

  const add = (
    row: RecordRow,
    stage: string | null,
    cells: Readonly<Record<string, Raw>>,
    more: { readonly currency?: string | null; readonly reversed?: boolean } = {},
  ) =>
    out.push({
      id: idOf.get(row.recordId)!,
      kind: KIND[row.registerId]!,
      stage,
      currency: more.currency ?? null,
      cells,
      since: waits.get(row.recordId) ?? moved.get(row.recordId) ?? row.closedAt,
      reversed: more.reversed ?? false,
      from: {
        recordId: row.recordId,
        key: row.key,
        addedBy: who(row.createdByKind, row.createdById),
        addedAt: row.createdAt,
        changedAt: row.updatedAt,
        closedAt: row.closedAt,
      },
    });
  const part = (
    kind: string,
    from: Brought["from"],
    cells: Readonly<Record<string, Raw>>,
    more: { readonly currency?: string | null; readonly reversed?: boolean } = {},
  ) => {
    const id = fresh(kind);
    out.push({
      id,
      kind,
      stage: null,
      currency: more.currency ?? null,
      cells,
      since: null,
      reversed: more.reversed ?? false,
      from,
    });
    return id;
  };
  const partOf = (row: RecordRow): Brought["from"] => ({
    recordId: row.recordId,
    key: null,
    addedBy: who(row.createdByKind, row.createdById),
    addedAt: row.createdAt,
    changedAt: row.updatedAt,
    closedAt: null,
  });
  /** A label a person put on, not the one its list puts on every entry. */
  const labelled = (row: RecordRow) =>
    row.sensitive === 1 && (row.markedBy !== null || !labelledLists.has(row.registerId));
  const isTask = (recordId: string) => byRecord.get(recordId)?.registerId === "work";
  const webLinksOf = (row: RecordRow) =>
    links.filter(
      (link) =>
        link.recordId === row.recordId &&
        (link.kind === "url" || link.kind === "pull_request") &&
        /^https?:\/\/\S+$/.test(link.target),
    );
  const relatedTo = (row: RecordRow) =>
    links.filter(
      (link) => link.recordId === row.recordId && link.kind === "record" && isTask(link.target),
    );
  const campaignOf = (source: string | null) =>
    source?.startsWith(AVALON_CAMPAIGN_SOURCE) === true
      ? byKey.get(source.slice(AVALON_CAMPAIGN_SOURCE.length))?.recordId
      : undefined;
  const sameCurrency = (
    row: RecordRow,
    name: string,
    money: AvalonMoney | null,
    currency: string,
  ) => {
    if (money === null || money.currency === currency) return money?.minor ?? null;
    leave(`${name} in another currency than its record`, "A record holds one currency.", row.key);
    return null;
  };
  const billTo = (fields: FieldValues) => ({
    bill_to_name: fieldText(fields, "billToName"),
    bill_to_address: fieldText(fields, "billToAddress"),
    bill_to_tax_number: fieldText(fields, "billToTaxNumber"),
    bill_to_place: fieldText(fields, "billToPlace"),
    bill_to_email: fieldText(fields, "billToEmail"),
  });
  /** Lines stand for the amount only when they come to exactly it; else the typed amount stays. */
  const withLines = Effect.fn("SpaceBringOver.withLines")(function* (row: RecordRow, kind: string) {
    const said = yield* linesOf(orgId, row);
    if (said === undefined) return null;
    const currency = row.currency ?? home;
    const lines = (said.lines ?? []).map((line) => {
      const read = parseAmount(line.rate, currency);
      return { line, rate: "money" in read ? read.money : undefined };
    });
    const net = lines.reduce(
      (sum, { line, rate }) =>
        sum + (rate === undefined ? Number.NaN : Math.round(Number(line.quantity) * rate.minor)),
      0,
    );
    const rate = said.tax ?? 0;
    const oneRate = lines.every(
      ({ line }) => line.taxRate == null || Number(line.taxRate) === rate,
    );
    if (
      lines.length === 0 ||
      !oneRate ||
      net + Math.round((net * rate) / 100) !== row.amountMinor
    ) {
      leave(
        `Lines of ${kind}s`,
        oneRate
          ? "They don't come to the recorded amount, so the typed amount stands."
          : "Its lines have different tax rates, which the language can't work out yet.",
        row.key,
      );
      return null;
    }
    for (const { line, rate: each } of lines)
      part(
        kind === "invoice" ? "lines" : "quote_lines",
        partOf(row),
        {
          [kind]: idOf.get(row.recordId)!,
          what: line.description,
          code: line.sac,
          qty: Number(line.quantity),
          unit: line.unit ?? null,
          rate: each!.minor,
        },
        { currency },
      );
    return rate;
  });

  const paidWithOf = (row: RecordRow, fields: FieldValues, name: "paidWith" | "mode") => {
    const said = fieldText(fields, name);
    if (said === null) return null;
    const plain = said.toLowerCase() === "bank" ? "bank transfer" : said.toLowerCase();
    const choice = PAID_WITH.find((one) => one.toLowerCase() === plain);
    if (choice !== undefined) return choice;
    aside(
      row,
      `Paid with "${said}"`,
      "Not one of the starter Space's choices.",
      `Paid with: ${said}`,
    );
    return null;
  };
  /** It stops repeating, so the owner agrees to it; the note says what it was. */
  const everyFewDays = (row: RecordRow, why: string) => {
    leave("Repeats every few days", why, row.key);
    const rule = repeatOf(row.repeatJson)?.rule;
    if (whole && rule?.every === "days") tell(row.recordId, `Repeated every ${rule.days} days`);
  };
  const receiptOf = new Map<string, RecordRow>();
  for (const row of kept)
    if (row.registerId === "receipts" && !row.originKey.startsWith(FOR_PAYMENT))
      receiptOf.set(row.recordId, row);
  const advanceOf = new Map<string, string>();
  for (const row of receiptOf.values()) {
    const fields = parseFields(row.fieldsJson);
    const own = payments.filter((one) => one.recordId === row.recordId);
    const held = payments.find((one) => one.id === fieldText(fields, "payment"));
    const paid = own.find((one) => one.voidedAt === null) ?? held ?? own.at(-1);
    if (row.amountMinor === null) {
      leave("Receipts with no amount", "An advance needs its amount.", row.key);
      continue;
    }
    const currency = row.currency ?? home;
    const moved = held !== undefined && held.recordId !== row.recordId && held.voidedAt === null;
    const standing = moved || own.some((one) => one.voidedAt === null);
    advanceOf.set(
      row.recordId,
      part(
        "advances",
        partOf(row),
        {
          client: to(row.partyId, row),
          project: to(row.projectId, row),
          amount: row.amountMinor,
          arrived:
            currency === home
              ? row.amountMinor
              : paid?.receivedCurrency === home
                ? paid.receivedMinor
                : null,
          paid_on: paid?.paidOn ?? day(row.dateAt ?? row.createdAt),
          towards: fieldText(fields, "towards"),
          mode: paidWithOf(row, fields, "mode"),
          reference: fieldText(fields, "reference"),
          proof: null,
        },
        { currency, reversed: !standing },
      ),
    );
    if (row.partyId === null)
      leave("Advances with no client", "Brought in, but an advance here names a client.", row.key);
  }
  const clientDays = (row: RecordRow) =>
    termsDays(fieldText(parseFields(byRecord.get(row.partyId ?? "")?.fieldsJson ?? "{}"), "terms"));
  const paymentId = new Map<string, string>();
  for (const one of payments) {
    const row = byRecord.get(one.recordId);
    if (row === undefined) {
      leave("Payments on entries that stay behind", "Their entry stays behind too.", one.id);
      continue;
    }
    if (row.registerId !== "invoices") {
      if (KIND[row.registerId] !== undefined && !["receipts", "expenses"].includes(row.registerId))
        leave(
          `Payments on ${KIND[row.registerId]}`,
          "Only invoices and expenses take payments here.",
          row.key,
        );
      continue;
    }
    // The credit note itself takes this off, as long as it came over, stands and says the same.
    if (one.originKey.startsWith(CREDIT_NOTE)) {
      const note = byRecord.get(one.originKey.slice(CREDIT_NOTE.length));
      const stands = note !== undefined && (note.state === "waiting" || note.state === "done");
      if (one.voidedAt === null ? !stands || note.amountMinor !== one.minor : stands)
        leave(
          "Credits that don't match their credit note",
          "The invoice will owe another amount than today until the note is put right.",
          row.key,
        );
      continue;
    }
    const receipt = one.originKey.startsWith(FROM_RECEIPT)
      ? one.originKey.slice(FROM_RECEIPT.length).split(":")[0]!
      : undefined;
    const advance = receipt === undefined ? undefined : advanceOf.get(receipt);
    const how = one.withheld === 1 ? "tax withheld" : advance ? "from advance" : "money received";
    const foreign = one.receivedCurrency !== null && one.receivedCurrency !== home;
    if (foreign)
      leave(
        "Bank amounts in a third currency",
        "The bank amount is held in home money; the payment came over with it in its note.",
        row.key,
      );
    const arrived =
      how !== "money received"
        ? null
        : one.currency === home
          ? one.minor
          : foreign
            ? null
            : one.receivedMinor;
    const paymentEngineId = part(
      "payments",
      {
        recordId: one.id,
        key: null,
        addedBy: who(one.byKind, one.byId),
        addedAt: one.createdAt,
        changedAt: one.voidedAt ?? one.createdAt,
        takenBackBy: takenBack(one),
        closedAt: null,
      },
      {
        invoice: idOf.get(one.recordId)!,
        how,
        advance: advance ?? null,
        amount: one.minor,
        arrived,
        rate_used: one.rate,
        paid_on: one.paidOn,
        note: foreign
          ? `${one.note} (${one.receivedMinor} ${one.receivedCurrency} reached the bank)`.trim()
          : one.note || null,
        proof: null,
      },
      { currency: row.currency ?? home, reversed: one.voidedAt !== null },
    );
    paymentId.set(one.id, paymentEngineId);
    idOf.set(one.id, paymentEngineId);
  }

  for (const row of kept) {
    const fields = parseFields(row.fieldsJson);
    const owner = who(row.ownerKind, row.ownerId);
    const notes = row.notes === "" ? null : row.notes;
    const list = KIND[row.registerId]!.replace("_", " ");
    for (const [key, value] of Object.entries(fields)) {
      if (READ[row.registerId]!.includes(key) || MARKS.has(key)) continue;
      const what = `"${key}" on ${KIND[row.registerId]}`;
      // A note is read by whoever opens the record, so money and owners' fields never go in one.
      if (isMoney(value) || ownerOnlyField(row.registerId, key))
        leave(what, "The starter Space has no field for it, and a note would show it.", row.key);
      else
        aside(
          row,
          what,
          "The starter Space has no field for it.",
          `${lists.get(row.registerId)?.fields.find((one) => one.key === key)?.label ?? key}: ${shownField(value)}`,
        );
    }
    const held = HELD[row.registerId]!;
    const spare = (extra: Extra, value: string | null, words: string) => {
      if (value !== null && !held.includes(extra))
        aside(
          row,
          `"${words}" on ${list}`,
          "The starter Space has no field for it.",
          `${words}: ${value}`,
        );
    };
    const parent = byKey.get(fieldText(fields, "invoice") ?? "");
    const project = byRecord.get(row.projectId ?? "");
    // A credit note, a receipt and a milestone take these from what they belong to.
    if (row.partyId !== (parent?.partyId ?? project?.partyId ?? null) || held.includes("party"))
      spare("party", keyOf.get(row.partyId ?? "") ?? null, "Client");
    if (row.projectId !== (parent?.projectId ?? null))
      spare("project", keyOf.get(row.projectId ?? "") ?? null, "Project");
    spare("due", when(row.dueAt, row.dueAllDay), "Due");
    spare("date", when(row.dateAt, row.dateAllDay), "Date");
    spare("category", row.category, "Category");
    spare("repo", row.repo, "Repository");
    spare("waiting", who(row.waitingOnKind, row.waitingOnId), "Waiting on");
    if (!held.includes("repeat")) spare("repeat", row.repeatJson, "Repeats");
    const until = more.get(row.recordId)?.endAt ?? null;
    if (until !== null)
      aside(
        row,
        "When something ends",
        "The starter Space has no field for it.",
        `Ends: ${moment(until)}`,
      );
    if (
      row.registerId !== "work" &&
      row.dueAt !== null &&
      row.dueAllDay === 0 &&
      held.includes("due")
    )
      aside(
        row,
        "The time of a due day",
        "Only tasks keep a time here; the day came over.",
        `Due at: ${moment(row.dueAt)}`,
      );
    if (
      row.registerId === "contacts" &&
      (row.ownerKind !== row.createdByKind || row.ownerId !== row.createdById)
    )
      aside(
        row,
        "Who looks after a contact",
        "The starter Space has no field for it.",
        `Looked after by: ${owner}`,
      );
    if (row.registerId === "credit_notes" || row.registerId === "receipts") {
      aside(
        row,
        `The title of ${list}`,
        "The starter Space has no field for it.",
        `Title: ${row.title}`,
      );
      if (notes !== null)
        aside(
          row,
          `Notes on ${list}`,
          "The starter Space has no field for them.",
          `Notes: ${notes}`,
        );
    }
    if (row.handedBackId !== null)
      aside(
        row,
        "Who handed a task back",
        "The app keeps hand-overs, not the record.",
        `Handed back by ${who(row.handedBackKind, row.handedBackId)}${row.handedBackAt === null ? "" : ` on ${day(row.handedBackAt)}`}`,
      );
    switch (row.registerId) {
      case "clients": {
        const source = fieldText(fields, "source");
        const terms = fieldText(fields, "terms");
        add(row, row.state === "dropped" ? "closed" : "active", {
          name: row.title,
          nickname: fieldText(fields, "nickname"),
          type: row.category === "vendor" ? "vendor" : "client",
          prospect: yes(row.category === "prospect"),
          looks_after: owner,
          source: campaignOf(source) === undefined ? source : null,
          campaign: to(campaignOf(source)),
          tags: fieldList(fields, "tags"),
          terms,
          terms_days: termsDays(terms) ?? null,
          address: fieldText(fields, "address"),
          gstin: fieldText(fields, "gstin"),
          tax_number: null,
          accounts_for_tax: yes(fieldText(fields, "accountsForTax") === "true"),
          place_of_supply: fieldText(fields, "placeOfSupply"),
          notes,
          private: yes(row.sensitive === 1),
          check_in_days: checkIn.byClient[row.recordId] ?? null,
        });
        break;
      }
      case "contacts": {
        const several = (many: string, one: string) => {
          const listed = fieldList(fields, many);
          const single = fieldText(fields, one);
          return listed.length > 0 ? listed : single === null ? [] : [single];
        };
        if (row.partyId === null)
          leave(
            "Contacts with no client",
            "Brought in, but a contact here names a client.",
            row.key,
          );
        add(row, row.state === "dropped" ? "left" : "active", {
          name: row.title,
          client: to(row.partyId, row),
          job: fieldText(fields, "role"),
          emails: several("emails", "email"),
          phones: several("phones", "phone"),
          tags: fieldList(fields, "tags"),
          billing: yes(fieldText(fields, "billing") === "true"),
          notes,
          private: yes(row.sensitive === 1),
        });
        break;
      }
      case "projects": {
        const amounts = ["value", "hourlyRate", "hourlyCap", "agreedTotal"].map((key) =>
          minorOf(fields, key),
        );
        const currency = amounts.find((one) => one !== null)?.currency ?? home;
        const [value, rate, cap, agreed] = amounts.map((one) =>
          sameCurrency(row, "A project amount", one, currency),
        );
        const hours = fieldText(fields, "billableHours");
        const notice = fieldText(fields, "noticeDays");
        const note = yield* projectNoteOf(orgId, row.recordId);
        const deal = linkTo(row.recordId, "deals");
        add(
          row,
          row.state,
          {
            name: row.title,
            client: to(row.partyId, row),
            deal: to(deal),
            lead: owner,
            people: people(fields, "members"),
            target: day(row.dueAt),
            notes,
            note_for_tasks: note?.body ?? null,
            repos: fieldList(fields, "repos"),
            billing: fieldText(fields, "billing"),
            value: value ?? null,
            hours: hours === null ? null : Number(hours),
            hourly_rate: rate ?? null,
            hourly_cap: cap ?? null,
            agreed_total: agreed ?? null,
            starts: fieldText(fields, "startsOn"),
            renews: fieldText(fields, "renewsOn"),
            notice_days: notice === null ? null : Number(notice),
            campaign: yes(row.category === "campaign"),
            audience: fieldText(fields, "audience"),
            private: yes(row.sensitive === 1),
          },
          { currency },
        );
        break;
      }
      case "milestones":
        if (row.projectId === null)
          leave("Milestones with no project", "Brought in, but one here names a project.", row.key);
        add(row, row.state, {
          name: row.title,
          project: to(row.projectId, row),
          due: day(row.dueAt),
          looks_after: owner,
          notes,
        });
        if (row.sensitive === 1)
          leave("A private mark on a milestone", "Milestones follow their project here.", row.key);
        break;
      case "work": {
        const mistake = fieldText(fields, "mistaken") === "yes";
        const milestone = fieldText(fields, "milestone");
        const every = repeats(row, true);
        if (every === undefined) everyFewDays(row, "The choices are a week, two weeks or longer.");
        add(row, mistake ? "mistake" : row.state === "dropped" ? "dropped" : row.state, {
          what: row.title,
          type: row.category === "obligation" ? "promise" : (row.category ?? "task"),
          side: row.side,
          owner,
          asked_by:
            row.createdByKind === "person"
              ? row.createdById
              : (more.get(row.recordId)?.askedBy ?? null),
          given_by: row.assignedBy,
          with: people(fields, "alsoOn"),
          due:
            row.category === "meeting" && row.dueAt === null
              ? when(row.dateAt, row.dateAllDay)
              : when(row.dueAt, row.dueAllDay),
          urgent: yes(row.urgent === 1),
          notes,
          why: fieldText(fields, "reason"),
          promised_in: fieldText(fields, "from"),
          promised_to: personText(fieldText(fields, "promisedTo")),
          size: fieldText(fields, "size"),
          waiting_on: who(row.waitingOnKind, row.waitingOnId),
          repo: row.repo,
          place: fieldText(fields, "where"),
          attending: people(fields, "attendees"),
          repeat_every: every ?? null,
          suggested: yes(row.confirmed === 0),
          shared: yes(row.teamShared === 1),
          private: yes(row.sensitive === 1),
          marked_by: row.markedBy,
          client: to(row.partyId ?? project?.partyId, row),
          project: to(row.projectId, row),
          milestone: milestone === null ? null : to(byKey.get(milestone)?.recordId),
          deal: to(linkTo(row.recordId, "deals"), row),
          ...(whole
            ? {
                web_links: [...new Set(webLinksOf(row).map((link) => link.target))],
                related: [
                  ...new Set(relatedTo(row).flatMap((link) => idOf.get(link.target) ?? [])),
                ],
              }
            : {}),
        });
        for (const step of stepsOf(row))
          part("steps", partOf(row), {
            task: idOf.get(row.recordId)!,
            what: step.title,
            ticked: yes(step.done),
          });
        break;
      }
      case "deals": {
        const value = minorOf(fields, "value");
        const source = fieldText(fields, "source");
        const stage = fieldText(fields, "stage");
        const open = DEAL_STAGES[stage ?? "new"];
        if (open === undefined)
          leave(
            `Deals at the company's own stage "${stage}"`,
            "Brought in at New: the stage has to be added to the Deals Space first.",
            row.key,
          );
        add(
          row,
          row.state === "done" ? "won" : row.state === "dropped" ? "lost" : (open ?? "new"),
          {
            name: row.title,
            client: to(row.partyId, row),
            value: value?.minor ?? null,
            expected: day(row.dueAt),
            keeper: owner,
            source: campaignOf(source) === undefined ? source : null,
            campaign: to(campaignOf(source)),
            notes,
            closed_on: row.state === "open" ? null : day(row.closedAt),
            lost_reason: fieldText(fields, "lostReason"),
            private: yes(row.sensitive === 1),
          },
          { currency: value?.currency ?? home },
        );
        for (const about of fieldList(fields, "concerns"))
          part("concerns", partOf(row), { deal: idOf.get(row.recordId)!, about, heard: null });
        break;
      }
      case "invoices":
      case "quotes": {
        const currency = row.currency ?? home;
        const invoice = row.registerId === "invoices";
        const rate = yield* withLines(row, invoice ? "invoice" : "quote");
        const quote = row.originKey.startsWith("quote:")
          ? row.originKey.slice("quote:".length)
          : linkTo(row.recordId, "quotes");
        if (invoice && row.state === "done" && row.paid !== row.amountMinor)
          leave(
            "Invoices marked Paid with less than that recorded",
            "Brought in as issued, so they show as owed. Ask the owner what was paid.",
            row.key,
          );
        const every = repeats(row, false);
        if (every === undefined) everyFewDays(row, "The choices are a month, quarter or year.");
        const docNumber =
          fieldText(fields, "number") ?? issuedNumbers.get(row.recordId)?.number ?? null;
        const kindName = invoice ? "invoices" : "quotes";
        bumpSerial(
          kindName,
          Math.max(issuedNumbers.get(row.recordId)?.seq ?? 0, trailingNumber(docNumber)),
        );
        const fileRef = fieldText(fields, "file") ?? docFiles.get(row.recordId) ?? null;
        const shared = {
          number: docNumber,
          what: row.title,
          client: to(row.partyId, row),
          project: to(row.projectId, row),
          ...billTo(fields),
          typed_total: row.amountMinor,
          typed_tax: sameCurrency(row, "Tax", minorOf(fields, "tax"), currency),
          tax_percent: rate ?? 0,
          looks_after: owner,
          file: fileRef,
          notes,
          private: yes(labelled(row)),
        };
        add(
          row,
          row.state === "open"
            ? "draft"
            : row.state === "dropped"
              ? "void"
              : invoice
                ? "issued"
                : row.state === "done"
                  ? "accepted"
                  : "sent",
          invoice
            ? {
                ...shared,
                quote: to(quote),
                issued: day(row.dateAt),
                due: day(row.dueAt),
                days_to_pay: clientDays(row) ?? null,
                repeat_every: every ?? null,
              }
            : { ...shared, dated: day(row.dateAt), valid_until: day(row.dueAt) },
          { currency },
        );
        break;
      }
      case "credit_notes": {
        const invoice = byKey.get(fieldText(fields, "invoice") ?? "");
        if (invoice === undefined)
          leave(
            "Credit notes with no invoice",
            "Brought in, but one here names an invoice.",
            row.key,
          );
        const cnNumber =
          fieldText(fields, "number") ?? issuedNumbers.get(row.recordId)?.number ?? null;
        bumpSerial(
          "credit_notes",
          Math.max(issuedNumbers.get(row.recordId)?.seq ?? 0, trailingNumber(cnNumber)),
        );
        add(
          row,
          row.state === "open" ? "draft" : row.state === "dropped" ? "void" : "issued",
          {
            number: cnNumber,
            invoice: to(invoice?.recordId),
            amount: row.amountMinor,
            reason: fieldText(fields, "reason"),
            issued: row.state === "open" ? null : day(row.dateAt),
            file: fieldText(fields, "file") ?? docFiles.get(row.recordId) ?? null,
          },
          { currency: row.currency ?? home },
        );
        break;
      }
      case "receipts": {
        const advance = advanceOf.get(row.recordId) ?? null;
        const payment = paymentId.get(fieldText(fields, "payment") ?? "") ?? null;
        const rctNumber =
          fieldText(fields, "number") ?? issuedNumbers.get(row.recordId)?.number ?? null;
        bumpSerial(
          "receipts",
          Math.max(issuedNumbers.get(row.recordId)?.seq ?? 0, trailingNumber(rctNumber)),
        );
        add(row, row.state === "open" ? "draft" : row.state === "dropped" ? "void" : "issued", {
          number: rctNumber,
          payment: advance === null ? payment : null,
          advance,
          dated: day(row.dateAt),
          file: fieldText(fields, "file") ?? docFiles.get(row.recordId) ?? null,
        });
        break;
      }
      case "expenses": {
        const currency = row.currency ?? home;
        const funding = fundingOf(fields);
        const partner =
          funding.by === "company" ? null : (funding.personId ?? funding.unmatched ?? "unknown");
        const paidWith = paidWithOf(row, fields, "paidWith");
        const imported = fieldText(fields, "paidPersonallyBy");
        if (row.category !== null && !EXPENSE_CATEGORIES.includes(row.category))
          leave(
            `Expenses in the company's own category "${row.category}"`,
            "Brought in with it, but the choice has to be added to the Spending Space.",
            row.key,
          );
        if (partner !== null && funding.by === "partner" && funding.personId === null)
          leave("Partners named only by an address", "Say who they are first.", row.key);
        if (row.amountMinor === null)
          leave("Expenses with no amount", "Brought in without one; they count nowhere.", row.key);
        const every = repeats(row, false);
        if (every === undefined) everyFewDays(row, "The choices are a month, quarter or year.");
        add(
          row,
          row.state === "dropped" ? "void" : "open",
          {
            what: row.title,
            vendor: fieldText(fields, "vendor"),
            supplier: to(row.partyId, row),
            category: row.category,
            project: to(row.projectId, row),
            amount: row.amountMinor,
            tax: sameCurrency(row, "Tax", minorOf(fields, "tax"), currency),
            bought: day(row.dateAt),
            due: day(row.dueAt),
            paid_with: paidWith,
            paid_by: personText(fieldText(fields, "paidBy")),
            funded_by: partner,
            payback:
              funding.by === "company"
                ? null
                : funding.state === "not reimbursable"
                  ? "not reimbursable"
                  : "owed",
            looks_after: owner,
            receipt: fieldText(fields, "receipt"),
            notes:
              imported === null || partner !== null
                ? notes
                : `${notes ?? ""}\nPaid by ${imported}`.trim(),
            private: yes(labelled(row)),
            repeat_every: every ?? null,
          },
          { currency },
        );
        const paid = payments.filter((one) => one.recordId === row.recordId);
        const pay = (
          minor: number,
          paidOn: string,
          from: Brought["from"],
          reversed: boolean,
          payment?: Payment,
        ) => {
          const outId = part(
            "money_out",
            from,
            {
              expense: idOf.get(row.recordId)!,
              how: partner === null ? "company paid" : "paid back",
              amount: minor,
              left_bank:
                currency === home
                  ? minor
                  : payment?.receivedCurrency === home
                    ? payment.receivedMinor
                    : null,
              paid_on: paidOn,
              proof: null,
            },
            { currency, reversed },
          );
          if (payment !== undefined) {
            moneyOutByPayment.set(payment.id, outId);
            idOf.set(payment.id, outId);
            if (payment.note !== "")
              aside(
                row,
                "Notes on what was paid for an expense",
                "The starter Space has no field for them.",
                `Paid on ${payment.paidOn}: ${payment.note}`,
              );
            if (
              payment.withheld === 1 ||
              payment.rate !== null ||
              (payment.receivedCurrency !== null && payment.receivedCurrency !== home)
            )
              leave(
                "How a payment for an expense was converted or withheld",
                "The starter Space has no field for it.",
                row.key,
              );
          }
          if (!reversed) moneyOutByExpense.set(row.recordId, outId);
          return outId;
        };
        for (const one of paid)
          pay(
            one.minor,
            one.paidOn,
            {
              recordId: one.id,
              key: null,
              addedBy: who(one.byKind, one.byId),
              addedAt: one.createdAt,
              changedAt: one.voidedAt ?? one.createdAt,
              takenBackBy: takenBack(one),
              closedAt: null,
            },
            one.voidedAt !== null,
            one,
          );
        const settled =
          row.state === "done" && (funding.by === "company" || funding.state === "repaid");
        const rest =
          (row.amountMinor ?? 0) -
          paid.reduce((sum, one) => sum + (one.voidedAt === null ? one.minor : 0), 0);
        if (settled && rest !== 0) {
          const own = day(row.dateAt ?? row.createdAt)!;
          const repaid = funding.by === "partner" ? funding.repaidOn : null;
          if (row.dateAt === null || (funding.by === "partner" && repaid === null))
            leave(
              "Payments whose day was never given",
              "Brought in on the day Money counts them today.",
              row.key,
            );
          pay(rest, repaid ?? own, partOf(row), false);
        }
        break;
      }
      case "subscriptions": {
        const cycle = fieldText(fields, "billingCycle")?.toLowerCase() ?? null;
        if (cycle !== null && CYCLES[cycle] === undefined)
          aside(
            row,
            `Subscriptions billed "${cycle}"`,
            "Not one of the starter's choices.",
            `Billed: ${fieldText(fields, "billingCycle")}`,
          );
        const subscriptionPaidWith = paidWithOf(row, fields, "paidWith");
        add(
          row,
          row.state === "dropped" || row.state === "done" ? "cancelled" : "active",
          {
            what: row.title,
            vendor: fieldText(fields, "vendor"),
            used_for: fieldText(fields, "usedFor"),
            used_by: personText(fieldText(fields, "usedBy")),
            project: to(row.projectId, row),
            amount: row.amountMinor,
            cycle: cycle === null ? null : (CYCLES[cycle] ?? null),
            renews: day(row.dueAt),
            paid_with: subscriptionPaidWith,
            notes,
            private: yes(labelled(row)),
          },
          { currency: row.currency ?? home },
        );
        break;
      }
    }
  }
  for (const one of touches) {
    if (idOf.get(one.partyId) === undefined) {
      leave(
        "Contact logged with a client that stays behind",
        "Its client stays behind too.",
        one.id,
      );
      continue;
    }
    const touchId = part(
      "touches",
      {
        recordId: one.id,
        key: null,
        addedBy: who(one.byKind, one.byId),
        addedAt: one.createdAt,
        changedAt: one.removedAt ?? one.createdAt,
        closedAt: null,
      },
      {
        client: to(one.partyId),
        contact: to(one.personId),
        how: one.kind,
        at: moment(one.at),
        note: one.note || null,
        by: who(one.byKind, one.byId),
      },
      { reversed: one.removedAt !== null },
    );
    idOf.set(one.id, touchId);
  }
  if (whole) {
    type BankStatementRow = {
      readonly statementId: string;
      readonly attachmentId: string;
      readonly fileName: string;
      readonly status: string;
      readonly account: string | null;
      readonly reviewJson: string | null;
      readonly createdAt: number;
      readonly readAt: number | null;
      readonly appliedAt: number | null;
      readonly appliedBy: string | null;
      readonly undoneAt: number | null;
    };
    type BankEntryRow = {
      readonly statementId: string;
      readonly rowIndex: number;
      readonly bankRecordId: string;
      readonly action: string;
      readonly targetRecordId: string | null;
      readonly paymentId: string | null;
    };
    const statements = yield* sql<BankStatementRow>`SELECT
        statement_id AS "statementId", attachment_id AS "attachmentId", file_name AS "fileName",
        status, account, review_json AS "reviewJson", created_at AS "createdAt",
        read_at AS "readAt", applied_at AS "appliedAt", applied_by AS "appliedBy",
        undone_at AS "undoneAt"
      FROM avalon_bank_statements WHERE org_id = ${orgId} ORDER BY created_at, statement_id`;
    const entries = yield* sql<BankEntryRow>`SELECT
        statement_id AS "statementId", row_index AS "rowIndex", bank_record_id AS "bankRecordId",
        action, target_record_id AS "targetRecordId", payment_id AS "paymentId"
      FROM avalon_bank_statement_entries WHERE org_id = ${orgId}
      ORDER BY statement_id, row_index, seq`;
    const entriesByStmtRow = new Map<string, Array<BankEntryRow>>();
    for (const entry of entries) {
      const k = `${entry.statementId}\u0000${entry.rowIndex}`;
      const list = entriesByStmtRow.get(k) ?? [];
      list.push(entry);
      entriesByStmtRow.set(k, list);
    }
    const accountsByKey = new Map<string, string>();
    const ensureAccount = (input: {
      readonly name: string;
      readonly bank: string | null;
      readonly lastDigits: string | null;
      readonly type: "account" | "card";
      readonly currency: string;
      readonly opening: number;
      readonly openedOn: string;
      readonly from: Brought["from"];
    }) => {
      const dedup =
        input.lastDigits !== null && input.lastDigits !== ""
          ? `digits:${(input.bank ?? "").toLowerCase()}:${input.lastDigits}`
          : `name:${input.name.toLowerCase()}:${input.currency}`;
      const existing = accountsByKey.get(dedup);
      if (existing !== undefined) return existing;
      const accountId = part(
        "accounts",
        input.from,
        {
          name: input.name,
          bank: input.bank,
          last_digits: input.lastDigits,
          type: input.type,
          opening: input.opening,
          opened_on: input.openedOn,
        },
        { currency: input.currency },
      );
      accountsByKey.set(dedup, accountId);
      return accountId;
    };
    const sortFromAction = (action: string, category: string | null): string | null => {
      if (category !== null && BANK_SORTS.has(category)) return category;
      switch (action) {
        case "payment":
          return "payment received";
        case "tds":
          return "tax";
        case "expense_paid":
        case "expense_linked":
        case "expense_new":
          return "expense";
        case "transfer":
          return "transfer";
        default:
          return "other";
      }
    };
    const handledBankRecords = new Set<string>();
    for (const st of statements) {
      const review = st.reviewJson === null ? undefined : reviewOf(st.reviewJson);
      if (st.status !== "read" || review === undefined) {
        leave(
          "Bank statements not yet read",
          "Only statements that finished reading move into the Bank Space.",
          st.fileName,
        );
        continue;
      }
      const stmt = review.statement;
      const currency = stmt.currency || home;
      const validRows = stmt.rows.filter((r) => r.amountMinor > 0);
      for (const bad of stmt.rows)
        if (bad.amountMinor <= 0)
          leave("Bank lines with no amount", "A bank line must be more than nothing.", st.fileName);
      const dates = validRows.map((r) => r.date).toSorted();
      const createdDay = day(st.createdAt)!;
      const starts =
        stmt.from !== null && (dates[0] === undefined || stmt.from <= dates[0])
          ? stmt.from
          : (dates[0] ?? createdDay);
      const rawEnd =
        stmt.to !== null && (dates.at(-1) === undefined || stmt.to >= dates.at(-1)!)
          ? stmt.to
          : (dates.at(-1) ?? starts);
      const ends = rawEnd < starts ? starts : rawEnd;
      const opening = stmt.openingMinor ?? 0;
      const moved = validRows.reduce(
        (sum, r) => sum + (r.direction === "credit" ? r.amountMinor : -r.amountMinor),
        0,
      );
      const closing = stmt.closingMinor ?? opening + moved;
      const addsUp = closing - opening === moved;
      const stage =
        st.undoneAt !== null
          ? "undone"
          : st.appliedAt !== null && addsUp
            ? "confirmed"
            : "to_check";
      if (st.appliedAt !== null && st.undoneAt === null && !addsUp)
        leave(
          "Bank statements whose lines don't add up to their closing balance",
          "Brought in as To check so nothing is counted until checked.",
          st.fileName,
        );
      const stFrom: Brought["from"] = {
        recordId: st.statementId,
        key: null,
        addedBy: st.appliedBy,
        addedAt: st.createdAt,
        changedAt: st.undoneAt ?? st.appliedAt ?? st.readAt ?? st.createdAt,
        closedAt: st.appliedAt,
      };
      const accountName =
        st.account ??
        ([stmt.bank, stmt.account].filter(Boolean).join(" ").trim() || "Bank account");
      const accountId = ensureAccount({
        name: accountName,
        bank: stmt.bank,
        lastDigits: stmt.account,
        type: stmt.kind === "card" ? "card" : "account",
        currency,
        opening,
        openedOn: starts,
        from: stFrom,
      });
      const statementEngineId = fresh("statements");
      out.push({
        id: statementEngineId,
        kind: "statements",
        stage,
        currency,
        cells: {
          account: accountId,
          starts,
          ends,
          opening,
          closing,
          file: st.attachmentId,
          looks_after: st.appliedBy,
        },
        since: st.undoneAt ?? st.appliedAt ?? null,
        reversed: false,
        from: stFrom,
      });
      idOf.set(st.statementId, statementEngineId);
      for (const r of validRows) {
        const matchedEntries = entriesByStmtRow.get(`${st.statementId}\u0000${r.index}`) ?? [];
        const bankRecId = matchedEntries[0]?.bankRecordId;
        const bankRow = bankRecId === undefined ? undefined : byRecord.get(bankRecId);
        const lineFrom: Brought["from"] =
          bankRow !== undefined
            ? {
                recordId: bankRow.recordId,
                key: bankRow.key,
                addedBy: who(bankRow.createdByKind, bankRow.createdById),
                addedAt: bankRow.createdAt,
                changedAt: bankRow.updatedAt,
                closedAt: bankRow.closedAt,
              }
            : stFrom;
        const lineId = part(
          "bank_lines",
          lineFrom,
          {
            statement: statementEngineId,
            day: r.date,
            what: r.description || "Bank line",
            direction: r.direction === "credit" ? "in" : "out",
            amount: r.amountMinor,
            balance: r.balanceMinor,
            reference: r.reference,
          },
          { currency },
        );
        if (bankRecId !== undefined) {
          idOf.set(bankRecId, lineId);
          handledBankRecords.add(bankRecId);
        }
        const actionEntry = matchedEntries.find((e) => e.action !== "row");
        const isIgnored = bankRow?.state === "dropped" || actionEntry?.action === "ignore";
        const isExplained = bankRow?.state === "done" || (actionEntry !== undefined && !isIgnored);
        if (isIgnored || isExplained) {
          const moneyIn =
            actionEntry?.paymentId != null ? (paymentId.get(actionEntry.paymentId) ?? null) : null;
          const moneyOut =
            moneyIn !== null
              ? null
              : actionEntry?.paymentId != null
                ? (moneyOutByPayment.get(actionEntry.paymentId) ?? null)
                : actionEntry?.targetRecordId != null
                  ? (moneyOutByExpense.get(actionEntry.targetRecordId) ?? null)
                  : null;
          part("explanations", lineFrom, {
            line: lineId,
            how: isIgnored ? "ignored" : "explained",
            money_in: moneyIn,
            money_out: moneyOut,
            sort: isIgnored
              ? null
              : sortFromAction(actionEntry?.action ?? "other", bankRow?.category ?? null),
            note: bankRow !== undefined && bankRow.notes !== "" ? bankRow.notes : null,
            by: st.appliedBy ?? lineFrom.addedBy,
          });
        }
      }
    }
    const leftoverBank = bankRows.filter((row) => !handledBankRecords.has(row.recordId));
    const groups = Map.groupBy(leftoverBank, (row) => {
      const fields = parseFields(row.fieldsJson);
      return `${fieldText(fields, "account") ?? "Bank account"}\u0000${row.currency ?? home}`;
    });
    for (const [groupKey, groupRows] of groups) {
      const [accountName, currency] = groupKey.split("\u0000") as [string, string];
      const valid = groupRows.filter((row) => row.amountMinor !== null && row.amountMinor > 0);
      for (const bad of groupRows)
        if (bad.amountMinor === null || bad.amountMinor <= 0)
          leave("Bank lines with no amount", "A bank line must be more than nothing.", bad.key);
      if (valid.length === 0) continue;
      const lineDays = valid.map((row) => day(row.dateAt ?? row.createdAt)!).toSorted();
      const starts = lineDays[0]!;
      const ends = lineDays.at(-1)!;
      const firstRow = valid[0]!;
      const synthFrom: Brought["from"] = {
        recordId: `bank-group:${accountName}:${currency}`,
        key: null,
        addedBy: who(firstRow.createdByKind, firstRow.createdById),
        addedAt: firstRow.createdAt,
        changedAt: valid.at(-1)!.updatedAt,
        closedAt: null,
      };
      const accountId = ensureAccount({
        name: accountName,
        bank: null,
        lastDigits: null,
        type: "account",
        currency,
        opening: 0,
        openedOn: starts,
        from: synthFrom,
      });
      let net = 0;
      const prepared = valid.map((row) => {
        const fields = parseFields(row.fieldsJson);
        const dir = fieldText(fields, "direction") === "credit" ? "in" : "out";
        const amount = row.amountMinor!;
        net += dir === "in" ? amount : -amount;
        return { row, fields, dir, amount };
      });
      const statementEngineId = fresh("statements");
      out.push({
        id: statementEngineId,
        kind: "statements",
        stage: "confirmed",
        currency,
        cells: {
          account: accountId,
          starts,
          ends,
          opening: 0,
          closing: net,
          file: null,
          looks_after: synthFrom.addedBy,
        },
        since: null,
        reversed: false,
        from: synthFrom,
      });
      for (const { row, fields, dir, amount } of prepared) {
        const lineFrom: Brought["from"] = {
          recordId: row.recordId,
          key: row.key,
          addedBy: who(row.createdByKind, row.createdById),
          addedAt: row.createdAt,
          changedAt: row.updatedAt,
          closedAt: row.closedAt,
        };
        const lineId = part(
          "bank_lines",
          lineFrom,
          {
            statement: statementEngineId,
            day: day(row.dateAt ?? row.createdAt)!,
            what: row.title || "Bank line",
            direction: dir,
            amount,
            balance: minorOf(fields, "balance")?.minor ?? null,
            reference: fieldText(fields, "reference"),
          },
          { currency },
        );
        idOf.set(row.recordId, lineId);
        if (row.state === "done" || row.state === "dropped") {
          part("explanations", lineFrom, {
            line: lineId,
            how: row.state === "dropped" ? "ignored" : "explained",
            money_in: null,
            money_out: null,
            sort:
              row.state === "dropped"
                ? null
                : row.category !== null && BANK_SORTS.has(row.category)
                  ? row.category
                  : "other",
            note: row.notes === "" ? null : row.notes,
            by: lineFrom.addedBy,
          });
        }
      }
    }
  }
  const linked = new Set(["deals", "quotes"]);
  for (const link of links) {
    const row = byRecord.get(link.recordId);
    if (row === undefined) continue;
    const other = byRecord.get(link.target);
    if (
      link.kind === "record" &&
      linked.has(other?.registerId ?? "") &&
      linkTo(row.recordId, other!.registerId) === link.target &&
      ["work", "projects", "invoices"].includes(row.registerId)
    )
      continue;
    const taken =
      whole &&
      row.registerId === "work" &&
      (webLinksOf(row).includes(link) || relatedTo(row).includes(link));
    const words = link.label ?? "";
    if (taken && (words === "" || words === link.target)) continue;
    // These name a message or an agent's run by an id only the app reads; the kept rows hold them.
    if (whole && ["message", "worker", "memory"].includes(link.kind)) continue;
    const target = link.kind === "record" ? (keyOf.get(link.target) ?? link.target) : link.target;
    aside(
      row,
      `Links from a record to a ${link.kind === "record" ? "record of any kind" : link.kind.replace("_", " ")}`,
      "The language has no link to anything, or to a page outside, yet.",
      `Link: ${words === "" || words === target ? target : `${words}, ${target}`}`,
    );
  }
  if (!whole)
    for (const one of comments)
      leave("Comments", "The app keeps comments beside the record, by its old id.", one.key);
  if (kept.length > 0 && !whole)
    leave(
      "The history of each record",
      "Who added it and when came over; its list of changes stays readable in the old store.",
      `${kept.length} records`,
    );

  const ownSpaces: Array<Source> = [];
  const values = whole
    ? yield* sql<{
        recordId: string;
        day: string;
        value: string;
        personId: string | null;
        agentId: string | null;
        source: string | null;
        at: number;
      }>`SELECT record_id AS "recordId", as_of AS day, value, person_id AS "personId",
          agent_id AS "agentId", source, created_at AS at
        FROM avalon_number_values WHERE org_id = ${orgId} ORDER BY record_id, as_of, seq`
    : [];
  const kindOfId = (id: string) => id.slice(0, id.lastIndexOf(":"));
  const linkFound = (id: string) => {
    const found = idOf.get(id) ?? idOf.get(byKey.get(id)?.recordId ?? "");
    return found === undefined ? undefined : { id: found, kind: kindOfId(found) };
  };
  for (const [register, own] of ownRows) {
    const list = lists.get(register);
    const entries = own.rows.map((row): OwnEntry => {
      const fields = parseFields(row.fieldsJson);
      const given = new Map<string, Given>();
      const put = (key: string, one: Given | null) => {
        if (one !== null) given.set(key, one);
      };
      const link = (key: string, recordId: string | null) => {
        const found = to(recordId, row);
        if (found !== null) given.set(key, { is: "link", value: found, to: kindOfId(found) });
      };
      const date = (key: string, ms: number | null, allDay: number) => {
        const value = when(ms, allDay);
        if (value !== null) given.set(key, { is: allDay === 1 ? "day" : "moment", value });
      };
      const currency =
        row.currency ??
        Object.values(fields).find((one) => one !== undefined && isMoney(one))?.currency ??
        home;
      put("looks_after", { is: "person", value: who(row.ownerKind, row.ownerId)! });
      link("client", row.partyId);
      link("project", row.projectId);
      date("due", row.dueAt, row.dueAllDay);
      date("date", row.dateAt, row.dateAllDay);
      date("ends", more.get(row.recordId)?.endAt ?? null, row.dateAllDay);
      put("category", row.category === null ? null : { is: "text", value: row.category });
      put(
        "amount",
        row.amountMinor === null
          ? null
          : { is: "money", value: { minor: row.amountMinor, currency } as AvalonMoney },
      );
      put("notes", row.notes === "" ? null : { is: "long", value: row.notes });
      const waitingFor = who(row.waitingOnKind, row.waitingOnId);
      put("waiting_on", waitingFor === null ? null : { is: "person", value: waitingFor });
      put("repository", row.repo === null ? null : { is: "text", value: row.repo });
      put("marked_private", row.sensitive === 1 ? { is: "yesno", value: "yes" } : null);
      for (const [key, value] of Object.entries(fields)) {
        if (MARKS.has(key)) continue;
        const type = list?.fields.find((one) => one.key === key)?.type;
        if (isMoney(value) && value.currency !== currency)
          leave(
            `"${key}" in another currency than its entry`,
            "A record holds one currency.",
            row.key,
          );
        else given.set(`fields.${key}`, givenBy(value, type, linkFound));
      }
      const rule = repeatOf(row.repeatJson)?.rule;
      if (row.repeatJson !== null) {
        leave(
          `Repeats on "${list?.name ?? register}"`,
          "A Space made from your own list doesn't repeat yet; the note says how it did.",
          row.key,
        );
        tell(
          row.recordId,
          rule === undefined
            ? `Repeated: ${row.repeatJson}`
            : `Repeated every ${rule.every === "days" ? `${rule.days} days` : rule.every}`,
        );
      }
      const paid = payments.filter((one) => one.recordId === row.recordId);
      if (paid.length > 0)
        leave(
          `Payments on "${list?.name ?? register}"`,
          "Only invoices and expenses take payments here.",
          row.key,
        );
      return {
        id: idOf.get(row.recordId)!,
        title: row.title,
        state: row.state,
        currency,
        values: given,
        since: moved.get(row.recordId) ?? row.closedAt,
        from: { ...partOf(row), key: row.key, closedAt: row.closedAt },
        readings: values
          .filter((one) => one.recordId === row.recordId)
          .map((one) => ({
            day: one.day.slice(0, 10),
            value: one.value,
            source: one.source,
            from: {
              recordId: row.recordId,
              key: null,
              addedBy: one.personId ?? (one.agentId === null ? null : `agent:${one.agentId}`),
              addedAt: one.at,
              changedAt: one.at,
              closedAt: null,
            },
          })),
      };
    });
    const made = ownSpace(
      {
        kind: own.kind,
        name: list?.name ?? register,
        noun: list?.noun ?? "entry",
        states: list?.states ?? [],
        stateWords: list?.stateLabels ?? {},
        fieldWords: new Map([
          ...(list?.fields.map((one) => [`fields.${one.key}`, one.label] as const) ?? []),
          ...(list?.dueLabel === undefined ? [] : [["due", list.dueLabel] as const]),
          ...(list?.dateLabel === undefined ? [] : [["date", list.dateLabel] as const]),
        ]),
        entries,
      },
      fresh,
    );
    ownSpaces.push(made.source);
    out.push(...made.records);
  }
  const budgets = whole
    ? yield* sql<{
        id: string;
        category: string | null;
        projectId: string | null;
        currency: string;
        minor: number;
        byKind: string;
        byId: string | null;
        at: number;
      }>`SELECT budget_id AS id, category, project_id AS "projectId", currency,
          limit_minor AS minor, set_by_kind AS "byKind", set_by_id AS "byId", set_at AS at
        FROM avalon_money_budgets WHERE org_id = ${orgId} ORDER BY budget_id`
    : [];
  if (budgets.length > 0) {
    const kind = ownKind("budgets", takenKinds);
    const made = ownSpace(
      {
        kind,
        name: "Budgets",
        noun: "budget",
        states: ["open"],
        stateWords: { open: "In force" },
        fieldWords: new Map([["limit", "Most to spend in a month"]]),
        entries: budgets.map((one): OwnEntry => {
          const id = fresh(kind);
          idOf.set(one.id, id);
          const project = one.projectId === null ? null : (idOf.get(one.projectId) ?? null);
          if (one.projectId !== null && project === null)
            leave(
              "Budgets of a project that stays behind",
              "The budget came over without its project.",
              keyOf.get(one.projectId) ?? one.projectId,
            );
          return {
            id,
            title: [one.category, byRecord.get(one.projectId ?? "")?.title]
              .filter((part) => part != null)
              .join(", "),
            state: "open",
            currency: one.currency,
            values: new Map<string, Given>([
              ...(one.category === null
                ? []
                : [["category", { is: "text", value: one.category }] as const]),
              ...(project === null
                ? []
                : [["project", { is: "link", value: project, to: "projects" }] as const]),
              [
                "limit",
                { is: "money", value: { minor: one.minor, currency: one.currency } as AvalonMoney },
              ],
            ]),
            since: one.at,
            from: {
              recordId: one.id,
              key: null,
              addedBy: who(one.byKind, one.byId),
              addedAt: one.at,
              changedAt: one.at,
              closedAt: null,
            },
            readings: [],
          };
        }),
      },
      fresh,
    );
    ownSpaces.push(made.source);
    out.push(...made.records);
  }
  return {
    records: out,
    leftOut: [...left.values()].map((one) => ({ ...one, keys: [...one.keys].toSorted() })),
    idOf,
    told,
    ownSpaces,
    home,
    zone,
    ...(Object.keys(serialCounters).length === 0 ? {} : { serialCounters }),
    ...(bankRegisterId === null ? {} : { bankRegisterId }),
  } satisfies BroughtOver;
});
