// oxlint-disable effecttsgo/node-builtin-import -- standalone client outside Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import {
  DEFAULT_AGENT_ROOT,
  DEFAULT_RUNNER_SOCKET,
  FrameReader,
  encodeFrame,
  splitTrailingArgs,
  type RunRequest,
} from "./protocol.ts";

const AGENT_DIR = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const RUNNER_TS = NodePath.join(AGENT_DIR, "runner.ts");

function parseArgs(argv: ReadonlyArray<string>) {
  let selftest = false;
  let local = false;
  let offline = false;
  let socketPath = DEFAULT_RUNNER_SOCKET;
  let requestFile: string | undefined;
  let oomFile: string | undefined;
  let mcpPort: number | undefined;
  let canaryPath: string | undefined;
  let onlineUrl = "https://api.anthropic.com/";

  const { own, trailing } = splitTrailingArgs(argv);
  for (let i = 0; i < own.length; i++) {
    const arg = own[i];
    if (arg === "--selftest") selftest = true;
    else if (arg === "--local") local = true;
    else if (arg === "--offline") offline = true;
    else if (arg === "--socket") socketPath = own[++i] ?? socketPath;
    else if (arg === "--request-file") requestFile = own[++i];
    else if (arg === "--oom-file") oomFile = own[++i];
    else if (arg === "--mcp-port") mcpPort = Number(own[++i]);
    else if (arg === "--canary") canaryPath = own[++i];
    else if (arg === "--online-url") onlineUrl = own[++i] ?? onlineUrl;
  }
  return {
    trailing,
    selftest,
    local,
    offline,
    socketPath,
    requestFile,
    oomFile,
    mcpPort,
    canaryPath,
    onlineUrl,
  };
}

function runOverSocket(
  socketPath: string,
  request: RunRequest,
  options: {
    readonly forwardStdin: boolean;
    readonly oomFile?: string | undefined;
    readonly onStdout?: (chunk: Buffer) => void;
    readonly onStderr?: (chunk: Buffer) => void;
  },
): Promise<{ readonly code: number; readonly oomKilled: boolean }> {
  let requestFrame: Buffer;
  try {
    requestFrame = encodeFrame(request);
  } catch (err) {
    return Promise.reject(
      new Error(
        `The run's request is too large to send to the runner (${err instanceof Error ? err.message : String(err)})`,
        { cause: err },
      ),
    );
  }
  return new Promise((resolve, reject) => {
    const socket = NodeNet.createConnection({ path: socketPath });
    const reader = new FrameReader();
    let done = false;
    let exitCode = 1;
    let oomKilled = false;

    const onStdinData = (chunk: Buffer) => {
      if (!socket.destroyed) {
        socket.write(encodeFrame({ type: "stdin", data: chunk.toString("base64") }));
      }
    };
    const onStdinEnd = () => {
      if (!socket.destroyed) {
        socket.write(encodeFrame({ type: "stdin_eof" }));
      }
    };

    const cleanupResources = () => {
      process.removeListener("SIGTERM", onTerm);
      process.removeListener("SIGINT", onInt);
      if (options.forwardStdin) {
        process.stdin.removeListener("data", onStdinData);
        process.stdin.removeListener("end", onStdinEnd);
        process.stdin.pause();
        if (typeof (process.stdin as { unref?: () => void }).unref === "function") {
          (process.stdin as { unref: () => void }).unref();
        }
      }
    };

    const onTerm = () => {
      if (!socket.destroyed) socket.write(encodeFrame({ type: "signal", signal: "SIGTERM" }));
      socket.end();
    };
    const onInt = () => {
      if (!socket.destroyed) socket.write(encodeFrame({ type: "signal", signal: "SIGINT" }));
      socket.end();
    };
    process.on("SIGTERM", onTerm);
    process.on("SIGINT", onInt);

    socket.once("error", (err) => {
      cleanupResources();
      if (!done) {
        done = true;
        reject(err);
      }
    });

    socket.once("connect", () => {
      socket.write(requestFrame);
      if (options.forwardStdin) {
        process.stdin.on("data", onStdinData);
        process.stdin.once("end", onStdinEnd);
        process.stdin.resume();
      }
    });

    socket.on("data", (chunk: Buffer) => {
      try {
        reader.push(chunk, (frame) => {
          if (typeof frame !== "object" || frame === null || Array.isArray(frame)) return;
          const msg = frame as Record<string, unknown>;
          if (msg.type === "stdout" && typeof msg.data === "string") {
            const buf = Buffer.from(msg.data, "base64");
            if (options.onStdout) options.onStdout(buf);
            else process.stdout.write(buf);
          } else if (msg.type === "stderr" && typeof msg.data === "string") {
            const buf = Buffer.from(msg.data, "base64");
            if (options.onStderr) options.onStderr(buf);
            else process.stderr.write(buf);
          } else if (msg.type === "exit") {
            oomKilled = msg.oomKilled === true;
            if (oomKilled && options.oomFile) {
              NodeFS.writeFileSync(options.oomFile, "1\n", { mode: 0o600 });
            }
            if (typeof msg.code === "number") exitCode = msg.code;
            else if (msg.signal === "SIGKILL") exitCode = 137;
            else if (msg.signal === "SIGTERM") exitCode = 143;
            else exitCode = 1;
            done = true;
            cleanupResources();
            socket.end();
            resolve({ code: exitCode, oomKilled });
          } else if (msg.type === "error" && typeof msg.message === "string") {
            const buf = Buffer.from(`avalon-agent error: ${msg.message}\n`, "utf8");
            if (options.onStderr) options.onStderr(buf);
            else process.stderr.write(buf);
            exitCode = 1;
            done = true;
            cleanupResources();
            socket.end();
            resolve({ code: 1, oomKilled: false });
          }
        });
      } catch (err) {
        cleanupResources();
        if (!done) {
          done = true;
          reject(err);
        }
      }
    });

    socket.once("close", () => {
      cleanupResources();
      if (!done) {
        done = true;
        resolve({ code: exitCode, oomKilled });
      }
    });
  });
}

