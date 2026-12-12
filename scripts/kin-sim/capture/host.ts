// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-fetch -- runs the isolated verify-kin lifecycle and loopback controls.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { FROZEN_AT, TIME_ZONE } from "../../kin-lookbook/capture.ts";
import { freezeEnv } from "../../kin-lookbook/freeze.ts";
import { deviceInvite } from "../../kin-verify/actors.ts";
import {
  instanceOf,
  mintPairing,
  ORG,
  readSeed,
  readState,
  ROOT,
} from "../../kin-verify/instance.ts";
import { captureHostLabel, instanceBrand } from "../core/instance.ts";
import { simHandle } from "../core/handle.ts";
import { withCleanup } from "./lifecycle.ts";
import { copySeed, seedSnapshotEpoch } from "./seed-snapshot.ts";
import { capturePreload } from "./preload.ts";
import { scenarioTime, type ScenarioTime } from "../time/settings.ts";
import { writeEpoch } from "../time/server-clock.ts";
import type { Role, SimHandle, SimScenario } from "../types.ts";

const exec = NodeUtil.promisify(NodeChildProcess.execFile);
const core = NodePath.join(ROOT, "scripts/kin-sim.ts");

export const personFor = (role: Role) =>
  ({ owner: "owner", "co-owner": "meera", lead: "dev", teammate: "zoya" })[role];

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

  return {
    instance,
    brand: instanceBrand(instance),
    sim: simHandle(instance),
    ...(env.KIN_SIM_SCENARIO_TIME === "1" && !reuse
      ? { setScreenAt: (epoch: number) => writeEpoch(instance.meta, epoch) }
      : {}),
    screenAt: reuse ? undefined : FROZEN_AT + 30 * 60_000,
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
      route.replaceAll(
        /\{(environmentId|orgId|chiefChat|financeChat|chiefAgent|financeAgent|ownerPerson)\}/g,
        (_, key: string) => {
          const value = (
            {
              environmentId: seed.environmentId,
              orgId: ORG,
              chiefChat: seed.agents.chief?.ownerChatId,
              financeChat: seed.agents.finance?.ownerChatId,
              chiefAgent: seed.agents.chief?.agentId,
              financeAgent: seed.agents.finance?.agentId,
              ownerPerson: seed.people.owner?.personId,
            } as Record<string, string | undefined>
          )[key];
          if (!value) throw new Error(`Route requires missing seed value ${key}`);
          return encodeURIComponent(value);
        },
      ),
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

export async function usingHost<A>(
  name: string,
  body: (host: Host) => Promise<A>,
  {
    seed,
    time = {},
    unbranded = false,
  }: {
    readonly seed?: { readonly from: string } | { readonly saveTo: string };
    readonly time?: ScenarioTime;
    readonly unbranded?: boolean;
  } = {},
) {
  if (!name.startsWith("webrun") && !name.startsWith("simcap") && name !== "htime")
    throw new Error("Capture instances must start with webrun or simcap");
  const instance = instanceOf(name);
  const { epoch, timeZone } = scenarioTime(time);
  if ((epoch !== undefined || timeZone !== undefined) && seed)
    throw new Error("Scenarios with a host instant or time zone cannot reuse seed snapshots");
  const freeze = {
    epoch: seed && "from" in seed ? await seedSnapshotEpoch(seed.from) : (epoch ?? FROZEN_AT),
    origin: Date.now(),
    starts: NodePath.join(instance.meta, "capture-starts.json"),
  };
  const settings = freezeEnv(freeze);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...settings,
    TZ: timeZone ?? TIME_ZONE,
    KIN_VERIFY_REAL_MODELS: "0",
    T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "0",
    T3CODE_TELEMETRY_ENABLED: "false",
    NODE_OPTIONS: [
      process.env.NODE_OPTIONS,
      `--import=${capturePreload}`,
      epoch === undefined
        ? undefined
        : `--import=${import.meta.resolve("../time/server-preload.ts")}`,
    ]
      .filter(Boolean)
      .join(" "),
  };
  if (epoch === undefined) delete env.KIN_SIM_SCENARIO_TIME;
  else {
    env.KIN_SIM_SCENARIO_TIME = "1";
    env.KIN_SIM_INSTANCE = name;
  }
  delete env.KIN_VERIFY_NO_MODELS;
  delete env.KIN_VERIFY_FAKE_MAIL;
  let owned = false;
  let ready = false;
  return withCleanup(
    async () => {
      // Every destination belongs to this run. Do not replace an existing named instance.
      await NodeFSP.mkdir(NodePath.dirname(instance.home), { recursive: true });
      await NodeFSP.mkdir(instance.home);
      owned = true;
      if (seed && "from" in seed) await copySeed(seed.from, instance.home);
      else await NodeFSP.mkdir(instance.meta);
      if (epoch !== undefined) await writeEpoch(instance.meta, epoch);
      await exec(
        process.execPath,
        [
          core,
          "up",
          "--instance",
          name,
          "--seed",
          "lifecycle",
          ...(unbranded ? ["--unbranded"] : []),
        ],
        {
          cwd: ROOT,
          env,
        },
      );
      const host = await readHost(name, env);
      ready = true;
      return await body(host);
    },
    async () => {
      if (!owned) return;
      try {
        await exec(process.execPath, [core, "down", "--instance", name], { cwd: ROOT });
        // A clone must not put new floor runs or messages before those already in the seed.
        if (ready && seed && "saveTo" in seed)
          await copySeed(instance.home, seed.saveTo, freeze.epoch + (Date.now() - freeze.origin));
      } finally {
        await verifyCommand(name, ["down", "--wipe"]);
      }
    },
    `${name}: capture and teardown failed`,
  );
}

if (import.meta.main && process.argv[2] === "pair") {
  const name = process.argv[3];
  if (!name?.startsWith("webrun") && !name?.startsWith("simcap") && name !== "htime")
    throw new Error("Not a capture instance");
  process.stdout.write(mintPairing(instanceOf(name), "kin-sim capture").token);
}
