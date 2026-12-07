import { hold, phone } from "./fixtures.ts";
import { socialPack } from "./social-pack-posted.ts";

const mark = "I posted it";
export default socialPack(
  "social-pack-mark-pending",
  "Marking the hand-posted announcement",
  false,
  {
    covers: [
      "web.social-week-card.pending-kin-social-action-labels-posted",
      ...phone("card.social.pack"),
    ],
    rules: [hold("mark-social-pack-hung", "kin.widgets.act")],
    steps: [
      { do: "tap", target: mark },
      { do: "wait", target: `busy:${mark}` },
    ],
    settle: { text: "Studio invite channel" },
  },
);
