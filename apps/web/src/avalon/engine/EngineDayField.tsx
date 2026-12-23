import { avalonWorkDayOf } from "@t3tools/client-runtime/avalon/avalonWork";
import { formatAvalonWhen } from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react";
import { CalendarIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Calendar } from "../../components/ui/calendar";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { weekStartsOn } from "../../timestampFormat";

/** A day picked from the calendar and written as words, so "01/12" never reads two ways. */
export function EngineDayField(props: {
  /** Name, focus and what is wrong, as the form gives them to any control. */
  readonly control: React.ComponentProps<typeof Button>;
  readonly value: string;
  /** The company's day, "2026-12-22". */
  readonly today: string;
  readonly onChange: (day: string) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const { value } = props;
  const day = value === "" ? undefined : new Date(`${value}T00:00:00`);
  const pick = (next: string) => {
    setOpen(false);
    props.onChange(next);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" {...props.control} type="button" />}>
        <CalendarIcon aria-hidden />
        <span className="min-w-0 flex-1 truncate text-start">
          {value === ""
            ? gt`Pick a day`
            : formatAvalonWhen(Date.parse(`${value}T12:00:00Z`), "dateYear", {
                zone: "UTC",
                locale,
              })}
        </span>
      </PopoverTrigger>
      <PopoverPopup align="start" touchBackdrop>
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
