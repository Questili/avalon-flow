import { SpaceWorkTools, useSpaceWorkQuery, type WorkTools } from "./space/SpaceWorkTools";
import { avalonChatAgreementResult } from "@t3tools/client-runtime/avalon/react/avalonAgreementHooks";
import { AvalonChatPromises } from "./AvalonChatPromises";
import { msg } from "gt-react";
import { AVALON_CLOSED_RESULTS } from "@t3tools/client-runtime/avalon/avalonWork";
import { useMessages } from "gt-react";
import { avalonAccessMeAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { AVALON_PROMISES } from "@t3tools/client-runtime/avalon/avalonPromises";
import { connectionAtomRuntime } from "../connection/runtime";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { useAvalonHostAt } from "./useAvalonHost";
import { useAvalonOwnerLevel, useAvalonViewerScope } from "./useAvalonOwnerLevel";
import { AVALON_MORE_FAILED, AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_TASK_FILTER,
  AVALON_TASK_GROUP_BY,
  avalonTaskFilter,
  avalonTasksExcludeMine,
  avalonTasksScope,
  avalonTasksScoped,
  avalonTasksScopeTotals,
  type AvalonTasksScope,
  avalonTaskFilterProjects,
  AVALON_TASKS,
  avalonNeedsYouCount,
  avalonTaskGroupedChip,
  avalonTaskLine,
  avalonTasksOnCount,
  avalonTaskStep,
  avalonTaskRowStep,
  avalonTasksSharedAbout,
  avalonTaskStepStatusShown,
  avalonTasksByMove,
  avalonTasksDealFacts,
  avalonTasksGroupBy,
  avalonTasksGroupedBy,
  avalonTasksTick,
  avalonTasksTickedShown,
  avalonTasksWithFacts,
  avalonTasksWithTicked,
  type AvalonTaskTicked,
  type AvalonTaskLine,
  type AvalonTaskStep,
  type AvalonTasksItem,
} from "@t3tools/client-runtime/avalon/avalonTasksList";
import {
  AVALON_WORK_LOAD_FAILED,
  AVALON_WORK_NEW,
  AVALON_WORK_SEARCH_PLACEHOLDER,
  avalonWorkByMove,
  avalonWorkHostEdits,
  avalonWorkListFooter,
  avalonWorkNothing,
  avalonWorkOffline,
  AVALON_WORK_DEFAULT_FILTER,
  avalonWorkOverview,
  avalonWorkRow,
  avalonWorkSameFilter,
  avalonWorkShown,
  type AvalonTaskGroupBy,
  type AvalonWorkFilter,
  type AvalonWorkNames,
  type AvalonWorkOverview,
  type AvalonWorkRef,
  type AvalonWorkRowView,
} from "@t3tools/client-runtime/avalon/avalonWork";
import {
  AVALON_WORK_COPY,
  avalonWorkApplied,
  avalonWorkListNotice,
  avalonWorkNoticeLine,
  type AvalonWorkAction,
  type AvalonWorkNotice as AvalonWorkNoticeState,
  AVALON_UNDO_MS,
} from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import {
  AVALON_WORK_LIST_INITIAL,
  createAvalonListKeeper,
  createAvalonWorkList,
  avalonListShown,
  type AvalonWorkList,
  type AvalonWorkListState,
} from "@t3tools/client-runtime/avalon/avalonWorkList";
import {
  AVALON_WORK_HOME,
  avalonWorkFilterCleared,
  avalonWorkFilterLabel,
  avalonWorkOwnerSelected,
} from "@t3tools/client-runtime/avalon/avalonWorkHome";
import {
  AVALON_WORK_TASK_LISTS,
  avalonWorkListsMark,
  type AvalonWorkLive,
} from "@t3tools/client-runtime/avalon/avalonWorkStream";
import { AvalonRecordKey, type AvalonRecord } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import {
  BellIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  FileTextIcon,
  FlagIcon,
  MessageSquareTextIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useAvalonSectionNamed, useAvalonSectionOn } from "./useAvalonShell";
import { Alert, AlertAction, AlertDescription } from "../components/ui/alert";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { toastManager } from "../components/ui/toast";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useStableCallback } from "../hooks/useStableCallback";
import { cn } from "../lib/utils";
import { AVALON_TOUCH_HIT } from "./avalonTouchHit";
import {
  SPACE_RAISED,
  SPACE_ROW_STATES,
  SpaceCount,
  SpaceHeading,
  SpaceRowSkeletons,
  spaceSegment,
} from "./space/surfaces";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  AvalonFilter,
  AvalonWorkNotice,
  type AvalonFilterGroup,
  AvalonLoadFailed,
  AvalonWorkStaleLine,
} from "./AvalonWorkParts";
import { avalonTaskReminders } from "@t3tools/client-runtime/avalon/avalonAttention";
import { AvalonAttentionHandled, AvalonAttentionItem } from "./AvalonAttention";
import { AvalonAvatar } from "./AvalonAvatar";
import { AVALON_TASK_LEAD_TONE, AVALON_TASK_ROW_OPEN, AvalonTaskTick } from "./AvalonTaskRowParts";
import { AvalonTaskRowChat, useAvalonOpenTaskChat } from "./AvalonTaskDiscuss";
import { AvalonPagedList } from "./AvalonPagedList";
import { avalonClient } from "./avalonClient";
import { avalonKeepFocus } from "./avalonFocus";
import { pressAvalonTask, useAvalonOpenTaskRow } from "./avalonNextCode";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonAttention, useAvalonAttentionHandle } from "./useAvalonAttention";
import { useAvalonTaskSteps, type AvalonTaskStepStatus } from "./useAvalonTaskSteps";
import {
  avalonWorkLiveAtom,
  type AvalonWorkChangesHandle,
  type AvalonWorkChoices,
  type AvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./useAvalonWork";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";

/** Task lists kept while their screen is away, so coming back reads nothing the stream brought. */
const avalonTaskLists = createAvalonListKeeper<AvalonWorkList, AvalonWorkListState>(Date.now);

/** How Tasks groups, kept on this device as the phone keeps it. */
const GROUP_BY_KEY = "avalon:tasks:groupBy";
const GroupBySchema = Schema.Literals(["me", "project", "person", "due", "status"]);

/** A project's heading in Tasks, which opens the project. */
function ProjectHeading(props: {
  readonly title: string;
  readonly project: AvalonRecordKey;
  readonly onOpen: (key: AvalonRecordKey) => void;
}) {
  return (
    <h3 className="-ms-2 min-w-0">
      <Button size="xs" variant="ghost" onClick={() => props.onOpen(props.project)}>
        <span className="truncate text-sm font-semibold text-foreground">{props.title}</span>
      </Button>
    </h3>
  );
}

/**
 * Tasks as a list: all of Work grouped by whose move each is (or by one of its own fields), or one
 * project's under that project's own summary. Hundreds stay cheap: only the rows in view mount.
 */
export function AvalonWorkTaskList(
  props: AvalonWorkTarget & {
    readonly live: AvalonWorkLive;
    readonly stale: boolean;
    readonly directory: AvalonWorkDirectory;
    readonly changes: AvalonWorkChangesHandle;
    readonly openKey: AvalonRecordKey | null;
    readonly onOpen: (key: AvalonRecordKey) => void;
    /** A project's heading opens the project; absent where headings stay plain. */
    readonly onOpenProject?: (key: AvalonRecordKey) => void;
    readonly onAdd: (() => void) | null;
    /** Where the list starts: everything, or narrowed to a client or a project. */
    readonly initial: AvalonWorkFilter;
    /** The clients and projects to narrow to; null on a host without them. */
    readonly choices: AvalonWorkChoices | null;
    /** On a project's page the list is only that project's, under the project's own summary. */
    readonly within?: "project";
    readonly header?: React.ReactNode;
    readonly inline?: boolean;
    readonly spaceTools?: WorkTools;
    /** Opens the one search box over every Space with these words; this list stays as it is. */
    readonly onSearchAll?: (text: string) => void;
  },
) {
  const { environmentId, orgId, live, within } = props;
  const resolve = useMessages();
  const navigate = useNavigate();
  const scope = useAvalonViewerScope(environmentId);
  const named = useAvalonSectionNamed(environmentId);
  const { names } = props.directory;
  const { state: changed, changes } = props.changes;
  const hostEdits = avalonWorkHostEdits(live.summary);
  const canChange =
    useAtomValue(avalonClient.workUpdate.permissionAtom(environmentId)) && hostEdits;
  const canAnswer = useAtomValue(avalonClient.widgetAction.permissionAtom(environmentId));
  const canNudge = useAtomValue(avalonClient.workNudge.permissionAtom(environmentId));
  const openTaskChat = useAvalonOpenTaskChat({ environmentId, orgId });
  const now = new Date(useNowMinuteMs());
  const [savedGroupBy, saveGroupBy] = useLocalStorage<AvalonTaskGroupBy, AvalonTaskGroupBy>(
    GROUP_BY_KEY,
    avalonTasksGroupBy({}),
    GroupBySchema,
  );
  // All of Work groups; a project's own list stays one list.
  const [initial] = useState(() =>
    // A list opened narrowed to a record says its own grouping (Team); otherwise the one kept.
    within === undefined
      ? { ...props.initial, groupBy: props.initial.groupBy ?? savedGroupBy }
      : props.initial,
  );
  const viewer =
    useAtomValue(avalonAccessMeAtom(connectionAtomRuntime, environmentId))?.personId ?? null;
  const [kept] = useState(() =>
    avalonTaskLists.take(
      `${environmentId}\u0000${orgId}\u0000${JSON.stringify(initial)}`,
      (onChange) =>
        createAvalonWorkList({
          orgId,
          initial,
          read: (input) =>
            runAvalonCommand(appAtomRegistry, avalonClient.workList, { environmentId, input }),
          onChange,
          now: Date.now,
          // The first counts are in before the list exists, and say which filters the host has.
          hostFilters: () =>
            avalonWorkHostEdits(
              appAtomRegistry
                .get(avalonWorkLiveAtom({ environmentId, orgId }))
                .pipe(AsyncResult.value, Option.getOrNull)?.summary ?? null,
            ),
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
    resumed ? list.getState() : { ...AVALON_WORK_LIST_INITIAL, filter: initial },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the list's reads from the host when the page shows (or catches a kept one up), and stops what is in flight when it leaves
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
  useSpaceWorkQuery(props.spaceTools, list, filter.text);
  const shown = avalonListShown(listState, avalonHostLink(useAvalonHostAt(environmentId)));
  const setFilter = (next: AvalonWorkFilter) => {
    if (next.groupBy !== undefined && next.groupBy !== filter.groupBy) saveGroupBy(next.groupBy);
    list.setFilter(next);
  };
  // Back where the page opened the list, its client or project kept, in the same grouping.
  const restarted = (text: string): AvalonWorkFilter => ({
    ...initial,
    text,
    ...(filter.groupBy === undefined ? {} : { groupBy: filter.groupBy }),
  });
  const narrowed = avalonWorkSameFilter(restarted(filter.text), filter)
    ? null
    : avalonWorkFilterLabel(filter, names);
  // The host counts each task under its holder; the reader's own row counts what they are on too.
  const overview = avalonWorkOverview(
    live.summary,
    filter,
    names,
    avalonTasksOnCount(listState.records, names.me),
  );
  // Mine and Team's totals and the Filter's "of": every task the reader sees, unnarrowed.
  const unnarrowed = avalonWorkOverview(
    live.summary,
    AVALON_WORK_DEFAULT_FILTER,
    names,
    avalonTasksOnCount(listState.records, names.me),
  );
  const clientsOn = useAvalonSectionOn(environmentId, "clients");
  const previousClientsOn = useRef(clientsOn);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- section saves do not change task sequence numbers
  useEffect(() => {
    if (previousClientsOn.current !== clientsOn) list.refresh();
    previousClientsOn.current = clientsOn;
  }, [clientsOn, list]);
  const records = avalonWorkShown(filter, listState.records, hostEdits).map((record) => {
    const applied = avalonWorkApplied(record, changed);
    if (clientsOn) return applied;
    const { party: _party, project: _project, ...task } = applied;
    return task;
  });
  const ownerLevel = useAvalonOwnerLevel(environmentId);
  const pulse = useAvalonAttention({ environmentId, orgId }, within === undefined);
  const facts = avalonTasksDealFacts({ ownerLevel, names, now, pulse });
  const counts = list.counts();
  // The same number the nav's Tasks count shows (`useAvalonTasksNeedsYou`).
  const needsYou = avalonNeedsYouCount({
    counts:
      avalonWorkByMove(filter) && pulse?.tasksNeedsYou !== undefined
        ? { needsYou: pulse.tasksNeedsYou }
        : counts,
    dealFacts: facts.length,
  });
  const groupBy = avalonTasksGroupBy(filter);
  const searching = within === undefined && filter.text.trim() !== "";
  const notice = avalonWorkListNotice(changed, props.openKey);
  const [ticked, setTicked] = useState<ReadonlyArray<AvalonTaskTicked<AvalonRecord>>>([]);
  const [delegatedOpen, setDelegatedOpen] = useState(false);
  const held = avalonTasksTickedShown(ticked, changed, notice);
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
            ? avalonTasksGroupedBy({
                records: visibleRecords,
                groupBy,
                summary: live.summary,
                names,
                now,
                excludeMine,
              })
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
  const items =
    shown !== "rows"
      ? []
      : avalonTasksWithTicked(listed, held, (record) => avalonWorkApplied(record, changed));
  const steps = useAvalonTaskSteps({ environmentId, orgId });
  const answers = useAvalonAttentionHandle({ environmentId, orgId });
  const reminders =
    within === undefined && avalonWorkByMove(filter)
      ? avalonTaskReminders(pulse, names, now)
      : null;
  const act = (key: AvalonRecordKey, action: AvalonWorkAction) => {
    const shown = items.find((item) => item.type === "task" && item.key === key);
    if (shown?.type !== "task") return;
    const tick = avalonTasksTick({ held, items, key, action, notice });
    if (tick.undo) return void changes.undo(names, shown.record);
    setTicked(tick.ticked);
    void changes.run(shown.record, action, names);
  };
  const openCard = (step: AvalonTaskStep) => {
    if (step.kind === "nudge" || step.kind === "told") return;
    void navigate({
      to: "/avalon/$environmentId/$orgId/$chatId",
      params: { environmentId, orgId, chatId: step.card.chatId },
      search: { message: step.card.messageId },
    });
  };
  const nothing = avalonWorkNothing(filter, names, scope);
  const footer = avalonWorkListFooter(
    filter,
    records.length,
    listState.total,
    listState.more,
    hostEdits,
  );
  // Rows leave out what their heading or every row already says.
  const sharedAbout = avalonTasksSharedAbout(
    items.flatMap((item) => (item.type === "task" ? [item.record] : [])),
  );
  const grouped = avalonTaskGroupedChip(within === undefined ? filter.groupBy : undefined);
  const chatResult = within === undefined ? avalonChatAgreementResult(filter) : null;
  return (
    <>
      <AvalonPagedList<AvalonTasksItem<AvalonRecord>>
        inline={props.inline === true}
        data={items}
        keyExtractor={(item) => item.key}
        getItemType={(item) => item.type}
        extraData={[listState, changed, steps.status, steps.nudged, needsYou, answers.busy]}
        onEndReached={() => void list.loadMore()}
        ListHeaderComponent={
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-4 pt-2 pb-1">
            {props.header}
            {shown === "rows" && (props.stale || listState.stale) ? (
              <AvalonWorkStaleLine
                environmentId={environmentId}
                onRetry={list.refresh}
                readAt={listState.readAt}
              />
            ) : null}
            <SpaceWorkTools
              tools={props.spaceTools}
              title={named(AVALON_WORK_HOME.places.tasks)}
              narrowed={narrowed}
              onReset={(text) => setFilter(restarted(text))}
            >
              <AvalonWorkFilters
                pageSearch={!!props.spaceTools}
                overview={overview}
                filter={filter}
                names={names}
                choices={within === undefined ? props.choices : null}
                records={records}
                everyone={within === undefined}
                scope={
                  within === undefined
                    ? avalonTasksScopeTotals(
                        unnarrowed,
                        counts,
                        names.me,
                        live.summary?.owners ? live.summary : null,
                      )
                    : null
                }
                shown={listState.total}
                of={
                  unnarrowed.chips.find(
                    (chip) => chip.id === (filter.view === "closed" ? "closed" : "open"),
                  )?.count ?? null
                }
                grouped={grouped}
                named={named}
                onChange={setFilter}
              />
            </SpaceWorkTools>
            {filter.view === "closed" ? (
              <div
                role="group"
                aria-label={resolve(msg("Closed results"))}
                className="flex flex-wrap gap-1"
              >
                {AVALON_CLOSED_RESULTS.map(({ id, label }) => (
                  <Button
                    key={id}
                    size="sm"
                    variant={(filter.result ?? "both") === id ? "secondary" : "ghost"}
                    aria-pressed={(filter.result ?? "both") === id}
                    onClick={() => setFilter({ ...filter, result: id })}
                  >
                    {resolve(label)}
                  </Button>
                ))}
              </div>
            ) : null}
            {chatResult ? (
              <AvalonChatPromises
                key={chatResult}
                environmentId={environmentId}
                orgId={orgId}
                result={chatResult}
              />
            ) : null}
            {notice === null || notice.undo !== null ? null : (
              <AvalonWorkListNotice
                notice={notice}
                line={avalonWorkNoticeLine(notice, records)}
                onDismiss={changes.dismiss}
              />
            )}
            {reminders === null ? null : (
              <AvalonAttentionHandled {...reminders} handler={answers} />
            )}
            {answers.problem === null ? null : (
              <p role="alert" className="px-2 text-xs text-destructive-foreground">
                {answers.problem}
              </p>
            )}
          </div>
        }
        ListEmptyComponent={
          visibleRecords.length > 0 || items.length > 0 ? null : (
            <div className="mx-auto w-full max-w-5xl px-4">
              {shown === "offline" ? (
                <AvalonWorkNotice {...avalonWorkOffline("tasks")} />
              ) : shown === "loading" ? (
                <div role="status" aria-label="Loading tasks" className="pt-2">
                  <SpaceRowSkeletons />
                </div>
              ) : shown === "failed" ? (
                <AvalonLoadFailed
                  what={AVALON_WORK_LOAD_FAILED}
                  cause={listState.failed}
                  onRetry={list.refresh}
                  className="py-4"
                />
              ) : props.spaceTools && props.inline && filter.text.trim() ? (
                <p role="status" className="text-sm text-muted-foreground">
                  {nothing.title}
                </p>
              ) : (
                <AvalonWorkNotice
                  title={nothing.title}
                  detail={nothing.detail}
                  {...(nothing.offerNew && props.onAdd !== null
                    ? {
                        action: (
                          <Button onClick={props.onAdd}>
                            <PlusIcon />
                            {AVALON_WORK_NEW}
                          </Button>
                        ),
                      }
                    : {})}
                />
              )}
            </div>
          )
        }
        ListFooterComponent={
          <>
            {footer === null ? null : (
              <div className="mx-auto flex w-full max-w-5xl items-center gap-3 px-6 py-3">
                <p className="text-xs text-muted-foreground" role="status">
                  {listState.moreFailed ? resolve(AVALON_MORE_FAILED) : footer}
                </p>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={listState.loadingMore}
                  aria-busy={listState.loadingMore}
                  onClick={() => void list.loadMore()}
                >
                  {listState.moreFailed ? resolve(AVALON_RETRY) : "Show more"}
                </Button>
              </div>
            )}
            {!searching ||
            props.onSearchAll === undefined ||
            props.inline === true ||
            props.spaceTools ? null : (
              <div className="mx-auto flex w-full max-w-5xl flex-col items-start gap-1 px-6 py-3">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => props.onSearchAll?.(filter.text.trim())}
                >
                  <SearchIcon />
                  {AVALON_TASKS.searchAll(filter.text.trim())}
                </Button>
                <p className="text-xs text-muted-foreground">{AVALON_TASKS.searchAllNote}</p>
              </div>
            )}
          </>
        }
        renderItem={({ item, index, data }) => {
          // Rows between two headings are one raised group; each row draws its own part of it.
          const grouped = (at: number) => {
            const type = data[at]?.type;
            return type === "task" || type === "fact";
          };
          const segment = spaceSegment(!grouped(index - 1), !grouped(index + 1));
          switch (item.type) {
            case "heading":
              return (
                <div className="mx-auto flex w-full max-w-5xl items-center gap-2 px-5 pt-3.5 pb-1.5 pointer-coarse:pb-2">
                  {item.fold !== undefined ? (
                    <>
                      <h3 className="-ms-2 min-w-0">
                        <button
                          type="button"
                          aria-expanded={item.fold.open}
                          onClick={() => setDelegatedOpen((open) => !open)}
                          className={`${AVALON_TOUCH_HIT} flex min-h-7 min-w-0 items-center gap-1 rounded-md px-2 text-start text-sm font-semibold text-foreground outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset`}
                        >
                          <span className="min-w-0 truncate">{item.title}</span>
                          <ChevronRightIcon
                            aria-hidden
                            className={cn(
                              "size-4 shrink-0 text-muted-foreground",
                              item.fold.open && "rotate-90",
                            )}
                          />
                        </button>
                      </h3>
                      {item.count === null ? null : <SpaceCount count={item.count} />}
                    </>
                  ) : item.project === null || props.onOpenProject === undefined ? (
                    <SpaceHeading
                      title={item.title}
                      count={item.count}
                      aside={item.aside}
                      className="w-full"
                    />
                  ) : (
                    <>
                      <ProjectHeading
                        title={item.title}
                        project={AvalonRecordKey.make(item.project.key)}
                        onOpen={props.onOpenProject}
                      />
                      {item.count === null ? null : <SpaceCount count={item.count} />}
                      {item.aside === null ? null : (
                        <span className="ms-auto shrink-0 truncate text-xs text-muted-foreground">
                          {item.aside}
                        </span>
                      )}
                    </>
                  )}
                </div>
              );
            case "clear":
              return (
                <div className="mx-auto w-full max-w-5xl px-4 pt-2">
                  <div
                    className={cn("flex items-start gap-3 rounded-xl px-4 py-3.5", SPACE_RAISED)}
                  >
                    <CircleCheckIcon
                      aria-hidden
                      className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                    />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-sm font-medium text-foreground">
                        {AVALON_TASKS.clearTitle}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {AVALON_TASKS.clearDetail}
                      </span>
                    </span>
                  </div>
                </div>
              );
            case "done":
              return (
                <div className="mx-auto w-full max-w-5xl px-4 pt-3">
                  <button
                    type="button"
                    onClick={() => setFilter({ ...filter, view: "closed", result: "both" })}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-xl px-4 py-3 text-start",
                      SPACE_RAISED,
                      SPACE_ROW_STATES,
                      "focus-visible:rounded-xl",
                    )}
                  >
                    <CircleCheckIcon
                      aria-hidden
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                    <span className="min-w-0 flex-1 truncate text-sm text-foreground">
                      {AVALON_TASKS.done}
                    </span>
                    <SpaceCount count={item.count} />
                    <ChevronRightIcon
                      aria-hidden
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                  </button>
                </div>
              );
            case "foot":
              return (
                <p className="mx-auto w-full max-w-5xl px-6 pt-3 text-xs text-muted-foreground">
                  {item.text}
                </p>
              );
            case "fact":
              return (
                <div className="mx-auto w-full max-w-5xl px-4">
                  <ul className={cn("px-2 py-1.5", segment)}>
                    <AvalonAttentionItem
                      environmentId={environmentId}
                      orgId={orgId}
                      row={item.row}
                      handler={answers}
                      onOpen={(to) => (to.type === "record" ? props.onOpen(to.key) : undefined)}
                    />
                  </ul>
                </div>
              );
            case "task": {
              const { record } = item;
              const step = avalonTaskStep(record, item.move, names, undefined, resolve);
              const shown = avalonTaskRowStep(
                step?.kind === "nudge" && steps.nudged.has(record.key)
                  ? { ...step, nudged: true }
                  : step,
                item.key === props.openKey,
              );
              return (
                <div className="mx-auto w-full max-w-5xl px-4">
                  <div className={cn("px-2", segment)}>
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
                          (shown !== null && shown.kind !== "told") ||
                          item.move?.under === "noDate",
                        ownList: within === undefined,
                        sharedAbout,
                      })}
                      step={shown}
                      status={avalonTaskStepStatusShown(steps.status[record.key], shown)}
                      ticked={item.ticked === true}
                      saving={changed.pending[item.key] !== undefined}
                      selected={item.key === props.openKey}
                      onOpen={() => props.onOpen(record.key)}
                      onAct={canChange ? (action) => act(record.key, action) : null}
                      onChoose={
                        canAnswer &&
                        shown !== null &&
                        shown.kind !== "nudge" &&
                        shown.kind !== "told"
                          ? (optionId) => void steps.choose(record.key, shown, optionId)
                          : null
                      }
                      onOpenCard={() => (shown === null ? undefined : openCard(shown))}
                      onNudge={canNudge ? () => void steps.nudge(record.key) : null}
                      onGive={() => props.onOpen(record.key)}
                      chat={
                        record.discussion?.chatId == null
                          ? undefined
                          : { environmentId, discussion: record.discussion, onOpen: openTaskChat }
                      }
                    />
                  </div>
                </div>
              );
            }
          }
        }}
        className={cn(
          "min-h-0 flex-1 overscroll-contain pb-6",
          // Rows stay up while they are read again; dimming says they may be about to change.
          listState.refreshing && "opacity-70",
        )}
      />
      {notice === null || notice.undo === null ? null : (
        <AvalonTasksUndoToast
          key={`${notice.key}:${notice.text}`}
          text={avalonWorkNoticeLine(notice, records)}
          onUndo={() =>
            void changes.undo(
              names,
              records.find((held) => held.key === notice.key),
            )
          }
          onDismiss={changes.dismiss}
        />
      )}
    </>
  );
}

