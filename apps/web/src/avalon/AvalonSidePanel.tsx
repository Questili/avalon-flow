import { useAtomValue } from "@effect/atom-react";
import {
  AvalonOrgId,
  AvalonRecordKey,
  type EnvironmentId,
  type AvalonMessageLinkTarget,
} from "@t3tools/contracts";
import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";

import { RightPanelTabs } from "../components/RightPanelTabs";
import { Button } from "../components/ui/button";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { isElectron } from "../env";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { isTerminalFocused } from "../lib/terminalFocus";
import type { RightPanelSurface } from "../rightPanelStore";
import { primaryServerKeybindingsAtom } from "../state/server";
import { AvalonDocPage } from "./AvalonDocPage";
import { AvalonOpenHereProvider, openAvalonDoc, type AvalonPreviewFile } from "./AvalonFilePreview";
import { AvalonChatCovered } from "./avalonChatCovered";
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";
import { focusAfterPageLine } from "./AvalonPageLine";
import { AVALON_PLACE_PATH, avalonChatRecordPlace, avalonRecordPlace } from "./avalonPlaces";
import { AvalonWorkItemSheet } from "./AvalonWorkItemSheet";
import {
  avalonSideActive,
  avalonSideClose,
  avalonSideIdOf,
  avalonSideItemId,
  avalonSideScope,
  avalonSideShown,
  avalonSideSurface,
  type AvalonSideItem,
} from "./avalonSidePanelState";
import { LazyAttachmentFilePreview } from "./AvalonLazyFilePreview";
import { avalonSideStore, openAvalonSide } from "./avalonSideStore";
import { useAvalonChatOpensIn } from "./useAvalonChatOpensIn";
import {
  useAvalonWork,
  useAvalonWorkChanges,
  useAvalonWorkChoices,
  useAvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./useAvalonWork";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The main view was opened over this chat, so closing it is one step back. */
    avalonMainViewPushed?: boolean;
  }
}

type Here = { readonly environmentId: EnvironmentId; readonly orgId: string };

// What the main view shows rides on the chat's address, as Settings does over a page: Back
// closes it, Forward brings it back, and another chat's address has none.
const OPENED = "opened";
const openedIn = (searchStr: string) => new URLSearchParams(searchStr).get(OPENED);

/**
 * Opening and closing what a chat opened. For a person who keeps it in the main view, the front
 * tab is also on the chat's address; the first one opened is a step Back undoes.
 */
function useAvalonSide(here: Here) {
  const main = useAvalonChatOpensIn(here) === "main";
  const router = useRouter();
  const opened = useLocation({ select: (location) => openedIn(location.searchStr) });
  const address = (id: string | null) => {
    const { pathname, search, hash, state: was } = router.history.location;
    if (id === null && was.avalonMainViewPushed === true) return router.history.back();
    const params = new URLSearchParams(search);
    const had = params.has(OPENED);
    if (id === null) params.delete(OPENED);
    else params.set(OPENED, id);
    const rest = params.toString();
    const href = `${pathname}${rest === "" ? "" : `?${rest}`}${hash}`;
    if (id !== null && !had) router.history.push(href, { ...was, avalonMainViewPushed: true });
    else router.history.replace(href, was);
  };
  return {
    opened: main ? opened : null,
    open: (item: AvalonSideItem) => {
      openAvalonSide(here, item);
      if (main) address(avalonSideItemId(item));
    },
    activate: (id: string) => {
      avalonSideStore.set({ ...avalonSideStore.get(), active: id });
      if (main) address(id);
    },
    close: (ids: ReadonlySet<string>) => {
      const next = avalonSideClose(avalonSideStore.get(), ids);
      const pressed = document.activeElement;
      avalonSideStore.set(next);
      if (main && opened !== null && ids.has(opened)) return address(next.active);
      // Closing the last tab takes the panel, and the focus inside it, away: the composer gets it.
      if (next.items.length === 0 && pressed instanceof HTMLElement)
        requestAnimationFrame(() => focusAfterPageLine(pressed));
    },
    leave: () => address(null),
  };
}

/** Whether a window is wide enough to keep a record beside the chat. */
const useAvalonSideRoom = () => useMediaQuery("lg");

const useAvalonSideShown = (here: Here) =>
  avalonSideShown(
    useSyncExternalStore(avalonSideStore.subscribe, avalonSideStore.get),
    avalonSideScope(here.environmentId, here.orgId),
  );

/** The item the main view shows over this chat, if the address names one still open. */
const useAvalonMainItem = (here: Here) => {
  const { opened } = useAvalonSide(here);
  return useAvalonSideShown(here).items.find((one) => avalonSideItemId(one) === opened) ?? null;
};

/**
 * A chat and what it opened. In the main view that covers the chat, which stays mounted and laid
 * out underneath (inert), so Back finds its scroll position and draft as the person left them.
 */
