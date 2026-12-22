import { AVALON_RECORDS_PAGE_CAP, avalonSpaceChildId } from "@t3tools/contracts";
import type {
  AvalonSpaceField,
  AvalonRegisterChildSpec,
  AvalonSpaceValue,
  AvalonOrgId,
  AvalonPersonId,
  AvalonSpaceRow,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { personReads } from "../chat/sharing.ts";
import { fieldList, type FieldValues } from "../work/lists.ts";
import { canWriteRegister } from "./registerPolicy.ts";
import { computation } from "./computed.ts";
import type { baseRows } from "./workSources.ts";
import type { ListDef } from "../work/registers.ts";
import { countedEntry } from "../work/recordRows.ts";
import { seenBy, type AvalonViewer } from "../work/teamView.ts";
import {
  customPlan,
  encodeIds,
  resolveCustomRegister,
  type CustomPlan,
} from "./customRegisterSource.ts";

export const registerFiles = Effect.fn("AvalonSpaces.registerFiles")(function* (
  orgId: AvalonOrgId,
  person: AvalonPersonId,
  plan: CustomPlan,
  parsed: readonly FieldValues[],
) {
  const fields = plan.storedFields.filter((f) => f.type === "file");
  const ids = new Set(parsed.flatMap((row) => fields.flatMap((f) => fieldList(row, f.key))));
  if (!ids.size) return [];
  const sql = yield* SqlClient.SqlClient;
  const visible = new Set(
    (yield* sql<{ id: string }>`SELECT a.attachment_id AS id
    FROM avalon_message_attachments a JOIN avalon_messages
      ON avalon_messages.org_id=a.org_id AND avalon_messages.message_id=a.message_id
    WHERE a.org_id=${orgId} AND a.attachment_id IN (SELECT value FROM json_each(${encodeIds([...ids])}))
      AND avalon_messages.status <> 'deleted' AND ${personReads(sql, person)}`).map(
      (row) => row.id,
    ),
  );
  return parsed.map((row) =>
    Object.fromEntries(
      fields.flatMap((f) => {
        const files = fieldList(row, f.key).filter((id) => visible.has(id));
        return files.length ? [[f.key, files]] : [];
      }),
    ),
  );
});

const projectedFields = (plan: CustomPlan) => computation(plan.fields, plan.def.computed).fields;

export const registerFieldsWithLookups = Effect.fn("AvalonSpaces.registerFieldsWithLookups")(
  function* (orgId: AvalonOrgId, viewer: AvalonViewer, plan: CustomPlan) {
    const fields = projectedFields(plan);
    const targets = new Map<string, AvalonSpaceField[]>();
    for (const lookup of plan.def.lookups ?? []) {
      const via = plan.linkFields.find((f) => f.key === lookup.via && f.link === "list");
      if (!via?.linkList) continue;
      let available = targets.get(via.linkList);
      if (!available) {
        const target = yield* resolveCustomRegister(orgId, viewer, `list:${via.linkList}`);
        if (!target) continue;
        available = projectedFields(yield* customPlan(orgId, viewer, target));
        targets.set(via.linkList, available);
      }
      const field = available.find((f) => f.name === lookup.field);
      if (!field || field.kind === "link" || field.attachment) continue;
      fields.push({
        ...field,
        name: lookup.via + "." + lookup.field,
        label: via.label + " · " + field.label,
        writes: false,
      });
    }
    return fields;
  },
);

const reversePlan = Effect.fn("AvalonSpaces.reversePlan")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  target: ListDef,
  spec: { from: string; via: string },
) {
  const source = yield* resolveCustomRegister(orgId, viewer, `list:${spec.from}`);
  if (!source) return;
  const plan = yield* customPlan(orgId, viewer, source);
  if (
    !plan.linkFields.some(
      (f) => f.key === spec.via && f.link === "list" && f.linkList === target.id,
    )
  )
    return;
  return { def: source, fields: projectedFields(plan) };
});

