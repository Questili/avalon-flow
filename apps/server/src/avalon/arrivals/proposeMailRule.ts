import {
  AVALON_CHOICE_CARD_TTL_MS,
  type AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  type AvalonOrgId,
  AvalonPersonId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import {
  AvalonMailRuleCardState,
  AvalonMailRuleCreateInput,
  AvalonMailRuleMatch,
  AvalonMailRuleOfferedMatch,
} from "@t3tools/contracts/avalonMailRules";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { typedSql } from "../chat/keySent.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import {
  aborted,
  effectiveAudience,
  peopleBehind,
  SHARED_THREAD_PREFIX,
  turnChat,
} from "../lead/Audience.ts";
import { agentsNamed, describeAgents } from "../lead/Handoff.ts";
import type { resolveLead } from "../lead/LeadMemory.ts";
import { sealPlans, type MailRulePlan } from "../widgets/cardPlans.ts";
import { ruleSetter } from "./ruleAccess.ts";
import {
  checkMailRuleMaker,
  companyMailRuleMailbox,
  mailRuleReadersOnly,
  mailRuleDirectLead,
  mailRuleFilterKey,
  prepareMailRule,
} from "./ruleDraft.ts";
import { mailRuleFilter } from "./ruleMatch.ts";
import { agentWorkLimits } from "../agentWorkLimits.ts";
import { resolveConnection } from "../connections/ConnectionRows.ts";

export const MailRuleProposal = Schema.Struct({
  sourceEventId: Schema.NonEmptyString.check(Schema.isMaxLength(160)),
  connectionId: AvalonMailRuleCreateInput.fields.connectionId.pipe(
    Schema.annotateEncoded({
      description: "The mailbox, by its label or id.",
    }),
  ),
  agentId: Schema.optional(
    AvalonMailRuleCreateInput.fields.agentId.pipe(
      Schema.annotateEncoded({
        description: "Leave out: the rule runs on you.",
      }),
    ),
  ),
  match: AvalonMailRuleOfferedMatch,
  what: AvalonMailRuleCreateInput.fields.what,
  monthlyCap: AvalonMailRuleCreateInput.fields.monthlyCap,
});
export const MailRuleProposalResult = Schema.Struct({ widgetId: AvalonWidgetId });
const decodeMatch = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonMailRuleMatch));

const notTypedThisTurn = new AvalonChatError({
  reason: "not_allowed",
  message:
    "A mail rule can only be proposed from a message typed in this turn, so nothing was proposed.",
});
const cannotRead = new AvalonChatError({
  reason: "not_allowed",
  message:
    "The person asking can't read this mailbox, so nothing was proposed. A mail rule goes only on a company mailbox its asker can read.",
});
const directChatOnly = new AvalonChatError({
  reason: "not_allowed",
  message:
    "Mail rules can only be proposed in a direct chat with this lead, so nothing was proposed.",
});

const alone = Effect.fn("AvalonMailRules.proposalAlone")(function* (
  turn: Effect.Success<ReturnType<typeof resolveLead>>,
  personId: AvalonPersonId,
) {
  const behind = yield* peopleBehind(turn);
  return (
    behind !== undefined &&
    [...behind.readers, ...behind.askers].every((person) => person === personId)
  );
});

