import { useAtomValue } from "@effect/atom-react";
import {
  AvalonOrgId,
  type AvalonAgentId,
  type AvalonChatId,
  type AvalonChatMembersResult,
  type AvalonMessage,
  type AvalonPresence,
  type AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonLeadsListResult } from "@t3tools/contracts/avalonLead";
import type { AvalonPeopleProfilesResult } from "@t3tools/contracts/avalonPeople";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type { M } from "gt-i18n";

import { avalonRetiredGroupLine } from "../avalonAgentRetire.ts";
import { avalonChatDirect } from "../avalonAskBlocks.ts";
import {
  avalonChatScreenState,
  avalonChatStatusLine,
  avalonUnreadToMark,
  type AvalonChatScreenState,
  type AvalonFeedViewer,
} from "../avalonChatFeed.ts";
import { avalonChatInbox, avalonChatQuiet } from "../avalonChatQuiet.ts";
import { avalonChatReads, avalonChatScreen } from "../avalonChatScreen.ts";
import {
  avalonAgentFaceState,
  avalonFaceTurn,
  avalonLastTurnFailed,
  avalonLiveFaces,
  type AvalonFaceState,
  type AvalonFaceTurn,
} from "../avalonFaces.ts";
import { avalonMemberNames, avalonMentionTargets } from "../avalonGroups.ts";
import type { AvalonRouteHost } from "../avalonHost.ts";
import type { AvalonChatState, AvalonInboxState } from "../avalonInboxModel.ts";
import { AVALON_NOTICES_ONLY_LINE, avalonChatReadOnlyLine } from "../avalonLeadPresentation.ts";
import { avalonMayStopAgent, avalonWorkingLines } from "../avalonLive.ts";
import { avalonMentionNames } from "../avalonMentions.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import { avalonAgentAvatar } from "../avalonScreenState.ts";
import { avalonStopNotice } from "../avalonStop.ts";
import { avalonStopRefusal, type AvalonStopRefused } from "../avalonStopDialog.ts";
import type { AvalonSynced } from "../avalonStreams.ts";
import { AVALON_TASK_DISCUSS_COPY, avalonTaskChatReadOnly } from "../avalonTaskDiscuss.ts";
import { avalonWaitingChat } from "../avalonWaiting.ts";
import { useAvalonLabelHold } from "./avalonFaceHooks.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";
import { makeAvalonStopHooks } from "./avalonStopHooks.ts";

type ChatResult = AsyncResult.AsyncResult<AvalonSynced<AvalonChatState>, unknown> | null;
type InboxResult = AsyncResult.AsyncResult<AvalonSynced<AvalonInboxState>, unknown> | null;
type LeadsResult = AsyncResult.AsyncResult<AvalonLeadsListResult, unknown> | null;
type GroupResult = AsyncResult.AsyncResult<AvalonChatMembersResult, unknown> | null;
type ProfilesResult = AsyncResult.AsyncResult<AvalonPeopleProfilesResult, unknown> | null;

const noChat = Atom.make<ChatResult>(null);
const noInbox = Atom.make<InboxResult>(null);
const noLeads = Atom.make<LeadsResult>(null);
const noGroup = Atom.make<GroupResult>(null);
const noProfiles = Atom.make<ProfilesResult>(null);
const NO_PRESENCE: ReadonlyArray<AvalonPresence> = [];
const NO_RETIRED: ReadonlySet<string> = new Set();
const noStop = () => false;

/** The chat's stream as the screen reads it: a platform keeps a task-only change off the feed. */
export interface AvalonChatFeedRead {
  readonly result: ChatResult;
  /** The stream's task was dropped; null before the stream says. */
  readonly taskDropped: boolean | null;
}

export interface AvalonChatSessionInput {
  /** The route's host, not the saved one: every Avalon host uses the same org id. */
  readonly host: AvalonRouteHost;
  readonly routeEnvironmentId: EnvironmentId;
  readonly orgId: string;
  readonly chatId: AvalonChatId | null;
  readonly viewer: AvalonFeedViewer;
  /** The host has said who the viewer is, so an untitled direct chat's name can be read. */
  readonly namesKnown: boolean;
  /** A minute clock (`useNowMinuteMs` on web). */
  readonly nowMs: number;
  readonly ownerLevel: boolean;
  readonly resolve: M;
  readonly locale: string;
  /**
   * Reads the quiet feed atom without its task's churn: web's `avalonChatWithoutTask` and
   * `avalonChatTaskDropped` atoms, the phone's `useAvalonChatTaskApart`. Called once per render.
   */
  readonly useFeed: (
    feed: Atom.Atom<ChatResult>,
    chat: Atom.Atom<ChatResult>,
  ) => AvalonChatFeedRead;
}

