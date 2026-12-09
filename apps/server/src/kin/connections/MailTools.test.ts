import { assert, describe, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";

import { vendorRequest } from "./MailTools.ts";

// An invented vendor and token only.
const VENDOR = { name: "Invented Mail", refused: "Its sign-in lacks a permission." };
const TOKEN = "INVENTED-token-123";

/** A vendor that takes each piece of a body `perPiece` apart, then answers `{}`; never, if hung. */
const vendor = (perPiece: Duration.Input | "hung", seen: { pieces: number }) =>
  HttpClient.make((request) =>
    Effect.gen(function* () {
      if (request.body._tag === "Stream")
        yield* request.body.stream.pipe(
          Stream.mapError(() => "unreadable body" as const),
          Stream.runForEach(() =>
            perPiece === "hung"
              ? Effect.never
              : Effect.sleep(perPiece).pipe(Effect.tap(() => Effect.sync(() => seen.pieces++))),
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

describe("vendorRequest", () => {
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
