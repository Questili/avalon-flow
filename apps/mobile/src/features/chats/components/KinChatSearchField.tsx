import { useIsFocused } from "@react-navigation/native";
import { useEffect, useEffectEvent, useRef } from "react";
import type { SearchBarCommands } from "react-native-screens";

import { AppBar } from "../../../components/ui/AppBar";
import type { AppBarProps } from "../../../components/ui/AppBar.types";

export interface KinChatSearchFieldProps {
  readonly header: AppBarProps | undefined;
  readonly value: string;
  readonly placeholder: string;
  readonly onChangeText: (text: string) => void;
  readonly onCancel: () => void;
  readonly screenReader: boolean;
}

export function KinChatSearchField({
  header,
  value,
  placeholder,
  onChangeText,
  screenReader,
}: KinChatSearchFieldProps) {
  const ref = useRef<SearchBarCommands>(null);
  const focused = useIsFocused();
  const restore = useEffectEvent(() => {
    ref.current?.setText(value);
    if (value) ref.current?.setActive(true);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- UIKit clears its field on push and shares a controller when switching tabs
  useEffect(() => {
    if (!focused) return;
    const frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  }, [focused]);
  if (!header) return null;
  return (
    <AppBar
      {...header}
      search={{
        ios: { ref, hideWhenScrolling: !screenReader && !value },
        placement: "top",
        compactToolbar: false,
        mode: "inline",
        value,
        placeholder,
        onChangeText,
      }}
    />
  );
}
