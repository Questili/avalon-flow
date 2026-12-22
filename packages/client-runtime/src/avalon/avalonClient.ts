import {
  AVALON_PULSE_LATER_SENSES,
  AVALON_CHAT_WS_METHODS,
  AVALON_CHAT_PROMISE_BATCH,
  AVALON_PEOPLE_WS_METHODS,
  AvalonChatError,
  type EnvironmentId,
  type AvalonBillsListInput,
  type AvalonChatHistoryInput,
  type AvalonAskId,
  type AvalonChatId,
  type AvalonDesktopNotice,
  type AvalonDesktopNoticesInput,
  type AvalonChatMembersInput,
  type AvalonChatPinsInput,
  type AvalonCompanyProfileInput,
  type AvalonCompanySettingsGetInput,
  type AvalonReceiptsInput,
  type AvalonCashInput,
  type AvalonOutlookInput,
  type AvalonMoneyBudgetsInput,
  type AvalonRecipesInput,
  type AvalonListsInput,
  type AvalonMoneySummaryInput,
  type AvalonDocDiffInput,
  type AvalonDocGetInput,
  type AvalonBudgetGetInput,
  type AvalonHostInput,
  type AvalonCacheDailyInput,
  type AvalonAppRequirementInput,
  type AvalonAppBuildsInput,
  type AvalonAppHelpInput,
  type AvalonOrgGetInput,
  type AvalonGoalsInput,
  type AvalonBriefsInput,
  type AvalonCheckInsInput,
  type AvalonPulseListInput,
  type AvalonOpenSubscribeInput,
  type AvalonPulseSubscribeInput,
  type AvalonMemoryListInput,
  type AvalonMemoryReadRulesInput,
  type AvalonPeopleListInput,
  type AvalonPeopleListDevicesInput,
  type AvalonRecoveryCodeInput,
  type AvalonStatementPasswordsInput,
  type AvalonAgentDefaultsInput,
  type AvalonAgentPageInput,
  type AvalonReachListInput,
  type AvalonLeadsListInput,
  type AvalonOrgsListInput,
  type AvalonOrgsListResult,
  type AvalonOwnerTimeZoneGetInput,
  type AvalonOrgId,
  type AvalonSpaceListResult,
  type AvalonPersonId,
  type AvalonPartyPageInput,
  type AvalonVisualHostsInput,
  type AvalonConnectionCallsInput,
  type AvalonConnectionRef,
  type AvalonConnectionsInput,
  type AvalonTasksKeysListInput,
  type AvalonGitHubInput,
  type AvalonProjectPageInput,
  type AvalonDealsInput,
  type AvalonDealPageInput,
  type AvalonChatPromisesInput,
  type AvalonMessageId,
  type AvalonDealStagesInput,
  type AvalonImportRunsInput,
  type AvalonWorkGetInput,
  type AvalonUiSubscribeInput,
  type AvalonUiSnapshot,
  type AvalonWorkSubscribeInput,
  type AvalonWorkListInput,
  STORED_ID,
} from "@t3tools/contracts";
import * as Arr from "effect/Array";
import * as Exit from "effect/Exit";
import * as Request from "effect/Request";
import * as RequestResolver from "effect/RequestResolver";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";

import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import type * as EnvironmentRegistry from "../connection/registry.ts";
import type { RpcSession } from "../rpc/session.ts";
import { subscribe, subscribeDynamicWithSession } from "../rpc/index.ts";
import { followStreamInEnvironment } from "../state/environmentStreams.ts";
import {
  createEnvironmentQueryAtomFamily,
  createEnvironmentSubscriptionAtomFamily,
  environmentConnectionAtom,
} from "../state/runtime.ts";
import {
  createAvalonQueryAtomFamily,
  createAvalonRpcCommand,
  refreshAvalonAccessMe,
  retryAvalonAccess,
} from "./avalonAccess.ts";
import { AVALON_BUSY } from "./avalonAnswers.ts";
import { readAvalonAskInPlace } from "./avalonAskRead.ts";
import { previousAvalonDay } from "./avalonCacheDaily.ts";
import { AVALON_LIST_ACCEPT } from "./avalonListAccept.ts";
import { avalonReachPairKey } from "./avalonReach.ts";
import type { AvalonChatState } from "./avalonInboxModel.ts";
import { avalonSessionEnds } from "./avalonSessionEnd.ts";
import { makeAvalonScreenLive, makeAvalonLiveViewer } from "./avalonScreenLive.ts";
import { AVALON_MONEY_LIVE_LABEL, avalonMoneyLiveStream } from "./avalonMoneyStream.ts";
import {
  AVALON_OPEN_LIVE_LABEL,
  AVALON_OPEN_SENSES,
  avalonOpenLiveStream,
} from "./avalonOpenStream.ts";
import { AVALON_SPACE_LABEL, avalonSpaceLiveStream } from "./avalonSpace.ts";
import { AVALON_PULSE_LIVE_LABEL, avalonPulseLiveStream } from "./avalonPulseStream.ts";
import {
  createAvalonDirectoryTrigger,
  createAvalonRefreshTriggers,
  avalonAccessMoves,
  noteAvalonDirectoryOrgs,
} from "./avalonRefresh.ts";
import {
  AVALON_CHAT_LABEL,
  AVALON_INBOX_LABEL,
  avalonInboxStream,
  makeAvalonChatStream,
  onAvalonDirectChatsChange,
  retryAvalonProbe,
  type AvalonSynced,
} from "./avalonStreams.ts";
import { createAvalonOwnerTimeZoneSync } from "./avalonTimeZone.ts";
import {
  createAvalonWorkRefreshTriggers,
  AVALON_WORK_DEAL_LISTS,
  AVALON_WORK_LABEL,
  AVALON_WORK_NOT_TASKS,
  avalonWorkListLean,
  avalonWorkLiveStream,
} from "./avalonWorkStream.ts";
import {
  AVALON_PERSON_TASKS_SHOWN,
  avalonPersonTasksCount,
  avalonTasksMostUrgent,
} from "./avalonOpenCounts.ts";
import { makeAvalonBankSenders } from "./avalonBankSenders.ts";
import { makeAvalonMailRules } from "./avalonMailRulesRpc.ts";
import { makeAvalonBillSenders } from "./avalonBillSenders.ts";
import { makeAvalonOutsideMedia } from "./avalonOutsideMedia.ts";

/** A dropped connection can leave a read pending; "Load earlier" fails after this and offers Retry. */
const AVALON_HISTORY_PAGE_TIMEOUT = Duration.seconds(20);
const isAvalonChatError = Schema.is(AvalonChatError);

const currentEnvironmentId = EnvironmentSupervisor.EnvironmentSupervisor.pipe(
  Effect.map((supervisor) => supervisor.target.environmentId),
);

/** An Avalon read as an effect, through the command's scope check, on the session's own host. */
export function avalonGuardedRead<Input, A, E>(command: {
  readonly run: (
    registry: AtomRegistry.AtomRegistry,
    target: { readonly environmentId: EnvironmentId; readonly input: Input },
  ) => Effect.Effect<A, E>;
}) {
  return (input: Input) =>
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const environmentId = yield* currentEnvironmentId;
      return yield* command.run(registry, { environmentId, input });
    });
}

/** What one app adds to the shared Avalon client. Everything else is the same on web and phone. */
export interface AvalonClientPlatform<R> {
  /**
   * The device cache the chat list and each chat load from and save to (the phone's). Nothing else
   * is kept on a device: memory, docs and Work may be the owner's alone, and old counts mislead.
   */
  readonly cacheStream?: <A, E, R2>(stream: Stream.Stream<A, E, R2>) => Stream.Stream<A, E, R2 | R>;
  /** After each directory answer: the phone keeps it, and its identity, on the device. */
  readonly onOrgs?: (
    environmentId: EnvironmentId,
    result: AvalonOrgsListResult,
  ) => Effect.Effect<void, never, R>;
  /** The phone's Clients shows each project's task counts from `workChoices`, so any change moves it. */
  readonly choicesFollowTasks?: boolean;
}

/**
 * Avalon's reads and commands for one app: atoms, refresh triggers and single-flight keys, made once
 * on that app's connection runtime and registry. The host decides every permission; a command's
 * `permissionAtom` only hides what it would refuse.
 */
