import { createContext, use, useRef, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import { useResolveClassNames } from "uniwind";

import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";

export interface AvalonChatSwipeAction {
  readonly id: string;
  readonly label: string;
  readonly icon: AppSymbolName;
  readonly onPress: () => void;
}

const ACTION_WIDTH = 76;
// The thread list's values: vertical pans fail to the list, and the spring settles without bounce.
const FAIL_OFFSET_Y: [number, number] = [-10, 10];
const SPRING = { damping: 26, mass: 0.7, overshootClamping: true, stiffness: 330 };

/** One list's rows: at most one shows its actions, and opening another closes it. */
export interface AvalonChatSwipeGroup {
  readonly opened: (row: SwipeableMethods) => void;
  readonly closed: (row: SwipeableMethods) => void;
  readonly closeOpen: () => void;
}

export function createAvalonChatSwipeGroup(): AvalonChatSwipeGroup {
  let open: SwipeableMethods | null = null;
  return {
    opened: (row) => {
      if (open !== null && open !== row) open.close();
      open = row;
    },
    closed: (row) => {
      if (open === row) open = null;
    },
    closeOpen: () => open?.close(),
  };
}

export const AvalonChatSwipeGroupContext = createContext<AvalonChatSwipeGroup | null>(null);

/**
 * A chat row that a swipe left opens to its actions. The swipe only shows them: nothing happens
 * until one is tapped, and a full swipe does nothing more. The same actions stay on the row's long
 * press and in its accessibility actions.
 */
export function AvalonChatSwipe(props: {
  readonly actions: ReadonlyArray<AvalonChatSwipeAction>;
  readonly children: ReactNode;
}) {
  const ref = useRef<SwipeableMethods | null>(null);
  const [revealed, setRevealed] = useState(false);
  const group = use(AvalonChatSwipeGroupContext);
  const screen = useResolveClassNames("bg-screen");
  const width = props.actions.length * ACTION_WIDTH;
  return (
    <ReanimatedSwipeable
      ref={ref}
      animationOptions={SPRING}
      childrenContainerStyle={screen}
      containerStyle={screen}
      dragOffsetFromRight={-8}
      failOffsetY={FAIL_OFFSET_Y}
      friction={1}
      overshootRight={false}
      rightThreshold={width * 0.42}
      onSwipeableOpenStartDrag={() => setRevealed(true)}
      onSwipeableWillOpen={() => {
        setRevealed(true);
        if (ref.current !== null) group?.opened(ref.current);
      }}
      onSwipeableClose={() => {
        setRevealed(false);
        if (ref.current !== null) group?.closed(ref.current);
      }}
      renderRightActions={(_progress, _translation, methods) => (
        <View className="flex-row" style={{ width }}>
          {revealed &&
            props.actions.map((action) => (
              <Pressable
                key={action.id}
                accessibilityRole="button"
                accessibilityLabel={action.label}
                onPress={() => {
                  methods.close();
                  action.onPress();
                }}
                className="h-full items-center justify-center gap-0.5 px-1"
                style={({ pressed }) => ({ width: ACTION_WIDTH, opacity: pressed ? 0.72 : 1 })}
              >
                <View className="size-8 items-center justify-center rounded-full bg-secondary">
                  <SymbolView
                    name={action.icon}
                    size={15}
                    tintColorClassName="accent-secondary-foreground"
                    type="monochrome"
                  />
                </View>
                <Text
                  // Two lines and the icon just fit the shortest row; the full label is always spoken.
                  numberOfLines={2}
                  maxFontSizeMultiplier={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.85}
                  className="text-center text-3xs font-t3-medium text-foreground-muted"
                >
                  {action.label}
                </Text>
              </Pressable>
            ))}
        </View>
      )}
    >
      {props.children}
    </ReanimatedSwipeable>
  );
}
