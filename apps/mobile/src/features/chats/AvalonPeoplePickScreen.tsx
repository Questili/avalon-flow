import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AVALON_AGENTS_COPY } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { avalonFeedViewer } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import {
  AVALON_PEOPLE_CHAT,
  AVALON_PEOPLE_PICKER_PAGE_SIZE,
  avalonAgentChatProblem,
  avalonDefaultPeoplePickerTab,
  avalonFilterAgents,
  avalonFilterPeople,
  avalonNewChatList,
  avalonPeopleChatProblem,
  type AvalonPeoplePickerTab,
} from "@t3tools/client-runtime/avalon/avalonPeopleChat";
import { avalonPersonSeed } from "@t3tools/client-runtime/avalon/avalonProfiles";
import { avalonAgentAvatar } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { AVALON_TEAM_ADD, AVALON_TEAM_ADD_COPY } from "@t3tools/client-runtime/avalon/avalonTeam";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  AvalonOrgId,
  type AvalonAgentId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonLeadsListResult } from "@t3tools/contracts/avalonLead";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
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
import { AvalonScrollView } from "./components/AvalonScrollView";
import { appAtomRegistry } from "../../state/atom-registry";
import { AvalonNeedsAiLine } from "./components/AvalonIntro";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonAvatar } from "./components/AvalonAvatar";
import { AvalonSegmentedControl } from "./components/AvalonSegmentedControl";
import { avalonClient } from "./state/avalonClient";
import { useAvalonHostAt } from "./state/useAvalonHost";
import { useAvalonProfiles } from "./state/useAvalonProfiles";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";

export type AvalonPeoplePickParams = {
  readonly environmentId: string;
  readonly orgId: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);

/** Opens the viewer's chat with a teammate, made the first time; the problem when it can't. */
export function useOpenAvalonPeopleChat() {
  const navigation = useNavigation();
  return async (target: {
    readonly environmentId: EnvironmentId;
    readonly orgId: AvalonOrgId;
    readonly personId: AvalonPersonId;
  }) => {
    const result = await runAvalonCommand(appAtomRegistry, avalonClient.chatWithPerson, {
      environmentId: target.environmentId,
      input: { orgId: target.orgId, personId: target.personId },
    });
    if (result._tag !== "Success") return avalonPeopleChatProblem(squashAtomCommandFailure(result));
    navigation.goBack();
    navigation.navigate("AvalonChat", {
      environmentId: target.environmentId,
      orgId: target.orgId,
      chatId: result.value.chatId,
    });
    return null;
  };
}

/** Opens the viewer's chat with an agent, made the first time; the problem when it can't. */
function useOpenAvalonAgentChat() {
  const navigation = useNavigation();
  return async (target: {
    readonly environmentId: EnvironmentId;
    readonly orgId: AvalonOrgId;
    readonly agentId: AvalonAgentId;
  }) => {
    const result = await runAvalonCommand(appAtomRegistry, avalonClient.chatWithAgent, {
      environmentId: target.environmentId,
      input: { orgId: target.orgId, agentId: target.agentId },
    });
    if (result._tag !== "Success") return avalonAgentChatProblem(squashAtomCommandFailure(result));
    navigation.goBack();
    navigation.navigate("AvalonChat", {
      environmentId: target.environmentId,
      orgId: target.orgId,
      chatId: result.value.chatId,
    });
    return null;
  };
}

type LeadsResult = AsyncResult.AsyncResult<AvalonLeadsListResult, unknown> | null;
const noLeadsAtom: Atom.Atom<LeadsResult> = Atom.make<LeadsResult>(null);

