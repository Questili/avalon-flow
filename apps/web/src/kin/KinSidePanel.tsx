import { useAtomValue } from "@effect/atom-react";
import {
  KinOrgId,
  KinRecordKey,
  type EnvironmentId,
  type KinMessageLinkTarget,
} from "@t3tools/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";
import { useSyncExternalStore, type MouseEvent, type ReactNode } from "react";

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
import { hasDesktopWindowChrome } from "./kinDesktopWindow";
import { focusAfterPageLine } from "./KinPageLine";
import { KIN_PLACE_PATH, kinRecordPlace } from "./kinPlaces";
import { KinWorkItemSheet } from "./KinWorkItemSheet";
import {
  KIN_SIDE_EMPTY,
  kinSideActive,
  kinSideClose,
  kinSideIdOf,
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
const closeKinSide = (ids: ReadonlySet<string>) => {
  const next = kinSideClose(state, ids);
  const pressed = document.activeElement;
  set(next);
  // Closing the last tab takes the panel, and the focus inside it, away: the composer gets it.
  if (next.items.length === 0 && pressed instanceof HTMLElement)
    requestAnimationFrame(() => focusAfterPageLine(pressed));
};

/** Whether a window is wide enough to keep a record beside the chat. */
const useKinSideRoom = () => useMediaQuery("lg");

const useKinSideShown = (here: Here) =>
  kinSideShown(
    useSyncExternalStore(subscribe, () => state),
    kinSideScope(here.environmentId, here.orgId),
  );

/**
 * A chat and what it opened. In the main view that covers the chat, which stays mounted and laid
 * out underneath (inert), so Back finds its scroll position and draft as the person left them.
 */
export function KinChatWithPanel(props: Here & { readonly children: ReactNode }) {
  const shown = useKinSideShown(props);
  const covered = useKinChatOpensIn(props) === "main" && kinSideActive(shown) !== null;
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      <div className="contents" inert={covered}>
        {props.children}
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
      openKinSide(here, { kind: "record", key, title });
      return;
    }
    if (to.kind !== "doc") return;
    event.preventDefault();
    void openKinDoc(
      here,
      key,
      room
        ? () => openKinSide(here, { kind: "doc", key, title, where: { doc: key } })
        : () => void router.navigate({ to: place.to, params, search: place.search }),
      room ? (file) => openKinSide(here, fileTab(file)) : undefined,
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
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const active = kinSideActive(shown);
  if (active === null || (!room && !main)) return null;
  const surfaces = shown.items.map(kinSideSurface);
  const ids = (list: readonly RightPanelSurface[]) => new Set(list.map(kinSideIdOf));
  const closeAll = () => closeKinSide(new Set(surfaces.map(kinSideIdOf)));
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
      onActivate={(surface) => set({ ...state, active: kinSideIdOf(surface) })}
      onCloseSurface={(surface) => closeKinSide(ids([surface]))}
      onCloseSelectedSurfaces={(list) => closeKinSide(ids(list))}
      onCloseOtherSurfaces={(surface) =>
        closeKinSide(ids(surfaces.filter((one) => one.id !== surface.id)))
      }
      onCloseSurfacesToRight={(surface) => {
        const at = surfaces.findIndex((one) => one.id === surface.id);
        closeKinSide(ids(surfaces.slice(at + 1)));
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
          onClick={closeAll}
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
  if (item.kind !== "file") return <KinSideWork {...props} item={item} />;
  return (
    <AttachmentFilePreview
      name={item.file.name}
      mimeType={item.file.mimeType}
      sizeBytes={item.file.sizeBytes}
      asset={{ environmentId: item.file.environmentId, attachmentId: item.file.attachmentId }}
      onClose={() => closeKinSide(new Set([kinSideIdOf(kinSideSurface(item))]))}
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
  const docTab = (key: KinRecordKey) =>
    openKinSide(target, { kind: "doc", key, title: key, where: { doc: key } });
  // What a tab opens stays in the panel: a made file or a doc as a tab of its own.
  const inPanel = {
    file: (file: KinPreviewFile) => openKinSide(target, fileTab(file)),
    doc: docTab,
  };
  const go = {
    key: (key: KinRecordKey) => openKinSide(target, { kind: "record", key, title: key }),
    party: (key: KinRecordKey) =>
      void navigate({ ...kinRecordPlace({ kind: "client", key }), params }),
    project: (key: KinRecordKey) =>
      void navigate({ ...kinRecordPlace({ kind: "project", key }), params }),
    doc: (key: KinRecordKey) => void openKinDoc(target, key, () => docTab(key), inPanel.file),
  };
  const close = () => closeKinSide(new Set([kinSideIdOf(kinSideSurface(item))]));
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
              openKinSide(target, {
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
