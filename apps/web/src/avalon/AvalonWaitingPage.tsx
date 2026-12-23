import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_HOST_OFFLINE,
  AVALON_READ_COPY,
  AVALON_RETRY,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import {
  AVALON_THREAD_GROUP_COPY,
  AVALON_WAITS_FOR_STALLED_MS,
  AVALON_WAITING_TITLE,
  selectAvalonInboxView,
  type AvalonWaitsForGroup,
} from "@t3tools/client-runtime/avalon/avalonInboxModel";
import {
  avalonDirectory,
  avalonMeIn,
  avalonWaitingBannerView,
  avalonWaitingRowView,
} from "@t3tools/client-runtime/avalon/avalonScreenState";
import {
  AVALON_DISMISS_ALL,
  avalonDismissAllDone,
  avalonDismissAllProblem,
} from "@t3tools/client-runtime/avalon/avalonWorkHome";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonWaitingItem } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";
import { ChevronRightIcon, CircleCheckIcon, EllipsisIcon } from "lucide-react";
import { useRef, useState } from "react";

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
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../components/ui/empty";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { Spinner } from "../components/ui/spinner";
import { cn } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient } from "./avalonClient";
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";
import { avalonLazy, AvalonLazy } from "./AvalonLazy";
import { AvalonLoadingLine } from "./AvalonPageLine";
import { useAvalonSignedOutHost } from "./avalonSignedOutHostState";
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
import { useAvalonHostAt, useAvalonInbox } from "./useAvalonHost";
import { useAvalonInboxShown, useAvalonOpenSpaceWaits } from "./useAvalonSidebarAttention";
import type { AvalonWorkTarget } from "./useAvalonWork";
import { EngineWaitsSection } from "./engine/EngineWaitsSection";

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

