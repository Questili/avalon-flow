import { chatError } from "./fixtures.ts";
import { storedVisualScene } from "./visual-fixtures.ts";

export default storedVisualScene(
  "visual-allow-refused",
  "Could not save the visual’s host exception",
  {
    covers: ["web.agent-visual.failed-problem"],
    blockedHost: true,
    rules: [
      chatError(
        "host-allow-refused",
        "kin.visuals.hosts.allow",
        "not_allowed",
        "The team does not allow this host.",
      ),
    ],
    steps: [
      { do: "tap", target: "Allow" },
      { do: "tap", target: "Allow for every visual" },
    ],
    settle: { text: "The team does not allow this host." },
  },
);
