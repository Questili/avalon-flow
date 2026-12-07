// @effect-diagnostics globalTimers:off globalDate:off -- monotonic receipt times from the isolated browser's wire.
import type { Page } from "playwright-core";
import { afterBounded } from "../../core/delay.ts";
import type { WebProof } from "../../types.ts";

type Frame = {
  readonly _tag?: string;
  readonly tag?: string;
  readonly id?: string;
  readonly requestId?: string;
  readonly exit?: {
    readonly _tag?: string;
    readonly cause?: ReadonlyArray<{ readonly error?: unknown }>;
  };
};
const asFrames = (value: string | Buffer): ReadonlyArray<Frame> => {
  try {
    const parsed: unknown = JSON.parse(String(value));
    return (Array.isArray(parsed) ? parsed : [parsed]).filter(
      (entry): entry is Frame => typeof entry === "object" && entry !== null,
    );
  } catch {
    return [];
  }
};

export type BrowserWitness = Required<Pick<WebProof, "beforeNavigation" | "check">>;

function proof(
  label: string,
  register: (page: Page, finish: (reason: string | null) => void) => void,
  timeout = 6500,
): BrowserWitness {
  const receipts = new WeakMap<Page, Promise<string | null>>();
  return {
    beforeNavigation: (page) => {
      receipts.set(page, new Promise((done) => register(page, done)));
    },
    check: async (page) => {
      const observed = receipts.get(page);
      if (!observed) throw new Error(`Missing observer: ${label}`);
      const controller = new AbortController();
      const cancelTimer = afterBounded(timeout, () => controller.abort());
      try {
        const outcome = await Promise.race([
          observed,
          new Promise<string>((done) => {
            controller.signal.addEventListener("abort", () => done(`did not observe ${label}`), {
              once: true,
            });
          }),
        ]);
        if (outcome !== null) throw new Error(`Fault witness: ${outcome}`);
      } finally {
        cancelTimer();
      }
    },
  };
}

type RpcExpectation =
  | { readonly kind: "slow"; readonly minimum: number }
  | {
      readonly kind: "failure";
      readonly message: string;
      readonly chunks: number;
      readonly minimum: number;
    };

export function rpcWitness(method: string, expected: RpcExpectation) {
  return proof(
    method,
    (page, finish) => {
      page.on("websocket", (socket) => {
        if (new URL(socket.url()).pathname !== "/ws") return;
        const calls = new Map<string, { sent: number; chunks: number; last: number }>();
        socket.on("framesent", ({ payload }) => {
          for (const frame of asFrames(payload)) {
            if (frame._tag === "Request" && frame.tag === method && frame.id !== undefined) {
              const now = performance.now();
              calls.set(String(frame.id), { sent: now, chunks: 0, last: now });
            }
          }
        });
        let part = "";
        socket.on("framereceived", ({ payload }) => {
          const text = String(payload);
          if (text.startsWith("\u001e")) {
            part += text.slice(1);
            return;
          }
          const frames = asFrames(part + text);
          part = "";
          for (const frame of frames) {
            const call = calls.get(String(frame.requestId));
            if (!call) continue;
            const now = performance.now();
            if (frame._tag === "Chunk") {
              call.chunks++;
              call.last = now;
            }
            if (expected.kind === "slow" && (frame._tag === "Chunk" || frame._tag === "Exit")) {
              const ms = Math.floor(now - call.sent);
              const success = frame._tag === "Chunk" || frame.exit?._tag === "Success";
              finish(
                success && ms >= expected.minimum
                  ? null
                  : `${method} did not deliver a slowed success (received at ${ms} ms)`,
              );
            }
            if (expected.kind === "failure" && frame._tag === "Exit") {
              const error = frame.exit?.cause?.[0]?.error;
              const ms = Math.floor(now - call.last);
              const match =
                frame.exit?._tag === "Failure" &&
                typeof error === "object" &&
                error !== null &&
                "message" in error &&
                error.message === expected.message;
              finish(
                match && call.chunks === expected.chunks && ms >= expected.minimum
                  ? null
                  : `${method} did not fail as shaped after ${expected.chunks} chunks (observed ${call.chunks}, ${ms} ms)`,
              );
            }
            if (frame._tag === "Exit") calls.delete(String(frame.requestId));
          }
        });
      });
    },
    18_000,
  );
}

export function httpWitness(method: string, path: RegExp, status: number | "network-error") {
  const matches = (request: { url(): string; method(): string }) =>
    request.method() === method && path.test(new URL(request.url()).pathname);
  return proof(`${method} ${path} → ${status}`, (page, finish) => {
    page.on("response", (response) => {
      if (matches(response.request()) && status !== "network-error")
        finish(
          response.status() === status
            ? null
            : `${method} returned ${response.status()}, not ${status}`,
        );
    });
    page.on("requestfailed", (request) => {
      if (matches(request))
        finish(
          status === "network-error" ? null : `${method} failed without the expected HTTP response`,
        );
    });
    if (status === "network-error") {
      page.on("requestfinished", (request) => {
        if (matches(request)) finish(`${method} completed instead of being interrupted`);
      });
    }
  });
}

export function reconnectWitness() {
  return proof(
    "the silent socket to close and its replacement to receive a Pong",
    (page, finish) => {
      let first: import("playwright-core").WebSocket | undefined;
      let oldClosed = false;
      let pingWasUnanswered = false;
      page.on("websocket", (socket) => {
        if (new URL(socket.url()).pathname !== "/ws") return;
        if (!first) {
          first = socket;
          socket.on("framesent", ({ payload }) => {
            if (asFrames(payload).some(({ _tag }) => _tag === "Ping")) pingWasUnanswered = true;
          });
          socket.on("framereceived", () => {
            pingWasUnanswered = false;
          });
          socket.on("close", () => {
            oldClosed = true;
          });
          return;
        }
        socket.on("framereceived", ({ payload }) => {
          if (asFrames(payload).some(({ _tag }) => _tag === "Pong")) {
            finish(
              oldClosed && pingWasUnanswered
                ? null
                : "the replacement socket did not follow a genuinely unanswered heartbeat",
            );
          }
        });
      });
    },
    55_000,
  );
}
