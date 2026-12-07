// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalTimers:off - runs the isolated web proof CLI.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { Page } from "playwright-core";
import { SIZES } from "../../../kin-lookbook/manifest.ts";
import { deviceInvite } from "../../../kin-verify/actors.ts";
import { instanceOf, isInside, LIVE_T3, mintPairing } from "../../../kin-verify/instance.ts";
import { openWeb } from "../../../kin-verify/web.ts";
import { sleepBounded } from "../../core/delay.ts";
import { simHandle } from "../../core/handle.ts";
import { applyScenario, listScenarios } from "../../core/scenarios.ts";
import { measure } from "../../kit/web/measure.ts";
import { type Check, ownerOf } from "./fixture.ts";
import { webCases } from "./web-cases.ts";
import { detailCases } from "./web-detail-cases.ts";
import { feedCases } from "./web-feed-cases.ts";
import { rowCases } from "./web-row-cases.ts";

const cases = { ...webCases, ...detailCases, ...rowCases, ...feedCases };

function locate(page: Page, check: Check) {
  if ("label" in check) return page.getByLabel(check.label, { exact: true });
  if ("css" in check) return page.locator(check.css);
  return page.getByText(check.text, { exact: true });
}

export async function proveWeb(
  instanceName: string,
  out: string,
  keys: ReadonlyArray<string>,
  kit: boolean,
) {
  const scenarios = await listScenarios();
  const instance = instanceOf(instanceName);
  const sim = simHandle(instance);
  const output = NodePath.resolve(out);
  if (isInside(output, LIVE_T3)) throw new Error("Proof output must not be in the live install.");
  await NodeFSP.mkdir(output, { recursive: true });
  process.env.KIN_VERIFY_HEADLESS = "1";

  let failure = false;
  for (const key of keys) {
    if (!Object.hasOwn(cases, key)) throw new Error("Unknown web case " + key);
    const proof = cases[key as keyof typeof cases];
    const found = scenarios.find(({ scenario }) => scenario.id === proof.scenario.id);
    if (!found) throw new Error("Scenario did not load: " + key);
    const person = ownerOf[found.scenario.as];
    await sim.online();
    await sim.setRules([]);
    const { page: signedIn } = await openWeb(instance, person, {
      pairingUrl: () => sim.web + "/pair#token=" + mintPairing(instance, "chat-shell proof").token,
      inviteSecret: () => deviceInvite(instance, person),
    });
    const browser = signedIn.context().browser();
    if (!browser) throw new Error("No isolated proof browser.");
    const storageState = await signedIn.context().storageState();
    try {
      for (const { width, height } of SIZES.toReversed()) {
        const context = await browser.newContext({
          storageState,
          viewport: { width, height },
          colorScheme: "light",
          reducedMotion: "reduce",
          hasTouch: width === 390,
        });
        const page = await context.newPage();
        try {
          let route: string | undefined;
          const prepared = await applyScenario(sim, {
            ...found,
            scenario: {
              ...found.scenario,
              setup: async () => {
                route = await proof.prepare?.(sim);
              },
            },
          });
          if (!prepared.open.web) throw new Error("Scenario has no web route.");
          const target = new URL(route ?? prepared.open.web, sim.web);
          if (target.origin !== sim.web || !target.pathname.startsWith("/kin")) {
            throw new Error("Proof only opens local simulator routes.");
          }
          await page.goto(target.href, { waitUntil: "domcontentloaded" });
          if (proof.when)
            await locate(page, proof.when)
              .filter({ visible: true })
              .first()
              .waitFor({ timeout: 20_000 });
          await proof.onPage?.(sim);
          if (proof.reload) await page.reload({ waitUntil: "domcontentloaded" });
          const pressure = page.locator("[data-host-pressure]").filter({ visible: true }).first();
          if (await pressure.isVisible()) {
            const dismiss = pressure.locator("..").getByRole("button", { name: "Dismiss notice" });
            await dismiss.focus();
            await dismiss.click({ timeout: 2000 });
            await pressure.waitFor({ state: "hidden", timeout: 3000 });
          }
          for (const step of prepared.steps ?? []) {
            const locator = step.target
              ? locate(
                  page,
                  step.target.startsWith("css:")
                    ? { css: step.target.slice(4) }
                    : { text: step.target },
                )
                  .filter({ visible: true })
                  .first()
              : null;
            if (step.do === "tap" && locator) await locator.click({ timeout: 15_000 });
            if (step.do === "type" && step.target) {
              await page
                .getByRole("textbox", { name: step.target, exact: true })
                .fill(step.value ?? "");
            }
            if (step.do === "scroll" && locator) {
              if (step.value === "top") {
                await locator.hover({ timeout: 15_000 });
                await page.mouse.wheel(0, -3000);
              } else await locator.scrollIntoViewIfNeeded();
            }
            if (step.do === "wait") {
              if (locator) await locator.waitFor({ timeout: step.ms ?? 10000 });
              else if (step.ms) await sleepBounded(step.ms);
            }
          }
          await proof.afterSteps?.(sim);
          const witness = locate(page, proof.check).filter({ visible: true }).first();
          await witness.waitFor({ timeout: 20_000 });
          if (new URL(page.url()).pathname !== target.pathname) {
            throw new Error("The client navigated away from the requested proof route.");
          }
          if (!proof.transient)
            await page.evaluate(async () => {
              await document.fonts.ready;
              await new Promise<number>((done) => requestAnimationFrame(done));
              await Promise.all(
                document
                  .getAnimations()
                  .filter(
                    (animation) =>
                      animation.playState === "running" &&
                      Number.isFinite(animation.effect?.getComputedTiming().endTime),
                  )
                  .map((animation) => animation.finished.catch(() => undefined)),
              );
            });
          const inViewport = await witness.evaluate(
            (element) =>
              new Promise<boolean>((done) => {
                const observer = new IntersectionObserver(([entry]) => {
                  observer.disconnect();
                  done(entry !== undefined && entry.isIntersecting && entry.intersectionRatio > 0);
                });
                observer.observe(element);
              }),
          );
          if (!inViewport)
            throw new Error("The expected state is outside the screenshot viewport.");
          const state = await sim.state();
          for (const id of proof.hits) {
            if (!state.rules.some((rule) => rule.id === id && rule.hits > 0)) {
              throw new Error("No simulator hit for " + id);
            }
          }
          const name = proof.scenario.id + "-" + width;
          const shot = NodePath.resolve(output, name + ".png");
          if (kit) {
            const kitDirectory = NodePath.resolve(output, "kit", name);
            const buffer = await page.screenshot({
              scale: "css",
              caret: "hide",
              animations: "disabled",
            });
            await measure(page, kitDirectory, { shot: buffer });
            await NodeFSP.copyFile(NodePath.resolve(kitDirectory, "shot.png"), shot);
          } else {
            await page.screenshot({
              path: shot,
              scale: "css",
              caret: "hide",
              animations: "disabled",
            });
          }
          console.log(name + ": captured");
        } catch (error) {
          failure = true;
          console.error(proof.scenario.id + "-" + width + ": " + String(error));
          const snapshot = await page
            .locator("body")
            .ariaSnapshot({ timeout: 3000 })
            .catch(() => "");
          console.error(snapshot.slice(0, 2400));
        } finally {
          await context.close();
        }
      }
    } finally {
      await sim.online();
      await sim.setRules([]);
      await browser.close();
    }
  }
  if (failure) throw new Error("One or more states did not pass their visual predicate.");
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const [instance, out, ...keys] = args.filter((arg) => arg !== "--kit");
  if (!instance || !out || keys.length === 0)
    throw new Error("Usage: prove-web.ts INSTANCE OUT [--kit] CASE...");
  void proveWeb(instance, out, keys, args.includes("--kit")).then(
    () => process.exit(0),
    (error: unknown) => {
      console.error(error);
      process.exit(1);
    },
  );
}
