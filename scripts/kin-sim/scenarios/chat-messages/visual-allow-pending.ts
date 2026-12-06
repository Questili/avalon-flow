import { hold, phone } from "./fixtures.ts";
import { storedVisualScene } from "./visual-fixtures.ts";

export default storedVisualScene(
  "visual-allow-pending",
  "The host has not answered the allow request",
  {
    covers: [
      "web.agent-visual.pending",
      "web.agent-visual.pending-not-now",
      ...phone("card.visual.allowing"),
    ],
    blockedHost: true,
    rules: [hold("visual-allow-hung", "kin.visuals.hosts.allow")],
    steps: [
      { do: "tap", target: "Allow" },
      { do: "tap", target: "Allow for every visual" },
    ],
    settle: { text: "Allowing…" },
  },
);
