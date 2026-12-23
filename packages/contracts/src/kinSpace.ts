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

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { KinChatError, KinOrgId, KinPersonId, KinLabelText } from "./kinChat.ts";
import {
  KinComputedField,
  KinRegisterAction,
  KinRegisterFeatures,
  KinListDefinition,
  KinListFieldKey,
  KinComputedName,
  KinPaymentInput,
  KinPaymentVoidInput,
} from "./kinFinance.ts";
import { kinCurrency } from "./kinCurrency.ts";
import { KinListId, KinMoney, KinSignedMoney } from "./kinMoney.ts";
import {
  KinNextPageCursor,
  KinPageInputFields,
  KinRequestId,
  KinWorkPageFields,
} from "./kinSchemas.ts";
import { KinRecordKey, KinWorkPrincipal, KinWorkSteps } from "./kinWork.ts";

/**
 * A space: each person's own pages of blocks over the company's records. Every block fits any
 * container; a data block keeps its `source` apart from how it draws, so it changes kind and keeps
 * its records. The host sends only the lists a person may read, so a definition grants nothing.
 */
export const KinSpaceId = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,39}$/));
export type KinSpaceId = typeof KinSpaceId.Type;
const PartId = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,39}$/));
export const KinSpaceFieldName = Schema.String.check(
  Schema.isPattern(/^[a-z][a-zA-Z0-9_]{0,39}(?:\.[a-z][a-zA-Z0-9_]{0,39})?$/),
);
const Label = KinTrimmedText;
const Value = KinTrimmedText;

/** The lists a source may read; each is read and written by its own governed code on the host. */
export const KIN_SPACE_LISTS = ["clients", "deals", "work", "projects", "invoices"] as const;
export const KinSpaceRegister = Schema.TemplateLiteral([Schema.Literal("list:"), KinListId]).check(
  Schema.isPattern(/^list:[a-z][a-z0-9_]{1,39}$/),
);
export type KinSpaceRegister = typeof KinSpaceRegister.Type;
const isSpaceRegister = Schema.is(KinSpaceRegister);
export const kinSpaceRegisterId = (list: string): string | null =>
  isSpaceRegister(list) ? list.slice(5) : null;
const KinSpaceBuiltin = Schema.Literals(KIN_SPACE_LISTS);
export const kinSpaceIsBuiltin = Schema.is(KinSpaceBuiltin);
export const KinSpaceList = Schema.Union([KinSpaceBuiltin, KinSpaceRegister]);
export type KinSpaceList = typeof KinSpaceList.Type;

const KIN_SPACE_FIELD_KINDS = [
  "text",
  "number",
  "money",
  "date",
  "person",
  "choice",
  "link",
] as const;
export type KinSpaceFieldKind = (typeof KIN_SPACE_FIELD_KINDS)[number];

/** A field a list offers this reader, as the host describes it; never stored in a definition. */
export const KinSpaceField = Schema.Struct({
  name: KinSpaceFieldName,
  label: Schema.String,
  kind: Schema.Literals(KIN_SPACE_FIELD_KINDS),
  /** A choice's values, in the order a board's columns show them. */
  options: Schema.optional(Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String }))),
  /** The list a link points at. */
  to: Schema.optional(KinSpaceList),
  attachment: Schema.optional(Schema.Literal(true)),
  /** Whether a block may change it: drag on a board, an editor in a record. */
  writes: Schema.Boolean,
  /** Text that runs to several lines, such as notes. */
  multiline: Schema.optional(Schema.Literal(true)),
  /** What a reader should know about its values, such as only some rows carrying one. */
  note: Schema.optional(Schema.String),
});
export type KinSpaceField = typeof KinSpaceField.Type;

/**
 * One condition; a block keeps the records that meet all of them. `value` may be "me" (a person),
 * "$param.key" (the page's record), "today" or "today+7" / "today-30" (a date).
 */
export const KIN_SPACE_OPS = ["is", "not", "in", "has", "empty", "set", "before", "after"] as const;
export const KinSpaceWhere = Schema.Struct({
  field: KinSpaceFieldName,
  op: Schema.Literals(KIN_SPACE_OPS),
  value: Schema.optional(Schema.Union([Value, Schema.Array(Value)])),
});
export type KinSpaceWhere = typeof KinSpaceWhere.Type;

/** Which records a data block is given: a list read as the reader may, filtered and sorted. */
/**
 * What a source may later be asked for besides its rows: changes since a moment, the state as of
 * one, a what-if scenario, or the records around one anchor. Accepted and kept; not used yet.
 */
const Param = Schema.String;
export const KinSpaceSourceParams = Schema.Struct({
  since: Schema.optional(Param),
  asOf: Schema.optional(Param),
  scenario: Schema.optional(Param),
  anchor: Schema.optional(Param),
});
export type KinSpaceSourceParams = typeof KinSpaceSourceParams.Type;

export const KinSpaceSource = Schema.Struct({
  list: KinSpaceList,
  params: Schema.optional(KinSpaceSourceParams),
  where: Schema.optional(Schema.Array(KinSpaceWhere)),
  sort: Schema.optional(
    Schema.Struct({
      field: KinSpaceFieldName,
      dir: Schema.optional(Schema.Literals(["asc", "desc"])),
    }),
  ),
});
export type KinSpaceSource = typeof KinSpaceSource.Type;

const outer = {
  id: PartId,
  title: Schema.optional(Label),
  hidden: Schema.optional(Schema.Boolean),
  /** Beside the main column on a wide screen; in order on a narrow one. */
  column: Schema.optional(Schema.Literals(["main", "side"])),
};
const Fields = Schema.Array(KinSpaceFieldName).check(Schema.isMinLength(1));
const PageId = PartId;

/** How a list draws its records; `views` are the ones a reader may pick for themselves. */
export const KIN_SPACE_LAYOUTS = ["rows", "table", "board", "calendar"] as const;
export type KinSpaceLayout = (typeof KIN_SPACE_LAYOUTS)[number];
const listBase = {
  ...outer,
  type: Schema.Literal("list"),
  source: KinSpaceSource,
  columns: Fields,
  views: Schema.optional(Schema.Array(Schema.Literals(KIN_SPACE_LAYOUTS))),
  /** A number or money field summed per group and overall (money per currency). */
  total: Schema.optional(KinSpaceFieldName),
  /** The page a record opens in place, given its key. */
  opens: Schema.optional(PageId),
};
export const KinSpaceListBlock = Schema.Union([
  /** A board's columns are its group's values, so it can't be without one. */
  Schema.Struct({ ...listBase, layout: Schema.Literal("board"), groupBy: KinSpaceFieldName }),
  /** A calendar places records on a date, so it can't be without one. */
  Schema.Struct({
    ...listBase,
    layout: Schema.Literal("calendar"),
    dateField: KinSpaceFieldName,
    groupBy: Schema.optional(KinSpaceFieldName),
  }),
  Schema.Struct({
    ...listBase,
    layout: Schema.Literals(["rows", "table"]),
    groupBy: Schema.optional(KinSpaceFieldName),
  }),
]);
export type KinSpaceListBlock = typeof KinSpaceListBlock.Type;

