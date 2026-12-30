import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { assert, describe, it } from "@effect/vitest";
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import {
  AvalonAgentId,
  type AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import { AVALON_HOST_TROUBLE_CARD, AvalonHostTroubleCard } from "@t3tools/contracts/avalonHostCare";
import { AvalonEventId, type AvalonAgentPage } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AuthSessionId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ServerProvider } from "@t3tools/contracts/server";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { ServerConfig } from "../../config.ts";
import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import * as ChatService from "../chat/AvalonChatService.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import * as HostCare from "../host/AvalonHostCare.ts";
import * as Memory from "../memory/Memory.ts";
import * as RefreshHub from "../chat/AvalonRefreshHub.ts";
import * as ArrivalStore from "../arrivals/ArrivalStore.ts";
import * as AvalonLevels from "./AvalonLevels.ts";
import * as Provision from "./AvalonLeadProvision.ts";
import { askAgentCard } from "./characterCard.ts";
import { ownerLevelAgentPage, ownerLevelSetCharacter, ownerLevelUndoChange } from "./agentPage.ts";
import { createDoc, updateDoc } from "../docs/store.ts";
import { seedCharacters } from "./characters.ts";
import { seedPlaybooks } from "../work/playbookSeeds.ts";
import { AvalonLevelGate, layer as levelGateLayer } from "./LevelGate.ts";
import * as AvalonEventQueue from "./AvalonEventQueue.ts";
import * as Presence from "../reply/AvalonPresence.ts";

const decodeTroubleCard = Schema.decodeUnknownSync(Schema.fromJsonString(AvalonHostTroubleCard));

