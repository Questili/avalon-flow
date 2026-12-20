import { useState, type RefObject } from "react";
import { Pressable, TextInput, type TextInputInstance, View } from "react-native";

import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { SymbolView } from "./AppSymbol";
import { GlassSurface } from "./GlassSurface";
import { useAndroidControlSizing } from "./useAndroidControlSizing";

export interface SearchFieldProps {
  readonly autoFocus?: boolean;
  readonly inputRef: RefObject<TextInputInstance | null>;
  readonly accessibilityLabel: string;
  readonly clearAccessibilityLabel: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  readonly onSubmit?: () => void;
  readonly onClear?: () => void;
}

export function SearchField({
  inputRef,
  autoFocus = true,
  accessibilityLabel,
  clearAccessibilityLabel,
  placeholder,
  value,
  onChangeText,
  onSubmit,
  onClear,
}: SearchFieldProps) {
  const { scale, mediumIconSize } = useAndroidControlSizing();
  // The owner's query can reach this field several commits after a keystroke. Show the native
  // text locally and skip `value`s this field sent itself, so a late one cannot rewrite the field.
  const [field, setField] = useState({ text: value, value, sent: [] as string[] });
  if (field.value !== value) {
    const echo = field.sent.indexOf(value);
    setField(
      echo === -1
        ? { text: value, value, sent: [] }
        : { text: field.text, value, sent: field.sent.slice(echo + 1) },
    );
  }
  const changeText = (text: string) => {
    setField((current) => ({ ...current, text, sent: [...current.sent, text] }));
    onChangeText(text);
  };
  const minHeight = Math.max(44, 42 * scale);
  const pillStyle = {
    minHeight,
    gap: 8 * scale,
    paddingHorizontal: 12 * scale,
  };
  const content = (
    <>
      <SymbolView
        name="magnifyingglass"
        size={mediumIconSize}
        tintColorClassName="accent-foreground-muted"
      />
      <TextInput
        ref={inputRef}
        accessibilityLabel={accessibilityLabel}
        autoFocus={autoFocus}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        textAlignVertical="center"
        placeholder={placeholder}
        placeholderTextColorClassName="accent-placeholder"
        selectionColorClassName="accent-focus/32"
        cursorColorClassName="accent-focus"
        selectionHandleColorClassName="accent-focus"
        className="min-w-0 flex-1 font-sans text-foreground"
        style={{ fontSize: 16 * scale, minHeight, paddingVertical: 0 }}
        value={field.text}
        onChangeText={changeText}
        onSubmitEditing={onSubmit}
      />
      {field.text.length > 0 ? (
        <Pressable
          accessibilityLabel={clearAccessibilityLabel}
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => {
            onClear?.();
            changeText("");
            inputRef.current?.focus();
          }}
        >
          <SymbolView
            name="xmark.circle.fill"
            size={mediumIconSize}
            tintColorClassName="accent-foreground-muted"
          />
        </Pressable>
      ) : null}
    </>
  );

  if (NATIVE_LIQUID_GLASS_SUPPORTED) {
    return (
      <GlassSurface
        chrome="none"
        glassEffectStyle="regular"
        className="min-w-0 flex-1 flex-row items-center rounded-full"
        style={{ ...pillStyle, borderRadius: 9999 }}
      >
        {content}
      </GlassSurface>
    );
  }

  return (
    <View className="min-w-0 flex-1 flex-row items-center rounded-full bg-subtle" style={pillStyle}>
      {content}
    </View>
  );
}