/** A count, or a sum of a number or money field; money sums stay one per currency. */
export const KinSpaceAgg = Schema.Union([
  Schema.Struct({ op: Schema.Literal("count") }),
  Schema.Struct({ op: Schema.Literal("sum"), field: KinSpaceFieldName }),
]);
export type KinSpaceAgg = typeof KinSpaceAgg.Type;

export const KinSpaceFigure = Schema.Struct({
  ...outer,
  type: Schema.Literal("figure"),
  source: KinSpaceSource,
  agg: KinSpaceAgg,
  /** One figure per value of a choice or person field. */
  groupBy: Schema.optional(KinSpaceFieldName),
});
export type KinSpaceFigure = typeof KinSpaceFigure.Type;

export const KinSpaceChart = Schema.Struct({
  ...outer,
  type: Schema.Literal("chart"),
  source: KinSpaceSource,
  chart: Schema.Literals(["bar", "line"]),
  /** A choice, person or date field along the bottom. */
  axis: KinSpaceFieldName,
  agg: KinSpaceAgg,
});
export type KinSpaceChart = typeof KinSpaceChart.Type;

/** What a person may start from a block, each through `Operations.run` on the host. */
const KIN_SPACE_ACTIONS = ["record.add"] as const;
export const KinSpaceActions = Schema.Struct({
  ...outer,
  type: Schema.Literal("actions"),
  items: Schema.Array(
    Schema.Struct({
      id: PartId,
      label: Label,
      op: Schema.Literals(KIN_SPACE_ACTIONS),
      list: KinSpaceList,
      /** Fields asked for before it runs; the first is required. */
      ask: Fields,
      /** Values it always sets, such as a client's kind. */
      set: Schema.optional(Schema.Record(KinSpaceFieldName, Value)),
    }),
  ).check(Schema.isMinLength(1)),
});
export type KinSpaceActions = typeof KinSpaceActions.Type;

/** One record, the page's (`$param.key`): its fields to read, and change where they may. */
export const KinSpaceRecordBlock = Schema.Struct({
  ...outer,
  type: Schema.Literal("record"),
  list: KinSpaceList,
  fields: Fields,
});
export type KinSpaceRecordBlock = typeof KinSpaceRecordBlock.Type;

