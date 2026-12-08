import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { KinChatError, KinOrgId } from "./kinChat.ts";
import { KinRequestId } from "./kinSchemas.ts";
import { KinRecordKey } from "./kinWork.ts";

/**
 * A space: records of one list, the fields it uses, and two kinds of part. A list is rows,
 * filtered, sorted and grouped (grouped, a board); a container lays out parts in a row or column.
 * Top-level containers are pages; `record` holds an open record's fields. It grants nothing.
 */
export const KinSpaceId = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,39}$/));
export type KinSpaceId = typeof KinSpaceId.Type;
const PartId = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,39}$/));
export const KinSpaceFieldName = Schema.String.check(Schema.isPattern(/^[a-z][a-zA-Z0-9]{0,39}$/));
const Label = KinTrimmedText.check(Schema.isMaxLength(60));

export const KIN_SPACE_FIELD_KINDS = ["text", "choice", "person", "date"] as const;
export const KinSpaceField = Schema.Struct({
  name: KinSpaceFieldName,
  kind: Schema.Literals(KIN_SPACE_FIELD_KINDS),
  label: Label,
  /** A choice's values, in the order a board shows them. */
  options: Schema.optional(Schema.Array(Label).check(Schema.isMaxLength(20))),
});
export type KinSpaceField = typeof KinSpaceField.Type;

/**
 * One condition; a list keeps the rows that meet all of them. `value` may be "me" (a person
 * field), "today" or "today+7" / "today-30" (a date field).
 */
export const KIN_SPACE_OPS = ["is", "not", "in", "has", "empty", "set", "before", "after"] as const;
export const KinSpaceWhere = Schema.Struct({
  field: KinSpaceFieldName,
  op: Schema.Literals(KIN_SPACE_OPS),
  value: Schema.optional(Schema.Union([Label, Schema.Array(Label).check(Schema.isMaxLength(20))])),
});
export type KinSpaceWhere = typeof KinSpaceWhere.Type;

export const KinSpaceList = Schema.Struct({
  type: Schema.Literal("list"),
  id: PartId,
  title: Schema.optional(Label),
  hidden: Schema.optional(Schema.Boolean),
  /** The fields each row shows, in order; the first is the row's name. */
  show: Schema.Array(KinSpaceFieldName).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
  where: Schema.optional(Schema.Array(KinSpaceWhere).check(Schema.isMaxLength(8))),
  sort: Schema.optional(
    Schema.Struct({
      field: KinSpaceFieldName,
      dir: Schema.optional(Schema.Literals(["asc", "desc"])),
    }),
  ),
  /** Grouped by a field, the list draws as a board with a column per value. */
  group: Schema.optional(KinSpaceFieldName),
});
export type KinSpaceList = typeof KinSpaceList.Type;

export interface KinSpaceContainer {
  readonly type: "container";
  readonly id: string;
  readonly title?: string | undefined;
  readonly hidden?: boolean | undefined;
  readonly direction?: "row" | "column" | undefined;
  readonly parts?: ReadonlyArray<KinSpacePart> | undefined;
  /** An open record's fields, in order: only in the `record` container. */
  readonly fields?: ReadonlyArray<string> | undefined;
}
export type KinSpacePart = KinSpaceList | KinSpaceContainer;

export const KinSpaceContainer = Schema.Struct({
  type: Schema.Literal("container"),
  id: PartId,
  title: Schema.optional(Label),
  hidden: Schema.optional(Schema.Boolean),
  direction: Schema.optional(Schema.Literals(["row", "column"])),
  parts: Schema.optional(
    Schema.Array(
      Schema.suspend((): Schema.Codec<KinSpacePart> =>
        Schema.Union([KinSpaceList, KinSpaceContainer]),
      ),
    ).check(Schema.isMaxLength(12)),
  ),
  fields: Schema.optional(Schema.Array(KinSpaceFieldName).check(Schema.isMaxLength(24))),
});

/** The lists a space may draw from; each has its own writer on the host. */
export const KIN_SPACE_LISTS = ["clients"] as const;

export const KinSpaceBody = Schema.Struct({
  name: Label,
  /** The records: one list, and one kind (category) of it. */
  records: Schema.Struct({
    list: Schema.Literals(KIN_SPACE_LISTS),
    kind: Schema.optional(Label),
  }),
  fields: Schema.Array(KinSpaceField).check(Schema.isMinLength(1), Schema.isMaxLength(24)),
  /** The space's pages, each a top-level container; one page shows no page switch. */
  pages: Schema.Array(KinSpaceContainer).check(Schema.isMinLength(1), Schema.isMaxLength(6)),
  /** A record opened in place: a container of its fields. */
  record: KinSpaceContainer,
});
export type KinSpaceBody = typeof KinSpaceBody.Type;

/** Whose copy of the definition: the reader's own, the members', or everyone's. */
export const KIN_SPACE_SCOPES = ["mine", "members", "everyone"] as const;
export const KinSpaceScope = Schema.Literals(KIN_SPACE_SCOPES);
export type KinSpaceScope = typeof KinSpaceScope.Type;

