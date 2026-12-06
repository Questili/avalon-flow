import { backlogScene, phone } from "./fixtures.ts";

export default backlogScene("team-stop-menu", "Stop offers one agent or both of them", {
  chat: "team",
  covers: phone("composer.stop-many"),
  messages: [{ by: "viewer", body: "Find the courier charges and the print proof notes." }],
  working: { label: "Reading the print notes", finance: "Checking the courier charges" },
  steps: [{ do: "tap", target: "Stop" }],
  settle: { text: "Stop all" },
});
