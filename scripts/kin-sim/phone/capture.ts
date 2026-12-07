// @effect-diagnostics nodeBuiltinImport:off -- snapshots the real device into a private staged pose.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import { type Host } from "../capture/host.ts";
import { withCleanup } from "../capture/lifecycle.ts";
import { writeJson } from "../capture/manifest.ts";
import { runPhone, type CaptureDevice, type TextSize } from "../capture/phone.ts";
import { applyScenario } from "../core/scenarios.ts";
import { collectExpression } from "../kit/phone/collect.ts";
import { inspect } from "../kit/phone/inspector.ts";
import { device as measuringDevice } from "../kit/phone/device.ts";
import { measurePhoneFrame } from "../kit/phone/measure.ts";
import type { PhoneMeasurement } from "../kit/phone/wire.ts";
import type { SimScenario, Theme } from "../types.ts";
import {
  connectPhone,
  disconnectPhone,
  phoneConnection,
  selectFixtureHost,
  type PhoneSession,
} from "./connection.ts";
import { brandedIPhone, requireBrandedIPhone } from "./build.ts";
import {
  requirePhoneAppearance,
  requireRenderedAction,
  requireRenderedWitness,
} from "./rendered-witness.ts";
import { planPhone } from "./plan.ts";
import { requireUnobscuredPhoneWitness, requireWitness, type PhoneWitness } from "./witness.ts";

const swatchFinder = NodePath.resolve(import.meta.dirname, "../kit/phone/swatch.py");
const swatchTap = /^picker-swatch:([0-9a-f]{6}),([0-9a-f]{6}),([0-9a-f]{6})@(\d{1,4}),(\d{1,4})$/i;
const optionalButton = "ax-optional-button:";
const analyzer = NodePath.resolve(import.meta.dirname, "../kit/phone/motion.py");

