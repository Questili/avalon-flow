import { hold } from "./fixtures.ts";
import { socialPost, socialWeek } from "./social-fixtures.ts";

export default socialWeek(
  "social-remove-pending",
  "Removing the catalogue post from this week’s plan",
  [socialPost("paper-catalogue", "Come to Friday’s studio preview.", "proposed")],
  {
    covers: ["web.social-week-card.pending-kin-social-action-labels"],
    rules: [hold("remove-social-row-hung", "kin.widgets.act")],
    steps: [
      { do: "tap", target: "Remove" },
      { do: "wait", target: "busy:Remove" },
    ],
    settle: { text: "Waiting for Confirm" },
  },
);
