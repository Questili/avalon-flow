import {
  RNHostView,
  Shape,
  Text,
  TextField,
  type TextFieldRef,
  useNativeState,
} from "@expo/ui/jetpack-compose";
import { fillMaxWidth, semantics } from "@expo/ui/jetpack-compose/modifiers";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useRef } from "react";
import { View } from "react-native";

import type { AppBarSearch } from "../../../components/ui/AppBar.types";
import { NativeThemeHost } from "../../../components/ui/NativeThemeHost.android";
import { ScreenHeaderButton } from "../../../components/ui/ScreenHeaderButton.android";
import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import { useToolbarLayout } from "../../../components/ui/useToolbarLayout";
import { useScaledTextRole } from "../../settings/appearance/useScaledTextRole";

const pill = Shape.Pill;

export function action(
  placement: AppBarSearch["placement"],
  accessibilityLabel: string,
  onPress: () => void,
) {
  return {
    accessibilityLabel,
    icon: "magnifyingglass" as const,
    onPress,
    primary: placement === "top",
  };
}

export function Field({
  search,
  onClose,
}: {
  readonly search: AppBarSearch;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { height, paddingTop, paddingBottom } = useToolbarLayout();
  const { buttonSize } = useAndroidControlSizing();
  const { value, onChangeText, onClear, onSubmit, placeholder } = search;
  const input = useRef<TextFieldRef>(null);
  const text = useNativeState(value);
  const selection = useNativeState({ start: value.length, end: value.length });
  const typography = useScaledTextRole("body");
  const sent = useRef<string[]>([]);
  const change = (query: string) => {
    sent.current.push(query);
    onChangeText(query);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restore outside queries in Compose without replaying late commits over newer keystrokes
  useLayoutEffect(() => {
    const echo = sent.current.indexOf(value);
    if (echo !== -1) {
      sent.current.splice(0, echo + 1);
    } else {
      sent.current = [];
      if (text.get() !== value) void input.current?.setText(value);
    }
  }, [text, value]);

  const close = () => {
    void input.current?.blur();
    onClose();
  };
  return (
    <View
      className="border-b border-header-border bg-header"
      style={{ paddingTop, paddingBottom, paddingLeft: 4, paddingRight: 12 }}
    >
      <View className="flex-row items-center gap-1" style={{ minHeight: height }}>
        <ScreenHeaderButton
          accessibilityLabel={search.closeAccessibilityLabel ?? gt`Close search`}
          icon="arrow.left"
          onPress={close}
        />
        <NativeThemeHost
          ignoreSafeAreaKeyboardInsets
          matchContents={{ vertical: true }}
          style={{ flex: 1 }}
        >
          <TextField
            ref={input}
            autoFocus
            singleLine
            value={text}
            selection={selection}
            textStyle={typography}
            shape={pill({})}
            colors={{
              focusedIndicatorColor: "transparent",
              unfocusedIndicatorColor: "transparent",
            }}
            modifiers={[
              fillMaxWidth(),
              semantics({ contentDescription: search.accessibilityLabel ?? placeholder }),
            ]}
            keyboardOptions={{ imeAction: "search", autoCorrectEnabled: false }}
            keyboardActions={{
              onSearch: () => {
                void input.current?.blur();
                onSubmit?.();
              },
            }}
            onValueChange={change}
          >
            <TextField.Placeholder>
              <Text style={typography} maxLines={1} overflow="ellipsis">
                {placeholder}
              </Text>
            </TextField.Placeholder>
            {/* A late slot misses the first edit. A zero-sized RN host takes the whole field. */}
            <TextField.TrailingIcon>
              <RNHostView matchContents>
                <View style={{ width: buttonSize, height: buttonSize }}>
                  {value.length > 0 ? (
                    <ScreenHeaderButton
                      accessibilityLabel={search.clearAccessibilityLabel ?? gt`Clear search`}
                      icon="xmark"
                      onPress={() => {
                        change("");
                        onClear?.();
                        void input.current?.setText("");
                        void input.current?.focus();
                      }}
                    />
                  ) : null}
                </View>
              </RNHostView>
            </TextField.TrailingIcon>
          </TextField>
        </NativeThemeHost>
      </View>
    </View>
  );
}
