// oxlint-disable effecttsgo/node-builtin-import -- standalone runner outside Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import {
  NetworkConfigSchema,
  SandboxManager,
  type SandboxRuntimeConfig,
} from "@anthropic-ai/sandbox-runtime";

import {
  DENIED_RESOLVED_ADDRESSES,
  decide,
  hostNamesForMachine,
  validateTrustedDomain,
} from "./internetRule.ts";
import {
  DEFAULT_AGENT_ROOT,
  FrameReader,
  FRAME_MAX_BYTES,
  MAX_ARGV_ENTRIES,
  SAFE_ENV_KEY_PATTERN,
  SAFE_ID_PATTERN,
  encodeFrame,
  splitTrailingArgs,
  type RunRequest,
  type RunnerFrame,
} from "./protocol.ts";
import {
  credentialProxyPort,
  foreignSecretKeys,
  planCredentials,
  startCredentialProxy,
} from "./credentialProxy.ts";
import { isAgentProviderId, providerHosts } from "./providers.ts";

const AGENT_DIR = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const INSIDE_SH = NodePath.join(AGENT_DIR, "inside.sh");
const SELFTEST_SH = NodePath.join(AGENT_DIR, "selftest.sh");
const SRT_PACKAGE_NAME = "@anthropic-ai/sandbox-runtime";
const JAVA_AGENT_JAR = NodePath.join(
  AGENT_DIR,
  "node_modules",
  SRT_PACKAGE_NAME,
  "vendor",
  "java-proxy-agent",
  "srt-proxy-agent.jar",
);

const PROXY_ENV_KEYS = [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "http_proxy",
  "https_proxy",
  "ALL_PROXY",
  "all_proxy",
  "NO_PROXY",
  "no_proxy",
] as const;

// Stripped from request env before writing the inner child env file; runner/srt own these.
const RESERVED_CHILD_ENV_KEYS = new Set<string>([
  ...PROXY_ENV_KEYS,
  "HOME",
  "TMPDIR",
  "PATH",
  "LANG",
  "DISABLE_AUTOUPDATER",
  "NODE_USE_ENV_PROXY",
  "SANDBOX_RUNTIME",
  "GIT_SSH_COMMAND",
  "JAVA_TOOL_OPTIONS",
  "CLAUDE_CODE_TMPDIR",
  "CLAUDE_TMPDIR",
  "AVALON_MCP_PORT",
  "AVALON_MCP_SOCK",
  "AVALON_CRED_PORT",
  "AVALON_CRED_SOCK",
  "AVALON_CHILD_ENV_FILE",
  "AVALON_ARGV_DIR",
  "AVALON_WORK_DIR",
  "AVALON_CWD",
  // inside.sh's own variables: the environment file is sourced in the same shell.
  "argv_dir",
  "work_dir",
  "run_cwd",
  "arg_file",
  "arg",
  "line",
  "lines",
  "env_file",
  "AVALON_CLEAR_NO_PROXY",
  "AVALON_AGENT_ROOT",
  "AVALON_HOST_HOME",
  // Loader / shell-startup variables (critique #2).
  "LD_PRELOAD",
  "LD_LIBRARY_PATH",
  "LD_AUDIT",
  "LD_DYNAMIC_WEAK",
  "LD_ORIGIN_PATH",
  "LD_DEBUG",
  "DYLD_INSERT_LIBRARIES",
  "DYLD_LIBRARY_PATH",
  "DYLD_FRAMEWORK_PATH",
  "BASH_ENV",
  "ENV",
  "CDPATH",
  "SHELLOPTS",
  "BASHOPTS",
  "PS4",
  "PROMPT_COMMAND",
  "IFS",
  "GLOBIGNORE",
  "PERL5OPT",
  "PYTHONSTARTUP",
]);

