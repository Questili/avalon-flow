import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_HOST_COPY,
  avalonBackUpLine,
  avalonDailyLimitElsewhere,
  avalonFreeSpaceLine,
  avalonHostFailed,
  avalonHostTroubleCardView,
  avalonHostWhen,
  avalonRetryLine,
  type AvalonTroubleActionView,
} from "@t3tools/client-runtime/avalon/avalonHostCare";
import { avalonHostTroubleReceipt } from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonOrgId, AvalonWidget } from "@t3tools/contracts/avalonChat";
import type { AvalonTroubleAction } from "@t3tools/contracts/avalonHostCare";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigate, useRouter } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT } from "gt-react";
import { memo, useState } from "react";

import { Button } from "../components/ui/button";
import { isChatOnlySession } from "./avalonChatOnlySession";
import { namedClipboardTarget, useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { useAtomCommand } from "../state/use-atom-command";
import { CardFrame } from "./AvalonCards";
import { AvalonReceiptLine } from "./AvalonReceiptLine";
import { avalonClient, refreshAvalonHost } from "./avalonClient";
import { withAvalonAgentPage } from "./avalonPlaces";
import {
  avalonSettingsSectionIn,
  openAvalonAiAccounts,
  openAvalonSettings,
} from "./avalonSettingsAddress";
import { useNowMinuteMs } from "./useAvalonClock";

export type AvalonHostTapDone = { readonly line: string; readonly failed: boolean } | null;
type Done = AvalonHostTapDone;

/** The one tap a trouble's card leads with; any other waits in its fold. Null when it has none. */
const avalonTroubleMainAction = (
  actions: ReadonlyArray<AvalonTroubleActionView>,
): AvalonTroubleActionView | null =>
  actions.find((action) => action.action !== "copy_details") ?? null;

/**
 * One cause's notice in the owner's chat: what Avalon is doing, the count, and the tap that fixes
 * it, with any other in the fold. Every tap is a fixed operation or a place to open.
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
  const gt = useGT();
  const router = useRouter();
  const navigate = useNavigate();
  const canAct = useAtomValue(avalonClient.hostFreeSpace.permissionAtom(environmentId));
  const canSetLimit = useAtomValue(avalonClient.budgetSet.permissionAtom(environmentId));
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
        return openAvalonAiAccounts(router.history, view.instanceId ?? undefined);
      case "open_agent":
        if (view.agentId === null) return;
        // Within Settings the agent opens in its own section; over a chat, as the chat's sheet.
        if (avalonSettingsSectionIn(router.history.location.search) !== null)
          return openAvalonSettings(router.history, "agents", { open: view.agentId });
        return void navigate({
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
  // The Daily limit opens for whoever may change it, which can be someone who can't do the rest.
  const shown = ({ action }: AvalonTroubleActionView) =>
    action === "open_daily_limit" ? canSetLimit : canAct && (action !== "sign_in" || !chatOnly);
  const actions = view.actions.filter(shown);
  const elsewhere =
    (chatOnly ? view.signInElsewhere : null) ??
    (canSetLimit ? null : avalonDailyLimitElsewhere(view, false));
  const busyLabel: Partial<Record<AvalonTroubleAction, string>> = {
    free_space: AVALON_HOST_COPY.freeing,
    retry: AVALON_HOST_COPY.retrying,
    back_up: AVALON_HOST_COPY.backingUp,
  };
  const main = avalonTroubleMainAction(actions);
  const others = actions.filter((action) => action !== main);
  const button = (action: AvalonTroubleActionView) => (
    <Button
      key={action.action}
      size={action === main ? "sm" : "xs"}
      variant={action === main ? "default" : "outline"}
      disabled={busy !== null}
      onClick={() => tap(action.action)}
    >
      {busy === action.action
        ? (busyLabel[action.action] ?? action.label)
        : action.action === "copy_details" && isCopied
          ? AVALON_HOST_COPY.copied
          : action.label}
    </Button>
  );

  const body = (
    <CardFrame eyebrow={view.title} label={view.accessibilityLabel}>
      <p className={view.closed ? "text-muted-foreground" : "text-foreground"}>{view.what}</p>
      {view.line === null ? null : (
        <p className={view.closed ? "font-medium text-foreground" : "text-muted-foreground"}>
          {view.line}
        </p>
      )}
      {elsewhere === null ? null : <p className="text-foreground">{elsewhere}</p>}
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
      {main === null ? null : <div>{button(main)}</div>}
      {view.detail === null && others.length === 0 ? null : (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer select-none">
            {others.some((action) => action.action !== "copy_details")
              ? gt`More ways to fix it`
              : AVALON_HOST_COPY.details}
          </summary>
          <div className="mt-2 flex flex-col gap-2">
            {view.detail === null ? null : <p className="break-words font-mono">{view.detail}</p>}
            {others.length === 0 ? null : (
              <div className="flex flex-wrap gap-2">{others.map(button)}</div>
            )}
          </div>
        </details>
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
