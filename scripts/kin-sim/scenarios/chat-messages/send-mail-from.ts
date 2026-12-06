import { sendCard } from "./choice-fixtures.ts";
import { web } from "./fixtures.ts";

export default sendCard("send-mail-from", "Choose a sender for the draft email", {
  covers: web("card", "send.from-choices"),
  mail: {
    account: "studio@ambermill.example",
    fromChoices: [
      {
        id: "studio",
        account: "studio@ambermill.example",
        address: "studio@ambermill.example",
        name: "Ambermill Studio",
      },
      {
        id: "finance",
        account: "studio@ambermill.example",
        address: "accounts@ambermill.example",
        name: "Ambermill Accounts",
      },
    ],
  },
  steps: [{ do: "tap", target: "Change" }],
  settle: { text: "Ambermill Accounts" },
});