function currentPlatform(): NodeJS.Platform {
  // oxlint-disable-next-line t3code/no-global-process-runtime -- standalone runner outside Effect runtime
  return process.platform;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const signal = AbortSignal.timeout(ms);
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

export function assertCleanRunnerEnv(env: NodeJS.ProcessEnv): void {
  for (const key of PROXY_ENV_KEYS) {
    const value = env[key];
    if (value !== undefined && value.length > 0) {
      throw new Error(
        `Refusing to start: runner environment has ${key} set (parent proxy would bypass resolved-address guard).`,
      );
    }
  }
}

export function readPinnedSrtVersion(agentDir = AGENT_DIR): {
  readonly pinned: string;
  readonly installed: string;
} {
  const manifest = JSON.parse(
    NodeFS.readFileSync(NodePath.join(agentDir, "package.json"), "utf8"),
  ) as { dependencies?: Record<string, string> };
  const pinned = manifest.dependencies?.[SRT_PACKAGE_NAME];
  if (typeof pinned !== "string" || !/^\d+\.\d+\.\d+$/.test(pinned)) {
    throw new Error(`Invalid or missing exact pin for ${SRT_PACKAGE_NAME} in package.json`);
  }
  const installedPkgPath = NodePath.join(
    agentDir,
    "node_modules",
    SRT_PACKAGE_NAME,
    "package.json",
  );
  if (!NodeFS.existsSync(installedPkgPath)) {
    throw new Error(`Missing installed ${SRT_PACKAGE_NAME} at ${installedPkgPath}`);
  }
  const installedPkg = JSON.parse(NodeFS.readFileSync(installedPkgPath, "utf8")) as {
    version?: string;
  };
  const installed = installedPkg.version ?? "";
  if (installed !== pinned) {
    throw new Error(
      `${SRT_PACKAGE_NAME} version mismatch: installed ${installed}, expected pinned ${pinned}`,
    );
  }
  return { pinned, installed };
}

export function probeBwrapDisableUserns(bwrapBin = "/usr/bin/bwrap"): {
  readonly ok: boolean;
  readonly version: string;
  readonly detail?: string;
} {
  const ver = NodeChildProcess.spawnSync(bwrapBin, ["--version"], {
    encoding: "utf8",
    timeout: 5000,
  });
  const version = (ver.stdout || ver.stderr || "").trim() || "unknown";
  if (ver.status !== 0) {
    return { ok: false, version, detail: `bwrap --version failed (${ver.status})` };
  }
  const trueBin = NodeFS.existsSync("/usr/bin/true") ? "/usr/bin/true" : "/bin/true";
  const probe = NodeChildProcess.spawnSync(
    bwrapBin,
    ["--unshare-user", "--disable-userns", "--ro-bind", "/", "/", trueBin],
    { encoding: "utf8", timeout: 5000 },
  );
  if (probe.status !== 0) {
    return {
      ok: false,
      version,
      detail: (probe.stderr || probe.stdout || `exit ${probe.status}`).trim(),
    };
  }
  return { ok: true, version };
}

function checkTrustedEntryWithSrt(candidate: string): boolean {
  return NetworkConfigSchema.safeParse({
    allowedDomains: [candidate],
    deniedDomains: [],
  }).success;
}

export function isAllowedExecutable(
  executable: string,
  allowedRoots: ReadonlyArray<string>,
): boolean {
  if (!NodePath.isAbsolute(executable) || executable.includes("\0")) return false;
  const normalized = NodePath.posix.normalize(executable);
  if (normalized !== executable) return false;
  for (const root of allowedRoots) {
    const cleanRoot = root.endsWith("/") ? root : `${root}/`;
    if (executable.startsWith(cleanRoot)) return true;
  }
  return false;
}

export function resolveBwrapBin(localMode: boolean): string {
  if (!localMode) {
    const privateBwrap = NodePath.join(AGENT_DIR, "bwrap");
    if (NodeFS.existsSync(privateBwrap)) return privateBwrap;
  }
  return NodeFS.existsSync("/usr/bin/bwrap") ? "/usr/bin/bwrap" : "bwrap";
}

export function defaultAllowedExecutableRoots(
  hostHome: string,
  localMode: boolean,
  agentRoot = DEFAULT_AGENT_ROOT,
): ReadonlyArray<string> {
  const roots = ["/usr/bin", "/bin", "/usr/local/bin", AGENT_DIR];
  if (localMode) {
    roots.push(
      NodePath.dirname(process.execPath),
      NodePath.join(hostHome, ".local", "share", "mise", "installs"),
      NodePath.join(hostHome, ".local", "share", "claude"),
      NodePath.join(hostHome, ".t3", "avalon-tools"),
    );
    // macOS Homebrew / system paths when running locally
    if (currentPlatform() === "darwin") {
      roots.push("/opt/homebrew/bin");
    }
  } else {
    const toolsRoot = NodePath.join(agentRoot, "tools");
    roots.push(
      NodePath.join(toolsRoot, "mise", "installs"),
      NodePath.join(toolsRoot, "claude"),
      NodePath.join(toolsRoot, "bin"),
      NodePath.join(toolsRoot, "avalon-tools"),
    );
  }
  return [...new Set(roots)];
}

export function buildChildToolchainPath(
  hostHome: string,
  localMode: boolean,
  agentRoot = DEFAULT_AGENT_ROOT,
): string {
  const parts: string[] = [];
  if (localMode) {
    parts.push(NodePath.dirname(process.execPath));
  }
  const miseNodeRoot = localMode
    ? NodePath.join(hostHome, ".local", "share", "mise", "installs", "node")
    : NodePath.join(agentRoot, "tools", "mise", "installs", "node");
  if (NodeFS.existsSync(miseNodeRoot)) {
    try {
      for (const entry of NodeFS.readdirSync(miseNodeRoot)) {
        const binDir = NodePath.join(miseNodeRoot, entry, "bin");
        if (NodeFS.existsSync(binDir)) parts.push(binDir);
      }
    } catch {
      // Ignore unreadable mise directory.
    }
  }
  if (!localMode) parts.push(NodePath.join(agentRoot, "tools", "bin"));
  const claudeRoot = localMode
    ? NodePath.join(hostHome, ".local", "share", "claude")
    : NodePath.join(agentRoot, "tools", "claude");
  if (NodeFS.existsSync(claudeRoot)) parts.push(claudeRoot);
  const claudeVersions = NodePath.join(claudeRoot, "versions");
  if (NodeFS.existsSync(claudeVersions)) parts.push(claudeVersions);
  const avalonTools = localMode
    ? NodePath.join(hostHome, ".t3", "avalon-tools")
    : NodePath.join(agentRoot, "tools", "avalon-tools");
  if (NodeFS.existsSync(avalonTools)) parts.push(avalonTools);
  if (localMode && currentPlatform() === "darwin" && NodeFS.existsSync("/opt/homebrew/bin")) {
    parts.push("/opt/homebrew/bin");
  }
  parts.push("/usr/local/bin", "/usr/bin", "/bin");
  return [...new Set(parts)].join(":");
}

export interface PinnedDirHandle {
  readonly fd: number;
  readonly path: string;
  readonly dev: number;
  readonly ino: number;
  readonly uid: number;
}

/**
 * Open `<parentDir>/<entryName>` once with `O_DIRECTORY | O_NOFOLLOW` so the kernel
 * refuses symlinks atomically, then verify owner and dev/ino on the open handle.
 * Returns `undefined` only when `allowMissing` is true and the entry does not exist.
 */
export function openPinnedDir(
  parentDir: string,
  entryName: string,
  options: {
    readonly allowMissing?: boolean | undefined;
    readonly requireParentOwner?: boolean | undefined;
  } = {},
): PinnedDirHandle | undefined {
  const realParent = NodeFS.realpathSync(parentDir);
  const parentStat = NodeFS.lstatSync(realParent);
  if (parentStat.isSymbolicLink() || !parentStat.isDirectory()) {
    throw new Error(`Parent directory is not a real directory: ${realParent}`);
  }
  const candidate = NodePath.join(realParent, entryName);
  const openFlags =
    NodeFS.constants.O_RDONLY | NodeFS.constants.O_DIRECTORY | NodeFS.constants.O_NOFOLLOW;
  let fd: number;
  try {
    fd = NodeFS.openSync(candidate, openFlags);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (options.allowMissing && code === "ENOENT") {
      return undefined;
    }
    if (code === "ELOOP" || code === "ENOTDIR") {
      throw new Error(`Path component is not a real directory: ${candidate}`, { cause: err });
    }
    throw err;
  }
  try {
    const handleStat = NodeFS.fstatSync(fd);
    if (!handleStat.isDirectory()) {
      throw new Error(`Opened handle is not a directory: ${candidate}`);
    }
    if (options.requireParentOwner !== false && handleStat.uid !== parentStat.uid) {
      throw new Error(`Opened directory ${candidate} owner does not match ${realParent}`);
    }
    // Verify the directory entry at candidate still matches the opened inode (no swap during open).
    const pathStat = NodeFS.lstatSync(candidate);
    if (
      pathStat.isSymbolicLink() ||
      !pathStat.isDirectory() ||
      pathStat.dev !== handleStat.dev ||
      pathStat.ino !== handleStat.ino
    ) {
      throw new Error(`Directory changed while opening: ${candidate}`);
    }
    return {
      fd,
      path: candidate,
      dev: handleStat.dev,
      ino: handleStat.ino,
      uid: handleStat.uid,
    };
  } catch (err) {
    try {
      NodeFS.closeSync(fd);
    } catch {
      // Ignore close error on failure path.
    }
    throw err;
  }
}

/**
 * Snapshot an open `O_DIRECTORY | O_NOFOLLOW` fd via `/proc/self/fd/<dirFd>/<entry>` into an
 * agent-private dir (bwrap 0.9.0 calls `realpath()` on `--ro-bind` sources, re-opening the race).
 */
export function stagePinnedDir(dirFd: number, destDir: string): void {
  NodeFS.mkdirSync(destDir, { recursive: true, mode: 0o700 });
  const entries = NodeFS.readdirSync(`/proc/self/fd/${dirFd}`);
  for (const name of entries) {
    if (name === "." || name === "..") continue;
    const entryPath = `/proc/self/fd/${dirFd}/${name}`;
    let entryFd: number;
    try {
      entryFd = NodeFS.openSync(entryPath, NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ELOOP" || code === "ENOENT") {
        // Never follow symlinks inside in/<thread>; skip vanished entries.
        continue;
      }
      throw err;
    }
    try {
      const st = NodeFS.fstatSync(entryFd);
      const target = NodePath.join(destDir, name);
      if (st.isDirectory()) {
        stagePinnedDir(entryFd, target);
      } else if (st.isFile()) {
        const outFd = NodeFS.openSync(
          target,
          NodeFS.constants.O_WRONLY | NodeFS.constants.O_CREAT | NodeFS.constants.O_TRUNC,
          0o600,
        );
        try {
          const buf = Buffer.allocUnsafe(64 * 1024);
          let bytesRead = 0;
          do {
            bytesRead = NodeFS.readSync(entryFd, buf, 0, buf.length, null);
            if (bytesRead > 0) {
              NodeFS.writeSync(outFd, buf, 0, bytesRead);
            }
          } while (bytesRead > 0);
        } finally {
          NodeFS.closeSync(outFd);
        }
      }
    } finally {
      NodeFS.closeSync(entryFd);
    }
  }
}

/**
 * Rewrite `--bind <path> <path>` / `--ro-bind <path> <path>` in the bwrap argument
 * prefix (before ` -- `) to bind from a verified source path, so bwrap never resolves
 * a caller-writable path.
 */
export function rebindMountSources(
  wrapped: string,
  bindings: ReadonlyArray<{
    readonly flag: "--bind" | "--ro-bind";
    readonly hostPath: string;
    readonly sourcePath: string;
  }>,
): string {
  const sep = " -- ";
  const sepIdx = wrapped.indexOf(sep);
  if (sepIdx === -1) {
    throw new Error("Wrapped bwrap command is missing ' -- ' separator");
  }
  let head = wrapped.slice(0, sepIdx);
  const tail = wrapped.slice(sepIdx);

  for (const { flag, hostPath, sourcePath } of bindings) {
    const candidates = [hostPath, shellQuote(hostPath)];
    let matched = false;
    for (const token of candidates) {
      const needle = `${flag} ${token} ${token}`;
      if (head.includes(needle)) {
        head = head.replaceAll(needle, `${flag} ${shellQuote(sourcePath)} ${token}`);
        matched = true;
      }
    }
    if (!matched) {
      // Mounts omitted from srt's allowRead (such as in/<thread>) are injected directly
      // right before `--` so srt never re-resolves the path on disk.
      head = `${head} ${flag} ${shellQuote(sourcePath)} ${shellQuote(hostPath)}`;
    }
  }
  return `${head}${tail}`;
}

/**
 * Resolve `in/<thread>` safely: reject symlinks, verify the resolved path is
 * directly inside `realpath(inRoot)` with matching owner, and return `undefined`
 * when the thread has no input folder.
 */
export function resolveInThreadDir(inRoot: string, thread: string): string | undefined {
  const handle = openPinnedDir(inRoot, thread, { allowMissing: true });
  if (handle === undefined) return undefined;
  try {
    return handle.path;
  } finally {
    NodeFS.closeSync(handle.fd);
  }
}

export function validateRunRequest(
  raw: unknown,
  options: {
    readonly agentRoot: string;
    readonly allowedExecutableRoots: ReadonlyArray<string>;
  },
): RunRequest {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("Request must be a JSON object");
  }
  const obj = raw as Record<string, unknown>;
  if (obj.type !== "request") throw new Error("Request type must be 'request'");
  const kind = obj.kind;
  if (kind !== "run" && kind !== "selftest") {
    throw new Error("Request kind must be 'run' or 'selftest'");
  }
  const thread = obj.thread;
  const run = obj.run;
  if (typeof thread !== "string" || !SAFE_ID_PATTERN.test(thread)) {
    throw new Error("Invalid thread id");
  }
  if (typeof run !== "string" || !SAFE_ID_PATTERN.test(run)) {
    throw new Error("Invalid run id");
  }
  if (!isAgentProviderId(obj.provider)) {
    throw new Error(`Unknown provider: ${String(obj.provider)}`);
  }

  const internetRaw = obj.internet;
  if (typeof internetRaw !== "object" || internetRaw === null || Array.isArray(internetRaw)) {
    throw new Error("Invalid internet policy");
  }
  const internetObj = internetRaw as Record<string, unknown>;
  const mode = internetObj.mode;
  if (mode !== "full" && mode !== "trusted" && mode !== "none") {
    throw new Error(`Invalid internet mode: ${String(mode)}`);
  }
  if (!Array.isArray(internetObj.trusted)) {
    throw new Error("internet.trusted must be an array");
  }
  const trusted: string[] = [];
  for (const entry of internetObj.trusted) {
    if (typeof entry !== "string") throw new Error("internet.trusted entries must be strings");
    const check = validateTrustedDomain(entry, checkTrustedEntryWithSrt);
    if (!check.ok) {
      throw new Error(`Invalid trusted domain '${entry}': ${check.reason}`);
    }
    trusted.push(entry);
  }

  const envRaw = obj.env;
  const env: Record<string, string> = {};
  if (envRaw !== undefined) {
    if (typeof envRaw !== "object" || envRaw === null || Array.isArray(envRaw)) {
      throw new Error("env must be a string map");
    }
    for (const [k, v] of Object.entries(envRaw as Record<string, unknown>)) {
      if (!SAFE_ENV_KEY_PATTERN.test(k)) throw new Error(`Invalid env key: ${k}`);
      if (typeof v !== "string" || v.includes("\0")) {
        throw new Error(`Invalid env value for ${k}`);
      }
      env[k] = v;
    }
  }

  let argv: string[] = [];
  if (kind === "run") {
    if (!Array.isArray(obj.argv) || obj.argv.length === 0) {
      throw new Error("argv must be a non-empty array");
    }
    if (obj.argv.length > MAX_ARGV_ENTRIES) {
      throw new Error(
        `argv has ${obj.argv.length} entries; at most ${MAX_ARGV_ENTRIES} are accepted`,
      );
    }
    for (const item of obj.argv) {
      if (typeof item !== "string" || item.includes("\0")) {
        throw new Error("argv entries must be strings without NUL");
      }
      argv.push(item);
    }
    if (!isAllowedExecutable(argv[0]!, options.allowedExecutableRoots)) {
      throw new Error(`Executable not allowed: ${argv[0]}`);
    }
  } else {
    argv = [SELFTEST_SH];
  }

  const cwd = obj.cwd;
  if (typeof cwd !== "string" || !NodePath.isAbsolute(cwd) || cwd.includes("\0")) {
    throw new Error("cwd must be an absolute path");
  }
  const workRoot = NodePath.join(options.agentRoot, "work");
  const normalizedCwd = NodePath.resolve(cwd);
  const threadWork = NodePath.join(workRoot, thread);
  const underThread =
    normalizedCwd === threadWork || normalizedCwd.startsWith(`${threadWork}${NodePath.sep}`);
  if (!underThread) {
    throw new Error(`cwd ${normalizedCwd} must sit under ${threadWork}`);
  }

  let selftest: RunRequest["selftest"];
  if (kind === "selftest" && obj.selftest !== undefined) {
    if (typeof obj.selftest !== "object" || obj.selftest === null || Array.isArray(obj.selftest)) {
      throw new Error("selftest options must be an object");
    }
    const st = obj.selftest as Record<string, unknown>;
    if (
      typeof st.forbiddenPort !== "number" ||
      !Number.isInteger(st.forbiddenPort) ||
      st.forbiddenPort < 1 ||
      st.forbiddenPort > 65535
    ) {
      throw new Error("selftest.forbiddenPort must be a valid TCP port");
    }
    selftest = {
      forbiddenPort: st.forbiddenPort,
      hostIp: typeof st.hostIp === "string" ? st.hostIp : undefined,
      hostCanaryPath: typeof st.hostCanaryPath === "string" ? st.hostCanaryPath : undefined,
      onlineCheckUrl: typeof st.onlineCheckUrl === "string" ? st.onlineCheckUrl : undefined,
      skipOnline: st.skipOnline === true,
    };
  }

  let credentials: RunRequest["credentials"];
  if (obj.credentials !== undefined) {
    const raw = obj.credentials;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      throw new Error("credentials must be an object");
    }
    const github = (raw as Record<string, unknown>).github;
    if (github !== undefined && typeof github !== "boolean") {
      throw new Error("credentials.github must be true or false");
    }
    credentials = { github: github === true };
  }

  return {
    type: "request",
    kind,
    thread,
    run,
    argv,
    cwd: normalizedCwd,
    env,
    internet: { mode, trusted },
    provider: obj.provider,
    credentials,
    selftest,
  };
}

