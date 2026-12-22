import { assert, describe, it } from "@effect/vitest";
import {
  AuthSessionId,
  EnvironmentId,
  AvalonAgentId,
  AvalonChatId,
  AvalonChoiceCardState,
  AvalonMemberId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonWakeupId,
  AvalonPersonId,
  AvalonPushData,
  AvalonRecordKey,
  AvalonWidgetId,
  ProviderInstanceId,
  ThreadId,
  type AvalonPushError,
  type AvalonPushToken,
  type AvalonPushTopic,
  avalonPeopleChatTeamId,
  avalonCodeSpan,
  AVALON_DEVICE_LINKED_NOTICE,
  STORED_ID,
} from "@t3tools/contracts";
import * as Arbitrary from "effect/Arbitrary";
import * as DateTime from "effect/DateTime";
import { type McpCapability, McpInvocationContext } from "../../mcp/McpInvocationContext.ts";
import * as Deferred from "effect/Deferred";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as SessionStore from "../../auth/SessionStore.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { layerAvalonAuthTest, repairProofKey } from "../auth/ProofKeySessions.testkit.ts";
import { deviceBlockState, letBackIn } from "../auth/ProofKeySessions.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import * as MemoryCache from "../memory/MemoryCache.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { AvalonApnsTransport, type AvalonApnsPush, type AvalonApnsResult } from "./Apns.ts";
import { AvalonFcmTransport, type AvalonFcmPush, type AvalonFcmResult } from "./Fcm.ts";
import * as DesktopNotices from "./AvalonDesktopNotices.ts";
import { noSlot, retryPush } from "./retryPush.ts";
import { AvalonPushDevices, type AvalonPushCaller } from "./AvalonPushDevices.ts";
import { AvalonPushPresence } from "./AvalonPushPresence.ts";
import * as Devices from "./AvalonPushDevices.ts";
import { layerTrusting, watcher } from "./AvalonPushPresence.testkit.ts";
import { deliverHeld } from "../triggers/heldDelivery.ts";
import { didVisibleWork } from "../lead/AvalonEventQueue.ts";
import { tellOnTasks } from "../work/assignNotices.ts";
import { byId } from "../work/recordRows.ts";
import * as AvalonWhy from "../agentReasons/AvalonWhy.ts";
import * as Sender from "./AvalonPushSender.ts";
import { avalonTopicCollapseId, prunePushSent } from "./AvalonPushTopics.ts";

const decodePushData = Schema.decodeUnknownSync(AvalonPushData);
const NOW = Date.parse("2026-11-08T00:00:00Z");
const T = "2026-11-07T00:00:00.000Z";
const orgId = Schema.decodeSync(AvalonOrgId)("org_01");
const owner = Schema.decodeSync(AvalonPersonId)("h_owner");
const member = Schema.decodeSync(AvalonPersonId)("h_member");
const token = (fill: string) => fill.repeat(64) as AvalonPushToken;
const ownerPhone = token("a");
const ownerTablet = token("b");
const memberPhone = token("c");

const caller = (
  session: string,
  personId: AvalonPersonId,
  options: { readonly orgId?: AvalonOrgId; readonly proofKeyThumbprint?: string } = {},
): AvalonPushCaller => ({
  session: {
    sessionId: AuthSessionId.make(session),
    subject: session,
    method: "bearer-access-token",
    scopes: [],
    ...(options.proofKeyThumbprint === undefined
      ? {}
      : { proofKeyThumbprint: options.proofKeyThumbprint }),
  },
  people: [{ _tag: "person", orgId: options.orgId ?? orgId, personId }],
});

/** A fake APNs: records every push and answers each token as told (200 by default). */
const makeApns = (
  status: "ready" | "unconfigured" = "ready",
  respond: (push: AvalonApnsPush) => Effect.Effect<void> = () => Effect.void,
) => {
  const sent: Array<AvalonApnsPush> = [];
  const answers = new Map<string, AvalonApnsResult>();
  const layer = Layer.succeed(AvalonApnsTransport, {
    status,
    send: (push, slot = noSlot) =>
      slot(
        Effect.sync(() => sent.push(push)).pipe(
          Effect.andThen(respond(push)),
          Effect.as(answers.get(push.token) ?? { status: 200, reason: undefined }),
        ),
      ),
  });
  return { sent, answers, layer };
};

/** A fake FCM, unconfigured unless a test gives Android phones a sender. */
const makeFcm = (
  status: "ready" | "unconfigured" = "unconfigured",
  respond: (push: AvalonFcmPush) => Effect.Effect<AvalonFcmResult | undefined> = () =>
    Effect.undefined,
) => {
  const sent: Array<AvalonFcmPush> = [];
  const layer = Layer.succeed(AvalonFcmTransport, {
    status,
    send: (push, slot = noSlot) =>
      slot(
        Effect.sync(() => sent.push(push)).pipe(
          Effect.andThen(respond(push)),
          Effect.map((answer) => answer ?? { status: 200, reason: undefined }),
        ),
      ),
  });
  return { sent, layer };
};

const buildOn = <A, E, R>(
  apns: ReturnType<typeof makeApns>,
  database: Layer.Layer<A, E, R>,
  fcm: ReturnType<typeof makeFcm> = makeFcm(),
) =>
  Sender.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(Devices.layer, layerTrusting, apns.layer, fcm.layer, DesktopNotices.layer),
    ),
    Layer.provide(MemoryCache.layer),
    Layer.provideMerge(Repository.layer),
    Layer.provide(
      Layer.mock(ServerEnvironment.ServerEnvironment)({
        getEnvironmentId: Effect.succeed(EnvironmentId.make("env_avalon")),
      }),
    ),
    Layer.provideMerge(
      Layer.unwrap(
        // Start retention at the fixture date so TestClock does not replay it from 1970.
        TestClock.setTime(NOW).pipe(
          Effect.as(Layer.provideMerge(AvalonPersistence.layer, database)),
        ),
      ),
    ),
  );
const build = (apns: ReturnType<typeof makeApns>, fcm?: ReturnType<typeof makeFcm>) =>
  buildOn(apns, makeMigratedSqliteLayer(), fcm);
// Real T3 auth with Avalon's proof key hooks, so revocations write what #54 writes.
const buildRelay = (apns: ReturnType<typeof makeApns>) =>
  buildOn(apns, layerAvalonAuthTest("avalon-push-"));

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at) VALUES ('org_01', 'Avalon', ${T})`;
  for (const [person, handle] of [
    [owner, "owner"],
    [member, "priya"],
  ] as const) {
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
      VALUES (${person}, 'org_01', ${handle}, ${handle}, ${T})`;
  }
  for (const id of ["sess-owner-phone", "sess-owner-tablet", "sess-member", "sess-key"]) {
    yield* sql`INSERT INTO auth_sessions (session_id, subject, scopes, method, issued_at, expires_at)
      VALUES (${id}, ${id}, '[]', 'bearer-access-token', ${T}, '2026-12-07T00:00:00.000Z')`;
  }
  // The owner holds the org's active approver key; Priya's key never got past pending.
  for (const [thumbprint, person, state] of [
    ["k".repeat(43), owner, "active"],
    ["m".repeat(43), member, "pending"],
  ] as const) {
    yield* sql`INSERT INTO avalon_approver_keys (thumbprint, org_id, public_jwk_json, human_id,
        device_label, platform, hardware, attested, session_id, state, created_at)
      VALUES (${thumbprint}, 'org_01', '{}', ${person}, 'Phone', 'ios', 'secure_enclave', 1,
        'sess-key', ${state}, ${NOW})`;
  }
  // The owner's quiet hours are 21:00 to 08:00 in New York; NOW is 19:00 there.
  yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES ('org_01', 'America/New_York', '08:00', '18:00', '03:00', 0, 1, '09:00',
      '{"from":"21:00","to":"08:00"}')`;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id,
      created_at)
    VALUES ('lead_fin', 'org_01', 'Finance', 'lead', ${owner}, ${T})`;
  // A group of both people and the Finance lead, and the owner's direct chat with the lead.
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
    VALUES ('chat_team', 'org_01', 'project_group', 'Payments team', 0, ${T})`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
    VALUES ('chat_dm', 'org_01', 'direct', 'h_owner:lead_fin', 0, ${T})`;
  for (const [memberId, chat, person, role] of [
    ["m_owner", "chat_team", owner, "owner"],
    ["m_priya", "chat_team", member, "member"],
    ["m_owner_dm", "chat_dm", owner, "owner"],
  ] as const) {
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
        role, joined_at)
      VALUES (${memberId}, 'org_01', ${chat}, 'person', ${person}, ${role}, ${T})`;
  }
  for (const [memberId, chat] of [
    ["m_fin", "chat_team"],
    ["m_fin_dm", "chat_dm"],
  ] as const) {
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id,
        role, joined_at)
      VALUES (${memberId}, 'org_01', ${chat}, 'agent', 'lead_fin', 'member', ${T})`;
  }
  const devices = yield* AvalonPushDevices;
  yield* devices.register(caller("sess-owner-phone", owner), {
    orgId,
    token: ownerPhone,
    platform: "ios",
    apsEnvironment: "development",
  });
  yield* devices.register(caller("sess-owner-tablet", owner), {
    orgId,
    token: ownerTablet,
    platform: "ios",
    apsEnvironment: "production",
  });
  yield* devices.register(caller("sess-member", member), {
    orgId,
    token: memberPhone,
    platform: "ios",
    apsEnvironment: "development",
  });
  const sender = yield* Sender.AvalonPushSender;
  // Waits for the background send so tests can read its outcome.
  const notify = (notification: Sender.AvalonPushNotification) =>
    sender.notify(notification).pipe(Effect.flatMap(Fiber.join));
  return { sql, devices, sender, notify };
});

type Author =
  | { readonly personId: AvalonPersonId; readonly memberId: string }
  | { readonly agentMemberId: string }
  | "system";

const postMessage = (
  sql: SqlClient.SqlClient,
  author: Author,
  status = "posted",
  options: {
    readonly chatId?: string;
    readonly body?: string;
    readonly mentions?: ReadonlyArray<string>;
    readonly replyTo?: AvalonMessageId;
    readonly silent?: boolean;
    readonly messageId?: string;
    readonly kind?: "text" | "system";
    readonly threadId?: string;
  } = {},
) =>
  Effect.gen(function* () {
    const [{ seq }] = (yield* sql<{ seq: number }>`
      SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM avalon_messages`) as [{ seq: number }];
    const messageId = AvalonMessageId.make(options.messageId ?? `msg_${seq}`);
    const human = typeof author === "object" && "personId" in author;
    const agent = typeof author === "object" && "agentMemberId" in author;
    yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
        author_person_id, author_agent_id, author_owner_person_id, author_thread_id,
        author_member_id, author_role, kind, body, mentions_json, reply_to, status, created_at, silent,
        posting_wakeup_id)
      VALUES (${messageId}, 'org_01', ${options.chatId ?? "chat_team"}, ${seq},
        ${human ? "human" : agent ? "agent" : "system"}, ${human ? author.personId : null},
        ${agent ? "lead_fin" : null}, ${agent ? owner : null}, ${agent ? (options.threadId ?? "thread-fin") : null},
        ${human ? author.memberId : agent ? author.agentMemberId : null}, 'member',
        ${options.kind ?? "text"},
        ${options.body ?? "Ship it before Friday, the secret is hunter2"},
        ${JSON.stringify(options.mentions ?? [])}, ${options.replyTo ?? null}, ${status}, ${T},
        ${options.silent === true ? 1 : 0},
        -- As the writer does: an agent's post names the turn running on its thread. A fixture
        -- turn with no thread stands for the one on this post's thread.
        (SELECT wakeup_id FROM avalon_wakeups WHERE org_id = 'org_01' AND agent_id = 'lead_fin'
          AND ${agent ? 1 : 0} = 1 AND status = 'running'
          AND COALESCE(thread_id, ${options.threadId ?? "thread-fin"}) = ${options.threadId ?? "thread-fin"}
          ORDER BY thread_id IS NULL, wakeup_id LIMIT 1))`;
    return messageId;
  });

const postWidget = (
  sql: SqlClient.SqlClient,
  type: string,
  state: object,
  awaiting: ReadonlyArray<AvalonPersonId>,
  body?: string,
) =>
  Effect.gen(function* () {
    const messageId = yield* postMessage(
      sql,
      "system",
      "posted",
      body === undefined ? {} : { body },
    );
    const widgetId = AvalonWidgetId.make(`w_${messageId}`);
    const stored =
      type === "choice" && "question" in state
        ? {
            detail: null,
            answer: null,
            ...state,
            options:
              "options" in state && Array.isArray(state.options) && state.options.length >= 2
                ? state.options
                : [
                    { optionId: "yes", label: "Yes" },
                    { optionId: "no", label: "No" },
                  ],
          }
        : state;
    yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
        revision, state_json, awaiting_json, updated_at)
      VALUES (${widgetId}, 'org_01', 'chat_team', ${messageId}, 'native', ${type}, 3,
        ${JSON.stringify(stored)}, ${JSON.stringify(awaiting)}, ${T})`;
    return widgetId;
  });

/** The owner and Priya's own chat, as a direct message between two people. */
const pairChat = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, team_id, last_seq, created_at)
      VALUES ('chat_pair', 'org_01', 'team_group', NULL, ${avalonPeopleChatTeamId(owner, member)},
        0, ${T})`;
    for (const [memberId, person] of [
      ["m_owner_pair", owner],
      ["m_priya_pair", member],
    ] as const)
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
          person_id, role, joined_at)
        VALUES (${memberId}, 'org_01', 'chat_pair', 'person', ${person}, 'member', ${T})`;
  });

const alerts = (sent: ReadonlyArray<AvalonApnsPush>) =>
  sent.map(
    (push) => (push.payload as { aps: { alert?: { title: string; body: string } } }).aps.alert,
  );

const isChoiceCard = Schema.is(AvalonChoiceCardState);

const categories = (sent: ReadonlyArray<AvalonApnsPush>) =>
  sent.map((push) => (push.payload as { aps: { category: string } }).aps.category);

