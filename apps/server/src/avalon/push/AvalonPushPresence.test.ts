import { assert, it } from "@effect/vitest";
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonMemberId,
  AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import type { ClientActivityReportInput } from "@t3tools/contracts/background";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { AvalonChatService } from "../chat/AvalonChatService.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import * as Chat from "../chat/layer.ts";
import { dormantLeadDependencies } from "../lead/layer.testkit.ts";
import * as Avalon from "../layer.ts";
import * as Presence from "./AvalonPushPresence.ts";
import { hearComputerActivity } from "./computerActivity.ts";
import { layerTrusting, watcher } from "./AvalonPushPresence.testkit.ts";
import { makeAvalonPushHandlers } from "./rpcHandlers.ts";

const sessionId = AuthSessionId.make("sess-phone");
const chatId = AvalonChatId.make("chat_team");

it.effect("counts a watcher only while its client keeps acking beats", () =>
  Effect.gen(function* () {
    const presence = yield* Presence.AvalonPushPresence;
    // A live client on an idle chat: it acks every beat, so the stream keeps being pulled.
    yield* presence
      .watch(watcher(sessionId), chatId)
      .pipe(Stream.runDrain, Effect.forkChild({ startImmediately: true }));

    // A half-open client: it takes the first beat and never acks it.
    const stalled = AvalonChatId.make("chat_stalled");
    const received = yield* Deferred.make<void>();
    yield* presence.watch(watcher(sessionId), stalled).pipe(
      Stream.runForEach(() =>
        Deferred.succeed(received, undefined).pipe(Effect.andThen(Effect.never)),
      ),
      Effect.forkChild({ startImmediately: true }),
    );
    assert.isTrue(yield* presence.isWatching(sessionId, stalled));
    // A phone sent to the background mid-chat: its last refresh was when it opened, and it stops
    // counting one beat and an ack's round trip after that, so its next push isn't lost.
    yield* TestClock.adjust("7 seconds");
    assert.isTrue(yield* presence.isWatching(sessionId, stalled));
    yield* TestClock.adjust("1 second");
    assert.isFalse(yield* presence.isWatching(sessionId, stalled));
    yield* Deferred.await(received);

    for (let minute = 0; minute < 60; minute += 1) yield* TestClock.adjust("1 minute");
    assert.isTrue(yield* presence.isWatching(sessionId, chatId));
    assert.isFalse(yield* presence.isWatching(sessionId, stalled));
  }).pipe(Effect.provide(layerTrusting)),
);

const session = {
  sessionId,
  subject: "phone",
  method: "browser-session-cookie" as const,
  scopes: AuthStandardClientScopes,
};
const root = Avalon.layer.pipe(
  Layer.provide(dormantLeadDependencies),
  Layer.provideMerge(Chat.layer),
  Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
  Layer.provideMerge(makeMigratedSqliteLayer()),
);

const seedDirect = Effect.gen(function* () {
  const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
  const repo = Context.get(services, Repository.AvalonChatRepository);
  yield* pairSession(sessionId);
  const person = (yield* Context.get(services, AvalonIdentity).resolve(session))[0];
  assert.isDefined(person);
  const agentId = AvalonAgentId.make("lead");
  yield* repo.insertAgent({
    ...person,
    agentId,
    ownerPersonId: person.personId,
    displayName: "Lead",
    role: "lead",
    createdAt: "1970-01-01T00:00:00.000Z",
  });
  const direct = yield* Context.get(services, AvalonChatService).createDirect(person, {
    ...person,
    agentId,
  });
  return { services, repo, direct, person };
});

it.effect("marks the chat open for the watching session through the real handler", () =>
  Effect.gen(function* () {
    const { services, direct } = yield* seedDirect;
    const chatId = direct.chatId;
    const presence = Context.get(services, Presence.AvalonPushPresence);
    const handlers = yield* makeAvalonPushHandlers(session);
    const beat = yield* Deferred.make<void>();
    const scheduled = yield* Deferred.make<void>();
    const clock = yield* Clock.Clock;
    const watch = yield* handlers["avalon.push.watch"]({ chatId }).pipe(
      Stream.runForEach(() => Deferred.succeed(beat, undefined)),
      Effect.provideService(Clock.Clock, {
        ...clock,
        sleep: (duration) =>
          clock.sleep(duration).pipe(
            Effect.forkChild({ startImmediately: true }),
            Effect.tap(() => Deferred.succeed(scheduled, undefined)),
            Effect.flatMap(Fiber.join),
          ),
      }),
      Effect.forkChild,
    );
    // The handler resolves membership before the first beat is scheduled.
    yield* Deferred.await(scheduled);
    assert.isTrue(yield* presence.isWatching(sessionId, chatId));
    yield* TestClock.adjust("5 seconds");
    yield* Deferred.await(beat);
    assert.isTrue(yield* presence.isWatching(sessionId, chatId));
    assert.isFalse(yield* presence.isWatching(AuthSessionId.make("sess-other"), chatId));

    yield* Fiber.interrupt(watch);
    assert.isFalse(yield* presence.isWatching(sessionId, chatId));
  }).pipe(Effect.provide(root)),
);

