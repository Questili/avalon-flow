import { useMessages } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  avalonProjectLookedUpTo,
  avalonProjectSinceLooked,
} from "@t3tools/client-runtime/avalon/avalonSinceLooked";
import {
  avalonWorkDraftFor,
  avalonWorkRow,
  type AvalonWorkDraft,
  type AvalonWorkNames,
  type AvalonWorkRef,
  type AvalonWorkViewId,
} from "@t3tools/client-runtime/avalon/avalonWork";
import {
  AVALON_CLIENTS,
  AVALON_PROJECTS,
  AVALON_PROJECT_FAILED,
  AVALON_PROJECT_REFUSED,
  AVALON_PROJECT_GONE,
  AVALON_PROJECT_LEAD,
  AVALON_PROJECT_SHOWN,
  avalonProjectLeadChoices,
  avalonProjectPageView,
  avalonProjectTasks,
  avalonWorkTimeline,
  type AvalonProjectPageView,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import { AVALON_PINS_COPY } from "@t3tools/client-runtime/avalon/avalonPins";
import { avalonPeoplePickerChoices } from "@t3tools/client-runtime/avalon/avalonWorkList";
import {
  avalonWorkSend,
  type AvalonWorkFormProblem,
} from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { AvalonListOpen } from "@t3tools/client-runtime/avalon/avalonMoney";
import type { AvalonWorkLive } from "@t3tools/client-runtime/avalon/avalonWorkStream";
import type {
  AvalonPersonId,
  AvalonProjectPage,
  AvalonMoney,
  AvalonProjectState,
  AvalonRecordKey,
  AvalonWorkPrincipal,
} from "@t3tools/contracts";
import {
  ChevronRightIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  FlagIcon,
  PencilIcon,
  PinIcon,
  PlusIcon,
} from "lucide-react";
import { useId, useRef, useState } from "react";

import { PullRequestGlyph } from "../components/pullRequest/pullRequestIcons";
import { Button } from "../components/ui/button";
import { Label } from "../components/ui/label";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../components/ui/menu";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "../components/ui/sheet";
import { Switch } from "../components/ui/switch";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonAskRecord } from "./AvalonAskRecord";
import { AvalonPeoplePickerList } from "./AvalonPeoplePicker";
import { AvalonPinToChatDialog } from "./AvalonPinToChatDialog";
import { AvalonRecordFields } from "./space/RecordFields";
import { AvalonAsideNote, AvalonAttentionSection } from "./AvalonAttention";
import { AvalonFileList } from "./AvalonFileList";
import { AvalonProjectNoteSection } from "./AvalonProjectNote";
import { AvalonProjectPeopleSection } from "./AvalonProjectPeople";
import { AvalonMilestoneDialog, AvalonProjectDialog } from "./AvalonWorkForms";
import { useAvalonShell } from "./useAvalonShell";
import {
  AvalonWorkHealthBadge,
  AvalonWorkNotice,
  AvalonLoadFailed,
  AvalonWorkPrivateMark,
  AvalonWorkProblem,
  AvalonWorkRowSkeletons,
  AvalonWorkSection,
  AvalonWorkTimeline,
  AvalonWorkStaleLine,
} from "./AvalonWorkParts";
import { AvalonWorkPlaceLists } from "./AvalonWorkPlaceLists";
import { useAvalonOpenTaskChat } from "./AvalonTaskDiscuss";
import { AvalonWorkRow } from "./AvalonWorkTasks";
import { avalonClient } from "./avalonClient";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonPinActions } from "./useAvalonPins";
import { avalonHostConnected } from "./useAvalonHost";
import { useAvalonOpensClients, useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import {
  AvalonSinceLookedLine,
  scrollIntoViewRespectingMotion,
  useAvalonPageVisible,
} from "./AvalonSinceLookedLine";
import {
  useAvalonPinnedProjectLook,
  useAvalonProjectPage,
  useAvalonProjectTasks,
  useAvalonRecordLooked,
  useAvalonWorkHistory,
  type AvalonWorkChangesHandle,
  type AvalonWorkChoices,
  type AvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./useAvalonWork";

type PageProps = AvalonWorkTarget & {
  readonly projectKey: AvalonRecordKey;
  readonly live: AvalonWorkLive;
  readonly stale: boolean;
  readonly directory: AvalonWorkDirectory;
  readonly changes: AvalonWorkChangesHandle;
  readonly choices: AvalonWorkChoices;
  readonly openKey: AvalonRecordKey | null;
  readonly onOpenTask: (key: AvalonRecordKey) => void;
  readonly onOpenClient: (key: AvalonRecordKey) => void;
  readonly onOpenProject: (key: AvalonRecordKey) => void;
  readonly onOpenDoc: (key: AvalonRecordKey) => void;
  /** Opens Tasks narrowed to this project's waiting ones. */
  readonly onSeeWaiting: (project: AvalonWorkRef) => void;
  /** Opens Tasks narrowed to this project, on its open or its done and dropped tasks. */
  readonly onSeeTasks: (project: AvalonWorkRef, view: AvalonWorkViewId) => void;
  /** Opens the new-task form already in this project; null where tasks can't be added. */
  readonly onAddTask:
    | ((draft: AvalonWorkDraft) => void)
    | null /** Opens one of the lists agents set up, narrowed to this project. */;
  readonly onOpenList: (open: AvalonListOpen) => void;
};

/** One project: how it is going and why, what is stuck, what is next, and its tasks. */
export function AvalonWorkProjectPage(props: PageProps) {
  const { state, refresh } = useAvalonProjectPage(props, props.projectKey);
  if (state._tag === "loading")
    return (
      <div className="mx-auto w-full max-w-4xl p-4" role="status" aria-label="Loading project">
        <AvalonWorkRowSkeletons />
      </div>
    );
  if (state._tag === "gone") return <AvalonWorkNotice {...AVALON_PROJECT_GONE} />;
  if (state._tag === "refused") return <AvalonWorkNotice {...AVALON_PROJECT_REFUSED} />;
  if (state._tag === "failed")
    return (
      <AvalonLoadFailed
        what={AVALON_PROJECT_FAILED.title}
        cause={state.cause}
        onRetry={refresh}
        className="mx-auto w-full max-w-4xl p-4"
      />
    );
  return <ProjectPage {...props} page={state.value} pageStale={state.stale} onRefresh={refresh} />;
}

function ProjectPage(
  props: PageProps & {
    readonly page: AvalonProjectPage;
    readonly pageStale: boolean;
    readonly onRefresh: () => void;
  },
) {
  const opensClients = useAvalonOpensClients(props.environmentId);
  const ownerLevel = useAvalonOwnerLevel(props.environmentId);
  const { environmentId, orgId, page } = props;
  const { names } = props.directory;
  const pageVisible = useAvalonPageVisible();
  const pinnedLook = useAvalonPinnedProjectLook(props, page);
  const lookedUpTo = avalonProjectLookedUpTo(page);
  useAvalonRecordLooked(
    props,
    lookedUpTo === null ? null : { recordId: page.project.recordId, upTo: lookedUpTo },
    pageVisible && !props.pageStale,
  );
  const mayUpdate = useAtomValue(avalonClient.workProjectUpdate.permissionAtom(environmentId));
  const canChange = ownerLevel && mayUpdate;
  const canEdit = mayUpdate && (ownerLevel || page.can?.edit === true);
  const canNote = useAtomValue(avalonClient.workProjectNote.permissionAtom(environmentId));
  const update = useAtomCommand(avalonClient.workProjectUpdate, { reportFailure: false });
  const now = new Date(useNowMinuteMs());
  const sinceLooked = avalonProjectSinceLooked(
    page,
    pinnedLook?.lookedAt,
    pinnedLook?.sinceLooked,
    names,
    now,
    { opensHistory: ownerLevel },
  );
  const [editing, setEditing] = useState(false);
  const [addingMilestone, setAddingMilestone] = useState(false);
  const [problem, setProblem] = useState<AvalonWorkFormProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const [choosingLead, setChoosingLead] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [changedOpen, setChangedOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const changedRef = useRef<HTMLDivElement>(null);
  const [pinning, setPinning] = useState(false);
  const pinActions = useAvalonPinActions({ environmentId, orgId });
  const privateId = useId();
  const shell = useAvalonShell(props.environmentId);
  const m = useMessages();
  const view = avalonProjectPageView(page, names, now, shell, m);
  const confirm = view.hourly?.confirm;
  const { party } = view;
  const change = async (input: {
    readonly state?: AvalonProjectState;
    readonly confirmHourly?: AvalonMoney;
    readonly sensitive?: boolean;
    readonly owner?: AvalonWorkPrincipal;
  }) => {
    if (busy) return false;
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
    return outcome.ok;
  };
  // Anyone on the project adds its milestones too; the host checks they still are.
  const addsMilestone = (canChange || page.can?.edit === true) && view.adds && view.closed === null;
  const addTask =
    props.onAddTask === null || view.closed !== null || !view.adds
      ? null
      : () =>
          props.onAddTask?.(
            avalonWorkDraftFor(ownerLevel ? { party, project: view.ref } : { project: view.ref }),
          );
  const leadRow = view.people.some((row) => row.lead);
  const changeLead = canChange ? () => setChoosingLead(true) : null;
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain scrollbar-gutter-both">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 pt-3 pb-8">
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-start gap-2">
              <div className="flex min-w-56 flex-1 flex-col gap-1">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <h2 className="truncate text-lg font-medium text-foreground">{view.name}</h2>
                  {view.health === null ? null : <AvalonWorkHealthBadge health={view.health} />}
                  {view.closed === null ? null : (
                    <span className="text-sm text-muted-foreground">{view.closed}</span>
                  )}
                  {view.privacy.private ? <AvalonWorkPrivateMark /> : null}
                </div>
                <p className="text-sm text-muted-foreground">
                  {party === null ? null : !opensClients ? (
                    // Someone the host keeps Clients from sees the name, with nowhere to go.
                    `${party.title} · `
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => props.onOpenClient(party.key)}
                        className="rounded-sm text-start underline-offset-2 outline-none ring-ring hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-inset"
                      >
                        {party.title}
                      </button>
                      {" · "}
                    </>
                  )}
                  {view.kind === null ? null : `${view.kind} · `}
                  {view.target}
                  {view.ledBy === null ? null : ` · ${view.ledBy}`}
                </p>
                {view.terms === null ? null : (
                  <p className="text-sm text-muted-foreground">{view.terms}</p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <AvalonAskRecord
                  environmentId={environmentId}
                  orgId={orgId}
                  record={{ key: view.key, title: view.name }}
                  disabled={busy}
                />
                {canEdit ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setEditing(true)}
                  >
                    <PencilIcon />
                    {AVALON_PROJECTS.edit}
                  </Button>
                ) : null}
                {canChange || pinActions.canPin ? (
                  <Menu>
                    <MenuTrigger
                      render={
                        <Button size="icon-sm" variant="ghost" aria-label="More" disabled={busy} />
                      }
                    >
                      <EllipsisIcon />
                    </MenuTrigger>
                    <MenuPopup align="end">
                      {pinActions.canPin ? (
                        <>
                          <MenuItem onClick={() => setPinning(true)}>
                            <PinIcon />
                            <span className="flex flex-col">
                              {AVALON_PINS_COPY.pinToChat}
                              <span className="text-xs text-muted-foreground">
                                {AVALON_PROJECTS.pinLine}
                              </span>
                            </span>
                          </MenuItem>
                          {canChange ? <MenuSeparator /> : null}
                        </>
                      ) : null}
                      {!canChange ? null : view.closed === null ? (
                        <>
                          <MenuItem onClick={() => void change({ state: "done" })}>
                            {AVALON_PROJECTS.done}
                          </MenuItem>
                          <MenuItem
                            variant="destructive"
                            onClick={() => void change({ state: "dropped" })}
                          >
                            {AVALON_PROJECTS.drop}
                          </MenuItem>
                        </>
                      ) : (
                        <MenuItem onClick={() => void change({ state: "open" })}>
                          {AVALON_PROJECTS.reopen}
                        </MenuItem>
                      )}
                    </MenuPopup>
                  </Menu>
                ) : null}
              </div>
            </div>
            {view.progress === null ? null : (
              <div className="flex items-center gap-3">
                <span className="shrink-0 text-sm text-foreground tabular-nums">
                  {view.progress.line}
                </span>
                <span aria-hidden className="h-1 w-40 overflow-hidden rounded-full bg-muted">
                  <span
                    className="block h-full rounded-full bg-primary"
                    style={{ width: `${Math.round(view.progress.share * 100)}%` }}
                  />
                </span>
              </div>
            )}
            {view.why.length === 0 ? null : (
              <p className="text-sm text-foreground">{view.why.join(" ")}</p>
            )}
            <AvalonSinceLookedLine
              view={sinceLooked}
              onOpen={() => {
                if (ownerLevel) setHistoryOpen(true);
                else {
                  setMoreOpen(true);
                  setChangedOpen(true);
                  scrollIntoViewRespectingMotion(changedRef.current);
                }
              }}
            />
            {props.pageStale ? (
              <AvalonWorkStaleLine environmentId={environmentId} onRetry={props.onRefresh} />
            ) : null}
            {problem === null ? null : (
              <AvalonWorkProblem problem={problem} onOpenExisting={props.onOpenProject} />
            )}
          </div>
          {view.hourly === null ? null : (
            <div className="flex flex-wrap items-center gap-3 rounded-lg bg-muted/50 p-3">
              <div className="min-w-0 flex-1 basis-64 text-sm text-foreground">
                <p className="font-medium tabular-nums">{view.hourly.title}</p>
                <p className="mt-1">{view.hourly.detail}</p>
              </div>
              {canChange && confirm ? (
                <Button
                  variant="outline"
                  disabled={busy || props.pageStale}
                  onClick={() => void change({ confirmHourly: confirm.amount })}
                >
                  {confirm.label}
                </Button>
              ) : null}
            </div>
          )}
          <AvalonRecordFields target={props} record={view.key} list="projects" />
          <AvalonAsideNote
            environmentId={environmentId}
            orgId={orgId}
            record={view.key}
            names={names}
          />
          <AvalonAttentionSection
            environmentId={environmentId}
            orgId={orgId}
            scope={{ type: "project", key: view.key }}
            names={names}
            onOpen={(to) => {
              if (to.type === "record") props.onOpenTask(to.key);
            }}
          />
          {view.specChanged.length === 0 ? null : (
            <AvalonWorkSection title={AVALON_PROJECTS.specChanged}>
              <ul className="-mx-2 flex flex-col">
                {view.specChanged.map((row) => (
                  <li key={row.key}>
                    <button
                      type="button"
                      onClick={() => props.onOpenTask(row.key)}
                      className="flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
                    >
                      <span className="line-clamp-2 text-sm text-foreground">{row.title}</span>
                      <span className="text-xs text-warning-foreground">{row.line}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </AvalonWorkSection>
          )}
          <AvalonProjectTasksSection
            environmentId={environmentId}
            orgId={orgId}
            view={view}
            names={names}
            now={now}
            openKey={props.openKey}
            onOpenTask={props.onOpenTask}
            onAddTask={addTask}
            onSeeTasks={(to) => props.onSeeTasks(view.ref, to)}
          />
          {view.blocked.length === 0 ? null : (
            <AvalonWorkSection title={AVALON_PROJECTS.blocked}>
              <ul className="-mx-2 flex flex-col">
                {view.blocked.map((row) => (
                  <li key={row.key}>
                    <button
                      type="button"
                      onClick={() => props.onOpenTask(row.key)}
                      className="flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
                    >
                      <span className="line-clamp-2 text-sm text-foreground">{row.title}</span>
                      <span className="text-xs text-muted-foreground">{row.line}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {view.blockedMore === null ? null : (
                <div>
                  <Button size="xs" variant="ghost" onClick={() => props.onSeeWaiting(view.ref)}>
                    {view.blockedMore}
                  </Button>
                </div>
              )}
            </AvalonWorkSection>
          )}
          {leadRow ? null : (
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <h3 className="text-xs font-medium text-muted-foreground">
                  {AVALON_PROJECT_LEAD.title}
                </h3>
                <p className="truncate text-sm text-foreground">{view.lead.name}</p>
              </div>
              {changeLead === null ? null : (
                <Button size="sm" variant="outline" disabled={busy} onClick={changeLead}>
                  {AVALON_PROJECT_LEAD.change}
                </Button>
              )}
            </div>
          )}
          <AvalonProjectPeopleSection
            environmentId={environmentId}
            orgId={orgId}
            view={view}
            people={props.directory.people}
            names={names}
            shown={AVALON_PROJECT_SHOWN.web.people}
            onChangeLead={busy ? null : changeLead}
            onChanged={props.onRefresh}
          />
          <AvalonFileList
            environmentId={props.environmentId}
            orgId={props.orgId}
            directory={props.directory}
            filedUnder={view.ref.key}
            shown={AVALON_PROJECT_SHOWN.web.docs}
          />
          {view.money.length === 0 ? null : (
            <AvalonWorkSection
              title={AVALON_PROJECTS.money}
              fold={{ summary: view.moneyLine?.text ?? null }}
            >
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 px-2 text-sm">
                {view.money.map((line) => (
                  <div key={line.label} className="contents">
                    <dt className="text-muted-foreground">{line.label}</dt>
                    <dd className="text-end text-foreground tabular-nums">{line.value}</dd>
                  </div>
                ))}
              </dl>
            </AvalonWorkSection>
          )}
          {view.pullRequests.length === 0 ? null : (
            <AvalonWorkSection
              title={AVALON_PROJECTS.pullRequests}
              fold={{ summary: String(view.pullRequests.length) }}
            >
              <ul className="-mx-2 flex flex-col">
                {view.pullRequests.map((pull) => {
                  const content = (
                    <>
                      <PullRequestGlyph.pullRequest
                        aria-hidden
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                      <span className="shrink-0 text-foreground">{pull.label}</span>
                      <span className="min-w-0 flex-1 truncate text-muted-foreground">
                        {pull.title}
                      </span>
                    </>
                  );
                  const row =
                    "flex min-h-9 w-full items-center gap-3 rounded-md px-2 py-1.5 text-start text-sm outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset";
                  return (
                    <li key={pull.key}>
                      {pull.href === null ? (
                        <button
                          type="button"
                          className={row}
                          onClick={() => props.onOpenTask(pull.task)}
                        >
                          {content}
                        </button>
                      ) : (
                        <a href={pull.href} target="_blank" rel="noreferrer" className={row}>
                          {content}
                          <ExternalLinkIcon
                            aria-hidden
                            className="size-3.5 shrink-0 text-muted-foreground"
                          />
                        </a>
                      )}
                    </li>
                  );
                })}
              </ul>
            </AvalonWorkSection>
          )}
          {view.meetings.length === 0 ? null : (
            <AvalonWorkSection
              title={AVALON_PROJECTS.meetings}
              fold={{ summary: AVALON_PROJECTS.count(view.meetings.length, "meeting", "meetings") }}
            >
              <ul className="-mx-2 flex flex-col">
                {view.meetings.map((row) => (
                  <li key={row.key}>
                    <AvalonWorkRow
                      row={row}
                      saving={false}
                      onOpen={() => props.onOpenTask(row.key)}
                      onAct={null}
                    />
                  </li>
                ))}
              </ul>
            </AvalonWorkSection>
          )}
          <AvalonWorkPlaceLists
            environmentId={environmentId}
            orgId={orgId}
            place={{ project: view.ref }}
            seq={props.pageStale ? null : page.seq}
            directory={props.directory}
            onOpenList={props.onOpenList}
            onOpenKey={props.onOpenTask}
          />
          <AvalonWorkSection
            title={AVALON_PROJECTS.more}
            fold={{ summary: AVALON_PROJECTS.moreHint, open: moreOpen, onOpenChange: setMoreOpen }}
          >
            <div className="flex flex-col gap-6 px-2">
              <AvalonWorkSection
                title={AVALON_PROJECTS.milestones}
                action={
                  addsMilestone ? (
                    <Button size="xs" variant="ghost" onClick={() => setAddingMilestone(true)}>
                      <PlusIcon />
                      {AVALON_PROJECTS.addMilestone}
                    </Button>
                  ) : null
                }
              >
                {view.milestones.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {addsMilestone ? AVALON_PROJECTS.noMilestonesAdd : AVALON_PROJECTS.noMilestones}
                  </p>
                ) : (
                  <>
                    <ul className="-mx-2 flex flex-col">
                      {view.milestones.map((row) => (
                        <li key={row.key}>
                          <button
                            type="button"
                            onClick={() => props.onOpenTask(row.key)}
                            className="flex w-full flex-col gap-1.5 rounded-md px-2 py-2 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <span className="min-w-0 flex-1 truncate text-sm text-foreground">
                                {row.title}
                              </span>
                              {row.badge === null && !row.next ? null : (
                                <span
                                  className={
                                    row.tone === "late"
                                      ? "shrink-0 text-xs font-medium text-destructive-foreground"
                                      : row.tone === "at_risk"
                                        ? "shrink-0 text-xs font-medium text-warning-foreground"
                                        : "shrink-0 text-xs text-muted-foreground"
                                  }
                                >
                                  {row.badge ?? AVALON_PROJECTS.nextMilestone}
                                </span>
                              )}
                            </span>
                            <span
                              aria-hidden
                              className="h-1 w-full overflow-hidden rounded-full bg-muted"
                            >
                              <span
                                className="block h-full rounded-full bg-primary"
                                style={{ width: `${Math.round(row.progress * 100)}%` }}
                              />
                            </span>
                            <span className="text-xs text-muted-foreground tabular-nums">
                              {row.line}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                    <p className="text-xs text-muted-foreground">
                      {m(AVALON_PROJECTS.milestoneHint)}
                    </p>
                  </>
                )}
              </AvalonWorkSection>
              {page.can?.note === undefined ? null : (
                <AvalonProjectNoteSection
                  environmentId={environmentId}
                  orgId={orgId}
                  projectKey={view.key}
                  note={page.note ?? null}
                  canEdit={page.can.note && canNote}
                  onChanged={props.onRefresh}
                />
              )}
              <div ref={changedRef}>
                <AvalonWorkSection
                  title={AVALON_PROJECTS.changed}
                  fold={{
                    summary:
                      view.changed.length === 0
                        ? AVALON_PROJECTS.nothingChanged
                        : AVALON_PROJECTS.count(view.changed.length, "change", "changes"),
                    open: changedOpen,
                    onOpenChange: setChangedOpen,
                  }}
                >
                  {view.changed.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      {AVALON_PROJECTS.nothingChanged}
                    </p>
                  ) : (
                    <AvalonWorkTimeline lines={view.changed} onOpenTask={props.onOpenTask} />
                  )}
                  {view.changedMore === null ? null : (
                    <p className="text-xs text-muted-foreground">{view.changedMore}</p>
                  )}
                </AvalonWorkSection>
              </div>
              {view.repos.length === 0 ? null : (
                <AvalonWorkSection title={AVALON_PROJECTS.code}>
                  <p className="text-sm text-foreground">{view.repos.join(", ")}</p>
                  <p className="text-xs text-muted-foreground">{AVALON_PROJECTS.codeHint}</p>
                </AvalonWorkSection>
              )}
              {view.notes === null ? null : (
                <AvalonWorkSection title={AVALON_PROJECTS.notes}>
                  <p className="whitespace-pre-wrap text-sm text-foreground">{view.notes}</p>
                </AvalonWorkSection>
              )}
              {canChange ? (
                <div className="flex items-start justify-between gap-4">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <Label htmlFor={privateId}>{AVALON_PROJECTS.privateLabel}</Label>
                    <p className="text-xs text-muted-foreground">{view.privacy.note}</p>
                  </div>
                  <Switch
                    id={privateId}
                    checked={view.privacy.private}
                    // Its client keeps it private whatever its own label says, so there is nothing to change.
                    disabled={busy || view.privacy.inherited}
                    onCheckedChange={(checked) => void change({ sensitive: checked })}
                  />
                </div>
              ) : null}
            </div>
          </AvalonWorkSection>
        </div>
      </div>
      {addingMilestone ? (
        <AvalonMilestoneDialog
          environmentId={environmentId}
          orgId={orgId}
          project={view.key}
          onSaved={() => {
            setAddingMilestone(false);
            props.onRefresh();
          }}
          onOpenExisting={(key) => {
            setAddingMilestone(false);
            props.onOpenTask(key);
          }}
          onClose={() => setAddingMilestone(false)}
        />
      ) : null}
      {choosingLead ? (
        <AvalonProjectLeadSheet
          current={view.lead.personId}
          me={props.directory.names.me}
          people={props.directory.people}
          busy={busy}
          onSave={async (personId) => {
            if (await change({ owner: { _tag: "person", personId } })) setChoosingLead(false);
          }}
          onClose={() => setChoosingLead(false)}
        />
      ) : null}
      {ownerLevel && historyOpen ? (
        <AvalonProjectHistorySheet
          environmentId={environmentId}
          orgId={orgId}
          projectKey={view.key}
          projectName={view.name}
          seq={page.seq}
          names={names}
          now={now}
          onOpenTask={(key) => {
            setHistoryOpen(false);
            props.onOpenTask(key);
          }}
          onClose={() => setHistoryOpen(false)}
        />
      ) : null}
      {pinning ? (
        <AvalonPinToChatDialog
          open={pinning}
          onOpenChange={setPinning}
          environmentId={environmentId}
          orgId={orgId}
          recordKey={view.key}
          recordTitle={view.name}
        />
      ) : null}
      {editing && canEdit ? (
        <AvalonProjectDialog
          environmentId={environmentId}
          orgId={orgId}
          editing={{ project: page.project, targetDay: view.targetDay }}
          detailsOnly={!ownerLevel}
          party={null}
          choices={props.choices}
          onSaved={() => {
            setEditing(false);
            props.onRefresh();
          }}
          onOpenExisting={(key) => {
            setEditing(false);
            props.onOpenProject(key);
          }}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </>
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
    readonly openKey: AvalonRecordKey | null;
    readonly onOpenTask: (key: AvalonRecordKey) => void;
    readonly onAddTask: (() => void) | null;
    readonly onSeeTasks: (view: AvalonWorkViewId) => void;
  },
) {
  const taskChat = { environmentId: props.environmentId, onOpen: useAvalonOpenTaskChat(props) };
  const { view } = props;
  const read = useAvalonProjectTasks(props, view.key, AVALON_PROJECT_SHOWN.web.tasks);
  const tasks = avalonProjectTasks(read, view.openTasks);
  const next = view.nextMilestone;
  const none = tasks.open === 0 && view.closedTasks === null;
  return (
    <AvalonWorkSection title={none ? AVALON_PROJECTS.tasks : AVALON_PROJECTS.tasksOpen(tasks.open)}>
      {none && next === null ? (
        <p className="text-sm text-muted-foreground">{AVALON_PROJECTS.noTasks}</p>
      ) : null}
      {next === null && tasks.records.length === 0 ? null : (
        <ul className="-mx-2 flex flex-col">
          {next === null ? null : (
            <li>
              <button
                type="button"
                onClick={() => props.onOpenTask(next.key)}
                className="flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
              >
                <FlagIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm text-foreground">{next.title}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {`${AVALON_PROJECTS.milestone} · ${next.line}`}
                  </span>
                </span>
                <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          )}
          {tasks.records.map((record) => (
            <li key={record.key}>
              <AvalonWorkRow
                chat={taskChat}
                row={avalonWorkRow(record, props.names, props.now, {
                  party: null,
                  project: view.ref,
                })}
                saving={false}
                selected={props.openKey === record.key}
                onOpen={() => props.onOpenTask(record.key)}
                onAct={null}
              />
            </li>
          ))}
        </ul>
      )}
      {tasks.all === null && props.onAddTask === null ? null : (
        <div className="flex flex-wrap gap-1">
          {tasks.all === null ? null : (
            <Button size="xs" variant="ghost" onClick={() => props.onSeeTasks("open")}>
              {tasks.all}
              <ChevronRightIcon />
            </Button>
          )}
          {props.onAddTask === null ? null : (
            <Button size="xs" variant="ghost" onClick={props.onAddTask}>
              <PlusIcon />
              {none ? AVALON_PROJECTS.addFirstTask : AVALON_PROJECTS.addATask}
            </Button>
          )}
        </div>
      )}
      {view.closedTasks === null ? null : (
        <AvalonWorkSection
          title={view.closedTasks.label}
          fold={{ summary: view.closedTasks.detail, onOpen: () => props.onSeeTasks("closed") }}
        >
          {null}
        </AvalonWorkSection>
      )}
    </AvalonWorkSection>
  );
}

/** A project's full history for the owner level, opened from the since-looked line. */
function AvalonProjectHistorySheet(
  props: AvalonWorkTarget & {
    readonly projectKey: AvalonRecordKey;
    readonly projectName: string;
    readonly seq: number;
    readonly names: AvalonWorkNames;
    readonly now: Date;
    readonly onOpenTask: (key: AvalonRecordKey) => void;
    readonly onClose: () => void;
  },
) {
  const m = useMessages();
  const history = useAvalonWorkHistory(props, props.projectKey, props.seq);
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <SheetPopup side="right">
        <SheetHeader>
          <SheetTitle>{AVALON_CLIENTS.history}</SheetTitle>
          <SheetDescription>{props.projectName}</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-6 pb-6">
          {history.state.loading ? (
            <div role="status" aria-label={AVALON_CLIENTS.history}>
              <AvalonWorkRowSkeletons />
            </div>
          ) : history.state.failed !== null ? (
            <div>
              <Button size="xs" variant="outline" onClick={history.list.refresh}>
                {m(AVALON_RETRY)}
              </Button>
            </div>
          ) : history.state.records.length === 0 ? (
            <p className="text-sm text-muted-foreground">{AVALON_CLIENTS.noHistory}</p>
          ) : (
            <AvalonWorkTimeline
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
            <div>
              <Button
                size="xs"
                variant="outline"
                disabled={history.state.loadingMore}
                aria-busy={history.state.loadingMore}
                onClick={() => void history.list.loadMore()}
              >
                {history.state.moreFailed ? m(AVALON_RETRY) : AVALON_CLIENTS.earlier}
              </Button>
            </div>
          ) : null}
        </div>
      </SheetPopup>
    </Sheet>
  );
}

/** The owner picks who leads a project; the host applies it on the lead's next request. */
function AvalonProjectLeadSheet(props: {
  readonly current: AvalonPersonId | null;
  readonly me: AvalonPersonId | null;
  readonly people: Parameters<typeof avalonProjectLeadChoices>[0];
  readonly busy: boolean;
  readonly onSave: (personId: AvalonPersonId) => Promise<void>;
  readonly onClose: () => void;
}) {
  const choices = avalonProjectLeadChoices(props.people);
  const [picked, setPicked] = useState<AvalonPersonId | null>(props.current);
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open && !props.busy) props.onClose();
      }}
    >
      <SheetPopup side="right">
        <SheetHeader>
          <SheetTitle>{AVALON_PROJECT_LEAD.choose}</SheetTitle>
          <SheetDescription>{AVALON_PROJECT_LEAD.detail}</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 pb-6">
          <AvalonPeoplePickerList
            choices={avalonPeoplePickerChoices(
              choices.map((choice) => ({
                who: { _tag: "person", personId: choice.personId },
                name: choice.name,
              })),
              props.current === null ? null : { _tag: "person", personId: props.current },
            )}
            me={props.me}
            agentLine={null}
            currentLine={AVALON_PROJECT_LEAD.leads}
            several={false}
            picked={picked === null ? null : `person:${picked}`}
            disabled={props.busy}
            onPick={(key) => {
              const choice = choices.find((held) => `person:${held.personId}` === key);
              if (choice !== undefined) setPicked(choice.personId);
            }}
          />
        </div>
        <div className="flex justify-end gap-2 border-t border-border px-6 py-4">
          <Button variant="outline" disabled={props.busy} onClick={props.onClose}>
            Cancel
          </Button>
          <Button
            disabled={props.busy || picked === null || picked === props.current}
            aria-busy={props.busy}
            onClick={() => {
              if (picked !== null) void props.onSave(picked);
            }}
          >
            {AVALON_PROJECT_LEAD.save}
          </Button>
        </div>
      </SheetPopup>
    </Sheet>
  );
}