function useAvalonWaitingView(
  props: AvalonWorkTarget,
  doneRef: React.RefObject<HTMLParagraphElement | null>,
  sectionRef: React.RefObject<HTMLDivElement | null>,
) {
  const { orgId } = props;
  const held = useAvalonInbox();
  const { host, retry, reread } = held;
  const state = useAvalonInboxShown(held.state, props);
  const spaceWaits = useAvalonOpenSpaceWaits(props);
  const signedOut = useAvalonSignedOutHost(host);
  const nowMs = useNowMinuteMs();
  const [inPlace, setInPlace] = useState<AvalonWaitingItem | null>(null);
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
  const banner = view === null ? null : avalonWaitingBannerView(waiting, waitsFor, chats);
  const questions = waiting.filter(
    (item) => item.reason === "question" && item.personId === viewerPersonId,
  ).length;
  const offerDismiss = dismissAll.allowed && questions > 0;
  const waitingTotal = waiting.length + spaceWaits.total;
  const heading =
    waitingTotal > 0 ? `${AVALON_WAITING_TITLE} · ${waitingTotal}` : AVALON_WAITING_TITLE;

  const isGroupStalled = (group: AvalonWaitsForGroup) =>
    group.items.some((item) => {
      const createdAt = Date.parse(item.createdAt);
      return !Number.isNaN(createdAt) && nowMs - createdAt >= AVALON_WAITS_FOR_STALLED_MS;
    });
  const orderedWaitsFor = [...waitsFor].sort(
    (a, b) => Number(isGroupStalled(b)) - Number(isGroupStalled(a)),
  );
  const anyStalled = orderedWaitsFor.some(isGroupStalled);
  const totalWaitsFor = orderedWaitsFor.reduce((sum, group) => sum + group.items.length, 0);

  return {
    state,
    retry,
    reread,
    signedOut,
    nowMs,
    inPlace,
    setInPlace,
    dismissAll,
    directory,
    viewerPersonId,
    waiting,
    spaceWaits,
    waitingTotal,
    orderedWaitsFor,
    chats,
    banner,
    questions,
    offerDismiss,
    heading,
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
        render={<Button size="icon-sm" variant="ghost" aria-label={gt`Waiting actions`} />}
      >
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={props.onAsk}>{gt`Dismiss all`}</MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function AvalonWaitingContent(props: {
  readonly environmentId: AvalonWorkTarget["environmentId"];
  readonly orgId: AvalonWorkTarget["orgId"];
  readonly view: ReturnType<typeof useAvalonWaitingView>;
  readonly doneRef: React.RefObject<HTMLParagraphElement | null>;
  readonly showHeading?: boolean;
  readonly showCaughtUpLine?: boolean;
  readonly emptyDescription: string;
  readonly below?: React.ReactNode;
  readonly hasBelowItems?: boolean;
}) {
  const { environmentId, view, doneRef } = props;
  const gt = useGT();
  const m = useMessages();
  const {
    state,
    retry,
    reread,
    signedOut,
    nowMs,
    setInPlace,
    dismissAll,
    directory,
    viewerPersonId,
    waiting,
    spaceWaits,
    waitingTotal,
    orderedWaitsFor,
    chats,
    banner,
    offerDismiss,
    anyStalled,
    totalWaitsFor,
  } = view;
  const hasBelow = props.hasBelowItems === true;
  const empty = waiting.length === 0 && spaceWaits.total === 0 && orderedWaitsFor.length === 0;

  if (signedOut !== null) {
    return (
      <AvalonLazy fallback={<AvalonLoadingLine />}>
        <AvalonSignedOutHost host={signedOut} />
      </AvalonLazy>
    );
  }
  if (state._tag === "loading") {
    return (
      <>
        <div role="status" aria-label={gt`Loading waiting items`}>
          <SpaceRowSkeletons rows={3} />
        </div>
        {hasBelow ? props.below : null}
      </>
    );
  }
  if (state._tag === "error") {
    return (
      <>
        <div className="flex flex-col items-start gap-3">
          <Alert variant="error">
            <AlertDescription>{state.message}</AlertDescription>
          </Alert>
          <Button size="sm" variant="outline" onClick={retry}>
            {m(AVALON_RETRY)}
          </Button>
        </div>
        {hasBelow ? props.below : null}
      </>
    );
  }
  if (state._tag === "noHost") {
    return (
      <AvalonLazy fallback={<AvalonLoadingLine />}>
        <AvalonConnectServer />
      </AvalonLazy>
    );
  }
  if (state._tag !== "ready") {
    const copy =
      state._tag === "offline"
        ? { title: m(OFFLINE_COPY.title), detail: m(OFFLINE_COPY.detail) }
        : avalonDeadEndCopy(state._tag, m);
    return (
      <>
        <Empty size="compact">
          <EmptyHeader>
            <EmptyTitle>{copy.title}</EmptyTitle>
            <EmptyDescription>{copy.detail}</EmptyDescription>
          </EmptyHeader>
        </Empty>
        {hasBelow ? props.below : null}
      </>
    );
  }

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
      {empty && !hasBelow ? (
        <Empty size="compact">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CircleCheckIcon />
            </EmptyMedia>
            <EmptyTitle>{gt`All caught up`}</EmptyTitle>
            <EmptyDescription>{props.emptyDescription}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          {empty && props.showHeading === true && props.showCaughtUpLine === true ? (
            <SpaceHeading
              className="hidden px-1 md:flex"
              title={AVALON_WAITING_TITLE}
              aside={
                <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  <CircleCheckIcon aria-hidden className="size-3.5" />
                  {gt`All caught up`}
                </span>
              }
            />
          ) : null}
          {!empty && props.showHeading === true && waitingTotal > 0 ? (
            <SpaceHeading
              className="px-1"
              title={AVALON_WAITING_TITLE}
              count={waitingTotal}
              aside={offerDismiss ? <AvalonWaitingDismissMenu onAsk={dismissAll.ask} /> : undefined}
            />
          ) : null}
          {banner !== null && banner.summary !== "" ? (
            <p className="text-sm text-muted-foreground">{banner.summary}</p>
          ) : null}
          {waiting.length > 0 ? (
            <ul className="flex flex-col gap-3">
              {waiting.map((item) => {
                const row = avalonWaitingRowView(item, chats, directory.agentNames);
                const hasWaitingAsk =
                  row.asking === null && item.ask !== undefined && item.widgetId !== null;
                const body = (
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="line-clamp-3 text-sm font-medium text-foreground">
                      {row.title}
                    </span>
                    <span className="text-xs text-muted-foreground">{row.about}</span>
                    {row.excerpt === null ? null : (
                      <span className="line-clamp-4 whitespace-pre-line text-sm text-foreground">
                        {row.excerpt}
                      </span>
                    )}
                    {row.asking === null ? null : (
                      <span className="text-xs text-muted-foreground">{row.asking}</span>
                    )}
                  </div>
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
                        onClick={() => setInPlace(item)}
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
                    {hasWaitingAsk ? (
                      <div className={cn("border-t px-2 pt-2.5", SPACE_HAIRLINE)}>
                        <AvalonLazy fallback={<AvalonLoadingLine />}>
                          <AvalonWaitingAsk
                            nowMs={nowMs}
                            item={item}
                            viewerPersonId={viewerPersonId}
                            environmentId={environmentId}
                            chats={chats}
                            onReread={reread}
                          />
                        </AvalonLazy>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
          <EngineWaitsSection
            environmentId={environmentId}
            orgId={props.orgId}
            items={spaceWaits.items}
            batches={spaceWaits.batches}
            nowMs={nowMs}
          />
          {orderedWaitsFor.length > 0 ? (
            <section className="flex flex-col gap-2">
              <SpaceHeading
                className="px-1"
                title={AVALON_THREAD_GROUP_COPY.waitingOnOthers}
                count={totalWaitsFor}
                aside={
                  anyStalled ? (
                    <Badge size="sm" variant="warning">
                      {AVALON_THREAD_GROUP_COPY.stalled}
                    </Badge>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span aria-hidden className="size-1.5 rounded-full bg-muted-foreground/60" />
                      {AVALON_THREAD_GROUP_COPY.covered}
                    </span>
                  )
                }
              />
              <div className={cn("rounded-xl p-1", SPACE_RAISED)}>
                <AvalonWaitsForFolds groups={orderedWaitsFor} chats={chats} directory={directory} />
              </div>
            </section>
          ) : null}
          {hasBelow ? props.below : null}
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

/**
 * Reusable Waiting on you inbox content for embedding directly inside `/avalon` without a separate
 * page header. Shows pending items first, any Today items below, or a centered caught-up state.
 */
export function AvalonWaitingBody(
  props: AvalonWorkTarget & {
    readonly showHeading?: boolean;
    readonly showCaughtUpLine?: boolean;
    readonly hideEmptyOnNarrow?: boolean;
    readonly emptyDescription?: string;
    readonly above?: React.ReactNode;
    readonly below?: React.ReactNode;
    readonly hasBelowItems?: boolean;
  },
) {
  const gt = useGT();
  const doneRef = useRef<HTMLParagraphElement>(null);
  const sectionRef = useRef<HTMLDivElement>(null);
  const view = useAvalonWaitingView(props, doneRef, sectionRef);
  const noWaiting =
    view.signedOut === null &&
    view.state._tag === "ready" &&
    view.waiting.length === 0 &&
    view.spaceWaits.total === 0 &&
    view.orderedWaitsFor.length === 0;
  const caughtUp = noWaiting && props.hasBelowItems !== true;
  // Narrow, the chat list follows, so an empty waiting area takes only the room `above` needs.
  const wideOnly = noWaiting && props.hideEmptyOnNarrow === true;
  return (
    <>
      <div
        className={cn(
          "flex w-full flex-col md:min-h-full",
          caughtUp && (wideOnly ? "md:flex-1" : "flex-1"),
          SPACE_CANVAS,
        )}
        style={SPACE_VARS}
      >
        <div
          ref={sectionRef}
          tabIndex={-1}
          className={cn(
            "mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-5 outline-none sm:px-6",
            caughtUp && "flex-1",
            wideOnly && "max-md:py-0",
          )}
        >
          <div className={cn("empty:hidden", wideOnly && "max-md:py-4")}>{props.above}</div>
          <div className={cn("contents", wideOnly && "max-md:hidden")}>
            <AvalonWaitingContent
              environmentId={props.environmentId}
              orgId={props.orgId}
              view={view}
              doneRef={doneRef}
              {...(props.showHeading === undefined ? {} : { showHeading: props.showHeading })}
              {...(props.showCaughtUpLine === undefined
                ? {}
                : { showCaughtUpLine: props.showCaughtUpLine })}
              emptyDescription={props.emptyDescription ?? gt`Nothing is waiting on you right now.`}
              below={props.below}
              {...(props.hasBelowItems === undefined ? {} : { hasBelowItems: props.hasBelowItems })}
            />
          </div>
        </div>
      </div>
      <AvalonWaitingDialogs environmentId={props.environmentId} view={view} />
    </>
  );
}

/** Dedicated full-page Waiting on you view: every item awaiting the viewer, plus Waiting on others. */
export function AvalonWaitingPage(props: AvalonWorkTarget) {
  const gt = useGT();
  const doneRef = useRef<HTMLParagraphElement>(null);
  const sectionRef = useRef<HTMLDivElement>(null);
  const view = useAvalonWaitingView(props, doneRef, sectionRef);
  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", SPACE_CANVAS)} style={SPACE_VARS}>
      <WorkspacePageHeader electron={hasDesktopWindowChrome} className="border-b border-border/70">
        <WorkspaceBreadcrumb ariaLabel={AVALON_WAITING_TITLE}>
          <WorkspaceBreadcrumbItem current>
            <h1 className="truncate">{view.heading}</h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        {view.offerDismiss ? (
          <div className="ms-auto flex shrink-0 items-center gap-1">
            <AvalonWaitingDismissMenu onAsk={view.dismissAll.ask} />
          </div>
        ) : null}
      </WorkspacePageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain scrollbar-gutter-both">
        <div
          ref={sectionRef}
          tabIndex={-1}
          className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-5 px-4 py-5 outline-none sm:px-6"
        >
          <AvalonWaitingContent
            environmentId={props.environmentId}
            orgId={props.orgId}
            view={view}
            doneRef={doneRef}
            emptyDescription={gt`Nothing is waiting on you right now.`}
          />
        </div>
      </div>
      <AvalonWaitingDialogs environmentId={props.environmentId} view={view} />
    </div>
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
  const offline = avalonHostLink(useAvalonHostAt(target.environmentId)) === "offline";
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; retry: boolean } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const succeeded = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  return {
    m,
    allowed,
    offline,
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
    "m" | "allowed" | "asking" | "busy" | "offline" | "problem" | "finalFocus" | "close" | "confirm"
  > & { readonly questions: number },
) {
  const { m } = props;
  const why = !props.allowed
    ? { text: m(AVALON_DISMISS_ALL.refused), retry: false }
    : props.offline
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
              disabled={props.busy || props.offline}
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
