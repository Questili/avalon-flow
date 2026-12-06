import { phone } from "./fixtures.ts";
import { storedVisualScene } from "./visual-fixtures.ts";

export default storedVisualScene(
  "visual-blocked-host",
  "The visual asks to load an outside image",
  {
    covers: [
      "web.agent-visual.variant-canallow-blocked-null",
      ...phone("card.visual.blocked-host"),
    ],
    blockedHost: true,
    settle: { text: "print-previews.example" },
  },
);
