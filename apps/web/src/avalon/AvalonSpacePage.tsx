import { spaceManagementLabel } from "@t3tools/client-runtime/avalon/react/avalonTeamLayout";
import {
  AvalonLiveActive,
  useAvalonLiveViewer,
} from "@t3tools/client-runtime/avalon/react/avalonHookApp";
import { avalonHookApp } from "./avalonHookApp";
import { avalonSpacePageRecord } from "@t3tools/client-runtime/avalon/avalonSpaceRecordActions";
import {
  avalonComposedIntent,
  avalonSpacePageControls,
} from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import { RecordPanelFields, recordPanelFields } from "./space/RecordFields";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { useAvalonHostAt } from "./useAvalonHost";
import { useAtomValue } from "@effect/atom-react";
import { HOME_COPY, avalonSpaceHome } from "@t3tools/client-runtime/avalon/avalonSpaceHome";
import { avalonLazy, AvalonLazy } from "./AvalonLazy";
import { TeamLayout } from "./space/TeamLayout";
import {
  AVALON_SPACE_COPY,
  avalonSpaceBlockTitle,
  avalonSpaceFullRecord,
} from "@t3tools/client-runtime/avalon/avalonSpace";
import { avalonFailure } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  SpaceFocusContext,
  useAvalonSpaceFocus,
  useSpaceFocus,
} from "@t3tools/client-runtime/avalon/react/avalonSpaceFocus";
import { avalonIsDealKey } from "@t3tools/client-runtime/avalon/avalonDeals";
import {
  avalonSpaceBlocks,
  type AvalonRecordKey,
  type AvalonChatOpensIn,
  type AvalonSpacePage as AvalonSpacePageBody,
  type AvalonSpaceView,
  type AvalonWorkPrincipal,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { Link, useLocation } from "@tanstack/react-router";

import {
  SlidersHorizontalIcon,
  EllipsisIcon,
  PanelsTopLeftIcon,
  SearchIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { RenderErrorBoundary } from "../components/RenderErrorBoundary";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { Button } from "../components/ui/button";
import { Popover, PopoverTrigger, PopoverPopup } from "../components/ui/popover";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { SpacePageSearch } from "./space/ListTools";
import { SpaceSearchAll } from "./space/SpaceSearchAll";
import { useAvalonShell } from "./useAvalonShell";
import {
  avalonDestinationName,
  avalonPrimarySpace,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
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
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";
import { avalonClient, retryAvalonAccess } from "./avalonClient";
import { toastAvalonDone, toastAvalonUndo } from "./avalonUndoToast";
import { AvalonAskRecordMenuItems, useAvalonAskSpace } from "./AvalonAskRecord";
import { AvalonLoadFailed, AvalonWorkNotice } from "./AvalonWorkParts";
import { shapeProblem, UNDO_FOR, useKit, type Send, type SpaceNativeFilter } from "./space/kit";
import {
  CompactTip,
  SpaceAddButton,
  SpaceTools,
  SpaceAddsProvider,
  spaceBlockShows,
  useSpaceAddsRoot,
} from "./space/SpaceAdds";
import { ClientsHome, WorkHome, SpaceMoneyHome, SpaceBlocks } from "./space/SpaceBlocks";

import { AVALON_SPACE_DEAL_PAGE, avalonRecordPlace } from "./avalonPlaces";
import { SpaceEntryAdds } from "./space/SpaceEntryAdds";
import { useSpaceEntryAdds } from "./space/SpaceEntryNew";
import { SpaceSkeleton } from "./space/SpaceSkeleton";
import { SPACE_CANVAS, SPACE_FILL, SPACE_VARS, SpaceNote } from "./space/surfaces";
import { useDebouncedValue } from "../state/queries";
import { useAvalonSpace, useAvalonSpaceSend } from "./useAvalonSpace";
import type { AvalonWorkTarget } from "./useAvalonWork";

const SpaceMoneyActions = avalonLazy(() =>
  import("./space/SpaceMoneyHome").then(({ SpaceMoneyActions }) => ({
    default: SpaceMoneyActions,
  })),
);
const SpaceMoneyRefused = avalonLazy(() =>
  import("./space/SpaceMoneyHome").then(({ SpaceMoneyRefused }) => ({
    default: SpaceMoneyRefused,
  })),
);
const SpaceFormIntent = avalonLazy(() =>
  import("./space/SpaceCommand").then(({ SpaceFormIntent }) => ({ default: SpaceFormIntent })),
);
type Opening = {
  readonly form?: "new" | "invoice" | "expense" | undefined;
  readonly opensIn: AvalonChatOpensIn;
  readonly openPage: string | null;
  readonly openKey: AvalonRecordKey | null;
  readonly onOpen: (to: { readonly page: string; readonly key: AvalonRecordKey } | null) => void;
  /** Whose deals the reader narrowed the space to; null is everyone's they may see. */
  readonly owner: AvalonWorkPrincipal | null;
  readonly onOwner: (owner: AvalonWorkPrincipal | null) => void;
};

/**
 * A space, drawn wholly from its stored definition: the first page beside the page a record
 * opens in. Nothing here knows which space it is; every block takes its records from its source.
 */
export function AvalonSpacePage(props: AvalonWorkTarget & Opening & { readonly space: string }) {
  const { viewer } = useAvalonLiveViewer(avalonHookApp, props);
  return <ViewerSpace key={JSON.stringify([viewer, props.space])} {...props} />;
}

function ViewerSpace(props: AvalonWorkTarget & Opening & { readonly space: string }) {
  const m = useMessages();
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const [drawn, setDrawn] = useState<AvalonSpaceView | null>(null);
  const inline =
    (props.openPage === "task" || props.openPage === "project" || props.openPage === "client") &&
    !drawn?.body.pages.some((page) => page.param === "key" && page.id === props.openPage);
  const open =
    !inline && props.openPage !== null && props.openKey !== null
      ? { page: props.openPage, key: props.openKey }
      : undefined;
  // What this reader narrowed a list to for now: their search, Mine, a figure's filter.
  const controls = useAvalonSpaceFocus();
  const typed = useDebouncedValue(controls.focus, 250);
  const focus = {
    ...controls,
    focus:
      !controls.focus?.query || controls.focus.query === typed?.query
        ? controls.focus
        : typed?.list === controls.focus.list
          ? typed
          : undefined,
  };
  const narrow = {
    ...(props.owner === null ? {} : { owner: props.owner }),
    ...(focus.focus === undefined ? {} : { focus: focus.focus }),
  };
  const state = useAvalonSpace(target, props.space, open, narrow);
  const send = useAvalonSpaceSend(target, props.space, narrow);
  // Opening a record or narrowing reads the space again; what was drawn stays until it comes.
  if (state._tag === "ready" && state.value !== drawn) setDrawn(state.value);
  if (state._tag !== "ready" && state._tag !== "loading" && drawn !== null) setDrawn(null);
  const view = state._tag === "ready" ? state.value : state._tag === "loading" ? drawn : null;
  // The host knows no one by the name the address narrows to: that is no choice at all.
  const nobody =
    props.owner !== null &&
    state._tag === "failed" &&
    avalonFailure(state.cause, "").kind === "invalid";
  const { onOwner } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host's answer names no one; the address drops the choice so the space draws everyone's.
  useEffect(() => {
    if (nobody) onOwner(null);
  }, [nobody, onOwner]);
  const reload = () => {
    retryAvalonAccess(props.environmentId);
    state.refresh();
  };
  if (view !== null)
    return (
      <SpaceFocusContext.Provider value={{ ...focus, pending: state._tag === "loading" }}>
        <RenderErrorBoundary
          resetKeys={[view.rev]}
          fallback={
            <div className={cn("flex min-h-0 flex-1 flex-col", SPACE_CANVAS)} style={SPACE_VARS}>
              <SpaceHeader target={target} space={props.space} name={view.body.name} />
              <div className="mx-auto flex w-full max-w-3xl flex-col items-start gap-3 p-4">
                <AvalonWorkNotice
                  title={m(AVALON_SPACE_COPY.drawFailed)}
                  detail={m(AVALON_SPACE_COPY.drawFailedDetail)}
                />
                <BackToStarter send={send} />
              </div>
            </div>
          }
        >
          <ReadySpace {...props} view={view} send={send} busy={state._tag !== "ready"} />
        </RenderErrorBoundary>
      </SpaceFocusContext.Provider>
    );
  const noAccess = (
    <AvalonWorkNotice
      title={m(AVALON_SPACE_COPY.noAccessTitle)}
      detail={m(AVALON_SPACE_COPY.goneDetail)}
    />
  );
  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", SPACE_CANVAS)} style={SPACE_VARS}>
      <SpaceHeader target={target} space={props.space} name="" loading={state._tag === "loading"} />
      {props.owner !== null && state._tag === "failed" ? (
        // A failed filter can be cleared without changing the layout.
        <div className="mx-auto flex w-full max-w-3xl flex-col items-start gap-3 p-4">
          <div className="flex min-h-8 flex-wrap items-center gap-2">
            <span className="text-sm text-muted-foreground">
              {m(AVALON_SPACE_COPY.lookedAfterBy)}
            </span>
            <span className="text-sm">{m(AVALON_SPACE_COPY.someone)}</span>
            <Button size="sm" variant="ghost" onClick={() => onOwner(null)}>
              <XIcon />
              {m(AVALON_SPACE_COPY.clear)}
            </Button>
          </div>
          <AvalonLoadFailed
            what={m(AVALON_SPACE_COPY.loadFailed)}
            cause={state.cause}
            onRetry={reload}
            className="w-full"
          />
        </div>
      ) : state._tag === "refused" || state._tag === "gone" ? (
        avalonPrimarySpace(props.space) === "money" ? (
          <AvalonLazy fallback={null}>
            <SpaceMoneyRefused target={target} fallback={noAccess} />
          </AvalonLazy>
        ) : (
          noAccess
        )
      ) : state._tag === "failed" ? (
        <div className="mx-auto flex w-full max-w-3xl flex-col items-start gap-3 p-4">
          <AvalonLoadFailed
            what={m(AVALON_SPACE_COPY.loadFailed)}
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
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly name: string;
  /** The space is on its way: its name and buttons are drawn as their outlines. */
  readonly loading?: boolean;
  readonly record?: ReturnType<typeof avalonSpaceFullRecord>;
  readonly children?: React.ReactNode;
}) {
  const m = useMessages();
  const gt = useGT();
  const record = props.record;
  const { environmentId, orgId } = props.target;
  return (
    <WorkspacePageHeader electron={hasDesktopWindowChrome} className="border-b border-border/70">
      <WorkspaceBreadcrumb ariaLabel={props.name}>
        <WorkspaceBreadcrumbItem current>
          {props.loading === true ? (
            <Skeleton className="h-4 w-24" />
          ) : (
            <>
              <h1 className="min-w-0 truncate">{props.name}</h1>
              {props.name && props.space.startsWith("team-") ? (
                <span className="ms-2 flex shrink-0 items-center gap-1 text-xs font-normal text-muted-foreground">
                  <UsersIcon aria-hidden className="size-3.5" />
                  <span className="max-sm:sr-only">{gt`Team`}</span>
                </span>
              ) : null}
            </>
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
              aria-label={m(AVALON_SPACE_COPY.fullView)}
              render={
                record.kind === "register" ? (
                  <Link
                    to="/avalon/$environmentId/$orgId/list/$list"
                    params={{ environmentId, orgId, list: record.list }}
                    search={{ task: record.key }}
                    state={{ avalonDialogPushed: true }}
                  />
                ) : (
                  <Link
                    {...avalonRecordPlace(record)}
                    params={{ environmentId, orgId }}
                    state={
                      record.kind === "task" || record.kind === "entry"
                        ? { avalonTasks: 1, avalonFullRecord: true }
                        : { avalonRecordPushed: true, avalonFullRecord: true }
                    }
                  />
                )
              }
            >
              <PanelsTopLeftIcon />
              <span className="max-sm:hidden">{m(AVALON_SPACE_COPY.fullView)}</span>
            </Button>
          ) : null}
          {props.children}
        </div>
      )}
    </WorkspacePageHeader>
  );
}

/** One column reads best narrow; a side column or a board keeps the room it needs. */
const spaceWidth = (wide: boolean) => (wide ? "max-w-7xl" : "max-w-5xl");

function SpaceCanvas(props: {
  readonly main?: boolean;
  readonly hidden?: boolean;
  readonly wide?: boolean;
  readonly children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "min-h-0 min-w-0 flex-1 overflow-y-auto scrollbar-gutter-both",
        props.hidden && (props.main ? "hidden" : "hidden lg:block"),
      )}
    >
      <div
        className={cn(
          "mx-auto flex w-full flex-col gap-6 px-3 py-4 sm:gap-8 sm:px-6 sm:py-6 lg:px-8",
          spaceWidth(props.wide === true),
        )}
      >
        {props.children}
      </div>
    </div>
  );
}

