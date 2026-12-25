import type { ReactNode } from "react";
import {
  Platform,
  Pressable,
  useWindowDimensions,
  View,
  type AccessibilityActionInfo,
} from "react-native";
import { useResolveClassNames } from "uniwind";

import { cn } from "../../lib/cn";
import { SymbolView } from "./AppSymbol";
import { AppText as Text } from "./AppText";
import { IconButton } from "./IconButton";
import { LevelMark, type LevelMarkProps } from "./LevelMark";
import { LIST_SECTION_RADIUS } from "./ListSection";
import { RowPressable } from "./RowPressable";

const LEAD_COLUMN = 48;

const TONES = {
  late: "text-danger-foreground",
  soon: "text-warning-foreground",
  quiet: "text-foreground-muted",
} as const;
export type RecordRowTone = keyof typeof TONES;

/** One row's share of a group's card, for a list too long to sit inside a `ListSection`. */
export function GroupSlice(props: {
  readonly first: boolean;
  readonly last: boolean;
  readonly children: ReactNode;
}) {
  const top = props.first ? LIST_SECTION_RADIUS : 0;
  const bottom = props.last ? LIST_SECTION_RADIUS : 0;
  return (
    <View
      className="overflow-hidden border-continuous bg-grouped-card"
      style={{
        borderTopLeftRadius: top,
        borderTopRightRadius: top,
        borderBottomLeftRadius: bottom,
        borderBottomRightRadius: bottom,
      }}
    >
      {props.children}
    </View>
  );
}

