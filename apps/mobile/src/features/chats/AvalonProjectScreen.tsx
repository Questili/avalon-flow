import { useAvalonSpaceHeading } from "./state/avalonSpaceKit";
import { useMessages } from "gt-react-native";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_DOCS } from "@t3tools/client-runtime/avalon/avalonDocs";
import {
  avalonProjectLookedUpTo,
  avalonProjectSinceLooked,
  type AvalonSinceLookedView,
} from "@t3tools/client-runtime/avalon/avalonSinceLooked";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  avalonWorkOffline,
  avalonWorkOnlyOwner,
  avalonWorkRow,
  type AvalonWorkNames,
} from "@t3tools/client-runtime/avalon/avalonWork";
import {
  AVALON_CLIENTS,
  AVALON_PROJECTS,
  AVALON_PROJECT_FAILED,
  AVALON_PROJECT_GONE,
  AVALON_PROJECT_REFUSED,
  AVALON_PROJECT_LEAD,
  AVALON_PROJECT_SHOWN,
  avalonProjectPageView,
  avalonProjectTasks,
  avalonWorkTimeline,
  type AvalonProjectPageView,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import {
  avalonWorkSend,
  type AvalonWorkFormProblem,
} from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { AvalonWorkLive } from "@t3tools/client-runtime/avalon/avalonWorkStream";
import {
  EnvironmentId,
  AvalonOrgId,
  AvalonRecordKey,
  type AvalonProjectPage,
  type AvalonMoney,
  type AvalonProjectState,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useRef, useState, type ComponentRef, type ReactNode } from "react";
import { ScrollView, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import type { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { Sheet } from "../../components/ui/Sheet";
import { avalonHostNowMs } from "@t3tools/client-runtime/avalon/avalonNow";
import { useNowMinuteMs } from "../../lib/clock";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useAtomCommand } from "../../state/use-atom-command";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { AvalonLoading } from "./components/AvalonScreenState";
import { AvalonDetailSkeleton } from "./components/AvalonSkeletons";
import {
  AvalonFoldSection,
  AvalonGateView,
  AvalonMissingLink,
  AvalonWorkFrame,
  AvalonWorkLoading,
  AvalonWorkPrivateMark,
  AvalonWorkProblemNotice,
  AvalonWorkTaskRow,
  AvalonWorkTimelineLines,
  AvalonWorkToggleRow,
} from "./components/AvalonWorkPieces";
import { AvalonWorkHealthWord } from "./AvalonWorkLists";
import { AvalonPlaceLists } from "./AvalonPlaceLists";
import { AvalonFileList } from "./components/AvalonFileList";
import { useAvalonShell } from "./state/useAvalonShell";
import { avalonSectionOffLine } from "@t3tools/client-runtime/avalon/avalonShell";
import { AvalonProjectPeopleSection } from "./AvalonProjectPeopleScreen";
import { avalonClient } from "./state/avalonClient";
import { AVALON_PINS_COPY } from "@t3tools/client-runtime/avalon/avalonPins";
import { AvalonPinToChatSheet } from "./components/AvalonPinToChatSheet";
import { useAvalonAskRecord } from "./state/useAvalonAskRecord";
import { useAvalonPinActions } from "./state/useAvalonPins";
import { avalonHostConnected, useAvalonGate } from "./state/useAvalonHost";
import {
  useAvalonPinnedProjectLook,
  useAvalonProjectPage,
  useAvalonProjectTasks,
  useAvalonRecordLooked,
  useAvalonWork,
  useAvalonWorkDirectory,
  useAvalonWorkHistory,
  type AvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";
import { AvalonRecordFields } from "./AvalonRecordFields";
import { AvalonSpaceInlineMenus } from "./AvalonSpaceInline";
import { AvalonAsideNote, AvalonAttentionSection } from "./AvalonAttention";
import { AvalonProjectNoteSection } from "./components/AvalonProjectNote";
import { AvalonSinceLookedLine, useAvalonScreenVisible } from "./components/AvalonSinceLookedLine";
import { useAvalonWorkLink } from "./state/avalonWorkLink";
import { useAvalonOpenPlace } from "./state/avalonHomeTab";
import { useAvalonIsOwnerLevel } from "./state/avalonChatOnly";
import { useUnadjustedBottomInset } from "../../components/ui/useBarInset";
import { useAvalonTaskRowChat } from "./components/AvalonTaskDiscuss";

export type AvalonProjectParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** The project's short handle, such as `P-3`. */
  readonly project: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeKey = Schema.decodeUnknownOption(AvalonRecordKey);

/** One project: how it is going and why, what is in the way, and its tasks. */
export function AvalonProjectScreen({ route }: StaticScreenProps<AvalonProjectParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const key = Option.getOrNull(decodeKey(route.params.project));
  if (environmentId === null || orgId === null || key === null) {
    return (
      <AvalonWorkFrame title={AVALON_PROJECTS.title} onBack={() => navigation.goBack()}>
        <AvalonMissingLink
          title="This link doesn't name a project"
          kind="project"
          environmentId={environmentId}
          orgId={orgId}
        />
      </AvalonWorkFrame>
    );
  }
  return (
    <AvalonProjectGate key={key} environmentId={environmentId} orgId={orgId} projectKey={key} />
  );
}

/** Canonical governed project panel embedded inside a Space record page. */
export function AvalonProjectInline(
  props: AvalonWorkTarget & { readonly projectKey: AvalonRecordKey },
) {
  return (
    <AvalonProjectGate
      key={`${props.environmentId}:${props.orgId}:${props.projectKey}`}
      environmentId={props.environmentId}
      orgId={props.orgId}
      projectKey={props.projectKey}
      inline
    />
  );
}

type ProjectTarget = AvalonWorkTarget & {
  readonly projectKey: AvalonRecordKey;
  readonly inline?: boolean | undefined;
};

function AvalonProjectGate(props: ProjectTarget) {
  const navigation = useNavigation();
  const gate = useAvalonGate(
    avalonClient.workRead.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  // A teammate who follows a link asks the host nothing.
  if (gate !== null) {
    if (props.inline) {
      return gate === "refused" ? null : (
        <AvalonGateView
          gate={gate}
          refused={avalonWorkOnlyOwner("clients")}
          offline={avalonWorkOffline("clients")}
          label={AVALON_PROJECTS.title}
        />
      );
    }
    return (
      <AvalonWorkFrame title={AVALON_PROJECTS.title} onBack={() => navigation.goBack()}>
        <AvalonGateView
          gate={gate}
          refused={avalonWorkOnlyOwner("clients")}
          offline={avalonWorkOffline("clients")}
          label={AVALON_PROJECTS.title}
        />
      </AvalonWorkFrame>
    );
  }
  return <AvalonProjectStates {...props} />;
}

function AvalonProjectStates(props: ProjectTarget) {
  const m = useMessages();
  const navigation = useNavigation();
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const work = useAvalonWork(target);
  const directory = useAvalonWorkDirectory(target, true);
  const { state, refresh } = useAvalonProjectPage(target, props.projectKey);
  if (state._tag === "ready" && work._tag === "ready") {
    return (
      <AvalonProjectBody
        {...props}
        page={state.value}
        stale={state.stale || work.stale}
        live={work.live}
        directory={directory}
        onRefresh={refresh}
      />
    );
  }
  const offlineView = <EmptyState variant="plain" {...avalonWorkOffline("clients")} />;
  const failedView = (
    <EmptyState
      variant="plain"
      {...AVALON_PROJECT_FAILED}
      action={<Button tone="secondary" label={m(AVALON_RETRY)} onPress={refresh} />}
    />
  );
  const loadingView = (
    <AvalonLoading label="Loading project" onRetry={refresh} skeleton={<AvalonDetailSkeleton />} />
  );
  if (props.inline) {
    if (state._tag === "gone" || state._tag === "refused" || work._tag === "refused") return null;
    return work._tag === "offline"
      ? offlineView
      : state._tag === "failed" || work._tag === "failed"
        ? failedView
        : loadingView;
  }
  return (
    <AvalonWorkFrame title={AVALON_PROJECTS.title} onBack={() => navigation.goBack()}>
      {state._tag === "gone" ? (
        <EmptyState variant="plain" {...AVALON_PROJECT_GONE} />
      ) : state._tag === "refused" ? (
        <EmptyState variant="plain" {...AVALON_PROJECT_REFUSED} />
      ) : work._tag === "refused" ? (
        <EmptyState variant="plain" {...avalonWorkOnlyOwner("clients")} />
      ) : work._tag === "offline" ? (
        offlineView
      ) : state._tag === "failed" || work._tag === "failed" ? (
        failedView
      ) : (
        loadingView
      )}
    </AvalonWorkFrame>
  );
}

function AvalonProjectBody(
  props: ProjectTarget & {
    readonly page: AvalonProjectPage;
    readonly stale: boolean;
    readonly live: AvalonWorkLive;
    readonly directory: AvalonWorkDirectory;
    readonly onRefresh: () => void;
  },
) {
  const navigation = useNavigation();
  const openRecord = useAvalonWorkLink();
  const { environmentId, orgId } = props;
  const openPlace = useAvalonOpenPlace(props);
  const mayUpdate = useAtomValue(avalonClient.workProjectUpdate.permissionAtom(environmentId));
  const canNote = useAtomValue(avalonClient.workProjectNote.permissionAtom(environmentId));
  const update = useAtomCommand(avalonClient.workProjectUpdate, { reportFailure: false });
  const now = new Date(avalonHostNowMs(useNowMinuteMs(), props.live.summary));
  const [problem, setProblem] = useState<AvalonWorkFormProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const [pinning, setPinning] = useState(false);
  const pinActions = useAvalonPinActions(props);
  const shell = useAvalonShell(environmentId);
  const ownerLevel = useAvalonIsOwnerLevel(environmentId);
  const canChange = ownerLevel && mayUpdate;
  const canEdit = mayUpdate && (ownerLevel || props.page.can?.edit === true);
  const visible = useAvalonScreenVisible();
  const pinnedLook = useAvalonPinnedProjectLook(props, props.page);
  const lookedUpTo = avalonProjectLookedUpTo(props.page);
  useAvalonRecordLooked(
    props,
    lookedUpTo === null ? null : { recordId: props.page.project.recordId, upTo: lookedUpTo },
    visible && !props.stale,
  );
  const sinceLooked = avalonProjectSinceLooked(
    props.page,
    pinnedLook?.lookedAt,
    pinnedLook?.sinceLooked,
    props.directory.names,
    now,
    { opensHistory: ownerLevel },
  );
  const [historyOpen, setHistoryOpen] = useState(false);
  const [changedOpen, setChangedOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const scrollRef = useRef<ComponentRef<typeof ScreenScrollView> | null>(null);
  const changedY = useRef<number | null>(null);
  const view = avalonProjectPageView(props.page, props.directory.names, now, shell, useMessages());
  // A project goes with Clients: opened by its link while that is off, it says so.
  const offLine = avalonSectionOffLine(shell, "clients", ownerLevel);

  const change = async (input: {
    readonly state?: AvalonProjectState;
    readonly confirmHourly?: AvalonMoney;
    readonly sensitive?: boolean;
  }) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const outcome = await avalonWorkSend({
      online: () => avalonHostConnected(environmentId),
      send: () =>
        update({ environmentId, input: { orgId, key: view.key, rev: view.rev, ...input } }),
      noun: "project",
      name: view.name,
      own: view.key,
    });
    setBusy(false);
    if (outcome.ok) props.onRefresh();
    else {
      setProblem(outcome.problem);
      if (outcome.problem.kind === "conflict") props.onRefresh();
    }
  };
  const asker = useAvalonAskRecord(props, { key: view.key, title: view.name });
  const canAdd = useAtomValue(avalonClient.workCreate.permissionAtom(environmentId));
  const addTask =
    canAdd && view.adds
      ? () =>
          navigation.navigate("AvalonWorkNew", {
            environmentId,
            orgId,
            project: view.key,
            projectName: view.name,
          })
      : null;
  const openTask = (task: AvalonRecordKey) =>
    openRecord("AvalonWorkItem", { environmentId, orgId, task });
  const moreItems = [
    ...asker.menu,
    ...(pinActions.canPin
      ? [
          {
            id: "pin-to-chat",
            title: AVALON_PINS_COPY.pinToChat,
            subtitle: AVALON_PROJECTS.pinLine,
            disabled: busy,
            onPress: () => setPinning(true),
          },
        ]
      : []),
    ...(!canChange
      ? []
      : view.state === "open"
        ? [
            {
              id: "done",
              title: AVALON_PROJECTS.done,
              disabled: busy,
              onPress: () => void change({ state: "done" }),
            },
            {
              id: "dropped",
              title: AVALON_PROJECTS.drop,
              destructive: true,
              disabled: busy,
              onPress: () => void change({ state: "dropped" }),
            },
          ]
        : [
            {
              id: "open",
              title: AVALON_PROJECTS.reopen,
              disabled: busy,
              onPress: () => void change({ state: "open" }),
            },
          ]),
  ];
  const openEdit = () =>
    navigation.navigate("AvalonProjectForm", {
      environmentId,
      orgId,
      project: view.key,
    });
  const bar = {
    actions: [
      ...(canEdit
        ? [
            {
              accessibilityLabel: AVALON_PROJECTS.edit,
              icon: "pencil" as const,
              disabled: busy,
              onPress: openEdit,
            },
          ]
        : []),
      ...(addTask === null
        ? []
        : [
            {
              accessibilityLabel: AVALON_PROJECTS.addATask,
              icon: "plus" as const,
              primary: true,
              onPress: addTask,
            },
          ]),
    ],
    menus:
      moreItems.length === 0
        ? []
        : [{ title: "More", icon: "ellipsis" as const, items: moreItems }],
  };
  const body = (
    <>
      {offLine === null ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {offLine}
        </Text>
      )}
      <AvalonProjectSummary
        view={view}
        nameInBar={!props.inline}
        sinceLooked={sinceLooked}
        changedOpen={changedOpen}
        onChangedOpenChange={setChangedOpen}
        moreOpen={moreOpen}
        onMoreOpenChange={setMoreOpen}
        onChangedLayout={(y) => {
          changedY.current = y;
        }}
        onOpenSinceLooked={() => {
          if (ownerLevel) setHistoryOpen(true);
          else {
            setMoreOpen(true);
            setChangedOpen(true);
            if (changedY.current !== null) {
              scrollRef.current?.scrollTo({
                y: Math.max(0, changedY.current - 12),
                animated: true,
              });
            }
          }
        }}
        problem={problem}
        onDismissProblem={() => setProblem(null)}
        onConfirmHourly={canChange ? (confirmHourly) => void change({ confirmHourly }) : null}
        hourlyDisabled={busy || props.stale}
        onOpenTask={openTask}
        onOpenClient={(to) => openRecord("AvalonClient", { environmentId, orgId, party: to })}
        onSeeWaiting={() => openPlace("tasks", { party: null, project: view.ref, view: "waiting" })}
        onAddMilestone={
          // Anyone on the project adds its milestones too; the host checks they still are.
          (canChange || props.page.can?.edit === true) && view.adds && view.state === "open"
            ? () =>
                navigation.navigate("AvalonMilestoneForm", {
                  environmentId,
                  orgId,
                  project: view.key,
                })
            : null
        }
        onChangeLead={
          canChange
            ? () =>
                navigation.navigate("AvalonProjectLead", {
                  environmentId,
                  orgId,
                  project: view.key,
                })
            : null
        }
        privacy={{
          shown: canChange,
          disabled: busy || view.privacy.inherited,
          onChange: (sensitive) => void change({ sensitive }),
        }}
        tasks={
          <AvalonProjectTasksSection
            environmentId={environmentId}
            orgId={orgId}
            view={view}
            names={props.directory.names}
            now={now}
            onOpenTask={openTask}
            onAddTask={addTask}
            onSeeTasks={(to) => openPlace("tasks", { party: null, project: view.ref, view: to })}
          />
        }
        people={
          <AvalonProjectPeopleSection
            environmentId={environmentId}
            orgId={orgId}
            view={view}
            shown={AVALON_PROJECT_SHOWN.phone.people}
            onChanged={props.onRefresh}
            onChangeLead={
              canChange
                ? () =>
                    navigation.navigate("AvalonProjectLead", {
                      environmentId,
                      orgId,
                      project: view.key,
                    })
                : null
            }
            onAdd={() =>
              navigation.navigate("AvalonProjectPeople", {
                environmentId,
                orgId,
                project: view.key,
              })
            }
          />
        }
        results={null}
        docs={
          <AvalonFileList
            environmentId={environmentId}
            orgId={orgId}
            names={props.directory.names}
            filedUnder={view.key}
            shown={AVALON_PROJECT_SHOWN.phone.docs}
          />
        }
        attention={
          <>
            {props.inline ? null : (
              <AvalonRecordFields target={props} record={view.key} list="projects" />
            )}
            <AvalonAsideNote
              environmentId={environmentId}
              orgId={orgId}
              record={view.key}
              names={props.directory.names}
            />
            <AvalonAttentionSection
              environmentId={environmentId}
              orgId={orgId}
              scope={{ type: "project", key: view.key }}
              names={props.directory.names}
              onOpen={(to) => {
                if (to.type === "record") openTask(to.key);
              }}
            />
          </>
        }
        lists={
          <AvalonPlaceLists
            environmentId={environmentId}
            orgId={orgId}
            place={{ project: { key: view.key, title: view.name } }}
            seq={props.stale ? null : props.page.seq}
            directory={props.directory}
          />
        }
        note={
          props.page.can?.note === undefined ? null : (
            <AvalonProjectNoteSection
              environmentId={environmentId}
              orgId={orgId}
              projectKey={view.key}
              note={props.page.note ?? null}
              canEdit={props.page.can.note && canNote}
              onChanged={props.onRefresh}
            />
          )
        }
      />
    </>
  );
  return (
    <>
      {props.inline ? (
        <View className="gap-4">
          {canEdit || addTask !== null || bar.menus.length > 0 ? (
            <View className="flex-row flex-wrap items-center gap-2">
              {addTask === null ? null : (
                <Button
                  tone="primary"
                  size="compact"
                  icon="plus"
                  label={AVALON_PROJECTS.addATask}
                  onPress={addTask}
                />
              )}
              {canEdit ? (
                <Button
                  tone="secondary"
                  size="compact"
                  icon="pencil"
                  label={AVALON_PROJECTS.edit}
                  disabled={busy}
                  onPress={openEdit}
                />
              ) : null}
              <AvalonSpaceInlineMenus menus={bar.menus} />
            </View>
          ) : null}
          {body}
        </View>
      ) : (
        <AvalonWorkFrame
          title={view.name}
          onBack={() => navigation.goBack()}
          actions={bar.actions}
          menus={bar.menus}
          scrollRef={scrollRef}
        >
          {body}
        </AvalonWorkFrame>
      )}
      {ownerLevel && historyOpen ? (
        <AvalonProjectHistorySheet
          environmentId={environmentId}
          orgId={orgId}
          projectKey={view.key}
          seq={props.page.seq}
          names={props.directory.names}
          now={now}
          onOpenTask={(key) => {
            setHistoryOpen(false);
            openTask(key);
          }}
          onClose={() => setHistoryOpen(false)}
        />
      ) : null}
      {pinning ? (
        <AvalonPinToChatSheet
          environmentId={environmentId}
          orgId={orgId}
          recordKey={view.key}
          recordTitle={view.name}
          onClose={() => setPinning(false)}
        />
      ) : null}
    </>
  );
}

/** A project's full history for the owner level, opened from the since-looked line. */
function AvalonProjectHistorySheet(
  props: AvalonWorkTarget & {
    readonly projectKey: AvalonRecordKey;
    readonly seq: number;
    readonly names: AvalonWorkNames;
    readonly now: Date;
    readonly onOpenTask: (key: AvalonRecordKey) => void;
    readonly onClose: () => void;
  },
) {
  const m = useMessages();
  const bottomInset = useUnadjustedBottomInset();
  const history = useAvalonWorkHistory(props, props.projectKey, props.seq);
  return (
    <Sheet title={AVALON_CLIENTS.history} onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ padding: 16, paddingBottom: 16 + bottomInset, gap: 12 }}
      >
        {history.state.loading ? (
          <AvalonWorkLoading label={AVALON_CLIENTS.history} />
        ) : history.state.failed !== null ? (
          <View className="items-start gap-2">
            <Text textRole="footnote" className="text-foreground-muted">
              {AVALON_DOCS.historyFailed}
            </Text>
            <Button
              tone="secondary"
              size="compact"
              label={m(AVALON_RETRY)}
              onPress={history.list.refresh}
            />
          </View>
        ) : history.state.records.length === 0 ? (
          <Text textRole="footnote" className="text-foreground-muted">
            {AVALON_CLIENTS.noHistory}
          </Text>
        ) : (
          <AvalonWorkTimelineLines
            lines={avalonWorkTimeline(
              history.state.records,
              props.names,
              props.now,
              props.projectKey,
            )}
            onOpenTask={props.onOpenTask}
          />
        )}
        {history.state.more ? (
          <View className="items-start">
            <Button
              tone="secondary"
              size="compact"
              label={history.state.moreFailed ? m(AVALON_RETRY) : AVALON_CLIENTS.earlier}
              loading={history.state.loadingMore}
              disabled={history.state.loadingMore}
              onPress={() => void history.list.loadMore()}
            />
          </View>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}

/**
 * What a project's page shows of its work: the next milestone and its first open tasks, then one
 * row to the rest in Tasks and one to its done and dropped ones.
 */
function AvalonProjectTasksSection(
  props: AvalonWorkTarget & {
    readonly view: AvalonProjectPageView;
    readonly names: AvalonWorkNames;
    readonly now: Date;
    readonly onOpenTask: (key: AvalonRecordKey) => void;
    readonly onAddTask: (() => void) | null;
    readonly onSeeTasks: (view: "open" | "closed") => void;
  },
) {
  const { view } = props;
  const rowChat = useAvalonTaskRowChat(props.environmentId, props.orgId);
  const read = useAvalonProjectTasks(props, view.key, AVALON_PROJECT_SHOWN.phone.tasks);
  const tasks = avalonProjectTasks(read, view.openTasks);
  const next = view.nextMilestone;
  const none = tasks.open === 0 && view.closedTasks === null;
  return (
    <>
      <ListSection title={none ? AVALON_PROJECTS.tasks : AVALON_PROJECTS.tasksOpen(tasks.open)}>
        {none && next === null ? <ListRowLayout label={AVALON_PROJECTS.noTasks} disabled /> : null}
        {next === null ? null : (
          <ListRow
            icon="flag"
            label={next.title}
            description={`${AVALON_PROJECTS.milestone} · ${next.line}`}
            onPress={() => props.onOpenTask(next.key)}
          />
        )}
        {tasks.records.map((record) => (
          <AvalonWorkTaskRow
            key={record.key}
            inset
            row={avalonWorkRow(record, props.names, props.now, { party: null, project: view.ref })}
            discussion={rowChat(record.key, record.discussion)}
            saving={false}
            onPress={() => props.onOpenTask(record.key)}
            onAct={null}
          />
        ))}
        {tasks.all === null ? null : (
          <ListActionRow label={tasks.all} onPress={() => props.onSeeTasks("open")} />
        )}
        {props.onAddTask === null ? null : (
          <ListActionRow
            icon="plus"
            label={none ? AVALON_PROJECTS.addFirstTask : AVALON_PROJECTS.addATask}
            onPress={props.onAddTask}
          />
        )}
      </ListSection>
      {view.closedTasks === null ? null : (
        <AvalonFoldSection
          title={view.closedTasks.label}
          summary={view.closedTasks.detail}
          onOpen={() => props.onSeeTasks("closed")}
        />
      )}
    </>
  );
}

/** Everything about the project. Health is shown and never set here. */
function AvalonProjectSummary(props: {
  readonly view: AvalonProjectPageView;
  readonly nameInBar?: boolean;
  readonly sinceLooked: AvalonSinceLookedView | null;
  readonly changedOpen: boolean;
  readonly onChangedOpenChange: (open: boolean) => void;
  readonly moreOpen: boolean;
  readonly onMoreOpenChange: (open: boolean) => void;
  readonly onChangedLayout: (y: number) => void;
  readonly onOpenSinceLooked: () => void;
  readonly problem: AvalonWorkFormProblem | null;
  readonly onDismissProblem: () => void;
  readonly onConfirmHourly: ((amount: AvalonMoney) => void) | null;
  readonly hourlyDisabled: boolean;
  readonly onOpenTask: (key: AvalonRecordKey) => void;
  readonly onOpenClient: (key: AvalonRecordKey) => void;
  readonly onAddMilestone: (() => void) | null;
  /** Opens Tasks narrowed to the project's waiting tasks. */
  readonly onSeeWaiting: () => void;
  /** The owner's way to pick who leads it; null for anyone else. */
  readonly onChangeLead: (() => void) | null;
  /** The owner's switch; anyone else sees only the private mark. */
  readonly privacy: {
    readonly shown: boolean;
    readonly disabled: boolean;
    readonly onChange: (on: boolean) => void;
  };
  /** The next milestone and the first open tasks. */
  readonly tasks: ReactNode;
  /** The docs linked to the project. */
  readonly docs: ReactNode;
  /** Who is on it, and the ways to change that. */
  readonly people: ReactNode;
  /** A campaign's results, for a reader with Clients. */
  readonly results: ReactNode;
  /** What needs attention here, and the reader's own aside. */
  readonly attention: ReactNode;
  /** The lists agents set up, narrowed to this project. */
  readonly lists: ReactNode;
  /** Its note for every task, behind More. */
  readonly note: ReactNode;
}) {
  const headingInBar = useAvalonSpaceHeading(props.view.key);
  const m = useMessages();
  const { view } = props;
  const { party } = view;
  const confirm = view.hourly?.confirm;
  const count = AVALON_PROJECTS.count;
  const leadRow = view.people.some((row) => row.lead);
  return (
    <>
      <View className="gap-1 px-2">
        <View className="flex-row items-start justify-between gap-3">
          {props.nameInBar || headingInBar === view.name ? null : (
            <Text
              textRole="headline"
              accessibilityRole="header"
              className="min-w-0 flex-1 font-t3-bold text-foreground"
            >
              {view.name}
            </Text>
          )}
          {view.health === null ? (
            <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
              {view.closed}
            </Text>
          ) : (
            <AvalonWorkHealthWord health={view.health} />
          )}
        </View>
        <Text textRole="footnote" className="text-foreground-muted">
          {party == null ? null : (
            <Text
              textRole="footnote"
              accessibilityRole="link"
              className="text-primary-text"
              onPress={() => props.onOpenClient(party.key)}
            >
              {party.title}
            </Text>
          )}
          {[party == null ? null : "", view.kind, view.target, view.ledBy]
            .filter((part) => part != null)
            .join(" · ")}
        </Text>
        {view.terms === null ? null : (
          <Text textRole="footnote" className="text-foreground-muted">
            {view.terms}
          </Text>
        )}
        {view.privacy.private ? <AvalonWorkPrivateMark /> : null}
        {view.progress === null ? null : (
          <View className="flex-row items-center gap-3 pt-1">
            <Text textRole="footnote" className="text-foreground tabular-nums">
              {view.progress.line}
            </Text>
            <View className="h-1 flex-1 overflow-hidden rounded-full bg-subtle">
              <View
                className="h-full rounded-full bg-primary"
                style={{ width: `${Math.round(view.progress.share * 100)}%` }}
              />
            </View>
          </View>
        )}
        {view.why.map((line) => (
          <Text key={line} textRole="body" className="text-foreground">
            {line}
          </Text>
        ))}
        <AvalonSinceLookedLine view={props.sinceLooked} onPress={props.onOpenSinceLooked} />
      </View>
      {props.problem === null ? null : (
        <AvalonWorkProblemNotice problem={props.problem} onDismiss={props.onDismissProblem} />
      )}
      {view.hourly === null ? null : (
        <View className="gap-2 rounded-lg bg-subtle p-3">
          <Text className="font-t3-medium text-foreground tabular-nums">{view.hourly.title}</Text>
          <Text className="text-foreground">{view.hourly.detail}</Text>
          {confirm && props.onConfirmHourly ? (
            <Button
              tone="secondary"
              label={confirm.label}
              disabled={props.hourlyDisabled}
              onPress={() => props.onConfirmHourly?.(confirm.amount)}
            />
          ) : null}
        </View>
      )}
      {props.results}
      {props.attention}
      {view.specChanged.length === 0 ? null : (
        <ListSection title={AVALON_PROJECTS.specChanged}>
          {view.specChanged.map((row) => (
            <ListRow
              key={row.key}
              label={row.title}
              description={row.line}
              onPress={() => props.onOpenTask(row.key)}
            />
          ))}
        </ListSection>
      )}
      {props.tasks}
      {view.blocked.length === 0 ? null : (
        <ListSection title={AVALON_PROJECTS.blocked}>
          {view.blocked.map((row) => (
            <ListRow
              key={row.key}
              label={row.title}
              description={row.line}
              onPress={() => props.onOpenTask(row.key)}
            />
          ))}
          {view.blockedMore === null ? null : (
            <ListActionRow label={view.blockedMore} onPress={props.onSeeWaiting} />
          )}
        </ListSection>
      )}
      {leadRow ? null : (
        <ListSection title={AVALON_PROJECT_LEAD.title}>
          {props.onChangeLead === null ? (
            <ListRowLayout label={view.lead.name} />
          ) : (
            <ListRow
              icon="person.crop.circle"
              label={view.lead.name}
              detail={AVALON_PROJECT_LEAD.change}
              onPress={props.onChangeLead}
            />
          )}
        </ListSection>
      )}
      {props.people}
      {props.docs}
      {view.money.length === 0 ? null : (
        <AvalonFoldSection title={AVALON_PROJECTS.money} summary={view.moneyLine?.text ?? null}>
          {view.money.map((line) => (
            <ListRowLayout key={line.label} label={line.label} detail={line.value} />
          ))}
        </AvalonFoldSection>
      )}
      {view.pullRequests.length === 0 ? null : (
        <AvalonFoldSection
          title={AVALON_PROJECTS.pullRequests}
          summary={String(view.pullRequests.length)}
        >
          {view.pullRequests.map((pull) => {
            const { href } = pull;
            return href === null ? (
              <ListRow
                key={pull.key}
                icon={PullRequestGlyph.pullRequest}
                label={pull.label}
                description={pull.title}
                onPress={() => props.onOpenTask(pull.task)}
              />
            ) : (
              <ListActionRow
                key={pull.key}
                icon={PullRequestGlyph.pullRequest}
                label={pull.label}
                description={pull.title}
                onPress={() => void tryOpenExternalUrl(href, "pull-request")}
              />
            );
          })}
        </AvalonFoldSection>
      )}
      {view.meetings.length === 0 ? null : (
        <AvalonFoldSection
          title={AVALON_PROJECTS.meetings}
          summary={count(view.meetings.length, "meeting", "meetings")}
        >
          {view.meetings.map((row) => (
            <AvalonWorkTaskRow
              key={row.key}
              inset
              row={row}
              saving={false}
              onPress={() => props.onOpenTask(row.key)}
              onAct={null}
            />
          ))}
        </AvalonFoldSection>
      )}
      {props.lists}
      <AvalonFoldSection
        title={AVALON_PROJECTS.more}
        summary={AVALON_PROJECTS.moreHint}
        open={props.moreOpen}
        onOpenChange={props.onMoreOpenChange}
      />
      {!props.moreOpen ? null : (
        <>
          <ListSection
            title={AVALON_PROJECTS.milestones}
            {...(view.milestones.length === 0 ? {} : { footer: m(AVALON_PROJECTS.milestoneHint) })}
          >
            {view.milestones.length === 0 ? (
              <ListRowLayout
                label={
                  props.onAddMilestone === null
                    ? AVALON_PROJECTS.noMilestones
                    : AVALON_PROJECTS.noMilestonesAdd
                }
                disabled
              />
            ) : (
              view.milestones.map((row) => (
                <ListRow
                  key={row.key}
                  label={row.title}
                  description={row.line}
                  {...(row.badge === null && !row.next
                    ? {}
                    : { detail: row.badge ?? AVALON_PROJECTS.nextMilestone })}
                  onPress={() => props.onOpenTask(row.key)}
                />
              ))
            )}
            {props.onAddMilestone === null ? null : (
              <ListActionRow
                icon="plus"
                label={AVALON_PROJECTS.addMilestone}
                onPress={props.onAddMilestone}
              />
            )}
          </ListSection>
          {props.note}
          <View
            onLayout={(event) => {
              props.onChangedLayout(event.nativeEvent.layout.y);
            }}
          >
            <AvalonFoldSection
              title={AVALON_PROJECTS.changed}
              open={props.changedOpen}
              onOpenChange={props.onChangedOpenChange}
              summary={
                view.changed.length === 0
                  ? AVALON_PROJECTS.nothingChanged
                  : count(view.changed.length, "change", "changes")
              }
            >
              {view.changed.length === 0 ? null : (
                <View className="gap-2 bg-grouped-card px-4 py-3">
                  <AvalonWorkTimelineLines lines={view.changed} onOpenTask={props.onOpenTask} />
                  {view.changedMore === null ? null : (
                    <Text textRole="footnote" className="text-foreground-muted">
                      {view.changedMore}
                    </Text>
                  )}
                </View>
              )}
            </AvalonFoldSection>
          </View>
          {!props.privacy.shown && view.repos.length === 0 && view.notes === null ? null : (
            <ListSection title={AVALON_PROJECTS.details}>
              {view.repos.length === 0 ? null : (
                <View className="gap-1 bg-grouped-card px-4 py-3">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {AVALON_PROJECTS.code}
                  </Text>
                  <Text textRole="body" selectable className="text-foreground">
                    {view.repos.join("\n")}
                  </Text>
                  <Text textRole="footnote" className="text-foreground-muted">
                    {AVALON_PROJECTS.codeHint}
                  </Text>
                </View>
              )}
              {view.notes === null ? null : (
                <View className="gap-2 bg-grouped-card px-4 py-3">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {AVALON_PROJECTS.notes}
                  </Text>
                  <Text textRole="body" selectable className="text-foreground">
                    {view.notes}
                  </Text>
                </View>
              )}
              {props.privacy.shown ? (
                <AvalonWorkToggleRow
                  icon="lock"
                  label={AVALON_PROJECTS.privateLabel}
                  description={view.privacy.note}
                  value={view.privacy.private}
                  disabled={props.privacy.disabled}
                  onValueChange={props.privacy.onChange}
                />
              ) : null}
            </ListSection>
          )}
        </>
      )}
    </>
  );
}
