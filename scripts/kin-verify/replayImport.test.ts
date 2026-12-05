import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import { afterEach, expect, vi } from "vite-plus/test";

import { requireSealedView } from "./replay.ts";
import {
  prepareReplayProcess,
  probeReplaySandbox,
  replayProcess,
  sandboxAvailable,
} from "./replayProcess.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("refuses view-as before issuing a credential if the running server is not sealed", async () => {
  const request = vi.fn(async () => Response.json({ sealed: false }, { status: 404 }));
  vi.stubGlobal("fetch", request);
  await expect(requireSealedView("http://127.0.0.1:54321")).rejects.toThrow(
    "not a running sealed copy",
  );
  expect(request).toHaveBeenCalledTimes(1);
  await expect(requireSealedView("https://live.example")).rejects.toThrow("own loopback server");
  expect(request).toHaveBeenCalledTimes(1);
});

const openListener = (address: string) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const listener = NodeNet.createServer((socket) => socket.end());
      await new Promise<void>((resolve, reject) => {
        listener.once("error", reject);
        listener.listen(0, address, resolve);
      });
      return listener;
    }),
    (listener) =>
      Effect.promise(() => new Promise<void>((resolve) => listener.close(() => resolve()))),
  );

const listenerPort = (listener: ReturnType<typeof NodeNet.createServer>) => {
  const target = listener.address();
  if (target === null || typeof target === "string") throw new Error("Missing fixture listener.");
  return target.port;
};

const readOutput = <E>(stream: Stream.Stream<Uint8Array, E>) =>
  stream.pipe(
    Stream.decodeText(),
    Stream.runFold(
      () => "",
      (out, chunk) => out + chunk,
    ),
  );

it.live.runIf(sandboxAvailable())("measures the profile even when providers are disabled", () =>
  Effect.gen(function* () {
    const backend = yield* openListener("127.0.0.1");
    const home = "/fixture/replay";
    const instance = { name: "fixture", home, meta: home, userdata: home };
    const profile = replayProcess(instance, listenerPort(backend));
    expect(yield* Effect.promise(() => probeReplaySandbox(profile))).toBe("on");
    expect(
      yield* Effect.promise(() =>
        probeReplaySandbox({
          ...profile,
          profile: "(version 1)(allow default)",
        }),
      ),
    ).toBe("off");
    expect(yield* Effect.promise(() => probeReplaySandbox(replayProcess(instance)))).toBe(
      "unknown",
    );
  }),
);

it.live.runIf(sandboxAvailable())(
  "allows the replay backend but refuses other ports in the real sandbox",
  (ctx) =>
    Effect.gen(function* () {
      const nonLoopback = Object.values(NodeOS.networkInterfaces())
        .flat()
        .find((one) => one?.family === "IPv4" && !one.internal)?.address;
      if (nonLoopback === undefined)
        return ctx.skip("No local non-loopback address for the fixture listener.");
      const backend = yield* openListener("127.0.0.1");
      const other = yield* openListener(nonLoopback);
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "replay-sandbox-fixture-" });
      vi.stubEnv("OTEL_EXPORTER_OTLP_ENDPOINT", "https://fixture.example");
      vi.stubEnv("T3CODE_TELEMETRY_ENABLED", "true");
      const instance = { name: "test-replay", home, meta: home, userdata: home };
      const replay = replayProcess(instance, listenerPort(backend));
      expect(replay.env.OTEL_EXPORTER_OTLP_ENDPOINT).toBeUndefined();
      expect(replay.env.T3CODE_TELEMETRY_ENABLED).toBe("false");
      expect(replay.env.DO_NOT_TRACK).toBe("1");
      prepareReplayProcess(instance, replay);
      const settings = JSON.parse(yield* fs.readFileString(path.join(home, "settings.json"))) as {
        providerInstances: Record<string, { enabled: boolean }>;
      };
      expect(Object.values(settings.providerInstances).length).toBeGreaterThan(0);
      expect(Object.values(settings.providerInstances).every((provider) => !provider.enabled)).toBe(
        true,
      );
      const script = `
      const socket = require("node:net").connect(Number(process.argv[1]), process.argv[2]);
      socket.on("connect", () => { process.stdout.write("connected"); socket.destroy(); });
      socket.on("error", ({ code }) => { process.stdout.write(code ?? ""); process.exitCode = 1; });
    `;
      const probe = Effect.fn("test.replaySandbox.probe")(
        function* (port: number, address: string) {
          const child = yield* spawner.spawn(
            ChildProcess.make(
              "/usr/bin/sandbox-exec",
              ["-p", replay.profile, process.execPath, "-e", script, String(port), address],
              { env: replay.env, extendEnv: false },
            ),
          );
          return yield* Effect.all(
            [child.exitCode, readOutput(child.stdout), readOutput(child.stderr)],
            { concurrency: "unbounded" },
          );
        },
        Effect.scoped,
        Effect.timeout("10 seconds"),
      );
      const [status, stdout, stderr] = yield* probe(listenerPort(backend), "127.0.0.1");
      expect(status, stderr).toBe(0);
      expect(stdout).toBe("connected");
      for (const [port, address] of [
        [listenerPort(other), nonLoopback],
        [listenerPort(backend), "192.0.2.1"],
      ] as const) {
        const [denied, output] = yield* probe(port, address);
        expect(denied).toBe(1);
        expect(output).toMatch(/^(EPERM|EACCES)$/);
      }
    }).pipe(Effect.provide(NodeServices.layer)),
);
