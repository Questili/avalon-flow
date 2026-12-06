import { fixture } from "../read-states.ts";
import { shapedAnswer } from "../shaped-answers.ts";
import { taskRecord } from "../surfaces.ts";

const prefix = "web.task-record-sheet.";
const ref = (i: number, title: string, deleted = false) => {
  const key = `D-${801 + i}`;
  return {
    kind: "record",
    relation: "relates",
    target: key,
    chatId: null,
    label: null,
    createdAt: "2026-12-06T09:30:00.000Z",
    record: { recordId: `rec_sim_linked_doc_${i}`, key, title },
    ...(deleted ? { deleted: true } : {}),
  };
};

export function linkedRecords(state: "one" | "huge" | "archived" | "closed-chat") {
  const title = "Pilot clinic intake form";
  const shown = {
    one: title,
    huge: "35 more",
    archived: "Deleted",
    "closed-chat": "Where this came from: a chat with Clinic desk",
  }[state];
  const link =
    state === "closed-chat"
      ? {
          kind: "message",
          relation: "source",
          target: "fixture-closed-chat-message",
          chatId: null,
          closedChat: { agent: "Clinic desk" },
          label: null,
          createdAt: "2026-12-06T09:30:00.000Z",
        }
      : ref(0, title, state === "archived");
  return fixture({
    id: `work.task-record.linked-${state}`,
    title: `Task linked records: ${state.replaceAll("-", " ")}`,
    as: "owner",
    open: { ...taskRecord.open, phone: `${taskRecord.open.phone} (Linked)` },
    covers: {
      one: [prefix + "empty-linked-groups-length-0-children-null-linked-unlisted-0.one"],
      huge: [prefix + "empty-linked-groups-length-0-children-null-linked-unlisted-0.huge"],
      archived: [prefix + "variant-item-deleted-true"],
      "closed-chat": [prefix + "loading-open-null"],
    }[state],
    setup: shapedAnswer("owner", taskRecord.method, taskRecord.match, taskRecord.match, (item) => ({
      ...item,
      links: [link],
      linkedFrom:
        state === "huge"
          ? Array.from({ length: 39 }, (_, i) =>
              ref(
                i + 1,
                `Pilot clinic intake sheet ${i + 2}: review the field order before printing`,
              ),
            )
          : [],
      linkedFromMore: state === "huge" ? 180 : 0,
    })),
    steps: [{ do: "scroll", target: shown }],
    marker: { text: shown },
  });
}
