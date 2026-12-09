// @effect-diagnostics nodeBuiltinImport:off -- DNS lookup and HTTP decompression need Node's dns and zlib.
import * as NodeDns from "node:dns";
import * as NodeZlib from "node:zlib";
import * as NodeStream from "@effect/platform-node/NodeStream";
import { KinChatError } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";

import { normalizeHostname } from "@t3tools/shared/hostClassification";

import { layerWithGuardedLookup, urlRefusal } from "../connections/EgressGuard.ts";
import { ownHosts } from "../publicAddress.ts";
import { clean } from "../connections/ResultText.ts";
import {
  PAGE_NOT_HTTPS,
  PAGE_NOT_TEXT,
  PAGE_PORT,
  PAGE_REFUSED,
  PAGE_SELF,
  PAGE_TOO_MANY_REDIRECTS,
  PAGE_UNREACHABLE,
  PAGE_UNSUPPORTED_ENCODING,
  pageStatus,
  pageTooSlow,
} from "./text.ts";
import { createPageTextReader, createPlainTextReader } from "./pageText.ts";

/** One call returns up to this many readable characters; longer pages continue via `continueFrom`. */
export const PAGE_TEXT_CHARS = 40_000;
/** Per-call decompressed and wire scan safeguard so a zero-text bomb stops cleanly without refusing. */
const CALL_WORK_BYTES = 16 * 1024 * 1024;
/** Hard upper bound on wire bytes skipped to reach a continuation point in one call. */
const MAX_SKIP_WIRE_BYTES = 64 * 1024 * 1024;
const PAGE_SECONDS = 20;
const REDIRECTS_MAX = 5;
const TITLE_MAX = 200;
/** Links a page gives that the turn may open next (`OutsideContent.ts`); past this they are not kept. */
const PAGE_LINKS = 500;
const TEXT_TYPES = /^(text\/html|application\/xhtml\+xml|text\/plain)\b/i;

export type WebPage = {
  readonly url: string;
  readonly title: string;
  readonly text: string;
  /** More of the page follows, or the per-call scan bound stopped early. */
  readonly cut: boolean;
  /** Token to pass as `continueFrom` on the next `web_page` call when more content follows. */
  readonly continueFrom?: string | undefined;
  /** The links read so far on this part of the page, as absolute addresses. */
  readonly links: ReadonlyArray<string>;
  /** Media addresses (`img`/`video`/`audio`/`source`) read on this part of the page. */
  readonly mediaLinks?: ReadonlyArray<string>;
};

export type WebPageReadOptions = {
  readonly continueFrom?: string | undefined;
};

type ParsedContinue = {
  readonly startByte: number;
  readonly charOffset: number;
};

const boundedNonNegative = (raw: string, max: number) => {
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 0 ? Math.min(value, max) : 0;
};

const parseContinue = (raw: string | undefined): ParsedContinue => {
  if (raw === undefined) return { startByte: 0, charOffset: 0 };
  const trimmed = raw.trim();
  const byteAndChar = /^b:(\d+):(\d+)$/.exec(trimmed);
  if (byteAndChar !== null)
    return {
      startByte: boundedNonNegative(byteAndChar[1]!, MAX_SKIP_WIRE_BYTES),
      charOffset: boundedNonNegative(byteAndChar[2]!, MAX_SKIP_WIRE_BYTES),
    };
  const byteOnly = /^b:(\d+)$/.exec(trimmed);
  if (byteOnly !== null)
    return {
      startByte: boundedNonNegative(byteOnly[1]!, MAX_SKIP_WIRE_BYTES),
      charOffset: 0,
    };
  const charOnly = /^(?:c:)?(\d+)$/.exec(trimmed);
  if (charOnly !== null)
    return {
      startByte: 0,
      charOffset: boundedNonNegative(charOnly[1]!, MAX_SKIP_WIRE_BYTES),
    };
  return { startByte: 0, charOffset: 0 };
};

const isChatError = Schema.is(KinChatError);
const notRead = (message: string) => new KinChatError({ reason: "invalid_state", message });

