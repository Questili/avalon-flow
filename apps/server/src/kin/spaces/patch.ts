import {
  formatKinMoney,
  KinSpaceBody,
  kinSpaceAggregate,
  kinSpaceGroups,
  kinSpaceSourceRows,
  kinSpaceValueKey,
  type KinSpaceBlock,
  type KinSpaceField,
  type KinSpaceView,
} from "@t3tools/contracts";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

/**
 * A space changed by an agent: small patches applied to the person's definition, each block
 * checked whole afterwards, and an outline of the result to read back. Pure, so tests and the
 * tool share it.
 */

const BlockId = Schema.String.annotate({ description: "A block's id from the outline." });
export const SpacePatch = Schema.Union([
  Schema.Struct({
    set: BlockId,
    to: Schema.Record(Schema.String, Schema.Unknown).annotate({
      description:
        'Fields to change on that block, such as {"layout":"board","groupBy":"stage"}; null drops one. Changing type keeps its source.',
    }),
  }),
  Schema.Struct({
    add: Schema.Unknown.annotate({ description: "A whole new block." }),
    page: Schema.optional(Schema.String).annotate({ description: "Default the first page." }),
    into: Schema.optional(BlockId).annotate({ description: "A container to put it in." }),
    at: Schema.optional(Schema.Number).annotate({
      description: "Its place; 0 is the top. Default last.",
    }),
  }),
  Schema.Struct({ remove: BlockId }),
  Schema.Struct({
    move: BlockId,
    page: Schema.optional(Schema.String),
    into: Schema.optional(BlockId),
    at: Schema.Number,
  }),
]);
export type SpacePatch = typeof SpacePatch.Type;

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Every place blocks sit: each page's list and each container's. */
const places = (body: Json): Array<{ readonly id: string; readonly blocks: Array<Json> }> => {
  const out: Array<{ id: string; blocks: Array<Json> }> = [];
  const walk = (blocks: Array<Json>) => {
    for (const block of blocks)
      if (block.type === "container" && Array.isArray(block.blocks)) {
        out.push({ id: String(block.id), blocks: block.blocks as Array<Json> });
        walk(block.blocks as Array<Json>);
      }
  };
  for (const page of (body.pages as Array<Json>) ?? []) {
    out.push({ id: `page:${String(page.id)}`, blocks: page.blocks as Array<Json> });
    walk(page.blocks as Array<Json>);
  }
  return out;
};

const decodeBody = Schema.decodeUnknownExit(KinSpaceBody);

/**
 * The definition with the patches applied in order, or what went wrong in plain words: which
 * patch, and for a block that no longer fits, what the schema expected.
 */
export function applyPatches(
  body: KinSpaceBody,
  patches: ReadonlyArray<SpacePatch>,
): { readonly body: KinSpaceBody } | { readonly problem: string } {
  const next = structuredClone(body) as unknown as Json;
  for (const [index, patch] of patches.entries()) {
    const at = `Change ${index + 1}`;
    const all = places(next);
    const holder = (id: string) => all.find((place) => place.blocks.some((b) => b.id === id));
    const target = (page: string | undefined, into: string | undefined) =>
      into !== undefined
        ? all.find((place) => place.id === into)
        : all.find((place) => place.id === `page:${page ?? (next.pages as Array<Json>)[0]?.id}`);
    if ("set" in patch) {
      const place = holder(patch.set);
      if (place === undefined) return { problem: `${at}: there is no block ${patch.set}.` };
      const block = place.blocks.find((b) => b.id === patch.set)!;
      for (const [key, value] of Object.entries(patch.to)) {
        if (key === "id") return { problem: `${at}: a block keeps its id; add a new one instead.` };
        if (value === null) delete block[key];
        else block[key] = value;
      }
    } else if ("add" in patch) {
      if (!isObject(patch.add) || typeof patch.add.id !== "string")
        return { problem: `${at}: a new block needs an id and a type.` };
      if (all.some((place) => place.blocks.some((b) => b.id === (patch.add as Json).id)))
        return { problem: `${at}: there is already a block ${patch.add.id}.` };
      const place = target(patch.page, patch.into);
      if (place === undefined)
        return {
          problem: `${at}: there is no ${patch.into === undefined ? `page ${patch.page}` : `container ${patch.into}`}.`,
        };
      place.blocks.splice(patch.at ?? place.blocks.length, 0, patch.add);
    } else if ("remove" in patch) {
      const place = holder(patch.remove);
      if (place === undefined) return { problem: `${at}: there is no block ${patch.remove}.` };
      place.blocks.splice(
        place.blocks.findIndex((b) => b.id === patch.remove),
        1,
      );
    } else {
      const from = holder(patch.move);
      if (from === undefined) return { problem: `${at}: there is no block ${patch.move}.` };
      const [block] = from.blocks.splice(
        from.blocks.findIndex((b) => b.id === patch.move),
        1,
      );
      const place = target(patch.page, patch.into);
      if (place === undefined || block === undefined)
        return { problem: `${at}: there is nowhere called ${patch.into ?? patch.page}.` };
      place.blocks.splice(patch.at, 0, block);
    }
  }
  const decoded = decodeBody(next);
  if (Exit.isSuccess(decoded)) return { body: decoded.value };
  return { problem: `That doesn't fit a space: ${shortCause(String(decoded.cause))}` };
}

