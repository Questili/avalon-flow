import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { KIN_AGENTS_COPY } from "@t3tools/client-runtime/kin/kinLeadPresentation";
import { kinFeedViewer } from "@t3tools/client-runtime/kin/kinChatFeed";
import {
  KIN_PEOPLE_CHAT,
  kinAgentChatProblem,
  kinNewChatList,
  kinPeopleChatProblem,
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
import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { KinScrollView } from "./components/KinScrollView";
import { appAtomRegistry } from "../../state/atom-registry";
import { KinLoadFailed } from "./components/KinLoadFailed";
import { KinAvatar } from "./components/KinAvatar";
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

/** New → Message someone: everyone else on the team, then the agents the viewer may message. */
export function KinPeoplePickScreen({ route }: StaticScreenProps<KinPeoplePickParams>) {
  const navigation = useNavigation();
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
  const list = held === null ? null : kinNewChatList(held.profiles, me, leads);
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
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={KIN_PEOPLE_CHAT.pickTitle} onClose={() => navigation.goBack()} />
      <ScreenContent surface="screen">
        <KinScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 16 }}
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
              {list.people.length === 0 ? null : (
                <RecipientSection title={KIN_PEOPLE_CHAT.people} note={KIN_PEOPLE_CHAT.pickDetail}>
                  {list.people.map((person) => (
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
                </RecipientSection>
              )}
              {leadsFailure !== null ? (
                <KinLoadFailed
                  title={KIN_AGENTS_COPY.loadFailedTitle}
                  cause={leadsFailure.cause}
                  onRetry={() => appAtomRegistry.refresh(leadsAtom)}
                  retrying={leadsFailure.waiting}
                  variant="sheet"
                />
              ) : leads === null ? (
                loading
              ) : list.agents.length === 0 ? null : (
                <RecipientSection title={KIN_PEOPLE_CHAT.agents} note={list.agentsNote}>
                  {list.agents.map((agent) => (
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
                </RecipientSection>
              )}
            </>
          )}
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}

function RecipientSection(props: {
  readonly title: string;
  readonly note: string | null;
  readonly children: ReactNode;
}) {
  return (
    <View className="gap-2">
      <Text accessibilityRole="header" textRole="footnote" className="px-2 font-t3-medium">
        {props.title}
      </Text>
      {props.note === null ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {props.note}
        </Text>
      )}
      <ListSection>{props.children}</ListSection>
    </View>
  );
}
