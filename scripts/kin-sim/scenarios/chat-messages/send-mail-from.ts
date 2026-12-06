import { sendCard } from "./choice-fixtures.ts";
import { web } from "./fixtures.ts";

export const senderChoices = {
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
} as const;

export default sendCard("send-mail-from", "Choose a sender for the draft email", {
  covers: [...web("card", "send.from-choices"), "web.chat-cards.menu"],
  mail: senderChoices,
  steps: [{ do: "tap", target: "Change" }],
  settle: { text: "Ambermill Accounts" },
});
