import { avalonIsLocalOnlyHost } from "@t3tools/contracts/avalonPeople";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Cookies from "effect/http/Cookies";
import * as Headers from "effect/http/Headers";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { requestUrl } from "../../requestUrl.ts";

const firstHeaderValue = (value: string | undefined): string | undefined => {
  const first = value?.split(",")[0]?.trim().toLowerCase();
  return first && first.length > 0 ? first : undefined;
};

const readPeerIp = (source: unknown): string | undefined => {
  if (!source || typeof source !== "object") return undefined;
  const candidate = source as {
    readonly remoteAddress?: string | null;
    readonly socket?: { readonly remoteAddress?: string | null };
  };
  const raw = (candidate.socket?.remoteAddress ?? candidate.remoteAddress)?.trim();
  if (!raw) return undefined;
  return raw.toLowerCase().startsWith("::ffff:") ? raw.slice(7) : raw;
};

const isLoopbackPeer = (address: string): boolean => avalonIsLocalOnlyHost(address);

const requestBaseProtocol = (request: HttpServerRequest.HttpServerRequest): "http:" | "https:" => {
  if ("protocol" in request && request.protocol === "https") return "https:";
  if (typeof request.url === "string" && request.url.startsWith("https://")) return "https:";
  return "http:";
};

const normalizeForwardedProto = (value: string | undefined): "http:" | "https:" | undefined => {
  switch (firstHeaderValue(value)) {
    case "http":
    case "ws":
      return "http:";
    case "https":
    case "wss":
      return "https:";
    default:
      return undefined;
  }
};

/**
 * Strict browser-origin check: enforces matching scheme (`http:` vs `https:`) whenever reliable
 * scheme info is present, normalizes `ws`/`wss` forwarded protocols, and requires a loopback peer
 * (or configured Tailscale Serve rules) to trust `X-Forwarded-Host`.
 */
export const isAvalonBrowserOriginAllowed = (
  request: HttpServerRequest.HttpServerRequest,
  trustedOrigins: ReadonlySet<string>,
  options?: { readonly tailscaleServeEnabled?: boolean | undefined },
): boolean => {
  const origin = request.headers.origin;
  if (origin === undefined) return true;
  if (request.headers["sec-fetch-site"] === "same-origin") return true;
  if (trustedOrigins.has(origin)) return true;
  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return false;
  }
  if (
    (originUrl.protocol !== "http:" && originUrl.protocol !== "https:") ||
    originUrl.host === ""
  ) {
    return false;
  }
  const originHost = originUrl.host.toLowerCase();
  const baseProtocol = requestBaseProtocol(request);
  const peer = readPeerIp("source" in request ? request.source : undefined);
  const peerTrustsProxy = peer === undefined ? null : isLoopbackPeer(peer);
  const forwardedProto = normalizeForwardedProto(request.headers["x-forwarded-proto"]);

  const hostHeader = firstHeaderValue(request.headers.host);
  if (hostHeader !== undefined && originHost === hostHeader) {
    if (baseProtocol === "https:") return originUrl.protocol === "https:";
    if (forwardedProto !== undefined) return originUrl.protocol === forwardedProto;
    // Plain-HTTP listeners cannot distinguish direct HTTP from a TLS proxy that sits on a
    // non-loopback hop or omits X-Forwarded-Proto, so accept http:/https: without contradiction.
    return true;
  }

  const forwardedHost = firstHeaderValue(request.headers["x-forwarded-host"]);
  if (forwardedHost === undefined || originHost !== forwardedHost) return false;
  if (peerTrustsProxy === false) return false;
  const forwardedHostname = forwardedHost.split(":")[0] ?? forwardedHost;
  const isTailnetServeHost = forwardedHostname.endsWith(".ts.net");
  if (
    peerTrustsProxy === null &&
    forwardedProto === undefined &&
    !isTailnetServeHost &&
    !options?.tailscaleServeEnabled
  ) {
    return false;
  }
  const expectedForwardedProtocol =
    baseProtocol === "https:"
      ? "https:"
      : (forwardedProto ?? (isTailnetServeHost ? "https:" : baseProtocol));
  return originUrl.protocol === expectedForwardedProtocol;
};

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
