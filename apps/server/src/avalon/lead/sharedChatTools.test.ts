import { handlers as companyHandlers } from "../lead/mcp/companyTools.ts";
import { withWorkLimitsForTest } from "../agentWorkLimits.testkit.ts";
import { AvalonCompanyToolkit } from "../lead/mcp/companyTools.ts";
import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { avalonSecretsTest } from "./layer.testkit.ts";
import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonPersonId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import {
  AvalonEventId,
  AvalonMemoryItemId,
  type MemoryItemHead,
} from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AuthSessionId, EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";

import { McpInvocationContext, type McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatService.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import { authorityLayer, startAgentWakeup } from "../chat/WakeupAuthority.testkit.ts";
import { withoutBackgroundLoops } from "../backgroundLoops.ts";
import * as Avalon from "../layer.ts";
import * as Memory from "../memory/Memory.ts";
import * as MemoryCache from "../memory/MemoryCache.ts";
import type { MemoryItem } from "../memory/MemoryCache.ts";
import * as Writer from "../memory/MemoryWriter.ts";
import * as AvalonToolGate from "../mcp/AvalonToolGate.ts";
import { recordingSchedules } from "../triggers/avalonSchedules.testkit.ts";
import * as Handoff from "./Handoff.ts";
import * as Lead from "./LeadMemory.ts";
import { handlers as leadHandlers } from "./mcp/handlers.ts";
import { AvalonLeadToolkit } from "./mcp/tools.ts";
import * as ConnectionsMcp from "../connections/mcp.ts";
import { CLOSED_TO_TEAMMATES_UNNAMED } from "../connections/turnMailbox.ts";
import { MAIL_PRESETS } from "../connections/mailProviders.ts";
import { REFUSAL_WORDS } from "../refusalWords.ts";
import { PRIVATE_DESTINATION, PRIVATE_UNOPENED, SHARED_REFUSAL } from "./Audience.ts";
import { systemWho } from "../spaceEngine/service/chatRefs.ts";
import * as SpaceRecords from "../spaceEngine/service/SpaceRecords.ts";
import { publishStarters, worksInTasks } from "../spaceEngine/tasks.testkit.ts";
import { AvalonChatToolkit, handlers as chatHandlers } from "../mcp/AvalonChatToolkit.ts";

// Ambermill: Rhea owns it; Zoya and Dev are teammates in the "Plans" group with the Chief of staff.
const chief = AvalonAgentId.make("chief");
const threadId = ThreadId.make("chief-thread");
const providerInstanceId = ProviderInstanceId.make("codex");
const at = "2026-10-01T00:00:00.000Z";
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

// Memory's git store stands in; the items and staged files are read back below.
const state: { items: ReadonlyArray<MemoryItem>; staged: Array<string> } = {
  items: [],
  staged: [],
};
const pick = (orgId: string, id: string) =>
  Effect.suspend(() => {
    const found = state.items.find((item) => item.head.id === id);
    return found === undefined
      ? Effect.fail(new Memory.MemoryNotFound({ orgId: orgId as never, id }))
      : Effect.succeed(found);
  });
const storage = Layer.mergeAll(
  Layer.mock(Memory.Memory)({
    items: () => Effect.sync(() => state.items),
    readItem: (orgId, id) => pick(orgId, id),
    readItemQuietly: (orgId, id) => pick(orgId, id),
  }),
  Layer.mock(Writer.MemoryWriter)({
    stage: (_org, _wakeup, change) => Effect.sync(() => void state.staged.push(change.content)),
  }),
  recordingSchedules([], []),
  NodeCrypto.layer,
);

// The lead's tools as its thread reaches them: the real gate, handlers and LeadMemory.
const avalonServices = Layer.unwrap(
  Effect.gen(function* () {
    const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
    return Layer.mergeAll(
      Handoff.layer,
      Lead.layer.pipe(
        Layer.provide(Lead.authority),
        Layer.provide(MemoryCache.layer),
        Layer.provide(storage),
      ),
    ).pipe(Layer.provideMerge(Layer.succeedContext(services)));
  }),
);
const layer = Layer.mergeAll(
  McpHttpServer.toolkitRegistration(AvalonLeadToolkit, leadHandlers),
  McpHttpServer.toolkitRegistration(AvalonCompanyToolkit, companyHandlers),
  ConnectionsMcp.registration,
  McpHttpServer.toolkitRegistration(AvalonChatToolkit, chatHandlers),
  AvalonToolGate.layer,
).pipe(
  Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
  Layer.provide(avalonServices),
  Layer.provideMerge(
    Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadShell: (id) => Effect.succeed({ ...liveThreadShell(id), providerInstanceId }),
    }),
  ),
  Layer.provideMerge(
    Avalon.layer.pipe(
      Layer.provide(avalonSecretsTest),
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
      Layer.provideMerge(environment),
    ),
  ),
  Layer.provideMerge(authorityLayer),
  Layer.provideMerge(avalonSecretsTest),
  Layer.provide(withoutBackgroundLoops),
);

