import type { AvalonClosedDays } from "@t3tools/client-runtime/avalon/avalonDays";
import { avalonWorkDayOf } from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonDayChoices } from "@t3tools/client-runtime/avalon/engine/cells";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { AVALON_SCREEN_COPY } from "@t3tools/client-runtime/avalon/avalonScreenCopy";
import { useGT, useLocale, useMessages } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import { Calendar } from "../../components/ui/calendar";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { weekStartsOn } from "../../timestampFormat";

/** A day tapped by its name or picked from the calendar, and written as words, so "01/12" never reads two ways. */
export function EngineDayField(props: {
  /**
   * Focus and what is wrong, as the form gives them to any control. What names it is its
   * `aria-labelledby`, or the label at `<id>-label`.
   */
  readonly control: React.ComponentProps<typeof Button>;
  readonly value: string;
  /** The company's day, "2026-12-22". */
  readonly today: string;
  /** When the company is closed; a plain weekend when nobody knows. */
  readonly closed?: AvalonClosedDays | undefined;
  readonly onChange: (day: string) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const { control, value } = props;
  const popup = useRef<HTMLDivElement>(null);
  const own = useId();
  const id = control.id ?? own;
  const label = control["aria-labelledby"] ?? `${id}-label`;
  const day = value === "" ? undefined : new Date(`${value}T00:00:00`);
  const pick = (next: string) => {
    setOpen(false);
    props.onChange(next);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            {...control}
            // A label alone would hide the day that is picked from a screen reader.
            id={id}
            aria-labelledby={`${label} ${id}`}
            type="button"
          />
        }
      >
        <span className="min-w-0 flex-1 truncate text-start">
          {value === ""
            ? m(AVALON_SCREEN_COPY.pickADay)
            : formatAvalonWhen(Date.parse(`${value}T12:00:00Z`), "dateYear", {
                zone: "UTC",
                locale,
              })}
        </span>
        <ChevronDownIcon aria-hidden className="-me-1 size-3.5 shrink-0 opacity-70" />
      </PopoverTrigger>
      <PopoverPopup
        ref={popup}
        align="start"
        touchBackdrop
        aria-labelledby={label}
        // The day arrow keys move from, not the month buttons before it.
        initialFocus={() =>
          popup.current?.querySelector<HTMLElement>("[role=grid] button[tabindex='0']") ?? true
        }
      >
        <div className="flex gap-1.5 px-2 pt-2">
          {avalonDayChoices(props.today, props.closed ?? {}, { m, locale }).map((one) => (
            <Button
              key={one.day}
              type="button"
              variant="outline"
              size="sm"
              className="flex-1"
              aria-pressed={one.day === value}
              onClick={() => pick(one.day)}
            >
              {one.label}
            </Button>
          ))}
        </div>
        <Calendar
          mode="single"
          today={new Date(`${props.today}T00:00:00`)}
          {...(weekStartsOn === undefined ? {} : { weekStartsOn })}
          selected={day}
          {...(day === undefined ? {} : { defaultMonth: day })}
          // Picking the day it already is keeps it: "No day" is what clears it.
          onSelect={(next) => (next === undefined ? setOpen(false) : pick(avalonWorkDayOf(next)))}
        />
        {value === "" ? null : (
          <Button type="button" variant="ghost" size="sm" onClick={() => pick("")}>
            {gt`No day`}
          </Button>
        )}
      </PopoverPopup>
    </Popover>
  );
}