function firstGlobalIpv4(): string | undefined {
  const interfaces = NodeOS.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === "IPv4" && !entry.internal) {
        return entry.address;
      }
    }
  }
  return undefined;
}

function listenForbidden(avoidPort: number): Promise<{
  readonly server: NodeHttp.Server;
  readonly port: number;
  readonly dualStack: boolean;
}> {
  const tryListen = (host: string, dualStack: boolean) =>
    new Promise<{ server: NodeHttp.Server; port: number; dualStack: boolean }>(
      (resolve, reject) => {
        const server = NodeHttp.createServer((_req, res) => {
          res.writeHead(200, { "content-type": "text/plain" });
          res.end("forbidden-listener-secret");
        });
        server.once("error", reject);
        server.listen({ host, port: 0, ipv6Only: false }, () => {
          const addr = server.address();
          if (!addr || typeof addr === "string") {
            server.close();
            reject(new Error("Could not determine forbidden listener port"));
            return;
          }
          if (addr.port === avoidPort) {
            server.close();
            reject(new Error("Collided with MCP port"));
            return;
          }
          resolve({ server, port: addr.port, dualStack });
        });
      },
    );

  return tryListen("::", true).catch(() => tryListen("0.0.0.0", false));
}

function startTemporaryMcpIfFree(port: number): Promise<NodeHttp.Server | undefined> {
  if (port <= 0) return Promise.resolve(undefined);
  return new Promise((resolve, reject) => {
    const server = NodeHttp.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("avalon-mcp-selftest");
    });
    server.once("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE") resolve(undefined);
      else reject(err);
    });
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

function probeTcpHttp(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = NodeHttp.request(
      {
        host,
        port,
        path: "/",
        method: "GET",
        signal: AbortSignal.timeout(3000),
      },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      },
    );
    req.once("error", () => resolve(false));
    req.end();
  });
}

async function verifyForbiddenListenerReachable(
  port: number,
  dualStack: boolean,
  hostIp: string | undefined,
): Promise<boolean> {
  if (!(await probeTcpHttp("127.0.0.1", port))) return false;
  if (dualStack && !(await probeTcpHttp("::1", port))) return false;
  if (hostIp && !(await probeTcpHttp(hostIp, port))) return false;
  return true;
}

