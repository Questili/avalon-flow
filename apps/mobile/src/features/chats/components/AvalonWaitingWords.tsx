import type { AvalonWaitingRowView } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { formatAvalonTime } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { avalonLines, useAvalonTextGrows, useAvalonTextStacks } from "./avalonTextGrows";

/** What waits on Home, in words: what it is about and since when, what is asked, and its excerpt. */
export function AvalonWaitingWords(props: {
  readonly row: AvalonWaitingRowView;
  readonly text: string | null;
}) {
  const { row, text } = props;
  const grows = useAvalonTextGrows();
  const stacks = useAvalonTextStacks();
  return (
    <>
      <View className={stacks ? "gap-0.5" : "flex-row items-baseline gap-2"}>
        <Text
          textRole="caption"
          numberOfLines={avalonLines(2, grows)}
          className={
            stacks
              ? "font-t3-medium text-foreground-muted"
              : "min-w-0 flex-1 font-t3-medium text-foreground-muted"
          }
        >
          {row.about}
        </Text>
        <Text textRole="caption" className="shrink-0 text-foreground-muted tabular-nums">
          {formatAvalonTime(new Date(row.createdAt))}
        </Text>
      </View>
      {text === null ? null : (
        <Text
          textRole="body"
          numberOfLines={avalonLines(3, grows)}
          className="font-t3-medium text-foreground"
        >
          {text}
        </Text>
      )}
      {row.excerpt === null ? null : (
        <Text
          textRole="footnote"
          numberOfLines={avalonLines(3, grows)}
          className="text-foreground-secondary"
        >
          {row.excerpt}
        </Text>
      )}
    </>
  );
}