/** The way back from marking a task done or re-dating it, for eight seconds, in the toast. */
export function AvalonTasksUndoToast(props: {
  readonly text: string;
  readonly tone?: "success" | "error";
  readonly onUndo: (() => void) | null;
  readonly onDismiss: () => void;
}) {
  const { text, onDismiss } = props;
  const tone = props.tone ?? "success";
  const hasUndo = props.onUndo !== null;
  const onUndo = useStableCallback(() => props.onUndo?.());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- shows the change in the app's toast with its Undo, and takes it away when the list's notice goes
  useEffect(() => {
    const toast = toastManager.add({
      type: tone,
      title: text,
      timeout: AVALON_UNDO_MS,
      data: { onClose: onDismiss },
      ...(hasUndo
        ? {
            actionProps: {
              children: AVALON_WORK_COPY.undo,
              onClick: () => {
                toastManager.close(toast);
                onUndo();
              },
            },
          }
        : {}),
    });
    const cancelDismiss = scheduleAvalonBounded({ delayMs: AVALON_UNDO_MS, maxRuns: 1 }, () => {
      onDismiss();
    });
    return () => {
      cancelDismiss();
      toastManager.close(toast);
    };
  }, [text, tone, hasUndo, onUndo, onDismiss]);
  return null;
}

