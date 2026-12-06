import { fixture, type Fixture, rule } from "../read-states.ts";
import { taskRecord } from "../surfaces.ts";

const steps = [
  { do: "tap", target: "role:button:Zoya Sheikh. Give to someone else" },
] as const satisfies Fixture["steps"];

export function assignment(state: "pick" | "holding" | "refused") {
  const base = {
    id: `work.assign.${state}`,
    title: `Give this task to a person: ${state}`,
    as: "owner",
    open: { ...taskRecord.open, phone: `${taskRecord.open.phone} (Task → Give to someone)` },
  } as const;
  if (state === "pick")
    return fixture({
      ...base,
      covers: ["web.task-record-sheet.menu-4", "phone.task.menu-give", "phone.task-assign.pick"],
      steps,
      marker: { text: "Dev Malhotra" },
    });
  const pending = state === "holding";
  const problem = "This task can only be reassigned by the project lead.";
  return fixture({
    ...base,
    covers: pending ? ["phone.task-assign.saving"] : ["phone.task-assign.problem"],
    steps: [...steps, { do: "tap", target: 'css:[role=menuitem]:has-text("Dev Malhotra")' }],
    rules: [
      rule(
        "kin.work.assign",
        pending
          ? { kind: "hang" }
          : {
              kind: "fail",
              error: { _tag: "KinChatError", reason: "not_allowed", message: problem },
            },
        taskRecord.match,
      ),
    ],
    marker: { text: pending ? "Saving…" : problem },
  });
}
