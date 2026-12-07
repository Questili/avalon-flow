// @effect-diagnostics nodeBuiltinImport:off globalFetch:off -- drives an authorized test device and observes its isolated server.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import sharp from "sharp";
import * as Schema from "effect/Schema";
import { instanceOf, ORG, readSeed } from "../../kin-verify/instance.ts";
import { metroBrand } from "../brand/metro.ts";
import { readHost } from "../capture/host.ts";
import { parseDeviceArgv } from "../capture/agent-device.ts";
import { hostAudit } from "../capture/host-audit.ts";
import { addresses } from "../core/instance.ts";
import { brandedIPhone, isBrandedPhoneMetro } from "../phone/build.ts";
import {
  connectPhone,
  phoneConnection,
  phoneSession,
  selectFixtureHost,
  type AxSnapshot,
  type PhoneSession,
} from "../phone/connection.ts";
import { phoneOpenFlags, type PhonePlatform } from "../phone/platform.ts";
import { phoneGeometry, phoneTarget, type PhoneGeometry } from "./phone-geometry.ts";
import type { Input, Point } from "./protocol.ts";
import { isolatedOrigin, type SurfaceFactory } from "./surface.ts";

type Run = (args: readonly string[], timeout: number) => Promise<unknown>;

// Short interactive deadlines are independent of the capture tool's cold-launch budget.
function interactive([command, ...target]: PhoneSession["argv"]): Run {
  return (args, timeout) =>
    new Promise((resolve, reject) => {
      const fail = () => reject(new Error(`Phone ${args[0]} did not complete`));
      NodeChildProcess.execFile(
        command,
        [...args, ...target, "--json"],
        { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: Math.max(1, Math.ceil(timeout)) },
        (error, stdout) => {
          if (error) return fail();
          try {
            const result = JSON.parse(stdout) as { success?: boolean; data?: unknown };
            if (!result.success) return fail();
            resolve(result.data);
          } catch {
            fail();
          }
        },
      );
    });
}

function openLink(platform: PhonePlatform, app: string, link: string) {
  return [
    "open",
    app,
    ...(platform === "ios" ? ["--launch-url", link] : [link]),
    ...phoneOpenFlags(platform),
  ];
}

function asSnapshot(value: unknown): AxSnapshot {
  const screen = value as Partial<AxSnapshot> | undefined;
  if (!Array.isArray(screen?.nodes)) throw new Error("Phone accessibility snapshot unavailable");
  return { ...screen, nodes: screen.nodes };
}

const rawSwipe = ["--no-post-gesture-stabilization"];
export function phoneAction(
  input: Input,
  point: Point | null,
  geometry: PhoneGeometry,
  {
    platform,
    app,
    launchUrl,
    metroPort,
    eraseScript,
  }: {
    platform: PhonePlatform;
    app: string;
    launchUrl: string;
    metroPort: number;
    eraseScript: string;
  },
  snapshot?: AxSnapshot,
): readonly (readonly string[])[] {
  const { command, args } = input;
  const open = ["open", app, ...phoneOpenFlags(platform)];
  if (point) {
    const start = geometry.pointArgs(point);
    switch (command) {
      case "tap":
      case "click":
        return [["press", ...start]];
      case "long-press":
        return [["longpress", ...start, "650"]];
      case "swipe":
        return [
          [
            "swipe",
            ...start,
            ...geometry.pointArgs({ x: Number(args[2]), y: Number(args[3]) }),
            ...rawSwipe,
          ],
        ];
      case "scroll": {
        const { top, bottom, left, right } = geometry.scrollBounds(snapshot);
        if (bottom <= top || right <= left) throw new Error("No room for a scrolling gesture");
        const delta = Number(args[2]);
        if (!delta) return [];
        const x = Math.max(left, Math.min(right, point.x));
        const distance = Math.min(bottom - top, Math.max(1, Math.abs(delta)));
        const startY =
          delta > 0
            ? Math.min(bottom, Math.max(top + distance, point.y))
            : Math.max(top, Math.min(bottom - distance, point.y));
        return [
          [
            "swipe",
            ...geometry.pointArgs({ x, y: startY }),
            ...geometry.pointArgs({ x, y: startY - Math.sign(delta) * distance }),
            ...rawSwipe,
          ],
        ];
      }
    }
  }
  switch (command) {
    case "back":
      return platform === "android"
        ? [["back", "--system"]]
        : [
            [
              "gesture",
              "pan",
              "1",
              String(Math.round(geometry.view.height * 0.45)),
              String(Math.round(geometry.view.width * 0.77)),
              "0",
              "450",
            ],
          ];
    case "type":
      return String(args[0]) ? [["type", String(args[0])]] : [];
    case "key":
      if (/^(Enter|Return)$/i.test(String(args[0]))) return [["keyboard", "enter"]];
      if (/^(Delete|Backspace)$/i.test(String(args[0])))
        return [["replay", eraseScript, "--maestro", ...phoneOpenFlags(platform)]];
      throw new Error("Phone keys: Enter, Return, Delete, Backspace");
    case "home-and-return":
      return [["home"], open];
    case "reload":
    case "open-app":
      return [
        [...open, "--metro-port", String(metroPort), "--relaunch"],
        [...openLink(platform, app, launchUrl), ...rawSwipe],
      ];
    default:
      throw new Error("Unsupported phone input");
  }
}

