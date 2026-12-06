// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - writes captures for an isolated simulator.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import type { Page } from "playwright-core";
import { SIZES } from "../../../kin-lookbook/manifest.ts";
import { agentOf, deviceInvite, directChat, rpcAs } from "../../../kin-verify/actors.ts";
import { instanceOf, mintPairing, readSeed, readState } from "../../../kin-verify/instance.ts";
import * as Web from "../../../kin-verify/web.ts";
import { simHandle } from "../../core/handle.ts";
import { applyScenario, listScenarios } from "../../core/scenarios.ts";

function locate(page: Page, target: string) {
  if (target.startsWith("css=")) {
    return page.locator(target.slice(4)).filter({ visible: true }).first();
  }
  const role = /^role=([^:]+):(.*)$/.exec(target);
  if (role !== null) {
    return page
      .getByRole(role[1] as Parameters<Page["getByRole"]>[0], { name: role[2], exact: true })
      .first();
  }
  return page.getByText(target, { exact: true }).filter({ visible: true }).first();
}

async function main() {
  const { values } = NodeUtil.parseArgs({
    options: {
      instance: { type: "string", default: "scdevhost" },
      out: { type: "string" },
      only: { type: "string", multiple: true },
      width: { type: "string" },
      theme: { type: "string", default: "light" },
    },
  });
  if (values.out === undefined) throw new Error("Pass --out <proof directory>.");
  if (values.theme !== "dark" && values.theme !== "light") throw new Error("Use light or dark.");
  const theme = values.theme;
  const out = NodePath.resolve(values.out);
  const instance = instanceOf(values.instance);
  const web = readState(instance)?.web;
  const seed = readSeed(instance);
  if (web === undefined || seed === undefined) throw new Error("Bring up the simulator instance.");
  const sim = simHandle(instance);
  const aliases = { owner: "owner", "co-owner": "meera", lead: "dev", teammate: "zoya" };
  const modules = (await listScenarios(import.meta.dirname)).filter(
    ({ scenario }) =>
      scenario.open.web !== undefined &&
      (values.only === undefined || values.only.some((pattern) => scenario.id.includes(pattern))),
  );
  const sizes = SIZES.filter(
    ({ width }) => values.width === undefined || String(width) === values.width,
  );
  if (modules.length === 0 || sizes.length === 0)
    throw new Error("No matching scenarios or widths.");
  await NodeFSP.mkdir(out, { recursive: true });

  const sessions = new Map<string, Web.WebSession>();
  for (const entry of modules) {
    const actor = aliases[entry.scenario.as];
    let session = sessions.get(actor);
    if (session === undefined) {
      await sim.online();
      await sim.setRules([]);
      session = await Web.openWeb(instance, actor, {
        pairingUrl: () => web + "/pair#token=" + mintPairing(instance, "dev-host proof").token,
        inviteSecret: () => deviceInvite(instance, actor),
      });
      sessions.set(actor, session);
      const { page } = session;
      await page.addInitScript(
        ({ origin, theme }) => {
          if (location.origin !== origin) return;
          localStorage.setItem("t3code:theme-appearance-mode", theme);
          for (const key of ["developer", "developer-corner", "developer-section"])
            localStorage.removeItem(`t3code:kin:${key}`);
        },
        { origin: web, theme },
      );
      page.setDefaultTimeout(8_000);
    }
    const { page } = session;
    const cdp = await page.context().newCDPSession(page);
    try {
      for (const size of sizes) {
        let file = NodePath.join(out, `${entry.scenario.id}-${size.width}.png`);
        try {
          await page.goto("about:blank");
          await page.setViewportSize({ width: size.width, height: size.height });
          await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
          await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: size.width === 390 });
          const requiresChat = entry.scenario.open.web!.includes(":chiefChatId");
          let chatId = seed.agents.chief!.ownerChatId;
          if (requiresChat && actor !== "owner") {
            await sim.online();
            await sim.setRules([]);
            const rpc = await rpcAs(instance, actor);
            try {
              chatId = await directChat(rpc, agentOf(instance, "chief").agentId);
            } finally {
              rpc.close();
            }
          }
          const applied = await applyScenario(sim, entry);
          const route = applied.open
            .web!.replaceAll(":environmentId", seed.environmentId)
            .replaceAll(":orgId", "kin-default")
            .replaceAll(":chiefChatId", chatId);
          await page.goto(Web.routeUrl(session, route), { waitUntil: "domcontentloaded" });
          for (const step of applied.steps ?? []) {
            if (step.target === "narrow section picker" && size.width !== 390) continue;
            if (step.target === "narrow section picker") {
              await locate(page, "role=combobox:Section").click();
              continue;
            }
            if (step.target?.startsWith("key=") && step.do === "tap") {
              await page.keyboard.press(step.target.slice(4));
              continue;
            }
            if (step.target === "sim=offline" && step.do === "tap") {
              await sim.offline(step.ms ?? 60_000);
              continue;
            }
            if (step.target?.startsWith("goto=") && step.do === "tap") {
              const link = step.target.slice(5).replaceAll(":chiefChatId", chatId);
              await page.goto(Web.routeUrl(session, link), { waitUntil: "domcontentloaded" });
              continue;
            }
            if (step.target === undefined) {
              await page.waitForTimeout(step.ms ?? 100);
              continue;
            }
            const target = locate(page, step.target);
            switch (step.do) {
              case "tap":
                await target.click();
                break;
              case "type":
                await target.fill(step.value ?? "");
                break;
              case "scroll":
                await target.scrollIntoViewIfNeeded();
                break;
              case "wait":
                await target.waitFor({ state: "visible", timeout: step.ms ?? 8_000 });
                break;
            }
          }
          if (applied.settle === "idle") {
            await page.waitForLoadState("networkidle");
          } else if ("ms" in applied.settle) {
            await page.waitForTimeout(applied.settle.ms);
          } else {
            const target = locate(page, applied.settle.text);
            await target.waitFor({ state: "visible" });
            await target.scrollIntoViewIfNeeded();
          }
          await page.evaluate(async () => void (await document.fonts.ready));
          await page.screenshot({ path: file, animations: "disabled", timeout: 10_000 });
          console.log(`OK ${entry.scenario.id} ${size.width} ${file}`);
        } catch (error) {
          process.exitCode = 1;
          file = file.replace(/\.png$/, ".failed.png");
          await page
            .screenshot({ path: file, animations: "disabled", timeout: 3_000 })
            .catch(() => undefined);
          const snapshot = await Web.snapshot(session, true).catch(() => "");
          console.error(
            `FAIL ${entry.scenario.id} ${size.width} ${String(error).split("Call log:")[0]} ${file}`,
          );
          await NodeFSP.writeFile(file.replace(/\.png$/, ".txt"), snapshot);
        }
      }
    } finally {
      await cdp.detach();
    }
  }
  await sim.online();
  await sim.setRules([]);
}

if (import.meta.main) {
  void main().then(
    () => process.exit(process.exitCode ?? 0),
    (error) => {
      console.error(error);
      process.exit(1);
    },
  );
}