const sourceOf = Effect.fn("AvalonMailRules.proposalSource")(function* (
  turn: Effect.Success<ReturnType<typeof resolveLead>>,
  sourceEventId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [source] = yield* sql<{ personId: AvalonPersonId; chatId: AvalonChatId }>`
    SELECT m.author_person_id AS "personId", m.chat_id AS "chatId"
    FROM avalon_events e
    JOIN avalon_wakeups w ON w.org_id = e.org_id AND w.wakeup_id = e.wakeup_id
      AND w.agent_id = e.agent_id AND w.thread_id = ${turn.threadId} AND w.status = 'running'
    JOIN avalon_messages m ON m.org_id = e.org_id AND m.chat_id = json_extract(e.json, '$.chatId')
      AND m.message_id = json_extract(e.json, '$.messageId')
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId} AND e.wakeup_id = ${turn.wakeupId}
      AND e.event_id = ${sourceEventId} AND e.tag = 'chat.message' AND e.state = 'claimed'
      AND json_extract(e.json, '$.origin') IS NULL
      AND json_extract(e.json, '$.provenance._tag') = 'human'
      AND json_extract(e.json, '$.provenance.personId') = m.author_person_id
      AND ${sql.literal(typedSql("m"))} AND m.kind = 'text' AND m.status = 'posted'`;
  if (source === undefined || (yield* turnChat(turn))?.chatId !== source.chatId)
    return yield* notTypedThisTurn;
  const asker = yield* ruleSetter(turn.orgId, source.personId);
  if (asker === undefined) return yield* mailRuleReadersOnly;
  yield* mailRuleDirectLead(turn.orgId, source.personId, turn.agentId, source.chatId).pipe(
    Effect.catchTags({ AvalonChatError: () => directChatOnly }),
  );
  if (yield* aborted(turn)) return yield* directChatOnly;
  // A teammate's own direct chat is always a shared turn: there, no one else may be behind it.
  const theirs = asker.owner
    ? !turn.threadId.startsWith(SHARED_THREAD_PREFIX) &&
      (yield* effectiveAudience(turn)) === "owner_only"
    : yield* alone(turn, source.personId);
  if (!theirs) return yield* directChatOnly;
  return { _tag: "person" as const, orgId: turn.orgId, personId: source.personId };
});

/** The lead a proposal names, by id or as avalon_hand_off takes one: by name, else by domain. */
const namedLead = Effect.fn("AvalonMailRules.proposalLead")(function* (
  orgId: AvalonOrgId,
  named: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const leads = yield* sql<{ agentId: AvalonAgentId; name: string; domain: string }>`
    SELECT l.agent_id AS "agentId", l.name, l.domain FROM avalon_leads l
    JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
    WHERE l.org_id = ${orgId} AND a.role = 'lead' AND a.retired_at IS NULL
    ORDER BY a.created_at, l.agent_id`;
  const byId = leads.find((lead) => lead.agentId === named);
  if (byId !== undefined) return byId.agentId;
  const matches = agentsNamed(leads, named);
  if (matches.length === 1) return matches[0]!.agentId;
  return yield* new AvalonChatError(
    matches.length === 0
      ? {
          reason: "not_found",
          message: `agentId names no active lead, so nothing was proposed. Leave agentId out for a rule that runs on you, or give one of these leads by name or domain: ${describeAgents(leads)}.`,
        }
      : {
          reason: "invalid_state",
          message: `agentId fits more than one lead, so nothing was proposed. Give one of these by a name or domain only it has: ${describeAgents(matches)}.`,
        },
  );
});

