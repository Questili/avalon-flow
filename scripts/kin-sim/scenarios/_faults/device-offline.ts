// oxlint-disable effecttsgo/global-fetch -- independent host health check while Chromium is offline.
import { setDeviceOffline } from "../../faults/web-network.ts";
import type { SimScenario } from "../../types.ts";

const ready = { target: "text:Wrote the brief." };
// The stale notice only appears while the connection is down; the chat text stays in both states.
const stale = { target: "prefix:Offline." };
export default {
  id: "faults.chat-device-offline",
  title: "The device goes offline while the healthy host retains this chat",
  covers: [],
  as: "owner",
  open: { web: "chat:chief" },
  settle: "idle",
  webProof: {
    before: [{ do: "check", anchor: ready }],
    afterPaint: async (sim) => {
      const health = await fetch(new URL("/.well-known/t3/environment", sim.server), {
        signal: AbortSignal.timeout(5000),
      });
      if (!health.ok) throw new Error("The host is not healthy; cannot distinguish device offline");
      await setDeviceOffline(sim, true);
    },
    check: async (page) => {
      const state = await page.evaluate(async () => ({
        online: navigator.onLine,
        canFetch: await fetch("/.well-known/t3/environment", { cache: "no-store" }).then(
          (response) => response.ok,
          () => false,
        ),
      }));
      if (state.online || state.canFetch)
        throw new Error("Fault witness: Chromium was not isolated from a healthy host");
    },
    witness: [stale, { ...ready, scroll: true }],
  },
} satisfies SimScenario;
