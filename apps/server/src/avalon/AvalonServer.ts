import type { AvalonScheduled } from "./scheduled/AvalonScheduled.ts";
import type { AvalonMailRules } from "./arrivals/AvalonMailRules.ts";
import type { AvalonAsks } from "./questions/AvalonAsks.ts";
import type * as Layer from "effect/Layer";
import type { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import * as Context from "effect/Context";
import * as Option from "effect/Option";
import type { AvalonIdentity } from "./chat/AvalonIdentity.ts";
import type { AvalonChatService } from "./chat/AvalonChatServiceKey.ts";
import type { AvalonChatPins } from "./chat/pins.ts";
import type { AvalonChatHub } from "./chat/AvalonChatHub.ts";
import type { AvalonGroups } from "./chat/AvalonGroups.ts";
import type { AvalonRefreshHub } from "./chat/AvalonRefreshHub.ts";
import type { AvalonFloor } from "./floor/AvalonFloor.ts";
import type { AvalonVisualHosts } from "./chat/AvalonVisualHosts.ts";
import type { AvalonCompanySettings } from "./companySettings/AvalonCompanySettings.ts";
import type { AvalonBudget } from "./lead/AvalonBudget.ts";
import type { AvalonChatRepository } from "./chat/AvalonChatRepository.ts";
import type * as SqlClient from "effect/sql/SqlClient";
import type { AvalonEventQueue } from "./lead/AvalonEventQueue.ts";
import type { AvalonStop } from "./lead/AvalonStop.ts";
import type { AvalonLevelGate } from "./lead/LevelGate.ts";
import type { AvalonLevelControl } from "./levels/LevelControl.ts";
import type { MemoryRecoveryHooks } from "./memory/Memory.ts";
import type { AvalonMemoryChanges } from "./memory/MemoryChanges.ts";
import type { AvalonOwnerTimeZone } from "./triggers/ownerTimeZone.ts";
import type { AvalonPushDevices } from "./push/AvalonPushDevices.ts";
import type { AvalonDesktopNotices } from "./push/AvalonDesktopNotices.ts";
import type { AvalonPushPresence } from "./push/AvalonPushPresence.ts";
import type { AvalonPushSender } from "./push/AvalonPushSender.ts";
import type { AvalonPresence } from "./reply/AvalonPresence.ts";
import type { AvalonDocRenderer } from "./gendocs/render.ts";
import type { AvalonToolchain } from "./gendocs/toolchain.ts";
import type { AvalonWorkspace } from "./gendocs/workspace.ts";
import type { AvalonImport } from "./work/AvalonImport.ts";
import type { AvalonBillPreviews } from "./bills/bills.ts";
import type { AvalonRecords } from "./work/AvalonRecords.ts";
import type { AvalonConnections } from "./connections/ConnectionsService.ts";
import type { AvalonGitHubLogin } from "./connections/GitHubLogin.ts";
import type { AvalonGitHubApp } from "./github/AvalonGitHubApp.ts";
import type { AvalonAgentSessionPolicy } from "./lead/sessionPolicy.ts";
import type { AvalonOutsideMedia } from "./media/AvalonOutsideMedia.ts";
import type { AvalonDevClock } from "./DevClock.ts";
import type { AvalonHostCare } from "./host/AvalonHostCare.ts";
import type { AvalonRefusedModels } from "./lead/refusedModels.ts";

import type { AvalonShell } from "./shell/AvalonShell.ts";
import type { AvalonFiles } from "./files/AvalonFiles.ts";

import type { SpaceSearch } from "./spaceEngine/search/SpaceSearch.ts";
import type { SpaceBuilding, SpaceEngine } from "./spaceEngine/service/SpaceEngine.ts";
import type { SpaceFiles } from "./spaceEngine/files/SpaceFiles.ts";
import type { SpaceNotes } from "./spaceEngine/notes/SpaceNotes.ts";
import type { SpaceTransfer } from "./spaceEngine/transfer/SpaceTransfer.ts";
import type { SpacePrints } from "./spaceEngine/prints/SpacePrints.ts";
import type { SpaceLive } from "./spaceEngine/live/SpaceLive.ts";
import type { SpaceRecords } from "./spaceEngine/service/SpaceRecords.ts";
import type { SpaceViews } from "./spaceEngine/views/SpaceViews.ts";
import type { SpaceFeeds } from "./spaceEngine/feeds/SpaceFeeds.ts";
import type { SpaceTriggers } from "./spaceEngine/triggers/SpaceTriggers.ts";
import type { SpaceWaits } from "./spaceEngine/waits/service.ts";
import type { AvalonNumbers } from "./numbers/AvalonNumbers.ts";
import type { AvalonWhy } from "./agentReasons/AvalonWhy.ts";
import type { Operations } from "./operations/Operations.ts";
import type { ActionGateway } from "./operations/ActionGateway.ts";
import type { AgentFence } from "./fence/AgentFence.ts";
import type { BlobStore } from "./storage/BlobStore.ts";
import type { ScopedMemoryStore } from "./storage/ScopedMemoryStore.ts";

export type Services =
  | AgentFence
  | BlobStore
  | ScopedMemoryStore
  | Operations
  | ActionGateway
  | AvalonWhy
  | AvalonAsks
  | AvalonNumbers
  | AvalonShell
  | SpaceBuilding
  | SpaceEngine
  | SpaceSearch
  | SpaceFiles
  | SpaceNotes
  | SpaceTransfer
  | SpacePrints
  | SpaceLive
  | SpaceRecords
  | SpaceViews
  | SpaceTriggers
  | SpaceFeeds
  | SpaceWaits
  | AvalonFiles
  | AvalonScheduled
  | AvalonIdentity
  | AvalonDevClock
  | AvalonChatService
  | AvalonChatPins
  | AvalonGroups
  | AvalonBudget
  | AvalonCompanySettings
  | AvalonChatRepository
  | SqlClient.SqlClient
  | AvalonEventQueue
  | AvalonChatHub
  | AvalonRefreshHub
  | AvalonFloor
  | AvalonStop
  | AvalonOwnerTimeZone
  | AvalonVisualHosts
  | AvalonLevelGate
  | AvalonLevelControl
  | AvalonMemoryChanges
  | MemoryRecoveryHooks
  | AvalonPushDevices
  | AvalonDesktopNotices
  | AvalonPushPresence
  | AvalonPushSender
  | AvalonPresence
  | AvalonRecords
  | AvalonImport
  | AvalonBillPreviews
  | AvalonWorkspace
  | AvalonDocRenderer
  | AvalonToolchain
  | AvalonMailRules
  | AvalonConnections
  | AvalonGitHubLogin
  | AvalonGitHubApp
  | AvalonAgentSessionPolicy
  | AvalonOutsideMedia
  | AvalonHostCare
  | AvalonRefusedModels;

export class AvalonServer extends Context.Service<
  AvalonServer,
  {
    readonly taskCardUpdater: Layer.Layer<never, never, OrchestratorV2>;
    readonly services: Option.Option<Context.Context<Services>>;
    readonly subscribeForViewer: Option.Option<AvalonChatHub["Service"]["subscribeForViewer"]>;
  }
>()("t3/avalon/AvalonServer") {}