export function notificationLink(value: string, scope: string) {
  // Accept only native, fixture-scoped routes, not setup, pairing, or external URLs.
  const suffix = value.startsWith(scope + "/") ? value.slice(scope.length + 1) : "";
  if (
    !suffix ||
    suffix.length > 2_000 ||
    !suffix.split("/").every((part) => /^[a-zA-Z0-9_-]+$/.test(part))
  )
    throw new Error("Notification must be a native route in this seeded fixture");
  return value;
}

export function matchesDeviceName(
  platform: PhonePlatform,
  reportedName: string | undefined,
  requestedName: string,
) {
  return (
    reportedName === requestedName ||
    (platform === "android" && reportedName?.replaceAll(" ", "_") === requestedName)
  );
}

export function hasInstalledApp(
  platform: PhonePlatform,
  apps: readonly string[] | undefined,
  appId: string,
) {
  return platform === "android"
    ? Boolean(apps?.some((entry) => entry === appId || entry.endsWith(`(${appId})`)))
    : Boolean(apps?.includes(`${brandedIPhone.name} (${appId})`));
}

async function requireDevice(session: PhoneSession, name: string, target: PhoneSession["argv"]) {
  const kind = session.platform === "ios" ? "--udid" : "--serial";
  const index = target.indexOf(kind, 1);
  const id = target[index + 1];
  if (index < 1 || !id)
    throw new Error(`Include the device_open ${kind} flag in KIN_SIM_AGENT_DEVICE`);
  const list = (await session.run("devices")) as {
    devices?: readonly { id: string; platform: string; name: string; kind: string }[];
  };
  const device = list.devices?.find((one) => one.id === id && one.platform === session.platform);
  if (
    !device ||
    !matchesDeviceName(session.platform, device.name, name) ||
    !["simulator", "emulator"].includes(device.kind)
  )
    throw new Error("The pinned agent-device target is not the requested simulator or emulator");
}

async function waitForApp(run: Run) {
  const deadline = performance.now() + 90_000;
  while (performance.now() < deadline) {
    const tree = await run(["snapshot"], Math.min(4_000, deadline - performance.now()))
      .then(asSnapshot)
      .catch(() => null);
    if (
      tree?.nodes.some(
        (node) =>
          node.hittable !== false &&
          node.visibleToUser !== false &&
          [node.label, node.text].some(
            (text) =>
              text === "Settings" ||
              text === "I have a join link" ||
              text === "Welcome to Avalon Flow",
          ),
      )
    )
      return;
    await NodeTimersPromises.setTimeout(250);
  }
  throw new Error("Avalon Flow controls did not render");
}

export class PhoneStartError extends Schema.TaggedError<
  PhoneStartError,
  { readonly brand: unique symbol }
>()("PhoneStartError", { message: Schema.String }) {}

