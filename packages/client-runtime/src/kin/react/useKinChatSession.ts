import { useAtomValue } from "@effect/atom-react";
import {
  KinOrgId,
  type EnvironmentId,
  type KinAgentId,
  type KinChatId,
  type KinChatMembersResult,
  type KinLeadsListResult,
  type KinMessage,
  type KinPeopleProfilesResult,
  type KinPresence,
  type KinWakeupId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import type { M } from "gt-i18n";

import { kinRetiredGroupLine } from "../kinAgentRetire.ts";
import { kinChatDirect } from "../kinAskBlocks.ts";
import {
  kinChatScreenState,
  kinChatStatusLine,
  kinUnreadToMark,
  type KinChatScreenState,
  type KinFeedViewer,
} from "../kinChatFeed.ts";
import { kinChatInbox, kinChatQuiet } from "../kinChatQuiet.ts";
import { kinChatReads, kinChatScreen } from "../kinChatScreen.ts";
import {
  kinAgentFaceState,
  kinFaceTurn,
  kinLastTurnFailed,
  kinLiveFaces,
  type KinFaceState,
  type KinFaceTurn,
} from "../kinFaces.ts";
import { kinMemberNames, kinMentionTargets } from "../kinGroups.ts";
import type { KinRouteHost } from "../kinHost.ts";
import type { KinChatState, KinInboxState } from "../kinInboxModel.ts";
import { KIN_NOTICES_ONLY_LINE, kinChatReadOnlyLine } from "../kinLeadPresentation.ts";
import { kinMayStopAgent, kinWorkingLines } from "../kinLive.ts";
import { kinMentionNames } from "../kinMentions.ts";
import { runKinCommand } from "../kinRunCommand.ts";
import { kinAgentAvatar } from "../kinScreenState.ts";
import { kinStopNotice } from "../kinStop.ts";
import { kinStopRefusal, type KinStopRefused } from "../kinStopDialog.ts";
import type { KinSynced } from "../kinStreams.ts";
import { KIN_TASK_DISCUSS_COPY, kinTaskChatReadOnly } from "../kinTaskDiscuss.ts";
import { kinWaitingChat } from "../kinWaiting.ts";
import { useKinLabelHold } from "./kinFaceHooks.ts";
import type { KinHookApp } from "./kinHookApp.ts";
import { makeKinStopHooks } from "./kinStopHooks.ts";

type ChatResult = AsyncResult.AsyncResult<KinSynced<KinChatState>, unknown> | null;
type InboxResult = AsyncResult.AsyncResult<KinSynced<KinInboxState>, unknown> | null;
type LeadsResult = AsyncResult.AsyncResult<KinLeadsListResult, unknown> | null;
type GroupResult = AsyncResult.AsyncResult<KinChatMembersResult, unknown> | null;
type ProfilesResult = AsyncResult.AsyncResult<KinPeopleProfilesResult, unknown> | null;

const noChat = Atom.make<ChatResult>(null);
const noInbox = Atom.make<InboxResult>(null);
const noLeads = Atom.make<LeadsResult>(null);
const noGroup = Atom.make<GroupResult>(null);
const noProfiles = Atom.make<ProfilesResult>(null);
const NO_PRESENCE: ReadonlyArray<KinPresence> = [];
const NO_RETIRED: ReadonlySet<string> = new Set();
const noStop = () => false;

/** The chat's stream as the screen reads it: a platform keeps a task-only change off the feed. */
export interface KinChatFeedRead {
  readonly result: ChatResult;
  /** The stream's task was dropped; null before the stream says. */
  readonly taskDropped: boolean | null;
}

export interface KinChatSessionInput {
  /** The route's host, not the saved one: every Kin host uses the same org id. */
  readonly host: KinRouteHost;
  readonly routeEnvironmentId: EnvironmentId;
  readonly orgId: string;
  readonly chatId: KinChatId | null;
  readonly viewer: KinFeedViewer;
  /** The host has said who the viewer is, so an untitled direct chat's name can be read. */
  readonly namesKnown: boolean;
  /** A minute clock (`useNowMinuteMs` on web). */
  readonly nowMs: number;
  readonly ownerLevel: boolean;
  readonly resolve: M;
  readonly locale: string;
  /**
   * Reads the quiet feed atom without its task's churn: web's `kinChatWithoutTask` and
   * `kinChatTaskDropped` atoms, the phone's `useKinChatTaskApart`. Called once per render.
   */
  readonly useFeed: (feed: Atom.Atom<ChatResult>, chat: Atom.Atom<ChatResult>) => KinChatFeedRead;
}

/** What a direct chat's header face shows: the app draws it with its own face component. */
export interface KinChatHeaderFace {
  readonly state: KinFaceState;
  readonly landing: {
    readonly turn: KinFaceTurn | null;
    readonly messages: ReadonlyArray<KinMessage>;
  };
  readonly live: boolean;
  readonly quietSince: string | null;
}

/** A Stop's answer from the host: sent, not sent, or the host's word that this person may not. */
export type KinChatStopLead = (
  wakeupId: string,
  again: boolean,
) => Promise<boolean | KinStopRefused>;
export type KinChatStopAll = () => Promise<"stopped" | "nothing" | "unanswered" | KinStopRefused>;

/**
 * One open chat's reads and what its screen offers, for web's `KinChatView` and the phone's
 * `KinChatScreen` alike: the chat, its inbox row, its leads or group, who may stop what, and the
 * lines over its composer. Drawing, scrolling and navigation stay the app's.
 */
export function makeKinChatSessionHooks<R, ER>(app: KinHookApp<R, ER>) {
  const { kinClient, registry } = app;
  const { useKinStopLine } = makeKinStopHooks(app);

  function useKinChatSession(input: KinChatSessionInput) {
    const { host, chatId, viewer, resolve } = input;
    const environmentId = host._tag === "host" ? host.environmentId : null;
    const chatAtom: Atom.Atom<ChatResult> =
      environmentId === null || chatId === null
        ? noChat
        : kinClient.chat({ environmentId, input: { chatId } });
    const inboxAtom: Atom.Atom<InboxResult> =
      environmentId === null ? noInbox : kinClient.inbox({ environmentId, input: {} });
    // Typing, read marks and a streaming draft's text stay off the feed; their rows read them.
    const quiet = kinChatQuiet(chatAtom);
    const feed = input.useFeed(quiet.feed, chatAtom);
    const inboxSlice = useAtomValue(kinChatInbox(inboxAtom, chatId, input.orgId));
    const route = input.routeEnvironmentId;
    const canInterrupt = useAtomValue(kinClient.leadInterrupt.permissionAtom(route));
    const canStopAll = useAtomValue(kinClient.chatStopAll.permissionAtom(route));
    const canRestore = useAtomValue(kinClient.leadRestore.permissionAtom(route));
    const state: KinChatScreenState =
      chatId === null
        ? { _tag: "gone", reason: "not_found" }
        : kinChatScreenState(host, feed.result);

    const chats = !inboxSlice.loaded
      ? null
      : inboxSlice.summary === undefined
        ? []
        : [inboxSlice.summary];
    const reads = kinChatReads({ chatId, chats, canRestore });
    const leadsResult = useAtomValue(
      environmentId === null || reads.orgId === null || reads.leads === null
        ? noLeads
        : reads.leads === "agents"
          ? kinClient.agents({ environmentId, orgId: reads.orgId })
          : kinClient.leads({ environmentId, input: { orgId: reads.orgId } }),
    );
    // A group's row carries only the viewer's own member; who else is in it is read by name.
    const groupResult = useAtomValue(
      environmentId === null || chatId === null || !reads.group
        ? noGroup
        : kinClient.chatMembers({ environmentId, input: { chatId } }),
    );
    // What was last read stays up while a change is read again.
    const group = groupResult === null ? null : Option.getOrNull(AsyncResult.value(groupResult));
    const leads = leadsResult?._tag === "Success" ? leadsResult.value : null;
    const screen = kinChatScreen({
      chatId,
      orgId: input.orgId,
      viewer,
      chats,
      teamRoomId: inboxSlice.teamRoomId,
      canRestore,
      namesKnown: input.namesKnown,
      nowMs: input.nowMs,
      leads,
      group,
    });
    const { summary, pairWith, isGroup, avatar, lead } = screen;

    // Already read for every avatar; a group's @ list takes people's handles from it.
    const profilesResult = useAtomValue(
      (pairWith === null && !isGroup) || environmentId === null || summary === undefined
        ? noProfiles
        : kinClient.profiles({ environmentId, input: { orgId: summary.orgId } }),
    );
    const profiles =
      profilesResult === null
        ? null
        : (Option.getOrNull(AsyncResult.value(profilesResult))?.profiles ?? null);
    const pairProfile =
      pairWith === null ? undefined : profiles?.find((profile) => profile.personId === pairWith);
    const handles = new Map(profiles?.map((profile) => [profile.personId, profile.handle]));
    const retiredAgents = viewer.retiredAgents ?? NO_RETIRED;
    const members = group?.members ?? null;
    const mentionable = isGroup
      ? kinMentionTargets(members, { viewerPersonId: viewer.personId, retiredAgents, handles })
      : [];
    const mentionNames = isGroup ? kinMentionNames(members, { retiredAgents, handles }) : [];

    // A chat between people goes on while agents are stopped.
    const stopLine = useKinStopLine(
      environmentId === null || summary === undefined || pairWith !== null
        ? null
        : { environmentId, orgId: summary.orgId },
      resolve,
      input.locale,
    );

    const ready = state._tag === "ready" ? state : null;
    const presence =
      ready !== null && ready.connected && ready.chat.live
        ? ready.chat.value.presence
        : NO_PRESENCE;
    const messages = ready === null ? null : ready.chat.value.messages;
    const held = useKinLabelHold(presence);
    const headerRow = kinWorkingLines(presence, input.nowMs, noStop, held).find(
      (row) => avatar !== null && kinAgentAvatar(row.presence.agentId).seed === avatar.seed,
    );
    const headerFace: KinChatHeaderFace | null =
      avatar?.kind !== "agent" || isGroup || messages === null
        ? null
        : {
            state: kinAgentFaceState(headerRow, kinLastTurnFailed(messages)),
            landing: { turn: headerRow === undefined ? null : kinFaceTurn(headerRow), messages },
            live: kinLiveFaces({ direct: true, lines: [] }).header,
            quietSince: messages.at(-1)?.createdAt ?? null,
          };

    const taskHeld = summary?.task;
    const isTaskChat = taskHeld !== undefined || ready?.chat.value.task !== undefined;
    const dropped = feed.taskDropped ?? kinTaskChatReadOnly(taskHeld);
    const pausedLead =
      lead !== null && lead.paused !== undefined && lead.retired === undefined ? lead : null;
    const readOnly = dropped
      ? resolve(KIN_TASK_DISCUSS_COPY.dropped)
      : !screen.readOnly
        ? null
        : screen.noticesOnly
          ? KIN_NOTICES_ONLY_LINE
          : kinChatReadOnlyLine(
              pairWith === null
                ? { kind: "agent", name: screen.agentName }
                : { kind: "person", name: pairProfile?.displayName ?? null, gone: screen.pairGone },
            );
    const restorable =
      screen.retired?.restorable == null || environmentId === null
        ? null
        : {
            environmentId,
            orgId: screen.retired.restorable.orgId,
            agentId: screen.retired.restorable.agentId,
            name: screen.retired.restorable.name,
          };

    const mayStop = kinMayStopAgent({
      canInterrupt,
      direct: summary?.kind === "direct",
      ownedAgentId: screen.ownedAgentId,
      retired: screen.retired !== null,
      ownerLevel: input.ownerLevel,
      personId: viewer.personId,
      groupAllows: isGroup ? group?.canStopAgents : undefined,
    });
    const stopLead: KinChatStopLead | null =
      ready === null || summary === undefined
        ? null
        : (wakeupId, again) =>
            runKinCommand(registry, kinClient[again ? "leadInterruptAgain" : "leadInterrupt"], {
              environmentId: ready.environmentId,
              input: { orgId: summary.orgId, wakeupId: wakeupId as KinWakeupId },
            }).then((result) => kinStopRefusal(result) ?? result._tag === "Success");
    const stopAll: KinChatStopAll | null =
      ready === null || summary === undefined || chatId === null || !canStopAll
        ? null
        : () =>
            runKinCommand(registry, kinClient.chatStopAll, {
              environmentId: ready.environmentId,
              input: { chatId },
            }).then((result) =>
              result._tag !== "Success"
                ? (kinStopRefusal(result) ?? "unanswered")
                : result.value.interrupted + result.value.cancelled > 0
                  ? "stopped"
                  : "nothing",
            );
    const markRead =
      ready === null || chatId === null
        ? null
        : (seq: number) =>
            runKinCommand(registry, kinClient.markRead, {
              environmentId: ready.environmentId,
              input: { chatId, seq },
            }).then((result) => result._tag === "Success");
    const retry = () => {
      if (environmentId === null) return;
      if (state._tag === "error" && state.retry === "orgs")
        registry.refresh(kinClient.orgs({ environmentId, input: {} }));
      else registry.refresh(chatAtom);
    };

    return {
      environmentId,
      chatAtom,
      inboxAtom,
      quiet,
      state,
      inboxSlice,
      screen,
      summary,
      group,
      leads,
      profiles,
      pairProfile,
      handles,
      mentionable,
      mentionNames,
      memberNames: isGroup ? kinMemberNames(members) : null,
      presence,
      held,
      headerFace,
      /** The header's line under the title: open tasks, paused, or nothing. */
      tasks: ready === null ? null : kinChatStatusLine(ready.chat.value.widgets),
      isTaskChat,
      taskHeld,
      unread: kinUnreadToMark(summary),
      direct: kinChatDirect(summary),
      waitingChat: kinWaitingChat(summary),
      orgKey: summary?.orgId ?? KinOrgId.make(input.orgId),
      canInterrupt,
      canStopAll,
      canRestore,
      mayStop,
      stopLead,
      stopAll,
      /** The host refuses group Stops for this person: the Stop dialog says who may. */
      stopsRefused: isGroup && group?.canStopAgents === false,
      markRead,
      retry,
      readOnly,
      retired: screen.retired === null ? null : { name: screen.retired.name, restorable },
      paused:
        pausedLead === null
          ? null
          : {
              orgId: pausedLead.orgId,
              agentId: pausedLead.agentId as KinAgentId,
              name: pausedLead.name,
            },
      groupNotice: kinStopNotice(
        stopLine,
        screen.silentAnswerer === null
          ? null
          : kinRetiredGroupLine(screen.silentAnswerer, canRestore),
      ),
    };
  }

  return { useKinChatSession };
}

export type KinChatSession = ReturnType<
  ReturnType<typeof makeKinChatSessionHooks>["useKinChatSession"]
>;
