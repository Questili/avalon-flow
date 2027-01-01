import { agentWorkLimits } from "../agentWorkLimits.ts";
import * as AvalonBlocks from "../blocks/AvalonBlocks.ts";
import type {
  AvalonAgentId,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonEvent } from "@t3tools/contracts/avalonLead";
import {
  AvalonMailRuleMatch,
  avalonMailRuleHasRetiredClass,
  avalonMailRuleMatchLine,
  type AvalonMailRuleStoredHold,
} from "@t3tools/contracts/avalonMailRules";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import {
  senderCheckSummary,
  type SenderCheckReason,
  type SenderCheckVerdict,
} from "../connections/MailText.ts";
import { tell } from "../bell/bell.ts";
import { mailLine, wakeMatches } from "../pulse/outside.ts";
import { textLocale } from "../work/companyProfile.ts";
import { requireOwnerZone } from "../work/recordRows.ts";
import { companyRuleMailbox, directRuleLead, ruleMaker } from "./ruleAccess.ts";
import { mailRuleContentHash } from "./ruleContent.ts";
import { askAboutFailedSenders, askAboutLimit } from "./ruleHeldCard.ts";
import { holdRuleMail, limitHeldMail, pendingRuleMail, releasedMail } from "./ruleLifecycle.ts";
import { mailRuleMonthStart, monthlyMailRuleLimit, recordMailRuleWake } from "./ruleLimit.ts";
import { mailRulePhrase, matchMailRule } from "./ruleMatch.ts";
import { mailRulesMoved } from "./ruleRunStore.ts";

const LIST_SIZE = 25;
const LARGE_BATCH = 20;
const decodeMatch = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonMailRuleMatch));

type WakeRule = {
  readonly orgId: AvalonOrgId;
  readonly ruleId: string;
  readonly connectionId: string;
  readonly agentId: AvalonAgentId;
  readonly chatId: AvalonChatId;
  readonly saidBy: AvalonPersonId;
  readonly editedBy: AvalonPersonId | null;
  readonly state: string;
  readonly contentHash: string;
  readonly matchJson: string;
  readonly what: string;
  readonly month: string | null;
  readonly fired: number;
  readonly monthlyCap: number;
  readonly activation: number;
  readonly pausedWhy: string | null;
};

export type WakeMail = {
  readonly arrivalId: string;
  readonly fromAddress: string | null;
  readonly threadId: string | null;
  readonly receivedAt: number | null;
  readonly mailKey: string | null;
  readonly senderCheck?: SenderCheckVerdict | null;
  readonly senderCheckReason?: SenderCheckReason | null;
};

const ruleColumns = `org_id AS "orgId", rule_id AS "ruleId",
  connection_id AS "connectionId", agent_id AS "agentId", chat_id AS "chatId",
  said_by AS "saidBy", edited_by AS "editedBy", state, content_sha256 AS "contentHash",
  match_json AS "matchJson", what, month, fired, monthly_cap AS "monthlyCap",
  activation, paused_why AS "pausedWhy"`;

const mailColumns = `arrival_id AS "arrivalId", from_address AS "fromAddress",
  thread_id AS "threadId", received_at AS "receivedAt", COALESCE(rule_mail_key, mail_key) AS "mailKey",
  sender_check AS "senderCheck", sender_check_reason AS "senderCheckReason"`;

export const activeRuleIds = Effect.fn("AvalonMailRules.activeIds")(function* (
  orgId: AvalonOrgId,
  connectionId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ ruleId: string; matchJson: string }>`SELECT rule_id AS "ruleId",
    match_json AS "matchJson" FROM avalon_mail_rules
    WHERE org_id = ${orgId} AND connection_id = ${connectionId} AND state = 'on'`;
  return new Set(
    rows.flatMap((row) => {
      const match = Option.getOrUndefined(decodeMatch(row.matchJson));
      return match !== undefined && !avalonMailRuleHasRetiredClass(match) ? [row.ruleId] : [];
    }),
  );
});

export const matchingRules = Effect.fn("AvalonMailRules.forMailbox")(function* (
  orgId: AvalonOrgId,
  connectionId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<WakeRule>`SELECT ${sql.literal(ruleColumns)}
    FROM avalon_mail_rules WHERE org_id = ${orgId} AND connection_id = ${connectionId}
      AND state IN ('on', 'paused') ORDER BY created_at, rule_id`;
  return rows.flatMap((rule) => {
    const match = Option.getOrUndefined(decodeMatch(rule.matchJson));
    return match === undefined || avalonMailRuleHasRetiredClass(match)
      ? []
      : [{ rule, filter: { ...match, connectionId } }];
  });
});

