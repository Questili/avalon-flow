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
} from "@t3tools/client-runtime/avalon/avalonHostCare";
import { AVALON_HELP_COPY } from "@t3tools/client-runtime/avalon/avalonHelp";
import { avalonHostTroubleReceipt } from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { AvalonWidget } from "@t3tools/contracts/avalonChat";
import type { AvalonTroubleAction } from "@t3tools/contracts/avalonHostCare";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigation } from "@react-navigation/native";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react-native";
import { memo, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { useNowMinuteMs } from "../../../lib/clock";
import { tryCopyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { useEnvironmentScope } from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";
import { AvalonReceiptLine } from "../components/AvalonReceiptLine";
import { avalonClient, refreshAvalonHost } from "../state/avalonClient";

const ON_PHONE: ReadonlySet<AvalonTroubleAction> = new Set([
  "free_space",
  "retry",
  "back_up",
  "open_agent",
  "open_connection",
  "sign_in",
]);

/** One cause's notice in the owner's chat, on the phone: the same words and taps as on web. */
export type AvalonHostTapDone = { readonly line: string; readonly failed: boolean } | null;

export const AvalonHostTroubleCard = memo(function AvalonHostTroubleCard(props: {
  readonly widget: Pick<AvalonWidget, "type" | "state" | "orgId">;
  readonly environmentId: EnvironmentId;
  /** Settings keeps a tap's result line itself: the card goes away when its trouble closes. */
  readonly onDone?: (done: AvalonHostTapDone) => void;
}) {
  const { widget, environmentId, onDone } = props;
  const m = useMessages();
  const now = useNowMinuteMs();
  const view = avalonHostTroubleCardView(widget, avalonHostWhen(now));
  const navigation = useNavigation();
  const canAct = useAtomValue(avalonClient.hostFreeSpace.permissionAtom(environmentId));
  const canSetLimit = useAtomValue(avalonClient.budgetSet.permissionAtom(environmentId));
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const canSignIn = canAct && canManageProviders;
  const freeSpace = useAtomCommand(avalonClient.hostFreeSpace, { reportFailure: false });
  const backUp = useAtomCommand(avalonClient.hostBackUpNow, { reportFailure: false });
  const retry = useAtomCommand(avalonClient.hostRetry, { reportFailure: false });
  const [busy, setBusy] = useState<AvalonTroubleAction | null>(null);
  const [done, setDone] = useState<AvalonHostTapDone>(null);
  if (view === null) return null;

  const query = { environmentId, input: { orgId: widget.orgId } };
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
    refreshAvalonHost(environmentId, widget.orgId);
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
    if (action === "free_space") void run(action, () => freeSpace(query), avalonFreeSpaceLine);
    else if (action === "retry") void run(action, () => retry(query), avalonRetryLine);
    else if (action === "back_up") void run(action, () => backUp(query), avalonBackUpLine);
    else if (action === "open_agent" && view.agentId !== null)
      navigation.navigate("AvalonLead", {
        environmentId,
        orgId: widget.orgId,
        agentId: view.agentId,
      });
    else if (action === "sign_in" && canSignIn) navigation.navigate("SettingsProviderAccounts");
    else if (action === "open_connection") {
      const params = { environmentId, orgId: widget.orgId };
      // The list sits under the connection, so Back (or a removed one) leaves the person on it.
      navigation.navigate("AvalonConnections", params);
      if (view.connectionId !== null)
        navigation.navigate("AvalonConnection", { ...params, connectionId: view.connectionId });
    } else if (action === "copy_details" && view.detail !== null) {
      void tryCopyTextWithHaptic(view.detail, { target: "host-trouble-details" }).then((ok) =>
        setDone({
          line: ok ? AVALON_HOST_COPY.copied : m(AVALON_HELP_COPY.copyFailed),
          failed: !ok,
        }),
      );
    }
  };
  // The provider's own text is never on the phone's screen: Copy details carries it, for anyone.
  const actions = [
    ...(canAct
      ? view.actions.filter(
          ({ action }) => ON_PHONE.has(action) && (action !== "sign_in" || canSignIn),
        )
      : []),
    ...(view.detail === null
      ? []
      : [{ action: "copy_details" as const, label: AVALON_HOST_COPY.copyDetails }]),
  ];

  // The phone has no Daily limit setting.
  const elsewhere =
    (canSignIn ? null : view.signInElsewhere) ?? avalonDailyLimitElsewhere(view, canSetLimit);

  const body = (
    <View
      accessibilityLabel={view.accessibilityLabel}
      className="gap-2 rounded-[20px] border border-border bg-card-alt px-4 py-3"
    >
      <Text textRole="caption" className="font-t3-medium text-foreground-muted">
        {view.title}
      </Text>
      <Text
        textRole="footnote"
        className={view.closed ? "text-foreground-muted" : "text-foreground"}
      >
        {view.what}
      </Text>
      {view.line === null ? null : (
        <Text
          textRole="footnote"
          className={view.closed ? "font-t3-medium text-foreground" : "text-foreground-muted"}
        >
          {view.line}
        </Text>
      )}
      {elsewhere === null ? null : (
        <Text textRole="footnote" className="text-foreground">
          {elsewhere}
        </Text>
      )}
      {/* Once the trouble closes, the card's own line says how it ended. */}
      {done === null || view.closed ? null : (
        <Text
          textRole="caption"
          accessibilityRole={done.failed ? "alert" : undefined}
          accessibilityLiveRegion="polite"
          className={
            done.failed ? "font-t3-medium text-danger-foreground" : "text-foreground-muted"
          }
        >
          {done.line}
        </Text>
      )}
      {actions.length === 0 ? null : (
        <View className="flex-row flex-wrap gap-2 pt-1">
          {actions.map((action, index) => (
            <Button
              key={action.action}
              size="compact"
              tone={index === 0 ? "primary" : "outline"}
              label={action.label}
              loading={busy === action.action}
              disabled={busy !== null}
              onPress={() => tap(action.action)}
            />
          ))}
        </View>
      )}
    </View>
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
