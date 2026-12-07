import type { Page } from "playwright-core";
import { describe, expect, it } from "vite-plus/test";
import { trackWire } from "./wire.ts";

function duplex() {
  const outgoing: Array<string | Buffer> = [];
  let next: (payload: string | Buffer) => unknown;
  let closed: () => unknown;
  return {
    outgoing,
    onMessage: (listener: typeof next) => {
      next = listener;
    },
    onClose: (listener: typeof closed) => {
      closed = listener;
    },
    send: (frame: string | Buffer) => {
      outgoing.push(frame);
    },
    close: () => {},
    deliver: (frame: object) => next(JSON.stringify(frame)),
    disconnect: () => closed(),
  };
}

async function setup() {
  const browser = duplex();
  const host = duplex();
  const page = {
    routeWebSocket: async (_match: RegExp, attach: (socket: unknown) => void) =>
      attach({ ...browser, connectToServer: () => host }),
  } as unknown as Page;
  const wire = await trackWire(page, true);
  return { browser, host, wire };
}

const request = { _tag: "Request", id: "1", tag: "kin.work.update", payload: { rev: 2 } };
const conflict = {
  _tag: "Exit",
  requestId: "1",
  exit: { _tag: "Failure", cause: [{ error: { reason: "conflict" } }] },
};

describe("paired RPC barrier", () => {
  it("holds only the competing mutation and reports the server's unmodified conflict after release", async () => {
    const { browser, host, wire } = await setup();
    wire.arm(request.tag);
    const sent = wire.request(request.tag, wire.cursor());
    browser.deliver(request);
    browser.deliver({ _tag: "Ping" });
    expect((await sent).exit).toBeUndefined();
    expect(host.outgoing).toEqual(['{"_tag":"Ping"}']);
    wire.release();
    expect(host.outgoing.at(-1)).toBe(JSON.stringify(request));
    host.deliver(conflict);
    expect(browser.outgoing).toEqual([JSON.stringify(conflict)]);
    expect((await wire.request(request.tag, 0, { exit: true })).exit).toEqual({
      ok: false,
      reason: "conflict",
    });
    expect(() => wire.release()).toThrow("No queued");
  });

  it("never forwards a cancelled or disconnected queued write", async () => {
    const { browser, host, wire } = await setup();
    wire.arm(request.tag);
    browser.deliver(request);
    browser.deliver({ _tag: "Interrupt", requestId: "1" });
    expect(() => wire.release()).toThrow("No queued");
    expect(host.outgoing).toEqual([]);
    wire.arm(request.tag);
    browser.deliver(request);
    browser.disconnect();
    expect(() => wire.release()).toThrow("No queued");
    expect(host.outgoing).toEqual([]);
  });
});