export interface BuildSandboxConfigInput {
  readonly platform: NodeJS.Platform;
  readonly localMode: boolean;
  readonly agentRoot: string;
  readonly hostHome: string;
  readonly workDir: string;
  readonly homeDir: string;
  readonly inThreadDir: string | undefined;
  readonly mcpPort: number;
  readonly internet: RunRequest["internet"];
  readonly provider: RunRequest["provider"];
  readonly runTmpDir?: string | undefined;
  readonly bwrapPath?: string | undefined;
  readonly extraAllowRead?: ReadonlyArray<string>;
}

/**
 * If a denyRead root is an ancestor of `runTmpDir`, denying the root directly mounts a tmpfs
 * over `srt`'s earlier `--bind <httpSocketPath>` (critique M2). Split the deny into every
 * sibling entry along the path down to `runTmpDir` so all other files remain hidden while
 * `runTmpDir` stays visible (and read-only via `--ro-bind / /`).
 */
function expandDenyAvoidingRunnerTmp(denyDir: string, runTmpDir: string | undefined): string[] {
  if (!runTmpDir) return [denyDir];
  const normDeny = NodePath.resolve(denyDir);
  const normTmp = NodePath.resolve(runTmpDir);
  if (normTmp === normDeny) return [];
  if (!normTmp.startsWith(`${normDeny}${NodePath.sep}`)) return [denyDir];

  const result: string[] = [];
  let cursor = normDeny;
  const relParts = NodePath.relative(normDeny, normTmp).split(NodePath.sep).filter(Boolean);
  for (const keep of relParts) {
    try {
      for (const entry of NodeFS.readdirSync(cursor)) {
        if (entry === keep) continue;
        result.push(NodePath.join(cursor, entry));
      }
    } catch {
      // Directory unreadable; skip expansion at this level.
    }
    cursor = NodePath.join(cursor, keep);
  }
  return result;
}

/** Sensitive user credential and config paths denied in macOS `--local` Seatbelt sandboxes. */
export const DARWIN_LOCAL_DENY_READ_PATHS: ReadonlyArray<ReadonlyArray<string>> = [
  [".t3"],
  [".kin"],
  [".ssh"],
  [".aws"],
  [".gnupg"],
  [".kube"],
  [".docker"],
  [".azure"],
  [".terraform.d"],
  [".git-credentials"],
  [".netrc"],
  [".npmrc"],
  [".pypirc"],
  [".vault-token"],
  [".codex", "auth.json"],
  [".gemini"],
  [".config", "avalon"],
  [".config", "gh"],
  [".config", "gcloud"],
  [".config", "opencode"],
  [".local", "share", "opencode", "auth.json"],
  ["Library", "Keychains"],
  ["Library", "Application Support", "Google"],
  ["Library", "Application Support", "Firefox", "Profiles"],
];

