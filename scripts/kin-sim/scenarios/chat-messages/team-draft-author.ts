import { backlogScene } from "./fixtures.ts";

export default backlogScene(
  "team-draft-author",
  "A streaming reply is attributed in the Team room",
  {
    chat: "team",
    covers: ["web.message-rows.variant-row-showauthor-props-direct"],
    messages: [{ by: "viewer", body: "Tell the team which proofs are ready." }],
    draft: "The matte proof is at reception, and I’m checking the signed",
    settle: { text: "The matte proof is at reception" },
  },
);
