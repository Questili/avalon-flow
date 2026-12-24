import type {
  AuthSessionId,
  AvalonDesktopNotice,
  AvalonOrgId,
  AvalonPersonId,
  AvalonPushLanding,
  AvalonPushSubject,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";

import { avalonPushFit } from "./AvalonPushSender.ts";

type NoticeQueue = Queue.Queue<AvalonDesktopNotice>;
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
      push: Omit<AvalonDesktopNotice, "ring" | "title"> & { readonly exceptSession?: string },
      recipients: ReadonlyArray<Recipient>,
    ) => Effect.Effect<void>;
  }
>()("t3/avalon/push/AvalonDesktopNotices") {}

export const layer = Layer.sync(AvalonDesktopNotices, () => {
  const orgs = new Map<AvalonOrgId, Map<AvalonPersonId, Map<AuthSessionId, Set<NoticeQueue>>>>();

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
            if (sessions?.size === 0) people?.delete(personId);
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
          for (const [sessionId, streams] of sessions) {
            if (sessionId === push.exceptSession) continue;
            for (const queue of streams) Queue.offerUnsafe(queue, notice);
          }
        }
      }),
    ),
  });
});
