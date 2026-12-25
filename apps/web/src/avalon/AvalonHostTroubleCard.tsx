import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_HOST_COPY,
  avalonBackUpLine,
  avalonFreeSpaceLine,
  avalonHostFailed,
  avalonHostTroubleCardView,
  avalonHostWhen,
  avalonRetryLine,
  type AvalonTroubleActionView,
} from "@t3tools/client-runtime/avalon/avalonHostCare";
import { avalonHostTroubleReceipt } from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  ProviderInstanceId,
  type EnvironmentId,
  type AvalonOrgId,
  type AvalonTroubleAction,
  type AvalonWidget,
} from "@t3tools/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { memo, useState } from "react";

import { Button } from "../components/ui/button";
import { isChatOnlySession } from "./avalonChatOnlySession";
import { namedClipboardTarget, useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { useAtomCommand } from "../state/use-atom-command";
import { CardFrame } from "./AvalonCards";
import { AvalonReceiptLine } from "./AvalonReceiptLine";
import { avalonClient, refreshAvalonHost } from "./avalonClient";
import { withAvalonAgentPage } from "./avalonPlaces";
import { openAvalonSettings } from "./avalonSettingsAddress";
import { useNowMinuteMs } from "./useAvalonClock";

export type AvalonHostTapDone = { readonly line: string; readonly failed: boolean } | null;
type Done = AvalonHostTapDone;

/**
 * One cause's notice in the owner's chat: what Avalon is doing, the count, and the taps that fix it.
 * The message above says what is wrong. Every tap is a fixed operation or a place to open.
 */
export const AvalonHostTroubleCard = memo(function AvalonHostTroubleCard(props: {
  readonly widget: Pick<AvalonWidget, "type" | "state" | "orgId">;
  readonly environmentId: EnvironmentId;
  /** Settings keeps a tap's result line itself: the card goes away when its trouble closes. */
  readonly onDone?: (done: AvalonHostTapDone) => void;
}) {
  const { widget, environmentId, onDone } = props;
  const now = useNowMinuteMs();
  const view = avalonHostTroubleCardView(widget, avalonHostWhen(now));
  const router = useRouter();
  const navigate = useNavigate();
  const canAct = useAtomValue(avalonClient.hostFreeSpace.permissionAtom(environmentId));
  const freeSpace = useAtomCommand(avalonClient.hostFreeSpace, { reportFailure: false });
  const backUp = useAtomCommand(avalonClient.hostBackUpNow, { reportFailure: false });
  const retry = useAtomCommand(avalonClient.hostRetry, { reportFailure: false });
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: namedClipboardTarget(AVALON_HOST_COPY.details),
  });
  const [busy, setBusy] = useState<AvalonTroubleAction | null>(null);
  const [done, setDone] = useState<Done>(null);
  if (view === null) return null;

  const orgId: AvalonOrgId = widget.orgId;
  const query = { environmentId, input: { orgId } };
  const run = async <A,>(
    action: AvalonTroubleAction,
    command: () => Promise<AsyncResult.AsyncResult<A, unknown>>,
    line: (value: A) => string,
  ) => {
    if (busy !== null) return;
    setBusy(action);
    setDone(null);
    onDone?.(null);
    const result = await command();
    setBusy(null);
    refreshAvalonHost(environmentId, orgId);
    const next = AsyncResult.isSuccess(result)
      ? { line: line(result.value), failed: false }
      : {
          line: avalonHostFailed(
            AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null,
          ),
          failed: true,
        };
    if (onDone === undefined) setDone(next);
    else onDone(next);
  };
  const tap = (action: AvalonTroubleAction) => {
    switch (action) {
      case "free_space":
        return void run(action, () => freeSpace(query), avalonFreeSpaceLine);
      case "retry":
        return void run(action, () => retry(query), avalonRetryLine);
      case "back_up":
        return void run(action, () => backUp(query), avalonBackUpLine);
      case "sign_in":
        return void navigate({
          to: "/settings/providers",
          search: {
            environmentId,
            ...(view.instanceId === null
              ? {}
              : { instanceId: ProviderInstanceId.make(view.instanceId) }),
          },
        });
      case "open_agent":
        return view.agentId === null
          ? undefined
          : void navigate({
              to: ".",
              search: (prev) => withAvalonAgentPage(prev, view.agentId!),
            });
      case "open_daily_limit":
        return openAvalonSettings(router.history, "company", { at: "avalon-daily-limit" });
      case "open_connection":
        // Connections opens at the named one, or on its list when it is gone.
        return openAvalonSettings(router.history, "connections", {
          open: view.connectionId ?? undefined,
        });
      case "copy_details":
        return view.detail === null ? undefined : copyToClipboard(view.detail, undefined);
    }
  };
  // Signing in an AI account is the app's own settings, on a session that can open them;
  // elsewhere the card says where it is done instead.
  const chatOnly = isChatOnlySession();
  const shown = (action: AvalonTroubleActionView) => action.action !== "sign_in" || !chatOnly;
  const actions = canAct ? view.actions.filter(shown) : [];
  const elsewhere = chatOnly ? view.signInElsewhere : null;
  const busyLabel: Partial<Record<AvalonTroubleAction, string>> = {
    free_space: AVALON_HOST_COPY.freeing,
    retry: AVALON_HOST_COPY.retrying,
    back_up: AVALON_HOST_COPY.backingUp,
  };

  const body = (
    <CardFrame eyebrow={view.title} label={view.accessibilityLabel}>
      <p className={view.closed ? "text-muted-foreground" : "text-foreground"}>{view.what}</p>
      {view.line === null ? null : (
        <p className={view.closed ? "font-medium text-foreground" : "text-muted-foreground"}>
          {view.line}
        </p>
      )}
      {elsewhere === null ? null : <p className="text-foreground">{elsewhere}</p>}
      {view.detail === null ? null : (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer select-none">{AVALON_HOST_COPY.details}</summary>
          <p className="mt-1 break-words font-mono">{view.detail}</p>
        </details>
      )}
      {/* Once the trouble closes, the card's own line says how it ended. */}
      {done === null || view.closed ? null : (
        <p
          role={done.failed ? "alert" : "status"}
          className={
            done.failed
              ? "text-xs font-medium text-destructive-foreground"
              : "text-xs text-muted-foreground"
          }
        >
          {done.line}
        </p>
      )}
      {actions.length === 0 ? null : (
        <div className="flex flex-wrap gap-2">
          {actions.map((action, index) => (
            <Button
              key={action.action}
              size="sm"
              variant={index === 0 ? "default" : "outline"}
              disabled={busy !== null}
              onClick={() => tap(action.action)}
            >
              {busy === action.action
                ? (busyLabel[action.action] ?? action.label)
                : action.action === "copy_details" && isCopied
                  ? AVALON_HOST_COPY.copied
                  : action.label}
            </Button>
          ))}
        </div>
      )}
    </CardFrame>
  );
  // Settings drops a trouble once fixed; in a chat it folds to its line, how it ended inside.
  const receipt = onDone === undefined ? avalonHostTroubleReceipt(view) : null;
  return receipt === null ? (
    body
  ) : (
    <AvalonReceiptLine {...receipt} accessibilityLabel={view.accessibilityLabel}>
      {body}
    </AvalonReceiptLine>
  );
});
