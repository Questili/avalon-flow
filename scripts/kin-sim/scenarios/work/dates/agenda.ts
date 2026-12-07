import { KinCalendarSource, KinDatesResult } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { fixture, phoneOrg, rule, type Fixture, type Marker } from "../read-states.ts";
import { object } from "../shaped-answers.ts";

const decodeDates = Schema.decodeUnknownSync(KinDatesResult);
const datesMethod = "kin.work.dates";
const calendarMethod = "kin.connections.mineCalendar";
const asOf = "2026-12-06T09:00:00.000Z";
const source = {
  connectionId: "calendar-sim-stock",
  service: KinCalendarSource.fields.service.literals[0],
  account: "intake@ambermill.example",
  company: true,
  status: "ok",
};
const untethered = "Review printed booking slips";
const more = "There is more than fits here. Narrow it to what's open, or look at one month.";

export function dateAgenda(
  state:
    | "one"
    | "huge"
    | "month"
    | "crowded"
    | "late"
    | "cap"
    | "calendar-failed"
    | "calendar-agenda"
    | "calendar-month",
) {
  const month = state === "month" || state === "crowded" || state === "calendar-month";
  const external = state === "calendar-agenda" || state === "calendar-month";
  const count = state === "crowded" ? 6 : state === "huge" ? 180 : state === "cap" ? 400 : 1;
  const steps: NonNullable<Fixture["steps"]> = month
    ? [{ do: "tap", target: "role:button:Month" }]
    : [];
  const label = "Pilot clinic intake";
  const mark = {
    one: { text: label },
    huge: { text: "Pilot clinic intake 179" },
    month: { button: "Next month" },
    crowded: { text: "3 more" },
    late: { text: "Overdue" },
    cap: { text: more },
    "calendar-failed": {
      text: "Couldn't load your calendar. Your Work dates are all here.",
      retry: true,
    },
    "calendar-agenda": { text: untethered },
    "calendar-month": { text: untethered },
  } as const satisfies Record<typeof state, Marker>;
  return fixture({
    id: `work.dates.${state}`,
    title: `Dates: ${state}`,
    as: "owner",
    open: { web: "money?dates=true", phone: `${phoneOrg}/dates` },
    steps: state === "huge" ? [{ do: "scroll", target: "Pilot clinic intake 179" }] : steps,
    covers: {
      one: ["web.dates.empty-props-days-length-0.one", "web.dates.variant-entry-kind-work"],
      huge: ["web.dates.empty-props-days-length-0.huge"],
      month: ["web.dates.variant-mode-month", "web.dates.variant-mode-month-2"],
      crowded: ["web.dates.many-cell-entries-length-cell-rows"],
      late: ["web.dates.variant-row-late", "web.dates.badge-error-kin-dates-overdue"],
      cap: ["web.dates.many-state-more"],
      "calendar-failed": ["web.dates.variant-props-notice-retry"],
      "calendar-agenda": [
        "web.dates.offline-event-link-null",
        "web.dates.variant-devicekey-null-kincalendarswitchshown-calendar-state",
      ],
      "calendar-month": ["web.dates.offline-event-link-null-2"],
    }[state],
    setup: async (sim) => {
      const live = object(await sim.rpc("owner", "kin.work.get", { key: "W-1" }));
      const stands = DateTime.makeUnsafe(
        state === "late"
          ? "2026-11-26T06:30:00.000Z"
          : state === "huge"
            ? "2026-12-06T06:30:00.000Z"
            : "2026-12-08T06:30:00.000Z",
      );
      const rows = Array.from({ length: count }, (_, i) => {
        const at = DateTime.formatIso(
          DateTime.add(stands, { days: state === "huge" ? Math.floor(i / 2) : 0 }),
        );
        return {
          record: {
            ...live,
            key: `W-${i + 801}`,
            recordId: `rec_sim_dated_work_${i + 1}`,
            title: count === 1 ? label : `${label} ${i + 1}`,
            dueAt: at,
            dueAllDay: true,
            late: state === "late",
          },
          kind: "due",
          listName: "Tasks",
          stateLabel: "Not started",
          label: "Due",
          at,
          allDay: true,
        };
      });
      const page = (offset: number, nextCursor: string | null) =>
        decodeDates({
          rows: rows.slice(offset, offset + 200),
          total: count === 400 ? 401 : count,
          nextCursor,
          asOf,
        });
      await sim.setRules([
        ...(state === "cap"
          ? [
              {
                ...rule(
                  datesMethod,
                  { kind: "replace", value: page(200, "next-date-page") },
                  { cursor: "second-date-page" },
                ),
                id: "work.dates.second-page",
              },
            ]
          : []),
        rule(datesMethod, {
          kind: "replace",
          value: page(0, state === "cap" ? "second-date-page" : null),
        }),
        rule(
          calendarMethod,
          state === "calendar-failed"
            ? { kind: "defect", message: "The scenario calendar did not answer." }
            : {
                kind: "replace",
                value: {
                  sources: [source],
                  events: external
                    ? [
                        {
                          connectionId: source.connectionId,
                          id: "morning-appointment-slip-check",
                          title: untethered,
                          start: "2026-12-09T10:30:00.000Z",
                          end: "2026-12-09T11:00:00.000Z",
                          allDay: false,
                          zone: null,
                          link: null,
                          repeats: false,
                        },
                      ]
                    : [],
                  more: false,
                },
              },
        ),
      ]);
    },
    marker: mark[state],
  });
}
