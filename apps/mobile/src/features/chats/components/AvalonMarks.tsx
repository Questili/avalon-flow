import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";

const BADGE_TONES = {
  neutral: {
    fill: "bg-adaptive-neutral-500-a10-a16",
    text: "text-adaptive-zinc-600-300",
    icon: "accent-icon-muted",
  },
  ok: {
    fill: "bg-adaptive-emerald-500-a12-a16",
    text: "text-adaptive-emerald-700-300",
    icon: "accent-adaptive-emerald-600-400",
  },
  warning: {
    fill: "bg-warning",
    text: "text-warning-foreground",
    icon: "accent-warning-foreground",
  },
} as const;

/** A count or a state with its icon on a tinted pill. With `onPress` it leads somewhere. */
export function AvalonBadge(props: {
  readonly tone?: keyof typeof BADGE_TONES;
  readonly icon?: AppSymbolName | undefined;
  readonly label: string;
  readonly expanded?: boolean;
  readonly disabled?: boolean;
  readonly onPress?: () => void;
}) {
  const { icon, onPress } = props;
  const tone = BADGE_TONES[props.tone ?? "neutral"];
  const pill = (
    <View className={cn("flex-row items-center gap-1 rounded-2xl px-2.5 py-1", tone.fill)}>
      {icon === undefined ? null : (
        <SymbolView name={icon} size={13} tintColorClassName={tone.icon} type="monochrome" />
      )}
      <AppText textRole="caption" className={cn("shrink font-t3-medium", tone.text)}>
        {props.label}
      </AppText>
    </View>
  );
  if (onPress === undefined) return pill;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{
        disabled: props.disabled === true,
        ...(props.expanded === undefined ? {} : { expanded: props.expanded }),
      }}
      disabled={props.disabled}
      onPress={onPress}
      hitSlop={10}
      className="active:opacity-70"
    >
      {pill}
    </Pressable>
  );
}

export type AvalonDotTone = "ok" | "warning" | "danger" | "off";

const DOT_TONES: Record<AvalonDotTone, string> = {
  ok: "bg-adaptive-emerald-600-400",
  warning: "bg-warning-foreground",
  danger: "bg-danger-foreground",
  off: "bg-icon-muted",
};

/** How something is, as a colour. The words beside it say the same, so it is decoration. */
export function AvalonDot(props: { readonly tone: AvalonDotTone }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className={cn("size-2.5 rounded-full", DOT_TONES[props.tone])}
    />
  );
}

/** A mark, such as a service's logo, with its state as a dot on its corner. */
export function AvalonMarkWithDot(props: {
  readonly tone: AvalonDotTone;
  readonly children: ReactNode;
}) {
  return (
    <View>
      {props.children}
      <View className="absolute -bottom-1 -right-1 rounded-full bg-grouped-card p-0.5">
        <AvalonDot tone={props.tone} />
      </View>
    </View>
  );
}
