import { KIN_SCOPE_COMPANY, type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import {
  discussionOutsideStamp,
  messageOutsideStamp,
  questionOutsideStamp,
  stampEvent,
  storedStamp,
} from "../lead/OutsideContent.ts";
import * as ScopedMemoryStore from "../storage/ScopedMemoryStore.ts";
import { parseFrontMatter } from "./frontMatter.ts";
import { backfillOutsideLabels } from "./sensitivity.ts";

const decodeAskId = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ askId: Schema.String })),
);
const decodePlanQuestionId = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ questionId: Schema.String })),
);

/**
 * Sentinel key recorded in `kin_event_outside` once an org's pre-fix card and Team-room
 * decisions have been scanned for missing outside-read stamps.
 */
export const REPAIR_DECISION_OUTSIDE_KEY = "repair:decision-outside-stamps:v1";

const widgetOutsideStamp = Effect.fn("KinDecisionRepair.widgetOutsideStamp")(function* (
  orgId: KinOrgId,
  widgetId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [widget] = yield* sql<{
    messageId: string;
    stateJson: string;
  }>`SELECT message_id AS "messageId", state_json AS "stateJson"
    FROM kin_widgets WHERE org_id = ${orgId} AND widget_id = ${widgetId} LIMIT 1`;
  if (widget !== undefined) {
    const ask = Option.getOrUndefined(decodeAskId(widget.stateJson));
    if (ask !== undefined) return yield* storedStamp(orgId, `ask-source:${ask.askId}`);
    const direct = yield* messageOutsideStamp(orgId, widget.messageId);
    if (direct !== undefined) return direct;
  }
  const plans = yield* sql<{ planJson: string }>`SELECT plan_json AS "planJson"
    FROM kin_card_plans WHERE org_id = ${orgId} AND widget_id = ${widgetId}
    ORDER BY option_id`;
  for (const plan of plans) {
    const decoded = Option.getOrUndefined(decodePlanQuestionId(plan.planJson));
    if (decoded !== undefined) {
      const stamped = yield* questionOutsideStamp(orgId, decoded.questionId);
      if (stamped !== undefined) return stamped;
    }
  }
  const [question] = yield* sql<{ questionId: string }>`SELECT question_id AS "questionId"
    FROM kin_questions
    WHERE org_id = ${orgId}
      AND (widget_id = ${widgetId} OR raise_widget_id = ${widgetId})
    ORDER BY asked_at DESC, question_id LIMIT 1`;
  return question === undefined
    ? undefined
    : yield* questionOutsideStamp(orgId, question.questionId);
});

/**
 * Backfills missing `kin_memory_labels.outside_source` rows for existing `card:<widgetId>` and
 * `discussion:<discussionId>` decisions. Safe to run repeatedly and never removes or overwrites
 * an existing outside stamp.
 */
export const repairDecisionOutsideStamps = Effect.fn("KinMemory.repairDecisionOutsideStamps")(
  function* (orgId: KinOrgId) {
    const sql = yield* SqlClient.SqlClient;
    const store = yield* ScopedMemoryStore.ScopedMemoryStore;
    const slots = yield* store.readScope(orgId, KIN_SCOPE_COMPANY, new Set([KIN_SCOPE_COMPANY]));
    const alreadyStamped = new Set(
      (yield* sql<{ itemId: string }>`SELECT item_id AS "itemId" FROM kin_memory_labels
        WHERE org_id = ${orgId} AND outside_source IS NOT NULL`).map((row) => row.itemId),
    );
    let scanned = 0;
    const updates: Array<{ readonly itemId: string; readonly outsideSource: string }> = [];
    for (const [file, slot] of slots) {
      if (!file.startsWith("decisions/") || !file.endsWith(".md")) continue;
      const parsed = yield* parseFrontMatter(orgId, file, slot.content).pipe(Effect.option);
      if (parsed._tag === "None") continue;
      const fm = parsed.value.frontMatter;
      if (fm.kind !== "decision") continue;
      scanned++;
      if (alreadyStamped.has(fm.id)) continue;
      let stamp: string | undefined;
      for (const link of fm.links) {
        if (link.startsWith("card:")) {
          stamp = yield* widgetOutsideStamp(orgId, link.slice("card:".length));
          if (stamp !== undefined) break;
        } else if (link.startsWith("discussion:")) {
          stamp = yield* discussionOutsideStamp(orgId, link.slice("discussion:".length));
          if (stamp !== undefined) break;
        }
      }
      if (stamp === undefined) continue;
      updates.push({ itemId: fm.id, outsideSource: stamp });
      alreadyStamped.add(fm.id);
    }
    if (updates.length > 0) yield* backfillOutsideLabels(orgId, updates);
    return { scanned, repaired: updates.length } as const;
  },
);

/**
 * Runs `repairDecisionOutsideStamps` once per org at server start-up and records a sentinel in
 * `kin_event_outside` so later restarts skip scanning.
 */
export const runDecisionOutsideStampRepairOnce = Effect.fn(
  "KinMemory.runDecisionOutsideStampRepairOnce",
)(function* (orgId: KinOrgId) {
  if ((yield* storedStamp(orgId, REPAIR_DECISION_OUTSIDE_KEY)) !== undefined)
    return { skipped: true, scanned: 0, repaired: 0 } as const;
  const result = yield* repairDecisionOutsideStamps(orgId);
  yield* stampEvent(orgId, REPAIR_DECISION_OUTSIDE_KEY, "done");
  return { skipped: false, ...result } as const;
});
