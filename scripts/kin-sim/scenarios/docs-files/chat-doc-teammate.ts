import type { SimHandle } from "../../types.ts";
import { scenario } from "./support.ts";

const title = "Welcome note for the Starlit Archive volunteers";
const setup = async (sim: SimHandle) => {
  const response = await sim.rpc("teammate", "kin.docs.list", { text: title });
  if (
    typeof response === "object" &&
    response !== null &&
    "total" in response &&
    Number(response.total) > 0
  )
    return;
  await sim.agentSay({
    agent: "chief",
    person: "teammate",
    say: "Draft a welcome email for the Starlit Archive volunteers.",
    calls: [
      {
        name: "doc_create",
        arguments: {
          title,
          kind: "notes",
          draft: { kind: "mail" },
          card: true,
          sourceEventId: "$event",
          body: "## Welcome to the print room\nPlease arrive at 10 on Saturday so we can show you the presses and catalogue shelves.",
        },
      },
    ],
    reply: "Here is the welcome note.",
  });
};

export default scenario({
  id: "docs-files.chat-doc-teammate",
  title: "A teammate's own draft has a named approver",
  as: "teammate",
  covers: ["web.kin-chat.card.doc.teammate-view"],
  open: { web: "chat:chief", phone: "Home → Chats → Chief of staff → Welcome note draft" },
  setup,
  settle: { text: "contains:Send to Rhea" },
});
