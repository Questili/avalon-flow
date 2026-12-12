import { Pressable, View } from "react-native";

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

/** The unread count is its own 44-point shortcut to the task chat. */
export function KinUnreadButton(props: {
  readonly count: number;
  readonly label: string;
  readonly onPress: () => void;
}) {
  if (props.count === 0) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      className="-my-2 -mr-2 min-h-11 min-w-11 items-center justify-center active:opacity-60"
    >
      <KinUnreadPill count={props.count} />
    </Pressable>
  );
}
