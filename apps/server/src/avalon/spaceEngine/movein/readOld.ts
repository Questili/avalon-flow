import {
  formatAvalonMoney,
  AVALON_CAMPAIGN_SOURCE,
  avalonBankDirection,
  type AvalonOrgId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { parse } from "yaml";

import { homeStateOf } from "../../gendocs/compute.ts";
import { entryInputs } from "./old/entryInputs.ts";
import { homeCurrency, readProfile } from "../../work/companyProfile.ts";
import { waitingSince } from "./old/crm.ts";
import { parseAmount } from "../../work/money.ts";
import { playbookClientValues } from "../../work/playbooks.ts";
import { projectNoteOf } from "./old/recordComments.ts";
import { ownerZone, termsDays } from "./old/recordRows.ts";
import { teamLists } from "./old/teamView.ts";
import type { Topic } from "../compare/left.ts";
import type { Opened } from "../compare/members.ts";
import type { C, Def, Field } from "../lang.ts";
import { starterSources } from "../starters/starters.ts";
import { readText } from "../textShapes.ts";
import type { Raw } from "../types.ts";

/**
 * A second reading of the old tables, straight from their rows. It shares nothing with `bringOver`,
 * so a slip there can't hide in its own check. Every column and every field of every entry is
 * claimed once: it became a field, it stays behind and that is said, or it is worked out again.
 */
export type Fact = { readonly row: string; readonly at: string };
type Ref = { readonly ref: string | Want };
type Value = Raw | Ref | ReadonlyArray<Ref>;
export type Want = {
  readonly kind: string;
  /** The old id that opens it. A part without one is known by its place under its parent. */
  readonly old: string | null;
  readonly parent: Want | null;
  readonly place: number;
  /** The old entry a person opened to read this, and what to call it in a difference. */
  readonly row: string;
  readonly name: string;
  readonly key: string | null;
  readonly stage: string | null;
  readonly cur: string;
  readonly by: string;
  readonly at: number;
  readonly changed: number;
  readonly since: number;
  readonly before: string | null;
  readonly anchorDay: number | null;
  readonly repeated: boolean;
  readonly gone: number | null;
  readonly cells: Map<string, { readonly value: Value; readonly from: ReadonlyArray<Fact> }>;
};
export const isRef = (value: unknown): value is Ref =>
  typeof value === "object" && value !== null && "ref" in value;

type Row = Readonly<Record<string, string | number | null>>;
/** What the old log and this check call each thing an entry says, and the columns that hold it. */
const FACTS: Readonly<Record<string, ReadonlyArray<string>>> = {
  title: ["title"],
  state: ["state"],
  owner: ["owner_kind", "owner_id"],
  waitingOn: ["waiting_on_kind", "waiting_on_id"],
  party: ["party_id"],
  project: ["project_id"],
  side: ["side"],
  category: ["category"],
  due: ["due_at", "due_all_day"],
  date: ["date_at", "date_all_day"],
  end: ["end_at"],
  amount: ["amount_minor", "currency"],
  repeat: ["repeat_json"],
  sensitive: ["sensitive"],
  confirmed: ["confirmed"],
  notes: ["notes"],
  repo: ["repo"],
  team: ["team_shared"],
  markedBy: ["marked_by_person_id"],
  givenBy: ["assigned_by_person_id"],
  askedBy: ["asked_by_person_id"],
  handedBack: ["handed_back_kind", "handed_back_id", "handed_back_at"],
  steps: ["steps_json"],
  urgent: ["urgent"],
  scope: ["scope_id"],
  added: ["created_by_kind", "created_by_id", "created_at"],
  changed: ["updated_at"],
  closed: ["closed_at"],
  key: ["key"],
  cameFrom: ["source_chat_id", "source_message_id", "assigned_at", "assigned_by_agent_id"],
  // The app's own marks. They say nothing to a person, and nothing goes by them once it has moved.
  marks: [
    "org_id",
    "record_id",
    "register_id",
    "rev",
    "origin_key",
    "request_hash",
    "title_by",
    "notes_by",
    "outside_cleared_seq",
    "fields_json",
  ],
};
const OWN_MARKS = new Set(["untold", "fromHash"]);
const STATES = ["open", "doing", "waiting", "done", "dropped"];
const five = (text: string) => text.split(" ");
/** What open, doing, waiting, done and dropped are called now. */
const STAGE: Readonly<Record<string, ReadonlyArray<string>>> = {
  clients: five("active active active active closed"),
  contacts: five("active active active active left"),
  invoices: five("draft issued issued issued void"),
  quotes: five("draft sent sent accepted void"),
  credit_notes: five("draft issued issued issued void"),
  receipts: five("draft issued issued issued void"),
  expenses: five("open open open open void"),
  subscriptions: five("active active active cancelled cancelled"),
  goals: five("open doing waiting reached dropped"),
  numbers: five("open dropped dropped dropped dropped"),
  dates: five("upcoming in_progress with_accountant filed not_applicable"),
};
const KIND: Readonly<Record<string, string>> = Object.fromEntries(
  "clients contacts projects milestones deals invoices quotes credit_notes receipts expenses subscriptions dates"
    .split(" ")
    .map((name) => [name, name] as const)
    .concat([["work", "tasks"]]),
);
const MONEY_LISTS = new Set(
  "invoices quotes credit_notes receipts expenses subscriptions dates".split(" "),
);
/** How something was paid: the starters' own word whatever its capitals, else as it was typed. */
const HOW_PAID: Readonly<Record<string, string>> = {
  bank: "bank transfer",
  "bank transfer": "bank transfer",
  upi: "payment app",
  card: "card",
  cash: "cash",
  cheque: "cheque",
  other: "other",
};
const FILED: Readonly<Record<string, string>> = { gst: "sales tax", tds: "tax withheld" };
const paidHow = (said: string | null) =>
  said === null ? null : (HOW_PAID[said.toLowerCase()] ?? said);
const MEASURES: Readonly<Record<string, string>> = {
  revenue_received: "revenue received",
  clients_won: "new clients",
  tasks_done: "tasks done",
  manual: "typed by hand",
};
const CYCLE: Readonly<Record<string, string>> = {
  weekly: "weekly",
  monthly: "monthly",
  quarterly: "quarterly",
  "every 6 months": "every 6 months",
  "half-yearly": "every 6 months",
  yearly: "yearly",
};
const SORTS = "payment received|expense|transfer|salary|tax|charges|interest|other".split("|");
const ACTION_SORT: Readonly<Record<string, string>> = {
  payment: "payment received",
  tds: "tax",
  expense_paid: "expense",
  expense_linked: "expense",
  expense_new: "expense",
  transfer: "transfer",
};

const json = (text: unknown): unknown => {
  if (typeof text !== "string") return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};
const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
type Money = { readonly minor: number; readonly currency: string };
const isMoney = (value: unknown): value is Money =>
  isObject(value) && typeof value.minor === "number" && typeof value.currency === "string";
const cash = (minor: number, currency: string) => {
  const said = formatAvalonMoney(BigInt(minor), currency, { cents: "always" });
  return said.startsWith(currency) || said.startsWith(`-${currency}`)
    ? said
    : `${currency} ${said}`;
};
const isTexts = (value: unknown): value is ReadonlyArray<string> =>
  Array.isArray(value) && value.every((one) => typeof one === "string");
const shapes = (
  texts: string,
  lists = "",
  amounts = "",
): Readonly<Record<string, ReadonlyArray<string>>> => {
  const out: Record<string, Array<string>> = {};
  for (const [sort, names] of [
    ["text", texts],
    ["list", lists],
    ["money", amounts],
  ] as const)
    for (const name of five(names)) if (name !== "") (out[name] ??= []).push(sort);
  return out;
};
const PAPERS = new Set(["invoices", "quotes", "credit_notes", "receipts"]);
const PAPER = "number file billToName billToAddress billToTaxNumber billToPlace billToEmail";
/** What each field of the app's own lists has to be for its screens to show it. */
const SHAPES: Readonly<Record<string, ReturnType<typeof shapes>>> = {
  work: shapes("milestone size reason where from promisedTo mistaken", "attendees alsoOn"),
  clients: shapes("terms address gstin accountsForTax placeOfSupply source nickname", "tags"),
  contacts: shapes("role email phone billing", "emails phones tags"),
  projects: shapes(
    "billing billableHours startsOn renewsOn noticeDays audience",
    "repos members",
    "value hourlyRate hourlyCap agreedTotal",
  ),
  deals: shapes("stage source lostReason", "concerns", "value"),
  invoices: shapes(PAPER, "", "tax"),
  quotes: shapes(PAPER, "", "tax"),
  credit_notes: shapes("number invoice reason file"),
  receipts: shapes("number towards mode reference payment file"),
  goals: shapes("measure target current unit startsOn", "", "target"),
  dates: shapes("form period"),
  expenses: shapes(
    "vendor paidWith paidBy receipt fundedBy reimbursement repaidOn paidPersonallyBy",
    "",
    "tax",
  ),
  subscriptions: shapes("billingCycle vendor usedFor usedBy paidWith"),
};
const bare = (text: string) => (text.startsWith("person:") ? text.slice(7) : text);
const someone = (kind: unknown, id: unknown): string | null =>
  typeof id !== "string" || kind === "system" ? null : kind === "agent" ? `agent:${id}` : id;
const yes = (value: boolean) => (value ? "yes" : "no");
/** The same words however they are spaced, cased or joined. */
const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const inWords = (value: unknown): string =>
  isMoney(value)
    ? cash(value.minor, value.currency)
    : Array.isArray(value)
      ? value.map(String).join(", ")
      : typeof value === "string"
        ? value
        : JSON.stringify(value);

export const readOld = Effect.fn("SpaceMovein.readOld")(function* (
  orgId: AvalonOrgId,
  c: C,
  opened: ReadonlyMap<string, Opened>,
) {
  const sql = yield* SqlClient.SqlClient;
  const all = (table: string, order: string) =>
    sql.unsafe<Row>(`SELECT * FROM ${table} WHERE org_id = ? ORDER BY ${order}`, [orgId]);
  const zone = yield* ownerZone(orgId);
  const home = yield* homeCurrency(orgId);
  const seller = yield* readProfile(orgId);
  const sellsFrom =
    seller.country === "IN"
      ? (homeStateOf(seller.gstin, seller.placeOfSupply)?.name ?? null)
      : null;
  const now = yield* Clock.currentTimeMillis;
  const moment = (ms: number) =>
    DateTime.formatIsoZoned(DateTime.makeZonedUnsafe(ms, { timeZone: zone })).slice(0, 16);
  const day = (ms: number) => moment(ms).slice(0, 10);
  const n = (value: unknown) => (typeof value === "number" ? value : null);
  const s = (value: unknown) => (typeof value === "string" ? value : null);

  const rows = yield* all("avalon_records", "created_at, record_id");
  const registers = new Map(
    (yield* all("avalon_registers", "register_id")).map((row) => [
      String(row.register_id),
      { row, def: isObject(json(row.definition_json)) ? (json(row.definition_json) as Row) : {} },
    ]),
  );
  const starters = starterSources().map((one) => parse(one.body) as Def);
  const starterFields = new Set(
    starters.flatMap((def) =>
      Object.entries(def.kinds ?? {}).flatMap(([kind, one]) =>
        Object.keys(one.fields).map((field) => `${kind}.${field}`),
      ),
    ),
  );
  const starterKinds = new Set(starters.flatMap((def) => Object.keys(def.kinds ?? {})));
  const wrong: Array<string> = [];
  const wants: Array<Want> = [];
  const told = new Map<Topic, Set<string>>();
  const tell = (topic: Topic, id: string) =>
    void told.set(topic, (told.get(topic) ?? new Set<string>()).add(id));

  const bank =
    [...registers.values()].find(({ row }) => row.built_in === 0 && row.bank_register === 1) ??
    [...registers.values()].find(
      ({ row }) => row.built_in === 0 && row.register_id === "bank_transactions",
    );
  const bankId = bank === undefined ? null : String(bank.row.register_id);
  const listFields = (register: string) => {
    const fields = (registers.get(register)?.def as { readonly fields?: unknown } | undefined)
      ?.fields;
    return Array.isArray(fields)
      ? (fields as ReadonlyArray<{
          readonly key: string;
          readonly label: string;
          readonly type: string;
          readonly choices?: ReadonlyArray<string>;
        }>)
      : [];
  };
  /** The company's own kind made from a list: by its name, then by its id where two share one. */
  const ownKinds = Object.values(c.kinds).filter(
    (kind) => !starterKinds.has(kind.name) && kind.part === undefined,
  );
  const kindsOfLists = new Map<string, string>();
  for (const { row } of registers.values()) {
    const register = String(row.register_id);
    if (row.built_in !== 0 || KIND[register] !== undefined) continue;
    const taken = new Set(kindsOfLists.values());
    const named = ownKinds.filter(
      (kind) => kind.d.words?.many === row.name && !taken.has(kind.name),
    );
    const kind =
      named.find((one) => squash(one.name) === squash(register)) ??
      named.find((one) => squash(one.name).startsWith(squash(register))) ??
      (named.length === 1 ? named[0] : undefined);
    if (kind !== undefined) kindsOfLists.set(register, kind.name);
  }
  const kindOfList = (register: string) => kindsOfLists.get(register);

  const tellLater = new Set<string>();
  /** What isn't text, a list or an amount where its field has to be: it goes over as words. */
  const oddOf = new Map<string, ReadonlyArray<readonly [string, unknown]>>();
  const fieldsOf = new Map(
    rows.map((row) => {
      const id = String(row.record_id);
      const kept = json(row.fields_json);
      // One file is that file, whether it was kept by itself or as a list of one.
      const said = isObject(kept)
        ? Object.fromEntries(
            Object.entries(kept).map(([key, value]) => [
              key,
              /^(receipt|file)$/.test(key) && isTexts(value) && value.length === 1
                ? value[0]
                : value,
            ]),
          )
        : kept;
      if (!isObject(said)) {
        wrong.push(`${row.key}: its own fields can't be read`);
        return [id, {} as Readonly<Record<string, unknown>>] as const;
      }
      const register = String(row.register_id);
      const own = registers.get(register)?.row.built_in === 0 && KIND[register] === undefined;
      const plainOne = (value: unknown) =>
        typeof value === "string" || isTexts(value) || isMoney(value);
      const right = (key: string, value: unknown) => {
        const shape = own ? undefined : SHAPES[register]?.[key];
        if (shape === undefined || !plainOne(value)) return plainOne(value);
        return shape.some((one) =>
          one === "text"
            ? typeof value === "string"
            : one === "list"
              ? isTexts(value)
              : isMoney(value),
        );
      };
      const odd = Object.entries(said).filter(
        ([key, value]) => value !== null && !right(key, value),
      );
      oddOf.set(id, odd);
      if (odd.some(([, value]) => !plainOne(value))) tellLater.add(id);
      const names = new Set(odd.map(([key]) => key));
      return [
        id,
        Object.fromEntries(Object.entries(said).filter(([key]) => !names.has(key))) as Readonly<
          Record<string, unknown>
        >,
      ] as const;
    }),
  );
  const at = new Map(rows.map((row) => [String(row.record_id), row]));
  const byKey = new Map(rows.map((row) => [String(row.key), row]));
  const fieldOf = (row: Row | undefined, key: string) =>
    row === undefined ? null : s(fieldsOf.get(String(row.record_id))?.[key]);
  const goalKind = (row: Row) =>
    fieldsOf.get(String(row.record_id))?.target === undefined ? "numbers" : "goals";
  const kindOf = (row: Row): string | undefined =>
    row.register_id === "goals"
      ? goalKind(row)
      : (KIND[String(row.register_id)] ?? kindOfList(String(row.register_id)));
  /** Suggestions that something kept has as its client or project, by itself or through another. */
  const needed = new Set(
    (yield* sql<{ id: string }>`WITH RECURSIVE needed (id) AS (
        SELECT s.record_id FROM avalon_records s JOIN avalon_records k
          ON k.org_id = s.org_id AND s.record_id IN (k.party_id, k.project_id)
          WHERE s.org_id = ${orgId} AND s.confirmed = 0 AND k.confirmed = 1
        UNION SELECT s.record_id FROM needed n
          JOIN avalon_records k ON k.org_id = ${orgId} AND k.record_id = n.id
          JOIN avalon_records s ON s.org_id = k.org_id AND s.record_id IN (k.party_id, k.project_id)
          WHERE s.confirmed = 0)
      SELECT id FROM needed`).map((one) => one.id),
  );
  /** Whether an entry goes over: a suggestion, a document and one of a list that is gone don't. */
  const goes = (row: Row | undefined): row is Row => {
    if (row === undefined) return false;
    if (row.confirmed === 0 && row.register_id !== "work" && !needed.has(String(row.record_id)))
      return false;
    return row.register_id === bankId || kindOf(row) !== undefined;
  };
  const docs = new Map(
    (yield* all("avalon_docs", "record_id")).map((one) => [String(one.record_id), one]),
  );
  const alive = new Map([
    ...[...docs.keys()].map((id) => [id, "a doc"] as const),
    ...(yield* all("avalon_people", "person_id")).map(
      (one) => [String(one.person_id), "a person"] as const,
    ),
    ...(yield* all("avalon_agents", "agent_id")).map(
      (one) => [String(one.agent_id), "an agent"] as const,
    ),
  ]);
  /** An id nothing came over for. One that is a doc, a person or an agent was only looked for in the wrong place. */
  const lost = (target: unknown, id: string) => {
    const still = alive.get(String(target));
    if (still === undefined) tell("link_lost", id);
    else wrong.push(`${id} names ${still}, ${String(target)}, and the move took it for an entry`);
  };
  const docLinks: Array<{ readonly doc: string; readonly record: string }> = [];
  const heldByDoc = (link: Row) => {
    const doc = link.kind === "record" ? docs.get(String(link.target)) : undefined;
    if (doc === undefined) return false;
    docLinks.push({ doc: String(link.target), record: String(link.record_id) });
    const says = String(link.label ?? "").trim();
    const plain = says === "" || says === (String(doc.title).trim() || doc.key);
    if (!plain || link.relation !== "relates") tell("link_words", String(link.record_id));
    return true;
  };
  for (const row of rows.filter((one): boolean => !goes(one))) {
    const suggested = row.state === "dropped" ? "suggestions_dropped" : "suggestions";
    tell(row.confirmed === 0 ? suggested : "list_gone", String(row.record_id));
  }
  for (const id of needed) tell("suggestions_named", id);

  for (const id of tellLater) if (goes(at.get(id))) tell("odd_fields", id);

  const links = Map.groupBy(
    yield* all("avalon_record_links", "created_at, record_id, kind, target"),
    (one) => String(one.record_id),
  );
  const linkedTo = (row: Row, register: string) =>
    (links.get(String(row.record_id)) ?? [])
      .filter((one) => one.kind === "record")
      .map((one) => at.get(String(one.target)))
      .find((other) => goes(other) && other.register_id === register);
  const payments = yield* all("avalon_record_payments", "created_at, payment_id");
  const paymentsOn = Map.groupBy(payments, (one) => String(one.record_id));
  const origins = new Set(payments.map((one) => String(one.origin_key)));
  const paymentBy = new Map(payments.map((one) => [String(one.payment_id), one]));
  const numbers = new Map(
    (yield* all("avalon_issued_numbers", "register_id, seq")).map((one) => {
      tell("came_from", String(one.record_id));
      return [String(one.record_id), String(one.number)] as const;
    }),
  );
  const madeFor = new Map(
    (yield* all("avalon_doc_jobs", "worker_id")).flatMap((one) =>
      one.entry_record_id == null ? [] : [[String(one.worker_id), String(one.entry_record_id)]],
    ),
  );
  /** Each page of a doc that was made of an entry says so itself, with the job that made it. */
  const papers = Map.groupBy(
    (yield* all("avalon_doc_versions", "created_at, record_id, version")).flatMap((one) => {
      const file = json(one.file_json);
      const entry = isObject(file) ? madeFor.get(String(file.workerId)) : undefined;
      return entry === undefined || !isObject(file) || one.file_attachment_id == null
        ? []
        : [{ entry, file: String(one.file_attachment_id), sent: file.number != null }];
    }),
    (one) => one.entry,
  );
  const printedTax = new Map(
    (yield* all("avalon_doc_job_figures", "rendered_at, worker_id")).map((one) => [
      String(one.entry_record_id),
      one,
    ]),
  );
  const taxedByClient = new Map(
    (yield* all("avalon_issued_numbers", "register_id, seq")).map((one) => [
      String(one.record_id),
      one.tax_by_customer === 1,
    ]),
  );
  const waited = new Map(
    (yield* sql<{ id: string; since: number }>`SELECT r.record_id AS id,
        ${waitingSince(sql, "r")} AS since FROM avalon_records r
      WHERE r.org_id = ${orgId} AND r.state = 'waiting'`).map((one) => [one.id, one.since]),
  );
  const repeatedFrom = new Set(
    rows.flatMap((row) =>
      String(row.origin_key).startsWith("repeat:") ? [String(row.origin_key).slice(7)] : [],
    ),
  );
  /** The old log's steps from one state or deal stage to the next. */
  const steps = new Map<string, Array<{ at: number; field: string; from: unknown; to: unknown }>>();
  for (const one of yield* all("avalon_record_changes", "seq")) {
    const id = String(one.record_id);
    if (one.wakeup_id ?? one.chat_id ?? one.asked_by_person_id ?? one.coding_agent_key)
      if (goes(at.get(id))) tell("came_from", id);
    const diffs = json(one.fields_json);
    for (const diff of Array.isArray(diffs) ? diffs : [])
      if (isObject(diff) && (diff.field === "state" || diff.field === "stage")) {
        const held = steps.get(id) ?? [];
        held.push({ at: Number(one.at), field: diff.field, from: diff.from, to: diff.to });
        steps.set(id, held);
      }
  }
  const dealAt = (text: unknown) =>
    String(text ?? "new")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_");
  const stageFor = (kind: string, state: unknown, deal: string) =>
    kind === "deals"
      ? state === "done"
        ? "won"
        : state === "dropped"
          ? "lost"
          : deal
      : (STAGE[kind]?.[STATES.indexOf(String(state))] ?? String(state));
  /** Each stage it was at, oldest first, and when it got there. */
  const passed = (row: Row, kind: string) => {
    const said = steps.get(String(row.record_id)) ?? [];
    const first = (field: string, last: unknown) => {
      const one = said.find((step) => step.field === field);
      return one === undefined ? last : (one.from ?? one.to ?? last);
    };
    let state = first("state", row.state);
    let deal = dealAt(first("stage", fieldOf(row, "stage")));
    const out = [{ stage: stageFor(kind, state, deal), at: Number(row.created_at) }];
    for (const moment of Map.groupBy(said, (one) => one.at).values()) {
      for (const one of moment)
        if (one.field === "state") state = one.to ?? state;
        else if (one.to != null) deal = dealAt(one.to);
      const stage = stageFor(kind, state, deal);
      if (out.at(-1)!.stage !== stage) out.push({ stage, at: moment[0]!.at });
    }
    return out;
  };

  const places = new Map<string, number>();
  const want = (
    one: Omit<Want, "place" | "cells" | "since" | "before" | "anchorDay" | "repeated"> &
      Partial<Pick<Want, "since" | "before" | "anchorDay" | "repeated">>,
    cells: Readonly<Record<string, readonly [Value, ReadonlyArray<string | Fact>]>>,
  ) => {
    const under = `${one.kind}|${one.parent === null ? "" : wants.indexOf(one.parent)}`;
    const place = places.get(under) ?? 0;
    places.set(under, place + 1);
    const made: Want = {
      since: one.at,
      before: null,
      anchorDay: null,
      repeated: false,
      ...one,
      place,
      cells: new Map(
        Object.entries(cells).map(([name, [value, from]]) => [
          name,
          {
            value,
            from: from.map((fact) =>
              typeof fact === "string" ? { row: one.row, at: fact } : fact,
            ),
          },
        ]),
      ),
    };
    wants.push(made);
    return made;
  };
  /** The field a company's own Space got for something no starter field holds. */
  const ownField = (kind: string, words: string, key: string): Field | undefined => {
    const own = Object.values(c.kinds[kind]?.fields ?? {}).filter(
      (field) => !starterFields.has(`${kind}.${field.name}`),
    );
    const named = own.filter((field) => squash(String(field.d.words ?? "")) === squash(words));
    return named.length > 1
      ? (named.find((field) => squash(field.name).startsWith(squash(key))) ?? named[0])
      : named[0];
  };
  /** An old value as a field of this type has to hold it. NaN where the field can't. */
  const cellFor = (field: Field, value: unknown, cur: string): Value => {
    switch (field.ty.t) {
      case "money":
        return isMoney(value) && value.currency === cur ? value.minor : Number.NaN;
      case "num": {
        const text = String(value);
        const whole = /^-?(0|[1-9]\d*)(\.(\d+))?$/.exec(text);
        return whole === null || (whole[3] ?? "").length > (field.d.places ?? 0)
          ? Number.NaN
          : Number(text);
      }
      case "texts":
        return Array.isArray(value) ? value.map(String) : [String(value)];
      case "files":
        return (Array.isArray(value) ? value : [value]).map(String);
      case "people":
        return (Array.isArray(value) ? value : [value]).map((one) => bare(String(one)));
      case "person":
        return bare(String(value));
      case "link": {
        const found = at.get(String(value)) ?? byKey.get(String(value));
        return found === undefined ? Number.NaN : { ref: String(found.record_id) };
      }
      default:
        return isMoney(value) || Array.isArray(value) ? inWords(value) : String(value);
    }
  };

  /** One old entry, with what is still to be claimed on it. */
  const entry = (row: Row, kind: string, cur: string) => {
    const id = String(row.record_id);
    const name = `${String(row.title)} (${String(row.key)})`;
    const own = fieldsOf.get(id)!;
    const claimed = new Map<string, string>();
    const claim = (verdict: string, facts: ReadonlyArray<string>) => {
      for (const fact of facts) {
        const was = claimed.get(fact);
        if (was !== undefined && was !== verdict)
          wrong.push(`${name}: "${fact}" is claimed twice, as ${was} and as ${verdict}`);
        claimed.set(fact, verdict);
      }
    };
    const cells: Record<string, readonly [Value, ReadonlyArray<string | Fact>]> = {};
    const is = (field: string, value: Value, ...from: ReadonlyArray<string | Fact>) => {
      cells[field] = [value, from];
      claim(
        "became",
        from.filter((one) => typeof one === "string"),
      );
    };
    const link = (record: unknown, loud = true): Value => {
      if (record == null) return null;
      if (goes(at.get(String(record)))) return { ref: String(record) };
      if (loud) lost(record, id);
      return null;
    };
    const more = (words: string, key: string, value: unknown, ...from: ReadonlyArray<string>) => {
      claim("became", from);
      if (value === null || value === undefined) return;
      const field = ownField(kind, words, key);
      if (field === undefined) wrong.push(`${name}: "${words}" is held nowhere`);
      else cells[field.name] = [cellFor(field, value, cur), from];
    };
    const text = (key: string) => s(own[key]);
    /** Text its field reads: by its one name or without its spaces, else as it was. */
    const written = (field: string, as: "place" | "tax_number", key: string) => {
      const said = text(key);
      const read = said === null ? null : readText(as, said, seller.country, true);
      if (read !== null && "say" in read)
        tell(as === "place" ? "place_unknown" : "tax_number_odd", id);
      is(field, read !== null && "value" in read ? read.value : said, `fields.${key}`);
    };
    /** A number kept as text; in words of its own when it isn't one. */
    const number = (field: string, words: string, key: string) => {
      const said = text(key);
      const fine =
        said === null ||
        (/^-?(0|[1-9]\d*)(\.\d{1,6})?$/.test(said) &&
          !/^-0(\.0+)?$/.test(said) &&
          Math.abs(Number(said)) * 1e6 <= Number.MAX_SAFE_INTEGER);
      is(field, said === null || !fine ? null : Number(said), `fields.${key}`);
      if (!fine) more(`${words}, as written`, `${field}_as_written`, said, `fields.${key}`);
    };
    const list = (key: string) => {
      const value = own[key];
      return Array.isArray(value) ? value.map(String) : [];
    };
    const money = (field: string, key: string, words: string) => {
      const value = own[key];
      const same = isMoney(value) && value.currency === cur;
      is(field, same ? value.minor : null, `fields.${key}`);
      if (!isMoney(value) || same) return;
      tell("other_currency", id);
      more(`${words}, as written`, `${field}_as_written`, cash(value.minor, value.currency));
    };
    const when = (ms: unknown, allDay: unknown) =>
      typeof ms !== "number" ? null : allDay === 1 ? day(ms) : moment(ms);
    const repeat = json(row.repeat_json);
    const rule = isObject(repeat) && isObject(repeat.rule) ? repeat.rule : undefined;
    /** How a Space repeats it, or null with what it did in words. */
    const repeats = (weeks: boolean) => {
      claim("became", ["repeat"]);
      const every = s(rule?.every);
      if (every !== null && every !== "days") return every;
      if (weeks && rule?.days === 7) return "week";
      if (weeks && rule?.days === 14) return "2 weeks";
      if (row.repeat_json !== null) {
        tell("every_few_days", id);
        const often =
          every !== "days"
            ? row.repeat_json
            : rule!.days === 1
              ? "every day"
              : `every ${String(rule!.days)} days`;
        more("Repeated", "repeated", often, "repeat");
      }
      return null;
    };
    const held = (key: string) => row[key] ?? null;
    /** What a column says when no field of this kind's own is for it. */
    const REST: Readonly<Record<string, () => void>> = {
      owner: () =>
        more(
          "Looked after by",
          "looks_after",
          ownerNew ? someone(row.owner_kind, row.owner_id) : null,
          "owner",
        ),
      waitingOn: () =>
        more(
          "Waiting on",
          "waiting_on",
          someone(row.waiting_on_kind, row.waiting_on_id),
          "waitingOn",
        ),
      party: () =>
        more(
          "Client",
          "client",
          goes(at.get(String(row.party_id))) ? row.party_id : (link(row.party_id), null),
          "party",
        ),
      project: () =>
        more(
          "Project",
          "project",
          goes(at.get(String(row.project_id))) ? row.project_id : (link(row.project_id), null),
          "project",
        ),
      category: () => more("Category", "category", row.category, "category"),
      due: () => more("Due", "due", when(row.due_at, row.due_all_day), "due"),
      date: () => more("Date", "date", when(row.date_at, row.date_all_day), "date"),
      end: () => more("Ends", "ends", when(row.end_at, 0), "end"),
      amount: () =>
        more(
          "Amount",
          "amount",
          row.amount_minor === null
            ? null
            : cash(Number(row.amount_minor), String(row.currency ?? home)),
          "amount",
        ),
      repeat: () => void repeats(false),
      sensitive: () =>
        more("Owners only", "private", row.sensitive === 1 ? "yes" : null, "sensitive"),
      repo: () => more("Repository", "repository", row.repo, "repo"),
      urgent: () => more("Urgent", "urgent", row.urgent === 1 ? "yes" : null, "urgent"),
      handedBack: () =>
        more(
          "Handed back by",
          "handed_back_by",
          someone(row.handed_back_kind, row.handed_back_id),
          "handedBack",
        ),
      steps: () => {
        const said = json(row.steps_json);
        const lines = (Array.isArray(said) ? said : []).map(
          (one: { readonly title: string; readonly done: boolean }) =>
            `${one.done ? "Done" : "To do"}: ${one.title}`,
        );
        more("Steps", "steps", lines.length === 0 ? null : lines, "steps");
      },
      cameFrom: () => {
        claim("stays", ["cameFrom"]);
        if (FACTS.cameFrom!.some((column) => held(column) !== null)) tell("came_from", id);
      },
      askedBy: () => {
        claim("stays", ["askedBy"]);
        if (row.asked_by_person_id !== null) tell("came_from", id);
      },
      // Only a task is given, marked or shared; the rest carry the scope their project or list gives.
      givenBy: () => {
        claim("stays", ["givenBy"]);
        if (row.assigned_by_person_id !== null) tell("came_from", id);
      },
      markedBy: () => claim("worked out", ["markedBy"]),
      team: () => claim("worked out", ["team"]),
      scope: () => claim("worked out", ["scope"]),
      side: () => claim("worked out", ["side"]),
      confirmed: () => claim("worked out", ["confirmed"]),
      closed: () => claim("worked out", ["closed"]),
      marks: () => claim("worked out", ["marks"]),
    };
    const ownerNew =
      someone(row.owner_kind, row.owner_id) !== someone(row.created_by_kind, row.created_by_id);
    const finish = (more_: { readonly gone?: number | null } = {}) => {
      claim("became", ["state", "added", "changed", "key"]);
      for (const fact of Object.keys(FACTS))
        if (!claimed.has(fact)) {
          if (REST[fact] === undefined) wrong.push(`${name}: nobody claims "${fact}"`);
          else REST[fact]();
        }
      const listed = new Map(listFields(String(row.register_id)).map((one) => [one.key, one]));
      for (const [key, value] of Object.entries(own)) {
        const fact = `fields.${key}`;
        if (claimed.has(fact) || value === null || OWN_MARKS.has(key)) continue;
        more(listed.get(key)?.label ?? key, key, value, fact);
      }
      const isOwn = KIND[String(row.register_id)] === undefined && row.register_id !== "goals";
      for (const [key, value] of oddOf.get(id)!)
        more(
          isOwn && kind !== "bank_lines"
            ? `${key} as written`
            : `${(kind === "bank_lines" ? undefined : listed.get(key)?.label) ?? key}, as written`,
          `${key}_as_written`,
          isTexts(value) ? value : inWords(value),
          `fields.${key}`,
        );
      const known = new Set(Object.values(FACTS).flat());
      for (const column of Object.keys(row))
        if (!known.has(column)) wrong.push(`${name}: nobody claims the column ${column}`);
      const deal = dealAt(fieldOf(row, "stage"));
      const stage =
        kind === "tasks" && own.mistaken === "yes" ? "mistake" : stageFor(kind, row.state, deal);
      const went = passed(row, kind);
      while (went.at(-1)?.stage === stage) went.pop();
      let before = went.at(-1)?.stage ?? null;
      const numbered = text("number") ?? numbers.get(id) ?? null;
      if (before === null && kind === "deals" && row.state !== "open") before = deal;
      if (before === null && stage === "void" && numbered !== null)
        before = kind === "quotes" ? "sent" : "issued";
      if (
        before === null &&
        Object.values(c.kinds[kind]?.d.moves ?? {}).some(
          (move) => move.to === "previous" && [move.from].flat().includes(stage),
        )
      )
        tell("step_before", id);
      const goesOn = cells.repeat_every?.[0] != null;
      const anchor = isObject(repeat) ? (n(repeat.dueDay) ?? n(repeat.dateDay)) : null;
      return want(
        {
          kind,
          old: id,
          parent: null,
          row: id,
          name,
          key: String(row.key),
          stage,
          cur,
          by: someone(row.created_by_kind, row.created_by_id) ?? "",
          at: Number(row.created_at),
          changed: Number(row.updated_at),
          since:
            waited.get(id) ??
            steps.get(id)?.at(-1)?.at ??
            n(row.closed_at) ??
            Number(row.created_at),
          before,
          anchorDay: goesOn ? anchor : null,
          repeated: goesOn && repeatedFrom.has(id),
          gone: more_.gone ?? null,
        },
        cells,
      );
    };
    return {
      id,
      name,
      own,
      is,
      link,
      more,
      text,
      written,
      number,
      list,
      money,
      when,
      repeats,
      claim,
      finish,
      cells,
    };
  };
  type Entry = ReturnType<typeof entry>;
  /** A part of an entry with no old id of its own. */
  const under = (
    kind: string,
    parent: Want | null,
    row: Row,
    cur: string,
    cells: Parameters<typeof want>[1],
    gone: number | null = null,
  ) =>
    want(
      {
        kind,
        old: null,
        parent,
        row: String(row.record_id),
        name: `${kind.replaceAll("_", " ")} of ${String(row.title)} (${String(row.key)})`,
        key: null,
        stage: null,
        cur,
        by: someone(row.created_by_kind, row.created_by_id) ?? "",
        at: Number(row.created_at),
        changed: Number(row.updated_at),
        gone,
      },
      cells,
    );
  const paid = (
    one: Row,
    kind: string,
    parent: Want,
    cur: string,
    cells: Parameters<typeof want>[1],
  ) =>
    want(
      {
        kind,
        old: String(one.payment_id),
        parent,
        row: String(one.record_id),
        name: `payment of ${cash(Number(one.amount_minor), String(one.currency))} on ${String(one.paid_on)}`,
        key: null,
        stage: null,
        cur,
        by: someone(one.created_by_kind, one.created_by_id) ?? "",
        at: Number(one.created_at),
        changed: n(one.voided_at) ?? Number(one.created_at),
        gone: n(one.voided_at),
      },
      cells,
    );

  /** Labels a person put on. A list that labels every entry says nothing about this one. */
  const labelled = (row: Row) =>
    row.sensitive === 1 &&
    (row.marked_by_person_id !== null ||
      (registers.get(String(row.register_id))?.row.built_in ?? 1) !== 0 ||
      registers.get(String(row.register_id))?.def.sensitive !== (true as unknown));
  const owner = (row: Row) => someone(row.owner_kind, row.owner_id);
  const notes = (row: Row) => (row.notes === "" ? null : row.notes!);
  const campaign = (one: Entry, row: Row) => {
    const source = one.text("source");
    const project = source?.startsWith(AVALON_CAMPAIGN_SOURCE)
      ? byKey.get(source.slice(AVALON_CAMPAIGN_SOURCE.length))
      : undefined;
    const known = goes(project) ? String(project.record_id) : null;
    one.is("source", known === null ? source : null, "fields.source");
    one.is("campaign", known === null ? null : { ref: known }, "fields.source");
    return row;
  };
  const advances = new Map<string, Want>();
  const receiptRows = rows.filter(
    (row) =>
      row.register_id === "receipts" &&
      goes(row) &&
      !String(row.origin_key).startsWith("receipt:payment:"),
  );
  for (const row of receiptRows) {
    if (row.amount_minor === null) {
      tell("receipt_empty", String(row.record_id));
      continue;
    }
    const cur = String(row.currency ?? home);
    const own = paymentsOn.get(String(row.record_id)) ?? [];
    const said = paymentBy.get(fieldOf(row, "payment") ?? "");
    const standing = own.find((one) => one.voided_at === null);
    const first = standing ?? said ?? own.at(-1);
    const elsewhere =
      said !== undefined && said.record_id !== row.record_id && said.voided_at === null;
    const one = under(
      "advances",
      null,
      row,
      cur,
      {
        client: [
          goes(at.get(String(row.party_id))) ? { ref: String(row.party_id) } : null,
          ["party"],
        ],
        project: [
          goes(at.get(String(row.project_id))) ? { ref: String(row.project_id) } : null,
          ["project"],
        ],
        amount: [row.amount_minor!, ["amount"]],
        arrived: [
          cur === home
            ? row.amount_minor!
            : first?.received_currency === home
              ? (first.received_minor ?? null)
              : null,
          ["amount", "payments"],
        ],
        paid_on: [
          first?.paid_on ?? day(Number(row.date_at ?? row.created_at)),
          ["payments", "date"],
        ],
        towards: [fieldOf(row, "towards"), ["fields.towards"]],
        mode: [paidHow(fieldOf(row, "mode")), ["fields.mode"]],
        reference: [fieldOf(row, "reference"), ["fields.reference"]],
        private: [yes(labelled(row)), ["sensitive"]],
      },
      standing !== undefined || elsewhere ? null : Number(row.updated_at),
    );
    advances.set(String(row.record_id), one);
    const lines = own.flatMap((pay) => {
      const plain =
        own.length === 1 &&
        pay.note === "" &&
        pay.rate === null &&
        pay.withheld === 0 &&
        pay.amount_minor === row.amount_minor &&
        pay.currency === cur &&
        (pay.received_currency === null || pay.received_currency === home);
      return plain ? [] : [paymentWords(pay)];
    });
    if (lines.length > 0) {
      const field = ownField("advances", "Payments, as written", "payments");
      if (field === undefined) wrong.push(`${one.name}: its payments are held nowhere`);
      else
        one.cells.set(field.name, {
          value: lines,
          from: [{ row: String(row.record_id), at: "payments" }],
        });
    }
  }

  const main = new Map<string, Want>();
  const paymentWants = new Map<string, Want>();
  const answers = Map.groupBy(
    yield* all("avalon_bank_statement_entries", "statement_id, row_index, seq"),
    (one) => `${one.statement_id}|${one.row_index}`,
  );
  const matchedTo = [...answers.values()].flat();
  /** A bank line and what it was matched to: the match says it, so a link beside it says nothing. */
  const bankPairs = new Set(
    matchedTo.flatMap((one) =>
      one.target_record_id === null || one.action === "ignore" || one.action === "row"
        ? []
        : [
            `${one.bank_record_id} ${one.target_record_id}`,
            `${one.target_record_id} ${one.bank_record_id}`,
          ],
    ),
  );
  const readFiles = yield* all("avalon_bank_statements", "created_at, statement_id");
  /** What the bank took for a bill in another currency, when one line alone says so. */
  const tookFor = (bill: Row) => {
    const lines = new Set<string>();
    for (const one of matchedTo) {
      if (one.target_record_id !== bill.record_id) continue;
      if (one.action !== "expense_paid" && one.action !== "expense_linked") continue;
      const file = readFiles.find((file) => file.statement_id === one.statement_id);
      if (file === undefined || file.applied_at === null || file.undone_at !== null) continue;
      const others = matchedTo.some(
        (other) =>
          other.bank_record_id === one.bank_record_id &&
          other.target_record_id !== one.target_record_id &&
          String(other.action).startsWith("expense_"),
      );
      const review = json(file.review_json);
      const said = isObject(review) && isObject(review.statement) ? review.statement.rows : [];
      const abroad = (Array.isArray(said) ? said : []).find(
        (line: { readonly index: number }) => line.index === one.row_index,
      )?.foreign as { readonly currency: string; readonly amountMinor: number } | null | undefined;
      const same =
        abroad?.currency === bill.currency &&
        abroad?.amountMinor === Math.abs(Number(bill.amount_minor));
      const linked = (links.get(String(bill.record_id)) ?? []).some(
        (link) => link.relation === "evidence" && link.target === one.bank_record_id,
      );
      if (!others && same && linked) lines.add(String(one.bank_record_id));
    }
    const line = lines.size === 1 ? at.get([...lines][0]!) : undefined;
    if (line === undefined || String(line.currency) !== home || line.amount_minor === null)
      return null;
    for (const sees of opened.values())
      if (sees.has(String(bill.record_id)) && !sees.has(String(line.record_id))) {
        tell("bank_charge", String(bill.record_id));
        return null;
      }
    return {
      row: line,
      minor: Number(line.amount_minor) * (Number(bill.amount_minor) < 0 ? -1 : 1),
    };
  };
  const paidFor = new Map<string, Want>();
  const readings = Map.groupBy(yield* all("avalon_number_values", "record_id, as_of, seq"), (one) =>
    String(one.record_id),
  );
  const checkIn = yield* playbookClientValues(orgId, "client_checkin_days");
  const team = yield* teamLists(orgId);
  for (const row of rows) {
    if (!goes(row) || row.register_id === bankId) continue;
    const register = String(row.register_id);
    const id = String(row.record_id);
    const kind = kindOf(row)!;
    const own = fieldsOf.get(id)!;
    const cur = String(
      kind === "projects"
        ? (["value", "hourlyRate", "hourlyCap", "agreedTotal"].map((key) => own[key]).find(isMoney)
            ?.currency ?? home)
        : kind === "deals"
          ? isMoney(own.value)
            ? own.value.currency
            : home
          : kind === "goals"
            ? isMoney(own.target)
              ? own.target.currency
              : home
            : MONEY_LISTS.has(register) && register !== "receipts"
              ? (row.currency ?? home)
              : KIND[register] === undefined && register !== "goals"
                ? (row.currency ?? Object.values(own).find(isMoney)?.currency ?? home)
                : home,
    );
    const one = entry(row, kind, cur);
    const number = one.text("number") ?? numbers.get(id) ?? null;
    const pages = [...new Map((papers.get(id) ?? []).map((page) => [page.file, page])).values()];
    const waits = row.state === "open";
    const file =
      one.text("file") ?? (waits ? null : (pages.filter((page) => page.sent).at(-1)?.file ?? null));
    if (PAPERS.has(String(row.register_id))) {
      const others = pages.map((page) => page.file).filter((page) => page !== file);
      if (others.length > 0) one.more("Earlier pages", "earlier_pages", others, "fields.file");
    }
    const dayOf = (ms: unknown) => (typeof ms === "number" ? day(ms) : null);
    /** A due time a day has no place for. */
    const dueTime = () => {
      if (row.due_at !== null && row.due_all_day === 0)
        one.more("Due at", "due_time", moment(Number(row.due_at)), "due");
    };
    const filed = () => {
      one.is("client", one.link(row.party_id), "party");
      one.is("project", one.link(row.project_id), "project");
    };
    const billed = () => {
      for (const [field, key] of [
        ["bill_to_name", "billToName"],
        ["bill_to_address", "billToAddress"],
        ["bill_to_tax_number", "billToTaxNumber"],
        ["bill_to_email", "billToEmail"],
      ] as const)
        one.is(field, one.text(key), `fields.${key}`);
      one.written("bill_to_place", "place", "billToPlace");
    };
    /** What it takes from the entry it belongs to is not said twice. */
    const follows = (above: Row | undefined) => {
      if (row.party_id === (above?.party_id ?? null)) one.claim("became", ["party"]);
      if (row.project_id === (above?.project_id ?? null)) one.claim("became", ["project"]);
    };
    switch (kind) {
      case "clients":
        one.is("name", row.title!, "title");
        one.is("nickname", one.text("nickname"), "fields.nickname");
        one.is("type", row.category === "vendor" ? "vendor" : "client", "category");
        one.is("prospect", yes(row.category === "prospect"), "category");
        one.is("looks_after", owner(row), "owner");
        campaign(one, row);
        one.is("tags", one.list("tags"), "fields.tags");
        one.is("terms", one.text("terms"), "fields.terms");
        one.is("terms_days", termsDays(one.text("terms")) ?? null, "fields.terms");
        one.is("address", one.text("address"), "fields.address");
        one.written("gstin", "tax_number", "gstin");
        one.is("accounts_for_tax", yes(own.accountsForTax === "true"), "fields.accountsForTax");
        one.written("place_of_supply", "place", "placeOfSupply");
        one.is("notes", notes(row), "notes");
        one.is("private", yes(row.sensitive === 1), "sensitive");
        one.is("check_in_days", checkIn.byClient[id] ?? null);
        break;
      case "contacts": {
        const both = (many: string, single: string) => {
          const several = one.list(many);
          const alone = one.text(single);
          // Two places for one thing: where the list leaves the single one out, it is said beside it.
          if (several.length > 0 && alone !== null && !several.includes(alone))
            one.more(`Other ${single}`, `other_${single}`, alone, `fields.${single}`);
          return several.length > 0 ? several : alone === null ? [] : [alone];
        };
        one.is("name", row.title!, "title");
        one.is("client", one.link(row.party_id), "party");
        one.is("job", one.text("role"), "fields.role");
        one.is("emails", both("emails", "email"), "fields.emails", "fields.email");
        one.is("phones", both("phones", "phone"), "fields.phones", "fields.phone");
        one.is("tags", one.list("tags"), "fields.tags");
        one.is("billing", yes(own.billing === "true"), "fields.billing");
        one.is("notes", notes(row), "notes");
        one.is("private", yes(row.sensitive === 1), "sensitive");
        break;
      }
      case "projects": {
        one.is("name", row.title!, "title");
        one.is("client", one.link(row.party_id), "party");
        const deal = linkedTo(row, "deals");
        one.is("deal", deal === undefined ? null : { ref: String(deal.record_id) }, "links");
        one.is("lead", owner(row), "owner");
        one.is("people", one.list("members").map(bare), "fields.members");
        one.is("target", dayOf(row.due_at), "due");
        dueTime();
        one.is("notes", notes(row), "notes");
        one.is("note_for_tasks", (yield* projectNoteOf(orgId, id))?.body ?? null, "projectNote");
        one.is("repos", one.list("repos"), "fields.repos");
        one.is("billing", one.text("billing"), "fields.billing");
        one.money("value", "value", "Value");
        one.money("hourly_rate", "hourlyRate", "Hourly rate");
        one.money("hourly_cap", "hourlyCap", "Hourly cap");
        one.money("agreed_total", "agreedTotal", "Agreed total");
        one.number("hours", "Billable hours", "billableHours");
        one.number("notice_days", "Notice", "noticeDays");
        one.is("starts", one.text("startsOn"), "fields.startsOn");
        one.is("renews", one.text("renewsOn"), "fields.renewsOn");
        one.is("campaign", yes(row.category === "campaign"), "category");
        if (row.category !== null && row.category !== "campaign")
          one.more("Category", "category", row.category, "category");
        one.is("audience", one.text("audience"), "fields.audience");
        one.is("private", yes(row.sensitive === 1), "sensitive");
        break;
      }
      case "milestones":
        one.is("name", row.title!, "title");
        one.is("project", one.link(row.project_id), "project");
        follows(at.get(String(row.project_id)) ?? { party_id: null });
        one.is("due", dayOf(row.due_at), "due");
        dueTime();
        one.is("looks_after", owner(row), "owner");
        one.is("notes", notes(row), "notes");
        one.is("private", yes(row.sensitive === 1), "sensitive");
        one.is("shared", yes(row.team_shared === 1), "team");
        break;
      case "tasks": {
        const project = at.get(String(row.project_id));
        const client = row.party_id ?? project?.party_id ?? null;
        if (row.party_id === null && client !== null) tell("project_client", id);
        const meets = row.category === "meeting" && row.due_at === null;
        const milestone = one.text("milestone");
        const deal = linkedTo(row, "deals");
        const webs = (links.get(id) ?? []).filter(
          (web) =>
            (web.kind === "url" || web.kind === "pull_request") &&
            /^https?:\/\/\S+$/.test(String(web.target)),
        );
        one.is("what", row.title!, "title");
        one.is(
          "type",
          row.category === "obligation" ? "promise" : (row.category ?? "task"),
          "category",
        );
        one.is("side", row.side!, "side");
        one.is("owner", owner(row), "owner");
        const asker =
          row.created_by_kind === "person" ? row.created_by_id! : row.asked_by_person_id!;
        one.is("asked_by", asker ?? null, "askedBy");
        if (row.created_by_kind === "person" && row.asked_by_person_id !== null)
          if (row.asked_by_person_id !== asker) tell("came_from", id);
        one.is("given_by", row.assigned_by_person_id!, "givenBy");
        one.is("with", one.list("alsoOn").map(bare), "fields.alsoOn");
        one.is(
          "due",
          meets ? one.when(row.date_at, row.date_all_day) : one.when(row.due_at, row.due_all_day),
          "due",
          ...(meets ? ["date"] : []),
        );
        one.is("urgent", yes(row.urgent === 1), "urgent");
        one.is("notes", notes(row), "notes");
        one.is("why", one.text("reason"), "fields.reason");
        one.is("promised_in", one.text("from"), "fields.from");
        const promised = one.text("promisedTo");
        one.is("promised_to", promised === null ? null : bare(promised), "fields.promisedTo");
        one.is("size", one.text("size"), "fields.size");
        one.is("waiting_on", someone(row.waiting_on_kind, row.waiting_on_id), "waitingOn");
        one.is("repo", row.repo!, "repo");
        one.is("place", one.text("where"), "fields.where");
        one.is("attending", one.list("attendees").map(bare), "fields.attendees");
        one.is("repeat_every", one.repeats(true), "repeat");
        one.is("suggested", yes(row.confirmed === 0), "confirmed");
        one.is("shared", yes(row.team_shared === 1), "team");
        one.is("private", yes(row.sensitive === 1), "sensitive");
        one.is("marked_by", row.marked_by_person_id!, "markedBy");
        one.is("ends", one.when(row.end_at, 0), "end");
        one.is("handed_back_by", someone(row.handed_back_kind, row.handed_back_id), "handedBack");
        one.is("handed_back_on", one.when(row.handed_back_at, 0), "handedBack");
        one.is(
          "client",
          one.link(client),
          "party",
          ...(row.party_id === null ? [{ row: String(row.project_id), at: "party" }] : []),
        );
        one.is("project", one.link(row.project_id), "project");
        one.is(
          "milestone",
          milestone === null ? null : one.link(byKey.get(milestone)?.record_id ?? "gone"),
          "fields.milestone",
        );
        one.is("deal", deal === undefined ? null : { ref: String(deal.record_id) }, "links");
        one.is("web_links", [...new Set(webs.map((web) => String(web.target)))], "webLinks");
        one.is(
          "related",
          (links.get(id) ?? []).flatMap((to) =>
            to.kind === "record" &&
            (to.relation === "relates" || to.relation === "parent") &&
            goes(at.get(String(to.target))) &&
            at.get(String(to.target))!.register_id === "work"
              ? [{ ref: String(to.target) }]
              : [],
          ),
          "links",
        );
        one.claim("became", ["steps", "fields.mistaken"]);
        for (const doc of ["fromDoc", "fromSection"])
          if (own[doc] != null) {
            one.claim("stays", [`fields.${doc}`]);
            tell("doc_of_promise", id);
          }
        break;
      }
      case "deals": {
        const value = own.value;
        one.is("name", row.title!, "title");
        one.is("client", one.link(row.party_id), "party");
        one.is("value", isMoney(value) ? value.minor : null, "fields.value");
        one.is("expected", dayOf(row.due_at), "due");
        dueTime();
        one.is("keeper", owner(row), "owner");
        campaign(one, row);
        one.is("notes", notes(row), "notes");
        one.is("closed_on", row.state === "open" ? null : dayOf(row.closed_at), "closed");
        one.is("lost_reason", one.text("lostReason"), "fields.lostReason");
        one.is("private", yes(row.sensitive === 1), "sensitive");
        one.claim("became", ["fields.stage", "fields.concerns"]);
        break;
      }
      case "invoices":
      case "quotes": {
        const invoice = kind === "invoices";
        const stage = stageFor(kind, row.state, "");
        one.is("number", number, "fields.number");
        one.is("what", row.title!, "title");
        filed();
        billed();
        one.is("typed_total", row.amount_minor!, "amount");
        one.money("typed_tax", "tax", "Tax");
        one.is("looks_after", owner(row), "owner");
        one.is("file", file, "fields.file");
        one.is("notes", notes(row), "notes");
        one.is("private", yes(labelled(row)), "sensitive");
        dueTime();
        if (invoice) {
          const sent = passed(row, kind).findLast((step) => step.stage === "issued");
          const quote = String(row.origin_key).startsWith("quote:")
            ? String(row.origin_key).slice(6)
            : (linkedTo(row, "quotes")?.record_id ?? null);
          one.is("quote", one.link(quote), "links");
          const went = stage === "issued" || (stage === "void" && number !== null);
          if (row.date_at === null && (went || sent !== undefined)) tell("no_issued_day", id);
          one.is(
            "issued",
            dayOf(row.date_at ?? sent?.at ?? (went ? row.created_at : null)),
            "date",
          );
          one.is("due", dayOf(row.due_at), "due");
          const client = at.get(String(row.party_id));
          const terms = goes(client) ? termsDays(fieldOf(client, "terms")) : undefined;
          const worked = row.due_at === null && terms !== undefined;
          if (worked && stage === "draft") tell("draft_terms", id);
          // With no day on it, its client's terms never gave it a due day.
          const from = row.date_at !== null && stage !== "draft";
          one.is("days_to_pay", worked && from ? terms : null, "due");
          one.is("repeat_every", one.repeats(false), "repeat");
          const stood = (paymentsOn.get(id) ?? []).reduce(
            (sum, pay) => sum + (pay.voided_at === null ? Number(pay.amount_minor) : 0),
            0,
          );
          const total = Number(row.amount_minor ?? 0);
          if (row.state === "done" && stood < total) tell("paid_short", id);
          if (["waiting", "done"].includes(String(row.state)) && stood > total)
            tell("paid_over", id);
        } else {
          one.is("dated", dayOf(row.date_at), "date");
          one.is("valid_until", dayOf(row.due_at), "due");
        }
        break;
      }
      case "credit_notes": {
        const invoice = byKey.get(one.text("invoice") ?? "");
        one.is("number", number, "fields.number");
        one.is(
          "invoice",
          one.text("invoice") === null ? null : one.link(invoice?.record_id ?? "gone"),
          "fields.invoice",
        );
        follows(invoice);
        if (
          (row.state === "waiting" || row.state === "done") &&
          goes(invoice) &&
          invoice.register_id === "invoices" &&
          !origins.has(`credit_note:${id}`)
        )
          tell("credit_differs", String(invoice.record_id));
        one.is("amount", row.amount_minor!, "amount");
        one.is("reason", one.text("reason"), "fields.reason");
        one.is("what", row.title!, "title");
        one.is("notes", notes(row), "notes");
        one.is("private", yes(labelled(row)), "sensitive");
        one.is("issued", row.state === "open" ? null : dayOf(row.date_at), "date");
        if (row.state === "open" && row.date_at !== null)
          one.more("Date", "date", one.when(row.date_at, row.date_all_day), "date");
        one.is("file", file, "fields.file");
        break;
      }
      case "receipts": {
        const advance = advances.get(id);
        const payment = paymentBy.get(one.text("payment") ?? "");
        const paidOn = payment === undefined ? undefined : at.get(String(payment.record_id));
        const onInvoice = goes(paidOn) && paidOn.register_id === "invoices" && countsHere(payment!);
        follows(advance === undefined ? paidOn : row);
        one.is("number", number, "fields.number");
        one.is("advance", advance === undefined ? null : { ref: advance }, "amount");
        one.is(
          "payment",
          advance === undefined && onInvoice ? { ref: String(payment!.payment_id) } : null,
          "fields.payment",
        );
        if (advance === undefined && !onInvoice && one.text("payment") !== null)
          lost(one.text("payment"), id);
        const invoice = one.text("invoice");
        if (invoice === "" || (invoice !== null && paidOn?.key === invoice))
          one.claim("became", ["fields.invoice"]);
        one.is("dated", dayOf(row.date_at), "date");
        one.is("what", row.title!, "title");
        one.is("towards", one.text("towards"), "fields.towards");
        one.is("mode", paidHow(one.text("mode")), "fields.mode");
        one.is("reference", one.text("reference"), "fields.reference");
        one.is("notes", notes(row), "notes");
        one.is("private", yes(labelled(row)), "sensitive");
        one.is("file", file, "fields.file");
        break;
      }
      case "expenses": {
        const mark = one.text("reimbursement");
        const known = ["owed", "repaid", "not reimbursable"].includes(mark ?? "") ? mark : null;
        const funder = one.text("fundedBy");
        const person = funder?.startsWith("person:") ? funder.slice(7) : null;
        const imported = one.text("paidPersonallyBy");
        const address = imported?.trim().toLowerCase() || null;
        const partner = person !== null || known === "owed" || known === "repaid";
        one.is("what", row.title!, "title");
        one.is("vendor", one.text("vendor"), "fields.vendor");
        one.is("supplier", one.link(row.party_id), "party");
        one.is("category", row.category!, "category");
        one.is("project", one.link(row.project_id), "project");
        one.is("amount", row.amount_minor!, "amount");
        one.money("tax", "tax", "Tax");
        one.is("bought", dayOf(row.date_at), "date");
        one.is("due", dayOf(row.due_at), "due");
        dueTime();
        one.is("paid_with", paidHow(one.text("paidWith")), "fields.paidWith");
        const by = one.text("paidBy");
        one.is("paid_by", by === null ? null : bare(by), "fields.paidBy");
        one.is(
          "funded_by",
          partner ? (person ?? address ?? "unknown") : null,
          "fields.fundedBy",
          "fields.reimbursement",
          "fields.paidPersonallyBy",
        );
        if (partner && person === null) tell("partner_unknown", id);
        one.is(
          "payback",
          !partner ? null : known === "not reimbursable" ? "not reimbursable" : "owed",
          "fields.reimbursement",
        );
        one.is("looks_after", owner(row), "owner");
        one.is("receipt", one.text("receipt"), "fields.receipt");
        one.is("notes", notes(row), "notes");
        if (imported !== null && person !== null)
          one.more("Paid personally by", "paid_personally_by", imported, "fields.paidPersonallyBy");
        if (!partner && (funder !== null || mark !== null || imported !== null)) {
          if (funder !== null) one.more("Funded by", "funded_by", funder, "fields.fundedBy");
          if (mark !== null) one.more("Payback", "payback", mark, "fields.reimbursement");
          if (imported !== null)
            one.more(
              "Paid personally by",
              "paid_personally_by",
              imported,
              "fields.paidPersonallyBy",
            );
        }
        one.is("private", yes(labelled(row)), "sensitive");
        one.is("repeat_every", one.repeats(false), "repeat");
        one.claim("became", ["fields.repaidOn"]);
        break;
      }
      case "subscriptions": {
        const cycle = one.text("billingCycle");
        const usedBy = one.text("usedBy");
        one.is("what", row.title!, "title");
        one.is("vendor", one.text("vendor"), "fields.vendor");
        one.is("used_for", one.text("usedFor"), "fields.usedFor");
        one.is("used_by", usedBy === null ? null : bare(usedBy), "fields.usedBy");
        one.is("project", one.link(row.project_id), "project");
        one.is("amount", row.amount_minor!, "amount");
        one.is("cycle", CYCLE[cycle?.toLowerCase() ?? ""] ?? null, "fields.billingCycle");
        if (cycle !== null && CYCLE[cycle.toLowerCase()] === undefined) {
          tell("billed_oddly", id);
          one.more("Billed, as written", "billed", cycle, "fields.billingCycle");
        }
        one.is("renews", dayOf(row.due_at), "due");
        dueTime();
        one.is("paid_with", paidHow(one.text("paidWith")), "fields.paidWith");
        one.is("notes", notes(row), "notes");
        one.is("private", yes(labelled(row)), "sensitive");
        break;
      }
      case "goals":
      case "numbers": {
        const measure = one.text("measure");
        const target = own.target;
        one.is("looks_after", owner(row), "owner");
        one.is("notes", notes(row), "notes");
        one.is("unit", one.text("unit"), "fields.unit");
        if (kind === "goals") {
          one.is("what", row.title!, "title");
          one.is("counts", MEASURES[measure ?? "manual"] ?? null, "fields.measure");
          if (measure !== null && MEASURES[measure] === undefined)
            one.more("Counts, as written", "counts_as_written", measure, "fields.measure");
          one.is("target_money", isMoney(target) ? target.minor : null, "fields.target");
          if (isMoney(target)) one.is("target_number", null, "fields.target");
          else one.number("target_number", "Target", "target");
          one.number("so_far", "So far", "current");
          one.is("starts", one.text("startsOn") ?? day(Number(row.created_at)), "fields.startsOn");
          one.is("due", dayOf(row.due_at), "due");
          dueTime();
          break;
        }
        one.is("name", row.title!, "title");
        one.is("from_where", one.text("source"), "fields.source");
        one.is("better", one.text("direction"), "fields.direction");
        one.number("above", "Tell me above", "above");
        one.number("below", "Tell me below", "below");
        one.is("check_every", one.text("every"), "fields.every");
        if (one.text("spec") !== null) tell("numberless_goal", id);
        one.more("The app worked it out from", "worked_out", one.text("spec"), "fields.spec");
        one.more(
          "Tracks",
          "tracks",
          measure === null || measure === "manual" ? null : (MEASURES[measure] ?? measure),
          "fields.measure",
        );
        one.more("Typed last", "current", one.text("current"), "fields.current");
        one.more("Starts", "starts", one.text("startsOn"), "fields.startsOn");
        one.more("Marked done", "was_done", row.state === "done" ? "yes" : null);
        break;
      }
      case "dates":
        one.is("what", row.title!, "title");
        one.is("sort", FILED[String(row.category).toLowerCase()] ?? row.category!, "category");
        one.is("form", one.text("form"), "fields.form");
        one.is("period", one.text("period"), "fields.period");
        one.is("due", dayOf(row.due_at), "due");
        dueTime();
        one.is("amount", row.amount_minor!, "amount");
        one.is("looks_after", owner(row), "owner");
        one.is("notes", notes(row), "notes");
        one.is("private", yes(labelled(row)), "sensitive");
        one.is("shared", yes(row.scope_id === "company"), "scope");
        one.is("repeat_every", one.repeats(false), "repeat");
        break;
      default: {
        const list = registers.get(register)!;
        const reads = team.has(register) && (list.def as { readonly team?: unknown }).team === true;
        one.is("name", row.title!, "title");
        one.is("looks_after", owner(row), "owner");
        for (const [field, value, fact] of [
          ["client", one.link(row.party_id), "party"],
          ["project", one.link(row.project_id), "project"],
          ["due", one.when(row.due_at, row.due_all_day), "due"],
          ["date", one.when(row.date_at, row.date_all_day), "date"],
          ["ends", one.when(row.end_at, row.date_all_day), "end"],
          [
            "category",
            (list.def as { categoryLabels?: Readonly<Record<string, string>> }).categoryLabels?.[
              String(row.category)
            ] ?? row.category!,
            "category",
          ],
          ["amount", row.amount_minor!, "amount"],
          ["waiting_on", someone(row.waiting_on_kind, row.waiting_on_id), "waitingOn"],
          ["repository", row.repo!, "repo"],
          ["notes", notes(row), "notes"],
        ] as const)
          one.is(field, value ?? null, fact);
        one.is("private", yes(labelled(row)), "sensitive");
        if (reads) one.is("shared", yes(row.scope_id === "company"), "scope");
        for (const [key, value] of Object.entries(own))
          if (isMoney(value) && value.currency !== cur) {
            tell("other_currency", id);
            one.more(
              `${key} as written`,
              `${key}_as_written`,
              cash(value.minor, value.currency),
              `fields.${key}`,
            );
          }
        if (row.repeat_json !== null) {
          const repeat = json(row.repeat_json) as {
            readonly rule?: { readonly every?: string; readonly days?: number };
          };
          const every = repeat?.rule?.every;
          tell("every_few_days", id);
          one.more(
            "Repeated",
            "repeated",
            every === undefined
              ? row.repeat_json
              : every === "days"
                ? `every ${repeat.rule!.days} days`
                : `every ${every}`,
            "repeat",
          );
        }
        one.claim("became", ["repeat", "steps"]);
      }
    }

    // Its links, each to a field, a named line or a leftover.
    const lines: Array<string> = [];
    const about: Array<{ readonly how: string; readonly to: string }> = [];
    for (const to of links.get(id) ?? []) {
      const says = String(to.label ?? "").trim();
      const target = String(to.target);
      if (to.chat_id !== null) tell("came_from", id);
      if (to.kind === "message" || to.kind === "worker" || to.kind === "memory") {
        tell("link_source", id);
        continue;
      }
      if (to.kind !== "record") {
        const plain = says === "" || says === target;
        if (kind === "tasks" && plain && /^https?:\/\/\S+$/.test(target)) continue;
        lines.push(plain ? target : `${says}: ${target}`);
        continue;
      }
      if (heldByDoc(to) || bankPairs.has(`${id} ${target}`)) continue;
      const other = at.get(target);
      if (!goes(other)) {
        lost(target, id);
        continue;
      }
      if (says !== "" && says !== other.key && says !== other.title) tell("link_words", id);
      const field =
        (["tasks", "projects"].includes(kind) && other.register_id === "deals") ||
        (kind === "invoices" && other.register_id === "quotes");
      if (field && linkedTo(row, String(other.register_id)) === other) continue;
      const task = other.register_id === "work";
      if (kind === "tasks") {
        if (task && (to.relation === "relates" || to.relation === "parent")) continue;
        about.push({
          how:
            { blocks: "blocks", source: "came from", evidence: "proof", attempt: "proof" }[
              String(to.relation)
            ] ?? "about",
          to: target,
        });
        continue;
      }
      about.push({ how: "", to: target });
    }
    if (kind !== "tasks" && about.length > 0) {
      const own = KIND[register] === undefined && register !== "goals";
      if (own || about.length > 1) tell("link_rest", id);
      if (!own) one.more("Linked to", "linked", about[0]!.to, "links");
    }
    if (lines.length > 0)
      one.more(kind === "tasks" ? "Links by name" : "Links", "links", lines, "webLinks");

    const made_ = one.finish();
    main.set(id, made_);
    const said = json(row.steps_json);
    const ticks = (Array.isArray(said) ? said : []) as ReadonlyArray<{
      readonly title: string;
      readonly done: boolean;
    }>;
    const isOwn = KIND[register] === undefined && register !== "goals";
    if (kind === "tasks" || isOwn)
      for (const step of ticks)
        under(isOwn ? `${kind}_steps` : "steps", made_, row, home, {
          [isOwn ? "of" : "task"]: [{ ref: made_ }, []],
          what: [step.title, ["steps"]],
          ticked: [yes(step.done === true), ["steps"]],
        });
    for (const to of kind === "tasks" ? about : [])
      under("task_links", made_, row, home, {
        task: [{ ref: made_ }, []],
        how: [to.how, ["links"]],
        record: [{ ref: to.to }, ["links"]],
      });
    if (kind === "deals")
      for (const what of one.list("concerns"))
        under("concerns", made_, row, home, {
          deal: [{ ref: made_ }, []],
          about: [what, ["fields.concerns"]],
        });
    if (kind === "invoices" || kind === "quotes") {
      const given = yield* entryInputs(orgId, String(row.key), { includeTypedDraft: true });
      const raw = Array.isArray(given.lines) ? (given.lines as ReadonlyArray<Row>) : [];
      const client = fieldsOf.get(String(row.party_id));
      const buyer = {
        number: s(client ? client.gstin : own.billToTaxNumber),
        place: s(client ? client.placeOfSupply : own.billToPlace),
      };
      const theirState = homeStateOf(buyer.number, buyer.place)?.name;
      const india = seller.country === "IN";
      const overseas = india && !buyer.number && !!buyer.place && theirState === undefined;
      const usual = india ? Number(given.gstRate ?? 18) : Number(seller.tax?.rate ?? 0);
      const noTax =
        seller.taxRegistered === false ||
        (india && !seller.gstin) ||
        (taxedByClient.get(id) ?? client?.accountsForTax === "true") ||
        (overseas && given.exportUnderLut !== false);
      const atHome = theirState !== undefined && theirState === sellsFrom;
      const priced = raw.map((line) => {
        const amount = parseAmount(String(line.rate), cur);
        return {
          line,
          qty: Number(line.quantity ?? 1),
          each:
            "money" in amount && amount.money.currency === cur ? amount.money.minor : Number.NaN,
          rate: line.taxRate == null ? usual : Number(line.taxRate),
        };
      });
      const net = priced.reduce((sum, one) => sum + Math.round(one.qty * one.each), 0);
      const byRate = [...Map.groupBy(priced, (one) => one.rate)].map(
        ([at, some]) =>
          [at, some.reduce((sum, one) => sum + Math.round(one.qty * one.each), 0)] as const,
      );
      const adds = (tax: (sum: number, at: number) => number) =>
        byRate.reduce((sum, [at, part]) => sum + tax(part, at), 0);
      const whole = adds((sum, at) => Math.round((sum * at) / 100));
      const halves = adds((sum, at) => 2 * Math.round((sum * at) / 200));
      const within = adds((sum, at) => sum - Math.round((sum * 100) / (100 + at)));
      const page = printedTax.get(id);
      const typed = own.tax;
      const known =
        isMoney(typed) && typed.currency === cur
          ? typed.minor
          : page?.total_minor === row.amount_minor && page?.currency === cur
            ? Number(page.tax_minor)
            : null;
      const plainly = seller.tax?.pricesInclude === true && !india;
      /** What each way of charging comes to, and the tax in it. */
      const sums = {
        none: [net, 0],
        halves: [net + halves, halves],
        whole: [net + whole, whole],
        within: [net, within],
      } as const;
      const first = noTax ? "none" : atHome ? "halves" : plainly ? "within" : "whole";
      const fitting = ([first, "halves", "whole", "within", "none"] as const).filter((way) => {
        const [total, tax] = sums[way];
        return (
          Number.isFinite(total) &&
          (row.amount_minor === null || total === row.amount_minor) &&
          (known === null || tax === known)
        );
      });
      const way =
        raw.length === 0 || (row.amount_minor === null && row.state !== "open")
          ? undefined
          : fitting[0];
      const taxes = way === undefined ? (known === null ? !noTax : known > 0) : way !== "none";
      const put = (field: string, value: Value) =>
        void made_.cells.set(field, { value, from: [{ row: id, at: "lines" }] });
      made_.cells.set("typed_tax", {
        value: known,
        from: [{ row: id, at: typed === undefined ? "lines" : "fields.tax" }],
      });
      put("tax_percent", taxes ? usual : 0);
      put("export_taxed", yes(taxes && overseas));
      put(
        "prices_include_tax",
        yes(way === undefined || way === "none" ? plainly : way === "within"),
      );
      put("code", seller.sac ?? null);
      put("message", s(given.notes)?.trim() || null);
      const address = s(given.billTo)?.trim();
      if (address) put("bill_to_address", address);
      if (kind === "invoices")
        // Nobody reads this today, so nobody can lose it.
        made_.cells.set("tax_parts", {
          value: (way === undefined || way === "none" ? atHome : way === "halves") ? 2 : 1,
          from: [],
        });
      else if (way === "halves" && halves !== whole && own.billToPlace == null)
        put("bill_to_place", sellsFrom);
      if (raw.length > 0 && way === undefined) tell("lines_total", id);
      if (way !== undefined && row.amount_minor === null) tell("lines_priced", id);
      if (way === undefined && known === null && row.amount_minor !== null && taxes && usual > 0)
        tell("tax_worked_out", id);
      if (way !== undefined)
        for (const { line, qty, each } of priced)
          under(kind === "invoices" ? "lines" : "quote_lines", made_, row, cur, {
            [kind === "invoices" ? "invoice" : "quote"]: [{ ref: made_ }, []],
            what: [line.description ?? null, ["lines"]],
            code: [line.sac ?? seller.sac ?? null, ["lines"]],
            qty: [qty, ["lines"]],
            unit: [line.unit ?? null, ["lines"]],
            rate: [each, ["lines"]],
            tax_percent: [
              !taxes || usual === 0 || line.taxRate == null ? null : Number(line.taxRate),
              ["lines"],
            ],
          });
    }
    for (const pay of paymentsOn.get(id) ?? []) {
      const received = pay.received_currency;
      const foreign = received !== null && received !== home;
      const reached = `(${cash(Number(pay.received_minor ?? 0), String(received))}`;
      if (kind === "invoices") {
        if (!countsHere(pay)) {
          const note = at.get(String(pay.origin_key).slice("credit_note:".length));
          const stands = goes(note) && (note.state === "waiting" || note.state === "done");
          if (pay.voided_at === null ? !stands || note.amount_minor !== pay.amount_minor : stands)
            tell("credit_differs", id);
          continue;
        }
        const receipt = /^receipt:([^:]+)/.exec(String(pay.origin_key))?.[1];
        const advance = receipt === undefined ? undefined : advances.get(receipt);
        const how =
          pay.withheld === 1 ? "tax withheld" : advance ? "from advance" : "money received";
        if (foreign) tell("foreign_receipt", id);
        paymentWants.set(
          String(pay.payment_id),
          paid(pay, "payments", made_, cur, {
            invoice: [{ ref: made_ }, []],
            how: [how, ["payments"]],
            advance: [advance === undefined ? null : { ref: advance }, ["payments"]],
            amount: [pay.amount_minor!, ["payments"]],
            arrived: [
              how !== "money received" || foreign
                ? null
                : pay.currency === home
                  ? pay.amount_minor!
                  : pay.received_minor!,
              ["payments"],
            ],
            rate_used: [pay.rate!, ["payments"]],
            paid_on: [pay.paid_on!, ["payments"]],
            note: [
              foreign ? `${pay.note} ${reached} reached the bank)`.trim() : pay.note || null,
              ["payments"],
            ],
          }),
        );
      } else if (kind === "expenses") {
        if (foreign) tell("foreign_receipt", id);
        const note = [
          pay.note,
          foreign ? `${reached} left the bank)` : "",
          pay.withheld === 1 ? "(tax held back)" : "",
        ].filter((part) => part !== "");
        const out = paid(pay, "money_out", made_, cur, {
          expense: [{ ref: made_ }, []],
          how: [
            made_.cells.get("funded_by")!.value === null ? "company paid" : "paid back",
            ["payments"],
          ],
          amount: [pay.amount_minor!, ["payments"]],
          left_bank: [
            cur === home ? pay.amount_minor! : received === home ? pay.received_minor! : null,
            ["payments"],
          ],
          paid_on: [pay.paid_on!, ["payments"]],
          rate_used: [pay.rate!, ["payments"]],
          note: [note.length === 0 ? null : note.join(" "), ["payments"]],
        });
        paymentWants.set(String(pay.payment_id), out);
        if (pay.voided_at === null) paidFor.set(id, out);
      } else if (isOwn) {
        const note = [
          pay.note,
          received === null
            ? ""
            : `${reached} reached the bank${pay.rate === null ? "" : ` at ${pay.rate}`})`,
        ].filter((part) => part !== "");
        paid(pay, `${kind}_payments`, made_, cur, {
          of: [{ ref: made_ }, []],
          amount: [pay.amount_minor!, ["payments"]],
          paid_on: [pay.paid_on!, ["payments"]],
          note: [note.length === 0 ? null : note.join(" "), ["payments"]],
          tax_held_back: [yes(pay.withheld === 1), ["payments"]],
        });
      } else if (kind !== "receipts" || !advances.has(id)) tell("payments_elsewhere", id);
    }
    if (kind === "expenses") {
      const partner = made_.cells.get("funded_by")!.value !== null;
      const repaid = one.text("reimbursement") === "repaid";
      const counted = row.state === "done" && (!partner || repaid);
      const dated =
        (partner ? one.text("repaidOn")?.slice(0, 10) : undefined) ??
        day(Number(row.date_at ?? row.created_at));
      for (const pay of paymentsOn.get(id) ?? [])
        if (
          pay.voided_at === null &&
          !(counted && String(pay.paid_on).slice(0, 7) === dated.slice(0, 7))
        )
          tell("spent_day", id);
      if (row.amount_minor === null && !["done", "dropped"].includes(String(row.state)))
        tell("no_amount", id);
      const rest =
        Number(row.amount_minor ?? 0) -
        (paymentsOn.get(id) ?? []).reduce(
          (sum, pay) => sum + (pay.voided_at === null ? Number(pay.amount_minor) : 0),
          0,
        );
      if (rest !== 0 && counted) {
        const back = partner ? (one.text("repaidOn")?.slice(0, 10) ?? null) : null;
        if (row.date_at === null || (partner && back === null)) tell("paid_no_day", id);
        const took = cur === home || (paymentsOn.get(id) ?? []).length > 0 ? null : tookFor(row);
        paidFor.set(
          id,
          under("money_out", made_, row, cur, {
            expense: [{ ref: made_ }, []],
            how: [partner ? "paid back" : "company paid", ["state"]],
            amount: [rest, ["amount"]],
            left_bank: [
              cur === home ? rest : (took?.minor ?? null),
              took === null ? ["amount"] : [{ row: String(took.row.record_id), at: "amount" }],
            ],
            paid_on: [dated, ["date", "fields.repaidOn"]],
          }),
        );
      }
    }
  }

  // What was read over time, on the number it is of; a goal's own number stands beside it.
  for (const row of rows) {
    const values = readings.get(String(row.record_id));
    if (values === undefined) continue;
    const of = main.get(String(row.record_id));
    if (of === undefined) continue;
    const isOwn = KIND[String(row.register_id)] === undefined && row.register_id !== "goals";
    if (!isOwn && row.register_id !== "goals") {
      wrong.push(`${of.name}: what was read of it is held nowhere`);
      continue;
    }
    const number =
      isOwn || of.kind === "numbers"
        ? of
        : under("numbers", null, row, home, {
            name: [row.title!, ["title"]],
            unit: [fieldOf(row, "unit"), ["fields.unit"]],
            looks_after: [owner(row), ["owner"]],
          });
    if (number !== of)
      (number as { stage: string }).stage = row.state === "open" ? "open" : "dropped";
    const kind = isOwn ? `${of.kind}_readings` : "readings";
    const text = c.kinds[kind]?.fields.value?.ty.t === "text";
    for (const one of values)
      want(
        {
          kind,
          old: null,
          parent: number,
          row: String(row.record_id),
          name: `the reading of ${String(one.as_of)} on ${of.name}`,
          key: null,
          stage: null,
          cur: home,
          by: s(one.person_id) ?? (one.agent_id === null ? "" : `agent:${one.agent_id}`),
          at: Number(one.created_at),
          changed: Number(one.created_at),
          gone: null,
        },
        {
          [isOwn ? "of" : "number"]: [{ ref: number }, []],
          [isOwn ? "day" : "at"]: [one.as_of!, ["readings"]],
          value: [text ? one.value! : Number(one.value), ["readings"]],
          source: [one.source!, ["readings"]],
        },
      );
  }

  for (const one of yield* all("avalon_client_touches", "created_at, touch_id")) {
    const client = main.get(String(one.party_id));
    if (client === undefined) continue;
    want(
      {
        kind: "touches",
        old: String(one.touch_id),
        parent: client,
        row: client.row,
        name: `a contact logged with ${client.name}`,
        key: null,
        stage: null,
        cur: home,
        by: someone(one.logged_by_kind, one.logged_by_id) ?? "",
        at: Number(one.created_at),
        changed: n(one.removed_at) ?? Number(one.created_at),
        gone: n(one.removed_at),
      },
      {
        client: [{ ref: client }, []],
        spoke: [one.person_id!, ["touches"]],
        how: [one.kind!, ["touches"]],
        at: [moment(Number(one.at)), ["touches"]],
        note: [one.note || null, ["touches"]],
        by: [someone(one.logged_by_kind, one.logged_by_id), ["touches"]],
      },
    );
  }
  const month = day(now).slice(0, 7);
  const [year, of12] = month.split("-").map(Number) as [number, number];
  const lastDay = new Map([
    [2, year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28],
    ...[4, 6, 9, 11].map((one) => [one, 30] as const),
  ]).get(of12);
  for (const one of yield* all("avalon_money_budgets", "budget_id")) {
    const id = String(one.budget_id);
    tell("budgets_monthly", id);
    if (one.project_id !== null && !goes(at.get(String(one.project_id)))) lost(one.project_id, id);
    want(
      {
        kind: "budgets",
        old: id,
        parent: null,
        row: id,
        name: `the budget ${String(one.category ?? "")}`,
        key: null,
        stage: null,
        cur: String(one.currency),
        by: someone(one.set_by_kind, one.set_by_id) ?? "",
        at: Number(one.set_at),
        changed: Number(one.set_at),
        gone: null,
      },
      {
        category: [s(one.category)?.toLowerCase() ?? null, ["budgets"]],
        project: [
          goes(at.get(String(one.project_id))) ? { ref: String(one.project_id) } : null,
          ["budgets"],
        ],
        limit: [one.limit_minor!, ["budgets"]],
        month: [`${month}-01`, []],
        month_ends: [`${month}-${lastDay ?? 31}`, []],
        every_month: ["yes", []],
      },
    );
  }

  // Bank: every line of a statement that was read, then the entries no statement speaks for.
  type Bank = {
    readonly want: Want;
    readonly name: string;
    readonly card: boolean;
    readonly cur: string;
    readonly digits: string | null;
    readonly banks: Set<string>;
    readonly numbers: Set<string>;
    /** Where its statements begin and end, by day and balance, for a file that names no account. */
    readonly ends: Set<string>;
    from: { counts: boolean; day: string };
  };
  const accounts: Array<Bank> = [];
  const plain = (text: string | null) => (text ?? "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const openAt = (one: Bank, opening: number, from: Bank["from"]) => {
    const { cells } = one.want;
    if (from.counts === one.from.counts ? from.day >= one.from.day : !from.counts) return;
    one.from = from;
    const from_ = [{ row: one.want.row, at: "bank" }];
    cells.set("opening", { value: opening, from: from_ });
    cells.set("opened_on", { value: from.day, from: from_ });
  };
  const account = (
    name: string,
    is: {
      readonly bank: string | null;
      readonly digits: string | null;
      readonly number: string | null;
      readonly card: boolean;
    },
    cur: string,
    opening: number,
    from: Bank["from"],
    ends: ReadonlyArray<string>,
    base: Pick<Want, "by" | "at" | "changed" | "row">,
  ) => {
    const bank = plain(is.bank);
    const fits = (one: Bank) => one.card === is.card && one.cur === cur;
    const known =
      accounts.find(
        (one) =>
          fits(one) &&
          ends.some((at) => one.ends.has(at)) &&
          (one.digits === null || is.digits === null),
      ) ??
      accounts.find(
        (one) =>
          fits(one) &&
          (is.digits === null
            ? one.digits === null && one.name.toLowerCase() === name.toLowerCase()
            : one.digits === is.digits &&
              (bank === "" || one.banks.size === 0 || one.banks.has(bank)) &&
              (is.number === null || one.numbers.size === 0 || one.numbers.has(is.number))),
      );
    if (known !== undefined) {
      for (const at of ends) known.ends.add(at);
      if (bank !== "") known.banks.add(bank);
      if (is.number !== null) known.numbers.add(is.number);
      openAt(known, opening, from);
      return known;
    }
    const taken = accounts.filter(
      (one) => one.digits === is.digits && one.want.cells.get("bank")?.value === is.bank,
    );
    const last =
      is.digits === null || taken.length === 0
        ? is.digits
        : taken.length === 1
          ? `${is.digits} ${is.card ? "card" : cur}`
          : `${is.digits} (${taken.length})`;
    const one: Bank = {
      want: want(
        {
          kind: "accounts",
          old: null,
          parent: null,
          name: `the account ${name}`,
          key: null,
          stage: null,
          cur,
          gone: null,
          ...base,
        },
        {
          name: [name, ["bank"]],
          bank: [is.bank, ["bank"]],
          last_digits: [last, ["bank"]],
          type: [is.card ? "card" : "account", ["bank"]],
          opening: [opening, ["bank"]],
          opened_on: [from.day, ["bank"]],
        },
      ),
      name,
      card: is.card,
      cur,
      digits: is.digits,
      banks: new Set(bank === "" ? [] : [bank]),
      numbers: new Set(is.number === null ? [] : [is.number]),
      ends: new Set(ends),
      from,
    };
    accounts.push(one);
    return one;
  };
  const answered = new Set<string>();
  /** A bank entry's own line, with everything the entry says beside it. */
  const bankLine = (
    row: Row | undefined,
    statement: Want,
    base: Pick<Want, "by" | "at" | "changed" | "row">,
    cells: Parameters<typeof want>[1],
    answered_: ReadonlyArray<Row> | "twice",
    by: string | null,
  ) => {
    const cur = statement.cur;
    let line: Want;
    const twice = answered_ === "twice";
    const answers = twice ? [] : answered_;
    const ignored =
      twice || row?.state === "dropped" || answers.some((one) => one.action === "ignore");
    const explained = row?.state === "done" || (answers.length > 0 && !ignored);
    if (row === undefined)
      line = want(
        {
          kind: "bank_lines",
          old: null,
          parent: statement,
          name: `a line of ${statement.name}`,
          key: null,
          stage: null,
          cur,
          gone: null,
          ...base,
        },
        cells,
      );
    else {
      const one = entry(row, "bank_lines", cur);
      answered.add(one.id);
      for (const [name, [value, from]] of Object.entries(cells)) one.is(name, value, ...from);
      one.claim("became", [
        "title",
        "amount",
        "date",
        "state",
        "fields.account",
        "fields.direction",
        "fields.balance",
        "fields.reference",
      ]);
      const sorted = explained && SORTS.includes(String(row.category));
      if (sorted) one.claim("became", ["category"]);
      if (ignored || explained) one.claim("became", ["notes"]);
      else one.more("Notes", "notes", notes(row), "notes");
      const webs = (links.get(one.id) ?? []).flatMap((to) =>
        to.kind === "url" || to.kind === "pull_request" ? [String(to.target)] : [],
      );
      for (const to of links.get(one.id) ?? [])
        if (
          to.kind !== "url" &&
          to.kind !== "pull_request" &&
          !heldByDoc(to) &&
          !bankPairs.has(`${one.id} ${to.target}`)
        )
          tell(to.kind === "record" ? "link_rest" : "link_source", one.id);
      if (webs.length > 0) one.more("Links", "links", webs, "webLinks");
      one.claim("worked out", ["sensitive"]);
      if ((paymentsOn.get(one.id) ?? []).length > 0) tell("payments_elsewhere", one.id);
      const whole = one.finish();
      line = Object.assign(whole, {
        parent: statement,
        stage: null,
        before: null,
        since: whole.at,
      });
      const under = `bank_lines|${wants.indexOf(statement)}`;
      places.set(under, (places.get(under) ?? 0) + 1);
    }
    if (!ignored && !explained) return;
    for (const one of ignored || answers.length === 0 ? [undefined] : answers) {
      const before = json(one?.prior_json ?? null);
      const paidBy = one?.payment_id ?? (isObject(before) ? (before.matched ?? null) : null);
      const pay = paidBy === null ? undefined : paymentWants.get(String(paidBy));
      const moneyIn = pay?.kind === "payments" ? pay : undefined;
      const moneyOut =
        moneyIn !== undefined || one === undefined
          ? undefined
          : paidBy !== null
            ? pay
            : paidFor.get(String(one.target_record_id));
      const answer = want(
        {
          kind: "explanations",
          old: null,
          parent: line,
          name: `what ${line.name} was`,
          key: null,
          stage: null,
          cur: home,
          gone: null,
          ...base,
        },
        {
          line: [{ ref: line }, []],
          how: [ignored ? "ignored" : "explained", ["bank"]],
          money_in: [moneyIn === undefined ? null : { ref: moneyIn }, ["bank"]],
          money_out: [moneyOut === undefined ? null : { ref: moneyOut }, ["bank"]],
          sort: [
            ignored
              ? null
              : SORTS.includes(String(row?.category))
                ? row!.category!
                : (ACTION_SORT[String(one?.action)] ?? "other"),
            ["bank"],
          ],
          note: [
            twice
              ? "This line is in another statement too, and counts there."
              : row === undefined
                ? null
                : notes(row),
            ["notes"],
          ],
          by: [by, ["bank"]],
        },
      );
      const target = at.get(String(one?.target_record_id));
      if (
        one !== undefined &&
        moneyIn === undefined &&
        moneyOut === undefined &&
        target !== undefined
      ) {
        const field = ownField("explanations", "Paid for", "paid_for");
        const id = String(target.record_id);
        if (!goes(target)) lost(id, id);
        else if (field === undefined) wrong.push(`${line.name}: what it paid for is held nowhere`);
        else
          answer.cells.set(field.name, {
            value: { ref: String(target.record_id) },
            from: [{ row: line.row, at: "bank" }],
          });
      }
    }
  };
  type Line = Readonly<Record<string, string | number | null>>;
  const inward = (line: Line) => line.direction === "credit";
  const bankEntries = rows.filter((row) => row.register_id === bankId && goes(row));
  /** The number at the end of an account's name, when it ends in four digits. */
  const endsIn = (text: string | null) => text?.match(/([0-9]{4})[^0-9]*$/)?.[1] ?? null;
  const reference = (text: string | number | null | undefined) =>
    plain(String(text ?? "")).replace(/^0+/, "");
  const balanceOf = (row: Row) => {
    const held = fieldsOf.get(String(row.record_id))?.balance;
    return isMoney(held) ? held.minor : null;
  };
  /** Whether an entry of the old list is this line of a file, by what both of them say. */
  const isLine = (row: Row, line: Line, said: Readonly<Record<string, unknown>>, cur: string) => {
    if (Number(row.amount_minor) !== Number(line.amountMinor) || row.date_at === null) return false;
    if (String(row.currency ?? cur) !== cur || day(Number(row.date_at)) !== line.date) return false;
    const way = fieldOf(row, "direction");
    if (way !== null && avalonBankDirection(way) !== (inward(line) ? "credit" : "debit"))
      return false;
    const [ends, number] = [endsIn(fieldOf(row, "account")), s(said.account)];
    if (ends !== null && number !== null && ends !== number) return false;
    const [a, b] = [reference(fieldOf(row, "reference")), reference(line.reference)];
    if (a !== "" && b !== "") return a === b;
    // The same sum on the same day that left the account with the same balance is one line.
    if (line.balanceMinor != null && balanceOf(row) === line.balanceMinor) return true;
    const [title, words] = [plain(String(row.title)), plain(String(line.description ?? ""))];
    return (
      String(row.origin_key).startsWith("alert:") ||
      words.includes(title.slice(0, 20)) ||
      `${title}${plain(String(row.notes ?? ""))}`.includes(words.slice(0, 20))
    );
  };
  const files = readFiles.flatMap((one) => {
    const id = String(one.statement_id);
    const review = json(one.review_json);
    const said = isObject(review) ? review.statement : undefined;
    if (one.status !== "read" || !isObject(said) || !Array.isArray(said.rows)) {
      tell("statements_unread", id);
      return [];
    }
    const cur = s(said.currency) || home;
    const read = said.rows as ReadonlyArray<Line>;
    for (const line of read)
      if (Number(line.amountMinor) <= 0) tell("bank_no_amount", `${id}#${line.index}`);
    const good = read.filter((line) => Number(line.amountMinor) > 0);
    const card = said.kind === "card";
    /** What a line does to what is ours: a card's file counts what is owed, so its sign turns. */
    const net = good.reduce(
      (sum, line) => sum + Number(line.amountMinor) * (inward(line) ? 1 : -1),
      0,
    );
    const ours = (minor: number | null) =>
      minor === null || minor === 0 ? minor : card ? -minor : minor;
    // With no closing balance printed, the last line's is it, whichever end of the file that is.
    const [top, bottom] = [read[0], read.at(-1)];
    const after = (line: Line | undefined) => ours(n(line?.balanceMinor ?? null));
    const start = (line: Line | undefined) => {
      const left = after(line);
      return left === null || line === undefined
        ? null
        : left - Number(line.amountMinor) * (inward(line) ? 1 : -1);
    };
    const down =
      start(top) !== null && after(bottom) !== null && start(top)! + net === after(bottom)!;
    const up =
      start(bottom) !== null && after(top) !== null && start(bottom)! + net === after(top)!;
    const lastFirst =
      up &&
      (!down || String(top?.date ?? "") > String(bottom?.date ?? "") || said.balanceStep === -1);
    const printed = ours(n(said.closingMinor));
    const closing =
      printed ??
      (lastFirst ? after(top) : after(bottom)) ??
      after(read.findLast((line) => n(line.balanceMinor ?? null) !== null));
    const opening =
      ours(n(said.openingMinor)) ??
      start(lastFirst ? bottom : top) ??
      (closing === null ? null : closing - net);
    const off = isObject(said.check) && said.check.status === "off";
    const adds = closing !== null && opening !== null && closing === opening + net && !off;
    const counts = one.applied_at !== null && one.undone_at === null;
    if (counts && !adds) tell("bank_unbalanced", id);
    const days = good.map((line) => String(line.date)).toSorted();
    const [first, last] = [days[0], days.at(-1)];
    const [from, until] = [s(said.from), s(said.to)];
    const starts =
      from !== null && (first === undefined || from <= first)
        ? from
        : (first ?? day(Number(one.created_at)));
    const ends = until !== null && (last === undefined || until >= last) ? until : (last ?? starts);
    const own = new Set<string>();
    /** The old list's entry of each line: the answered one, else the one that says the same. */
    const entryOf = new Map<string, string>();
    for (const line of good) {
      const [answer] = answers.get(`${id}|${line.index}`) ?? [];
      const found = at.get(String(answer?.bank_record_id));
      if (found === undefined || !goes(found)) continue;
      entryOf.set(String(line.index), String(found.record_id));
      own.add(String(found.record_id));
    }
    // A file that isn't confirmed and names no account can't say whose lines they are.
    const sure =
      one.applied_at !== null || s(said.account) !== null || said.accountId === undefined;
    for (const line of sure ? good : []) {
      if (entryOf.has(String(line.index))) continue;
      const alike = bankEntries.filter(
        (row) => !own.has(String(row.record_id)) && isLine(row, line, said, cur),
      );
      const found =
        alike.find((row) => line.balanceMinor != null && balanceOf(row) === line.balanceMinor) ??
        alike[0];
      if (found === undefined) continue;
      entryOf.set(String(line.index), String(found.record_id));
      own.add(String(found.record_id));
    }
    const stage =
      one.undone_at !== null
        ? "undone"
        : one.applied_at === null
          ? "to_check"
          : adds
            ? "confirmed"
            : "no_balance";
    return [
      {
        one,
        id,
        said,
        cur,
        card,
        good,
        net,
        ours,
        opening,
        closing,
        starts,
        ends: ends < starts ? starts : ends,
        stage,
        entryOf,
      },
    ];
  });
  // An entry two files hold is one line: where it was answered, else in one that counts, else the first.
  const homeOf = new Map<string, string>();
  const claim = (which: (file: (typeof files)[number], line: string) => boolean) => {
    for (const file of files)
      for (const [line, row] of file.entryOf)
        if (!homeOf.has(row) && which(file, line)) homeOf.set(row, `${file.id}|${line}`);
  };
  claim((file, line) => answers.has(`${file.id}|${line}`));
  claim((file) => file.stage === "confirmed");
  claim(() => true);
  for (const file of files) {
    const { one, id, said, cur, card, good, net, ours, starts, ends, stage } = file;
    const opening = file.opening ?? 0;
    const closing = file.closing ?? opening + net;
    const base = {
      row: id,
      by: s(one.applied_by) ?? "",
      at: Number(one.created_at),
      changed: Number(one.undone_at ?? one.applied_at ?? one.read_at ?? one.created_at),
    };
    const digits = s(said.account);
    const name =
      (s(one.account) === digits ? null : s(one.account)) ??
      ([said.bank, said.account].filter(Boolean).join(" ").trim() || "Bank account");
    const counts = stage === "confirmed";
    const chain = counts ? [`${opening}`, `${closing}`] : [];
    const held = account(
      name,
      { bank: s(said.bank), digits, number: s(said.accountId), card },
      cur,
      counts ? opening : 0,
      { counts, day: starts },
      chain,
      base,
    );
    const statement = want(
      {
        ...base,
        kind: "statements",
        old: null,
        parent: null,
        name: `the statement ${String(one.file_name)}`,
        key: null,
        stage,
        cur,
        since: Number(one.undone_at ?? one.applied_at ?? one.created_at),
        before: stage === "undone" ? "confirmed" : stage === "to_check" ? null : "to_check",
        gone: null,
      },
      {
        account: [{ ref: held.want }, ["bank"]],
        starts: [starts, ["bank"]],
        ends: [ends, ["bank"]],
        opening: [opening, ["bank"]],
        closing: [closing, ["bank"]],
        file: [one.attachment_id!, ["bank"]],
        looks_after: [one.applied_by!, ["bank"]],
      },
    );
    for (const line of good) {
      const index = String(line.index);
      const held = file.entryOf.get(index);
      const twice = held !== undefined && homeOf.get(held) !== `${id}|${index}`;
      if (twice) tell("bank_twice", `${id}#${index}`);
      const row = twice || held === undefined ? undefined : at.get(held);
      const own = row === undefined ? undefined : fieldsOf.get(held!);
      const mine =
        row === undefined
          ? base
          : {
              row: String(row.record_id),
              by: someone(row.created_by_kind, row.created_by_id) ?? "",
              at: Number(row.created_at),
              changed: Number(row.updated_at),
            };
      bankLine(
        row,
        statement,
        mine,
        {
          statement: [{ ref: statement }, []],
          day: [line.date!, ["bank", "date"]],
          what: [(row?.title || line.description) ?? "Bank line", ["title"]],
          direction: [inward(line) ? "in" : "out", ["bank", "fields.direction"]],
          amount: [line.amountMinor!, ["amount"]],
          balance: [
            ours(isMoney(own?.balance) ? own.balance.minor : n(line.balanceMinor ?? null)),
            ["bank", "fields.balance"],
          ],
          reference: [s(own?.reference) ?? line.reference ?? null, ["bank", "fields.reference"]],
        },
        twice
          ? "twice"
          : (answers.get(`${id}|${index}`) ?? []).filter((entry) => entry.action !== "row"),
        twice
          ? s(one.applied_by)
          : (s(one.applied_by) ?? (row === undefined ? null : mine.by || null)),
      );
    }
  }
  const loose = bankEntries.filter((row) => !answered.has(String(row.record_id)));
  for (const group of Map.groupBy(
    loose,
    (row) => `${fieldOf(row, "account") ?? "Bank account"}|${String(row.currency ?? home)}`,
  ).values()) {
    for (const row of group)
      if (Number(row.amount_minor ?? 0) <= 0) tell("bank_no_amount", String(row.record_id));
    const good = group.filter((row) => Number(row.amount_minor ?? 0) > 0);
    if (good.length === 0) continue;
    const days = good.map((row) => day(Number(row.date_at ?? row.created_at))).toSorted();
    const cur = String(good[0]!.currency ?? home);
    const name = fieldOf(good[0], "account") ?? "Bank account";
    const cameIn = (row: Row) => {
      const way = fieldOf(row, "direction");
      const says = way === null ? null : avalonBankDirection(way);
      if (says === null) tell("bank_no_direction", String(row.record_id));
      return says === "credit";
    };
    const base = {
      row: String(good[0]!.record_id),
      by: someone(good[0]!.created_by_kind, good[0]!.created_by_id) ?? "",
      at: Number(good[0]!.created_at),
      changed: Number(good.at(-1)!.updated_at),
    };
    const net = good.reduce(
      (sum, row) => sum + Number(row.amount_minor) * (cameIn(row) ? 1 : -1),
      0,
    );
    const digits = endsIn(name);
    const same = accounts.filter(
      (one) => one.cur === cur && one.digits !== null && one.digits === digits,
    );
    const held =
      (same.length === 1 ? same[0] : undefined) ??
      accounts.find((one) => one.cur === cur && one.name.toLowerCase() === name.toLowerCase()) ??
      account(
        name,
        { bank: null, digits, number: null, card: false },
        cur,
        0,
        { counts: false, day: days[0]! },
        [],
        base,
      );
    // Entries no file speaks for have no balance either, so they never count as one.
    const statement = want(
      {
        ...base,
        kind: "statements",
        old: null,
        parent: null,
        name: `the entries of ${name}`,
        key: null,
        stage: "no_balance",
        cur,
        gone: null,
      },
      {
        account: [{ ref: held.want }, ["bank"]],
        starts: [days[0]!, ["bank"]],
        ends: [days.at(-1)!, ["bank"]],
        opening: [0, []],
        closing: [net, ["bank"]],
        looks_after: [base.by || null, ["bank"]],
      },
    );
    for (const row of good) {
      const own = fieldsOf.get(String(row.record_id))!;
      const by = someone(row.created_by_kind, row.created_by_id);
      const balance = isMoney(own.balance) ? own.balance.minor : null;
      bankLine(
        row,
        statement,
        {
          row: String(row.record_id),
          by: by ?? "",
          at: Number(row.created_at),
          changed: Number(row.updated_at),
        },
        {
          statement: [{ ref: statement }, []],
          day: [day(Number(row.date_at ?? row.created_at)), ["bank", "date"]],
          what: [row.title || "Bank line", ["title"]],
          direction: [cameIn(row) ? "in" : "out", ["bank", "fields.direction"]],
          amount: [row.amount_minor!, ["amount"]],
          balance: [
            held.card && balance !== null && balance !== 0 ? -balance : balance,
            ["bank", "fields.balance"],
          ],
          reference: [s(own.reference), ["bank", "fields.reference"]],
        },
        [],
        by,
      );
    }
  }
  // A list's own rules have no place in a Space made from it.
  const RULES = "computed rollups lookups children actions check numbering remindOn".split(" ");
  for (const [register, { row, def }] of registers) {
    if (row.built_in !== 0 || register === bankId || register === "goals") continue;
    const starter = KIND[register];
    if (starter !== undefined) {
      const words = c.kinds[starter]!.d.words;
      if (words?.many !== row.name)
        wrong.push(`The list ${String(row.name)} is called ${String(words?.many)} now`);
      for (const field of listFields(register))
        if (
          // A receipt names its invoice through the payment it is for.
          !(register === "receipts" && field.key === "invoice") &&
          SHAPES[register]?.[field.key] === undefined &&
          ownField(starter, field.label, field.key) === undefined
        )
          wrong.push(`${String(row.name)}: its field ${field.label} is held nowhere`);
      continue;
    }
    const kind = kindOfList(register);
    if (kind === undefined) {
      wrong.push(`The list ${String(row.name)} has no Space`);
      continue;
    }
    if (
      RULES.some((rule) => {
        const said: unknown = def[rule];
        return Array.isArray(said) ? said.length > 0 : said !== undefined && said !== null;
      })
    )
      tell("list_rules", register);
    const made = c.kinds[kind]!;
    for (const field of listFields(register)) {
      const there = ownField(kind, field.label, field.key);
      if (there === undefined)
        wrong.push(`${String(row.name)}: its field ${field.label} is held nowhere`);
      for (const choice of field.choices ?? [])
        if (there?.d.of?.map(String).includes(choice) !== true)
          wrong.push(`${String(row.name)}: ${field.label} can't be ${choice} any more`);
    }
    const labels = def as {
      readonly categories?: unknown;
      readonly categoryLabels?: Readonly<Record<string, string>>;
      readonly states?: unknown;
      readonly stateLabels?: Readonly<Record<string, string>>;
      readonly moves?: ReadonlyArray<{ readonly from: string; readonly to: string }>;
    };
    if (labels.moves !== undefined) {
      const way = (from: string, to: string) => `${from} to ${to}`;
      const asked = new Set(labels.moves.map((move) => way(move.from, move.to)));
      const there = new Set(
        Object.values(made.d.moves ?? {}).flatMap((move) =>
          move.from.map((from) => way(from, move.to)),
        ),
      );
      if (asked.symmetricDifference(there).size > 0)
        wrong.push(`${String(row.name)}: an entry moves on another way than it did`);
    }
    for (const one of Array.isArray(labels.categories) ? labels.categories.map(String) : [])
      if (!made.fields.category?.d.of?.map(String).includes(labels.categoryLabels?.[one] ?? one))
        wrong.push(`${String(row.name)}: the category ${one} is gone`);
    for (const one of Array.isArray(labels.states) ? labels.states.map(String) : [])
      if (
        !made.stages.includes(one) ||
        (labels.stateLabels?.[one] !== undefined &&
          (made.d.stages?.[one] as { readonly words?: string } | undefined)?.words !==
            labels.stateLabels[one])
      )
        wrong.push(`${String(row.name)}: the step ${one} is gone or has another name`);
  }
  const archived = [...registers].flatMap(([register, { row }]) =>
    row.archived_at === null || row.built_in !== 0 || register === bankId
      ? []
      : (kindOfList(register) ?? []),
  );
  const lists = new Map([...kindsOfLists].map(([register, kind]) => [kind, register]));
  const listOf = (kind: string) => lists.get(kind);
  return { archived, wants, told, wrong, docLinks, listOf, stageFor, dealAt, home, zone };
});
export type OldWorld = Effect.Success<ReturnType<typeof readOld>>;

/** A credit note takes itself off its invoice, so its own payment row is no payment here. */
const countsHere = (one: Row) => !String(one.origin_key).startsWith("credit_note:");
/** Everything an old payment said, in one line. */
const paymentWords = (one: Row) =>
  [
    `${cash(Number(one.amount_minor), String(one.currency))} on ${String(one.paid_on)}`,
    ...(one.received_currency === null
      ? []
      : [
          `${cash(Number(one.received_minor ?? 0), String(one.received_currency))} reached the bank`,
        ]),
    ...(one.rate === null ? [] : [`at ${String(one.rate)}`]),
    ...(one.withheld === 1 ? ["tax held back"] : []),
    ...(one.voided_at === null ? [] : ["taken back"]),
    ...(one.note === "" ? [] : [String(one.note)]),
  ].join(", ");
