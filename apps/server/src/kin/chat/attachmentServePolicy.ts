import {
  KIN_ATTACHMENT_TILE_EDGE,
  KIN_ATTACHMENT_TILE_QUERY,
  type AuthSessionId,
} from "@t3tools/contracts";
import {
  KIN_VISUAL_LIBRARIES,
  KIN_VISUAL_LIBRARY_ROUTE,
  KIN_VISUAL_PAGE_QUERY,
  KIN_VISUAL_TAP_QUERY,
  kinVisualContentSecurityPolicy,
  kinVisualFileReferences,
  kinVisualOuterDocument,
  kinVisualPageDocument,
  resolveKinVisualFileReferences,
} from "@t3tools/shared/kinVisual";
import * as Clock from "effect/Clock";
import type * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type { PlatformError } from "effect/PlatformError";
import { type HttpPlatform, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import * as AssetAccess from "../../assets/AssetAccess.ts";
import * as AssetSigner from "../../assets/AssetSigner.ts";
import type { statMediaFile } from "../../assets/MediaFile.ts";
import { parseAttachmentFileExtension } from "../../attachmentStore.ts";
import { base64UrlEncode } from "../../auth/utils.ts";
import { requestUrl } from "../../requestUrl.ts";
import { kinVisualLibraryPath } from "../visualLibraries.ts";
import * as AttachmentAccess from "./attachmentAccess.ts";
import { attachmentTile } from "./attachmentTile.ts";
import { isKinAttachmentId } from "./attachmentIds.ts";
import { KIN_MAIL_FILE_OWNER } from "./KinAttachmentStore.ts";
import { visualTapHolds } from "./visualTap.ts";

type VisualSource = AttachmentAccess.KinVisualSources & {
  readonly reader: AuthSessionId;
  readonly attachmentId: string;
};
type MediaFileStatError = Effect.Error<ReturnType<typeof statMediaFile>>;
type AttachmentClaim = Extract<AssetAccess.AssetClaims, { kind: "attachment" }>;

export type AttachmentPolicyResponse = (
  url: URL,
  request: HttpServerRequest.HttpServerRequest,
) => Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  PlatformError | MediaFileStatError,
  FileSystem.FileSystem | HttpPlatform.HttpPlatform | AssetSigner.AssetSigner | Digest.Digest
>;

export const issueReader = (attachmentId: string, reader: AuthSessionId | undefined) =>
  isKinAttachmentId(attachmentId) ? (reader ?? false) : undefined;

export const authorize = ({ attachmentId, reader }: AttachmentClaim) =>
  isKinAttachmentId(attachmentId)
    ? AttachmentAccess.authorizeAttachmentServe(reader, attachmentId).pipe(
        Effect.map((allowed) => (allowed ? reader : false)),
      )
    : Effect.undefined;

export const present = Effect.fnUntraced(function* (
  path: string,
  claim: AttachmentClaim,
  reader: AuthSessionId | undefined,
) {
  if (reader === undefined) return undefined;
  if (claim.attachmentId.toLowerCase().startsWith(`${KIN_MAIL_FILE_OWNER}-`))
    return { noStore: true, download: true };
  if (
    !claim.download &&
    parseAttachmentFileExtension(claim.attachmentId) === null &&
    /\.(?:jpe?g|png)$/i.test(path)
  ) {
    const policyResponse: AttachmentPolicyResponse = (url, request) =>
      imageResponse(path, claim, url, request);
    return { noStore: true, policyResponse };
  }
  // Every inline chat HTML file is sealed, even when the URL asks for an MCP render.
  if (claim.download || !/\.html?$/i.test(path)) return { noStore: true };
  const sources = {
    ...(yield* AttachmentAccess.kinVisualSources(claim.attachmentId)),
    reader,
    attachmentId: claim.attachmentId,
  };
  const policyResponse: AttachmentPolicyResponse = (url, request) =>
    kinVisualResponse(path, sources, url, request);
  return { noStore: true, policyResponse };
});

const imageResponse = Effect.fn("KinAttachment.imageResponse")(function* (
  path: string,
  claim: AttachmentClaim,
  url: URL,
  request: HttpServerRequest.HttpServerRequest,
): Effect.fn.Return<
  HttpServerResponse.HttpServerResponse,
  PlatformError | MediaFileStatError,
  FileSystem.FileSystem | HttpPlatform.HttpPlatform | Digest.Digest
> {
  const tile =
    url.searchParams.get(KIN_ATTACHMENT_TILE_QUERY) === String(KIN_ATTACHMENT_TILE_EDGE)
      ? yield* attachmentTile(path)
      : null;
  // The HTTP entry point imports this policy to resolve signed assets.
  const { assetFileResponse } = yield* Effect.promise(() => import("../../http.ts"));
  return yield* assetFileResponse(
    tile === null
      ? {
          path,
          noStore: true,
          ...(claim.fileName === undefined ? {} : { fileName: claim.fileName }),
          ...(claim.mimeType === undefined ? {} : { mimeType: claim.mimeType }),
        }
      : { path: tile, noStore: true, mimeType: "image/webp" },
    request.headers.range,
    request.headers["if-range"],
    request.method === "HEAD" ? "HEAD" : "GET",
  );
});

const readKinVisualPage = Effect.fn("AssetAccess.readKinVisualPage")(function* (
  path: string,
  visual: VisualSource,
) {
  const bytes = yield* AssetAccess.readMcpAppHtml(path);
  if (bytes === null) return null;
  const html = new TextDecoder().decode(bytes);
  const urls: Record<string, string> = {};
  const signer = yield* AssetSigner.AssetSigner;
  const expiresAt = (yield* Clock.currentTimeMillis) + AssetAccess.ASSET_TOKEN_TTL_MS;
  for (const id of kinVisualFileReferences(html)) {
    const attachmentId = id.toLowerCase();
    const file = visual.files.find((candidate) => candidate.attachmentId === attachmentId);
    const mimeType = file?.mimeType?.split(";", 1)[0]?.trim() ?? "";
    // Pictures, sound and video only: a page never loads a chat's other files.
    const media = /^(?:audio|video)\/[\w!#$&^.+-]+$/i.test(mimeType);
    if (file === undefined || !(media || parseAttachmentFileExtension(attachmentId) === null))
      continue;
    const encodedPayload = base64UrlEncode(
      AssetAccess.encodeAssetClaims({
        version: 1,
        kind: "attachment",
        attachmentId,
        reader: visual.reader,
        ...(media ? { mimeType } : {}),
        expiresAt,
      }),
    );
    const signature = yield* signer.sign(encodedPayload).pipe(Effect.option);
    if (Option.isSome(signature))
      urls[id] = `${AssetAccess.ASSET_ROUTE_PREFIX}/${encodedPayload}.${signature.value}/file`;
  }
  return kinVisualPageDocument(resolveKinVisualFileReferences(html, urls), visual.hosts, {
    brand: visual.brand,
    framed: true,
  });
});

/** What a frame asking for a page that waits gets instead of it. */
const WAITING_PAGE = "<!doctype html><title>Waiting</title>";

const KIN_VISUAL_PERMISSIONS_POLICY =
  "camera=(), microphone=(), geolocation=(), display-capture=(), usb=(), bluetooth=(), payment=()";

const kinVisualResponse = Effect.fn("kinVisualResponse")(function* (
  filePath: string,
  sources: VisualSource,
  url: URL,
  request: HttpServerRequest.HttpServerRequest,
) {
  // A frame asks for the page. Browsers send no Sec-Fetch-Dest to a plain-http host (a phone on
  // the LAN), so none reads as a frame's; a page opened on its own there writes nothing, since it
  // draws only inside a frame (`framed`), where the outer document holds its navigation.
  const page =
    url.searchParams.has(KIN_VISUAL_PAGE_QUERY) &&
    (request.headers["sec-fetch-dest"] ?? "iframe") === "iframe";
  // A waiting page loads from outside only for a viewer whose own tap this URL carries; another
  // session's tap, or none, serves it closed: not even the owner's allowed hosts.
  const closed =
    sources.waits &&
    !(yield* visualTapHolds(
      yield* AssetSigner.AssetSigner,
      url.searchParams.get(KIN_VISUAL_TAP_QUERY),
      sources,
    ));
  const served = closed ? { ...sources, hosts: [] } : sources;
  // Closed, the page itself is never sent: not a byte of it runs before this viewer's tap.
  const body = !page
    ? kinVisualOuterDocument(closed)
    : closed
      ? WAITING_PAGE
      : yield* readKinVisualPage(filePath, served);
  if (body === null)
    return HttpServerResponse.text("This page is too large to show.", { status: 413 });
  const bytes = new TextEncoder().encode(body);
  const headers = {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": String(bytes.byteLength),
    "Content-Security-Policy": kinVisualContentSecurityPolicy(
      page ? "page" : "outer",
      served.hosts,
    ),
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Permissions-Policy": KIN_VISUAL_PERMISSIONS_POLICY,
    "X-DNS-Prefetch-Control": "off",
  };
  return request.method === "HEAD"
    ? HttpServerResponse.empty({ status: 200, headers })
    : HttpServerResponse.uint8Array(bytes, { headers });
});

export const layerKinVisualLibraryRoute = HttpRouter.add(
  "GET",
  `${KIN_VISUAL_LIBRARY_ROUTE}/*`,
  Effect.gen(function* () {
    const url = requestUrl(yield* HttpServerRequest.HttpServerRequest);
    const [version, file, ...rest] = Option.isNone(url)
      ? []
      : url.value.pathname.slice(`${KIN_VISUAL_LIBRARY_ROUTE}/`.length).split("/");
    const library = KIN_VISUAL_LIBRARIES.find((candidate) => `${candidate.name}.js` === file);
    // Any version in the path answers with the pinned build, so a stored page outlives an upgrade.
    const filePath =
      library !== undefined && rest.length === 0 && /^\d+(?:\.\d+){0,2}$/.test(version ?? "")
        ? yield* kinVisualLibraryPath(library)
        : null;
    if (filePath === null) return HttpServerResponse.text("Not Found", { status: 404 });
    return yield* HttpServerResponse.file(filePath, {
      headers: {
        "Content-Type": "text/javascript; charset=utf-8",
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    }).pipe(Effect.orElseSucceed(() => HttpServerResponse.text("Not Found", { status: 404 })));
  }),
);
