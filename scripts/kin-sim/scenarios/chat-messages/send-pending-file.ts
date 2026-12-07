import { attachmentName, madeUpFile } from "./attachment-fixtures.ts";
import { chatScenario, hold, phone, sendSteps, web } from "./fixtures.ts";

export default chatScenario(
  "send-pending-file",
  "The outbox holds a message and its file until the host answers",
  {
    covers: [
      ...web("row", "pending:with-attachments"),
      "web.message-rows.failed-classname-cn-max-w-full-failed-opacity-70",
      ...phone("message.pending-with-files"),
    ],
    rules: [hold("send-file-pending", "kin.messages.send")],
    webProof: { file: madeUpFile, isolated: true },
    steps: [
      { do: "tap", target: "Attach files", value: attachmentName },
      ...sendSteps("Here are the print collection notes."),
    ],
    settle: { text: "Sending…" },
  },
);
