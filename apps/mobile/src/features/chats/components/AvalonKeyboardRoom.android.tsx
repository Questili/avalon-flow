import { use, type ReactNode } from "react";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";

import { BottomSheetContext } from "../../../components/ui/BottomSheetContext";

/**
 * Android draws the keyboard over the page and has no scroll view inset for it, so the page ends
 * above it. A sheet rises over the keyboard by itself.
 */
export function AvalonKeyboardRoom(props: { readonly children: ReactNode }) {
  if (use(BottomSheetContext)) return props.children;
  return (
    <KeyboardAvoidingView automaticOffset behavior="padding" className="flex-1">
      {props.children}
    </KeyboardAvoidingView>
  );
}