const held = (reason: AvalonMailRuleStoredHold) => ({ held: reason });

/** Told once a month in the setter's chat; the rule is named as the Settings list names it. */
export const mailRuleLimitNotice = (input: {
  readonly match: AvalonMailRuleMatch;
  readonly mailbox: string;
  readonly monthlyCap: number;
  readonly until: string;
}) =>
  `${avalonMailRuleMatchLine(input.match)}: this mail rule on ${input.mailbox} reached its limit of ${input.monthlyCap === 1 ? "1 run" : `${input.monthlyCap} runs`} and is held until ${input.until}. Matched mail stays in the rule’s history in Settings → Connections.`;

const checked = Effect.fn("AvalonMailRules.checkWake")(function* (rule: WakeRule) {
  if (rule.state === "removed") return held("removed");
  if (rule.state !== "on") {
    switch (rule.pausedWhy) {
      case "left":
        return held("setter_left");
      case "mailbox":
        return held("mailbox_unavailable");
      case "agent":
        return held("destination_unavailable");
      default:
        return held("paused");
    }
  }
  // A rule runs as its maker (`ruleMakers`): only while they, and its editor, read its mailbox.
  const setter = yield* ruleMaker(rule.orgId, rule.saidBy, rule.connectionId);
  if (setter === undefined) return held("setter_left");
  if (!setter.reads) return held("setter_demoted");
  const author =
    rule.editedBy === null || rule.editedBy === rule.saidBy
      ? setter
      : yield* ruleMaker(rule.orgId, rule.editedBy, rule.connectionId);
  if (author === undefined) return held("setter_left");
  if (!author.reads) return held("setter_demoted");
  const mailbox = yield* companyRuleMailbox(rule.orgId, rule.connectionId);
  if (mailbox === undefined) return held("mailbox_unavailable");
  if ((yield* directRuleLead(rule.orgId, rule.saidBy, rule.agentId, rule.chatId)) === undefined)
    return held("destination_unavailable");
  const match = Option.getOrUndefined(decodeMatch(rule.matchJson));
  if (mailRuleContentHash(rule.matchJson, rule.what) !== rule.contentHash || match === undefined)
    return held("wording_changed");
  if (avalonMailRuleHasRetiredClass(match)) return held("condition_retired");
  return { mailbox, setterName: author.name, match, ownerMade: setter.owner };
});

export const alreadyClaimedRuleMail = Effect.fn("AvalonMailRules.alreadyClaimedMail")(function* (
  rule: WakeRule,
  mailKey: string | null,
) {
  if (mailKey === null) return false;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql`SELECT 1 FROM avalon_arrivals WHERE org_id = ${rule.orgId}
    AND rule_id = ${rule.ruleId} AND (rule_mail_key = ${mailKey} OR (rule_mail_key IS NULL AND mail_key = ${mailKey}))
    AND (event_id IS NOT NULL OR rule_state IN ('woke', 'batched')) LIMIT 1`;
  return row !== undefined;
});

