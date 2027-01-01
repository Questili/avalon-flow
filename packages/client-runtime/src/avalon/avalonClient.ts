import type {
  AvalonAppRequirementInput,
  AvalonAppBuildsInput,
  AvalonAppHelpInput,
} from "@t3tools/contracts/avalonApp";
import type { AvalonBillsListInput } from "@t3tools/contracts/avalonBills";
import {
  AVALON_CHAT_WS_METHODS,
  type AvalonChatHistoryInput,
  type AvalonAskId,
  type AvalonChatId,
  type AvalonChatMembersInput,
  type AvalonChatPinnedInInput,
  type AvalonChatPinsInput,
  type AvalonOrgsListInput,
  type AvalonOrgsListResult,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import type {
  AvalonConnectionCallsInput,
  AvalonConnectionRef,
  AvalonConnectionsInput,
  AvalonGitHubInput,
} from "@t3tools/contracts/avalonConnections";
import type {
  AvalonRecipesInput,
  AvalonDocDiffInput,
  AvalonDocGetInput,
} from "@t3tools/contracts/avalonDocs";
import type {
  AvalonCompanyFileInput,
  AvalonCompanyHistoryInput,
} from "@t3tools/contracts/avalonCompanyFile";
import type { AvalonCompanyProfileInput } from "@t3tools/contracts/avalonFinance";
import type { AvalonHostInput, AvalonCacheDailyInput } from "@t3tools/contracts/avalonHostCare";
import type {
  AvalonBudgetGetInput,
  AvalonOrgGetInput,
  AvalonAgentDefaultsInput,
  AvalonAgentPageInput,
  AvalonReachListInput,
  AvalonLeadsListInput,
} from "@t3tools/contracts/avalonLead";
import type {
  AvalonMemoryListInput,
  AvalonMemoryReadRulesInput,
} from "@t3tools/contracts/avalonMemory";
import type { AvalonOpenSubscribeInput } from "@t3tools/contracts/avalonOpen";
import {
  AVALON_PEOPLE_WS_METHODS,
  type AvalonPeopleListInput,
  type AvalonPeopleListDevicesInput,
  type AvalonRecoveryCodeInput,
} from "@t3tools/contracts/avalonPeople";
import type { AvalonBriefsInput, AvalonCheckInsInput } from "@t3tools/contracts/avalonPulse";
import type { AvalonDesktopNotice, AvalonDesktopNoticesInput } from "@t3tools/contracts/avalonPush";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import type { AvalonTasksKeysListInput } from "@t3tools/contracts/avalonTasksKey";
import type { AvalonOwnerTimeZoneGetInput } from "@t3tools/contracts/avalonTriggers";
import type { AvalonVisualHostsInput } from "@t3tools/contracts/avalonVisual";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import type * as EnvironmentRegistry from "../connection/registry.ts";
import { subscribe } from "../rpc/index.ts";
import { followStreamInEnvironment } from "../state/environmentStreams.ts";
import {
  createEnvironmentQueryAtomFamily,
  createEnvironmentSubscriptionAtomFamily,
} from "../state/runtime.ts";
import {
  createAvalonQueryAtomFamily,
  createAvalonRpcCommand,
  refreshAvalonAccessMe,
  retryAvalonAccess,
} from "./avalonAccess.ts";
import { readAvalonAskInPlace } from "./avalonAskRead.ts";
import { previousAvalonDay } from "./avalonCacheDaily.ts";
import { avalonReachPairKey } from "./avalonReach.ts";
import type { AvalonChatState } from "./avalonInboxModel.ts";
import { makeAvalonLiveViewer } from "./avalonScreenLive.ts";
import {
  AVALON_OPEN_LIVE_LABEL,
  AVALON_OPEN_SENSES,
  avalonOpenLiveStream,
} from "./avalonOpenStream.ts";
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
import { makeAvalonMailRules } from "./avalonMailRulesRpc.ts";
import { makeAvalonBillSenders } from "./avalonBillSenders.ts";
import { makeAvalonOutsideMedia } from "./avalonOutsideMedia.ts";

/** A dropped connection can leave a read pending; "Load earlier" fails after this and offers Retry. */
const AVALON_HISTORY_PAGE_TIMEOUT = Duration.seconds(20);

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
  const pinnedInRead = createAvalonRpcCommand(runtime, {
    label: "avalon:chat-pinned-in:read",
    tag: AVALON_CHAT_WS_METHODS.chatPinnedIn,
  });
  const readPinnedIn = avalonGuardedRead(pinnedInRead);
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

  const readLevels = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:levels:read",
      tag: "avalon.levels.get",
    }),
  );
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

  const workZoneRead = createAvalonRpcCommand(runtime, {
    label: "avalon:work:zone:read",
    tag: "avalon.triggers.getTimeZone",
  });
  const readWorkZone = avalonGuardedRead(workZoneRead);
  const billsRead = createAvalonRpcCommand(runtime, {
    label: "avalon:bills:read",
    tag: "avalon.bills.list",
  });
  const readBills = avalonGuardedRead(billsRead);
  const companyProfileRead = createAvalonRpcCommand(runtime, {
    label: "avalon:company:read",
    tag: "avalon.work.companyProfile",
  });
  const readCompanyProfile = avalonGuardedRead(companyProfileRead);
  const readCompanyFile = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:company-file:read",
      tag: "avalon.work.companyFile",
    }),
  );
  const readCompanyHistory = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:company-history:read",
      tag: "avalon.work.companyHistory",
    }),
  );
  const recipesRead = createAvalonRpcCommand(runtime, {
    label: "avalon:docs:recipes:read",
    tag: "avalon.docs.recipes",
  });
  const readRecipes = avalonGuardedRead(recipesRead);

  // Counts this app's adds of bills per company: a bill that came back leaves the batch an earlier
  // read listed it in, and no expense moves to say so.
  const billsAddedFamily = Atom.family((_key: string) => Atom.make(0).pipe(Atom.keepAlive));
  const billsAdded = (target: {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly orgId: AvalonOrgId };
  }) => billsAddedFamily(`${target.environmentId}:${target.input.orgId}`);

  // The host moves this topic as bills are read and kept.
  const billsMoved = (target: {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly orgId: AvalonOrgId };
  }) =>
    Atom.make(
      (get) => `${get(billsAdded(target))}:${get(avalonRefreshOn("moneyStatements")(target))}`,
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
  const readHistoryGuarded = avalonGuardedRead(historyRead);
  const readHistory: typeof readHistoryGuarded = (input) =>
    readHistoryGuarded({ ...input, acceptFileLinks: true });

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
   * ignores `includeRetired` for teammates.
   */
  const leadsAll = createAvalonQueryAtomFamily(runtime, {
    label: "avalon:leads",
    execute: Effect.fn("AvalonClient.leads")(function* (input: { readonly orgId: AvalonOrgId }) {
      return yield* readLeads({ orgId: input.orgId, includeRetired: true });
    }),
    staleTimeMs: 30_000,
    refreshTrigger: avalonRefreshOn("leads"),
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

  /** Web's Avalon reads and commands. Mobile's twin adds the device cache and push. */
  const avalonClient = {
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
    levels: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:levels",
      execute: readLevels,
      staleTimeMs: 0,
    }),
    restoreChatPermissions: createAvalonRpcCommand(runtime, {
      label: "avalon:levels:restore",
      tag: "avalon.levels.raise",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.chatId },
    }),
    inspectMemory: memoryRead,
    agentPage: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:agent-page",
      execute: Effect.fn("AvalonClient.agentPage")(function* (input: AvalonAgentPageInput) {
        return yield* readAgentPage(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("leads"),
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
    /** Says a link, key or code made with `untilSeen` reached this screen, so the host keeps it. */
    received: createAvalonRpcCommand(runtime, {
      label: "avalon:received",
      tag: AVALON_PEOPLE_WS_METHODS.peopleReceived,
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
      refreshTrigger: (target: {
        readonly environmentId: EnvironmentId;
        readonly input: AvalonChatPinsInput;
      }) => {
        const pins = avalonRefreshOn("pins")(target);
        const people = avalonRefreshOn("people")(target);
        const timeZone = avalonRefreshOn("timeZone")(target);
        return Atom.make((get) => `${get(pins)}|${get(people)}|${get(timeZone)}`);
      },
    }),
    chatPinnedIn: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:chat-pinned-in",
      execute: Effect.fn("AvalonClient.chatPinnedIn")(function* (input: AvalonChatPinnedInInput) {
        return yield* readPinnedIn(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: avalonRefreshOn("pins"),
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
          .run(registry, { environmentId, input: { ...input, acceptFileLinks: true } })
          .pipe(Effect.timeout(AVALON_HISTORY_PAGE_TIMEOUT)),
      ),
    send: createAvalonRpcCommand(runtime, {
      label: "avalon:send",
      tag: AVALON_CHAT_WS_METHODS.messagesSend,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientMessageId },
    }),
    editMessage: createAvalonRpcCommand(runtime, {
      label: "avalon:edit-message",
      tag: AVALON_CHAT_WS_METHODS.messagesEdit,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.messageId },
    }),
    deleteMessage: createAvalonRpcCommand(runtime, {
      label: "avalon:delete-message",
      tag: AVALON_CHAT_WS_METHODS.messagesDelete,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.messageId },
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
    /** The composer's Stop pressed again past its window: asks again even while an earlier ask is out. */
    leadInterruptAgain: createAvalonRpcCommand(runtime, {
      label: "avalon:lead:interrupt",
      tag: "avalon.lead.interrupt",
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
    markRead: createAvalonRpcCommand(runtime, {
      label: "avalon:mark-read",
      tag: AVALON_CHAT_WS_METHODS.messagesMarkRead,
    }),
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
    liveViewer,
    /** What is open for the viewer, one list Home and every badge read. */
    openLive: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: AVALON_OPEN_LIVE_LABEL,
      subscribe: (input: Omit<AvalonOpenSubscribeInput, "held">) =>
        avalonOpenLiveStream({ ...input, acceptSenses: AVALON_OPEN_SENSES }),
    }),
    /** Whether the host streams the open list; null until its refreshes say. */
    openStreamed: avalonRefreshOn.serves("open"),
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
    /** Records that this person saw the current version of a task, doc or project. */
    workLooked: createAvalonRpcCommand(runtime, {
      label: "avalon:work:looked",
      tag: "avalon.work.looked",
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.orgId}:${input.recordId}:${input.upTo}`,
      },
    }),
    /** Puts back one change an agent made, from its page. */
    agentUndoChange: createAvalonRpcCommand(runtime, {
      label: "avalon:agent:undoChange",
      tag: "avalon.lead.undoChange",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.agentId}:${input.seq}` },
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
    /** The company as text, for this reader. Read on each opening: much that it says has no topic. */
    companyFile: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:company-file",
      execute: Effect.fn("AvalonClient.companyFile")(function* (input: AvalonCompanyFileInput) {
        return yield* readCompanyFile(input);
      }),
      staleTimeMs: 0,
    }),
    /** What changed in the company's setup, newest first, with the lines this reader may see. */
    companyHistory: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:company-history",
      execute: Effect.fn("AvalonClient.companyHistory")(function* (
        input: AvalonCompanyHistoryInput,
      ) {
        return yield* readCompanyHistory(input);
      }),
      staleTimeMs: 0,
      refreshTrigger: avalonRefreshOn("company"),
    }),
    companyUndo: createAvalonRpcCommand(runtime, {
      label: "avalon:company:undo",
      tag: "avalon.work.companyUndo",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    exportLink: createAvalonRpcCommand(runtime, {
      label: "avalon:export",
      tag: "avalon.work.exportLink",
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
    retryAccess,
    refreshAccessMe,
  };
}

export type AvalonClient = ReturnType<typeof makeAvalonClient>["avalonClient"];