export function makeAvalonClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  registry: AtomRegistry.AtomRegistry,
  platform: AvalonClientPlatform<R> = {},
) {
  // Avalon reads are client-guarded too, so they go through the command's scope check.
  const orgsRead = createAvalonRpcCommand(runtime, {
    label: "avalon:orgs:read",
    tag: AVALON_CHAT_WS_METHODS.orgsList,
  });
  const historyRead = createAvalonRpcCommand(runtime, {
    label: "avalon:history:read",
    tag: AVALON_CHAT_WS_METHODS.chatHistory,
  });

  const leadsRead = createAvalonRpcCommand(runtime, {
    label: "avalon:leads:read",
    tag: "avalon.leads.list",
  });

  const reachRead = createAvalonRpcCommand(runtime, {
    label: "avalon:reach:read",
    tag: "avalon.reach.list",
  });
  const readReach = avalonGuardedRead(reachRead);

  const agentPageRead = createAvalonRpcCommand(runtime, {
    label: "avalon:agent-page:read",
    tag: "avalon.lead.page",
  });
  const readAgentPage = avalonGuardedRead(agentPageRead);

  const instructionsRead = createAvalonRpcCommand(runtime, {
    label: "avalon:agent-instructions:read",
    tag: "avalon.lead.instructions",
  });
  const readInstructions = avalonGuardedRead(instructionsRead);

  const agentDefaultsRead = createAvalonRpcCommand(runtime, {
    label: "avalon:agent-defaults:read",
    tag: "avalon.agents.defaults",
  });
  const readAgentDefaults = avalonGuardedRead(agentDefaultsRead);

  const visualHostsRead = createAvalonRpcCommand(runtime, {
    label: "avalon:visual-hosts:read",
    tag: "avalon.visuals.hosts.list",
  });
  const readVisualHosts = avalonGuardedRead(visualHostsRead);

  const connectionsRead = createAvalonRpcCommand(runtime, {
    label: "avalon:connections:read",
    tag: "avalon.connections.list",
  });
  const readConnections = avalonGuardedRead(connectionsRead);
  const connectionRead = createAvalonRpcCommand(runtime, {
    label: "avalon:connection:read",
    tag: "avalon.connections.get",
  });
  const readConnection = avalonGuardedRead(connectionRead);
  const connectionCallsRead = createAvalonRpcCommand(runtime, {
    label: "avalon:connection-calls:read",
    tag: "avalon.connections.calls",
  });
  const readConnectionCalls = avalonGuardedRead(connectionCallsRead);
  const myMailboxRead = createAvalonRpcCommand(runtime, {
    label: "avalon:my-mailbox:read",
    tag: "avalon.connections.mine",
  });
  const readMyMailbox = avalonGuardedRead(myMailboxRead);
  const githubRead = createAvalonRpcCommand(runtime, {
    label: "avalon:github:read",
    tag: "avalon.github.connect.status",
  });
  const readGitHub = avalonGuardedRead(githubRead);
  const githubReposRead = createAvalonRpcCommand(runtime, {
    label: "avalon:github-repos:read",
    tag: "avalon.github.repos",
  });
  const readGitHubRepos = avalonGuardedRead(githubReposRead);

  const membersRead = createAvalonRpcCommand(runtime, {
    label: "avalon:chat-members:read",
    tag: AVALON_CHAT_WS_METHODS.chatMembers,
  });
  const readMembers = avalonGuardedRead(membersRead);
  const pinsRead = createAvalonRpcCommand(runtime, {
    label: "avalon:chat-pins:read",
    tag: AVALON_CHAT_WS_METHODS.chatPins,
  });
  const readPins = avalonGuardedRead(pinsRead);
  const workingRead = createAvalonRpcCommand(runtime, {
    label: "avalon:chat-working:read",
    tag: AVALON_CHAT_WS_METHODS.chatWorking,
  });
  const readWorking = avalonGuardedRead(workingRead);
  const peopleRead = createAvalonRpcCommand(runtime, {
    label: "avalon:people:read",
    tag: AVALON_PEOPLE_WS_METHODS.peopleList,
  });
  const readPeople = avalonGuardedRead(peopleRead);
  const invitesRead = createAvalonRpcCommand(runtime, {
    label: "avalon:invites:read",
    tag: AVALON_PEOPLE_WS_METHODS.peopleListInvites,
  });
  const readInvites = avalonGuardedRead(invitesRead);
  const devicesRead = createAvalonRpcCommand(runtime, {
    label: "avalon:devices:read",
    tag: AVALON_PEOPLE_WS_METHODS.peopleListDevices,
  });
  const readDevices = avalonGuardedRead(devicesRead);
  const recoveryCodeRead = createAvalonRpcCommand(runtime, {
    label: "avalon:recovery-code:read",
    tag: AVALON_PEOPLE_WS_METHODS.peopleRecoveryCode,
  });
  const readRecoveryCode = avalonGuardedRead(recoveryCodeRead);
  const statementPasswordsList = createAvalonRpcCommand(runtime, {
    label: "avalon:statement:passwords:list",
    tag: "avalon.work.statementPasswords",
  });
  const readStatementPasswords = avalonGuardedRead(statementPasswordsList);
  const profilesRead = createAvalonRpcCommand(runtime, {
    label: "avalon:profiles:read",
    tag: AVALON_PEOPLE_WS_METHODS.peopleProfiles,
  });
  const readProfiles = avalonGuardedRead(profilesRead);
  const asksGet = createAvalonRpcCommand(runtime, {
    label: "avalon:asks:get",
    tag: AVALON_CHAT_WS_METHODS.asksGet,
  });
  const readAsk = avalonGuardedRead(asksGet);
  const tasksKeysRead = createAvalonRpcCommand(runtime, {
    label: "avalon:tasks-keys:read",
    tag: "avalon.tasksKeys.list",
  });
  const readTasksKeys = avalonGuardedRead(tasksKeysRead);

  const memoryRead = createAvalonRpcCommand(runtime, {
    label: "avalon:memory:read",
    tag: "avalon.memory.list",
  });
  const readMemory = avalonGuardedRead(memoryRead);
  const rulesRead = createAvalonRpcCommand(runtime, {
    label: "avalon:memory:rules:read",
    tag: "avalon.memory.readRules",
  });
  const readRules = avalonGuardedRead(rulesRead);
  const budgetRead = createAvalonRpcCommand(runtime, {
    label: "avalon:budget:read",
    tag: "avalon.budget.get",
  });
  const readBudget = avalonGuardedRead(budgetRead);
  const companySettingsRead = createAvalonRpcCommand(runtime, {
    label: "avalon:companySettings:read",
    tag: "avalon.companySettings.get",
  });
  const readCompanySettings = avalonGuardedRead(companySettingsRead);
  const hostStatusRead = createAvalonRpcCommand(runtime, {
    label: "avalon:host:status:read",
    tag: "avalon.host.status",
  });
  const readHostStatus = avalonGuardedRead(hostStatusRead);
  const readHostStatusList = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:host:status-list:read",
      tag: "avalon.host.statusList",
    }),
  );
  const readAppRequirement = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:app:requirement:read",
      tag: "avalon.app.requirement",
    }),
  );
  const readAppBuilds = avalonGuardedRead(
    createAvalonRpcCommand(runtime, { label: "avalon:app:builds:read", tag: "avalon.app.builds" }),
  );
  const readAppHelp = avalonGuardedRead(
    createAvalonRpcCommand(runtime, { label: "avalon:app:help:read", tag: "avalon.app.help" }),
  );
  const cacheDaily = createAvalonRpcCommand(runtime, {
    label: "avalon:host:cache-daily",
    tag: "avalon.host.cacheDaily",
  });
  const readCacheDaily = avalonGuardedRead(cacheDaily);
  const orgStateRead = createAvalonRpcCommand(runtime, {
    label: "avalon:org:read",
    tag: "avalon.org.get",
  });
  const readOrgState = avalonGuardedRead(orgStateRead);
  const pulseRead = createAvalonRpcCommand(runtime, {
    label: "avalon:pulse:read",
    tag: "avalon.pulse.read",
  });
  const readPulse = avalonGuardedRead(pulseRead);
  const goalsRead = createAvalonRpcCommand(runtime, {
    label: "avalon:goals:read",
    tag: "avalon.goals.list",
  });
  const readGoals = avalonGuardedRead(goalsRead);
  const checkInsRead = createAvalonRpcCommand(runtime, {
    label: "avalon:checkIns:read",
    tag: "avalon.checkIns.list",
  });
  const readCheckIns = avalonGuardedRead(checkInsRead);
  const briefsRead = createAvalonRpcCommand(runtime, {
    label: "avalon:briefs:read",
    tag: "avalon.briefs.list",
  });
  const readBriefs = avalonGuardedRead(briefsRead);

  const workSummaryRead = createAvalonRpcCommand(runtime, {
    label: "avalon:work:summary:read",
    tag: "avalon.work.summary",
  });
  const readWorkSummary = avalonGuardedRead(workSummaryRead);
  const workListRead = createAvalonRpcCommand(runtime, {
    label: "avalon:work:list:read",
    tag: "avalon.work.list",
    execute: avalonWorkListLean,
  });
  const readWorkList = avalonGuardedRead(workListRead);
  const chatPromises = createAvalonRpcCommand(runtime, {
    label: "avalon:work:chatPromises:read",
    tag: "avalon.work.chatPromises",
  });
  const readChatPromises = avalonGuardedRead(chatPromises);
  type Read = ReturnType<typeof readChatPromises>;
  class InlinePromises extends Request.Class<
    {
      session: RpcSession;
      environmentId: EnvironmentId;
      orgId: AvalonOrgId;
      messageId: AvalonMessageId;
    },
    Effect.Success<Read>,
    Effect.Error<Read>
  > {}
  const inlinePromises = RequestResolver.makeWith<InlinePromises>({
    batchKey: ({ request }) => request.session,
    delay: Effect.yieldNow,
    collectWhile: (entries) => entries.size < AVALON_CHAT_PROMISE_BATCH,
    runAll: Effect.fnUntraced(function* (entries) {
      for (const group of Object.values(Arr.groupBy(entries, (entry) => entry.request.orgId))) {
        const [first, ...rest] = group;
        const { environmentId, orgId, messageId } = first.request;
        const read = (id: AvalonMessageId, additional?: readonly AvalonMessageId[]) =>
          Effect.exit(
            chatPromises.run(registry, {
              environmentId,
              input: { orgId, messageId: id, result: "open", additional },
            }),
          );
        const result = yield* read(
          messageId,
          rest.map((e) => e.request.messageId),
        );
        if (Exit.isFailure(result)) {
          for (const entry of group) entry.completeUnsafe(result);
          continue;
        }
        const { additional, ...page } = result.value;
        first.completeUnsafe(Exit.succeed(page));
        // Older hosts answer only the primary message.
        for (const [i, entry] of rest.entries()) {
          const extra = additional?.[i];
          entry.completeUnsafe(extra ? Exit.succeed(extra) : yield* read(entry.request.messageId));
        }
      }
    }),
  });
  const workItemRead = createAvalonRpcCommand(runtime, {
    label: "avalon:work:item:read",
    tag: "avalon.work.get",
  });
  const readWorkItem = avalonGuardedRead(workItemRead);
  const workZoneRead = createAvalonRpcCommand(runtime, {
    label: "avalon:work:zone:read",
    tag: "avalon.triggers.getTimeZone",
  });
  const readWorkZone = avalonGuardedRead(workZoneRead);
  const workClientsRead = createAvalonRpcCommand(runtime, {
    label: "avalon:work:clients:read",
    tag: "avalon.work.parties",
  });
  const readWorkClients = avalonGuardedRead(workClientsRead);
  const workClientRead = createAvalonRpcCommand(runtime, {
    label: "avalon:work:client:read",
    tag: "avalon.work.party",
  });
  const readWorkClient = avalonGuardedRead(workClientRead);
  const workProjectsRead = createAvalonRpcCommand(runtime, {
    label: "avalon:work:projects:read",
    tag: "avalon.work.projects",
  });
  const readWorkProjects = avalonGuardedRead(workProjectsRead);
  const workProjectRead = createAvalonRpcCommand(runtime, {
    label: "avalon:work:project:read",
    tag: "avalon.work.project",
  });
  const readWorkProject = avalonGuardedRead(workProjectRead);
  const readWorkDeals = avalonGuardedRead(
    createAvalonRpcCommand(runtime, { label: "avalon:work:deals:read", tag: "avalon.work.deals" }),
  );
  const readWorkDeal = avalonGuardedRead(
    createAvalonRpcCommand(runtime, { label: "avalon:work:deal:read", tag: "avalon.work.deal" }),
  );
  const readSpaces = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:spaces:list:read",
      tag: "avalon.spaces.list",
    }),
  );
  const readWorkDealStages = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:work:deal-stages:read",
      tag: "avalon.work.dealStages",
    }),
  );
  const readImportRuns = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:import:runs:read",
      tag: "avalon.import.runs",
    }),
  );
  const workHistoryRead = createAvalonRpcCommand(runtime, {
    label: "avalon:work:history:read",
    tag: "avalon.work.history",
  });

  const workListsRead = createAvalonRpcCommand(runtime, {
    label: "avalon:work:lists:read",
    tag: "avalon.work.lists",
  });
  const readWorkLists = avalonGuardedRead(workListsRead);
  const workMoneyRead = createAvalonRpcCommand(runtime, {
    label: "avalon:work:money:read",
    tag: "avalon.work.money",
  });
  const readWorkMoney = avalonGuardedRead(workMoneyRead);
  const billsRead = createAvalonRpcCommand(runtime, {
    label: "avalon:bills:read",
    tag: "avalon.bills.list",
  });
  const readBills = avalonGuardedRead(billsRead);
  const workCashRead = createAvalonRpcCommand(runtime, {
    label: "avalon:work:cash:read",
    tag: "avalon.work.cash",
  });
  const readWorkCash = avalonGuardedRead(workCashRead);
  const workOutlookRead = createAvalonRpcCommand(runtime, {
    label: "avalon:work:outlook:read",
    tag: "avalon.work.outlook",
  });
  const readWorkOutlook = avalonGuardedRead(workOutlookRead);
  const workBudgetsRead = createAvalonRpcCommand(runtime, {
    label: "avalon:work:budgets:read",
    tag: "avalon.work.budgets",
  });
  const readWorkBudgets = avalonGuardedRead(workBudgetsRead);
  const workDatesRead = createAvalonRpcCommand(runtime, {
    label: "avalon:work:dates:read",
    tag: "avalon.work.dates",
  });
  const companyProfileRead = createAvalonRpcCommand(runtime, {
    label: "avalon:company:read",
    tag: "avalon.work.companyProfile",
  });
  const readCompanyProfile = avalonGuardedRead(companyProfileRead);
  const receiptsRead = createAvalonRpcCommand(runtime, {
    label: "avalon:work:receipts:read",
    tag: "avalon.work.receipts",
  });
  const readReceipts = avalonGuardedRead(receiptsRead);
  const recipesRead = createAvalonRpcCommand(runtime, {
    label: "avalon:docs:recipes:read",
    tag: "avalon.docs.recipes",
  });
  const readRecipes = avalonGuardedRead(recipesRead);

  // One per host and org, so a retry reaches the running counts stream without restarting it.
  const workRetries = new Map<string, PubSub.PubSub<void>>();
  const workRetriesOf = (environmentId: EnvironmentId, orgId: AvalonOrgId) => {
    const key = JSON.stringify([environmentId, orgId]);
    let retries = workRetries.get(key);
    if (retries === undefined) {
      // Taps while a read runs fold into one more read.
      retries = Effect.runSync(PubSub.sliding<void>(1));
      workRetries.set(key, retries);
    }
    return retries;
  };

  /** Reads Work's counts again inside the running stream, keeping what it holds meanwhile. */
  const retryAvalonWorkLive = (environmentId: EnvironmentId, orgId: AvalonOrgId) =>
    Effect.runSync(PubSub.publish(workRetriesOf(environmentId, orgId), undefined));

  /** Work's change number and counts, kept current by the host's own announcements. */
  const workLive = createEnvironmentSubscriptionAtomFamily(runtime, {
    label: AVALON_WORK_LABEL,
    subscribe: (input: AvalonWorkSubscribeInput) =>
      avalonWorkLiveStream(
        input,
        (summaryInput) =>
          readWorkSummary(summaryInput).pipe(
            Effect.provideService(AtomRegistry.AtomRegistry, registry),
          ),
        Stream.unwrap(
          currentEnvironmentId.pipe(
            Effect.map((environmentId) =>
              Stream.fromPubSub(workRetriesOf(environmentId, input.orgId)),
            ),
          ),
        ),
      ),
  });
  const avalonWorkRefreshOn = createAvalonWorkRefreshTriggers(runtime, workLive);
  // Counts this app's adds of bills per company: a bill that came back leaves the batch an earlier
  // read listed it in, and no expense moves to say so.
  const billsAddedFamily = Atom.family((_key: string) => Atom.make(0).pipe(Atom.keepAlive));
  const billsAdded = (target: {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly orgId: AvalonOrgId };
  }) => billsAddedFamily(`${target.environmentId}:${target.input.orgId}`);

  // Expenses move as bills are read and kept; the screen follows the batch's card for the rest.
  const billsMoved = avalonWorkRefreshOn(["expenses"], (target) =>
    Atom.make(
      (get) => `${get(billsAdded(target))}:${get(avalonRefreshOn("moneyStatements")(target))}`,
    ),
  );
  const billsChangesFamily = Atom.family((key: string) => {
    const [environmentId, orgId] = JSON.parse(key) as [EnvironmentId, AvalonOrgId];
    const moved = billsMoved({ environmentId, input: { orgId } });
    let last: string | undefined;
    let count = 0;
    return Atom.make((get) => {
      const now = get(moved);
      if (now !== last) {
        last = now;
        count += 1;
      }
      return count;
    });
  });

  const workFilesRead = createAvalonRpcCommand(runtime, {
    label: "avalon:work:files:read",
    tag: "avalon.work.files",
  });
  const docRead = createAvalonRpcCommand(runtime, {
    label: "avalon:docs:doc:read",
    tag: "avalon.docs.get",
  });
  const readDoc = avalonGuardedRead(docRead);
  const docDiffRead = createAvalonRpcCommand(runtime, {
    label: "avalon:docs:diff:read",
    tag: "avalon.docs.diff",
  });
  const readDocDiff = avalonGuardedRead(docDiffRead);

  /** A read refreshed whenever the host says its topic changed; a reconnect resumes it. */
  const avalonRefreshOn = createAvalonRefreshTriggers(runtime);
  const syncAvalonOwnerTimeZone = createAvalonOwnerTimeZoneSync(runtime);
  const readOrgs = avalonGuardedRead(orgsRead);
  const readLeads = avalonGuardedRead(leadsRead);
  const readHistory = avalonGuardedRead(historyRead);

  // Hosts that answered `avalon.orgs.list` this run, plus a saved host. Their `unavailable` is an
  // outage to wait out; `disabled` is how a host says Avalon is off.
  const knownAvalonHosts = new Set<EnvironmentId>();
  const markAvalonHostKnown = (environmentId: EnvironmentId) => {
    knownAvalonHosts.add(environmentId);
  };
  const cached = platform.cacheStream ?? (<A, E, R2>(stream: Stream.Stream<A, E, R2>) => stream);

  /** Who is in a chat, by name: a group's authors, mentions and details. */
  const chatMembers = createAvalonQueryAtomFamily(runtime, {
    label: "avalon:chat-members",
    execute: Effect.fn("AvalonClient.chatMembers")(function* (input: AvalonChatMembersInput) {
      return yield* readMembers(input);
    }),
    staleTimeMs: 30_000,
    refreshTrigger: createAvalonDirectoryTrigger(runtime, "people"),
  });

  /** What a chat's messages were handed to other agents for; the screen refreshes it on change. */
  const chatWorking = createAvalonQueryAtomFamily(runtime, {
    label: "avalon:chat-working",
    execute: Effect.fn("AvalonClient.chatWorking")(function* (input: AvalonChatMembersInput) {
      return yield* readWorking(input);
    }),
    staleTimeMs: 30_000,
  });

  /** Reads a chat's members again whenever its stream says who is in it, its name or lead changed. */
  const rereadMembersOnChange =
    (chatId: AvalonChatId) =>
    <E, R>(stream: Stream.Stream<AvalonSynced<AvalonChatState>, E, R>) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const environmentId = yield* currentEnvironmentId;
          let seen = 0;
          return stream.pipe(
            Stream.tap((view) =>
              Effect.sync(() => {
                if (view.value.memberChanges === seen) return;
                seen = view.value.memberChanges;
                registry.refresh(chatMembers({ environmentId, input: { chatId } }));
              }),
            ),
          );
        }),
      );

  const chatStream = makeAvalonChatStream(
    (input) => readHistory(input).pipe(Effect.provideService(AtomRegistry.AtomRegistry, registry)),
    avalonAccessMoves(runtime, registry),
  );

  /**
   * One shared `avalon.leads.list` read per `(environment, company)`. Asking `includeRetired: true`
   * lets owners and co-owners share one read across pickers and retired-agent views, while the host
   * ignores `includeRetired` for teammates. Only agent-owned task changes (or non-row hosts) move a
   * lead's In hand line, so unrelated human task edits do not refetch `avalon.leads.list`.
   */
  const leadsAll = createAvalonQueryAtomFamily(runtime, {
    label: "avalon:leads",
    execute: Effect.fn("AvalonClient.leads")(function* (input: { readonly orgId: AvalonOrgId }) {
      return yield* readLeads({ orgId: input.orgId, includeRetired: true });
    }),
    staleTimeMs: 30_000,
    refreshTrigger: (
      target: {
        readonly environmentId: EnvironmentId;
        readonly input: { readonly orgId: AvalonOrgId };
      },
      cache: Atom.Atom<
        AsyncResult.AsyncResult<Effect.Success<ReturnType<typeof readLeads>>, unknown>
      >,
    ) => {
      let lastArrival = 0;
      let lastEpoch: number | undefined;
      let agentWorkMoved = 0;
      const seenAgentKeys = new Set<string>();
      const trigger = avalonWorkRefreshOn(["work"], avalonRefreshOn("leads"), (held, get) => {
        if (held.rows === null) {
          return Math.max(held.unnamed, held.unlisted, held.lists["work"] ?? 0);
        }
        const currentLeads = Option.getOrUndefined(AsyncResult.value(get.once(cache)));
        const trackedKeys = new Set(
          currentLeads?.leads.flatMap((lead) =>
            (lead.tracking ?? []).flatMap((item) => (item.key === undefined ? [] : [item.key])),
          ) ?? [],
        );
        // A new epoch starts its arrivals, move high-water mark, and seen agent keys over.
        if (held.rows.epoch !== lastEpoch) {
          lastEpoch = held.rows.epoch;
          lastArrival = 0;
          agentWorkMoved = 0;
          seenAgentKeys.clear();
        }
        let nextArrival = lastArrival;
        for (const entry of held.rows.entries.values()) {
          if (entry.arrival <= lastArrival) continue;
          if (entry.arrival > nextArrival) nextArrival = entry.arrival;
          if (entry.list !== null && entry.list !== "work") continue;
          const isAgent = entry.record?.owner._tag === "agent";
          if (
            entry.record === null ||
            isAgent ||
            trackedKeys.has(entry.key) ||
            seenAgentKeys.has(entry.key)
          ) {
            agentWorkMoved = Math.max(agentWorkMoved, entry.seq);
            if (isAgent) seenAgentKeys.add(entry.key);
            else seenAgentKeys.delete(entry.key);
          }
        }
        lastArrival = nextArrival;
        return Math.max(agentWorkMoved, held.unnamed, held.unlisted);
      });
      return trigger(target);
    },
  });
  const liveLeadsFamily = Atom.family((key: string) => {
    const [environmentId, orgId] = JSON.parse(key) as [EnvironmentId, AvalonOrgId];
    const source = leadsAll({ environmentId, input: { orgId } });
    return Atom.readable(
      (get) =>
        AsyncResult.map(get(source), (result) => ({
          ...result,
          leads: result.leads.filter((lead) => lead.retired === undefined),
        })),
      (refresh) => refresh(source),
    ).pipe(Atom.withLabel(`avalon:leads:live:${environmentId}:${orgId}`));
  });
  const leads = ({
    environmentId,
    input,
  }: {
    readonly environmentId: EnvironmentId;
    readonly input: AvalonLeadsListInput;
  }) =>
    input.includeRetired === true
      ? leadsAll({ environmentId, input: { orgId: input.orgId } })
      : liveLeadsFamily(JSON.stringify([environmentId, input.orgId]));

  /** The same list with the owner's retired agents after the live ones. Only the owner asks. */
  const withRetired = (orgId: AvalonOrgId): AvalonLeadsListInput => ({
    orgId,
    includeRetired: true,
  });

  /** Both lead views share one read per `(environment, company)`. */
  const refreshLeads = (environmentId: EnvironmentId, orgId: AvalonOrgId) => {
    registry.refresh(leadsAll({ environmentId, input: { orgId } }));
  };

  /** Being let message a lead, or losing that, changes what `avalon.leads.list` answers. */
  const rereadLeadsOnChange = onAvalonDirectChatsChange((environmentId, orgIds) => {
    // A new direct chat may be with an agent the directory hasn't named yet.
    registry.refresh(avalonClient.orgs({ environmentId, input: {} }));
    for (const orgId of orgIds) refreshLeads(environmentId, orgId);
  });

  const liveViewer = makeAvalonLiveViewer(runtime);
  // Unlike chat history, a figure is never usable offline. A fresh stream belongs to exactly
  // one viewer and socket; even a buffered item from an earlier socket must be discarded.
  const uiViews = Atom.family((key: string) => {
    const { environmentId, input } = JSON.parse(key) as {
      environmentId: EnvironmentId;
      input: AvalonUiSubscribeInput;
    };
    const access = Atom.map(
      liveViewer({ environmentId, orgId: input.orgId }),
      (scope) => scope.viewer,
    );
    const connection = environmentConnectionAtom(runtime, environmentId);
    const socket = Atom.make((get) => {
      const link = AsyncResult.getOrElse(get(connection), () => null);
      return link?.[0].phase === "connected" ? Option.getOrNull(link[1]) : null;
    }).pipe(Atom.setIdleTTL(0));
    // A revoked chat must not resubscribe on the same socket while the old screen unmounts.
    const grant = Atom.make((get) => {
      const session = get(socket);
      if (!session) return null;
      const scope = avalonSessionEnds.chatScope(environmentId, input.chatId);
      get.addFinalizer(scope.onGone(() => get.setSelf(null)));
      return session;
    }).pipe(Atom.setIdleTTL(0));
    const epoch = Atom.make((get) => {
      const session = get(grant);
      if (!session || get(access) === null) return null;
      const stream = subscribeDynamicWithSession("avalon.ui.subscribe", () =>
        Effect.succeed(input),
      ).pipe(
        Stream.map(([source, value]): AvalonUiSnapshot | null =>
          source === session ? value : null,
        ),
      );
      return runtime
        .atom(followStreamInEnvironment(environmentId, stream, { onRemoved: Stream.make(null) }))
        .pipe(Atom.setIdleTTL(0), Atom.withLabel("avalon:ui:subscribe"));
    }).pipe(Atom.setIdleTTL(0));
    return Atom.make((get): AvalonUiSnapshot | null | undefined => {
      const current = get(epoch);
      if (current === null) return null;
      const result = get(current);
      if (AsyncResult.isInitial(result)) return undefined;
      return AsyncResult.getOrElse(result, () => null);
    }).pipe(Atom.setIdleTTL(0));
  });
  const spaces = createAvalonQueryAtomFamily(runtime, {
    label: "avalon:spaces:list",
    execute: Effect.fn("AvalonClient.spacesList")(function* ({
      orgId,
    }: {
      readonly orgId: AvalonOrgId;
      readonly viewer: string;
    }) {
      return yield* readSpaces({ orgId });
    }),
    staleTimeMs: 60_000,
    // A first prospect or deal brings Prospects in (`AvalonSpaces.list`), so those changes read it again.
    refreshTrigger: avalonWorkRefreshOn(["clients", "deals"], (target) => {
      const shell = avalonRefreshOn("shell")(target);
      const lists = avalonRefreshOn("workLists")(target);
      const people = avalonRefreshOn("people")(target);
      const leads = avalonRefreshOn("leads")(target);
      return Atom.make((get) => `${get(shell)}|${get(lists)}|${get(people)}|${get(leads)}`);
    }),
  });
  const directory = Atom.family((key: string) => {
    const [environmentId, orgId] = JSON.parse(key) as [EnvironmentId, AvalonOrgId];
    type Directory = Atom.Atom<AsyncResult.AsyncResult<typeof AvalonSpaceListResult.Type, unknown>>;
    const current = Atom.map(liveViewer({ environmentId, orgId }), (scope): Directory =>
      scope.viewer === null
        ? scope.atom
        : spaces({ environmentId, input: { orgId, viewer: scope.viewer } }),
    );
    return Atom.readable(
      (get) => get(get(current)),
      (refresh) => refresh(registry.get(current)),
    ).pipe(Atom.setIdleTTL(0));
  });

  /** Web's Avalon reads and commands. Mobile's twin adds the device cache and push. */
  const avalonClient = {
    ...makeAvalonBankSenders(runtime, avalonGuardedRead),
    ...makeAvalonMailRules(runtime, avalonGuardedRead),
    ...makeAvalonBillSenders(runtime, avalonGuardedRead),
    ...makeAvalonOutsideMedia(runtime, avalonGuardedRead),
    orgs: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:orgs",
      execute: Effect.fn("AvalonClient.orgs")(function* (input: AvalonOrgsListInput) {
        const environmentId = yield* currentEnvironmentId;
        const result = yield* retryAvalonProbe(readOrgs(input), () =>
          knownAvalonHosts.has(environmentId),
        );
        markAvalonHostKnown(environmentId);
        noteAvalonDirectoryOrgs(
          registry,
          environmentId,
          result.orgs.map((org) => org.orgId),
        );
        if (platform.onOrgs !== undefined) yield* platform.onOrgs(environmentId, result);
        void syncAvalonOwnerTimeZone(
          registry,
          environmentId,
          result.me.map((me) => me.orgId),
        );
        return result;
      }),
      staleTimeMs: 60_000,
      // A new session retries a failed probe. The directory also holds agent and company names.
      refreshTrigger: createAvalonDirectoryTrigger(runtime, "leads", "company"),
    }),
    leads,
    leadCreate: createAvalonRpcCommand(runtime, {
      label: "avalon:lead:create",
      tag: "avalon.lead.create",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.name}` },
    }),
    leadUpdate: createAvalonRpcCommand(runtime, {
      label: "avalon:lead:update",
      tag: "avalon.lead.update",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.agentId },
    }),
    /** The owner's agents with the retired ones last. Read only where `leadRetire` is permitted. */
    agents: (target: { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId }) =>
      leads({ environmentId: target.environmentId, input: withRetired(target.orgId) }),
    /** Stops the agent's work and holds its timers; its chats, memory and tasks stay. */
    leadRetire: createAvalonRpcCommand(runtime, {
      label: "avalon:lead:retire",
      tag: "avalon.lead.retire",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.agentId },
    }),
    leadRestore: createAvalonRpcCommand(runtime, {
      label: "avalon:lead:restore",
      tag: "avalon.lead.restore",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.agentId },
    }),
    /** One agent's whole page, for owner-level people. */
    agentPage: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:agent-page",
      execute: Effect.fn("AvalonClient.agentPage")(function* (input: AvalonAgentPageInput) {
        return yield* readAgentPage(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonWorkRefreshOn(["work"], avalonRefreshOn("leads")),
    }),
    agentDefaults: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:agent-defaults",
      execute: Effect.fn("AvalonClient.agentDefaults")(function* (input: AvalonAgentDefaultsInput) {
        return yield* readAgentDefaults(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("leads"),
    }),
    agentDefaultsSet: createAvalonRpcCommand(runtime, {
      label: "avalon:agent-defaults:set",
      tag: "avalon.agents.defaults.set",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    /** The signed-in person's own instructions for one agent; nobody reads another's. */
    instructions: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:agent-instructions",
      execute: Effect.fn("AvalonClient.instructions")(function* (input: AvalonAgentPageInput) {
        return yield* readInstructions(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("people"),
    }),
    instructionsSet: createAvalonRpcCommand(runtime, {
      label: "avalon:lead:instructions",
      tag: "avalon.lead.instructions.set",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.agentId },
    }),
    instructionsAppendLine: createAvalonRpcCommand(runtime, {
      label: "avalon:lead:instructions:appendLine",
      tag: "avalon.lead.instructions.appendLine",
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => JSON.stringify([input.orgId, input.agentId, input.line]),
      },
    }),
    characterSet: createAvalonRpcCommand(runtime, {
      label: "avalon:lead:character",
      tag: "avalon.lead.character.set",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.agentId },
    }),
    leadPause: createAvalonRpcCommand(runtime, {
      label: "avalon:lead:pause",
      tag: "avalon.lead.pause",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.agentId },
    }),
    leadResume: createAvalonRpcCommand(runtime, {
      label: "avalon:lead:resume",
      tag: "avalon.lead.resume",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.agentId },
    }),
    /** The pairs restricted from messaging each other, and who may be. Owners and co-owners. */
    reach: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:reach",
      execute: Effect.fn("AvalonClient.reach")(function* (input: AvalonReachListInput) {
        return yield* readReach(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("leads"),
    }),
    reachSet: createAvalonRpcCommand(runtime, {
      label: "avalon:reach:set",
      tag: "avalon.reach.set",
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => avalonReachPairKey(input.a, input.b),
      },
    }),
    /** The owner's connections to outside services, live on the host's `connections` topic. */
    connections: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:connections",
      execute: Effect.fn("AvalonClient.connections")(function* (input: AvalonConnectionsInput) {
        return yield* readConnections(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("connections"),
    }),
    /** The person's own mailbox; anyone's, live on the `connections` topic. */
    myMailbox: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:my-mailbox",
      execute: Effect.fn("AvalonClient.myMailbox")(function* (input: AvalonConnectionsInput) {
        return yield* readMyMailbox(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("connections"),
    }),
    connection: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:connection",
      execute: Effect.fn("AvalonClient.connection")(function* (input: AvalonConnectionRef) {
        return yield* readConnection(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("connections"),
    }),
    connectionCalls: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:connection-calls",
      execute: Effect.fn("AvalonClient.connectionCalls")(function* (
        input: AvalonConnectionCallsInput,
      ) {
        return yield* readConnectionCalls(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("connections"),
    }),
    /** The owner's own GitHub login on the host; live on the `connections` topic. */
    github: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:github",
      execute: Effect.fn("AvalonClient.github")(function* (input: AvalonGitHubInput) {
        return yield* readGitHub(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("connections"),
    }),
    /** The repos Avalon watches with that login, each with the owner's switch. */
    githubRepos: createEnvironmentQueryAtomFamily(runtime, {
      label: "avalon:github-repos",
      execute: Effect.fn("AvalonClient.githubRepos")(function* (input: AvalonGitHubInput) {
        return yield* readGitHubRepos(input);
      }),
      staleTimeMs: 30_000,
    }),
    githubReposSet: createAvalonRpcCommand(runtime, {
      label: "avalon:github-repos:set",
      tag: "avalon.github.repos.set",
    }),
    githubAppCreate: createAvalonRpcCommand(runtime, {
      label: "avalon:github-app:create",
      tag: "avalon.github.app.create",
    }),
    githubAppDisconnect: createAvalonRpcCommand(runtime, {
      label: "avalon:github-app:disconnect",
      tag: "avalon.github.app.disconnect",
    }),
    githubAppHookAllow: createAvalonRpcCommand(runtime, {
      label: "avalon:github-app-hook:allow",
      tag: "avalon.github.app.hook.allow",
    }),
    githubAppLook: createAvalonRpcCommand(runtime, {
      label: "avalon:github-app:look",
      tag: "avalon.github.app.look",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:github-app-look` },
    }),
    githubAppReposSet: createAvalonRpcCommand(runtime, {
      label: "avalon:github-app-repos:set",
      tag: "avalon.github.app.repos.set",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:github-app` },
    }),
    githubGuardSet: createAvalonRpcCommand(runtime, {
      label: "avalon:github-guard:set",
      tag: "avalon.github.guard.set",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:github-guard` },
    }),
    /** Starts the code sign-in, or connects with a pasted token, which travels once, redacted. */
    githubStart: createAvalonRpcCommand(runtime, {
      label: "avalon:github:start",
      tag: "avalon.github.connect.start",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:github` },
    }),
    githubCancel: createAvalonRpcCommand(runtime, {
      label: "avalon:github:cancel",
      tag: "avalon.github.connect.cancel",
    }),
    githubDisconnect: createAvalonRpcCommand(runtime, {
      label: "avalon:github:disconnect",
      tag: "avalon.github.disconnect",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:github` },
    }),
    /** Adds a connection; the key travels once, redacted, and is never sent back. */
    connectionAdd: createAvalonRpcCommand(runtime, {
      label: "avalon:connection:add",
      tag: "avalon.connections.add",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:add` },
    }),
    connectionSetKey: createAvalonRpcCommand(runtime, {
      label: "avalon:connection:setKey",
      tag: "avalon.connections.setKey",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.connectionId },
    }),
    connectionRefresh: createAvalonRpcCommand(runtime, {
      label: "avalon:connection:refreshTools",
      tag: "avalon.connections.refreshTools",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.connectionId },
    }),
    connectionSetToolModes: createAvalonRpcCommand(runtime, {
      label: "avalon:connection:setToolModes",
      tag: "avalon.connections.setToolModes",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.connectionId },
    }),
    connectionSetToolAudience: createAvalonRpcCommand(runtime, {
      label: "avalon:connection:setToolAudience",
      tag: "avalon.connections.setToolAudience",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.connectionId },
    }),
    connectionSetTeammatesAllowed: createAvalonRpcCommand(runtime, {
      label: "avalon:connection:setTeammatesAllowed",
      tag: "avalon.connections.setTeammatesAllowed",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.connectionId },
    }),
    connectionAccept: createAvalonRpcCommand(runtime, {
      label: "avalon:connection:acceptToolChanges",
      tag: "avalon.connections.acceptToolChanges",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.connectionId },
    }),
    connectionUpdate: createAvalonRpcCommand(runtime, {
      label: "avalon:connection:update",
      tag: "avalon.connections.update",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.connectionId },
    }),
    connectionSetReach: createAvalonRpcCommand(runtime, {
      label: "avalon:connection:setReach",
      tag: "avalon.connections.setReach",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.connectionId },
    }),
    connectionRemove: createAvalonRpcCommand(runtime, {
      label: "avalon:connection:remove",
      tag: "avalon.connections.remove",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.connectionId },
    }),
    /** Starts a sign-in; the host keeps the secret half and answers with the page to open. */
    connectionSignInStart: createAvalonRpcCommand(runtime, {
      label: "avalon:connection:signInStart",
      tag: "avalon.connections.signInStart",
    }),
    connectionSignInFinish: createAvalonRpcCommand(runtime, {
      label: "avalon:connection:signInFinish",
      tag: "avalon.connections.signInFinish",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:signIn` },
    }),
    /** A person signs in to their own mailbox: theirs alone to connect and disconnect. */
    myMailboxSignInStart: createAvalonRpcCommand(runtime, {
      label: "avalon:my-mailbox:signInStart",
      tag: "avalon.connections.mineSignInStart",
    }),
    myMailboxSignInFinish: createAvalonRpcCommand(runtime, {
      label: "avalon:my-mailbox:signInFinish",
      tag: "avalon.connections.mineSignInFinish",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:mine` },
    }),
    myMailboxRemove: createAvalonRpcCommand(runtime, {
      label: "avalon:my-mailbox:remove",
      tag: "avalon.connections.mineRemove",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:mine` },
    }),
    /** A key connection of the person's own: theirs alone to add, re-key, switch and remove. */
    myConnectionAdd: createAvalonRpcCommand(runtime, {
      label: "avalon:my-connection:add",
      tag: "avalon.connections.mineAdd",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:mine` },
    }),
    myConnectionSetKey: createAvalonRpcCommand(runtime, {
      label: "avalon:my-connection:setKey",
      tag: "avalon.connections.mineSetKey",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:mine` },
    }),
    /** The owner level moves a mailbox between the company's and their own, on its sign-in. */
    mailboxMove: createAvalonRpcCommand(runtime, {
      label: "avalon:mailbox:move",
      tag: "avalon.connections.moveMailbox",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:mine` },
    }),
    connectionSetSignInClient: createAvalonRpcCommand(runtime, {
      label: "avalon:connection:setSignInClient",
      tag: "avalon.connections.setSignInClient",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:client` },
    }),
    /** A person sends a mail card's mail with their own edits, as a Confirm. */
    connectionSendEdited: createAvalonRpcCommand(runtime, {
      label: "avalon:connection:sendEdited",
      tag: "avalon.connections.sendEdited",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.widgetId },
    }),
    /** A person keeps their edits on a mail card without sending, or puts the agent's draft back. */
    connectionSaveEdited: createAvalonRpcCommand(runtime, {
      label: "avalon:connection:saveEdited",
      tag: "avalon.connections.saveEdited",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.widgetId },
    }),
    /** The owner switches an open send card's From before Confirm. */
    connectionSetSendFrom: createAvalonRpcCommand(runtime, {
      label: "avalon:connection:setSendFrom",
      tag: "avalon.connections.setSendFrom",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.widgetId },
    }),
    /** Whether visuals are sealed, and the hosts a sealed visual may load from. Owner only. */
    visualHosts: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:visual-hosts",
      execute: Effect.fn("AvalonClient.visualHosts")(function* (input: AvalonVisualHostsInput) {
        return yield* readVisualHosts(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("visualHosts"),
    }),
    visualHostAllow: createAvalonRpcCommand(runtime, {
      label: "avalon:visual-hosts:allow",
      tag: "avalon.visuals.hosts.allow",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.host}` },
    }),
    visualHostRemove: createAvalonRpcCommand(runtime, {
      label: "avalon:visual-hosts:remove",
      tag: "avalon.visuals.hosts.remove",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.host}` },
    }),
    /** Anyone who sees a page built after an outside read lets it load from outside. */
    visualOutsideLoad: createAvalonRpcCommand(runtime, {
      label: "avalon:visual-outside:load",
      tag: "avalon.visuals.outside.load",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.attachmentId },
    }),
    /**
     * How often the company's chart rule (the seal, or the allowed websites) has moved since this
     * client first heard it; every member hears it, so open charts load again under the new rule.
     */
    visualRuleMoves: avalonRefreshOn.moves("visualHosts"),
    /** The owner seals visuals to the allowed hosts, or opens them to any https address again. */
    visualSeal: createAvalonRpcCommand(runtime, {
      label: "avalon:visual-hosts:seal",
      tag: "avalon.visuals.seal.set",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    chatMembers,
    chatWorking,
    /** The people of the org, for choosing who joins a group or may message a lead. */
    people: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:people",
      execute: Effect.fn("AvalonClient.people")(function* (input: AvalonPeopleListInput) {
        return yield* readPeople(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("people"),
    }),
    /** Everyone's profile; any person of the org reads them. */
    profiles: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:profiles",
      execute: Effect.fn("AvalonClient.profiles")(function* (input: AvalonPeopleListInput) {
        return yield* readProfiles(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("people"),
    }),
    profileUpdate: createAvalonRpcCommand(runtime, {
      label: "avalon:profile:update",
      tag: AVALON_PEOPLE_WS_METHODS.peopleUpdateProfile,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.personId },
    }),
    /** A person's live coding agent keys: their own, or anyone's for the owner level. */
    tasksKeys: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:tasks-keys",
      execute: Effect.fn("AvalonClient.tasksKeys")(function* (input: AvalonTasksKeysListInput) {
        return yield* readTasksKeys(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("people"),
    }),
    /** Makes a key for the caller. The answer carries the secret once; nothing here keeps it. */
    tasksKeyIssue: createAvalonRpcCommand(runtime, {
      label: "avalon:tasks-key:issue",
      tag: "avalon.tasksKeys.issue",
    }),
    tasksKeyRevoke: createAvalonRpcCommand(runtime, {
      label: "avalon:tasks-key:revoke",
      tag: "avalon.tasksKeys.revoke",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.sessionId },
    }),
    teamAgentSet: createAvalonRpcCommand(runtime, {
      label: "avalon:team-agent:set",
      tag: AVALON_PEOPLE_WS_METHODS.orgSetTeamAgent,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    /** The invite links nobody has opened yet. The owner's Team page reads them. */
    invites: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:invites",
      execute: Effect.fn("AvalonClient.invites")(function* (input: AvalonPeopleListInput) {
        return yield* readInvites(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("people"),
    }),
    /** A person's signed-in devices: their own, or a teammate's for the owner level. */
    devices: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:devices",
      execute: Effect.fn("AvalonClient.devices")(function* (input: AvalonPeopleListDevicesInput) {
        return yield* readDevices(input);
      }),
      staleTimeMs: 15_000,
      refreshTrigger: avalonRefreshOn("people"),
    }),
    deviceRemove: createAvalonRpcCommand(runtime, {
      label: "avalon:device:remove",
      tag: AVALON_PEOPLE_WS_METHODS.peopleRevokeDevice,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.sessionId },
    }),
    /** Lets a device signed out on purpose pair again; it signs nothing in. */
    deviceLetBackIn: createAvalonRpcCommand(runtime, {
      label: "avalon:device:let-back-in",
      tag: AVALON_PEOPLE_WS_METHODS.peopleLetDeviceBackIn,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.sessionId },
    }),
    /** Whether the caller keeps a recovery code, and when it was made or used; never the code. */
    recoveryCode: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:recovery-code",
      execute: Effect.fn("AvalonClient.recoveryCode")(function* (input: AvalonRecoveryCodeInput) {
        return yield* readRecoveryCode(input);
      }),
      staleTimeMs: 15_000,
      refreshTrigger: avalonRefreshOn("people"),
    }),
    /** Makes or replaces the caller's recovery code; the answer is the one place it is shown. */
    recoveryCodeMake: createAvalonRpcCommand(runtime, {
      label: "avalon:recovery-code:make",
      tag: AVALON_PEOPLE_WS_METHODS.peopleMakeRecoveryCode,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    recoveryCodeRemove: createAvalonRpcCommand(runtime, {
      label: "avalon:recovery-code:remove",
      tag: AVALON_PEOPLE_WS_METHODS.peopleRemoveRecoveryCode,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    /** A code and link for one more of your own devices; shown once, kept nowhere. */
    deviceLink: createAvalonRpcCommand(runtime, {
      label: "avalon:device:link",
      tag: AVALON_PEOPLE_WS_METHODS.peopleLinkDevice,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    /** Makes a teammate's link. The answer carries the secret once; nothing here keeps it. */
    inviteCreate: createAvalonRpcCommand(runtime, {
      label: "avalon:invite:create",
      tag: AVALON_PEOPLE_WS_METHODS.peopleCreateInvite,
    }),
    inviteCancel: createAvalonRpcCommand(runtime, {
      label: "avalon:invite:cancel",
      tag: AVALON_PEOPLE_WS_METHODS.peopleRevokeInvite,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.inviteId },
    }),
    personRemoveAccess: createAvalonRpcCommand(runtime, {
      label: "avalon:person:remove-access",
      tag: AVALON_PEOPLE_WS_METHODS.peopleRemoveAccess,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.personId },
    }),
    /** The owner makes someone a co-owner or a member again. */
    personSetAccess: createAvalonRpcCommand(runtime, {
      label: "avalon:person:set-access",
      tag: AVALON_PEOPLE_WS_METHODS.peopleSetAccess,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.personId },
    }),
    /** The owner turns a member's Clients and Money on or off. */
    personSetPlaces: createAvalonRpcCommand(runtime, {
      label: "avalon:person:set-places",
      tag: AVALON_PEOPLE_WS_METHODS.peopleSetPlaces,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.personId },
    }),
    handoverGive: createAvalonRpcCommand(runtime, {
      label: "avalon:handover:give",
      tag: AVALON_PEOPLE_WS_METHODS.handoversGive,
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.personId}:${input.thing}:${input.scope ?? ""}`,
      },
    }),
    handoverTakeBack: createAvalonRpcCommand(runtime, {
      label: "avalon:handover:take-back",
      tag: AVALON_PEOPLE_WS_METHODS.handoversTakeBack,
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.personId}:${input.thing}:${input.scope ?? ""}`,
      },
    }),
    /** A person's GitHub username; null clears it. */
    personSetGithubLogin: createAvalonRpcCommand(runtime, {
      label: "avalon:person:set-github-login",
      tag: AVALON_PEOPLE_WS_METHODS.peopleSetGithubLogin,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.personId },
    }),
    chatWithPerson: createAvalonRpcCommand(runtime, {
      label: "avalon:chat:with-person",
      tag: "avalon.chats.withPerson",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.personId },
    }),
    /** The viewer's own direct chat with an agent they may message, made the first time. */
    chatWithAgent: createAvalonRpcCommand(runtime, {
      label: "avalon:chat:with-agent",
      tag: "avalon.chats.createDirect",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.agentId },
    }),
    groupCreate: createAvalonRpcCommand(runtime, {
      label: "avalon:group:create",
      tag: "avalon.groups.create",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.title}` },
    }),
    groupAddMember: createAvalonRpcCommand(runtime, {
      label: "avalon:group:add-member",
      tag: "avalon.groups.addMember",
    }),
    groupRemoveMember: createAvalonRpcCommand(runtime, {
      label: "avalon:group:remove-member",
      tag: "avalon.groups.removeMember",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.memberId },
    }),
    groupSetLead: createAvalonRpcCommand(runtime, {
      label: "avalon:group:set-lead",
      tag: "avalon.groups.setLead",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.chatId },
    }),
    groupRename: createAvalonRpcCommand(runtime, {
      label: "avalon:group:rename",
      tag: "avalon.groups.rename",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.chatId },
    }),
    groupSetCompany: createAvalonRpcCommand(runtime, {
      label: "avalon:group:set-company",
      tag: "avalon.groups.setCompany",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    groupDelete: createAvalonRpcCommand(runtime, {
      label: "avalon:group:delete",
      tag: "avalon.groups.delete",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.chatId },
    }),
    mute: createAvalonRpcCommand(runtime, {
      label: "avalon:mute",
      tag: AVALON_CHAT_WS_METHODS.chatsMute,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.chatId },
    }),
    pin: createAvalonRpcCommand(runtime, {
      label: "avalon:pin",
      tag: AVALON_CHAT_WS_METHODS.chatsPin,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.chatId },
    }),
    markUnread: createAvalonRpcCommand(runtime, {
      label: "avalon:mark-unread",
      tag: AVALON_CHAT_WS_METHODS.chatsMarkUnread,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.chatId },
    }),
    chatPinsSupported: avalonRefreshOn.hasTopic("pins"),
    chatPins: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:chat-pins",
      execute: Effect.fn("AvalonClient.chatPins")(function* (input: AvalonChatPinsInput) {
        return yield* readPins(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonWorkRefreshOn("any", (target) => {
        const pins = avalonRefreshOn("pins")(target);
        const people = avalonRefreshOn("people")(target);
        const timeZone = avalonRefreshOn("timeZone")(target);
        return Atom.make((get) => `${get(pins)}|${get(people)}|${get(timeZone)}`);
      }),
    }),
    chatPin: createAvalonRpcCommand(runtime, {
      label: "avalon:chat-pin",
      tag: AVALON_CHAT_WS_METHODS.chatPin,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.chatId },
    }),
    chatUnpin: createAvalonRpcCommand(runtime, {
      label: "avalon:chat-unpin",
      tag: AVALON_CHAT_WS_METHODS.chatUnpin,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.chatId },
    }),
    /** Empties this chat for everyone in it, for good; one in flight per chat. */
    clear: createAvalonRpcCommand(runtime, {
      label: "avalon:clear",
      tag: AVALON_CHAT_WS_METHODS.chatsClear,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.chatId },
    }),
    /** What a clear would leave, asked when its confirm opens; changes nothing. */
    clearPreview: createAvalonRpcCommand(runtime, {
      label: "avalon:clear-preview",
      tag: AVALON_CHAT_WS_METHODS.chatsClear,
      concurrency: { mode: "singleFlight", key: ({ input }) => `preview:${input.chatId}` },
    }),
    uiSubscribe: (target: { environmentId: EnvironmentId; input: AvalonUiSubscribeInput }) =>
      uiViews(JSON.stringify(target)),
    uiPropose: createAvalonRpcCommand(runtime, {
      label: "avalon:ui:propose",
      tag: "avalon.ui.propose",
    }),
    uiConfirm: createAvalonRpcCommand(runtime, {
      label: "avalon:ui:confirm",
      tag: "avalon.ui.confirm",
    }),
    uiCancel: createAvalonRpcCommand(runtime, {
      label: "avalon:ui:cancel",
      tag: "avalon.ui.cancel",
    }),
    subscribeDesktopNotices: (
      environmentId: EnvironmentId,
      input: AvalonDesktopNoticesInput,
      onNotice: (notice: AvalonDesktopNotice) => void,
    ) =>
      registry.mount(
        runtime
          .atom(
            followStreamInEnvironment(
              environmentId,
              subscribe("avalon.push.desktopNotices", input),
            ).pipe(Stream.runForEach((notice) => Effect.sync(() => onNotice(notice)))),
          )
          .pipe(Atom.setIdleTTL(0), Atom.withLabel("avalon:push:desktop-notices")),
      ),
    inbox: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: AVALON_INBOX_LABEL,
      subscribe: (input: Parameters<typeof avalonInboxStream>[0]) =>
        cached(avalonInboxStream(input)).pipe(rereadLeadsOnChange),
    }),
    chat: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: AVALON_CHAT_LABEL,
      subscribe: (input: { readonly chatId: AvalonChatId }) =>
        cached(chatStream(input)).pipe(rereadMembersOnChange(input.chatId)),
    }),
    /** One "Load earlier" page, read fresh every time so a retry after a failure refetches. */
    readHistoryPage: (environmentId: EnvironmentId, input: AvalonChatHistoryInput) =>
      Effect.runPromiseExit(
        historyRead
          .run(registry, { environmentId, input })
          .pipe(Effect.timeout(AVALON_HISTORY_PAGE_TIMEOUT)),
      ),
    send: createAvalonRpcCommand(runtime, {
      label: "avalon:send",
      tag: AVALON_CHAT_WS_METHODS.messagesSend,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientMessageId },
    }),
    retryReply: createAvalonRpcCommand(runtime, {
      label: "avalon:retry-reply",
      tag: AVALON_CHAT_WS_METHODS.messagesRetry,
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.noticeId}:${input.wakeupId}`,
      },
    }),
    leadInterrupt: createAvalonRpcCommand(runtime, {
      label: "avalon:lead:interrupt",
      tag: "avalon.lead.interrupt",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.wakeupId },
    }),
    /** Stops every agent answering in a chat, and those still waiting to; the host decides which. */
    chatStopAll: createAvalonRpcCommand(runtime, {
      label: "avalon:chat:stop-all",
      tag: AVALON_CHAT_WS_METHODS.chatStopAll,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.chatId },
    }),
    /** This person is typing in a chat, or stopped; nobody else's screen keeps it past seconds. */
    chatTyping: createAvalonRpcCommand(runtime, {
      label: "avalon:chat:typing",
      tag: AVALON_CHAT_WS_METHODS.chatTyping,
    }),
    /** The composer's Stop pressed again past its window: asks again even while an earlier ask is out. */
    leadInterruptAgain: createAvalonRpcCommand(runtime, {
      label: "avalon:lead:interrupt",
      tag: "avalon.lead.interrupt",
    }),
    markRead: createAvalonRpcCommand(runtime, {
      label: "avalon:mark-read",
      tag: AVALON_CHAT_WS_METHODS.messagesMarkRead,
    }),
    asksGet,
    /**
     * A private ask drawn in place of its group line, read by id for the asked person once per
     * mounted line; an ask the host won't give this reader is a line.
     */
    askCard: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:ask-card",
      // `ended` is the line's status: once it changes, the card is read again, no new stream.
      execute: Effect.fn("AvalonClient.askCard")(function* (input: {
        readonly askId: AvalonAskId;
        readonly ended?: string;
      }) {
        return yield* readAvalonAskInPlace(readAsk({ askId: input.askId }));
      }),
    }),
    taskCardCancel: createAvalonRpcCommand(runtime, {
      label: "avalon:task-card-cancel",
      tag: AVALON_CHAT_WS_METHODS.taskCardCancel,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.widgetId },
    }),
    taskCardSteer: createAvalonRpcCommand(runtime, {
      label: "avalon:task-card-steer",
      tag: AVALON_CHAT_WS_METHODS.taskCardSteer,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.widgetId },
    }),
    widgetAction: createAvalonRpcCommand(runtime, {
      label: "avalon:widget-action",
      tag: AVALON_CHAT_WS_METHODS.widgetsAct,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientActionId },
    }),
    /** Dismisses the questions waiting on the viewer; cards the host keeps for their own answer stay. */
    asksDismissAll: createAvalonRpcCommand(runtime, {
      label: "avalon:asks-dismiss-all",
      tag: "avalon.asks.dismissAll",
    }),
    react: createAvalonRpcCommand(runtime, {
      label: "avalon:react",
      tag: AVALON_CHAT_WS_METHODS.messagesReact,
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.messageId}|${input.emoji}`,
      },
    }),
    /** A locked statement's password, once and redacted; never a message the lead reads. */
    statementUnlock: createAvalonRpcCommand(runtime, {
      label: "avalon:statement:unlock",
      tag: "avalon.work.statementUnlock",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.statementId },
    }),
    statementForgetPassword: createAvalonRpcCommand(runtime, {
      label: "avalon:statement:forget-password",
      tag: "avalon.work.statementForgetPassword",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.statementId },
    }),
    /** One tap on a review card, in order: the server keeps the selection Confirm applies. */
    statementSelect: createAvalonRpcCommand(runtime, {
      label: "avalon:statement:select",
      tag: "avalon.work.statementSelect",
      concurrency: { mode: "serial", key: ({ input }) => input.statementId },
    }),
    /** More of a section's rows than the card carries. */
    statementRows: createAvalonRpcCommand(runtime, {
      label: "avalon:statement:rows",
      tag: "avalon.work.statementRows",
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.statementId}:${input.section}:${input.offset}`,
      },
    }),
    /** Applies the selection the server keeps for this review, at the revision the owner saw. */
    statementApply: createAvalonRpcCommand(runtime, {
      label: "avalon:statement:apply",
      tag: "avalon.work.statementApply",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.statementId },
    }),
    statementUndo: createAvalonRpcCommand(runtime, {
      label: "avalon:statement:undo",
      tag: "avalon.work.statementUndo",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.statementId },
    }),
    statementReread: createAvalonRpcCommand(runtime, {
      label: "avalon:statement:reread",
      tag: "avalon.work.statementReread",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.statementId },
    }),
    /** The accounts whose statement password Avalon keeps, never the password; the owner's alone. */
    statementPasswordsList,
    statementPasswords: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:statement:passwords",
      execute: Effect.fn("AvalonClient.statementPasswords")(function* (
        input: AvalonStatementPasswordsInput,
      ) {
        return yield* readStatementPasswords(input);
      }),
      staleTimeMs: 30_000,
    }),
    /** Drops one account's kept password; its next statement asks again. */
    statementForgetAccount: createAvalonRpcCommand(runtime, {
      label: "avalon:statement:forget-account",
      tag: "avalon.work.statementForgetAccount",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.account },
    }),
    memoryUndo: createAvalonRpcCommand(runtime, {
      label: "avalon:memory:undo",
      tag: "avalon.memory.undo",
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.widgetId}:${input.itemId}`,
      },
    }),
    /** What the owner's leads remember, and who may know each thing. */
    memory: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:memory",
      execute: Effect.fn("AvalonClient.memory")(function* (input: AvalonMemoryListInput) {
        return yield* readMemory(input);
      }),
      staleTimeMs: 60_000,
      refreshTrigger: avalonRefreshOn("memory"),
    }),
    memorySetVisibility: createAvalonRpcCommand(runtime, {
      label: "avalon:memory:set-visibility",
      tag: "avalon.memory.setVisibility",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.itemId },
    }),
    memoryConfirm: createAvalonRpcCommand(runtime, {
      label: "avalon:memory:confirm",
      tag: "avalon.memory.confirmSuggestions",
    }),
    memoryForget: createAvalonRpcCommand(runtime, {
      label: "avalon:memory:forget",
      tag: "avalon.memory.forget",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.itemId },
    }),
    memoryRestore: createAvalonRpcCommand(runtime, {
      label: "avalon:memory:restore",
      tag: "avalon.memory.restore",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.itemId },
    }),
    /** Whether agents use team memory in chats with teammates; its `permissionAtom` gates the switch. */
    memorySetTeamMemory: createAvalonRpcCommand(runtime, {
      label: "avalon:memory:team",
      tag: "avalon.memory.setTeamMemory",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    /** The standing rules every agent follows; the owner's alone, to read and to change. */
    memoryRules: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:memory:rules",
      execute: Effect.fn("AvalonClient.memoryRules")(function* (input: AvalonMemoryReadRulesInput) {
        return yield* readRules(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("memory"),
    }),
    /** Saves over the revision the owner opened; its `permissionAtom` gates the page and its way in. */
    memorySaveRules: createAvalonRpcCommand(runtime, {
      label: "avalon:memory:rules:save",
      tag: "avalon.memory.saveRules",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    /** The owner's daily limit. The host announces no change to it, so a set re-reads it here. */
    /** What needs attention, handled ones included; read again whenever the host's facts move. */
    attention: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:pulse",
      execute: Effect.fn("AvalonClient.attention")(function* (input: AvalonPulseListInput) {
        return yield* readPulse({ ...input, acceptSenses: AVALON_PULSE_LATER_SENSES });
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("pulse"),
    }),
    /** `attention` as the host streams it, for a host that does (`attentionStreamed`). */
    attentionLive: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: AVALON_PULSE_LIVE_LABEL,
      subscribe: (input: Omit<AvalonPulseSubscribeInput, "held">) =>
        avalonPulseLiveStream({ ...input, acceptSenses: AVALON_PULSE_LATER_SENSES }),
    }),
    /** Whether the host streams Needs attention; null until its refreshes say. */
    attentionStreamed: avalonRefreshOn.serves("pulse"),
    /** Money's parts as the host streams them to the owner level (`useAvalonMoneyLive`). */
    moneyLive: makeAvalonScreenLive(runtime, AVALON_MONEY_LIVE_LABEL, avalonMoneyLiveStream, {
      idleTtlMs: 1_000,
    }),
    spacesSetBar: createAvalonRpcCommand(runtime, {
      label: "avalon:spaces:set-bar",
      tag: "avalon.spaces.setBar",
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => JSON.stringify([input.orgId, input.scope]),
      },
    }),
    liveViewer,
    spacesList: ({
      environmentId,
      input,
    }: {
      readonly environmentId: EnvironmentId;
      readonly input: { readonly orgId: AvalonOrgId };
    }) => directory(JSON.stringify([environmentId, input.orgId])),
    /** A space's definition and rows for this viewer, as the host keeps them current. */
    spaceLive: makeAvalonScreenLive(runtime, AVALON_SPACE_LABEL, avalonSpaceLiveStream),
    /** One page of matching rows for a data block in a space. */
    spaceRows: createAvalonRpcCommand(runtime, {
      label: "avalon:spaces:rows",
      tag: "avalon.spaces.rows",
    }),
    /** One page of an opened record's child table, with what this reader may do to its rows. */
    spaceChildRows: createAvalonRpcCommand(runtime, {
      label: "avalon:spaces:child-rows",
      tag: "avalon.spaces.childRows",
    }),
    /** A row added to, changed in or taken off an opened record's child table. */
    spaceChildMutate: createAvalonRpcCommand(runtime, {
      label: "avalon:spaces:child-mutate",
      tag: "avalon.spaces.childMutate",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    spaceProposeAction: createAvalonRpcCommand(runtime, {
      label: "avalon:spaces:propose-action",
      tag: "avalon.spaces.proposeAction",
    }),
    spaceConfirmAction: createAvalonRpcCommand(runtime, {
      label: "avalon:spaces:confirm-action",
      tag: "avalon.spaces.confirmAction",
    }),
    spaceCancelAction: createAvalonRpcCommand(runtime, {
      label: "avalon:spaces:cancel-action",
      tag: "avalon.spaces.cancelAction",
    }),
    /** A row of a space added, changed, moved, removed or brought back. */
    spaceChange: createAvalonRpcCommand(runtime, {
      label: "avalon:spaces:change",
      tag: "avalon.spaces.change",
    }),
    /** A copy of a space's definition: one's own for anyone, a shared one for the owner level. */
    spaceShape: createAvalonRpcCommand(runtime, {
      label: "avalon:spaces:shape",
      tag: "avalon.spaces.shape",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.space}` },
    }),
    /** Whether the host streams Money; null until its refreshes say. */
    moneyStreamed: avalonRefreshOn.serves("money"),
    /** What is open for the viewer, one list every Needs you, Waiting on you and badge reads. */
    openLive: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: AVALON_OPEN_LIVE_LABEL,
      subscribe: (input: Omit<AvalonOpenSubscribeInput, "held">) =>
        avalonOpenLiveStream({ ...input, acceptSenses: AVALON_OPEN_SENSES }),
    }),
    /** Whether the host streams the open list; null until its refreshes say. */
    openStreamed: avalonRefreshOn.serves("open"),
    attentionHandle: createAvalonRpcCommand(runtime, {
      label: "avalon:pulse:handle",
      tag: "avalon.pulse.handle",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.factKey },
    }),
    /** A record set aside, or its hold lifted, as the person asking (`avalon.pulse.aside`). */
    attentionAside: createAvalonRpcCommand(runtime, {
      label: "avalon:pulse:aside",
      tag: "avalon.pulse.aside",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.record },
    }),
    /** The company's goals with progress; Work's changes re-read it too (`useAvalonGoals`). */
    goals: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:goals",
      execute: Effect.fn("AvalonClient.goals")(function* (input: AvalonGoalsInput) {
        return yield* readGoals(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonWorkRefreshOn("any", avalonRefreshOn("pulse")),
    }),
    goalSave: createAvalonRpcCommand(runtime, {
      label: "avalon:goals:save",
      tag: "avalon.goals.save",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.key ?? input.clientRequestId },
    }),
    /** The company's check-ins in the owner's time, for Settings. */
    checkIns: createEnvironmentQueryAtomFamily(runtime, {
      label: "avalon:checkIns",
      execute: Effect.fn("AvalonClient.checkIns")(function* (input: AvalonCheckInsInput) {
        return yield* readCheckIns(input);
      }),
      staleTimeMs: 30_000,
    }),
    checkInSave: createAvalonRpcCommand(runtime, {
      label: "avalon:checkIns:save",
      tag: "avalon.checkIns.save",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.scheduleId ?? "new" },
    }),
    checkInAct: createAvalonRpcCommand(runtime, {
      label: "avalon:checkIns:act",
      tag: "avalon.checkIns.act",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.scheduleId },
    }),
    /** The caller's own briefs in the company's time, for Settings; none for who gets none. */
    briefs: createEnvironmentQueryAtomFamily(runtime, {
      label: "avalon:briefs",
      execute: Effect.fn("AvalonClient.briefs")(function* (input: AvalonBriefsInput) {
        return yield* readBriefs(input);
      }),
      staleTimeMs: 30_000,
    }),
    briefSave: createAvalonRpcCommand(runtime, {
      label: "avalon:briefs:save",
      tag: "avalon.briefs.save",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.kind },
    }),
    budget: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:budget",
      execute: Effect.fn("AvalonClient.budget")(function* (input: AvalonBudgetGetInput) {
        return yield* readBudget(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("budget"),
    }),
    /** Its `permissionAtom` is whether Usage shows Avalon's cache line: the owner, with Usage's grant. */
    cacheDaily,
    /** The owner's day (today when omitted) and the complete day before it, for Usage's cache line. */
    cacheDays: createEnvironmentQueryAtomFamily(runtime, {
      label: "avalon:host:cache-days",
      execute: Effect.fn("AvalonClient.cacheDays")(function* (input: AvalonCacheDailyInput) {
        const day = yield* readCacheDaily(input);
        const before = yield* readCacheDaily({ localDate: previousAvalonDay(day.localDate) });
        return { day, before };
      }),
      // Read again on each visit; the page's refresh reads it again too.
      staleTimeMs: 0,
    }),
    budgetSet: createAvalonRpcCommand(runtime, {
      label: "avalon:budget:set",
      tag: "avalon.budget.set",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    companySettingsRead,
    companySettings: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:companySettings",
      execute: Effect.fn("AvalonClient.companySettings")(function* (
        input: AvalonCompanySettingsGetInput,
      ) {
        return yield* readCompanySettings(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("company"),
    }),
    companySettingsSet: createAvalonRpcCommand(runtime, {
      label: "avalon:companySettings:set",
      tag: "avalon.companySettings.set",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    hostStatusRead,
    /** Settings › Avalon's computer: space, backups, what is failing. */
    hostStatus: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:host",
      execute: Effect.fn("AvalonClient.hostStatus")(function* (input: AvalonHostInput) {
        return yield* readHostStatus(input);
      }),
      staleTimeMs: 15_000,
      // Space and failures change on their own; a minute is fresh enough for a glance.
      refreshIntervalMs: 60_000,
    }),
    /** The host page's Status part: one row per area. Read on open, on focus and on Refresh. */
    hostStatusList: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:host:status-list",
      refreshIntervalMs: 60_000,
      execute: Effect.fn("AvalonClient.hostStatusList")(function* (input: AvalonHostInput) {
        return yield* readHostStatusList(input);
      }),
      staleTimeMs: 0,
      // A mailbox signed in again moves this topic; the other areas have none.
      refreshTrigger: avalonRefreshOn("connections"),
    }),
    hostRestartHandled: createAvalonRpcCommand(runtime, {
      label: "avalon:host:restart-handled",
      tag: "avalon.host.restartHandled",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    hostFreeSpace: createAvalonRpcCommand(runtime, {
      label: "avalon:host:free-space",
      tag: "avalon.host.freeSpace",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    hostBackUpNow: createAvalonRpcCommand(runtime, {
      label: "avalon:host:back-up",
      tag: "avalon.host.backUpNow",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    hostRetry: createAvalonRpcCommand(runtime, {
      label: "avalon:host:retry",
      tag: "avalon.host.retry",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    /** The company stop switch, for every member; the reason only reaches owners. */
    orgState: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:org",
      execute: Effect.fn("AvalonClient.orgState")(function* (input: AvalonOrgGetInput) {
        return yield* readOrgState(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("stop"),
    }),
    orgPause: createAvalonRpcCommand(runtime, {
      label: "avalon:org:pause",
      tag: "avalon.org.pause",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    orgResume: createAvalonRpcCommand(runtime, {
      label: "avalon:org:resume",
      tag: "avalon.org.resume",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    workLive,
    /** Its `permissionAtom` says whether this session may read Work at all. */
    workRead: workSummaryRead,
    /** One page of a filter; the list's controller decides when. */
    workList: workListRead,
    chatPromises: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:work:chatPromises",
      execute: Effect.fn("AvalonClient.chatPromises")(function* (input: AvalonChatPromisesInput) {
        if (
          input.messageId !== undefined &&
          input.result === "open" &&
          input.before === undefined &&
          input.additional === undefined
        ) {
          const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
          const session = yield* SubscriptionRef.get(supervisor.session);
          if (session._tag === "Some")
            return yield* Effect.request(
              new InlinePromises({
                session: session.value,
                environmentId: supervisor.target.environmentId,
                orgId: input.orgId,
                messageId: input.messageId,
              }),
              inlinePromises,
            );
        }
        return yield* readChatPromises(input);
      }),
      staleTimeMs: 0,
      refreshTrigger: avalonRefreshOn("people"),
    }),
    changeChatPromise: createAvalonRpcCommand(runtime, {
      label: "avalon:work:changeChatPromise",
      tag: "avalon.work.changeChatPromise",
    }),
    /** Tasks' counts by move, for the badge on a host whose Needs attention doesn't carry them. */
    workMoveCounts: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:work:move-counts",
      execute: Effect.fn("AvalonClient.workMoveCounts")(function* (input: {
        readonly orgId: AvalonOrgId;
      }) {
        const page = yield* readWorkList({ ...input, open: true, byMove: true, limit: 1 });
        return page.counts ?? null;
      }),
      refreshTrigger: avalonWorkRefreshOn(["work"]),
    }),
    /** A project page's first few open tasks, soonest due, and how many are open in all. */
    workProjectTasks: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:work:project-tasks",
      execute: Effect.fn("AvalonClient.workProjectTasks")(function* (input: AvalonWorkListInput) {
        const page = yield* readWorkList(input);
        return { records: page.records, total: page.total };
      }),
      refreshTrigger: avalonWorkRefreshOn(["work"]),
    }),
    /** One task with its links and history. */
    workItem: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:work:item",
      execute: Effect.fn("AvalonClient.workItem")(function* (input: AvalonWorkGetInput) {
        return yield* readWorkItem(input);
      }),
      staleTimeMs: 30_000,
      // Reads again when the host can't say what changed; the screen's watch follows named changes.
      refreshTrigger: avalonWorkRefreshOn([]),
    }),
    /** Where the owner's days begin and end, so an all-day due date reads as the day it was set. */
    workZone: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:work:zone",
      execute: Effect.fn("AvalonClient.workZone")(function* (input: AvalonOwnerTimeZoneGetInput) {
        return yield* readWorkZone(input);
      }),
      staleTimeMs: 5 * 60_000,
      refreshTrigger: avalonRefreshOn("timeZone"),
    }),
    /** Stores the company's time zone; the owner and co-owners may. */
    timeZoneSet: createAvalonRpcCommand(runtime, {
      label: "avalon:time-zone:set",
      tag: "avalon.triggers.setTimeZone",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    /** One page of the clients list, or of the projects list; each list's controller decides when. */
    workClients: workClientsRead,
    workProjects: workProjectsRead,
    /** A page of a client's or project's history. */
    workHistory: workHistoryRead,
    /** A client with what is owed each way, its contacts and its projects. */
    workClient: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:work:client",
      execute: Effect.fn("AvalonClient.workClient")(function* (input: AvalonPartyPageInput) {
        return yield* readWorkClient(input);
      }),
      staleTimeMs: 30_000,
      // Reads again when the host can't say what changed; the screen's watch follows named changes.
      refreshTrigger: avalonWorkRefreshOn([]),
    }),
    /** A project with its health, what is blocked and what changed this week. */
    workProject: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:work:project",
      execute: Effect.fn("AvalonClient.workProject")(function* (input: AvalonProjectPageInput) {
        return yield* readWorkProject(input);
      }),
      staleTimeMs: 30_000,
      // Reads again when the host can't say what changed; the screen's watch follows named changes.
      refreshTrigger: avalonWorkRefreshOn([]),
    }),
    /** Deals under the filters, with the stages and open totals; a client's when `party` is given. */
    workDeals: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:work:deals",
      execute: Effect.fn("AvalonClient.workDeals")(function* (input: AvalonDealsInput) {
        return yield* readWorkDeals(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonWorkRefreshOn(AVALON_WORK_DEAL_LISTS),
    }),
    /** One deal's page. */
    workDeal: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:work:deal",
      execute: Effect.fn("AvalonClient.workDeal")(function* (input: AvalonDealPageInput) {
        return yield* readWorkDeal(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonWorkRefreshOn(AVALON_WORK_DEAL_LISTS),
    }),
    /** The company's stages, for Settings → Deals. */
    workDealStages: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:work:deal-stages",
      execute: Effect.fn("AvalonClient.workDealStages")(function* (input: AvalonDealStagesInput) {
        return yield* readWorkDealStages(input);
      }),
      staleTimeMs: 60_000,
      refreshTrigger: avalonWorkRefreshOn(["work", "deals"]),
    }),
    workDealCreate: createAvalonRpcCommand(runtime, {
      label: "avalon:work:deal:create",
      tag: "avalon.work.createDeal",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    workPartyWithDealCreate: createAvalonRpcCommand(runtime, {
      label: "avalon:work:client-with-deal:create",
      tag: "avalon.work.createPartyWithDeal",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    workDealUpdate: createAvalonRpcCommand(runtime, {
      label: "avalon:work:deal:update",
      tag: "avalon.work.updateDeal",
    }),
    workDealMove: createAvalonRpcCommand(runtime, {
      label: "avalon:work:deal:move",
      tag: "avalon.work.moveDeal",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.key}` },
    }),
    workDealStep: createAvalonRpcCommand(runtime, {
      label: "avalon:work:deal:step",
      tag: "avalon.work.dealStep",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    /** The owner and co-owners only. */
    workDealStagesSet: createAvalonRpcCommand(runtime, {
      label: "avalon:work:deal-stages:set",
      tag: "avalon.work.setDealStages",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    /** "A deal goes quiet after N days": the owner and co-owners only. */
    workDealQuietDaysSet: createAvalonRpcCommand(runtime, {
      label: "avalon:work:deal-quiet-days:set",
      tag: "avalon.work.setDealQuietDays",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    /** The owner level brings a file in: check it, import it, take a batch away, list them. */
    importCheck: createAvalonRpcCommand(runtime, {
      label: "avalon:import:check",
      tag: "avalon.import.check",
    }),
    importApply: createAvalonRpcCommand(runtime, {
      label: "avalon:import:apply",
      tag: "avalon.import.apply",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.batch}` },
    }),
    importUndo: createAvalonRpcCommand(runtime, {
      label: "avalon:import:undo",
      tag: "avalon.import.undo",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.batch}` },
    }),
    importRuns: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:import:runs",
      execute: Effect.fn("AvalonClient.importRuns")(function* (input: AvalonImportRunsInput) {
        return yield* readImportRuns(input);
      }),
      staleTimeMs: 60_000,
      refreshTrigger: avalonWorkRefreshOn(["work", "deals"], avalonRefreshOn("imports")),
    }),
    /** How many clients and open projects there are: the lists' own totals, without their rows. */
    workCounts: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:work:counts",
      execute: Effect.fn("AvalonClient.workCounts")(function* (input: {
        readonly orgId: AvalonOrgId;
      }) {
        const [clients, projects] = yield* Effect.all(
          [
            readWorkClients({ orgId: input.orgId, limit: 1 }),
            readWorkProjects({ orgId: input.orgId, limit: 1 }),
          ],
          { concurrency: 2 },
        );
        return { clients: clients.total, projects: projects.total };
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonWorkRefreshOn(["clients", "projects"], avalonRefreshOn("workChoices")),
    }),
    /**
     * The active clients and open projects a task or a project can be put under, by name, and the
     * done projects a late task can still be filed under.
     */
    workChoices: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:work:choices",
      execute: Effect.fn("AvalonClient.workChoices")(function* (input: {
        readonly orgId: AvalonOrgId;
        readonly forTask?: true;
      }) {
        const projectInput = { ...input, limit: 100 };
        const clientsForWork = readWorkClients({ orgId: input.orgId, limit: 100 });
        const [clients, projects, done] = yield* Effect.all(
          [
            input.forTask === true
              ? clientsForWork.pipe(
                  Effect.matchEffect({
                    onSuccess: Effect.succeed,
                    onFailure: (error) =>
                      isAvalonChatError(error)
                        ? error.reason === "not_allowed"
                          ? Effect.succeed({ parties: [] })
                          : Effect.fail(error)
                        : Effect.fail(
                            new AvalonChatError({ reason: "unavailable", message: AVALON_BUSY }),
                          ),
                  }),
                )
              : clientsForWork,
            readWorkProjects(projectInput),
            readWorkProjects({ ...projectInput, state: "done" }),
          ],
          { concurrency: 3 },
        );
        return {
          clients: clients.parties,
          projects: projects.projects,
          doneProjects: done.projects,
        };
      }),
      staleTimeMs: 30_000,
      // Pickers show only names, kinds and states from these rows, which only their own lists move.
      refreshTrigger: avalonWorkRefreshOn(
        platform.choicesFollowTasks === true ? "any" : ["clients", "projects"],
        avalonRefreshOn("workChoices"),
      ),
    }),
    /** One teammate's open projects, and the open projects they could be put on, by name. */
    teammateProjects: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:work:teammate-projects",
      execute: Effect.fn("AvalonClient.teammateProjects")(function* (input: {
        readonly orgId: AvalonOrgId;
        readonly person: AvalonPersonId;
      }) {
        const [theirs, open] = yield* Effect.all(
          [
            readWorkProjects({ orgId: input.orgId, person: input.person, limit: 100 }),
            readWorkProjects({ orgId: input.orgId, limit: 100 }),
          ],
          { concurrency: 2 },
        );
        return { theirs: theirs.projects, open: open.projects };
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonWorkRefreshOn(["projects"], avalonRefreshOn("workChoices")),
    }),
    /**
     * A person's open tasks as the reader may see them, most urgent first, for their page. The
     * host lists by soonest due, so the first page holds the most urgent ones.
     */
    personTasks: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:work:person-tasks",
      execute: Effect.fn("AvalonClient.personTasks")(function* (input: {
        readonly orgId: AvalonOrgId;
        readonly person: AvalonPersonId;
      }) {
        const page = yield* readWorkList({
          orgId: input.orgId,
          owner: { _tag: "person", personId: input.person },
          open: true,
          limit: 20,
        });
        return {
          total: page.total,
          count: avalonPersonTasksCount(page, input.person),
          records: avalonTasksMostUrgent(page.records, AVALON_PERSON_TASKS_SHOWN),
        };
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonWorkRefreshOn(["work"]),
    }),
    workClientCreate: createAvalonRpcCommand(runtime, {
      label: "avalon:work:client:create",
      tag: "avalon.work.createParty",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    workClientUpdate: createAvalonRpcCommand(runtime, {
      label: "avalon:work:client:update",
      tag: "avalon.work.updateParty",
    }),
    workContactCreate: createAvalonRpcCommand(runtime, {
      label: "avalon:work:contact:create",
      tag: "avalon.work.createContact",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    workContactUpdate: createAvalonRpcCommand(runtime, {
      label: "avalon:work:contact:update",
      tag: "avalon.work.updateContact",
    }),
    workTouchLog: createAvalonRpcCommand(runtime, {
      label: "avalon:work:touch:log",
      tag: "avalon.work.logTouch",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    workTouchRemove: createAvalonRpcCommand(runtime, {
      label: "avalon:work:touch:remove",
      tag: "avalon.work.removeTouch",
    }),
    workProjectCreate: createAvalonRpcCommand(runtime, {
      label: "avalon:work:project:create",
      tag: "avalon.work.createProject",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    workProjectUpdate: createAvalonRpcCommand(runtime, {
      label: "avalon:work:project:update",
      tag: "avalon.work.updateProject",
    }),
    /** Who is on a project; the owner, a co-owner or its lead (the page's `can.people`). */
    workProjectPeople: createAvalonRpcCommand(runtime, {
      label: "avalon:work:project:people",
      tag: "avalon.work.projectPeople",
    }),
    /** A doc at one version, with its outline. */
    doc: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:docs:doc",
      execute: Effect.fn("AvalonClient.doc")(function* (input: AvalonDocGetInput) {
        return yield* readDoc(input);
      }),
      staleTimeMs: 30_000,
    }),
    /** What differs between two versions, as a patch. Versions never change, so neither does this. */
    docDiff: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:docs:diff",
      execute: Effect.fn("AvalonClient.docDiff")(function* (input: AvalonDocDiffInput) {
        return yield* readDocDiff(input);
      }),
      staleTimeMs: 5 * 60_000,
    }),
    /** A page of a doc's versions, newest first. */
    docHistory: createAvalonRpcCommand(runtime, {
      label: "avalon:docs:history:read",
      tag: "avalon.docs.history",
    }),
    docRestore: createAvalonRpcCommand(runtime, {
      label: "avalon:docs:restore",
      tag: "avalon.docs.restore",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.key}` },
    }),
    /** One section changed by hand; the host decides who may (`avalon.docs.editSection`). */
    docEditSection: createAvalonRpcCommand(runtime, {
      label: "avalon:docs:editSection",
      tag: "avalon.docs.editSection",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.key}` },
    }),
    /** One version of a doc, read once: a long draft's Copy text takes its whole text. */
    docVersion: docRead,
    /** A teammate's own draft goes up to the agent's owner to approve; a second tap finds the first. */
    docSendUp: createAvalonRpcCommand(runtime, {
      label: "avalon:docs:sendUp",
      tag: "avalon.docs.sendUp",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.widgetId },
    }),
    /** Starts What we sell, or brings an archived one back; the same doc however often it is tapped. */
    docStartWhatWeSell: createAvalonRpcCommand(runtime, {
      label: "avalon:docs:startWhatWeSell",
      tag: "avalon.docs.startWhatWeSell",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    /** One search over tasks, clients, contacts, projects and docs. */
    search: createAvalonRpcCommand(runtime, {
      label: "avalon:search",
      tag: "avalon.search",
    }),
    workCreate: createAvalonRpcCommand(runtime, {
      label: "avalon:work:create",
      tag: "avalon.work.create",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    workAssign: createAvalonRpcCommand(runtime, {
      label: "avalon:work:assign",
      tag: "avalon.work.assign",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.key}` },
    }),
    workUpdate: createAvalonRpcCommand(runtime, {
      label: "avalon:work:update",
      tag: "avalon.work.update",
    }),
    /** Records that this person saw the current version of a task, doc or project. */
    workLooked: createAvalonRpcCommand(runtime, {
      label: "avalon:work:looked",
      tag: "avalon.work.looked",
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.orgId}:${input.recordId}:${input.upTo}`,
      },
    }),
    /** Ticks one of a task's steps, by whoever may change the task. */
    workTickStep: createAvalonRpcCommand(runtime, {
      label: "avalon:work:tickStep",
      tag: "avalon.work.tickStep",
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.orgId}:${input.key}:${input.index}`,
      },
    }),
    /** The holder gives a task back to whoever gave it. */
    workHandBack: createAvalonRpcCommand(runtime, {
      label: "avalon:work:handBack",
      tag: "avalon.work.handBack",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.key}` },
    }),
    /** Asks the person holding a task where it stands; once a day per task (`avalon.work.nudge`). */
    workNudge: createAvalonRpcCommand(runtime, {
      label: "avalon:work:nudge",
      tag: "avalon.work.nudge",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.key}` },
    }),
    /** A teammate pick must never reuse a simultaneous request for a different audience. */
    workDiscuss: createAvalonRpcCommand(runtime, {
      label: "avalon:work:discuss",
      tag: "avalon.work.discuss",
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) =>
          JSON.stringify([
            input.orgId,
            input.key,
            input.registerId,
            input.invoice,
            input.direct,
            input.withPersonId,
          ]),
      },
    }),
    /** Direct read of one entry (also used to page older changes with `changesBeforeSeq`). */
    workGet: workItemRead,
    /** "Add a link" on an entry: a web page, by whoever may edit it. */
    workLinkAdd: createAvalonRpcCommand(runtime, {
      label: "avalon:work:linkAdd",
      tag: "avalon.work.linkAdd",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.key}:${input.url}` },
    }),
    /** Takes a web page's link off an entry. */
    workLinkRemove: createAvalonRpcCommand(runtime, {
      label: "avalon:work:linkRemove",
      tag: "avalon.work.linkRemove",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.key}:${input.url}` },
    }),
    /** Sets or clears a project's note for every task. */
    workProjectNote: createAvalonRpcCommand(runtime, {
      label: "avalon:work:projectNote",
      tag: "avalon.work.projectNote",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    /** Every open task someone holds, to someone else; `dryRun` counts them first. */
    workHandOver: createAvalonRpcCommand(runtime, {
      label: "avalon:work:handOver",
      tag: "avalon.work.handOver",
    }),
    /** Puts back one change an agent made, from its page. */
    agentUndoChange: createAvalonRpcCommand(runtime, {
      label: "avalon:agent:undoChange",
      tag: "avalon.lead.undoChange",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.agentId}:${input.seq}` },
    }),
    /** The owner shares tasks with the team, or takes them back. */
    workShare: createAvalonRpcCommand(runtime, {
      label: "avalon:work:share",
      tag: "avalon.work.share",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.keys.join(",") },
    }),
    workConfirm: createAvalonRpcCommand(runtime, {
      label: "avalon:work:confirm",
      tag: "avalon.work.confirm",
    }),
    workDecline: createAvalonRpcCommand(runtime, {
      label: "avalon:work:decline",
      tag: "avalon.work.decline",
    }),
    /** Every list an agent set up, as its definition: fields, statuses, categories. */
    workLists: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:work:lists",
      execute: Effect.fn("AvalonClient.workLists")(function* (input: AvalonListsInput) {
        return yield* readWorkLists({ ...input, accept: AVALON_LIST_ACCEPT });
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonWorkRefreshOn(AVALON_WORK_NOT_TASKS, avalonRefreshOn("workLists")),
    }),
    /** Money's own screen: its coming-up count includes tasks, so any change reads it again. */
    workMoney: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:work:money",
      execute: Effect.fn("AvalonClient.workMoney")(function* (input: AvalonMoneySummaryInput) {
        return yield* readWorkMoney(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonWorkRefreshOn("any"),
    }),
    /** The same read for a line of what is owed, which no task moves. */
    workOwed: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:work:owed",
      execute: Effect.fn("AvalonClient.workOwed")(function* (input: AvalonMoneySummaryInput) {
        return yield* readWorkMoney(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonWorkRefreshOn(AVALON_WORK_NOT_TASKS),
    }),
    /** Bank balances from confirmed statements; read again when a statement or Work changes. */
    workCash: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:work:cash",
      execute: Effect.fn("AvalonClient.workCash")(function* (input: AvalonCashInput) {
        return yield* readWorkCash(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonWorkRefreshOn(
        AVALON_WORK_NOT_TASKS,
        avalonRefreshOn("moneyStatements"),
      ),
    }),
    /** What is expected in and out in the next 30 days, and runway. */
    workOutlook: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:work:outlook",
      execute: Effect.fn("AvalonClient.workOutlook")(function* (input: AvalonOutlookInput) {
        return yield* readWorkOutlook(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonWorkRefreshOn(
        AVALON_WORK_NOT_TASKS,
        avalonRefreshOn("moneyStatements"),
      ),
    }),
    workBudgets: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:work:budgets",
      execute: Effect.fn("AvalonClient.workBudgets")(function* (input: AvalonMoneyBudgetsInput) {
        return yield* readWorkBudgets(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonWorkRefreshOn(AVALON_WORK_NOT_TASKS, avalonRefreshOn("moneyBudgets")),
    }),
    workSetBudget: createAvalonRpcCommand(runtime, {
      label: "avalon:work:budget:set",
      tag: "avalon.work.setBudget",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    workEntryLines: createAvalonRpcCommand(runtime, {
      label: "avalon:work:entry-lines:read",
      tag: "avalon.work.entryLines",
    }),
    workInvoiceFromQuote: createAvalonRpcCommand(runtime, {
      label: "avalon:work:invoice-from-quote",
      tag: "avalon.work.invoiceFromQuote",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.key}` },
    }),
    workNewInvoice: createAvalonRpcCommand(runtime, {
      label: "avalon:work:new-invoice",
      tag: "avalon.work.newInvoice",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    workNewExpense: createAvalonRpcCommand(runtime, {
      label: "avalon:work:new-expense",
      tag: "avalon.work.newExpense",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    /** Its `permissionAtom` says whether this session may see bills added in bulk at all. */
    billsRead,
    /** Bumped after an add: every list of the company's bills reads again. */
    billsAdded,
    /** Bills added in bulk: the batches, newest first, or one batch's bills in the order added. */
    bills: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:bills",
      execute: Effect.fn("AvalonClient.bills")(function* (input: AvalonBillsListInput) {
        return yield* readBills(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: billsMoved,
    }),
    /** Rises each time bills may have moved: what the batches list reads again on. */
    billsChanges: (target: {
      readonly environmentId: EnvironmentId;
      readonly orgId: AvalonOrgId;
    }) => billsChangesFamily(JSON.stringify([target.environmentId, target.orgId])),
    billsAdd: createAvalonRpcCommand(runtime, {
      label: "avalon:bills:add",
      tag: "avalon.bills.add",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    billsKeepRead: createAvalonRpcCommand(runtime, {
      label: "avalon:bills:keep-read",
      tag: "avalon.bills.keepRead",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    billsAddAnyway: createAvalonRpcCommand(runtime, {
      label: "avalon:bills:add-anyway",
      tag: "avalon.bills.addAnyway",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    billsKeepEntered: createAvalonRpcCommand(runtime, {
      label: "avalon:bills:keep-entered",
      tag: "avalon.bills.keepEntered",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    billsDismiss: createAvalonRpcCommand(runtime, {
      label: "avalon:bills:dismiss",
      tag: "avalon.bills.dismiss",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.sha256 },
    }),
    billsReadAgain: createAvalonRpcCommand(runtime, {
      label: "avalon:bills:read-again",
      tag: "avalon.bills.readAgain",
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => input.sha256 ?? input.batchId ?? "",
      },
    }),
    /** In order per address: a second pick runs after the first and says if nothing is left. */
    workMatchPartner: createAvalonRpcCommand(runtime, {
      label: "avalon:work:match-partner",
      tag: "avalon.work.matchPartner",
      concurrency: { mode: "serial", key: ({ input }) => `${input.orgId}:${input.address}` },
    }),
    /** One page of everything dated in a window; the Dates view decides when. */
    workDates: workDatesRead,
    /** The viewer's calendar events in a window, beside Dates; read live, never kept. */
    myCalendar: createAvalonRpcCommand(runtime, {
      label: "avalon:my-calendar:read",
      tag: "avalon.connections.mineCalendar",
    }),
    workListUpdate: createAvalonRpcCommand(runtime, {
      label: "avalon:work:list:update",
      tag: "avalon.work.updateList",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.list}` },
    }),
    workListDefine: createAvalonRpcCommand(runtime, {
      label: "avalon:work:list:define",
      tag: "avalon.work.defineList",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    workPaymentRecord: createAvalonRpcCommand(runtime, {
      label: "avalon:work:payment:record",
      tag: "avalon.work.recordPayment",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    workPaymentVoid: createAvalonRpcCommand(runtime, {
      label: "avalon:work:payment:void",
      tag: "avalon.work.voidPayment",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.paymentId },
    }),
    undoCreditPayment: createAvalonRpcCommand(runtime, {
      label: "avalon:work:credit-payment:undo",
      tag: "avalon.work.undoCreditPayment",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.key}` },
    }),
    unapplyCredit: createAvalonRpcCommand(runtime, {
      label: "avalon:work:credit:unapply",
      tag: "avalon.work.unapplyCredit",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.key}` },
    }),
    draftCreditNote: createAvalonRpcCommand(runtime, {
      label: "avalon:work:credit-note:draft",
      tag: "avalon.work.draftCreditNote",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.originKey },
    }),
    /** One page of the files in the owner's chats, for keeping one on an entry. */
    workFiles: workFilesRead,
    /** Its `permissionAtom` says whether this session may read company details at all. */
    companyRead: companyProfileRead,
    companyProfile: createAvalonQueryAtomFamily(runtime, {
      label: `${STORED_ID.prefix}company`,
      execute: Effect.fn("AvalonClient.companyProfile")(function* (
        input: AvalonCompanyProfileInput,
      ) {
        return yield* readCompanyProfile(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("company"),
    }),
    exportLink: createAvalonRpcCommand(runtime, {
      label: "avalon:export",
      tag: "avalon.work.exportLink",
    }),
    /** Switches the company's sections: the owner and co-owners only. */
    shellSet: createAvalonRpcCommand(runtime, {
      label: "avalon:shell:set",
      tag: "avalon.shell.set",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    companyProfileSet: createAvalonRpcCommand(runtime, {
      label: "avalon:company:set",
      tag: "avalon.work.setCompanyProfile",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    answerCountryCard: createAvalonRpcCommand(runtime, {
      label: "avalon:company:country-card",
      tag: "avalon.work.answerCountryCard",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.widgetId },
    }),
    workIssue: createAvalonRpcCommand(runtime, {
      label: "avalon:work:issue",
      tag: "avalon.work.issue",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.key}` },
    }),
    workVoid: createAvalonRpcCommand(runtime, {
      label: "avalon:work:void",
      tag: "avalon.work.void",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.key}` },
    }),
    workUnvoid: createAvalonRpcCommand(runtime, {
      label: "avalon:work:unvoid",
      tag: "avalon.work.unvoid",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.key}` },
    }),
    /** The number Issue would give now; read when its confirmation opens. */
    workNextNumber: createAvalonRpcCommand(runtime, {
      label: "avalon:work:next-number",
      tag: "avalon.work.nextNumber",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.key}` },
    }),
    /** Money's receipts, newest first. Its `permissionAtom` gates the section. */
    receiptsRead,
    receipts: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:work:receipts",
      execute: Effect.fn("AvalonClient.receipts")(function* (input: AvalonReceiptsInput) {
        return yield* readReceipts(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonWorkRefreshOn("any"),
    }),
    makeReceipt: createAvalonRpcCommand(runtime, {
      label: "avalon:work:receipt:make",
      tag: "avalon.work.makeReceipt",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    /** The company's document templates. */
    recipes: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:docs:recipes",
      execute: Effect.fn("AvalonClient.recipes")(function* (input: AvalonRecipesInput) {
        return yield* readRecipes(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("recipes"),
    }),
    docRender: createAvalonRpcCommand(runtime, {
      label: "avalon:docs:render",
      tag: "avalon.docs.render",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    undoRecipe: createAvalonRpcCommand(runtime, {
      label: "avalon:docs:undo-recipe",
      tag: "avalon.docs.undoRecipe",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.recipe}` },
    }),
    labelRecipe: createAvalonRpcCommand(runtime, {
      label: "avalon:docs:label-recipe",
      tag: "avalon.docs.labelRecipe",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.recipe}` },
    }),
    setDefaultRecipe: createAvalonRpcCommand(runtime, {
      label: "avalon:docs:set-default-recipe",
      tag: "avalon.docs.setDefaultRecipe",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    docLabel: createAvalonRpcCommand(runtime, {
      label: "avalon:docs:label",
      tag: "avalon.docs.label",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.key}` },
    }),
    docReaders: createAvalonRpcCommand(runtime, {
      label: "avalon:docs:readers",
      tag: "avalon.docs.readers",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.key}` },
    }),
    /** The host's minimum phone app level; read on each connection, as a restart changes it. */
    appRequirement: createEnvironmentQueryAtomFamily(runtime, {
      label: "avalon:app:requirement",
      execute: Effect.fn("AvalonClient.appRequirement")(function* (
        input: AvalonAppRequirementInput,
      ) {
        return yield* readAppRequirement(input);
      }),
    }),
    /** Settings: the phone apps in use and which are below the minimum. Owners and co-owners. */
    appBuilds: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:app:builds",
      execute: Effect.fn("AvalonClient.appBuilds")(function* (input: AvalonAppBuildsInput) {
        return yield* readAppBuilds(input);
      }),
      staleTimeMs: 15_000,
    }),
    /** Settings › Get help: the host's support contact and build, for every signed-in person. */
    appHelp: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:app:help",
      execute: Effect.fn("AvalonClient.appHelp")(function* (input: AvalonAppHelpInput) {
        return yield* readAppHelp(input);
      }),
      staleTimeMs: 60_000,
    }),
  };

  /** After an agent is retired, restored or renamed: who is retired, and both lists of agents. */
  const refreshAvalonAgents = (environmentId: EnvironmentId, orgId: AvalonOrgId) => {
    registry.refresh(avalonClient.orgs({ environmentId, input: {} }));
    refreshLeads(environmentId, orgId);
  };

  /** After a save in Profile's Briefs or in Check-ins: both read the same rows, so both read again. */
  const refreshAvalonBriefs = (environmentId: EnvironmentId, orgId: AvalonOrgId) => {
    registry.refresh(avalonClient.briefs({ environmentId, input: { orgId } }));
    registry.refresh(avalonClient.checkIns({ environmentId, input: { orgId } }));
  };

  /** After a tap on Avalon's computer, so the page shows what it changed. */
  const refreshAvalonHost = (environmentId: EnvironmentId, orgId: AvalonOrgId) => {
    registry.refresh(avalonClient.hostStatus({ environmentId, input: { orgId } }));
    registry.refresh(avalonClient.hostStatusList({ environmentId, input: { orgId } }));
  };

  /** Usage's refresh: today's cache figure is still filling. A host that would refuse isn't asked. */
  const refreshAvalonCacheDays = (environmentId: EnvironmentId) => {
    if (registry.get(avalonClient.cacheDaily.permissionAtom(environmentId)))
      registry.refresh(avalonClient.cacheDays({ environmentId, input: {} }));
  };

  const retryAccess = (environmentId: EnvironmentId) =>
    retryAvalonAccess(runtime, registry, environmentId);

  const refreshAccessMe = (environmentId: EnvironmentId) =>
    refreshAvalonAccessMe(runtime, registry, environmentId);

  return {
    avalonClient,
    refreshAvalonAgents,
    refreshAvalonBriefs,
    refreshAvalonHost,
    refreshAvalonCacheDays,
    markAvalonHostKnown,
    retryAvalonWorkLive,
    retryAccess,
    refreshAccessMe,
  };
}

export type AvalonClient = ReturnType<typeof makeAvalonClient>["avalonClient"];
