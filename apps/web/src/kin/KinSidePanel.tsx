import { useAtomValue } from "@effect/atom-react";
import {
  KinOrgId,
  KinRecordKey,
  type EnvironmentId,
  type KinMessageLinkTarget,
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
import { KinDocPage } from "./KinDocPage";
import { KinOpenHereProvider, openKinDoc, type KinPreviewFile } from "./KinFilePreview";
import { KinChatCovered } from "./kinChatCovered";
import { hasDesktopWindowChrome } from "./kinDesktopWindow";
import { focusAfterPageLine } from "./KinPageLine";
import { KIN_FILES_PATH, KIN_RECORD_PATH } from "./kinPlaceSearch";
import {
  kinSideActive,
  kinSideClose,
  kinSideIdOf,
  kinSideItemId,
  kinSideScope,
  kinSideShown,
  kinSideSurface,
  type KinSideItem,
} from "./kinSidePanelState";
import { LazyAttachmentFilePreview } from "./KinLazyFilePreview";
import { kinSideStore, openKinSide } from "./kinSideStore";
import { useKinChatOpensIn } from "./useKinChatOpensIn";
import { useKinWorkDirectory, type KinWorkTarget } from "./useKinWork";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The main view was opened over this chat, so closing it is one step back. */
    kinMainViewPushed?: boolean;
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
function useKinSide(here: Here) {
  const main = useKinChatOpensIn(here) === "main";
  const router = useRouter();
  const opened = useLocation({ select: (location) => openedIn(location.searchStr) });
  const address = (id: string | null) => {
    const { pathname, search, hash, state: was } = router.history.location;
    if (id === null && was.kinMainViewPushed === true) return router.history.back();
    const params = new URLSearchParams(search);
    const had = params.has(OPENED);
    if (id === null) params.delete(OPENED);
    else params.set(OPENED, id);
    const rest = params.toString();
    const href = `${pathname}${rest === "" ? "" : `?${rest}`}${hash}`;
    if (id !== null && !had) router.history.push(href, { ...was, kinMainViewPushed: true });
    else router.history.replace(href, was);
  };
  return {
    opened: main ? opened : null,
    open: (item: KinSideItem) => {
      openKinSide(here, item);
      if (main) address(kinSideItemId(item));
    },
    activate: (id: string) => {
      kinSideStore.set({ ...kinSideStore.get(), active: id });
      if (main) address(id);
    },
    close: (ids: ReadonlySet<string>) => {
      const next = kinSideClose(kinSideStore.get(), ids);
      const pressed = document.activeElement;
      kinSideStore.set(next);
      if (main && opened !== null && ids.has(opened)) return address(next.active);
      // Closing the last tab takes the panel, and the focus inside it, away: the composer gets it.
      if (next.items.length === 0 && pressed instanceof HTMLElement)
        requestAnimationFrame(() => focusAfterPageLine(pressed));
    },
    leave: () => address(null),
  };
}

/** Whether a window is wide enough to keep a doc beside the chat. */
const useKinSideRoom = () => useMediaQuery("lg");

const useKinSideShown = (here: Here) =>
  kinSideShown(
    useSyncExternalStore(kinSideStore.subscribe, kinSideStore.get),
    kinSideScope(here.environmentId, here.orgId),
  );

/** The item the main view shows over this chat, if the address names one still open. */
const useKinMainItem = (here: Here) => {
  const { opened } = useKinSide(here);
  return useKinSideShown(here).items.find((one) => kinSideItemId(one) === opened) ?? null;
};

/**
 * A chat and what it opened. In the main view that covers the chat, which stays mounted and laid
 * out underneath (inert), so Back finds its scroll position and draft as the person left them.
 */
export function KinChatWithPanel(props: Here & { readonly children: ReactNode }) {
  const covered = useKinMainItem(props) !== null;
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
        <KinChatCovered value={covered}>{props.children}</KinChatCovered>
      </div>
      <KinSidePanel environmentId={props.environmentId} orgId={props.orgId} />
    </div>
  );
}

/**
 * How a chat opens a record it names from its words: a doc or made file opens in the main view in
 * the chat's place where the person chose that, else beside the chat on a wide window; otherwise a
 * made file opens over the page and a doc in Files. A record goes to its Space, as its link says.
 * A modified click keeps the browser's own.
 */
