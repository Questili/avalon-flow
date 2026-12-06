import { at, web } from "./fixtures.ts";
import { socialPost, socialWeek } from "./social-fixtures.ts";

export default socialWeek(
  "social-scheduling",
  "Three social posts in flight",
  [
    socialPost("announce-a", "First look at matte stock in the workshop.", "scheduling"),
    socialPost("announce-b", "The new catalogue launches Friday.", "scheduled"),
    socialPost("announce-c", "The early holiday preview should not go out yet.", "undoing"),
  ],
  {
    covers: web(
      "card",
      "social_week.post:scheduling",
      "social_week.post:scheduled",
      "social_week.post:undoing",
    ),
    state: { digest: null, confirmedAt: at },
    settle: { text: "Cancelling…" },
  },
);
