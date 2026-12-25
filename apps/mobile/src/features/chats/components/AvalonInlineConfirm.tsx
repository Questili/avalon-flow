import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";

/**
 * A destructive confirm drawn in the page instead of a system alert. A system alert clips its
 * message at the largest text sizes while its buttons stay in view; here what can't be undone sits
 * above the action, and the page scrolls to reach it.
 */
export function AvalonInlineConfirm(props: {
  readonly title: string;
  readonly message: string;
  readonly confirmText: string;
  /** While another change is on its way. */
  readonly disabled?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  return (
    <View
      accessibilityRole="alert"
      className="gap-3 rounded-2xl border border-continuous border-danger-border bg-grouped-card px-4 py-4"
    >
      <Text textRole="headline" className="font-t3-bold text-foreground">
        {props.title}
      </Text>
      <Text textRole="body" className="text-foreground">
        {props.message}
      </Text>
      <View className="gap-2 pt-1">
        <Button
          label={props.confirmText}
          tone="danger"
          fullWidth
          disabled={props.disabled === true}
          onPress={props.onConfirm}
        />
        <Button label={gt`Cancel`} tone="secondary" fullWidth onPress={props.onCancel} />
      </View>
    </View>
  );
}