const keepTaskFocus = avalonKeepFocus((row) => row.querySelector<HTMLElement>("[data-avalon-row]"));

/**
 * One task in Tasks: the circle that marks it done, the title on at most two lines, who has it
 * and one coloured word, and its one step with that step's buttons, each reachable by Tab.
 */
function AvalonTaskRow(props: {
  readonly row: AvalonWorkRowView;
  readonly line: AvalonTaskLine;
  readonly step: AvalonTaskStep | null;
  readonly status: AvalonTaskStepStatus | null;
  /** Ticked done just now and held in its place until its Undo goes. */
  readonly ticked: boolean;
  readonly saving: boolean;
  readonly selected: boolean;
  readonly onOpen: () => void;
  /** Null where this browser or this host can't change a task. */
  readonly onAct: ((action: AvalonWorkAction) => void) | null;
  /** Null where this browser can't answer a card. */
  readonly onChoose: ((optionId: string) => void) | null;
  readonly onOpenCard: () => void;
  /** Null where this browser can't nudge. */
  readonly onNudge: (() => void) | null;
  readonly onGive: () => void;
  /** Its chat's unread count and newest line, which open the chat itself; only with a chat. */
  readonly chat?: Omit<Parameters<typeof AvalonTaskRowChat>[0], "task"> | undefined;
}) {
  const { row, line, step, status, onAct } = props;
  const openRow = useAvalonOpenTaskRow();
  const tick = onAct === null ? null : row.tick;
  const tail = line.lead !== null || line.rest !== "";
  return (
    <div ref={keepTaskFocus} className="flex items-start gap-1 py-0.5" aria-busy={props.saving}>
      <AvalonTaskTick
        state={row.state}
        tick={tick}
        title={row.title}
        saving={props.saving}
        onTick={(state) => onAct?.({ type: "state", state })}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 pb-1">
        <button
          type="button"
          aria-label={[row.accessibilityLabel, line.with, line.audience]
            .filter((part) => part !== null)
            .join(", ")}
          aria-current={props.selected ? true : undefined}
          // Where focus goes back to when the task it opened closes.
          data-avalon-row={row.key}
          onPointerDown={pressAvalonTask}
          onClick={() => openRow(row.key, row.title, props.onOpen)}
          className={AVALON_TASK_ROW_OPEN}
        >
          <span
            className={cn(
              "line-clamp-2 text-sm",
              props.ticked ? "text-muted-foreground line-through" : "text-foreground",
            )}
          >
            {row.title}
          </span>
          {/* Who has it never gives way: the rest of the line cuts off before it does. */}
          <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
            {line.urgent ? (
              <FlagIcon
                aria-hidden
                className="size-3 shrink-0 fill-current text-warning-foreground"
              />
            ) : null}
            {line.holder === null ? null : (
              <>
                <AvalonAvatar avatar={row.ownerAvatar} size="xs" />
                <span className="max-w-[60%] shrink-0 truncate text-foreground/80">
                  {line.holder}
                </span>
              </>
            )}
            {line.with === null ? null : (
              <span className="shrink-0">
                {line.holder === null ? null : <span aria-hidden>· </span>}
                {line.with}
              </span>
            )}
            {line.audience === null ? null : (
              <span className="shrink-0">
                {line.holder === null && line.with === null ? null : <span aria-hidden>· </span>}
                {line.audience}
              </span>
            )}
            {tail ? (
              <span className="min-w-0 truncate">
                {line.holder === null && line.with === null && line.audience === null ? null : (
                  <span aria-hidden>· </span>
                )}
                {line.lead === null ? null : (
                  <span className={cn("font-medium", AVALON_TASK_LEAD_TONE[line.lead.tone])}>
                    {line.lead.text}
                  </span>
                )}
                {line.lead !== null && line.rest !== "" ? " · " : null}
                {line.rest}
              </span>
            ) : null}
          </span>
        </button>
        {props.chat === undefined ? null : (
          <AvalonTaskRowChat {...props.chat} task={{ key: row.key, title: row.title }} />
        )}
        {step === null || step.line === null ? null : (
          <p className="flex min-w-0 items-start gap-1.5 px-2 text-xs text-foreground">
            {step.kind === "send" ? (
              <FileTextIcon aria-hidden className="mt-px size-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <MessageSquareTextIcon
                aria-hidden
                className="mt-px size-3.5 shrink-0 text-muted-foreground"
              />
            )}
            <span className="line-clamp-2 min-w-0">{step.line}</span>
          </p>
        )}
        {step?.kind !== "send" || step.mayHaveGone === null ? null : (
          <p className="px-2 text-xs font-medium text-destructive-foreground">{step.mayHaveGone}</p>
        )}
        {step === null || step.kind === "told" ? null : status?.kind === "done" ? (
          <p role="status" className="px-2 text-xs font-medium text-foreground">
            {status.text}
          </p>
        ) : (
          <div className="flex flex-col gap-1 px-2">
            <AvalonTaskStepButtons
              step={step}
              title={row.title}
              busyId={status?.kind === "busy" ? status.id : null}
              onChoose={props.onChoose}
              onOpenCard={props.onOpenCard}
              onNudge={props.onNudge}
              onGive={props.onGive}
            />
            {status?.kind === "failed" ? (
              <p role="alert" className="text-xs text-destructive-foreground">
                {status.text}
              </p>
            ) : null}
          </div>
        )}
      </div>
      {row.suggested && onAct !== null ? (
        <span className="flex shrink-0 items-center gap-1 pt-1.5">
          <Button
            size="xs"
            variant="ghost"
            disabled={props.saving}
            aria-label={`${AVALON_WORK_COPY.decline}: ${row.title}`}
            onClick={() => onAct({ type: "decline" })}
          >
            {AVALON_WORK_COPY.decline}
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={props.saving}
            aria-label={`${AVALON_WORK_COPY.keep}: ${row.title}`}
            onClick={() => onAct({ type: "confirm" })}
          >
            {AVALON_WORK_COPY.keep}
          </Button>
        </span>
      ) : null}
    </div>
  );
}

