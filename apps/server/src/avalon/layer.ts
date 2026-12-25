import { backgroundLoopsEnabled } from "./backgroundLoops.ts";
import * as OpenBeneath from "./openBeneath.ts";
import * as AvalonScheduled from "./scheduled/AvalonScheduled.ts";
import * as ServerHttp from "../http.ts";
import * as AvalonPeopleHttp from "./people/http.ts";
import * as AvalonRecoveryHttp from "./auth/recoveryHttp.ts";
import * as AvalonExportHttp from "./work/exportHttp.ts";
import * as AvalonFilesHttp from "./files/http.ts";
import * as Spaces from "./spaceEngine/layer.ts";
import { SpaceBuildHost } from "./spaceEngine/build/build.ts";
import { followPublishCards } from "./spaceEngine/build/chatCard.ts";
import * as AvalonOutsideMediaHttp from "./media/http.ts";
import * as AvalonOutsideMedia from "./media/AvalonOutsideMedia.ts";
import * as AvalonVisualFonts from "./visualFonts.ts";
import * as AvalonGitHubAppSetupHttp from "./github/appSetupHttp.ts";
import * as OldAddresses from "./http/oldAddresses.ts";
import * as AvalonGitHubHookHttp from "./github/hookHttp.ts";
import { mailRuleTap } from "./arrivals/mailRuleTap.ts";
import { AvalonWidgetId } from "@t3tools/contracts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as MailRules from "./arrivals/AvalonMailRules.ts";
import { TaskCardIndex } from "./widgets/taskCard.ts";
import { AvalonChatRepository } from "./chat/AvalonChatRepository.ts";
import type * as SqlClient from "effect/sql/SqlClient";
import * as TaskCardUpdater from "./chat/TaskCardUpdater.ts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as AvalonEnabled from "./AvalonEnabled.ts";
import * as HostPolicy from "./hostPolicy.ts";
import { checkPublicUrl } from "./publicAddress.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Option from "effect/Option";
import * as AvalonChat from "./chat/layer.ts";
import * as AvalonAttachmentStore from "./chat/AvalonAttachmentStore.ts";
import * as AvalonPush from "./push/layer.ts";
import * as AvalonHostCare from "./host/AvalonHostCare.ts";
import * as LevelControl from "./levels/LevelControl.ts";
import * as MemoryChanges from "./memory/MemoryChanges.ts";
import * as Bills from "./bills/bills.ts";
import * as ReferenceRates from "./work/referenceRates.ts";
import { AvalonChatHub } from "./chat/AvalonChatHub.ts";
import { AvalonChatService } from "./chat/AvalonChatServiceKey.ts";
import * as FileSystem from "effect/FileSystem";
import { ServerConfig } from "../config.ts";
import {
  answerChoice,
  choiceAhead,
  dismissChoice,
  refusedChoice,
  resumeInterruptedSends,
} from "./work/cardAnswers.ts";
import { requireRefreshObserver } from "./chat/AvalonRefreshHub.ts";
import { AvalonIdentity, AvalonNewCompanyCountryUnset } from "./chat/AvalonIdentity.ts";
import { seedPlaybooks } from "./work/playbookSeeds.ts";
import { seedCharacters, splitCharacters } from "./lead/characters.ts";
import { followDone } from "./open/followDone.ts";

