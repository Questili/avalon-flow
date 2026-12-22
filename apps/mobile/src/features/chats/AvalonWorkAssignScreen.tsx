import { useMessages } from "gt-react-native";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_WORK_ASSIGN,
  avalonWorkGone,
  avalonWorkItemFailed,
  avalonWorkOnlyOwner,
  createAvalonWorkActions,
  avalonWorkAssignees,
  avalonWorkItemState,
  type AvalonWorkAssignee,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonSectionNamedWords } from "@t3tools/client-runtime/avalon/avalonShell";
import {
  AVALON_PEOPLE_PICKER,
  avalonHeldAnswer,
  avalonProjectSuggest,
} from "@t3tools/client-runtime/avalon/avalonWorkList";
import {
  AVALON_TASK_WITH,
  avalonTaskWithChoices,
} from "@t3tools/client-runtime/avalon/avalonTaskRecord";
import {
  EnvironmentId,
  AVALON_WORK_ALSO_ON_MAX,
  AvalonOrgId,
  AvalonRecordKey,
  type AvalonRecordDetail,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { AppText as Text } from "../../components/ui/AppText";
import { AvalonPeoplePicker } from "./components/AvalonPeoplePicker";
import type { AvalonWorkItemParams } from "./AvalonWorkItemScreen";
import { avalonClient } from "./state/avalonClient";
import {
  avalonWorkAnswersOf,
  useAvalonWorkAnswer,
  useAvalonWorkChanges,
  useAvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";
import { useAvalonGate } from "./state/useAvalonHost";
import { useAvalonShell } from "./state/useAvalonShell";
import { AvalonGateView, AvalonMissingLink } from "./components/AvalonWorkPieces";

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeKey = Schema.decodeUnknownOption(AvalonRecordKey);

export type AvalonWorkAssignParams = AvalonWorkItemParams & {
  /** "yes" picks who else is on the task, several at once, instead of who holds it. */
  readonly with?: string;
};

/** Who takes a task next, a lead to do it or a person to own it; or who else is on it. */
export function AvalonWorkAssignScreen({ route }: StaticScreenProps<AvalonWorkAssignParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const key = Option.getOrNull(decodeKey(route.params.task));
  if (environmentId === null || orgId === null || key === null) {
    return (
      <Frame onClose={() => navigation.goBack()}>
        <AvalonMissingLink
          title="This link doesn't name a task"
          kind="task"
          environmentId={environmentId}
          orgId={orgId}
          recordKey={key}
        />
      </Frame>
    );
  }
  const target = { environmentId, orgId, itemKey: key };
  return route.params.with === "yes" ? (
    <AvalonWorkWithGate {...target} />
  ) : (
    <AvalonWorkAssignGate {...target} />
  );
}

function Frame(props: {
  readonly onClose: () => void;
  readonly title?: string;
  readonly confirm?: React.ComponentProps<typeof AppBar>["confirm"];
  readonly children: React.ReactNode;
}) {
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={props.title ?? AVALON_WORK_ASSIGN.title}
        onClose={props.onClose}
        {...(props.confirm === undefined ? {} : { confirm: props.confirm })}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {props.children}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

type ItemTarget = AvalonWorkTarget & { readonly itemKey: AvalonRecordKey };

/** The task's project people, only from a project page this phone already holds: no read here. */
const heldProjectSuggest = (target: ItemTarget, item: AvalonRecordDetail) =>
  avalonProjectSuggest(
    item.project == null
      ? null
      : (avalonHeldAnswer(
          appAtomRegistry,
          avalonClient.workProject({
            environmentId: target.environmentId,
            input: { orgId: target.orgId, key: item.project.key },
          }),
        )?.project ?? null),
  );

function AvalonWorkAssignGate(props: ItemTarget) {
  const navigation = useNavigation();
  const gate = useAvalonGate(
    avalonClient.workAssign.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  if (gate !== null) {
    return (
      <Frame onClose={() => navigation.goBack()}>
        <AvalonGateView gate={gate} refused={avalonWorkOnlyOwner("tasks")} label="Task" />
      </Frame>
    );
  }
  return <AvalonWorkAssignBody {...props} />;
}

function AvalonWorkAssignBody(props: ItemTarget) {
  const m = useMessages();
  const navigation = useNavigation();
  const { environmentId, orgId, itemKey } = props;
  const itemAtom = avalonClient.workItem({ environmentId, input: { orgId, key: itemKey } });
  const state = avalonWorkItemState(useAtomValue(itemAtom), useAvalonWorkAnswer(props, itemKey));
  const { orgs, people, joined, invited, names } = useAvalonWorkDirectory(props, true);
  const create = useAtomCommand(avalonClient.workCreate, { reportFailure: false });
  const assign = useAtomCommand(avalonClient.workAssign, { reportFailure: false });
  const [actions] = useState(() =>
    createAvalonWorkActions({
      orgId,
      answers: avalonWorkAnswersOf(props),
      create: (input) => create({ environmentId, input }),
      assign: (input) => assign({ environmentId, input }),
      reread: () => appAtomRegistry.refresh(itemAtom),
    }),
  );
  // The one being given to, while the host answers.
  const [giving, setGiving] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const close = () => navigation.goBack();
  const shell = useAvalonShell(environmentId);

  if (state._tag !== "ready") {
    return (
      <Frame onClose={close}>
        {state._tag === "loading" ? (
          <View className="items-center py-12">
            <AppActivityIndicator />
          </View>
        ) : state._tag === "gone" ? (
          <EmptyState
            variant="plain"
            {...avalonSectionNamedWords(shell, avalonWorkGone(itemKey))}
          />
        ) : (
          <EmptyState
            variant="plain"
            {...avalonSectionNamedWords(shell, avalonWorkItemFailed(itemKey))}
            action={
              <Button
                tone="secondary"
                label={m(AVALON_RETRY)}
                onPress={() => appAtomRegistry.refresh(itemAtom)}
              />
            }
          />
        )}
      </Frame>
    );
  }

  const give = async (item: AvalonRecordDetail, to: AvalonWorkAssignee) => {
    if (giving !== null || to.current || to.invited) return;
    setGiving(to.key);
    setProblem(null);
    const outcome = await actions.give(item, to.principal);
    setGiving(null);
    if (!outcome.ok) return setProblem(outcome.problem);
    appAtomRegistry.refresh(itemAtom);
    navigation.goBack();
  };
  const assignees = avalonWorkAssignees({
    orgs,
    orgId,
    people,
    joined,
    invited,
    names,
    current: state.item.owner,
  });
  return (
    <Frame onClose={close}>
      {problem === null ? null : <ErrorBanner message={problem} />}
      <AvalonPeoplePicker
        choices={assignees}
        me={names.me}
        suggest={heldProjectSuggest(props, state.item)}
        agentLine={AVALON_PEOPLE_PICKER.agentStarts}
        picked={giving === null ? [] : [giving]}
        busy={giving}
        onPress={(to) => void give(state.item, to)}
      />
    </Frame>
  );
}

function AvalonWorkWithGate(props: ItemTarget) {
  const navigation = useNavigation();
  const gate = useAvalonGate(
    avalonClient.workUpdate.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  if (gate !== null) {
    return (
      <Frame title={AVALON_TASK_WITH.add} onClose={() => navigation.goBack()}>
        <AvalonGateView gate={gate} refused={avalonWorkOnlyOwner("tasks")} label="Task" />
      </Frame>
    );
  }
  return <AvalonWorkWithBody {...props} />;
}

/** Several people or leads put on a task at once; whoever holds it or is on it isn't offered. */
function AvalonWorkWithBody(props: ItemTarget) {
  const navigation = useNavigation();
  const { environmentId, orgId, itemKey } = props;
  const itemAtom = avalonClient.workItem({ environmentId, input: { orgId, key: itemKey } });
  const state = avalonWorkItemState(useAtomValue(itemAtom), useAvalonWorkAnswer(props, itemKey));
  const { orgs, people, joined, invited, names } = useAvalonWorkDirectory(props, true);
  const { changes } = useAvalonWorkChanges(props);
  const [picked, setPicked] = useState<ReadonlyArray<AvalonWorkAssignee>>([]);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const close = () => navigation.goBack();
  const shell = useAvalonShell(environmentId);
  if (state._tag !== "ready")
    return (
      <Frame title={AVALON_TASK_WITH.add} onClose={close}>
        {state._tag === "loading" ? (
          <View className="items-center py-12">
            <AppActivityIndicator />
          </View>
        ) : (
          <EmptyState
            variant="plain"
            {...avalonSectionNamedWords(
              shell,
              state._tag === "gone" ? avalonWorkGone(itemKey) : avalonWorkItemFailed(itemKey),
            )}
          />
        )}
      </Frame>
    );
  const { item } = state;
  const on = item.alsoOn ?? [];
  const full = on.length + picked.length >= AVALON_WORK_ALSO_ON_MAX;
  const choices = avalonTaskWithChoices(
    avalonWorkAssignees({ orgs, orgId, people, joined, invited, names, current: null }),
    item,
  );
  const save = async () => {
    const first = picked[0];
    if (saving || first === undefined) return;
    setSaving(true);
    setProblem(null);
    const put = await changes.run(
      item,
      {
        type: "alsoOn",
        alsoOn: [...on, ...picked.map((row) => row.principal)],
        who: first.principal,
        said: "added",
      },
      names,
    );
    setSaving(false);
    if (!put) return setProblem(changes.getState().notice?.text ?? null);
    appAtomRegistry.refresh(itemAtom);
    close();
  };
  return (
    <Frame
      title={AVALON_TASK_WITH.add}
      onClose={close}
      confirm={{
        label: "Done",
        disabled: picked.length === 0 || saving,
        loading: saving,
        onPress: () => void save(),
      }}
    >
      {problem === null ? null : <ErrorBanner message={problem} />}
      {full ? (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {AVALON_TASK_WITH.full}
        </Text>
      ) : null}
      <AvalonPeoplePicker
        several
        choices={choices}
        me={names.me}
        suggest={heldProjectSuggest(props, state.item)}
        agentLine={null}
        picked={picked.map((row) => row.key)}
        disabled={saving}
        full={full}
        onPress={(row) =>
          setPicked((held) =>
            held.some((one) => one.key === row.key)
              ? held.filter((one) => one.key !== row.key)
              : [...held, row],
          )
        }
      />
    </Frame>
  );
}
