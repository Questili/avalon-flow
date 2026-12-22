import { useAtomValue } from "@effect/atom-react";
import { avalonMailRuleReceipt } from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import { AVALON_DEVICE_COPY } from "@t3tools/client-runtime/avalon/avalonDevice";
import {
  visibleAvalonCardStatus,
  type AvalonCardNotice,
  type AvalonCardStatus,
} from "@t3tools/client-runtime/avalon/avalonDeferralPresentation";
import {
  createAvalonMailRuleCardActions,
  avalonMailRuleCardView,
  avalonMailRuleListsAfterTurnOn,
  type AvalonMailRuleCardAction,
} from "@t3tools/client-runtime/avalon/avalonMailRules";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, AvalonPersonId, AvalonWidget } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { memo, useRef, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { cn } from "../../../lib/cn";
import { useNowMinuteMs } from "../../../lib/clock";
import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { useAtomCommand } from "../../../state/use-atom-command";
import { AvalonReceiptLine } from "../components/AvalonReceiptLine";
import { avalonPhoneBreakable } from "../connections/avalonMailRuleText";
import { avalonClient } from "../state/avalonClient";

const NOTICE_CLASSES: Record<AvalonCardNotice["kind"], string> = {
  sent: "text-foreground-muted",
  stale: "text-warning-foreground",
  error: "text-danger-foreground",
};

/** A lead's proposed mail rule: exactly what Turn on would store, and the tap that stores it. */
export const AvalonMailRuleCard = memo(function AvalonMailRuleCard(props: {
  readonly widget: AvalonWidget;
  readonly environmentId: EnvironmentId;
  readonly viewerPersonId: AvalonPersonId | null;
  readonly readOnly: boolean;
}) {
  const { environmentId } = props;
  const m = useMessages();
  const nowMs = useNowMinuteMs();
  const canAct = useAtomValue(avalonClient.widgetAction.permissionAtom(environmentId));
  const post = useAtomCommand(avalonClient.widgetAction, { reportFailure: false });
  const actions = useRef<ReturnType<typeof createAvalonMailRuleCardActions>>(null);
  const [pending, setPending] = useState<AvalonMailRuleCardAction | null>(null);
  const [lastStatus, setLastStatus] = useState<AvalonCardStatus | null>(null);
  const card = avalonMailRuleCardView(props.widget, {
    nowMs,
    readOnly: props.readOnly,
    viewerPersonId: props.viewerPersonId,
  });
  if (card === null) return null;
  const status = visibleAvalonCardStatus(lastStatus, card.revision);

  const press = async (actionId: AvalonMailRuleCardAction) => {
    if (pending !== null) return;
    if (actions.current === null)
      actions.current = createAvalonMailRuleCardActions({
        newId: uuidv4,
        post: async (input) => {
          const result = await post({ environmentId, input });
          return AsyncResult.isFailure(result)
            ? { ok: false, cause: squashAtomCommandFailure(result) }
            : { ok: true };
        },
        onTurnedOn: () => {
          for (const input of avalonMailRuleListsAfterTurnOn(card))
            appAtomRegistry.refresh(avalonClient.mailRules({ environmentId, input }));
        },
      });
    const next = await actions.current(card, actionId, () => {
      setPending(actionId);
      setLastStatus(null);
    });
    if (next === null) return;
    setPending(null);
    setLastStatus(next);
  };

  const notice =
    status?.notice == null ? null : (
      <Text
        accessibilityRole={status.notice.kind === "sent" ? undefined : "alert"}
        accessibilityLiveRegion="polite"
        textRole="footnote"
        className={cn("font-t3-medium", NOTICE_CLASSES[status.notice.kind])}
      >
        {status.notice.text}
      </Text>
    );
  const body = (
    <View className="gap-2 rounded-[20px] border border-border bg-card-alt p-4">
      <Text
        textRole="caption"
        className="font-t3-medium text-foreground-muted"
        importantForAccessibility="no"
        accessibilityElementsHidden
      >
        {card.eyebrow}
      </Text>
      <View accessible accessibilityLabel={card.accessibilityLabel} className="gap-1.5">
        <Text textRole="body" className="font-t3-medium text-foreground">
          {avalonPhoneBreakable(card.title)}
        </Text>
        {card.facts.map((fact) => (
          <Text key={fact.label} textRole="footnote" className="text-foreground-secondary">
            {avalonPhoneBreakable(`${fact.label}: ${fact.value}`)}
          </Text>
        ))}
        <Text textRole="footnote" className="text-foreground-muted">
          {card.whatLabel}
        </Text>
        <Text textRole="body" className="text-foreground">
          {card.what}
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          {card.status}
        </Text>
      </View>
      {notice}
      {card.actions.length === 0 ? null : !canAct ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {AVALON_DEVICE_COPY.cantAct("phone", "answer")}
        </Text>
      ) : (
        <View className="flex-row flex-wrap gap-2 pt-1">
          {card.actions.map((action, index) => (
            <Button
              key={action.id}
              label={action.label}
              tone={index === 0 ? "primary" : "outline"}
              size="compact"
              loading={pending === action.id}
              disabled={status?.holding === true || (pending !== null && pending !== action.id)}
              onPress={() => void press(action.id)}
            />
          ))}
        </View>
      )}
    </View>
  );
  // Folds once decided or past its time; a reader who may not answer still sees it whole.
  const receipt = avalonMailRuleReceipt(props.widget, card.title, nowMs, m);
  return receipt === null ? (
    body
  ) : (
    <AvalonReceiptLine {...receipt} accessibilityLabel={card.accessibilityLabel} notice={notice}>
      {body}
    </AvalonReceiptLine>
  );
});
