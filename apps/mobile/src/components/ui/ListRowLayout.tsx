import type { ReactNode } from "react";
import { Platform, useWindowDimensions, View } from "react-native";

import { avalonWholeWords } from "../../features/chats/components/avalonTextGrows";
import { cn } from "../../lib/cn";
import { AppText } from "./AppText";
import { SymbolView, type AppSymbolName } from "./AppSymbol";

export type RowTone = "good" | "danger" | "warning" | "muted";

export const ROW_TONE_CLASS_NAMES = {
  good: "text-adaptive-emerald-700-300",
  danger: "text-danger-foreground",
  warning: "text-warning-foreground",
  muted: "text-foreground-muted",
} as const satisfies Record<RowTone, string>;

export interface ListRowContentProps {
  readonly icon?: AppSymbolName;
  /** Drawn in the icon column for marks a single symbol can't express. */
  readonly leading?: ReactNode;
  /** Right before the label, such as a status dot. */
  readonly mark?: ReactNode;
  /** In place of the icon, for a bigger mark such as a machine's tile. */
  readonly tile?: ReactNode;
  readonly label: string;
  readonly description?: string;
  /** The description's color, where it says how something is. */
  readonly descriptionTone?: RowTone;
  /** Why the row's last action failed, in the failure color. */
  readonly problem?: string | undefined;
  readonly detail?: string;
  readonly detailTone?: RowTone;
  /** Rich secondary content under the description, such as scores with emphasized values. */
  readonly meta?: ReactNode;
  readonly disabled?: boolean;
  /** Drawn as disabled while it can still be pressed. */
  readonly dimmed?: boolean;
  /** Keeps what is under the label to one line, for a row that shows all of it when tapped. */
  readonly oneLine?: boolean;
  /** Where a trailing `detail` too long for the row is cut; a name reads best cut at its end. */
  readonly detailEllipsizeMode?: "middle" | "tail";
  /** Said whole after `detail`, which is cut at its end first: "<name>… · Connected". */
  readonly detailEnd?: string;
  /** Above the default text size, shrinks the label rather than break a word across lines. */
  readonly labelWholeWords?: boolean;
}

export function ListRowLayout({
  icon,
  leading,
  mark,
  tile,
  label,
  description,
  descriptionTone = "muted",
  problem,
  detail,
  detailTone = "muted",
  meta,
  disabled,
  dimmed,
  oneLine,
  detailEllipsizeMode = "middle",
  detailEnd,
  labelWholeWords,
  accessory,
  tone = "default",
}: ListRowContentProps & {
  readonly accessory?: ReactNode;
  readonly tone?: "default" | "accent" | "danger";
}) {
  const { fontScale } = useWindowDimensions();
  const stackDetail = fontScale >= 1.5;
  return (
    <View
      // Dimming would add and drop this view on Android, moving its children, which crashes a page being closed.
      collapsable={Platform.OS !== "android"}
      className={cn(
        "min-h-14 flex-row items-center gap-3 px-4 py-3",
        (description || problem) && "min-h-18",
        (disabled || dimmed) && "opacity-45",
      )}
    >
      {tile ? (
        tile
      ) : icon ? (
        <View className="size-6 items-center justify-center">
          <SymbolView
            name={icon}
            size={Platform.OS === "android" ? 24 : 22}
            tintColorClassName={
              tone === "danger"
                ? "accent-danger-foreground"
                : tone === "accent"
                  ? "accent-primary-text"
                  : "accent-icon"
            }
            type="monochrome"
            weight="regular"
          />
        </View>
      ) : leading ? (
        <View className="size-6 items-center justify-center">{leading}</View>
      ) : null}
      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row items-center gap-1.5">
          {mark}
          <AppText
            textRole="body"
            className={cn(
              "shrink",
              tone === "danger"
                ? "text-danger-foreground"
                : tone === "accent"
                  ? "text-primary-text"
                  : "text-foreground",
            )}
            {...(oneLine
              ? { numberOfLines: 1 }
              : avalonWholeWords(label, labelWholeWords === true && fontScale > 1))}
          >
            {label}
          </AppText>
        </View>
        {description ? (
          <AppText
            textRole="footnote"
            className={ROW_TONE_CLASS_NAMES[descriptionTone]}
            numberOfLines={oneLine ? 1 : undefined}
          >
            {description}
          </AppText>
        ) : null}
        {problem ? (
          <AppText
            textRole="footnote"
            className="text-danger-foreground"
            numberOfLines={oneLine ? 1 : undefined}
          >
            {problem}
          </AppText>
        ) : null}
        {meta}
        {detail && stackDetail ? (
          <AppText textRole="footnote" className={ROW_TONE_CLASS_NAMES[detailTone]}>
            {detailEnd === undefined ? detail : `${detail}${detailEnd}`}
          </AppText>
        ) : null}
      </View>
      {detail && !stackDetail && detailEnd !== undefined ? (
        <View className="max-w-[40%] shrink flex-row">
          <AppText
            textRole="footnote"
            className="shrink text-right text-foreground-muted"
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {detail}
          </AppText>
          <AppText textRole="footnote" className="text-foreground-muted" numberOfLines={1}>
            {detailEnd}
          </AppText>
        </View>
      ) : detail && !stackDetail ? (
        <AppText
          textRole="footnote"
          className={cn("max-w-[40%] shrink text-right", ROW_TONE_CLASS_NAMES[detailTone])}
          numberOfLines={1}
          ellipsizeMode={detailEllipsizeMode}
        >
          {detail}
        </AppText>
      ) : null}
      {accessory}
    </View>
  );
}