/** Whether the socket's lookup refused the address it resolved (`guardedLookup`), however wrapped. */
const lookupRefused = (error: unknown, depth = 0): boolean =>
  depth < 8 &&
  Predicate.isObject(error) &&
  (Reflect.get(error, "name") === "EgressRefused" ||
    Reflect.get(error, "code") === "EKINEGRESS" ||
    lookupRefused(Reflect.get(error, "cause"), depth + 1) ||
    lookupRefused(Reflect.get(error, "reason"), depth + 1));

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
  // HTTP applies encodings left to right, so decode in reverse order.
  return parsed.reverse();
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

/**
 * Reads one public https page for an agent. Every address, the first and each redirect's, passes
 * `urlRefusal`, port 443 and Kin's own hosts, and every socket resolves through `guardedLookup`,
 * so no hop reaches this machine, its networks, a metadata address or Kin's public front door. Kin follows a few redirects itself; the client follows none.
 */
export class KinWebPages extends Context.Service<
  KinWebPages,
  {
    readonly read: (
      address: string,
      options?: WebPageReadOptions,
    ) => Effect.Effect<WebPage, KinChatError>;
  }
>()("t3/kin/sales/webPage/KinWebPages") {}

type Hop =
  | { readonly _tag: "redirect"; readonly to: URL }
  | { readonly _tag: "page"; readonly page: WebPage };

