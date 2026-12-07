// @effect-diagnostics nodeBuiltinImport:off -- saves review artefacts and uses the existing isolated browser launcher.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { chromium, type Browser, type BrowserContext } from "playwright-core";
import { gitHead } from "../../kin-verify/instance.ts";
import { hostAudit, requireFreeDisk } from "../capture/host-audit.ts";
import { chromePath } from "../../kin-verify/web.ts";
import { readHost, applyControls, type Host } from "../capture/host.ts";
import { checkAnchor, webAction } from "../capture/web-actions.ts";
import { webUrl } from "../capture/web-route.ts";
import type { ScenarioModule } from "../core/scenarios.ts";
import type { Role, WebAnchor } from "../types.ts";
import { lifecycle, personas } from "./seed.ts";

type StorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;

const timeout = 12000;

async function signedIn(browser: Browser, host: Host, role: Role): Promise<StorageState> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const signIn = await host.signIn(personas[role]);
    try {
      if (role === "owner") {
        await page.goto(signIn.pairingUrl(), { waitUntil: "domcontentloaded" });
      } else {
        await page.goto(`${host.sim.web}/kin/invite#${await signIn.inviteSecret()}`, {
          waitUntil: "domcontentloaded",
        });
      }
      await page
        .getByText("Chats", { exact: true })
        .filter({ visible: true })
        .first()
        .waitFor({ timeout: 25000 });
    } catch {
      throw new Error(`The isolated browser did not finish signing in as ${role}`);
    }
    await page.waitForFunction("document.fonts.status === 'loaded'");
    await page.waitForLoadState("networkidle");
    return await context.storageState({ indexedDB: true });
  } finally {
    await context.close();
  }
}

async function reset(host: Host) {
  await host.sim.online();
  await host.sim.unloadTape();
  await host.sim.clock(1);
  await host.sim.setRules([]);
}

