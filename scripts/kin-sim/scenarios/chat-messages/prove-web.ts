// @effect-diagnostics globalConsole:off nodeBuiltinImport:off - isolated browser capture CLI.
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { SIZES } from "../../../kin-lookbook/manifest.ts";
import { agentOf, deviceInvite, directChat, rpcAs } from "../../../kin-verify/actors.ts";
import { instanceOf, mintPairing } from "../../../kin-verify/instance.ts";
import * as Web from "../../../kin-verify/web.ts";
import { simHandle } from "../../core/handle.ts";
import { applyScenario, listScenarios } from "../../core/scenarios.ts";
import type { SimScenario } from "../../types.ts";

const people = { owner: "owner", "co-owner": "meera", lead: "dev", teammate: "zoya" } as const;

async function chatRoute(instance: ReturnType<typeof instanceOf>, person: string, alias: string) {
  const rpc = await rpcAs(instance, person);
  try {
    return await directChat(rpc, agentOf(instance, alias).agentId);
  } finally {
    rpc.close();
  }
}

async function perform(session: Web.WebSession, step: NonNullable<SimScenario["steps"]>[number]) {
  const { page } = session;
  switch (step.do) {
    case "tap":
      if (step.target === undefined) throw new Error("A tap needs an accessible name");
      await page
        .getByRole("button", { name: step.target, exact: true })
        .or(page.getByRole("link", { name: step.target, exact: true }))
        .or(page.getByRole("option", { name: step.target, exact: true }))
        .filter({ visible: true })
        .click();
      break;
    case "type":
      if (step.value === undefined) throw new Error("Type needs a value");
      if (step.target === undefined) throw new Error("Type needs an accessible field name");
      await page
        .getByRole("textbox", { name: step.target, exact: true })
        .or(page.getByRole("combobox", { name: step.target, exact: true }))
        .filter({ visible: true })
        .fill(step.value);
      break;
    case "wait":
      if (step.target !== undefined)
        await page.getByText(step.target).filter({ visible: true }).first().waitFor();
      else if (step.ms !== undefined) await page.waitForTimeout(step.ms);
      break;
    case "scroll":
      if (step.target === undefined) throw new Error("A scroll needs a visible text target");
      await page.getByText(step.target).filter({ visible: true }).first().scrollIntoViewIfNeeded();
      break;
  }
}

async function main() {
  const { values, positionals } = NodeUtil.parseArgs({
    options: {
      instance: { type: "string", default: "scchatmsg" },
      out: { type: "string" },
      theme: { type: "string", default: "light" },
    },
    allowPositionals: true,
  });
  const { instance: name, out, theme } = values;
  if (out === undefined || (theme !== "light" && theme !== "dark") || positionals.length === 0)
    throw new Error(
      "prove-web.ts --instance NAME --out DIR [--theme light|dark] SCENARIO [SCENARIO …]",
    );
  const instance = instanceOf(name);
  const sim = simHandle(instance);
  const modules = await listScenarios(import.meta.dirname);
  let failed = false;
  for (const id of positionals) {
    const item = modules.find(
      ({ scenario }) => scenario.id === id || scenario.id === `chat-messages.${id}`,
    );
    if (item === undefined) throw new Error(`Unknown scenario ${id}`);
    const { scenario } = item;
    if (scenario.open.web === undefined) throw new Error(`${scenario.id} has no web route`);
    try {
      const person = people[scenario.as];
      await sim.online();
      const signedIn = await Web.openWeb(instance, person, {
        pairingUrl: () =>
          sim.web + "/pair#token=" + mintPairing(instance, "kin-sim chat proof").token,
        inviteSecret: () => deviceInvite(instance, person),
      });
      const browser = signedIn.page.context().browser();
      if (browser === null) throw new Error("The isolated browser is not connected");
      const storageState = await signedIn.page.context().storageState();
      await applyScenario(sim, item);
      const route = scenario.open.web.startsWith("chat:")
        ? await chatRoute(instance, person, scenario.open.web.slice(5))
        : scenario.open.web;
      for (const size of SIZES) {
        const context = await browser.newContext({
          viewport: { width: size.width, height: size.height },
          hasTouch: size.width === 390,
          colorScheme: theme,
          reducedMotion: "reduce",
          storageState,
        });
        try {
          await context.addInitScript(
            ({ origin, mode }) => {
              if (location.origin === origin)
                localStorage.setItem("t3code:theme-appearance-mode", mode);
            },
            { origin: sim.web, mode: theme },
          );
          const page = await context.newPage();
          page.setDefaultTimeout(20_000);
          const session = { ...signedIn, page };
          await page.goto(Web.routeUrl(session, route), { waitUntil: "domcontentloaded" });
          for (const step of scenario.steps ?? []) await perform(session, step);
          const settle = scenario.settle;
          if (settle === "idle") await page.waitForLoadState("networkidle");
          else if ("ms" in settle) await page.waitForTimeout(settle.ms);
          else await page.getByText(settle.text).filter({ visible: true }).first().waitFor();
          const file = await Web.screenshot(
            session,
            NodePath.join(out, `${scenario.id}-${size.width}.png`),
            false,
          );
          console.log(`${scenario.id} ${size.width}px: ${file}`);
        } finally {
          await context.close();
        }
      }
    } catch (error) {
      console.error(`${scenario.id}: ${error instanceof Error ? error.message : String(error)}`);
      failed = true;
    } finally {
      await sim.online();
      await sim.setRules([]);
    }
  }
  if (failed) process.exitCode = 1;
}

if (import.meta.main) {
  process.env.KIN_VERIFY_HEADLESS = "1";
  void main().then(
    () => process.exit(process.exitCode ?? 0),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    },
  );
}
