import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_HOST_OFFLINE,
  AVALON_READ_COPY,
  AVALON_RETRY,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_HOME,
  AVALON_HOME_FILTERS,
  avalonWaitingKind,
  type AvalonHomeFilter,
} from "@t3tools/client-runtime/avalon/avalonHome";
import { avalonWaitingAskId } from "@t3tools/client-runtime/avalon/avalonWaitingAsk";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import {
  AVALON_THREAD_GROUP_COPY,
  avalonWaitsForStalledReason,
  selectAvalonInboxView,
  type AvalonWaitsForGroup,
} from "@t3tools/client-runtime/avalon/avalonInboxModel";
import { toServerClock } from "@t3tools/client-runtime/clock";
import {
  avalonAskedRecord,
  avalonOpenSpaceWaitsSummary,
} from "@t3tools/client-runtime/avalon/engine/waits";
import {
  avalonDirectory,
  avalonMeIn,
  avalonWaitingRowView,
} from "@t3tools/client-runtime/avalon/avalonScreenState";
import {
  AVALON_DISMISS_ALL,
  avalonDismissAllDone,
  avalonDismissAllProblem,
} from "@t3tools/client-runtime/avalon/avalonWorkHome";
import {
  rereadAvalonHome,
  useAvalonHome,
} from "@t3tools/client-runtime/avalon/react/useAvalonBell";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonWaitingId } from "@t3tools/contracts/avalonChat";
import { Link } from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";
import { ChevronRightIcon, CircleCheckIcon, EllipsisIcon } from "lucide-react";
import { useRef, useState, useSyncExternalStore } from "react";

import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { Alert, AlertDescription } from "../components/ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Button } from "../components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../components/ui/empty";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { useSidebar } from "../components/ui/sidebar";
import { Spinner } from "../components/ui/spinner";
import { ACTION_ICONS } from "./avalonActionIcons";
import { getDocumentActivity, subscribeDocumentActivity } from "../lib/documentActivity";
import { cn } from "../lib/utils";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonBell } from "./avalonBellState";
import { avalonClient } from "./avalonClient";
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";
import { AvalonHomeNews } from "./AvalonHomeNews";
import { avalonLazy, AvalonLazy } from "./AvalonLazy";
import { AvalonLoadingLine } from "./AvalonPageLine";
import { AvalonPhoneBellBack } from "./AvalonPhoneBell";
import { useAvalonSignedOutHost } from "./avalonSignedOutHostState";
import { AvalonNoticeMark } from "./AvalonNoticeMark";
import { AvalonStandInLine } from "./AvalonStandInLine";
import { avalonDeadEndCopy } from "./avalonTeammateMark";
import { AvalonWaitsForFolds } from "./AvalonWaitsFor";
import {
  SPACE_CANVAS,
  SPACE_HAIRLINE,
  SPACE_RAISED,
  SPACE_ROW_STATES,
  SPACE_VARS,
  SpaceHeading,
  SpaceRowSkeletons,
} from "./space/surfaces";
import { useNowMinuteMs } from "./useAvalonClock";
import {
  avalonHostKeptTarget,
  useAvalonHost,
  useAvalonHostAt,
  useAvalonInbox,
} from "./useAvalonHost";
import { useAvalonInboxShown, useAvalonOpenState } from "./useAvalonSidebarAttention";
import type { AvalonWorkTarget } from "./useAvalonWork";
import { EngineWaitsSection } from "./engine/EngineWaitsSection";
import { useAvalonPageTitle } from "./avalonPageTitle";

const OFFLINE_COPY = {
  title: AVALON_HOST_OFFLINE,
  detail: msg("Items waiting on you come back when the connection does."),
};

