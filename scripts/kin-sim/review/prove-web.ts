// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- writes isolated browser review packets and CLI status.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import type { SimBrand } from "../brand/state.ts";
import { hostAudit, requireFreeDisk } from "../capture/host-audit.ts";
import { readHost } from "../capture/host.ts";
import { writeJson } from "../capture/manifest.ts";
import { probePress } from "../capture/motion-input.ts";
import type { motionNumbers } from "../capture/motion-analysis.ts";
import { runWeb, signInWeb } from "../capture/web.ts";
import { targetOf } from "../capture/web-actions.ts";
import { listScenarios } from "../core/scenarios.ts";
import { writePress, writeReviewPage } from "./web-packet.ts";
import { planMotion, webMarks } from "./web-plan.ts";

export function requireMotionBrand(brand: SimBrand | undefined) {
  if (
    brand?.variant !== "avalon-flow" ||
    brand.profile !== "web" ||
    brand.switches.VITE_KIN_WEB_ONLY !== "1" ||
    !brand.brandingDigest
  )
    throw new Error("Motion review requires a branded Avalon Flow Kin-only web instance");
  return brand;
}

export function requireScrollEvidence(
  scroll: Pick<
    ReturnType<typeof motionNumbers>[number]["scroll"],
    "changedFrames" | "input" | "momentumFrames"
  >,
  width: number,
) {
  if (scroll.changedFrames < 15)
    throw new Error(
      `Scroll gesture did not produce 15 moving frames (observed ${scroll.changedFrames})`,
    );
  if (width === 390 && (scroll.input !== "touch drag" || scroll.momentumFrames < 2))
    throw new Error("Narrow scroll did not show a trusted touch drag plus post-release momentum");
}

export async function runMotionReview(instance: string, args: readonly string[]) {
  const { values } = NodeUtil.parseArgs({
    args: [...args],
    options: {
      out: { type: "string" },
      only: { type: "string" },
      width: { type: "string", default: "390" },
    },
  });
  const { out, only, width } = values;
  if (!out || !only || (width !== "390" && width !== "1440"))
    throw new Error(
      "Use --instance <name> --out <fresh directory> --only <all|id,id> [--width 390|1440]",
    );
  if (process.env.KIN_VERIFY_HEADLESS !== "1")
    throw new Error("Set KIN_VERIFY_HEADLESS=1 before starting a motion review");
  await requireFreeDisk(10);
  const host = await readHost(instance, process.env, true);
  const brand = requireMotionBrand(host.brand);
  const all = await listScenarios();
  const ids = only === "all" ? [...webMarks] : only.split(",");
  const selected = ids.map((id) => {
    const entry = all.find(({ scenario }) => scenario.id === id);
    if (!entry?.scenario.motion) throw new Error(`No motion scenario: ${id}`);
    return { ...entry, plan: planMotion(entry.scenario, Number(width)) };
  });
  await NodeFSP.mkdir(NodePath.resolve(out));
  const audit = await hostAudit();
  const pose = {
    width: Number(width),
    height: width === "390" ? 844 : 900,
    theme: "light",
  } as const;
  const signedIn = await signInWeb(host, selected[0]!.plan.main);
  const commit = NodeChildProcess.execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  const ledger: Array<{ id: string; status: "captured" | "failed"; detail?: string }> = [];
  try {
    for (const { path, scenario, plan } of selected) {
      const dir = NodePath.resolve(out, scenario.id);
      try {
        await NodeFSP.mkdir(dir);
        const { main, index, action } = plan;
        let press: Awaited<ReturnType<typeof probePress>> | undefined;
        let pressWarning: string | undefined;
        if (action.do === "tap") {
          // Replay the prefix in a fresh browser context. Cancel the held press and stop before the result witness.
          const complete = new Error("Press pass complete");
          const { after: _, afterSteps: __, ...proof } = main.webProof!;
          const steps = plan.poseSteps.slice(0, index - plan.before.length);
          try {
            await runWeb(
              host,
              signedIn,
              {
                ...main,
                motion: false,
                webProof: {
                  ...proof,
                  steps,
                  narrowSteps: steps,
                  preparePage: async (page) => {
                    await page.emulateMedia({ reducedMotion: "no-preference" });
                    await scenario.webProof?.preparePage?.(page);
                  },
                  check: async (page) => {
                    const target = targetOf(page, action.target, "tap")
                      .filter({ visible: true })
                      .first();
                    press = await probePress(page, target);
                    throw complete;
                  },
                },
              },
              path,
              pose,
              dir,
              audit,
            );
          } catch (error) {
            if (!(error instanceof Error && error.cause === complete))
              pressWarning = `Held replay unavailable: ${String(error).split("\n", 1)[0]?.slice(0, 220)}`;
          }
        }
        const result = await runWeb(host, signedIn, main, path, pose, dir, audit);
        const folder = `action-${String(index + 1).padStart(2, "0")}`;
        const actionDir = NodePath.join(dir, "motion", folder);
        const timeline = JSON.parse(
          await NodeFSP.readFile(NodePath.join(actionDir, "timeline.json"), "utf8"),
        ) as ReturnType<typeof motionNumbers>[number];
        if (action.do === "scroll") requireScrollEvidence(timeline.scroll, pose.width);
        const pressEvidence = press ? await writePress(actionDir, press, pose, audit) : undefined;
        await writeJson(NodePath.join(dir, "provenance.json"), {
          scenario: scenario.id,
          intent: scenario.title,
          role: main.as,
          pose,
          commit,
          browser: signedIn.browser.version(),
          witness: result.witness,
          ruleHits: result.ruleHits,
          reducedMotion: "no-preference",
          build: brand.variant,
          brand,
          pressWarning,
        });
        await writeReviewPage(
          dir,
          `motion/${folder}`,
          scenario.title,
          pose.width,
          pressEvidence,
          pressWarning,
        );
        ledger.push({
          id: scenario.id,
          status: "captured",
          ...(pressWarning ? { detail: pressWarning } : {}),
        });
        console.log(`ok ${scenario.id} via ${result.witness.join(", ")}`);
      } catch (error) {
        const detail = String(error).slice(0, 1500);
        ledger.push({ id: scenario.id, status: "failed", detail });
        console.error(`failed ${scenario.id}: ${detail}`);
      }
      await writeJson(NodePath.join(out, "ledger.json"), ledger);
    }
  } finally {
    await signedIn.browser.close();
  }
  const failed = ledger.filter(({ status }) => status === "failed").length;
  if (failed) throw new Error(`${failed}/${ledger.length} motion marks failed; see ledger.json`);
}
