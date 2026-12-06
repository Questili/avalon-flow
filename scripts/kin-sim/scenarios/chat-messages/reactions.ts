import { backlogScene, phone, web } from "./fixtures.ts";

export default backlogScene("reactions", "Two reactions, one from the reader", {
  covers: [
    ...web("message", "reactions", "continues-same-author"),
    "web.message-rows.many-props-reactions-length-0",
    ...phone("message.reactions"),
  ],
  messages: [
    { by: "viewer", body: "The printer sent the new paper samples." },
    { body: "The matte stock is ready to review." },
    { body: "The vellum comes tomorrow." },
  ],
  reactions: [
    { row: 2, emoji: "👍" },
    { row: 2, emoji: "🎉", from: "agent" },
  ],
  settle: { text: "🎉 1" },
});
