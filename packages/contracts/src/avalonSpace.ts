import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import * as SchemaIssue from "effect/SchemaIssue";
import * as SchemaParser from "effect/SchemaParser";
import * as SchemaTransformation from "effect/SchemaTransformation";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId, AvalonPersonId, AvalonLabelText } from "./avalonChat.ts";
import {
  AvalonComputedField,
  AvalonRegisterAction,
  AvalonRegisterFeatures,
  AvalonListDefinition,
  AvalonListFieldKey,
  AvalonComputedName,
  AvalonPaymentInput,
  AvalonPaymentVoidInput,
} from "./avalonFinance.ts";
import { avalonCurrency } from "./avalonCurrency.ts";
import type { AvalonShell } from "./avalonShell.ts";
import { AvalonListId, AvalonMoney, AvalonSignedMoney } from "./avalonMoney.ts";
import {
  AvalonNextPageCursor,
  AvalonPageInputFields,
  AvalonRequestId,
  AvalonWorkPageFields,
} from "./avalonSchemas.ts";
import { AvalonRecordKey, AvalonWorkPrincipal, AvalonWorkSteps } from "./avalonWork.ts";

/**
 * A space: each person's own pages of blocks over the company's records. Every block fits any
 * container; a data block keeps its `source` apart from how it draws, so it changes kind and keeps
 * its records. The host sends only the lists a person may read, so a definition grants nothing.
 */
export const AvalonSpaceId = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,39}$/));
export type AvalonSpaceId = typeof AvalonSpaceId.Type;
const PartId = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,39}$/));
export const AvalonSpaceFieldName = Schema.String.check(
  Schema.isPattern(/^[a-z][a-zA-Z0-9_]{0,39}(?:\.[a-z][a-zA-Z0-9_]{0,39})?$/),
);
const Label = AvalonTrimmedText;
const Value = AvalonTrimmedText;

/** The lists a source may read; each is read and written by its own governed code on the host. */
export const AVALON_SPACE_LISTS = ["clients", "deals", "work", "projects", "invoices"] as const;
export const AvalonSpaceRegister = Schema.TemplateLiteral([
  Schema.Literal("list:"),
  AvalonListId,
]).check(Schema.isPattern(/^list:[a-z][a-z0-9_]{1,39}$/));
export type AvalonSpaceRegister = typeof AvalonSpaceRegister.Type;
const isSpaceRegister = Schema.is(AvalonSpaceRegister);
export const avalonSpaceRegisterId = (list: string): string | null =>
  isSpaceRegister(list) ? list.slice(5) : null;
const AvalonSpaceBuiltin = Schema.Literals(AVALON_SPACE_LISTS);
export const avalonSpaceIsBuiltin = Schema.is(AvalonSpaceBuiltin);
export const AvalonSpaceList = Schema.Union([AvalonSpaceBuiltin, AvalonSpaceRegister]);
export type AvalonSpaceList = typeof AvalonSpaceList.Type;

const AVALON_SPACE_FIELD_KINDS = [
  "text",
  "number",
  "money",
  "date",
  "person",
  "choice",
  "link",
] as const;
export type AvalonSpaceFieldKind = (typeof AVALON_SPACE_FIELD_KINDS)[number];

/** A field a list offers this reader, as the host describes it; never stored in a definition. */
export const AvalonSpaceField = Schema.Struct({
  name: AvalonSpaceFieldName,
  label: Schema.String,
  kind: Schema.Literals(AVALON_SPACE_FIELD_KINDS),
  /** A choice's values, in the order a board's columns show them. */
  options: Schema.optional(Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String }))),
  /** The list a link points at. */
  to: Schema.optional(AvalonSpaceList),
  attachment: Schema.optional(Schema.Literal(true)),
  /** Whether a block may change it: drag on a board, an editor in a record. */
  writes: Schema.Boolean,
  /** Text that runs to several lines, such as notes. */
  multiline: Schema.optional(Schema.Literal(true)),
  /** What a reader should know about its values, such as only some rows carrying one. */
  note: Schema.optional(Schema.String),
});
export type AvalonSpaceField = typeof AvalonSpaceField.Type;

/**
 * One condition; a block keeps the records that meet all of them. `value` may be "me" (a person),
 * "$param.key" (the page's record), "today" or "today+7" / "today-30" (a date).
 */
export const AVALON_SPACE_OPS = [
  "is",
  "not",
  "in",
  "has",
  "empty",
  "set",
  "before",
  "after",
] as const;
export const AvalonSpaceWhere = Schema.Struct({
  field: AvalonSpaceFieldName,
  op: Schema.Literals(AVALON_SPACE_OPS),
  value: Schema.optional(Schema.Union([Value, Schema.Array(Value)])),
});
export type AvalonSpaceWhere = typeof AvalonSpaceWhere.Type;

/** Which records a data block is given: a list read as the reader may, filtered and sorted. */
/**
 * What a source may later be asked for besides its rows: changes since a moment, the state as of
 * one, a what-if scenario, or the records around one anchor. Accepted and kept; not used yet.
 */
const Param = Schema.String;
export const AvalonSpaceSourceParams = Schema.Struct({
  since: Schema.optional(Param),
  asOf: Schema.optional(Param),
  scenario: Schema.optional(Param),
  anchor: Schema.optional(Param),
});
export type AvalonSpaceSourceParams = typeof AvalonSpaceSourceParams.Type;

export const AvalonSpaceSource = Schema.Struct({
  list: AvalonSpaceList,
  params: Schema.optional(AvalonSpaceSourceParams),
  where: Schema.optional(Schema.Array(AvalonSpaceWhere)),
  sort: Schema.optional(
    Schema.Struct({
      field: AvalonSpaceFieldName,
      dir: Schema.optional(Schema.Literals(["asc", "desc"])),
    }),
  ),
});
export type AvalonSpaceSource = typeof AvalonSpaceSource.Type;

const outer = {
  id: PartId,
  title: Schema.optional(Label),
  hidden: Schema.optional(Schema.Boolean),
  /** Beside the main column on a wide screen; in order on a narrow one. */
  column: Schema.optional(Schema.Literals(["main", "side"])),
};
const Fields = Schema.Array(AvalonSpaceFieldName).check(Schema.isMinLength(1));
const PageId = PartId;

/** How a list draws its records; `views` are the ones a reader may pick for themselves. */
export const AVALON_SPACE_LAYOUTS = ["rows", "table", "board", "calendar"] as const;
export type AvalonSpaceLayout = (typeof AVALON_SPACE_LAYOUTS)[number];
const listBase = {
  ...outer,
  type: Schema.Literal("list"),
  source: AvalonSpaceSource,
  columns: Fields,
  views: Schema.optional(Schema.Array(Schema.Literals(AVALON_SPACE_LAYOUTS))),
  /** A number or money field summed per group and overall (money per currency). */
  total: Schema.optional(AvalonSpaceFieldName),
  /** The page a record opens in place, given its key. */
  opens: Schema.optional(PageId),
};
export const AvalonSpaceListBlock = Schema.Union([
  /** A board's columns are its group's values, so it can't be without one. */
  Schema.Struct({ ...listBase, layout: Schema.Literal("board"), groupBy: AvalonSpaceFieldName }),
  /** A calendar places records on a date, so it can't be without one. */
  Schema.Struct({
    ...listBase,
    layout: Schema.Literal("calendar"),
    dateField: AvalonSpaceFieldName,
    groupBy: Schema.optional(AvalonSpaceFieldName),
  }),
  Schema.Struct({
    ...listBase,
    layout: Schema.Literals(["rows", "table"]),
    groupBy: Schema.optional(AvalonSpaceFieldName),
  }),
]);
export type AvalonSpaceListBlock = typeof AvalonSpaceListBlock.Type;

/** A count, or a sum of a number or money field; money sums stay one per currency. */
export const AvalonSpaceAgg = Schema.Union([
  Schema.Struct({ op: Schema.Literal("count") }),
  Schema.Struct({ op: Schema.Literal("sum"), field: AvalonSpaceFieldName }),
]);
export type AvalonSpaceAgg = typeof AvalonSpaceAgg.Type;

export const AvalonSpaceFigure = Schema.Struct({
  ...outer,
  type: Schema.Literal("figure"),
  source: AvalonSpaceSource,
  agg: AvalonSpaceAgg,
  /** One figure per value of a choice or person field. */
  groupBy: Schema.optional(AvalonSpaceFieldName),
});
export type AvalonSpaceFigure = typeof AvalonSpaceFigure.Type;

export const AvalonSpaceChart = Schema.Struct({
  ...outer,
  type: Schema.Literal("chart"),
  source: AvalonSpaceSource,
  chart: Schema.Literals(["bar", "line"]),
  /** A choice, person or date field along the bottom. */
  axis: AvalonSpaceFieldName,
  agg: AvalonSpaceAgg,
});
export type AvalonSpaceChart = typeof AvalonSpaceChart.Type;

/** What a person may start from a block, each through `Operations.run` on the host. */
const AVALON_SPACE_ACTIONS = ["record.add"] as const;
export const AvalonSpaceActions = Schema.Struct({
  ...outer,
  type: Schema.Literal("actions"),
  items: Schema.Array(
    Schema.Struct({
      id: PartId,
      label: Label,
      op: Schema.Literals(AVALON_SPACE_ACTIONS),
      list: AvalonSpaceList,
      /** Fields asked for before it runs; the first is required. */
      ask: Fields,
      /** Values it always sets, such as a client's kind. */
      set: Schema.optional(Schema.Record(AvalonSpaceFieldName, Value)),
    }),
  ).check(Schema.isMinLength(1)),
});
export type AvalonSpaceActions = typeof AvalonSpaceActions.Type;

/** One record, the page's (`$param.key`): its fields to read, and change where they may. */
export const AvalonSpaceRecordBlock = Schema.Struct({
  ...outer,
  type: Schema.Literal("record"),
  list: AvalonSpaceList,
  fields: Fields,
});
export type AvalonSpaceRecordBlock = typeof AvalonSpaceRecordBlock.Type;

// These use their own governed readers, not the Space's row projection.
export const AVALON_SPACE_NATIVE_SLOTS = {
  taskQueue: "Task queue",
  projectList: "Project list",
  clientDirectory: "Client directory",
  moneyActions: "Money actions",
  moneyLedgers: "Ledgers",
  moneyOwed: "Amounts due",
  moneyLook: "Money overview",
  moneyBank: "Bank balance",
  moneyRecent: "Recent activity",
  moneyPartners: "Partners",
  moneyFolds: "Monthly reports",
  bankAlerts: "Turn on bank alerts",
  bankStatement: "Send a statement",
} as const;
export type AvalonSpaceNativeSlot = keyof typeof AVALON_SPACE_NATIVE_SLOTS;
export const avalonSpaceIsNativeSlot = (slot: string): slot is AvalonSpaceNativeSlot =>
  Object.hasOwn(AVALON_SPACE_NATIVE_SLOTS, slot);

// These open the same controls as a person's own screen. Layouts supply neither
// arguments nor an operation name, and opening a control never submits it.
export const AVALON_SPACE_COMMANDS = {
  newTask: "New task",
  newProject: "New project",
  newClient: "New client",
  newProspect: "New prospect",
  newDeal: "New deal",
  importClients: "Import clients",
  newInvoice: "New invoice",
  newExpense: "New expense",
  newReceipt: "New receipt",
  addBills: "Add bills",
  exchangeRates: "Exchange rates",
  moneyDates: "All dates",
  moneySubscriptions: "Subscriptions",
  moneyBills: "Scanned bills",
  moneyMonth: "This month",
  moneyOutlook: "Next 30 days",
  moneyReports: "Reports",
  moneyInvoices: "Invoices",
  moneyQuotes: "Quotes",
  moneyGoals: "Goals",
} as const;
export type AvalonSpaceCommand = keyof typeof AVALON_SPACE_COMMANDS;
export const avalonSpaceIsCommand = (slot: string): slot is AvalonSpaceCommand =>
  Object.hasOwn(AVALON_SPACE_COMMANDS, slot);
