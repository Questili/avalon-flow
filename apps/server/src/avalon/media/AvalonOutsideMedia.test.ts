import * as NodeZlib from "node:zlib";
import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  avalonLookupOutsideFavicon,
  avalonLookupOutsideMedia,
  avalonNormalizeOutsideMediaAddress,
  type AvalonOutsideMediaItem,
} from "@t3tools/contracts/avalonOutsideMedia";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Deferred from "effect/Deferred";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import * as References from "effect/References";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as ServerConfig from "../../config.ts";
import {
  AvalonOutsideMedia,
  OUTSIDE_MEDIA_CACHE_DIR,
  OUTSIDE_MEDIA_CSP,
  OUTSIDE_MEDIA_REASONS,
  OUTSIDE_MEDIA_USER_AGENT,
  layerFromClient,
  layerWithLookup,
} from "./AvalonOutsideMedia.ts";
import { extractMessageOutsideMedia } from "./markdownExtract.ts";
import { sniffOutsideMedia } from "./sniff.ts";

const PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const JPEG_BYTES = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const GIF_BYTES = new TextEncoder().encode("GIF89a\x01\x00\x01\x00\x80\x00\x00");
const WEBP_BYTES = new TextEncoder().encode("RIFF\x24\x00\x00\x00WEBPVP8 ");
const ICO_BYTES = Uint8Array.from([0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x10, 0x10, 0x00, 0x00]);
const SVG_BYTES = new TextEncoder().encode(
  '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
);
const MP4_BYTES = (() => {
  const bytes = new Uint8Array(8192);
  bytes.set([0x00, 0x00, 0x00, 0x18], 0);
  bytes.set(new TextEncoder().encode("ftypisom"), 4);
  for (let i = 12; i < bytes.length; i += 1) bytes[i] = i & 0xff;
  return bytes;
})();
const WEBM_BYTES = (() => {
  const bytes = new Uint8Array(64);
  bytes.set([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84], 0);
  bytes.set(new TextEncoder().encode("webm"), 8);
  return bytes;
})();
const MP3_BYTES = (() => {
  const bytes = new Uint8Array(64);
  bytes.set(new TextEncoder().encode("ID3"), 0);
  bytes[3] = 3;
  bytes[4] = 0;
  bytes[6] = 0;
  bytes[7] = 0;
  bytes[8] = 0;
  bytes[9] = 10;
  return bytes;
})();
const WAV_BYTES = new TextEncoder().encode("RIFF\x24\x00\x00\x00WAVEfmt ");
const OGG_OPUS_BYTES = new TextEncoder().encode(
  "OggS\x00\x02\x00\x00\x00\x00\x00\x00\x00\x00OpusHead",
);
const HTML_BYTES = new TextEncoder().encode("<!doctype html><html><body>hi</body></html>");
const PDF_BYTES = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n");

type FakeUpstreamResponse = {
  readonly status?: number;
  readonly headers?: Record<string, string>;
  readonly body?: Uint8Array;
  readonly stream?: Stream.Stream<Uint8Array, never>;
};

const makeFakeClient = (
  handler: (request: HttpClientRequest.HttpClientRequest) => Effect.Effect<FakeUpstreamResponse>,
) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.gen(function* () {
        const result = yield* handler(request);
        const status = result.status ?? 200;
        const headers = new Headers(result.headers ?? {});
        if (result.stream !== undefined) {
          const webStream = Stream.toReadableStream(result.stream);
          return HttpClientResponse.fromWeb(request, new Response(webStream, { status, headers }));
        }
        const body = result.body ?? new Uint8Array();
        return HttpClientResponse.fromWeb(
          request,
          new Response(status === 304 || status === 204 ? null : Buffer.from(body), {
            status,
            headers,
          }),
        );
      }),
    ),
  );

const readResponse = Effect.fn("AvalonOutsideMediaTest.readResponse")(function* (
  response: HttpServerResponse.HttpServerResponse,
) {
  const web = HttpServerResponse.toWeb(response);
  const bytes = new Uint8Array(yield* Effect.promise(() => web.arrayBuffer()));
  return {
    status: web.status,
    headers: Object.fromEntries(web.headers.entries()),
    bytes,
    text: new TextDecoder().decode(bytes),
  };
});

describe("sniffOutsideMedia", () => {
  it("sniffs pictures, video, and audio strictly from magic bytes", () => {
    assert.deepStrictEqual(sniffOutsideMedia(PNG_BYTES), {
      category: "image",
      mimeType: "image/png",
      ext: "png",
    });
    assert.deepStrictEqual(sniffOutsideMedia(JPEG_BYTES), {
      category: "image",
      mimeType: "image/jpeg",
      ext: "jpg",
    });
    assert.deepStrictEqual(sniffOutsideMedia(GIF_BYTES), {
      category: "image",
      mimeType: "image/gif",
      ext: "gif",
    });
    assert.deepStrictEqual(sniffOutsideMedia(WEBP_BYTES), {
      category: "image",
      mimeType: "image/webp",
      ext: "webp",
    });
    assert.deepStrictEqual(sniffOutsideMedia(ICO_BYTES), {
      category: "image",
      mimeType: "image/x-icon",
      ext: "ico",
    });
    assert.deepStrictEqual(sniffOutsideMedia(SVG_BYTES), {
      category: "image",
      mimeType: "image/svg+xml",
      ext: "svg",
    });
    assert.deepStrictEqual(sniffOutsideMedia(MP4_BYTES), {
      category: "video",
      mimeType: "video/mp4",
      ext: "mp4",
    });
    assert.deepStrictEqual(sniffOutsideMedia(WEBM_BYTES), {
      category: "video",
      mimeType: "video/webm",
      ext: "webm",
    });
    assert.deepStrictEqual(sniffOutsideMedia(MP3_BYTES), {
      category: "audio",
      mimeType: "audio/mpeg",
      ext: "mp3",
    });
    assert.deepStrictEqual(sniffOutsideMedia(WAV_BYTES), {
      category: "audio",
      mimeType: "audio/wav",
      ext: "wav",
    });
    assert.deepStrictEqual(sniffOutsideMedia(OGG_OPUS_BYTES), {
      category: "audio",
      mimeType: "audio/ogg",
      ext: "ogg",
    });
  });

  it("refuses HTML, scripts, PDF, plain text, XML entities, and empty bytes", () => {
    assert.isNull(sniffOutsideMedia(new Uint8Array()));
    assert.isNull(sniffOutsideMedia(HTML_BYTES));
    assert.isNull(sniffOutsideMedia(PDF_BYTES));
    assert.isNull(
      sniffOutsideMedia(new TextEncoder().encode("BM this is just plain text, not BMP")),
    );
    assert.isNull(sniffOutsideMedia(new TextEncoder().encode("<script>alert(1)</script>")));
    assert.isNull(
      sniffOutsideMedia(
        new TextEncoder().encode('<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg/>'),
      ),
    );
  });
});

