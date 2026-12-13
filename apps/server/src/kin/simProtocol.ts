import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";
import * as RpcServer from "effect/rpc/RpcServer";

declare const __T3CODE_BUILD_CHANNEL__: "nightly" | "latest" | undefined;

const factory = RpcServer.makeProtocolWithHttpEffectWebsocket;
type Interposer = (original: typeof factory, id: string) => typeof factory;
let interposer: Interposer | undefined;

export function installKinSimProtocol(install: Interposer): void {
  if (typeof __T3CODE_BUILD_CHANNEL__ !== "undefined")
    throw new Error("The bundled server cannot install a simulator");
  const sourceEntries = [
    new URL("../bin.ts", import.meta.url),
    new URL("../../scripts/kin-verify-server.ts", import.meta.url),
  ];
  const preload = new URL("../../../../scripts/kin-sim/core/preload.ts", import.meta.url);
  const entry = process.argv[1];
  const name = process.env.KIN_SIM_INSTANCE;
  if (
    entry === undefined ||
    !sourceEntries.some((source) => NodeURL.pathToFileURL(entry).href === source.href) ||
    !name ||
    process.env.T3CODE_DEV_INSTANCE !== `kin-verify-${name}` ||
    NodeUtil.getCallSites(2, { sourceMap: false })[1]?.scriptName !== preload.href ||
    interposer !== undefined
  ) {
    throw new Error("Only the isolated simulator preload can install the protocol");
  }
  interposer = install;
}

export const kinSimWebSocketProtocol = (sessionId: string) =>
  typeof __T3CODE_BUILD_CHANNEL__ === "undefined"
    ? (interposer?.(factory, sessionId) ?? factory)
    : factory;
