// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalFetch:off - real-browser scenario proof command.
import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";
import type { Page } from "playwright-core";
import { SIZES } from "../../../kin-lookbook/manifest.ts";
import { deviceInvite } from "../../../kin-verify/actors.ts";
import {
  instanceOf,
  isInside,
  LIVE_T3,
  mintPairing,
  readState,
} from "../../../kin-verify/instance.ts";
import { openWeb, routeUrl } from "../../../kin-verify/web.ts";
import { simHandle } from "../../core/handle.ts";
import { applyScenario, listScenarios } from "../../core/scenarios.ts";
import type { SimHandle } from "../../types.ts";
import type { Fixture, Marker } from "./read-states.ts";
import { object } from "./shaped-answers.ts";

const people = { owner: "owner", "co-owner": "meera", lead: "dev", teammate: "zoya" } as const;
const scenarioDir = NodePath.dirname(import.meta.filename);
const timeout = 30_000;

async function checkMarker(page: Page, marker: Marker) {
  if ("selector" in marker) {
    await page.locator(marker.selector).filter({ visible: true }).first().waitFor({ timeout });
  } else if ("status" in marker) {
    await page
      .getByRole("status", { name: marker.status, exact: true })
      .first()
      .waitFor({ timeout });
  } else if ("button" in marker) {
    const scope = marker.inDialog ? page.getByRole("dialog") : page;
    const button = scope.getByRole("button", { name: marker.button, exact: true }).first();
    await button.waitFor({ timeout, state: marker.hidden ? "hidden" : "visible" });
    if (marker.disabled !== undefined) NodeAssert.equal(await button.isDisabled(), marker.disabled);
  } else {
    const scope = marker.inDialog ? page.getByRole("dialog") : page;
    await scope
      .getByText(marker.startsWith ? new RegExp(`^${RegExp.escape(marker.text)}`) : marker.text, {
        exact: true,
      })
      .filter({ visible: true })
      .first()
      .waitFor({ timeout });
    if (marker.retry !== undefined)
      await page
        .getByRole("button", { name: "Try again", exact: true })
        .first()
        .waitFor({
          timeout,
          state: marker.retry ? "visible" : "hidden",
        });
  }
}

async function checkRuleHits(sim: SimHandle, expected: ReadonlyArray<string>) {
  const missing = new Set(expected);
  const check = async () => {
    for (const entry of (await sim.state()).rules) {
      if (entry.hits > 0) missing.delete(entry.id);
    }
  };
  await check();
  if (missing.size === 0) return;
  const stop = new AbortController();
  try {
    const signal = AbortSignal.any([AbortSignal.timeout(5_000), stop.signal]);
    const events = await sim.events?.(signal);
    if (events === undefined) throw new Error("Simulator has no event stream");
    await check();
    if (missing.size === 0) return;
    for await (const event of events) {
      if (event.kind === "rule" && event.rule !== undefined) missing.delete(event.rule);
      if (missing.size === 0) return;
    }
  } catch (cause) {
    throw new Error(`Rules never exercised: ${[...missing].join(", ")}`, { cause });
  } finally {
    stop.abort();
  }
  NodeAssert.equal(missing.size, 0, `Rules never exercised: ${[...missing].join(", ")}`);
}

async function walk(page: Page, steps: Fixture["steps"]) {
  for (const step of steps ?? []) {
    if (step.do === "wait") {
      if (step.target)
        await page
          .getByText(step.target, { exact: true })
          .filter({ visible: true })
          .first()
          .waitFor({ timeout });
      else await page.waitForTimeout(step.ms ?? 0);
      continue;
    }
    const target = step.target;
    if (target === undefined) throw new Error(`Missing target for ${step.do}`);
    const label = target.startsWith("role:");
    const [, role, name] = label ? (/^role:([^:]+)(?::(.*))?$/.exec(target) ?? []) : [];
    const locator = label
      ? page.getByRole(role as Parameters<Page["getByRole"]>[0], {
          ...(name === undefined ? {} : { name }),
          exact: true,
        })
      : target.startsWith("css:")
        ? page.locator(target.slice(4))
        : page.getByText(target, { exact: true });
    const visible = locator.filter({ visible: true }).first();
    if (step.do === "tap") await visible.click({ timeout });
    else if (step.do === "type") await visible.fill(step.value ?? "", { timeout });
    else if (step.value === "end") {
      await visible.evaluate((element) => {
        for (
          let container = element.parentElement;
          container !== null;
          container = container.parentElement
        ) {
          if (
            container.scrollHeight > container.clientHeight &&
            /auto|scroll/.test(getComputedStyle(container).overflowY)
          ) {
            container.scrollTop = container.scrollHeight;
            return;
          }
        }
        throw new Error("Could not find the work list's scroll container");
      });
    } else await visible.scrollIntoViewIfNeeded({ timeout });
  }
}

