import { capText } from "../text.ts";
import {
  isCalendarDay,
  AVALON_DEFAULT_HOME_CURRENCY,
  AvalonChatError,
  AvalonSacCode,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { parseDocument } from "yaml";

import { parseAmount } from "../work/money.ts";
import { FUNCTIONS } from "./compute.ts";

/**
 * A recipe is a folder in the workspace: `RECIPE.md`, whose front matter says what it makes, the
 * inputs it takes and the fields Avalon computes from them, and a `template.typ` that lays them out
 * (or, for `kind: table`, the sheets and columns Avalon writes). Each input is the agent's, or read
 * by Avalon from the company's details, as `from` says; the server renders exactly the declared inputs.
 */

const ScalarType = Schema.Literals([
  "text",
  "integer",
  "decimal",
  "money",
  "date",
  "boolean",
  "code",
]);
type ScalarType = typeof ScalarType.Type;
const InputType = Schema.Literals([...ScalarType.literals, "month", "table"]);
export type InputType = typeof InputType.Type;
const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-zA-Z0-9_]{0,39}$/));
const Declared = Schema.Struct({
  type: InputType,
  from: Schema.optional(Schema.String.check(Schema.isMaxLength(80))),
  required: Schema.optional(Schema.Boolean),
  description: Schema.optional(Schema.String.check(Schema.isMaxLength(300))),
  columns: Schema.optional(Schema.Record(Name, ScalarType)),
});
const FileName = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9{][A-Za-z0-9 ._(){}-]{0,99}$/));
const SheetDecl = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(31)),
  input: Name,
  file: Schema.optional(FileName),
  columns: Schema.Array(
    Schema.Struct({
      header: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
      field: Schema.String.check(Schema.isPattern(/^[a-z][a-zA-Z0-9_]{0,39}(?:\.currency)?$/)),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(60)),
  leaveOutOfTotals: Schema.optional(
    Schema.Struct({
      field: Name,
      values: Schema.Array(Schema.String).check(Schema.isMaxLength(20)),
    }),
  ),
  /** A total per value of this field, such as a bank row's direction, instead of one for all. */
  totalsBy: Schema.optional(Name),
});
export type Sheet = typeof SheetDecl.Type;
const FrontMatter = Schema.Struct({
  name: Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{1,39}$/)),
  kind: Schema.optional(Schema.Literals(["typst", "table", "look"])),
  space: Schema.optional(Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/))),
  page: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80))),
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60)),
  description: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(300)),
  sensitive: Schema.optional(Schema.Boolean),
  inputs: Schema.optional(Schema.Record(Name, Declared)),
  computed: Schema.optional(Schema.Record(Name, Schema.Unknown)),
  workbook: Schema.optional(FileName),
  sheets: Schema.optional(Schema.Array(SheetDecl).check(Schema.isMaxLength(20))),
  outputs: Schema.optional(
    Schema.Array(
      Schema.String.check(Schema.isPattern(/^[A-Za-z0-9*{][A-Za-z0-9 ._()*{}-]{0,99}$/)),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
  ),
});
const decodeFrontMatter = Schema.decodeUnknownExit(FrontMatter);

export type InputDecl = {
  readonly name: string;
  readonly type: InputType;
  readonly from: string;
  readonly required: boolean;
  readonly description: string | undefined;
  readonly columns: Readonly<Record<string, ScalarType>>;
};
/** Which pages a look is for: one page, all of a Space's, or with neither every Space's. */
export type LookOf = { readonly space: string | null; readonly page: string | null };
export type Recipe = {
  readonly name: string;
  /**
   * `typst`: `template.typ` makes each PDF output; `table`: Avalon writes the declared sheets;
   * `look`: `template.typ` lays out the pages Spaces print (`spaceEngine/prints/looks/`).
   */
  readonly kind: "typst" | "table" | "look";
  readonly look: LookOf | null;
  readonly title: string;
  readonly description: string;
  readonly sensitive: boolean;
  readonly inputs: ReadonlyArray<InputDecl>;
  /** Fields Avalon works out, in order, each `{ <function>: <arguments> }` (`compute.ts`). */
  readonly computed: ReadonlyArray<readonly [string, unknown]>;
  readonly sheets: ReadonlyArray<Sheet>;
  readonly workbook: string | null;
  readonly outputs: ReadonlyArray<string>;
  /** The body: notes for an agent on when and how to use it. */
  readonly instructions: string;
};

