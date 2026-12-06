import { hold, phone } from "./fixtures.ts";
import { socialPost, socialWeek } from "./social-fixtures.ts";

export default socialWeek(
  "social-confirm-pending",
  "The studio’s cover announcement",
  [socialPost("cover-launch", "The matte cover proofs are finished.", "proposed")],
  {
    covers: ["web.social-week-card.pending-3", ...phone("card.social.week-confirm")],
    rules: [hold("social-confirm-hung", "kin.widgets.act")],
    steps: [
      { do: "tap", target: "Confirm 1 post" },
      { do: "wait", target: "busy:Confirm 1 post" },
    ],
    settle: { text: "Waiting for Confirm" },
  },
);
