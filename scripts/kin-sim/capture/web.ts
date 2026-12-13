// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- writes verified browser captures with a browser clock origin.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { webPoseDevice } from "../kit/web/pose.ts";
import * as Schema from "effect/Schema";
import { errors, type BrowserContext, type Page } from "playwright-core";
import { TIME_ZONE } from "../../kin-lookbook/capture.ts";
import { SIZES } from "../../kin-lookbook/manifest.ts";
import { openWeb } from "../../kin-verify/web.ts";
import { browserClock, browserTime, fixBrowserDate } from "./browser-clock.ts";
import { applyControls, type Host, personFor } from "./host.ts";
import type { SimBrand } from "../brand/state.ts";
import { measureBrandedWeb } from "../brand/kit.ts";
import { scorecard } from "../kit/web/review.ts";
import { startMotion } from "./motion.ts";
import { motionBrowser } from "./motion-browser.ts";
import { applyDeviceNetwork, setDeviceOffline, setHttpFaults } from "../faults/web-network.ts";
import type {
  SimRule,
  SimScenario,
  SimState,
  Theme,
  WebAction,
  WebAnchor,
  WebControlResample,
  WebWitnessReceipt,
} from "../types.ts";
import {
  chromiumErrorPage,
  focusOfflineReload,
  networkErrorPageRefusal,
  takeDeviceOffline,
} from "./web-offline.ts";
import {
  checkAnchor,
  inViewport,
  settleWeb,
  webAction,
  webTimeout,
  WitnessMismatch,
} from "./web-actions.ts";
import {
  fixtureDataRules,
  hasDeclaredShaping,
  hasFaultRules,
  hasInteraction,
  hasInteractiveShaping,
  needsWebReplay,
  observeSetup,
  webActions,
  webProofKind,
  webReceiptStatus,
} from "./web-proof.ts";
import { webBaseRoute, webUrl } from "./web-route.ts";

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

async function resetFaults(host: Host, keepTape = false) {
  await Promise.all([
    setHttpFaults(host.sim, []),
    setDeviceOffline(host.sim, false),
    host.sim.online(),
    keepTape ? Promise.resolve() : host.sim.unloadTape(),
    host.sim.clock(1),
  ]);
}

async function reset(host: Host) {
  await Promise.all([host.sim.setRules([]), resetFaults(host, false)]);
}

const selectWitness = (scenario: SimScenario, width: number): ReadonlyArray<WebAnchor> => {
  const { webProof, settle } = scenario;
  return (
    (width === 390 ? webProof?.narrowWitness : undefined) ??
    webProof?.witness ??
    (settle !== "idle" && "text" in settle ? [{ target: settle.text, scroll: true }] : [])
  );
};

const privateLocator =
  /^(?:(?:role|alert|alertdialog|button|checkbox|combobox|dialog|heading|key|link|menuitem|message|option|partial|searchbox|sim|status|switch|tab|textbox)=|(?:combobox|dialog-button|menuitem|switch):)/;

function checkLocator(target: string) {
  if (!target.trim() || target.split(" › ").some((part) => privateLocator.test(part)))
    throw new Error(`Unsupported web locator "${target}"; use role:, text:, contains:, or css:`);
}

const knownActions = new Set(["tap", "type", "wait", "scroll"]);

function checkRoute(route: string) {
  if (
    !route.startsWith("chat:") &&
    (route.startsWith("//") ||
      new URL(route, "http://localhost/kin/").origin !== "http://localhost")
  )
    throw new Error(`Expected an isolated Kin route: ${route}`);
}

