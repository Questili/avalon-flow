import { chatError, phone } from "./fixtures.ts";
import { socialPost, socialWeek } from "./social-fixtures.ts";

const error = "The announcement could not be removed. Check the draft before trying again.";
export default socialWeek(
  "social-action-refused",
  "The studio’s catalogue announcement",
  [socialPost("catalogue-launch", "The new paper catalogue is ready.", "proposed")],
  {
    covers: phone("card.social.notice-error"),
    rules: [chatError("remove-post-refused", "kin.widgets.act", "not_allowed", error)],
    steps: [{ do: "tap", target: "Remove" }],
    settle: { text: error },
  },
);
