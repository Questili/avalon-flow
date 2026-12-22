import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonPersonId,
  AvalonWakeupId,
  type ThreadId,
  STORED_ID,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { AgentIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { othersIn } from "../connections/privateReach.ts";
import { privateTo } from "../connections/privateTurn.ts";
import { shortHash } from "../shortHash.ts";
import { capText } from "../text.ts";
import type { ActionTap } from "../widgets/cardActions.ts";
import { sealPlans, type PrivateSharePlan } from "../widgets/cardPlans.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import {
  AUDIENCE_MOVED,
  destination,
  effectiveAudience,
  PRIVATE_DESTINATION,
  SHARED_ELSEWHERE,
  TASK_CHAT_OUTSIDER,
  turnAsker,
  turnChat,
} from "./Audience.ts";
import { CANT_POST } from "./LevelGate.ts";
import * as AvalonLevels from "./AvalonLevels.ts";
import { outsideStamp, renderSource } from "./OutsideContent.ts";
import { turnThreadSql } from "./turnThread.ts";

/*
 * A turn private to one person (their own mailbox), or an owner-only turn after outside text, posts
 * nothing elsewhere on its own: the words wait on one Send card in the person's own chat (the
 * asker's, else the owner's). A relay to a person waits on the held-relay card (`relayCard.ts`).
 */

type Turn = Omit<AgentIdentity, "wakeupId"> & { readonly wakeupId: string };
export type ShareTo = { readonly chatId: AvalonChatId };

export const privateShareShown = (plan: Pick<PrivateSharePlan, "kind" | "toName">) =>
  plan.kind === "private_send"
    ? {
        label: capText(`Send to ${plan.toName}`, 80),
        line: `These exact words go to ${plan.toName}`,
      }
    : { label: "Don't send", line: "Nothing goes; it stays here with you" };

/**
 * The Send card for words a private turn would pass on, or undefined when they reach nobody but
 * its person (or the turn isn't private). The card is that person's, in their own chat. After
 * outside text, a post the gate would refuse fails here with the gate's refusal.
 */
