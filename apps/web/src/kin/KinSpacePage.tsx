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
import { Link } from "@tanstack/react-router";
import { kinPrimarySpace } from "@t3tools/client-runtime/kin/kinNavigation";
import { PanelsTopLeftIcon, LayoutPanelTopIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { RenderErrorBoundary } from "../components/RenderErrorBoundary";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../components/ui/menu";
import { Skeleton } from "../components/ui/skeleton";
import { cn } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { hasDesktopWindowChrome } from "./kinDesktopWindow";
import { kinClient, retryKinAccess } from "./kinClient";
import { toastKinDone, toastKinUndo } from "./kinUndoToast";
import { KinLoadFailed, KinWorkNotice } from "./KinWorkParts";
import { ActionsBlock } from "./space/ActionsBlock";
import { shapeProblem, UNDO_FOR, useKit, type Send } from "./space/kit";
import { leadingActions, SpaceBlocks } from "./space/SpaceBlocks";
import { useKinDestinations } from "./useKinPlaces";
import { KIN_PLACE_PATH, KIN_SPACE_DEAL_PAGE, kinRecordPlace } from "./kinPlaces";
import { CompactTip } from "./space/SpaceDeal";
import { SpaceSkeleton } from "./space/SpaceSkeleton";
import { SPACE_CANVAS, SPACE_FILL, SPACE_VARS } from "./space/surfaces";
import { useKinSpace, useKinSpaceSend } from "./useKinSpace";
import type { KinWorkTarget } from "./useKinWork";

type Opening = {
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
  const open =
    props.openPage !== null && props.openKey !== null
      ? { page: props.openPage, key: props.openKey }
      : undefined;
  const narrow = props.owner === null ? {} : { owner: props.owner };
  const state = useKinSpace(target, props.space, open, narrow);
  const send = useKinSpaceSend(target, props.space, narrow);
  // Opening a record or narrowing reads the space again; what was drawn stays until it comes.
  const [drawn, setDrawn] = useState<KinSpaceView | null>(null);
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
    appAtomRegistry.refresh(
      kinClient.spaceLive({
        environmentId: props.environmentId,
        input: {
          orgId: props.orgId,
          space: props.space,
          ...(open === undefined ? {} : { openPage: open.page, openKey: open.key }),
          ...(props.owner === null ? {} : { narrow: { owner: props.owner } }),
        },
      }),
    );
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
  const { destinations } = useKinDestinations(props.target);
  const place = kinPrimarySpace(props.space);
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
      {props.loading === true && !place ? (
        <div className="ms-auto flex shrink-0 items-center gap-2" aria-hidden>
          <Skeleton className="h-8 w-28 sm:h-7" />
          <Skeleton className="h-8 w-8 sm:h-7 sm:w-28" />
        </div>
      ) : (
        <div className="ms-auto flex shrink-0 items-center gap-2">
          {record || (place && destinations.includes(place)) ? (
            <Button
              size="sm"
              variant="ghost"
              aria-label={m(KIN_SPACE_COPY.fullView)}
              render={
                record ? (
                  <Link
                    {...kinRecordPlace(record)}
                    params={{ environmentId, orgId }}
                    state={
                      record.kind === "task" || record.kind === "entry"
                        ? { kinTasks: 1 }
                        : { kinRecordPushed: true }
                    }
                  />
                ) : (
                  <Link to={KIN_PLACE_PATH[place!]} params={{ environmentId, orgId }} />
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
  const { body } = props.view;
  const home = body.pages.find((page) => page.param === undefined) ?? body.pages[0];
  const lead = leadingActions(home, kit);
  const opened =
    props.openKey === null
      ? undefined
      : (body.pages.find((page) => page.id === props.openPage && page.param === "key") ??
        // A deal opens here whatever the layout, so an older one or an old link never strands it.
        (kinIsDealKey(props.openKey) ? WHOLE_DEAL : undefined));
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
        <SpaceLayoutMenu view={props.view} send={props.send} />
      </SpaceHeader>
      <div className="flex min-h-0 flex-1">
        <SpaceCanvas hidden={opened !== undefined} main={main}>
          {home === undefined ? null : (
            <SpaceBlocks page={home} kit={{ ...kit, param: undefined }} skip={lead?.id ?? null} />
          )}
        </SpaceCanvas>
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
function SpaceLayoutMenu(props: { readonly view: KinSpaceView; readonly send: Send }) {
  const m = useMessages();
  const { view, send } = props;
  useAgentReceipt(view, send);
  const [team, setTeam] = useState(false);
  const shape = (change: { readonly undo: true } | { readonly restore: 0 }) =>
    void send.shape(change).then((out) => {
      const problem = shapeProblem(out);
      if (problem !== null || !out.ok || !out.value.ok) {
        toastKinDone("", problem);
        return;
      }
      toastKinUndo({
        title: m("restore" in change ? KIN_SPACE_COPY.backToStarter : KIN_SPACE_COPY.undone),
        timeout: UNDO_FOR,
        undone: m(KIN_SPACE_COPY.undone),
        undo: async () => shapeProblem(await send.shape({ undo: true })),
      });
    });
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
          <MenuItem disabled={view.rev === 0} onClick={() => shape({ undo: true })}>
            {m(KIN_SPACE_COPY.undoLayout)}
          </MenuItem>
          <MenuItem disabled={view.from === "starter"} onClick={() => shape({ restore: 0 })}>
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
        <TeamLayout view={view} send={send} close={() => setTeam(false)} />
      )}
    </>
  );
}
