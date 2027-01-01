import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonMailRuleHoldReason,
  AvalonMailRuleStoredHold,
} from "@t3tools/contracts/avalonMailRules";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { mailRulesMoved, refundRuleWakes, settleRuleWakes } from "./ruleRunStore.ts";

export const pendingRuleMail = (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  ruleIds: ReadonlyArray<string>,
) => sql`org_id = ${orgId} AND rule_id IN ${sql.in(ruleIds)}
  AND rule_state = 'batched' AND event_id IS NULL`;

export const holdRuleMail = Effect.fn("AvalonMailRules.holdMail")(function* (
  orgId: AvalonOrgId,
  ruleIds: ReadonlyArray<string>,
  state: "held_cap" | "held_paused",
  reason: AvalonMailRuleStoredHold,
  at: number,
) {
  if (ruleIds.length === 0) return;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_arrivals SET rule_state = ${state}, rule_hold_reason = ${reason},
    rule_held_at = ${at} WHERE ${pendingRuleMail(sql, orgId, ruleIds)}`;
});

/** Mail held at its rule's monthly limit that no run has taken: Run now leaves a mail it ran held. */
export const limitHeldMail = (sql: SqlClient.SqlClient, orgId: AvalonOrgId, ruleId: string) =>
  sql`org_id = ${orgId} AND rule_id = ${ruleId} AND rule_state = 'held_cap' AND event_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM avalon_mail_rule_runs run WHERE run.org_id = avalon_arrivals.org_id
      AND run.arrival_id = avalon_arrivals.arrival_id AND run.rule_id = avalon_arrivals.rule_id
      AND run.outcome IS NOT 'held')`;

/** Batched mail joins the rule's next run, all of it in one (`ruleWake.ts` flush). */
export const releasedMail = (sql: SqlClient.SqlClient) =>
  sql`rule_state = 'batched', rule_hold_reason = NULL, rule_held_at = NULL`;

export const holdUnstartedRuleEvents = Effect.fn("AvalonMailRules.holdUnstartedEvents")(function* (
  orgId: AvalonOrgId,
  eventIds: ReadonlyArray<string>,
  reason: AvalonMailRuleHoldReason,
  at: number,
) {
  if (eventIds.length === 0) return;
  const sql = yield* SqlClient.SqlClient;
  const unstarted = yield* sql<{ eventId: string }>`SELECT DISTINCT r.event_id AS "eventId"
    FROM avalon_mail_rule_runs r
    WHERE r.org_id = ${orgId} AND r.event_id IN ${sql.in(eventIds)} AND r.settled_at IS NULL
      AND (r.wakeup_id IS NULL OR EXISTS (
        SELECT 1 FROM avalon_wakeups w
        WHERE w.org_id = r.org_id AND w.wakeup_id = r.wakeup_id
          AND w.status = 'released' AND w.run_id IS NULL AND w.launched_at IS NULL
      ))`;
  if (unstarted.length === 0) return;
  const ids = unstarted.map(({ eventId }) => eventId);
  yield* refundRuleWakes(orgId, ids);
  yield* sql`UPDATE avalon_mail_rule_runs SET outcome = 'held', hold_reason = ${reason},
    settled_at = ${at} WHERE org_id = ${orgId} AND event_id IN ${sql.in(ids)} AND settled_at IS NULL`;
  yield* sql`UPDATE avalon_arrivals SET rule_state = 'held_paused', rule_hold_reason = ${reason},
    rule_held_at = ${at} WHERE org_id = ${orgId} AND event_id IN ${sql.in(ids)}
      AND rule_state IN ('woke', 'batched')`;
  yield* mailRulesMoved(orgId);
});

export const stopQueuedRuleMail = Effect.fn("AvalonMailRules.stopQueuedMail")(function* (
  orgId: AvalonOrgId,
  ruleIds: ReadonlyArray<string>,
  reason: AvalonMailRuleHoldReason,
  at: number,
) {
  if (ruleIds.length === 0) return;
  const sql = yield* SqlClient.SqlClient;
  const events = yield* sql<{
    eventId: string;
  }>`UPDATE avalon_events SET state = CASE WHEN state = 'expired' THEN state ELSE 'done' END
    WHERE org_id = ${orgId} AND state IN ('queued', 'expired') AND event_id IN (
      SELECT event_id FROM avalon_mail_rule_runs WHERE org_id = ${orgId}
        AND rule_id IN ${sql.in(ruleIds)} AND settled_at IS NULL
    ) RETURNING event_id AS "eventId"`;
  const ids = events.map(({ eventId }) => eventId);
  yield* holdUnstartedRuleEvents(orgId, ids, reason, at);
  yield* settleRuleWakes(orgId, ids);
});

export const pauseMailRulesFor = Effect.fn("AvalonMailRules.pauseFor")(function* (
  orgId: AvalonOrgId,
  cause: { readonly kind: "left" | "mailbox" | "agent"; readonly id: string },
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const target =
    cause.kind === "left"
      ? sql`(said_by = ${cause.id} OR edited_by = ${cause.id})`
      : cause.kind === "mailbox"
        ? sql`connection_id = ${cause.id}`
        : sql`agent_id = ${cause.id}`;
  const paused = yield* sql<{ connectionId: string; ruleId: string }>`UPDATE avalon_mail_rules
    SET state = 'paused', paused_why = ${cause.kind}, updated_at = ${now}
    WHERE org_id = ${orgId} AND ${target} AND state = 'on'
    RETURNING connection_id AS "connectionId", rule_id AS "ruleId"`;
  const reason = (
    {
      left: "setter_left",
      mailbox: "mailbox_unavailable",
      agent: "destination_unavailable",
    } as const
  )[cause.kind];
  const ruleIds = paused.map((rule) => rule.ruleId);
  yield* holdRuleMail(orgId, ruleIds, "held_paused", reason, now);
  yield* stopQueuedRuleMail(orgId, ruleIds, reason, now);
  // Settings on every device shows the pause and why.
  if (paused.length > 0) yield* mailRulesMoved(orgId);
  return paused;
});
