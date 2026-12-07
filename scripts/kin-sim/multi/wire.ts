// @effect-diagnostics globalTimers:off -- the timer is an upper bound on waiting for an observed wire event.
import type { Page } from "playwright-core";
import { afterBounded } from "../core/delay.ts";

interface Request {
  readonly tag: string;
  readonly payload: unknown;
  exit?: { readonly ok: boolean; readonly reason?: string };
}

function frame(payload: string | Buffer): unknown {
  try {
    return JSON.parse(payload.toString());
  } catch {
    return null;
  }
}

export async function trackWire(page: Page, gateEnabled: boolean) {
  const calls: Request[] = [];
  const listeners = new Set<() => void>();
  let closed = 0;
  const notify = () => {
    for (const listener of listeners) listener();
  };
  let gate: { tag: string; held?: { id: string; release: () => void } } | undefined;
  const receiveOn = () => {
    const pending = new Map<string, Request>();
    return {
      send(payload: string | Buffer) {
        const message = frame(payload) as {
          _tag?: string;
          id?: string;
          tag?: string;
          payload?: unknown;
        } | null;
        if (message?._tag !== "Request" || !message.tag || message.id === undefined) return;
        const request = { tag: message.tag, payload: message.payload };
        pending.set(String(message.id), request);
        calls.push(request);
        notify();
        return { request, id: String(message.id) };
      },
      receive(payload: string | Buffer) {
        const message = frame(payload) as {
          _tag?: string;
          requestId?: string;
          exit?: { _tag?: string; cause?: ReadonlyArray<{ error?: { reason?: string } }> };
        } | null;
        if (message?._tag !== "Exit" || !message.exit) return;
        const request = pending.get(String(message.requestId));
        if (!request) return;
        pending.delete(String(message.requestId));
        const reason = message.exit.cause?.find(({ error }) => error?.reason)?.error?.reason;
        request.exit = { ok: message.exit._tag === "Success", ...(reason ? { reason } : {}) };
        notify();
      },
      close() {
        closed += 1;
        notify();
      },
    };
  };

  if (gateEnabled)
    await page.routeWebSocket(/\/ws(?:\?|$)/, (socket) => {
      const upstream = socket.connectToServer();
      const connection = receiveOn();
      socket.onMessage((payload) => {
        const sent = connection.send(payload);
        if (gate && sent && gate.tag === sent.request.tag && gate.held === undefined) {
          gate.held = { id: sent.id, release: () => upstream.send(payload) };
          return;
        }
        const control = frame(payload) as { _tag?: string; requestId?: string } | null;
        if (
          gate?.held &&
          control?._tag === "Interrupt" &&
          String(control.requestId) === gate.held.id
        ) {
          gate = undefined;
          return;
        }
        upstream.send(payload);
      });
      upstream.onMessage((payload) => {
        connection.receive(payload);
        socket.send(payload);
      });
      socket.onClose(() => {
        gate = undefined;
        connection.close();
        upstream.close();
      });
      upstream.onClose(() => {
        gate = undefined;
        socket.close();
      });
    });
  else
    page.on("websocket", (socket) => {
      if (new URL(socket.url()).pathname !== "/ws") return;
      const connection = receiveOn();
      socket.on("framesent", ({ payload }) => connection.send(payload));
      socket.on("framereceived", ({ payload }) => connection.receive(payload));
      socket.on("close", connection.close);
    });

  function until<T>(label: string, find: () => T | undefined) {
    return new Promise<T>((resolve, reject) => {
      const cancelTimer = afterBounded(12_000, () => {
        listeners.delete(check);
        reject(new Error(`Wire did not observe ${label}`));
      });
      function check() {
        const result = find();
        if (result === undefined) return;
        cancelTimer();
        listeners.delete(check);
        resolve(result);
      }
      listeners.add(check);
      check();
    });
  }
  return {
    arm(tag: string) {
      if (!gateEnabled || gate) throw new Error("Expected an idle wire gate");
      gate = { tag };
    },
    release() {
      if (!gate?.held) throw new Error("No queued RPC to release");
      const { release } = gate.held;
      gate = undefined;
      release();
    },
    cursor: () => calls.length,
    closed: () => closed,
    waitClose: (prior: number) =>
      until("socket close", () => (closed > prior ? closed : undefined)),
    request: (
      tag: string,
      cursor: number,
      {
        exit = false,
        match = () => true,
      }: {
        readonly exit?: boolean;
        readonly match?: (payload: unknown) => boolean;
      } = {},
    ) =>
      until(tag + (exit ? " exit" : " request"), () =>
        calls
          .slice(cursor)
          .find((one) => one.tag === tag && match(one.payload) && (!exit || one.exit)),
      ),
  };
}

export type Wire = Awaited<ReturnType<typeof trackWire>>;
