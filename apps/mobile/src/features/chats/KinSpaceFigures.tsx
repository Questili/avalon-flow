import { kinSpaceBlockTitle } from "@t3tools/client-runtime/kin/kinSpace";
import { kinSpaceFigureCanFocus } from "@t3tools/client-runtime/kin/kinSpaceBlocks";
import { useSpaceFocus } from "@t3tools/client-runtime/kin/react/kinSpaceFocus";
import type { KinSpaceContainer } from "@t3tools/contracts";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { figureValues } from "./KinSpaceValues";
import type { KinSpaceKit } from "./state/kinSpaceKit";

/** One figure in a summary row: its value, then what it is. */
export function KinFigureTile(props: {
  readonly name: string;
  readonly value: string;
  readonly late?: boolean;
  /** Replaces "name: value" for a screen reader. */
  readonly spoken?: string;
  readonly onPress?: () => void;
}) {
  const label = props.spoken ?? props.name + ": " + props.value;
  const content = (
    <>
      <Text
        textRole="body"
        className={
          props.late
            ? "font-t3-semibold tabular-nums text-danger-foreground"
            : "font-t3-semibold tabular-nums text-foreground"
        }
      >
        {props.value}
      </Text>
      <Text textRole="caption" className="text-foreground-muted">
        {props.name.replaceAll("-", "‑")}
      </Text>
    </>
  );
  if (props.onPress === undefined)
    return (
      <View
        accessible
        accessibilityLabel={label}
        className="min-h-[44px] min-w-[44px] grow shrink gap-0.5"
      >
        {content}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={props.onPress}
      className="min-h-[44px] min-w-[44px] grow shrink gap-0.5 active:opacity-60"
    >
      {content}
    </Pressable>
  );
}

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
        return (
          <KinFigureTile
            key={part.id}
            name={name}
            value={value}
            late={late === true}
            {...(canFocus ? { onPress: () => controls.select(part.source) } : {})}
          />
        );
      })}
    </View>
  );
}