const shortCause = (text: string) => text.replace(/\s+/g, " ").slice(0, 600);

/** What each block takes, for an agent assembling one. */
export const BLOCK_KINDS = [
  'container {type, id, direction?: "row"|"column", blocks}: holds any blocks.',
  'list {type, id, title?, source, columns, layout: "rows"|"table"|"board"|"calendar", groupBy?, total?, opens?}: a board needs groupBy (a choice or person field), a calendar a dateField (a date field), total a number or money field.',
  'figure {type, id, title?, source, agg: {op:"count"} | {op:"sum", field}, groupBy?}: a sum needs a number or money field.',
  'chart {type, id, title?, source, chart: "bar"|"line", axis, agg}: axis a choice, person or date field.',
  'actions {type, id, items: [{id, label, op: "record.add", list, ask, set?}]}: buttons that add a record.',
  'record {type, id, list, fields}: the open page\'s record (pages with param "key").',
  'slot {type, id, slot: "dealStages"}: a piece the app draws itself.',
  'source {list, where?: [{field, op, value}], sort?: {field, dir}}: op is is, not, in, has, empty, set, before or after; value may be "me", "today", "today+7" or "$param.key".',
];

const fieldLine = (field: KinSpaceField) =>
  `${field.name} (${field.kind}${field.options === undefined ? "" : `: ${field.options.map((o) => o.id).join(", ")}`}${field.writes ? ", changeable" : ""})`;

/** The lists this person may read, with their fields, for an agent assembling a block. */
export const sourcesOf = (view: KinSpaceView) =>
  view.lists.map((one) => ({
    list: one.list,
    rows: one.rows.length,
    fields: one.fields.map(fieldLine).join("; "),
  }));

const amountText = (one: { readonly amount: number; readonly currency: string | null }) =>
  one.currency === null ? String(one.amount) : formatKinMoney(one.amount, one.currency);

/**
 * The page as text, one line per block with what it draws and how many rows it holds, so an
 * agent can see the result of a change without a screen.
 */
export function outline(view: KinSpaceView, now: number): string {
  const lines = [
    `${view.body.name}: ${view.from === "mine" ? "their own layout" : "the starter layout"}, rev ${view.rev}`,
  ];
  const context = { me: view.me, now };
  const describe = (block: KinSpaceBlock, depth: number) => {
    const pad = "  ".repeat(depth);
    const name = block.title === undefined ? block.id : `${block.id} "${block.title}"`;
    const hidden = block.hidden === true ? " (hidden)" : "";
    if (block.type === "container") {
      lines.push(`${pad}- container ${name}${hidden}, ${block.direction ?? "column"}:`);
      for (const child of block.blocks) describe(child, depth + 1);
      return;
    }
    if (!("source" in block)) {
      lines.push(`${pad}- ${block.type} ${name}${hidden}`);
      return;
    }
    const list = view.lists.find((one) => one.list === block.source.list);
    if (list === undefined) {
      lines.push(
        `${pad}- ${block.type} ${name}${hidden}: ${block.source.list}, which this person can't read, so it stays empty`,
      );
      return;
    }
    const rows = kinSpaceSourceRows(block.source, list.fields, list.rows, context);
    const sum = (field: string | undefined) =>
      field === undefined
        ? ""
        : `, total ${kinSpaceAggregate({ op: "sum", field }, rows).map(amountText).join(" + ")}`;
    if (block.type === "list") {
      const groups =
        block.groupBy === undefined
          ? ""
          : ` by ${block.groupBy} (${kinSpaceGroups(
              block.source,
              list.fields,
              rows,
              block.groupBy,
              context,
            )
              .map((group) => `${group.value ?? "none"} ${group.rows.length}`)
              .join(", ")})`;
      lines.push(
        `${pad}- list ${name}${hidden}: ${block.layout} of ${block.source.list}${groups}, ${rows.length} rows, shows ${block.columns.join(", ")}${sum(block.total)}`,
      );
    } else if (block.type === "figure") {
      const value = kinSpaceAggregate(block.agg, rows).map(amountText).join(" + ");
      lines.push(
        `${pad}- figure ${name}${hidden}: ${block.agg.op === "count" ? "count" : `sum of ${block.agg.field}`} of ${block.source.list} = ${value}`,
      );
    } else {
      lines.push(
        `${pad}- chart ${name}${hidden}: ${block.chart} of ${block.source.list} along ${block.axis}`,
      );
    }
  };
  for (const page of view.body.pages) {
    lines.push(`Page ${page.id}${page.param === undefined ? "" : " (opens one record)"}:`);
    for (const block of page.blocks) describe(block, 1);
  }
  return lines.join("\n");
}

/** A row's value as text for an agent: a link by title, a person by name, money with currency. */
export const valueForAgent = (
  value: unknown,
  person: boolean,
  names: ReadonlyMap<string, string>,
): unknown => {
  if (isObject(value) && "title" in value) return value.title;
  if (isObject(value) && "minor" in value)
    return formatKinMoney(Number(value.minor), String(value.currency));
  if (person && typeof value === "string") return names.get(value) ?? value;
  return kinSpaceValueKey(value as never) === null ? null : value;
};
