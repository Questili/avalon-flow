import { sessionGrantsScope } from "@t3tools/contracts/auth";
import { AuthAvalonChatScope } from "@t3tools/contracts/avalonAuth";
import {
  AVALON_ATTACHMENT_TILE_EDGE,
  AVALON_ATTACHMENT_TILE_QUERY,
  AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import { AVALON_FILES_ROUTE } from "@t3tools/contracts/avalonFiles";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { downloadContentDisposition } from "../../http.ts";
import { requestUrl } from "../../requestUrl.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { AvalonFiles } from "./AvalonFiles.ts";
import { openStored, type Stored } from "./stored.ts";
import { fileTile } from "./tile.ts";

const missing = () =>
  HttpServerResponse.empty({ status: 404, headers: { "cache-control": "no-store" } });
/**
 * How a file's bytes go out: always a download, of a type no browser runs or sniffs, never
 * cached, so nothing in a file can act in Avalon's page.
 */
export const fileHeaders = (name: string) => ({
  "content-type": "application/octet-stream",
  "content-disposition": downloadContentDisposition(name),
  "x-content-type-options": "nosniff",
  "content-security-policy": "sandbox; default-src 'none'",
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
});

/**
 * A file's stored bytes: a doc's text as it is, or a stored copy opened only inside its own store
 * through the one contained open (`containedFile.ts`): no link followed, no file changed under it,
 * exactly the bytes Files recorded. The bytes go out from that same descriptor as they are read.
 */
export const downloadFile = Effect.fn("AvalonFiles.http.download")(function* (
  file: Stored & { readonly name: string },
) {
  if ("data" in file)
    return HttpServerResponse.uint8Array(file.data, { headers: fileHeaders(file.name) });
  const stream = yield* openStored(file);
  if (stream === undefined) return missing();
  return HttpServerResponse.stream(stream, {
    headers: fileHeaders(file.name),
    contentLength: file.bytes,
  });
});

/** A picture's tile for a list row, under a download's own headers; missing when it has none. */
export const downloadFileTile = Effect.fn("AvalonFiles.http.tile")(function* (
  file: Stored & { readonly name: string },
) {
  const tile = yield* fileTile(file);
  return tile === null
    ? missing()
    : HttpServerResponse.uint8Array(tile, { headers: fileHeaders(file.name) });
});

/**
 * The file for the person making this request, checked as they stand now. The request carries
 * its own session (a cookie, the device's token, or a minutes-long ticket minted for it). A
 * session without Avalon's chat grant, or with no person in the company, gets nothing.
 */
export const fileForRequester = Effect.fn("AvalonFiles.http.fileFor")(function* (
  files: AvalonFiles["Service"],
  session: AuthenticatedSession,
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
  fileId: string,
) {
  if (!sessionGrantsScope({ authenticated: true, scopes: session.scopes }, AuthAvalonChatScope))
    return undefined;
  const person = people.find((candidate) => candidate.orgId === orgId);
  if (person === undefined) return undefined;
  return yield* files.bytesFor(
    orgId,
    { _tag: "person", personId: person.personId, ownTap: false },
    fileId,
  );
});

/**
 * The request's session: a cookie or the device's token, or for a download link on a token
 * connection (which can't carry headers) the short-lived media ticket the device hub uses.
 */
export const filesRequestSession = (
  auth: EnvironmentAuth.EnvironmentAuth["Service"],
  request: HttpServerRequest.HttpServerRequest,
) => auth.authenticateWebSocketUpgrade(request, "media");

/** The bytes route: every fetch checked for the person asking, always a download. */
export const layer = HttpRouter.add(
  "GET",
  `${AVALON_FILES_ROUTE}/*`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = requestUrl(request);
    if (Option.isNone(url)) return missing();
    const [org, fileId, ...rest] = url.value.pathname
      .slice(`${AVALON_FILES_ROUTE}/`.length)
      .split("/");
    if (org === undefined || fileId === undefined || rest.length > 0) return missing();
    const session = yield* filesRequestSession(
      yield* EnvironmentAuth.EnvironmentAuth,
      request,
    ).pipe(Effect.option);
    if (Option.isNone(session)) return missing();
    const avalon = yield* AvalonServer;
    if (Option.isNone(avalon.services)) return missing();
    const services = avalon.services.value;
    const file = yield* Effect.gen(function* () {
      const people = yield* Context.get(services, AvalonIdentity).resolve(session.value);
      return yield* fileForRequester(
        Context.get(services, AvalonFiles),
        session.value,
        people,
        AvalonOrgId.make(decodeURIComponent(org)),
        fileId,
      );
    }).pipe(Effect.provideContext(services), Effect.option);
    if (Option.isNone(file) || file.value === undefined) return missing();
    const tile =
      url.value.searchParams.get(AVALON_ATTACHMENT_TILE_QUERY) ===
      String(AVALON_ATTACHMENT_TILE_EDGE);
    return yield* tile ? downloadFileTile(file.value) : downloadFile(file.value);
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon Files download refused.", cause).pipe(Effect.as(missing())),
    ),
  ),
);
