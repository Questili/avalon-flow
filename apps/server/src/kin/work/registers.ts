import * as KinShell from "../shell/KinShell.ts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import {
  KIN_RECORD_STATE_WORDS,
  KIN_TASK_STATE_WORDS,
  KinChatError,
  KinCurrency,
  KinMoney,
  KinListDefinition,
  KinRegisterFeatures,
  NonNegativeInt,
  type KinRegisterAction,
  KinListField,
  KinNumberingRule,
  type KinOrgId,
  KinRecordState,
  KinRecordKey,
  isCalendarDay,
} from "@t3tools/contracts";
import { KinRefreshObserver } from "../chat/KinRefreshHub.ts";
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
import { companyMoneyState, homeCurrency } from "./companyProfile.ts";
import {
  FUNDED_BY,
  fundedByRefusal,
  fundingKeyRefusal,
  REIMBURSEMENT_FIELDS,
} from "./reimbursement.ts";
import { NEUTRAL_PAID_WITH } from "./statements/statementRegion.ts";
import { dayIn, isCurrency } from "./money.ts";
import { BILL_TO_FIELDS, hasBillTo } from "./billTo.ts";
import { seenBy, type KinViewer } from "./teamView.ts";
import { checkMoves, ListStateMove } from "./listMoves.ts";
export { isBuiltIn };

/**
 * KinRegisters: what a list is. Work and the light CRM are fixed in code; every other list,
 * the three presets included, is a definition stored with its register and changed only by
 * adding: a field is retired, never removed, so no entry loses a value.
 */

export type FieldDef = KinListField;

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
  states: Schema.Array(KinRecordState).check(Schema.isMinLength(1)),
  stateLabels: StateLabels,
  defaultState: KinRecordState,
  categories: Schema.Array(Label).check(Schema.isMaxLength(30)),
  fields: Schema.Array(KinListField).check(Schema.isMaxLength(20)),
  remindOn: KinListDefinition.fields.remindOn,
  check: KinListDefinition.fields.check,
  sensitive: Schema.Boolean,
  /** It was sensitive when shared: stopping sharing puts the label back (`teamListChange`). */
  sharedSensitive: Schema.optional(Schema.Literal(true)),
  ...KinRegisterFeatures,
  visibility: KinListDefinition.fields.visibility,
  rollups: KinListDefinition.fields.rollups,
  team: KinListDefinition.fields.team,
  teamSince: KinListDefinition.fields.teamSince,
  amount: Schema.Boolean,
  currency: KinCurrency,
  /** Made while the company's country wasn't chosen: takes the company's currency once it is. */
  currencyPending: Schema.optional(Schema.Literal(true)),
  dueLabel: Schema.optional(Label),
  dateLabel: Schema.optional(Label),
  categoryLabels: Schema.optional(Schema.Record(Schema.String, Label)),
  /** Entries are paid over time; Invoices are whether or not this says so. */
  payments: Schema.optional(Schema.Literal(true)),
  numbering: Schema.optional(KinNumberingRule),
  moves: Schema.optional(
    Schema.Array(ListStateMove).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
  ),
});

export type StoredDefinition = typeof StoredDefinition.Type;

type Features = Pick<StoredDefinition, keyof typeof KinRegisterFeatures | "rollups">;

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
  (def.id === "work" ? KIN_TASK_STATE_WORDS : KIN_RECORD_STATE_WORDS)[state as KinRecordState] ??
  state;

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
): KinRecordState => {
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
export const listDef = Effect.fn("KinRegisters.def")(function* (orgId: KinOrgId, id: string) {
  if (isBuiltIn(id)) return builtInDef(id, yield* homeCurrency(orgId));
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<RegisterRow>`SELECT ${registerColumns(sql)} FROM kin_registers
    WHERE org_id = ${orgId} AND register_id = ${id} AND built_in = 0 ORDER BY register_id`;
  return row === undefined ? undefined : fromRow(row);
});

/** Every list this org has defined, archived ones included, by name. */
export const definedLists = Effect.fn("KinRegisters.defined")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<RegisterRow>`SELECT ${registerColumns(sql)} FROM kin_registers
    WHERE org_id = ${orgId} AND built_in = 0 ORDER BY lower(name), register_id`;
  return rows.flatMap((row) => {
    const def = fromRow(row);
    return def === undefined ? [] : [def];
  });
});