type Rollups = NonNullable<AvalonSpaceRow["rollups"]>;
type Spec = NonNullable<ListDef["rollups"]>[number];
function aggregate(
  spec: Spec,
  rows: readonly AvalonSpaceRow[],
  field: AvalonSpaceField | undefined,
): Rollups[string] {
  const op = spec.op ?? (spec.sum ? "sum" : "count");
  const count = rows.length;
  if (!field) return { count, totals: [] };
  const groups = new Map<string, { n: number; value: number }>();
  for (const row of rows) {
    const v = row.values[field.name];
    if (v == null || typeof v === "string" || (typeof v === "object" && !("minor" in v))) continue;
    const currency = typeof v === "number" ? "" : v.currency;
    const x = typeof v === "number" ? v : v.minor;
    const prior = groups.get(currency);
    const value = !prior
      ? x
      : op === "min"
        ? Math.min(prior.value, x)
        : op === "max"
          ? Math.max(prior.value, x)
          : prior.value + x;
    groups.set(currency, { n: (prior?.n ?? 0) + 1, value });
  }
  const number = (g: { n: number; value: number }) => (op === "avg" ? g.value / g.n : g.value);
  if (field.kind === "number") {
    const g = groups.get("");
    const value = g ? number(g) : null;
    return { count, totals: [], value: Number.isFinite(value) ? value : null };
  }
  const totals = [...groups.keys()].sort().flatMap((currency) => {
    const g = groups.get(currency)!;
    const minor = Math.round(number(g));
    return Number.isSafeInteger(g.value) ? [{ currency, minor }] : [];
  });
  return { count, totals };
}

const linkedKey = (value: AvalonSpaceValue | undefined) =>
  value && typeof value === "object" && "key" in value ? value.key : undefined;

// The same visible, counted endpoints as baseRows + resolveRegisterLinks, without decoding
// or projecting every child for a count. Both predicates refer to their local alias r.
const countLinks = Effect.fn("AvalonSpaces.countLinks")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  parent: string,
  spec: Spec,
  keys: readonly string[],
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ key: string; n: number }>`WITH parents AS MATERIALIZED (
    SELECT r.record_id, r.key FROM avalon_records r
    WHERE r.org_id=${orgId} AND r.register_id=${parent}
      AND r.key IN (SELECT value FROM json_each(${encodeIds(keys)}))
      AND ${seenBy(sql, viewer)} AND ${countedEntry(sql)}
  ) SELECT p.key, COUNT(*) AS n FROM avalon_records r
    JOIN parents p ON p.record_id=json_extract(r.fields_json,${"$." + spec.via})
    WHERE r.org_id=${orgId} AND r.register_id=${spec.from}
      AND json_type(r.fields_json,${"$." + spec.via})='text'
      AND ${seenBy(sql, viewer)} AND ${countedEntry(sql)}
    GROUP BY p.key`;
  return new Map(rows.map(({ key, n }) => [key, n]));
});

/** Only traverse one hop. The loader projects ordinary rows (including derived values),
 * never their own reverse relations, even when two registers reference each other. */
export const registerRelations = Effect.fn("AvalonSpaces.registerRelations")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  def: ListDef,
  rows: readonly AvalonSpaceRow[],
  load: typeof baseRows,
) {
  if (!rows.length) return rows;
  const keys = rows.map((r) => r.key);
  const results = new Map<string, Record<string, Rollups[string]>>();
  const lookups = new Map<string, Record<string, AvalonSpaceValue>>();
  const edges = new Map<string, Map<string, AvalonSpaceRow[]>>();
  const plans = new Map<string, AvalonSpaceField[]>();
  const counts = new Map<string, Map<string, number>>();
  const full = new Set(
    def.rollups
      ?.filter((s) => s.op !== "count" && (s.op || s.field || s.sum))
      .map((s) => s.from + ":" + s.via),
  );
  for (const spec of def.rollups ?? []) {
    const edge = spec.from + ":" + spec.via;
    const fields = plans.get(edge) ?? (yield* reversePlan(orgId, viewer, def, spec))?.fields;
    if (!fields) continue;
    const field = fields.find((f) => f.name === (spec.field ?? spec.sum));
    if (
      (spec.op ?? (spec.sum ? "sum" : "count")) !== "count" &&
      (!field || (field.kind !== "money" && field.kind !== "number"))
    )
      continue;
    plans.set(edge, fields);
    if (!full.has(edge)) {
      const linked = counts.get(edge) ?? (yield* countLinks(orgId, viewer, def.id, spec, keys));
      counts.set(edge, linked);
      for (const key of keys) {
        const group = results.get(key) ?? {};
        group[spec.name] = { count: linked.get(key) ?? 0, totals: [] };
        results.set(key, group);
      }
      continue;
    }
    let byParent = edges.get(edge);
    if (!byParent) {
      byParent = new Map();
      const children = yield* load(orgId, viewer, `list:${spec.from}`, undefined, [], undefined, {
        keys,
        via: spec.via,
      });
      for (const child of children.rows) {
        const key = linkedKey(child.values[spec.via]);
        if (!key) continue;
        const group = byParent.get(key) ?? [];
        group.push(child);
        byParent.set(key, group);
      }
      edges.set(edge, byParent);
    }
    for (const key of keys) {
      const group = results.get(key) ?? {};
      group[spec.name] = aggregate(
        spec,
        byParent.get(key) ?? [],
        spec.op === "count" ? undefined : field,
      );
      results.set(key, group);
    }
  }
  if (def.lookups?.length) {
    const plan = yield* customPlan(orgId, viewer, def);
    const fields = yield* registerFieldsWithLookups(orgId, viewer, plan);
    for (const via of plan.linkFields) {
      if (via.link !== "list" || !via.linkList) continue;
      const offered = fields.filter((f) => f.name.startsWith(via.key + "."));
      if (!offered.length) continue;
      const ids = [...new Set(rows.flatMap((r) => linkedKey(r.values[via.key]) ?? []))];
      const targets = ids.length
        ? (yield* load(orgId, viewer, `list:${via.linkList}`, undefined, [], undefined, {
            keys: ids,
          })).rows
        : [];
      const byKey = new Map(targets.map((r) => [r.key, r]));
      for (const row of rows) {
        const key = linkedKey(row.values[via.key]);
        const target = key ? byKey.get(key) : undefined;
        if (!target && row.values[via.key] !== null) continue;
        const values = lookups.get(row.key) ?? {};
        for (const f of offered) {
          const name = f.name.slice(via.key.length + 1);
          if (!target || Object.hasOwn(target.values, name))
            values[f.name] = target?.values[name] ?? null;
        }
        lookups.set(row.key, values);
      }
    }
  }
  return rows.map((row) => ({
    ...row,
    ...(results.has(row.key) ? { rollups: results.get(row.key) } : {}),
    ...(lookups.has(row.key) ? { values: { ...row.values, ...lookups.get(row.key) } } : {}),
  }));
});

