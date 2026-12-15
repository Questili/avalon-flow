import {
  KinAgentId,
  KinChatError,
  KinChatId,
  KinPersonId,
  KinWakeupId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { AgentIdentity } from "../chat/KinIdentity.ts";
import { KinChatService } from "../chat/KinChatServiceKey.ts";
import { othersIn } from "../connections/privateReach.ts";
import { privateTo } from "../connections/privateTurn.ts";
import { shortHash } from "../shortHash.ts";
import { capText } from "../text.ts";
import type { ActionTap } from "../widgets/cardActions.ts";
import { sealPlans, type PrivateSharePlan } from "../widgets/cardPlans.ts";
import { outsideStamp, renderSource } from "./OutsideContent.ts";
import * as Reach from "./Reach.ts";

/*
 * A turn private to one person (it read their own mailbox) never puts its words in front of
 * anyone else on its own: what it would pass on waits, word for word and with where it goes, on
 * one Send card in that person's own chat with the agent, and only their tap sends it.
 */

type Turn = Omit<AgentIdentity, "wakeupId"> & { readonly wakeupId: string };
export type ShareTo =
  | { readonly personId: KinPersonId; readonly name: string }
  | { readonly chatId: KinChatId };

export const privateShareShown = (plan: Pick<PrivateSharePlan, "kind" | "toName">) =>
  plan.kind === "private_send"
    ? {
        label: capText(`Send to ${plan.toName}`, 80),
        line: `These exact words go to ${plan.toName}`,
      }
    : { label: "Don't send", line: "Nothing goes; it stays here with you" };

/**
 * The Send card for words a private turn would pass on, or undefined when they reach nobody but
 * its person (or the turn isn't private). The card is that person's, in their own chat.
 */
export const holdPrivateShare = Effect.fn("KinPrivateShare.hold")(function* (
  ctx: Turn,
  to: ShareTo,
  text: string,
) {
  const personId = yield* privateTo(ctx);
  if (personId === null) return undefined;
  const sql = yield* SqlClient.SqlClient;
  if ("personId" in to) {
    if (to.personId === personId) return undefined;
  } else if ((yield* othersIn(ctx.orgId, to.chatId, personId)).length === 0) return undefined;
  const chat = yield* KinChatService;
  const [names] = yield* sql<{ person: string; agent: string }>`SELECT p.display_name AS person,
      l.name AS agent FROM kin_people p JOIN kin_leads l ON l.org_id = p.org_id
    WHERE p.org_id = ${ctx.orgId} AND p.person_id = ${personId} AND l.agent_id = ${ctx.agentId}`;
  const [titled] =
    "chatId" in to
      ? yield* sql<{ title: string | null }>`SELECT title FROM kin_chats
          WHERE org_id = ${ctx.orgId} AND chat_id = ${to.chatId}`
      : [];
  const toName = "personId" in to ? to.name : (titled?.title ?? "that chat");
  const person = names?.person ?? "them";
  const read = yield* outsideStamp(ctx);
  const own = yield* chat.createDirect(
    { _tag: "person", orgId: ctx.orgId, personId: KinPersonId.make(personId) },
    { orgId: ctx.orgId, agentId: ctx.agentId },
  );
  const plans = (["private_send", "private_keep"] as const).map((kind) => ({
    kind,
    personId,
    agentId: ctx.agentId,
    agentName: names?.agent ?? "this agent",
    toName,
    ...("personId" in to ? { toPersonId: to.personId } : { chatId: to.chatId }),
    text,
    ...(read === undefined ? {} : { afterReading: renderSource(read, false) }),
  }));
  const actions = plans.map(privateShareShown);
  const card = yield* chat.ask(
    { ...ctx, wakeupId: KinWakeupId.make(ctx.wakeupId), hostPosted: true },
    {
      chatId: own.chatId,
      clientMessageId: `kin-private-share:${ctx.wakeupId}:${shortHash(`${toName}\n${text}`, 16)}`,
      question: capText(`Send this to ${toName}? It comes from your own mailbox.`, 200),
      detail: text,
      options: actions.map(({ label }) => ({ label })),
      actions,
      untilAnswered: true,
      forChat: true,
    },
  );
  yield* sealPlans({
    orgId: ctx.orgId,
    chatId: own.chatId,
    widgetId: card.widgetId,
    plans: plans.map((plan, i) => ({ optionId: `option-${i + 1}`, plan })),
    now: yield* Clock.currentTimeMillis,
  });
  return {
    card,
    note: `Not sent yet: this turn read ${person}'s own mailbox, so these exact words wait on a Send card for ${person} in their chat with you, and go to ${toName} only when ${person} taps it. Tell ${person} so in one line; never say it was sent.`,
  };
});

const notSent = (text: string) => ({ title: "Not sent", text });

/** The person's tap on their Send card, in the tap's transaction: only theirs sends it. */
export const runPrivateShare = Effect.fn("KinPrivateShare.run")(function* (
  tap: ActionTap,
  plan: PrivateSharePlan,
) {
  if (tap.personId !== plan.personId)
    return yield* new KinChatError({
      reason: "not_allowed",
      message: "Only the person whose mailbox this came from can answer this.",
    });
  if (plan.kind === "private_keep") return notSent(`Nothing went to ${plan.toName}.`);
  const sql = yield* SqlClient.SqlClient;
  const chat = yield* KinChatService;
  const orgId = tap.orgId;
  const agentId = KinAgentId.make(plan.agentId);
  const personId = KinPersonId.make(plan.personId);
  const [lead] = yield* sql<{ owner: KinPersonId; threadId: ThreadId; person: string }>`SELECT
      a.owner_person_id AS owner, l.thread_id AS "threadId", p.display_name AS person
    FROM kin_leads l JOIN kin_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
    JOIN kin_people p ON p.org_id = l.org_id AND p.person_id = ${personId}
    WHERE l.org_id = ${orgId} AND l.agent_id = ${agentId} AND a.retired_at IS NULL`;
  if (lead === undefined) return notSent(`${plan.agentName} is no longer here, so nothing went.`);
  let chatId: KinChatId;
  if (plan.toPersonId !== undefined) {
    const toPersonId = KinPersonId.make(plan.toPersonId);
    const reach = yield* Reach.mayReach(orgId, Reach.person(toPersonId), Reach.agent(agentId));
    const pair = yield* Reach.mayReach(orgId, Reach.person(personId), Reach.person(toPersonId));
    if (reach !== "allowed" || (pair !== "allowed" && pair !== "self"))
      return notSent(`${plan.toName} can't be reached from here now, so nothing went.`);
    chatId = KinChatId.make(
      (yield* chat.createDirect(
        { _tag: "person", orgId, personId: toPersonId },
        { orgId, agentId },
      )).chatId,
    );
  } else if (plan.chatId !== undefined) {
    // The person must still read the chat their words go to.
    const [member] = yield* sql`SELECT 1 FROM kin_chat_members WHERE org_id = ${orgId}
      AND chat_id = ${plan.chatId} AND principal_kind = 'person' AND person_id = ${personId}
      AND left_at IS NULL`;
    if (member === undefined)
      return notSent(`You're no longer in ${plan.toName}, so nothing went.`);
    chatId = KinChatId.make(plan.chatId);
  } else return notSent("Nothing went.");
  yield* chat.send(
    {
      _tag: "agent",
      hostPosted: true,
      orgId,
      agentId,
      ownerPersonId: lead.owner,
      threadId: lead.threadId,
    },
    {
      chatId,
      clientMessageId: `kin-private-share:${tap.widget.widgetId}`,
      body: plan.text,
      intent: "answer",
      forChat: true,
      relay: {
        kind: "sent_by",
        agentId,
        personId,
        personName: capText(lead.person, 80),
        ...(plan.afterReading === undefined ? {} : { afterReading: plan.afterReading }),
      },
    },
  );
  return { title: "Sent", text: `Sent to ${plan.toName}.` };
});
