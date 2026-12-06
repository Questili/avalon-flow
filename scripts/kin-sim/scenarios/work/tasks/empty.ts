import { fixture, rule } from "../read-states.ts";
import { tasks } from "../surfaces.ts";

export default fixture({
  id: "work.tasks.empty",
  title: "Tasks: nothing open",
  covers: ["web.tasks.notice-notice", "phone.tasks.nothing", "phone.tasks.nothing-add"],
  as: "owner",
  open: { ...tasks.open, phone: `${tasks.open.phone} (Tasks → Team / Everyone)` },
  steps: [{ do: "tap", target: 'css:button[aria-label^="Team,"]' }],
  rules: [
    rule("kin.work.subscribe", {
      kind: "replace",
      value: {
        _tag: "counts",
        seq: 0,
        asOf: "2026-12-06T09:00:00.000Z",
        whole: true,
        open: 0,
        doing: 0,
        waiting: 0,
        closed: 0,
        late: 0,
        dueThisWeek: 0,
        owners: [],
        parties: [],
        projects: [],
      },
    }),
    rule(
      tasks.method,
      {
        kind: "replace",
        value: {
          records: [],
          total: 0,
          nextCursor: null,
          seq: 0,
          asOf: "2026-12-06T09:00:00.000Z",
        },
      },
      { open: true },
    ),
  ],
  marker: { text: "Nothing open" },
});
