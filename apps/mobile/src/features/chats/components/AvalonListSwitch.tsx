import { useAtomValue } from "@effect/atom-react";
import {
  avalonInboxAttention,
  avalonSwitcherDot,
  avalonSwitcherLabel,
} from "@t3tools/client-runtime/avalon/avalonListSwitch";
import * as Atom from "effect/reactivity/Atom";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { avalonClient } from "../state/avalonClient";
import { useAvalonHost } from "../state/useAvalonHost";

const noInboxAtom = Atom.make(null);

/**
 * The brand mark as the switch from coding threads to Avalon chats (VISION, Surfaces). `children`
 * gets the mark's trailing glyph and dot to draw inside the brand, so they count toward its
 * width. Without an Avalon host the brand is drawn as it always was.
 */
export function AvalonListSwitch(props: {
  readonly onOpenAvalon: () => void;
  readonly children: (trailing: ReactNode) => ReactNode;
}) {
  const host = useAvalonHost();
  const hosted = host._tag === "host";
  const inbox = useAtomValue(
    hosted ? avalonClient.inbox({ environmentId: host.environmentId, input: {} }) : noInboxAtom,
  );
  if (!hosted) return props.children(null);
  const dot = avalonSwitcherDot(
    avalonInboxAttention(inbox?._tag === "Success" ? inbox.value.value : null),
  );
  const label = avalonSwitcherLabel(dot);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label.accessibilityLabel}
      hitSlop={10}
      onPress={props.onOpenAvalon}
      className="flex-row items-center active:opacity-60"
    >
      {props.children(
        <View className="flex-row items-center gap-1.5 pl-1">
          <SymbolView
            name="arrow.left.arrow.right"
            size={13}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
            weight="semibold"
          />
          {dot === null ? null : <View className="size-2 rounded-full bg-primary" />}
        </View>,
      )}
    </Pressable>
  );
}
