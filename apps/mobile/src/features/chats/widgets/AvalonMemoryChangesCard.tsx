import { useMessages } from "gt-react-native";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_CARD_RECEIPT_COPY,
  avalonMemoryChangesReceipt,
} from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { memo, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { useAtomCommand } from "../../../state/use-atom-command";
import { AvalonReceiptLine } from "../components/AvalonReceiptLine";
import { avalonClient } from "../state/avalonClient";
import {
  avalonMemoryUndoFailureText,
  type AvalonMemoryChangeItemView,
  type AvalonMemoryChangesCardView,
} from "@t3tools/client-runtime/avalon/avalonMemoryChangesPresentation";

/** What the lead changed in memory in one wake-up, each line with Undo (`avalon.memory.undo`). */
export const AvalonMemoryChangesCard = memo(function AvalonMemoryChangesCard(props: {
  readonly changes: AvalonMemoryChangesCardView;
  readonly environmentId: EnvironmentId;
}) {
  const m = useMessages();
  const { changes, environmentId } = props;
  const canUndo = useAtomValue(avalonClient.memoryUndo.permissionAtom(environmentId));
  const send = useAtomCommand(avalonClient.memoryUndo, { reportFailure: false });
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ readonly itemId: string; readonly text: string } | null>(
    null,
  );

  const undo = async (item: AvalonMemoryChangeItemView) => {
    if (pending !== null) return;
    setPending(item.itemId);
    setFailed(null);
    const result = await send({
      environmentId,
      input: { orgId: changes.orgId, widgetId: changes.widgetId, itemId: item.itemId },
    });
    setPending(null);
    if (AsyncResult.isFailure(result))
      setFailed({
        itemId: item.itemId,
        text: avalonMemoryUndoFailureText(squashAtomCommandFailure(result)),
      });
  };

  const copy = AVALON_CARD_RECEIPT_COPY;
  const undoTap = (item: AvalonMemoryChangeItemView) => {
    const failure = failed?.itemId === item.itemId ? failed.text : null;
    if (item.undo === "undone")
      return (
        <Text textRole="caption" className="font-t3-medium text-foreground-muted">
          {m(copy.undone)}
        </Text>
      );
    if (item.undo === "stale")
      return (
        <Text textRole="caption" className="font-t3-medium text-warning-foreground">
          {m(copy.changedSince)}
        </Text>
      );
    return canUndo ? (
      <Button
        size="compact"
        tone="text"
        label={failure === null ? m(copy.undo) : m(AVALON_RETRY)}
        accessibilityLabel={m(copy.undoItem(item.line))}
        loading={pending === item.itemId}
        disabled={pending !== null && pending !== item.itemId}
        onPress={() => void undo(item)}
      />
    ) : null;
  };
  // One change keeps its Undo beside the line; several keep theirs inside, one tap away.
  const [only] = changes.items;
  const single = changes.items.length === 1 && changes.more === null ? only : undefined;
  return (
    <AvalonReceiptLine
      {...avalonMemoryChangesReceipt(changes, m)}
      accessibilityLabel={single?.accessibilityLabel}
      action={single === undefined || single.undo === "undone" ? null : undoTap(single)}
      notice={
        failed === null ? null : (
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            textRole="caption"
            className="font-t3-medium text-danger-foreground"
          >
            {failed.text}
          </Text>
        )
      }
    >
      {single === undefined ? (
        <View className="gap-1 rounded-2xl border border-border-subtle bg-card-alt/60 px-3.5 py-2">
          {changes.items.map((item) => (
            <View key={item.itemId} className="flex-row items-center gap-2 py-0.5">
              <View
                accessible
                accessibilityLabel={item.accessibilityLabel}
                className="min-w-0 flex-1"
              >
                <Text
                  textRole="footnote"
                  className={item.undo === "undone" ? "text-foreground-muted" : "text-foreground"}
                >
                  {item.line}
                </Text>
              </View>
              {undoTap(item)}
            </View>
          ))}
          {changes.more === null ? null : (
            <Text textRole="caption" className="pb-1 text-foreground-muted">
              {changes.more}
            </Text>
          )}
        </View>
      ) : null}
    </AvalonReceiptLine>
  );
});