export function buildSandboxConfig(input: BuildSandboxConfigInput): SandboxRuntimeConfig {
  const isLinux = input.platform === "linux";
  const workRoot = NodePath.join(input.agentRoot, "work");
  const homesRoot = NodePath.join(input.agentRoot, "homes");
  const inRoot = NodePath.join(input.agentRoot, "in");

  // Never put runner's TMPDIR (/tmp/avalon-runner) in denyRead (critique M2): srt mounts
  // its bridge sockets before fsArgs, so denying it hides the sockets behind a tmpfs.
  const rawDenyRead: string[] = [workRoot, homesRoot, inRoot, "/etc/avalon-agent"];
  if (input.localMode && isLinux) {
    rawDenyRead.push("/home", "/root", "/run");
    if (
      input.hostHome &&
      !input.hostHome.startsWith("/home/") &&
      !input.hostHome.startsWith("/root/") &&
      input.hostHome !== "/home" &&
      input.hostHome !== "/root"
    ) {
      rawDenyRead.push(input.hostHome);
    }
  } else if (input.localMode && input.platform === "darwin" && input.hostHome) {
    for (const rel of DARWIN_LOCAL_DENY_READ_PATHS) {
      rawDenyRead.push(NodePath.join(input.hostHome, ...rel));
    }
  }

  // Linux local mode keeps the runner's folder under homes/ and lets each run back into its own
  // alone: its sockets and staged inputs are hidden from every other run.
  const ownTmpUnderHomes = input.localMode && isLinux && input.runTmpDir !== undefined;
  const denyRead: string[] = [];
  for (const entry of rawDenyRead) {
    const expanded = ownTmpUnderHomes
      ? [entry]
      : expandDenyAvoidingRunnerTmp(entry, input.runTmpDir);
    for (const path of expanded) denyRead.push(path);
  }

  const allowRead: string[] = [input.workDir, input.homeDir];
  if (ownTmpUnderHomes) allowRead.push(input.runTmpDir!);
  if (input.inThreadDir !== undefined) {
    allowRead.push(input.inThreadDir);
  }
  if (input.localMode && isLinux) {
    allowRead.push(AGENT_DIR);
    allowRead.push(NodePath.dirname(process.execPath));
    for (const rel of [
      NodePath.join(".local", "share", "mise", "installs"),
      NodePath.join(".local", "share", "claude"),
      NodePath.join(".t3", "avalon-tools"),
      NodePath.join(".local", "share", "fonts"),
    ]) {
      const candidate = NodePath.join(input.hostHome, rel);
      if (NodeFS.existsSync(candidate)) allowRead.push(candidate);
    }
    // Keep DNS resolution working when /run is hidden in --local mode.
    for (const resolveFile of [
      "/run/systemd/resolve/stub-resolv.conf",
      "/run/systemd/resolve/resolv.conf",
    ]) {
      if (NodeFS.existsSync(resolveFile)) allowRead.push(resolveFile);
    }
  }
  if (input.extraAllowRead) {
    for (const p of input.extraAllowRead) allowRead.push(p);
  }

  const baseAllowed =
    input.internet.mode === "full"
      ? []
      : input.internet.mode === "trusted"
        ? [...providerHosts(input.provider), ...input.internet.trusted]
        : [...providerHosts(input.provider)];

  // On Linux, MCP goes through the direct Unix-socket bridge (critique #1), so
  // 127.0.0.1:<port> is NOT added to allowedDomains. macOS has no private loopback (B2.4).
  const allowedDomains =
    !isLinux && input.mcpPort > 0
      ? [`127.0.0.1:${input.mcpPort}`, ...baseAllowed]
      : [...baseAllowed];

  return {
    network: {
      allowedDomains: [...new Set(allowedDomains)],
      deniedDomains: [],
      strictAllowlist: input.internet.mode !== "full",
      allowAllUnixSockets: isLinux,
      allowLocalBinding: false,
      deniedResolvedAddresses: [...DENIED_RESOLVED_ADDRESSES],
    },
    filesystem: {
      denyRead: [...new Set(denyRead)],
      allowRead: [...new Set(allowRead)],
      allowWrite: [input.workDir, input.homeDir],
      denyWrite: [],
      // Critique M8: agent owns its clone; allowing .git/config enables git remote/config.
      allowGitConfig: true,
    },
    enableWeakerNestedSandbox: false,
    allowNestedUserNamespaces: false,
    bwrapPath:
      isLinux && input.bwrapPath && NodePath.isAbsolute(input.bwrapPath)
        ? input.bwrapPath
        : undefined,
    javaAgentJarPath: NodeFS.existsSync(JAVA_AGENT_JAR) ? JAVA_AGENT_JAR : undefined,
  };
}

function readOwnCgroupOomKills(): number | undefined {
  try {
    const cg = NodeFS.readFileSync("/proc/self/cgroup", "utf8");
    const match = /^0::(.*)$/m.exec(cg);
    const relPath = match?.[1]?.trim();
    if (!relPath) return undefined;
    const events = NodeFS.readFileSync(
      NodePath.join("/sys/fs/cgroup", relPath, "memory.events"),
      "utf8",
    );
    const oom = /^oom_kill (\d+)$/m.exec(events);
    return oom ? Number(oom[1]) : undefined;
  } catch {
    return undefined;
  }
}

function createRunnerTmpDir(preferredBase: string): string {
  const resolved = NodePath.resolve(preferredBase);
  NodeFS.mkdirSync(resolved, { recursive: true, mode: 0o700 });
  NodeFS.chmodSync(resolved, 0o700);
  const candidate = NodeFS.mkdtempSync(NodePath.join(resolved, "r-"));
  NodeFS.chmodSync(candidate, 0o700);
  // Unix socket paths are limited to 108 bytes on Linux (SUN_LEN); fall back to /tmp if needed.
  if (NodePath.join(candidate, "mcp.sock").length >= 100) {
    NodeFS.rmSync(candidate, { recursive: true, force: true });
    const shortDir = NodeFS.mkdtempSync("/tmp/kr-");
    NodeFS.chmodSync(shortDir, 0o700);
    return shortDir;
  }
  return candidate;
}

/** srt's bridge sockets in the runner's folder are named in at most 34 bytes; Linux allows 107. */
const LONGEST_SOCKET_NAME_BYTES = 34;

/** Linux local mode: a folder under homes/, which every other run's sandbox hides. */
function createHiddenRunnerTmpDir(homesRoot: string): string {
  NodeFS.mkdirSync(homesRoot, { recursive: true, mode: 0o700 });
  const dir = NodeFS.mkdtempSync(NodePath.join(homesRoot, "t-"));
  if (dir.length + 1 + LONGEST_SOCKET_NAME_BYTES > 107) {
    NodeFS.rmdirSync(dir);
    throw new Error(
      `The agent folder ${homesRoot} is too long a path for the run's sockets; set AVALON_AGENT_ROOT to a shorter one`,
    );
  }
  return dir;
}

async function startHostMcpBridge(
  mcpSockPath: string,
  mcpPort: number,
  cleanEnv: NodeJS.ProcessEnv,
): Promise<NodeChildProcess.ChildProcess> {
  const socatBin = NodeFS.existsSync("/usr/bin/socat") ? "/usr/bin/socat" : "socat";
  const child = NodeChildProcess.spawn(
    socatBin,
    [`UNIX-LISTEN:${mcpSockPath},fork,mode=0600`, `TCP:127.0.0.1:${mcpPort}`],
    {
      stdio: "ignore",
      env: cleanEnv,
    },
  );
  let exited = false;
  child.once("exit", () => {
    exited = true;
  });
  for (let i = 0; i < 100; i++) {
    if (exited) {
      throw new Error(`Host MCP bridge socat exited early for port ${mcpPort}`);
    }
    if (NodeFS.existsSync(mcpSockPath)) {
      return child;
    }
    await sleepMs(20);
  }
  child.kill("SIGKILL");
  throw new Error(`Timed out waiting for host MCP bridge socket ${mcpSockPath}`);
}

/** A folder the runner writes into by handle, so swapping its path for a link moves nothing. */
export interface DirHandle {
  readonly fd: number;
  readonly path: string;
}

const O_DIR_NOFOLLOW =
  NodeFS.constants.O_RDONLY | NodeFS.constants.O_DIRECTORY | NodeFS.constants.O_NOFOLLOW;

