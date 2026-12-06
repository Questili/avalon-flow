import { chatError, chatScenario, phone, sendSteps, web } from "./fixtures.ts";

export default chatScenario("send-refused", "Message refused by the host", {
  covers: [
    ...web("row", "pending:failed"),
    "web.message-rows.failed-classname-cn-bubble-whitespace-pre-wrap-failed-opacit",
    "web.message-rows.failed-failed",
    "web.message-rows.variant-hasbody-2",
    "web.message-rows.variant-hasbody-4",
    ...phone("message.pending-failed"),
  ],
  rules: [
    chatError(
      "send-refused",
      "kin.messages.send",
      "not_allowed",
      "Only readers are allowed in this chat.",
    ),
  ],
  steps: sendSteps("Can we move the print pickup to Thursday?"),
  settle: { text: "Not sent: you can't post here" },
});