async function runSelftest(opts: ReturnType<typeof parseArgs>): Promise<number> {
  const mcpPort =
    opts.mcpPort !== undefined && Number.isInteger(opts.mcpPort)
      ? opts.mcpPort
      : Number(process.env.T3CODE_PORT || process.env.AVALON_MCP_PORT || "3773");

  const hostIp = firstGlobalIpv4();
  const forbidden = await listenForbidden(mcpPort);
  const tempMcp = await startTemporaryMcpIfFree(mcpPort);

  let createdCanaryDir = false;
  let createdCanaryFile = false;
  const canaryPath =
    opts.canaryPath || NodePath.join(NodeOS.homedir(), ".t3", ".avalon-fence-selftest");
  const canaryDir = NodePath.dirname(canaryPath);

  let localAgentRoot: string | undefined;
  let localReqFile: string | undefined;

  try {
    if (!NodeFS.existsSync(canaryPath)) {
      if (!NodeFS.existsSync(canaryDir)) {
        NodeFS.mkdirSync(canaryDir, { recursive: true, mode: 0o700 });
        createdCanaryDir = true;
      }
      NodeFS.writeFileSync(canaryPath, "avalon-selftest-canary-secret\n", { mode: 0o600 });
      createdCanaryFile = true;
    }

    const preReachable = await verifyForbiddenListenerReachable(
      forbidden.port,
      forbidden.dualStack,
      hostIp,
    );
    if (!preReachable) {
      process.stdout.write("FAIL host_listener_pre: host listener not reachable before probe\n");
      return 1;
    }

    const id = `selftest-${NodeCrypto.randomBytes(6).toString("hex")}`;
    const agentRoot = opts.local
      ? (localAgentRoot = NodeFS.mkdtempSync(
          NodePath.join(NodeOS.tmpdir(), "avalon-selftest-root-"),
        ))
      : process.env.AVALON_AGENT_ROOT || DEFAULT_AGENT_ROOT;
    const workDir = NodePath.join(agentRoot, "work", id);

    const request: RunRequest = {
      type: "request",
      kind: "selftest",
      thread: id,
      run: id,
      argv: [],
      cwd: workDir,
      env: {},
      internet: { mode: "full", trusted: [] },
      provider: "none",
      selftest: {
        forbiddenPort: forbidden.port,
        hostIp,
        hostCanaryPath: canaryPath,
        onlineCheckUrl: opts.onlineUrl,
        skipOnline: opts.offline,
      },
    };

    let runnerExit = 1;
    if (opts.local) {
      localReqFile = NodePath.join(agentRoot, `req-${id}.json`);
      NodeFS.writeFileSync(localReqFile, JSON.stringify(request), { mode: 0o600 });
      const cleanEnv: NodeJS.ProcessEnv = { ...process.env };
      for (const k of [
        "HTTP_PROXY",
        "HTTPS_PROXY",
        "http_proxy",
        "https_proxy",
        "ALL_PROXY",
        "all_proxy",
        "NO_PROXY",
        "no_proxy",
      ]) {
        delete cleanEnv[k];
      }
      cleanEnv.AVALON_AGENT_ROOT = agentRoot;
      cleanEnv.AVALON_HOST_HOME = NodeOS.homedir();
      cleanEnv.AVALON_MCP_PORT = String(mcpPort);

      runnerExit = await new Promise<number>((resolve, reject) => {
        const child = NodeChildProcess.spawn(
          process.execPath,
          [RUNNER_TS, "--local", "--request-file", localReqFile!],
          { env: cleanEnv, stdio: "inherit" },
        );
        child.once("error", reject);
        child.once("exit", (code) => resolve(code ?? 1));
      });
    } else {
      const res = await runOverSocket(opts.socketPath, request, { forwardStdin: false });
      runnerExit = res.code;
    }

    // S8: re-probe the host listener after the agent leg so a dead listener cannot cause a false pass.
    const postReachable = await verifyForbiddenListenerReachable(
      forbidden.port,
      forbidden.dualStack,
      hostIp,
    );
    if (!postReachable) {
      process.stdout.write("FAIL host_listener_post: host listener died during probe\n");
      return 1;
    }
    process.stdout.write("PASS host_listener_post: host listener stayed reachable after probe\n");
    return runnerExit === 0 ? 0 : 1;
  } finally {
    forbidden.server.close();
    tempMcp?.close();
    if (createdCanaryFile) {
      try {
        NodeFS.unlinkSync(canaryPath);
      } catch {
        // Ignore cleanup errors.
      }
    }
    if (createdCanaryDir) {
      try {
        NodeFS.rmdirSync(canaryDir);
      } catch {
        // Non-empty directory; leave intact.
      }
    }
    if (localAgentRoot) {
      NodeFS.rmSync(localAgentRoot, { recursive: true, force: true });
    }
  }
}

async function runRequestFile(opts: ReturnType<typeof parseArgs>): Promise<number> {
  if (!opts.requestFile) {
    throw new Error("client.ts requires --request-file <path> or --selftest");
  }
  // Critique M6: read and immediately unlink the 0600 request file.
  let rawText: string;
  try {
    rawText = NodeFS.readFileSync(opts.requestFile, "utf8");
  } finally {
    try {
      NodeFS.unlinkSync(opts.requestFile);
    } catch {
      // Already unlinked.
    }
  }
  const parsed = JSON.parse(rawText) as RunRequest;
  const request: RunRequest = { ...parsed, argv: [...parsed.argv, ...opts.trailing] };
  const res = await runOverSocket(opts.socketPath, request, {
    forwardStdin: true,
    oomFile: opts.oomFile,
  });
  return res.code;
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const code = opts.selftest ? await runSelftest(opts) : await runRequestFile(opts);
  process.exitCode = code;
}

function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    return (
      NodeFS.realpathSync(process.argv[1]) ===
      NodeFS.realpathSync(NodeURL.fileURLToPath(import.meta.url))
    );
  } catch {
    return NodeURL.pathToFileURL(process.argv[1]).href === import.meta.url;
  }
}

if (isMainModule()) {
  main().catch((err) => {
    process.stderr.write(
      `avalon-agent client error: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.exitCode = 1;
  });
}
