import { expect, it, vi } from "vite-plus/test";
import { applyDeviceNetwork } from "./web-network.ts";

it("leaves a browser alone without device intent and applies both explicit transitions", async () => {
  const context = { setOffline: vi.fn(async (_offline: boolean) => undefined) };
  await applyDeviceNetwork(context, { offlineUntil: 2000 });
  expect(context.setOffline).not.toHaveBeenCalled();
  await applyDeviceNetwork(context, { clientNetwork: { offline: true, revision: 1 } });
  await applyDeviceNetwork(context, { clientNetwork: { offline: false, revision: 2 } });
  expect(context.setOffline.mock.calls).toEqual([[true], [false]]);
});
