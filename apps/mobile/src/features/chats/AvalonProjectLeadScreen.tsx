import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_PROJECT_LEAD,
  avalonProjectLeadChoices,
  avalonProjectPageView,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import { avalonPeoplePickerChoices } from "@t3tools/client-runtime/avalon/avalonWorkList";
import {
  avalonWorkSend,
  type AvalonWorkFormProblem,
} from "@t3tools/client-runtime/avalon/avalonWorkForms";
import {
  EnvironmentId,
  AvalonOrgId,
  AvalonRecordKey,
  type AvalonPersonId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { View } from "react-native";

import { EmptyState } from "../../components/ui/EmptyState";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { useNowMinuteMs } from "../../lib/clock";
import { useAtomCommand } from "../../state/use-atom-command";
import { AvalonMissingLink, AvalonWorkProblemNotice } from "./components/AvalonWorkPieces";
import { AvalonPeoplePicker } from "./components/AvalonPeoplePicker";
import { useAvalonIsOwnerLevel } from "./state/avalonChatOnly";
import { avalonClient } from "./state/avalonClient";
import { avalonHostConnected } from "./state/useAvalonHost";
import {
  useAvalonProjectPage,
  useAvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";

export type AvalonProjectLeadParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly project: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeKey = Schema.decodeUnknownOption(AvalonRecordKey);

/** The owner picks who leads a project; the host applies it on the lead's next request. */
export function AvalonProjectLeadScreen({ route }: StaticScreenProps<AvalonProjectLeadParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const key = Option.getOrNull(decodeKey(route.params.project));
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={AVALON_PROJECT_LEAD.title} onClose={() => navigation.goBack()} />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {environmentId === null || orgId === null || key === null ? (
            <AvalonMissingLink
              title="This link doesn't name a project"
              kind="project"
              environmentId={environmentId}
              orgId={orgId}
            />
          ) : (
            <AvalonProjectLeadChoices
              environmentId={environmentId}
              orgId={orgId}
              projectKey={key}
            />
          )}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

function AvalonProjectLeadChoices(
  props: AvalonWorkTarget & { readonly projectKey: AvalonRecordKey },
) {
  const navigation = useNavigation();
  const { environmentId, orgId } = props;
  const target = { environmentId, orgId };
  const ownerLevel = useAvalonIsOwnerLevel(environmentId);
  const { state, refresh } = useAvalonProjectPage(target, props.projectKey);
  const directory = useAvalonWorkDirectory(target, true);
  const update = useAtomCommand(avalonClient.workProjectUpdate, { reportFailure: false });
  const now = new Date(useNowMinuteMs());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<AvalonWorkFormProblem | null>(null);
  const [picked, setPicked] = useState<AvalonPersonId | null>(null);
  if (!ownerLevel)
    return (
      <EmptyState
        variant="plain"
        title="You can't change the project lead"
        detail="Only an owner can do that."
      />
    );
  if (state._tag !== "ready") {
    return state._tag === "loading" ? (
      <View className="items-center py-12">
        <AppActivityIndicator />
      </View>
    ) : (
      <AvalonLoadFailed
        title="Couldn't load this project"
        cause={state._tag === "failed" ? state.cause : null}
        onRetry={refresh}
      />
    );
  }
  const view = avalonProjectPageView(state.value, directory.names, now);
  const choose = async (personId: AvalonPersonId) => {
    if (busy || personId === view.lead.personId) return;
    setBusy(true);
    setProblem(null);
    const outcome = await avalonWorkSend({
      online: () => avalonHostConnected(environmentId),
      send: () =>
        update({
          environmentId,
          input: { orgId, key: view.key, rev: view.rev, owner: { _tag: "person", personId } },
        }),
      noun: "project",
      name: view.name,
      own: view.key,
    });
    setBusy(false);
    if (outcome.ok) {
      refresh();
      navigation.goBack();
    } else setProblem(outcome.problem);
  };
  return (
    <>
      {problem === null ? null : (
        <AvalonWorkProblemNotice problem={problem} onDismiss={() => setProblem(null)} />
      )}
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {AVALON_PROJECT_LEAD.detail}
      </Text>
      <AvalonPeoplePicker
        choices={avalonPeoplePickerChoices(
          avalonProjectLeadChoices(directory.people).map((choice) => ({
            who: { _tag: "person", personId: choice.personId },
            name: choice.name,
          })),
          view.lead.personId === null ? null : { _tag: "person", personId: view.lead.personId },
        )}
        me={directory.names.me}
        agentLine={null}
        currentLine={AVALON_PROJECT_LEAD.leads}
        picked={[`person:${picked ?? view.lead.personId ?? ""}`]}
        disabled={busy}
        onPress={(row) => {
          if (row.principal._tag === "person") setPicked(row.principal.personId);
        }}
      />
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {AVALON_PROJECT_LEAD.pick}
      </Text>
      <Button
        tone="primary"
        label={AVALON_PROJECT_LEAD.save}
        loading={busy}
        disabled={busy || picked === null || picked === view.lead.personId}
        onPress={() => {
          if (picked !== null) void choose(picked);
        }}
      />
    </>
  );
}
