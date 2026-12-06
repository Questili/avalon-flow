import type { KinSocialPackCard } from "@t3tools/contracts";
import { at, backlogScene, phone, web } from "./fixtures.ts";

export default backlogScene("social-pack-posted", "A manual social pack the owner marked posted", {
  covers: [
    ...web("card", "social_pack.shown"),
    "web.social-week-card.variant-pack-posted",
    ...phone("card.social.pack-posted"),
  ],
  messages: [{ body: "" }],
  cards: [
    {
      row: 0,
      widget: {
        type: "social_pack",
        state: {
          text: "Share the catalogue tomorrow",
          packId: "sim-share-catalogue",
          where: "Studio invite channel",
          why: "The studio posts to this channel by hand.",
          caption: "The catalogue is ready. Drop by tomorrow to look at the proofs.",
          media: null,
          at,
          when: "Tue 1 Dec · 10:00 am",
          reminderId: null,
          posted: at,
        } satisfies KinSocialPackCard,
      },
    },
  ],
  settle: { text: "Studio invite channel" },
});