function AvalonTaskStepButtons(props: {
  readonly step: AvalonTaskStep;
  readonly title: string;
  readonly busyId: string | null;
  readonly onChoose: ((optionId: string) => void) | null;
  readonly onOpenCard: () => void;
  readonly onNudge: (() => void) | null;
  readonly onGive: () => void;
}) {
  const { step, busyId, onChoose } = props;
  const busy = busyId !== null;
  const label = (what: string) => `${what}: ${props.title}`;
  if (step.kind === "told") return null;
  if (step.kind === "nudge") {
    const nudgeText = step.nudged ? AVALON_TASKS.nudged : AVALON_TASKS.nudge(step.name);
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {props.onNudge === null && !step.nudged ? null : (
          <Button
            size="xs"
            variant="outline"
            aria-label={label(nudgeText)}
            aria-busy={busyId === "nudge"}
            disabled={busy || step.nudged || props.onNudge === null}
            onClick={props.onNudge ?? undefined}
          >
            {step.nudged ? <CheckIcon aria-hidden /> : <BellIcon aria-hidden />}
            {nudgeText}
          </Button>
        )}
        {step.give ? (
          <Button
            size="xs"
            variant="ghost"
            aria-label={label(AVALON_TASKS.giveTo)}
            disabled={busy}
            onClick={props.onGive}
          >
            {AVALON_TASKS.giveTo}
          </Button>
        ) : null}
      </div>
    );
  }
  if (step.kind === "send") {
    const { approve } = step;
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {approve === null || onChoose === null ? null : (
          <Button
            size="xs"
            aria-label={label(AVALON_TASKS.approve)}
            aria-busy={busyId === approve.optionId}
            disabled={busy}
            onClick={() => onChoose(approve.optionId)}
          >
            <CheckIcon aria-hidden />
            {AVALON_TASKS.approve}
          </Button>
        )}
        <Button
          size="xs"
          variant="outline"
          aria-label={label(AVALON_TASKS.review)}
          disabled={busy}
          onClick={props.onOpenCard}
        >
          {AVALON_TASKS.review}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={step.line}>
      {onChoose === null
        ? null
        : step.options.map((option) => (
            <Button
              key={option.optionId}
              size="xs"
              variant="outline"
              title={AVALON_TASKS.replyHint}
              aria-busy={busyId === option.optionId}
              disabled={busy}
              onClick={() => onChoose(option.optionId)}
            >
              {option.label}
            </Button>
          ))}
      <Button
        size="xs"
        variant="ghost"
        aria-label={label(AVALON_TASKS.other)}
        disabled={busy}
        onClick={props.onOpenCard}
      >
        {AVALON_TASKS.other}
      </Button>
    </div>
  );
}

