import type { KinScheduled } from "./scheduled/KinScheduled.ts";
import type { KinMailRules } from "./arrivals/KinMailRules.ts";
import type { KinAsks } from "./questions/KinAsks.ts";
import type * as Layer from "effect/Layer";
import type { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import * as Context from "effect/Context";
import * as Option from "effect/Option";
import type { KinIdentity } from "./chat/KinIdentity.ts";
import type { KinChatService } from "./chat/KinChatServiceKey.ts";
import type { KinChatPins } from "./chat/pins.ts";
import type { KinChatHub } from "./chat/KinChatHub.ts";
import type { KinGroups } from "./chat/KinGroups.ts";
import type { KinRefreshHub } from "./chat/KinRefreshHub.ts";
import type { KinFloor } from "./floor/KinFloor.ts";
import type { KinVisualHosts } from "./chat/KinVisualHosts.ts";
import type { KinCompanySettings } from "./companySettings/KinCompanySettings.ts";
import type { KinBudget } from "./lead/KinBudget.ts";
import type { KinChatRepository } from "./chat/KinChatRepository.ts";
import type * as SqlClient from "effect/sql/SqlClient";
import type { KinEventQueue } from "./lead/KinEventQueue.ts";
import type { KinStop } from "./lead/KinStop.ts";
import type { KinLevelGate } from "./lead/LevelGate.ts";
import type { KinLevelControl } from "./levels/LevelControl.ts";
import type { MemoryRecoveryHooks } from "./memory/Memory.ts";
import type { KinMemoryChanges } from "./memory/MemoryChanges.ts";
import type { KinOwnerTimeZone } from "./triggers/ownerTimeZone.ts";
import type { KinPushDevices } from "./push/KinPushDevices.ts";
import type { KinDesktopNotices } from "./push/KinDesktopNotices.ts";
import type { KinPushPresence } from "./push/KinPushPresence.ts";
import type { KinPushSender } from "./push/KinPushSender.ts";
import type { KinPresence } from "./reply/KinPresence.ts";
import type { KinDocRenderer } from "./gendocs/render.ts";
import type { KinToolchain } from "./gendocs/toolchain.ts";
import type { KinWorkspace } from "./gendocs/workspace.ts";
import type { KinImport } from "./work/KinImport.ts";
import type { KinBillPreviews } from "./bills/bills.ts";
import type { KinRecords } from "./work/KinRecords.ts";
import type { KinConnections } from "./connections/ConnectionsService.ts";
import type { KinGitHubLogin } from "./connections/GitHubLogin.ts";
import type { KinGitHubApp } from "./github/KinGitHubApp.ts";
import type { KinAgentSessionPolicy } from "./lead/sessionPolicy.ts";
import type { KinOutsideMedia } from "./media/KinOutsideMedia.ts";
import type { KinDevClock } from "./DevClock.ts";
import type { KinHostCare } from "./host/KinHostCare.ts";
import type { KinRefusedModels } from "./lead/refusedModels.ts";

import type { KinShell } from "./shell/KinShell.ts";
import type { KinFiles } from "./files/KinFiles.ts";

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
import type { KinNumbers } from "./numbers/KinNumbers.ts";
import type { KinWhy } from "./agentReasons/KinWhy.ts";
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
  | KinWhy
  | KinAsks
  | KinNumbers
  | KinShell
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
  | KinFiles
  | KinScheduled
  | KinIdentity
  | KinDevClock
  | KinChatService
  | KinChatPins
  | KinGroups
  | KinBudget
  | KinCompanySettings
  | KinChatRepository
  | SqlClient.SqlClient
  | KinEventQueue
  | KinChatHub
  | KinRefreshHub
  | KinFloor
  | KinStop
  | KinOwnerTimeZone
  | KinVisualHosts
  | KinLevelGate
  | KinLevelControl
  | KinMemoryChanges
  | MemoryRecoveryHooks
  | KinPushDevices
  | KinDesktopNotices
  | KinPushPresence
  | KinPushSender
  | KinPresence
  | KinRecords
  | KinImport
  | KinBillPreviews
  | KinWorkspace
  | KinDocRenderer
  | KinToolchain
  | KinMailRules
  | KinConnections
  | KinGitHubLogin
  | KinGitHubApp
  | KinAgentSessionPolicy
  | KinOutsideMedia
  | KinHostCare
  | KinRefusedModels;

export class KinServer extends Context.Service<
  KinServer,
  {
    readonly taskCardUpdater: Layer.Layer<never, never, OrchestratorV2>;
    readonly services: Option.Option<Context.Context<Services>>;
    readonly subscribeForViewer: Option.Option<KinChatHub["Service"]["subscribeForViewer"]>;
  }
>()("t3/kin/KinServer") {}
