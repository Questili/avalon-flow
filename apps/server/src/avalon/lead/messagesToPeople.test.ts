import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { addJob, publishJobs } from "../spaceEngine/waits/jobs.testkit.ts";
import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { avalonSecretsTest } from "./layer.testkit.ts";
import { assert, it } from "@effect/vitest";
import {
  AuthAvalonChatScope,
  AuthSessionId,
  AuthStandardClientScopes,
  EnvironmentId,
  AvalonAgentId,
  AVALON_MESSAGE_BODY_MAX_LENGTH,
  AvalonChatId,
  type AvalonMessage,
  AvalonMessageId,
  AvalonMemoryItemId,
  type AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
  ProviderInstanceId,
  ThreadId,
  STORED_ID,
} from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { McpSchema, McpServer } from "effect/ai";

import { McpInvocationContext, type McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { AvalonAttachmentStore } from "../chat/AvalonAttachmentStore.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatService.ts";
import { AvalonGroups } from "../chat/AvalonGroups.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import { authorityLayer, startAgentWakeup } from "../chat/WakeupAuthority.testkit.ts";
import { withoutBackgroundLoops } from "../backgroundLoops.ts";
import * as Avalon from "../layer.ts";
import * as MemoryCache from "../memory/MemoryCache.ts";
import { AvalonApnsTransport, type AvalonApnsPush } from "../push/Apns.ts";
import { AvalonFcmTransport } from "../push/Fcm.ts";
import * as Push from "../push/AvalonPushSender.ts";
import * as PushDispatch from "../push/AvalonPushDispatch.ts";
import { AvalonPushDevices } from "../push/AvalonPushDevices.ts";
import { MemoryWriter } from "../memory/MemoryWriter.ts";
import * as ReplyBridge from "../reply/AvalonReplyBridge.ts";
import { agentServices } from "../mcp/AvalonChatToolkit.ts";
import { handlers as pulseHandlers, AvalonPulseToolkit } from "../pulse/mcp.ts";
import { handlers as workHandlers } from "../work/mcp/handlers.ts";
import { AvalonWorkToolkit } from "../work/mcp/tools.ts";
import * as AvalonToolGate from "../mcp/AvalonToolGate.ts";
import * as Handoff from "./Handoff.ts";
import { LeadMemory } from "./LeadMemory.ts";
import { AvalonLevelGate } from "./LevelGate.ts";
import { handlers as leadHandlers } from "./mcp/handlers.ts";
import { AvalonLeadToolkit } from "./mcp/tools.ts";
import { deliverHeld } from "../triggers/heldDelivery.ts";
import { movedNotices, tellHolding } from "../work/assignNotices.ts";
import { AvalonRecords } from "../work/AvalonRecords.ts";
import { AvalonFiles } from "../files/AvalonFiles.ts";
import * as OwnerWork from "../work/ownerWork.ts";
import { reholdAfter } from "../triggers/quietHold.ts";
import * as People from "../people/AvalonPeople.ts";
import { SessionStore } from "../../auth/SessionStore.ts";
import { SHARED_REFUSAL } from "./Audience.ts";
import { listedOnSharedThread } from "./SharedTools.ts";
import { stableStringify } from "@t3tools/shared/relaySigning";
import { sha256Hex } from "../shortHash.ts";
import * as Reach from "./Reach.ts";

const chief = AvalonAgentId.make("chief");
const threadId = ThreadId.make("chief-thread");
const providerInstanceId = ProviderInstanceId.make("codex");
const at = "2026-10-01T00:00:00.000Z";

/** `personId` has signed in to Avalon: a device session bound to them that is still live. */
const signIn = (orgId: string, personId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO auth_sessions (session_id, subject, scopes, method, issued_at, expires_at)
      VALUES (${`${personId}-session`}, ${personId}, '[]', 'bearer-access-token', ${at},
        '9999-12-31T00:00:00.000Z')`;
    yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
      VALUES (${`${personId}-session`}, ${orgId}, ${personId}, 0)`;
  });
const scope: McpInvocationScope = {
  environmentId: EnvironmentId.make("environment"),
  requestNamespace: "chief",
  issuedAt: 0,
  capabilities: new Set(),
  client: undefined,
  thread: { threadId, providerSessionId: "chief", providerInstanceId },
};
const client = McpSchema.McpServerClient.of({
  clientId: 1,
  clientCapabilities: {},
  clientInfo: { name: "test", version: "1" },
  protocolVersion: "2025-06-18",
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  },
  getClient: Effect.die("unused"),
});

// The tools as a lead's thread reaches them, with Avalon's own services behind them.
const avalonServices = (journal: string[]) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
      return Layer.mergeAll(
        Handoff.layer,
        ReplyBridge.layer.pipe(
          Layer.provide(
            Layer.mock(MemoryWriter)({
              appendJournal: (_org, _wake, lines) =>
                Effect.sync(() => {
                  journal.push(...lines);
                }),
            }),
          ),
        ),
        Layer.mock(LeadMemory)({
          defer: (_scope, input) =>
            Effect.succeed({
              itemId: AvalonMemoryItemId.make(`def-${input.what}`),
              scheduled: "reminder" as const,
            }),
          // Says which event reached it, so a test sees what the tool gate filled in.
          cancel: (_scope, input) =>
            Effect.succeed({
              itemId: input.itemId,
              outcome: "stopped" as const,
              title: input.sourceEventId,
            }),
        }),
      ).pipe(Layer.provideMerge(Layer.succeedContext(services)));
    }),
  );
/** What an agent's sends copied out of Files, in order. */
const storedCopies: Array<{ readonly name: string; readonly text: string }> = [];
const makeLayer = (journal: string[] = []) =>
  Layer.mergeAll(
    McpHttpServer.toolkitRegistration(AvalonLeadToolkit, leadHandlers),
    McpHttpServer.toolkitRegistration(AvalonPulseToolkit, pulseHandlers),
    McpHttpServer.toolkitRegistration(AvalonWorkToolkit, workHandlers),
    AvalonToolGate.layer,
  ).pipe(
    Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
    Layer.provideMerge(avalonServices(journal)),
    Layer.provideMerge(
      Layer.mock(ThreadManagement.ThreadManagementService)({
        streamDomainEvents: Stream.empty,
        getThreadShell: (id) => Effect.succeed({ ...liveThreadShell(id), providerInstanceId }),
      }),
    ),
    Layer.provideMerge(
      Avalon.layer.pipe(
        Layer.provide(avalonSecretsTest),
        Layer.provide(
          Layer.mock(AvalonAttachmentStore)({
            storePage: () => Effect.succeed(`${STORED_ID.attachmentDash}team-week-html`),
            storeUpload: (input) =>
              Effect.sync(() => {
                storedCopies.push({
                  name: input.name,
                  text: new TextDecoder().decode(input.bytes),
                });
                return {
                  type: "file" as const,
                  id: `${STORED_ID.attachmentDash}00000000-0000-4000-8000-${String(storedCopies.length).padStart(12, "0")}-md`,
                  name: input.name,
                  mimeType: input.mimeType,
                  sizeBytes: input.bytes.byteLength,
                };
              }),
            remove: () => Effect.void,
          }),
        ),
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
        Layer.provideMerge(environment),
      ),
    ),
    Layer.provideMerge(authorityLayer),
    Layer.provideMerge(avalonSecretsTest),
    Layer.provide(withoutBackgroundLoops),
  );

const layer = makeLayer();

/** A tool call exactly as the lead's provider sends it; its JSON answer, or its refusal. */
const call = Effect.fn("test.call")(function* (name: string, args: Record<string, unknown>) {
  const server = yield* McpServer.McpServer;
  // As the Avalon endpoint runs every call: its identity decides which tools a thread has.
  const identity = Context.get(
    Option.getOrThrow((yield* Avalon.AvalonServer).services),
    AvalonIdentity,
  );
  const result = yield* server
    .callTool({ name, arguments: args })
    .pipe(
      Effect.provideService(McpInvocationContext, scope),
      Effect.provideService(AvalonIdentity, identity),
      Effect.provideService(McpSchema.McpServerClient, client),
    );
  const text = result.content.find((item) => item.type === "text")?.text ?? "{}";
  return { ok: result.isError !== true, value: JSON.parse(text) as Record<string, unknown> };
});

/** Zoya's late copy, in a Space: what a check-in or a teammate may nudge her about. */
const lateCopy = Effect.fn("test.lateCopy")(function* (
  orgId: AvalonOrgId,
  by: string,
  roles: Parameters<typeof publishJobs>[2] = { zoya: "hand" },
) {
  yield* publishJobs(orgId, by, roles);
  return yield* addJob(orgId, by, {
    what: "Invented late copy",
    holder: "zoya",
    due: "2026-11-10",
  });
});

