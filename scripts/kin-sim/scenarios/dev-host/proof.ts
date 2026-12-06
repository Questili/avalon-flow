// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - writes captures for an isolated simulator.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import type { CDPSession, Page } from "playwright-core";
import { SIZES } from "../../../kin-lookbook/manifest.ts";
import { agentOf, deviceInvite, directChat, rpcAs } from "../../../kin-verify/actors.ts";
import {
  instanceOf,
  mintPairing,
  ORG,
  readSeed,
  readState,
  stopTree,
} from "../../../kin-verify/instance.ts";
import * as Web from "../../../kin-verify/web.ts";
import { simHandle } from "../../core/handle.ts";
import { applyScenario, listScenarios } from "../../core/scenarios.ts";
import type { SimHandle, SimScenario } from "../../types.ts";

type Size = (typeof SIZES)[number];
type CaptureStep = NonNullable<SimScenario["steps"]>[number];

function locate(page: Page, target: string) {
  if (target.startsWith("css=")) {
    return page.locator(target.slice(4)).filter({ visible: true }).first();
  }
  const role = /^role=([^:]+):(.*)$/.exec(target);
  if (role !== null) {
    return page
      .getByRole(role[1] as Parameters<Page["getByRole"]>[0], { name: role[2]!, exact: true })
      .first();
  }
  return page.getByText(target, { exact: true }).filter({ visible: true }).first();
}

async function drive(page: Page, step: CaptureStep, sim: SimHandle, size: Size) {
  const { target, ms } = step;
  if (target === undefined) {
    await page.waitForTimeout(ms ?? 100);
    return;
  }
  if (target === "narrow section picker") {
    if (size.width === 390) await locate(page, "role=combobox:Section").click();
    return;
  }
  if (target.startsWith("key=")) {
    await page.keyboard.press(target.slice(4));
    return;
  }
  if (target === "sim=offline") {
    await sim.offline(ms ?? 60_000);
    return;
  }
  const control = locate(page, target);
  switch (step.do) {
    case "tap":
      await control.click();
      break;
    case "type":
      await control.fill(step.value ?? "");
      break;
    case "scroll":
      await control.scrollIntoViewIfNeeded();
      break;
    case "wait":
      await control.waitFor({ state: "visible", ...(ms === undefined ? {} : { timeout: ms }) });
      break;
  }
}

async function sizePage(page: Page, cdp: CDPSession, size: Size) {
  await page.setViewportSize({ width: size.width, height: size.height });
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: size.width === 390 });
}

async function settle(page: Page, until: SimScenario["settle"]) {
  if (until === "idle") {
    await page.waitForLoadState("networkidle");
  } else if ("ms" in until) {
    await page.waitForTimeout(until.ms);
  } else {
    const target = locate(page, until.text);
    await target.waitFor({ state: "visible" });
    await target.scrollIntoViewIfNeeded();
  }
  await page.evaluate(async () => void (await document.fonts.ready));
}

const exists = (path: string) =>
  NodeFSP.access(path).then(
    () => true,
    () => false,
  );

async function main() {
  const { values } = NodeUtil.parseArgs({
    options: {
      instance: { type: "string", default: "scdevhost" },
      out: { type: "string" },
      only: { type: "string", multiple: true },
      width: { type: "string" },
      theme: { type: "string", default: "light" },
      missing: { type: "boolean", default: false },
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

  let active:
    | { readonly actor: string; readonly session: Web.WebSession; readonly pid: number | undefined }
    | undefined;
  const grouped = [...modules].sort((left, right) =>
    left.scenario.as.localeCompare(right.scenario.as),
  );
  try {
    for (const entry of grouped) {
      const { scenario } = entry;
      const targets = [];
      for (const size of sizes) {
        const path = NodePath.join(out, `${scenario.id}-${size.width}`);
        if (!values.missing || !(await exists(path + ".png"))) targets.push({ size, path });
      }
      if (targets.length === 0) continue;
      const actor = aliases[scenario.as];
      if (active?.actor !== actor) {
        await stopTree(active?.pid);
        active = undefined;
        await sim.online();
        await sim.setRules([]);
        const session = await Web.openWeb(instance, actor, {
          pairingUrl: () => web + "/pair#token=" + mintPairing(instance, "dev-host proof").token,
          inviteSecret: () => deviceInvite(instance, actor),
        });
        active = { actor, session, pid: readState(instance)?.chrome?.[actor] };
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
        page.setDefaultTimeout(12_000);
        await page
          .context()
          .grantPermissions(["clipboard-read", "clipboard-write"], { origin: web });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      }
      const session = active.session;
      const { page } = session;
      const cdp = await page.context().newCDPSession(page);
      let prepared = false;
      const keepPickerOpen = scenario.steps?.at(-1)?.target === "narrow section picker";
      try {
        for (const { size, path } of targets) {
          let operation = "open route";
          try {
            if (!prepared || keepPickerOpen) {
              await page.goto("about:blank");
              await sizePage(page, cdp, keepPickerOpen ? size : SIZES[0]);
              const routeTemplate = scenario.open.web!;
              let chatId = seed.agents.chief!.ownerChatId;
              if (routeTemplate.includes(":chiefChatId") && actor !== "owner") {
                await sim.online();
                await sim.setRules([]);
                const rpc = await rpcAs(instance, actor);
                try {
                  chatId = await directChat(rpc, agentOf(instance, "chief").agentId);
                } finally {
                  rpc.close();
                }
              }
              await applyScenario(sim, entry);
              const route = routeTemplate
                .replaceAll(":environmentId", seed.environmentId)
                .replaceAll(":orgId", ORG)
                .replaceAll(":chiefChatId", chatId);
              await page.goto(Web.routeUrl(session, route), { waitUntil: "domcontentloaded" });
              for (const step of scenario.steps ?? []) {
                operation = `${step.do} ${step.target ?? ""}`;
                await drive(page, step, sim, keepPickerOpen ? size : SIZES[0]);
              }
              prepared = true;
            }
            await sizePage(page, cdp, size);
            operation = "settle";
            await settle(page, scenario.settle);
            if (keepPickerOpen && size.width === 390)
              await locate(page, "role=option:Allowances").waitFor({ state: "visible" });
            operation = "screenshot";
            const hostNotice = page
              .locator(
                '[data-position]:has([data-slot="toast-title"]:text-matches("froze for [0-9]+s")) [data-slot="toast-close"]',
              )
              .filter({ visible: true })
              .first();
            if (await hostNotice.isVisible()) {
              await hostNotice.click();
              await hostNotice.waitFor({ state: "hidden" });
            }
            await page.screenshot({ path: path + ".png", animations: "disabled", timeout: 10_000 });
            await NodeFSP.rm(path + ".failed.png", { force: true });
            await NodeFSP.rm(path + ".failed.txt", { force: true });
            console.log(`OK ${scenario.id} ${size.width} ${path}.png`);
          } catch (error) {
            process.exitCode = 1;
            const failurePath = path + ".failed";
            await page
              .screenshot({ path: failurePath + ".png", animations: "disabled", timeout: 3_000 })
              .catch(() => undefined);
            const snapshot = await Web.snapshot(session, true).catch(() => "");
            console.error(
              `FAIL ${scenario.id} ${size.width} ${operation} ${String(error).split("Call log:")[0]}`,
            );
            await NodeFSP.writeFile(failurePath + ".txt", snapshot);
          }
        }
      } finally {
        await cdp.detach();
      }
    }
  } finally {
    await stopTree(active?.pid);
    await sim.online();
    await sim.setRules([]);
  }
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