const layer = Provision.layer.pipe(
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(
    ServerSettings.layerTest({
      providerInstances: {
        [ProviderInstanceId.make("work")]: { driver: ProviderDriverKind.make("claudeAgent") },
        [ProviderInstanceId.make("mine")]: { driver: ProviderDriverKind.make("codex") },
      },
    }),
  ),
);
// The owner's phone, paired; `session(...)` stands for it.
const paired = Layer.effectDiscard(pairSession("phone")).pipe(Layer.provideMerge(layer));
const session = (scopes: AuthenticatedSession["scopes"]): Provision.LeadCreator => ({
  _tag: "session",
  session: {
    sessionId: AuthSessionId.make("phone"),
    subject: "phone",
    method: "bearer-access-token",
    scopes,
  },
});
const owner = session(AuthStandardClientScopes);
const project = ProjectId.make("project-a");
const input = (who: Provision.LeadCreator = owner, workerProjects = [project]) => ({
  creator: who,
  name: "Ada",
  domain: "engineering",
  charter: "",
  model: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-4-6" },
  workerProjects,
});
const counts = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql`SELECT (SELECT COUNT(*) FROM avalon_agents) AS agents,
    (SELECT COUNT(*) FROM avalon_chats) AS chats, (SELECT COUNT(*) FROM avalon_chat_members) AS members,
    (SELECT COUNT(*) FROM avalon_leads) AS leads`;
});
const seedProject = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO projection_projects (project_id, title, workspace_root, scripts_json, created_at, updated_at)
    VALUES (${project}, 'A', '/tmp/a', '[]', '2026-11-09T00:00:00.000Z', '2026-11-09T00:00:00.000Z')`;
});
const decodeProvider = Schema.decodeEffect(ServerProvider);
const isRefusal = Schema.is(Provision.AvalonLeadProvisionError);
const refusal = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => (isRefusal(error) ? error.reason : error)),
  );

describe("AvalonLeadProvision", () => {
  it.effect("creates an L0 lead with the owner's direct chat, and a re-run changes nothing", () =>
    Effect.gen(function* () {
      const now = Date.parse("2026-11-09T08:00:00.000Z");
      yield* TestClock.setTime(now);
      yield* seedProject;
      const sql = yield* SqlClient.SqlClient;
      const repo = yield* Repository.AvalonChatRepository;
      const created = yield* Provision.create(input());
      assert.strictEqual(created._tag, "created");
      const { lead } = created;
      assert.strictEqual(yield* AvalonLevels.effectiveLevel(lead), "L0");
      assert.deepStrictEqual(
        yield* sql`SELECT level_since FROM avalon_leads WHERE org_id = ${lead.orgId} AND agent_id = ${lead.agentId} ORDER BY agent_id`,
        [{ level_since: now }],
      );
      assert.deepStrictEqual(lead.workerProjects, [project]);
      const chat = Option.getOrThrow(yield* repo.getChat({ ...lead, chatId: lead.ownerChatId }));
      assert.strictEqual(chat.kind, "direct");
      const members = yield* repo.listMembers(chat);
      assert.sameDeepMembers(
        members.map(({ principal, role }) => ({ principal, role })),
        [
          { principal: { _tag: "agent", agentId: lead.agentId }, role: "member" },
          { principal: { _tag: "person", personId: lead.ownerPersonId }, role: "owner" },
        ],
      );

      assert.strictEqual(lead.createdByPersonId, lead.ownerPersonId);
      // It works at L2 in that chat from creation, as in groups its owner owns.
      assert.strictEqual(
        yield* AvalonLevels.effectiveLevel({ ...lead, chatId: lead.ownerChatId }),
        "L2",
      );

      const before = yield* counts;
      const again = yield* Provision.create(
        input({ _tag: "person", personId: lead.ownerPersonId }),
      );
      assert.deepStrictEqual(again, { _tag: "existing", lead });
      assert.deepStrictEqual(yield* counts, before);
    }).pipe(Effect.provide(paired)),
  );

  it.effect(
    "refuses anyone but the host's Avalon owner, unknown worker projects and models on a provider Avalon may not use",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at) VALUES ('org-b', 'B', '2026-11-09T00:00:00.000Z')`;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('person-b', 'org-b', 'b', 'B', '2026-11-09T00:00:00.000Z')`;
        const before = yield* counts;
        assert.strictEqual(
          yield* refusal(
            Provision.create(input({ _tag: "person", personId: AvalonPersonId.make("person-b") })),
          ),
          "not_owner",
        );
        const unpaired = yield* Provision.create(
          input(session(AuthStandardClientScopes.slice(1))),
        ).pipe(Effect.flip);
        if (!isRefusal(unpaired)) return assert.fail("Expected an owner refusal");
        assert.strictEqual(unpaired.reason, "not_owner");
        assert.notInclude(unpaired.message, "--");
        assert.include(unpaired.message, "sign in");
        assert.strictEqual(yield* refusal(Provision.create(input())), "unknown_project");
        for (const instanceId of ["cursor", "missing"]) {
          const model = { instanceId: ProviderInstanceId.make(instanceId), model: "gpt-5.5" };
          assert.strictEqual(
            yield* refusal(Provision.create({ ...input(owner, []), model })),
            "unsupported_model",
          );
        }
        assert.deepStrictEqual(yield* counts, before);
      }).pipe(Effect.provide(paired)),
  );

  it.effect.each([
    { name: "placeholder catalog", complete: false, listedModel: "default", refused: false },
    {
      name: "complete catalog without the model",
      complete: true,
      listedModel: "script-b",
      refused: true,
    },
    {
      name: "complete catalog with the model",
      complete: true,
      listedModel: "script",
      refused: false,
    },
  ])("checks agent creation against a $name", ({ complete, listedModel, refused }) =>
    Effect.gen(function* () {
      const instanceId = ProviderInstanceId.make("avalonVerifyScript");
      const driver = ProviderDriverKind.make("acpRegistry");
      const provider = yield* decodeProvider({
        instanceId,
        driver,
        enabled: true,
        installed: true,
        status: "ready",
        version: null,
        auth: { status: "unknown" },
        checkedAt: "1970-01-01T00:00:00.000Z",
        models: [{ slug: listedModel, name: listedModel, isCustom: false, capabilities: null }],
        ...(complete
          ? {
              nativeSessions: { canList: false, canLoad: true, canResume: false, canDelete: false },
            }
          : {}),
      });
      const model = { instanceId, model: "script" };
      const create = Provision.create({ ...input(owner, []), model }).pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.mock(ProviderRegistry)({ getProviders: Effect.succeed([provider]) }),
            Layer.effect(
              ServerConfig,
              Effect.map(ServerConfig, (config) => ({
                ...config,
                devUrl: new URL("http://localhost"),
              })),
            ).pipe(
              Layer.provide(
                ServerConfig.layerTest(process.cwd(), { prefix: "avalon-acp-catalog-" }),
              ),
              Layer.provide(NodeServices.layer),
            ),
            ServerSettings.layerTest({ providerInstances: { [instanceId]: { driver } } }),
          ),
        ),
      );
      if (refused) {
        assert.strictEqual(
          (yield* Effect.flip(create)).message,
          'Model "script" is not listed for provider instance "avalonVerifyScript". Open Avalon Flow Settings and use the agent model picker to see its models.',
        );
      } else {
        const result = yield* create;
        assert.strictEqual(result._tag, "created");
        assert.deepStrictEqual(result.lead.model, model);
      }
    }).pipe(Effect.provide(paired)),
  );

  it.effect("creates a second and third lead per domain, each with its own chat, owner-only", () =>
    Effect.gen(function* () {
      const repo = yield* Repository.AvalonChatRepository;
      const sql = yield* SqlClient.SqlClient;
      const tech = (yield* Provision.create(input(owner, []))).lead;
      yield* TestClock.adjust("1 minute");
      const growth = yield* Provision.create({
        ...input({ _tag: "person", personId: tech.ownerPersonId }, []),
        name: "Growth",
        domain: "growth",
        charter: "Grow signups. Own launch posts and the waitlist.",
      });
      assert.strictEqual(growth._tag, "created");
      // No model named: the org's first lead's.
      const { model: _model, ...noModel } = input(owner, []);
      yield* TestClock.adjust("1 minute");
      const finance = yield* Provision.create({
        ...noModel,
        name: "Finance",
        domain: "finance",
        charter: "Invoices and chasing what's overdue.",
      });
      assert.deepStrictEqual(finance.lead.model, tech.model);
      assert.deepStrictEqual(
        (yield* Provision.list()).map(({ name, domain, charter, level }) => ({
          name,
          domain,
          charter,
          level,
        })),
        [
          { name: "Ada", domain: "engineering", charter: "", level: "L0" },
          {
            name: "Growth",
            domain: "growth",
            charter: "Grow signups. Own launch posts and the waitlist.",
            level: "L0",
          },
          {
            name: "Finance",
            domain: "finance",
            charter: "Invoices and chasing what's overdue.",
            level: "L0",
          },
        ],
      );
      const chats = new Set([tech, growth.lead, finance.lead].map((lead) => lead.ownerChatId));
      assert.strictEqual(chats.size, 3);
      for (const lead of [growth.lead, finance.lead]) {
        const members = yield* repo.listMembers({ orgId: lead.orgId, chatId: lead.ownerChatId });
        assert.sameDeepMembers(
          members.map(({ principal }) => principal),
          [
            { _tag: "agent", agentId: lead.agentId },
            { _tag: "person", personId: tech.ownerPersonId },
          ],
        );
      }

      // Only the owner changes a charter, from the host; it reads per wake-up.
      const changed = yield* Provision.setCharter(growth.lead.agentId, {
        charter: "Grow revenue.",
      });
      assert.deepStrictEqual(changed.lead, { ...growth.lead, charter: "Grow revenue." });
      assert.strictEqual(
        yield* refusal(Provision.setCharter(AvalonAgentId.make("missing"), { charter: "" })),
        "not_found",
      );

      // A member of the org can't create one yet, though members will.
      const teammate = AvalonPersonId.make("teammate");
      yield* repo.insertPerson({
        orgId: tech.orgId,
        personId: teammate,
        handle: "teammate",
        displayName: "Teammate",
        githubLogin: null,
        createdAt: "2026-11-09T00:00:00.000Z",
      });
      const before = yield* counts;
      assert.strictEqual(
        yield* refusal(
          Provision.create({
            ...input({ _tag: "person", personId: teammate }, []),
            domain: "social",
          }),
        ),
        "not_owner",
      );
      assert.deepStrictEqual(yield* counts, before);
      assert.deepStrictEqual(
        yield* sql`SELECT COUNT(*) AS n FROM avalon_leads WHERE created_by_person_id = ${teammate} ORDER BY n`,
        [{ n: 0 }],
      );
    }).pipe(Effect.provide(paired)),
  );

  it.effect(
    "retires an agent without deleting it, keeps the owner one to talk to, and restores it",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const identity = yield* AvalonIdentity;
        const ada = (yield* Provision.create(input(owner, []))).lead;
        const by = { by: owner, orgId: ada.orgId };
        // The owner's only agent stays: there must be someone to talk to.
        assert.strictEqual(
          yield* refusal(Provision.retire({ ...by, agentId: ada.agentId })),
          "last_agent",
        );
        assert.strictEqual(yield* refusal(Provision.retireOnHost(ada.agentId)), "last_agent");
        yield* TestClock.adjust("1 minute");
        const growth = (yield* Provision.create({
          ...input(owner, []),
          name: "Growth",
          domain: "growth",
        })).lead;
        assert.strictEqual(
          yield* refusal(Provision.retire({ ...by, agentId: AvalonAgentId.make("missing") })),
          "not_found",
        );

        const at0 = "1970-01-01T00:00:00.000Z";
        // The owner wrote to it and it hadn't answered yet: retiring tells him so, once.
        const chats = yield* ChatService.AvalonChatService;
        const me = { ...identity.owner, personId: ada.ownerPersonId };
        const asked = yield* chats.send(me, {
          chatId: growth.ownerChatId,
          body: "Draft the launch post?",
          clientMessageId: "before-retire",
        });
        yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, dedupe_key, received_at, queued_at)
          VALUES ('unanswered', ${growth.orgId}, ${growth.agentId}, 'chat.message', 'P0',
            ${JSON.stringify({ chatId: growth.ownerChatId, messageId: asked.messageId })},
            'unanswered', 0, 0)`;
        const { orgId, agentId } = growth;
        yield* sql`INSERT INTO avalon_connections (org_id, connection_id, label, kind, url_host,
            auth, reach, state, created_at, updated_at)
          VALUES (${orgId}, 'arrival-mailbox', 'Invented mail', 'builtin', 'mail.example.invalid',
            'none', 'closed', 'active', 0, 0)`;
        yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id,
            noticed_at, state, agent_id, event_id)
          VALUES (${orgId}, 'arrival-1', 'arrival-mailbox', 'mail-1', 0, 'looking', ${agentId},
            'unanswered')`;
        const arrival = sql`SELECT * FROM avalon_arrivals WHERE org_id = ${orgId}
          AND arrival_id = 'arrival-1'`;
        const arrivalBefore = yield* arrival;
        const care = yield* HostCare.AvalonHostCare;
        yield* sql`UPDATE avalon_events SET not_before = 120000 WHERE org_id = ${orgId}
          AND event_id = 'unanswered'`;
        yield* sql`INSERT INTO avalon_events
            (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, not_before)
          VALUES ('growth-spent', ${orgId}, ${agentId}, 'routine', 'P1', '{}', 0, 0, 'failed', 120000),
            ('ada-held', ${orgId}, ${ada.agentId}, 'routine', 'P1', '{}', 0, 0, 'queued', 120000)`;
        for (const [cause, troubleAgent, event] of [
          ["signin", agentId, "unanswered"],
          ["signin", ada.agentId, "ada-held"],
          ["model", agentId, "growth-spent"],
        ] as const) {
          yield* care.failed({
            orgId,
            agentId: troubleAgent,
            cause,
            eventIds: [AvalonEventId.make(event)],
          });
        }
        const troubleCards = sql<{ state: string; closed: string | null }>`SELECT
            state_json AS state, closed_at AS closed FROM avalon_widgets
          WHERE org_id = ${orgId} AND type = ${AVALON_HOST_TROUBLE_CARD} ORDER BY widget_id`.pipe(
          Effect.map((rows) =>
            rows.map((row) => ({
              ...decodeTroubleCard(row.state),
              open: row.closed === null,
            })),
          ),
        );
        assert.deepStrictEqual(
          (yield* troubleCards).map((card) => [card.cause, card.open]),
          [
            ["model", true],
            ["signin", true],
          ],
        );
        const retired = yield* Provision.retire({ ...by, agentId });
        assert.strictEqual(retired._tag, "retired");
        assert.deepStrictEqual(yield* arrival, arrivalBefore);
        assert.deepStrictEqual(
          yield* ArrivalStore.known(orgId, "arrival-mailbox", ["mail-1"]),
          new Set(["mail-1"]),
        );
        assert.deepStrictEqual(yield* ArrivalStore.parkedDue(orgId, "arrival-mailbox", 60000), []);
        assert.deepStrictEqual(
          yield* sql`SELECT state FROM avalon_events WHERE org_id = ${orgId} AND agent_id = ${agentId}
            ORDER BY event_id`,
          [{ state: "expired" }, { state: "expired" }],
        );
        const afterRetirement = yield* care.status(orgId);
        assert.strictEqual(afterRetirement.agents.held, 1);
        assert.deepStrictEqual(
          afterRetirement.agents.troubles.map(({ card }) => [card.cause, card.count]),
          [["signin", 1]],
        );
        assert.deepStrictEqual(
          (yield* troubleCards).map((card) => [
            card.cause,
            card.open,
            card.count,
            card.agents.map((agent) => agent.name),
          ]),
          [
            ["model", false, 0, ["Growth"]],
            ["signin", true, 1, ["Ada"]],
          ],
        );
        assert.deepStrictEqual(yield* care.retry(orgId), { requeued: 1 });
        yield* sql`UPDATE avalon_events SET not_before = 120000 WHERE org_id = ${orgId}
          AND event_id = 'ada-held'`;
        yield* care.succeeded(orgId, ada.agentId);
        assert.isFalse(yield* care.troubleOpen(orgId, "signin"));
        assert.deepStrictEqual(
          yield* sql`SELECT event_id, state, not_before FROM avalon_events WHERE org_id = ${orgId}
            AND held_by IS NOT NULL ORDER BY event_id`,
          [
            { event_id: "ada-held", state: "queued", not_before: 60000 },
            { event_id: "growth-spent", state: "expired", not_before: 120000 },
            { event_id: "unanswered", state: "expired", not_before: 120000 },
          ],
        );
        assert.isFalse(
          yield* care.failed({
            orgId,
            agentId,
            cause: "model",
            eventIds: [AvalonEventId.make("growth-spent")],
          }),
        );
        const closedTroubleCards = yield* troubleCards;
        assert.deepStrictEqual(
          closedTroubleCards.map((card) => [card.cause, card.open]),
          [
            ["model", false],
            ["signin", false],
          ],
        );
        const troubleMessages = sql`SELECT m.message_id FROM avalon_messages m JOIN avalon_troubles t
          ON t.org_id = m.org_id AND t.trouble_id = m.message_id WHERE m.org_id = ${orgId}
          ORDER BY m.message_id`;
        const toldOnce = yield* troubleMessages;
        assert.lengthOf(toldOnce, 2);
        assert.deepStrictEqual(
          yield* sql`SELECT body FROM avalon_messages WHERE chat_id = ${growth.ownerChatId}
            AND author_kind = 'system'`,
          [{ body: "Growth has been retired, so it won't see this or reply." }],
        );
        // Writing to it now is refused when sent, saying why, rather than met with silence.
        assert.deepInclude(
          yield* chats
            .send(me, {
              chatId: growth.ownerChatId,
              body: "Still there?",
              clientMessageId: "after-retire",
            })
            .pipe(Effect.flip),
          { reason: "not_allowed", message: "Growth has been retired, so this wasn't sent." },
        );
        // So is writing to a live agent no turn answers.
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES ('helper', ${growth.orgId}, 'Helper', 'specialist', ${ada.ownerPersonId}, ${at0})`;
        const helper = yield* chats.createDirect(me, {
          orgId: growth.orgId,
          agentId: AvalonAgentId.make("helper"),
        });
        assert.deepInclude(
          yield* chats
            .send(me, { chatId: helper.chatId, body: "Hello?", clientMessageId: "to-helper" })
            .pipe(Effect.flip),
          {
            reason: "not_allowed",
            message: "Helper doesn't answer messages here, so this wasn't sent.",
          },
        );
        const at = "1970-01-01T00:01:00.000Z";
        assert.deepStrictEqual(retired.profile.retired, { at, byPersonId: ada.ownerPersonId });
        assert.deepStrictEqual(retired.lead, {
          ...growth,
          retiredAt: at,
          retiredByPersonId: ada.ownerPersonId,
        });
        // Nothing is deleted: its chat and membership stay readable.
        assert.deepStrictEqual(
          yield* sql`SELECT chat_id, left_at FROM avalon_chat_members
            WHERE agent_id = ${growth.agentId} ORDER BY chat_id`,
          [{ chat_id: growth.ownerChatId, left_at: null }],
        );
        const level = yield* Effect.flip(AvalonLevels.effectiveLevel(growth));
        assert.strictEqual(level._tag === "AvalonLevelRefused" && level.reason, "not_a_lead");
        assert.deepStrictEqual(
          (yield* Provision.retire({ ...by, agentId: growth.agentId })).lead,
          retired.lead,
        );
        // Now Ada is the last again.
        assert.strictEqual(yield* refusal(Provision.retireOnHost(ada.agentId)), "last_agent");

        // Lists leave it out unless asked, and then show it after the live ones.
        const person = { ...identity.owner, personId: ada.ownerPersonId };
        assert.deepStrictEqual(
          (yield* Provision.profiles(person)).map((lead) => lead.agentId),
          [ada.agentId],
        );
        const all = yield* Provision.profiles(person, { includeRetired: true });
        assert.deepStrictEqual(
          all.map((lead) => [lead.agentId, lead.retired]),
          [
            [ada.agentId, undefined],
            [growth.agentId, { at, byPersonId: ada.ownerPersonId }],
          ],
        );
        assert.deepStrictEqual(yield* Provision.list(), [ada, retired.lead]);

        const restored = yield* Provision.restore({ ...by, agentId: growth.agentId });
        assert.strictEqual(restored._tag, "restored");
        yield* care.refresh(orgId);
        assert.deepStrictEqual(yield* care.retry(orgId), { requeued: 0 });
        assert.deepStrictEqual(yield* troubleCards, closedTroubleCards);
        assert.deepStrictEqual(yield* troubleMessages, toldOnce);
        assert.deepStrictEqual(yield* arrival, arrivalBefore);
        assert.deepStrictEqual(restored.lead, growth);
        assert.isUndefined(restored.profile.retired);
        assert.strictEqual(yield* AvalonLevels.effectiveLevel(growth), "L0");
        assert.strictEqual(
          (yield* Provision.restore({ ...by, agentId: growth.agentId }))._tag,
          "already_live",
        );

        // The host's command retires through the same method, recording no person; a new lead
        // with its name then holds it, so the old one can't come back beside it.
        yield* TestClock.adjust("1 minute");
        yield* care.failed({ orgId, agentId, cause: "model", eventIds: [] });
        const byHost = yield* Provision.retireOnHost(growth.agentId).pipe(
          Effect.updateContext((services: Context.Context<Provision.Requirements>) =>
            Context.omit(HostCare.AvalonHostCare)(services),
          ),
        );
        assert.strictEqual(byHost.lead.retiredByPersonId, null);
        assert.isFalse(yield* care.troubleOpen(orgId, "model"));
        assert.lengthOf(
          (yield* troubleCards).filter((card) => card.open),
          1,
        );
        yield* care.refresh(orgId, { closedOnly: true });
        assert.lengthOf(
          (yield* troubleCards).filter((card) => card.open),
          0,
        );
        const twin = yield* Provision.create({
          ...input(owner, []),
          name: "Growth",
          domain: "growth",
        });
        assert.strictEqual(twin._tag, "created");
        assert.strictEqual(yield* refusal(Provision.restoreOnHost(growth.agentId)), "conflict");
      }).pipe(
        Effect.provide(
          HostCare.layer.pipe(
            Layer.provideMerge(AvalonEventQueue.layer),
            Layer.provideMerge(RefreshHub.layer),
            Layer.provideMerge(paired),
            Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-retirement-" })),
            Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
            Layer.provide(NodeServices.layer),
          ),
        ),
      ),
  );

  it.effect(
    "lets only the owner, or an agent's own creator once members may create, retire or restore it",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const repo = yield* Repository.AvalonChatRepository;
        const ada = (yield* Provision.create(input(owner, []))).lead;
        const growth = (yield* Provision.create({
          ...input(owner, []),
          name: "Growth",
          domain: "growth",
        })).lead;
        const teammate = AvalonPersonId.make("teammate");
        yield* repo.insertPerson({
          orgId: ada.orgId,
          personId: teammate,
          handle: "teammate",
          displayName: "Teammate",
          githubLogin: null,
          createdAt: "2026-11-09T00:00:00.000Z",
        });
        yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = ${teammate}`;
        // A lead the teammate brought, as members will: written directly, as no path makes one yet.
        yield* repo.insertAgent({
          orgId: ada.orgId,
          agentId: AvalonAgentId.make("lead-sam"),
          displayName: "Sam's",
          role: "lead",
          ownerPersonId: teammate,
          createdAt: "2026-11-09T00:00:00.000Z",
        });
        yield* sql`INSERT INTO avalon_leads (org_id, agent_id, name, level, level_since,
            models_json, worker_projects_json, owner_chat_id)
          SELECT org_id, 'lead-sam', 'Sam''s', level, level_since, models_json,
            worker_projects_json, owner_chat_id FROM avalon_leads WHERE agent_id = ${ada.agentId}`;
        const before = yield* sql`SELECT agent_id, retired_at FROM avalon_agents ORDER BY agent_id`;
        const asTeammate = {
          by: { _tag: "person", personId: teammate } as const,
          orgId: ada.orgId,
        };
        type Change = Parameters<typeof Provision.retire>[0];
        for (const run of [
          (change: Change) => Provision.retire(change).pipe(Effect.asVoid),
          (change: Change) => Provision.restore(change).pipe(Effect.asVoid),
        ]) {
          // Someone else's agent reads as not there; their own waits for members to create.
          assert.strictEqual(
            yield* refusal(run({ ...asTeammate, agentId: growth.agentId })),
            "not_found",
          );
          assert.strictEqual(
            yield* refusal(run({ ...asTeammate, agentId: AvalonAgentId.make("lead-sam") })),
            "not_owner",
          );
          // A session that isn't the owner's, and another org, change nothing either.
          assert.strictEqual(
            yield* refusal(
              run({
                by: session(AuthStandardClientScopes.slice(1)),
                orgId: ada.orgId,
                agentId: growth.agentId,
              }),
            ),
            "not_owner",
          );
          assert.strictEqual(
            yield* refusal(
              run({ by: owner, orgId: AvalonOrgId.make("org-b"), agentId: growth.agentId }),
            ),
            "not_found",
          );
        }
        assert.deepStrictEqual(
          yield* sql`SELECT agent_id, retired_at FROM avalon_agents ORDER BY agent_id`,
          before,
        );
        // The owner retires any agent in the org, a teammate's included.
        assert.strictEqual(
          (yield* Provision.retire({
            by: owner,
            orgId: ada.orgId,
            agentId: AvalonAgentId.make("lead-sam"),
          }))._tag,
          "retired",
        );
        // Retired agents, and who retired them, are listed for the org's owner alone.
        const sam = { ...(yield* AvalonIdentity).owner, personId: teammate };
        assert.deepStrictEqual(yield* Provision.profiles(sam, { includeRetired: true }), []);
        assert.deepStrictEqual(yield* Provision.profiles(sam), []);
      }).pipe(Effect.provide(paired)),
  );

  it.effect(
    "stops what a retired agent has in flight in one transaction, and restore resumes what it can",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const ada = (yield* Provision.create(input(owner, []))).lead;
        const growth = (yield* Provision.create({
          ...input(owner, []),
          name: "Growth",
          domain: "growth",
        })).lead;
        const { orgId } = growth;
        const due = Date.parse("2026-11-12T09:00:00.000Z");
        // A turn under way holding one event, another event waiting, one already answered.
        yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status, event_ids)
          VALUES ('w-run', ${orgId}, ${growth.agentId}, 'test', 0, 'running', '[]')`;
        const event = (id: string, state: string, wakeupId: string | null) =>
          sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, dedupe_key,
              received_at, queued_at, state, wakeup_id)
            VALUES (${id}, ${orgId}, ${growth.agentId}, 'routine', 'P2', '{}', ${id}, 0, 0, ${state},
              ${wakeupId})`;
        yield* event("e-claimed", "claimed", "w-run");
        yield* event("e-queued", "queued", null);
        yield* event("e-done", "done", "w-run");
        // Timers: a reminder in its own chat waits; one in Ada's chat is Ada's and runs on.
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_role, kind, body, mentions_json, status, created_at)
          VALUES ('card-g', ${orgId}, ${growth.ownerChatId}, 1, 'system', 'owner', 'system', '', '[]', 'posted', '2026-11-09T00:00:00.000Z'),
            ('card-a', ${orgId}, ${ada.ownerChatId}, 1, 'system', 'owner', 'system', '', '[]', 'posted', '2026-11-09T00:00:00.000Z')`;
        const timer = (kind: "deferral" | "scheduled", itemId: string, chatId: AvalonChatId) =>
          Effect.gen(function* () {
            const message = chatId === growth.ownerChatId ? "card-g" : "card-a";
            yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class,
                type, revision, state_json, awaiting_json, updated_at)
              VALUES (${`${kind}:${orgId}:${itemId}`}, ${orgId}, ${chatId}, ${message}, 'native', 'card',
                1, '{}', '[]', '2026-11-09T00:00:00.000Z')`;
            if (kind === "deferral")
              yield* sql`INSERT INTO avalon_deferral_runs (org_id, item_id, state, due_at, on_due, snapshot_json, updated_at)
                VALUES (${orgId}, ${itemId}, 'armed', ${due}, 'remind', '{}', 0)`;
            else
              yield* sql`INSERT INTO avalon_scheduled_tasks (org_id, item_id, chat_id, state, paused, recorded_at, updated_at)
                VALUES (${orgId}, ${itemId}, ${chatId}, 'active', 0, '2026-11-09T00:00:00.000Z', 0)`;
            const triggerId = kind === "deferral" ? `deferral:${itemId}:due` : `schedule:${itemId}`;
            yield* sql`INSERT INTO avalon_triggers (trigger_id, org_id, subject_json, schedule_json, time_zone, enabled, next_run_at, created_at, updated_at)
              VALUES (${triggerId}, ${orgId}, '{}', '{}', 'UTC', 1, ${due}, 0, 0)`;
          });
        yield* timer("deferral", "growth-call", growth.ownerChatId);
        yield* timer("scheduled", "growth-weekly", growth.ownerChatId);
        yield* timer("deferral", "ada-call", ada.ownerChatId);
        // Native schedules: one on, and one the owner had already paused.
        const native = (id: string, enabled: number) =>
          sql`INSERT INTO scheduled_tasks (task_id, title, prompt, enabled, schedule_json, project_id,
              workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode,
              created_by, creation_source, created_at, updated_at, last_run_status, run_count)
            VALUES (${id}, ${id}, 'Invented', ${enabled}, '{"type":"fixed_time","timeOfDay":"09:00"}',
              'project', '{}', '{}', 'approval-required', 'plan', 'system', 'server',
              '2026-11-09T00:00:00.000Z', '2026-11-09T00:00:00.000Z', 'never', 0)`.pipe(
            Effect.andThen(
              sql`INSERT INTO avalon_schedules (task_id, org_id, schedule_id, agent_id, chat_id,
                  source_event, said_by, audience, content_sha256, inbox_thread_id, created_at, updated_at)
                VALUES (${id}, ${orgId}, ${id}, ${growth.agentId}, ${growth.ownerChatId}, 'event',
                  'owner', 'owner_only', 'hash', 'inbox', 0, 1)`,
            ),
          );
        yield* native("sch-on", 1);
        yield* native("sch-off", 0);
        const state = Effect.gen(function* () {
          return {
            wakeups: yield* sql`SELECT wakeup_id, status, aborted_at IS NOT NULL AS aborted
              FROM avalon_wakeups ORDER BY wakeup_id`,
            events: yield* sql`SELECT event_id, state FROM avalon_events ORDER BY event_id`,
            triggers: yield* sql`SELECT trigger_id, enabled, next_run_at FROM avalon_triggers
              ORDER BY trigger_id`,
            schedules:
              yield* sql`SELECT task_id, pending_enabled FROM avalon_schedules ORDER BY task_id`,
          };
        });
        yield* TestClock.adjust("1 minute");
        yield* Provision.retireOnHost(growth.agentId);
        const expiredEvents = [
          { event_id: "e-claimed", state: "expired" },
          { event_id: "e-done", state: "done" },
          { event_id: "e-queued", state: "expired" },
        ];
        assert.deepStrictEqual(yield* state, {
          wakeups: [{ wakeup_id: "w-run", status: "running", aborted: 1 }],
          events: expiredEvents,
          triggers: [
            { trigger_id: "deferral:ada-call:due", enabled: 1, next_run_at: due },
            { trigger_id: "deferral:growth-call:due", enabled: 0, next_run_at: due },
            { trigger_id: "schedule:growth-weekly", enabled: 0, next_run_at: due },
          ],
          schedules: [
            { task_id: "sch-off", pending_enabled: null },
            { task_id: "sch-on", pending_enabled: 0 },
          ],
        });

        // A time zone change meanwhile clears a disabled timer's next run; restore puts it back.
        yield* sql`UPDATE avalon_triggers SET next_run_at = NULL WHERE trigger_id = 'deferral:growth-call:due'`;
        // The drain has since applied the pause to the native task, as a card's Pause would.
        yield* sql`UPDATE avalon_schedules SET pending_enabled = NULL WHERE task_id = 'sch-on'`;
        yield* sql`UPDATE scheduled_tasks SET enabled = 0 WHERE task_id = 'sch-on'`;
        yield* Provision.restoreOnHost(growth.agentId);
        assert.deepStrictEqual(yield* state, {
          wakeups: [{ wakeup_id: "w-run", status: "running", aborted: 1 }],
          // Expired events stay so.
          events: expiredEvents,
          triggers: [
            { trigger_id: "deferral:ada-call:due", enabled: 1, next_run_at: due },
            { trigger_id: "deferral:growth-call:due", enabled: 1, next_run_at: due },
            { trigger_id: "schedule:growth-weekly", enabled: 1, next_run_at: due },
          ],
          // Only what retiring paused resumes; the owner's own pause stays.
          schedules: [
            { task_id: "sch-off", pending_enabled: null },
            { task_id: "sch-on", pending_enabled: 1 },
          ],
        });
        assert.deepStrictEqual(yield* sql`SELECT COUNT(*) AS n FROM avalon_retirement_holds`, [
          { n: 0 },
        ]);

        // Retired again: the timers and schedules the restore resumed wait again, and a second
        // restore resumes them; what the first retirement stopped or closed stays as it was.
        yield* TestClock.adjust("1 minute");
        yield* Provision.retireOnHost(growth.agentId);
        const held = yield* state;
        assert.deepStrictEqual(held.triggers, [
          { trigger_id: "deferral:ada-call:due", enabled: 1, next_run_at: due },
          { trigger_id: "deferral:growth-call:due", enabled: 0, next_run_at: due },
          { trigger_id: "schedule:growth-weekly", enabled: 0, next_run_at: due },
        ]);
        assert.deepStrictEqual(held.schedules, [
          { task_id: "sch-off", pending_enabled: null },
          { task_id: "sch-on", pending_enabled: 0 },
        ]);
        assert.deepStrictEqual(
          yield* sql`SELECT kind, target_id FROM avalon_retirement_holds ORDER BY kind, target_id`,
          [
            { kind: "schedule", target_id: "sch-on" },
            { kind: "trigger", target_id: "deferral:growth-call:due" },
            { kind: "trigger", target_id: "schedule:growth-weekly" },
          ],
        );
        yield* Provision.restoreOnHost(growth.agentId);
        const resumed = yield* state;
        assert.deepStrictEqual(resumed.triggers, [
          { trigger_id: "deferral:ada-call:due", enabled: 1, next_run_at: due },
          { trigger_id: "deferral:growth-call:due", enabled: 1, next_run_at: due },
          { trigger_id: "schedule:growth-weekly", enabled: 1, next_run_at: due },
        ]);
        assert.deepStrictEqual(resumed.schedules, [
          { task_id: "sch-off", pending_enabled: null },
          { task_id: "sch-on", pending_enabled: 1 },
        ]);
        assert.deepStrictEqual(yield* sql`SELECT COUNT(*) AS n FROM avalon_retirement_holds`, [
          { n: 0 },
        ]);
      }).pipe(Effect.provide(paired)),
  );

  it.effect(
    "shows a person their own live leads with what each has in hand, and no one else's",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const identity = yield* AvalonIdentity;
        const tech = (yield* Provision.create(input(owner, []))).lead;
        yield* TestClock.adjust("1 minute");
        const growth = (yield* Provision.create({
          ...input(owner, []),
          name: "Growth",
          domain: "growth",
          charter: "Grow signups.",
        })).lead;
        const person = { ...identity.owner, personId: tech.ownerPersonId };
        const quiet = {
          orgId: tech.orgId,
          agentId: tech.agentId,
          name: "Ada",
          domain: "engineering",
          charter: "",
          intro: "",
          roleTags: [],
          model: "claude-opus-4-6",
          ownerChatId: tech.ownerChatId,
          working: false,
          tracking: [],
        };
        assert.deepStrictEqual(yield* Provision.profiles(person), [
          quiet,
          {
            ...quiet,
            agentId: growth.agentId,
            name: "Growth",
            domain: "growth",
            charter: "Grow signups.",
            ownerChatId: growth.ownerChatId,
          },
        ]);

        // Ada is on a turn, has a reminder waiting and a task scheduled. A reminder already given
        // and a paused task are not in hand; nor is one whose fire already went out, or a task
        // she cancelled, which stops its trigger at once.
        const trigger = (triggerId: string, nextRunAt: number | null) =>
          sql`INSERT INTO avalon_triggers (trigger_id, org_id, subject_json, schedule_json, time_zone, enabled, next_run_at, created_at, updated_at)
            VALUES (${triggerId}, ${orgId}, '{}', '{}', 'UTC', ${nextRunAt === null ? 0 : 1}, ${nextRunAt}, 0, 0)`;
        const { orgId } = tech;
        yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status, event_ids)
          VALUES ('wake', ${orgId}, ${tech.agentId}, 'test', 0, 'running', '[]')`;
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_role, kind, body, mentions_json, status, created_at)
          VALUES ('card', ${orgId}, ${tech.ownerChatId}, 1, 'system', 'owner', 'system', '', '[]', 'posted', '2026-11-09T00:00:00.000Z')`;
        const card = (widgetId: string, title: string) =>
          sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type, revision, state_json, awaiting_json, updated_at)
            VALUES (${widgetId}, ${orgId}, ${tech.ownerChatId}, 'card', 'native', 'card', 1, ${JSON.stringify({ title })}, '[]', '2026-11-09T00:00:00.000Z')`;
        const deferral = (
          itemId: string,
          state: string,
          onDue: string,
          dueAt: number,
          nextRunAt: number | null = dueAt,
        ) =>
          sql`INSERT INTO avalon_deferral_runs (org_id, item_id, state, due_at, on_due, snapshot_json, updated_at)
            VALUES (${orgId}, ${itemId}, ${state}, ${dueAt}, ${onDue}, '{}', 0)`.pipe(
            Effect.andThen(card(`deferral:${orgId}:${itemId}`, `Title of ${itemId}`)),
            Effect.andThen(trigger(`deferral:${itemId}:due`, nextRunAt)),
          );
        const due = Date.parse("2026-11-12T09:00:00.000Z");
        yield* deferral("later", "armed", "start", due + 1000);
        // Snoozed an hour before it was due: it is tracked at the time it will come back.
        yield* deferral("soon", "snoozed", "remind", due - 3_600_000, due);
        yield* deferral("given", "reminded", "remind", due, null);
        yield* deferral("fired", "armed", "remind", due - 1000, null);
        // A room's reminder for this lead, in a room the viewer is not in: not on their list.
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
          VALUES ('room-x', ${orgId}, 'team_group', 'Invented room', 1, '2026-11-09T00:00:00.000Z')`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id,
            role, joined_at)
          VALUES ('room-x-lead', ${orgId}, 'room-x', 'agent', ${tech.agentId}, 'member',
            '2026-11-09T00:00:00.000Z')`;
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_role, kind, body, mentions_json, status, created_at)
          VALUES ('room-card', ${orgId}, 'room-x', 1, 'system', 'owner', 'system', '', '[]', 'posted', '2026-11-09T00:00:00.000Z')`;
        yield* sql`INSERT INTO avalon_deferral_runs (org_id, item_id, state, due_at, on_due, snapshot_json, updated_at)
          VALUES (${orgId}, 'roomy', 'armed', ${due - 7_200_000}, 'remind', '{}', 0)`;
        yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type, revision, state_json, awaiting_json, updated_at)
          VALUES (${`deferral:${orgId}:roomy`}, ${orgId}, 'room-x', 'room-card', 'native', 'card', 1,
            ${JSON.stringify({ title: "Invented: the room's own" })}, '[]', '2026-11-09T00:00:00.000Z')`;
        yield* trigger("deferral:roomy:due", due - 7_200_000);
        const scheduled = (itemId: string, paused: number, nextRunAt: number | null = due) =>
          sql`INSERT INTO avalon_scheduled_tasks (org_id, item_id, chat_id, state, paused, recorded_at, updated_at)
            VALUES (${orgId}, ${itemId}, ${tech.ownerChatId}, 'active', ${paused}, '2026-11-09T00:00:00.000Z', 0)`.pipe(
            Effect.andThen(card(`scheduled:${orgId}:${itemId}`, `Title of ${itemId}`)),
            Effect.andThen(trigger(`schedule:${itemId}`, nextRunAt)),
          );
        yield* scheduled("daily", 0);
        yield* scheduled("resting", 1, null);
        yield* scheduled("dropped", 0, null);
        // A native schedule is tracked by its own lead while its task is on.
        const native = (id: string, enabled: number) =>
          sql`INSERT INTO scheduled_tasks (task_id, title, prompt, enabled, schedule_json, project_id,
              workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode,
              created_by, creation_source, created_at, updated_at, last_run_status, run_count)
            VALUES (${`scheduled-task:${STORED_ID.prefix}schedule:${orgId}:${id}`}, ${`Native ${id}`}, 'Invented', ${enabled},
              '{"type":"fixed_time","timeOfDay":"09:00"}', 'project', '{}', '{}', 'approval-required',
              'plan', 'system', 'server', '2026-11-09T00:00:00.000Z', '2026-11-09T00:00:00.000Z',
              'never', 0)`.pipe(
            Effect.andThen(
              sql`INSERT INTO avalon_schedules (task_id, org_id, schedule_id, agent_id, chat_id,
                  source_event, said_by, audience, content_sha256, inbox_thread_id, created_at,
                  updated_at)
                VALUES (${`scheduled-task:${STORED_ID.prefix}schedule:${orgId}:${id}`}, ${orgId}, ${id},
                  ${tech.agentId}, ${tech.ownerChatId}, 'event', ${tech.ownerPersonId}, 'owner_only', 'hash',
                  'inbox', 0, 1)`,
            ),
          );
        yield* native("sch-on", 1);
        yield* native("sch-off", 0);
        const chatId = tech.ownerChatId;
        const [ada, other] = yield* Provision.profiles(person);
        assert.deepInclude(ada, {
          working: true,
          tracking: [
            { kind: "reminder", title: "Title of soon", dueAt: "2026-11-12T09:00:00.000Z", chatId },
            {
              kind: "follow_up",
              title: "Title of later",
              dueAt: "2026-11-12T09:00:01.000Z",
              chatId,
            },
            { kind: "scheduled", title: "Title of daily", chatId },
            { kind: "scheduled", title: "Native sch-on", chatId },
          ],
        });
        assert.deepInclude(other, { working: false, tracking: [] });

        yield* sql`UPDATE avalon_schedules SET pending_enabled = 1 WHERE schedule_id = 'sch-off'`;
        assert.deepInclude((yield* Provision.profiles(person))[0]!.tracking, {
          kind: "scheduled",
          title: "Native sch-off",
          chatId,
        });

        // A teammate has no leads; a retired lead leaves the list.
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
          VALUES ('teammate', ${orgId}, 'teammate', 'Teammate', '2026-11-09T00:00:00.000Z')`;
        assert.deepStrictEqual(
          yield* Provision.profiles({ ...person, personId: AvalonPersonId.make("teammate") }),
          [],
        );
        yield* Provision.retireOnHost(growth.agentId);
        assert.lengthOf(yield* Provision.profiles(person), 1);
      }).pipe(Effect.provide(paired)),
  );

  it.effect("lets only the owner rename a lead of theirs and change what it is for", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const tech = (yield* Provision.create(input(owner, []))).lead;
      const growth = (yield* Provision.create({
        ...input(owner, []),
        name: "Growth",
        domain: "growth",
      })).lead;
      const edit = (
        fields: Parameters<typeof Provision.update>[0]["fields"],
        agentId = tech.agentId,
        editor = owner,
      ) => Provision.update({ editor, orgId: tech.orgId, agentId, fields });
      assert.deepInclude(yield* edit({ name: "Tech lead", charter: "Ship the app." }), {
        agentId: tech.agentId,
        name: "Tech lead",
        domain: "engineering",
        charter: "Ship the app.",
      });
      // Chats show the agent's name; the lead keeps its chat, level and projects.
      assert.deepStrictEqual(
        yield* sql`SELECT a.display_name AS name, l.name AS lead, l.level, l.owner_chat_id AS chat
          FROM avalon_agents a JOIN avalon_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
          WHERE a.org_id = ${tech.orgId} AND a.agent_id = ${tech.agentId} ORDER BY a.agent_id`,
        [{ name: "Tech lead", lead: "Tech lead", level: "L0", chat: tech.ownerChatId }],
      );
      // An omitted field stays; two live leads can't share a name.
      assert.deepInclude(yield* edit({ domain: "platform" }), {
        name: "Tech lead",
        charter: "Ship the app.",
      });
      assert.strictEqual(yield* refusal(edit({ name: "Growth", domain: "growth" })), "conflict");

      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('teammate', ${tech.orgId}, 'teammate', 'Teammate', '2026-11-09T00:00:00.000Z')`;
      const teammate = { _tag: "person", personId: AvalonPersonId.make("teammate") } as const;
      assert.strictEqual(
        yield* refusal(edit({ name: "Mine" }, tech.agentId, teammate)),
        "not_owner",
      );
      assert.strictEqual(
        yield* refusal(
          edit({ name: "Mine" }, tech.agentId, session(AuthStandardClientScopes.slice(1))),
        ),
        "not_owner",
      );
      assert.strictEqual(
        yield* refusal(edit({ name: "X" }, AvalonAgentId.make("lead-nowhere"))),
        "not_found",
      );
      assert.strictEqual(
        yield* refusal(
          Provision.update({
            editor: owner,
            orgId: AvalonOrgId.make("org-b"),
            agentId: tech.agentId,
            fields: { name: "X" },
          }),
        ),
        "not_found",
      );
      yield* Provision.retireOnHost(growth.agentId);
      assert.strictEqual(yield* refusal(edit({ name: "X" }, growth.agentId)), "retired");
    }).pipe(Effect.provide(paired)),
  );
  it.effect("refuses a name another live agent has, in any case, and frees a retired one's", () =>
    Effect.gen(function* () {
      const ada = (yield* Provision.create(input(owner, []))).lead;
      const growth = (yield* Provision.create({
        ...input(owner, []),
        name: "Growth",
        domain: "growth",
      })).lead;
      const refused = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        effect.pipe(
          Effect.flip,
          Effect.map((error) => (isRefusal(error) ? `${error.reason}: ${error.message}` : error)),
        );
      const rename = (name: string, agentId = ada.agentId) =>
        Provision.update({ editor: owner, orgId: ada.orgId, agentId, fields: { name } });
      const taken = (name: string) => `conflict: Another agent is already called ${name}.`;
      for (const name of ["Growth", "growth", " GROWTH "])
        assert.strictEqual(yield* refused(rename(name)), taken("Growth"));
      assert.strictEqual(
        yield* refused(Provision.create({ ...input(owner, []), name: "ADA", domain: "sales" })),
        taken("Ada"),
      );
      // A re-run of the same create still reports the agent it made.
      assert.strictEqual((yield* Provision.create(input(owner, [])))._tag, "existing");
      // Keeping its own name, or changing only its case, isn't a clash.
      assert.deepInclude(yield* rename("Ada"), { name: "Ada" });
      assert.deepInclude(yield* rename("ADA"), { name: "ADA" });
      // A retired agent's name is free, and it can't come back while another agent has it.
      yield* Provision.retireOnHost(growth.agentId);
      assert.deepInclude(yield* rename("growth"), { name: "growth" });
      assert.strictEqual(yield* refused(Provision.restoreOnHost(growth.agentId)), taken("growth"));
    }).pipe(Effect.provide(paired)),
  );
  it.effect(
    "refuses a name with an invisible or control mark, and a full-width lookalike, on create, rename and restore",
    () =>
      Effect.gen(function* () {
        const ada = (yield* Provision.create(input(owner, []))).lead;
        const growth = (yield* Provision.create({
          ...input(owner, []),
          name: "Growth",
          domain: "growth",
        })).lead;
        const reason = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          effect.pipe(
            Effect.flip,
            Effect.map((error) => (isRefusal(error) ? error.message : error)),
          );
        const unsafe = "An agent's name is one line of plain text.";
        const create = (name: string) =>
          Provision.create({ ...input(owner, []), name, domain: "sales" });
        const rename = (name: string) =>
          Provision.update({
            editor: owner,
            orgId: ada.orgId,
            agentId: ada.agentId,
            fields: { name },
          });
        // A zero-width space, a direction override, a byte-order mark and a line break.
        for (const name of ["Growth\u200b", "\u202eGrowth", "\ufeffSales", "Sales\nlead"]) {
          assert.strictEqual(yield* reason(create(name)), unsafe, JSON.stringify(name));
          assert.strictEqual(yield* reason(rename(name)), unsafe, JSON.stringify(name));
        }
        // A joiner spells real words in Hindi and Persian, so a name may carry one; it does not
        // make a second name out of a live agent's.
        assert.strictEqual(
          yield* reason(create("Gro\u200dwth")),
          "Another agent is already called Growth.",
        );
        assert.deepInclude(
          (yield* Provision.create({
            ...input(owner, []),
            name: "\u0915\u094d\u200d\u0937 \u091f\u0940\u092e",
            domain: "support",
          })).lead,
          { name: "\u0915\u094d\u200d\u0937 \u091f\u0940\u092e" },
        );
        // A full-width spelling is the same name as the live agent's.
        const lookalike = "\uff27\uff52\uff4f\uff57\uff54\uff48";
        assert.strictEqual(
          yield* reason(create(lookalike)),
          "Another agent is already called Growth.",
        );
        assert.strictEqual(
          yield* reason(rename(lookalike)),
          "Another agent is already called Growth.",
        );
        // Retired, its name is free; it can't come back while a lookalike holds it.
        yield* Provision.retireOnHost(growth.agentId);
        assert.deepInclude(yield* rename(lookalike), { name: lookalike });
        assert.strictEqual(
          yield* reason(Provision.restoreOnHost(growth.agentId)),
          `Another agent is already called ${lookalike}.`,
        );
      }).pipe(Effect.provide(paired)),
  );
  it.effect(
    "compares names caselessly after canonical normalization, and keeps accents apart",
    () =>
      Effect.gen(function* () {
        const make = (name: string, domain: string) =>
          Provision.create({ ...input(owner, []), name, domain });
        const named = (name: string, domain: string) =>
          make(name, domain).pipe(Effect.map((result) => result.lead.name));
        assert.strictEqual(yield* named("Σ", "greek"), "Σ");
        assert.strictEqual(yield* refusal(make("ς", "other")), "conflict");
        assert.strictEqual(yield* refusal(make("σ", "other")), "conflict");
        assert.strictEqual(yield* named("\u00c9lodie", "french"), "\u00c9lodie");
        assert.strictEqual(yield* refusal(make("E\u0301lodie", "other")), "conflict");
        assert.strictEqual(yield* refusal(make("\u00e9LODIE", "other")), "conflict");
        assert.strictEqual(yield* named("Elodie", "plain"), "Elodie");
      }).pipe(Effect.provide(paired)),
  );
  it.effect(
    "refuses a rename onto an older duplicate, but still lets that pair edit the rest",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const ada = (yield* Provision.create(input(owner, []))).lead;
        const twin = (yield* Provision.create({
          ...input(owner, []),
          name: "Bea",
          domain: "sales",
        })).lead;
        // Two agents could share a name before the rule existed.
        yield* sql`UPDATE avalon_leads SET name = 'ADA' WHERE org_id = ${twin.orgId} AND agent_id = ${twin.agentId}`;
        yield* sql`UPDATE avalon_agents SET display_name = 'ADA' WHERE org_id = ${twin.orgId} AND agent_id = ${twin.agentId}`;
        const edit = (fields: Parameters<typeof Provision.update>[0]["fields"]) =>
          Provision.update({ editor: owner, orgId: ada.orgId, agentId: ada.agentId, fields });
        assert.strictEqual(yield* refusal(edit({ name: "ADA" })), "conflict");
        assert.deepInclude(yield* edit({ charter: "Ship it.", domain: "platform" }), {
          name: "Ada",
          charter: "Ship it.",
        });
        assert.deepInclude(yield* edit({ name: "Ada", charter: "Ship it now." }), { name: "Ada" });
      }).pipe(Effect.provide(paired)),
  );
  it.effect("lets only one of two concurrent renames take a free name", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const first = (yield* Provision.create(input(owner, []))).lead;
      const second = (yield* Provision.create({
        ...input(owner, []),
        name: "Bea",
        domain: "sales",
      })).lead;
      // Both writers are parked at the gate before it opens, so neither has read the names first.
      const go = yield* Deferred.make<void>();
      const writer = (agentId: AvalonAgentId) =>
        Effect.gen(function* () {
          const ready = yield* Deferred.make<void>();
          const fiber = yield* Deferred.succeed(ready, undefined).pipe(
            Effect.andThen(Deferred.await(go)),
            Effect.andThen(
              Provision.update({
                editor: owner,
                orgId: first.orgId,
                agentId,
                fields: { name: "Free" },
              }),
            ),
            Effect.as("renamed"),
            Effect.catch((error) => Effect.succeed(isRefusal(error) ? error.reason : "other")),
            Effect.forkChild,
          );
          yield* Deferred.await(ready);
          return fiber;
        });
      const fibers = [yield* writer(first.agentId), yield* writer(second.agentId)];
      yield* Deferred.succeed(go, undefined);
      const outcomes = yield* Effect.forEach(fibers, Fiber.join);
      assert.sameMembers(outcomes, ["renamed", "conflict"]);
      assert.deepStrictEqual(
        yield* sql`SELECT name FROM avalon_leads WHERE org_id = ${first.orgId} AND name = 'Free'`,
        [{ name: "Free" }],
      );
    }).pipe(Effect.provide(paired)),
  );
  it.effect("tells the owner when the nightly memory update changes models", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const finance = (yield* Provision.create({ ...input(owner, []), name: "Finance" })).lead;
      const chief = (yield* Provision.create({
        ...input(owner, []),
        name: "Chief of staff",
        domain: "chief-of-staff",
      })).lead;
      const sonnet = { instanceId: ProviderInstanceId.make("work"), model: "claude-sonnet-4-6" };
      const codex = { instanceId: ProviderInstanceId.make("mine"), model: "invented-codex" };
      const notices: Array<string | undefined> = [];
      const change = (model: typeof chief.model, agentId = chief.agentId) =>
        Provision.update({
          editor: owner,
          orgId: chief.orgId,
          agentId,
          fields: { model },
        }).pipe(
          Effect.provideService(Memory.MemoryRecoveryHooks, {
            notify: (notice) =>
              Effect.gen(function* () {
                assert.strictEqual(notice.orgId, chief.orgId);
                assert.isTrue(Option.isNone(yield* Effect.serviceOption(sql.transactionService)));
                notices.push(notice.owner);
              }),
          }),
        );

      yield* change(sonnet, finance.agentId);
      assert.deepStrictEqual(notices, []);
      yield* change(sonnet);
      yield* change(sonnet);
      yield* change({ ...sonnet, options: [{ id: "effort", value: "high" }] });
      assert.deepStrictEqual(notices, [
        "Avalon Flow's nightly memory update now runs on claude-sonnet-4-6, the model Chief of staff uses.",
      ]);

      yield* change(codex);
      yield* change({ ...codex, model: "invented-codex-two" });
      yield* change(sonnet);
      assert.deepStrictEqual(notices.slice(1), [
        "Avalon Flow's nightly memory update stops while Chief of staff runs on invented-codex. Choose a model that supports nightly updates to resume them.",
        "Avalon Flow's nightly memory update starts again tonight on claude-sonnet-4-6, the model Chief of staff uses.",
      ]);
    }).pipe(Effect.provide(paired)),
  );
  it.effect(
    "switching a troubled agent to another account bypasses its old provider hold once, preserves the new account's retry delay, and refreshes the failing instance on repeat failure",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const care = yield* HostCare.AvalonHostCare;
        const queue = yield* AvalonEventQueue.AvalonEventQueue;
        const { owner } = yield* AvalonIdentity;
        const orgId = owner.orgId;
        const lead = (yield* Provision.create({
          ...input(owner, []),
          name: "Finance",
          domain: "finance",
          model: { instanceId: ProviderInstanceId.make("work"), model: "claude-sonnet-4-6" },
        })).lead;
        const now = yield* Clock.currentTimeMillis;
        const later = now + 15 * 60_000;
        const eventId = AvalonEventId.make("ev-held-1");
        const eventJson = JSON.stringify({
          _tag: "chat.message",
          eventId,
          orgId,
          agentId: lead.agentId,
          receivedAt: "1970-01-01T00:00:00.000Z",
          dedupeKey: null,
          provenance: { _tag: "human", personId: owner.personId, memberId: "m-owner" },
          chatId: lead.ownerChatId,
          messageId: "msg-held-1",
        });
        yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
            received_at, queued_at, state, not_before, budget_deferred)
          VALUES (${eventId}, ${orgId}, ${lead.agentId}, 'chat.message', 'P0', ${eventJson},
            ${now}, ${now}, 'queued', ${later}, 0)`;
        yield* care.failed({
          orgId,
          agentId: lead.agentId,
          cause: "model",
          eventIds: [eventId],
        });
        // Held behind backoff on instance "work": not ready now.
        assert.deepStrictEqual(yield* queue.readyLeads(orgId), [
          { agentId: lead.agentId, readyAt: later },
        ]);

        // Switch agent to working account -> queued hold is immediately ready at read time.
        yield* Provision.update({
          editor: owner,
          orgId,
          agentId: lead.agentId,
          fields: {
            model: { instanceId: ProviderInstanceId.make("mine"), model: "gpt-5.4" },
          },
        });
        const readyAfterSwitch = yield* queue.readyLeads(orgId);
        assert.lengthOf(readyAfterSwitch, 1);
        assert.strictEqual(readyAfterSwitch[0]!.agentId, lead.agentId);
        assert.isAtMost(readyAfterSwitch[0]!.readyAt, now + 1_000);

        // Claiming consumes the old account hold so a quick retry on the new account keeps its own backoff.
        yield* TestClock.adjust("1 second");
        const afterClaimClock = yield* Clock.currentTimeMillis;
        const wakeupId = AvalonWakeupId.make("w-mine-1");
        const claimed = yield* queue.claim({
          orgId,
          agentId: lead.agentId,
          wakeupId,
          model: "gpt-5.4",
        });
        assert.deepStrictEqual(
          claimed.map((e) => e.eventId),
          [eventId],
        );
        const failed = yield* queue.finish({ orgId, wakeupId, status: "failed" });
        assert.isAbove(failed.retryInMs, 0);
        assert.deepStrictEqual(yield* queue.readyLeads(orgId), [
          { agentId: lead.agentId, readyAt: afterClaimClock + failed.retryInMs },
        ]);

        // Repeat same-cause failure refreshes instance_id to the new selection ("mine").
        yield* sql`UPDATE avalon_events SET not_before = ${later} WHERE org_id = ${orgId} AND event_id = ${eventId}`;
        yield* care.failed({
          orgId,
          agentId: lead.agentId,
          cause: "model",
          eventIds: [eventId],
        });
        const [afterRepeat] = yield* sql<{ instanceId: string | null }>`
          SELECT instance_id AS "instanceId" FROM avalon_trouble_agents
          WHERE org_id = ${orgId} AND agent_id = ${lead.agentId}`;
        assert.strictEqual(afterRepeat?.instanceId, "mine");
        assert.deepStrictEqual(yield* queue.readyLeads(orgId), [
          { agentId: lead.agentId, readyAt: later },
        ]);
      }).pipe(
        Effect.provide(
          HostCare.layer.pipe(
            Layer.provideMerge(levelGateLayer),
            Layer.provideMerge(AvalonEventQueue.layer),
            Layer.provideMerge(paired),
            Layer.provide(
              ServerConfig.layerTest(process.cwd(), { prefix: "avalon-model-switch-" }),
            ),
            Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
            Layer.provide(NodeServices.layer),
          ),
        ),
      ),
  );
  it.effect(
    "changes an agent's model and the company default, pauses and resumes it, and refuses a teammate",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const tech = (yield* Provision.create(input(owner, []))).lead;
        // A custom instance that settings name as Claude.
        const sonnet = { instanceId: ProviderInstanceId.make("work"), model: "claude-sonnet-4-6" };
        const provider = yield* decodeProvider({
          instanceId: sonnet.instanceId,
          driver: "claudeAgent",
          enabled: true,
          installed: true,
          version: null,
          status: "ready",
          auth: { status: "unknown" },
          checkedAt: "1970-01-01T00:00:00.000Z",
          models: [
            {
              slug: sonnet.model,
              name: "Invented listed model",
              isCustom: false,
              capabilities: null,
            },
          ],
        });
        const listed = Layer.mock(ProviderRegistry)({ getProviders: Effect.succeed([provider]) });
        const unknown = { ...sonnet, model: "invented-unlisted" };
        const create = Provision.create({
          ...input(owner, []),
          name: "Invented analyst",
          model: unknown,
        });
        assert.match(
          (yield* create.pipe(Effect.provide(listed), Effect.flip)).message,
          /invented-unlisted.*work.*Settings/,
        );
        const fromCache = yield* Effect.gen(function* () {
          const config = yield* ServerConfig;
          const fs = yield* FileSystem.FileSystem;
          yield* fs.writeFileString(
            `${config.providerStatusCacheDir}/work.json`,
            JSON.stringify(provider),
          );
          return yield* Effect.flip(create);
        }).pipe(
          Effect.provide(
            ServerConfig.layerTest(process.cwd(), { prefix: "avalon-model-catalog-" }).pipe(
              Layer.provideMerge(NodeServices.layer),
            ),
          ),
        );
        assert.match(fromCache.message, /invented-unlisted.*work.*Settings/);
        const edit = (
          fields: Parameters<typeof Provision.update>[0]["fields"],
          editor: Provision.LeadCreator = owner,
        ) => Provision.update({ editor, orgId: tech.orgId, agentId: tech.agentId, fields });
        assert.match(
          (yield* edit({ model: unknown }).pipe(Effect.provide(listed), Effect.flip)).message,
          /invented-unlisted.*work.*Settings/,
        );
        assert.strictEqual(
          (yield* edit({ model: sonnet }).pipe(Effect.provide(listed))).model,
          sonnet.model,
        );
        // The runner reads this row at each wake-up, so the next turn runs on it.
        const [row] = yield* sql<{ model: string }>`SELECT models_json AS model FROM avalon_leads
          WHERE org_id = ${tech.orgId} AND agent_id = ${tech.agentId}`;
        assert.strictEqual(JSON.parse(row!.model).model, "claude-sonnet-4-6");
        const unsupported = { instanceId: ProviderInstanceId.make("missing"), model: "gpt" };
        assert.strictEqual(yield* refusal(edit({ model: unsupported })), "unsupported_model");

        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
          VALUES ('teammate', ${tech.orgId}, 'teammate', 'Teammate', '2026-11-09T00:00:00.000Z')`;
        const teammate = { _tag: "person", personId: AvalonPersonId.make("teammate") } as const;
        assert.strictEqual(yield* refusal(edit({ model: sonnet }, teammate)), "not_owner");
        assert.strictEqual(
          yield* refusal(Provision.agentDefaults(teammate, tech.orgId)),
          "not_owner",
        );
        assert.strictEqual(
          yield* refusal(Provision.setAgentDefaults(teammate, tech.orgId, sonnet)),
          "not_owner",
        );
        // New agents start on the company default once it is chosen.
        // Until one is chosen, new agents start on the first agent's.
        assert.deepInclude(yield* Provision.agentDefaults(owner, tech.orgId), { chosen: false });
        assert.strictEqual(
          (yield* Provision.agentDefaults(owner, tech.orgId)).model?.model,
          "claude-sonnet-4-6",
        );
        yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, given_by, given_at)
          VALUES (${tech.orgId}, 'teammate', 'agents', 'owner', 0)`;
        yield* Provision.setAgentDefaults(teammate, tech.orgId, sonnet);
        assert.deepInclude(yield* Provision.agentDefaults(teammate, tech.orgId), { chosen: true });
        yield* sql`DELETE FROM avalon_handovers WHERE person_id = 'teammate'`;
        const { model: _given, ...unnamed } = input(owner, []);
        const growth = (yield* Provision.create({ ...unnamed, name: "Growth", domain: "growth" }))
          .lead;
        assert.strictEqual(growth.model.model, "claude-sonnet-4-6");

        const pause = (paused: boolean, by: Provision.LeadActor = owner) =>
          Provision.setPaused({ by, orgId: tech.orgId, agentId: tech.agentId, paused });
        assert.isDefined((yield* pause(true)).paused);
        // Paused twice is still paused, and a teammate can't touch it.
        assert.isDefined((yield* pause(true)).paused);
        assert.strictEqual(yield* refusal(pause(false, teammate)), "not_found");
        assert.isUndefined((yield* pause(false)).paused);

        // The last lead paused tells the owner at once, not at the next hourly check; a resume closes it.
        const noAgent = sql<{ open: number }>`SELECT CASE WHEN resolved_at IS NULL THEN 1 ELSE 0 END
            AS open FROM avalon_waiting WHERE org_id = ${tech.orgId} AND message_id LIKE ${`${STORED_ID.noLead}%`}
          ORDER BY waiting_id`;
        const live = yield* sql<{
          agentId: AvalonAgentId;
        }>`SELECT agent_id AS "agentId" FROM avalon_agents
          WHERE org_id = ${tech.orgId} AND role = 'lead' AND retired_at IS NULL ORDER BY agent_id`;
        for (const { agentId } of live)
          yield* Provision.setPaused({ by: owner, orgId: tech.orgId, agentId, paused: true });
        assert.deepStrictEqual(yield* noAgent, [{ open: 1 }]);
        yield* pause(false);
        assert.deepStrictEqual(yield* noAgent, [{ open: 0 }]);
        // Adding an agent while none is awake closes the new episode's notice at once too.
        yield* TestClock.adjust("1 minute");
        for (const { agentId } of live)
          yield* Provision.setPaused({ by: owner, orgId: tech.orgId, agentId, paused: true });
        const opened = noAgent.pipe(Effect.map((rows) => rows.map((row) => row.open).toSorted()));
        assert.deepStrictEqual(yield* opened, [0, 1]);
        yield* Provision.create({ ...unnamed, name: "Finance", domain: "finance" });
        assert.deepStrictEqual(yield* opened, [0, 0]);
      }).pipe(Effect.provide(paired)),
  );
  it.effect("re-reads a waiting message's line on Pause and again on Resume", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const presence = yield* Presence.AvalonPresence;
      const tech = (yield* Provision.create(input(owner, []))).lead;
      const payload = JSON.stringify({ chatId: tech.ownerChatId, provenance: { _tag: "human" } });
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state)
        VALUES ('waiting-1', ${tech.orgId}, ${tech.agentId}, 'chat.message', 'P1', ${payload},
          0, 0, 'queued')`;
      const pause = (paused: boolean) =>
        Provision.setPaused({ by: owner, orgId: tech.orgId, agentId: tech.agentId, paused });
      const line = () =>
        presence.lines(tech.orgId, tech.ownerChatId).map((one) => [one.state, one.label]);

      yield* pause(true);
      assert.deepStrictEqual(line(), [["paused", "Waiting until it's resumed"]]);
      // Nothing claims the message here, as while Stop all is on: the line still stops saying paused.
      yield* pause(false);
      assert.deepStrictEqual(
        line().map(([state]) => state),
        ["starting"],
      );
      assert.notStrictEqual(line()[0]?.[1], "Waiting until it's resumed");
    }).pipe(Effect.provide(Presence.layer.pipe(Layer.provideMerge(paired)))),
  );
  it.effect("shows an agent's page and keeps an edited character's old version", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const tech = (yield* Provision.create(input(owner, []))).lead;
      yield* seedCharacters(tech.orgId);
      const target = { by: owner, orgId: tech.orgId, agentId: tech.agentId };
      const page = yield* ownerLevelAgentPage(target);
      assert.strictEqual(page.model.model, "claude-opus-4-6");
      assert.deepStrictEqual(page.runsOn, page.model);
      assert.isNull(page.modelNote);
      yield* sql`INSERT INTO avalon_wakeups (org_id, agent_id, wakeup_id, model, kind, started_at, status, event_ids, carry_json)
        VALUES (${tech.orgId}, ${tech.agentId}, 'agent-page-turn', ${page.model.model}, 'turn', 0, 'completed', '[]', NULL),
          (${tech.orgId}, ${tech.agentId}, 'agent-page-ping', ${page.model.model}, 'upkeep', 0, 'completed', '[]', NULL),
          (${tech.orgId}, ${tech.agentId}, 'agent-page-compact', ${page.model.model}, 'upkeep', 0, 'completed', '[]', '{"action":"compaction"}')`;
      yield* sql`INSERT INTO avalon_budget (org_id, day, lead_units) VALUES (${tech.orgId}, '1970-01-01', 5308)`;
      yield* sql`INSERT INTO avalon_budget_charges (org_id, wakeup_id, day, units, tokens_json)
        VALUES (${tech.orgId}, 'agent-page-turn', '1970-01-01', 100, '[]'),
          (${tech.orgId}, 'agent-page-ping', '1970-01-01', 3208, '[]'),
          (${tech.orgId}, 'agent-page-compact', '1970-01-01', 2000, '[]')`;
      assert.deepStrictEqual((yield* ownerLevelAgentPage(target)).usedThisMonth, {
        turns: 1,
        tokens: 5308,
      });
      assert.include(page.character?.body ?? "", "# Ada");
      // Each page lists the playbooks its area works by: code review is Ada's, not Social's.
      yield* seedPlaybooks(tech.orgId, (yield* AvalonIdentity).owner.personId);
      const reviewing = "Reviewing and merging code";
      const titles = (shown: AvalonAgentPage) => shown.playbooks.map((one) => one.title);
      assert.include(titles(yield* ownerLevelAgentPage(target)), reviewing);
      const social = (yield* Provision.create({
        ...input(owner, []),
        name: "Social",
        domain: "social",
      })).lead;
      const socialPage = yield* ownerLevelAgentPage({ ...target, agentId: social.agentId });
      assert.deepStrictEqual(titles(socialPage), ["Winning customers"]);
      // Avalon's part, named for Ada; hers starts empty, and the single field still carries it all.
      const avalon = page.avalonCharacter ?? "";
      assert.isTrue(avalon.startsWith("# Ada"));
      assert.strictEqual(page.ownCharacter, "");
      assert.strictEqual(page.character?.body, avalon);
      const edited = yield* ownerLevelSetCharacter({ ...target, body: "Dry and exact." });
      assert.strictEqual(edited.ownCharacter?.trim(), "Dry and exact.");
      assert.strictEqual(edited.avalonCharacter, avalon);
      assert.strictEqual(edited.character?.body, `${avalon}\n\nDry and exact.`);
      // An older page sends the single field back whole: Avalon's part is not stored as hers.
      const again = yield* ownerLevelSetCharacter({ ...target, body: edited.character!.body });
      assert.strictEqual(again.ownCharacter, edited.ownCharacter);
      const versions = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_doc_versions v
        JOIN avalon_docs r ON r.org_id = v.org_id AND r.record_id = v.record_id
        WHERE r.key = ${edited.character!.key}`;
      assert.strictEqual(versions[0]!.n, 2);
      // A long character is shown whole, so saving the page never drops its end.
      const long = `${"Invented rule. ".repeat(1_330)}The end.`;
      yield* sql`UPDATE avalon_doc_versions SET body = ${long}
        WHERE record_id = (SELECT record_id FROM avalon_docs WHERE key = ${edited.character!.key})
          AND version = (SELECT MAX(version) FROM avalon_doc_versions w
            WHERE w.record_id = avalon_doc_versions.record_id)`;
      const whole = yield* ownerLevelAgentPage(target);
      assert.isAbove(whole.character!.body.length, 20_000);
      assert.strictEqual(whole.character?.body, `${avalon}\n\n${long}`);
      assert.strictEqual(whole.ownCharacter, long);

      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('teammate', ${tech.orgId}, 'teammate', 'Teammate', '2026-11-09T00:00:00.000Z')`;
      const teammate = { _tag: "person", personId: AvalonPersonId.make("teammate") } as const;
      assert.strictEqual(
        yield* refusal(ownerLevelAgentPage({ ...target, by: teammate })),
        "not_found",
      );
      assert.strictEqual(
        yield* refusal(ownerLevelSetCharacter({ ...target, by: teammate, body: "Loud." })),
        "not_found",
      );
    }).pipe(
      Effect.provide(
        Layer.mock(AvalonLevelGate)({}).pipe(
          Layer.provideMerge(AvalonEventQueue.layer),
          Layer.provideMerge(paired),
        ),
      ),
    ),
  );
  it.effect(
    "lets anyone message a lead unless the owner restricts them, in a chat that is that person's own",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const repo = yield* Repository.AvalonChatRepository;
        const chats = yield* ChatService.AvalonChatService;
        const finance = (yield* Provision.create({
          ...input(owner, []),
          name: "Finance",
          domain: "finance",
          charter: "Private: chase the Acme invoice.",
        })).lead;
        const tech = (yield* Provision.create(input(owner, []))).lead;
        for (const name of ["Priya", "Sam"])
          yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
            VALUES (${name.toLowerCase()}, ${finance.orgId}, ${name.toLowerCase()}, ${name}, '2026-11-09T00:00:00.000Z')`;
        const priyaId = AvalonPersonId.make("priya");
        const priya = { _tag: "person", orgId: finance.orgId, personId: priyaId } as const;
        const on = { editor: owner, orgId: finance.orgId, agentId: finance.agentId };
        const member = (chatId: AvalonChatId) =>
          repo
            .listMembers({ orgId: finance.orgId, chatId })
            .pipe(
              Effect.map((members) =>
                members.find(
                  ({ principal }) => principal._tag === "person" && principal.personId === priyaId,
                ),
              ),
            );

        // Everyone of the company but its owner may message it, with no grant.
        const sam = AvalonPersonId.make("sam");
        const setReach = (personId: AvalonPersonId, restricted: boolean, editor = on.editor) =>
          Provision.reachSet({
            editor,
            orgId: finance.orgId,
            a: { kind: "person", personId },
            b: { kind: "agent", agentId: finance.agentId },
            restricted,
          });
        // Every live agent she may message is hers to start, with no chat yet.
        const startable = (personId: AvalonPersonId) =>
          Effect.map(
            Provision.messageable({ _tag: "person", orgId: finance.orgId, personId }),
            (rows) => rows.map((row) => row.agentId),
          );
        assert.sameDeepMembers(
          [...(yield* Provision.messageable(priya))],
          [
            { ...finance, name: "Finance" },
            { ...tech, name: tech.name },
          ].map(({ orgId, agentId, name }) => ({
            orgId,
            agentId,
            name,
            intro: "",
            ownerName: "Owner",
          })),
        );
        yield* setReach(sam, true);
        assert.deepStrictEqual(yield* startable(sam), [tech.agentId]);
        yield* setReach(sam, false);
        yield* sql`UPDATE avalon_agents SET retired_at = '2026-11-10T00:00:00.000Z' WHERE agent_id = ${tech.agentId}`;
        assert.deepStrictEqual(yield* startable(priyaId), [finance.agentId]);
        assert.include(yield* chats.createDirect(priya, tech).pipe(Effect.flip), {
          reason: "not_allowed",
        });
        yield* sql`UPDATE avalon_agents SET retired_at = NULL WHERE agent_id = ${tech.agentId}`;
        // Her chat with it is there once she starts it.
        assert.deepStrictEqual(yield* Provision.contacts(priya), []);
        yield* chats.createDirect(priya, finance);
        const [contact] = yield* Provision.contacts(priya);
        assert.isDefined(contact);
        // What a teammate is told about the lead: never its charter, domain, model or work.
        assert.deepStrictEqual(contact, {
          orgId: finance.orgId,
          agentId: finance.agentId,
          name: "Finance",
          intro: "",
          chatId: contact.chatId,
          // The owner runs the machine and can read this chat; the teammate is told so.
          ownerName: "Owner",
        });
        // Her own chat with it: the owner is not in it, and she doesn't hold the owner's role.
        assert.notStrictEqual(contact.chatId, finance.ownerChatId);
        assert.sameDeepMembers(
          (yield* repo.listMembers({ orgId: finance.orgId, chatId: contact.chatId })).map(
            ({ principal, role, leftAt }) => ({ principal, role, leftAt }),
          ),
          [
            {
              principal: { _tag: "agent", agentId: finance.agentId },
              role: "member",
              leftAt: null,
            },
            { principal: { _tag: "person", personId: priyaId }, role: "member", leftAt: null },
          ],
        );
        // The lead may talk there and no more; in a chat nobody placed it in, it stays silent.
        assert.strictEqual(
          yield* AvalonLevels.effectiveLevel({ ...finance, chatId: contact.chatId }),
          "L1",
        );
        // Letting her when nothing restricts her, or her asking again, gives the same chat.
        const before = yield* counts;
        yield* setReach(priyaId, false);
        assert.strictEqual((yield* chats.createDirect(priya, finance)).chatId, contact.chatId);
        assert.deepStrictEqual(yield* counts, before);
        // Any other lead is hers to message too.
        yield* chats.createDirect(priya, tech);

        yield* Provision.update({ ...on, fields: { intro: " Handles invoices. " } });
        assert.strictEqual(
          (yield* Provision.contacts(priya)).find((lead) => lead.agentId === finance.agentId)
            ?.intro,
          "Handles invoices.",
        );
        assert.strictEqual(
          (yield* Provision.profiles((yield* AvalonIdentity).owner)).find(
            (lead) => lead.agentId === finance.agentId,
          )?.intro,
          "Handles invoices.",
        );

        // Only the owner, and only for a live lead of theirs and a person of the org.
        const teammate = { _tag: "person", personId: priyaId } as const;
        for (const editor of [teammate, session(AuthStandardClientScopes.slice(1))]) {
          assert.strictEqual(yield* refusal(setReach(priyaId, true, editor)), "not_owner");
        }
        yield* sql`UPDATE avalon_agents SET owner_person_id = 'sam' WHERE agent_id = ${tech.agentId}`;

        // Restricted before she wrote anything: the chat leaves her list, both ways.
        yield* setReach(priyaId, true);
        assert.isTrue(
          (yield* Provision.contacts(priya)).every((one) => one.agentId !== finance.agentId),
        );
        assert.isNotNull((yield* member(contact.chatId))?.leftAt);
        assert.include(yield* chats.createDirect(priya, finance).pipe(Effect.flip), {
          reason: "not_allowed",
        });
        // Lifted: the same chat, hers to write in.
        yield* setReach(priyaId, false);
        assert.strictEqual(
          (yield* Provision.contacts(priya)).find((one) => one.agentId === finance.agentId)?.chatId,
          contact.chatId,
        );
        assert.include(yield* member(contact.chatId), { role: "member", leftAt: null });

        const say = (id: string) =>
          chats.send(priya, {
            chatId: contact.chatId,
            clientMessageId: id as never,
            body: "Is the invoice out?",
          });
        yield* say("one");
        yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, dedupe_key, received_at, queued_at)
          VALUES ('waiting', ${finance.orgId}, ${finance.agentId}, 'chat.message', 'P1',
            ${JSON.stringify({ chatId: contact.chatId })}, 'waiting', 0, 0)`;
        // Restricted after she wrote: what waited is dropped, and the chat is hers to read only.
        yield* setReach(priyaId, true);
        assert.deepStrictEqual(
          yield* sql`SELECT state FROM avalon_events WHERE event_id = 'waiting'`,
          [{ state: "expired" }],
        );
        assert.include(yield* member(contact.chatId), { role: "guest", leftAt: null });
        assert.include(yield* say("two").pipe(Effect.flip), { reason: "not_allowed" });
        assert.lengthOf(
          (yield* chats.history(priya, { chatId: contact.chatId, beforeSeq: 100, limit: 10 }))
            .messages,
          1,
        );
        assert.isTrue(
          (yield* Provision.contacts(priya)).every((one) => one.agentId !== finance.agentId),
        );
        yield* setReach(priyaId, false);
        assert.include(yield* member(contact.chatId), { role: "member", leftAt: null });
        yield* say("three");

        const queue = (id: string) =>
          sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, dedupe_key, received_at, queued_at)
            VALUES (${id}, ${finance.orgId}, ${finance.agentId}, 'chat.message', 'P1',
              ${JSON.stringify({ chatId: contact.chatId })}, ${id}, 0, 0)`;
        // A co-owner is never restricted: refused, and nothing is dropped or closed.
        yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE person_id = ${priyaId}`;
        yield* queue("co-owner-waits");
        assert.strictEqual(yield* refusal(setReach(priyaId, true)), "conflict");
        assert.include(yield* member(contact.chatId), { role: "member", leftAt: null });
        assert.deepStrictEqual(
          yield* sql`SELECT state FROM avalon_events WHERE event_id = 'co-owner-waits'`,
          [{ state: "queued" }],
        );
        yield* say("as-co-owner");
        // The team agent is restricted like any other: the restriction is the owner's word.
        yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = ${priyaId}`;
        yield* sql`INSERT INTO avalon_team_agents (org_id, agent_id, set_by, set_at)
          VALUES (${finance.orgId}, ${finance.agentId}, ${finance.ownerPersonId}, 0)`;
        yield* setReach(priyaId, true);
        assert.include(yield* member(contact.chatId), { role: "guest", leftAt: null });
        assert.include(yield* say("restricted").pipe(Effect.flip), { reason: "not_allowed" });
        // Settings' list: the pair that binds, and only she may still be restricted.
        const reach = yield* Provision.reachList({ editor: owner, orgId: finance.orgId });
        assert.deepStrictEqual(reach.restrictable, [priyaId]);
        assert.deepStrictEqual(
          reach.limits.map(({ one, other }) => [one, other]),
          [
            [
              { kind: "agent", agentId: finance.agentId },
              { kind: "person", personId: priyaId },
            ],
          ],
        );
        yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE person_id = ${priyaId}`;
        assert.deepStrictEqual(
          yield* Provision.reachList({ editor: owner, orgId: finance.orgId }),
          {
            limits: [],
            restrictable: [],
          },
        );
      }).pipe(Effect.provide(paired)),
  );

  it.effect(
    "retiring an agent closes its questions with the reason; restoring reopens only those",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const ada = (yield* Provision.create(input(owner, []))).lead;
        const finance = (yield* Provision.create({
          ...input(owner, []),
          name: "Finance",
          domain: "finance",
        })).lead;
        const { orgId } = finance;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('meera', ${orgId}, 'meera', 'Meera', '2026-11-09T00:00:00.000Z')`;
        const ask = (id: string, agentId: AvalonAgentId, state: string, closedAt: number | null) =>
          sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id, chat_id, kind,
            question, safe, asked_at, due_at, act_at, state, closed_at)
          VALUES (${id}, ${orgId}, ${agentId}, 'meera', ${finance.ownerChatId}, 'text',
            'Invented?', 0, 0, 1000, 1000, ${state}, ${closedAt})`;
        yield* ask("q-open", finance.agentId, "open", null);
        yield* ask("q-answered", finance.agentId, "answered", 500);
        yield* ask("q-withdrawn", finance.agentId, "withdrawn", 600);
        yield* ask("q-ada", ada.agentId, "open", null);
        const states = sql<{ id: string; state: string; due: number }>`SELECT question_id AS id,
          state, due_at AS due FROM avalon_questions ORDER BY question_id`;

        yield* TestClock.adjust("1 minute");
        yield* Provision.retireOnHost(finance.agentId);
        assert.deepStrictEqual(
          (yield* states).map((row) => [row.id, row.state]),
          [
            ["q-ada", "open"],
            ["q-answered", "answered"],
            ["q-open", "withdrawn"],
            ["q-withdrawn", "withdrawn"],
          ],
        );
        yield* TestClock.adjust("1 day");
        yield* Provision.restoreOnHost(finance.agentId);
        const after = yield* states;
        assert.deepStrictEqual(
          after.map((row) => [row.id, row.state]),
          [
            ["q-ada", "open"],
            ["q-answered", "answered"],
            ["q-open", "open"],
            ["q-withdrawn", "withdrawn"],
          ],
        );
        // Reopened with a fresh day: nothing is taken or raised before the person has one.
        assert.isAbove(
          after.find((row) => row.id === "q-open")!.due,
          yield* Clock.currentTimeMillis,
        );
      }).pipe(Effect.provide(paired)),
  );

  const teamOf = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const ada = (yield* Provision.create(input(owner, []))).lead;
    const chief = (yield* Provision.create({
      ...input(owner, []),
      name: "Chief of staff",
      domain: "operations",
    })).lead;
    const { orgId } = chief;
    // Dev, a member signed in on a phone, talks to the team agent.
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('dev', ${orgId}, 'dev', 'Dev', '2026-11-09T00:00:00.000Z', 'member')`;
    yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
      VALUES ('dev-phone', ${orgId}, 'dev', 0)`;
    yield* Provision.setTeamAgent({ editor: owner, orgId, agentId: chief.agentId });
    const dev = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("dev") };
    const contacts = Provision.contacts(dev).pipe(
      Effect.map((rows) => rows.map((row) => row.name)),
    );
    assert.deepStrictEqual(yield* contacts, ["Chief of staff"]);
    return { sql, ada, chief, orgId, contacts };
  });

  it.effect("retiring the team agent without naming the next is refused", () =>
    Effect.gen(function* () {
      const { sql, chief, ada, orgId, contacts } = yield* teamOf;
      // Switching to an agent restricted from Dev goes on: no chat is opened for him.
      yield* Provision.reachSet({
        editor: owner,
        orgId,
        a: { kind: "person", personId: AvalonPersonId.make("dev") },
        b: { kind: "agent", agentId: ada.agentId },
        restricted: true,
      });
      const chatsOfDev = sql`SELECT c.chat_id FROM avalon_chats c
        JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
          AND m.person_id = 'dev' AND m.left_at IS NULL
        ORDER BY c.chat_id`;
      const before = yield* chatsOfDev;
      yield* Provision.setTeamAgent({ editor: owner, orgId, agentId: ada.agentId });
      assert.strictEqual(yield* Provision.teamAgent(orgId), ada.agentId);
      assert.deepStrictEqual(yield* chatsOfDev, before);
      yield* Provision.setTeamAgent({ editor: owner, orgId, agentId: chief.agentId });
      assert.strictEqual(yield* refusal(Provision.retireOnHost(chief.agentId)), "conflict");
      assert.strictEqual(
        yield* refusal(
          Provision.retire({
            by: owner,
            orgId,
            agentId: chief.agentId,
            nextTeamAgentId: chief.agentId,
          }),
        ),
        "not_found",
      );
      // Another agent retires as before.
      yield* Provision.retireOnHost(ada.agentId);
      assert.deepStrictEqual(yield* contacts, ["Chief of staff"]);
      assert.strictEqual((yield* Provision.teamAgent(orgId)) ?? "", chief.agentId);
    }).pipe(Effect.provide(paired)),
  );

  it.effect("with the next named, teammates' chats point at it", () =>
    Effect.gen(function* () {
      const { sql, chief, ada, orgId, contacts } = yield* teamOf;
      const retired = yield* Provision.retire({
        by: owner,
        orgId,
        agentId: chief.agentId,
        nextTeamAgentId: ada.agentId,
      });
      assert.strictEqual(retired._tag, "retired");
      assert.strictEqual(yield* Provision.teamAgent(orgId), ada.agentId);
      assert.deepStrictEqual(yield* contacts, ["Ada"]);
      // Switching closes no one's chat: the retired agent only leaves the list.
      assert.deepStrictEqual(
        yield* sql`SELECT m.left_at IS NOT NULL AS gone FROM avalon_chats c
          JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
            AND m.person_id = 'dev'
          WHERE c.direct_key = ${`dev:${chief.agentId}`}`,
        [{ gone: 0 }],
      );
    }).pipe(Effect.provide(paired)),
  );

  it.effect(
    "auto-sets the first Chief of staff on an empty org as Team agent without overwriting an existing one",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const identity = yield* AvalonIdentity;
        const { orgId } = identity.owner;
        // A teammate signed in before the first Chief is created receives a direct chat automatically.
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES ('dev', ${orgId}, 'dev', 'Dev', '2026-11-09T00:00:00.000Z', 'member')`;
        yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
          VALUES ('dev-phone', ${orgId}, 'dev', 0)`;

        const chief = (yield* Provision.create({
          ...input(owner, []),
          name: "Chief of staff",
          domain: "chief-of-staff",
        })).lead;
        assert.strictEqual(yield* Provision.teamAgent(orgId), chief.agentId);
        const chiefPage = yield* ownerLevelAgentPage({
          by: owner,
          orgId,
          agentId: chief.agentId,
        });
        assert.isTrue(chiefPage.teamAgent);
        const dev = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("dev") };
        assert.deepStrictEqual(
          (yield* Provision.contacts(dev)).map((row) => row.agentId),
          [chief.agentId],
        );

        // Creating a second Chief does not overwrite the existing Team agent.
        const secondChief = (yield* Provision.create({
          ...input(owner, []),
          name: "Deputy Chief",
          domain: "chief",
        })).lead;
        assert.strictEqual(yield* Provision.teamAgent(orgId), chief.agentId);
        const secondPage = yield* ownerLevelAgentPage({
          by: owner,
          orgId,
          agentId: secondChief.agentId,
        });
        assert.isFalse(secondPage.teamAgent);
      }).pipe(
        Effect.provide(
          levelGateLayer.pipe(
            Layer.provideMerge(AvalonEventQueue.layer),
            Layer.provideMerge(paired),
          ),
        ),
      ),
  );

  it.effect(
    "does not mark a first specialist as Team agent, nor auto-set Chief once another live agent exists",
    () =>
      Effect.gen(function* () {
        const { orgId } = (yield* AvalonIdentity).owner;
        const specialist = (yield* Provision.create({
          ...input(owner, []),
          name: "Finance",
          domain: "finance",
        })).lead;
        assert.isNull(yield* Provision.teamAgent(orgId));
        const specialistPage = yield* ownerLevelAgentPage({
          by: owner,
          orgId,
          agentId: specialist.agentId,
        });
        assert.isFalse(specialistPage.teamAgent);

        // A Chief created after a specialist is already live does not auto-claim Team agent.
        const chief = (yield* Provision.create({
          ...input(owner, []),
          name: "Chief of staff",
          domain: "chief-of-staff",
        })).lead;
        assert.isNull(yield* Provision.teamAgent(orgId));
        const chiefPage = yield* ownerLevelAgentPage({
          by: owner,
          orgId,
          agentId: chief.agentId,
        });
        assert.isFalse(chiefPage.teamAgent);

        // If a Team agent is set explicitly, creating another Chief never overwrites it.
        yield* Provision.setTeamAgent({ editor: owner, orgId, agentId: specialist.agentId });
        yield* Provision.create({
          ...input(owner, []),
          name: "Second Chief",
          domain: "chief",
        });
        assert.strictEqual(yield* Provision.teamAgent(orgId), specialist.agentId);
      }).pipe(
        Effect.provide(
          levelGateLayer.pipe(
            Layer.provideMerge(AvalonEventQueue.layer),
            Layer.provideMerge(paired),
          ),
        ),
      ),
  );

  it.effect(
    "an Agents holder sees and undoes what an agent changed, except what they can't open",
    () => {
      const fileLayer = Provision.layer.pipe(
        Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })),
        Layer.provideMerge(
          ServerSettings.layerTest({
            providerInstances: {
              [ProviderInstanceId.make("work")]: { driver: ProviderDriverKind.make("claudeAgent") },
              [ProviderInstanceId.make("mine")]: { driver: ProviderDriverKind.make("codex") },
            },
          }),
        ),
      );
      const filePaired = Layer.effectDiscard(pairSession("phone")).pipe(
        Layer.provideMerge(fileLayer),
      );
      return Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { owner: hostOwner } = yield* AvalonIdentity;
        const orgId = hostOwner.orgId;
        const tech = (yield* Provision.create(input(owner, []))).lead;
        const bobId = AvalonPersonId.make("bob");
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
          VALUES (${bobId}, ${orgId}, 'bob', 'Bob', '2026-11-09T00:00:00.000Z')`;
        yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
          VALUES (${orgId}, ${bobId}, 'agents', '', ${hostOwner.personId}, 1)`;
        const bob = { _tag: "person", personId: bobId } as const;

        const agentWriter = {
          actor: { _tag: "agent", agentId: tech.agentId },
          via: "lead",
          askedBy: hostOwner.personId,
        } as const;
        const ownerWriter = {
          actor: { _tag: "person", personId: hostOwner.personId },
          via: "owner",
          askedBy: hostOwner.personId,
        } as const;

        // Sensitive owner-only doc edited by the agent.
        const secretDoc = (yield* createDoc(orgId, agentWriter, {
          originKey: "manual:secret-board-payroll",
          title: "Board Payroll Secret",
          owner: { _tag: "person", personId: hostOwner.personId },
          sensitive: true,
        })).row;
        yield* updateDoc(orgId, agentWriter, secretDoc.key, {
          title: "Board Payroll Revised",
        });

        // Sensitive owner-only doc edited by the agent and later scrubbed + shared with the team.
        const openedSecretDoc = (yield* createDoc(orgId, agentWriter, {
          originKey: "manual:scrubbed-secret-doc",
          title: "Secret Acquisition Target",
          owner: { _tag: "person", personId: hostOwner.personId },
          sensitive: true,
        })).row;
        yield* updateDoc(orgId, agentWriter, openedSecretDoc.key, {
          title: "Clean Team Brief",
        });
        yield* updateDoc(orgId, ownerWriter, openedSecretDoc.key, {
          sensitive: false,
          team: true,
        });

        // Visible team doc edited by the agent.
        const openDoc = (yield* createDoc(orgId, agentWriter, {
          originKey: "manual:team-notes",
          title: "Team Notes",
          owner: { _tag: "person", personId: bobId },
        })).row;
        yield* updateDoc(orgId, agentWriter, openDoc.key, {
          title: "Team Notes Updated",
        });

        // Sensitive owner-only playbook and team-visible playbook.
        yield* createDoc(orgId, ownerWriter, {
          originKey: "manual:secret-playbook",
          title: "Secret M&A Playbook",
          owner: { _tag: "person", personId: hostOwner.personId },
          category: "playbook",
          sensitive: true,
        });
        const openPlaybook = (yield* createDoc(orgId, ownerWriter, {
          originKey: "manual:open-playbook",
          title: "Team Standup Playbook",
          owner: { _tag: "person", personId: hostOwner.personId },
          category: "playbook",
        })).row;
        yield* updateDoc(orgId, ownerWriter, openPlaybook.key, { team: true });

        // Live company connection (owner-only; Bob has no connections handover yet).
        yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind,
            url, url_host, auth, reach, teammates_allowed, state, account_label, created_at, updated_at)
          VALUES (${orgId}, 'conn-bank', 'google', 'Secret Bank', 'builtin', NULL,
            'gmail.googleapis.com', 'oauth', 'closed', 0, 'active', 'ceo-private@example.com', 1, 1),
          (${orgId}, 'conn-stats', 'posthog', 'PostHog', 'remote', 'https://stats.example/mcp',
            'stats.example', 'none', 'open', 1, 'active', NULL, 2, 2)`;

        const [secretSeq] = yield* sql<{ seq: number }>`SELECT seq FROM avalon_doc_changes
          WHERE org_id = ${orgId} AND record_id = ${secretDoc.recordId} AND kind = 'updated'
          ORDER BY seq DESC LIMIT 1`;
        const [openSeq] = yield* sql<{ seq: number }>`SELECT seq FROM avalon_doc_changes
          WHERE org_id = ${orgId} AND record_id = ${openDoc.recordId} AND kind = 'updated'
          ORDER BY seq DESC LIMIT 1`;
        const [scrubbedSeq] = yield* sql<{ seq: number }>`SELECT seq FROM avalon_doc_changes
          WHERE org_id = ${orgId} AND record_id = ${openedSecretDoc.recordId}
            AND actor_kind = 'agent' AND kind = 'updated' ORDER BY seq DESC LIMIT 1`;

        // Owner sees everything (including old/new title fields) and can undo.
        const ownerPage = yield* ownerLevelAgentPage({ by: owner, orgId, agentId: tech.agentId });
        assert.include(
          ownerPage.changed.map((c) => c.key),
          secretDoc.key,
        );
        assert.isTrue(ownerPage.changed.find((c) => c.key === secretDoc.key)?.undo);
        const ownerOpenedChange = ownerPage.changed.find(
          (c) => c.key === openedSecretDoc.key && c.kind === "updated",
        );
        assert.deepStrictEqual(ownerOpenedChange?.fields, [
          { field: "title", from: "Secret Acquisition Target", to: "Clean Team Brief" },
        ]);
        assert.include(
          ownerPage.playbooks.map((p) => p.title),
          "Secret M&A Playbook",
        );
        assert.strictEqual(ownerPage.connections.length, 2);

        // Bob (Agents handover only) sees all of it but what he can't open.
        const bobPage = yield* ownerLevelAgentPage({ by: bob, orgId, agentId: tech.agentId });
        assert.notInclude(
          bobPage.changed.map((c) => c.key),
          secretDoc.key,
        );
        const bobOpenedChange = bobPage.changed.find(
          (c) => c.key === openedSecretDoc.key && c.kind === "updated",
        );
        assert.isDefined(bobOpenedChange);
        assert.strictEqual(bobOpenedChange?.title, "Clean Team Brief");
        assert.isEmpty(bobOpenedChange?.fields);
        assert.isFalse(bobOpenedChange?.undo);
        assert.notInclude(JSON.stringify(bobPage), "Secret Acquisition Target");
        const bobOpenChange = bobPage.changed.find(
          (c) => c.key === openDoc.key && c.kind === "updated",
        );
        assert.isDefined(bobOpenChange);
        assert.deepStrictEqual(bobOpenChange?.fields, [
          { field: "title", from: "Team Notes", to: "Team Notes Updated" },
        ]);
        assert.isTrue(bobOpenChange?.undo);
        assert.notInclude(
          bobPage.playbooks.map((p) => p.title),
          "Secret M&A Playbook",
        );
        assert.include(
          bobPage.playbooks.map((p) => p.title),
          "Team Standup Playbook",
        );
        assert.deepStrictEqual(
          bobPage.connections.map((one) => one.label),
          ["PostHog"],
        );

        // Bob undoes the open doc's change, and neither the secret doc's nor the scrubbed one's.
        const undoSecret = yield* ownerLevelUndoChange({
          by: bob,
          orgId,
          agentId: tech.agentId,
          seq: secretSeq!.seq,
        }).pipe(Effect.flip);
        assert.propertyVal(undoSecret, "reason", "not_found");
        const undoScrubbed = yield* ownerLevelUndoChange({
          by: bob,
          orgId,
          agentId: tech.agentId,
          seq: scrubbedSeq!.seq,
        }).pipe(Effect.flip);
        assert.propertyVal(undoScrubbed, "reason", "not_allowed");
        yield* ownerLevelUndoChange({
          by: bob,
          orgId,
          agentId: tech.agentId,
          seq: openSeq!.seq,
        });
        const titles = yield* sql<{ title: string }>`SELECT title FROM avalon_docs
          WHERE org_id = ${orgId} AND record_id IN (${openDoc.recordId}, ${openedSecretDoc.recordId})
          ORDER BY title`;
        assert.deepStrictEqual(
          titles.map((one) => one.title),
          ["Clean Team Brief", "Team Notes"],
        );

        const [afterRefused] = yield* sql<{ title: string }>`SELECT title FROM avalon_docs
          WHERE org_id = ${orgId} AND record_id = ${secretDoc.recordId}`;
        assert.strictEqual(afterRefused?.title, "Board Payroll Revised");

        // Granting Connections handover lets Bob see connections on the agent page, still no secret docs.
        yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
          VALUES (${orgId}, ${bobId}, 'connections', '', ${hostOwner.personId}, 2)`;
        const bobWithConns = yield* ownerLevelAgentPage({ by: bob, orgId, agentId: tech.agentId });
        assert.strictEqual(bobWithConns.connections.length, 2);

        // Owner can still undo the secret doc edit.
        yield* ownerLevelUndoChange({
          by: owner,
          orgId,
          agentId: tech.agentId,
          seq: secretSeq!.seq,
        });
        const [afterOwnerUndo] = yield* sql<{ title: string }>`SELECT title FROM avalon_docs
          WHERE org_id = ${orgId} AND record_id = ${secretDoc.recordId}`;
        assert.strictEqual(afterOwnerUndo?.title, "Board Payroll Secret");
      }).pipe(
        Effect.provide(
          levelGateLayer.pipe(
            Layer.provideMerge(AvalonEventQueue.layer),
            Layer.provideMerge(filePaired),
          ),
        ),
      );
    },
  );

  it.effect(
    "retiring an agent closes its sealed approval choices and model-change cards targeting it, even after restore",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const chat = yield* ChatService.AvalonChatService;
        const repo = yield* Repository.AvalonChatRepository;
        const { owner } = yield* AvalonIdentity;
        const orgId = owner.orgId;
        const finance = (yield* Provision.create({
          ...input(owner, []),
          name: "Finance",
          domain: "finance",
        })).lead;
        const tech = (yield* Provision.create({
          ...input(owner, []),
          name: "Tech",
          domain: "tech",
        })).lead;
        const threadOf = (id: string) => `${STORED_ID.host}${id}` as never;
        for (const lead of [finance, tech]) {
          yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at)
            VALUES (${threadOf(lead.agentId)}, ${orgId}, ${lead.agentId}, '2026-11-01T00:00:00.000Z')`;
        }
        yield* sql`UPDATE avalon_leads SET thread_id = ${STORED_ID.host} || agent_id WHERE org_id = ${orgId}`;
        // 1. Sealed approval card issued by Finance (create another agent).
        yield* askAgentCard(
          {
            orgId,
            agentId: finance.agentId,
            ownerPersonId: owner.personId,
            threadId: threadOf(finance.agentId),
          },
          owner.personId,
          {
            clientMessageId: "test:retire:create",
            question: "Create Legal?",
            detail: "Finance wants to create Legal.",
            whileOpen: "Nothing changes until you choose.",
            plans: [
              {
                kind: "agent_create",
                request: "w-1:create",
                name: "Legal",
                domain: "legal",
                charter: "Legal",
                create: true,
              },
              {
                kind: "agent_create",
                request: "w-1:create",
                name: "Legal",
                domain: "legal",
                charter: "Legal",
                create: false,
              },
            ],
            actions: [
              { label: "Create", line: "Legal is created" },
              { label: "Not now", line: "No new agent" },
            ],
          },
        );
        // 2. Model-change card issued by Tech targeting Finance.
        yield* askAgentCard(
          {
            orgId,
            agentId: tech.agentId,
            ownerPersonId: owner.personId,
            threadId: threadOf(tech.agentId),
          },
          owner.personId,
          {
            clientMessageId: "test:retire:model",
            question: "Run Finance on another model?",
            detail: "Change model for Finance.",
            whileOpen: "Nothing changes until you choose.",
            plans: [
              {
                kind: "agent_create",
                request: "w-2:model",
                name: "Finance",
                domain: "finance",
                charter: "",
                agentId: finance.agentId,
                model: tech.model,
                create: true,
              },
              {
                kind: "agent_create",
                request: "w-2:model",
                name: "Finance",
                domain: "finance",
                charter: "",
                agentId: finance.agentId,
                model: tech.model,
                create: false,
              },
            ],
            actions: [
              { label: "Change", line: "Model changed" },
              { label: "Not now", line: "Stays as is" },
            ],
          },
        );
        const before = yield* repo.listOpenWaiting(owner);
        assert.lengthOf(before, 2);

        yield* Provision.retire({ by: owner, orgId, agentId: finance.agentId });

        // Both sealed approval choices closed and removed from Waiting.
        assert.lengthOf(yield* repo.listOpenWaiting(owner), 0);
        const openWidgets = yield* sql`SELECT widget_id FROM avalon_widgets
          WHERE org_id = ${orgId} AND closed_at IS NULL AND type = 'choice'`;
        assert.lengthOf(openWidgets, 0);
        // Stale taps fail even after restore.
        yield* Provision.restore({ by: owner, orgId, agentId: finance.agentId });
        for (const item of before) {
          const result = yield* chat
            .act(owner, {
              widgetId: item.widgetId!,
              revision: 1,
              actionId: "choose",
              value: "option-1",
              clientActionId: `stale:${item.widgetId}`,
            })
            .pipe(Effect.flip);
          assert.strictEqual(result._tag, "AvalonChatError");
        }
      }).pipe(
        Effect.provide(
          levelGateLayer.pipe(
            Layer.provideMerge(AvalonEventQueue.layer),
            Layer.provideMerge(paired),
          ),
        ),
      ),
  );
});