it.effect.each(["avalon_skip", "avalon_send"] as const)(
  "%s validates input and only successful results close the turn",
  (name) => {
    const journal: string[] = [];
    return Effect.gen(function* () {
      const server = yield* McpServer.McpServer;
      const identity = Context.get(
        Option.getOrThrow((yield* Avalon.AvalonServer).services),
        AvalonIdentity,
      );
      const words = "Tidewater Freight booked the loading slot.";
      const note = "a".repeat(280) + "b".repeat(60);
      const callEnding = (valid: boolean, update = false) =>
        server
          .callTool({
            name,
            arguments:
              name === "avalon_skip"
                ? { note: valid ? note : 1 }
                : {
                    text: update ? "Checking the loading slot." : words,
                    level: update ? "update" : valid ? "quiet" : "later",
                  },
          })
          .pipe(
            Effect.provideService(McpInvocationContext, scope),
            Effect.provideService(AvalonIdentity, identity),
            Effect.provideService(McpSchema.McpServerClient, client),
          );
      const sessionId = AuthSessionId.make("owner");
      yield* pairSession(sessionId);
      const [owner] = yield* identity.resolve({
        sessionId,
        subject: "browser",
        method: "browser-session-cookie",
        scopes: AuthStandardClientScopes,
      });
      const sql = yield* SqlClient.SqlClient;
      const orgId = owner!.orgId;
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES (${chief}, ${owner!.orgId}, 'Ada', 'lead', ${owner!.personId}, ${at})`;
      yield* identity.registerAgentThread({
        orgId: owner!.orgId,
        agentId: chief,
        threadId,
      });
      const chats = Context.get(
        Option.getOrThrow((yield* Avalon.AvalonServer).services),
        AvalonChatService,
      );
      const chat = yield* chats.createDirect(owner!, { orgId, agentId: chief });
      yield* sql`INSERT INTO avalon_leads (
      agent_id, org_id, name, level_since, thread_id, models_json, worker_projects_json, owner_chat_id
    ) VALUES (${chief}, ${orgId}, 'Ada', 0, ${threadId}, '{}', '[]', ${chat.chatId})`;
      const message =
        name === "avalon_send"
          ? yield* chats.send(owner!, {
              chatId: chat.chatId,
              body: "Is the loading slot booked?",
              clientMessageId: "loading-slot-question",
            })
          : undefined;
      const wakeupId = AvalonWakeupId.make(
        yield* startAgentWakeup({
          orgId,
          agentId: chief,
          threadId,
          ...(message === undefined ? {} : { message }),
        }),
      );
      const invalid = yield* Effect.flip(callEnding(false));
      assert.match(JSON.stringify(invalid), name === "avalon_skip" ? /note/ : /level/);
      const refused = yield* callEnding(true);
      assert.isTrue(refused.isError);
      assert.notProperty(refused._meta ?? {}, "claude/endTurn");
      assert.include(
        JSON.stringify(refused.content),
        name === "avalon_skip"
          ? "Nothing was ended: this turn is no longer running."
          : "Nothing was sent: this turn is no longer running.",
      );
      const bridge = yield* ReplyBridge.AvalonReplyBridge;
      yield* bridge.begin({ orgId, agentId: chief, wakeupId, threadId, startedAt: 0 });
      if (name === "avalon_send") {
        const progress = yield* callEnding(true, true);
        assert.isFalse(progress.isError);
        assert.notProperty(progress._meta ?? {}, "claude/endTurn");
        assert.deepStrictEqual(progress.content, [
          {
            type: "text",
            text: "Shown in the chat without a notification. Carry on; write your reply when the work is done.",
          },
        ]);
        assert.deepInclude(progress.structuredContent, { shown: true });
      }
      const ended = yield* callEnding(true);
      assert.isFalse(ended.isError);
      assert.deepStrictEqual(ended._meta, { "claude/endTurn": true });
      if (name === "avalon_skip") {
        assert.deepStrictEqual(ended.content, [
          { type: "text", text: "Nothing sent; this turn is over." },
        ]);
        assert.deepStrictEqual(journal, [`Skipped: ${note.slice(0, 280)}`]);
      } else {
        const [message] =
          yield* sql`SELECT message_id AS "messageId", body, silent FROM avalon_messages
        WHERE org_id = ${orgId} AND chat_id = ${chat.chatId} AND source_wakeup_id = ${wakeupId} ORDER BY seq DESC`;
        // A person started this turn, so its send rings whatever level it asked for.
        assert.deepStrictEqual(message, { messageId: message?.messageId, body: words, silent: 0 });
        assert.deepStrictEqual(
          JSON.parse(ended.content.find((part) => part.type === "text")!.text),
          {
            sent: true,
            messageId: message!.messageId,
          },
        );
      }
    }).pipe(Effect.provide(makeLayer(journal)));
  },
);

const rowsIn = (sql: SqlClient.SqlClient, orgId: AvalonOrgId, chatId: AvalonChatId) =>
  sql<{ author: string; body: string }>`SELECT author_kind AS author, body FROM avalon_messages
    WHERE org_id = ${orgId} AND chat_id = ${chatId} ORDER BY seq`;

const registerPushReader = Effect.fn("test.registerPushReader")(function* (
  orgId: AvalonOrgId,
  readerId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
  const token = "a".repeat(64);
  yield* sql`INSERT INTO avalon_push_devices (org_id, token, person_id, platform,
        aps_environment, session_id, created_at, updated_at, quiet_channel)
      VALUES (${orgId}, ${token}, ${readerId}, 'ios', 'development', ${`${readerId}-session`}, 0, 0, 1)`;
  const pushes: Array<AvalonApnsPush> = [];
  const push = Context.get(
    yield* Layer.build(
      Push.layer.pipe(
        Layer.fresh,
        Layer.provide(
          Layer.succeed(AvalonApnsTransport, {
            status: "ready",
            send: (payload) =>
              Effect.sync(() => {
                pushes.push(payload);
                return { status: 200, reason: undefined };
              }),
          }),
        ),
        Layer.provide(Layer.mock(AvalonFcmTransport)({ status: "unconfigured" })),
        Layer.provide(MemoryCache.layer),
        Layer.provide(environment),
        Layer.provide(Layer.succeedContext(services)),
      ),
    ),
    Push.AvalonPushSender,
  );
  assert.strictEqual(push.status, "ready");
  const devices = Context.get(services, AvalonPushDevices);
  assert.lengthOf(yield* devices.forPeople(orgId, [readerId]), 1);
  const notify = (notification: Push.AvalonPushNotification) =>
    push.notify(notification).pipe(Effect.tap(Fiber.join));
  const completed = yield* Queue.unbounded<Push.AvalonPushNotification>();
  yield* Layer.build(
    PushDispatch.layer.pipe(
      Layer.fresh,
      Layer.provide(
        Layer.succeed(Push.AvalonPushSender, {
          ...push,
          notify: (notification) =>
            push
              .notify(notification)
              .pipe(
                Effect.tap((fiber) =>
                  Fiber.join(fiber).pipe(Effect.andThen(Queue.offer(completed, notification))),
                ),
              ),
        }),
      ),
      Layer.provide(Layer.succeedContext(services)),
    ),
  );
  const dispatched = (matches: (notification: Push.AvalonPushNotification) => boolean) =>
    Stream.fromQueue(completed).pipe(Stream.filter(matches), Stream.runHead, Effect.asVoid);
  return { token, pushes, notify, dispatched };
});

type Phase = "day" | "night" | "urgent" | "off";
// Everyone here is on UTC, and quiet hours are 22:00 to 07:00. In "off" the teammates are in
// India and work Monday to Friday, 10:00 to 18:00 their time; it is Monday 18:30 there.
const START: Record<Phase, number> = {
  day: Date.UTC(2026, 10, 16, 12),
  night: Date.UTC(2026, 10, 15, 23, 30),
  urgent: Date.UTC(2026, 10, 15, 23, 30),
  off: Date.UTC(2026, 10, 16, 13),
};
/** When what was held is free to go: 07:00 UTC, or Tuesday 10:00 in India. */
const WAKE: Record<Phase, { at: number; clock: string }> = {
  day: { at: Date.UTC(2026, 10, 16, 7), clock: "07:00" },
  night: { at: Date.UTC(2026, 10, 16, 7), clock: "07:00" },
  urgent: { at: Date.UTC(2026, 10, 16, 7), clock: "07:00" },
  off: { at: Date.UTC(2026, 10, 17, 4, 30), clock: "10:00" },
};

// Ambermill, run 4 (16 Nov 2026): avalon_relay to a teammate was refused by the floor, and later in
// their quiet hours. Each route a message to a person takes, by the agent's tool call, through
// the gate, the chat service and the floor into their chat; in quiet hours, held until 07:00.
type PushCase = "relay" | "question" | "screen-task" | "self-task" | "hand-back" | "kept-task";
const routes = (phase: Phase, checkPush?: PushCase) =>
  // Set before Avalon's schedules start. Each route waits 11 minutes, so none answers a fresh message.
  Effect.andThen(
    TestClock.setTime(START[phase]),
    Effect.gen(function* () {
      const avalon = yield* Avalon.AvalonServer;
      const services = Option.getOrThrow(avalon.services);
      const identity = Context.get(services, AvalonIdentity);
      const chats = Context.get(services, AvalonChatService);
      const sql = yield* SqlClient.SqlClient;
      yield* pairSession(AuthSessionId.make("owner"));
      const [resolved] = yield* identity.resolve({
        sessionId: AuthSessionId.make("owner"),
        subject: "browser",
        method: "browser-session-cookie",
        scopes: AuthStandardClientScopes,
      });
      const owner = resolved!;
      const { orgId } = owner;
      yield* sql`INSERT INTO avalon_trigger_settings VALUES (${orgId}, 'UTC', '08:30', '18:30', '03:00',
          0, 1, '09:00', '{"from":"22:00","to":"07:00"}')
        ON CONFLICT (org_id) DO UPDATE SET time_zone = 'UTC'`;
      const later = TestClock.adjust("11 minutes");
      const urgent = phase === "urgent" ? { urgent: "Invented: the client demo is at 08:00" } : {};
      /** A relay as the agent sends it, a while after what it answers. */
      const relay = (args: Record<string, unknown>) =>
        Effect.andThen(later, call("avalon_relay", { ...args, ...urgent }));
      yield* sql`UPDATE avalon_people SET display_name = 'Rhea Kapoor' WHERE person_id = ${owner.personId}`;
      const hours =
        phase === "off"
          ? '{"days":[1,2,3,4,5],"start":"10:00","end":"18:00"}'
          : '{"days":[0,1,2,3,4,5,6],"start":"00:00","end":"23:59"}';
      const zone = phase === "off" ? "Asia/Kolkata" : "UTC";
      for (const [id, name, access] of [
        ["zoya", "Zoya Sheikh", "member"],
        ["arjun", "Arjun Rao", "member"],
        ["meera", "Meera Iyer", "co_owner"],
      ] as const) {
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
          access, time_zone, work_hours_json)
        VALUES (${id}, ${orgId}, ${id}, ${name}, ${at}, ${access}, ${zone}, ${hours})`;
        yield* signIn(orgId, id);
      }
      const person = (id: string) => ({
        _tag: "person" as const,
        orgId,
        personId: AvalonPersonId.make(id),
      });
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES (${chief}, ${orgId}, 'Chief of staff', 'lead', ${owner.personId}, ${at})`;
      yield* identity.registerAgentThread({ orgId, agentId: chief, threadId });
      const ownerChat = (yield* chats.createDirect(owner, { orgId, agentId: chief })).chatId;
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, thread_id, models_json,
        worker_projects_json, owner_chat_id, domain)
      VALUES (${chief}, ${orgId}, 'Chief of staff', 0, ${threadId}, '{}', '[]', ${ownerChat},
        'chief-of-staff')`;
      yield* sql`INSERT INTO avalon_team_agents (org_id, agent_id, set_by, set_at)
      VALUES (${orgId}, ${chief}, ${owner.personId}, 0)`;
      const direct = Effect.fn("test.direct")(function* (id: string) {
        return (yield* chats.createDirect(person(id), { orgId, agentId: chief })).chatId;
      });
      const zoyasChat = yield* direct("zoya");
      const meerasChat = yield* direct("meera");

      /** Someone writes; the lead wakes on it, as the queue claims it. Returns the event id. */
      const says = Effect.fn("test.says")(function* (
        who: typeof owner | ReturnType<typeof person>,
        chatId: AvalonChatId,
        body: string,
      ) {
        const message: AvalonMessage = yield* chats.send(who, {
          chatId,
          body,
          clientMessageId: body,
        });
        const wakeupId = yield* startAgentWakeup({ orgId, agentId: chief, threadId, message });
        return `event:${wakeupId}`;
      });
      /** The lead's own reply in the chat its turn answers, as the reply bridge posts it. */
      const replies = Effect.fn("test.replies")(function* (chatId: AvalonChatId, body: string) {
        const { agent, post } = yield* agentServices.pipe(
          Effect.provideService(McpInvocationContext, scope),
        );
        return yield* post(agent, { chatId, body, intent: "answer", clientMessageId: body });
      });
      const lastIn = (chatId: AvalonChatId) =>
        rowsIn(sql, orgId, chatId).pipe(Effect.map((rows) => rows.at(-1)));

      const arjunsChat = yield* direct("arjun");
      if (checkPush !== undefined) {
        const arjun = person("arjun");
        const { pushes, notify, dispatched } = yield* registerPushReader(orgId, arjun.personId);
        const release = deliverHeld(orgId, chats, { notify });
        const alerts = () =>
          pushes.map(({ payload }) => {
            const { aps } = payload as { aps: { alert?: { body: string }; sound?: string } };
            return [aps.alert?.body, aps.sound];
          });
        const expectRings = (bodies: ReadonlyArray<string>) =>
          assert.deepStrictEqual(
            alerts(),
            bodies.map((body) => [body, "default"]),
          );
        const expectQuiet = (bodies: ReadonlyArray<string>) =>
          assert.deepStrictEqual(
            alerts(),
            bodies.map((body) => [body, undefined]),
          );
        const posted = Effect.fn("test.posted")(function* (text: string) {
          const [row] = yield* sql<{
            messageId: AvalonMessageId;
            body: string;
          }>`SELECT message_id AS "messageId", body
            FROM avalon_messages WHERE chat_id = ${arjunsChat} AND instr(body, ${text}) > 0 AND status = 'posted'
            ORDER BY seq DESC LIMIT 1`;
          assert.isDefined(row, "Arjun can read the post immediately");
          yield* dispatched((n) => n._tag === "message" && n.messageId === row!.messageId);
          // The chat line keeps the key it opens by; what rings names the task alone.
          return row!.body.replace(/\bW-\d+ /, "");
        });

        if (checkPush === "relay") {
          const bodies: string[] = [];
          for (const [sender, chatId, text] of [
            [owner, ownerChat, "Please check the loading slot."],
            [owner, ownerChat, "Please confirm the delivery address."],
            [person("zoya"), zoyasChat, "Please verify the pallet count."],
          ] as const) {
            const sourceEventId = yield* says(sender, chatId, text);
            const result = yield* relay({ to: "Arjun", text, sourceEventId });
            assert.isTrue(result.ok, JSON.stringify(result.value));
            yield* posted(text);
            bodies.push(text);
          }
          const notices = (yield* rowsIn(sql, orgId, ownerChat)).filter(
            (row) => row.author === "system" && row.body.startsWith("Arjun Rao will be notified"),
          );
          assert.lengthOf(notices, 0);
          if (phase === "night" || phase === "off") expectQuiet(bodies);
          else expectRings(bodies);
          assert.strictEqual(yield* release, 0);
          return [];
        }

        if (checkPush === "question") {
          const question = "Can the delivery slot move to Thursday?";
          yield* says(owner, ownerChat, "Ask Arjun about the delivery slot.");
          const { agent } = yield* agentServices.pipe(
            Effect.provideService(McpInvocationContext, scope),
          );
          const widget = yield* Context.get(services, AvalonLevelGate).askTo(
            agent,
            arjun.personId,
            {
              chatId: arjunsChat,
              clientMessageId: "delivery-question",
              question,
              options: [{ label: "Yes" }, { label: "No" }],
              untilAnswered: true,
              requestedBy: { personId: owner.personId, chatId: ownerChat },
              ...(phase === "urgent" ? { urgent: true as const } : {}),
            },
            () => Effect.void,
          );
          assert.strictEqual(widget?.chatId, arjunsChat);
          yield* dispatched((n) => n._tag === "widget" && n.widgetId === widget?.widgetId);
          if (phase === "night" || phase === "off") expectQuiet([question]);
          else expectRings([question]);
          return [];
        }

        const runWork = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          effect.pipe(Effect.provide(Layer.succeedContext(services)));
        const title = "Check the delivery paperwork";
        const task = yield* runWork(
          OwnerWork.create([checkPush === "self-task" ? arjun : owner], {
            orgId,
            title,
            urgent: phase === "urgent",
            clientRequestId: "delivery-task",
          }),
        );
        if (checkPush === "self-task") {
          const wakeupId = yield* startAgentWakeup({
            orgId,
            agentId: chief,
            threadId,
            event: (base) => ({
              ...base,
              _tag: "pulse",
              provenance: { _tag: "system" },
              factKeys: [],
              origin: { agentId: chief, chatId: arjunsChat, personId: arjun.personId },
            }),
          });
          const row = yield* Context.get(services, AvalonRecords).get(orgId, task.key);
          assert.isDefined(row);
          yield* runWork(
            tellHolding({ orgId, agentId: chief, wakeupId }, movedNotices(undefined, row!)),
          );
          const body = yield* posted(title);
          if (phase === "night" || phase === "off") expectQuiet([body]);
          else expectRings([body]);
        } else if (checkPush === "hand-back" || checkPush === "kept-task") {
          const sourceEventId = yield* says(owner, ownerChat, "Give Arjun the delivery paperwork.");
          const given = yield* call("record_assign", {
            sourceEventId,
            tasks: [{ key: task.key, to: "Arjun Rao", reason: "He booked the slot" }],
          });
          assert.isTrue(given.ok, JSON.stringify(given.value));
          const body = yield* posted(title);
          if (checkPush === "hand-back")
            yield* runWork(OwnerWork.handBack([arjun], { orgId, key: task.key }));
          if (phase === "night" || phase === "off") expectQuiet([body]);
          else expectRings([body]);
        } else {
          yield* runWork(OwnerWork.assign([owner], { orgId, key: task.key, to: arjun }));
          const body = yield* posted(title);
          if (phase === "urgent") {
            expectRings([body]);
          } else {
            // Tasks-screen assignments coalesce for 1 minute before ringing.
            yield* TestClock.adjust("2 minutes");
            yield* release;
            assert.isNotEmpty(pushes);
          }
        }
        return [];
      }

      // The owner's setup turn: a project Arjun leads and two late tasks of Zoya's.
      const setup = yield* says(owner, ownerChat, "Set up the Lumen Grove work.");
      // Haiku 5.5 evals: 10 writes refused for a message id passed as the event. Avalon fills it in.
      const created = yield* call("record_create", {
        records: [
          { list: "projects", title: "Lumen Grove booking app", owner: "Arjun Rao" },
          { title: "Booking flow copy", owner: "Zoya Sheikh", due: "2026-11-10" },
          { title: "Clinic photo shortlist", owner: "Zoya Sheikh", due: "2026-11-12" },
        ],
      });
      assert.isTrue(created.ok, JSON.stringify(created.value));
      yield* lateCopy(orgId, owner.personId);
      const task = (created.value.records as ReadonlyArray<{ key: string }>)[1]!.key;
      const [made] = yield* sql<{ origin: string }>`SELECT origin_key AS origin
        FROM avalon_records WHERE org_id = ${orgId} AND key = ${task}`;
      assert.include(made?.origin, `:${setup}:`);

      const outcomes: Array<readonly [string, string]> = [];
      const held: Array<{ route: string; chatId: AvalonChatId; author: string; body: string }> = [];
      const copies = (chatId: AvalonChatId, expected: { author: string; body: string }) =>
        rowsIn(sql, orgId, chatId).pipe(
          Effect.map(
            (rows) =>
              rows.filter(
                (row) => row.author === expected.author && row.body.includes(expected.body),
              ).length,
          ),
        );
      /** It is in their chat now; or nothing is, it waits in the store, and the agent was told 07:00. */
      const arrived = Effect.fn("test.arrived")(function* (
        route: string,
        result: { ok: boolean; value: Record<string, unknown> },
        chatId: AvalonChatId,
        expected: { author: string; body: string },
      ) {
        const last = yield* lastIn(chatId);
        if (!result.ok) return outcomes.push([route, `refused: ${JSON.stringify(result.value)}`]);
        if (last?.author === expected.author && last.body.includes(expected.body))
          return outcomes.push([route, "arrived"]);
        const [waiting] = yield* sql`SELECT 1 FROM avalon_held_posts WHERE org_id = ${orgId}
          AND chat_id = ${chatId} AND delivered_at IS NULL AND instr(body, ${expected.body}) > 0`;
        const note = result.value.note;
        if (waiting === undefined || (yield* copies(chatId, expected)) > 0)
          return outcomes.push([route, `missing: ${JSON.stringify(last)}`]);
        if (typeof note === "string" && !note.includes(`${WAKE[phase].clock} their time`))
          return outcomes.push([route, `held, but the agent was told: ${note}`]);
        held.push({ route, chatId, ...expected });
        return outcomes.push([route, "held"]);
      });

      // Owner's chat → a teammate whose chat with the agent is empty.
      yield* sql`DELETE FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${arjunsChat}`;
      const ask = yield* says(owner, ownerChat, "Ask Arjun whether the booking app is on track.");
      yield* arrived(
        "owner's chat → teammate, empty chat",
        yield* relay({
          to: "Arjun",
          text: "Is the Lumen Grove booking app on track for the 30 Nov review?",
          sourceEventId: (yield* sql<{ messageId: string }>`SELECT json_extract(json, '$.messageId')
            AS "messageId" FROM avalon_events WHERE event_id = ${ask}`)[0]!.messageId,
        }),
        arjunsChat,
        { author: "agent", body: "on track for the 30 Nov review" },
      );

      // Owner's chat → a teammate the agent answered last.
      const zoyaAsks = yield* says(person("zoya"), zoyasChat, "Can the copy task move a week?");
      yield* replies(zoyasChat, "I've sent this to Rhea and will tell you what she decides.");
      yield* arrived(
        "teammate → owner",
        yield* relay({
          to: "Rhea Kapoor",
          text: "Can the booking flow copy move a week?",
          sourceEventId: zoyaAsks,
        }),
        ownerChat,
        { author: "agent", body: '"Can the booking flow copy move a week?"' },
      );
      const answer = yield* says(owner, ownerChat, "Yes, move it to 18 December.");
      yield* arrived(
        "due date change → holder",
        yield* call("record_update", { key: task, sourceEventId: answer, due: "2026-12-18" }),
        zoyasChat,
        { author: "system", body: `updated ${task} Booking flow copy` },
      );
      yield* arrived(
        "owner's answer → the teammate who asked, agent spoke last",
        yield* relay({
          to: "Zoya",
          text: "Rhea says yes: the booking flow copy is now due 18 December.",
          sourceEventId: answer,
        }),
        zoyasChat,
        { author: "agent", body: "now due 18 December" },
      );

      // Teammate → the lead of a project they work on.
      const toLead = yield* says(person("zoya"), zoyasChat, "Can Arjun review my copy first?");
      yield* arrived(
        "teammate → project lead",
        yield* relay({
          to: "Arjun Rao",
          text: "Could you review the booking flow copy before it ships?",
          sourceEventId: toLead,
        }),
        arjunsChat,
        { author: "agent", body: "review the booking flow copy" },
      );

      // Owner's chat → a teammate whose own message waits on the agent's reply: the relay posts,
      // and the reply she is owed still does.
      yield* chats.send(person("zoya"), {
        chatId: zoyasChat,
        body: "Also, where are the brand files?",
        clientMessageId: "brand-files",
      });
      const meeting = yield* says(owner, ownerChat, "Ask Zoya how the meeting went.");
      yield* arrived(
        "owner's chat → teammate, her reply pending",
        yield* relay({
          to: "Zoya Sheikh",
          text: "How did yesterday's booking-flow review with Lumen Grove go?",
          sourceEventId: meeting,
        }),
        zoyasChat,
        { author: "agent", body: "How did yesterday's booking-flow review" },
      );
      const owed = yield* chats.send(person("zoya"), {
        chatId: zoyasChat,
        body: "And the brand files?",
        clientMessageId: "brand-files-again",
      });
      yield* startAgentWakeup({ orgId, agentId: chief, threadId, message: owed });
      yield* replies(zoyasChat, "The brand files are in the shared drive under Lumen Grove.");
      yield* arrived("the teammate's own reply after a relay", { ok: true, value: {} }, zoyasChat, {
        author: "agent",
        body: "shared drive",
      });

      // A co-owner's chat → a teammate.
      const coOwner = yield* says(person("meera"), meerasChat, "Tell Arjun the client call moved.");
      yield* arrived(
        "co-owner's chat → teammate",
        yield* relay({
          to: "Arjun",
          text: "The Lumen Grove call moved to Thursday at 3 pm.",
          sourceEventId: coOwner,
        }),
        arjunsChat,
        { author: "agent", body: "moved to Thursday" },
      );

      // A check-in → a teammate: its nudge and its relay, one path.
      const checkIn = yield* startAgentWakeup({
        orgId,
        agentId: chief,
        threadId,
        event: (base) => ({
          ...base,
          _tag: "pulse",
          provenance: { _tag: "system" },
          factKeys: [],
          checkIn: {
            scheduleId: AvalonMemoryItemId.make("checkin-morning"),
            title: "Morning check-in",
            what: "Morning check-in.",
            slot: "2026-11-16T06:00:00.000Z",
          },
        }),
      });
      const pulse = yield* call("pulse_read", {});
      yield* later;
      const late = (pulse.value.facts as ReadonlyArray<{ key: string }>).find((fact) =>
        fact.key.startsWith("space_wait"),
      );
      assert.isDefined(late, JSON.stringify(pulse.value));
      yield* arrived(
        "check-in nudge → teammate",
        yield* call("pulse_nudge", {
          person: "Zoya Sheikh",
          factKey: late!.key,
          text: "The booking flow copy is past its date: is anything blocking it?",
        }),
        zoyasChat,
        { author: "agent", body: "is anything blocking it?" },
      );
      yield* arrived(
        "check-in relay → teammate",
        yield* relay({
          to: "Arjun Rao",
          text: "Morning: the booking app review is Thursday.",
          sourceEventId: `event:${checkIn}`,
        }),
        arjunsChat,
        { author: "agent", body: "review is Thursday" },
      );

      // Assignment and hand-back notices: Avalon's own rows, in the person's chat with the agent.
      const give = yield* says(owner, ownerChat, "Give the copy task to Arjun.");
      yield* later;
      yield* arrived(
        "assignment notice → new holder",
        yield* call("record_assign", {
          sourceEventId: give,
          tasks: [{ key: task, to: "Arjun Rao", reason: "Zoya is on leave" }],
        }),
        arjunsChat,
        { author: "system", body: `Rhea, via Chief of staff, gave you ${task}` },
      );
      // As the owner's own Tasks screen gives it: handed back, it goes to him, not the agent.
      yield* sql`UPDATE avalon_records SET assigned_by_person_id = ${owner.personId}, assigned_by_agent_id = NULL
        WHERE org_id = ${orgId} AND key = ${task}`;
      const handBack = yield* says(person("arjun"), arjunsChat, "I can't take the copy task.");
      yield* later;
      yield* arrived(
        "hand-back notice → who gave it",
        yield* call("record_hand_back", {
          key: task,
          sourceEventId: handBack,
          note: "No time before the release",
        }),
        ownerChat,
        { author: "system", body: `Arjun Rao handed ${task} Booking flow copy back` },
      );

      // A message to a person never takes a chat's floor: the agent answered Zoya twice, once each.
      const [run] = yield* sql<{ turns: number }>`SELECT agent_turns AS turns FROM avalon_floor_runs
      WHERE org_id = ${orgId} AND chat_id = ${zoyasChat} ORDER BY opened_at DESC, rowid DESC LIMIT 1`;
      assert.strictEqual(run?.turns, 1);

      // Whatever the hour, a relay answering what she wrote a few minutes ago goes now.
      yield* chats.send(person("zoya"), {
        chatId: zoyasChat,
        body: "Is Thursday's review still on?",
        clientMessageId: "review-on",
      });
      yield* TestClock.adjust("5 minutes");
      const fresh = yield* says(owner, ownerChat, "Tell Zoya the review is still on.");
      yield* arrived(
        "a relay answering her message from 5 minutes ago",
        yield* call("avalon_relay", {
          to: "Zoya",
          text: "Yes, Thursday's review is still on.",
          sourceEventId: fresh,
        }),
        zoyasChat,
        { author: "agent", body: "still on" },
      );

      // When they are free: each held message is in its chat once, Arjun's in the order sent.
      yield* TestClock.setTime(WAKE[phase].at - 60_000);
      assert.strictEqual(yield* deliverHeld(orgId, chats), 0);
      yield* TestClock.setTime(WAKE[phase].at);
      yield* deliverHeld(orgId, chats);
      assert.strictEqual(yield* deliverHeld(orgId, chats), 0);
      for (const one of held)
        outcomes.push([
          one.route,
          (yield* copies(one.chatId, one)) === 1 ? "arrived when free, once" : "not delivered once",
        ]);
      const messages = yield* rowsIn(sql, orgId, arjunsChat);
      const order = held
        .filter((one) => one.chatId === arjunsChat)
        .map((one) => messages.findIndex((row) => row.body.includes(one.body)));
      assert.deepStrictEqual(
        order,
        order.toSorted((a, b) => a - b),
      );

      return outcomes;
    }).pipe(Effect.provide(layer)),
  );

