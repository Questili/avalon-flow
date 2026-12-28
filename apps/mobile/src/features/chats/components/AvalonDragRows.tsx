import * as Haptics from "expo-haptics";
import { type ReactNode, useRef, useState } from "react";
import Reanimated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { cn } from "../../../lib/cn";
import { SettingsDragHandle } from "../../settings/components/SettingsDragHandle";

const ROW_HEIGHT = 56;
const SPRING = { damping: 24, stiffness: 280 } as const;

interface Drag {
  readonly from: number;
  readonly to: number;
  readonly height: number;
}

/**
 * Rows a person puts in order by dragging the handle `renderRow` is given, or by VoiceOver's actions on
 * it. Rows can be of different heights; `renderRow` draws everything but the card behind it.
 */
export function AvalonDragRows<A>(props: {
  readonly items: ReadonlyArray<A>;
  readonly keyOf: (item: A) => string;
  readonly titleOf: (item: A) => string;
  readonly disabled: boolean;
  readonly className?: string;
  readonly renderRow: (item: A, index: number, handle: ReactNode) => ReactNode;
  readonly onMove: (from: number, to: number) => void;
}) {
  const { items, keyOf, disabled, onMove } = props;
  const heights = useRef(new Map<string, number>());
  const dragY = useSharedValue(0);
  const [drag, setDrag] = useState<Drag | null>(null);

  const heightAt = (index: number) => {
    const item = items[index];
    return item === undefined ? null : (heights.current.get(keyOf(item)) ?? ROW_HEIGHT);
  };
  /** Where a row dragged this far lands: past each neighbour it covers half of. */
  const landing = (from: number, dy: number) => {
    const way = dy < 0 ? -1 : 1;
    let to = from;
    let left = Math.abs(dy);
    let next = heightAt(to + way);
    while (next !== null && left >= next / 2) {
      left -= next;
      to += way;
      next = heightAt(to + way);
    }
    return to;
  };

  return items.map((item, index) => {
    const key = keyOf(item);
    const shift =
      drag === null || drag.from === index
        ? 0
        : drag.from < index && drag.to >= index
          ? -drag.height
          : drag.from > index && drag.to <= index
            ? drag.height
            : 0;
    return (
      <DragRow
        key={key}
        className={props.className}
        dragging={drag !== null}
        dragged={drag?.from === index}
        shift={shift}
        dragY={dragY}
        onHeight={(height) => heights.current.set(key, height)}
      >
        {props.renderRow(
          item,
          index,
          items.length < 2 || disabled ? null : (
            <SettingsDragHandle
              title={props.titleOf(item)}
              canMoveUp={index > 0}
              canMoveDown={index < items.length - 1}
              onStart={() => {
                dragY.set(0);
                setDrag({ from: index, to: index, height: heightAt(index) ?? ROW_HEIGHT });
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              }}
              onMove={(dy) => {
                dragY.set(dy);
                const to = landing(index, dy);
                if (drag === null || drag.to === to) return;
                void Haptics.selectionAsync();
                setDrag({ ...drag, to });
              }}
              onEnd={(dy, cancelled) => {
                dragY.set(0);
                setDrag(null);
                const to = landing(index, dy);
                if (drag !== null && !cancelled && to !== index) onMove(index, to);
              }}
              onStep={(way) => onMove(index, index + (way === "up" ? -1 : 1))}
            />
          ),
        )}
      </DragRow>
    );
  });
}

function DragRow(props: {
  readonly className: string | undefined;
  readonly dragging: boolean;
  readonly dragged: boolean;
  readonly shift: number;
  readonly dragY: ReturnType<typeof useSharedValue<number>>;
  readonly onHeight: (height: number) => void;
  readonly children: ReactNode;
}) {
  const { dragging, dragged, shift, dragY } = props;
  const style = useAnimatedStyle(
    () =>
      dragged
        ? {
            transform: [{ translateY: dragY.value }, { scale: withSpring(1.02, SPRING) }],
            zIndex: 10,
            elevation: 8,
          }
        : {
            // A dropped row is already in its new place, so nothing springs back to it.
            transform: [{ translateY: dragging ? withSpring(shift, SPRING) : 0 }, { scale: 1 }],
            zIndex: 0,
            elevation: 0,
          },
    [dragging, dragged, shift],
  );
  return (
    <Reanimated.View
      style={style}
      onLayout={({ nativeEvent }) => props.onHeight(nativeEvent.layout.height)}
      className={cn(
        "flex-row items-center bg-grouped-card",
        dragged && "shadow-md",
        props.className,
      )}
    >
      {props.children}
    </Reanimated.View>
  );
}
