import { phone } from "./fixtures.ts";
import { socialPost, socialWeek } from "./social-fixtures.ts";

const name = "Paper swatch.png";
export default socialWeek(
  "social-photo-missing",
  "A post’s missing image leaves a named placeholder",
  [
    socialPost("swatch-picture", "A close-up of the new stock for the cover.", "proposed", {
      media: { attachmentId: "sim-missing-swatch", mimeType: "image/png", name, bytes: 43_912 },
    }),
  ],
  { covers: phone("card.social.media-missing"), settle: { text: name } },
);
