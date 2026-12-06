import { hold, phone } from "./fixtures.ts";
import { socialPost, socialWeek } from "./social-fixtures.ts";

const target = "Make a preview to send the client";
export default socialWeek(
  "social-preview-pending",
  "The client preview is waiting on the host",
  [socialPost("sim-client-proof", "See the new recycled paper cover.", "proposed")],
  {
    covers: [
      "web.social-week-card.variant-canact-forclient-canpreview",
      "web.social-week-card.pending-2",
      ...phone("card.social.week-preview"),
    ],
    state: {
      group: { kind: "client", label: "Lumen Grove" },
      clientReview: { ok: false, notedAt: null, preview: null, making: false },
    },
    rules: [hold("client-preview-pending", "kin.widgets.act")],
    steps: [
      { do: "tap", target },
      { do: "wait", target: `busy:${target}` },
    ],
    settle: { text: 'Turn on "Lumen Grove said OK" to confirm.' },
  },
);