export const avalonSpaceIsHomeSlot = (
  slot: string,
): slot is AvalonSpaceNativeSlot | AvalonSpaceCommand =>
  avalonSpaceIsNativeSlot(slot) || avalonSpaceIsCommand(slot);

/** These use only the record opened by the reader, never a layout-supplied key. */
export const AVALON_SPACE_RECORD_SLOTS = {
  taskActions: "Task actions",
  projectActions: "Project actions",
  clientActions: "Client actions",
  invoiceActions: "Invoice actions",
  entryActions: "List entry actions",
} as const;
export type AvalonSpaceRecordSlot = keyof typeof AVALON_SPACE_RECORD_SLOTS;
export const avalonSpaceIsRecordSlot = (slot: string): slot is AvalonSpaceRecordSlot =>
  Object.hasOwn(AVALON_SPACE_RECORD_SLOTS, slot);
export function avalonSpaceRecordSlotMatches(slot: AvalonSpaceRecordSlot, list: AvalonSpaceList) {
  switch (slot) {
    case "taskActions":
      return list === "work";
    case "projectActions":
      return list === "projects";
    case "clientActions":
      return list === "clients";
    case "invoiceActions":
      return list === "invoices";
    case "entryActions":
      return isSpaceRegister(list);
  }
}

/** Pieces the clients draw themselves, by name; a client without one says to update. */
const DEAL_SLOTS = ["deal", "closedDeals", "dealFilters", "dealFigures", "dealConcerns"] as const;
export const AVALON_SPACE_SLOTS = [
  ...DEAL_SLOTS,
  ...(Object.keys(AVALON_SPACE_RECORD_SLOTS) as Array<AvalonSpaceRecordSlot>),
  ...(Object.keys(AVALON_SPACE_NATIVE_SLOTS) as Array<AvalonSpaceNativeSlot>),
  ...(Object.keys(AVALON_SPACE_COMMANDS) as Array<AvalonSpaceCommand>),
] as const;
export type AvalonSpaceSlotName = (typeof AVALON_SPACE_SLOTS)[number];
export const avalonSpaceSlotKnown = (name: string): name is AvalonSpaceSlotName =>
  (AVALON_SPACE_SLOTS as ReadonlyArray<string>).includes(name);
/**
 * Any name decodes, so a client older than a slot still draws the rest of the space and says to
 * update for that one; a change that adds a slot is checked against `AVALON_SPACE_SLOTS` instead.
 */
export const AvalonSpaceSlot = Schema.Struct({
  ...outer,
  type: Schema.Literal("slot"),
  slot: Schema.String,
  when: Schema.optional(Schema.Literal("bankUnread")),
});
export type AvalonSpaceSlot = typeof AvalonSpaceSlot.Type;

export interface AvalonSpaceContainer {
  readonly type: "container";
  readonly id: string;
  readonly title?: string | undefined;
  readonly hidden?: boolean | undefined;
  readonly column?: "main" | "side" | undefined;
  readonly direction?: "row" | "column" | undefined;
  readonly blocks: ReadonlyArray<AvalonSpaceBlock>;
}
export const avalonSpaceCommandRow = (block: AvalonSpaceContainer) =>
  block.direction === "row" &&
  block.blocks.some((child) => !child.hidden) &&
  block.blocks.every(
    (child) => child.hidden || (child.type === "slot" && avalonSpaceIsCommand(child.slot)),
  );
export type AvalonSpaceBlock =
  | AvalonSpaceContainer
  | AvalonSpaceListBlock
  | AvalonSpaceFigure
  | AvalonSpaceChart
  | AvalonSpaceActions
  | AvalonSpaceRecordBlock
  | AvalonSpaceSlot;

const AvalonSpaceLeafBlock = Schema.Union([
  AvalonSpaceListBlock,
  AvalonSpaceFigure,
  AvalonSpaceChart,
  AvalonSpaceActions,
  AvalonSpaceRecordBlock,
  AvalonSpaceSlot,
]);
const containerFields = {
  ...outer,
  type: Schema.Literal("container"),
  direction: Schema.optional(Schema.Literals(["row", "column"])),
};
const AvalonSpaceContainerShell = Schema.Struct({
  ...containerFields,
  blocks: Schema.Array(Schema.Unknown),
});

/** The part's shape, recursive, for types and JSON Schema; decoding walks it without recursion. */
const AvalonSpacePartShape: Schema.Codec<AvalonSpaceBlock> = Schema.suspend(
  (): Schema.Codec<AvalonSpaceBlock> =>
    Schema.Union([
      AvalonSpaceContainerShape,
      AvalonSpaceListBlock,
      AvalonSpaceFigure,
      AvalonSpaceChart,
      AvalonSpaceActions,
      AvalonSpaceRecordBlock,
      AvalonSpaceSlot,
    ]),
).annotate({ identifier: "AvalonSpacePart" });
const AvalonSpaceContainerShape = Schema.Struct({
  ...containerFields,
  blocks: Schema.Array(AvalonSpacePartShape),
}).annotate({ identifier: "AvalonSpaceContainer" });

const decodeLeaf = SchemaParser.decodeUnknownEffect(AvalonSpaceLeafBlock);
const decodeShell = SchemaParser.decodeUnknownEffect(AvalonSpaceContainerShell);
const isContainerLike = (raw: unknown) =>
  typeof raw === "object" &&
  raw !== null &&
  (raw as { readonly type?: unknown }).type === "container";

interface Level {
  readonly shell: typeof AvalonSpaceContainerShell.Type;
  readonly out: Array<AvalonSpaceBlock>;
}

/**
 * Decodes a container and everything in it through each part's own schema, depth first with an
 * explicit stack: a recursive decode overflows the call stack near a thousand levels, and how
 * deep a person nests is theirs to choose.
 */
const decodeContainerTree = Effect.fnUntraced(function* (
  input: unknown,
  ast: SchemaAST.Declaration,
  options: SchemaAST.ParseOptions,
) {
  const levels: Array<Level> = [];
  const at = (issue: SchemaIssue.Issue) => {
    const path: Array<PropertyKey> = [];
    for (const level of levels) path.push("blocks", level.out.length);
    return new SchemaIssue.Composite(ast, [new SchemaIssue.Pointer(path, issue)], input, options);
  };
  levels.push({ shell: yield* decodeShell(input, options).pipe(Effect.mapError(at)), out: [] });
  let whole: AvalonSpaceContainer | undefined;
  while (levels.length > 0) {
    const top = levels[levels.length - 1]!;
    if (top.out.length === top.shell.blocks.length) {
      levels.pop();
      const built: AvalonSpaceContainer = { ...top.shell, blocks: top.out };
      const parent = levels[levels.length - 1];
      if (parent === undefined) whole = built;
      else parent.out.push(built);
      continue;
    }
    const raw = top.shell.blocks[top.out.length];
    if (isContainerLike(raw))
      levels.push({ shell: yield* decodeShell(raw, options).pipe(Effect.mapError(at)), out: [] });
    else top.out.push(yield* decodeLeaf(raw, options).pipe(Effect.mapError(at)));
  }
  return whole!;
});

/** Gives the declared container its recursive shape in JSON Schema, so agents see its parts. */
const containerShape = Schema.makeFilter<unknown>(() => true, {
  representation: {
    id: "avalon/space/containerShape",
    payload: null,
    schemas: [AvalonSpaceContainerShape.ast],
  },
  toJsonSchema: ({ schemas }) => schemas[0]!,
});

export const AvalonSpaceContainer = Schema.declareConstructor<AvalonSpaceContainer>()(
  [],
  () => decodeContainerTree,
  {
    expected: "a space container",
    toCodecJson: () =>
      Schema.link<AvalonSpaceContainer>()(
        Schema.Json.check(containerShape),
        SchemaTransformation.transform({
          decode: (raw) => raw as unknown as AvalonSpaceContainer,
          encode: (container) => container as unknown as Schema.Json,
        }),
      ),
  },
);

/** Any one part, a container with what it holds. */
export const AvalonSpacePart: Schema.Codec<AvalonSpaceBlock> = Schema.Union([
  AvalonSpaceContainer,
  AvalonSpaceListBlock,
  AvalonSpaceFigure,
  AvalonSpaceChart,
  AvalonSpaceActions,
  AvalonSpaceRecordBlock,
  AvalonSpaceSlot,
]);
const Blocks = Schema.Array(AvalonSpacePart);

export const AvalonSpacePage = Schema.Struct({
  id: PageId,
  title: Schema.optional(Label),
  /** A page given one record by its key opens in place, beside the page it was opened from. */
  param: Schema.optional(Schema.Literal("key")),
  blocks: Blocks,
});
export type AvalonSpacePage = typeof AvalonSpacePage.Type;

const CustomLabel = AvalonLabelText.check(Schema.isMaxLength(60));
const FieldSpec = Schema.Struct({
  list: AvalonSpaceBuiltin,
  label: CustomLabel,
  kind: Schema.Literals(["text", "choice", "step"]),
  choices: Schema.optional(Schema.Array(CustomLabel).check(Schema.isMaxLength(30))),
});
export const AvalonSpaceCustomField = Schema.Struct({
  ...FieldSpec.fields,
  // Older clients reject new custom kinds but already understand date list descriptors.
  format: Schema.optional(Schema.Literal("date")),
  name: AvalonSpaceFieldName,
  retired: Schema.optional(Schema.Literal(true)),
});
export type AvalonSpaceCustomField = typeof AvalonSpaceCustomField.Type;
const FieldEdit = Schema.Union([
  Schema.TaggedStruct("add", {
    ...FieldSpec.fields,
    kind: Schema.Literals([...FieldSpec.fields.kind.literals, "date"]),
  }),
  Schema.TaggedStruct("rename", { name: AvalonSpaceFieldName, label: CustomLabel }),
  Schema.TaggedStruct("retire", { name: AvalonSpaceFieldName, retired: Schema.Boolean }),
]);

/** Pieces of a built-in space's home that the clients draw themselves and a person may hide. */
export const AVALON_SPACE_HOME_PARTS = [
  "tasks",
  "projects",
  "clients",
  "ledgers",
  "owed",
  "look",
  "bank",
  "recent",
  "partners",
  "folds",
  "entries",
] as const;
export const AvalonSpaceHomePart = Schema.Literals(AVALON_SPACE_HOME_PARTS);
export type AvalonSpaceHomePart = typeof AvalonSpaceHomePart.Type;
export const AVALON_SPACE_SLOT_PART = {
  taskQueue: "tasks",
  projectList: "projects",
  clientDirectory: "clients",
  moneyActions: null,
  moneyLedgers: "ledgers",
  moneyOwed: "owed",
  moneyLook: "look",
  moneyBank: "bank",
  bankAlerts: null,
  bankStatement: null,
  moneyRecent: "recent",
  moneyPartners: "partners",
  moneyFolds: "folds",
} as const satisfies Record<AvalonSpaceNativeSlot, AvalonSpaceHomePart | null>;
/** Money's parts only the owner level shows or hides on the team's layout. */
export const AVALON_SPACE_MONEY_OWNER_PARTS = [
  "bank",
  "recent",
  "partners",
] as const satisfies ReadonlyArray<AvalonSpaceHomePart>;
const HiddenParts = Schema.Array(AvalonSpaceHomePart).check(
  Schema.isUnique(),
  Schema.isMaxLength(AVALON_SPACE_HOME_PARTS.length),
);