export const claimRuleMail = Effect.fn("AvalonMailRules.claimMail")(function* (
  rule: WakeRule,
  arrivalId: string,
  mailKey: string | null,
  result: "match" | "held_unverified",
  playbookRoute: string | null,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_arrivals SET rule_id = ${rule.ruleId},
    rule_state = ${result === "match" ? "batched" : "held_unverified"},
    rule_hold_reason = ${result === "match" ? null : "sender_unverified"},
    rule_playbook_route = ${playbookRoute}, rule_mail_key = ${mailKey},
    rule_held_at = CASE WHEN ${result === "match"} THEN NULL ELSE noticed_at END
    WHERE org_id = ${rule.orgId} AND arrival_id = ${arrivalId}`;
  yield* mailRulesMoved(rule.orgId);
});

/** Tells whoever made the rule. */
const notice = (
  rule: Pick<WakeRule, "orgId" | "ruleId" | "saidBy">,
  key: string,
  mailbox: string,
  line: string,
) =>
  tell({
    orgId: rule.orgId,
    personId: rule.saidBy,
    news: [
      {
        id: `mail-rule:${rule.ruleId}:${key}`,
        title: `Mail rule on ${mailbox}`,
        line,
        to: { _tag: "settings" },
      },
    ],
  });

export const wakeRuleMail = Effect.fn("AvalonMailRules.wakeMail")(function* (
  rule: Pick<
    WakeRule,
    "orgId" | "ruleId" | "agentId" | "chatId" | "saidBy" | "activation" | "matchJson"
  >,
  mailbox: { readonly label: string; readonly account: string | null },
  first: WakeMail,
  rest: ReadonlyArray<WakeMail>,
  notListed: number,
  at: number,
  manual = false,
) {
  const match = Option.getOrUndefined(decodeMatch(rule.matchJson));
  const lineOf = (mail: WakeMail) => ({
    ...mailLine(mailbox.label, mailbox.account, {
      from: mail.fromAddress,
      date:
        mail.receivedAt === null ? null : DateTime.formatIso(DateTime.makeUnsafe(mail.receivedAt)),
      threadId: mail.threadId ?? mail.arrivalId,
      receivedBy: null,
      subject: null,
      senderCheck: senderCheckSummary(mail.senderCheck, mail.senderCheckReason),
    }),
    id: mail.arrivalId,
  });
  const key = `rule:${rule.ruleId}:${first.mailKey ?? first.arrivalId}`;
  const [wake] = yield* wakeMatches(rule.orgId, at, [
    {
      line: lineOf(first),
      more: rest.map(lineOf),
      notListed,
      arrivalId: first.arrivalId,
      rule: {
        ruleId: rule.ruleId,
        agentId: rule.agentId,
        chatId: rule.chatId,
        saidBy: rule.saidBy,
        activation: rule.activation,
        key: manual ? `${key}:manual:${SecureRandom.uuidV4Unsafe()}` : key,
        ...(manual ? { manual: true } : {}),
        ...(match === undefined ? {} : { subjectHas: match.subjectHas }),
      },
    },
  ]);
  return wake?.eventId;
});

const pointAtWake = (sql: SqlClient.SqlClient, agentId: AvalonAgentId, eventId: string) =>
  sql`agent_id = ${agentId}, event_id = ${eventId}, rule_hold_reason = NULL`;

export const recordManualRuleMail = Effect.fn("AvalonMailRules.recordManualMail")(function* (
  rule: Pick<WakeRule, "orgId" | "ruleId">,
  arrivalId: string,
  eventId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_mail_rule_runs (org_id, event_id, arrival_id, rule_id, state, manual)
    VALUES (${rule.orgId}, ${eventId}, ${arrivalId}, ${rule.ruleId}, 'woke', 1)`;
});

/**
 * Mail held at the limit in an earlier month joins the rule's first run of this one, while the
 * rule is on, could run, and still matches it. That run counts toward the month like any other.
 */
const releaseEarlierMonths = Effect.fn("AvalonMailRules.releaseEarlierMonths")(function* (
  rule: WakeRule,
  at: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<
    Omit<Parameters<typeof matchMailRule>[1], "hasFile"> & {
      arrivalId: string;
      heldAt: number;
      hasFile: 0 | 1 | null;
    }
  >`SELECT arrival_id AS "arrivalId", rule_held_at AS "heldAt", connection_id AS "connectionId",
      from_address AS "fromAddress", class, has_file AS "hasFile", sender_check AS "senderCheck"
    FROM avalon_arrivals WHERE ${limitHeldMail(sql, rule.orgId, rule.ruleId)}`;
  if (rows.length === 0) return;
  const monthStart = mailRuleMonthStart(at, yield* requireOwnerZone(rule.orgId));
  const earlier = rows.filter(({ heldAt }) => heldAt < monthStart);
  if (earlier.length === 0) return;
  const runnable = yield* checked(rule);
  if ("held" in runnable) return;
  const filter = { connectionId: rule.connectionId, ...runnable.match };
  const ids = earlier.flatMap(({ arrivalId, hasFile, ...mail }) =>
    matchMailRule(
      filter,
      { ...mail, hasFile: hasFile === null ? null : hasFile === 1 },
      { subject: "defer" },
    ) === "match"
      ? [arrivalId]
      : [],
  );
  if (ids.length > 0)
    yield* sql`UPDATE avalon_arrivals SET ${releasedMail(sql)}
      WHERE org_id = ${rule.orgId} AND arrival_id IN ${sql.in(ids)}`;
});

