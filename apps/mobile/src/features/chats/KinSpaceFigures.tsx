import { kinSpaceBlockTitle } from "@t3tools/client-runtime/kin/kinSpace";
import { kinSpaceFigureCanFocus } from "@t3tools/client-runtime/kin/kinSpaceBlocks";
import { useSpaceFocus } from "@t3tools/client-runtime/kin/react/kinSpaceFocus";
import type { KinSpaceContainer } from "@t3tools/contracts";
import { Pressable, ScrollView, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { figureValues } from "./KinSpaceValues";
import type { KinSpaceKit } from "./state/kinSpaceKit";

export function KinSpaceFigures({
  kit,
  block,
}: {
  readonly kit: KinSpaceKit;
  readonly block: KinSpaceContainer;
}) {
  const controls = useSpaceFocus();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 8 }}
    >
      {block.blocks.map((part) => {
        if (part.hidden || part.type !== "figure") return null;
        const list = kit.view.lists.find((one) => one.list === part.source.list);
        const value = list && figureValues(kit, part, list)?.value;
        if (value == null) return null;
        const name = kinSpaceBlockTitle(part);
        const canFocus =
          controls !== null && kinSpaceFigureCanFocus(kit.view.body, part, kit.param);
        const selected = canFocus && controls.active(part.source);
        const late =
          value !== "0" && part.source.where?.some((w) => w.op === "before" && w.value === "today");
        const content = (
          <>
            <Text
              textRole="footnote"
              className={selected ? "text-primary" : "text-foreground-muted"}
            >
              {name}
            </Text>
            <Text
              textRole="footnote"
              className={late ? "font-t3-medium text-danger-foreground" : "font-t3-medium"}
            >
              {value}
            </Text>
          </>
        );
        if (!canFocus) {
          return (
            <View
              key={part.id}
              accessible
              accessibilityLabel={name + ": " + value}
              className="min-h-[44px] flex-row items-center gap-2 rounded-full bg-foreground/5 px-3"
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
            accessibilityState={{ selected }}
            onPress={() => controls.select(part.source)}
            className={`min-h-[44px] flex-row items-center gap-2 rounded-full px-3 active:opacity-70 ${selected ? "bg-primary/10" : "bg-foreground/5"}`}
          >
            {content}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
