import type {
  AvalonAgentId,
  AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonWakeupId,
  AvalonWidget,
  AvalonWidgetId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { AvalonChatHub, type AvalonChatHubEvent } from "../chat/AvalonChatHub.ts";
import { reconnect } from "../followDomainEvents.ts";
import { AvalonPushSender } from "./AvalonPushSender.ts";
import { cardTopic, chatTopic, taskTopic } from "./AvalonPushTopics.ts";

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
  // What each open card last pushed for. A card redraws often; it rings again only when it
  // starts waiting on someone new or changes phase. Lost on restart: at most one repeat.
  const announced = new Map<
    AvalonWidgetId,
    { readonly phase: string; readonly awaiting: Set<string> }
  >();

  // An agent's turn in a chat, from its presence line to the line's end. A card the turn posts
  // waits for the turn's end: whoever its words rang heard of the card with them.
  type Turn = {
    /** Each agent showing a line here, and the wake-up it shows; null for a queue line. */
    readonly agents: Map<AvalonAgentId, AvalonWakeupId | null>;
    said: Array<AvalonMessageId>;
    readonly cards: Map<AvalonWidgetId, AvalonWidget>;
  };
  const turns = new Map<string, Turn>();
  const turnKey = (orgId: AvalonOrgId, chatId: AvalonChatId) => `${orgId}\u0000${chatId}`;

  const release = Effect.fn("AvalonPushDispatch.release")(function* (
    orgId: AvalonOrgId,
    turn: Turn,
  ) {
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
    const key = turnKey(orgId, chatId);
    const turn = turns.get(key);
    if (wakeupId !== undefined) {
      if (turn === undefined) {
        turns.set(key, { agents: new Map([[agentId, wakeupId]]), said: [], cards: new Map() });
        return;
      }
      const showing = turn.agents.get(agentId);
      // A line that moves on to the next wake-up with no end between: the last one's turn is over.
      if (showing !== undefined && showing !== null && wakeupId !== null && showing !== wakeupId) {
        yield* release(orgId, turn);
        turn.said = [];
        turn.cards.clear();
      }
      if (wakeupId !== null || showing === undefined) turn.agents.set(agentId, wakeupId);
      return;
    }
    if (turn === undefined) return;
    turn.agents.delete(agentId);
    if (turn.agents.size > 0) return;
    turns.delete(key);
    yield* release(orgId, turn);
  });

  const onWidget = Effect.fn("AvalonPushDispatch.onWidget")(function* (widget: AvalonWidget) {
    if (widget.type === "approval") return;
    const previous = announced.get(widget.widgetId);
    const turn = turns.get(turnKey(widget.orgId, widget.chatId));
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
    announced.set(widget.widgetId, { phase, awaiting: new Set(widget.awaiting) });
    const fresh =
      previous === undefined ||
      previous.phase !== phase ||
      widget.awaiting.some((person) => !previous.awaiting.has(person));
    if (!fresh) return;
    if (turn !== undefined && turn.said.includes(widget.messageId)) {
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
    yield* sender.notify({ _tag: "widget", orgId: widget.orgId, widgetId: widget.widgetId });
  });

  const onMessage = (event: Extract<AvalonChatHubEvent, { type: "message.posted" }>) => {
    const { message } = event;
    const turn = turns.get(turnKey(event.orgId, message.chatId));
    if (message.author._tag === "agent" && turn?.agents.has(message.author.agentId) === true)
      turn.said.push(message.messageId);
    return sender.notify({ _tag: "message", orgId: event.orgId, messageId: message.messageId });
  };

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

/**
 * A task done, dropped or handed on settles what pushes told of it: its own topic, and Avalon's
 * notices and quiet-hours bundles that name it among others, found by its key. Runs for as long as the caller's scope, from Avalon's layer, which holds
 * the tasks service this layer sits beside.
 */
export const settleTasks = Effect.fn("AvalonPushDispatch.settleTasks")(function* <E>(
  orgId: AvalonOrgId,
  changes: Stream.Stream<{ readonly key?: string | undefined }, E>,
) {
  const sender = yield* AvalonPushSender;
  yield* Stream.runForEach(changes, (tick) =>
    tick.key === undefined
      ? Effect.void
      : sender.settle(orgId, { topics: [taskTopic(tick.key)], keys: [`task:${tick.key}`] }).pipe(
          // One task's alerts left up; the rest still settle.
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon push couldn't settle a task's alerts", {
              orgId,
              key: tick.key,
              cause,
            }),
          ),
        ),
  ).pipe(
    Effect.sandbox,
    Effect.tapError((cause) => Effect.logWarning("Avalon push stopped following tasks", { cause })),
    reconnect("task push"),
    Effect.forkScoped,
  );
});

export const layer = Layer.effectDiscard(make);
