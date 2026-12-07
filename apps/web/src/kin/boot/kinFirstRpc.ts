/**
 * Effect RPC over the server's `/ws`, spoken as raw JSON frames with no Effect, Schema or contracts.
 * Only the first screen uses it, before the app loads; the app opens its own connection.
 */
const PROTOCOL_HEADER = "x-t3-orchestration-protocol";
const PROTOCOL_PARAM = "orchestrationProtocol";
const PROTOCOL_VERSION = "2";

interface Waiter {
  readonly onValues: (values: ReadonlyArray<unknown>) => void;
  readonly onExit: (failure: unknown) => void;
}

export interface KinFirstRpc {
  /** A stream: `onValues` gets each chunk; `onExit` gets null on success, else the failure. */
  readonly stream: (
    tag: string,
    payload: unknown,
    onValues: (values: ReadonlyArray<unknown>) => void,
    onExit?: (failure: unknown) => void,
  ) => void;
  /** One answer. */
  readonly call: (tag: string, payload: unknown) => Promise<unknown>;
  readonly close: () => void;
}

/** Opens the socket on this browser's session cookie; rejects when there is no usable session. */
export async function openKinFirstRpc(onClose: () => void): Promise<KinFirstRpc> {
  const ticket = await fetch("/api/auth/websocket-ticket/rpc", {
    method: "POST",
    credentials: "same-origin",
    headers: { [PROTOCOL_HEADER]: PROTOCOL_VERSION },
  });
  if (!ticket.ok) throw new Error(`ticket ${ticket.status}`);
  const { ticket: secret } = (await ticket.json()) as { ticket: string };
  const url = new URL("/ws", window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set(PROTOCOL_PARAM, PROTOCOL_VERSION);
  url.searchParams.set("wsTicket", secret);
  const socket = new WebSocket(url);
  const waiters = new Map<string, Waiter>();
  let next = 1;
  let closed = false;
  const send = (message: unknown) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  socket.addEventListener("message", (event) => {
    const parsed = JSON.parse(String(event.data)) as unknown;
    for (const message of Array.isArray(parsed) ? parsed : [parsed]) {
      const frame = message as {
        _tag: string;
        requestId?: string;
        values?: ReadonlyArray<unknown>;
        exit?: { _tag: string; value?: unknown; cause?: unknown };
      };
      if (frame._tag === "Ping") {
        send({ _tag: "Pong" });
        continue;
      }
      const waiter = waiters.get(String(frame.requestId));
      if (waiter === undefined) continue;
      if (frame._tag === "Chunk") {
        send({ _tag: "Ack", requestId: frame.requestId });
        waiter.onValues(frame.values ?? []);
      } else if (frame._tag === "Exit") {
        waiters.delete(String(frame.requestId));
        if (frame.exit?._tag === "Success") {
          if (frame.exit.value !== undefined) waiter.onValues([frame.exit.value]);
          waiter.onExit(null);
        } else waiter.onExit(frame.exit?.cause ?? "failed");
      }
    }
  });
  socket.addEventListener("close", () => {
    if (closed) return;
    closed = true;
    for (const waiter of waiters.values()) waiter.onExit("closed");
    waiters.clear();
    onClose();
  });
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve(), { once: true });
    socket.addEventListener("error", () => reject(new Error("socket")), { once: true });
  });
  const stream: KinFirstRpc["stream"] = (tag, payload, onValues, onExit = () => {}) => {
    const id = String(next++);
    waiters.set(id, { onValues, onExit });
    send({ _tag: "Request", id, tag, payload, headers: [] });
  };
  return {
    stream,
    call: (tag, payload) =>
      new Promise((resolve, reject) => {
        let value: unknown;
        stream(
          tag,
          payload,
          (values) => {
            value = values.at(-1);
          },
          (failure) => (failure === null ? resolve(value) : reject(failure)),
        );
      }),
    close: () => {
      closed = true;
      socket.close();
    },
  };
}
