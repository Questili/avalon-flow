import { backlogScene, phone } from "./fixtures.ts";

export default backlogScene("draft-streaming", "Partial reply stays as a streamed draft", {
  covers: phone("message.draft"),
  messages: [{ by: "viewer", body: "Can I see the paper sample notes?" }],
  draft: "The first two samples arrived this morning. I’ve compared the matte finish with",
  settle: { text: "I’ve compared the matte finish" },
});