const AvalonConnectServer = avalonLazy(() =>
  import("./AvalonConnectServer").then((module) => ({ default: module.AvalonConnectServer })),
);
const AvalonSignedOutHost = avalonLazy(() =>
  import("./AvalonConnectServer").then((module) => ({ default: module.AvalonSignedOutHost })),
);
const AvalonAskDialog = avalonLazy(() =>
  import("./AvalonWaitingAsk").then((module) => ({ default: module.AvalonAskDialog })),
);
const AvalonWaitingAsk = avalonLazy(() =>
  import("./AvalonWaitingAsk").then((module) => {
    void AvalonAskDialog.load();
    return { default: module.AvalonWaitingAsk };
  }),
);

const readLooking = () => {
  const { visible, focused } = getDocumentActivity();
  return visible && focused;
};

function useAvalonWaitingView(
  props: AvalonWorkTarget,
  doneRef: React.RefObject<HTMLParagraphElement | null>,
  sectionRef: React.RefObject<HTMLDivElement | null>,
) {
  const { environmentId, orgId } = props;
  const held = useAvalonInbox();
  const { host, reread } = held;
  const state = useAvalonInboxShown(held.state, props);
  const open = useAvalonOpenState(props);
  const spaceWaits = avalonOpenSpaceWaitsSummary(open.value);
  const mayRead = useAtomValue(avalonBell.listRead.permissionAtom(environmentId));
  const readNews = useAtomCommand(avalonBell.read, { reportFailure: false });
  const [filter, setFilter] = useState<AvalonHomeFilter>("all");
  const looking = useSyncExternalStore(subscribeDocumentActivity, readLooking);
  const home = useAvalonHome(avalonBell, mayRead ? props : null, {
    waits: spaceWaits,
    // A window left open on Home, or news filtered out of it, reads nothing: what is read rings
    // no phone.
    looking: looking && filter !== "needsYou",
    newsAlone: filter === "news",
    online: avalonHostLink(host) === "connected",
    read: async (upTo, target) => {
      const result = await readNews({
        environmentId: target.environmentId,
        input: { orgId: target.orgId, upTo },
      });
      return result._tag === "Success";
    },
  });
  const nowMs = useNowMinuteMs();
  const [inPlaceId, setInPlace] = useState<AvalonWaitingId | null>(null);
  const dismissAll = useAvalonWaitingDismissAll(props, doneRef, sectionRef);

  const ready = state._tag === "ready" ? state : null;
  const inbox = ready === null ? null : ready.inbox.value;
  const view = inbox === null ? null : selectAvalonInboxView(inbox);
  const directory = avalonDirectory(host);
  const viewerPersonId = avalonMeIn(host, orgId);
  const waiting = (view?.waiting ?? []).filter((item) => item.orgId === orgId);
  const waitsFor = (view?.waitsFor ?? []).flatMap((group) => {
    const items = group.items.filter((item) => item.orgId === orgId);
    return items.length === 0 ? [] : [{ ...group, items }];
  });
  const chats = inbox?.chats ?? [];
  const questions = waiting.filter(
    (item) => item.reason === "question" && item.personId === viewerPersonId,
  ).length;
  // One question has its own Dismiss on its card; two or more can go at once.
  const offerDismiss = dismissAll.allowed && questions >= 2;
  const waitingTotal = waiting.length + spaceWaits.total;

  const statusNowMs = toServerClock(environmentId, nowMs);
  const isGroupStalled = (group: AvalonWaitsForGroup) =>
    avalonWaitsForStalledReason(group, statusNowMs) !== null;
  const orderedWaitsFor = [...waitsFor].sort(
    (a, b) => Number(isGroupStalled(b)) - Number(isGroupStalled(a)),
  );
  const anyStalled = orderedWaitsFor.some(isGroupStalled);
  const totalWaitsFor = orderedWaitsFor.reduce((sum, group) => sum + group.items.length, 0);

  return {
    state,
    reread,
    home,
    filter,
    setFilter,
    nowMs,
    statusNowMs,
    inPlace: inPlaceId === null ? null : waiting.find((item) => item.waitingId === inPlaceId),
    setInPlace,
    dismissAll,
    directory,
    viewerPersonId,
    waiting,
    spaceWaits,
    openPending: open.pending,
    waitingTotal,
    orderedWaitsFor,
    chats,
    questions,
    offerDismiss,
    anyStalled,
    totalWaitsFor,
  };
}

