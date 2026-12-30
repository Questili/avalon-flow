import type {
  AvalonAgentId,
  AvalonChatId,
  AvalonMessage,
  AvalonMessageId,
  AvalonOrgId,
  AvalonWakeupId,
  AvalonWidget,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { AvalonChatHub, type AvalonChatHubEvent } from "../chat/AvalonChatHub.ts";
import { shortHash } from "../shortHash.ts";
import { AvalonPushSender, type AvalonPushOutcome } from "./AvalonPushSender.ts";
import { cardTopic, chatTopic } from "./AvalonPushTopics.ts";

const wordingOf = (widget: AvalonWidget) => shortHash(JSON.stringify(widget.state) ?? "", 32);

const phaseOf = (widget: AvalonWidget) =>
  typeof widget.state === "object" && widget.state !== null && "phase" in widget.state
    ? String(widget.state.phase)
    : "";
/**
 * Turns committed chat events into pushes. Every post path publishes to the hub, so this is
 * the one place that decides when to ask; the sender decides who hears it and how loudly.
 */
const make = Effect.gen(function* () {
  const hub = yield* AvalonChatHub;
  const sender = yield* AvalonPushSender;
  const announced = new Map<
    AvalonWidgetId,
    { phase: string; awaiting: Set<string>; revision: number; wording: string }
  >();
  type Turn = {
    wakeupId: AvalonWakeupId | null;
    readonly said: Map<AvalonMessageId, Fiber.Fiber<AvalonPushOutcome>>;
    readonly cards: Map<AvalonWidgetId, AvalonWidget>;
  };
  const turns = new Map<string, Turn>();
  const turnKey = (orgId: AvalonOrgId, chatId: AvalonChatId, agentId: AvalonAgentId) =>
    `${orgId}\u0000${chatId}\u0000${agentId}`;
  const posted = new Map<AvalonMessageId, Turn>();

  const release = Effect.fn("AvalonPushDispatch.release")(function* (
    orgId: AvalonOrgId,
    turn: Turn,
  ) {
    for (const id of turn.said.keys()) posted.delete(id);
    if (turn.cards.size > 0)
      yield* Effect.logInfo("Avalon push sends the cards a turn held", {
        orgId,
        widgetIds: [...turn.cards.keys()],
      });
    for (const card of turn.cards.values())
      yield* sender.notify({
        _tag: "widget",
        orgId,
        widgetId: card.widgetId,
        covered: turn.said,
      });
  });

  const onPresence = Effect.fn("AvalonPushDispatch.onPresence")(function* (
    orgId: AvalonOrgId,
    chatId: AvalonChatId,
    agentId: AvalonAgentId,
    wakeupId: AvalonWakeupId | null | undefined,
  ) {
    const key = turnKey(orgId, chatId, agentId);
    const turn = turns.get(key);
    if (turn !== undefined) {
      if (
        wakeupId !== undefined &&
        (wakeupId === null || turn.wakeupId === null || turn.wakeupId === wakeupId)
      ) {
        turn.wakeupId ??= wakeupId;
        return;
      }
      turns.delete(key);
      yield* release(orgId, turn);
    }
    if (wakeupId !== undefined) turns.set(key, { wakeupId, said: new Map(), cards: new Map() });
  });

  const onWidget = Effect.fn("AvalonPushDispatch.onWidget")(function* (widget: AvalonWidget) {
    if (widget.type === "approval") return;
    const previous = announced.get(widget.widgetId);
    const turn = posted.get(widget.messageId);
    // Closed, answered, or no longer waiting on someone: what its push told them may be settled.
    if (
      widget.closedAt !== null ||
      widget.awaiting.length === 0 ||
      [...(previous?.awaiting ?? [])].some(
        (person) => !new Set<string>(widget.awaiting).has(person),
      )
    ) {
      yield* sender.settle(widget.orgId, {
        topics: [cardTopic(widget.widgetId)],
        messageIds: [widget.messageId],
      });
    }
    if (widget.closedAt !== null || widget.awaiting.length === 0) {
      announced.delete(widget.widgetId);
      turn?.cards.delete(widget.widgetId);
      return;
    }
    const phase = phaseOf(widget);
    const wording = wordingOf(widget);
    if (previous !== undefined && previous.revision > widget.revision) return;
    announced.set(widget.widgetId, {
      phase,
      awaiting: new Set(widget.awaiting),
      revision: widget.revision,
      wording,
    });
    const fresh =
      previous === undefined ||
      previous.phase !== phase ||
      widget.awaiting.some((person) => !previous.awaiting.has(person));
    if (!fresh && (previous.revision === widget.revision || previous.wording === wording)) return;
    if (turn !== undefined) {
      if (!turn.cards.has(widget.widgetId)) {
        for (const personId of widget.awaiting)
          yield* sender.noteDecision({
            orgId: widget.orgId,
            chatId: widget.chatId,
            messageId: widget.messageId,
            personId,
            outcome: "suppressed",
            reason: "card_waits_for_turn",
          });
        yield* Effect.logInfo("Avalon push holds a card for its turn's end", {
          orgId: widget.orgId,
          widgetId: widget.widgetId,
        });
      }
      turn.cards.set(widget.widgetId, widget);
      return;
    }
    yield* sender.notify({
      _tag: "widget",
      orgId: widget.orgId,
      widgetId: widget.widgetId,
      ...(!fresh ? { restate: true } : {}),
    });
  });

  const onMessage = Effect.fn("AvalonPushDispatch.onMessage")(function* (
    event: Extract<AvalonChatHubEvent, { type: "message.posted" }>,
  ) {
    const { message, orgId } = event;
    const sending = yield* sender.notify({ _tag: "message", orgId, messageId: message.messageId });
    if (message.author._tag !== "agent") return;
    const turn = turns.get(turnKey(orgId, message.chatId, message.author.agentId));
    if (
      turn === undefined ||
      (message.sourceWakeupId !== undefined &&
        turn.wakeupId !== null &&
        message.sourceWakeupId !== turn.wakeupId)
    )
      return;
    turn.said.set(message.messageId, sending);
    posted.set(message.messageId, turn);
  });

  const restate = ({ orgId, chatId, messageId }: AvalonMessage, added: ReadonlySet<string>) =>
    sender.notify({ _tag: "restate", orgId, chatId, messageId, added });
  const events = yield* hub.subscribeAll;
  const handle = (event: AvalonChatHubEvent) =>
    event.type === "message.posted" && event.message.status === "posted"
      ? onMessage(event)
      : event.type === "widget.updated"
        ? onWidget(event.widget)
        : event.type === "presence.updated"
          ? onPresence(event.orgId, event.chatId, event.agentId, event.presence?.wakeupId)
          : event.type === "read.updated"
            ? sender.notify({
                _tag: "read",
                orgId: event.orgId,
                chatId: event.chatId,
                memberId: event.memberId,
              })
            : event.type === "chat.cleared"
              ? sender.settle(event.orgId, {
                  chatId: event.chatId,
                  topics: [chatTopic(event.chatId)],
                })
              : event.type === "member.removed" && event.member.principal._tag === "person"
                ? sender.settle(event.orgId, {
                    chatId: event.member.chatId,
                    topics: [chatTopic(event.member.chatId)],
                    personId: event.member.principal.personId,
                  })
                : event.type === "message.changed" && event.message.status !== "posted"
                  ? sender.settle(event.orgId, {
                      messageIds: [event.message.messageId],
                      topics: [chatTopic(event.message.chatId)],
                    })
                  : event.type === "message.changed" && event.added
                    ? restate(event.message, event.added)
                    : Effect.void;
  // One event that fails is logged and passed over: the follower ending would silence every
  // push until a restart.
  yield* Stream.runForEach(events, (event) =>
    handle(event).pipe(
      Effect.catchCause((cause) => {
        const error = Cause.squash(cause);
        return Effect.logError("Avalon push couldn't handle a chat event", {
          orgId: event.orgId,
          event: event.type,
          error: error instanceof Error ? error.name : typeof error,
        });
      }),
    ),
  ).pipe(Effect.forkScoped);
});

export const layer = Layer.effectDiscard(make);
