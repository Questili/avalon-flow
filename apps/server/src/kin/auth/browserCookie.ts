import type { AuthSessionState } from "@t3tools/contracts";
import { Headers, type HttpServerRequest } from "effect/http";
import { isChatOnly } from "../../auth/chatOnlyConfig.ts";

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

/** Legacy cookies migrate to the new name; teammate cookies refresh to match their sliding expiry. */
export const shouldRefreshBrowserCookie = (source: string | undefined, result: AuthSessionState) =>
  result.authenticated &&
  result.sessionMethod === "browser-session-cookie" &&
  result.expiresAt !== undefined &&
  (source === "legacy-cookie" ||
    (source === "cookie" && isChatOnly(result.permissions ?? result.scopes ?? [])));
