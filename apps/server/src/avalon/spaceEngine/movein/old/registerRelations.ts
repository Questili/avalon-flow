import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type { AvalonSpaceField, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import { personReads } from "../../../chat/sharing.ts";
import { fieldList, type FieldValues } from "./lists.ts";
import { computation } from "./computed.ts";
import type { AvalonViewer } from "./teamView.ts";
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
