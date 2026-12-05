import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeNet from "node:net";
import * as NodeFS from "node:fs";
import * as NodeChildProcess from "node:child_process";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { requireSealedView } from "./replay.ts";
import { prepareReplayProcess, replayProcess, sandboxAvailable } from "./replayProcess.ts";

afterEach(() => vi.unstubAllGlobals());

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

const openListener = async (address: string) => {
  const listener = NodeNet.createServer((socket) => socket.end());
  await new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, address, resolve);
  });
  return listener;
};

const listenerPort = (listener: ReturnType<typeof NodeNet.createServer>) => {
  const target = listener.address();
  if (target === null || typeof target === "string") throw new Error("Missing fixture listener.");
  return target.port;
};

it.skipIf(!sandboxAvailable())(
  "allows the replay backend but refuses other ports in the real sandbox",
  async (ctx) => {
    const nonLoopback = Object.values(NodeOS.networkInterfaces())
      .flat()
      .find((one) => one?.family === "IPv4" && !one.internal)?.address;
    if (nonLoopback === undefined)
      return ctx.skip("No local non-loopback address for the fixture listener.");
    const backend = await openListener("127.0.0.1");
    const other = await openListener(nonLoopback);
    const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "replay-sandbox-fixture-"));
    try {
      vi.stubEnv("OTEL_EXPORTER_OTLP_ENDPOINT", "https://fixture.example");
      vi.stubEnv("T3CODE_TELEMETRY_ENABLED", "true");
      const instance = { name: "test-replay", home, meta: home, userdata: home };
      const replay = replayProcess(instance, listenerPort(backend));
      expect(replay.env.OTEL_EXPORTER_OTLP_ENDPOINT).toBeUndefined();
      expect(replay.env.T3CODE_TELEMETRY_ENABLED).toBe("false");
      expect(replay.env.DO_NOT_TRACK).toBe("1");
      prepareReplayProcess(instance, replay);
      const settings = JSON.parse(
        NodeFS.readFileSync(NodePath.join(home, "settings.json"), "utf8"),
      ) as {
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
      const probe = (port: number, address: string) =>
        NodeChildProcess.spawnSync(
          "/usr/bin/sandbox-exec",
          ["-p", replay.profile, process.execPath, "-e", script, String(port), address],
          { env: replay.env, encoding: "utf8", timeout: 10_000 },
        );
      const allowed = probe(listenerPort(backend), "127.0.0.1");
      expect(allowed.error).toBeUndefined();
      expect(allowed.status, allowed.stderr).toBe(0);
      expect(allowed.stdout).toBe("connected");
      const denied = probe(listenerPort(other), nonLoopback);
      expect(denied.error).toBeUndefined();
      expect(denied.status).toBe(1);
      expect(denied.stdout).toMatch(/^(EPERM|EACCES)$/);
      const external = probe(listenerPort(backend), "192.0.2.1");
      expect(external.error).toBeUndefined();
      expect(external.status).toBe(1);
      expect(external.stdout).toMatch(/^(EPERM|EACCES)$/);
    } finally {
      await Promise.all(
        [backend, other].map((one) => new Promise<void>((resolve) => one.close(() => resolve()))),
      );
      NodeFS.rmSync(home, { recursive: true, force: true });
    }
  },
);
