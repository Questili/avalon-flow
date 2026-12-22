import type {
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecord,
  AvalonRecordDetail,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { customPlan, resolveRegisterLinks } from "../spaces/customRegisterSource.ts";
import { registerOpen, registerPolicy } from "../spaces/registerPolicy.ts";
import { type FieldValues, TEAM_LIST_RESERVED } from "./lists.ts";
import { contactField, type ListDef } from "./registers.ts";
import { viewerOfPeople } from "./teamView.ts";

/** The legacy list, live rows and sheet must not expose fields absent from the register. */
export const memberList = Effect.fn("AvalonWork.memberList")(function* (
  orgId: AvalonOrgId,
  person: AvalonPersonId,
  def: ListDef,
  rows: readonly FieldValues[] = [],
) {
  if (TEAM_LIST_RESERVED.includes(def.id)) return { def };
  const viewer = viewerOfPeople([person]);
  if (!(yield* registerOpen(orgId, viewer, registerPolicy(def.id, def)))) return null;
  if (!def.visibility && !def.fields.some((f) => contactField(def, f) || f.type === "link"))
    return { def };
  const plan = yield* customPlan(orgId, viewer, def);
  // On pre-policy lists Money is the grant for sensitive fields. A register's explicit
  // sensitive label is not a Money grant on the legacy Lists surface.
  const fields = plan.storedFields.filter((f) => !def.visibility || !f.sensitive);
  const allowed = new Set(fields.map((f) => f.key));
  const links = yield* resolveRegisterLinks(orgId, viewer, plan.linkFields, rows);
  const hiddenHistory = new Set(
    def.fields.filter((f) => !allowed.has(f.key) || f.type === "link").map((f) => f.key),
  );
  const project = <T extends AvalonRecord & Partial<Pick<AvalonRecordDetail, "changes" | "files">>>(
    row: T,
  ) => {
    const shown = Object.fromEntries(
      fields.flatMap((field) => {
        const value = row.fields?.[field.key];
        if (
          value === undefined ||
          (field.type === "link" &&
            (typeof value !== "string" || !links.has(`${field.linkList ?? field.link}:${value}`)))
        )
          return [];
        return [[field.key, value] as const];
      }),
    );
    const { fields: _fields, changes, files, ...rest } = row;
    return {
      ...rest,
      ...(Object.keys(shown).length ? { fields: shown } : {}),
      ...(files
        ? {
            files: files.filter((file) =>
              Object.values(shown).some(
                (value) => Array.isArray(value) && value.includes(file.attachmentId),
              ),
            ),
          }
        : {}),
      ...(changes
        ? {
            changes: changes.flatMap((change) => {
              const kept = change.fields.filter((field) => !hiddenHistory.has(field.field));
              return change.kind === "updated" && !kept.length ? [] : [{ ...change, fields: kept }];
            }),
          }
        : {}),
    };
  };
  return {
    def: {
      ...def,
      fields,
      ...(def.visibility
        ? {
            visibility: {
              ...def.visibility,
              contactFields: def.visibility.contactFields.filter((name) => allowed.has(name)),
            },
          }
        : {}),
    },
    project,
  };
});
