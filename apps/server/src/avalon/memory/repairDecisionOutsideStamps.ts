import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AVALON_SCOPE_COMPANY } from "@t3tools/contracts/avalonScopes";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { stampEvent, storedStamp } from "../lead/OutsideContent.ts";
import * as ScopedMemoryStore from "../storage/ScopedMemoryStore.ts";
import { parseFrontMatter } from "./frontMatter.ts";
import { backfillOutsideLabels } from "./sensitivity.ts";

const decodeWidgetState = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      askId: Schema.optionalKey(Schema.String),
      answer: Schema.optionalKey(Schema.NullOr(Schema.Struct({ optionId: Schema.String }))),
    }),
  ),
);
const decodePlanQuestionId = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ questionId: Schema.String })),
);
const decodeDiscussionTurn = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ eventId: Schema.NullOr(Schema.String) })),
);

const CHAT_SOURCE_MESSAGE = new RegExp(String.raw`^${STORED_ID.prefix}chat:[^:]+:message:(.+)$`);
const COMPANY_ADMITTED = new Set([AVALON_SCOPE_COMPANY]);

/**
 * Sentinel key recorded in `avalon_event_outside` once an org's pre-fix card and Team-room
 * decisions have been scanned for missing outside-read stamps.
 */
export const REPAIR_DECISION_OUTSIDE_KEY = "repair:decision-outside-stamps:v1";

/** Backoff after a failed repair attempt: once per start plus once per day. */
export const REPAIR_DECISION_OUTSIDE_RETRY_MS = 24 * 60 * 60_000;

const stampIfBeforePost = (
  wakeupReads: ReadonlyMap<string, { readonly readAt: number; readonly source: string }>,
  wakeupId: string | null | undefined,
  createdAt: string | null | undefined,
) => {
  if (wakeupId == null || createdAt == null) return undefined;
  const read = wakeupReads.get(wakeupId);
  if (read === undefined) return undefined;
  const postedAt = Date.parse(createdAt);
  return Number.isFinite(postedAt) && read.readAt <= postedAt ? read.source : undefined;
};

/**
 * Backfills missing `avalon_memory_labels.outside_source` rows for existing `card:<widgetId>` and
 * `discussion:<discussionId>` decisions. Lists `decisions/*.md` before reading blobs and builds
 * each lookup with one query per company. Safe to run repeatedly and never removes or overwrites
 * an existing outside stamp.
 */
