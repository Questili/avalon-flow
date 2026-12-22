import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { kinSecretsTest } from "../lead/layer.testkit.ts";
import { assert, it } from "@effect/vitest";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  EnvironmentId,
  KinAgentId,
  KinChatId,
  type KinChoiceOutcome,
  KinMemberId,
  KinPersonId,
  KinWidgetId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { type McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { KinChatRepository } from "../chat/KinChatRepository.ts";
import { KinChatService } from "../chat/KinChatService.ts";
import { KinConnections, NOT_CHECKED } from "../connections/ConnectionsService.ts";
import { KinDevFakes } from "../connections/DevFakes.ts";
import { kinDevFakes } from "../connections/DevFakeVendors.ts";
import { fileStore, makeFakeMail } from "../connections/FakeMail.ts";
import * as ServerConfig from "../../config.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import { authorityLayer, startAgentWakeup } from "../chat/WakeupAuthority.testkit.ts";
import { withoutBackgroundLoops } from "../backgroundLoops.ts";
import * as Kin from "../layer.ts";
import * as KinToolGate from "../mcp/KinToolGate.ts";
import * as Handoff from "../lead/Handoff.ts";
import * as KinEventQueue from "../lead/KinEventQueue.ts";
import { KinStop } from "../lead/KinStop.ts";
import { KinMemoryChanges } from "../memory/MemoryChanges.ts";
import { LeadMemory } from "../lead/LeadMemory.ts";
import { handlers as leadHandlers } from "../lead/mcp/handlers.ts";
import { KinLeadToolkit } from "../lead/mcp/tools.ts";
import { KinRecords } from "../work/KinRecords.ts";
import { handlers as documentHandlers, KinDocumentToolkit } from "../gendocs/mcp.ts";

const providerInstanceId = ProviderInstanceId.make("codex");
const at = "2026-10-01T00:00:00.000Z";
const MON = Date.UTC(2026, 10, 16, 6);
const scopeOf = (agent: string): McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment"),
  requestNamespace: agent,
  issuedAt: 0,
  capabilities: new Set(),
  client: undefined,
  thread: {
    threadId: ThreadId.make(`${agent}-thread`),
    providerSessionId: agent,
    providerInstanceId,
  },
});

const kinServices = Layer.unwrap(
  Effect.gen(function* () {
    const services = Option.getOrThrow((yield* Kin.KinServer).services);
    return Layer.mergeAll(Handoff.layer, Layer.mock(LeadMemory)({})).pipe(
      Layer.provideMerge(Layer.succeedContext(services)),
    );
  }),
);
const HELLO = "hello@ambermill.example";
/** As a dev server runs: its mail goes to the fake mailbox, where `HELLO` is connected at start. */
const devMail = Layer.mergeAll(
  Layer.effect(
    ServerConfig.ServerConfig,
    Effect.map(ServerConfig.ServerConfig, (config) => ({
      ...config,
      devUrl: new URL("http://localhost:5733"),
    })),
  ),
  ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_ENABLED: true })),
  Layer.succeed(KinDevFakes, kinDevFakes({ mail: `microsoft:${HELLO}` })),
).pipe(Layer.provide(kinSecretsTest));
const layerOver = (dev: boolean) =>
  Layer.mergeAll(
    McpHttpServer.toolkitRegistration(KinLeadToolkit, leadHandlers),
    McpHttpServer.toolkitRegistration(KinDocumentToolkit, documentHandlers),
    KinToolGate.layer,
  ).pipe(
    Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
    Layer.provideMerge(kinServices),
    Layer.provideMerge(
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: (id) => Effect.succeed({ ...liveThreadShell(id), providerInstanceId }),
      }),
    ),
    Layer.provideMerge(
      Kin.layer.pipe(
        Layer.provide(
          dev
            ? devMail
            : Layer.merge(
                kinSecretsTest,
                ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_ENABLED: true })),
              ),
        ),
        Layer.provideMerge(environment),
      ),
    ),
    Layer.provideMerge(authorityLayer),
    Layer.provideMerge(kinSecretsTest),
    Layer.provide(withoutBackgroundLoops),
  );
const layer = layerOver(false);

/**
 * Ambermill (invented): Rhea owns it, Meera co-owns it, Dev is a teammate let in by invite. The
 * Chief of staff and Finance each have a chat with Rhea; Work holds a few of Rhea's tasks.
 */