const EVERYONE = "all";

/**
 * Mine | Team, search, and the one Filter: Open or Done, Only show, who has it, which client or
 * project, Team's grouping, and how many of how many it shows with Reset.
 */
function AvalonWorkFilters(props: {
  readonly pageSearch: boolean;
  readonly overview: AvalonWorkOverview;
  readonly filter: AvalonWorkFilter;
  readonly names: AvalonWorkNames;
  readonly choices: AvalonWorkChoices | null;
  /** The rows in view, whose projects the Filter offers too. */
  readonly records: ReadonlyArray<AvalonRecord>;
  /** Whether to narrow by who has what across all of Work, which a project's own list doesn't. */
  readonly everyone: boolean;
  /** Mine | Team with their totals; null on a project's own list. */
  readonly scope: Record<AvalonTasksScope, number | null> | null;
  /** The chip saying Team is grouped some other way than by person; null when it isn't. */
  readonly grouped: string | null;
  /** The host's total for this filter, and every task in Open or Done. */
  readonly shown: number | null;
  readonly of: number | null;
  readonly named: (text: string) => string;
  readonly onChange: (filter: AvalonWorkFilter) => void;
}) {
  const { overview, filter, choices } = props;
  const sheet = avalonTaskFilter({
    filter,
    overview,
    names: props.names,
    shown: props.shown,
    scope: props.scope,
    of: props.of,
  });
  // One it is already narrowed to stays pickable after it closes or passes the first hundred.
  const withHeld = (held: ReadonlyArray<AvalonWorkRef>, value: AvalonWorkRef | null) =>
    value === null || held.some((choice) => choice.key === value.key) ? held : [value, ...held];
  const clients = choices === null ? [] : withHeld(choices.clients, filter.party);
  const projects =
    choices === null
      ? []
      : withHeld(avalonTaskFilterProjects(choices.projects, props.records), filter.project);
  const owners = props.everyone ? overview.owners : [];
  const scope = (
    label: string,
    everything: string,
    held: ReadonlyArray<AvalonWorkRef>,
    value: AvalonWorkRef | null,
    set: (value: AvalonWorkRef | null) => AvalonWorkFilter,
  ): AvalonFilterGroup => ({
    label,
    long: true,
    value: value?.key ?? EVERYONE,
    options: [
      { value: EVERYONE, label: everything },
      ...held.map((choice) => ({ value: choice.key, label: choice.title })),
    ],
    onChange: (key) => props.onChange(set(held.find((choice) => choice.key === key) ?? null)),
  });
  const counted = (label: string, count: number | null) =>
    count === null ? label : `${label}, ${count}`;
  const team = props.scope !== null && avalonTasksScope(filter) === "team";
  return (
    // Sized by its own width, not the window's: beside an open task the list is a narrow pane.
    <div className="@container">
      <div
        className={cn(
          "grid grid-cols-1 items-center gap-2 @xl:flex",
          !props.pageSearch &&
            sheet.chip === null &&
            props.grouped === null &&
            "grid-cols-[minmax(0,1fr)_auto]",
        )}
      >
        {props.scope === null ? null : (
          <ToggleGroup
            className="col-span-full"
            aria-label={AVALON_TASK_FILTER.scope}
            value={[avalonTasksScope(filter)]}
            onValueChange={(value) => {
              const picked = value[0];
              if (picked === "mine" || picked === "team")
                props.onChange(avalonTasksScoped(filter, picked, props.names.me));
            }}
          >
            {(["mine", "team"] as const).map((one) => (
              <Toggle
                key={one}
                value={one}
                aria-label={counted(AVALON_TASK_FILTER[one], props.scope![one])}
              >
                {AVALON_TASK_FILTER[one]}
                {props.scope![one] === null ? null : (
                  <span className="text-muted-foreground tabular-nums">{props.scope![one]}</span>
                )}
              </Toggle>
            ))}
          </ToggleGroup>
        )}
        {props.pageSearch ? null : (
          <div className="min-w-0 flex-1">
            <Input
              type="search"
              aria-label={AVALON_WORK_SEARCH_PLACEHOLDER}
              placeholder={AVALON_WORK_SEARCH_PLACEHOLDER}
              value={filter.text}
              onChange={(event) => props.onChange({ ...filter, text: event.currentTarget.value })}
            />
          </div>
        )}
        <AvalonFilter
          chip={sheet.chip}
          onClear={() => props.onChange(avalonWorkFilterCleared(filter))}
          grouped={
            props.grouped === null
              ? null
              : {
                  label: props.grouped,
                  onClear: () => props.onChange({ ...filter, groupBy: "person" }),
                }
          }
          groups={[
            {
              label: AVALON_TASK_FILTER.status,
              value: filter.view === "closed" ? "closed" : "open",
              options: sheet.status.map((one) => ({
                value: one.id,
                label: one.label,
                detail: one.count === null ? null : String(one.count),
              })),
              onChange: (id) => {
                const one = sheet.status.find((option) => option.id === id);
                if (one !== undefined) props.onChange(one.next);
              },
            },
            {
              label: AVALON_TASK_FILTER.only,
              value: filter.view,
              options: [
                { value: "open", label: AVALON_TASK_FILTER.any },
                ...sheet.only.map((one) => ({
                  value: one.id,
                  label: one.label,
                  detail: one.count === null ? null : String(one.count),
                })),
              ],
              onChange: (id) => {
                const one = sheet.only.find((option) => option.id === id);
                props.onChange(
                  one === undefined ? { ...filter, view: "open" } : { ...filter, view: one.id },
                );
              },
            },
            {
              label: AVALON_WORK_HOME.owner,
              long: true,
              value:
                owners.find((owner) => avalonWorkOwnerSelected(filter, owner.owner))?.key ??
                EVERYONE,
              options: [
                { value: EVERYONE, label: AVALON_WORK_HOME.everyone },
                ...owners.map((owner) => ({
                  value: owner.key,
                  label: owner.name,
                  detail: owner.line,
                })),
              ],
              onChange: (key) =>
                props.onChange({
                  ...filter,
                  owner: owners.find((owner) => owner.key === key)?.owner ?? null,
                }),
            },
            scope(
              props.named(AVALON_WORK_HOME.byClient),
              props.named(AVALON_WORK_HOME.allClients),
              clients,
              filter.party,
              (party) => ({
                ...filter,
                party,
              }),
            ),
            scope(
              AVALON_WORK_HOME.byProject,
              AVALON_WORK_HOME.allProjects,
              projects,
              filter.project,
              (project) => ({ ...filter, project }),
            ),
            // Mine is always by whose move it is; Team groups by person or another way.
            ...(team
              ? [
                  {
                    label: AVALON_TASKS.groupBy,
                    long: true,
                    value: filter.groupBy ?? "person",
                    options: AVALON_TASK_GROUP_BY.filter((one) => one.id !== "me").map((one) => ({
                      value: one.id,
                      label: one.label,
                    })),
                    onChange: (id: string) => {
                      const one = AVALON_TASK_GROUP_BY.find((option) => option.id === id);
                      if (one !== undefined) props.onChange({ ...filter, groupBy: one.id });
                    },
                  } satisfies AvalonFilterGroup,
                ]
              : []),
          ]}
          footer={
            <div className="flex items-center justify-between gap-4 px-2 py-1.5">
              <span className="text-xs text-muted-foreground tabular-nums" role="status">
                {sheet.showing}
              </span>
              <Button
                size="xs"
                variant="outline"
                disabled={sheet.reset === null}
                onClick={() => {
                  if (sheet.reset !== null) props.onChange(sheet.reset);
                }}
              >
                {AVALON_TASK_FILTER.reset}
              </Button>
            </div>
          }
        />
      </div>
    </div>
  );
}