const flush = Effect.fn("AvalonMailRules.flush")(function* (rule: WakeRule, at: number) {
  const sql = yield* SqlClient.SqlClient;
  const ruleMatch = Option.getOrUndefined(decodeMatch(rule.matchJson));
  if (rule.state === "on" && ruleMatch !== undefined)
    yield* askAboutFailedSenders(rule, avalonMailRuleMatchLine(ruleMatch), at);
  if (rule.state === "on") yield* releaseEarlierMonths(rule, at);
  const pending = pendingRuleMail(sql, rule.orgId, [rule.ruleId]);
  const [first, ...rest] = yield* sql<WakeMail & { total: number }>`
    SELECT ${sql.literal(mailColumns)}, COUNT(*) OVER () AS total
    FROM avalon_arrivals WHERE ${pending}
    ORDER BY noticed_at, COALESCE(received_at, noticed_at), message_id, arrival_id LIMIT ${LIST_SIZE}`;
  if (first === undefined) return;
  const record = (id: "cap.mail_rule" | "mail.rule_paused", detail?: "first_notice" | "silent") =>
    AvalonBlocks.record({
      orgId: rule.orgId,
      agentId: rule.agentId,
      personId: rule.saidBy,
      chatId: rule.chatId,
      rule: id,
      detail,
      attempted: "mail_rule",
      place: "chat",
    });
  const destination = yield* checked(rule);
  if ("held" in destination) {
    yield* holdRuleMail(rule.orgId, [rule.ruleId], "held_paused", destination.held, at);
    yield* record("mail.rule_paused");
    return yield* mailRulesMoved(rule.orgId);
  }
  const zone = yield* requireOwnerZone(rule.orgId);
  const limit = monthlyMailRuleLimit(rule, at, zone);
  if (limit.atLimit && (yield* agentWorkLimits)) {
    yield* holdRuleMail(rule.orgId, [rule.ruleId], "held_cap", "monthly_limit", at);
    yield* mailRulesMoved(rule.orgId);
    const told = yield* sql`UPDATE avalon_mail_rules SET cap_told = ${limit.month}
      WHERE org_id = ${rule.orgId} AND rule_id = ${rule.ruleId} AND cap_told IS NOT ${limit.month}
      RETURNING rule_id`;
    yield* record("cap.mail_rule", told.length > 0 ? "first_notice" : "silent");
    if (told.length > 0) {
      const reset = DateTime.makeZonedUnsafe(at, { timeZone: zone }).pipe(
        DateTime.startOf("month"),
        DateTime.add({ months: 1 }),
      );
      const until = formatAvalonWhen(DateTime.toEpochMillis(reset), "longDay", {
        zone,
        locale: yield* textLocale(rule.orgId),
      });
      const words = mailRuleLimitNotice({
        match: destination.match,
        mailbox: destination.mailbox.label,
        monthlyCap: rule.monthlyCap,
        until,
      });
      const label = avalonMailRuleMatchLine(destination.match);
      // Only an owner raises a limit: a teammate's rule is told, with no card they can't answer.
      const asked =
        destination.ownerMade &&
        (yield* askAboutLimit(rule, { label, month: limit.month, notice: words }, at));
      if (!asked)
        yield* notice(
          rule,
          `limit:${limit.month}`,
          destination.mailbox.label,
          `Reached its limit of ${rule.monthlyCap === 1 ? "1 run" : `${rule.monthlyCap} runs`}, held until ${until}`,
        );
    }
    return;
  }

  const largestBatch =
    first.total < LARGE_BATCH
      ? undefined
      : (yield* sql<{ sender: string; total: number }>`
    SELECT from_address AS sender, COUNT(*) AS total FROM avalon_arrivals
    WHERE ${pending} AND from_address IS NOT NULL GROUP BY from_address HAVING COUNT(*) >= ${LARGE_BATCH}
    ORDER BY total DESC, sender LIMIT 1`)[0];
  const eventId = yield* wakeRuleMail(
    rule,
    destination.mailbox,
    first,
    rest,
    first.total - rest.length - 1,
    at,
  );
  if (eventId === undefined) return;
  // The count and feed cursor are committed with the queue insert.
  const counted = yield* recordMailRuleWake(rule, at);
  if (counted.status !== "counted")
    return yield* Effect.die(new Error("The mail rule changed during its wake."));

  yield* sql`INSERT INTO avalon_mail_rule_runs (org_id, event_id, arrival_id, rule_id, state, manual)
    SELECT org_id, ${eventId}, arrival_id, ${rule.ruleId},
      CASE WHEN arrival_id = ${first.arrivalId} THEN 'woke' ELSE 'batched' END, 0
    FROM avalon_arrivals WHERE ${pending}`;
  yield* sql`UPDATE avalon_arrivals SET rule_state = CASE WHEN arrival_id = ${first.arrivalId}
      THEN 'woke' ELSE 'batched' END, ${pointAtWake(sql, rule.agentId, eventId)}
    WHERE ${pending}`;
  yield* mailRulesMoved(rule.orgId);
  if (largestBatch !== undefined) {
    const day = DateTime.formatIsoDate(DateTime.makeZonedUnsafe(at, { timeZone: zone }));
    yield* notice(
      rule,
      `batch:${day}`,
      destination.mailbox.label,
      `${largestBatch.total} emails from ${largestBatch.sender} went into one run`,
    );
  }
});

