import {
  type AvalonChatError,
  type AvalonAgentId,
  type AvalonReaction,
  type AvalonChat,
  type AvalonChatId,
  type AvalonChatStreamEvent,
  type AvalonChatTaskRef,
  type AvalonPresence,
  type AvalonMemberId,
  type AvalonChatMember,
  type AvalonMessage,
  type AvalonMessageId,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonWaitingItem,
  type AvalonWakeupId,
  type AvalonWidget,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { streamBehind } from "../streamBehind.ts";
import { AssetSigner } from "../../assets/AssetSigner.ts";
import { avalonViewerSession } from "../media/tokens.ts";
import { type LinkTitles, titlesIn, withLinks } from "./messageLinks.ts";
import { isDismissedSystemLine, messageForViewer } from "./messageView.ts";
import { isAgentHandoff, memberReads } from "./sharing.ts";
import { readableMemberForPerson } from "./memberAccess.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import * as Repository from "./AvalonChatRepository.ts";
import type { AgentIdentity, PersonIdentity } from "./AvalonIdentity.ts";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Semaphore from "effect/Semaphore";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";

type ChatEvent =
  | { readonly type: "chat.created"; readonly chat: AvalonChat }
  | {
      readonly type: "chat.updated";
      readonly chatId: AvalonChatId;
      readonly task?: AvalonChatTaskRef;
    }
  | {
      readonly type: "message.posted";
      readonly message: AvalonMessage;
      // Server only: true when the send transaction already queued agent wake-ups atomically.
      readonly queued?: true;
    }
  // A message already delivered reads differently now, such as its receipt after an Undo; nothing
  // new was said, so nothing rings or wakes on it.
  | { readonly type: "message.changed"; readonly message: AvalonMessage }
  | { readonly type: "widget.updated"; readonly widget: AvalonWidget }
  | { readonly type: "waiting.updated"; readonly item: AvalonWaitingItem }
  | { readonly type: "member.removed"; readonly member: AvalonChatMember }
  // Everything said in the chat was deleted; the cursors are the chat's after the clear.
  | {
      readonly type: "chat.cleared";
      readonly chatId: AvalonChatId;
      readonly lastSeq: number;
      readonly lastChangeSeq: number;
    }
  // A change to an active member's row, such as a mute; every member of the chat sees it.
  | {
      readonly type: "member.updated";
      readonly chatId: AvalonChatId;
      readonly member: AvalonChatMember;
    }
  | {
      readonly type: "read.updated";
      readonly chatId: AvalonChatId;
      readonly memberId: AvalonMemberId;
      readonly seq: number;
    }
  | {
      readonly type: "reaction.updated";
      readonly chatId: AvalonChatId;
      readonly reaction: AvalonReaction;
    }
  // Live only: never persisted, never in a checkpoint.
  | {
      readonly type: "presence.updated";
      readonly chatId: AvalonChatId;
      readonly agentId: AvalonAgentId;
      readonly presence: AvalonPresence | null;
    }
  // Ephemeral typing indicator: never persisted, never in chat list or push, never wakes agents.
  | {
      readonly type: "typing.updated";
      readonly chatId: AvalonChatId;
      readonly memberId: AvalonMemberId;
      readonly personId: AvalonPersonId;
      readonly typing: boolean;
    }
  | {
      readonly type: "draft.updated";
      readonly chatId: AvalonChatId;
      readonly draft: Omit<Extract<AvalonChatStreamEvent, { _tag: "draft" }>, "_tag">;
      // Server only. Text goes nowhere once its wake-up is aborted, checked as each viewer
      // takes it; `personId` limits a withheld draft's end to the one person who saw it.
      readonly wakeupId?: AvalonWakeupId;
      readonly personId?: AvalonPersonId;
    };
export type AvalonChatHubEvent = ChatEvent & { readonly orgId: AvalonOrgId };

export class AvalonChatHub extends Context.Service<
  AvalonChatHub,
  {
    readonly publish: (event: AvalonChatHubEvent) => Effect.Effect<void>;
    /**
     * With `only`, events of that chat alone, and with `types`, those kinds alone, dropped before
     * anything is read for them. `links: false` is for a listener that shows no message's words.
     */
    readonly subscribeForViewer: (
      identity: PersonIdentity | AgentIdentity,
      only?: AvalonChatId,
      wants?: {
        readonly types?: ReadonlySet<AvalonChatHubEvent["type"]>;
        readonly links?: false;
      },
    ) => Effect.Effect<
      Stream.Stream<AvalonChatHubEvent, Repository.RepositoryError>,
      never,
      Scope.Scope
    >;
    /**
     * One org's waiting changes, anyone's, unchecked: only for a server rule that decides what of
     * them a viewer may see (`AvalonChatRepository.getOwnersOpenWaiting`). Bounded as a screen is.
     */
    readonly subscribeWaiting: (
      orgId: AvalonOrgId,
    ) => Effect.Effect<Stream.Stream<AvalonWaitingItem, AvalonChatError>, never, Scope.Scope>;
    /** Every organization's committed events, unfiltered. Server consumers only, never a client. */
    readonly subscribeAll: Effect.Effect<Stream.Stream<AvalonChatHubEvent>, never, Scope.Scope>;
  }
>()("t3/avalon/chat/AvalonChatHub") {}

/** Events one screen may have waiting; past this it ends `unavailable` and resumes from its cursor. */
export const AVALON_CHAT_HUB_BACKLOG = 1_000;
/** At most this many waiting events are checked together, each read once for all of them. */
const BATCH = 128;

const chatOf = (event: AvalonChatHubEvent) =>
  event.type === "chat.created"
    ? event.chat.chatId
    : event.type === "message.posted" || event.type === "message.changed"
      ? event.message.chatId
      : event.type === "widget.updated"
        ? event.widget.chatId
        : event.type === "waiting.updated"
          ? event.item.chatId
          : event.type === "member.removed"
            ? event.member.chatId
            : event.chatId;

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* Repository.AvalonChatRepository;
  const screens = new Map<AvalonOrgId, Set<Queue.Queue<AvalonChatHubEvent, AvalonChatError>>>();
  let all: PubSub.PubSub<AvalonChatHubEvent> | undefined;
  yield* Effect.addFinalizer(() =>
    Effect.forEach(
      [...screens.values()].flatMap((queues) => [...queues]),
      Queue.shutdown,
      { discard: true },
    ).pipe(Effect.andThen(all === undefined ? Effect.void : PubSub.shutdown(all))),
  );
  const offer = Effect.fn("AvalonChatHub.offer")(function* (
    queues: Set<Queue.Queue<AvalonChatHubEvent, AvalonChatError>>,
    queue: Queue.Queue<AvalonChatHubEvent, AvalonChatError>,
    event: AvalonChatHubEvent,
  ) {
    if (yield* Queue.offer(queue, event)) return;
    // Too far behind: what it held is dropped and it reads again from its own cursor.
    queues.delete(queue);
    yield* Queue.clear(queue).pipe(Effect.ignore);
    yield* Queue.fail(queue, streamBehind);
  });
  // One message reaches every open screen at once: its titles are matched for the first of them.
  const matched = new WeakMap<AvalonMessage, LinkTitles>();
  const matching = yield* Semaphore.make(1);
  const titlesOf = (message: AvalonMessage) =>
    matching.withPermit(
      Effect.suspend(() => {
        const held = matched.get(message);
        return held !== undefined
          ? Effect.succeed(held)
          : titlesIn(message.orgId, [message]).pipe(
              Effect.tap((titles) => Effect.sync(() => matched.set(message, titles))),
            );
      }),
    );
  return AvalonChatHub.of({
    publish: Effect.fn("AvalonChatHub.publish")(function (event) {
      return sql.afterCommit(
        Effect.gen(function* () {
          const queues = screens.get(event.orgId);
          if (queues !== undefined) for (const queue of queues) yield* offer(queues, queue, event);
          // Ephemeral typing never reaches server consumers (ChatWake, push, agents).
          if (all !== undefined && event.type !== "typing.updated") {
            yield* PubSub.publish(all, event);
          }
        }),
      );
    }),
    subscribeAll: Effect.gen(function* () {
      if (all === undefined) {
        const created = yield* PubSub.unbounded<AvalonChatHubEvent>();
        all ??= created;
      }
      return Stream.fromEffectRepeat(PubSub.take(yield* PubSub.subscribe(all)));
    }).pipe(Effect.withSpan("AvalonChatHub.subscribeAll")),
    subscribeWaiting: Effect.fn("AvalonChatHub.subscribeWaiting")(function* (orgId) {
      const queue = yield* Queue.dropping<AvalonChatHubEvent, AvalonChatError>(
        AVALON_CHAT_HUB_BACKLOG,
      );
      const queues = screens.get(orgId) ?? new Set();
      screens.set(orgId, queues);
      queues.add(queue);
      yield* Effect.addFinalizer(() =>
        Effect.suspend(() => {
          queues.delete(queue);
          if (queues.size === 0 && screens.get(orgId) === queues) screens.delete(orgId);
          return Queue.shutdown(queue);
        }),
      );
      return Stream.fromQueue(queue).pipe(
        Stream.filterMap((event) =>
          event.type === "waiting.updated" ? Result.succeed(event.item) : Result.failVoid,
        ),
      );
    }),
    subscribeForViewer: Effect.fn("AvalonChatHub.subscribeForViewer")(
      function* (identity, only, wants) {
        const viewerSession = yield* avalonViewerSession;
        const viewerSigner = yield* Effect.serviceOption(AssetSigner);
        const queue = yield* Queue.dropping<AvalonChatHubEvent, AvalonChatError>(
          AVALON_CHAT_HUB_BACKLOG,
        );
        const queues = screens.get(identity.orgId) ?? new Set();
        screens.set(identity.orgId, queues);
        queues.add(queue);
        yield* Effect.addFinalizer(() =>
          Effect.suspend(() => {
            queues.delete(queue);
            if (queues.size === 0 && screens.get(identity.orgId) === queues)
              screens.delete(identity.orgId);
            return Queue.shutdown(queue);
          }),
        );
        /**
         * The events of one batch a viewer may have, each read once for the batch. Every event in
         * it was published before the batch was taken, so the reads are no older than any of them.
         */
        const deliverable = Effect.fn("AvalonChatHub.deliverable")(function* (
          batch: ReadonlyArray<AvalonChatHubEvent>,
        ) {
          const members = new Map<AvalonChatId, Option.Option<AvalonChatMember>>();
          const aborted = new Map<AvalonWakeupId, boolean>();
          const reads = new Map<string, boolean>();
          const messages = new Map<AvalonMessageId, Option.Option<AvalonMessage>>();
          const memberIn = Effect.fn("AvalonChatHub.memberIn")(function* (chatId: AvalonChatId) {
            const held = members.get(chatId);
            if (held !== undefined) return held;
            const read =
              identity._tag === "person"
                ? yield* readableMemberForPerson(identity.orgId, identity.personId, chatId).pipe(
                    Effect.provideService(SqlClient.SqlClient, sql),
                    Effect.orElseSucceed(() => undefined),
                  )
                : yield* repo.activeMember({
                    orgId: identity.orgId,
                    chatId,
                    principal: identity,
                  });
            // A failed read withholds this event only; the next event in the batch reads again.
            if (read === undefined) return Option.none<AvalonChatMember>();
            members.set(chatId, read);
            return read;
          });
          const canDeliver = Effect.fn("AvalonChatHub.canDeliver")(function* (
            event: AvalonChatHubEvent,
          ) {
            const chatId = chatOf(event);
            if (only !== undefined && chatId !== only) return false;
            if (wants?.types?.has(event.type) === false) return false;
            // Typing travels only on open chat streams, never on chat-list streams, never to agents,
            // and never back to the typist's own devices.
            if (event.type === "typing.updated") {
              if (only === undefined || identity._tag !== "person") return false;
              if (identity.personId === event.personId) return false;
            }
            if (event.type === "member.removed")
              return identity._tag === "person"
                ? event.member.principal._tag === "person" &&
                    event.member.principal.personId === identity.personId
                : event.member.principal._tag === "agent" &&
                    event.member.principal.agentId === identity.agentId;
            if (
              event.type === "waiting.updated" &&
              (identity._tag !== "person" || event.item.personId !== identity.personId)
            )
              return false;
            if (event.type === "waiting.updated" && event.item.resolvedAt !== null) return true;
            if (event.type === "draft.updated") {
              if (
                event.personId !== undefined &&
                (identity._tag !== "person" || identity.personId !== event.personId)
              )
                return false;
              // Read after the viewer's join committed, and the join aborts in the same commit.
              if (event.wakeupId !== undefined && event.draft.text !== "") {
                const wakeupId = event.wakeupId;
                const stopped =
                  aborted.get(wakeupId) ??
                  (yield* sql`SELECT 1 FROM avalon_wakeups WHERE org_id = ${event.orgId}
                  AND wakeup_id = ${wakeupId} AND aborted_at IS NOT NULL LIMIT 1`.pipe(
                    Effect.orElseSucceed(() => [undefined]),
                  )).length > 0;
                aborted.set(wakeupId, stopped);
                if (stopped) return false;
              }
            }
            if (
              identity._tag === "person" &&
              (event.type === "message.posted" || event.type === "message.changed") &&
              isAgentHandoff(event.message)
            )
              return false;
            const memberOption = yield* memberIn(chatId);
            if (Option.isNone(memberOption)) return false;
            const member = memberOption.value;
            // A person reads nothing from before they joined: no message, card, tap or reaction.
            const about =
              event.type === "message.posted" || event.type === "message.changed"
                ? event.message.messageId
                : event.type === "widget.updated"
                  ? event.widget.messageId
                  : event.type === "reaction.updated"
                    ? event.reaction.messageId
                    : event.type === "waiting.updated"
                      ? event.item.messageId
                      : null;
            if (identity._tag === "person" && about !== null) {
              const key = `${member.memberId}:${about}`;
              const readable =
                reads.get(key) ??
                (yield* memberReads(sql, {
                  orgId: identity.orgId,
                  memberId: member.memberId,
                  messageId: about,
                }).pipe(Effect.orElseSucceed(() => false)));
              reads.set(key, readable);
              if (!readable) return false;
            }
            const messageId =
              event.type === "widget.updated"
                ? event.widget.messageId
                : event.type === "waiting.updated"
                  ? event.item.messageId
                  : null;
            const message =
              event.type === "message.posted" || event.type === "message.changed"
                ? Option.some(event.message)
                : messageId === null
                  ? Option.none()
                  : (messages.get(messageId) ??
                    (yield* repo.getMessage({ orgId: identity.orgId, messageId })));
            if (messageId !== null) messages.set(messageId, message);
            if (messageId !== null && Option.isNone(message)) return false;
            if (
              Option.isNone(message) ||
              (identity._tag === "person" &&
                event.type === "message.changed" &&
                isDismissedSystemLine(message.value)) ||
              !["suggested", "dismissed"].includes(message.value.status) ||
              (message.value.author._tag !== "system" &&
                message.value.author.memberId === member.memberId)
            )
              return true;
            // Others' suggested lines go to someone owner level now, whatever their chat role.
            return (
              identity._tag === "person" &&
              (yield* ownerLevel(identity.orgId, identity.personId).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.orElseSucceed(() => false),
              ))
            );
          });
          return yield* Effect.filter(batch, canDeliver);
        });
        return Stream.fromEffectRepeat(Queue.takeBetween(queue, 1, BATCH)).pipe(
          Stream.mapEffect(deliverable),
          Stream.flattenIterable,
          // One event a chunk, as the chat stream's per-event state expects.
          Stream.rechunk(1),
          Stream.mapEffect((event): Effect.Effect<AvalonChatHubEvent> => {
            if (event.type !== "message.posted" && event.type !== "message.changed")
              return Effect.succeed(event);
            const shown = messageForViewer(event.message, identity);
            const unlinked: AvalonChatHubEvent = { ...event, message: shown };
            if (wants?.links === false || identity._tag !== "person")
              return Effect.succeed(unlinked);
            return Effect.gen(function* () {
              const [message] = yield* withLinks(
                identity.orgId,
                identity,
                [shown],
                shown.body === event.message.body ? { titles: yield* titlesOf(event.message) } : {},
              );
              return { ...event, message: message! };
            }).pipe(
              NodeSqliteClient.readOnly,
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.provideService(avalonViewerSession, viewerSession),
              Option.isSome(viewerSigner)
                ? Effect.provideService(AssetSigner, viewerSigner.value)
                : (self) => self,
              // The words still arrive when the links can't be read; only the links are missing.
              Effect.orElseSucceed(() => unlinked),
            );
          }),
        );
      },
    ),
  });
});

export const layer = Layer.effect(AvalonChatHub, make);
