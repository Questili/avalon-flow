import * as NodeModule from "node:module";
import type * as NodeNet from "node:net";

/** Where most clouds serve instance metadata; GitHub's own runners answer here, T3's don't. */
const METADATA = "169.254.169.254";
/** Nothing listens on port 0, so the connect is refused at once. */
const REFUSED = { host: "127.0.0.1", port: 0 };

const net = NodeModule.createRequire(import.meta.url)("node:net") as {
  connect: typeof NodeNet.connect;
};
const connect = net.connect;
net.connect = ((options: NodeNet.TcpNetConnectOpts, ...rest: []) =>
  connect(
    options?.host === METADATA ? { ...options, ...REFUSED } : options,
    ...rest,
  )) as typeof connect;
NodeModule.syncBuiltinESMExports();
