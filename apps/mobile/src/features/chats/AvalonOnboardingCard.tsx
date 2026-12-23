import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { CommonActions, useNavigation } from "@react-navigation/native";
import { avalonReachableMainAgent } from "@t3tools/client-runtime/avalon/avalonAskRecord";
import { avalonLeadAccounts } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import {
  AVALON_ONBOARDING_COPY,
  avalonChiefChatted,
  avalonHasActiveConnection,
  avalonOnboardingDismissKey,
  avalonOwnerSetupChecklist,
  avalonTeammateWelcomeActions,
  type AvalonSetupStepAction,
} from "@t3tools/client-runtime/avalon/avalonOnboarding";
import { avalonDirectory } from "@t3tools/client-runtime/avalon/avalonScreenState";
import {
  AuthProvidersManageScope,
  sessionGrantsScope,
  type EnvironmentId,
  type AvalonOrgId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { appAtomRegistry } from "../../state/atom-registry";
import { useEnvironmentServerConfig } from "../../state/entities";
import { environmentSession } from "../../state/session";
import { avalonGuideTeamRoute } from "./avalonGuideRoutes";
import { useAvalonOwnerLevel } from "./state/avalonChatOnly";
import { avalonClient } from "./state/avalonClient";
import { avalonHomeTabAtom } from "./state/avalonHomeTab";
import { avalonJoinedNameAtom } from "./state/avalonJoin";
import {
  dismissAvalonOnboardingAtom,
  avalonOnboardingDismissedAtom,
} from "./state/avalonOnboardingDismissed";
import { useAvalonInbox } from "./state/useAvalonInbox";
import { useAvalonOpenAgentChat, useAvalonOpenChat } from "./state/useAvalonOpenChat";
import { useAvalonProfiles } from "./state/useAvalonProfiles";

const noCompanyAtom = Atom.make(AsyncResult.initial());
const noInvitesAtom = Atom.make(AsyncResult.initial());
const noConnectionsAtom = Atom.make(AsyncResult.initial());
const noGithubAtom = Atom.make(AsyncResult.initial());

/**
 * Live Owner Setup Checklist shared between the Chats screen card and the Guides screen. Chats
 * waits for every read and leaves out a finished one, so it never flashes up; Guides always shows it.
 */
export function AvalonOwnerSetupChecklist(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly inGuides?: boolean;
  readonly onDismiss?: () => void;
}) {
  const { environmentId, orgId, inGuides = false } = props;
  const navigation = useNavigation();
  const m = useMessages();
  const openAgentChat = useAvalonOpenAgentChat();
  const [collapsed, setCollapsed] = useState(false);

  const session = useAtomValue(environmentSession.sessionStateValueAtom(environmentId));
  const canManageProviders =
    session !== null && sessionGrantsScope(session, AuthProvidersManageScope);
  const config = useEnvironmentServerConfig(environmentId);
  const accounts = avalonLeadAccounts(
    config?.providers ?? null,
    config?.settings.avalonNonClaudeAgents === true,
  );

  const canReadCompany = useAtomValue(avalonClient.companyRead.permissionAtom(environmentId));
  const companyResult = useAtomValue(
    canReadCompany
      ? avalonClient.companyProfile({ environmentId, input: { orgId } })
      : noCompanyAtom,
  );
  const company = Option.getOrNull(AsyncResult.value(companyResult));

  const leadsResult = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  const leads = Option.getOrNull(AsyncResult.value(leadsResult));
  const chiefAgentId = avalonReachableMainAgent(leads)?.agentId ?? null;
  const canAddLead = useAtomValue(avalonClient.leadCreate.permissionAtom(environmentId));

  const inbox = useAvalonInbox();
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

  const companyName = company !== null ? (company.tradeName ?? company.legalName ?? "").trim() : "";
  const checklist = avalonOwnerSetupChecklist({
    companyReady: company !== null && companyName !== "" && company.country !== null,
    aiSignedIn: accounts.signedIn.size > 0,
    aiChecking: canManageProviders && accounts.checking,
    chiefChatted,
    teammateInvited: (profiles?.profiles.length ?? 0) > 1 || (invites?.invites.length ?? 0) > 0,
    connectionAdded,
    // Until the agents are read, nothing says there is no Chief of staff to create.
    hasChief: chiefAgentId !== null || leads === null,
    canManageProviders,
  });
  const loading =
    session === null ||
    // The host refuses a chat-only session its config, so there it never arrives.
    (canManageProviders && config === null) ||
    inbox.state._tag === "loading" ||
    AsyncResult.isInitial(leadsResult) ||
    (profiles === null && !profilesFailed) ||
    (canReadCompany && AsyncResult.isInitial(companyResult)) ||
    (canInvite && AsyncResult.isInitial(invitesResult)) ||
    (canManageConnections && AsyncResult.isInitial(connectionsResult)) ||
    // GitHub holds the card back only when its answer alone could finish the list.
    (canManageConnections &&
      AsyncResult.isInitial(githubResult) &&
      !connectionAdded &&
      checklist.completed === checklist.total - 1);
  if (!inGuides && (loading || checklist.allDone)) return null;

  const target = { environmentId, orgId };

  const handleAction = (action: AvalonSetupStepAction) => {
    switch (action) {
      case "settings:company":
        navigation.navigate("AvalonCompany", target);
        return;
      case "settings:providers":
        navigation.navigate("SettingsProviderAccounts");
        return;
      case "settings:team":
        navigation.navigate("AvalonTeam", target);
        return;
      // The step counts connections, mailboxes and GitHub, so it opens the list that holds them.
      case "settings:connections": {
        const screen = avalonGuideTeamRoute(action, canManageConnections);
        if (screen !== null) navigation.navigate(screen, target);
        return;
      }
      case "open:chief": {
        if (chiefAgentId === null) {
          if (leads !== null && canAddLead)
            navigation.navigate("AvalonLeadForm", { ...target, suggest: "chief" });
          else navigation.navigate("AvalonAgents", target);
          return;
        }
        void openAgentChat(
          environmentId,
          orgId,
          chiefAgentId,
          chiefChatted ? undefined : m(AVALON_ONBOARDING_COPY.chiefWalkthroughPrompt),
        ).then((problem) => {
          if (problem !== null) Dialog.alert(problem);
        });
      }
    }
  };

  return (
    <View
      className={`overflow-hidden rounded-2xl border border-border-subtle bg-grouped-card ${
        inGuides ? "" : "mx-4 my-2"
      }`}
    >
      <View className="flex-row items-center gap-2 px-4 py-3">
        <Pressable
          accessibilityRole="button"
          onPress={() => setCollapsed((prev) => !prev)}
          className="flex-1 flex-row items-center gap-2"
        >
          <SymbolView
            name={collapsed ? "chevron.right" : "chevron.down"}
            size={14}
            tintColorClassName="accent-icon-muted"
          />
          <View className="flex-1">
            <View className="flex-row items-center gap-2">
              <Text textRole="body" className="font-t3-semibold text-foreground">
                {m(AVALON_ONBOARDING_COPY.ownerTitle)}
              </Text>
              <View className="rounded-full bg-subtle px-2 py-0.5">
                <Text textRole="caption" className="font-t3-medium text-foreground-muted">
                  {AVALON_ONBOARDING_COPY.progress(checklist.completed, checklist.total)}
                </Text>
              </View>
            </View>
            {collapsed ? null : (
              <Text textRole="footnote" className="mt-0.5 text-foreground-muted">
                {m(
                  checklist.allDone
                    ? AVALON_ONBOARDING_COPY.ownerAllDone
                    : AVALON_ONBOARDING_COPY.ownerSubtitle,
                )}
              </Text>
            )}
          </View>
        </Pressable>
        {!inGuides && props.onDismiss !== undefined ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={m(AVALON_ONBOARDING_COPY.hideFromHome)}
            hitSlop={8}
            onPress={props.onDismiss}
            className="p-1 active:opacity-60"
          >
            <SymbolView name="xmark" size={14} tintColorClassName="accent-icon-muted" />
          </Pressable>
        ) : null}
      </View>

      {collapsed ? null : (
        <View className="border-t border-border-subtle">
          {checklist.steps.map((step, index) => (
            <Pressable
              key={step.id}
              accessibilityRole="button"
              disabled={step.done && !step.resumable}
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
                  className={
                    step.done
                      ? "text-foreground-muted line-through"
                      : "font-t3-medium text-foreground"
                  }
                >
                  {m(step.title)}
                </Text>
                <Text textRole="caption" className="text-foreground-muted">
                  {m(step.detail)}
                </Text>
                {step.note === undefined ? null : (
                  <Text textRole="caption" className="mt-0.5 text-warning-foreground">
                    {m(step.note)}
                  </Text>
                )}
              </View>
              {step.done ? (
                <Text textRole="caption" className="font-t3-medium text-foreground-muted">
                  {step.resumable && step.resumeLabel !== undefined
                    ? m(step.resumeLabel)
                    : m(AVALON_ONBOARDING_COPY.stepDoneLabel)}
                </Text>
              ) : (
                <Text textRole="caption" className="font-t3-semibold text-primary-text">
                  {m(step.actionLabel)}
                </Text>
              )}
            </Pressable>
          ))}
          {!inGuides ? (
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                navigation.navigate("AvalonGuides", {
                  environmentId,
                  orgId,
                  topic: "getting-started",
                })
              }
              className="flex-row items-center justify-between border-t border-border-subtle px-4 py-2.5 active:bg-subtle-strong"
            >
              <Text textRole="footnote" className="font-t3-medium text-primary-text">
                {m(AVALON_ONBOARDING_COPY.openGuides)}
              </Text>
              <SymbolView name="chevron.right" size={13} tintColorClassName="accent-icon-muted" />
            </Pressable>
          ) : null}
        </View>
      )}
    </View>
  );
}

