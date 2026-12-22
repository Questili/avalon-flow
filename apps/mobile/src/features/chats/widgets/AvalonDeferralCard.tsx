import { avalonDeferralReceipt } from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import { AVALON_DEVICE_COPY } from "@t3tools/client-runtime/avalon/avalonDevice";
import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { memo, useRef, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { cn } from "../../../lib/cn";
import { useNowMinuteMs } from "../../../lib/clock";
import { uuidv4 } from "../../../lib/uuid";
import { useAtomCommand } from "../../../state/use-atom-command";
import { AvalonReceiptLine } from "../components/AvalonReceiptLine";
import { avalonHaptics } from "../avalonHaptics";
import { avalonClient } from "../state/avalonClient";
import {
  createAvalonCardActions,
  avalonActionFailureNotice,
  avalonDeferralActInput,
  avalonCardStatusAfter,
  avalonDeferralActionRows,
  avalonDeferralCountdown,
  avalonFoldedTitle,
  visibleAvalonCardStatus,
  type AvalonCardNotice,
  type AvalonCardStatus,
  type AvalonCountdownKind,
  type AvalonDeferralAction,
  type AvalonDeferralActionId,
  type AvalonDeferralCardView,
} from "@t3tools/client-runtime/avalon/avalonDeferralPresentation";

const NOTICE_CLASSES: Record<AvalonCardNotice["kind"], string> = {
  sent: "text-foreground-muted",
  stale: "text-warning-foreground",
  error: "text-danger-foreground",
};

/** A deferral at any phase: when Avalon will act, and the owner's ways to change that. */
export const AvalonDeferralCard = memo(function AvalonDeferralCard(props: {
  readonly deferral: AvalonDeferralCardView;
  readonly environmentId: EnvironmentId;
}) {
  const { deferral, environmentId } = props;
  const canAct = useAtomValue(avalonClient.widgetAction.permissionAtom(environmentId));
  const post = useAtomCommand(avalonClient.widgetAction, { reportFailure: false });
  const actions =
    useRef<
      ReturnType<typeof createAvalonCardActions<AvalonDeferralCardView, AvalonDeferralActionId>>
    >(null);
  const [pending, setPending] = useState<AvalonDeferralActionId | null>(null);
  const [lastStatus, setLastStatus] = useState<AvalonCardStatus | null>(null);
  const status = visibleAvalonCardStatus(lastStatus, deferral.revision);

  const press = async (actionId: AvalonDeferralActionId) => {
    if (pending !== null) return;
    if (actions.current === null)
      actions.current = createAvalonCardActions({
        toInput: avalonDeferralActInput,
        failureNotice: avalonActionFailureNotice,
        newId: uuidv4,
        post: async (input) => {
          const result = await post({ environmentId, input });
          return AsyncResult.isFailure(result)
            ? { ok: false, cause: squashAtomCommandFailure(result) }
            : { ok: true };
        },
      });
    const revision = deferral.revision;
    const outcome = await actions.current(deferral, actionId, () => {
      setPending(actionId);
      setLastStatus(null);
    });
    if (outcome.status === "ignored") return;
    setPending(null);
    setLastStatus(avalonCardStatusAfter(outcome, actionId, revision, deferral.agent));
  };

  // A settled card shrinks to one receipt line instead of a leftover card box.
  const receipt = avalonDeferralReceipt(deferral);
  if (receipt !== null) {
    const hasDetails = deferral.summary !== undefined && deferral.lines.length > 0;
    return (
      <AvalonReceiptLine
        {...receipt}
        summary={
          deferral.summary === undefined ? avalonFoldedTitle(deferral.title) : receipt.summary
        }
        accessibilityLabel={deferral.accessibilityLabel}
        action={
          deferral.actions.length === 0 || !canAct
            ? null
            : deferral.actions.map((action) => (
                <Button
                  key={action.id}
                  label={action.label}
                  accessibilityLabel={action.accessibilityLabel}
                  tone="outline"
                  size="compact"
                  loading={pending === action.id}
                  disabled={status?.holding === true || (pending !== null && pending !== action.id)}
                  onPress={() => {
                    avalonHaptics.selection();
                    void press(action.id);
                  }}
                />
              ))
        }
        notice={
          // A refused tap is told even when the card closed before its answer came.
          status?.notice == null ? null : (
            <Text
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              textRole="footnote"
              className={cn("font-t3-medium", NOTICE_CLASSES[status.notice.kind])}
            >
              {status.notice.text}
            </Text>
          )
        }
      >
        {hasDetails ? (
          <View className="gap-0.5 pl-3">
            {deferral.lines.map((line) => (
              <Text key={line} textRole="caption" className="text-foreground-muted">
                {line}
              </Text>
            ))}
          </View>
        ) : null}
      </AvalonReceiptLine>
    );
  }

  return (
    <View className="gap-2 rounded-[20px] border border-border bg-card-alt p-4">
      <Text
        textRole="caption"
        className="font-t3-medium text-foreground-muted"
        importantForAccessibility="no"
        accessibilityElementsHidden
      >
        {deferral.eyebrow}
      </Text>
      <View accessible accessibilityLabel={deferral.accessibilityLabel} className="gap-1.5">
        <Text textRole="body" className="font-t3-medium text-foreground">
          {deferral.title}
        </Text>
        {deferral.lines.map((line) => (
          <Text key={line} textRole="footnote" className="text-foreground-secondary">
            {line}
          </Text>
        ))}
      </View>
      {deferral.countdown === null ? null : (
        <AvalonCountdownLine targetMs={deferral.countdown.to} kind={deferral.countdown.kind} />
      )}
      {status?.notice == null ? null : (
        <Text
          accessibilityRole={status.notice.kind === "sent" ? undefined : "alert"}
          accessibilityLiveRegion="polite"
          textRole="footnote"
          className={cn("font-t3-medium", NOTICE_CLASSES[status.notice.kind])}
        >
          {status.notice.text}
        </Text>
      )}
      {deferral.actions.length === 0 ? null : !canAct ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {AVALON_DEVICE_COPY.cantAct("phone", "answer")}
        </Text>
      ) : (
        <AvalonDeferralActionGrid
          actions={deferral.actions}
          pending={pending}
          holding={status?.holding === true}
          onPress={(id) => void press(id)}
        />
      )}
    </View>
  );
});