export const AVALON_SPACE_ICONS = [
  "tasks",
  "money",
  "clients",
  "projects",
  "prospects",
  "stamp",
  "wrench",
  "calendar",
  "clipboard",
  "layers",
  "briefcase",
  "heart",
  "package",
  "flag",
] as const;
export const AvalonSpaceIcon = Schema.Literals(AVALON_SPACE_ICONS);
export type AvalonSpaceIcon = typeof AvalonSpaceIcon.Type;
export function avalonSpaceIcon(id: string, icon?: AvalonSpaceIcon): AvalonSpaceIcon {
  switch (id) {
    case "tasks":
    case "money":
    case "projects":
    case "clients":
    case "prospects":
      return id;
    default:
      return icon ?? "layers";
  }
}

export const AvalonSpaceComputations = Schema.Array(
  Schema.Struct({ list: AvalonSpaceList, ...AvalonComputedField.fields }),
).check(Schema.isMaxLength(24));
export const AvalonSpaceBody = Schema.Struct({
  computed: Schema.optional(AvalonSpaceComputations),
  icon: Schema.optional(AvalonSpaceIcon),
  name: Label,
  version: Schema.Literal(1),
  /** All content is explicit. Removing the final slot must not bring a built-in home back. */
  composed: Schema.optional(Schema.Literal(true)),
  pages: Schema.Array(AvalonSpacePage).check(Schema.isMinLength(1)),
  /** Left out of the dock; it still opens by its address, and `dock` true brings it back. */
  dock: Schema.optional(Schema.Literal(false)),
  /**
   * Home parts left out, set only by a person on screen, never by a model op. Left out, the
   * starter's defaults apply; an empty array shows every part.
   */
  hiddenParts: Schema.optional(HiddenParts),
});
export type AvalonSpaceBody = typeof AvalonSpaceBody.Type;

/** A value as a space carries it: text (a day ISO, a person `person:<id>`), a number, money, a link. */
export const AvalonSpaceValue = Schema.Union([
  Schema.String,
  Schema.Number,
  AvalonSignedMoney,
  Schema.Struct({ key: AvalonRecordKey, title: Schema.String }),
  Schema.Null,
]);
export type AvalonSpaceValue = typeof AvalonSpaceValue.Type;
export const AvalonSpaceValues = Schema.Record(Schema.String, AvalonSpaceValue);
export type AvalonSpaceValues = typeof AvalonSpaceValues.Type;

/** Dropping a task has its own confirmation. Keep its label for reading, not as a quick edit. */
export function avalonSpaceCanChoose(
  list: AvalonSpaceList,
  field: string,
  value: string | null,
  row?: AvalonSpaceRow,
) {
  if (field !== "state") return true;
  if (list === "work") return !!value && value !== "dropped";
  return !row?.can.states || (!!value && row.can.states.includes(value));
}

export const AvalonSpaceRow = Schema.Struct({
  key: AvalonRecordKey,
  rev: NonNegativeInt,
  values: AvalonSpaceValues,
  files: Schema.optional(Schema.Record(AvalonSpaceFieldName, Schema.Array(AvalonTrimmedText))),
  rollups: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        count: NonNegativeInt,
        totals: Schema.Array(AvalonSignedMoney),
        value: Schema.optional(Schema.NullOr(Schema.Finite)),
      }),
    ),
  ),
  /** Private: shown only to the owner level and whoever looks after it. */
  sensitive: Schema.optional(Schema.Literal(true)),
  /** What this reader may do to it, as the host's own checks would answer. */
  can: Schema.Struct({
    edit: Schema.Boolean,
    remove: Schema.Boolean,
    states: Schema.optional(Schema.Array(Schema.String)),
  }),
});
export type AvalonSpaceRow = typeof AvalonSpaceRow.Type;

export function avalonProspectMatches(row: AvalonSpaceRow, folded: string) {
  return (
    row.values.kind === "prospect" &&
    (row.key.toLowerCase() === folded ||
      (typeof row.values.title === "string" && row.values.title.toLowerCase().includes(folded)))
  );
}

/** One change to a person's definition, as its history and receipt show it. */
export const AvalonSpaceChangeNote = Schema.Struct({
  rev: NonNegativeInt,
  /** "you", or the agent that made it for them, by name. */
  by: Schema.String,
  agent: Schema.Boolean,
  /** Where it came from: screen, chat, key or schedule. */
  via: Schema.String,
  why: Schema.NullOr(Schema.String),
  at: Schema.String,
});
export type AvalonSpaceChangeNote = typeof AvalonSpaceChangeNote.Type;

export const AvalonSpaceSum = Schema.Struct({
  amount: Schema.Number,
  currency: Schema.NullOr(Schema.String),
});
export type AvalonSpaceSum = typeof AvalonSpaceSum.Type;

/** How a date axis groups its records, chosen from how far apart they are. */
const AVALON_SPACE_BUCKETS = ["day", "week", "month"] as const;
export type AvalonSpaceBucket = (typeof AVALON_SPACE_BUCKETS)[number];

export const AvalonSpaceGroupSummary = Schema.Struct({
  value: Schema.NullOr(Schema.String),
  count: NonNegativeInt,
  sums: Schema.optional(Schema.Array(AvalonSpaceSum)),
  unseen: Schema.optional(Schema.Literal(true)),
  /** Top rows of this group under the block's sort, for truthful outlines. */
  sampleRows: Schema.optional(Schema.Array(AvalonSpaceRow)),
});
export type AvalonSpaceGroupSummary = typeof AvalonSpaceGroupSummary.Type;

export const AvalonSpaceMissingCount = Schema.Struct({
  field: AvalonSpaceFieldName,
  count: NonNegativeInt,
});
export type AvalonSpaceMissingCount = typeof AvalonSpaceMissingCount.Type;

/** Server-computed totals and group counts for one data block across all matching records. */
export const AvalonSpaceBlockSummary = Schema.Struct({
  id: PartId,
  count: NonNegativeInt,
  sums: Schema.optional(Schema.Array(AvalonSpaceSum)),
  currency: Schema.optional(Schema.NullOr(Schema.String)),
  unseen: Schema.optional(Schema.Literal(true)),
  groups: Schema.optional(Schema.Array(AvalonSpaceGroupSummary)),
  /** Date groups' span: each group's value is the day, the week's Monday, or the month (`YYYY-MM`). */
  bucket: Schema.optional(Schema.Literals(AVALON_SPACE_BUCKETS)),
  /** Top rows of this block under its sort, for truthful outlines. */
  sampleRows: Schema.optional(Schema.Array(AvalonSpaceRow)),
  /** Exact count of matching rows missing key fields (total, dateField, groupBy, agg.field). */
  missing: Schema.optional(Schema.Array(AvalonSpaceMissingCount)),
});
export type AvalonSpaceBlockSummary = typeof AvalonSpaceBlockSummary.Type;

const ChildId = AvalonTrimmedText.check(Schema.isMaxLength(100));
export const avalonSpaceChildId = ({ from, via }: { from: string; via: string }) =>
  from + ":" + via;

export const AvalonSpaceOpenedRecord = Schema.Struct({
  discussion: Schema.optional(Schema.Boolean),
  steps: Schema.optional(Schema.Boolean),
  can: Schema.optional(Schema.Struct({ discuss: Schema.Boolean, steps: Schema.Boolean })),
  actions: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: AvalonComputedName,
        label: Label,
        requiresConfirm: Schema.Boolean,
        inputs: AvalonRegisterAction.fields.inputs,
      }),
    ),
  ),
  children: Schema.optional(
    Schema.Array(
      Schema.Struct({
        list: AvalonSpaceRegister,
        childId: Schema.optional(ChildId),
        via: AvalonComputedName,
        label: Label,
        fields: Schema.Array(AvalonSpaceField),
        rows: Schema.Array(AvalonSpaceRow),
        total: NonNegativeInt,
        nextCursor: Schema.optional(Schema.NullOr(Schema.String)),
        can: Schema.optional(
          Schema.Struct({ add: Schema.Boolean, edit: Schema.Boolean, remove: Schema.Boolean }),
        ),
        editableFields: Schema.optional(Schema.Array(AvalonListFieldKey)),
      }),
    ),
  ),
  /** Only the selected record’s detail, never copied into list rows. */
  brief: Schema.optional(Schema.String),
  balance: Schema.optional(AvalonMoney),
  received: Schema.optional(AvalonMoney),
  checklist: Schema.optional(AvalonWorkSteps),
  urgent: Schema.optional(Schema.Literal(true)),
  project: Schema.optional(Schema.String),
  party: Schema.optional(Schema.String),
  milestone: Schema.optional(Schema.String),
  list: AvalonSpaceList,
  row: AvalonSpaceRow,
});
export type AvalonSpaceOpenedRecord = typeof AvalonSpaceOpenedRecord.Type;

export const AvalonSpaceView = Schema.Struct({
  privateArchived: Schema.optional(Schema.Boolean),
  space: AvalonSpaceId,
  team: Schema.optional(
    Schema.Struct({
      rev: NonNegativeInt,
      edit: Schema.Boolean,
      manage: Schema.optional(Schema.Literal(true)),
      archived: Schema.optional(Schema.Literal(true)),
      editorRev: Schema.optional(NonNegativeInt),
      editors: Schema.optional(Schema.Array(AvalonPersonId)),
      eligible: Schema.optional(Schema.Array(AvalonPersonId)),
      fields: Schema.optional(Schema.Array(AvalonSpaceCustomField)),
      /** Without a copy of their own, this person sees the team's changed layout, not the starter. */
      shown: Schema.optional(Schema.Literal(true)),
    }),
  ),
  /** This person's definition: their own copy, or the starter one until they change it. */
  body: AvalonSpaceBody,
  from: Schema.Literals(["mine", "starter"]),
  /** Their copy's revision; 0 is none yet. A change is written over the revision read. */
  rev: NonNegativeInt,
  /** Their latest changes, newest first: who, from where, and why. */
  history: Schema.Array(AvalonSpaceChangeNote),
  /** Set when they made older changes too: the rev to read the next page of them before. */
  historyBefore: Schema.optional(NonNegativeInt),
  /** The lists this person may add to from a space. */
  can: Schema.Struct({ add: Schema.Array(AvalonSpaceList) }),
  /** The reader, as a person field holds them. */
  me: Schema.String,
  /** Whether the reader is at the owner level; older hosts leave it out. */
  ownerLevel: Schema.optional(Schema.Boolean),
  people: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
  /** Per list the definition reads that this person may read: its fields and first page of rows. */
  lists: Schema.Array(
    Schema.Struct({
      list: AvalonSpaceList,
      fields: Schema.Array(AvalonSpaceField),
      rows: Schema.Array(AvalonSpaceRow),
      /** Rows past what is sent in this initial page; load more through `avalon.spaces.rows`. */
      more: NonNegativeInt,
      /** Total rows on the host for this list, across all pages. */
      total: Schema.optional(NonNegativeInt),
      /** Cursor for the next page, or null when all rows are sent. */
      nextCursor: Schema.optional(AvalonNextPageCursor),
    }),
  ),
  /** Totals, figures and group counts per data block, computed over all matching records on the host. */
  summaries: Schema.optional(Schema.Array(AvalonSpaceBlockSummary)),
  /** Direct reads for the opened record page's key, whatever page of the list it sits on. */
  opened: Schema.optional(Schema.Array(AvalonSpaceOpenedRecord)),
  /** The change number of the records a space reads when this view was built: a paged list's `sinceSeq`. */
  seq: Schema.optional(NonNegativeInt),
  /** What this reader's rows depend on besides record changes (access, sections, stages, the day); a paged list's `sinceStamp`. */
  stamp: Schema.optional(Schema.String),
  /** Stable across reads until company midnight, so a phone's clock cannot disagree with the figures. */
  dayEndsAt: Schema.optional(NonNegativeInt),
  /** The company's time zone, whose calendar days "today" and date groups count in. */
  zone: Schema.optional(Schema.String),
});
export type AvalonSpaceView = typeof AvalonSpaceView.Type;

