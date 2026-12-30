import {
  AvalonAgentId,
  type AvalonAskId,
  AvalonChatError,
  AvalonChatId,
  type AvalonMessageRelay,
  AvalonMessageId,
  type AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { queuePersonPush } from "../push/personPost.ts";
import { holdLine } from "../triggers/quietHold.ts";
import * as Reach from "./Reach.ts";
import { cutText } from "../text.ts";
import { plansOf, type RelayPlan } from "../widgets/cardPlans.ts";
import { yesNo } from "../widgets/choiceCard.ts";

/** Every message on this card, each as a plan of its own. */
const eachOf = (plan: RelayPlan): ReadonlyArray<RelayPlan> => {
  const { also, ...first } = plan;
  const { waits: _waits, checkIn: _checkIn, ...shared } = first;
  return [first, ...(also ?? []).map((one) => ({ ...shared, ...one }))];
};

/** A held relay's buttons. The card asks "Send this to Rhea?", so no line repeats it under them. */
export const relayShown = (plan: RelayPlan) => ({
  button: plan.send ? (plan.also === undefined ? "Send" : "Send all") : "Don't send",
  line: "",
});

/** What a tap on it did, for its receipt. */
export const relayDone = (plan: RelayPlan) => {
  const each = eachOf(plan);
  if (!plan.send) return { title: "Not sent", text: `Nothing was sent to ${namesOf(each)}.` };
  const [now, later] = [false, true].map((waits) =>
    each.filter((one) => (one.checkIn !== undefined) === waits),
  ) as [Array<RelayPlan>, Array<RelayPlan>];
  const left = later.map((one) => `Left for ${one.to.name}'s next check-in.`);
  return now.length === 0
    ? { title: "Left for check-in", text: left.join(" ") }
    : { title: "Sent", text: [`Sent to ${namesOf(now)}.`, ...left].join(" ") };
};
const namesOf = (each: ReadonlyArray<RelayPlan>) => {
  const names = each.map((one) => one.to.name);
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
};

/** The turn's receipt for a held relay; a Send tap moves it `tapped`, then `sent` with its words. */
const receiptKey = (plan: RelayPlan) => `relay:card:${plan.messageId}`;

/** Whether nobody answered any message on this card yet: no tap has claimed one. */
export const relayWaits = Effect.fn("AvalonRelayCard.waits")(function* (
  orgId: AvalonOrgId,
  plan: RelayPlan,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_lead_tool_calls WHERE org_id = ${orgId}
    AND wakeup_id = ${plan.wakeupId} AND call_key IN ${sql.in(eachOf(plan).map(receiptKey))}`;
  return rows.length === 0;
});

/** In the tap's transaction: claims the relay once, so it is sent at most once after the commit. */
export const claimRelay = Effect.fn("AvalonRelayCard.claim")(function* (
  orgId: AvalonOrgId,
  plan: RelayPlan,
) {
  // All of its messages or none: a card never says it sent one that another tap answered.
  if (!(yield* relayWaits(orgId, plan))) return false;
  const sql = yield* SqlClient.SqlClient;
  for (const one of eachOf(plan))
    yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
      VALUES (${orgId}, ${one.wakeupId}, ${receiptKey(one)}, ${one.send ? "tapped" : "declined"})`;
  return true;
});

/** Why the words may not go to `to` now, or undefined: checked at the tap. */
export const relayBlocked = Effect.fn("AvalonRelayCard.blocked")(function* (
  orgId: AvalonOrgId,
  plan: RelayPlan,
) {
  for (const one of eachOf(plan)) {
    const why = yield* blocked(orgId, one);
    if (why !== undefined) return why;
  }
  return undefined;
});
const blocked = Effect.fnUntraced(function* (orgId: AvalonOrgId, plan: RelayPlan) {
  const reach = yield* Reach.mayReach(
    orgId,
    Reach.person(AvalonPersonId.make(plan.to.personId)),
    Reach.agent(AvalonAgentId.make(plan.agentId)),
  );
  if (reach === "removed") return `${plan.to.name} is no longer on the team`;
  if (reach !== "allowed") return `${plan.to.name} can't be reached from this agent now`;
  return undefined;
});

/** Starts the key of a held relay's card: `AvalonAsks` lets the agent that wrote the words take it back. */
export const RELAY_CARD = STORED_ID.relayCard;

const relayQuestion = (each: ReadonlyArray<{ readonly to: { readonly name: string } }>) =>
  each.length === 1
    ? cutText(`Send this to ${each[0]!.to.name}?`, 240)
    : `Send these ${each.length} messages?`;
/** Past this many a card is long to read whole, so the next message starts another. */
const ON_ONE_CARD = 10;

/** `avalon_relay`'s note while its words wait on the asking person's card. */
export const RELAY_WAITING = (name: string, files: boolean, question: string) =>
  `Nothing was sent yet: the words wait on a card for the person you're acting for, and go to ${name} only on their tap.${files ? " Files don't go from that card; they can share them from Files." : ""} Don't send it another way. Say in one sentence that it waits for their tap. To take it back: avalon_ask close "${question}".`;

type Lead = { readonly orgId: AvalonOrgId; readonly agentId: string; readonly wakeupId: string };

/** The same turn's cards for the same person, still waiting: one ask to tell five people is one tap. */
const openCards = Effect.fn("AvalonRelayCard.open")(function* (lead: Lead, asker: string | null) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ askId: AvalonAskId; widgetId: string; revision: number }>`
    SELECT a.ask_id AS "askId", w.widget_id AS "widgetId", w.revision FROM avalon_card_plans p
    JOIN avalon_widgets w ON w.org_id = p.org_id AND w.widget_id = p.widget_id
    JOIN avalon_asks a ON a.org_id = p.org_id AND a.widget_id = p.widget_id
    WHERE p.org_id = ${lead.orgId} AND a.ending IS NULL AND w.closed_at IS NULL
      AND p.option_id = 'option-1' AND json_extract(p.plan_json, '$.kind') = 'relay_send'
      AND json_extract(p.plan_json, '$.wakeupId') = ${lead.wakeupId}
      AND json_extract(p.plan_json, '$.asker') IS ${asker}
    ORDER BY a.serial DESC`;
  return yield* Effect.forEach(rows, (open) =>
    Effect.map(plansOf(lead.orgId, open.widgetId), (plans) => {
      const plan = plans.get("option-1");
      return plan?.kind === "relay_send" ? [{ ...open, plan, each: eachOf(plan) }] : [];
    }),
  ).pipe(Effect.map((cards) => cards.flat()));
});