export function useKinChatOpen(here: Here) {
  const wide = useKinSideRoom();
  const room = useKinChatOpensIn(here) === "main" || wide;
  const side = useKinSide(here);
  const router = useRouter();
  return (
    to: Omit<Extract<KinMessageLinkTarget, { readonly _tag: "record" }>, "_tag">,
    title: string,
    event: MouseEvent,
  ) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    if (to.kind !== "doc") return;
    const key = KinRecordKey.make(to.key);
    event.preventDefault();
    void openKinDoc(
      here,
      key,
      room
        ? () => side.open({ kind: "doc", key, title, where: { doc: key } })
        : () =>
            void router.navigate({
              to: KIN_FILES_PATH,
              params: { environmentId: here.environmentId, orgId: here.orgId },
              search: { doc: key },
            }),
      room ? (file) => side.open(fileTab(file)) : undefined,
    );
  };
}

// One tab per file, whichever link or record opened it.
const fileTab = (file: KinPreviewFile): KinSideItem => ({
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
export function KinSidePanel(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
}) {
  const gt = useGT();
  const shown = useKinSideShown(props);
  const room = useKinSideRoom();
  const main = useKinChatOpensIn(props) === "main";
  const side = useKinSide(props);
  const mainItem = useKinMainItem(props);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const active = main ? mainItem : kinSideActive(shown);
  if (active === null || (!room && !main)) return null;
  const surfaces = shown.items.map(kinSideSurface);
  const ids = (list: readonly RightPanelSurface[]) => new Set(list.map(kinSideIdOf));
  const closeAll = () => side.close(new Set(surfaces.map(kinSideIdOf)));
  const tabs = (
    <RightPanelTabs
      mode={main ? "embedded" : "inline"}
      open
      keybindings={keybindings}
      getShortcutContext={shortcutContext}
      widthStorageKey="kin:chat-side-panel-width"
      defaultWidth={typeof window === "undefined" ? 560 : Math.floor(window.innerWidth * 0.4)}
      surfaces={surfaces}
      environmentId={props.environmentId}
      activeSurfaceId={kinSideSurface(active).id}
      pendingSurfaceIds={NO_IDS}
      previewSessions={NO_RECORD}
      desktopByTabId={NO_RECORD}
      terminalLabelsById={NO_LABELS}
      onActivate={(surface) => side.activate(kinSideIdOf(surface))}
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
      <KinSideBody
        key={kinSideSurface(active).id}
        environmentId={props.environmentId}
        orgId={KinOrgId.make(props.orgId)}
        item={active}
      />
    </RightPanelTabs>
  );
  if (!main) return tabs;
  const back = gt`Back to the chat`;
  return (
    <div
      data-kin-main-view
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

/** A tab's body: a made file in T3's previewer, or a doc as Files shows it. */
function KinSideBody(props: KinWorkTarget & { readonly item: KinSideItem }) {
  const { item } = props;
  const side = useKinSide(props);
  if (item.kind !== "file") return <KinSideDoc {...props} item={item} />;
  return (
    <LazyAttachmentFilePreview
      name={item.file.name}
      mimeType={item.file.mimeType}
      sizeBytes={item.file.sizeBytes}
      asset={{ environmentId: item.file.environmentId, attachmentId: item.file.attachmentId }}
      onClose={() => side.close(new Set([kinSideItemId(item)]))}
    />
  );
}

function KinSideDoc(
  props: KinWorkTarget & { readonly item: Extract<KinSideItem, { kind: "doc" }> },
) {
  const { item } = props;
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const gt = useGT();
  const navigate = useNavigate();
  const router = useRouter();
  const directory = useKinWorkDirectory(target, true);
  const side = useKinSide(target);
  const docTab = (key: KinRecordKey) =>
    side.open({ kind: "doc", key, title: key, where: { doc: key } });
  // What a tab opens stays in the panel: a made file or a doc as a tab of its own.
  const inPanel = {
    file: (file: KinPreviewFile) => side.open(fileTab(file)),
    doc: docTab,
  };
  const close = () => side.close(new Set([kinSideItemId(item)]));
  return (
    <KinOpenHereProvider value={inPanel}>
      <KinDocPage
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
                to: KIN_FILES_PATH,
                params: target,
                search: { doc: item.key, ...(section === null ? {} : { section }) },
              }).href,
            ),
            window.location.href,
          ).toString()
        }
        onOpenRecord={(record) =>
          void navigate({ to: KIN_RECORD_PATH, params: { ...target, record } })
        }
      />
    </KinOpenHereProvider>
  );
}
