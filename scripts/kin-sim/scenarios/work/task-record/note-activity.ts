import { fixture, rule, type Fixture } from "../read-states.ts";
import { shapedAnswer } from "../shaped-answers.ts";
import { taskRecord } from "../surfaces.ts";

const body = "The pilot receptionist can try the slips after lunch.";
const olderBody = "The first pilot proof was printed without a second contact box.";
const failed = "Earlier notes couldn't be read from this host.";
const comment = (by: unknown, index: number, words: string) => ({
  commentId: `clinic-note-${index}`,
  seq: index,
  at: "2026-12-06T09:30:00.000Z",
  by,
  body: words,
  files: [],
  canRemove: true,
});

export function taskActivity(state: "one" | "huge" | "remove" | "earlier" | "earlier-failed") {
  const earlier = state.startsWith("earlier");
  const steps: NonNullable<Fixture["steps"]>[number][] = [];
  if (state === "remove") steps.push({ do: "tap", target: "role:button:Remove this note" });
  else if (earlier)
    steps.push(
      { do: "tap", target: "role:button:Earlier notes · 1" },
      { do: "scroll", target: state === "earlier" ? olderBody : failed },
    );
  else steps.push({ do: "scroll", target: state === "huge" ? "Earlier notes · 117" : body });
  const fromOwner = { _tag: "person", personId: "kin-default-owner" };
  return fixture({
    id: `work.task-record.notes-${state}`,
    title: `Task activity: ${state}`,
    as: "owner",
    open: { ...taskRecord.open, phone: `${taskRecord.open.phone} (Activity)` },
    covers: {
      one: [
        "web.task-record-header.empty-fold-lines-length-0-local-sending-length-0.one",
        "phone.task.activity",
      ],
      huge: ["web.task-record-header.empty-fold-lines-length-0-local-sending-length-0.huge"],
      remove: [
        "web.task-record-header.dialog-kin-task-note-copy-removetitle",
        "phone.task.confirm-delete-comment",
      ],
      earlier: ["phone.task.activity-earlier"],
      "earlier-failed": ["web.task-record-header.failed-asyncresult-isfailure-outcome-2"],
    }[state],
    steps,
    setup: async (sim) => {
      await shapedAnswer(
        "owner",
        taskRecord.method,
        taskRecord.match,
        taskRecord.match,
        (item) => ({
          ...item,
          changes: [],
          comments:
            state === "huge"
              ? Array.from({ length: 50 }, (_, i) =>
                  comment(
                    item.createdBy,
                    i + 71,
                    `Pilot desk ${i + 71}: leave space for the second contact number and check the fold.`,
                  ),
                )
              : [comment(item.createdBy, earlier ? 2 : 1, body)],
          olderComments: earlier || state === "huge",
          olderCommentCount: state === "huge" ? 70 : earlier ? 1 : 0,
        }),
      )(sim);
      if (earlier)
        await sim.addRule(
          rule(
            "kin.work.comments",
            state === "earlier"
              ? {
                  kind: "replace",
                  value: {
                    comments: [comment(fromOwner, 1, olderBody)],
                    older: false,
                    changes: [],
                  },
                }
              : {
                  kind: "fail",
                  error: { _tag: "KinChatError", reason: "invalid_state", message: failed },
                },
            taskRecord.match,
          ),
        );
    },
    marker:
      state === "remove"
        ? { text: "Remove this note?" }
        : state === "huge"
          ? { button: "Earlier notes · 117" }
          : { text: state === "earlier" ? olderBody : state === "earlier-failed" ? failed : body },
  });
}
