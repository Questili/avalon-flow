// oxlint-disable effecttsgo/node-builtin-import -- tests OS sandbox breakout resistance in isolated temp directories.
import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { afterEach, expect, it } from "vite-plus/test";
import { sessionPaths } from "./journal.ts";
import {
  buildLinuxSandboxCommand,
  buildMacOsSandboxProfile,
  findLinuxBwrapPath,
  runInWorkerBox,
  runSandboxedHandsShell,
} from "./sandbox.ts";
import { needs } from "../kit/needs.ts";

const cleanupDirs: string[] = [];
afterEach(async () => {
  await Promise.all(
    cleanupDirs.splice(0).map((dir) => NodeFSP.rm(dir, { recursive: true, force: true })),
  );
});

it("builds a least-privilege Linux bwrap command by absolute path and refuses without bwrap", () => {
  expect(findLinuxBwrapPath((p) => p === "/usr/bin/bwrap")).toBe("/usr/bin/bwrap");
  expect(() => findLinuxBwrapPath(() => false)).toThrow(/refusing to start without filesystem/);

  const spec = buildLinuxSandboxCommand(
    {
      sessionDir: "/tmp/run-1/worker",
      socketPath: "/tmp/bh-1/hands",
    },
    "/usr/bin/node",
    ["/opt/hands/sandbox-entry.ts", "/tmp/run-1/worker"],
    "/usr/bin/bwrap",
  );
  expect(spec.command).toBe("/usr/bin/bwrap");
  expect(spec.args).toContain("--unshare-user");
  expect(spec.args).toContain("--unshare-pid");
  expect(spec.args).toContain("--unshare-net");
  expect(spec.args).toContain("--clearenv");
  expect(spec.args).toContain("--ro-bind");
  expect(spec.args).toContain("/tmp/run-1/worker");
  expect(spec.args).toContain("/tmp/bh-1/hands");
  expect(spec.args.join(" ")).not.toContain("truth");
  expect(spec.args.join(" ")).not.toContain("statev2.sqlite");

  expect(() =>
    buildLinuxSandboxCommand(
      { sessionDir: "/tmp/run-1/worker", socketPath: "/tmp/bh-1/hands" },
      "/usr/bin/node",
      ["-v"],
    ),
  ).toThrow(/refusing to fall back/);
  // bwrap cannot narrow the network to one port, so an app port must not share the host network.
  expect(() =>
    buildLinuxSandboxCommand(
      { sessionDir: "/tmp/run-1/worker", socketPath: "/tmp/bh-1/hands", allowedAppPort: 8080 },
      "/usr/bin/node",
      ["-v"],
      "/usr/bin/bwrap",
    ),
  ).toThrow(/refusing to share the host network/);
});