const toolRefusal = Schema.decodeUnknownOption(
  Schema.TaggedStruct("ToolCallRefused", { message: Schema.String }),
);

/** A tool call exactly as the lead's provider sends it: its JSON answer, or its refusal text. */
const call = Effect.fn("test.call")(function* (name: string, args: Record<string, unknown>) {
  const server = yield* McpServer.McpServer;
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
      Effect.result,
    );
  if (result._tag === "Failure") {
    const refusal = toolRefusal(result.failure);
    if (Option.isSome(refusal)) return { ok: false, text: refusal.value.message };
    return yield* Effect.fail(result.failure);
  }
  return {
    ok: result.success.isError !== true,
    text: result.success.content.find((item) => item.type === "text")?.text ?? "",
  };
});

it.effect(
  "through the agent's tools, direct and group chats enforce who may set or stop routines and reminders",
  () =>
    Effect.andThen(
      TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
      Effect.gen(function* () {
        state.items = [];
        state.staged = [];
        const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
        const identity = Context.get(services, AvalonIdentity);
        const chats = Context.get(services, AvalonChatService);
        const repo = Context.get(services, AvalonChatRepository);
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
        for (const [id, name] of [
          ["zoya", "Zoya Sheikh"],
          ["dev", "Dev Kulkarni"],
        ] as const)
          yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
              access, time_zone)
            VALUES (${id}, ${orgId}, ${id}, ${name}, ${at}, 'member', 'UTC')`;
        yield* sql`UPDATE avalon_people SET display_name = 'Rhea Kapoor', handle = 'rhea'
          WHERE person_id = ${owner.personId}`;
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES (${chief}, ${orgId}, 'Chief of staff', 'lead', ${owner.personId}, ${at})`;
        yield* identity.registerAgentThread({ orgId, agentId: chief, threadId });
        const ownerChat = (yield* chats.createDirect(owner, { orgId, agentId: chief })).chatId;
        yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, thread_id, models_json,
            worker_projects_json, owner_chat_id, domain)
          VALUES (${chief}, ${orgId}, 'Chief of staff', 0, ${threadId}, '{}', '[]', ${ownerChat},
            'chief-of-staff')`;
        const group = AvalonChatId.make("plans");
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
          VALUES (${group}, ${orgId}, 'team_group', 'Plans', 0, ${at})`;
        const person = (id: string) =>
          ({ _tag: "person", orgId, personId: AvalonPersonId.make(id) }) as const;
        for (const [memberId, principal, role] of [
          ["plans-rhea", { _tag: "person", personId: owner.personId }, "owner"],
          ["plans-zoya", { _tag: "person", personId: AvalonPersonId.make("zoya") }, "member"],
          ["plans-dev", { _tag: "person", personId: AvalonPersonId.make("dev") }, "member"],
          ["plans-chief", { _tag: "agent", agentId: chief }, "member"],
        ] as const)
          yield* repo.addMember({
            orgId,
            chatId: group,
            memberId: AvalonMemberId.make(memberId),
            principal,
            role,
            joinedAt: at,
            leftAt: null,
            mutedUntil: null,
          });
        /** Someone writes in the group; the lead wakes on it. Returns the event id. */
        const says = Effect.fn("test.says")(function* (
          who: typeof owner | ReturnType<typeof person>,
          body: string,
        ) {
          const message = yield* chats.send(who, { chatId: group, body, clientMessageId: body });
          return `event:${yield* startAgentWakeup({ orgId, agentId: chief, threadId, message })}`;
        });

        const teammate = person("zoya");
        yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
          VALUES ('teammate-fixture-session', ${orgId}, ${teammate.personId}, 0)`;
        const direct = (yield* chats.createDirect(teammate, { orgId, agentId: chief })).chatId;
        const sayDirect = Effect.fn("test.sayDirect")(function* (
          body: string,
          clientMessageId = body,
          relayed = false,
        ) {
          const message = yield* chats.send(teammate, { chatId: direct, body, clientMessageId });
          if (relayed)
            yield* sql`UPDATE avalon_messages SET relay_json = '{}'
            WHERE org_id = ${orgId} AND message_id = ${message.messageId}`;
          return `event:${yield* startAgentWakeup({ orgId, agentId: chief, threadId, message })}`;
        });
        const personal = (
          sourceEventId: string,
          chatId = direct,
          extra: Record<string, unknown> = {},
        ) =>
          call("avalon_schedule", {
            what: "List my open tasks",
            at: "09:00",
            days: [1],
            chatId,
            sourceEventId,
            ...extra,
          });
        yield* publishStarters(orgId, owner.personId);
        const sourceEventId = yield* sayDirect("Every Monday at 9 list my open tasks.");
        const setPersonal = yield* personal(sourceEventId);
        assert.isTrue(setPersonal.ok, setPersonal.text);
        assert.deepEqual(
          yield* sql`SELECT said_by, chat_id FROM avalon_schedules
          WHERE org_id = ${orgId} AND source_event = ${sourceEventId}`,
          [{ said_by: teammate.personId, chat_id: direct }],
        );
        assert.isFalse((yield* personal(sourceEventId, group, { alone: true })).ok);
        assert.isFalse((yield* personal(sourceEventId, ownerChat)).ok);
        // Their own check-in, in their own chat: a routine of theirs like any other.
        const ownCheckIn = yield* personal(sourceEventId, direct, {
          what: "Check in on my day",
          checkIn: true,
          around: true,
        });
        assert.isTrue(ownCheckIn.ok, ownCheckIn.text);
        assert.isFalse((yield* personal(sourceEventId, ownerChat, { checkIn: true })).ok);
        // The company's check-in ids are nobody's to take, a teammate's agent's least of all.
        const reserved = yield* personal(sourceEventId, direct, {
          what: "My week",
          checkIn: true,
          itemId: "checkin-weekly",
        });
        assert.isFalse(reserved.ok);
        assert.include(reserved.text, "reserved for the company's check-ins");
        const remind = (sourceEventId: string, what: string, chatId = direct) =>
          call("avalon_defer", {
            sourceEventId,
            chatId,
            what,
            onDue: "remind",
            due: "2026-11-20T10:00:00+00:00",
          });
        assert.isFalse((yield* remind(sourceEventId, "Not in their chat", ownerChat)).ok);
        for (let index = 0; index < 19; index++)
          assert.isTrue((yield* remind(sourceEventId, `Remind me about note ${index}`)).ok);
        assert.isTrue((yield* remind(sourceEventId, "Remind me about note 18")).ok);
        // A teammate's own reminders and routines have no count cap, work limits on or off.
        const reminderBeyond = yield* remind(sourceEventId, "One more").pipe(
          withWorkLimitsForTest(true),
        );
        const routineBeyond = yield* personal(sourceEventId, direct, {
          what: "Another routine",
        }).pipe(withWorkLimitsForTest(true));
        for (const set of [reminderBeyond, routineBeyond]) assert.isTrue(set.ok, set.text);
        assert.isTrue((yield* remind(sourceEventId, "And another")).ok);

        const [scheduled] = yield* sql<{
          id: string;
        }>`SELECT schedule_id AS id FROM avalon_schedules
          WHERE org_id = ${orgId} AND source_event = ${sourceEventId} ORDER BY schedule_id`;
        const scheduledEventId = `event:${yield* startAgentWakeup({
          orgId,
          agentId: chief,
          threadId,
          event: (base) => ({
            ...base,
            _tag: "deferral.due",
            provenance: { _tag: "system" },
            chatId: direct,
            origin: { agentId: chief, chatId: direct, personId: teammate.personId },
            lateByMs: 0,
            subject: {
              type: "scheduled_task",
              itemId: AvalonMemoryItemId.make(scheduled!.id),
              triggerId: `native:${scheduled!.id}`,
              runId: "fixture-personal-run",
            },
          }),
        })}`;
        const roomPosts = () => sql`SELECT message_id FROM avalon_messages WHERE org_id = ${orgId}
          AND chat_id = ${group} ORDER BY message_id`;
        const before = yield* roomPosts();
        // A personal scheduled run has the teammate's access: what it changes waits on a card for
        // their tap, relays reach named teammates, and owner-only tools stay refused.
        const store = yield* SpaceRecords.spaceStore();
        yield* worksInTasks(orgId, teammate.personId, owner.personId);
        const added = yield* call("space_do", {
          commands: [
            { do: "add", kind: "tasks", with: { what: "My own reminder task", owner: "me" } },
          ],
        });
        assert.isTrue(added.ok, added.text);
        assert.include(added.text, "waits for a tap on the card in this chat");
        assert.isUndefined(yield* store.record(orgId, systemWho(), "tasks:1"));
        const relayed = yield* call("avalon_relay", {
          to: "Dev Kulkarni",
          text: "Reminder to send Friday status.",
          sourceEventId: scheduledEventId,
        });
        assert.isTrue(relayed.ok, relayed.text);
        assert.deepStrictEqual(yield* call("company_profile", {}), {
          ok: false,
          text: REFUSAL_WORDS.ownerOnly,
        });
        // Runaway bound: a scheduled run cannot create, modify or cancel schedules or reminders.
        assert.isFalse((yield* personal(scheduledEventId)).ok);
        assert.isFalse((yield* remind(scheduledEventId, "Runaway reminder")).ok);
        assert.isFalse(
          (yield* call("avalon_cancel", { itemId: scheduled!.id, sourceEventId: scheduledEventId }))
            .ok,
        );
        assert.deepEqual(yield* roomPosts(), before);

        const refusesBoth = Effect.fn("test.refusesBoth")(function* (
          eventId: string,
          destination = direct,
        ) {
          assert.isFalse((yield* personal(eventId, destination, { alone: true })).ok);
          assert.isFalse((yield* remind(eventId, "Refused reminder", destination)).ok);
        });
        yield* refusesBoth(yield* sayDirect("schedule this", "key:test:request"));
        yield* refusesBoth(yield* sayDirect("schedule that", "relayed-test", true));
        yield* refusesBoth(
          `event:${yield* startAgentWakeup({
            orgId,
            agentId: chief,
            threadId,
            event: (base) => ({
              ...base,
              _tag: "chat.message",
              provenance: {
                _tag: "agent",
                agentId: chief,
                ownerPersonId: owner.personId,
                memberId: AvalonMemberId.make("fixture-agent"),
                threadId,
              },
              chatId: direct,
              messageId: AvalonMessageId.make("no-typed-message"),
            }),
          })}`,
        );
        const fromGroup = yield* says(teammate, "remind me and schedule it from this group");
        assert.isFalse((yield* personal(fromGroup, group, { alone: true })).ok);
        assert.isFalse((yield* remind(fromGroup, "Refused group reminder", group)).ok);
        assert.deepEqual(
          yield* sql`SELECT count(*) AS count FROM avalon_schedules WHERE org_id = ${orgId}`,
          [{ count: 3 }],
        );
        assert.lengthOf(state.staged, 22);
        yield* sql`DELETE FROM avalon_schedules WHERE org_id = ${orgId} AND source_event = ${sourceEventId}`;

        // What to hear about from their own mailbox: their own words, theirs alone, by chat alone.
        const bills = yield* sayDirect("Tell me when a bill comes to my own mail.");
        const wish = (eventId: string, what: string, extra = {}, chatId = direct) =>
          call("avalon_schedule", { what, onMail: true, chatId, sourceEventId: eventId, ...extra });
        assert.include((yield* wish(bills, "Bills")).text, "no mailbox of their own");
        yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url_host,
            auth, reach, state, created_at, updated_at, person_id)
          VALUES (${orgId}, 'own-mail', 'google', 'Gmail', 'builtin', 'gmail.googleapis.com', 'oauth',
            'closed', 'active', 0, 0, ${teammate.personId})`;
        const wished = yield* wish(bills, "Any bill", { title: "Bills", itemId: "sch-bills" });
        assert.include(wished.text, "offer to undo it");
        // This server has no AI account, so the agent hears not to promise it.
        assert.include(wished.text, "No AI account that can sort their mail is signed in");
        const wishes = sql<{ id: string; mine: string; words: string; who: string }>`SELECT
            schedule_id AS id, own_mail_json AS mine, private_words_json AS words, private_to AS who FROM avalon_schedules
          WHERE own_mail_json IS NOT NULL AND deleted_at IS NULL`;
        const [kept, ...others] = yield* wishes;
        assert.deepStrictEqual(others, []);
        assert.strictEqual(kept!.who, teammate.personId);
        assert.include(kept!.words, '"prompt":"Any bill"');
        assert.notInclude(kept!.id, "bill");
        // Nobody sets one from a room, for someone else, or in the run that mail started.
        const inRoom = yield* says(teammate, "tell me here when a bill comes");
        assert.isFalse((yield* wish(inRoom, "Bills", { alone: true }, group)).ok);
        const run = `event:${yield* startAgentWakeup({
          orgId,
          agentId: chief,
          threadId,
          event: (base) => ({
            ...base,
            _tag: "deferral.due",
            provenance: { _tag: "system" },
            chatId: direct,
            origin: { agentId: chief, chatId: direct, personId: teammate.personId },
            lateByMs: 0,
            mail: [],
            subject: {
              type: "scheduled_task",
              itemId: AvalonMemoryItemId.make(kept!.id),
              triggerId: `native:${kept!.id}`,
              runId: "fixture-mail-run",
            },
          }),
        })}`;
        const all = { replaces: kept!.id };
        for (const eventId of [run, bills])
          assert.isFalse((yield* wish(eventId, "Every mail", all)).ok);
        assert.isFalse((yield* call("avalon_cancel", { itemId: kept!.id, sourceEventId: run })).ok);
        assert.deepStrictEqual(yield* wishes, [kept!]);
        // Changed and stopped on their word, in the same place.
        const less = yield* sayDirect("Nothing at weekends please.");
        const changed = yield* wish(less, "Any bill", { ...all, days: [1, 2, 3, 4, 5] });
        assert.isTrue(changed.ok, changed.text);
        const [now, ...more] = yield* wishes;
        assert.deepStrictEqual(more, []);
        assert.strictEqual(now!.id, kept!.id);
        assert.include(now!.mine, '"days":[1,2,3,4,5]');
        // What they don't mention stays: new hours don't bring weekends back.
        const office = yield* sayDirect("Only between 9 and 6.");
        const hours = { ...all, hours: { from: "09:00", to: "18:00" } };
        assert.isTrue((yield* wish(office, "Any bill", hours)).ok);
        const daytime = (yield* wishes)[0]!.mine;
        for (const part of ['"days":[1,2,3,4,5]', '"start":"09:00"', '"end":"18:00"'])
          assert.include(daytime, part);
        const stop = yield* sayDirect("Stop telling me about bills.");
        const ended = yield* call("avalon_cancel", { itemId: kept!.id, sourceEventId: stop });
        assert.isTrue(ended.ok, ended.text);
        assert.deepStrictEqual(yield* wishes, []);
        yield* sql`DELETE FROM avalon_schedules WHERE org_id = ${orgId}`;

        // The group can still get a reminder on the owner's own word.
        const asked = yield* says(owner, "remind us Friday at 10 to send the report");
        const set = yield* call("avalon_defer", {
          what: "Send the report",
          due: "2026-11-20T10:00:00+00:00",
          onDue: "remind",
          chatId: group,
          sourceEventId: asked,
        });
        assert.isTrue(set.ok, set.text);
        assert.include(state.staged.at(-1), "chat: plans");

        // Her reminder, set earlier in the group; Dev did not ask for it.
        yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
            received_at, queued_at, state, wakeup_id)
          VALUES ('set-in-plans', ${orgId}, ${chief}, 'chat.message', 'P0',
            ${JSON.stringify({ chatId: group })}, 0, 0, 'done', NULL)`;
        const reminder: MemoryItemHead = {
          id: AvalonMemoryItemId.make("def-plans"),
          kind: "deferral",
          title: "Send the report",
          status: "open",
          due: "2026-11-20T10:00:00+00:00",
          on_due: "remind",
          recorded_at: at,
          valid_from: at,
          invalid_at: null,
          superseded_by: null,
          review_by: null,
          source: `${STORED_ID.prefix}chat:plans:message:set`,
          said_by: "zoya",
          trust: "member",
          links: [],
          chat: group,
          source_event: AvalonEventId.make("set-in-plans"),
          for_chat: true,
          sensitive: true,
          orgId,
          path: "deferrals/def-plans.md",
        };
        state.items = [{ head: reminder, body: "Send the report\n" }];
        yield* sql`INSERT INTO avalon_deferral_runs (org_id, item_id, state, due_at, on_due,
            snapshot_json, updated_at)
          VALUES (${orgId}, 'def-plans', 'armed', ${Date.UTC(2026, 10, 20, 10)}, 'remind', '{}', 0)`;
        const cancel = (sourceEventId: string) =>
          call("avalon_cancel", { itemId: "def-plans", sourceEventId });
        const refused = yield* cancel(yield* says(person("dev"), "cancel the report reminder"));
        assert.isFalse(refused.ok);
        assert.include(
          refused.text,
          "Only Zoya Sheikh (who asked for it), the owner or a co-owner can change it.",
        );
        const stopped = yield* cancel(yield* says(person("zoya"), "cancel my report reminder"));
        assert.isTrue(stopped.ok, stopped.text);
        assert.include(stopped.text, "stopped");

        // A routine for the group: the owner's own word sets it there; a teammate's does not.
        const routine = (sourceEventId: string) =>
          call("avalon_schedule", {
            what: "Post what is open here",
            at: "09:00",
            days: [1],
            chatId: group,
            sourceEventId,
          });
        const owners = yield* routine(
          yield* says(owner, "every Monday at 9 post what's open here"),
        );
        assert.isTrue(owners.ok, owners.text);
        const [saved] = yield* sql<{ chatId: string }>`SELECT chat_id AS "chatId"
          FROM avalon_schedules WHERE org_id = ${orgId}`;
        assert.strictEqual(saved?.chatId, group);
        // Made the owner's alone: a new routine in his chat; the group's ends, its card closing there.
        const [first] = yield* sql<{ id: string }>`SELECT schedule_id AS id FROM avalon_schedules
          WHERE org_id = ${orgId}`;
        const mine = yield* call("avalon_schedule", {
          what: "Post what is open",
          at: "09:00",
          days: [1],
          chatId: group,
          alone: true,
          replaces: first!.id,
          sourceEventId: yield* says(owner, "make that one just for me"),
        });
        assert.isTrue(mine.ok, mine.text);
        const rows = yield* sql<{ id: string; chatId: string; deleted: number | null }>`SELECT
            schedule_id AS id, chat_id AS "chatId", deleted_at AS deleted FROM avalon_schedules
          WHERE org_id = ${orgId} ORDER BY created_at, schedule_id`;
        assert.lengthOf(rows, 2);
        assert.deepInclude(
          rows.find((row) => row.id === first!.id),
          { chatId: group },
        );
        assert.isNotNull(rows.find((row) => row.id === first!.id)?.deleted);
        assert.deepInclude(
          rows.find((row) => row.id !== first!.id),
          {
            chatId: ownerChat,
            deleted: null,
          },
        );
        const members = yield* routine(
          yield* says(person("dev"), "every Monday at 9 post what's open here"),
        );
        assert.isFalse(members.ok);
        assert.include(members.text, "Teammates can only set schedules and reminders");
        yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE org_id = ${orgId} AND person_id = ${teammate.personId}`;
        const coOwnerSource = yield* says(teammate, "every Monday at 9 post what's open here");
        const coOwner = yield* routine(coOwnerSource);
        assert.isTrue(coOwner.ok, coOwner.text);
        assert.deepEqual(
          yield* sql`SELECT said_by, chat_id FROM avalon_schedules
          WHERE org_id = ${orgId} AND source_event = ${coOwnerSource}`,
          [{ said_by: teammate.personId, chat_id: group }],
        );
      }).pipe(Effect.provide(layer)),
    ),
);