// These use their own governed readers, not the Space's row projection.
export const KIN_SPACE_NATIVE_SLOTS = {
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
export type KinSpaceNativeSlot = keyof typeof KIN_SPACE_NATIVE_SLOTS;
export const kinSpaceIsNativeSlot = (slot: string): slot is KinSpaceNativeSlot =>
  Object.hasOwn(KIN_SPACE_NATIVE_SLOTS, slot);

// These open the same controls as a person's own screen. Layouts supply neither
// arguments nor an operation name, and opening a control never submits it.
export const KIN_SPACE_COMMANDS = {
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
export type KinSpaceCommand = keyof typeof KIN_SPACE_COMMANDS;
export const kinSpaceIsCommand = (slot: string): slot is KinSpaceCommand =>
  Object.hasOwn(KIN_SPACE_COMMANDS, slot);
export const kinSpaceIsHomeSlot = (slot: string): slot is KinSpaceNativeSlot | KinSpaceCommand =>
  kinSpaceIsNativeSlot(slot) || kinSpaceIsCommand(slot);

/** These use only the record opened by the reader, never a layout-supplied key. */
export const KIN_SPACE_RECORD_SLOTS = {
  taskActions: "Task actions",
  projectActions: "Project actions",
  clientActions: "Client actions",
  invoiceActions: "Invoice actions",
  entryActions: "List entry actions",
} as const;
export type KinSpaceRecordSlot = keyof typeof KIN_SPACE_RECORD_SLOTS;
export const kinSpaceIsRecordSlot = (slot: string): slot is KinSpaceRecordSlot =>
  Object.hasOwn(KIN_SPACE_RECORD_SLOTS, slot);
/**
 * Any name decodes, so a client older than a slot still draws the rest of the space and says to
 * update for that one; a change that adds a slot is checked against `KIN_SPACE_SLOTS` instead.
 */
export const KinSpaceSlot = Schema.Struct({
  ...outer,
  type: Schema.Literal("slot"),
  slot: Schema.String,
  when: Schema.optional(Schema.Literal("bankUnread")),
});
export type KinSpaceSlot = typeof KinSpaceSlot.Type;

export interface KinSpaceContainer {
  readonly type: "container";
  readonly id: string;
  readonly title?: string | undefined;
  readonly hidden?: boolean | undefined;
  readonly column?: "main" | "side" | undefined;
  readonly direction?: "row" | "column" | undefined;
  readonly blocks: ReadonlyArray<KinSpaceBlock>;
}
export type KinSpaceBlock =
  | KinSpaceContainer
  | KinSpaceListBlock
  | KinSpaceFigure
  | KinSpaceChart
  | KinSpaceActions
  | KinSpaceRecordBlock
  | KinSpaceSlot;

const KinSpaceLeafBlock = Schema.Union([
  KinSpaceListBlock,
  KinSpaceFigure,
  KinSpaceChart,
  KinSpaceActions,
  KinSpaceRecordBlock,
  KinSpaceSlot,
]);
const containerFields = {
  ...outer,
  type: Schema.Literal("container"),
  direction: Schema.optional(Schema.Literals(["row", "column"])),
};
const KinSpaceContainerShell = Schema.Struct({
  ...containerFields,
  blocks: Schema.Array(Schema.Unknown),
});

/** The part's shape, recursive, for types and JSON Schema; decoding walks it without recursion. */
const KinSpacePartShape: Schema.Codec<KinSpaceBlock> = Schema.suspend(
  (): Schema.Codec<KinSpaceBlock> =>
    Schema.Union([
      KinSpaceContainerShape,
      KinSpaceListBlock,
      KinSpaceFigure,
      KinSpaceChart,
      KinSpaceActions,
      KinSpaceRecordBlock,
      KinSpaceSlot,
    ]),
).annotate({ identifier: "KinSpacePart" });
const KinSpaceContainerShape = Schema.Struct({
  ...containerFields,
  blocks: Schema.Array(KinSpacePartShape),
}).annotate({ identifier: "KinSpaceContainer" });

const decodeLeaf = SchemaParser.decodeUnknownEffect(KinSpaceLeafBlock);
const decodeShell = SchemaParser.decodeUnknownEffect(KinSpaceContainerShell);
const isContainerLike = (raw: unknown) =>
  typeof raw === "object" &&
  raw !== null &&
  (raw as { readonly type?: unknown }).type === "container";

interface Level {
  readonly shell: typeof KinSpaceContainerShell.Type;
  readonly out: Array<KinSpaceBlock>;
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
  let whole: KinSpaceContainer | undefined;
  while (levels.length > 0) {
    const top = levels[levels.length - 1]!;
    if (top.out.length === top.shell.blocks.length) {
      levels.pop();
      const built: KinSpaceContainer = { ...top.shell, blocks: top.out };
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
    id: "kin/space/containerShape",
    payload: null,
    schemas: [KinSpaceContainerShape.ast],
  },
  toJsonSchema: ({ schemas }) => schemas[0]!,
});

export const KinSpaceContainer = Schema.declareConstructor<KinSpaceContainer>()(
  [],
  () => decodeContainerTree,
  {
    expected: "a space container",
    toCodecJson: () =>
      Schema.link<KinSpaceContainer>()(
        Schema.Json.check(containerShape),
        SchemaTransformation.transform({
          decode: (raw) => raw as unknown as KinSpaceContainer,
          encode: (container) => container as unknown as Schema.Json,
        }),
      ),
  },
);

/** Any one part, a container with what it holds. */
export const KinSpacePart: Schema.Codec<KinSpaceBlock> = Schema.Union([
  KinSpaceContainer,
  KinSpaceListBlock,
  KinSpaceFigure,
  KinSpaceChart,
  KinSpaceActions,
  KinSpaceRecordBlock,
  KinSpaceSlot,
]);
const Blocks = Schema.Array(KinSpacePart);

export const KinSpacePage = Schema.Struct({
  id: PageId,
  title: Schema.optional(Label),
  /** A page given one record by its key opens in place, beside the page it was opened from. */
  param: Schema.optional(Schema.Literal("key")),
  blocks: Blocks,
});
export type KinSpacePage = typeof KinSpacePage.Type;

const CustomLabel = KinLabelText.check(Schema.isMaxLength(60));
const FieldSpec = Schema.Struct({
  list: KinSpaceBuiltin,
  label: CustomLabel,
  kind: Schema.Literals(["text", "choice", "step"]),
  choices: Schema.optional(Schema.Array(CustomLabel).check(Schema.isMaxLength(30))),
});
export const KinSpaceCustomField = Schema.Struct({
  ...FieldSpec.fields,
  // Older clients reject new custom kinds but already understand date list descriptors.
  format: Schema.optional(Schema.Literal("date")),
  name: KinSpaceFieldName,
  retired: Schema.optional(Schema.Literal(true)),
});
export type KinSpaceCustomField = typeof KinSpaceCustomField.Type;
const FieldEdit = Schema.Union([
  Schema.TaggedStruct("add", {
    ...FieldSpec.fields,
    kind: Schema.Literals([...FieldSpec.fields.kind.literals, "date"]),
  }),
  Schema.TaggedStruct("rename", { name: KinSpaceFieldName, label: CustomLabel }),
  Schema.TaggedStruct("retire", { name: KinSpaceFieldName, retired: Schema.Boolean }),
]);

/** Pieces of a built-in space's home that the clients draw themselves and a person may hide. */
export const KIN_SPACE_HOME_PARTS = [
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
export const KinSpaceHomePart = Schema.Literals(KIN_SPACE_HOME_PARTS);
export type KinSpaceHomePart = typeof KinSpaceHomePart.Type;
const HiddenParts = Schema.Array(KinSpaceHomePart).check(
  Schema.isUnique(),
  Schema.isMaxLength(KIN_SPACE_HOME_PARTS.length),
);

export const KIN_SPACE_ICONS = [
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
export const KinSpaceIcon = Schema.Literals(KIN_SPACE_ICONS);
export type KinSpaceIcon = typeof KinSpaceIcon.Type;

export const KinSpaceComputations = Schema.Array(
  Schema.Struct({ list: KinSpaceList, ...KinComputedField.fields }),
).check(Schema.isMaxLength(24));
export const KinSpaceBody = Schema.Struct({
  computed: Schema.optional(KinSpaceComputations),
  icon: Schema.optional(KinSpaceIcon),
  name: Label,
  version: Schema.Literal(1),
  /** All content is explicit. Removing the final slot must not bring a built-in home back. */
  composed: Schema.optional(Schema.Literal(true)),
  pages: Schema.Array(KinSpacePage).check(Schema.isMinLength(1)),
  /** Left out of the dock; it still opens by its address, and `dock` true brings it back. */
  dock: Schema.optional(Schema.Literal(false)),
  /**
   * Home parts left out, set only by a person on screen, never by a model op. Left out, the
   * starter's defaults apply; an empty array shows every part.
   */
  hiddenParts: Schema.optional(HiddenParts),
});
export type KinSpaceBody = typeof KinSpaceBody.Type;

/** A value as a space carries it: text (a day ISO, a person `person:<id>`), a number, money, a link. */
export const KinSpaceValue = Schema.Union([
  Schema.String,
  Schema.Number,
  KinSignedMoney,
  Schema.Struct({ key: KinRecordKey, title: Schema.String }),
  Schema.Null,
]);
export type KinSpaceValue = typeof KinSpaceValue.Type;
export const KinSpaceValues = Schema.Record(Schema.String, KinSpaceValue);
export type KinSpaceValues = typeof KinSpaceValues.Type;

/** Dropping a task has its own confirmation. Keep its label for reading, not as a quick edit. */
export function kinSpaceCanChoose(
  list: KinSpaceList,
  field: string,
  value: string | null,
  row?: KinSpaceRow,
) {
  if (field !== "state") return true;
  if (list === "work") return !!value && value !== "dropped";
  return !row?.can.states || (!!value && row.can.states.includes(value));
}

export const KinSpaceRow = Schema.Struct({
  key: KinRecordKey,
  rev: NonNegativeInt,
  values: KinSpaceValues,
  files: Schema.optional(Schema.Record(KinSpaceFieldName, Schema.Array(KinTrimmedText))),
  rollups: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        count: NonNegativeInt,
        totals: Schema.Array(KinSignedMoney),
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
export type KinSpaceRow = typeof KinSpaceRow.Type;

/** One change to a person's definition, as its history and receipt show it. */
export const KinSpaceChangeNote = Schema.Struct({
  rev: NonNegativeInt,
  /** "you", or the agent that made it for them, by name. */
  by: Schema.String,
  agent: Schema.Boolean,
  /** Where it came from: screen, chat, key or schedule. */
  via: Schema.String,
  why: Schema.NullOr(Schema.String),
  at: Schema.String,
});
export type KinSpaceChangeNote = typeof KinSpaceChangeNote.Type;

export const KinSpaceSum = Schema.Struct({
  amount: Schema.Number,
  currency: Schema.NullOr(Schema.String),
});
export type KinSpaceSum = typeof KinSpaceSum.Type;

/** How a date axis groups its records, chosen from how far apart they are. */
const KIN_SPACE_BUCKETS = ["day", "week", "month"] as const;
export type KinSpaceBucket = (typeof KIN_SPACE_BUCKETS)[number];

export const KinSpaceGroupSummary = Schema.Struct({
  value: Schema.NullOr(Schema.String),
  count: NonNegativeInt,
  sums: Schema.optional(Schema.Array(KinSpaceSum)),
  unseen: Schema.optional(Schema.Literal(true)),
  /** Top rows of this group under the block's sort, for truthful outlines. */
  sampleRows: Schema.optional(Schema.Array(KinSpaceRow)),
});
export type KinSpaceGroupSummary = typeof KinSpaceGroupSummary.Type;

export const KinSpaceMissingCount = Schema.Struct({
  field: KinSpaceFieldName,
  count: NonNegativeInt,
});
export type KinSpaceMissingCount = typeof KinSpaceMissingCount.Type;

/** Server-computed totals and group counts for one data block across all matching records. */
export const KinSpaceBlockSummary = Schema.Struct({
  id: PartId,
  count: NonNegativeInt,
  sums: Schema.optional(Schema.Array(KinSpaceSum)),
  currency: Schema.optional(Schema.NullOr(Schema.String)),
  unseen: Schema.optional(Schema.Literal(true)),
  groups: Schema.optional(Schema.Array(KinSpaceGroupSummary)),
  /** Date groups' span: each group's value is the day, the week's Monday, or the month (`YYYY-MM`). */
  bucket: Schema.optional(Schema.Literals(KIN_SPACE_BUCKETS)),
  /** Top rows of this block under its sort, for truthful outlines. */
  sampleRows: Schema.optional(Schema.Array(KinSpaceRow)),
  /** Exact count of matching rows missing key fields (total, dateField, groupBy, agg.field). */
  missing: Schema.optional(Schema.Array(KinSpaceMissingCount)),
});
export type KinSpaceBlockSummary = typeof KinSpaceBlockSummary.Type;

const ChildId = KinTrimmedText.check(Schema.isMaxLength(100));
export const kinSpaceChildId = ({ from, via }: { from: string; via: string }) => from + ":" + via;

export const KinSpaceOpenedRecord = Schema.Struct({
  discussion: Schema.optional(Schema.Boolean),
  steps: Schema.optional(Schema.Boolean),
  can: Schema.optional(Schema.Struct({ discuss: Schema.Boolean, steps: Schema.Boolean })),
  actions: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: KinComputedName,
        label: Label,
        requiresConfirm: Schema.Boolean,
        inputs: KinRegisterAction.fields.inputs,
      }),
    ),
  ),
  children: Schema.optional(
    Schema.Array(
      Schema.Struct({
        list: KinSpaceRegister,
        childId: Schema.optional(ChildId),
        via: KinComputedName,
        label: Label,
        fields: Schema.Array(KinSpaceField),
        rows: Schema.Array(KinSpaceRow),
        total: NonNegativeInt,
        nextCursor: Schema.optional(Schema.NullOr(Schema.String)),
        can: Schema.optional(
          Schema.Struct({ add: Schema.Boolean, edit: Schema.Boolean, remove: Schema.Boolean }),
        ),
        editableFields: Schema.optional(Schema.Array(KinListFieldKey)),
      }),
    ),
  ),
  /** Only the selected record’s detail, never copied into list rows. */
  brief: Schema.optional(Schema.String),
  balance: Schema.optional(KinMoney),
  received: Schema.optional(KinMoney),
  checklist: Schema.optional(KinWorkSteps),
  urgent: Schema.optional(Schema.Literal(true)),
  project: Schema.optional(Schema.String),
  party: Schema.optional(Schema.String),
  milestone: Schema.optional(Schema.String),
  list: KinSpaceList,
  row: KinSpaceRow,
});
export type KinSpaceOpenedRecord = typeof KinSpaceOpenedRecord.Type;

export const KinSpaceView = Schema.Struct({
  privateArchived: Schema.optional(Schema.Boolean),
  space: KinSpaceId,
  team: Schema.optional(
    Schema.Struct({
      rev: NonNegativeInt,
      edit: Schema.Boolean,
      manage: Schema.optional(Schema.Literal(true)),
      archived: Schema.optional(Schema.Literal(true)),
      editorRev: Schema.optional(NonNegativeInt),
      editors: Schema.optional(Schema.Array(KinPersonId)),
      eligible: Schema.optional(Schema.Array(KinPersonId)),
      fields: Schema.optional(Schema.Array(KinSpaceCustomField)),
      /** Without a copy of their own, this person sees the team's changed layout, not the starter. */
      shown: Schema.optional(Schema.Literal(true)),
    }),
  ),
  /** This person's definition: their own copy, or the starter one until they change it. */
  body: KinSpaceBody,
  from: Schema.Literals(["mine", "starter"]),
  /** Their copy's revision; 0 is none yet. A change is written over the revision read. */
  rev: NonNegativeInt,
  /** Their latest changes, newest first: who, from where, and why. */
  history: Schema.Array(KinSpaceChangeNote),
  /** Set when they made older changes too: the rev to read the next page of them before. */
  historyBefore: Schema.optional(NonNegativeInt),
  /** The lists this person may add to from a space. */
  can: Schema.Struct({ add: Schema.Array(KinSpaceList) }),
  /** The reader, as a person field holds them. */
  me: Schema.String,
  /** Whether the reader is at the owner level; older hosts leave it out. */
  ownerLevel: Schema.optional(Schema.Boolean),
  people: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
  /** Per list the definition reads that this person may read: its fields and first page of rows. */
  lists: Schema.Array(
    Schema.Struct({
      list: KinSpaceList,
      fields: Schema.Array(KinSpaceField),
      rows: Schema.Array(KinSpaceRow),
      /** Rows past what is sent in this initial page; load more through `kin.spaces.rows`. */
      more: NonNegativeInt,
      /** Total rows on the host for this list, across all pages. */
      total: Schema.optional(NonNegativeInt),
      /** Cursor for the next page, or null when all rows are sent. */
      nextCursor: Schema.optional(KinNextPageCursor),
    }),
  ),
  /** Totals, figures and group counts per data block, computed over all matching records on the host. */
  summaries: Schema.optional(Schema.Array(KinSpaceBlockSummary)),
  /** Direct reads for the opened record page's key, whatever page of the list it sits on. */
  opened: Schema.optional(Schema.Array(KinSpaceOpenedRecord)),
  /** The change number of the records a space reads when this view was built: a paged list's `sinceSeq`. */
  seq: Schema.optional(NonNegativeInt),
  /** What this reader's rows depend on besides record changes (access, sections, stages, the day); a paged list's `sinceStamp`. */
  stamp: Schema.optional(Schema.String),
  /** Stable across reads until company midnight, so a phone's clock cannot disagree with the figures. */
  dayEndsAt: Schema.optional(NonNegativeInt),
  /** The company's time zone, whose calendar days "today" and date groups count in. */
  zone: Schema.optional(Schema.String),
});
export type KinSpaceView = typeof KinSpaceView.Type;

/**
 * What one reader narrowed the space to for now, never stored in the definition: the deals one
 * person or agent looks after, their prospects and those linked to their visible deals.
 */
export const KinSpaceFocus = Schema.Struct({
  list: KinSpaceList,
  /** Only free text crosses lists. A column condition or Mine always belongs to its own list. */
  pageSearch: Schema.optional(Schema.Literal(true)),
  mine: Schema.optional(Schema.Boolean),
  query: Schema.optional(Schema.String.check(Schema.isMaxLength(256))),
  where: Schema.optional(Schema.Array(KinSpaceWhere).check(Schema.isMaxLength(16))),
});
export type KinSpaceFocus = typeof KinSpaceFocus.Type;

export const KinSpaceNarrow = Schema.Struct({
  owner: Schema.optional(KinWorkPrincipal),
  focus: Schema.optional(KinSpaceFocus),
});
export type KinSpaceNarrow = typeof KinSpaceNarrow.Type;

export const KinSpaceInput = Schema.Struct({
  orgId: KinOrgId,
  space: KinSpaceId,
  /** Opened record page id and key, so the host sends that record and its page summaries. */
  openPage: Schema.optional(PartId),
  openKey: Schema.optional(KinRecordKey),
  narrow: Schema.optional(KinSpaceNarrow),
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
export type KinSpaceInput = typeof KinSpaceInput.Type;

export const KinSpaceRowsInput = Schema.Struct({
  orgId: KinOrgId,
  space: KinSpaceId,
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
  narrow: Schema.optional(KinSpaceNarrow),
  ...KinPageInputFields,
});
export type KinSpaceRowsInput = typeof KinSpaceRowsInput.Type;

export const KinSpaceRowsDelta = Schema.Struct({
  updated: Schema.Array(Schema.Struct({ index: NonNegativeInt, row: KinSpaceRow })),
  removed: Schema.Array(KinRecordKey),
});
export type KinSpaceRowsDelta = typeof KinSpaceRowsDelta.Type;

export const KinSpaceRowsResult = Schema.Struct({
  rows: Schema.Array(KinSpaceRow),
  /** Set when `sinceSeq` was supplied and only a small set of rows changed. */
  delta: Schema.optional(KinSpaceRowsDelta),
  /** What these rows were read at besides `seq`: the next request's `sinceStamp`. */
  stamp: Schema.optional(Schema.String),
  ...KinWorkPageFields,
});
export type KinSpaceRowsResult = typeof KinSpaceRowsResult.Type;

/** Primary Spaces keep their destination IDs so saved links and native dock badges still work. */
export function kinPrimarySpace(id: string | undefined) {
  return id === "tasks" || id === "money" || id === "clients" ? id : null;
}

/**
 * Older bars could pin both the full view and its Space, Deals once Prospects exists, or Clients
 * once a project-only viewer has the Projects Space. Keep the first position.
 */
export function kinBarOrder(
  order: readonly string[],
  collapse: { readonly deals: boolean; readonly clients: boolean },
) {
  return [
    ...new Set(
      order.map((tab) => {
        const canonical = tab.startsWith("space:") ? (kinPrimarySpace(tab.slice(6)) ?? tab) : tab;
        if (canonical === "deals" && collapse.deals) return "space:prospects";
        if (canonical === "clients" && collapse.clients) return "space:projects";
        return canonical;
      }),
    ),
  ];
}

export const kinBarIsFixedTab = (tab: string): tab is "chats" | "files" =>
  tab === "chats" || tab === "files";

const isListId = Schema.is(KinListId);
const isSpaceId = Schema.is(KinSpaceId);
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
      Schema.makeFilter((tabs) => tabs.filter((tab) => !kinBarIsFixedTab(tab)).length <= 3, {
        expected: "at most three removable spaces alongside Chats and Files",
      }),
    ),
  ),
});
export const KinSpaceBar = Schema.Struct({ team: BarChoice, personal: BarChoice });
export type KinSpaceBar = typeof KinSpaceBar.Type;