/** Built-in and defined lists by id: what a read needs to show any entry in its list's terms. */
export const allLists = Effect.fn("KinRegisters.all")(function* (orgId: KinOrgId) {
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
  new KinChatError({
    reason: "not_found",
    message: `There is no list ${id.slice(0, 40)}. A new list is proposed with list_define first.`,
  });

const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });

/**
 * Whether `id` is the company's bank register: Kin's own id, or the list Kin marked as the bank
 * when it made or adopted it (`ensureBankList`). A name is just a name.
 */
export const isBankRegister = Effect.fn("KinRegisters.isBankRegister")(function* (
  orgId: KinOrgId,
  id: string,
) {
  if (id === "bank_transactions") return true;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ one: number }>`SELECT 1 AS one FROM kin_registers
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
export const followTeamChange = Effect.fn("KinRegisters.followTeamChange")(function* (
  orgId: KinOrgId,
  def: Pick<ListDef, "id" | "team">,
  next: Pick<StoredDefinition, "team" | "sensitive">,
) {
  if (next.team === undefined || next.team === (def.team === true) || next.team) return false;
  if (next.sensitive) {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE kin_records SET sensitive = 1, team_shared = 0
      WHERE org_id = ${orgId} AND register_id = ${def.id}
        AND (sensitive = 0 OR team_shared = 1)`;
  }
  return true;
});

const isChatError = Schema.is(KinChatError);

export const contactField = (def: ListDef, field: FieldDef) =>
  field.contact === true ||
  def.visibility?.contactFields.includes(field.key) === true ||
  /^(email|phone)$/i.test(field.key);

/** The entry's own fields that are confidential: money, files and any marked so, plus `amount`. */
export const sensitiveKeys = (def: ListDef): ReadonlyArray<string> => [
  ...(def.amount ? ["amount"] : []),
  ...def.fields.filter((one) => one.sensitive || one.type === "money").map((one) => one.key),
];

/**
 * Whether stored values fit a defined list's fields: known, not retired unless cleared, and of
 * the field's type. Ids in them are checked against this org by `verifyRefs`.
 */
const isDisplayKey = Schema.is(KinRecordKey);

