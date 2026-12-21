import { useAtomValue } from "@effect/atom-react";
import { CommonActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  KIN_GUIDE_COPY,
  kinGuideTopicById,
  kinGuideTopicsForRole,
  type KinGuideActionTarget,
  type KinGuideTopicId,
} from "@t3tools/client-runtime/kin/kinGuides";
import {
  AuthProvidersManageScope,
  sessionGrantsScope,
  type EnvironmentId,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentSession } from "../../state/session";
import { KinScrollView } from "./components/KinScrollView";
import { KinGetHelp } from "./KinGetHelp";
import { KinOwnerSetupChecklist } from "./KinOnboardingCard";
import { useKinOwnerLevel } from "./state/kinChatOnly";
import { kinClient } from "./state/kinClient";
import { kinHomeTabAtom } from "./state/kinHomeTab";
import { useKinInbox } from "./state/useKinInbox";
import { useKinOpenAgentChat } from "./state/useKinOpenChat";

export type KinGuidesParams = {
  readonly topic?: KinGuideTopicId;
  readonly environmentId?: EnvironmentId;
  readonly orgId?: KinOrgId;
};

const noSessionAtom = Atom.make(null);
const noLeadsAtom = Atom.make(AsyncResult.initial());

/** Settings › Help & guides: six plain-language topics, live checklist, Chief prompts & Support. */
export function KinGuidesScreen({ route }: StaticScreenProps<KinGuidesParams | undefined>) {
  const navigation = useNavigation();
  const m = useMessages();
  const openAgentChat = useKinOpenAgentChat();
  const inbox = useKinInbox();

  const host = inbox.host._tag === "host" ? inbox.host : null;
  const probe = host !== null && host.probe._tag === "ready" ? host.probe : null;
  const environmentId = route.params?.environmentId ?? host?.environmentId ?? null;
  const orgId = route.params?.orgId ?? probe?.orgs.me[0]?.orgId ?? null;
  const target = environmentId !== null && orgId !== null ? { environmentId, orgId } : null;

  const session = useAtomValue(
    environmentId !== null
      ? environmentSession.sessionStateValueAtom(environmentId)
      : noSessionAtom,
  );
  const ownerLevel = useKinOwnerLevel(environmentId, session);
  const canManageProviders =
    session !== null && sessionGrantsScope(session, AuthProvidersManageScope);

  const [selectedId, setSelectedId] = useState<KinGuideTopicId>(
    () => kinGuideTopicById(route.params?.topic).id,
  );

  const topics = kinGuideTopicsForRole({ ownerLevel, computer: canManageProviders });
  const topic = topics.find((item) => item.id === selectedId) ?? topics[0]!;

  const leadsResult = useAtomValue(
    target !== null
      ? kinClient.leads({ environmentId: target.environmentId, input: { orgId: target.orgId } })
      : noLeadsAtom,
  );
  const leads = Option.getOrNull(AsyncResult.value(leadsResult));
  const chiefAgentId = leads?.teamAgentId ?? leads?.leads[0]?.agentId ?? null;

  const openAction = (actionTarget: KinGuideActionTarget) => {
    switch (actionTarget) {
      case "settings:notifications":
        navigation.dispatch(CommonActions.navigate({ name: "KinNotifications" }));
        return;
      case "settings:providers":
        navigation.navigate("SettingsProviderAccounts");
        return;
      case "place:tasks":
        appAtomRegistry.set(kinHomeTabAtom, { tab: "tasks" });
        navigation.dispatch(CommonActions.navigate({ name: "Home" }));
        return;
      case "place:money":
        appAtomRegistry.set(kinHomeTabAtom, { tab: "money" });
        navigation.dispatch(CommonActions.navigate({ name: "Home" }));
        return;
      case "place:clients":
        appAtomRegistry.set(kinHomeTabAtom, { tab: "clients" });
        navigation.dispatch(CommonActions.navigate({ name: "Home" }));
        return;
      default: {
        if (target === null) return;
        switch (actionTarget) {
          case "settings:company":
            navigation.navigate("KinCompany", target);
            return;
          case "settings:agents":
            navigation.navigate("KinAgents", target);
            return;
          case "settings:rules":
            navigation.navigate("KinRules", target);
            return;
          case "settings:check-ins":
            navigation.navigate("SettingsKin");
            return;
          case "settings:connections":
            navigation.navigate("KinMyMailbox", target);
            return;
          case "settings:sections":
            navigation.navigate("KinBarPlaces", target);
            return;
          case "settings:team":
            navigation.navigate("KinTeam", target);
            return;
        }
      }
    }
  };

  const askChief = (prompt: string) => {
    if (target === null || chiefAgentId === null) {
      Dialog.alert(m(KIN_GUIDE_COPY.chiefUnavailable));
      return;
    }
    void openAgentChat(target.environmentId, target.orgId, chiefAgentId, prompt).then((problem) => {
      if (problem !== null) Dialog.alert(problem);
    });
  };

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={m(KIN_GUIDE_COPY.helpAndGuides)} onBack={() => navigation.goBack()} />
      <ScreenContent surface="screen">
        <KinScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 16 }}
        >
          <Text textRole="footnote" className="px-1 text-foreground-muted">
            {m(KIN_GUIDE_COPY.subtitle)}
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
                    active ? "border-foreground bg-foreground" : "border-border-subtle bg-surface"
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

          {topic.id === "getting-started" && ownerLevel && target !== null ? (
            <KinOwnerSetupChecklist
              environmentId={target.environmentId}
              orgId={target.orgId}
              inGuides
            />
          ) : null}

          <View className="gap-3 rounded-2xl border border-border-subtle bg-surface p-4">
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

          {topic.prompts.length > 0 ? (
            <ListSection title={m(KIN_GUIDE_COPY.askChiefHeading)}>
              {topic.prompts.map((item, index) => (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  onPress={() => askChief(m(item.prompt))}
                  className={`flex-row items-center gap-3 px-4 py-3 ${
                    index === 0 ? "" : "border-t border-border-subtle"
                  } active:bg-surface-subtle`}
                >
                  <SymbolView name="text.bubble" size={16} tintColorClassName="accent-accent" />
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
            <KinGetHelp environmentId={environmentId} orgId={orgId} />
          ) : null}
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}
