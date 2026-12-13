import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { useKinHostAt } from "./useKinHost";
import { useAtomValue } from "@effect/atom-react";
import { HOME_COPY, kinSpaceHome } from "@t3tools/client-runtime/kin/kinSpaceHome";
import { kinLazy, KinLazy } from "./KinLazy";
import { TeamLayout } from "./space/TeamLayout";
import {
  KIN_SPACE_COPY,
  kinSpaceBlockTitle,
  kinSpaceFullRecord,
} from "@t3tools/client-runtime/kin/kinSpace";
import { kinFailure } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinIsDealKey } from "@t3tools/client-runtime/kin/kinDeals";
import type {
  KinRecordKey,
  KinChatOpensIn,
  KinSpacePage as KinSpacePageBody,
  KinSpaceView,
  KinWorkPrincipal,
} from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { Link, useLocation } from "@tanstack/react-router";

import { PanelsTopLeftIcon, LayoutPanelTopIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { RenderErrorBoundary } from "../components/RenderErrorBoundary";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { Button } from "../components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  MenuGroup,
  MenuGroupLabel,
} from "../components/ui/menu";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { Skeleton } from "../components/ui/skeleton";
import { cn } from "../lib/utils";
import { hasDesktopWindowChrome } from "./kinDesktopWindow";
import { kinClient, retryKinAccess } from "./kinClient";
import { toastKinDone, toastKinUndo } from "./kinUndoToast";
import { KinLoadFailed, KinWorkNotice } from "./KinWorkParts";
import { KinSpaceProcesses, useKinSpaceProcessRequests } from "./KinSpaceProcesses";
import { ActionsBlock } from "./space/ActionsBlock";
import { shapeProblem, UNDO_FOR, useKit, type Send } from "./space/kit";
import {
  ClientsHome,
  WorkHome,
  SpaceMoneyHome,
  leadingActions,
  SpaceBlocks,
} from "./space/SpaceBlocks";

import { KIN_SPACE_DEAL_PAGE, kinRecordPlace } from "./kinPlaces";
import { CompactTip } from "./space/SpaceDeal";
import { SpaceEntryAddButton, useSpaceEntryAdds } from "./space/SpaceEntryNew";
import { SpaceSkeleton } from "./space/SpaceSkeleton";
import { SPACE_CANVAS, SPACE_FILL, SPACE_VARS } from "./space/surfaces";
import { useKinSpace, useKinSpaceSend } from "./useKinSpace";
import type { KinWorkTarget } from "./useKinWork";

const SpaceMoneyActions = kinLazy(() =>
  import("./space/SpaceMoneyHome").then(({ SpaceMoneyActions }) => ({
    default: SpaceMoneyActions,
  })),
);
type Opening = {
  readonly form?: "new" | "invoice" | "expense" | undefined;
  readonly opensIn: KinChatOpensIn;
  readonly openPage: string | null;
  readonly openKey: KinRecordKey | null;
  readonly onOpen: (to: { readonly page: string; readonly key: KinRecordKey } | null) => void;
  /** Whose deals the reader narrowed the space to; null is everyone's they may see. */
  readonly owner: KinWorkPrincipal | null;
  readonly onOwner: (owner: KinWorkPrincipal | null) => void;
};

/**
 * A space, drawn wholly from its stored definition: the first page beside the page a record
 * opens in. Nothing here knows which space it is; every block takes its records from its source.
 */
