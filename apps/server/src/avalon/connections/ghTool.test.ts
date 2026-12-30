import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { ServerConfig } from "../../config.ts";
import { ProcessRunner } from "../../processRunner.ts";
import { ghDirectory, ghVersionUsable, AvalonGhTool, layer } from "./ghTool.ts";

/** The checksum pinned for this host's build. */
const LINUX_X64 = "4c806978ffce1cec70853302a56d70ac6da4f19bae7adca4e1a8ab00633dd91d";

/** A download that isn't the pinned release, and a host whose own gh says `systemVersion`. */
const withHost = (
  systemVersion: string,
  runs: Array<string>,
  files: Layer.Layer<FileSystem.FileSystem> = NodeServices.layer,
) => {
  const http = HttpClient.make((request) =>
    Effect.succeed(
      HttpClientResponse.fromWeb(request, new Response("not the release", { status: 200 })),
    ),
  );
  const runner = Layer.mock(ProcessRunner)({
    run: (input) =>
      Effect.sync(() => {
        runs.push([input.command, ...input.args].join(" "));
        return {
          stdout: input.command === "gh" ? systemVersion : "",
          stderr: "",
          code: 0 as never,
          timedOut: false,
          stdoutTruncated: false,
          stderrTruncated: false,
          stdoutInvalidUtf8: false,
          stderrInvalidUtf8: false,
        };
      }),
  });
  return layer.pipe(
    Layer.provideMerge(files),
    Layer.provideMerge(Layer.succeed(HttpClient.HttpClient, http)),
    Layer.provideMerge(runner),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-gh-" })),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    Layer.provideMerge(Layer.succeed(HostProcess.Platform, "linux")),
    Layer.provideMerge(Layer.succeed(HostProcess.Architecture, "x64")),
  );
};

it.effect("refuses a download off its pinned checksum and never unpacks or runs it", () => {
  const runs: Array<string> = [];
  return Effect.gen(function* () {
    const failed = yield* (yield* AvalonGhTool).ensure().pipe(Effect.flip);
    assert.strictEqual(
      failed.message,
      "The GitHub CLI download didn't match its pinned checksum, so Avalon Flow didn't use it.",
    );
    // Only the host's own gh was asked its version; no tar, nothing from the download ran.
    assert.deepEqual(runs, ["gh --version"]);
    const fs = yield* FileSystem.FileSystem;
    assert.isFalse(yield* fs.exists(ghDirectory((yield* ServerConfig).baseDir)));
  }).pipe(Effect.provide(withHost("gh version 2.46.0 (2024-04-02)", runs)));
});

it.effect("uses the host's own gh when it can't fetch one and the host's is new enough", () =>
  Effect.gen(function* () {
    assert.strictEqual(yield* (yield* AvalonGhTool).ensure(), "gh");
  }).pipe(Effect.provide(withHost("gh version 2.81.0 (2025-10-01)", []))),
);

it.effect("reads its gh whole once, and again when the program changed", () => {
  let reads = 0;
  const counted = Layer.effect(
    FileSystem.FileSystem,
    Effect.map(FileSystem.FileSystem, (fs) => ({
      ...fs,
      readFile: (path: string) => Effect.suspend(() => (reads++, fs.readFile(path))),
    })),
  ).pipe(Layer.provide(NodeServices.layer));
  return Effect.gen(function* () {
    const { ensure, directory } = yield* AvalonGhTool;
    const fs = yield* FileSystem.FileSystem;
    const digest = yield* Digest.Digest;
    const program = new TextEncoder().encode("the pinned gh");
    const hash = Hex.encode(yield* digest.digest(Digest.sha256, program));
    yield* fs.makeDirectory(directory, { recursive: true });
    yield* fs.writeFile(`${directory}/gh`, program);
    yield* fs.writeFileString(`${directory}/.sha256`, `${LINUX_X64}\n${hash}\n`);
    assert.strictEqual(yield* ensure(), `${directory}/gh`);
    assert.strictEqual(yield* ensure(), `${directory}/gh`);
    assert.strictEqual(reads, 1);
    yield* fs.writeFileString(`${directory}/gh`, "something else");
    assert.strictEqual(yield* ensure(), "gh", "the host's own, as the pinned one can't be fetched");
    assert.strictEqual(reads, 2);
  }).pipe(Effect.provide(withHost("gh version 2.81.0 (2025-10-01)", [], counted)));
});

it("reads gh's version", () => {
  assert.isTrue(ghVersionUsable("gh version 2.103.3 (2026-10-26)"));
  assert.isTrue(ghVersionUsable("gh version 3.0.0"));
  assert.isFalse(ghVersionUsable("gh version 2.80.9"));
  assert.isFalse(ghVersionUsable(""));
});
