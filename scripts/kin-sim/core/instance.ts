// @effect-diagnostics nodeBuiltinImport:off globalFetch:off - isolated simulator launcher.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import {
  ROOT,
  type Instance,
  type InstanceState,
  isAlive,
  processTree,
  readJson,
  readState,
  writeState,
} from "../../kin-verify/instance.ts";
import { VerifyError } from "../../kin-verify/rpc.ts";

const readControl = (instance: Instance) =>
  readJson<{ readonly port: number; readonly pid: number }>(
    NodePath.join(instance.meta, "sim-control.json"),
  );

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

export function up(instance: Instance, seed: string) {
  const state = readState(instance);
  if (state !== undefined && isAlive(state.pid)) addresses(instance);
  const preload = import.meta.resolve("./preload.ts");
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    KIN_SIM_INSTANCE: instance.name,
    KIN_VERIFY_REAL_MODELS: "0",
    NODE_OPTIONS: `--import=${preload}`,
  };
  delete env.KIN_VERIFY_NO_MODELS;
  delete env.KIN_VERIFY_FAKE_MAIL;
  try {
    verify(instance, ["up", "--seed", seed], env);
    const { web, server, control, controlPort } = addresses(instance);
    const running = readState(instance)!;
    const withControl: InstanceState & { controlPort: number } = { ...running, controlPort };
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
        !child.stdout.includes(import.meta.resolve("./preload.ts"))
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
