import {
  useAvalonSeenBy,
  useAvalonTypingText,
  type AvalonGroupLive,
} from "@t3tools/client-runtime/avalon/react/avalonGroupLiveHooks";
import { useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppText } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { avalonLines, useAvalonTextGrows } from "./avalonTextGrows";

/** Who else is typing, at the end of the chat where the agents' working lines sit. */
export function AvalonTypingLine(props: { readonly live: AvalonGroupLive }) {
  const text = useAvalonTypingText(props.live, useMessages());
  const grows = useAvalonTextGrows();
  if (text === "") return null;
  return (
    <View accessibilityLiveRegion="polite" className="px-5 py-1">
      <AppText
        textRole="caption"
        numberOfLines={avalonLines(1, grows)}
        className="text-foreground-muted"
      >
        {text}
      </AppText>
    </View>
  );
}

/** Under the viewer's own latest message: one or two names, else a count with the names a tap away. */
export function AvalonSeenByLine(props: { readonly live: AvalonGroupLive; readonly seq: number }) {
  const { text, names } = useAvalonSeenBy(props.live, props.seq, useMessages());
  if (text === "") return null;
  const words = (
    <AppText textRole="caption" className="text-right text-foreground-muted">
      {text}
    </AppText>
  );
  return names === null ? (
    <View className="px-5 pt-1">{words}</View>
  ) : (
    <Pressable
      accessibilityRole="button"
      hitSlop={12}
      onPress={() => Dialog.alert(text, names)}
      className="self-end px-5 pt-1 active:opacity-60"
    >
      {words}
    </Pressable>
  );
}
