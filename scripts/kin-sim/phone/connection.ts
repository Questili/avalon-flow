// @effect-diagnostics nodeBuiltinImport:off -- drives the caller's isolated development client.
import * as NodeTimersPromises from "node:timers/promises";
import { ORG, readSeed, readState } from "../../kin-verify/instance.ts";
import { captureHostLabel } from "../core/instance.ts";
import { invokeAgentDevice, parseDeviceArgv } from "../capture/agent-device.ts";
import { personFor, type Host } from "../capture/host.ts";
import { safePort } from "../kit/phone/device.ts";
import type { Role, SimConnection } from "../types.ts";

type AxNode = {
  readonly ref: string;
  readonly type: string;
  readonly label?: string;
  readonly identifier?: string;
  readonly rect?: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
};
type AxSnapshot = {
  readonly refsGeneration?: number;
  readonly nodes: ReadonlyArray<AxNode>;
};

export function phoneSession(env = process.env) {
  if (!env.KIN_SIM_AGENT_DEVICE || !env.KIN_SIM_APP_ID || !env.KIN_SIM_METRO_PORT) {
    throw new Error(
      "Set KIN_SIM_AGENT_DEVICE (from device_open), KIN_SIM_APP_ID and KIN_SIM_METRO_PORT",
    );
  }
  const argv = parseDeviceArgv(env.KIN_SIM_AGENT_DEVICE);
  const [command, ...target] = argv;
  const app = env.KIN_SIM_APP_ID;
  const port = safePort(env.KIN_SIM_METRO_PORT);
  const scheme = env.KIN_SIM_PHONE_SCHEME;
  if (!scheme || !/^[a-z][a-z0-9+.-]+$/.test(scheme))
    throw new Error("Set KIN_SIM_PHONE_SCHEME to the installed development client scheme");
  const link = (route: string) => `${scheme}://${route}`;
  const android = env.KIN_SIM_PHONE_PLATFORM === "android";
  const loopback = android ? "10.0.2.2" : "127.0.0.1";
  const manifestPort = safePort(env.KIN_SIM_PHONE_MANIFEST_PORT ?? String(port));
  const metro = new URLSearchParams({
    url: `http://${loopback}:${manifestPort}`,
    disableAutoLaunch: "1",
    disableFab: "1",
  });
  const run = (...args: string[]) => invokeAgentDevice(command, [...args, ...target, "--json"]);
  const open = (link: string, relaunch = false) =>
    run("open", app, link, ...(relaunch ? ["--relaunch"] : []));
  const snapshot = async (): Promise<AxSnapshot> => {
    const result = (await run("snapshot")) as Partial<AxSnapshot> | undefined;
    if (!Array.isArray(result?.nodes)) throw new Error("agent-device returned no AX tree");
    return { ...result, nodes: result.nodes };
  };
  return {
    argv,
    app,
    port,
    android,
    scheme,
    link,
    snapshot,
    run,
    open,
    launch: async () => {
      await open(link(`expo-development-client/?${metro}`), true);
      await run("wait", "text", "Settings", "90000");
    },
  };
}

export type PhoneSession = ReturnType<typeof phoneSession>;

export async function phoneConnection(
  host: Host,
  role: Role,
  accepts: (connection: SimConnection) => boolean = () => true,
  timeoutMs = 15_000,
) {
  const person = readSeed(host.instance)?.people[personFor(role)]?.personId;
  if (!person) throw new Error(`Role ${role} is not available in the seed`);
  const deadline = performance.now() + timeoutMs;
  do {
    const connection = (await host.sim.state()).connections.find(
      (one) => one.surface === "phone" && one.person === person && accepts(one),
    );
    if (connection) return connection;
    if (performance.now() >= deadline) break;
    await NodeTimersPromises.setTimeout(200);
  } while (performance.now() < deadline);
  throw new Error(`Isolated simulator did not see a phone socket for ${role}`);
}

