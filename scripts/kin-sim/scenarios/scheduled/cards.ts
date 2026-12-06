import {
  KinChat,
  KinChatStreamEvent,
  KinDeferralCard,
  KinLeadsListResult,
  KinMessage,
  KinReminderCard,
  KinWidget,
  kinDeferralWidgetId,
  kinReminderWidgetId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle, SimRule } from "../../types.ts";
import { fail, hang, moment, replace, roles, scene, tap, text } from "./shared.ts";

const stream = "kin.chat.subscribe";
const action = "kin.widgets.act";
const title = "Check the winter catalogue proofs";
const reminderTitle = "Bring the blue paper sample";
const at = "2026-12-06T17:00:00.000Z";
const createdAt = "2026-12-06T08:00:00.000Z";
const cardSelector = 'section[aria-label^="Scheduled: Check the winter catalogue proofs"]';
const reminderSelector = 'section[aria-label^="Reminder: Bring the blue paper sample"]';
const web = "chat:chief";
const phone = "Home → Chats → Chief of staff";
type Phase = "confirmed" | "heads_up" | "asked" | "started" | "closed";
type ReminderStatus = KinReminderCard["status"];
type Card = { phase: Phase } | { reminder: ReminderStatus };
type Outcome = "pending" | "sent" | "stale" | "error" | "holding";

const decodeLeads = Schema.decodeUnknownSync(KinLeadsListResult);
const decodeChat = Schema.decodeUnknownSync(KinChat);
const decodeDeferral = Schema.decodeUnknownSync(KinDeferralCard);
const decodeReminder = Schema.decodeUnknownSync(KinReminderCard);
const decodeWidget = Schema.decodeUnknownSync(KinWidget);
const decodeMessage = Schema.decodeUnknownSync(KinMessage);
const decodeEvent = Schema.decodeUnknownSync(KinChatStreamEvent);

export async function directStudioChat(sim: SimHandle, role: (typeof roles)[number]) {
  const directory = decodeLeads(await sim.rpc(role, "kin.leads.list"));
  const agentId = directory.teamAgentId;
  if (agentId == null) throw new Error("The lifecycle seed must have a team agent");
  return decodeChat(await sim.rpc(role, "kin.chats.createDirect", { agentId }));
}

export function makeCard(chat: Pick<KinChat, "orgId" | "chatId">, card: Card) {
  const itemId = "def-sim-paper";
  const isReminder = "reminder" in card;
  const widgetId = isReminder
    ? kinReminderWidgetId(chat.orgId, itemId, Date.parse(at))
    : kinDeferralWidgetId(chat.orgId, itemId);
  const visibleTitle = isReminder ? reminderTitle : title;
  const state = isReminder
    ? decodeReminder({
        itemId,
        title: visibleTitle,
        dueAt: at,
        status: card.reminder,
        theirs: true,
        ...(card.reminder === "snoozed" ? { snoozedUntil: "2026-12-06T18:00:00.000Z" } : {}),
      })
    : decodeDeferral({
        itemId,
        title: visibleTitle,
        dueAt: at,
        onDue: "start",
        text:
          card.phase === "asked"
            ? "The final sample is late. Start with the two proofs we have?"
            : card.phase === "started"
              ? "Asked Chief of staff to start it."
              : "",
        ...(card.phase === "confirmed" || card.phase === "closed"
          ? { actions: ["undo"] }
          : { phase: card.phase, actions: ["start_now", "monday", "cancel"] }),
        ...(card.phase === "closed" ? { closed: "cancelled" } : {}),
      });
  const message = decodeMessage({
    ...chat,
    messageId: widgetId,
    widgetId,
    seq: 1,
    author: { _tag: "system" },
    authorRole: "owner",
    kind: "system",
    body: visibleTitle,
    intent: null,
    mentions: [],
    replyTo: null,
    floorRunId: null,
    status: "posted",
    sentBy: null,
    createdAt,
    editedAt: null,
  });
  const widget = decodeWidget({
    ...chat,
    messageId: message.messageId,
    widgetId,
    widgetClass: "native",
    type: isReminder ? "reminder" : "deferral",
    revision: 1,
    state,
    source: null,
    feed: null,
    awaiting: [],
    pinnedAt: null,
    closedAt: !isReminder && card.phase === "closed" ? createdAt : null,
    updatedAt: createdAt,
  });
  const backlog = decodeEvent({
    _tag: "backlog",
    messages: [message],
    widgets: [widget],
    lastSeq: 1,
    lastChangeSeq: 1,
    readSeq: 1,
    drafts: [],
    presence: [],
  });
  return { message, widget, backlog };
}

