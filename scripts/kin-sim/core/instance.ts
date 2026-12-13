// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch -- isolated simulator launcher.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import {
  ROOT,
  type Instance,
  type InstanceState,
  isAlive,
  processTree,
  readJson,
  readSeed,
  readState,
  writeState,
} from "../../kin-verify/instance.ts";
import { requireCaptureHostLabel, simulatorHostLabel } from "./host-label.ts";
import type { SimEvent } from "../types.ts";
import { brandCopy, sourceBrand } from "../brand/copy.ts";
import { sameBrand, type SimBrand } from "../brand/state.ts";
import { VerifyError } from "../../kin-verify/rpc.ts";

const readControl = (instance: Instance) =>
  readJson<{
    readonly port: number;
    readonly pid: number;
    readonly fileKey?: string;
    readonly environmentLabel?: string;
  }>(NodePath.join(instance.meta, "sim-control.json"));

export function addresses(instance: Instance) {
  const state = readState(instance);
  const control = readControl(instance);
  if (
    state?.web === undefined ||
    state.origin === undefined ||
    control === undefined ||
    !isAlive(state.pid) ||
    !processTree(state.pid).includes(control.pid)
  ) {
    throw new VerifyError(`Simulator ${instance.name} is not running; run kin-sim up`);
  }
  return {
    web: state.web,
    server: state.origin,
    control: `http://127.0.0.1:${control.port}`,
    controlPort: control.port,
  };
}

export function captureHostLabel(instance: Instance) {
  addresses(instance);
  return requireCaptureHostLabel(readControl(instance)?.environmentLabel);
}

export function panelFileSource(instance: Instance) {
  const { control } = addresses(instance);
  const key = readControl(instance)?.fileKey;
  if (key === undefined) throw new VerifyError("Restart the simulator to authorize a panel file");
  return { control, key };
}

function verify(instance: Instance, args: ReadonlyArray<string>, env?: NodeJS.ProcessEnv) {
  const child = NodeChildProcess.spawnSync(
    process.execPath,
    ["scripts/kin-verify.ts", "--instance", instance.name, ...args],
    {
      cwd: ROOT,
      stdio: "inherit",
      env,
    },
  );
  if (child.error) throw child.error;
  if (child.status !== 0)
    throw new VerifyError(`kin-verify ${args[0]} exited with ${child.status ?? child.signal}`);
}

export function instanceBrand(instance: Instance) {
  return (readState(instance) as (InstanceState & { brand?: SimBrand }) | undefined)?.brand;
}

export function up(instance: Instance, seed: string, unbranded = false) {
  const state = readState(instance);
  if (state !== undefined && isAlive(state.pid)) {
    const { web, server, control } = addresses(instance);
    requireCaptureHostLabel(readControl(instance)?.environmentLabel);
    if (!sameBrand(instanceBrand(instance), sourceBrand("web", unbranded)))
      throw new VerifyError(
        `Instance ${instance.name} has a different build, variant, or unrecorded brand; run down first`,
      );
    const activeSeed = readSeed(instance)?.name;
    if (activeSeed !== seed)
      throw new VerifyError(
        `Instance ${instance.name} already has the ${activeSeed ?? "unknown"} seed`,
      );
    return { web, server, control };
  }
  const { root, brand } = brandCopy("web", unbranded);
  // The source seam only accepts an installer from the same tree as the running server.
  const preload = NodeURL.pathToFileURL(
    NodePath.join(root, "scripts/kin-sim/core/preload.ts"),
  ).href;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...brand.switches,
    KIN_SIM_INSTANCE: instance.name,
    KIN_SIM_APP_ROOT: root,
    KIN_SIM_CHECKOUT_ROOT: ROOT,
    T3CODE_ENVIRONMENT_LABEL: simulatorHostLabel(process.env.T3CODE_ENVIRONMENT_LABEL),
    KIN_VERIFY_REAL_MODELS: "0",
    T3CODE_TELEMETRY_ENABLED: "false",
    NODE_OPTIONS: [process.env.NODE_OPTIONS, `--import=${preload}`].filter(Boolean).join(" "),
  };
  delete env.KIN_VERIFY_NO_MODELS;
  delete env.KIN_VERIFY_FAKE_MAIL;
  try {
    verify(instance, ["up", "--seed", seed], env);
    const { web, server, control, controlPort } = addresses(instance);
    const running = readState(instance)!;
    const withControl: InstanceState & { controlPort: number; brand: SimBrand } = {
      ...running,
      controlPort,
      brand,
    };
    writeState(instance, withControl);
    return { web, server, control };
  } catch (error) {
    if (state === undefined || !isAlive(state.pid)) down(instance);
    throw error;
  }
}

export function down(instance: Instance) {
  const state = readState(instance);
  if (state !== undefined && isAlive(state.pid)) {
    const control = readControl(instance);
    if (control === undefined || !processTree(state.pid).includes(control.pid)) {
      // A failed start may not have reached the preload yet; only stop a known simulator launch.
      const child = NodeChildProcess.spawnSync("ps", ["eww", "-p", String(state.pid)], {
        encoding: "utf8",
      });
      if (
        !child.stdout?.includes(`KIN_SIM_INSTANCE=${instance.name} `) ||
        !child.stdout.includes(`KIN_SIM_CHECKOUT_ROOT=${ROOT} `) ||
        !child.stdout.includes("/scripts/kin-sim/core/preload.ts")
      ) {
        throw new VerifyError(`Instance ${instance.name} is not a simulator; refusing to stop it`);
      }
    }
  }
  verify(instance, ["down"]);
}

export async function controlRequest<T>(
  control: string,
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await fetch(`${control}/sim/${path}`, {
    method,
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
    ...(body === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
  const result: unknown = await response.json();
  if (!response.ok)
    throw new VerifyError(`Simulator control ${method} ${path}: ${JSON.stringify(result)}`);
  return result as T;
}

export async function controlEvents(
  control: string,
  signal?: AbortSignal,
): Promise<AsyncGenerator<SimEvent>> {
  const response = await fetch(`${control}/sim/events`, {
    redirect: "error",
    ...(signal === undefined ? {} : { signal }),
  });
  if (!response.ok || response.body === null)
    throw new VerifyError(`Simulator events unavailable (${response.status})`);
  return readEvents(response.body);
}

async function* readEvents(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    let done = false;
    while (!done) {
      const chunk = await reader.read();
      done = chunk.done;
      if (done) return;
      buffer += decoder.decode(chunk.value, { stream: true });
      let end = buffer.indexOf("\n\n");
      while (end >= 0) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (frame.startsWith("data: ")) yield JSON.parse(frame.slice(6)) as SimEvent;
        end = buffer.indexOf("\n\n");
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
