import { backlogScene, phone, web } from "./fixtures.ts";

export default backlogScene("suggestion-progress", "Unsent suggestion and in-progress update", {
  covers: [
    ...web("message", "suggested", "progress-update"),
    "web.message-rows.variant-suggested-changed-null",
    ...phone("message.suggested", "message.progress"),
  ],
  messages: [
    { body: "Send the first proof to the clinic.", status: "suggested" },
    { body: "Checking the latest notes from the printer.", progress: true },
  ],
  settle: { text: "Suggestion, not sent yet" },
});