export async function connectPhone(host: Host, session: PhoneSession, role: Role) {
  const target = readState(host.instance);
  if (!target?.serverPort) throw new Error("Start the named isolated simulator first");
  const person = readSeed(host.instance)?.people[personFor(role)]?.personId;
  if (!person) throw new Error(`Unavailable seed role: ${role}`);
  const current = (await host.sim.state()).connections.filter((one) => one.surface === "phone");
  if (current.some((one) => one.person !== undefined && one.person !== person))
    await disconnectPhone(host, session);
  else if (current.some((one) => one.person === person)) return phoneConnection(host, role);
  const link = (
    await host.verify([
      "phone",
      "pair",
      "--as",
      personFor(role),
      ...(session.android ? ["--android"] : []),
    ])
  ).split("\n")[0]!;
  const outer = new URL(link);
  const nested = outer.searchParams.get(role === "owner" ? "pairingUrl" : "link");
  if (
    !nested ||
    new URL(nested).origin !==
      `http://${session.android ? "10.0.2.2" : "127.0.0.1"}:${target.serverPort}`
  ) {
    throw new Error("Refused a pairing link outside the named fixture");
  }
  await session.open(link);
  return phoneConnection(host, role);
}

const visible = (node: AxNode) =>
  node.rect !== undefined && node.rect.width > 0 && node.rect.height > 0;
const ref = (node: AxNode, snapshot: AxSnapshot) =>
  `@${node.ref}${snapshot.refsGeneration === undefined ? "" : `~s${snapshot.refsGeneration}`}`;

export async function selectFixtureHost(host: Host, session: PhoneSession) {
  const label = captureHostLabel(host.instance);
  await session.open(session.link("kin"));
  await session.run("wait", "text", "Settings", "12000");
  const screen = await session.snapshot();
  if (!screen.nodes.some((node) => visible(node) && node.label?.startsWith(`Showing ${label}. `)))
    return;
  const select = screen.nodes.find((node) => visible(node) && node.label === "Use this one");
  if (!select) throw new Error("The isolated host is standing in but cannot be selected");
  await session.run("press", ref(select, screen));
}

export async function disconnectPhone(host: Host, session: PhoneSession) {
  const label = captureHostLabel(host.instance);
  const seed = readSeed(host.instance);
  const server = new URL(host.sim.server).host;
  if (!seed) throw new Error("No isolated seed available for role switch");
  await session.open(session.link("settings/kin"));
  await session.run("wait", "text", "Settings", "12000");
  let screen = await session.snapshot();
  let phone = screen.nodes.find(
    (node) =>
      visible(node) &&
      node.type === "Button" &&
      node.label?.startsWith("This phone,") &&
      node.label.includes(label),
  );
  if (!phone) {
    await session.run("scroll", "bottom");
    screen = await session.snapshot();
    phone = screen.nodes.find(
      (node) =>
        visible(node) &&
        node.type === "Button" &&
        node.label?.startsWith("This phone,") &&
        node.label.includes(label),
    );
  }
  if (!phone) throw new Error("Could not identify This phone as belonging to this isolated host");
  await session.run("press", ref(phone, screen));
  await session.run("wait", "text", "This phone", "12000");
  screen = await session.snapshot();
  if (
    !screen.nodes.some(
      (node) => visible(node) && node.label?.includes(label) && node.label.includes(server),
    )
  ) {
    throw new Error("This phone does not show the expected isolated loopback address");
  }
  const exits = screen.nodes.filter(
    (node) => visible(node) && node.type === "Button" && node.label?.startsWith("Sign out of "),
  );
  if (exits.length !== 1) throw new Error("Cannot identify a unique sign-out control safely");
  await session.run("press", ref(exits[0]!, screen));
  const confirmation = await session.snapshot();
  const detail = confirmation.nodes.some(
    (node) => visible(node) && node.label?.includes(` on ${label} and removes the chats it holds.`),
  );
  const finish = confirmation.nodes.find(
    (node) => visible(node) && node.type === "Button" && node.label === "Sign out",
  );
  if (!detail || !finish) {
    await session.run("alert", "dismiss");
    throw new Error("Refusing to sign out: the confirmation did not name only the isolated host");
  }
  await session.run("press", ref(finish, confirmation));
  await session.open(session.link(`kin/${encodeURIComponent(seed.environmentId)}/${ORG}/chats`));
}