describe("AvalonPushSender", () => {
  it.effect("a card posted quiet is only a badge, even when its push comes after the night", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { sql, notify } = yield* seed;
      // Posted in her quiet hours (`postCard` marked it), its push held until its turn ended at 09:00.
      const messageId = yield* postMessage(sql, { agentMemberId: "m_fin_dm" }, "posted", {
        chatId: "chat_dm",
        body: "",
        silent: true,
      });
      const widgetId = AvalonWidgetId.make(`w_${messageId}`);
      yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
          revision, state_json, awaiting_json, updated_at)
        VALUES (${widgetId}, 'org_01', 'chat_dm', ${messageId}, 'native', 'choice', 1,
          ${JSON.stringify({
            question: "Is the Juniper shipment still on for Monday?",
            detail: null,
            options: [
              { optionId: "option-1", label: "Yes" },
              { optionId: "option-2", label: "No" },
            ],
            answer: null,
          })}, ${JSON.stringify([owner])}, ${T})`;
      yield* TestClock.setTime(Date.parse("2026-11-08T14:00:00Z")); // 09:00 in New York
      yield* notify({ _tag: "widget", orgId, widgetId });
      assert.isNotEmpty(apns.sent);
      for (const push of apns.sent) {
        const { aps } = push.payload as { aps: Record<string, unknown> };
        assert.deepStrictEqual(Object.keys(aps), ["badge"]);
      }
      assert.notInclude(JSON.stringify(apns.sent), "Juniper");
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("an ask's reference line in the asking chat pushes nobody, in a group or alone", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { sql, notify } = yield* seed;
      const line = "Finance asked Zoya a question. The card is in Zoya's chat with Finance.";
      for (const [chatId, agentMemberId, mentions] of [
        ["chat_team", "m_fin", ["m_priya"]],
        ["chat_dm", "m_fin_dm", []],
      ] as const) {
        const messageId = yield* postMessage(sql, { agentMemberId }, "posted", {
          chatId,
          body: line,
          mentions,
        });
        yield* sql`UPDATE avalon_messages SET ask_ref_json = json_object('askId', 'ASK-1', 'personId', 'zoya')
          WHERE org_id = ${orgId} AND message_id = ${messageId}`;
        yield* notify({ _tag: "message", orgId, messageId });
      }
      assert.deepStrictEqual(apns.sent, []);
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("T3's secret request rings its owner with what it asks, never a value", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { sql, notify } = yield* seed;
      const state = {
        type: "secret_request",
        threadId: "finance-thread",
        id: "secret-1",
        label: "GST portal password",
        reason: "To file this month's return.",
        secretStatus: "pending",
        secret: "Invented-Pa55-7731",
      };
      const widgetId = yield* postWidget(
        sql,
        "secret_request",
        state,
        [owner],
        "Asked for: GST portal password",
      );
      yield* notify({ _tag: "widget", orgId, widgetId });
      // One push to each of the owner's two phones.
      assert.deepStrictEqual(alerts(apns.sent), [
        { title: "Payments team", body: "Asked for: GST portal password" },
        { title: "Payments team", body: "Asked for: GST portal password" },
      ]);
      assert.notInclude(JSON.stringify(apns.sent), "Invented-Pa55-7731");
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("T3's secret request arrives quietly during quiet hours (alerts muted)", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { sql, notify } = yield* seed;
      // 22:00 in New York: her quiet hours. She asked a minute ago, in her chat with Finance.
      yield* TestClock.setTime(Date.parse("2026-11-08T03:00:00Z"));
      const asked = yield* postMessage(sql, { personId: owner, memberId: "m_owner_dm" }, "posted", {
        chatId: "chat_dm",
        body: "File this month's GST return.",
      });
      yield* sql`UPDATE avalon_messages SET created_at = '2026-11-08T02:59:00.000Z'
        WHERE message_id = ${asked}`;
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json,
          worker_projects_json, owner_chat_id)
        VALUES ('lead_fin', 'org_01', 'Finance', 0, '[]', '[]', 'chat_dm')`;
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status,
          event_ids)
        VALUES ('wk_gst', 'org_01', 'lead_fin', 'opus', ${Date.parse("2026-11-08T02:59:00Z")},
          'running', '["ev_gst"]')`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, wakeup_id)
        VALUES ('ev_gst', 'org_01', 'lead_fin', 'chat.message', 'P1',
          ${JSON.stringify({ chatId: "chat_dm", messageId: asked })}, ${NOW}, ${NOW}, 'claimed',
          'wk_gst')`;
      const card = yield* postMessage(sql, "system", "posted", {
        chatId: "chat_dm",
        kind: "system",
        body: "Asked for: GST portal password",
      });
      yield* sql`UPDATE avalon_messages SET source_wakeup_id = 'wk_gst' WHERE message_id = ${card}`;
      const widgetId = AvalonWidgetId.make(`w_${card}`);
      yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
          revision, state_json, awaiting_json, updated_at)
        VALUES (${widgetId}, 'org_01', 'chat_dm', ${card}, 'native', 'secret_request', 1,
          ${JSON.stringify({ label: "GST portal password", secretStatus: "pending" })},
          ${JSON.stringify([owner])}, ${T})`;
      yield* notify({ _tag: "widget", orgId, widgetId });
      const sounds = apns.sent.map(
        (push) => (push.payload as { aps: { sound?: string } }).aps.sound ?? null,
      );
      assert.isNotEmpty(sounds);
      assert.deepStrictEqual(
        sounds,
        sounds.map(() => null),
      );
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("picks the category from the widget and routes only to who it awaits", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql } = yield* seed;
      const cases = [
        ["deferral", { phase: "confirmed" }, [member], ["avalon.deferral.confirmed"]],
        // Lane A's card (#64) carries no phase until TRIG-8; a fresh one is a confirmed deferral.
        [
          "deferral",
          {
            itemId: "item-1",
            title: "Ship it",
            dueAt: "2026-11-13T09:00:00.000Z",
            onDue: "start",
            text: "Deferred",
          },
          [member],
          ["avalon.deferral.confirmed"],
        ],
        [
          "deferral",
          { phase: "heads_up" },
          [owner],
          ["avalon.deferral.heads_up", "avalon.deferral.heads_up"],
        ],
        ["deferral", { phase: "done" }, [owner], []],
        ["task", { status: "needs_decision" }, [member], ["avalon.message"]],
        // Approval cards announce nothing themselves; the pending action does, to approvers.
        ["approval", { pendingActionId: "act_1" }, [member], []],
      ] as const;
      for (const [type, state, awaiting, expected] of cases) {
        apns.sent.length = 0;
        const widgetId = yield* postWidget(sql, type, state, awaiting);
        yield* notify({ _tag: "widget", orgId, widgetId });
        assert.deepStrictEqual(
          categories(apns.sent),
          [...expected],
          `${type} ${JSON.stringify(state)}`,
        );
      }
      apns.sent.length = 0;
      const widgetId = yield* postWidget(sql, "deferral", { phase: "confirmed" }, [member]);
      yield* notify({ _tag: "widget", orgId, widgetId });
      assert.deepStrictEqual(apns.sent[0]?.payload, {
        aps: {
          alert: { title: "Payments team", body: "A deferral needs a look" },
          // Seven unread card messages in the group, nothing in Waiting on you.
          badge: 7,
          category: "avalon.deferral.confirmed",
          sound: "default",
          "thread-id": `${STORED_ID.prefix}org_01:chat_team`,
        },
        body: {
          avalon: 1,
          orgId,
          chatId: "chat_team",
          widgetId,
          revision: 3,
          // A tap opens the card itself, in its chat.
          subject: { _tag: "message", messageId: `msg_${widgetId.slice("w_msg_".length)}` },
          deepLink: "/avalon/env_avalon/org_01/chats/chat_team",
        },
      });
      // An id for this send alone, so a gateway retry replaces its banner; a later send of the
      // same card still shows its own.
      const once = apns.sent[0]?.collapseId;
      assert.match(once ?? "", new RegExp(String.raw`^${STORED_ID.prefix}d:[0-9a-f]{32}$`));
      apns.sent.length = 0;
      yield* notify({ _tag: "widget", orgId, widgetId });
      assert.match(
        apns.sent[0]?.collapseId ?? "",
        new RegExp(String.raw`^${STORED_ID.prefix}d:[0-9a-f]{32}$`),
      );
      assert.notStrictEqual(apns.sent[0]?.collapseId, once);
      // A due start asks first, so its heads-up promises no start.
      apns.sent.length = 0;
      const headsUp = yield* postWidget(sql, "deferral", { phase: "heads_up" }, [owner]);
      yield* notify({ _tag: "widget", orgId, widgetId: headsUp });
      assert.deepNestedInclude(apns.sent[0]?.payload, {
        "aps.alert": { title: "Payments team", body: "A deferred task is due soon." },
      });

      // A question card with no message of its own says what it asks, in the card's words.
      apns.sent.length = 0;
      const asked = yield* postWidget(
        sql,
        "choice",
        { question: "Confirm receipt R-12 from Harbourline?", options: [] },
        [member],
        "",
      );
      yield* notify({ _tag: "widget", orgId, widgetId: asked });
      assert.deepStrictEqual(alerts(apns.sent), [
        { title: "Payments team", body: "Confirm receipt R-12 from Harbourline?" },
      ]);
      // It carries an id of its own, as its messages do.
      assert.match(apns.sent[0]?.collapseId ?? "", new RegExp(String.raw`^${STORED_ID.prefix}`));

      // An agent's open question with two plain answers carries them as the notice's buttons.
      const question = (labels: ReadonlyArray<string>, extra: object = {}) => ({
        question: "Is the Harbourline NDA signed?",
        detail: null,
        options: labels.map((label, index) => ({ optionId: `option-${index + 1}`, label })),
        answer: null,
        ...extra,
      });
      const ask = (state: object, open: boolean, draft: string | null = null) =>
        Effect.gen(function* () {
          const widgetId = yield* postWidget(sql, "choice", state, [member], "Quick one on W-8.");
          if (open)
            yield* sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id,
                chat_id, kind, widget_id, question, safe, asked_at, due_at, act_at, state,
                draft_json)
              VALUES (${`q_${widgetId}`}, 'org_01', 'lead_fin', ${member}, 'chat_team', 'card',
                ${widgetId}, 'Is it signed?', 0, ${NOW}, ${NOW}, ${NOW}, 'open', ${draft})`;
          apns.sent.length = 0;
          yield* notify({ _tag: "widget", orgId, widgetId });
          return widgetId;
        });
      const choice = yield* ask(question(["Signed", "Not yet"]), true);
      assert.deepStrictEqual(categories(apns.sent), ["avalon.choice"]);
      assert.deepStrictEqual(alerts(apns.sent), [
        {
          title: "Payments team",
          body: "Is the Harbourline NDA signed?\n1 · Signed\n2 · Not yet",
        },
      ]);
      assert.deepStrictEqual(
        (apns.sent[0]?.payload as { body: { choices: unknown } } | undefined)?.body.choices,
        ["option-1", "option-2"],
      );
      assert.match(
        apns.sent[0]?.collapseId ?? "",
        new RegExp(String.raw`^${STORED_ID.prefix}d:`),
        choice,
      );
      // Three answers, Avalon's own Confirm (no open question), an answer that acts or sends, a
      // sent-up draft (approved where it is read, R12): a plain notice whose tap opens the card.
      for (const [expectedBody, state, open] of [
        ["Is the Harbourline NDA signed?", question(["Signed", "Not yet", "Lost it"]), true],
        ["Quick one on W-8.", question(["Confirm", "Cancel"]), false],
        [
          "Is the Harbourline NDA signed?",
          question(["Start W-8", "Not yet"], {
            options: [
              { optionId: "option-1", label: "Start W-8", action: { line: "Starts W-8." } },
              { optionId: "option-2", label: "Not yet" },
            ],
          }),
          true,
        ],
      ] as const) {
        assert.isTrue(isChoiceCard(state));
        yield* ask(state, open);
        assert.deepStrictEqual(categories(apns.sent), ["avalon.message"], JSON.stringify(state));
        assert.deepStrictEqual(alerts(apns.sent), [{ title: "Payments team", body: expectedBody }]);
      }
      // Company mail Confirm and priced retainer draft cards are owner-level: verify category on a co-owner.
      yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE org_id = 'org_01' AND person_id = ${member}`;
      for (const [expectedBody, state, open, draft] of [
        [
          "Quick one on W-8.",
          question(["Confirm", "Cancel"], {
            send: {
              service: "Gmail",
              action: "email",
              from: "rhea@ambermill.example",
              to: ["legal@harbourline.example"],
              cc: [],
              subject: "NDA",
              body: "Signed copy attached.",
              attachments: [],
              outcome: null,
            },
          }),
          true,
        ],
        [
          "Quick one on W-8.",
          question(["Approve", "Changes first"], {
            draft: "## Harbourline retainer\n\nMonthly fee: ₹2,50,000",
          }),
          true,
          '{"kind":"proposal","text":"## Harbourline retainer"}',
        ],
      ] as const) {
        assert.isTrue(isChoiceCard(state));
        yield* ask(state, open, draft);
        assert.deepStrictEqual(categories(apns.sent), ["avalon.message"], JSON.stringify(state));
        assert.deepStrictEqual(alerts(apns.sent), [{ title: "Payments team", body: expectedBody }]);
      }
      yield* sql`UPDATE avalon_people SET access = 'member' WHERE org_id = 'org_01' AND person_id = ${member}`;

      // Avalon's own unprompted card (a recommendation) waits on them without ringing: a badge only.
      apns.sent.length = 0;
      const unprompted = yield* postWidget(
        sql,
        "choice",
        { question: "Let Meera message Tech lead directly?", options: [] },
        [member],
        "",
      );
      yield* sql`UPDATE avalon_messages SET silent = 1 WHERE message_id =
        (SELECT message_id FROM avalon_widgets WHERE widget_id = ${unprompted})`;
      yield* notify({ _tag: "widget", orgId, widgetId: unprompted });
      assert.isAbove(apns.sent.length, 0);
      assert.deepStrictEqual(
        alerts(apns.sent).filter((alert) => alert !== undefined),
        [],
      );

      // A card that waits on someone rings as a card, not again as its message.
      const card = yield* postWidget(sql, "task", { status: "needs_decision" }, [member]);
      const [{ messageId: carded }] = (yield* sql<{ messageId: AvalonMessageId }>`
        SELECT message_id AS "messageId" FROM avalon_widgets WHERE widget_id = ${card}`) as [
        { messageId: AvalonMessageId },
      ];
      assert.strictEqual((yield* notify({ _tag: "message", orgId, messageId: carded })).sent, 0);
      // A suggestion only the owner can see isn't announced to anyone.
      const suggested = yield* postMessage(sql, "system", "suggested");
      assert.strictEqual((yield* notify({ _tag: "message", orgId, messageId: suggested })).sent, 0);
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("a line from a person opens at itself; Avalon's notice of work opens the work", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql } = yield* seed;
      yield* sql`UPDATE avalon_people SET access = CASE person_id WHEN ${owner} THEN 'owner'
        ELSE 'member' END`;
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in,
          created_at)
        VALUES ('org_01', 'clients', 'Clients', 'C', 1, 0), ('org_01', 'work', 'Work', 'W', 1, 0)`;
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
          owner_id, sensitive, created_by_kind, origin_key, created_at, updated_at)
        VALUES ('org_01', 'c1', 'clients', 'C-1', 'Orbit Dental', 'person', ${owner}, 0,
            'person', 'c1', 0, 0),
          ('org_01', 'w1', 'work', 'W-1', 'Logo files', 'person', ${member}, 0, 'person', 'w1', 0, 0)`;
      // A line from one of them to the other names a record each may open: the tap still opens
      // the line in its chat, where they can answer it.
      const landings = (from: "owner" | "priya", body: string) =>
        Effect.gen(function* () {
          apns.sent.length = 0;
          const author =
            from === "owner"
              ? { personId: owner, memberId: "m_owner" }
              : { personId: member, memberId: "m_priya" };
          const messageId = yield* postMessage(sql, author, "posted", {
            mentions: [from === "owner" ? "m_priya" : "m_owner"],
            body,
          });
          yield* notify({ _tag: "message", orgId, messageId });
          const data = apns.sent.map((push) =>
            decodePushData((push.payload as { body: unknown }).body),
          );
          assert.isNotEmpty(data);
          for (const one of data) {
            assert.isUndefined(one.subject);
            assert.deepStrictEqual(one.landing, {
              _tag: "chat",
              chatId: AvalonChatId.make("chat_team"),
              messageId,
            });
          }
        });
      yield* landings("owner", "W-1 is ready to send.");
      yield* landings("priya", "Orbit Dental signed.");
      const task = { _tag: "record", key: "W-1", kind: "task" };

      // Avalon's notice of Priya's late work lands on her Tasks; of one task, on that task.
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
          owner_id, sensitive, created_by_kind, origin_key, created_at, updated_at)
        VALUES ('org_01', 'w2', 'work', 'W-2', 'Brand deck', 'person', ${member}, 0, 'person',
            'w2', 0, 0),
          ('org_01', 'w3', 'work', 'W-3', 'Print run', 'person', ${member}, 0, 'person', 'w3', 0, 0),
          ('org_01', 'w9', 'work', 'W-9', 'Payroll', 'person', ${owner}, 1, 'person', 'w9', 0, 0)`;
      let notices = 0;
      const told = (
        body: string,
        author: "system" | { agentMemberId: string } = "system",
        id = `${STORED_ID.holderDash}${notices + 1}`,
      ) =>
        Effect.gen(function* () {
          apns.sent.length = 0;
          notices += 1;
          const messageId = yield* postMessage(sql, author, "posted", {
            ...(author === "system" ? { messageId: id, kind: "system" as const } : {}),
            mentions: ["m_priya"],
            body,
          });
          yield* notify({ _tag: "message", orgId, messageId });
          return apns.sent.map(
            (push) => (push.payload as { body: { subject?: unknown } }).body.subject,
          );
        });
      const lines =
        "3 of your tasks need you:\n• W-1 Logo files\n• W-2 Brand deck\n• W-3 Print run";
      assert.deepStrictEqual(yield* told(lines), [{ _tag: "tasks" }]);
      assert.deepStrictEqual(yield* told("W-1 Logo files due today."), [task]);
      // Held through her away time, it posts under the hold's id and still opens Tasks.
      yield* sql`INSERT INTO avalon_held_posts (hold_id, org_id, chat_id, person_id, kind, body,
          audience, held_at, deliver_at)
        VALUES ('hold-1', 'org_01', 'chat_team', ${member}, ${`${STORED_ID.holderDash}held`}, ${lines}, 'chat',
          0, 0)`;
      assert.deepStrictEqual(yield* told(lines, "system", `${STORED_ID.held}hold-1`), [
        { _tag: "tasks" },
      ]);
      // An agent naming several still opens the chat; a key she may not open is never counted.
      assert.deepStrictEqual(yield* told(lines, { agentMemberId: "m_fin" }), [undefined]);
      assert.deepStrictEqual(yield* told("2 of your tasks need you:\n• W-1\n• W-9"), [task]);
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("rings a page's takeaway without its figure reference", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql } = yield* seed;
      const messageId = yield* postMessage(sql, { agentMemberId: "m_fin" }, "posted", {
        body: "Two tasks are late.\n\n```avalon_visual This week\nf_example000\n```",
      });
      yield* sql`UPDATE avalon_messages SET chat_id = 'chat_dm' WHERE message_id = ${messageId}`;
      yield* notify({ _tag: "message", orgId, messageId });
      assert.isAbove(apns.sent.length, 0);
      for (const alert of alerts(apns.sent)) assert.strictEqual(alert?.body, "Two tasks are late.");
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect.each([
    "![x](https://example.invalid/p) <img src=x> [a](https://example.invalid)",
    "t3-thread:abc",
    "See [foo](t3-thread:abc) now",
  ])("rings words Avalon quoted as written, with none of their markup taken away: %s", (words) => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql } = yield* seed;
      const messageId = yield* postMessage(sql, "system", "posted", {
        chatId: "chat_dm",
        kind: "system",
        body: `Reminder: “${avalonCodeSpan(words)}”`,
      });
      yield* notify({ _tag: "message", orgId, messageId });
      assert.isAbove(apns.sent.length, 0);
      for (const alert of alerts(apns.sent))
        assert.strictEqual(alert?.body, `Reminder: “${words}”`);
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("rings a person's code as it always did, its spaces kept", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql } = yield* seed;
      const messageId = yield* postMessage(
        sql,
        { personId: owner, memberId: "m_owner" },
        "posted",
        {
          body: "Run `npm test` and `npm build`",
          mentions: ["m_priya"],
        },
      );
      yield* notify({ _tag: "message", orgId, messageId });
      assert.isAbove(apns.sent.length, 0);
      for (const alert of alerts(apns.sent))
        assert.strictEqual(alert?.body, "Run npm test and npm build");
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("one reply's three bubbles ring and count only once on each device", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql } = yield* seed;
      const ids = yield* Effect.forEach(
        ["CI is green.", "The build passed.", "It's ready to ship."],
        (body, index) =>
          postMessage(sql, { agentMemberId: "m_fin_dm" }, "posted", {
            chatId: "chat_dm",
            body,
            silent: index > 0,
          }),
      );
      for (const messageId of ids) yield* notify({ _tag: "message", orgId, messageId });
      assert.deepStrictEqual(
        apns.sent
          .map((push) => [push.token, (push.payload as { aps: { badge: number } }).aps.badge])
          .toSorted(),
        [
          [ownerPhone, 1],
          [ownerTablet, 1],
        ].toSorted(),
      );
      assert.deepStrictEqual(
        alerts(apns.sent).map((alert) => alert?.body),
        ["CI is green.", "CI is green."],
      );
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("a card its turn's reply already rang for rings only those the reply didn't", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql } = yield* seed;
      // The lead asks both people in the group; its reply goes on to name only Priya.
      const card = yield* postWidget(
        sql,
        "choice",
        { question: "Which projects are finished?", options: [] },
        [owner, member],
        "",
      );
      const reply = yield* postMessage(sql, { agentMemberId: "m_fin" }, "posted", {
        body: "PR #87 isn't ready to merge.",
        mentions: ["m_priya"],
      });
      // The reply covers Priya, so the card notifies only the owner.
      yield* notify({ _tag: "message", orgId, messageId: reply });
      apns.sent.length = 0;
      yield* notify({ _tag: "widget", orgId, widgetId: card, covered: [reply] });
      assert.deepStrictEqual(
        apns.sent.map((push) => push.token),
        [ownerPhone, ownerTablet],
      );
      // Without a 30-minute ring cap, a follow-up reply also rings Priya and covers her.
      const again = yield* postMessage(sql, { agentMemberId: "m_fin" }, "posted", {
        body: "Still waiting on CI.",
        mentions: ["m_priya"],
      });
      yield* TestClock.adjust("1 minute");
      yield* sql`UPDATE avalon_messages SET created_at = ${DateTime.formatIso(DateTime.makeUnsafe(NOW + 60_000))}
        WHERE message_id = ${again}`;
      yield* notify({ _tag: "message", orgId, messageId: again });
      assert.isDefined(alerts(apns.sent.slice(-1))[0]);
      apns.sent.length = 0;
      yield* notify({ _tag: "widget", orgId, widgetId: card, covered: [again] });
      assert.deepStrictEqual(
        apns.sent.map((push) => push.token),
        [ownerPhone, ownerTablet],
      );
      // In the owner's DM the reply rings him, so the card adds no second banner.
      yield* sql`UPDATE avalon_widgets SET chat_id = 'chat_dm' WHERE widget_id = ${card}`;
      yield* sql`UPDATE avalon_messages SET chat_id = 'chat_dm' WHERE message_id IN (${reply},
        (SELECT message_id FROM avalon_widgets WHERE widget_id = ${card}))`;
      yield* notify({ _tag: "message", orgId, messageId: reply });
      apns.sent.length = 0;
      assert.strictEqual(
        (yield* notify({ _tag: "widget", orgId, widgetId: card, covered: [reply] })).sent,
        0,
      );
      // The card's own message has no words, so it never rings as a message either.
      const [{ messageId: anchor }] = (yield* sql<{ messageId: AvalonMessageId }>`
        SELECT message_id AS "messageId" FROM avalon_widgets WHERE widget_id = ${card}`) as [
        { messageId: AvalonMessageId },
      ];
      yield* sql`UPDATE avalon_messages SET body = 'The review is tomorrow.', source_wakeup_id = 'asked', posting_wakeup_id = 'asked', widget_id = ${card}
        WHERE message_id = ${anchor}`;
      assert.strictEqual((yield* notify({ _tag: "message", orgId, messageId: anchor })).sent, 0);
      yield* sql`UPDATE avalon_widgets SET awaiting_json = '[]' WHERE widget_id = ${card}`;
      assert.strictEqual((yield* notify({ _tag: "message", orgId, messageId: anchor })).sent, 0);
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect(
    "an open question's notification is the question, not the message it hangs under",
    () => {
      const apns = makeApns();
      return Effect.gen(function* () {
        const { notify, sql } = yield* seed;
        yield* TestClock.setTime(Date.parse("2026-11-08T14:00:00Z"));
        const chatId = AvalonChatId.make("chat_dm");
        const question =
          "Arjun got 10,000 on 4 Jul and 5,000 on 10 Jul. What were these two transfers?";
        const reply =
          "Your 36,000 to yourself on 21 Oct is already accounted for: Avalon Flow applied it across your older expenses.";
        const options = [
          { optionId: "reimbursement", label: "Reimbursements" },
          { optionId: "advance", label: "Advances" },
          { optionId: "other", label: "Something else" },
        ];
        const card = (
          body: string,
          choices: typeof options,
          { brief = false, asked = true, prompt = question } = {},
        ) =>
          Effect.gen(function* () {
            const messageId = yield* postMessage(sql, { agentMemberId: "m_fin_dm" }, "posted", {
              chatId,
              body,
            });
            const widgetId = AvalonWidgetId.make(`w_${messageId}`);
            const state = { question: prompt, detail: null, options: choices, answer: null };
            yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class,
              type, revision, state_json, awaiting_json, updated_at)
            VALUES (${widgetId}, ${orgId}, ${chatId}, ${messageId}, 'native', 'choice', 1,
              ${JSON.stringify(state)}, ${JSON.stringify([owner])}, ${T})`;
            if (brief)
              yield* sql`UPDATE avalon_messages SET form = 'brief' WHERE message_id = ${messageId}`;
            if (asked)
              yield* sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id,
                chat_id, kind, widget_id, question, safe, asked_at, due_at, act_at, state)
              VALUES (${`q_${widgetId}`}, ${orgId}, 'lead_fin', ${owner}, ${chatId}, 'card',
                ${widgetId}, ${prompt}, 0, ${NOW}, ${NOW}, ${NOW}, 'open')`;
            apns.sent.length = 0;
            yield* notify({ _tag: "widget", orgId, widgetId });
            const [push] = apns.sent;
            assert.isDefined(push);
            return {
              alert: alerts([push])[0],
              category: (push.payload as { aps: { category?: string } }).aps.category,
            };
          });

        assert.deepStrictEqual(yield* card(reply, options), {
          alert: { title: "Finance · Question", body: question },
          category: "avalon.message",
        });
        assert.deepStrictEqual(
          yield* card("## Needs you\n- The Orbit Dental renewal is due.", options, { brief: true }),
          {
            alert: { title: "Finance · Morning brief", body: `Good morning · ${question}` },
            category: "avalon.message",
          },
        );
        assert.deepStrictEqual(yield* card(reply, options.slice(0, 2)), {
          alert: {
            title: "Finance · Question",
            body: `${question}\n1 · Reimbursements\n2 · Advances`,
          },
          category: "avalon.choice",
        });
        const confirm = "Confirm the expense record for Orbit Dental.";
        assert.deepStrictEqual(
          yield* card(
            confirm,
            [
              { optionId: "confirm", label: "Confirm" },
              { optionId: "cancel", label: "Cancel" },
            ],
            { asked: false, prompt: "Record the Orbit Dental expense?" },
          ),
          { alert: { title: "Finance · Question", body: confirm }, category: "avalon.message" },
        );
      }).pipe(Effect.provide(build(apns)));
    },
  );

  it.effect("a check-in's banner names that check-in after its turn has ended", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql } = yield* seed;
      const dm = { agentMemberId: "m_fin_dm" } as const;
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json,
          worker_projects_json, owner_chat_id)
        VALUES ('lead_fin', 'org_01', 'Finance', 0, '[]', '[]', 'chat_dm')`;
      const iso = (at: number) => DateTime.formatIso(DateTime.makeUnsafe(at));
      /** A turn that ran at `at` and ended a minute later, and the message it wrote. */
      const turn = (id: string, at: number, scheduleId: string | null, form: "brief" | null) =>
        Effect.gen(function* () {
          yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at,
              ended_at, status, event_ids)
            VALUES (${id}, 'org_01', 'lead_fin', 'opus', ${at}, ${at + 60_000}, 'completed',
              ${JSON.stringify([`ev_${id}`])})`;
          yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
              received_at, queued_at, state, wakeup_id)
            VALUES (${`ev_${id}`}, 'org_01', 'lead_fin', 'pulse', 'P2',
              ${JSON.stringify(scheduleId === null ? { factKeys: [] } : { checkIn: { scheduleId, title: "Payroll check", what: "", slot: "" } })},
              ${at}, ${at}, 'done', ${id})`;
          const messageId = yield* postMessage(sql, dm, "posted", {
            chatId: "chat_dm",
            body: "## Needs you\n- The Orbit Dental renewal waits on you.",
          });
          yield* sql`UPDATE avalon_messages SET form = ${form}, created_at = ${iso(at + 30_000)},
              posting_wakeup_id = ${id}
            WHERE message_id = ${messageId}`;
          return messageId;
        });
      const title = (messageId: AvalonMessageId) =>
        Effect.gen(function* () {
          apns.sent.length = 0;
          yield* notify({ _tag: "message", orgId, messageId });
          return alerts(apns.sent.slice(0, 1))[0]?.title;
        });
      // From 18:00 in New York, where an hour alone would call any brief the evening summary;
      // each Run now 40 minutes after the last, past the half hour's one ring.
      const evening = Date.parse("2026-11-09T23:00:00Z");
      for (const [index, [scheduleId, named]] of [
        ["checkin-weekly", "Finance · Weekly brief"],
        ["checkin-morning", "Finance · Morning brief"],
        ["checkin-afternoon", "Finance · Check-in"],
        ["checkin-evening", "Finance · Evening summary"],
        ["sched_payroll", "Finance · Check-in"],
      ].entries()) {
        const at = evening + index * 40 * 60_000;
        const brief = yield* turn(`wk_${scheduleId}`, at, scheduleId ?? null, "brief");
        yield* TestClock.setTime(at + 5 * 60_000);
        assert.strictEqual(yield* title(brief), named, `Run now of ${scheduleId}`);
      }
      // Monday's weekly brief at its 09:00, sent once its turn is over.
      const monday = Date.parse("2026-11-16T14:00:00Z");
      const weekly = yield* turn("wk_monday", monday, "checkin-weekly", "brief");
      yield* TestClock.setTime(monday + 10 * 60_000);
      assert.strictEqual(yield* title(weekly), "Finance · Weekly brief");
      // A brief that carries a card names its check-in too.
      const card = yield* postWidget(sql, "choice", { question: "Renew?", options: [] }, [owner]);
      yield* sql`UPDATE avalon_widgets SET chat_id = 'chat_dm' WHERE widget_id = ${card}`;
      yield* sql`UPDATE avalon_messages SET chat_id = 'chat_dm', form = 'brief',
          body = '## Needs you\n- Renew Orbit Dental on the same terms?', author_kind = 'agent',
          author_agent_id = 'lead_fin', author_owner_person_id = ${owner},
          author_thread_id = 'thread-fin', author_member_id = 'm_fin_dm', created_at = ${iso(monday + 30_000)},
          posting_wakeup_id = 'wk_monday'
        WHERE message_id = (SELECT message_id FROM avalon_widgets WHERE widget_id = ${card})`;
      apns.sent.length = 0;
      yield* notify({ _tag: "widget", orgId, widgetId: card });
      assert.strictEqual(alerts(apns.sent.slice(0, 1))[0]?.title, "Finance · Weekly brief");
      // A plain line from a turn that was no check-in keeps its own title.
      const plain = yield* turn("wk_plain", monday + 3_600_000, null, null);
      yield* TestClock.setTime(monday + 3_600_000 + 5 * 60_000);
      assert.strictEqual(yield* title(plain), "Finance · Update");
      // Avalon's own brief, written while a check-in's turn runs, is not that check-in's.
      const running = monday + 2 * 3_600_000;
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status,
          event_ids)
        VALUES ('wk_payroll_running', 'org_01', 'lead_fin', 'opus', ${running}, 'running',
          '["ev_wk_payroll_running"]')`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, wakeup_id)
        VALUES ('ev_wk_payroll_running', 'org_01', 'lead_fin', 'pulse', 'P2',
          ${JSON.stringify({ checkIn: { scheduleId: "sched_payroll", title: "Payroll check", what: "", slot: "" } })},
          ${running}, ${running}, 'claimed', 'wk_payroll_running')`;
      const avalonOwn = yield* postMessage(sql, dm, "posted", {
        chatId: "chat_dm",
        body: "## Needs you\n- Invented line Avalon wrote itself.",
      });
      yield* sql`UPDATE avalon_messages SET form = 'brief', created_at = ${iso(running + 30_000)},
          posting_wakeup_id = NULL
        WHERE message_id = ${avalonOwn}`;
      yield* TestClock.setTime(running + 5 * 60_000);
      assert.notStrictEqual(yield* title(avalonOwn), "Finance · Check-in");
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("says what each notice is, and rings for your own work and Avalon's choices", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql } = yield* seed;
      const dm = { agentMemberId: "m_fin_dm" } as const;
      const told = () =>
        apns.sent.slice(0, 1).map((push) => {
          const { aps, body } = push.payload as {
            aps: { alert?: { title: string; body: string } };
            body: { subject?: unknown };
          };
          return { alert: aps.alert ?? null, subject: body.subject ?? null };
        })[0];
      const say = (body: string, options: { messageId?: string; kind?: "system" } = {}) =>
        Effect.gen(function* () {
          apns.sent.length = 0;
          const messageId = yield* postMessage(
            sql,
            options.kind === "system" ? "system" : dm,
            "posted",
            { chatId: "chat_dm", body, ...options },
          );
          yield* notify({ _tag: "message", orgId, messageId });
          return { messageId, ...told() };
        });
      // 09:00 in New York: the morning brief rings and spends the half hour's one ring.
      yield* TestClock.setTime(Date.parse("2026-11-08T14:00:00Z"));
      apns.sent.length = 0;
      const brief = yield* postMessage(sql, dm, "posted", {
        chatId: "chat_dm",
        body: "## Needs you\n- The Orbit Dental renewal waits on you.\n\n## Money\nNothing new.",
      });
      yield* sql`UPDATE avalon_messages SET form = 'brief' WHERE message_id = ${brief}`;
      yield* notify({ _tag: "message", orgId, messageId: brief });
      assert.deepStrictEqual(told(), {
        alert: {
          title: "Finance · Morning brief",
          body: "Good morning · The Orbit Dental renewal waits on you.",
        },
        // A tap opens the brief itself, not wherever the chat was left.
        subject: { _tag: "message", messageId: brief },
      });
      // Avalon's word on her own work rings after it; an agent's other unprompted line doesn't.
      const due = yield* say("W-8 Sign the NDA due today.", {
        messageId: `${STORED_ID.holderDash}due`,
        kind: "system",
      });
      assert.deepStrictEqual(due.alert, {
        title: "Finance · Your tasks",
        body: "W-8 Sign the NDA due today.",
      });
      assert.deepStrictEqual((yield* say("Payroll for November is ready.")).alert, {
        title: "Finance · Update",
        body: "Payroll for November is ready.",
      });
      // So does a default Avalon took for her, as a line or as a card with Undo.
      const taken = yield* say("Nobody answered, so I went with “Same terms” for C-2 Orbit.", {
        messageId: `${STORED_ID.defaultTaken}q1`,
      });
      assert.deepStrictEqual(taken.alert?.title, "Finance · Decided for you");
      // Held through her quiet hours, it rings at their end though another held line rang first.
      yield* TestClock.setTime(Date.parse("2026-11-09T13:00:00Z"));
      yield* sql`INSERT INTO avalon_held_posts (hold_id, org_id, chat_id, person_id, kind, body,
          audience, held_at, deliver_at, agent_id)
        VALUES ('hold-relay', 'org_01', 'chat_dm', ${owner}, ${`${STORED_ID.relay}wk:1`}, 'From Priya', 'chat',
            0, 0, 'lead_fin'),
          ('hold-taken', 'org_01', 'chat_dm', ${owner}, ${`${STORED_ID.defaultTaken}q2`}, 'I went', 'chat',
            1, 0, 'lead_fin')`;
      assert.isNotNull(
        (yield* say("Priya asked: are we closed Friday?", {
          messageId: `${STORED_ID.held}hold-relay`,
        })).alert,
      );
      assert.deepStrictEqual(
        (yield* say("Nobody answered, so I went with “Keep it”.", {
          messageId: `${STORED_ID.held}hold-taken`,
        })).alert?.title,
        "Finance · Decided for you",
      );
      const card = (type: string, state: object, clientId: string | null, body = "") =>
        Effect.gen(function* () {
          const widgetId = yield* postWidget(sql, type, state, [owner], body);
          yield* sql`UPDATE avalon_widgets SET chat_id = 'chat_dm' WHERE widget_id = ${widgetId}`;
          yield* sql`UPDATE avalon_messages SET chat_id = 'chat_dm', client_message_id = ${clientId}
            WHERE message_id = (SELECT message_id FROM avalon_widgets WHERE widget_id = ${widgetId})`;
          apns.sent.length = 0;
          yield* notify({ _tag: "widget", orgId, widgetId });
          return told()?.alert;
        });
      assert.deepStrictEqual(
        yield* card("choice", { question: "Renew Orbit on the same terms?", options: [] }, null),
        { title: "Finance · Question", body: "Renew Orbit on the same terms?" },
      );
      assert.strictEqual(
        (yield* card(
          "choice",
          { question: "Undo?", options: [] },
          `send:${STORED_ID.defaultTaken}q3`,
        ))?.title,
        "Finance · Decided for you",
      );
      // A brief that carries a card opens under its greeting, as one without a card does.
      const briefCard = yield* postWidget(
        sql,
        "choice",
        { question: "Renew?", options: [] },
        [owner],
        "## Needs you\n- Renew Orbit Dental on the same terms?",
      );
      yield* sql`UPDATE avalon_widgets SET chat_id = 'chat_dm' WHERE widget_id = ${briefCard}`;
      yield* sql`UPDATE avalon_messages SET chat_id = 'chat_dm', form = 'brief'
        WHERE message_id = (SELECT message_id FROM avalon_widgets WHERE widget_id = ${briefCard})`;
      apns.sent.length = 0;
      yield* notify({ _tag: "widget", orgId, widgetId: briefCard });
      assert.deepStrictEqual(told()?.alert, {
        title: "Finance · Morning brief",
        body: "Good morning · Renew Orbit Dental on the same terms?",
      });

      // A reply whose turn left a card waiting on her opens at that card, wherever it sits.
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json,
          worker_projects_json, owner_chat_id)
        VALUES ('lead_fin', 'org_01', 'Finance', 0, '[]', '[]', 'chat_dm')`;
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status,
          event_ids)
        VALUES ('wk_plan', 'org_01', 'lead_fin', 'opus', ${NOW}, 'running', '[]')`;
      const asked = yield* postWidget(sql, "choice", { question: "Meera?", options: [] }, [owner]);
      const [{ anchor }] = (yield* sql<{ anchor: AvalonMessageId }>`SELECT message_id AS anchor
        FROM avalon_widgets WHERE widget_id = ${asked}`) as [{ anchor: AvalonMessageId }];
      yield* sql`UPDATE avalon_widgets SET chat_id = 'chat_dm' WHERE widget_id = ${asked}`;
      yield* sql`UPDATE avalon_messages SET chat_id = 'chat_dm', body = '', source_wakeup_id = 'wk_plan', posting_wakeup_id = 'wk_plan'
        WHERE message_id = ${anchor}`;
      const plan = yield* say("I've written next week's plan; Meera waits on your yes.");
      assert.deepStrictEqual(plan.subject, { _tag: "message", messageId: anchor });
      // Answered, the card no longer waits, and the reply opens the chat as before.
      yield* sql`UPDATE avalon_widgets SET awaiting_json = '[]' WHERE widget_id = ${asked}`;
      assert.isNull((yield* say("One more change to the plan.")).subject);
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("rings a person in a group only for what concerns them, and always in a DM", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql } = yield* seed;
      const fin = { agentMemberId: "m_fin" } as const;
      const priyaSaid = yield* postMessage(sql, { personId: member, memberId: "m_priya" });
      const long = `Payroll for November is ready to review. ${"The totals match the ledger. ".repeat(8)}`;
      const cases = [
        ["an agent line in the group", fin, {}, []],
        ["a mention of Priya", fin, { mentions: ["m_priya"] }, [memberPhone]],
        [
          "the owner's reply to Priya",
          { personId: owner, memberId: "m_owner" },
          { replyTo: priyaSaid },
          [memberPhone],
        ],
        // The owner mentions Priya; the owner never hears their own message.
        [
          "the owner's own mention",
          { personId: owner, memberId: "m_owner" },
          { mentions: ["m_priya", "m_owner"] },
          [memberPhone],
        ],
        [
          "the lead in the owner's DM",
          { agentMemberId: "m_fin_dm" },
          { chatId: "chat_dm" },
          [ownerPhone, ownerTablet],
        ],
      ] as const;
      const earlier = new Set<string | undefined>();
      for (const [name, author, options, expected] of cases) {
        apns.sent.length = 0;
        const messageId = yield* postMessage(sql, author, "posted", options);
        yield* notify({ _tag: "message", orgId, messageId });
        assert.deepStrictEqual(
          apns.sent.map((push) => push.token),
          [...expected],
          name,
        );
        for (const push of apns.sent) earlier.add(push.collapseId);
      }

      // No 30-minute ring cap: another line for Priya rings right away.
      apns.sent.length = 0;
      const again = yield* postMessage(sql, fin, "posted", { mentions: ["m_priya"] });
      yield* notify({ _tag: "message", orgId, messageId: again });
      assert.isDefined(alerts(apns.sent)[0]);
      yield* TestClock.adjust("31 minutes");

      apns.sent.length = 0;
      const mention = yield* postMessage(sql, fin, "posted", {
        mentions: ["m_priya"],
        body: "**Priya**, can you check the [invoice](https://x.test/1)?",
      });
      yield* notify({ _tag: "message", orgId, messageId: mention });
      assert.deepStrictEqual(alerts(apns.sent), [
        { title: "Payments team · Finance", body: "Priya, can you check the invoice?" },
      ]);
      assert.match(
        apns.sent[0]?.collapseId ?? "",
        new RegExp(String.raw`^${STORED_ID.prefix}[0-9a-f]{12}$`),
      );
      assert.include(
        JSON.stringify(apns.sent[0]?.payload),
        '"deepLink":"/avalon/env_avalon/org_01/chats/chat_team"',
      );
      // Each message is its own notification: a phone tells taps apart by this id.
      assert.isFalse(earlier.has(apns.sent[0]?.collapseId));

      apns.sent.length = 0;
      const dm = yield* postMessage(sql, { agentMemberId: "m_fin_dm" }, "posted", {
        chatId: "chat_dm",
        body: long,
      });
      yield* notify({ _tag: "message", orgId, messageId: dm });
      const [first] = alerts(apns.sent);
      // In a direct chat the title says what kind of notice it is.
      assert.strictEqual(first?.title, "Finance · Update");
      // The whole reply: the lock screen shows it all, nothing cut at a banner's length.
      assert.strictEqual(first?.body, long.trim());

      // One past APNs' payload limit is cut to fit it, at the end of a sentence.
      apns.sent.length = 0;
      const essay = yield* postMessage(sql, { personId: member, memberId: "m_priya" }, "posted", {
        mentions: ["m_owner"],
        body: "The Q3 ledger reconciles against the bank statement line by line. ".repeat(90),
      });
      yield* notify({ _tag: "message", orgId, messageId: essay });
      assert.lengthOf(alerts(apns.sent), 2);
      for (const push of apns.sent) {
        assert.isAtMost(new TextEncoder().encode(JSON.stringify(push.payload)).length, 4096);
        assert.match(alerts([push])[0]?.body ?? "", /line by line\.…$/);
      }

      // A check-in greets only when it has sections, and then leads with its first real line.
      for (const [body, expected] of [
        ["Done.", /^Done\.$/],
        [
          "## Work\nW-2 is due today.\n\n## Money\nNothing new.",
          /^Good (morning|afternoon|evening) · W-2 is due today\.$/,
        ],
      ] as const) {
        yield* TestClock.adjust("31 minutes");
        apns.sent.length = 0;
        const brief = yield* postMessage(sql, { agentMemberId: "m_fin_dm" }, "posted", {
          chatId: "chat_dm",
          body,
        });
        yield* sql`UPDATE avalon_messages SET form = 'brief' WHERE message_id = ${brief}`;
        yield* notify({ _tag: "message", orgId, messageId: brief });
        assert.match(alerts(apns.sent)[0]?.body ?? "", expected);
      }

      apns.sent.length = 0;
      yield* sql`UPDATE avalon_people SET display_name = 'Rhea Das' WHERE person_id = ${member}`;
      const words = "Can you review the Lumen invoice?";
      const relayed = yield* postMessage(sql, { agentMemberId: "m_fin_dm" }, "posted", {
        chatId: "chat_dm",
        body: `Rhea Das asked Finance:\n"${words}"`,
      });
      yield* sql`UPDATE avalon_messages SET relay_json = ${JSON.stringify({
        kind: "sent_by",
        personId: member,
        agentId: "lead_fin",
      })} WHERE message_id = ${relayed}`;
      yield* notify({ _tag: "message", orgId, messageId: relayed });
      assert.deepStrictEqual(alerts(apns.sent), [
        { title: "Rhea, via Finance", body: words },
        { title: "Rhea, via Finance", body: words },
      ]);
      // Asked by two people at once, it names both, as the chat does.
      apns.sent.length = 0;
      const nudged = yield* postMessage(sql, { agentMemberId: "m_fin_dm" }, "posted", {
        chatId: "chat_dm",
        body: "The Lumen invoice is due today.",
      });
      yield* sql`UPDATE avalon_messages SET relay_json = ${JSON.stringify({
        kind: "sent_by",
        agentId: "lead_fin",
        personName: "Rhea Das and Sam Roy",
      })} WHERE message_id = ${nudged}`;
      yield* notify({ _tag: "message", orgId, messageId: nudged });
      assert.strictEqual(alerts(apns.sent)[0]?.title, "Rhea Das and Sam Roy, via Finance");

      // The lead's answer in the group rings whoever it is answering, named or not.
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json,
          worker_projects_json, owner_chat_id)
        VALUES ('lead_fin', 'org_01', 'Finance', 0, '[]', '[]', 'chat_dm')`;
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status,
          event_ids)
        VALUES ('wk_answer', 'org_01', 'lead_fin', 'opus', ${NOW}, 'running', '["ev_answer"]')`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, wakeup_id)
        VALUES ('ev_answer', 'org_01', 'lead_fin', 'chat.message', 'P2',
          ${JSON.stringify({ chatId: "chat_team", messageId: priyaSaid })}, ${NOW}, ${NOW},
          'claimed', 'wk_answer')`;
      apns.sent.length = 0;
      yield* notify({ _tag: "message", orgId, messageId: yield* postMessage(sql, fin, "posted") });
      assert.deepStrictEqual(
        apns.sent.map((push) => push.token),
        [memberPhone],
      );
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect(
    "the first unprompted line after a quiet spell rings, even before a phone was there",
    () => {
      const apns = makeApns();
      return Effect.gen(function* () {
        const { notify, sql, devices } = yield* seed;
        const fin = { agentMemberId: "m_fin" } as const;
        const mention = () => postMessage(sql, fin, "posted", { mentions: ["m_priya"] });
        // Priya's phone is not registered yet: what was meant to ring her reached nothing.
        yield* sql`DELETE FROM avalon_push_devices WHERE person_id = ${member}`;
        yield* notify({ _tag: "message", orgId, messageId: yield* mention() });
        yield* devices.register(caller("sess-member", member), {
          orgId,
          token: memberPhone,
          platform: "ios",
          apsEnvironment: "development",
        });
        yield* TestClock.adjust("2 minutes");
        apns.sent.length = 0;
        yield* notify({ _tag: "message", orgId, messageId: yield* mention() });
        assert.deepStrictEqual(alerts(apns.sent).length, 1);
        assert.isDefined(alerts(apns.sent)[0]);
        // No 30-minute ring cap: the next line rings right away too.
        apns.sent.length = 0;
        yield* notify({ _tag: "message", orgId, messageId: yield* mention() });
        assert.isDefined(alerts(apns.sent)[0]);

        // A line she reads as it lands, with the chat open, spends no ring either.
        yield* TestClock.adjust("31 minutes");
        const presence = yield* AvalonPushPresence;
        const watching = yield* presence
          .watch(watcher(AuthSessionId.make("sess-member")), AvalonChatId.make("chat_team"))
          .pipe(Stream.runDrain, Effect.forkChild({ startImmediately: true }));
        apns.sent.length = 0;
        yield* notify({ _tag: "message", orgId, messageId: yield* mention() });
        assert.deepStrictEqual(apns.sent, []);
        yield* Fiber.interrupt(watching);
        yield* notify({ _tag: "message", orgId, messageId: yield* mention() });
        assert.isDefined(alerts(apns.sent)[0]);
      }).pipe(Effect.provide(build(apns)));
    },
  );

  it.effect(
    "a new trouble notice rings after an agent rang within the ration; a redraw does not",
    () => {
      const apns = makeApns();
      return Effect.gen(function* () {
        const { notify, sql } = yield* seed;
        const sounds = () =>
          apns.sent.map((push) => (push.payload as { aps: { sound?: string } }).aps.sound);
        const agent = yield* postMessage(sql, { agentMemberId: "m_fin_dm" }, "posted", {
          chatId: "chat_dm",
        });
        yield* notify({ _tag: "message", orgId, messageId: agent });
        assert.deepStrictEqual(sounds(), ["default", "default"]);
        apns.sent.length = 0;

        const body = "Dispatch stopped being read.";
        const messageId = yield* postMessage(sql, "system", "posted", {
          chatId: "chat_dm",
          body,
          kind: "system",
        });
        yield* sql`INSERT INTO avalon_troubles (org_id, trouble_id, cause, opened_at, told_at)
        VALUES (${orgId}, ${messageId}, 'connection', ${NOW}, ${NOW})`;
        const widgetId = AvalonWidgetId.make(messageId);
        yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
          revision, state_json, awaiting_json, updated_at)
        VALUES (${widgetId}, ${orgId}, 'chat_dm', ${messageId}, 'native', 'host_trouble', 1, '{}', '[]', ${T})`;
        yield* notify({ _tag: "message", orgId, messageId });
        assert.deepStrictEqual(
          alerts(apns.sent).map((alert) => alert?.body),
          [body, body],
        );
        assert.deepStrictEqual(sounds(), ["default", "default"]);

        apns.sent.length = 0;
        yield* sql`UPDATE avalon_widgets SET revision = 2 WHERE org_id = ${orgId} AND widget_id = ${widgetId}`;
        assert.strictEqual((yield* notify({ _tag: "widget", orgId, widgetId })).sent, 0);
        assert.deepStrictEqual(apns.sent, []);

        yield* TestClock.adjust("27 hours");
        const nextDay = yield* Clock.currentTimeMillis;
        yield* sql`UPDATE avalon_troubles SET closed_at = ${NOW} WHERE trouble_id = ${messageId}`;
        const quiet = yield* postMessage(sql, "system", "posted", {
          chatId: "chat_dm",
          body,
          kind: "system",
        });
        yield* sql`INSERT INTO avalon_troubles (org_id, trouble_id, cause, opened_at, told_at)
          VALUES (${orgId}, ${quiet}, 'connection', ${nextDay}, ${nextDay})`;
        yield* notify({ _tag: "message", orgId, messageId: quiet });
        assert.deepStrictEqual(
          alerts(apns.sent).map((alert) => alert?.body),
          [body, body],
        );
        assert.deepStrictEqual(sounds(), [undefined, undefined]);
      }).pipe(Effect.provide(build(apns)));
    },
  );

  it.effect("rings each person on their own clock and working hours", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql } = yield* seed;
      const fin = { agentMemberId: "m_fin" } as const;
      const tokens = () => apns.sent.map((push) => push.token);
      const rung = () =>
        apns.sent.flatMap((push) =>
          (push.payload as { aps: { sound?: unknown } }).aps.sound === undefined
            ? []
            : [push.token],
        );
      // Priya is in India and works Monday to Friday, 10:00 to 18:00 there.
      yield* sql`UPDATE avalon_people SET time_zone = 'Asia/Kolkata',
          work_hours_json = '{"days":[1,2,3,4,5],"start":"10:00","end":"18:00"}'
        WHERE person_id = ${member}`;
      // Sunday 12:00 in India: outside Priya's working hours, so an unprompted agent line alerts
      // quietly (no ring); 01:30 in New York: the owner's quiet hours, also quiet.
      yield* TestClock.setTime(Date.parse("2026-11-08T06:30:00Z"));
      apns.sent.length = 0;
      yield* notify({
        _tag: "message",
        orgId,
        messageId: yield* postMessage(sql, fin, "posted", { mentions: ["m_priya", "m_owner"] }),
      });
      assert.deepStrictEqual(
        tokens().toSorted(),
        [ownerPhone, ownerTablet, memberPhone].toSorted(),
      );
      assert.deepStrictEqual(rung(), []);
      // A person's own message to Priya on her day off still rings.
      apns.sent.length = 0;
      yield* notify({
        _tag: "message",
        orgId,
        messageId: yield* postMessage(sql, { personId: owner, memberId: "m_owner" }, "posted", {
          mentions: ["m_priya"],
        }),
      });
      assert.deepStrictEqual(rung(), [memberPhone]);
      // Monday 11:00 in India: inside Priya's working hours, so an unprompted agent line rings.
      yield* TestClock.setTime(Date.parse("2026-11-09T05:30:00Z"));
      apns.sent.length = 0;
      yield* notify({
        _tag: "message",
        orgId,
        messageId: yield* postMessage(sql, fin, "posted", { mentions: ["m_priya"] }),
      });
      assert.deepStrictEqual(rung(), [memberPhone]);
      // Marked away on Monday 11:00: an unprompted agent line arrives quietly (no ring), while a
      // person's own message still rings.
      yield* sql`UPDATE avalon_people SET away_until = '2026-11-12' WHERE person_id = ${member}`;
      apns.sent.length = 0;
      yield* notify({
        _tag: "message",
        orgId,
        messageId: yield* postMessage(sql, fin, "posted", { mentions: ["m_priya"] }),
      });
      assert.deepStrictEqual(tokens(), [memberPhone]);
      assert.deepStrictEqual(rung(), []);
      apns.sent.length = 0;
      yield* notify({
        _tag: "message",
        orgId,
        messageId: yield* postMessage(sql, { personId: owner, memberId: "m_owner" }, "posted", {
          mentions: ["m_priya"],
        }),
      });
      assert.deepStrictEqual(rung(), [memberPhone]);
      yield* sql`UPDATE avalon_people SET away_until = NULL WHERE person_id = ${member}`;
      // Back to Sunday 12:00 in India for the requested-reply check below.
      yield* TestClock.setTime(Date.parse("2026-11-08T06:30:00Z"));
      // Her tap on Friday started work whose helper finished now: its result answers her, so it
      // rings on her day off. The owner, who asked nothing and isn't named, hears nothing.
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json,
          worker_projects_json, owner_chat_id)
        VALUES ('lead_fin', 'org_01', 'Finance', 0, '[]', '[]', 'chat_dm')`;
      const tapped = yield* postMessage(sql, { personId: member, memberId: "m_priya" });
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status,
          event_ids)
        VALUES ('wk_friday', 'org_01', 'lead_fin', 'opus', 0, 'completed', '[]'),
          ('wk_result', 'org_01', 'lead_fin', 'opus', ${NOW}, 'running', '[]')`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, wakeup_id)
        VALUES ('ev_tap', 'org_01', 'lead_fin', 'widget.action', 'P0',
            ${JSON.stringify({ _tag: "widget.action", chatId: "chat_team", messageId: tapped })},
            0, 0, 'done', 'wk_friday'),
          ('ev_done', 'org_01', 'lead_fin', 'task.finished', 'P1',
            ${JSON.stringify({ _tag: "task.finished", chatId: "chat_team", askedIn: ["wk_friday"] })},
            0, 0, 'claimed', 'wk_result')`;
      yield* pairChat(sql);
      const fromOwner = { personId: owner, memberId: "m_owner_pair" };
      // A DM, a requested answer and its card ring on a day off or away, but not in quiet hours.
      for (const { at, away, quiet } of [
        { at: "2026-11-08T12:00:00+05:30", away: null, quiet: false },
        { at: "2026-11-08T21:00:00+05:30", away: "2026-11-12", quiet: true },
        { at: "2026-11-09T08:00:00+05:30", away: "2026-11-12", quiet: false },
      ]) {
        yield* TestClock.setTime(Date.parse(at));
        yield* sql`UPDATE avalon_people SET away_until = ${away} WHERE person_id = ${member}`;
        const dm = yield* postMessage(sql, fromOwner, "posted", { chatId: "chat_pair" });
        const reply = yield* postMessage(sql, fin, "posted", {
          body: "The vendor list is merged.",
        });
        const answering = yield* postWidget(sql, "task", { status: "needs_decision" }, [member]);
        yield* sql`UPDATE avalon_messages SET posting_wakeup_id = 'wk_result'
          WHERE message_id = ${answering.slice("w_".length)}`;
        for (const notification of [
          { _tag: "message", orgId, messageId: dm },
          { _tag: "message", orgId, messageId: reply },
          { _tag: "widget", orgId, widgetId: answering },
        ] as const) {
          apns.sent.length = 0;
          yield* notify(notification);
          assert.deepStrictEqual(tokens(), [memberPhone], at);
          assert.deepStrictEqual(rung(), quiet ? [] : [memberPhone], at);
          if (quiet) {
            const { aps } = apns.sent[0]!.payload as { aps: Record<string, unknown> };
            assert.strictEqual(aps["interruption-level"], "passive");
          }
        }
      }
      yield* sql`UPDATE avalon_people SET away_until = NULL WHERE person_id = ${member}`;
      yield* TestClock.setTime(Date.parse("2026-11-08T06:30:00Z"));
      yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE wakeup_id = 'wk_result'`;
      // A card nobody asked for, on her day off, arrives without a ring.
      apns.sent.length = 0;
      yield* notify({
        _tag: "widget",
        orgId,
        widgetId: yield* postWidget(sql, "task", { status: "needs_decision" }, [member]),
      });
      assert.deepStrictEqual(tokens(), [memberPhone]);
      assert.deepStrictEqual(rung(), []);
      // A person writing to her still rings, off hours; the owner's quiet hours stay quiet.
      apns.sent.length = 0;
      yield* notify({
        _tag: "message",
        orgId,
        messageId: yield* postMessage(sql, { personId: owner, memberId: "m_owner" }, "posted", {
          mentions: ["m_priya"],
        }),
      });
      assert.deepStrictEqual(rung(), [memberPhone]);
      // The old hold_outside_hours column is ignored: unprompted agent lines stay quiet on a day off.
      yield* sql`UPDATE avalon_people SET hold_outside_hours = 0 WHERE person_id = ${member}`;
      apns.sent.length = 0;
      yield* notify({
        _tag: "message",
        orgId,
        messageId: yield* postMessage(sql, fin, "posted", { mentions: ["m_priya"] }),
      });
      assert.deepStrictEqual(rung(), []);
      // Monday 12:00 in India: inside working hours, so an unprompted agent line rings.
      yield* sql`UPDATE avalon_people SET hold_outside_hours = NULL WHERE person_id = ${member}`;
      yield* TestClock.setTime(Date.parse("2026-11-09T06:30:00Z"));
      apns.sent.length = 0;
      yield* notify({
        _tag: "message",
        orgId,
        messageId: yield* postMessage(sql, fin, "posted", { mentions: ["m_priya"] }),
      });
      assert.deepStrictEqual(rung(), [memberPhone]);
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("counts the Chats list's unread across chats in the badge, and nothing else", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql } = yield* seed;
      const dm = { agentMemberId: "m_fin_dm" } as const;
      const read = yield* postMessage(sql, dm, "posted", { chatId: "chat_dm" });
      yield* sql`INSERT INTO avalon_read_state (org_id, chat_id, member_id, last_read_seq, updated_at)
        SELECT 'org_01', 'chat_dm', 'm_owner_dm', seq, ${T} FROM avalon_messages
        WHERE message_id = ${read}`;
      // Unread: one agent line in the group (it rang nobody, but it counts) and one in the DM.
      yield* postMessage(sql, { agentMemberId: "m_fin" });
      // The owner's own message isn't unread to them.
      yield* postMessage(sql, { personId: owner, memberId: "m_owner" });
      for (const [waitingId, resolvedAt] of [
        ["wait_open", null],
        ["wait_done", T],
      ] as const)
        yield* sql`INSERT INTO avalon_waiting (waiting_id, org_id, person_id, chat_id, reason,
            created_at, resolved_at)
          VALUES (${waitingId}, 'org_01', ${owner}, 'chat_team', 'question', ${T}, ${resolvedAt})`;
      // Avalon's silent bookkeeping rings nobody and never counts.
      apns.sent.length = 0;
      const silent = { chatId: "chat_dm", silent: true } as const;
      yield* notify({
        _tag: "message",
        orgId,
        messageId: yield* postMessage(sql, "system", "posted", silent),
      });
      assert.deepStrictEqual(apns.sent, []);
      yield* notify({
        _tag: "message",
        orgId,
        messageId: yield* postMessage(sql, dm, "posted", silent),
      });
      assert.deepStrictEqual(apns.sent, []);
      const messageId = yield* postMessage(sql, dm, "posted", { chatId: "chat_dm" });
      yield* notify({ _tag: "message", orgId, messageId });
      // One unread in the group and one in the DM; Waiting on you isn't unread, so it isn't counted.
      assert.deepStrictEqual(
        apns.sent.map((push) => (push.payload as { aps: { badge: number } }).aps.badge),
        [2, 2],
      );
    }).pipe(Effect.provide(build(apns)));
  });

  // Generated chats, readers and waiting items: the icon says what the Chats list adds up.
  const said = Arbitrary.all({
    inTeam: Arbitrary.schema(Schema.Boolean),
    by: Arbitrary.schema(Schema.Literals(["owner", "priya", "lead", "system"])),
    silent: Arbitrary.schema(Schema.Boolean),
  });
  const state = Arbitrary.all({
    messages: Arbitrary.array(said, { maxLength: 12 }),
    teamRead: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 14 }))),
    dmRead: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 14 }))),
    waiting: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))),
    teamArchived: Arbitrary.schema(Schema.Boolean),
    leftTeam: Arbitrary.schema(Schema.Boolean),
  });
  it.effect.prop(
    "the badge is the unread total of the chats the Chats list shows",
    [state],
    ([world]) => {
      const apns = makeApns();
      return Effect.gen(function* () {
        const { notify, sql } = yield* seed;
        const chats = yield* Repository.AvalonChatRepository;
        for (const message of world.messages) {
          const chatId = message.inTeam ? "chat_team" : "chat_dm";
          const author: Author =
            message.by === "owner"
              ? { personId: owner, memberId: message.inTeam ? "m_owner" : "m_owner_dm" }
              : message.by === "priya" && message.inTeam
                ? { personId: member, memberId: "m_priya" }
                : message.by === "lead"
                  ? { agentMemberId: message.inTeam ? "m_fin" : "m_fin_dm" }
                  : "system";
          yield* postMessage(sql, author, "posted", { chatId, silent: message.silent });
        }
        for (const [chatId, memberId, seq] of [
          ["chat_team", "m_owner", world.teamRead],
          ["chat_dm", "m_owner_dm", world.dmRead],
        ] as const)
          yield* sql`INSERT INTO avalon_read_state (org_id, chat_id, member_id, last_read_seq,
              updated_at) SELECT 'org_01', ${chatId}, ${memberId}, MIN(${seq}, COALESCE(MAX(seq), 0)), ${T}
              FROM avalon_messages WHERE org_id = 'org_01' AND chat_id = ${chatId}`;
        for (let index = 0; index < world.waiting; index++)
          yield* sql`INSERT INTO avalon_waiting (waiting_id, org_id, person_id, chat_id, reason,
              created_at) VALUES (${`wait_${index}`}, 'org_01', ${owner}, 'chat_dm', 'question', ${T})`;
        if (world.teamArchived)
          yield* sql`UPDATE avalon_chats SET archived_at = ${T} WHERE chat_id = 'chat_team'`;
        if (world.leftTeam)
          yield* sql`UPDATE avalon_chat_members SET left_at = ${T} WHERE member_id = 'm_owner'`;
        const ring = yield* postMessage(sql, { agentMemberId: "m_fin_dm" }, "posted", {
          chatId: "chat_dm",
        });
        // What the Chats list shows: each chat's own unread, for the chats it lists.
        let listed = 0;
        for (const [chatId, memberId] of [
          ["chat_team", "m_owner"],
          ["chat_dm", "m_owner_dm"],
        ] as const) {
          if (chatId === "chat_team" && (world.teamArchived || world.leftTeam)) continue;
          listed += yield* chats.unreadCount({
            orgId,
            chatId: AvalonChatId.make(chatId),
            memberId: AvalonMemberId.make(memberId),
          });
        }
        yield* notify({ _tag: "message", orgId, messageId: ring });
        const badges = apns.sent.map(
          (push) => (push.payload as { aps: { badge: number } }).aps.badge,
        );
        // The DM rings both of the owner's devices with the same number.
        assert.deepStrictEqual(badges, [listed, listed]);
      }).pipe(Effect.provide(build(apns)));
    },
    { arbitrary: { runs: 30 } },
  );

  it.effect("tells a person on their phones each time they link a device, loud", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql } = yield* seed;
      yield* sql`INSERT INTO auth_sessions (session_id, subject, scopes, method, issued_at,
          expires_at, client_label)
        VALUES ('sess-laptop', ${STORED_ID.memberSubject}, '[]', 'bearer-access-token', ${T},
          '2026-12-07T00:00:00.000Z', 'Laptop')`;
      for (const id of ["sess-member", "sess-laptop"])
        yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
          VALUES (${id}, 'org_01', ${member}, ${NOW})`;
      // The new device has a phone token of its own; it needs no word of itself.
      yield* (yield* AvalonPushDevices).register(caller("sess-laptop", member), {
        orgId,
        token: token("d"),
        platform: "ios",
        apsEnvironment: "development",
      });
      const desktop = yield* DesktopNotices.AvalonDesktopNotices;
      const laptop = yield* desktop.listen(orgId, member, AuthSessionId.make("sess-laptop"));
      const other = yield* desktop.listen(orgId, member, AuthSessionId.make("sess-member"));
      const linked = { _tag: "device", orgId, sessionId: "sess-laptop" } as const;
      assert.deepStrictEqual(yield* notify(linked), {
        status: "ready",
        sent: 1,
        suppressed: 0,
        failed: 0,
      });
      const [push] = apns.sent;
      assert.equal(push!.token, memberPhone);
      assert.deepStrictEqual((push!.payload as { aps: { alert: unknown } }).aps.alert, {
        title: "New device linked",
        body: AVALON_DEVICE_LINKED_NOTICE,
      });
      assert.equal(
        (push!.payload as { body: { deepLink: string } }).body.deepLink,
        "/avalon/env_avalon/org_01/people/h_member/devices",
      );
      const landing = {
        _tag: "device",
        personId: member,
        deviceId: AuthSessionId.make("sess-laptop"),
      } as const;
      assert.deepStrictEqual(
        decodePushData((push!.payload as { body: unknown }).body).landing,
        landing,
      );
      assert.deepStrictEqual(yield* Queue.clear(laptop), []);
      assert.deepStrictEqual(
        (yield* Queue.clear(other)).map(({ title, ring, data }) => [title, ring, data.landing]),
        [["New device linked", true, landing]],
      );

      apns.sent.length = 0;
      const warning = yield* postMessage(sql, "system", "posted", {
        body: AVALON_DEVICE_LINKED_NOTICE,
        messageId: "device-linked:sess-laptop:chat_team",
        mentions: ["m_priya"],
      });
      yield* notify({ _tag: "message", orgId, messageId: warning });
      const companion = apns.sent.find((item) => item.token === memberPhone);
      const payload = companion?.payload as { body: unknown } | undefined;
      assert.deepStrictEqual(decodePushData(payload?.body).landing, landing);
      // A device already removed again announces nothing.
      apns.sent.length = 0;
      yield* sql`UPDATE avalon_session_bindings SET revoked_at = ${NOW} WHERE session_id = 'sess-laptop'`;
      yield* notify(linked);
      assert.deepStrictEqual(apns.sent, []);
      // Nor does one signed out outside Avalon, or one whose session has run out.
      yield* sql`UPDATE avalon_session_bindings SET revoked_at = NULL WHERE session_id = 'sess-laptop'`;
      yield* sql`UPDATE auth_sessions SET revoked_at = ${T} WHERE session_id = 'sess-laptop'`;
      yield* notify(linked);
      yield* sql`UPDATE auth_sessions SET revoked_at = NULL, expires_at = ${T}
        WHERE session_id = 'sess-laptop'`;
      yield* notify(linked);
      assert.deepStrictEqual(apns.sent, []);
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("sends a read's new badge, with no banner, to the reader's other devices", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql } = yield* seed;
      const presence = yield* AvalonPushPresence;
      const dm = AvalonChatId.make("chat_dm");
      const read = { _tag: "read", orgId, chatId: dm, memberId: AvalonMemberId.make("m_owner_dm") };
      const messageId = yield* postMessage(sql, { agentMemberId: "m_fin_dm" }, "posted", {
        chatId: "chat_dm",
      });
      yield* postMessage(sql, { agentMemberId: "m_fin" });
      yield* notify({ _tag: "message", orgId, messageId });
      // The phone is where the owner reads it, so only the tablet hears.
      yield* presence
        .watch(watcher(AuthSessionId.make("sess-owner-phone")), dm)
        .pipe(Stream.runDrain, Effect.forkChild({ startImmediately: true }));
      yield* sql`INSERT INTO avalon_read_state (org_id, chat_id, member_id, last_read_seq, updated_at)
        SELECT 'org_01', 'chat_dm', 'm_owner_dm', seq, ${T} FROM avalon_messages
        WHERE message_id = ${messageId}`;
      apns.sent.length = 0;
      assert.deepStrictEqual(yield* notify(read as Sender.AvalonPushNotification), {
        status: "ready",
        sent: 1,
        suppressed: 1,
        failed: 0,
      });
      assert.deepStrictEqual(
        apns.sent.map((push) => [push.token, push.collapseId, push.payload]),
        [
          [
            ownerTablet,
            undefined,
            {
              // It wakes the app, which takes the DM's banners off the pane: nothing there is unread.
              aps: { badge: 1, "content-available": 1 },
              body: {
                avalon: 1,
                orgId,
                chatId: dm,
                deepLink: "/avalon/env_avalon/org_01/chats/chat_dm",
                cleared: true,
              },
            },
          ],
        ],
      );
      // An unchanged badge sends nothing; a member who left hears nothing.
      apns.sent.length = 0;
      yield* notify(read as Sender.AvalonPushNotification);
      yield* sql`UPDATE avalon_chat_members SET left_at = ${T} WHERE member_id = 'm_owner_dm'`;
      yield* notify(read as Sender.AvalonPushNotification);
      assert.deepStrictEqual(apns.sent, []);
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("keeps quiet hours quiet, except for what the owner timed", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql } = yield* seed;
      const dm = { agentMemberId: "m_fin_dm" } as const;
      const sound = () =>
        apns.sent.map((push) => (push.payload as { aps: { sound?: string } }).aps.sound ?? null);
      const lead = (chatId: string) =>
        postMessage(sql, dm, "posted", { chatId, body: "Your reminder: call the bank" });
      // 22:00 in New York.
      yield* TestClock.setTime(Date.parse("2026-11-08T03:00:00Z"));
      apns.sent.length = 0;
      const quietMessage = yield* lead("chat_dm");
      yield* notify({ _tag: "message", orgId, messageId: quietMessage });
      assert.deepStrictEqual(sound(), [null, null]);
      // Listed in the notifications with its words, passive: no sound, banner or lit screen.
      assert.deepStrictEqual(apns.sent[0]?.payload, {
        aps: {
          alert: { title: "Finance · Update", body: "Your reminder: call the bank" },
          badge: 1,
          category: "avalon.message",
          "interruption-level": "passive",
          "thread-id": `${STORED_ID.prefix}org_01:chat_dm`,
        },
        body: {
          avalon: 1,
          orgId,
          chatId: "chat_dm",
          landing: { _tag: "chat", chatId: "chat_dm", messageId: quietMessage },
          deepLink: "/avalon/env_avalon/org_01/chats/chat_dm",
        },
      });
      // A question with answer buttons arrives quietly as a plain one does, its buttons kept.
      const asked = yield* postWidget(
        sql,
        "choice",
        {
          question: "Renew Orbit on the same terms?",
          detail: null,
          options: [
            { optionId: "option-1", label: "Same terms" },
            { optionId: "option-2", label: "New terms" },
          ],
          answer: null,
        },
        [owner],
      );
      yield* sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id, chat_id,
          kind, widget_id, question, safe, asked_at, due_at, act_at, state)
        VALUES ('q_renew', 'org_01', 'lead_fin', ${owner}, 'chat_team', 'card', ${asked},
          'Renew?', 0, ${NOW}, ${NOW}, ${NOW}, 'open')`;
      apns.sent.length = 0;
      yield* notify({ _tag: "widget", orgId, widgetId: asked });
      const quietly = {
        badge: 2,
        category: "avalon.choice",
        "interruption-level": "passive",
        "thread-id": `${STORED_ID.prefix}org_01:chat_team`,
      };
      assert.deepStrictEqual(
        apns.sent.map((push) => {
          const { alert: _alert, ...aps } = (push.payload as { aps: Record<string, unknown> }).aps;
          return aps;
        }),
        [quietly, quietly],
      );

      // A teammate writing in their chat with you lands at once, unread, but rings only when your
      // quiet hours end (`deliverHeld`).
      yield* pairChat(sql);
      apns.sent.length = 0;
      yield* notify({
        _tag: "message",
        orgId,
        messageId: yield* postMessage(
          sql,
          { personId: member, memberId: "m_priya_pair" },
          "posted",
          { chatId: "chat_pair", body: "Are you free tomorrow?" },
        ),
      });
      assert.deepStrictEqual(sound(), [null, null]);

      // Avalon's own fallback for a reminder carries the reminder card.
      const fallback = yield* postMessage(sql, "system", "posted", { chatId: "chat_dm" });
      yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class,
          type, revision, state_json, awaiting_json, updated_at)
        VALUES ('w_reminder', 'org_01', 'chat_dm', ${fallback}, 'native', 'reminder', 1, '{}',
          '[]', ${T})`;
      // The lead writing a scheduled task's result while that wake-up runs.
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json,
          worker_projects_json, owner_chat_id)
        VALUES ('lead_fin', 'org_01', 'Finance', 0, '[]', '[]', 'chat_dm')`;
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status,
          event_ids)
        VALUES ('wk_1', 'org_01', 'lead_fin', 'opus', ${NOW}, 'running', '["ev_1"]')`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, wakeup_id)
        VALUES ('ev_1', 'org_01', 'lead_fin', 'scheduled_task', 'P2', '{}', ${NOW}, ${NOW},
          'claimed', 'wk_1')`;
      yield* sql`INSERT INTO avalon_lead_deliveries (org_id, event_id, kind, agent_id, chat_id,
          widget_id, widget_type, state_json, fallback_body, deadline_at, status, created_at,
          updated_at)
        VALUES ('org_01', 'ev_1', 'scheduled_task', 'lead_fin', 'chat_dm', 'w_task',
          'scheduled_task', '{}', 'Avalon ran it', ${NOW}, 'pending', ${NOW}, ${NOW})`;
      for (const messageId of [fallback, yield* lead("chat_dm")]) {
        apns.sent.length = 0;
        yield* notify({ _tag: "message", orgId, messageId });
        assert.deepStrictEqual(sound(), ["default", "default"], messageId);
      }
      // A group's own reminder is for everyone there, each on their own quiet hours: the owner's
      // hold it now; Priya's, in Kolkata, are over.
      yield* sql`UPDATE avalon_people SET time_zone = 'Asia/Kolkata' WHERE person_id = ${member}`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, wakeup_id)
        VALUES ('ev_2', 'org_01', 'lead_fin', 'deferral.due', 'P1', '{}', ${NOW}, ${NOW},
          'claimed', 'wk_1')`;
      yield* sql`INSERT INTO avalon_lead_deliveries (org_id, event_id, kind, agent_id, chat_id,
          widget_id, widget_type, state_json, fallback_body, deadline_at, status, created_at,
          updated_at)
        VALUES ('org_01', 'ev_2', 'reminder', 'lead_fin', 'chat_team', 'w_group', 'reminder',
          '{}', 'Reminder: send the report.', ${NOW}, 'pending', ${NOW}, ${NOW})`;
      apns.sent.length = 0;
      yield* notify({
        _tag: "message",
        orgId,
        messageId: yield* postMessage(sql, { agentMemberId: "m_fin" }, "posted", {
          body: "Time to send the report.",
        }),
      });
      assert.deepStrictEqual(
        apns.sent
          .map((push) => [
            push.token,
            (push.payload as { aps: { sound?: string } }).aps.sound ?? null,
          ])
          .toSorted(),
        [
          [memberPhone, "default"],
          [ownerPhone, null],
          [ownerTablet, null],
        ].toSorted(),
      );
      // Once that wake-up ends, the lead's next line is quiet again.
      yield* sql`UPDATE avalon_wakeups SET status = 'completed', ended_at = ${NOW}`;
      apns.sent.length = 0;
      yield* notify({ _tag: "message", orgId, messageId: yield* lead("chat_dm") });
      assert.deepStrictEqual(sound(), [null, null]);
    }).pipe(Effect.provide(build(apns)));
  });

  // Two turns of one lead run at once: the owner's scheduled task, timed for her chat, and a
  // teammate's beside it. In her quiet hours only the line her own timed turn wrote rings her.
  it.effect(
    "with two turns running, a line rings in quiet hours only for its own turn's timing",
    () => {
      const apns = makeApns();
      return Effect.gen(function* () {
        const { notify, sql } = yield* seed;
        const sound = () =>
          apns.sent.map((push) => (push.payload as { aps: { sound?: string } }).aps.sound ?? null);
        // 22:00 in New York.
        yield* TestClock.setTime(Date.parse("2026-11-08T03:00:00Z"));
        yield* sql`DROP INDEX IF EXISTS idx_avalon_wakeups_running_lead`;
        yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json,
          worker_projects_json, owner_chat_id)
        VALUES ('lead_fin', 'org_01', 'Finance', 0, '[]', '[]', 'chat_dm')`;
        yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, reply_chat_id,
          model, started_at, status, event_ids)
        VALUES ('wk_owner', 'org_01', 'lead_fin', 'thread-fin', 'chat_dm', 'opus', ${NOW},
            'running', '["ev_1"]'),
          ('wk_mate', 'org_01', 'lead_fin', 'thread-mate', 'chat_pair', 'opus', ${NOW + 1},
            'running', '[]')`;
        yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, wakeup_id)
        VALUES ('ev_1', 'org_01', 'lead_fin', 'scheduled_task', 'P2', '{}', ${NOW}, ${NOW},
          'claimed', 'wk_owner')`;
        yield* sql`INSERT INTO avalon_lead_deliveries (org_id, event_id, kind, agent_id, chat_id,
          widget_id, widget_type, state_json, fallback_body, deadline_at, status, created_at,
          updated_at)
        VALUES ('org_01', 'ev_1', 'scheduled_task', 'lead_fin', 'chat_dm', 'w_task',
          'scheduled_task', '{}', 'Avalon ran it', ${NOW}, 'pending', ${NOW}, ${NOW})`;
        for (const [threadId, rings] of [
          ["thread-fin", ["default", "default"]],
          ["thread-mate", [null, null]],
        ] as const) {
          apns.sent.length = 0;
          const line = yield* postMessage(sql, { agentMemberId: "m_fin_dm" }, "posted", {
            chatId: "chat_dm",
            body: "The task's result.",
            threadId,
          });
          yield* notify({ _tag: "message", orgId, messageId: line });
          assert.deepStrictEqual(sound(), [...rings], threadId);
        }
      }).pipe(Effect.provide(build(apns)));
    },
  );

  it.effect(
    "Avalon's own card in another chat, on the running turn's thread, is not that turn's: no timed ring, no visible work",
    () => {
      const apns = makeApns();
      return Effect.gen(function* () {
        const { notify, sql } = yield* seed;
        const sound = () =>
          apns.sent.map((push) => (push.payload as { aps: { sound?: string } }).aps.sound ?? null);
        // 22:00 in New York; one turn runs, the owner's scheduled task, replying in their chat.
        yield* TestClock.setTime(Date.parse("2026-11-08T03:00:00Z"));
        yield* pairChat(sql);
        yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json,
          worker_projects_json, owner_chat_id)
        VALUES ('lead_fin', 'org_01', 'Finance', 0, '[]', '[]', 'chat_dm')`;
        yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, reply_chat_id,
          model, started_at, status, event_ids)
        VALUES ('wk_owner', 'org_01', 'lead_fin', 'thread-fin', 'chat_dm', 'opus', ${NOW},
          'running', '["ev_1"]')`;
        yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, wakeup_id)
        VALUES ('ev_1', 'org_01', 'lead_fin', 'scheduled_task', 'P2', '{}', ${NOW}, ${NOW},
          'claimed', 'wk_owner')`;
        yield* sql`INSERT INTO avalon_lead_deliveries (org_id, event_id, kind, agent_id, chat_id,
          widget_id, widget_type, state_json, fallback_body, deadline_at, status, created_at,
          updated_at)
        VALUES ('org_01', 'ev_1', 'scheduled_task', 'lead_fin', 'chat_pair', 'w_task',
          'scheduled_task', '{}', 'Avalon ran it', ${NOW}, 'pending', ${NOW}, ${NOW})`;
        const turn = { orgId, wakeupId: AvalonWakeupId.make("wk_owner") };
        yield* sql`INSERT INTO avalon_agent_threads (org_id, thread_id, agent_id, started_at, chat_id)
          VALUES ('org_01', 'thread-fin', 'lead_fin', ${NOW}, 'chat_dm')`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id,
            role, joined_at)
          VALUES ('m_fin_pair', 'org_01', 'chat_pair', 'agent', 'lead_fin', 'member', ${T})`;
        const chats = yield* Repository.AvalonChatRepository;
        const createdAt = DateTime.formatIso(yield* DateTime.now);
        // Avalon's own card in the other chat, as the host writes it on the running turn's thread.
        const hostCard = (id: string, body: string) =>
          chats.insertMessage({
            orgId,
            chatId: AvalonChatId.make("chat_pair"),
            audience: "chat",
            messageId: AvalonMessageId.make(id),
            author: {
              _tag: "agent",
              agentId: AvalonAgentId.make("lead_fin"),
              memberId: AvalonMemberId.make("m_fin_pair"),
              ownerPersonId: owner,
              threadId: ThreadId.make("thread-fin"),
            },
            serverPosted: true,
            kind: "text",
            body,
            intent: null,
            mentions: [],
            replyTo: null,
            widgetId: null,
            floorRunId: null,
            status: "posted",
            sentBy: null,
            createdAt,
            editedAt: null,
            clientMessageId: { kind: "send", id },
          });
        // Raised outside any tool call it names no turn, so it rings by its own chat's rules.
        apns.sent.length = 0;
        const card = (yield* hostCard("avalon-own-note", "Avalon's own note for this chat."))
          .messageId;
        yield* notify({ _tag: "message", orgId, messageId: card });
        assert.deepStrictEqual(sound(), [null, null, null]);
        assert.isFalse(yield* didVisibleWork(turn));
        // Raised inside the turn's own tool call, it is that turn's: it rings for the owner's
        // timed task.
        apns.sent.length = 0;
        const line = (yield* hostCard("task-result", "The task's result.").pipe(
          Effect.provideService(McpInvocationContext, {
            environmentId: EnvironmentId.make("env_avalon"),
            requestNamespace: "fixture",
            issuedAt: 0,
            capabilities: new Set<McpCapability>(),
            client: undefined,
            thread: {
              threadId: ThreadId.make("thread-fin"),
              providerSessionId: "fixture",
              providerInstanceId: ProviderInstanceId.make("claude"),
            },
          }),
        )).messageId;
        yield* notify({ _tag: "message", orgId, messageId: line });
        assert.deepStrictEqual(sound(), ["default", "default", "default"]);
        assert.isTrue(yield* didVisibleWork(turn));
      }).pipe(Effect.provide(build(apns)));
    },
  );

  it.effect("skips a device while its session watches the chat and acks", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql } = yield* seed;
      const presence = yield* AvalonPushPresence;
      const phone = AuthSessionId.make("sess-owner-phone");
      const chat = AvalonChatId.make("chat_team");
      const messageId = yield* postMessage(
        sql,
        { personId: member, memberId: "m_priya" },
        "posted",
        {
          mentions: ["m_owner"],
        },
      );
      const watching = yield* presence
        .watch(watcher(phone), chat)
        .pipe(Stream.runDrain, Effect.forkChild({ startImmediately: true }));
      const watched = yield* notify({ _tag: "message", orgId, messageId });
      assert.deepStrictEqual(watched, { status: "ready", sent: 1, suppressed: 1, failed: 0 });
      assert.deepStrictEqual(
        apns.sent.map((push) => push.token),
        [ownerTablet],
      );
      // Watching one chat quiets only that chat: the DM still reaches the phone, until the
      // phone opens the DM too, say beside the group on a wide screen.
      const dm = AvalonChatId.make("chat_dm");
      const lead = () =>
        postMessage(sql, { agentMemberId: "m_fin_dm" }, "posted", { chatId: "chat_dm" });
      const elsewhere = yield* notify({ _tag: "message", orgId, messageId: yield* lead() });
      assert.deepStrictEqual(elsewhere, { status: "ready", sent: 2, suppressed: 0, failed: 0 });
      const both = yield* presence
        .watch(watcher(phone), dm)
        .pipe(Stream.runDrain, Effect.forkChild({ startImmediately: true }));
      const bothOpen = yield* notify({ _tag: "message", orgId, messageId: yield* lead() });
      assert.deepStrictEqual(bothOpen, { status: "ready", sent: 1, suppressed: 1, failed: 0 });
      assert.deepStrictEqual((yield* notify({ _tag: "message", orgId, messageId })).suppressed, 1);
      yield* Fiber.interrupt(both);
      // Closing the watch ends the suppression.
      yield* Fiber.interrupt(watching);
      const closed = yield* notify({ _tag: "message", orgId, messageId });
      assert.deepStrictEqual(closed, { status: "ready", sent: 2, suppressed: 0, failed: 0 });

      // A phone that dropped off without closing its socket stops acking. After an idle hour,
      // the next message reaches it.
      yield* presence.watch(watcher(phone), chat).pipe(
        Stream.runForEach(() => Effect.never),
        Effect.forkChild({ startImmediately: true }),
      );
      for (let minute = 0; minute < 60; minute += 1) yield* TestClock.adjust("1 minute");
      const idle = yield* notify({ _tag: "message", orgId, messageId });
      assert.deepStrictEqual(idle, { status: "ready", sent: 2, suppressed: 0, failed: 0 });
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("reaches only people still in the chat and in this org; muted gets the badge", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql, devices } = yield* seed;
      // Someone in another org with a device there hears nothing about this org's chat.
      const elsewhere = AvalonOrgId.make("org_02");
      const stranger = AvalonPersonId.make("h_stranger");
      yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at) VALUES ('org_02', 'Other', ${T})`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES (${stranger}, 'org_02', 'stranger', 'Stranger', ${T})`;
      yield* devices.register(caller("sess-member", stranger, { orgId: elsewhere }), {
        orgId: elsewhere,
        token: token("e"),
        platform: "ios",
        apsEnvironment: "production",
      });
      const recipients = (mutedUntil: string | null, left: string | null) =>
        Effect.gen(function* () {
          yield* sql`UPDATE avalon_chat_members SET muted_until = ${mutedUntil}, left_at = ${left}
            WHERE member_id = 'm_priya'`;
          apns.sent.length = 0;
          const messageId = yield* postMessage(
            sql,
            { personId: owner, memberId: "m_owner" },
            "posted",
            {
              mentions: ["m_priya"],
            },
          );
          yield* notify({ _tag: "message", orgId, messageId });
          return apns.sent.map((push) => [
            push.token,
            "alert" in (push.payload as { aps: object }).aps ? "alert" : "badge only",
          ]);
        });
      assert.deepStrictEqual(yield* recipients(null, null), [[memberPhone, "alert"]]);
      // 03:00 at +05:00 is 22:00Z yesterday: the mute is over, though the text sorts later.
      assert.deepStrictEqual(yield* recipients("2026-11-08T03:00:00+05:00", null), [
        [memberPhone, "alert"],
      ]);
      // Muted: no banner or sound, but the badge still counts.
      assert.deepStrictEqual(yield* recipients("2026-11-08T01:00:00Z", null), [
        [memberPhone, "badge only"],
      ]);
      assert.isUndefined(apns.sent[0]?.collapseId);
      assert.deepStrictEqual(yield* recipients(null, T), []);
      // A phone whose session was revoked hears nothing, even before anything reconciles.
      yield* sql`UPDATE auth_sessions SET revoked_at = ${T} WHERE session_id = 'sess-member'`;
      assert.deepStrictEqual(yield* recipients(null, null), []);
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("a phone whose session expired hears nothing until it signs in again", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql, devices } = yield* seed;
      const told = Effect.gen(function* () {
        apns.sent.length = 0;
        const messageId = yield* postMessage(
          sql,
          { personId: owner, memberId: "m_owner" },
          "posted",
          { mentions: ["m_priya"] },
        );
        yield* notify({ _tag: "message", orgId, messageId });
        return apns.sent.map((push) => push.token);
      });
      assert.deepStrictEqual(yield* told, [memberPhone]);
      // Lapsed, not revoked, and nothing reconciled it yet: still nothing goes.
      yield* sql`UPDATE auth_sessions SET expires_at = ${T} WHERE session_id = 'sess-member'`;
      assert.deepStrictEqual(yield* told, []);
      assert.deepStrictEqual(yield* devices.forPeople(orgId, [member]), []);
      // A session the host doesn't know can't sign in either.
      yield* sql`UPDATE auth_sessions SET expires_at = '2026-12-07T00:00:00.000Z'
        WHERE session_id = 'sess-member'`;
      yield* devices.register(caller("sess-member", member), {
        orgId,
        token: memberPhone,
        platform: "ios",
        apsEnvironment: "development",
      });
      yield* sql`DELETE FROM auth_sessions WHERE session_id = 'sess-member'`;
      assert.deepStrictEqual(yield* told, []);
      // Signing in again registers the phone under the new session, and it hears again.
      yield* sql`INSERT INTO auth_sessions (session_id, subject, scopes, method, issued_at,
          expires_at)
        VALUES ('sess-member-2', 'sess-member-2', '[]', 'bearer-access-token', ${T},
          '2026-12-07T00:00:00.000Z')`;
      yield* devices.register(caller("sess-member-2", member), {
        orgId,
        token: memberPhone,
        platform: "ios",
        apsEnvironment: "development",
      });
      assert.deepStrictEqual(yield* told, [memberPhone]);
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("a phone one person's session expired on is never used for the next one", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql, devices } = yield* seed;
      yield* sql`UPDATE auth_sessions SET expires_at = ${T} WHERE session_id = 'sess-owner-phone'`;
      // Priya signs in on the owner's old phone, with no key in common: it becomes hers.
      yield* devices.register(caller("sess-member", member), {
        orgId,
        token: ownerPhone,
        platform: "ios",
        apsEnvironment: "development",
      });
      assert.deepStrictEqual(
        (yield* devices.forPeople(orgId, [owner, member])).map((d) => [d.personId, d.token]),
        [
          [member, ownerPhone],
          [member, memberPhone],
          [owner, ownerTablet],
        ],
      );
      // What is the owner's reaches only the owner's own live device.
      apns.sent.length = 0;
      const messageId = yield* postMessage(
        sql,
        { personId: member, memberId: "m_priya" },
        "posted",
        { chatId: "chat_team", mentions: ["m_owner"] },
      );
      yield* notify({ _tag: "message", orgId, messageId });
      assert.deepStrictEqual(
        apns.sent.map((push) => push.token),
        [ownerTablet],
      );
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("a push waiting to retry when its phone's session expires isn't sent again", () => {
    let tried = Deferred.makeUnsafe<void>();
    const sent: Array<AvalonApnsPush> = [];
    let answers: Array<AvalonApnsResult> = [];
    const apns = {
      sent,
      answers: new Map<string, AvalonApnsResult>(),
      layer: Layer.succeed(AvalonApnsTransport, {
        status: "ready",
        send: (push, slot = noSlot, wanted) =>
          retryPush(
            slot(
              Effect.sync(() => {
                sent.push(push);
                Deferred.doneUnsafe(tried, Effect.void);
                return answers.shift() ?? { status: 200, reason: undefined };
              }),
            ),
            Effect.succeed,
            wanted,
          ),
      }),
    };
    return Effect.gen(function* () {
      const { sender, sql, devices } = yield* seed;
      const sendOnce = (during: "nothing" | "moves" | "expires") =>
        Effect.gen(function* () {
          sent.length = 0;
          tried = Deferred.makeUnsafe<void>();
          answers = [{ status: 503, reason: "ServiceUnavailable" }];
          const messageId = yield* postMessage(
            sql,
            { personId: owner, memberId: "m_owner" },
            "posted",
            { mentions: ["m_priya"] },
          );
          const sending = yield* sender.notify({ _tag: "message", orgId, messageId });
          yield* Deferred.await(tried);
          if (during === "moves") {
            yield* sql`INSERT INTO auth_sessions (session_id, subject, scopes, method, issued_at,
                expires_at)
              VALUES ('sess-member-2', 'x', '[]', 'bearer-access-token', ${T},
                '2026-12-07T00:00:00.000Z')`;
            yield* devices.register(caller("sess-member-2", member), {
              orgId,
              token: memberPhone,
              platform: "ios",
              apsEnvironment: "development",
            });
            yield* sql`UPDATE auth_sessions SET expires_at = ${T} WHERE session_id = 'sess-member'`;
          }
          if (during === "expires")
            yield* sql`UPDATE auth_sessions SET expires_at = ${T}
              WHERE session_id IN ('sess-member', 'sess-member-2')`;
          yield* TestClock.adjust("1 minute");
          yield* Fiber.join(sending);
          return sent.map((push) => push.token);
        });
      // Signed in throughout: the retry goes.
      assert.deepStrictEqual(yield* sendOnce("nothing"), [memberPhone, memberPhone]);
      // Reconnected under a new session during the wait, as the same person: the retry goes.
      assert.deepStrictEqual(yield* sendOnce("moves"), [memberPhone, memberPhone]);
      // Signed out during the wait: only the first try ever went.
      assert.deepStrictEqual(yield* sendOnce("expires"), [memberPhone]);
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("sends to several devices at once, at most four", () => {
    let inFlight = 0;
    let peak = 0;
    const started: Array<string> = [];
    const gate = Deferred.makeUnsafe<void>();
    // Each send waits until four are in flight, so sending one at a time never finishes.
    const apns = makeApns("ready", (push) =>
      Effect.gen(function* () {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        started.push(push.token);
        if (inFlight === 4) yield* Deferred.succeed(gate, undefined);
        yield* Deferred.await(gate);
        inFlight -= 1;
      }),
    );
    return Effect.gen(function* () {
      const { notify, sql, devices } = yield* seed;
      for (const fill of ["d", "e", "f", "1"])
        yield* devices.register(caller("sess-owner-phone", owner), {
          orgId,
          token: token(fill),
          platform: "ios",
          apsEnvironment: "production",
        });
      const messageId = yield* postMessage(
        sql,
        { personId: member, memberId: "m_priya" },
        "posted",
        {
          mentions: ["m_owner"],
        },
      );
      const outcome = yield* notify({ _tag: "message", orgId, messageId });
      assert.deepStrictEqual(outcome, { status: "ready", sent: 6, suppressed: 0, failed: 0 });
      assert.strictEqual(peak, 4);
      assert.strictEqual(started.length, 6);
    }).pipe(Effect.provide(build(apns)));
  });

  // Review of 422a82327b: a send waits behind slow ones, and who may hear of it changes meanwhile.
  it.effect(
    "drops a waiting send to someone removed, re-added after the message, or whose chat was cleared",
    () => {
      // Each round, the first four sends hold every slot until released.
      let round = {
        parked: 0,
        full: Deferred.makeUnsafe<void>(),
        release: Deferred.makeUnsafe<void>(),
      };
      const apns = makeApns("ready", () =>
        Effect.gen(function* () {
          const current = round;
          if (current.parked >= 4) return;
          current.parked += 1;
          if (current.parked === 4) yield* Deferred.succeed(current.full, undefined);
          yield* Deferred.await(current.release);
        }),
      );
      return Effect.gen(function* () {
        const { sql, devices, sender } = yield* seed;
        // Two more owner devices fill the four slots; Yan and Zed sort after the owner.
        for (const fill of ["d", "e"])
          yield* devices.register(caller("sess-owner-phone", owner), {
            orgId,
            token: token(fill),
            platform: "ios",
            apsEnvironment: "production",
          });
        for (const [person, memberId, fill] of [
          [AvalonPersonId.make("h_yan"), "m_yan", "7"],
          [AvalonPersonId.make("h_zed"), "m_zed", "8"],
        ] as const) {
          yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
            VALUES (${person}, 'org_01', ${memberId}, ${memberId}, ${T})`;
          yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
              person_id, role, joined_at)
            VALUES (${memberId}, 'org_01', 'chat_team', 'person', ${person}, 'member', ${T})`;
          yield* devices.register(caller("sess-member", person), {
            orgId,
            token: token(fill),
            platform: "ios",
            apsEnvironment: "production",
          });
        }
        const ownerDevices = [ownerPhone, ownerTablet, token("d"), token("e")];
        /** Sends Priya's message, changes the rows while the owner's sends hold the slots. */
        const parkedSend = (
          change: (messageId: AvalonMessageId) => Effect.Effect<void, SqlError>,
        ) =>
          Effect.gen(function* () {
            round = { parked: 0, full: Deferred.makeUnsafe(), release: Deferred.makeUnsafe() };
            apns.sent.length = 0;
            const messageId = yield* postMessage(
              sql,
              { personId: member, memberId: "m_priya" },
              "posted",
              { mentions: ["m_owner", "m_yan", "m_zed"] },
            );
            const sending = yield* sender.notify({ _tag: "message", orgId, messageId });
            yield* Deferred.await(round.full);
            yield* change(messageId);
            yield* Deferred.succeed(round.release, undefined);
            yield* Fiber.join(sending);
            return apns.sent.map((push) => push.token);
          });
        // Zed is removed, and Yan removed and added back after the message.
        assert.sameMembers(
          yield* parkedSend(() =>
            Effect.gen(function* () {
              yield* sql`UPDATE avalon_chat_members SET left_at = ${T} WHERE member_id = 'm_zed'`;
              yield* sql`UPDATE avalon_chat_members SET joined_seq = 99 WHERE member_id = 'm_yan'`;
            }),
          ),
          ownerDevices,
        );
        yield* sql`UPDATE avalon_chat_members SET left_at = NULL, joined_seq = 0
          WHERE member_id IN ('m_yan', 'm_zed')`;
        // A clear deletes the chat's messages before the waiting sends reach them.
        assert.sameMembers(
          yield* parkedSend((messageId) =>
            Effect.gen(function* () {
              yield* sql`DELETE FROM avalon_messages WHERE message_id = ${messageId}`;
              yield* sql`UPDATE avalon_chats SET cleared_seq = 99 WHERE chat_id = 'chat_team'`;
            }),
          ),
          ownerDevices,
        );
      }).pipe(Effect.provide(build(apns)));
    },
  );

  it.effect("an agent's line about money opens at itself in its chat, not in Money", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql } = yield* seed;
      yield* sql`UPDATE avalon_people SET access = 'owner' WHERE person_id = ${owner}`;
      const chatId = AvalonChatId.make("chat_dm");
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
        VALUES ('org_01', 'deals', 'Deals', 'DL', 1, 0), ('org_01', 'invoices', 'Invoices', 'INV', 1, 0)`;
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
          owner_id, sensitive, created_by_kind, origin_key, created_at, updated_at)
        VALUES ('org_01', 'deal-1', 'deals', 'DL-1', 'Invented agreement', 'person',
          ${owner}, 0, 'person', 'deal-1', 0, 0),
          ('org_01', 'inv-1', 'invoices', 'INV-1', 'Orbit Dental', 'person',
          ${owner}, 0, 'person', 'inv-1', 0, 0)`;
      for (const body of [
        'Client paid today against INV-1. Reply "record it" and I\'ll post a card.',
        "Please look at DL-1 before Friday.",
      ]) {
        apns.sent.length = 0;
        const messageId = yield* postMessage(sql, { agentMemberId: "m_fin_dm" }, "posted", {
          chatId,
          body,
        });
        yield* notify({ _tag: "message", orgId, messageId });
        const data = decodePushData((apns.sent[0]!.payload as { body: unknown }).body);
        assert.isUndefined(data.subject);
        assert.deepStrictEqual(data.landing, { _tag: "chat", chatId, messageId });
      }
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("opens the takeover notice for a former holder who lost the task", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { sender, sql } = yield* seed;
      const chats = yield* Repository.AvalonChatRepository;
      const chatId = AvalonChatId.make("chat_member");
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
        VALUES (${chatId}, 'org_01', 'direct', 'h_member:lead_fin', 0, ${T})`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
          role, joined_at)
        VALUES ('m_member_dm', 'org_01', ${chatId}, 'person', ${member}, 'member', ${T})`;
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
        VALUES ('org_01', 'work', 'Work', 'W', 1, 0)`;
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
          owner_id, sensitive, created_by_kind, origin_key, created_at, updated_at)
        VALUES ('org_01', 'private-task', 'work', 'W-9', 'Invented notes', 'person',
          ${owner}, 1, 'person', 'private-task', 0, 0)`;
      const mockChat = Layer.mock(AvalonChatService)({
        notice: (input) =>
          postMessage(sql, "system", "posted", {
            chatId: input.chatId,
            body: input.body,
            messageId: input.messageId,
            silent: input.silent === true,
          }).pipe(
            Effect.flatMap((messageId) => chats.getMessage({ orgId, messageId })),
            Effect.map((message) => ({ message: Option.getOrThrow(message), waiting: null })),
            Effect.orDie,
          ),
      });
      yield* tellOnTasks(
        { orgId, personId: owner, agentId: AvalonAgentId.make("lead_fin"), change: "screen:take" },
        [
          {
            personId: member,
            kind: "taken",
            row: (yield* byId(orgId, "private-task"))!,
            why: null,
          },
        ],
      ).pipe(Effect.provide(mockChat));
      const [notice] = yield* sql<{ messageId: string }>`SELECT message_id AS "messageId"
        FROM avalon_messages WHERE chat_id = ${chatId} AND body LIKE '%took over W-9%'`;
      assert.isDefined(notice);
      yield* TestClock.adjust(Duration.minutes(2));
      yield* deliverHeld(
        orgId,
        {
          notice: () => Effect.die("the receipt is already posted"),
          dismissArrival: () => Effect.die("no arrival note"),
        },
        { notify: (notification) => sender.notify(notification).pipe(Effect.tap(Fiber.join)) },
      );
      assert.deepStrictEqual(
        apns.sent.map((push) => push.token),
        [memberPhone],
      );
      const payload = apns.sent[0]!.payload as { body: unknown };
      assert.deepStrictEqual(decodePushData(payload.body).landing, {
        _tag: "notice",
        chatId,
        messageId: AvalonMessageId.make(notice!.messageId),
      });
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("lands comment and mixed task news on every record counted in the banner", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { sender, sql } = yield* seed;
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
        VALUES ('org_01', 'work', 'Work', 'W', 1, 0),
               ('org_01', 'projects', 'Projects', 'P', 1, 0)`;
      const addRecord = (recordId: string, key: string, register: string) =>
        sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
          owner_id, sensitive, created_by_kind, origin_key, created_at, updated_at)
          VALUES ('org_01', ${recordId}, ${register}, ${key}, 'Invented work', 'person',
            ${owner}, 0, 'person', ${recordId}, 0, 0)`;
      const hold = (change: string, notices: Parameters<typeof tellOnTasks>[1]) =>
        tellOnTasks({ orgId, personId: member, agentId: null, change }, notices);
      const deliver = deliverHeld(
        orgId,
        {
          notice: () => Effect.die("no chat"),
          dismissArrival: () => Effect.die("no arrival note"),
        },
        { notify: (notification) => sender.notify(notification).pipe(Effect.tap(Fiber.join)) },
      );
      type SetRecords = Extract<AvalonPushData["landing"], { _tag: "set" }>["records"];
      const expectSet = (body: string, records: SetRecords) => {
        assert.lengthOf(apns.sent, 2);
        for (const push of apns.sent) {
          const payload = push.payload as { aps: { alert?: { body: string } }; body: unknown };
          assert.strictEqual(payload.aps.alert?.body, body);
          assert.deepStrictEqual(decodePushData(payload.body).landing, {
            _tag: "set",
            title: body,
            records,
          });
          assert.isBelow(Buffer.byteLength(JSON.stringify(payload)), 4096);
        }
      };
      const updated: Array<SetRecords[number]> = [];
      for (let index = 1; index <= 6; index++) {
        const recordId = `task-${index}`;
        const key = `W-${index}`;
        yield* addRecord(recordId, key, "work");
        const row = (yield* byId(orgId, recordId))!;
        yield* hold(`screen:update:${index}`, [
          { personId: owner, kind: "updated", row, why: null },
        ]);
        updated.push({ recordKind: "task", key });
      }
      yield* TestClock.adjust(Duration.minutes(2));
      yield* deliver;
      expectSet("priya updated 6 of your tasks", updated);

      apns.sent.length = 0;
      yield* addRecord("project-1", "P-1", "projects");
      yield* hold("screen:mixed", [
        { personId: owner, kind: "returned", row: (yield* byId(orgId, "task-1"))!, why: null },
        { personId: owner, kind: "added", row: (yield* byId(orgId, "project-1"))!, why: null },
      ]);
      yield* TestClock.adjust(Duration.minutes(2));
      yield* deliver;
      expectSet("priya updated 2 of your tasks", [
        { recordKind: "task", key: "W-1" },
        { recordKind: "project", key: "P-1" },
      ]);
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("tells a person's taps on someone's tasks in one banner per mover, in no chat", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { sender, sql } = yield* seed;
      const chats = yield* Repository.AvalonChatRepository;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('h_dev', 'org_01', 'dev', 'Dev', ${T})`;
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in,
          created_at)
        VALUES ('org_01', 'work', 'Work', 'W', 1, 0)`;
      for (let n = 31; n <= 40; n++)
        yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title,
            owner_kind, owner_id, sensitive, created_by_kind, origin_key, created_at, updated_at)
          VALUES ('org_01', ${`w${n}`}, 'work', ${`W-${n}`}, ${`Invented task ${n}`}, 'person',
            ${owner}, 0, 'person', ${`w${n}`}, 0, 0)`;
      const handBack = (by: AvalonPersonId, n: number) =>
        Effect.gen(function* () {
          const row = (yield* byId(orgId, `w${n}`))!;
          yield* tellOnTasks(
            {
              orgId,
              personId: by,
              agentId: AvalonAgentId.make("lead_fin"),
              change: `screen:w${n}`,
            },
            [{ personId: owner, kind: "returned", row, why: "Invented: not mine" }],
          );
        });
      const deliver = deliverHeld(
        orgId,
        {
          notice: () => Effect.die("a task move is no chat line"),
          dismissArrival: () => Effect.die("No arrival note"),
        },
        { notify: (notification) => sender.notify(notification).pipe(Effect.tap(Fiber.join)) },
      );
      const banners = () =>
        apns.sent.map((push) => {
          const { aps, body } = push.payload as {
            aps: { alert?: { title: string; body: string }; badge: number };
            body: { deepLink: string; subject?: unknown };
          };
          return { alert: aps.alert ?? null, badge: aps.badge, link: body.deepLink };
        });
      const unread = yield* chats.unreadTotal({ orgId, personId: owner });
      const messages = sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_messages`;
      const posted = (yield* messages)[0]!.n;
      // Priya hands seven back within the minute; nothing is posted and nothing rings yet.
      for (let n = 31; n <= 37; n++) {
        yield* handBack(member, n);
        yield* TestClock.adjust(Duration.seconds(5));
      }
      apns.sent.length = 0;
      yield* deliver;
      assert.deepStrictEqual(banners(), []);
      // Dev hands one back inside Priya's minute; each is told for themself.
      yield* handBack(AvalonPersonId.make("h_dev"), 38);
      yield* TestClock.adjust(Duration.seconds(60));
      yield* deliver;
      assert.deepStrictEqual(banners(), [
        {
          alert: { title: "Tasks", body: "priya handed back 7 tasks" },
          badge: unread,
          link: "/avalon/env_avalon/org_01/work",
        },
        {
          alert: { title: "Tasks", body: "priya handed back 7 tasks" },
          badge: unread,
          link: "/avalon/env_avalon/org_01/work",
        },
        // Work handed back is his again: it rings though the half hour's one ring is spent.
        {
          alert: { title: "Tasks", body: "Dev handed back W-38 Invented task 38" },
          badge: unread,
          link: "/avalon/env_avalon/org_01/work/W-38",
        },
        {
          alert: { title: "Tasks", body: "Dev handed back W-38 Invented task 38" },
          badge: unread,
          link: "/avalon/env_avalon/org_01/work/W-38",
        },
      ]);
      // A non-urgent task update is not: the first rings, the next in the half hour sets the badge.
      const updated = (n: number) =>
        Effect.gen(function* () {
          apns.sent.length = 0;
          yield* tellOnTasks(
            {
              orgId,
              personId: AvalonPersonId.make("h_dev"),
              agentId: AvalonAgentId.make("lead_fin"),
              change: `updated:w${n}`,
            },
            [
              {
                personId: owner,
                kind: "updated",
                row: (yield* byId(orgId, `w${n}`))!,
                why: null,
              },
            ],
          );
          yield* TestClock.adjust(Duration.seconds(61));
          yield* deliver;
          return banners().map((banner) => banner.alert?.body ?? null);
        });
      assert.deepStrictEqual(yield* updated(31), [
        "Dev updated W-31 Invented task 31",
        "Dev updated W-31 Invented task 31",
      ]);
      // No 30-minute ring cap: the next task update rings too.
      assert.deepStrictEqual(yield* updated(32), [
        "Dev updated W-32 Invented task 32",
        "Dev updated W-32 Invented task 32",
      ]);
      assert.strictEqual((yield* messages)[0]!.n, posted);
      assert.strictEqual(yield* chats.unreadTotal({ orgId, personId: owner }), unread);
      apns.sent.length = 0;
      yield* deliver;
      assert.deepStrictEqual(banners(), []);

      // In his quiet hours (22:00 in New York) it is delivered right away without sound.
      yield* TestClock.setTime(Date.parse("2026-11-08T03:00:00Z"));
      apns.sent.length = 0;
      yield* handBack(member, 39);
      yield* TestClock.adjust(Duration.minutes(5));
      yield* deliver;
      yield* deliver;
      assert.deepStrictEqual(
        banners().map((banner) => banner.alert?.body),
        ["priya handed back W-39 Invented task 39", "priya handed back W-39 Invented task 39"],
      );
      assert.deepStrictEqual(
        apns.sent
          .map(
            (push) =>
              (push.payload as { aps: { sound?: string; "interruption-level"?: string } }).aps,
          )
          .map((aps) => ({ sound: aps.sound ?? null, level: aps["interruption-level"] ?? null })),
        [
          { sound: null, level: "passive" },
          { sound: null, level: "passive" },
        ],
      );
      assert.deepStrictEqual(
        (apns.sent[0]!.payload as { body: { subject?: unknown } }).body.subject,
        { _tag: "record", key: "W-39", kind: "task" },
      );

      // Muted, his chat with the agent keeps it silent (badge only).
      yield* sql`UPDATE avalon_chat_members SET muted_until = '2026-12-01T00:00:00.000Z'
        WHERE member_id = 'm_owner_dm'`;
      apns.sent.length = 0;
      yield* handBack(member, 40);
      yield* TestClock.adjust(Duration.minutes(2));
      yield* deliver;
      assert.deepStrictEqual(
        banners().map((banner) => banner.alert),
        [null, null],
      );
    }).pipe(Effect.provide(build(apns)));
  });

  describe("an answer to what you asked, in your quiet hours", () => {
    /** The Finance lead's owner chat, and its turns: each with the events that woke it. */
    const turns = (sql: SqlClient.SqlClient) =>
      Effect.gen(function* () {
        yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json,
            worker_projects_json, owner_chat_id)
          VALUES ('lead_fin', 'org_01', 'Finance', 0, '[]', '[]', 'chat_dm')`;
        const turn = (
          wakeupId: string,
          startedAt: number,
          events: ReadonlyArray<readonly [tag: string, json: object]>,
        ) =>
          Effect.gen(function* () {
            // One turn runs at a time: the one before it has ended.
            yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE status = 'running'`;
            yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at,
                status, event_ids)
              VALUES (${wakeupId}, 'org_01', 'lead_fin', 'opus', ${startedAt}, 'running', '[]')`;
            for (const [index, [tag, json]] of events.entries())
              yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
                  received_at, queued_at, state, wakeup_id)
                VALUES (${`${wakeupId}:${index}`}, 'org_01', 'lead_fin', ${tag}, 'P1',
                  ${JSON.stringify({ _tag: tag, ...json })}, ${startedAt}, ${startedAt},
                  'claimed', ${wakeupId})`;
          });
        /** The owner taps a card in his chat with Finance at `at`, which starts a turn. */
        const tap = (wakeupId: string, at: number) =>
          Effect.gen(function* () {
            const messageId = yield* postMessage(
              sql,
              { personId: owner, memberId: "m_owner_dm" },
              "posted",
              { chatId: "chat_dm", body: "Go ahead" },
            );
            yield* sql`UPDATE avalon_messages SET created_at = ${DateTime.formatIso(DateTime.makeUnsafe(at))}
              WHERE message_id = ${messageId}`;
            yield* turn(wakeupId, at, [["widget.action", { chatId: "chat_dm", messageId }]]);
          });
        return { turn, tap };
      });

    /** What each of the owner's two iPhones made of each push: rang, listed quietly, or badge. */
    const heard = (apns: ReturnType<typeof makeApns>) =>
      apns.sent
        .filter((push) => push.token === ownerPhone)
        .map((push) => {
          const { aps } = push.payload as { aps: { alert?: unknown; sound?: string } };
          return aps.sound === "default" ? "ring" : aps.alert === undefined ? "badge" : "quiet";
        });

    const zones = [
      ["America/New_York", "-05:00"],
      ["Asia/Kolkata", "+05:30"],
    ] as const;

    it.effect.each(zones)(
      "in quiet hours alerts arrive quietly regardless of ask timing; muted chats get badge only (%s)",
      ([zone, offset]) => {
        const apns = makeApns();
        const at = (day: string, time: string) => Date.parse(`2026-11-${day}T${time}:00${offset}`);
        return Effect.gen(function* () {
          const { notify, sql } = yield* seed;
          // The company's quiet hours, 22:00 to 07:00 on its clock; the owner has none of his own.
          yield* sql`UPDATE avalon_trigger_settings SET time_zone = ${zone},
            quiet_hours_json = '{"from":"22:00","to":"07:00"}'`;
          const { turn, tap } = yield* turns(sql);
          const say = (body: string) =>
            Effect.gen(function* () {
              apns.sent.length = 0;
              const messageId = yield* postMessage(sql, { agentMemberId: "m_fin_dm" }, "posted", {
                chatId: "chat_dm",
                body,
              });
              yield* notify({ _tag: "message", orgId, messageId });
              return messageId;
            });
          yield* tap("wk_tap", at("07", "21:35"));
          yield* TestClock.setTime(at("07", "23:26"));
          yield* turn("wk_done", at("07", "23:26"), [
            ["task.finished", { chatId: "chat_dm", askedIn: ["wk_tap"] }],
          ]);
          const first = yield* say("All three reminders are drafted.");
          assert.deepStrictEqual(heard(apns), ["quiet"]);
          assert.deepStrictEqual(alerts(apns.sent.slice(0, 1)), [
            { title: "Finance · Reply", body: "All three reminders are drafted." },
          ]);
          yield* TestClock.adjust("4 minutes");
          const second = yield* say("Orbit's is the largest, ₹47,200.");
          assert.deepStrictEqual(heard(apns), ["quiet"]);
          // Its card, released at the turn's end, came with those words: nothing more.
          const card = yield* postWidget(sql, "choice", { question: "Send them?", options: [] }, [
            owner,
          ]);
          yield* sql`UPDATE avalon_widgets SET chat_id = 'chat_dm' WHERE widget_id = ${card}`;
          yield* sql`UPDATE avalon_messages SET chat_id = 'chat_dm', body = '', source_wakeup_id = 'wk_done', posting_wakeup_id = 'wk_done'
            WHERE message_id = (SELECT message_id FROM avalon_widgets WHERE widget_id = ${card})`;
          apns.sent.length = 0;
          yield* notify({ _tag: "widget", orgId, widgetId: card, covered: [first, second] });
          assert.deepStrictEqual(heard(apns), []);

          // Outside quiet hours (08:00), replies ring normally.
          yield* TestClock.setTime(at("08", "08:00"));
          yield* say("The quarter's numbers are in.");
          assert.deepStrictEqual(heard(apns), ["ring"]);

          // A chat he muted only sets the badge.
          yield* sql`UPDATE avalon_chat_members SET muted_until = '2026-12-01T00:00:00.000Z'
            WHERE member_id = 'm_owner_dm'`;
          yield* TestClock.setTime(at("10", "23:26"));
          yield* say("Done again.");
          assert.deepStrictEqual(heard(apns), ["badge"]);
        }).pipe(Effect.provide(build(apns)));
      },
    );

    it.effect(
      "a burst of passed-on requests from one person rings once and counts each on the badge",
      () => {
        const apns = makeApns();
        return Effect.gen(function* () {
          const { notify, sql } = yield* seed;
          yield* TestClock.setTime(Date.parse("2026-11-10T17:00:00Z"));
          const relay = (body: string) =>
            Effect.gen(function* () {
              apns.sent.length = 0;
              const messageId = yield* postMessage(sql, { agentMemberId: "m_fin_dm" }, "posted", {
                chatId: "chat_dm",
                body,
              });
              yield* sql`UPDATE avalon_messages SET relay_json = ${JSON.stringify({
                kind: "sent_by",
                agentId: "lead_fin",
                personId: "h_mate",
              })} WHERE message_id = ${messageId}`;
              yield* sql`INSERT INTO avalon_waiting (waiting_id, org_id, person_id, chat_id, message_id,
                widget_id, reason, created_at)
              VALUES (${`wait-${messageId}`}, 'org_01', ${owner}, 'chat_dm', ${messageId}, NULL,
                'question', ${T})`;
              yield* notify({ _tag: "message", orgId, messageId });
              return messageId;
            });
          yield* relay("Can we extend the staging window?");
          assert.deepStrictEqual(heard(apns), ["ring"]);
          yield* relay("Also, can we invite the QA contractor?");
          assert.deepStrictEqual(heard(apns), ["badge"]);
          // Once he has read the chat, the next one rings again.
          yield* sql`INSERT OR REPLACE INTO avalon_read_state (org_id, chat_id, member_id, last_read_seq,
            updated_at)
          SELECT 'org_01', 'chat_dm', 'm_owner_dm', MAX(seq), ${T} FROM avalon_messages
            WHERE org_id = 'org_01' AND chat_id = 'chat_dm'`;
          yield* relay("One more: which branch do we tag?");
          assert.deepStrictEqual(heard(apns), ["ring"]);
        }).pipe(Effect.provide(build(apns)));
      },
    );

    it.effect(
      "quiet hours mute alerts consistently for helper results, deferrals, and handoffs",
      () => {
        const apns = makeApns();
        return Effect.gen(function* () {
          const { notify, sql } = yield* seed;
          const { turn, tap } = yield* turns(sql);
          // The seed's quiet hours: 21:00 to 08:00 in New York. He asks at 22:00.
          const asked = Date.parse("2026-11-08T03:00:00Z");
          yield* tap("wk_ask", asked);
          yield* turn("wk_sched", asked, [
            ["deferral.due", { subject: { type: "scheduled_task", itemId: "s1", runId: "r1" } }],
          ]);
          const cases = [
            ["task.finished", { chatId: "chat_dm", askedIn: ["wk_ask"] }, "quiet"],
            ["deferral.due", { subject: { type: "deferral" }, askedIn: ["wk_ask"] }, "quiet"],
            [
              "chat.message",
              { chatId: "chat_dm", messageId: `${STORED_ID.handoffBack}1`, askedIn: ["wk_ask"] },
              "quiet",
            ],
            ["task.finished", { chatId: "chat_dm", askedIn: ["wk_case_0"] }, "quiet"],
            ["task.finished", { chatId: "chat_dm", askedIn: ["wk_sched"] }, "quiet"],
          ] as const;
          for (const [index, [tag, json, expected]] of cases.entries()) {
            const startedAt = asked + (index + 1) * 60_000;
            yield* TestClock.setTime(startedAt);
            yield* turn(`wk_case_${index}`, startedAt, [[tag, json]]);
            apns.sent.length = 0;
            yield* notify({
              _tag: "message",
              orgId,
              messageId: yield* postMessage(sql, { agentMemberId: "m_fin_dm" }, "posted", {
                chatId: "chat_dm",
                body: `Case ${index}`,
              }),
            });
            assert.deepStrictEqual(heard(apns), [expected], `${index} ${tag}`);
          }
        }).pipe(Effect.provide(build(apns)));
      },
    );
  });

  it.effect("a teammate's messages in your quiet hours ring once per sender, at their end", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { sender, notify, sql } = yield* seed;
      const chats = yield* Repository.AvalonChatRepository;
      yield* pairChat(sql);
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('h_dev', 'org_01', 'dev', 'Dev Rao', ${T})`;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, team_id, last_seq, created_at)
        VALUES ('chat_dev', 'org_01', 'team_group', NULL,
          ${avalonPeopleChatTeamId(owner, AvalonPersonId.make("h_dev"))}, 0, ${T})`;
      for (const [memberId, person] of [
        ["m_owner_dev", owner],
        ["m_dev", "h_dev"],
      ] as const)
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
            person_id, role, joined_at)
          VALUES (${memberId}, 'org_01', 'chat_dev', 'person', ${person}, 'member', ${T})`;
      const write = (chatId: string, memberId: string, person: string, body: string) =>
        Effect.gen(function* () {
          const messageId = yield* postMessage(
            sql,
            { personId: AvalonPersonId.make(person), memberId },
            "posted",
            { chatId, body },
          );
          yield* notify({ _tag: "message", orgId, messageId });
          return messageId;
        });
      const deliver = deliverHeld(
        orgId,
        {
          notice: () => Effect.die("a held ring is no chat line"),
          dismissArrival: () => Effect.die("No arrival note"),
        },
        { notify: (notification) => sender.notify(notification).pipe(Effect.tap(Fiber.join)) },
      );
      const rung = () =>
        apns.sent
          .filter((push) => push.token === ownerPhone)
          .map((push) => {
            const { aps, body } = push.payload as {
              aps: { alert?: { title: string; body: string }; badge: number; sound?: string };
              body: { subject?: unknown };
            };
            // What rang: one listed quietly has words but no sound.
            const alert = aps.sound === undefined ? null : (aps.alert ?? null);
            return { alert, badge: aps.badge, subject: body.subject ?? null };
          });
      // 22:00 in New York, inside the owner's quiet hours: each lands now and arrives silently,
      // with no delayed re-ring queued in avalon_held_posts.
      yield* TestClock.setTime(Date.parse("2026-11-08T03:00:00Z"));
      apns.sent.length = 0;
      yield* write("chat_pair", "m_priya_pair", member, "Are you free tomorrow?");
      yield* write("chat_pair", "m_priya_pair", member, "For the Harbourline call.");
      yield* write("chat_dev", "m_dev", "h_dev", "The billing email is in.");
      assert.deepStrictEqual(rung(), [
        { alert: null, badge: 1, subject: null },
        { alert: null, badge: 2, subject: null },
        { alert: null, badge: 3, subject: null },
      ]);
      assert.strictEqual(yield* chats.unreadTotal({ orgId, personId: owner }), 3);
      assert.isEmpty(yield* sql`SELECT hold_id FROM avalon_held_posts WHERE org_id = ${orgId}`);
      apns.sent.length = 0;
      yield* TestClock.setTime(Date.parse("2026-11-08T13:00:00Z"));
      yield* deliver;
      assert.deepStrictEqual(apns.sent, []);
      // Outside quiet hours a teammate's message rings at once, as an agent's answer to you does.
      apns.sent.length = 0;
      yield* write("chat_pair", "m_priya_pair", member, "Lunch?");
      assert.deepStrictEqual(
        rung().map((one) => one.alert),
        [{ title: "priya", body: "Lunch?" }],
      );
      const asked = yield* postMessage(sql, { personId: owner, memberId: "m_owner_dm" }, "posted", {
        chatId: "chat_dm",
        body: "What is still owed this month?",
      });
      apns.sent.length = 0;
      const answer = yield* postMessage(sql, { agentMemberId: "m_fin_dm" }, "posted", {
        chatId: "chat_dm",
        body: "Two invoices, ₹47,200 in all.",
        replyTo: asked,
      });
      yield* notify({ _tag: "message", orgId, messageId: answer });
      assert.deepStrictEqual(
        rung().map((one) => one.alert),
        [{ title: "Finance · Reply", body: "Two invoices, ₹47,200 in all." }],
      );
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect(
    "sends desktop notices without phone gateways, with quiet hours, mutes and rationing",
    () => {
      const apns = makeApns("unconfigured");
      const fcm = makeFcm("unconfigured");
      return Effect.gen(function* () {
        const { notify, sql } = yield* seed;
        const messageId = yield* postMessage(sql, { personId: owner, memberId: "m_owner" });
        assert.deepStrictEqual(yield* notify({ _tag: "message", orgId, messageId }), {
          status: "unconfigured",
          sent: 0,
          suppressed: 0,
          failed: 0,
        });
        const desktop = yield* DesktopNotices.AvalonDesktopNotices;
        const queue = yield* desktop.listen(orgId, owner, AuthSessionId.make("sess-rhea-desktop"));
        const teammate = yield* desktop.listen(orgId, member, AuthSessionId.make("sess-zoya"));
        const say = Effect.fn("test.say")(function* (id?: string) {
          const messageId = yield* postMessage(sql, { agentMemberId: "m_fin_dm" }, "posted", {
            chatId: "chat_dm",
            ...(id === undefined ? {} : { messageId: id }),
            body: "The Tidewater Freight draft is ready.",
          });
          yield* notify({ _tag: "message", orgId, messageId });
          return yield* Queue.clear(queue);
        });
        assert.deepStrictEqual(yield* say("desktop-message"), [
          {
            title: "Finance · Update",
            body: "The Tidewater Freight draft is ready.",
            ring: true,
            data: {
              avalon: 1,
              orgId,
              chatId: AvalonChatId.make("chat_dm"),
              landing: {
                _tag: "chat",
                chatId: AvalonChatId.make("chat_dm"),
                messageId: AvalonMessageId.make("desktop-message"),
              },
              deepLink: "/avalon/env_avalon/org_01/chats/chat_dm",
            },
          },
        ]);
        assert.deepStrictEqual(yield* Queue.clear(teammate), []);
        // No 30-minute ring cap: the next desktop notice also rings.
        assert.deepStrictEqual(
          (yield* say()).map(({ ring }) => ring),
          [true],
        );

        yield* TestClock.setTime(Date.parse("2026-11-08T03:00:00Z"));
        assert.deepStrictEqual(
          (yield* say()).map(({ ring }) => ring),
          [false],
        );
        yield* sql`UPDATE avalon_chat_members SET muted_until = '2026-12-01T00:00:00.000Z'
        WHERE member_id = 'm_owner_dm'`;
        assert.deepStrictEqual(yield* say(), []);
        yield* TestClock.adjust("20 hours");
        yield* sql`UPDATE avalon_chat_members SET muted_until = NULL WHERE member_id = 'm_owner_dm'`;
        yield* sql`UPDATE avalon_chat_members SET left_at = '2026-11-08T23:00:00.000Z'
          WHERE member_id = 'm_owner_dm'`;
        assert.deepStrictEqual(yield* say(), []);
        assert.strictEqual(apns.sent.length, 0);
        assert.strictEqual(fcm.sent.length, 0);
      }).pipe(Effect.provide(build(apns, fcm)));
    },
  );
});

