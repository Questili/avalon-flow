// @effect-diagnostics nodeBuiltinImport:off -- DNS lookup and HTTP decompression need Node's dns and zlib.
import * as NodeDns from "node:dns";
import * as NodeZlib from "node:zlib";
import * as NodeStream from "@effect/platform-node/NodeStream";
import { normalizeHostname } from "@t3tools/shared/hostClassification";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Pull from "effect/Pull";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as ServerConfig from "../../config.ts";
import {
  EGRESS_CONNECT_TIMEOUT_CODE,
  layerWithGuardedLookup,
  urlRefusal,
} from "../connections/EgressGuard.ts";
import { ownHosts } from "../publicAddress.ts";
import { denyReplayHttp } from "../replay/httpTransport.ts";
import { isSealed } from "../replay/sealed.ts";
import { sha256Hex } from "../shortHash.ts";
import {
  OUTSIDE_MEDIA_SNIFF_BYTES,
  safeOutsideMediaFileName,
  sniffOutsideMedia,
  type SniffedMedia,
} from "./sniff.ts";

export const OUTSIDE_MEDIA_USER_AGENT = "AvalonFlow-Media/1.0";
const OUTSIDE_MEDIA_MAX_REDIRECTS = 5;
const OUTSIDE_MEDIA_HEADER_TIMEOUT_SECONDS = 20;
const OUTSIDE_MEDIA_IDLE_CHUNK_TIMEOUT_SECONDS = 30;
/** Complete files up to 50 MiB are cached to disk as they stream; larger files stream through uncached. */
const OUTSIDE_MEDIA_CACHE_MAX_BYTES = 50 * 1024 * 1024;
/** Hard safety ceiling against never-ending infinite streams (never blocks ordinary media). */
const OUTSIDE_MEDIA_STREAM_MAX_BYTES = 2 * 1024 * 1024 * 1024;
export const OUTSIDE_MEDIA_CACHE_DIR = "outside-media-cache";

export const OUTSIDE_MEDIA_CSP = "default-src 'none'; sandbox";

class OutsideMediaStreamError extends Schema.TaggedError<OutsideMediaStreamError>()(
  "OutsideMediaStreamError",
  {
    reason: Schema.Literals(["idle_timeout", "stream_limit", "upstream_failed"]),
  },
) {}
const isOutsideMediaStreamError = Schema.is(OutsideMediaStreamError);

type BytePull = Pull.Pull<
  readonly [Uint8Array, ...Array<Uint8Array>],
  OutsideMediaStreamError,
  void
>;

const decodeResponseStream = (
  raw: Stream.Stream<Uint8Array, unknown>,
  encodings: ReadonlyArray<ContentEncoding>,
): Stream.Stream<Uint8Array, OutsideMediaStreamError> =>
  encodings
    .reduce<Stream.Stream<Uint8Array, unknown>>(
      (stream, encoding) => stream.pipe(NodeStream.pipeThroughSimple(() => makeDecoder(encoding))),
      raw,
    )
    .pipe(Stream.mapError(() => new OutsideMediaStreamError({ reason: "upstream_failed" })));

export const OUTSIDE_MEDIA_REASONS = {
  refusedUrl: "Avalon Flow fetches outside media only from public https addresses.",
  notMedia: "This address did not return a picture, video, or audio file.",
  notImage: "This address did not return a picture.",
  tooManyRedirects: "This address redirected too many times.",
  unreachable: "Avalon Flow could not load media from this address.",
  timedOut: "The outside server took too long to answer.",
} as const;

const SNIFF_CACHE_MAX = 512;

const CacheMetaSchema = Schema.Struct({
  url: Schema.String,
  mimeType: Schema.String,
  category: Schema.Literals(["image", "video", "audio"]),
  ext: Schema.String,
  size: Schema.Number,
});
const CacheMetaJson = Schema.fromJsonString(CacheMetaSchema);
const encodeCacheMeta = Schema.encodeSync(CacheMetaJson);
const decodeCacheMeta = Schema.decodeUnknownOption(CacheMetaJson);

const connectTimedOut = (error: unknown, depth = 0): boolean =>
  depth < 8 &&
  Predicate.isObject(error) &&
  (Reflect.get(error, "code") === EGRESS_CONNECT_TIMEOUT_CODE ||
    connectTimedOut(Reflect.get(error, "cause"), depth + 1) ||
    connectTimedOut(Reflect.get(error, "reason"), depth + 1));

type ContentEncoding = "gzip" | "deflate" | "br";

const parseEncodings = (header: string | undefined): ReadonlyArray<ContentEncoding> | undefined => {
  if (header === undefined || header.trim() === "") return [];
  const parsed: Array<ContentEncoding> = [];
  for (const raw of header.split(",")) {
    const token = raw.trim().toLowerCase();
    if (token === "" || token === "identity") continue;
    if (token === "gzip" || token === "x-gzip") parsed.push("gzip");
    else if (token === "deflate") parsed.push("deflate");
    else if (token === "br") parsed.push("br");
    else return undefined;
  }
  // We ask for no encoding; one layer is decoded, and a stack of them is a failed load.
  return parsed.length > 1 ? undefined : parsed;
};

/**
 * The encodings to decode, or undefined for a failed load: a slice (`206`) of encoded bytes can't
 * be decoded on its own, so only a whole answer (`200`) may carry one.
 */
const encodingsOf = (status: number, header: string | undefined) => {
  const encodings = parseEncodings(header);
  return status === 206 && encodings !== undefined && encodings.length > 0 ? undefined : encodings;
};

const makeDecoder = (encoding: ContentEncoding) => {
  switch (encoding) {
    case "gzip":
      return NodeZlib.createGunzip();
    case "deflate":
      return NodeZlib.createInflate();
    case "br":
      return NodeZlib.createBrotliDecompress();
  }
};

type ParsedRange =
  | { readonly _tag: "range"; readonly start: number; readonly end?: number | undefined }
  | { readonly _tag: "suffix"; readonly length: number };

const parseRangeHeader = (raw: string | undefined): ParsedRange | undefined => {
  if (raw === undefined) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(raw.trim());
  if (match === null) return undefined;
  const [, startText, endText] = match;
  if (startText === "" && endText === "") return undefined;
  if (startText === "") {
    const length = Number(endText);
    return Number.isSafeInteger(length) && length > 0 ? { _tag: "suffix", length } : undefined;
  }
  const start = Number(startText);
  if (!Number.isSafeInteger(start) || start < 0) return undefined;
  if (endText === "") return { _tag: "range", start };
  const end = Number(endText);
  if (!Number.isSafeInteger(end) || end < start) return undefined;
  return { _tag: "range", start, end };
};

const formatRangeHeader = (range: ParsedRange): string =>
  range._tag === "suffix"
    ? `bytes=-${range.length}`
    : range.end === undefined
      ? `bytes=${range.start}-`
      : `bytes=${range.start}-${range.end}`;

