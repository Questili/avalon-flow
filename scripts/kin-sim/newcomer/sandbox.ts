// oxlint-disable effecttsgo/node-builtin-import -- enforces OS-level sandbox isolation for the worker process.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as HostProcess from "@t3tools/shared/HostProcess";
import type { SessionPaths } from "./journal.ts";

export interface WorkerBoxConfig {
  readonly sessionDir: string;
  readonly socketPath: string;
  readonly allowedAppPort?: number | undefined;
  readonly allowedExecutables?: readonly string[];
  readonly extraReadPaths?: readonly string[];
}

export interface SandboxSpec {
  readonly platform: "darwin" | "linux";
  readonly command: string;
  readonly args: readonly string[];
  readonly profile?: string;
}

function assertSafePath(label: string, value: string): string {
  if (!NodePath.isAbsolute(value) || /[\0\r\n"\\]/.test(value))
    throw new Error(`Invalid ${label} path for worker sandbox`);
  return value;
}

function assertSafePort(port: number): number {
  if (!Number.isInteger(port) || port < 1 || port > 65535 || port === 3773)
    throw new Error("Invalid allowedAppPort for worker sandbox");
  return port;
}

const sbplString = (value: string) => JSON.stringify(assertSafePath("sandbox", value));

export function buildMacOsSandboxProfile(config: WorkerBoxConfig): string {
  const sessionDir = assertSafePath("sessionDir", config.sessionDir);
  const socketPath = assertSafePath("socketPath", config.socketPath);
  const executables = (config.allowedExecutables ?? [NodeFS.realpathSync(process.execPath)]).map(
    (entry) => assertSafePath("executable", entry),
  );
  const execDirs = Array.from(new Set(executables.map((entry) => NodePath.dirname(entry))));
  const extraReads = (config.extraReadPaths ?? []).map((entry) =>
    assertSafePath("extraReadPath", entry),
  );

  const lines: string[] = [
    "(version 1)",
    "(deny default)",
    '(import "bsd.sb")',
    "(allow file-read-metadata)",
    "(allow file-map-executable)",
    '(allow file-read* (literal "/dev/null") (literal "/dev/urandom") (literal "/dev/random"))',
    '(allow file-write* (literal "/dev/null") (literal "/dev/tty"))',
    `(allow file-read* (subpath ${sbplString(sessionDir)}))`,
    `(allow network-outbound (literal ${sbplString(socketPath)}))`,
  ];

  for (const executable of executables) {
    lines.push(`(allow process-exec (literal ${sbplString(executable)}))`);
  }
  for (const dir of execDirs) {
    lines.push(`(allow file-read* (subpath ${sbplString(dir)}))`);
  }
  for (const extra of extraReads) {
    const isDir = NodeFS.existsSync(extra) && NodeFS.statSync(extra).isDirectory();
    lines.push(`(allow file-read* (${isDir ? "subpath" : "literal"} ${sbplString(extra)}))`);
  }
  if (config.allowedAppPort !== undefined) {
    const port = assertSafePort(config.allowedAppPort);
    lines.push(`(allow network-outbound (remote tcp "localhost:${port}"))`);
  }

  return lines.join("\n") + "\n";
}

const LINUX_BWRAP_PATHS = ["/usr/bin/bwrap", "/bin/bwrap", "/usr/local/bin/bwrap"] as const;

export function findLinuxBwrapPath(
  exists: (candidate: string) => boolean = (candidate) => NodeFS.existsSync(candidate),
): string {
  const found = LINUX_BWRAP_PATHS.find(exists);
  if (found === undefined) {
    throw new Error(
      `Linux worker sandbox requires bubblewrap (bwrap) at ${LINUX_BWRAP_PATHS.join(" or ")}; refusing to start without filesystem isolation.`,
    );
  }
  return found;
}

export function buildLinuxSandboxCommand(
  config: WorkerBoxConfig,
  command: string,
  args: readonly string[],
  bwrapPath?: string,
): SandboxSpec {
  if (!bwrapPath) {
    throw new Error(
      "Linux worker sandbox requires bubblewrap (bwrap) by absolute path; refusing to fall back to unisolated unshare.",
    );
  }
  if (config.allowedAppPort !== undefined)
    throw new Error(
      "Linux worker sandbox cannot limit the network to one port; refusing to share the host network.",
    );
  const resolvedBwrap = assertSafePath("bwrap", bwrapPath);
  const sessionDir = assertSafePath("sessionDir", config.sessionDir);
  const socketPath = assertSafePath("socketPath", config.socketPath);
  const execPath = assertSafePath("command", command);
  const execDir = NodePath.dirname(execPath);

  const bwrapArgs: string[] = [
    "--unshare-user",
    "--unshare-pid",
    "--unshare-ipc",
    "--unshare-uts",
    "--unshare-cgroup",
    "--unshare-net",
    "--die-with-parent",
    "--new-session",
    "--clearenv",
    "--setenv",
    "HOME",
    sessionDir,
    "--setenv",
    "TMPDIR",
    sessionDir,
    "--setenv",
    "NEWCOMER_BOX",
    "1",
    "--ro-bind",
    "/usr",
    "/usr",
    "--ro-bind",
    "/lib",
    "/lib",
    "--ro-bind-try",
    "/lib64",
    "/lib64",
    "--ro-bind-try",
    "/etc/ld.so.cache",
    "/etc/ld.so.cache",
    "--ro-bind",
    execDir,
    execDir,
    "--dev",
    "/dev",
    "--proc",
    "/proc",
    "--tmpfs",
    "/tmp",
    "--ro-bind",
    sessionDir,
    sessionDir,
    "--bind",
    socketPath,
    socketPath,
  ];
  for (const extra of config.extraReadPaths ?? []) {
    const safe = assertSafePath("extraReadPath", extra);
    bwrapArgs.push("--ro-bind", safe, safe);
  }
  bwrapArgs.push("--chdir", sessionDir, "--", execPath, ...args);
  return { platform: "linux", command: resolvedBwrap, args: bwrapArgs };
}

export function buildSandboxCommand(
  config: WorkerBoxConfig,
  command: string,
  args: readonly string[],
  platform: NodeJS.Platform = HostProcess.Platform.defaultValue(),
): SandboxSpec {
  if (platform === "darwin") {
    const profile = buildMacOsSandboxProfile({
      ...config,
      allowedExecutables: config.allowedExecutables ?? [NodeFS.realpathSync(command)],
    });
    return {
      platform: "darwin",
      command: "/usr/bin/sandbox-exec",
      args: ["-p", profile, command, ...args],
      profile,
    };
  }
  if (platform === "linux") {
    return buildLinuxSandboxCommand(config, command, args, findLinuxBwrapPath());
  }
  throw new Error(`No OS sandbox available on platform ${platform}`);
}

export function runInWorkerBox(
  config: WorkerBoxConfig,
  command: string,
  args: readonly string[],
  options: {
    readonly stdin?: string;
    readonly timeoutMs?: number;
    readonly interactive?: boolean;
  } = {},
): Promise<{ readonly code: number | null; readonly stdout: string; readonly stderr: string }> {
  const spec = buildSandboxCommand(config, command, args);
  return new Promise((resolve, reject) => {
    if (options.interactive) {
      const child = NodeChildProcess.spawn(spec.command, [...spec.args], {
        cwd: config.sessionDir,
        env: {
          HOME: config.sessionDir,
          TMPDIR: config.sessionDir,
          PATH: "",
          NEWCOMER_BOX: "1",
        },
        stdio: "inherit",
      });
      child.on("error", reject);
      child.on("close", (code) => {
        resolve({ code, stdout: "", stderr: "" });
      });
      return;
    }
    const child = NodeChildProcess.spawn(spec.command, [...spec.args], {
      cwd: config.sessionDir,
      env: {
        HOME: config.sessionDir,
        TMPDIR: config.sessionDir,
        PATH: "",
        NEWCOMER_BOX: "1",
      },
      stdio: ["pipe", "pipe", "pipe"],
      timeout: options.timeoutMs ?? 15_000,
      killSignal: "SIGKILL",
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ code, stdout, stderr });
    });
    child.stdin.end(options.stdin ?? "");
  });
}

export async function runSandboxedHandsShell(
  paths: SessionPaths,
  options: {
    readonly stdin?: string;
    readonly timeoutMs?: number;
    readonly allowedAppPort?: number;
    readonly interactive?: boolean;
  } = {},
) {
  const socketPath = (await NodeFSP.readFile(paths.socket, "utf8")).trim();
  const entry = await NodeFSP.realpath(
    NodeURL.fileURLToPath(import.meta.resolve("./sandbox-entry.mts")),
  );
  return runInWorkerBox(
    {
      sessionDir: await NodeFSP.realpath(paths.dir),
      socketPath: await NodeFSP.realpath(socketPath),
      allowedAppPort: options.allowedAppPort,
      extraReadPaths: [entry],
    },
    NodeFS.realpathSync(process.execPath),
    [entry, await NodeFSP.realpath(paths.dir)],
    options,
  );
}
