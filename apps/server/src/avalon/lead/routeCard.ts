import {
  type AvalonAgentId,
  AvalonChatError,
  type AvalonMessage,
  AvalonMessageId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { AvalonEventId } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { shortHash } from "../shortHash.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { wakeEvent } from "./ChatWake.ts";
import { AvalonEventQueue } from "./AvalonEventQueue.ts";
import { stampEvent } from "./OutsideContent.ts";

/*
 * A teammate's own request for an agent another agent owns (`AvalonHandoff.passOn`): their words go
 * to that agent as theirs, at their access.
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
