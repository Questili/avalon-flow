// oxlint-disable effecttsgo/node-builtin-import -- a real local HTTP server for the real clients to reach.
import * as NodeHttp from "node:http";

import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import { assert, describe, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";

import type { AvalonGatewayError } from "./McpGateway.ts";
import { attachmentBinaryLimit, attachmentBytes, vendorRequest } from "./MailTools.ts";

// An invented vendor and token only.
const VENDOR = { name: "Invented Mail", refused: "Its sign-in lacks a permission." };
const TOKEN = "INVENTED-token-123";

/** A vendor that takes each piece of a body `perPiece` apart, then answers `{}`; never, if hung. */
const vendor = (perPiece: Duration.Input | "hung", seen: { pieces: number }) =>
  HttpClient.make((request) =>
    Effect.gen(function* () {
      if (perPiece === "hung") return yield* Effect.never;
      if (request.body._tag === "Stream")
        yield* request.body.stream.pipe(
          Stream.mapError(() => "unreadable body" as const),
          Stream.runForEach(() =>
            Effect.sleep(perPiece).pipe(Effect.tap(() => Effect.sync(() => seen.pieces++))),
          ),
          Effect.orDie,
        );
      return HttpClientResponse.fromWeb(
        request,
        new Response("{}", { status: 200, headers: { "content-type": "application/json" } }),
      );
    }),
  );

const send = (http: HttpClient.HttpClient, bytes: number) =>
  vendorRequest(
    VENDOR,
    http,
    HttpClientRequest.post("https://mail.invented.example/send").pipe(
      HttpClientRequest.bodyUint8Array(new Uint8Array(bytes), "application/octet-stream"),
    ),
    TOKEN,
  );

it.effect(
  "accepts wrapped base64 and an approximate size but still checks exact url encoding sizes",
  () =>
    Effect.gen(function* () {
      const file = { name: "file.pdf", type: "application/pdf", bytes: 2 };
      assert.deepStrictEqual(
        [...(yield* attachmentBytes("AP\r\n +A ", file, "base64"))],
        [0, 255, 128],
      );
      assert.strictEqual(
        (yield* attachmentBytes("AP-A", file, "base64url").pipe(Effect.flip)).reason,
        "protocol",
      );
    }),
);

describe("vendorRequest", () => {
  it.effect("limits a binary attachment by the streamed bytes even without a length header", () =>
    Effect.gen(function* () {
      const problem = yield* vendorRequest(
        VENDOR,
        vendor("0 seconds", { pieces: 0 }),
        HttpClientRequest.get("https://mail.invented.example/download"),
        TOKEN,
        { ...attachmentBinaryLimit, bytes: 1 },
      ).pipe(Effect.flip, Effect.orDie);
      assert.strictEqual(problem.message, attachmentBinaryLimit.message);
    }),
  );

  it.effect("never cuts off a write whose bytes are still moving, however long it takes", () =>
    Effect.gen(function* () {
      const seen = { pieces: 0 };
      // Four pieces, 20 seconds apart: 80 seconds in all, past any fixed timeout for its size.
      const fiber = yield* send(vendor("20 seconds", seen), 4 * 64 * 1024).pipe(
        Effect.forkChild({ startImmediately: true }),
      );
      yield* TestClock.adjust("80 seconds");
      assert.deepStrictEqual(yield* Fiber.join(fiber), {});
      assert.strictEqual(seen.pieces, 4);
    }),
  );

  it.effect("ends a write once its line went quiet", () =>
    Effect.gen(function* () {
      const fiber = yield* send(vendor("hung", { pieces: 0 }), 1024).pipe(
        Effect.as("answered" as const),
        Effect.flip,
        Effect.forkChild({ startImmediately: true }),
      );
      yield* TestClock.adjust("30 seconds");
      const error = yield* Fiber.join(fiber);
      assert.strictEqual(error.reason, "timeout");
      assert.strictEqual(error.message, "Invented Mail stopped answering for 30 seconds.");
    }),
  );
});

/** A local server on 127.0.0.1: `/send` takes the whole body; `/moved` answers 307 to `/send`. */
const localServer = Effect.acquireRelease(
  Effect.promise(
    () =>
      new Promise<{ server: NodeHttp.Server; port: number; seen: Array<string> }>((resolve) => {
        const seen: Array<string> = [];
        const server = NodeHttp.createServer((request, response) => {
          if (request.url === "/moved") {
            seen.push("moved");
            response.writeHead(307, { location: "/send" });
            response.end();
            request.resume();
            return;
          }
          let bytes = 0;
          request.on("data", (chunk: Buffer) => (bytes += chunk.length));
          request.on("end", () => {
            seen.push(`send ${bytes}`);
            response.writeHead(200, { "content-type": "application/json" });
            response.end("{}");
          });
        });
        server.listen(0, "127.0.0.1", () => {
          const address = server.address();
          resolve({ server, port: typeof address === "object" ? address!.port : 0, seen });
        });
      }),
  ),
  ({ server }) =>
    Effect.promise(
      () =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    ),
);

/** A port nothing listens on: taken, then let go. */
const closedPort = Effect.promise(
  () =>
    new Promise<number>((resolve) => {
      const server = NodeHttp.createServer();
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        server.close(() => resolve(typeof address === "object" ? address!.port : 0));
      });
    }),
);

