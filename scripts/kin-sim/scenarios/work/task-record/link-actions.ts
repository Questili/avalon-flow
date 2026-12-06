import { fixture, rule, type Fixture } from "../read-states.ts";
import { shapedAnswer } from "../shaped-answers.ts";
import { taskRecord } from "../surfaces.ts";

const label = "Appointment slips, draft proof";
const url = "https://ambermill.example/appointment-slips";
const displayed = `${label} · ${new URL(url).hostname}`;
const refused = "The record changed before this link could be attached.";

const ready = shapedAnswer(
  "owner",
  taskRecord.method,
  taskRecord.match,
  taskRecord.match,
  (item) => ({
    ...item,
    links: [
      {
        kind: "url",
        relation: "relates",
        target: url,
        chatId: null,
        label,
        createdAt: "2026-12-06T09:30:00.000Z",
      },
    ],
  }),
);

export function linkedTask(state: "add-pending" | "add-refused" | "attached" | "remove-pending") {
  const adding = state.startsWith("add-");
  const steps: NonNullable<Fixture["steps"]>[number][] = adding
    ? [
        { do: "tap", target: "role:button:Add a link" },
        { do: "type", target: "role:textbox:Web address", value: url },
        { do: "type", target: "role:textbox:Name (optional)", value: label },
        { do: "tap", target: "role:button:Add link" },
        { do: "scroll", target: state === "add-refused" ? refused : "role:button:Add link" },
      ]
    : [
        ...(state === "remove-pending"
          ? [{ do: "tap" as const, target: `role:button:Remove the link ${displayed}` }]
          : []),
        { do: "scroll", target: displayed },
      ];
  return fixture({
    id: `work.task-record.link-${state}`,
    title: `Task link: ${state.replaceAll("-", " ")}`,
    as: "owner",
    open: {
      ...taskRecord.open,
      phone: `${taskRecord.open.phone} (Linked${adding ? " → Add a link" : ""})`,
    },
    covers: {
      "add-pending": [
        "web.task-record-header.pending-kin-task-link-save",
        "web.task-record-header.pending-kin-task-link-cancel",
      ],
      "add-refused": ["web.task-record-header.failed-asyncresult-isfailure-outcome-4"],
      attached: ["phone.task.linked"],
      "remove-pending": ["web.task-record-header.pending-kin-task-link-remove"],
    }[state],
    steps,
    ...(adding
      ? {
          rules: [
            rule(
              "kin.work.linkAdd",
              state === "add-refused"
                ? {
                    kind: "fail",
                    error: { _tag: "KinChatError", reason: "invalid_state", message: refused },
                  }
                : { kind: "hang" },
              taskRecord.match,
            ),
          ],
        }
      : {
          setup: async (sim) => {
            await ready(sim);
            if (state === "remove-pending")
              await sim.addRule(rule("kin.work.linkRemove", { kind: "hang" }, taskRecord.match));
          },
        }),
    marker:
      state === "add-pending"
        ? { button: "Add link", disabled: true }
        : state === "add-refused"
          ? { text: refused }
          : state === "remove-pending"
            ? { button: `Remove the link ${displayed}`, disabled: true }
            : { text: displayed },
  });
}
