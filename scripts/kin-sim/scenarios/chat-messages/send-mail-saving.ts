import { sendCard } from "./choice-fixtures.ts";
import { hold, web } from "./fixtures.ts";

export default sendCard("send-mail-saving", "Edited email while Save has not answered", {
  covers: web("card", "send.editing:saving"),
  rules: [hold("save-mail-edit-pending", "kin.connections.saveEdited")],
  steps: [
    { do: "tap", target: "Edit" },
    {
      do: "type",
      target: "Mail message",
      value: "Please have the matte proof ready after 4:00 on Thursday. Thanks!",
    },
    { do: "tap", target: "Save" },
  ],
  settle: { text: "Saving…" },
});
