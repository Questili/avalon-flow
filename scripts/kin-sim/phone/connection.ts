// @effect-diagnostics nodeBuiltinImport:off -- drives the caller's isolated development client.
import * as NodeTimersPromises from "node:timers/promises";
import { KinOrgsListResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { ORG, readSeed, readState } from "../../kin-verify/instance.ts";
import { captureHostLabel } from "../core/instance.ts";
import {
  agentDevice,
  cachePoseSettings,
  invokeAgentDevice,
  parseDeviceArgv,
} from "../capture/agent-device.ts";
import { personFor, type Host } from "../capture/host.ts";
import { withCleanup } from "../capture/lifecycle.ts";
import { safePort } from "../kit/phone/device.ts";
import type { Role, SimConnection } from "../types.ts";
import {
  pairingDeepLink,
  phoneLoopback,
  phoneMetroHost,
  phoneOpenFlags,
  phonePlatform,
} from "./platform.ts";

const decodeDirectory = Schema.decodeUnknownSync(KinOrgsListResult);

export type AxNode = {
  readonly ref: string;
  readonly type: string;
  readonly label?: string;
  readonly identifier?: string;
  readonly value?: string;
  readonly enabled?: boolean;
  readonly hittable?: boolean;
  readonly kind?: string;
  readonly bundleId?: string;
  readonly selected?: boolean;
  readonly text?: string;
  readonly index?: number;
  readonly parentIndex?: number;
  readonly editable?: boolean;
  readonly visibleToUser?: boolean;
  readonly systemBar?: string;
  readonly rect?: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
};
export type AxSnapshot = {
  readonly refsGeneration?: number;
  readonly nodes: ReadonlyArray<AxNode>;
  readonly viewport?: { readonly width: number; readonly height: number };
  readonly appBundleId?: string;
  readonly androidSnapshot?: {
    readonly pixelDensity: number;
    readonly foregroundWindowPackage?: string;
  };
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
  const platform = phonePlatform(env);
  const manifestPort = safePort(env.KIN_SIM_PHONE_MANIFEST_PORT ?? String(port));
  const metro = new URLSearchParams({
    url: `http://${phoneMetroHost(platform, env.KIN_SIM_PHONE_METRO_HOST)}:${manifestPort}`,
    disableAutoLaunch: "1",
    disableFab: "1",
  });
  const run = (...args: string[]) => invokeAgentDevice(command, [...args, ...target, "--json"]);
  const open = (link: string, relaunch = false) =>
    run(
      "open",
      app,
      link,
      ...phoneOpenFlags(platform),
      ...(relaunch ? ["--relaunch", "--no-post-gesture-stabilization"] : []),
    );
  const snapshot = async (): Promise<AxSnapshot> => {
    const result = (await run("snapshot")) as Partial<AxSnapshot> | undefined;
    if (!Array.isArray(result?.nodes)) throw new Error("agent-device returned no AX tree");
    return { ...result, nodes: result.nodes };
  };
  return {
    argv,
    app,
    captureDevice: cachePoseSettings(agentDevice(argv, app, undefined, platform)),
    port,
    platform,
    scheme,
    link,
    snapshot,
    run,
    open,
    launch: async () => {
      await open(link(`expo-development-client/?${metro}`), true);
      await run("wait", "text", "Avalon Flow", "90000");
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
  if (current.some((one) => one.person !== undefined && one.person !== person)) {
    // Find the isolated sign-out row before the next capture applies its requested text size.
    await session.captureDevice.device.setTextSize("normal");
    await disconnectPhone(host, session);
  } else if (current.some((one) => one.person === person)) return phoneConnection(host, role);
  const link = (
    await host.verify([
      "phone",
      "pair",
      "--as",
      personFor(role),
      ...(session.platform === "android" ? ["--android"] : []),
    ])
  ).split("\n")[0]!;
  await session.open(pairingDeepLink(link, session, target.serverPort, role === "owner"));
  return phoneConnection(host, role);
}

const visible = (node: AxNode) =>
  node.rect !== undefined && node.rect.width > 0 && node.rect.height > 0;
const button = (node: AxNode) => node.type === "Button" || node.kind === "button";
const ref = (node: AxNode, snapshot: AxSnapshot) =>
  `@${node.ref}${snapshot.refsGeneration === undefined ? "" : `~s${snapshot.refsGeneration}`}`;

export async function selectFixtureHost(host: Host, session: PhoneSession) {
  const label = captureHostLabel(host.instance);
  await session.open(session.link("kin"));
  if (session.platform === "ios") await session.run("wait", "text", "Settings", "12000");
  const screen = await session.snapshot();
  if (!screen.nodes.some((node) => visible(node) && node.label?.startsWith(`Showing ${label}. `)))
    return;
  const select = screen.nodes.find((node) => visible(node) && node.label === "Use this one");
  if (!select) throw new Error("The isolated host is standing in but cannot be selected");
  await session.run("press", ref(select, screen));
}

export async function disconnectPhone(host: Host, session: PhoneSession) {
  const state = await host.sim.state();
  if (state.rules.length || state.offlineUntil !== null || state.tape.recording)
    throw new Error("Clear simulator rules and go online before signing out of the fixture");
  const label = captureHostLabel(host.instance);
  const seed = readSeed(host.instance);
  const phones = state.connections.filter((connection) => connection.surface === "phone");
  if (phones.length !== 1 || !phones[0]?.person || !seed)
    throw new Error("Could not identify exactly one seeded phone socket for sign-out");
  const person = phones[0].person;
  if (!Object.values(seed.people).some((entry) => entry.personId === person))
    throw new Error("Phone socket does not belong to a seeded person");
  const method = "kin.orgs.list";
  const directory = decodeDirectory(await host.sim.rpc(person, method));
  if (!directory.orgs.some((org) => org.orgId === ORG))
    throw new Error("The phone's organization is missing from the fixture");
  const id = "phone-capture-isolated-sign-out";
  await host.sim.addRule({
    id,
    match: { method, person },
    action: {
      kind: "replace",
      value: {
        ...directory,
        orgs: directory.orgs.map((org) => (org.orgId === ORG ? { ...org, name: label } : org)),
      },
    },
  });
  await withCleanup(
    async () => {
      await session.launch();
      await removeFixtureConnection(host, session);
    },
    () => host.sim.removeRule(id),
    "Fixture sign-out and rule cleanup failed",
  );
}

async function removeFixtureConnection(host: Host, session: PhoneSession) {
  const label = captureHostLabel(host.instance);
  const seed = readSeed(host.instance);
  const server = `${phoneLoopback(session.platform)}:${new URL(host.sim.server).port}`;
  if (!seed) throw new Error("No isolated seed available for role switch");
  const settings = session.link("settings/kin");
  await session.open(settings);
  try {
    await session.run("wait", "text", "Your profile", "4000");
  } catch {
    await session.open(settings);
    await session.run("wait", "text", "Your profile", "12000");
  }
  const phoneRow = (screen: AxSnapshot) =>
    screen.nodes.find(
      (node) =>
        visible(node) &&
        button(node) &&
        node.label?.startsWith("This phone,") &&
        node.label.includes(label),
    );
  let screen = await session.snapshot();
  let phone = phoneRow(screen);
  const scrollPixels = String(Math.round(540 * (screen.androidSnapshot?.pixelDensity ?? 1)));
  for (let pass = 0; !phone && pass < 4; pass++) {
    await session.run("scroll", "down", "--pixels", scrollPixels);
    screen = await session.snapshot();
    phone = phoneRow(screen);
  }
  if (!phone) throw new Error("Could not identify This phone as belonging to this isolated host");
  await session.run("press", ref(phone, screen));
  const android = session.platform === "android";
  await session.run("wait", "text", android ? server : "This phone", "12000");
  screen = await session.snapshot();
  if (!hasFixtureAddress(screen, label, server, android))
    throw new Error("This phone does not show the expected isolated loopback address");
  const exit = fixtureButton(screen, `Sign out of ${label}`, android);
  if (!exit) throw new Error("Cannot identify a unique sign-out control safely");
  await session.run("press", ref(exit, screen));
  const detailText = ` on ${label} and removes the chats it holds.`;
  if (android) await session.run("wait", "text", detailText.trim(), "5000");
  else await session.run("alert", "wait", "5000");
  const confirmation = await session.snapshot();
  const detail = confirmation.nodes.some(
    (node) => visible(node) && node.label?.includes(detailText),
  );
  const finish = fixtureButton(confirmation, "Sign out", android);
  if (!detail || !finish) {
    if (android) {
      const cancel = fixtureButton(confirmation, "Cancel", true);
      if (cancel) await session.run("press", ref(cancel, confirmation));
    } else await session.run("alert", "dismiss");
    throw new Error("Refusing to sign out: the confirmation did not name only the isolated host");
  }
  await session.run("press", ref(finish, confirmation));
  await session.open(session.link(`kin/${encodeURIComponent(seed.environmentId)}/${ORG}/chats`));
}

export function hasFixtureAddress(
  screen: AxSnapshot,
  label: string,
  server: string,
  android: boolean,
) {
  if (android && !screen.appBundleId) return false;
  const nodes = screen.nodes.filter(
    (node) =>
      visible(node) &&
      (!android || (node.bundleId === screen.appBundleId && node.visibleToUser !== false)),
  );
  if (!android)
    return nodes.some((node) => node.label?.includes(label) && node.label.includes(server));

  const names = nodes.filter((node) => node.label === label);
  const parent = names[0]?.parentIndex;
  return (
    names.length === 1 &&
    parent !== undefined &&
    nodes.some((node) => node.parentIndex === parent && node.label === server)
  );
}

export function fixtureButton(snapshot: AxSnapshot, label: string, android: boolean) {
  const nodes = snapshot.nodes.filter(
    (node) =>
      visible(node) &&
      (!android ||
        (snapshot.appBundleId &&
          node.bundleId === snapshot.appBundleId &&
          node.visibleToUser !== false &&
          node.enabled !== false)),
  );
  const labelParents = new Set(
    android ? nodes.filter((node) => node.label === label).map((node) => node.parentIndex) : [],
  );
  const matches = nodes.filter(
    (node) =>
      button(node) &&
      (node.label === label || (node.index !== undefined && labelParents.has(node.index))),
  );
  if (matches.length === 1) return matches[0];
  if (android && matches.length > 1) {
    const first = matches[0]!;
    if (matches.every((node) => JSON.stringify(node.rect) === JSON.stringify(first.rect)))
      return first;
  }
  return undefined;
}