/** New → Message someone: segmented People / Agents tabs with search and paged rendering. */
export function AvalonPeoplePickScreen({ route }: StaticScreenProps<AvalonPeoplePickParams>) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const searchRef = useRef<TextInputInstance>(null);
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const { held, failed } = useAvalonProfiles(environmentId, orgId);
  const host = useAvalonHostAt(environmentId ?? EnvironmentId.make("none"));
  const me = avalonFeedViewer(
    host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null,
    orgId,
  ).personId;
  const leadsAtom =
    environmentId === null || orgId === null
      ? noLeadsAtom
      : avalonClient.leads({ environmentId, input: { orgId } });
  const leadsResult = useAtomValue(leadsAtom);
  // A failed read never offers stale agent choices, but it doesn't block messaging people.
  const leadsFailure =
    leadsResult !== null && AsyncResult.isFailure(leadsResult) ? leadsResult : null;
  const leads =
    leadsResult === null || leadsFailure !== null
      ? null
      : Option.getOrNull(AsyncResult.value(leadsResult));
  const canAddTeammate = useAtomValue(
    avalonClient.inviteCreate.permissionAtom(environmentId ?? EnvironmentId.make("none")),
  );
  const openPerson = useOpenAvalonPeopleChat();
  const openAgent = useOpenAvalonAgentChat();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [chosenTab, setChosenTab] = useState<AvalonPeoplePickerTab | null>(null);
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(AVALON_PEOPLE_PICKER_PAGE_SIZE);
  const list = held === null ? null : avalonNewChatList(held.profiles, me, leads);
  const defaultTab =
    list === null
      ? "people"
      : avalonDefaultPeoplePickerTab(
          list.people.length,
          leadsFailure !== null ? 1 : list.agents.length,
        );
  const activeTab = chosenTab ?? defaultTab;
  const selectTab = (next: AvalonPeoplePickerTab) => {
    setChosenTab(next);
    setQuery("");
    setVisibleCount(AVALON_PEOPLE_PICKER_PAGE_SIZE);
  };
  const pick = async (key: string, open: () => Promise<string | null>) => {
    setBusy(key);
    setProblem(null);
    const failure = await open();
    setBusy(null);
    setProblem(failure);
  };
  // Nobody to message: adding someone is the way on, for whoever may.
  const nobodyYet =
    canAddTeammate && environmentId !== null && orgId !== null
      ? {
          detail: AVALON_TEAM_ADD_COPY.detail,
          actionLabel: AVALON_TEAM_ADD,
          onAction: () => {
            navigation.goBack();
            navigation.navigate("AvalonInvite", { environmentId, orgId });
          },
        }
      : { detail: AVALON_PEOPLE_CHAT.noOneDetail };
  const loading = (
    <View className="items-center py-12">
      <AppActivityIndicator />
    </View>
  );
  const filteredPeople = list === null ? [] : avalonFilterPeople(list.people, query);
  const filteredAgents = list === null ? [] : avalonFilterAgents(list.agents, query);
  const shownPeople = filteredPeople.slice(0, visibleCount);
  const shownAgents = filteredAgents.slice(0, visibleCount);
  const searchPlaceholder =
    activeTab === "people"
      ? m(AVALON_PEOPLE_CHAT.searchPeople)
      : m(AVALON_PEOPLE_CHAT.searchAgents);

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={AVALON_PEOPLE_CHAT.pickTitle} onClose={() => navigation.goBack()} />
      <ScreenContent surface="screen">
        <AvalonScrollView
          automaticallyAdjustKeyboardInsets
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
                detail={AVALON_PEOPLE_CHAT.loadFailed}
              />
            ) : (
              loading
            )
          ) : leads !== null && list.people.length === 0 && list.agents.length === 0 ? (
            <>
              <EmptyState variant="plain" title={AVALON_PEOPLE_CHAT.noOne} {...nobodyYet} />
              <AvalonNeedsAiLine
                target={{ environmentId, orgId }}
                onLeave={() => navigation.goBack()}
              />
            </>
          ) : (
            <>
              <AvalonSegmentedControl
                role="tab"
                selected={activeTab}
                onSelect={selectTab}
                options={[
                  { value: "people", label: AVALON_PEOPLE_CHAT.people },
                  { value: "agents", label: AVALON_PEOPLE_CHAT.agents },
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
                    setVisibleCount(AVALON_PEOPLE_PICKER_PAGE_SIZE);
                  }}
                />
              </View>
              {activeTab === "people" ? (
                list.people.length === 0 ? (
                  <EmptyState variant="plain" title={AVALON_PEOPLE_CHAT.noOne} {...nobodyYet} />
                ) : shownPeople.length === 0 ? (
                  <EmptyState
                    variant="plain"
                    title={m(AVALON_PEOPLE_CHAT.noMatch)}
                    detail={m(AVALON_PEOPLE_CHAT.tryDifferentName)}
                  />
                ) : (
                  <View className="gap-3">
                    <Text textRole="footnote" className="px-2 text-foreground-muted">
                      {AVALON_PEOPLE_CHAT.pickDetail}
                    </Text>
                    <ListSection>
                      {shownPeople.map((person) => (
                        <ListActionRow
                          key={person.personId}
                          label={person.displayName}
                          leading={
                            <AvalonAvatar
                              avatar={{ kind: "person", seed: avalonPersonSeed(person.personId) }}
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
                          AVALON_PEOPLE_CHAT.showMore(filteredPeople.length - shownPeople.length),
                        )}
                        onPress={() =>
                          setVisibleCount((held) => held + AVALON_PEOPLE_PICKER_PAGE_SIZE)
                        }
                      />
                    ) : null}
                  </View>
                )
              ) : leadsFailure !== null ? (
                <AvalonLoadFailed
                  title={AVALON_AGENTS_COPY.loadFailedTitle}
                  cause={leadsFailure.cause}
                  onRetry={() => appAtomRegistry.refresh(leadsAtom)}
                  retrying={leadsFailure.waiting}
                  variant="sheet"
                />
              ) : leads === null ? (
                loading
              ) : list.agents.length === 0 ? (
                <AvalonNeedsAiLine
                  target={{ environmentId, orgId }}
                  onLeave={() => navigation.goBack()}
                  otherwise={
                    <EmptyState
                      variant="plain"
                      title={m(AVALON_PEOPLE_CHAT.noAgents)}
                      detail={m(AVALON_PEOPLE_CHAT.noAgentsDetail)}
                    />
                  }
                />
              ) : shownAgents.length === 0 ? (
                <EmptyState
                  variant="plain"
                  title={m(AVALON_PEOPLE_CHAT.noMatch)}
                  detail={m(AVALON_PEOPLE_CHAT.tryDifferentName)}
                />
              ) : (
                <View className="gap-3">
                  {list.agentsNote === null ? null : (
                    <Text textRole="footnote" className="px-2 text-foreground-muted">
                      {m(list.agentsNote)}
                    </Text>
                  )}
                  <ListSection>
                    {shownAgents.map((agent) => (
                      <ListActionRow
                        key={agent.agentId}
                        label={agent.name}
                        {...(agent.intro === null ? {} : { description: agent.intro })}
                        accessibilityLabel={`${AVALON_PEOPLE_CHAT.message} ${agent.name}`}
                        leading={
                          <AvalonAvatar avatar={avalonAgentAvatar(agent.agentId)} size="small" />
                        }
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
                        AVALON_PEOPLE_CHAT.showMore(filteredAgents.length - shownAgents.length),
                      )}
                      onPress={() =>
                        setVisibleCount((held) => held + AVALON_PEOPLE_PICKER_PAGE_SIZE)
                      }
                    />
                  ) : null}
                </View>
              )}
            </>
          )}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}
