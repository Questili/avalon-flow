// oxlint-disable effecttsgo/node-builtin-import -- random bytes, as the link's own.
// The routes a link's page uses. None takes a session or gives one; each reads the link from a header, and
// nothing of a body before the link is known to be good.
import * as NodeCrypto from "node:crypto";

import { KIN_OUTSIDE_ROUTE } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpRouter, HttpServerRequest, HttpServerResponse, Multipart } from "effect/http";

import { downloadFile } from "../../files/http.ts";
import { KinServer } from "../../KinServer.ts";
import { drawDead, drawPage, PAGE_HEADERS, shell, type Drawn } from "./page.ts";
import { pageLanguage, pageWords } from "./pageWords.ts";
import { SpaceOutside, type OutsideSend } from "./SpaceOutside.ts";
import { OUTSIDE_FILES, safeFileName, typeOfFile } from "./values.ts";

const NO_STORE = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
} as const;
type Said = Drawn | { readonly say?: string; readonly wrong?: Readonly<Record<string, string>> };
const answer = (said: Said, status = 200) =>
  HttpServerResponse.jsonUnsafe(said, { status, headers: NO_STORE });

/** Room around the files for what else a form holds. */
const BODY = OUTSIDE_FILES.together + 512 * 1024;
const MOST_PARTS = 60;
const LIMITS = Multipart.limitsServices({
  maxParts: MOST_PARTS,
  maxFieldSize: 64 * 1024,
  maxFileSize: OUTSIDE_FILES.bytes,
  maxTotalSize: BODY,
  // A file is a file whatever type it says it is, or a `.json` one would be read as words.
  fieldMimeTypes: [],
});
/** Sends one link may have on the way at once, and all of them together. */
const AT_ONCE = { link: 3, host: 12 } as const;
const NAME = /^[a-z][a-z0-9_]{0,59}$/;
const ONCE = /^[A-Za-z0-9_-]{16,40}$/;
const HEAD = 16;

const newOnce = () => NodeCrypto.randomBytes(15).toString("base64url");
const tokenIn = (request: HttpServerRequest.HttpServerRequest) =>
  /^Link ([A-Za-z0-9_-]{1,100})$/.exec(request.headers.authorization ?? "")?.[1] ?? "";
const languageOf = (request: HttpServerRequest.HttpServerRequest) =>
  pageLanguage(request.headers["accept-language"]);
/** Every way a link can be no good, said the same. */
const dead = (request: HttpServerRequest.HttpServerRequest) =>
  answer(drawDead(languageOf(request)), 404);

const outside = Effect.gen(function* () {
  const kin = yield* KinServer;
  return Option.map(kin.services, (services) => Context.get(services, SpaceOutside));
});
/** Runs with the service, and says the one thing a stranger is told when anything at all goes wrong. */
const answering = Effect.fn("SpaceOutside.http")(function* <E, R>(
  use: (
    links: SpaceOutside["Service"],
    request: HttpServerRequest.HttpServerRequest,
  ) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const links = yield* outside;
  if (Option.isNone(links)) return dead(request);
  return yield* use(links.value, request).pipe(
    Effect.catchCause((cause) =>
      Effect.as(
        Effect.logWarning("A link's page failed.", cause),
        answer({ say: pageWords(languageOf(request)).failed }, 503),
      ),
    ),
  );
});

const page = answering((links, request) =>
  Effect.gen(function* () {
    const found = yield* links.open(tokenIn(request));
    if (found === undefined) return dead(request);
    const words = pageWords(languageOf(request));
    if (found === "busy") return answer({ html: `<h1>${words.busy}</h1>` }, 429);
    return answer(drawPage(found, newOnce()));
  }),
);

const sending = new Map<string, number>();
/** Runs one of a few at once, for this link and for the host, or says it is busy. */
const inTurn = <A, E, R>(token: string, run: Effect.Effect<A, E, R>, busy: A) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const mine = sending.get(token) ?? 0;
      const all = [...sending.values()].reduce((sum, one) => sum + one, 0);
      if (mine >= AT_ONCE.link || all >= AT_ONCE.host) return false;
      sending.set(token, mine + 1);
      return true;
    }),
    (isIn) => (isIn ? run : Effect.succeed(busy)),
    (isIn) =>
      Effect.sync(() => {
        if (!isIn) return;
        const left = (sending.get(token) ?? 1) - 1;
        if (left > 0) sending.set(token, left);
        else sending.delete(token);
      }),
  );