/** Opens a folder for writing into by handle; refuses a link. */
export function openDirHandle(dirPath: string): DirHandle {
  return { fd: NodeFS.openSync(dirPath, O_DIR_NOFOLLOW), path: dirPath };
}

/** Linux resolves `/proc/self/fd/<n>/<name>` inside the held folder; elsewhere the runner is its own user. */
function entryIn(dir: DirHandle, name: string): string {
  if (name === "" || name === "." || name === ".." || name.includes("/") || name.includes("\0")) {
    throw new Error(`Not a plain entry name: ${JSON.stringify(name)}`);
  }
  return currentPlatform() === "linux"
    ? `/proc/self/fd/${dir.fd}/${name}`
    : NodePath.join(dir.path, name);
}

/** Creates a file inside the held folder: never an existing file, never through a link, 0600. */
export function writeNewFileIn(dir: DirHandle, name: string, content: string): void {
  const fd = NodeFS.openSync(
    entryIn(dir, name),
    NodeFS.constants.O_WRONLY |
      NodeFS.constants.O_CREAT |
      NodeFS.constants.O_EXCL |
      NodeFS.constants.O_NOFOLLOW,
    0o600,
  );
  try {
    NodeFS.writeFileSync(fd, content);
  } finally {
    NodeFS.closeSync(fd);
  }
}

/** Creates a new folder inside the held folder (never an existing one) and holds it. */
export function makeDirIn(dir: DirHandle, name: string): DirHandle {
  NodeFS.mkdirSync(entryIn(dir, name), { mode: 0o700 });
  return {
    fd: NodeFS.openSync(entryIn(dir, name), O_DIR_NOFOLLOW),
    path: NodePath.join(dir.path, name),
  };
}

function realPathIfThere(target: string): string {
  try {
    return NodeFS.realpathSync(target);
  } catch {
    return target;
  }
}

function closeDirHandle(dir: DirHandle | undefined): void {
  if (dir === undefined) return;
  try {
    NodeFS.closeSync(dir.fd);
  } catch {
    // Already closed.
  }
}

/** Linux's O_PATH: a handle on a folder itself, open even when the folder is mode 000. */
const O_PATH_LINUX = 0o10000000;
/** Deeper than this, a folder is moved up to the top before it's emptied: one handle per level. */
const REMOVE_DEPTH = 64;

/**
 * Removes a run's folder even when the run locked parts of it (`chmod 000`) or nests it past
 * PATH_MAX. On Linux every step goes through a held handle (`/proc/self/fd/<n>/<name>`), so a
 * process swapping a folder for a link mid-removal moves nothing outside: a link is unlinked,
 * never followed, and only the held folder's own mode is changed.
 */
export function removeTree(target: string): void {
  if (currentPlatform() !== "linux") {
    removeTreeByPath(target);
    return;
  }
  let top: number;
  try {
    top = NodeFS.openSync(target, O_PATH_LINUX | O_DIR_NOFOLLOW);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    throw err;
  }
  try {
    let moved = 0;
    const deepName = () => `.avalon-deep-${moved++}`;
    let left = emptyHeldDir(top, 0, deepName, top);
    for (let pass = 1; left > 0; pass++) {
      // A pass per folder moved up, plus a few: more means something keeps filling it.
      if (pass > moved + 3) throw new Error(`${target} keeps filling up while it's removed`);
      left = emptyHeldDir(top, 0, deepName, top);
    }
  } finally {
    NodeFS.closeSync(top);
  }
  NodeFS.rmdirSync(target);
}

/** Empties the folder `held` (an O_PATH handle); returns how many entries were still there. */
function emptyHeldDir(held: number, depth: number, deepName: () => string, top: number): number {
  const at = (fd: number, name?: string) =>
    name === undefined ? `/proc/self/fd/${fd}` : `/proc/self/fd/${fd}/${name}`;
  // chmod through the handle's own link changes the held folder, whatever its name is now.
  NodeFS.chmodSync(at(held), 0o700);
  const dir = NodeFS.openSync(at(held), NodeFS.constants.O_RDONLY | NodeFS.constants.O_DIRECTORY);
  try {
    const names = NodeFS.readdirSync(at(dir));
    for (const name of names) {
      const entry = at(dir, name);
      let child: number;
      try {
        child = NodeFS.openSync(entry, O_PATH_LINUX | O_DIR_NOFOLLOW);
      } catch {
        // A file, a link, a socket, or gone: unlink never follows a link.
        try {
          NodeFS.unlinkSync(entry);
        } catch {
          // Gone already, or swapped for a folder: the next pass sees it.
        }
        continue;
      }
      try {
        if (depth >= REMOVE_DEPTH) {
          // Moving a folder to a new parent rewrites its "..": it must be writable first.
          NodeFS.chmodSync(at(child), 0o700);
          NodeFS.renameSync(entry, at(top, deepName()));
          continue;
        }
        emptyHeldDir(child, depth + 1, deepName, top);
      } finally {
        NodeFS.closeSync(child);
      }
      try {
        NodeFS.rmdirSync(entry);
      } catch {
        // Refilled or swapped meanwhile: the next pass sees it.
      }
    }
    return NodeFS.readdirSync(at(dir)).length;
  } finally {
    NodeFS.closeSync(dir);
  }
}

/** Elsewhere Node has no handle-relative calls: no mode is changed, so a swapped link moves no mode. */
function removeTreeByPath(target: string): void {
  NodeFS.rmSync(target, { recursive: true, force: true });
}

function writeChildEnvFile(
  home: DirHandle,
  requestEnv: Readonly<Record<string, string>>,
  enforcedEnv: Readonly<Record<string, string>>,
): string {
  const lines: string[] = [];
  for (const [key, value] of Object.entries(requestEnv)) {
    if (RESERVED_CHILD_ENV_KEYS.has(key)) continue;
    lines.push(`export ${key}=${shellQuote(value)}`);
  }
  for (const [key, value] of Object.entries(enforcedEnv)) {
    lines.push(`export ${key}=${shellQuote(value)}`);
  }
  writeNewFileIn(home, ".avalon-env.sh", `${lines.join("\n")}\n`);
  return NodePath.join(home.path, ".avalon-env.sh");
}

/**
 * One file per argument, read back by inside.sh into "$@": no argument is ever joined into a
 * command string or parsed by a shell, and none shows on the host's command lines.
 */
function writeArgvDir(home: DirHandle, argv: ReadonlyArray<string>): string {
  const argvDir = makeDirIn(home, ".avalon-argv");
  try {
    argv.forEach((arg, index) => writeNewFileIn(argvDir, String(index).padStart(6, "0"), arg));
  } finally {
    closeDirHandle(argvDir);
  }
  return argvDir.path;
}

function parseMcpPort(raw: string | undefined): number {
  if (!raw || raw.trim() === "") return 0;
  if (!/^\d+$/.test(raw.trim())) {
    throw new Error(`Invalid AVALON_MCP_PORT: ${raw}`);
  }
  const port = Number(raw.trim());
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`AVALON_MCP_PORT out of range: ${raw}`);
  }
  return port;
}

interface ExecutionCallbacks {
  readonly onStarted?: (pid: number) => void;
  readonly onStdout?: (chunk: Buffer) => void;
  readonly onStderr?: (chunk: Buffer) => void;
  readonly inheritStdio?: boolean;
  readonly attachStdin?: (write: (chunk: Buffer) => void, end: () => void) => void;
  readonly attachControl?: (signalChild: (sig: NodeJS.Signals) => void) => void;
  /** The run's own result, reported before clean-up starts. */
  readonly onExit?: (result: ExecutionResult) => void;
}

export interface ExecutionResult {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly oomKilled: boolean;
}

