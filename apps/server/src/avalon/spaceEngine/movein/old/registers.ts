import * as AvalonShell from "./AvalonShell.ts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { typedName } from "../../../work/nameMatch.ts";
import { listSectionRefused } from "./sections.ts";
import {
  AVALON_RECORD_STATE_WORDS,
  AVALON_TASK_STATE_WORDS,
  AvalonChatError,
  AvalonCurrency,
  AvalonMoney,
  AvalonListDefinition,
  AvalonRegisterFeatures,
  NonNegativeInt,
  type AvalonRegisterAction,
  AvalonListField,
  AvalonListFieldKey,
  AvalonNumberingRule,
  type AvalonOrgId,
  type AvalonRecord,
  type AvalonRecordDetail,
  AvalonRecordState,
  AvalonRecordKey,
  isCalendarDay,
} from "@t3tools/contracts";
import { AvalonRefreshObserver } from "../../../chat/AvalonRefreshHub.ts";
import {
  fieldText,
  type FieldValue,
  isBuiltIn,
  isMoney,
  LISTS,
  PRESET_IDS,
  TEAM_LIST_RESERVED,
  type ListName,
  parseFields,
  sensitiveFields,
} from "./lists.ts";
import {
  type CompanyMoney,
  companyMoneyState,
  homeCurrency,
} from "../../../work/companyProfile.ts";
import { regionOf } from "../../../work/region.ts";
import {
  FUNDED_BY,
  fundedByRefusal,
  fundingKeyRefusal,
  REIMBURSEMENT_FIELDS,
} from "./reimbursement.ts";
import { companyRegion, NEUTRAL_PAID_WITH } from "./statementRegion.ts";
import { dayIn, isCurrency } from "../../../work/money.ts";
import { BILL_TO_FIELDS, hasBillTo } from "./billTo.ts";
import { seenBy, type AvalonViewer } from "./teamView.ts";
import { checkMoves, ListStateMove } from "./listMoves.ts";
export { isBuiltIn };

/**
 * AvalonRegisters: what a list is. Work and the light CRM are fixed in code; every other list,
 * the three presets included, is a definition stored with its register and changed only by
 * adding: a field is retired, never removed, so no entry loses a value.
 */

export type FieldDef = AvalonListField;

export type FieldType = FieldDef["type"];

export type PresetId = (typeof PRESET_IDS)[number];

const Label = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60));

const StateLabels = Schema.Struct({
  open: Schema.optional(Label),
  doing: Schema.optional(Label),
  waiting: Schema.optional(Label),
  done: Schema.optional(Label),
  dropped: Schema.optional(Label),
});

/** A list's definition as stored; its name and key prefix are the register's own columns. */
export const StoredDefinition = Schema.Struct({
  noun: Label,
  states: Schema.Array(AvalonRecordState).check(Schema.isMinLength(1)),
  stateLabels: StateLabels,
  defaultState: AvalonRecordState,
  categories: Schema.Array(Label).check(Schema.isMaxLength(30)),
  fields: Schema.Array(AvalonListField).check(Schema.isMaxLength(20)),
  remindOn: AvalonListDefinition.fields.remindOn,
  check: AvalonListDefinition.fields.check,
  sensitive: Schema.Boolean,
  /** It was sensitive when shared: stopping sharing puts the label back (`teamListChange`). */
  sharedSensitive: Schema.optional(Schema.Literal(true)),
  ...AvalonRegisterFeatures,
  visibility: AvalonListDefinition.fields.visibility,
  rollups: AvalonListDefinition.fields.rollups,
  team: AvalonListDefinition.fields.team,
  teamSince: AvalonListDefinition.fields.teamSince,
  amount: Schema.Boolean,
  currency: AvalonCurrency,
  /** Made while the company's country wasn't chosen: takes the company's currency once it is. */
  currencyPending: Schema.optional(Schema.Literal(true)),
  dueLabel: Schema.optional(Label),
  dateLabel: Schema.optional(Label),
  categoryLabels: Schema.optional(Schema.Record(Schema.String, Label)),
  /** Entries are paid over time; Invoices are whether or not this says so. */
  payments: Schema.optional(Schema.Literal(true)),
  numbering: Schema.optional(AvalonNumberingRule),
  moves: Schema.optional(
    Schema.Array(ListStateMove).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
  ),
});

export type StoredDefinition = typeof StoredDefinition.Type;

type Features = Pick<StoredDefinition, keyof typeof AvalonRegisterFeatures | "rollups">;

export function registerFeatures(input: Features): Features {
  return {
    ...(input.computed && { computed: input.computed }),
    ...(input.actions && { actions: input.actions }),
    ...(input.children && { children: input.children }),
    ...(input.lookups && { lookups: input.lookups }),
    ...(input.rollups && { rollups: input.rollups }),
    ...(input.discussion !== undefined && { discussion: input.discussion }),
    ...(input.steps !== undefined && { steps: input.steps }),
  };
}

export const hasFeatures = (input: Features) => Object.keys(registerFeatures(input)).length > 0;

const DefinitionJson = Schema.fromJsonString(StoredDefinition);

const decodeStored = Schema.decodeUnknownOption(StoredDefinition);

/** A label as one line; ones stored before control characters were refused read so too. */
const plain = (text: string) => text.replace(/\p{Cc}/gu, " ").trim();

const decodeDefinition = (json: string) =>
  Option.flatMap(
    Option.liftThrowable(() =>
      JSON.parse(json, (_key, value: unknown) =>
        typeof value === "string" ? plain(value) : value,
      ),
    )(),
    decodeStored,
  );

export const encodeDefinition = Schema.encodeEffect(DefinitionJson);

export type ListDef = StoredDefinition & {
  readonly id: string;
  readonly builtIn: ListName | null;
  readonly name: string;
  readonly prefix: string;
  readonly archivedAt: number | null;
  readonly rev: number;
};

const field = (
  key: string,
  label: string,
  type: FieldType,
  more: Partial<Omit<FieldDef, "key" | "label" | "type">> = {},
): FieldDef => ({ key, label, type, sensitive: type === "money", ...more });

const billToFields = Object.entries(BILL_TO_FIELDS).map(([key, label]) =>
  field(key, label, "text", {
    sensitive: key === "billToTaxNumber" || key === "billToEmail" || key === "billToAddress",
  }),
);

/** The three lists money and the calendar read, by these ids; each is created in chat by a yes. */
export const PRESETS: Record<
  PresetId,
  Omit<StoredDefinition, "currency"> & { name: string; prefix: string }