const ROUTES = [
  "owner's chat → teammate, empty chat",
  "teammate → owner",
  "due date change → holder",
  "owner's answer → the teammate who asked, agent spoke last",
  "teammate → project lead",
  "owner's chat → teammate, her reply pending",
  "the teammate's own reply after a relay",
  "co-owner's chat → teammate",
  "check-in nudge → teammate",
  "check-in relay → teammate",
  "assignment notice → new holder",
  "hand-back notice → who gave it",
  "a relay answering her message from 5 minutes ago",
];
/** Every route, `now` arriving at once and the rest held, then each of those delivered once. */
const expected = (now: ReadonlyArray<string>): Array<readonly [string, string]> => [
  ...ROUTES.map((route) => [route, now.includes(route) ? "arrived" : "held"] as const),
  ...ROUTES.filter((route) => !now.includes(route)).map(
    (route) => [route, "arrived when free, once"] as const,
  ),
];
it.effect("every route a message to a person takes arrives in their chat", () =>
  Effect.map(routes("day"), (outcomes) => assert.deepStrictEqual(outcomes, expected(ROUTES))),
);

it.effect(
  "in quiet hours, every route posts to chat immediately (quiet hours mute alerts only)",
  () =>
    Effect.map(routes("night"), (outcomes) => assert.deepStrictEqual(outcomes, expected(ROUTES))),
);

it.effect("in quiet hours, a message posts to chat immediately and sends no audible alert", () =>
  routes("night", "relay").pipe(Effect.asVoid),
);

it.effect("urgent relays and nudges both post immediately in quiet hours", () =>
  Effect.map(routes("urgent"), (outcomes) => assert.deepStrictEqual(outcomes, expected(ROUTES))),
);

it.effect("a teammate's direct message rings on Friday after the reader's working hours", () =>
  Effect.andThen(
    TestClock.setTime(Date.UTC(2026, 10, 13, 19)),
    Effect.gen(function* () {
      const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
      const { owner } = Context.get(services, AvalonIdentity);
      const { orgId } = owner;
      const groups = Context.get(services, AvalonGroups);
      const chats = Context.get(services, AvalonChatService);
      const sql = yield* SqlClient.SqlClient;
      const readerId = AvalonPersonId.make("arjun");
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
        access, time_zone, work_hours_json, quiet_hours_json)
      VALUES (${readerId}, ${orgId}, 'arjun', 'Arjun Rao', ${at}, 'member', 'UTC',
        '{"days":[1,2,3,4,5],"start":"09:00","end":"17:00"}', '{"from":"22:00","to":"07:00"}')`;
      yield* signIn(orgId, readerId);
      const { token, pushes, dispatched } = yield* registerPushReader(orgId, readerId);
      const { chatId } = yield* groups.withPerson([owner], { orgId, personId: readerId });
      const body = "Can you confirm the delivery address?";
      const { messageId } = yield* chats.send(owner, {
        chatId,
        body,
        clientMessageId: "friday-dm",
      });
      yield* dispatched((n) => n._tag === "message" && n.messageId === messageId);

      const held = yield* sql<{ kind: string }>`SELECT kind FROM avalon_held_posts
      WHERE org_id = ${orgId} AND person_id = ${readerId}`;
      assert.deepStrictEqual(
        {
          alerts: pushes.map((push) => {
            const { aps } = push.payload as { aps: { alert: { body: string }; sound?: string } };
            return { token: push.token, body: aps.alert?.body, sound: aps.sound };
          }),
          held: held.map((row) => row.kind),
        },
        { alerts: [{ token, body, sound: "default" }], held: [] },
      );
    }).pipe(Effect.provide(layer)),
  ),
);

it.effect("personal relays post immediately, ring at opening, and tell their sender once", () =>
  routes("off", "relay").pipe(Effect.asVoid),
);
it.effect("an urgent personal relay rings immediately", () =>
  routes("urgent", "relay").pipe(Effect.asVoid),
);

it.effect("an urgent LevelGate question rings during quiet hours", () =>
  routes("urgent", "question").pipe(Effect.asVoid),
);
it.effect("an ordinary LevelGate question posts now and rings when hours begin", () =>
  routes("off", "question").pipe(Effect.asVoid),
);
it.effect("an urgent Tasks-screen assignment rings during quiet hours", () =>
  routes("urgent", "screen-task").pipe(Effect.asVoid),
);
it.effect("an ordinary Tasks-screen assignment posts now and rings when hours begin", () =>
  routes("off", "screen-task").pipe(Effect.asVoid),
);
it.effect("a task notice from one's own turn does not ring at opening", () =>
  routes("off", "self-task").pipe(Effect.asVoid),
);
it.effect("an agent assignment handed back before opening does not ring at opening", () =>
  routes("off", "hand-back").pipe(Effect.asVoid),
);
it.effect("an agent assignment they still hold rings at opening", () =>
  routes("off", "kept-task").pipe(Effect.asVoid),
);

it.effect("outside their working hours, every route still posts immediately", () =>
  Effect.map(routes("off"), (outcomes) => assert.deepStrictEqual(outcomes, expected(ROUTES))),
);

it.effect("a visual in a teammate's chat goes only when everyone there may see its figures", () =>
  Effect.andThen(
    TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
    Effect.gen(function* () {
      const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
      const identity = Context.get(services, AvalonIdentity);
      const chats = Context.get(services, AvalonChatService);
      const sql = yield* SqlClient.SqlClient;
      yield* pairSession(AuthSessionId.make("owner"));
      const [resolved] = yield* identity.resolve({
        sessionId: AuthSessionId.make("owner"),
        subject: "browser",
        method: "browser-session-cookie",
        scopes: AuthStandardClientScopes,
      });
      const owner = resolved!;
      const { orgId } = owner;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
          access, time_zone)
        VALUES ('zoya', ${orgId}, 'zoya', 'Zoya Sheikh', ${at}, 'member', 'UTC')`;
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES (${chief}, ${orgId}, 'Chief of staff', 'lead', ${owner.personId}, ${at})`;
      yield* identity.registerAgentThread({ orgId, agentId: chief, threadId });
      const ownerChat = (yield* chats.createDirect(owner, { orgId, agentId: chief })).chatId;
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, thread_id, models_json,
          worker_projects_json, owner_chat_id, domain)
        VALUES (${chief}, ${orgId}, 'Chief of staff', 0, ${threadId}, '{}', '[]', ${ownerChat},
          'chief-of-staff')`;
      yield* sql`INSERT INTO avalon_team_agents (org_id, agent_id, set_by, set_at)
        VALUES (${orgId}, ${chief}, ${owner.personId}, 0)`;
      const zoya = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("zoya") };
      const zoyasChat = (yield* chats.createDirect(zoya, { orgId, agentId: chief })).chatId;
      const says = Effect.fn("test.says")(function* (
        who: typeof owner | typeof zoya,
        chatId: AvalonChatId,
        body: string,
      ) {
        const message: AvalonMessage = yield* chats.send(who, {
          chatId,
          body,
          clientMessageId: body,
        });
        return `event:${yield* startAgentWakeup({ orgId, agentId: chief, threadId, message })}`;
      });
      // An invoice only the owner sees: its sum is a figure Zoya may not read.
      const asked = yield* says(owner, ownerChat, "Track invoices");
      const setup = yield* call("record_create", {
        sourceEventId: asked,
        records: [{ list: "invoices", title: "Invented retainer", amount: "47,200" }],
      });
      assert.isTrue(setup.ok, JSON.stringify(setup.value));
      const visual = (title: string, figure: string) =>
        call("avalon_visual", {
          title,
          html: `<div><b>${title}</b><p>${figure}</p></div>`,
          height: 120,
        });
      yield* says(zoya, zoyasChat, "Show me my week as a picture");
      const mine = yield* visual("Your week", "7 tasks done, 2 waiting");
      assert.isTrue(mine.ok);
      assert.match(
        String(mine.value.figure),
        new RegExp(String.raw`${STORED_ID.figure}f_[A-Za-z0-9_-]{10}`),
      );
      // The result says where the person sees it, so the reply needs no marker of its own.
      assert.match(String(mine.value.next), /^Made\. The page shows under your reply/);
      const hidden = yield* visual("This month", "47200 billed");
      assert.isFalse(hidden.ok);
      assert.match(String(hidden.value.message), /not everyone in this chat may see/);
      const chart = (values: ReadonlyArray<number>, money: boolean) =>
        call("avalon_chart", {
          chart: "bar",
          title: "This week",
          unit: money ? { kind: "money", currency: "INR" } : { kind: "count" },
          labels: ["Mon", "Tue", "Wed"],
          series: [{ name: "Invoiced", values }],
        });
      const hiddenChart = yield* chart([4_720_000, 100, 200], true);
      assert.isFalse(hiddenChart.ok);
      assert.match(String(hiddenChart.value.message), /not everyone in this chat may see/);
      const previousShape = {
        chart: "bar",
        title: "This week",
        unit: { kind: "count" },
        labelType: "day",
        labels: ["2026-11-10", "2026-11-11", "2026-11-12"],
        series: [{ name: "Done", values: [7, 2, 1], color: "green" }],
        comparison: { name: "Previous", values: [3, 2, 1], color: "grey" },
        target: { name: "Goal", value: 5 },
        valueLabels: true,
        caption: "Tidewater Freight",
      };
      const shared = yield* call("avalon_chart", previousShape);
      assert.isTrue(shared.ok, String(shared.value.message));
      assert.match(
        String(shared.value.figure),
        new RegExp(String.raw`${STORED_ID.figure}f_[A-Za-z0-9_-]{10}`),
      );
      assert.match(String(shared.value.next), /^Made\. The chart shows under your reply/);

      const before = yield* sql`SELECT * FROM avalon_turn_figures ORDER BY figure_id`;
      const bad = yield* call("avalon_chart", {
        ...previousShape,
        title: "Misspelt series",
        series: [{ ...previousShape.series[0], colour: "green" }],
      }).pipe(Effect.result);
      assert.strictEqual(bad._tag, "Failure");
      if (bad._tag === "Failure")
        assert.strictEqual(
          bad.failure.message,
          `Invalid parameters for tool 'avalon_chart': Chart series takes no "colour"; pass one of: name, values, color.
  at ["series"][0]`,
        );
      assert.deepStrictEqual(
        yield* sql`SELECT * FROM avalon_turn_figures ORDER BY figure_id`,
        before,
      );

      const scatter = {
        chart: "scatter",
        title: "Length and cost",
        unit: { kind: "count" },
        scatter: {
          xName: "Miles",
          yName: "Cost",
          xUnit: { kind: "count" },
          series: [
            { name: "Trips", color: "purple", points: [{ x: 20, y: 1300, label: "Depot" }] },
          ],
        },
      };
      const { comparison: _comparison, ...bar } = previousShape;
      const colored = {
        ...bar,
        title: "Each day",
        colors: ["green", null, "amber"],
      };
      for (const input of [scatter, colored]) {
        const figure = yield* call("avalon_chart", input);
        assert.isTrue(figure.ok, String(figure.value.message));
        assert.match(
          String(figure.value.figure),
          new RegExp(String.raw`${STORED_ID.figure}f_[A-Za-z0-9_-]{10}`),
        );
      }

      const [turn] = yield* sql<{
        wakeupId: string;
      }>`SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups
        WHERE org_id = ${orgId} AND agent_id = ${chief} AND status = 'running'`;
      const lead = Option.getOrThrow(
        yield* identity.agentForWakeup({ orgId, wakeupId: AvalonWakeupId.make(turn!.wakeupId) }),
      );
      yield* chats.send(lead, {
        chatId: zoyasChat,
        body: "A few tasks this week.",
        clientMessageId: "shared-figure",
        placeReplyFigures: true,
        intent: "answer",
      });
      const history = yield* chats.history(zoya, { chatId: zoyasChat, beforeSeq: 99, limit: 20 });
      const replies = history.messages.filter((message) => message.author._tag === "agent");
      assert.lengthOf(replies, 1);
      assert.deepStrictEqual(
        replies[0]?.embeds?.map((embed) => embed._tag),
        ["visual", "chart", "chart", "chart"],
      );
    }).pipe(Effect.provide(layer)),
  ),
);

