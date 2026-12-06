// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - drives an isolated browser and saves proof.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { Locator, Page } from "playwright-core";
import { SIZES } from "../../../kin-lookbook/manifest.ts";
import { deviceInvite } from "../../../kin-verify/actors.ts";
import {
  instanceOf,
  isInside,
  LIVE_T3,
  mintPairing,
  ORG,
  readSeed,
  readState,
  ROOT,
} from "../../../kin-verify/instance.ts";
import * as Web from "../../../kin-verify/web.ts";
import { simHandle } from "../../core/handle.ts";
import { listScenarios } from "../../core/scenarios.ts";
import { assertWebState } from "./proof-expectations.ts";
import type { SimScenario } from "./types.local.ts";

const people = { owner: "owner", "co-owner": "meera", lead: "dev", teammate: "zoya" } as const;

export function substituteRoute(route: string, values: Readonly<Record<string, string>>) {
  if (route !== "/usage" && !/^\/kin(?:\/|\?|$)/.test(route))
    throw new Error(`Expected an isolated Kin route: ${route}`);
  return route.replace(/\$([A-Za-z][A-Za-z0-9]*)/g, (_token, name: string) => {
    if (!Object.hasOwn(values, name) || !values[name])
      throw new Error(`Unknown route value ${name}`);
    return encodeURIComponent(values[name]);
  });
}

function scope(page: Page, target: string) {
  const parts = target.split(" › ");
  const [name = target] = parts.slice(-1);
  const region = parts.length > 1 ? parts[0] : undefined;
  return {
    name,
    root:
      region === undefined
        ? page
        : page
            .getByRole("region", { name: region, exact: true })
            .or(page.getByRole("dialog", { name: region, exact: true }))
            .or(page.getByRole("alertdialog", { name: region, exact: true })),
  };
}

function named(page: Page, target: string) {
  const { name, root } = scope(page, target);
  return root
    .getByText(name, { exact: true })
    .or(root.getByLabel(name, { exact: true }))
    .or(root.getByRole("status", { name, exact: true }))
    .filter({ visible: true })
    .first();
}

function tapTarget(page: Page, target: string): Locator {
  const { name, root } = scope(page, target);
  return root
    .getByRole("button", { name, exact: true })
    .or(root.getByRole("link", { name, exact: true }))
    .or(root.getByRole("tab", { name, exact: true }))
    .or(root.getByRole("option", { name, exact: true }))
    .or(root.getByRole("menuitem", { name, exact: true }))
    .or(root.getByRole("menuitemradio", { name, exact: true }))
    .or(root.getByRole("menuitemradio").filter({ has: page.getByText(name, { exact: true }) }))
    .or(root.getByRole("checkbox", { name, exact: true }))
    .or(root.getByRole("switch", { name, exact: true }))
    .or(root.getByRole("radio", { name, exact: true }))

    .or(root.getByRole("combobox", { name, exact: true }))
    .or(root.locator("summary").and(root.getByText(name, { exact: true })))
    .or(root.getByRole("button").filter({ has: page.getByText(name, { exact: true }) }))
    .or(root.getByRole("link").filter({ has: page.getByText(name, { exact: true }) }))
    .filter({ visible: true })
    .first();
}

async function drive(page: Page, scenario: SimScenario) {
  for (const step of scenario.steps ?? []) {
    if (step.do === "wait" && step.target === undefined && step.ms !== undefined) {
      await page.waitForTimeout(step.ms);
      continue;
    }
    if (!step.target) throw new Error(`Step ${step.do} needs an accessible target`);
    const target = named(page, step.target);
    if (step.do === "wait") await target.waitFor({ timeout: step.ms ?? 15_000 });
    if (step.do === "tap") await tapTarget(page, step.target).click({ timeout: 15_000 });
    if (step.do === "type") {
      if (step.value === undefined) throw new Error("Type step needs a value");
      await page.getByLabel(step.target, { exact: true }).fill(step.value, { timeout: 15_000 });
    }
    if (step.do === "scroll") await target.scrollIntoViewIfNeeded({ timeout: 15_000 });
  }
}

async function settle(page: Page, scenario: SimScenario, timeout = 25_000) {
  if (scenario.settle === "idle") await page.waitForLoadState("networkidle");
  else if ("ms" in scenario.settle) await page.waitForTimeout(scenario.settle.ms);
  else {
    const marker = named(page, scenario.settle.text);
    await marker.waitFor({ timeout });
    await marker.scrollIntoViewIfNeeded();
  }
}

