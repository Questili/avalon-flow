// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- real simulator/browser proof on an owned host.
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { requireFreeDisk } from "../capture/host-audit.ts";
import { usingHost } from "../capture/host.ts";
import { runWeb, signInWeb } from "../capture/web.ts";
import { listScenarios } from "../core/scenarios.ts";
import type { ScenarioPreparation, SimScenario, WebProof } from "../types.ts";

const cases = NodeURL.fileURLToPath(new URL("../scenarios/_data/", import.meta.url));

function negative(scenario: SimScenario): { scenario: SimScenario; expected: string } {
  if (scenario.id === "data.chat-pagination") {
    return {
      expected: "Press ledger entry 0001",
      scenario: {
        ...scenario,
        setup: async (sim) => {
          const setup = await scenario.setup?.(sim);
          await sim.removeRule("data-chat-before-1001");
          return setup;
        },
      },
    };
  }
  const proof = scenario.webProof;
  if (!proof || !["data.task-midnight", "data.scheduled-dst"].includes(scenario.id))
    throw new Error("No negative control for this scenario");
  return {
    expected:
      scenario.id === "data.task-midnight"
        ? "Actual host task late mismatch"
        : "Browser did not pass through the DST gap",
    scenario: {
      ...scenario,
      webProof: {
        ...proof,
        steps: (proof.steps ?? []).filter(
          (step) => !("target" in step) || step.target !== "browser:fast-forward",
        ),
      },
    },
  };
}

export async function proveTime(name: string, args: ReadonlyArray<string>) {
  const [id, out, widthFlag, mode] = args;
  if (
    !id?.startsWith("data.") ||
    !out ||
    !["390", "1440"].includes(widthFlag ?? "1440") ||
    (mode !== undefined && !["--negative", "--with-negative"].includes(mode))
  )
    throw new Error(
      "Usage: kin-sim --instance htime prove-time data.<scenario> <out> [390|1440] [--negative|--with-negative]",
    );
  const module = (await listScenarios(cases)).find(({ scenario }) => scenario.id === id);
  if (!module) throw new Error(`Unknown scenario ${id}`);
  const width = Number(widthFlag ?? "1440");
  const baseline = module.scenario;
  const control = mode === undefined ? undefined : negative(baseline);
  const scenario = mode === "--negative" ? control!.scenario : baseline;
  await requireFreeDisk(10);
  const evidence = await usingHost(
    name,
    async (host) => {
      const signedIn = await signInWeb(host, scenario);
      const build = host.brand?.variant ?? "unknown";
      let preparation: ScenarioPreparation | void;
      const run = async (one: SimScenario, suffix: string, before: boolean) => {
        const dir = NodePath.resolve(out, `${id}${suffix}`, String(width));
        const original = one.webProof;
        const proof: WebProof = {
          ...original,
          ...(before
            ? {
                preparePage: async (page) => {
                  await original?.preparePage?.(page);
                  await page.screenshot({
                    path: NodePath.join(dir, "before.png"),
                    animations: "disabled",
                  });
                },
              }
            : {}),
        };
        const result = await runWeb(
          host,
          signedIn,
          {
            ...one,
            webProof: proof,
            ...(one.setup
              ? {
                  setup: async (sim) => {
                    preparation = await one.setup!(sim);
                    return preparation;
                  },
                }
              : {}),
          },
          NodePath.dirname(module.path),
          { theme: "light", width, height: width === 390 ? 844 : 900 },
          dir,
        );
        return { ...result, build, ...(host.brand ? { brand: host.brand } : {}) };
      };
      const positive = mode !== "--negative";
      const result = await run(scenario, positive ? "" : "-negative", positive && !!scenario.at);
      if (mode !== "--with-negative") return result;
      const counterexample = baseline.at
        ? { ...control!.scenario, setup: async () => preparation }
        : control!.scenario;
      try {
        await run(counterexample, "-negative", false);
      } catch (cause) {
        if (String(cause).includes(control!.expected)) {
          console.log(`Negative control failed as expected: ${control!.expected}`);
          return result;
        }
        throw cause;
      }
      throw new Error(`Negative control unexpectedly passed: ${id}`);
    },
    { time: scenario },
  );
  console.log(JSON.stringify({ scenario: id, width, evidence }));
}

if (import.meta.main) await proveTime("htime", process.argv.slice(2));