/** A change that failed or was refused, said once above the rows; the way back is the toast's. */
function AvalonWorkListNotice(props: {
  readonly notice: AvalonWorkNoticeState;
  readonly line: string;
  readonly onDismiss: () => void;
}) {
  const { notice } = props;
  return (
    <Alert
      variant={notice.kind === "saved" ? "success" : notice.kind === "failed" ? "error" : "warning"}
    >
      <AlertDescription>{props.line}</AlertDescription>
      <AlertAction>
        <Button size="icon-xs" variant="ghost" aria-label="Dismiss" onClick={props.onDismiss}>
          <XIcon />
        </Button>
      </AlertAction>
    </Alert>
  );
}

export function AvalonWorkRow(props: {
  readonly row: AvalonWorkRowView;
  readonly saving: boolean;
  /** The task open over the list. */
  readonly selected?: boolean;
  readonly onOpen: () => void;
  /** Null where this browser or this host can't change a task. */
  readonly onAct: ((action: AvalonWorkAction) => void) | null;
  /** A promise to or from a client: its "Promised" mark, or the mark given, such as "They owe". */
  readonly promised?: boolean | string;
  /** Where the row's chat line opens, when the page has one; one per list. */
  readonly chat?: Omit<Parameters<typeof AvalonTaskRowChat>[0], "task" | "discussion"> | undefined;
}) {
  const { row, onAct } = props;
  const openRow = useAvalonOpenTaskRow();
  const tick = onAct === null ? null : row.tick;
  const discussion = row.discussion?.chatId == null ? undefined : row.discussion;
  return (
    <div ref={keepTaskFocus} className="flex items-start gap-1 py-0.5" aria-busy={props.saving}>
      <AvalonTaskTick
        state={row.state}
        tick={tick}
        title={row.title}
        saving={props.saving}
        onTick={(state) => onAct?.({ type: "state", state })}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <button
          type="button"
          aria-label={row.accessibilityLabel}
          aria-current={props.selected === true ? true : undefined}
          // Where focus goes back to when the task it opened closes.
          data-avalon-row={row.key}
          onPointerDown={pressAvalonTask}
          onClick={() => openRow(row.key, row.title, props.onOpen)}
          className="flex min-w-0 flex-1 items-start gap-3 rounded-md px-2 py-1.5 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset aria-[current=true]:bg-accent"
        >
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="line-clamp-2 text-sm text-foreground">{row.title}</span>
            {/* Who has it never gives way: the rest of the line cuts off before it does. */}
            <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
              {row.urgent ? (
                <FlagIcon
                  aria-hidden
                  className="size-3 shrink-0 fill-current text-warning-foreground"
                />
              ) : null}
              <AvalonAvatar avatar={row.ownerAvatar} size="xs" />
              <span className="max-w-[60%] shrink-0 truncate text-foreground/80">{row.holder}</span>
              {row.detail === "" ? null : (
                <span className="min-w-0 truncate">
                  <span aria-hidden>· </span>
                  {row.detail}
                </span>
              )}
            </span>
          </span>
          {props.promised === undefined || props.promised === false ? null : (
            <Badge size="sm" variant="info">
              {props.promised === true ? AVALON_PROMISES.mark : props.promised}
            </Badge>
          )}
          {row.markText === null ? null : (
            <Badge
              size="sm"
              variant={
                row.mark === "late" ? "error" : row.mark === "handed_back" ? "secondary" : "warning"
              }
            >
              {row.markText}
            </Badge>
          )}
        </button>
        {props.chat === undefined ? null : (
          <AvalonTaskRowChat
            {...props.chat}
            discussion={discussion}
            task={{ key: row.key, title: row.title }}
          />
        )}
      </div>
      {row.suggested && onAct !== null ? (
        <span className="flex shrink-0 items-center gap-1 pt-1.5">
          <Button
            size="xs"
            variant="ghost"
            disabled={props.saving}
            aria-label={`${AVALON_WORK_COPY.decline}: ${row.title}`}
            onClick={() => onAct({ type: "decline" })}
          >
            {AVALON_WORK_COPY.decline}
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={props.saving}
            aria-label={`${AVALON_WORK_COPY.keep}: ${row.title}`}
            onClick={() => onAct({ type: "confirm" })}
          >
            {AVALON_WORK_COPY.keep}
          </Button>
        </span>
      ) : null}
    </div>
  );
}