import { AvalonServer, type Services } from "./AvalonServer.ts";
export { AvalonServer } from "./AvalonServer.ts";
import type * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import type { ServerSettingsService } from "../serverSettings.ts";
import * as AvalonMcp from "./mcp/layer.ts";
import * as SessionCarry from "./lead/sessionCarry.ts";
import { AvalonCacheSessions } from "./host/cacheSessions.ts";
import { AvalonSessionContext } from "./lead/turn/sessionContext.ts";
import * as AvalonTasksKeyMcp from "./tasksKey/mcp.ts";
import * as Render from "./gendocs/render.ts";
import * as Toolchain from "./gendocs/toolchain.ts";
import * as GhTool from "./connections/ghTool.ts";
import * as GitHubLogin from "./connections/GitHubLogin.ts";
import { devAppStandIn } from "./github/devAppStandIn.ts";
import * as AvalonGitHubApp from "./github/AvalonGitHubApp.ts";
import * as AvalonGitHubAppKey from "./github/appKey.ts";
import * as AvalonGitHubHook from "./github/appHook.ts";
import * as AvalonGitHubAppSetup from "./github/appSetup.ts";
import * as Keychain from "./github/Keychain.ts";
import * as AgentSession from "./lead/AgentSession.ts";
import * as AvalonRefusedModels from "./lead/refusedModels.ts";
import * as OwnerNotices from "./lead/OwnerNotices.ts";
import * as Workspace from "./gendocs/workspace.ts";
import * as Vcs from "../vcs/VcsProcess.ts";
import * as ProcessRunner from "../processRunner.ts";
import { FetchHttpClient } from "effect/http";
import * as Connections from "./connections/ConnectionsService.ts";
import * as ConnectionSecrets from "./connections/ConnectionSecrets.ts";
import * as DevFakes from "./connections/DevFakes.ts";
import * as EgressGuard from "./connections/EgressGuard.ts";
import * as DevClock from "./DevClock.ts";
import * as McpGateway from "./connections/McpGateway.ts";

import { followSpaces } from "./access/followSpaces.ts";
import { nameOrgScopes } from "./access/AvalonScopes.ts";
import * as AvalonFiles from "./files/AvalonFiles.ts";
import * as AvalonScopes from "./access/AvalonScopes.ts";
import * as BlobStore from "./storage/BlobStore.ts";
import * as FilesSandbox from "./storage/FilesSandbox.ts";
import * as SandboxMaterializer from "./storage/SandboxMaterializer.ts";
import * as AvalonWhy from "./agentReasons/AvalonWhy.ts";
import * as Operations from "./operations/Operations.ts";
import * as ActionGateway from "./operations/ActionGateway.ts";
import * as OAuthVault from "./connections/OAuthVault.ts";
import { fenceLayer } from "./fence/scope.ts";
import * as ScopedMemoryStore from "./storage/ScopedMemoryStore.ts";
import * as RoutineModel from "./reader/routineAsk.ts";

/** The host's blob store, under its state folder, and a turn's read-only copy of Files from it. */
const storage = Layer.unwrap(
  Effect.gen(function* () {
    const { attachmentsDir } = yield* ServerConfig;
    return FilesSandbox.layer(attachmentsDir).pipe(
      Layer.provideMerge(SandboxMaterializer.layer),
      Layer.provide(AvalonScopes.layer),
      Layer.provideMerge(BlobStore.hostLayer),
    );
  }),
);

