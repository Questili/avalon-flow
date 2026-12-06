// @effect-diagnostics nodeBuiltinImport:off -- writes verified browser captures.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { TIME_ZONE } from "../../kin-lookbook/capture.ts";
import { SIZES } from "../../kin-lookbook/manifest.ts";
import { chromePath } from "../../kin-verify/web.ts";
import { fixBrowserDate } from "./browser-clock.ts";
import { applyControls, type Host, personFor } from "./host.ts";
import { withCleanup } from "./lifecycle.ts";
import { measure } from "../kit/web/measure.ts";
import { scorecard } from "../kit/web/review.ts";
import { startMotion } from "./motion.ts";
import { motionBrowser } from "./motion-browser.ts";
import type { SimScenario, Theme, WebAction, WebAnchor } from "../types.ts";
import { checkAnchor, inViewport, settleWeb, webAction, webTimeout } from "./web-actions.ts";
import { webUrl } from "./web-route.ts";
import { verifyWebVariant, type WebVariant, type WitnessKind } from "./web-variant.ts";

export const webSizes = SIZES.map(({ width, height }) => ({ width, height }));
const themeKey = "t3code:theme-appearance-mode";

export interface WebPose {
  readonly theme: Theme;
  readonly width: number;
  readonly height: number;
}

type StorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;
const verifiedHosts = new WeakMap<Host, WebVariant>();
const storageByHost = new WeakMap<Host, Map<string, StorageState>>();

async function signInWeb(browser: Browser, host: Host, scenario: SimScenario) {
  if (scenario.webProof?.public) return undefined;
  const person = personFor(scenario.as);
  const cache = storageByHost.get(host) ?? new Map<string, StorageState>();
  storageByHost.set(host, cache);
  const held = cache.get(person);
  if (held) return held;

  const signIn = await host.signIn(person);
  const context = await browser.newContext();
  return withCleanup(
    async () => {
      const page = await context.newPage();
      try {
        if (person === "owner") {
          await page.goto(signIn.pairingUrl(), { waitUntil: "commit" });
          await page.waitForURL((url) => !url.pathname.startsWith("/pair"), {
            timeout: 30_000,
            waitUntil: "commit",
          });
        } else {
          await page.goto(`${host.sim.web}/kin/invite#${await signIn.inviteSecret()}`, {
            waitUntil: "commit",
          });
          const leaveInvite = page.waitForURL((url) => !url.pathname.startsWith("/kin/invite"), {
            timeout: 30_000,
            waitUntil: "commit",
          });
          await Promise.race([
            leaveInvite,
            page
              .getByRole("button", { name: "Continue in the browser" })
              .click({ timeout: 15_000 })
              .catch(() => leaveInvite),
          ]);
          await leaveInvite;
        }
      } catch {
        throw new Error(`Browser sign-in for ${person} stopped on ${new URL(page.url()).pathname}`);
      }
      const storage = await context.storageState({ indexedDB: true });
      cache.set(person, storage);
      return storage;
    },
    () => context.close(),
    "Sign-in and browser context cleanup failed",
  );
}

async function reset(host: Host) {
  await Promise.all([
    host.sim.setRules([]),
    host.sim.online(),
    host.sim.unloadTape(),
    host.sim.clock(1),
  ]);
}

const selectWitness = (scenario: SimScenario, width: number): ReadonlyArray<WebAnchor> => {
  const { webProof, settle } = scenario;
  return (
    (width === 390 ? webProof?.narrowWitness : undefined) ??
    webProof?.witness ??
    (settle !== "idle" && "text" in settle ? [{ target: settle.text, scroll: true }] : [])
  );
};

async function blankPdf(page: Page) {
  const pdfs = page
    .locator(
      'iframe[title$=".pdf" i], iframe[src^="data:application/pdf"], embed[type="application/pdf"], object[type="application/pdf"]',
    )
    .filter({ visible: true });
  if (!(await pdfs.count()) || (await page.evaluate(() => navigator.pdfViewerEnabled)))
    return false;
  for (const item of await pdfs.all()) if (await inViewport(item).catch(() => false)) return true;
  return false;
}

export function captureRuleHits(
  expected: ReadonlyArray<string>,
  last: Readonly<Record<string, number>>,
  before: Readonly<Record<string, number>>,
  initial?: Readonly<Record<string, number>>,
) {
  const hits = (counts: Readonly<Record<string, number>>, id: string) =>
    Object.hasOwn(counts, id) ? counts[id]! : 0;
  const observed = Object.fromEntries(
    expected.map((id) => [
      id,
      initial
        ? hits(last, id) + Math.max(0, hits(initial, id) - hits(before, id))
        : Math.max(0, hits(last, id) - hits(before, id)),
    ]),
  );
  const missing = Object.keys(observed).filter((id) => !observed[id]);
  if (missing.length) throw new Error(`Rules did not hit: ${missing.join(", ")}`);
  return observed;
}