async function prove(name: string, out: string, ids: ReadonlyArray<string>) {
  const instance = instanceOf(name);
  const seed = readSeed(instance);
  const state = readState(instance);
  if (seed === undefined || !state?.web) throw new Error("Start the isolated simulator first");
  const web = new URL(state.web);
  if (web.hostname !== "localhost" && web.hostname !== "127.0.0.1") {
    throw new Error("Proof must use an isolated loopback instance");
  }
  const sim = simHandle(instance);
  if ((await sim.state()).tape.recording) throw new Error("Stop tape recording first");
  const scenarios = await listScenarios(import.meta.dirname);
  const chosen = ids.map((id) => {
    const match = scenarios.find((candidate) => candidate.scenario.id === id);
    if (!match) throw new Error(`No scenario ${id}`);
    return match.scenario;
  });
  if (isInside(NodePath.resolve(out), LIVE_T3))
    throw new Error("Proof folder must be outside the live install");
  NodeFS.mkdirSync(out, { recursive: true });
  if (isInside(NodeFS.realpathSync(out), LIVE_T3))
    throw new Error("Proof folder resolves to the live install");

  process.env.KIN_VERIFY_HEADLESS = "1";
  const apply = (id: string) =>
    NodeChildProcess.execFileSync(
      process.execPath,
      ["scripts/kin-sim.ts", "--instance", name, "scenario", "apply", id],
      {
        cwd: ROOT,
        stdio: ["ignore", "pipe", "inherit"],
      },
    );

  let failed = false;
  const sessions = new Map<string, Web.WebSession>();
  try {
    for (const scenario of chosen) {
      const route = scenario.open.web;
      if (!route) continue;
      const person = people[scenario.as];
      await sim.online();
      await sim.setRules([]);
      let session = sessions.get(person);
      if (session === undefined) {
        session = await Web.openWeb(instance, person, {
          pairingUrl: () =>
            `${web.origin}/pair#token=${mintPairing(instance, "kin-sim other").token}`,
          inviteSecret: () => deviceInvite(instance, person),
        });
        await session.page.addInitScript((origin) => {
          if (location.origin === origin)
            localStorage.setItem("t3code:theme-appearance-mode", "light");
        }, web.origin);
        sessions.set(person, session);
      }
      const { page } = session;
      const cdp = await page.context().newCDPSession(page);
      const path = substituteRoute(route, {
        environmentId: seed.environmentId,
        orgId: ORG,
        financeAgentId: seed.agents.finance?.agentId ?? "",
        chiefAgentId: seed.agents.chief?.agentId ?? "",
      });
      try {
        await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
        await cdp.send("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
        await page.bringToFront();
        let opened = false;
        for (const size of SIZES) {
          const basename = `${scenario.id}-${size.width}`;
          try {
            await page.setViewportSize({ width: size.width, height: size.height });
            await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: size.width === 390 });
            if (opened && scenario.settle !== "idle" && "text" in scenario.settle) {
              opened = await settle(page, scenario, 2_000).then(
                () => true,
                () => false,
              );
            }
            if (!opened) {
              await page.goto("about:blank");
              apply(scenario.id);
              await page.goto(new URL(path, web).href, { waitUntil: "load" });
              await page
                .waitForLoadState("networkidle", { timeout: 20_000 })
                .catch(() => undefined);
              if (scenario.id.startsWith("other.nav.")) {
                const openSidebar = page.getByRole("button", {
                  name: "Toggle main sidebar",
                  pressed: true,
                });
                if (await openSidebar.isVisible()) await openSidebar.click();
              }
              await drive(page, scenario);
            }
            await settle(page, scenario);
            await assertWebState(page, scenario.id);
            await page.evaluate(async () => {
              await document.fonts.ready;
            });
            const observations = await sim.state();
            for (const rule of scenario.rules ?? observations.rules) {
              const seen = observations.rules.find(({ id }) => id === rule.id);
              const exhausted = seen === undefined && rule.times !== undefined && rule.times > 0;
              if (!exhausted && (seen === undefined || seen.hits === 0))
                throw new Error(`Rule did not hit: ${rule.id}`);
            }
            await page.screenshot({
              path: NodePath.join(out, `${basename}.png`),
              scale: "css",
              caret: "hide",
              animations: scenario.motion === true ? "allow" : "disabled",
            });
            opened = true;
            console.log(`CAPTURED ${basename}`);
          } catch (error) {
            failed = true;
            opened = false;
            console.error(
              `FAILED ${basename}: ${error instanceof Error ? error.message : String(error)}`,
            );
            console.error((await Web.snapshot(session, false).catch(() => "")).slice(0, 2400));
            if (process.env.KIN_SIM_DEBUG_PROOF === "1") {
              const diagnostics = NodePath.join(out, "unproven");
              NodeFS.mkdirSync(diagnostics, { recursive: true });
              await page.screenshot({
                path: NodePath.join(diagnostics, `${basename}.png`),
                scale: "css",
              });
              const alerts = await page.getByRole("alert").evaluateAll((elements) =>
                elements.map((element) => ({
                  text: element.textContent,
                  bounds: element.getBoundingClientRect().toJSON(),
                  visibility: getComputedStyle(element).visibility,
                })),
              );
              console.error(JSON.stringify(alerts));
            }
          }
        }
      } finally {
        await cdp.detach();
      }
    }
  } finally {
    await sim.online();
    await sim.setRules([]);
  }
  return failed ? 1 : 0;
}

if (import.meta.main) {
  const [name, out, ...ids] = process.argv.slice(2);
  if (!name || !out || ids.length === 0) {
    console.error("Usage: node scripts/kin-sim/scenarios/other/prove-web.ts INSTANCE OUT ID [...]");
    process.exit(2);
  }
  void prove(name, out, ids).then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(error);
      process.exit(1);
    },
  );
}