const enabled = Layer.effect(
  AvalonServer,
  Effect.gen(function* () {
    const services = yield* Effect.context<Services | AvalonSessionContext | AvalonCacheSessions>();
    yield* requireRefreshObserver(services);
    const chat = yield* AvalonChatService;
    const { owner } = yield* AvalonIdentity;
    yield* HostPolicy.check();
    yield* checkPublicUrl();
    // Work reads by scope: a start that could not name them leaves teammates reading only
    // their own part of things until the next one, never more than they may.
    yield* nameOrgScopes(owner.orgId).pipe(
      Effect.provide(services),
      Effect.catchCause((cause) =>
        Effect.logWarning("Avalon could not name access scopes", Cause.pretty(cause)),
      ),
    );
    yield* followSpaces(owner.orgId).pipe(
      Effect.provide(services),
      Effect.catchCause((cause) =>
        Effect.logWarning("Avalon stopped following who opens records", Cause.pretty(cause)),
      ),
      Effect.forkIn(yield* Effect.scope),
    );
    yield* followDone(owner.orgId, chat).pipe(
      Effect.provide(services),
      Effect.catchCause((cause) =>
        Effect.logWarning(
          "Avalon stopped closing cards about finished records",
          Cause.pretty(cause),
        ),
      ),
      Effect.forkIn(yield* Effect.scope),
    );
    yield* Bills.followRecords(owner.orgId).pipe(
      Effect.provide(services),
      Effect.catchCause((cause) =>
        Effect.logWarning("Avalon stopped matching bills to records", Cause.pretty(cause)),
      ),
      Effect.forkIn(yield* Effect.scope),
    );
    yield* followPublishCards(owner.orgId, chat).pipe(
      Effect.provide(services),
      Effect.catchCause((cause) =>
        Effect.logWarning("Avalon stopped closing old publish cards", Cause.pretty(cause)),
      ),
      Effect.forkIn(yield* Effect.scope),
    );
    // A failed seed leaves Avalon running; the next start tries the missing ones again.
    yield* seedPlaybooks(owner.orgId, owner.personId).pipe(
      Effect.provide(services),
      Effect.catchCause((cause) =>
        Effect.logWarning("Avalon default playbooks not written", Cause.pretty(cause)),
      ),
    );
    yield* seedCharacters(owner.orgId).pipe(
      Effect.provide(services),
      Effect.catchCause((cause) =>
        Effect.logWarning("Avalon default characters not written", Cause.pretty(cause)),
      ),
    );
    yield* splitCharacters(owner.orgId, chat).pipe(
      Effect.provide(services),
      Effect.catchCause((cause) =>
        Effect.logWarning(
          "Avalon couldn't separate Avalon's part of the characters",
          Cause.pretty(cause),
        ),
      ),
    );

    yield* DevFakes.connectFakeAccounts(owner).pipe(Effect.provide(services));
    const hub = yield* AvalonChatHub;
    const scope = yield* Effect.scope;
    const build = yield* SpaceBuildHost;
    if (build)
      yield* build
        .updateStarters({
          orgId: owner.orgId,
          personId: owner.personId,
          owner: true,
        })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon could not update ready-made Spaces", Cause.pretty(cause)),
          ),
          Effect.forkIn(scope),
        );
    // Files' backfill and catch-up of docs, Trash expiry, blob collection and check: in the
    // background, so none of it holds up the host's start.
    const avalonFiles = yield* AvalonFiles.AvalonFiles;
    yield* (yield* Connections.AvalonConnections).attachFiles(avalonFiles);
    yield* avalonFiles.keepSwept(owner.orgId).pipe(Effect.provide(services), Effect.forkIn(scope));
    const files = yield* Effect.context<FileSystem.FileSystem | ServerConfig>();
    yield* chat.attachMailRuleTap((input) => mailRuleTap(input).pipe(Effect.provide(services)));
    // Receipt and statement cards' answers carry out their work here, in the tap's transaction.
    yield* chat.attachChoiceAnswers(
      (input) => answerChoice(input, scope).pipe(Effect.provide(services), Effect.provide(files)),
      (input) =>
        refusedChoice(input).pipe(
          Effect.provide(services),
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon couldn't show a card's sent-mail check", Cause.pretty(cause)),
          ),
        ),
      (input) => dismissChoice(input).pipe(Effect.provide(services)),
      (input) =>
        choiceAhead(input).pipe(
          Effect.provide(services),
          // The tap itself tries again, and says what is wrong.
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon couldn't ready a card's answer", Cause.pretty(cause)),
          ),
        ),
    );
    yield* resumeInterruptedSends(owner.orgId, yield* Clock.currentTimeMillis).pipe(
      Effect.provide(services),
      Effect.provide(files),
      Effect.catchCause((cause) =>
        Effect.logWarning("Avalon couldn't settle sends cut off by a restart", Cause.pretty(cause)),
      ),
      Effect.forkIn(scope),
    );
    const connections = yield* Connections.AvalonConnections;
    yield* (yield* Scheduler.Scheduler).register(
      "avalon-sent-look",
      connections.lookInSent(owner.orgId, (card) =>
        chat.setSendCard({
          ...card,
          orgId: owner.orgId,
          widgetId: AvalonWidgetId.make(card.widgetId),
        }),
      ),
    );
    const updaterServices = yield* Effect.context<
      AvalonChatRepository | TaskCardIndex | AvalonChatHub | SqlClient.SqlClient
    >();
    return {
      taskCardUpdater: TaskCardUpdater.layer.pipe(
        Layer.provide(Layer.succeedContext(updaterServices)),
      ),
      services: Option.some(services),
      subscribeForViewer: Option.some(hub.subscribeForViewer),
    };
  }),
).pipe(
  Layer.provide(
    Layer.mergeAll(
      AvalonPush.layer,
      AvalonHostCare.layer,
      AvalonRefusedModels.layer,
      LevelControl.layer,
      MemoryChanges.layer,
      Render.layer.pipe(
        Layer.provideMerge(Workspace.layer),
        Layer.provideMerge(
          Toolchain.layer.pipe(
            Layer.provide(ProcessRunner.layer),
            Layer.provide(FetchHttpClient.layer),
          ),
        ),
        Layer.provide(Vcs.layer),
      ),
      // Every request to a connection goes through the egress guard.
      Connections.layer.pipe(
        Layer.provide(ConnectionSecrets.layer),
        Layer.provide(McpGateway.layer),
        Layer.provide(DevFakes.egress),
        // Avalon's GitHub App: the identity agents' shells and Avalon's own GitHub writes use.
        Layer.provideMerge(
          AvalonGitHubAppSetup.layer.pipe(
            Layer.provideMerge(AvalonGitHubHook.layer.pipe(Layer.provide(ServerSecretStore.layer))),
            Layer.provideMerge(AvalonGitHubApp.layer),
            Layer.provide(AvalonGitHubApp.AvalonGitHubAppConfig.layer),
            Layer.provide(AvalonGitHubAppKey.layer.pipe(Layer.provide(ServerSecretStore.layer))),
            Layer.provide(
              Layer.unwrap(
                Config.String("AVALON_DEV_FAKE_GITHUB").pipe(
                  Config.withDefault(""),
                  Effect.map((fake) =>
                    fake === ""
                      ? Layer.merge(Keychain.layer, FetchHttpClient.layer)
                      : devAppStandIn(fake),
                  ),
                ),
              ),
            ),
          ),
        ),
        Layer.provideMerge(
          AgentSession.sessionPolicyLayer.pipe(
            Layer.provideMerge(
              GitHubLogin.layer.pipe(
                Layer.provide(
                  GhTool.layer.pipe(
                    Layer.provide(ProcessRunner.layer),
                    Layer.provide(FetchHttpClient.layer),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ).pipe(
      Layer.merge(Spaces.layer),
      Layer.merge(AvalonOutsideMedia.layer),
      Layer.merge(fenceLayer),
      Layer.merge(ScopedMemoryStore.liveLayer),
      Layer.merge(Operations.layer),
      // A person's sealed proposals, run only on their own Confirm.
      Layer.merge(
        ActionGateway.layer.pipe(
          Layer.provide(Operations.layer),
          Layer.provide(
            OAuthVault.layer.pipe(
              Layer.provide(ConnectionSecrets.layer),
              Layer.provide(ServerSecretStore.layer),
            ),
          ),
        ),
      ),
      Layer.merge(AvalonFiles.layer.pipe(Layer.provideMerge(storage))),
      Layer.merge(AvalonScheduled.layer),
      Layer.merge(OwnerNotices.layer),
      Layer.merge(ReferenceRates.layer.pipe(Layer.provide(EgressGuard.layer))),
      Layer.provideMerge(RoutineModel.layer),
      Layer.provideMerge(AvalonChat.layerWithWork),
      (core) => Bills.previewLayer.pipe(Layer.provideMerge(core)),
      (core) => Spaces.chatLayer.pipe(Layer.provideMerge(core)),
      (core) => MailRules.layer.pipe(Layer.provideMerge(core)),
      (core) => AvalonWhy.layer.pipe(Layer.provideMerge(core)),
    ),
  ),
  Layer.provide(
    Layer.unwrap(
      Effect.gen(function* () {
        if (yield* backgroundLoopsEnabled) {
          return Scheduler.layer;
        }
        const noopScheduler: typeof Scheduler.layer = Layer.succeed(Scheduler.Scheduler, {
          register: Effect.fn("Avalon.skipBackgroundScheduler")(() => Effect.void),
        });
        return noopScheduler;
      }),
    ),
  ),
  // Everything Avalon builds above reads the time from here: a play-test's moved clock in dev.
  Layer.provide(DevClock.layer),
  // The server's own instance: layers are shared by reference.
  Layer.provide(ManagedPolicy.layer),
);
const disabled = Layer.succeed(AvalonServer, {
  taskCardUpdater: Layer.empty,
  services: Option.none(),
  subscribeForViewer: Option.none(),
});

const runtime = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* AvalonEnabled.AvalonEnabled;
    return config.enabled
      ? enabled.pipe(
          Layer.catchCause((cause) =>
            Layer.effect(
              AvalonServer,
              config.reportFailure(cause).pipe(
                Effect.as({
                  taskCardUpdater: Layer.empty,
                  services: Option.none(),
                  subscribeForViewer: Option.none(),
                }),
              ),
            ),
          ),
        )
      : disabled;
  }),
).pipe(
  Layer.provide(AvalonEnabled.layer),
  Layer.catchCause((cause) =>
    Layer.effect(
      AvalonServer,
      Effect.logError("Avalon disabled: invalid configuration.", Cause.pretty(cause)).pipe(
        Effect.as({
          taskCardUpdater: Layer.empty,
          services: Option.none(),
          subscribeForViewer: Option.none(),
        }),
      ),
    ),
  ),
);

const middleware = HttpRouter.middleware<{ provides: AvalonServer }>()(
  Effect.gen(function* () {
    const avalon = yield* AvalonServer;
    return (effect) => Effect.provideService(effect, AvalonServer, avalon);
  }),
).layer;

export const layer = middleware.pipe(
  Layer.provideMerge(runtime),
  Layer.provideMerge(
    Layer.mergeAll(SessionCarry.layer, AvalonSessionContext.layer, AvalonCacheSessions.layer),
  ),
);

const taskCardUpdater = Layer.unwrap(
  Effect.gen(function* () {
    const avalon = yield* AvalonServer;
    return Option.isSome(avalon.services)
      ? avalon.taskCardUpdater.pipe(
          Layer.catchCause(() =>
            Layer.effectDiscard(Effect.logWarning("Avalon task card updater disabled.")),
          ),
        )
      : Layer.empty;
  }),
);

const attachModels = Layer.unwrap(
  Effect.map(AvalonServer, ({ services }) =>
    Option.match(services, {
      onNone: () => Layer.empty,
      onSome: (running) =>
        RoutineModel.attachModels.pipe(
          Layer.provide(
            Layer.succeed(
              RoutineModel.RoutineModel,
              Context.get(running, RoutineModel.RoutineModel),
            ),
          ),
        ),
    }),
  ),
);

export const mcpLayer = (base: Parameters<typeof AvalonMcp.transport>[0]) =>
  Layer.mergeAll(
    AvalonMcp.transport(base),
    AvalonTasksKeyMcp.layer,
    taskCardUpdater,
    // The running server has its models only here, after the registry Avalon is built with.
    attachModels,
  );

export const mcpRegistryLayer = <E, R, E2, R2>(
  base: Layer.Layer<McpSessionRegistry.McpSessionRegistry, E, R>,
  settings: Layer.Layer<ServerSettingsService, E2, R2>,
) =>
  AvalonMcp.registry(base).pipe(
    Layer.provideMerge(layer),
    // Only the running server creates companies whose country starts not chosen; tests keep India's.
    Layer.provide(Layer.succeed(AvalonNewCompanyCountryUnset, true)),
    // The chat service takes this optionally, so the running server names it here.
    Layer.provide(AvalonAttachmentStore.layer),
    Layer.provide(settings),
    Layer.provide(SqlitePersistence.layerConfig),
  );

export const layerRoutes = Layer.mergeAll(
  OpenBeneath.layerStartupProbe,
  ServerHttp.layerAvalonVisualLibraryRoute,
  AvalonVisualFonts.layer,
  AvalonPeopleHttp.layer,
  AvalonRecoveryHttp.layer,
  AvalonExportHttp.layer,
  AvalonFilesHttp.layer,
  AvalonOutsideMediaHttp.layer,
  AvalonGitHubAppSetupHttp.layer,
  AvalonGitHubHookHttp.layer,
  OldAddresses.layer,
);