function AvalonWaitingDismissMenu(props: {
  readonly onAsk: (event: React.MouseEvent<HTMLElement>) => void;
}) {
  const gt = useGT();
  return (
    <Menu>
      <MenuTrigger
        render={<Button size="icon-sm" variant="ghost" aria-label={gt`Notification actions`} />}
      >
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={props.onAsk}>
          <ACTION_ICONS.drop />
          {gt`Dismiss all`}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

/** Home once there is a company to read; until then, why there isn't. */
function AvalonHomeOnceRead(props: { readonly children?: React.ReactNode }) {
  const gt = useGT();
  const m = useMessages();
  const { host, state, retry } = useAvalonInbox();
  const signedOut = useAvalonSignedOutHost(host);
  if (signedOut !== null) {
    return (
      <AvalonLazy fallback={<AvalonLoadingLine />}>
        <AvalonSignedOutHost host={signedOut} />
      </AvalonLazy>
    );
  }
  if (state._tag === "loading") {
    return (
      <div role="status" aria-label={gt`Loading`}>
        <SpaceRowSkeletons rows={3} />
      </div>
    );
  }
  if (state._tag === "error") {
    return (
      <div className="flex flex-col items-start gap-3">
        <Alert variant="error">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
        <Button size="sm" variant="outline" onClick={retry}>
          {m(AVALON_RETRY)}
        </Button>
      </div>
    );
  }
  if (state._tag === "noHost") {
    return (
      <AvalonLazy fallback={<AvalonLoadingLine />}>
        <AvalonConnectServer />
      </AvalonLazy>
    );
  }
  if (state._tag === "ready") return props.children;
  const copy =
    state._tag === "offline"
      ? { title: m(OFFLINE_COPY.title), detail: m(OFFLINE_COPY.detail) }
      : avalonDeadEndCopy(state._tag, m);
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyTitle>{copy.title}</EmptyTitle>
        <EmptyDescription>{copy.detail}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function AvalonWaitingContent(props: {
  readonly environmentId: AvalonWorkTarget["environmentId"];
  readonly orgId: AvalonWorkTarget["orgId"];
  readonly view: ReturnType<typeof useAvalonWaitingView>;
  readonly doneRef: React.RefObject<HTMLParagraphElement | null>;
}) {
  const { environmentId, view, doneRef } = props;
  const gt = useGT();
  const m = useMessages();
  const {
    state,
    reread,
    home,
    filter,
    setFilter,
    nowMs,
    statusNowMs,
    setInPlace,
    dismissAll,
    directory,
    viewerPersonId,
    waiting,
    spaceWaits,
    openPending,
    waitingTotal,
    orderedWaitsFor,
    chats,
    anyStalled,
    totalWaitsFor,
  } = view;
  if (state._tag !== "ready") return null;
  const hasNews = home.news.length > 0 || home.end !== "all";
  const empty = waitingTotal === 0 && orderedWaitsFor.length === 0 && !hasNews;
  const showsNeeds = filter !== "news" && waitingTotal > 0;
  const showsOthers = filter === "all" && orderedWaitsFor.length > 0;
  const showsNews = filter !== "needsYou" && hasNews;
  const filteredOut = !showsNeeds && !showsOthers && !showsNews;
  const openFallback =
    openPending === "loading" ? (
      <div role="status" aria-label={gt`Loading`}>
        <SpaceRowSkeletons rows={3} />
      </div>
    ) : openPending === "failed" ? (
      <div className="flex flex-col items-start gap-3">
        <Alert variant="error">
          <AlertDescription>{m(AVALON_HOME.failedNeeds)}</AlertDescription>
        </Alert>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            void rereadAvalonHome(appAtomRegistry, avalonClient, avalonBell, {
              environmentId,
              orgId: props.orgId,
            })
          }
        >
          {m(AVALON_RETRY)}
        </Button>
      </div>
    ) : null;

  return (
    <>
      {state.offline ? (
        <p role="status" className="text-xs text-muted-foreground">
          {gt`Offline. Showing the last update.`}
        </p>
      ) : (
        <AvalonStandInLine className="text-xs text-muted-foreground" />
      )}
      <p
        ref={doneRef}
        role="status"
        tabIndex={-1}
        className="text-xs text-muted-foreground outline-none empty:hidden"
      >
        {dismissAll.done}
      </p>
      {empty && openFallback !== null ? (
        openFallback
      ) : empty ? (
        <Empty size="compact" data-avalon-caught-up="">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CircleCheckIcon />
            </EmptyMedia>
            <EmptyTitle>{m(AVALON_HOME.empty)}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <ToggleGroup
            variant="segmented"
            aria-label={m(AVALON_HOME.filter)}
            value={[filter]}
            onValueChange={([next]) => {
              const picked = AVALON_HOME_FILTERS.find((one) => one.id === next);
              if (picked !== undefined) setFilter(picked.id);
            }}
          >
            {AVALON_HOME_FILTERS.map(({ id, label }) => (
              <Toggle key={id} value={id}>
                {m(label)}
                {id === "needsYou" && waitingTotal > 0 ? (
                  <span className="text-xs tabular-nums">{waitingTotal}</span>
                ) : null}
              </Toggle>
            ))}
          </ToggleGroup>
          {filteredOut && filter !== "news" && openFallback !== null ? (
            openFallback
          ) : filteredOut ? (
            <Empty size="compact">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <CircleCheckIcon />
                </EmptyMedia>
                <EmptyTitle>
                  {m(filter === "news" ? AVALON_HOME.noNews : AVALON_HOME.empty)}
                </EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : null}
          {showsNeeds ? (
            <section aria-label={m(AVALON_HOME.needsYou)} className="flex flex-col gap-2">
              {showsNews || showsOthers ? (
                <SpaceHeading className="px-1" title={m(AVALON_HOME.needsYou)} />
              ) : null}
              {waiting.length > 0 ? (
                <ul className="flex flex-col gap-2">
                  {waiting.map((item) => {
                    const row = avalonWaitingRowView(item, chats, directory.agentNames);
                    const record = avalonAskedRecord(
                      home.asked.get(item.waitingId),
                      new Date(nowMs),
                    );
                    const hasWaitingAsk = row.asking === null && avalonWaitingAskId(item) !== null;
                    const titleId = `avalon-waiting-${item.waitingId}`;
                    const openProps = {
                      size: "compact",
                      variant: "outline",
                      className: "self-start",
                      "aria-describedby": titleId,
                    } as const;
                    const open = row.opensChat ? (
                      <Button
                        {...openProps}
                        render={
                          <Link
                            to="/avalon/$environmentId/$orgId/$chatId"
                            params={{ environmentId, orgId: item.orgId, chatId: item.chatId }}
                            search={item.messageId === null ? {} : { message: item.messageId }}
                          />
                        }
                      >
                        {m(AVALON_HOME.open)}
                      </Button>
                    ) : item.askId === undefined ? null : (
                      <Button
                        {...openProps}
                        aria-haspopup="dialog"
                        onClick={() => setInPlace(item.waitingId)}
                      >
                        {m(AVALON_HOME.open)}
                      </Button>
                    );
                    const body = (
                      <>
                        <AvalonNoticeMark kind={avalonWaitingKind(item)} />
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <span
                            id={titleId}
                            // Cut only past any question that is answered from its row.
                            className={cn(
                              "text-sm font-medium wrap-anywhere text-foreground",
                              row.title.length > 300 && "line-clamp-6",
                            )}
                          >
                            {row.title}
                          </span>
                          <span className="text-xs text-muted-foreground">{row.about}</span>
                          {row.excerpt === null ? null : (
                            <span className="line-clamp-4 text-sm wrap-anywhere whitespace-pre-line text-foreground">
                              {row.excerpt}
                            </span>
                          )}
                          {row.asking === null ? null : (
                            <span className="text-xs text-muted-foreground">{row.asking}</span>
                          )}
                        </div>
                      </>
                    );
                    return (
                      <li
                        key={item.waitingId}
                        className={cn("overflow-hidden rounded-xl", SPACE_RAISED)}
                      >
                        {row.opensChat ? (
                          <Link
                            to="/avalon/$environmentId/$orgId/$chatId"
                            params={{
                              environmentId,
                              orgId: item.orgId,
                              chatId: item.chatId,
                            }}
                            search={item.messageId === null ? {} : { message: item.messageId }}
                            className={cn("flex items-start gap-3 px-4 py-3.5", SPACE_ROW_STATES)}
                          >
                            {body}
                            <ChevronRightIcon
                              aria-hidden
                              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                            />
                          </Link>
                        ) : item.askId === undefined ? (
                          <div className="flex items-start gap-3 px-4 py-3.5">{body}</div>
                        ) : (
                          <button
                            type="button"
                            aria-haspopup="dialog"
                            onClick={() => setInPlace(item.waitingId)}
                            className={cn(
                              "flex w-full items-start gap-3 px-4 py-3.5 text-start",
                              SPACE_ROW_STATES,
                            )}
                          >
                            {body}
                            <ChevronRightIcon
                              aria-hidden
                              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                            />
                          </button>
                        )}
                        {record === null ? null : (
                          <Link
                            to="/avalon/$environmentId/$orgId/engine/$space"
                            params={{ environmentId, orgId: item.orgId, space: record.space }}
                            search={{ record: record.recordId }}
                            className={cn(
                              "flex min-h-11 items-center gap-3 border-t px-4 py-2 text-xs text-muted-foreground",
                              SPACE_HAIRLINE,
                              SPACE_ROW_STATES,
                            )}
                          >
                            <span className="min-w-0 flex-1 truncate">
                              <span className="font-medium text-foreground">{record.title}</span>
                              {record.detail === "" ? null : ` · ${record.detail}`}
                            </span>
                            <ChevronRightIcon
                              aria-hidden
                              className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
                            />
                          </Link>
                        )}
                        {hasWaitingAsk ? (
                          <div className={cn("border-t px-2 pt-2.5 empty:hidden", SPACE_HAIRLINE)}>
                            <AvalonLazy fallback={<AvalonLoadingLine />}>
                              <AvalonWaitingAsk
                                item={item}
                                viewerPersonId={viewerPersonId}
                                environmentId={environmentId}
                                chats={chats}
                                open={open}
                                onReread={reread}
                              />
                            </AvalonLazy>
                          </div>
                        ) : item.widgetId === null ||
                          row.asking !== null ||
                          open === null ? null : (
                          <div className={cn("flex border-t px-4 py-2.5", SPACE_HAIRLINE)}>
                            {open}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              <EngineWaitsSection
                environmentId={environmentId}
                orgId={props.orgId}
                rows={home.waits}
                batches={spaceWaits.batches}
                nowMs={nowMs}
                onUnfold={home.unfold}
              />
            </section>
          ) : null}
          {showsOthers ? (
            <section className="flex flex-col gap-2">
              <SpaceHeading
                className="px-1"
                title={AVALON_THREAD_GROUP_COPY.waitingOnOthers}
                count={totalWaitsFor}
                aside={
                  anyStalled ? undefined : (
                    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span aria-hidden className="size-1.5 rounded-full bg-muted-foreground/60" />
                      {AVALON_THREAD_GROUP_COPY.covered}
                    </span>
                  )
                }
              />
              <div className={cn("rounded-xl p-1", SPACE_RAISED)}>
                <AvalonWaitsForFolds
                  groups={orderedWaitsFor}
                  chats={chats}
                  directory={directory}
                  nowMs={statusNowMs}
                />
              </div>
            </section>
          ) : null}
          {showsNews ? (
            <AvalonHomeNews
              target={{ environmentId, orgId: props.orgId }}
              home={home}
              titled={showsNeeds || showsOthers}
            />
          ) : null}
        </>
      )}
    </>
  );
}

function AvalonWaitingDialogs(props: {
  readonly environmentId: AvalonWorkTarget["environmentId"];
  readonly view: ReturnType<typeof useAvalonWaitingView>;
}) {
  const { environmentId, view } = props;
  const { inPlace, setInPlace, viewerPersonId, chats, directory, dismissAll, questions } = view;
  return (
    <>
      {inPlace?.askId === undefined ? null : (
        <AvalonLazy line fallback={<AvalonLoadingLine />} onDismiss={() => setInPlace(null)}>
          <AvalonAskDialog
            askId={inPlace.askId}
            environmentId={environmentId}
            orgId={inPlace.orgId}
            viewerPersonId={viewerPersonId}
            chats={chats}
            label={
              inPlace.question ?? avalonWaitingRowView(inPlace, chats, directory.agentNames).label
            }
            open
            onOpenChange={(next) => {
              if (!next) setInPlace(null);
            }}
          />
        </AvalonLazy>
      )}
      <AvalonWaitingDismissAllDialog {...dismissAll} questions={questions} />
    </>
  );
}

function AvalonHomeFrame({
  actions,
  sectionRef,
  children,
  back,
  starts = false,
}: {
  /** The company whose Chats a phone goes back to. */
  readonly back?: AvalonWorkTarget;
  readonly actions?: React.ReactNode;
  readonly sectionRef?: React.RefObject<HTMLDivElement | null>;
  readonly children: React.ReactNode;
  readonly starts?: boolean | undefined;
}) {
  const m = useMessages();
  const { isMobile } = useSidebar();
  const title = m(starts ? AVALON_HOME.start : AVALON_HOME.title);
  useAvalonPageTitle(title);
  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", SPACE_CANVAS)} style={SPACE_VARS}>
      <WorkspacePageHeader electron={hasDesktopWindowChrome} className="border-b border-border/70">
        {isMobile && back !== undefined ? <AvalonPhoneBellBack {...back} /> : null}
        <WorkspaceBreadcrumb ariaLabel={title}>
          <WorkspaceBreadcrumbItem current>
            <h1 className="truncate">{title}</h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        <div className="ms-auto flex shrink-0 items-center gap-1">{actions}</div>
      </WorkspacePageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain scrollbar-gutter-both">
        <div
          ref={sectionRef}
          tabIndex={-1}
          className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-5 px-4 py-5 outline-none sm:px-6"
        >
          {children}
        </div>
      </div>
    </div>
  );
}

interface AvalonHomeProps {
  /** Drawn over what needs the person, such as a new company's first steps. */
  readonly above?: React.ReactNode;
  readonly actions?: React.ReactNode;
  /** The company has no Space yet, so this is where it starts. */
  readonly starts?: boolean;
}

/** Home: what needs this person, with its answers in place, then what is new. */
export function AvalonHomePage(props: AvalonHomeProps) {
  const target = avalonHostKeptTarget(useAvalonHost());
  return target === null ? (
    <AvalonHomeFrame actions={props.actions}>
      <AvalonHomeOnceRead />
    </AvalonHomeFrame>
  ) : (
    <AvalonCompanyHome key={`${target.environmentId}:${target.orgId}`} {...target} {...props} />
  );
}

function AvalonCompanyHome(props: AvalonWorkTarget & AvalonHomeProps) {
  const doneRef = useRef<HTMLParagraphElement>(null);
  const sectionRef = useRef<HTMLDivElement>(null);
  const view = useAvalonWaitingView(props, doneRef, sectionRef);
  return (
    <>
      <AvalonHomeFrame
        sectionRef={sectionRef}
        back={{ environmentId: props.environmentId, orgId: props.orgId }}
        starts={props.starts}
        actions={
          <>
            {view.offerDismiss ? <AvalonWaitingDismissMenu onAsk={view.dismissAll.ask} /> : null}
            {props.actions}
          </>
        }
      >
        {props.above}
        <AvalonHomeOnceRead>
          <AvalonWaitingContent
            environmentId={props.environmentId}
            orgId={props.orgId}
            view={view}
            doneRef={doneRef}
          />
        </AvalonHomeOnceRead>
      </AvalonHomeFrame>
      <AvalonWaitingDialogs environmentId={props.environmentId} view={view} />
    </>
  );
}

function useAvalonWaitingDismissAll(
  target: AvalonWorkTarget,
  doneRef: React.RefObject<HTMLParagraphElement | null>,
  sectionRef: React.RefObject<HTMLDivElement | null>,
) {
  const m = useMessages();
  const dismiss = useAtomCommand(avalonClient.asksDismissAll, { reportFailure: false });
  const permission = avalonClient.asksDismissAll.permissionAtom(target.environmentId);
  const allowed = useAtomValue(permission);
  const link = avalonHostLink(useAvalonHostAt(target.environmentId));
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; retry: boolean } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const succeeded = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  return {
    m,
    allowed,
    link,
    asking,
    busy,
    problem,
    done,
    finalFocus: () => {
      if (succeeded.current) return doneRef.current;
      const back = opener.current;
      return back !== null && back.isConnected ? back : sectionRef.current;
    },
    ask: (event: React.MouseEvent<HTMLElement>) => {
      opener.current = event.currentTarget;
      succeeded.current = false;
      setProblem(null);
      setDone(null);
      setAsking(true);
    },
    close: () => {
      if (!busy) setAsking(false);
    },
    confirm: async () => {
      if (!appAtomRegistry.get(permission)) return;
      setBusy(true);
      setProblem(null);
      const result = await dismiss({
        environmentId: target.environmentId,
        input: { orgId: target.orgId },
      });
      setBusy(false);
      if (result._tag === "Success") {
        succeeded.current = true;
        setDone(avalonDismissAllDone(result.value, m));
        setAsking(false);
      } else setProblem(avalonDismissAllProblem(squashAtomCommandFailure(result), m));
    },
  };
}

function AvalonWaitingDismissAllDialog(
  props: Pick<
    ReturnType<typeof useAvalonWaitingDismissAll>,
    "m" | "allowed" | "asking" | "busy" | "link" | "problem" | "finalFocus" | "close" | "confirm"
  > & { readonly questions: number },
) {
  const { m } = props;
  const why = !props.allowed
    ? { text: m(AVALON_DISMISS_ALL.refused), retry: false }
    : props.link === "offline"
      ? { text: m(AVALON_DISMISS_ALL.offline), retry: true }
      : props.problem;
  const canPress = props.allowed && (props.problem === null || props.problem.retry);
  return (
    <AlertDialog
      open={props.asking}
      onOpenChange={(open) => {
        if (!open) props.close();
      }}
    >
      <AlertDialogPopup finalFocus={props.finalFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>{m(AVALON_DISMISS_ALL.title)}</AlertDialogTitle>
          <AlertDialogDescription>
            {m(AVALON_DISMISS_ALL.open(props.questions))} {m(AVALON_DISMISS_ALL.detail)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {why === null ? null : (
          <p
            role="alert"
            className="px-6 text-center text-sm text-destructive-foreground sm:text-start"
          >
            {why.text}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" disabled={props.busy} />}>
            {m(AVALON_DISMISS_ALL.cancel)}
          </AlertDialogClose>
          {canPress ? (
            <Button
              variant="destructive"
              disabled={props.busy || props.link !== "connected"}
              aria-busy={props.busy}
              onClick={() => void props.confirm()}
            >
              {props.busy ? <Spinner aria-hidden role="presentation" /> : null}
              {m(props.problem === null ? AVALON_DISMISS_ALL.dismiss : AVALON_READ_COPY.retry)}
            </Button>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
