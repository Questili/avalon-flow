import { fixture, rule, type Fixture } from "../read-states.ts";
import { projectPage } from "../surfaces.ts";

const openForm = [
  { do: "tap", target: "More" },
  { do: "tap", target: "role:button:Add milestone" },
] as const satisfies Fixture["steps"];

export function milestone(state: "empty" | "waiting" | "failed") {
  const base = {
    id: `work.milestone.${state}`,
    title: `New milestone: ${state}`,
    as: "owner",
    open: {
      ...projectPage.open,
      phone: `${projectPage.open.phone} (Project → Milestones → Add milestone)`,
    },
  } as const;
  if (state === "empty")
    return fixture({
      ...base,
      covers: [
        "web.project-page.variant-addingmilestone",
        "web.work-forms-client-project-contact-milestone.dialog",
        "web.work-forms-client-project-contact-milestone.dialog-2",
      ],
      steps: openForm,
      marker: { text: "Name", inDialog: true },
    });
  const pending = state === "waiting";
  const problem = "This project is no longer accepting milestones.";
  return fixture({
    ...base,
    covers: pending
      ? [
          "web.work-forms-client-project-contact-milestone.pending",
          "web.work-forms-client-project-contact-milestone.pending-2",
        ]
      : ["web.work-shared-parts-notices-load-failed.banner-outline-2"],
    steps: [
      ...openForm,
      { do: "type", target: "role:textbox:Name", value: "Review the pilot's first intake week" },
      { do: "tap", target: "css:[role=dialog] button[type=submit]" },
    ],
    rules: [
      rule(
        "kin.work.create",
        pending
          ? { kind: "hang" }
          : {
              kind: "fail",
              error: { _tag: "KinChatError", reason: "invalid_state", message: problem },
            },
        { list: "milestones", project: "P-1" },
      ),
    ],
    marker: pending
      ? { button: "Add milestone", disabled: true }
      : { text: problem, inDialog: true },
  });
}
