import { controlRequest } from "../../core/instance.ts";
import type { SimScenario } from "../../types.ts";
import { reconnectWitness } from "./browser-witness.ts";

const content = { target: "text:Wrote the brief." };
export default {
  id: "faults.chat-silent-then-reconnect",
  title: "A warm chat stays open across a silently stalled WebSocket and heartbeat reconnect",
  covers: [],
  as: "owner",
  open: { web: "chat:chief" },
  settle: "idle",
  webProof: {
    ...reconnectWitness(),
    before: [{ do: "check", anchor: content }],
    afterPaint: async (sim) => {
      const browser = (await sim.state()).connections.filter(({ surface }) => surface === "web");
      if (browser.length !== 1) throw new Error("Expected exactly one browser socket to stall");
      const { affected } = await controlRequest<{ readonly affected: number }>(
        sim.control,
        "connection",
        "POST",
        { action: "stall", conn: browser[0]!.conn, ms: 50_000 },
      );
      if (affected !== 1) throw new Error("The browser socket closed before the stall was armed");
    },
    witness: [{ ...content, scroll: true }],
  },
} satisfies SimScenario;
