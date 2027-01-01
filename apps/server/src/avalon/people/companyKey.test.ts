import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSettings from "../../serverSettings.ts";
import * as TextGeneration from "../../textGeneration/TextGeneration.ts";
import { readBell } from "../bell/bell.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import { AvalonIdentity, AvalonIdentityConfig } from "../chat/AvalonIdentity.ts";
import { onCompanyKey } from "../lead/turn/providers/companyKeyGate.ts";
import { runAvalonMigrations } from "../persistence/AvalonMigrations.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { makeSmallModel } from "../reader/smallModel.ts";
import * as CompanyKey from "./companyKey.ts";

const at = "2026-12-30T09:00:00.000Z";
const work = ProviderInstanceId.make("work");
const spare = ProviderInstanceId.make("spare");

type Account = Pick<ServerProvider, "auth" | "setup"> & { readonly driver: string };
const signedIn = (driver: string, type?: string): Account => ({
  driver,
  auth: { status: "authenticated", ...(type === undefined ? {} : { type }) },
});
const claudePlan = signedIn("claudeAgent", "max");
const claudeKey = signedIn("claudeAgent", "apiKey");

const listed = (instanceId: ProviderInstanceId, account: Account): ServerProvider => ({
  instanceId,
  ...account,
  driver: ProviderDriverKind.make(account.driver),
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  checkedAt: at,
  models: [],
  slashCommands: [],
  skills: [],
});

const test = CompanyKey.layer.pipe(
  Layer.provideMerge(
    AvalonIdentity.layer.pipe(
      Layer.provide(
        Layer.succeed(AvalonIdentityConfig, {
          orgName: "Ambermill",
          ownerHandle: "rhea",
          ownerDisplayName: "Rhea",
        }),
      ),
    ),
  ),
  Layer.provideMerge(Repository.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerSettings.layerTest()),
);

/** One owner, whose one agent runs on the `work` account. */
const company = Effect.fn("test.company")(function* (first: Partial<Record<string, Account>>) {
  const sql = yield* SqlClient.SqlClient;
  const key = yield* CompanyKey.AvalonCompanyKey;
  const { owner } = yield* AvalonIdentity;
  const { orgId, personId } = owner;
  let accounts = first;
  yield* key.attach({
    registry: {
      getProviders: Effect.sync(() =>
        Object.entries(accounts).flatMap(([id, account]) =>
          account === undefined ? [] : [listed(ProviderInstanceId.make(id), account)],
        ),
      ),
    },
    settings: yield* ServerSettings.ServerSettingsService,
  });
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES ('chief', ${orgId}, 'Chief', 'lead', ${personId}, ${at})`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
    VALUES ('chief-chat', ${orgId}, 'team_group', 0, ${at})`;
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
    VALUES ('chief', ${orgId}, 'Chief', 0, ${JSON.stringify({ instanceId: work, model: "any" })}, '[]', 'chief-chat')`;
  return {
    orgId,
    personId,
    key,
    sql,
    now: (next: Partial<Record<string, Account>>) => {
      accounts = next;
    },
    join: sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
      VALUES ('zoya', ${orgId}, 'zoya', 'Zoya', ${at})`,
    leave: sql`UPDATE avalon_people SET removed_at = ${at} WHERE person_id = 'zoya'`,
    refused: Effect.map(key.rule, (rule) => rule(work) !== undefined),
  };
});

it.effect.each([
  ["Claude", signedIn("claudeAgent", "max"), claudeKey],
  [
    "Claude for a business",
    signedIn("claudeAgent", "enterprise"),
    signedIn("claudeAgent", "bedrock"),
  ],
  ["Codex", signedIn("codex", "business"), signedIn("codex", "apiKey")],
  ["Gemini", signedIn("antigravity", "oauth-personal"), signedIn("antigravity", "gemini-api-key")],
  [
    "OpenCode",
    signedIn("opencode", "opencode"),
    { ...signedIn("opencode", "opencode"), setup: { apiKey: "configured" } } as Account,
  ],
] as const)("asks for a key before the second person joins, on %s", ([, plan, paid]) =>
  Effect.gen(function* () {
    const { key, now, join, refused } = yield* company({ work: plan });
    assert.isFalse(yield* refused, "one person may use their plan");
    const asked = yield* key.beforeSecondPerson(true).pipe(Effect.flip);
    assert.include(asked.message, "add your company's own AI key");
    const manager = yield* key.beforeSecondPerson(false).pipe(Effect.flip);
    assert.include(manager.message, "ask an owner");
    // An invite that was already out still lets them in; their agents wait for the key.
    yield* join;
    assert.isTrue(yield* refused);
    now({ work: paid });
    assert.isFalse(yield* refused);
    yield* key.beforeSecondPerson(true);
  }).pipe(Effect.scoped, Effect.provide(test)),
);

it.effect("invites with no AI account, or while its check is still running", () =>
  Effect.gen(function* () {
    const { key, now } = yield* company({});
    yield* key.beforeSecondPerson(true);
    now({ work: { driver: "claudeAgent", auth: { status: "unauthenticated" } } });
    yield* key.beforeSecondPerson(true);
    now({ work: { driver: "claudeAgent", auth: { status: "unknown" } } });
    yield* key.beforeSecondPerson(true);
  }).pipe(Effect.scoped, Effect.provide(test)),
);