export const repairDecisionOutsideStamps = Effect.fn("AvalonMemory.repairDecisionOutsideStamps")(
  function* (orgId: AvalonOrgId) {
    const sql = yield* SqlClient.SqlClient;
    const store = yield* ScopedMemoryStore.ScopedMemoryStore;
    const decisionSlots = yield* sql<{ path: string }>`SELECT path
      FROM avalon_memory_slots
      WHERE org_id = ${orgId} AND scope_id = ${AVALON_SCOPE_COMPANY}
        AND path LIKE 'decisions/%.md'
      ORDER BY path`;
    if (decisionSlots.length === 0) return { scanned: 0, repaired: 0 } as const;

    const alreadyStamped = new Set(
      (yield* sql<{ itemId: string }>`SELECT item_id AS "itemId" FROM avalon_memory_labels
        WHERE org_id = ${orgId} AND outside_source IS NOT NULL`).map((row) => row.itemId),
    );
    let scanned = 0;
    const candidates: Array<{
      readonly itemId: string;
      readonly sourceMessageId: string | undefined;
      readonly links: ReadonlyArray<string>;
    }> = [];
    const neededWidgets = new Set<string>();
    const neededDiscussions = new Set<string>();
    const neededSourceMessages = new Set<string>();

    for (const { path } of decisionSlots) {
      const content = yield* store.read(
        { orgId, scopeId: AVALON_SCOPE_COMPANY, path },
        COMPANY_ADMITTED,
      );
      if (content === undefined) continue;
      const parsed = yield* parseFrontMatter(orgId, path, content).pipe(Effect.option);
      if (parsed._tag === "None") continue;
      const fm = parsed.value.frontMatter;
      if (fm.kind !== "decision") continue;
      scanned++;
      if (alreadyStamped.has(fm.id)) continue;
      let hasRelevantLink = false;
      let hasDiscussionLink = false;
      for (const link of fm.links) {
        if (link.startsWith("card:")) {
          neededWidgets.add(link.slice("card:".length));
          hasRelevantLink = true;
        } else if (link.startsWith("discussion:")) {
          neededDiscussions.add(link.slice("discussion:".length));
          hasRelevantLink = true;
          hasDiscussionLink = true;
        }
      }
      if (!hasRelevantLink) continue;
      const sourceMatch = hasDiscussionLink ? CHAT_SOURCE_MESSAGE.exec(fm.source) : null;
      const sourceMessageId = sourceMatch?.[1];
      if (sourceMessageId !== undefined) neededSourceMessages.add(sourceMessageId);
      candidates.push({ itemId: fm.id, sourceMessageId, links: fm.links });
    }
    if (candidates.length === 0) return { scanned, repaired: 0 } as const;

    const wakeupReads = new Map(
      (yield* sql<{ wakeupId: string; readAt: number; source: string }>`
        SELECT wakeup_id AS "wakeupId", read_at AS "readAt", source
        FROM avalon_wakeup_outside_reads
        WHERE org_id = ${orgId}`).map(
        (row) => [row.wakeupId, { readAt: row.readAt, source: row.source }] as const,
      ),
    );
    const eventStamps = new Map(
      (yield* sql<{ eventId: string; source: string }>`
        SELECT event_id AS "eventId", outside_from AS source
        FROM avalon_event_outside
        WHERE org_id = ${orgId}`).map((row) => [row.eventId, row.source] as const),
    );
    if (wakeupReads.size === 0 && eventStamps.size === 0) return { scanned, repaired: 0 } as const;

    // 1. Discussions: one indexed join via `idx_avalon_messages_posting_wakeup`, one PK lookup for
    // deciding source messages, and one PK lookup for `avalon_discussions.turn_json`.
    const discussionMsgStamp = new Map<string, string>();
    const sourceMsgStamp = new Map<string, string>();
    const discussionTurnStamp = new Map<string, string>();
    if (neededDiscussions.size > 0) {
      if (wakeupReads.size > 0) {
        const msgRows = yield* sql<{
          discussionId: string;
          createdAt: string;
          readAt: number;
          source: string;
        }>`SELECT m.discussion_id AS "discussionId", m.created_at AS "createdAt",
            r.read_at AS "readAt", r.source
          FROM avalon_wakeup_outside_reads r
          CROSS JOIN avalon_messages m
            ON m.org_id = r.org_id AND m.posting_wakeup_id = r.wakeup_id
          WHERE r.org_id = ${orgId}
            AND m.posting_wakeup_id IS NOT NULL
            AND m.discussion_id IS NOT NULL
          ORDER BY m.discussion_id, m.seq, m.rowid`;
        for (const row of msgRows) {
          if (discussionMsgStamp.has(row.discussionId)) continue;
          const postedAt = Date.parse(row.createdAt);
          if (Number.isFinite(postedAt) && row.readAt <= postedAt)
            discussionMsgStamp.set(row.discussionId, row.source);
        }
        if (neededSourceMessages.size > 0) {
          const srcRows = yield* sql<{
            messageId: string;
            createdAt: string;
            wakeupId: string | null;
          }>`SELECT message_id AS "messageId", created_at AS "createdAt",
              COALESCE(posting_wakeup_id, source_wakeup_id) AS "wakeupId"
            FROM avalon_messages
            WHERE org_id = ${orgId} AND message_id IN ${sql.in([...neededSourceMessages])}`;
          for (const row of srcRows) {
            const stamp = stampIfBeforePost(wakeupReads, row.wakeupId, row.createdAt);
            if (stamp !== undefined) sourceMsgStamp.set(row.messageId, stamp);
          }
        }
      }
      if (eventStamps.size > 0) {
        const discRows = yield* sql<{ discussionId: string; turnJson: string | null }>`
          SELECT discussion_id AS "discussionId", turn_json AS "turnJson"
          FROM avalon_discussions
          WHERE org_id = ${orgId} AND discussion_id IN ${sql.in([...neededDiscussions])}`;
        for (const row of discRows) {
          if (row.turnJson === null) continue;
          const turn = Option.getOrUndefined(decodeDiscussionTurn(row.turnJson));
          const stamp =
            turn?.eventId === null || turn?.eventId === undefined
              ? undefined
              : eventStamps.get(turn.eventId);
          if (stamp !== undefined) discussionTurnStamp.set(row.discussionId, stamp);
        }
      }
    }

    // 2. Cards: one PK lookup on `avalon_widgets`, one on `avalon_card_plans` (chosen option only),
    // and at most one scan of `avalon_questions` per company for unresolved legacy cards.
    const widgetStamp = new Map<string, string>();
    if (neededWidgets.size > 0) {
      const widgetList = [...neededWidgets];
      const widgetRows = yield* sql<{
        widgetId: string;
        stateJson: string;
        createdAt: string | null;
        wakeupId: string | null;
      }>`SELECT w.widget_id AS "widgetId", w.state_json AS "stateJson",
          m.created_at AS "createdAt",
          COALESCE(m.posting_wakeup_id, m.source_wakeup_id) AS "wakeupId"
        FROM avalon_widgets w
        LEFT JOIN avalon_messages m
          ON m.org_id = w.org_id AND m.message_id = w.message_id
        WHERE w.org_id = ${orgId} AND w.widget_id IN ${sql.in(widgetList)}`;
      const chosenOptionByWidget = new Map<string, string>();
      const askWidgets = new Set<string>();
      for (const row of widgetRows) {
        const state = Option.getOrUndefined(decodeWidgetState(row.stateJson));
        if (state?.askId !== undefined) {
          askWidgets.add(row.widgetId);
          const askStamp = eventStamps.get(`ask-source:${state.askId}`);
          if (askStamp !== undefined) widgetStamp.set(row.widgetId, askStamp);
          continue;
        }
        if (state?.answer?.optionId !== undefined)
          chosenOptionByWidget.set(row.widgetId, state.answer.optionId);
        const direct = stampIfBeforePost(wakeupReads, row.wakeupId, row.createdAt);
        if (direct !== undefined) widgetStamp.set(row.widgetId, direct);
      }

      const unresolvedWidgets = widgetList.filter(
        (id) => !askWidgets.has(id) && !widgetStamp.has(id),
      );
      if (unresolvedWidgets.length > 0) {
        const planRows = yield* sql<{
          widgetId: string;
          optionId: string;
          planJson: string;
        }>`SELECT widget_id AS "widgetId", option_id AS "optionId", plan_json AS "planJson"
          FROM avalon_card_plans
          WHERE org_id = ${orgId} AND widget_id IN ${sql.in(unresolvedWidgets)}`;
        const chosenPlanQuestion = new Map<string, string>();
        const neededQuestionIds = new Set<string>();
        for (const row of planRows) {
          const chosen = chosenOptionByWidget.get(row.widgetId);
          if (chosen === undefined || row.optionId !== chosen) continue;
          const decoded = Option.getOrUndefined(decodePlanQuestionId(row.planJson));
          if (decoded !== undefined) {
            chosenPlanQuestion.set(row.widgetId, decoded.questionId);
            neededQuestionIds.add(decoded.questionId);
          }
        }

        const qRows =
          neededQuestionIds.size > 0
            ? yield* sql<{
                questionId: string;
                widgetId: string | null;
                raiseWidgetId: string | null;
                origCreatedAt: string | null;
                origWakeupId: string | null;
              }>`SELECT q.question_id AS "questionId", q.widget_id AS "widgetId",
                  q.raise_widget_id AS "raiseWidgetId", m.created_at AS "origCreatedAt",
                  COALESCE(m.posting_wakeup_id, m.source_wakeup_id) AS "origWakeupId"
                FROM avalon_questions q
                LEFT JOIN avalon_widgets w ON w.org_id = q.org_id AND w.widget_id = q.widget_id
                LEFT JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
                WHERE q.org_id = ${orgId}
                  AND (q.widget_id IN ${sql.in(unresolvedWidgets)}
                    OR q.raise_widget_id IN ${sql.in(unresolvedWidgets)}
                    OR q.question_id IN ${sql.in([...neededQuestionIds])})
                ORDER BY q.asked_at DESC, q.question_id`
            : yield* sql<{
                questionId: string;
                widgetId: string | null;
                raiseWidgetId: string | null;
                origCreatedAt: string | null;
                origWakeupId: string | null;
              }>`SELECT q.question_id AS "questionId", q.widget_id AS "widgetId",
                  q.raise_widget_id AS "raiseWidgetId", m.created_at AS "origCreatedAt",
                  COALESCE(m.posting_wakeup_id, m.source_wakeup_id) AS "origWakeupId"
                FROM avalon_questions q
                LEFT JOIN avalon_widgets w ON w.org_id = q.org_id AND w.widget_id = q.widget_id
                LEFT JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
                WHERE q.org_id = ${orgId}
                  AND (q.widget_id IN ${sql.in(unresolvedWidgets)}
                    OR q.raise_widget_id IN ${sql.in(unresolvedWidgets)})
                ORDER BY q.asked_at DESC, q.question_id`;

        const stampByQuestion = new Map<string, string>();
        const questionByWidget = new Map<string, string>();
        for (const row of qRows) {
          const qStamp =
            eventStamps.get(row.questionId) ??
            stampIfBeforePost(wakeupReads, row.origWakeupId, row.origCreatedAt);
          if (qStamp !== undefined && !stampByQuestion.has(row.questionId))
            stampByQuestion.set(row.questionId, qStamp);
          if (row.widgetId !== null && !questionByWidget.has(row.widgetId))
            questionByWidget.set(row.widgetId, row.questionId);
          if (row.raiseWidgetId !== null && !questionByWidget.has(row.raiseWidgetId))
            questionByWidget.set(row.raiseWidgetId, row.questionId);
        }

        for (const widgetId of unresolvedWidgets) {
          const planQ = chosenPlanQuestion.get(widgetId);
          const fromPlan =
            planQ === undefined
              ? undefined
              : (eventStamps.get(planQ) ?? stampByQuestion.get(planQ));
          if (fromPlan !== undefined) {
            widgetStamp.set(widgetId, fromPlan);
            continue;
          }
          const linkedQ = questionByWidget.get(widgetId);
          const fromQuestion = linkedQ === undefined ? undefined : stampByQuestion.get(linkedQ);
          if (fromQuestion !== undefined) widgetStamp.set(widgetId, fromQuestion);
        }
      }
    }

    const updates: Array<{ readonly itemId: string; readonly outsideSource: string }> = [];
    for (const candidate of candidates) {
      if (alreadyStamped.has(candidate.itemId)) continue;
      let stamp: string | undefined;
      for (const link of candidate.links) {
        if (link.startsWith("card:")) {
          stamp = widgetStamp.get(link.slice("card:".length));
          if (stamp !== undefined) break;
        } else if (link.startsWith("discussion:")) {
          const discussionId = link.slice("discussion:".length);
          stamp =
            discussionMsgStamp.get(discussionId) ??
            (candidate.sourceMessageId === undefined
              ? undefined
              : sourceMsgStamp.get(candidate.sourceMessageId)) ??
            discussionTurnStamp.get(discussionId);
          if (stamp !== undefined) break;
        }
      }
      if (stamp === undefined) continue;
      updates.push({ itemId: candidate.itemId, outsideSource: stamp });
      alreadyStamped.add(candidate.itemId);
    }
    if (updates.length > 0) yield* backfillOutsideLabels(orgId, updates);
    return { scanned, repaired: updates.length } as const;
  },
);

