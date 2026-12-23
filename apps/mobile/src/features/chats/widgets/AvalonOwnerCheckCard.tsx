import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_OWNER_CHECK_COPY,
  avalonOwnerCheckReceipt,
  type AvalonOwnerCheckCardView,
  type AvalonOwnerCheckItemView,
} from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import {
  avalonActionFailureNotice,
  type AvalonCardNotice,
} from "@t3tools/client-runtime/avalon/avalonDeferralPresentation";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { memo, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { cn } from "../../../lib/cn";
import { uuidv4 } from "../../../lib/uuid";
import { useAtomCommand } from "../../../state/use-atom-command";
import { AvalonReceiptLine } from "../components/AvalonReceiptLine";
import { avalonClient } from "../state/avalonClient";

type OwnerCheckAction = NonNullable<AvalonOwnerCheckItemView["handled"]>;

const NOTICE_CLASSES: Record<AvalonCardNotice["kind"], string> = {
  sent: "text-foreground-muted",
  stale: "text-warning-foreground",
  error: "text-danger-foreground",
};

/** Memory notes the lead queued for the owner: each one kept, updated or dropped with a tap. */
export const AvalonOwnerCheckCard = memo(function AvalonOwnerCheckCard(props: {
  readonly ownerCheck: AvalonOwnerCheckCardView;
  readonly environmentId: EnvironmentId;
}) {
  const { ownerCheck, environmentId } = props;
  const gt = useGT();
  const m = useMessages();
  const canPost = useAtomValue(avalonClient.widgetAction.permissionAtom(environmentId));
  const post = useAtomCommand(avalonClient.widgetAction, { reportFailure: false });
  const [pending, setPending] = useState<{
    readonly itemId: string;
    readonly action: OwnerCheckAction;
  } | null>(null);
  const [notice, setNotice] = useState<{
    readonly itemId: string;
    readonly notice: AvalonCardNotice;
  } | null>(null);

  const labels: Record<OwnerCheckAction, { readonly verb: string; readonly done: string }> = {
    keep: { verb: gt({ context: "verb, keep a memory note" })`Keep`, done: gt`Kept` },
    update: { verb: gt({ context: "verb, update a memory note" })`Update`, done: gt`Updated` },
    drop: { verb: gt({ context: "verb, drop a memory note" })`Drop`, done: gt`Dropped` },
  };

  const press = async (item: AvalonOwnerCheckItemView, action: OwnerCheckAction) => {
    if (pending !== null) return;
    setPending({ itemId: item.itemId, action });
    setNotice(null);
    const result = await post({
      environmentId,
      input: {
        widgetId: ownerCheck.widgetId,
        revision: ownerCheck.revision,
        actionId: action,
        value: item.itemId,
        clientActionId: uuidv4(),
      },
    });
    setPending(null);
    if (AsyncResult.isFailure(result))
      setNotice({
        itemId: item.itemId,
        notice: avalonActionFailureNotice(squashAtomCommandFailure(result)),
      });
  };

  const receipt = avalonOwnerCheckReceipt(ownerCheck, m);
  if (receipt !== null)
    return (
      <AvalonReceiptLine {...receipt} accessibilityLabel={receipt.status}>
        <View className="gap-1.5 rounded-2xl border border-border-subtle bg-card-alt/60 px-3.5 py-2.5">
          {ownerCheck.items.map((item) => (
            <View key={item.itemId} className="flex-row items-center justify-between gap-2">
              <Text
                numberOfLines={1}
                textRole="caption"
                className="min-w-0 flex-1 text-foreground-muted"
              >
                {item.title}
              </Text>
              {item.handled === null ? null : (
                <Text textRole="caption" className="font-t3-medium text-foreground-muted">
                  {labels[item.handled].done}
                </Text>
              )}
            </View>
          ))}
        </View>
      </AvalonReceiptLine>
    );

  return (
    <View className="gap-2 rounded-[20px] border border-border bg-card-alt px-4 py-3">
      <Text textRole="caption" className="font-t3-medium text-foreground-muted">
        {m(AVALON_OWNER_CHECK_COPY.title)}
      </Text>
      {ownerCheck.items.map((item) => {
        const failure = notice?.itemId === item.itemId ? notice.notice : null;
        const open = ownerCheck.canAct && item.handled === null;
        return (
          <View key={item.itemId} className="gap-1.5 py-1">
            <View
              accessible
              accessibilityLabel={
                item.handled === null
                  ? `${item.title}. ${item.reason}`
                  : `${item.title}. ${item.reason}. ${labels[item.handled].done}`
              }
              className="flex-row items-start gap-2"
            >
              <View className="min-w-0 flex-1 gap-0.5">
                <Text
                  textRole="footnote"
                  className={cn(
                    "font-t3-medium",
                    item.handled === null ? "text-foreground" : "text-foreground-muted",
                  )}
                >
                  {item.title}
                </Text>
                <Text textRole="caption" className="text-foreground-muted">
                  {item.reason}
                </Text>
              </View>
              {item.handled === null ? null : (
                <Text textRole="caption" className="font-t3-medium text-foreground-muted">
                  {labels[item.handled].done}
                </Text>
              )}
            </View>
            {!open || !canPost ? null : (
              <View className="flex-row flex-wrap gap-2">
                {(["keep", "update", "drop"] as const).map((action, index) => (
                  <Button
                    key={action}
                    size="compact"
                    tone={index === 0 ? "primary" : "outline"}
                    label={labels[action].verb}
                    accessibilityLabel={`${labels[action].verb}: ${item.title}`}
                    loading={pending?.itemId === item.itemId && pending.action === action}
                    disabled={
                      pending !== null &&
                      !(pending.itemId === item.itemId && pending.action === action)
                    }
                    onPress={() => void press(item, action)}
                  />
                ))}
              </View>
            )}
            {failure === null ? null : (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                textRole="caption"
                className={cn("font-t3-medium", NOTICE_CLASSES[failure.kind])}
              >
                {failure.text}
              </Text>
            )}
          </View>
        );
      })}
    </View>
  );
});
