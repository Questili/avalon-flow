import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  avalonWorkPrincipalKey,
  type AvalonWorkNames,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonPeoplePickerChoices } from "@t3tools/client-runtime/avalon/avalonWorkList";
import {
  AVALON_PROJECT_LEAD,
  AVALON_PROJECT_PEOPLE,
  AVALON_PROJECTS,
  avalonProjectPageView,
  avalonProjectPeopleChoices,
  avalonProjectPeopleFold,
  type AvalonProjectPageView,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import {
  avalonWorkSend,
  type AvalonWorkFormProblem,
} from "@t3tools/client-runtime/avalon/avalonWorkForms";
import {
  EnvironmentId,
  AvalonOrgId,
  AvalonRecordKey,
  type AvalonPerson,
  type AvalonWorkPrincipal,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { IconButton } from "../../components/ui/IconButton";
import { confirm } from "../../components/ui/Dialog";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { useNowMinuteMs } from "../../lib/clock";
import { useAtomCommand } from "../../state/use-atom-command";
import { AvalonAvatar } from "./components/AvalonAvatar";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonPeoplePicker } from "./components/AvalonPeoplePicker";
import { AvalonMissingLink, AvalonWorkProblemNotice } from "./components/AvalonWorkPieces";
import { avalonClient } from "./state/avalonClient";
import { avalonHostConnected } from "./state/useAvalonHost";
import {
  useAvalonProjectPage,
  useAvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";

export type AvalonProjectPeopleParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly project: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeKey = Schema.decodeUnknownOption(AvalonRecordKey);

/**
 * Who is on a project, as its page shows them; the owner, a co-owner and its lead put people and
 * agents on it and take them off (the host's `can.people`).
 */
export function AvalonProjectPeopleSection(
  props: AvalonWorkTarget & {
    readonly view: AvalonProjectPageView;
    /** How many show before "Show N more people". */
    readonly shown: number;
    /** Opens the lead picker from the lead's row; null for whoever can't change it. */
    readonly onChangeLead: (() => void) | null;
    readonly onAdd: () => void;
    readonly onChanged: () => void;
  },
) {
  const { environmentId, orgId, view } = props;
  const send = useAtomCommand(avalonClient.workProjectPeople, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [allShown, setAllShown] = useState(false);
  const [problem, setProblem] = useState<AvalonWorkFormProblem | null>(null);
  const changes = view.changesPeople && view.closed === null;
  if (view.people.length === 0 && !changes) return null;
  const fold = avalonProjectPeopleFold(view.people, props.shown, allShown);
  const remove = async (who: AvalonWorkPrincipal) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const outcome = await avalonWorkSend({
      online: () => avalonHostConnected(environmentId),
      send: () => send({ environmentId, input: { orgId, key: view.key, remove: [who] } }),
      noun: "project",
      name: view.name,
      own: view.key,
    });
    setBusy(false);
    if (outcome.ok) props.onChanged();
    else setProblem(outcome.problem);
  };
  return (
    <>
      {problem === null ? null : (
        <AvalonWorkProblemNotice problem={problem} onDismiss={() => setProblem(null)} />
      )}
      <ListSection
        title={
          view.people.length === 0
            ? AVALON_PROJECTS.people
            : `${AVALON_PROJECTS.people} · ${view.people.length.toLocaleString()}`
        }
      >
        {view.people.length === 0 ? (
          <ListRowLayout label={AVALON_PROJECT_PEOPLE.none} disabled />
        ) : null}
        {fold.rows.map((row) =>
          row.lead && props.onChangeLead !== null ? (
            <ListRow
              key={row.key}
              leading={<AvalonAvatar avatar={row.avatar} size="small" />}
              label={row.name}
              description={row.line}
              detail={AVALON_PROJECT_LEAD.change}
              disabled={busy}
              onPress={props.onChangeLead}
            />
          ) : (
            <ListRowLayout
              key={row.key}
              leading={<AvalonAvatar avatar={row.avatar} size="small" />}
              label={row.name}
              description={row.line}
              accessory={
                changes && row.member ? (
                  <IconButton
                    icon="xmark"
                    accessibilityLabel={AVALON_PROJECT_PEOPLE.remove(row.name)}
                    disabled={busy}
                    onPress={() =>
                      confirm({
                        title: AVALON_PROJECT_PEOPLE.removeAsk(row.name),
                        message: AVALON_PROJECT_PEOPLE.removeDetail,
                        confirmText: AVALON_PROJECT_PEOPLE.remove(row.name),
                        cancelText: AVALON_PROJECT_PEOPLE.cancel,
                        destructive: true,
                        onConfirm: () => void remove(row.who),
                      })
                    }
                  />
                ) : null
              }
            />
          ),
        )}
        {fold.toggle === null ? null : (
          <ListRow
            icon={allShown ? "chevron.up" : "chevron.down"}
            label={fold.toggle}
            onPress={() => setAllShown(!allShown)}
          />
        )}
        {changes ? (
          <ListRow
            icon="plus"
            label={AVALON_PROJECT_PEOPLE.add}
            disabled={busy}
            onPress={props.onAdd}
          />
        ) : null}
      </ListSection>
    </>
  );
}

/** Teammates and agents at work to put on a project, ticked in the one people picker. */
export function AvalonProjectPeoplePicker(props: {
  readonly people: ReadonlyArray<AvalonPerson> | null;
  readonly names: AvalonWorkNames;
  readonly on: Parameters<typeof avalonProjectPeopleChoices>[0]["on"];
  readonly picked: ReadonlyArray<AvalonWorkPrincipal>;
  readonly disabled?: boolean;
  readonly onChange: (picked: ReadonlyArray<AvalonWorkPrincipal>) => void;
  readonly footer?: string;
}) {
  const rows = avalonProjectPeopleChoices({
    people: props.people,
    names: props.names,
    on: props.on,
  });
  if (rows.length === 0)
    return (
      <Text textRole="footnote" className="px-4 text-foreground-muted">
        {AVALON_PROJECT_PEOPLE.nobodyLeft}
      </Text>
    );
  const picked = props.picked.map(avalonWorkPrincipalKey);
  return (
    <View className="gap-2">
      {props.footer === undefined ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {props.footer}
        </Text>
      )}
      <AvalonPeoplePicker
        several
        choices={avalonPeoplePickerChoices(rows)}
        me={props.names.me}
        agentLine={null}
        picked={picked}
        {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
        onPress={(row) =>
          props.onChange(
            picked.includes(row.key)
              ? props.picked.filter((who) => avalonWorkPrincipalKey(who) !== row.key)
              : [...props.picked, row.principal],
          )
        }
      />
    </View>
  );
}

/** Puts people and agents on a project: its owner, a co-owner or its lead (`can.people`). */
export function AvalonProjectPeopleScreen({ route }: StaticScreenProps<AvalonProjectPeopleParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const key = Option.getOrNull(decodeKey(route.params.project));
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={AVALON_PROJECT_PEOPLE.add} onClose={() => navigation.goBack()} />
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
            <AvalonProjectPeopleAdd environmentId={environmentId} orgId={orgId} projectKey={key} />
          )}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

function AvalonProjectPeopleAdd(
  props: AvalonWorkTarget & { readonly projectKey: AvalonRecordKey },
) {
  const navigation = useNavigation();
  const { environmentId, orgId } = props;
  const target = { environmentId, orgId };
  const { state, refresh } = useAvalonProjectPage(target, props.projectKey);
  const directory = useAvalonWorkDirectory(target, true);
  const send = useAtomCommand(avalonClient.workProjectPeople, { reportFailure: false });
  const now = new Date(useNowMinuteMs());
  const [picked, setPicked] = useState<ReadonlyArray<AvalonWorkPrincipal>>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<AvalonWorkFormProblem | null>(null);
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
  const save = async () => {
    if (busy || picked.length === 0) return;
    setBusy(true);
    setProblem(null);
    const outcome = await avalonWorkSend({
      online: () => avalonHostConnected(environmentId),
      send: () => send({ environmentId, input: { orgId, key: view.key, add: picked } }),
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
      <AvalonProjectPeoplePicker
        people={directory.people}
        names={directory.names}
        on={view.people}
        picked={picked}
        disabled={busy || !view.changesPeople}
        onChange={setPicked}
        footer={
          view.privacy.private ? AVALON_PROJECT_PEOPLE.privateDetail : AVALON_PROJECT_PEOPLE.detail
        }
      />
      <Button
        tone="primary"
        label={
          picked.length === 0
            ? AVALON_PROJECT_PEOPLE.save
            : AVALON_PROJECT_PEOPLE.addCount(picked.length)
        }
        loading={busy}
        disabled={busy || picked.length === 0 || !view.changesPeople}
        onPress={() => void save()}
      />
    </>
  );
}
