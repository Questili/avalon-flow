import type { KinTaskCardState } from "@t3tools/contracts";
import { fixture, phoneOrg, rule } from "../read-states.ts";
import { object, rows } from "../shaped-answers.ts";

const method = "kin.chat.subscribe";
const title = "Check the pilot clinic's intake forms";
const labels = {
  shown: title,
  working: "Working",
  waiting: "Waiting",
  needs_decision: "Needs your decision",
  blocked: "Blocked",
  done: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
} as const satisfies Record<KinTaskCardState["status"] | "shown", string>;

export function chatTask(state: keyof typeof labels) {
  const status = state === "shown" ? "waiting" : state;
  return fixture({
    id: `work.task-card.${state.replaceAll("_", "-")}`,
    title: `Task card in chat: ${labels[state]}`,
    as: "owner",
    covers: [`web.kin-chat.card.task.${state}`],
    open: { web: "home", phone: `${phoneOrg} (Chats → Chief of staff)` },
    steps: [{ do: "tap", target: "Chief of staff" }],
    setup: async (sim) => {
      const answer = object(await sim.rpc("owner", "kin.leads.list", {}));
      const lead = rows(answer.leads).find((item) => item.name === "Chief of staff");
      if (lead === undefined) throw new Error("No Chief of staff in the lifecycle seed");
      const { orgId, ownerChatId: chatId } = lead;
      const [backlog] = rows(await sim.rpc("owner", method, { chatId }));
      if (backlog?._tag !== "backlog" || typeof backlog.lastSeq !== "number")
        throw new Error("Expected the Chief of staff's seeded chat backlog");
      const messages = rows(backlog.messages);
      const previous = messages.findLast((message) => object(message.author)._tag === "agent");
      if (previous === undefined || typeof previous.createdAt !== "string")
        throw new Error("Expected the Chief of staff's seeded reply");
      const at = new Date(Date.parse(previous.createdAt) + 1000).toISOString();
      const seq = backlog.lastSeq + 1;
      const messageId = "work-card-fixture-message";
      const widgetId = `task:work-card-fixture-${state}`;
      const value = {
        ...backlog,
        lastSeq: seq,
        widgets: [
          ...rows(backlog.widgets),
          {
            orgId,
            chatId,
            widgetId,
            messageId,
            widgetClass: "native",
            type: "task",
            revision: 1,
            source: null,
            feed: null,
            awaiting: [],
            pinnedAt: null,
            closedAt: null,
            updatedAt: at,
            state: {
              taskId: "work-card-fixture",
              environmentId: "work-sim",
              threadId: null,
              remoteEnvironmentId: null,
              title,
              model: null,
              status,
              pullRequests: [],
              lastError:
                status === "failed"
                  ? "The print sample could not be read. Try a clearer scan."
                  : null,
              updatedAt: at,
            },
          },
        ],
        messages: [
          ...messages,
          {
            orgId,
            chatId,
            messageId,
            seq,
            author: previous.author,
            authorRole: "owner",
            kind: "text",
            body: "",
            intent: null,
            mentions: [],
            replyTo: null,
            floorRunId: null,
            status: "posted",
            sentBy: null,
            widgetId,
            editedAt: null,
            createdAt: at,
          },
        ],
      };
      await sim.addRule(rule(method, { kind: "replace", value }, { chatId }));
    },
    marker:
      state === "shown"
        ? { text: title }
        : { selector: `[aria-label^="Task: ${title}. ${labels[state]}"]` },
  });
}
