// @effect-diagnostics nodeBuiltinImport:off globalFetch:off -- owns an isolated Metro process, never the installed client.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { isAlive } from "../../kin-verify/instance.ts";
import { ensureOutsideProtected } from "../capture/manifest.ts";
import { safePort } from "../kit/phone/device.ts";
import { brandCopy } from "./copy.ts";
import type { SimBrand } from "./state.ts";

interface MetroReceipt {
  readonly pid: number;
  readonly port: number;
  readonly app: string;
  readonly scheme: string;
  readonly brand: SimBrand;
}

export async function metroBrand(device: Pick<MetroReceipt, "port" | "app" | "scheme">) {
  const path = process.env.KIN_SIM_METRO_RECEIPT;
  if (!path) return undefined;
  const receipt = JSON.parse(
    await NodeFSP.readFile(await ensureOutsideProtected(path), "utf8"),
  ) as MetroReceipt;
  if (
    !Number.isSafeInteger(receipt.pid) ||
    receipt.pid < 1 ||
    !isAlive(receipt.pid) ||
    device.port !== receipt.port ||
    device.app !== receipt.app ||
    device.scheme !== receipt.scheme ||
    receipt.brand?.profile !== "phone"
  )
    throw new Error("Phone capture is not using the declared simulator Metro session");
  const status = await fetch(`http://127.0.0.1:${device.port}/status`, {
    signal: AbortSignal.timeout(3_000),
    redirect: "error",
  });
  if (!status.ok || (await status.text()).trim() !== "packager-status:running")
    throw new Error("Simulator Metro is not ready");
  return receipt.brand;
}

async function startMetro(unbranded: boolean) {
  const configured = process.env;
  const port = safePort(configured.KIN_SIM_METRO_PORT ?? "");
  const scheme = configured.KIN_SIM_PHONE_SCHEME;
  const app = configured.KIN_SIM_APP_ID;
  const receiptFile = configured.KIN_SIM_METRO_RECEIPT;
  if (!scheme || !/^[a-z][a-z0-9+.-]+$/.test(scheme) || !app || !receiptFile)
    throw new Error("Set KIN_SIM_PHONE_SCHEME, KIN_SIM_APP_ID and KIN_SIM_METRO_RECEIPT");
  const path = await ensureOutsideProtected(receiptFile);
  const { root, brand } = brandCopy("phone", unbranded);
  const probe = NodeNet.createServer();
  await new Promise<void>((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(port, "127.0.0.1", () =>
      probe.close((error) => (error ? reject(error) : resolve())),
    );
  });
  await using cache = await NodeFSP.mkdtempDisposable(
    NodePath.join(NodeOS.tmpdir(), "kin-sim-metro-"),
  );
  const handle = await NodeFSP.open(path, "wx", 0o600);
  try {
    const metro = NodeChildProcess.spawn(
      process.execPath,
      [
        "node_modules/expo/bin/cli",
        "start",
        "--dev-client",
        "--scheme",
        scheme,
        "--localhost",
        "--port",
        String(port),
      ],
      {
        cwd: NodePath.join(root, "apps/mobile"),
        env: {
          ...configured,
          ...brand.switches,
          APP_VARIANT: "development",
          EXPO_NO_DOTENV: "1",
          EXPO_NO_TELEMETRY: "1",
          EXPO_NO_METRO_LAZY: "1",
          CI: "1",
          EXPO_METRO_CACHE_OUTPUT_DIR: cache.path,
        },
        stdio: "inherit",
      },
    );
    const done = new Promise<void>((resolve, reject) => {
      metro.once("error", reject);
      metro.once("exit", (code, signal) => {
        if (code === 0 || signal === "SIGINT" || signal === "SIGTERM") resolve();
        else reject(new Error(`Expo Metro exited ${code ?? signal}`));
      });
    });
    const terminate = () => metro.kill("SIGTERM");
    process.on("SIGINT", terminate);
    process.on("SIGTERM", terminate);
    try {
      const receipt = { pid: metro.pid!, port, app, scheme, brand } satisfies MetroReceipt;
      await Promise.all([handle.writeFile(JSON.stringify(receipt) + "\n"), done]);
    } finally {
      process.off("SIGINT", terminate);
      process.off("SIGTERM", terminate);
      if (metro.exitCode === null && metro.signalCode === null) terminate();
      await done.catch(() => undefined);
    }
  } finally {
    await handle.close();
    await NodeFSP.unlink(path);
  }
}

if (import.meta.main) await startMetro(process.argv.includes("--unbranded"));
