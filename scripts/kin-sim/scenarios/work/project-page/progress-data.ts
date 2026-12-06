import { fixture, rule, type Fixture } from "../read-states.ts";
import { object, rows, shapedAnswer } from "../shaped-answers.ts";
import { projectPage } from "../surfaces.ts";

const key = "P-1";
const more = { do: "tap", target: "Milestones, note for every task, history, details" } as const;
const week = { do: "tap", target: "This week" } as const;

export function projectProgress(
  state:
    | "milestones-huge"
    | "week-empty"
    | "week-one"
    | "week-huge"
    | "edit"
    | "closing"
    | "closed",
) {
  const weekly = "Nothing changed this week.";
  const lateMilestone = "Pilot 120 sends intake cards for review";
  const markers = {
    "milestones-huge": lateMilestone,
    "week-empty": weekly,
    "week-one": "Pilot desk checks the second contact box",
    "week-huge": "Pilot desk 120 opens the clinic proof",
    edit: "Edit project",
    closing: "More",
    closed: "Reopen",
  } as const;
  const text = markers[state];
  const scroll = { do: "scroll", target: text } as const;
  const steps: Fixture["steps"] = state.startsWith("week-")
    ? [more, week, scroll]
    : state.startsWith("milestones-")
      ? [more, scroll]
      : state === "edit"
        ? [{ do: "tap", target: "role:button:Edit" }]
        : state === "closing"
          ? [
              { do: "tap", target: "role:button:More" },
              { do: "tap", target: "role:menuitem:Mark done" },
            ]
          : [{ do: "tap", target: "role:button:More" }];
  return fixture({
    id: `work.project-page.${state}`,
    title: `Project page: ${state}`,
    as: "owner",
    open: { ...projectPage.open, phone: `${projectPage.open.phone} (Project)` },
    steps,
    covers: {
      "milestones-huge": ["web.project-page.empty-view-milestones-length-0.huge"],
      "week-empty": ["web.project-page.empty-view-changed-length-0"],
      "week-one": ["web.project-page.empty-view-changed-length-0.one"],
      "week-huge": ["web.project-page.empty-view-changed-length-0.huge"],
      edit: ["web.project-page.role-editing-canedit"],
      closing: [
        "web.project-page.pending",
        "web.project-page.pending-kin-projects-edit",
        "web.project-page.pending-more",
      ],
      closed: [
        "web.project-page.menu",
        "web.project-page.role-canchange-pinactions-canpin",
        "web.project-page.variant-pinactions-canpin",
      ],
    }[state],
    ...(state === "closing"
      ? { rules: [rule("kin.work.updateProject", { kind: "hang" }, { key })] }
      : state === "edit"
        ? {}
        : {
            setup: shapedAnswer("owner", projectPage.method, { key }, { key }, (page) => {
              if (state === "closed")
                return {
                  ...page,
                  project: {
                    ...object(page.project),
                    state: "done",
                    closedAt: "2026-12-06T09:00:00.000Z",
                  },
                };
              if (state.startsWith("week-")) {
                const first = rows(object(page.changedThisWeek).items)[0];
                if (first === undefined) throw new Error("Expected a project change in lifecycle");
                const n = state === "week-empty" ? 0 : state === "week-one" ? 1 : 120;
                const items = Array.from({ length: n }, (_, i) => ({
                  ...first,
                  seq: 120 - i,
                  record: {
                    ...object(first.record),
                    key: `W-${i + 801}`,
                    recordId: `rec_sim_week_task_${i + 1}`,
                    title:
                      n === 1 ? markers["week-one"] : `Pilot desk ${i + 1} opens the clinic proof`,
                    list: "work",
                  },
                }));
                return { ...page, changedThisWeek: { items, total: n } };
              }
              const first = rows(page.milestones)[0];
              if (first === undefined) throw new Error("Expected a project milestone in lifecycle");
              const milestones = Array.from({ length: 120 }, (_, i) => ({
                ...first,
                key: `M-${i + 801}`,
                recordId: `rec_sim_project_milestone_${i + 1}`,
                title: `Pilot ${i + 1} sends intake cards for review`,
                total: 4,
                done: i % 4,
              }));
              return { ...page, milestones };
            }),
          }),
    marker: state === "closing" ? { button: text, disabled: true } : { text },
  });
}
