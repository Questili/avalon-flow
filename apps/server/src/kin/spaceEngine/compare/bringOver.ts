import {
  KIN_CAMPAIGN_SOURCE,
  KinDocumentLine,
  type KinMoney,
  type KinOrgId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { entryInputs } from "../../gendocs/entryInputs.ts";
import { waitingSince } from "../../work/crm.ts";
import { homeCurrency } from "../../work/companyProfile.ts";
import { type FieldValues, fieldList, fieldText, isMoney, parseFields } from "../../work/lists.ts";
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
import { KIN_OWNER_LEVEL, seenBy } from "../../work/teamView.ts";
import type { Raw } from "../types.ts";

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
  /** An engine id by the id the record has today. */
  readonly idOf: ReadonlyMap<string, string>;
  readonly home: string;
  readonly zone: string;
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
const PAID_WITH = ["bank transfer", "upi", "card", "cash", "cheque", "other"];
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
  receipts: ["number", "towards", "mode", "reference", "invoice", "payment", "file"],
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
const minorOf = (fields: FieldValues, key: string): KinMoney | null => {
  const value = fields[key];
  return value !== undefined && isMoney(value) ? value : null;
};
const decodeLines = Schema.decodeUnknownOption(Schema.Array(KinDocumentLine));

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
const linesOf = Effect.fn("SpaceBringOver.lines")(function* (orgId: KinOrgId, row: RecordRow) {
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
export const bringOver = Effect.fn("SpaceEngine.bringOver")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* ownerZone(orgId);
  const home = yield* homeCurrency(orgId);
  const rows = yield* sql<RecordRow>`${selectRecords(sql)}
    WHERE r.org_id = ${orgId} AND ${seenBy(sql, KIN_OWNER_LEVEL)}
    ORDER BY r.created_at, r.record_id`;
  const payments = yield* sql<Payment>`SELECT p.payment_id AS id, p.record_id AS "recordId",
      p.amount_minor AS minor, p.currency, p.paid_on AS "paidOn", p.note,
      p.origin_key AS "originKey", p.created_at AS "createdAt", p.created_by_kind AS "byKind",
      p.created_by_id AS "byId", p.voided_at AS "voidedAt", p.withheld,
      p.received_minor AS "receivedMinor", p.received_currency AS "receivedCurrency", p.rate
    FROM kin_record_payments p WHERE p.org_id = ${orgId} ORDER BY p.created_at, p.payment_id`;
  const touches = yield* sql<Touch>`SELECT t.touch_id AS id, t.party_id AS "partyId", t.at, t.kind,
      t.person_id AS "personId", t.note, t.logged_by_kind AS "byKind", t.logged_by_id AS "byId",
      t.created_at AS "createdAt", t.removed_at AS "removedAt"
    FROM kin_client_touches t WHERE t.org_id = ${orgId} ORDER BY t.created_at, t.touch_id`;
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
    (yield* sql<{ id: string }>`SELECT register_id AS id FROM kin_registers
      WHERE org_id = ${orgId} AND built_in = 0
        AND json_extract(definition_json, '$.sensitive') = 1 ORDER BY register_id`).map(
      (one) => one.id,
    ),
  );
  const links = yield* sql<{ recordId: string; kind: string; target: string }>`SELECT
      l.record_id AS "recordId", l.kind, l.target FROM kin_record_links l
    WHERE l.org_id = ${orgId} ORDER BY l.created_at, l.record_id, l.kind, l.target`;
  const waits = new Map(
    (yield* sql<{ id: string; since: number }>`SELECT r.record_id AS id,
        ${waitingSince(sql, "r")} AS since
      FROM kin_records r WHERE r.org_id = ${orgId} AND r.state = 'waiting'
        AND ${seenBy(sql, KIN_OWNER_LEVEL)} ORDER BY r.record_id`).map((one) => [
      one.id,
      one.since,
    ]),
  );
  const comments = yield* sql<{ key: string }>`SELECT r.key FROM kin_record_comments c
    JOIN kin_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
    WHERE c.org_id = ${orgId} AND c.removed_at IS NULL ORDER BY r.key`;

  const out: Array<Brought> = [];
  const leave = (what: string, why: string, key: string) => {
    const at = `${what}\n${why}`;
    const one = left.get(at) ?? { what, why, count: 0, keys: new Set<string>() };
    one.count += 1;
    one.keys.add(key);
    left.set(at, one);
  };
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
  for (const row of rows) {
    const kind = KIND[row.registerId];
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
  const to = (recordId: string | null | undefined): string | null =>
    recordId == null ? null : (idOf.get(recordId) ?? null);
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
      since: waits.get(row.recordId) ?? null,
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
  const campaignOf = (source: string | null) =>
    source?.startsWith(KIN_CAMPAIGN_SOURCE) === true
      ? byKey.get(source.slice(KIN_CAMPAIGN_SOURCE.length))?.recordId
      : undefined;
  const sameCurrency = (row: RecordRow, name: string, money: KinMoney | null, currency: string) => {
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
          client: to(row.partyId),
          project: to(row.projectId),
          amount: row.amountMinor,
          arrived:
            currency === home
              ? row.amountMinor
              : paid?.receivedCurrency === home
                ? paid.receivedMinor
                : null,
          paid_on: paid?.paidOn ?? day(row.dateAt ?? row.createdAt),
          towards: fieldText(fields, "towards"),
          mode: fieldText(fields, "mode"),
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
      if (!["receipts", "expenses"].includes(row.registerId))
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
    const how = one.withheld === 1 ? "tax withheld" : advance ? "from advance" : "cash";
    const foreign = one.receivedCurrency !== null && one.receivedCurrency !== home;
    if (foreign)
      leave(
        "Bank amounts in a third currency",
        "The bank amount is held in home money; the payment came over with it in its note.",
        row.key,
      );
    const arrived =
      how !== "cash"
        ? null
        : one.currency === home
          ? one.minor
          : foreign
            ? null
            : one.receivedMinor;
    paymentId.set(
      one.id,
      part(
        "payments",
        {
          recordId: one.id,
          key: null,
          addedBy: who(one.byKind, one.byId),
          addedAt: one.createdAt,
          changedAt: one.voidedAt ?? one.createdAt,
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
      ),
    );
  }

  for (const row of kept) {
    const fields = parseFields(row.fieldsJson);
    const owner = who(row.ownerKind, row.ownerId);
    const notes = row.notes === "" ? null : row.notes;
    for (const key of Object.keys(fields))
      if (!READ[row.registerId]!.includes(key))
        leave(
          `"${key}" on ${KIND[row.registerId]}`,
          "The starter Space has no field for it.",
          row.key,
        );
    if (row.registerId !== "work" && row.dueAt !== null && row.dueAllDay === 0)
      leave("The time of a due day", "Only tasks keep a time here; the day came over.", row.key);
    if (row.handedBackId !== null)
      leave("Who handed a task back", "The app keeps hand-overs, not the record.", row.key);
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
          client: to(row.partyId),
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
            client: to(row.partyId),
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
          project: to(row.projectId),
          due: day(row.dueAt),
          looks_after: owner,
          notes,
        });
        if (row.sensitive === 1)
          leave("A private mark on a milestone", "Milestones follow their project here.", row.key);
        break;
      case "work": {
        const mistake = fieldText(fields, "mistaken") === "yes";
        const project = row.projectId === null ? undefined : byRecord.get(row.projectId);
        const milestone = fieldText(fields, "milestone");
        const every = repeats(row, true);
        if (every === undefined)
          leave("Repeats every few days", "The choices are a week, two weeks or longer.", row.key);
        if (row.dateAt !== null && row.category !== "meeting")
          leave("A task's own date", "The starter Space has no field for it.", row.key);
        add(row, mistake ? "mistake" : row.state === "dropped" ? "dropped" : row.state, {
          what: row.title,
          type: row.category === "obligation" ? "promise" : (row.category ?? "task"),
          side: row.side,
          owner,
          asked_by: row.createdByKind === "person" ? row.createdById : null,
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
          client: to(row.partyId ?? project?.partyId),
          project: to(row.projectId),
          milestone: milestone === null ? null : to(byKey.get(milestone)?.recordId),
          deal: to(linkTo(row.recordId, "deals")),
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
            client: to(row.partyId),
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
        if (every === undefined)
          leave("Repeats every few days", "The choices are a month, quarter or year.", row.key);
        const shared = {
          number: fieldText(fields, "number"),
          what: row.title,
          client: to(row.partyId),
          project: to(row.projectId),
          ...billTo(fields),
          typed_total: row.amountMinor,
          typed_tax: sameCurrency(row, "Tax", minorOf(fields, "tax"), currency),
          tax_percent: rate ?? 0,
          looks_after: owner,
          file: fieldText(fields, "file"),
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
        add(
          row,
          row.state === "open" ? "draft" : row.state === "dropped" ? "void" : "issued",
          {
            number: fieldText(fields, "number"),
            invoice: to(invoice?.recordId),
            amount: row.amountMinor,
            reason: fieldText(fields, "reason"),
            issued: row.state === "open" ? null : day(row.dateAt),
            file: fieldText(fields, "file"),
          },
          { currency: row.currency ?? home },
        );
        break;
      }
      case "receipts": {
        const advance = advanceOf.get(row.recordId) ?? null;
        const payment = paymentId.get(fieldText(fields, "payment") ?? "") ?? null;
        add(row, row.state === "open" ? "draft" : row.state === "dropped" ? "void" : "issued", {
          number: fieldText(fields, "number"),
          payment: advance === null ? payment : null,
          advance,
          dated: day(row.dateAt),
          file: fieldText(fields, "file"),
        });
        break;
      }
      case "expenses": {
        const currency = row.currency ?? home;
        const funding = fundingOf(fields);
        const partner =
          funding.by === "company" ? null : (funding.personId ?? funding.unmatched ?? "unknown");
        const said = fieldText(fields, "paidWith");
        const paidWith = said === "bank" ? "bank transfer" : said;
        const imported = fieldText(fields, "paidPersonallyBy");
        if (paidWith !== null && !PAID_WITH.includes(paidWith))
          leave(`Paid with "${paidWith}"`, "Not one of the starter Space's choices.", row.key);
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
        if (every === undefined)
          leave("Repeats every few days", "The choices are a month, quarter or year.", row.key);
        add(
          row,
          row.state === "dropped" ? "void" : "open",
          {
            what: row.title,
            vendor: fieldText(fields, "vendor"),
            supplier: to(row.partyId),
            category: row.category,
            project: to(row.projectId),
            amount: row.amountMinor,
            tax: sameCurrency(row, "Tax", minorOf(fields, "tax"), currency),
            bought: day(row.dateAt),
            due: day(row.dueAt),
            paid_with: paidWith !== null && PAID_WITH.includes(paidWith) ? paidWith : null,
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
        const pay = (minor: number, paidOn: string, from: Brought["from"], reversed: boolean) =>
          part(
            "money_out",
            from,
            {
              expense: idOf.get(row.recordId)!,
              how: partner === null ? "company paid" : "paid back",
              amount: minor,
              left_bank: currency === home ? minor : null,
              paid_on: paidOn,
              proof: null,
            },
            { currency, reversed },
          );
        for (const one of paid)
          pay(
            one.minor,
            one.paidOn,
            { ...partOf(row), recordId: one.id, addedAt: one.createdAt },
            one.voidedAt !== null,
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
          leave(`Subscriptions billed "${cycle}"`, "Not one of the starter's choices.", row.key);
        add(
          row,
          row.state === "dropped" || row.state === "done" ? "cancelled" : "active",
          {
            what: row.title,
            vendor: fieldText(fields, "vendor"),
            used_for: fieldText(fields, "usedFor"),
            used_by: personText(fieldText(fields, "usedBy")),
            project: to(row.projectId),
            amount: row.amountMinor,
            cycle: cycle === null ? null : (CYCLES[cycle] ?? null),
            renews: day(row.dueAt),
            paid_with: fieldText(fields, "paidWith"),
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
    part(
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
  }
  const linked = new Set(["deals", "quotes"]);
  for (const link of links) {
    const row = byRecord.get(link.recordId);
    if (row === undefined) continue;
    if (link.kind === "record" && linked.has(byRecord.get(link.target)?.registerId ?? "")) continue;
    leave(
      `Links from a record to a ${link.kind === "record" ? "record of any kind" : link.kind.replace("_", " ")}`,
      "The language has no link to anything, or to a page outside, yet.",
      row.key,
    );
  }
  for (const one of comments)
    leave("Comments", "The app keeps comments beside the record, by its old id.", one.key);
  if (kept.length > 0)
    leave(
      "The history of each record",
      "Who added it and when came over; its list of changes stays readable in the old store.",
      `${kept.length} records`,
    );
  return {
    records: out,
    leftOut: [...left.values()].map((one) => ({ ...one, keys: [...one.keys].toSorted() })),
    idOf,
    home,
    zone,
  } satisfies BroughtOver;
});