it.effect("a teammate sets a reminder for themselves, in their own chat, and nothing more", () =>
  Effect.andThen(
    TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
    Effect.gen(function* () {
      const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
      const identity = Context.get(services, AvalonIdentity);
      const chats = Context.get(services, AvalonChatService);
      const sql = yield* SqlClient.SqlClient;
      yield* pairSession(AuthSessionId.make("owner"));
      const [resolved] = yield* identity.resolve({
        sessionId: AuthSessionId.make("owner"),
        subject: "browser",
        method: "browser-session-cookie",
        scopes: AuthStandardClientScopes,
      });
      const owner = resolved!;
      const { orgId } = owner;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
          access, time_zone)
        VALUES ('zoya', ${orgId}, 'zoya', 'Zoya Sheikh', ${at}, 'member', 'UTC')`;
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES (${chief}, ${orgId}, 'Chief of staff', 'lead', ${owner.personId}, ${at})`;
      yield* identity.registerAgentThread({ orgId, agentId: chief, threadId });
      const ownerChat = (yield* chats.createDirect(owner, { orgId, agentId: chief })).chatId;
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, thread_id, models_json,
          worker_projects_json, owner_chat_id, domain)
        VALUES (${chief}, ${orgId}, 'Chief of staff', 0, ${threadId}, '{}', '[]', ${ownerChat},
          'chief-of-staff')`;
      yield* sql`INSERT INTO avalon_team_agents (org_id, agent_id, set_by, set_at)
        VALUES (${orgId}, ${chief}, ${owner.personId}, 0)`;
      const zoya = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("zoya") };
      const zoyasChat = (yield* chats.createDirect(zoya, { orgId, agentId: chief })).chatId;
      const message = yield* chats.send(zoya, {
        chatId: zoyasChat,
        body: "Remind me Friday at 10 to send the Lumen mockups",
        clientMessageId: "remind-friday",
      });
      const asked = `event:${yield* startAgentWakeup({ orgId, agentId: chief, threadId, message })}`;
      const defer = (args: Record<string, unknown>) =>
        call("avalon_defer", {
          what: "Send the Lumen mockups",
          due: "2026-11-20T10:00:00+00:00",
          onDue: "remind",
          chatId: zoyasChat,
          sourceEventId: asked,
          ...args,
        });
      // Listed on her turns, and hers, in her chat with the agent: set.
      assert.isTrue(listedOnSharedThread("avalon_defer"));
      const set = yield* defer({});
      assert.isTrue(set.ok, JSON.stringify(set.value));
      assert.strictEqual(set.value.itemId, "def-Send the Lumen mockups");
      // Self-wake check-backs in her own direct chat are allowed.
      for (const onDue of ["ask", "start"] as const) {
        const checkBack = yield* defer({ onDue, what: `Check back (${onDue})` });
        assert.isTrue(checkBack.ok, JSON.stringify(checkBack.value));
      }
      // Anything that would message someone else or reach another chat: refused.
      for (const other of [
        { chatId: ownerChat },
        { onDue: "chase" },
        { onDue: "ask", ask: "Owner" },
      ]) {
        const refused = yield* defer({ ...other, what: `Other ${JSON.stringify(other)}` }).pipe(
          Effect.flip,
        );
        assert.strictEqual(refused.message, SHARED_REFUSAL, JSON.stringify(other));
      }
      // Moving or cancelling one reaches LeadMemory, which lets through only her own.
      assert.isTrue(listedOnSharedThread("avalon_cancel"));
      assert.isTrue((yield* defer({ replaces: "def-Send the Lumen mockups" })).ok);
      assert.isTrue(
        (yield* call("avalon_cancel", {
          itemId: "def-Send the Lumen mockups",
          sourceEventId: asked,
        })).ok,
      );
      // An event from an earlier turn, such as the message that set it up, names this turn.
      const earlier = yield* call("avalon_cancel", {
        itemId: "def-Send the Lumen mockups",
        sourceEventId: "event:an-earlier-turn",
      });
      assert.strictEqual(earlier.value.title, asked);
    }).pipe(Effect.provide(layer)),
  ),
);

it.effect(
  "from a teammate's own chat, an agent nudges a colleague in the colleague's chat, never past a kept-apart pair",
  () =>
    Effect.andThen(
      TestClock.setTime(Date.UTC(2026, 10, 16, 10)),
      Effect.gen(function* () {
        const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
        const identity = Context.get(services, AvalonIdentity);
        const chats = Context.get(services, AvalonChatService);
        const sql = yield* SqlClient.SqlClient;
        yield* pairSession(AuthSessionId.make("owner"));
        const [resolved] = yield* identity.resolve({
          sessionId: AuthSessionId.make("owner"),
          subject: "browser",
          method: "browser-session-cookie",
          scopes: AuthStandardClientScopes,
        });
        const owner = resolved!;
        const { orgId } = owner;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
            access, time_zone)
          VALUES ('zoya', ${orgId}, 'zoya', 'Zoya Sheikh', ${at}, 'member', 'UTC'),
            ('dev', ${orgId}, 'dev', 'Dev Kulkarni', ${at}, 'member', 'UTC')`;
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES (${chief}, ${orgId}, 'Chief of staff', 'lead', ${owner.personId}, ${at})`;
        yield* identity.registerAgentThread({ orgId, agentId: chief, threadId });
        const ownerChat = (yield* chats.createDirect(owner, { orgId, agentId: chief })).chatId;
        yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, thread_id, models_json,
            worker_projects_json, owner_chat_id, domain)
          VALUES (${chief}, ${orgId}, 'Chief of staff', 0, ${threadId}, '{}', '[]', ${ownerChat},
            'chief-of-staff')`;
        yield* sql`INSERT INTO avalon_team_agents (org_id, agent_id, set_by, set_at)
          VALUES (${orgId}, ${chief}, ${owner.personId}, 0)`;
        const says = Effect.fn("test.says")(function* (
          who: {
            readonly _tag: "person";
            readonly orgId: AvalonOrgId;
            readonly personId: AvalonPersonId;
          },
          chatId: AvalonChatId,
          body: string,
        ) {
          const message = yield* chats.send(who, { chatId, body, clientMessageId: body });
          return `event:${yield* startAgentWakeup({ orgId, agentId: chief, threadId, message })}`;
        });
        const dev = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("dev") };
        const zoya = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("zoya") };
        const devsChat = (yield* chats.createDirect(dev, { orgId, agentId: chief })).chatId;
        const zoyasChat = (yield* chats.createDirect(zoya, { orgId, agentId: chief })).chatId;
        const setup = yield* says(owner, ownerChat, "Set up the brochure work.");
        const created = yield* call("record_create", {
          sourceEventId: setup,
          records: [{ title: "Invented brochure copy", owner: "Zoya Sheikh", due: "2026-11-10" }],
        });
        assert.isTrue(created.ok, JSON.stringify(created.value));
        // Dev opens every job, so the late one is a fact both of them see.
        const job = yield* lateCopy(orgId, owner.personId, { dev: "crew", zoya: "hand" });
        yield* says(owner, ownerChat, "Don’t remind me about the brochure copy until Friday.");
        const [open] = (yield* call("pulse_read", {})).value.facts as ReadonlyArray<{
          key: string;
        }>;
        const hold = yield* call("pulse_handle", {
          factKey: open!.key,
          action: "set_aside",
          until: "2026-11-20",
        });
        assert.isTrue(hold.ok, JSON.stringify(hold.value));
        const mine = yield* call("pulse_read", {});
        assert.include(JSON.stringify(mine.value.held), job);
        assert.notInclude(JSON.stringify(mine.value.facts), "Invented late copy");
        yield* says(dev, devsChat, "Nudge Zoya about the brochure copy, the printer is waiting.");
        const facts = (yield* call("pulse_read", {})).value.facts as ReadonlyArray<{ key: string }>;
        const late = facts.find((fact) => fact.key.startsWith("space_wait"));
        assert.isDefined(late, JSON.stringify(facts));
        const nudge = call("pulse_nudge", {
          person: "Zoya Sheikh",
          factKey: late!.key,
          text: "The brochure copy is past its date and the printer is waiting: is anything blocking it?",
        });
        // A pair the owner kept apart: no nudge from one to the other.
        const apart = (restricted: boolean) =>
          Reach.setLimit({
            orgId,
            by: owner.personId,
            a: Reach.person(AvalonPersonId.make("dev")),
            b: Reach.person(AvalonPersonId.make("zoya")),
            restricted,
          });
        yield* apart(true);
        const refused = yield* nudge.pipe(
          Effect.map((result) => `${result.ok} ${JSON.stringify(result.value)}`),
          Effect.catch((error) => Effect.succeed(String(error.message))),
        );
        assert.include(refused, "can't message Zoya Sheikh");
        yield* apart(false);
        const sent = yield* nudge;
        assert.isTrue(sent.ok, JSON.stringify(sent.value));
        const inHers = yield* sql<{ body: string }>`SELECT body FROM avalon_messages
          WHERE org_id = ${orgId} AND chat_id = ${zoyasChat} AND author_kind = 'agent'
          UNION ALL SELECT body FROM avalon_held_posts WHERE org_id = ${orgId} AND chat_id = ${zoyasChat}`;
        assert.isTrue(
          inHers.some((row) => row.body.includes("printer is waiting")),
          JSON.stringify(inHers),
        );
        // Shown as asked by Dev, the way a relay is.
        const [asked] = yield* sql<{
          relay: string | null;
        }>`SELECT json_extract(relay_json, '$.personId') AS relay
          FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${zoyasChat}
            AND body LIKE '%printer is waiting%'
          UNION ALL SELECT json_extract(relay_json, '$.personId') FROM avalon_held_posts
            WHERE org_id = ${orgId} AND chat_id = ${zoyasChat} AND body LIKE '%printer is waiting%'`;
        assert.strictEqual(asked?.relay, "dev");

        // Owner-only money and entries neither of them may read: a guess at one is answered
        // exactly as a made-up one, so the words learn nothing about what exists.
        yield* sql`INSERT OR IGNORE INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
          VALUES (${orgId}, 'invoices', 'Invoices', 'INV', 1, 0)`;
        for (const [id, list, key, title, sensitive, minor] of [
          ["r-inv-77", "invoices", "INV-77", "Invented harbour invoice", 0, 12_500_000],
          ["r-w-90", "work", "W-90", "Invented Juniper settlement", 1, null],
        ] as const)
          yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, state,
              owner_kind, owner_id, sensitive, marked_by_person_id, amount_minor, currency,
              fields_json, created_by_kind, created_by_id, origin_key, created_at, updated_at)
            VALUES (${orgId}, ${id}, ${list}, ${key}, ${title}, 'open', 'person', ${owner.personId},
              ${sensitive}, ${sensitive === 1 ? owner.personId : null}, ${minor},
              ${minor === null ? null : "INR"}, '{}', 'person', ${owner.personId}, ${id}, 0, 0)`;
        yield* sql`INSERT INTO avalon_record_payments (org_id, payment_id, record_id, amount_minor,
            currency, paid_on, origin_key, created_at, created_by_kind, created_by_id)
          VALUES (${orgId}, 'pay-1', 'r-inv-77', 4_321_000, 'INR', '2026-11-10', 'pay-1', 0, 'person',
            ${owner.personId})`;
        const answer = (text: string) =>
          Effect.gen(function* () {
            // Each on a day of its own, so the day's one nudge never decides the answer.
            yield* TestClock.adjust("1 day");
            return yield* call("pulse_nudge", {
              person: "Zoya Sheikh",
              factKey: late!.key,
              text,
            }).pipe(
              Effect.map((result) =>
                result.ok ? "sent" : `refused ${String(result.value.message ?? "")}`,
              ),
              Effect.catch((error) => Effect.succeed(`refused ${String(error.message)}`)),
            );
          });
        const madeUp = yield* answer("Please look at INV-999 and the Walrus picnic, about 98765.");
        assert.strictEqual(madeUp, "sent");
        for (const guess of [
          "Please look at INV-77 today.",
          "It is about 43210 for the printer.",
          "Is the Invented Juniper settlement blocking it?",
          "Please look at INV-999 today.",
          "It is about 98765 for the printer.",
          "Is the Invented Walrus picnic blocking it?",
        ])
          assert.strictEqual(yield* answer(guess), madeUp, guess);
        // A written sum is refused in one sentence, the same for a real sum and a made-up one.
        const realSum = yield* answer("It is ₹1,25,000 for the printer.");
        assert.strictEqual(yield* answer("It is ₹9,87,650 for the printer."), realSum);
        assert.include(realSum, "those words carry something they may not read");
        // What both of them read still goes.
        assert.strictEqual(yield* answer("The Invented brochure copy is late."), "sent");
        // The refusal is a block on record, as every other one is.
        assert.isAbove(
          (yield* sql`SELECT 1 FROM avalon_gate_hits WHERE org_id = ${orgId} AND rule = 'level.unreadable'`)
            .length,
          0,
        );

        // Owner-level fields on rows Dev does see, with Clients on and Money off: a client's terms,
        // tax details and address, and the value of a deal that isn't his. A right guess at any of
        // them is answered exactly as a wrong one, by a nudge and by a relay alike.
        yield* sql`UPDATE avalon_people SET sees_clients = 1, sees_money = 0 WHERE person_id = 'dev'`;
        yield* sql`UPDATE avalon_people SET sees_clients = 0, sees_money = 0 WHERE person_id = 'zoya'`;
        yield* sql`INSERT OR IGNORE INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
          VALUES (${orgId}, 'clients', 'Clients', 'C', 1, 0), (${orgId}, 'deals', 'Deals', 'DL', 1, 0)`;
        yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, state,
            owner_kind, owner_id, fields_json, created_by_kind, created_by_id, origin_key,
            created_at, updated_at)
          VALUES (${orgId}, 'r-c-80', 'clients', 'C-80', 'Invented Tallmoor Freight', 'open',
            'person', 'dev', ${JSON.stringify({
              terms: "Invented retainer 75000 a month",
              gstin: "27ABCDE1234F1Z5",
              placeOfSupply: "Invented Province",
              address: "2 Harbour Road",
            })}, 'person', ${owner.personId}, 'r-c-80', 0, 0)`;
        yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, state,
            owner_kind, owner_id, party_id, amount_minor, currency, fields_json, created_by_kind,
            created_by_id, origin_key, created_at, updated_at)
          VALUES (${orgId}, 'r-d-80', 'deals', 'D-80', 'Invented Tallmoor renewal', 'open',
            'person', ${owner.personId}, 'r-c-80', 64_000_000, 'INR', '{}', 'person',
            ${owner.personId}, 'r-d-80', 0, 0)`;
        const pairs = [
          ["Is it about 75000 now?", "Is it about 98765 now?"],
          ["Invented retainer 75000 a month, right?", "Invented retainer 12345 a week, right?"],
          ["Their number is 27ABCDE1234F1Z5.", "Their number is 29ZZZZZ9999Z9Z9."],
          ["It ships to Invented Province.", "It ships to Invented Prairie."],
          ["It goes to 2 Harbour Road.", "It goes to 9 Pier Lane."],
          ["The renewal is about 640000.", "The renewal is about 123456."],
        ] as const;
        for (const [right, wrong] of pairs)
          assert.strictEqual(yield* answer(right), yield* answer(wrong), right);
        const relayed = (text: string) =>
          Effect.gen(function* () {
            const asked = yield* says(dev, devsChat, `Tell Zoya: ${text}`);
            return yield* call("avalon_relay", {
              to: "Zoya Sheikh",
              text,
              sourceEventId: asked,
            }).pipe(
              Effect.map((result) =>
                result.ok ? "sent" : `refused ${String(result.value.message ?? "")}`,
              ),
              Effect.catch((error) => Effect.succeed(`refused ${String(error.message)}`)),
            );
          });
        for (const [right, wrong] of pairs)
          assert.strictEqual(yield* relayed(right), yield* relayed(wrong), right);

        // Two of them asked in one turn: the nudge names both, in the same words a relay uses.
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
            access, time_zone)
          VALUES ('priya', ${orgId}, 'priya', 'Priya Rao', ${at}, 'member', 'UTC')`;
        yield* (yield* spaceStore()).setRoles(orgId, {
          space: "jobs",
          person: "priya",
          roles: ["crew"],
          by: owner.personId,
        });
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
          VALUES ('brochure-crew', ${orgId}, 'team_group', 'Brochure crew', 0, ${at})`;
        for (const [member, kind, who] of [
          ["crew-dev", "person", "dev"],
          ["crew-priya", "person", "priya"],
          ["crew-chief", "agent", chief],
        ] as const)
          yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
              person_id, agent_id, role, joined_at)
            VALUES (${member}, ${orgId}, 'brochure-crew', ${kind}, ${kind === "person" ? who : null},
              ${kind === "agent" ? who : null}, ${member === "crew-dev" ? "owner" : "member"}, ${at})`;
        const crew = AvalonChatId.make("brochure-crew");
        const priya = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("priya") };
        const second = yield* chats.send(priya, {
          chatId: crew,
          body: "Yes, nudge her please.",
          clientMessageId: "priya-too",
        });
        yield* says(dev, crew, "Nudge Zoya about the brochure copy.");
        const [turn] = yield* sql<{ wakeupId: string }>`SELECT wakeup_id AS "wakeupId"
          FROM avalon_events WHERE org_id = ${orgId} AND json_extract(json, '$.chatId') = ${crew}
            AND wakeup_id IS NOT NULL ORDER BY received_at DESC LIMIT 1`;
        yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
            received_at, queued_at, state, wakeup_id)
          VALUES ('priya-too-event', ${orgId}, ${chief}, 'chat.message', 'P0', ${JSON.stringify({
            _tag: "chat.message",
            chatId: crew,
            messageId: second.messageId,
          })}, 0, 0, 'claimed', ${turn!.wakeupId})`;
        yield* TestClock.adjust("1 day");
        const both = yield* call("pulse_nudge", {
          person: "Zoya Sheikh",
          factKey: late!.key,
          text: "The brochure copy is late; the printer is waiting on it.",
        });
        assert.isTrue(both.ok, JSON.stringify(both.value));
        const [named] = yield* sql<{
          name: string | null;
        }>`SELECT json_extract(relay_json, '$.personName') AS name
          FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${zoyasChat}
            AND body LIKE '%printer is waiting on it%'
          UNION ALL SELECT json_extract(relay_json, '$.personName') FROM avalon_held_posts
            WHERE org_id = ${orgId} AND chat_id = ${zoyasChat} AND body LIKE '%printer is waiting on it%'`;
        assert.strictEqual(named?.name, "Dev Kulkarni and Priya Rao");

        // Priya, with Money on, asks alone in the crew Dev reads without it: a relay is judged by
        // what both of them may read, so a refusal never tells Dev a figure is real.
        yield* sql`UPDATE avalon_people SET sees_money = 1 WHERE person_id = 'priya'`;
        // An invoice under the project she leads: hers to see with Money on, not Dev's or Zoya's.
        yield* sql`INSERT OR IGNORE INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
          VALUES (${orgId}, 'invoices', 'Invoices', 'INV', 1, 0), (${orgId}, 'projects', 'Projects', 'P', 1, 0)`;
        yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, state,
            owner_kind, owner_id, fields_json, created_by_kind, created_by_id, origin_key,
            created_at, updated_at)
          VALUES (${orgId}, 'r-p-80', 'projects', 'P-80', 'Invented Tallmoor fit-out', 'open',
            'person', 'priya', '{}', 'person', ${owner.personId}, 'r-p-80', 0, 0)`;
        yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, state,
            owner_kind, owner_id, project_id, amount_minor, currency, fields_json, created_by_kind,
            created_by_id, origin_key, created_at, updated_at)
          VALUES (${orgId}, 'r-inv-80', 'invoices', 'INV-80', 'Invented Tallmoor freight', 'open',
            'person', ${owner.personId}, 'r-p-80', 4_321_000, 'INR', '{}', 'person',
            ${owner.personId}, 'r-inv-80', 0, 0)`;
        const fromCrew = (text: string) =>
          Effect.gen(function* () {
            const asked = yield* says(priya, crew, `Tell Zoya: ${text}`);
            return yield* call("avalon_relay", {
              to: "Zoya Sheikh",
              text,
              sourceEventId: asked,
            }).pipe(
              Effect.map((result) =>
                result.ok ? "sent" : `refused ${String(result.value.message ?? "")}`,
              ),
              Effect.catch((error) => Effect.succeed(`refused ${String(error.message)}`)),
            );
          });
        assert.strictEqual(
          yield* fromCrew("The freight came to 43210."),
          yield* fromCrew("The freight came to 12345."),
        );
      }).pipe(Effect.provide(layer)),
    ),
);

it.effect("a held message follows its reader's changed clock", () =>
  Effect.andThen(
    // Monday 18:30 in India: Zoya, there, works 10:00 to 18:00, so a relay waits for Tuesday.
    TestClock.setTime(Date.UTC(2026, 10, 16, 13)),
    Effect.gen(function* () {
      const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
      const identity = Context.get(services, AvalonIdentity);
      const chats = Context.get(services, AvalonChatService);
      const sql = yield* SqlClient.SqlClient;
      yield* pairSession(AuthSessionId.make("owner"));
      const [resolved] = yield* identity.resolve({
        sessionId: AuthSessionId.make("owner"),
        subject: "browser",
        method: "browser-session-cookie",
        scopes: AuthStandardClientScopes,
      });
      const owner = resolved!;
      const { orgId } = owner;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
          access, time_zone, work_hours_json)
        VALUES ('zoya', ${orgId}, 'zoya', 'Zoya Sheikh', ${at}, 'member', 'Asia/Kolkata',
          '{"days":[1,2,3,4,5],"start":"10:00","end":"18:00"}')`;
      yield* signIn(orgId, "zoya");
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES (${chief}, ${orgId}, 'Chief of staff', 'lead', ${owner.personId}, ${at})`;
      yield* identity.registerAgentThread({ orgId, agentId: chief, threadId });
      const ownerChat = (yield* chats.createDirect(owner, { orgId, agentId: chief })).chatId;
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, thread_id, models_json,
          worker_projects_json, owner_chat_id, domain)
        VALUES (${chief}, ${orgId}, 'Chief of staff', 0, ${threadId}, '{}', '[]', ${ownerChat},
          'chief-of-staff')`;
      yield* sql`INSERT INTO avalon_team_agents (org_id, agent_id, set_by, set_at)
        VALUES (${orgId}, ${chief}, ${owner.personId}, 0)`;
      const zoya = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("zoya") };
      yield* chats.createDirect(zoya, { orgId, agentId: chief });
      const says = Effect.fn("test.says")(function* (body: string) {
        const message = yield* chats.send(owner, {
          chatId: ownerChat,
          body,
          clientMessageId: body,
        });
        return `event:${yield* startAgentWakeup({ orgId, agentId: chief, threadId, message })}`;
      });
      const deliverAt = sql<{ at: number }>`SELECT deliver_at AS at FROM avalon_held_posts
        WHERE org_id = ${orgId} AND person_id = 'zoya' AND delivered_at IS NULL`;
      const ask = yield* says("Tell Zoya the review moved to Thursday.");
      const sent = yield* call("avalon_relay", {
        to: "Zoya",
        text: "The review moved to Thursday.",
        sourceEventId: ask,
      });
      assert.isTrue(sent.ok, JSON.stringify(sent.value));
      // Working hours and away do not withhold messages; relays post immediately.
      assert.deepStrictEqual(yield* deliverAt, []);
      // A long relay goes whole: past the old 2,000 characters, nothing is refused or cut.
      const notes = `${"Invented review note. ".repeat(150)}Last line.`;
      const longAsk = yield* says("Tell Zoya all the review notes.");
      const long = yield* call("avalon_relay", { to: "Zoya", text: notes, sourceEventId: longAsk });
      assert.isTrue(long.ok, JSON.stringify(long.value));
      const [posted] = yield* sql<{ body: string }>`SELECT body FROM avalon_messages
        WHERE org_id = ${orgId} AND body LIKE '%Last line.%'`;
      assert.isAbove(notes.length, 2_000);
      assert.include(posted?.body ?? "", notes);
      yield* says("Zoya is in London now.");
      const moved = yield* call("people_update", {
        person: "Zoya Sheikh",
        timeZone: "Europe/London",
      });
      assert.isTrue(moved.ok, JSON.stringify(moved.value));
      const zoyaId = AvalonPersonId.make("zoya");
      const setAway = (day: string | null) =>
        reholdAfter(
          orgId,
          zoyaId,
          sql`UPDATE avalon_people SET away_until = ${day} WHERE person_id = ${zoyaId}`,
        );
      yield* setAway("2026-11-19");
      const signed = yield* says("Tell Zoya the client signed.");
      const away = yield* call("avalon_relay", {
        to: "Zoya",
        text: "The client signed.",
        sourceEventId: signed,
      });
      assert.isTrue(away.ok, JSON.stringify(away.value));
      assert.deepStrictEqual(yield* deliverAt, []);
      yield* setAway(null);
    }).pipe(Effect.provide(layer)),
  ),
);

