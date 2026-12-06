// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - captures the isolated clients scenarios from a local CLI.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import type { Locator, Page } from "playwright-core";
import { SIZES } from "../../../kin-lookbook/manifest.ts";
import { deviceInvite } from "../../../kin-verify/actors.ts";
import {
  instanceOf,
  mintPairing,
  readState,
  ROOT,
  stopTree,
} from "../../../kin-verify/instance.ts";
import * as Web from "../../../kin-verify/web.ts";
import { listScenarios } from "../../core/scenarios.ts";
import type { SimScenario } from "../../types.ts";

const actors = { owner: "owner", "co-owner": "meera", lead: "dev", teammate: "zoya" };

function visibleTarget(page: Page, target: string): Locator {
  const exact = { exact: true };
  return (
    target.startsWith("css=") || target.startsWith("role=")
      ? page.locator(target)
      : page
          .getByRole("button", { ...exact, name: target })
          .or(page.getByLabel(target, exact))
          .or(page.getByText(target, exact))
  )
    .filter({ visible: true })
    .first();
}

async function play(page: Page, scenario: SimScenario) {
  const timeout = 8_000;
  for (const step of scenario.steps ?? []) {
    if (step.do === "wait" && step.target === undefined) {
      await page.waitForTimeout(step.ms ?? 250);
      continue;
    }
    if (step.target === undefined) throw new Error(`Missing target for ${step.do}`);
    const target = visibleTarget(page, step.target);
    switch (step.do) {
      case "tap":
        await target.click({ timeout });
        break;
      case "type":
        await target.fill(step.value ?? "", { timeout });
        break;
      case "scroll":
        await target.scrollIntoViewIfNeeded({ timeout });
        break;
      case "wait":
        await target.waitFor({ timeout });
        break;
    }
  }
  const { settle } = scenario;
  if (settle === "idle") {
    await page.waitForLoadState("networkidle", { timeout });
  } else if ("ms" in settle) {
    await page.waitForTimeout(settle.ms);
  } else {
    const marker = visibleTarget(page, settle.text)
      .or(page.getByRole("status", { name: settle.text, exact: true }).filter({ visible: true }))
      .first();
    await marker.waitFor({ timeout });
  }
}

async function prove(out: string, filters: ReadonlyArray<string>, width: string | undefined) {
  const sizes = SIZES.filter((size) => width === undefined || width === String(size.width));
  if (sizes.length === 0) throw new Error("Use --width 390 or --width 1440");
  process.env.KIN_VERIFY_HEADLESS = "1";
  const instance = instanceOf("scclients");
  const state = readState(instance);
  if (state?.web === undefined || !new URL(state.web).hostname.match(/^(localhost|127\.0\.0\.1)$/))
    throw new Error("Start the scclients simulator first.");
  const web = state.web;
  const match = (id: string) =>
    filters.length === 0 ||
    filters.some((filter) => id === filter || id.slice("clients.".length) === filter);
  const selected = (await listScenarios(import.meta.dirname)).filter(
    ({ scenario }) => scenario.open.web !== undefined && match(scenario.id),
  );
  if (selected.length === 0) throw new Error("No matching web scenarios");
  await NodeFSP.mkdir(out, { recursive: true });

  for (const { scenario } of selected) {
    const person = actors[scenario.as];
    const route = scenario.open.web;
    if (route === undefined) continue;
    const previousPid = readState(instance)?.chrome?.[person];
    try {
      const session = await Web.openWeb(instance, person, {
        pairingUrl: () =>
          web + "/pair#token=" + mintPairing(instance, "clients simulator proof").token,
        inviteSecret: () => deviceInvite(instance, person),
      });
      const { page } = session;
      page.setDefaultTimeout(15_000);
      page.setDefaultNavigationTimeout(20_000);
      await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      await page.addInitScript((origin) => {
        if (location.origin === origin)
          localStorage.setItem("t3code:theme-appearance-mode", "light");
      }, web);
      const cdp = await page.context().newCDPSession(page);
      for (const { width, height } of sizes) {
        try {
          NodeChildProcess.execFileSync(
            process.execPath,
            ["scripts/kin-sim.ts", "--instance", instance.name, "scenario", "apply", scenario.id],
            { cwd: ROOT, stdio: ["ignore", "pipe", "inherit"], timeout: 25_000 },
          );
          await page.setViewportSize({ width, height });
          await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: width === 390 });
          await page.goto(Web.routeUrl(session, route), { waitUntil: "domcontentloaded" });
          await play(page, scenario);
          await page.screenshot({
            path: NodePath.join(out, `${scenario.id}-${width}.png`),
            scale: "css",
            caret: "hide",
            animations: "disabled",
          });
          console.log(`${scenario.id} ${width} captured`);
        } catch (error) {
          process.exitCode = 1;
          console.error(
            `${scenario.id} ${width}: ${error instanceof Error ? error.message : error}`,
          );
          console.error(
            (
              await page
                .locator("body")
                .ariaSnapshot({ timeout: 3000 })
                .catch(() => "")
            ).slice(0, 4500),
          );
        } finally {
          await page
            .goto("about:blank", { timeout: 5000, waitUntil: "commit" })
            .catch(() => undefined);
        }
      }
    } finally {
      const browserPid = readState(instance)?.chrome?.[person];
      if (browserPid !== previousPid) await stopTree(browserPid);
    }
  }
}

if (import.meta.main) {
  const {
    values,
    positionals: [out, ...ids],
  } = NodeUtil.parseArgs({
    options: { width: { type: "string" } },
    allowPositionals: true,
  });
  if (out === undefined)
    throw new Error("Usage: prove.ts <proof directory> [--width 390|1440] [scenario ids...]");
  void prove(NodePath.resolve(out), ids, values.width).then(
    () => process.exit(process.exitCode ?? 0),
    (error: unknown) => {
      console.error(error);
      process.exit(1);
    },
  );
}