const captureTimeout = 5_000;
export const phoneSurface: SurfaceFactory = {
  open: async (config) => {
    if (config.surface !== "phone") throw new Error("Expected phone configuration");
    const endpoint = addresses(instanceOf(config.instance));
    const server = isolatedOrigin(endpoint.server);
    isolatedOrigin(endpoint.web);
    isolatedOrigin(endpoint.control);
    const host = await readHost(config.instance, process.env, true);
    const seed = readSeed(host.instance);
    if (!seed) throw new Error("No isolated seed");
    const binding = parseDeviceArgv(process.env.KIN_SIM_AGENT_DEVICE ?? "");
    const sessionIndex = binding.indexOf("--session", 1);
    if (
      sessionIndex < 1 ||
      NodePath.basename(binding[0]) !== "agent-device" ||
      NodePath.basename(NodePath.dirname(binding[0])) !== binding[sessionIndex + 1]
    )
      throw new Error("Use the session-bound launcher and targetArgs from device_open");
    const deviceSession = phoneSession({
      ...process.env,
      KIN_SIM_AGENT_DEVICE: JSON.stringify([binding[0]]),
      KIN_SIM_PHONE_PLATFORM: config.platform,
      ...(config.platform === "ios" ? { KIN_SIM_PHONE_BUILD: brandedIPhone.variant } : {}),
    });
    const session =
      config.platform === "ios"
        ? {
            ...deviceSession,
            open: (link: string) => deviceSession.run(...openLink("ios", deviceSession.app, link)),
          }
        : deviceSession;
    const metroPort = Number(process.env.KIN_SIM_PHONE_MANIFEST_PORT ?? session.port);
    if (session.port === 3773 || metroPort === 3773)
      throw new Error("Phone hands requires isolated Metro ports");
    if (session.app !== brandedIPhone.app || session.scheme !== brandedIPhone.scheme)
      throw new Error("Install Avalon Flow Dev before starting phone hands");
    await requireDevice(session, config.device, binding);
    const installed = (await session.run("apps")) as { apps?: readonly string[] };
    if (!hasInstalledApp(config.platform, installed.apps, session.app))
      throw new Error("Install Avalon Flow Dev on the dedicated device first");
    if (!isBrandedPhoneMetro(await metroBrand(session)))
      throw new Error("Start managed branded Metro before starting phone hands");
    const auditPicture = await hostAudit();
    const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "hands-phone-"));
    const eraseScript = NodePath.join(dir, "delete.yaml");
    await NodeFSP.writeFile(eraseScript, `appId: ${session.app}\n---\n- eraseText: 1\n`, {
      mode: 0o600,
    });
    const clean = async () => {
      await NodeFSP.rm(eraseScript, { force: true });
      await NodeFSP.rmdir(dir);
    };
    const run = interactive(session.argv);
    const capture = async (timeout: number) => {
      const path = NodePath.join(dir, "frame.png");
      try {
        const flags = config.platform === "ios" ? ["--pixel-density", "1"] : [];
        await run(["screenshot", path, "--no-stabilize", ...flags], timeout);
        return await NodeFSP.readFile(path);
      } finally {
        await NodeFSP.rm(path, { force: true });
      }
    };
    const close = async () => {
      try {
        await run(["close", session.app], captureTimeout);
      } finally {
        await clean();
      }
    };
    let opened = false;
    let phase = "open Avalon Flow Dev from branded Metro";
    try {
      await session.launch();
      opened = true;
      phase = "set appearance and text size";
      await session.captureDevice.device.setAppearance(config.theme);
      await session.captureDevice.device.setTextSize("normal");
      // The dev client's splash can already match "Avalon Flow" before JS mounts its link handler.
      phase = "wait for the branded app controls";
      await waitForApp(run);
      phase = "pair the seeded person";
      await connectPhone(host, session, config.as);
      phase = "select the isolated host";
      await selectFixtureHost(host, session);
      const scope = session.link(`kin/${seed.environmentId}/${ORG}`);
      const first = session.link("kin");
      phase = "wait for signed-in Chats";
      await session.run("wait", "text", "Chats", "12000");
      await phoneConnection(host, config.as);
      phase = "read the starting viewport";
      let latest = await session.snapshot();
      const initial = sharp(await capture(captureTimeout));
      const dimensions = await initial.metadata();
      const geometry = phoneGeometry(config.platform, latest, dimensions);
      const { view, density } = geometry;
      return {
        view,
        unit: config.platform === "ios" ? "pt" : "dp",
        captureTimeout,
        sampleAfterDispatch: true,
        auditPicture,
        close,
        look: async (timeout) => {
          const png = await capture(timeout);
          const image = sharp(png);
          const frame = await image.metadata();
          if (frame.width !== dimensions.width || frame.height !== dimensions.height)
            throw new Error("Keep the worker phone in its starting orientation");
          const rendered =
            density === 1
              ? png
              : await image.resize(view.width, view.height, { fit: "fill" }).png().toBuffer();
          const statusBottom = Math.min(
            view.height - 1,
            config.platform === "ios"
              ? 44
              : Math.max(
                  24,
                  ...latest.nodes.flatMap(({ systemBar, rect }) =>
                    systemBar === "status" && rect
                      ? [Math.ceil((rect.y + rect.height) / density)]
                      : [],
                  ),
                ),
          );
          // The clock and status icons are visible to the worker but are not app changes.
          const comparisonPng = await sharp(rendered)
            .extract({
              top: statusBottom,
              left: 0,
              width: view.width,
              height: view.height - statusBottom,
            })
            .extend({ top: statusBottom, bottom: 0, left: 0, right: 0, background: "#000" })
            .png()
            .toBuffer();
          return {
            png: rendered,
            comparisonPng,
            address: server,
            title: brandedIPhone.name,
          };
        },
        targetAt: async (point) => {
          latest = asSnapshot(await run(["snapshot"], 3_000));
          return phoneTarget(latest, config.platform, view, point);
        },
        act: async (input, point, timeout) => {
          if (input.command === "wait") {
            await NodeTimersPromises.setTimeout(Number(input.args[0]));
            return;
          }
          const deadline = performance.now() + timeout;
          const plan = phoneAction(
            input,
            point,
            geometry,
            {
              platform: session.platform,
              app: session.app,
              launchUrl: first,
              metroPort,
              eraseScript,
            },
            latest,
          );
          for (const args of plan) {
            const remaining = deadline - performance.now();
            if (remaining <= 0) throw new Error("Phone action timed out");
            await run(args, remaining);
          }
        },
        openNotification: async (link, timeout) => {
          await run(
            [
              ...openLink(session.platform, session.app, notificationLink(link, scope)),
              ...rawSwipe,
            ],
            timeout,
          );
        },
        diagnostics: async () => ({
          consoleErrors: [],
          failedRequests: [],
          ruleHits: await host.sim
            .state()
            .then(({ ruleHits }) => ruleHits ?? {})
            .catch(() => null),
        }),
      };
    } catch {
      if (opened) await close().catch(() => undefined);
      else await clean();
      throw new PhoneStartError({ message: `Could not ${phase} on the bound phone.` });
    }
  },
};