export function preflightWeb(scenario: SimScenario, width: number) {
  const route = scenario.open.web;
  if (!route) throw new Error(`${scenario.id} has no web route`);
  checkRoute(route);

  const proof = scenario.webProof;
  const offlineFocus =
    width === 390 ? proof?.offlineReload?.narrowFocus : proof?.offlineReload?.focus;
  if (offlineFocus !== undefined) {
    checkLocator(offlineFocus);
    const refusal = networkErrorPageRefusal();
    if (refusal !== undefined) throw new Error(refusal);
  }
  const anchors = selectWitness(scenario, width);
  if (!anchors.some((anchor) => !anchor.hidden))
    throw new Error("No positive web witness was declared");
  const check = (anchor: WebAnchor) => {
    checkLocator(anchor.target);
    if (anchor.within !== undefined) checkLocator(anchor.within);
  };
  for (const anchor of anchors) check(anchor);
  const contrast = scenario.webStateProof?.contrast;
  if (scenario.webStateProof && hasInteraction(webActions(scenario)))
    throw new Error(
      "Ordinary-state proof is for passive routes and fixture data, not interactions",
    );
  if (contrast) {
    if (hasDeclaredShaping(scenario))
      throw new Error("An ordinary contrast cannot replace controls for a shaped scenario");
    if (contrast.route) checkRoute(contrast.route);
    if (contrast.ready.hidden) throw new Error("Contrast readiness needs a positive anchor");
    check(contrast.ready);
  }
  if (proof?.setupAfter) check(proof.setupAfter.anchor);

  const time = browserTime(scenario, TIME_ZONE);
  const poseSteps =
    (width === 390 ? proof?.narrowSteps : undefined) ?? proof?.steps ?? scenario.steps;
  const steps = [...(proof?.before ?? []), ...(poseSteps ?? []), ...(proof?.after ?? [])];
  for (const step of steps) {
    if (step.do === "check") check(step.anchor);
    else if (step.do === "resize" || step.do === "reload") continue;
    else if (step.do === "files") {
      if (!proof?.file || !step.names.length) throw new Error("File action needs a fixture");
    } else {
      if (!knownActions.has(step.do)) throw new Error(`Unsupported web step: ${step.do}`);
      if (step.target !== undefined) checkLocator(step.target);
      if (step.do === "tap" && !step.target) throw new Error("Tap needs a target");
      if (step.do === "type" && (!step.target || step.value === undefined))
        throw new Error("Type needs a target and value");
    }
  }
  const fastForward = steps.some(
    (step) => "target" in step && step.target === "browser:fast-forward",
  );
  if (scenario.motion && (time.epoch !== undefined || fastForward))
    throw new Error(
      "Motion capture needs an unmodified browser timeline; remove scenario.at and browser:fast-forward or disable motion",
    );
  return { route, proof, anchors, ...time, poseSteps, steps, fastForward, offlineFocus };
}

export function isBrandedWeb(brand: SimBrand | undefined) {
  return (
    brand?.variant === "avalon-flow" &&
    brand.profile === "web" &&
    /^[a-f0-9]{40}$/.test(brand.sourceCommit) &&
    /^[a-f0-9]{64}$/.test(brand.brandingDigest ?? "") &&
    Array.isArray(brand.scopes) &&
    brand.scopes.includes("web") &&
    brand.scopes.includes("host") &&
    brand.switches?.VITE_KIN_WEB_ONLY === "1"
  );
}

export class UnprovenWebCapture extends Schema.TaggedError<UnprovenWebCapture>()(
  "UnprovenWebCapture",
  { message: Schema.String, cause: Schema.optionalKey(Schema.Unknown) },
) {}

const isWitnessMismatch = Schema.is(WitnessMismatch);
export const isUnprovenWebCapture = Schema.is(UnprovenWebCapture);

async function checkWitness(page: Page, anchors: ReadonlyArray<WebAnchor>, sample = false) {
  for (const anchor of anchors)
    if (anchor.scroll && !anchor.hidden) {
      await checkAnchor(page, anchor, true, sample);
    }
  for (const anchor of anchors) await checkAnchor(page, { ...anchor, scroll: false }, true, sample);
}

export async function rejectBaseWitness(page: Page, anchors: ReadonlyArray<WebAnchor>) {
  try {
    await checkWitness(page, anchors, true);
  } catch (error) {
    if (isWitnessMismatch(error)) return;
    throw error;
  }
  throw new UnprovenWebCapture({
    message: "The same witness passed on the base state before setup, rules and steps",
  });
}

export async function resampleUnstableScroll<A>(
  observe: () => Promise<A>,
  resample: () => Promise<A>,
  record: (reason: "detached-scroll" | "scroll-wait-expired") => void,
): Promise<A> {
  try {
    return await observe();
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    if (
      /^locator\.scrollIntoViewIfNeeded: Element is not attached to the DOM(?:\n|$)/.test(
        error.message,
      )
    )
      record("detached-scroll");
    else if (
      error instanceof errors.TimeoutError &&
      error.message.startsWith("locator.scrollIntoViewIfNeeded:")
    )
      record("scroll-wait-expired");
    else throw error;
    return await resample();
  }
}

