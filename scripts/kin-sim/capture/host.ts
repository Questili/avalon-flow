// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalFetch:off -- runs the isolated verify-kin lifecycle and loopback controls.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { FROZEN_AT, TIME_ZONE } from "../../kin-lookbook/capture.ts";
import { freezeEnv } from "../../kin-lookbook/freeze.ts";
import { deviceInvite, rpcAs, runTurn } from "../../kin-verify/actors.ts";
import {
  instanceOf,
  mintPairing,
  ORG,
  readJson,
  readSeed,
  readState,
  ROOT,
} from "../../kin-verify/instance.ts";
import { captureHostLabel } from "../core/instance.ts";
import { withCleanup } from "./lifecycle.ts";
import { capturePreload } from "./preload.ts";
import type { Role, SimHandle, SimScenario } from "../types.ts";

const exec = NodeUtil.promisify(NodeChildProcess.execFile);
const core = NodePath.join(ROOT, "scripts/kin-sim.ts");

export const exists = (path: string) =>
  NodeFSP.access(path).then(
    () => true,
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return false;
      throw error;
    },
  );
export const personFor = (role: Role) =>
  ({ owner: "owner", "co-owner": "meera", lead: "dev", teammate: "zoya" })[role];

const normalizePerson = (person: string) =>
  person === "co-owner" || person === "lead" || person === "teammate" ? personFor(person) : person;

export type Host = Awaited<ReturnType<typeof readHost>>;

export async function readHost(name: string, env: NodeJS.ProcessEnv = process.env, reuse = false) {
  const instance = instanceOf(name);
  const expectedLabel = captureHostLabel(instance);
  const state = readState(instance);
  const seed = readSeed(instance);
  if (!state?.origin || !state.web || !seed) throw new Error(`${name}: no ready seeded instance`);
  const descriptor = await fetch(new URL("/.well-known/t3/environment", state.origin), {
    redirect: "error",
    signal: AbortSignal.timeout(5_000),
  });
  if (
    !descriptor.ok ||
    ((await descriptor.json()) as { readonly label?: string }).label !== expectedLabel
  )
    throw new Error(
      "Capture refused: the running host is not presenting its configured simulator label",
    );

  const controlState = readJson<{ control?: string; controlPort?: number }>(
    NodePath.join(instance.meta, "instance.json"),
  );
  let control: string | undefined;
  if (controlState?.control || controlState?.controlPort) {
    const address = new URL(controlState.control ?? `http://127.0.0.1:${controlState.controlPort}`);
    if (
      address.protocol !== "http:" ||
      !["127.0.0.1", "[::1]", "localhost"].includes(address.hostname)
    )
      throw new Error("Simulator control must be loopback HTTP");
    control = address.origin;
  }
  if (reuse && control === undefined) throw new Error("Reuse requires a running kin-sim host");
  const request = async <A>(method: string, path: string, json?: unknown): Promise<A> => {
    if (!control) throw new Error("Simulator control is not available; use a host with CORE");
    if (!path.startsWith("/sim/")) throw new Error(`Not a simulator endpoint: ${path}`);
    const response = await fetch(`${control}${path}`, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
      ...(json === undefined
        ? {}
        : { headers: { "content-type": "application/json" }, body: JSON.stringify(json) }),
    });
    if (!response.ok)
      throw new Error(`Simulator ${method} ${path}: ${response.status} ${await response.text()}`);
    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as A;
  };
  const sim: SimHandle = {
    web: state.web,
    server: state.origin,
    control: control ?? "",
    state: () => request("GET", "/sim/state"),
    methods: () => request("GET", "/sim/methods"),
    setRules: (rules) => request("PUT", "/sim/rules", rules),
    addRule: (rule) => request("POST", "/sim/rules", rule),
    removeRule: (id) => request("DELETE", `/sim/rules/${encodeURIComponent(id)}`),
    recordTape: (path) => request("POST", "/sim/tape/record", { action: "start", path }),
    stopTape: () => request("POST", "/sim/tape/record", { action: "stop" }),
    loadTape: (path) => request("POST", "/sim/tape/load", { path }),
    unloadTape: () => request("POST", "/sim/tape/unload"),
    clock: (scale) => request("POST", "/sim/clock", { scale }),
    drop: (conn) => request("POST", "/sim/connection", { action: "drop", conn }),
    offline: (ms) => request("POST", "/sim/connection", { action: "offline", ms }),
    online: () => request("POST", "/sim/connection", { action: "online" }),
    inject: async (method, item, payloadContains) =>
      (
        await request<{ injected: number }>("POST", "/sim/inject", {
          method,
          item,
          payloadContains,
        })
      ).injected,
    rpc: async (person, method, payload) => {
      const rpc = await rpcAs(instance, normalizePerson(person));
      try {
        return await rpc.call(method, payload);
      } finally {
        rpc.close();
      }
    },
    agentSay: (turn) =>
      runTurn(instance, { ...turn, person: normalizePerson(turn.person), calls: turn.calls ?? [] }),
  };
  return {
    instance,
    sim,
    screenAt: reuse ? Date.now() : FROZEN_AT + 30 * 60_000,
    signIn: async (person: string) => {
      const { stdout } =
        person === "owner"
          ? reuse
            ? { stdout: mintPairing(instance, "kin-sim capture").token }
            : await exec(process.execPath, [import.meta.filename, "pair", name], { cwd: ROOT, env })
          : { stdout: "" };
      return {
        pairingUrl: () => `${state.web}/pair#token=${stdout.trim()}`,
        inviteSecret: () => deviceInvite(instance, person),
      };
    },
    verify: (args: ReadonlyArray<string>) => verifyCommand(name, args, env),
    route: (route: string) =>
      route.replaceAll(/\{(environmentId|orgId|chiefChat|financeChat)\}/g, (_, key: string) => {
        const value = (
          {
            environmentId: seed.environmentId,
            orgId: ORG,
            chiefChat: seed.agents.chief?.ownerChatId,
            financeChat: seed.agents.finance?.ownerChatId,
          } as Record<string, string | undefined>
        )[key];
        if (!value) throw new Error(`Route requires missing seed value ${key}`);
        return encodeURIComponent(value);
      }),
  };
}