it.effect(
  "through the agent's tools, the company's only connection closed to teammates is named to an owner asking in a group, and a teammate hears the plain refusal",
  () =>
    Effect.andThen(
      TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
      Effect.gen(function* () {
        const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
        const identity = Context.get(services, AvalonIdentity);
        const chats = Context.get(services, AvalonChatService);
        const repo = Context.get(services, AvalonChatRepository);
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
        const group = AvalonChatId.make("plans");
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
          VALUES (${group}, ${orgId}, 'team_group', 'Plans', 0, ${at})`;
        for (const [memberId, principal, role] of [
          ["plans-rhea", { _tag: "person", personId: owner.personId }, "owner"],
          ["plans-zoya", { _tag: "person", personId: AvalonPersonId.make("zoya") }, "member"],
          ["plans-chief", { _tag: "agent", agentId: chief }, "member"],
        ] as const)
          yield* repo.addMember({
            orgId,
            chatId: group,
            memberId: AvalonMemberId.make(memberId),
            principal,
            role,
            joinedAt: at,
            leftAt: null,
            mutedUntil: null,
          });
        // The company's one connection, its "Teammates can use this connection" switched off.
        yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url,
            url_host, auth, reach, state, created_at, updated_at, teammates_allowed)
          VALUES (${orgId}, 'conn-posthog', 'posthog', 'PostHog', 'remote',
            'https://mcp.posthog.example/mcp', 'mcp.posthog.example', 'key', 'closed', 'active',
            0, 0, 0)`;
        let said = 0;
        const asksInGroup = Effect.fn("test.asksInGroup")(function* (
          who:
            | typeof owner
            | {
                readonly _tag: "person";
                readonly orgId: typeof orgId;
                readonly personId: AvalonPersonId;
              },
        ) {
          said += 1;
          const message = yield* chats.send(who, {
            chatId: group,
            body: "What were last week's signups?",
            clientMessageId: `ask-${said}`,
          });
          yield* startAgentWakeup({ orgId, agentId: chief, threadId, message });
          return yield* Effect.forEach(
            [
              ["avalon_connection_tools", {}],
              ["avalon_connection_tools", { connection: "PostHog" }],
              ["avalon_connection_call", { connection: "posthog", tool: "list_orders" }],
              ["avalon_connection_tools", { connection: "Invented Nothing" }],
            ] as const,
            ([name, args]) => call(name, args),
          );
        });
        // Unnamed, it says why without naming it; named, it answers as a name that matches
        // nothing, so a guess confirms no connection to the teammates reading.
        const [alone, ...named] = yield* asksInGroup(owner);
        assert.deepStrictEqual(alone, { ok: false, text: CLOSED_TO_TEAMMATES_UNNAMED });
        for (const refused of named) assert.deepStrictEqual(refused, named.at(-1));
        assert.notInclude(JSON.stringify(named), "PostHog");
        const zoya = { _tag: "person", orgId, personId: AvalonPersonId.make("zoya") } as const;
        for (const refused of yield* asksInGroup(zoya))
          assert.deepStrictEqual(refused, { ok: false, text: SHARED_REFUSAL });
        // With a second company connection there is no "only one": unnamed, the plain refusal.
        yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url,
            url_host, auth, reach, state, created_at, updated_at, teammates_allowed)
          VALUES (${orgId}, 'conn-sentry', 'sentry', 'Sentry', 'remote',
            'https://mcp.sentry.example/mcp', 'mcp.sentry.example', 'key', 'closed', 'active',
            0, 0, 0)`;
        const [unnamed, byName, called, none] = yield* asksInGroup(owner);
        assert.deepStrictEqual(unnamed, { ok: false, text: SHARED_REFUSAL });
        assert.deepStrictEqual([byName, called], [none, none]);
      }).pipe(Effect.provide(layer)),
    ),
);

it.effect.each(["owner", "co-owner"] as const)(
  "through the agent's tools, a turn told a held call's answer in the %s's own chat can't post it into a group a teammate reads",
  (confirmer) =>
    Effect.andThen(
      TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
      Effect.gen(function* () {
        const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
        const identity = Context.get(services, AvalonIdentity);
        const chats = Context.get(services, AvalonChatService);
        const repo = Context.get(services, AvalonChatRepository);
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
        const group = AvalonChatId.make("plans");
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
          VALUES (${group}, ${orgId}, 'team_group', 'Plans', 0, ${at})`;
        for (const [memberId, principal, role] of [
          ["plans-rhea", { _tag: "person", personId: owner.personId }, "owner"],
          ["plans-zoya", { _tag: "person", personId: AvalonPersonId.make("zoya") }, "member"],
          ["plans-chief", { _tag: "agent", agentId: chief }, "member"],
        ] as const)
          yield* repo.addMember({
            orgId,
            chatId: group,
            memberId: AvalonMemberId.make(memberId),
            principal,
            role,
            joinedAt: at,
            leftAt: null,
            mutedUntil: null,
          });
        // The owner asked for it in the group; it was held on her card and her Confirm ran it.
        yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url,
            url_host, auth, reach, state, created_at, updated_at)
          VALUES (${orgId}, 'conn-posthog', 'posthog', 'PostHog', 'remote',
            'https://mcp.posthog.example/mcp', 'mcp.posthog.example', 'key', 'closed', 'active', 0, 0)`;
        yield* sql`INSERT INTO avalon_asks (org_id, ask_id, serial, agent_id, asker_chat_id, person_id,
            recipient, chat_id, widget_id, request_key, about_json, question, due_at, expires_at,
            asked_at, agent_name, person_name, chat_name, buttons_json, protected, ending, ended_at)
          VALUES (${orgId}, 'ASK-HELD', 1, ${chief}, ${group}, ${owner.personId}, 'owner_level',
            ${ownerChat}, 'held-card', '["host","plans","held","key"]', '[]', 'Run list_orders?',
            1, 2, 0, 'Chief of staff', 'Rhea', 'Rhea', '[]', 0, 'answered', 0)`;
        const RESULT = "Invented-held-orders-zq";
        yield* sql`INSERT INTO avalon_connection_asks (org_id, ask_id, connection_id, tool_name,
            pin_digest, payload_json, agent_id, wakeup_id, chat_id, widget_id, state, result_json,
            proposed_at, decided_at, done_at, decided_by, shared_held)
          VALUES (${orgId}, 'held-call', 'conn-posthog', 'list_orders', 'pin', '{}', ${chief},
            'asked-wake', ${group}, 'held-card', 'sent', ${JSON.stringify({ quoted: RESULT })},
            0, 0, 0, ${owner.personId}, 1)`;
        // A co-owner's own chat, made for the answer as `AvalonAsks` makes it: just her and the agent.
        const confirmerId =
          confirmer === "owner" ? owner.personId : AvalonPersonId.make("invented-coowner");
        let confirmerChat = ownerChat;
        if (confirmer === "co-owner") {
          yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
              access, time_zone)
            VALUES (${confirmerId}, ${orgId}, 'coowner', 'Invented Coowner', ${at}, 'co_owner', 'UTC')`;
          confirmerChat = AvalonChatId.make("coowner-own");
          yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
            VALUES (${confirmerChat}, ${orgId}, 'direct', ${`${confirmerId}:${chief}`}, 0, ${at})`;
          for (const [memberId, principal] of [
            ["coowner-own-person", { _tag: "person", personId: confirmerId }],
            ["coowner-own-agent", { _tag: "agent", agentId: chief }],
          ] as const)
            yield* repo.addMember({
              orgId,
              chatId: confirmerChat,
              memberId: AvalonMemberId.make(memberId),
              principal,
              role: "member",
              joinedAt: at,
              leftAt: null,
              mutedUntil: null,
            });
          yield* sql`UPDATE avalon_connection_asks SET decided_by = ${confirmerId}
            WHERE ask_id = 'held-call'`;
        }
        // The turn its answer wakes, in the confirmer's own chat.
        yield* startAgentWakeup({
          orgId,
          agentId: chief,
          threadId,
          event: (base) => ({
            ...base,
            _tag: "deferral.due",
            provenance: { _tag: "system" },
            chatId: confirmerChat,
            subject: { type: "ask", askId: "ASK-HELD", ending: "answered" },
            lateByMs: 0,
          }),
        });
        const posted = yield* call("avalon_chat_post", {
          chatId: group,
          body: `The orders: ${RESULT}`,
          intent: "evidence",
        });
        assert.isFalse(posted.ok, posted.text);
        const refusal = (JSON.parse(posted.text) as { readonly message?: string }).message;
        assert.include([PRIVATE_DESTINATION, PRIVATE_UNOPENED], refusal);
        assert.isEmpty(
          yield* sql`SELECT 1 FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${group}
            AND body LIKE ${`%${RESULT}%`}`,
        );
      }).pipe(Effect.provide(layer)),
    ),
);

it.effect(
  "through the agent's tools, a teammate holding a company mailbox proposes a mail rule in her own chat, and no turn with someone who doesn't can",
  () =>
    Effect.andThen(
      TestClock.setTime(Date.UTC(2026, 10, 16, 6)),
      Effect.gen(function* () {
        const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
        const identity = Context.get(services, AvalonIdentity);
        const chats = Context.get(services, AvalonChatService);
        const repo = Context.get(services, AvalonChatRepository);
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
        for (const [id, name] of [
          ["jo", "Jo Lindqvist"],
          ["dev", "Dev Kulkarni"],
        ] as const)
          yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
              access, time_zone)
            VALUES (${id}, ${orgId}, ${id}, ${name}, ${at}, 'member', 'UTC')`;
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES (${chief}, ${orgId}, 'Chief of staff', 'lead', ${owner.personId}, ${at})`;
        yield* identity.registerAgentThread({ orgId, agentId: chief, threadId });
        const ownerChat = (yield* chats.createDirect(owner, { orgId, agentId: chief })).chatId;
        yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, thread_id, models_json,
            worker_projects_json, owner_chat_id, domain)
          VALUES (${chief}, ${orgId}, 'Chief of staff', 0, ${threadId}, '{}', '[]', ${ownerChat},
            'chief-of-staff')`;
        const person = (id: string) =>
          ({ _tag: "person", orgId, personId: AvalonPersonId.make(id) }) as const;
        const [jo, dev] = [person("jo"), person("dev")];
        const group = AvalonChatId.make("plans");
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
          VALUES (${group}, ${orgId}, 'team_group', 'Plans', 0, ${at})`;
        for (const [memberId, principal] of [
          ["plans-jo", { _tag: "person", personId: jo.personId }],
          ["plans-dev", { _tag: "person", personId: dev.personId }],
          ["plans-chief", { _tag: "agent", agentId: chief }],
        ] as const)
          yield* repo.addMember({
            orgId,
            chatId: group,
            memberId: AvalonMemberId.make(memberId),
            principal,
            role: "member",
            joinedAt: at,
            leftAt: null,
            mutedUntil: null,
          });
        // The company's Orders mailbox, handed to Jo alone.
        yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind,
            url_host, auth, reach, state, created_at, updated_at, person_id)
          VALUES (${orgId}, 'conn-orders', ${MAIL_PRESETS[0]!}, 'Orders', 'builtin',
            'mail.example', 'oauth', 'closed', 'active', 0, 0, NULL)`;
        yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
          VALUES (${orgId}, ${jo.personId}, 'mailbox', 'conn-orders', ${owner.personId}, 0)`;
        let said = 0;
        const asks = Effect.fn("test.asksForRule")(function* (
          who: typeof jo,
          chatId: AvalonChatId,
        ) {
          said += 1;
          const message = yield* chats.send(who, {
            chatId,
            body: "When Acme mails, file it under Acme.",
            clientMessageId: `rule-${said}`,
          });
          const sourceEventId = `event:${yield* startAgentWakeup({ orgId, agentId: chief, threadId, message })}`;
          return yield* call("mail_rule", {
            sourceEventId,
            connectionId: "Orders",
            match: {
              from: [{ domain: "acme.example" }],
              subjectHas: [],
              withFile: null,
              classes: null,
            },
            what: "File it under Acme.",
          });
        });
        const cards = () =>
          sql<{ widgetId: string; chatId: string; revision: number }>`SELECT
              widget_id AS "widgetId", chat_id AS "chatId", revision
            FROM avalon_widgets WHERE org_id = ${orgId} AND type = 'mail_rule'`;

        const joChat = (yield* chats.createDirect(jo, { orgId, agentId: chief })).chatId;
        const proposed = yield* asks(jo, joChat);
        assert.isTrue(proposed.ok, proposed.text);
        const [card, ...more] = yield* cards();
        assert.isEmpty(more);
        assert.strictEqual(card?.chatId, joChat);
        yield* chats.act(jo, {
          widgetId: AvalonWidgetId.make(card!.widgetId),
          revision: card!.revision,
          actionId: "turn_on",
          clientActionId: "jo-turn-on",
        });
        assert.deepStrictEqual(
          yield* sql`SELECT said_by AS "saidBy", chat_id AS "chatId", state FROM avalon_mail_rules
            WHERE org_id = ${orgId}`,
          [{ saidBy: jo.personId, chatId: joChat, state: "on" }],
        );

        // Dev doesn't read Orders, alone or behind a group turn Jo asks in: refused, no card.
        const devChat = (yield* chats.createDirect(dev, { orgId, agentId: chief })).chatId;
        for (const [who, chatId] of [
          [dev, devChat],
          [jo, group],
        ] as const) {
          const refused = yield* asks(who, chatId);
          assert.isFalse(refused.ok, `${who.personId} in ${chatId}: ${refused.text}`);
        }
        assert.deepStrictEqual(
          (yield* cards()).map((one) => one.chatId),
          [joChat],
        );
      }).pipe(Effect.provide(layer)),
    ),
);
