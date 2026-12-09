import { useAtomValue } from "@effect/atom-react";
import { KIN_DEVELOPER_COPY, kinBlocksTotal } from "@t3tools/client-runtime/kin/kinBlocks";
import {
  KIN_DEVELOPER_PANEL_COPY as PANEL,
  kinDeveloperAtoms,
  type KinDeveloperTarget,
} from "@t3tools/client-runtime/kin/kinDeveloper";
import type { KinRouteHost } from "@t3tools/client-runtime/kin/kinHost";
import {
  EnvironmentId,
  KinOrgId,
  type KinChatId,
  type KinMessageId,
  type KinWakeupId,
} from "@t3tools/contracts";
import { scheduleKinBounded } from "@t3tools/shared/kinBoundedTimer";
import { useParams } from "@tanstack/react-router";
import { AsyncResult, Atom } from "effect/reactivity";
import { MessageCircleQuestionIcon, ShieldAlertIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent } from "react";

import { Button } from "../components/ui/button";
import { Switch } from "../components/ui/switch";
import { cn } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { kinClient } from "./kinClient";
import { KinDeveloperSheet } from "./KinDeveloperPanel";
import {
  kinDeveloperCornerAtom,
  kinDeveloperDaysAtom,
  kinDeveloperEnvironmentAtom,
  kinDeveloperMarkerHiddenAtom,
  kinDeveloperOnAtom,
  kinDeveloperPanelAtom,
  kinNearestCorner,
  openKinDeveloperPanel,
  setKinDeveloperCorner,
  setKinDeveloperOn,
  type KinDeveloperCorner,
} from "./kinDeveloperState";
import { kinKeyListed } from "./kinNoCode";
import { KinSettingsRow, KinSettingsSection } from "./settings/KinSettingsLayout";
import { kinRouteHostAtom, useKinHost } from "./useKinHost";

const COPY = KIN_DEVELOPER_COPY;
// Clear of the header's controls above and the composer below.
const CORNER_CLASS: Readonly<Record<KinDeveloperCorner, string>> = {
  "top-right": "top-14 right-3",
  "top-left": "top-14 left-3",
  "bottom-right": "bottom-36 right-3",
  "bottom-left": "bottom-36 left-3",
};
const DRAG_START_PX = 6;
// The host signals no change for blocks, so a window left focused still reads the count now and then.
const KIN_DEVELOPER_MARKER_REFRESH_MS = 5 * 60_000;
const noPermission = Atom.make(false);

const usePermitted = (environmentId: EnvironmentId | null) =>
  useAtomValue(
    environmentId === null ? noPermission : kinClient.blocksTopRead.permissionAtom(environmentId),
  );

/** Settings › Avalon Flow's computer: the switch, for the owner and co-owners alone. */
export function KinDeveloperSetting(props: { readonly environmentId: EnvironmentId }) {
  const permitted = usePermitted(props.environmentId);
  const on = useAtomValue(kinDeveloperOnAtom);
  if (!permitted) return null;
  return (
    <KinSettingsSection title={COPY.title}>
      <KinSettingsRow
        title={COPY.setting}
        detail={COPY.settingDetail}
        wrap
        control={
          <Switch checked={on} onCheckedChange={setKinDeveloperOn} aria-label={COPY.setting} />
        }
      />
    </KinSettingsSection>
  );
}

/** The corner marker and its panel on every screen, while developer mode is on here. */
export function KinDeveloperHost() {
  const on = useAtomValue(kinDeveloperOnAtom);
  return on ? <DeveloperHost /> : null;
}

const noHost: Atom.Atom<KinRouteHost> = Atom.make<KinRouteHost>({ _tag: "none" });

/** The server picked in the panel, else the open chat's, else the usual one. */
function useDeveloperTarget(): KinDeveloperTarget | null {
  const chosen = useAtomValue(kinDeveloperEnvironmentAtom);
  const params = useParams({ strict: false });
  const usual = useKinHost();
  const routeEnvironment =
    params.environmentId === undefined ? null : EnvironmentId.make(params.environmentId);
  const environmentId =
    chosen ?? routeEnvironment ?? (usual._tag === "host" ? usual.environmentId : null);
  const host = useAtomValue(environmentId === null ? noHost : kinRouteHostAtom(environmentId));
  if (environmentId === null || host._tag !== "host" || host.probe._tag !== "ready") return null;
  const onRoute = routeEnvironment === environmentId;
  const orgId =
    onRoute && params.orgId !== undefined
      ? KinOrgId.make(params.orgId)
      : host.probe.orgs.me[0]?.orgId;
  if (orgId === undefined) return null;
  return {
    environmentId,
    orgId,
    connected: host.connected,
    chatId: onRoute && params.chatId !== undefined ? (params.chatId as KinChatId) : null,
  };
}

function DeveloperHost() {
  const target = useDeveloperTarget();
  const permitted = usePermitted(target?.environmentId ?? null);
  if (target === null || !permitted) return null;
  return <PermittedHost target={target} />;
}