/**
 * What one reader narrowed the space to for now, never stored in the definition: the deals one
 * person or agent looks after, their prospects and those linked to their visible deals.
 */
export const AvalonSpaceFocus = Schema.Struct({
  list: AvalonSpaceList,
  /** Only free text crosses lists. A column condition or Mine always belongs to its own list. */
  pageSearch: Schema.optional(Schema.Literal(true)),
  mine: Schema.optional(Schema.Boolean),
  query: Schema.optional(Schema.String.check(Schema.isMaxLength(256))),
  where: Schema.optional(Schema.Array(AvalonSpaceWhere).check(Schema.isMaxLength(16))),
});
export type AvalonSpaceFocus = typeof AvalonSpaceFocus.Type;
export function avalonSpaceFocusFor(
  focus: AvalonSpaceFocus | undefined,
  list: AvalonSpaceList,
): AvalonSpaceFocus | undefined {
  if (!focus || focus.list === list) return focus;
  return focus.pageSearch && focus.query ? { list, query: focus.query } : undefined;
}

export const AvalonSpaceNarrow = Schema.Struct({
  owner: Schema.optional(AvalonWorkPrincipal),
  focus: Schema.optional(AvalonSpaceFocus),
});
export type AvalonSpaceNarrow = typeof AvalonSpaceNarrow.Type;

export const AvalonSpaceInput = Schema.Struct({
  orgId: AvalonOrgId,
  space: AvalonSpaceId,
  /** Opened record page id and key, so the host sends that record and its page summaries. */
  openPage: Schema.optional(PartId),
  openKey: Schema.optional(AvalonRecordKey),
  narrow: Schema.optional(AvalonSpaceNarrow),
  /**
   * With `openPage` and `openKey`: only that record's lists' fields and its row in `opened`, with
   * no list rows, summaries, history or `seq`. A host that predates it sends the whole view.
   */
  fieldsOnly: Schema.optional(Schema.Literal(true)),
  /**
   * Primary Space screen subscription: omit list rows, summaries, `seq` and `stamp` when the home
   * page has no visible generic blocks beyond hidden starter entries and no layout page is open.
   */
  homeOnly: Schema.optional(Schema.Literal(true)),
});
export type AvalonSpaceInput = typeof AvalonSpaceInput.Type;

export const AvalonSpaceRowsInput = Schema.Struct({
  orgId: AvalonOrgId,
  space: AvalonSpaceId,
  part: PartId,
  param: Schema.optional(Schema.String),
  prospectSearch: Schema.optional(Schema.String.check(Schema.isMaxLength(256))),
  /** When set, page only the rows belonging to this group value (e.g. one board column). */
  groupValue: Schema.optional(Schema.NullOr(Schema.String)),
  /** When set, return only rows changed/removed since this records seq within the loaded prefix. */
  sinceSeq: Schema.optional(NonNegativeInt),
  /** With `sinceSeq`: the `stamp` the loaded rows were read at; a different one gets a whole page. */
  sinceStamp: Schema.optional(Schema.String),
  /** With `sinceSeq`: how many rows the reader holds from the top, however far they scrolled. */
  window: Schema.optional(NonNegativeInt),
  narrow: Schema.optional(AvalonSpaceNarrow),
  ...AvalonPageInputFields,
});
export type AvalonSpaceRowsInput = typeof AvalonSpaceRowsInput.Type;

export const AvalonSpaceRowsDelta = Schema.Struct({
  updated: Schema.Array(Schema.Struct({ index: NonNegativeInt, row: AvalonSpaceRow })),
  removed: Schema.Array(AvalonRecordKey),
});
export type AvalonSpaceRowsDelta = typeof AvalonSpaceRowsDelta.Type;

export const AvalonSpaceRowsResult = Schema.Struct({
  rows: Schema.Array(AvalonSpaceRow),
  /** Set when `sinceSeq` was supplied and only a small set of rows changed. */
  delta: Schema.optional(AvalonSpaceRowsDelta),
  /** What these rows were read at besides `seq`: the next request's `sinceStamp`. */
  stamp: Schema.optional(Schema.String),
  ...AvalonWorkPageFields,
});
export type AvalonSpaceRowsResult = typeof AvalonSpaceRowsResult.Type;

/** Primary Spaces keep their destination IDs so saved links and native dock badges still work. */
export function avalonPrimarySpace(id: string | undefined) {
  return id === "tasks" || id === "money" || id === "clients" ? id : null;
}

/**
 * Older bars could pin both the full view and its Space, Deals once Prospects exists, or Clients
 * once a project-only viewer has the Projects Space. Keep the first position.
 */
export function avalonBarOrder(
  order: readonly string[],
  collapse: { readonly deals: boolean; readonly clients: boolean },
) {
  return [
    ...new Set(
      order.map((tab) => {
        const canonical = tab.startsWith("space:")
          ? (avalonPrimarySpace(tab.slice(6)) ?? tab)
          : tab;
        if (canonical === "deals" && collapse.deals) return "space:prospects";
        if (canonical === "clients" && collapse.clients) return "space:projects";
        return canonical;
      }),
    ),
  ];
}

function avalonPlaceInDock(
  shell: AvalonShell | null | undefined,
  id: "money" | "clients" | "files",
) {
  const section = id === "files" ? "docs" : id;
  return shell?.sections.find((s) => s.id === section)?.dock !== false;
}

export function avalonBarDefaults(
  destinations: readonly string[],
  shell: AvalonShell | null | undefined,
  projects: boolean,
  lists: readonly `list:${string}`[],
) {
  const tabs: ("tasks" | "money" | "clients" | "space:projects" | `list:${string}`)[] = [];
  for (const id of destinations) {
    if (id === "tasks") tabs.push(id);
    if ((id === "money" || id === "clients") && avalonPlaceInDock(shell, id))
      tabs.push(id === "clients" && projects ? "space:projects" : id);
  }
  return [...tabs, ...lists].slice(0, 3);
}

export const avalonBarIsFixedTab = (tab: string): tab is "chats" | "files" =>
  tab === "chats" || tab === "files";

/**
 * Normalize a saved bar order into full dock order: legacy arrays (without "chats"/"files")
 * place Chats first and Files last, while arrays containing them preserve their exact positions.
 */
export function avalonBarNormalizeTabs(
  order: readonly string[],
  options: { readonly includeFiles?: boolean } = {},
): readonly string[] {
  const includeFiles = options.includeFiles ?? true;
  const out = order.filter((tab) => includeFiles || tab !== "files");
  if (!out.includes("chats")) out.unshift("chats");
  if (includeFiles && !out.includes("files")) out.push("files");
  return out;
}

const isListId = Schema.is(AvalonListId);
const isSpaceId = Schema.is(AvalonSpaceId);
const BarTab = Schema.String.check(
  Schema.makeFilter(
    (tab) =>
      tab === "chats" ||
      tab === "files" ||
      tab === "tasks" ||
      tab === "money" ||
      tab === "clients" ||
      tab === "deals" ||
      (tab.startsWith("list:") && isListId(tab.slice(5))) ||
      (tab.startsWith("space:") && isSpaceId(tab.slice(6))),
    { expected: "a bottom bar tab" },
  ),
);
const BarChoice = Schema.Struct({
  rev: NonNegativeInt,
  /** null follows the default; an empty array leaves only Chats and Files. */
  tabs: Schema.NullOr(
    Schema.Array(BarTab).check(
      Schema.isMaxLength(5),
      Schema.isUnique(),
      Schema.makeFilter((tabs) => tabs.filter((tab) => !avalonBarIsFixedTab(tab)).length <= 3, {
        expected: "at most three removable spaces alongside Chats and Files",
      }),
    ),
  ),
});
export const AvalonSpaceBar = Schema.Struct({ team: BarChoice, personal: BarChoice });
export type AvalonSpaceBar = typeof AvalonSpaceBar.Type;

export const AvalonSpaceSetBarInput = Schema.Struct({
  orgId: AvalonOrgId,
  scope: Schema.Literals(["team", "personal"]),
  ...BarChoice.fields,
});
export type AvalonSpaceSetBarInput = typeof AvalonSpaceSetBarInput.Type;

export const AvalonSpaceListResult = Schema.Struct({
  bar: Schema.optional(AvalonSpaceBar),
  spaces: Schema.Array(
    Schema.Struct({
      id: AvalonSpaceId,
      icon: Schema.optional(AvalonSpaceIcon),
      name: Schema.String,
      rev: NonNegativeInt,
      /** Whether it is their own copy, rather than the starter one. */
      mine: Schema.Boolean,
      /** Open the stored personal or team layout instead of the built-in full view. */
      customized: Schema.optional(Schema.Literal(true)),
      fieldPages: Schema.optional(
        Schema.Array(Schema.Struct({ list: AvalonSpaceList, page: Schema.String })),
      ),
      shared: Schema.optional(Schema.Literal(true)),
      archived: Schema.optional(Schema.Literal(true)),
      dock: Schema.Boolean,
    }),
  ),
});

const FileChanges = Schema.optional(
  Schema.Record(
    AvalonSpaceFieldName,
    Schema.NullOr(
      Schema.Array(AvalonTrimmedText).check(Schema.isMinLength(1), Schema.isMaxLength(10)),
    ),
  ),
);
export const AvalonSpaceChange = Schema.Union([
  Schema.TaggedStruct("recordPayment", {
    list: AvalonSpaceList,
    key: AvalonRecordKey,
    amount: AvalonPaymentInput.fields.amount,
    paidOn: AvalonPaymentInput.fields.paidOn,
    note: AvalonPaymentInput.fields.note,
    tds: AvalonPaymentInput.fields.tds,
    clientRequestId: AvalonRequestId,
  }),
  Schema.TaggedStruct("voidPayment", {
    list: AvalonSpaceList,
    key: AvalonRecordKey,
    paymentId: AvalonPaymentVoidInput.fields.paymentId,
  }),
  Schema.TaggedStruct("add", {
    list: AvalonSpaceList,
    values: AvalonSpaceValues,
    files: FileChanges,
    clientRequestId: AvalonRequestId,
  }),
  Schema.TaggedStruct("edit", {
    list: AvalonSpaceList,
    key: AvalonRecordKey,
    rev: NonNegativeInt,
    values: AvalonSpaceValues,
    files: FileChanges,
  }),
  Schema.TaggedStruct("remove", {
    list: AvalonSpaceList,
    key: AvalonRecordKey,
    rev: NonNegativeInt,
  }),
  Schema.TaggedStruct("restore", {
    list: AvalonSpaceList,
    key: AvalonRecordKey,
    rev: NonNegativeInt,
  }),
]);
export type AvalonSpaceChange = typeof AvalonSpaceChange.Type;
const ChildTarget = {
  orgId: AvalonOrgId,
  space: AvalonSpaceId,
  parentKey: AvalonRecordKey,
  childId: ChildId,
};
export const AvalonSpaceChildRowsInput = Schema.Struct({
  ...ChildTarget,
  ...AvalonPageInputFields,
});
export type AvalonSpaceChildRowsInput = typeof AvalonSpaceChildRowsInput.Type;
export const AvalonSpaceChildRowsResult = Schema.Struct({
  rows: Schema.Array(AvalonSpaceRow),
  total: NonNegativeInt,
  nextCursor: AvalonNextPageCursor,
  can: Schema.Struct({ add: Schema.Boolean, edit: Schema.Boolean, remove: Schema.Boolean }),
  editableFields: Schema.Array(AvalonListFieldKey),
});
export type AvalonSpaceChildRowsResult = typeof AvalonSpaceChildRowsResult.Type;
const ChildRequest = { ...ChildTarget, clientRequestId: AvalonRequestId };
const ChildRevision = { ...ChildRequest, childKey: AvalonRecordKey, rev: NonNegativeInt };
export const AvalonSpaceChildMutateInput = Schema.Union([
  Schema.Struct({ ...ChildRequest, op: Schema.Literal("add"), fields: AvalonSpaceValues }),
  Schema.Struct({ ...ChildRevision, op: Schema.Literal("edit"), fields: AvalonSpaceValues }),
  Schema.Struct({ ...ChildRevision, op: Schema.Literal("remove") }),
]);
export type AvalonSpaceChildMutateInput = typeof AvalonSpaceChildMutateInput.Type;
export const AvalonSpaceChildMutateResult = Schema.Struct({
  key: AvalonRecordKey,
  rev: NonNegativeInt,
});
export type AvalonSpaceChildMutateResult = typeof AvalonSpaceChildMutateResult.Type;

