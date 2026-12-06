// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - standalone browser proof command.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { SIZES } from "../../../kin-lookbook/manifest.ts";
import { agentOf, deviceInvite, directChat, rpcAs } from "../../../kin-verify/actors.ts";
import { instanceOf, mintPairing, readState, stopTree } from "../../../kin-verify/instance.ts";
import { openWeb, routeUrl, type WebSession } from "../../../kin-verify/web.ts";
import { simHandle } from "../../core/handle.ts";
import { applyScenario, listScenarios } from "../../core/scenarios.ts";
import type { SimScenario } from "../../types.ts";

const people = { owner: "owner", "co-owner": "meera", lead: "dev", teammate: "zoya" };
const timeout = 14_000;

function locator(page: WebSession["page"], target: string) {
  const [role, ...name] = target.split("=");
  const options = { name: name.join("="), exact: true };
  switch (role) {
    case "css":
      return page.locator(options.name).first();
    case "partial":
      return page.getByText(options.name, { exact: false }).filter({ visible: true }).first();
    case "combobox":
    case "button":
    case "heading":
    case "menuitem":
    case "link":
    case "option":
    case "searchbox":
    case "status":
    case "textbox":
      return page.getByRole(role, options).first();
    default:
      return page.getByText(target, { exact: true }).filter({ visible: true }).first();
  }
}

async function stepThrough(session: WebSession, steps: SimScenario["steps"]) {
  const { page } = session;
  for (const step of steps ?? []) {
    const target = step.target === undefined ? undefined : locator(page, step.target);
    switch (step.do) {
      case "tap":
        if (target === undefined) throw new Error("A tap needs a target");
        await target.click({ timeout });
        break;
      case "type":
        if (target === undefined || step.value === undefined)
          throw new Error("Typing needs a target and value");
        if (step.target?.startsWith('css=input[type="file"]') === true) {
          await target.setInputFiles(
            {
              name: step.value,
              mimeType: step.value.endsWith(".csv") ? "text/csv" : "text/plain",
              buffer: Buffer.from(
                step.value.endsWith(".csv")
                  ? "Company,Email,Type\nSilverleaf Printworks,hello@silverleaf.example,Client\n"
                  : "Starlit Archive exhibit checklist.\n",
              ),
            },
            { timeout },
          );
        } else {
          await target.fill(step.value, { timeout });
        }
        break;
      case "wait":
        if (target !== undefined) await target.waitFor({ timeout, state: "visible" });
        if (step.ms !== undefined) await page.waitForTimeout(step.ms);
        break;
      case "scroll":
        if (target === undefined) throw new Error("Scrolling needs a target");
        await target.scrollIntoViewIfNeeded({ timeout });
        break;
    }
  }
}

async function sceneRoute(session: WebSession, role: string, route: string) {
  if (!route.startsWith("chat:")) return routeUrl(session, route);
  const agent = agentOf(session.instance, route.slice("chat:".length));
  const rpc = await rpcAs(session.instance, role);
  try {
    return routeUrl(session, await directChat(rpc, agent.agentId));
  } finally {
    rpc.close();
  }
}

async function capture(out: string, ids: string[], instanceName: string) {
  const instance = instanceOf(instanceName);
  const sim = simHandle(instance);
  const scenarios = (await listScenarios(import.meta.dirname)).filter(({ scenario }) =>
    ids.length === 0 ? scenario.open.web !== undefined : ids.includes(scenario.id),
  );
  if (scenarios.length === 0 || (ids.length !== 0 && ids.length !== scenarios.length))
    throw new Error("Select existing web scenario IDs");
  await NodeFSP.mkdir(out, { recursive: true });
  try {
    for (const module of scenarios) {
      const { scenario } = module;
      const role = people[scenario.as];
      const route = scenario.open.web;
      if (route === undefined) throw new Error("A web proof needs a web route");
      await sim.online();
      await sim.setRules([]);
      const session = await openWeb(instance, role, {
        pairingUrl: () =>
          readState(instance)!.web +
          "/pair#token=" +
          mintPairing(instance, "Docs and Files proof").token,
        inviteSecret: () => deviceInvite(instance, role),
      });
      const browserPid = readState(instance)?.chrome?.[role];
      const { page } = session;
      try {
        await page.context().grantPermissions(["clipboard-read", "clipboard-write"], {
          origin: session.web,
        });
        for (const { width, height } of SIZES) {
          await page.goto("about:blank");
          await applyScenario(sim, module);
          await page.setViewportSize({ width, height });
          await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
          await page.goto(await sceneRoute(session, role, route), {
            waitUntil: "domcontentloaded",
          });
          await stepThrough(session, scenario.steps);
          const { settle } = scenario;
          if (settle === "idle") {
            await page.waitForLoadState("networkidle", { timeout });
          } else if ("text" in settle) {
            await locator(page, settle.text).waitFor({ timeout, state: "visible" });
          } else {
            await page.waitForTimeout(settle.ms);
          }
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          const hostWarning = page.getByRole("dialog", { name: /WSL froze/ });
          if (await hostWarning.isVisible()) {
            await hostWarning
              .getByRole("button", { name: "Dismiss notification" })
              .click({ force: true, timeout: 750 })
              .catch(() => undefined);
          }
          await page.screenshot({
            path: NodePath.join(out, scenario.id + "-" + width + ".png"),
            scale: "css",
            caret: "hide",
            animations: "disabled",
            mask: [hostWarning],
            maskColor: "#f5f5f5",
          });
          console.log(scenario.id, width, "captured");
        }
      } catch (error) {
        process.exitCode = 1;
        const message =
          error instanceof Error ? error.message.split("\n").slice(0, 6).join("\n") : String(error);
        console.error(scenario.id, message);
        const snapshot = await page
          .locator("body")
          .ariaSnapshot({ timeout })
          .catch(() => "");
        console.error(snapshot.split("\n").slice(-55).join("\n"));
      } finally {
        await page
          .context()
          .browser()
          ?.close()
          .catch(() => undefined);
        await stopTree(browserPid);
      }
    }
  } finally {
    await sim.online();
    await sim.setRules([]);
  }
}

if (import.meta.main) {
  const [instance, out, ...ids] = process.argv.slice(2);
  if (instance !== "scdocs" || out === undefined)
    throw new Error(
      "Usage: node scripts/kin-sim/scenarios/docs-files/proof.ts scdocs <out> [scenario ids]",
    );
  void capture(out, ids, instance).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