> = {
  expenses: {
    name: "Expenses",
    prefix: "EXP",
    noun: "expense",
    states: ["open", "done", "dropped"],
    stateLabels: { open: "To pay", done: "Paid", dropped: "Void" },
    defaultState: "done",
    categories: [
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
    ],
    fields: [
      field("vendor", "Vendor", "text"),
      field("tax", "Tax paid", "money"),
      // The company's region replaces these with its own ways (`presetFor`).
      field("paidWith", "Paid with", "choice", { choices: NEUTRAL_PAID_WITH }),
      field("paidBy", "Paid by", "person"),
      field("receipt", "Receipt", "file", { sensitive: true }),
      // Who funded it, and whether the company owes a partner back (`reimbursement.ts`).
      ...REIMBURSEMENT_FIELDS,
    ],
    sensitive: true,
    amount: true,
    dueLabel: "Due",
    dateLabel: "Paid on",
  },
  invoices: {
    name: "Invoices",
    prefix: "INV",
    noun: "invoice",
    states: ["open", "waiting", "done", "dropped"],
    stateLabels: { open: "Draft", waiting: "Issued", done: "Paid", dropped: "Void" },
    defaultState: "waiting",
    categories: [],
    fields: [
      field("number", "Invoice number", "text"),
      field("tax", "Tax", "money"),
      field("file", "Invoice file", "file", { sensitive: true }),
      ...billToFields,
    ],
    sensitive: true,
    amount: true,
    dueLabel: "Due",
    dateLabel: "Issued",
    payments: true,
    numbering: { prefix: "INV", series: "financial_year", width: 3 },
  },
  // Money received: against an invoice's payment, or an advance before any invoice exists.
  receipts: {
    name: "Receipts",
    prefix: "RCT",
    noun: "receipt",
    states: ["open", "waiting", "dropped"],
    stateLabels: { open: "Draft", waiting: "Issued", dropped: "Void" },
    defaultState: "open",
    categories: [],
    fields: [
      field("number", "Receipt number", "text"),
      field("towards", "Towards", "text"),
      field("mode", "Mode", "choice", {
        choices: ["bank transfer", "upi", "cheque", "cash", "card", "other"],
      }),
      field("reference", "Payment reference", "text"),
      field("invoice", "Invoice", "text"),
      field("payment", "Payment", "text"),
      field("file", "Receipt file", "file", { sensitive: true }),
    ],
    sensitive: true,
    amount: true,
    dueLabel: "Due",
    dateLabel: "Received on",
    numbering: { prefix: "RCT", series: "financial_year", width: 3 },
  },
  // What was offered before an invoice: numbered in its own series, valid until its due day.
  quotes: {
    name: "Quotes",
    prefix: "QT",
    noun: "quote",
    states: ["open", "waiting", "done", "dropped"],
    stateLabels: { open: "Draft", waiting: "Sent", done: "Accepted", dropped: "Void" },
    defaultState: "open",
    categories: [],
    fields: [
      field("number", "Quote number", "text"),
      field("tax", "Tax", "money"),
      field("file", "Quote file", "file", { sensitive: true }),
      ...billToFields,
    ],
    sensitive: true,
    amount: true,
    dueLabel: "Valid until",
    dateLabel: "Dated",
    numbering: { prefix: "QT", series: "financial_year", width: 3 },
  },
  dates: {
    name: "Dates",
    prefix: "DT",
    noun: "date",
    states: ["open", "doing", "waiting", "done", "dropped"],
    stateLabels: {
      open: "Upcoming",
      doing: "In progress",
      waiting: "With accountant",
      done: "Filed",
      dropped: "Not applicable",
    },
    defaultState: "open",
    // India's; `presetFor` puts each company's own country's filings in their place.
    categories: ["gst", "tds", "income tax", "company", "payroll", "renewal", "other"],
    categoryLabels: { gst: "GST", tds: "TDS" },
    fields: [field("form", "Form", "text"), field("period", "Period", "text")],
    sensitive: false,
    // A renewal's fee or a filing's tax due; most dates have none.
    amount: true,
    dueLabel: "Due",
  },
};

export const stateLabel = (def: ListDef, state: string) =>
  def.stateLabels[state as keyof ListDef["stateLabels"]] ??
  (def.id === "work" ? AVALON_TASK_STATE_WORDS : AVALON_RECORD_STATE_WORDS)[
    state as AvalonRecordState
  ] ??
  state;

/** The Dates template's categories in every country; its own filings come first. */
const DATE_CATEGORIES = ["income tax", "company", "payroll", "renewal", "other"];

/**
 * A template as a company gets it: an expense is paid the ways its country pays (`paidWith` of
 * its currency's region), and its Dates start with its country's filings. Lists already made
 * keep their choices.
 */
export const presetFor = (
  id: PresetId,
  money: Pick<CompanyMoney, "homeCurrency" | "country">,
  countryPending = false,
) => {
  const preset = PRESETS[id];
  // A company still waiting on its country has only the placeholder's, so it gets no country's ways.
  const paidWith =
    (countryPending ? undefined : companyRegion(money.homeCurrency)?.paidWith) ?? NEUTRAL_PAID_WITH;
  const filings = regionOf(money.country)?.filings ?? [];
  return {
    ...preset,
    ...(id === "dates"
      ? {
          categories: [
            ...filings.map(([key]) => key),
            ...DATE_CATEGORIES.filter((key) => filings.every(([own]) => own !== key)),
          ],
          categoryLabels: Object.fromEntries(filings),
        }
      : {}),
    fields: preset.fields.map((field) =>
      field.key === "paidWith" ? { ...field, choices: paidWith } : field,
    ),
  };
};

/** Work and the light CRM as definitions, so every list reads the same way. */
const builtInDef = (name: ListName, currency: string): ListDef => {
  const list = LISTS[name];
  const sensitive = sensitiveFields(name);
  return {
    id: name,
    builtIn: name,
    name: list.name,
    prefix: list.prefix,
    noun: list.noun,
    states: list.states,
    stateLabels: {},
    defaultState: "open",
    categories: list.categories,
    fields: list.fields.map((key) =>
      field(key, key, "text", { sensitive: sensitive.includes(key) }),
    ),
    sensitive: false,
    amount: false,
    currency,
    ...(name === "work"
      ? { dueLabel: "Due" }
      : name === "projects"
        ? { dueLabel: "Target" }
        : name === "deals"
          ? { dueLabel: "Expected" }
          : {}),
    archivedAt: null,
    rev: 1,
  };
};

const isPreset = (id: string): id is PresetId => (PRESET_IDS as ReadonlyArray<string>).includes(id);

/** An Invoices draft: not issued yet, so nobody owes it. */
export const isInvoiceDraft = (list: string, state: AvalonRecordState) =>
  list === "invoices" && state === "open";

/** Whether an entry in `state` owes its balance: not closed, and not an Invoices draft. */
export const owesIn = (def: Pick<ListDef, "id">, state: AvalonRecordState) =>
  state !== "done" && state !== "dropped" && !isInvoiceDraft(def.id, state);

/**
 * Where a new entry with no state asked for starts: an invoice is Issued once it has a number or
 * an issue day on or before today, else Draft; an expense is Paid only on or before today, else To pay.
 */
export const startState = (
  def: ListDef,
  entry: {
    readonly dateAt: number | null;
    readonly numbered: boolean;
    readonly now: number;
    readonly zone: string;
  },
): AvalonRecordState => {
  const fallback = def.states.includes("open") ? "open" : def.defaultState;
  if (def.id === "invoices" && def.defaultState === "waiting")
    return entry.numbered ||
      (entry.dateAt !== null && dayIn(entry.dateAt, entry.zone) <= dayIn(entry.now, entry.zone))
      ? "waiting"
      : fallback;
  if (def.id === "expenses" && def.defaultState === "done" && entry.dateAt !== null)
    return dayIn(entry.dateAt, entry.zone) > dayIn(entry.now, entry.zone) ? fallback : "done";
  return def.defaultState;
};

/** The state an entry paid over time returns to while something is still unpaid on it. */
export const owedState = (def: ListDef) =>
  (["waiting", "open", "doing"] as const).find((state) => def.states.includes(state));

/**
 * The state an entry with payments settles to when its amount becomes `amountMinor`: Paid when
 * that is exactly what was paid, owed again when it was Paid and something is now unpaid.
 * Undefined when no payment stands to settle it. The one rule for the write and the card.
 */
export const settledState = <S extends string>(
  def: ListDef,
  entry: { readonly state: S; readonly paid: number },
  amountMinor: number,
) => {
  if (entry.paid <= 0 || entry.state === "dropped") return undefined;
  if (amountMinor - entry.paid === 0) return def.states.includes("done") ? "done" : entry.state;
  return entry.state === "done" ? (owedState(def) ?? entry.state) : entry.state;
};

type RegisterRow = {
  readonly id: string;
  readonly name: string;
  readonly prefix: string;
  readonly definitionJson: string;
  readonly archivedAt: number | null;
  readonly rev: number;
};

const fromRow = (row: RegisterRow): ListDef | undefined =>
  Option.match(decodeDefinition(row.definitionJson), {
    onNone: () => undefined,
    onSome: (definition) => ({
      ...definition,
      // A preset list made before these existed reads as the preset does now.
      ...presetExtras(row.id, definition),
      id: row.id,
      builtIn: null,
      name: plain(row.name),
      prefix: row.prefix,
      archivedAt: row.archivedAt,
      rev: row.rev,
    }),
  });

/**
 * The labels to store from `labels`, where `null` or the category itself shows it as stored. A
 * preset's label is kept cleared as the category itself, so the preset's doesn't come back.
 */
