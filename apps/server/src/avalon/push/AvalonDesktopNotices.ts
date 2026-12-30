import type {
  AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import type {
  AvalonDesktopNotice,
  AvalonPushLanding,
  AvalonPushSubject,
} from "@t3tools/contracts/avalonPush";
import type { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";

import { avalonPushFit } from "./AvalonPushSender.ts";

type NoticeQueue = Queue.Queue<AvalonDesktopNotice>;
type ChatNoticeRef = {
  readonly messageId: AvalonMessageId;
  readonly seq: number | undefined;
};
type Recipient = {
  readonly personId: AvalonPersonId;
  readonly delivery: "ring" | "quiet" | "badge";
  readonly title: string;
  readonly subject?: AvalonPushSubject | undefined;
  readonly landing?: AvalonPushLanding | undefined;
};

export class AvalonDesktopNotices extends Context.Service<
  AvalonDesktopNotices,
  {
    readonly listen: (
      orgId: AvalonOrgId,
      personId: AvalonPersonId,
      sessionId: AuthSessionId,
    ) => Effect.Effect<Queue.Dequeue<AvalonDesktopNotice>, never, Scope.Scope>;
    readonly listeningIn: (orgId: AvalonOrgId) => Effect.Effect<boolean>;
    readonly listening: (orgId: AvalonOrgId, personId: AvalonPersonId) => Effect.Effect<boolean>;
    readonly offer: (
      orgId: AvalonOrgId,
      push: Omit<AvalonDesktopNotice, "ring" | "title"> & {
        readonly exceptSession?: string;
        readonly source?: AvalonMessageId | undefined;
        readonly seq?: number | undefined;
        /** Restates/dismissals only apply if this message is still the active desktop alert. */
        readonly expectedMessageId?: AvalonMessageId | undefined;
      },
      recipients: ReadonlyArray<Recipient>,
    ) => Effect.Effect<void>;
    /** Listeners whose last desktop notice in `chatId` announced `messageId`. */
    readonly shownInChat: (
      orgId: AvalonOrgId,
      chatId: AvalonChatId,
      messageId: AvalonMessageId,
    ) => Effect.Effect<
      ReadonlyArray<{ readonly personId: AvalonPersonId; readonly seq: number | undefined }>
    >;
    readonly clearChat: (
      orgId: AvalonOrgId,
      personId: AvalonPersonId,
      chatId: AvalonChatId,
      expectedMessageId?: AvalonMessageId,
    ) => Effect.Effect<void>;
  }
>()("t3/avalon/push/AvalonDesktopNotices") {}

export const layer = Layer.sync(AvalonDesktopNotices, () => {
  const orgs = new Map<AvalonOrgId, Map<AvalonPersonId, Map<AuthSessionId, Set<NoticeQueue>>>>();
  const shown = new Map<AvalonOrgId, Map<AvalonPersonId, Map<AvalonChatId, ChatNoticeRef>>>();

  const clearShownChat = (orgId: AvalonOrgId, personId: AvalonPersonId, chatId: AvalonChatId) => {
    const people = shown.get(orgId);
    const chats = people?.get(personId);
    chats?.delete(chatId);
    if (chats?.size === 0) people?.delete(personId);
    if (people?.size === 0) shown.delete(orgId);
  };

  return AvalonDesktopNotices.of({
    listen: Effect.fn("AvalonDesktopNotices.listen")(function* (orgId, personId, sessionId) {
      const queue = yield* Queue.dropping<AvalonDesktopNotice>(32);
      return yield* Effect.acquireRelease(
        Effect.sync(() => {
          const people = orgs.get(orgId) ?? new Map();
          const sessions = people.get(personId) ?? new Map();
          const streams = sessions.get(sessionId) ?? new Set<NoticeQueue>();
          streams.add(queue);
          sessions.set(sessionId, streams);
          people.set(personId, sessions);
          orgs.set(orgId, people);
          return queue;
        }),
        () =>
          Effect.sync(() => {
            const people = orgs.get(orgId);
            const sessions = people?.get(personId);
            const streams = sessions?.get(sessionId);
            streams?.delete(queue);
            if (streams?.size === 0) sessions?.delete(sessionId);
            if (sessions?.size === 0) {
              people?.delete(personId);
              const shownPeople = shown.get(orgId);
              shownPeople?.delete(personId);
              if (shownPeople?.size === 0) shown.delete(orgId);
            }
            if (people?.size === 0) orgs.delete(orgId);
          }).pipe(Effect.andThen(Queue.shutdown(queue))),
      );
    }),
    listeningIn: Effect.fn("AvalonDesktopNotices.listeningIn")((orgId) =>
      Effect.sync(() => orgs.has(orgId)),
    ),
    listening: Effect.fn("AvalonDesktopNotices.listening")((orgId, personId) =>
      Effect.sync(() => orgs.get(orgId)?.has(personId) ?? false),
    ),
    offer: Effect.fn("AvalonDesktopNotices.offer")((orgId, push, recipients) =>
      Effect.sync(() => {
        const people = orgs.get(orgId);
        if (people === undefined) return;
        let body: string | undefined;
        for (const { personId, delivery, title, subject, landing } of recipients) {
          const sessions = people.get(personId);
          if (sessions === undefined || delivery === "badge") continue;
          if (push.expectedMessageId !== undefined && push.data.chatId !== undefined) {
            const current = shown.get(orgId)?.get(personId)?.get(push.data.chatId);
            if (current?.messageId !== push.expectedMessageId) continue;
          }
          const notice = {
            title,
            body: (body ??= avalonPushFit(push.body, 4096)),
            ring: delivery === "ring",
            data: {
              ...push.data,
              ...(subject === undefined ? {} : { subject }),
              ...(landing === undefined ? {} : { landing }),
            },
          };
          let delivered = false;
          for (const [sessionId, streams] of sessions) {
            if (sessionId === push.exceptSession) continue;
            for (const queue of streams) {
              Queue.offerUnsafe(queue, notice);
              delivered = true;
            }
          }
          if (delivered && push.data.chatId !== undefined) {
            if (push.data.cleared === true) clearShownChat(orgId, personId, push.data.chatId);
            else if (push.source !== undefined) {
              const shownPeople = shown.get(orgId) ?? new Map();
              const chats = shownPeople.get(personId) ?? new Map();
              chats.set(push.data.chatId, { messageId: push.source, seq: push.seq });
              shownPeople.set(personId, chats);
              shown.set(orgId, shownPeople);
            }
          }
        }
      }),
    ),
    shownInChat: Effect.fn("AvalonDesktopNotices.shownInChat")((orgId, chatId, messageId) =>
      Effect.sync(() => {
        const listeners = orgs.get(orgId);
        const shownPeople = shown.get(orgId);
        if (listeners === undefined || shownPeople === undefined) return [];
        const matched: Array<{
          readonly personId: AvalonPersonId;
          readonly seq: number | undefined;
        }> = [];
        for (const [personId, chats] of shownPeople) {
          if (!listeners.has(personId)) continue;
          const ref = chats.get(chatId);
          if (ref?.messageId === messageId) matched.push({ personId, seq: ref.seq });
        }
        return matched;
      }),
    ),
    clearChat: Effect.fn("AvalonDesktopNotices.clearChat")(
      (orgId, personId, chatId, expectedMessageId) =>
        Effect.sync(() => {
          if (expectedMessageId !== undefined) {
            const current = shown.get(orgId)?.get(personId)?.get(chatId);
            if (current?.messageId !== expectedMessageId) return;
          }
          clearShownChat(orgId, personId, chatId);
        }),
    ),
  });
});
