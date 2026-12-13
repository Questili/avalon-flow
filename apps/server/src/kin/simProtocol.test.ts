import * as NodeURL from "node:url";
import * as RpcServer from "effect/rpc/RpcServer";
import { expect, it } from "vite-plus/test";
import { installKinSimProtocol, kinSimWebSocketProtocol } from "./simProtocol.ts";

it("uses the exact stock WebSocket protocol effect when no simulator was preloaded", () => {
  expect(kinSimWebSocketProtocol("ordinary-session")).toBe(
    RpcServer.makeProtocolWithHttpEffectWebsocket,
  );
});

it("does not read the old process global, even if it is poisoned", () => {
  const key = "__kinSimProtocol";
  Object.defineProperty(globalThis, key, {
    configurable: true,
    get: () => {
      throw new Error("read the old global");
    },
  });
  try {
    expect(kinSimWebSocketProtocol("ordinary-session")).toBe(
      RpcServer.makeProtocolWithHttpEffectWebsocket,
    );
  } finally {
    Reflect.deleteProperty(globalThis, key);
  }
});

it("rejects installation by a different module launched with simulator flags", () => {
  const argv = process.argv;
  const name = process.env.KIN_SIM_INSTANCE;
  const dev = process.env.T3CODE_DEV_INSTANCE;
  process.argv = [...argv];
  process.argv[1] = NodeURL.fileURLToPath(new URL("../bin.ts", import.meta.url));
  process.env.KIN_SIM_INSTANCE = "fixture";
  process.env.T3CODE_DEV_INSTANCE = "kin-verify-fixture";
  try {
    expect(() => installKinSimProtocol((factory) => factory)).toThrow(
      "Only the isolated simulator preload",
    );
  } finally {
    process.argv = argv;
    if (name === undefined) delete process.env.KIN_SIM_INSTANCE;
    else process.env.KIN_SIM_INSTANCE = name;
    if (dev === undefined) delete process.env.T3CODE_DEV_INSTANCE;
    else process.env.T3CODE_DEV_INSTANCE = dev;
  }
});