export const childPlan = Effect.fn("AvalonSpaces.childPlan")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  def: ListDef,
  spec: AvalonRegisterChildSpec,
) {
  const plan = yield* reversePlan(orgId, viewer, def, spec);
  if (!plan) return;
  const offered = plan.fields;
  const { writable, via, label } = spec;
  const writes = !!writable && (yield* canWriteRegister(orgId, viewer, plan.def));
  const editableFields =
    writes && (writable?.add || writable?.edit)
      ? [...new Set(writable.fields ?? spec.columns)].filter(
          (name) =>
            name !== via &&
            (viewer._tag === "ownerLevel" ||
              !["date", "category", "due", "owner"].includes(name)) &&
            offered.some((f) => f.name === name && f.writes && !f.attachment),
        )
      : [];
  const fields = spec.columns
    .flatMap((name) => offered.find((f) => f.name === name && !f.attachment) ?? [])
    .map((f) => ({ ...f, writes: editableFields.includes(f.name) }));
  if (!fields.length) return;
  return {
    childId: avalonSpaceChildId(spec),
    list: `list:${spec.from}` as const,
    via,
    label,
    fields,
    editableFields,
    can: {
      add: writable?.add === true && editableFields.includes("title"),
      edit: writable?.edit === true && editableFields.length > 0,
      remove: writes && writable?.remove === true && plan.def.states.includes("dropped"),
    },
  };
});

export const childPage = Effect.fn("AvalonSpaces.childPage")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  table: NonNullable<Effect.Success<ReturnType<typeof childPlan>>>,
  key: string,
  load: typeof baseRows,
  offset = 0,
  limit = AVALON_RECORDS_PAGE_CAP,
) {
  const { list, via, can, fields, editableFields } = table;
  const result = yield* load(
    orgId,
    viewer,
    list,
    { offset, limit: Math.max(1, Math.min(limit, AVALON_RECORDS_PAGE_CAP)), needPrivate: false },
    [],
    undefined,
    { keys: [key], via },
  );
  const rows = result.rows.filter((row) => linkedKey(row.values[via]) === key);
  const total = result.page?.total ?? rows.length;
  const next = offset + rows.length;
  return {
    can,
    editableFields,
    total,
    nextCursor: rows.length && next < total ? `o:${next}` : null,
    rows: rows.map((row) => ({
      ...row,
      can: {
        edit: can.edit && row.can.edit,
        remove: can.remove && row.can.remove,
        ...(can.edit && row.can.states
          ? { states: row.can.states.filter((state) => state !== "dropped") }
          : {}),
      },
      values: Object.fromEntries(fields.map((f) => [f.name, row.values[f.name] ?? null])),
    })),
  };
});

export const registerChildren = Effect.fn("AvalonSpaces.registerChildren")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  def: ListDef,
  key: string,
  load: typeof baseRows,
) {
  const tables = [];
  for (const spec of def.children ?? []) {
    const table = yield* childPlan(orgId, viewer, def, spec);
    if (table) tables.push({ ...table, ...(yield* childPage(orgId, viewer, table, key, load)) });
  }
  return tables;
});