export function KinSpacePage(props: KinWorkTarget & Opening & { readonly space: string }) {
  const m = useMessages();
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const [drawn, setDrawn] = useState<KinSpaceView | null>(null);
  const inline =
    (props.openPage === "task" || props.openPage === "project" || props.openPage === "client") &&
    !drawn?.body.pages.some((page) => page.param === "key" && page.id === props.openPage);
  const open =
    !inline && props.openPage !== null && props.openKey !== null
      ? { page: props.openPage, key: props.openKey }
      : undefined;
  const narrow = props.owner === null ? {} : { owner: props.owner };
  const state = useKinSpace(target, props.space, open, narrow);
  const send = useKinSpaceSend(target, props.space, narrow);
  // Opening a record or narrowing reads the space again; what was drawn stays until it comes.
  if (state._tag === "ready" && state.value !== drawn) setDrawn(state.value);
  const view = state._tag === "ready" ? state.value : state._tag === "loading" ? drawn : null;
  // The host knows no one by the name the address narrows to: that is no choice at all.
  const nobody =
    props.owner !== null &&
    state._tag === "failed" &&
    kinFailure(state.cause, "").kind === "invalid";
  const { onOwner } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host's answer names no one; the address drops the choice so the space draws everyone's.
  useEffect(() => {
    if (nobody) onOwner(null);
  }, [nobody, onOwner]);
  const reload = () => {
    retryKinAccess(props.environmentId);
    state.refresh();
  };
  if (view !== null)
    return (
      <RenderErrorBoundary
        resetKeys={[view.rev]}
        fallback={
          <div className="flex min-h-0 flex-1 flex-col" style={SPACE_VARS}>
            <SpaceHeader target={target} space={props.space} name={view.body.name} />
            <div className="mx-auto flex w-full max-w-3xl flex-col items-start gap-3 p-4">
              <KinWorkNotice
                title={m(KIN_SPACE_COPY.drawFailed)}
                detail={m(KIN_SPACE_COPY.drawFailedDetail)}
              />
              <BackToStarter send={send} />
            </div>
          </div>
        }
      >
        <ReadySpace {...props} view={view} send={send} busy={state._tag !== "ready"} />
      </RenderErrorBoundary>
    );
  return (
    <div className="flex min-h-0 flex-1 flex-col" style={SPACE_VARS}>
      <SpaceHeader target={target} space={props.space} name="" loading={state._tag === "loading"} />
      {props.owner !== null && state._tag !== "loading" ? (
        // Narrowed and refused: the way out is the choice, never the starter layout.
        <div className="mx-auto flex w-full max-w-3xl flex-col items-start gap-3 p-4">
          <div className="flex min-h-8 flex-wrap items-center gap-2">
            <span className="text-sm text-muted-foreground">{m(KIN_SPACE_COPY.lookedAfterBy)}</span>
            <span className="text-sm">{m(KIN_SPACE_COPY.someone)}</span>
            <Button size="sm" variant="ghost" onClick={() => onOwner(null)}>
              <XIcon />
              {m(KIN_SPACE_COPY.clear)}
            </Button>
          </div>
          {state._tag === "failed" ? (
            <KinLoadFailed
              what={m(KIN_SPACE_COPY.loadFailed)}
              cause={state.cause}
              onRetry={reload}
              className="w-full"
            />
          ) : null}
        </div>
      ) : state._tag === "refused" ? (
        <KinWorkNotice
          title={m(KIN_SPACE_COPY.noAccessTitle)}
          detail={m(KIN_SPACE_COPY.noAccessDetail)}
        />
      ) : state._tag === "gone" ? (
        <KinWorkNotice title={m(KIN_SPACE_COPY.gone)} detail={m(KIN_SPACE_COPY.goneDetail)} />
      ) : state._tag === "failed" ? (
        <div className="mx-auto flex w-full max-w-3xl flex-col items-start gap-3 p-4">
          <KinLoadFailed
            what={m(KIN_SPACE_COPY.loadFailed)}
            cause={state.cause}
            onRetry={reload}
            className="w-full"
          />
          <BackToStarter send={send} then={reload} />
        </div>
      ) : (
        <SpaceCanvas>
          <SpaceSkeleton />
        </SpaceCanvas>
      )}
    </div>
  );
}