describe("avalonTasksSubject", () => {
  it("opens the one task a notice names, and Tasks when it names more", () => {
    const [a, b] = [AvalonRecordKey.make("W-4"), AvalonRecordKey.make("W-7")];
    assert.isUndefined(Sender.avalonTasksSubject([]));
    assert.deepStrictEqual(Sender.avalonTasksSubject([a, a]), {
      _tag: "record",
      key: a,
      kind: "task",
    });
    assert.deepStrictEqual(Sender.avalonTasksSubject([a, b]), { _tag: "tasks" });
  });
});

describe("avalonPushFit", () => {
  const bytes = (text: string) => new TextEncoder().encode(JSON.stringify(text)).length - 2;
  const sentence = "Payroll for November matches the ledger and is ready for you. ";
  const words = Array.from({ length: 400 }, (_, at) => `item${at}`).join(" ");
  const hindi = "बजट की समीक्षा शुक्रवार तक पूरी होगी। ".repeat(60);
  const chinese = "会议定在周五下午三点。".repeat(200);
  it.each([
    ["a short line whole", "Ship it Friday.", 3900, "Ship it Friday."],
    ["a 600-character reply whole", sentence.repeat(10).trim(), 3900, sentence.repeat(10).trim()],
    ["at a sentence end when one is near", sentence.repeat(100), 3900, /ready for you\.…$/],
    ["at a word when no sentence ends near", words, 1000, /item\d+…$/],
    ["Hindi at its sentence end, in bytes", hindi, 3900, /होगी।…$/],
    ["Chinese at its sentence end, in bytes", chinese, 3900, /三点。…$/],
    ["quotes and line breaks counted escaped", `"Done"\n`.repeat(800), 3900, /"Done"…$/],
    ["a word longer than the room at a character", "x".repeat(5000), 100, /^x+…$/],
  ] as const)("cuts %s", (_name, text, room, expected) => {
    const cut = Sender.avalonPushFit(text, room);
    assert.isAtMost(bytes(cut), room);
    if (typeof expected === "string") assert.strictEqual(cut, expected);
    else {
      assert.match(cut, expected);
      // What it keeps is the text's own start, whole words, and nearly the room it had.
      assert.isTrue(text.startsWith(cut.slice(0, -1)));
      assert.isAbove(bytes(cut), room * 0.75);
    }
  });
});

