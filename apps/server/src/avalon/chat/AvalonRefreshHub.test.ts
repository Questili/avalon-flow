// oxlint-disable effecttsgo/node-builtin-import -- the guard reads source files synchronously, outside any Effect.
import { assert, describe, it } from "@effect/vitest";
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import { AvalonChatError, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AvalonConnectionId, type AvalonMyMailbox } from "@t3tools/contracts/avalonConnections";
import { AVALON_STREAMS } from "@t3tools/contracts/avalonRefresh";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Tracer from "effect/Tracer";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { AvalonConnections } from "../connections/ConnectionsService.ts";
import * as Provision from "../lead/AvalonLeadProvision.ts";
import { newCompanyProfileJson, setProfile } from "../work/companyProfile.ts";
import { AvalonChatService } from "./AvalonChatServiceKey.ts";
import { AvalonIdentity } from "./AvalonIdentity.ts";
import * as RefreshHub from "./AvalonRefreshHub.ts";
import { subscribeRefreshes } from "./refreshes.ts";

const layer = Provision.layer.pipe(
  Layer.provideMerge(RefreshHub.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerSettings.layerTest({})),
);
const paired = Layer.effectDiscard(pairSession("phone")).pipe(Layer.provideMerge(layer));
const owner: Provision.LeadCreator = {
  _tag: "session",
  session: {
    sessionId: AuthSessionId.make("phone"),
    subject: "phone",
    method: "bearer-access-token",
    scopes: AuthStandardClientScopes,
  },
};
const lead = (name: string, domain: string) => ({
  creator: owner,
  name,
  domain,
  charter: "",
  model: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-4-6" },
});
const watch = (orgId: AvalonOrgId) =>
  Effect.gen(function* () {
    const hub = yield* RefreshHub.AvalonRefreshHub;
    const queue = yield* Stream.toQueue(hub.changes(orgId), { capacity: "unbounded" });
    return { queue, first: yield* Queue.take(queue) };
  });

