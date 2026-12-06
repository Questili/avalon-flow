import { phone, web } from "./fixtures.ts";
import { socialPost, socialWeek } from "./social-fixtures.ts";

export default socialWeek(
  "social-proposed",
  "Launch announcements this week",
  [
    socialPost("announce-a", "Meet the studio behind our new paper catalogue.", "proposed"),
    socialPost("announce-b", "Studio preview last Friday.", "removed"),
  ],
  {
    covers: [
      ...web("card", "social_week.shown", "social_week.post:proposed", "social_week.post:removed"),
      ...phone("card.social.week"),
    ],
    settle: { text: "Waiting for Confirm" },
  },
);