export async function executeRequest(
  req: RunRequest,
  options: {
    readonly localMode: boolean;
    readonly agentRoot: string;
    readonly hostHome: string;
    readonly mcpPort: number;
    readonly bwrapVersion: string;
    readonly bwrapBin?: string | undefined;
    /** Set by SIGTERM or the client leaving, at any moment: before, during or after setup. */
    readonly abort?: AbortSignal | undefined;
  },
  callbacks: ExecutionCallbacks,
): Promise<ExecutionResult> {
  const platform = currentPlatform();
  const isLinux = platform === "linux";

  // Resolved once: every rule the sandbox gets names the real folders, whatever links lead there.
  const agentRoot = realPathIfThere(options.agentRoot);
  const workRoot = NodePath.join(agentRoot, "work");
  const homesRoot = NodePath.join(agentRoot, "homes");
  const inRoot = NodePath.join(agentRoot, "in");
  const workDir = NodePath.join(workRoot, req.thread);

  // Every clean-up step runs, last registered first; a failing step is logged, never thrown, so
  // it can neither stop the others nor replace the run's own result.
  const cleanUps: Array<{ readonly label: string; readonly step: () => void | Promise<void> }> = [];
  const atCleanUp = (label: string, step: () => void | Promise<void>): void => {
    cleanUps.push({ label, step });
  };

  let child: NodeChildProcess.ChildProcess | undefined;
  const aborted = () => options.abort?.aborted === true;
  const abortedResult: ExecutionResult = { code: null, signal: "SIGTERM", oomKilled: false };
  const runAborted = new Error("the run was stopped before it started");
  // Lets a SIGTERM or a closed socket that is already waiting run its handler, then checks.
  const stopIfAborted = async (): Promise<void> => {
    await new Promise<void>((resolve) => setImmediate(resolve));
    if (aborted()) throw runAborted;
  };
  const terminateChild = async (): Promise<void> => {
    if (!child || child.pid === undefined || child.exitCode !== null || child.signalCode !== null) {
      return;
    }
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      try {
        child.kill("SIGTERM");
      } catch {
        // Already exited.
      }
    }
    for (let i = 0; i < 25; i++) {
      if (child.exitCode !== null || child.signalCode !== null) return;
      await sleepMs(20);
    }
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      try {
        child.kill("SIGKILL");
      } catch {
        // Already exited.
      }
    }
  };

  try {
    await stopIfAborted();
    NodeFS.mkdirSync(workRoot, { recursive: true, mode: 0o700 });
    try {
      NodeFS.mkdirSync(workDir, { mode: 0o700 });
    } catch (err) {
      // Another run of this thread may have made it first; openPinnedDir checks what is there.
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    const workPin = openPinnedDir(workRoot, req.thread)!;
    NodeFS.closeSync(workPin.fd);
    const realWorkDir = workPin.path;
    // Entered inside the sandbox (inside.sh): resolving it out here could follow a link that
    // another run of this thread swaps in before the run starts.
    const askedWorkDir = NodePath.join(options.agentRoot, "work", req.thread);
    const cwdInWork = NodePath.join(realWorkDir, NodePath.relative(askedWorkDir, req.cwd));

    let inPin: PinnedDirHandle | undefined;
    if (NodeFS.existsSync(inRoot)) {
      inPin = openPinnedDir(inRoot, req.thread, { allowMissing: true });
      if (inPin !== undefined) {
        const held = inPin;
        atCleanUp("close in/<thread>", () => NodeFS.closeSync(held.fd));
      }
    }

    const preferredTmp = process.env.TMPDIR || "/tmp/avalon-runner";
    const runTmpDir =
      options.localMode && isLinux
        ? createHiddenRunnerTmpDir(homesRoot)
        : createRunnerTmpDir(preferredTmp);
    atCleanUp("remove the runner's temporary folder", () => removeTree(runTmpDir));
    const mcpSockPath = NodePath.join(runTmpDir, "mcp.sock");

    // The launch's own home. Under the unit it sits in the instance's private /tmp, which no other
    // run can see and systemd removes when the instance stops, however it stops. In local mode,
    // a fresh folder under homes/, which every sandbox sees only as its own.
    let homePath: string;
    if (options.localMode) {
      NodeFS.mkdirSync(homesRoot, { recursive: true, mode: 0o700 });
      homePath = NodeFS.mkdtempSync(NodePath.join(homesRoot, `${req.run}-`));
    } else {
      homePath = NodePath.join(runTmpDir, "home");
      NodeFS.mkdirSync(homePath, { mode: 0o700 });
    }
    atCleanUp("remove the run's home", () => removeTree(homePath));
    // Its real path: the sandbox binds real paths, and the agent root may sit behind a link.
    homePath = NodeFS.realpathSync(homePath);
    const home = openDirHandle(homePath);
    atCleanUp("close the run's home", () => closeDirHandle(home));
    const homeTmp = makeDirIn(home, "tmp");
    closeDirHandle(homeTmp);
    const homeDir = home.path;
    const homeTmpDir = homeTmp.path;

    // A temporary peer folder made as the agent user (H1) proves cross-run isolation.
    let selftestPeerFile: string | undefined;
    if (req.kind === "selftest") {
      const peerDir = NodeFS.mkdtempSync(NodePath.join(workRoot, ".selftest-peer-"));
      atCleanUp("remove the self-test peer folder", () => removeTree(peerDir));
      const peer = openDirHandle(peerDir);
      try {
        writeNewFileIn(peer, "canary", "peer-run-secret\n");
      } finally {
        closeDirHandle(peer);
      }
      selftestPeerFile = NodePath.join(peerDir, "canary");
    }

    const savedTmpdir = process.env.TMPDIR;
    const savedClaudeTmpdir = process.env.CLAUDE_CODE_TMPDIR;
    process.env.TMPDIR = runTmpDir;
    process.env.CLAUDE_CODE_TMPDIR = homeTmpDir;
    atCleanUp("restore the runner's environment", () => {
      if (savedTmpdir === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = savedTmpdir;
      if (savedClaudeTmpdir === undefined) delete process.env.CLAUDE_CODE_TMPDIR;
      else process.env.CLAUDE_CODE_TMPDIR = savedClaudeTmpdir;
    });

    const cleanHostEnv: NodeJS.ProcessEnv = {
      PATH: "/usr/bin:/bin",
      TMPDIR: runTmpDir,
      HOME: homeDir,
    };

    if (isLinux && options.mcpPort > 0) {
      const bridge = await startHostMcpBridge(mcpSockPath, options.mcpPort, cleanHostEnv);
      atCleanUp("stop the MCP bridge", () => {
        if (bridge.exitCode === null) bridge.kill("SIGTERM");
      });
    }

    // Linux only: the run's own loopback is private, so only this run reaches the proxy. Elsewhere
    // the run's own provider's sign-ins pass in as they are. Other providers' sign-ins never do,
    // and a GitHub token only when the request names it.
    const credentialPort = isLinux ? credentialProxyPort(options.mcpPort) : 0;
    const credentialPlan = isLinux
      ? planCredentials({
          env: req.env,
          provider: req.provider,
          github: req.credentials?.github === true,
          proxyPort: credentialPort,
        })
      : undefined;
    const withheldKeys =
      credentialPlan?.withheldKeys ??
      foreignSecretKeys(req.provider, req.credentials?.github === true);
    let credentialSockPath: string | undefined;
    if (credentialPlan !== undefined && credentialPlan.bindings.length > 0) {
      const proxy = await startCredentialProxy({
        socketDir: runTmpDir,
        bindings: credentialPlan.bindings,
        onRefused: (reason) =>
          process.stderr.write(
            `[avalon-agent] run=${req.run} credential proxy refused: ${reason}\n`,
          ),
      });
      atCleanUp("stop the credential proxy", () => proxy.close());
      credentialSockPath = proxy.socketPath;
    }
    await stopIfAborted();

    const hostNames = hostNamesForMachine(NodeOS.hostname());
    const extraAllowRead: string[] = [];
    if (options.localMode && isLinux) {
      const execDir = NodePath.dirname(req.argv[0]!);
      if (execDir.startsWith("/home/") || execDir.startsWith("/root/")) {
        extraAllowRead.push(execDir);
      }
    }

    const config = buildSandboxConfig({
      platform,
      localMode: options.localMode,
      agentRoot,
      hostHome: options.hostHome,
      workDir: realWorkDir,
      homeDir,
      // On Linux, in/<thread> is mounted from a copy staged through its O_NOFOLLOW handle below,
      // so neither srt nor bwrap ever resolves the avalon-writable path.
      inThreadDir: isLinux ? undefined : inPin?.path,
      mcpPort: options.mcpPort,
      internet: req.internet,
      provider: req.provider,
      runTmpDir,
      bwrapPath: options.bwrapBin,
      extraAllowRead,
    });

    const askCallback =
      req.internet.mode === "full"
        ? async (params: { host: string; port: number | undefined }) => {
            const verdict = decide(params, { hostNames });
            if (verdict !== true) {
              process.stderr.write(
                `[avalon-agent] run=${req.run} denied ${params.host}:${params.port ?? "?"} (${verdict.reason})\n`,
              );
              return { allow: false as const, reason: verdict.reason };
            }
            return true;
          }
        : undefined;

    await SandboxManager.initialize(config, askCallback, false);
    atCleanUp("reset the sandbox runtime", async () => {
      try {
        SandboxManager.cleanupAfterCommand();
      } finally {
        await SandboxManager.reset();
      }
    });
    await stopIfAborted();

    const enforcedEnv: Record<string, string> = {
      HOME: homeDir,
      TMPDIR: homeTmpDir,
      PATH: buildChildToolchainPath(options.hostHome, options.localMode, agentRoot),
      LANG: "C.UTF-8",
      DISABLE_AUTOUPDATER: "1",
      NODE_USE_ENV_PROXY: "1",
    };
    if (req.kind === "selftest") {
      enforcedEnv.SELFTEST_BWRAP_VERSION = options.bwrapVersion;
      enforcedEnv.SELFTEST_AGENT_DIR = AGENT_DIR;
      enforcedEnv.SELFTEST_RUNNER_TMP = runTmpDir;
      enforcedEnv.SELFTEST_MCP_PORT = String(options.mcpPort);
      enforcedEnv.SELFTEST_HOSTNAME = NodeOS.hostname();
      if (selftestPeerFile) enforcedEnv.SELFTEST_OTHER_RUN_FILE = selftestPeerFile;
      if (req.selftest) {
        enforcedEnv.SELFTEST_FORBIDDEN_PORT = String(req.selftest.forbiddenPort);
        if (req.selftest.hostIp) enforcedEnv.SELFTEST_HOST_IP = req.selftest.hostIp;
        if (req.selftest.hostCanaryPath) {
          enforcedEnv.SELFTEST_HOST_CANARY = req.selftest.hostCanaryPath;
        }
        if (req.selftest.onlineCheckUrl) {
          enforcedEnv.SELFTEST_ONLINE_URL = req.selftest.onlineCheckUrl;
        }
        if (req.selftest.skipOnline) enforcedEnv.SELFTEST_SKIP_ONLINE = "1";
      }
    }
    const childRequestEnv = Object.fromEntries(
      Object.entries(req.env).filter(([key]) => !withheldKeys.has(key)),
    );
    const childEnvFile = writeChildEnvFile(home, childRequestEnv, {
      ...credentialPlan?.childEnv,
      ...enforcedEnv,
    });
    const argvDir = writeArgvDir(home, req.argv);

    const innerAssignments = [
      `AVALON_CHILD_ENV_FILE=${shellQuote(childEnvFile)}`,
      `AVALON_ARGV_DIR=${shellQuote(argvDir)}`,
      `AVALON_WORK_DIR=${shellQuote(realWorkDir)}`,
      `AVALON_CWD=${shellQuote(cwdInWork)}`,
      ...(isLinux && options.mcpPort > 0
        ? [
            `AVALON_MCP_PORT=${shellQuote(String(options.mcpPort))}`,
            `AVALON_MCP_SOCK=${shellQuote(mcpSockPath)}`,
          ]
        : []),
      ...(credentialSockPath !== undefined
        ? [
            `AVALON_CRED_PORT=${shellQuote(String(credentialPort))}`,
            `AVALON_CRED_SOCK=${shellQuote(credentialSockPath)}`,
          ]
        : []),
      ...(!isLinux ? ["AVALON_CLEAR_NO_PROXY=1"] : []),
    ];
    const innerCommand = `${innerAssignments.join(" ")} exec ${shellQuote(INSIDE_SH)}`;

    const wrapped = await SandboxManager.wrapWithSandbox(
      innerCommand,
      "/bin/sh",
      undefined,
      undefined,
      {
        commandId: `${req.run}-${NodeCrypto.randomBytes(12).toString("base64url")}`,
      },
    );

    // work/ binds by path: only this uid renames in it, and a passed fd would hand the command
    // a host folder handle (bwrap 0.9.0 re-resolves /proc/self/fd sources anyway).
    // in/<thread>, which avalon can rename, is copied through its O_NOFOLLOW handle and bound.
    let spawnCommand = wrapped;
    const baseStdio: Array<"inherit" | "pipe"> = callbacks.inheritStdio
      ? ["inherit", "inherit", "inherit"]
      : ["pipe", "pipe", "pipe"];
    if (isLinux && inPin !== undefined) {
      const stagedInDir = NodePath.join(runTmpDir, "in-stage");
      stagePinnedDir(inPin.fd, stagedInDir);
      spawnCommand = rebindMountSources(wrapped, [
        { flag: "--ro-bind", hostPath: inPin.path, sourcePath: stagedInDir },
      ]);
    }

    const beforeOom = isLinux ? readOwnCgroupOomKills() : undefined;
    await stopIfAborted();

    atCleanUp("stop the run's processes", terminateChild);
    // Spawn bwrap with ONLY cleanHostEnv so request env (LD_PRELOAD, BASH_ENV, etc.)
    // never reaches bwrap itself before --unshare-net (critique #2).
    const spawned = NodeChildProcess.spawn("/bin/sh", ["-c", spawnCommand], {
      // The folder's own mount point: no run can rename or swap it from inside a sandbox.
      cwd: realWorkDir,
      env: cleanHostEnv,
      detached: true,
      stdio: baseStdio,
    });
    child = spawned;

    if (spawned.pid !== undefined) {
      callbacks.onStarted?.(spawned.pid);
    }

    if (!callbacks.inheritStdio) {
      spawned.stdout?.on("data", (chunk: Buffer) => callbacks.onStdout?.(chunk));
      spawned.stderr?.on("data", (chunk: Buffer) => callbacks.onStderr?.(chunk));
      callbacks.attachStdin?.(
        (chunk) => {
          if (spawned.stdin && !spawned.stdin.destroyed) spawned.stdin.write(chunk);
        },
        () => {
          if (spawned.stdin && !spawned.stdin.destroyed) spawned.stdin.end();
        },
      );
    }

    callbacks.attachControl?.((sig) => {
      if (spawned.pid === undefined) return;
      try {
        process.kill(-spawned.pid, sig);
      } catch {
        try {
          spawned.kill(sig);
        } catch {
          // Already exited.
        }
      }
    });
    const stopRun = () => void terminateChild();
    options.abort?.addEventListener("abort", stopRun, { once: true });
    atCleanUp("stop listening for an abort", () =>
      options.abort?.removeEventListener("abort", stopRun),
    );
    if (aborted()) stopRun();

    const exitResult = await new Promise<{
      code: number | null;
      signal: NodeJS.Signals | null;
    }>((resolve, reject) => {
      spawned.once("error", reject);
      spawned.once("exit", (code, signal) => resolve({ code, signal }));
    });

    // Reap any surviving members of the child's process group (e.g. backgrounded daemons).
    if (spawned.pid !== undefined) {
      try {
        process.kill(-spawned.pid, "SIGKILL");
      } catch {
        // Process group already empty.
      }
    }

    const afterOom = isLinux ? readOwnCgroupOomKills() : undefined;
    const oomKilled =
      beforeOom !== undefined &&
      afterOom !== undefined &&
      afterOom > beforeOom &&
      (exitResult.signal === "SIGKILL" || exitResult.code === 137);

    const violations = SandboxManager.getSandboxViolationStore().getViolations();
    for (const v of violations) {
      process.stderr.write(`[avalon-agent] run=${req.run} violation: ${v.line}\n`);
    }

    const result: ExecutionResult = aborted()
      ? { ...abortedResult, oomKilled }
      : { code: exitResult.code, signal: exitResult.signal, oomKilled };
    // The run's own result is reported before anything is cleaned up.
    callbacks.onExit?.(result);
    return result;
  } catch (err) {
    // srt's own SIGTERM handler cancels a setup step under way: after a stop, that's the stop.
    if (err !== runAborted && !aborted()) throw err;
    callbacks.onExit?.(abortedResult);
    return abortedResult;
  } finally {
    for (const { label, step } of cleanUps.reverse()) {
      try {
        await step();
      } catch (err) {
        process.stderr.write(
          `[avalon-agent] run=${req.run} clean-up step "${label}" failed: ${err instanceof Error ? err.message : String(err)}\n`,
        );
      }
    }
  }
}

function startupChecks(localMode: boolean): {
  readonly bwrapVersion: string;
  readonly bwrapBin: string;
} {
  assertCleanRunnerEnv(process.env);
  readPinnedSrtVersion(AGENT_DIR);
  if (SandboxManager.askCallbackDenyReason !== true) {
    throw new Error("SandboxManager.askCallbackDenyReason is not true; refusing to run");
  }
  if (!SandboxManager.isSupportedPlatform()) {
    throw new Error(`Unsupported platform for sandbox-runtime: ${currentPlatform()}`);
  }
  const bwrapBin = resolveBwrapBin(localMode);
  const deps = SandboxManager.checkDependencies();
  if (deps.errors.length > 0) {
    throw new Error(`Sandbox dependency errors: ${deps.errors.join("; ")}`);
  }
  let bwrapVersion = "n/a";
  if (currentPlatform() === "linux") {
    const probe = probeBwrapDisableUserns(bwrapBin);
    if (!probe.ok) {
      throw new Error(`bwrap --disable-userns probe failed: ${probe.detail}`);
    }
    bwrapVersion = probe.version;
  }
  return { bwrapVersion, bwrapBin };
}

async function runSocketMode(bwrapVersion: string, bwrapBin: string): Promise<void> {
  const socket = new NodeNet.Socket({ fd: 3, readable: true, writable: true });
  const send = (frame: RunnerFrame): void => {
    if (!socket.destroyed && socket.writable) {
      socket.write(encodeFrame(frame));
    }
  };

  const agentRoot = process.env.AVALON_AGENT_ROOT || DEFAULT_AGENT_ROOT;
  const hostHome = process.env.AVALON_HOST_HOME || "";
  const mcpPort = parseMcpPort(process.env.AVALON_MCP_PORT);
  const allowedExecutableRoots = defaultAllowedExecutableRoots(hostHome, false, agentRoot);

  const reader = new FrameReader();
  let gotRequest = false;
  let writeStdin: ((chunk: Buffer) => void) | undefined;
  let endStdin: (() => void) | undefined;
  let signalChild: ((sig: NodeJS.Signals) => void) | undefined;
  // Made before anything else, so a stop that comes during setup is still honoured.
  const abort = new AbortController();
  let running: Promise<unknown> | undefined;
  const pendingStdin: Array<Buffer | null> = [];

  await new Promise<void>((resolve) => {
    let settled = false;
    // Never before the run's own clean-up is done.
    const finish = () => {
      if (settled) return;
      settled = true;
      void Promise.resolve(running).finally(resolve);
    };

    const failAndClose = (message: string) => {
      send({ type: "error", message });
      socket.end(finish);
    };

    socket.on("close", () => {
      abort.abort();
      finish();
    });

    // `systemctl stop` sends SIGTERM: stop the run and clean up as when the client leaves.
    process.once("SIGTERM", () => {
      abort.abort();
      if (running === undefined) socket.destroy();
    });

    socket.on("error", () => {
      abort.abort();
      finish();
    });

    socket.on("data", (chunk: Buffer) => {
      try {
        reader.push(chunk, (frame) => {
          if (typeof frame !== "object" || frame === null || Array.isArray(frame)) {
            failAndClose("Frame must be an object");
            return;
          }
          const msg = frame as Record<string, unknown>;
          if (!gotRequest) {
            gotRequest = true;
            let req: RunRequest;
            try {
              req = validateRunRequest(msg, { agentRoot, allowedExecutableRoots });
            } catch (err) {
              failAndClose(err instanceof Error ? err.message : String(err));
              return;
            }
            running = executeRequest(
              req,
              {
                localMode: false,
                agentRoot,
                hostHome,
                mcpPort,
                bwrapVersion,
                bwrapBin,
                abort: abort.signal,
              },
              {
                onStarted: (pid) => send({ type: "started", pid }),
                onStdout: (data) => send({ type: "stdout", data: data.toString("base64") }),
                onStderr: (data) => send({ type: "stderr", data: data.toString("base64") }),
                attachStdin: (write, end) => {
                  writeStdin = write;
                  endStdin = end;
                  for (const item of pendingStdin) {
                    if (item === null) end();
                    else write(item);
                  }
                  pendingStdin.length = 0;
                },
                attachControl: (sig) => {
                  signalChild = sig;
                },
                onExit: (result) =>
                  send({
                    type: "exit",
                    code: result.code,
                    signal: result.signal,
                    oomKilled: result.oomKilled,
                  }),
              },
            )
              .then(() => {
                socket.end(finish);
              })
              .catch((err) => {
                failAndClose(err instanceof Error ? err.message : String(err));
              });
            return;
          }

          if (msg.type === "stdin" && typeof msg.data === "string") {
            const buf = Buffer.from(msg.data, "base64");
            if (writeStdin) writeStdin(buf);
            else pendingStdin.push(buf);
          } else if (msg.type === "stdin_eof") {
            if (endStdin) endStdin();
            else pendingStdin.push(null);
          } else if (
            msg.type === "signal" &&
            (msg.signal === "SIGTERM" || msg.signal === "SIGINT" || msg.signal === "SIGKILL")
          ) {
            signalChild?.(msg.signal);
          }
        });
      } catch (err) {
        failAndClose(err instanceof Error ? err.message : String(err));
      }
    });
  });
}

async function runLocalMode(
  args: ReadonlyArray<string>,
  bwrapVersion: string,
  bwrapBin: string,
): Promise<number> {
  // Listening before anything else, so a stop that comes during setup is still honoured.
  const abort = new AbortController();
  const onSig = () => abort.abort();
  process.once("SIGTERM", onSig);
  process.once("SIGINT", onSig);
  try {
    return await runLocalRequest(args, bwrapVersion, bwrapBin, abort.signal);
  } finally {
    process.removeListener("SIGTERM", onSig);
    process.removeListener("SIGINT", onSig);
  }
}

async function runLocalRequest(
  args: ReadonlyArray<string>,
  bwrapVersion: string,
  bwrapBin: string,
  abort: AbortSignal,
): Promise<number> {
  let requestFile: string | undefined;
  let oomFile: string | undefined;
  const { own, trailing } = splitTrailingArgs(args);
  for (let i = 0; i < own.length; i++) {
    if (own[i] === "--request-file") {
      requestFile = own[++i];
    } else if (own[i] === "--oom-file") {
      oomFile = own[++i];
    }
  }
  if (!requestFile) {
    throw new Error("runner.ts --local requires --request-file <path>");
  }

  // Critique M6: read and immediately unlink the 0600 request file.
  let rawText: string;
  try {
    // The same bound a request over the socket has (one frame).
    const fd = NodeFS.openSync(
      requestFile,
      NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW,
    );
    try {
      const size = NodeFS.fstatSync(fd).size;
      if (size > FRAME_MAX_BYTES) {
        throw new Error(`The request is ${size} bytes; at most ${FRAME_MAX_BYTES} are accepted`);
      }
      rawText = NodeFS.readFileSync(fd, "utf8");
    } finally {
      NodeFS.closeSync(fd);
    }
  } finally {
    try {
      NodeFS.unlinkSync(requestFile);
    } catch {
      // Already unlinked.
    }
  }

  const raw: unknown = JSON.parse(rawText);
  const parsed =
    typeof raw === "object" && raw !== null && Array.isArray((raw as { argv?: unknown }).argv)
      ? { ...raw, argv: [...(raw as { argv: ReadonlyArray<unknown> }).argv, ...trailing] }
      : raw;
  const agentRoot = process.env.AVALON_AGENT_ROOT || DEFAULT_AGENT_ROOT;
  const hostHome = process.env.AVALON_HOST_HOME || NodeOS.homedir();
  const mcpPort = parseMcpPort(process.env.AVALON_MCP_PORT);
  const allowedExecutableRoots = defaultAllowedExecutableRoots(hostHome, true, agentRoot);

  const req = validateRunRequest(parsed, { agentRoot, allowedExecutableRoots });

  const result = await executeRequest(
    req,
    { localMode: true, agentRoot, hostHome, mcpPort, bwrapVersion, bwrapBin, abort },
    {
      inheritStdio: true,
      onExit: (exited) => {
        if (exited.oomKilled && oomFile) {
          NodeFS.writeFileSync(oomFile, "1\n", { mode: 0o600 });
        }
      },
    },
  );
  if (result.code !== null) return result.code;
  if (result.signal === "SIGKILL") return 137;
  if (result.signal === "SIGTERM") return 143;
  return 1;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const localMode = splitTrailingArgs(args).own.includes("--local");
  const { bwrapVersion, bwrapBin } = startupChecks(localMode);
  if (localMode) {
    const exitCode = await runLocalMode(args, bwrapVersion, bwrapBin);
    process.exitCode = exitCode;
  } else {
    await runSocketMode(bwrapVersion, bwrapBin);
  }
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
      `avalon-agent runner error: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.exitCode = 1;
  });
}