/**
 * The relay on a card for whoever the turn acted for: who it goes to, and its exact words. Another
 * of the same turn's joins it. Returns what the card asks.
 */
export const holdRelay = (lead: Lead, input: HeldInput) =>
  SqlClient.SqlClient.pipe(Effect.flatMap((sql) => sql.withTransaction(hold(lead, input))));
type HeldInput = Omit<RelayPlan, "kind" | "send" | "agentId" | "wakeupId" | "also">;
const hold = Effect.fn("AvalonRelayCard.hold")(function* (lead: Lead, input: HeldInput) {
  const chat = yield* Effect.serviceOption(AvalonChatService);
  if (Option.isNone(chat))
    return yield* new AvalonChatError({
      reason: "unavailable",
      message: "Avalon Flow couldn't show the message for a tap. Nothing was sent.",
    });
  const mine = {
    kind: "relay_send" as const,
    agentId: lead.agentId,
    wakeupId: lead.wakeupId,
    ...input,
  };
  if (!(yield* relayWaits(lead.orgId, { ...mine, send: true })))
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: `Your message for ${input.to.name} was already answered on its card, so this one was not put up. Say it in your reply.`,
    });
  const cards = yield* openCards(lead, input.asker);
  // One message a person in a turn: other words for someone take the place of the first.
  const theirs = cards.find((card) => card.each.some((one) => one.messageId === input.messageId));
  const open = theirs ?? cards.find((card) => card.each.length < ON_ONE_CARD);
  const at = open?.each.findIndex((one) => one.messageId === input.messageId) ?? -1;
  if (open?.each[at]?.body === input.body) return relayQuestion(open.each);
  const { to, chatId, messageId, body, relay, waits, checkIn } = input;
  const added = {
    to,
    chatId,
    messageId,
    body,
    relay,
    ...(waits === undefined ? {} : { waits }),
    ...(checkIn === undefined ? {} : { checkIn }),
  };
  const also = open?.plan.also ?? [];
  const plans = [true, false].map((send): RelayPlan =>
    open === undefined
      ? { ...mine, send }
      : at === 0
        ? { ...mine, send, ...(also.length === 0 ? {} : { also }) }
        : { ...open.plan, send, also: at < 0 ? [...also, added] : also.with(at - 1, added) },
  );
  const each = eachOf(plans[0]!);
  const question = relayQuestion(each);
  const parts = each.flatMap((one) => {
    const later =
      one.checkIn === undefined
        ? []
        : [`It reaches them at their next check-in (${one.checkIn.when}).`];
    return each.length === 1
      ? [one.body, ...later]
      : [[`To ${one.to.name}:`, one.body, ...later].join("\n")];
  });
  const shown = plans.map((plan) => ({ plan, ...relayShown(plan) }));
  const render = () => ({
    question,
    detail: parts.join("\n\n"),
    // Shown whole, as plain text.
    blocks: {
      v: 1 as const,
      show: parts.map((text) => ({
        type: "text" as const,
        text,
        fallback: cutText(text, 600),
      })),
      ask: [],
      buttons: shown.map(({ button }, i) => ({
        id: `option-${i + 1}`,
        label: button,
        does: "answer" as const,
      })),
    },
    options: yesNo(shown.map(({ button }) => ({ label: button }))),
    plans: shown.map(({ plan, button, line }) => ({ plan, label: button, line })),
  });
  if (open !== undefined)
    yield* chat.value.reviseHostAsk({
      orgId: lead.orgId,
      askId: open.askId,
      expectedRevision: open.revision,
      render,
    });
  else
    yield* chat.value.openHostAsk({
      source: "host",
      orgId: lead.orgId,
      agentId: AvalonAgentId.make(lead.agentId),
      to: input.asker === null ? { level: "owner" } : AvalonPersonId.make(input.asker),
      about: [input.messageId],
      clientId: `${RELAY_CARD}${input.messageId}`,
      render,
    });
  return question;
});

/**
 * In a Send tap's transaction: posts the words once, as the agent's own message in their chat.
 * `sent` commits with the words, so a failure leaves the relay `tapped`, never sent with nothing.
 */
export const sendHeldRelay = (orgId: AvalonOrgId, plan: RelayPlan) =>
  SqlClient.SqlClient.pipe(
    Effect.flatMap((sql) =>
      sql.withTransaction(
        Effect.forEach(eachOf(plan), (one) => send(orgId, one), { discard: true }),
      ),
    ),
  );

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