/** How a send ended, as the card would class it. */
const outcome = (error: AvalonGatewayError | undefined) =>
  error === undefined
    ? "sent"
    : error.neverLeft === true
      ? "never left"
      : error.status !== undefined &&
          (error.status === 307 ||
            error.status === 308 ||
            (error.status >= 400 && error.status < 500))
        ? "refused"
        : "unknown";

const sendTo = (url: string, bytes: number) =>
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient;
    return yield* vendorRequest(
      VENDOR,
      http,
      HttpClientRequest.post(url).pipe(
        HttpClientRequest.bodyUint8Array(new Uint8Array(bytes), "application/octet-stream"),
      ),
      TOKEN,
    ).pipe(
      Effect.as(undefined),
      Effect.catch((error: AvalonGatewayError) => Effect.succeed(error)),
      Effect.map(outcome),
    );
  });

// Small is one piece, sent as a plain body; large is streamed piece by piece.
const SMALL = 10 * 1024;
const LARGE = 300 * 1024;

describe("vendorRequest through real HTTP clients, against a local server", () => {
  it.live("the server's own Node client: sent, never left, and a 307 that runs nothing", () =>
    Effect.gen(function* () {
      const { port, seen } = yield* localServer;
      const base = `http://127.0.0.1:${port}`;
      assert.strictEqual(yield* sendTo(`${base}/send`, SMALL), "sent");
      assert.strictEqual(yield* sendTo(`${base}/send`, LARGE), "sent");
      assert.deepStrictEqual(seen, [`send ${SMALL}`, `send ${LARGE}`]);
      // It follows no redirect: the 307 is the answer, and the write ran nowhere.
      assert.strictEqual(yield* sendTo(`${base}/moved`, SMALL), "refused");
      assert.strictEqual(yield* sendTo(`${base}/moved`, LARGE), "refused");
      const free = yield* closedPort;
      assert.strictEqual(yield* sendTo(`http://127.0.0.1:${free}/send`, SMALL), "never left");
      assert.strictEqual(yield* sendTo(`http://127.0.0.1:${free}/send`, LARGE), "never left");
    }).pipe(Effect.scoped, Effect.provide(NodeHttpClient.layerNodeHttp)),
  );

  it.live(
    "Fetch, as the dev rig uses it: a streamed body goes, and a 307 is never a false sent",
    () =>
      Effect.gen(function* () {
        const { port, seen } = yield* localServer;
        const base = `http://127.0.0.1:${port}`;
        assert.strictEqual(yield* sendTo(`${base}/send`, SMALL), "sent");
        assert.strictEqual(yield* sendTo(`${base}/send`, LARGE), "sent");
        // Fetch follows a 307 itself: a plain body is sent again to where it points.
        assert.strictEqual(yield* sendTo(`${base}/moved`, SMALL), "sent");
        const streamed = yield* sendTo(`${base}/moved`, LARGE);
        assert.deepStrictEqual(seen.slice(0, 4), [
          `send ${SMALL}`,
          `send ${LARGE}`,
          "moved",
          `send ${SMALL}`,
        ]);
        // A stream can't be sent twice: fetch fails with no status, so the card says it can't tell.
        assert.strictEqual(streamed, "unknown");
        assert.strictEqual(seen.at(-1), "moved");
        const free = yield* closedPort;
        assert.strictEqual(yield* sendTo(`http://127.0.0.1:${free}/send`, LARGE), "never left");
      }).pipe(Effect.scoped, Effect.provide(FetchHttpClient.layer)),
  );
});