const make = Effect.gen(function* () {
  // Each hop's response, body and all, is released when that hop's scope closes.
  const client = HttpClient.withScope(yield* HttpClient.HttpClient);
  // Read where Kin keeps its public address, with the setting and T3 Connect as built.
  const own = ownHosts().pipe(Effect.provideContext(yield* Effect.context<never>()));
  const hop = Effect.fn("KinWebPages.hop")(function* (
    url: URL,
    last: boolean,
    resume: ParsedContinue,
  ) {
    const response = yield* client
      .get(url.href, {
        headers: {
          accept: "text/html, application/xhtml+xml, text/plain;q=0.8",
          "accept-encoding": "gzip, deflate, br",
        },
      })
      .pipe(
        Effect.mapError((error) => notRead(lookupRefused(error) ? PAGE_REFUSED : PAGE_UNREACHABLE)),
        // No client span: no trace headers go to the site, and no address lands in a trace.
        Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
      );
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers["location"];
      if (location === undefined || !URL.canParse(location, url.href))
        return yield* notRead(pageStatus(response.status));
      if (last) return yield* notRead(PAGE_TOO_MANY_REDIRECTS);
      return { _tag: "redirect", to: new URL(location, url.href) } satisfies Hop;
    }
    if (response.status >= 400) return yield* notRead(pageStatus(response.status));
    const type = response.headers["content-type"] ?? "text/html";
    if (!TEXT_TYPES.test(type)) return yield* notRead(PAGE_NOT_TEXT);
    const encodings = parseEncodings(response.headers["content-encoding"]);
    if (encodings === undefined) return yield* notRead(PAGE_UNSUPPORTED_ENCODING);

    const { startByte, charOffset } = resume;
    const reader = /^text\/plain\b/i.test(type)
      ? createPlainTextReader({ offset: charOffset, chars: PAGE_TEXT_CHARS })
      : createPageTextReader(url, {
          offset: charOffset,
          chars: PAGE_TEXT_CHARS,
          links: PAGE_LINKS,
          title: TITLE_MAX,
        });
    const decoder = new TextDecoder();
    let skipWireBytes = 0;
    let workWireBytes = 0;
    let decompressedBytes = 0;
    let workDecompressedBytes = 0;
    let hitWorkBound = false;
    let filled = false;
    const maxSkipWireBytes = Math.min(
      MAX_SKIP_WIRE_BYTES,
      Math.max(CALL_WORK_BYTES, startByte * 2),
    );

    const wireBounded = response.stream.pipe(
      Stream.mapError(() => notRead(PAGE_UNREACHABLE)),
      Stream.takeUntil((chunk) => {
        if (decompressedBytes < startByte) {
          skipWireBytes += chunk.length;
          if (skipWireBytes > maxSkipWireBytes) {
            hitWorkBound = true;
            return true;
          }
          return false;
        }
        workWireBytes += chunk.length;
        if (workWireBytes > CALL_WORK_BYTES) {
          hitWorkBound = true;
          return true;
        }
        return false;
      }),
    );

    const decodedStream = encodings.reduce<Stream.Stream<Uint8Array, unknown>>(
      (stream, encoding) => stream.pipe(NodeStream.pipeThroughSimple(() => makeDecoder(encoding))),
      wireBounded,
    );

    yield* decodedStream.pipe(
      Stream.catch((error) =>
        filled || hitWorkBound
          ? Stream.empty
          : Stream.fail(isChatError(error) ? error : notRead(PAGE_UNREACHABLE)),
      ),
      Stream.takeUntil((chunk) => {
        let active = chunk;
        if (decompressedBytes < startByte) {
          const toSkip = Math.min(active.length, startByte - decompressedBytes);
          const skipped = toSkip === active.length ? active : active.subarray(0, toSkip);
          decompressedBytes += skipped.length;
          if (skipped.length > 0) reader.push(decoder.decode(skipped, { stream: true }), false);
          if (toSkip === active.length) return false;
          active = active.subarray(toSkip);
        }
        const remaining = CALL_WORK_BYTES - workDecompressedBytes;
        if (remaining <= 0) {
          hitWorkBound = true;
          return true;
        }
        const overflowed = active.length > remaining;
        const slice = overflowed ? active.subarray(0, remaining) : active;
        decompressedBytes += slice.length;
        workDecompressedBytes += slice.length;
        if (slice.length > 0 && reader.push(decoder.decode(slice, { stream: true }), true)) {
          filled = true;
          return true;
        }
        if (overflowed) {
          hitWorkBound = true;
          return true;
        }
        return false;
      }),
      Stream.runDrain,
    );

    if (!filled && !hitWorkBound) {
      const tail = decoder.decode();
      if (tail.length > 0) reader.push(tail, decompressedBytes >= startByte);
    }
    const read = reader.finish();
    const continueFrom =
      read.nextOffset !== undefined
        ? startByte > 0
          ? `b:${startByte}:${read.nextOffset}`
          : `c:${read.nextOffset}`
        : hitWorkBound && decompressedBytes > startByte
          ? `b:${decompressedBytes}`
          : undefined;
    return {
      _tag: "page",
      page: {
        url: url.href,
        title: clean(read.title) || url.hostname,
        text: clean(read.text),
        cut: read.cut || hitWorkBound,
        continueFrom,
        links: read.links,
        mediaLinks: read.mediaLinks,
      },
    } satisfies Hop;
  }, Effect.scoped);
  const read = Effect.fn("KinWebPages.read")(
    function* (address: string, options?: WebPageReadOptions) {
      if (!URL.canParse(address)) return yield* notRead(PAGE_NOT_HTTPS);
      const resume = parseContinue(options?.continueFrom);
      let url = new URL(address);
      const self = new Set(yield* own);
      for (let count = 0; ; count += 1) {
        url.hash = "";
        if (url.protocol !== "https:") return yield* notRead(PAGE_NOT_HTTPS);
        if (urlRefusal(url) !== undefined) return yield* notRead(PAGE_REFUSED);
        // https on 443 only (the parser drops an explicit 443), and never Kin itself.
        if (url.port !== "") return yield* notRead(PAGE_PORT);
        if (self.has(normalizeHostname(url.hostname))) return yield* notRead(PAGE_SELF);
        const answer = yield* hop(url, count >= REDIRECTS_MAX, resume);
        if (answer._tag === "page") return answer.page;
        url = answer.to;
      }
    },
    (effect) =>
      effect.pipe(
        Effect.timeoutOrElse({
          duration: Duration.seconds(PAGE_SECONDS),
          orElse: () => Effect.fail(notRead(pageTooSlow(PAGE_SECONDS))),
        }),
      ),
  );
  return KinWebPages.of({ read });
});

/** On whichever client is beneath: a fake one in tests. */
export const layerFromClient = Layer.effect(KinWebPages, make);

/** The socket's resolver, a fake one in tests, with the guard's address check on every connection. */
export const layerWithLookup = (resolve: Parameters<typeof layerWithGuardedLookup>[0]) =>
  layerFromClient.pipe(Layer.provide(layerWithGuardedLookup(resolve)));

export const layer = layerWithLookup(NodeDns.lookup);
