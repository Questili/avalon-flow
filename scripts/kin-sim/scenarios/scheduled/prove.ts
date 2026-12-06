// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalDate:off - isolated screenshot runner.
import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";
import type { Page } from "playwright-core";
import { SIZES } from "../../../kin-lookbook/manifest.ts";
import { agentOf, deviceInvite, directChat, rpcAs } from "../../../kin-verify/actors.ts";
import {
  instanceOf,
  mintPairing,
  readSeed,
  readState,
  stopTree,
} from "../../../kin-verify/instance.ts";
import { openWeb, routeUrl, snapshot, type WebSession } from "../../../kin-verify/web.ts";
import { simHandle } from "../../core/handle.ts";
import { applyScenario, listScenarios } from "../../core/scenarios.ts";
import { measure } from "../../kit/web/measure.ts";
import { people, roles, scheduledFixtureTime, type ScheduledScenario } from "./shared.ts";

type Role = ScheduledScenario["as"];

function visibleText(page: Page, text: string, exact = true) {
  return page.getByText(text, { exact }).filter({ visible: true }).first();
}

function target(page: Page, name: string) {
  if (name.startsWith("css:")) return page.locator(name.slice(4)).first();
  if (name.startsWith("dialog-button:")) {
    return page
      .getByRole("alertdialog")
      .last()
      .getByRole("button", { name: name.slice(14), exact: true });
  }
  if (name.startsWith("switch:"))
    return page.getByRole("switch", { name: name.slice(7), exact: true });
  if (name.startsWith("menuitem:"))
    return page.getByRole("menuitem", { name: name.slice(9), exact: true });
  if (name.startsWith("combobox:"))
    return page.getByRole("combobox", { name: name.slice(9), exact: true });
  if (name.startsWith("text:")) return visibleText(page, name.slice(5));
  const exact = page
    .getByRole("button", { name, exact: true })
    .or(page.getByRole("textbox", { name, exact: true }))
    .or(page.getByLabel(name, { exact: true }));
  return exact
    .or(page.getByText(name, { exact: true }))
    .filter({ visible: true })
    .first();
}

async function capture(
  session: WebSession,
  scenario: ScheduledScenario,
  role: Role,
  width: 390 | 1440,
  out: string,
  withKit: boolean,
  navigate: boolean,
) {
  const { page } = session;
  const size = SIZES.find((one) => one.width === width)!;
  const env = readSeed(session.instance)!.environmentId;
  await page.setViewportSize({ width: size.width, height: size.height });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  const touch = await page.context().newCDPSession(page);
  try {
    await touch.send("Emulation.setTouchEmulationEnabled", { enabled: width === 390 });
    if (navigate) {
      const at =
        scenario.id === "scheduled.list-live-reminder"
          ? new Date()
          : new Date(scheduledFixtureTime);
      await page.clock.setFixedTime(at);
      let route = scenario.open.web!.replaceAll(":environmentId", env);
      if (route.startsWith("chat:")) {
        const rpc = await rpcAs(session.instance, people[role]);
        try {
          route = await directChat(rpc, agentOf(session.instance, route.slice(5)).agentId);
        } finally {
          rpc.close();
        }
      }
      await page.goto(routeUrl(session, route), { waitUntil: "commit", timeout: 45_000 });
      for (const step of scenario.steps ?? []) {
        if (step.do === "wait") {
          await NodeTimersPromises.setTimeout(step.ms ?? 250);
        } else {
          const locator = target(page, step.target!);
          switch (step.do) {
            case "tap":
              await locator.click({ timeout: 45_000 });
              break;
            case "type":
              await locator.fill(step.value ?? "", { timeout: 45_000 });
              break;
            case "scroll":
              await locator.scrollIntoViewIfNeeded({ timeout: 45_000 });
              break;
          }
        }
      }
    }
    const { settle, proof } = scenario;
    if (proof?.selector !== undefined) {
      await page
        .locator(proof.selector)
        .filter({ visible: true })
        .first()
        .waitFor({ timeout: 45_000 });
    }
    if (typeof settle === "object" && "text" in settle) {
      await visibleText(page, settle.text).waitFor({ timeout: 45_000 });
    }
    if (typeof settle === "object" && "ms" in settle)
      await NodeTimersPromises.setTimeout(settle.ms);
    for (const text of proof?.visible ?? []) {
      await visibleText(page, text, false).waitFor({ timeout: 12_000 });
    }
    for (const text of proof?.hidden ?? []) {
      await visibleText(page, text).waitFor({ state: "hidden", timeout: 12_000 });
    }
    if (proof?.retry !== undefined) {
      const retry = page.getByRole("button", { name: "Try again", exact: true }).first();
      await retry.waitFor({ state: proof.retry ? "visible" : "hidden", timeout: 12_000 });
    }
    for (const name of proof?.disabled ?? []) {
      const control = target(page, name);
      await control.waitFor({ timeout: 12_000 });
      NodeAssert.ok(await control.isDisabled(), `${name} is enabled`);
    }
    if (proof?.scroll) await target(page, proof.scroll).scrollIntoViewIfNeeded({ timeout: 12_000 });
    const hostFreezeToast = page.locator("[data-position]").filter({
      has: page.locator('[data-slot="toast-title"]').filter({ hasText: / froze for \d+s$/ }),
    });
    const dismiss = hostFreezeToast.getByRole("button", { name: "Dismiss notification" }).first();
    if (await dismiss.isVisible()) await dismiss.click({ timeout: 3000 });
    await hostFreezeToast.first().waitFor({ state: "hidden", timeout: 5000 });
    await page.evaluate(() => document.fonts.ready);
    const name = `${scenario.id}${role === scenario.as ? "" : `-${role}`}-${width}`;
    if (withKit) {
      const kitDir = NodePath.join(out, name);
      await measure(page, kitDir);
      await NodeFSP.copyFile(NodePath.join(kitDir, "shot.png"), NodePath.join(out, `${name}.png`));
    } else {
      await page.screenshot({ path: NodePath.join(out, `${name}.png`), animations: "disabled" });
    }
    console.log(`shot ${scenario.id} ${role} ${width}`);
  } finally {
    await touch.detach();
  }
}