const resolveByteRange = (
  range: ParsedRange,
  totalSize: number,
):
  | { readonly _tag: "ok"; readonly start: number; readonly end: number }
  | { readonly _tag: "unsatisfiable" } => {
  if (totalSize <= 0) return { _tag: "unsatisfiable" };
  if (range._tag === "suffix") {
    const start = Math.max(0, totalSize - range.length);
    return { _tag: "ok", start, end: totalSize - 1 };
  }
  if (range.start >= totalSize) return { _tag: "unsatisfiable" };
  const end = range.end === undefined ? totalSize - 1 : Math.min(range.end, totalSize - 1);
  return end < range.start ? { _tag: "unsatisfiable" } : { _tag: "ok", start: range.start, end };
};

type ContentRange = {
  readonly start: number;
  readonly end: number;
  readonly total: number | undefined;
};

/** An outside `Content-Range`, read strictly: we state our own from its numbers, never its text. */
const parseContentRange = (header: string | undefined): ContentRange | undefined => {
  const match = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(header?.trim() ?? "");
  if (match === null) return undefined;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = match[3] === "*" ? undefined : Number(match[3]);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return undefined;
  if (total !== undefined && (!Number.isSafeInteger(total) || end >= total)) return undefined;
  return { start, end, total };
};

const contentRangeHeader = (range: ContentRange) =>
  `bytes ${range.start}-${range.end}/${range.total ?? "*"}`;

const parseContentRangeTotal = (header: string | undefined) => parseContentRange(header)?.total;

/** The total a 416 names (its `bytes *` then slash and size), or nothing. */
const unsatisfiedTotal = (header: string | undefined) => {
  const match = /^bytes \*\/(\d+)$/i.exec(header?.trim() ?? "");
  const total = match === null ? undefined : Number(match[1]);
  return total !== undefined && Number.isSafeInteger(total) ? total : undefined;
};

const parseContentLength = (header: string | undefined): number | undefined => {
  if (header === undefined) return undefined;
  const trimmed = header.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const size = Number(trimmed);
  return Number.isSafeInteger(size) && size >= 0 ? size : undefined;
};

const lockedMediaHeaders = (
  sniffed: SniffedMedia,
  onlyImage: boolean,
  extra: Record<string, string> = {},
): Record<string, string> => ({
  "content-type": sniffed.mimeType,
  "x-content-type-options": "nosniff",
  "content-security-policy": OUTSIDE_MEDIA_CSP,
  "content-disposition": `inline; filename="${safeOutsideMediaFileName(sniffed.ext, onlyImage)}"`,
  "referrer-policy": "no-referrer",
  "cache-control": "private, no-store",
  "accept-ranges": "bytes",
  ...extra,
});

// Our statuses name our reasons (403 refused address, 415 not media, 502 could not load, 504 too slow),
// so an outside 404 or 403 is our 502; only 416 keeps its meaning for a seek past the end.
const upstreamFailureStatus = (status: number | undefined) => (status === 416 ? 416 : 502);

const plainErrorResponse = (status: number, reason: string) =>
  HttpServerResponse.text(reason, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "x-content-type-options": "nosniff",
      "content-security-policy": OUTSIDE_MEDIA_CSP,
      "referrer-policy": "no-referrer",
      "cache-control": "private, no-store",
    },
  });

