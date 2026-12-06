import { at, web } from "./fixtures.ts";
import { socialPost, socialWeek } from "./social-fixtures.ts";

export default socialWeek(
  "social-delivery",
  "One social post live and another failed",
  [
    socialPost("announce-a", "Our new cover samples are in the studio.", "posted"),
    socialPost("announce-b", "Watch tomorrow’s tour of the print team at work.", "failed", {
      reason: "The account stopped responding. Try again.",
    }),
  ],
  {
    covers: web("card", "social_week.post:posted", "social_week.post:failed"),
    state: { digest: null, confirmedAt: at },
    settle: { text: "The account stopped responding. Try again." },
  },
);
