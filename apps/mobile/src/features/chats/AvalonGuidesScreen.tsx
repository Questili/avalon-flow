import { useAtomValue } from "@effect/atom-react";
import { CommonActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { avalonReachableMainAgent } from "@t3tools/client-runtime/avalon/avalonAskRecord";
import {
  AVALON_GUIDE_COPY,
  avalonGuideTopicById,
  avalonGuideTopicsForRole,
  type AvalonGuideActionTarget,
  type AvalonGuideTopicId,
} from "@t3tools/client-runtime/avalon/avalonGuides";
import { AVALON_CONNECT_AI } from "@t3tools/client-runtime/avalon/avalonIntro";
import { avalonLeadNoModel } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { useAvalonAskOnceMade } from "@t3tools/client-runtime/avalon/react/avalonFirstAgentHooks";
import { AuthProvidersManageScope, sessionGrantsScope } from "@t3tools/contracts/auth";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { environmentSession } from "../../state/session";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { AvalonGetHelp } from "./AvalonGetHelp";
import { avalonGuideTeamRoute } from "./avalonGuideRoutes";
import { useAvalonOwnerLevel } from "./state/avalonChatOnly";
import { avalonClient } from "./state/avalonClient";
import { useAvalonFirstAgent } from "./state/useAvalonFirstAgent";
import { useAvalonInbox } from "./state/useAvalonInbox";
import { useAvalonOpenAgentChat } from "./state/useAvalonOpenChat";

export type AvalonGuidesParams = {
  readonly topic?: AvalonGuideTopicId;
  readonly environmentId?: EnvironmentId;
  readonly orgId?: AvalonOrgId;
};

const noSessionAtom = Atom.make(null);
const noLeadsAtom = Atom.make(AsyncResult.initial());

/** Settings › Help & guides: six plain-language topics, live checklist, Chief prompts & Support. */
export function AvalonGuidesScreen({ route }: StaticScreenProps<AvalonGuidesParams | undefined>) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const openAgentChat = useAvalonOpenAgentChat();
  const inbox = useAvalonInbox();

  const host = inbox.host._tag === "host" ? inbox.host : null;
  const probe = host !== null && host.probe._tag === "ready" ? host.probe : null;
  const environmentId = route.params?.environmentId ?? host?.environmentId ?? null;
  const orgId = route.params?.orgId ?? probe?.orgs.me[0]?.orgId ?? null;
  const target = environmentId !== null && orgId !== null ? { environmentId, orgId } : null;

  // Made here too: Chats makes it only while it is on screen.
  const first = useAvalonFirstAgent(target, true);
  const needsAi = first?._tag === "account";

  const session = useAtomValue(
    environmentId !== null
      ? environmentSession.sessionStateValueAtom(environmentId)
      : noSessionAtom,
  );
  const ownerLevel = useAvalonOwnerLevel(environmentId, session);
  const managesConnections = useAtomValue(avalonClient.connectionAdd.permissionAtom(environmentId));
  const canManageProviders =
    session !== null && sessionGrantsScope(session, AuthProvidersManageScope);

  const [selectedId, setSelectedId] = useState<AvalonGuideTopicId>(
    () => avalonGuideTopicById(route.params?.topic).id,
  );

  const topics = avalonGuideTopicsForRole({
    ownerLevel,
    computer: canManageProviders,
  });
  const topic = topics.find((item) => item.id === selectedId) ?? topics[0]!;

  const leadsResult = useAtomValue(
    target !== null
      ? avalonClient.leads({ environmentId: target.environmentId, input: { orgId: target.orgId } })
      : noLeadsAtom,
  );
  const chiefAgentId =
    avalonReachableMainAgent(Option.getOrNull(AsyncResult.value(leadsResult)))?.agentId ?? null;
  // Only an owner can add a missing Chief; anyone else sees prompts they can actually send.
  const offersPrompts = topic.prompts.length > 0 && (ownerLevel || chiefAgentId !== null);

  const openAction = (actionTarget: AvalonGuideActionTarget) => {
    switch (actionTarget) {
      case "settings:notifications":
        navigation.dispatch(CommonActions.navigate({ name: "AvalonNotifications" }));
        return;
      case "settings:providers":
        navigation.navigate("SettingsProviderAccounts");
        return;
      default: {
        const screen = avalonGuideTeamRoute(actionTarget, ownerLevel || managesConnections);
        if (target !== null && screen !== null) navigation.navigate(screen, target);
      }
    }
  };

  const askOnceMade = useAvalonAskOnceMade(
    chiefAgentId,
    first,
    (agentId, words) => {
      if (target === null) return;
      void openAgentChat(target.environmentId, target.orgId, agentId, words).then((problem) => {
        if (problem !== null) Dialog.alert(problem);
      });
    },
    (problem) => Dialog.alert(problem),
  );
  const askChief = (prompt: string) => {
    if (needsAi && canManageProviders) {
      Dialog.alert(
        m(AVALON_CONNECT_AI.action),
        m(AVALON_CONNECT_AI.detail),
        [
          { text: gt`Cancel`, style: "cancel" },
          {
            text: m(AVALON_CONNECT_AI.action),
            onPress: () => navigation.navigate("SettingsProviderAccounts"),
          },
        ],
        { cancelable: true },
      );
      return;
    }
    if (needsAi) {
      Dialog.alert(m(avalonLeadNoModel(false).detail));
      return;
    }
    if (target === null || (chiefAgentId === null && first === null)) {
      Dialog.alert(m(AVALON_GUIDE_COPY.chiefUnavailable));
      return;
    }
    askOnceMade(prompt);
  };

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={m(AVALON_GUIDE_COPY.helpAndGuides)} onBack={() => navigation.goBack()} />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 16 }}
        >
          <Text textRole="footnote" className="px-1 text-foreground-muted">
            {m(AVALON_GUIDE_COPY.subtitle)}
          </Text>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 8, paddingVertical: 2 }}
          >
            {topics.map((item) => {
              const active = item.id === topic.id;
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  onPress={() => setSelectedId(item.id)}
                  className={`rounded-full border px-3.5 py-1.5 ${
                    active
                      ? "border-foreground bg-foreground"
                      : "border-border-subtle bg-grouped-card"
                  }`}
                >
                  <Text
                    textRole="footnote"
                    className={
                      active
                        ? "font-t3-semibold text-screen"
                        : "font-t3-medium text-foreground-muted"
                    }
                  >
                    {m(item.title)}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View className="gap-3 rounded-2xl border border-border-subtle bg-grouped-card p-4">
            <View className="gap-1">
              <Text textRole="headline" className="font-t3-semibold text-foreground">
                {m(topic.title)}
              </Text>
              <Text textRole="footnote" className="text-foreground-muted">
                {m(topic.summary)}
              </Text>
            </View>
            <View className="gap-2 pt-1">
              {topic.bullets.map((bullet) => (
                <View key={bullet} className="flex-row items-start gap-2.5">
                  <Text textRole="body" className="text-foreground-muted">
                    •
                  </Text>
                  <Text textRole="body" className="flex-1 text-foreground">
                    {m(bullet)}
                  </Text>
                </View>
              ))}
            </View>
          </View>

          {topic.actions.length > 0 ? (
            <ListSection>
              {topic.actions.map((action, index) => (
                <View
                  key={action.target}
                  className={index === 0 ? undefined : "border-t border-border-subtle"}
                >
                  <ListActionRow
                    tone="accent"
                    icon="arrow.up.right"
                    label={m(action.label)}
                    onPress={() => openAction(action.target)}
                  />
                </View>
              ))}
            </ListSection>
          ) : null}

          {offersPrompts ? (
            <ListSection title={m(AVALON_GUIDE_COPY.askChiefHeading)}>
              {topic.prompts.map((item, index) => (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  onPress={() => askChief(m(item.prompt))}
                  className={`flex-row items-center gap-3 px-4 py-3 ${
                    index === 0 ? "" : "border-t border-border-subtle"
                  } active:bg-subtle-strong`}
                >
                  <SymbolView
                    name="text.bubble"
                    size={16}
                    tintColorClassName="accent-primary-text"
                  />
                  <Text textRole="body" className="flex-1 font-t3-medium text-foreground">
                    {m(item.label)}
                  </Text>
                  <SymbolView
                    name="arrow.up.right"
                    size={14}
                    tintColorClassName="accent-icon-muted"
                  />
                </Pressable>
              ))}
            </ListSection>
          ) : null}

          {topic.id === "support" ? (
            <AvalonGetHelp environmentId={environmentId} orgId={orgId} />
          ) : null}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}