const WHOLE_DEAL: AvalonSpacePageBody = {
  id: AVALON_SPACE_DEAL_PAGE,
  param: "key",
  blocks: [{ type: "slot", id: "deal-record", slot: "deal" }],
};

function ReadySpace(
  props: AvalonWorkTarget &
    Opening & { readonly view: AvalonSpaceView; readonly send: Send; readonly busy: boolean },
) {
  const kit = useKit(props.view, props.send, props);
  const main = props.opensIn === "main";
  const connected = avalonHostLink(useAvalonHostAt(props.environmentId)) === "connected";
  const { body } = props.view;
  const shell = useAvalonShell(props.environmentId);
  const primary = props.view.from === "starter" ? avalonPrimarySpace(props.view.space) : null;
  const spaceName = primary ? avalonDestinationName(primary, shell) : body.name;
  const [selected, select] = useState<string>();
  const layout = avalonSpaceHome(props.view, kit.m, selected);
  const home = layout.page;
  const entryAdds = useSpaceEntryAdds(home, kit);
  const focus = useSpaceFocus();
  const [tools, setTools] = useState<HTMLDivElement | null>(null);
  const adds = useSpaceAddsRoot(body, home, props.openKey !== null, tools);
  const homeBlocks = home ? avalonSpaceBlocks({ ...body, pages: [home] }) : [];
  const gt = useGT();
  const small = useMediaQuery("(width < 40rem)");
  const wideScreen = useMediaQuery("(width >= 64rem)");
  const [toolHost, setToolHost] = useState<HTMLDivElement | null>(null);
  const [searchHost, setSearchHost] = useState<HTMLDivElement | null>(null);
  const [native, setNative] = useState<readonly SpaceNativeFilter[]>([]);
  const plan = avalonSpacePageControls(home?.blocks ?? [], props.view.lists);
  const { dealFilters } = plan;
  const shows = (block: (typeof homeBlocks)[number]) => block.hidden !== true;
  const work = layout.kind;
  const composed = avalonComposedIntent(props.view, plan.slots, props.form);
  const narrowable = work ?? composed?.narrows ?? null;
  const narrowed = useLocation({
    select: ({ state }) =>
      (narrowable === "tasks" && !!state.avalonTasksNarrow) ||
      (narrowable === "projects" && !!state.avalonProjectsParty),
  });
  // A composed home without the list a narrowing names draws the place's own list for it.
  const homeWork =
    work === "tasks" || work === "projects" ? work : narrowed ? composed?.narrows : null;
  const shownWork = layout.work ?? (narrowed ? (homeWork ?? null) : null);
  const homeList = shownWork === "tasks" ? "work" : shownWork;
  const workTools = small ? (homeList ?? plan.nativeSearch) : undefined;
  const nativeSearch = !workTools && (shownWork !== null || work === "money");
  const searchList = dealFilters
    ? undefined
    : (workTools ?? (plan.lists.length ? plan.search : undefined));
  const showTools =
    small &&
    !props.openKey &&
    (workTools !== undefined ||
      plan.lists.some((block) =>
        props.view.lists.some((one) => one.list === block.source.list && one.fields.length),
      ));
  const activeFigure = plan.figures.find((figure) => focus?.active(figure.source));
  // A search shows in its own box; Mine, a figure's filter and the list's own Filter hide in the popup.
  const narrowedBy = [
    focus?.focus?.mine ? gt`Only mine` : null,
    focus?.focus?.where?.length
      ? activeFigure
        ? avalonSpaceBlockTitle(activeFigure)
        : gt`Filter`
      : null,
    ...native.map((filter) => filter.label),
  ].filter((part) => part !== null);
  const clearAll = () => {
    for (const filter of native) filter.reset("");
    focus?.clear();
  };
  const wide = homeBlocks.some(
    (block) =>
      (block.type === "list" && shows(block) && block.layout === "board") ||
      (block.column === "side" && spaceBlockShows(block)),
  );
  const newTask = props.form === "new" && layout.kind === "tasks";
  const newMoney =
    layout.kind === "money" && (props.form === "invoice" || props.form === "expense")
      ? props.form
      : null;
  const canShape = useAtomValue(avalonClient.spaceShape.permissionAtom(props.environmentId));
  const homeKit = {
    ...kit,
    // A composed layout's own slots and commands never open it: `SpaceFormIntent` does, once.
    form: composed === null ? props.form : undefined,
    dealFilters,
    ...(small
      ? {
          listTools: {
            host: toolHost,
            searchHost,
            query: focus?.typed?.query ?? "",
            single: plan.single !== undefined && !workTools,
            work: workTools,
            native: setNative,
          },
        }
      : {}),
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
  const plain = !layout.work && !narrowed && !layout.money.length;
  // A page of adds alone, which the header carries, still says there is nothing to show yet.
  const onlyAdds = plain && home !== undefined && !home.blocks.some(spaceBlockShows);
  const blocks =
    narrowed && composed?.narrows ? null : home?.blocks.length ? (
      <>
        <SpaceBlocks page={home} kit={{ ...homeKit, openKey: null }} />
        {onlyAdds ? <SpaceNote>{kit.m(AVALON_SPACE_COPY.nothing)}</SpaceNote> : null}
      </>
    ) : plain ? (
      <p className="text-sm text-muted-foreground">
        {kit.m(canShape && layout.choices.length ? HOME_COPY.empty : AVALON_SPACE_COPY.nothing)}
      </p>
    ) : null;
  // Every home draws `extras`, so a blank layout still says there is nothing to show.
  const extras = blocks;
  const opened =
    props.openKey === null
      ? undefined
      : (body.pages.find((page) => page.id === props.openPage && page.param === "key") ??
        // A deal opens here whatever the layout, so an older one or an old link never strands it.
        (avalonIsDealKey(props.openKey) ? WHOLE_DEAL : undefined));
  // A composed Space can still receive the original Task, Project and Client addresses.
  // Clients' own home already opens a client beside its list.
  const nativeRecord =
    work === null &&
    homeWork === null &&
    opened === undefined &&
    props.openKey !== null &&
    (props.openPage === "task" || props.openPage === "project" || props.openPage === "client")
      ? props.openPage
      : null;
  // A record page's own title row carries the close, as a whole deal does; any other page gets a bar for it.
  const first = opened?.blocks.find((block) => block.hidden !== true);
  const dealFirst = first?.type === "slot" && first.slot === "deal";
  const detailKit = {
    ...kit,
    canReadWork: useAtomValue(avalonClient.workRead.permissionAtom(props.environmentId)),
    openPage: opened?.id,
    param: props.openKey ?? undefined,
    close: () => props.onOpen(null),
  };
  const identity = avalonSpacePageRecord(detailKit, opened);
  const panelFields = recordPanelFields(detailKit, identity);
  const closesInRecord =
    dealFirst || (first?.type === "record" && first.list !== panelFields?.list);
  // The whole deal brings its own padding, as in Deals' pane; what follows it keeps the page's.
  const rest = dealFirst ? opened!.blocks.filter((block) => block !== first) : [];
  const showLayoutMenu =
    canShape &&
    !props.openKey &&
    !(
      layout.kind === "tasks" &&
      layout.choices.length === 0 &&
      props.view.rev === 0 &&
      props.view.from === "starter" &&
      !spaceManagementLabel(props.view)
    );
  return (
    <SpaceAddsProvider value={adds}>
      <div
        className={cn("flex min-h-0 flex-1 flex-col", SPACE_CANVAS)}
        style={SPACE_VARS}
        aria-busy={props.busy}
      >
        <SpaceHeader
          target={props}
          space={props.view.space}
          name={spaceName}
          record={avalonSpaceFullRecord(props.view, props.openKey)}
        >
          {searchList && focus && !nativeSearch && !props.openKey ? (
            <SpaceSearchToggle focus={focus} />
          ) : null}
          {/* Prospects keeps its own search on the page; the header still searches all work. */}
          {dealFilters && !props.openKey ? <SpaceSearchAll target={kit.target} /> : null}
          {showTools ? (
            <Popover
              onOpenChange={(open, details) => {
                // The list's own menus are portaled in from outside this popup's tree, so Base UI
                // counts a pick in one, or in its submenu, as a press outside the popup.
                const target = details.event.target;
                if (
                  !open &&
                  details.reason === "outside-press" &&
                  target instanceof Element &&
                  target.closest('[data-slot="menu-positioner"]') !== null
                )
                  details.cancel();
              }}
            >
              <PopoverTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant={narrowedBy.length ? "secondary" : "ghost"}
                    aria-label={gt`Filter and view`}
                    aria-pressed={narrowedBy.length > 0}
                  />
                }
              >
                <SlidersHorizontalIcon />
              </PopoverTrigger>
              <PopoverPopup aria-label={gt`Filter and view`} align="end" width="md" touchBackdrop>
                <div className="flex max-h-[60dvh] flex-col gap-4 overflow-y-auto">
                  {nativeSearch && focus && plan.search ? (
                    <SpaceSearchToggle focus={focus} />
                  ) : null}
                  <div className="flex flex-col gap-4" ref={setToolHost} />
                  {focus?.focus || native.length ? (
                    <Button size="sm" variant="ghost" onClick={clearAll}>
                      {kit.m(AVALON_SPACE_COPY.clear)}
                    </Button>
                  ) : null}
                </div>
              </PopoverPopup>
            </Popover>
          ) : null}
          <div ref={setTools} className="contents" />
          <SpaceTools value={adds} />
          <SpaceEntryAdds kit={homeKit} body={body} home={home} adds={entryAdds} />
          {/* Money's own Add leads its layout, so this one is outlined beside it. */}
          <SpaceAddButton value={adds} primary={layout.kind !== "money"} />
          {layout.kind === "money" && !props.openKey ? (
            <AvalonLazy fallback={null}>
              <SpaceMoneyActions kit={homeKit} dialog={newMoney} onDialog={homeKit.close} />
            </AvalonLazy>
          ) : null}
          {composed?.form ? (
            <AvalonLazy fallback={null}>
              <SpaceFormIntent kit={homeKit} form={composed.form} onClose={homeKit.close} />
            </AvalonLazy>
          ) : null}
          {showLayoutMenu ? (
            <SpaceLayoutMenu
              target={props}
              view={props.view}
              spaceName={spaceName}
              send={props.send}
              choices={layout.choices}
            />
          ) : null}
        </SpaceHeader>
        {searchList && focus?.searchOpen && !props.openKey ? (
          <SpacePageSearch focus={focus} list={searchList} searchHost={setSearchHost} />
        ) : null}
        {showTools && narrowedBy.length ? (
          <div className="flex items-center gap-2 px-4 pt-2 text-sm text-muted-foreground">
            <span className="min-w-0 flex-1 truncate">{narrowedBy.join(" · ")}</span>
            <Button size="sm" variant="ghost" onClick={clearAll}>
              {kit.m(AVALON_SPACE_COPY.clear)}
            </Button>
          </div>
        ) : null}
        <div className="flex min-h-0 flex-1">
          <div
            className={cn(
              "min-h-0 min-w-0 flex-1 flex-col",
              opened || nativeRecord ? (main ? "hidden" : "hidden lg:flex") : "flex",
            )}
          >
            {home && layout.tabs.length > 1 ? (
              <nav
                aria-label={kit.m(HOME_COPY.sections)}
                className={cn("mx-auto w-full px-3 pt-3 sm:px-6 lg:px-8", spaceWidth(wide))}
              >
                <ToggleGroup
                  size="default"
                  className="max-w-full flex-wrap"
                  value={[home.id]}
                  onValueChange={([next]) => {
                    if (!next || next === home.id) return;
                    if (props.openKey !== null || props.form) homeKit.close();
                    focus?.clear();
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
            <AvalonLiveActive active={!(opened || nativeRecord) || (!main && wideScreen)}>
              <AvalonLazy
                fallback={
                  <SpaceCanvas>
                    <SpaceSkeleton />
                  </SpaceCanvas>
                }
              >
                {homeWork ? (
                  <WorkHome
                    connected={connected}
                    main={main}
                    hideList={!shownWork}
                    kit={{ ...homeKit, openKey: opened ? null : props.openKey }}
                    kind={homeWork}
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
                  <SpaceCanvas key={home?.id} wide={wide}>
                    {extras}
                  </SpaceCanvas>
                )}
              </AvalonLazy>
            </AvalonLiveActive>
          </div>
          {/* A record's own adds stay on its page, beside it. */}
          <SpaceAddsProvider value={null}>
            {nativeRecord === null ? null : (
              <aside
                className={cn(
                  "flex min-h-0 min-w-0 flex-1 flex-col",
                  !main && "lg:max-w-[30rem] lg:border-s lg:border-border",
                  SPACE_FILL,
                )}
              >
                <AvalonLazy fallback={<SpaceSkeleton />}>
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
                </AvalonLazy>
              </aside>
            )}
            {opened === undefined || props.openKey === null ? null : (
              <aside
                aria-label={
                  identity?.title ?? avalonSpaceBlockTitle({ ...opened, type: "container" })
                }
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
                      aria-label={kit.m(AVALON_SPACE_COPY.close)}
                      onClick={() => props.onOpen(null)}
                    >
                      <XIcon />
                    </Button>
                  </div>
                )}
                {dealFirst ? (
                  <SpaceBlocks page={{ ...opened, blocks: [first] }} kit={detailKit} />
                ) : null}
                {dealFirst && rest.length === 0 ? null : (
                  <div
                    className={cn(
                      "flex flex-col gap-8 px-5 pb-8 sm:px-6",
                      main && "mx-auto w-full max-w-3xl",
                      closesInRecord && "pt-5",
                    )}
                  >
                    <RecordPanelFields value={panelFields}>
                      <SpaceBlocks
                        page={dealFirst ? { ...opened, blocks: rest } : opened}
                        kit={detailKit}
                      />
                    </RecordPanelFields>
                  </div>
                )}
              </aside>
            )}
          </SpaceAddsProvider>
        </div>
      </div>
    </SpaceAddsProvider>
  );
}

/** Search all the lists on this page. */
function SpaceSearchToggle(props: {
  readonly focus: NonNullable<ReturnType<typeof useSpaceFocus>>;
}) {
  const gt = useGT();
  const label = gt`Search`;
  return (
    <CompactTip label={label}>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={label}
        aria-pressed={props.focus.searchOpen}
        onClick={props.focus.toggleSearch}
      >
        <SearchIcon />
      </Button>
    </CompactTip>
  );
}

/** Says what this person's agent just changed in their layout, with Undo, once per change. */
function useAgentReceipt(view: AvalonSpaceView, send: Send) {
  const m = useMessages();
  const seen = useRef(view.rev);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a toast is outside React, and it says a change that arrived on the host's stream
  useEffect(() => {
    const last = view.history[0];
    if (view.rev <= seen.current) return;
    seen.current = view.rev;
    if (last === undefined || !last.agent || last.rev !== view.rev) return;
    toastAvalonUndo({
      title: `${last.by}: ${last.why ?? m(AVALON_SPACE_COPY.changed)}`,
      timeout: UNDO_FOR,
      undone: m(AVALON_SPACE_COPY.undone),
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
          if (problem !== null) toastAvalonDone("", problem);
          else props.then?.();
        })
      }
    >
      {m(AVALON_SPACE_COPY.reset)}
    </Button>
  );
}

/** This person's layout: Undo of their last change, and back to the starter one. */
function SpaceLayoutMenu(props: {
  readonly target: AvalonWorkTarget;
  readonly view: AvalonSpaceView;
  readonly spaceName: string;
  readonly choices: ReturnType<typeof avalonSpaceHome>["choices"];
  readonly send: Send;
}) {
  const m = useMessages();
  const { view, send } = props;
  const askSpace = useAvalonAskSpace({
    ...props.target,
    space: { space: view.space, title: props.spaceName },
  });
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
          toastAvalonDone("", problem);
          return;
        }
        toastAvalonUndo({
          title: m(
            change.restore === 0
              ? AVALON_SPACE_COPY.backToStarter
              : change.undo
                ? AVALON_SPACE_COPY.undone
                : AVALON_SPACE_COPY.changed,
          ),
          timeout: UNDO_FOR,
          undone: m(AVALON_SPACE_COPY.undone),
          undo: change.undo
            ? null
            : async () => shapeProblem(await send.shape({ undo: true, rev: out.value.rev })),
        });
      })
      .catch(() => toastAvalonDone("", m(AVALON_SPACE_COPY.drawFailed)))
      .finally(() => setSaving(false));
  };
  const manageLabel = spaceManagementLabel(view);
  const label = m(
    view.from === "mine"
      ? AVALON_SPACE_COPY.yours
      : view.team?.shown
        ? AVALON_SPACE_COPY.teamLayout
        : AVALON_SPACE_COPY.starter,
  );
  return (
    <>
      <Menu>
        <CompactTip label={label}>
          <MenuTrigger
            render={
              <Button size="icon-sm" variant="ghost" aria-label={label}>
                <EllipsisIcon />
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
          <MenuItem
            disabled={saving || view.privateArchived || view.rev === 0}
            onClick={() => shape({ undo: true })}
          >
            {m(AVALON_SPACE_COPY.undoLayout)}
          </MenuItem>
          <MenuItem
            disabled={saving || view.privateArchived || view.from === "starter"}
            onClick={() => shape({ restore: 0 })}
          >
            {m(
              view.space.startsWith("mine-")
                ? AVALON_SPACE_COPY.clearLayout
                : AVALON_SPACE_COPY.reset,
            )}
          </MenuItem>
          {manageLabel && <MenuItem onClick={() => setTeam(true)}>{m(manageLabel)}</MenuItem>}
          {askSpace.agents.length > 0 && (
            <>
              <MenuSeparator />
              <AvalonAskRecordMenuItems agents={askSpace.agents} onAsk={askSpace.ask} />
            </>
          )}
          {view.from === "mine" && (
            <>
              <MenuSeparator />
              <p className="max-w-64 px-2 py-1.5 text-xs text-muted-foreground">
                {m(AVALON_SPACE_COPY.askAgent)}
              </p>
            </>
          )}
        </MenuPopup>
      </Menu>
      {team && manageLabel && (
        <TeamLayout target={props.target} view={view} send={send} close={() => setTeam(false)} />
      )}
    </>
  );
}
