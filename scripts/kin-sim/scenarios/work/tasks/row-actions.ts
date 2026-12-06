import { fixture, rule } from "../read-states.ts";
import { object, rows, shapedAnswer } from "../shaped-answers.ts";
import { tasks } from "../surfaces.ts";

const key = "W-1";
const title = "Design the booking flow screens";
const gone = "This task moved to another project while you were looking at it.";

export function listRow(
  mode: "tick" | "pending" | "failed" | "undo" | "urgent" | "read-only" | "private" | "suggested",
) {
  const stateAction = mode === "pending" || mode === "failed" || mode === "undo";
  const suggestion = mode === "suggested";
  const shape =
    mode === "pending" ||
    mode === "urgent" ||
    mode === "read-only" ||
    mode === "private" ||
    suggestion;
  const keep = `Keep: ${title}`;
  const as = "owner";
  return fixture({
    id: `work.tasks.row-${mode}`,
    title: `Task list row: ${mode}`,
    as,
    open: tasks.open,
    covers: {
      tick: ["web.tasks.variant-tail", "phone.tasks.row.tick", "phone.tasks.row.plain"],
      pending: ["web.tasks.pending"],
      failed: ["phone.tasks.change-failed"],
      undo: ["web.tasks.toast-success-kin-work-copy-undo", "phone.tasks.undo-toast"],
      urgent: ["web.tasks.variant-line-urgent", "phone.tasks.row.urgent"],
      "read-only": ["web.tasks.loading-tick-null-onact-null", "phone.tasks.row.no-tick"],
      private: ["phone.tasks.row.private"],
      suggested: ["web.tasks.variant-row-suggested-onact-null", "phone.tasks.row.suggested"],
    }[mode],
    ...(shape
      ? {
          setup: async (sim) => {
            await shapedAnswer(as, tasks.method, tasks.match, tasks.match, (answer) => ({
              ...answer,
              records: rows(answer.records).map(({ can, ...row }) =>
                row.key !== key
                  ? { ...row, can }
                  : {
                      ...row,
                      ...(mode === "pending" ? {} : { can }),
                      ...(mode === "urgent" ? { urgent: true } : {}),
                      ...(mode === "private" ? { sensitive: true } : {}),
                      ...(mode === "read-only" ? { can: { ...object(can), states: [] } } : {}),
                      ...(suggestion
                        ? { confirmed: false, can: { ...object(can), confirm: true } }
                        : {}),
                    },
              ),
            }))(sim);
            if (mode === "pending")
              await sim.addRule(rule("kin.work.update", { kind: "hang" }, { key, state: "done" }));
          },
        }
      : mode === "undo"
        ? {
            setup: async (sim) => {
              const record = object(await sim.rpc(as, "kin.work.get", { key }));
              await sim.addRule(
                rule(
                  "kin.work.update",
                  {
                    kind: "replace",
                    value: {
                      ...record,
                      state: "done",
                      rev: Number(record.rev) + 1,
                      closedAt: "2026-12-06T09:00:00.000Z",
                    },
                  },
                  { key, state: "done" },
                ),
              );
            },
          }
        : stateAction
          ? {
              rules: [
                rule(
                  "kin.work.update",
                  mode === "pending"
                    ? { kind: "hang" }
                    : {
                        kind: "fail",
                        error: { _tag: "KinChatError", reason: "invalid_state", message: gone },
                      },
                  { key, state: "done" },
                ),
              ],
            }
          : {}),
    ...(stateAction ? { steps: [{ do: "tap", target: `role:button:Mark done: ${title}` }] } : {}),
    marker:
      mode === "undo"
        ? { button: "Undo" }
        : mode === "failed"
          ? { text: `${title}: ${gone}` }
          : mode === "pending"
            ? { button: `Reopen: ${title}`, disabled: true }
            : mode === "read-only"
              ? { button: `Mark done: ${title}`, hidden: true }
              : mode === "suggested"
                ? { button: keep }
                : { text: title },
  });
}