const COMPANY_KEYS = [
  "legalName",
  "tradeName",
  "paper",
  "address",
  "taxNumber",
  "gstin",
  "pan",
  "placeOfSupply",
  "sac",
  "lutNumber",
  "lutDate",
];
const BANK_KEYS = [
  "accountName",
  "accountNumber",
  "ifsc",
  "code",
  "swift",
  "bankName",
  "branch",
  "upi",
];
const BRAND_KEYS = ["primaryColor", "secondaryColor", "font", "footer"];

/** Where a value comes from, parsed; `undefined` for a `from` this server doesn't read. */
export type Source =
  | { readonly _tag: "agent" }
  | { readonly _tag: "company"; readonly key: string }
  /** The logo's path in the render root, `/brand/logo.<ext>`, or null without one. */
  | { readonly _tag: "logo" }
  | { readonly _tag: "today" };
export const sourceOf = (from: string): Source | undefined => {
  if (from === "agent") return { _tag: "agent" };
  if (from === "system.today") return { _tag: "today" };
  const [head, ...rest] = from.split(".");
  if (head !== "company") return undefined;
  const tail = rest.join(".");
  if (tail === "logo") return { _tag: "logo" };
  return COMPANY_KEYS.includes(tail) ||
    (rest[0] === "bank" && rest.length === 2 && BANK_KEYS.includes(rest[1]!)) ||
    (rest[0] === "brand" && rest.length === 2 && BRAND_KEYS.includes(rest[1]!))
    ? { _tag: "company", key: tail }
    : undefined;
};

export type RecipeProblem = { readonly _tag: "RecipeProblem"; readonly reason: string };
const problem = (reason: string): RecipeProblem => ({ _tag: "RecipeProblem", reason });

/** `RECIPE.md` as text: its front matter checked, every `from` one this server reads. */
export const parseRecipe = (text: string): Recipe | RecipeProblem => {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (match === null) return problem("RECIPE.md has no front matter between --- lines");
  const document = parseDocument(match[1]!, { uniqueKeys: true });
  if (document.errors.length > 0) return problem("RECIPE.md's front matter isn't valid YAML");
  const raw: unknown = document.toJS({ maxAliasCount: 0 });
  const decoded = decodeFrontMatter(raw);
  if (decoded._tag === "Failure")
    return problem("RECIPE.md's front matter is missing or has a wrong field");
  const front = decoded.value;
  const inputs: Array<InputDecl> = [];
  for (const [name, declared] of Object.entries(front.inputs ?? {})) {
    const from = declared.from ?? "agent";
    const source = sourceOf(from);
    if (source === undefined)
      return problem(`input ${name} reads from ${from}, which Avalon Flow doesn't supply`);
    if (declared.type === "table" && source._tag !== "agent")
      return problem(`input ${name}: its type doesn't match what ${from} gives`);
    if (declared.type === "month" && source._tag !== "agent")
      return problem(`input ${name}: a month is the agent's to give`);
    if (
      (source._tag === "logo" || (source._tag === "company" && source.key.startsWith("brand."))) &&
      declared.type !== "text"
    )
      return problem(`input ${name}: ${from} is text`);
    if (declared.type === "table" && Object.keys(declared.columns ?? {}).length === 0)
      return problem(`input ${name} is a table with no columns`);
    inputs.push({
      name,
      type: declared.type,
      from,
      required: declared.required ?? source._tag !== "agent",
      description: declared.description,
      columns: declared.columns ?? {},
    });
  }
  const kind = front.kind ?? "typst";
  // In the order RECIPE.md writes them: a field may use any field before it.
  const rawComputed: unknown =
    typeof raw === "object" && raw !== null ? Reflect.get(raw, "computed") : undefined;
  const computed = Object.entries(
    typeof rawComputed === "object" && rawComputed !== null ? rawComputed : {},
  );
  for (const [name, spec] of computed) {
    if (front.inputs?.[name] !== undefined)
      return problem(`computed field ${name} has an input's name`);
    const fn = typeof spec === "object" && spec !== null ? Object.keys(spec)[0] : undefined;
    if (fn === undefined || !(FUNCTIONS as ReadonlyArray<string>).includes(fn))
      return problem(`computed field ${name} names none of ${FUNCTIONS.join(", ")}`);
  }
  const sheets = front.sheets ?? [];
  const outputs = front.outputs ?? [];
  if (kind === "look") {
    if (inputs.length + computed.length + sheets.length + outputs.length > 0)
      return problem("a look takes no inputs, computed fields, sheets or outputs");
  } else if (outputs.length === 0 || front.space !== undefined || front.page !== undefined)
    return problem("RECIPE.md's front matter is missing or has a wrong field");
  if (kind === "typst") {
    if (sheets.length > 0 || front.workbook !== undefined)
      return problem("sheets and workbook are for kind: table");
    const bad = outputs.find((output) => !/^[^*{}]+\.pdf$/.test(output));
    if (bad !== undefined)
      return problem(`output ${bad}: a typst recipe names each PDF it makes, such as invoice.pdf`);
  } else if (kind === "table") {
    if (sheets.length === 0) return problem("a table recipe declares its sheets");
    if (computed.length > 0) return problem("computed fields are for kind: typst");
    for (const sheet of sheets) {
      const input = inputs.find((one) => one.name === sheet.input);
      if (input?.type !== "table") return problem(`sheet ${sheet.name} reads no table input`);
      const missing = sheet.columns.find(
        (column) => !Object.hasOwn(input.columns, column.field.split(".")[0]!),
      );
      if (missing !== undefined)
        return problem(`sheet ${sheet.name}: ${sheet.input} has no column ${missing.field}`);
    }
  }
  return {
    name: front.name,
    kind,
    look: kind === "look" ? { space: front.space ?? null, page: front.page ?? null } : null,
    title: front.title,
    description: front.description,
    sensitive: front.sensitive ?? false,
    inputs,
    computed,
    sheets,
    workbook: front.workbook ?? null,
    outputs,
    instructions: match[2]!.trim(),
  };
};