it.effect("refuses push streams for a chat or org the caller cannot access", () =>
  Effect.gen(function* () {
    const { services, repo, direct, person } = yield* seedDirect;
    const presence = Context.get(services, Presence.AvalonPushPresence);
    const handlers = yield* makeAvalonPushHandlers(session);
    const strangers = AvalonChatId.make("chat_strangers");
    yield* repo.createChat({
      ...direct,
      chatId: strangers,
      kind: "project_group",
      directKey: null,
    });
    const archived = AvalonChatId.make("chat_archived");
    yield* repo.createChat({ ...direct, chatId: archived, kind: "project_group", directKey: null });
    yield* repo.addMember({
      orgId: person.orgId,
      chatId: archived,
      memberId: AvalonMemberId.make("m_archived"),
      role: "member",
      joinedAt: "1970-01-01T00:00:00.000Z",
      leftAt: null,
      mutedUntil: null,
      principal: { _tag: "person", personId: person.personId },
    });
    yield* repo.updateChat({
      orgId: person.orgId,
      chatId: archived,
      archivedAt: "1970-01-02T00:00:00.000Z",
    });
    const left = AvalonChatId.make("chat_left");
    yield* repo.createChat({ ...direct, chatId: left, kind: "project_group", directKey: null });
    const leaving = yield* repo.addMember({
      orgId: person.orgId,
      chatId: left,
      memberId: AvalonMemberId.make("m_left"),
      role: "member",
      joinedAt: "1970-01-01T00:00:00.000Z",
      leftAt: null,
      mutedUntil: null,
      principal: { _tag: "person", personId: person.personId },
    });
    yield* repo.leaveChat({
      orgId: person.orgId,
      chatId: left,
      memberId: leaving.memberId,
      leftAt: "1970-01-02T00:00:00.000Z",
    });

    for (const chatId of [strangers, archived, left, AvalonChatId.make("chat_missing")]) {
      // Take the first beat only, so a watch that was wrongly accepted fails here, not by hanging.
      const fiber = yield* handlers["avalon.push.watch"]({ chatId }).pipe(
        Stream.runHead,
        Effect.exit,
        Effect.forkChild,
      );
      yield* TestClock.adjust("5 seconds");
      const exit = yield* Fiber.join(fiber);
      assert.isTrue(Exit.isFailure(exit), `watch of ${chatId} was accepted`);
      assert.include(Cause.squash((exit as Exit.Failure<unknown, unknown>).cause), {
        _tag: "AvalonPushError",
        reason: "not_member",
      });
      assert.isFalse(yield* presence.isWatching(sessionId, chatId));
    }

    const denied = yield* handlers["avalon.push.desktopNotices"]({
      orgId: AvalonOrgId.make("org-other"),
    }).pipe(Stream.runHead, Effect.flip);
    assert.include(denied, { _tag: "AvalonPushError", reason: "not_member" });
  }).pipe(Effect.provide(root)),
);

it.effect("counts someone at a computer only while its app reports recent input in view", () =>
  Effect.gen(function* () {
    const { services, person } = yield* seedDirect;
    const presence = Context.get(services, Presence.AvalonPushPresence);
    const active = presence.atComputer(person.orgId, person.personId);
    const using: ClientActivityReportInput = {
      clientId: "browser",
      clientKind: "web",
      visible: true,
      focused: true,
      recentlyInteracted: true,
      scopes: [],
      observedAt: DateTime.makeUnsafe(0),
    };
    yield* Effect.gen(function* () {
      const hear = yield* hearComputerActivity(session);
      const after = (report: Partial<ClientActivityReportInput>) =>
        Effect.andThen(hear({ ...using, ...report }), active);
      assert.isTrue(yield* after({}));
      assert.isFalse(yield* after({ recentlyInteracted: false }), "a tab left open");
      assert.isTrue(yield* after({ clientKind: "desktop-renderer" }));
      assert.isFalse(yield* after({ visible: false }), "a window out of view");
      assert.isFalse(yield* after({ clientKind: "mobile" }), "the phone app");
      assert.isTrue(yield* after({}));
    }).pipe(Effect.scoped);
    assert.isFalse(yield* active, "its connection closed");
  }).pipe(Effect.provide(root)),
);
