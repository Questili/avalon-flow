import type { ReactNode } from "react";
import { View } from "react-native";
import { FormSheet } from "react-native-screens";
import { useResolveClassNames } from "uniwind";

/** A grab handle only, sized to its content, for short action sheets. VoiceOver reads `title` as its name. */
export function AvalonPlainSheet(props: {
  readonly title: string;
  readonly children: ReactNode;
  readonly onClose: () => void;
  /** Intercepts native back/dismiss when a sub-view is open inside the sheet. */
  readonly onBack?: () => void;
  readonly dismissDisabled?: boolean;
}) {
  const containerStyle = useResolveClassNames("bg-sheet");
  return (
    <FormSheet
      isOpen
      detents="fitToContents"
      prefersGrabberVisible
      preventNativeDismiss={props.dismissDisabled || props.onBack !== undefined}
      onNativeDismissPrevented={props.dismissDisabled ? undefined : props.onBack}
      nativeContainerStyle={containerStyle}
      onDismiss={props.onClose}
      onNativeDismiss={props.onClose}
    >
      <View
        collapsable={false}
        accessibilityViewIsModal
        accessibilityLabel={props.title}
        className="bg-sheet"
      >
        {props.children}
      </View>
    </FormSheet>
  );
}
