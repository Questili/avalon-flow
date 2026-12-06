import {
  KinAskId,
  KinChatId,
  KinMessageId,
  KinOrgId,
  KinPersonId,
  KinWidgetId,
  type KinChoiceCardState,
  type KinWidget,
} from "@t3tools/contracts";
import { at, backlogScene, phone, web } from "./fixtures.ts";

const personId = KinPersonId.make("kin-default-owner");
const askId = KinAskId.make("sim-ask-from-press-room");
const chatId = KinChatId.make("sim-ask-holder");
const question = "Which paper should I set aside for the final proofs?";
const widget = {
  orgId: KinOrgId.make("kin-default"),
  chatId,
  widgetId: KinWidgetId.make("sim-paper-choice"),
  messageId: KinMessageId.make("sim-private-ask"),
  widgetClass: "native",
  type: "choice",
  revision: 1,
  state: {
    question,
    detail: "This is the private question, not the line the whole studio reads.",
    addressedTo: { kind: "person", personId },
    options: [
      { optionId: "matte", label: "Matte cream stock" },
      { optionId: "vellum", label: "Translucent vellum" },
    ],
    answer: null,
    untilAnswered: true,
  } satisfies KinChoiceCardState,
  source: null,
  feed: null,
  awaiting: [personId],
  pinnedAt: null,
  closedAt: null,
  updatedAt: at,
} satisfies KinWidget;

export default backlogScene("ask-in-place", "The asked reader sees a private question in place", {
  covers: [
    ...web("message", "ask-ref:open"),
    "web.message-rows.variant-inplace-kind-card-deleted",
    ...phone("message.ask-in-place"),
  ],
  messages: [
    {
      body: "I asked you a question about the proofs.",
      askRef: { askId, personId },
    },
  ],
  rules: [
    {
      id: "read-private-paper-question",
      match: { method: "kin.asks.get", person: "owner", payloadContains: { askId } },
      action: { kind: "replace", value: { askId, chatId, widget } },
    },
  ],
  settle: { text: question },
});
