// @effect-diagnostics nodeBuiltinImport:off -- writes verified browser captures.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { webPoseDevice } from "../kit/web/pose.ts";
import type { BrowserContext, Page } from "playwright-core";
import { TIME_ZONE } from "../../kin-lookbook/capture.ts";
import { SIZES } from "../../kin-lookbook/manifest.ts";
import { openWeb } from "../../kin-verify/web.ts";
import { browserClock, browserTime, fixBrowserDate } from "./browser-clock.ts";
import { applyControls, type Host, personFor } from "./host.ts";
import { measureBrandedWeb } from "../brand/kit.ts";
import { scorecard } from "../kit/web/review.ts";
import { startMotion } from "./motion.ts";
import { motionBrowser } from "./motion-browser.ts";
import type { SimScenario, Theme, WebAction, WebAnchor } from "../types.ts";
import { checkAnchor, inViewport, settleWeb, webAction, webTimeout } from "./web-actions.ts";
import { applyDeviceNetwork, setHttpFaults } from "../faults/web-network.ts";
import { webUrl } from "./web-route.ts";

export const webSizes = SIZES.map(({ width, height }) => ({ width, height }));
const themeKey = "t3code:theme-appearance-mode";

export interface WebPose {
  readonly theme: Theme;
  readonly width: number;
  readonly height: number;
}

export async function signInWeb(host: Host, scenario: SimScenario) {
  const person = personFor(scenario.as);
  // Public scenarios borrow the browser, not its authenticated storage.
  const session = await openWeb(host.instance, person, await host.signIn(person));
  const browser = session.page.context().browser();
  if (!browser) throw new Error("Verify-kin did not return a connected browser");
  const storageState = await session.page.context().storageState({ indexedDB: true });
  await session.page.close();
  return { session, browser, storageState };
}

async function reset(host: Host) {
  await Promise.all([
    host.sim.setRules([]),
    setHttpFaults(host.sim, []),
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
  signedIn: Awaited<ReturnType<typeof signInWeb>>,
  scenario: SimScenario,
  source: string,
  pose: WebPose,
  dir: string,
  audit?: (shot: Buffer) => Promise<void>,
) {
  const route = scenario.open.web;
  if (route === undefined) throw new Error(`${scenario.id} has no web route`);
  const proof = scenario.webProof;
  const anchors = selectWitness(scenario, pose.width);
  if (!anchors.some((anchor) => !anchor.hidden))
    throw new Error("No positive web witness was declared");

  const { epoch, context: timeContext } = browserTime(scenario, TIME_ZONE);
  const poseSteps =
    (pose.width === 390 ? proof?.narrowSteps : undefined) ?? proof?.steps ?? scenario.steps;
  const steps = [...(proof?.before ?? []), ...(poseSteps ?? []), ...(proof?.after ?? [])];
  const fastForward = steps.some(
    (step) => "target" in step && step.target === "browser:fast-forward",
  );
  if (scenario.motion && (epoch !== undefined || fastForward))
    throw new Error(
      "Motion capture needs an unmodified browser timeline; remove scenario.at and browser:fast-forward or disable motion",
    );
  if (epoch !== undefined && !host.setScreenAt)
    throw new Error("A scenario instant requires an owned, time-enabled simulator host");
  if (epoch !== undefined) await host.setScreenAt!(epoch);
  await reset(host);
  const preparation = proof?.setupAfter ? undefined : await scenario.setup?.(host.sim);
  const url = await webUrl(
    host,
    scenario.as,
    preparation?.webRoute ?? route,
    preparation?.routeValues ?? {},
  );
  await NodeFSP.mkdir(dir, { recursive: true });
  const context: BrowserContext = await signedIn.browser.newContext({
    ...(proof?.public ? {} : { storageState: signedIn.storageState }),
    viewport: { width: pose.width, height: pose.height },
    colorScheme: pose.theme,
    reducedMotion: scenario.motion ? "no-preference" : "reduce",
    ...webPoseDevice(pose.width),
    ...timeContext,
  });
  try {
    context.setDefaultTimeout(webTimeout);
    context.setDefaultNavigationTimeout(25_000);
    if (epoch === undefined && host.screenAt !== undefined && !fastForward)
      await context.addInitScript(fixBrowserDate(host.screenAt));
    await context.addInitScript(
      ({ key, theme, origin }) => {
        if (location.origin === origin) localStorage.setItem(key, theme);
      },
      { key: themeKey, theme: pose.theme, origin: url.origin },
    );
    if (steps.some((step) => "target" in step && step.target === "Copy text"))
      await context.grantPermissions(["clipboard-write"], { origin: url.origin });
    if (scenario.motion) await context.addInitScript(motionBrowser);
    const page = await context.newPage();
    const advance = await browserClock(page, epoch, fastForward, async (next) => {
      if (!host.setScreenAt) throw new Error("Missing time-enabled host");
      await host.setScreenAt(next);
    });
    if (!proof?.setupAfter) await applyControls(host.sim, scenario, source);
    else if (proof.setupAfter.rules) await host.sim.setRules(proof.setupAfter.rules);
    const initial = await host.sim.state();
    await applyDeviceNetwork(context, initial);
    const before = initial.ruleHits ?? {};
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
            const act = () =>
              "target" in step &&
              step.target === "browser:fast-forward" &&
              "ms" in step &&
              step.ms !== undefined
                ? advance(step.ms)
                : webAction(page, host.sim, step, proof);
            if (motion && scenario.id.startsWith("review.motion.")) await motion.perform(step, act);
            else await act();
          } catch (cause) {
            const target = "target" in step ? (step.target ?? "") : "";
            const why = cause instanceof Error ? cause.message.split("\n")[0] : String(cause);
            throw new Error(`Step ${index} (${step.do} ${target}) failed: ${why}`, { cause });
          }
        }
      };
      proof?.beforeNavigation?.(page);
      await page.goto(url.href, { waitUntil: "domcontentloaded" });
      let initialHits: Readonly<Record<string, number>> = {};
      if (proof?.setupAfter) {
        await checkAnchor(page, proof.setupAfter.anchor, false);
        initialHits = (await host.sim.state()).ruleHits ?? {};
        await host.sim.setRules([]);
        await scenario.setup?.(host.sim);
        await applyControls(host.sim, scenario, source);
      }
      const armedState = await host.sim.state();
      if (proof?.setupAfter) await applyDeviceNetwork(context, armedState);
      const armed = armedState.ruleHits ?? {};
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
        await applyDeviceNetwork(context, await host.sim.state());
      }
      await walk(poseSteps);
      if (proof?.afterSteps) {
        await proof.afterSteps(host.sim);
        await applyDeviceNetwork(context, await host.sim.state());
      }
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
      const { kit, brandLeakCount } = await measureBrandedWeb(page, dir, shot);
      if (note) {
        const file = NodePath.join(dir, "kit.json");
        const raw = JSON.parse(await NodeFSP.readFile(file, "utf8")) as Record<string, unknown>;
        await NodeFSP.writeFile(
          file,
          JSON.stringify({ ...raw, note, findings: [], scorecard: scorecard([]) }),
        );
      }
      return {
        brandLeakCount,
        kitSummary: {
          findings: note ? 0 : kit.findings.length,
          targets: kit.targets.targets.length,
        },
        witness: anchors.filter((anchor) => !anchor.hidden).map((anchor) => anchor.target),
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
      if (recording) await recording.stop(false).catch(() => undefined);
    }
  } finally {
    await context.close();
    await reset(host);
  }
}
