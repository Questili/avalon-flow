// oxlint-disable effecttsgo/node-builtin-import -- private Unix socket IPC and cross-invocation child ownership.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import type { BootRequest } from "./daemon.ts";
import { type SessionPaths, sessionPaths } from "./journal.ts";
import type { Input, Look, Start, SurfaceName } from "./protocol.ts";

export type Reply =
  | {
      readonly ok: true;
      readonly pid?: number;
      readonly surface?: SurfaceName;
      readonly messages?: readonly string[];
      readonly look?: Look;
    }
  | {
      readonly ok: false;
      readonly message: string;
      readonly messages?: readonly string[];
      readonly look?: Look;
    };

export const socketRequest = (
  socketPath: string,
  input: Input | null | { readonly notification: string },
  bossKey?: string,
): Promise<Reply> =>
  new Promise((resolve, reject) => {
    const body = JSON.stringify(input);
    const req = NodeHttp.request(
      {
        socketPath,
        method: "POST",
        headers: {
          "Content-Length": Buffer.byteLength(body),
          ...(bossKey ? { Authorization: `Bearer ${bossKey}` } : {}),
        },
        agent: false,
        signal: AbortSignal.timeout(45_000),
      },
      (response) => {
        response.setEncoding("utf8");
        let data = "";
        response.on("data", (part: string) => {
          data += part;
        });
        response.on("error", reject);
        response.on("end", () => {
          try {
            resolve(JSON.parse(data) as Reply);
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });

const exclusiveFile = { flag: "wx", mode: 0o600 } as const;

export const bossKeyPath = (paths: SessionPaths) => paths.truth + ".boss-key";

export async function start(config: Start) {
  const paths = await sessionPaths(config.session);
  await NodeFSP.mkdir(paths.truthDir, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
  });
  await NodeFSP.mkdir(paths.dir, { mode: 0o700 });
  await NodeFSP.writeFile(paths.truth, "", exclusiveFile);
  await NodeFSP.writeFile(paths.journal, "", exclusiveFile);
  const socketDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "bh-"));
  const socket = NodePath.join(socketDir, "hands");
  if (Buffer.byteLength(socket) >= 104) {
    await NodeFSP.rmdir(socketDir);
    throw new Error("TMPDIR is too long for the first-time worker socket");
  }
  const bossKey =
    config.surface === "phone" ? NodeCrypto.randomBytes(32).toString("hex") : undefined;
  // A single daemon owns one surface and outlives the CLI that started it.
  const child = NodeChildProcess.spawn(
    process.execPath,
    [NodeURL.fileURLToPath(import.meta.resolve("./daemon.ts"))],
    {
      detached: true,
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    },
  );
  const timeout = AbortSignal.timeout(config.surface === "phone" ? 240_000 : 90_000);
  try {
    const ready = Promise.race([
      NodeEvents.EventEmitter.once(child, "message", { signal: timeout }).then(
        ([message]: unknown[]) => message as Reply,
      ),
      NodeEvents.EventEmitter.once(child, "exit", { signal: timeout }).then(() => {
        throw new Error("First-time worker exited before opening the app");
      }),
    ]);
    child.send({ config, paths, socket, bossKey } satisfies BootRequest);
    const result = await ready;
    if (!result.ok) throw new Error(result.message);
    child.disconnect();
    child.unref();
  } catch (error) {
    child.kill("SIGTERM");
    if (child.connected) child.disconnect();
    child.unref();
    await NodeFSP.rmdir(socketDir).catch(() => undefined);
    throw error;
  }
}

export async function ask(paths: SessionPaths, input: Input | null) {
  try {
    return await socketRequest((await NodeFSP.readFile(paths.socket, "utf8")).trim(), input);
  } catch {
    throw new Error("First-time worker is not answering for this session");
  }
}

export async function notify(paths: SessionPaths, notification: string) {
  const key = (await NodeFSP.readFile(bossKeyPath(paths), "utf8").catch(() => "")).trim();
  if (!key) throw new Error("Notifications require a running phone session");
  const socket = (await NodeFSP.readFile(paths.socket, "utf8")).trim();
  const result = await socketRequest(socket, { notification }, key);
  if (!result.ok) throw new Error(result.message);
}

export async function signalRecordedProcess(
  file: string,
  livePid: number | undefined,
  signal: (pid: number, signal: "SIGTERM") => unknown = process.kill,
) {
  const raw = (await NodeFSP.readFile(file, "utf8")).trim();
  const pid = Number(raw);
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(pid) || pid < 2 || pid !== livePid)
    throw new Error("Refusing to signal an invalid or stale hands.pid");
  signal(pid, "SIGTERM");
}

export async function stop(paths: SessionPaths) {
  const live = await ask(paths, null);
  if (!live.ok) throw new Error("Could not verify the first-time worker process");
  const watcher = NodeFS.watch(paths.dir);
  try {
    const exited = new Promise<void>((resolve, reject) => {
      watcher.on("error", reject);
      const timeout = AbortSignal.timeout(45_000);
      timeout.addEventListener(
        "abort",
        () => reject(new Error("First-time worker did not finish stopping")),
        { once: true },
      );
      watcher.on("change", () => {
        void NodeFSP.access(paths.pid).catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") resolve();
          else reject(error);
        });
      });
    });
    void exited.catch(() => undefined);
    await signalRecordedProcess(paths.pid, live.pid);
    await exited;
  } finally {
    watcher.close();
  }
}
