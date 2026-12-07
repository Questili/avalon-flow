import { storedVisualScene } from "./visual-fixtures.ts";

export default storedVisualScene(
  "visual-allow-confirm",
  "The visual’s host allowlist confirmation",
  {
    covers: ["web.agent-visual.dialog-kin-card-copy-allowhosttitle"],
    blockedHost: true,
    steps: [{ do: "tap", target: "Allow" }],
    settle: { text: "Allow this host for every visual?" },
  },
);
