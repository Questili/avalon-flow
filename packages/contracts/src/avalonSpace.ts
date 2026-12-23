import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import * as SchemaIssue from "effect/SchemaIssue";
import * as SchemaParser from "effect/SchemaParser";
import * as SchemaTransformation from "effect/SchemaTransformation";

import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { AvalonPersonId, AvalonLabelText } from "./avalonChat.ts";
import {
  AvalonComputedField,
  AvalonRegisterAction,
  AvalonListFieldKey,
  AvalonComputedName,
} from "./avalonFinance.ts";
import { avalonCurrency } from "./avalonCurrency.ts";
import { AvalonListId, AvalonMoney, AvalonSignedMoney } from "./avalonMoney.ts";
import { AvalonNextPageCursor } from "./avalonSchemas.ts";
import { AvalonRecordKey, AvalonWorkSteps } from "./avalonWork.ts";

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
      /** Rows past what is sent in this initial page. */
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
