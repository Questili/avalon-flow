import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { KIN_AGENTS_COPY } from "@t3tools/client-runtime/kin/kinLeadPresentation";
import { kinFeedViewer } from "@t3tools/client-runtime/kin/kinChatFeed";
import {
  KIN_PEOPLE_CHAT,
  KIN_PEOPLE_PICKER_PAGE_SIZE,
  kinAgentChatProblem,
  kinDefaultPeoplePickerTab,
  kinFilterAgents,
  kinFilterPeople,
  kinNewChatList,
  kinPeopleChatProblem,
  type KinPeoplePickerTab,
} from "@t3tools/client-runtime/kin/kinPeopleChat";
import { kinPersonSeed } from "@t3tools/client-runtime/kin/kinProfiles";
import { kinAgentAvatar } from "@t3tools/client-runtime/kin/kinScreenState";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  EnvironmentId,
  KinOrgId,
  type KinAgentId,
  type KinLeadsListResult,
  type KinPersonId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Keyboard, type TextInputInstance, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SearchField } from "../../components/ui/SearchField";
import { KinScrollView } from "./components/KinScrollView";
import { appAtomRegistry } from "../../state/atom-registry";
import { KinLoadFailed } from "./components/KinLoadFailed";
import { KinAvatar } from "./components/KinAvatar";
import { KinSegmentedControl } from "./components/KinSegmentedControl";
import { kinClient } from "./state/kinClient";
import { useKinHostAt } from "./state/useKinHost";
import { useKinProfiles } from "./state/useKinProfiles";
import { runKinCommand } from "@t3tools/client-runtime/kin/kinRunCommand";