/** A row's values by field name, as text: a person is `person:<id>`, a date ISO. */
export const KinSpaceValues = Schema.Record(Schema.String, Schema.NullOr(Schema.String));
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
  body: KinSpaceBody,
  /** Whose copy this reader is shown; `preset` is the shipped one, nobody's yet. */
  from: Schema.Literals([...KIN_SPACE_SCOPES, "preset"]),
  /** Each copy's revision; 0 is none. A change is written over the revision read. */
  revs: Schema.Struct({ mine: NonNegativeInt, members: NonNegativeInt, everyone: NonNegativeInt }),
  /** `members` and `everyone` are the owner level's. */
  can: Schema.Struct({ add: Schema.Boolean, publish: Schema.Boolean }),
  /** The reader, as a person field holds them. */
  me: Schema.String,
  people: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
  rows: Schema.Array(KinSpaceRow),
});
export type KinSpaceView = typeof KinSpaceView.Type;

export const KinSpaceInput = Schema.Struct({ orgId: KinOrgId, space: KinSpaceId });
export type KinSpaceInput = typeof KinSpaceInput.Type;

export const KinSpaceListResult = Schema.Struct({
  spaces: Schema.Array(Schema.Struct({ id: KinSpaceId, name: Schema.String })),
});

export const KinSpaceChange = Schema.Union([
  Schema.TaggedStruct("add", { values: KinSpaceValues, clientRequestId: KinRequestId }),
  Schema.TaggedStruct("edit", { key: KinRecordKey, rev: NonNegativeInt, values: KinSpaceValues }),
  Schema.TaggedStruct("remove", { key: KinRecordKey, rev: NonNegativeInt }),
  Schema.TaggedStruct("restore", { key: KinRecordKey, rev: NonNegativeInt }),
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
  /** Back to the copy before the last change. */
  Schema.TaggedStruct("undo", {}),
  /** Drop this copy, so the next one down shows. */
  Schema.TaggedStruct("clear", {}),
]);
export type KinSpaceShapeChange = typeof KinSpaceShapeChange.Type;
export const KinSpaceShapeInput = Schema.Struct({
  ...KinSpaceInput.fields,
  scope: KinSpaceScope,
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

/** Every part of a definition, depth first, pages then the record. */
export function kinSpaceParts(body: KinSpaceBody): ReadonlyArray<KinSpacePart> {
  const out: Array<KinSpacePart> = [];
  const walk = (part: KinSpacePart) => {
    out.push(part);
    if (part.type === "container") for (const child of part.parts ?? []) walk(child);
  };
  for (const page of body.pages) walk(page);
  walk(body.record);
  return out;
}

/** A group of a list's rows: one board column, or the whole list when it isn't grouped. */
export interface KinSpaceGroup {
  /** The field's value the rows share; null holds rows with none (or all, ungrouped). */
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

const matches = (
  where: KinSpaceWhere,
  value: string | null,
  context: { readonly me: string; readonly now: number },
): boolean => {
  const wanted = (text: string) => (text === "me" ? context.me : text);
  const one = typeof where.value === "string" ? wanted(where.value) : null;
  const empty = value === null || value === "";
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
      const at = dayOf(value, context.now);
      const bound = dayOf(one, context.now);
      if (at === null || bound === null) return false;
      return where.op === "before" ? at < bound : at > bound;
    }
  }
};

/**
 * A list's rows for one reader: those meeting every condition, sorted, and grouped. A choice
 * groups in its options' order, every option a column even when empty, then any other value its
 * rows hold; rows with none come last, under null. Hosts and clients both draw lists with this.
 */
export function kinSpaceListRows(
  body: KinSpaceBody,
  list: KinSpaceList,
  rows: ReadonlyArray<KinSpaceRow>,
  context: { readonly me: string; readonly now: number },
): ReadonlyArray<KinSpaceGroup> {
  const fieldOf = (name: string) => body.fields.find((field) => field.name === name);
  const kept = rows.filter((row) =>
    (list.where ?? []).every((where) => matches(where, row.values[where.field] ?? null, context)),
  );
  const sort = list.sort;
  const sorted =
    sort === undefined
      ? kept
      : [...kept].sort((a, b) => {
          const options = fieldOf(sort.field)?.options;
          const x = a.values[sort.field] ?? null;
          const y = b.values[sort.field] ?? null;
          if (x === y) return 0;
          if (x === null || x === "") return 1;
          if (y === null || y === "") return -1;
          const order =
            options !== undefined && options.includes(x) && options.includes(y)
              ? options.indexOf(x) - options.indexOf(y)
              : x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" });
          return sort.dir === "desc" ? -order : order;
        });
  if (list.group === undefined) return [{ value: null, rows: sorted }];
  const group = list.group;
  // A column the list's own conditions rule out ("not Not now") isn't drawn.
  const options = (fieldOf(group)?.kind === "choice" ? (fieldOf(group)?.options ?? []) : []).filter(
    (option) =>
      (list.where ?? [])
        .filter((where) => where.field === group)
        .every((where) => matches(where, option, context)),
  );
  const values = [
    ...options,
    ...new Set(
      sorted
        .map((row) => row.values[group] ?? null)
        .filter((value): value is string => value !== null && value !== "")
        .filter((value) => !options.includes(value)),
    ),
  ];
  const grouped: Array<KinSpaceGroup> = values.map((value) => ({
    value,
    rows: sorted.filter((row) => row.values[group] === value),
  }));
  const none = sorted.filter((row) => {
    const value = row.values[group] ?? null;
    return value === null || value === "";
  });
  return none.length === 0 ? grouped : [...grouped, { value: null, rows: none }];
}
