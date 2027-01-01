import { useGT, useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { AVALON_AGENT_CHANGES } from "@t3tools/client-runtime/avalon/avalonAgentPage";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_TURN_RECEIPT_LABEL,
  avalonTurnReceiptRows,
  type AvalonTurnReceiptRow,
} from "@t3tools/client-runtime/avalon/avalonTurnReceipt";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AvalonOrgId, type AvalonMessage } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { ScrollView, useWindowDimensions, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { IconButton } from "../../../components/ui/IconButton";
import { ListSection } from "../../../components/ui/ListSection";
import { RowPressable } from "../../../components/ui/RowPressable";
import { useAtomCommand } from "../../../state/use-atom-command";
import { avalonClient } from "../state/avalonClient";
import { useAvalonOpenTarget } from "./AvalonMessageText";
import { AvalonPlainSheet } from "./AvalonPlainSheet";
import { useAvalonBottomInset } from "./AvalonScrollView";
import { cn } from "../../../lib/cn";
import { avalonLines, useAvalonTextGrows, useAvalonTextStacks } from "./avalonTextGrows";

/** The changes one agent reply's turn made, each opening its entry, with Undo where Avalon can. */
export function AvalonTurnReceiptSheet(props: {
  /** Read from the feed on every render, so a refreshed reply redraws the open sheet. */
  readonly message: AvalonMessage;
  readonly environmentId: EnvironmentId;
  readonly connected: boolean;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const { height } = useWindowDimensions();
  const bottomInset = useAvalonBottomInset();
  const grows = useAvalonTextGrows();
  const stacks = useAvalonTextStacks();
  const { message, environmentId, onClose } = props;
  const orgId = AvalonOrgId.make(message.orgId);
  const openTarget = useAvalonOpenTarget(environmentId, message.orgId);
  const undo = useAtomCommand(avalonClient.agentUndoChange, { reportFailure: false });
  const canUndo = useAtomValue(avalonClient.agentUndoChange.permissionAtom(environmentId));
  const [busy, setBusy] = useState<string | null>(null);
  const [refused, setRefused] = useState<{ readonly id: string; readonly text: string } | null>(
    null,
  );
  const { rows, more } = avalonTurnReceiptRows(message.turnChanges);
  const run = async (row: AvalonTurnReceiptRow) => {
    setBusy(row.id);
    setRefused(null);
    const outcome = await undo({
      environmentId,
      input: { orgId, agentId: row.change.agentId, seq: row.change.seq },
    });
    setBusy(null);
    if (AsyncResult.isFailure(outcome))
      setRefused({
        id: row.id,
        text: avalonFailureText(
          squashAtomCommandFailure(outcome),
          AVALON_AGENT_CHANGES.failed,
          undefined,
          m,
        ),
      });
  };
  return (
    <AvalonPlainSheet title={AVALON_TURN_RECEIPT_LABEL} onClose={onClose}>
      {/* As in the Stop sheet: Android sheet drags follow the first scrolling view, so it comes first in a reversed column. */}
      <View collapsable={false} className="flex-col-reverse" style={{ maxHeight: height * 0.8 }}>
        <ScrollView
          nestedScrollEnabled
          className="shrink grow-0"
          contentContainerClassName="px-4 pt-1"
          contentContainerStyle={{ paddingBottom: 40 + bottomInset }}
        >
          <ListSection>
            {rows.map((row, index) => {
              const undone = row.undo === "undone";
              const what = undone ? `${row.what} · ${AVALON_AGENT_CHANGES.undone}` : row.what;
              return (
                <View
                  key={row.id}
                  className={index === 0 ? undefined : "border-t border-border-subtle"}
                >
                  <RowPressable
                    accessibilityRole="button"
                    accessibilityLabel={`${row.title}, ${what}`}
                    onPress={() => {
                      onClose();
                      openTarget({
                        _tag: "record",
                        key: row.key,
                        kind: row.kind,
                        space: row.space,
                      });
                    }}
                    className="bg-grouped-card"
                  >
                    <View className="min-w-0 gap-1 px-4 py-3">
                      <View className="min-w-0 flex-row gap-2">
                        <Text
                          textRole="body"
                          numberOfLines={avalonLines(1, grows)}
                          className="min-w-0 flex-1 text-foreground"
                        >
                          {row.title}
                        </Text>
                      </View>
                      <Text textRole="footnote" className="text-foreground-muted">
                        {what}
                      </Text>
                    </View>
                  </RowPressable>
                  {row.undo === "undo" && canUndo ? (
                    <View
                      className={cn("px-4 pb-3", stacks ? "gap-2" : "flex-row items-center gap-3")}
                    >
                      <Button
                        tone="outline"
                        size="compact"
                        label={
                          busy === row.id ? AVALON_AGENT_CHANGES.undoing : AVALON_AGENT_CHANGES.undo
                        }
                        accessibilityLabel={`${AVALON_AGENT_CHANGES.undo} ${row.title}: ${row.what}`}
                        loading={busy === row.id}
                        disabled={busy !== null || !props.connected}
                        onPress={() => void run(row)}
                      />
                      {refused?.id === row.id ? (
                        <Text
                          textRole="footnote"
                          accessibilityLiveRegion="polite"
                          className={cn("text-foreground-muted", !stacks && "min-w-0 flex-1")}
                        >
                          {refused.text}
                        </Text>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              );
            })}
            {more === null ? null : (
              <View className="border-t border-border-subtle px-4 py-3">
                <Text textRole="footnote" className="text-foreground-muted">
                  {more}
                </Text>
              </View>
            )}
          </ListSection>
        </ScrollView>
        <View className="flex-row items-center gap-2 pt-3 pr-2 pb-1 pl-5">
          <Text
            accessibilityRole="header"
            className="min-w-0 flex-1 font-t3-bold text-lg text-foreground"
          >
            {AVALON_TURN_RECEIPT_LABEL}
          </Text>
          <IconButton icon="xmark" accessibilityLabel={gt`Close`} onPress={onClose} />
        </View>
      </View>
    </AvalonPlainSheet>
  );
}
