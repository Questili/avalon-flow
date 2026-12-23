import { useAtomValue } from "@effect/atom-react";
import { KIN_HOST_OFFLINE, KIN_READ_COPY, KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_HOME } from "@t3tools/client-runtime/kin/kinHome";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import {
  KIN_THREAD_GROUP_COPY,
  KIN_WAITS_FOR_STALLED_MS,
  selectKinInboxView,
  type KinWaitsForGroup,
} from "@t3tools/client-runtime/kin/kinInboxModel";
import {
  kinDirectory,
  kinMeIn,
  kinWaitingRowView,
} from "@t3tools/client-runtime/kin/kinScreenState";
import {
  KIN_DISMISS_ALL,
  kinDismissAllDone,
  kinDismissAllProblem,
} from "@t3tools/client-runtime/kin/kinWorkHome";
import { useKinHome } from "@t3tools/client-runtime/kin/react/useKinBell";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { KinWaitingItem } from "@t3tools/contracts";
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
import { getDocumentActivity, subscribeDocumentActivity } from "../lib/documentActivity";
import { cn } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { kinBell } from "./kinBellState";
import { kinClient } from "./kinClient";
import { hasDesktopWindowChrome } from "./kinDesktopWindow";
import { KinHomeNews } from "./KinHomeNews";
import { kinLazy, KinLazy } from "./KinLazy";
import { KinLoadingLine } from "./KinPageLine";
import { useKinSignedOutHost } from "./kinSignedOutHostState";
import { KinStandInLine } from "./KinStandInLine";
import { kinDeadEndCopy } from "./kinTeammateMark";
import { KinWaitsForFolds } from "./KinWaitsFor";
import {
  SPACE_CANVAS,
  SPACE_HAIRLINE,
  SPACE_RAISED,
  SPACE_ROW_STATES,
  SPACE_VARS,
  SpaceHeading,
  SpaceRowSkeletons,
} from "./space/surfaces";
import { useNowMinuteMs } from "./useKinClock";
import { kinHostKeptTarget, useKinHost, useKinHostAt, useKinInbox } from "./useKinHost";
import { useKinInboxShown, useKinOpenSpaceWaits } from "./useKinSidebarAttention";
import type { KinWorkTarget } from "./useKinWork";
import { EngineWaitsSection } from "./engine/EngineWaitsSection";

const OFFLINE_COPY = {
  title: KIN_HOST_OFFLINE,
  detail: msg("Items waiting on you come back when the connection does."),
};

const KinConnectServer = kinLazy(() =>
  import("./KinConnectServer").then((module) => ({ default: module.KinConnectServer })),
);
const KinSignedOutHost = kinLazy(() =>
  import("./KinConnectServer").then((module) => ({ default: module.KinSignedOutHost })),
);
const KinAskDialog = kinLazy(() =>
  import("./KinWaitingAsk").then((module) => ({ default: module.KinAskDialog })),
);
const KinWaitingAsk = kinLazy(() =>
  import("./KinWaitingAsk").then((module) => {
    void KinAskDialog.load();
    return { default: module.KinWaitingAsk };
  }),
);

const readLooking = () => {
  const { visible, focused } = getDocumentActivity();
  return visible && focused;
};

