import type { AvalonOrgId, AvalonRecordDetail } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { readCompanySettings } from "../companySettings/AvalonCompanySettings.ts";
import { fieldText, parseFields } from "./lists.ts";
import { type RecordRow, sensitiveNow } from "./recordRows.ts";
import { type AvalonViewer, seenBy } from "./teamView.ts";

const words = (text: string): ReadonlyArray<string> =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

function match(task: string, milestone: { key: string; title: string }) {
  const title = task.toLowerCase();
  const keys = title.match(/(?<![\p{L}\p{N}])m-\d+(?![\p{L}\p{N}])/gu);
  if (keys !== null) {
    if (!keys.includes(milestone.key.toLowerCase())) return null;
    return new Set(keys).size === 1 ? "clear" : "likely";
  }
  const goal = words(milestone.title);
  const parts = words(task);
  const phrase =
    goal.length > 0 && (" " + parts.join(" ") + " ").includes(" " + goal.join(" ") + " ");
  if (phrase && goal.length >= 2 && goal.join("").length >= 7) return "clear";
  const shared = new Set(goal.filter((word) => word.length >= 3 && parts.includes(word)));
  return phrase || shared.size >= 2 ? "likely" : null;
}

/** Only a fresh task can be auto-linked. An unlink or a later edit is never undone by matching. */
export const automaticMilestone = Effect.fn("AvalonWork.automaticMilestone")(function* (
  orgId: AvalonOrgId,
  projectId: string,
  title: string,
) {
  if ((yield* readCompanySettings(orgId)).current.values.milestoneLinking !== "automatic") return;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    key: string;
    title: string;
  }>`SELECT r.key, r.title FROM avalon_records r
    WHERE r.org_id = ${orgId} AND r.register_id = 'milestones' AND r.project_id = ${projectId}
      AND r.state = 'open' AND NOT ${sensitiveNow(sql)} ORDER BY r.key LIMIT 101`;
  if (rows.length > 100) return;
  const matches = rows.filter((row) => match(title, row) === "clear");
  return matches.length === 1 ? matches[0]?.key : undefined;
});

export const milestoneChoices = Effect.fn("AvalonWork.milestoneChoices")(function* (
  row: RecordRow,
  viewer: AvalonViewer,
) {
  const sql = yield* SqlClient.SqlClient;
  const task = row.registerId === "work";
  const current = fieldText(parseFields(row.fieldsJson), "milestone");
  const choices = yield* sql<{ key: string; title: string; rev: number }>`
    SELECT r.key, r.title, r.rev FROM avalon_records r
    WHERE r.org_id = ${row.orgId} AND r.project_id = ${row.projectId}
      AND ${
        task
          ? sql`r.register_id = 'milestones' AND r.state = 'open' AND r.key != ${current ?? ""}`
          : sql`r.register_id = 'work' AND r.state IN ('open','doing','waiting')
          AND json_extract(r.fields_json, '$.milestone') IS NULL`
      }
      AND ${seenBy(sql, viewer)}
    ORDER BY r.due_at IS NULL, r.due_at, r.key LIMIT 100`;
  if (choices.length === 0) return [];
  const suggest =
    current === null &&
    (yield* readCompanySettings(row.orgId as AvalonOrgId)).current.values.milestoneLinking !==
      "manual";
  return choices
    .map((choice) => ({
      ...choice,
      suggested: suggest && (task ? match(row.title, choice) : match(choice.title, row)) !== null,
    }))
    .sort((a, b) => Number(b.suggested) - Number(a.suggested));
});

/** Someone on a project reads its task history in full, but milestones can be made private independently. */
export const visibleMilestoneHistory = Effect.fn("AvalonWork.visibleMilestoneHistory")(function* (
  detail: AvalonRecordDetail,
  viewer: AvalonViewer,
) {
  const keys = new Set(
    detail.changes.flatMap((change) =>
      change.fields.flatMap((field) =>
        field.field === "milestone" ? [field.from, field.to].filter((value) => value !== null) : [],
      ),
    ),
  );
  if (keys.size === 0) return detail;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ key: string }>`SELECT r.key FROM avalon_records r
    WHERE r.org_id = ${detail.orgId} AND r.register_id = 'milestones'
      AND r.key IN ${sql.in([...keys])} AND ${seenBy(sql, viewer)} ORDER BY r.key`;
  const visible = new Set(rows.map((row) => row.key));
  return {
    ...detail,
    changes: detail.changes.flatMap((change) => {
      const fields = change.fields.filter(
        (field) =>
          field.field !== "milestone" ||
          ((field.from === null || visible.has(field.from)) &&
            (field.to === null || visible.has(field.to))),
      );
      return change.kind === "updated" && fields.length === 0 ? [] : [{ ...change, fields }];
    }),
  };
});