export type Money = { readonly minor: number; readonly currency: string };
export type Value =
  | string
  | number
  | boolean
  | null
  | Money
  | ReadonlyArray<string>
  | ReadonlyArray<Readonly<Record<string, string | number | boolean | Money | null>>>;

const isExactMoney = (value: unknown): value is Money =>
  typeof value === "object" &&
  value !== null &&
  Number.isSafeInteger(Reflect.get(value, "minor")) &&
  /^[A-Z]{3}$/.test(String(Reflect.get(value, "currency")));

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const isSacCode = Schema.is(AvalonSacCode);
const MAX_TEXT = 60_000;
/** A year of a busy company's rows; what a recipe makes from them is bounded by work and size. */
const MAX_ROWS = 50_000;

/** An agent's value for one declared input, checked and made exact; a string error says why. */
const agentValue = (
  type: ScalarType | "month",
  value: unknown,
  currency: string,
  exact: boolean,
): Exclude<Value, ReadonlyArray<unknown>> | { readonly error: string } => {
  switch (type) {
    case "text":
      return typeof value === "string" && value.length <= MAX_TEXT
        ? value
        : { error: `text up to ${MAX_TEXT} characters` };
    case "integer":
      return typeof value === "number" && Number.isSafeInteger(value)
        ? value
        : { error: "a whole number" };
    case "decimal": {
      const text = typeof value === "number" ? String(value) : value;
      return typeof text === "string" && /^-?\d{1,12}(?:\.\d{1,6})?$/.test(text)
        ? text
        : { error: "a number such as 2 or 1.5" };
    }
    case "money": {
      if (exact && isExactMoney(value)) return { minor: value.minor, currency: value.currency };
      if (typeof value !== "string" && typeof value !== "number")
        return { error: 'an amount as said, such as "1,200"' };
      const parsed = parseAmount(String(value), currency);
      return "error" in parsed ? { error: 'an amount as said, such as "1,200"' } : parsed.money;
    }
    case "date":
      return typeof value === "string" && isCalendarDay(value)
        ? value
        : { error: "a day such as 2026-11-12" };
    case "month":
      return typeof value === "string" && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(value)
        ? value
        : { error: "a month such as 2026-11" };
    case "boolean":
      return typeof value === "boolean" ? value : { error: "true or false" };
    case "code":
      return isSacCode(value) ? value : { error: "a SAC or HSN code, 4 to 8 digits" };
  }
};

const agentTable = (
  input: InputDecl,
  raw: unknown,
  currency: string,
  exact: boolean,
): Value | { readonly error: string } => {
  if (!Array.isArray(raw) || raw.length > MAX_ROWS) return { error: `rows, at most ${MAX_ROWS}` };
  const rows: Array<Record<string, string | number | boolean | Money | null>> = [];
  for (const row of raw as ReadonlyArray<unknown>) {
    if (typeof row !== "object" || row === null || Array.isArray(row))
      return { error: "each row an object" };
    const extra = Object.keys(row).find((column) => !Object.hasOwn(input.columns, column));
    if (extra !== undefined) return { error: `no column ${capText(extra, 40)}` };
    const out: Record<string, string | number | boolean | Money | null> = {};
    for (const [column, type] of Object.entries(input.columns)) {
      const cell: unknown = Reflect.get(row, column);
      if (cell === undefined || cell === null) {
        out[column] = null;
        continue;
      }
      const checked = agentValue(type, cell, currency, exact);
      if (typeof checked === "object" && checked !== null && "error" in checked)
        return { error: `${column}: ${checked.error}` };
      out[column] = checked;
    }
    rows.push(out);
  }
  return rows;
};

