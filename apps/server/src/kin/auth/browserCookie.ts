import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Cookies, Headers, HttpEffect, HttpServerRequest, HttpServerResponse } from "effect/http";
import { requestUrl } from "../../requestUrl.ts";

/** WebKit can send a SameSite=Lax cookie on a cross-site sandboxed frame's requests. */
export const ignoresBrowserCookie = (
  headers: Readonly<Record<string, string | undefined>>,
  trustedOrigins: ReadonlySet<string>,
) =>
  headers["sec-fetch-site"] === "cross-site" &&
  !(headers["sec-fetch-mode"] === "navigate" && headers["sec-fetch-dest"] === "document") &&
  (headers.origin === undefined || !trustedOrigins.has(headers.origin));

export const filterBrowserCookies = (
  request: HttpServerRequest.HttpServerRequest,
  trustedOrigins: ReadonlySet<string>,
) =>
  ignoresBrowserCookie(request.headers, trustedOrigins)
    ? request.modify({ headers: Headers.remove(request.headers, "cookie") })
    : request;

const isHttpsRequest = (request: HttpServerRequest.HttpServerRequest) =>
  typeof request.modify === "function"
    ? Option.exists(requestUrl(request), (url) => url.protocol === "https:")
    : request.headers["x-forwarded-proto"] === "https";

/** Refresh a teammate browser cookie's Expires with the exact flags used when it was issued. */
export const appendRefreshedBrowserCookie = (
  request: HttpServerRequest.HttpServerRequest,
  cookieName: string,
  token: string,
  expiresAt: DateTime.DateTime,
) =>
  Effect.fromResult(
    Cookies.set(Cookies.empty, cookieName, token, {
      httpOnly: true,
      path: "/",
      sameSite: "lax",
      secure: isHttpsRequest(request),
      expires: DateTime.toDate(expiresAt),
    }),
  ).pipe(
    Effect.flatMap((cookies) =>
      HttpEffect.appendPreResponseHandler((_request, response) =>
        Effect.succeed(
          HttpServerResponse.setHeaders(HttpServerResponse.mergeCookies(response, cookies), {
            "cache-control": "no-store",
            pragma: "no-cache",
          }),
        ),
      ).pipe(Effect.provideService(HttpServerRequest.HttpServerRequest, request)),
    ),
    Effect.ignore,
  );