const randomNonce = () => {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

const concatBytes = (chunks: ReadonlyArray<Uint8Array>, total: number): Uint8Array => {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
};

export type OutsideMediaServeInput = {
  readonly url: string;
  readonly method: "GET" | "HEAD";
  readonly rangeHeader?: string | undefined;
  /** True for favicons/site icons: only pictures are accepted. */
  readonly onlyImage?: boolean | undefined;
  /** Whose fetches queue together: a few at a time each, so one long message can't take them all. */
  readonly viewer?: string | undefined;
  /** Whose cache this fills: one company's bytes are never another's. */
  readonly cacheScope?: string | undefined;
};

/** Fetches from outside one viewer runs at once; more wait their turn, none is refused. */
const OUTSIDE_MEDIA_FETCHES_PER_VIEWER = 6;
/** The disk the cache may use, in MiB (`T3CODE_KIN_OUTSIDE_MEDIA_CACHE_MB`); eviction keeps it there. */
const OUTSIDE_MEDIA_CACHE_BUDGET = Config.Int("T3CODE_KIN_OUTSIDE_MEDIA_CACHE_MB").pipe(
  Config.withDefault(2048),
);

export class KinOutsideMedia extends Context.Service<
  KinOutsideMedia,
  {
    readonly serve: (
      input: OutsideMediaServeInput,
    ) => Effect.Effect<HttpServerResponse.HttpServerResponse>;
  }
>()("t3/kin/media/KinOutsideMedia") {}

type OpenUpstreamError =
  | { readonly _tag: "refused"; readonly reason: string }
  | { readonly _tag: "tooManyRedirects" }
  | { readonly _tag: "timedOut" }
  | { readonly _tag: "unreachable"; readonly status?: number | undefined };

/**
 * Passes chunks on with the idle timeout between them, ending after `limit` bytes: at a span's
 * stated end, or as a failed load past the stream ceiling.
 */
const capped = (pull: BytePull, limit: number, overflow: "stream_limit" | undefined): BytePull => {
  let sent = 0;
  return Effect.gen(function* () {
    if (sent >= limit) return yield* Cause.done();
    const chunks = yield* pull.pipe(
      Effect.timeoutOrElse({
        duration: Duration.seconds(OUTSIDE_MEDIA_IDLE_CHUNK_TIMEOUT_SECONDS),
        orElse: () => Effect.fail(new OutsideMediaStreamError({ reason: "idle_timeout" })),
      }),
    );
    const out: Array<Uint8Array> = [];
    for (const chunk of chunks) {
      if (sent >= limit) break;
      const room = limit - sent;
      if (chunk.byteLength > room) {
        if (overflow !== undefined) return yield* new OutsideMediaStreamError({ reason: overflow });
        out.push(chunk.subarray(0, room));
        sent = limit;
        break;
      }
      out.push(chunk);
      sent += chunk.byteLength;
    }
    return out.length === 0
      ? yield* Cause.done()
      : (out as unknown as readonly [Uint8Array, ...Array<Uint8Array>]);
  });
};

const make = Effect.gen(function* () {
  const client = HttpClient.withScope(yield* HttpClient.HttpClient);
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const own = ownHosts().pipe(Effect.provideContext(yield* Effect.context<never>()));
  const cacheDir = path.join(config.stateDir, OUTSIDE_MEDIA_CACHE_DIR);
  const sniffCache = new Map<string, SniffedMedia>();
  const budgetBytes =
    Math.max(0, yield* OUTSIDE_MEDIA_CACHE_BUDGET.pipe(Effect.orDie)) * 1024 * 1024;

  /** Bytes the cache holds, counted at start and on each commit; eviction runs when over budget. */
  let cachedBytes = 0;
  /** The cache's files; at start (`sweep`) also the temporary files of fills a stop cut short. */
  const cacheEntries = Effect.fnUntraced(function* (sweep: boolean) {
    const names = yield* fs.readDirectory(cacheDir).pipe(Effect.orElseSucceed(() => []));
    const entries: Array<{ readonly bin: string; readonly size: number; readonly at: number }> = [];
    for (const name of names) {
      const full = path.join(cacheDir, name);
      // While running, a temporary file is a fill in progress: only at start is it abandoned.
      if (name.endsWith(".tmp")) {
        if (sweep) yield* fs.remove(full).pipe(Effect.ignore);
        continue;
      }
      if (!name.endsWith(".bin")) continue;
      const stat = yield* fs.stat(full).pipe(Effect.option);
      if (Option.isNone(stat)) continue;
      entries.push({
        bin: full,
        size: Number(stat.value.size),
        at: Option.match(stat.value.mtime, { onNone: () => 0, onSome: (date) => date.getTime() }),
      });
    }
    return entries;
  });
  let evicting = false;
  const evict = Effect.gen(function* () {
    // One sweep at a time; a commit during it is counted and the next one picks it up.
    if (evicting) return;
    evicting = true;
    const entries = (yield* cacheEntries(false)).toSorted((a, b) => a.at - b.at);
    let total = entries.reduce((sum, entry) => sum + entry.size, 0);
    // Oldest-read first, down below the budget so the next commits don't each sweep again.
    for (const entry of entries) {
      if (total <= budgetBytes * 0.9) break;
      yield* fs.remove(entry.bin).pipe(Effect.ignore);
      yield* fs.remove(entry.bin.replace(/\.bin$/, ".json")).pipe(Effect.ignore);
      total -= entry.size;
    }
    cachedBytes = total;
  }).pipe(Effect.ensuring(Effect.sync(() => (evicting = false))));
  const counted = (bytes: number) =>
    Effect.suspend(() => {
      cachedBytes += bytes;
      return cachedBytes > budgetBytes ? evict : Effect.void;
    });
  yield* cacheEntries(true).pipe(
    Effect.flatMap((entries) =>
      counted(entries.reduce((sum, entry) => sum + entry.size, 0) - cachedBytes),
    ),
    Effect.ignore,
  );

  /** One fill per address at a time: others wait for it, then read what it cached. */
  const filling = new Map<string, Deferred.Deferred<void>>();
  const viewers = new Map<string, { readonly permits: Semaphore.Semaphore; users: number }>();
  const viewerQueue = (viewer: string) => {
    let entry = viewers.get(viewer);
    if (entry === undefined) {
      entry = { permits: Semaphore.makeUnsafe(OUTSIDE_MEDIA_FETCHES_PER_VIEWER), users: 0 };
      viewers.set(viewer, entry);
    }
    entry.users += 1;
    const held = entry;
    // A turn taken registers its release here in the same uninterruptible step.
    const turns = Scope.makeUnsafe();
    let left = false;
    /** Leaves the queue once, giving back its turn if it had one. */
    const leave = Effect.suspend(() => {
      if (left) return Effect.void;
      left = true;
      held.users -= 1;
      if (held.users === 0 && viewers.get(viewer) === held) viewers.delete(viewer);
      return Scope.close(turns, Exit.void);
    });
    return { permits: held.permits, turns, leave };
  };

  const rememberSniffed = (key: string, sniffed: SniffedMedia) => {
    sniffCache.delete(key);
    sniffCache.set(key, sniffed);
    for (const old of sniffCache.keys()) {
      if (sniffCache.size <= SNIFF_CACHE_MAX) break;
      sniffCache.delete(old);
    }
  };

  const cachePaths = (cacheKey: string) => {
    const hash = sha256Hex(cacheKey);
    return {
      hash,
      bin: path.join(cacheDir, `${hash}.bin`),
      meta: path.join(cacheDir, `${hash}.json`),
    };
  };

  const validateUrl = (
    raw: string,
    self: ReadonlySet<string>,
  ): { readonly ok: true; readonly url: URL } | { readonly ok: false; readonly reason: string } => {
    if (!URL.canParse(raw)) return { ok: false, reason: OUTSIDE_MEDIA_REASONS.refusedUrl };
    const url = new URL(raw);
    url.hash = "";
    if (urlRefusal(url) !== undefined) {
      return { ok: false, reason: OUTSIDE_MEDIA_REASONS.refusedUrl };
    }
    if (url.port !== "") {
      return { ok: false, reason: OUTSIDE_MEDIA_REASONS.refusedUrl };
    }
    if (self.has(normalizeHostname(url.hostname))) {
      return { ok: false, reason: OUTSIDE_MEDIA_REASONS.unreachable };
    }
    return { ok: true, url };
  };

  /**
   * Follows up to `OUTSIDE_MEDIA_MAX_REDIRECTS` redirects, checking every hop with `urlRefusal`,
   * port 443, `ownHosts`, and the socket's `guardedLookup`. The final response stays scoped to
   * `responseScope` so the caller can stream it without buffering.
   */
  const openUpstream = Effect.fn("KinOutsideMedia.openUpstream")(function* (
    initialUrl: string,
    options: {
      readonly onlyImage: boolean;
      readonly range?: string | undefined;
    },
    responseScope: Scope.Closeable,
  ): Effect.fn.Return<
    { readonly response: HttpClientResponse.HttpClientResponse; readonly finalUrl: string },
    OpenUpstreamError
  > {
    const self = new Set(yield* own);
    const checked = validateUrl(initialUrl, self);
    if (!checked.ok)
      return yield* Effect.fail({ _tag: "refused", reason: checked.reason } as const);
    let current = checked.url;

    for (let hopCount = 0; hopCount <= OUTSIDE_MEDIA_MAX_REDIRECTS; hopCount += 1) {
      const headers: Record<string, string> = {
        "user-agent": OUTSIDE_MEDIA_USER_AGENT,
        accept: options.onlyImage ? "image/*" : "image/*, video/*, audio/*;q=0.9",
        "accept-encoding": "identity",
        ...(options.range === undefined ? {} : { range: options.range }),
      };
      const hopScope = yield* Scope.make();
      const response = yield* client.get(current.href, { headers }).pipe(
        Scope.provide(hopScope),
        Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
        // A name that resolves to a private address reads as any other failed load, so this
        // route can't map the server's own network.
        Effect.mapError((error): OpenUpstreamError =>
          connectTimedOut(error) ? { _tag: "timedOut" } : { _tag: "unreachable" },
        ),
        Effect.timeoutOrElse({
          duration: Duration.seconds(OUTSIDE_MEDIA_HEADER_TIMEOUT_SECONDS),
          orElse: () => Effect.fail({ _tag: "timedOut" } as const),
        }),
        Effect.onError(() => Scope.close(hopScope, Exit.void).pipe(Effect.ignore)),
      );

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers["location"];
        yield* Scope.close(hopScope, Exit.void).pipe(Effect.ignore);
        if (location === undefined || !URL.canParse(location, current.href)) {
          return yield* Effect.fail({ _tag: "unreachable", status: response.status } as const);
        }
        if (hopCount >= OUTSIDE_MEDIA_MAX_REDIRECTS) {
          return yield* Effect.fail({ _tag: "tooManyRedirects" } as const);
        }
        const nextChecked = validateUrl(new URL(location, current.href).href, self);
        // Where a site redirects is the site's doing: a refused hop is a failed load.
        if (!nextChecked.ok) return yield* Effect.fail({ _tag: "unreachable" } as const);
        current = nextChecked.url;
        continue;
      }

      // Transfer `hopScope` lifetime into `responseScope` so the final response lives until closed.
      yield* Scope.addFinalizer(
        responseScope,
        Scope.close(hopScope, Exit.void).pipe(Effect.ignore),
      );
      return { response, finalUrl: current.href };
    }
    return yield* Effect.fail({ _tag: "tooManyRedirects" } as const);
  });

  const mapOpenError = (error: OpenUpstreamError): HttpServerResponse.HttpServerResponse => {
    switch (error._tag) {
      case "refused":
        return error.reason === OUTSIDE_MEDIA_REASONS.refusedUrl
          ? plainErrorResponse(403, error.reason)
          : plainErrorResponse(502, error.reason);
      case "tooManyRedirects":
        return plainErrorResponse(502, OUTSIDE_MEDIA_REASONS.tooManyRedirects);
      case "timedOut":
        return plainErrorResponse(504, OUTSIDE_MEDIA_REASONS.timedOut);
      case "unreachable":
        return plainErrorResponse(
          upstreamFailureStatus(error.status),
          OUTSIDE_MEDIA_REASONS.unreachable,
        );
    }
  };

  /** Reads up to `limit` bytes from a pull (stopping early on EOF). */
  const readPrefix = Effect.fnUntraced(function* (pull: BytePull, limit: number) {
    const chunks: Array<Uint8Array> = [];
    const leftover: Array<Uint8Array> = [];
    let collected = 0;
    let eof = false;
    while (collected < limit) {
      const next = yield* pull.pipe(
        Pull.catchDone(() => Effect.undefined),
        Effect.timeoutOrElse({
          duration: Duration.seconds(OUTSIDE_MEDIA_HEADER_TIMEOUT_SECONDS),
          orElse: () => Effect.fail(new OutsideMediaStreamError({ reason: "idle_timeout" })),
        }),
      );
      if (next === undefined) {
        eof = true;
        break;
      }
      for (const chunk of next) {
        if (chunk.byteLength === 0) continue;
        if (collected < limit) {
          const take = Math.min(chunk.byteLength, limit - collected);
          chunks.push(take === chunk.byteLength ? chunk : chunk.subarray(0, take));
          collected += take;
          if (take < chunk.byteLength) {
            leftover.push(chunk.subarray(take));
          }
        } else {
          leftover.push(chunk);
        }
      }
    }
    return { prefix: concatBytes(chunks, collected), leftover, eof };
  });

  const readCachedMeta = Effect.fn("KinOutsideMedia.readCachedMeta")(function* (paths: {
    readonly bin: string;
    readonly meta: string;
  }) {
    const raw = yield* fs.readFileString(paths.meta).pipe(Effect.option);
    if (Option.isNone(raw)) return Option.none();
    const parsed = decodeCacheMeta(raw.value);
    if (Option.isNone(parsed)) return Option.none();
    const stat = yield* fs.stat(paths.bin).pipe(Effect.option);
    if (Option.isNone(stat) || stat.value.type !== "File") return Option.none();
    const size = Number(stat.value.size);
    if (!Number.isSafeInteger(size) || size !== parsed.value.size) return Option.none();
    return Option.some(parsed.value);
  });

  const commitSmallCache = Effect.fn("KinOutsideMedia.commitSmallCache")(function* (
    paths: { readonly bin: string; readonly meta: string },
    canonicalUrl: string,
    sniffed: SniffedMedia,
    bytes: Uint8Array,
  ) {
    if (bytes.byteLength > OUTSIDE_MEDIA_CACHE_MAX_BYTES) return;
    const nonce = randomNonce();
    const tmpBin = `${paths.bin}.${nonce}.tmp`;
    const tmpMeta = `${paths.meta}.${nonce}.tmp`;
    yield* Effect.gen(function* () {
      yield* fs.makeDirectory(cacheDir, { recursive: true });
      yield* fs.writeFile(tmpBin, bytes);
      yield* fs.rename(tmpBin, paths.bin);
      yield* fs.writeFileString(
        tmpMeta,
        encodeCacheMeta({
          url: canonicalUrl,
          mimeType: sniffed.mimeType,
          category: sniffed.category,
          ext: sniffed.ext,
          size: bytes.byteLength,
        }),
      );
      yield* fs.rename(tmpMeta, paths.meta);
      yield* counted(bytes.byteLength);
    }).pipe(
      Effect.onError(() =>
        Effect.all(
          [fs.remove(tmpBin).pipe(Effect.ignore), fs.remove(tmpMeta).pipe(Effect.ignore)],
          {
            discard: true,
          },
        ),
      ),
      Effect.ignore,
    );
  });

  const serveFromDiskCache = (
    paths: { readonly bin: string; readonly meta: string },
    cached: typeof CacheMetaSchema.Type,
    method: "GET" | "HEAD",
    rangeHeader: string | undefined,
    onlyImage: boolean,
  ): HttpServerResponse.HttpServerResponse => {
    if (onlyImage && cached.category !== "image") {
      return plainErrorResponse(415, OUTSIDE_MEDIA_REASONS.notImage);
    }
    const sniffed: SniffedMedia = {
      category: cached.category,
      mimeType: cached.mimeType,
      ext: cached.ext,
    };
    if (method === "HEAD") {
      return HttpServerResponse.empty({
        status: 200,
        headers: lockedMediaHeaders(sniffed, onlyImage, {
          "content-length": String(cached.size),
        }),
      });
    }
    const parsedRange = parseRangeHeader(rangeHeader);
    if (parsedRange !== undefined) {
      const resolved = resolveByteRange(parsedRange, cached.size);
      if (resolved._tag === "unsatisfiable") {
        return HttpServerResponse.empty({
          status: 416,
          headers: {
            "content-range": `bytes */${cached.size}`,
            "accept-ranges": "bytes",
            "cache-control": "private, no-store",
            "x-content-type-options": "nosniff",
          },
        });
      }
      const length = resolved.end - resolved.start + 1;
      const stream = fs.stream(paths.bin, { offset: resolved.start, bytesToRead: length });
      return HttpServerResponse.stream(stream, {
        status: 206,
        contentType: sniffed.mimeType,
        headers: lockedMediaHeaders(sniffed, onlyImage, {
          "content-range": `bytes ${resolved.start}-${resolved.end}/${cached.size}`,
          "content-length": String(length),
        }),
      });
    }
    const stream = fs.stream(paths.bin);
    return HttpServerResponse.stream(stream, {
      status: 200,
      contentType: sniffed.mimeType,
      headers: lockedMediaHeaders(sniffed, onlyImage, {
        "content-length": String(cached.size),
      }),
    });
  };

  /** 4 KiB prefix probe used for `HEAD` and mid-file seek `Range` requests on cache miss. */
  const probeSniff = Effect.fn("KinOutsideMedia.probeSniff")(function* (
    canonicalUrl: string,
    cacheKey: string,
    onlyImage: boolean,
  ): Effect.fn.Return<
    { readonly sniffed: SniffedMedia; readonly totalSize?: number | undefined },
    HttpServerResponse.HttpServerResponse
  > {
    const scope = yield* Scope.make();
    return yield* Effect.gen(function* () {
      const opened = yield* openUpstream(
        canonicalUrl,
        { onlyImage, range: `bytes=0-${OUTSIDE_MEDIA_SNIFF_BYTES - 1}` },
        scope,
      ).pipe(Effect.mapError(mapOpenError));
      const { response } = opened;
      if (response.status >= 400) {
        return yield* Effect.fail(
          plainErrorResponse(
            upstreamFailureStatus(response.status),
            OUTSIDE_MEDIA_REASONS.unreachable,
          ),
        );
      }
      const encodings = encodingsOf(response.status, response.headers["content-encoding"]);
      const span =
        response.status === 206 ? parseContentRange(response.headers["content-range"]) : undefined;
      if (encodings === undefined || (response.status === 206 && span?.start !== 0)) {
        return yield* Effect.fail(plainErrorResponse(502, OUTSIDE_MEDIA_REASONS.unreachable));
      }
      const decoded = decodeResponseStream(response.stream, encodings);
      const pull = yield* Stream.toPull(decoded).pipe(Scope.provide(scope));
      const { prefix } = yield* readPrefix(pull, OUTSIDE_MEDIA_SNIFF_BYTES).pipe(
        Effect.mapError((error) =>
          error.reason === "idle_timeout"
            ? plainErrorResponse(504, OUTSIDE_MEDIA_REASONS.timedOut)
            : plainErrorResponse(502, OUTSIDE_MEDIA_REASONS.unreachable),
        ),
      );
      const sniffed = sniffOutsideMedia(prefix);
      if (sniffed === null) {
        return yield* Effect.fail(
          plainErrorResponse(
            415,
            onlyImage ? OUTSIDE_MEDIA_REASONS.notImage : OUTSIDE_MEDIA_REASONS.notMedia,
          ),
        );
      }
      if (onlyImage && sniffed.category !== "image") {
        return yield* Effect.fail(plainErrorResponse(415, OUTSIDE_MEDIA_REASONS.notImage));
      }
      rememberSniffed(cacheKey, sniffed);
      const totalSize =
        response.status === 206
          ? parseContentRangeTotal(response.headers["content-range"])
          : encodings.length === 0
            ? parseContentLength(response.headers["content-length"])
            : undefined;
      return { sniffed, totalSize };
    }).pipe(Effect.ensuring(Scope.close(scope, Exit.void).pipe(Effect.ignore)));
  });

  const serve = Effect.fn("KinOutsideMedia.serve")(function* (input: OutsideMediaServeInput) {
    const onlyImage = input.onlyImage === true;
    const self = new Set(yield* own);
    const initial = validateUrl(input.url, self);
    if (!initial.ok) return mapOpenError({ _tag: "refused", reason: initial.reason });
    const canonicalUrl = initial.url.href;
    const cacheKey = `${input.cacheScope ?? ""}\0${canonicalUrl}`;
    const paths = cachePaths(cacheKey);
    const fromCache = Effect.gen(function* () {
      const cached = yield* readCachedMeta(paths);
      if (Option.isNone(cached)) return undefined;
      // Read now: the last to be evicted.
      const now = yield* Clock.currentTimeMillis;
      yield* fs.utimes(paths.bin, now / 1000, now / 1000).pipe(Effect.ignore);
      return serveFromDiskCache(paths, cached.value, input.method, input.rangeHeader, onlyImage);
    });
    const hit = yield* fromCache;
    if (hit !== undefined) return hit;

    const parsedRange = input.method === "GET" ? parseRangeHeader(input.rangeHeader) : undefined;
    // Only a read of the whole file fills the cache; a second one waits for that fill, not a fetch.
    const fills =
      input.method === "GET" &&
      (parsedRange === undefined ||
        (parsedRange._tag === "range" && parsedRange.start === 0 && parsedRange.end === undefined));
    // Taking a turn and handing back what it holds is one scope: an interrupt anywhere gives the
    // turn back and wakes anyone waiting on this fill, who then fetch for themselves.
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        // Waits at most once, holding no turn, for a fill of this address already fetching.
        const pending = fills ? filling.get(cacheKey) : undefined;
        if (pending !== undefined) {
          yield* Effect.logDebug("Outside media waits for the same address's fill in progress.");
          yield* restore(Deferred.await(pending));
          const filled = yield* restore(fromCache);
          if (filled !== undefined) return filled;
        }
        const queue = viewerQueue(input.viewer ?? "");
        // Masked, so nothing can interrupt between taking a free turn and registering its release;
        // `takeScoped` claims a waited-for turn and registers its release in one masked step.
        if (yield* queue.permits.takeIfAvailable(1))
          yield* Scope.addFinalizer(queue.turns, queue.permits.release(1));
        else {
          yield* Effect.logDebug("Outside media waits its turn in this viewer's queue.");
          yield* restore(queue.permits.takeScoped(1)).pipe(
            Scope.provide(queue.turns),
            Effect.onInterrupt(() => queue.leave),
          );
        }
        const held: {
          readonly release: Effect.Effect<void>;
          streamed: boolean;
          fill?: Deferred.Deferred<void> | undefined;
        } = {
          release: Effect.suspend(() => {
            const fill = held.fill;
            if (fill === undefined) return queue.leave;
            held.fill = undefined;
            if (filling.get(cacheKey) === fill) filling.delete(cacheKey);
            return Effect.andThen(queue.leave, Deferred.succeed(fill, undefined));
          }),
          streamed: false,
        };
        return yield* restore(
          Effect.gen(function* () {
            if (fills) {
              // Another viewer's fill may have finished while this one waited its turn.
              const filled = yield* fromCache;
              if (filled !== undefined) return filled;
              // One that started meanwhile already holds its own turn, so waiting on it here
              // blocks nobody else; if it leaves nothing cached, this request fetches for itself.
              const started = filling.get(cacheKey);
              if (started !== undefined) {
                yield* Effect.logDebug(
                  "Outside media waits for the same address's fill in progress.",
                );
                yield* Deferred.await(started);
                const after = yield* fromCache;
                if (after !== undefined) return after;
              } else {
                held.fill = Deferred.makeUnsafe<void>();
                filling.set(cacheKey, held.fill);
              }
            }
            return yield* serveMiss(input, { canonicalUrl, cacheKey, paths, held });
          }),
        ).pipe(
          Effect.onExit((exit) =>
            Exit.isSuccess(exit) && held.streamed ? Effect.void : held.release,
          ),
        );
      }),
    );
  });

  const serveMiss = Effect.fn("KinOutsideMedia.serveMiss")(function* (
    input: OutsideMediaServeInput,
    miss: {
      readonly canonicalUrl: string;
      readonly cacheKey: string;
      readonly paths: { readonly bin: string; readonly meta: string };
      readonly held: { readonly release: Effect.Effect<void>; streamed: boolean };
    },
  ) {
    const onlyImage = input.onlyImage === true;
    const { canonicalUrl, cacheKey, paths } = miss;
    const parsedRange = input.method === "GET" ? parseRangeHeader(input.rangeHeader) : undefined;

    // HEAD on cache miss: sniff real bytes via a 4 KiB prefix probe, never trusting remote headers.
    if (input.method === "HEAD") {
      const probed = yield* probeSniff(canonicalUrl, cacheKey, onlyImage).pipe(Effect.result);
      if (probed._tag === "Failure") return probed.failure;
      const { sniffed, totalSize } = probed.success;
      return HttpServerResponse.empty({
        status: 200,
        headers: lockedMediaHeaders(
          sniffed,
          onlyImage,
          totalSize === undefined ? {} : { "content-length": String(totalSize) },
        ),
      });
    }

    // Mid-file or suffix seek Range on cache miss: verify sniffed type first, then stream Range through.
    if (parsedRange !== undefined && (parsedRange._tag === "suffix" || parsedRange.start > 0)) {
      let sniffed = sniffCache.get(cacheKey);
      if (sniffed === undefined) {
        const probed = yield* probeSniff(canonicalUrl, cacheKey, onlyImage).pipe(Effect.result);
        if (probed._tag === "Failure") return probed.failure;
        sniffed = probed.success.sniffed;
      } else if (onlyImage && sniffed.category !== "image") {
        return plainErrorResponse(415, OUTSIDE_MEDIA_REASONS.notImage);
      }
      const rangeScope = yield* Scope.make();
      const opened = yield* openUpstream(
        canonicalUrl,
        { onlyImage, range: formatRangeHeader(parsedRange) },
        rangeScope,
      ).pipe(Effect.result);
      if (opened._tag === "Failure") {
        yield* Scope.close(rangeScope, Exit.void).pipe(Effect.ignore);
        return mapOpenError(opened.failure);
      }
      const { response } = opened.success;
      if (response.status === 416) {
        const total = unsatisfiedTotal(response.headers["content-range"]);
        yield* Scope.close(rangeScope, Exit.void).pipe(Effect.ignore);
        return HttpServerResponse.empty({
          status: 416,
          headers: {
            ...(total === undefined ? {} : { "content-range": `bytes */${total}` }),
            "accept-ranges": "bytes",
            "cache-control": "private, no-store",
            "x-content-type-options": "nosniff",
          },
        });
      }
      // A 206 is the span it states, undecoded; a 200 ignored the range and is the whole file.
      const span =
        response.status === 206 ? parseContentRange(response.headers["content-range"]) : undefined;
      const encodings =
        response.status === 206 ? [] : parseEncodings(response.headers["content-encoding"]);
      const spanEncoded =
        response.status === 206 &&
        (parseEncodings(response.headers["content-encoding"])?.length ?? 1) > 0;
      if (
        response.status >= 400 ||
        (response.status === 206 && (span === undefined || spanEncoded)) ||
        encodings === undefined
      ) {
        yield* Scope.close(rangeScope, Exit.void).pipe(Effect.ignore);
        return plainErrorResponse(
          upstreamFailureStatus(response.status),
          OUTSIDE_MEDIA_REASONS.unreachable,
        );
      }
      const limit = span === undefined ? OUTSIDE_MEDIA_STREAM_MAX_BYTES : span.end - span.start + 1;
      const extra: Record<string, string> = {};
      if (span !== undefined) {
        extra["content-range"] = contentRangeHeader(span);
        extra["content-length"] = String(limit);
      } else if (encodings.length === 0) {
        const len = parseContentLength(response.headers["content-length"]);
        if (len !== undefined) extra["content-length"] = String(len);
      }

      const pull = yield* Stream.toPull(decodeResponseStream(response.stream, encodings)).pipe(
        Scope.provide(rangeScope),
      );
      const body = Stream.fromPull(
        Effect.succeed(capped(pull, limit, span === undefined ? "stream_limit" : undefined)),
      ).pipe(
        Stream.ensuring(
          Effect.all([Scope.close(rangeScope, Exit.void).pipe(Effect.ignore), miss.held.release], {
            discard: true,
          }),
        ),
      );
      miss.held.streamed = true;

      return HttpServerResponse.stream(body, {
        status: span === undefined ? 200 : 206,
        contentType: sniffed.mimeType,
        headers: lockedMediaHeaders(sniffed, onlyImage, extra),
      });
    }

    // Full GET or Range starting at byte 0 (`bytes=0-1`, `bytes=0-`, `bytes=0-65535`).
    const smallStartRange =
      parsedRange !== undefined &&
      parsedRange._tag === "range" &&
      parsedRange.start === 0 &&
      parsedRange.end !== undefined &&
      parsedRange.end < OUTSIDE_MEDIA_SNIFF_BYTES - 1
        ? parsedRange.end
        : undefined;

    const upstreamRange =
      parsedRange === undefined
        ? undefined
        : smallStartRange !== undefined
          ? `bytes=0-${OUTSIDE_MEDIA_SNIFF_BYTES - 1}`
          : formatRangeHeader(parsedRange);

    const streamScope = yield* Scope.make();
    const opened = yield* openUpstream(
      canonicalUrl,
      { onlyImage, range: upstreamRange },
      streamScope,
    ).pipe(Effect.result);
    if (opened._tag === "Failure") {
      yield* Scope.close(streamScope, Exit.void).pipe(Effect.ignore);
      return mapOpenError(opened.failure);
    }
    const { response } = opened.success;
    if (response.status >= 400) {
      yield* Scope.close(streamScope, Exit.void).pipe(Effect.ignore);
      return plainErrorResponse(
        upstreamFailureStatus(response.status),
        OUTSIDE_MEDIA_REASONS.unreachable,
      );
    }
    const encodings = encodingsOf(response.status, response.headers["content-encoding"]);
    if (encodings === undefined) {
      yield* Scope.close(streamScope, Exit.void).pipe(Effect.ignore);
      return plainErrorResponse(502, OUTSIDE_MEDIA_REASONS.unreachable);
    }
    const decoded = decodeResponseStream(response.stream, encodings);
    const pull = yield* Stream.toPull(decoded).pipe(Scope.provide(streamScope));
    const head = yield* readPrefix(pull, OUTSIDE_MEDIA_SNIFF_BYTES).pipe(Effect.result);
    if (head._tag === "Failure") {
      yield* Scope.close(streamScope, Exit.void).pipe(Effect.ignore);
      return head.failure.reason === "idle_timeout"
        ? plainErrorResponse(504, OUTSIDE_MEDIA_REASONS.timedOut)
        : plainErrorResponse(502, OUTSIDE_MEDIA_REASONS.unreachable);
    }
    const { prefix, leftover, eof } = head.success;
    const sniffed = sniffOutsideMedia(prefix);
    if (sniffed === null) {
      yield* Scope.close(streamScope, Exit.void).pipe(Effect.ignore);
      return plainErrorResponse(
        415,
        onlyImage ? OUTSIDE_MEDIA_REASONS.notImage : OUTSIDE_MEDIA_REASONS.notMedia,
      );
    }
    if (onlyImage && sniffed.category !== "image") {
      yield* Scope.close(streamScope, Exit.void).pipe(Effect.ignore);
      return plainErrorResponse(415, OUTSIDE_MEDIA_REASONS.notImage);
    }
    rememberSniffed(cacheKey, sniffed);

    // Asked from byte 0: a slice that starts anywhere else, or can't be read, is a failed load.
    const span =
      response.status === 206 ? parseContentRange(response.headers["content-range"]) : undefined;
    if (response.status === 206 && (span === undefined || span.start !== 0)) {
      yield* Scope.close(streamScope, Exit.void).pipe(Effect.ignore);
      return plainErrorResponse(502, OUTSIDE_MEDIA_REASONS.unreachable);
    }

    const smallTotal =
      response.status === 206
        ? span?.total
        : encodings.length === 0
          ? (parseContentLength(response.headers["content-length"]) ??
            (eof ? prefix.byteLength : undefined))
          : eof
            ? prefix.byteLength
            : undefined;
    // Small initial probe range (`Range: bytes=0-1`): slice the sniffed prefix to the requested end.
    // With no size to state, a 2-byte 200 would read as the whole file, so the whole file streams.
    if (smallStartRange !== undefined && smallTotal !== undefined) {
      yield* Scope.close(streamScope, Exit.void).pipe(Effect.ignore);
      const totalSize = smallTotal;
      if (eof && totalSize === prefix.byteLength) {
        yield* commitSmallCache(paths, canonicalUrl, sniffed, prefix);
      }
      const slice = prefix.subarray(0, Math.min(smallStartRange + 1, prefix.byteLength));
      if (slice.byteLength === 0) {
        return HttpServerResponse.empty({
          status: 416,
          headers: {
            "content-range": `bytes */${totalSize ?? 0}`,
            "accept-ranges": "bytes",
            "cache-control": "private, no-store",
            "x-content-type-options": "nosniff",
          },
        });
      }
      const extra: Record<string, string> = {
        "content-length": String(slice.byteLength),
        ...(totalSize !== undefined
          ? { "content-range": `bytes 0-${slice.byteLength - 1}/${totalSize}` }
          : {}),
      };
      return HttpServerResponse.uint8Array(slice, {
        status: totalSize !== undefined ? 206 : 200,
        contentType: sniffed.mimeType,
        headers: lockedMediaHeaders(sniffed, onlyImage, extra),
      });
    }

    const totalSize =
      response.status === 206
        ? span?.total
        : encodings.length === 0
          ? parseContentLength(response.headers["content-length"])
          : undefined;
    const isCompleteFromZero =
      response.status === 200 ||
      (response.status === 206 &&
        parsedRange !== undefined &&
        parsedRange._tag === "range" &&
        parsedRange.start === 0 &&
        parsedRange.end === undefined);

    // Small complete response already finished during sniffing: cache atomically and answer directly.
    if (eof && leftover.length === 0) {
      yield* Scope.close(streamScope, Exit.void).pipe(Effect.ignore);
      // A slice sends what it stated: one that ended short is a failed load, never a smaller file.
      const stated = span === undefined ? undefined : span.end - span.start + 1;
      if (stated !== undefined && prefix.byteLength < stated)
        return plainErrorResponse(502, OUTSIDE_MEDIA_REASONS.unreachable);
      const bytes = stated === undefined ? prefix : prefix.subarray(0, stated);
      // Only every byte of the file is kept: a slice only when it is the whole file.
      const whole =
        totalSize === undefined ? response.status === 200 : bytes.byteLength === totalSize;
      if (isCompleteFromZero && whole) {
        yield* commitSmallCache(paths, canonicalUrl, sniffed, bytes);
      }
      const extra: Record<string, string> = {
        "content-length": String(bytes.byteLength),
        ...(span === undefined ? {} : { "content-range": contentRangeHeader(span) }),
      };
      return HttpServerResponse.uint8Array(bytes, {
        status: response.status === 206 ? 206 : 200,
        contentType: sniffed.mimeType,
        headers: lockedMediaHeaders(sniffed, onlyImage, extra),
      });
    }

    // Stream remaining bytes through to the client while teeing complete responses <= 50 MiB to disk.
    let cacheWriter:
      | {
          readonly tmpBin: string;
          readonly tmpMeta: string;
          readonly file: FileSystem.File;
          readonly scope: Scope.Closeable;
          bytes: number;
          aborted: boolean;
        }
      | undefined;

    if (isCompleteFromZero) {
      const openedWriter = yield* Effect.gen(function* () {
        yield* fs.makeDirectory(cacheDir, { recursive: true });
        const nonce = randomNonce();
        const tmpBin = `${paths.bin}.${nonce}.tmp`;
        const tmpMeta = `${paths.meta}.${nonce}.tmp`;
        const writerScope = yield* Scope.make();
        const file = yield* fs.open(tmpBin, { flag: "w" }).pipe(Scope.provide(writerScope));
        return { tmpBin, tmpMeta, file, scope: writerScope, bytes: 0, aborted: false };
      }).pipe(Effect.option);
      if (Option.isSome(openedWriter)) cacheWriter = openedWriter.value;
    }

    const abortCacheWriter = Effect.fnUntraced(function* () {
      if (cacheWriter === undefined || cacheWriter.aborted) return;
      cacheWriter.aborted = true;
      yield* Scope.close(cacheWriter.scope, Exit.void).pipe(Effect.ignore);
      yield* fs.remove(cacheWriter.tmpBin).pipe(Effect.ignore);
      yield* fs.remove(cacheWriter.tmpMeta).pipe(Effect.ignore);
    });

    const writeCacheChunk = Effect.fnUntraced(function* (chunk: Uint8Array) {
      if (cacheWriter === undefined || cacheWriter.aborted || chunk.byteLength === 0) return;
      if (cacheWriter.bytes + chunk.byteLength > OUTSIDE_MEDIA_CACHE_MAX_BYTES) {
        yield* abortCacheWriter();
        return;
      }
      const wrote = yield* cacheWriter.file.writeAll(chunk).pipe(Effect.option);
      if (Option.isNone(wrote)) {
        yield* abortCacheWriter();
        return;
      }
      cacheWriter.bytes += chunk.byteLength;
    });

    const commitCacheWriter = Effect.fnUntraced(function* () {
      if (cacheWriter === undefined || cacheWriter.aborted) return;
      const writer = cacheWriter;
      writer.aborted = true;
      const complete =
        response.status === 206
          ? totalSize !== undefined && writer.bytes === totalSize
          : totalSize === undefined || writer.bytes === totalSize;
      if (!complete) {
        yield* Scope.close(writer.scope, Exit.void).pipe(Effect.ignore);
        yield* fs.remove(writer.tmpBin).pipe(Effect.ignore);
        yield* fs.remove(writer.tmpMeta).pipe(Effect.ignore);
        return;
      }
      yield* Effect.gen(function* () {
        yield* Scope.close(writer.scope, Exit.void);
        yield* fs.rename(writer.tmpBin, paths.bin);
        yield* fs.writeFileString(
          writer.tmpMeta,
          encodeCacheMeta({
            url: canonicalUrl,
            mimeType: sniffed.mimeType,
            category: sniffed.category,
            ext: sniffed.ext,
            size: writer.bytes,
          }),
        );
        yield* fs.rename(writer.tmpMeta, paths.meta);
        yield* counted(writer.bytes);
      }).pipe(
        Effect.catchCause(() =>
          Effect.all(
            [
              Scope.close(writer.scope, Exit.void).pipe(Effect.ignore),
              fs.remove(writer.tmpBin).pipe(Effect.ignore),
              fs.remove(writer.tmpMeta).pipe(Effect.ignore),
            ],
            { discard: true },
          ),
        ),
      );
    });

    const initialChunks: Array<Uint8Array> = [prefix, ...leftover].filter(
      (chunk) => chunk.byteLength > 0,
    );
    let emittedInitial = false;
    let totalStreamed = 0;
    // A slice sends no more than it stated, whatever the site sends after.
    const spanBytes = span === undefined ? undefined : span.end - span.start + 1;
    let spanDone = false;
    const withinSpan = (chunks: ReadonlyArray<Uint8Array>) => {
      if (spanBytes === undefined) return chunks;
      const out: Array<Uint8Array> = [];
      for (const chunk of chunks) {
        const room = spanBytes - totalStreamed;
        if (room <= 0) break;
        const kept = chunk.byteLength > room ? chunk.subarray(0, room) : chunk;
        out.push(kept);
        totalStreamed += kept.byteLength;
      }
      if (totalStreamed > OUTSIDE_MEDIA_STREAM_MAX_BYTES) spanDone = true;
      if (totalStreamed >= spanBytes) spanDone = true;
      return out;
    };

    const livePull: BytePull = Effect.gen(function* () {
      if (!emittedInitial) {
        emittedInitial = true;
        const first = spanBytes === undefined ? initialChunks : withinSpan(initialChunks);
        for (const chunk of first) {
          if (spanBytes === undefined) totalStreamed += chunk.byteLength;
          yield* writeCacheChunk(chunk);
        }
        if (first.length > 0) {
          return first as unknown as readonly [Uint8Array, ...Array<Uint8Array>];
        }
      }
      if (eof || spanDone) {
        yield* commitCacheWriter();
        return yield* Cause.done();
      }
      const next = yield* pull.pipe(
        Pull.catchDone(() => Effect.undefined),
        Effect.timeoutOrElse({
          duration: Duration.seconds(OUTSIDE_MEDIA_IDLE_CHUNK_TIMEOUT_SECONDS),
          orElse: () => Effect.fail(new OutsideMediaStreamError({ reason: "idle_timeout" })),
        }),
        Effect.mapError((cause) =>
          isOutsideMediaStreamError(cause)
            ? cause
            : new OutsideMediaStreamError({ reason: "upstream_failed" }),
        ),
      );
      if (next === undefined) {
        yield* commitCacheWriter();
        return yield* Cause.done();
      }
      if (spanBytes !== undefined) {
        const kept = withinSpan(next);
        for (const chunk of kept) yield* writeCacheChunk(chunk);
        if (kept.length === 0) {
          yield* commitCacheWriter();
          return yield* Cause.done();
        }
        return kept as unknown as readonly [Uint8Array, ...Array<Uint8Array>];
      }
      for (const chunk of next) {
        totalStreamed += chunk.byteLength;
        if (totalStreamed > OUTSIDE_MEDIA_STREAM_MAX_BYTES) {
          yield* abortCacheWriter();
          return yield* new OutsideMediaStreamError({ reason: "stream_limit" });
        }
        yield* writeCacheChunk(chunk);
      }
      return next;
    });

    const body = Stream.fromPull(Effect.succeed(livePull)).pipe(
      Stream.ensuring(
        Effect.all(
          [
            abortCacheWriter(),
            Scope.close(streamScope, Exit.void).pipe(Effect.ignore),
            miss.held.release,
          ],
          { discard: true },
        ),
      ),
    );
    miss.held.streamed = true;

    const extra: Record<string, string> = {};
    if (span !== undefined) {
      extra["content-range"] = contentRangeHeader(span);
      extra["content-length"] = String(span.end - span.start + 1);
    } else if (totalSize !== undefined) {
      extra["content-length"] = String(totalSize);
    }

    return HttpServerResponse.stream(body, {
      status: response.status === 206 ? 206 : 200,
      contentType: sniffed.mimeType,
      headers: lockedMediaHeaders(sniffed, onlyImage, extra),
    });
  });

  return KinOutsideMedia.of({ serve });
});

/** On whichever client is beneath: a fake one in tests. */
export const layerFromClient = Layer.effect(KinOutsideMedia, make);

/** Guarded DNS lookup on every socket (fake resolver in tests, `NodeDns.lookup` in production). */
export const layerWithLookup = (resolve: Parameters<typeof layerWithGuardedLookup>[0]) =>
  layerFromClient.pipe(
    Layer.provide(
      Layer.effect(
        HttpClient.HttpClient,
        Effect.gen(function* () {
          return (yield* isSealed) ? denyReplayHttp : yield* HttpClient.HttpClient;
        }),
      ).pipe(Layer.provide(layerWithGuardedLookup(resolve))),
    ),
  );

export const layer = layerWithLookup(NodeDns.lookup);