/** What a direct chat's header face shows: the app draws it with its own face component. */
export interface AvalonChatHeaderFace {
  readonly state: AvalonFaceState;
  readonly landing: {
    readonly turn: AvalonFaceTurn | null;
    readonly messages: ReadonlyArray<AvalonMessage>;
  };
  readonly live: boolean;
  readonly quietSince: string | null;
}

/** A Stop's answer from the host: sent, not sent, or the host's word that this person may not. */
export type AvalonChatStopLead = (
  wakeupId: string,
  again: boolean,
) => Promise<boolean | AvalonStopRefused>;
export type AvalonChatStopAll = () => Promise<
  "stopped" | "nothing" | "unanswered" | AvalonStopRefused
>;

/**
 * One open chat's reads and what its screen offers, for web's `AvalonChatView` and the phone's
 * `AvalonChatScreen` alike: the chat, its inbox row, its leads or group, who may stop what, and the
 * lines over its composer. Drawing, scrolling and navigation stay the app's.
 */
export function makeAvalonChatSessionHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const { avalonClient, registry } = app;
  const { useAvalonStopLine } = makeAvalonStopHooks(app);

  function useAvalonChatSession(input: AvalonChatSessionInput) {
    const { host, chatId, viewer, resolve } = input;
    const environmentId = host._tag === "host" ? host.environmentId : null;
    const chatAtom: Atom.Atom<ChatResult> =
      environmentId === null || chatId === null
        ? noChat
        : avalonClient.chat({ environmentId, input: { chatId } });
    const inboxAtom: Atom.Atom<InboxResult> =
      environmentId === null ? noInbox : avalonClient.inbox({ environmentId, input: {} });
    // Typing, read marks and a streaming draft's text stay off the feed; their rows read them.
    const quiet = avalonChatQuiet(chatAtom);
    const feed = input.useFeed(quiet.feed, chatAtom);
    const inboxSlice = useAtomValue(avalonChatInbox(inboxAtom, chatId));
    const route = input.routeEnvironmentId;
    const canInterrupt = useAtomValue(avalonClient.leadInterrupt.permissionAtom(route));
    const canStopAll = useAtomValue(avalonClient.chatStopAll.permissionAtom(route));
    const canRestore = useAtomValue(avalonClient.leadRestore.permissionAtom(route));
    const state: AvalonChatScreenState =
      chatId === null
        ? { _tag: "gone", reason: "not_found" }
        : avalonChatScreenState(host, feed.result);

    const chats = !inboxSlice.loaded
      ? null
      : inboxSlice.summary === undefined
        ? []
        : [inboxSlice.summary];
    const reads = avalonChatReads({ chatId, chats, canRestore });
    const leadsResult = useAtomValue(
      environmentId === null || reads.orgId === null || reads.leads === null
        ? noLeads
        : reads.leads === "agents"
          ? avalonClient.agents({ environmentId, orgId: reads.orgId })
          : avalonClient.leads({ environmentId, input: { orgId: reads.orgId } }),
    );
    // A group's row carries only the viewer's own member; who else is in it is read by name.
    const groupResult = useAtomValue(
      environmentId === null || chatId === null || !reads.group
        ? noGroup
        : avalonClient.chatMembers({ environmentId, input: { chatId } }),
    );
    // What was last read stays up while a change is read again.
    const group = groupResult === null ? null : Option.getOrNull(AsyncResult.value(groupResult));
    const leads = leadsResult?._tag === "Success" ? leadsResult.value : null;
    const screen = avalonChatScreen({
      chatId,
      viewer,
      chats,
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
        : avalonClient.profiles({ environmentId, input: { orgId: summary.orgId } }),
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
      ? avalonMentionTargets(members, { viewerPersonId: viewer.personId, retiredAgents, handles })
      : [];
    const mentionNames = isGroup ? avalonMentionNames(members, { retiredAgents, handles }) : [];

    // A chat between people goes on while agents are stopped.
    const stopLine = useAvalonStopLine(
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
    const held = useAvalonLabelHold(presence);
    const headerRow = avalonWorkingLines(presence, input.nowMs, noStop, held).find(
      (row) => avatar !== null && avalonAgentAvatar(row.presence.agentId).seed === avatar.seed,
    );
    const headerFace: AvalonChatHeaderFace | null =
      avatar?.kind !== "agent" || isGroup || messages === null
        ? null
        : {
            state: avalonAgentFaceState(headerRow, avalonLastTurnFailed(messages)),
            landing: { turn: headerRow === undefined ? null : avalonFaceTurn(headerRow), messages },
            live: avalonLiveFaces({ direct: true, lines: [] }).header,
            quietSince: messages.at(-1)?.createdAt ?? null,
          };

    const taskHeld = summary?.task;
    const isTaskChat = taskHeld !== undefined || ready?.chat.value.task !== undefined;
    const dropped = feed.taskDropped ?? avalonTaskChatReadOnly(taskHeld);
    const pausedLead =
      lead !== null && lead.paused !== undefined && lead.retired === undefined ? lead : null;
    const readOnly = dropped
      ? resolve(AVALON_TASK_DISCUSS_COPY.dropped)
      : !screen.readOnly
        ? null
        : screen.noticesOnly
          ? AVALON_NOTICES_ONLY_LINE
          : avalonChatReadOnlyLine(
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

    const mayStop = avalonMayStopAgent({
      canInterrupt,
      direct: summary?.kind === "direct",
      ownedAgentId: screen.ownedAgentId,
      retired: screen.retired !== null,
      ownerLevel: input.ownerLevel,
      personId: viewer.personId,
      groupAllows: isGroup ? group?.canStopAgents : undefined,
    });
    const stopLead: AvalonChatStopLead | null =
      ready === null || summary === undefined
        ? null
        : (wakeupId, again) =>
            runAvalonCommand(
              registry,
              avalonClient[again ? "leadInterruptAgain" : "leadInterrupt"],
              {
                environmentId: ready.environmentId,
                input: { orgId: summary.orgId, wakeupId: wakeupId as AvalonWakeupId },
              },
            ).then((result) => avalonStopRefusal(result) ?? result._tag === "Success");
    const stopAll: AvalonChatStopAll | null =
      ready === null || summary === undefined || chatId === null || !canStopAll
        ? null
        : () =>
            runAvalonCommand(registry, avalonClient.chatStopAll, {
              environmentId: ready.environmentId,
              input: { chatId },
            }).then((result) =>
              result._tag !== "Success"
                ? (avalonStopRefusal(result) ?? "unanswered")
                : result.value.interrupted + result.value.cancelled > 0
                  ? "stopped"
                  : "nothing",
            );
    const markRead =
      ready === null || chatId === null
        ? null
        : (seq: number) =>
            runAvalonCommand(registry, avalonClient.markRead, {
              environmentId: ready.environmentId,
              input: { chatId, seq },
            }).then((result) => result._tag === "Success");
    const retry = () => {
      if (environmentId === null) return;
      if (state._tag === "error" && state.retry === "orgs")
        registry.refresh(avalonClient.orgs({ environmentId, input: {} }));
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
      memberNames: isGroup ? avalonMemberNames(members) : null,
      presence,
      held,
      headerFace,
      /** The header's line under the title: open tasks, paused, or nothing. */
      tasks: ready === null ? null : avalonChatStatusLine(ready.chat.value.widgets),
      isTaskChat,
      taskHeld,
      unread: avalonUnreadToMark(summary),
      direct: avalonChatDirect(summary),
      waitingChat: avalonWaitingChat(summary),
      orgKey: summary?.orgId ?? AvalonOrgId.make(input.orgId),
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
              agentId: pausedLead.agentId as AvalonAgentId,
              name: pausedLead.name,
            },
      groupNotice: avalonStopNotice(
        stopLine,
        screen.silentAnswerer === null
          ? null
          : avalonRetiredGroupLine(screen.silentAnswerer, canRestore),
      ),
    };
  }

  return { useAvalonChatSession };
}

export type AvalonChatSession = ReturnType<
  ReturnType<typeof makeAvalonChatSessionHooks>["useAvalonChatSession"]
>;
