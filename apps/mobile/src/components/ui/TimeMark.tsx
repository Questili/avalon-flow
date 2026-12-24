import { View } from "react-native";

import { AppText as Text } from "./AppText";

/** A line between rows of a day: where now falls, or a stretch with nothing in it. */
export function TimeMark(props: { readonly label: string; readonly now?: boolean }) {
  return (
    <View
      accessible
      accessibilityLabel={props.label}
      className="flex-row items-center gap-3 px-4 py-2"
    >
      <Text
        textRole="caption"
        className={
          props.now
            ? "font-t3-medium tabular-nums text-primary-text"
            : "tabular-nums text-foreground-muted"
        }
      >
        {props.label}
      </Text>
      <View className={props.now ? "h-0.5 flex-1 bg-primary" : "h-px flex-1 bg-border-subtle"} />
    </View>
  );
}
