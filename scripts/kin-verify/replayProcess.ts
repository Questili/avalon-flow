// oxlint-disable effecttsgo/node-builtin-import -- the developer harness launches a private process tree.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";

import {
  type Instance,
  type ReplayProcess,
  ROOT,
  writeJson,
  writeProviderStubs,
} from "./instance.ts";
import { VerifyError } from "./rpc.ts";

const sandbox = "/usr/bin/sandbox-exec";
export const sandboxAvailable = () => NodeFS.existsSync(sandbox);

export async function chooseReplayPort() {
  const socket = NodeNet.createServer();
  await new Promise<void>((resolve, reject) => {
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", resolve);
  });
  const address = socket.address();
  await new Promise<void>((resolve, reject) =>
    socket.close((error) => (error === undefined ? resolve() : reject(error))),
  );
  if (address === null || typeof address === "string")
    throw new VerifyError("Could not reserve a loopback port for replay.");
  return address.port;
}

export function replayProcess(instance: Instance, serverPort?: number): ReplayProcess {
  const home = NodePath.join(instance.meta, "process-home");
  const stubs = NodePath.join(instance.meta, "no-models");
  const env: NodeJS.ProcessEnv = {
    PATH: [
      stubs,
      NodePath.dirname(process.execPath),
      NodePath.join(ROOT, "node_modules", ".bin"),
      "/usr/bin:/bin:/usr/sbin:/sbin",
    ].join(":"),
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: home,
    XDG_DATA_HOME: home,
    XDG_CACHE_HOME: home,
    TMPDIR: NodePath.join(home, "tmp"),
    DO_NOT_TRACK: "1",
    T3CODE_TELEMETRY_ENABLED: "false",
    T3CODE_ENVIRONMENT_LABEL: "Sealed replay",
    T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "false",
    KIN_ENABLED: "true",
    KIN_SEALED: "1",
    VITE_KIN_SEALED: "1",
    T3CODE_DEV_INSTANCE: instance.name,
    CI: "1",
    NPM_CONFIG_OFFLINE: "true",
    NPM_CONFIG_UPDATE_NOTIFIER: "false",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
  };

  return {
    env,
    ...(serverPort === undefined ? {} : { serverPort }),
    profile: `(version 1)
      (allow default)
      (deny network*)
      ${serverPort === undefined ? "" : `(allow network-outbound (remote tcp "localhost:${serverPort}"))`}
      (allow network-inbound (local ip "localhost:*"))
      (allow network-bind (local ip "localhost:*"))
      (deny file-read* (regex #${JSON.stringify(`^${ROOT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/(.*/)?\\.env($|\\.)`)}))`,
  };
}

const outboundProbe = `
  const socket = require("node:net").connect(Number(process.argv[1]), "127.0.0.1");
  socket.once("connect", () => { process.exitCode = 10; socket.destroy(); });
  socket.once("error", (error) => {
    process.exitCode = error.code === "EPERM" || error.code === "EACCES" ? 11 : 12;
  });
`;

export async function probeReplaySandbox(replay: ReplayProcess): Promise<"on" | "off" | "unknown"> {
  if (!sandboxAvailable() || replay.serverPort === undefined) return "unknown";
  const listener = NodeNet.createServer((socket) => socket.destroy());
  try {
    await new Promise<void>((resolve, reject) => {
      listener.once("error", reject);
      listener.listen(0, "127.0.0.1", resolve);
    });
    const address = listener.address();
    if (address === null || typeof address === "string" || address.port === replay.serverPort)
      return "unknown";
    const result = NodeChildProcess.spawnSync(
      sandbox,
      ["-p", replay.profile, process.execPath, "-e", outboundProbe, String(address.port)],
      { env: replay.env, timeout: 3000 },
    );
    return result.status === 11 ? "on" : result.status === 10 ? "off" : "unknown";
  } catch {
    return "unknown";
  } finally {
    await new Promise<void>((resolve) => listener.close(() => resolve()));
  }
}

export function prepareReplayProcess(instance: Instance, replay: ReplayProcess) {
  if (!sandboxAvailable())
    throw new VerifyError(
      "Replay up needs the macOS loopback-only sandbox; no unrestricted fallback is used.",
    );
  NodeFS.mkdirSync(replay.env.TMPDIR!, { recursive: true, mode: 0o700 });
  const stubs = NodePath.join(instance.meta, "no-models");
  const settings = NodeChildProcess.spawnSync(
    sandbox,
    ["-p", replay.profile, process.execPath, "apps/server/scripts/kin-replay-providers.ts"],
    {
      cwd: ROOT,
      env: replay.env,
      encoding: "utf8",
    },
  );
  if (settings.status !== 0)
    throw new VerifyError("Could not read provider defaults from this checkout.");
  const { instances: providerInstances, commands } = JSON.parse(settings.stdout) as {
    readonly instances: unknown;
    readonly commands: ReadonlyArray<string>;
  };
  writeProviderStubs(stubs, commands);
  NodeFS.writeFileSync(NodePath.join(stubs, "gh"), "#!/bin/sh\nexit 1\n", {
    mode: 0o755,
    flag: "wx",
  });
  writeJson(NodePath.join(instance.userdata, "settings.json"), {
    providerInstances,
    kinBackgroundModelSelection: null,
    automaticGitFetchInterval: 0,
  });
}