const tooLarge = Symbol("tooLarge");
const noFile = Symbol("noFile");
/** What was sent, read under the limits, with each file only where its name and first bytes agree. */
const sentIn = Effect.fnUntraced(function* (request: HttpServerRequest.HttpServerRequest) {
  const fs = yield* FileSystem.FileSystem;
  const parts = yield* request.multipart.pipe(
    Effect.provideContext(LIMITS),
    Effect.asSome,
    Effect.catchTags({
      MultipartError: (error) =>
        ["FileTooLarge", "BodyTooLarge"].includes(error.reason._tag)
          ? Effect.succeedNone
          : Effect.fail(error),
    }),
  );
  if (Option.isNone(parts)) return tooLarge;
  const values: Record<string, string> = {};
  const files: Array<OutsideSend["files"][number]> = [];
  for (const [field, value] of Object.entries(parts.value)) {
    if (typeof value === "string") {
      if (NAME.test(field)) values[field] = value;
      continue;
    }
    if (!NAME.test(field) || !Array.isArray(value)) continue;
    for (const one of value) {
      if (!Multipart.isPersistedFile(one)) continue;
      const bytes = Number((yield* fs.stat(one.path)).size);
      if (bytes === 0) continue;
      const head = yield* Effect.scoped(
        Effect.flatMap(fs.open(one.path), (file) => file.readAlloc(HEAD)),
      );
      const name = safeFileName(one.name);
      const mimeType = typeOfFile(
        name,
        Option.getOrElse(head, () => new Uint8Array()),
      );
      if (mimeType === undefined) return { [noFile]: field } as const;
      files.push({ field, name, mimeType, path: one.path, bytes });
    }
  }
  const { once = "", act = "", ...rest } = values;
  return { once, act, values: rest, files } satisfies OutsideSend;
});

const send = answering((links, request) =>
  Effect.gen(function* () {
    const token = tokenIn(request);
    // Counted before a byte of the body is read, by what it says it is, and as the most when it doesn't.
    const length = Number(request.headers["content-length"] ?? BODY);
    const mine = pageWords(languageOf(request));
    const size = Number.isFinite(length) && length >= 0 ? Math.min(length, BODY) : BODY;
    const may = yield* links.admits(token, size);
    if (may === "no") return dead(request);
    if (may === "busy") return answer({ say: mine.busy }, 429);
    if (length > BODY) return answer({ say: mine.large }, 413);
    return yield* inTurn(
      token,
      Effect.gen(function* () {
        const sent = yield* sentIn(request);
        if (sent === tooLarge) return answer({ say: mine.large }, 413);
        if (noFile in sent) return answer({ wrong: { [sent[noFile]]: mine.file } }, 422);
        if (!ONCE.test(sent.once)) return dead(request);
        const done = yield* links.send(token, sent);
        if (done === undefined) return dead(request);
        const after = yield* links.open(token);
        const words = pageWords(
          typeof after === "object" ? (after.language ?? "en") : languageOf(request),
        );
        if (done._tag === "wrong")
          return answer(
            {
              wrong: Object.fromEntries(
                Object.entries(done.fields).map(([name, why]) => [name, words[why]]),
              ),
            },
            422,
          );
        if (done._tag === "refused")
          return answer(
            { say: done.why === "said" ? done.say! : words[done.why === "busy" ? "busy" : "no"] },
            409,
          );
        // The last thing it could show may have been this: then all there is to say is that it went.
        if (typeof after !== "object") return answer({ html: `<h1>${words.sent}</h1>` });
        return answer(drawPage(after, newOnce(), true));
      }).pipe(Effect.scoped),
      answer({ say: mine.busy }, 429),
    );
  }),
);

/** A file the page names, always as a download of no type (`files/http.ts`). */
const file = answering((links, request) =>
  Effect.gen(function* () {
    const none = HttpServerResponse.html(shell(languageOf(request))).pipe(
      HttpServerResponse.setStatus(404),
      HttpServerResponse.setHeaders(PAGE_HEADERS),
    );
    if (Number(request.headers["content-length"] ?? 0) > 2_000) return none;
    const body = new URLSearchParams(yield* request.text);
    const found = yield* links.file(body.get("t") ?? "", body.get("f") ?? "");
    return found === undefined ? none : yield* downloadFile(found);
  }),
);

export const layer = Layer.mergeAll(
  HttpRouter.add(
    "GET",
    KIN_OUTSIDE_ROUTE,
    Effect.map(HttpServerRequest.HttpServerRequest, (request) =>
      HttpServerResponse.html(shell(languageOf(request))).pipe(
        HttpServerResponse.setHeaders(PAGE_HEADERS),
      ),
    ),
  ),
  HttpRouter.add("POST", `${KIN_OUTSIDE_ROUTE}/page`, page),
  HttpRouter.add("POST", `${KIN_OUTSIDE_ROUTE}/send`, send),
  HttpRouter.add("POST", `${KIN_OUTSIDE_ROUTE}/file`, file),
);
