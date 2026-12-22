import { useMessages } from "gt-react";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_CALENDAR,
  avalonCalendarDeviceKey,
  avalonCalendarNotice,
  avalonCalendarSwitchShown,
  type AvalonCalendarNotice,
  type AvalonCalendarRowView,
} from "@t3tools/client-runtime/avalon/avalonCalendar";
import {
  AVALON_DATES,
  avalonAgendaWindow,
  avalonDatesAgenda,
  avalonDatesMonth,
  avalonMonthWeekdays,
  avalonMonthWindow,
  avalonOwnerToday,
  avalonShiftMonth,
  type AvalonDateRowView,
  type AvalonDatesEntry,
} from "@t3tools/client-runtime/avalon/avalonDates";
import { AVALON_WORK_HOME } from "@t3tools/client-runtime/avalon/avalonWorkHome";
import type { AvalonWorkLive } from "@t3tools/client-runtime/avalon/avalonWorkStream";
import type { AvalonRecordKey } from "@t3tools/contracts";
import {
  CalendarIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  ListFilterIcon,
} from "lucide-react";
import { useState } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Menu, MenuCheckboxItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { cn } from "../lib/utils";
import { weekStartsOn } from "../timestampFormat";
import {
  AvalonWorkNotice,
  AvalonWorkRowSkeletons,
  AvalonLoadFailed,
  AvalonWorkStaleLine,
} from "./AvalonWorkParts";
import { avalonCalendarShownHere, rememberAvalonCalendarShown } from "./avalonCalendarShown";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonCalendar, useAvalonDates } from "./useAvalonMoney";
import type { AvalonWorkDirectory, AvalonWorkTarget } from "./useAvalonWork";

/** One dated entry: what it is, which list it is in, and what it is waiting for. */
function AvalonDateRow(props: {
  readonly row: AvalonDateRowView;
  /** Outside an agenda, where no heading says the day. */
  readonly showDay?: boolean;
  readonly onOpen: (key: AvalonRecordKey) => void;
}) {
  const { row } = props;
  const lead = [props.showDay ? row.when : null, row.time, row.line].filter(
    (part) => part !== null,
  );
  return (
    <button
      type="button"
      aria-label={row.accessibilityLabel}
      onClick={() => props.onOpen(row.key)}
      className="flex w-full items-start gap-3 rounded-md px-2 py-1.5 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          className={cn(
            "line-clamp-2 text-sm text-foreground",
            row.closed && "text-muted-foreground line-through",
          )}
        >
          {row.title}
        </span>
        <span className="truncate text-xs text-muted-foreground">{lead.join(" · ")}</span>
      </span>
      {row.amount === null ? null : (
        <span className="shrink-0 text-sm text-foreground tabular-nums">{row.amount}</span>
      )}
      {row.late ? (
        <Badge size="sm" variant="error">
          {AVALON_DATES.overdue}
        </Badge>
      ) : null}
    </button>
  );
}

const ROW = "flex w-full items-start gap-3 rounded-md px-2 py-1.5 text-start";
const OPENS =
  "outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset";

/** A calendar event: never late or closed, read only, and opened on the provider's own page. */
function AvalonCalendarRow(props: {
  readonly event: AvalonCalendarRowView;
  readonly dim: boolean;
}) {
  const { event } = props;
  const body = (
    <>
      <CalendarIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="line-clamp-2 text-sm text-foreground">{event.title}</span>
        <span className="truncate text-xs text-muted-foreground">{event.line}</span>
      </span>
      {event.link === null ? null : (
        <ExternalLinkIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      )}
    </>
  );
  return event.link === null ? (
    <div aria-label={event.accessibilityLabel} className={cn(ROW, props.dim && "opacity-70")}>
      {body}
    </div>
  ) : (
    <a
      href={event.link}
      target="_blank"
      rel="noreferrer"
      aria-label={event.accessibilityLabel}
      className={cn(ROW, OPENS, props.dim && "opacity-70")}
    >
      {body}
    </a>
  );
}

/** The calendar's one line under the toolbar; Work's rows never wait on it. */
function AvalonCalendarLine(props: {
  readonly notice: AvalonCalendarNotice;
  readonly onRetry: () => void;
}) {
  const m = useMessages();
  return (
    <p
      role={props.notice.status ? "status" : undefined}
      className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
    >
      <span>{props.notice.text}</span>
      {props.notice.retry ? (
        <Button size="xs" variant="outline" onClick={props.onRetry}>
          {m(AVALON_RETRY)}
        </Button>
      ) : null}
    </p>
  );
}

type Mode = "agenda" | "month";

/**
 * Everything with a date, whatever list it is in: by day, or a month at a time where there is
 * room for a grid.
 */