export const storedCategoryLabels = (
  id: string,
  labels: Readonly<Record<string, string | null | undefined>>,
) =>
  Object.fromEntries(
    Object.entries(labels).flatMap(([category, label]): ReadonlyArray<[string, string]> =>
      label !== null && label !== undefined && label !== category
        ? [[category, label]]
        : isPreset(id) && PRESETS[id].categoryLabels?.[category] !== undefined
          ? [[category, category]]
          : [],
    ),
  );

/** A company's own labels for its template's categories, such as VAT, that India's template lacks. */
const ownLabels = (id: string, labels: Readonly<Record<string, string>> | undefined) => {
  const own = Object.entries(labels ?? {}).filter(
    ([category]) => !isPreset(id) || PRESETS[id].categoryLabels?.[category] === undefined,
  );
  return own.length === 0 ? {} : { categoryLabels: Object.fromEntries(own) };
};

const presetExtras = (id: string, definition: StoredDefinition) => {
  const preset = isPreset(id) ? PRESETS[id] : undefined;
  const categoryLabels = { ...preset?.categoryLabels, ...definition.categoryLabels };
  return {
    ...(Object.keys(categoryLabels).length === 0 ? {} : { categoryLabels }),
    ...(hasBillTo(id)
      ? {
          fields: [
            ...definition.fields.map((stored) =>
              billToFields.some((field) => field.key === stored.key && field.sensitive) &&
              !stored.sensitive
                ? { ...stored, sensitive: true }
                : stored,
            ),
            ...billToFields.filter(
              (field) => !definition.fields.some((stored) => stored.key === field.key),
            ),
          ],
        }
      : {}),
    ...(preset?.payments === true ? { payments: true as const } : {}),
  };
};

const registerColumns = (sql: SqlClient.SqlClient) => sql`register_id AS id, name,
  key_prefix AS prefix, definition_json AS "definitionJson", archived_at AS "archivedAt", rev`;

/** A list in this org: built in, or defined here. Another org's list reads as unknown. */
export const listDef = Effect.fn("AvalonRegisters.def")(function* (orgId: AvalonOrgId, id: string) {
  if (isBuiltIn(id)) return builtInDef(id, yield* homeCurrency(orgId));
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<RegisterRow>`SELECT ${registerColumns(sql)} FROM avalon_registers
    WHERE org_id = ${orgId} AND register_id = ${id} AND built_in = 0 ORDER BY register_id`;
  return row === undefined ? undefined : fromRow(row);
});

/** Every list this org has defined, archived ones included, by name. */
export const definedLists = Effect.fn("AvalonRegisters.defined")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<RegisterRow>`SELECT ${registerColumns(sql)} FROM avalon_registers
    WHERE org_id = ${orgId} AND built_in = 0 ORDER BY lower(name), register_id`;
  return rows.flatMap((row) => {
    const def = fromRow(row);
    return def === undefined ? [] : [def];
  });
});

/** Built-in and defined lists by id: what a read needs to show any entry in its list's terms. */
export const allLists = Effect.fn("AvalonRegisters.all")(function* (orgId: AvalonOrgId) {
  const defined = yield* definedLists(orgId);
  const home = yield* homeCurrency(orgId);
  return new Map<string, ListDef>([
    ...(Object.keys(LISTS) as Array<ListName>).map(
      (name) => [name, builtInDef(name, home)] as const,
    ),
    ...defined.map((def) => [def.id, def] as const),
  ]);
});

export const unknownList = (id: string) =>
  new AvalonChatError({
    reason: "not_found",
    message: `There is no list ${id.slice(0, 40)}. A new list is proposed with list_define first.`,
  });

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

/**
 * Whether `id` is the company's bank register: Avalon's own id, or the list Avalon marked as the bank
 * when it made or adopted it (`ensureBankList`). A name is just a name.
 */
export const isBankRegister = Effect.fn("AvalonRegisters.isBankRegister")(function* (
  orgId: AvalonOrgId,
  id: string,
) {
  if (id === "bank_transactions") return true;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ one: number }>`SELECT 1 AS one FROM avalon_registers
    WHERE org_id = ${orgId} AND register_id = ${id} AND bank_register = 1`;
  return row !== undefined;
});

/**
 * `bank` is whether the list is the bank register (`isBankRegister`): never a team list.
 * `sensitive` is a new list's: one that exists is shared by `teamListChange`.
 */
export const teamListRefusal = (id: string, bank: boolean, sensitive?: boolean) =>
  TEAM_LIST_RESERVED.includes(id) || bank
    ? invalid("A built-in list can't be opened to the team.")
    : sensitive === true
      ? invalid(
          "A sensitive list starts private. Create it first, then share it with the team; amounts stay hidden from anyone without Money.",
        )
      : undefined;

/**
 * Who sees a list: sharing opens it to entries made from now on (`teamSince`) and remembers
 * whether it was sensitive; nothing that exists is un-hidden. Applied over `next`, the definition
 * as it will be stored, so a money field added in the same change counts.
 */
export const teamListChange = <
  D extends Pick<
    StoredDefinition,
    "team" | "teamSince" | "sensitive" | "sharedSensitive" | "amount" | "fields" | "visibility"
  >,
>(
  def: Pick<StoredDefinition, "team" | "teamSince" | "sensitive" | "sharedSensitive">,
  next: D,
  team: boolean | undefined,
  now: number,
): D => {
  if (team && next.visibility?.neverTeam) return { ...next, team: false };
  if (team === undefined || team === (def.team === true)) return next;
  if (team)
    return {
      ...next,
      team,
      teamSince: now,
      sensitive: false,
      sharedSensitive: def.sensitive || def.sharedSensitive === true ? true : undefined,
    };
  return {
    ...next,
    team,
    teamSince: def.teamSince ?? null,
    // Sensitive again if it was when shared, or if it keeps amounts or money.
    sensitive:
      def.sharedSensitive === true ||
      next.sensitive ||
      next.amount ||
      next.fields.some((one) => one.type === "money"),
    sharedSensitive: undefined,
  };
};

/**
 * Once `teamListChange` is stored. Sharing touches no entry: those made before stay as hidden as
 * they were. Closing a list that is sensitive again labels every entry and takes it off the team
 * (`team_shared`). True when it
 * closed.
 */
