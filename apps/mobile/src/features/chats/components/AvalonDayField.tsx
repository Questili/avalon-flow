import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import type { AvalonClosedDays } from "@t3tools/client-runtime/avalon/avalonDays";
import {
  AVALON_WORK_NEW_COPY,
  avalonWorkDueChoices,
  avalonWorkDueLabel,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { AVALON_SCREEN_COPY } from "@t3tools/client-runtime/avalon/avalonScreenCopy";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform, View } from "react-native";

import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Chip } from "../../../components/ui/Chip";
import { ListRow } from "../../../components/ui/ListRow";
import { useHardwareBack } from "../../../lib/backHandler";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import {
  avalonClampIsoDay,
  avalonFallbackIsoDay,
  avalonIsoDayEndOfDay,
  avalonIsoDayStartOfDay,
  avalonIsoDayToPickerDate,
  avalonPickerDateToIsoDay,
} from "./avalonDateHelpers";
import { useAvalonTextGrows } from "./avalonTextGrows";

/**
 * A day, or none: unfolds quick chips and the platform's native date picker (dialog on Android so
 * nothing auto-commits on open; inline on iOS committing on change with confirm when unset).
 */
export function AvalonDayField(props: {
  readonly label: string;
  readonly icon?: AppSymbolName;
  /** What the row says in place of the day, such as a due time a day can't show. */
  readonly detail?: string;
  readonly day: string | null;
  readonly zone: string | null;
  readonly now: Date;
  /** What no day is called; null when a day is required. */
  readonly none?: string | null;
  readonly hint?: string | null;
  readonly disabled?: boolean;
  /** When the company is closed, which says what day its next week starts on. */
  readonly closed?: AvalonClosedDays;
  /** Days offered first, in place of the usual due days. */
  readonly choices?: ReadonlyArray<{ readonly label: string; readonly day: string }>;
  /** The earliest day that can be picked, `YYYY-MM-DD`. */
  readonly earliest?: string;
  /** The last day that can be picked, `YYYY-MM-DD`. */
  readonly latest?: string;
  readonly onPick: (day: string | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { day, now, zone } = props;
  const none = props.none === undefined ? AVALON_WORK_NEW_COPY.noDue : props.none;
  const disabled = props.disabled === true;
  const [unfolded, setOpen] = useState(false);
  const [androidDialogOpen, setAndroidDialogOpen] = useState(false);
  const open = unfolded && !disabled;
  const showAndroidDialog = Platform.OS === "android" && open && androidDialogOpen;
  useHardwareBack(open && !showAndroidDialog, () => {
    setOpen(false);
    return true;
  });
  const grows = useAvalonTextGrows();
  const { themeAppearance, themeVariables: colors } = useAppearancePreferences();
  const choices = props.choices ?? avalonWorkDueChoices(now, zone, props.closed);
  const defaultPickerDay = avalonClampIsoDay(
    day ?? choices[0]?.day ?? avalonFallbackIsoDay(now, zone),
    props.earliest,
    props.latest,
  );
  const minimumDate =
    props.earliest === undefined ? undefined : avalonIsoDayStartOfDay(props.earliest);
  const maximumDate = props.latest === undefined ? undefined : avalonIsoDayEndOfDay(props.latest);
  const closeAll = () => {
    setAndroidDialogOpen(false);
    setOpen(false);
  };
  const pick = (next: string | null) => {
    props.onPick(next);
    closeAll();
  };
  const toggleOpen = () => {
    if (disabled) return;
    if (open) closeAll();
    else setOpen(true);
  };
  return (
    <>
      <ListRow
        label={props.label}
        {...(props.icon === undefined ? {} : { icon: props.icon })}
        detail={
          props.detail ?? (day === null ? (none ?? undefined) : avalonWorkDueLabel(day, now, zone))
        }
        disabled={disabled}
        onPress={toggleOpen}
      />
      {props.hint == null ? null : (
        <Text textRole="footnote" className="bg-grouped-card px-4 pb-3 text-foreground-muted">
          {props.hint}
        </Text>
      )}
      {!open ? null : (
        <View className="gap-3 bg-grouped-card px-2 py-3">
          {none !== null || choices.length > 0 ? (
            <View className="flex-row flex-wrap gap-2 px-2">
              {none === null ? null : (
                <Chip
                  wrap={grows}
                  label={none}
                  selected={day === null}
                  disabled={disabled}
                  onPress={() => pick(null)}
                />
              )}
              {choices.map((choice) => {
                const blocked =
                  (props.earliest !== undefined && choice.day < props.earliest) ||
                  (props.latest !== undefined && choice.day > props.latest);
                return (
                  <Chip
                    wrap={grows}
                    key={choice.day}
                    label={choice.label}
                    selected={day === choice.day}
                    disabled={disabled || blocked}
                    onPress={() => pick(choice.day)}
                  />
                );
              })}
            </View>
          ) : null}
          {Platform.OS === "android" ? (
            <View className="px-2">
              <Button
                tone="secondary"
                icon="calendar"
                label={m(AVALON_SCREEN_COPY.pickADay)}
                disabled={disabled}
                fullWidth
                onPress={() => setAndroidDialogOpen(true)}
              />
              {showAndroidDialog ? (
                <DateTimePicker
                  value={avalonIsoDayToPickerDate(defaultPickerDay)}
                  mode="date"
                  display="default"
                  presentation="dialog"
                  minimumDate={minimumDate}
                  maximumDate={maximumDate}
                  accentColor={colors["--color-prominent-action"]}
                  themeVariant={themeAppearance}
                  onDismiss={() => setAndroidDialogOpen(false)}
                  onValueChange={(_, picked) => {
                    setAndroidDialogOpen(false);
                    const next = avalonPickerDateToIsoDay(picked);
                    if (props.earliest !== undefined && next < props.earliest) return;
                    if (props.latest !== undefined && next > props.latest) return;
                    pick(next);
                  }}
                />
              ) : null}
            </View>
          ) : (
            <>
              <DateTimePicker
                value={avalonIsoDayToPickerDate(defaultPickerDay)}
                mode="date"
                display="inline"
                minimumDate={minimumDate}
                maximumDate={maximumDate}
                accentColor={colors["--color-prominent-action"]}
                themeVariant={themeAppearance}
                disabled={disabled}
                onDismiss={closeAll}
                onValueChange={(_, picked) => {
                  const next = avalonPickerDateToIsoDay(picked);
                  if (props.earliest !== undefined && next < props.earliest) return;
                  if (props.latest !== undefined && next > props.latest) return;
                  // Commit immediately without collapsing, matching TimeField on iOS.
                  props.onPick(next);
                }}
              />
              {day === null ? (
                <View className="px-2">
                  <Button
                    tone="primary"
                    size="compact"
                    label={gt`Use ${{ day: avalonWorkDueLabel(defaultPickerDay, now, zone) }}`}
                    disabled={disabled}
                    fullWidth
                    onPress={() => pick(defaultPickerDay)}
                  />
                </View>
              ) : null}
            </>
          )}
        </View>
      )}
    </>
  );
}
