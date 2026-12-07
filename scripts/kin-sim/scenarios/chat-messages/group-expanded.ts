import {
  EnvironmentId,
  NodeId,
  type KinChoiceCardState,
  type KinTaskCardState,
} from "@t3tools/contracts";
import { choiceOptions, decidedBy, picked } from "./choice-fixtures.ts";
import { at, backlogScene, phone } from "./fixtures.ts";

const question = "When should the workshop collect the cover proofs?";
const detail = "Rhea asked the printer to hold the window through Thursday.";
export const task = (
  taskId: string,
  title: string,
  status: KinTaskCardState["status"],
): KinTaskCardState => ({
  taskId: NodeId.make(taskId),
  environmentId: EnvironmentId.make("sim-print-environment"),
  threadId: null,
  remoteEnvironmentId: null,
  title,
  model: null,
  status,
  pullRequests: [],
  lastError: null,
  updatedAt: at,
});

export default backlogScene("group-expanded", "An answered question above the tasks it started", {
  covers: [
    "web.card-group-in-chat.variant-expanded-choice-askedby-null",
    "web.card-group-in-chat.variant-expanded-choice-detail-null",
    "web.card-group-in-chat.loading-task-open-null",
    "web.card-group-in-chat.role-line-role-detail",
    ...phone("card.group", "card.group-expanded"),
  ],
  messages: [{ body: "" }, { body: "" }, { body: "" }],
  cards: [
    {
      row: 0,
      widget: {
        type: "choice",
        closedAt: at,
        state: {
          question,
          askedBy: "Asked by Rhea Kapoor, through Chief of staff",
          detail,
          options: choiceOptions,
          answer: picked("thursday"),
          decidedBy,
        } satisfies KinChoiceCardState,
      },
    },
    {
      row: 1,
      widget: {
        type: "task",
        state: task("sim-reserve-counter", "Reserve the pickup counter", "done"),
      },
    },
    {
      row: 2,
      widget: {
        type: "task",
        state: {
          ...task("sim-preview-page", "Prepare the cover preview page", "failed"),
          failure: "unreachable",
        } satisfies KinTaskCardState,
      },
    },
  ],
  steps: [{ do: "tap", target: question }],
  settle: { text: detail },
});
