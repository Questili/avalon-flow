// oxlint-disable effecttsgo/node-builtin-import -- the paired capture ledger is written outside the checkout.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { type Browser, type BrowserContext, chromium } from "playwright-core";
import { chromePath } from "../../kin-verify/web.ts";
import { readState } from "../../kin-verify/instance.ts";
import { sourceBrand } from "../brand/copy.ts";
import { sameBrand } from "../brand/state.ts";
import { webAction } from "../capture/web-actions.ts";
import { readHost } from "../capture/host.ts";
import { hostAudit } from "../capture/host-audit.ts";
import { captureHostLabel, down, up } from "../core/instance.ts";
import { DEFAULT_SIM_HOST_LABEL } from "../core/host-label.ts";
import { closeView, newView, observe, verifyWitness } from "./browser.ts";
import { validate, validName } from "./plan.ts";
import { actorIds, type MultiScenario, type Session, type Walk } from "./types.ts";

const write = (file: string, value: unknown) =>
  NodeFSP.writeFile(file, JSON.stringify(value, null, 2) + "\n");

export async function runPose(
  browser: Browser,
  name: string,
  scenario: MultiScenario,
  width: number,
  height: number,
  out: string,
  audit: Awaited<ReturnType<typeof hostAudit>>,
) {
  if (!validName(scenario.id)) throw new Error(`Invalid paired recipe id: ${scenario.id}`);
  let host = await readHost(name, process.env, true);
  const brand = host.brand;
  if (!brand || !sameBrand(brand, sourceBrand("web")))
    throw new Error("Paired captures require the branded web build of the current checkout");
  if (captureHostLabel(host.instance) !== DEFAULT_SIM_HOST_LABEL)
    throw new Error("Paired capture needs the invented default simulator host label");
  const origin = host.sim.web;
  const recipe = await scenario.prepare(host);
  const contexts: BrowserContext[] = [];
  const observations: Record<string, unknown> = Object.create(null);
  const phases: Array<{
    name: string;
    omittedActorControl: "failed as expected" | null;
    verifiedAt?: string;
  }> = [];
  let at = "setup";
  let failure: unknown;
  let stopped = false;
  const stopHost = () => {
    if (stopped) throw new Error("Host already stopped");
    down(host.instance);
    stopped = true;
  };
  const startHost = async () => {
    if (!stopped) throw new Error("Stop the host before starting again");
    const prior = readState(host.instance)?.pid;
    up(host.instance, "lifecycle");
    const next = await readHost(name, process.env, true);
    if (
      next.sim.web !== origin ||
      readState(next.instance)?.pid === prior ||
      !sameBrand(next.brand, brand)
    )
      throw new Error(
        "Restart must replace the instance process without changing web origin/build",
      );
    host = next;
    stopped = false;
  };

  await NodeFSP.mkdir(out, { recursive: true });
  try {
    validate(recipe);
    const open = async (actor: "a" | "b") => {
      const view = await newView(browser, host, recipe.actors[actor], width, height);
      contexts.push(view.context);
      return view;
    };
    const a = await open("a");
    const b = await open("b");
    const [left, right] = await Promise.all([a.context.cookies(origin), b.context.cookies(origin)]);
    if (
      left.length === 0 ||
      right.length === 0 ||
      left.some((a) => right.some((b) => a.name === b.name && a.value === b.value))
    )
      throw new Error("Expected two independently authenticated browser contexts");
    const session: Session = {
      a,
      b,
      width,
      stopHost,
      startHost,
      sim: () => host.sim,
      note: (key, value) => {
        observations[key] = value;
      },
    };
    const actions = async (view: typeof a, walk?: Walk) => {
      if (typeof walk === "function") return walk(view, session);
      for (const step of walk ?? []) await webAction(view.page, host.sim, step);
    };
    for (const actor of actorIds) {
      const route = recipe.actors[actor].route;
      if (route !== undefined) await session[actor].go(route);
    }
    for (const phase of recipe.phases) {
      at = phase.name;
      await phase.before?.(session);
      const control = phase.different;
      if (control && (await observe(session[control.actor].page, control.anchor)))
        throw new Error(
          `Negative control passed before the other actor's action: ${control.anchor.target}`,
        );
      const actionsDone = await Promise.allSettled([actions(a, phase.a), actions(b, phase.b)]);
      for (const result of actionsDone) if (result.status === "rejected") throw result.reason;
      await phase.after?.(session);
      const dir = NodePath.join(out, at);
      const checked = await Promise.allSettled(
        actorIds.map(async (actor) => {
          const { page } = session[actor];
          for (const anchor of phase.witness?.[actor] ?? []) {
            try {
              await verifyWitness(page, anchor);
            } catch (cause) {
              throw new Error(`${actor} did not show ${anchor.target}: ${concise(cause)}`, {
                cause,
              });
            }
          }
        }),
      );
      const snapshots = await Promise.all(
        actorIds.map(async (actor) => {
          const { page } = session[actor];
          const viewport = page.viewportSize();
          if (
            new URL(page.url()).origin !== origin ||
            viewport?.width !== width ||
            viewport.height !== height ||
            (await page.evaluate(() => document.documentElement.classList.contains("dark")))
          )
            throw new Error(`${actor}: expected the light simulator origin and pose at ${at}`);
          const image = await page.screenshot({
            caret: "hide",
            animations: "disabled",
            scale: "css",
          });
          return { actor, image };
        }),
      );
      await Promise.all(snapshots.map(({ image }) => audit(image)));
      await NodeFSP.mkdir(dir);
      for (const { actor, image } of snapshots)
        await NodeFSP.writeFile(NodePath.join(dir, `${actor}.png`), image);
      const missed = checked.find((result) => result.status === "rejected");
      if (missed) throw missed.reason;
      phases.push({
        name: at,
        omittedActorControl: control ? "failed as expected" : null,
        ...(control?.verifiedAt === undefined ? {} : { verifiedAt: control.verifiedAt }),
      });
    }
  } catch (error) {
    failure = error;
  } finally {
    const cleaned = await Promise.allSettled(contexts.map((context) => closeView(context, origin)));
    const failures = cleaned.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    try {
      if (stopped) await startHost();
      await Promise.all([host.sim.setRules([]), host.sim.clock(1)]);
      await recipe.cleanup?.();
    } catch (error) {
      failures.push(error);
    }
    if (!failure && failures.length)
      failure = new AggregateError(failures, "Paired capture cleanup failed");
    await write(NodePath.join(out, "run.json"), {
      scenario: scenario.id,
      title: scenario.title,
      width,
      height,
      theme: "light",
      brand,
      people: { a: recipe.actors.a.person, b: recipe.actors.b.person },
      status: failure ? "failed" : "accepted",
      phases,
      observations,
      ...(failure ? { failure: { phase: at, reason: concise(failure) } } : {}),
    });
  }
  if (failure)
    throw new Error(`${scenario.id}/${width}/${at}: ${concise(failure)}`, { cause: failure });
}

function concise(error: unknown) {
  // Browser exceptions can contain cookies' companion one-use URL fragments.
  return (error instanceof Error ? error.message : String(error))
    .split("\n")[0]!
    .replaceAll(/[#?][^\s"']+/g, "[redacted]");
}

export async function run(
  name: string,
  scenarios: ReadonlyArray<MultiScenario>,
  widths: readonly number[],
  out: string,
) {
  const audit = await hostAudit();
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
  let errors = 0;
  try {
    for (const scenario of scenarios)
      for (const width of widths) {
        await runPose(
          browser,
          name,
          scenario,
          width,
          width === 390 ? 844 : 900,
          NodePath.join(out, scenario.id, String(width)),
          audit,
        ).then(
          () => process.stdout.write(`PASS ${scenario.id}/${width}\n`),
          (error: unknown) => {
            errors++;
            process.stderr.write(`${concise(error)}\n`);
          },
        );
      }
  } finally {
    await browser.close();
  }
  return errors;
}