async function main() {
  const { values } = NodeUtil.parseArgs({
    options: {
      instance: { type: "string" },
      only: { type: "string" },
      out: { type: "string" },
      kit: { type: "boolean" },
    },
    strict: true,
  });
  if (!values.instance || !values.only || !values.out)
    throw new Error("Usage: prove.ts --instance scwork --only <id,id> --out <dir> [--kit]");
  process.env.KIN_VERIFY_HEADLESS = "1";
  const instance = instanceOf(values.instance);
  const sim = simHandle(instance);
  const label = "Ambermill Scenario Host";
  const descriptor = await fetch(new URL("/.well-known/t3/environment", sim.server), {
    redirect: "error",
    signal: AbortSignal.timeout(8_000),
  });
  NodeAssert.ok(descriptor.ok, "The isolated environment descriptor did not load");
  if (object(await descriptor.json()).label !== label)
    throw new Error(
      `Start the isolated instance with T3CODE_ENVIRONMENT_LABEL='${label}' before capture`,
    );
  const out = NodePath.resolve(values.out);
  NodeAssert.ok(!isInside(out, LIVE_T3), "Proof output must not be written to the live install");
  await NodeFSP.mkdir(out, { recursive: true });
  NodeAssert.ok(
    !isInside(await NodeFSP.realpath(out), LIVE_T3),
    "Proof output must not resolve to the live install",
  );
  const modules = await listScenarios(scenarioDir);
  const web = readState(instance)!.web;
  const sessions = new Map<string, Awaited<ReturnType<typeof openWeb>>>();
  for (const id of values.only.split(",")) {
    const module = modules.find((value) => value.scenario.id === id);
    if (!module || !/^work\.[a-z0-9.-]+$/.test(id)) throw new Error(`Unknown work scenario ${id}`);
    const { marker, beforeApply, narrowSteps, proofRules } = (
      await import(NodeURL.pathToFileURL(module.path).href)
    ).default as Fixture;
    const { as, open, steps } = module.scenario;
    if (open.web === undefined || marker === undefined)
      throw new Error(`No web proof marker for ${id}`);
    try {
      const person = people[as];
      await sim.online();
      await sim.setRules([]);
      let session = sessions.get(person);
      if (session === undefined) {
        session = await openWeb(instance, person, {
          pairingUrl: () =>
            `${web}/pair#token=${mintPairing(instance, "work scenario proof").token}`,
          inviteSecret: () => deviceInvite(instance, person),
        });
        await session.page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
        await session.page.addInitScript((origin) => {
          if (location.origin === origin) {
            localStorage.setItem("t3code:theme-appearance-mode", "light");
            localStorage.removeItem("kin:tasks:groupBy");
          }
        }, new URL(web!).origin);
        sessions.set(person, session);
      }
      const { page } = session;
      const cdp = await page.context().newCDPSession(page);
      const url = routeUrl(session, open.web);
      NodeAssert.equal(new URL(url).origin, new URL(sim.web).origin);
      if (beforeApply === undefined) await applyScenario(sim, module);
      else if (beforeApply.rules !== undefined) await sim.setRules(beforeApply.rules);
      let intendedRules = (await sim.state()).rules;
      for (const [i, { width, height }] of SIZES.entries()) {
        await page.setViewportSize({ width, height });
        await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: width === 390 });
        if (i === 0) await page.goto(url, { waitUntil: "domcontentloaded" });
        try {
          if (i === 0 && beforeApply !== undefined) {
            await checkMarker(page, beforeApply.marker);
            await applyScenario(sim, module);
            intendedRules = (await sim.state()).rules;
          }
          await walk(
            page,
            i === 0 ? steps : (narrowSteps ?? steps?.filter((step) => step.do === "scroll")),
          );
          await checkMarker(page, marker);
          if (beforeApply?.retain) await checkMarker(page, beforeApply.marker);
        } catch (cause) {
          const snapshot = await page
            .locator('[role="dialog"]:visible, [role="alertdialog"]:visible')
            .last()
            .or(page.locator("main").first())
            .last()
            .ariaSnapshot({ timeout: 500 })
            .catch(() => "");
          throw new Error(
            `${width}px at ${new URL(page.url()).pathname}: ${String(cause)}\n${snapshot.slice(0, 2800)}`,
            { cause },
          );
        }
        await page.evaluate(async () => void (await document.fonts.ready));
        if (intendedRules.length !== 0) {
          await checkRuleHits(
            sim,
            intendedRules
              .filter((entry) => proofRules?.includes(entry.id) ?? true)
              .map((entry) => entry.id),
          );
          await checkMarker(page, marker);
        }
        const shot = await page.screenshot({ scale: "css", caret: "hide", animations: "disabled" });
        await NodeFSP.writeFile(NodePath.join(out, `${id}-${width}.png`), shot);
        if (values.kit) {
          const { measure } = await import("../../kit/web/measure.ts");
          await measure(page, NodePath.join(out, id, String(width)), { shot });
        }
        console.log(`${id} ${width}: captured after verifying ${JSON.stringify(marker)}`);
      }
      await cdp.detach();
    } catch (error) {
      sessions.delete(people[as]);
      process.exitCode = 1;
      console.error(`${id}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      await sim.online();
      await sim.setRules([]);
    }
  }
  process.exit(process.exitCode ?? 0);
}

if (import.meta.main) {
  void main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