export const followTeamChange = Effect.fn("AvalonRegisters.followTeamChange")(function* (
  orgId: AvalonOrgId,
  def: Pick<ListDef, "id" | "team">,
  next: Pick<StoredDefinition, "team" | "sensitive">,
) {
  if (next.team === undefined || next.team === (def.team === true) || next.team) return false;
  if (next.sensitive) {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_records SET sensitive = 1, team_shared = 0
      WHERE org_id = ${orgId} AND register_id = ${def.id}
        AND (sensitive = 0 OR team_shared = 1)`;
  }
  return true;
});

const isChatError = Schema.is(AvalonChatError);

export const contactField = (def: ListDef, field: FieldDef) =>
  field.contact === true ||
  def.visibility?.contactFields.includes(field.key) === true ||
  /^(email|phone)$/i.test(field.key);

/** The entry's own fields that are confidential: money, files and any marked so, plus `amount`. */
export const sensitiveKeys = (def: ListDef): ReadonlyArray<string> => [
  ...(def.amount ? ["amount"] : []),
  ...def.fields.filter((one) => one.sensitive || one.type === "money").map((one) => one.key),
];

/** The same field and history projection for the host's list, sheet and agent tools. */
export const listEntryFor = <
  T extends AvalonRecord & Partial<Pick<AvalonRecordDetail, "changes" | "payments" | "files">>,
>(
  entry: T,
  list: string,
  def: ListDef | undefined,
  money: boolean,
) => {
  if (money || TEAM_LIST_RESERVED.includes(list)) return entry;
  const secrets = new Set([
    ...(def === undefined ? Object.keys(entry.fields ?? {}) : sensitiveKeys(def)),
    "amount",
    "payment",
    "payments",
  ]);
  const {
    amount: _amount,
    balance: _balance,
    received: _received,
    tdsDeducted: _tds,
    payments: _payments,
    files: _files,
    fields,
    changes,
    ...rest
  } = entry;
  const shown =
    fields === undefined
      ? undefined
      : Object.fromEntries(Object.entries(fields).filter(([key]) => !secrets.has(key)));
  return {
    ...rest,
    ...(shown === undefined || Object.keys(shown).length === 0 ? {} : { fields: shown }),
    ...(changes === undefined
      ? {}
      : {
          changes: changes.flatMap((change) => {
            const fields = change.fields.filter((field) => !secrets.has(field.field));
            return change.kind === "updated" && fields.length === 0 ? [] : [{ ...change, fields }];
          }),
        }),
  };
};

/**
 * Whether stored values fit a defined list's fields: known, not retired unless cleared, and of
 * the field's type. Ids in them are checked against this org by `verifyRefs`.
 */
const isDisplayKey = Schema.is(AvalonRecordKey);

export const checkFields = (
  def: ListDef,
  fields: Readonly<Record<string, FieldValue | null>>,
): AvalonChatError | undefined => {
  for (const [key, value] of Object.entries(fields)) {
    const spec = def.fields.find((one) => one.key === key);
    if (spec === undefined)
      return invalid(
        `${def.name} has no field ${key.slice(0, 40)}; it has ${def.fields
          .filter((one) => one.retired !== true)
          .map((one) => one.key)
          .join(", ")}.`,
      );
    if (value === null) continue;
    if (spec.retired === true) return invalid(`${spec.label} is retired from ${def.name}.`);
    const wrong = invalid(`${spec.label} takes ${describe(spec)}.`);
    switch (spec.type) {
      case "text":
        if (typeof value !== "string" || value.length > 500) return wrong;
        break;
      case "choice":
        if (typeof value !== "string" || !(spec.choices ?? []).includes(value)) return wrong;
        break;
      case "date":
        if (typeof value !== "string" || !isFieldDate(value)) return wrong;
        break;
      case "person":
        if (typeof value !== "string" || !/^(?:person|agent):.{1,120}$/.test(value)) return wrong;
        if (def.id === "expenses" && key === FUNDED_BY) {
          const refusal = fundedByRefusal(value);
          if (refusal !== undefined) return invalid(refusal);
        }
        break;
      case "link":
        if (
          (spec.link === "list" && (!spec.linkList || isDisplayKey(value))) ||
          typeof value !== "string" ||
          value.length > 120
        )
          return wrong;
        break;
      case "money":
        if (!isMoney(value) || !isCurrency(value.currency)) return wrong;
        break;
      case "number":
        if (typeof value !== "string" || !isFieldNumber(value)) return wrong;
        break;
      case "yesno":
        if (value !== "yes" && value !== "no") return wrong;
        break;
      case "file":
        if (!Array.isArray(value) || value.length === 0 || value.length > 10) return wrong;
        break;
      default:
        return wrong;
    }
  }
  return undefined;
};

/** A number field's value as stored: plain digits, a leading minus, a decimal point. */
export const isFieldNumber = (value: string) =>
  /^-?\d{1,15}(?:\.\d{1,6})?$/.test(value) && Number.isFinite(Number(value));

const YES_NO = new Map([
  ["yes", "yes"],
  ["true", "yes"],
  ["no", "no"],
  ["false", "no"],
]);

/**
 * A number or yes/no as a person or agent writes it ("1,200.50", "Yes"), as the field stores it;
 * undefined when it isn't one.
 */
export const typedText = (type: "number" | "yesno", text: string) => {
  if (type === "yesno") return YES_NO.get(text.trim().toLowerCase());
  const number = text.replace(/[\s,]/g, "");
  return isFieldNumber(number) ? String(Number(number)) : undefined;
};

/** A date field's value: a day, or a day and a time of day in the owner's zone. */
export const isFieldDate = (value: string) =>
  isCalendarDay(value.slice(0, 10)) &&
  (value.length === 10 || /^.{10}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(value));

export const describe = (spec: FieldDef) =>
  spec.type === "choice"
    ? `one of ${(spec.choices ?? []).join(", ")}`
    : spec.type === "date"
      ? "a day such as 2026-11-20, or a day and time such as 2026-11-18T15:00"
      : spec.type === "person"
        ? '"you", "me" for whoever asked, "owner" or an agentId'
        : spec.type === "link"
          ? `a ${spec.link === "projects" ? "project" : "client"}'s key or name`
          : spec.type === "money"
            ? "an amount such as 4,200.50 or 12k"
            : spec.type === "file"
              ? "the names of files attached to this turn's messages"
              : spec.type === "number"
                ? "a number, such as 12 or 3.5"
                : spec.type === "yesno"
                  ? "yes or no"
                  : "a line of text";

/** A teammate cannot sidestep a governed transition by using the ordinary record editor.
 * The gateway supplies the key only around its preflight and its sealed write. */
export const RegisterActionKey = Context.Reference<string | undefined>("avalon/RegisterActionKey", {
  defaultValue: () => undefined,
});

const isActionMoney = Schema.is(AvalonMoney);

export function matchesActionPatch(
  { patch }: AvalonRegisterAction,
  input: { state?: unknown; fields?: unknown },
) {
  const fields = input.fields;
  return Object.entries(patch).some(([name, target]) => {
    if (name === "state") return input.state === target;
    if (!fields || typeof fields !== "object" || !Object.hasOwn(fields, name)) return false;
    const value = Reflect.get(fields, name) as unknown;
    if (typeof target === "number") return typeof value === "string" && Number(value) === target;
    if (target !== null && typeof target === "object")
      return (
        isActionMoney(value) && value.currency === target.currency && value.minor === target.minor
      );
    return value === target;
  });
}

export const RegisterLinkViewer = Context.Reference<AvalonViewer | undefined>(
  "avalon/RegisterLinkViewer",
  { defaultValue: () => undefined },
);

// Only the owner-level save that just claimed this upload may introduce it as a receipt.
// Knowing a stored file id is never enough, even inside the same company.
export const ClaimedExpenseReceipt = Context.Reference<
  { readonly orgId: AvalonOrgId; readonly id: string } | undefined
>("t3/avalon/work/ClaimedExpenseReceipt", { defaultValue: () => undefined });

/**
 * The ids a defined list's fields hold, against rows of this org, inside the caller's write:
 * a person or agent here, a client or project here, a file on a message here. A file the entry
 * already holds (`stored`) stays, also once the chat it came in was cleared.
 */
export const verifyRefs = Effect.fn("AvalonRegisters.verifyRefs")(function* (
  orgId: AvalonOrgId,
  def: ListDef,
  fields: Readonly<Record<string, FieldValue | null>>,
  stored: Readonly<Record<string, unknown>> = {},
) {
  const sql = yield* SqlClient.SqlClient;
  for (const [key, value] of Object.entries(fields)) {
    const spec = def.fields.find((one) => one.key === key);
    if (spec === undefined || value === null) continue;
    const gone = new AvalonChatError({
      reason: "not_found",
      message: `${spec.label}: no such ${spec.type === "file" ? "file" : spec.type === "person" ? "person or agent" : spec.link === "projects" ? "project" : "client"} here.`,
    });
    if (spec.type === "person" && typeof value === "string") {
      const [kind, ...rest] = value.split(":");
      const id = rest.join(":");
      const rows =
        kind === "agent"
          ? yield* sql`SELECT 1 FROM avalon_agents WHERE org_id = ${orgId} AND agent_id = ${id}`
          : yield* sql`SELECT 1 FROM avalon_people WHERE org_id = ${orgId} AND person_id = ${id}`;
      if (rows.length === 0) return yield* gone;
    }
    if (spec.type === "link" && typeof value === "string") {
      const target = spec.link === "list" ? spec.linkList : (spec.link ?? "clients");
      if (!target) return yield* gone;
      const viewer = yield* RegisterLinkViewer;
      if (spec.link === "list" && !viewer) return yield* gone;
      const rows = yield* sql`SELECT 1 FROM avalon_records r WHERE r.org_id = ${orgId}
        AND r.record_id = ${value} AND r.register_id = ${target}
        AND ${viewer ? seenBy(sql, viewer) : sql`1`}`;
      if (rows.length === 0) return yield* gone;
    }
    if (spec.type === "file" && Array.isArray(value)) {
      const held = stored[key];
      const ids = (value as ReadonlyArray<string>).filter(
        (id) => !(Array.isArray(held) && held.includes(id)),
      );
      if (ids.length === 0) continue;
      if (def.id === "expenses" && key === "receipt" && ids.length === 1) {
        const fresh = yield* ClaimedExpenseReceipt;
        if (fresh?.orgId === orgId && fresh.id === ids[0]) continue;
      }
      const rows = yield* sql`SELECT a.attachment_id FROM avalon_message_attachments a
        JOIN avalon_messages m ON m.org_id = a.org_id AND m.message_id = a.message_id
        WHERE a.org_id = ${orgId} AND a.attachment_id IN ${sql.in(ids)} AND m.status <> 'deleted'`;
      if (rows.length !== new Set(ids).size) return yield* gone;
    }
  }
});

/** How a list numbers what it issues; invoices, receipts and quotes without one take the preset's. */
export const numberingOf = (def: ListDef): AvalonNumberingRule | undefined =>
  def.numbering ??
  (def.builtIn === null && (def.id === "invoices" || def.id === "receipts" || def.id === "quotes")
    ? PRESETS[def.id].numbering
    : undefined);

export const unissuedInvoice = (def: ListDef | undefined, state: string, fieldsJson: string) =>
  def?.id === "invoices" &&
  state === "open" &&
  numberingOf(def) !== undefined &&
  (fieldText(parseFields(fieldsJson), "number") ?? "").trim() === "";

/** A draft invoice: open with no number yet, so nothing is owed and nothing can be paid on it. */
export const isUnissuedDraft = Effect.fn("AvalonRegisters.isUnissuedDraft")(function* (
  orgId: AvalonOrgId,
  entry: { readonly registerId: string; readonly state: string; readonly fieldsJson: string },
) {
  if (entry.registerId !== "invoices" || entry.state !== "open") return false;
  return unissuedInvoice(yield* listDef(orgId, "invoices"), entry.state, entry.fieldsJson);
});

// Defining a list in conversation: proposed in one turn, created from a later one the owner's
// answer in that chat woke. Proposals are by the lead and chat; nothing else creates one.

/** What a lead may propose: a new list, a preset, or fields and choices added to one. */
export type Draft = {
  readonly id: string;
  readonly name: string;
  readonly prefix: string;
  readonly definition: StoredDefinition;
};

export type Additions = Features & {
  readonly fields: ReadonlyArray<FieldDef>;
  readonly categories: ReadonlyArray<string>;
  readonly choices: Readonly<Record<string, ReadonlyArray<string>>>;
  readonly stateLabels: StoredDefinition["stateLabels"];
  readonly remindOn?: string | undefined;
  readonly check?: StoredDefinition["check"];
  readonly unwatch?: ReadonlyArray<"remindOn" | "check"> | undefined;
};

/** Shown as a section of the company's own once made, and in the phone's dock when asked. */
const Shown = {
  section: Schema.optional(Schema.Boolean),
  dock: Schema.optional(Schema.Boolean),
};

const Proposal = Schema.Union([
  Schema.TaggedStruct("new", {
    id: Schema.String,
    name: Schema.String,
    prefix: Schema.String,
    definition: StoredDefinition,
    ...Shown,
  }),
  Schema.TaggedStruct("extend", {
    ...AvalonRegisterFeatures,
    rollups: AvalonListDefinition.fields.rollups,
    registerRev: Schema.optional(NonNegativeInt),
    id: Schema.String,
    fields: Schema.Array(AvalonListField),
    categories: Schema.Array(Schema.String),
    choices: Schema.Record(Schema.String, Schema.Array(Schema.String)),
    stateLabels: StateLabels,
    team: AvalonListDefinition.fields.team,
    remindOn: AvalonListDefinition.fields.remindOn,
    check: AvalonListDefinition.fields.check,
    /** What Avalon stops watching: the reminder day, the check, or both. */
    unwatch: Schema.optional(Schema.Array(Schema.Literals(["remindOn", "check"]))),
    ...Shown,
  }),
]);

export type Proposal = typeof Proposal.Type;

const RESERVED_KEYS = new Set([
  "title",
  "state",
  "owner",
  "due",
  "date",
  "amount",
  "currency",
  "notes",
  "category",
  "client",
  "project",
  "side",
  "repeat",
  "sensitive",
  "suggested",
  "list",
  "key",
  "fields",
  "files",
  "repo",
  "waitingOn",
]);

const isFieldKey = Schema.is(AvalonListFieldKey);

/** `Paid by` is `paidBy`. */
export const keyFor = (label: string) => {
  const words = label
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9 ]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "");
  const key = words
    .map((word, index) =>
      index === 0 ? word.toLowerCase() : word[0]!.toUpperCase() + word.slice(1).toLowerCase(),
    )
    .join("")
    .replace(/^\d+/, "")
    .slice(0, 40);
  return isFieldKey(key) ? key : undefined;
};

/** `Leave requests` is `leave_requests`. */
export const idFor = (name: string) => {
  const id = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+|_+$/g, "")
    .slice(0, 40);
  return /^[a-z][a-z0-9_]{1,39}$/.test(id) ? id : undefined;
};

