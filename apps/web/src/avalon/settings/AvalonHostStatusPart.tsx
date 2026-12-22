import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_HOST_STATUS_COPY as COPY,
  avalonHostStatusControlLabel,
  avalonComputerNotices,
  avalonHostStatusFailure,
  avalonHostStatusView,
  avalonRestartHandledLine,
  type AvalonHostStatusAbilities,
  type AvalonHostStatusControl,
  type AvalonHostStatusRowView,
} from "@t3tools/client-runtime/avalon/avalonHostStatus";
import { avalonHostFailed } from "@t3tools/client-runtime/avalon/avalonHostCare";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, AvalonOrgId, AvalonComputerNotice } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import { RefreshCwIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import { useAtomCommand } from "../../state/use-atom-command";
import { avalonClient, refreshAvalonHost } from "../avalonClient";
import { openAvalonSettings } from "../avalonSettingsAddress";
import { avalonRouteHostAtom } from "../useAvalonHost";
import { useNowMinuteMs } from "../useAvalonClock";
import {
  AvalonSettingsEmpty,
  AvalonSettingsFold,
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsRow,
  AvalonSettingsSection,
  AvalonSettingsStatus,
} from "./AvalonSettingsLayout";

/** One of the page's own taps, shared so the Status row and its section run the same one. */
export interface AvalonHostPageTap {
  readonly busy: boolean;
  readonly busyLabel: string;
  readonly line: string | null;
  readonly failed: boolean;
  readonly go: () => void;
}

type PageControl = Extract<AvalonHostStatusControl, "free_space" | "back_up" | "retry">;
type Done = { readonly line: string; readonly failed: boolean } | null;

/**
 * Settings › Avalon Flow's computer › Status: one row per area, attention first, from
 * `avalon.host.statusList`. `can` and `taps` are null until the page's own host read lands.
 */
export function AvalonHostStatusPart(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly notices?: ReadonlyArray<AvalonComputerNotice>;
  readonly can: AvalonHostStatusAbilities | null;
  readonly taps: Readonly<Record<PageControl, AvalonHostPageTap>> | null;
}) {
  const { environmentId, orgId } = props;
  const gt = useGT();
  const m = useMessages();
  const router = useRouter();
  const result = useAtomValue(avalonClient.hostStatusList({ environmentId, input: { orgId } }));
  const host = useAtomValue(avalonRouteHostAtom(environmentId));
  const connected = host._tag === "host" && host.connected;
  const now = useNowMinuteMs();
  const canMark = useAtomValue(avalonClient.hostRestartHandled.permissionAtom(environmentId));
  const handled = useAtomCommand(avalonClient.hostRestartHandled, { reportFailure: false });
  const [marking, setMarking] = useState(false);
  const [done, setDone] = useState<Done>(null);
  const [noticesOpen, setNoticesOpen] = useState(false);
  const refresh = () => refreshAvalonHost(environmentId, orgId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host pushes no change for most areas, so coming back to the window reads them again.
  useEffect(() => {
    const reread = () => refreshAvalonHost(environmentId, orgId);
    window.addEventListener("focus", reread);
    return () => window.removeEventListener("focus", reread);
  }, [environmentId, orgId]);

  const markHandled = async (episode: string) => {
    if (marking) return;
    setMarking(true);
    setDone(null);
    const answer = await handled({ environmentId, input: { orgId, episode } });
    setMarking(false);
    refresh();
    setDone(
      AsyncResult.isSuccess(answer)
        ? { line: avalonRestartHandledLine(answer.value, m), failed: false }
        : {
            line: avalonHostFailed(
              AsyncResult.isFailure(answer) ? squashAtomCommandFailure(answer) : null,
            ),
            failed: true,
          },
    );
  };

  const control = (row: AvalonHostStatusRowView) => {
    switch (row.control) {
      case null:
        return null;
      case "open_connections":
        return (
          <Button
            size="xs"
            variant="outline"
            onClick={() => openAvalonSettings(router.history, "connections")}
          >
            {avalonHostStatusControlLabel(row.control, m)}
          </Button>
        );
      case "mark_handled": {
        const episode = row.episode;
        return !canMark || episode === null ? null : (
          <Button
            size="xs"
            variant="outline"
            disabled={marking}
            onClick={() => void markHandled(episode)}
          >
            {marking ? m(COPY.marking) : m(COPY.markHandled)}
          </Button>
        );
      }
      default: {
        const tap = props.taps?.[row.control];
        return tap === undefined ? null : (
          <Button size="xs" variant="outline" disabled={tap.busy} onClick={tap.go}>
            {tap.busy ? tap.busyLabel : avalonHostStatusControlLabel(row.control, m)}
          </Button>
        );
      }
    }
  };
  const lineFor = (row: AvalonHostStatusRowView): Done => {
    if (row.control === null || row.control === "open_connections") return null;
    if (row.control === "mark_handled") return null;
    const tap = props.taps?.[row.control];
    return tap?.line == null ? null : { line: tap.line, failed: tap.failed };
  };

  const rows = Option.getOrNull(AsyncResult.value(result));
  const body = (() => {
    if (rows === null) {
      if (!AsyncResult.isFailure(result)) return <AvalonSettingsLoading rows={2} />;
      const failure = avalonHostStatusFailure(squashAtomCommandFailure(result), m);
      return failure.retry ? (
        <AvalonSettingsLoadFailed onRetry={refresh}>{failure.text}</AvalonSettingsLoadFailed>
      ) : (
        <AvalonSettingsEmpty>{failure.text}</AvalonSettingsEmpty>
      );
    }
    const view = avalonHostStatusView(rows, now, props.can, m);
    if (view.allFine !== null)
      return (
        <div role="status" className="flex flex-col gap-0.5 px-4 py-3">
          <p className="text-sm text-foreground">{view.allFine}</p>
          {view.lastRestart === null ? null : (
            <p className="text-pretty text-xs text-muted-foreground">{view.lastRestart}</p>
          )}
        </div>
      );
    if (view.rows.length === 0) return <AvalonSettingsEmpty>{m(COPY.empty)}</AvalonSettingsEmpty>;
    return (
      <ul aria-label={m(COPY.title)} className="flex flex-col divide-y divide-border/50">
        {view.rows.map((row) =>
          row.state === "ok" ? (
            <li key={row.area} aria-label={row.accessibilityLabel}>
              <AvalonSettingsRow
                title={row.title}
                detail={row.sentence}
                status={
                  <span className="inline-flex items-baseline gap-1.5 tabular-nums">
                    <AvalonSettingsStatus tone="quiet">{row.stateLabel}</AvalonSettingsStatus>
                    <span className="text-xs text-muted-foreground">{`· ${row.when}`}</span>
                  </span>
                }
                wrap
              />
            </li>
          ) : (
            <AttentionRow key={row.area} row={row} control={control(row)} done={lineFor(row)} />
          ),
        )}
      </ul>
    );
  })();

  const notices = avalonComputerNotices(props.notices ?? [], rows, now, props.can, m);
  return (
    <>
      <AvalonSettingsSection
        title={m(COPY.title)}
        problem={done?.failed ? done.line : null}
        said={done !== null && !done.failed ? done.line : null}
        action={
          <Button size="xs" variant="ghost" onClick={refresh} aria-label={m(COPY.refresh)}>
            <RefreshCwIcon />
            {m(COPY.refresh)}
          </Button>
        }
      >
        {connected || rows === null ? null : (
          <p role="status" className="px-4 pt-3 text-xs text-muted-foreground">
            {m(COPY.reconnecting)}
          </p>
        )}
        {body}
      </AvalonSettingsSection>
      {notices.length === 0 ? null : (
        <AvalonSettingsFold
          title={m(COPY.notices)}
          count={notices.length}
          open={noticesOpen}
          onOpenChange={setNoticesOpen}
          hideLabel={gt`Hide`}
        >
          <div className="divide-y divide-border/50">
            {notices.map((notice) => (
              <details key={notice.id} className="px-4">
                <summary className="py-3 text-sm font-medium">
                  {notice.title}
                  <span className="ms-2 text-xs font-normal text-muted-foreground">
                    {notice.when}
                  </span>
                </summary>
                <div className="flex flex-col items-start gap-2 pb-4">
                  <p className="whitespace-pre-wrap text-sm wrap-anywhere">{notice.body}</p>
                  <p className="text-sm font-medium">{notice.status}</p>
                  {notice.action === null ? null : (
                    <p className="text-sm text-muted-foreground">{notice.action}</p>
                  )}
                  {notice.openAgents ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openAvalonSettings(router.history, "agents")}
                    >
                      {m(COPY.openAgents)}
                    </Button>
                  ) : notice.active === undefined ? null : (
                    control(notice.active)
                  )}
                </div>
              </details>
            ))}
          </div>
        </AvalonSettingsFold>
      )}
    </>
  );
}

