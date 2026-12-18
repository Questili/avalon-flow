import type { KinMoney, KinOrgId, KinPersonId, KinSpaceRow } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { personReads } from "../chat/sharing.ts";
import { fieldList, type FieldValues } from "../work/lists.ts";
import { countedEntry } from "../work/recordRows.ts";
import type { ListDef } from "../work/registers.ts";
import { seenBy, type KinViewer } from "../work/teamView.ts";
import {
  customPlan,
  encodeIds,
  resolveCustomRegister,
  type CustomPlan,
} from "./customRegisterSource.ts";

export const registerFiles = Effect.fn("KinSpaces.registerFiles")(function* (
  orgId: KinOrgId,
  person: KinPersonId,
  plan: CustomPlan,
  parsed: readonly FieldValues[],
) {
  const fields = plan.storedFields.filter((f) => f.type === "file");
  const ids = new Set(parsed.flatMap((row) => fields.flatMap((f) => fieldList(row, f.key))));
  if (!ids.size) return [];
  const sql = yield* SqlClient.SqlClient;
  const visible = new Set(
    (yield* sql<{ id: string }>`SELECT a.attachment_id AS id
    FROM kin_message_attachments a JOIN kin_messages
      ON kin_messages.org_id=a.org_id AND kin_messages.message_id=a.message_id
    WHERE a.org_id=${orgId} AND a.attachment_id IN (SELECT value FROM json_each(${encodeIds([...ids])}))
      AND kin_messages.status <> 'deleted' AND ${personReads(sql, person)}`).map((row) => row.id),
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

type Result = Record<string, { count: number; totals: KinMoney[] }>;
/** The target IDs have already passed the row gate. Read the reverse edge once, never the
 * source's layout, first page, or its own computed fields. */
export const registerRollups = Effect.fn("KinSpaces.registerRollups")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  target: ListDef,
  ids: readonly string[],
) {
  const results = new Map<string, Result>();
  if (!ids.length || !target.rollups?.length) return results;
  const sql = yield* SqlClient.SqlClient;
  for (const spec of target.rollups) {
    const source = yield* resolveCustomRegister(orgId, viewer, `list:${spec.from}`);
    if (!source) continue;
    const plan = yield* customPlan(orgId, viewer, source);
    if (
      !plan.linkFields.some(
        (f) => f.key === spec.via && f.link === "list" && f.linkList === target.id,
      )
    )
      continue;
    if (spec.sum && !plan.fields.some((f) => f.name === spec.sum && f.kind === "money")) continue;
    const edge = sql`json_extract(r.fields_json,${"$." + spec.via})`;
    const amount = !spec.sum
      ? sql`NULL`
      : spec.sum === "amount"
        ? sql`r.amount_minor`
        : sql`json_extract(r.fields_json,${"$." + spec.sum + ".minor"})`;
    const currency = !spec.sum
      ? sql`NULL`
      : spec.sum === "amount"
        ? sql`r.currency`
        : sql`json_extract(r.fields_json,${"$." + spec.sum + ".currency"})`;
    const rows = yield* sql<{
      id: string;
      n: number;
      code: string | null;
      minor: number | null;
    }>`SELECT ${edge} AS id,COUNT(*) AS n,
       ${currency} AS code,SUM(${amount}) AS minor FROM kin_records r WHERE r.org_id=${orgId}
       AND r.register_id=${source.id} AND ${countedEntry(sql)} AND ${seenBy(sql, viewer)}
       AND ${edge} IN (SELECT value FROM json_each(${encodeIds(ids)}))
       GROUP BY 1,3 ORDER BY 1,3`;
    for (const id of ids) {
      const row = results.get(id) ?? {};
      row[spec.name] = { count: 0, totals: [] };
      results.set(id, row);
    }
    for (const row of rows) {
      const result = results.get(row.id)?.[spec.name];
      if (!result) continue;
      result.count += row.n;
      if (row.code && row.minor !== null && Number.isSafeInteger(row.minor) && row.minor >= 0)
        result.totals.push({ minor: row.minor, currency: row.code });
    }
  }
  return results as ReadonlyMap<string, NonNullable<KinSpaceRow["rollups"]>>;
});
