import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FetchHttpClient, HttpClient, HttpClientError } from "effect/http";

import { isSealed } from "./sealed.ts";

export const denyReplayHttp = HttpClient.make((request) =>
  Effect.fail(
    new HttpClientError.HttpClientError({
      reason: new HttpClientError.TransportError({
        request,
        description: "Outbound HTTP is off in a sealed replay.",
      }),
    }),
  ),
);

const offlineHttp = Layer.succeed(HttpClient.HttpClient, denyReplayHttp);

export const fetchLayer = Layer.unwrap(
  Effect.map(isSealed, (sealed) => (sealed ? offlineHttp : FetchHttpClient.layer)),
);
