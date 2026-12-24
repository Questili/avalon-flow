import { Pressable, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";

/** One figure in a summary row: its value, then what it is. */
export function AvalonFigureTile(props: {
  readonly name: string;
  readonly value: string;
  readonly late?: boolean;
  /** Replaces "name: value" for a screen reader. */
  readonly spoken?: string;
  readonly onPress?: () => void;
}) {
  const label = props.spoken ?? props.name + ": " + props.value;
  const content = (
    <>
      <Text
        textRole="body"
        className={
          props.late
            ? "font-t3-semibold tabular-nums text-danger-foreground"
            : "font-t3-semibold tabular-nums text-foreground"
        }
      >
        {props.value}
      </Text>
      <Text textRole="caption" className="text-foreground-muted">
        {props.name.replaceAll("-", "‑")}
      </Text>
    </>
  );
  if (props.onPress === undefined)
    return (
      <View
        accessible
        accessibilityLabel={label}
        className="min-h-[44px] min-w-[44px] grow shrink gap-0.5"
      >
        {content}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={props.onPress}
      className="min-h-[44px] min-w-[44px] grow shrink gap-0.5 active:opacity-60"
    >
      {content}
    </Pressable>
  );
}
