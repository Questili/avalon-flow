import { capText } from "../text.ts";
import {
  type AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonEventId,
  type AvalonMessage,
  AvalonMessageId,
  type AvalonOrgId,
  AvalonPersonId,
  STORED_ID,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { shortHash } from "../shortHash.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import type { RoutePlan } from "../widgets/cardPlans.ts";
import { wakeEvent } from "./ChatWake.ts";
import { AvalonEventQueue } from "./AvalonEventQueue.ts";
import * as LeadProvision from "./AvalonLeadProvision.ts";
import { directKey } from "./LeadAccess.ts";
import { stampEvent } from "./OutsideContent.ts";

/*
 * A teammate's own request for an agent another agent owns (`AvalonHandoff.passOn`): their words go
 * to that agent as theirs, at their access, or the owner is asked once on a card whose two
 * answers are fixed actions (`cardActions.ts`) that run here, as the owner's tap, with no turn.
 */

/** The wake-up a routed request starts: one per teammate message, whoever retries. */
export const forwardEventId = (messageId: string) =>
  AvalonEventId.make(`forward-${shortHash(`forward:${messageId}`, 32)}`);

const isChatError = Schema.is(AvalonChatError);
const unavailable = () =>
  new AvalonChatError({ reason: "unavailable", message: "Avalon Flow is unavailable." });

/** A teammate's own stored message in their direct chat with a lead, and who they are. */
export type TeammateAsk = {
  readonly message: AvalonMessage;
  readonly personId: AvalonPersonId;
  readonly personName: string;
};

const LABEL_MAX = 80;
const NOT_THIS_TIME = "Not this time";
/** The card's button and the line under it, for each answer: written by Avalon. */
export const routeShown = (plan: Pick<RoutePlan, "answer" | "personName" | "agentName">) => {
  if (plan.answer === "decline")
    return {
      label: NOT_THIS_TIME,
      line: `Tell ${plan.personName} it wasn't passed on`,
    };
  const label = `Let ${plan.personName} talk to ${plan.agentName}`;
  return {
    label: label.length <= LABEL_MAX ? label : capText(`Let them talk to ${plan.agentName}`, 80),
    line: `Let ${plan.personName} message ${plan.agentName}, and pass this request on`,
  };
};

/**
 * A teammate's own words, posted again as theirs in their direct chat with the agent that owns
 * them, marked as passed on (`origin`), which wakes that agent there once at their access. Avalon's
 * write, not their send: nothing they are waiting on there takes it as their reply.
 */
export const forward = Effect.fn("AvalonRouteCard.forward")(function* (input: {
  readonly ask: TeammateAsk;
  readonly from: { readonly agentId: AvalonAgentId; readonly name: string };
  readonly to: { readonly agentId: AvalonAgentId; readonly name: string };
  readonly outside: string | undefined;
}) {
  const chat = yield* AvalonChatService;
  const queue = yield* AvalonEventQueue;
  const { message, personId } = input.ask;
  const { orgId } = message;
  const asker = { _tag: "person" as const, orgId, personId };
  const direct = yield* chat.createDirect(asker, { orgId, agentId: input.to.agentId });
  const key = `forward:${message.messageId}`;
  yield* chat.notice({
    orgId,
    chatId: direct.chatId,
    audience: "chat",
    messageId: AvalonMessageId.make(`${STORED_ID.forwardDash}${shortHash(key, 32)}`),
    body: `Passed on from your chat with ${input.from.name}. ${input.to.name} answers you here.`,
  });
  const copy = yield* chat.send(asker, {
    chatId: direct.chatId,
    clientMessageId: key,
    body: message.body,
    passedOn: {
      agentId: input.from.agentId,
      chatId: message.chatId,
      messageId: message.messageId,
    },
  });
  const woke = wakeEvent(copy, input.to.agentId, undefined);
  if (woke._tag !== "chat.message") return yield* unavailable();
  const eventId = forwardEventId(message.messageId);
  yield* queue
    .enqueue({
      ...woke,
      eventId,
      origin: { agentId: input.from.agentId, chatId: message.chatId, personId },
    })
    .pipe(
      Effect.mapError((error) =>
        isChatError(error)
          ? error
          : new AvalonChatError({ reason: "unavailable", message: "Avalon Flow is unavailable." }),
      ),
    );
  yield* stampEvent(orgId, eventId, input.outside);
  yield* chat.notice({
    orgId,
    chatId: message.chatId,
    audience: "chat",
    messageId: AvalonMessageId.make(`${STORED_ID.forwardedDash}${shortHash(key, 32)}`),
    body: `Passed on to ${input.to.name}, who answers you in your chat with it.`,
    silent: true,
  });
  return eventId;
});

const NOT_PASSED = "Not passed on";
const gone = {
  title: NOT_PASSED,
  text: "The person, the agents or the message are no longer here, so nothing changed.",
};

/**
 * The owner's tap on a route card, in the tap's transaction. Checked again now: the person, both
 * agents, the message in its chat and the card's own hand-off must still be as drawn; otherwise
 * the card closes having done nothing. The grant the source chat had is not needed: this is the
 * owner's decision.
 */
export const runRoute = Effect.fn("AvalonRouteCard.run")(function* (
  tap: {
    readonly orgId: AvalonOrgId;
    readonly widget: { readonly widgetId: string };
    readonly personId: AvalonPersonId;
  },
  plan: RoutePlan,
) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* AvalonChatRepository;
  const { orgId } = tap;
  if (!(yield* ownerLevel(orgId, tap.personId)))
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: "Only an owner can answer this.",
    });
  const settle = (state: "passed" | "declined" | "stale") =>
    sql`UPDATE avalon_handoffs SET route_state = ${state}
      WHERE org_id = ${orgId} AND message_id = ${plan.messageId}
        AND route_widget_id = ${tap.widget.widgetId} AND route_state = 'pending'
      RETURNING message_id`;
  const [row] = yield* sql<{ state: string }>`SELECT route_state AS state FROM avalon_handoffs
    WHERE org_id = ${orgId} AND message_id = ${plan.messageId}
      AND route_widget_id = ${tap.widget.widgetId} AND to_agent_id = ${plan.agentId}`;
  if (row?.state !== "pending") return gone;
  const message = Option.getOrUndefined(
    yield* repo.getMessage({ orgId, messageId: AvalonMessageId.make(plan.messageId) }),
  );
  const [person] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${plan.personId} AND removed_at IS NULL`;
  const agents = yield* sql<{
    agentId: AvalonAgentId;
    name: string;
  }>`SELECT l.agent_id AS "agentId",
      l.name FROM avalon_leads l JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
    WHERE l.org_id = ${orgId} AND a.role = 'lead' AND a.retired_at IS NULL
      AND l.agent_id IN (${plan.draw.agentId}, ${plan.agentId})
    ORDER BY l.agent_id`;
  const from = agents.find((agent) => agent.agentId === plan.draw.agentId);
  const to = agents.find((agent) => agent.agentId === plan.agentId);
  const [chatRow] = yield* sql`SELECT 1 FROM avalon_chats WHERE org_id = ${orgId}
    AND chat_id = ${plan.chatId} AND kind = 'direct'
    AND direct_key = ${directKey(AvalonPersonId.make(plan.personId), plan.draw.agentId as AvalonAgentId)}`;
  if (
    message === undefined ||
    message.chatId !== plan.chatId ||
    message.author._tag !== "human" ||
    message.author.personId !== plan.personId ||
    message.kind !== "text" ||
    message.status !== "posted" ||
    person === undefined ||
    from === undefined ||
    to === undefined ||
    chatRow === undefined
  ) {
    yield* settle("stale");
    return gone;
  }
  const chat = yield* AvalonChatService;
  if (plan.answer === "decline") {
    if ((yield* settle("declined")).length === 0) return yield* unavailable();
    yield* chat.notice({
      orgId,
      chatId: AvalonChatId.make(plan.chatId),
      audience: "chat",
      messageId: AvalonMessageId.make(
        `${STORED_ID.forwardDeclinedDash}${shortHash(plan.messageId, 32)}`,
      ),
      body: "The owner didn't pass this request on this time.",
    });
    return { title: NOT_PASSED, text: `${person.name} was told it wasn't passed on.` };
  }
  const personId = AvalonPersonId.make(plan.personId);
  yield* LeadProvision.allow({
    editor: { _tag: "person", personId: tap.personId },
    orgId,
    agentId: to.agentId,
    personId,
  }).pipe(
    Effect.mapError((error) =>
      isChatError(error)
        ? error
        : new AvalonChatError({ reason: "not_allowed", message: error.message }),
    ),
  );
  // The card's answer is settled once (its revision and plan receipt), and the request goes once.
  if ((yield* settle("passed")).length === 0) return yield* unavailable();
  const [stamp] = yield* sql<{ source: string }>`SELECT outside_from AS source
    FROM avalon_event_outside WHERE org_id = ${orgId} AND event_id = ${tap.widget.widgetId}`;
  yield* forward({
    ask: { message, personId, personName: person.name },
    from,
    to,
    outside: stamp?.source,
  });
  return {
    title: "Passed on",
    text: `${person.name} may message ${to.name} from now on, and their request went there.`,
  };
});