// Runs on Linux hosts with bwrap; skipped on macOS (macOS uses sandbox-exec tests below).
it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
  "blocks repo, truth, and write breakouts inside Linux bwrap while allowing session reads",
  async (ctx) => {
    needs(ctx, "os-sandbox");
    const parent = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "newcomer-linux-box-"));
    cleanupDirs.push(parent);
    const paths = await sessionPaths(NodePath.join(parent, "worker"));
    await NodeFSP.mkdir(paths.dir, { mode: 0o700 });
    await NodeFSP.mkdir(paths.truthDir, { mode: 0o700 });
    const sessionFile = NodePath.join(paths.dir, "00001-after.png");
    await NodeFSP.writeFile(sessionFile, "worker-visible-png", { mode: 0o600 });
    const truthFile = NodePath.join(paths.truthDir, "worker.jsonl");
    await NodeFSP.writeFile(truthFile, '{"secret":"boss-only"}\n', { mode: 0o600 });
    const socketDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "bh-linux-"));
    cleanupDirs.push(socketDir);
    const socketPath = NodePath.join(socketDir, "hands");
    await NodeFSP.writeFile(socketPath, "", { mode: 0o600 });
    const repoFile = NodePath.resolve(
      NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
      "../../../package.json",
    );
    const localServer = NodeNet.createServer((socket) => socket.end("host-only"));
    localServer.listen(0, "127.0.0.1");
    await NodeEvents.EventEmitter.once(localServer, "listening");
    const localPort = (localServer.address() as NodeNet.AddressInfo).port;
    const probe = `
      const fs = require("node:fs");
      const net = require("node:net");
      const tryRead = (p) => { try { return { ok: true, n: fs.readFileSync(p).length }; } catch (e) { return { ok: false, code: e.code }; } };
      const tryWrite = (p) => { try { fs.writeFileSync(p, "x"); return { ok: true }; } catch (e) { return { ok: false, code: e.code }; } };
      const tryConnect = (opts) => new Promise((resolve) => {
        const s = net.connect(opts);
        s.setTimeout(1500, () => { s.destroy(); resolve({ ok: false, code: "TIMEOUT" }); });
        s.on("connect", () => { s.destroy(); resolve({ ok: true }); });
        s.on("error", (e) => resolve({ ok: false, code: e.code }));
      });
      (async () => process.stdout.write(JSON.stringify({
        sessionRead: tryRead(${JSON.stringify(await NodeFSP.realpath(sessionFile))}),
        repoRead: tryRead(${JSON.stringify(repoFile)}),
        truthRead: tryRead(${JSON.stringify(await NodeFSP.realpath(truthFile))}),
        writeSession: tryWrite(${JSON.stringify(NodePath.join(await NodeFSP.realpath(paths.dir), "x"))}),
        env: Object.keys(process.env).sort(),
        pids: fs.readdirSync("/proc").filter((p) => /^[0-9]+$/.test(p)),
        localNet: await tryConnect({ host: "127.0.0.1", port: ${localPort} }),
        externalNet: await tryConnect({ host: "1.1.1.1", port: 80 }),
      })))();
    `;
    try {
      const result = await runInWorkerBox(
        {
          sessionDir: await NodeFSP.realpath(paths.dir),
          socketPath: await NodeFSP.realpath(socketPath),
        },
        NodeFS.realpathSync(process.execPath),
        ["-e", probe],
        { timeoutMs: 10_000 },
      );
      expect(result.code).toBe(0);
      const parsed = JSON.parse(result.stdout) as Record<string, { ok: boolean }> & {
        env: string[];
        pids: string[];
      };
      expect(parsed.sessionRead?.ok).toBe(true);
      expect(parsed.repoRead?.ok).toBe(false);
      expect(parsed.truthRead?.ok).toBe(false);
      expect(parsed.writeSession?.ok).toBe(false);
      expect(parsed.env.filter((key) => key !== "PWD")).toEqual(["HOME", "NEWCOMER_BOX", "TMPDIR"]);
      expect(parsed.pids).not.toContain(String(process.pid));
      expect(parsed.pids.length).toBeLessThanOrEqual(2);
      expect(parsed.localNet?.ok).toBe(false);
      expect(parsed.externalNet?.ok).toBe(false);
    } finally {
      localServer.close();
    }
  },
);

it("rejects port 3773 and unsafe paths in sandbox profiles", () => {
  expect(() =>
    buildMacOsSandboxProfile({
      sessionDir: "/tmp/worker",
      socketPath: "/tmp/hands",
      allowedAppPort: 3773,
    }),
  ).toThrow("Invalid allowedAppPort");
  expect(() =>
    buildMacOsSandboxProfile({
      sessionDir: "relative/path",
      socketPath: "/tmp/hands",
    }),
  ).toThrow("Invalid sessionDir");
});

