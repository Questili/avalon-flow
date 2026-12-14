import { kinSpaceBlockTitle } from "@t3tools/client-runtime/kin/kinSpace";
import { kinSpaceFigureCanFocus } from "@t3tools/client-runtime/kin/kinSpaceBlocks";
import { useSpaceFocus } from "@t3tools/client-runtime/kin/react/kinSpaceFocus";
import type { KinSpaceContainer } from "@t3tools/contracts";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { figureValues } from "./KinSpaceValues";
import type { KinSpaceKit } from "./state/kinSpaceKit";

/** A single summary row; tapping a number narrows its list. */
export function KinSpaceFigures({
  kit,
  block,
}: {
  readonly kit: KinSpaceKit;
  readonly block: KinSpaceContainer;
}) {
  const controls = useSpaceFocus();
  // These are whole-list figures. A scoped view shows its query or Clear in their place.
  if (controls?.focus) return null;
  return (
    <View className="flex-row gap-3">
      {block.blocks.map((part) => {
        if (part.hidden || part.type !== "figure") return null;
        const list = kit.view.lists.find((one) => one.list === part.source.list);
        const value = list && figureValues(kit, part, list)?.value;
        if (value == null) return null;
        const name = kinSpaceBlockTitle(part);
        const canFocus =
          controls !== null && kinSpaceFigureCanFocus(kit.view.body, part, kit.param);
        const late =
          value !== "0" && part.source.where?.some((w) => w.op === "before" && w.value === "today");
        const content = (
          <>
            <Text
              textRole="body"
              className={
                late
                  ? "font-t3-semibold tabular-nums text-danger-foreground"
                  : "font-t3-semibold tabular-nums text-foreground"
              }
            >
              {value}
            </Text>
            <Text textRole="caption" className="text-foreground-muted">
              {name.replaceAll("-", "‑")}
            </Text>
          </>
        );
        if (!canFocus) {
          return (
            <View
              key={part.id}
              accessible
              accessibilityLabel={name + ": " + value}
              className="min-h-[44px] min-w-[44px] grow shrink gap-0.5"
            >
              {content}
            </View>
          );
        }
        return (
          <Pressable
            key={part.id}
            accessibilityRole="button"
            accessibilityLabel={name + ": " + value}
            onPress={() => controls.select(part.source)}
            className="min-h-[44px] min-w-[44px] grow shrink gap-0.5 active:opacity-60"
          >
            {content}
          </Pressable>
        );
      })}
    </View>
  );
}
