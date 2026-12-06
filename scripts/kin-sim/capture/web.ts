// @effect-diagnostics nodeBuiltinImport:off -- writes screenshots and integrates the optional measurement module.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { BrowserContext, Page } from "playwright-core";
import { TIME_ZONE } from "../../kin-lookbook/capture.ts";
import { SIZES } from "../../kin-lookbook/manifest.ts";
import { ROOT } from "../../kin-verify/instance.ts";
import { openWeb, routeUrl } from "../../kin-verify/web.ts";
import { fixBrowserDate } from "./browser-clock.ts";
import { applyControls, exists, type Host, personFor } from "./host.ts";
import { writeJson } from "./manifest.ts";
import { startMotion } from "./motion.ts";
import { motionBrowser } from "./motion-browser.ts";
import type { Settle, SimScenario, Step, Theme } from "./types.local.ts";

export const webSizes = SIZES.map(({ width, height }) => ({ width, height }));
const timeout = 30_000;
const themeKey = "t3code:theme-appearance-mode";

export interface WebPose {
  readonly theme: Theme;
  readonly width: number;
  readonly height: number;
}

export async function settleWeb(page: Page, settle: Settle) {
  if (settle === "idle") {
    await page.waitForLoadState("networkidle", { timeout });
    await page.waitForFunction(
      "document.fonts.status === 'loaded' && [...document.images].every(img => img.complete || img.loading === 'lazy')",
      null,
      { timeout },
    );
  } else if ("text" in settle) {
    try {
      await page.getByText(settle.text).filter({ visible: true }).first().waitFor({ timeout });
    } catch (error) {
      const visible = await page
        .locator("body")
        .innerText({ timeout: 1000 })
        .then(
          (text) => text.replaceAll(/\s+/g, " ").slice(0, 500),
          () => "",
        );
      throw new Error(
        `Expected visible text ${JSON.stringify(settle.text)} on ${new URL(page.url()).pathname}; page shows: ${visible}`,
        { cause: error },
      );
    }
  } else {
    await page.waitForTimeout(settle.ms);
  }
}

const locatorFor = (page: Page, target: string) =>
  target.startsWith("css=")
    ? page.locator(target.slice(4))
    : target.startsWith("label=")
      ? page.getByLabel(target.slice(6), { exact: true })
      : page.getByText(target, { exact: true });

async function stepWeb(page: Page, step: Step) {
  if (step.do === "wait") {
    if (step.target !== undefined) await settleWeb(page, { text: step.target });
    else if (step.ms !== undefined) await settleWeb(page, { ms: step.ms });
    else await settleWeb(page, "idle");
    return;
  }
  const target = step.target === undefined ? undefined : locatorFor(page, step.target);
  if (step.do === "scroll") {
    const pixels = Number(step.value ?? 400);
    if (!Number.isFinite(pixels)) throw new Error("Scroll value must be a signed pixel distance");
    if (target) await target.hover();
    else {
      const size = page.viewportSize();
      if (size) await page.mouse.move(size.width / 2, size.height / 2);
    }
    await page.mouse.wheel(0, pixels);
  } else {
    if (!target) throw new Error(`${step.do} requires a target`);
    if (step.do === "tap") await target.click();
    else if (step.value !== undefined) await target.fill(step.value);
    else throw new Error("type requires a value");
  }
}

const webKit = new URL("../kit/web/measure.ts", import.meta.url);

async function measureWeb(page: Page, dir: string, shot: Buffer) {
  const filepath = NodePath.join(dir, "kit.json");
  if (!(await exists(NodePath.join(ROOT, "scripts/kin-sim/kit/web/measure.ts")))) {
    const pending = { pending: true } as const;
    await writeJson(filepath, pending);
    return pending;
  }
  const kit = (await import(webKit.href)) as {
    measure: (
      page: Page,
      out: string,
      options: { shot: Buffer },
    ) => Promise<Record<string, unknown>>;
  };
  const written = await kit.measure(page, dir, { shot });
  return typeof written.summary === "object" && written.summary !== null
    ? (written.summary as Record<string, unknown>)
    : { findings: Array.isArray(written.findings) ? written.findings.length : null };
}

export async function signInWeb(host: Host, scenario: SimScenario) {
  const person = personFor(scenario.as);
  const session = await openWeb(host.instance, person, await host.signIn(person));
  const browser = session.page.context().browser();
  if (!browser) throw new Error("Verify-kin did not return a connected browser");
  const storageState = await session.page.context().storageState({ indexedDB: true });
  await session.page.close();
  return { session, browser, storageState };
}

export async function runWeb(
  host: Host,
  signedIn: Awaited<ReturnType<typeof signInWeb>>,
  scenario: SimScenario,
  source: string,
  pose: WebPose,
  out: string,
) {
  const route = scenario.open.web;
  if (route === undefined) throw new Error(`${scenario.id} has no web route`);
  const url = new URL(routeUrl(signedIn.session, host.route(route)));
  if (url.origin !== new URL(host.sim.web).origin)
    throw new Error(`${scenario.id} must open the isolated web origin`);
  const dir = out;
  await NodeFSP.mkdir(dir, { recursive: true });
  const context: BrowserContext = await signedIn.browser.newContext({
    storageState: signedIn.storageState,
    viewport: { width: pose.width, height: pose.height },
    colorScheme: pose.theme,
    reducedMotion: scenario.motion ? "no-preference" : "reduce",
    locale: "en-US",
    timezoneId: TIME_ZONE,
  });
  try {
    context.setDefaultTimeout(timeout);
    // Screencast and browser performance entries must keep the same real time origin.
    await context.addInitScript(fixBrowserDate(host.screenAt));
    await context.addInitScript(
      ({ key, theme, origin }) => {
        const browser = globalThis as unknown as {
          location: { origin: string };
          localStorage: { setItem(key: string, value: string): void };
        };
        if (browser.location.origin === origin) browser.localStorage.setItem(key, theme);
      },
      { key: themeKey, theme: pose.theme, origin: url.origin },
    );
    if (scenario.motion) await context.addInitScript(motionBrowser);
    const page = await context.newPage();
    await applyControls(host.sim, scenario, source);
    const motion = scenario.motion
      ? await startMotion(page, NodePath.join(dir, "motion"))
      : undefined;
    let shot: Buffer;
    try {
      await page.goto(url.href, { waitUntil: "domcontentloaded" });
      for (const [index, step] of (scenario.steps ?? []).entries()) {
        if (motion) await motion.step(index, step.do);
        await stepWeb(page, step);
      }
      await settleWeb(page, scenario.settle);
      if (scenario.motion && (scenario.settle === "idle" || "text" in scenario.settle))
        await page.waitForFunction(
          "document.getAnimations().every(a => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity)",
          null,
          { timeout: 5_000 },
        );
      shot = await page.screenshot({
        path: NodePath.join(dir, "shot.png"),
        scale: "css",
        caret: "hide",
        animations: scenario.motion ? "allow" : "disabled",
      });
    } finally {
      if (motion) await motion.stop();
    }
    return await measureWeb(page, dir, shot);
  } finally {
    await context.close();
  }
}
