import { failed, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "all-agents-stop-failed",
  title: "Agents settings: company stop request failed",
  page: "agents",
  covers: ["phone.settings.stop.problem"],
  rules: [failed("kin.org.pause")],
  steps: [
    tap("Stop all agents"),
    tap('css=[role=alertdialog] button:text-is("Stop all agents")'),
    scroll('css=section[aria-label="All agents"] [role=alert]'),
  ],
  phone: "Settings → All agents → Stop all agents → Confirm",
});