const ambermill = Effect.gen(function* () {
  const services = Option.getOrThrow((yield* Kin.KinServer).services);
  const identity = Context.get(services, KinIdentity);
  const chats = Context.get(services, KinChatService);
  const records = Context.get(services, KinRecords);
  const repo = Context.get(services, KinChatRepository);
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
  // The company's clock, which its days, quiet hours and away dates follow, on any host.
  yield* sql`INSERT INTO kin_trigger_settings VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00', '02:00',
      0, 1, '09:00', '{}') ON CONFLICT (org_id) DO UPDATE SET time_zone = 'Asia/Kolkata'`;
  yield* sql`UPDATE kin_people SET display_name = 'Rhea Rao' WHERE person_id = ${owner.personId}`;
  for (const [id, name, access] of [
    ["meera", "Meera Shah", "co_owner"],
    ["dev", "Dev Malhotra", "member"],
  ] as const)
    yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES (${id}, ${orgId}, ${id}, ${name}, ${at}, ${access})`;
  yield* sql`INSERT INTO kin_session_bindings (session_id, org_id, person_id, bound_at)
    VALUES ('dev-session', ${orgId}, 'dev', 0)`;
  const chatOf = new Map<string, KinChatId>();
  for (const [id, name, domain] of [
    ["chief", "Chief of staff", "chief-of-staff"],
    ["finance", "Finance", "finance"],
  ] as const) {
    const agentId = KinAgentId.make(id);
    yield* sql`INSERT INTO kin_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES (${agentId}, ${orgId}, ${name}, 'lead', ${owner.personId}, ${at})`;
    yield* identity.registerAgentThread({
      orgId,
      agentId,
      threadId: ThreadId.make(`${id}-thread`),
    });
    const chatId = (yield* chats.createDirect(owner, { orgId, agentId })).chatId;
    chatOf.set(id, chatId);
    yield* sql`INSERT INTO kin_leads (agent_id, org_id, name, level_since, thread_id, models_json,
        worker_projects_json, owner_chat_id, domain)
      VALUES (${agentId}, ${orgId}, ${name}, 0, ${`${id}-thread`}, '{}', '[]', ${chatId}, ${domain})`;
  }
  const person = (id: string) => ({
    _tag: "person" as const,
    orgId,
    personId: KinPersonId.make(id),
  });
  const task = Effect.fn("test.task")(function* (title: string, holder = owner.personId) {
    const made = yield* records.create(
      orgId,
      {
        actor: { _tag: "person", personId: owner.personId },
        via: "owner",
        askedBy: owner.personId,
      },
      {
        title,
        owner: { _tag: "person", personId: holder },
        originKey: title,
        team: true,
      },
    );
    return made.row;
  });
  /** A turn of `agent`'s, woken on `who`'s message in `chatId`. */
  const turn = Effect.fn("test.turn")(function* (
    agent: string,
    chatId: KinChatId,
    body: string,
    who: { readonly _tag: "person"; readonly personId: KinPersonId } = owner,
  ) {
    const message = yield* chats.send({ ...who, orgId }, { chatId, body, clientMessageId: body });
    return yield* startAgentWakeup({
      orgId,
      agentId: KinAgentId.make(agent),
      threadId: ThreadId.make(`${agent}-thread`),
      message,
    });
  });
  const widget = (widgetId: unknown) =>
    repo
      .getWidget({ orgId, widgetId: KinWidgetId.make(widgetId as string) })
      .pipe(Effect.map(Option.getOrThrow));
  const tap = (
    who: { readonly _tag: "person"; readonly personId: KinPersonId },
    widgetId: unknown,
    option: string,
    clientActionId: string,
  ) =>
    widget(widgetId).pipe(
      Effect.flatMap((card) =>
        chats.act(
          { ...who, orgId },
          {
            widgetId: card.widgetId,
            revision: card.revision,
            actionId: "choose",
            value: option,
            clientActionId,
          },
        ),
      ),
    );
  const stateOf = (key: string) =>
    records.get(orgId, key).pipe(Effect.map((row) => ({ state: row!.state, rev: row!.rev })));
  return {
    sql,
    chats,
    repo,
    records,
    owner,
    orgId,
    services,
    chatOf: (id: string) => chatOf.get(id)!,
    person,
    task,
    turn,
    widget,
    tap,
    stateOf,
    settleDeps: {
      chat: chats,
      queue: Context.get(services, KinEventQueue.KinEventQueue),
      records,
    },
  };
});

type CardState = {
  readonly detail: string | null;
  readonly options: ReadonlyArray<{
    readonly optionId: string;
    readonly label: string;
    readonly kind?: string;
    readonly action?: { readonly line: string };
  }>;
  readonly answer: unknown;
  readonly outcome?: KinChoiceOutcome;
};
const card = (widget: { readonly state: unknown }) => widget.state as CardState;

it.effect("quiet run cards keep going or let only an asker or owner stop that wake-up", () =>
  Effect.andThen(
    TestClock.setTime(MON),
    Effect.gen(function* () {
      const kin = yield* ambermill;
      const { orgId, sql, owner } = kin;
      const chatId = kin.chatOf("finance");
      const dev = kin.person("dev");
      const zoya = kin.person("zoya");
      const agentId = KinAgentId.make("finance");
      const threadId = ThreadId.make("finance-thread");
      yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES (${zoya.personId}, ${orgId}, 'zoya', 'Zoya', ${at}, 'member')`;
      for (const person of [dev, zoya])
        yield* kin.repo.addMember({
          orgId,
          chatId,
          memberId: KinMemberId.make(`${person.personId}-in-finance`),
          principal: { _tag: "person", personId: person.personId },
          role: "member",
          joinedAt: at,
          leftAt: null,
          mutedUntil: null,
        });
      const stop = Context.get(kin.services, KinStop);
      const queue = Context.get(kin.services, KinEventQueue.KinEventQueue);
      const interrupted = yield* Deferred.make<void>();
      const ownerInterrupted = yield* Deferred.make<void>();
      yield* stop.attach({
        pause: () => Effect.void,
        resume: () => Effect.void,
        interrupt: (orgId, wakeupId, personId) =>
          queue
            .finish({ orgId, wakeupId, status: "interrupted" })
            .pipe(
              Effect.orDie,
              Effect.andThen(
                Deferred.succeed(
                  personId === owner.personId ? ownerInterrupted : interrupted,
                  undefined,
                ),
              ),
              Effect.as("requested" as const),
            ),
      });
      const wakeup = yield* kin.turn("finance", chatId, "An invented request", dev);
      const post = Effect.fn("test.quietCard")(function* (wakeupId: string, ask: 1 | 2) {
        const widget = yield* kin.chats.ask(
          {
            _tag: "agent",
            hostPosted: true,
            orgId,
            agentId,
            ownerPersonId: owner.personId,
            threadId,
          },
          {
            chatId,
            clientMessageId: `kin-quiet-run:${wakeupId}:${ask}`,
            question:
              "Still working on this: no sign of progress for 15 minutes. Keep going or stop?",
            options: [{ label: "Keep going" }, { label: "Stop" }],
            untilAnswered: true,
            forChat: true,
          },
        );
        for (const [option, kind] of [
          ["option-1", "quiet_keep"],
          ["option-2", "quiet_stop"],
        ]) {
          const plan = JSON.stringify({ kind, wakeupId, agentId, askers: [dev.personId], ask });
          yield* sql`INSERT INTO kin_card_plans (org_id, widget_id, option_id, chat_id, plan_json, created_at)
          VALUES (${orgId}, ${widget.widgetId}, ${option}, ${chatId}, ${plan}, ${MON})`;
        }
        return widget.widgetId;
      });
      const readStatus = (id: string) =>
        sql`SELECT status FROM kin_wakeups WHERE org_id = ${orgId} AND wakeup_id = ${id}`;
      const keep = yield* post(wakeup, 1);
      const kept = yield* kin.tap(dev, keep, "option-1", "keep");
      assert.include(JSON.parse(kept.body), { handled: true });
      assert.strictEqual(card(yield* kin.widget(keep)).outcome?.title, "Kept going");
      assert.deepStrictEqual(yield* readStatus(wakeup), [{ status: "running" }]);

      const decision = yield* post(wakeup, 2);
      const denied = yield* kin.tap(zoya, decision, "option-2", "wrong-person").pipe(Effect.flip);
      assert.include(denied, {
        reason: "not_allowed",
        message: "Only the person it was asked of can answer this question.",
      });
      assert.isNull((yield* kin.widget(decision)).closedAt);
      assert.deepStrictEqual(yield* readStatus(wakeup), [{ status: "running" }]);
      yield* kin.tap(dev, decision, "option-2", "asker-stop");
      yield* Deferred.await(interrupted);
      assert.strictEqual(card(yield* kin.widget(decision)).outcome?.title, "Stopped");
      assert.deepStrictEqual(yield* readStatus(wakeup), [{ status: "interrupted" }]);

      const memory = Context.get(kin.services, KinMemoryChanges);
      const decisions: Array<string> = [];
      yield* memory.attachWriter({
        undo: () => Effect.die("unused"),
        relabel: () => Effect.die("unused"),
        retire: () => Effect.die("unused"),
        restore: () => Effect.die("unused"),
        items: () => Effect.succeed([]),
        recordDecision: (_org, item) =>
          Effect.sync(() => {
            decisions.push(item.link);
            return { recorded: true };
          }),
      });
      const ownerWakeup = yield* kin.turn("finance", chatId, "Another invented request", dev);
      const ownerKeep = yield* post(ownerWakeup, 1);
      yield* kin.tap(owner, ownerKeep, "option-1", "owner-keep");
      assert.strictEqual(card(yield* kin.widget(ownerKeep)).outcome?.title, "Kept going");
      assert.deepStrictEqual(yield* readStatus(ownerWakeup), [{ status: "running" }]);
      const ownerStop = yield* post(ownerWakeup, 2);
      yield* kin.tap(owner, ownerStop, "option-2", "owner-stop");
      yield* Deferred.await(ownerInterrupted);
      assert.strictEqual(card(yield* kin.widget(ownerStop)).outcome?.title, "Stopped");
      assert.deepStrictEqual(yield* readStatus(ownerWakeup), [{ status: "interrupted" }]);
      assert.deepStrictEqual(decisions, []);

      const finished = yield* kin.turn("finance", chatId, "A second invented request", dev);
      const stale = yield* post(finished, 1);
      yield* queue.finish({ orgId, wakeupId: finished, status: "completed" });
      yield* kin.tap(dev, stale, "option-2", "stale-stop");
      assert.strictEqual(card(yield* kin.widget(stale)).outcome?.title, "Already finished");
      assert.deepStrictEqual(yield* readStatus(finished), [{ status: "completed" }]);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  ),
);