/**
 * Runs `repairDecisionOutsideStamps` once per org at server start-up and records a sentinel in
 * `avalon_event_outside` so later restarts skip scanning.
 */
export const runDecisionOutsideStampRepairOnce = Effect.fn(
  "AvalonMemory.runDecisionOutsideStampRepairOnce",
)(function* (orgId: AvalonOrgId) {
  if ((yield* storedStamp(orgId, REPAIR_DECISION_OUTSIDE_KEY)) !== undefined)
    return { skipped: true, scanned: 0, repaired: 0 } as const;
  const result = yield* repairDecisionOutsideStamps(orgId);
  yield* stampEvent(orgId, REPAIR_DECISION_OUTSIDE_KEY, "done");
  return { skipped: false, ...result } as const;
});

/**
 * Per-process maintenance gate: runs each org once at start, remembers completed orgs in memory,
 * and on failure logs and backs off for 24 hours instead of rescanning every 5 minutes.
 */
export const makeDecisionOutsideStampRepairRunner = (
  retryAfterMs = REPAIR_DECISION_OUTSIDE_RETRY_MS,
) => {
  const completed = new Set<AvalonOrgId>();
  const retryAfter = new Map<AvalonOrgId, number>();
  return Effect.fn("AvalonMemory.runDecisionOutsideStampRepairGuarded")(function* (
    orgId: AvalonOrgId,
  ) {
    if (completed.has(orgId)) return "done" as const;
    const now = yield* Clock.currentTimeMillis;
    const nextTry = retryAfter.get(orgId);
    if (nextTry !== undefined && now < nextTry) return "backed_off" as const;
    const outcome = yield* runDecisionOutsideStampRepairOnce(orgId).pipe(Effect.result);
    if (outcome._tag === "Success") {
      completed.add(orgId);
      retryAfter.delete(orgId);
      return outcome.success.skipped ? ("done" as const) : ("repaired" as const);
    }
    retryAfter.set(orgId, now + retryAfterMs);
    yield* Effect.logWarning("Avalon could not repair decision outside stamps; backing off", {
      orgId,
      retryAtMs: now + retryAfterMs,
      error: outcome.failure,
    });
    return "failed" as const;
  });
};
