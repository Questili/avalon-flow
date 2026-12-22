import { assert, it } from "@effect/vitest";
import {
  AvalonAgentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as ProviderRegistryMock from "../../provider/testUtils/providerRegistryMock.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import * as Hub from "../chat/AvalonChatHub.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import * as Service from "../chat/AvalonChatService.ts";
import * as Identity from "../chat/AvalonIdentity.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import * as Presence from "../reply/AvalonPresence.ts";
import * as AvalonEventQueue from "./AvalonEventQueue.ts";
import { helperModelRefusal, avalonHelperProviders } from "./leadModels.ts";
import { AvalonRefusedModels, layer as refusedModelsLayer } from "./refusedModels.ts";

const at = "1970-01-01T00:00:00.000Z";
const claude = ProviderInstanceId.make("claudeAgent");
const wren = { instanceId: claude, model: "invented-wren-4" };
const provider = {
  instanceId: claude,
  driver: ProviderDriverKind.make("claudeAgent"),
  displayName: "Invented Claude",
  enabled: true,
  installed: true,
  version: "test",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: at,
  models: [
    { slug: "invented-quill-5", name: "Invented Quill 5", isCustom: false, capabilities: null },
    { slug: "invented-wren-4", name: "Invented Wren 4", isCustom: false, capabilities: null },
  ],
  slashCommands: [],
  skills: [],
} satisfies ServerProvider;

const layerWith = (providers: ReadonlyArray<ServerProvider>) =>
  Layer.mergeAll(
    refusedModelsLayer,
    ServerSettingsService.layerTest(),
    ProviderRegistryMock.layer(providers),
  ).pipe(
    Layer.provideMerge(Layer.mergeAll(Service.layer, AvalonEventQueue.layer)),
    Layer.provideMerge(
      Identity.AvalonIdentity.layer.pipe(
        Layer.provide(
          Layer.succeed(Identity.AvalonIdentityConfig, {
            orgName: "Ambermill",
            ownerHandle: "rhea",
            ownerDisplayName: "Rhea",
          }),
        ),
      ),
    ),
    Layer.provideMerge(Presence.layer),
    Layer.provideMerge(Hub.layer),
    Layer.provideMerge(Repository.layer),
    Layer.provideMerge(Layer.provideMerge(AvalonPersistence.layer, makeMigratedSqliteLayer())),
    Layer.provideMerge(environment),
  );
const layer = layerWith([provider]);

it.effect(
  "a model the provider refused is hidden once, told once, refused to helpers, and comes back when the owner turns it on",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.UTC(2026, 10, 23, 9));
      const sql = yield* SqlClient.SqlClient;
      const repo = yield* Repository.AvalonChatRepository;
      const chats = yield* Service.AvalonChatService;
      const identity = yield* Identity.AvalonIdentity;
      const settings = yield* ServerSettingsService;
      const refusals = yield* AvalonRefusedModels;
      const { owner } = identity;
      const agentId = AvalonAgentId.make("chief");
      yield* repo.insertAgent({
        orgId: owner.orgId,
        agentId,
        ownerPersonId: owner.personId,
        displayName: "Chief of staff",
        role: "lead",
        createdAt: at,
      });
      const direct = yield* chats.createDirect(owner, { orgId: owner.orgId, agentId });
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
        VALUES (${agentId}, ${owner.orgId}, 'Chief of staff', 0, '{}', '[]', ${direct.chatId})`;
      const notices = sql<{ body: string }>`SELECT body FROM avalon_messages
        WHERE org_id = ${owner.orgId} AND chat_id = ${direct.chatId} AND author_kind = 'system'
        ORDER BY created_at, message_id`;
      const helperOn = (model: string) =>
        Effect.map(settings.getSettings, (current) =>
          helperModelRefusal({
            settings: current,
            providers: [provider],
            devServer: false,
            callerInstanceId: claude,
            target: { model },
          }),
        );
      const offered = Effect.map(settings.getSettings, (current) =>
        avalonHelperProviders(current, [provider]).flatMap((one) => one.models.map((m) => m.slug)),
      );

      // Two helpers refused at the same moment: one record, one notice.
      const first = yield* Effect.all(
        [
          refusals.refused({ orgId: owner.orgId, selection: wren, kind: "provider" }),
          refusals.refused({ orgId: owner.orgId, selection: wren, kind: "provider" }),
        ],
        { concurrency: "unbounded" },
      );
      assert.deepStrictEqual(first.toSorted(), [false, true]);
      assert.deepStrictEqual((yield* settings.getSettings).providerModelPreferences?.[claude], {
        hiddenModels: ["invented-wren-4"],
        modelOrder: [],
        refusedAt: { "invented-wren-4": Date.UTC(2026, 10, 23, 9) },
      });
      assert.deepStrictEqual(yield* notices, [
        {
          body: "Invented Claude on this server doesn't offer Invented Wren 4, so Avalon Flow stopped offering it. If that changes, turn it back on in Settings › Providers.",
        },
      ]);
      // The next ask is refused before anything starts, and capabilities no longer list it.
      assert.include(
        (yield* helperOn("invented-wren-4")) ?? "",
        "Avalon Flow didn't start this task on invented-wren-4: this server's provider refused it on 2026-11-23.",
      );
      assert.deepStrictEqual(yield* offered, ["invented-quill-5"]);
      assert.isFalse(
        yield* refusals.refused({ orgId: owner.orgId, selection: wren, kind: "provider" }),
      );
      assert.lengthOf(yield* notices, 1);

      // The owner turns it back on in Settings › Providers: the record goes with the hide.
      yield* settings.updateSettings({
        setModelsHidden: [{ provider: claude, model: "invented-wren-4", hidden: false }],
      });
      assert.deepStrictEqual((yield* settings.getSettings).providerModelPreferences?.[claude], {
        hiddenModels: [],
        modelOrder: [],
      });
      assert.isUndefined(yield* helperOn("invented-wren-4"));
      assert.deepStrictEqual(yield* offered, ["invented-quill-5", "invented-wren-4"]);

      // A model the owner hid himself is his; refused again after he turned it on, it is told anew.
      yield* settings.updateSettings({
        setModelsHidden: [{ provider: claude, model: "invented-quill-5", hidden: true }],
      });
      assert.isFalse(
        yield* refusals.refused({
          orgId: owner.orgId,
          selection: { instanceId: claude, model: "invented-quill-5" },
          kind: "provider",
        }),
      );
      yield* TestClock.adjust("1 day");
      assert.isTrue(
        yield* refusals.refused({ orgId: owner.orgId, selection: wren, kind: "provider" }),
      );
      assert.lengthOf(yield* notices, 2);
    }).pipe(Effect.provide(layer)),
);

const work = ProviderInstanceId.make("claudeWork");
const lark = {
  slug: "invented-lark-3",
  name: "Invented Lark 3",
  aliases: ["invented-lark"],
  isCustom: false,
  capabilities: null,
};
const fullList = { ...provider, models: [...provider.models, lark] } satisfies ServerProvider;
const workList = {
  ...fullList,
  instanceId: work,
  displayName: "Work Claude",
} satisfies ServerProvider;

it.effect(
  "every refusal the full list made comes back, told once; a provider's own, an untagged one and the owner's hide stay",
  () =>
    Effect.gen(function* () {
      const refusedAt = Date.UTC(2026, 11, 15, 9);
      yield* TestClock.setTime(refusedAt + 60_000);
      const sql = yield* SqlClient.SqlClient;
      const identity = yield* Identity.AvalonIdentity;
      const settings = yield* ServerSettingsService;
      const refusals = yield* AvalonRefusedModels;
      const { owner } = identity;
      const agentId = AvalonAgentId.make("chief");
      yield* (yield* Repository.AvalonChatRepository).insertAgent({
        orgId: owner.orgId,
        agentId,
        ownerPersonId: owner.personId,
        displayName: "Chief of staff",
        role: "lead",
        createdAt: at,
      });
      const direct = yield* (yield* Service.AvalonChatService).createDirect(owner, {
        orgId: owner.orgId,
        agentId,
      });
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
        VALUES (${agentId}, ${owner.orgId}, 'Chief of staff', 0, '{}', '[]', ${direct.chatId})`;
      // What the old guess took as proof of a list refusal: an unlaunched wake-up just after.
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, run_id, model, started_at, ended_at, status, why_code, event_ids)
        VALUES ('unlaunched', ${owner.orgId}, ${agentId}, NULL, 'invented-wren-4', ${refusedAt}, ${refusedAt + 50}, 'failed', 'model', '[]')`;
      const hide = (instance: typeof claude, model: string, refusalKind?: "list" | "provider") => ({
        provider: instance,
        model,
        hidden: true,
        ...(refusalKind === undefined ? {} : { refusedAt, refusalKind }),
      });
      yield* settings.updateSettings({
        setModelsHidden: [
          hide(claude, "invented-wren-4", "list"),
          // Asked by its alias; the list now names it by its slug.
          hide(claude, "invented-lark", "list"),
          hide(claude, "invented-quill-5", "provider"),
          hide(work, "invented-wren-4", "provider"),
          hide(work, "invented-lark-3"),
        ],
      });
      // A refusal stored before refusals had a kind.
      const stored = (yield* settings.getSettings).providerModelPreferences ?? {};
      yield* settings.updateSettings({
        providerModelPreferences: {
          ...stored,
          [work]: {
            ...stored[work]!,
            hiddenModels: [...stored[work]!.hiddenModels, "invented-quill-5"],
            refusedAt: { ...stored[work]!.refusedAt, "invented-quill-5": refusedAt },
          },
        },
      });
      const notices = sql<{ body: string }>`SELECT body FROM avalon_messages
        WHERE org_id = ${owner.orgId} AND chat_id = ${direct.chatId} AND author_kind = 'system'
        ORDER BY created_at, message_id`;

      assert.isTrue(yield* refusals.relisted({ orgId: owner.orgId }));
      const after = (yield* settings.getSettings).providerModelPreferences;
      assert.deepStrictEqual(after?.[claude]?.hiddenModels, ["invented-quill-5"]);
      assert.deepStrictEqual(after?.[claude]?.refusedAt, { "invented-quill-5": refusedAt });
      assert.isUndefined(after?.[claude]?.refusedKind);
      assert.deepStrictEqual(after?.[work]?.hiddenModels, [
        "invented-wren-4",
        "invented-lark-3",
        "invented-quill-5",
      ]);
      assert.deepStrictEqual((yield* notices).map(({ body }) => body).toSorted(), [
        "Invented Claude offers Invented Lark 3 again, so it's back on.",
        "Invented Claude offers Invented Wren 4 again, so it's back on.",
      ]);
      assert.isFalse(yield* refusals.relisted({ orgId: owner.orgId }));
      assert.lengthOf(yield* notices, 2);

      // An un-hide for a list refusal can't reach the owner's own hide or another kind's.
      yield* settings.updateSettings({
        setModelsHidden: ["invented-lark-3", "invented-wren-4", "invented-quill-5"].map(
          (model) => ({ provider: work, model, hidden: false, ifRefusedBy: "list" as const }),
        ),
      });
      assert.deepStrictEqual(
        (yield* settings.getSettings).providerModelPreferences?.[work]?.hiddenModels,
        ["invented-wren-4", "invented-lark-3", "invented-quill-5"],
      );
    }).pipe(Effect.provide(layerWith([fullList, workList]))),
);

it.effect("a list refusal stays while its provider's list isn't a full one", () =>
  Effect.gen(function* () {
    const settings = yield* ServerSettingsService;
    const refusals = yield* AvalonRefusedModels;
    yield* settings.updateSettings({
      setModelsHidden: [
        {
          provider: claude,
          model: "invented-wren-4",
          hidden: true,
          refusedAt: 1,
          refusalKind: "list",
        },
      ],
    });
    assert.isFalse(
      yield* refusals.relisted({ orgId: (yield* Identity.AvalonIdentity).owner.orgId }),
    );
    assert.deepStrictEqual(
      (yield* settings.getSettings).providerModelPreferences?.[claude]?.hiddenModels,
      ["invented-wren-4"],
    );
  }).pipe(
    Effect.provide(
      layerWith([
        {
          ...provider,
          modelsIncomplete: true,
          auth: { status: "authenticated", type: "customEndpoint" },
        },
      ]),
    ),
  ),
);