async function proveOne(
  browser: Browser,
  host: Host,
  storageState: StorageState,
  { scenario, path }: ScenarioModule,
  out: string,
  width: number,
  audit: Awaited<ReturnType<typeof hostAudit>>,
  rejected?: WebAnchor,
) {
  if (!scenario.open.web || !scenario.webProof) throw new Error("Not a witnessed web recipe");
  const proof = scenario.webProof;
  const narrow = width === 390;
  const anchors = (narrow ? proof.narrowWitness : undefined) ?? proof.witness ?? [];
  if (!anchors.some((anchor) => !anchor.hidden)) throw new Error("No positive witness");
  const context = await browser.newContext({
    storageState,
    viewport: { width, height: narrow ? 844 : 900 },
    colorScheme: "light",
    reducedMotion: "reduce",
    ...(narrow ? { hasTouch: true } : {}),
  });
  context.setDefaultTimeout(timeout);
  context.setDefaultNavigationTimeout(timeout * 2);
  const page = await context.newPage();
  try {
    await reset(host);
    const preparation = proof.setupAfter ? undefined : await scenario.setup?.(host.sim);
    const url = await webUrl(
      host,
      scenario.as,
      preparation?.webRoute ?? scenario.open.web,
      preparation?.routeValues ?? {},
    );
    if (proof.setupAfter?.rules) await host.sim.setRules(proof.setupAfter.rules);
    else if (!proof.setupAfter) await applyControls(host.sim, scenario, NodePath.dirname(path));
    const armed = (await host.sim.state()).rules.map((rule) => rule.id);
    const steps = [
      ...(proof.before ?? []),
      ...((narrow ? proof.narrowSteps : undefined) ?? proof.steps ?? scenario.steps ?? []),
      ...(proof.after ?? []),
    ];
    if (steps.some((step) => "target" in step && step.target === "browser:fast-forward"))
      await page.clock.install();
    await page.goto(url.href, { waitUntil: "domcontentloaded" });
    let initialHits: Readonly<Record<string, number>> = {};
    if (proof.setupAfter) {
      await checkAnchor(page, proof.setupAfter.anchor, false);
      initialHits = (await host.sim.state()).ruleHits ?? {};
      await host.sim.setRules([]);
      await scenario.setup?.(host.sim);
      await applyControls(host.sim, scenario, NodePath.dirname(path));
    }
    await page.bringToFront();
    for (const action of proof.before ?? []) await webAction(page, host.sim, action, proof);
    await proof.preparePage?.(page);
    await proof.afterPaint?.(host.sim);
    for (const action of (narrow ? proof.narrowSteps : undefined) ??
      proof.steps ??
      scenario.steps ??
      [])
      await webAction(page, host.sim, action, proof);
    await proof.afterSteps?.(host.sim);
    for (const action of proof.after ?? []) await webAction(page, host.sim, action, proof);
    await proof.check?.(page);
    for (const anchor of anchors) if (!anchor.hidden) await checkAnchor(page, anchor, false);
    for (const anchor of anchors) if (anchor.scroll) await checkAnchor(page, anchor, false);
    for (const anchor of anchors) await checkAnchor(page, anchor);
    const painted = new URL(page.url());
    if (
      painted.origin !== url.origin ||
      painted.pathname !== url.pathname ||
      ((scenario.id.startsWith("roles.sweep-") || scenario.id.startsWith("roles.control-")) &&
        [...url.searchParams].some(([key, value]) => painted.searchParams.get(key) !== value))
    )
      throw new Error("Witness appeared on the wrong route");
    const state = await host.sim.state();
    const actor = (await lifecycle(host.sim)).people[personas[scenario.as]]?.personId;
    if (
      !actor ||
      !state.connections.some((conn) => conn.person === actor && conn.surface === "web")
    ) {
      throw new Error(`No live web socket attributed to the intended actor ${scenario.as}`);
    }
    const expected = proof.expectedRules ?? armed;
    const missing = expected.filter((id) => !(state.ruleHits?.[id] || initialHits[id]));
    if (missing.length) throw new Error(`Rules did not hit: ${missing.join(", ")}`);
    if (rejected) {
      page.setDefaultTimeout(750);
      let rejection: string | undefined;
      try {
        await checkAnchor(page, rejected, false);
      } catch (failure) {
        if (!(failure instanceof Error) || failure.name !== "TimeoutError") throw failure;
        rejection = rejected.target;
      }
      if (!rejection) throw new Error(`Wrong-role control passed: ${rejected.target}`);
    }
    const shot = NodePath.join(out, `${scenario.id}-${width}.png`);
    const pixels = await page.screenshot({ animations: "disabled", caret: "hide" });
    await audit(pixels);
    await NodeFSP.writeFile(shot, pixels);
    return {
      id: scenario.id,
      role: scenario.as,
      width,
      anchors,
      expected,
      shot,
      ...(rejected ? { rejected } : {}),
    };
  } catch (error) {
    const body = await page
      .locator("body")
      .innerText({ timeout: 1000 })
      .catch(() => "");
    throw new Error(
      `${String(error).split("\n")[0]}; ${body.replaceAll(/\s+/g, " ").slice(0, 1400)}`,
      { cause: error },
    );
  } finally {
    await context.close();
    await reset(host);
  }
}

export async function prove(
  name: string,
  out: string,
  modules: ReadonlyArray<ScenarioModule>,
  widths: ReadonlyArray<number>,
  log: (line: string) => void,
  reject: ReadonlyMap<string, WebAnchor> = new Map(),
) {
  await requireFreeDisk(10);
  const commit = gitHead();
  const host = await readHost(name, process.env, true);
  if (host.brand?.variant !== "avalon-flow")
    throw new Error("Role proof needs a branded Avalon Flow instance");
  const audit = await hostAudit();
  await NodeFSP.mkdir(out, { recursive: true });
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
  const passed: Array<Awaited<ReturnType<typeof proveOne>>> = [];
  const failed: Array<{ readonly id: string; readonly width: number; readonly error: string }> = [];
  try {
    for (const [role, selected] of Object.entries(
      Object.groupBy(modules, ({ scenario }) => scenario.as),
    )) {
      const storage = await signedIn(browser, host, role as Role);
      for (const module of selected ?? []) {
        for (const width of widths) {
          try {
            passed.push(
              await proveOne(
                browser,
                host,
                storage,
                module,
                out,
                width,
                audit,
                reject.get(module.scenario.id),
              ),
            );
            log(`ok ${module.scenario.id} ${width}`);
          } catch (error) {
            failed.push({ id: module.scenario.id, width, error: String(error) });
            log(`FAIL ${module.scenario.id} ${width}: ${String(error)}`);
          }
        }
      }
    }
    return { passed, failed };
  } finally {
    await browser.close();
    await NodeFSP.writeFile(
      NodePath.join(out, "proof.json"),
      JSON.stringify({ commit, brand: host.brand, passed, failed }, null, 2) + "\n",
    );
  }
}