export function AvalonChatWithPanel(props: Here & { readonly children: ReactNode }) {
  const covered = useAvalonMainItem(props) !== null;
  const wasCovered = useRef(covered);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focus is the DOM's: the main view took it, and however it closed (Back, a tab, another chat) the composer gets it back
  useEffect(() => {
    if (wasCovered.current && !covered)
      requestAnimationFrame(() => focusAfterPageLine(document.body));
    wasCovered.current = covered;
  }, [covered]);
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      <div className="contents" inert={covered}>
        <AvalonChatCovered value={covered}>{props.children}</AvalonChatCovered>
      </div>
      <AvalonSidePanel environmentId={props.environmentId} orgId={props.orgId} />
    </div>
  );
}

/**
 * How a chat opens a record it names from its words: a task, money entry, doc or made file opens
 * in the main view in the chat's place where the person chose that, else beside the chat on a wide
 * window; otherwise a made file opens over the page and the rest go where they live, as a record
 * of a Space always does. A modified click keeps the browser's own.
 */
export function useAvalonChatOpen(here: Here) {
  const wide = useAvalonSideRoom();
  const room = useAvalonChatOpensIn(here) === "main" || wide;
  const side = useAvalonSide(here);
  const router = useRouter();
  return (
    to: Omit<Extract<AvalonMessageLinkTarget, { readonly _tag: "record" }>, "_tag">,
    title: string,
    event: MouseEvent,
  ) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    const key = AvalonRecordKey.make(to.key);
    const place = avalonChatRecordPlace(to);
    if (place === null || to.space !== undefined) return;
    const params = { environmentId: here.environmentId, orgId: here.orgId };
    const beside = place.to === AVALON_PLACE_PATH.tasks || place.to === AVALON_PLACE_PATH.money;
    if (room && beside) {
      event.preventDefault();
      side.open({ kind: "record", key, title });
      return;
    }
    if (to.kind !== "doc") return;
    event.preventDefault();
    void openAvalonDoc(
      here,
      key,
      room
        ? () => side.open({ kind: "doc", key, title, where: { doc: key } })
        : () => void router.navigate({ to: place.to, params, search: place.search }),
      room ? (file) => side.open(fileTab(file)) : undefined,
    );
  };
}

// One tab per file, whichever link or record opened it.
const fileTab = (file: AvalonPreviewFile): AvalonSideItem => ({
  kind: "file",
  key: file.attachmentId,
  title: file.name,
  file,
});

const shortcutContext = () => ({
  terminalFocus: isTerminalFocused(),
  terminalOpen: false,
  previewFocus: false,
  previewOpen: false,
  modelPickerOpen: false,
  isWeb: !isElectron,
  isDesktop: isElectron,
});
const NO_IDS: ReadonlySet<string> = new Set();
const NO_RECORD = {} as const;
const NO_LABELS = new Map<string, string>();
const none = () => undefined;

/**
 * What the chat opened, in T3's right-panel frame: beside the chat on a wide window, where the
 * conversation stays put; or, for a person who keeps it in the main view, over the chat at any
 * width with a way back. The chat stays mounted under it, so its scroll and draft are as left.
 */
export function AvalonSidePanel(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
}) {
  const gt = useGT();
  const shown = useAvalonSideShown(props);
  const room = useAvalonSideRoom();
  const main = useAvalonChatOpensIn(props) === "main";
  const side = useAvalonSide(props);
  const mainItem = useAvalonMainItem(props);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const active = main ? mainItem : avalonSideActive(shown);
  if (active === null || (!room && !main)) return null;
  const surfaces = shown.items.map(avalonSideSurface);
  const ids = (list: readonly RightPanelSurface[]) => new Set(list.map(avalonSideIdOf));
  const closeAll = () => side.close(new Set(surfaces.map(avalonSideIdOf)));
  const tabs = (
    <RightPanelTabs
      mode={main ? "embedded" : "inline"}
      open
      keybindings={keybindings}
      getShortcutContext={shortcutContext}
      widthStorageKey="avalon:chat-side-panel-width"
      defaultWidth={typeof window === "undefined" ? 560 : Math.floor(window.innerWidth * 0.4)}
      surfaces={surfaces}
      environmentId={props.environmentId}
      activeSurfaceId={avalonSideSurface(active).id}
      pendingSurfaceIds={NO_IDS}
      previewSessions={NO_RECORD}
      desktopByTabId={NO_RECORD}
      terminalLabelsById={NO_LABELS}
      onActivate={(surface) => side.activate(avalonSideIdOf(surface))}
      onCloseSurface={(surface) => side.close(ids([surface]))}
      onCloseSelectedSurfaces={(list) => side.close(ids(list))}
      onCloseOtherSurfaces={(surface) =>
        side.close(ids(surfaces.filter((one) => one.id !== surface.id)))
      }
      onCloseSurfacesToRight={(surface) => {
        const at = surfaces.findIndex((one) => one.id === surface.id);
        side.close(ids(surfaces.slice(at + 1)));
      }}
      onCloseAllSurfaces={closeAll}
      onCopyFilePath={none}
      onAddBrowser={none}
      onAddBrowserInProfile={none}
      onAddTerminal={none}
      onAddDiff={none}
      onAddFiles={none}
      onAddPullRequest={none}
      onAddPullRequests={none}
      onAddDevice={none}
      browserAvailable={false}
      terminalAvailable={false}
      diffAvailable={false}
      filesAvailable={false}
      pullRequestAvailable={false}
      pullRequestsAvailable={false}
      deviceAvailable={false}
    >
      <AvalonSideBody
        key={avalonSideSurface(active).id}
        environmentId={props.environmentId}
        orgId={AvalonOrgId.make(props.orgId)}
        item={active}
      />
    </RightPanelTabs>
  );
  if (!main) return tabs;
  const back = gt`Back to the chat`;
  return (
    <div
      data-avalon-main-view
      className="absolute inset-0 z-50 flex min-h-0 min-w-0 flex-col bg-background"
    >
      <WorkspacePageHeader electron={hasDesktopWindowChrome} className="border-b border-border">
        <Button
          size="sm"
          variant="ghost"
          // The chat this covers went inert, so focus follows the person here.
          autoFocus
          className="[-webkit-app-region:no-drag]"
          onClick={side.leave}
        >
          <ArrowLeftIcon />
          {back}
        </Button>
      </WorkspacePageHeader>
      <div className="flex min-h-0 flex-1">{tabs}</div>
    </div>
  );
}

