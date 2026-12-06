import { fixture, rule, type Fixture } from "../read-states.ts";
import { object, shapedAnswer } from "../shaped-answers.ts";
import { projectPage } from "../surfaces.ts";

const body = "Run the intake check with the front desk before moving a task to done.";
const problem = "The studio's project note has already moved.";
const key = { key: "P-1" };
const setup = shapedAnswer("owner", projectPage.method, key, key, (live) => {
  const project = object(live.project);
  return {
    ...live,
    note: {
      body,
      at: "2026-12-06T09:00:00.000Z",
      by: project.owner,
      project: { key: "P-1", title: project.name, recordId: project.recordId },
    },
  };
});

export function projectNote(
  state: "read" | "editing" | "long" | "saving" | "failed" | "clear-pending",
) {
  const steps: NonNullable<Fixture["steps"]>[number][] = [
    { do: "tap", target: "role:button:More Milestones, note for every task, history, details" },
  ];
  const base = {
    id: `work.project-note.${state}`,
    title: `Project note: ${state}`,
    as: "owner",
    open: {
      ...projectPage.open,
      phone: `${projectPage.open.phone} (Project → Note for every task)`,
    },
    steps,
  } as const;
  if (state === "read")
    return fixture({
      ...base,
      setup,
      covers: [
        "phone.project.note",
        "phone.project-note.read",
        "web.project-note.loading-draft-null",
      ],
      steps: [...steps, { do: "scroll", target: body }],
      marker: { text: body },
    });
  steps.push({ do: "tap", target: "role:button:Edit Note for every task" });
  if (state === "clear-pending")
    return fixture({
      ...base,
      covers: ["web.project-note.pending-kin-project-note-clear"],
      steps: [
        ...steps,
        { do: "tap", target: "role:button:Clear" },
        { do: "scroll", target: "role:button:Clear" },
      ],
      setup: async (sim) => {
        await setup(sim);
        await sim.addRule(rule("kin.work.projectNote", { kind: "hang" }, { ...key, body: "" }));
      },
      marker: { button: "Clear", disabled: true },
    });
  if (state === "editing")
    return fixture({
      ...base,
      covers: ["phone.project-note.editing"],
      steps: [...steps, { do: "scroll", target: "role:button:Save" }],
      marker: { button: "Save", disabled: false },
    });
  const longer = "Review every open task with the clinic before marking anything done. ".repeat(66);
  steps.push({
    do: "type",
    target: "role:textbox:Note for every task",
    value: state === "long" ? longer : body,
  });
  if (state === "long")
    return fixture({
      ...base,
      covers: ["web.project-note.failed-toolong-problem-null", "phone.project-note.too-long"],
      steps: [...steps, { do: "scroll", target: "Keep a note under 4,000 characters." }],
      marker: { text: "Keep a note under 4,000 characters." },
    });
  steps.push({ do: "tap", target: "role:button:Save" });
  if (state === "saving")
    return fixture({
      ...base,
      covers: ["web.project-note.pending-kin-project-note-save", "web.project-note.pending"],
      rules: [rule("kin.work.projectNote", { kind: "hang" }, key)],
      steps: [...steps, { do: "scroll", target: "role:button:Save" }],
      marker: { button: "Save", disabled: true },
    });
  return fixture({
    ...base,
    covers: ["web.project-note.failed-asyncresult-isfailure-outcome", "phone.project-note.problem"],
    rules: [
      rule(
        "kin.work.projectNote",
        {
          kind: "fail",
          error: { _tag: "KinChatError", reason: "invalid_state", message: problem },
        },
        key,
      ),
    ],
    steps: [...steps, { do: "scroll", target: problem }],
    marker: { text: problem },
  });
}