export const AvalonSpaceActionInput = Schema.Struct({
  inputs: Schema.optional(AvalonSpaceValues.check(Schema.isMaxProperties(20))),
  orgId: AvalonOrgId,
  space: AvalonSpaceId,
  list: AvalonSpaceRegister,
  key: AvalonRecordKey,
  rev: NonNegativeInt,
  actionId: AvalonComputedName,
});
export type AvalonSpaceActionInput = typeof AvalonSpaceActionInput.Type;
export const AvalonSpaceActionConfirm = Schema.Struct({
  ...AvalonSpaceActionInput.fields,
  opId: AvalonTrimmedText,
  expectedPayloadHash: AvalonTrimmedText,
});
export type AvalonSpaceActionConfirm = typeof AvalonSpaceActionConfirm.Type;
export const AvalonSpaceChangeInput = Schema.Struct({
  ...AvalonSpaceInput.fields,
  change: AvalonSpaceChange,
});
export type AvalonSpaceChangeInput = typeof AvalonSpaceChangeInput.Type;

const Ref = Schema.String.annotate({
  description: "A page's or part's id, as space_read gives it.",
});
const After = Schema.optional(Schema.String).annotate({
  description: 'The sibling it goes after, or "start"; left out, it goes last.',
});
const Props = Schema.Record(Schema.String, Schema.Unknown);
/**
 * One small change to a definition, addressed by id. `set` replaces only the props it names, and
 * null clears one; a part's `source` changes only when named. None of them touches a record.
 */
export const AvalonSpaceOp = Schema.Union([
  Schema.Struct({ op: Schema.Literal("name"), name: Label }),
  Schema.Struct({ op: Schema.Literal("dock"), show: Schema.Boolean }),
  Schema.Struct({
    op: Schema.Literal("page.add"),
    page: Schema.Struct({
      id: PageId,
      title: Schema.optional(Label),
      param: Schema.optional(Schema.Literal("key")),
    }),
    after: After,
  }),
  Schema.Struct({
    op: Schema.Literal("page.set"),
    page: Ref,
    title: Schema.optional(Schema.NullOr(Label)),
    param: Schema.optional(Schema.NullOr(Schema.Literal("key"))),
  }),
  Schema.Struct({ op: Schema.Literal("page.move"), page: Ref, after: Schema.String }),
  Schema.Struct({ op: Schema.Literal("page.remove"), page: Ref }),
  Schema.Struct({ op: Schema.Literal("add"), into: Ref, after: After, part: Props }),
  Schema.Struct({ op: Schema.Literal("set"), part: Ref, props: Props }),
  Schema.Struct({ op: Schema.Literal("move"), part: Ref, into: Ref, after: After }),
  Schema.Struct({ op: Schema.Literal("remove"), part: Ref }),
  Schema.Struct({ op: Schema.Literal("record.set"), page: Ref, fields: Fields }),
]);
export type AvalonSpaceOp = typeof AvalonSpaceOp.Type;
export const AVALON_SPACE_OP_NAMES = AvalonSpaceOp.members.map(
  (member) => member.fields.op.literal,
);
/** As sent: a known op, or any other, which the host answers with what it doesn't know. */
export const AvalonSpaceOpInput = Schema.Union([
  AvalonSpaceOp,
  Schema.StructWithRest(Schema.Struct({ op: Schema.String }), [Props]),
]);
export type AvalonSpaceOpInput = typeof AvalonSpaceOpInput.Type;

export const AvalonSpaceRegisterSettings = Schema.Struct({
  list: AvalonSpaceRegister,
  rev: NonNegativeInt,
  ...AvalonRegisterFeatures,
  rollups: AvalonListDefinition.fields.rollups,
});
export type AvalonSpaceRegisterSettings = typeof AvalonSpaceRegisterSettings.Type;

export const AvalonSpaceShapeInput = Schema.Struct({
  /** Owner-only list settings, checked against the list revision separately from the layout. */
  register: Schema.optional(AvalonSpaceRegisterSettings),
  computed: AvalonSpaceBody.fields.computed,
  ...AvalonSpaceInput.fields,
  team: Schema.optional(Schema.Literal(true)),
  create: Schema.optional(
    Schema.Struct({
      id: AvalonSpaceId,
      name: CustomLabel,
      list: Schema.optional(AvalonSpaceRegister),
      template: Schema.optional(Schema.Literals(["clients", "pipeline", "money"])),
    }),
  ),
  archive: Schema.optional(Schema.Boolean),
  field: Schema.optional(FieldEdit),
  editor: Schema.optional(
    Schema.Struct({ personId: AvalonPersonId, grant: Schema.Boolean, rev: NonNegativeInt }),
  ),
  /** The revision the change was made over; left out, the latest. */
  rev: Schema.optional(NonNegativeInt),
  ops: Schema.optional(Schema.Array(AvalonSpaceOpInput)),
  /** The whole set of home parts to hide, sent with `rev`; empty shows them all. */
  hiddenParts: Schema.optional(HiddenParts),
  /** Back to before the last change. */
  undo: Schema.optional(Schema.Literal(true)),
  /** Back to an earlier revision; 0 is the starter layout. */
  restore: Schema.optional(NonNegativeInt),
  why: Schema.optional(AvalonTrimmedText),
});
export type AvalonSpaceShapeInput = typeof AvalonSpaceShapeInput.Type;

const AVALON_SPACE_PROBLEMS = [
  "unknown_part",
  "duplicate_id",
  "unknown_field",
  "unknown_source",
  "socket_mismatch",
  "bad_value",
  "limit",
  "stale",
  "not_a_space_change",
  "unknown_op",
] as const;
/** One thing that doesn't fit, with where, what would, and a ready change when only one would. */
export const AvalonSpaceProblem = Schema.Struct({
  code: Schema.Literals(AVALON_SPACE_PROBLEMS),
  message: Schema.String,
  /** Which change of the batch, such as `ops[1]`. */
  at: Schema.optional(Schema.String),
  part: Schema.optional(Schema.String),
  allowed: Schema.optional(Schema.Array(Schema.String)),
  /** An op, or ops, to send back as they are. */
  fix: Schema.optional(Schema.Unknown),
});
export type AvalonSpaceProblem = typeof AvalonSpaceProblem.Type;

export const AvalonSpaceShapeResult = Schema.Union([
  Schema.Struct({
    addedField: Schema.optional(AvalonSpaceCustomField),
    ok: Schema.Literal(true),
    rev: NonNegativeInt,
    /** Set when the change was made over an older revision and still fit the latest. */
    rebasedFrom: Schema.optional(NonNegativeInt),
    receipt: Schema.String,
  }),
  Schema.Struct({
    ok: Schema.Literal(false),
    rev: NonNegativeInt,
    errors: Schema.Array(AvalonSpaceProblem),
  }),
]);
export type AvalonSpaceShapeResult = typeof AvalonSpaceShapeResult.Type;

/**
 * What one person can build a space from: the block kinds (the same for everyone), the lists
 * they may read with their fields, what they may run from a block, and the slots.
 */
export const AvalonSpaceCatalogue = Schema.Struct({
  spaces: AvalonSpaceListResult.fields.spaces,
  blocks: Schema.Array(Schema.Struct({ type: Schema.String, takes: Schema.String })),
  sources: Schema.Array(
    Schema.Struct({ list: AvalonSpaceList, fields: Schema.Array(AvalonSpaceField) }),
  ),
  ops: Schema.Array(
    Schema.Struct({ id: Schema.String, list: AvalonSpaceList, what: Schema.String }),
  ),
  slots: Schema.Array(Schema.Struct({ id: Schema.String, what: Schema.String })),
});
export type AvalonSpaceCatalogue = typeof AvalonSpaceCatalogue.Type;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);
const ActionDone = Schema.TaggedStruct("done", {
  opId: AvalonTrimmedText,
  value: Schema.Struct({ key: AvalonRecordKey, rev: NonNegativeInt }),
});
export const AvalonSpaceRpcs = [
  Rpc.make("avalon.spaces.childMutate", {
    payload: AvalonSpaceChildMutateInput,
    success: AvalonSpaceChildMutateResult,
    error,
  }),
  Rpc.make("avalon.spaces.childRows", {
    payload: AvalonSpaceChildRowsInput,
    success: AvalonSpaceChildRowsResult,
    error,
  }),
  Rpc.make("avalon.spaces.proposeAction", {
    payload: AvalonSpaceActionInput,
    success: Schema.Union([
      ActionDone,
      Schema.TaggedStruct("held", {
        opId: AvalonTrimmedText,
        payloadHash: AvalonTrimmedText,
        label: Label,
        patch: AvalonRegisterAction.fields.patch,
        effects: Schema.optional(
          Schema.Array(
            Schema.Struct({
              label: Label,
              detail: AvalonTrimmedText,
            }),
          ).check(Schema.isMaxLength(4)),
        ),
      }),
    ]),
    error,
  }),
  Rpc.make("avalon.spaces.confirmAction", {
    payload: AvalonSpaceActionConfirm,
    success: Schema.Union([
      ActionDone,
      Schema.TaggedStruct("settled", {
        opId: AvalonTrimmedText,
        status: Schema.Literals(["ok", "refused", "error"]),
        error: Schema.NullOr(Schema.String),
      }),
      Schema.TaggedStruct("pending", { opId: AvalonTrimmedText }),
    ]),
    error,
  }),
  Rpc.make("avalon.spaces.cancelAction", {
    payload: Schema.Struct({ orgId: AvalonOrgId, opId: AvalonTrimmedText }),
    success: Schema.Void,
    error,
  }),
  Rpc.make("avalon.spaces.list", {
    payload: Schema.Struct({ orgId: AvalonOrgId }),
    success: AvalonSpaceListResult,
    error,
  }),
  Rpc.make("avalon.spaces.setBar", {
    payload: AvalonSpaceSetBarInput,
    success: AvalonSpaceBar,
    error,
  }),
  Rpc.make("avalon.spaces.subscribe", {
    payload: AvalonSpaceInput,
    success: AvalonSpaceView,
    error,
    stream: true,
  }),
  Rpc.make("avalon.spaces.rows", {
    payload: AvalonSpaceRowsInput,
    success: AvalonSpaceRowsResult,
    error,
  }),
  Rpc.make("avalon.spaces.change", {
    payload: AvalonSpaceChangeInput,
    success: Schema.Struct({ key: AvalonRecordKey, rev: NonNegativeInt }),
    error,
  }),
  Rpc.make("avalon.spaces.shape", {
    payload: AvalonSpaceShapeInput,
    success: AvalonSpaceShapeResult,
    error,
  }),
] as const;

export const AVALON_SPACE_RPC_SCOPES = {
  "avalon.spaces.childMutate": AuthAvalonChatScope,
  "avalon.spaces.childRows": AuthAvalonChatScope,
  "avalon.spaces.list": AuthAvalonChatScope,
  "avalon.spaces.setBar": AuthAvalonChatScope,
  "avalon.spaces.subscribe": AuthAvalonChatScope,
  "avalon.spaces.rows": AuthAvalonChatScope,
  "avalon.spaces.change": AuthAvalonChatScope,
  "avalon.spaces.proposeAction": AuthAvalonChatScope,
  "avalon.spaces.confirmAction": AuthAvalonChatScope,
  "avalon.spaces.cancelAction": AuthAvalonChatScope,
  "avalon.spaces.shape": AuthAvalonChatScope,
} as const;