export async function proofModules(ids: ReadonlyArray<string>) {
  const modules = await listScenarios(import.meta.dirname);
  const requested = ids.map((id) => (id.startsWith("scheduled.") ? id : `scheduled.${id}`));
  const selected = modules.filter(
    ({ scenario }) => ids.length === 0 || requested.includes(scenario.id),
  );
  if (ids.length > 0 && selected.length !== ids.length) {
    throw new Error("Some requested Scheduled scenarios were not found");
  }
  return selected;
}

async function main() {
  process.env.KIN_VERIFY_HEADLESS = "1";
  const { values, positionals } = NodeUtil.parseArgs({
    allowPositionals: true,
    options: {
      instance: { type: "string", default: "scsched" },
      out: { type: "string" },
      "all-roles": { type: "boolean" },
      kit: { type: "boolean" },
    },
  });
  if (values.out === undefined)
    throw new Error("Pass --out <proof directory> and optional scenario ids");
  const out = NodePath.resolve(values.out);
  await NodeFSP.mkdir(out, { recursive: true });
  const instance = instanceOf(values.instance);
  const sim = simHandle(instance);
  const web = readState(instance)!.web;
  const selected = await Promise.all(
    (await proofModules(positionals)).map(async (module) => {
      const { default: scenario } = (await import(NodeURL.pathToFileURL(module.path).href)) as {
        readonly default: ScheduledScenario;
      };
      return { module, scenario };
    }),
  );
  let failures = 0;
  try {
    for (const role of roles) {
      const scenes = selected.filter(
        ({ scenario }) =>
          scenario.open.web !== undefined &&
          (values["all-roles"] ? (scenario.proof?.roles ?? roles) : [scenario.as]).includes(role),
      );
      if (scenes.length === 0) continue;
      const person = people[role];
      const session = await openWeb(instance, person, {
        pairingUrl: () =>
          `${web}/pair#token=${mintPairing(instance, "Scheduled scenario proof").token}`,
        inviteSecret: () => deviceInvite(instance, person),
      });
      const browserPid = readState(instance)?.chrome?.[person];
      try {
        for (const { module, scenario } of scenes) {
          try {
            await applyScenario(sim, module);
            let needsNavigation = true;
            for (const width of [390, 1440] as const) {
              await capture(
                session,
                scenario,
                role,
                width,
                out,
                values.kit ?? false,
                needsNavigation,
              );
              needsNavigation = false;
            }
            const expectedHit = scenario.proof?.ruleHit;
            if (expectedHit !== undefined) {
              const hit = (await sim.state()).rules.find(({ id }) => id === expectedHit)?.hits ?? 0;
              NodeAssert.ok(hit > 0, `${expectedHit} did not reach the simulator rule`);
            }
          } catch (error) {
            failures++;
            console.error(`failed ${scenario.id} ${role}`, error);
            console.error(
              await Promise.race([
                snapshot(session, false)
                  .then((state) => state.slice(0, 2600))
                  .catch(() => ""),
                NodeTimersPromises.setTimeout(4000, ""),
              ]),
            );
          }
        }
      } finally {
        await stopTree(browserPid);
      }
    }
  } finally {
    await sim.setRules([]);
  }
  if (failures > 0) process.exitCode = 1;
  process.exit(process.exitCode ?? 0);
}

if (import.meta.main) {
  void main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
