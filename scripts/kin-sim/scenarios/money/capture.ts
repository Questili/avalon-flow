// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalTimers:off - isolated scenario proof CLI.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { Page } from "playwright-core";

import { SIZES } from "../../../kin-lookbook/manifest.ts";
import { agentOf, deviceInvite, directChat, rpcAs } from "../../../kin-verify/actors.ts";
import { instanceOf, mintPairing, readState } from "../../../kin-verify/instance.ts";
import * as Web from "../../../kin-verify/web.ts";
import { simHandle } from "../../core/handle.ts";
import { applyScenario, listScenarios } from "../../core/scenarios.ts";
import type { SimScenario } from "../../types.ts";

const people = { owner: "owner", "co-owner": "meera", lead: "dev", teammate: "zoya" };

const witness = (page: Page, text: string) =>
  page
    .getByText(text, { exact: true })
    .or(page.getByLabel(text, { exact: true }))
    .or(page.getByRole("alert").filter({ hasText: text }))
    .or(page.getByRole("status", { name: text, exact: true }))
    .filter({ visible: true })
    .first();

async function routeFor(instance: ReturnType<typeof instanceOf>, person: string, route: string) {
  if (!route.startsWith("chat:")) return route;
  const rpc = await rpcAs(instance, person);
  try {
    return await directChat(rpc, agentOf(instance, route.slice(5)).agentId);
  } finally {
    rpc.close();
  }
}

async function steps(session: Web.WebSession, scenario: SimScenario) {
  for (const step of scenario.steps ?? []) {
    if (step.do === "tap" && step.target !== undefined) {
      const stepName = step.target;
      const controls = [
        "button",
        "menuitem",
        "option",
        "combobox",
        "radio",
        "tab",
        "link",
      ] as const;
      const [first, ...rest] = controls.map((role) =>
        session.page.getByRole(role, { name: stepName, exact: true }),
      );
      const exact = rest.reduce((choices, choice) => choices.or(choice), first!);
      const name = new RegExp(`^${stepName.replace(/[.*+?^$${}()|[\]\\]/g, "\\$&")}(?:\\s|:|$)`);
      const prefix = controls.map((role) => session.page.getByRole(role, { name }));
      const any = prefix
        .reduce((choices, choice) => choices.or(choice), exact)
        .or(
          session.page
            .locator('button, [role="menuitem"], [role="option"]')
            .filter({ hasText: name }),
        )
        .filter({ visible: true });
      await any.first().waitFor({ timeout: 20_000 });
      const preferred = exact.filter({ visible: true });
      await ((await preferred.count()) === 1 ? preferred : any).click({ timeout: 10_000 });
    } else if (step.do === "type" && step.target !== undefined && step.value !== undefined) {
      const field = session.page.getByLabel(step.target, { exact: true }).filter({ visible: true });
      if ((await field.count()) === 1) {
        await field.fill(step.value);
      } else {
        await Web.type(session, step.value, { name: step.target, enter: false });
      }
    } else if (step.do === "wait" && step.target !== undefined) {
      await witness(session.page, step.target).waitFor({ timeout: step.ms ?? 15_000 });
    } else if (step.do === "scroll" && step.target !== undefined) {
      await witness(session.page, step.target).scrollIntoViewIfNeeded();
    } else if (step.do === "wait" && step.ms !== undefined) {
      await new Promise((resolve) => setTimeout(resolve, step.ms));
    } else {
      throw new Error(`Unsupported step: ${JSON.stringify(step)}`);
    }
  }
}

async function main() {
  const [name, out, ...ids] = process.argv.slice(2);
  if (!name || !out || !ids.length) throw new Error("Usage: capture.ts <instance> <out> <id>...");
  if (name !== "scmoney") throw new Error("Use the dedicated scmoney instance");
  process.env.KIN_VERIFY_HEADLESS = "1";
  const instance = instanceOf(name);
  const state = readState(instance);
  if (!state?.web) throw new Error("Start the isolated scmoney simulator first");
  const web = state.web;
  const sim = simHandle(instance);
  const modules = await listScenarios();
  await NodeFSP.mkdir(out, { recursive: true });
  const sessions = new Map<string, Web.WebSession>();
  let failed = 0;
  for (const id of ids) {
    const fixture = modules.find(({ scenario }) => scenario.id === id);
    if (!fixture) throw new Error(`Unknown scenario: ${id}`);
    const { scenario } = fixture;
    if (!scenario.open.web) throw new Error(`${id} has no web route`);
    const person = people[scenario.as];
    let session = sessions.get(person);
    if (session === undefined) {
      session = await Web.openWeb(instance, person, {
        pairingUrl: () =>
          web + "/pair#token=" + mintPairing(instance, "Money simulator proof").token,
        inviteSecret: () => deviceInvite(instance, person),
      });
      sessions.set(person, session);
    }
    const route = await routeFor(instance, person, scenario.open.web);
    const { page } = session;
    for (const size of SIZES) {
      const { width } = size;
      try {
        await page.goto("about:blank");
        await page.setViewportSize(size);
        await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
        await applyScenario(sim, fixture);
        if (scenario.settle === "idle" || "ms" in scenario.settle) {
          await Web.open(session, route);
        } else {
          await page.goto(Web.routeUrl(session, route), { waitUntil: "domcontentloaded" });
        }
        await steps(session, scenario);
        if (scenario.settle !== "idle" && "ms" in scenario.settle) {
          const { ms } = scenario.settle;
          await new Promise((resolve) => setTimeout(resolve, ms));
        }
        if (scenario.settle !== "idle" && "text" in scenario.settle) {
          const anchor = witness(page, scenario.settle.text);
          await anchor.waitFor({ timeout: 25_000 });
          await anchor.scrollIntoViewIfNeeded();
        }
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        const path = NodePath.join(out, `${id}-${width}.png`);
        await page.screenshot({ path, animations: "disabled" });
        console.log(`${id} ${width}: ${path}`);
      } catch (error) {
        failed++;
        console.error(`${id} ${width}: ${error instanceof Error ? error.message : String(error)}`);
        console.error(await Web.snapshot(session, false).catch(() => "No accessible snapshot"));
      }
    }
  }
  return failed;
}

if (import.meta.main) {
  main().then(
    (failed) => process.exit(failed === 0 ? 0 : 1),
    (error: unknown) => {
      console.error(error);
      process.exit(1);
    },
  );
}
