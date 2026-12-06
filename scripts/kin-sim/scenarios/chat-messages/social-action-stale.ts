import { chatError, phone } from "./fixtures.ts";
import { socialPost, socialWeek } from "./social-fixtures.ts";

export default socialWeek(
  "social-action-stale",
  "The studio’s workshop announcement",
  [
    socialPost(
      "workshop-launch",
      "We are opening the workshop for Saturday’s preview.",
      "proposed",
    ),
  ],
  {
    covers: phone("card.social.notice-stale"),
    rules: [
      chatError("remove-post-stale", "kin.widgets.act", "widget_changed", "The draft changed."),
    ],
    steps: [{ do: "tap", target: "Remove" }],
    settle: { text: "This card changed" },
  },
);
