import { chatScenario, phone, sendSteps, web } from "./fixtures.ts";

export default chatScenario("send-offline", "Queued message after the server disconnects", {
  covers: [
    ...web("row", "pending:waiting-for-connection"),
    ...phone("message.pending-waiting", "composer.offline"),
  ],
  steps: [
    { do: "wait", target: "Wrote the brief." },
    { do: "wait", target: "sim:offline", ms: 60_000 },
    ...sendSteps("The printer has moved the pickup window."),
  ],
  settle: { text: "Waiting for connection" },
});
