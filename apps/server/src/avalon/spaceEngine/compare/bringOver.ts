import {
  AVALON_CAMPAIGN_SOURCE,
  AVALON_SCOPE_COMPANY,
  AvalonDocumentLine,
  AvalonFieldValue,
  type AvalonMoney,
  type AvalonOrgId,
  avalonBankDirection,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { entryInputs } from "../movein/old/entryInputs.ts";
import { waitingSince } from "../movein/old/crm.ts";
import { seriesOf } from "../movein/old/numbering.testkit.ts";
import { companyMoney, homeCurrency } from "../../work/companyProfile.ts";
import { stagesOf } from "../movein/old/dealStages.ts";
import { companyFacts } from "../service/companyFacts.ts";
import {
  type FieldValue,
  type FieldValues,
  fieldList,
  fieldText,
  isMoney,
} from "../movein/old/lists.ts";
import { allLists, listDef, numberingOf, PRESETS } from "../movein/old/registers.ts";
import { dayIn, parseAmount } from "../../work/money.ts";
import { closingOf } from "../movein/old/moneyAnswers.ts";
import { chargedAtBank } from "../movein/old/moneyViews.ts";
import { playbookClientValues } from "../../work/playbooks.ts";
import { projectNoteOf } from "../movein/old/recordComments.ts";
import {
  ownerZone,
  type RecordRow,
  repeatOf,
  selectRecords,
  stepsOf,
  termsDays,
} from "../movein/old/recordRows.ts";
import { fundingOf } from "../movein/old/reimbursement.ts";
import {
  type AccountRead,
  chronologicalRows,
  openingOf,
  sameAccounts,
} from "../movein/old/bankAccounts.ts";
import { knownRows, last4 } from "../movein/old/bankList.ts";
import { reviewOf } from "../movein/old/statementReview.ts";
import type { Statement } from "../../work/statements/statementTable.ts";
import { AVALON_OWNER_LEVEL, seenBy, teamLists } from "../movein/old/teamView.ts";
import { STARTERS, starterSources } from "../starters/starters.ts";
import { readText } from "../textShapes.ts";
import type { Raw, Source } from "../types.ts";
import { openFit } from "./fit.ts";
import { taxedAs } from "./taxed.ts";
import { type LeftOut, leftovers, type Topic } from "./left.ts";
import type { Opened } from "./members.ts";
import { stageNow } from "./stages.ts";
import {
  capital,
  exact,
  type Given,
  givenBy,
  moneyWords,
  nameFrom,
  type OwnEntry,
  ownKind,
  ownSpace,
  TAKEN,
} from "./ownLists.ts";

/** A record of today as the engine will hold it, with what it was before. */
export type Brought = {
  readonly id: string;
  readonly kind: string;
  readonly stage: string | null;
  readonly currency: string | null;
  readonly cells: Readonly<Record<string, Raw>>;
  /** When it reached its stage, where today's change log says so. */
  readonly since: number | null;
  /** The stage before this one, which undoing its last step goes back to. */
  readonly before: string | null;
  /** The day of the month a repeating one keeps, whatever the month's length. */
  readonly anchorDay: number | null;
  /** The next one of its row was made already, so finishing it again makes no second. */
  readonly repeated: boolean;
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
export type BroughtOver = {
  readonly records: ReadonlyArray<Brought>;
  readonly leftOut: ReadonlyArray<LeftOut>;
  /** An engine id by the id the record, payment, touch or statement has today. */
  readonly idOf: ReadonlyMap<string, string>;
  /** The starter Spaces made to fit this company, then one for each of its own lists. */
  readonly sources: ReadonlyArray<Source>;
  /** The Spaces made from the company's own lists. */
  readonly ownSpaces: ReadonlyArray<string>;
  /** Those of them whose list was archived: they come over paused. */
  readonly paused: ReadonlyArray<string>;
  readonly home: string;
  readonly zone: string;
  /** The last number given in each series, by the name the engine counts it under. */
  readonly serialCounters: Readonly<Record<string, number>>;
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
const PAID_WITH = ["bank transfer", "payment app", "card", "cash", "cheque", "other"];
/** What the old app called a filing, in the starters' words; another keeps its own. */
const filingSort = (said: string): string =>
  ({ gst: "sales tax", tds: "tax withheld" })[said.toLowerCase()] ?? said;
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
const BANK_READ = new Set(["account", "direction", "balance", "reference"]);
const TWICE = "This line is in another statement too, and counts there.";
const OPEN_DEALS = new Set(["new", "in_talks", "proposal", "deciding"]);
const dealStage = (id: string) => nameFrom(id, TAKEN);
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
  goals: ["measure", "target", "current", "unit", "startsOn"],
  numbers: ["unit", "source", "direction", "above", "below", "every", "spec"],
  dates: ["form", "period"],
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
/** The fields of the app's own lists that hold a list or an amount; every other holds text. */
const LISTED = new Set("attendees alsoOn tags emails phones repos members concerns".split(" "));
const PRICED: Record<string, ReadonlySet<string>> = {
  projects: new Set(["value", "hourlyRate", "hourlyCap", "agreedTotal"]),
  deals: new Set(["value"]),
  invoices: new Set(["tax"]),
  quotes: new Set(["tax"]),
  expenses: new Set(["tax"]),
  goals: new Set(["target"]),
};
/** The app's own marks on an entry, which say nothing to a person; the move keeps them as they were. */
const MARKS = new Set(["untold", "fromHash"]);
/** Columns a list's records keep in a field; a value in any other gets a field of its own. */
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
  goals: ["due"],
  numbers: [],
  dates: ["due", "category", "repeat"],
};
/** The lists whose entries can be marked for owners only, and are. */
const PRIVATE = new Set(
  "work clients contacts projects milestones deals invoices quotes credit_notes receipts expenses subscriptions dates".split(
    " ",
  ),
);
const COUNTS: Record<string, string> = {
  revenue_received: "revenue received",
  clients_won: "new clients",
  tasks_done: "tasks done",
  manual: "typed by hand",
};
const LINKED: Record<string, string> = {
  blocks: "blocks",
  source: "came from",
  evidence: "proof",
  attempt: "proof",
};
/** The doc holds the link from now on, and it can only say the two go together. */
const LINKED_DOC: Record<string, string> = { ...LINKED, parent: "part of" };
const AMOUNTS = new Set([
  "invoices",
  "quotes",
  "credit_notes",
  "receipts",
  "expenses",
  "subscriptions",
  "dates",
]);
/** Lists whose entries are read whole by whoever opens them; elsewhere only the owners read the rest. */
const READ_WHOLE = new Set(
  "invoices quotes credit_notes receipts expenses subscriptions dates".split(" "),
);
const extraSight = (
  register: string,
  listed: { readonly type: string; readonly sensitive: boolean } | undefined,
): "owners" | "readers" =>
  READ_WHOLE.has(register) &&
  (register !== "dates" || (listed?.sensitive !== true && listed?.type !== "money"))
    ? "readers"
    : "owners";
const kindOfId = (id: string) => id.slice(0, id.lastIndexOf(":"));
const snake = (text: string) => text.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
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
/** Everything an old payment said, in one line. */
const paymentWords = (one: Payment) =>
  [
    `${moneyWords({ minor: one.minor, currency: one.currency } as AvalonMoney)} on ${one.paidOn}`,
    ...(one.receivedCurrency === null
      ? []
      : [
          `${moneyWords({ minor: one.receivedMinor ?? 0, currency: one.receivedCurrency } as AvalonMoney)} reached the bank`,
        ]),
    ...(one.rate === null ? [] : [`at ${one.rate}`]),
    ...(one.withheld === 1 ? ["tax held back"] : []),
    ...(one.voidedAt === null ? [] : ["taken back"]),
    ...(one.note === "" ? [] : [one.note]),
  ].join(", ");
const isValue = Schema.is(AvalonFieldValue);
const decodeObject = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
/** Anything at all as words, for a value that isn't what its field holds. */
const inWords = (value: unknown): string =>
  typeof value === "string"
    ? value
    : !isValue(value)
      ? encodeJson(value)
      : Array.isArray(value)
        ? value.join(", ")
        : moneyWords(value as AvalonMoney);
/** Fields that hold one file, which a bill that was read left as a list of one. */
const ONE_FILE: ReadonlySet<string> = new Set(["receipt", "file"]);
const onlyOne = (value: unknown): unknown =>
  Array.isArray(value) && value.length === 1 && typeof value[0] === "string" ? value[0] : value;
const isTexts = (value: unknown): value is ReadonlyArray<string> =>
  Array.isArray(value) && value.every((one) => typeof one === "string");
/** Whether a value is what the app reads under this name: text, a list or an amount. */
const fits = (register: string, key: string, value: unknown): value is FieldValue => {
  if (!isValue(value)) return false;
  if (READ[register]?.includes(key) !== true || (register === "goals" && key === "target"))
    return (
      typeof value === "string" || READ[register]?.includes(key) !== true || !Array.isArray(value)
    );
  if (LISTED.has(key)) return Array.isArray(value);
  if (PRICED[register]?.has(key) === true) return isMoney(value);
  return typeof value === "string";
};
/** Every list's entries can hold steps; the app itself reads only a task's. */
const stepsIn = ({ stepsJson }: RecordRow) => stepsOf({ registerId: "work", stepsJson });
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

const textOf = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null;
/** What somebody gave the last page of an invoice or quote: its lines, its rate and its words. */
const pageOf = Effect.fn("SpaceBringOver.page")(function* (orgId: AvalonOrgId, row: RecordRow) {
  const given = yield* entryInputs(orgId, row.key, { includeTypedDraft: true });
  const said = (Array.isArray(given.lines) ? given.lines : []).map((line: unknown) =>
    typeof line === "object" && line !== null
      ? {
          quantity: "1",
          sac: null,
          ...Object.fromEntries(
            Object.entries(line).flatMap(([name, cell]) =>
              name === "quantity" && cell == null
                ? []
                : [[name, typeof cell === "number" ? String(cell) : cell]],
            ),
          ),
        }
      : line,
  );
  const rate = typeof given.gstRate === "number" ? String(given.gstRate) : given.gstRate;
  const lines = Option.getOrUndefined(decodeLines(said));
  return {
    given: said.length > 0,
    lines: lines ?? [],
    percent: typeof rate === "string" && /^\d{1,3}(\.\d+)?$/.test(rate) ? Number(rate) : null,
    underUndertaking: given.exportUnderLut !== false,
    message: textOf(given.notes),
    address: textOf(given.billTo),
  };
});

/**
 * One company's clients, contacts, projects, tasks, deals and money as engine records. It only
 * reads. What it can't carry is in `leftOut` with the reason and how many, never dropped quietly.
 */
export const bringOver = Effect.fn("SpaceEngine.bringOver")(function* (
  orgId: AvalonOrgId,
  /** What each member can open today. */
  opened: ReadonlyMap<string, Opened>,
) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* ownerZone(orgId);
  const home = yield* homeCurrency(orgId);
  const [bankReg] = yield* sql<{ id: string }>`SELECT register_id AS id FROM avalon_registers
    WHERE org_id = ${orgId} AND built_in = 0
      AND (bank_register = 1 OR register_id = 'bank_transactions')
    ORDER BY bank_register DESC LIMIT 1`;
  const bankRegisterId = bankReg?.id ?? null;
  /** An entry's own fields, each that is what the app reads under its name, and the rest as they are. */
  const parted = new Map<
    string,
    { readonly fields: FieldValues; readonly odd: ReadonlyArray<readonly [string, unknown]> }
  >();
  const partsOf = (row: RecordRow) => {
    const known = parted.get(row.recordId);
    if (known !== undefined) return known;
    const all = Object.entries(Option.getOrElse(decodeObject(row.fieldsJson), () => ({}))).map(
      ([key, value]) => [key, ONE_FILE.has(key) ? onlyOne(value) : value] as const,
    );
    const good = ([key, value]: readonly [string, unknown]) =>
      fits(row.registerId === bankRegisterId ? "bank" : row.registerId, key, value);
    const made = {
      fields: Object.fromEntries(all.filter(good)) as FieldValues,
      odd: all.filter((one) => one[1] !== null && !good(one)),
    };
    parted.set(row.recordId, made);
    return made;
  };
  const fieldsOf = (row: RecordRow | undefined): FieldValues =>
    row === undefined ? {} : partsOf(row).fields;
  const rows = yield* sql<RecordRow>`${selectRecords(sql)}
    WHERE r.org_id = ${orgId} AND ${seenBy(sql, AVALON_OWNER_LEVEL)}
    ORDER BY r.created_at, r.record_id`;
  const more = new Map(
    (yield* sql<{
      id: string;
      endAt: number | null;
      askedBy: string | null;
      scope: string | null;
      cameFrom: number;
    }>`SELECT r.record_id AS id, r.end_at AS "endAt", r.asked_by_person_id AS "askedBy",
        r.scope_id AS scope,
        COALESCE(r.source_chat_id, r.source_message_id, r.assigned_at, r.assigned_by_agent_id)
            IS NOT NULL
          OR (r.register_id <> 'work' AND COALESCE(r.asked_by_person_id, r.assigned_by_person_id)
            IS NOT NULL)
          OR (r.created_by_kind = 'person' AND r.asked_by_person_id <> r.created_by_id)
          OR EXISTS (SELECT 1 FROM avalon_issued_numbers n
            WHERE n.org_id = r.org_id AND n.record_id = r.record_id)
          OR EXISTS (SELECT 1 FROM avalon_record_links l WHERE l.org_id = r.org_id
            AND l.record_id = r.record_id AND l.chat_id IS NOT NULL)
          OR EXISTS (SELECT 1 FROM avalon_record_changes c
            WHERE c.org_id = r.org_id AND c.record_id = r.record_id AND COALESCE(c.wakeup_id,
              c.chat_id, c.asked_by_person_id, c.coding_agent_key) IS NOT NULL) AS "cameFrom"
      FROM avalon_records r WHERE r.org_id = ${orgId}`).map((one) => [one.id, one]),
  );
  // Every stage it went through and when, oldest first; a deal's open stage is a field of its own.
  const changes = Map.groupBy(
    yield* sql<{
      id: string;
      seq: number;
      at: number;
      field: string;
      was: string | null;
      became: string | null;
    }>`SELECT c.record_id AS id, c.seq, c.at, json_extract(f.value, '$.field') AS field,
        json_extract(f.value, '$.from') AS was, json_extract(f.value, '$.to') AS became
      FROM avalon_record_changes c, json_each(c.fields_json) f
      WHERE c.org_id = ${orgId} AND json_extract(f.value, '$.field') IN ('state', 'stage')
      ORDER BY c.seq`,
    (one) => one.id,
  );
  const stepsBefore = (row: RecordRow, kind: string) => {
    const all = changes.get(row.recordId) ?? [];
    const first = (field: string) => all.find((one) => one.field === field);
    let state = first("state")?.was ?? first("state")?.became ?? row.state;
    let open = dealStage(
      first("stage")?.was ?? first("stage")?.became ?? fieldText(fieldsOf(row), "stage") ?? "new",
    );
    const steps = [{ stage: stageNow(kind, state, open), at: row.createdAt }];
    for (const some of Map.groupBy(all, (one) => one.seq).values()) {
      for (const one of some)
        if (one.field === "state") state = one.became ?? state;
        else open = one.became === null ? open : dealStage(one.became);
      const stage = stageNow(kind, state, open);
      if (stage !== steps.at(-1)!.stage) steps.push({ stage, at: some[0]!.at });
    }
    return steps;
  };
  const moved = new Map([...changes].map(([id, all]) => [id, all.at(-1)!.at]));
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
  const issuedNumbers = new Map(
    (yield* sql<{
      recordId: string;
      number: string;
      seq: number;
      registerId: string;
      taxByCustomer: number | null;
    }>`SELECT record_id AS "recordId", number, seq, register_id AS "registerId",
        tax_by_customer AS "taxByCustomer"
      FROM avalon_issued_numbers WHERE org_id = ${orgId}`).map((one) => [one.recordId, one]),
  );
  const numberSeries = yield* sql<{ registerId: string; series: string; lastSeq: number }>`SELECT
      register_id AS "registerId", series, last_seq AS "lastSeq"
    FROM avalon_number_series WHERE org_id = ${orgId} ORDER BY register_id, series`;
  /** Every page made of an entry, newest last: the one that was sent, and the drafts before it. */
  const pagesOf = Map.groupBy(
    yield* sql<{ entryId: string; file: string; sent: number }>`SELECT
        j.entry_record_id AS "entryId", v.file_attachment_id AS file,
        MAX(j.number IS NOT NULL) AS sent
      FROM avalon_doc_jobs j, json_each(j.outcome_json, '$.documents') d
      JOIN avalon_doc_versions v ON v.org_id = j.org_id AND v.record_id = d.value ->> '$.recordId'
        AND v.version = d.value ->> '$.version'
      WHERE j.org_id = ${orgId} AND j.entry_record_id IS NOT NULL
        AND v.file_attachment_id IS NOT NULL
      GROUP BY j.entry_record_id, v.file_attachment_id
      ORDER BY MIN(v.created_at), v.record_id, v.version`,
    (one) => one.entryId,
  );
  const lastTax = new Map(
    (yield* sql<{ id: string; total: number; tax: number; currency: string }>`SELECT
        entry_record_id AS id, total_minor AS total, tax_minor AS tax, currency
      FROM avalon_doc_job_figures WHERE org_id = ${orgId} ORDER BY rendered_at, worker_id`).map(
      (one) => [one.id, one],
    ),
  );
  const docNames = new Map(
    (yield* sql<{ id: string; name: string }>`SELECT record_id AS id,
        COALESCE(NULLIF(trim(title), ''), key) AS name
      FROM avalon_docs WHERE org_id = ${orgId}`).map((one) => [one.id, one.name]),
  );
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
  const paymentsOn = Map.groupBy(payments, (one) => one.recordId);
  const paymentBy = new Map(payments.map((one) => [one.id, one]));
  const fit = openFit(starterSources());
  const checkIn = yield* playbookClientValues(orgId, "client_checkin_days");
  if (checkIn.value !== 14)
    fit.value(
      "clients",
      "gone_quiet",
      "blank(check_in_days), 14,",
      `blank(check_in_days), ${checkIn.value},`,
    );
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
    relation: string;
    label: string | null;
  }>`SELECT l.record_id AS "recordId", l.kind, l.target, l.relation, l.label
    FROM avalon_record_links l
    WHERE l.org_id = ${orgId} ORDER BY l.created_at, l.record_id, l.kind, l.target`;
  const linksOn = Map.groupBy(links, (one) => one.recordId);
  const waits = new Map(
    (yield* sql<{ id: string; since: number }>`SELECT r.record_id AS id,
        ${waitingSince(sql, "r")} AS since
      FROM avalon_records r WHERE r.org_id = ${orgId} AND r.state = 'waiting'
        AND ${seenBy(sql, AVALON_OWNER_LEVEL)} ORDER BY r.record_id`).map((one) => [
      one.id,
      one.since,
    ]),
  );
  const out: Array<Brought> = [];
  const nameOf = (row: Pick<RecordRow, "title" | "key">) =>
    row.title.trim() === "" ? row.key : `${row.title.trim()} (${row.key})`;
  const left = leftovers();
  const leave = (
    topic: Topic,
    about: RecordRow | { readonly id: string; readonly name: string },
    more = "",
  ) =>
    "recordId" in about
      ? left.leave(topic, about.recordId, `${nameOf(about)}${more}`)
      : left.leave(topic, about.id, about.name);
  const lists = yield* allLists(orgId);
  const next = new Map<string, number>();
  const fresh = (kind: string) => {
    const n = (next.get(kind) ?? 0) + 1;
    next.set(kind, n);
    return `${kind}:${n}`;
  };

  const teamOpen = yield* teamLists(orgId);
  const paused: Array<string> = [];
  const webNames = new Map<RecordRow, ReadonlyArray<string>>();
  const ownLinks = new Map<string, ReadonlyArray<string>>();
  const linkedOnce = new Set<string>();
  /** A bank line and what it was matched to. The match says it, so a link beside it says nothing. */
  const matchedInBank = new Set<string>();
  const dealStages = new Set(OPEN_DEALS);
  for (const one of (yield* stagesOf(orgId)).stages) {
    const id = dealStage(one.id);
    fit.stage("deals", id, one.name, dealStages, "deal_keeper");
    dealStages.add(id);
  }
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
    dates: "dates",
  };
  /** Which of its Space's lists an entry goes to. A goal with no target is a number to watch. */
  const listOf = (row: RecordRow) =>
    row.registerId !== "goals"
      ? row.registerId
      : fieldsOf(row).target === undefined
        ? "numbers"
        : "goals";
  const kindOf = (row: RecordRow): string | undefined =>
    row.registerId === "goals" ? listOf(row) : KIND[row.registerId];
  const idOf = new Map<string, string>();
  const byKey = new Map<string, RecordRow>();
  const byRecord = new Map<string, RecordRow>();
  const kept: Array<RecordRow> = [];
  const bankRows: Array<RecordRow> = [];
  const ownRows = new Map<string, { readonly kind: string; readonly rows: Array<RecordRow> }>();
  const takenKinds = new Set([...fit.kinds, "company", ...STARTERS]);
  for (const [register, list] of lists) {
    if (list.builtIn !== null || KIND[register] !== undefined || register === bankRegisterId)
      continue;
    const kind = ownKind(register, takenKinds);
    takenKinds.add(kind);
    ownRows.set(register, { kind, rows: [] });
  }
  // Whoever kept a deal kept who it is with, though nobody tapped Keep on the client itself.
  const keptWith = new Set<string>();
  const above = (row: RecordRow) => [row.partyId, row.projectId].filter((id) => id !== null);
  const rowOf = new Map(rows.map((row) => [row.recordId, row]));
  const naming = rows.filter((row) => row.confirmed === 1);
  while (naming.length > 0)
    for (const id of above(naming.pop()!)) {
      const row = rowOf.get(id);
      if (row?.confirmed !== 0 || keptWith.has(id)) continue;
      keptWith.add(id);
      naming.push(row);
    }
  for (const row of rows) {
    if (keptWith.has(row.recordId)) leave("suggestions_named", row);
    else if (row.confirmed === 0 && row.registerId !== "work") {
      leave(row.state === "dropped" ? "suggestions_dropped" : "suggestions", row);
      continue;
    }
    const kind = kindOf(row);
    const own = ownRows.get(row.registerId);
    if (row.registerId === bankRegisterId) bankRows.push(row);
    else if (kind !== undefined) {
      idOf.set(row.recordId, fresh(kind));
      kept.push(row);
    } else if (own !== undefined) {
      own.rows.push(row);
      idOf.set(row.recordId, fresh(own.kind));
    } else {
      leave("list_gone", row);
      continue;
    }
    byKey.set(row.key, row);
    byRecord.set(row.recordId, row);
    if (more.get(row.recordId)?.cameFrom === 1) leave("came_from", row);
    if (partsOf(row).odd.some(([, value]) => !isValue(value))) leave("odd_fields", row);
  }
  const chargedHome = yield* chargedAtBank(
    orgId,
    kept.flatMap((row) =>
      row.registerId === "expenses" && row.currency !== null && row.currency !== home
        ? [row.recordId]
        : [],
    ),
    home,
    AVALON_OWNER_LEVEL,
  );
  // Said on the payment only when everyone who opens the bill opens its bank line as well.
  const chargedAt = Map.groupBy(
    yield* sql<{ expense: string; line: string }>`SELECT target_record_id AS expense,
        bank_record_id AS line FROM avalon_bank_statement_entries
      WHERE org_id = ${orgId} AND action IN ('expense_paid', 'expense_linked')`,
    (one) => one.expense,
  );
  for (const row of kept) {
    if (!chargedHome.has(row.recordId)) continue;
    const lines = chargedAt.get(row.recordId) ?? [];
    if (
      [...opened.values()].every(
        (sees) => !sees.has(row.recordId) || lines.every((one) => sees.has(one.line)),
      )
    )
      continue;
    chargedHome.delete(row.recordId);
    if ((paymentsOn.get(row.recordId) ?? []).length === 0) leave("bank_charge", row);
  }
  const moneyOutByPayment = new Map<string, string>();
  const moneyOutByExpense = new Map<string, string>();
  const serialCounters: Record<string, number> = {};
  const { financialYearStartMonth: startMonth } = yield* companyMoney(orgId);
  const company = yield* companyFacts(orgId);
  /** Text as its field keeps it, or as it was, and said, where that can't be read. */
  const written = (row: RecordRow, as: "place" | "tax_number", said: string | null) => {
    const read = said === null ? null : readText(as, said, company.country, true);
    if (read === null || "value" in read) return read?.value ?? null;
    leave(as === "place" ? "place_unknown" : "tax_number_odd", row);
    return said;
  };
  for (const kind of ["invoices", "quotes", "credit_notes", "receipts"]) {
    const list = lists.get(kind);
    const rule =
      (list && numberingOf(list)) ??
      (kind === "credit_notes"
        ? { prefix: "CN", series: "financial_year", width: 3 }
        : PRESETS[kind as "invoices"].numbering!);
    const yearly = rule.series === "financial_year";
    fit.pattern(
      kind,
      `${rule.prefix}/${yearly ? "{company_year}/" : ""}{${"0".repeat(rule.width)}}`,
    );
    // Each year has its own count, and only a number of this company's own style is in one.
    const given = (series: string, seq: number) => {
      const year = series.split("|").at(-1)!;
      const prefix = series.slice(0, -year.length - 1);
      if ((prefix !== "" && prefix !== rule.prefix) || yearly === (year === "running")) {
        leave("number_style", {
          id: `${kind}|${series}`,
          name: `${list?.name ?? kind}: ${prefix === "" ? rule.prefix : prefix}, last number ${seq}`,
        });
        return;
      }
      const name = yearly ? `${kind}.number.${year}` : `${kind}.number`;
      serialCounters[name] = Math.max(serialCounters[name] ?? 0, seq);
    };
    for (const one of numberSeries) if (one.registerId === kind) given(one.series, one.lastSeq);
    const numbered = new Map<string, number>();
    for (const row of kept) {
      if (row.registerId !== kind) continue;
      const number = fieldText(fieldsOf(row), "number") ?? issuedNumbers.get(row.recordId)?.number;
      if (number == null) continue;
      numbered.set(number, (numbered.get(number) ?? 0) + 1);
      const at = seriesOf(rule, number, startMonth);
      given(at.series, at.seq);
    }
    for (const [number, times] of numbered)
      if (times > 1)
        leave("same_number", {
          id: `${kind}|${number}`,
          name: `${list?.name ?? kind}: ${number}, ${times} times`,
        });
  }
  // A list renamed or given fields of its own keeps its name and those fields, used or not.
  for (const [register, kind] of Object.entries(KIND)) {
    const list = lists.get(register);
    if (list === undefined) continue;
    fit.words(kind, list.name);
    for (const one of list.fields)
      if (!READ[register]!.includes(one.key) && !(register === "receipts" && one.key === "invoice"))
        fit.offers(kind, one.key, one.label, extraSight(register, one));
  }
  const titleOf = new Map(rows.map((row) => [row.recordId, nameOf(row)]));
  /** With the record it is on, a link whose other end stays behind is named, not dropped quietly. */
  const to = (recordId: string | null | undefined, on?: RecordRow): string | null => {
    if (recordId == null) return null;
    const found = idOf.get(recordId);
    if (found === undefined && on !== undefined)
      leave("link_lost", on, ` to ${titleOf.get(recordId) ?? "something deleted"}`);
    return found ?? null;
  };
  const linkFound = (id: string) => {
    const found = idOf.get(id) ?? idOf.get(byKey.get(id)?.recordId ?? "");
    return found === undefined ? undefined : { id: found, kind: kindOfId(found) };
  };
  const linkTo = (recordId: string, register: string) =>
    linksOn
      .get(recordId)
      ?.find((link) => link.kind === "record" && byRecord.get(link.target)?.registerId === register)
      ?.target;
  const day = (ms: number | null) => (ms === null ? null : dayIn(ms, zone));
  const moment = momentIn(zone);
  const when = (ms: number | null, allDay: number) =>
    ms === null ? null : allDay === 1 ? dayIn(ms, zone) : moment(ms);

  const beforeOf = (row: RecordRow, stage: string | null): string | null => {
    const kind = kindOf(row) ?? row.registerId;
    const steps = stepsBefore(row, kind).map((one) => one.stage);
    while (steps.at(-1) === stage) steps.pop();
    const before = steps.at(-1);
    if (before !== undefined) return before;
    const fields = fieldsOf(row);
    // With no log, its own columns still say how far it had come.
    if (kind === "deals" && row.state !== "open")
      return dealStage(fieldText(fields, "stage") ?? "new");
    const numbered = fieldText(fields, "number") ?? issuedNumbers.get(row.recordId)?.number ?? null;
    if (stage === "void" && numbered !== null) return kind === "quotes" ? "sent" : "issued";
    if (fit.goesBack(kind, stage)) leave("step_before", row);
    return null;
  };
  const nextMade = new Set(
    rows.flatMap((row) =>
      row.originKey.startsWith("repeat:") ? [row.originKey.slice("repeat:".length)] : [],
    ),
  );
  const repeating = (row: RecordRow, kept: boolean) => {
    const rule = repeatOf(row.repeatJson);
    return {
      anchorDay: (kept ? (rule?.dueDay ?? rule?.dateDay) : undefined) ?? null,
      repeated: kept && nextMade.has(row.recordId),
    };
  };
  const once = { before: null, anchorDay: null, repeated: false } as const;

  const add = (
    row: RecordRow,
    stage: string | null,
    cells: Readonly<Record<string, Raw>>,
    more: { readonly currency?: string | null; readonly reversed?: boolean } = {},
  ) =>
    out.push({
      id: idOf.get(row.recordId)!,
      kind: kindOf(row)!,
      stage,
      currency: more.currency ?? null,
      cells,
      since: waits.get(row.recordId) ?? moved.get(row.recordId) ?? row.closedAt,
      before: beforeOf(row, stage),
      ...repeating(row, cells.repeat_every != null),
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
      ...once,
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
    (linksOn.get(row.recordId) ?? []).filter(
      (link) =>
        (link.kind === "url" || link.kind === "pull_request") &&
        /^https?:\/\/\S+$/.test(link.target),
    );
  const relatedTo = (row: RecordRow) =>
    (linksOn.get(row.recordId) ?? []).filter(
      (link) =>
        link.kind === "record" &&
        !["blocks", "source", "evidence", "attempt"].includes(link.relation) &&
        isTask(link.target),
    );
  const campaignOf = (source: string | null) =>
    source?.startsWith(AVALON_CAMPAIGN_SOURCE) === true
      ? byKey.get(source.slice(AVALON_CAMPAIGN_SOURCE.length))?.recordId
      : undefined;
  /** What an entry says that its Space has no field for, in a field the company's own Space gets. */
  const extra = (row: RecordRow, key: string, words: string, given: Given | null) => {
    const listed = lists.get(row.registerId)?.fields.find((one) => one.key === key);
    if (given !== null)
      fit.extra(
        kindOf(row)!,
        key,
        words,
        idOf.get(row.recordId)!,
        given,
        key === "links" ? "readers" : extraSight(row.registerId, listed),
      );
  };
  const text = (value: string | null): Given | null =>
    value === null ? null : { is: "text", value };
  /** A number the old field kept as text. One that isn't a number comes over in its own words. */
  const numberIn = (row: RecordRow, field: string, words: string, key: string) => {
    const said = fieldText(fieldsOf(row), key);
    if (said === null) return null;
    if (!exact(said)) {
      extra(row, `${field}_as_written`, `${words}, as written`, text(said));
      return null;
    }
    fit.places(kindOf(row)!, field, said);
    return Number(said);
  };
  const sameCurrency = (
    row: RecordRow,
    field: string,
    words: string,
    money: AvalonMoney | null,
    currency: string,
  ) => {
    if (money === null || money.currency === currency) return money?.minor ?? null;
    leave("other_currency", row);
    extra(row, `${field}_as_written`, `${words}, as written`, text(moneyWords(money)));
    return null;
  };
  const billTo = (row: RecordRow, fields: FieldValues) => ({
    bill_to_name: fieldText(fields, "billToName"),
    bill_to_address: fieldText(fields, "billToAddress"),
    bill_to_tax_number: fieldText(fields, "billToTaxNumber"),
    bill_to_place: written(row, "place", fieldText(fields, "billToPlace")),
    bill_to_email: fieldText(fields, "billToEmail"),
  });
  /**
   * The page an entry was last sent as is its PDF. A draft keeps none there, so the page it is
   * issued with has the place; every other page made of it is listed beside it.
   */
  const paperOf = (row: RecordRow, fields: FieldValues, draft: boolean) => {
    const pages = pagesOf.get(row.recordId) ?? [];
    const file =
      fieldText(fields, "file") ??
      (draft ? null : (pages.findLast((one) => one.sent === 1)?.file ?? null));
    const rest = pages.flatMap((one) => (one.file === file ? [] : [one.file]));
    extra(
      row,
      "earlier_pages",
      "Earlier pages",
      rest.length === 0 ? null : { is: "files", value: rest },
    );
    return file;
  };
  /** The lines of an invoice or quote, and the answers about its tax that its Space asks for. */
  const chargedOn = Effect.fn("SpaceBringOver.charged")(function* (
    row: RecordRow,
    fields: FieldValues,
    kind: "invoice" | "quote",
  ) {
    const page = yield* pageOf(orgId, row);
    const currency = row.currency ?? home;
    const client = row.partyId === null ? undefined : fieldsOf(byRecord.get(row.partyId));
    const last = lastTax.get(row.recordId);
    const issued = issuedNumbers.get(row.recordId);
    const typedTax =
      sameCurrency(row, "tax", "Tax", minorOf(fields, "tax"), currency) ??
      (last?.total === row.amountMinor && last?.currency === currency ? last.tax : null);
    const taxed = taxedAs({
      company,
      billed: {
        taxNumber: fieldText(client ?? fields, client ? "gstin" : "billToTaxNumber"),
        place: fieldText(client ?? fields, client ? "placeOfSupply" : "billToPlace"),
        // Settled on the day it was issued, whatever the client says since.
        own:
          issued === undefined
            ? client !== undefined && fieldText(client, "accountsForTax") === "true"
            : issued.taxByCustomer === 1,
      },
      currency,
      amount: row.amountMinor,
      tax: typedTax,
      // Without an amount only a draft takes one from its lines: what was sent says what it said.
      lines: (row.amountMinor === null && row.state !== "open" ? [] : page.lines).map((line) => {
        const read = parseAmount(line.rate, currency);
        return {
          what: line.description,
          code: line.sac ?? company.tax_code ?? null,
          quantity: line.quantity,
          unit: line.unit ?? null,
          rate: "money" in read ? read.money : undefined,
          percent: line.taxRate == null ? null : Number(line.taxRate),
        };
      }),
      percent: page.percent,
      underUndertaking: page.underUndertaking,
    });
    if (page.given && taxed.lines.length === 0) leave("lines_total", row);
    if (taxed.lines.length > 0 && row.amountMinor === null) leave("lines_priced", row);
    if (taxed.workedOut) leave("tax_worked_out", row);
    for (const line of taxed.lines)
      part(
        kind === "invoice" ? "lines" : "quote_lines",
        partOf(row),
        {
          [kind]: idOf.get(row.recordId)!,
          what: line.what,
          code: line.code,
          qty: Number(line.quantity),
          unit: line.unit,
          rate: line.rate.minor,
          tax_percent: taxed.percent === 0 ? null : line.percent,
        },
        { currency },
      );
    return {
      parts: taxed.parts,
      cells: {
        typed_tax: typedTax,
        tax_percent: taxed.percent,
        export_taxed: yes(taxed.exportTaxed),
        prices_include_tax: yes(taxed.included),
        code: company.tax_code ?? null,
        message: page.message,
        ...(page.address === null ? {} : { bill_to_address: page.address }),
        // A quote rounds each half by itself only once it says where it is supplied, as Send does.
        ...(kind === "quote" && taxed.halved && fieldText(fields, "billToPlace") === null
          ? { bill_to_place: company.state ?? null }
          : {}),
      },
    };
  });

  /** How it was paid, in the Space's own spelling; a way of the company's own becomes a choice. */
  const paidWithOf = (row: RecordRow, fields: FieldValues, name: "paidWith" | "mode") => {
    const said = fieldText(fields, name);
    if (said === null) return null;
    const plain =
      { bank: "bank transfer", upi: "payment app" }[said.toLowerCase()] ?? said.toLowerCase();
    const choice = PAID_WITH.find((one) => one.toLowerCase() === plain);
    if (choice !== undefined) return choice;
    if (name === "paidWith") fit.choice(kindOf(row)!, "paid_with", said);
    else for (const kind of ["receipts", "advances"]) fit.choice(kind, "mode", said);
    return said;
  };
  /** It stops repeating, so the owner agrees to it; a field says what it was. */
  const everyFewDays = (row: RecordRow) => {
    const rule = repeatOf(row.repeatJson)?.rule;
    const often = rule?.every === "days" ? (rule.days === 1 ? "day" : `${rule.days} days`) : null;
    leave("every_few_days", row, often === null ? "" : `, every ${often}`);
    extra(row, "repeated", "Repeated", text(often === null ? row.repeatJson : `every ${often}`));
  };
  const receiptOf = new Map<string, RecordRow>();
  for (const row of kept)
    if (row.registerId === "receipts" && !row.originKey.startsWith(FOR_PAYMENT))
      receiptOf.set(row.recordId, row);
  const advanceOf = new Map<string, string>();
  for (const row of receiptOf.values()) {
    const fields = fieldsOf(row);
    const own = paymentsOn.get(row.recordId) ?? [];
    const held = paymentBy.get(fieldText(fields, "payment") ?? "");
    const paid = own.find((one) => one.voidedAt === null) ?? held ?? own.at(-1);
    if (row.amountMinor === null) {
      leave("receipt_empty", row);
      continue;
    }
    const currency = row.currency ?? home;
    const moved = held !== undefined && held.recordId !== row.recordId && held.voidedAt === null;
    const standing = moved || own.some((one) => one.voidedAt === null);
    const advance = part(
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
        private: yes(labelled(row)),
      },
      { currency, reversed: !standing },
    );
    advanceOf.set(row.recordId, advance);
    // One payment for the whole amount is the advance itself; anything else is said as it was.
    const [only] = own;
    const plain =
      own.length === 1 &&
      only!.note === "" &&
      only!.rate === null &&
      only!.withheld === 0 &&
      only!.minor === row.amountMinor &&
      only!.currency === currency &&
      (only!.receivedCurrency === null || only!.receivedCurrency === home);
    if (own.length > 0 && !plain)
      fit.extra(
        "advances",
        "payments",
        "Payments, as written",
        advance,
        { is: "texts", value: own.map(paymentWords) },
        "readers",
      );
  }
  const clientDays = (row: RecordRow) =>
    termsDays(fieldText(fieldsOf(byRecord.get(row.partyId ?? "")), "terms"));
  // A credit note takes its amount off the invoice it names, whether or not today's app did.
  const credited = new Set(
    payments.flatMap((one) =>
      one.originKey.startsWith(CREDIT_NOTE) ? [one.originKey.slice(CREDIT_NOTE.length)] : [],
    ),
  );
  for (const row of rows) {
    if (row.registerId !== "credit_notes" || credited.has(row.recordId)) continue;
    const invoice = byKey.get(fieldText(fieldsOf(row), "invoice") ?? "");
    if ((row.state === "waiting" || row.state === "done") && invoice?.registerId === "invoices")
      leave("credit_differs", invoice);
  }
  const paymentId = new Map<string, string>();
  for (const one of payments) {
    const row = byRecord.get(one.recordId);
    if (row === undefined) {
      continue;
    }
    if (row.registerId !== "invoices") {
      const elsewhere =
        row.registerId !== "expenses" &&
        !ownRows.has(row.registerId) &&
        !(row.registerId === "receipts" && advanceOf.has(row.recordId));
      if (elsewhere)
        leave(
          "payments_elsewhere",
          row,
          `, ${moneyWords({ minor: one.minor, currency: one.currency } as AvalonMoney)} on ${one.paidOn}`,
        );
      continue;
    }
    // The credit note itself takes this off, as long as it came over, stands and says the same.
    if (one.originKey.startsWith(CREDIT_NOTE)) {
      const note = byRecord.get(one.originKey.slice(CREDIT_NOTE.length));
      const stands = note !== undefined && (note.state === "waiting" || note.state === "done");
      if (one.voidedAt === null ? !stands || note.amountMinor !== one.minor : stands)
        leave("credit_differs", row);
      continue;
    }
    const receipt = one.originKey.startsWith(FROM_RECEIPT)
      ? one.originKey.slice(FROM_RECEIPT.length).split(":")[0]!
      : undefined;
    const advance = receipt === undefined ? undefined : advanceOf.get(receipt);
    const how = one.withheld === 1 ? "tax withheld" : advance ? "from advance" : "money received";
    const foreign = one.receivedCurrency !== null && one.receivedCurrency !== home;
    const arrived =
      how !== "money received"
        ? null
        : one.currency === home
          ? one.minor
          : foreign
            ? null
            : one.receivedMinor;
    if (foreign) leave("foreign_receipt", row, `, paid on ${one.paidOn}`);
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
          ? `${one.note} (${moneyWords({ minor: one.receivedMinor ?? 0, currency: one.receivedCurrency } as AvalonMoney)} reached the bank)`.trim()
          : one.note || null,
        proof: null,
      },
      { currency: row.currency ?? home, reversed: one.voidedAt !== null },
    );
    paymentId.set(one.id, paymentEngineId);
    idOf.set(one.id, paymentEngineId);
  }

  for (const row of kept) {
    const fields = fieldsOf(row);
    const owner = who(row.ownerKind, row.ownerId);
    const notes = row.notes === "" ? null : row.notes;
    const list = listOf(row);
    const engineId = idOf.get(row.recordId)!;
    for (const [key, value] of Object.entries(fields)) {
      if (READ[list]!.includes(key) || MARKS.has(key)) continue;
      const listed = lists.get(row.registerId)?.fields.find((one) => one.key === key);
      if (key === "fromDoc" || key === "fromSection") {
        if (key === "fromDoc") leave("doc_of_promise", row);
        continue;
      }
      if (row.registerId === "receipts" && key === "invoice") {
        const paid = paymentBy.get(fieldText(fields, "payment") ?? "");
        if (value === "" || byRecord.get(paid?.recordId ?? "")?.key === value) continue;
      }
      extra(row, key, listed?.label ?? key, givenBy(value, listed?.type, linkFound));
    }
    for (const [key, value] of partsOf(row).odd)
      extra(
        row,
        `${snake(key)}_as_written`,
        `${lists.get(row.registerId)?.fields.find((one) => one.key === key)?.label ?? key}, as written`,
        ONE_FILE.has(key) && isTexts(value) ? { is: "files", value } : text(inWords(value)),
      );
    const held = HELD[list]!;
    const spare = (at: Extra, key: string, words: string, given: Given | null) => {
      if (!held.includes(at)) extra(row, key, words, given);
    };
    const linked = (recordId: string | null): Given | null => {
      const found = to(recordId, row);
      return found === null ? null : { is: "link", value: found, to: kindOfId(found) };
    };
    const dated = (ms: number | null, allDay: number): Given | null => {
      const value = when(ms, allDay);
      return value === null ? null : { is: allDay === 1 ? "day" : "moment", value };
    };
    const being = (kind: string | null, id: string | null): Given | null => {
      const value = who(kind, id);
      return value === null ? null : { is: "person", value };
    };
    const parent =
      row.registerId === "receipts" && !advanceOf.has(row.recordId)
        ? byRecord.get(paymentBy.get(fieldText(fields, "payment") ?? "")?.recordId ?? "")
        : byKey.get(fieldText(fields, "invoice") ?? "");
    const project = byRecord.get(row.projectId ?? "");
    // A credit note, a receipt and a milestone take these from what they belong to.
    const above = advanceOf.has(row.recordId) ? row : parent;
    const through = row.registerId === "milestones" ? project : undefined;
    if (!held.includes("party") && row.partyId !== (above?.partyId ?? through?.partyId ?? null))
      extra(row, "client", "Client", linked(row.partyId));
    if (!held.includes("project") && row.projectId !== (above?.projectId ?? null))
      extra(row, "project", "Project", linked(row.projectId));
    spare("due", "due", "Due", dated(row.dueAt, row.dueAllDay));
    if (!(row.category === "meeting" && row.dueAt === null))
      spare("date", "date", "Date", dated(row.dateAt, row.dateAllDay));
    spare("category", "category", "Category", text(row.category));
    spare("repo", "repository", "Repository", text(row.repo));
    spare("waiting", "waiting_on", "Waiting on", being(row.waitingOnKind, row.waitingOnId));
    if (row.repeatJson !== null && !held.includes("repeat")) everyFewDays(row);
    if (row.registerId !== "work") {
      extra(row, "ends", "Ends", dated(more.get(row.recordId)?.endAt ?? null, 0));
      if (row.dueAt !== null && row.dueAllDay === 0 && held.includes("due"))
        extra(row, "due_time", "Due at", dated(row.dueAt, 0));
      if (row.urgent === 1) extra(row, "urgent", "Urgent", { is: "yesno", value: "yes" });
      extra(row, "handed_back_by", "Handed back by", being(row.handedBackKind, row.handedBackId));
      const steps = stepsIn(row);
      if (steps.length > 0)
        extra(row, "steps", "Steps", {
          is: "texts",
          value: steps.map((one) => `${one.done ? "Done" : "To do"}: ${one.title}`),
        });
    }
    if (row.sensitive === 1 && !PRIVATE.has(row.registerId))
      extra(row, "private", "Owners only", { is: "yesno", value: "yes" });
    if (
      ["contacts", "credit_notes", "receipts", "subscriptions"].includes(row.registerId) &&
      owner !== who(row.createdByKind, row.createdById)
    )
      extra(row, "looks_after", "Looked after by", being(row.ownerKind, row.ownerId));
    if (row.amountMinor !== null && !AMOUNTS.has(row.registerId))
      extra(
        row,
        "amount",
        "Amount",
        text(moneyWords({ minor: row.amountMinor, currency: row.currency ?? home } as AvalonMoney)),
      );
    switch (row.registerId) {
      case "clients": {
        const source = fieldText(fields, "source");
        const terms = fieldText(fields, "terms");
        add(row, stageNow("clients", row.state), {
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
          gstin: written(row, "tax_number", fieldText(fields, "gstin")),
          tax_number: null,
          accounts_for_tax: yes(fieldText(fields, "accountsForTax") === "true"),
          place_of_supply: written(row, "place", fieldText(fields, "placeOfSupply")),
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
          if (listed.length > 0 && single !== null && !listed.includes(single))
            extra(row, `other_${one}`, `Other ${one}`, text(single));
          return listed.length > 0 ? listed : single === null ? [] : [single];
        };
        add(row, stageNow("contacts", row.state), {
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
        const terms = [
          ["value", "Value"],
          ["hourlyRate", "Hourly rate"],
          ["hourlyCap", "Hourly cap"],
          ["agreedTotal", "Agreed total"],
        ] as const;
        const amounts = terms.map(([key]) => minorOf(fields, key));
        const currency = amounts.find((one) => one !== null)?.currency ?? home;
        const [value, rate, cap, agreed] = amounts.map((one, at) =>
          sameCurrency(row, snake(terms[at]![0]), terms[at]![1], one, currency),
        );
        const note = yield* projectNoteOf(orgId, row.recordId);
        const deal = linkTo(row.recordId, "deals");
        if (row.category !== "campaign") extra(row, "category", "Category", text(row.category));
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
            hours: numberIn(row, "hours", "Billable hours", "billableHours"),
            hourly_rate: rate ?? null,
            hourly_cap: cap ?? null,
            agreed_total: agreed ?? null,
            starts: fieldText(fields, "startsOn"),
            renews: fieldText(fields, "renewsOn"),
            notice_days: numberIn(row, "notice_days", "Notice", "noticeDays"),
            campaign: yes(row.category === "campaign"),
            audience: fieldText(fields, "audience"),
            private: yes(row.sensitive === 1),
          },
          { currency },
        );
        break;
      }
      case "milestones":
        add(row, row.state, {
          name: row.title,
          project: to(row.projectId, row),
          due: day(row.dueAt),
          looks_after: owner,
          notes,
          private: yes(row.sensitive === 1),
          shared: yes(row.teamShared === 1),
        });
        break;
      case "work": {
        const mistake = fieldText(fields, "mistaken") === "yes";
        const milestone = fieldText(fields, "milestone");
        const every = repeats(row, true);
        if (every === undefined) everyFewDays(row);
        if (row.partyId === null && project?.partyId != null) leave("project_client", row);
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
          ends: when(more.get(row.recordId)?.endAt ?? null, 0),
          handed_back_by: who(row.handedBackKind, row.handedBackId),
          handed_back_on: row.handedBackAt === null ? null : moment(row.handedBackAt),
          client: to(row.partyId ?? project?.partyId, row),
          project: to(row.projectId, row),
          milestone:
            milestone === null ? null : to(byKey.get(milestone)?.recordId ?? milestone, row),
          deal: to(linkTo(row.recordId, "deals"), row),
          web_links: [...new Set(webLinksOf(row).map((link) => link.target))],
          related: [...new Set(relatedTo(row).flatMap((link) => idOf.get(link.target) ?? []))],
        });
        for (const step of stepsIn(row))
          part("steps", partOf(row), {
            task: engineId,
            what: step.title,
            ticked: yes(step.done),
          });
        break;
      }
      case "deals": {
        const value = minorOf(fields, "value");
        const source = fieldText(fields, "source");
        const stage = dealStage(fieldText(fields, "stage") ?? "new");
        if (!dealStages.has(stage)) {
          dealStages.add(stage);
          fit.stage("deals", stage, capital(stage.replaceAll("_", " ")), dealStages, "deal_keeper");
        }
        add(
          row,
          stageNow("deals", row.state, stage),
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
        const stage = stageNow(row.registerId, row.state);
        const sent = stepsBefore(row, row.registerId).findLast((one) => one.stage === "issued");
        // One that was taken back keeps the day it went out, or it could never be put back.
        const docNumber =
          fieldText(fields, "number") ?? issuedNumbers.get(row.recordId)?.number ?? null;
        const wentOut = stage === "issued" || (stage === "void" && docNumber !== null);
        const issued = day(row.dateAt ?? sent?.at ?? (wentOut ? row.createdAt : null));
        if (row.dateAt === null && issued !== null && invoice)
          leave("no_issued_day", row, `, ${issued}`);
        const charged = yield* chargedOn(row, fields, invoice ? "invoice" : "quote");
        const quote = row.originKey.startsWith("quote:")
          ? row.originKey.slice("quote:".length)
          : linkTo(row.recordId, "quotes");
        const paid = (row.paid ?? 0) - (row.amountMinor ?? 0);
        if (invoice && row.state === "done" && paid < 0) leave("paid_short", row);
        if (invoice && (row.state === "done" || row.state === "waiting") && paid > 0)
          leave("paid_over", row);
        const every = repeats(row, false);
        if (every === undefined) everyFewDays(row);
        // With no due day, an issued invoice shows the day its client's terms give, to all who open it.
        const termed = invoice && row.dueAt === null ? (clientDays(row) ?? null) : null;
        if (termed !== null && stage === "draft") leave("draft_terms", row);
        const shared = {
          number: docNumber,
          what: row.title,
          client: to(row.partyId, row),
          project: to(row.projectId, row),
          ...billTo(row, fields),
          typed_total: row.amountMinor,
          ...charged.cells,
          looks_after: owner,
          file: paperOf(row, fields, stage === "draft"),
          notes,
          private: yes(labelled(row)),
        };
        add(
          row,
          stage,
          invoice
            ? {
                ...shared,
                quote: to(quote, row),
                tax_parts: charged.parts,
                issued,
                due: day(row.dueAt),
                days_to_pay: stage === "draft" || row.dateAt === null ? null : termed,
                repeat_every: every ?? null,
              }
            : { ...shared, dated: day(row.dateAt), valid_until: day(row.dueAt) },
          { currency },
        );
        break;
      }
      case "credit_notes": {
        const said = fieldText(fields, "invoice");
        if (row.state === "open") extra(row, "date", "Date", dated(row.dateAt, row.dateAllDay));
        const cnNumber =
          fieldText(fields, "number") ?? issuedNumbers.get(row.recordId)?.number ?? null;
        add(
          row,
          stageNow("credit_notes", row.state),
          {
            number: cnNumber,
            invoice: said === null ? null : to(byKey.get(said)?.recordId ?? said, row),
            amount: row.amountMinor,
            reason: fieldText(fields, "reason"),
            what: row.title,
            notes,
            private: yes(labelled(row)),
            issued: row.state === "open" ? null : day(row.dateAt),
            file: paperOf(row, fields, row.state === "open"),
          },
          { currency: row.currency ?? home },
        );
        break;
      }
      case "receipts": {
        const advance = advanceOf.get(row.recordId) ?? null;
        const said = fieldText(fields, "payment");
        const payment = paymentId.get(said ?? "") ?? null;
        if (advance === null && payment === null && said !== null) to(said, row);
        const rctNumber =
          fieldText(fields, "number") ?? issuedNumbers.get(row.recordId)?.number ?? null;
        add(row, stageNow("receipts", row.state), {
          number: rctNumber,
          payment: advance === null ? payment : null,
          advance,
          dated: day(row.dateAt),
          what: row.title,
          towards: fieldText(fields, "towards"),
          mode: paidWithOf(row, fields, "mode"),
          reference: fieldText(fields, "reference"),
          notes,
          private: yes(labelled(row)),
          file: paperOf(row, fields, row.state === "open"),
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
        if (partner === null || (funding.by === "partner" && funding.personId !== null))
          extra(row, "paid_personally_by", "Paid personally by", text(imported));
        if (partner === null) {
          extra(row, "funded_by", "Funded by", text(fieldText(fields, "fundedBy")));
          extra(row, "payback", "Payback", text(fieldText(fields, "reimbursement")));
        }
        if (row.category !== null) fit.choice("expenses", "category", row.category);
        if (partner !== null && funding.by === "partner" && funding.personId === null)
          leave("partner_unknown", row, `, ${partner}`);
        const every = repeats(row, false);
        if (every === undefined) everyFewDays(row);
        add(
          row,
          stageNow("expenses", row.state),
          {
            what: row.title,
            vendor: fieldText(fields, "vendor"),
            supplier: to(row.partyId, row),
            category: row.category,
            project: to(row.projectId, row),
            amount: row.amountMinor,
            tax: sameCurrency(row, "tax", "Tax", minorOf(fields, "tax"), currency),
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
            notes,
            private: yes(labelled(row)),
            repeat_every: every ?? null,
          },
          { currency },
        );
        const paid = paymentsOn.get(row.recordId) ?? [];
        // What the bank took for a bill in another currency, as Money counts it today.
        const charged = paid.length === 0 ? chargedHome.get(row.recordId) : undefined;
        const pay = (
          minor: number,
          paidOn: string,
          from: Brought["from"],
          reversed: boolean,
          payment?: Payment,
        ) => {
          const abroad =
            payment?.receivedCurrency == null || payment.receivedCurrency === home
              ? ""
              : `(${moneyWords({ minor: payment.receivedMinor ?? 0, currency: payment.receivedCurrency } as AvalonMoney)} left the bank)`;
          if (abroad !== "") leave("foreign_receipt", row, `, paid on ${paidOn}`);
          const noted = [
            payment?.note ?? "",
            abroad,
            payment?.withheld === 1 ? "(tax held back)" : "",
          ]
            .filter((one) => one !== "")
            .join(" ");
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
                    : (charged ?? null),
              paid_on: paidOn,
              rate_used: payment?.rate ?? null,
              note: noted === "" ? null : noted,
              proof: null,
            },
            { currency, reversed },
          );
          if (payment !== undefined) {
            moneyOutByPayment.set(payment.id, outId);
            idOf.set(payment.id, outId);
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
        const own = day(row.dateAt ?? row.createdAt)!;
        const month = (funding.by === "partner" ? (funding.repaidOn ?? own) : own).slice(0, 7);
        const standing = paid.filter((one) => one.voidedAt === null);
        if (standing.some((one) => !settled || one.paidOn.slice(0, 7) !== month))
          leave("spent_day", row);
        if (row.amountMinor === null && row.state !== "done" && row.state !== "dropped")
          leave("no_amount", row);
        if (settled && rest !== 0) {
          const repaid = funding.by === "partner" ? funding.repaidOn : null;
          if (row.dateAt === null || (funding.by === "partner" && repaid === null))
            leave("paid_no_day", row);
          pay(rest, repaid ?? own, partOf(row), false);
        }
        break;
      }
      case "subscriptions": {
        const cycle = fieldText(fields, "billingCycle")?.toLowerCase() ?? null;
        if (cycle !== null && CYCLES[cycle] === undefined) {
          extra(row, "billed", "Billed, as written", text(fieldText(fields, "billingCycle")));
          leave("billed_oddly", row, `, billed ${fieldText(fields, "billingCycle")}`);
        }
        const subscriptionPaidWith = paidWithOf(row, fields, "paidWith");
        add(
          row,
          stageNow("subscriptions", row.state),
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
      case "goals": {
        const measure = fieldText(fields, "measure");
        const unit = fieldText(fields, "unit");
        if (list === "numbers") {
          const spec = fieldText(fields, "spec");
          if (spec !== null) {
            extra(row, "worked_out", "The app worked it out from", text(spec));
            leave("numberless_goal", row);
          }
          if (measure !== null && measure !== "manual")
            extra(row, "tracks", "Tracks", text(COUNTS[measure] ?? measure));
          extra(row, "current", "Typed last", text(fieldText(fields, "current")));
          extra(row, "starts", "Starts", text(fieldText(fields, "startsOn")));
          if (row.state === "done")
            extra(row, "was_done", "Marked done", { is: "yesno", value: "yes" });
          add(row, stageNow("numbers", row.state), {
            name: row.title,
            unit,
            from_where: fieldText(fields, "source"),
            better: fieldText(fields, "direction"),
            above: numberIn(row, "above", "Tell me above", "above"),
            below: numberIn(row, "below", "Tell me below", "below"),
            check_every: fieldText(fields, "every"),
            looks_after: owner,
            notes,
          });
          break;
        }
        const target = fields.target;
        const money = target !== undefined && isMoney(target) ? target : null;
        if (measure !== null && COUNTS[measure] === undefined)
          extra(row, "counts_as_written", "Counts, as written", text(measure));
        add(
          row,
          stageNow("goals", row.state),
          {
            what: row.title,
            counts: COUNTS[measure ?? "manual"] ?? null,
            target_money: money?.minor ?? null,
            target_number:
              money === null ? numberIn(row, "target_number", "Target", "target") : null,
            so_far: numberIn(row, "so_far", "So far", "current"),
            unit,
            starts: fieldText(fields, "startsOn") ?? day(row.createdAt),
            due: day(row.dueAt),
            looks_after: owner,
            notes,
          },
          { currency: money?.currency ?? home },
        );
        break;
      }
      case "dates": {
        const every = repeats(row, false);
        if (every === undefined) everyFewDays(row);
        const sort = row.category === null ? null : filingSort(row.category);
        if (sort !== null) fit.choice("dates", "sort", sort);
        add(
          row,
          stageNow("dates", row.state),
          {
            what: row.title,
            sort,
            form: fieldText(fields, "form"),
            period: fieldText(fields, "period"),
            due: day(row.dueAt),
            amount: row.amountMinor,
            looks_after: owner,
            notes,
            private: yes(labelled(row)),
            shared: yes(more.get(row.recordId)?.scope === AVALON_SCOPE_COMPANY),
            repeat_every: every ?? null,
          },
          { currency: row.currency ?? home },
        );
        break;
      }
    }
  }
  for (const one of touches) {
    if (idOf.get(one.partyId) === undefined) {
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
        spoke: one.personId,
        how: one.kind,
        at: moment(one.at),
        note: one.note || null,
        by: who(one.byKind, one.byId),
      },
      { reversed: one.removedAt !== null },
    );
    idOf.set(one.id, touchId);
  }
  {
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
      readonly matched: string | null;
    };
    const statements = yield* sql<BankStatementRow>`SELECT
        statement_id AS "statementId", attachment_id AS "attachmentId", file_name AS "fileName",
        status, account, review_json AS "reviewJson", created_at AS "createdAt",
        read_at AS "readAt", applied_at AS "appliedAt", applied_by AS "appliedBy",
        undone_at AS "undoneAt"
      FROM avalon_bank_statements WHERE org_id = ${orgId} ORDER BY created_at, statement_id`;
    const entries = yield* sql<BankEntryRow>`SELECT
        statement_id AS "statementId", row_index AS "rowIndex", bank_record_id AS "bankRecordId",
        action, target_record_id AS "targetRecordId", payment_id AS "paymentId",
        prior_json ->> '$.matched' AS matched
      FROM avalon_bank_statement_entries WHERE org_id = ${orgId}
      ORDER BY statement_id, row_index, seq`;
    const entriesByStmtRow = new Map<string, Array<BankEntryRow>>();
    for (const entry of entries) {
      if (entry.targetRecordId !== null && entry.action !== "ignore" && entry.action !== "row") {
        matchedInBank.add(`${entry.bankRecordId} ${entry.targetRecordId}`);
        matchedInBank.add(`${entry.targetRecordId} ${entry.bankRecordId}`);
      }
      const k = `${entry.statementId}\u0000${entry.rowIndex}`;
      const list = entriesByStmtRow.get(k) ?? [];
      list.push(entry);
      entriesByStmtRow.set(k, list);
    }
    type Read = AccountRead & {
      readonly st: BankStatementRow;
      readonly statement: Statement;
      readonly lines: Statement["rows"];
      readonly known: ReadonlyMap<number, string>;
      readonly stage: "to_check" | "confirmed" | "no_balance" | "undone";
    };
    const bankList = bankRegisterId === null ? undefined : yield* listDef(orgId, bankRegisterId);
    const read: Array<Read> = [];
    for (const st of statements) {
      const statement = st.reviewJson === null ? undefined : reviewOf(st.reviewJson)?.statement;
      if (st.status !== "read" || statement === undefined) {
        leave("statements_unread", { id: st.statementId, name: st.fileName });
        continue;
      }
      const lines = statement.rows.filter((r) => r.amountMinor > 0);
      for (const bad of statement.rows)
        if (bad.amountMinor <= 0)
          leave("bank_no_amount", {
            id: `${st.statementId}#${bad.index}`,
            name: `${bad.description || "A line"} on ${bad.date}, in ${st.fileName}`,
          });
      const dates = lines.map((r) => r.date).toSorted();
      const starts =
        statement.from !== null && (dates[0] === undefined || statement.from <= dates[0])
          ? statement.from
          : (dates[0] ?? day(st.createdAt)!);
      const lastDay =
        statement.to !== null && (dates.at(-1) === undefined || statement.to >= dates.at(-1)!)
          ? statement.to
          : (dates.at(-1) ?? starts);
      const kept = st.appliedAt !== null && st.undoneAt === null;
      const seen = yield* knownRows(orgId, bankList, statement, st.statementId);
      const known = new Map<number, string>();
      for (const [at, line] of statement.rows.entries()) {
        const answered = entriesByStmtRow.get(`${st.statementId}\u0000${line.index}`)?.[0];
        const one =
          answered?.bankRecordId ??
          (seen.known.get(at) ?? (kept ? seen.possible.get(at) : undefined))?.recordId;
        if (one !== undefined && byRecord.has(one)) known.set(line.index, one);
      }
      // A card's file says what is owed, so its lines take the balance the other way.
      const net = lines.reduce(
        (sum, r) =>
          sum +
          ((r.direction === "credit") === (statement.kind === "account") ? 1 : -1) * r.amountMinor,
        0,
      );
      const rows = chronologicalRows(statement) ?? statement.rows;
      const closing = closingOf({ ...statement, rows })?.minor ?? statement.closingMinor;
      const opening = openingOf(statement, rows[0]) ?? (closing === null ? null : closing - net);
      const sound =
        closing !== null &&
        opening !== null &&
        closing === opening + net &&
        statement.check.status !== "off";
      if (kept && !sound) leave("bank_unbalanced", { id: st.statementId, name: st.fileName });
      read.push({
        st,
        statement,
        lines,
        known,
        stage:
          st.undoneAt !== null
            ? "undone"
            : st.appliedAt === null
              ? "to_check"
              : sound
                ? "confirmed"
                : "no_balance",
        kind: statement.kind,
        bank: statement.bank,
        digits: statement.account === "" ? null : statement.account,
        accountId: statement.accountId ?? null,
        currency: statement.currency || home,
        from: starts,
        on: lastDay < starts ? starts : lastDay,
        opening: opening ?? 0,
        closing: closing ?? (opening ?? 0) + net,
      });
    }
    // Which statement is whose: today's rule, then one account per number however its files overlap.
    const chained = sameAccounts(read.filter((one) => one.stage === "confirmed"));
    type Account = {
      readonly id: string;
      readonly name: string;
      readonly kind: Statement["kind"];
      readonly currency: string;
      readonly digits: string | null;
      readonly cells: Record<string, Raw>;
      readonly reads: Array<Read>;
    };
    const accounts: Array<Account> = [];
    const agree = (a: string | null, b: string | null) => {
      const [one, other] = [a, b].map((bank) =>
        (bank ?? "").toLowerCase().replace(/[^a-z0-9]/g, ""),
      );
      return one === "" || other === "" || one === other;
    };
    const digitsHeld = new Set<string>();
    const addAccount = (
      one: Omit<Account, "id" | "reads" | "cells"> & {
        readonly bank: string | null;
        readonly openedOn: string;
        readonly from: Brought["from"];
      },
    ) => {
      // Two accounts may end in the same four digits; each keeps a number of its own.
      const last =
        one.digits === null
          ? null
          : [
              one.digits,
              `${one.digits} ${one.kind === "card" ? "card" : one.currency}`,
              ...accounts.map((_, at) => `${one.digits} (${at + 2})`),
            ].find((digits) => !digitsHeld.has(`${one.bank}|${digits}`))!;
      if (last !== null) digitsHeld.add(`${one.bank}|${last}`);
      const cells: Record<string, Raw> = {
        name: one.name,
        bank: one.bank,
        last_digits: last,
        type: one.kind,
        opening: 0,
        opened_on: one.openedOn,
      };
      const made: Account = {
        id: part("accounts", one.from, cells, { currency: one.currency }),
        name: one.name,
        kind: one.kind,
        currency: one.currency,
        digits: one.digits,
        cells,
        reads: [],
      };
      accounts.push(made);
      return made;
    };
    const statementFrom = (st: BankStatementRow): Brought["from"] => ({
      recordId: st.statementId,
      key: null,
      addedBy: st.appliedBy,
      addedAt: st.createdAt,
      changedAt: st.undoneAt ?? st.appliedAt ?? st.readAt ?? st.createdAt,
      closedAt: st.appliedAt,
    });
    const accountOf = new Map<Read, Account>();
    for (const one of read) {
      const mates = chained.find((group) => group.reads.includes(one));
      const digits = mates?.digits ?? one.digits;
      const name =
        (one.st.account === one.digits ? null : one.st.account) ??
        ([one.bank, one.digits].filter(Boolean).join(" ").trim() || "Bank account");
      const account =
        accounts.find(
          (held) =>
            held.kind === one.kind &&
            held.currency === one.currency &&
            (held.reads.some((other) => mates?.reads.includes(other)) ||
              (digits === null
                ? held.digits === null && held.name.toLowerCase() === name.toLowerCase()
                : held.digits === digits &&
                  held.reads.every(
                    (other) =>
                      agree(other.bank, one.bank) &&
                      (other.accountId === null ||
                        one.accountId === null ||
                        other.accountId === one.accountId),
                  ))),
        ) ??
        addAccount({
          name,
          kind: one.kind,
          currency: one.currency,
          digits,
          bank: one.bank ?? mates?.bank ?? null,
          openedOn: one.from,
          from: statementFrom(one.st),
        });
      account.reads.push(one);
      accountOf.set(one, account);
    }
    const turned = <N extends number | null>(kind: Statement["kind"], minor: N) =>
      kind === "card" && minor !== null && minor !== 0 ? -minor : minor;
    for (const { cells, kind, reads } of accounts) {
      const counted = reads.filter((one) => one.stage === "confirmed");
      const [first] = (counted.length > 0 ? counted : reads).toSorted((a, b) =>
        a.from < b.from ? -1 : a.from > b.from ? 1 : 0,
      );
      // Until a statement is confirmed nothing says what the account holds.
      cells.opening = counted.length === 0 ? 0 : turned(kind, first!.opening!);
      cells.opened_on = first!.from;
    }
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
    /** What a bank entry says that neither its line nor what explains it has a field for. */
    const bankMore = (row: RecordRow, lineId: string, answer: "explained" | "ignored" | "open") => {
      const more = (key: string, words: string, given: Given | null) => {
        if (given !== null) fit.extra("bank_lines", key, words, lineId, given, "owners");
      };
      if (row.category !== null && !(answer === "explained" && BANK_SORTS.has(row.category)))
        more("category", "Category", text(row.category));
      if (answer === "open" && row.notes !== "")
        more("notes", "Notes", { is: "long", value: row.notes });
      const holder = who(row.ownerKind, row.ownerId);
      if (holder !== null && holder !== who(row.createdByKind, row.createdById))
        more("looks_after", "Looked after by", { is: "person", value: holder });
      for (const [key, words, recordId] of [
        ["client", "Client", row.partyId],
        ["project", "Project", row.projectId],
      ] as const) {
        const found = to(recordId, row);
        if (found !== null) more(key, words, { is: "link", value: found, to: kindOfId(found) });
      }
      const webs = (linksOn.get(row.recordId) ?? []).flatMap((link) =>
        link.kind === "url" || link.kind === "pull_request" ? [link.target] : [],
      );
      if (webs.length > 0) more("links", "Links", { is: "texts", value: webs });
      const list = bankRegisterId === null ? undefined : lists.get(bankRegisterId);
      for (const [key, value] of Object.entries(fieldsOf(row))) {
        if (BANK_READ.has(key) || MARKS.has(key)) continue;
        const listed = list?.fields.find((one) => one.key === key);
        more(key, listed?.label ?? key, givenBy(value, listed?.type, linkFound));
      }
      for (const [key, value] of partsOf(row).odd)
        more(`${snake(key)}_as_written`, `${key}, as written`, text(inWords(value)));
    };
    /** The one line an old entry becomes: where it was answered, else in a file that counts, else the first. */
    const homes = new Map<string, string>();
    for (const wanted of ["answered", "confirmed", "any"] as const)
      for (const one of read)
        for (const [index, recordId] of one.known) {
          const at = `${one.st.statementId}\u0000${index}`;
          if (homes.has(recordId)) continue;
          if (wanted === "answered" && !entriesByStmtRow.has(at)) continue;
          if (wanted === "confirmed" && one.stage !== "confirmed") continue;
          homes.set(recordId, at);
        }
    for (const one of read) {
      const { st } = one;
      const stFrom = statementFrom(st);
      const account = accountOf.get(one)!;
      const statementEngineId = fresh("statements");
      out.push({
        id: statementEngineId,
        kind: "statements",
        stage: one.stage,
        currency: one.currency,
        cells: {
          account: account.id,
          starts: one.from,
          ends: one.on,
          opening: turned(one.kind, one.opening!),
          closing: turned(one.kind, one.closing!),
          file: st.attachmentId,
          looks_after: st.appliedBy,
        },
        since: st.undoneAt ?? st.appliedAt ?? null,
        ...once,
        before: one.stage === "undone" ? "confirmed" : one.stage === "to_check" ? null : "to_check",
        reversed: false,
        from: stFrom,
      });
      idOf.set(st.statementId, statementEngineId);
      for (const r of one.lines) {
        const at = `${st.statementId}\u0000${r.index}`;
        const held = one.known.get(r.index);
        const repeated = held !== undefined && homes.get(held) !== at;
        const bankRow = held === undefined || repeated ? undefined : byRecord.get(held);
        const matchedEntries = repeated ? [] : (entriesByStmtRow.get(at) ?? []);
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
        const kept = bankRow === undefined ? undefined : fieldsOf(bankRow);
        const balance = (kept && minorOf(kept, "balance")?.minor) ?? r.balanceMinor;
        const lineId = part(
          "bank_lines",
          lineFrom,
          {
            statement: statementEngineId,
            day: r.date,
            what: bankRow?.title || r.description || "Bank line",
            direction: r.direction === "credit" ? "in" : "out",
            amount: r.amountMinor,
            balance: turned(one.kind, balance),
            reference: (kept && fieldText(kept, "reference")) ?? r.reference,
          },
          { currency: one.currency },
        );
        if (bankRow !== undefined) idOf.set(bankRow.recordId, lineId);
        if (repeated) {
          leave("bank_twice", {
            id: `${st.statementId}#${r.index}`,
            name: `${r.description || "A line"} on ${r.date}, in ${st.fileName}`,
          });
          part("explanations", lineFrom, {
            line: lineId,
            how: "ignored",
            money_in: null,
            money_out: null,
            sort: null,
            note: TWICE,
            by: st.appliedBy,
          });
          continue;
        }
        const matches = matchedEntries.filter((e) => e.action !== "row");
        const isIgnored =
          bankRow?.state === "dropped" || matches.some((one) => one.action === "ignore");
        const isExplained = bankRow?.state === "done" || (matches.length > 0 && !isIgnored);
        if (bankRow !== undefined)
          bankMore(bankRow, lineId, isExplained ? "explained" : isIgnored ? "ignored" : "open");
        if (!isIgnored && !isExplained) continue;
        // One line may have paid several invoices, or one with the tax held back on it: an answer each.
        for (const one of isIgnored || matches.length === 0 ? [undefined] : matches) {
          // An earlier payment the line was matched to is named in what the entry said before.
          const pays = one?.paymentId ?? one?.matched ?? null;
          const moneyIn = pays === null ? null : (paymentId.get(pays) ?? null);
          const moneyOut =
            one === undefined || moneyIn !== null
              ? null
              : pays !== null
                ? (moneyOutByPayment.get(pays) ?? null)
                : (moneyOutByExpense.get(one.targetRecordId ?? "") ?? null);
          const answer = part("explanations", lineFrom, {
            line: lineId,
            how: isIgnored ? "ignored" : "explained",
            money_in: moneyIn,
            money_out: moneyOut,
            sort: isIgnored
              ? null
              : sortFromAction(one?.action ?? "other", bankRow?.category ?? null),
            note: bankRow !== undefined && bankRow.notes !== "" ? bankRow.notes : null,
            by: st.appliedBy ?? lineFrom.addedBy,
          });
          const target = byRecord.get(one?.targetRecordId ?? "");
          if (moneyIn !== null || moneyOut !== null || target === undefined) continue;
          const paidFor = to(target.recordId, target);
          if (paidFor !== null)
            fit.extra(
              "explanations",
              "paid_for",
              "Paid for",
              answer,
              { is: "link", value: paidFor, to: "any record" },
              "owners",
            );
        }
      }
    }
    const leftoverBank = bankRows.filter((row) => !homes.has(row.recordId));
    const groups = Map.groupBy(leftoverBank, (row) => {
      const fields = fieldsOf(row);
      return `${fieldText(fields, "account") ?? "Bank account"}\u0000${row.currency ?? home}`;
    });
    for (const [groupKey, groupRows] of groups) {
      const [accountName, currency] = groupKey.split("\u0000") as [string, string];
      const valid = groupRows.filter((row) => row.amountMinor !== null && row.amountMinor > 0);
      for (const bad of groupRows)
        if (bad.amountMinor === null || bad.amountMinor <= 0) leave("bank_no_amount", bad);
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
      const digits = last4(accountName);
      const fitting = accounts.filter(
        (one) => one.currency === currency && one.digits !== null && one.digits === digits,
      );
      const account =
        (fitting.length === 1
          ? fitting[0]
          : accounts.find(
              (one) =>
                one.currency === currency && one.name.toLowerCase() === accountName.toLowerCase(),
            )) ??
        addAccount({
          name: accountName,
          kind: "account",
          currency,
          digits,
          bank: null,
          openedOn: starts,
          from: synthFrom,
        });
      let net = 0;
      const prepared = valid.map((row) => {
        const fields = fieldsOf(row);
        const said = fieldText(fields, "direction");
        const way = said === null ? null : avalonBankDirection(said);
        if (way === null) leave("bank_no_direction", row);
        const dir = way === "credit" ? "in" : "out";
        const amount = row.amountMinor!;
        net += dir === "in" ? amount : -amount;
        return { row, fields, dir, amount };
      });
      const statementEngineId = fresh("statements");
      out.push({
        id: statementEngineId,
        kind: "statements",
        stage: "no_balance",
        currency,
        cells: {
          account: account.id,
          starts,
          ends,
          opening: 0,
          closing: net,
          file: null,
          looks_after: synthFrom.addedBy,
        },
        since: null,
        ...once,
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
            balance: turned(account.kind, minorOf(fields, "balance")?.minor ?? null),
            reference: fieldText(fields, "reference"),
          },
          { currency },
        );
        idOf.set(row.recordId, lineId);
        bankMore(
          row,
          lineId,
          row.state === "done" ? "explained" : row.state === "dropped" ? "ignored" : "open",
        );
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
  for (const link of links) {
    const row = byRecord.get(link.recordId);
    if (row === undefined) continue;
    const kind = kindOf(row);
    const says = (link.label ?? "").trim();
    if (link.kind === "message" || link.kind === "worker" || link.kind === "memory") {
      leave("link_source", row);
      continue;
    }
    const engineId = idOf.get(row.recordId);
    if (engineId === undefined) continue;
    const doc = link.kind === "record" ? docNames.get(link.target) : undefined;
    if (doc !== undefined) {
      const said = says === "" || says === doc ? LINKED_DOC[link.relation] : says;
      if (said !== undefined) leave("link_words", row, ` to ${doc}, "${said}"`);
      continue;
    }
    if (link.kind === "record" && matchedInBank.has(`${row.recordId} ${link.target}`)) continue;
    if (row.registerId === bankRegisterId) {
      if (link.kind === "record")
        leave("link_rest", row, ` to ${titleOf.get(link.target) ?? "something deleted"}`);
      continue;
    }
    if (link.kind !== "record") {
      const task = row.registerId === "work" && webLinksOf(row).includes(link);
      if (task && (says === "" || says === link.target)) continue;
      const line = says === "" || says === link.target ? link.target : `${says}: ${link.target}`;
      webNames.set(row, [...(webNames.get(row) ?? []), line]);
      continue;
    }
    const other = byRecord.get(link.target);
    const target = idOf.get(link.target);
    if (target === undefined || other === undefined) {
      to(link.target, row);
      continue;
    }
    if (says !== "" && says !== other.key && says !== other.title)
      leave("link_words", row, ` to ${nameOf(other)}, "${says}"`);
    const field =
      (other.registerId === "deals" && ["work", "projects"].includes(row.registerId)) ||
      (other.registerId === "quotes" && row.registerId === "invoices");
    if (field && linkTo(row.recordId, other.registerId) === link.target) continue;
    if (row.registerId === "work") {
      if (!relatedTo(row).includes(link))
        part("task_links", partOf(row), {
          task: engineId,
          how: LINKED[link.relation] ?? "about",
          record: target,
        });
      continue;
    }
    if (kind === undefined && !ownRows.has(row.registerId)) continue;
    const first = linkedOnce.has(engineId);
    linkedOnce.add(engineId);
    if (first || kind === undefined) leave("link_rest", row, ` to ${nameOf(other)}`);
    else extra(row, "linked", "Linked to", { is: "link", value: target, to: kindOfId(target) });
  }
  for (const [row, lines] of webNames) {
    if (kindOf(row) === undefined) ownLinks.set(row.recordId, lines);
    else
      extra(row, "links", row.registerId === "work" ? "Links by name" : "Links", {
        is: "texts",
        value: lines,
      });
  }

  const ownSpaces: Array<Source> = [];
  const values = yield* sql<{
    recordId: string;
    day: string;
    value: string;
    personId: string | null;
    agentId: string | null;
    source: string | null;
    at: number;
  }>`SELECT record_id AS "recordId", as_of AS day, value, person_id AS "personId",
          agent_id AS "agentId", source, created_at AS at
        FROM avalon_number_values WHERE org_id = ${orgId} ORDER BY record_id, as_of, seq`;
  const valuesOn = Map.groupBy(values, (one) => one.recordId);
  const readBy = (row: RecordRow, one: (typeof values)[number]): Brought["from"] => ({
    recordId: row.recordId,
    key: null,
    addedBy: one.personId ?? (one.agentId === null ? null : `agent:${one.agentId}`),
    addedAt: one.at,
    changedAt: one.at,
    closedAt: null,
  });
  for (const row of kept) {
    const said = valuesOn.get(row.recordId);
    if (said === undefined || row.registerId !== "goals") continue;
    const fields = fieldsOf(row);
    // A goal somebody also kept readings for is a goal and, beside it, the number that was read.
    const number =
      kindOf(row) === "numbers"
        ? idOf.get(row.recordId)!
        : (() => {
            const id = fresh("numbers");
            out.push({
              id,
              kind: "numbers",
              stage: row.state === "open" ? "open" : "dropped",
              currency: null,
              cells: {
                name: row.title,
                unit: fieldText(fields, "unit"),
                looks_after: who(row.ownerKind, row.ownerId),
              },
              since: null,
              ...once,
              reversed: false,
              from: partOf(row),
            });
            return id;
          })();
    for (const one of said) {
      fit.places("readings", "value", one.value);
      part("readings", readBy(row, one), {
        number,
        at: one.day,
        value: Number(one.value),
        source: one.source,
      });
    }
  }
  for (const [register, own] of ownRows) {
    const list = lists.get(register)!;
    const team = list.team === true && teamOpen.has(register);
    const entries = own.rows.map((row): OwnEntry => {
      const fields = fieldsOf(row);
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
      put(
        "category",
        row.category === null
          ? null
          : { is: "text", value: list.categoryLabels?.[row.category] ?? row.category },
      );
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
      put("private", { is: "yesno", value: labelled(row) ? "yes" : "no" });
      if (team)
        put("shared", {
          is: "yesno",
          value: more.get(row.recordId)?.scope === AVALON_SCOPE_COMPANY ? "yes" : "no",
        });
      if (row.urgent === 1) given.set("fields.urgent", { is: "yesno", value: "yes" });
      if (row.handedBackId !== null)
        given.set("fields.handedBackBy", {
          is: "person",
          value: who(row.handedBackKind, row.handedBackId)!,
        });
      const webs = ownLinks.get(row.recordId);
      if (webs !== undefined) given.set("fields.links", { is: "texts", value: webs });
      for (const [key, value] of Object.entries(fields)) {
        if (MARKS.has(key)) continue;
        const type = list?.fields.find((one) => one.key === key)?.type;
        if (isMoney(value) && value.currency !== currency) {
          leave("other_currency", row);
          given.set(`fields.${key} as written`, { is: "text", value: moneyWords(value) });
        } else given.set(`fields.${key}`, givenBy(value, type, linkFound));
      }
      for (const [key, value] of partsOf(row).odd)
        given.set(`fields.${key} as written`, { is: "text", value: inWords(value) });
      if (row.repeatJson !== null) {
        const rule = repeatOf(row.repeatJson)?.rule;
        const often =
          rule === undefined
            ? row.repeatJson
            : rule.every === "days"
              ? `every ${rule.days} days`
              : `every ${rule.every}`;
        given.set("fields.repeated", { is: "text", value: often });
        leave("every_few_days", row, `, ${often}`);
      }
      return {
        id: idOf.get(row.recordId)!,
        title: row.title,
        state: row.state,
        currency,
        values: given,
        since: waits.get(row.recordId) ?? moved.get(row.recordId) ?? row.closedAt,
        before: beforeOf(row, row.state),
        from: { ...partOf(row), key: row.key, closedAt: row.closedAt },
        steps: stepsIn(row).map((one) => ({ what: one.title, ticked: one.done })),
        readings: (valuesOn.get(row.recordId) ?? []).map((one) => ({
          day: one.day,
          value: one.value,
          source: one.source,
          from: readBy(row, one),
        })),
        payments: (paymentsOn.get(row.recordId) ?? []).map((one) => {
          const id = fresh(`${own.kind}_payments`);
          idOf.set(one.id, id);
          const abroad =
            one.receivedCurrency === null
              ? ""
              : `(${moneyWords({ minor: one.receivedMinor ?? 0, currency: one.receivedCurrency } as AvalonMoney)} reached the bank${one.rate === null ? "" : ` at ${one.rate}`})`;
          return {
            id,
            amount: one.minor,
            paidOn: one.paidOn,
            note: [one.note, abroad].filter((part) => part !== "").join(" ") || null,
            withheld: one.withheld === 1,
            reversed: one.voidedAt !== null,
            from: {
              recordId: one.id,
              key: null,
              addedBy: who(one.byKind, one.byId),
              addedAt: one.createdAt,
              changedAt: one.voidedAt ?? one.createdAt,
              takenBackBy: takenBack(one),
              closedAt: null,
            },
          };
        }),
      };
    });
    const made = ownSpace(
      {
        kind: own.kind,
        name: list.name,
        noun: list.noun,
        states: [list.defaultState, ...list.states.filter((one) => one !== list.defaultState)],
        stateWords: list.stateLabels,
        moves: list.moves,
        acts: (list.actions?.length ?? 0) > 0,
        fields: list.fields.map((one) => ({
          key: one.key,
          words: one.label,
          type: one.type,
          choices: one.choices ?? [],
          to: one.link === "list" ? ownRows.get(one.linkList ?? "")?.kind : one.link,
          private: one.sensitive || one.type === "money",
        })),
        categories: list.categories.map((one) => list.categoryLabels?.[one] ?? one),
        dueWords: list.dueLabel,
        dateWords: list.dateLabel,
        amount: list.amount,
        steps: list.steps === true,
        payments: list.payments === true,
        team,
        entries,
      },
      fresh,
    );
    ownSpaces.push(made.source);
    out.push(...made.records);
    if (list.archivedAt !== null) paused.push(own.kind);
    const rules = [
      ...(list.computed ?? []).map(() => "worked-out fields"),
      ...(list.rollups ?? []).map(() => "totals"),
      ...(list.lookups ?? []).map(() => "looked-up fields"),
      ...(list.children ?? []).map(() => "lists inside it"),
      ...(list.actions ?? []).map(() => "buttons"),
      ...(list.check === undefined ? [] : ["its check on a number"]),
      ...(list.numbering === undefined ? [] : ["its own numbering"]),
      ...(list.remindOn === undefined ? [] : [`reminders on ${list.remindOn}`]),
    ];
    if (rules.length > 0)
      leave("list_rules", {
        id: register,
        name: `${list.name}: ${[...new Set(rules)].join(", ")}`,
      });
  }
  const month = dayIn(yield* Clock.currentTimeMillis, zone).slice(0, 7);
  const lastDay = DateTime.toPartsUtc(DateTime.endOf(DateTime.makeUnsafe(`${month}-01`), "month"));
  const budgets = yield* sql<{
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
      FROM avalon_money_budgets WHERE org_id = ${orgId} ORDER BY budget_id`;
  for (const one of budgets) {
    const category = one.category?.toLowerCase() ?? null;
    if (category !== null) fit.choice("budgets", "category", category);
    const budgetProject = idOf.get(one.projectId ?? "") ?? null;
    if (one.projectId !== null && budgetProject === null)
      leave("link_lost", { id: one.id, name: `The budget ${one.category ?? "for a project"}` });
    const id = part(
      "budgets",
      {
        recordId: one.id,
        key: null,
        addedBy: who(one.byKind, one.byId),
        addedAt: one.at,
        changedAt: one.at,
        closedAt: null,
      },
      {
        category,
        project: budgetProject,
        limit: one.minor,
        month: `${month}-01`,
        month_ends: `${month}-${lastDay.day}`,
        every_month: "yes",
      },
      { currency: one.currency },
    );
    idOf.set(one.id, id);
    leave("budgets_monthly", {
      id: one.id,
      name: [one.category, titleOf.get(one.projectId ?? "")]
        .filter((part) => part != null)
        .join(", "),
    });
  }
  const fitted = fit.finish(out, home);
  return {
    records: fitted.records,
    leftOut: left.all(),
    idOf,
    sources: [...fitted.sources, ...ownSpaces],
    ownSpaces: ownSpaces.map((one) => one.space),
    paused,
    home,
    zone,
    serialCounters,
  } satisfies BroughtOver;
});
