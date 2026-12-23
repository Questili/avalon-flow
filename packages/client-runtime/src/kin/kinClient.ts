import {
  KIN_PULSE_LATER_SENSES,
  KIN_CHAT_WS_METHODS,
  KIN_PEOPLE_WS_METHODS,
  type EnvironmentId,
  type KinBillsListInput,
  type KinChatHistoryInput,
  type KinAskId,
  type KinChatId,
  type KinDesktopNotice,
  type KinDesktopNoticesInput,
  type KinChatMembersInput,
  type KinChatPinnedInInput,
  type KinChatPinsInput,
  type KinCompanyProfileInput,
  type KinRecipesInput,
  type KinDocDiffInput,
  type KinDocGetInput,
  type KinBudgetGetInput,
  type KinHostInput,
  type KinCacheDailyInput,
  type KinAppRequirementInput,
  type KinAppBuildsInput,
  type KinAppHelpInput,
  type KinOrgGetInput,
  type KinBriefsInput,
  type KinCheckInsInput,
  type KinPulseListInput,
  type KinOpenSubscribeInput,
  type KinMemoryListInput,
  type KinMemoryReadRulesInput,
  type KinPeopleListInput,
  type KinPeopleListDevicesInput,
  type KinRecoveryCodeInput,
  type KinAgentDefaultsInput,
  type KinAgentPageInput,
  type KinReachListInput,
  type KinLeadsListInput,
  type KinOrgsListInput,
  type KinOrgsListResult,
  type KinOwnerTimeZoneGetInput,
  type KinOrgId,
  type KinVisualHostsInput,
  type KinConnectionCallsInput,
  type KinConnectionRef,
  type KinConnectionsInput,
  type KinTasksKeysListInput,
  type KinGitHubInput,
} from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";

import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import type * as EnvironmentRegistry from "../connection/registry.ts";
import { subscribe } from "../rpc/index.ts";
import { followStreamInEnvironment } from "../state/environmentStreams.ts";
import {
  createEnvironmentQueryAtomFamily,
  createEnvironmentSubscriptionAtomFamily,
} from "../state/runtime.ts";
import {
  createKinQueryAtomFamily,
  createKinRpcCommand,
  refreshKinAccessMe,
  retryKinAccess,
} from "./kinAccess.ts";
import { readKinAskInPlace } from "./kinAskRead.ts";
import { previousKinDay } from "./kinCacheDaily.ts";
import { kinReachPairKey } from "./kinReach.ts";
import type { KinChatState } from "./kinInboxModel.ts";
import { makeKinLiveViewer } from "./kinScreenLive.ts";
import { KIN_OPEN_LIVE_LABEL, KIN_OPEN_SENSES, kinOpenLiveStream } from "./kinOpenStream.ts";
import {
  createKinDirectoryTrigger,
  createKinRefreshTriggers,
  kinAccessMoves,
  noteKinDirectoryOrgs,
} from "./kinRefresh.ts";
import {
  KIN_CHAT_LABEL,
  KIN_INBOX_LABEL,
  kinInboxStream,
  makeKinChatStream,
  onKinDirectChatsChange,
  retryKinProbe,
  type KinSynced,
} from "./kinStreams.ts";
import { createKinOwnerTimeZoneSync } from "./kinTimeZone.ts";
import { makeKinMailRules } from "./kinMailRulesRpc.ts";
import { makeKinBillSenders } from "./kinBillSenders.ts";
import { makeKinOutsideMedia } from "./kinOutsideMedia.ts";

/** A dropped connection can leave a read pending; "Load earlier" fails after this and offers Retry. */
const KIN_HISTORY_PAGE_TIMEOUT = Duration.seconds(20);

const currentEnvironmentId = EnvironmentSupervisor.EnvironmentSupervisor.pipe(
  Effect.map((supervisor) => supervisor.target.environmentId),
);