export const flushRuleMail = Effect.fn("AvalonMailRules.flushMailbox")(function* (
  rules: ReadonlyArray<{ readonly rule: WakeRule }>,
  at: number,
) {
  for (const { rule } of rules) yield* flush(rule, at);
});

const subjectMatches = (
  queuedPhrases: ReadonlyArray<string> | undefined,
  currentPhrases: ReadonlyArray<string>,
) => {
  if (currentPhrases.length === 0) return true;
  if (queuedPhrases === undefined) return true;
  if (queuedPhrases.length === 0) return false;
  const allowed = new Set(currentPhrases.map(mailRulePhrase));
  return queuedPhrases.every((phrase) => allowed.has(mailRulePhrase(phrase)));
};

export const checkRuleWake = Effect.fn("AvalonMailRules.checkQueuedWake")(function* (
  pulse: Extract<AvalonEvent, { readonly _tag: "pulse" }>,
) {
  if (pulse.rule === undefined || pulse.chatId === undefined)
    return held("destination_unavailable");
  const { rule: queued, chatId } = pulse;
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const [rule] = yield* sql<WakeRule>`SELECT ${sql.literal(ruleColumns)} FROM avalon_mail_rules
      WHERE org_id = ${pulse.orgId} AND rule_id = ${queued.ruleId}`;
      if (rule === undefined) return held("removed");
      if (rule.activation !== queued.activation) return held("paused");
      if (rule.agentId !== pulse.agentId || rule.chatId !== chatId)
        return held("destination_unavailable");
      const access = yield* checked(rule);
      if ("held" in access) return access;
      if (!subjectMatches(queued.subjectHas, access.match.subjectHas))
        return { dropped: true as const };
      const arrivals = yield* sql<{
        readonly connectionId: string;
        readonly fromAddress: string | null;
        readonly class: string | null;
        readonly hasFile: 0 | 1 | null;
        readonly senderCheck: "passed" | "failed" | "not checked" | null;
      }>`SELECT a.connection_id AS "connectionId", a.from_address AS "fromAddress",
          a.class, a.has_file AS "hasFile", a.sender_check AS "senderCheck"
        FROM avalon_mail_rule_runs run
        JOIN avalon_arrivals a ON a.org_id = run.org_id AND a.arrival_id = run.arrival_id
        WHERE run.org_id = ${pulse.orgId} AND run.event_id = ${pulse.eventId}
          AND run.rule_id = ${queued.ruleId}`;
      if (arrivals.length > 0) {
        const filter = { connectionId: rule.connectionId, ...access.match };
        const stillMatches = arrivals.some(
          (row) =>
            matchMailRule(
              filter,
              { ...row, hasFile: row.hasFile === null ? null : row.hasFile === 1 },
              { subject: "defer" },
            ) !== "no_match",
        );
        if (!stillMatches) return { dropped: true as const };
      }
      return { setterName: access.setterName, what: rule.what };
    }),
  );
});

export const reportRuleWordingChanged = Effect.fn("AvalonMailRules.reportChanged")(function* (
  pulse: Extract<AvalonEvent, { readonly _tag: "pulse" }>,
) {
  if (pulse.rule === undefined || pulse.chatId === undefined) return;
  const checked = yield* checkRuleWake(pulse);
  if (!("held" in checked)) return;
  if (checked.held !== "wording_changed" && checked.held !== "condition_retired") return;
  const sql = yield* SqlClient.SqlClient;
  const [mailbox] = yield* sql<{ label: string; saidBy: AvalonPersonId }>`SELECT c.label,
      r.said_by AS "saidBy" FROM avalon_mail_rules r
    JOIN avalon_connections c ON c.org_id = r.org_id AND c.connection_id = r.connection_id
    WHERE r.org_id = ${pulse.orgId} AND r.rule_id = ${pulse.rule.ruleId}`;
  if (mailbox === undefined) return;
  yield* notice(
    { orgId: pulse.orgId, ruleId: pulse.rule.ruleId, saidBy: mailbox.saidBy },
    `changed:${pulse.eventId}`,
    mailbox.label,
    checked.held === "condition_retired"
      ? "Uses a condition that isn't supported anymore, so it won't run. Edit or remove it."
      : "Was changed outside Avalon Flow, so it won't run. Remove it, then ask for it again.",
  );
});