export const holdPrivateShare = Effect.fn("AvalonPrivateShare.hold")(function* (
  ctx: Turn,
  to: ShareTo,
  text: string,
) {
  const mailbox = yield* privateTo(ctx);
  const read = yield* outsideStamp(ctx);
  let personId = mailbox;
  if (personId === null) {
    if (
      read === undefined ||
      (yield* turnChat(ctx))?.chatId === to.chatId ||
      (yield* effectiveAudience(ctx)) !== "owner_only"
    )
      return undefined;
    // Outside text only narrows: a post the gate refuses on a clean turn is refused here too,
    // never left to post on its own.
    const refused = yield* gateRefusal(ctx, to.chatId);
    if (refused !== undefined) return yield* refused;
    personId = (yield* turnAsker(ctx)) ?? ctx.ownerPersonId;
  }
  const sql = yield* SqlClient.SqlClient;
  if ((yield* othersIn(ctx.orgId, to.chatId, personId)).length === 0) return undefined;
  const chat = yield* AvalonChatService;
  const [names] = yield* sql<{ person: string; agent: string }>`SELECT p.display_name AS person,
      l.name AS agent FROM avalon_people p JOIN avalon_leads l ON l.org_id = p.org_id
    WHERE p.org_id = ${ctx.orgId} AND p.person_id = ${personId} AND l.agent_id = ${ctx.agentId}`;
  // A direct chat has no title: it is named by its one person.
  const [titled] = yield* sql<{ title: string | null }>`SELECT COALESCE(c.title,
      (SELECT p.display_name FROM avalon_chat_members m JOIN avalon_people p
        ON p.org_id = m.org_id AND p.person_id = m.person_id
      WHERE c.kind = 'direct' AND m.org_id = c.org_id AND m.chat_id = c.chat_id
        AND m.principal_kind = 'person' AND m.left_at IS NULL)) AS title
    FROM avalon_chats c WHERE c.org_id = ${ctx.orgId} AND c.chat_id = ${to.chatId}`;
  const toName = titled?.title ?? "that chat";
  const person = names?.person ?? "them";
  const from =
    mailbox === null
      ? "It was written after reading outside text."
      : "It comes from your own mailbox.";
  const why = mailbox === null ? "read outside text" : `read ${person}'s own mailbox`;
  const own = yield* chat.createDirect(
    { _tag: "person", orgId: ctx.orgId, personId: AvalonPersonId.make(personId) },
    { orgId: ctx.orgId, agentId: ctx.agentId },
  );
  const plans = (["private_send", "private_keep"] as const).map((kind) => ({
    kind,
    personId,
    agentId: ctx.agentId,
    agentName: names?.agent ?? "this agent",
    toName,
    chatId: to.chatId,
    text,
    ...(read === undefined ? {} : { afterReading: renderSource(read, false) }),
    ...(mailbox === null ? { afterOutside: true as const } : {}),
  }));
  const actions = plans.map(privateShareShown);
  const card = yield* chat.ask(
    { ...ctx, wakeupId: AvalonWakeupId.make(ctx.wakeupId), hostPosted: true },
    {
      chatId: own.chatId,
      clientMessageId: `${STORED_ID.privateShare}${ctx.wakeupId}:${shortHash(`${toName}\n${text}`, 16)}`,
      question: capText(`Send this to ${toName}? ${from}`, 200),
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
    note: `Not sent yet: this turn ${why}, so these exact words wait on a Send card for ${person} in their chat with you, and go to ${toName} only when ${person} taps it. Tell ${person} so in one line; never say it was sent.`,
  };
});

const notSent = (text: string) => ({ title: "Not sent", text });

/** The gate's refusal of a post (`AvalonLevelGate.gated`), or undefined where it would post. */
const gateRefusal = Effect.fn("AvalonPrivateShare.gateRefusal")(function* (
  ctx: Turn,
  chatId: AvalonChatId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [owners] = yield* sql<{ chatId: string }>`SELECT owner_chat_id AS "chatId"
    FROM avalon_leads WHERE org_id = ${ctx.orgId} AND agent_id = ${ctx.agentId}`;
  const level = AvalonLevels.lowest(
    yield* AvalonLevels.effectiveLevel({ orgId: ctx.orgId, agentId: ctx.agentId, chatId }),
    yield* AvalonLevels.wakeupLevel({ ...ctx, wakeupId: ctx.wakeupId }),
  );
  const refuse = (message: string) => new AvalonChatError({ reason: "not_allowed", message });
  if (!AvalonLevels.atLeast(level, "L1") && owners?.chatId !== chatId) return refuse(CANT_POST);
  const where = yield* destination(ctx, chatId);
  return where === "allowed"
    ? undefined
    : refuse(
        where === "moved" || where === "aborted"
          ? AUDIENCE_MOVED
          : where === "elsewhere"
            ? SHARED_ELSEWHERE
            : where === "outsider"
              ? TASK_CHAT_OUTSIDER
              : PRIVATE_DESTINATION,
      );
});

/** The person's tap on their Send card, in the tap's transaction: only theirs sends it. */
export const runPrivateShare = Effect.fn("AvalonPrivateShare.run")(function* (
  tap: ActionTap,
  plan: PrivateSharePlan,
) {
  if (tap.personId !== plan.personId)
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: "Only the person this card asks can answer this.",
    });
  if (plan.kind === "private_keep") return notSent(`Nothing went to ${plan.toName}.`);
  const sql = yield* SqlClient.SqlClient;
  const chat = yield* AvalonChatService;
  const orgId = tap.orgId;
  const agentId = AvalonAgentId.make(plan.agentId);
  const personId = AvalonPersonId.make(plan.personId);
  const [lead] = yield* sql<{ owner: AvalonPersonId; threadId: ThreadId; person: string }>`SELECT
      a.owner_person_id AS owner, ${turnThreadSql(sql, "l", sql`${plan.chatId}`)} AS "threadId",
      p.display_name AS person
    FROM avalon_leads l JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
    JOIN avalon_people p ON p.org_id = l.org_id AND p.person_id = ${personId}
    WHERE l.org_id = ${orgId} AND l.agent_id = ${agentId} AND a.retired_at IS NULL`;
  if (lead === undefined) return notSent(`${plan.agentName} is no longer here, so nothing went.`);
  // The person must still be in the chat their words go to, unless owner level: an owner-only
  // turn's post for a co-owner's own chat waits on its owner's card.
  const [member] = yield* sql`SELECT 1 FROM avalon_chat_members WHERE org_id = ${orgId}
    AND chat_id = ${plan.chatId} AND principal_kind = 'person' AND person_id = ${personId}
    AND left_at IS NULL`;
  if (member === undefined && !(plan.afterOutside === true && (yield* ownerLevel(orgId, personId))))
    return notSent(`You're no longer in ${plan.toName}, so nothing went.`);
  const chatId = AvalonChatId.make(plan.chatId);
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
      clientMessageId: `${STORED_ID.privateShare}${tap.widget.widgetId}`,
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