/** A Kin read as an effect, through the command's scope check, on the session's own host. */
export function kinGuardedRead<Input, A, E>(command: {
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

/** What one app adds to the shared Kin client. Everything else is the same on web and phone. */
export interface KinClientPlatform<R> {
  /**
   * The device cache the chat list and each chat load from and save to (the phone's). Nothing else
   * is kept on a device: memory, docs and Work may be the owner's alone, and old counts mislead.
   */
  readonly cacheStream?: <A, E, R2>(stream: Stream.Stream<A, E, R2>) => Stream.Stream<A, E, R2 | R>;
  /** After each directory answer: the phone keeps it, and its identity, on the device. */
  readonly onOrgs?: (
    environmentId: EnvironmentId,
    result: KinOrgsListResult,
  ) => Effect.Effect<void, never, R>;
  /** The phone's Clients shows each project's task counts from `workChoices`, so any change moves it. */
  readonly choicesFollowTasks?: boolean;
}

/**
 * Kin's reads and commands for one app: atoms, refresh triggers and single-flight keys, made once
 * on that app's connection runtime and registry. The host decides every permission; a command's
 * `permissionAtom` only hides what it would refuse.
 */
export function makeKinClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  registry: AtomRegistry.AtomRegistry,
  platform: KinClientPlatform<R> = {},
) {
  // Kin reads are client-guarded too, so they go through the command's scope check.
  const orgsRead = createKinRpcCommand(runtime, {
    label: "kin:orgs:read",
    tag: KIN_CHAT_WS_METHODS.orgsList,
  });
  const historyRead = createKinRpcCommand(runtime, {
    label: "kin:history:read",
    tag: KIN_CHAT_WS_METHODS.chatHistory,
  });

  const leadsRead = createKinRpcCommand(runtime, {
    label: "kin:leads:read",
    tag: "kin.leads.list",
  });

  const reachRead = createKinRpcCommand(runtime, {
    label: "kin:reach:read",
    tag: "kin.reach.list",
  });
  const readReach = kinGuardedRead(reachRead);

  const agentPageRead = createKinRpcCommand(runtime, {
    label: "kin:agent-page:read",
    tag: "kin.lead.page",
  });
  const readAgentPage = kinGuardedRead(agentPageRead);

  const instructionsRead = createKinRpcCommand(runtime, {
    label: "kin:agent-instructions:read",
    tag: "kin.lead.instructions",
  });
  const readInstructions = kinGuardedRead(instructionsRead);

  const agentDefaultsRead = createKinRpcCommand(runtime, {
    label: "kin:agent-defaults:read",
    tag: "kin.agents.defaults",
  });
  const readAgentDefaults = kinGuardedRead(agentDefaultsRead);

  const visualHostsRead = createKinRpcCommand(runtime, {
    label: "kin:visual-hosts:read",
    tag: "kin.visuals.hosts.list",
  });
  const readVisualHosts = kinGuardedRead(visualHostsRead);

  const connectionsRead = createKinRpcCommand(runtime, {
    label: "kin:connections:read",
    tag: "kin.connections.list",
  });
  const readConnections = kinGuardedRead(connectionsRead);
  const connectionRead = createKinRpcCommand(runtime, {
    label: "kin:connection:read",
    tag: "kin.connections.get",
  });
  const readConnection = kinGuardedRead(connectionRead);
  const connectionCallsRead = createKinRpcCommand(runtime, {
    label: "kin:connection-calls:read",
    tag: "kin.connections.calls",
  });
  const readConnectionCalls = kinGuardedRead(connectionCallsRead);
  const myMailboxRead = createKinRpcCommand(runtime, {
    label: "kin:my-mailbox:read",
    tag: "kin.connections.mine",
  });
  const readMyMailbox = kinGuardedRead(myMailboxRead);
  const githubRead = createKinRpcCommand(runtime, {
    label: "kin:github:read",
    tag: "kin.github.connect.status",
  });
  const readGitHub = kinGuardedRead(githubRead);
  const githubReposRead = createKinRpcCommand(runtime, {
    label: "kin:github-repos:read",
    tag: "kin.github.repos",
  });
  const readGitHubRepos = kinGuardedRead(githubReposRead);

  const membersRead = createKinRpcCommand(runtime, {
    label: "kin:chat-members:read",
    tag: KIN_CHAT_WS_METHODS.chatMembers,
  });
  const readMembers = kinGuardedRead(membersRead);
  const pinsRead = createKinRpcCommand(runtime, {
    label: "kin:chat-pins:read",
    tag: KIN_CHAT_WS_METHODS.chatPins,
  });
  const readPins = kinGuardedRead(pinsRead);
  const pinnedInRead = createKinRpcCommand(runtime, {
    label: "kin:chat-pinned-in:read",
    tag: KIN_CHAT_WS_METHODS.chatPinnedIn,
  });
  const readPinnedIn = kinGuardedRead(pinnedInRead);
  const workingRead = createKinRpcCommand(runtime, {
    label: "kin:chat-working:read",
    tag: KIN_CHAT_WS_METHODS.chatWorking,
  });
  const readWorking = kinGuardedRead(workingRead);
  const peopleRead = createKinRpcCommand(runtime, {
    label: "kin:people:read",
    tag: KIN_PEOPLE_WS_METHODS.peopleList,
  });
  const readPeople = kinGuardedRead(peopleRead);
  const invitesRead = createKinRpcCommand(runtime, {
    label: "kin:invites:read",
    tag: KIN_PEOPLE_WS_METHODS.peopleListInvites,
  });
  const readInvites = kinGuardedRead(invitesRead);
  const devicesRead = createKinRpcCommand(runtime, {
    label: "kin:devices:read",
    tag: KIN_PEOPLE_WS_METHODS.peopleListDevices,
  });
  const readDevices = kinGuardedRead(devicesRead);
  const recoveryCodeRead = createKinRpcCommand(runtime, {
    label: "kin:recovery-code:read",
    tag: KIN_PEOPLE_WS_METHODS.peopleRecoveryCode,
  });
  const readRecoveryCode = kinGuardedRead(recoveryCodeRead);
  const profilesRead = createKinRpcCommand(runtime, {
    label: "kin:profiles:read",
    tag: KIN_PEOPLE_WS_METHODS.peopleProfiles,
  });
  const readProfiles = kinGuardedRead(profilesRead);
  const asksGet = createKinRpcCommand(runtime, {
    label: "kin:asks:get",
    tag: KIN_CHAT_WS_METHODS.asksGet,
  });
  const readAsk = kinGuardedRead(asksGet);
  const tasksKeysRead = createKinRpcCommand(runtime, {
    label: "kin:tasks-keys:read",
    tag: "kin.tasksKeys.list",
  });
  const readTasksKeys = kinGuardedRead(tasksKeysRead);

  const memoryRead = createKinRpcCommand(runtime, {
    label: "kin:memory:read",
    tag: "kin.memory.list",
  });
  const readMemory = kinGuardedRead(memoryRead);
  const rulesRead = createKinRpcCommand(runtime, {
    label: "kin:memory:rules:read",
    tag: "kin.memory.readRules",
  });
  const readRules = kinGuardedRead(rulesRead);
  const budgetRead = createKinRpcCommand(runtime, {
    label: "kin:budget:read",
    tag: "kin.budget.get",
  });
  const readBudget = kinGuardedRead(budgetRead);
  const hostStatusRead = createKinRpcCommand(runtime, {
    label: "kin:host:status:read",
    tag: "kin.host.status",
  });
  const readHostStatus = kinGuardedRead(hostStatusRead);
  const readHostStatusList = kinGuardedRead(
    createKinRpcCommand(runtime, {
      label: "kin:host:status-list:read",
      tag: "kin.host.statusList",
    }),
  );
  const readAppRequirement = kinGuardedRead(
    createKinRpcCommand(runtime, { label: "kin:app:requirement:read", tag: "kin.app.requirement" }),
  );
  const readAppBuilds = kinGuardedRead(
    createKinRpcCommand(runtime, { label: "kin:app:builds:read", tag: "kin.app.builds" }),
  );
  const readAppHelp = kinGuardedRead(
    createKinRpcCommand(runtime, { label: "kin:app:help:read", tag: "kin.app.help" }),
  );
  const cacheDaily = createKinRpcCommand(runtime, {
    label: "kin:host:cache-daily",
    tag: "kin.host.cacheDaily",
  });
  const readCacheDaily = kinGuardedRead(cacheDaily);
  const orgStateRead = createKinRpcCommand(runtime, {
    label: "kin:org:read",
    tag: "kin.org.get",
  });
  const readOrgState = kinGuardedRead(orgStateRead);
  const pulseRead = createKinRpcCommand(runtime, {
    label: "kin:pulse:read",
    tag: "kin.pulse.read",
  });
  const readPulse = kinGuardedRead(pulseRead);
  const checkInsRead = createKinRpcCommand(runtime, {
    label: "kin:checkIns:read",
    tag: "kin.checkIns.list",
  });
  const readCheckIns = kinGuardedRead(checkInsRead);
  const briefsRead = createKinRpcCommand(runtime, {
    label: "kin:briefs:read",
    tag: "kin.briefs.list",
  });
  const readBriefs = kinGuardedRead(briefsRead);

  const workZoneRead = createKinRpcCommand(runtime, {
    label: "kin:work:zone:read",
    tag: "kin.triggers.getTimeZone",
  });
  const readWorkZone = kinGuardedRead(workZoneRead);
  const billsRead = createKinRpcCommand(runtime, {
    label: "kin:bills:read",
    tag: "kin.bills.list",
  });
  const readBills = kinGuardedRead(billsRead);
  const companyProfileRead = createKinRpcCommand(runtime, {
    label: "kin:company:read",
    tag: "kin.work.companyProfile",
  });
  const readCompanyProfile = kinGuardedRead(companyProfileRead);
  const recipesRead = createKinRpcCommand(runtime, {
    label: "kin:docs:recipes:read",
    tag: "kin.docs.recipes",
  });
  const readRecipes = kinGuardedRead(recipesRead);

  // Counts this app's adds of bills per company: a bill that came back leaves the batch an earlier
  // read listed it in, and no expense moves to say so.
  const billsAddedFamily = Atom.family((_key: string) => Atom.make(0).pipe(Atom.keepAlive));
  const billsAdded = (target: {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly orgId: KinOrgId };
  }) => billsAddedFamily(`${target.environmentId}:${target.input.orgId}`);

  // The host moves this topic as bills are read and kept.
  const billsMoved = (target: {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly orgId: KinOrgId };
  }) =>
    Atom.make(
      (get) => `${get(billsAdded(target))}:${get(kinRefreshOn("moneyStatements")(target))}`,
    );
  const billsChangesFamily = Atom.family((key: string) => {
    const [environmentId, orgId] = JSON.parse(key) as [EnvironmentId, KinOrgId];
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
  const docRead = createKinRpcCommand(runtime, {
    label: "kin:docs:doc:read",
    tag: "kin.docs.get",
  });
  const readDoc = kinGuardedRead(docRead);
  const docDiffRead = createKinRpcCommand(runtime, {
    label: "kin:docs:diff:read",
    tag: "kin.docs.diff",
  });
  const readDocDiff = kinGuardedRead(docDiffRead);

  /** A read refreshed whenever the host says its topic changed; a reconnect resumes it. */
  const kinRefreshOn = createKinRefreshTriggers(runtime);
  const syncKinOwnerTimeZone = createKinOwnerTimeZoneSync(runtime);
  const readOrgs = kinGuardedRead(orgsRead);
  const readLeads = kinGuardedRead(leadsRead);
  const readHistory = kinGuardedRead(historyRead);

  // Hosts that answered `kin.orgs.list` this run, plus a saved host. Their `unavailable` is an
  // outage to wait out; `disabled` is how a host says Kin is off.
  const knownKinHosts = new Set<EnvironmentId>();
  const markKinHostKnown = (environmentId: EnvironmentId) => {
    knownKinHosts.add(environmentId);
  };
  const cached = platform.cacheStream ?? (<A, E, R2>(stream: Stream.Stream<A, E, R2>) => stream);

  /** Who is in a chat, by name: a group's authors, mentions and details. */
  const chatMembers = createKinQueryAtomFamily(runtime, {
    label: "kin:chat-members",
    execute: Effect.fn("KinClient.chatMembers")(function* (input: KinChatMembersInput) {
      return yield* readMembers(input);
    }),
    staleTimeMs: 30_000,
    refreshTrigger: createKinDirectoryTrigger(runtime, "people"),
  });

  /** What a chat's messages were handed to other agents for; the screen refreshes it on change. */
  const chatWorking = createKinQueryAtomFamily(runtime, {
    label: "kin:chat-working",
    execute: Effect.fn("KinClient.chatWorking")(function* (input: KinChatMembersInput) {
      return yield* readWorking(input);
    }),
    staleTimeMs: 30_000,
  });

  /** Reads a chat's members again whenever its stream says who is in it, its name or lead changed. */
  const rereadMembersOnChange =
    (chatId: KinChatId) =>
    <E, R>(stream: Stream.Stream<KinSynced<KinChatState>, E, R>) =>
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

  const chatStream = makeKinChatStream(
    (input) => readHistory(input).pipe(Effect.provideService(AtomRegistry.AtomRegistry, registry)),
    kinAccessMoves(runtime, registry),
  );

  /**
   * One shared `kin.leads.list` read per `(environment, company)`. Asking `includeRetired: true`
   * lets owners and co-owners share one read across pickers and retired-agent views, while the host
   * ignores `includeRetired` for teammates.
   */
  const leadsAll = createKinQueryAtomFamily(runtime, {
    label: "kin:leads",
    execute: Effect.fn("KinClient.leads")(function* (input: { readonly orgId: KinOrgId }) {
      return yield* readLeads({ orgId: input.orgId, includeRetired: true });
    }),
    staleTimeMs: 30_000,
    refreshTrigger: kinRefreshOn("leads"),
  });
  const liveLeadsFamily = Atom.family((key: string) => {
    const [environmentId, orgId] = JSON.parse(key) as [EnvironmentId, KinOrgId];
    const source = leadsAll({ environmentId, input: { orgId } });
    return Atom.readable(
      (get) =>
        AsyncResult.map(get(source), (result) => ({
          ...result,
          leads: result.leads.filter((lead) => lead.retired === undefined),
        })),
      (refresh) => refresh(source),
    ).pipe(Atom.withLabel(`kin:leads:live:${environmentId}:${orgId}`));
  });
  const leads = ({
    environmentId,
    input,
  }: {
    readonly environmentId: EnvironmentId;
    readonly input: KinLeadsListInput;
  }) =>
    input.includeRetired === true
      ? leadsAll({ environmentId, input: { orgId: input.orgId } })
      : liveLeadsFamily(JSON.stringify([environmentId, input.orgId]));

  /** The same list with the owner's retired agents after the live ones. Only the owner asks. */
  const withRetired = (orgId: KinOrgId): KinLeadsListInput => ({ orgId, includeRetired: true });

  /** Both lead views share one read per `(environment, company)`. */
  const refreshLeads = (environmentId: EnvironmentId, orgId: KinOrgId) => {
    registry.refresh(leadsAll({ environmentId, input: { orgId } }));
  };

  /** Being let message a lead, or losing that, changes what `kin.leads.list` answers. */
  const rereadLeadsOnChange = onKinDirectChatsChange((environmentId, orgIds) => {
    // A new direct chat may be with an agent the directory hasn't named yet.
    registry.refresh(kinClient.orgs({ environmentId, input: {} }));
    for (const orgId of orgIds) refreshLeads(environmentId, orgId);
  });

  const liveViewer = makeKinLiveViewer(runtime);

  /** Web's Kin reads and commands. Mobile's twin adds the device cache and push. */
  const kinClient = {
    ...makeKinMailRules(runtime, kinGuardedRead),
    ...makeKinBillSenders(runtime, kinGuardedRead),
    ...makeKinOutsideMedia(runtime, kinGuardedRead),
    orgs: createKinQueryAtomFamily(runtime, {
      label: "kin:orgs",
      execute: Effect.fn("KinClient.orgs")(function* (input: KinOrgsListInput) {
        const environmentId = yield* currentEnvironmentId;
        const result = yield* retryKinProbe(readOrgs(input), () =>
          knownKinHosts.has(environmentId),
        );
        markKinHostKnown(environmentId);
        noteKinDirectoryOrgs(
          registry,
          environmentId,
          result.orgs.map((org) => org.orgId),
        );
        if (platform.onOrgs !== undefined) yield* platform.onOrgs(environmentId, result);
        void syncKinOwnerTimeZone(
          registry,
          environmentId,
          result.me.map((me) => me.orgId),
        );
        return result;
      }),
      staleTimeMs: 60_000,
      // A new session retries a failed probe. The directory also holds agent and company names.
      refreshTrigger: createKinDirectoryTrigger(runtime, "leads", "company"),
    }),
    leads,
    leadCreate: createKinRpcCommand(runtime, {
      label: "kin:lead:create",
      tag: "kin.lead.create",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.name}` },
    }),
    leadUpdate: createKinRpcCommand(runtime, {
      label: "kin:lead:update",
      tag: "kin.lead.update",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.agentId },
    }),
    /** The owner's agents with the retired ones last. Read only where `leadRetire` is permitted. */
    agents: (target: { readonly environmentId: EnvironmentId; readonly orgId: KinOrgId }) =>
      leads({ environmentId: target.environmentId, input: withRetired(target.orgId) }),
    /** Stops the agent's work and holds its timers; its chats, memory and tasks stay. */
    leadRetire: createKinRpcCommand(runtime, {
      label: "kin:lead:retire",
      tag: "kin.lead.retire",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.agentId },
    }),
    leadRestore: createKinRpcCommand(runtime, {
      label: "kin:lead:restore",
      tag: "kin.lead.restore",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.agentId },
    }),
    /** One agent's whole page, for owner-level people. */
    agentPage: createKinQueryAtomFamily(runtime, {
      label: "kin:agent-page",
      execute: Effect.fn("KinClient.agentPage")(function* (input: KinAgentPageInput) {
        return yield* readAgentPage(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: kinRefreshOn("leads"),
    }),
    agentDefaults: createKinQueryAtomFamily(runtime, {
      label: "kin:agent-defaults",
      execute: Effect.fn("KinClient.agentDefaults")(function* (input: KinAgentDefaultsInput) {
        return yield* readAgentDefaults(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: kinRefreshOn("leads"),
    }),
    agentDefaultsSet: createKinRpcCommand(runtime, {
      label: "kin:agent-defaults:set",
      tag: "kin.agents.defaults.set",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    /** The signed-in person's own instructions for one agent; nobody reads another's. */
    instructions: createKinQueryAtomFamily(runtime, {
      label: "kin:agent-instructions",
      execute: Effect.fn("KinClient.instructions")(function* (input: KinAgentPageInput) {
        return yield* readInstructions(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: kinRefreshOn("people"),
    }),
    instructionsSet: createKinRpcCommand(runtime, {
      label: "kin:lead:instructions",
      tag: "kin.lead.instructions.set",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.agentId },
    }),
    instructionsAppendLine: createKinRpcCommand(runtime, {
      label: "kin:lead:instructions:appendLine",
      tag: "kin.lead.instructions.appendLine",
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => JSON.stringify([input.orgId, input.agentId, input.line]),
      },
    }),
    characterSet: createKinRpcCommand(runtime, {
      label: "kin:lead:character",
      tag: "kin.lead.character.set",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.agentId },
    }),
    leadPause: createKinRpcCommand(runtime, {
      label: "kin:lead:pause",
      tag: "kin.lead.pause",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.agentId },
    }),
    leadResume: createKinRpcCommand(runtime, {
      label: "kin:lead:resume",
      tag: "kin.lead.resume",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.agentId },
    }),
    /** The pairs restricted from messaging each other, and who may be. Owners and co-owners. */
    reach: createKinQueryAtomFamily(runtime, {
      label: "kin:reach",
      execute: Effect.fn("KinClient.reach")(function* (input: KinReachListInput) {
        return yield* readReach(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: kinRefreshOn("leads"),
    }),
    reachSet: createKinRpcCommand(runtime, {
      label: "kin:reach:set",
      tag: "kin.reach.set",
      concurrency: { mode: "singleFlight", key: ({ input }) => kinReachPairKey(input.a, input.b) },
    }),
    /** The owner's connections to outside services, live on the host's `connections` topic. */
    connections: createKinQueryAtomFamily(runtime, {
      label: "kin:connections",
      execute: Effect.fn("KinClient.connections")(function* (input: KinConnectionsInput) {
        return yield* readConnections(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: kinRefreshOn("connections"),
    }),
    /** The person's own mailbox; anyone's, live on the `connections` topic. */
    myMailbox: createKinQueryAtomFamily(runtime, {
      label: "kin:my-mailbox",
      execute: Effect.fn("KinClient.myMailbox")(function* (input: KinConnectionsInput) {
        return yield* readMyMailbox(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: kinRefreshOn("connections"),
    }),
    connection: createKinQueryAtomFamily(runtime, {
      label: "kin:connection",
      execute: Effect.fn("KinClient.connection")(function* (input: KinConnectionRef) {
        return yield* readConnection(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: kinRefreshOn("connections"),
    }),
    connectionCalls: createKinQueryAtomFamily(runtime, {
      label: "kin:connection-calls",
      execute: Effect.fn("KinClient.connectionCalls")(function* (input: KinConnectionCallsInput) {
        return yield* readConnectionCalls(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: kinRefreshOn("connections"),
    }),
    /** The owner's own GitHub login on the host; live on the `connections` topic. */
    github: createKinQueryAtomFamily(runtime, {
      label: "kin:github",
      execute: Effect.fn("KinClient.github")(function* (input: KinGitHubInput) {
        return yield* readGitHub(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: kinRefreshOn("connections"),
    }),
    /** The repos Kin watches with that login, each with the owner's switch. */
    githubRepos: createEnvironmentQueryAtomFamily(runtime, {
      label: "kin:github-repos",
      execute: Effect.fn("KinClient.githubRepos")(function* (input: KinGitHubInput) {
        return yield* readGitHubRepos(input);
      }),
      staleTimeMs: 30_000,
    }),
    githubReposSet: createKinRpcCommand(runtime, {
      label: "kin:github-repos:set",
      tag: "kin.github.repos.set",
    }),
    githubAppCreate: createKinRpcCommand(runtime, {
      label: "kin:github-app:create",
      tag: "kin.github.app.create",
    }),
    githubAppDisconnect: createKinRpcCommand(runtime, {
      label: "kin:github-app:disconnect",
      tag: "kin.github.app.disconnect",
    }),
    githubAppHookAllow: createKinRpcCommand(runtime, {
      label: "kin:github-app-hook:allow",
      tag: "kin.github.app.hook.allow",
    }),
    githubAppLook: createKinRpcCommand(runtime, {
      label: "kin:github-app:look",
      tag: "kin.github.app.look",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:github-app-look` },
    }),
    githubAppReposSet: createKinRpcCommand(runtime, {
      label: "kin:github-app-repos:set",
      tag: "kin.github.app.repos.set",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:github-app` },
    }),
    githubGuardSet: createKinRpcCommand(runtime, {
      label: "kin:github-guard:set",
      tag: "kin.github.guard.set",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:github-guard` },
    }),
    /** Starts the code sign-in, or connects with a pasted token, which travels once, redacted. */
    githubStart: createKinRpcCommand(runtime, {
      label: "kin:github:start",
      tag: "kin.github.connect.start",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:github` },
    }),
    githubCancel: createKinRpcCommand(runtime, {
      label: "kin:github:cancel",
      tag: "kin.github.connect.cancel",
    }),
    githubDisconnect: createKinRpcCommand(runtime, {
      label: "kin:github:disconnect",
      tag: "kin.github.disconnect",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:github` },
    }),
    /** Adds a connection; the key travels once, redacted, and is never sent back. */
    connectionAdd: createKinRpcCommand(runtime, {
      label: "kin:connection:add",
      tag: "kin.connections.add",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:add` },
    }),
    connectionSetKey: createKinRpcCommand(runtime, {
      label: "kin:connection:setKey",
      tag: "kin.connections.setKey",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.connectionId },
    }),
    connectionRefresh: createKinRpcCommand(runtime, {
      label: "kin:connection:refreshTools",
      tag: "kin.connections.refreshTools",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.connectionId },
    }),
    connectionSetToolModes: createKinRpcCommand(runtime, {
      label: "kin:connection:setToolModes",
      tag: "kin.connections.setToolModes",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.connectionId },
    }),
    connectionSetToolAudience: createKinRpcCommand(runtime, {
      label: "kin:connection:setToolAudience",
      tag: "kin.connections.setToolAudience",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.connectionId },
    }),
    connectionSetTeammatesAllowed: createKinRpcCommand(runtime, {
      label: "kin:connection:setTeammatesAllowed",
      tag: "kin.connections.setTeammatesAllowed",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.connectionId },
    }),
    connectionAccept: createKinRpcCommand(runtime, {
      label: "kin:connection:acceptToolChanges",
      tag: "kin.connections.acceptToolChanges",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.connectionId },
    }),
    connectionUpdate: createKinRpcCommand(runtime, {
      label: "kin:connection:update",
      tag: "kin.connections.update",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.connectionId },
    }),
    connectionSetReach: createKinRpcCommand(runtime, {
      label: "kin:connection:setReach",
      tag: "kin.connections.setReach",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.connectionId },
    }),
    connectionRemove: createKinRpcCommand(runtime, {
      label: "kin:connection:remove",
      tag: "kin.connections.remove",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.connectionId },
    }),
    /** Starts a sign-in; the host keeps the secret half and answers with the page to open. */
    connectionSignInStart: createKinRpcCommand(runtime, {
      label: "kin:connection:signInStart",
      tag: "kin.connections.signInStart",
    }),
    connectionSignInFinish: createKinRpcCommand(runtime, {
      label: "kin:connection:signInFinish",
      tag: "kin.connections.signInFinish",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:signIn` },
    }),
    /** A person signs in to their own mailbox: theirs alone to connect and disconnect. */
    myMailboxSignInStart: createKinRpcCommand(runtime, {
      label: "kin:my-mailbox:signInStart",
      tag: "kin.connections.mineSignInStart",
    }),
    myMailboxSignInFinish: createKinRpcCommand(runtime, {
      label: "kin:my-mailbox:signInFinish",
      tag: "kin.connections.mineSignInFinish",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:mine` },
    }),
    myMailboxRemove: createKinRpcCommand(runtime, {
      label: "kin:my-mailbox:remove",
      tag: "kin.connections.mineRemove",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:mine` },
    }),
    /** A key connection of the person's own: theirs alone to add, re-key, switch and remove. */
    myConnectionAdd: createKinRpcCommand(runtime, {
      label: "kin:my-connection:add",
      tag: "kin.connections.mineAdd",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:mine` },
    }),
    myConnectionSetKey: createKinRpcCommand(runtime, {
      label: "kin:my-connection:setKey",
      tag: "kin.connections.mineSetKey",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:mine` },
    }),
    /** The owner level moves a mailbox between the company's and their own, on its sign-in. */
    mailboxMove: createKinRpcCommand(runtime, {
      label: "kin:mailbox:move",
      tag: "kin.connections.moveMailbox",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:mine` },
    }),
    connectionSetSignInClient: createKinRpcCommand(runtime, {
      label: "kin:connection:setSignInClient",
      tag: "kin.connections.setSignInClient",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:client` },
    }),
    /** A person sends a mail card's mail with their own edits, as a Confirm. */
    connectionSendEdited: createKinRpcCommand(runtime, {
      label: "kin:connection:sendEdited",
      tag: "kin.connections.sendEdited",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.widgetId },
    }),
    /** A person keeps their edits on a mail card without sending, or puts the agent's draft back. */
    connectionSaveEdited: createKinRpcCommand(runtime, {
      label: "kin:connection:saveEdited",
      tag: "kin.connections.saveEdited",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.widgetId },
    }),
    /** The owner switches an open send card's From before Confirm. */
    connectionSetSendFrom: createKinRpcCommand(runtime, {
      label: "kin:connection:setSendFrom",
      tag: "kin.connections.setSendFrom",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.widgetId },
    }),
    /** Whether visuals are sealed, and the hosts a sealed visual may load from. Owner only. */
    visualHosts: createKinQueryAtomFamily(runtime, {
      label: "kin:visual-hosts",
      execute: Effect.fn("KinClient.visualHosts")(function* (input: KinVisualHostsInput) {
        return yield* readVisualHosts(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: kinRefreshOn("visualHosts"),
    }),
    visualHostAllow: createKinRpcCommand(runtime, {
      label: "kin:visual-hosts:allow",
      tag: "kin.visuals.hosts.allow",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.host}` },
    }),
    visualHostRemove: createKinRpcCommand(runtime, {
      label: "kin:visual-hosts:remove",
      tag: "kin.visuals.hosts.remove",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.host}` },
    }),
    /** Anyone who sees a page built after an outside read lets it load from outside. */
    visualOutsideLoad: createKinRpcCommand(runtime, {
      label: "kin:visual-outside:load",
      tag: "kin.visuals.outside.load",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.attachmentId },
    }),
    /**
     * How often the company's chart rule (the seal, or the allowed websites) has moved since this
     * client first heard it; every member hears it, so open charts load again under the new rule.
     */
    visualRuleMoves: kinRefreshOn.moves("visualHosts"),
    /** The owner seals visuals to the allowed hosts, or opens them to any https address again. */
    visualSeal: createKinRpcCommand(runtime, {
      label: "kin:visual-hosts:seal",
      tag: "kin.visuals.seal.set",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    chatMembers,
    chatWorking,
    /** The people of the org, for choosing who joins a group or may message a lead. */
    people: createKinQueryAtomFamily(runtime, {
      label: "kin:people",
      execute: Effect.fn("KinClient.people")(function* (input: KinPeopleListInput) {
        return yield* readPeople(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: kinRefreshOn("people"),
    }),
    /** Everyone's profile; any person of the org reads them. */
    profiles: createKinQueryAtomFamily(runtime, {
      label: "kin:profiles",
      execute: Effect.fn("KinClient.profiles")(function* (input: KinPeopleListInput) {
        return yield* readProfiles(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: kinRefreshOn("people"),
    }),
    profileUpdate: createKinRpcCommand(runtime, {
      label: "kin:profile:update",
      tag: KIN_PEOPLE_WS_METHODS.peopleUpdateProfile,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.personId },
    }),
    /** A person's live coding agent keys: their own, or anyone's for the owner level. */
    tasksKeys: createKinQueryAtomFamily(runtime, {
      label: "kin:tasks-keys",
      execute: Effect.fn("KinClient.tasksKeys")(function* (input: KinTasksKeysListInput) {
        return yield* readTasksKeys(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: kinRefreshOn("people"),
    }),
    /** Makes a key for the caller. The answer carries the secret once; nothing here keeps it. */
    tasksKeyIssue: createKinRpcCommand(runtime, {
      label: "kin:tasks-key:issue",
      tag: "kin.tasksKeys.issue",
    }),
    tasksKeyRevoke: createKinRpcCommand(runtime, {
      label: "kin:tasks-key:revoke",
      tag: "kin.tasksKeys.revoke",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.sessionId },
    }),
    teamAgentSet: createKinRpcCommand(runtime, {
      label: "kin:team-agent:set",
      tag: KIN_PEOPLE_WS_METHODS.orgSetTeamAgent,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    /** The invite links nobody has opened yet. The owner's Team page reads them. */
    invites: createKinQueryAtomFamily(runtime, {
      label: "kin:invites",
      execute: Effect.fn("KinClient.invites")(function* (input: KinPeopleListInput) {
        return yield* readInvites(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: kinRefreshOn("people"),
    }),
    /** A person's signed-in devices: their own, or a teammate's for the owner level. */
    devices: createKinQueryAtomFamily(runtime, {
      label: "kin:devices",
      execute: Effect.fn("KinClient.devices")(function* (input: KinPeopleListDevicesInput) {
        return yield* readDevices(input);
      }),
      staleTimeMs: 15_000,
      refreshTrigger: kinRefreshOn("people"),
    }),
    deviceRemove: createKinRpcCommand(runtime, {
      label: "kin:device:remove",
      tag: KIN_PEOPLE_WS_METHODS.peopleRevokeDevice,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.sessionId },
    }),
    /** Lets a device signed out on purpose pair again; it signs nothing in. */
    deviceLetBackIn: createKinRpcCommand(runtime, {
      label: "kin:device:let-back-in",
      tag: KIN_PEOPLE_WS_METHODS.peopleLetDeviceBackIn,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.sessionId },
    }),
    /** Whether the caller keeps a recovery code, and when it was made or used; never the code. */
    recoveryCode: createKinQueryAtomFamily(runtime, {
      label: "kin:recovery-code",
      execute: Effect.fn("KinClient.recoveryCode")(function* (input: KinRecoveryCodeInput) {
        return yield* readRecoveryCode(input);
      }),
      staleTimeMs: 15_000,
      refreshTrigger: kinRefreshOn("people"),
    }),
    /** Makes or replaces the caller's recovery code; the answer is the one place it is shown. */
    recoveryCodeMake: createKinRpcCommand(runtime, {
      label: "kin:recovery-code:make",
      tag: KIN_PEOPLE_WS_METHODS.peopleMakeRecoveryCode,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    recoveryCodeRemove: createKinRpcCommand(runtime, {
      label: "kin:recovery-code:remove",
      tag: KIN_PEOPLE_WS_METHODS.peopleRemoveRecoveryCode,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    /** A code and link for one more of your own devices; shown once, kept nowhere. */
    deviceLink: createKinRpcCommand(runtime, {
      label: "kin:device:link",
      tag: KIN_PEOPLE_WS_METHODS.peopleLinkDevice,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    /** Makes a teammate's link. The answer carries the secret once; nothing here keeps it. */
    inviteCreate: createKinRpcCommand(runtime, {
      label: "kin:invite:create",
      tag: KIN_PEOPLE_WS_METHODS.peopleCreateInvite,
    }),
    inviteCancel: createKinRpcCommand(runtime, {
      label: "kin:invite:cancel",
      tag: KIN_PEOPLE_WS_METHODS.peopleRevokeInvite,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.inviteId },
    }),
    personRemoveAccess: createKinRpcCommand(runtime, {
      label: "kin:person:remove-access",
      tag: KIN_PEOPLE_WS_METHODS.peopleRemoveAccess,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.personId },
    }),
    /** The owner makes someone a co-owner or a member again. */
    personSetAccess: createKinRpcCommand(runtime, {
      label: "kin:person:set-access",
      tag: KIN_PEOPLE_WS_METHODS.peopleSetAccess,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.personId },
    }),
    /** The owner turns a member's Clients and Money on or off. */
    personSetPlaces: createKinRpcCommand(runtime, {
      label: "kin:person:set-places",
      tag: KIN_PEOPLE_WS_METHODS.peopleSetPlaces,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.personId },
    }),
    handoverGive: createKinRpcCommand(runtime, {
      label: "kin:handover:give",
      tag: KIN_PEOPLE_WS_METHODS.handoversGive,
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.personId}:${input.thing}:${input.scope ?? ""}`,
      },
    }),
    handoverTakeBack: createKinRpcCommand(runtime, {
      label: "kin:handover:take-back",
      tag: KIN_PEOPLE_WS_METHODS.handoversTakeBack,
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.personId}:${input.thing}:${input.scope ?? ""}`,
      },
    }),
    /** A person's GitHub username; null clears it. */
    personSetGithubLogin: createKinRpcCommand(runtime, {
      label: "kin:person:set-github-login",
      tag: KIN_PEOPLE_WS_METHODS.peopleSetGithubLogin,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.personId },
    }),
    chatWithPerson: createKinRpcCommand(runtime, {
      label: "kin:chat:with-person",
      tag: "kin.chats.withPerson",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.personId },
    }),
    /** The viewer's own direct chat with an agent they may message, made the first time. */
    chatWithAgent: createKinRpcCommand(runtime, {
      label: "kin:chat:with-agent",
      tag: "kin.chats.createDirect",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.agentId },
    }),
    groupCreate: createKinRpcCommand(runtime, {
      label: "kin:group:create",
      tag: "kin.groups.create",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.title}` },
    }),
    groupAddMember: createKinRpcCommand(runtime, {
      label: "kin:group:add-member",
      tag: "kin.groups.addMember",
    }),
    groupRemoveMember: createKinRpcCommand(runtime, {
      label: "kin:group:remove-member",
      tag: "kin.groups.removeMember",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.memberId },
    }),
    groupSetLead: createKinRpcCommand(runtime, {
      label: "kin:group:set-lead",
      tag: "kin.groups.setLead",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.chatId },
    }),
    groupRename: createKinRpcCommand(runtime, {
      label: "kin:group:rename",
      tag: "kin.groups.rename",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.chatId },
    }),
    groupSetCompany: createKinRpcCommand(runtime, {
      label: "kin:group:set-company",
      tag: "kin.groups.setCompany",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    groupDelete: createKinRpcCommand(runtime, {
      label: "kin:group:delete",
      tag: "kin.groups.delete",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.chatId },
    }),
    mute: createKinRpcCommand(runtime, {
      label: "kin:mute",
      tag: KIN_CHAT_WS_METHODS.chatsMute,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.chatId },
    }),
    pin: createKinRpcCommand(runtime, {
      label: "kin:pin",
      tag: KIN_CHAT_WS_METHODS.chatsPin,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.chatId },
    }),
    markUnread: createKinRpcCommand(runtime, {
      label: "kin:mark-unread",
      tag: KIN_CHAT_WS_METHODS.chatsMarkUnread,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.chatId },
    }),
    chatPinsSupported: kinRefreshOn.hasTopic("pins"),
    chatPins: createKinQueryAtomFamily(runtime, {
      label: "kin:chat-pins",
      execute: Effect.fn("KinClient.chatPins")(function* (input: KinChatPinsInput) {
        return yield* readPins(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: (target: {
        readonly environmentId: EnvironmentId;
        readonly input: KinChatPinsInput;
      }) => {
        const pins = kinRefreshOn("pins")(target);
        const people = kinRefreshOn("people")(target);
        const timeZone = kinRefreshOn("timeZone")(target);
        return Atom.make((get) => `${get(pins)}|${get(people)}|${get(timeZone)}`);
      },
    }),
    chatPinnedIn: createKinQueryAtomFamily(runtime, {
      label: "kin:chat-pinned-in",
      execute: Effect.fn("KinClient.chatPinnedIn")(function* (input: KinChatPinnedInInput) {
        return yield* readPinnedIn(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: kinRefreshOn("pins"),
    }),
    chatPin: createKinRpcCommand(runtime, {
      label: "kin:chat-pin",
      tag: KIN_CHAT_WS_METHODS.chatPin,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.chatId },
    }),
    chatUnpin: createKinRpcCommand(runtime, {
      label: "kin:chat-unpin",
      tag: KIN_CHAT_WS_METHODS.chatUnpin,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.chatId },
    }),
    /** Empties this chat for everyone in it, for good; one in flight per chat. */
    clear: createKinRpcCommand(runtime, {
      label: "kin:clear",
      tag: KIN_CHAT_WS_METHODS.chatsClear,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.chatId },
    }),
    /** What a clear would leave, asked when its confirm opens; changes nothing. */
    clearPreview: createKinRpcCommand(runtime, {
      label: "kin:clear-preview",
      tag: KIN_CHAT_WS_METHODS.chatsClear,
      concurrency: { mode: "singleFlight", key: ({ input }) => `preview:${input.chatId}` },
    }),
    subscribeDesktopNotices: (
      environmentId: EnvironmentId,
      input: KinDesktopNoticesInput,
      onNotice: (notice: KinDesktopNotice) => void,
    ) =>
      registry.mount(
        runtime
          .atom(
            followStreamInEnvironment(
              environmentId,
              subscribe("kin.push.desktopNotices", input),
            ).pipe(Stream.runForEach((notice) => Effect.sync(() => onNotice(notice)))),
          )
          .pipe(Atom.setIdleTTL(0), Atom.withLabel("kin:push:desktop-notices")),
      ),
    inbox: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: KIN_INBOX_LABEL,
      subscribe: (input: Parameters<typeof kinInboxStream>[0]) =>
        cached(kinInboxStream(input)).pipe(rereadLeadsOnChange),
    }),
    chat: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: KIN_CHAT_LABEL,
      subscribe: (input: { readonly chatId: KinChatId }) =>
        cached(chatStream(input)).pipe(rereadMembersOnChange(input.chatId)),
    }),
    /** One "Load earlier" page, read fresh every time so a retry after a failure refetches. */
    readHistoryPage: (environmentId: EnvironmentId, input: KinChatHistoryInput) =>
      Effect.runPromiseExit(
        historyRead
          .run(registry, { environmentId, input })
          .pipe(Effect.timeout(KIN_HISTORY_PAGE_TIMEOUT)),
      ),
    send: createKinRpcCommand(runtime, {
      label: "kin:send",
      tag: KIN_CHAT_WS_METHODS.messagesSend,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientMessageId },
    }),
    retryReply: createKinRpcCommand(runtime, {
      label: "kin:retry-reply",
      tag: KIN_CHAT_WS_METHODS.messagesRetry,
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.noticeId}:${input.wakeupId}`,
      },
    }),
    leadInterrupt: createKinRpcCommand(runtime, {
      label: "kin:lead:interrupt",
      tag: "kin.lead.interrupt",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.wakeupId },
    }),
    /** The composer's Stop pressed again past its window: asks again even while an earlier ask is out. */
    leadInterruptAgain: createKinRpcCommand(runtime, {
      label: "kin:lead:interrupt",
      tag: "kin.lead.interrupt",
    }),
    /** Stops every agent answering in a chat, and those still waiting to; the host decides which. */
    chatStopAll: createKinRpcCommand(runtime, {
      label: "kin:chat:stop-all",
      tag: KIN_CHAT_WS_METHODS.chatStopAll,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.chatId },
    }),
    /** This person is typing in a chat, or stopped; nobody else's screen keeps it past seconds. */
    chatTyping: createKinRpcCommand(runtime, {
      label: "kin:chat:typing",
      tag: KIN_CHAT_WS_METHODS.chatTyping,
    }),
    markRead: createKinRpcCommand(runtime, {
      label: "kin:mark-read",
      tag: KIN_CHAT_WS_METHODS.messagesMarkRead,
    }),
    /**
     * A private ask drawn in place of its group line, read by id for the asked person once per
     * mounted line; an ask the host won't give this reader is a line.
     */
    askCard: createKinQueryAtomFamily(runtime, {
      label: "kin:ask-card",
      // `ended` is the line's status: once it changes, the card is read again, no new stream.
      execute: Effect.fn("KinClient.askCard")(function* (input: {
        readonly askId: KinAskId;
        readonly ended?: string;
      }) {
        return yield* readKinAskInPlace(readAsk({ askId: input.askId }));
      }),
    }),
    taskCardCancel: createKinRpcCommand(runtime, {
      label: "kin:task-card-cancel",
      tag: KIN_CHAT_WS_METHODS.taskCardCancel,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.widgetId },
    }),
    taskCardSteer: createKinRpcCommand(runtime, {
      label: "kin:task-card-steer",
      tag: KIN_CHAT_WS_METHODS.taskCardSteer,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.widgetId },
    }),
    widgetAction: createKinRpcCommand(runtime, {
      label: "kin:widget-action",
      tag: KIN_CHAT_WS_METHODS.widgetsAct,
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientActionId },
    }),
    /** Dismisses the questions waiting on the viewer; cards the host keeps for their own answer stay. */
    asksDismissAll: createKinRpcCommand(runtime, {
      label: "kin:asks-dismiss-all",
      tag: "kin.asks.dismissAll",
    }),
    react: createKinRpcCommand(runtime, {
      label: "kin:react",
      tag: KIN_CHAT_WS_METHODS.messagesReact,
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.messageId}|${input.emoji}`,
      },
    }),
    memoryUndo: createKinRpcCommand(runtime, {
      label: "kin:memory:undo",
      tag: "kin.memory.undo",
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.widgetId}:${input.itemId}`,
      },
    }),
    /** What the owner's leads remember, and who may know each thing. */
    memory: createKinQueryAtomFamily(runtime, {
      label: "kin:memory",
      execute: Effect.fn("KinClient.memory")(function* (input: KinMemoryListInput) {
        return yield* readMemory(input);
      }),
      staleTimeMs: 60_000,
      refreshTrigger: kinRefreshOn("memory"),
    }),
    memorySetVisibility: createKinRpcCommand(runtime, {
      label: "kin:memory:set-visibility",
      tag: "kin.memory.setVisibility",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.itemId },
    }),
    memoryConfirm: createKinRpcCommand(runtime, {
      label: "kin:memory:confirm",
      tag: "kin.memory.confirmSuggestions",
    }),
    memoryForget: createKinRpcCommand(runtime, {
      label: "kin:memory:forget",
      tag: "kin.memory.forget",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.itemId },
    }),
    memoryRestore: createKinRpcCommand(runtime, {
      label: "kin:memory:restore",
      tag: "kin.memory.restore",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.itemId },
    }),
    /** Whether agents use team memory in chats with teammates; its `permissionAtom` gates the switch. */
    memorySetTeamMemory: createKinRpcCommand(runtime, {
      label: "kin:memory:team",
      tag: "kin.memory.setTeamMemory",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    /** The standing rules every agent follows; the owner's alone, to read and to change. */
    memoryRules: createKinQueryAtomFamily(runtime, {
      label: "kin:memory:rules",
      execute: Effect.fn("KinClient.memoryRules")(function* (input: KinMemoryReadRulesInput) {
        return yield* readRules(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: kinRefreshOn("memory"),
    }),
    /** Saves over the revision the owner opened; its `permissionAtom` gates the page and its way in. */
    memorySaveRules: createKinRpcCommand(runtime, {
      label: "kin:memory:rules:save",
      tag: "kin.memory.saveRules",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    /** The owner's daily limit. The host announces no change to it, so a set re-reads it here. */
    /** What needs attention, handled ones included; read again whenever the host's facts move. */
    attention: createKinQueryAtomFamily(runtime, {
      label: "kin:pulse",
      execute: Effect.fn("KinClient.attention")(function* (input: KinPulseListInput) {
        return yield* readPulse({ ...input, acceptSenses: KIN_PULSE_LATER_SENSES });
      }),
      staleTimeMs: 30_000,
      refreshTrigger: kinRefreshOn("pulse"),
    }),
    liveViewer,
    /** What is open for the viewer, one list every Needs you, Waiting on you and badge reads. */
    openLive: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: KIN_OPEN_LIVE_LABEL,
      subscribe: (input: Omit<KinOpenSubscribeInput, "held">) =>
        kinOpenLiveStream({ ...input, acceptSenses: KIN_OPEN_SENSES }),
    }),
    /** Whether the host streams the open list; null until its refreshes say. */
    openStreamed: kinRefreshOn.serves("open"),
    /** The company's check-ins in the owner's time, for Settings. */
    checkIns: createEnvironmentQueryAtomFamily(runtime, {
      label: "kin:checkIns",
      execute: Effect.fn("KinClient.checkIns")(function* (input: KinCheckInsInput) {
        return yield* readCheckIns(input);
      }),
      staleTimeMs: 30_000,
    }),
    checkInSave: createKinRpcCommand(runtime, {
      label: "kin:checkIns:save",
      tag: "kin.checkIns.save",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.scheduleId ?? "new" },
    }),
    checkInAct: createKinRpcCommand(runtime, {
      label: "kin:checkIns:act",
      tag: "kin.checkIns.act",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.scheduleId },
    }),
    /** The caller's own briefs in the company's time, for Settings; none for who gets none. */
    briefs: createEnvironmentQueryAtomFamily(runtime, {
      label: "kin:briefs",
      execute: Effect.fn("KinClient.briefs")(function* (input: KinBriefsInput) {
        return yield* readBriefs(input);
      }),
      staleTimeMs: 30_000,
    }),
    briefSave: createKinRpcCommand(runtime, {
      label: "kin:briefs:save",
      tag: "kin.briefs.save",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.kind },
    }),
    budget: createKinQueryAtomFamily(runtime, {
      label: "kin:budget",
      execute: Effect.fn("KinClient.budget")(function* (input: KinBudgetGetInput) {
        return yield* readBudget(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: kinRefreshOn("budget"),
    }),
    /** Its `permissionAtom` is whether Usage shows Kin's cache line: the owner, with Usage's grant. */
    cacheDaily,
    /** The owner's day (today when omitted) and the complete day before it, for Usage's cache line. */
    cacheDays: createEnvironmentQueryAtomFamily(runtime, {
      label: "kin:host:cache-days",
      execute: Effect.fn("KinClient.cacheDays")(function* (input: KinCacheDailyInput) {
        const day = yield* readCacheDaily(input);
        const before = yield* readCacheDaily({ localDate: previousKinDay(day.localDate) });
        return { day, before };
      }),
      // Read again on each visit; the page's refresh reads it again too.
      staleTimeMs: 0,
    }),
    budgetSet: createKinRpcCommand(runtime, {
      label: "kin:budget:set",
      tag: "kin.budget.set",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    hostStatusRead,
    /** Settings › Kin's computer: space, backups, what is failing. */
    hostStatus: createKinQueryAtomFamily(runtime, {
      label: "kin:host",
      execute: Effect.fn("KinClient.hostStatus")(function* (input: KinHostInput) {
        return yield* readHostStatus(input);
      }),
      staleTimeMs: 15_000,
      // Space and failures change on their own; a minute is fresh enough for a glance.
      refreshIntervalMs: 60_000,
    }),
    /** The host page's Status part: one row per area. Read on open, on focus and on Refresh. */
    hostStatusList: createKinQueryAtomFamily(runtime, {
      label: "kin:host:status-list",
      refreshIntervalMs: 60_000,
      execute: Effect.fn("KinClient.hostStatusList")(function* (input: KinHostInput) {
        return yield* readHostStatusList(input);
      }),
      staleTimeMs: 0,
      // A mailbox signed in again moves this topic; the other areas have none.
      refreshTrigger: kinRefreshOn("connections"),
    }),
    hostRestartHandled: createKinRpcCommand(runtime, {
      label: "kin:host:restart-handled",
      tag: "kin.host.restartHandled",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    hostFreeSpace: createKinRpcCommand(runtime, {
      label: "kin:host:free-space",
      tag: "kin.host.freeSpace",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    hostBackUpNow: createKinRpcCommand(runtime, {
      label: "kin:host:back-up",
      tag: "kin.host.backUpNow",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    hostRetry: createKinRpcCommand(runtime, {
      label: "kin:host:retry",
      tag: "kin.host.retry",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    /** The company stop switch, for every member; the reason only reaches owners. */
    orgState: createKinQueryAtomFamily(runtime, {
      label: "kin:org",
      execute: Effect.fn("KinClient.orgState")(function* (input: KinOrgGetInput) {
        return yield* readOrgState(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: kinRefreshOn("stop"),
    }),
    orgPause: createKinRpcCommand(runtime, {
      label: "kin:org:pause",
      tag: "kin.org.pause",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    orgResume: createKinRpcCommand(runtime, {
      label: "kin:org:resume",
      tag: "kin.org.resume",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    /** Where the owner's days begin and end, so an all-day due date reads as the day it was set. */
    workZone: createKinQueryAtomFamily(runtime, {
      label: "kin:work:zone",
      execute: Effect.fn("KinClient.workZone")(function* (input: KinOwnerTimeZoneGetInput) {
        return yield* readWorkZone(input);
      }),
      staleTimeMs: 5 * 60_000,
      refreshTrigger: kinRefreshOn("timeZone"),
    }),
    /** Stores the company's time zone; the owner and co-owners may. */
    timeZoneSet: createKinRpcCommand(runtime, {
      label: "kin:time-zone:set",
      tag: "kin.triggers.setTimeZone",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    /** A doc at one version, with its outline. */
    doc: createKinQueryAtomFamily(runtime, {
      label: "kin:docs:doc",
      execute: Effect.fn("KinClient.doc")(function* (input: KinDocGetInput) {
        return yield* readDoc(input);
      }),
      staleTimeMs: 30_000,
    }),
    /** What differs between two versions, as a patch. Versions never change, so neither does this. */
    docDiff: createKinQueryAtomFamily(runtime, {
      label: "kin:docs:diff",
      execute: Effect.fn("KinClient.docDiff")(function* (input: KinDocDiffInput) {
        return yield* readDocDiff(input);
      }),
      staleTimeMs: 5 * 60_000,
    }),
    /** A page of a doc's versions, newest first. */
    docHistory: createKinRpcCommand(runtime, {
      label: "kin:docs:history:read",
      tag: "kin.docs.history",
    }),
    docRestore: createKinRpcCommand(runtime, {
      label: "kin:docs:restore",
      tag: "kin.docs.restore",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.key}` },
    }),
    /** One section changed by hand; the host decides who may (`kin.docs.editSection`). */
    docEditSection: createKinRpcCommand(runtime, {
      label: "kin:docs:editSection",
      tag: "kin.docs.editSection",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.key}` },
    }),
    /** One version of a doc, read once: a long draft's Copy text takes its whole text. */
    docVersion: docRead,
    /** A teammate's own draft goes up to the agent's owner to approve; a second tap finds the first. */
    docSendUp: createKinRpcCommand(runtime, {
      label: "kin:docs:sendUp",
      tag: "kin.docs.sendUp",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.widgetId },
    }),
    /** Starts What we sell, or brings an archived one back; the same doc however often it is tapped. */
    docStartWhatWeSell: createKinRpcCommand(runtime, {
      label: "kin:docs:startWhatWeSell",
      tag: "kin.docs.startWhatWeSell",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    /** One search over tasks, clients, contacts, projects and docs. */
    search: createKinRpcCommand(runtime, {
      label: "kin:search",
      tag: "kin.search",
    }),
    /** Records that this person saw the current version of a task, doc or project. */
    workLooked: createKinRpcCommand(runtime, {
      label: "kin:work:looked",
      tag: "kin.work.looked",
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.orgId}:${input.recordId}:${input.upTo}`,
      },
    }),
    /** Puts back one change an agent made, from its page. */
    agentUndoChange: createKinRpcCommand(runtime, {
      label: "kin:agent:undoChange",
      tag: "kin.lead.undoChange",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.agentId}:${input.seq}` },
    }),
    /** Its `permissionAtom` says whether this session may see bills added in bulk at all. */
    billsRead,
    /** Bumped after an add: every list of the company's bills reads again. */
    billsAdded,
    /** Bills added in bulk: the batches, newest first, or one batch's bills in the order added. */
    bills: createKinQueryAtomFamily(runtime, {
      label: "kin:bills",
      execute: Effect.fn("KinClient.bills")(function* (input: KinBillsListInput) {
        return yield* readBills(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: billsMoved,
    }),
    /** Rises each time bills may have moved: what the batches list reads again on. */
    billsChanges: (target: { readonly environmentId: EnvironmentId; readonly orgId: KinOrgId }) =>
      billsChangesFamily(JSON.stringify([target.environmentId, target.orgId])),
    billsAdd: createKinRpcCommand(runtime, {
      label: "kin:bills:add",
      tag: "kin.bills.add",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    billsKeepRead: createKinRpcCommand(runtime, {
      label: "kin:bills:keep-read",
      tag: "kin.bills.keepRead",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    billsAddAnyway: createKinRpcCommand(runtime, {
      label: "kin:bills:add-anyway",
      tag: "kin.bills.addAnyway",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    billsKeepEntered: createKinRpcCommand(runtime, {
      label: "kin:bills:keep-entered",
      tag: "kin.bills.keepEntered",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    billsDismiss: createKinRpcCommand(runtime, {
      label: "kin:bills:dismiss",
      tag: "kin.bills.dismiss",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.sha256 },
    }),
    billsReadAgain: createKinRpcCommand(runtime, {
      label: "kin:bills:read-again",
      tag: "kin.bills.readAgain",
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => input.sha256 ?? input.batchId ?? "",
      },
    }),
    /** Its `permissionAtom` says whether this session may read company details at all. */
    companyRead: companyProfileRead,
    companyProfile: createKinQueryAtomFamily(runtime, {
      label: "kin:company",
      execute: Effect.fn("KinClient.companyProfile")(function* (input: KinCompanyProfileInput) {
        return yield* readCompanyProfile(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: kinRefreshOn("company"),
    }),
    exportLink: createKinRpcCommand(runtime, {
      label: "kin:export",
      tag: "kin.work.exportLink",
    }),
    companyProfileSet: createKinRpcCommand(runtime, {
      label: "kin:company:set",
      tag: "kin.work.setCompanyProfile",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.orgId },
    }),
    answerCountryCard: createKinRpcCommand(runtime, {
      label: "kin:company:country-card",
      tag: "kin.work.answerCountryCard",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.widgetId },
    }),
    /** The company's document templates. */
    recipes: createKinQueryAtomFamily(runtime, {
      label: "kin:docs:recipes",
      execute: Effect.fn("KinClient.recipes")(function* (input: KinRecipesInput) {
        return yield* readRecipes(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: kinRefreshOn("recipes"),
    }),
    docRender: createKinRpcCommand(runtime, {
      label: "kin:docs:render",
      tag: "kin.docs.render",
      concurrency: { mode: "singleFlight", key: ({ input }) => input.clientRequestId },
    }),
    undoRecipe: createKinRpcCommand(runtime, {
      label: "kin:docs:undo-recipe",
      tag: "kin.docs.undoRecipe",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.recipe}` },
    }),
    labelRecipe: createKinRpcCommand(runtime, {
      label: "kin:docs:label-recipe",
      tag: "kin.docs.labelRecipe",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.recipe}` },
    }),
    docLabel: createKinRpcCommand(runtime, {
      label: "kin:docs:label",
      tag: "kin.docs.label",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.key}` },
    }),
    docReaders: createKinRpcCommand(runtime, {
      label: "kin:docs:readers",
      tag: "kin.docs.readers",
      concurrency: { mode: "singleFlight", key: ({ input }) => `${input.orgId}:${input.key}` },
    }),
    /** The host's minimum phone app level; read on each connection, as a restart changes it. */
    appRequirement: createEnvironmentQueryAtomFamily(runtime, {
      label: "kin:app:requirement",
      execute: Effect.fn("KinClient.appRequirement")(function* (input: KinAppRequirementInput) {
        return yield* readAppRequirement(input);
      }),
    }),
    /** Settings: the phone apps in use and which are below the minimum. Owners and co-owners. */
    appBuilds: createKinQueryAtomFamily(runtime, {
      label: "kin:app:builds",
      execute: Effect.fn("KinClient.appBuilds")(function* (input: KinAppBuildsInput) {
        return yield* readAppBuilds(input);
      }),
      staleTimeMs: 15_000,
    }),
    /** Settings › Get help: the host's support contact and build, for every signed-in person. */
    appHelp: createKinQueryAtomFamily(runtime, {
      label: "kin:app:help",
      execute: Effect.fn("KinClient.appHelp")(function* (input: KinAppHelpInput) {
        return yield* readAppHelp(input);
      }),
      staleTimeMs: 60_000,
    }),
  };

  /** After an agent is retired, restored or renamed: who is retired, and both lists of agents. */
  const refreshKinAgents = (environmentId: EnvironmentId, orgId: KinOrgId) => {
    registry.refresh(kinClient.orgs({ environmentId, input: {} }));
    refreshLeads(environmentId, orgId);
  };

  /** After a save in Profile's Briefs or in Check-ins: both read the same rows, so both read again. */
  const refreshKinBriefs = (environmentId: EnvironmentId, orgId: KinOrgId) => {
    registry.refresh(kinClient.briefs({ environmentId, input: { orgId } }));
    registry.refresh(kinClient.checkIns({ environmentId, input: { orgId } }));
  };

  /** After a tap on Kin's computer, so the page shows what it changed. */
  const refreshKinHost = (environmentId: EnvironmentId, orgId: KinOrgId) => {
    registry.refresh(kinClient.hostStatus({ environmentId, input: { orgId } }));
    registry.refresh(kinClient.hostStatusList({ environmentId, input: { orgId } }));
  };

  /** Usage's refresh: today's cache figure is still filling. A host that would refuse isn't asked. */
  const refreshKinCacheDays = (environmentId: EnvironmentId) => {
    if (registry.get(kinClient.cacheDaily.permissionAtom(environmentId)))
      registry.refresh(kinClient.cacheDays({ environmentId, input: {} }));
  };

  const retryAccess = (environmentId: EnvironmentId) =>
    retryKinAccess(runtime, registry, environmentId);

  const refreshAccessMe = (environmentId: EnvironmentId) =>
    refreshKinAccessMe(runtime, registry, environmentId);

  return {
    kinClient,
    refreshKinAgents,
    refreshKinBriefs,
    refreshKinHost,
    refreshKinCacheDays,
    markKinHostKnown,
    retryAccess,
    refreshAccessMe,
  };
}

export type KinClient = ReturnType<typeof makeKinClient>["kinClient"];
