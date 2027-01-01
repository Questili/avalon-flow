import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonMailRuleHoldReason,
  AvalonMailRuleStoredHold,
} from "@t3tools/contracts/avalonMailRules";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { SenderCheckVerdict } from "../connections/MailText.ts";
import { mailRuleMatchJson } from "./ruleDraft.ts";
import { matchMailRule } from "./ruleMatch.ts";
import { mailRulesMoved, refundRuleWakes, settleRuleWakes } from "./ruleRunStore.ts";

const decodeMatch = Schema.decodeUnknownOption(mailRuleMatchJson);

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

/**
 * A held mail no run has taken, by itself or as another copy of the same email: its wake's key is
 * its email's (`wakeRuleMail`), so a copy queued again would be refused and stop the rule's mail.
 */
export const notRunYet = (sql: SqlClient.SqlClient) => sql`event_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM avalon_events e WHERE e.org_id = avalon_arrivals.org_id
    AND e.dedupe_key = 'rule:' || avalon_arrivals.rule_id || ':' || COALESCE(
      avalon_arrivals.rule_mail_key, avalon_arrivals.mail_key, avalon_arrivals.arrival_id))
  AND NOT EXISTS (SELECT 1 FROM avalon_arrivals copy WHERE copy.org_id = avalon_arrivals.org_id
    AND copy.rule_id = avalon_arrivals.rule_id AND copy.rule_mail_key = avalon_arrivals.rule_mail_key
    AND (copy.event_id IS NOT NULL OR copy.rule_state IN ('woke', 'batched')))
  AND NOT EXISTS (SELECT 1 FROM avalon_mail_rule_runs run JOIN avalon_arrivals copy
      ON copy.org_id = run.org_id AND copy.arrival_id = run.arrival_id
    WHERE run.org_id = avalon_arrivals.org_id AND run.rule_id = avalon_arrivals.rule_id
      AND run.outcome IS NOT 'held' AND (copy.arrival_id = avalon_arrivals.arrival_id
        OR COALESCE(copy.rule_mail_key, copy.mail_key) = avalon_arrivals.rule_mail_key))`;

/** Batched mail joins the rule's next run, all of it in one (`ruleWake.ts` flush). */
export const releasedMail = (sql: SqlClient.SqlClient) =>
  sql`rule_state = 'batched', rule_hold_reason = NULL, rule_held_at = NULL`;

/**
 * Mail held at the limit joins the rule's next run: what the rule still matches, one copy of each
 * email. `before` leaves mail held since then. Returns how many.
 */
export const releaseLimitHeld = Effect.fn("AvalonMailRules.releaseLimitHeld")(function* (
  rule: {
    readonly orgId: AvalonOrgId;
    readonly ruleId: string;
    readonly connectionId: string;
    readonly matchJson: string;
  },
  before?: number,
) {
  const match = Option.getOrUndefined(decodeMatch(rule.matchJson));
  if (match === undefined) return 0;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    arrivalId: string;
    mailKey: string | null;
    fromAddress: string | null;
    class: string | null;
    hasFile: 0 | 1 | null;
    senderCheck: SenderCheckVerdict | null;
  }>`SELECT arrival_id AS "arrivalId", COALESCE(rule_mail_key, mail_key) AS "mailKey",
      from_address AS "fromAddress", class, has_file AS "hasFile", sender_check AS "senderCheck"
    FROM avalon_arrivals WHERE org_id = ${rule.orgId} AND rule_id = ${rule.ruleId}
      AND rule_state = 'held_cap' AND rule_hold_reason = 'monthly_limit'
      ${before === undefined ? sql`` : sql`AND rule_held_at < ${before}`} AND ${notRunYet(sql)}
    ORDER BY noticed_at, arrival_id`;
  const filter = { ...match, connectionId: rule.connectionId };
  const copies = new Map<string, string>();
  for (const { arrivalId, mailKey, hasFile, ...facts } of rows) {
    const key = mailKey ?? arrivalId;
    const mail = {
      ...facts,
      connectionId: rule.connectionId,
      hasFile: hasFile === null ? null : hasFile === 1,
    };
    // A failed sender check is only ever held here once a person let it through ("Run them").
    if (!copies.has(key) && matchMailRule(filter, mail, { subject: "defer" }) !== "no_match")
      copies.set(key, arrivalId);
  }
  if (copies.size > 0)
    yield* sql`UPDATE avalon_arrivals SET ${releasedMail(sql)}
      WHERE org_id = ${rule.orgId} AND arrival_id IN ${sql.in([...copies.values()])}`;
  return copies.size;
});

/**
 * Other subject words: mail held at the limit under the old ones stays held for good, since its
 * subject isn't stored to check again. No hold reason marks it, which its history says as
 * `ruleChanged`; an older server still reads it as held at the limit.
 */
export const keepLimitHeld = Effect.fn("AvalonMailRules.keepLimitHeld")(function* (
  orgId: AvalonOrgId,
  ruleId: string,
  at: number,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_arrivals SET rule_state = 'held_cap', rule_hold_reason = NULL,
      rule_held_at = COALESCE(rule_held_at, ${at})
    WHERE org_id = ${orgId} AND rule_id = ${ruleId} AND event_id IS NULL
      AND rule_state IN ('held_cap', 'batched')`;
});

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