export function AvalonWorkDates(
  props: AvalonWorkTarget & {
    readonly live: AvalonWorkLive;
    readonly stale: boolean;
    readonly directory: AvalonWorkDirectory;
    readonly onOpenKey: (key: AvalonRecordKey) => void;
  },
) {
  const { names } = props.directory;
  const now = new Date(useNowMinuteMs());
  const today = avalonOwnerToday(now, names);
  const [mode, setMode] = useState<Mode>("agenda");
  const [openOnly, setOpenOnly] = useState(true);
  const [month, setMonth] = useState(() => today.slice(0, 7));
  // The owner's zone decides where a day starts; nothing is asked until it is known.
  const window =
    names.zone === null
      ? null
      : mode === "agenda"
        ? avalonAgendaWindow(today, names.zone)
        : avalonMonthWindow(month, names.zone);
  const { state, retry } = useAvalonDates(
    props,
    window,
    openOnly,
    props.stale ? null : props.live.seq,
  );
  // Remembered in this browser for this person in this company; nothing is asked while off.
  const deviceKey =
    names.me === null ? null : avalonCalendarDeviceKey(props.environmentId, props.orgId, names.me);
  const [chosen, setChosen] = useState<{ readonly key: string; readonly on: boolean } | null>(null);
  const calendarOn =
    deviceKey === null
      ? null
      : chosen?.key === deviceKey
        ? chosen.on
        : avalonCalendarShownHere(deviceKey);
  const calendar = useAvalonCalendar(props, window, calendarOn);
  const events = calendar.state._tag === "ready" ? calendar.state.calendar : undefined;
  const eventsDim = calendar.state._tag === "ready" && calendar.state.refreshing;
  const calendarNotice = avalonCalendarNotice(calendar.state);
  const showCalendarToggle = deviceKey !== null && avalonCalendarSwitchShown(calendar.state);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-6 scrollbar-gutter-both">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 pt-3">
        <div className="flex flex-wrap items-center gap-3">
          {/* A month grid needs room; a narrow window keeps the agenda. */}
          <div className="hidden md:block">
            <ToggleGroup
              aria-label={AVALON_DATES.title}
              value={[mode]}
              onValueChange={(value) => {
                if (value[0] === "agenda" || value[0] === "month") setMode(value[0]);
              }}
            >
              <Toggle value="agenda">{AVALON_DATES.agenda}</Toggle>
              <Toggle value="month">{AVALON_DATES.month}</Toggle>
            </ToggleGroup>
          </div>
          <div className="ms-auto flex items-center gap-2">
            <Menu>
              <MenuTrigger render={<Button size="sm" variant="outline" />}>
                <ListFilterIcon />
                {AVALON_WORK_HOME.filter}
              </MenuTrigger>
              <MenuPopup align="end">
                {showCalendarToggle ? (
                  <MenuCheckboxItem
                    checked={calendarOn === true}
                    onCheckedChange={(on) => {
                      rememberAvalonCalendarShown(deviceKey, on);
                      setChosen({ key: deviceKey, on });
                    }}
                  >
                    {AVALON_CALENDAR.toggle}
                  </MenuCheckboxItem>
                ) : null}
                <MenuCheckboxItem checked={openOnly} onCheckedChange={setOpenOnly}>
                  {AVALON_DATES.openOnly}
                </MenuCheckboxItem>
              </MenuPopup>
            </Menu>
          </div>
        </div>
        {props.stale ? <AvalonWorkStaleLine environmentId={props.environmentId} /> : null}
        {calendarNotice === null ? null : (
          <AvalonCalendarLine notice={calendarNotice} onRetry={calendar.retry} />
        )}
        {mode === "month" ? (
          <div className="flex items-center gap-2">
            <Button
              size="icon-sm"
              variant="outline"
              aria-label={AVALON_DATES.previous}
              onClick={() => setMonth(avalonShiftMonth(month, -1))}
            >
              <ChevronLeftIcon />
            </Button>
            <Button
              size="icon-sm"
              variant="outline"
              aria-label={AVALON_DATES.next}
              onClick={() => setMonth(avalonShiftMonth(month, 1))}
            >
              <ChevronRightIcon />
            </Button>
            <h2 className="text-sm font-medium text-foreground" aria-live="polite">
              {avalonDatesMonth(month, [], names, now).label}
            </h2>
            {month === today.slice(0, 7) ? null : (
              <Button size="xs" variant="ghost" onClick={() => setMonth(today.slice(0, 7))}>
                {AVALON_DATES.today}
              </Button>
            )}
          </div>
        ) : null}
        {state._tag === "failed" ? (
          <AvalonLoadFailed what={AVALON_DATES.loadFailed} cause={null} onRetry={retry} />
        ) : state._tag === "loading" || window === null ? (
          <div role="status" aria-label="Loading dates">
            <AvalonWorkRowSkeletons />
          </div>
        ) : (
          <div className={cn("flex flex-col gap-4", state.refreshing && "opacity-70")}>
            {state.more ? (
              <p role="status" className="text-xs text-muted-foreground">
                {AVALON_DATES.more}
              </p>
            ) : null}
            {mode === "month" ? (
              <MonthGrid
                weeks={avalonDatesMonth(month, state.rows, names, now, events, weekStartsOn).weeks}
                eventsDim={eventsDim}
                onOpenKey={props.onOpenKey}
              />
            ) : (
              <AvalonAgenda
                days={avalonDatesAgenda(state.rows, names, now, events)}
                today={today}
                eventsDim={eventsDim}
                onOpenKey={props.onOpenKey}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function AvalonAgenda(props: {
  readonly days: ReturnType<typeof avalonDatesAgenda>;
  readonly today: string;
  readonly eventsDim: boolean;
  readonly onOpenKey: (key: AvalonRecordKey) => void;
}) {
  const { today } = props;
  return props.days.length === 0 ? (
    <AvalonWorkNotice {...AVALON_DATES.none} />
  ) : (
    props.days.map((day) => (
      <section key={day.day} className="flex flex-col gap-1">
        <h3
          className={cn(
            "px-2 text-xs font-medium",
            day.day === today ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {day.label}
        </h3>
        <ul className="flex flex-col">
          {day.entries.map((entry) => (
            <li key={entry.id}>
              {entry.kind === "work" ? (
                <AvalonDateRow row={entry.row} onOpen={props.onOpenKey} />
              ) : (
                <AvalonCalendarRow event={entry.event} dim={props.eventsDim} />
              )}
            </li>
          ))}
        </ul>
      </section>
    ))
  );
}

const CELL_ROWS = 3;

const CHIP =
  "truncate rounded-sm px-1 py-0.5 text-start text-xs outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset";

/** One entry in a month cell: a Work row opens here, an event on its provider's page. */
function MonthChip(props: {
  readonly entry: AvalonDatesEntry;
  readonly eventsDim: boolean;
  readonly onOpenKey: (key: AvalonRecordKey) => void;
}) {
  const { entry } = props;
  if (entry.kind === "work") {
    const { row } = entry;
    return (
      <button
        type="button"
        aria-label={row.accessibilityLabel}
        onClick={() => props.onOpenKey(row.key)}
        className={cn(
          CHIP,
          row.late
            ? "text-destructive-foreground"
            : row.closed
              ? "text-muted-foreground line-through"
              : "text-foreground",
        )}
      >
        {row.title}
      </button>
    );
  }
  const { event } = entry;
  const body = (
    <>
      <CalendarIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      <span className="truncate">{event.title}</span>
    </>
  );
  const look = cn(
    "flex min-w-0 items-center gap-1 text-foreground",
    props.eventsDim && "opacity-70",
  );
  return event.link === null ? (
    <span aria-label={event.accessibilityLabel} className={cn(CHIP, look)}>
      {body}
    </span>
  ) : (
    <a
      href={event.link}
      target="_blank"
      rel="noreferrer"
      aria-label={event.accessibilityLabel}
      className={cn(CHIP, look)}
    >
      {body}
    </a>
  );
}

function MonthGrid(props: {
  readonly weeks: ReturnType<typeof avalonDatesMonth>["weeks"];
  readonly eventsDim: boolean;
  readonly onOpenKey: (key: AvalonRecordKey) => void;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <div className="grid grid-cols-7 border-b border-border bg-muted/40">
        {avalonMonthWeekdays(props.weeks).map((weekday) => (
          <div key={weekday} className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
            {weekday}
          </div>
        ))}
      </div>
      {props.weeks.map((week) => (
        <div key={week[0]?.day} className="grid grid-cols-7 border-b border-border last:border-b-0">
          {week.map((cell) => (
            <div
              key={cell.day}
              className={cn(
                "flex min-h-24 min-w-0 flex-col gap-0.5 border-e border-border p-1 last:border-e-0",
                !cell.inMonth && "bg-muted/30",
              )}
            >
              <span
                className={cn(
                  "flex size-5 items-center justify-center self-start rounded-full text-xs tabular-nums",
                  cell.today
                    ? "bg-primary font-medium text-primary-foreground"
                    : cell.inMonth
                      ? "text-foreground"
                      : "text-muted-foreground",
                )}
              >
                {cell.number}
              </span>
              {cell.entries.slice(0, CELL_ROWS).map((entry) => (
                <MonthChip
                  key={entry.id}
                  entry={entry}
                  eventsDim={props.eventsDim}
                  onOpenKey={props.onOpenKey}
                />
              ))}
              {cell.entries.length > CELL_ROWS ? (
                <span className="px-1 text-xs text-muted-foreground">
                  {cell.entries.length - CELL_ROWS} more
                </span>
              ) : null}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
