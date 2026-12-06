import { ORG } from "../../../kin-verify/instance.ts";
import { answer, settings } from "./fixtures.ts";

export default settings({
  name: "all-agents-stopped",
  title: "Agents settings: stopped by the owner with an invented reason",
  page: "agents",
  covers: ["phone.settings.stop.stopped"],
  rules: [
    answer("kin.org.get", {
      orgId: ORG,
      paused: true,
      pausedAt: "2026-12-01T09:00:00.000Z",
      pausedBy: "settings-ambermill-owner",
      reason: "Inventory check for the paper catalogue",
    }),
  ],
  phone: "Settings → All agents",
  text: "All agents are stopped.",
});