export type AvalonSpaceHomeKind = "tasks" | "projects" | "clients" | "money";

const HOME_STARTER_ENTRIES = {
  tasks: {
    list: "work",
    title: "Tasks",
    columns: ["title", "owner", "state", "due"],
    where: { field: "state", op: "not", value: "done" },
  },
  projects: {
    list: "projects",
    title: "Projects",
    columns: ["title", "owner", "state", "due"],
    where: { field: "state", op: "not", value: "done" },
  },
  clients: {
    list: "clients",
    title: "Clients",
    columns: ["title", "owner", "updated"],
    where: { field: "kind", op: "is", value: "client" },
  },
  money: {
    list: "invoices",
    title: "Invoices",
    columns: ["title", "state", "due", "amount"],
    where: null,
  },
} as const;
const HOME_STARTER_VIEWS = ["rows", "table", "board"] as const;

/** One definition for the shipped list and for recognizing saved, unmodified copies. */
export function avalonSpaceStarterEntries(kind: AvalonSpaceHomeKind): AvalonSpaceListBlock {
  const { list, title, columns, where } = HOME_STARTER_ENTRIES[kind];
  return {
    type: "list",
    id: "entries",
    title,
    columns,
    source: { list, ...(where ? { where: [where] } : {}), sort: { field: "updated", dir: "desc" } },
    layout: "rows",
    views: HOME_STARTER_VIEWS,
    opens: "entry",
  };
}

// A team copy has a new id. Its record page, not its editable title, identifies the source.
function homeKind(space: string, body: AvalonSpaceBody): AvalonSpaceHomeKind | null {
  if (space === "tasks" || space === "projects" || space === "clients" || space === "money")
    return space;
  if (!space.startsWith("team-")) return null;
  const entry = body.pages.find((page) => page.id === "entry" && page.param === "key");
  const details = entry?.blocks.find((block) => block.type === "record" && block.id === "details");
  if (details?.type !== "record") return null;
  switch (details.list) {
    case "work":
      return "tasks";
    case "projects":
      return "projects";
    case "clients":
      return "clients";
    case "invoices":
      return "money";
    default:
      return null;
  }
}

export function avalonSpaceIsStarterEntries(
  kind: AvalonSpaceHomeKind,
  block: AvalonSpaceBlock | undefined,
): boolean {
  if (block === undefined || block.type !== "list") return false;
  const starter = HOME_STARTER_ENTRIES[kind];
  const where = block.source.where ?? [];
  const defaultWhere =
    starter.where === null
      ? where.length === 0
      : where.length === 1 &&
        where[0]?.field === starter.where.field &&
        where[0].op === starter.where.op &&
        where[0].value === starter.where.value;
  return (
    block.id === "entries" &&
    block.hidden === undefined &&
    block.layout === "rows" &&
    block.title === starter.title &&
    block.groupBy === undefined &&
    block.total === undefined &&
    block.column === undefined &&
    block.opens === "entry" &&
    block.columns.length === starter.columns.length &&
    block.columns.every((col, index) => col === starter.columns[index]) &&
    block.views !== undefined &&
    block.views.length === HOME_STARTER_VIEWS.length &&
    block.views.every((view, index) => view === HOME_STARTER_VIEWS[index]) &&
    block.source.list === starter.list &&
    block.source.params === undefined &&
    block.source.sort?.field === "updated" &&
    block.source.sort.dir === "desc" &&
    defaultWhere
  );
}

/** Built-in home kind and effective hidden home parts, shared by screens and the host. */
export function avalonSpaceHomeDefaults(
  space: string,
  body: AvalonSpaceBody,
): {
  readonly kind: AvalonSpaceHomeKind | null;
  readonly hidden: Set<AvalonSpaceHomePart>;
} {
  const kind = homeKind(space, body);
  const page = body.pages.find((one) => !one.param);
  const entries = kind ? page?.blocks.find((block) => block.id === "entries") : undefined;
  // A saved table, board, filtered, retitled or custom-column view is additional content, not a second default list.
  const plain = kind !== null && avalonSpaceIsStarterEntries(kind, entries);
  return {
    kind,
    hidden: new Set<AvalonSpaceHomePart>(body.hiddenParts ?? (plain ? ["entries"] : [])),
  };
}

function walkBlocks(
  blocks: ReadonlyArray<AvalonSpaceBlock>,
  onlyVisible: boolean,
  out: Array<AvalonSpaceBlock> = [],
): Array<AvalonSpaceBlock> {
  const stack: Array<AvalonSpaceBlock> = [];
  for (let i = blocks.length - 1; i >= 0; i -= 1) stack.push(blocks[i]!);
  while (stack.length > 0) {
    const block = stack.pop()!;
    if (onlyVisible && block.hidden === true) continue;
    out.push(block);
    if (block.type === "container") {
      for (let i = block.blocks.length - 1; i >= 0; i -= 1) stack.push(block.blocks[i]!);
    }
  }
  return out;
}

/** Every block of a definition, depth first, page by page. */
export function avalonSpaceBlocks(body: AvalonSpaceBody): ReadonlyArray<AvalonSpaceBlock> {
  const out: Array<AvalonSpaceBlock> = [];
  for (const page of body.pages) walkBlocks(page.blocks, false, out);
  return out;
}

export function avalonSpaceVisibleBlocks(
  blocks: ReadonlyArray<AvalonSpaceBlock>,
): ReadonlyArray<AvalonSpaceBlock> {
  return walkBlocks(blocks, true);
}

export function avalonSpaceBankSetup(blocks: readonly AvalonSpaceBlock[]) {
  let alerts = false;
  let statement = false;
  for (const block of avalonSpaceVisibleBlocks(blocks)) {
    if (block.type !== "slot" || block.when !== "bankUnread") continue;
    if (block.slot === "bankAlerts") alerts = true;
    if (block.slot === "bankStatement") statement = true;
  }
  return { alerts, statement };
}

type AvalonSpaceHomeSlotSpec = {
  readonly slot: AvalonSpaceNativeSlot;
  readonly part: AvalonSpaceHomePart | null;
  readonly when?: "bankUnread";
};

/** Each built-in home's native slots in screen order, with the home part that hides each. */
export const AVALON_SPACE_HOME_SLOTS = {
  tasks: [{ slot: "taskQueue", part: "tasks" }],
  projects: [{ slot: "projectList", part: "projects" }],
  clients: [{ slot: "clientDirectory", part: "clients" }],
  money: [
    { slot: "moneyActions", part: null },
    { slot: "moneyLedgers", part: "ledgers" },
    { slot: "moneyBank", part: "bank" },
    { slot: "bankAlerts", part: "bank", when: "bankUnread" },
    { slot: "bankStatement", part: "bank", when: "bankUnread" },
    { slot: "moneyOwed", part: "owed" },
    { slot: "moneyLook", part: "look" },
    { slot: "moneyRecent", part: "recent" },
    { slot: "moneyPartners", part: "partners" },
    { slot: "moneyFolds", part: "folds" },
  ],
} as const satisfies Record<AvalonSpaceHomeKind, ReadonlyArray<AvalonSpaceHomeSlotSpec>>;

const OWNER_SLOTS: ReadonlySet<string> = new Set([
  "newClient",
  "importClients",
  "newInvoice",
  "newExpense",
  "newReceipt",
  "addBills",
  "exchangeRates",
  "moneyDates",
  "moneySubscriptions",
  "moneyBills",
  "moneyMonth",
  "moneyOutlook",
  "moneyReports",
  "moneyInvoices",
  "moneyQuotes",
  "moneyGoals",
  ...AVALON_SPACE_HOME_SLOTS.money.flatMap(({ slot, part }) =>
    AVALON_SPACE_MONEY_OWNER_PARTS.some((owner) => owner === part) ? [slot] : [],
  ),
]);
/** Controls that only the owner level sees or moves. */
export const avalonSpaceOwnerSlot = (slot: string): boolean => OWNER_SLOTS.has(slot);

// Expand legacy homes only at the authoring boundary. Merely reading one never rewrites a revision.
export function avalonSpaceComposeHome(space: string, body: AvalonSpaceBody): AvalonSpaceBody {
  if (body.composed) return body;
  const { kind, hidden } = avalonSpaceHomeDefaults(space, body);
  const home = body.pages.find((page) => page.param === undefined);
  if (!kind || !home) return body;
  const ids = new Set([...body.pages, ...avalonSpaceBlocks(body)].map((item) => item.id));
  const specs: ReadonlyArray<AvalonSpaceHomeSlotSpec> = AVALON_SPACE_HOME_SLOTS[kind];
  const native = specs.map(({ slot, part, when }): AvalonSpaceSlot => {
    const base = slot.replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase());
    let id = base;
    for (let i = 2; ids.has(id); i++) id = base + "-" + i;
    ids.add(id);
    return {
      id,
      type: "slot",
      slot,
      ...(when ? { when } : {}),
      ...(kind === "money" ? {} : { title: AVALON_SPACE_NATIVE_SLOTS[slot] }),
      ...(part && hidden.has(part) ? { hidden: true } : {}),
    };
  });
  const { hiddenParts: _, ...rest } = body;
  return {
    ...rest,
    composed: true,
    pages: body.pages.map((page) =>
      page !== home
        ? page
        : {
            ...page,
            blocks: [
              ...page.blocks.map((block) =>
                block.id === "entries" && hidden.has("entries")
                  ? { ...block, hidden: true }
                  : block,
              ),
              ...native,
            ],
          },
    ),
  };
}

/**
 * The column a Space row is named by, and the chosen columns after it in their order. A list with
 * a title is named by it wherever the layout puts it (web, phone and the agent outline), or if it leaves it out: a date or a person
 * chosen first then leads the rest instead of standing in for the name.
 */
export function avalonSpaceRowColumns(
  block: Pick<AvalonSpaceListBlock, "columns">,
  fields: ReadonlyArray<Pick<AvalonSpaceField, "name">>,
) {
  const name = fields.some((field) => field.name === "title")
    ? "title"
    : (block.columns[0] ?? "title");
  return { name, rest: block.columns.filter((column) => column !== name) };
}

/** The list a block reads, or null for one that reads none. */
export const avalonSpaceListOf = (block: AvalonSpaceBlock): AvalonSpaceList | null =>
  "source" in block
    ? block.source.list
    : block.type === "record" || block.type === "actions"
      ? block.type === "record"
        ? block.list
        : (block.items[0]?.list ?? null)
      : null;

/** The lists a definition reads, so the host reads only those; each action item its own. */
export const avalonSpaceListsRead = (body: AvalonSpaceBody): ReadonlyArray<AvalonSpaceList> => [
  ...new Set(
    avalonSpaceBlocks(body).flatMap((block) => {
      if (block.type === "actions") return block.items.map((item) => item.list);
      if (block.type === "slot")
        return DEAL_SLOTS.some((slot) => slot === block.slot) ? ["deals" as const] : [];
      const list = avalonSpaceListOf(block);
      return list === null ? [] : [list];
    }),
  ),
];