/** A tab's body: a made file in T3's previewer, or the panes the Tasks, Money and Files places show. */
function AvalonSideBody(props: AvalonWorkTarget & { readonly item: AvalonSideItem }) {
  const { item } = props;
  const side = useAvalonSide(props);
  if (item.kind !== "file") return <AvalonSideWork {...props} item={item} />;
  return (
    <LazyAttachmentFilePreview
      name={item.file.name}
      mimeType={item.file.mimeType}
      sizeBytes={item.file.sizeBytes}
      asset={{ environmentId: item.file.environmentId, attachmentId: item.file.attachmentId }}
      onClose={() => side.close(new Set([avalonSideItemId(item)]))}
    />
  );
}

function AvalonSideWork(
  props: AvalonWorkTarget & { readonly item: Exclude<AvalonSideItem, { kind: "file" }> },
) {
  const { item } = props;
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const gt = useGT();
  const navigate = useNavigate();
  const router = useRouter();
  const ready = useAvalonWork(target)._tag === "ready";
  const directory = useAvalonWorkDirectory(target, ready);
  const choices = useAvalonWorkChoices(target, ready);
  const changes = useAvalonWorkChanges(target);
  const params = { environmentId: props.environmentId, orgId: props.orgId };
  const side = useAvalonSide(target);
  const docTab = (key: AvalonRecordKey) =>
    side.open({ kind: "doc", key, title: key, where: { doc: key } });
  // What a tab opens stays in the panel: a made file or a doc as a tab of its own.
  const inPanel = {
    file: (file: AvalonPreviewFile) => side.open(fileTab(file)),
    doc: docTab,
  };
  const go = {
    key: (key: AvalonRecordKey) => side.open({ kind: "record", key, title: key }),
    party: (key: AvalonRecordKey) =>
      void navigate({ ...avalonRecordPlace({ kind: "client", key }), params }),
    project: (key: AvalonRecordKey) =>
      void navigate({ ...avalonRecordPlace({ kind: "project", key }), params }),
    doc: (key: AvalonRecordKey) => void openAvalonDoc(target, key, () => docTab(key), inPanel.file),
  };
  const close = () => side.close(new Set([avalonSideItemId(item)]));
  if (item.kind === "record")
    return (
      <AvalonOpenHereProvider value={inPanel}>
        <AvalonWorkItemSheet
          {...target}
          itemKey={AvalonRecordKey.make(item.key)}
          frame="pane"
          directory={directory}
          changes={changes}
          choices={choices}
          onOpenKey={go.key}
          onOpenClient={go.party}
          onOpenProject={go.project}
          onOpenDoc={go.doc}
          onClose={close}
        />
      </AvalonOpenHereProvider>
    );
  return (
    <AvalonOpenHereProvider value={inPanel}>
      <AvalonDocPage
        {...target}
        where={item.where}
        directory={directory}
        placeTitle={gt({ context: "the chat a panel sits beside" })`Chat`}
        inPane
        onGo={(where) =>
          where === null
            ? close()
            : // History, changes and another doc stay in this tab, where the chat left them.
              side.open({
                ...item,
                key: where.doc,
                title: where.doc === item.key ? item.title : where.doc,
                where,
              })
        }
        linkTo={(section) =>
          new URL(
            router.history.createHref(
              router.buildLocation({
                to: AVALON_PLACE_PATH.files,
                params,
                search: { doc: item.key, ...(section === null ? {} : { section }) },
              }).href,
            ),
            window.location.href,
          ).toString()
        }
        onOpenKey={go.key}
        onOpenClient={go.party}
        onOpenProject={go.project}
      />
    </AvalonOpenHereProvider>
  );
}
