import { chatScenario, phone, sendSteps, web } from "./fixtures.ts";

export default chatScenario("send-stuck", "Offline message past the three-minute wait", {
  covers: [
    ...web("row", "pending:not-sent-yet"),
    "web.message-rows.variant-stuck",
    "web.message-rows.variant-hasbody-3",
    ...phone("message.pending-stuck"),
  ],
  steps: [
    { do: "wait", target: "Wrote the brief." },
    { do: "wait", target: "sim:offline", ms: 60_000 },
    ...sendSteps("Leave the sample book at the front desk."),
    { do: "wait", target: "Waiting for connection" },
    { do: "wait", target: "browser:fast-forward", ms: 181_000 },
  ],
  settle: { text: "Not sent yet" },
});