function AvalonTeammateWelcomeCard(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly onDismiss: () => void;
}) {
  const { environmentId, orgId } = props;
  const navigation = useNavigation();
  const m = useMessages();
  const openChat = useAvalonOpenChat();
  const openAgentChat = useAvalonOpenAgentChat();
  const canReadWork = useAtomValue(avalonClient.workRead.permissionAtom(environmentId));
  const leadsResult = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  const chiefAgent = avalonReachableMainAgent(Option.getOrNull(AsyncResult.value(leadsResult)));
  const actions = avalonTeammateWelcomeActions({
    hasTasks: canReadWork,
    hasChief: chiefAgent !== null,
  });

  const runAction = (id: "chief" | "tasks" | "notifications") => {
    if (id === "notifications") {
      navigation.dispatch(CommonActions.navigate({ name: "AvalonNotifications" }));
      return;
    }
    if (id === "tasks") {
      appAtomRegistry.set(avalonHomeTabAtom, { tab: "tasks" });
      return;
    }
    if (chiefAgent === null) return;
    if (chiefAgent.chatId !== null) {
      openChat(
        environmentId,
        orgId,
        chiefAgent.chatId,
        m(AVALON_ONBOARDING_COPY.chiefStarterPrompt),
      );
      return;
    }
    void openAgentChat(
      environmentId,
      orgId,
      chiefAgent.agentId,
      m(AVALON_ONBOARDING_COPY.chiefStarterPrompt),
    ).then((problem) => {
      if (problem !== null) Dialog.alert(problem);
    });
  };

  return (
    <View className="overflow-hidden rounded-2xl border border-border-subtle bg-grouped-card">
      <View className="flex-row items-start justify-between gap-2 px-4 py-3">
        <View className="flex-1">
          <Text textRole="body" className="font-t3-semibold text-foreground">
            {m(AVALON_ONBOARDING_COPY.teammateTitle)}
          </Text>
          <Text textRole="footnote" className="mt-0.5 text-foreground-muted">
            {m(AVALON_ONBOARDING_COPY.teammateSubtitle)}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={props.onDismiss}
          className="py-0.5 active:opacity-60"
        >
          <Text textRole="footnote" className="font-t3-semibold text-primary-text">
            {m(AVALON_ONBOARDING_COPY.teammateDismiss)}
          </Text>
        </Pressable>
      </View>
      <View className="border-t border-border-subtle">
        {actions.map((action, index) => (
          <Pressable
            key={action.id}
            accessibilityRole="button"
            onPress={() => runAction(action.id)}
            className={`flex-row items-center gap-3 px-4 py-2.5 ${
              index === 0 ? "" : "border-t border-border-subtle"
            } active:bg-subtle-strong`}
          >
            <SymbolView
              name={
                action.id === "chief"
                  ? "text.bubble"
                  : action.id === "tasks"
                    ? "checkmark.circle"
                    : "bell.badge"
              }
              size={17}
              tintColorClassName="accent-icon-muted"
            />
            <View className="flex-1">
              <Text textRole="body" className="font-t3-medium text-foreground">
                {m(action.title)}
              </Text>
              <Text textRole="caption" className="text-foreground-muted">
                {m(action.detail)}
              </Text>
            </View>
            <SymbolView name="chevron.right" size={13} tintColorClassName="accent-icon-muted" />
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** First-run card at the top of Mobile Chats: Owner live checklist or Teammate welcome. */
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
    <View className="px-4 pb-2 pt-2">
      <AvalonTeammateWelcomeCard
        environmentId={environmentId}
        orgId={orgId}
        onDismiss={handleDismiss}
      />
    </View>
  );
}
