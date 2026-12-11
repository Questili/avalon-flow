import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";

/** The count a task's unread pill shows, beside its row or on its Discuss card. */
export function KinUnreadPill(props: { readonly count: number }) {
  return (
    <View className="min-w-5 items-center rounded-full bg-primary px-1.5 py-0.5">
      <Text textRole="caption" className="font-t3-bold tabular-nums text-primary-foreground">
        {props.count}
      </Text>
    </View>
  );
}

/**
 * A task row's pill, its own 44-point target: it jumps to the task's chat, past the task. With
 * nothing unread it is a quiet chat mark, so a read chat is still one tap away.
 */
export function KinUnreadButton(props: {
  readonly count: number;
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      className="-my-2 -mr-2 min-h-11 min-w-11 items-center justify-center active:opacity-60"
    >
      {props.count === 0 ? (
        <SymbolView
          name="bubble.left"
          size={16}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      ) : (
        <KinUnreadPill count={props.count} />
      )}
    </Pressable>
  );
}
