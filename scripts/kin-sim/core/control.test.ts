// oxlint-disable effecttsgo/global-fetch -- exercises the simulator's real loopback API.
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
    expect(await controlRequest(url, "rules", "PUT", [rule])).toMatchObject({
      rules: [{ ...rule, hits: 0 }],
    });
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
    expect(await controlRequest(url, "rules/slow", "DELETE")).toMatchObject({ rules: [] });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it("fails before instance lookup when a CLI flag has no value", async () => {
  await expect(main(["up", "--instance"])).rejects.toThrow("--instance needs a value");
});

it("allows an opaque panel only with this launch's capability and still rejects arbitrary origins", async () => {
  const key = "fixture-panel-key";
  const server = await startControl(new Simulator(), 0, undefined, undefined, key);
  try {
    const url = `http://127.0.0.1:${controlPort(server)}/sim/clock`;
    const options = {
      method: "POST",
      headers: { "content-type": "application/json", origin: "null" },
      body: '{"scale":0}',
    };
    expect((await fetch(url, options)).status).toBe(403);
    expect((await fetch(`${url}?panel-key=wrong`, options)).status).toBe(403);
    expect(
      (
        await fetch(`${url}?panel-key=${key}`, {
          ...options,
          headers: { ...options.headers, origin: "https://example.invalid" },
        })
      ).status,
    ).toBe(403);
    const granted = await fetch(`${url}?panel-key=${key}`, options);
    expect(granted.headers.get("access-control-allow-origin")).toBe("null");
    expect(await granted.json()).toMatchObject({ clock: { scale: 0 } });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it("validates encoded values on both control write paths and never partially installs a batch", async () => {
  const sim = new Simulator();
  const server = await startControl(sim);
  try {
    const url = `http://127.0.0.1:${controlPort(server)}`;
    const good = {
      id: "keep",
      match: { method: "kin.work.subscribe" },
      action: { kind: "replace", value: [{ _tag: "changed", seq: 7 }] },
    };
    const bad = {
      ...good,
      id: "garbage",
      action: { kind: "replace", value: { _tag: "new-host-variant" } },
    };
    await controlRequest(url, "rules", "PUT", [good]);
    await expect(controlRequest(url, "rules", "POST", bad)).rejects.toThrow(
      "invalid encoded replace",
    );
    await expect(controlRequest(url, "rules", "PUT", [bad])).rejects.toThrow(
      "invalid encoded replace",
    );
    await expect(
      controlRequest(url, "rules", "POST", {
        ...bad,
        action: { kind: "fail", error: { _tag: "MadeUpError" } },
      }),
    ).rejects.toThrow("invalid encoded fail");
    await expect(
      controlRequest(url, "rules", "POST", {
        ...bad,
        match: { method: "kin.work.list" },
        action: {
          kind: "fail",
          afterItems: 1,
          error: { _tag: "KinChatError", reason: "unavailable", message: "fixture" },
        },
      }),
    ).rejects.toThrow("afterItems requires a stream");
    expect(sim.rules.active).toEqual([good]);
    const malformed = { ...bad, action: { ...bad.action, kind: "malformed" } };
    await controlRequest(url, "rules", "POST", malformed);
    expect(sim.rules.active).toEqual([good, malformed]);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it("keeps browser offline intent distinct from server offline and versions every request", async () => {
  const sim = new Simulator();
  const server = await startControl(sim);
  try {
    const url = `http://127.0.0.1:${controlPort(server)}`;
    expect(
      await controlRequest(url, "connection", "POST", { action: "client-offline", offline: true }),
    ).toMatchObject({
      offlineUntil: null,
      clientNetwork: { offline: true, revision: 1 },
    });
    expect(await controlRequest(url, "connection", "POST", { action: "online" })).toMatchObject({
      clientNetwork: { offline: false, revision: 2 },
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
