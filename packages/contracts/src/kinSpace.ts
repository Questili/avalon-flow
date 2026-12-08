import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { KinChatError, KinOrgId } from "./kinChat.ts";
import { KinMoney } from "./kinMoney.ts";
import { KinRequestId } from "./kinSchemas.ts";
import { KinRecordKey } from "./kinWork.ts";

/**
 * A space: each person's own pages of blocks over the company's records. Every block fits any
 * container; a data block keeps its `source` apart from how it draws, so it changes kind and keeps
 * its records. The host sends only the lists a person may read, so a definition grants nothing.
 */
export const KinSpaceId = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,39}$/));
export type KinSpaceId = typeof KinSpaceId.Type;
const PartId = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,39}$/));
export const KinSpaceFieldName = Schema.String.check(Schema.isPattern(/^[a-z][a-zA-Z0-9]{0,39}$/));
const Label = KinTrimmedText.check(Schema.isMaxLength(60));

/** The lists a source may read; each is read and written by its own governed code on the host. */
export const KIN_SPACE_LISTS = ["clients", "deals"] as const;
export const KinSpaceList = Schema.Literals(KIN_SPACE_LISTS);
export type KinSpaceList = typeof KinSpaceList.Type;

export const KIN_SPACE_FIELD_KINDS = [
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
  /** Whether a block may change it: drag on a board, an editor in a record. */
  writes: Schema.Boolean,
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
  value: Schema.optional(Schema.Union([Label, Schema.Array(Label).check(Schema.isMaxLength(20))])),
});
export type KinSpaceWhere = typeof KinSpaceWhere.Type;

