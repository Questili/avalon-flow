import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { avalonReachableMainAgent } from "@t3tools/client-runtime/avalon/avalonAskRecord";
import {
  AVALON_ONBOARDING_COPY,
  avalonChiefChatted,
  avalonHasActiveConnection,
  avalonOnboardingDismissKey,
  avalonOwnerSetupChecklist,
  type AvalonSetupStepAction,
} from "@t3tools/client-runtime/avalon/avalonOnboarding";
import { avalonDirectory } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { type EnvironmentId, type AvalonOrgId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { environmentSession } from "../../state/session";
import { avalonGuideTeamRoute } from "./avalonGuideRoutes";
import { useAvalonOwnerLevel } from "./state/avalonChatOnly";
import { avalonClient } from "./state/avalonClient";
import { avalonJoinedNameAtom } from "./state/avalonJoin";
import {
  dismissAvalonOnboardingAtom,
  avalonOnboardingDismissedAtom,
} from "./state/avalonOnboardingDismissed";
import { useAvalonInboxOf } from "./state/useAvalonInbox";
import { useAvalonOpenAgentChat, useAvalonOpenChat } from "./state/useAvalonOpenChat";
import { useAvalonProfiles } from "./state/useAvalonProfiles";

const noInvitesAtom = Atom.make(AsyncResult.initial());
const noConnectionsAtom = Atom.make(AsyncResult.initial());
const noGithubAtom = Atom.make(AsyncResult.initial());

/**
 * Live Owner Setup Checklist shared between the Chats screen card and the Guides screen. It waits
 * for every read and leaves out a finished one, so it never flashes up.
 */
export function AvalonOwnerSetupChecklist(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly onDismiss?: () => void;
}) {
  const { environmentId, orgId } = props;
  const navigation = useNavigation();
  const m = useMessages();
  const openAgentChat = useAvalonOpenAgentChat();
  const leadsResult = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  const leads = Option.getOrNull(AsyncResult.value(leadsResult));
  const chiefAgentId = avalonReachableMainAgent(leads)?.agentId ?? null;

  const inbox = useAvalonInboxOf(environmentId);
  const inboxChats = inbox.state._tag === "ready" ? inbox.state.inbox.value.chats : [];
  const chiefChatted = avalonChiefChatted(inboxChats, {
    orgId,
    agentId: chiefAgentId,
    me: avalonDirectory(inbox.host).me,
  });

  const { held: profiles, failed: profilesFailed } = useAvalonProfiles(environmentId, orgId);
  const canInvite = useAtomValue(avalonClient.inviteCreate.permissionAtom(environmentId));
  const invitesResult = useAtomValue(
    canInvite ? avalonClient.invites({ environmentId, input: { orgId } }) : noInvitesAtom,
  );
  const invites = Option.getOrNull(AsyncResult.value(invitesResult));

  const canManageConnections = useAtomValue(
    avalonClient.connectionAdd.permissionAtom(environmentId),
  );
  const connectionsResult = useAtomValue(
    canManageConnections
      ? avalonClient.connections({ environmentId, input: { orgId } })
      : noConnectionsAtom,
  );
  const connections = Option.getOrNull(AsyncResult.value(connectionsResult));
  const githubResult = useAtomValue(
    canManageConnections ? avalonClient.github({ environmentId, input: { orgId } }) : noGithubAtom,
  );
  const connectionAdded = avalonHasActiveConnection(
    connections,
    Option.getOrNull(AsyncResult.value(githubResult)),
  );

  const checklist = avalonOwnerSetupChecklist({
    chiefChatted,
    teammateInvited: (profiles?.profiles.length ?? 0) > 1 || (invites?.invites.length ?? 0) > 0,
    connectionAdded,
  });
  const loading =
    inbox.state._tag === "loading" ||
    AsyncResult.isInitial(leadsResult) ||
    (profiles === null && !profilesFailed) ||
    (canInvite && AsyncResult.isInitial(invitesResult)) ||
    (canManageConnections && AsyncResult.isInitial(connectionsResult)) ||
    // GitHub holds the card back only when its answer alone could finish the list.
    (canManageConnections &&
      AsyncResult.isInitial(githubResult) &&
      !connectionAdded &&
      checklist.completed === checklist.total - 1);
  if (loading || checklist.allDone) return null;

  const target = { environmentId, orgId };

  const handleAction = (action: AvalonSetupStepAction) => {
    switch (action) {
      case "settings:team":
        navigation.navigate("AvalonInvite", target);
        return;
      // The step counts connections, mailboxes and GitHub, so it opens the list that holds them.
      case "settings:connections": {
        const screen = avalonGuideTeamRoute(action, canManageConnections);
        if (screen !== null) navigation.navigate(screen, target);
        return;
      }
      case "open:chief": {
        if (chiefAgentId === null) {
          navigation.navigate("AvalonAgents", target);
          return;
        }
        void openAgentChat(
          environmentId,
          orgId,
          chiefAgentId,
          m(AVALON_ONBOARDING_COPY.chiefWalkthroughPrompt),
        ).then((problem) => {
          if (problem !== null) Dialog.alert(problem);
        });
      }
    }
  };

  return (
    <View
      className={`overflow-hidden rounded-2xl border border-border-subtle bg-grouped-card ${
        props.onDismiss === undefined ? "" : "mx-4 my-2"
      }`}
    >
      <View className="flex-row items-center gap-2 px-4 py-3">
        <Text textRole="body" className="font-t3-semibold text-foreground">
          {m(AVALON_ONBOARDING_COPY.ownerTitle)}
        </Text>
        <View className="mr-auto rounded-full bg-subtle px-2 py-0.5">
          <Text textRole="caption" className="font-t3-medium text-foreground-muted">
            {AVALON_ONBOARDING_COPY.progress(checklist.completed, checklist.total)}
          </Text>
        </View>
        {props.onDismiss === undefined ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={m(AVALON_ONBOARDING_COPY.hideFromHome)}
            hitSlop={8}
            onPress={props.onDismiss}
            className="p-1 active:opacity-60"
          >
            <SymbolView name="xmark" size={14} tintColorClassName="accent-icon-muted" />
          </Pressable>
        )}
      </View>

      <View className="border-t border-border-subtle">
        {checklist.steps.map((step, index) => (
          <Pressable
            key={step.action}
            accessibilityRole="button"
            disabled={step.done}
            {...(step.done
              ? {
                  accessibilityLabel: `${m(step.title)}, ${m(AVALON_ONBOARDING_COPY.stepDoneLabel)}`,
                }
              : {})}
            onPress={() => handleAction(step.action)}
            className={`flex-row items-center gap-3 px-4 py-2.5 ${
              index === 0 ? "" : "border-t border-border-subtle"
            } active:bg-subtle-strong`}
          >
            <SymbolView
              name={step.done ? "checkmark.circle.fill" : "circle"}
              size={18}
              tintColorClassName={
                step.done ? "accent-adaptive-emerald-600-400" : "accent-icon-muted"
              }
            />
            <View className="flex-1">
              <Text
                textRole="body"
                className={step.done ? "text-foreground-muted" : "font-t3-medium text-foreground"}
              >
                {m(step.title)}
              </Text>
              {step.done ? null : (
                <Text textRole="caption" className="text-foreground-muted">
                  {m(step.detail)}
                </Text>
              )}
            </View>
            {step.done ? null : (
              <Text textRole="caption" className="font-t3-semibold text-primary-text">
                {m(step.actionLabel)}
              </Text>
            )}
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** A new teammate's one first step, gone once they have written to the Chief of staff. */
function AvalonTeammateFirstStep(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly onDismiss: () => void;
}) {
  const { environmentId, orgId } = props;
  const m = useMessages();
  const openChat = useAvalonOpenChat();
  const openAgentChat = useAvalonOpenAgentChat();
  const inbox = useAvalonInboxOf(environmentId);
  const leads = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  const chief = avalonReachableMainAgent(Option.getOrNull(AsyncResult.value(leads)));
  if (chief === null || inbox.state._tag !== "ready") return null;
  const chatted = avalonChiefChatted(inbox.state.inbox.value.chats, {
    orgId,
    agentId: chief.agentId,
    me: avalonDirectory(inbox.host).me,
  });
  if (chatted) return null;

  const open = () => {
    const prompt = m(AVALON_ONBOARDING_COPY.chiefStarterPrompt);
    if (chief.chatId !== null) return openChat(environmentId, orgId, chief.chatId, prompt);
    void openAgentChat(environmentId, orgId, chief.agentId, prompt).then((problem) => {
      if (problem !== null) Dialog.alert(problem);
    });
  };

  return (
    <View className="mx-4 my-2 flex-row items-center overflow-hidden rounded-2xl border border-border-subtle bg-grouped-card">
      <Pressable
        accessibilityRole="button"
        onPress={open}
        className="flex-1 flex-row items-center gap-3 px-4 py-2.5 active:bg-subtle-strong"
      >
        <SymbolView name="text.bubble" size={17} tintColorClassName="accent-icon-muted" />
        <View className="flex-1">
          <Text textRole="body" className="font-t3-medium text-foreground">
            {m(AVALON_ONBOARDING_COPY.teammateTitle)}
          </Text>
          <Text textRole="caption" className="text-foreground-muted">
            {m(AVALON_ONBOARDING_COPY.teammateDetail)}
          </Text>
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={m(AVALON_ONBOARDING_COPY.hideFromHome)}
        hitSlop={8}
        onPress={props.onDismiss}
        className="mr-3 p-1 active:opacity-60"
      >
        <SymbolView name="xmark" size={14} tintColorClassName="accent-icon-muted" />
      </Pressable>
    </View>
  );
}

/** First-run card at the top of Mobile Chats: Owner live checklist or a teammate's first step. */
export function AvalonOnboardingCard(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly personId: string;
}) {
  const { environmentId, orgId, personId } = props;
  const session = useAtomValue(environmentSession.sessionStateValueAtom(environmentId));
  const ownerLevel = useAvalonOwnerLevel(environmentId, session);
  const dismissed = useAtomValue(avalonOnboardingDismissedAtom);
  const dismiss = useAtomSet(dismissAvalonOnboardingAtom);
  const joinedHere = useAtomValue(avalonJoinedNameAtom) === environmentId;
  const [gone, setGone] = useState(false);

  const key = avalonOnboardingDismissKey(environmentId, orgId, personId);
  if (joinedHere || gone || !AsyncResult.isSuccess(dismissed) || dismissed.value.has(key)) {
    return null;
  }

  const handleDismiss = () => {
    setGone(true);
    dismiss(key);
  };

  return ownerLevel ? (
    <AvalonOwnerSetupChecklist
      environmentId={environmentId}
      orgId={orgId}
      onDismiss={handleDismiss}
    />
  ) : (
    <AvalonTeammateFirstStep
      environmentId={environmentId}
      orgId={orgId}
      onDismiss={handleDismiss}
    />
  );
}