// An urgent resend still replaces legacy held chat lines for the same asking chat.
it.effect("an urgent message replaces what the agent held for them from the same chat", () =>
  Effect.andThen(
    // Monday 18:30 in India: Zoya is marked away through Monday, so her relay waits for Tuesday.
    TestClock.setTime(Date.UTC(2026, 10, 16, 13)),
    Effect.gen(function* () {
      const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
      const identity = Context.get(services, AvalonIdentity);
      const chats = Context.get(services, AvalonChatService);
      const sql = yield* SqlClient.SqlClient;
      yield* pairSession(AuthSessionId.make("owner"));
      const [resolved] = yield* identity.resolve({
        sessionId: AuthSessionId.make("owner"),
        subject: "browser",
        method: "browser-session-cookie",
        scopes: AuthStandardClientScopes,
      });
      const owner = resolved!;
      const { orgId } = owner;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
          access, time_zone, work_hours_json, away_until)
        VALUES ('zoya', ${orgId}, 'zoya', 'Zoya Sheikh', ${at}, 'member', 'Asia/Kolkata',
          '{"days":[1,2,3,4,5],"start":"10:00","end":"18:00"}', '2026-11-17')`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
          access, time_zone)
        VALUES ('meera', ${orgId}, 'meera', 'Meera Iyer', ${at}, 'co_owner', 'Asia/Kolkata')`;
      yield* signIn(orgId, "zoya");
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES (${chief}, ${orgId}, 'Chief of staff', 'lead', ${owner.personId}, ${at})`;
      yield* identity.registerAgentThread({ orgId, agentId: chief, threadId });
      const ownerChat = (yield* chats.createDirect(owner, { orgId, agentId: chief })).chatId;
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, thread_id, models_json,
          worker_projects_json, owner_chat_id, domain)
        VALUES (${chief}, ${orgId}, 'Chief of staff', 0, ${threadId}, '{}', '[]', ${ownerChat},
          'chief-of-staff')`;
      yield* sql`INSERT INTO avalon_team_agents (org_id, agent_id, set_by, set_at)
        VALUES (${orgId}, ${chief}, ${owner.personId}, 0)`;
      const person = (id: string) => ({
        _tag: "person" as const,
        orgId,
        personId: AvalonPersonId.make(id),
      });
      const zoyasChat = (yield* chats.createDirect(person("zoya"), { orgId, agentId: chief }))
        .chatId;
      const meerasChat = (yield* chats.createDirect(person("meera"), { orgId, agentId: chief }))
        .chatId;
      const says = Effect.fn("test.says")(function* (
        who: typeof owner | ReturnType<typeof person>,
        chatId: AvalonChatId,
        body: string,
      ) {
        const message = yield* chats.send(who, { chatId, body, clientMessageId: body });
        return `event:${yield* startAgentWakeup({ orgId, agentId: chief, threadId, message })}`;
      });
      const waiting = sql<{ body: string }>`SELECT body FROM avalon_held_posts
        WHERE org_id = ${orgId} AND person_id = 'zoya' AND delivered_at IS NULL ORDER BY held_at`;
      const inHerChat = (text: string) =>
        sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_messages
          WHERE org_id = ${orgId} AND chat_id = ${zoyasChat} AND body = ${text}`.pipe(
          Effect.map((rows) => rows[0]!.n),
        );

      // A message with the pointers asked for is well past a line; only past what one chat
      // message carries is it refused.
      const pointers = Array.from(
        { length: 9 },
        (_, n) => `Pointer ${n + 1}: open Tasks, pick the Lumen Grove brochure, and add a note.`,
      ).join(" ");
      assert.isAbove(pointers.length, 600);
      const ask = yield* says(owner, ownerChat, "Give Zoya some pointers for using Avalon Flow.");
      const tooLong = yield* Effect.flip(
        call("avalon_relay", {
          to: "Zoya",
          text: "x".repeat(AVALON_MESSAGE_BODY_MAX_LENGTH + 1),
          sourceEventId: ask,
        }),
      );
      assert.include(
        tooLong.message,
        `text is ${AVALON_MESSAGE_BODY_MAX_LENGTH + 1} characters; at most ${AVALON_MESSAGE_BODY_MAX_LENGTH}`,
      );
      // Seed legacy rows already held in avalon_held_posts from an older build: one from the owner's
      // chat, and one from Meera's chat.
      const askWakeup = ask.replace(/^event:/, "");
      const meeras = yield* says(person("meera"), meerasChat, "Tell Zoya the call moved.");
      const meeraWakeup = meeras.replace(/^event:/, "");
      const deliverAtMs = Date.UTC(2026, 10, 17, 4, 30);
      yield* sql`INSERT INTO avalon_held_posts (hold_id, org_id, chat_id, person_id, kind, body,
          audience, held_at, deliver_at, agent_id)
        VALUES ('legacy-owner', ${orgId}, ${zoyasChat}, 'zoya', ${`${STORED_ID.relay}${askWakeup}:1`},
            ${pointers}, 'chat', ${Date.UTC(2026, 10, 16, 13)}, ${deliverAtMs}, ${chief}),
          ('legacy-meera', ${orgId}, ${zoyasChat}, 'zoya', ${`${STORED_ID.relay}${meeraWakeup}:1`},
            'The Lumen Grove call moved to Thursday.', 'chat', ${Date.UTC(2026, 10, 16, 13) + 1},
            ${deliverAtMs}, ${chief})`;
      assert.deepStrictEqual(yield* waiting, [
        { body: pointers },
        { body: "The Lumen Grove call moved to Thursday." },
      ]);
      const now = yield* says(owner, ownerChat, "Alert her today anyway.");
      const urgent = yield* call("avalon_relay", {
        to: "Zoya",
        text: pointers,
        sourceEventId: now,
        urgent: "The owner asked for it today",
      });
      assert.isTrue(urgent.ok, JSON.stringify(urgent.value));
      assert.strictEqual(
        urgent.value.note,
        "Sent in Zoya Sheikh's chat with you; their answer arrives there. This replaced your held message to Zoya Sheikh.",
      );
      assert.deepStrictEqual(yield* waiting, [{ body: "The Lumen Grove call moved to Thursday." }]);
      assert.strictEqual(yield* inHerChat(pointers), 1);

      // Deliver remaining legacy held rows once when due.
      yield* TestClock.setTime(deliverAtMs);
      assert.strictEqual(yield* deliverHeld(orgId, chats), 1);
      assert.strictEqual(yield* deliverHeld(orgId, chats), 0);
      assert.strictEqual(yield* inHerChat(pointers), 1);
      assert.strictEqual(yield* inHerChat("The Lumen Grove call moved to Thursday."), 1);
    }).pipe(Effect.provide(layer)),
  ),
);

it.effect(
  "a teammate says she is away in her own chat: what waits for her goes once she is back",
  () =>
    Effect.andThen(
      // Monday 11:30 in India, inside Zoya's working hours there.
      TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
      Effect.gen(function* () {
        const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
        const identity = Context.get(services, AvalonIdentity);
        const chats = Context.get(services, AvalonChatService);
        const sql = yield* SqlClient.SqlClient;
        yield* pairSession(AuthSessionId.make("owner"));
        const session = {
          sessionId: AuthSessionId.make("owner"),
          subject: "browser",
          method: "browser-session-cookie",
          scopes: AuthStandardClientScopes,
        } as const;
        const owner = (yield* identity.resolve(session))[0]!;
        const { orgId } = owner;
        const zoyaId = AvalonPersonId.make("zoya");
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
          access, time_zone, work_hours_json)
        VALUES (${zoyaId}, ${orgId}, 'zoya', 'Zoya Sheikh', ${at}, 'member', 'Asia/Kolkata',
          '{"days":[1,2,3,4,5],"start":"10:00","end":"18:00"}')`;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
          access, time_zone)
        VALUES ('dev', ${orgId}, 'dev', 'Dev Kulkarni', ${at}, 'member', 'Asia/Kolkata')`;
        yield* sql`INSERT INTO avalon_trigger_settings VALUES (${orgId}, 'Asia/Kolkata', '08:30',
            '18:30', '03:00', 0, 1, '09:00', '{"from":"22:00","to":"07:00"}')
          ON CONFLICT (org_id) DO UPDATE SET time_zone = 'Asia/Kolkata'`;
        yield* signIn(orgId, zoyaId);
        yield* sql`UPDATE avalon_people SET display_name = 'Rhea Kapoor' WHERE person_id = ${owner.personId}`;
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES (${chief}, ${orgId}, 'Chief of staff', 'lead', ${owner.personId}, ${at})`;
        yield* identity.registerAgentThread({ orgId, agentId: chief, threadId });
        const ownerChat = (yield* chats.createDirect(owner, { orgId, agentId: chief })).chatId;
        yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, thread_id, models_json,
          worker_projects_json, owner_chat_id, domain)
        VALUES (${chief}, ${orgId}, 'Chief of staff', 0, ${threadId}, '{}', '[]', ${ownerChat},
          'chief-of-staff')`;
        yield* sql`INSERT INTO avalon_team_agents (org_id, agent_id, set_by, set_at)
        VALUES (${orgId}, ${chief}, ${owner.personId}, 0)`;
        const zoya = { _tag: "person" as const, orgId, personId: zoyaId };
        const zoyasChat = (yield* chats.createDirect(zoya, { orgId, agentId: chief })).chatId;
        const says = Effect.fn("test.says")(function* (
          who: typeof owner | typeof zoya,
          chatId: AvalonChatId,
          body: string,
        ) {
          const message = yield* chats.send(who, { chatId, body, clientMessageId: body });
          return `event:${yield* startAgentWakeup({ orgId, agentId: chief, threadId, message })}`;
        });
        // Her profile as agents read it: the same column her profile screen reads and sets.
        // The answer is the roster itself, not the roster encoded again inside a string.
        const awayUntil = call("people_read", {}).pipe(
          Effect.map(({ value }) => {
            assert.isArray(value.people);
            assert.isArray(value.agents);
            const people = value.people as ReadonlyArray<Record<string, unknown>>;
            return people.find((person) => person.name === "Zoya Sheikh")?.awayUntil;
          }),
        );

        const setup = yield* says(owner, ownerChat, "Set up the brochure work.");
        const created = yield* call("record_create", {
          sourceEventId: setup,
          records: [
            { title: "Invented brochure copy", owner: "Zoya Sheikh", due: "2026-11-10" },
            { title: "Invented brochure proof", owner: "Zoya Sheikh", due: "2026-11-17" },
            { title: "Invented price sheet", owner: "Rhea Kapoor" },
            { title: "Invented venue list", owner: "Rhea Kapoor" },
            { title: "Invented poster", owner: "Rhea Kapoor" },
            { title: "Invented flyer", owner: "Rhea Kapoor" },
            { title: "Invented banner", owner: "Rhea Kapoor" },
          ],
        });
        assert.isTrue(created.ok, JSON.stringify(created.value));
        const [, proof, prices, venues, poster, flyer, banner] = (
          created.value.records as ReadonlyArray<{ key: string }>
        ).map((record) => record.key);

        // In her own chat, her own words: her date, on the same field her profile screen sets.
        yield* says(zoya, zoyasChat, "I'm off till Wednesday.");
        const away = yield* call("away_set", { until: "2026-11-18" });
        assert.isTrue(away.ok, JSON.stringify(away.value));
        assert.deepInclude(away.value, {
          person: "Zoya Sheikh",
          until: "2026-11-18",
          dueWhileAway: 1,
          keys: [proof],
        });
        assert.strictEqual(yield* awayUntil, "2026-11-19");

        // Said in the team group and taken private, it is a copy in her chat, not her own word.
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
          VALUES ('ambermill-team', ${orgId}, 'team_group', 'Ambermill team', 0, ${at})`;
        for (const [member, kind, who] of [
          ["team-rhea", "person", owner.personId],
          ["team-zoya", "person", zoyaId],
          ["team-chief", "agent", chief],
        ] as const)
          yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
              person_id, agent_id, role, joined_at)
            VALUES (${member}, ${orgId}, 'ambermill-team', ${kind}, ${kind === "person" ? who : null},
              ${kind === "agent" ? who : null}, ${member === "team-rhea" ? "owner" : "member"}, ${at})`;
        const inGroup = yield* says(
          zoya,
          AvalonChatId.make("ambermill-team"),
          "I'm off till Monday.",
        );
        const taken = yield* call("avalon_take_private", { sourceEventId: inGroup });
        assert.isTrue(taken.ok, JSON.stringify(taken.value));
        const [copy] = yield* sql<{ messageId: string }>`SELECT message_id AS "messageId"
          FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${zoyasChat}
            AND author_person_id = ${zoyaId} AND body = 'I''m off till Monday.'`;
        const copied = Option.getOrThrow(
          yield* Context.get(services, AvalonChatRepository).getMessage({
            orgId,
            messageId: AvalonMessageId.make(copy!.messageId),
          }),
        );
        yield* startAgentWakeup({ orgId, agentId: chief, threadId, message: copied });
        const fromCopy = yield* call("away_set", { until: "2026-11-23" });
        assert.isFalse(fromCopy.ok, JSON.stringify(fromCopy.value));
        assert.strictEqual(yield* awayUntil, "2026-11-19");

        // The owner, in his own chat, can't set it for her: there is no one else to name.
        yield* TestClock.adjust("11 minutes");
        yield* says(owner, ownerChat, "Zoya is away till Monday.");
        const forHer = yield* Effect.flip(
          call("away_set", { until: "2026-11-23", person: "Zoya" }),
        );
        assert.include(String(forHer.message), 'Unknown argument "person"');
        assert.strictEqual(yield* awayUntil, "2026-11-19");

        // Away status is recorded on the profile without withholding messages or assignments.
        const give = yield* says(owner, ownerChat, "Give the price sheet to Zoya.");
        const given = yield* call("record_assign", {
          sourceEventId: give,
          tasks: [{ key: prices, to: "Zoya Sheikh", reason: "She knows the client" }],
        });
        assert.isTrue(given.ok, JSON.stringify(given.value));
        assert.deepStrictEqual(given.value, {
          told: ["Zoya Sheikh"],
          tasks: [{ key: prices, to: "Zoya Sheikh" }],
        });
        const handed = yield* OwnerWork.handOver([owner], {
          orgId,
          from: { _tag: "person", personId: owner.personId },
          to: { _tag: "person", personId: zoyaId },
          keys: [venues!],
        }).pipe(Effect.provide(Layer.succeedContext(services)));
        assert.deepStrictEqual(handed, { keys: [venues], kept: 0 });
        const signed = yield* says(owner, ownerChat, "Tell Zoya the client signed.");
        const relayed = yield* call("avalon_relay", {
          to: "Zoya",
          text: "The client signed.",
          sourceEventId: signed,
        });
        assert.isTrue(relayed.ok, JSON.stringify(relayed.value));
        yield* lateCopy(orgId, owner.personId);
        yield* startAgentWakeup({
          orgId,
          agentId: chief,
          threadId,
          event: (base) => ({
            ...base,
            _tag: "pulse",
            provenance: { _tag: "system" },
            factKeys: [],
            checkIn: {
              scheduleId: AvalonMemoryItemId.make("checkin-morning"),
              title: "Morning check-in",
              what: "Morning check-in.",
              slot: "2026-11-16T06:00:00.000Z",
            },
          }),
        });
        const facts = (yield* call("pulse_read", {})).value.facts as ReadonlyArray<{ key: string }>;
        const late = facts.find((fact) => fact.key.startsWith("space_wait"));
        assert.isDefined(late, JSON.stringify(facts));
        const nudged = yield* call("pulse_nudge", {
          person: "Zoya Sheikh",
          factKey: late!.key,
          text: "The brochure copy is past its date: is anything blocking it?",
        });
        assert.isTrue(nudged.ok, JSON.stringify(nudged.value));

        const more = yield* says(owner, ownerChat, "Give Zoya the poster and the flyer.");
        for (const key of [poster, flyer]) {
          const one = yield* call("record_assign", {
            sourceEventId: more,
            tasks: [{ key, to: "Zoya Sheikh", reason: "She drew the last one" }],
          });
          assert.isTrue(one.ok, JSON.stringify(one.value));
        }
        const onward = yield* says(owner, ownerChat, "Actually, the flyer is Dev's.");
        assert.deepInclude(
          (yield* call("record_assign", {
            sourceEventId: onward,
            tasks: [{ key: flyer, to: "Dev Kulkarni", reason: "Zoya is away" }],
          })).value,
          { told: ["Dev Kulkarni", "Zoya Sheikh"] },
        );
        const quiet = yield* says(owner, ownerChat, "Give Zoya the banner, don't tell her yet.");
        assert.deepStrictEqual(
          (yield* call("record_assign", {
            sourceEventId: quiet,
            tell: false,
            tasks: [{ key: banner, to: "Zoya Sheikh", reason: "She has the files" }],
          })).value,
          { held: ["Zoya Sheikh"], tasks: [{ key: banner, to: "Zoya Sheikh" }] },
        );
        const hers = yield* rowsIn(sql, orgId, zoyasChat);
        for (const said of ["The client signed.", "anything blocking it?", prices!, poster!])
          assert.strictEqual(
            hers.filter((row) => row.body.includes(said)).length,
            1,
            `${said}: ${JSON.stringify(hers)}`,
          );
        assert.isFalse(hers.some((row) => row.body.includes(banner!)));
        const back = Date.UTC(2026, 10, 19, 4, 30);
        yield* TestClock.setTime(back);
        assert.isUndefined(yield* awayUntil);
      }).pipe(Effect.provide(layer)),
    ),
);

/**
 * Arjun writes in his chat that he is off and sets it on his Profile; minutes later the owner and a
 * co-owner give him tasks on their screens and Chief of staff gives two more. Then he is back: by
 * his date, by "I'm back", or across a restart after the walk's clock tool moved stored times.
 */
const awayThenBack = (how: "date" | "early" | "restart") =>
  Effect.andThen(
    // Thursday 19 Nov, 09:38 in India.
    TestClock.setTime(Date.UTC(2026, 10, 19, 4, 8)),
    Effect.gen(function* () {
      const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
      const identity = Context.get(services, AvalonIdentity);
      const chats = Context.get(services, AvalonChatService);
      // Profile's own service, as `avalon.people.updateProfile` calls it.
      const people = yield* People.AvalonPeople.pipe(
        Effect.provide(
          People.layer.pipe(
            Layer.provide(
              Layer.mock(SessionStore)({ cookieName: "avalon", legacyCookieName: undefined }),
            ),
            Layer.provide(Layer.succeedContext(services)),
          ),
        ),
      );
      const work = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        effect.pipe(Effect.provide(Layer.succeedContext(services)));
      const sql = yield* SqlClient.SqlClient;
      const sessionOf = (id: string) =>
        ({
          sessionId: AuthSessionId.make(id),
          subject: "browser",
          method: "browser-session-cookie",
          scopes: id === "owner" ? AuthStandardClientScopes : [AuthAvalonChatScope],
        }) as const;
      yield* pairSession(AuthSessionId.make("owner"));
      const owner = (yield* identity.resolve(sessionOf("owner")))[0]!;
      const { orgId } = owner;
      yield* sql`INSERT INTO avalon_trigger_settings VALUES (${orgId}, 'Asia/Kolkata', '08:30',
          '18:30', '03:00', 0, 1, '09:00', '{"from":"22:00","to":"07:00"}')
        ON CONFLICT (org_id) DO UPDATE SET time_zone = 'Asia/Kolkata'`;
      yield* sql`UPDATE avalon_people SET display_name = 'Rhea Kapoor' WHERE person_id = ${owner.personId}`;
      for (const [id, name, access] of [
        ["arjun", "Arjun Rao", "member"],
        ["zoya", "Zoya Sheikh", "member"],
        ["meera", "Meera Iyer", "co_owner"],
      ] as const) {
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
            access, time_zone)
          VALUES (${id}, ${orgId}, ${id}, ${name}, ${at}, ${access}, 'Asia/Kolkata')`;
        yield* signIn(orgId, id);
      }
      const arjunId = AvalonPersonId.make("arjun");
      const arjun = { _tag: "person" as const, orgId, personId: arjunId };
      const meera = (yield* identity.resolve(sessionOf("meera-session")))[0]!;
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES (${chief}, ${orgId}, 'Chief of staff', 'lead', ${owner.personId}, ${at})`;
      yield* identity.registerAgentThread({ orgId, agentId: chief, threadId });
      const ownerChat = (yield* chats.createDirect(owner, { orgId, agentId: chief })).chatId;
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, thread_id, models_json,
          worker_projects_json, owner_chat_id, domain)
        VALUES (${chief}, ${orgId}, 'Chief of staff', 0, ${threadId}, '{}', '[]', ${ownerChat},
          'chief-of-staff')`;
      yield* sql`INSERT INTO avalon_team_agents (org_id, agent_id, set_by, set_at)
        VALUES (${orgId}, ${chief}, ${owner.personId}, 0)`;
      const arjunsChat = (yield* chats.createDirect(arjun, { orgId, agentId: chief })).chatId;
      const says = Effect.fn("test.says")(function* (body: string) {
        const message = yield* chats.send(owner, {
          chatId: ownerChat,
          body,
          clientMessageId: body,
        });
        return `event:${yield* startAgentWakeup({ orgId, agentId: chief, threadId, message })}`;
      });
      const created = yield* call("record_create", {
        sourceEventId: yield* says("Set up the reminder work."),
        records: [
          { title: "Invented reminder wording", owner: "Rhea Kapoor" },
          { title: "Invented clinic list", owner: "Rhea Kapoor" },
          { title: "Invented opt-out link", owner: "Rhea Kapoor" },
          { title: "Invented phone number screen", owner: "Rhea Kapoor" },
        ],
      });
      assert.isTrue(created.ok, JSON.stringify(created.value));
      const [wording, clinics, optOut, phone] = (
        created.value.records as ReadonlyArray<{ key: string }>
      ).map((record) => record.key);
      const keys = [wording!, clinics!, optOut!, phone!];

      // His own words in his chat, and the date on his Profile, as he sets it there.
      yield* chats.send(arjun, {
        chatId: arjunsChat,
        body: "I'm off till Monday 23 Nov.",
        clientMessageId: "off",
      });
      const set = yield* people.updateProfile(sessionOf("arjun-session"), {
        orgId,
        personId: arjunId,
        awayUntil: "2026-11-23",
      });
      assert.propertyVal(set, "awayUntil", "2026-11-23");

      // Minutes later: the owner and a co-owner on the Tasks screen, then Chief of staff.
      yield* TestClock.adjust("1 minute");
      const toArjun = { _tag: "person", personId: arjunId } as const;
      yield* work(OwnerWork.assign([owner], { orgId, key: wording!, to: toArjun }));
      yield* work(OwnerWork.assign([meera], { orgId, key: clinics!, to: toArjun }));
      const arjunReads = sql<{ body: string }>`SELECT m.body FROM avalon_messages m
        JOIN avalon_chat_members c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
          AND c.principal_kind = 'person' AND c.person_id = ${arjunId}
        WHERE m.org_id = ${orgId} ORDER BY m.created_at, m.seq`.pipe(
        Effect.map((rows) => rows.filter((row) => keys.some((key) => row.body.includes(key)))),
      );
      const toldOn = (who: typeof owner, key: string) =>
        work(OwnerWork.get([who], { orgId, key })).pipe(Effect.map((one) => one.toldWhenBack));
      // Assignments post immediately even while away (no avalon_held_posts withholding).
      const given = yield* call("record_assign", {
        sourceEventId: yield* says("Give Arjun the opt-out link and the phone number screen."),
        tasks: [
          { key: optOut, to: "Arjun Rao", reason: "He built the reminders" },
          { key: phone, to: "Arjun Rao", reason: "He built the reminders" },
        ],
      });
      assert.deepStrictEqual(given.value, {
        told: ["Arjun Rao"],
        tasks: [
          { key: optOut, to: "Arjun Rao" },
          { key: phone, to: "Arjun Rao" },
        ],
      });
      assert.isUndefined(yield* toldOn(owner, phone!));
      // Tasks-screen assignments coalesce for 1 minute as task news, then deliver immediately.
      yield* TestClock.adjust("2 minutes");
      yield* deliverHeld(orgId, chats);
      assert.isUndefined(yield* toldOn(owner, wording!));
      assert.isUndefined(yield* toldOn(meera, clinics!));
      assert.isNotEmpty(yield* arjunReads);
      assert.isEmpty(
        yield* sql`SELECT hold_id FROM avalon_held_posts WHERE org_id = ${orgId} AND person_id = ${arjunId}
          AND delivered_at IS NULL AND substr(kind, 1, 14) != ${STORED_ID.taskNews}`,
      );
      if (how === "early") {
        yield* people.updateProfile(sessionOf("arjun-session"), {
          orgId,
          personId: arjunId,
          awayUntil: null,
        });
      }
    }).pipe(Effect.provide(layer)),
  );

