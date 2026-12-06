import type { SimRule } from "../../../types.ts";
import { fixture, rule, type Fixture } from "../read-states.ts";
import { object, rows } from "../shaped-answers.ts";
import { tasks } from "../surfaces.ts";

const method = "kin.work.list";
const secondPage = "work-task-page-2";
const title =
  "Review the clinic intake proof with the nurse who takes late bookings before giving the printed slips to the studio";

export function taskPageSize(state: "one" | "huge" | "paging" | "page-failed") {
  const total = state === "one" ? 1 : 220;
  const pageSize = state === "huge" ? 80 : state === "one" ? 1 : 50;
  const firstPage = "work.task-page-size.first";
  const setup: NonNullable<Fixture["setup"]> = async (sim) => {
    const live = object(await sim.rpc("owner", method, { byMove: true, open: true, limit: 5 }));
    const seed = rows(live.records).find(({ key }) => key === "W-1");
    if (seed === undefined) throw new Error("Expected the lifecycle task W-1");
    const records =
      state === "one"
        ? [seed]
        : Array.from({ length: total }, (_, i) => ({
            ...seed,
            key: `W-${10_000 + i}`,
            recordId: `rec_sim_work_task_${i + 1}`,
            title: `Pilot ${i + 1}: ${title}`,
          }));
    const counts = {
      needsYou: 0,
      waiting: total,
      rest: 0,
      doneRecently: 0,
      noDate: 0,
      comingUp: 0,
    };
    const page = (start: number, end: number) => {
      const selected = records.slice(start, end);
      return {
        ...live,
        records: selected,
        total,
        counts,
        nextCursor: end >= total ? null : `work-task-page-${Math.floor(start / 80) + 2}`,
        moves: selected.map(({ key }) => ({ key, group: "waiting" })),
      };
    };
    const at = (pageToken: string, action: SimRule["action"]): SimRule => ({
      ...rule(method, action, { byMove: true, cursor: pageToken }),
      id: `work.task-page-size.${pageToken}`,
    });
    const rest =
      state === "one"
        ? []
        : state === "huge"
          ? [
              at(secondPage, { kind: "replace", value: page(80, 160) }),
              at("work-task-page-3", { kind: "replace", value: page(160, 220) }),
            ]
          : [
              at(
                secondPage,
                state === "paging"
                  ? { kind: "hang" }
                  : { kind: "defect", message: "The second task page did not answer." },
              ),
            ];
    await sim.setRules([
      ...rest,
      {
        ...rule(method, { kind: "replace", value: page(0, pageSize) }, tasks.match),
        id: firstPage,
      },
    ]);
  };
  const covers = {
    one: "phone.tasks.one",
    huge: "phone.tasks.huge",
    paging: "phone.tasks.show-more-loading",
    "page-failed": "phone.tasks.show-more-failed",
  } as const;
  const paged = state === "paging" || state === "page-failed";
  return fixture({
    id: `work.task-page-size.${state}`,
    title: `Tasks: ${state}`,
    as: "owner",
    covers: [covers[state]],
    open: {
      ...tasks.open,
      phone: paged ? `${tasks.open.phone} (scroll down → Show more)` : tasks.open.phone,
    },
    setup,
    ...(state === "huge" ? { proofRules: [firstPage] } : {}),
    ...(paged
      ? {
          steps: [
            { do: "scroll", target: "css:[data-kin-row]", value: "end" },
            {
              do: "scroll",
              target: state === "paging" ? "Showing 50 of 220" : "Couldn't load more.",
            },
          ],
        }
      : {}),
    marker:
      state === "paging"
        ? { button: "Show more", disabled: true }
        : state === "page-failed"
          ? { text: "Couldn't load more.", retry: true }
          : { text: state === "one" ? "Design the booking flow screens" : `Pilot 1: ${title}` },
  });
}