// The stalled-run card's Stop follows the one stopping rule; Keep going stops nothing.
it.effect(
  "in a group the stalled-run card's Stop is only for the owner, a co-owner, or the creator alone",
  () =>
    Effect.andThen(
      TestClock.setTime(MON),
      Effect.gen(function* () {
        const kin = yield* ambermill;
        const { orgId, sql, owner } = kin;
        const chatId = kin.chatOf("finance");
        const dev = kin.person("dev");
        const zoya = kin.person("zoya");
        const agentId = KinAgentId.make("finance");
        yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES (${zoya.personId}, ${orgId}, 'zoya', 'Zoya', ${at}, 'member')`;
        for (const person of [dev, zoya])
          yield* kin.repo.addMember({
            orgId,
            chatId,
            memberId: KinMemberId.make(`${person.personId}-in-finance`),
            principal: { _tag: "person", personId: person.personId },
            role: "member",
            joinedAt: at,
            leftAt: null,
            mutedUntil: null,
          });
        // The owner made this group; Dev and Zoya are members.
        yield* sql`UPDATE kin_chats SET kind = 'team_group', direct_key = NULL
        WHERE org_id = ${orgId} AND chat_id = ${chatId}`;
        const stop = Context.get(kin.services, KinStop);
        const queue = Context.get(kin.services, KinEventQueue.KinEventQueue);
        const stopped: Array<string> = [];
        yield* stop.attach({
          pause: () => Effect.void,
          resume: () => Effect.void,
          interrupt: (orgId, wakeupId) =>
            queue
              .finish({ orgId, wakeupId, status: "interrupted" })
              .pipe(
                Effect.orDie,
                Effect.andThen(Effect.sync(() => stopped.push(wakeupId))),
                Effect.as("requested" as const),
              ),
        });
        const post = Effect.fn("test.quietCard")(function* (
          wakeupId: string,
          ask: 1 | 2,
          askers: ReadonlyArray<string> = [dev.personId],
        ) {
          const widget = yield* kin.chats.ask(
            {
              _tag: "agent",
              hostPosted: true,
              orgId,
              agentId,
              ownerPersonId: owner.personId,
              threadId: ThreadId.make("finance-thread"),
            },
            {
              chatId,
              clientMessageId: `kin-quiet-run:${wakeupId}:${ask}`,
              question:
                "Still working on this: no sign of progress for 15 minutes. Keep going or stop?",
              options: [{ label: "Keep going" }, { label: "Stop" }],
              untilAnswered: true,
              forChat: true,
            },
          );
          for (const [option, kind] of [
            ["option-1", "quiet_keep"],
            ["option-2", "quiet_stop"],
          ]) {
            const plan = JSON.stringify({ kind, wakeupId, agentId, askers, ask });
            yield* sql`INSERT INTO kin_card_plans (org_id, widget_id, option_id, chat_id, plan_json, created_at)
          VALUES (${orgId}, ${widget.widgetId}, ${option}, ${chatId}, ${plan}, ${MON})`;
          }
          return widget.widgetId;
        });
        const readStatus = (id: string) =>
          sql`SELECT status FROM kin_wakeups WHERE org_id = ${orgId} AND wakeup_id = ${id}`;
        const stopsAs = Effect.fn("test.stopsAs")(function* (
          who: typeof dev,
          tag: string,
          starter: typeof dev = dev,
        ) {
          const wakeup = yield* kin.turn("finance", chatId, `Invented request ${tag}`, starter);
          const ask = yield* post(wakeup, 1, [starter.personId]);
          yield* kin.tap(who, ask, "option-2", `stop-${tag}`);
          assert.strictEqual(card(yield* kin.widget(ask)).outcome?.title, "Stopped");
          assert.deepStrictEqual(yield* readStatus(wakeup), [{ status: "interrupted" }]);
        });

        // Any active group member can tap Keep going or Stop on a quiet-run card, even when the owner is in the group.
        const wakeup = yield* kin.turn("finance", chatId, "An invented request", dev);
        const ask = yield* post(wakeup, 1);
        yield* kin.tap(zoya, ask, "option-1", "member-keep");
        assert.strictEqual(card(yield* kin.widget(ask)).outcome?.title, "Kept going");
        yield* queue.finish({ orgId, wakeupId: wakeup, status: "completed" });

        // Regular members (both asker and non-asker) and owners/co-owners can stop.
        yield* stopsAs(dev, "member-asker");
        yield* stopsAs(zoya, "member-non-asker", dev);
        yield* stopsAs(owner, "owner");
        yield* sql`UPDATE kin_people SET access = 'co_owner' WHERE person_id = ${zoya.personId}`;
        yield* stopsAs(zoya, "co-owner");
        yield* sql`UPDATE kin_people SET access = 'member' WHERE person_id = ${zoya.personId}`;

        // A member who left the group gets not_found and stops nothing.
        const afterLeave = yield* kin.turn("finance", chatId, "After leave request", dev);
        const askAfter = yield* post(afterLeave, 1);
        yield* sql`UPDATE kin_chat_members SET left_at = ${at}
        WHERE org_id = ${orgId} AND chat_id = ${chatId} AND person_id = ${zoya.personId}`;
        assert.include(yield* kin.tap(zoya, askAfter, "option-2", "left-stop").pipe(Effect.flip), {
          reason: "not_found",
        });
        assert.isNull((yield* kin.widget(askAfter)).closedAt);
        assert.deepStrictEqual(yield* readStatus(afterLeave), [{ status: "running" }]);
        yield* queue.finish({ orgId, wakeupId: afterLeave, status: "completed" });
      }).pipe(Effect.scoped, Effect.provide(layer)),
    ),
);

// The production layer attaches both of a choice card's callbacks to `act`: a Confirm refused for
// its sent-mail tick redraws that card once with the warning, and only that refusal does.
it.effect("a Confirm refused for its sent-mail tick redraws that card once, with the tick", () =>
  Effect.andThen(
    TestClock.setTime(MON),
    Effect.gen(function* () {
      const kin = yield* ambermill;
      const { owner, orgId, sql, chats } = kin;
      const connections = Context.get(kin.services, KinConnections);
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const fake = makeFakeMail(fileStore(`${stateDir}/kin-fake-mail.json`));
      yield* kin.turn("chief", kin.chatOf("chief"), "Send Ravi the invoice, and Zoya the plan");
      const draft = (to: string, subject: string) =>
        Effect.gen(function* () {
          yield* connections.call(scopeOf("chief"), {
            connection: HELLO,
            tool: "mail_send",
            arguments: { to: [to], subject, body: `${subject}, attached.` },
          });
          const [row] = yield* sql<{ askId: string; widgetId: string }>`SELECT ask_id AS "askId",
                widget_id AS "widgetId" FROM kin_connection_asks ORDER BY rowid DESC LIMIT 1`;
          return row!;
        });
      const first = yield* draft("ravi@lumen.example", "Invoice");
      const retry = yield* draft("ravi@lumen.example", "Invoice again");
      const other = yield* draft("zoya@lumen.example", "Plan");
      // The first try ended with no clear answer after the retry's card was drawn: it shows no
      // warning, as a card drawn while that try was sending does.
      yield* sql`UPDATE kin_connection_asks SET state = 'failed', done_at = ${MON},
            result_json = '{"mayHaveGone":true}' WHERE ask_id = ${first.askId}`;
      yield* sql`UPDATE kin_connection_asks SET result_json = ${JSON.stringify({ after: first.askId })}
            WHERE ask_id = ${retry.askId}`;
      const gone = {
        tryId: first.askId,
        at: DateTime.formatIso(DateTime.makeUnsafe(MON)),
        subject: "Invoice",
        to: ["ravi@lumen.example"],
      };
      // A company mailbox's card is an ask: its Send runs a sealed plan, so it has no yes.
      const confirmOf = (widget: { readonly state: unknown }) =>
        card(widget).options.find((option) => option.label === "Send")!.optionId;
      const press = (
        who: { readonly _tag: "person"; readonly personId: KinPersonId },
        widgetId: string,
        clientActionId: string,
        checkedSent?: typeof gone,
        revision?: number,
      ) =>
        kin.widget(widgetId).pipe(
          Effect.flatMap((shown) =>
            chats.act(
              { ...who, orgId },
              {
                widgetId: shown.widgetId,
                revision: revision ?? shown.revision,
                actionId: "choose",
                value: confirmOf(shown),
                clientActionId,
                ...(checkedSent === undefined ? {} : { checkedSent }),
              },
            ),
          ),
        );
      const shown = (widgetId: string) =>
        kin.widget(widgetId).pipe(
          Effect.map((one) => ({
            revision: one.revision,
            mayHaveGone: (one.state as { send?: { mayHaveGone?: unknown } }).send?.mayHaveGone,
          })),
        );
      const askState = (askId: string) =>
        sql<{
          state: string;
        }>`SELECT state FROM kin_connection_asks WHERE ask_id = ${askId}`.pipe(
          Effect.map(([one]) => one!.state),
        );
      const before = yield* shown(retry.widgetId);
      const untouched = yield* shown(other.widgetId);
      assert.isUndefined(before.mayHaveGone);

      // A non-member's press and a press on an outdated revision redraw nothing.
      yield* press(kin.person("dev"), retry.widgetId, "dev-press").pipe(Effect.flip);
      yield* press(owner, retry.widgetId, "stale-press", undefined, before.revision + 5).pipe(
        Effect.flip,
      );
      assert.deepStrictEqual(yield* shown(retry.widgetId), before);

      // Unticked: refused, sends nothing, and the card is redrawn once with the warning.
      assert.deepInclude(yield* press(owner, retry.widgetId, "press-1").pipe(Effect.flip), {
        reason: "conflict",
        message: NOT_CHECKED,
      });
      const warned = yield* shown(retry.widgetId);
      assert.deepStrictEqual(warned, { revision: before.revision + 1, mayHaveGone: gone });
      assert.strictEqual(yield* askState(retry.askId), "open");
      assert.lengthOf(fake.sent(), 0);
      assert.deepStrictEqual(yield* shown(other.widgetId), untouched);
      // Unticked again at the new revision: refused, and no second redraw.
      assert.deepInclude(yield* press(owner, retry.widgetId, "press-2").pipe(Effect.flip), {
        message: NOT_CHECKED,
      });
      assert.deepStrictEqual(yield* shown(retry.widgetId), warned);
      // Ticked for that try: the Confirm counts, and its one send is on its way.
      yield* press(owner, retry.widgetId, "press-3", gone);
      assert.strictEqual(yield* askState(retry.askId), "sending");
      assert.lengthOf(fake.sent(), 0);
      assert.deepStrictEqual(yield* shown(other.widgetId), untouched);
    }).pipe(Effect.provide(layerOver(true))),
  ),
);