export const KinSpaceSetBarInput = Schema.Struct({
  orgId: KinOrgId,
  scope: Schema.Literals(["team", "personal"]),
  ...BarChoice.fields,
});
export type KinSpaceSetBarInput = typeof KinSpaceSetBarInput.Type;

export const KinSpaceListResult = Schema.Struct({
  bar: Schema.optional(KinSpaceBar),
  spaces: Schema.Array(
    Schema.Struct({
      id: KinSpaceId,
      icon: Schema.optional(KinSpaceIcon),
      name: Schema.String,
      rev: NonNegativeInt,
      /** Whether it is their own copy, rather than the starter one. */
      mine: Schema.Boolean,
      /** Open the stored personal or team layout instead of the built-in full view. */
      customized: Schema.optional(Schema.Literal(true)),
      fieldPages: Schema.optional(
        Schema.Array(Schema.Struct({ list: KinSpaceList, page: Schema.String })),
      ),
      shared: Schema.optional(Schema.Literal(true)),
      archived: Schema.optional(Schema.Literal(true)),
      dock: Schema.Boolean,
    }),
  ),
});

const FileChanges = Schema.optional(
  Schema.Record(
    KinSpaceFieldName,
    Schema.NullOr(
      Schema.Array(KinTrimmedText).check(Schema.isMinLength(1), Schema.isMaxLength(10)),
    ),
  ),
);
export const KinSpaceChange = Schema.Union([
  Schema.TaggedStruct("recordPayment", {
    list: KinSpaceList,
    key: KinRecordKey,
    amount: KinPaymentInput.fields.amount,
    paidOn: KinPaymentInput.fields.paidOn,
    note: KinPaymentInput.fields.note,
    tds: KinPaymentInput.fields.tds,
    clientRequestId: KinRequestId,
  }),
  Schema.TaggedStruct("voidPayment", {
    list: KinSpaceList,
    key: KinRecordKey,
    paymentId: KinPaymentVoidInput.fields.paymentId,
  }),
  Schema.TaggedStruct("add", {
    list: KinSpaceList,
    values: KinSpaceValues,
    files: FileChanges,
    clientRequestId: KinRequestId,
  }),
  Schema.TaggedStruct("edit", {
    list: KinSpaceList,
    key: KinRecordKey,
    rev: NonNegativeInt,
    values: KinSpaceValues,
    files: FileChanges,
  }),
  Schema.TaggedStruct("remove", { list: KinSpaceList, key: KinRecordKey, rev: NonNegativeInt }),
  Schema.TaggedStruct("restore", { list: KinSpaceList, key: KinRecordKey, rev: NonNegativeInt }),
]);
export type KinSpaceChange = typeof KinSpaceChange.Type;
const ChildTarget = {
  orgId: KinOrgId,
  space: KinSpaceId,
  parentKey: KinRecordKey,
  childId: ChildId,
};
export const KinSpaceChildRowsInput = Schema.Struct({ ...ChildTarget, ...KinPageInputFields });
export type KinSpaceChildRowsInput = typeof KinSpaceChildRowsInput.Type;
export const KinSpaceChildRowsResult = Schema.Struct({
  rows: Schema.Array(KinSpaceRow),
  total: NonNegativeInt,
  nextCursor: KinNextPageCursor,
  can: Schema.Struct({ add: Schema.Boolean, edit: Schema.Boolean, remove: Schema.Boolean }),
  editableFields: Schema.Array(KinListFieldKey),
});
export type KinSpaceChildRowsResult = typeof KinSpaceChildRowsResult.Type;
const ChildRequest = { ...ChildTarget, clientRequestId: KinRequestId };
const ChildRevision = { ...ChildRequest, childKey: KinRecordKey, rev: NonNegativeInt };
export const KinSpaceChildMutateInput = Schema.Union([
  Schema.Struct({ ...ChildRequest, op: Schema.Literal("add"), fields: KinSpaceValues }),
  Schema.Struct({ ...ChildRevision, op: Schema.Literal("edit"), fields: KinSpaceValues }),
  Schema.Struct({ ...ChildRevision, op: Schema.Literal("remove") }),
]);
export type KinSpaceChildMutateInput = typeof KinSpaceChildMutateInput.Type;
export const KinSpaceChildMutateResult = Schema.Struct({ key: KinRecordKey, rev: NonNegativeInt });
export type KinSpaceChildMutateResult = typeof KinSpaceChildMutateResult.Type;

