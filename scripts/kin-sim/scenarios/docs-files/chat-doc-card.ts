import type { SimHandle } from "../../types.ts";
import { scenario } from "./support.ts";

const title = "Starlit Archive winter exhibit outline";
const setup = async (sim: SimHandle) => {
  const response = await sim.rpc("owner", "kin.docs.list", { text: title });
  if (
    typeof response === "object" &&
    response !== null &&
    "total" in response &&
    Number(response.total) > 0
  )
    return;
  await sim.agentSay({
    agent: "chief",
    person: "owner",
    say: "Write an outline for the Starlit Archive winter exhibit and show it here.",
    calls: [
      {
        name: "doc_create",
        arguments: {
          title,
          kind: "notes",
          company: true,
          card: true,
          sourceEventId: "$event",
          body: "## Opening night\nWelcome the volunteer printers and guide visitors to the reading room.\n\n## Closing week\nBox the loaned type and send the printed catalogues to the archive.",
        },
      },
    ],
    reply: "The outline is ready.",
  });
};

export default scenario({
  id: "docs-files.chat-doc-card",
  title: "A scripted agent writes a document and shares its card",
  covers: ["web.kin-chat.card.doc.shown", "phone.chat.card.doc.shown"],
  open: {
    web: "chat:chief",
    phone: "Home → Chats → Chief of staff → Starlit Archive winter exhibit outline card",
  },
  setup,
  settle: { text: title },
});