/**
 * The card's taps, one to a row so none wraps: the first (Done on a reminder) as the main button,
 * the rest outlined, and a reminder's Change as a quiet tap last.
 */
function AvalonDeferralActionGrid(props: {
  readonly actions: ReadonlyArray<AvalonDeferralAction>;
  readonly pending: AvalonDeferralActionId | null;
  readonly holding: boolean;
  readonly onPress: (id: AvalonDeferralActionId) => void;
}) {
  const rows = avalonDeferralActionRows(props.actions);
  const button = (action: AvalonDeferralAction, tone: "primary" | "text") => (
    <Button
      key={action.id}
      label={action.label}
      accessibilityLabel={action.accessibilityLabel}
      tone={tone}
      size="compact"
      fullWidth
      loading={props.pending === action.id}
      disabled={props.holding || (props.pending !== null && props.pending !== action.id)}
      onPress={() => {
        if (tone === "primary") avalonHaptics.confirm();
        else avalonHaptics.selection();
        props.onPress(action.id);
      }}
    />
  );
  return (
    <View className="gap-2 pt-1">
      {rows.grid.map((action, index) => button(action, index === 0 ? "primary" : "text"))}
      {rows.quiet.map((action) => button(action, "text"))}
    </View>
  );
}

/** Subscribes to the shared minute tick only while a countdown shows; never repaints faster. */
function AvalonCountdownLine(props: {
  readonly targetMs: number;
  readonly kind: AvalonCountdownKind;
}) {
  const nowMs = useNowMinuteMs();
  return (
    <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
      {avalonDeferralCountdown(props.targetMs, nowMs, props.kind)}
    </Text>
  );
}