it.effect("a task given to someone away waits for their date, as one message", () =>
  awayThenBack("date"),
);
it.effect("a task given to someone away reaches them once when they end it early", () =>
  awayThenBack("early"),
);
it.effect("a task given to someone away reaches them once after a restart past their date", () =>
  awayThenBack("restart"),
);

it.effect("an agent sends a Files item only to people who can already open it", () =>
  Effect.gen(function* () {
    storedCopies.length = 0;
    const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
    const identity = Context.get(services, AvalonIdentity);
    const chats = Context.get(services, AvalonChatService);
    const files = Context.get(services, AvalonFiles);
    const sql = yield* SqlClient.SqlClient;
    yield* pairSession(AuthSessionId.make("owner"));
    const [owner] = yield* identity.resolve({
      sessionId: AuthSessionId.make("owner"),
      subject: "browser",
      method: "browser-session-cookie",
      scopes: AuthStandardClientScopes,
    });
    const { orgId, personId } = owner!;
    for (const [id, name, access] of [
      ["zoya", "Zoya Sheikh", "member"],
      ["meera", "Meera Iyer", "co_owner"],
    ] as const) {
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES (${id}, ${orgId}, ${id}, ${name}, ${at}, ${access})`;
      yield* signIn(orgId, id);
    }
    const person = (id: string) => ({
      _tag: "person" as const,
      orgId,
      personId: AvalonPersonId.make(id),
    });
    yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES (${chief}, ${orgId}, 'Chief of staff', 'lead', ${personId}, ${at})`;
    yield* identity.registerAgentThread({ orgId, agentId: chief, threadId });
    const ownerChat = (yield* chats.createDirect(owner!, { orgId, agentId: chief })).chatId;
    yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, thread_id, models_json,
        worker_projects_json, owner_chat_id)
      VALUES (${chief}, ${orgId}, 'Chief of staff', 0, ${threadId}, '{}', '[]', ${ownerChat})`;
    const zoyasChat = (yield* chats.createDirect(person("zoya"), { orgId, agentId: chief })).chatId;
    const asked = yield* chats.send(owner!, {
      chatId: ownerChat,
      body: "Send the call notes to Zoya so she can make the changes.",
      clientMessageId: "send-call-notes",
    });
    const wakeupId = yield* startAgentWakeup({ orgId, agentId: chief, threadId, message: asked });
    // Saved by the owner's turn in a client's folder, which the whole team opens.
    yield* sql`INSERT OR IGNORE INTO avalon_registers (org_id, register_id, name, key_prefix, created_at)
      VALUES (${orgId}, 'clients', 'Clients', 'C', 1)`;
    yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
        owner_id, created_by_kind, origin_key, created_at, updated_at, state)
      VALUES (${orgId}, 'c-lumen', 'clients', 'C-1', 'Lumen Grove Clinics', 'person', ${personId},
        'person', 'seed:c-lumen', 1, 1, 'open')`;
    const folder = yield* files.folderFor(orgId, "client:c-lumen");
    const save = (name: string, text: string) =>
      files.saveForAgent(
        orgId,
        Effect.succeed({
          _tag: "agent" as const,
          agentId: chief,
          people: [personId],
          forPerson: personId,
          wakeupId,
        }),
        { parentId: folder, name },
        name,
        () => Effect.succeed(new TextEncoder().encode(text)),
      );
    const notes = yield* save("Call notes.md", "A darker teal and a bigger Book now button.");
    const rates = yield* save("Rates.md", "Invented day rates.");
    yield* files.label(orgId, { _tag: "person", personId, ownTap: true }, rates.id, "owners");
    const inZoyas = sql<{ body: string; attachments: string | null }>`SELECT body,
        attachments_json AS attachments FROM avalon_messages
      WHERE org_id = ${orgId} AND chat_id = ${zoyasChat} AND author_kind = 'agent' ORDER BY seq`;
    const relay = (fileIds: ReadonlyArray<string>) =>
      call("avalon_relay", {
        to: "Zoya Sheikh",
        text: "Here are the call notes from the Lumen Grove call.",
        sourceEventId: `event:${wakeupId}`,
        files: fileIds,
      });

    // Only the owners open the rates: nothing goes, and the refusal names her and the way out.
    const refused = yield* relay([notes.id, rates.id]);
    assert.isFalse(refused.ok);
    assert.strictEqual(
      refused.value.message,
      `1 person can't open ${rates.id}: Zoya Sheikh (member). An owner or co-owner can open it to them in Files, or send it by hand with Send to chat, which shows who can't open it. Nothing was sent.`,
    );
    assert.deepStrictEqual(yield* inZoyas, []);
    assert.deepStrictEqual(storedCopies, []);

    // The notes the whole team opens land in her chat as a file on the message, hers to open.
    const sent = yield* relay([notes.id]);
    assert.isTrue(sent.ok, JSON.stringify(sent.value));
    assert.deepStrictEqual(sent.value.files, ["Call notes.md"]);
    const [message] = yield* inZoyas;
    assert.strictEqual(message?.body, "Here are the call notes from the Lumen Grove call.");
    const [attachment] = JSON.parse(message!.attachments!) as Array<{ id: string; name: string }>;
    assert.strictEqual(attachment?.name, "Call notes.md");
    assert.deepStrictEqual(storedCopies, [
      { name: "Call notes.md", text: "A darker teal and a bigger Book now button." },
    ]);
    assert.isTrue(yield* chats.attachmentReadable(person("zoya"), attachment!.id));
    assert.isFalse(yield* chats.attachmentReadable(person("meera"), attachment!.id));

    // The owner's own reply carries the rates to the owner's chat, which only the owner reads.
    yield* (yield* ReplyBridge.AvalonReplyBridge).begin({
      orgId,
      agentId: chief,
      wakeupId: AvalonWakeupId.make(wakeupId),
      threadId,
      startedAt: 0,
    });
    const replyText = "Sent Zoya the call notes; the rates are here.";
    const alreadySentMessage =
      "Nothing more was sent: this turn's one message is already sent. End the turn.";
    const replied = yield* call("avalon_send", {
      text: replyText,
      level: "now",
      files: [rates.id],
    });
    assert.isTrue(replied.ok, JSON.stringify(replied.value));
    assert.deepStrictEqual(replied.value.files, ["Rates.md"]);
    const ownerReplies = sql<{
      attachments: string | null;
    }>`SELECT attachments_json AS attachments
      FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${ownerChat}
        AND author_kind = 'agent' ORDER BY seq`;
    const postedNames = () =>
      ownerReplies.pipe(
        Effect.map((rows) =>
          rows.map((row) =>
            (JSON.parse(row.attachments ?? "[]") as Array<{ name: string }>).map((one) => one.name),
          ),
        ),
      );
    assert.deepStrictEqual(yield* postedNames(), [["Rates.md"]]);
    const copiesAfterFirst = storedCopies.length;

    // Same-file replay returns the original receipt with its file list and copies no new bytes.
    const sameFile = yield* call("avalon_send", {
      text: replyText,
      level: "now",
      files: [rates.id],
    });
    assert.isTrue(sameFile.ok, JSON.stringify(sameFile.value));
    assert.deepStrictEqual(sameFile.value, replied.value);
    assert.strictEqual(storedCopies.length, copiesAfterFirst);

    // Files-then-plain with matching text and level returns the original receipt.
    const filesThenPlain = yield* call("avalon_send", {
      text: replyText,
      level: "now",
    });
    assert.isTrue(filesThenPlain.ok, JSON.stringify(filesThenPlain.value));
    assert.deepStrictEqual(filesThenPlain.value, replied.value);

    // A different file or superset is refused with already sent, posting and copying nothing.
    for (const extraFiles of [[notes.id], [rates.id, notes.id]] as const) {
      const different = yield* call("avalon_send", {
        text: replyText,
        level: "now",
        files: extraFiles,
      });
      assert.isFalse(different.ok, `expected refusal for files=${JSON.stringify(extraFiles)}`);
      assert.strictEqual(different.value.message, alreadySentMessage);
    }
    assert.deepStrictEqual(yield* postedNames(), [["Rates.md"]]);
    assert.strictEqual(storedCopies.length, copiesAfterFirst);

    // After bridge recovery, persisted receipts keep the same replay and refusal rules.
    const bridge = yield* ReplyBridge.AvalonReplyBridge;
    const recover = (id: string) =>
      Effect.gen(function* () {
        yield* bridge.end({ orgId, agentId: chief, wakeupId: AvalonWakeupId.make(id) });
        yield* bridge.begin({
          orgId,
          agentId: chief,
          wakeupId: AvalonWakeupId.make(id),
          threadId,
          startedAt: 0,
        });
      });
    yield* recover(wakeupId);
    const recoveredSame = yield* call("avalon_send", {
      text: replyText,
      level: "now",
      files: [rates.id],
    });
    assert.isTrue(recoveredSame.ok, JSON.stringify(recoveredSame.value));
    assert.deepStrictEqual(recoveredSame.value, replied.value);
    const recoveredDifferent = yield* call("avalon_send", {
      text: replyText,
      level: "now",
      files: [notes.id],
    });
    assert.isFalse(recoveredDifferent.ok);
    assert.strictEqual(recoveredDifferent.value.message, alreadySentMessage);
    assert.strictEqual(storedCopies.length, copiesAfterFirst);

    // A main-format receipt row (bare sha256 of [text, level]) matches as main does: same text
    // and level returns the original receipt (with posted file names) for any files, copying nothing.
    const mainHash = sha256Hex(stableStringify([replyText, "now"]));
    yield* sql`UPDATE avalon_lead_tool_calls SET request_hash = ${mainHash}
      WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} AND call_key GLOB ${`${STORED_ID.send}*`}`;
    yield* recover(wakeupId);
    const mainSame = yield* call("avalon_send", {
      text: replyText,
      level: "now",
      files: [rates.id],
    });
    assert.isTrue(mainSame.ok, JSON.stringify(mainSame.value));
    assert.deepStrictEqual(mainSame.value, replied.value);
    // A different file or a renamed file on a main-format row returns the same receipt, copying nothing.
    const mainDifferent = yield* call("avalon_send", {
      text: replyText,
      level: "now",
      files: [notes.id],
    });
    assert.isTrue(mainDifferent.ok, JSON.stringify(mainDifferent.value));
    assert.deepStrictEqual(mainDifferent.value, replied.value);
    yield* sql`UPDATE avalon_files SET name = 'Rates-v2.md' WHERE org_id = ${orgId} AND file_id = ${rates.id}`;
    yield* recover(wakeupId);
    const mainRenamed = yield* call("avalon_send", {
      text: replyText,
      level: "now",
      files: [rates.id],
    });
    assert.isTrue(mainRenamed.ok, JSON.stringify(mainRenamed.value));
    assert.deepStrictEqual(mainRenamed.value, replied.value);
    yield* sql`UPDATE avalon_files SET name = 'Rates.md' WHERE org_id = ${orgId} AND file_id = ${rates.id}`;
    const mainPlain = yield* call("avalon_send", { text: replyText, level: "now" });
    assert.isTrue(mainPlain.ok, JSON.stringify(mainPlain.value));
    assert.deepStrictEqual(mainPlain.value, replied.value);
    assert.deepStrictEqual(yield* postedNames(), [["Rates.md"]]);
    assert.strictEqual(storedCopies.length, copiesAfterFirst);
    yield* bridge.end({ orgId, agentId: chief, wakeupId: AvalonWakeupId.make(wakeupId) });

    // Control: plain-then-plain deduplicates as today, and plain-then-file is refused without copying.
    const askedAgain = yield* chats.send(owner!, {
      chatId: ownerChat,
      body: "Confirm you're done.",
      clientMessageId: "confirm-done",
    });
    const plainWakeup = yield* startAgentWakeup({
      orgId,
      agentId: chief,
      threadId,
      message: askedAgain,
    });
    yield* bridge.begin({
      orgId,
      agentId: chief,
      wakeupId: AvalonWakeupId.make(plainWakeup),
      threadId,
      startedAt: 0,
    });
    const plainFirst = yield* call("avalon_send", { text: "All done.", level: "now" });
    assert.isTrue(plainFirst.ok, JSON.stringify(plainFirst.value));
    const plainReplay = yield* call("avalon_send", { text: "All done.", level: "now" });
    assert.isTrue(plainReplay.ok, JSON.stringify(plainReplay.value));
    assert.deepStrictEqual(plainReplay.value, plainFirst.value);
    const plainPlusFile = yield* call("avalon_send", {
      text: "All done.",
      level: "now",
      files: [rates.id],
    });
    assert.isFalse(plainPlusFile.ok);
    assert.strictEqual(plainPlusFile.value.message, alreadySentMessage);
    yield* recover(plainWakeup);
    const plainPlusFileRecovered = yield* call("avalon_send", {
      text: "All done.",
      level: "now",
      files: [rates.id],
    });
    assert.isFalse(plainPlusFileRecovered.ok);
    assert.strictEqual(plainPlusFileRecovered.value.message, alreadySentMessage);
    assert.strictEqual(storedCopies.length, copiesAfterFirst);
    yield* bridge.end({ orgId, agentId: chief, wakeupId: AvalonWakeupId.make(plainWakeup) });

    // Reordered same file set returns the original receipt both in-memory and from a main-format row.
    const askedPair = yield* chats.send(owner!, {
      chatId: ownerChat,
      body: "Send both files.",
      clientMessageId: "send-both-files",
    });
    const pairWakeup = yield* startAgentWakeup({
      orgId,
      agentId: chief,
      threadId,
      message: askedPair,
    });
    yield* bridge.begin({
      orgId,
      agentId: chief,
      wakeupId: AvalonWakeupId.make(pairWakeup),
      threadId,
      startedAt: 0,
    });
    const pairFirst = yield* call("avalon_send", {
      text: "Both files are here.",
      level: "now",
      files: [rates.id, notes.id],
    });
    assert.isTrue(pairFirst.ok, JSON.stringify(pairFirst.value));
    assert.deepStrictEqual(pairFirst.value.files, ["Rates.md", "Call notes.md"]);
    const copiesAfterPair = storedCopies.length;
    const reordered = yield* call("avalon_send", {
      text: "Both files are here.",
      level: "now",
      files: [notes.id, rates.id],
    });
    assert.isTrue(reordered.ok, JSON.stringify(reordered.value));
    assert.deepStrictEqual(reordered.value, pairFirst.value);
    const pairMainHash = sha256Hex(stableStringify(["Both files are here.", "now"]));
    yield* sql`UPDATE avalon_lead_tool_calls SET request_hash = ${pairMainHash}
      WHERE org_id = ${orgId} AND wakeup_id = ${pairWakeup} AND call_key GLOB ${`${STORED_ID.send}*`}`;
    yield* recover(pairWakeup);
    const reorderedRecovered = yield* call("avalon_send", {
      text: "Both files are here.",
      level: "now",
      files: [notes.id, rates.id],
    });
    assert.isTrue(reorderedRecovered.ok, JSON.stringify(reorderedRecovered.value));
    assert.deepStrictEqual(reorderedRecovered.value, pairFirst.value);
    assert.strictEqual(storedCopies.length, copiesAfterPair);
    assert.deepStrictEqual(yield* postedNames(), [["Rates.md"], [], ["Rates.md", "Call notes.md"]]);
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["member", "owner"] as const)(
  "avalon_relay repeats keep posted file names and refuse different files (%s turn)",
  (role) =>
    Effect.gen(function* () {
      storedCopies.length = 0;
      const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
      const identity = Context.get(services, AvalonIdentity);
      const chats = Context.get(services, AvalonChatService);
      const files = Context.get(services, AvalonFiles);
      const sql = yield* SqlClient.SqlClient;
      yield* pairSession(AuthSessionId.make("owner"));
      const [owner] = yield* identity.resolve({
        sessionId: AuthSessionId.make("owner"),
        subject: "browser",
        method: "browser-session-cookie",
        scopes: AuthStandardClientScopes,
      });
      const { orgId, personId } = owner!;
      for (const [id, name, access] of [
        ["zoya", "Zoya Sheikh", "member"],
        ["meera", "Meera Iyer", "member"],
      ] as const) {
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
            VALUES (${id}, ${orgId}, ${id}, ${name}, ${at}, ${access})`;
        yield* signIn(orgId, id);
      }
      const person = (id: string) => ({
        _tag: "person" as const,
        orgId,
        personId: AvalonPersonId.make(id),
      });
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES (${chief}, ${orgId}, 'Chief of staff', 'lead', ${personId}, ${at})`;
      yield* identity.registerAgentThread({ orgId, agentId: chief, threadId });
      const ownerChat = (yield* chats.createDirect(owner!, { orgId, agentId: chief })).chatId;
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, thread_id, models_json,
            worker_projects_json, owner_chat_id)
          VALUES (${chief}, ${orgId}, 'Chief of staff', 0, ${threadId}, '{}', '[]', ${ownerChat})`;
      const zoyasChat = (yield* chats.createDirect(person("zoya"), { orgId, agentId: chief }))
        .chatId;
      const sender = role === "member" ? person("meera") : owner!;
      const sourceChatId = (yield* chats.createDirect(sender, { orgId, agentId: chief })).chatId;

      const openTurn = (body: string, clientMessageId: string) =>
        Effect.gen(function* () {
          yield* sql`UPDATE avalon_wakeups SET ended_at = 1 WHERE org_id = ${orgId} AND ended_at IS NULL`;
          const asked = yield* chats.send(sender, {
            chatId: sourceChatId,
            body,
            clientMessageId,
          });
          return yield* startAgentWakeup({ orgId, agentId: chief, threadId, message: asked });
        });

      const wakeupId = yield* openTurn(
        "Send the call notes to Zoya so she can make the changes.",
        `send-call-notes-${role}`,
      );
      yield* sql`INSERT OR IGNORE INTO avalon_registers (org_id, register_id, name, key_prefix, created_at)
          VALUES (${orgId}, 'clients', 'Clients', 'C', 1)`;
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
            owner_id, created_by_kind, origin_key, created_at, updated_at, state)
          VALUES (${orgId}, 'c-lumen', 'clients', 'C-1', 'Lumen Grove Clinics', 'person', ${personId},
            'person', 'seed:c-lumen', 1, 1, 'open')`;
      const folder = yield* files.folderFor(orgId, "client:c-lumen");
      const save = (name: string, text: string) =>
        files.saveForAgent(
          orgId,
          Effect.succeed({
            _tag: "agent" as const,
            agentId: chief,
            people: [personId],
            forPerson: personId,
            wakeupId,
          }),
          { parentId: folder, name },
          name,
          () => Effect.succeed(new TextEncoder().encode(text)),
        );
      const notes = yield* save("Call notes.md", "A darker teal and a bigger Book now button.");
      const rates = yield* save("Rates.md", "Invented day rates.");

      const filesInZoyas = sql<{ attachments: string | null }>`SELECT
            attachments_json AS attachments FROM avalon_messages
          WHERE org_id = ${orgId} AND chat_id = ${zoyasChat} AND author_kind <> 'human' ORDER BY seq`.pipe(
        Effect.map((rows) =>
          rows.map((row) =>
            (JSON.parse(row.attachments ?? "[]") as Array<{ name: string }>).map((one) => one.name),
          ),
        ),
      );
      const alreadySentWithNotes =
        "You already sent Zoya Sheikh a message this turn with Call notes.md. That earlier message was delivered; send a different message or file in a later turn. Nothing was passed on.";
      const alreadySentPlain =
        "You already sent Zoya Sheikh a message this turn. That earlier message was delivered; send a different message or file in a later turn. Nothing was passed on.";
      const relay = (turnWakeupId: string, text: string, fileIds?: ReadonlyArray<string>) =>
        call("avalon_relay", {
          to: "Zoya Sheikh",
          text,
          sourceEventId: `event:${turnWakeupId}`,
          ...(fileIds === undefined ? {} : { files: fileIds }),
        });

      const text = "Here are the call notes from the Lumen Grove call.";
      const first = yield* relay(wakeupId, text, [notes.id]);
      assert.isTrue(first.ok, JSON.stringify(first.value));
      assert.isTrue(first.value.sent);
      assert.deepStrictEqual(first.value.files, ["Call notes.md"]);
      assert.deepStrictEqual(yield* filesInZoyas, [["Call notes.md"]]);
      const copiesAfterFirst = storedCopies.length;
      assert.strictEqual(copiesAfterFirst, 1);

      // Same-file replay returns the posted file list and copies no new bytes.
      const sameFile = yield* relay(wakeupId, text, [notes.id]);
      assert.isTrue(sameFile.ok, JSON.stringify(sameFile.value));
      assert.isTrue(sameFile.value.sent);
      assert.deepStrictEqual(sameFile.value.files, ["Call notes.md"]);
      assert.strictEqual(storedCopies.length, copiesAfterFirst);

      // Files-then-plain returns the same receipt with posted file names and copies nothing.
      const filesThenPlain = yield* relay(wakeupId, text);
      assert.isTrue(filesThenPlain.ok, JSON.stringify(filesThenPlain.value));
      assert.isTrue(filesThenPlain.value.sent);
      assert.deepStrictEqual(filesThenPlain.value.files, ["Call notes.md"]);
      assert.strictEqual(storedCopies.length, copiesAfterFirst);

      // Send-card tap path (relayCard.ts): same messageId and body with no attachments replays cleanly.
      if (role === "member") {
        const [posted] = yield* sql<{ messageId: string; body: string }>`SELECT
              message_id AS "messageId", body FROM avalon_messages
            WHERE org_id = ${orgId} AND chat_id = ${zoyasChat} AND author_kind <> 'human'
            ORDER BY seq LIMIT 1`;
        const tapped = yield* chats.notice({
          orgId,
          chatId: zoyasChat,
          audience: "chat",
          messageId: AvalonMessageId.make(posted!.messageId),
          waitingFor: AvalonPersonId.make("zoya"),
          body: posted!.body,
          from: chief,
        });
        assert.deepStrictEqual(
          (tapped.message.attachments ?? []).map((one) => one.name),
          ["Call notes.md"],
        );
      }

      // Different file, superset, and different text all explain that the turn already relayed.
      for (const [body, extraFiles] of [
        [text, [rates.id]],
        [text, [notes.id, rates.id]],
        ["Different follow-up words.", [notes.id]],
        ["Different follow-up words.", undefined],
      ] as const) {
        const refused = yield* relay(wakeupId, body, extraFiles);
        assert.isFalse(refused.ok, `expected refusal for ${body} ${JSON.stringify(extraFiles)}`);
        assert.strictEqual(refused.value.message, alreadySentWithNotes);
      }
      assert.deepStrictEqual(yield* filesInZoyas, [["Call notes.md"]]);
      assert.strictEqual(storedCopies.length, copiesAfterFirst);

      // Plain-then-file in a fresh turn writes no receipt row on the plain send, refuses the added file, and copies nothing.
      const plainWakeup = yield* openTurn("Tell Zoya the meeting moved.", `plain-relay-${role}`);
      const plainFirst = yield* relay(plainWakeup, "The meeting moved to Friday.");
      assert.isTrue(plainFirst.ok, JSON.stringify(plainFirst.value));
      assert.isUndefined(plainFirst.value.files);
      const plainReceipts = yield* sql<{ callKey: string }>`SELECT call_key AS "callKey"
          FROM avalon_lead_tool_calls
          WHERE org_id = ${orgId} AND wakeup_id = ${plainWakeup} AND call_key GLOB ${`${STORED_ID.relay}*`}`;
      assert.deepStrictEqual(plainReceipts, []);
      const plainPlusFile = yield* relay(plainWakeup, "The meeting moved to Friday.", [notes.id]);
      assert.isFalse(plainPlusFile.ok);
      assert.strictEqual(plainPlusFile.value.message, alreadySentPlain);
      const plainDiffText = yield* relay(plainWakeup, "Actually Monday.");
      assert.isFalse(plainDiffText.ok);
      assert.strictEqual(plainDiffText.value.message, alreadySentPlain);
      assert.strictEqual(storedCopies.length, copiesAfterFirst);

      // Reordered same file set, subset, and pre-upgrade message without a receipt row all replay cleanly.
      const pairWakeup = yield* openTurn("Send Zoya both files.", `pair-relay-${role}`);
      const pairFirst = yield* relay(pairWakeup, "Both files for Lumen Grove.", [
        notes.id,
        rates.id,
      ]);
      assert.isTrue(pairFirst.ok, JSON.stringify(pairFirst.value));
      assert.deepStrictEqual(pairFirst.value.files, ["Call notes.md", "Rates.md"]);
      const copiesAfterPair = storedCopies.length;

      const reordered = yield* relay(pairWakeup, "Both files for Lumen Grove.", [
        rates.id,
        notes.id,
      ]);
      assert.isTrue(reordered.ok, JSON.stringify(reordered.value));
      assert.deepStrictEqual(reordered.value.files, ["Call notes.md", "Rates.md"]);
      const subset = yield* relay(pairWakeup, "Both files for Lumen Grove.", [rates.id]);
      assert.isTrue(subset.ok, JSON.stringify(subset.value));
      assert.deepStrictEqual(subset.value.files, ["Call notes.md", "Rates.md"]);
      assert.strictEqual(storedCopies.length, copiesAfterPair);

      // Missing receipt row (e.g. pre-upgrade row): never claim an unverified file as sent,
      // answer truthfully with what was actually delivered; plain-text retry still replays.
      yield* sql`DELETE FROM avalon_lead_tool_calls
          WHERE org_id = ${orgId} AND wakeup_id = ${pairWakeup} AND call_key GLOB ${`${STORED_ID.relay}*`}`;
      const missingReceiptWithFile = yield* relay(pairWakeup, "Both files for Lumen Grove.", [
        rates.id,
      ]);
      assert.isFalse(missingReceiptWithFile.ok);
      assert.strictEqual(
        missingReceiptWithFile.value.message,
        "You already sent Zoya Sheikh a message this turn with Call notes.md, Rates.md. That earlier message was delivered; send a different message or file in a later turn. Nothing was passed on.",
      );
      const missingReceiptPlain = yield* relay(pairWakeup, "Both files for Lumen Grove.");
      assert.isTrue(missingReceiptPlain.ok, JSON.stringify(missingReceiptPlain.value));
      assert.deepStrictEqual(missingReceiptPlain.value.files, ["Call notes.md", "Rates.md"]);
      assert.strictEqual(storedCopies.length, copiesAfterPair);
      assert.deepStrictEqual(yield* filesInZoyas, [
        ["Call notes.md"],
        [],
        ["Call notes.md", "Rates.md"],
      ]);
    }).pipe(Effect.provide(layer)),
);
