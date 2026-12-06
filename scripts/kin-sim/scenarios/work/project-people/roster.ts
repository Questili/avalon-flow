import { fixture, rule } from "../read-states.ts";
import { object, rows } from "../shaped-answers.ts";
import { projectPage } from "../surfaces.ts";

const key = { key: "P-1" };
const directory = "kin.people.list";
const total = 72;

export function roster(state: "empty" | "one" | "huge") {
  const prefix = "web.project-people.";
  const text = {
    empty: "Nobody else is on it yet.",
    one: "Dev Malhotra",
    huge: "Show 64 more people",
  }[state];
  return fixture({
    id: `work.project-people.roster-${state}`,
    title: `Project roster: ${state}`,
    as: "owner",
    open: { ...projectPage.open, phone: `${projectPage.open.phone} (Project → People)` },
    steps: [{ do: "scroll", target: text }],
    covers: {
      empty: [prefix + "empty-view-people-length-0", prefix + "variant-changes"],
      one: [
        prefix + "empty-view-people-length-0.one",
        prefix + "empty-view-people-length-0-changes.one",
        prefix + "role-row-lead-props-onchangelead-null",
      ],
      huge: [
        prefix + "empty-view-people-length-0.huge",
        prefix + "empty-view-people-length-0-changes.huge",
        prefix + "role-changes-row-member",
        "phone.project-people.section",
      ],
    }[state],
    setup: async (sim) => {
      const page = object(await sim.rpc("owner", projectPage.method, key));
      const present = rows(page.people);
      const [lead] = present;
      if (lead === undefined || lead.lead !== true)
        throw new Error("Expected the seeded project lead");
      const rules = [];
      let people: ReadonlyArray<unknown> = state === "empty" ? [] : [lead];
      if (state === "huge") {
        const team = object(await sim.rpc("owner", directory, {}));
        const original = rows(team.people);
        const additions = Array.from({ length: total - present.length }, (_, index) => ({
          personId: `fixture-clinic-worker-${index + 1}`,
          displayName: `Clinic desk ${index + 1} · appointment and referral coordinator`,
          handle: `clinic_desk_${index + 1}`,
          access: "member",
          githubLogin: null,
          orgId: original[0]?.orgId,
        }));
        people = [
          ...present,
          ...additions.map(({ personId }, index) => ({
            who: { _tag: "person", personId },
            lead: false,
            member: true,
            open: index % 5,
            late: 0,
          })),
        ];
        rules.push(
          rule(directory, {
            kind: "replace",
            value: { ...team, people: [...original, ...additions] },
          }),
        );
      }
      rules.push(rule(projectPage.method, { kind: "replace", value: { ...page, people } }, key));
      await sim.setRules(rules);
    },
    marker: { text },
  });
}
