import type { ComponentProps } from "react";
import { View } from "react-native";

import { Button } from "../../../components/ui/Button";
import { ControlPill } from "../../../components/ui/ControlPill";

const byMenu = () => undefined;

/**
 * A row's button on AI accounts, with ControlPill's props: a labelled one is the app's own compact
 * button, so Sign in and the API key under it match. A menu around it opens itself.
 */
export function AvalonAccountButton(props: ComponentProps<typeof ControlPill>) {
  if (!props.label) return <ControlPill {...props} />;
  return (
    <View className="shrink-0">
      <Button
        size="compact"
        tone={props.variant === "primary" ? "primary" : "outline"}
        label={props.label}
        accessibilityLabel={props.accessibilityLabel}
        disabled={props.disabled}
        onPress={props.onPress ?? byMenu}
      />
    </View>
  );
}
