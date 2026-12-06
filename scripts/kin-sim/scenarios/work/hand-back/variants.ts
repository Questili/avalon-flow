import { fixture, type Fixture, phoneWork, rule } from "../read-states.ts";

const steps = [
  { do: "tap", target: "role:button:More" },
  { do: "tap", target: "role:menuitem:Hand back" },
] as const satisfies Fixture["steps"];

export function handBack(state: "ready" | "pending" | "failed") {
  const base = {
    id: `work.hand-back.${state}`,
    title: `Hand back a task: ${state}`,
    as: "teammate",
    open: { web: "tasks?task=W-1", phone: `${phoneWork}/W-1 (Task → Hand back)` },
  } as const;
  if (state === "ready")
    return fixture({
      ...base,
      covers: [
        "web.task-record-sheet.dialog-kin-work-hand-back-title",
        "phone.task-hand-back.ready",
      ],
      steps,
      marker: { text: "Hand back this task?" },
    });
  return fixture({
    ...base,
    covers:
      state === "pending"
        ? [
            "web.task-record-sheet.pending-kin-work-copy-cancel",
            "web.task-record-sheet.pending-2",
            "phone.task-hand-back.pending",
          ]
        : [
            "web.task-record-sheet.failed-failed",
            "web.task-record-sheet.failed-asyncresult-isfailure-outcome",
            "phone.task-hand-back.failed",
          ],
    steps: [
      ...steps,
      {
        do: "type",
        target: "role:textbox:Why (optional)",
        value: "The clinic needs a decision on the paper proofs first.",
      },
      { do: "tap", target: "role:button:Hand back" },
    ],
    rules: [
      rule(
        "kin.work.handBack",
        state === "pending"
          ? { kind: "hang" }
          : {
              kind: "fail",
              error: {
                _tag: "KinChatError",
                reason: "conflict",
                message: "This task was already reassigned.",
              },
            },
        { key: "W-1" },
      ),
    ],
    marker:
      state === "pending"
        ? { button: "Hand back", disabled: true }
        : { text: "Couldn't hand it back." },
  });
}