function SpaceHeader(props: {
  readonly target: KinWorkTarget;
  readonly space: string;
  readonly name: string;
  /** The space is on its way: its name and buttons are drawn as their outlines. */
  readonly loading?: boolean;
  readonly record?: ReturnType<typeof kinSpaceFullRecord>;
  readonly children?: React.ReactNode;
}) {
  const m = useMessages();

  const record = props.record;
  const { environmentId, orgId } = props.target;
  return (
    <WorkspacePageHeader electron={hasDesktopWindowChrome} className="border-b border-border/70">
      <WorkspaceBreadcrumb ariaLabel={props.name}>
        <WorkspaceBreadcrumbItem current>
          {props.loading === true ? (
            <Skeleton className="h-4 w-24" />
          ) : (
            <h1 className="truncate">{props.name}</h1>
          )}
        </WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
      {props.loading === true ? (
        <div className="ms-auto flex shrink-0 items-center gap-2" aria-hidden>
          <Skeleton className="h-8 w-28 sm:h-7" />
          <Skeleton className="h-8 w-8 sm:h-7 sm:w-28" />
        </div>
      ) : (
        <div className="ms-auto flex shrink-0 items-center gap-2">
          {record ? (
            <Button
              size="sm"
              variant="ghost"
              aria-label={m(KIN_SPACE_COPY.fullView)}
              render={
                record.kind === "register" ? (
                  <Link
                    to="/kin/$environmentId/$orgId/list/$list"
                    params={{ environmentId, orgId, list: record.list }}
                    search={{ task: record.key }}
                    state={{ kinDialogPushed: true }}
                  />
                ) : (
                  <Link
                    {...kinRecordPlace(record)}
                    params={{ environmentId, orgId }}
                    state={
                      record.kind === "task" || record.kind === "entry"
                        ? { kinTasks: 1 }
                        : { kinRecordPushed: true }
                    }
                  />
                )
              }
            >
              <PanelsTopLeftIcon />
              <span className="max-sm:hidden">{m(KIN_SPACE_COPY.fullView)}</span>
            </Button>
          ) : null}
          {props.children}
        </div>
      )}
    </WorkspacePageHeader>
  );
}

function SpaceCanvas(props: {
  readonly main?: boolean;
  readonly hidden?: boolean;
  readonly children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "min-h-0 min-w-0 flex-1 overflow-y-auto scrollbar-gutter-both",
        SPACE_CANVAS,
        props.hidden && (props.main ? "hidden" : "hidden lg:block"),
      )}
    >
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-3 py-4 sm:gap-8 sm:px-6 sm:py-6 lg:px-8">
        {props.children}
      </div>
    </div>
  );
}

const WHOLE_DEAL: KinSpacePageBody = {
  id: KIN_SPACE_DEAL_PAGE,
  param: "key",
  blocks: [{ type: "slot", id: "deal-record", slot: "deal" }],
};