const prefixFor = (name: string) =>
  name
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 3) || "L";

/** Picks the first free 1–6 char prefix for a person-created list: default, longer letters, then digits. */
/** `F-…` names a file in Files wherever a key is asked for, so no list keys its entries so. */
const FILES_PREFIX = "F";

const freePrefixFor = Effect.fn("AvalonRegisters.freePrefixFor")(function* (
  orgId: AvalonOrgId,
  name: string,
  preferred?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ prefix: string }>`SELECT key_prefix AS prefix FROM avalon_registers
    WHERE org_id = ${orgId}`;
  const taken = new Set<string>([
    ...rows.map((row) => row.prefix),
    ...Object.values(LISTS).map((list) => list.prefix),
    FILES_PREFIX,
  ]);
  if (preferred !== undefined && !taken.has(preferred)) return preferred;
  const letters = name.toUpperCase().replace(/[^A-Z]/g, "") || "L";
  const base = letters.slice(0, 3);
  if (!taken.has(base)) return base;
  for (let len = 4; len <= Math.min(6, letters.length); len++) {
    const candidate = letters.slice(0, len);
    if (!taken.has(candidate)) return candidate;
  }
  for (let n = 2; n < 100_000; n++) {
    const suffix = String(n);
    const candidate = `${base.slice(0, 6 - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
  return base;
});

/** Fields valid as a set: unique keys, none reserved, choices where they belong, money sensitive. */
const checkFieldDefs = (fields: ReadonlyArray<FieldDef>): AvalonChatError | undefined => {
  const keys = new Set<string>();
  if (fields.length > 20) return invalid("A list has at most 20 fields.");
  for (const spec of fields) {
    if (RESERVED_KEYS.has(spec.key))
      return invalid(
        `${spec.label} is one of every entry's own columns (${spec.key}); use that instead of a field.`,
      );
    if (keys.has(spec.key)) return invalid(`Two fields are both ${spec.key}.`);
    keys.add(spec.key);
    if (spec.type === "choice" && (spec.choices === undefined || spec.choices.length === 0))
      return invalid(`${spec.label} is a choice: give its choices.`);
    if (spec.type !== "choice" && spec.choices !== undefined)
      return invalid(`Only a choice field has choices; ${spec.label} is ${spec.type}.`);
    if (
      (spec.link === "list") !== (spec.linkList !== undefined) ||
      (spec.linkList !== undefined && !/^[a-z][a-z0-9_]{1,39}$/.test(spec.linkList))
    )
      return invalid("Choose the target list for this link.");
    if ((spec.type === "link") !== (spec.link !== undefined))
      return invalid(`${spec.label}: a link field says whether it links clients or projects.`);
  }
  return undefined;
};

