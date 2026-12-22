import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  type AvalonMessageRelay,
  AvalonMessageId,
  type AvalonOrgId,
  AvalonPersonId,
  STORED_ID,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { queuePersonPush } from "../push/personPost.ts";
import { holdLine } from "../triggers/quietHold.ts";
import * as Reach from "./Reach.ts";
import { cutText } from "../text.ts";
import type { RelayPlan } from "../widgets/cardPlans.ts";

/** A held relay's button and the line under it: what it does, and to whom. */
export const relayShown = (plan: RelayPlan) =>
  plan.send
    ? {
        button: `Send to ${plan.to.name}`,
        line:
          plan.checkIn === undefined
            ? `Send these words to ${plan.to.name}`
            : `Leave these words for ${plan.to.name}'s next check-in`,
      }
    : { button: "Don't send", line: `Don't send this to ${plan.to.name}` };

/** The turn's receipt for a held relay; a Send tap moves it `tapped`, then `sent` with its words. */
const receiptKey = (plan: RelayPlan) => `relay:card:${plan.messageId}`;

/** Whether nobody answered this relay yet: no tap has claimed it. */
export const relayWaits = Effect.fn("AvalonRelayCard.waits")(function* (
  orgId: AvalonOrgId,
  plan: RelayPlan,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_lead_tool_calls WHERE org_id = ${orgId}
    AND wakeup_id = ${plan.wakeupId} AND call_key = ${receiptKey(plan)}`;
  return rows.length === 0;
});

/** In the tap's transaction: claims the relay once, so it is sent at most once after the commit. */
export const claimRelay = Effect.fn("AvalonRelayCard.claim")(function* (
  orgId: AvalonOrgId,
  plan: RelayPlan,
) {
  const sql = yield* SqlClient.SqlClient;
  const claimed = yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key,
      request_hash)
    VALUES (${orgId}, ${plan.wakeupId}, ${receiptKey(plan)}, ${plan.send ? "tapped" : "declined"})
    ON CONFLICT DO NOTHING RETURNING call_key`;
  return claimed.length > 0;
});

/** Why the words may not go to `to` now, or undefined: checked at the tap. */
export const relayBlocked = Effect.fn("AvalonRelayCard.blocked")(function* (
  orgId: AvalonOrgId,
  plan: RelayPlan,
) {
  const reach = yield* Reach.mayReach(
    orgId,
    Reach.person(AvalonPersonId.make(plan.to.personId)),
    Reach.agent(AvalonAgentId.make(plan.agentId)),
  );
  if (reach === "removed") return `${plan.to.name} is no longer on the team`;
  if (reach !== "allowed") return `${plan.to.name} can't be reached from this agent now`;
  return undefined;
});

/** `avalon_relay`'s note while its words wait on the asking person's card. */
export const RELAY_WAITING = (name: string, files: boolean) =>
  `Nothing was sent yet: this turn read outside text, so the words wait on a card for the person you're acting for, and go to ${name} only on their tap.${files ? " Files don't go from that card; they can share them from Files." : ""} Don't send it another way. Say in one sentence that it waits for their tap.`;

type Lead = { readonly orgId: AvalonOrgId; readonly agentId: string; readonly wakeupId: string };