function useKinWaitingView(
  props: KinWorkTarget,
  doneRef: React.RefObject<HTMLParagraphElement | null>,
  sectionRef: React.RefObject<HTMLDivElement | null>,
) {
  const { environmentId, orgId } = props;
  const held = useKinInbox();
  const { host, reread } = held;
  const state = useKinInboxShown(held.state, props);
  const spaceWaits = useKinOpenSpaceWaits(props);
  const mayRead = useAtomValue(kinBell.listRead.permissionAtom(environmentId));
  const readNews = useAtomCommand(kinBell.read, { reportFailure: false });
  const home = useKinHome(kinBell, mayRead ? props : null, {
    waits: spaceWaits.items,
    // A window left open on Home reads nothing: what is read rings no phone.
    looking: useSyncExternalStore(subscribeDocumentActivity, readLooking),
    read: (upTo) => void readNews({ environmentId, input: { orgId, upTo } }),
  });
  const nowMs = useNowMinuteMs();
  const [inPlace, setInPlace] = useState<KinWaitingItem | null>(null);
  const dismissAll = useKinWaitingDismissAll(props, doneRef, sectionRef);

  const ready = state._tag === "ready" ? state : null;
  const inbox = ready === null ? null : ready.inbox.value;
  const view = inbox === null ? null : selectKinInboxView(inbox);
  const directory = kinDirectory(host);
  const viewerPersonId = kinMeIn(host, orgId);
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

  const isGroupStalled = (group: KinWaitsForGroup) =>
    group.items.some((item) => {
      const createdAt = Date.parse(item.createdAt);
      return !Number.isNaN(createdAt) && nowMs - createdAt >= KIN_WAITS_FOR_STALLED_MS;
    });
  const orderedWaitsFor = [...waitsFor].sort(
    (a, b) => Number(isGroupStalled(b)) - Number(isGroupStalled(a)),
  );
  const anyStalled = orderedWaitsFor.some(isGroupStalled);
  const totalWaitsFor = orderedWaitsFor.reduce((sum, group) => sum + group.items.length, 0);

  return {
    state,
    reread,
    home,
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
    questions,
    offerDismiss,
    anyStalled,
    totalWaitsFor,
  };
}