export async function applyControls(sim: SimHandle, scenario: SimScenario, source: string) {
  if (scenario.tape !== undefined) {
    if (NodePath.isAbsolute(scenario.tape)) throw new Error("Scenario tape path must be relative");
    await sim.loadTape(await NodeFSP.realpath(NodePath.resolve(source, scenario.tape)));
  }
  if (scenario.clock !== undefined) await sim.clock(scenario.clock);
  if (scenario.rules !== undefined) await sim.setRules(scenario.rules);
}

export async function verifyCommand(name: string, args: ReadonlyArray<string>, env = process.env) {
  return (
    await exec(process.execPath, ["scripts/kin-verify.ts", "--instance", name, ...args], {
      cwd: ROOT,
      env,
    })
  ).stdout;
}

export async function usingHost<A>(name: string, body: (host: Host) => Promise<A>) {
  if (!name.startsWith("simcap")) throw new Error("Capture instances must start with simcap");
  const instance = instanceOf(name);
  const settings = freezeEnv({
    epoch: FROZEN_AT,
    origin: Date.now(),
    starts: NodePath.join(instance.meta, "capture-starts.json"),
  });
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...settings,
    TZ: TIME_ZONE,
    KIN_VERIFY_REAL_MODELS: "0",
    T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "0",
    T3CODE_TELEMETRY_ENABLED: "false",
    NODE_OPTIONS: [process.env.NODE_OPTIONS, `--import=${capturePreload}`]
      .filter(Boolean)
      .join(" "),
  };
  delete env.KIN_VERIFY_NO_MODELS;
  delete env.KIN_VERIFY_FAKE_MAIL;
  await NodeFSP.mkdir(instance.meta, { recursive: true });
  return withCleanup(
    async () => {
      await exec(process.execPath, [core, "up", "--instance", name, "--seed", "lifecycle"], {
        cwd: ROOT,
        env,
      });
      return await body(await readHost(name, env));
    },
    async () => {
      try {
        await exec(process.execPath, [core, "down", "--instance", name], { cwd: ROOT });
      } finally {
        await verifyCommand(name, ["down", "--wipe"]);
      }
    },
    `${name}: capture and teardown failed`,
  );
}

if (import.meta.main && process.argv[2] === "pair") {
  const name = process.argv[3];
  if (!name?.startsWith("simcap")) throw new Error("Not a capture instance");
  process.stdout.write(mintPairing(instanceOf(name), "kin-sim capture").token);
}
