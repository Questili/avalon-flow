import { kinDeferralReceipt } from "@t3tools/client-runtime/kin/kinCardPresentation";
import { KIN_DEVICE_COPY } from "@t3tools/client-runtime/kin/kinDevice";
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
import { KinReceiptLine } from "../components/KinReceiptLine";
import { kinHaptics } from "../kinHaptics";
import { kinClient } from "../state/kinClient";
import {
  createKinCardActions,
  kinActionFailureNotice,
  kinDeferralActInput,
  kinCardStatusAfter,
  kinDeferralActionRows,
  kinDeferralCountdown,
  kinFoldedTitle,
  visibleKinCardStatus,
  type KinCardNotice,
  type KinCardStatus,
  type KinCountdownKind,
  type KinDeferralAction,
  type KinDeferralActionId,
  type KinDeferralCardView,
} from "@t3tools/client-runtime/kin/kinDeferralPresentation";

const NOTICE_CLASSES: Record<KinCardNotice["kind"], string> = {
  sent: "text-foreground-muted",
  stale: "text-warning-foreground",
  error: "text-danger-foreground",
};

/** A deferral at any phase: when Kin will act, and the owner's ways to change that. */
export const KinDeferralCard = memo(function KinDeferralCard(props: {
  readonly deferral: KinDeferralCardView;
  readonly environmentId: EnvironmentId;
}) {
  const { deferral, environmentId } = props;
  const canAct = useAtomValue(kinClient.widgetAction.permissionAtom(environmentId));
  const post = useAtomCommand(kinClient.widgetAction, { reportFailure: false });
  const actions =
    useRef<ReturnType<typeof createKinCardActions<KinDeferralCardView, KinDeferralActionId>>>(null);
  const [pending, setPending] = useState<KinDeferralActionId | null>(null);
  const [lastStatus, setLastStatus] = useState<KinCardStatus | null>(null);
  const status = visibleKinCardStatus(lastStatus, deferral.revision);

  const press = async (actionId: KinDeferralActionId) => {
    if (pending !== null) return;
    if (actions.current === null)
      actions.current = createKinCardActions({
        toInput: kinDeferralActInput,
        failureNotice: kinActionFailureNotice,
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
    setLastStatus(kinCardStatusAfter(outcome, actionId, revision, deferral.agent));
  };

  // A settled card shrinks to one receipt line instead of a leftover card box.
  const receipt = kinDeferralReceipt(deferral);
  if (receipt !== null) {
    const hasDetails = deferral.summary !== undefined && deferral.lines.length > 0;
    return (
      <KinReceiptLine
        {...receipt}
        summary={deferral.summary === undefined ? kinFoldedTitle(deferral.title) : receipt.summary}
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
                    kinHaptics.selection();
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
      </KinReceiptLine>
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
        <KinCountdownLine targetMs={deferral.countdown.to} kind={deferral.countdown.kind} />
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
          {KIN_DEVICE_COPY.cantAct("phone", "answer")}
        </Text>
      ) : (
        <KinDeferralActionGrid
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
function KinDeferralActionGrid(props: {
  readonly actions: ReadonlyArray<KinDeferralAction>;
  readonly pending: KinDeferralActionId | null;
  readonly holding: boolean;
  readonly onPress: (id: KinDeferralActionId) => void;
}) {
  const rows = kinDeferralActionRows(props.actions);
  const button = (action: KinDeferralAction, tone: "primary" | "text") => (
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
        if (tone === "primary") kinHaptics.confirm();
        else kinHaptics.selection();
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
function KinCountdownLine(props: { readonly targetMs: number; readonly kind: KinCountdownKind }) {
  const nowMs = useNowMinuteMs();
  return (
    <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
      {kinDeferralCountdown(props.targetMs, nowMs, props.kind)}
    </Text>
  );
}