/** What each socket accepts, so an editor offers only what fits and a host refuses the rest. */
export const avalonSpaceFits = {
  /** A board's columns and any block's groups are a fixed set: a choice or a person. */
  group: (field: AvalonSpaceField) =>
    field.kind === "choice" ||
    field.kind === "person" ||
    (field.name.includes(".") && field.kind === "text"),
  sum: (field: AvalonSpaceField) => field.kind === "number" || field.kind === "money",
  date: (field: AvalonSpaceField) => field.kind === "date",
  axis: (field: AvalonSpaceField) =>
    field.kind === "choice" || field.kind === "person" || field.kind === "date",
  op: (field: AvalonSpaceField, op: (typeof AVALON_SPACE_OPS)[number]): boolean => {
    if (op === "empty" || op === "set" || op === "is" || op === "not") return true;
    if (op === "before" || op === "after")
      return field.kind === "date" || field.kind === "number" || field.kind === "money";
    if (op === "in") return field.kind === "choice" || field.kind === "person";
    return field.kind === "text" || field.kind === "link";
  },
};

/** The layouts a list may take with the fields it is given. */
export const avalonSpaceLayoutsFor = (fields: ReadonlyArray<AvalonSpaceField>) =>
  AVALON_SPACE_LAYOUTS.filter(
    (layout) =>
      (layout !== "board" || fields.some(avalonSpaceFits.group)) &&
      (layout !== "calendar" || fields.some(avalonSpaceFits.date)),
  );

const BLOCK_SCHEMAS = {
  container: [AvalonSpaceContainerShell],
  list: AvalonSpaceListBlock.members,
  figure: [AvalonSpaceFigure],
  chart: [AvalonSpaceChart],
  actions: [AvalonSpaceActions],
  record: [AvalonSpaceRecordBlock],
  slot: [AvalonSpaceSlot],
} as const;
export type AvalonSpaceBlockType = keyof typeof BLOCK_SCHEMAS;
export const AVALON_SPACE_BLOCK_TYPES = Object.keys(
  BLOCK_SCHEMAS,
) as ReadonlyArray<AvalonSpaceBlockType>;

/** The props a block of this type takes, read from its schema; `?` marks the ones it may leave out. */
export function avalonSpacePropsOf(type: AvalonSpaceBlockType): ReadonlyArray<string> {
  const members = BLOCK_SCHEMAS[type];
  const names = [...new Set(members.flatMap((member) => Object.keys(member.fields)))];
  // Required only where every shape of the block requires it, as a board's groupBy is not.
  return names.map((name) =>
    members.every((member) => {
      const field = (member.fields as Record<string, Schema.Top | undefined>)[name];
      return field !== undefined && !SchemaAST.isOptional(field.ast);
    })
      ? name
      : `${name}?`,
  );
}

/** What each block kind needs beyond its props: the fit rules above, in words. */
const BLOCK_NEEDS: Record<AvalonSpaceBlockType, string> = {
  container: `holds parts side by side (direction "row") or stacked; column "side" sits beside the main column on a wide screen`,
  list: `layout is ${AVALON_SPACE_LAYOUTS.join(", ")}; a board needs groupBy, a choice or person field; a calendar needs dateField, a date field; total is a number or money field; opens is a page with param "key"`,
  figure: `agg is {"op":"count"} or {"op":"sum","field":<a number or money field>}; groupBy, a choice or person field, gives one line per value`,
  chart: `chart is bar or line; axis is a choice, person or date field; agg as a figure's`,
  actions: `items: [{id, label, op: ${AVALON_SPACE_ACTIONS.join(" | ")}, list, ask: fields asked for, set?: values it always sets}]`,
  record: `the page's own record (a page with param "key"): fields to show, changeable where the list lets the person`,
  slot: 'Use a slot id from slots, e.g. {type:"slot",id:"queue",slot:"taskQueue"}. Place it once per page. For bankAlerts and bankStatement, when:"bankUnread" shows the action only before a balance is read. Placing an action never runs it.',
};

const AVALON_SPACE_LIST_HELP =
  "Spaces show lists the team works on. In Lists, open the list → List settings and turn on “The team works on this list”.";

/**
 * Every block kind with what it takes, built from the schemas, so what an agent is told and what
 * the host accepts can't drift. Every data block takes the same `source`.
 */
export const avalonSpaceBlockKit = () => [
  ...AVALON_SPACE_BLOCK_TYPES.map((type) => ({
    type,
    takes: `{${avalonSpacePropsOf(type).join(", ")}}: ${BLOCK_NEEDS[type]}`,
  })),
  {
    type: "source",
    takes: `{list, where?: [{field, op, value}], sort?: {field, dir}}: op is ${AVALON_SPACE_OPS.join(", ")}; value may be "me", "today", "today+7" or "$param.key". ${AVALON_SPACE_LIST_HELP}`,
  },
];

/**
 * What doesn't fit in a definition: a list the person can't read (`fieldsOf` gives undefined), a
 * field its list doesn't offer, a group, sum, axis or date on a field that can't feed it, a
 * condition its field can't answer, two blocks with one id, a page opened that isn't there.
 * Every problem at once, each with the values that would fit.
 */
export function avalonSpaceMisfits(
  body: AvalonSpaceBody,
  fieldsOf: (list: AvalonSpaceList) => ReadonlyArray<AvalonSpaceField> | undefined,
): ReadonlyArray<AvalonSpaceProblem> {
  const out: Array<AvalonSpaceProblem> = [];
  const ids = new Set<string>();
  const pages = body.pages.map((page) => page.id);
  if (new Set(pages).size !== pages.length)
    out.push({ code: "duplicate_id", message: "Two pages share an id." });
  for (const page of body.pages) {
    const slots = new Set<string>();
    const blocks = avalonSpaceBlocks({ ...body, pages: [page] });
    for (const block of blocks) {
      if (block.type !== "slot") continue;
      const slot = block.slot;
      if (avalonSpaceIsRecordSlot(slot)) {
        if (
          page.param !== "key" ||
          !blocks.some(
            (item) => item.type === "record" && avalonSpaceRecordSlotMatches(slot, item.list),
          )
        )
          out.push({
            code: "bad_value",
            part: block.id,
            message: `Place ${AVALON_SPACE_RECORD_SLOTS[slot]} beside its record on a page with param "key".`,
          });
      } else if (!avalonSpaceIsHomeSlot(slot)) continue;
      if (block.when && block.slot !== "bankAlerts" && block.slot !== "bankStatement")
        out.push({
          code: "bad_value",
          part: block.id,
          message: "bankUnread applies to bank setup actions only.",
        });
      if (slots.has(block.slot))
        out.push({
          code: "bad_value",
          part: block.id,
          message: `Use ${block.slot} only once per page.`,
        });
      slots.add(block.slot);
    }
  }
  const readable = [...new Set([...AVALON_SPACE_LISTS, ...avalonSpaceListsRead(body)])].filter(
    (list) => fieldsOf(list) !== undefined,
  );
  for (const block of avalonSpaceBlocks(body)) {
    const part = block.id;
    if (ids.has(part))
      out.push({
        code: "duplicate_id",
        part,
        message: `Two blocks are called ${part}.`,
        allowed: [`${part}-2`],
      });
    ids.add(part);
    if (block.type === "slot" && !avalonSpaceSlotKnown(block.slot))
      out.push({
        code: "bad_value",
        part,
        message: `${part} names a slot that does not exist: ${block.slot}.`,
        allowed: [...AVALON_SPACE_SLOTS],
      });
    const list = avalonSpaceListOf(block);
    if (list === null) continue;
    const offered = fieldsOf(list);
    if (offered === undefined) {
      out.push({
        code: "unknown_source",
        part,
        message: isSpaceRegister(list)
          ? AVALON_SPACE_LIST_HELP
          : `${block.title ?? part} reads ${list}, which isn't a list you can use.`,
        allowed: readable,
      });
      continue;
    }
    const fields = new Map(offered.map((field) => [field.name, field]));
    const known = (name: string) => {
      const field = fields.get(name);
      if (field === undefined)
        out.push({
          code: "unknown_field",
          part,
          message: `${name} isn't a field on ${list} you can use.`,
          allowed: [...fields.keys()],
        });
      return field;
    };
    const fit = (
      name: string | undefined,
      prop: string,
      ok: (field: AvalonSpaceField) => boolean,
      words: string,
    ) => {
      if (name === undefined) return;
      const field = known(name);
      if (field === undefined || ok(field)) return;
      const allowed = offered.filter(ok).map((one) => one.name);
      out.push({
        code: "socket_mismatch",
        part,
        message: `${words}; ${field.label} is ${field.kind}.`,
        allowed,
        ...(allowed.length === 1
          ? {
              fix: {
                op: "set",
                part,
                props:
                  prop === "agg"
                    ? { agg: { op: "sum", field: allowed[0] } }
                    : { [prop]: allowed[0] },
              },
            }
          : {}),
      });
    };
    if ("source" in block) {
      for (const where of block.source.where ?? []) {
        const field = known(where.field);
        if (field !== undefined && !avalonSpaceFits.op(field, where.op))
          out.push({
            code: "bad_value",
            part,
            message: `A ${field.kind} like ${field.label} can't be asked "${where.op}".`,
            allowed: AVALON_SPACE_OPS.filter((op) => avalonSpaceFits.op(field, op)),
          });
      }
      if (block.source.sort !== undefined) known(block.source.sort.field);
    }
    switch (block.type) {
      case "list":
        for (const name of block.columns) known(name);
        fit(
          block.groupBy,
          "groupBy",
          avalonSpaceFits.group,
          "Groups and board columns come from a choice or a person",
        );
        fit(block.total, "total", avalonSpaceFits.sum, "A total adds up a number or money");
        if (block.layout === "calendar")
          fit(
            block.dateField,
            "dateField",
            avalonSpaceFits.date,
            "A calendar places records on a date",
          );
        if (block.opens !== undefined && !pages.includes(block.opens))
          out.push({
            code: "unknown_part",
            part,
            message: `There is no page ${block.opens} to open.`,
            allowed: pages,
          });
        break;
      case "figure":
      case "chart":
        if (block.agg.op === "sum")
          fit(block.agg.field, "agg", avalonSpaceFits.sum, "A sum adds up a number or money");
        if (block.type === "figure")
          fit(
            block.groupBy,
            "groupBy",
            avalonSpaceFits.group,
            "Groups come from a choice or a person",
          );
        else
          fit(block.axis, "axis", avalonSpaceFits.axis, "An axis is a choice, a person or a date");
        break;
      case "record":
        for (const name of block.fields) known(name);
        break;
      case "actions":
        for (const item of block.items) {
          // Each item asks for its own list's fields, not the first item's.
          const own = item.list === list ? offered : fieldsOf(item.list);
          if (own === undefined) {
            out.push({
              code: "unknown_source",
              part,
              message: isSpaceRegister(item.list)
                ? AVALON_SPACE_LIST_HELP
                : `${item.label} adds to ${item.list}, which isn't a list you can use.`,
              allowed: readable,
            });
            continue;
          }
          const names = own.map((one) => one.name);
          for (const name of item.ask)
            if (!names.includes(name))
              out.push({
                code: "unknown_field",
                part,
                message: `${name} isn't a field on ${item.list} you can use.`,
                allowed: names,
              });
        }
        break;
    }
  }
  return out;
}

/** A group of a block's rows: one board column, or all of them when it isn't grouped. */
export interface AvalonSpaceGroup {
  /** The value the rows share, as text (a choice's id, a person); null holds rows with none. */
  readonly value: string | null;
  readonly rows: ReadonlyArray<AvalonSpaceRow>;
}

const DAY = 86_400_000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const dayCounters = new Map<string, (ms: number) => number>();

/**
 * The calendar day a moment falls on in `zone` (the company's), as whole days since 1970-01-01 on
 * that calendar; UTC without one. An offset is looked up once per UTC day, and per moment only on
 * a day the zone's offset changes.
 */