/** Adds to a definition, never takes away: new fields, categories, choices and state names. */
const extended = (def: StoredDefinition, additions: Additions) => {
  const { remindOn, check, ...kept } = def;
  const watched = {
    ...(additions.unwatch?.includes("remindOn") === true || remindOn === undefined
      ? {}
      : { remindOn }),
    ...(additions.unwatch?.includes("check") === true || check === undefined ? {} : { check }),
  };
  const fields = [...def.fields];
  for (const spec of additions.fields) {
    const existing = fields.find((one) => one.key === spec.key);
    if (existing !== undefined)
      return invalid(`${def.noun} already has ${spec.key}; add it under another name.`);
    fields.push(spec);
  }
  for (const [key, choices] of Object.entries(additions.choices)) {
    const index = fields.findIndex((one) => one.key === key);
    const spec = fields[index];
    if (spec === undefined || spec.type !== "choice")
      return invalid(`There is no choice field ${key.slice(0, 40)} to add choices to.`);
    fields[index] = { ...spec, choices: [...new Set([...(spec.choices ?? []), ...choices])] };
  }
  const next: StoredDefinition = {
    ...kept,
    ...watched,
    ...registerFeatures(additions),
    fields,
    categories: [...new Set([...def.categories, ...additions.categories])],
    stateLabels: { ...def.stateLabels, ...additions.stateLabels },
    ...(additions.remindOn === undefined ? {} : { remindOn: additions.remindOn }),
    ...(additions.check === undefined ? {} : { check: additions.check }),
  };
  return (
    checkFieldDefs(next.fields) ??
    checkWatch(next) ??
    checkMoves(next) ??
    checkFeatures(next) ??
    next
  );
};

/** What a list's entries are watched by: a date field for reminders, and one number check. */
export const checkWatch = (
  def: Pick<StoredDefinition, "fields" | "remindOn" | "check">,
): AvalonChatError | undefined => {
  const live = (key: string) => def.fields.find((one) => one.key === key && one.retired !== true);
  if (
    def.remindOn !== undefined &&
    def.remindOn !== OWN_DATE &&
    live(def.remindOn)?.type !== "date"
  )
    return invalid(
      `remindOn names a date field, the list's own date or its due day; ${def.remindOn} isn't one.`,
    );
  if (def.check === undefined) return undefined;
  const { field, below, above } = def.check;
  if (live(field)?.type !== "number")
    return invalid(`A check compares one of the list's number fields; ${field} isn't one.`);
  if ((below === undefined) === (above === undefined))
    return invalid("A check is either below or above, not both.");
  const other = below ?? above!;
  if (typeof other === "string" && (other === field || live(other)?.type !== "number"))
    return invalid(`A check compares with a number or another number field; ${other} isn't one.`);
  return undefined;
};

export function checkFeatures(def: StoredDefinition) {
  const taken = new Set(["updated", ...RESERVED_KEYS, ...def.fields.map((f) => f.key)]);
  for (const spec of def.computed ?? []) {
    if (
      taken.has(spec.name) ||
      spec.name.startsWith("xSpace") ||
      spec.args.some((arg) => typeof arg === "object" && !taken.has(arg.field))
    )
      return invalid("Use a new formula name and only earlier fields.");
    const n = spec.args.length;
    const arity =
      spec.op === "if"
        ? 3
        : spec.op === "days_since" || spec.op === "days_until" || spec.op === "is_overdue"
          ? 1
          : 2;
    if (n !== arity && !(spec.op === "round" && n === 1))
      return invalid("Check the operands of this formula.");
    taken.add(spec.name);
  }
  const conditions = new Set([
    "title",
    "state",
    "owner",
    "due",
    "updated",
    ...(def.categories.length ? ["category"] : []),
    ...(def.dateLabel !== undefined || def.remindOn === "date" ? ["date"] : []),
    ...def.fields
      .filter((f) => !f.retired && f.type !== "link" && f.type !== "file" && f.type !== "money")
      .map((f) => f.key),
    ...(def.computed ?? []).filter((f) => f.kind !== "money").map((f) => f.name),
  ]);
  const ids = new Set<string>();
  for (const action of def.actions ?? []) {
    const inputs = (action.inputs ?? []).map((i) => i.field);
    const names = [...Object.keys(action.patch), ...inputs];
    if (
      ids.has(action.id) ||
      (!names.length && !action.spawn && !action.issueNumber) ||
      new Set(names).size !== names.length ||
      inputs.includes("state") ||
      names.length > 20 ||
      names.some(
        (name) =>
          name !== "state" &&
          !def.fields.some(
            (f) => f.key === name && !f.retired && f.type !== "link" && f.type !== "file",
          ),
      ) ||
      (action.when && !conditions.has(action.when.field)) ||
      (action.whenState && !def.states.includes(action.whenState)) ||
      (action.patch.state !== undefined &&
        !def.states.some((state) => state === action.patch.state))
    )
      return invalid("Check the action's name, fields and statuses.");
    ids.add(action.id);
  }
  for (const child of def.children ?? []) {
    if (child.writable?.fields?.includes(child.via))
      return invalid("A child table cannot change its parent link.");
  }
  const names = new Set<string>();
  for (const spec of def.rollups ?? []) {
    if (
      names.has(spec.name) ||
      (!spec.op && spec.field) ||
      (spec.op && spec.op !== "count" && !spec.field) ||
      (spec.sum && (spec.field || spec.op))
    )
      return invalid("Check the rollup name and field.");
    names.add(spec.name);
  }
  return undefined;
}

/** What a proposal would make, checked now, so a yes never meets a refusal. */
const checkDraft = (draft: Draft): AvalonChatError | undefined => {
  const def = draft.definition;
  if (def.team && def.visibility?.neverTeam) return invalid("This list cannot be shared.");
  if (!def.states.includes(def.defaultState))
    return invalid(`A new ${def.noun} starts ${def.defaultState}, which the list doesn't have.`);
  if (!/^[A-Z][A-Z0-9]{0,5}$/.test(draft.prefix))
    return invalid("A key prefix is one to six capital letters or digits, such as LV.");
  // Built-in registers are written on first use, so their prefixes are reserved before then.
  if (
    isBuiltIn(draft.id) ||
    draft.prefix === FILES_PREFIX ||
    Object.values(LISTS).some((list) => list.prefix === draft.prefix)
  )
    return invalid(`The key prefix ${draft.prefix} is Avalon Flow's own. Propose another.`);
  if (!isCurrency(def.currency)) return invalid(`${def.currency} is not a currency code.`);
  const taken = draft.id === "expenses" ? fundingKeyRefusal(def.fields) : undefined;
  if (taken !== undefined) return invalid(taken);
  return checkFieldDefs(def.fields) ?? checkWatch(def) ?? checkMoves(def) ?? checkFeatures(def);
};

/** What a list is asked to be: `list_define`'s input, or an import's list. */
export type ListInput = Features & {
  /** The list's id, where the caller names it; otherwise the template's, or one from the name. */
  readonly id?: string | undefined;
  readonly template?: PresetId | undefined;
  readonly list?: string | undefined;
  readonly name?: string | undefined;
  readonly noun?: string | undefined;
  readonly prefix?: string | undefined;
  readonly visibility?: StoredDefinition["visibility"];
  readonly fields?:
    | ReadonlyArray<{
        readonly label: string;
        readonly type: FieldType;
        readonly choices?: ReadonlyArray<string> | undefined;
        readonly link?: FieldDef["link"];
        readonly linkList?: string | undefined;
        readonly contact?: boolean | undefined;
        readonly sensitive?: boolean | undefined;
      }>
    | undefined;
  readonly categories?: ReadonlyArray<string> | undefined;
  readonly states?: ReadonlyArray<AvalonRecordState> | undefined;
  readonly stateNames?: StoredDefinition["stateLabels"] | undefined;
  readonly moves?: ReadonlyArray<ListStateMove> | undefined;
  readonly amount?: boolean | undefined;
  readonly currency?: string | undefined;
  readonly sensitive?: boolean | undefined;
  readonly team?: boolean | undefined;
  readonly dueLabel?: string | undefined;
  readonly dateLabel?: string | undefined;
  readonly section?: boolean | undefined;
  readonly dock?: boolean | undefined;
  /** A date field by label or key; null stops reminding. */
  readonly remindOn?: string | null | undefined;
  /** A number field by label or key, below or above a number or another number field; null stops it. */
  readonly check?:
    | {
        readonly field: string;
        readonly below?: string | number | undefined;
        readonly above?: string | number | undefined;
      }
    | null
    | undefined;
};

