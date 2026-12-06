import { fixture, rule, type Fixture, type Marker } from "../read-states.ts";
import { object } from "../shaped-answers.ts";
import { taskRecord } from "../surfaces.ts";

const more = { do: "tap", target: "role:button:More With, project, client and more" } as const;
const status = {
  do: "tap",
  target: 'css:button[aria-label^="Status: Not started"]',
} as const;
const due = {
  do: "tap",
  target: 'css:button[aria-label^="Due "][aria-label$=". Change"]',
} as const;
const repeats = { do: "tap", target: 'css:button[aria-label^="Repeats:"]' } as const;
const add = { do: "tap", target: "role:button:Put someone on it" } as const;
const remove = (shown: string) => `Take ${shown} off it`;

export function taskControl(
  state:
    | "status"
    | "waiting"
    | "due"
    | "due-month"
    | "repeat"
    | "repeat-saving"
    | "with-menu"
    | "with-added"
    | "with-pending"
    | "tick-step-pending"
    | "attach",
) {
  const steps: Record<typeof state, NonNullable<Fixture["steps"]>> = {
    status: [status],
    waiting: [status, { do: "tap", target: "role:menuitem:Waiting on" }],
    due: [due],
    "due-month": [due, { do: "tap", target: "role:menuitem:Pick a date" }],
    repeat: [more, repeats],
    "repeat-saving": [more, repeats, { do: "tap", target: "role:menuitem:Every week" }],
    "with-menu": [more, add],
    "with-added": [more, { do: "scroll", target: `role:button:${remove("Dev")}` }],
    "with-pending": [
      more,
      add,
      { do: "tap", target: 'css:[role="menuitem"] span:text-is("Meera Iyer")' },
      { do: "scroll", target: `role:button:${remove("Dev")}` },
    ],
    "tick-step-pending": [{ do: "tap", target: "role:checkbox:Tick: Check the intake footer" }],
    attach: [],
  };
  const markers = {
    status: { text: "Mark done" },
    waiting: { text: "No one in particular" },
    due: { text: "Tomorrow" },
    "due-month": { button: "Go to the Next Month" },
    repeat: { text: "When it's closed, the next one is made from its due date." },
    "repeat-saving": { button: "Repeats: Every week. Change", disabled: true },
    "with-menu": { text: "Meera Iyer" },
    "with-added": { button: remove("Dev") },
    "with-pending": { button: remove("Dev"), disabled: true },
    "tick-step-pending": { button: "Remove step: Check the second line", disabled: true },
    attach: { button: "Attach files" },
  } as const satisfies Record<typeof state, Marker>;
  const update = "kin.work.update";
  return fixture({
    id: `work.task-record.control-${state}`,
    title: `Task record controls: ${state}`,
    as: "owner",
    open: { ...taskRecord.open, phone: `${taskRecord.open.phone} (Task details)` },
    steps: steps[state],
    ...(state === "due-month"
      ? { narrowSteps: [{ do: "tap", target: "role:menuitem:Pick a date" }] as const }
      : {}),

    covers: {
      status: [
        "web.task-record-sheet.menu-kin-work-copy-done",
        "web.task-record-sheet.status-status-done",
        "web.task-record-sheet.loading-status-states-status-waiting",
      ],
      waiting: ["web.task-record-sheet.menu-7"],
      due: ["web.task-record-sheet.menu-8", "phone.task.due-field"],
      "due-month": ["web.task-record-sheet.menu-9"],
      repeat: ["web.task-record-sheet.menu-kin-work-repeat-note"],
      "repeat-saving": ["web.task-record-sheet.pending-kin-work-repeat-label"],
      "with-menu": ["web.task-record-header.menu"],
      "with-added": ["web.task-record-header.variant-who-act-remove", "phone.task.with-row"],
      "with-pending": [
        "web.task-record-header.pending-kin-task-with-add",
        "web.task-record-header.pending-kin-task-with-remove",
      ],
      "tick-step-pending": [
        "web.task-record-sheet.pending-item-title",
        "web.task-record-sheet.pending-kin-work-steps-remove",
        "web.task-record-sheet.pending-kin-work-steps-placeholder",
      ],
      attach: ["web.task-record-header.variant-files-canattach", "phone.task.note-composer"],
    }[state],
    ...(state === "tick-step-pending" || state === "with-added" || state === "with-pending"
      ? {
          setup: async (sim) => {
            const item = object(await sim.rpc("owner", taskRecord.method, taskRecord.match));
            const people = object(await sim.rpc("dev", "kin.access.me", {}));
            const detail =
              state === "tick-step-pending"
                ? {
                    ...item,
                    checklist: [
                      { title: "Check the intake footer", done: false },
                      { title: "Check the second line", done: false },
                    ],
                  }
                : { ...item, alsoOn: [{ _tag: "person", personId: people.personId }] };
            await sim.setRules([
              rule(taskRecord.method, { kind: "replace", value: detail }, taskRecord.match),
              ...(state === "with-pending"
                ? [rule(update, { kind: "hang" }, taskRecord.match)]
                : []),
              ...(state === "tick-step-pending"
                ? [rule("kin.work.tickStep", { kind: "hang" }, taskRecord.match)]
                : []),
            ]);
          },
        }
      : state === "repeat-saving"
        ? {
            rules: [rule(update, { kind: "hang" }, taskRecord.match)],
          }
        : {}),
    marker: markers[state],
  });
}
