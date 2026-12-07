import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "agents-stop-dialog",
  title: "Agents: confirm before stopping everyone",
  page: "agents",
  covers: ["web.stop-all-agents.dialog-kin-stop-ask-title"],
  steps: [tap("Stop all agents")],
  text: "Stop all agents?",
});
