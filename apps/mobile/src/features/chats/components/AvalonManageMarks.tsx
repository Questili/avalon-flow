import { avalonWorkAvatar } from "@t3tools/client-runtime/avalon/avalonWork";
import { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { ComponentProps, ReactNode } from "react";
import { View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { RowPressable } from "../../../components/ui/RowPressable";
import { cn } from "../../../lib/cn";
import { AvalonAvatar } from "./AvalonAvatar";
import { AvalonBadge } from "./AvalonMarks";

/** A row that opens something, with where it stands on a badge at its end. */
export function AvalonBadgeRow(props: {
  readonly icon: AppSymbolName;
  readonly label: string;
  readonly said?: string | null;
  readonly tone?: ComponentProps<typeof AvalonBadge>["tone"];
  /** Drawn in place of what `said` says. */
  readonly badge?: ReactNode;
  readonly onPress: () => void;
}) {
  const { label, said = null } = props;
  return (
    <RowPressable
      accessibilityRole="button"
      accessibilityLabel={said === null ? label : `${label}, ${said}`}
      onPress={props.onPress}
      className="bg-grouped-card"
    >
      <ListRowLayout
        icon={props.icon}
        label={label}
        accessory={
          <View className="flex-row items-center gap-3">
            {props.badge ??
              (said === null ? null : <AvalonBadge tone={props.tone ?? "neutral"} label={said} />)}
            <SymbolView
              name="chevron.right"
              size={16}
              tintColorClassName="accent-chevron"
              type="monochrome"
              weight="semibold"
            />
          </View>
        }
      />
    </RowPressable>
  );
}

export const AVALON_FACES_SHOWN = 3;

/** The first few people as overlapping faces. */
export function AvalonFaces(props: { readonly people: ReadonlyArray<{ readonly id: string }> }) {
  return (
    <View className="flex-row">
      {props.people.slice(0, AVALON_FACES_SHOWN).map((one, at) => (
        <View key={one.id} className={cn("rounded-full bg-grouped-card p-0.5", at > 0 && "-ml-2")}>
          <AvalonAvatar
            avatar={avalonWorkAvatar({ _tag: "person", personId: AvalonPersonId.make(one.id) })}
            size="mini"
          />
        </View>
      ))}
    </View>
  );
}

/** The line down a list of moments, with this row's stop on it; `filled` marks the current one. */
export function AvalonTimelineRail(props: {
  readonly first: boolean;
  readonly last: boolean;
  readonly filled: boolean;
}) {
  return (
    <View
      className="w-3 items-center"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View className={cn("h-4.5 w-0.5", !props.first && "bg-border")} />
      <View
        className={cn(
          "size-3 rounded-full border-2",
          props.filled
            ? "border-adaptive-emerald-600-400 bg-adaptive-emerald-600-400"
            : "border-border bg-grouped-card",
        )}
      />
      <View className={cn("w-0.5 flex-1", !props.last && "bg-border")} />
    </View>
  );
}
