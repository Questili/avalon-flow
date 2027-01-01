import {
  use,
  useRef,
  useState,
  type ComponentProps,
  type ComponentRef,
  type ReactNode,
  type RefObject,
} from "react";
import { TextInput, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { AvalonFeedReveal } from "../components/avalonFeedReveal";
import { avalonKeyboardUp } from "../components/avalonKeyboardUp";

/** A labelled field on a card, kept above the keyboard while it is typed in and grows. */
export function AvalonCardField({
  label,
  className,
  inputClassName,
  area,
  children,
  ...input
}: Omit<ComponentProps<typeof TextInput>, "children"> & {
  readonly label: string;
  readonly className: string;
  readonly inputClassName: string;
  /** What is kept in view with it, such as a line beside it; the field alone when left out. */
  readonly area?: RefObject<ComponentRef<typeof View> | null> | undefined;
  /** Under the input, such as its format or what is wrong with it. */
  readonly children?: ReactNode;
}) {
  const reveal = use(AvalonFeedReveal);
  const box = useRef<ComponentRef<typeof View>>(null);
  const [typing, setTyping] = useState(false);
  const show = () => {
    const target = area?.current ?? box.current;
    if (target !== null) reveal(target);
  };
  return (
    <View ref={box} className={className} onLayout={typing ? show : undefined}>
      <Text textRole="caption" className="text-foreground-muted">
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        {...input}
        onFocus={() => {
          setTyping(true);
          show();
          avalonKeyboardUp();
        }}
        onBlur={() => setTyping(false)}
        className={inputClassName}
        // iOS sets a single line at the foot of its line height, below the label beside it.
        style={input.multiline ? undefined : { lineHeight: undefined }}
      />
      {children}
    </View>
  );
}