describe("AvalonRefreshHub", () => {
  it.effect("moves a topic once per commit, and not for a rollback or another org", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { touch } = yield* RefreshHub.AvalonRefreshObserver;
      const orgId = AvalonOrgId.make("org");
      const { queue, first } = yield* watch(orgId);
      assert.strictEqual(first.company, 0);
      yield* sql
        .withTransaction(touch(orgId, "company").pipe(Effect.andThen(Effect.fail("rollback"))))
        .pipe(Effect.flip);
      yield* touch(AvalonOrgId.make("other"), "company");
      yield* sql.withTransaction(
        Effect.all([touch(orgId, "company"), touch(orgId, "company"), touch(orgId, "memory")]),
      );
      yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
      const next = yield* Queue.take(queue);
      assert.deepInclude(next, { company: 1, memory: 1, people: 0 });
      assert.strictEqual(yield* Queue.size(queue), 0);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("turns a burst of hundreds of commits into one change", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { touch } = yield* RefreshHub.AvalonRefreshObserver;
      const orgId = AvalonOrgId.make("org");
      const { queue } = yield* watch(orgId);
      for (let row = 0; row < 300; row += 1)
        yield* sql.withTransaction(touch(orgId, row % 2 === 0 ? "memory" : "recipes"));
      yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
      assert.deepInclude(yield* Queue.take(queue), { memory: 150, recipes: 150 });
      assert.strictEqual(yield* Queue.size(queue), 0);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect(
    "tells a teammate only about their own lead list, people, the time zone, the stop switch, the chart rule moving and what needs attention, never the owner's reads",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { owner: me } = yield* AvalonIdentity;
        const finance = (yield* Provision.create(lead("Finance", "finance"))).lead;
        const tech = (yield* Provision.create(lead("Tech", "engineering"))).lead;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
          VALUES ('priya', ${me.orgId}, 'priya', 'Priya', '2026-11-09T00:00:00.000Z')`;
        const priya = { ...me, personId: AvalonPersonId.make("priya") };
        // She already has her chat with Finance, as anyone may.
        yield* (yield* AvalonChatService).createDirect(priya, finance);
        // A company created now, its country not chosen yet.
        yield* sql`INSERT INTO avalon_company_profile (org_id, profile_json, rev, updated_at,
            updated_by_kind, updated_by_id)
          VALUES (${me.orgId}, ${yield* newCompanyProfileJson}, 1, 0, 'person', ${me.personId})`;
        const hub = yield* RefreshHub.AvalonRefreshHub;
        const boot = hub.bootFor(priya.personId);
        const ownerSees = yield* Stream.toQueue(subscribeRefreshes([me], { orgId: me.orgId }), {
          capacity: "unbounded",
        });
        const priyaSees = yield* Stream.toQueue(subscribeRefreshes([priya], { orgId: me.orgId }), {
          capacity: "unbounded",
        });
        const start = yield* Queue.take(ownerSees);
        assert.strictEqual(start.pins, 0);
        assert.deepStrictEqual(yield* Queue.take(priyaSees), {
          timeZone: 0,
          people: 0,
          bell: 0,
          leads: 0,
          pulse: 0,
          stop: 0,
          visualHosts: 0,
          pins: 0,
          scheduled: 0,
          company: 0,
          boot,
          streams: AVALON_STREAMS,
        });

        // A browser that becomes someone else's reconnects to the same numbers, counted for them: the
        // run names the person, so it reads again who is signed in.
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
          VALUES ('nina', ${me.orgId}, 'nina', 'Nina', '2026-11-09T00:00:00.000Z')`;
        const nina = { ...me, personId: AvalonPersonId.make("nina") };
        const ninaHears = yield* Stream.runHead(subscribeRefreshes([nina], { orgId: me.orgId }));
        const { boot: ninaRun, ...ninaNumbers } = Option.getOrThrow(ninaHears);
        const { boot: priyaRun, ...priyaNumbers } = Option.getOrThrow(
          yield* Stream.runHead(subscribeRefreshes([priya], { orgId: me.orgId })),
        );
        assert.deepStrictEqual(ninaNumbers, priyaNumbers);
        assert.strictEqual(priyaRun, boot);
        assert.notStrictEqual(ninaRun, boot);

        // Things only the owner reads: the company, and a lead's charter.
        yield* setProfile(
          me.orgId,
          { _tag: "person", personId: me.personId },
          { legalName: "Acme Tools" },
          0,
        );
        yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
        yield* Provision.update({
          editor: owner,
          orgId: me.orgId,
          agentId: tech.agentId,
          fields: { charter: "Private: the Acme migration." },
        });
        yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
        assert.deepInclude(yield* Queue.take(ownerSees), {
          company: (start.company ?? 0) + 1,
          leads: start.leads,
        });
        assert.deepInclude(yield* Queue.take(ownerSees), { leads: (start.leads ?? 0) + 1 });
        // The owner restricts Priya from Finance: her chat with it closes and her list changed, so
        // hers is the next thing she hears.
        yield* Provision.reachSet({
          editor: owner,
          orgId: me.orgId,
          a: { kind: "person", personId: priya.personId },
          b: { kind: "agent", agentId: finance.agentId },
          restricted: true,
        });
        yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
        const moved = {
          timeZone: 0,
          people: 0,
          bell: 0,
          leads: 1,
          pulse: 0,
          stop: 0,
          visualHosts: 0,
          pins: 0,
          scheduled: 0,
          company: 0,
          boot,
          streams: AVALON_STREAMS,
        };
        assert.deepStrictEqual(yield* Queue.take(priyaSees), moved);
        assert.strictEqual(yield* Queue.size(priyaSees), 0);
        // Her reconnect with nothing moved since hears the same numbers, so she reads nothing again.
        const again = yield* Stream.toQueue(subscribeRefreshes([priya], { orgId: me.orgId }), {
          capacity: "unbounded",
        });
        assert.deepStrictEqual(yield* Queue.take(again), moved);
        // The country chosen, her company topic moves once, so her Money step clears.
        yield* setProfile(
          me.orgId,
          { _tag: "person", personId: me.personId },
          { country: "GB" },
          undefined,
        );
        yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
        assert.deepStrictEqual(yield* Queue.take(priyaSees), { ...moved, company: 1 });
        // The owner stops every agent: she hears it, so her chat says why nobody answers.
        yield* sql.withTransaction(
          (yield* RefreshHub.AvalonRefreshObserver).touch(me.orgId, "stop"),
        );
        yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
        assert.deepStrictEqual(yield* Queue.take(priyaSees), { ...moved, company: 1, stop: 1 });
        // A bill's smaller copy is ready (`work/bills.ts`, outside any transaction): Money's
        // topic moves for the owner, and the teammate hears nothing at all.
        const heard = [...(yield* Queue.takeAll(ownerSees))].at(-1) ?? start;
        yield* (yield* RefreshHub.AvalonRefreshObserver).touch(me.orgId, "moneyStatements");
        yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
        assert.deepInclude(yield* Queue.take(ownerSees), {
          moneyStatements: (heard.moneyStatements ?? 0) + 1,
        });
        assert.strictEqual(yield* Queue.size(priyaSees), 0);
        // The owner seals charts: she hears only that the rule moved, so her open charts load
        // again under it; the list of websites stays the owner level's read.
        yield* sql.withTransaction(
          (yield* RefreshHub.AvalonRefreshObserver).touch(me.orgId, "visualHosts"),
        );
        yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
        assert.deepStrictEqual(yield* Queue.take(priyaSees), {
          ...moved,
          company: 1,
          stop: 1,
          visualHosts: 1,
        });
      }).pipe(Effect.scoped, Effect.provide(paired)),
  );

  let statements = 0;
  const tracer = Tracer.make({
    span(options) {
      const span = new Tracer.NativeSpan(options);
      const end = span.end.bind(span);
      span.end = (endTime, exit) => {
        end(endTime, exit);
        if (typeof span.attributes.get("db.query.text") === "string") statements += 1;
      };
      return span;
    },
  });
  it.effect(
    "reads a person's view once a burst for all their screens, and a demoted co-owner's next as a member's",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { touch } = yield* RefreshHub.AvalonRefreshObserver;
        const { owner: me } = yield* AvalonIdentity;
        yield* Provision.create(lead("Finance", "finance"));
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
            access)
          VALUES ('meera', ${me.orgId}, 'meera', 'Meera', '2026-11-09T00:00:00.000Z', 'member'),
            ('zoya', ${me.orgId}, 'zoya', 'Zoya', '2026-11-09T00:00:00.000Z', 'co_owner')`;
        const screens = (personId: string, count: number) =>
          Effect.forEach(Array.from({ length: count }), () =>
            Effect.gen(function* () {
              const queue = yield* Stream.toQueue(
                subscribeRefreshes([{ ...me, personId: AvalonPersonId.make(personId) }], {
                  orgId: me.orgId,
                }),
                { capacity: "unbounded" },
              );
              yield* Queue.take(queue);
              return queue;
            }),
          );
        const burst = Effect.fn("test.burst")(function* (
          queues: Effect.Success<ReturnType<typeof screens>>,
        ) {
          statements = 0;
          yield* sql.withTransaction(
            Effect.all([touch(me.orgId, "people"), touch(me.orgId, "leads")]),
          );
          yield* TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE);
          const seen = yield* Effect.forEach(queues, Queue.take);
          return { statements, seen };
        });
        const one = yield* Effect.scoped(
          Effect.gen(function* () {
            return (yield* burst(yield* screens("meera", 1))).statements;
          }),
        );
        const three = yield* Effect.scoped(
          Effect.gen(function* () {
            return (yield* burst(yield* screens("meera", 3))).statements;
          }),
        );
        assert.isAbove(one, 0);
        assert.strictEqual(three, one, "her three screens share one read of her view");

        const hers = yield* screens("zoya", 2);
        const before = yield* burst(hers);
        for (const seen of before.seen) assert.property(seen, "memory", "a co-owner's topics");
        yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = 'zoya'`;
        const after = yield* burst(hers);
        for (const seen of after.seen) {
          assert.notProperty(seen, "memory", "a demoted co-owner hears only a member's topics");
          assert.property(seen, "leads");
        }
      }).pipe(Effect.withTracer(tracer), Effect.scoped, Effect.provide(paired)),
  );

  it.effect("a member hears connections only when their own connections read changed", () => {
    const mailboxes = new Map<AvalonPersonId, AvalonMyMailbox>();
    const connections = Layer.mock(AvalonConnections)({
      mine: (people, { orgId }) =>
        Effect.sync(() => {
          const person = people.find((person) => person.orgId === orgId);
          return (
            (person && mailboxes.get(person.personId)) ?? {
              orgId,
              mailbox: null,
              mailboxes: [],
              services: [
                { service: "google", label: "Google", ready: true },
                { service: "microsoft", label: "Microsoft", ready: false },
              ],
              signInAddress: "https://ambermill.example/sign-in",
            }
          );
        }),
    });
    return Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { touch } = yield* RefreshHub.AvalonRefreshObserver;
      const { owner: rhea } = yield* AvalonIdentity;
      const { orgId } = rhea;
      const zoya = { ...rhea, personId: AvalonPersonId.make("zoya") };
      const arjun = { ...rhea, personId: AvalonPersonId.make("arjun") };
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES (${zoya.personId}, ${orgId}, 'zoya', 'Zoya', '2026-11-09T00:00:00.000Z', 'member'),
          (${arjun.personId}, ${orgId}, 'arjun', 'Arjun', '2026-11-09T00:00:00.000Z', 'member')`;
      const zoyaRefreshes = subscribeRefreshes([zoya], { orgId });
      const zoyaQueue = yield* Stream.toQueue(zoyaRefreshes, { capacity: "unbounded" });
      const arjunQueue = yield* Stream.toQueue(subscribeRefreshes([arjun], { orgId }), {
        capacity: "unbounded",
      });
      const rheaQueue = yield* Stream.toQueue(subscribeRefreshes([rhea], { orgId }), {
        capacity: "unbounded",
      });
      const zoyaFirst = yield* Queue.take(zoyaQueue);
      const arjunFirst = yield* Queue.take(arjunQueue);
      const rheaFirst = yield* Queue.take(rheaQueue);
      assert.strictEqual(zoyaFirst.connections, 0);
      assert.strictEqual(arjunFirst.connections, 0);
      assert.strictEqual(rheaFirst.connections, 0);

      const connect = (personId: AvalonPersonId, first: AvalonMyMailbox) => {
        const mailbox = {
          connectionId: AvalonConnectionId.make(`${personId}-mail`),
          preset: "google",
          account: `${personId}@ambermill.example`,
          state: "active",
        } satisfies AvalonMyMailbox["mailbox"];
        mailboxes.set(personId, { ...first, mailbox, mailboxes: [mailbox] });
      };
      const { mine } = yield* AvalonConnections;
      const burst = sql
        .withTransaction(touch(orgId, "connections"))
        .pipe(Effect.andThen(TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE)));
      connect(zoya.personId, yield* mine([zoya], { orgId }));
      yield* burst;
      const zoyaNext = yield* Queue.take(zoyaQueue);
      assert.strictEqual(zoyaNext.connections, (zoyaFirst.connections ?? 0) + 1);
      assert.strictEqual(yield* Queue.size(arjunQueue), 0);
      assert.strictEqual((yield* Queue.take(rheaQueue)).connections, 1);

      yield* burst;
      assert.strictEqual(yield* Queue.size(zoyaQueue), 0);
      assert.strictEqual(yield* Queue.size(arjunQueue), 0);
      assert.strictEqual((yield* Queue.take(rheaQueue)).connections, 2);

      connect(arjun.personId, yield* mine([arjun], { orgId }));
      yield* burst;
      assert.strictEqual(
        (yield* Queue.take(arjunQueue)).connections,
        (arjunFirst.connections ?? 0) + 1,
      );
      assert.strictEqual(yield* Queue.size(zoyaQueue), 0);
      assert.strictEqual((yield* Queue.take(rheaQueue)).connections, 3);

      assert.deepStrictEqual(yield* Stream.runHead(zoyaRefreshes), Option.some(zoyaNext));
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(paired, connections)));
  });

  it.effect("a member whose own connections read fails hears nothing of anyone's change", () => {
    let readFails = false;
    let mailbox: AvalonMyMailbox["mailbox"] = null;
    const unavailable = new AvalonChatError({
      reason: "unavailable",
      message: "Avalon Flow is unavailable.",
    });
    const connections = Layer.mock(AvalonConnections)({
      mine: (_people, { orgId }) =>
        Effect.suspend(() =>
          readFails
            ? Effect.fail(unavailable)
            : Effect.succeed({
                orgId,
                mailbox,
                mailboxes: mailbox === null ? [] : [mailbox],
                services: [{ service: "google", label: "Google", ready: true }],
                signInAddress: "https://ambermill.example/sign-in",
              } satisfies AvalonMyMailbox),
        ),
    });
    return Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { touch } = yield* RefreshHub.AvalonRefreshObserver;
      const { owner: rhea } = yield* AvalonIdentity;
      const { orgId } = rhea;
      const zoya = { ...rhea, personId: AvalonPersonId.make("zoya") };
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES (${zoya.personId}, ${orgId}, 'zoya', 'Zoya', '2026-11-09T00:00:00.000Z', 'member')`;
      const refreshes = subscribeRefreshes([zoya], { orgId });
      const queue = yield* Stream.toQueue(refreshes, { capacity: "unbounded" });
      const first = yield* Queue.take(queue);
      assert.strictEqual(first.connections, 0);
      const burst = sql
        .withTransaction(touch(orgId, "connections"))
        .pipe(Effect.andThen(TestClock.adjust(RefreshHub.AVALON_REFRESH_SETTLE)));

      readFails = true;
      yield* burst;
      assert.strictEqual(yield* Queue.size(queue), 0);
      yield* burst;
      assert.strictEqual(yield* Queue.size(queue), 0);
      assert.deepStrictEqual(yield* Stream.runHead(refreshes), Option.some(first));

      readFails = false;
      yield* burst;
      assert.strictEqual(yield* Queue.size(queue), 0);
      mailbox = {
        connectionId: AvalonConnectionId.make("zoya-mail"),
        preset: "google",
        account: "zoya@ambermill.example",
        state: "active",
      };
      yield* burst;
      assert.strictEqual((yield* Queue.take(queue)).connections, (first.connections ?? 0) + 1);
      assert.strictEqual(yield* Queue.size(queue), 0);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(paired, connections)));
  });

  it.effect(
    "refuses to start Avalon's services on the no-op observer, which would drop every notice",
    () =>
      Effect.gen(function* () {
        const bare = yield* Effect.exit(RefreshHub.requireRefreshObserver(Context.empty()));
        assert.isTrue(Exit.hasDies(bare));
        const wired = yield* Effect.context<never>();
        assert.isTrue(Exit.isSuccess(yield* Effect.exit(RefreshHub.requireRefreshObserver(wired))));
      }).pipe(Effect.provide(layer)),
  );

  // Every write to a table behind one of these reads is in a file that tells the hub. A new file
  // that writes one fails here until it touches the topic and is listed.
  it("finds no write to a refreshed table outside the files that touch its topic", () => {
    const root = NodePath.resolve(import.meta.dirname, "..");
    const writers: Record<string, ReadonlyArray<string>> = {
      avalon_number_values: ["numbers/AvalonNumbers.ts"],
      // The repository writes only a new company's first profile, at first start, before any client.
      avalon_company_profile: ["work/companyProfile.ts", "chat/AvalonChatRepository.ts"],
      avalon_recipe_defaults: ["gendocs/recipeDefaults.ts"],
      avalon_recipe_labels: ["gendocs/recipeLabels.ts"],
      avalon_memory_heads: ["memory/Memory.ts"],
      // Binding a suggestion as it is shown, in `bindSuggestions`, is part of reading the list.
      avalon_memory_labels: ["memory/sensitivity.ts"],
      // The repository writes only the first-start owner, before any client, and test seeds.
      avalon_people: [
        "people/AvalonPeople.ts",
        // The Money and Clients switches: `AvalonPeople.setPlaces` and a handover both write them here.
        "people/AvalonHandovers.ts",
        "chat/AvalonChatRepository.ts",
        "lead/peopleUpdate.ts",
        "lead/awaySet.ts",
        // A person's own morning page setting, pinned below: no people screen reads it.
        "pulse/checkIns.ts",
      ],
      // A sign-out's cascade (auth/linkedDevices.ts) runs in the session store, below Avalon's hub,
      // and returns the companies it changed: the session store tells the hub after commit.
      avalon_people_invites: [
        "people/AvalonPeople.ts",
        "auth/linkedDevices.ts",
        "auth/recoveryCodes.ts",
      ],
      avalon_session_bindings: ["people/AvalonPeople.ts", "auth/linkedDevices.ts"],
      // The runner's thread and the hidden level are never part of a lead's list; the host's
      // clear of every chat forgets that thread with the server stopped.
      avalon_leads: [
        "lead/AvalonLeadProvision.ts",
        "lead/WakeupRunner.ts",
        "lead/AvalonLevels.ts",
        "chat/clearAllChats.ts",
      ],
      avalon_lead_access: ["lead/AvalonLeadProvision.ts", "people/AvalonPeople.ts"],
      avalon_team_agents: ["lead/AvalonLeadProvision.ts"],
      avalon_trigger_settings: ["triggers/routines.ts"],
      avalon_visual_hosts: ["chat/AvalonVisualHosts.ts"],
      avalon_visual_seal: ["chat/AvalonVisualHosts.ts"],
      avalon_money_budgets: [],
      // The host's clear of every chat marks reads in flight unreadable with the server stopped.
      avalon_bill_reads: ["bills/bills.ts", "chat/clearAllChats.ts"],
      avalon_github_watch: ["github/GitHubWatch.ts", "connections/GitHubLogin.ts"],
      avalon_github_branch_guards: ["github/branchGuard.ts"],
      avalon_github_owner_uses: [
        "github/AvalonGitHubApp.ts",
        "github/branchGuard.ts",
        "github/appRepos.ts",
      ],
      avalon_budget_limits: ["lead/AvalonBudget.ts"],
      // Pause and resume touch `stop`. The heartbeat and pending offline notices have no stop state.
      avalon_org_state: ["lead/AvalonStop.ts", "host/offlineCatchUp.ts"],
      // A stale card's close clears its fact's `woke_at`, which only the next Pulse pass reads.
      avalon_pulse_facts: ["pulse/AvalonPulse.ts", "pulse/retell.ts"],
      avalon_pulse_snoozes: ["pulse/AvalonPulse.ts", "pulse/holds.ts"],
      // Frozen by the move: nothing may write these.
      avalon_registers: [],
      avalon_bank_statements: [],
      avalon_bank_statement_entries: [],
      avalon_import_runs: [],
      // A key's last use, written as the key is admitted, shows at the next read.
      avalon_tasks_keys: [
        "tasksKey/TasksKeys.ts",
        "people/AvalonPeople.ts",
        "auth/linkedDevices.ts",
      ],
      avalon_company_shell: [],
      avalon_space_editors: [],
    };
    const write = new RegExp(
      `(?:INSERT INTO|UPDATE|DELETE FROM)\\s+(${Object.keys(writers).join("|")})\\b`,
      "g",
    );
    const found: Array<string> = [];
    for (const file of NodeFS.readdirSync(root, { recursive: true, encoding: "utf8" })) {
      if (!file.endsWith(".ts") || /\.test\.ts$|\.testkit\.ts$|migrations\//.test(file)) continue;
      for (const match of NodeFS.readFileSync(NodePath.join(root, file), "utf8").matchAll(write))
        if (!writers[match[1]!]!.includes(file)) found.push(`${file}: ${match[1]}`);
    }
    assert.deepStrictEqual(found, []);
    const routines = NodeFS.readFileSync(NodePath.join(root, "triggers/routines.ts"), "utf8");
    for (const topic of ["pulse", "moneyStatements"])
      assert.include(routines, `refresh.touch(orgId, "${topic}")`);
    const briefs = NodeFS.readFileSync(NodePath.join(root, "pulse/checkIns.ts"), "utf8");
    const sets = [
      ...briefs.matchAll(/(?:INSERT INTO|UPDATE|DELETE FROM)\s+avalon_people\b([^`]*)`/g),
    ];
    assert.deepStrictEqual(
      sets.map((one) =>
        /^ SET morning_json = \$\{morningJson\(\{[^}]*\}\)\}\s+WHERE /.test(one[1]!),
      ),
      [true],
    );
    const readers = NodeFS.readdirSync(root, { recursive: true, encoding: "utf8" }).filter(
      (file) =>
        file.endsWith(".ts") &&
        !/\.test\.ts$|migrations\//.test(file) &&
        NodeFS.readFileSync(NodePath.join(root, file), "utf8").includes("morning_json"),
    );
    assert.deepStrictEqual(readers.toSorted(), ["pulse/checkIns.ts", "pulse/personMorning.ts"]);
  });
});