/** A field the caller named by its label or its key, as its key; the name as given when none is. */
const fieldKey = (fields: ReadonlyArray<FieldDef>, named: string) =>
  fields.find(
    (one) =>
      one.key === named ||
      one.label.toLowerCase() === typedName(named) ||
      one.key === keyFor(named),
  )?.key ?? named.trim();

/**
 * `remindOn` naming each entry's own date rather than a field: `date` is every entry's own
 * column, so no field can take the key, and an older client reads it as any field key.
 */
export const OWN_DATE = "date";

/**
 * What a reminder names: a date field by label or key (a field wins), the list's own date (its
 * date label, or "date"), or its due day (its due label, or "due"), which needs nothing stored.
 */
export const remindTarget = (
  fields: ReadonlyArray<FieldDef>,
  labels: { readonly dateLabel?: string | undefined; readonly dueLabel?: string | undefined },
  named: string,
) => {
  const field = fieldKey(fields, named);
  if (fields.some((one) => one.key === field)) return field;
  // Matched as `ownColumnOf` folds a field when saving: a `Due.` field is the due day, so is `Due.`.
  const key = keyFor(plain(named));
  const names = (label: string | undefined) =>
    label !== undefined &&
    (typedName(named) === typedName(label) || (key !== undefined && key === keyFor(plain(label))));
  if (names(OWN_DATE) || names(labels.dateLabel)) return OWN_DATE;
  if (names("due") || names(labels.dueLabel)) return "due";
  return field;
};

/** The reminder field and check a call names, as the definition stores them. */
const watchOf = (
  fields: ReadonlyArray<FieldDef>,
  input: ListInput,
  labels: { readonly dateLabel?: string | undefined; readonly dueLabel?: string | undefined },
) => {
  const reminder =
    input.remindOn === undefined || input.remindOn === null
      ? undefined
      : remindTarget(fields, labels, input.remindOn);
  const other = (value: string | number | undefined) =>
    value === undefined ? undefined : typeof value === "number" ? value : fieldKey(fields, value);
  const below = other(input.check?.below);
  const above = other(input.check?.above);
  return {
    ...(reminder === undefined || reminder === "due" ? {} : { remindOn: reminder }),
    ...(input.check === undefined || input.check === null
      ? {}
      : {
          check: {
            field: fieldKey(fields, input.check.field),
            ...(below === undefined ? {} : { below }),
            ...(above === undefined ? {} : { above }),
          },
        }),
  };
};

const shownAs = (input: ListInput) => ({
  ...(input.section === true ? { section: true } : {}),
  ...(input.section === true && input.dock !== undefined ? { dock: input.dock } : {}),
});

/** Reminders and a check speak only for a list that is a section, or is asked to be one. */
export const sectionOptionsRefusal = Effect.fn("AvalonRegisters.sectionOptionsRefusal")(function* (
  orgId: AvalonOrgId,
  id: string,
  input: ListInput,
) {
  if (input.dock !== undefined && input.section !== true)
    return invalid("dock comes with section true: the phone's dock holds sections.");
  if (input.section === true) {
    const refusal = yield* AvalonShell.listDockRefusal(orgId, id, input.dock);
    return refusal === undefined ? undefined : invalid(refusal);
  }
  if ((input.remindOn ?? undefined) === undefined && (input.check ?? undefined) === undefined)
    return undefined;
  const shell = yield* AvalonShell.get(orgId);
  return shell.sections.some((one) => one.id === AvalonShell.listSectionId(id))
    ? undefined
    : invalid(
        "Avalon Flow reminds and warns only for a list shown as a section: pass section true as well.",
      );
});

/** A reminder or check on a list that can be a section asks for the section too, in the same call. */
const withWatchSection = Effect.fn("AvalonRegisters.withWatchSection")(function* (
  orgId: AvalonOrgId,
  id: string,
  input: ListInput,
  canBeSection: boolean,
) {
  const watching =
    (input.remindOn ?? undefined) !== undefined || (input.check ?? undefined) !== undefined;
  if (!canBeSection || !watching || input.section !== undefined) return input;
  const shell = yield* AvalonShell.get(orgId);
  return shell.sections.some((one) => one.id === AvalonShell.listSectionId(id))
    ? input
    : { ...input, section: true };
});

const fieldDefs = (fields: NonNullable<ListInput["fields"]>) => {
  const defs: Array<FieldDef> = [];
  for (const one of fields) {
    const label = plain(one.label);
    const key = keyFor(label);
    if (key === undefined) return invalid(`${one.label} needs a name made of letters.`);
    defs.push({
      key,
      label,
      type: one.type,
      ...(one.choices === undefined ? {} : { choices: one.choices.map(plain) }),
      ...(one.link === undefined ? {} : { link: one.link }),
      ...(one.linkList === undefined ? {} : { linkList: one.linkList }),
      ...(one.contact ? { contact: true } : {}),
      sensitive: one.type === "money" || one.type === "file" || one.sensitive === true,
    });
  }
  return defs;
};