describe("extractMessageOutsideMedia and contract lookup helpers", () => {
  it("extracts markdown/HTML media and public link hosts while ignoring code blocks", () => {
    const body = [
      "See ![chart](https://cdn.example/chart.png#frag) and ![clip](https://media.example/demo.mp4).",
      '<video src="//media.example/alt.webm" poster="https://cdn.example/poster.jpg?w=1&amp;h=2"></video>',
      "Read [Docs](https://docs.example.org/guide) and https://news.example.net/item.",
      "```md",
      "![ignored](https://code-block.example/ignored.png)",
      "```",
      "Inline `![ignored](https://inline-code.example/ignored.png)` stays ignored.",
    ].join("\n");
    const extracted = extractMessageOutsideMedia(body);
    assert.deepStrictEqual(extracted.mediaAddresses, [
      "https://cdn.example/chart.png",
      "https://media.example/demo.mp4",
      "https://media.example/alt.webm",
      "https://cdn.example/poster.jpg?w=1&h=2",
    ]);
    assert.deepStrictEqual(
      extracted.linkHosts.map((entry) => ({
        host: entry.host,
        faviconUrl: entry.faviconUrl,
      })),
      [
        { host: "docs.example.org", faviconUrl: "https://docs.example.org/favicon.ico" },
        { host: "news.example.net", faviconUrl: "https://news.example.net/favicon.ico" },
      ],
    );
  });

  it("reads a quoted `>` inside a tag, skips `data-src`, and takes a link to a media file", () => {
    const extracted = extractMessageOutsideMedia(
      [
        '<img alt="a > b" src="https://cdn.example/after-angle.png">',
        '<img data-src="https://lazy.example/not-a-picture" src="https://cdn.example/this.png">',
        "[the clip](https://media.example/linked.mp4)",
      ].join("\n"),
    );
    assert.deepStrictEqual(extracted.mediaAddresses.toSorted(), [
      "https://cdn.example/after-angle.png",
      "https://cdn.example/this.png",
      "https://media.example/linked.mp4",
    ]);
  });

  it("finds a picture between two stray backticks", () => {
    const { mediaAddresses } = extractMessageOutsideMedia(
      "Use a ` here.\n\n![chart](https://cdn.example/between.png)\n\nAnd a ` there.",
    );
    assert.deepStrictEqual(mediaAddresses, ["https://cdn.example/between.png"]);
  });

  it("looks up media and favicons cleanly through contract helpers", () => {
    assert.strictEqual(
      avalonNormalizeOutsideMediaAddress("  //CDN.Example/a.png#top "),
      "https://cdn.example/a.png",
    );
    const items: ReadonlyArray<AvalonOutsideMediaItem> = [
      {
        address: "https://cdn.example/pic.png",
        url: "/api/avalon/outside-media/tok-1/media",
        load: "auto",
        kind: "media",
      },
      {
        address: "https://docs.example.org/favicon.ico",
        url: "/api/avalon/outside-media/tok-2/favicon",
        load: "auto",
        kind: "favicon",
        host: "docs.example.org",
      },
    ];
    assert.strictEqual(
      avalonLookupOutsideMedia(items, "https://CDN.EXAMPLE/pic.png#section")?.url,
      "/api/avalon/outside-media/tok-1/media",
    );
    assert.strictEqual(
      avalonLookupOutsideFavicon(items, "DOCS.EXAMPLE.ORG.")?.url,
      "/api/avalon/outside-media/tok-2/favicon",
    );
  });
});