export const checkFields = (
  def: ListDef,
  fields: Readonly<Record<string, FieldValue | null>>,
): KinChatError | undefined => {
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
export const RegisterActionKey = Context.Reference<string | undefined>("kin/RegisterActionKey", {
  defaultValue: () => undefined,
});

const isActionMoney = Schema.is(KinMoney);

export function matchesActionPatch(
  { patch }: KinRegisterAction,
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

export const RegisterLinkViewer = Context.Reference<KinViewer | undefined>(
  "kin/RegisterLinkViewer",
  { defaultValue: () => undefined },
);

// Only the owner-level save that just claimed this upload may introduce it as a receipt.
// Knowing a stored file id is never enough, even inside the same company.
export const ClaimedExpenseReceipt = Context.Reference<
  { readonly orgId: KinOrgId; readonly id: string } | undefined
>("t3/kin/work/ClaimedExpenseReceipt", { defaultValue: () => undefined });

/**
 * The ids a defined list's fields hold, against rows of this org, inside the caller's write:
 * a person or agent here, a client or project here, a file on a message here. A file the entry
 * already holds (`stored`) stays, also once the chat it came in was cleared.
 */
export const verifyRefs = Effect.fn("KinRegisters.verifyRefs")(function* (
  orgId: KinOrgId,
  def: ListDef,
  fields: Readonly<Record<string, FieldValue | null>>,
  stored: Readonly<Record<string, unknown>> = {},
) {
  const sql = yield* SqlClient.SqlClient;
  for (const [key, value] of Object.entries(fields)) {
    const spec = def.fields.find((one) => one.key === key);
    if (spec === undefined || value === null) continue;
    const gone = new KinChatError({
      reason: "not_found",
      message: `${spec.label}: no such ${spec.type === "file" ? "file" : spec.type === "person" ? "person or agent" : spec.link === "projects" ? "project" : "client"} here.`,
    });
    if (spec.type === "person" && typeof value === "string") {
      const [kind, ...rest] = value.split(":");
      const id = rest.join(":");
      const rows =
        kind === "agent"
          ? yield* sql`SELECT 1 FROM kin_agents WHERE org_id = ${orgId} AND agent_id = ${id}`
          : yield* sql`SELECT 1 FROM kin_people WHERE org_id = ${orgId} AND person_id = ${id}`;
      if (rows.length === 0) return yield* gone;
    }
    if (spec.type === "link" && typeof value === "string") {
      const target = spec.link === "list" ? spec.linkList : (spec.link ?? "clients");
      if (!target) return yield* gone;
      const viewer = yield* RegisterLinkViewer;
      if (spec.link === "list" && !viewer) return yield* gone;
      const rows = yield* sql`SELECT 1 FROM kin_records r WHERE r.org_id = ${orgId}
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
      const rows = yield* sql`SELECT a.attachment_id FROM kin_message_attachments a
        JOIN kin_messages m ON m.org_id = a.org_id AND m.message_id = a.message_id
        WHERE a.org_id = ${orgId} AND a.attachment_id IN ${sql.in(ids)} AND m.status <> 'deleted'`;
      if (rows.length !== new Set(ids).size) return yield* gone;
    }
  }
});

/** How a list numbers what it issues; invoices, receipts and quotes without one take the preset's. */
export const numberingOf = (def: ListDef): KinNumberingRule | undefined =>
  def.numbering ??
  (def.builtIn === null && (def.id === "invoices" || def.id === "receipts" || def.id === "quotes")
    ? PRESETS[def.id].numbering
    : undefined);

export const unissuedInvoice = (def: ListDef | undefined, state: string, fieldsJson: string) =>
  def?.id === "invoices" &&
  state === "open" &&
  numberingOf(def) !== undefined &&
  (fieldText(parseFields(fieldsJson), "number") ?? "").trim() === "";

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
    ...KinRegisterFeatures,
    rollups: KinListDefinition.fields.rollups,
    registerRev: Schema.optional(NonNegativeInt),
    id: Schema.String,
    fields: Schema.Array(KinListField),
    categories: Schema.Array(Schema.String),
    choices: Schema.Record(Schema.String, Schema.Array(Schema.String)),
    stateLabels: StateLabels,
    team: KinListDefinition.fields.team,
    remindOn: KinListDefinition.fields.remindOn,
    check: KinListDefinition.fields.check,
    /** What Kin stops watching: the reminder day, the check, or both. */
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

/** Picks the first free 1–6 char prefix for a person-created list: default, longer letters, then digits. */
/** `F-…` names a file in Files wherever a key is asked for, so no list keys its entries so. */
const FILES_PREFIX = "F";

/** Fields valid as a set: unique keys, none reserved, choices where they belong, money sensitive. */
const checkFieldDefs = (fields: ReadonlyArray<FieldDef>): KinChatError | undefined => {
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
): KinChatError | undefined => {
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
const checkDraft = (draft: Draft): KinChatError | undefined => {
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

/**
 * `remindOn` naming each entry's own date rather than a field: `date` is every entry's own
 * column, so no field can take the key, and an older client reads it as any field key.
 */
export const OWN_DATE = "date";

/** The currency a list made now keeps; while the country isn't chosen, the company's once it is. */
export const listCurrency = Effect.fn("KinRegisters.listCurrency")(function* (orgId: KinOrgId) {
  const { pending, homeCurrency: currency } = yield* companyMoneyState(orgId);
  return pending ? { currency, currencyPending: true as const } : { currency };
});

/** Creates or extends the list `proposal` describes, now, in the caller's transaction. */
export const defineList = Effect.fn("KinRegisters.defineList")(function* (
  orgId: KinOrgId,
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
        key_prefix AS prefix FROM kin_registers WHERE org_id = ${orgId}
        AND (register_id = ${draft.id} OR key_prefix = ${draft.prefix}) ORDER BY register_id`;
    if (taken.length > 0)
      return yield* new KinChatError({
        reason: "conflict",
        message:
          taken[0]!.id === draft.id
            ? `There is already a list ${draft.name}. Propose adding fields to it instead.`
            : `The key prefix ${draft.prefix} is taken. Propose the list with another prefix.`,
      });
    yield* sql`INSERT INTO kin_registers (org_id, register_id, name, key_prefix, built_in,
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
    yield* sql`UPDATE kin_registers SET definition_json = ${yield* encodeDefinition(next)},
        rev = rev + 1
      WHERE org_id = ${orgId} AND register_id = ${proposal.id}`;
    closed = yield* followTeamChange(orgId, def, next);
    shared = next.team !== def.team;
  }
  if (proposal.section === true && by !== undefined)
    yield* KinShell.showList(orgId, proposal.id, proposal.dock, by);
  yield* (yield* KinRefreshObserver).touch(orgId, "workLists");
  /** `closed` when it closed a team list (`followTeamChange`); `shared` when who sees it moved. */
  return { closed, shared };
});