export type KinPeoplePickParams = {
  readonly environmentId: string;
  readonly orgId: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(KinOrgId);

/** Opens the viewer's chat with a teammate, made the first time; the problem when it can't. */
export function useOpenKinPeopleChat() {
  const navigation = useNavigation();
  return async (target: {
    readonly environmentId: EnvironmentId;
    readonly orgId: KinOrgId;
    readonly personId: KinPersonId;
  }) => {
    const result = await runKinCommand(appAtomRegistry, kinClient.chatWithPerson, {
      environmentId: target.environmentId,
      input: { orgId: target.orgId, personId: target.personId },
    });
    if (result._tag !== "Success") return kinPeopleChatProblem(squashAtomCommandFailure(result));
    navigation.goBack();
    navigation.navigate("KinChat", {
      environmentId: target.environmentId,
      orgId: target.orgId,
      chatId: result.value.chatId,
    });
    return null;
  };
}

/** Opens the viewer's chat with an agent, made the first time; the problem when it can't. */
function useOpenKinAgentChat() {
  const navigation = useNavigation();
  return async (target: {
    readonly environmentId: EnvironmentId;
    readonly orgId: KinOrgId;
    readonly agentId: KinAgentId;
  }) => {
    const result = await runKinCommand(appAtomRegistry, kinClient.chatWithAgent, {
      environmentId: target.environmentId,
      input: { orgId: target.orgId, agentId: target.agentId },
    });
    if (result._tag !== "Success") return kinAgentChatProblem(squashAtomCommandFailure(result));
    navigation.goBack();
    navigation.navigate("KinChat", {
      environmentId: target.environmentId,
      orgId: target.orgId,
      chatId: result.value.chatId,
    });
    return null;
  };
}

type LeadsResult = AsyncResult.AsyncResult<KinLeadsListResult, unknown> | null;
const noLeadsAtom: Atom.Atom<LeadsResult> = Atom.make<LeadsResult>(null);

/** New → Message someone: segmented People / Agents tabs with search and paged rendering. */
export function KinPeoplePickScreen({ route }: StaticScreenProps<KinPeoplePickParams>) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const searchRef = useRef<TextInputInstance>(null);
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const { held, failed } = useKinProfiles(environmentId, orgId);
  const host = useKinHostAt(environmentId ?? EnvironmentId.make("none"));
  const me = kinFeedViewer(
    host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null,
    orgId,
  ).personId;
  const leadsAtom =
    environmentId === null || orgId === null
      ? noLeadsAtom
      : kinClient.leads({ environmentId, input: { orgId } });
  const leadsResult = useAtomValue(leadsAtom);
  // A failed read never offers stale agent choices, but it doesn't block messaging people.
  const leadsFailure =
    leadsResult !== null && AsyncResult.isFailure(leadsResult) ? leadsResult : null;
  const leads =
    leadsResult === null || leadsFailure !== null
      ? null
      : Option.getOrNull(AsyncResult.value(leadsResult));
  const openPerson = useOpenKinPeopleChat();
  const openAgent = useOpenKinAgentChat();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [chosenTab, setChosenTab] = useState<KinPeoplePickerTab | null>(null);
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(KIN_PEOPLE_PICKER_PAGE_SIZE);
  const list = held === null ? null : kinNewChatList(held.profiles, me, leads);
  const defaultTab =
    list === null
      ? "people"
      : kinDefaultPeoplePickerTab(
          list.people.length,
          leadsFailure !== null ? 1 : list.agents.length,
        );
  const activeTab = chosenTab ?? defaultTab;
  const selectTab = (next: KinPeoplePickerTab) => {
    setChosenTab(next);
    setQuery("");
    setVisibleCount(KIN_PEOPLE_PICKER_PAGE_SIZE);
  };
  const pick = async (key: string, open: () => Promise<string | null>) => {
    setBusy(key);
    setProblem(null);
    const failure = await open();
    setBusy(null);
    setProblem(failure);
  };
  const loading = (
    <View className="items-center py-12">
      <AppActivityIndicator />
    </View>
  );
  const filteredPeople = list === null ? [] : kinFilterPeople(list.people, query);
  const filteredAgents = list === null ? [] : kinFilterAgents(list.agents, query);
  const shownPeople = filteredPeople.slice(0, visibleCount);
  const shownAgents = filteredAgents.slice(0, visibleCount);
  const searchPlaceholder =
    activeTab === "people" ? m(KIN_PEOPLE_CHAT.searchPeople) : m(KIN_PEOPLE_CHAT.searchAgents);

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={KIN_PEOPLE_CHAT.pickTitle} onClose={() => navigation.goBack()} />
      <ScreenContent surface="screen">
        <KinScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 14 }}
        >
          {problem === null ? null : <ErrorBanner message={problem} />}
          {list === null || environmentId === null || orgId === null ? (
            failed || environmentId === null || orgId === null ? (
              <EmptyState
                variant="plain"
                title="Couldn't load the team"
                detail={KIN_PEOPLE_CHAT.loadFailed}
              />
            ) : (
              loading
            )
          ) : leads !== null && list.people.length === 0 && list.agents.length === 0 ? (
            <EmptyState
              variant="plain"
              title={KIN_PEOPLE_CHAT.noOne}
              detail={KIN_PEOPLE_CHAT.noOneDetail}
            />
          ) : (
            <>
              <KinSegmentedControl
                role="tab"
                selected={activeTab}
                onSelect={selectTab}
                options={[
                  { value: "people", label: KIN_PEOPLE_CHAT.people },
                  { value: "agents", label: KIN_PEOPLE_CHAT.agents },
                ]}
              />
              <View className="flex-row">
                <SearchField
                  autoFocus={false}
                  inputRef={searchRef}
                  accessibilityLabel={searchPlaceholder}
                  clearAccessibilityLabel={gt`Clear search`}
                  placeholder={searchPlaceholder}
                  value={query}
                  onSubmit={Keyboard.dismiss}
                  onChangeText={(value) => {
                    setQuery(value);
                    setVisibleCount(KIN_PEOPLE_PICKER_PAGE_SIZE);
                  }}
                />
              </View>
              {activeTab === "people" ? (
                list.people.length === 0 ? (
                  <EmptyState
                    variant="plain"
                    title={KIN_PEOPLE_CHAT.noOne}
                    detail={KIN_PEOPLE_CHAT.noOneDetail}
                  />
                ) : shownPeople.length === 0 ? (
                  <EmptyState
                    variant="plain"
                    title={m(KIN_PEOPLE_CHAT.noMatch)}
                    detail={m(KIN_PEOPLE_CHAT.tryDifferentName)}
                  />
                ) : (
                  <View className="gap-3">
                    <Text textRole="footnote" className="px-2 text-foreground-muted">
                      {KIN_PEOPLE_CHAT.pickDetail}
                    </Text>
                    <ListSection>
                      {shownPeople.map((person) => (
                        <ListActionRow
                          key={person.personId}
                          label={person.displayName}
                          leading={
                            <KinAvatar
                              avatar={{ kind: "person", seed: kinPersonSeed(person.personId) }}
                              size="small"
                            />
                          }
                          loading={busy === `person:${person.personId}`}
                          disabled={busy !== null}
                          onPress={() =>
                            void pick(`person:${person.personId}`, () =>
                              openPerson({ environmentId, orgId, personId: person.personId }),
                            )
                          }
                        />
                      ))}
                    </ListSection>
                    {filteredPeople.length > shownPeople.length ? (
                      <Button
                        tone="secondary"
                        fullWidth
                        label={m(
                          KIN_PEOPLE_CHAT.showMore(filteredPeople.length - shownPeople.length),
                        )}
                        onPress={() =>
                          setVisibleCount((held) => held + KIN_PEOPLE_PICKER_PAGE_SIZE)
                        }
                      />
                    ) : null}
                  </View>
                )
              ) : leadsFailure !== null ? (
                <KinLoadFailed
                  title={KIN_AGENTS_COPY.loadFailedTitle}
                  cause={leadsFailure.cause}
                  onRetry={() => appAtomRegistry.refresh(leadsAtom)}
                  retrying={leadsFailure.waiting}
                  variant="sheet"
                />
              ) : leads === null ? (
                loading
              ) : list.agents.length === 0 ? (
                <EmptyState
                  variant="plain"
                  title={m(KIN_PEOPLE_CHAT.noAgents)}
                  detail={m(KIN_PEOPLE_CHAT.noAgentsDetail)}
                />
              ) : shownAgents.length === 0 ? (
                <EmptyState
                  variant="plain"
                  title={m(KIN_PEOPLE_CHAT.noMatch)}
                  detail={m(KIN_PEOPLE_CHAT.tryDifferentName)}
                />
              ) : (
                <View className="gap-3">
                  {list.agentsNote === null ? null : (
                    <Text textRole="footnote" className="px-2 text-foreground-muted">
                      {list.agentsNote}
                    </Text>
                  )}
                  <ListSection>
                    {shownAgents.map((agent) => (
                      <ListActionRow
                        key={agent.agentId}
                        label={agent.name}
                        {...(agent.intro === null ? {} : { description: agent.intro })}
                        accessibilityLabel={`${KIN_PEOPLE_CHAT.message} ${agent.name}`}
                        leading={<KinAvatar avatar={kinAgentAvatar(agent.agentId)} size="small" />}
                        loading={busy === `agent:${agent.agentId}`}
                        disabled={busy !== null}
                        onPress={() =>
                          void pick(`agent:${agent.agentId}`, () =>
                            openAgent({ environmentId, orgId, agentId: agent.agentId }),
                          )
                        }
                      />
                    ))}
                  </ListSection>
                  {filteredAgents.length > shownAgents.length ? (
                    <Button
                      tone="secondary"
                      fullWidth
                      label={m(
                        KIN_PEOPLE_CHAT.showMore(filteredAgents.length - shownAgents.length),
                      )}
                      onPress={() => setVisibleCount((held) => held + KIN_PEOPLE_PICKER_PAGE_SIZE)}
                    />
                  ) : null}
                </View>
              )}
            </>
          )}
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}