it.effect("asks when one agent of several, or the one new agents get, is still on a plan", () =>
  Effect.gen(function* () {
    const { key, orgId, sql } = yield* company({ work: claudeKey, spare: claudePlan });
    yield* key.beforeSecondPerson(true);
    yield* sql`INSERT INTO avalon_agent_defaults (org_id, models_json)
      VALUES (${orgId}, ${JSON.stringify({ instanceId: spare, model: "any" })})`;
    assert.isTrue(Exit.isFailure(yield* Effect.exit(key.beforeSecondPerson(true))));
  }).pipe(Effect.scoped, Effect.provide(test)),
);

it.effect("keeps a team that was already on a plan working, until it has its own key", () =>
  Effect.gen(function* () {
    const { key, now, join, orgId, personId, sql, refused } = yield* company({ work: claudePlan });
    yield* join;
    // The update that brings the rule, on a company that already has two people.
    yield* sql`DROP TABLE avalon_plan_teams`;
    yield* sql`DELETE FROM avalon_sql_migrations WHERE migration_id >= 346`;
    yield* runAvalonMigrations();
    yield* runAvalonMigrations();
    assert.isFalse(yield* refused);
    yield* key.beforeSecondPerson(true);

    const news = Effect.map(readBell(orgId, personId), ({ items }) =>
      items.filter(({ title }) => title === "Your team needs its own AI key"),
    );
    yield* key.accountsChanged;
    yield* key.accountsChanged;
    assert.deepEqual(
      (yield* news).map(({ to }) => to),
      [{ _tag: "settings", page: "ai_accounts" }],
      "told once, and it opens where the key goes",
    );

    now({ work: claudeKey });
    assert.isTrue(yield* key.accountsChanged);
    assert.lengthOf(yield* news, 0);
    // From here it is like any other team: no way back to one person's plan.
    now({ work: claudePlan });
    assert.isTrue(yield* refused);
  }).pipe(Effect.scoped, Effect.provide(test)),
);

it.effect("lets the last person left use a plan again, and asks again for the next", () =>
  Effect.gen(function* () {
    const { key, join, leave, orgId, sql, refused } = yield* company({ work: claudePlan });
    yield* sql`INSERT INTO avalon_plan_teams (org_id) VALUES (${orgId})`;
    yield* join;
    assert.isFalse(yield* refused);
    yield* leave;
    assert.isFalse(yield* refused);
    assert.isTrue(Exit.isFailure(yield* Effect.exit(key.beforeSecondPerson(true))));
    yield* sql`UPDATE avalon_people SET removed_at = NULL`;
    assert.isTrue(yield* refused);
  }).pipe(Effect.scoped, Effect.provide(test)),
);

it.effect("stops a task and an open session on a plan, never a person's own coding thread", () =>
  Effect.gen(function* () {
    const { key, join } = yield* company({ work: claudePlan });
    const turns: Array<string> = [];
    const driver = ProviderDriverKind.make("claudeAgent");
    const adapter = {
      driver,
      instanceId: work,
      openSession: () =>
        Effect.succeed({
          startTurn: ({ threadId }: { threadId: ThreadId }) =>
            Effect.sync(() => void turns.push(threadId)),
        }),
    } as unknown as ProviderAdapter.ProviderAdapter["Service"];
    const gated = onCompanyKey(adapter, work, Option.some(key), (thread) =>
      Effect.succeed(thread === "own" ? "none" : "task"),
    );
    const open = (thread: string) =>
      gated.openSession({
        threadId: ThreadId.make(thread),
        providerSessionId: `session-${thread}`,
      } as unknown as ProviderAdapter.ProviderAdapterOpenSessionInput);
    const turn = (thread: string) =>
      ({
        threadId: ThreadId.make(thread),
        providerThread: { id: `provider-${thread}` },
        runId: `run-${thread}`,
      }) as unknown as ProviderAdapter.ProviderAdapterTurnInput;

    const task = yield* open("task");
    yield* task.startTurn(turn("task"));
    yield* join;
    assert.strictEqual(
      (yield* task.startTurn(turn("task")).pipe(Effect.flip))._tag,
      "ProviderAdapterTurnStartError",
    );
    assert.strictEqual(
      (yield* open("task").pipe(Effect.flip))._tag,
      "ProviderAdapterOpenSessionError",
    );
    yield* (yield* open("own")).startTurn(turn("own"));
    assert.deepStrictEqual(turns, ["task", "own"]);
  }).pipe(Effect.scoped, Effect.provide(test)),
);

it.effect("asks no small question of a model on a plan once there is a team", () =>
  Effect.gen(function* () {
    const { key, join } = yield* company({ work: claudePlan });
    yield* join;
    const ask = yield* makeSmallModel.pipe(
      Effect.provideService(CompanyKey.AvalonCompanyKey, key),
      Effect.provideService(TextGeneration.TextGeneration, {
        generateStructuredText: () => Effect.die("The model was asked"),
      } as unknown as TextGeneration.TextGeneration["Service"]),
    );
    const refusal = yield* ask({
      modelSelection: Effect.succeed({ instanceId: work, model: "any" }),
      directoryPrefix: "small-",
      instruction: "Which is it?",
      label: "Mail",
      data: Effect.succeed("{}"),
      schema: Schema.Struct({ answer: Schema.String }),
    }).pipe(Effect.flip);
    assert.include(
      refusal._tag === "SmallModelUnavailable" ? refusal.generationDetail : undefined,
      "A plan is for one person",
    );
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(test, NodeServices.layer))),
);
