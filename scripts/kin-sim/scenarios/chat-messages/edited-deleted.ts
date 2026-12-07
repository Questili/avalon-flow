import { at, backlogScene, phone, web } from "./fixtures.ts";

export default backlogScene("edited-deleted", "Edited and deleted messages in context", {
  covers: [
    ...web("message", "own-text", "agent-text", "edited", "deleted"),
    ...phone("message.own-text", "message.agent-text", "message.edited", "message.deleted"),
  ],
  messages: [
    { by: "viewer", body: "The printer can deliver twenty copies.", editedAt: at },
    { by: "viewer", body: "", status: "deleted" },
    { body: "I’ve moved the pickup to the afternoon." },
  ],
  settle: { text: "Message deleted" },
});
