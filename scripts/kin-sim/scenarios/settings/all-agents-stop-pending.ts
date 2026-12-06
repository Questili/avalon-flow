import { held, settings, tap } from "./fixtures.ts";

export default settings({
  name: "all-agents-stop-pending",
  title: "Agents settings: stopping all agents is pending",
  page: "agents",
  covers: ["web.stop-all-agents.pending"],
  rules: [held("kin.org.pause")],
  steps: [tap("Stop all agents"), tap('css=[role=alertdialog] button:text-is("Stop all agents")')],
  text: "Stopping…",
  phone: "Settings → All agents → Stop all agents → Confirm",
});
