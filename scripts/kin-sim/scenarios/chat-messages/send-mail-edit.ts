import { sendCard } from "./choice-fixtures.ts";
import { web } from "./fixtures.ts";

export default sendCard("send-mail-edit", "Edit the email without changing its attachments", {
  covers: web("card", "send.editing"),
  steps: [
    { do: "tap", target: "Edit" },
    {
      do: "type",
      target: "Mail message",
      value: "Please have the matte proof ready after 4:00 on Thursday. Thanks!",
    },
  ],
  settle: { text: "Discard edits" },
});