export async function capturePhonePose(input: {
  readonly host: Host;
  readonly phone: PhoneSession;
  readonly scenario: SimScenario;
  readonly source: string;
  readonly theme: Theme;
  readonly size: TextSize;
  readonly dir: string;
  readonly audit?: (shot: Buffer) => Promise<void>;
}) {
  const { host, phone, source, theme, size, dir } = input;
  const plan = planPhone(input.scenario, phone.scheme, phone.platform);
  const { scenario, witness, link, startWithShelfClosed } = plan;
  const { captureDevice } = phone;
  const native = captureDevice.device;
  const renderedAction = "rendered-action:";
  const device: CaptureDevice = {
    ...native,
    tap: async (selector) => {
      if (selector.startsWith(optionalButton)) {
        const label = selector.slice(optionalButton.length);
        const screen = await phone.snapshot();
        const matches = screen.nodes.filter(
          (node) =>
            node.label === label &&
            node.type === "Button" &&
            node.hittable !== false &&
            node.enabled !== false &&
            node.rect &&
            node.rect.width > 0 &&
            node.rect.height > 0,
        );
        if (matches.length > 1) throw new Error(`Ambiguous optional phone button: ${label}`);
        const match = matches[0];
        if (!match) return;
        await native.tap(
          `@${match.ref}${screen.refsGeneration === undefined ? "" : `~s${screen.refsGeneration}`}`,
        );
        return;
      }
      const swatch = swatchTap.exec(selector);
      if (swatch) {
        const shot = NodePath.join(staged.path, "temporary-picker.png");
        const colors = swatch.slice(1, 4);
        try {
          let found: RegExpMatchArray | null = null;
          for (const reveal of [false, true]) {
            // iOS's photo privacy notice can push its whole grid below largest text.
            if (reveal) await native.scroll(650);
            const deadline = performance.now() + 6_000;
            do {
              await native.screenshot(shot);
              const result = NodeChildProcess.spawnSync(
                "python3",
                ["-B", swatchFinder, shot, ...colors],
                {
                  encoding: "utf8",
                  timeout: 4_000,
                },
              );
              if (result.error) throw result.error;
              if (result.status === 0) found = result.stdout.trim().match(/^(\d+) (\d+)$/);
              if (found || performance.now() >= deadline) break;
              await NodeTimersPromises.setTimeout(200);
            } while (performance.now() < deadline);
            if (found) break;
          }
          if (!found)
            throw new Error("Could not identify exactly one invented swatch in the picker");
          await phone.run("press", found[1]!, found[2]!);
          await phone.run("press", swatch[4]!, swatch[5]!);
        } finally {
          await NodeFSP.rm(shot, { force: true });
        }
        return;
      }
      if (!selector.startsWith(renderedAction)) return native.tap(selector);
      const [label, near] = selector.slice(renderedAction.length).split("|");
      if (!label) throw new Error("Rendered phone action requires an exact label");
      await native.settle("idle");
      const screen = await phone.snapshot();
      const keyboard = screen.nodes.find((node) => node.type === "Keyboard")?.rect;
      const dock = screen.nodes.find((node) => node.type === "TabBar")?.rect;
      const header = screen.nodes.find((node) => node.type === "NavigationBar")?.rect;
      const frame = await inspect(phone.port, collectExpression, process.env.KIN_SIM_METRO_TARGET);
      const rect = requireRenderedAction(frame, label, near);
      if (
        rect.y < (header ? header.y + header.height : 0) ||
        rect.y + rect.height > Math.min(keyboard?.y ?? Infinity, dock?.y ?? Infinity)
      ) {
        throw new Error(`Rendered phone action is covered: ${label}`);
      }
      await phone.run(
        "press",
        String(Math.round(rect.x + rect.width / 2)),
        String(Math.round(rect.y + rect.height / 2)),
      );
    },
  };
  let evidence: Awaited<ReturnType<PhoneSession["snapshot"]>> | undefined;
  const parent = NodePath.dirname(dir);
  await NodeFSP.mkdir(parent, { recursive: true });
  await using staged = await NodeFSP.mkdtempDisposable(NodePath.join(parent, ".phone-pose-"));
  const reset = async () => {
    await host.sim.setRules([]);
    await host.sim.clock(1);
    await host.sim.unloadTape();
    await host.sim.online();
  };
  const kit = await withCleanup(
    async () => {
      await reset();
      if (plan.withoutPairing) {
        if ((await host.sim.state()).connections.some(({ surface }) => surface === "phone"))
          throw new Error("Use a clean, unpaired simulator for the first-run phone recipe");
      } else if (!plan.freshJoin) await connectPhone(host, phone, scenario.as);
      let resolvedLink = host.route(link);
      return runPhone({
        device,
        scenario,
        theme,
        size,
        out: staged.path,
        link: async () => resolvedLink,
        steps: plan.steps,
        offline: (ms) => host.sim.offline(ms),
        ...(plan.afterSteps ? { afterSteps: () => plan.afterSteps!(host.sim) } : {}),
        prepare: async () => {
          if (plan.freshJoin) {
            await phone.launch();
            const connections = (await host.sim.state()).connections;
            if (connections.some((connection) => connection.surface === "phone"))
              await disconnectPhone(host, phone);
            await connectPhone(host, phone, scenario.as);
            await selectFixtureHost(host, phone);
          }
          await applyScenario(host.sim, { path: NodePath.join(source, "scenario.ts"), scenario });
          if (plan.resolveRoute) {
            resolvedLink = await plan.resolveRoute(host.sim, resolvedLink);
            if (
              !resolvedLink.startsWith(`${phone.scheme}://kin/`) ||
              /\s|%7b|\{|:\/\/.*:\/\//i.test(resolvedLink)
            )
              throw new Error("Resolved phone route must stay within the native Kin deep links");
          }
          if (!plan.freshJoin) await phone.launch();
          if (!plan.withoutPairing && (await host.sim.state()).offlineUntil === null)
            await phoneConnection(host, scenario.as);
        },
        beforeSteps: async () => {
          if (!startWithShelfClosed) return;
          const selector = 'label="2 settled threads"';
          await phone.run("scroll", "down", "--until", selector, "--max-passes", "6");
          const screen = await visibleWitness(phone, device, {
            text: "2 settled threads",
            aboveDock: true,
          });
          const shelf = screen.nodes.find(
            (node) => node.label === "2 settled threads" && node.rect && node.rect.height > 0,
          );
          if (!shelf) throw new Error("Seeded Settled shelf was not visible after scrolling");
          if (shelf.value === "expanded") {
            await device.tap(selector);
            await requireClosedShelf(phone);
          }
        },
        verify: async () => {
          if (
            phone.platform === "android" &&
            (!("text" in witness) || witness.aboveDock || witness.scroll)
          )
            await device.settle("idle");
          const snapshot = await visibleWitness(phone, device, witness, size);
          evidence = snapshot;
          if (
            snapshot.nodes.some((node) => /^Showing .+ can't be reached\./.test(node.label ?? ""))
          )
            throw new Error("Skipped stand-in screen: the saved connection's label could appear");
          const hits = (await host.sim.state()).rules
            .filter((rule) => rule.hits > 0)
            .map(({ id, hits }) => ({ id, hits }));
          const missing = plan.ruleHits?.filter((id) => !hits.some((hit) => hit.id === id));
          if (missing?.length)
            throw new Error(`Phone did not hit simulation rules: ${missing.join(", ")}`);
          await writeJson(NodePath.join(staged.path, "witness.json"), {
            hits,
            witness,
            role: scenario.as,
            scenario: scenario.id,
          });
        },
        measure: async (_, out) => {
          const kit = await measurePhoneFrame(
            out,
            measuringDevice(JSON.stringify(phone.argv)),
            phone.port,
            process.env.KIN_SIM_METRO_TARGET,
            true,
            phone.platform,
          );
          const tree = JSON.parse(
            await NodeFSP.readFile(NodePath.join(out, "tree.json"), "utf8"),
          ) as {
            theme?: string;
            nativeApp?: Parameters<typeof requireBrandedIPhone>[0];
            safeArea?: Parameters<typeof requireRenderedWitness>[0]["safeArea"];
            safeAreaFrame?: Parameters<typeof requireRenderedWitness>[0]["safeAreaFrame"];
            nodes?: Parameters<typeof requireRenderedWitness>[0]["nodes"];
            screen?: { fontScale?: number };
          };
          try {
            requirePhoneAppearance(tree, theme, size, phone.platform);
          } catch (error) {
            captureDevice.reset();
            throw error;
          }
          if (phone.build === brandedIPhone.variant) requireBrandedIPhone(tree.nativeApp);
          if (phone.platform === "android") {
            if (!evidence || !tree.safeArea)
              throw new Error("Android capture has no native snapshot or rendered safe area");
            requireWitness(evidence, witness, tree.safeArea);
          }
          if (witness.unobscured) {
            const { findings } = JSON.parse(
              await NodeFSP.readFile(NodePath.join(out, "phone-measurement.json"), "utf8"),
            ) as PhoneMeasurement;
            requireUnobscuredPhoneWitness(witness, findings);
          }
          if (witness.rendered) {
            const rect = requireRenderedWitness(tree, witness.rendered, phone.platform);
            await writeJson(NodePath.join(out, "rendered-witness.json"), {
              witness: witness.rendered,
              rect,
            });
          }
          return kit;
        },
        analyzeMotion: async (out, telemetry, inputs) => {
          const events = NodePath.join(out, "inputs.json");
          const meta = NodePath.join(out, "recording.json");
          await writeJson(meta, { showTouches: false });
          await writeJson(
            events,
            inputs.map(({ action, atMs }) => ({
              kind: action,
              tMs: atMs,
              timingSource: "host-command-dispatch-estimate",
            })),
          );
          NodeChildProcess.execFileSync(
            "python3",
            [
              "-B",
              analyzer,
              NodePath.join(out, "video.mp4"),
              out,
              "--metadata",
              meta,
              ...(telemetry ? ["--telemetry", telemetry] : ["--extra-events", events]),
            ],
            { stdio: "inherit" },
          );
        },
      });
    },
    reset,
    "Phone capture and simulator reset failed",
  );
  await input.audit?.(await NodeFSP.readFile(NodePath.join(staged.path, "shot.png")));
  await NodeFSP.rename(staged.path, dir);
  return {
    findings: kit.findings?.length ?? 0,
    targets: kit.targets?.length ?? 0,
    motion: scenario.motion === true,
  };
}

async function requireClosedShelf(phone: PhoneSession) {
  await phone.run("wait", "stable", "300", "5000");
  requireWitness(await phone.snapshot(), { text: "2 settled threads", expanded: false });
}

const scrollFrame = (snapshot: Awaited<ReturnType<PhoneSession["snapshot"]>>) =>
  JSON.stringify(
    snapshot.nodes.flatMap(({ label, text, rect }) => {
      const cue = label ?? (snapshot.androidSnapshot ? text : undefined);
      return cue === undefined || rect === undefined
        ? []
        : [[cue, Math.round(rect.x), Math.round(rect.y), Math.round(rect.height)]];
    }),
  );

async function visibleWitness(
  phone: PhoneSession,
  device: CaptureDevice,
  witness: PhoneWitness,
  size: TextSize = "normal",
) {
  let snapshot = await phone.snapshot();
  if (witness.aboveDock || witness.scroll) {
    const passes = witness.scroll ? (size === "largest" ? 12 : 5) : 2;
    for (let attempt = 0; attempt < passes; attempt++) {
      try {
        requireWitness(snapshot, witness);
        return snapshot;
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("Development error overlay"))
          throw error;
        const prior = scrollFrame(snapshot);
        await device.scroll(witness.scroll === "up" ? -340 : 340);
        await device.settle("idle");
        snapshot = await phone.snapshot();
        if (scrollFrame(snapshot) === prior) break;
      }
    }
  } else if ("text" in witness) {
    try {
      requireWitness(snapshot, witness);
      return snapshot;
    } catch {
      await phone.run("wait", "text", witness.text, "12000");
      snapshot = await phone.snapshot();
    }
  }
  if (phone.platform === "android" && !witness.scroll && !witness.aboveDock) {
    try {
      requireWitness(snapshot, witness);
    } catch {
      await device.settle("idle");
      snapshot = await phone.snapshot();
    }
  }
  requireWitness(snapshot, witness);
  return snapshot;
}
