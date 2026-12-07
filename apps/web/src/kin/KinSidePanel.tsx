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

import { AttachmentFilePreview } from "../components/files/AttachmentFilePreview";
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
import { KIN_PLACE_PATH, kinRecordPlace } from "./kinPlaces";
import { KinWorkItemSheet } from "./KinWorkItemSheet";
import {
  KIN_SIDE_EMPTY,
  kinSideActive,
  kinSideClose,
  kinSideIdOf,
  kinSideItemId,
  kinSideOpen,
  kinSideScope,
  kinSideShown,
  kinSideSurface,
  type KinSideItem,
  type KinSideState,
} from "./kinSidePanelState";
import { useKinChatOpensIn } from "./useKinChatOpensIn";
import {
  useKinWork,
  useKinWorkChanges,
  useKinWorkChoices,
  useKinWorkDirectory,
  type KinWorkTarget,
} from "./useKinWork";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The main view was opened over this chat, so closing it is one step back. */
    kinMainViewPushed?: boolean;
  }
}

let state: KinSideState = KIN_SIDE_EMPTY;
const listeners = new Set<() => void>();
const set = (next: KinSideState) => {
  state = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

type Here = { readonly environmentId: EnvironmentId; readonly orgId: string };

/** Opens the item beside this host's and company's chat as the front tab. */
export const openKinSide = (here: Here, item: KinSideItem) =>
  set(kinSideOpen(state, kinSideScope(here.environmentId, here.orgId), item));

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
      set({ ...state, active: id });
      if (main) address(id);
    },
    close: (ids: ReadonlySet<string>) => {
      const next = kinSideClose(state, ids);
      const pressed = document.activeElement;
      set(next);
      if (main && opened !== null && ids.has(opened)) return address(next.active);
      // Closing the last tab takes the panel, and the focus inside it, away: the composer gets it.
      if (next.items.length === 0 && pressed instanceof HTMLElement)
        requestAnimationFrame(() => focusAfterPageLine(pressed));
    },
    leave: () => address(null),
  };
}

/** Whether a window is wide enough to keep a record beside the chat. */
const useKinSideRoom = () => useMediaQuery("lg");

const useKinSideShown = (here: Here) =>
  kinSideShown(
    useSyncExternalStore(subscribe, () => state),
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
 * How a chat opens a record it names from its words: a task, money entry, doc or made file opens
 * in the main view in the chat's place where the person chose that, else beside the chat on a wide
 * window; otherwise a made file opens over the page and the rest go where they live. A modified
 * click keeps the browser's own.
 */
export function useKinChatOpen(here: Here) {
  const wide = useKinSideRoom();
  const room = useKinChatOpensIn(here) === "main" || wide;
  const side = useKinSide(here);
  const router = useRouter();
  return (
    to: Pick<Extract<KinMessageLinkTarget, { readonly _tag: "record" }>, "kind" | "key">,
    title: string,
    event: MouseEvent,
  ) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    const key = KinRecordKey.make(to.key);
    const place = kinRecordPlace({ kind: to.kind, key });
    const params = { environmentId: here.environmentId, orgId: here.orgId };
    const beside = place.to === KIN_PLACE_PATH.tasks || place.to === KIN_PLACE_PATH.money;
    if (room && beside) {
      event.preventDefault();
      side.open({ kind: "record", key, title });
      return;
    }
    if (to.kind !== "doc") return;
    event.preventDefault();
    void openKinDoc(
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

/** A tab's body: a made file in T3's previewer, or the panes the Tasks, Money and Docs places show. */
function KinSideBody(props: KinWorkTarget & { readonly item: KinSideItem }) {
  const { item } = props;
  const side = useKinSide(props);
  if (item.kind !== "file") return <KinSideWork {...props} item={item} />;
  return (
    <AttachmentFilePreview
      name={item.file.name}
      mimeType={item.file.mimeType}
      sizeBytes={item.file.sizeBytes}
      asset={{ environmentId: item.file.environmentId, attachmentId: item.file.attachmentId }}
      onClose={() => side.close(new Set([kinSideItemId(item)]))}
    />
  );
}

function KinSideWork(
  props: KinWorkTarget & { readonly item: Exclude<KinSideItem, { kind: "file" }> },
) {
  const { item } = props;
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const gt = useGT();
  const navigate = useNavigate();
  const router = useRouter();
  const ready = useKinWork(target)._tag === "ready";
  const directory = useKinWorkDirectory(target, ready);
  const choices = useKinWorkChoices(target, ready);
  const changes = useKinWorkChanges(target);
  const params = { environmentId: props.environmentId, orgId: props.orgId };
  const side = useKinSide(target);
  const docTab = (key: KinRecordKey) =>
    side.open({ kind: "doc", key, title: key, where: { doc: key } });
  // What a tab opens stays in the panel: a made file or a doc as a tab of its own.
  const inPanel = {
    file: (file: KinPreviewFile) => side.open(fileTab(file)),
    doc: docTab,
  };
  const go = {
    key: (key: KinRecordKey) => side.open({ kind: "record", key, title: key }),
    party: (key: KinRecordKey) =>
      void navigate({ ...kinRecordPlace({ kind: "client", key }), params }),
    project: (key: KinRecordKey) =>
      void navigate({ ...kinRecordPlace({ kind: "project", key }), params }),
    doc: (key: KinRecordKey) => void openKinDoc(target, key, () => docTab(key), inPanel.file),
  };
  const close = () => side.close(new Set([kinSideItemId(item)]));
  if (item.kind === "record")
    return (
      <KinOpenHereProvider value={inPanel}>
        <KinWorkItemSheet
          {...target}
          itemKey={KinRecordKey.make(item.key)}
          frame="pane"
          entryInPane
          directory={directory}
          changes={changes}
          choices={choices}
          onOpenKey={go.key}
          onOpenClient={go.party}
          onOpenProject={go.project}
          onOpenDoc={go.doc}
          onClose={close}
        />
      </KinOpenHereProvider>
    );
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
                to: KIN_PLACE_PATH.docs,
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
    </KinOpenHereProvider>
  );
}
