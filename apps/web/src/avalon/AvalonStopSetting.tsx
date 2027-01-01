import {
  AVALON_STOP,
  AVALON_STOP_REASON_MAX,
  AVALON_STOP_RETRY,
  avalonStillRunningLine,
} from "@t3tools/client-runtime/avalon/avalonStop";
import { useGT, useLocale, useMessages } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import { useId, useState } from "react";

import { useSearchableSetting } from "../components/settings/settingsSearch";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import {
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsRow,
  AvalonSettingsSection,
} from "./settings/AvalonSettingsLayout";
import { useAvalonFormDiscard } from "./AvalonFormDiscard";
import { avalonHostKeptTarget, useAvalonHost } from "./useAvalonHost";
import { useAvalonStop } from "./useAvalonStop";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** The company stop switch, first on Agents, for an owner or co-owner; nothing where there is no Avalon. */
export function AvalonStopSetting() {
  const target = avalonHostKeptTarget(useAvalonHost());
  return target === null ? null : <StopSection {...target} />;
}

function StopSection(props: AvalonWorkTarget) {
  const searchableSetting = useSearchableSetting();
  const { row, canAct, refresh, stop, retry, resume } = useAvalonStop(props);
  const locale = useLocale();
  const gt = useGT();
  const messages = useMessages();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const reasonId = useId();
  const discard = useAvalonFormDiscard(asking && reason.trim() !== "", () => setAsking(false));
  // A teammate is told in the chat instead; the host refuses them anyway.
  if (!canAct) return null;
  const ready = row._tag === "running" || row._tag === "stopped" ? row : null;
  const action = ready?.action ?? null;
  const lines = ready?.lines.slice(ready._tag === "running" ? 0 : 1) ?? [];
  // A pause that left work running must not read as all stopped.
  const left = row._tag === "stopped" ? row.stillRunning : null;
  const again = row._tag === "stopped" ? row.retry : null;
  return (
    <AvalonSettingsSection
      searchId={searchableSetting("avalon-stop").id}
      problem={ready?.problem ?? null}
    >
      {row._tag === "loading" ? (
        <AvalonSettingsLoading rows={1} />
      ) : row._tag === "failed" ? (
        row.retry === null ? (
          <AvalonSettingsRow title={row.detail} wrap />
        ) : (
          <AvalonSettingsLoadFailed onRetry={refresh}>{row.detail}</AvalonSettingsLoadFailed>
        )
      ) : (
        <>
          {left === null ? null : (
            <AvalonSettingsRow
              leading={<TriangleAlertIcon aria-hidden className="size-4 text-warning-foreground" />}
              title={<span role="status">{avalonStillRunningLine(left, locale, messages)}</span>}
              wrap
              control={
                again === null ? null : (
                  <Button
                    size="sm"
                    variant="destructive-outline"
                    disabled={again.busy}
                    onClick={() => void retry()}
                  >
                    {messages(again.trying ? AVALON_STOP_RETRY.busy : AVALON_STOP_RETRY.label)}
                  </Button>
                )
              }
            />
          )}
          <AvalonSettingsRow
            title={
              left !== null
                ? gt`Agents are paused`
                : row._tag === "running"
                  ? AVALON_STOP.title
                  : row.lines[0]
            }
            wrap
            detail={
              lines.length === 0 && row.reason === null ? undefined : (
                <>
                  {lines.map((line) => (
                    <span key={line}>{line} </span>
                  ))}
                  {row.reason === null ? null : <span>{row.reason}</span>}
                </>
              )
            }
            control={
              action === null ? null : (
                <Button
                  size="sm"
                  variant={action.kind === "stop" ? "destructive-outline" : "outline"}
                  disabled={action.busy}
                  onClick={() => {
                    if (action.kind === "resume") return void resume();
                    setReason("");
                    setAsking(true);
                  }}
                >
                  {action.label}
                </Button>
              )
            }
          />
        </>
      )}
      <AlertDialog
        open={asking}
        onOpenChange={(open) => (open ? setAsking(true) : discard.close())}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{AVALON_STOP.ask.title}</AlertDialogTitle>
            <AlertDialogDescription>{AVALON_STOP.ask.detail}</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex flex-col gap-1.5 px-6">
            <Label htmlFor={reasonId}>{AVALON_STOP.ask.reasonLabel}</Label>
            <Input
              id={reasonId}
              value={reason}
              maxLength={AVALON_STOP_REASON_MAX}
              autoComplete="off"
              onChange={(event) => setReason(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">{AVALON_STOP.ask.reasonHint}</p>
          </div>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {AVALON_STOP.ask.cancel}
            </AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                setAsking(false);
                void stop(reason);
              }}
            >
              {AVALON_STOP.ask.confirm}
            </Button>
          </AlertDialogFooter>
          {discard.ask}
        </AlertDialogPopup>
      </AlertDialog>
    </AvalonSettingsSection>
  );
}
