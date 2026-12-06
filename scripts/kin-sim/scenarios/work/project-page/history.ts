import { fixture, rule, type Marker } from "../read-states.ts";
import { object, rows } from "../shaped-answers.ts";
import { projectPage } from "../surfaces.ts";

const key = "P-1";
const tap = { do: "tap", target: 'css:[data-slot="kin-since-looked"]' } as const;
const historyMethod = "kin.work.history";

export function projectHistory(state: "loading" | "empty" | "more") {
  const marker = {
    loading: { status: "History" },
    empty: { text: "Nothing has happened yet.", inDialog: true },
    more: { button: "Show earlier", inDialog: true },
  } as const satisfies Record<typeof state, Marker>;
  return fixture({
    id: `work.project-page.history-${state}`,
    title: `Project history: ${state}`,
    as: "owner",
    open: { ...projectPage.open, phone: `${projectPage.open.phone} (Since you looked → History)` },
    steps: state === "more" ? [tap, { do: "scroll", target: "role:button:Show earlier" }] : [tap],
    covers: {
      loading: [
        "web.project-page.role-ownerlevel-historyopen",
        "web.project-page.sheet-kin-clients-history",
        "web.project-page.loading-history-state-loading",
        "web.project-page.loading",
        "phone.project.history-loading",
      ],
      empty: ["phone.project.history-empty"],
      more: ["web.project-page.many-history-state-more", "phone.project.history"],
    }[state],
    setup: async (sim) => {
      const page = object(await sim.rpc("owner", projectPage.method, { key }));
      const recent = rows(object(page.changedThisWeek).items);
      const [first] = recent;
      if (first === undefined) throw new Error("Expected the lifecycle project's first change");
      await sim.setRules([
        rule(
          projectPage.method,
          {
            kind: "replace",
            value: {
              ...page,
              lookedAt: "2026-12-05T09:00:00.000Z",
              sinceLooked: { total: recent.length, items: recent.slice(0, 3) },
            },
          },
          { key },
        ),
        ...(state === "more"
          ? [
              {
                ...rule(
                  historyMethod,
                  {
                    kind: "replace",
                    value: { items: [{ ...first, seq: 0 }], nextCursor: null, seq: page.seq },
                  },
                  { key, cursor: "project-history-older" },
                ),
                id: "work.project.history.older",
              },
            ]
          : []),
        rule(
          historyMethod,
          state === "loading"
            ? { kind: "hang" }
            : {
                kind: "replace",
                value: {
                  items:
                    state === "empty"
                      ? []
                      : Array.from({ length: 50 }, (_, i) => ({ ...first, seq: 50 - i })),
                  nextCursor: state === "empty" ? null : "project-history-older",
                  seq: page.seq,
                },
              },
          { key },
        ),
      ]);
    },
    ...(state === "more"
      ? {
          proofRules: ["work.kin.work.project.replace", "work.kin.work.history.replace"],
        }
      : {}),
    marker: marker[state],
  });
}