/** Which records a data block is given: a list read as the reader may, filtered and sorted. */
export const KinSpaceSource = Schema.Struct({
  list: KinSpaceList,
  where: Schema.optional(Schema.Array(KinSpaceWhere).check(Schema.isMaxLength(8))),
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
const Fields = Schema.Array(KinSpaceFieldName).check(Schema.isMinLength(1), Schema.isMaxLength(12));
const PageId = PartId;

/** How a list draws its records; `views` are the ones a reader may pick for themselves. */
export const KIN_SPACE_LAYOUTS = ["rows", "table", "board", "calendar"] as const;
export type KinSpaceLayout = (typeof KIN_SPACE_LAYOUTS)[number];
const listBase = {
  ...outer,
  type: Schema.Literal("list"),
  source: KinSpaceSource,
  columns: Fields,
  views: Schema.optional(
    Schema.Array(Schema.Literals(KIN_SPACE_LAYOUTS)).check(Schema.isMaxLength(4)),
  ),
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
export const KIN_SPACE_ACTIONS = ["record.add"] as const;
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
      set: Schema.optional(Schema.Record(KinSpaceFieldName, Label)),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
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

/** Pieces the clients draw themselves, by name; a client without one says to update. */
export const KIN_SPACE_SLOTS = ["dealStages"] as const;
export const KinSpaceSlot = Schema.Struct({
  ...outer,
  type: Schema.Literal("slot"),
  slot: Schema.Literals(KIN_SPACE_SLOTS),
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

const Blocks = Schema.Array(
  Schema.suspend((): Schema.Codec<KinSpaceBlock> =>
    Schema.Union([
      KinSpaceContainer,
      KinSpaceListBlock,
      KinSpaceFigure,
      KinSpaceChart,
      KinSpaceActions,
      KinSpaceRecordBlock,
      KinSpaceSlot,
    ]),
  ),
).check(Schema.isMaxLength(24));

export const KinSpaceContainer = Schema.Struct({
  ...outer,
  type: Schema.Literal("container"),
  direction: Schema.optional(Schema.Literals(["row", "column"])),
  blocks: Blocks,
});

export const KinSpacePage = Schema.Struct({
  id: PageId,
  title: Schema.optional(Label),
  /** A page given one record by its key opens in place, beside the page it was opened from. */
  param: Schema.optional(Schema.Literal("key")),
  blocks: Blocks,
});
export type KinSpacePage = typeof KinSpacePage.Type;

export const KinSpaceBody = Schema.Struct({
  name: Label,
  version: Schema.Literal(1),
  pages: Schema.Array(KinSpacePage).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
});
export type KinSpaceBody = typeof KinSpaceBody.Type;

/** A value as a space carries it: text (a day ISO, a person `person:<id>`), a number, money, a link. */
export const KinSpaceValue = Schema.Union([
  Schema.String,
  Schema.Number,
  KinMoney,
  Schema.Struct({ key: KinRecordKey, title: Schema.String }),
  Schema.Null,
]);
export type KinSpaceValue = typeof KinSpaceValue.Type;
export const KinSpaceValues = Schema.Record(Schema.String, KinSpaceValue);
export type KinSpaceValues = typeof KinSpaceValues.Type;

export const KinSpaceRow = Schema.Struct({
  key: KinRecordKey,
  rev: NonNegativeInt,
  values: KinSpaceValues,
  /** Private: shown only to the owner level and whoever looks after it. */
  sensitive: Schema.optional(Schema.Literal(true)),
  /** What this reader may do to it, as the host's own checks would answer. */
  can: Schema.Struct({ edit: Schema.Boolean, remove: Schema.Boolean }),
});
export type KinSpaceRow = typeof KinSpaceRow.Type;

export const KinSpaceView = Schema.Struct({
  space: KinSpaceId,
  /** This person's definition: their own copy, or the starter one until they change it. */
  body: KinSpaceBody,
  from: Schema.Literals(["mine", "starter"]),
  /** Their copy's revision; 0 is none yet. A change is written over the revision read. */
  rev: NonNegativeInt,
  /** The lists this person may add to from a space. */
  can: Schema.Struct({ add: Schema.Array(KinSpaceList) }),
  /** The reader, as a person field holds them. */
  me: Schema.String,
  people: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
  /** Per list the definition reads that this person may read: its fields and their rows. */
  lists: Schema.Array(
    Schema.Struct({
      list: KinSpaceList,
      fields: Schema.Array(KinSpaceField),
      rows: Schema.Array(KinSpaceRow),
      /** Rows past what is sent, left out. */
      more: NonNegativeInt,
    }),
  ),
});
export type KinSpaceView = typeof KinSpaceView.Type;

export const KinSpaceInput = Schema.Struct({ orgId: KinOrgId, space: KinSpaceId });
export type KinSpaceInput = typeof KinSpaceInput.Type;

export const KinSpaceListResult = Schema.Struct({
  spaces: Schema.Array(Schema.Struct({ id: KinSpaceId, name: Schema.String })),
});

export const KinSpaceChange = Schema.Union([
  Schema.TaggedStruct("add", {
    list: KinSpaceList,
    values: KinSpaceValues,
    clientRequestId: KinRequestId,
  }),
  Schema.TaggedStruct("edit", {
    list: KinSpaceList,
    key: KinRecordKey,
    rev: NonNegativeInt,
    values: KinSpaceValues,
  }),
  Schema.TaggedStruct("remove", { list: KinSpaceList, key: KinRecordKey, rev: NonNegativeInt }),
  Schema.TaggedStruct("restore", { list: KinSpaceList, key: KinRecordKey, rev: NonNegativeInt }),
]);
export type KinSpaceChange = typeof KinSpaceChange.Type;
export const KinSpaceChangeInput = Schema.Struct({
  ...KinSpaceInput.fields,
  change: KinSpaceChange,
});
export type KinSpaceChangeInput = typeof KinSpaceChangeInput.Type;

export const KinSpaceShapeChange = Schema.Union([
  Schema.TaggedStruct("set", {
    body: KinSpaceBody,
    why: Schema.optional(KinTrimmedText.check(Schema.isMaxLength(200))),
  }),
  /** Back to the definition before the last change. */
  Schema.TaggedStruct("undo", {}),
  /** Back to the starter one; Undo brings theirs back. */
  Schema.TaggedStruct("reset", {}),
]);
export type KinSpaceShapeChange = typeof KinSpaceShapeChange.Type;
export const KinSpaceShapeInput = Schema.Struct({
  ...KinSpaceInput.fields,
  rev: NonNegativeInt,
  change: KinSpaceShapeChange,
});
export type KinSpaceShapeInput = typeof KinSpaceShapeInput.Type;

const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);
export const KinSpaceRpcs = [
  Rpc.make("kin.spaces.list", {
    payload: Schema.Struct({ orgId: KinOrgId }),
    success: KinSpaceListResult,
    error,
  }),
  Rpc.make("kin.spaces.subscribe", {
    payload: KinSpaceInput,
    success: KinSpaceView,
    error,
    stream: true,
  }),
  Rpc.make("kin.spaces.change", {
    payload: KinSpaceChangeInput,
    success: Schema.Struct({ key: KinRecordKey, rev: NonNegativeInt }),
    error,
  }),
  Rpc.make("kin.spaces.shape", {
    payload: KinSpaceShapeInput,
    success: Schema.Struct({ rev: NonNegativeInt }),
    error,
  }),
] as const;

export const KIN_SPACE_RPC_SCOPES = {
  "kin.spaces.list": AuthKinChatScope,
  "kin.spaces.subscribe": AuthKinChatScope,
  "kin.spaces.change": AuthKinChatScope,
  "kin.spaces.shape": AuthKinChatScope,
} as const;

/** Every block of a definition, depth first, page by page. */
export function kinSpaceBlocks(body: KinSpaceBody): ReadonlyArray<KinSpaceBlock> {
  const out: Array<KinSpaceBlock> = [];
  const walk = (block: KinSpaceBlock) => {
    out.push(block);
    if (block.type === "container") for (const child of block.blocks) walk(child);
  };
  for (const page of body.pages) for (const block of page.blocks) walk(block);
  return out;
}

/** The list a block reads, or null for one that reads none. */
export const kinSpaceListOf = (block: KinSpaceBlock): KinSpaceList | null =>
  "source" in block
    ? block.source.list
    : block.type === "record" || block.type === "actions"
      ? block.type === "record"
        ? block.list
        : (block.items[0]?.list ?? null)
      : null;

/** The lists a definition reads, so the host reads only those. */
export const kinSpaceListsRead = (body: KinSpaceBody): ReadonlyArray<KinSpaceList> => [
  ...new Set(
    kinSpaceBlocks(body).flatMap((block) => {
      const list = kinSpaceListOf(block);
      return list === null ? [] : [list];
    }),
  ),
];

/** What each socket accepts, so an editor offers only what fits and a host refuses the rest. */
export const kinSpaceFits = {
  /** A board's columns and any block's groups are a fixed set: a choice or a person. */
  group: (field: KinSpaceField) => field.kind === "choice" || field.kind === "person",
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

/** The layouts a list may take with the fields it is given. */
export const kinSpaceLayoutsFor = (fields: ReadonlyArray<KinSpaceField>) =>
  KIN_SPACE_LAYOUTS.filter(
    (layout) =>
      (layout !== "board" || fields.some(kinSpaceFits.group)) &&
      (layout !== "calendar" || fields.some(kinSpaceFits.date)),
  );

/**
 * What doesn't fit in a definition, in plain words: a field its list doesn't offer, a group, sum,
 * axis or date on a field that can't feed it, a condition its field can't answer, two blocks with
 * one id, a page opened that isn't there. The host refuses a definition with any; editors and
 * agents are offered only what fits.
 */
export function kinSpaceMisfits(
  body: KinSpaceBody,
  fieldsOf: (list: KinSpaceList) => ReadonlyArray<KinSpaceField>,
): ReadonlyArray<string> {
  const out: Array<string> = [];
  const ids = new Set<string>();
  const pages = new Set(body.pages.map((page) => page.id));
  if (pages.size !== body.pages.length) out.push("Two pages share an id.");
  for (const block of kinSpaceBlocks(body)) {
    if (ids.has(block.id)) out.push(`Two blocks are called ${block.id}.`);
    ids.add(block.id);
    const named = block.title ?? block.id;
    const list = kinSpaceListOf(block);
    if (list === null) continue;
    const fields = new Map(fieldsOf(list).map((field) => [field.name, field]));
    const known = (name: string) => {
      const field = fields.get(name);
      if (field === undefined)
        out.push(
          `${named} uses ${name}, which ${list} doesn't have. It has ${[...fields.keys()].join(", ")}.`,
        );
      return field;
    };
    const fit = (
      name: string | undefined,
      ok: (field: KinSpaceField) => boolean,
      words: string,
    ) => {
      if (name === undefined) return;
      const field = known(name);
      if (field !== undefined && !ok(field)) out.push(`${named}: ${field.label} ${words}`);
    };
    if ("source" in block) {
      for (const where of block.source.where ?? []) {
        const field = known(where.field);
        if (field !== undefined && !kinSpaceFits.op(field, where.op))
          out.push(
            `${named} asks whether ${field.label} is ${where.op}, which a ${field.kind} can't answer.`,
          );
      }
      if (block.source.sort !== undefined) known(block.source.sort.field);
    }
    switch (block.type) {
      case "list":
        for (const name of block.columns) known(name);
        fit(block.groupBy, kinSpaceFits.group, "can't group: only a choice or a person groups.");
        fit(block.total, kinSpaceFits.sum, "can't be totalled: only a number or money adds up.");
        if (block.layout === "calendar")
          fit(block.dateField, kinSpaceFits.date, "isn't a date, so it can't place a calendar.");
        if (block.opens !== undefined && !pages.has(block.opens))
          out.push(`${named} opens a page ${block.opens} that isn't there.`);
        break;
      case "figure":
      case "chart":
        if (block.agg.op === "sum")
          fit(
            block.agg.field,
            kinSpaceFits.sum,
            "can't be summed: only a number or money adds up.",
          );
        if (block.type === "figure")
          fit(block.groupBy, kinSpaceFits.group, "can't group: only a choice or a person groups.");
        else
          fit(block.axis, kinSpaceFits.axis, "can't be an axis: a choice, a person or a date can.");
        break;
      case "record":
        for (const name of block.fields) known(name);
        break;
      case "actions":
        for (const item of block.items) for (const name of item.ask) known(name);
        break;
    }
  }
  return out;
}

/** A group of a block's rows: one board column, or all of them when it isn't grouped. */
export interface KinSpaceGroup {
  /** The value the rows share, as text (a choice's id, a person); null holds rows with none. */
  readonly value: string | null;
  readonly rows: ReadonlyArray<KinSpaceRow>;
}

const DAY = 86_400_000;
/** "today", "today+7", "today-30" or an ISO day, as the start of that day in UTC milliseconds. */
const dayOf = (text: string, now: number): number | null => {
  const relative = /^today(?:([+-])(\d{1,4}))?$/.exec(text);
  const today = Math.floor(now / DAY) * DAY;
  if (relative !== null)
    return today + (relative[1] === "-" ? -1 : 1) * Number(relative[2] ?? 0) * DAY;
  const at = Date.parse(text);
  return Number.isNaN(at) ? null : Math.floor(at / DAY) * DAY;
};

/** A value as text for comparing and grouping: a link by key, money by amount. */
export const kinSpaceValueKey = (value: KinSpaceValue | undefined): string | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value === "" ? null : value;
  if (typeof value === "number") return String(value);
  return "key" in value ? value.key : String(value.minor);
};
const amountOf = (value: KinSpaceValue | undefined): number | null =>
  typeof value === "number"
    ? value
    : value !== null && typeof value === "object" && "minor" in value
      ? value.minor
      : null;

export interface KinSpaceContext {
  readonly me: string;
  readonly now: number;
  /** The open page's record. */
  readonly param?: string | undefined;
}

const matches = (
  where: KinSpaceWhere,
  raw: KinSpaceValue | undefined,
  context: KinSpaceContext,
  field: KinSpaceField | undefined,
): boolean => {
  const wanted = (text: string) =>
    text === "me" ? context.me : text === "$param.key" ? (context.param ?? "") : text;
  const one = typeof where.value === "string" ? wanted(where.value) : null;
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
      return Array.isArray(where.value) && where.value.map(wanted).includes(value ?? "");
    case "has":
      return one !== null && !empty && value.toLowerCase().includes(one.toLowerCase());
    case "before":
    case "after": {
      if (empty || one === null) return false;
      if (field?.kind === "number" || field?.kind === "money") {
        const at = amountOf(raw);
        const bound = Number(one) * (field.kind === "money" ? 100 : 1);
        if (at === null || !Number.isFinite(bound)) return false;
        return where.op === "before" ? at < bound : at > bound;
      }
      const at = dayOf(value, context.now);
      const bound = dayOf(one, context.now);
      if (at === null || bound === null) return false;
      return where.op === "before" ? at < bound : at > bound;
    }
  }
};

/** A source's rows for one reader: those meeting every condition, sorted. */
export function kinSpaceSourceRows(
  source: KinSpaceSource,
  fields: ReadonlyArray<KinSpaceField>,
  rows: ReadonlyArray<KinSpaceRow>,
  context: KinSpaceContext,
): ReadonlyArray<KinSpaceRow> {
  const fieldOf = (name: string) => fields.find((field) => field.name === name);
  const kept = rows.filter((row) =>
    (source.where ?? []).every((where) =>
      matches(where, row.values[where.field], context, fieldOf(where.field)),
    ),
  );
  const sort = source.sort;
  if (sort === undefined) return kept;
  const options = fieldOf(sort.field)?.options?.map((option) => option.id);
  const text = (row: KinSpaceRow) => {
    const raw = row.values[sort.field];
    return raw !== null && typeof raw === "object" && "title" in raw
      ? raw.title
      : kinSpaceValueKey(raw);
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
          : x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" });
    return sort.dir === "desc" ? -order : order;
  });
}

/**
 * Rows grouped by a field: a choice in its options' order, every option a group even when empty
 * (unless the source's own conditions rule it out), then any other value; none come last, under null.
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
  const keyOf = (row: KinSpaceRow) => kinSpaceValueKey(row.values[groupBy]);
  const values = [
    ...options,
    ...new Set(
      rows
        .map(keyOf)
        .filter((value): value is string => value !== null && !options.includes(value)),
    ),
  ];
  const grouped = values.map((value) => ({
    value,
    rows: rows.filter((row) => keyOf(row) === value),
  }));
  const none = rows.filter((row) => keyOf(row) === null);
  return none.length === 0 ? grouped : [...grouped, { value: null, rows: none }];
}

/**
 * A count, or a sum per currency (money, in minor units) or plain (a number). Values that aren't
 * amounts are left out, so a sum never mixes currencies or adds text.
 */
export function kinSpaceAggregate(
  agg: KinSpaceAgg,
  rows: ReadonlyArray<KinSpaceRow>,
): ReadonlyArray<{ readonly amount: number; readonly currency: string | null }> {
  if (agg.op === "count") return [{ amount: rows.length, currency: null }];
  const sums = new Map<string | null, number>();
  for (const row of rows) {
    const value = row.values[agg.field];
    if (typeof value === "number") sums.set(null, (sums.get(null) ?? 0) + value);
    else if (value !== null && typeof value === "object" && "minor" in value)
      sums.set(value.currency, (sums.get(value.currency) ?? 0) + value.minor);
  }
  if (sums.size === 0) return [{ amount: 0, currency: null }];
  return [...sums].map(([currency, amount]) => ({ amount, currency }));
}
