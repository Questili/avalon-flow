import { useRef, type ComponentRef, type Ref } from "react";
import { Platform, Pressable, TextInput, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";
import { useAvalonTextStacks } from "./avalonTextGrows";

/** Android has no key for a minus or a comma on its decimal pad. */
const SIGNED = Platform.OS === "android" ? "numeric" : "decimal-pad";

/** One row of a column being typed: whose it is, and its box at the end. A tap anywhere types in it. */
export function AvalonColumnField(props: {
  readonly inputRef: Ref<ComponentRef<typeof TextInput>>;
  readonly label: string;
  readonly value: string;
  readonly unit?: string | undefined;
  readonly numeric: boolean;
  readonly disabled: boolean;
  readonly problem: string | null;
  readonly note: string | null;
  readonly separated: boolean;
  readonly last: boolean;
  readonly onFocus: () => void;
  readonly onNext: () => void;
  readonly onChangeText: (text: string) => void;
}) {
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const { inputRef, numeric } = props;
  const stacks = useAvalonTextStacks();
  return (
    <Pressable
      accessible={false}
      disabled={props.disabled}
      onPress={() => input.current?.focus()}
      className={cn("px-4 py-2", props.separated && "border-t border-separator")}
    >
      <View className={stacks ? "gap-2" : "min-h-11 flex-row items-center gap-3"}>
        <Text
          textRole="body"
          className={cn(
            "text-foreground",
            !stacks && "min-w-0 flex-1",
            props.disabled && "opacity-45",
          )}
        >
          {props.label}
        </Text>
        {props.unit === undefined ? null : (
          <Text
            textRole="footnote"
            className={cn("text-foreground-muted", props.disabled && "opacity-45")}
          >
            {props.unit}
          </Text>
        )}
        <TextInput
          ref={(node) => {
            input.current = node;
            if (typeof inputRef === "function") inputRef(node);
          }}
          accessibilityLabel={
            props.unit === undefined ? props.label : `${props.label}, ${props.unit}`
          }
          accessibilityHint={props.problem ?? undefined}
          value={props.value}
          editable={!props.disabled}
          // Several lines, so a pasted column keeps its rows; Return still only goes on.
          multiline
          scrollEnabled={false}
          submitBehavior="submit"
          returnKeyType={props.last ? "done" : "next"}
          keyboardType={numeric ? SIGNED : "default"}
          autoCorrect={!numeric}
          autoCapitalize={numeric ? "none" : "sentences"}
          selectTextOnFocus
          onFocus={props.onFocus}
          onSubmitEditing={props.onNext}
          onChangeText={props.onChangeText}
          className={cn(
            "min-h-11 rounded-xl border bg-input px-3 py-2.5 text-end font-sans text-base text-foreground",
            stacks ? "w-full" : numeric ? "w-28" : "w-1/2",
            props.problem === null ? "border-input-border" : "border-danger-foreground",
          )}
        />
      </View>
      {props.problem === null && props.note === null ? null : (
        <Text
          textRole="footnote"
          accessibilityLiveRegion="polite"
          className={cn(
            "pt-1 text-right",
            props.problem === null ? "text-foreground-muted" : "text-danger-foreground",
          )}
        >
          {props.problem ?? props.note}
        </Text>
      )}
    </Pressable>
  );
}
