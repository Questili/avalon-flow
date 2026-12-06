import * as RpcServer from "effect/rpc/RpcServer";
import { expect, it } from "vite-plus/test";
import { kinSimWebSocketProtocol } from "./simProtocol.ts";

it("uses the exact stock WebSocket protocol effect when no simulator was preloaded", () => {
  expect(kinSimWebSocketProtocol("ordinary-session")).toBe(
    RpcServer.makeProtocolWithHttpEffectWebsocket,
  );
});
