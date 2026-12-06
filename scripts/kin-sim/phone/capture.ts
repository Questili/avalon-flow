// @effect-diagnostics nodeBuiltinImport:off -- snapshots the real device into a private staged pose.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { agentDevice } from "../capture/agent-device.ts";
import { fixtureChatLink, type Host } from "../capture/host.ts";
import { withCleanup } from "../capture/lifecycle.ts";
import { writeJson } from "../capture/manifest.ts";
import { runPhone, type CaptureDevice, type TextSize } from "../capture/phone.ts";
import { applyScenario } from "../core/scenarios.ts";
import { device as measuringDevice } from "../kit/phone/device.ts";
import { measurePhoneFrame } from "../kit/phone/measure.ts";
import type { SimScenario, Theme } from "../types.ts";
import { connectPhone, phoneConnection, type PhoneSession } from "./connection.ts";
import { planPhone } from "./plan.ts";
import { requireWitness, type PhoneWitness } from "./witness.ts";

const analyzer = NodePath.resolve(import.meta.dirname, "../kit/phone/motion.py");

export async function capturePhonePose(input: {
  readonly host: Host;
  readonly phone: PhoneSession;
  readonly scenario: SimScenario;
  readonly source: string;
  readonly theme: Theme;
  readonly size: TextSize;
  readonly dir: string;
}) {
  const { host, phone, source, theme, size, dir } = input;
  const { scenario, steps, witness, link, startWithShelfClosed } = planPhone(
    input.scenario,
    phone.scheme,
  );
  const device = agentDevice(phone.argv, phone.app);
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
      await connectPhone(host, phone, scenario.as);
      return runPhone({
        device,
        scenario,
        steps,
        offline: (ms) => host.sim.offline(ms),
        theme,
        size,
        out: staged.path,
        link: async () => {
          const route = host.route(link);
          return route.includes("{fixtureChat}")
            ? fixtureChatLink(route, (await host.sim.state()).rules)
            : route;
        },
        prepare: async () => {
          await applyScenario(host.sim, { path: NodePath.join(source, "scenario.ts"), scenario });
          await phone.launch();
          if ((await host.sim.state()).offlineUntil === null)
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
          if ("text" in witness && !witness.aboveDock)
            await phone.run("wait", "text", witness.text, "12000");
          else await device.settle("idle");
          const snapshot = await visibleWitness(phone, device, witness);
          if (
            snapshot.nodes.some((node) => /^Showing .+ can't be reached\./.test(node.label ?? ""))
          )
            throw new Error("Skipped stand-in screen: the saved connection's label could appear");
          await writeJson(NodePath.join(staged.path, "witness.json"), {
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
          );
          const tree = JSON.parse(
            await NodeFSP.readFile(NodePath.join(out, "tree.json"), "utf8"),
          ) as {
            theme?: string;
            screen?: { fontScale?: number };
          };
          if (
            tree.theme !== theme ||
            (size === "normal" ? tree.screen?.fontScale !== 1 : (tree.screen?.fontScale ?? 0) <= 2)
          )
            throw new Error(`Phone did not render the requested ${theme} / ${size} pose`);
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

async function visibleWitness(phone: PhoneSession, device: CaptureDevice, witness: PhoneWitness) {
  let snapshot = await phone.snapshot();
  if (witness.aboveDock) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        requireWitness(snapshot, witness);
        return snapshot;
      } catch {
        await device.scroll(450);
        await device.settle("idle");
        snapshot = await phone.snapshot();
      }
    }
  }
  requireWitness(snapshot, witness);
  return snapshot;
}
