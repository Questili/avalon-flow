import { chatScenario, hold, phone, sendSteps, web } from "./fixtures.ts";

export default chatScenario("send-pending", "Message while the host is still answering", {
  covers: [...web("row", "pending:sending"), ...phone("message.pending-sending")],
  rules: [hold("send-pending", "kin.messages.send")],
  steps: sendSteps("The paper samples will be there at four."),
  settle: { text: "Sending…" },
});
