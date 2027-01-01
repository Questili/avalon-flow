import { avalonDeferralReceipt } from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import { AVALON_DEVICE_COPY } from "@t3tools/client-runtime/avalon/avalonDevice";
import {
  AVALON_SCHEDULED,
  avalonScheduledDeleteAsk,
} from "@t3tools/client-runtime/avalon/avalonScheduled";
import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react-native";
import { memo, useRef, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { cn } from "../../../lib/cn";
import { useNowMinuteMs } from "../../../lib/clock";
import { uuidv4 } from "../../../lib/uuid";
import { useAtomCommand } from "../../../state/use-atom-command";
import { AvalonReceiptLine } from "../components/AvalonReceiptLine";
import { avalonHaptics } from "../avalonHaptics";
import { avalonClient } from "../state/avalonClient";
import { AvalonCardBar } from "./AvalonCardBar";
import {
  createAvalonCardActions,
  avalonActionFailureNotice,
  avalonDeferralActInput,
  avalonCardStatusAfter,
  avalonDeferralBar,
  avalonDeferralCountdown,
  avalonFoldedTitle,
  visibleAvalonCardStatus,
  type AvalonCardNotice,
  type AvalonCardStatus,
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
  const m = useMessages();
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

  const askDelete = () => {
    const ask = avalonScheduledDeleteAsk(m);
    Dialog.confirm({
      title: ask.title,
      message: ask.detail,
      cancelText: m(AVALON_SCHEDULED.cancel),
      confirmText: ask.action,
      destructive: true,
      onConfirm: () => void press("delete"),
    });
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
              {m(status.notice.text)}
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
      {deferral.startsAt === null ? null : <AvalonCountdownLine startsAt={deferral.startsAt} />}
      {deferral.askedBy === null || (canAct && deferral.actions.length > 0) ? null : (
        <Text textRole="footnote" className="text-foreground-secondary">
          {deferral.askedBy}
        </Text>
      )}
      {status?.notice == null ? null : (
        <Text
          accessibilityRole={status.notice.kind === "sent" ? undefined : "alert"}
          accessibilityLiveRegion="polite"
          textRole="footnote"
          className={cn("font-t3-medium", NOTICE_CLASSES[status.notice.kind])}
        >
          {m(status.notice.text)}
        </Text>
      )}
      {deferral.actions.length === 0 ? null : !canAct ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {AVALON_DEVICE_COPY.cantAct("phone", "answer")}
        </Text>
      ) : (
        <AvalonCardBar
          bar={avalonDeferralBar(deferral.actions)}
          pending={pending}
          disabled={status?.holding === true}
          askedBy={deferral.askedBy}
          onPress={(id) =>
            id === "delete" ? askDelete() : void press(id as AvalonDeferralActionId)
          }
        />
      )}
    </View>
  );
});

/** Subscribes to the shared minute tick only while a countdown shows; never repaints faster. */
function AvalonCountdownLine(props: { readonly startsAt: number }) {
  const nowMs = useNowMinuteMs();
  return (
    <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
      {avalonDeferralCountdown(props.startsAt, nowMs)}
    </Text>
  );
}