export async function runWeb(
  host: Host,
  scenario: SimScenario,
  source: string,
  pose: WebPose,
  dir: string,
  variant: WebVariant,
  audit?: (shot: Buffer) => Promise<void>,
) {
  const browser = await chromium.launch({
    executablePath: chromePath(),
    headless: true,
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
  });
  return withCleanup(
    () => captureWeb(browser, host, scenario, source, pose, dir, variant, audit),
    () => browser.close(),
    "Web pose and browser cleanup failed",
  );
}

async function captureWeb(
  browser: Browser,
  host: Host,
  scenario: SimScenario,
  source: string,
  pose: WebPose,
  dir: string,
  variant: WebVariant,
  audit?: (shot: Buffer) => Promise<void>,
) {
  const route = scenario.open.web;
  if (route === undefined) throw new Error(`${scenario.id} has no web route`);
  const proof = scenario.webProof;
  const anchors = selectWitness(scenario, pose.width);
  if (!anchors.some((anchor) => !anchor.hidden))
    throw new Error("No positive web witness was declared");
  const settled =
    typeof scenario.settle === "object" && "text" in scenario.settle
      ? scenario.settle.text
      : undefined;
  const textOf = (target: string) =>
    target
      .replace(/^(?:text:|contains:|partial=)/, "")
      .replace(/^role:[^:]+:/, "")
      .replace(/^\w+=/, "");
  const witnessKind: WitnessKind =
    settled &&
    anchors.every(
      ({ target, hidden, disabled, within }) =>
        !hidden && disabled === undefined && !within && textOf(target) === textOf(settled),
    ) &&
    !proof?.check &&
    !proof?.after?.some(
      (step) => step.do === "check" && textOf(step.anchor.target) !== textOf(settled),
    )
      ? "settle-text"
      : "state-specific";

  await reset(host);
  const storageState = await signInWeb(browser, host, scenario);
  const preparation = proof?.setupAfter ? undefined : await scenario.setup?.(host.sim);
  const url = await webUrl(
    host,
    scenario.as,
    preparation?.webRoute ?? route,
    preparation?.routeValues ?? {},
  );
  await NodeFSP.mkdir(dir, { recursive: true });
  const context = await browser.newContext({
    ...(storageState ? { storageState } : {}),
    viewport: { width: pose.width, height: pose.height },
    colorScheme: pose.theme,
    reducedMotion: scenario.motion ? "no-preference" : "reduce",
    hasTouch: pose.width === 390,
    locale: "en-US",
    timezoneId: TIME_ZONE,
  });
  try {
    context.setDefaultTimeout(webTimeout);
    context.setDefaultNavigationTimeout(25_000);
    const poseSteps =
      (pose.width === 390 ? proof?.narrowSteps : undefined) ?? proof?.steps ?? scenario.steps;
    const steps = [...(proof?.before ?? []), ...(poseSteps ?? []), ...(proof?.after ?? [])];
    const fastForward = steps.some(
      (step) => "target" in step && step.target === "browser:fast-forward",
    );
    const screenAt =
      proof && "screenAt" in proof && typeof proof.screenAt === "number"
        ? proof.screenAt
        : host.screenAt;
    if (screenAt !== undefined && !fastForward)
      await context.addInitScript(fixBrowserDate(screenAt));
    await context.addInitScript(
      ({ key, theme, origin }) => {
        if (location.origin === origin) localStorage.setItem(key, theme);
      },
      { key: themeKey, theme: pose.theme, origin: url.origin },
    );
    if (
      steps.some(
        (step) =>
          "target" in step &&
          /^(?:role:[^:]+:)?Copy (?:text|details|link)$/.test(step.target ?? ""),
      )
    )
      await context.grantPermissions(["clipboard-write"], { origin: url.origin });
    if (scenario.motion) await context.addInitScript(motionBrowser);
    const page = await context.newPage();
    if (fastForward) await page.clock.install();
    if (!proof?.setupAfter) await applyControls(host.sim, scenario, source);
    else if (proof.setupAfter.rules) await host.sim.setRules(proof.setupAfter.rules);
    const before = (await host.sim.state()).ruleHits ?? {};
    const motion = scenario.motion
      ? await startMotion(page, NodePath.join(dir, "motion"), audit)
      : undefined;
    let recording = motion;
    try {
      let index = 0;
      const walk = async (actions: ReadonlyArray<WebAction> = []) => {
        for (const step of actions) {
          if (motion) await motion.step(index, step.do);
          index++;
          try {
            await webAction(page, host.sim, step, proof);
          } catch (cause) {
            const target = "target" in step ? (step.target ?? "") : "";
            const why = cause instanceof Error ? cause.message.split("\n")[0] : String(cause);
            throw new Error(`Step ${index} (${step.do} ${target}) failed: ${why}`, { cause });
          }
        }
      };
      await page.goto(url.href, { waitUntil: "domcontentloaded" });
      if (verifiedHosts.get(host) !== variant) {
        await verifyWebVariant(page, variant);
        verifiedHosts.set(host, variant);
      }
      let initialHits: Readonly<Record<string, number>> = {};
      if (proof?.setupAfter) {
        await checkAnchor(page, proof.setupAfter.anchor, false);
        initialHits = (await host.sim.state()).ruleHits ?? {};
        await host.sim.setRules([]);
        await scenario.setup?.(host.sim);
        await applyControls(host.sim, scenario, source);
      }
      const armed = (await host.sim.state()).ruleHits ?? {};
      await walk(proof?.before);
      await proof?.preparePage?.(page);
      if (proof?.afterPaint) {
        await page.evaluate(
          () =>
            new Promise<void>((done) =>
              requestAnimationFrame(() => requestAnimationFrame(() => done())),
            ),
        );
        await proof.afterPaint(host.sim);
      }
      await walk(poseSteps);
      await proof?.afterSteps?.(host.sim);
      await walk(proof?.after);
      await proof?.check?.(page);
      await page.bringToFront();
      for (const anchor of anchors) if (!anchor.hidden) await checkAnchor(page, anchor, false);
      if (proof?.steady !== false) {
        if (scenario.settle === "idle" && !proof?.witness) await settleWeb(page, scenario.settle);
        else if (scenario.settle !== "idle" && "ms" in scenario.settle)
          await settleWeb(page, scenario.settle);
        await page.waitForFunction(
          "document.fonts.status === 'loaded' && document.getAnimations().every(a => a.playState !== 'running' || a.effect?.getComputedTiming().endTime === Infinity)",
          null,
          { timeout: webTimeout },
        );
      }
      if (
        new URL(page.url()).origin !== url.origin ||
        (proof?.exactPath && new URL(page.url()).pathname !== url.pathname)
      )
        throw new Error(`Unexpected route: ${new URL(page.url()).pathname}`);
      for (const anchor of anchors) if (anchor.scroll) await checkAnchor(page, anchor, false);
      for (const anchor of anchors) await checkAnchor(page, anchor);
      const last = (await host.sim.state()).ruleHits ?? {};
      const expected = proof?.expectedRules ?? [
        ...new Set([
          ...(proof?.setupAfter ? Object.keys(before) : []),
          ...Object.keys(armed),
          ...Object.keys(last),
        ]),
      ];
      const ruleHits = captureRuleHits(
        expected,
        last,
        before,
        proof?.setupAfter ? initialHits : undefined,
      );
      const viewport = page.viewportSize();
      if (viewport?.width !== pose.width || viewport.height !== pose.height)
        throw new Error(`Expected ${pose.width}×${pose.height} at capture time`);
      const dark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
      if (dark !== (pose.theme === "dark")) throw new Error(`Theme did not reach ${pose.theme}`);
      const note = (await blankPdf(page)) ? "PDF area not drawn by this browser" : undefined;
      const shot = await page.screenshot({
        scale: "css",
        caret: "hide",
        animations: scenario.motion || proof?.steady === false ? "allow" : "disabled",
      });
      if (proof?.steady === false)
        for (const anchor of anchors) await checkAnchor(page, { ...anchor, scroll: false });
      await audit?.(shot);
      recording = undefined;
      if (motion) await motion.stop();
      const kit = await measure(page, dir, { shot });
      if (note) {
        const file = NodePath.join(dir, "kit.json");
        const raw = JSON.parse(await NodeFSP.readFile(file, "utf8")) as Record<string, unknown>;
        await NodeFSP.writeFile(
          file,
          JSON.stringify({ ...raw, note, findings: [], scorecard: scorecard([]) }),
        );
      }
      return {
        kitSummary: {
          findings: note ? 0 : kit.findings.length,
          targets: kit.targets.targets.length,
        },
        witness: anchors.filter((anchor) => !anchor.hidden).map((anchor) => anchor.target),
        witnessKind,
        expectedRules: expected,
        ruleHits,
        ...(note ? { note } : {}),
      };
    } catch (cause) {
      const text = await page
        .locator("body")
        .innerText({ timeout: 3000 })
        .then(
          (value) => value.replaceAll(/\s+/g, " ").slice(0, 1200),
          () => "(no page text)",
        );
      throw new Error(`${String(cause).slice(0, 1200)}; page shows: ${text}`, { cause });
    } finally {
      if (recording) await recording.stop();
    }
  } finally {
    await context.close();
    await reset(host);
  }
}
