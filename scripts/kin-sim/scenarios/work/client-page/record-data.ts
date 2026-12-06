import { fixture, rule, type Fixture } from "../read-states.ts";
import { object, rows, shapedAnswer } from "../shaped-answers.ts";
import { clientPage } from "../surfaces.ts";

const key = "C-1";
const details = [{ do: "tap", target: "Details" }] as const satisfies Fixture["steps"];

export function clientRecord(
  state:
    | "next-empty"
    | "next-one"
    | "next-huge"
    | "projects-empty"
    | "projects-one"
    | "projects-huge"
    | "renewal"
    | "details"
    | "saving",
) {
  const nextSize = state === "next-huge" ? 220 : state === "next-one" ? 1 : 0;
  const projectSize = state === "projects-huge" ? 120 : state === "projects-one" ? 1 : 0;
  const projectTitle = "Lumen Grove patient booking app";
  const scroll = (text: string) => [{ do: "scroll", target: text }] as const;
  const manyWork = "All 220 open tasks";
  const manyProjects = "All 120 projects";
  const terms = "No terms noted.";
  const text = {
    "next-empty": "No next step",
    "next-one": "Design the booking flow screens",
    "next-huge": manyWork,
    "projects-empty": "No projects for them yet.",
    "projects-one": projectTitle,
    "projects-huge": manyProjects,
    renewal: "Renews 11 Dec",
    details: terms,
    saving: "role:button:More",
  }[state];
  const steps: Fixture["steps"] =
    state === "details"
      ? [...details, ...scroll(terms)]
      : state === "saving"
        ? [
            { do: "tap", target: "role:button:More" },
            { do: "tap", target: "role:menuitem:Make it a prospect again" },
            ...scroll(text),
          ]
        : state === "next-empty"
          ? scroll('css:section p:text-is("No next step")')
          : scroll(text);
  return fixture({
    id: `work.client-page.${state}`,
    title: `Client details: ${state}`,
    as: "owner",
    open: clientPage.open,
    covers: {
      "next-empty": ["web.clients.empty-next-rows-length-0"],
      "next-one": ["web.clients.empty-next-rows-length-0.one"],
      "next-huge": ["web.clients.empty-next-rows-length-0.huge"],
      "projects-empty": [
        "web.clients.empty-view-projects-length-0",
        "web.clients.role-can-owner-view-adds-view-closed",
      ],
      "projects-one": ["web.clients.empty-view-projects-length-0.one"],
      "projects-huge": ["web.clients.empty-view-projects-length-0.huge"],
      renewal: ["web.clients.badge-view-contract-soon-kin-promises-contract"],
      details: [
        "web.clients.role-can-owner-2",
        "web.clients.loading-view-terms-null",
        "web.clients.variant-full",
        "web.clients.loading-view-notes-null",
        "web.clients.role-can-owner-3",
      ],
      saving: ["web.clients.pending-kin-clients-edit", "web.clients.pending-more"],
    }[state],
    steps,
    ...(state === "saving"
      ? { rules: [rule("kin.work.updateParty", { kind: "hang" }, { key })] }
      : state === "details"
        ? {}
        : {
            setup: shapedAnswer("owner", clientPage.method, { key }, { key }, (page) => {
              if (state === "renewal")
                return {
                  ...page,
                  contract: { project: "P-1", renewsOn: "2026-12-11", soon: true },
                };
              if (state.startsWith("next-")) {
                const list = object(page.weOwe);
                const first = rows(list.records).find((item) => item.key === "W-1");
                if (first === undefined) throw new Error("Expected the lifecycle task W-1");
                const records =
                  nextSize === 220
                    ? Array.from({ length: 5 }, (_, i) => ({
                        ...first,
                        key: `W-${i + 801}`,
                        recordId: `rec_sim_client_task_${i + 801}`,
                        title: `Intake desk ${i + 1} checks the second contact line before printing`,
                      }))
                    : nextSize === 1
                      ? [first]
                      : [];
                return { ...page, weOwe: { ...list, records, total: nextSize } };
              }
              const project = rows(page.projects)[0];
              if (project === undefined) throw new Error("Expected the lifecycle project P-1");
              return {
                ...page,
                projects:
                  projectSize === 0
                    ? []
                    : projectSize === 1
                      ? [project]
                      : Array.from({ length: 5 }, (_, i) => ({
                          ...project,
                          key: `P-${i + 801}`,
                          recordId: `rec_sim_client_project_${i + 801}`,
                          name: `Health desk ${i + 1} appointment pilot`,
                        })),
                projectsTotal: projectSize,
              };
            }),
          }),
    marker: state === "saving" ? { button: "More", disabled: true } : { text },
  });
}