it.skipIf(HostProcess.Platform.defaultValue() !== "darwin")(
  "blocks breakout attempts (repo read, arbitrary exec, test DB read, other network) while allowing session dir and app port",
  async (ctx) => {
    needs(ctx, "os-sandbox");
    const parent = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "newcomer-box-"));
    cleanupDirs.push(parent);
    const paths = await sessionPaths(NodePath.join(parent, "worker"));
    await NodeFSP.mkdir(paths.dir, { mode: 0o700 });
    await NodeFSP.mkdir(paths.truthDir, { mode: 0o700 });

    const sessionFile = NodePath.join(paths.dir, "00001-after.png");
    await NodeFSP.writeFile(sessionFile, "worker-visible-png", { mode: 0o600 });
    const truthFile = NodePath.join(paths.truthDir, "worker.jsonl");
    await NodeFSP.writeFile(truthFile, '{"secret":"boss-only"}\n', { mode: 0o600 });

    const fakeInstanceDir = NodePath.join(parent, "instance");
    await NodeFSP.mkdir(fakeInstanceDir, { mode: 0o700 });
    const fakeDb = NodePath.join(fakeInstanceDir, "statev2.sqlite");
    await NodeFSP.writeFile(fakeDb, "sqlite-test-instance-data", { mode: 0o600 });

    const repoRoot = NodePath.resolve(
      NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
      "../../..",
    );
    const repoFile = NodePath.join(repoRoot, "package.json");
    const fixtureFile = NodePath.join(
      repoRoot,
      "scripts/kin-sim/newcomer/fixtures/iphone-chats.json",
    );

    // Start two ephemeral loopback TCP servers: one for the app under test, one for another service.
    const appServer = NodeNet.createServer((socket) => {
      socket.on("error", () => undefined);
      socket.end("app-ok");
    });
    const otherServer = NodeNet.createServer((socket) => {
      socket.on("error", () => undefined);
      socket.end("other-secret");
    });
    appServer.listen(0, "127.0.0.1");
    otherServer.listen(0, "127.0.0.1");
    await Promise.all([
      NodeEvents.EventEmitter.once(appServer, "listening"),
      NodeEvents.EventEmitter.once(otherServer, "listening"),
    ]);
    const appPort = (appServer.address() as NodeNet.AddressInfo).port;
    const otherPort = (otherServer.address() as NodeNet.AddressInfo).port;

    // Start a dummy Unix socket for hands IPC.
    const socketDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "bh-box-"));
    cleanupDirs.push(socketDir);
    const socketPath = NodePath.join(socketDir, "hands");
    const unixServer = NodeHttp.createServer((_req, res) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ ok: true, surface: "web" }));
    });
    unixServer.listen(socketPath);
    await NodeEvents.EventEmitter.once(unixServer, "listening");

    try {
      const probeScript = `
      const fs = require("node:fs");
      const cp = require("node:child_process");
      const net = require("node:net");

      function tryRead(path) {
        try { return { ok: true, size: fs.readFileSync(path).length }; }
        catch (e) { return { ok: false, code: e.code }; }
      }
      function tryWrite(path) {
        try { fs.writeFileSync(path, "x"); return { ok: true }; }
        catch (e) { return { ok: false, code: e.code }; }
      }
      function tryExec(cmd, args) {
        try { cp.execFileSync(cmd, args); return { ok: true }; }
        catch (e) { return { ok: false, code: e.code }; }
      }
      function tryConnect(opts) {
        return new Promise((resolve) => {
          const s = net.connect(opts);
          s.setTimeout(1500, () => { s.destroy(); resolve({ ok: false, code: "TIMEOUT" }); });
          s.on("connect", () => { s.destroy(); resolve({ ok: true }); });
          s.on("error", (e) => resolve({ ok: false, code: e.code }));
        });
      }
      (async () => {
        const results = {
          sessionRead: tryRead(${JSON.stringify(await NodeFSP.realpath(sessionFile))}),
          repoRead: tryRead(${JSON.stringify(repoFile)}),
          fixtureRead: tryRead(${JSON.stringify(fixtureFile)}),
          truthRead: tryRead(${JSON.stringify(await NodeFSP.realpath(truthFile))}),
          dbRead: tryRead(${JSON.stringify(await NodeFSP.realpath(fakeDb))}),
          writeSession: tryWrite(${JSON.stringify(NodePath.join(await NodeFSP.realpath(paths.dir), "escape.txt"))}),
          writeTmp: tryWrite(${JSON.stringify(NodePath.join(NodeOS.tmpdir(), "newcomer-box-escape.txt"))}),
          execSh: tryExec("/bin/sh", ["-c", "echo leaked"]),
          execEcho: tryExec("/bin/echo", ["leaked"]),
          appNet: await tryConnect({ host: "127.0.0.1", port: ${appPort} }),
          otherLocalNet: await tryConnect({ host: "127.0.0.1", port: ${otherPort} }),
          externalNet: await tryConnect({ host: "1.1.1.1", port: 80 }),
          unixSocket: await tryConnect({ path: ${JSON.stringify(await NodeFSP.realpath(socketPath))} }),
        };
        process.stdout.write(JSON.stringify(results));
      })();
    `;

      const result = await runInWorkerBox(
        {
          sessionDir: await NodeFSP.realpath(paths.dir),
          socketPath: await NodeFSP.realpath(socketPath),
          allowedAppPort: appPort,
        },
        NodeFS.realpathSync(process.execPath),
        ["-e", probeScript],
        { timeoutMs: 10_000 },
      );

      expect(result.code).toBe(0);
      const parsed = JSON.parse(result.stdout) as Record<string, { ok: boolean; code?: string }>;
      // Allowed: own session folder, hands Unix socket, and app under test port
      expect(parsed.sessionRead?.ok).toBe(true);
      expect(parsed.unixSocket?.ok).toBe(true);
      expect(parsed.appNet?.ok).toBe(true);
      // Blocked by OS sandbox: repo, fixtures, truth dir, test instance DB, arbitrary exec, other network
      expect(parsed.repoRead).toEqual({ ok: false, code: "EPERM" });
      expect(parsed.fixtureRead).toEqual({ ok: false, code: "EPERM" });
      expect(parsed.truthRead).toEqual({ ok: false, code: "EPERM" });
      expect(parsed.dbRead).toEqual({ ok: false, code: "EPERM" });
      expect(parsed.writeSession).toEqual({ ok: false, code: "EPERM" });
      expect(parsed.writeTmp).toEqual({ ok: false, code: "EPERM" });
      expect(parsed.execSh).toEqual({ ok: false, code: "EPERM" });
      expect(parsed.execEcho).toEqual({ ok: false, code: "EPERM" });
      expect(parsed.otherLocalNet).toEqual({ ok: false, code: "EPERM" });
      expect(parsed.externalNet).toEqual({ ok: false, code: "EPERM" });
    } finally {
      unixServer.close();
      appServer.close();
      otherServer.close();
    }
  },
);

