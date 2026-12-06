import { controlRequest } from "../../core/instance.ts";
import type { SimScenario } from "../../types.ts";
import { scroll } from "./fixtures.ts";

export default {
  id: "settings.settings-connecting",
  title: "Settings: connection is still opening",
  covers: [
    "web.connection.kin-settings:connecting",
    "web.kin-settings-view-narrow.loading-waiting",
    "web.kin-settings-view-narrow.loading-target-null",
    "web.kin-settings-layout.loading",
  ],
  as: "owner",
  open: { web: "/kin?settings=team" },
  setup: async (sim) => {
    await controlRequest(sim.control, "connection", "POST", {
      action: "slow-upgrade",
      ms: 45_000,
    });
  },
  steps: [scroll("css=[role=dialog] [role=status][aria-busy=true]")],
  settle: { ms: 0 },
  webProof: {
    witness: [{ target: "css=[role=dialog] [role=status][aria-busy=true]" }],
    steady: false,
  },
} satisfies SimScenario;
