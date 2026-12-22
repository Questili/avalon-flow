import { avalonChatAgreementResult } from "@t3tools/client-runtime/avalon/react/avalonAgreementHooks";
import { AvalonChatPromises } from "./AvalonChatPromises";
import { AVALON_CLOSED_RESULTS } from "@t3tools/client-runtime/avalon/avalonWork";
import { useGT, useMessages } from "gt-react-native";
import { avalonAccessMeAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { useAtomValue } from "@effect/atom-react";
import type { LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import { avalonOwnerLevelAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { AVALON_MORE_FAILED, AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_SEARCH } from "@t3tools/client-runtime/avalon/avalonDocs";
import {
  AVALON_TASK_FILTER,
  AVALON_TASK_GROUP_BY,
  avalonTaskFilter,
  avalonTaskFilterProjects,
  avalonTasksExcludeMine,
  avalonTasksScope,
  avalonTasksScoped,
  avalonTasksScopeTotals,
  avalonTasksOnCount,
  AVALON_TASKS,
  avalonNeedsYouCount,
  avalonTaskGroupedChip,
  avalonTaskLine,
  avalonTaskRowMenu,
  avalonTaskStep,
  avalonTaskStepStatusShown,
  avalonTasksByMove,
  avalonTasksDealFacts,
  avalonTasksGroupBy,
  avalonTasksGroupedBy,
  avalonTasksSharedAbout,
  avalonTasksTick,
  avalonTasksWithFacts,
  avalonTasksWithTicked,
  type AvalonTaskTicked,
  type AvalonTasksItem,
  type AvalonTasksScope,
} from "@t3tools/client-runtime/avalon/avalonTasksList";
import {
  AVALON_WORK_LOAD_FAILED,
  AVALON_WORK_NEW,
  AVALON_WORK_SEARCH_PLACEHOLDER,
  avalonWorkAvatar,
  avalonWorkByMove,
  avalonWorkDueChoices,
  avalonWorkHostEdits,
  avalonWorkListFooter,
  avalonWorkNothing,
  avalonWorkOffline,
  AVALON_WORK_DEFAULT_FILTER,
  avalonWorkOverview,
  avalonWorkRow,
  avalonWorkShown,
  type AvalonWorkFilter,
  type AvalonWorkOverview,
  type AvalonWorkRef,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { type AvalonWorkAction } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import {
  AVALON_WORK_HOME,
  avalonWorkFilterCleared,
  avalonWorkOwnerSelected,
} from "@t3tools/client-runtime/avalon/avalonWorkHome";
import {
  AVALON_WORK_LIST_INITIAL,
  createAvalonListKeeper,
  createAvalonWorkList,
  avalonListShown,
  type AvalonWorkList,
  type AvalonWorkListState,
} from "@t3tools/client-runtime/avalon/avalonWorkList";
import {
  AVALON_WORK_TASK_LISTS,
  avalonWorkListsMark,
  type AvalonWorkLive,
} from "@t3tools/client-runtime/avalon/avalonWorkStream";
import type { AvalonRecord, AvalonRecordKey } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { LinearTransition, ReduceMotion } from "react-native-reanimated";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "./components/AvalonAppBar";
import {
  AvalonSpaceInlineBar,
  AvalonSpaceInlineContent,
  AvalonSpaceInlineList,
} from "./AvalonSpaceInline";
import { useAvalonSpacePageQuery } from "@t3tools/client-runtime/avalon/react/avalonSpaceFocus";
import type { AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { AvalonSegmentedControl } from "./components/AvalonSegmentedControl";
import { AVALON_TASK_CHECK_MS, AvalonTaskCheck } from "./components/AvalonTaskCheck";
import { AvalonTasksUndoToast } from "./components/AvalonTasksUndoToast";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListSection } from "../../components/ui/ListSection";
import { NavigationRow } from "../../components/ui/NavigationRow";
import { useAvalonTaskChatsLive } from "./state/avalonTaskChatLive";
import { useAvalonTaskRowChat } from "./components/AvalonTaskDiscuss";
import { Notice } from "../../components/ui/Notice";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { connectionAtomRuntime } from "../../connection/runtime";
import { isAppActive } from "../../lib/appState";
import { avalonHostNowMs } from "@t3tools/client-runtime/avalon/avalonNow";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { appAtomRegistry } from "../../state/atom-registry";
import { avalonBarOneAdd, type AvalonBarAction } from "./avalonBarAdds";
import { avalonHaptics } from "./avalonHaptics";
import { avalonTaskReminders } from "@t3tools/client-runtime/avalon/avalonAttention";
import { AvalonAttentionHandled, AvalonAttentionItem } from "./AvalonAttention";
import { AvalonSearchHits } from "./components/AvalonSearchHits";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { avalonLines, useAvalonTextGrows } from "./components/avalonTextGrows";
import {
  avalonTabActions,
  avalonTabBar,
  useAvalonTab,
  avalonTabFoot,
} from "./components/AvalonTab";
import { useAvalonBottomInset } from "./components/AvalonScrollView";
import { useAvalonListPull } from "./components/useAvalonListPull";
import {
  AvalonTaskRow,
  AvalonTasksAllClear,
  AvalonWorkStaleNotice,
  AvalonWorkToggleRow,
  avalonCardCorners,
} from "./components/AvalonWorkPieces";
import { useAvalonViewerScope } from "./state/avalonChatOnly";
import { avalonClient } from "./state/avalonClient";
import { avalonTaskFeedback, avalonTaskShown } from "./state/avalonTaskFeedback";
import { avalonTaskLeftAtom, avalonTaskLeftFor } from "./state/avalonTaskLeft";
import { useAvalonOpenHit, useAvalonWorkLink } from "./state/avalonWorkLink";
import { useAvalonSearch } from "./state/useAvalonDocs";
import { useAvalonAttention, useAvalonAttentionHandle } from "./state/useAvalonAttention";
import { useAvalonHostAt } from "./state/useAvalonHost";
import { useAvalonTaskMenus } from "./state/useAvalonTaskMenus";
import { useAvalonTaskSteps } from "./state/useAvalonTaskSteps";
import {
  avalonWorkAnswersOf,
  avalonWorkLiveAtom,
  refreshAvalonWorkLive,
  useAvalonWorkChanges,
  type AvalonWorkChoices,
  type AvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";
import { useAvalonSectionNamed, useAvalonSectionOn, useAvalonShell } from "./state/useAvalonShell";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";

const TASK_LAYOUT = LinearTransition.duration(180).reduceMotion(ReduceMotion.System);

/** Task lists kept while their screen is away, so coming back reads nothing the stream brought. */
const avalonTaskLists = createAvalonListKeeper<AvalonWorkList, AvalonWorkListState>(Date.now);

/** What the Tasks search finds besides tasks, which the list itself already narrows to; deals are asked beside them. */
const ELSEWHERE = ["clients", "contacts", "projects", "docs"] as const;

/** New task, carrying the list's client or project; null where this viewer can't add one. */
export function useAvalonTasksAdd(
  target: AvalonWorkTarget,
  narrowed: Pick<AvalonWorkFilter, "party" | "project">,
): AvalonBarAction | null {
  const navigation = useNavigation();
  const { environmentId, orgId } = target;
  const canAdd = useAtomValue(avalonClient.workCreate.permissionAtom(environmentId));
  const link = avalonHostLink(useAvalonHostAt(environmentId));
  if (!canAdd) return null;
  return {
    accessibilityLabel: AVALON_WORK_NEW,
    same: "newTask",
    icon: "plus",
    primary: true,
    // Nothing can be saved without the host, so it waits greyed.
    disabled: link !== "connected",
    onPress: () =>
      navigation.navigate("AvalonWorkNew", {
        environmentId,
        orgId,
        ...(narrowed.party === null
          ? {}
          : { party: narrowed.party.key, partyName: narrowed.party.title }),
        ...(narrowed.project === null
          ? {}
          : { project: narrowed.project.key, projectName: narrowed.project.title }),
      }),
  };
}

/** Tasks, a screenful at a time: grouped by whose move, by one of its fields, or one project's. */
export function AvalonTasksList(
  props: AvalonWorkTarget & {
    readonly live: AvalonWorkLive;
    readonly stale: boolean;
    readonly directory: AvalonWorkDirectory;
    readonly title: string;
    /** A project's page goes back to where it was opened from; a tab has no Back. */
    readonly onBack?: () => void;
    /** What the list can be narrowed to; null on an older server, or inside a project. */
    readonly choices: AvalonWorkChoices | null;
    readonly initial: AvalonWorkFilter;
    /** A project's page: its summary heads the list, which stays narrowed to it. */
    readonly within?: {
      readonly header: React.ReactNode;
      readonly bar: Pick<React.ComponentProps<typeof AppBar>, "actions" | "menus">;
      /** False while the project's section is off: no New task under it. */
      readonly adds: boolean;
      /** Optional handle to scroll this list to a section in its header. */
      readonly listRef?: React.RefObject<LegendListRef | null>;
    };
    /** Rendered inside a Space: omits the legacy view switch and carries the Space's chrome. */
    readonly space?: {
      readonly inline?: boolean | undefined;
      readonly header?: React.ReactNode | undefined;
      readonly footer?: React.ReactNode | undefined;
      readonly menus?: ReadonlyArray<AppBarMenu> | undefined;
      readonly onRefresh?: (() => void) | undefined;
    };
  },
) {
  const navigation = useNavigation();
  const resolve = useMessages();
  const gt = useGT();
  const tab = useAvalonTab();
  const bottomInset = useAvalonBottomInset();
  const openRecord = useAvalonWorkLink();
  const openHit = useAvalonOpenHit(props);
  const { environmentId, orgId, live } = props;
  const { names } = props.directory;
  const canAnswer = useAtomValue(avalonClient.widgetAction.permissionAtom(environmentId));
  const canNudge = useAtomValue(avalonClient.workNudge.permissionAtom(environmentId));
  const canGive = useAtomValue(avalonClient.workAssign.permissionAtom(environmentId));
  const { state: changed, changes } = useAvalonWorkChanges(props);
  const hostEdits = avalonWorkHostEdits(live.summary);
  const updatePermission = avalonClient.workUpdate.permissionAtom(environmentId);
  const canChange = useAtomValue(updatePermission) && hostEdits;
  const now = new Date(avalonHostNowMs(useNowMinuteMs(), live.summary));
  const dueChoices = avalonWorkDueChoices(now, names.zone);
  const chatsLive = useAvalonTaskChatsLive(environmentId);
  const rowChat = useAvalonTaskRowChat(environmentId, orgId);
  const viewerAtom = avalonAccessMeAtom(connectionAtomRuntime, environmentId);
  const viewer = useAtomValue(viewerAtom)?.personId ?? null;
  const hostFilters = () =>
    avalonWorkHostEdits(
      appAtomRegistry
        .get(avalonWorkLiveAtom({ environmentId, orgId }))
        .pipe(AsyncResult.value, Option.getOrNull)?.summary ?? null,
    );
  const [kept] = useState(() =>
    avalonTaskLists.take(
      // A Space's list takes its text from the page, so it never hands that text to a Tasks home.
      `${environmentId}\u0000${orgId}\u0000${JSON.stringify(props.initial)}${props.space?.inline ? "\u0000space" : ""}`,
      (onChange) =>
        createAvalonWorkList({
          orgId,
          initial: props.initial,
          read: (input) =>
            runAvalonCommand(appAtomRegistry, avalonClient.workList, { environmentId, input }),
          onChange,
          now: Date.now,
          // The first counts are in before the list exists, and say which filters the host has.
          hostFilters,
          schedule: (run, ms) =>
            scheduleAvalonBounded({ delayMs: ms, maxRuns: 1 }, () => {
              run();
            }),
          rows: () =>
            appAtomRegistry
              .get(avalonWorkLiveAtom({ environmentId, orgId }))
              .pipe(AsyncResult.value, Option.getOrNull)?.rows ?? null,
        }),
      viewer,
    ),
  );
  const list = kept.list;
  const [resumed] = useState(() => avalonTaskLists.wasKept(kept));
  const [listState, setListState] = useState<AvalonWorkListState>(() =>
    resumed ? list.getState() : { ...AVALON_WORK_LIST_INITIAL, filter: props.initial },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the list's reads from the host when the screen shows (or catches a kept one up), and stops what is in flight when it leaves
  useEffect(() => {
    avalonTaskLists.show(kept, setListState);
    if (resumed) avalonTaskLists.resume(kept);
    else list.start();
    return () => avalonTaskLists.hide(kept);
  }, [kept, list, resumed]);
  const { seq: taskSeq, epoch: taskEpoch } = avalonWorkListsMark(live, AVALON_WORK_TASK_LISTS);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the list's reader the host's latest change number, and that the host is back, so it reads again only when the rows are behind
  useEffect(() => {
    if (!props.stale) list.changed({ seq: taskSeq, epoch: taskEpoch });
  }, [list, taskSeq, taskEpoch, props.stale]);

  const { filter } = listState;
  const link = avalonHostLink(useAvalonHostAt(environmentId));
  const shown = avalonListShown(listState, link);
  const scope = useAvalonViewerScope(environmentId);
  const overview = avalonWorkOverview(
    live.summary,
    filter,
    names,
    avalonTasksOnCount(listState.records, names.me),
  );
  const clientsOn = useAvalonSectionOn(environmentId, "clients");
  const shell = useAvalonShell(environmentId);
  const previousClientsOn = useRef(clientsOn);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- section saves do not change task sequence numbers
  useEffect(() => {
    if (previousClientsOn.current !== clientsOn) list.refresh();
    previousClientsOn.current = clientsOn;
  }, [clientsOn, list]);
  const apply = (record: AvalonRecord) => {
    const applied = avalonTaskShown(record, changed);
    if (clientsOn) return applied;
    const { party: _party, project: _project, ...task } = applied;
    return task;
  };
  const workAnswers = avalonWorkAnswersOf(props);
  const feedback = avalonTaskFeedback(
    changed,
    changes,
    names,
    workAnswers,
    () => list.getState().records,
  );
  const notice = feedback?.notice ?? null;
  const leftAt = useAtomValue(avalonTaskLeftAtom);
  const left = avalonTaskLeftFor(leftAt, props, viewer, canChange, workAnswers, listState.records);
  const forgetLeft = () => {
    if (appAtomRegistry.get(avalonTaskLeftAtom) === leftAt)
      appAtomRegistry.set(avalonTaskLeftAtom, null);
  };
  const undoLeave = () => {
    if (
      !kept.shown ||
      !left?.undo ||
      appAtomRegistry.get(avalonTaskLeftAtom) !== leftAt ||
      changes.getState().notice !== changed.notice ||
      changes.getState().pending[left.record.key] !== undefined
    )
      return;
    const current = avalonTaskLeftFor(
      leftAt,
      props,
      appAtomRegistry.get(viewerAtom)?.personId ?? null,
      canChange && appAtomRegistry.get(updatePermission) && hostFilters(),
      workAnswers,
      list.getState().records,
    );
    if (current?.undo) void changes.run(current.record, current.undo, names);
    forgetLeft();
  };
  const [ticks, setTicks] = useState<{
    filter: AvalonWorkFilter;
    rows: ReadonlyArray<AvalonTaskTicked<AvalonRecord>>;
  }>({ filter, rows: [] });
  const [checking, setChecking] = useState<ReadonlyArray<AvalonRecordKey>>([]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hold a burst of checks until the last one finishes, independently of the Undo window
  useEffect(() => {
    if (checking.length === 0) return;
    return scheduleAvalonBounded({ delayMs: AVALON_TASK_CHECK_MS + 60, maxRuns: 1 }, () =>
      setChecking([]),
    );
  }, [checking]);
  const held =
    ticks.filter !== filter
      ? []
      : ticks.rows.filter(({ item }) => {
          const saved = changed.answers[item.key];
          // Undo restores the original anchor until the host's list catches up with the reopened item.
          return (
            changed.pending[item.key] !== undefined ||
            checking.includes(item.key) ||
            (saved !== undefined &&
              saved.state !== "done" &&
              saved.rev > item.record.rev &&
              (saved.seq ?? 0) > (listState.seq ?? 0))
          );
        });
  // The answer can arrive before the stream drops the row. Only the short check holds it here.
  const records = avalonWorkShown(filter, listState.records, hostEdits)
    .map(apply)
    .filter(
      (record) =>
        filter.view === "closed" ||
        record.state !== "done" ||
        changed.answers[record.key]?.state !== "done",
    );
  // Mine and Team's totals and the Filter's "of": every task the reader sees, unnarrowed.
  const unnarrowed = avalonWorkOverview(
    live.summary,
    AVALON_WORK_DEFAULT_FILTER,
    names,
    avalonTasksOnCount(listState.records, names.me),
  );
  const counts = list.counts();
  const scopeTotals = avalonTasksScopeTotals(unnarrowed, counts, names.me, live.summary);
  // A project's own list is always its project's, so only the rest of the filter is a chip.
  const sheet = avalonTaskFilter({
    filter: props.within === undefined ? filter : { ...filter, party: null, project: null },
    overview,
    names,
    shown: listState.total,
    scope: props.within === undefined ? scopeTotals : null,
    of:
      props.within !== undefined
        ? null
        : (unnarrowed.chips.find(
            (chip) => chip.id === (filter.view === "closed" ? "closed" : "open"),
          )?.count ?? null),
  });
  const narrowed = sheet.chip;
  const ownerLevel = useAtomValue(avalonOwnerLevelAtom(connectionAtomRuntime, environmentId));
  const { within } = props;
  const pulse = useAvalonAttention({ environmentId, orgId }, within === undefined);
  const facts = avalonTasksDealFacts({ ownerLevel, names, now, pulse });
  const answers = useAvalonAttentionHandle({ environmentId, orgId });
  const reminders =
    within === undefined && avalonWorkByMove(filter)
      ? avalonTaskReminders(pulse, names, now)
      : null;
  // The same number the dock's Tasks badge shows (`useAvalonTasksNeedsYou`).
  const needsYou = avalonNeedsYouCount({
    counts:
      avalonWorkByMove(filter) && pulse?.tasksNeedsYou !== undefined
        ? { needsYou: pulse.tasksNeedsYou }
        : counts,
    dealFacts: facts.length,
  });
  const groupBy = avalonTasksGroupBy(filter);
  const searching = within === undefined && filter.text.trim() !== "";
  const [delegatedOpen, setDelegatedOpen] = useState(false);
  // A client, project or search keeps the decisions waiting on the reader there.
  const matchingFacts =
    within === undefined && !avalonWorkByMove(filter)
      ? avalonTasksDealFacts({ ownerLevel, names, now, pulse, filter })
      : [];
  const excludeMine = within === undefined && avalonTasksExcludeMine(filter);
  const visibleRecords =
    excludeMine && names.me !== null
      ? records.filter(
          (record) => !(record.owner._tag === "person" && record.owner.personId === names.me),
        )
      : records;
  // Team drops a whole heading with its last open row. Group by the row's original fields,
  // then draw the answer there until its check settles.
  const groupRows = (by: Exclude<typeof groupBy, "me">) => {
    const missing = held.filter(({ item }) => !visibleRecords.some((row) => row.key === item.key));
    const grouped = avalonTasksGroupedBy({
      records: missing.length
        ? [...visibleRecords, ...missing.map(({ item }) => item.record)]
        : visibleRecords,
      groupBy: by,
      summary: live.summary,
      names,
      now,
      excludeMine,
    });
    return missing.length
      ? grouped.map((item) =>
          item.type === "task" ? { ...item, record: apply(item.record) } : item,
        )
      : grouped;
  };
  const listed: ReadonlyArray<AvalonTasksItem<AvalonRecord>> =
    within === undefined &&
    (avalonWorkByMove(filter) || (!clientsOn && groupBy === "project" && !searching))
      ? avalonTasksByMove({
          records: visibleRecords,
          moves: list.moves(),
          held,
          counts,
          needsYou,
          ownerLevel,
          clientsOn,
          names,
          facts,
          read: listState.seq !== null,
          mine: avalonWorkByMove(filter),
          delegatedOpen,
        })
      : avalonTasksWithFacts(
          within === undefined && groupBy !== "me" && !searching
            ? groupRows(groupBy)
            : visibleRecords.map((record, index) => ({
                type: "task" as const,
                key: record.key,
                record,
                move: null,
                inProject: within !== undefined,
                first: index === 0,
                last: index === visibleRecords.length - 1,
              })),
          listState.seq === null ? [] : matchingFacts,
        );
  const items = shown !== "rows" ? [] : avalonTasksWithTicked(listed, held, apply);
  const act = async (key: AvalonRecordKey, action: AvalonWorkAction) => {
    const shown = items.find((item) => item.type === "task" && item.key === key);
    if (shown?.type !== "task" || changes.getState().pending[key] !== undefined) return;
    const tick = avalonTasksTick({ held, items, key, action, notice });
    if (tick.undo) return feedback?.undo?.();
    setTicks({ filter, rows: tick.ticked });
    if (!(await changes.run(shown.record, action, names))) return;
    if (action.type !== "state" || action.state !== "done") return;
    if (changes.getState().answers[key]?.state !== "done") return;
    if (
      !kept.shown ||
      !navigation.isFocused() ||
      !isAppActive() ||
      list.getState().filter !== filter
    )
      return;
    avalonHaptics.confirm();
    setChecking((keys) => [...keys, key]);
  };
  const sharedAbout = avalonTasksSharedAbout(
    items.flatMap((item) => (item.type === "task" ? [item.record] : [])),
  );
  const grouped = avalonTaskGroupedChip(within === undefined ? filter.groupBy : undefined);
  // One resting row under the header: Mine | Team, or once narrowed, the chips saying how (the
  // switch then lives in the Filter).
  const chipped = narrowed !== null || grouped !== null || filter.view === "closed";
  const scoped = avalonTasksScope(filter);
  const pickScope = (one: AvalonTasksScope) =>
    list.setFilter(avalonTasksScoped(filter, one, names.me));
  const nothing =
    filter.view === "waiting" && filter.text.trim() === ""
      ? {
          title: gt`No tasks marked waiting`,
          detail: scope.all
            ? gt`This filter shows tasks with the Waiting status.`
            : gt`Only tasks you can see are included.`,
          offerNew: false,
        }
      : avalonWorkNothing(filter, names, scope);
  const footer = avalonWorkListFooter(
    filter,
    records.length,
    listState.total,
    listState.more,
    hostEdits,
  );
  const newTask = useAvalonTasksAdd(props, filter);
  const add = within?.adds === false ? null : newTask;
  // The whole company's tasks also find clients, projects and docs, and say what needs you.
  const everywhere = within === undefined && !props.space?.inline;
  const canSearch = useAtomValue(avalonClient.search.permissionAtom(environmentId));
  const { state: matches, search } = useAvalonSearch(props, ELSEWHERE, true);
  const found =
    matches.loading || matches.failed || matches.text !== filter.text
      ? { ...matches, hits: null }
      : matches;
  const elsewhere = everywhere && searching && canSearch;
  const refresh = () => {
    refreshAvalonWorkLive({ environmentId, orgId });
    list.refresh();
    if (elsewhere) search.retry();
    props.space?.onRefresh?.();
  };
  const pull = useAvalonListPull(
    listState.loading || listState.refreshing || (elsewhere && found.loading),
    refresh,
  );
  useAvalonSpacePageQuery(props.space?.inline, filter.text, (text) =>
    list.setFilter({ ...list.getState().filter, text }),
  );
  const named = useAvalonSectionNamed(props.environmentId);
  const focused = useIsFocused();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reauthorize secondary matches when returning from a result or restoring a retained list
  useEffect(() => {
    if (!canSearch || !everywhere || !focused) return;
    const text = list.getState().filter.text;
    if (text) {
      search.setText(text);
      search.retry();
    }
    return search.suspend;
  }, [list, focused, search, everywhere, canSearch]);
  const steps = useAvalonTaskSteps({ environmentId, orgId });
  const base = { environmentId: String(environmentId), orgId: String(orgId) };
  const taskMenus = useAvalonTaskMenus(
    { environmentId, orgId },
    within === undefined ? "tasks" : "project",
  );
  const filterMenu = avalonWorkFilterMenu({
    overview,
    sheet,
    filter,
    everyone: within === undefined,
    groups: within === undefined,
    choices: within === undefined ? props.choices : null,
    records,
    named,
    scope:
      within === undefined ? { selected: scoped, totals: scopeTotals, onPick: pickScope } : null,
    onChange: (next) => list.setFilter(next),
  });
  const chatResult = within === undefined ? avalonChatAgreementResult(filter) : null;
  const barMenus = avalonTasksBarMenus({
    filterMenu,
    taskMenus,
    withinMenus: within?.bar.menus,
    inWithin: within !== undefined,
    spaceMenus: props.space?.menus,
  });
  const bar = avalonBarOneAdd({
    actions: [...(add === null ? [] : [add]), ...(within?.bar.actions ?? [])],
    menus: barMenus,
  });
  const inline = props.space?.inline;
  const Bar = inline ? AvalonSpaceInlineBar : AppBar;
  const Content = inline ? AvalonSpaceInlineContent : ScreenContent;
  const List = inline
    ? AvalonSpaceInlineList<AvalonTasksItem<AvalonRecord>>
    : AnimatedLegendList<AvalonTasksItem<AvalonRecord>>;
  return (
    <View collapsable={false} className={inline ? "-mx-4" : "flex-1 bg-screen"}>
      <Bar
        title={props.title}
        refresh={{
          accessibilityLabel: gt({ context: "button: reload the list" })`Refresh`,
          onPress: refresh,
        }}
        actions={avalonTabActions(inline ? null : tab, bar.actions)}
        menus={bar.menus}
        {...avalonTabBar(tab, {
          onBack: props.onBack ?? (() => navigation.goBack()),
          search: {
            compactToolbar: false,
            placement: "top",
            value: filter.text,
            onChangeText: (text) => {
              list.setFilter({ ...filter, text });
              if (everywhere && canSearch) search.setText(text);
            },
            placeholder: AVALON_WORK_SEARCH_PLACEHOLDER,
            closeAccessibilityLabel: gt`Close search`,
            clearAccessibilityLabel: gt`Clear search`,
          },
        })}
      />
      <Content surface="screen">
        {/* Hundreds of tasks stay cheap: only the rows in view mount. */}
        <List
          ref={within?.listRef}
          itemLayoutAnimation={TASK_LAYOUT}
          renderScrollComponent={NativeScrollView}
          {...pull}
          getItemType={(item) => item.type}
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingBottom: tab === null ? 96 + bottomInset : avalonTabFoot(tab.bottomClearance),
          }}
          data={items}
          keyExtractor={(item: AvalonTasksItem<AvalonRecord>) => item.key}
          extraData={[listState, changed, found, steps.status, needsYou, answers.busy, chatsLive]}
          estimatedItemSize={76}
          recycleItems
          onEndReached={() => void list.loadMore()}
          onEndReachedThreshold={0.5}
          ListHeaderComponent={
            // Room under the compact Mine/Team for its touch area: on Android the first row
            // below would take a tap there.
            <View
              className="gap-3 pt-2"
              style={{ paddingBottom: Platform.OS === "android" ? 8 : 0 }}
            >
              {within ? (
                within.header
              ) : props.space?.header ? (
                <View className="gap-5 px-4 pt-2">{props.space.header}</View>
              ) : null}
              {reminders === null ? null : (
                <View className="mx-4 overflow-hidden rounded-2xl bg-grouped-card">
                  <AvalonAttentionHandled {...reminders} handler={answers} />
                </View>
              )}
              {answers.problem === null ? null : (
                <Text className="px-4 py-2 text-sm text-danger-foreground">{answers.problem}</Text>
              )}
              {shown === "rows" && (props.stale || listState.stale) ? (
                <View className="px-4">
                  <AvalonWorkStaleNotice
                    environmentId={environmentId}
                    onRetry={refresh}
                    readAt={listState.readAt}
                  />
                </View>
              ) : null}
              {within === undefined && !inline && !chipped ? (
                <View className="px-4">
                  <AvalonSegmentedControl
                    options={(["mine", "team"] as const).map((one) => {
                      const total = scopeTotals[one];
                      return {
                        value: one,
                        label:
                          total === null
                            ? AVALON_TASK_FILTER[one]
                            : `${AVALON_TASK_FILTER[one]} ${total}`,
                        accessibilityLabel:
                          total === null
                            ? AVALON_TASK_FILTER[one]
                            : `${AVALON_TASK_FILTER[one]}, ${total}`,
                      };
                    })}
                    selected={scoped}
                    onSelect={pickScope}
                    size="compact"
                  />
                </View>
              ) : null}
              {!chipped ? null : (
                // One line that scrolls sideways, so Closed's results never wrap into a second row.
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  contentContainerClassName="gap-2 px-4"
                >
                  {grouped === null ? null : (
                    <Chip
                      label={grouped}
                      selected
                      trailingIcon="xmark"
                      accessibilityLabel={`${grouped}. ${AVALON_WORK_HOME.clearFilter}`}
                      onPress={() => list.setFilter({ ...filter, groupBy: "person" })}
                    />
                  )}
                  {narrowed === null ? null : (
                    <Chip
                      label={narrowed}
                      selected
                      trailingIcon="xmark"
                      accessibilityLabel={
                        // The switch is in the Filter while this row stands in for it.
                        (within === undefined ? `${AVALON_TASK_FILTER[scoped]}. ` : "") +
                        gt`Showing ${{ narrowed }}. ${{ clear: AVALON_WORK_HOME.clearFilter }}`
                      }
                      onPress={() =>
                        list.setFilter({
                          ...avalonWorkFilterCleared(filter),
                          // A project's own list stays its project's.
                          ...(within === undefined
                            ? {}
                            : { party: filter.party, project: filter.project }),
                        })
                      }
                    />
                  )}
                  {filter.view !== "closed"
                    ? null
                    : AVALON_CLOSED_RESULTS.map(({ id, label }) => (
                        <Chip
                          key={id}
                          selected={(filter.result ?? "both") === id}
                          label={resolve(label)}
                          onPress={() => list.setFilter({ ...filter, result: id })}
                        />
                      ))}
                </ScrollView>
              )}
              {chatResult ? (
                <AvalonChatPromises
                  key={chatResult}
                  environmentId={environmentId}
                  orgId={orgId}
                  result={chatResult}
                />
              ) : null}
              {feedback === null || feedback.undo !== null ? null : (
                <View className="px-4">
                  <Notice
                    message={feedback.text}
                    tone={feedback.notice.kind === "failed" ? "danger" : "default"}
                    onDismiss={feedback.dismiss}
                  />
                </View>
              )}
            </View>
          }
          ListEmptyComponent={
            visibleRecords.length > 0 || items.length > 0 ? null : (
              <View className="px-4 pt-4">
                {shown === "offline" ? (
                  <EmptyState variant="plain" {...avalonWorkOffline("tasks")} />
                ) : shown === "loading" ? (
                  <View
                    className="items-center py-6"
                    accessible
                    accessibilityRole="progressbar"
                    accessibilityLabel={gt`Loading tasks`}
                  >
                    <AppActivityIndicator />
                  </View>
                ) : shown === "failed" ? (
                  <AvalonLoadFailed
                    title={AVALON_WORK_LOAD_FAILED}
                    cause={listState.failed}
                    onRetry={list.refresh}
                  />
                ) : inline && searching ? (
                  <Text textRole="footnote" className="text-foreground-muted">
                    {nothing.title}
                  </Text>
                ) : elsewhere && (found.hits?.length ?? 0) > 0 ? null : (
                  <EmptyState
                    variant="plain"
                    title={nothing.title}
                    detail={nothing.detail}
                    {...(nothing.offerNew && add !== null
                      ? {
                          action: (
                            <Button tone="primary" label={AVALON_WORK_NEW} onPress={add.onPress} />
                          ),
                        }
                      : {})}
                  />
                )}
              </View>
            )
          }
          ListFooterComponent={
            <>
              {footer === null ? null : (
                <View className="items-start gap-2 px-5 py-4">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {listState.moreFailed ? resolve(AVALON_MORE_FAILED) : footer}
                  </Text>
                  <Button
                    tone="secondary"
                    size="compact"
                    label={listState.moreFailed ? resolve(AVALON_RETRY) : gt`Show more`}
                    loading={listState.loadingMore}
                    disabled={listState.loadingMore}
                    onPress={() => void list.loadMore()}
                  />
                </View>
              )}
              {searching && canSearch ? (
                <View className="items-start gap-1 px-5 pt-4">
                  <Button
                    tone="secondary"
                    size="compact"
                    label={AVALON_TASKS.searchAll(filter.text.trim())}
                    onPress={() =>
                      navigation.dispatch(
                        StackActions.push("AvalonSearch", { ...base, text: filter.text.trim() }),
                      )
                    }
                  />
                  {!inline && (
                    <Text textRole="footnote" className="text-foreground-muted">
                      {AVALON_TASKS.searchAllNote}
                    </Text>
                  )}
                </View>
              ) : null}
              {elsewhere ? (
                <View className="gap-2 pt-4">
                  <View className="px-4">
                    <ListSection
                      title={
                        clientsOn
                          ? named(AVALON_WORK_HOME.elsewhere)
                          : AVALON_WORK_HOME.elsewhereDocs
                      }
                    >
                      <AvalonWorkToggleRow
                        label={AVALON_SEARCH.includeClosed}
                        value={found.closed}
                        onValueChange={search.setClosed}
                      />
                    </ListSection>
                  </View>
                  <AvalonSearchHits
                    // A task found, or the list's own "Nothing matches", answers already.
                    quietWhenNone
                    state={found}
                    scope={scope}
                    shell={shell}
                    onRetry={search.retry}
                    onOpen={openHit}
                  />
                </View>
              ) : null}
              {props.space?.footer ? (
                <View className="gap-5 px-4 pt-5">{props.space.footer}</View>
              ) : null}
            </>
          }
          renderItem={({ item }: { item: AvalonTasksItem<AvalonRecord> }) => {
            switch (item.type) {
              case "heading":
                return (
                  <AvalonTasksHeading
                    item={item}
                    onFold={() => setDelegatedOpen((open) => !open)}
                    onOpenProject={(project) =>
                      openRecord("AvalonProject", { ...base, project: project.key })
                    }
                  />
                );
              case "clear":
                return <AvalonTasksAllClear />;
              case "done":
                return (
                  <AvalonTasksDoneRow
                    count={item.count}
                    onPress={() => list.setFilter({ ...filter, view: "closed", result: "both" })}
                  />
                );
              case "foot":
                return (
                  <Text textRole="footnote" className="px-5 pt-2.5 text-foreground-muted">
                    {item.text}
                  </Text>
                );
              case "fact":
                return (
                  <View
                    className="mx-4 overflow-hidden border-continuous bg-grouped-card"
                    style={avalonCardCorners(item.first, item.last)}
                  >
                    {item.first ? null : <View className="ml-12 h-px bg-border-subtle" />}
                    <AvalonAttentionItem
                      environmentId={environmentId}
                      orgId={orgId}
                      row={item.row}
                      names={names}
                      handler={answers}
                      onOpen={(to) =>
                        to.type === "record"
                          ? openRecord("AvalonWorkItem", { ...base, task: to.key })
                          : undefined
                      }
                    />
                  </View>
                );
              case "task": {
                const { record } = item;
                const step = avalonTaskStep(record, item.move, names, undefined, resolve);
                const shown =
                  step?.kind === "nudge" && steps.nudged.has(record.key)
                    ? { ...step, nudged: true }
                    : step;
                return (
                  <AvalonTaskRow
                    row={avalonWorkRow(
                      record,
                      names,
                      now,
                      item.inProject ? { ...filter, project: record.project ?? null } : filter,
                    )}
                    line={avalonTaskLine(record, names, now, {
                      inProject: item.inProject,
                      quietNoDate:
                        (step !== null && step.kind !== "told") || item.move?.under === "noDate",
                      ownList: within === undefined,
                      sharedAbout,
                    })}
                    avatar={avalonWorkAvatar(record.owner)}
                    step={shown}
                    status={avalonTaskStepStatusShown(steps.status[record.key], shown)}
                    first={item.first}
                    last={item.last}
                    confirmation={
                      item.ticked && checking.includes(item.key) ? (
                        <AvalonTaskCheck key={item.key} />
                      ) : null
                    }
                    saving={changed.pending[item.key] !== undefined}
                    onPress={() => openRecord("AvalonWorkItem", { ...base, task: item.key })}
                    onAct={canChange ? (action) => void act(item.key, action) : null}
                    onChoose={
                      canAnswer && shown !== null && shown.kind !== "nudge" && shown.kind !== "told"
                        ? (optionId) => steps.choose(record.key, shown, optionId)
                        : null
                    }
                    onOpenCard={() =>
                      shown !== null && shown.kind !== "nudge" && shown.kind !== "told"
                        ? openRecord("AvalonChat", {
                            ...base,
                            chatId: shown.card.chatId,
                            message: shown.card.messageId,
                          })
                        : undefined
                    }
                    onNudge={() => (canNudge ? steps.nudge(record.key) : undefined)}
                    onGive={() =>
                      navigation.navigate("AvalonWorkAssign", { ...base, task: record.key })
                    }
                    {...(canChange || canGive
                      ? {
                          menu: avalonTaskRowMenu({
                            record,
                            now,
                            zone: names.zone,
                            edit: canChange,
                            give: canGive,
                            dueChoices,
                          }),
                          onMenu: (pick: AvalonWorkAction | "give") =>
                            pick === "give"
                              ? navigation.navigate("AvalonWorkAssign", {
                                  ...base,
                                  task: record.key,
                                })
                              : void act(item.key, pick),
                        }
                      : {})}
                    discussion={rowChat(record.key, record.discussion)}
                  />
                );
              }
            }
          }}
        />
      </Content>
      {left === null || (notice !== null && notice.undo !== null) ? null : (
        <AvalonTasksUndoToast
          key={`left:${viewer}:${left.record.key}:${left.record.rev}`}
          text={left.text}
          bottom={inline ? null : (tab?.bottomClearance ?? bottomInset) + 12}
          onUndo={left.undo === null ? null : undoLeave}
          onDismiss={forgetLeft}
        />
      )}
      {feedback === null || feedback.undo === null ? null : (
        <AvalonTasksUndoToast
          key={feedback.key}
          text={feedback.text}
          bottom={inline ? null : (tab?.bottomClearance ?? bottomInset) + 12}
          onUndo={canChange ? feedback.undo : null}
          onDismiss={feedback.dismiss}
        />
      )}
    </View>
  );
}

/** A group's heading: its name and the host's count; a project's opens the project. */
function AvalonTasksHeading(props: {
  readonly item: Extract<AvalonTasksItem<AvalonRecord>, { readonly type: "heading" }>;
  readonly onOpenProject: (project: { readonly key: string; readonly title: string }) => void;
  /** Opens or folds a heading that folds (`item.fold`). */
  readonly onFold: () => void;
}) {
  const gt = useGT();
  const { item } = props;
  const { project } = item;
  const grows = useAvalonTextGrows();
  const title = item.key === "group:waiting" ? gt`With teammates` : item.title;
  const body = (
    <View className={cn("min-w-0 flex-row items-baseline gap-1.5", !grows && "flex-1")}>
      <Text
        textRole="headline"
        numberOfLines={avalonLines(1, grows)}
        className="shrink text-foreground"
      >
        {title}
      </Text>
      {item.count === null ? null : (
        <Text textRole="body" className="text-foreground-muted">
          {item.count}
        </Text>
      )}
      {project === null && item.fold === undefined ? null : (
        <SymbolView
          name={item.fold?.open === true ? "chevron.down" : "chevron.right"}
          size={12}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      )}
    </View>
  );
  const aside =
    item.aside === null ? null : (
      <Text
        textRole="footnote"
        numberOfLines={avalonLines(1, grows)}
        className={cn("text-foreground-muted", !grows && "shrink-0")}
      >
        {item.aside}
      </Text>
    );
  if (item.fold !== undefined)
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[title, item.count].filter((part) => part !== null).join(", ")}
        accessibilityState={{ expanded: item.fold.open }}
        accessibilityHint={item.fold.open ? AVALON_TASKS.hideDelegated : AVALON_TASKS.showDelegated}
        onPress={props.onFold}
        className="flex-row items-baseline px-5 pt-5 pb-2 active:opacity-60"
      >
        {body}
      </Pressable>
    );
  return project === null ? (
    <View className={cn("px-5 pt-5 pb-2", grows ? "gap-0.5" : "flex-row items-baseline gap-3")}>
      {body}
      {aside}
    </View>
  ) : (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[item.title, item.count, item.aside]
        .filter((part) => part !== null)
        .join(", ")}
      accessibilityHint={gt`Opens the project`}
      onPress={() => props.onOpenProject(project)}
      className={cn(
        "px-5 pt-5 pb-2 active:opacity-60",
        grows ? "gap-0.5" : "flex-row items-baseline gap-3",
      )}
    >
      {body}
      {aside}
    </Pressable>
  );
}

/** Done in the last 14 days, as one row that shows them. */
function AvalonTasksDoneRow(props: { readonly count: number; readonly onPress: () => void }) {
  return (
    <View className="px-4 pt-5">
      <ListSection>
        <NavigationRow
          title={AVALON_TASKS.done}
          leading={
            <SymbolView
              name="checkmark.circle"
              size={20}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          }
          trailing={
            <View className="flex-row items-center gap-1.5">
              <Text textRole="body" className="text-foreground-muted">
                {props.count}
              </Text>
              <SymbolView
                name="chevron.right"
                size={13}
                tintColorClassName="accent-chevron"
                type="monochrome"
              />
            </View>
          }
          onPress={props.onPress}
        />
      </ListSection>
    </View>
  );
}

export function avalonTasksBarMenus(input: {
  readonly filterMenu: AppBarMenu;
  readonly taskMenus: ReadonlyArray<AppBarMenu>;
  readonly withinMenus?: ReadonlyArray<AppBarMenu> | undefined;
  readonly inWithin: boolean;
  readonly spaceMenus?: ReadonlyArray<AppBarMenu> | undefined;
}): ReadonlyArray<AppBarMenu> {
  if (input.inWithin) return [input.filterMenu, ...(input.withinMenus ?? [])];
  const spaceMenus = (input.spaceMenus ?? []).filter((menu) => menu.items.length > 0);
  if (input.taskMenus.length === 0) return [input.filterMenu, ...spaceMenus];
  const spaceOverflow = spaceMenus.find((menu) => menu.icon === "ellipsis");
  const extraSpaceMenus = spaceMenus.filter((menu) => menu !== spaceOverflow);
  return [
    ...input.taskMenus.map((menu, index) => ({
      ...menu,
      items: [
        {
          id: "filter",
          title: input.filterMenu.title,
          icon:
            typeof input.filterMenu.icon === "string"
              ? input.filterMenu.icon
              : input.filterMenu.icon.ios,
          items: input.filterMenu.items,
        },
        ...menu.items,
        ...(index === 0 && spaceOverflow !== undefined
          ? [
              {
                id: `space:${spaceOverflow.title}`,
                title: spaceOverflow.title,
                items: spaceOverflow.items,
              },
            ]
          : []),
      ],
    })),
    ...extraSpaceMenus,
  ];
}

/**
 * Tasks' one Filter: Open or Done, Only show one view, who has it, which client or project,
 * Team's grouping, then how many of how many it shows, and Reset.
 */
function avalonWorkFilterMenu(props: {
  readonly overview: AvalonWorkOverview;
  readonly sheet: ReturnType<typeof avalonTaskFilter>;
  readonly filter: AvalonWorkFilter;
  /** Whether who has what is offered, which a project's own list leaves out. */
  readonly everyone: boolean;
  /** Whether Group by is offered, which a project's own list leaves out. */
  readonly groups: boolean;
  readonly choices: AvalonWorkChoices | null;
  /** The rows in view, whose projects the Filter offers too. */
  readonly records: ReadonlyArray<AvalonRecord>;
  readonly named: (text: string) => string;
  /** Mine | Team, which a project's own list leaves out. */
  readonly scope: {
    readonly selected: AvalonTasksScope;
    readonly totals: Record<AvalonTasksScope, number | null>;
    readonly onPick: (scope: AvalonTasksScope) => void;
  } | null;
  readonly onChange: (filter: AvalonWorkFilter) => void;
}) {
  const { overview, sheet, filter, choices, scope, onChange } = props;
  const pickMenu = (
    id: string,
    title: string,
    all: string,
    held: AvalonWorkRef | null,
    refs: ReadonlyArray<AvalonWorkRef>,
    pick: (ref: AvalonWorkRef | null) => AvalonWorkFilter,
  ): ReadonlyArray<AppBarMenuItem> =>
    refs.length === 0 && held === null
      ? []
      : [
          {
            id,
            title,
            items: [
              {
                id: `${id}:all`,
                title: all,
                selected: held === null,
                onPress: () => onChange(pick(null)),
              },
              ...refs.map((ref) => ({
                id: `${id}:${ref.key}`,
                title: ref.title,
                selected: ref.key === held?.key,
                onPress: () => onChange(pick(ref)),
              })),
            ],
          },
        ];
  const groupBy = avalonTasksGroupBy(filter);
  return {
    title: AVALON_WORK_HOME.filter,
    icon: "line.3.horizontal.decrease.circle" as const,
    items: [
      ...(scope === null
        ? []
        : [
            {
              id: "scope",
              title: AVALON_TASK_FILTER.scope,
              inline: true,
              items: (["mine", "team"] as const).map((one) => {
                const total = scope.totals[one];
                return {
                  id: `scope:${one}`,
                  title:
                    total === null
                      ? AVALON_TASK_FILTER[one]
                      : `${AVALON_TASK_FILTER[one]} (${total})`,
                  selected: scope.selected === one,
                  onPress: () => scope.onPick(one),
                };
              }),
            },
          ]),
      {
        id: "status",
        // Untitled, the iOS toolbar would head the group with its items' labels run together.
        title: "",
        inline: true,
        items: sheet.status.map((one) => ({
          id: `status:${one.id}`,
          title: one.count === null ? one.label : `${one.label} (${one.count})`,
          selected: one.selected,
          onPress: () => onChange(one.next),
        })),
      },
      ...(sheet.only.length === 0
        ? []
        : [
            {
              id: "only",
              title: AVALON_TASK_FILTER.only,
              inline: true,
              items: sheet.only.map((one) => ({
                id: `only:${one.id}`,
                title: one.count === null ? one.label : `${one.label} (${one.count})`,
                selected: one.selected,
                onPress: () => onChange(one.next),
              })),
            },
          ]),
      {
        id: "more",
        title: "",
        inline: true,
        items: [
          ...(choices === null
            ? []
            : [
                ...pickMenu(
                  "client",
                  props.named(AVALON_WORK_HOME.byClient),
                  props.named(AVALON_WORK_HOME.allClients),
                  filter.party,
                  choices.clients,
                  (party) => ({ ...filter, party }),
                ),
                ...pickMenu(
                  "project",
                  AVALON_WORK_HOME.byProject,
                  AVALON_WORK_HOME.allProjects,
                  filter.project,
                  avalonTaskFilterProjects(choices.projects, props.records),
                  (project) => ({ ...filter, project }),
                ),
              ]),
          ...(!props.everyone || overview.owners.length === 0
            ? []
            : [
                {
                  id: "owner",
                  title: AVALON_WORK_HOME.owner,
                  items: [
                    {
                      id: "owner:all",
                      title: AVALON_WORK_HOME.everyone,
                      selected: filter.owner === null,
                      onPress: () => onChange({ ...filter, owner: null }),
                    },
                    ...overview.owners.map((owner) => ({
                      id: `owner:${owner.key}`,
                      title: owner.name,
                      subtitle: owner.line,
                      selected: avalonWorkOwnerSelected(filter, owner.owner),
                      onPress: () => onChange({ ...filter, owner: owner.owner }),
                    })),
                  ],
                },
              ]),
          // Mine is always by whose move it is; Team groups by person or another way.
          ...(!props.groups || groupBy === "me"
            ? []
            : [
                {
                  id: "group",
                  title: AVALON_TASKS.groupBy,
                  items: AVALON_TASK_GROUP_BY.filter((one) => one.id !== "me").map((one) => ({
                    id: `group:${one.id}`,
                    title: one.label,
                    selected: one.id === groupBy,
                    onPress: () => onChange({ ...filter, groupBy: one.id }),
                  })),
                },
              ]),
        ],
      },
      {
        id: "count",
        title: "",
        inline: true,
        items: [
          ...(sheet.showing === null
            ? []
            : [{ id: "count:showing", title: sheet.showing, disabled: true, onPress: () => {} }]),
          {
            id: "count:reset",
            title: AVALON_TASK_FILTER.reset,
            disabled: sheet.reset === null,
            onPress: () => {
              if (sheet.reset !== null) onChange(sheet.reset);
            },
          },
        ],
      },
    ],
  };
}
