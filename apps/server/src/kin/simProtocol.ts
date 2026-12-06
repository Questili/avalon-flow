import * as RpcServer from "effect/rpc/RpcServer";

const factory = RpcServer.makeProtocolWithHttpEffectWebsocket;

export const kinSimWebSocketProtocol = (sessionId: string) =>
  (
    globalThis as {
      __kinSimProtocol?: (original: typeof factory, id: string) => typeof factory;
    }
  ).__kinSimProtocol?.(factory, sessionId) ?? factory;