/** A group's name over its rows, and what it holds: the count, and the total where there is one. */
export function GroupHeading(props: {
  readonly title: string;
  readonly detail?: string | undefined;
  readonly accessibilityLabel?: string;
  /** Opens all of the group, which only its first rows stand for here. */
  readonly onPress?: (() => void) | undefined;
}) {
  if (props.onPress !== undefined)
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          props.accessibilityLabel ?? [props.title, props.detail].filter(Boolean).join(", ")
        }
        onPress={props.onPress}
        className="min-h-11 flex-row items-center gap-3 px-2 active:opacity-60 android:min-h-12 android:px-4"
      >
        <Text textRole="body" className="min-w-0 flex-1 font-t3-semibold text-foreground">
          {props.title}
        </Text>
        {props.detail ? (
          <Text textRole="footnote" className="tabular-nums text-foreground-muted">
            {props.detail}
          </Text>
        ) : null}
        <SymbolView name="chevron.right" size={13} tintColorClassName="accent-chevron" />
      </Pressable>
    );
  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={
        props.accessibilityLabel ?? [props.title, props.detail].filter(Boolean).join(", ")
      }
      className="flex-row items-baseline justify-between gap-3 px-2 android:px-4"
    >
      <Text textRole="footnote" className="shrink font-t3-medium text-foreground-muted">
        {props.title}
      </Text>
      {props.detail ? (
        <Text textRole="footnote" className="tabular-nums text-foreground-muted">
          {props.detail}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * One record in a list: what leads it, its title on at most two lines, one quiet line, and its
 * amount, which is never cut. A tick beside it is a button of its own.
 */
export function RecordRow(props: {
  readonly title: string;
  /** Everything the row says, as one sentence for VoiceOver and TalkBack. */
  readonly accessibilityLabel: string;
  /** A button in the first column, such as a tick. */
  readonly tick?: ReactNode;
  /** A mark that is part of the row, such as a face; read out in the row's own sentence. */
  readonly lead?: ReactNode;
  /** A date or a time before the title. */
  readonly when?: string | undefined;
  /** The one coloured word, before the quiet line. */
  readonly mark?: { readonly text: string; readonly tone: RecordRowTone } | undefined;
  readonly line?: string | undefined;
  readonly amount?: string | undefined;
  readonly level?: LevelMarkProps | undefined;
  /** Finished, so it reads quieter than what is left to do. */
  readonly done?: boolean;
  /** Still being saved. The row keeps its width, so nothing in it wraps again. */
  readonly busy?: boolean;
  /** A line above it, from the row before. */
  readonly separated?: boolean;
  readonly onPress?: (() => void) | undefined;
  readonly onLongPress?: (() => void) | undefined;
  /** A button at the row's end that lists what can be done to it. */
  readonly more?: { readonly label: string; readonly onPress: () => void } | undefined;
  /** The row's moves, offered by the screen reader itself. */
  readonly actions?: ReadonlyArray<AccessibilityActionInfo>;
  readonly onAction?: (name: string) => void;
}) {
  const { fontScale } = useWindowDimensions();
  const ripple = useResolveClassNames("bg-subtle-strong");
  const grows = fontScale > 1;
  const stacks = fontScale >= 1.3;
  const { mark, line } = props;
  const when = props.when ? (
    <Text
      textRole="footnote"
      className={cn("tabular-nums text-foreground-muted", !stacks && "min-w-12 pt-0.5")}
    >
      {props.when}
    </Text>
  ) : null;
  const amount = props.amount ? (
    <Text
      textRole="body"
      className={cn(
        "font-t3-medium tabular-nums",
        !stacks && "shrink-0",
        props.done ? "text-foreground-muted" : "text-foreground",
      )}
    >
      {props.amount}
    </Text>
  ) : null;
  const body = (
    <View
      className={cn(
        "min-h-12 gap-1 py-3 pe-4 android:min-h-14",
        props.tick ? "ps-0" : "ps-4",
        !stacks && "flex-row items-start gap-3",
        props.busy && "opacity-60",
      )}
    >
      {when}
      {props.lead ? (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          className="min-h-6 min-w-6 items-center justify-center self-start"
        >
          {props.lead}
        </View>
      ) : null}
      <View className={cn("min-w-0 gap-1", !stacks && "flex-1")}>
        <Text
          textRole="body"
          numberOfLines={grows ? undefined : 2}
          className={props.done ? "text-foreground-muted" : "text-foreground"}
        >
          {props.title}
        </Text>
        {mark || line ? (
          <Text
            textRole="footnote"
            numberOfLines={grows ? undefined : 2}
            className="text-foreground-muted"
          >
            {mark ? (
              <Text textRole="footnote" className={cn("font-t3-medium", TONES[mark.tone])}>
                {mark.text}
              </Text>
            ) : null}
            {mark && line ? ` · ${line}` : line}
          </Text>
        ) : null}
        {props.level ? <LevelMark {...props.level} /> : null}
      </View>
      {amount}
    </View>
  );
  const row =
    props.onPress === undefined ? (
      <View accessible accessibilityLabel={props.accessibilityLabel}>
        {body}
      </View>
    ) : (
      <RowPressable
        accessibilityRole="button"
        accessibilityLabel={props.accessibilityLabel}
        accessibilityState={{ busy: Boolean(props.busy) }}
        accessibilityActions={props.actions}
        onAccessibilityAction={(event) => props.onAction?.(event.nativeEvent.actionName)}
        onPress={props.onPress}
        onLongPress={props.onLongPress}
        android_ripple={{ color: ripple.backgroundColor }}
        unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
        className="bg-grouped-card"
      >
        {body}
      </RowPressable>
    );
  return (
    <>
      {props.separated ? (
        <View
          className="h-px bg-border-subtle"
          style={{ marginStart: props.tick ? LEAD_COLUMN : 16 }}
        />
      ) : null}
      {props.tick || props.more ? (
        <View className="flex-row items-start">
          {props.tick ? (
            <View className="items-center" style={{ width: LEAD_COLUMN }}>
              {props.tick}
            </View>
          ) : null}
          <View className="min-w-0 flex-1">{row}</View>
          {props.more ? (
            <IconButton
              icon="ellipsis"
              accessibilityLabel={props.more.label}
              onPress={props.more.onPress}
            />
          ) : null}
        </View>
      ) : (
        row
      )}
    </>
  );
}
