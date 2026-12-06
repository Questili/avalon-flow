// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - writes isolated browser proof and CLI diagnostics.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { Locator, Page } from "playwright-core";
import { SIZES } from "../../../kin-lookbook/manifest.ts";
import { deviceInvite } from "../../../kin-verify/actors.ts";
import { instanceOf, mintPairing, readState, ROOT } from "../../../kin-verify/instance.ts";
import * as Web from "../../../kin-verify/web.ts";
import { simHandle } from "../../core/handle.ts";
import { listScenarios } from "../../core/scenarios.ts";
import type { SimScenario } from "../../types.ts";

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

async function capture(session: Web.WebSession, scenario: SimScenario, out: string) {
  const { page } = session;
  const url = new URL(scenario.open.web ?? "", session.web);
  if (url.origin !== session.web || url.pathname !== "/kin") {
    throw new Error("Proof needs a /kin route on the isolated web origin");
  }
  const touch = await page.context().newCDPSession(page);
  try {
    for (const size of SIZES) {
      await page.goto("about:blank");
      NodeChildProcess.execFileSync(
        process.execPath,
        [
          "scripts/kin-sim.ts",
          "--instance",
          session.instance.name,
          "scenario",
          "apply",
          scenario.id,
        ],
        { cwd: ROOT },
      );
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
      await page.evaluate(async () => {
        await (globalThis as unknown as { document: { fonts: { ready: Promise<unknown> } } })
          .document.fonts.ready;
      });
      const state = await simHandle(session.instance).state();
      for (const rule of scenario.rules ?? []) {
        if (!state.rules.some((entry) => entry.id === rule.id && entry.hits > 0)) {
          throw new Error(`Rule did not hit: ${rule.id}`);
        }
      }
      const path = NodePath.join(out, `${scenario.id}-${size.width}.png`);
      await Web.screenshot(session, path, false);
      console.log(path);
    }
  } finally {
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
  let failed = false;
  for (const id of ids) {
    const scenario = modules.find((entry) => entry.scenario.id === id)?.scenario;
    if (scenario === undefined) throw new Error(`Unknown scenario: ${id}`);
    if (scenario.open.web === undefined) continue;
    const person = personFor[scenario.as];
    const sim = simHandle(instance);
    await sim.online();
    await sim.setRules([]);
    const session = await Web.openWeb(instance, person, {
      pairingUrl: () =>
        web + "/pair#token=" + mintPairing(instance, "Settings scenario proof").token,
      inviteSecret: () => deviceInvite(instance, person),
    });
    await session.page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    try {
      await capture(session, scenario, out);
    } catch (error) {
      failed = true;
      console.error(id, error instanceof Error ? error.message : String(error));
      console.error((await Web.snapshot(session, true)).slice(0, 5000));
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