export const KinSpaceActionInput = Schema.Struct({
  inputs: Schema.optional(KinSpaceValues.check(Schema.isMaxProperties(20))),
  orgId: KinOrgId,
  space: KinSpaceId,
  list: KinSpaceRegister,
  key: KinRecordKey,
  rev: NonNegativeInt,
  actionId: KinComputedName,
});
export type KinSpaceActionInput = typeof KinSpaceActionInput.Type;
export const KinSpaceActionConfirm = Schema.Struct({
  ...KinSpaceActionInput.fields,
  opId: KinTrimmedText,
  expectedPayloadHash: KinTrimmedText,
});
export type KinSpaceActionConfirm = typeof KinSpaceActionConfirm.Type;
export const KinSpaceChangeInput = Schema.Struct({
  ...KinSpaceInput.fields,
  change: KinSpaceChange,
});
export type KinSpaceChangeInput = typeof KinSpaceChangeInput.Type;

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
export const KinSpaceOp = Schema.Union([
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
export type KinSpaceOp = typeof KinSpaceOp.Type;
export const KIN_SPACE_OP_NAMES = KinSpaceOp.members.map((member) => member.fields.op.literal);
/** As sent: a known op, or any other, which the host answers with what it doesn't know. */
export const KinSpaceOpInput = Schema.Union([
  KinSpaceOp,
  Schema.StructWithRest(Schema.Struct({ op: Schema.String }), [Props]),
]);
export type KinSpaceOpInput = typeof KinSpaceOpInput.Type;

export const KinSpaceRegisterSettings = Schema.Struct({
  list: KinSpaceRegister,
  rev: NonNegativeInt,
  ...KinRegisterFeatures,
  rollups: KinListDefinition.fields.rollups,
});
export type KinSpaceRegisterSettings = typeof KinSpaceRegisterSettings.Type;

export const KinSpaceShapeInput = Schema.Struct({
  /** Owner-only list settings, checked against the list revision separately from the layout. */
  register: Schema.optional(KinSpaceRegisterSettings),
  computed: KinSpaceBody.fields.computed,
  ...KinSpaceInput.fields,
  team: Schema.optional(Schema.Literal(true)),
  create: Schema.optional(
    Schema.Struct({
      id: KinSpaceId,
      name: CustomLabel,
      list: Schema.optional(KinSpaceRegister),
      template: Schema.optional(Schema.Literals(["clients", "pipeline", "money"])),
    }),
  ),
  archive: Schema.optional(Schema.Boolean),
  field: Schema.optional(FieldEdit),
  editor: Schema.optional(
    Schema.Struct({ personId: KinPersonId, grant: Schema.Boolean, rev: NonNegativeInt }),
  ),
  /** The revision the change was made over; left out, the latest. */
  rev: Schema.optional(NonNegativeInt),
  ops: Schema.optional(Schema.Array(KinSpaceOpInput)),
  /** The whole set of home parts to hide, sent with `rev`; empty shows them all. */
  hiddenParts: Schema.optional(HiddenParts),
  /** Back to before the last change. */
  undo: Schema.optional(Schema.Literal(true)),
  /** Back to an earlier revision; 0 is the starter layout. */
  restore: Schema.optional(NonNegativeInt),
  why: Schema.optional(KinTrimmedText),
});
export type KinSpaceShapeInput = typeof KinSpaceShapeInput.Type;

const KIN_SPACE_PROBLEMS = [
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
export const KinSpaceProblem = Schema.Struct({
  code: Schema.Literals(KIN_SPACE_PROBLEMS),
  message: Schema.String,
  /** Which change of the batch, such as `ops[1]`. */
  at: Schema.optional(Schema.String),
  part: Schema.optional(Schema.String),
  allowed: Schema.optional(Schema.Array(Schema.String)),
  /** An op, or ops, to send back as they are. */
  fix: Schema.optional(Schema.Unknown),
});
export type KinSpaceProblem = typeof KinSpaceProblem.Type;

export const KinSpaceShapeResult = Schema.Union([
  Schema.Struct({
    addedField: Schema.optional(KinSpaceCustomField),
    ok: Schema.Literal(true),
    rev: NonNegativeInt,
    /** Set when the change was made over an older revision and still fit the latest. */
    rebasedFrom: Schema.optional(NonNegativeInt),
    receipt: Schema.String,
  }),
  Schema.Struct({
    ok: Schema.Literal(false),
    rev: NonNegativeInt,
    errors: Schema.Array(KinSpaceProblem),
  }),
]);
export type KinSpaceShapeResult = typeof KinSpaceShapeResult.Type;

/**
 * What one person can build a space from: the block kinds (the same for everyone), the lists
 * they may read with their fields, what they may run from a block, and the slots.
 */
export const KinSpaceCatalogue = Schema.Struct({
  spaces: KinSpaceListResult.fields.spaces,
  blocks: Schema.Array(Schema.Struct({ type: Schema.String, takes: Schema.String })),
  sources: Schema.Array(Schema.Struct({ list: KinSpaceList, fields: Schema.Array(KinSpaceField) })),
  ops: Schema.Array(Schema.Struct({ id: Schema.String, list: KinSpaceList, what: Schema.String })),
  slots: Schema.Array(Schema.Struct({ id: Schema.String, what: Schema.String })),
});
export type KinSpaceCatalogue = typeof KinSpaceCatalogue.Type;

const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);
const ActionDone = Schema.TaggedStruct("done", {
  opId: KinTrimmedText,
  value: Schema.Struct({ key: KinRecordKey, rev: NonNegativeInt }),
});
export const KinSpaceRpcs = [
  Rpc.make("kin.spaces.childMutate", {
    payload: KinSpaceChildMutateInput,
    success: KinSpaceChildMutateResult,
    error,
  }),
  Rpc.make("kin.spaces.childRows", {
    payload: KinSpaceChildRowsInput,
    success: KinSpaceChildRowsResult,
    error,
  }),
  Rpc.make("kin.spaces.proposeAction", {
    payload: KinSpaceActionInput,
    success: Schema.Union([
      ActionDone,
      Schema.TaggedStruct("held", {
        opId: KinTrimmedText,
        payloadHash: KinTrimmedText,
        label: Label,
        patch: KinRegisterAction.fields.patch,
        effects: Schema.optional(
          Schema.Array(
            Schema.Struct({
              label: Label,
              detail: KinTrimmedText,
            }),
          ).check(Schema.isMaxLength(4)),
        ),
      }),
    ]),
    error,
  }),
  Rpc.make("kin.spaces.confirmAction", {
    payload: KinSpaceActionConfirm,
    success: Schema.Union([
      ActionDone,
      Schema.TaggedStruct("settled", {
        opId: KinTrimmedText,
        status: Schema.Literals(["ok", "refused", "error"]),
        error: Schema.NullOr(Schema.String),
      }),
      Schema.TaggedStruct("pending", { opId: KinTrimmedText }),
    ]),
    error,
  }),
  Rpc.make("kin.spaces.cancelAction", {
    payload: Schema.Struct({ orgId: KinOrgId, opId: KinTrimmedText }),
    success: Schema.Void,
    error,
  }),
  Rpc.make("kin.spaces.list", {
    payload: Schema.Struct({ orgId: KinOrgId }),
    success: KinSpaceListResult,
    error,
  }),
  Rpc.make("kin.spaces.setBar", {
    payload: KinSpaceSetBarInput,
    success: KinSpaceBar,
    error,
  }),
  Rpc.make("kin.spaces.subscribe", {
    payload: KinSpaceInput,
    success: KinSpaceView,
    error,
    stream: true,
  }),
  Rpc.make("kin.spaces.rows", {
    payload: KinSpaceRowsInput,
    success: KinSpaceRowsResult,
    error,
  }),
  Rpc.make("kin.spaces.change", {
    payload: KinSpaceChangeInput,
    success: Schema.Struct({ key: KinRecordKey, rev: NonNegativeInt }),
    error,
  }),
  Rpc.make("kin.spaces.shape", {
    payload: KinSpaceShapeInput,
    success: KinSpaceShapeResult,
    error,
  }),
] as const;

export const KIN_SPACE_RPC_SCOPES = {
  "kin.spaces.childMutate": AuthKinChatScope,
  "kin.spaces.childRows": AuthKinChatScope,
  "kin.spaces.list": AuthKinChatScope,
  "kin.spaces.setBar": AuthKinChatScope,
  "kin.spaces.subscribe": AuthKinChatScope,
  "kin.spaces.rows": AuthKinChatScope,
  "kin.spaces.change": AuthKinChatScope,
  "kin.spaces.proposeAction": AuthKinChatScope,
  "kin.spaces.confirmAction": AuthKinChatScope,
  "kin.spaces.cancelAction": AuthKinChatScope,
  "kin.spaces.shape": AuthKinChatScope,
} as const;

function walkBlocks(
  blocks: ReadonlyArray<KinSpaceBlock>,
  onlyVisible: boolean,
  out: Array<KinSpaceBlock> = [],
): Array<KinSpaceBlock> {
  const stack: Array<KinSpaceBlock> = [];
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
export function kinSpaceBlocks(body: KinSpaceBody): ReadonlyArray<KinSpaceBlock> {
  const out: Array<KinSpaceBlock> = [];
  for (const page of body.pages) walkBlocks(page.blocks, false, out);
  return out;
}

/**
 * The column a Space row is named by, and the chosen columns after it in their order. A list with
 * a title is named by it wherever the layout puts it (web, phone and the agent outline), or if it leaves it out: a date or a person
 * chosen first then leads the rest instead of standing in for the name.
 */
export function kinSpaceRowColumns(
  block: Pick<KinSpaceListBlock, "columns">,
  fields: ReadonlyArray<Pick<KinSpaceField, "name">>,
) {
  const name = fields.some((field) => field.name === "title")
    ? "title"
    : (block.columns[0] ?? "title");
  return { name, rest: block.columns.filter((column) => column !== name) };
}

/** What each socket accepts, so an editor offers only what fits and a host refuses the rest. */
export const kinSpaceFits = {
  /** A board's columns and any block's groups are a fixed set: a choice or a person. */
  group: (field: KinSpaceField) =>
    field.kind === "choice" ||
    field.kind === "person" ||
    (field.name.includes(".") && field.kind === "text"),
  sum: (field: KinSpaceField) => field.kind === "number" || field.kind === "money",
  date: (field: KinSpaceField) => field.kind === "date",
  axis: (field: KinSpaceField) =>
    field.kind === "choice" || field.kind === "person" || field.kind === "date",
  op: (field: KinSpaceField, op: (typeof KIN_SPACE_OPS)[number]): boolean => {
    if (op === "empty" || op === "set" || op === "is" || op === "not") return true;
    if (op === "before" || op === "after")
      return field.kind === "date" || field.kind === "number" || field.kind === "money";
    if (op === "in") return field.kind === "choice" || field.kind === "person";
    return field.kind === "text" || field.kind === "link";
  },
};

const BLOCK_SCHEMAS = {
  container: [KinSpaceContainerShell],
  list: KinSpaceListBlock.members,
  figure: [KinSpaceFigure],
  chart: [KinSpaceChart],
  actions: [KinSpaceActions],
  record: [KinSpaceRecordBlock],
  slot: [KinSpaceSlot],
} as const;
export type KinSpaceBlockType = keyof typeof BLOCK_SCHEMAS;
export const KIN_SPACE_BLOCK_TYPES = Object.keys(BLOCK_SCHEMAS) as ReadonlyArray<KinSpaceBlockType>;

/** The props a block of this type takes, read from its schema; `?` marks the ones it may leave out. */
export function kinSpacePropsOf(type: KinSpaceBlockType): ReadonlyArray<string> {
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
const BLOCK_NEEDS: Record<KinSpaceBlockType, string> = {
  container: `holds parts side by side (direction "row") or stacked; column "side" sits beside the main column on a wide screen`,
  list: `layout is ${KIN_SPACE_LAYOUTS.join(", ")}; a board needs groupBy, a choice or person field; a calendar needs dateField, a date field; total is a number or money field; opens is a page with param "key"`,
  figure: `agg is {"op":"count"} or {"op":"sum","field":<a number or money field>}; groupBy, a choice or person field, gives one line per value`,
  chart: `chart is bar or line; axis is a choice, person or date field; agg as a figure's`,
  actions: `items: [{id, label, op: ${KIN_SPACE_ACTIONS.join(" | ")}, list, ask: fields asked for, set?: values it always sets}]`,
  record: `the page's own record (a page with param "key"): fields to show, changeable where the list lets the person`,
  slot: 'Use a slot id from slots, e.g. {type:"slot",id:"queue",slot:"taskQueue"}. Place it once per page. For bankAlerts and bankStatement, when:"bankUnread" shows the action only before a balance is read. Placing an action never runs it.',
};

const KIN_SPACE_LIST_HELP =
  "Spaces show lists the team works on. In Lists, open the list → List settings and turn on “The team works on this list”.";

/**
 * Every block kind with what it takes, built from the schemas, so what an agent is told and what
 * the host accepts can't drift. Every data block takes the same `source`.
 */
export const kinSpaceBlockKit = () => [
  ...KIN_SPACE_BLOCK_TYPES.map((type) => ({
    type,
    takes: `{${kinSpacePropsOf(type).join(", ")}}: ${BLOCK_NEEDS[type]}`,
  })),
  {
    type: "source",
    takes: `{list, where?: [{field, op, value}], sort?: {field, dir}}: op is ${KIN_SPACE_OPS.join(", ")}; value may be "me", "today", "today+7" or "$param.key". ${KIN_SPACE_LIST_HELP}`,
  },
];

/** A group of a block's rows: one board column, or all of them when it isn't grouped. */
export interface KinSpaceGroup {
  /** The value the rows share, as text (a choice's id, a person); null holds rows with none. */
  readonly value: string | null;
  readonly rows: ReadonlyArray<KinSpaceRow>;
}

const DAY = 86_400_000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const dayCounters = new Map<string, (ms: number) => number>();

/**
 * The calendar day a moment falls on in `zone` (the company's), as whole days since 1970-01-01 on
 * that calendar; UTC without one. An offset is looked up once per UTC day, and per moment only on
 * a day the zone's offset changes.
 */
export const kinSpaceDayIn = (zone: string | undefined): ((ms: number) => number) => {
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
export const kinSpaceNextDayAt = (now: number, zone: string | undefined): number => {
  const dayIn = kinSpaceDayIn(zone);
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
const dayOf = (text: string, context: KinSpaceContext): number | null => {
  const dayIn = kinSpaceDayIn(context.zone);
  const relative = /^today(?:([+-])(\d{1,4}))?$/.exec(text);
  if (relative !== null)
    return dayIn(context.now) + (relative[1] === "-" ? -1 : 1) * Number(relative[2] ?? 0);
  const at = Date.parse(text);
  if (Number.isNaN(at)) return null;
  // A bare day names that calendar day wherever it is read.
  return DATE_ONLY.test(text) ? Math.floor(at / DAY) : dayIn(at);
};

/** A value as text for comparing and grouping: a link by key, money by amount. */
export const kinSpaceValueKey = (value: KinSpaceValue | undefined): string | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value === "" ? null : value;
  if (typeof value === "number") return String(value);
  return "key" in value ? value.key : String(value.minor);
};

const isMoney = Schema.is(KinSignedMoney);

const compareMoney = (raw: KinSpaceValue | undefined, boundText: string): number | null => {
  if (!isMoney(raw) || !boundText.trim()) return null;
  const bound = BigDecimal.fromString(boundText.trim());
  if (Option.isNone(bound)) return null;
  const at = BigDecimal.make(BigInt(raw.minor), kinCurrency(raw.currency).decimals);
  return BigDecimal.Order(at, bound.value);
};

export interface KinSpaceContext {
  readonly me: string;
  readonly now: number;
  /** The open page's record. */
  readonly param?: string | undefined;
  /** The company's zone, whose calendar days "today" and date groups count in; UTC without one. */
  readonly zone?: string | undefined;
}

/** Missing input is not a blank value. An unresolved reference makes the whole clause false. */
export function kinSpaceFilterValue(
  { op, value }: KinSpaceWhere,
  context: Pick<KinSpaceContext, "me" | "param">,
): KinSpaceWhere["value"] | null {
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
  where: KinSpaceWhere,
  raw: KinSpaceValue | undefined,
  context: KinSpaceContext,
  field: KinSpaceField | undefined,
): boolean => {
  const wanted = kinSpaceFilterValue(where, context);
  if (wanted === null) return false;
  const one = typeof wanted === "string" ? wanted : null;
  const value = kinSpaceValueKey(raw);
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
export const kinSpaceDateBucket = (
  rows: ReadonlyArray<KinSpaceRow>,
  groupBy: string,
): KinSpaceBucket => {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const row of rows) {
    const raw = kinSpaceValueKey(row.values[groupBy]);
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
  bucket: KinSpaceBucket,
  context: KinSpaceContext,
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
export function kinSpaceGroups(
  source: KinSpaceSource,
  fields: ReadonlyArray<KinSpaceField>,
  rows: ReadonlyArray<KinSpaceRow>,
  groupBy: string | undefined,
  context: KinSpaceContext,
): ReadonlyArray<KinSpaceGroup> {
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
  const bucket = isDate ? kinSpaceDateBucket(rows, groupBy) : null;
  const labels = new Map<number, string>();
  const buckets = new Map<string, Array<KinSpaceRow>>();
  for (const option of options) buckets.set(option, []);
  const none: Array<KinSpaceRow> = [];
  for (const row of rows) {
    if (groupBy.includes(".") && !Object.hasOwn(row.values, groupBy)) continue;
    const raw = kinSpaceValueKey(row.values[groupBy]);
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
  const grouped: Array<KinSpaceGroup> = entries.map(([value, groupRows]) => ({
    value,
    rows: groupRows,
  }));
  return none.length === 0 ? grouped : [...grouped, { value: null, rows: none }];
}
