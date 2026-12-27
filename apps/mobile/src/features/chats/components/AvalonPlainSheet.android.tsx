import type { ReactNode } from "react";
import { View } from "react-native";
import { FormSheet } from "react-native-screens";
import { useResolveClassNames } from "uniwind";

import { RoutedFormSheetContext } from "../../../components/ui/RoutedFormSheetContext";
import { useAvalonSheetCover } from "../../../lib/avalonSheetCover";

export function AvalonPlainSheet(props: {
  readonly title: string;
  readonly children: ReactNode;
  readonly onClose: () => void;
  /** Intercepts Android BottomSheetDialog back/dismiss when a sub-view is open inside the sheet. */
  readonly onBack?: () => void;
  readonly dismissDisabled?: boolean;
}) {
  const containerStyle = useResolveClassNames("bg-header");
  useAvalonSheetCover(true);
  return (
    <FormSheet
      isOpen
      detents="fitToContents"
      prefersGrabberVisible={false}
      // Back and swipe-dismiss leave the sheet's sub-view before dismissing the BottomSheetDialog.
      preventNativeDismiss={props.dismissDisabled || props.onBack !== undefined}
      onNativeDismissPrevented={props.dismissDisabled ? undefined : props.onBack}
      nativeContainerStyle={containerStyle}
      onDismiss={props.onClose}
      onNativeDismiss={props.onClose}
    >
      <RoutedFormSheetContext value={false}>
        <View collapsable={false} accessibilityLabel={props.title} className="bg-header pt-4">
          <View
            pointerEvents="none"
            className="absolute top-1 h-1 w-8 self-center rounded-full bg-header-foreground/40"
          />
          {props.children}
        </View>
      </RoutedFormSheetContext>
    </FormSheet>
  );
}