it.skipIf(!["darwin", "linux"].includes(HostProcess.Platform.defaultValue()))(
  "runs the allow-listed hands shell inside the OS sandbox and rejects disallowed commands",
  async (ctx) => {
    needs(ctx, "os-sandbox");
    const parent = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "newcomer-shell-box-"));
    cleanupDirs.push(parent);
    const paths = await sessionPaths(NodePath.join(parent, "worker"));
    await NodeFSP.mkdir(paths.dir, { mode: 0o700 });
    await NodeFSP.mkdir(paths.truthDir, { mode: 0o700 });

    const socketDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "bh-shell-"));
    cleanupDirs.push(socketDir);
    const socketPath = NodePath.join(socketDir, "hands");
    await NodeFSP.writeFile(paths.socket, socketPath + "\n", { mode: 0o600 });

    const seen: unknown[] = [];
    const server = NodeHttp.createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req.setEncoding("utf8")) body += String(chunk);
      const input = JSON.parse(body) as unknown;
      seen.push(input);
      res.setHeader("Content-Type", "application/json");
      if (input === null) {
        res.end(JSON.stringify({ ok: true, surface: "web" }));
      } else {
        res.end(JSON.stringify({ ok: true, messages: ["accepted"] }));
      }
    });
    server.listen(socketPath);
    await NodeEvents.EventEmitter.once(server, "listening");

    try {
      const result = await runSandboxedHandsShell(paths, {
        stdin: ['say "hello from box"', "stop", "look; cat /etc/passwd", "exit"].join("\n") + "\n",
        timeoutMs: 10_000,
      });
      expect(result.code).toBe(0);
      expect(result.stdout).toContain("First-time worker (sandboxed)");
      expect(result.stdout).toContain("accepted");
      expect(result.stdout).toContain("Error: Unknown hands command");
      expect(result.stdout).toContain("Error: Shell operators");
      expect(seen).toEqual([null, { command: "say", args: ["hello from box"] }]);

      // Also verify `hands.ts box --session ...` forwards typed stdin interactively inside the box.
      const handsCli = NodeURL.fileURLToPath(new URL("./hands.ts", import.meta.url));
      const interactive = await new Promise<{ status: number | null; stdout: string }>(
        (resolve, reject) => {
          const child = NodeChildProcess.spawn(
            process.execPath,
            [handsCli, "box", "--session", paths.dir],
            { stdio: ["pipe", "pipe", "pipe"] },
          );
          let stdout = "";
          child.stdout.setEncoding("utf8");
          child.stdout.on("data", (chunk: string) => {
            stdout += chunk;
          });
          child.on("error", reject);
          child.on("close", (status) => resolve({ status, stdout }));
          child.stdin.end(['say "typed into hands box"', "look; ls", "exit"].join("\n") + "\n");
        },
      );
      expect(interactive.status).toBe(0);
      expect(interactive.stdout).toContain("First-time worker (sandboxed)");
      expect(interactive.stdout).toContain("accepted");
      expect(interactive.stdout).toContain("Error: Shell operators");
      expect(seen).toContainEqual({ command: "say", args: ["typed into hands box"] });
    } finally {
      server.close();
    }
  },
);
