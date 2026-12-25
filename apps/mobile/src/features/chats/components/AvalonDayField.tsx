import { avalonDatesMonth, avalonShiftMonth } from "@t3tools/client-runtime/avalon/avalonDates";
import type { AvalonClosedDays } from "@t3tools/client-runtime/avalon/avalonDays";
import {
  AVALON_WORK_NEW_COPY,
  avalonWorkDueChoices,
  avalonWorkDueLabel,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { useState } from "react";
import { View } from "react-native";

import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Chip } from "../../../components/ui/Chip";
import { ListRow } from "../../../components/ui/ListRow";
import { useHardwareBack } from "../../../lib/backHandler";
import { AvalonMonthGrid, avalonPhoneWeekStartsOn } from "./AvalonMonthGrid";
import { useAvalonTextGrows } from "./avalonTextGrows";

const NO_NAMES = new Map<string, string>();

/**
 * A day, or none: the row says which, and a tap unfolds the usual days and a month to pick any
 * other from. Days are calendar days in `zone`, the company's. Meant for inside a `ListSection`.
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
  /** The last day that can be picked, `YYYY-MM-DD`. */
  readonly latest?: string;
  readonly onPick: (day: string | null) => void;
}) {
  const { day, now, zone } = props;
  const none = props.none === undefined ? AVALON_WORK_NEW_COPY.noDue : props.none;
  const [unfolded, setOpen] = useState(false);
  const open = unfolded && props.disabled !== true;
  useHardwareBack(open, () => {
    setOpen(false);
    return true;
  });
  const grows = useAvalonTextGrows();
  const choices = props.choices ?? avalonWorkDueChoices(now, zone, props.closed);
  const [month, setMonth] = useState((day ?? choices[0]!.day).slice(0, 7));
  const grid = avalonDatesMonth(
    month,
    [],
    { people: NO_NAMES, agents: NO_NAMES, me: null, zone },
    now,
    undefined,
    avalonPhoneWeekStartsOn(),
  );
  const pick = (next: string | null) => {
    props.onPick(next);
    setOpen(false);
  };
  return (
    <>
      <ListRow
        label={props.label}
        {...(props.icon === undefined ? {} : { icon: props.icon })}
        detail={
          props.detail ?? (day === null ? (none ?? undefined) : avalonWorkDueLabel(day, now, zone))
        }
        disabled={props.disabled}
        onPress={() => setOpen(!open)}
      />
      {props.hint == null ? null : (
        <Text textRole="footnote" className="bg-grouped-card px-4 pb-3 text-foreground-muted">
          {props.hint}
        </Text>
      )}
      {!open ? null : (
        <View className="gap-3 bg-grouped-card px-2 py-3">
          <View className="flex-row flex-wrap gap-2 px-2">
            {none === null ? null : (
              <Chip
                wrap={grows}
                label={none}
                selected={day === null}
                disabled={props.disabled}
                onPress={() => pick(null)}
              />
            )}
            {choices.map((choice) => (
              <Chip
                wrap={grows}
                key={choice.day}
                label={choice.label}
                selected={day === choice.day}
                disabled={props.disabled}
                onPress={() => pick(choice.day)}
              />
            ))}
          </View>
          <AvalonMonthGrid
            label={grid.label}
            weeks={grid.weeks}
            selected={day}
            disabled={props.disabled}
            {...(props.latest === undefined ? {} : { latest: props.latest })}
            onPick={pick}
            onShift={(by) => setMonth(avalonShiftMonth(month, by))}
          />
        </View>
      )}
    </>
  );
}
