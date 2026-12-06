import { historyReceipts, installChatDomain, pressId, pressNote } from "../../synth/chat-domain.ts";
import type { SimScenario } from "../../types.ts";

const size = 2_000;
const oldest = { target: `text:${pressNote(1)}`, scroll: true };
export default {
  id: "data.chat-pagination",
  title: "Open the oldest message in a 2,000-entry Press ledger",
  covers: [],
  as: "owner",
  open: { web: "$ledger?message=$message" },
  setup: async (sim) => ({
    routeValues: { ledger: await installChatDomain(sim, size), message: pressId(1) },
  }),
  settle: "idle",
  webProof: {
    witness: [oldest],
    expectedRules: ["data-chat-stream", ...historyReceipts(size)],
    exactPath: true,
  },
} satisfies SimScenario;