function AttentionRow(props: {
  readonly row: AvalonHostStatusRowView;
  readonly control: React.ReactNode;
  readonly done: Done;
}) {
  const { row } = props;
  const m = useMessages();
  return (
    <li aria-label={row.accessibilityLabel} className="flex flex-col gap-1.5 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium text-foreground">{row.title}</span>
        <div className="flex shrink-0 items-center gap-1.5">
          <AvalonSettingsStatus tone={row.state === "failing" ? "error" : "attention"}>
            {row.stateLabel}
          </AvalonSettingsStatus>
          <span className="text-xs text-muted-foreground tabular-nums">{row.when}</span>
        </div>
      </div>
      <p className="text-pretty text-base leading-snug text-foreground">{row.sentence}</p>
      {row.action === null ? null : (
        <p className="text-pretty text-xs text-muted-foreground">{row.action}</p>
      )}
      {row.control === "mark_handled" && props.control !== null ? (
        <p className="text-pretty text-xs text-muted-foreground">{m(COPY.markHandledHint)}</p>
      ) : null}
      {props.control === null ? null : <div className="pt-1">{props.control}</div>}
      {props.done === null ? null : <DoneLine done={props.done} />}
    </li>
  );
}

function DoneLine(props: { readonly done: NonNullable<Done> }) {
  return (
    <p
      role={props.done.failed ? "alert" : "status"}
      className={
        props.done.failed
          ? "text-xs font-medium text-destructive-foreground"
          : "text-xs text-muted-foreground"
      }
    >
      {props.done.line}
    </p>
  );
}
