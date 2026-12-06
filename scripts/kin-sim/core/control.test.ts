// @effect-diagnostics globalFetch:off - exercises the simulator's real loopback API.
import { expect, it } from "vite-plus/test";
import { main } from "../../kin-sim.ts";
import { controlPort, startControl } from "./control.ts";
import { controlRequest } from "./instance.ts";
import { Simulator } from "./state.ts";

it("round-trips rules over a loopback control port and refuses a cross-origin mutation", async () => {
  const sim = new Simulator();
  const server = await startControl(sim);
  try {
    const url = `http://127.0.0.1:${controlPort(server)}`;
    const rule = { id: "slow", match: { method: "kin.*" }, action: { kind: "delay", ms: 20 } };
    expect(await controlRequest(url, "rules", "PUT", [rule])).toEqual([rule]);
    expect(await controlRequest(url, "state")).toMatchObject({
      mode: "shaped",
      rules: [{ ...rule, hits: 0 }],
    });
    const denied = await fetch(`${url}/sim/rules/slow`, {
      method: "DELETE",
      headers: { origin: "https://example.invalid" },
    });
    expect(denied.status).toBe(403);
    expect(await controlRequest(url, "state")).toMatchObject({ rules: [{ ...rule, hits: 0 }] });
    expect(await controlRequest(url, "rules/slow", "DELETE")).toEqual([]);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it("fails before instance lookup when a CLI flag has no value", async () => {
  await expect(main(["up", "--instance"])).rejects.toThrow("--instance needs a value");
});