describe("AvalonOutsideMedia service", () => {
  const withMedia = <A, E>(
    handler: (request: HttpClientRequest.HttpClientRequest) => Effect.Effect<FakeUpstreamResponse>,
    body: Effect.Effect<
      A,
      E,
      AvalonOutsideMedia | ServerConfig.ServerConfig | FileSystem.FileSystem | Path.Path
    >,
  ) =>
    body.pipe(
      Effect.provide(
        layerFromClient.pipe(
          Layer.provide(makeFakeClient(handler)),
          Layer.provideMerge(
            ServerConfig.layerTest(process.cwd(), { prefix: "avalon-outside-media-" }),
          ),
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    );

  it.effect(
    "refuses private, loopback, link-local, metadata, non-https, and redirect-to-private URLs",
    () => {
      const requested: Array<string> = [];
      return withMedia(
        (request) => {
          requested.push(request.url);
          if (request.url === "https://cdn.example/redirect-meta") {
            return Effect.succeed({
              status: 302,
              headers: { location: "https://169.254.169.254/latest/meta-data/iam" },
            });
          }
          if (request.url === "https://cdn.example/redirect-loopback") {
            return Effect.succeed({
              status: 301,
              headers: { location: "https://127.0.0.1/secret.png" },
            });
          }
          if (request.url === "https://cdn.example/redirect-http") {
            return Effect.succeed({
              status: 302,
              headers: { location: "http://cdn.example/plain.png" },
            });
          }
          return Effect.succeed({ status: 200, body: PNG_BYTES });
        },
        Effect.gen(function* () {
          const media = yield* AvalonOutsideMedia;
          for (const bad of [
            "http://cdn.example/plain.png",
            "https://127.0.0.1/a.png",
            "https://[::1]/a.png",
            "https://localhost/a.png",
            "https://10.0.0.5/a.png",
            "https://172.16.0.1/a.png",
            "https://192.168.1.2/a.png",
            "https://169.254.169.254/latest/meta-data",
            "https://box.local/a.png",
            "https://host.internal/a.png",
            "https://node.ts.net/a.png",
            "https://cdn.example:8443/a.png",
            "https://user:pass@cdn.example/a.png",
          ]) {
            const res = yield* readResponse(yield* media.serve({ url: bad, method: "GET" }));
            assert.strictEqual(res.status, 403, bad);
            assert.strictEqual(res.text, OUTSIDE_MEDIA_REASONS.refusedUrl);
          }
          assert.deepStrictEqual(requested, []);

          for (const redir of [
            "https://cdn.example/redirect-meta",
            "https://cdn.example/redirect-loopback",
            "https://cdn.example/redirect-http",
          ]) {
            // A site's own redirect to a refused place reads as any failed load.
            const res = yield* readResponse(yield* media.serve({ url: redir, method: "GET" }));
            assert.strictEqual(res.status, 502, redir);
            assert.strictEqual(res.text, OUTSIDE_MEDIA_REASONS.unreachable);
          }
          assert.deepStrictEqual(requested, [
            "https://cdn.example/redirect-meta",
            "https://cdn.example/redirect-loopback",
            "https://cdn.example/redirect-http",
          ]);
        }),
      );
    },
  );

  it.effect(
    "a name that resolves to a private address is never fetched, and reads as any failed load",
    () =>
      Effect.gen(function* () {
        const media = yield* AvalonOutsideMedia;
        const res = yield* readResponse(
          yield* media.serve({ url: "https://rebind.example/pic.png", method: "GET" }),
        );
        // The same status and words as a site that is down: this route maps no private network.
        assert.strictEqual(res.status, 502);
        assert.strictEqual(res.text, OUTSIDE_MEDIA_REASONS.unreachable);
      }).pipe(
        Effect.provide(
          layerWithLookup((_host, _options, cb) =>
            cb(null, [{ address: "169.254.169.254", family: 4 }]),
          ).pipe(
            Layer.provideMerge(
              ServerConfig.layerTest(process.cwd(), { prefix: "avalon-outside-dns-" }),
            ),
            Layer.provideMerge(NodeServices.layer),
          ),
        ),
      ),
  );

  it.effect(
    "answers an outside 403, 404 or 500 as our own could-not-load, never as a refusal or expiry",
    () =>
      withMedia(
        (request) =>
          Effect.succeed({
            status: request.url.endsWith("/forbidden.png")
              ? 403
              : request.url.endsWith("/missing.png")
                ? 404
                : 500,
          }),
        Effect.gen(function* () {
          const media = yield* AvalonOutsideMedia;
          for (const url of [
            "https://cdn.example/forbidden.png",
            "https://cdn.example/missing.png",
            "https://cdn.example/broken.png",
          ]) {
            for (const method of ["GET", "HEAD"] as const) {
              const res = yield* readResponse(yield* media.serve({ url, method }));
              assert.strictEqual(res.status, 502, `${method} ${url}`);
            }
            const ranged = yield* readResponse(
              yield* media.serve({ url, method: "GET", rangeHeader: "bytes=4096-5119" }),
            );
            assert.strictEqual(ranged.status, 502, `range ${url}`);
          }
        }),
      ),
  );

  it.effect(
    "sniffs bytes instead of remote Content-Type, refuses non-media, locks down SVG headers, and caches on disk",
    () => {
      const seenHeaders: Array<Record<string, string>> = [];
      const counts = new Map<string, number>();
      return withMedia(
        (request) => {
          counts.set(request.url, (counts.get(request.url) ?? 0) + 1);
          seenHeaders.push({ ...request.headers });
          if (request.url === "https://cdn.example/disguised-png") {
            return Effect.succeed({
              status: 200,
              headers: { "content-type": "text/html" },
              body: PNG_BYTES,
            });
          }
          if (request.url === "https://cdn.example/fake-image.png") {
            return Effect.succeed({
              status: 200,
              headers: { "content-type": "image/png" },
              body: HTML_BYTES,
            });
          }
          if (request.url === "https://cdn.example/logo.svg") {
            return Effect.succeed({
              status: 200,
              headers: { "content-type": "text/plain" },
              body: SVG_BYTES,
            });
          }
          if (request.url === "https://cdn.example/video-as-favicon") {
            return Effect.succeed({
              status: 200,
              headers: { "content-type": "image/x-icon" },
              body: MP4_BYTES,
            });
          }
          return Effect.succeed({ status: 404 });
        },
        Effect.gen(function* () {
          const media = yield* AvalonOutsideMedia;
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const config = yield* ServerConfig.ServerConfig;

          // Remote says text/html, bytes are PNG -> served as image/png, cached on disk.
          const first = yield* readResponse(
            yield* media.serve({ url: "https://cdn.example/disguised-png", method: "GET" }),
          );
          assert.strictEqual(first.status, 200);
          assert.strictEqual(first.headers["content-type"], "image/png");
          assert.strictEqual(first.headers["x-content-type-options"], "nosniff");
          assert.strictEqual(first.headers["content-security-policy"], OUTSIDE_MEDIA_CSP);
          assert.strictEqual(first.headers["content-disposition"], 'inline; filename="media.png"');
          assert.strictEqual(first.headers["referrer-policy"], "no-referrer");
          assert.deepStrictEqual(first.bytes, PNG_BYTES);
          assert.strictEqual(counts.get("https://cdn.example/disguised-png"), 1);

          // Verify fixed plain user agent and no cookies/referrer/trace headers sent upstream.
          assert.strictEqual(seenHeaders[0]!["user-agent"], OUTSIDE_MEDIA_USER_AGENT);
          assert.isUndefined(seenHeaders[0]!["cookie"]);
          assert.isUndefined(seenHeaders[0]!["authorization"]);
          assert.isUndefined(seenHeaders[0]!["referer"]);
          assert.isUndefined(seenHeaders[0]!["traceparent"]);

          // Second request hits disk cache -> ZERO second outside request!
          const second = yield* readResponse(
            yield* media.serve({ url: "https://cdn.example/disguised-png", method: "GET" }),
          );
          assert.strictEqual(second.status, 200);
          assert.strictEqual(second.headers["content-type"], "image/png");
          assert.deepStrictEqual(second.bytes, PNG_BYTES);
          assert.strictEqual(counts.get("https://cdn.example/disguised-png"), 1);

          // Cache files live under stateDir/outside-media-cache.
          const entries = yield* fs.readDirectory(
            path.join(config.stateDir, OUTSIDE_MEDIA_CACHE_DIR),
          );
          assert.isTrue(entries.some((name) => name.endsWith(".bin")));
          assert.isTrue(entries.some((name) => name.endsWith(".json")));

          // Remote says image/png, bytes are HTML -> refused 415 with plain reason.
          const bad = yield* readResponse(
            yield* media.serve({ url: "https://cdn.example/fake-image.png", method: "GET" }),
          );
          assert.strictEqual(bad.status, 415);
          assert.strictEqual(bad.text, OUTSIDE_MEDIA_REASONS.notMedia);

          // SVG served with locked-down CSP (`default-src 'none'; sandbox`), nosniff, safe inline name.
          const svg = yield* readResponse(
            yield* media.serve({ url: "https://cdn.example/logo.svg", method: "GET" }),
          );
          assert.strictEqual(svg.status, 200);
          assert.strictEqual(svg.headers["content-type"], "image/svg+xml");
          assert.strictEqual(svg.headers["content-security-policy"], OUTSIDE_MEDIA_CSP);
          assert.strictEqual(svg.headers["x-content-type-options"], "nosniff");
          assert.strictEqual(svg.headers["content-disposition"], 'inline; filename="media.svg"');

          // Favicon mode refuses video/audio bytes.
          const badFavicon = yield* readResponse(
            yield* media.serve({
              url: "https://cdn.example/video-as-favicon",
              method: "GET",
              onlyImage: true,
            }),
          );
          assert.strictEqual(badFavicon.status, 415);
          assert.strictEqual(badFavicon.text, OUTSIDE_MEDIA_REASONS.notImage);
        }),
      );
    },
  );

  it.effect(
    "streams video and audio incrementally with HTTP Range seeking and caches complete streams",
    () => {
      let fetches = 0;
      const rangeHeadersSeen: Array<string | undefined> = [];
      return Effect.gen(function* () {
        const releaseTail = yield* Deferred.make<void>();
        return yield* withMedia(
          (request) => {
            fetches += 1;
            rangeHeadersSeen.push(request.headers["range"]);
            if (request.url === "https://media.example/stream.mp4") {
              const range = request.headers["range"];
              if (range !== undefined) {
                const m = /^bytes=(\d+)-(\d*)$/.exec(range);
                const start = Number(m?.[1] ?? 0);
                const end = m?.[2]
                  ? Math.min(Number(m[2]), MP4_BYTES.length - 1)
                  : MP4_BYTES.length - 1;
                const slice = MP4_BYTES.subarray(start, end + 1);
                return Effect.succeed({
                  status: 206,
                  headers: {
                    "content-type": "application/octet-stream",
                    "content-range": `bytes ${start}-${end}/${MP4_BYTES.length}`,
                    "content-length": String(slice.length),
                  },
                  body: slice,
                });
              }
              // Stream two chunks: first 5000 bytes immediately, second after `releaseTail` completes.
              const firstChunk = MP4_BYTES.subarray(0, 5000);
              const secondChunk = MP4_BYTES.subarray(5000);
              return Effect.succeed({
                status: 200,
                headers: {
                  "content-type": "application/octet-stream",
                  "content-length": String(MP4_BYTES.length),
                },
                stream: Stream.concat(
                  Stream.make(firstChunk),
                  Stream.fromEffect(Deferred.await(releaseTail).pipe(Effect.as(secondChunk))),
                ),
              });
            }
            if (request.url === "https://media.example/voice.mp3") {
              return Effect.succeed({
                status: 200,
                headers: { "content-type": "application/octet-stream" },
                body: MP3_BYTES,
              });
            }
            return Effect.succeed({ status: 404 });
          },
          Effect.gen(function* () {
            const media = yield* AvalonOutsideMedia;

            // 1. iOS/Safari probe `Range: bytes=0-1` sniffs 4 KiB prefix and returns exact 2 bytes.
            const probe = yield* readResponse(
              yield* media.serve({
                url: "https://media.example/stream.mp4",
                method: "GET",
                rangeHeader: "bytes=0-1",
              }),
            );
            assert.strictEqual(probe.status, 206);
            assert.strictEqual(probe.headers["content-type"], "video/mp4");
            assert.strictEqual(probe.headers["content-range"], `bytes 0-1/${MP4_BYTES.length}`);
            assert.strictEqual(probe.headers["accept-ranges"], "bytes");
            assert.deepStrictEqual(probe.bytes, MP4_BYTES.subarray(0, 2));

            // 2. Mid-file seek `Range: bytes=4096-4111` streams directly using remembered sniffed type.
            const seek = yield* readResponse(
              yield* media.serve({
                url: "https://media.example/stream.mp4",
                method: "GET",
                rangeHeader: "bytes=4096-4111",
              }),
            );
            assert.strictEqual(seek.status, 206);
            assert.strictEqual(seek.headers["content-type"], "video/mp4");
            assert.strictEqual(
              seek.headers["content-range"],
              `bytes 4096-4111/${MP4_BYTES.length}`,
            );
            assert.deepStrictEqual(seek.bytes, MP4_BYTES.subarray(4096, 4112));

            // 3. Full GET streams first chunk BEFORE tail is even released (proves non-buffering!).
            const streamingResp = yield* media.serve({
              url: "https://media.example/stream.mp4",
              method: "GET",
            });
            const web = HttpServerResponse.toWeb(streamingResp);
            assert.strictEqual(web.status, 200);
            assert.strictEqual(web.headers.get("content-type"), "video/mp4");
            const reader = web.body!.getReader();
            const firstRead = yield* Effect.promise(() => reader.read());
            assert.isFalse(firstRead.done);
            assert.isAbove(firstRead.value!.byteLength, 0);
            // Tail has NOT been released yet, proving bytes streamed through immediately!
            yield* Deferred.succeed(releaseTail, undefined);
            const chunks: Array<Uint8Array> = [firstRead.value!];
            for (let step = 0; step < 16; step += 1) {
              const next = yield* Effect.promise(() => reader.read());
              if (next.done) break;
              chunks.push(next.value);
            }
            const combined = Buffer.concat(chunks);
            assert.deepStrictEqual(new Uint8Array(combined), MP4_BYTES);

            // 4. Subsequent Range seek hits disk cache with ZERO additional upstream fetch!
            const fetchesBeforeCacheHit = fetches;
            const cachedRange = yield* readResponse(
              yield* media.serve({
                url: "https://media.example/stream.mp4",
                method: "GET",
                rangeHeader: "bytes=100-199",
              }),
            );
            assert.strictEqual(cachedRange.status, 206);
            assert.strictEqual(
              cachedRange.headers["content-range"],
              `bytes 100-199/${MP4_BYTES.length}`,
            );
            assert.deepStrictEqual(cachedRange.bytes, MP4_BYTES.subarray(100, 200));
            assert.strictEqual(fetches, fetchesBeforeCacheHit);

            // Unsatisfiable range returns 416.
            const badRange = yield* readResponse(
              yield* media.serve({
                url: "https://media.example/stream.mp4",
                method: "GET",
                rangeHeader: `bytes=${MP4_BYTES.length + 10}-`,
              }),
            );
            assert.strictEqual(badRange.status, 416);
            assert.strictEqual(badRange.headers["content-range"], `bytes */${MP4_BYTES.length}`);

            // 5. Audio (`audio/mpeg`) works through the same service.
            const audio = yield* readResponse(
              yield* media.serve({ url: "https://media.example/voice.mp3", method: "GET" }),
            );
            assert.strictEqual(audio.status, 200);
            assert.strictEqual(audio.headers["content-type"], "audio/mpeg");
            assert.strictEqual(
              audio.headers["content-disposition"],
              'inline; filename="media.mp3"',
            );
            assert.deepStrictEqual(audio.bytes, MP3_BYTES);
          }),
        );
      });
    },
  );
  it.effect("decodes one content encoding, and answers a stacked one as a failed load", () =>
    withMedia(
      (request) =>
        Effect.succeed(
          request.url.endsWith("/stacked.png")
            ? {
                headers: { "content-encoding": "gzip, gzip" },
                body: NodeZlib.gzipSync(NodeZlib.gzipSync(PNG_BYTES)),
              }
            : { headers: { "content-encoding": "gzip" }, body: NodeZlib.gzipSync(PNG_BYTES) },
        ),
      Effect.gen(function* () {
        const media = yield* AvalonOutsideMedia;
        const once = yield* readResponse(
          yield* media.serve({ url: "https://cdn.example/once.png", method: "GET" }),
        );
        assert.strictEqual(once.status, 200);
        assert.deepStrictEqual(once.bytes, PNG_BYTES);
        const stacked = yield* readResponse(
          yield* media.serve({ url: "https://cdn.example/stacked.png", method: "GET" }),
        );
        assert.strictEqual(stacked.status, 502);
        assert.strictEqual(stacked.text, OUTSIDE_MEDIA_REASONS.unreachable);
      }),
    ),
  );

  it.effect(
    "a seek gets the span it asked for under our own Content-Range, whatever the site sends",
    () =>
      withMedia(
        (request) => {
          const range = request.headers["range"];
          if (range === `bytes=0-4095`)
            return Effect.succeed({
              status: 206,
              headers: { "content-range": `bytes 0-4095/${MP4_BYTES.length}` },
              body: MP4_BYTES.subarray(0, 4096),
            });
          // Says one span, sends everything after it.
          if (request.url.endsWith("/overlong.mp4"))
            return Effect.succeed({
              status: 206,
              headers: { "content-range": `bytes 4096-5119/${MP4_BYTES.length}` },
              body: MP4_BYTES.subarray(4096),
            });
          if (request.url.endsWith("/garbled.mp4"))
            return Effect.succeed({
              status: 206,
              headers: { "content-range": `bytes 4096-5119/${MP4_BYTES.length}, <b>` },
              body: MP4_BYTES.subarray(4096, 5120),
            });
          // Ignores the range and compresses the whole file.
          return Effect.succeed({
            headers: { "content-encoding": "gzip" },
            body: NodeZlib.gzipSync(MP4_BYTES),
          });
        },
        Effect.gen(function* () {
          const media = yield* AvalonOutsideMedia;
          const seek = (url: string) =>
            media
              .serve({ url, method: "GET", rangeHeader: "bytes=4096-5119" })
              .pipe(Effect.flatMap(readResponse));
          const overlong = yield* seek("https://media.example/overlong.mp4");
          assert.strictEqual(overlong.status, 206);
          assert.strictEqual(
            overlong.headers["content-range"],
            `bytes 4096-5119/${MP4_BYTES.length}`,
          );
          assert.strictEqual(overlong.headers["content-length"], "1024");
          assert.deepStrictEqual(overlong.bytes, MP4_BYTES.subarray(4096, 5120));
          const garbled = yield* seek("https://media.example/garbled.mp4");
          assert.strictEqual(garbled.status, 502);
          const whole = yield* seek("https://media.example/ignores-range.mp4");
          assert.strictEqual(whole.status, 200);
          assert.isUndefined(whole.headers["content-encoding"]);
          assert.deepStrictEqual(whole.bytes, MP4_BYTES);
        }),
      ),
  );

  it.effect(
    "a 2-byte probe of a file whose size is unknown gets the whole file, not two bytes",
    () =>
      withMedia(
        () =>
          Effect.succeed({
            headers: { "content-encoding": "gzip" },
            body: NodeZlib.gzipSync(MP4_BYTES),
          }),
        Effect.gen(function* () {
          const media = yield* AvalonOutsideMedia;
          const probe = yield* readResponse(
            yield* media.serve({
              url: "https://media.example/no-size.mp4",
              method: "GET",
              rangeHeader: "bytes=0-1",
            }),
          );
          assert.strictEqual(probe.status, 200);
          assert.deepStrictEqual(probe.bytes, MP4_BYTES);
        }),
      ),
  );

  /** Completes `signal` when the service logs `line`: how a test sees a request waiting. */
  const onLog = (line: string, signal: Deferred.Deferred<void>) =>
    Layer.mergeAll(
      Logger.layer(
        [
          Logger.make((entry) => {
            if (Array.isArray(entry.message) && entry.message.includes(line))
              Deferred.doneUnsafe(signal, Exit.void);
          }),
        ],
        { mergeWithExisting: false },
      ),
      Layer.succeed(References.MinimumLogLevel, "Debug"),
    );

  it.effect(
    "a second reader of an address being fetched waits for that fetch, not a second",
    () => {
      let calls = 0;
      return Effect.gen(function* () {
        const gate = yield* Deferred.make<void>();
        const waiting = yield* Deferred.make<void>();
        return yield* withMedia(
          () => {
            calls += 1;
            return Deferred.await(gate).pipe(Effect.as({ body: PNG_BYTES }));
          },
          Effect.gen(function* () {
            const media = yield* AvalonOutsideMedia;
            const read = (viewer: string) =>
              media
                .serve({ url: "https://cdn.example/shared.png", method: "GET", viewer })
                .pipe(Effect.flatMap(readResponse));
            const first = yield* Effect.forkChild(read("viewer-a"));
            const second = yield* Effect.forkChild(read("viewer-b"));
            yield* Deferred.await(waiting);
            yield* Deferred.succeed(gate, undefined);
            const [a, b] = [yield* Fiber.join(first), yield* Fiber.join(second)];
            assert.deepStrictEqual(a.bytes, PNG_BYTES);
            assert.deepStrictEqual(b.bytes, PNG_BYTES);
            assert.strictEqual(calls, 1);
          }).pipe(
            Effect.provide(
              onLog("Outside media waits for the same address's fill in progress.", waiting),
            ),
          ),
        );
      });
    },
  );

  it.effect(
    "one viewer's many pictures load a few at a time, the rest queued, none refused",
    () => {
      let inFlight = 0;
      let most = 0;
      return Effect.gen(function* () {
        const gate = yield* Deferred.make<void>();
        const queued = yield* Deferred.make<void>();
        return yield* withMedia(
          () => {
            inFlight += 1;
            most = Math.max(most, inFlight);
            return Deferred.await(gate).pipe(
              Effect.as({ body: PNG_BYTES }),
              Effect.ensuring(Effect.sync(() => (inFlight -= 1))),
            );
          },
          Effect.gen(function* () {
            const media = yield* AvalonOutsideMedia;
            const fibers = yield* Effect.forEach(
              Array.from({ length: 9 }, (_, index) => `https://cdn.example/many-${index}.png`),
              (url) =>
                Effect.forkChild(
                  media
                    .serve({ url, method: "GET", viewer: "one-viewer" })
                    .pipe(Effect.flatMap(readResponse)),
                ),
            );
            yield* Deferred.await(queued);
            yield* Deferred.succeed(gate, undefined);
            const answers = yield* Effect.forEach(fibers, Fiber.join);
            assert.deepStrictEqual(
              answers.map((answer) => answer.status),
              Array.from({ length: 9 }, () => 200),
            );
            assert.isAtMost(most, 6);
          }).pipe(
            Effect.provide(onLog("Outside media waits its turn in this viewer's queue.", queued)),
          ),
        );
      });
    },
  );

  it.effect("one company's cached bytes are never another's: each fills its own", () => {
    let calls = 0;
    return withMedia(
      () => {
        calls += 1;
        return Effect.succeed({ body: PNG_BYTES });
      },
      Effect.gen(function* () {
        const media = yield* AvalonOutsideMedia;
        for (const cacheScope of ["org-ambermill", "org-ambermill", "org-corran"])
          yield* media
            .serve({ url: "https://cdn.example/varies.png", method: "GET", cacheScope })
            .pipe(Effect.flatMap(readResponse));
        assert.strictEqual(calls, 2);
      }),
    );
  });

  it.effect(
    "the cache stays within its disk budget, and a fill a crash left behind is swept at start",
    () => {
      let calls = 0;
      return Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = path.join(config.stateDir, OUTSIDE_MEDIA_CACHE_DIR);
        const left = path.join(dir, "abandoned.bin.0123.tmp");
        yield* fs.makeDirectory(dir, { recursive: true });
        yield* fs.writeFile(left, PNG_BYTES);
        yield* Effect.gen(function* () {
          const media = yield* AvalonOutsideMedia;
          assert.isFalse(yield* fs.exists(left));
          // A budget of nothing keeps nothing: each read fetches again, and nothing piles up.
          for (let read = 0; read < 2; read += 1)
            yield* media
              .serve({ url: "https://cdn.example/budget.png", method: "GET" })
              .pipe(Effect.flatMap(readResponse));
          assert.strictEqual(calls, 2);
          assert.deepStrictEqual(
            (yield* fs.readDirectory(dir)).filter((name) => name.endsWith(".bin")),
            [],
          );
        }).pipe(
          Effect.provide(
            layerFromClient.pipe(
              Layer.provide(
                makeFakeClient(() => {
                  calls += 1;
                  return Effect.succeed({ body: PNG_BYTES });
                }),
              ),
              Layer.provide(
                ConfigProvider.layer(
                  ConfigProvider.fromUnknown({ T3CODE_AVALON_OUTSIDE_MEDIA_CACHE_MB: 0 }),
                ),
              ),
            ),
          ),
        );
      }).pipe(
        Effect.provide(
          ServerConfig.layerTest(process.cwd(), { prefix: "avalon-outside-budget-" }).pipe(
            Layer.provideMerge(NodeServices.layer),
          ),
        ),
      );
    },
  );
  /** A picture's bytes of any length: PNG's header, then filler. */
  const pngOf = (length: number) => {
    const bytes = new Uint8Array(length);
    bytes.set(PNG_BYTES, 0);
    for (let i = PNG_BYTES.length; i < length; i += 1) bytes[i] = i & 0xff;
    return bytes;
  };

  const withBudget = <A, E>(
    megabytes: number,
    handler: (request: HttpClientRequest.HttpClientRequest) => Effect.Effect<FakeUpstreamResponse>,
    body: Effect.Effect<
      A,
      E,
      AvalonOutsideMedia | ServerConfig.ServerConfig | FileSystem.FileSystem | Path.Path
    >,
  ) =>
    body.pipe(
      Effect.provide(
        layerFromClient.pipe(
          Layer.provide(makeFakeClient(handler)),
          Layer.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({ T3CODE_AVALON_OUTSIDE_MEDIA_CACHE_MB: megabytes }),
            ),
          ),
          Layer.provideMerge(
            ServerConfig.layerTest(process.cwd(), { prefix: "avalon-outside-media-" }),
          ),
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    );

  it.effect("an eviction while running never touches a fill in progress", () => {
    const big = pngOf(16_384);
    return Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      return yield* withBudget(
        0,
        (request) =>
          Effect.succeed(
            request.url.endsWith("/filling.png")
              ? {
                  headers: { "content-length": String(big.length) },
                  stream: Stream.concat(
                    Stream.make(big.subarray(0, 8192)),
                    Stream.fromEffect(Deferred.await(gate).pipe(Effect.as(big.subarray(8192)))),
                  ),
                }
              : { body: PNG_BYTES },
          ),
        Effect.gen(function* () {
          const media = yield* AvalonOutsideMedia;
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const config = yield* ServerConfig.ServerConfig;
          const dir = path.join(config.stateDir, OUTSIDE_MEDIA_CACHE_DIR);
          const temporary = Effect.map(fs.readDirectory(dir), (names) =>
            names.filter((name) => name.endsWith(".tmp")),
          );
          const filling = yield* media.serve({
            url: "https://cdn.example/filling.png",
            method: "GET",
          });
          const reading = yield* Effect.forkChild(readResponse(filling));
          const before = yield* temporary;
          assert.isAbove(before.length, 0);
          // Another picture commits while that fill runs: over a budget of nothing, it evicts.
          yield* media
            .serve({ url: "https://cdn.example/small.png", method: "GET" })
            .pipe(Effect.flatMap(readResponse));
          assert.deepStrictEqual(yield* temporary, before);
          yield* Deferred.succeed(gate, undefined);
          const read = yield* Fiber.join(reading);
          assert.strictEqual(read.status, 200);
          assert.deepStrictEqual(read.bytes, big);
        }),
      );
    });
  });

  it.effect("a viewer's full queue never holds up another viewer of the same address", () => {
    return Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const queued = yield* Deferred.make<void>();
      return yield* withMedia(
        (request) =>
          request.url.includes("/slow-")
            ? Deferred.await(gate).pipe(Effect.as({ body: PNG_BYTES }))
            : Effect.succeed({ body: PNG_BYTES }),
        Effect.gen(function* () {
          const media = yield* AvalonOutsideMedia;
          const read = (url: string, viewer: string) =>
            media.serve({ url, method: "GET", viewer }).pipe(Effect.flatMap(readResponse));
          const busy = yield* Effect.forEach(
            Array.from({ length: 6 }, (_, index) => `https://cdn.example/slow-${index}.png`),
            (url) => Effect.forkChild(read(url, "viewer-a")),
          );
          const waiting = yield* Effect.forkChild(
            read("https://cdn.example/shared.png", "viewer-a"),
          );
          yield* Deferred.await(queued);
          const other = yield* read("https://cdn.example/shared.png", "viewer-b");
          assert.strictEqual(other.status, 200);
          yield* Deferred.succeed(gate, undefined);
          yield* Effect.forEach([...busy, waiting], Fiber.join);
        }).pipe(
          Effect.provide(onLog("Outside media waits its turn in this viewer's queue.", queued)),
        ),
      );
    });
  });

  it.effect("a small range from the start fills nothing, so nobody waits on it", () => {
    let calls = 0;
    return Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const fetching = yield* Deferred.make<void>();
      return yield* withMedia(
        () => {
          calls += 1;
          Deferred.doneUnsafe(fetching, Exit.void);
          return calls === 1
            ? Deferred.await(gate).pipe(Effect.as({ body: PNG_BYTES }))
            : Effect.succeed({ body: PNG_BYTES });
        },
        Effect.gen(function* () {
          const media = yield* AvalonOutsideMedia;
          const url = "https://cdn.example/probe.png";
          const probe = yield* Effect.forkChild(
            media
              .serve({ url, method: "GET", rangeHeader: "bytes=0-1", viewer: "viewer-a" })
              .pipe(Effect.flatMap(readResponse)),
          );
          yield* Deferred.await(fetching);
          const whole = yield* media
            .serve({ url, method: "GET", viewer: "viewer-b" })
            .pipe(Effect.flatMap(readResponse));
          assert.deepStrictEqual(whole.bytes, PNG_BYTES);
          yield* Deferred.succeed(gate, undefined);
          yield* Fiber.join(probe);
        }),
      );
    });
  });

  it.effect(
    "a fill whose viewer leaves wakes those waiting on it, who fetch for themselves",
    () => {
      let calls = 0;
      return Effect.gen(function* () {
        const never = yield* Deferred.make<void>();
        const fetching = yield* Deferred.make<void>();
        const waiting = yield* Deferred.make<void>();
        return yield* withMedia(
          () => {
            calls += 1;
            Deferred.doneUnsafe(fetching, Exit.void);
            return calls === 1
              ? Deferred.await(never).pipe(Effect.as({ body: PNG_BYTES }))
              : Effect.succeed({ body: PNG_BYTES });
          },
          Effect.gen(function* () {
            const media = yield* AvalonOutsideMedia;
            const read = (viewer: string) =>
              media
                .serve({ url: "https://cdn.example/left.png", method: "GET", viewer })
                .pipe(Effect.flatMap(readResponse));
            const leaving = yield* Effect.forkChild(read("viewer-a"));
            yield* Deferred.await(fetching);
            const staying = yield* Effect.forkChild(read("viewer-b"));
            yield* Deferred.await(waiting);
            yield* Fiber.interrupt(leaving);
            const answer = yield* Fiber.join(staying);
            assert.strictEqual(answer.status, 200);
            assert.strictEqual(calls, 2);
          }).pipe(
            Effect.provide(
              onLog("Outside media waits for the same address's fill in progress.", waiting),
            ),
          ),
        );
      });
    },
  );

  it.effect("every turn an interrupted request held comes back to its viewer", () => {
    return Effect.gen(function* () {
      const never = yield* Deferred.make<void>();
      const queued = yield* Deferred.make<void>();
      const allIn = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let fresh = 0;
      return yield* withMedia(
        (request) => {
          if (request.url.includes("/hung-")) return Deferred.await(never).pipe(Effect.as({}));
          fresh += 1;
          if (fresh === 6) Deferred.doneUnsafe(allIn, Exit.void);
          return Deferred.await(release).pipe(Effect.as({ body: PNG_BYTES }));
        },
        Effect.gen(function* () {
          const media = yield* AvalonOutsideMedia;
          const read = (url: string) =>
            media
              .serve({ url, method: "GET", viewer: "viewer-a" })
              .pipe(Effect.flatMap(readResponse));
          const hung = yield* Effect.forEach(
            Array.from({ length: 8 }, (_, index) => `https://cdn.example/hung-${index}.png`),
            (url) => Effect.forkChild(read(url)),
          );
          yield* Deferred.await(queued);
          yield* Effect.forEach(hung, Fiber.interrupt);
          // All six turns are free again: six new pictures are all fetched at once.
          const next = yield* Effect.forEach(
            Array.from({ length: 6 }, (_, index) => `https://cdn.example/after-${index}.png`),
            (url) => Effect.forkChild(read(url)),
          );
          yield* Deferred.await(allIn);
          yield* Deferred.succeed(release, undefined);
          const answers = yield* Effect.forEach(next, Fiber.join);
          assert.deepStrictEqual(
            answers.map((answer) => answer.status),
            Array.from({ length: 6 }, () => 200),
          );
        }).pipe(
          Effect.provide(onLog("Outside media waits its turn in this viewer's queue.", queued)),
        ),
      );
    });
  });

  it.effect("a slice from the start is kept only when it is the whole file", () => {
    let calls = 0;
    const whole = pngOf(100_000);
    return withMedia(
      (request) => {
        calls += 1;
        return Effect.succeed(
          request.headers["range"] === "bytes=0-"
            ? {
                status: 206,
                headers: { "content-range": `bytes 0-1023/${whole.length}` },
                body: whole.subarray(0, 1024),
              }
            : { headers: { "content-length": String(whole.length) }, body: whole },
        );
      },
      Effect.gen(function* () {
        const media = yield* AvalonOutsideMedia;
        const url = "https://cdn.example/slice.png";
        const slice = yield* media
          .serve({ url, method: "GET", rangeHeader: "bytes=0-" })
          .pipe(Effect.flatMap(readResponse));
        assert.strictEqual(slice.status, 206);
        assert.strictEqual(slice.headers["content-range"], `bytes 0-1023/${whole.length}`);
        assert.strictEqual(slice.bytes.length, 1024);
        const after = yield* media.serve({ url, method: "GET" }).pipe(Effect.flatMap(readResponse));
        assert.strictEqual(after.bytes.length, whole.length);
        assert.strictEqual(calls, 2);
      }),
    );
  });

  it.effect("a slice from the start sends no more than it stated", () => {
    const whole = pngOf(200_000);
    return withMedia(
      () =>
        Effect.succeed({
          status: 206,
          headers: { "content-range": `bytes 0-65535/${whole.length}` },
          // States 64 KiB, sends twice that.
          body: whole.subarray(0, 131_072),
        }),
      Effect.gen(function* () {
        const media = yield* AvalonOutsideMedia;
        const read = yield* media
          .serve({
            url: "https://cdn.example/long.png",
            method: "GET",
            rangeHeader: "bytes=0-65535",
          })
          .pipe(Effect.flatMap(readResponse));
        assert.strictEqual(read.status, 206);
        assert.strictEqual(read.headers["content-length"], "65536");
        assert.deepStrictEqual(read.bytes, whole.subarray(0, 65_536));
      }),
    );
  });

  it.effect("a slice that starts elsewhere than asked, or arrives encoded, is a failed load", () =>
    withMedia(
      (request) =>
        Effect.succeed(
          request.url.endsWith("/elsewhere.png")
            ? {
                status: 206,
                headers: { "content-range": "bytes 500-999/1000" },
                body: pngOf(500),
              }
            : {
                status: 206,
                headers: { "content-range": "bytes 0-4095/9000", "content-encoding": "gzip" },
                body: NodeZlib.gzipSync(pngOf(4096)),
              },
        ),
      Effect.gen(function* () {
        const media = yield* AvalonOutsideMedia;
        for (const [url, method] of [
          ["https://cdn.example/elsewhere.png", "GET"],
          ["https://cdn.example/encoded.png", "GET"],
          ["https://cdn.example/encoded-head.png", "HEAD"],
        ] as const) {
          const read = yield* media
            .serve({ url, method, ...(method === "GET" ? { rangeHeader: "bytes=0-" } : {}) })
            .pipe(Effect.flatMap(readResponse));
          assert.strictEqual(read.status, 502, url);
        }
      }),
    ),
  );
});