export async function rulesOffWitnessPresent(
  page: Page,
  anchors: ReadonlyArray<WebAnchor>,
  recordResample: (reason: WebControlResample) => void = () => {},
) {
  const sample = () => checkWitness(page, anchors, true);
  const wait = async () => {
    try {
      await checkWitness(page, anchors);
    } catch (error) {
      if (
        !(error instanceof errors.TimeoutError) ||
        (!error.message.startsWith("locator.waitFor:") &&
          !error.message.startsWith("locator.evaluate:"))
      )
        throw error;
      recordResample("locator-wait-expired");
      await sample();
    }
  };
  try {
    await resampleUnstableScroll(wait, sample, recordResample);
    return true;
  } catch (error) {
    if (isWitnessMismatch(error)) return false;
    throw error;
  }
}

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

/**
 * A document that left while it was measured only represents the state when the device was cut
 * off and the browser itself replaced the app; any other destination is another screen.
 */
export function measureNavigation(
  focus: { readonly end: string; readonly navigatedTo?: string | undefined },
  disconnected: boolean,
) {
  if (focus.end !== "navigated") return null;
  if (disconnected && focus.navigatedTo === chromiumErrorPage) return null;
  return `The page navigated while measuring, to ${focus.navigatedTo ?? "another document"}; the picture is stale`;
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

type SignedIn = Awaited<ReturnType<typeof signInWeb>>;

function webContext(
  host: Host,
  signedIn: SignedIn,
  scenario: SimScenario,
  pose: WebPose,
  plan: ReturnType<typeof preflightWeb>,
) {
  return async (url: URL) => {
    const context: BrowserContext = await signedIn.browser.newContext({
      ...(plan.proof?.public ? {} : { storageState: signedIn.storageState }),
      viewport: { width: pose.width, height: pose.height },
      colorScheme: pose.theme,
      reducedMotion: scenario.motion ? "no-preference" : "reduce",
      ...webPoseDevice(pose.width),
      ...plan.context,
    });
    try {
      context.setDefaultTimeout(webTimeout);
      context.setDefaultNavigationTimeout(25_000);
      if (plan.epoch === undefined && host.screenAt !== undefined && !plan.fastForward)
        await context.addInitScript(fixBrowserDate(host.screenAt, Date.now()));
      await context.addInitScript(
        ({ key, theme, origin }) => {
          if (location.origin === origin) localStorage.setItem(key, theme);
        },
        { key: themeKey, theme: pose.theme, origin: url.origin },
      );
      return context;
    } catch (error) {
      await context.close();
      throw error;
    }
  };
}

const controlLoadingLine = /^(?:loading|connecting)(?:\.\.\.|…)?$/i;
const controlErrorPattern = /didn['’]t answer|isn['’]t answering|couldn['’]t load|could not load/i;

export async function assertControlScreenReady(
  page: Page,
  anchors: ReadonlyArray<WebAnchor>,
  timeoutMs = 4_000,
) {
  const started = Date.now();
  const maxAttempts = Math.max(1, Math.ceil(timeoutMs / 100) + 1);
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const status = await page.evaluate(() => {
      const visible = (el: Element) => {
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0")
          return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const busy = [
        ...document.querySelectorAll(
          '[aria-busy="true"], [role="progressbar"], [data-loading="true"]',
        ),
      ].some(visible);
      const text = document.body?.innerText ?? "";
      return { busy, text };
    });
    const lines = status.text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const loadingText = lines.some((line) => controlLoadingLine.test(line));
    if (!status.busy && !loadingText) {
      const anchorExpectsError = anchors.some((anchor) => controlErrorPattern.test(anchor.target));
      if (!anchorExpectsError) {
        const errorLine = lines.find((line) => controlErrorPattern.test(line));
        if (errorLine)
          throw new Error(`Control screen showed an error line: ${errorLine.slice(0, 200)}`);
      }
      return;
    }
    if (Date.now() - started >= timeoutMs || attempt + 1 === maxAttempts)
      throw new Error("Control screen did not finish loading");
    await page.waitForTimeout(100);
  }
}

export async function runWebBaseControl(
  host: Host,
  signedIn: SignedIn,
  scenario: SimScenario,
  pose: WebPose,
  record?: (receipt: Partial<WebWitnessReceipt>) => void,
): Promise<WebWitnessReceipt> {
  const plan = preflightWeb(scenario, pose.width);
  if (!isBrandedWeb(host.brand))
    throw new UnprovenWebCapture({
      message: "Unbranded build marker: no branded Avalon Flow web receipt",
    });
  if (plan.epoch !== undefined && !host.setScreenAt)
    throw new Error("A scenario instant requires an owned, time-enabled simulator host");
  if (plan.epoch !== undefined) await host.setScreenAt!(plan.epoch);
  await reset(host);
  try {
    const selected = webBaseRoute(plan.route, scenario.setup !== undefined);
    record?.({ baseScreen: selected.kind });
    const baseUrl = await webUrl(host, scenario.as, selected.route, {});
    const base = await webContext(host, signedIn, scenario, pose, plan)(baseUrl);
    try {
      const page = await base.newPage();
      await browserClock(page, plan.epoch, plan.fastForward, async () => {
        throw new Error("The base control must not advance the scenario clock");
      });
      const response = await page.goto(baseUrl.href, { waitUntil: "networkidle", timeout: 10_000 });
      const actual = new URL(page.url());
      if (
        !response?.ok() ||
        actual.origin !== baseUrl.origin ||
        ((selected.kind === "chats-inbox" ||
          plan.proof?.exactPath ||
          (!plan.proof?.public && actual.pathname === "/pair")) &&
          actual.pathname !== baseUrl.pathname)
      )
        throw new Error("Base route did not load the isolated app");
      await page
        .locator("#root > :not(#boot-shell)")
        .first()
        .waitFor({ state: "attached", timeout: 5000 });
      if (await page.locator("#boot-error").isVisible()) throw new Error("Base app did not boot");
      await page.bringToFront();
      await assertControlScreenReady(page, plan.anchors);
      try {
        await rejectBaseWitness(page, plan.anchors);
      } catch (error) {
        if (isUnprovenWebCapture(error)) record?.({ base: "accepted", nonSpecific: true });
        throw error;
      }
      const receipt = {
        base: "rejected",
        unbranded: "rejected",
        baseScreen: selected.kind,
      } as const;
      record?.(receipt);
      return receipt;
    } finally {
      await base.close();
    }
  } catch (error) {
    if (isUnprovenWebCapture(error)) throw error;
    record?.({ base: "inconclusive" });
    throw new UnprovenWebCapture({
      message: `Base control inconclusive: ${String(error).split("\n")[0]}`,
      cause: error,
    });
  }
}

const stripTextPrefix = (target: string) => target.replace(/^(?:text|contains|prefix):/, "");

export function isWitnessScroll(step: WebAction, anchors: ReadonlyArray<WebAnchor>) {
  return (
    step.do === "scroll" &&
    step.value === undefined &&
    step.target !== undefined &&
    anchors.some(
      (anchor) =>
        anchor.scroll !== false &&
        !anchor.hidden &&
        anchor.within === undefined &&
        (anchor.target === step.target ||
          stripTextPrefix(anchor.target) === stripTextPrefix(step.target!)),
    )
  );
}

export async function runWebReplayControl(
  host: Host,
  signedIn: SignedIn,
  scenario: SimScenario,
  pose: WebPose,
  record?: (receipt: Partial<WebWitnessReceipt>) => void,
) {
  const plan = preflightWeb(scenario, pose.width);
  const { proof, route, epoch, fastForward, steps, anchors } = plan;
  const contrast = scenario.webStateProof?.contrast;
  let kind = webProofKind(scenario, steps);
  let control: "contrast" | "beforeSteps" | "rulesOff" = contrast
    ? "contrast"
    : kind === "interaction-only"
      ? "beforeSteps"
      : "rulesOff";
  const resamples: Array<WebControlResample> = [];
  const recordResample = (reason: WebControlResample) => {
    resamples.push(reason);
    record?.({ [`${control}Resamples`]: [...resamples] });
  };
  if (epoch !== undefined) await host.setScreenAt?.(epoch);
  await reset(host);
  try {
    const monitored = observeSetup(host.sim);
    const setup = contrast
      ? await contrast.setup?.(monitored.sim)
      : proof?.setupAfter
        ? undefined
        : await scenario.setup?.(monitored.sim);
    if (contrast && monitored.shaped())
      throw new Error("Contrast setup must use live fixture data, not simulator shaping");
    kind = webProofKind(scenario, steps, monitored.shaped());
    record?.({ kind, unbranded: "rejected" });
    if (kind === "ordinary-state" && !contrast) {
      const receipt = {
        kind,
        unbranded: "rejected",
        contrast: "not-applicable",
        contrastReason: "Ordinary state with no rule to switch off and no contrast declared",
      } as const;
      record?.(receipt);
      return receipt;
    }
    const setupState = (await host.sim.state()) as SimState & {
      readonly httpRules?: ReadonlyArray<unknown>;
    };
    const effectiveRules: ReadonlyArray<SimRule> =
      scenario.rules !== undefined ? scenario.rules : setupState.rules;
    const fixtures =
      contrast || kind === "interaction-only" ? [] : fixtureDataRules(effectiveRules);
    const hasFaults =
      contrast || kind === "interaction-only"
        ? false
        : hasFaultRules(effectiveRules) || hasInteractiveShaping(scenario, setupState);
    const fixtureBeforeSteps =
      !contrast &&
      kind === "differential" &&
      !hasFaults &&
      fixtures.length > 0 &&
      hasInteraction(steps);
    const keepFixtures = fixtures.length > 0 && (hasFaults || fixtureBeforeSteps);
    const keepSetupTape =
      keepFixtures &&
      scenario.tape === undefined &&
      setupState.tape.loaded &&
      fixtures.some((rule) => rule.action.kind === "tape");
    const modeNote = contrast
      ? "contrast"
      : kind === "interaction-only"
        ? "before-steps"
        : fixtureBeforeSteps
          ? `before-steps with ${fixtures.length} fixture rule(s)`
          : keepFixtures
            ? `fault-off keeping ${fixtures.length} fixture rule(s)`
            : "all-rules-off";
    if (kind === "interaction-only") {
      control = "beforeSteps";
      record?.({
        rulesOff: "not-applicable",
        rulesOffReason: "No scenario shaping was used; compare the page before the steps instead",
      });
    } else if (fixtureBeforeSteps) {
      control = "beforeSteps";
      record?.({
        rulesOff: "not-applicable",
        rulesOffReason:
          "Fixture data rules only; compared the same fixture state before the interaction steps",
      });
    } else if (!contrast) control = "rulesOff";
    if (keepFixtures) {
      await resetFaults(host, keepSetupTape);
      await host.sim.setRules(fixtures);
    } else {
      await reset(host);
    }
    const url = await webUrl(
      host,
      scenario.as,
      setup?.webRoute ?? contrast?.route ?? route,
      setup?.routeValues ?? {},
    );
    if (contrast && !contrast.setup && !scenario.setup) {
      const primary = await webUrl(host, scenario.as, route, {});
      if (primary.href === url.href)
        throw new Error("Contrast route must differ from the primary route");
    }
    const context = await webContext(host, signedIn, scenario, pose, plan)(url);
    let lastPageRoute = url.pathname + url.search;
    try {
      if (steps.some((step) => "target" in step && step.target === "Copy text"))
        await context.grantPermissions(["clipboard-write"], { origin: url.origin });
      const page = await context.newPage();
      const advance = await browserClock(page, epoch, fastForward, async (next) => {
        if (!host.setScreenAt) throw new Error("Missing time-enabled host");
        await host.setScreenAt(next);
      });
      proof?.beforeNavigation?.(page);
      const response = await page.goto(url.href, { waitUntil: "domcontentloaded" });
      lastPageRoute = new URL(page.url()).pathname + new URL(page.url()).search;
      if (!response?.ok() || new URL(page.url()).origin !== url.origin)
        throw new Error(`Rules-off route did not load the isolated app (${page.url()})`);
      await page.locator("#root > :not(#boot-shell)").first().waitFor({ state: "attached" });
      if (await page.locator("#boot-error").isVisible())
        throw new Error("Rules-off app did not boot");
      if (contrast || kind === "interaction-only" || fixtureBeforeSteps) {
        const stillAtControl = () => {
          const actual = new URL(page.url());
          lastPageRoute = actual.pathname + actual.search;
          if (actual.origin !== url.origin)
            throw new Error(`Control route left the isolated origin (${actual.href})`);
          if (!proof?.public && actual.pathname === "/pair" && url.pathname !== "/pair")
            throw new Error("Control route redirected to /pair");
          if (
            (contrast || proof?.exactPath) &&
            (actual.pathname !== url.pathname || (contrast && actual.search !== url.search))
          )
            throw new Error(
              `Control route left ${url.pathname}${url.search} for ${actual.pathname}${actual.search}`,
            );
        };
        stillAtControl();
        await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
        if (contrast) await checkAnchor(page, contrast.ready, false);
        else {
          for (const step of proof?.before ?? []) {
            if (step.do === "check") await checkAnchor(page, step.anchor, false);
          }
        }
        page.setDefaultTimeout(5_000);
        await page.bringToFront();
        await assertControlScreenReady(page, anchors);
        const present = await rulesOffWitnessPresent(page, anchors, recordResample);
        stillAtControl();
        const receipt: WebWitnessReceipt = {
          kind,
          unbranded: "rejected",
          [control]: present ? "accepted" : "rejected",
          ...(fixtureBeforeSteps
            ? {
                rulesOff: "not-applicable" as const,
                rulesOffReason:
                  "Fixture data rules only; compared the same fixture state before the interaction steps",
              }
            : {}),
          ...(present ? { nonSpecific: true } : {}),
        };
        record?.(receipt);
        if (present && !contrast)
          throw new UnprovenWebCapture({ message: "Witness already passed before the steps" });
        return receipt;
      }
      if (proof?.setupAfter) {
        await scenario.setup?.(host.sim);
        const postState = await host.sim.state();
        const postFixtures = fixtureDataRules(postState.rules);
        if (postFixtures.length > 0 && hasFaultRules(postState.rules)) {
          await resetFaults(host, false);
          await host.sim.setRules(postFixtures);
        } else {
          await reset(host);
        }
      }
      page.setDefaultTimeout(10_000);
      await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
      let skippedShaping =
        proof?.afterPaint !== undefined ||
        proof?.afterSteps !== undefined ||
        proof?.setupAfter !== undefined;
      const walk = async (actions: ReadonlyArray<WebAction>) => {
        for (const step of actions) {
          const target = "target" in step ? step.target : undefined;
          if (step.do === "check") continue;
          if (/^(?:sim[:=]|rule:|browser:fast-forward$)/.test(target ?? "")) {
            skippedShaping = true;
            continue;
          }
          try {
            if (step.do === "wait" && target && skippedShaping) {
              try {
                await webAction(
                  page,
                  host.sim,
                  { ...step, ms: Math.min(step.ms ?? 1_500, 1_500) },
                  proof,
                );
              } catch (waitError) {
                if (!(waitError instanceof errors.TimeoutError)) throw waitError;
              }
            } else if (target === "browser:fast-forward" && "ms" in step && step.ms !== undefined)
              await advance(step.ms);
            else await webAction(page, host.sim, step, proof);
          } catch (cause) {
            lastPageRoute = new URL(page.url()).pathname + new URL(page.url()).search;
            const why = cause instanceof Error ? cause.message.split("\n")[0] : String(cause);
            throw new Error(`Step (${step.do} ${target ?? ""}) failed: ${why}`, { cause });
          }
        }
      };
      await walk(proof?.before ?? []);
      await proof?.preparePage?.(page);
      const actions = [...(plan.poseSteps ?? []), ...(proof?.after ?? [])];
      // A trailing scroll to the witness is already part of the observation. During replay
      // the target can legitimately be absent; a failed interaction earlier is not a verdict.
      const last = actions.at(-1);
      if (last && isWitnessScroll(last, anchors)) actions.pop();
      await walk(actions);
      await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => undefined);
      await page.waitForTimeout(250);
      const actual = new URL(page.url());
      lastPageRoute = actual.pathname + actual.search;
      if (
        actual.origin !== url.origin ||
        ((proof?.exactPath || (!proof?.public && actual.pathname === "/pair")) &&
          actual.pathname !== url.pathname)
      )
        throw new Error(
          `Rules-off route left ${url.pathname} for ${actual.pathname}${actual.search}`,
        );
      page.setDefaultTimeout(5_000);
      await page.setViewportSize({ width: pose.width, height: pose.height });
      await page.bringToFront();
      await assertControlScreenReady(page, anchors);
      if (!(await rulesOffWitnessPresent(page, anchors, recordResample))) {
        const receipt = {
          kind,
          unbranded: "rejected",
          rulesOff: "rejected",
          ...(resamples.length ? { rulesOffResamples: resamples } : {}),
        } as const;
        record?.(receipt);
        return receipt;
      }
      record?.({ rulesOff: "accepted", nonSpecific: true });
      const text = (await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 1200);
      throw new UnprovenWebCapture({
        message: `Witness not state-specific with scenario rules off (${modeNote}); page shows: ${text}`,
      });
    } catch (innerError) {
      if (isUnprovenWebCapture(innerError)) throw innerError;
      const why =
        innerError instanceof Error ? innerError.message.split("\n")[0] : String(innerError);
      throw new Error(`${modeNote} at ${lastPageRoute}: ${why}`, { cause: innerError });
    } finally {
      await context.close();
    }
  } catch (cause) {
    if (isUnprovenWebCapture(cause)) throw cause;
    record?.({ kind, [control]: "inconclusive" });
    const label =
      control === "beforeSteps"
        ? "Before-steps"
        : control === "contrast"
          ? "Contrast"
          : "Rules-off";
    throw new UnprovenWebCapture({
      message: `${label} control inconclusive: ${String(cause).split("\n")[0]}`,
      cause,
    });
  } finally {
    await reset(host);
  }
}

export async function runWeb(
  host: Host,
  signedIn: SignedIn,
  scenario: SimScenario,
  source: string,
  pose: WebPose,
  dir: string,
  audit?: (shot: Buffer, onTranscript?: (text: string) => void) => Promise<void>,
  differential = false,
  externalControls?: WebWitnessReceipt,
  record?: (receipt: Partial<WebWitnessReceipt>) => void,
) {
  const plan = preflightWeb(scenario, pose.width);
  const { route, proof, anchors, epoch, poseSteps, steps, fastForward, offlineFocus } = plan;
  if (epoch !== undefined && !host.setScreenAt)
    throw new Error("A scenario instant requires an owned, time-enabled simulator host");
  let witnessControls: WebWitnessReceipt | undefined;
  const noteControls = (receipt: WebWitnessReceipt) => {
    witnessControls = { ...witnessControls, ...receipt };
    record?.(receipt);
  };
  if (differential) {
    if (!isBrandedWeb(host.brand))
      throw new UnprovenWebCapture({
        message: "Unbranded build marker: no branded Avalon Flow web receipt",
      });
    if (externalControls) noteControls(externalControls);
    else if (needsWebReplay(scenario)) {
      await runWebReplayControl(host, signedIn, scenario, pose, noteControls);
    } else {
      const kind = webProofKind(scenario, steps);
      noteControls({
        kind,
        unbranded: "rejected",
        ...(kind === "differential" ? { rulesOff: "same-as-base" } : {}),
      });
      if (kind === "ordinary-state") {
        noteControls({
          contrast: "not-applicable",
          contrastReason: scenario.webStateProof
            ? "No contrast was declared"
            : "Ordinary state with no rule to switch off and no contrast declared",
        });
      }
    }
    if (witnessControls?.kind === "differential")
      await runWebBaseControl(host, signedIn, scenario, pose, noteControls);
  }
  if (witnessControls?.kind !== "differential") {
    if (epoch !== undefined) await host.setScreenAt!(epoch);
    await reset(host);
  }
  const monitored = observeSetup(host.sim);
  const preparation = proof?.setupAfter ? undefined : await scenario.setup?.(monitored.sim);
  if (
    monitored.shaped() &&
    (witnessControls?.kind === "interaction-only" ||
      (witnessControls?.kind === "ordinary-state" && scenario.webStateProof?.contrast))
  )
    throw new UnprovenWebCapture({
      message: "Scenario setup used shaping outside the differential controls",
    });
  const status = webReceiptStatus(witnessControls);
  if (differential && !status)
    throw new UnprovenWebCapture({ message: "Missing required web control verdict" });
  const url = await webUrl(
    host,
    scenario.as,
    preparation?.webRoute ?? route,
    preparation?.routeValues ?? {},
  );
  await NodeFSP.mkdir(dir, { recursive: true });
  const context = await webContext(host, signedIn, scenario, pose, plan)(url);
  try {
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
      if (offlineFocus !== undefined) await takeDeviceOffline(page, host.sim.server);
      await proof?.check?.(page);
      await page.bringToFront();
      if (offlineFocus !== undefined) {
        await focusOfflineReload(page, url, offlineFocus);
        // The default browser is Chrome Headless Shell, which draws this document empty; the
        // recipe is unavailable there rather than failed, so a catalogue run stays honest.
        if (!(await page.locator("body").innerText()).trim())
          throw new UnprovenWebCapture({
            message:
              "Chrome Headless Shell rendered the no-internet page blank; record this bug with full Chrome (KIN_VERIFY_CHROME, KIN_VERIFY_HEADLESS=1)",
          });
      }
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
        offlineFocus !== undefined
          ? page.url() !== chromiumErrorPage
          : new URL(page.url()).origin !== url.origin ||
            (proof?.exactPath && new URL(page.url()).pathname !== url.pathname)
      )
        throw new Error(`Unexpected route: ${page.url()}`);
      await checkWitness(page, anchors);
      const last = (await host.sim.state()).ruleHits ?? {};
      const expected = proof?.expectedRules?.length
        ? proof.expectedRules
        : [
            ...new Set([
              ...(scenario.rules ?? []).map(({ id }) => id),
              ...(proof?.setupAfter ? Object.keys(before) : []),
              ...Object.keys(armed),
              ...Object.keys(last),
            ]),
          ];
      if (scenario.rules?.length && !expected.length)
        throw new Error("Scenario rules have no expected browser receipt");
      const ruleHits = captureRuleHits(
        expected,
        last,
        before,
        proof?.setupAfter ? initialHits : undefined,
      );
      const viewport = page.viewportSize();
      if (viewport?.width !== pose.width || viewport.height !== pose.height)
        throw new Error(`Expected ${pose.width}×${pose.height} at capture time`);
      const dark = await page.evaluate(
        (offlineDocument) =>
          offlineDocument
            ? matchMedia("(prefers-color-scheme: dark)").matches
            : document.documentElement.classList.contains("dark"),
        offlineFocus !== undefined,
      );
      if (dark !== (pose.theme === "dark")) throw new Error(`Theme did not reach ${pose.theme}`);
      const note = (await blankPdf(page)) ? "PDF area not drawn by this browser" : undefined;
      if (note && differential) throw new UnprovenWebCapture({ message: note });
      const shot = await page.screenshot({
        scale: "css",
        caret: "hide",
        animations: scenario.motion || proof?.steady === false ? "allow" : "disabled",
      });
      if (proof?.steady === false)
        for (const anchor of anchors) await checkAnchor(page, { ...anchor, scroll: false });
      let transcript: string | undefined;
      await audit?.(shot, (text) => {
        transcript = text;
      });
      recording = undefined;
      if (motion) await motion.stop();
      const { kit, brandLeakCount, brandLeaks } = await measureBrandedWeb(page, dir, shot, {
        focusLimit: 12,
        ...(transcript === undefined ? {} : { transcript }),
      });
      const brandFindings = [
        ...new Set(
          brandLeaks.findings.flatMap((finding) =>
            (finding.kind === "dom" || finding.kind === "ocr") && /\bT3\b/i.test(finding.text)
              ? [`Still says T3: ${finding.text}`]
              : [],
          ),
        ),
      ];
      const disconnected = (await host.sim.state()).clientNetwork?.offline === true;
      const navigation = measureNavigation(kit.focus, disconnected);
      if (navigation) throw new Error(navigation);
      const file = NodePath.join(dir, "kit.json");
      if (note) {
        const raw = JSON.parse(await NodeFSP.readFile(file, "utf8")) as Record<string, unknown>;
        await NodeFSP.writeFile(
          file,
          JSON.stringify({
            ...raw,
            note,
            findings: [],
            scorecard: scorecard([]),
          }) + "\n",
        );
      }
      return {
        brandLeakCount,
        ...(brandFindings.length ? { brandFindings } : {}),
        kitSummary: {
          findings: note ? 0 : kit.findings.length,
          targets: kit.targets.targets.length,
        },
        ...(witnessControls && status ? { witnessControls, status } : {}),
        witness: anchors.filter((anchor) => !anchor.hidden).map((anchor) => anchor.target),
        witnessKind:
          proof?.witness || (pose.width === 390 && proof?.narrowWitness)
            ? ("state-specific" as const)
            : ("settle-text" as const),
        expectedRules: expected,
        ruleHits,
        ...(note ? { note } : {}),
      };
    } catch (cause) {
      if (isUnprovenWebCapture(cause)) throw cause;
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