const checkedValue = (input: InputDecl, raw: unknown, currency: string, exact: boolean) =>
  input.type === "table"
    ? agentTable(input, raw, currency, exact)
    : agentValue(input.type, raw, currency, exact);

/**
 * A sample's inputs, each checked by its declared type as an agent's input is, so a recipe's own
 * sample can't hand the renderer what no job could. Amounts may be written as Avalon stores them.
 */
export const checkedSample = (
  recipe: Recipe,
  given: object,
): { readonly inputs: Readonly<Record<string, Value>> } | { readonly error: string } => {
  const inputs: Record<string, Value> = {};
  const wrong: Array<string> = [];
  for (const input of recipe.inputs) {
    const raw: unknown = Object.hasOwn(given, input.name) ? Reflect.get(given, input.name) : null;
    if (raw === undefined || raw === null) {
      inputs[input.name] = null;
      continue;
    }
    const checked = checkedValue(input, raw, AVALON_DEFAULT_HOME_CURRENCY, true);
    if (typeof checked === "object" && checked !== null && "error" in checked)
      wrong.push(`${input.name} (${checked.error})`);
    else inputs[input.name] = checked;
  }
  return wrong.length > 0 ? { error: wrong.slice(0, 5).join("; ") } : { inputs };
};

/** What Avalon reads itself for one declared input; `agent` holds the agent's checked values. */
export type Facts = (
  source: Exclude<Source, { readonly _tag: "agent" }>,
  input: InputDecl,
  agent: Readonly<Record<string, Value>>,
) => Value | undefined;

/**
 * The exact inputs a job gets: each declared input, from the agent only when it is the agent's,
 * else from `facts`. Anything the recipe doesn't declare as the agent's is refused, so an agent
 * can't supply a figure Avalon stores.
 */
/** Whether the requester gives an amount: a money input, or a money cell with a value in a row. */
export const givesMoney = (recipe: Recipe, given: Readonly<Record<string, unknown>>) =>
  recipe.inputs.some((input) => {
    const value = given[input.name];
    if (input.from !== "agent" || value === undefined || value === null) return false;
    if (input.type === "money") return true;
    if (input.type !== "table" || !Array.isArray(value)) return false;
    const money = Object.keys(input.columns).filter((column) => input.columns[column] === "money");
    return value.some(
      (row: unknown) =>
        typeof row === "object" &&
        row !== null &&
        money.some((column) => {
          const cell: unknown = Reflect.get(row, column);
          return cell !== undefined && cell !== null;
        }),
    );
  });

export const assembleInputs = (
  recipe: Recipe,
  given: Readonly<Record<string, unknown>>,
  facts: Facts,
  currency: string,
): { readonly inputs: Readonly<Record<string, Value>> } | { readonly error: AvalonChatError } => {
  const own = new Set(
    recipe.inputs.filter((input) => input.from === "agent").map((input) => input.name),
  );
  const strangers = Object.keys(given).filter((name) => !own.has(name));
  if (strangers.length > 0)
    return {
      error: invalid(
        `${recipe.name} doesn't take ${strangers.slice(0, 5).join(", ")} from you; Avalon Flow reads what it stores itself. Nothing started.`,
      ),
    };
  const agent: Record<string, Value> = {};
  const wrong: Array<string> = [];
  for (const input of recipe.inputs) {
    if (input.from !== "agent") continue;
    const raw = given[input.name];
    if (raw === undefined || raw === null) continue;
    const checked = checkedValue(input, raw, currency, false);
    if (typeof checked === "object" && checked !== null && "error" in checked)
      wrong.push(`${input.name} (${checked.error})`);
    else agent[input.name] = checked;
  }
  const inputs: Record<string, Value> = {};
  const missing: Array<string> = [];
  for (const input of recipe.inputs) {
    const source = sourceOf(input.from);
    const value =
      source === undefined || source._tag === "agent"
        ? agent[input.name]
        : facts(source, input, agent);
    if (value === undefined || value === null) {
      if (input.required) missing.push(input.name);
      inputs[input.name] = null;
    } else inputs[input.name] = value;
  }
  if (wrong.length > 0)
    return {
      error: invalid(
        `These inputs aren't right: ${wrong.slice(0, 5).join("; ")}. Nothing started.`,
      ),
    };
  if (missing.length > 0)
    return {
      error: invalid(
        `${recipe.name} needs ${missing.slice(0, 8).join(", ")}, and Avalon Flow has no value for ${missing.length === 1 ? "it" : "them"}. Nothing started.`,
      ),
    };
  return { inputs };
};