function PermittedHost(props: { readonly target: KinDeveloperTarget }) {
  const { target } = props;
  const hidden = useAtomValue(kinDeveloperMarkerHiddenAtom);
  const panel = useAtomValue(kinDeveloperPanelAtom);
  const days = useAtomValue(kinDeveloperDaysAtom);
  const [generation, setGeneration] = useState(0);
  const markerAtom = kinClient.blocksTop({
    environmentId: target.environmentId,
    input: { orgId: target.orgId, days: 1 },
  });
  const reread = () => {
    appAtomRegistry.refresh(markerAtom);
    if (panel === null) return;
    for (const atom of kinDeveloperAtoms(kinClient, target, panel, days))
      appAtomRegistry.refresh(atom);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host pushes no change for blocks and most why reads, so coming back to the window reads them again.
  useEffect(() => {
    window.addEventListener("focus", reread);
    return () => window.removeEventListener("focus", reread);
  }, [reread]);
  return (
    <>
      {hidden ? null : <Marker atom={markerAtom} />}
      <KinDeveloperSheet
        panel={panel}
        target={target}
        permitted
        generation={generation}
        onRefresh={() => {
          reread();
          setGeneration((at) => at + 1);
        }}
      />
    </>
  );
}

function Marker(props: { readonly atom: ReturnType<typeof kinClient.blocksTop> }) {
  const corner = useAtomValue(kinDeveloperCornerAtom);
  const result = useAtomValue(props.atom);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const dropped = useRef(false);
  const [offset, setOffset] = useState<{ x: number; y: number } | null>(null);
  const count = AsyncResult.isSuccess(result) ? kinBlocksTotal(result.value.groups) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- no change signal exists for blocks; a slow timer, only while the tab is visible, keeps the count from going stale.
  useEffect(() => {
    let cancelTimer: (() => void) | null = null;
    const sync = () => {
      const visible = document.visibilityState === "visible";
      if (visible && cancelTimer === null)
        cancelTimer = scheduleKinBounded(
          { delayMs: KIN_DEVELOPER_MARKER_REFRESH_MS, maxRuns: 10_000 },
          () => {
            appAtomRegistry.refresh(props.atom);
            return true;
          },
        );
      if (!visible && cancelTimer !== null) {
        cancelTimer();
        cancelTimer = null;
      }
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      cancelTimer?.();
    };
  }, [props.atom]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    drag.current = { x: event.clientX, y: event.clientY, moved: false };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (start === null) return;
    const x = event.clientX - start.x;
    const y = event.clientY - start.y;
    if (!start.moved && Math.hypot(x, y) < DRAG_START_PX) return;
    if (!start.moved) event.currentTarget.setPointerCapture(event.pointerId);
    start.moved = true;
    setOffset({ x, y });
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    drag.current = null;
    setOffset(null);
    if (start === null || !start.moved) return;
    dropped.current = true;
    setKinDeveloperCorner(
      kinNearestCorner(event.clientX, event.clientY, {
        width: window.innerWidth,
        height: window.innerHeight,
      }),
    );
  };

  return (
    <div
      className={cn("fixed z-30 flex touch-none items-center gap-0.5", CORNER_CLASS[corner])}
      style={offset === null ? undefined : { translate: `${offset.x}px ${offset.y}px` }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        drag.current = null;
        setOffset(null);
      }}
      onClickCapture={(event) => {
        if (!dropped.current) return;
        dropped.current = false;
        event.stopPropagation();
      }}
    >
      <Button
        size="sm-pill"
        variant="glass"
        aria-label={count === null ? PANEL.open : COPY.marker(count)}
        title={count === null ? PANEL.open : COPY.marker(count)}
        onClick={() => openKinDeveloperPanel()}
      >
        <ShieldAlertIcon />
        <span className="tabular-nums">
          {count === null ? (AsyncResult.isFailure(result) ? "!" : "…") : count}
        </span>
      </Button>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={COPY.hide}
        title={COPY.hide}
        onClick={() => appAtomRegistry.set(kinDeveloperMarkerHiddenAtom, true)}
      >
        <XIcon />
      </Button>
    </div>
  );
}

/** Which commands Keybindings lists here: the developer shortcut only for the owner and co-owners. */
export function useKinKeyListed(): (command: string) => boolean {
  const host = useKinHost();
  const developer = usePermitted(host._tag === "host" ? host.environmentId : null);
  return (command) => kinKeyListed(command, developer);
}

/** Whether this chat's rows draw developer hints: developer mode on and the owner level here. */
export function useKinDeveloperHints(environmentId: EnvironmentId): boolean {
  const on = useAtomValue(kinDeveloperOnAtom);
  return usePermitted(on ? environmentId : null);
}

/**
 * Beside one reply or one unanswered message, for a developer: opens the panel on it. Reads
 * nothing until pressed.
 */
export function KinDeveloperRowHint(props: {
  readonly environmentId: EnvironmentId;
  readonly chatId: KinChatId;
  readonly wakeupId: KinWakeupId | null;
  readonly messageId: KinMessageId | null;
}) {
  const label = props.wakeupId === null ? PANEL.messageHint : PANEL.turnHint;
  const Icon = props.wakeupId === null ? MessageCircleQuestionIcon : ShieldAlertIcon;
  return (
    <Button
      size="icon-xs"
      variant="ghost-muted"
      aria-label={label}
      title={label}
      onClick={() =>
        openKinDeveloperPanel({
          focus: {
            environmentId: props.environmentId,
            chatId: props.chatId,
            wakeupId: props.wakeupId,
            messageId: props.wakeupId === null ? props.messageId : null,
          },
        })
      }
    >
      <Icon />
    </Button>
  );
}