/** The proposal a call describes: a preset with any extras, a new list, or additions to one. */
export const proposalFor = Effect.fn("AvalonRegisters.proposalFor")(function* (
  orgId: AvalonOrgId,
  input: ListInput & { readonly autoPrefix?: true },
) {
  const fields = fieldDefs(input.fields ?? []);
  if (!Array.isArray(fields)) return yield* fields;
  if (input.list !== undefined) {
    if (input.moves !== undefined)
      return yield* invalid(
        "Allowed status moves can only be set when proposing a new custom list, not when extending an existing list.",
      );
    if (input.team === true) {
      const reserved = teamListRefusal(input.list, false);
      if (reserved !== undefined) return yield* reserved;
    }
    const def = yield* listDef(orgId, input.list);
    if (def === undefined) return yield* unknownList(input.list);
    if (def.builtIn !== null)
      return yield* invalid(`${def.name} is built in; its fields are fixed.`);
    if (input.team === true) {
      const refused = teamListRefusal(def.id, yield* isBankRegister(orgId, def.id));
      if (refused !== undefined) return yield* refused;
    }
    // A field named again with new choices adds those choices to it.
    const choices: Record<string, ReadonlyArray<string>> = {};
    const added = fields.filter((one) => {
      const existing = def.fields.find((field) => field.key === one.key);
      if (existing?.type === "choice" && one.type === "choice") {
        choices[one.key] = one.choices ?? [];
        return false;
      }
      return true;
    });
    const sectionRefused = listSectionRefused({
      id: def.id,
      payments: def.payments === true ? 1 : null,
      bankRegister: (yield* isBankRegister(orgId, def.id)) ? 1 : 0,
    });
    const asked = yield* withWatchSection(orgId, def.id, input, !sectionRefused);
    const refused = yield* sectionOptionsRefusal(orgId, def.id, asked);
    if (refused !== undefined) return yield* refused;
    // A reminder on the due day stores none: the due day is sensed already.
    const onDue =
      typeof input.remindOn === "string" &&
      remindTarget([...def.fields, ...added], def, input.remindOn) === "due";
    const unwatch = [
      ...((input.remindOn === null || onDue) && def.remindOn !== undefined
        ? ["remindOn" as const]
        : []),
      ...(input.check === null && def.check !== undefined ? ["check" as const] : []),
    ];
    if (asked.section === true && sectionRefused)
      return yield* invalid(
        `${def.name} has its place in Avalon Flow already, so it can't be a section of its own.`,
      );
    const extension = {
      _tag: "extend",
      ...(hasFeatures(input) ? { registerRev: def.rev, ...registerFeatures(input) } : {}),
      id: def.id,
      fields: added,
      categories: input.categories ?? [],
      choices,
      stateLabels: input.stateNames ?? {},
      ...(input.team === true || (input.team === false && def.team === true)
        ? { team: input.team }
        : {}),
      ...watchOf([...def.fields, ...added], input, def),
      ...(unwatch.length === 0 ? {} : { unwatch }),
      ...shownAs(asked),
    } satisfies Proposal;
    const next = extended(def, extension);
    if (isChatError(next)) return yield* next;
    return extension;
  }
  const named =
    input.id ?? input.template ?? (input.name === undefined ? undefined : idFor(input.name));
  if (named === undefined)
    return yield* invalid("Name the list, start from a template, or say which list to add to.");
  if (input.team === true) {
    const reserved = teamListRefusal(named, false);
    if (reserved !== undefined) return yield* reserved;
  }
  const { pending, ...money } = yield* companyMoneyState(orgId);
  const home = money.homeCurrency;
  const preset = (PRESET_IDS as ReadonlyArray<string>).includes(named)
    ? presetFor(named as PresetId, money, pending)
    : undefined;
  if (preset === undefined && (isBuiltIn(named) || named === "docs"))
    return yield* invalid(`${input.name ?? named} is one of Avalon Flow's own lists already.`);
  const name = preset?.name ?? input.name ?? named;
  if (preset !== undefined && input.moves !== undefined)
    return yield* invalid(
      `${name} is one of Avalon Flow's own templates, so its status moves are fixed.`,
    );
  const amount = input.amount ?? preset?.amount ?? false;
  if (!amount && preset?.numbering !== undefined)
    return yield* invalid(
      `${name} entries are numbered when issued, and an issued one always carries its amount, so this list keeps amounts.`,
    );
  const states =
    input.states !== undefined
      ? [...new Set(input.states)]
      : (preset?.states ?? ["open", "done", "dropped"]);
  const listFields = [
    // A template's choice field named again with more choices keeps them, as on a list made already.
    ...(preset?.fields ?? []).map((had) => {
      const asked = fields.find((one) => one.key === had.key);
      return had.type === "choice" && asked?.type === "choice"
        ? { ...had, choices: [...new Set([...(had.choices ?? []), ...(asked.choices ?? [])])] }
        : had;
    }),
    ...fields.filter((one) => !(preset?.fields ?? []).some((field) => field.key === one.key)),
  ];
  const definition: StoredDefinition = {
    ...registerFeatures(input),
    ...(input.visibility ? { visibility: input.visibility } : {}),
    noun: input.noun ?? preset?.noun ?? name.toLowerCase().replace(/s$/, ""),
    states,
    stateLabels: { ...preset?.stateLabels, ...input.stateNames },
    defaultState:
      preset !== undefined && states.includes(preset.defaultState)
        ? preset.defaultState
        : states.includes("open")
          ? "open"
          : states[0]!,
    categories: [...new Set([...(preset?.categories ?? []), ...(input.categories ?? [])])],
    ...ownLabels(named, preset?.categoryLabels),
    fields: listFields,
    ...watchOf(listFields, input, {
      dateLabel: input.dateLabel ?? preset?.dateLabel,
      dueLabel: input.dueLabel ?? preset?.dueLabel,
    }),
    sensitive: input.sensitive ?? preset?.sensitive ?? amount,
    ...(input.team === undefined ? {} : { team: input.team }),
    amount,
    currency: input.currency ?? home,
    ...(pending && input.currency === undefined ? { currencyPending: true as const } : {}),
    ...((input.dueLabel ?? preset?.dueLabel)
      ? { dueLabel: (input.dueLabel ?? preset?.dueLabel)! }
      : {}),
    ...((input.dateLabel ?? preset?.dateLabel)
      ? { dateLabel: (input.dateLabel ?? preset?.dateLabel)! }
      : {}),
    ...(input.moves === undefined ? {} : { moves: input.moves }),
  };
  if (input.section === true && preset !== undefined)
    return yield* invalid(
      `${name} has its place in Avalon Flow already, so it can't be a section of its own.`,
    );
  const asked = yield* withWatchSection(orgId, named, input, preset === undefined);
  const sectionRefused = yield* sectionOptionsRefusal(orgId, named, asked);
  if (sectionRefused !== undefined) return yield* sectionRefused;
  if (!isCurrency(definition.currency))
    return yield* invalid(`${definition.currency} is not a currency code.`);
  const draft = {
    id: named,
    name,
    prefix:
      input.prefix ??
      (input.autoPrefix === true
        ? yield* freePrefixFor(orgId, name, preset?.prefix)
        : (preset?.prefix ?? prefixFor(name))),
    definition,
  };
  const refused =
    (definition.team === true ? teamListRefusal(named, false, definition.sensitive) : undefined) ??
    checkDraft(draft);
  if (refused !== undefined) return yield* refused;
  if ((yield* listDef(orgId, draft.id)) !== undefined)
    return yield* invalid(
      `There is already a list ${draft.name}; propose fields to add to it with list instead.`,
    );
  return { _tag: "new", ...draft, ...shownAs(asked) } satisfies Proposal;
});

/** The currency a list made now keeps; while the country isn't chosen, the company's once it is. */
export const listCurrency = Effect.fn("AvalonRegisters.listCurrency")(function* (
  orgId: AvalonOrgId,
) {
  const { pending, homeCurrency: currency } = yield* companyMoneyState(orgId);
  return pending ? { currency, currencyPending: true as const } : { currency };
});

/** Creates or extends the list `proposal` describes, now, in the caller's transaction. */
export const defineList = Effect.fn("AvalonRegisters.defineList")(function* (
  orgId: AvalonOrgId,
  proposal: Proposal,
  now: number,
  /** The owner-level person whose yes this is: it shows the list as a section when asked. */
  by?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  let closed = false;
  let shared = false;
  if (proposal._tag === "new") {
    const { currencyPending, teamSince: _teamSince, ...made } = proposal.definition;
    // A proposal from before the country was chosen, said yes to after, takes today's currency.
    const today = currencyPending === true ? yield* listCurrency(orgId) : undefined;
    const draft = {
      ...proposal,
      definition: {
        ...made,
        ...(today === undefined ? (currencyPending === true ? { currencyPending } : {}) : today),
        ...(made.team === true ? { teamSince: now } : {}),
      },
    };
    const refused =
      (made.team === true ? teamListRefusal(draft.id, false, made.sensitive) : undefined) ??
      checkDraft(draft);
    if (refused !== undefined) return yield* refused;
    const taken = yield* sql<{ id: string; prefix: string }>`SELECT register_id AS id,
        key_prefix AS prefix FROM avalon_registers WHERE org_id = ${orgId}
        AND (register_id = ${draft.id} OR key_prefix = ${draft.prefix}) ORDER BY register_id`;
    if (taken.length > 0)
      return yield* new AvalonChatError({
        reason: "conflict",
        message:
          taken[0]!.id === draft.id
            ? `There is already a list ${draft.name}. Propose adding fields to it instead.`
            : `The key prefix ${draft.prefix} is taken. Propose the list with another prefix.`,
      });
    yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in,
        created_at, definition_json, rev)
      VALUES (${orgId}, ${draft.id}, ${draft.name}, ${draft.prefix}, 0, ${now},
        ${yield* encodeDefinition(draft.definition)}, 1)`;
  } else {
    const def = yield* listDef(orgId, proposal.id);
    if (def === undefined || def.builtIn !== null) return yield* unknownList(proposal.id);
    if (proposal.team === true) {
      const refused = teamListRefusal(def.id, yield* isBankRegister(orgId, def.id));
      if (refused !== undefined) return yield* refused;
    }
    if (hasFeatures(proposal) && proposal.registerRev !== def.rev)
      return yield* invalid("This list changed. Propose the settings again.");
    const grown = extended(def, proposal);
    if (isChatError(grown)) return yield* grown;
    const next = teamListChange(def, grown, proposal.team, now);
    const taken = def.id === "expenses" ? fundingKeyRefusal(next.fields) : undefined;
    if (taken !== undefined) return yield* invalid(taken);
    yield* sql`UPDATE avalon_registers SET definition_json = ${yield* encodeDefinition(next)},
        rev = rev + 1
      WHERE org_id = ${orgId} AND register_id = ${proposal.id}`;
    closed = yield* followTeamChange(orgId, def, next);
    shared = next.team !== def.team;
  }
  if (proposal.section === true && by !== undefined)
    yield* AvalonShell.showList(orgId, proposal.id, proposal.dock, by);
  yield* (yield* AvalonRefreshObserver).touch(orgId, "workLists");
  /** `closed` when it closed a team list (`followTeamChange`); `shared` when who sees it moved. */
  return { closed, shared };
});
