import { useGT, useLocale } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Chip } from "../../../components/ui/Chip";
import { cn } from "../../../lib/cn";
import {
  avalonDaysOffPreset,
  avalonLocalizedWeekdays,
  avalonToggleWeekday,
  avalonWeekdaySchedulePreset,
} from "./avalonDateHelpers";
import { useAvalonTextGrows } from "./avalonTextGrows";

const WEEKDAYS = [1, 2, 3, 4, 5] as const;
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6] as const;
const WEEKENDS = [0, 6] as const;
const CIRCLE_MAX_FONT_SCALE = 1.3;

/** Compact localized 7-day circle toggle strip with optional preset shortcut chips. */
export function AvalonWeekdayStrip(props: {
  readonly days: ReadonlyArray<number>;
  readonly disabled?: boolean;
  readonly presets?: "schedule" | "daysOff" | "none";
  readonly onChange: (days: number[]) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const grows = useAvalonTextGrows();
  const presets = props.presets ?? "schedule";
  const disabled = props.disabled === true;
  const schedulePreset = avalonWeekdaySchedulePreset(props.days);
  const daysOffPreset = avalonDaysOffPreset(props.days);
  const weekdays = avalonLocalizedWeekdays(locale);

  return (
    <View className="gap-3 bg-grouped-card px-4 py-3">
      {presets === "schedule" ? (
        <View className="flex-row flex-wrap gap-2">
          <Chip
            wrap={grows}
            label={gt`Weekdays`}
            selected={schedulePreset === "weekdays"}
            disabled={disabled}
            onPress={() => props.onChange([...WEEKDAYS])}
          />
          <Chip
            wrap={grows}
            label={gt`Every day`}
            selected={schedulePreset === "everyday"}
            disabled={disabled}
            onPress={() => props.onChange([...EVERY_DAY])}
          />
          <Chip
            wrap={grows}
            label={gt`Custom`}
            selected={schedulePreset === "custom"}
            disabled={disabled}
          />
        </View>
      ) : presets === "daysOff" ? (
        <View className="flex-row flex-wrap gap-2">
          <Chip
            wrap={grows}
            label={gt`Weekends`}
            selected={daysOffPreset === "weekends"}
            disabled={disabled}
            onPress={() => props.onChange([...WEEKENDS])}
          />
          <Chip
            wrap={grows}
            label={gt`None`}
            selected={daysOffPreset === "none"}
            disabled={disabled}
            onPress={() => props.onChange([])}
          />
          <Chip
            wrap={grows}
            label={gt`Custom`}
            selected={daysOffPreset === "custom"}
            disabled={disabled}
          />
        </View>
      ) : null}
      <View className="flex-row items-center justify-between gap-1">
        {weekdays.map(({ day, narrow, long }) => {
          const selected = props.days.includes(day);
          return (
            <Pressable
              key={day}
              accessibilityRole="checkbox"
              accessibilityLabel={long}
              accessibilityState={{ checked: selected, disabled }}
              disabled={disabled}
              onPress={() => props.onChange(avalonToggleWeekday(props.days, day))}
              className="min-h-11 flex-1 items-center justify-center active:opacity-70"
            >
              <View
                className={cn(
                  "aspect-square w-full max-w-10 items-center justify-center rounded-full",
                  selected ? "bg-prominent-action" : "border border-border bg-subtle-strong",
                )}
              >
                <Text
                  textRole="footnote"
                  numberOfLines={1}
                  maxFontSizeMultiplier={CIRCLE_MAX_FONT_SCALE}
                  className={cn(
                    selected
                      ? "font-t3-semibold text-prominent-action-foreground"
                      : "font-t3-medium text-foreground",
                  )}
                >
                  {narrow}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
