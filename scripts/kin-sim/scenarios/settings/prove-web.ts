// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - writes isolated browser proof and CLI diagnostics.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { Locator, Page } from "playwright-core";
import { SIZES } from "../../../kin-lookbook/manifest.ts";
import { deviceInvite } from "../../../kin-verify/actors.ts";
import { instanceOf, mintPairing, readState } from "../../../kin-verify/instance.ts";
import * as Web from "../../../kin-verify/web.ts";
import { simHandle } from "../../core/handle.ts";
import { applyScenario, listScenarios, type ScenarioModule } from "../../core/scenarios.ts";
import type { SimHandle, SimScenario } from "../../types.ts";

const personFor = { owner: "owner", "co-owner": "meera", lead: "dev", teammate: "zoya" } as const;
const timeout = 12_000;

type Step = NonNullable<SimScenario["steps"]>[number];

function locate(page: Page, target: string, action: Step["do"]): Locator {
  if (target.startsWith("css=")) return page.locator(target);
  const exactName = { name: target, exact: true };
  if (action === "type") {
    return page
      .getByLabel(target, { exact: true })
      .or(page.getByPlaceholder(target, { exact: true }));
  }
  if (action === "tap") {
    return page
      .getByRole("button", exactName)
      .or(page.getByRole("link", exactName))
      .or(page.getByRole("menuitem", exactName))
      .or(page.getByRole("option", exactName))
      .or(page.getByRole("switch", exactName))
      .or(page.getByRole("tab", exactName))
      .or(page.getByRole("combobox", exactName));
  }
  return page.getByText(target, { exact: true });
}

async function doStep(page: Page, step: Step) {
  if (step.do === "wait" && step.target === undefined) {
    if (step.ms === undefined) throw new Error("Wait needs a target or duration");
    await page.waitForTimeout(step.ms);
    return;
  }
  if (step.target === undefined) throw new Error(`${step.do} needs a target`);
  const target = locate(page, step.target, step.do).filter({ visible: true });
  switch (step.do) {
    case "tap":
      await target.click({ timeout });
      return;
    case "type":
      if (step.value === undefined) throw new Error("Type needs a value");
      await target.fill(step.value, { timeout });
      return;
    case "scroll":
      await target.scrollIntoViewIfNeeded({ timeout });
      return;
    case "wait":
      await target.waitFor({ timeout: step.ms ?? timeout });
      return;
  }
}

async function capture(
  session: Web.WebSession,
  module: ScenarioModule,
  sim: SimHandle,
  out: string,
) {
  const { page } = session;
  const { scenario } = module;
  const url = new URL(scenario.open.web ?? "", session.web);
  if (url.origin !== session.web || url.pathname !== "/kin") {
    throw new Error("Proof needs a /kin route on the isolated web origin");
  }
  const touch = await page.context().newCDPSession(page);
  const popups: Page[] = [];
  const rememberPopup = (popup: Page) => {
    popups.push(popup);
  };
  page.on("popup", rememberPopup);
  try {
    for (const size of SIZES) {
      await page.goto("about:blank");
      await applyScenario(sim, module);
      await page.setViewportSize({ width: size.width, height: size.height });
      await touch.send("Emulation.setTouchEmulationEnabled", { enabled: size.width === 390 });
      await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await page
        .getByRole("dialog", { name: "Settings", exact: true })
        .waitFor({ timeout: 75_000 });
      for (const step of scenario.steps ?? []) await doStep(page, step);
      if (scenario.settle === "idle") {
        await page.waitForLoadState("networkidle", { timeout });
      } else if ("text" in scenario.settle) {
        const anchor = page
          .getByText(scenario.settle.text, { exact: true })
          .filter({ visible: true });
        await anchor.scrollIntoViewIfNeeded({ timeout });
      } else {
        await page.waitForTimeout(scenario.settle.ms);
      }
      if (popups.length > 0) await page.bringToFront();
      await page.evaluate(async () => {
        const { document } = globalThis as unknown as {
          document: {
            fonts: { ready: Promise<unknown> };
            getAnimations(): ReadonlyArray<{
              playState: string;
              finished: Promise<unknown>;
              effect: { getComputedTiming(): { endTime: number } } | null;
            }>;
          };
        };
        await document.fonts.ready;
        const transitions = document
          .getAnimations()
          .filter(
            (animation) =>
              animation.playState === "running" &&
              animation.effect !== null &&
              Number.isFinite(animation.effect.getComputedTiming().endTime),
          );
        await Promise.allSettled(transitions.map((animation) => animation.finished));
      });
      const state = await sim.state();
      for (const rule of scenario.rules ?? []) {
        const active = state.rules.find((entry) => entry.id === rule.id);
        const retired = active === undefined && rule.times !== undefined && rule.times > 0;
        if (!retired && (active?.hits ?? 0) === 0) throw new Error(`Rule did not hit: ${rule.id}`);
      }
      const path = NodePath.join(out, `${scenario.id}-${size.width}.png`);
      await Web.screenshot(session, path, false);
      console.log(path);
      await Promise.all(popups.splice(0).map((popup) => popup.close()));
    }
  } finally {
    page.off("popup", rememberPopup);
    await Promise.all(popups.map((popup) => popup.close()));
    await touch.detach();
  }
}

async function main() {
  const [instanceName, output, ...requested] = process.argv.slice(2);
  if (instanceName === undefined || output === undefined) {
    throw new Error("usage: prove-web.ts <instance> <proof-dir> [scenario-id ...]");
  }
  const instance = instanceOf(instanceName);
  const state = readState(instance);
  if (state?.web === undefined) throw new Error("Start the selected isolated simulator first");
  const { web } = state;
  const out = NodePath.resolve(output);
  NodeFS.mkdirSync(out, { recursive: true });
  const modules = await listScenarios(import.meta.dirname);
  const ids = requested.length === 0 ? modules.map(({ scenario }) => scenario.id) : requested;
  process.env.KIN_VERIFY_HEADLESS = "1";
  const sim = simHandle(instance);
  const sessions = new Map<string, Web.WebSession>();
  let failed = false;
  for (const id of ids) {
    const module = modules.find((entry) => entry.scenario.id === id);
    if (module === undefined) throw new Error(`Unknown scenario: ${id}`);
    const { scenario } = module;
    if (scenario.open.web === undefined) continue;
    const person = personFor[scenario.as];
    let session = sessions.get(person);
    if (session === undefined || session.page.isClosed()) {
      await sim.online();
      await sim.setRules([]);
      session = await Web.openWeb(instance, person, {
        pairingUrl: () =>
          web + "/pair#token=" + mintPairing(instance, "Settings scenario proof").token,
        inviteSecret: () => deviceInvite(instance, person),
      });
      await session.page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      sessions.set(person, session);
    }
    try {
      await capture(session, module, sim, out);
    } catch (error) {
      failed = true;
      console.error(id, error instanceof Error ? error.message : String(error));
      console.error((await Web.snapshot(session, true).catch(() => "")).slice(0, 5000));
    }
  }
  process.exit(failed ? 1 : 0);
}

if (import.meta.main) {
  void main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