/** The relay on a card for whoever the turn acted for: its exact words and who they go to. */
export const holdRelay = Effect.fn("AvalonRelayCard.hold")(function* (
  lead: Lead,
  input: Omit<RelayPlan, "kind" | "send" | "agentId" | "wakeupId">,
) {
  const plans = [true, false].map((send): RelayPlan => ({
    kind: "relay_send",
    send,
    agentId: lead.agentId,
    wakeupId: lead.wakeupId,
    ...input,
  }));
  const where =
    input.checkIn === undefined
      ? `Goes to ${input.to.name} in their chat with this agent`
      : `Waits for ${input.to.name}'s next check-in (${input.checkIn.when})`;
  const parts = [
    `${where}${input.relay.personName === undefined ? "" : `, shown as sent by ${input.relay.personName}`}. It was written after reading ${input.relay.afterReading ?? "text from outside"}, so it waits for you.`,
    input.body,
  ];
  const labels = plans.map((plan) => relayShown(plan).button);
  const chat = yield* Effect.serviceOption(AvalonChatService);
  if (Option.isNone(chat))
    return yield* new AvalonChatError({
      reason: "unavailable",
      message: "Avalon Flow couldn't show the message for a tap. Nothing was sent.",
    });
  yield* chat.value.openHostAsk({
    source: "host",
    orgId: lead.orgId,
    agentId: AvalonAgentId.make(lead.agentId),
    to: input.asker === null ? { level: "owner" } : AvalonPersonId.make(input.asker),
    about: [input.messageId],
    clientId: `${STORED_ID.relayCard}${input.messageId}`,
    render: () => ({
      question: cutText(`Send this to ${input.to.name}?`, 240),
      detail: parts.join("\n\n"),
      // Shown whole as plain text: who it goes to, then the words that would go.
      blocks: {
        v: 1,
        show: parts.map((text) => ({
          type: "text" as const,
          text,
          fallback: cutText(text, 600),
        })),
        ask: [],
        buttons: labels.map((label, i) => ({
          id: `option-${i + 1}`,
          label,
          does: "answer" as const,
        })),
      },
      options: labels.map((label) => ({ label, kind: undefined })),
      plans: plans.map((plan) => ({
        plan,
        label: relayShown(plan).button,
        line: relayShown(plan).line,
      })),
    }),
  });
});

/**
 * In a Send tap's transaction: posts the words once, as the agent's own message in their chat.
 * `sent` commits with the words, so a failure leaves the relay `tapped`, never sent with nothing.
 */
export const sendHeldRelay = (orgId: AvalonOrgId, plan: RelayPlan) =>
  SqlClient.SqlClient.pipe(Effect.flatMap((sql) => sql.withTransaction(send(orgId, plan))));

const send = Effect.fn("AvalonRelayCard.send")(function* (orgId: AvalonOrgId, plan: RelayPlan) {
  if (!plan.send) return;
  const sql = yield* SqlClient.SqlClient;
  const moved = yield* sql`UPDATE avalon_lead_tool_calls SET request_hash = 'sent'
    WHERE org_id = ${orgId} AND wakeup_id = ${plan.wakeupId} AND call_key = ${receiptKey(plan)}
      AND request_hash = 'tapped' RETURNING call_key`;
  if (moved.length === 0) return;
  const chat = yield* AvalonChatService;
  const relay: AvalonMessageRelay = {
    kind: "sent_by",
    agentId: AvalonAgentId.make(plan.agentId),
    ...(plan.relay.personId === undefined
      ? {}
      : { personId: AvalonPersonId.make(plan.relay.personId) }),
    ...(plan.relay.personName === undefined ? {} : { personName: plan.relay.personName }),
    ...(plan.relay.afterReading === undefined ? {} : { afterReading: plan.relay.afterReading }),
  };
  if (plan.checkIn !== undefined) {
    yield* holdLine({
      orgId,
      chatId: AvalonChatId.make(plan.chatId),
      personId: AvalonPersonId.make(plan.to.personId),
      key: plan.messageId,
      body: plan.body,
      audience: "chat",
      at: plan.checkIn.at,
      deferred: "check_in",
      wakeupId: plan.wakeupId,
      agentId: AvalonAgentId.make(plan.agentId),
      relay,
      ...(plan.waits === true ? { waits: true as const } : {}),
    });
    return;
  }
  // As a relay held through quiet hours arrives: the agent's message, its pictures decided by
  // the turn that wrote it.
  const sent = yield* chat.notice({
    orgId,
    chatId: AvalonChatId.make(plan.chatId),
    audience: "chat",
    messageId: AvalonMessageId.make(plan.messageId),
    body: plan.body,
    from: AvalonAgentId.make(plan.agentId),
    relay,
    composedIn: { agentId: AvalonAgentId.make(plan.agentId), wakeupId: plan.wakeupId },
    ...(plan.waits === true ? { waitingFor: AvalonPersonId.make(plan.to.personId) } : {}),
  });
  const sender = plan.relay.personId ?? plan.asker;
  if (sender !== null && sender !== plan.to.personId)
    yield* queuePersonPush(
      {
        orgId,
        personId: AvalonPersonId.make(plan.to.personId),
        chatId: AvalonChatId.make(plan.chatId),
        senderId: AvalonPersonId.make(sender),
        messageId: sent.message.messageId,
        ...(plan.sourceChatId === undefined
          ? {}
          : { sourceChatId: AvalonChatId.make(plan.sourceChatId) }),
      },
      chat,
    );
});