function KinWaitingDismissMenu(props: {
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

/** Home once there is a company to read; until then, why there isn't. */
function KinHomeOnceRead(props: { readonly children?: React.ReactNode }) {
  const gt = useGT();
  const m = useMessages();
  const { host, state, retry } = useKinInbox();
  const signedOut = useKinSignedOutHost(host);
  if (signedOut !== null) {
    return (
      <KinLazy fallback={<KinLoadingLine />}>
        <KinSignedOutHost host={signedOut} />
      </KinLazy>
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
          {m(KIN_RETRY)}
        </Button>
      </div>
    );
  }
  if (state._tag === "noHost") {
    return (
      <KinLazy fallback={<KinLoadingLine />}>
        <KinConnectServer />
      </KinLazy>
    );
  }
  if (state._tag === "ready") return props.children;
  const copy =
    state._tag === "offline"
      ? { title: m(OFFLINE_COPY.title), detail: m(OFFLINE_COPY.detail) }
      : kinDeadEndCopy(state._tag, m);
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyTitle>{copy.title}</EmptyTitle>
        <EmptyDescription>{copy.detail}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function KinWaitingContent(props: {
  readonly environmentId: KinWorkTarget["environmentId"];
  readonly orgId: KinWorkTarget["orgId"];
  readonly view: ReturnType<typeof useKinWaitingView>;
  readonly doneRef: React.RefObject<HTMLParagraphElement | null>;
}) {
  const { environmentId, view, doneRef } = props;
  const gt = useGT();
  const m = useMessages();
  const {
    state,
    reread,
    home,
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
    anyStalled,
    totalWaitsFor,
  } = view;
  if (state._tag !== "ready") return null;
  const hasNews = home.news.length > 0 || home.end !== "all";
  const empty = waitingTotal === 0 && orderedWaitsFor.length === 0 && !hasNews;

  return (
    <>
      {state.offline ? (
        <p role="status" className="text-xs text-muted-foreground">
          {gt`Offline. Showing the last update.`}
        </p>
      ) : (
        <KinStandInLine className="text-xs text-muted-foreground" />
      )}
      <p
        ref={doneRef}
        role="status"
        tabIndex={-1}
        className="text-xs text-muted-foreground outline-none empty:hidden"
      >
        {dismissAll.done}
      </p>
      {empty ? (
        <Empty size="compact" data-kin-caught-up="">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CircleCheckIcon />
            </EmptyMedia>
            <EmptyTitle>{m(KIN_HOME.empty)}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          {waitingTotal > 0 ? (
            <section aria-label={m(KIN_HOME.needsYou)} className="flex flex-col gap-2">
              {hasNews || orderedWaitsFor.length > 0 ? (
                <SpaceHeading className="px-1" title={m(KIN_HOME.needsYou)} />
              ) : null}
              {waiting.length > 0 ? (
                <ul className="flex flex-col gap-2">
                  {waiting.map((item) => {
                    const row = kinWaitingRowView(item, chats, directory.agentNames);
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
                            to="/kin/$environmentId/$orgId/$chatId"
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
                          <div className={cn("border-t px-2 pt-2.5 empty:hidden", SPACE_HAIRLINE)}>
                            <KinLazy fallback={<KinLoadingLine />}>
                              <KinWaitingAsk
                                nowMs={nowMs}
                                item={item}
                                viewerPersonId={viewerPersonId}
                                environmentId={environmentId}
                                chats={chats}
                                onReread={reread}
                              />
                            </KinLazy>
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
                rows={home.waits}
                batches={spaceWaits.batches}
                nowMs={nowMs}
                onUnfold={home.unfold}
              />
            </section>
          ) : null}
          {orderedWaitsFor.length > 0 ? (
            <section className="flex flex-col gap-2">
              <SpaceHeading
                className="px-1"
                title={KIN_THREAD_GROUP_COPY.waitingOnOthers}
                count={totalWaitsFor}
                aside={
                  anyStalled ? (
                    <Badge size="sm" variant="warning">
                      {KIN_THREAD_GROUP_COPY.stalled}
                    </Badge>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span aria-hidden className="size-1.5 rounded-full bg-muted-foreground/60" />
                      {KIN_THREAD_GROUP_COPY.covered}
                    </span>
                  )
                }
              />
              <div className={cn("rounded-xl p-1", SPACE_RAISED)}>
                <KinWaitsForFolds groups={orderedWaitsFor} chats={chats} directory={directory} />
              </div>
            </section>
          ) : null}
          {hasNews ? (
            <KinHomeNews
              target={{ environmentId, orgId: props.orgId }}
              home={home}
              titled={waitingTotal > 0 || orderedWaitsFor.length > 0}
            />
          ) : null}
        </>
      )}
    </>
  );
}

function KinWaitingDialogs(props: {
  readonly environmentId: KinWorkTarget["environmentId"];
  readonly view: ReturnType<typeof useKinWaitingView>;
}) {
  const { environmentId, view } = props;
  const { inPlace, setInPlace, viewerPersonId, chats, directory, dismissAll, questions } = view;
  return (
    <>
      {inPlace?.askId === undefined ? null : (
        <KinLazy line fallback={<KinLoadingLine />} onDismiss={() => setInPlace(null)}>
          <KinAskDialog
            askId={inPlace.askId}
            environmentId={environmentId}
            orgId={inPlace.orgId}
            viewerPersonId={viewerPersonId}
            chats={chats}
            label={
              inPlace.question ?? kinWaitingRowView(inPlace, chats, directory.agentNames).label
            }
            open
            onOpenChange={(next) => {
              if (!next) setInPlace(null);
            }}
          />
        </KinLazy>
      )}
      <KinWaitingDismissAllDialog {...dismissAll} questions={questions} />
    </>
  );
}

function KinHomeFrame(props: {
  readonly actions?: React.ReactNode;
  readonly sectionRef?: React.RefObject<HTMLDivElement | null>;
  readonly children: React.ReactNode;
}) {
  const m = useMessages();
  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", SPACE_CANVAS)} style={SPACE_VARS}>
      <WorkspacePageHeader electron={hasDesktopWindowChrome} className="border-b border-border/70">
        <WorkspaceBreadcrumb ariaLabel={m(KIN_HOME.title)}>
          <WorkspaceBreadcrumbItem current>
            <h1 className="truncate">{m(KIN_HOME.title)}</h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        <div className="ms-auto flex shrink-0 items-center gap-1">{props.actions}</div>
      </WorkspacePageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain scrollbar-gutter-both">
        <div
          ref={props.sectionRef}
          tabIndex={-1}
          className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-5 px-4 py-5 outline-none sm:px-6"
        >
          {props.children}
        </div>
      </div>
    </div>
  );
}

interface KinHomeProps {
  /** Drawn over what needs the person, such as a new company's first steps. */
  readonly above?: React.ReactNode;
  readonly actions?: React.ReactNode;
}

/** Home: what needs this person, with its answers in place, then what is new. */
export function KinHomePage(props: KinHomeProps) {
  const target = kinHostKeptTarget(useKinHost());
  return target === null ? (
    <KinHomeFrame actions={props.actions}>
      <KinHomeOnceRead />
    </KinHomeFrame>
  ) : (
    <KinCompanyHome key={`${target.environmentId}:${target.orgId}`} {...target} {...props} />
  );
}

function KinCompanyHome(props: KinWorkTarget & KinHomeProps) {
  const doneRef = useRef<HTMLParagraphElement>(null);
  const sectionRef = useRef<HTMLDivElement>(null);
  const view = useKinWaitingView(props, doneRef, sectionRef);
  return (
    <>
      <KinHomeFrame
        sectionRef={sectionRef}
        actions={
          <>
            {view.offerDismiss ? <KinWaitingDismissMenu onAsk={view.dismissAll.ask} /> : null}
            {props.actions}
          </>
        }
      >
        {props.above}
        <KinHomeOnceRead>
          <KinWaitingContent
            environmentId={props.environmentId}
            orgId={props.orgId}
            view={view}
            doneRef={doneRef}
          />
        </KinHomeOnceRead>
      </KinHomeFrame>
      <KinWaitingDialogs environmentId={props.environmentId} view={view} />
    </>
  );
}

function useKinWaitingDismissAll(
  target: KinWorkTarget,
  doneRef: React.RefObject<HTMLParagraphElement | null>,
  sectionRef: React.RefObject<HTMLDivElement | null>,
) {
  const m = useMessages();
  const dismiss = useAtomCommand(kinClient.asksDismissAll, { reportFailure: false });
  const permission = kinClient.asksDismissAll.permissionAtom(target.environmentId);
  const allowed = useAtomValue(permission);
  const link = kinHostLink(useKinHostAt(target.environmentId));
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
        setDone(kinDismissAllDone(result.value, m));
        setAsking(false);
      } else setProblem(kinDismissAllProblem(squashAtomCommandFailure(result), m));
    },
  };
}

function KinWaitingDismissAllDialog(
  props: Pick<
    ReturnType<typeof useKinWaitingDismissAll>,
    "m" | "allowed" | "asking" | "busy" | "link" | "problem" | "finalFocus" | "close" | "confirm"
  > & { readonly questions: number },
) {
  const { m } = props;
  const why = !props.allowed
    ? { text: m(KIN_DISMISS_ALL.refused), retry: false }
    : props.link === "offline"
      ? { text: m(KIN_DISMISS_ALL.offline), retry: true }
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
          <AlertDialogTitle>{m(KIN_DISMISS_ALL.title)}</AlertDialogTitle>
          <AlertDialogDescription>
            {m(KIN_DISMISS_ALL.open(props.questions))} {m(KIN_DISMISS_ALL.detail)}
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
            {m(KIN_DISMISS_ALL.cancel)}
          </AlertDialogClose>
          {canPress ? (
            <Button
              variant="destructive"
              disabled={props.busy || props.link !== "connected"}
              aria-busy={props.busy}
              onClick={() => void props.confirm()}
            >
              {props.busy ? <Spinner aria-hidden role="presentation" /> : null}
              {m(props.problem === null ? KIN_DISMISS_ALL.dismiss : KIN_READ_COPY.retry)}
            </Button>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
