import { useAtomValue } from "@effect/atom-react";
import { KinOrgId, type EnvironmentId, type KinRecordKey } from "@t3tools/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useSyncExternalStore } from "react";

import { RightPanelTabs } from "../components/RightPanelTabs";
import { isElectron } from "../env";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { isTerminalFocused } from "../lib/terminalFocus";
import type { RightPanelSurface } from "../rightPanelStore";
import { primaryServerKeybindingsAtom } from "../state/server";
import { KinDocPage } from "./KinDocPage";
import { openKinDoc } from "./KinFilePreview";
import { KIN_PLACE_PATH, kinRecordPlace } from "./kinPlaces";
import { KinWorkItemSheet } from "./KinWorkItemSheet";
import {
  KIN_SIDE_EMPTY,
  kinSideClose,
  kinSideKeyOf,
  kinSideOpen,
  kinSideSurface,
  type KinSideItem,
  type KinSideState,
} from "./kinSidePanelState";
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

/** Opens the item beside the chat as the front tab; one already open comes to the front. */
export const openKinSide = (item: KinSideItem) => set(kinSideOpen(state, item));
const closeKinSide = (keys: ReadonlySet<string>) => set(kinSideClose(state, keys));

/** Whether a window is wide enough to keep a record beside the chat. */
export const useKinSideRoom = () => useMediaQuery("lg");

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
 * The panel beside a chat on a wide window, in T3's right-panel frame: what the chat opened stays
 * in tabs while the conversation stays put. A narrow window never shows it; links navigate there.
 */
export function KinSidePanel(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
}) {
  const shown = useSyncExternalStore(subscribe, () => state);
  const room = useKinSideRoom();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const active = shown.items.find((one) => one.key === shown.active) ?? null;
  if (!room || active === null) return null;
  const surfaces = shown.items.map(kinSideSurface);
  const keys = (list: readonly RightPanelSurface[]) => new Set(list.map(kinSideKeyOf));
  return (
    <RightPanelTabs
      mode="inline"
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
      onActivate={(surface) => set({ ...state, active: kinSideKeyOf(surface) as KinRecordKey })}
      onCloseSurface={(surface) => closeKinSide(keys([surface]))}
      onCloseSelectedSurfaces={(list) => closeKinSide(keys(list))}
      onCloseOtherSurfaces={(surface) =>
        closeKinSide(
          new Set(state.items.map((one) => one.key).filter((key) => key !== kinSideKeyOf(surface))),
        )
      }
      onCloseSurfacesToRight={(surface) => {
        const at = state.items.findIndex((one) => one.key === kinSideKeyOf(surface));
        closeKinSide(new Set(state.items.slice(at + 1).map((one) => one.key)));
      }}
      onCloseAllSurfaces={() => set(KIN_SIDE_EMPTY)}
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
        key={active.key}
        environmentId={props.environmentId}
        orgId={KinOrgId.make(props.orgId)}
        item={active}
      />
    </RightPanelTabs>
  );
}

/** A tab's body: the same panes the Tasks, Money and Docs places show beside their lists. */
function KinSideBody(props: KinWorkTarget & { readonly item: KinSideItem }) {
  const { item } = props;
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const navigate = useNavigate();
  const router = useRouter();
  const ready = useKinWork(target)._tag === "ready";
  const directory = useKinWorkDirectory(target, ready);
  const choices = useKinWorkChoices(target, ready);
  const changes = useKinWorkChanges(target);
  const params = { environmentId: props.environmentId, orgId: props.orgId };
  const go = {
    key: (key: KinRecordKey) => openKinSide({ kind: "record", key, title: key }),
    party: (key: KinRecordKey) =>
      void navigate({ ...kinRecordPlace({ kind: "client", key }), params }),
    project: (key: KinRecordKey) =>
      void navigate({ ...kinRecordPlace({ kind: "project", key }), params }),
    doc: (key: KinRecordKey) =>
      void openKinDoc(target, key, () => openKinSide({ kind: "doc", key, title: key })),
  };
  const close = () => closeKinSide(new Set([item.key]));
  if (item.kind === "record")
    return (
      <KinWorkItemSheet
        {...target}
        itemKey={item.key}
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
    );
  return (
    <KinDocPage
      {...target}
      where={{ doc: item.key }}
      directory={directory}
      placeTitle="Chat"
      inPane
      onGo={(where) =>
        where === null
          ? close()
          : void navigate({ to: KIN_PLACE_PATH.docs, params, search: { doc: where.doc } })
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
  );
}