describe("AvalonPushDevices", () => {
  const tokens = (sql: SqlClient.SqlClient) =>
    sql<{ token: string; person_id: string; session_id: string }>`
      SELECT token, person_id, session_id FROM avalon_push_devices ORDER BY token`;

  it.effect("removes devices on unregister and session revoke", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { sql, devices } = yield* seed;
      const outsider: AvalonPushCaller = { ...caller("sess-member", member), people: [] };
      const refused = yield* Effect.exit(
        devices.register(outsider, {
          orgId,
          token: token("d"),
          platform: "ios",
          apsEnvironment: "production",
        }),
      );
      assert.isTrue(
        Exit.isFailure(refused) &&
          (refused.cause.reasons[0] as { error?: AvalonPushError }).error?.reason === "not_member",
      );
      // Someone else can't unregister your phone.
      assert.isFalse(
        (yield* devices.unregister(caller("sess-member", member), { orgId, token: ownerPhone }))
          .removed,
      );
      assert.isTrue(
        (yield* devices.unregister(caller("sess-owner-tablet", owner), {
          orgId,
          token: ownerTablet,
        })).removed,
      );
      yield* sql`UPDATE auth_sessions SET revoked_at = ${T} WHERE session_id = 'sess-member'`;
      assert.strictEqual(yield* devices.reconcileSessions(), 1);
      assert.deepStrictEqual(yield* tokens(sql), [
        { token: ownerPhone, person_id: owner, session_id: "sess-owner-phone" },
      ]);
      yield* sql`ALTER TABLE avalon_push_devices RENAME TO avalon_push_devices_gone`;
      const broken = yield* Effect.exit(
        devices.unregister(caller("sess-owner-phone", owner), { orgId, token: ownerPhone }),
      );
      assert.isTrue(
        Exit.isFailure(broken) &&
          (broken.cause.reasons[0] as { error?: AvalonPushError }).error?.reason === "unavailable",
      );
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("takes back a phone that can't read its token by its session, and only it", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { sql, devices } = yield* seed;
      assert.isTrue(
        (yield* devices.unregister(caller("sess-owner-phone", owner), { orgId })).removed,
      );
      assert.isFalse(
        (yield* devices.unregister(caller("sess-owner-phone", owner), { orgId })).removed,
      );
      assert.deepStrictEqual((yield* tokens(sql)).map((row) => row.session_id).toSorted(), [
        "sess-member",
        "sess-owner-tablet",
      ]);
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("moves a re-registered device to the caller's session and DPoP key", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { sql, devices } = yield* seed;
      const row = sql<{
        session_id: string;
        proof_key_thumbprint: string | null;
        updated_at: number;
      }>`
        SELECT session_id, proof_key_thumbprint, updated_at FROM avalon_push_devices
        WHERE token = ${ownerPhone}`;
      assert.deepStrictEqual(yield* row, [
        { session_id: "sess-owner-phone", proof_key_thumbprint: null, updated_at: NOW },
      ]);
      yield* TestClock.adjust("1 hour");
      yield* devices.register(
        caller("sess-owner-relay", owner, { proofKeyThumbprint: "p".repeat(43) }),
        { orgId, token: ownerPhone, platform: "ios", apsEnvironment: "development" },
      );
      assert.deepStrictEqual(yield* row, [
        {
          session_id: "sess-owner-relay",
          proof_key_thumbprint: "p".repeat(43),
          updated_at: NOW + 3_600_000,
        },
      ]);
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect(
    "hands a token to another person only once its session can't sign in, or its key re-pairs",
    () => {
      const apns = makeApns();
      return Effect.gen(function* () {
        const { sql, devices } = yield* seed;
        const phoneKey = "p".repeat(43);
        const registerFrom = (from: AvalonPushCaller) =>
          devices.register(from, {
            orgId,
            token: ownerPhone,
            platform: "ios",
            apsEnvironment: "development",
          });
        const takeover = registerFrom(caller("sess-member", member));
        const repair = registerFrom(
          caller("sess-member", member, { proofKeyThumbprint: phoneKey }),
        );
        const owners = sql<{ person_id: string }>`
        SELECT person_id FROM avalon_push_devices WHERE token = ${ownerPhone}`;
        const refuses = (attempt: typeof takeover) =>
          Effect.gen(function* () {
            const refused = yield* Effect.exit(attempt);
            assert.isTrue(
              Exit.isFailure(refused) &&
                (refused.cause.reasons[0] as { error?: AvalonPushError }).error?.reason ===
                  "registered_to_someone_else",
            );
            assert.deepStrictEqual(yield* owners, [{ person_id: owner }]);
          });
        yield* refuses(takeover);
        yield* sql`UPDATE avalon_push_devices SET proof_key_thumbprint = ${phoneKey}
        WHERE token = ${ownerPhone}`;
        // The same proof key can't take a device whose session is still live.
        yield* refuses(repair);
        // A T3 Connect session past its hour still signs in while its key is a trusted Connect
        // device, so only the same key, re-paired, takes the phone.
        yield* sql`UPDATE auth_sessions SET expires_at = ${T}, subject = 'cloud-connect'
        WHERE session_id = 'sess-owner-phone'`;
        yield* sql`INSERT INTO auth_connect_devices (proof_key_thumbprint, approved_at)
        VALUES (${phoneKey}, ${T})`;
        yield* refuses(takeover);
        yield* refuses(
          registerFrom(caller("sess-member", member, { proofKeyThumbprint: "q".repeat(43) })),
        );
        yield* repair;
        assert.deepStrictEqual(yield* owners, [{ person_id: member }]);
        // A session that expired frees the phone for whoever signs in on it next, any key or none.
        yield* sql`UPDATE avalon_push_devices SET person_id = ${owner},
        session_id = 'sess-owner-phone', proof_key_thumbprint = NULL WHERE token = ${ownerPhone}`;
        yield* sql`UPDATE auth_sessions SET subject = 'sess-owner-phone'
        WHERE session_id = 'sess-owner-phone'`;
        yield* takeover;
        assert.deepStrictEqual(yield* owners, [{ person_id: member }]);
        for (const release of [
          sql`UPDATE auth_sessions SET revoked_at = ${T} WHERE session_id = 'sess-owner-phone'`,
          sql`DELETE FROM auth_sessions WHERE session_id = 'sess-owner-phone'`,
        ]) {
          yield* sql`UPDATE avalon_push_devices SET person_id = ${owner},
          session_id = 'sess-owner-phone' WHERE token = ${ownerPhone}`;
          yield* sql`INSERT OR REPLACE INTO auth_sessions (session_id, subject, scopes, method,
            issued_at, expires_at)
          VALUES ('sess-owner-phone', 'x', '[]', 'bearer-access-token', ${T},
            '2026-12-07T00:00:00.000Z')`;
          yield* release;
          yield* takeover;
          assert.deepStrictEqual(yield* owners, [{ person_id: member }]);
        }
      }).pipe(Effect.provide(build(apns)));
    },
  );

  /** A relay phone: a DPoP session that renews under a new id with the same proof key. */
  const relay = (personId: AvalonPersonId, proofKeyThumbprint: string, ttl: Duration.Duration) =>
    SessionStore.SessionStore.pipe(
      Effect.flatMap((sessions) => sessions.issue({ proofKeyThumbprint, ttl })),
      Effect.map((issued) => caller(issued.sessionId, personId, { proofKeyThumbprint })),
    );
  /** A T3 Connect phone: hour-long sessions, a new one per connect, its key a trusted device. */
  const connectPhone = (
    personId: AvalonPersonId,
    proofKeyThumbprint: string,
    ttl: Duration.Duration,
  ) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sessions = yield* SessionStore.SessionStore;
      const issued = yield* sessions.issue({ proofKeyThumbprint, ttl, subject: "cloud-connect" });
      yield* sql`INSERT INTO auth_connect_devices (proof_key_thumbprint, approved_at)
        VALUES (${proofKeyThumbprint}, ${T}) ON CONFLICT DO NOTHING`;
      return caller(issued.sessionId, personId, { proofKeyThumbprint });
    });
  const registerToken = (from: AvalonPushCaller, deviceToken: AvalonPushToken) =>
    AvalonPushDevices.pipe(
      Effect.flatMap((devices) =>
        devices.register(from, {
          orgId,
          token: deviceToken,
          platform: "ios",
          apsEnvironment: "development",
        }),
      ),
    );
  const holder = (sql: SqlClient.SqlClient, deviceToken: AvalonPushToken) =>
    sql<{
      person_id: string;
    }>`SELECT person_id FROM avalon_push_devices WHERE token = ${deviceToken}`;
  const relayToken = token("e");

  it.effect(
    "drops a relay phone revoked by its renewed session, until the owner repairs it",
    () => {
      const apns = makeApns();
      return Effect.gen(function* () {
        const { sql, devices } = yield* seed;
        const sessions = yield* SessionStore.SessionStore;
        // The phone's socket keeps the session it registered under while the session renews.
        yield* registerToken(yield* relay(owner, "relay-a", Duration.minutes(1)), relayToken);
        yield* TestClock.adjust(Duration.minutes(2));
        const renewed = yield* relay(owner, "relay-a", Duration.hours(1));
        yield* sessions.revoke(renewed.session.sessionId);
        yield* devices.reconcileSessions();
        assert.deepStrictEqual(yield* holder(sql, relayToken), []);

        const repaired = yield* repairProofKey("relay-a");
        yield* registerToken(
          caller(repaired.sessionId, owner, { proofKeyThumbprint: "relay-a" }),
          relayToken,
        );
        yield* devices.reconcileSessions();
        assert.deepStrictEqual(yield* holder(sql, relayToken), [{ person_id: owner }]);
      }).pipe(Effect.provide(buildRelay(apns)));
    },
  );

  it.effect(
    "a phone signed out on purpose and let back in from Settings gets no notification until it pairs again",
    () => {
      const apns = makeApns();
      return Effect.gen(function* () {
        const { sql, devices } = yield* seed;
        const sessions = yield* SessionStore.SessionStore;
        const phone = yield* relay(owner, "relay-a", Duration.hours(1));
        yield* registerToken(phone, relayToken);
        // Signed out, and no push goes out before the owner lets it back in.
        yield* sessions.revoke(phone.session.sessionId);
        const kept = yield* deviceBlockState(phone.session.sessionId);
        assert.strictEqual(kept.state, "blocked");
        assert.strictEqual(
          yield* sql.withTransaction(
            letBackIn(phone.session.sessionId, kept.state === "blocked" ? kept.since : null),
          ),
          "lifted",
        );
        assert.isFalse(
          (yield* devices.forPeople(orgId, [owner])).some((device) => device.token === relayToken),
        );
        assert.deepStrictEqual(yield* holder(sql, relayToken), []);
      }).pipe(Effect.provide(buildRelay(apns)));
    },
  );

  it.effect("signing out other devices from a phone keeps its own device", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { sql, devices } = yield* seed;
      const sessions = yield* SessionStore.SessionStore;
      const otherToken = token("f");
      yield* registerToken(yield* relay(owner, "relay-a", Duration.hours(1)), relayToken);
      yield* registerToken(yield* relay(member, "relay-b", Duration.hours(1)), otherToken);
      yield* TestClock.adjust(Duration.minutes(30));
      // Both renew early; the phone's first session is still live when it signs the others out.
      const current = yield* relay(owner, "relay-a", Duration.hours(1));
      yield* relay(member, "relay-b", Duration.hours(1));
      yield* sessions.revokeAllExcept(current.session.sessionId);
      yield* devices.reconcileSessions();
      assert.deepStrictEqual(yield* holder(sql, relayToken), [{ person_id: owner }]);
      assert.deepStrictEqual(yield* holder(sql, otherToken), []);
    }).pipe(Effect.provide(buildRelay(apns)));
  });

  it.effect("a T3 Connect phone keeps its device past a late revoke, until its trust ends", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { sql, devices } = yield* seed;
      const sessions = yield* SessionStore.SessionStore;
      const phone = yield* connectPhone(owner, "relay-a", Duration.minutes(1));
      yield* registerToken(phone, relayToken);
      yield* TestClock.adjust(Duration.minutes(2));
      yield* sessions.revoke(phone.session.sessionId);
      yield* devices.reconcileSessions();
      assert.deepStrictEqual(yield* holder(sql, relayToken), [{ person_id: owner }]);
      // Removed from Connect devices: the next send drops it.
      yield* sql`DELETE FROM auth_connect_devices WHERE proof_key_thumbprint = 'relay-a'`;
      yield* devices.reconcileSessions();
      assert.deepStrictEqual(yield* holder(sql, relayToken), []);
      // Trusted again, then its key kept out: dropped too.
      const again = yield* connectPhone(owner, "relay-a", Duration.minutes(1));
      yield* registerToken(again, relayToken);
      yield* TestClock.adjust(Duration.minutes(2));
      yield* sessions.revoke(
        (yield* connectPhone(owner, "relay-a", Duration.hours(1))).session.sessionId,
      );
      yield* devices.reconcileSessions();
      assert.deepStrictEqual(yield* holder(sql, relayToken), []);
    }).pipe(Effect.provide(buildRelay(apns)));
  });

  it.effect(
    "a T3 Connect phone unused for 30 days gets nothing; one used yesterday still hears",
    () => {
      const apns = makeApns();
      return Effect.gen(function* () {
        const { sql, devices } = yield* seed;
        const phone = yield* connectPhone(owner, "relay-a", Duration.hours(1));
        yield* registerToken(phone, relayToken);
        yield* TestClock.adjust(Duration.days(30));
        // It connected yesterday: a new session, and the phone registered again.
        yield* registerToken(yield* connectPhone(owner, "relay-a", Duration.hours(1)), relayToken);
        yield* TestClock.adjust(Duration.days(1));
        assert.isTrue(
          (yield* devices.forPeople(orgId, [owner])).some((device) => device.token === relayToken),
        );
        yield* TestClock.adjust(Duration.days(30));
        assert.isFalse(
          (yield* devices.forPeople(orgId, [owner])).some((device) => device.token === relayToken),
        );
        assert.deepStrictEqual(yield* holder(sql, relayToken), []);
      }).pipe(Effect.provide(buildRelay(apns)));
    },
  );

  it.effect(
    "hands a T3 Connect phone's token to another person only once reconcile would drop it",
    () => {
      const apns = makeApns();
      return Effect.gen(function* () {
        const { sql } = yield* seed;
        const sessions = yield* SessionStore.SessionStore;
        const first = yield* connectPhone(owner, "relay-a", Duration.minutes(1));
        yield* registerToken(first, relayToken);
        yield* TestClock.adjust(Duration.minutes(2));
        const takeover = registerToken(caller("sess-member", member), relayToken);
        yield* sessions.revoke(first.session.sessionId);
        const refused = yield* Effect.exit(takeover);
        assert.isTrue(
          Exit.isFailure(refused) &&
            (refused.cause.reasons[0] as { error?: AvalonPushError }).error?.reason ===
              "registered_to_someone_else",
        );
        yield* sessions.revoke(
          (yield* relay(owner, "relay-a", Duration.hours(1))).session.sessionId,
        );
        yield* takeover;
        assert.deepStrictEqual(yield* holder(sql, relayToken), [{ person_id: member }]);
      }).pipe(Effect.provide(buildRelay(apns)));
    },
  );

  it.effect("keeps every device a person registers, and notifies each of them", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql, devices } = yield* seed;
      // Past the ten that once made the oldest stop getting notifications.
      const fills = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "e", "f"];
      for (const fill of fills) {
        yield* TestClock.adjust("1 minute");
        yield* devices.register(caller("sess-owner-phone", owner), {
          orgId,
          token: token(fill),
          platform: "ios",
          apsEnvironment: "production",
        });
      }
      const owned = sql<{ token: string }>`SELECT token FROM avalon_push_devices
        WHERE person_id = ${owner} ORDER BY token`;
      const all = [ownerPhone, ownerTablet, ...fills.map(token)].toSorted();
      assert.deepStrictEqual(
        (yield* owned).map((row) => row.token),
        all,
      );
      const messageId = yield* postMessage(
        sql,
        { personId: member, memberId: "m_priya" },
        "posted",
        {
          mentions: ["m_owner"],
        },
      );
      yield* notify({ _tag: "message", orgId, messageId });
      assert.deepStrictEqual(apns.sent.map((push) => push.token).toSorted(), all);
      // Someone else's devices are theirs alone.
      assert.deepStrictEqual(
        (yield* tokens(sql)).filter((row) => row.person_id === member).map((row) => row.token),
        [memberPhone],
      );
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("drops a dead token, unless the phone registered it again since", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql } = yield* seed;
      const notifyOwner = Effect.gen(function* () {
        const messageId = yield* postMessage(
          sql,
          { personId: member, memberId: "m_priya" },
          "posted",
          {
            mentions: ["m_owner"],
          },
        );
        return yield* notify({ _tag: "message", orgId, messageId });
      });
      // A wrong topic is our misconfiguration: the token stays.
      apns.answers.set(ownerTablet, { status: 400, reason: "DeviceTokenNotForTopic" });
      // Apple saw the phone's token die before the phone registered it (at NOW).
      apns.answers.set(ownerPhone, { status: 410, reason: "Unregistered", timestamp: NOW - 1 });
      assert.deepStrictEqual(yield* notifyOwner, {
        status: "ready",
        sent: 0,
        suppressed: 0,
        failed: 2,
      });
      assert.deepStrictEqual(
        (yield* tokens(sql)).map((row) => row.token),
        [ownerPhone, ownerTablet, memberPhone],
      );

      apns.answers.set(ownerPhone, { status: 410, reason: "Unregistered", timestamp: NOW + 1 });
      apns.answers.set(ownerTablet, { status: 400, reason: "BadDeviceToken" });
      yield* notifyOwner;
      assert.deepStrictEqual(
        (yield* tokens(sql)).map((row) => row.token),
        [memberPhone],
      );
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect(
    "a phone whose gateway is failing never holds up the alert to a phone not yet tried",
    () => {
      const healthy = token("z");
      const failing = new Set([ownerPhone, ownerTablet, ...["1", "2", "3", "4"].map(token)]);
      const reached = Deferred.makeUnsafe<void>();
      const sent: Array<AvalonApnsPush> = [];
      // APNs refusing six of the owner's phones for now, through the transports' own retry rule.
      const apns = {
        sent,
        answers: new Map<string, AvalonApnsResult>(),
        layer: Layer.succeed(AvalonApnsTransport, {
          status: "ready",
          send: (push, slot = noSlot) =>
            retryPush(
              slot(
                Effect.sync(() => {
                  sent.push(push);
                  if (push.token === healthy) Deferred.doneUnsafe(reached, Effect.void);
                  return failing.has(push.token)
                    ? { status: 503, reason: "ServiceUnavailable" }
                    : { status: 200, reason: undefined };
                }),
              ),
              Effect.succeed,
            ),
        }),
      };
      return Effect.gen(function* () {
        const { sender, sql, devices } = yield* seed;
        for (const fill of ["1", "2", "3", "4", "z"]) {
          yield* TestClock.adjust("1 minute");
          yield* devices.register(caller("sess-owner-phone", owner), {
            orgId,
            token: token(fill),
            platform: "ios",
            apsEnvironment: "production",
          });
        }
        const messageId = yield* postMessage(
          sql,
          { personId: member, memberId: "m_priya" },
          "posted",
          { mentions: ["m_owner"] },
        );
        const sending = yield* sender.notify({ _tag: "message", orgId, messageId });
        // The clock hasn't moved, so every failing phone still waits to retry: the healthy one has
        // its alert all the same.
        yield* Deferred.await(reached);
        assert.lengthOf(
          sent.filter((push) => push.token === healthy),
          1,
        );
        yield* TestClock.adjust("1 minute");
        assert.deepStrictEqual(yield* Fiber.join(sending), {
          status: "ready",
          sent: 1,
          suppressed: 0,
          failed: 6,
        });
        for (const each of failing)
          assert.lengthOf(
            sent.filter((push) => push.token === each),
            3,
            each,
          );
      }).pipe(Effect.provide(build(apns)));
    },
  );
});

