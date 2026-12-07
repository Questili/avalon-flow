// @effect-diagnostics nodeBuiltinImport:off - raw socket owned by the isolated simulator.
import type * as NodeNet from "node:net";

export function installSocketSilence(socket: NodeNet.Socket, stalled: () => boolean) {
  const write = socket.write;
  const silently: NodeNet.Socket["write"] = function (
    this: NodeNet.Socket,
    data: Uint8Array | string,
    encodingOrCallback?: BufferEncoding | ((error?: Error | null) => void),
    callback?: (error?: Error | null) => void,
  ) {
    if (!stalled() || (typeof data === "string" && data.startsWith("HTTP/1.1 "))) {
      return typeof encodingOrCallback === "string"
        ? write.call(this, data, encodingOrCallback, callback)
        : write.call(this, data, undefined, encodingOrCallback);
    }
    const done = typeof encodingOrCallback === "function" ? encodingOrCallback : callback;
    if (done !== undefined) queueMicrotask(() => done());
    return true;
  };
  socket.write = silently;
  return () => {
    if (socket.write === silently) socket.write = write;
  };
}