function ReadySpace(
  props: KinWorkTarget &
    Opening & { readonly view: KinSpaceView; readonly send: Send; readonly busy: boolean },
) {
  const kit = useKit(props.view, props.send, props);
  const main = props.opensIn === "main";
  const connected = kinHostLink(useKinHostAt(props.environmentId)) === "connected";
  const { body } = props.view;
  const [selected, select] = useState<string>();
  const layout = kinSpaceHome(props.view, kit.m, selected);
  const home = layout.page;
  const lead = leadingActions(home, kit);
  const entryAdds = useSpaceEntryAdds(home, kit);
  const newTask = props.form === "new" && layout.kind === "tasks";
  const newMoney =
    layout.kind === "money" && (props.form === "invoice" || props.form === "expense")
      ? props.form
      : null;
  const work = layout.kind;
  const narrowed = useLocation({
    select: ({ state }) =>
      (work === "tasks" && !!state.kinTasksNarrow) ||
      (work === "projects" && !!state.kinProjectsParty),
  });
  const canShape = useAtomValue(kinClient.spaceShape.permissionAtom(props.environmentId));
  const processRequests = useKinSpaceProcessRequests();
  const homeKit = {
    ...kit,
    form: props.form,
    param: undefined,
    close: () => props.onOpen(null),
    ...(home && layout.tabs.length > 1
      ? {
          view: {
            ...kit.view,
            body: { ...body, pages: [home, ...body.pages.filter((page) => page.param)] },
          },
        }
      : {}),
  };
  // Every home draws `extras`, so the processes stay on each section and on a blank layout.
  const processes = props.view.processes?.length ? (
    <KinSpaceProcesses
      processes={props.view.processes}
      send={props.send}
      canAct={canShape}
      requests={processRequests}
    />
  ) : null;
  const blocks = home?.blocks.some((block) => block !== lead) ? (
    <SpaceBlocks page={home} kit={{ ...homeKit, openKey: null }} skip={lead?.id ?? null} />
  ) : !processes && !lead && !layout.work && !narrowed && !layout.money.length ? (
    <p className="text-sm text-muted-foreground">
      {kit.m(canShape && layout.choices.length ? HOME_COPY.empty : KIN_SPACE_COPY.nothing)}
    </p>
  ) : null;
  const extras =
    processes || blocks ? (
      <>
        {processes}
        {blocks}
      </>
    ) : null;
  const opened =
    props.openKey === null
      ? undefined
      : (body.pages.find((page) => page.id === props.openPage && page.param === "key") ??
        // A deal opens here whatever the layout, so an older one or an old link never strands it.
        (kinIsDealKey(props.openKey) ? WHOLE_DEAL : undefined));
  // A composed Space can still receive the original Task, Project and Client addresses.
  const nativeRecord =
    work === null &&
    opened === undefined &&
    props.openKey !== null &&
    (props.openPage === "task" || props.openPage === "project" || props.openPage === "client")
      ? props.openPage
      : null;
  // A record page's own title row carries the close, as a whole deal does; any other page gets a bar for it.
  const first = opened?.blocks.find((block) => block.hidden !== true);
  const dealFirst = first?.type === "slot" && first.slot === "deal";
  const closesInRecord = first?.type === "record" || dealFirst;
  // The whole deal brings its own padding, as in Deals' pane; what follows it keeps the page's.
  const rest = dealFirst ? opened!.blocks.filter((block) => block !== first) : [];
  return (
    <div className="flex min-h-0 flex-1 flex-col" style={SPACE_VARS} aria-busy={props.busy}>
      <SpaceHeader
        target={props}
        space={props.view.space}
        name={body.name}
        record={kinSpaceFullRecord(props.view, props.openKey)}
      >
        {lead === null ? null : (
          <ActionsBlock block={lead} kit={{ ...kit, param: undefined }} inHeader />
        )}
        <SpaceEntryAddButton kit={homeKit} adds={entryAdds} primary={lead === null} />
        {layout.kind === "money" && !props.openKey ? (
          <KinLazy fallback={null}>
            <SpaceMoneyActions kit={homeKit} dialog={newMoney} onDialog={homeKit.close} />
          </KinLazy>
        ) : null}
        {canShape ? (
          <SpaceLayoutMenu
            target={props}
            view={props.view}
            send={props.send}
            choices={layout.choices}
          />
        ) : null}
      </SpaceHeader>
      <div className="flex min-h-0 flex-1">
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 flex-col",
            opened || nativeRecord ? (main ? "hidden" : "hidden lg:flex") : "flex",
            SPACE_CANVAS,
          )}
        >
          {home && layout.tabs.length > 1 ? (
            <nav
              aria-label={kit.m(HOME_COPY.sections)}
              className="mx-auto w-full max-w-7xl px-3 pt-3 sm:px-6 lg:px-8"
            >
              <ToggleGroup
                size="default"
                className="max-w-full flex-wrap"
                value={[home.id]}
                onValueChange={([next]) => {
                  if (!next || next === home.id) return;
                  if (props.openKey !== null || props.form) homeKit.close();
                  select(next);
                }}
              >
                {layout.tabs.map((tab) => (
                  <Toggle key={tab.id} value={tab.id} title={tab.title} className="max-w-full">
                    <span className="truncate">{tab.title}</span>
                  </Toggle>
                ))}
              </ToggleGroup>
            </nav>
          ) : null}
          <KinLazy
            fallback={
              <SpaceCanvas>
                <SpaceSkeleton />
              </SpaceCanvas>
            }
          >
            {work === "tasks" || work === "projects" ? (
              <WorkHome
                connected={connected}
                main={main}
                hideList={!layout.work && !narrowed}
                kit={{ ...homeKit, openKey: opened ? null : props.openKey }}
                kind={work}
                {...(newTask ? { dialog: "new" as const, onDialog: homeKit.close } : {})}
              >
                {extras}
              </WorkHome>
            ) : work === "clients" ? (
              <ClientsHome
                connected={connected}
                main={main}
                hideList={!layout.work}
                kit={{ ...homeKit, openKey: opened ? null : props.openKey }}
              >
                {extras}
              </ClientsHome>
            ) : layout.money.length ? (
              <SpaceMoneyHome kit={homeKit} parts={layout.money}>
                {extras}
              </SpaceMoneyHome>
            ) : (
              <SpaceCanvas key={home?.id}>{extras}</SpaceCanvas>
            )}
          </KinLazy>
        </div>
        {nativeRecord === null ? null : (
          <aside
            className={cn(
              "flex min-h-0 min-w-0 flex-1 flex-col",
              !main && "lg:max-w-[30rem] lg:border-s lg:border-border",
              SPACE_FILL,
            )}
          >
            <KinLazy fallback={<SpaceSkeleton />}>
              {nativeRecord === "client" ? (
                <ClientsHome kit={homeKit} connected={connected} main hideList />
              ) : (
                <WorkHome
                  kit={homeKit}
                  kind={nativeRecord === "task" ? "tasks" : "projects"}
                  connected={connected}
                  main
                  hideList
                />
              )}
            </KinLazy>
          </aside>
        )}
        {opened === undefined || props.openKey === null ? null : (
          <aside
            aria-label={kinSpaceBlockTitle({ ...opened, type: "container" })}
            className={cn(
              "flex min-h-0 w-full flex-col overflow-y-auto scrollbar-gutter-both",
              !main &&
                "lg:w-[30rem] lg:shrink-0 lg:border-s lg:border-border lg:shadow-lg/5 dark:lg:border-foreground/10",
              SPACE_FILL,
            )}
          >
            {closesInRecord ? null : (
              <div className={cn("sticky top-0 z-10 flex justify-end px-2 pt-2", SPACE_FILL)}>
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={kit.m(KIN_SPACE_COPY.close)}
                  onClick={() => props.onOpen(null)}
                >
                  <XIcon />
                </Button>
              </div>
            )}
            {dealFirst ? (
              <SpaceBlocks
                page={{ ...opened, blocks: [first] }}
                kit={{ ...kit, param: props.openKey, close: () => props.onOpen(null) }}
              />
            ) : null}
            {dealFirst && rest.length === 0 ? null : (
              <div
                className={cn(
                  "flex flex-col gap-8 px-5 pb-8 sm:px-6",
                  main && "mx-auto w-full max-w-3xl",
                  closesInRecord && "pt-5",
                )}
              >
                <SpaceBlocks
                  page={dealFirst ? { ...opened, blocks: rest } : opened}
                  kit={{ ...kit, param: props.openKey, close: () => props.onOpen(null) }}
                />
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

/** Says what this person's agent just changed in their layout, with Undo, once per change. */
function useAgentReceipt(view: KinSpaceView, send: Send) {
  const m = useMessages();
  const seen = useRef(view.rev);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a toast is outside React, and it says a change that arrived on the host's stream
  useEffect(() => {
    const last = view.history[0];
    if (view.rev <= seen.current) return;
    seen.current = view.rev;
    if (last === undefined || !last.agent || last.rev !== view.rev) return;
    toastKinUndo({
      title: `${last.by}: ${last.why ?? m(KIN_SPACE_COPY.changed)}`,
      timeout: UNDO_FOR,
      undone: m(KIN_SPACE_COPY.undone),
      undo: async () => shapeProblem(await send.shape({ undo: true })),
    });
  }, [view.rev, view.history, m, send]);
}

/** Back to the starter layout when theirs can't be loaded or drawn; Undo brings theirs back. */
function BackToStarter(props: { readonly send: Send; readonly then?: () => void }) {
  const m = useMessages();
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() =>
        void props.send.shape({ restore: 0 }).then((out) => {
          const problem = shapeProblem(out);
          if (problem !== null) toastKinDone("", problem);
          else props.then?.();
        })
      }
    >
      {m(KIN_SPACE_COPY.reset)}
    </Button>
  );
}

/** This person's layout: Undo of their last change, and back to the starter one. */
function SpaceLayoutMenu(props: {
  readonly target: KinWorkTarget;
  readonly view: KinSpaceView;
  readonly choices: ReturnType<typeof kinSpaceHome>["choices"];
  readonly send: Send;
}) {
  const m = useMessages();
  const { view, send } = props;
  useAgentReceipt(view, send);
  const [team, setTeam] = useState(false);
  const { choices } = props;
  const [saving, setSaving] = useState(false);
  const shape = (change: Parameters<Send["shape"]>[0]) => {
    if (saving) return;
    setSaving(true);
    void send
      .shape({ ...change, rev: view.rev })
      .then((out) => {
        const problem = shapeProblem(out);
        if (problem !== null || !out.ok || !out.value.ok) {
          toastKinDone("", problem);
          return;
        }
        toastKinUndo({
          title: m(
            change.restore === 0
              ? KIN_SPACE_COPY.backToStarter
              : change.undo
                ? KIN_SPACE_COPY.undone
                : KIN_SPACE_COPY.changed,
          ),
          timeout: UNDO_FOR,
          undone: m(KIN_SPACE_COPY.undone),
          undo: change.undo
            ? null
            : async () => shapeProblem(await send.shape({ undo: true, rev: out.value.rev })),
        });
      })
      .catch(() => toastKinDone("", m(KIN_SPACE_COPY.drawFailed)))
      .finally(() => setSaving(false));
  };
  const label = m(view.from === "mine" ? KIN_SPACE_COPY.yours : KIN_SPACE_COPY.starter);
  return (
    <>
      <Menu>
        <CompactTip label={label} compact>
          <MenuTrigger
            render={
              <Button size="sm" variant="outline" aria-label={label}>
                <LayoutPanelTopIcon />
                <span className="max-sm:hidden">{label}</span>
              </Button>
            }
          />
        </CompactTip>
        <MenuPopup align="end">
          {choices.length > 0 && (
            <MenuGroup>
              <MenuGroupLabel>{m(HOME_COPY.sections)}</MenuGroupLabel>

              {choices.map((choice) => (
                <MenuItem key={choice.id} disabled={saving} onClick={() => shape(choice.change)}>
                  {m(choice.shown ? HOME_COPY.remove : HOME_COPY.add)} {choice.label}
                </MenuItem>
              ))}
              <MenuSeparator />
            </MenuGroup>
          )}
          <MenuItem disabled={saving || view.rev === 0} onClick={() => shape({ undo: true })}>
            {m(KIN_SPACE_COPY.undoLayout)}
          </MenuItem>
          <MenuItem
            disabled={saving || view.from === "starter"}
            onClick={() => shape({ restore: 0 })}
          >
            {m(KIN_SPACE_COPY.reset)}
          </MenuItem>
          {view.team?.edit && (
            <MenuItem onClick={() => setTeam(true)}>{m(KIN_SPACE_COPY.teamLayout)}</MenuItem>
          )}
          <MenuSeparator />
          <p className="max-w-64 px-2 py-1.5 text-xs text-muted-foreground">
            {m(KIN_SPACE_COPY.askAgent)}
          </p>
        </MenuPopup>
      </Menu>
      {team && view.team?.edit && (
        <TeamLayout target={props.target} view={view} send={send} close={() => setTeam(false)} />
      )}
    </>
  );
}
