import { backlogScene, phone } from "./fixtures.ts";

export default backlogScene("team-mention-menu", "Typing a mention offers the Finance agent", {
  chat: "team",
  covers: phone("composer.mention-list"),
  messages: [{ by: "viewer", body: "The collection time moved to Thursday." }],
  steps: [
    { do: "type", target: "Message Team room", value: "@Fin" },
    { do: "wait", target: "option:Finance" },
  ],
  settle: { text: "Finance" },
});
