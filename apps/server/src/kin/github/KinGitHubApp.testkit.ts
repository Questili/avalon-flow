// @effect-diagnostics nodeBuiltinImport:off - an invented RSA key for the App's JWT.
import * as NodeCrypto from "node:crypto";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { FetchHttpClient, HttpClient, HttpClientResponse, UrlParams } from "effect/http";

import type { FakeApp, FakeGitHub } from "./fakeGitHub.ts";
import { KinGitHubAppKey } from "./appKey.ts";
import { KinGitHubAppConfig } from "./KinGitHubApp.ts";

export const BOT_LOGIN = "invented-kin[bot]";
export const BOT_EMAIL = "41+invented-kin[bot]@users.noreply.github.com";

const privateKeyPem = NodeCrypto.generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ type: "pkcs8", format: "pem" })
  .toString();

const Json = Schema.fromJsonString(Schema.Unknown);
const parse = Schema.decodeUnknownSync(Json);
const json = Schema.encodeSync(Json);

/** The invented App key as the secret store keeps it. */
export const appKeyJson = () => json({ privateKeyPem });

/** Kin's GitHub App, installed where `installations` say, in the fake GitHub's world. */
export const installApp = (github: FakeGitHub, installations: FakeApp["installations"]) => {
  github.world.app = {
    id: 9001,
    slug: "invented-kin",
    name: "Invented Kin",
    botId: 41,
    installations,
    minted: [],
  };
};

/**
 * GitHub's REST API over the fake, as the App's HTTP client reaches it: a redirect is followed, as
 * `fetch` does, unless the request's `RequestInit` says `manual`.
 */
export const fakeHttp = (
  github: FakeGitHub,
  onAuthorization?: (authorization: string | undefined) => void,
) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, _url, _signal, fiber) => {
      const stalled = github.stall?.(
        `${request.method} ${new URL(request.url).pathname.replace(/^\//, "")}`,
        request.headers.accept,
      );
      if (stalled === true)
        // A line that keeps moving, too slowly: a byte every 20 seconds, never quiet for 30.
        return Stream.toReadableStreamEffect(
          Stream.range(1, 1_000).pipe(
            Stream.mapEffect(() =>
              Effect.sleep("20 seconds").pipe(Effect.as(new Uint8Array([120]))),
            ),
          ),
        ).pipe(
          Effect.map((body: ReadableStream<Uint8Array>) =>
            HttpClientResponse.fromWeb(request, new Response(body, { status: 200 })),
          ),
        );
      return Effect.sync(() => {
        const query = UrlParams.toString(request.urlParams);
        let url = new URL(`${request.url}${query === "" ? "" : `?${query}`}`);
        const headers = Object.fromEntries(
          Object.entries(request.headers).map(([name, value]) => [name.toLowerCase(), value]),
        );
        onAuthorization?.(headers.authorization);
        const body =
          request.body._tag === "Uint8Array"
            ? (parse(new TextDecoder().decode(request.body.body)) as Record<string, unknown>)
            : {};
        const manual =
          Context.getOrUndefined(fiber.context, FetchHttpClient.RequestInit)?.redirect === "manual";
        let answer = github.handle(request.method, `${url.pathname}${url.search}`, headers, body);
        for (
          let hops = 0;
          !manual && hops < 5 && answer.status >= 300 && answer.status < 400;
          hops++
        ) {
          const location = answer.headers.location;
          if (location === undefined) break;
          url = new URL(location, url);
          answer = github.handle(request.method, `${url.pathname}${url.search}`, headers, body);
        }
        return HttpClientResponse.fromWeb(
          request,
          new Response(
            answer.body === null
              ? null
              : typeof answer.body === "string"
                ? answer.body
                : json(answer.body),
            { status: answer.status, headers: answer.headers },
          ),
        );
      });
    }),
  );

/** The App's key, or none, and the env lines that name the App. */
export const appHost = (options: {
  readonly appId?: string;
  readonly key?: boolean;
  readonly privateKeyPem?: string;
}) =>
  Layer.mergeAll(
    Layer.succeed(KinGitHubAppKey, {
      get: () =>
        Effect.succeed(
          options.key === false
            ? Option.none()
            : Option.some(
                Redacted.make(json({ privateKeyPem: options.privateKeyPem ?? privateKeyPem })),
              ),
        ),
      set: () => Effect.void,
      remove: () => Effect.void,
    }),
    Layer.succeed(KinGitHubAppConfig, { appId: Option.fromNullishOr(options.appId) }),
  );