async function stage(sim: SimHandle, card: Card, outcome?: Outcome) {
  const rules: SimRule[] = [];
  for (const role of roles) {
    const { orgId, chatId } = await directStudioChat(sim, role);
    const { message, widget, backlog } = makeCard({ orgId, chatId }, card);
    rules.push({
      ...replace(stream, [backlog], `scheduled-card-${role}`),
      match: { method: stream, payloadContains: { chatId } },
    });
    if (outcome === undefined) continue;
    const answer =
      outcome === "pending"
        ? hang(action)
        : outcome === "stale"
          ? fail(action, "widget_changed", "The reminder changed.")
          : outcome === "error"
            ? fail(action, "not_allowed", "This reminder is no longer yours.")
            : replace(action, { ...message, kind: "widget_action", seq: 2 });
    rules.push({
      ...answer,
      id: `scheduled-card-action-${role}`,
      match: { method: action, payloadContains: { widgetId: widget.widgetId } },
    });
  }
  await sim.setRules(rules);
}

const titles: Record<Phase, string> = {
  confirmed: "Deferral is confirmed and counting down",
  heads_up: "Deferral is about to start",
  asked: "Deferral asks whether to start, move or cancel",
  started: "Deferral is folded away after asking the agent to start",
  closed: "Cancelled deferral is folded away",
};

export function deferral(phase: Phase) {
  const settles: Record<Phase, string> = {
    confirmed: title,
    heads_up: title,
    asked: "The final sample is late. Start with the two proofs we have?",
    started: `Started · ${title} · Asked Chief of staff to start it.`,
    closed: `Cancelled · ${title}`,
  };
  const native = phase === "heads_up" ? "heads-up" : phase;
  const countdown = phase === "confirmed" || phase === "heads_up";
  return scene({
    id: `deferral-${phase.replace("_", "-")}`,
    title: titles[phase],
    covers: [
      "web.kin-chat.card.deferral.shown",
      `web.kin-chat.card.deferral.${phase}`,
      ...(countdown ? ["web.kin-chat.card.deferral.countdown"] : []),
      ...(phase === "confirmed" ? [] : [`phone.chat.card.deferral.${native}`]),
    ],
    setup: (sim) => stage(sim, { phase }),
    open: { web, phone },
    settle: text(settles[phase]),
    proof: {
      selector: cardSelector,
      ...(countdown ? { visible: [phase === "confirmed" ? "Due " : "Starting "] } : {}),
    },
  });
}

export function reminder(status: ReminderStatus) {
  const detail = { due: "Due ", snoozed: "Snoozed until ", done: "Done." }[status];
  return scene({
    id: `reminder-${status}`,
    title: `Reminder card ${status}`,
    covers: [],
    setup: (sim) => stage(sim, { reminder: status }),
    open: { web, phone },
    settle: text(reminderTitle),
    proof: {
      selector: reminderSelector,
      visible: [detail, ...(status === "done" ? [] : ["Snooze 10 min", "Snooze 1 hour", "Change"])],
      ...(status === "done" ? { hidden: ["Snooze 10 min", "Change"] } : {}),
    },
  });
}

export function cardAction(outcome: Outcome) {
  const verb = outcome === "sent" ? "Change this with your agent" : "Mark this reminder done";
  const notice = {
    pending: "",
    sent: "Sent. Your agent will ask what to change.",
    stale: "This card changed. Check it again.",
    error: "Avalon Flow didn't take that answer. Tell your agent in the chat instead.",
    holding: "Done.",
  }[outcome];
  const covers = {
    pending: ["phone.chat.card.deferral.pending-action"],
    sent: ["web.kin-chat.card.deferral.notice:sent", "phone.chat.card.deferral.notice-sent"],
    stale: ["web.kin-chat.card.deferral.notice:stale", "phone.chat.card.deferral.notice-stale"],
    error: ["web.kin-chat.card.deferral.notice:error", "phone.chat.card.deferral.notice-error"],
    holding: ["phone.chat.card.deferral.holding"],
  }[outcome];
  return scene({
    id: `reminder-action-${outcome}`,
    title: `Reminder action ${outcome}`,
    covers,
    setup: (sim) => stage(sim, { reminder: "due" }, outcome),
    open: {
      web,
      phone: `${phone} → ${outcome === "sent" ? "Change" : "Done"} on the reminder card`,
    },
    steps: [tap(verb)],
    settle: outcome === "pending" ? moment : text(notice),
    proof: {
      selector: outcome === "pending" ? `${reminderSelector} [aria-busy="true"]` : reminderSelector,
      ...(outcome === "pending" || outcome === "holding"
        ? { disabled: ["Mark this reminder done", "Snooze this reminder for 10 minutes"] }
        : {}),
    },
  });
}