export const avalonSpaceDayIn = (zone: string | undefined): ((ms: number) => number) => {
  if (zone === undefined || zone === "UTC") return (ms) => Math.floor(ms / DAY);
  const known = dayCounters.get(zone);
  if (known !== undefined) return known;
  const offsetAt = (ms: number) =>
    DateTime.zonedOffset(DateTime.makeZonedUnsafe(ms, { timeZone: zone }));
  const byUtcDay = new Map<number, number | null>();
  const count = (ms: number) => {
    const utcDay = Math.floor(ms / DAY);
    let steady = byUtcDay.get(utcDay);
    if (steady === undefined) {
      const start = offsetAt(utcDay * DAY);
      steady = start === offsetAt(utcDay * DAY + DAY - 1) ? start : null;
      byUtcDay.set(utcDay, steady);
    }
    return Math.floor((ms + (steady ?? offsetAt(ms))) / DAY);
  };
  dayCounters.set(zone, count);
  return count;
};

/** The first moment of the calendar day after `now`'s in `zone`: when "today" next changes. */
export const avalonSpaceNextDayAt = (now: number, zone: string | undefined): number => {
  const dayIn = avalonSpaceDayIn(zone);
  const today = dayIn(now);
  let before = now;
  let after = now + 2 * DAY;
  while (after - before > 1) {
    const middle = Math.floor((before + after) / 2);
    if (dayIn(middle) > today) after = middle;
    else before = middle;
  }
  return after;
};

/** "today", "today+7", "today-30", an ISO day or a moment, as its calendar day in the context's zone. */
const dayOf = (text: string, context: AvalonSpaceContext): number | null => {
  const dayIn = avalonSpaceDayIn(context.zone);
  const relative = /^today(?:([+-])(\d{1,4}))?$/.exec(text);
  if (relative !== null)
    return dayIn(context.now) + (relative[1] === "-" ? -1 : 1) * Number(relative[2] ?? 0);
  const at = Date.parse(text);
  if (Number.isNaN(at)) return null;
  // A bare day names that calendar day wherever it is read.
  return DATE_ONLY.test(text) ? Math.floor(at / DAY) : dayIn(at);
};

/** A value as text for comparing and grouping: a link by key, money by amount. */
export const avalonSpaceValueKey = (value: AvalonSpaceValue | undefined): string | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value === "" ? null : value;
  if (typeof value === "number") return String(value);
  return "key" in value ? value.key : String(value.minor);
};

const isMoney = Schema.is(AvalonSignedMoney);

const compareMoney = (raw: AvalonSpaceValue | undefined, boundText: string): number | null => {
  if (!isMoney(raw) || !boundText.trim()) return null;
  const bound = BigDecimal.fromString(boundText.trim());
  if (Option.isNone(bound)) return null;
  const at = BigDecimal.make(BigInt(raw.minor), avalonCurrency(raw.currency).decimals);
  return BigDecimal.Order(at, bound.value);
};

const amountOf = (value: AvalonSpaceValue | undefined): number | null =>
  typeof value === "number"
    ? value
    : value !== null && typeof value === "object" && "minor" in value
      ? value.minor
      : null;

export interface AvalonSpaceContext {
  readonly me: string;
  readonly now: number;
  /** The open page's record. */
  readonly param?: string | undefined;
  /** The company's zone, whose calendar days "today" and date groups count in; UTC without one. */
  readonly zone?: string | undefined;
}

/** Missing input is not a blank value. An unresolved reference makes the whole clause false. */
export function avalonSpaceFilterValue(
  { op, value }: AvalonSpaceWhere,
  context: Pick<AvalonSpaceContext, "me" | "param">,
): AvalonSpaceWhere["value"] | null {
  if (op === "empty" || op === "set" || value === undefined) return undefined;
  const resolve = (text: string) => {
    if (text === "me") return context.me;
    if (text === "$param.key") return context.param?.trim() ? context.param : null;
    return text;
  };
  if (typeof value === "string") return resolve(value);
  const values = value.map(resolve);
  return values.every((item) => item !== null) ? values : null;
}

const matches = (
  where: AvalonSpaceWhere,
  raw: AvalonSpaceValue | undefined,
  context: AvalonSpaceContext,
  field: AvalonSpaceField | undefined,
): boolean => {
  const wanted = avalonSpaceFilterValue(where, context);
  if (wanted === null) return false;
  const one = typeof wanted === "string" ? wanted : null;
  const value = avalonSpaceValueKey(raw);
  const empty = value === null;
  switch (where.op) {
    case "empty":
      return empty;
    case "set":
      return !empty;
    case "is":
      return one !== null && value === one;
    case "not":
      return one === null || value !== one;
    case "in":
      return Array.isArray(wanted) && wanted.includes(value ?? "");
    case "has":
      return one !== null && !empty && value.toLowerCase().includes(one.toLowerCase());
    case "before":
    case "after": {
      if (empty || one === null) return false;
      if (field?.kind === "money") {
        const order = compareMoney(raw, one);
        if (order === null) return false;
        return where.op === "before" ? order < 0 : order > 0;
      }
      if (field?.kind === "number") {
        if (typeof raw !== "number" || !Number.isFinite(raw)) return false;
        const trimmed = one.trim();
        const bound = trimmed === "" ? Number.NaN : Number(trimmed);
        if (!Number.isFinite(bound)) return false;
        return where.op === "before" ? raw < bound : raw > bound;
      }
      if (field?.kind !== "date") return false;
      const at = dayOf(value, context);
      const bound = dayOf(one, context);
      if (at === null || bound === null) return false;
      return where.op === "before" ? at < bound : at > bound;
    }
  }
};

const spaceCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** A source's rows for one reader: those meeting every condition, sorted. */
export function avalonSpaceSourceRows(
  source: AvalonSpaceSource,
  fields: ReadonlyArray<AvalonSpaceField>,
  rows: ReadonlyArray<AvalonSpaceRow>,
  context: AvalonSpaceContext,
): ReadonlyArray<AvalonSpaceRow> {
  const fieldOf = (name: string) => fields.find((field) => field.name === name);
  const kept = rows.filter((row) =>
    (source.where ?? []).every(
      (where) =>
        (!where.field.includes(".") || Object.hasOwn(row.values, where.field)) &&
        matches(where, row.values[where.field], context, fieldOf(where.field)),
    ),
  );
  const sort = source.sort;
  if (sort === undefined) return kept;
  const options = fieldOf(sort.field)?.options?.map((option) => option.id);
  const text = (row: AvalonSpaceRow) => {
    const raw = row.values[sort.field];
    return raw !== null && typeof raw === "object" && "title" in raw
      ? raw.title
      : avalonSpaceValueKey(raw);
  };
  return [...kept].sort((a, b) => {
    const x = text(a);
    const y = text(b);
    if (x === y) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    const p = amountOf(a.values[sort.field]);
    const q = amountOf(b.values[sort.field]);
    const order =
      options !== undefined && options.includes(x) && options.includes(y)
        ? options.indexOf(x) - options.indexOf(y)
        : p !== null && q !== null
          ? p - q
          : spaceCollator.compare(x, y);
    return sort.dir === "desc" ? -order : order;
  });
}

/** Bucket granularity for a date axis chosen automatically from the span of the data. */
export const avalonSpaceDateBucket = (
  rows: ReadonlyArray<AvalonSpaceRow>,
  groupBy: string,
): AvalonSpaceBucket => {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const row of rows) {
    const raw = avalonSpaceValueKey(row.values[groupBy]);
    if (raw === null) continue;
    const ms = Date.parse(raw);
    if (Number.isNaN(ms)) continue;
    if (ms < min) min = ms;
    if (ms > max) max = ms;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return "day";
  const spanDays = (max - min) / DAY;
  if (spanDays <= 90) return "day";
  if (spanDays <= 540) return "week";
  return "month";
};

const isoDayOf = (day: number) => DateTime.formatIsoDateUtc(DateTime.makeUnsafe(day * DAY));

/** A date's group: its calendar day in the zone, that week's Monday, or the month (`YYYY-MM`). */
const dateBucketKey = (
  raw: string,
  bucket: AvalonSpaceBucket,
  context: AvalonSpaceContext,
  labels: Map<number, string>,
): string => {
  const day = dayOf(raw, context);
  if (day === null) return raw;
  // 1970-01-01 (day 0) was a Thursday, 3 days after a Monday.
  const first = bucket === "week" ? day - ((((day + 3) % 7) + 7) % 7) : day;
  let label = labels.get(first);
  if (label === undefined) {
    label = bucket === "month" ? isoDayOf(first).slice(0, 7) : isoDayOf(first);
    labels.set(first, label);
  }
  return label;
};

/**
 * Rows grouped in a single pass: a choice in its options' order, every option a group even when
 * empty (unless the source's own conditions rule it out), date fields bucketed by day/week/month
 * based on data span, then any other value; none come last, under null.
 */
export function avalonSpaceGroups(
  source: AvalonSpaceSource,
  fields: ReadonlyArray<AvalonSpaceField>,
  rows: ReadonlyArray<AvalonSpaceRow>,
  groupBy: string | undefined,
  context: AvalonSpaceContext,
): ReadonlyArray<AvalonSpaceGroup> {
  if (groupBy === undefined) return [{ value: null, rows }];
  const field = fields.find((one) => one.name === groupBy);
  const options = (field?.options ?? [])
    .map((option) => option.id)
    .filter((option) =>
      (source.where ?? [])
        .filter((where) => where.field === groupBy)
        .every((where) => matches(where, option, context, field)),
    );
  const isDate = field?.kind === "date";
  const bucket = isDate ? avalonSpaceDateBucket(rows, groupBy) : null;
  const labels = new Map<number, string>();
  const buckets = new Map<string, Array<AvalonSpaceRow>>();
  for (const option of options) buckets.set(option, []);
  const none: Array<AvalonSpaceRow> = [];
  for (const row of rows) {
    if (groupBy.includes(".") && !Object.hasOwn(row.values, groupBy)) continue;
    const raw = avalonSpaceValueKey(row.values[groupBy]);
    if (raw === null) {
      none.push(row);
      continue;
    }
    const key = bucket === null ? raw : dateBucketKey(raw, bucket, context, labels);
    let list = buckets.get(key);
    if (list === undefined) {
      list = [];
      buckets.set(key, list);
    }
    list.push(row);
  }
  const entries = [...buckets.entries()];
  if (isDate) entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const grouped: Array<AvalonSpaceGroup> = entries.map(([value, groupRows]) => ({
    value,
    rows: groupRows,
  }));
  return none.length === 0 ? grouped : [...grouped, { value: null, rows: none }];
}

/**
 * A count, or a sum per currency (money, in minor units) or plain (a number). Values that aren't
 * amounts are left out, so a sum never mixes currencies or adds text.
 */
export function avalonSpaceAggregate(
  agg: AvalonSpaceAgg,
  rows: ReadonlyArray<AvalonSpaceRow>,
  /** The currency a sum with nothing in it shows, such as an empty stage's ₹0. */
  empty: string | null = null,
): ReadonlyArray<{ readonly amount: number; readonly currency: string | null }> {
  if (agg.op === "count") return [{ amount: rows.length, currency: null }];
  const sums = new Map<string | null, number>();
  for (const row of rows) {
    const value = row.values[agg.field];
    if (typeof value === "number") sums.set(null, (sums.get(null) ?? 0) + value);
    else if (value !== null && typeof value === "object" && "minor" in value)
      sums.set(value.currency, (sums.get(value.currency) ?? 0) + value.minor);
  }
  if (sums.size === 0) return [{ amount: 0, currency: empty }];
  return [...sums].map(([currency, amount]) => ({ amount, currency }));
}

/** The first currency a sum over these rows meets, for its empty groups to show. */
export function avalonSpaceCurrencyOf(agg: AvalonSpaceAgg, rows: ReadonlyArray<AvalonSpaceRow>) {
  if (agg.op === "count") return null;
  for (const row of rows) {
    const value = row.values[agg.field];
    if (value !== null && typeof value === "object" && "currency" in value) return value.currency;
  }
  return null;
}