describe("AvalonPushSender to Android phones", () => {
  const androidPhone = "fcm-owner:APA91b_android-phone-token-0001" as AvalonPushToken;
  type Banner = {
    aps: Record<string, unknown> & { alert?: { title: string; body: string } };
    body: unknown;
  };

  /** The seed, and the owner's Android phone besides her iPhone and tablet. */
  const seedAndroid = Effect.gen(function* () {
    const seeded = yield* seed;
    yield* seeded.sql`INSERT INTO auth_sessions (session_id, subject, scopes, method, issued_at,
        expires_at)
      VALUES ('sess-owner-android', 'sess-owner-android', '[]', 'bearer-access-token', ${T},
        '2026-12-07T00:00:00.000Z')`;
    yield* seeded.devices.register(caller("sess-owner-android", owner), {
      orgId,
      token: androidPhone,
      platform: "android",
      apsEnvironment: "production",
    });
    return seeded;
  });

  /** What the Android phone got, beside what the owner's iPhone got for the same push. */
  const pair = (apns: ReturnType<typeof makeApns>, fcm: ReturnType<typeof makeFcm>) => {
    const iphone = apns.sent.find((push) => push.token === ownerPhone);
    const android = fcm.sent.find((push) => push.token === androidPhone);
    return { iphone, ios: iphone?.payload as Banner | undefined, android };
  };

  it.effect("a chat read while Android waits for its first gateway attempt stays silent", () => {
    const queued = Deferred.makeUnsafe<void>();
    const ready = Deferred.makeUnsafe<void>();
    const transport = makeFcm("ready");
    const fcm = {
      ...transport,
      layer: Layer.succeed(AvalonFcmTransport, {
        status: "ready",
        send: (push, slot = noSlot) =>
          Effect.gen(function* () {
            yield* Deferred.succeed(queued, undefined);
            yield* Deferred.await(ready);
            return yield* slot(
              Effect.sync(() => {
                transport.sent.push(push);
                return { status: 200, reason: undefined };
              }),
            );
          }),
      }),
    };
    return Effect.gen(function* () {
      const { sql, sender } = yield* seedAndroid;
      yield* pairChat(sql);
      const messageId = yield* postMessage(
        sql,
        { personId: member, memberId: "m_priya_pair" },
        "posted",
        { chatId: "chat_pair" },
      );
      const pending = yield* sender.notify({ _tag: "message", orgId, messageId });
      yield* Deferred.await(queued);
      yield* sql`INSERT INTO avalon_read_state (org_id, chat_id, member_id, last_read_seq, updated_at)
        SELECT 'org_01', 'chat_pair', 'm_owner_pair', MAX(seq), ${T} FROM avalon_messages WHERE chat_id = 'chat_pair'`;
      yield* Deferred.succeed(ready, undefined);
      yield* Fiber.join(pending);
      assert.deepStrictEqual(fcm.sent, []);
    }).pipe(Effect.provide(build(makeApns(), fcm)));
  });

  it.effect("an Android phone gets each banner the iPhone gets, in its kind's channel", () => {
    const apns = makeApns();
    const fcm = makeFcm("ready");
    return Effect.gen(function* () {
      const { notify, sql, sender } = yield* seedAndroid;
      assert.strictEqual(sender.statusFor("android"), "ready");
      // 09:00 in New York, inside the owner's day.
      yield* TestClock.setTime(Date.parse("2026-11-08T14:00:00Z"));
      const told = (notification: Sender.AvalonPushNotification, channel: string) =>
        Effect.gen(function* () {
          apns.sent.length = 0;
          fcm.sent.length = 0;
          yield* notify(notification);
          const { iphone, ios, android } = pair(apns, fcm);
          assert.isDefined(ios?.aps.alert, channel);
          // One push, the same words, buttons, badge, landing and collapse on both phones.
          assert.deepStrictEqual(android, {
            token: androidPhone,
            priority: "HIGH",
            data: {
              title: ios?.aps.alert?.title ?? "",
              message: ios?.aps.alert?.body ?? "",
              body: JSON.stringify(ios?.body),
              categoryId: String(ios?.aps.category),
              channelId: channel,
              badge: String(ios?.aps.badge),
              ...(ios?.aps["thread-id"] === undefined
                ? {}
                : { threadIdentifier: String(ios.aps["thread-id"]) }),
              ...(iphone?.collapseId === undefined ? {} : { tag: iphone.collapseId }),
            },
          });
          return android?.data ?? {};
        });

      const said = yield* postMessage(sql, { personId: member, memberId: "m_priya" }, "posted", {
        mentions: ["m_owner"],
        body: "Can you look at the **Orbit** invoice?",
      });
      const message = yield* told({ _tag: "message", orgId, messageId: said }, "avalon.messages");
      assert.deepStrictEqual(
        [message.title, message.message],
        ["Payments team · priya", "Can you look at the Orbit invoice?"],
      );
      assert.match(message.tag ?? "", new RegExp(String.raw`^${STORED_ID.prefix}`));

      const brief = yield* postMessage(sql, { agentMemberId: "m_fin_dm" }, "posted", {
        chatId: "chat_dm",
        body: "## Needs you\n- The Orbit Dental renewal waits on you.",
      });
      yield* sql`UPDATE avalon_messages SET form = 'brief' WHERE message_id = ${brief}`;
      const morning = yield* told({ _tag: "message", orgId, messageId: brief }, "avalon.briefs");
      assert.strictEqual(morning.title, "Finance · Morning brief");

      // An open question with two answers keeps its own banner and carries its buttons' answers.
      const widgetId = yield* postWidget(
        sql,
        "choice",
        {
          question: "Is the Harbourline NDA signed?",
          detail: null,
          options: [
            { optionId: "option-1", label: "Signed" },
            { optionId: "option-2", label: "Not yet" },
          ],
          answer: null,
        },
        [owner],
        "Quick one on W-8.",
      );
      yield* sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id, chat_id, kind,
          widget_id, question, safe, asked_at, due_at, act_at, state)
        VALUES ('q_nda', 'org_01', 'lead_fin', ${owner}, 'chat_team', 'card', ${widgetId},
          'Is it signed?', 0, ${NOW}, ${NOW}, ${NOW}, 'open')`;
      const question = yield* told({ _tag: "widget", orgId, widgetId }, "avalon.questions");
      assert.strictEqual(question.categoryId, "avalon.choice");
      assert.match(question.tag ?? "", new RegExp(String.raw`^${STORED_ID.prefix}d:`));
      assert.deepInclude(JSON.parse(question.body ?? "{}"), { choices: ["option-1", "option-2"] });

      const deferral = yield* postWidget(sql, "deferral", { phase: "confirmed" }, [owner]);
      const deferred = yield* told(
        { _tag: "widget", orgId, widgetId: deferral },
        "avalon.questions",
      );
      assert.strictEqual(deferred.categoryId, "avalon.deferral.confirmed");
      const task = yield* postWidget(sql, "task", { status: "needs_decision" }, [owner]);
      yield* told({ _tag: "widget", orgId, widgetId: task }, "avalon.messages");
    }).pipe(Effect.provide(build(apns, fcm)));
  });

  it.effect(
    "quiet hours list a push without sound on both phones, a muted chat only sets the badge, and a read elsewhere takes its banners off",
    () => {
      const apns = makeApns();
      const fcm = makeFcm("ready");
      return Effect.gen(function* () {
        const { notify, sql, devices } = yield* seedAndroid;
        const say = Effect.gen(function* () {
          apns.sent.length = 0;
          fcm.sent.length = 0;
          const said = yield* postMessage(
            sql,
            { personId: member, memberId: "m_priya" },
            "posted",
            {
              mentions: ["m_owner"],
              body: "Is the Orbit invoice out?",
            },
          );
          yield* notify({ _tag: "message", orgId, messageId: said });
          return pair(apns, fcm);
        });
        // 22:00 in New York: the owner's quiet hours. Her iPhone lists it passively, no sound.
        yield* TestClock.setTime(Date.parse("2026-11-08T03:00:00Z"));
        const quiet = yield* say;
        assert.deepInclude(quiet.ios?.aps, {
          alert: { title: "Payments team · priya", body: "Is the Orbit invoice out?" },
          "interruption-level": "passive",
        });
        assert.notProperty(quiet.ios?.aps, "sound");
        assert.isDefined(quiet.iphone?.collapseId);
        // A build without the quiet channel would show it in Expo's loud fallback: nothing.
        assert.deepStrictEqual(fcm.sent, []);
        // One that made the channel lists it there, the same words and collapse as the iPhone.
        yield* devices.register(caller("sess-owner-android", owner), {
          orgId,
          token: androidPhone,
          platform: "android",
          apsEnvironment: "production",
          quietChannel: true,
        });
        const listed = yield* say;
        assert.deepInclude(listed.android?.data, {
          title: "Payments team · priya",
          message: "Is the Orbit invoice out?",
          channelId: "avalon.quiet",
          tag: listed.iphone?.collapseId,
        });
        // A chat she muted sets only the badge, on her iPhone; Android shows nothing.
        yield* sql`UPDATE avalon_chat_members SET muted_until = '2026-12-01T00:00:00.000Z'
          WHERE member_id = 'm_owner'`;
        const muted = yield* say;
        assert.deepStrictEqual(Object.keys(muted.ios?.aps ?? {}), ["badge"]);
        assert.isUndefined(muted.iphone?.collapseId);
        assert.deepStrictEqual(fcm.sent, []);
        yield* sql`UPDATE avalon_chat_members SET muted_until = NULL WHERE member_id = 'm_owner'`;

        // Read on the web: the iPhone's badge push wakes it to clear; Android gets the same data.
        yield* sql`INSERT INTO avalon_read_state (org_id, chat_id, member_id, last_read_seq, updated_at)
        SELECT 'org_01', 'chat_team', 'm_owner', MAX(seq), ${T} FROM avalon_messages`;
        apns.sent.length = 0;
        const read = {
          _tag: "read",
          orgId,
          chatId: AvalonChatId.make("chat_team"),
          memberId: AvalonMemberId.make("m_owner"),
        } as const;
        yield* notify(read);
        const ios = apns.sent.find((push) => push.token === ownerPhone)?.payload as Banner;
        assert.deepStrictEqual(ios.body, {
          avalon: 1,
          orgId,
          chatId: "chat_team",
          deepLink: "/avalon/env_avalon/org_01/chats/chat_team",
          cleared: true,
        });
        assert.deepStrictEqual(fcm.sent, [
          { token: androidPhone, priority: "NORMAL", data: { body: JSON.stringify(ios.body) } },
        ]);

        // A read that leaves something unread sends Android nothing: it has no banner count to set.
        fcm.sent.length = 0;
        yield* postMessage(sql, { personId: member, memberId: "m_priya" });
        yield* postMessage(sql, { personId: member, memberId: "m_priya" });
        yield* sql`UPDATE avalon_read_state SET last_read_seq = last_read_seq + 1
        WHERE member_id = 'm_owner'`;
        yield* notify(read);
        assert.deepStrictEqual(fcm.sent, []);
      }).pipe(Effect.provide(build(apns, fcm)));
    },
  );

  it.effect(
    "a token Google calls unregistered is retired; a failure at Google spares Apple",
    () => {
      const apns = makeApns();
      let google: AvalonFcmResult = { status: 503, reason: "UNAVAILABLE" };
      const fcm = makeFcm("ready", () => Effect.sync(() => google));
      return Effect.gen(function* () {
        const { notify, sql, devices } = yield* seedAndroid;
        const ring = Effect.gen(function* () {
          const said = yield* postMessage(
            sql,
            { personId: member, memberId: "m_priya" },
            "posted",
            {
              mentions: ["m_owner"],
            },
          );
          return yield* notify({ _tag: "message", orgId, messageId: said });
        });
        assert.deepStrictEqual(yield* ring, { status: "ready", sent: 2, suppressed: 0, failed: 1 });
        assert.deepStrictEqual(
          apns.sent.map((push) => push.token),
          [ownerPhone, ownerTablet],
        );
        const owned = () =>
          devices.forPeople(orgId, [owner]).pipe(Effect.map((all) => all.map((one) => one.token)));
        assert.include(yield* owned(), androidPhone);

        // Google says the app is gone from that phone: the token goes, as APNs' dead tokens do.
        google = { status: 404, reason: "UNREGISTERED" };
        assert.deepStrictEqual(yield* ring, { status: "ready", sent: 2, suppressed: 0, failed: 1 });
        assert.deepStrictEqual(yield* owned(), [ownerPhone, ownerTablet]);
        fcm.sent.length = 0;
        yield* ring;
        assert.deepStrictEqual(fcm.sent, []);
      }).pipe(Effect.provide(build(apns, fcm)));
    },
  );

  it.effect("with no FCM key, Android phones are skipped and iPhones ring as before", () => {
    const apns = makeApns();
    const fcm = makeFcm();
    return Effect.gen(function* () {
      const { notify, sql, sender } = yield* seedAndroid;
      assert.strictEqual(sender.statusFor("android"), "unconfigured");
      assert.strictEqual(sender.statusFor("ios"), "ready");
      const said = yield* postMessage(sql, { personId: member, memberId: "m_priya" }, "posted", {
        mentions: ["m_owner"],
      });
      assert.deepStrictEqual(yield* notify({ _tag: "message", orgId, messageId: said }), {
        status: "ready",
        sent: 2,
        suppressed: 0,
        failed: 0,
      });
      assert.deepStrictEqual(fcm.sent, []);
    }).pipe(Effect.provide(build(apns, fcm)));
  });
});

describe("AvalonPushSender withdrawals", () => {
  const memberAndroid = "fcm-member:APA91b_android-phone-token-0002" as AvalonPushToken;
  type Silent = { aps: Record<string, unknown>; body: Record<string, unknown> };
  const payloadOf = (push: AvalonApnsPush) => push.payload as Silent;
  const titleOf = (push: AvalonApnsPush) =>
    (payloadOf(push).aps.alert as { title: string } | undefined)?.title;
  const work = "/avalon/env_avalon/org_01/work";

  /** The seed, with the owner's phone on a build that matches notifications by topic. */
  const seedTopical = Effect.gen(function* () {
    const seeded = yield* seed;
    yield* seeded.devices.register(caller("sess-owner-phone", owner), {
      orgId,
      token: ownerPhone,
      platform: "ios",
      apsEnvironment: "development",
      withdraws: true,
    });
    return seeded;
  });

  /** After a commit: what the batch window then sends. */
  const afterBatch = (sender: Sender.AvalonPushSender["Service"]) =>
    TestClock.adjust(Sender.AVALON_WITHDRAW_BATCH).pipe(Effect.andThen(sender.drainWithdrawals));

  const sentRows = (sql: SqlClient.SqlClient) =>
    sql<{ person_id: string; topic: string; withdrawn: number }>`SELECT person_id, topic,
        withdrawn_at IS NOT NULL AS withdrawn
      FROM avalon_push_sent ORDER BY person_id, topic`;

  const retryingApns = (respond: (push: AvalonApnsPush) => AvalonApnsResult) => ({
    ...makeApns(),
    layer: Layer.succeed(AvalonApnsTransport, {
      status: "ready",
      send: (push, slot = noSlot, wanted) =>
        retryPush(slot(Effect.sync(() => respond(push))), Effect.succeed, wanted),
    }),
  });

  it.effect("a delayed withdrawal clears the old banner without resetting a newer badge", () => {
    const attempts: AvalonApnsPush[] = [];
    const apns = retryingApns((push) => {
      if (push.background && attempts.push(push) === 1)
        return { status: 503, reason: "ServiceUnavailable" };
      return { status: 200, reason: undefined };
    });
    return Effect.gen(function* () {
      const { sql, sender, notify } = yield* seedTopical;
      yield* pairChat(sql);
      const post = () =>
        postMessage(sql, { personId: member, memberId: "m_priya_pair" }, "posted", {
          chatId: "chat_pair",
        });
      yield* notify({ _tag: "message", orgId, messageId: yield* post() });
      yield* sql`INSERT INTO avalon_read_state (org_id, chat_id, member_id, last_read_seq, updated_at)
        SELECT 'org_01', 'chat_pair', 'm_owner_pair', MAX(seq), ${T} FROM avalon_messages WHERE chat_id = 'chat_pair'`;
      yield* notify({
        _tag: "read",
        orgId,
        chatId: AvalonChatId.make("chat_pair"),
        memberId: AvalonMemberId.make("m_owner_pair"),
      });
      yield* TestClock.adjust(Sender.AVALON_WITHDRAW_BATCH);
      assert.lengthOf(attempts, 1);
      yield* notify({ _tag: "message", orgId, messageId: yield* post() });
      yield* TestClock.adjust("1 minute");
      yield* sender.drainWithdrawals;
      const clear = {
        avalon: 1,
        orgId,
        deepLink: work,
        withdraw: [{ topic: "c:chat_pair", version: 1 }],
      };
      assert.deepStrictEqual(
        attempts.map((push) => payloadOf(push).body),
        [{ ...clear, badge: 0 }, clear],
      );
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect(
    "a correction replaces a chat banner even while the first version is backing off",
    () => {
      const tried = Deferred.makeUnsafe<void>();
      const versions: number[] = [];
      const apns = retryingApns((push) => {
        const { version } = decodePushData((push.payload as { body: unknown }).body);
        if (version !== undefined && versions.push(version) === 1) {
          Deferred.doneUnsafe(tried, Effect.void);
          return { status: 503, reason: "ServiceUnavailable" };
        }
        return { status: 200, reason: undefined };
      });
      return Effect.gen(function* () {
        const { sql, sender, notify } = yield* seedTopical;
        yield* pairChat(sql);
        const post = (body: string) =>
          postMessage(sql, { personId: member, memberId: "m_priya_pair" }, "posted", {
            chatId: "chat_pair",
            body,
          });
        const pending = yield* sender.notify({
          _tag: "message",
          orgId,
          messageId: yield* post("See you at 2."),
        });
        yield* Deferred.await(tried);
        yield* notify({ _tag: "message", orgId, messageId: yield* post("Correction: 3.") });
        yield* TestClock.adjust("1 minute");
        yield* Fiber.join(pending);
        assert.deepStrictEqual(versions, [1, 2]);
      }).pipe(Effect.provide(build(apns)));
    },
  );

  it.effect("a message read on another device before delivery never rings", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { sql, notify } = yield* seedTopical;
      yield* pairChat(sql);
      const messageId = yield* postMessage(
        sql,
        { personId: member, memberId: "m_priya_pair" },
        "posted",
        { chatId: "chat_pair" },
      );
      yield* sql`INSERT INTO avalon_read_state (org_id, chat_id, member_id, last_read_seq, updated_at)
        SELECT 'org_01', 'chat_pair', 'm_owner_pair', MAX(seq), ${T} FROM avalon_messages WHERE chat_id = 'chat_pair'`;
      yield* notify({ _tag: "message", orgId, messageId });
      assert.lengthOf(apns.sent, 0);
      assert.deepStrictEqual(yield* sentRows(sql), []);
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("a chat's pushes replace one another; a read on the web withdraws them, once", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql, sender } = yield* seedTopical;
      yield* pairChat(sql);
      const from = { personId: member, memberId: "m_priya_pair" };
      const chatId = AvalonChatId.make("chat_pair");
      yield* postMessage(sql, { personId: owner, memberId: "m_owner_pair" }, "posted", {
        chatId,
        body: "Invented reply from the reader",
      });
      const firstUnread = yield* postMessage(sql, from, "posted", {
        chatId,
        body: "The deck is ready",
      });
      yield* notify({ _tag: "message", orgId, messageId: firstUnread });
      const secondUnread = yield* postMessage(sql, from, "posted", {
        chatId,
        body: "Printer says Tuesday",
      });
      yield* notify({ _tag: "message", orgId, messageId: secondUnread });
      const collapseId = avalonTopicCollapseId(
        "env_avalon",
        orgId,
        "c:chat_pair" as AvalonPushTopic,
      );
      assert.isAtMost(new TextEncoder().encode(collapseId).length, 64);
      // Another host's company of the same id never shares it.
      assert.notStrictEqual(
        collapseId,
        avalonTopicCollapseId("env_other", orgId, "c:chat_pair" as AvalonPushTopic),
      );
      const phone = apns.sent.filter((push) => push.token === ownerPhone);
      // The newer replaces the older, and says how many are unread.
      assert.deepStrictEqual(
        phone.map((push) => [
          push.collapseId,
          payloadOf(push).body.topic,
          payloadOf(push).body.version,
          titleOf(push),
        ]),
        [
          [collapseId, "c:chat_pair", 1, "priya"],
          [collapseId, "c:chat_pair", 2, "priya · 2 new"],
        ],
      );
      // A build that doesn't match by topic keeps a banner per message, as before.
      const tablet = apns.sent.filter((push) => push.token === ownerTablet);
      const landings = (pushes: ReadonlyArray<AvalonApnsPush>) =>
        pushes.map((push) => decodePushData((push.payload as { body: unknown }).body).landing);
      const chatLanding = (messageId: AvalonMessageId) => ({
        _tag: "chat" as const,
        chatId,
        messageId,
      });
      assert.deepStrictEqual(landings(phone), [chatLanding(firstUnread), chatLanding(firstUnread)]);
      assert.deepStrictEqual(landings(tablet), [
        chatLanding(firstUnread),
        chatLanding(secondUnread),
      ]);
      assert.lengthOf(new Set(tablet.map((push) => push.collapseId)), 2);
      assert.notInclude(tablet.map((push) => push.collapseId).join(), `${STORED_ID.prefix}t:`);
      assert.isTrue(tablet.every((push) => payloadOf(push).body.topic === undefined));
      assert.deepStrictEqual(yield* sentRows(sql), [
        { person_id: owner, topic: "c:chat_pair", withdrawn: 0 },
      ]);

      // Read on the web: no device of hers watches the chat.
      yield* sql`INSERT INTO avalon_read_state (org_id, chat_id, member_id, last_read_seq, updated_at)
        SELECT 'org_01', 'chat_pair', 'm_owner_pair', MAX(seq), ${T} FROM avalon_messages
        WHERE chat_id = 'chat_pair'`;
      const read = {
        _tag: "read",
        orgId,
        chatId: AvalonChatId.make("chat_pair"),
        memberId: AvalonMemberId.make("m_owner_pair"),
      } as const;
      apns.sent.length = 0;
      yield* notify(read);
      // The older build hears at once, as before; the phone in the batch.
      assert.deepStrictEqual(
        apns.sent.map((push) => push.token),
        [ownerTablet],
      );
      apns.sent.length = 0;
      yield* afterBatch(sender);
      // Apple's background push: `content-available` alone in `aps`; the app sets the badge.
      assert.deepStrictEqual(
        apns.sent.map((push) => [push.token, push.collapseId, push.background, push.payload]),
        [
          [
            ownerPhone,
            undefined,
            true,
            {
              aps: { "content-available": 1 },
              body: {
                avalon: 1,
                orgId,
                deepLink: work,
                withdraw: [{ topic: "c:chat_pair", version: 2 }],
                badge: 0,
              },
            },
          ],
        ],
      );
      assert.deepStrictEqual(yield* sentRows(sql), [
        { person_id: owner, topic: "c:chat_pair", withdrawn: 1 },
      ]);
      // Read again: nothing is left to withdraw and the badge hasn't moved.
      apns.sent.length = 0;
      yield* notify(read);
      yield* afterBatch(sender);
      assert.deepStrictEqual(apns.sent, []);
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect(
    "a withdrawal names the version it settles, so it never takes a newer push down",
    () => {
      const apns = makeApns();
      return Effect.gen(function* () {
        const { notify, sql, sender } = yield* seedTopical;
        yield* pairChat(sql);
        const from = { personId: member, memberId: "m_priya_pair" };
        const phoneData = () =>
          apns.sent.filter((push) => push.token === ownerPhone).map((push) => payloadOf(push).body);
        const a = yield* postMessage(sql, from, "posted", { chatId: "chat_pair", body: "A" });
        yield* notify({ _tag: "message", orgId, messageId: a });
        // Read A on the web; its withdrawal goes, naming version 1.
        yield* sql`INSERT INTO avalon_read_state (org_id, chat_id, member_id, last_read_seq, updated_at)
        SELECT 'org_01', 'chat_pair', 'm_owner_pair', MAX(seq), ${T} FROM avalon_messages
        WHERE chat_id = 'chat_pair'`;
        yield* notify({
          _tag: "read",
          orgId,
          chatId: AvalonChatId.make("chat_pair"),
          memberId: AvalonMemberId.make("m_owner_pair"),
        });
        yield* afterBatch(sender);
        // B replaces it on the lock screen as version 2: a late withdrawal of 1 can't remove it.
        const b = yield* postMessage(sql, from, "posted", { chatId: "chat_pair", body: "B" });
        yield* notify({ _tag: "message", orgId, messageId: b });
        assert.deepStrictEqual(
          phoneData().map((data) => [data.topic, data.version, data.withdraw]),
          [
            ["c:chat_pair", 1, undefined],
            [undefined, undefined, [{ topic: "c:chat_pair", version: 1 }]],
            ["c:chat_pair", 2, undefined],
          ],
        );

        // A card dismissed, then reopened by undo before the dismissal's withdrawal lands.
        apns.sent.length = 0;
        const card = yield* postWidget(sql, "deferral", { phase: "confirmed" }, [owner]);
        yield* notify({ _tag: "widget", orgId, widgetId: card });
        yield* sql`UPDATE avalon_widgets SET closed_at = ${T} WHERE widget_id = ${card}`;
        yield* sender.settle(orgId, { topics: [`w:${card}` as AvalonPushTopic] });
        yield* afterBatch(sender);
        yield* sql`UPDATE avalon_widgets SET closed_at = NULL WHERE widget_id = ${card}`;
        yield* notify({ _tag: "widget", orgId, widgetId: card });
        assert.deepStrictEqual(
          phoneData().map((data) => [data.topic, data.version, data.withdraw]),
          [
            [`w:${card}`, 1, undefined],
            [undefined, undefined, [{ topic: `w:${card}`, version: 1 }]],
            [`w:${card}`, 2, undefined],
          ],
        );
        // The host now answers for version 2: it stands.
        assert.deepStrictEqual(
          (yield* sender.reconcile(orgId, owner, [`w:${card}` as AvalonPushTopic])).remove,
          [],
        );
      }).pipe(Effect.provide(build(apns)));
    },
  );

  it.effect(
    "a held-back message quietly replaces the chat's banner with its count and words",
    () => {
      const apns = makeApns();
      return Effect.gen(function* () {
        const { notify, sql, sender } = yield* seedTopical;
        const chatId = AvalonChatId.make("chat_dm");
        const collapseId = avalonTopicCollapseId(
          EnvironmentId.make("env_avalon"),
          orgId,
          "c:chat_dm",
        );
        const say = (body: string) =>
          Effect.gen(function* () {
            apns.sent.length = 0;
            const messageId = yield* postMessage(sql, { agentMemberId: "m_fin_dm" }, "posted", {
              chatId,
              body,
            });
            yield* notify({ _tag: "message", orgId, messageId });
            return messageId;
          });
        const pushTo = (token: AvalonPushToken) => {
          const push = apns.sent.find((one) => one.token === token);
          assert.isDefined(push);
          return push;
        };
        const badgeOnly = (token: AvalonPushToken, badge: number) => {
          const push = pushTo(token);
          assert.deepStrictEqual(payloadOf(push).aps, { badge });
          assert.isUndefined(push.collapseId);
        };

        yield* say("The invoices are ready.");
        const first = pushTo(ownerPhone);
        assert.strictEqual(first.collapseId, collapseId);
        assert.strictEqual(payloadOf(first).aps.sound, "default");

        yield* TestClock.adjust("20 seconds");
        const second = yield* say("The renewal is due Friday.");
        const replacement = pushTo(ownerPhone);
        assert.deepStrictEqual(payloadOf(replacement).aps.alert, {
          title: "Finance · 2 new",
          body: "The renewal is due Friday.",
        });
        assert.strictEqual(replacement.collapseId, collapseId);
        assert.strictEqual(payloadOf(replacement).aps.sound, "default");

        yield* sql`INSERT INTO avalon_read_state (org_id, chat_id, member_id, last_read_seq, updated_at)
        SELECT ${orgId}, ${chatId}, 'm_owner_dm', seq, ${T} FROM avalon_messages
        WHERE message_id = ${second}`;
        yield* notify({ _tag: "read", orgId, chatId, memberId: AvalonMemberId.make("m_owner_dm") });
        yield* say("The receipt is filed.");
        assert.strictEqual(payloadOf(pushTo(ownerPhone)).aps.sound, "default");
        apns.sent.length = 0;
        yield* afterBatch(sender);
        assert.isEmpty(apns.sent);

        yield* sql`UPDATE avalon_chat_members SET muted_until = '2026-12-01T00:00:00.000Z'
        WHERE member_id = 'm_owner_dm'`;
        yield* say("The balance is reconciled.");
        badgeOnly(ownerPhone, 2);
        yield* TestClock.adjust("31 minutes");
        yield* say("The report is ready.");
        badgeOnly(ownerPhone, 3);
      }).pipe(Effect.provide(build(apns)));
    },
  );

  it.effect("an agent's withdrawn or replaced message changes its chat's banner quietly", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql, sender } = yield* seedTopical;
      yield* pairChat(sql);
      const from = { personId: member, memberId: "m_priya_pair" };
      const chatId = AvalonChatId.make("chat_pair");
      const desktop = yield* DesktopNotices.AvalonDesktopNotices;
      const queue = yield* desktop.listen(orgId, owner, AuthSessionId.make("sess-rhea-desktop"));
      const shown = () =>
        apns.sent
          .filter((push) => push.token === ownerPhone && !push.background)
          .map((push) => {
            const { aps } = push.payload as {
              aps: { alert?: { body: string }; sound?: string };
            };
            return [aps.alert?.body ?? null, aps.sound ?? null, payloadOf(push).body.version];
          });
      const withdrawn = () =>
        apns.sent
          .filter((push) => push.token === ownerPhone)
          .flatMap((push) => (payloadOf(push).body.withdraw as Array<unknown> | undefined) ?? []);
      const a = yield* postMessage(sql, from, "posted", { chatId, body: "The deck is ready" });
      yield* notify({ _tag: "message", orgId, messageId: a });
      const b = yield* postMessage(sql, from, "posted", { chatId, body: "Printer says Tuesday" });
      yield* notify({ _tag: "message", orgId, messageId: b });
      apns.sent.length = 0;

      assert.deepStrictEqual(
        (yield* Queue.clear(queue)).map(({ body }) => body),
        ["The deck is ready", "Printer says Tuesday"],
      );

      // Put right: the banner shows the new words, with no sound.
      yield* sql`UPDATE avalon_messages SET body = 'Printer says Wednesday' WHERE message_id = ${b}`;
      yield* notify({ _tag: "restate", orgId, chatId, messageId: b });
      assert.deepStrictEqual(shown(), [["Printer says Wednesday", null, 3]]);
      assert.deepStrictEqual(yield* Queue.clear(queue), []);
      // A message the banner no longer shows changes nothing on the phone.
      apns.sent.length = 0;
      yield* notify({ _tag: "restate", orgId, chatId, messageId: a });
      yield* afterBatch(sender);
      assert.deepStrictEqual([shown(), withdrawn()], [[], []]);

      // Taken back: the banner shows the older unread one's words, quietly.
      yield* sql`UPDATE avalon_messages SET status = 'deleted' WHERE message_id = ${b}`;
      yield* notify({ _tag: "restate", orgId, chatId, messageId: b });
      assert.deepStrictEqual(shown(), [["The deck is ready", null, 4]]);
      assert.deepStrictEqual(yield* Queue.clear(queue), []);
      // With nothing older unread, it goes.
      apns.sent.length = 0;
      yield* sql`UPDATE avalon_messages SET status = 'deleted' WHERE message_id = ${a}`;
      yield* notify({ _tag: "restate", orgId, chatId, messageId: a });
      yield* afterBatch(sender);
      assert.deepStrictEqual(shown(), []);
      assert.deepStrictEqual(withdrawn(), [{ topic: "c:chat_pair", version: 4 }]);

      // Read by the time it is built: no banner comes back.
      const c = yield* postMessage(sql, from, "posted", { chatId, body: "Invoice sent" });
      yield* notify({ _tag: "message", orgId, messageId: c });
      yield* sql`INSERT OR REPLACE INTO avalon_read_state (org_id, chat_id, member_id, last_read_seq,
          updated_at)
        SELECT 'org_01', 'chat_pair', 'm_owner_pair', seq, ${T} FROM avalon_messages
        WHERE message_id = ${c}`;
      yield* sql`UPDATE avalon_messages SET body = 'Invoice sent to Orbit' WHERE message_id = ${c}`;
      apns.sent.length = 0;
      yield* notify({ _tag: "restate", orgId, chatId, messageId: c });
      assert.deepStrictEqual(shown(), []);
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("a chat's banner goes once its newest message is read, whatever came after", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql, sender } = yield* seedTopical;
      yield* pairChat(sql);
      const from = { personId: member, memberId: "m_priya_pair" };
      const withdrawn = () =>
        apns.sent
          .filter((push) => push.token === ownerPhone)
          .flatMap((push) => (payloadOf(push).body.withdraw as Array<unknown> | undefined) ?? []);
      const readTo = (messageId: string) =>
        sql`INSERT OR REPLACE INTO avalon_read_state (org_id, chat_id, member_id, last_read_seq,
            updated_at)
          SELECT 'org_01', 'chat_pair', 'm_owner_pair', seq, ${T} FROM avalon_messages
          WHERE message_id = ${messageId}`.pipe(
          Effect.andThen(
            notify({
              _tag: "read",
              orgId,
              chatId: AvalonChatId.make("chat_pair"),
              memberId: AvalonMemberId.make("m_owner_pair"),
            }),
          ),
        );
      const a = yield* postMessage(sql, from, "posted", { chatId: "chat_pair", body: "A" });
      yield* notify({ _tag: "message", orgId, messageId: a });
      // Read A on the web; B lands before the batch goes, ringing no one: not part of A's banner.
      yield* readTo(a);
      yield* postMessage(sql, from, "posted", { chatId: "chat_pair", body: "B" });
      apns.sent.length = 0;
      yield* afterBatch(sender);
      assert.deepStrictEqual(withdrawn(), [{ topic: "c:chat_pair", version: 1 }]);

      // Held direct messages arrive as one banner covering both: read up to the first, it stays.
      const c = yield* postMessage(sql, from, "posted", { chatId: "chat_pair", body: "C" });
      const d = yield* postMessage(sql, from, "posted", { chatId: "chat_pair", body: "D" });
      yield* sql`INSERT INTO avalon_held_posts (hold_id, org_id, chat_id, person_id, kind, body,
          audience, held_at, deliver_at)
        VALUES ('hold-c', 'org_01', 'chat_pair', ${owner}, ${`${STORED_ID.dmNews}${c}`}, ${c}, 'chat',
            ${T}, ${T}),
          ('hold-d', 'org_01', 'chat_pair', ${owner}, ${`${STORED_ID.dmNews}${d}`}, ${d}, 'chat',
            ${T}, ${T})`;
      yield* notify({ _tag: "dm", orgId, holdIds: ["hold-c", "hold-d"] });
      apns.sent.length = 0;
      yield* readTo(c);
      yield* afterBatch(sender);
      assert.deepStrictEqual(withdrawn(), []);
      yield* readTo(d);
      yield* afterBatch(sender);
      assert.deepStrictEqual(withdrawn(), [{ topic: "c:chat_pair", version: 2 }]);
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect(
    "cards settling together are one silent push per phone, in quiet hours too, to who heard",
    () => {
      const apns = makeApns();
      const fcm = makeFcm("ready");
      return Effect.gen(function* () {
        const { notify, sql, sender, devices } = yield* seedTopical;
        yield* devices.register(caller("sess-member", member), {
          orgId,
          token: memberAndroid,
          platform: "android",
          apsEnvironment: "production",
          withdraws: true,
        });
        const both = yield* postWidget(sql, "deferral", { phase: "confirmed" }, [owner, member]);
        const hers = yield* postWidget(sql, "deferral", { phase: "confirmed" }, [owner]);
        for (const widgetId of [both, hers]) yield* notify({ _tag: "widget", orgId, widgetId });
        const androidCard = fcm.sent.find((push) => push.token === memberAndroid);
        assert.strictEqual(
          androidCard?.data.tag,
          avalonTopicCollapseId("env_avalon", orgId, `w:${both}` as AvalonPushTopic),
        );
        assert.deepStrictEqual(yield* sentRows(sql), [
          { person_id: member, topic: `w:${both}`, withdrawn: 0 },
          { person_id: owner, topic: `w:${both}`, withdrawn: 0 },
          { person_id: owner, topic: `w:${hers}`, withdrawn: 0 },
        ]);

        // 22:00 in New York, inside the owner's quiet hours: a withdrawal still goes.
        yield* TestClock.setTime(NOW + 3 * 60 * 60_000);
        apns.sent.length = 0;
        fcm.sent.length = 0;
        yield* sql`UPDATE avalon_widgets SET closed_at = ${T}`;
        for (const widgetId of [both, hers])
          yield* sender.settle(orgId, { topics: [`w:${widgetId}` as AvalonPushTopic] });
        // Still open, nothing settles: a card waiting on her stays.
        yield* sender.settle(orgId, { topics: ["w:w_nothing" as AvalonPushTopic] });
        yield* afterBatch(sender);
        assert.deepStrictEqual(
          apns.sent.map((push) => [push.token, payloadOf(push).body.withdraw]),
          [
            [
              ownerPhone,
              [
                { topic: `w:${both}`, version: 1 },
                { topic: `w:${hers}`, version: 1 },
              ],
            ],
          ],
        );
        assert.deepStrictEqual(
          fcm.sent.map((push) => [push.token, push.priority, JSON.parse(push.data.body ?? "")]),
          [
            [
              memberAndroid,
              "NORMAL",
              { avalon: 1, orgId, deepLink: work, withdraw: [{ topic: `w:${both}`, version: 1 }] },
            ],
          ],
        );
        // Nothing to draw: no title or message, so the phone shows nothing for it.
        assert.deepStrictEqual(Object.keys(fcm.sent[0]!.data), ["body"]);

        // Settled again, or for a person with no phone left: marked, and nothing is sent.
        yield* devices.unregister(caller("sess-member", member), { orgId, token: memberAndroid });
        yield* sql`UPDATE avalon_push_sent SET withdrawn_at = NULL WHERE person_id = ${member}`;
        apns.sent.length = 0;
        fcm.sent.length = 0;
        yield* sender.settle(orgId, { topics: [`w:${both}` as AvalonPushTopic] });
        yield* afterBatch(sender);
        assert.deepStrictEqual([apns.sent, fcm.sent], [[], []]);
        assert.deepStrictEqual(
          (yield* sentRows(sql)).map((row) => row.withdrawn),
          [1, 1, 1],
        );
      }).pipe(Effect.provide(build(apns, fcm)));
    },
  );

  it.effect("includes visible holder digest records absent from the wording", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql, devices } = yield* seedTopical;
      yield* devices.register(caller("sess-member", member), {
        orgId,
        token: memberPhone,
        platform: "ios",
        apsEnvironment: "development",
        withdraws: true,
      });
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in,
          created_at)
        VALUES ('org_01', 'work', 'Work', 'W', 1, 0)`;
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
          owner_id, sensitive, created_by_kind, origin_key, created_at, updated_at)
        VALUES ('org_01', 'w1', 'work', 'W-1', 'Logo files', 'person', ${member}, 0, 'person',
            'w1', 0, 0),
          ('org_01', 'w2', 'work', 'W-2', 'Brand deck', 'person', ${member}, 0, 'person',
            'w2', 0, 0),
          ('org_01', 'w3', 'work', 'W-3', 'Other paperwork', 'person', ${member}, 0, 'person',
            'w3', 0, 0)`;
      yield* sql`INSERT INTO avalon_pulse_facts (org_id, fact_key, sense, subject_record_id, scope_json,
          first_seen_at, last_seen_at)
        VALUES ('org_01', 'due-w3', 'task_due_soon', 'w3', '{}', ${NOW}, ${NOW})`;
      yield* sql`INSERT INTO avalon_push_about (org_id, ref, key, at)
        VALUES ('org_01', ${`${STORED_ID.holderDash}two`}, 'fact:due-w3', ${NOW})`;
      const tell = (id: string, body: string) =>
        Effect.gen(function* () {
          const messageId = yield* postMessage(sql, "system", "posted", {
            messageId: id,
            kind: "system",
            mentions: ["m_priya"],
            body,
          });
          yield* notify({ _tag: "message", orgId, messageId });
        });
      yield* tell(
        `${STORED_ID.holderDash}two`,
        "3 of your tasks need you:\n• W-1 Logo files\n• W-2 Brand deck\nand 1 more",
      );
      const payload = apns.sent.at(-1)?.payload as { body: unknown };
      assert.deepStrictEqual(decodePushData(payload.body).landing, {
        _tag: "set",
        title: "Your tasks",
        records: [
          { recordKind: "task", key: "W-1" },
          { recordKind: "task", key: "W-2" },
          { recordKind: "task", key: "W-3" },
        ],
      });
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("Avalon's notice of one task goes with the task; of several, once none is hers", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql, sender, devices } = yield* seedTopical;
      yield* devices.register(caller("sess-member", member), {
        orgId,
        token: memberPhone,
        platform: "ios",
        apsEnvironment: "development",
        withdraws: true,
      });
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in,
          created_at)
        VALUES ('org_01', 'work', 'Work', 'W', 1, 0)`;
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
          owner_id, sensitive, created_by_kind, origin_key, created_at, updated_at)
        VALUES ('org_01', 'w1', 'work', 'W-1', 'Logo files', 'person', ${member}, 0, 'person',
            'w1', 0, 0),
          ('org_01', 'w2', 'work', 'W-2', 'Brand deck', 'person', ${member}, 0, 'person',
            'w2', 0, 0)`;
      const tell = (id: string, body: string) =>
        Effect.gen(function* () {
          const messageId = yield* postMessage(sql, "system", "posted", {
            messageId: id,
            kind: "system",
            mentions: ["m_priya"],
            body,
          });
          yield* notify({ _tag: "message", orgId, messageId });
        });
      yield* tell(`${STORED_ID.holderDash}one`, "W-1 Logo files due today.");
      yield* tell(
        `${STORED_ID.holderDash}two`,
        "2 of your tasks need you:\n• W-1 Logo files\n• W-2 Brand deck",
      );
      assert.deepStrictEqual(
        (yield* sentRows(sql)).map((row) => row.topic),
        [`f:${STORED_ID.holderDash}two`, "r:W-1"],
      );
      const doneWith = (key: string) =>
        sql`UPDATE avalon_records SET state = 'done' WHERE key = ${key}`.pipe(
          Effect.andThen(
            sender.settle(orgId, {
              topics: [`r:${key}` as AvalonPushTopic],
              keys: [`task:${key}`],
            }),
          ),
          Effect.andThen(afterBatch(sender)),
        );
      apns.sent.length = 0;
      yield* doneWith("W-1");
      // W-2 is still hers: the notice naming both stays.
      assert.deepStrictEqual(
        apns.sent.map((push) => [push.token, payloadOf(push).body.withdraw]),
        [[memberPhone, [{ topic: "r:W-1", version: 1 }]]],
      );
      apns.sent.length = 0;
      yield* doneWith("W-2");
      assert.deepStrictEqual(
        apns.sent.map((push) => [push.token, payloadOf(push).body.withdraw]),
        [[memberPhone, [{ topic: `f:${STORED_ID.holderDash}two`, version: 1 }]]],
      );
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("a quiet-hours bundle of tasks goes once the last of them is no longer hers", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql, sender, devices } = yield* seedTopical;
      yield* devices.register(caller("sess-member", member), {
        orgId,
        token: memberPhone,
        platform: "ios",
        apsEnvironment: "development",
        withdraws: true,
      });
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in,
          created_at)
        VALUES ('org_01', 'work', 'Work', 'W', 1, 0)`;
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
          owner_id, sensitive, created_by_kind, origin_key, created_at, updated_at)
        VALUES ('org_01', 'w1', 'work', 'W-1', 'Logo files', 'person', ${member}, 0, 'person',
            'w1', 0, 0),
          ('org_01', 'w2', 'work', 'W-2', 'Brand deck', 'person', ${member}, 0, 'person',
            'w2', 0, 0)`;
      // Two tasks the owner gave her while she slept, released as one banner.
      for (const [hold, recordId, key] of [
        ["news-1", "w1", "W-1"],
        ["news-2", "w2", "W-2"],
      ] as const)
        yield* sql`INSERT INTO avalon_held_posts (hold_id, org_id, chat_id, person_id, kind, body,
            audience, held_at, deliver_at)
          VALUES (${hold}, 'org_01', '', ${member}, ${`${STORED_ID.taskNews}${hold}`},
            ${JSON.stringify({ by: owner, name: "Owner", kind: "given", recordId, key, title: key, register: "work", to: null })},
            'chat', ${T}, ${T})`;
      yield* notify({ _tag: "tasks", orgId, holdIds: ["news-1", "news-2"] });
      const [banner] = apns.sent.filter((push) => push.token === memberPhone);
      const topic = payloadOf(banner!).body.topic as string;
      assert.match(topic, /^b:/);
      assert.deepStrictEqual(
        (yield* sentRows(sql)).filter((row) => row.person_id === member),
        [{ person_id: member, topic, withdrawn: 0 }],
      );
      // It keeps which tasks, never their words.
      assert.deepStrictEqual(
        (yield* sql<{ key: string }>`SELECT key FROM avalon_push_about WHERE ref = ${topic}
          ORDER BY key`).map((row) => row.key),
        ["task:W-1", "task:W-2"],
      );
      const doneWith = (key: string) =>
        sql`UPDATE avalon_records SET state = 'done' WHERE key = ${key}`.pipe(
          Effect.andThen(
            sender.settle(orgId, {
              topics: [`r:${key}` as AvalonPushTopic],
              keys: [`task:${key}`],
            }),
          ),
          Effect.andThen(afterBatch(sender)),
        );
      apns.sent.length = 0;
      yield* doneWith("W-1");
      assert.deepStrictEqual(apns.sent, []);
      yield* doneWith("W-2");
      assert.deepStrictEqual(
        apns.sent.map((push) => [push.token, payloadOf(push).body.withdraw]),
        [[memberPhone, [{ topic, version: 1 }]]],
      );
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect(
    "Avalon's notice of a fact goes once the fact is handled, though its task is open",
    () => {
      const apns = makeApns();
      return Effect.gen(function* () {
        const { notify, sql, sender, devices } = yield* seedTopical;
        yield* devices.register(caller("sess-member", member), {
          orgId,
          token: memberPhone,
          platform: "ios",
          apsEnvironment: "development",
          withdraws: true,
        });
        yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in,
          created_at)
        VALUES ('org_01', 'work', 'Work', 'W', 1, 0)`;
        yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
          owner_id, sensitive, created_by_kind, origin_key, created_at, updated_at)
        VALUES ('org_01', 'w1', 'work', 'W-1', 'Logo files', 'person', ${member}, 0, 'person',
            'w1', 0, 0)`;
        const fact = "task_late:W-1:due=1";
        yield* sql`INSERT INTO avalon_pulse_facts (org_id, fact_key, sense, subject_record_id,
          first_seen_at, last_seen_at)
        VALUES ('org_01', ${fact}, 'task_late', 'w1', ${NOW}, ${NOW})`;
        // The pulse notes what its notice is about as it posts it.
        yield* sql`INSERT INTO avalon_push_about (org_id, ref, key, at)
        VALUES ('org_01', ${`${STORED_ID.holderDash}late`}, ${`fact:${fact}`}, ${NOW})`;
        const messageId = yield* postMessage(sql, "system", "posted", {
          messageId: `${STORED_ID.holderDash}late`,
          kind: "system",
          mentions: ["m_priya"],
          body: "W-1 Logo files was due yesterday.",
        });
        yield* notify({ _tag: "message", orgId, messageId });
        assert.deepStrictEqual(
          (yield* sentRows(sql)).map((row) => row.topic),
          ["r:W-1"],
        );
        const settleFact = sender
          .settle(orgId, { keys: [`fact:${fact}`] })
          .pipe(Effect.andThen(afterBatch(sender)));
        apns.sent.length = 0;
        yield* settleFact;
        assert.deepStrictEqual(apns.sent, []);
        // She says she has it in hand: the fact no longer needs her, and its notice goes.
        yield* sql`UPDATE avalon_pulse_facts SET handled_by_kind = 'person', handled_by_id = ${member},
          handled_at = ${NOW}, handled_until = ${NOW + 3 * 24 * 60 * 60_000}
        WHERE fact_key = ${fact}`;
        yield* settleFact;
        assert.deepStrictEqual(
          apns.sent.map((push) => [push.token, payloadOf(push).body.withdraw]),
          [[memberPhone, [{ topic: "r:W-1", version: 1 }]]],
        );
      }).pipe(Effect.provide(build(apns)));
    },
  );

  const readChat = (sql: SqlClient.SqlClient) =>
    sql`INSERT OR REPLACE INTO avalon_read_state (org_id, chat_id, member_id, last_read_seq,
        updated_at)
      SELECT 'org_01', 'chat_pair', 'm_owner_pair', MAX(seq), ${T} FROM avalon_messages
      WHERE chat_id = 'chat_pair'`;
  const withdrawnFrom = (apns: ReturnType<typeof makeApns>) =>
    apns.sent
      .filter((push) => push.token === ownerPhone)
      .flatMap((push) => (payloadOf(push).body.withdraw as Array<unknown> | undefined) ?? []);

  it.effect("the recovery pass withdraws what a restart's lost batch held, then is silent", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql, sender } = yield* seedTopical;
      yield* pairChat(sql);
      const from = { personId: member, memberId: "m_priya_pair" };
      const a = yield* postMessage(sql, from, "posted", { chatId: "chat_pair", body: "A" });
      yield* notify({ _tag: "message", orgId, messageId: a });
      // Read on the web, then the host restarts inside the batch window: no batch holds it.
      yield* readChat(sql);
      apns.sent.length = 0;
      yield* sender.recover;
      yield* afterBatch(sender);
      assert.deepStrictEqual(withdrawnFrom(apns), [{ topic: "c:chat_pair", version: 1 }]);
      apns.sent.length = 0;
      yield* sender.recover;
      yield* afterBatch(sender);
      assert.deepStrictEqual(apns.sent, []);
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect(
    "a card settled while its push was with the gateway is withdrawn after the send",
    () => {
      let during: (push: AvalonApnsPush) => Effect.Effect<void> = () => Effect.void;
      const apns = makeApns("ready", (push) => Effect.suspend(() => during(push)));
      return Effect.gen(function* () {
        const { notify, sql, sender } = yield* seedTopical;
        const card = yield* postWidget(sql, "deferral", { phase: "confirmed" }, [owner]);
        // Closed while APNs has its push; the commit's own settle ran before the row stood.
        during = (push) =>
          push.token === ownerPhone && payloadOf(push).body.topic === `w:${card}`
            ? sql`UPDATE avalon_widgets SET closed_at = ${T} WHERE widget_id = ${card}`.pipe(
                Effect.asVoid,
                Effect.orDie,
              )
            : Effect.void;
        yield* notify({ _tag: "widget", orgId, widgetId: card });
        during = () => Effect.void;
        apns.sent.length = 0;
        yield* afterBatch(sender);
        assert.deepStrictEqual(withdrawnFrom(apns), [{ topic: `w:${card}`, version: 1 }]);
      }).pipe(Effect.provide(build(apns)));
    },
  );

  it.effect("a withdrawal the gateway refused stays owed, and goes again", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql, sender } = yield* seedTopical;
      yield* pairChat(sql);
      const from = { personId: member, memberId: "m_priya_pair" };
      const a = yield* postMessage(sql, from, "posted", { chatId: "chat_pair", body: "A" });
      yield* notify({ _tag: "message", orgId, messageId: a });
      yield* readChat(sql);
      apns.answers.set(ownerPhone, { status: 503, reason: "ServiceUnavailable" });
      apns.sent.length = 0;
      yield* sender.settle(orgId, { topics: ["c:chat_pair" as AvalonPushTopic] });
      yield* afterBatch(sender);
      assert.deepStrictEqual(withdrawnFrom(apns), [{ topic: "c:chat_pair", version: 1 }]);
      assert.deepStrictEqual(yield* sentRows(sql), [
        { person_id: owner, topic: "c:chat_pair", withdrawn: 0 },
      ]);
      apns.answers.delete(ownerPhone);
      apns.sent.length = 0;
      yield* sender.settle(orgId, { topics: ["c:chat_pair" as AvalonPushTopic] });
      yield* afterBatch(sender);
      assert.deepStrictEqual(withdrawnFrom(apns), [{ topic: "c:chat_pair", version: 1 }]);
      assert.deepStrictEqual(yield* sentRows(sql), [
        { person_id: owner, topic: "c:chat_pair", withdrawn: 1 },
      ]);
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("a withdrawal still owed when the phone's session expires never goes", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql, sender } = yield* seedTopical;
      yield* pairChat(sql);
      const from = { personId: member, memberId: "m_priya_pair" };
      const a = yield* postMessage(sql, from, "posted", { chatId: "chat_pair", body: "A" });
      yield* notify({ _tag: "message", orgId, messageId: a });
      yield* readChat(sql);
      apns.answers.set(ownerPhone, { status: 503, reason: "ServiceUnavailable" });
      yield* sender.settle(orgId, { topics: ["c:chat_pair" as AvalonPushTopic] });
      yield* afterBatch(sender);
      apns.answers.delete(ownerPhone);
      yield* sql`UPDATE auth_sessions SET expires_at = ${T} WHERE session_id = 'sess-owner-phone'`;
      apns.sent.length = 0;
      yield* sender.recover;
      yield* sender.settle(orgId, { topics: ["c:chat_pair" as AvalonPushTopic] });
      yield* afterBatch(sender);
      assert.deepStrictEqual(
        apns.sent.filter((push) => push.token === ownerPhone),
        [],
      );
    }).pipe(Effect.provide(build(apns)));
  });

  it.effect("a phone's reconcile answers only its person's topics, from what stands now", () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql, sender } = yield* seedTopical;
      yield* pairChat(sql);
      const said = yield* postMessage(
        sql,
        { personId: member, memberId: "m_priya_pair" },
        "posted",
        {
          chatId: "chat_pair",
        },
      );
      yield* notify({ _tag: "message", orgId, messageId: said });
      const card = yield* postWidget(sql, "deferral", { phase: "confirmed" }, [owner]);
      yield* notify({ _tag: "widget", orgId, widgetId: card });
      const retired = "a:retired-approval" as AvalonPushTopic;
      yield* sql`INSERT INTO avalon_push_sent (org_id, person_id, topic, version, sent_at)
        VALUES (${orgId}, ${owner}, ${retired}, 1, ${NOW})`;
      yield* sql`ALTER TABLE avalon_pending_actions RENAME TO legacy_pending_actions`;
      assert.deepStrictEqual((yield* sender.reconcile(orgId, owner, [retired])).remove, [
        { topic: retired, version: 1 },
      ]);
      const shown = [
        "c:chat_pair",
        `w:${card}`,
        "c:chat_dm",
        "u:device-1",
      ] as Array<AvalonPushTopic>;
      // Topics it never sent her it doesn't know: the phone decides on those by their age.
      assert.deepStrictEqual(yield* sender.reconcile(orgId, owner, shown), {
        remove: [],
        unknown: ["c:chat_dm", "u:device-1"],
        badge: 2,
      });
      // Someone else's phone asking about her topics learns nothing of them.
      assert.deepStrictEqual((yield* sender.reconcile(orgId, member, shown)).remove, []);
      // Read elsewhere, and out of the card's chat: both settled, though no withdrawal went.
      yield* sql`INSERT INTO avalon_read_state (org_id, chat_id, member_id, last_read_seq, updated_at)
        VALUES ('org_01', 'chat_pair', 'm_owner_pair', ${Number.MAX_SAFE_INTEGER}, ${T})`;
      yield* sql`UPDATE avalon_chat_members SET left_at = ${T} WHERE member_id = 'm_owner'`;
      assert.deepStrictEqual(yield* sender.reconcile(orgId, owner, shown), {
        remove: [
          { topic: "c:chat_pair", version: 1 },
          { topic: `w:${card}`, version: 1 },
        ],
        unknown: ["c:chat_dm", "u:device-1"],
        badge: 0,
      });
      // Forgotten after a week: the store keeps no row to answer from, and says so.
      yield* prunePushSent(NOW + 8 * 24 * 60 * 60_000);
      assert.deepStrictEqual(yield* sentRows(sql), []);
      assert.deepStrictEqual((yield* sender.reconcile(orgId, owner, shown)).unknown, shown);
    }).pipe(Effect.provide(build(apns)));
  });
});

it.effect(
  "records a throttled push without keeping its payload or changing the send result",
  () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { sql, notify } = yield* seed;
      const sender = yield* Sender.AvalonPushSender;
      apns.answers.set(memberPhone, { status: 429, reason: "Invented private gateway details" });
      const messageId = yield* postMessage(
        sql,
        { personId: owner, memberId: "m_owner" },
        "posted",
        {
          mentions: ["m_priya"],
        },
      );
      const result = yield* notify({ _tag: "message", orgId, messageId });
      assert.strictEqual(result.failed, 1);
      yield* sender.drainDecisions;
      const diagnostics = yield* AvalonWhy.AvalonWhy.pipe(Effect.provide(AvalonWhy.layer));
      const page = yield* diagnostics.push({ orgId, personId: member });
      assert.lengthOf(page.entries, 1);
      assert.include(page.entries.at(0), {
        kind: "push",
        code: "gateway_rate_limited",
        pushOutcome: "dropped",
        httpStatus: 429,
        platform: "ios",
        messageId,
        personId: member,
      });
      assert.notInclude(JSON.stringify(page), "Invented private gateway details");
      yield* sql`DROP TABLE avalon_push_outcomes`;
      apns.answers.clear();
      const next = yield* notify({ _tag: "message", orgId, messageId });
      assert.strictEqual(next.sent, 1);
      yield* sender.drainDecisions;
      assert.strictEqual(yield* sender.lostDecisions, 1);
    }).pipe(Effect.provide(build(apns)));
  },
);

it.effect(
  "one ring rule across phone and browser: unnamed group is silent, mentions and two parallel answers ring once each, muted is silent, and a browser listener on another chat never suppresses the phone",
  () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { sql, notify } = yield* seed;
      const desktop = yield* DesktopNotices.AvalonDesktopNotices;
      const presence = yield* AvalonPushPresence;
      const browserSession = AuthSessionId.make("sess-priya-browser");
      const browserNotices = yield* desktop.listen(orgId, member, browserSession);
      // Priya has a browser tab open on another chat (not chat_team).
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
        VALUES ('chat_other', 'org_01', 'project_group', 'Other group', 0, ${T})`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('m_priya_other', 'org_01', 'chat_other', 'person', ${member}, 'member', ${T})`;
      yield* presence
        .watch(caller("sess-priya-browser", member), AvalonChatId.make("chat_other"))
        .pipe(
          Stream.runForEach(() => Effect.never),
          Effect.forkChild({ startImmediately: true }),
        );

      const memberRings = () =>
        apns.sent.filter(
          (push) =>
            push.token === memberPhone &&
            !push.background &&
            (push.payload as { aps?: { sound?: string } }).aps?.sound !== undefined,
        );

      // 1. Unnamed group message -> neither phone ring nor browser notice.
      const unnamed = yield* postMessage(sql, { personId: owner, memberId: "m_owner" }, "posted", {
        chatId: "chat_team",
        body: "General update for the room",
      });
      yield* notify({ _tag: "message", orgId, messageId: unnamed });
      assert.lengthOf(memberRings(), 0);
      assert.deepStrictEqual(yield* Queue.clear(browserNotices), []);

      // 2. Mention in group -> rings phone AND delivers to browser notice stream, even with browser open on another chat.
      apns.sent.length = 0;
      const mentioned = yield* postMessage(
        sql,
        { personId: owner, memberId: "m_owner" },
        "posted",
        { chatId: "chat_team", body: "@priya can you check?", mentions: ["m_priya"] },
      );
      yield* notify({ _tag: "message", orgId, messageId: mentioned });
      assert.lengthOf(memberRings(), 1);
      const mentionDesktop = yield* Queue.clear(browserNotices);
      assert.lengthOf(mentionDesktop, 1);
      assert.isTrue(mentionDesktop[0]!.ring);

      // 3. Two agents answering Priya's group message -> rings once each on phone AND browser.
      apns.sent.length = 0;
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES ('lead_ops', 'org_01', 'Ops', 'lead', ${owner}, ${T})`;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
        VALUES ('chat_dm_ops', 'org_01', 'direct', 'h_owner:lead_ops', 0, ${T})`;
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
        VALUES ('lead_fin', 'org_01', 'Finance', 0, '[]', '[]', 'chat_dm'),
               ('lead_ops', 'org_01', 'Ops', 0, '[]', '[]', 'chat_dm_ops')`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
        VALUES ('m_ops', 'org_01', 'chat_team', 'agent', 'lead_ops', 'member', ${T})`;
      const priyaAsked = yield* postMessage(
        sql,
        { personId: member, memberId: "m_priya" },
        "posted",
        { chatId: "chat_team", body: "@Finance @Ops status?" },
      );
      for (const [agentId, wakeupId, memberId, body] of [
        ["lead_fin", "wake-fin", "m_fin", "Finance is clear."],
        ["lead_ops", "wake-ops", "m_ops", "Ops is clear."],
      ] as const) {
        const eventId = `ev-${agentId}`;
        yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at, status, event_ids)
          VALUES (${wakeupId}, 'org_01', ${agentId}, ${`${agentId}-thread`}, 'test', ${NOW}, 'running', ${JSON.stringify([eventId])})`;
        yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
          VALUES (${eventId}, 'org_01', ${agentId}, 'chat.message', 'P0', ${JSON.stringify({
            _tag: "chat.message",
            orgId: "org_01",
            agentId,
            eventId,
            chatId: "chat_team",
            messageId: priyaAsked,
            provenance: { _tag: "human", personId: member },
          })}, ${NOW}, ${NOW}, 'claimed', ${wakeupId})`;
        const replyId = yield* postMessage(sql, { agentMemberId: memberId }, "posted", {
          chatId: "chat_team",
          body,
        });
        yield* sql`UPDATE avalon_messages SET author_agent_id = ${agentId}, source_wakeup_id = ${wakeupId}, posting_wakeup_id = ${wakeupId}
          WHERE message_id = ${replyId}`;
        yield* notify({ _tag: "message", orgId, messageId: replyId });
      }
      assert.lengthOf(memberRings(), 2);
      const parallelDesktop = yield* Queue.clear(browserNotices);
      assert.deepStrictEqual(
        parallelDesktop.map((n) => [n.body, n.ring]),
        [
          ["Finance is clear.", true],
          ["Ops is clear.", true],
        ],
      );

      // 4. Muted group chat -> never alerts on phone or browser even on direct mention.
      apns.sent.length = 0;
      yield* sql`UPDATE avalon_chat_members SET muted_until = '2099-01-01T00:00:00.000Z'
        WHERE org_id = 'org_01' AND chat_id = 'chat_team' AND member_id = 'm_priya'`;
      const mutedMention = yield* postMessage(
        sql,
        { personId: owner, memberId: "m_owner" },
        "posted",
        { chatId: "chat_team", body: "@priya ping while muted", mentions: ["m_priya"] },
      );
      yield* notify({ _tag: "message", orgId, messageId: mutedMention });
      assert.lengthOf(memberRings(), 0);
      assert.deepStrictEqual(yield* Queue.clear(browserNotices), []);
    }).pipe(Effect.provide(build(apns)));
  },
);

it.effect(
  "a priced or corrupt legacy choice card with no ask row never pushes to a non-owner",
  () => {
    const apns = makeApns();
    return Effect.gen(function* () {
      const { notify, sql } = yield* seed;
      yield* sql`UPDATE avalon_people SET access = CASE person_id WHEN ${owner} THEN 'owner' ELSE 'member' END
      WHERE org_id = 'org_01'`;
      apns.sent.length = 0;
      const priced = yield* postWidget(
        sql,
        "choice",
        { question: "Approve quote for Juniper ($44,000)?", options: [], answer: null },
        [owner, member],
        "",
      );
      yield* notify({ _tag: "widget", orgId, widgetId: priced });
      assert.deepStrictEqual(
        apns.sent.map((push) => push.token).toSorted(),
        [ownerPhone, ownerTablet].toSorted(),
      );

      apns.sent.length = 0;
      const corrupt = yield* postWidget(sql, "choice", { broken: true }, [owner, member], "");
      yield* notify({ _tag: "widget", orgId, widgetId: corrupt });
      assert.deepStrictEqual(
        apns.sent.map((push) => push.token).toSorted(),
        [ownerPhone, ownerTablet].toSorted(),
      );
    }).pipe(Effect.provide(build(apns)));
  },
);

it.effect(
  "a ring queued right before quiet hours downgrades to quiet delivery instead of dropping",
  () => {
    const full = Deferred.makeUnsafe<void>();
    const release = Deferred.makeUnsafe<void>();
    let parked = 0;
    const apns = makeApns("ready", () =>
      Effect.gen(function* () {
        if (parked < 4) {
          parked += 1;
          if (parked === 4) yield* Deferred.succeed(full, undefined);
          yield* Deferred.await(release);
        }
      }),
    );
    return Effect.gen(function* () {
      const { notify, sql, devices } = yield* seed;
      // Three extra devices fill the four-slot gateway semaphore with ownerPhone/ownerTablet, leaving one queued.
      for (const fill of ["d", "e", "f"])
        yield* devices.register(caller("sess-owner-phone", owner), {
          orgId,
          token: token(fill),
          platform: "ios",
          apsEnvironment: "production",
        });
      // 20:59 in New York: one minute before the owner's 21:00 quiet hours begin.
      yield* TestClock.setTime(Date.parse("2026-11-08T01:59:00Z"));
      const messageId = yield* postMessage(
        sql,
        { personId: member, memberId: "m_priya" },
        "posted",
        {
          mentions: ["m_owner"],
          body: "Just before quiet hours.",
        },
      );
      const running = yield* Effect.forkChild(notify({ _tag: "message", orgId, messageId }));
      yield* Deferred.await(full);
      // Cross into 21:01 quiet hours while the fifth device is still waiting for a gateway slot.
      yield* TestClock.adjust("2 minutes");
      yield* Deferred.succeed(release, undefined);
      const outcome = yield* Fiber.join(running);
      assert.deepStrictEqual(outcome, { status: "ready", sent: 5, suppressed: 0, failed: 0 });
      assert.lengthOf(apns.sent, 5);
      const quietPushes = apns.sent
        .map(
          (push) =>
            (
              push.payload as {
                aps: { sound?: string; "interruption-level"?: string; badge?: number };
              }
            ).aps,
        )
        .filter((aps) => aps.sound === undefined && aps["interruption-level"] === "passive");
      assert.lengthOf(quietPushes, 1);
      assert.isNumber(quietPushes[0]?.badge);
    }).pipe(Effect.provide(build(apns)));
  },
);

describe("a banner's body under a title that names its kind", () => {
  it("says Reminder once in a direct chat, and leaves a group's body as written", () => {
    const direct = { direct: true };
    assert.strictEqual(
      Sender.avalonBodyAfterKind(direct, "Reminder: call Sam.", "Reminder"),
      "call Sam.",
    );
    assert.strictEqual(
      Sender.avalonBodyAfterKind(direct, "reminder:call Sam.", "Reminder"),
      "call Sam.",
    );
    assert.strictEqual(Sender.avalonBodyAfterKind(direct, "Reminder:", "Reminder"), "Reminder:");
    assert.strictEqual(Sender.avalonBodyAfterKind(direct, "Call Sam.", "Reminder"), "Call Sam.");
    assert.strictEqual(
      Sender.avalonBodyAfterKind(direct, "Reminder: call Sam.", undefined),
      "Reminder: call Sam.",
    );
    assert.strictEqual(
      Sender.avalonBodyAfterKind({ direct: false }, "Reminder: call Sam.", "Reminder"),
      "Reminder: call Sam.",
    );
  });
});
