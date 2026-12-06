import { failureAction, fixture, phoneOrg, rule, type Marker } from "../read-states.ts";
import { object, rows } from "../shaped-answers.ts";

const method = "kin.work.list";
const skeleton = '[role="dialog"] [data-slot="skeleton"].h-16';
const title = "Print the pilot clinic's desk slips";
const prefix = "web.person-tasks.";

export function personTasks(state: "loading" | "failed" | "empty" | "one" | "huge") {
  const markers = {
    loading: { selector: skeleton },
    failed: { text: "Couldn't load their tasks.", inDialog: true },
    empty: { text: "No open tasks you can see.", inDialog: true },
    one: { text: "1 open task", inDialog: true },
    huge: { text: "248 open tasks", inDialog: true },
  } as const satisfies Record<typeof state, Marker>;
  const marker = markers[state];
  return fixture({
    id: `work.person-tasks.${state}`,
    title: `A teammate's task preview: ${state}`,
    as: "owner",
    open: {
      web: "home",
      phone: `${phoneOrg} (Chats → message Zoya Sheikh → Profile → Tasks)`,
    },
    steps: [
      { do: "tap", target: "role:button:New chat, group, agent or teammate" },
      { do: "tap", target: "role:menuitem:Message someone" },
      { do: "tap", target: "role:button:Message Zoya Sheikh" },
      { do: "tap", target: "role:button:Zoya Sheikh: open details" },
      { do: "scroll", target: "selector" in marker ? `css:${marker.selector}` : marker.text },
    ],
    covers: {
      loading: [prefix + "loading-kin-person-tasks-none", "phone.person-tasks.loading"],
      failed: [prefix + "failed-asyncresult-isfailure-result", "phone.person-tasks.failed"],
      empty: [prefix + "empty-total-0", "phone.person-tasks.none"],
      one: [prefix + "empty-total-0.one"],
      huge: [prefix + "empty-total-0.huge", "phone.person-tasks.many"],
    }[state],
    setup: async (sim) => {
      const who = object(await sim.rpc("zoya", "kin.access.me", {}));
      const match = { owner: { _tag: "person", personId: who.personId }, open: true, limit: 20 };
      if (state === "loading" || state === "failed") {
        await sim.addRule(
          rule(
            method,
            state === "loading" ? { kind: "hang" } : failureAction(method, "busy"),
            match,
          ),
        );
        return;
      }
      const live = object(await sim.rpc("owner", method, match));
      const [sample] = rows(live.records);
      if (sample === undefined) throw new Error("Expected a task held by the seeded teammate");
      const count = state === "huge" ? 20 : state === "one" ? 1 : 0;
      const records = Array.from({ length: count }, (_, index) => ({
        ...sample,
        title: count === 1 ? title : `Clinic desk ${index + 1}: ${title}`,
        key: `W-${801 + index}`,
        recordId: `rec_sim_person_preview_${index}`,
      }));
      await sim.addRule(
        rule(
          method,
          {
            kind: "replace",
            value: {
              ...live,
              records,
              total: state === "huge" ? 248 : count,
              nextCursor: state === "huge" ? "fixture-person-page-two" : null,
            },
          },
          match,
        ),
      );
    },
    marker,
  });
}