export const proposeMailRule = Effect.fn("AvalonMailRules.propose")(function* (
  turn: Effect.Success<ReturnType<typeof resolveLead>>,
  proposal: typeof MailRuleProposal.Type,
) {
  const sql = yield* SqlClient.SqlClient;
  const chat = yield* AvalonChatService;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const { orgId } = turn;
      const person = yield* sourceOf(turn, proposal.sourceEventId);
      // A lead knows a mailbox by the label its turn shows, and never sees an agent id.
      const named = yield* resolveConnection(orgId, proposal.connectionId);
      const input = {
        ...proposal,
        connectionId: named._tag === "found" ? named.row.connectionId : proposal.connectionId,
        agentId:
          proposal.agentId === undefined ? turn.agentId : yield* namedLead(orgId, proposal.agentId),
      };
      const { contentSha256, monthlyCap } = yield* prepareMailRule(input);
      const mailbox = yield* companyMailRuleMailbox(orgId, input.connectionId);
      yield* checkMailRuleMaker(orgId, person.personId, input.connectionId).pipe(
        Effect.catchTags({ AvalonChatError: () => cannotRead }),
      );
      const now = yield* Clock.currentTimeMillis;
      const [open] = yield* sql<{ widgetId: AvalonWidgetId }>`
      SELECT w.widget_id AS "widgetId" FROM avalon_widgets w
      JOIN avalon_card_plans p ON p.org_id = w.org_id AND p.widget_id = w.widget_id
        AND p.chat_id = w.chat_id AND p.option_id = 'turn_on'
      WHERE w.org_id = ${orgId} AND w.type = 'mail_rule'
        AND w.closed_at IS NULL AND json_extract(p.plan_json, '$.kind') = 'mail_rule'
        AND json_extract(p.plan_json, '$.personId') = ${person.personId}
        AND json_extract(p.plan_json, '$.shown.contentSha256') = ${contentSha256}
        AND json_extract(p.plan_json, '$.shown.lead.agentId') = ${input.agentId}
        AND json_extract(p.plan_json, '$.shown.monthlyCap') = ${monthlyCap}
        AND json_extract(p.plan_json, '$.shown.mailbox.connectionId') = ${input.connectionId}
        AND json_extract(p.plan_json, '$.shown.expiresAt') > ${now}
      LIMIT 1`;
      if (open !== undefined) return open;
      const filters = mailRuleFilterKey(input.match);
      const older = yield* sql<{ widgetId: AvalonWidgetId; matchJson: string }>`
      SELECT w.widget_id AS "widgetId", json_extract(w.state_json, '$.match') AS "matchJson"
      FROM avalon_widgets w
      JOIN avalon_card_plans p ON p.org_id = w.org_id AND p.widget_id = w.widget_id
        AND p.chat_id = w.chat_id AND p.option_id = 'turn_on'
      WHERE w.org_id = ${orgId} AND w.type = 'mail_rule' AND w.closed_at IS NULL
        AND json_extract(p.plan_json, '$.kind') = 'mail_rule'
        AND json_extract(p.plan_json, '$.personId') = ${person.personId}
        AND json_extract(p.plan_json, '$.shown.mailbox.connectionId') = ${input.connectionId}`;
      const replaces = older.flatMap(({ widgetId, matchJson }) => {
        const shown = Option.getOrUndefined(decodeMatch(matchJson));
        return shown !== undefined && mailRuleFilterKey(shown) === filters ? [widgetId] : [];
      });
      const { chatId } = yield* chat.createDirect(person, { orgId, agentId: input.agentId });
      const destination = yield* mailRuleDirectLead(orgId, person.personId, input.agentId, chatId);
      const shown = {
        mailbox: { connectionId: input.connectionId, label: mailbox.label },
        lead: { agentId: input.agentId, name: destination.name },
        contentSha256,
        monthlyCap,
        expiresAt: now + AVALON_CHOICE_CARD_TTL_MS,
      };
      const state: AvalonMailRuleCardState = {
        ...shown,
        match: input.match,
        fromAscii: input.match.from.flatMap((sender) => mailRuleFilter(sender).spelling ?? []),
        what: input.what,
        ...((yield* agentWorkLimits) ? {} : { limitsOn: false }),
        decision: { status: "proposed" },
      };
      const card = yield* chat.showMailRule(
        {
          _tag: "agent",
          hostPosted: true,
          orgId,
          agentId: input.agentId,
          ownerPersonId: AvalonPersonId.make(destination.ownerPersonId),
          threadId: ThreadId.make(destination.threadId),
        },
        { chatId, state, replaces },
      );
      const plan: MailRulePlan = { kind: "mail_rule", personId: person.personId, shown };
      yield* sealPlans({
        orgId,
        chatId,
        widgetId: card.widgetId,
        plans: [{ optionId: "turn_on", plan }],
        now,
      });
      return { widgetId: card.widgetId };
    }),
  );
});
