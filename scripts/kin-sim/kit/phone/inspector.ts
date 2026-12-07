import * as NodeWS from "@effect/platform-node/NodeWS";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";
import { Socket } from "effect/socket";

class InspectorError extends Schema.TaggedError<InspectorError>()("InspectorError", {
  message: Schema.String,
}) {}

const parseReply = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      id: Schema.optional(Schema.Number),
      error: Schema.optional(Schema.Struct({ message: Schema.String })),
      result: Schema.optional(
        Schema.Struct({
          result: Schema.optional(
            Schema.Struct({
              value: Schema.optional(Schema.Unknown),
              description: Schema.optional(Schema.String),
            }),
          ),
          exceptionDetails: Schema.optional(Schema.Struct({ text: Schema.String })),
        }),
      ),
    }),
  ),
);

const targetsSchema = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    title: Schema.optional(Schema.String),
    description: Schema.optional(Schema.String),
    webSocketDebuggerUrl: Schema.String,
  }),
);

export const inspect = (metroPort: number, expression: string, targetId?: string) => {
  const origin = `http://127.0.0.1:${metroPort}`;
  const request = JSON.stringify({
    id: 1,
    method: "Runtime.evaluate",
    params: { expression, returnByValue: true, awaitPromise: true },
  });
  return Effect.runPromise(
    Effect.gen(function* () {
      const listing = yield* HttpClient.get(`${origin}/json/list`).pipe(
        Effect.flatMap(HttpClientResponse.schemaBodyJson(targetsSchema)),
        Effect.provide(FetchHttpClient.layer),
        Effect.timeout("5 seconds"),
      );
      const targets = listing.filter((target) =>
        targetId
          ? target.id === targetId
          : /Hermes|React Native/i.test(`${target.title} ${target.description}`),
      );
      const [target] = targets;
      if (!target || targets.length !== 1) {
        return yield* new InspectorError({
          message: `Expected one Hermes target on ${origin}; found ${targets.length}. Explicitly select --target from /json/list if needed.`,
        });
      }
      const endpoint = new URL(target.webSocketDebuggerUrl);
      if (endpoint.pathname !== "/inspector/debug") {
        return yield* new InspectorError({ message: "Not a Metro inspector endpoint" });
      }
      endpoint.protocol = "ws:";
      endpoint.host = `127.0.0.1:${metroPort}`;
      const socket = yield* Socket.makeWebSocket(endpoint.href, {
        headers: { origin },
        openTimeout: "5 seconds",
      });
      const writer = yield* socket.writer;
      const reader = yield* socket.reader;
      yield* writer.write(request);
      for (let reads = 0; reads < 1_000; reads++) {
        for (const frame of yield* reader.pull) {
          const reply = yield* parseReply(
            typeof frame === "string" ? frame : new TextDecoder().decode(frame),
          );
          if (reply.id !== 1) continue;
          if (reply.error || reply.result?.exceptionDetails) {
            return yield* new InspectorError({
              message:
                reply.error?.message ??
                reply.result?.result?.description ??
                reply.result?.exceptionDetails?.text ??
                "Runtime.evaluate failed",
            });
          }
          return reply.result?.result?.value;
        }
      }
      return yield* new InspectorError({ message: "Runtime.evaluate exceeded frame limit" });
    }).pipe(
      Effect.scoped,
      Effect.provide(NodeWS.layerWebSocketConstructor),
      Effect.timeout("20 seconds"),
    ),
  );
};
