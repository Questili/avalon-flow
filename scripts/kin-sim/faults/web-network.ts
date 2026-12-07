import type { BrowserContext } from "playwright-core";
import { controlRequest } from "../core/instance.ts";
import type { SimHandle } from "../types.ts";

export const setHttpFaults = (sim: Pick<SimHandle, "control">, rules: ReadonlyArray<unknown>) =>
  controlRequest(sim.control, "http-rules", "PUT", rules);

export const setDeviceOffline = (sim: Pick<SimHandle, "control">, offline: boolean) =>
  controlRequest(sim.control, "connection", "POST", { action: "client-offline", offline });

export async function applyDeviceNetwork(
  context: Pick<BrowserContext, "setOffline">,
  state: unknown,
) {
  if (
    typeof state !== "object" ||
    state === null ||
    !("clientNetwork" in state) ||
    typeof state.clientNetwork !== "object" ||
    state.clientNetwork === null ||
    !("offline" in state.clientNetwork) ||
    typeof state.clientNetwork.offline !== "boolean"
  )
    return;
  await context.setOffline(state.clientNetwork.offline);
}
