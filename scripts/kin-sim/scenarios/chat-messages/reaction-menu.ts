import { backlogScene } from "./fixtures.ts";

export default backlogScene("reaction-menu", "Emoji choices opened on an agent message", {
  covers: [
    "web.message-rows.menu-kin-reaction-emoji-map",
    "web.message-rows.variant-canreact-hasbubble-hascard",
  ],
  messages: [{ body: "The printer confirmed Thursday afternoon." }],
  steps: [{ do: "tap", target: "React" }],
  settle: { text: "🎉" },
  webProof: {
    witness: [{ target: "contains:thumbs up" }, { target: "contains:Changed D-10", hidden: true }],
  },
});
