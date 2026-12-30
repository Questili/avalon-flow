import type { AvalonChatId, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AvalonPushError, type AvalonPushWatchBeat } from "@t3tools/contracts/avalonPush";
import type { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import type { AvalonPushCaller } from "./AvalonPushDevices.ts";

/**
 * A watcher not refreshed for this long no longer counts as on screen. An iOS app sent to the
 * background suspends its socket without closing the watch, so this is how long a phone that left
 * the chat can still miss a push: one beat and its ack's round trip, no more.
 */
const AVALON_PUSH_BEAT_INTERVAL = Duration.seconds(5);
const AVALON_PUSH_PRESENCE_TTL = Duration.seconds(8);
/** The web app repeats its activity report every 75 seconds; one that went silent stops counting. */
const AVALON_COMPUTER_TTL = Duration.minutes(2);

/**
 * Which sessions have a chat open right now. Upstream owns the phone's foreground handler,
 * so the server skips a push for a chat the device is already showing (mobile spec, correction 8).
 */
export class AvalonPushPresence extends Context.Service<
  AvalonPushPresence,
  {
    /**
     * Marks the chat open for the session while the stream runs. Each pull refreshes the mark,
     * and the RPC server pulls only after the client acks the last beat, so a half-open socket
     * stops suppressing within the TTL whatever the chat's traffic. Slots are keyed by the
     * chat id, so only a chat the caller is still in gets one.
     */
    readonly watch: (
      caller: AvalonPushCaller,
      chatId: AvalonChatId,
    ) => Stream.Stream<AvalonPushWatchBeat, AvalonPushError>;
    readonly isWatching: (sessionId: AuthSessionId, chatId: AvalonChatId) => Effect.Effect<boolean>;
    /**
     * One computer connection, until its scope closes: gives what to call at each activity report,
     * with who is using it now, or no one.
     */
    readonly computer: Effect.Effect<
      (people: ReadonlyArray<PersonIdentity>) => Effect.Effect<void>,
      never,
      Scope.Scope
    >;
    /** Whether this person is active on any computer (`computerActivity.ts`). */
    readonly atComputer: (orgId: AvalonOrgId, personId: AvalonPersonId) => Effect.Effect<boolean>;
  }
>()("t3/avalon/push/AvalonPushPresence") {}

/** Fails `not_member` unless one of the caller's people is still in the open chat. */
export type AvalonPushChatMember = (
  caller: AvalonPushCaller,
  chatId: AvalonChatId,
) => Effect.Effect<void, AvalonPushError>;

const notMember = new AvalonPushError({
  reason: "not_member",
  message: "You aren't in this chat.",
});

const chatMember = Effect.gen(function* () {
  const chats = yield* AvalonChatRepository;
  const unavailable = (cause: unknown) =>
    Effect.logWarning("AvalonPushPresence.chatMember failed", cause).pipe(
      Effect.andThen(
        Effect.fail(
          new AvalonPushError({ reason: "unavailable", message: "Couldn't check the chat." }),
        ),
      ),
    );
  return Effect.fn("AvalonPushPresence.chatMember")(
    function* (caller: AvalonPushCaller, chatId: AvalonChatId) {
      for (const person of caller.people) {
        const chat = yield* chats.getChat({ orgId: person.orgId, chatId });
        if (Option.isNone(chat) || chat.value.archivedAt !== null) continue;
        const member = yield* chats.activeMember({
          orgId: person.orgId,
          chatId,
          principal: person,
        });
        if (Option.isSome(member)) return;
      }
      return yield* notMember;
    },
    Effect.catchTags({
      PersistenceSqlError: unavailable,
      PersistenceDecodeError: unavailable,
      AvalonChatError: unavailable,
    }),
  ) satisfies AvalonPushChatMember;
});

export const makeWith = (member: AvalonPushChatMember) =>
  Effect.sync(() => {
    type Watcher = { refreshedAt: number };
    const open = new Map<string, Set<Watcher>>();
    const slot = (sessionId: AuthSessionId, chatId: AvalonChatId) => `${sessionId}\u0000${chatId}`;
    const ttl = Duration.toMillis(AVALON_PUSH_PRESENCE_TTL);
    type Computer = { people: ReadonlyArray<PersonIdentity>; at: number };
    const computers = new Set<Computer>();
    const computerTtl = Duration.toMillis(AVALON_COMPUTER_TTL);

    const mark = Effect.fn("AvalonPushPresence.mark")(function* (key: string) {
      const watcher: Watcher = { refreshedAt: yield* Clock.currentTimeMillis };
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const watchers = open.get(key) ?? new Set();
          watchers.add(watcher);
          open.set(key, watchers);
        }),
        () =>
          Effect.sync(() => {
            const watchers = open.get(key);
            watchers?.delete(watcher);
            if (watchers?.size === 0) open.delete(key);
          }),
      );
      return watcher;
    });

    return AvalonPushPresence.of({
      watch: (caller, chatId) =>
        Stream.unwrap(
          Effect.andThen(member(caller, chatId), mark(slot(caller.session.sessionId, chatId))).pipe(
            Effect.map((watcher) =>
              // Refresh first, then wait: the refresh marks the moment the previous beat was acked.
              Stream.fromEffectRepeat(
                Clock.currentTimeMillis.pipe(
                  Effect.map((now) => {
                    watcher.refreshedAt = now;
                  }),
                  Effect.andThen(Effect.sleep(AVALON_PUSH_BEAT_INTERVAL)),
                  Effect.as("beat" as const),
                ),
              ),
            ),
          ),
        ),
      isWatching: Effect.fn("AvalonPushPresence.isWatching")(function* (sessionId, chatId) {
        const watchers = open.get(slot(sessionId, chatId));
        if (watchers === undefined) return false;
        const now = yield* Clock.currentTimeMillis;
        for (const watcher of watchers) if (now - watcher.refreshedAt < ttl) return true;
        return false;
      }),
      computer: Effect.acquireRelease(
        Effect.sync(() => {
          const computer: Computer = { people: [], at: 0 };
          computers.add(computer);
          return computer;
        }),
        (computer) => Effect.sync(() => computers.delete(computer)),
      ).pipe(
        Effect.map(
          (computer) => (people) =>
            Effect.map(Clock.currentTimeMillis, (at) => {
              Object.assign(computer, { people, at });
            }),
        ),
      ),
      atComputer: Effect.fn("AvalonPushPresence.atComputer")(function* (orgId, personId) {
        const now = yield* Clock.currentTimeMillis;
        for (const { people, at } of computers)
          if (
            now - at < computerTtl &&
            people.some((person) => person.orgId === orgId && person.personId === personId)
          )
            return true;
        return false;
      }),
    });
  });

export const layer = Layer.effect(AvalonPushPresence, Effect.flatMap(chatMember, makeWith));
