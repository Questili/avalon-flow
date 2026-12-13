// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- operator's fixture CLI.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { instanceOf } from "../../kin-verify/instance.ts";
import { down, up } from "../core/instance.ts";
import { offline } from "./fixture.ts";
import { benchmark, prompts, stressPrompts, type Prompt } from "./prompts.ts";
import { hostedModel } from "./provider.ts";
import { collect, recordGenerations, spending } from "./ledger.ts";
import { recordTape, assertRecordingInstance } from "./record.ts";
import { verifyReplay, verifyWireTwice } from "./replay.ts";
import { plan } from "./plan.ts";

function selected(input: string | undefined): ReadonlyArray<Prompt> {
  if (input === undefined) return prompts;
  const ids = input.split(",");
  if (new Set(ids).size !== ids.length) throw new Error("Do not repeat prompt IDs");
  return ids.map((id) => {
    const prompt = [...prompts, ...stressPrompts].find((one) => one.id === id);
    if (prompt === undefined) throw new Error(`Unknown prompt: ${id}`);
    return prompt;
  });
}

const usage = `node scripts/kin-sim/agent-tapes/cli.ts …
  list
  benchmark --spend <out>
  collect --spend <out> [prompt-id,…]
  spend <out>
  record <instance> <out> [prompt-id,…]
  web-batch <instance> <tape-dir> <art-dir> [prompt-id,…]
  verify-wire <instance> <tape-dir>
  verify <instance> <tape.ndjson> [art-dir] [width]
  offline-proof <new-instance> <scratch-dir> <art-dir> [prompt-id,…]`;

export async function runAgentTapes(args: ReadonlyArray<string>) {
  const spend = args.includes("--spend");
  const positional = args.filter((arg) => arg !== "--spend");
  const [command, a, b, c, d] = positional;
  if (command === "list") {
    for (const prompt of [...prompts, ...stressPrompts])
      console.log(`${prompt.id}\t${prompt.shape}\t${prompt.expect}`);
    return;
  }
  if ((command === "benchmark" || command === "collect") && a !== undefined) {
    if (!spend) {
      throw new Error(
        `Paid model recording refused: pass --spend to authorize calls to ${hostedModel}.`,
      );
    }
    const out = NodePath.resolve(a);
    await collect(
      out,
      command === "benchmark" ? benchmark : selected(b),
      (prompt, generation) => {
        const { chunks, ...metrics } = generation;
        console.log(
          JSON.stringify({
            id: prompt.id,
            agent: prompt.agent,
            expected: prompt.expect,
            ...metrics,
            textCharacters: chunks.reduce((sum, chunk) => sum + chunk.text.length, 0),
            rejected: plan(generation).rejected,
          }),
        );
      },
      { spend: true },
    );
    console.log(JSON.stringify(spending(out)));
    return;
  }
  if (command === "spend" && a !== undefined) {
    console.log(JSON.stringify(spending(NodePath.resolve(a))));
    return;
  }
  if (command === "record" && a !== undefined && b !== undefined) {
    const instance = instanceOf(a);
    const out = NodePath.resolve(b);
    await assertRecordingInstance(instance);
    for (const prompt of selected(c)) {
      const destination = NodePath.join(out, `${prompt.id}.ndjson`);
      if (NodeFS.existsSync(destination)) continue;
      await recordTape(instance, prompt, hostedModel, recordGenerations(out, prompt), destination);
      console.log(destination);
    }
    return;
  }
  if (command === "web-batch" && a !== undefined && b !== undefined && c !== undefined) {
    const { webBatch } = await import("./web-batch.ts");
    await webBatch(instanceOf(a), NodePath.resolve(b), NodePath.resolve(c), d);
    return;
  }
  if (command === "verify-wire" && a !== undefined && b !== undefined) {
    const out = NodePath.resolve(b);
    const tapes = NodeFS.readdirSync(out).filter(
      (path) => path.endsWith(".ndjson") && path !== "generations.ndjson",
    );
    if (tapes.length === 0) throw new Error("No agent tapes found");
    for (const path of tapes) await verifyWireTwice(instanceOf(a), NodePath.join(out, path));
    console.log(`${tapes.length} tapes matched both wire replays`);
    return;
  }
  if (command === "verify" && a !== undefined && b !== undefined) {
    await verifyReplay(instanceOf(a), NodePath.resolve(b), {
      ...(c === undefined ? {} : { out: NodePath.resolve(c) }),
      ...(d === undefined ? {} : { width: Number(d) }),
    });
    console.log("Browser replay matched at 1× and 0.1×");
    return;
  }
  if (command === "offline-proof" && a !== undefined && b !== undefined && c !== undefined) {
    const instance = instanceOf(a);
    if (NodeFS.existsSync(instance.home))
      throw new Error("Offline proof requires a never-used instance name");
    const fixtures = Object.entries(offline);
    const requested = d?.split(",") ?? fixtures.map(([id]) => id);
    const selected = requested.map((id) => {
      const entry = fixtures.find(([key]) => key === id);
      if (entry === undefined) throw new Error(`Unknown offline fixture: ${id}`);
      return entry;
    });
    process.env.KIN_VERIFY_HEADLESS = "1";
    delete process.env.T3CODE_ENVIRONMENT_LABEL;
    NodeFS.mkdirSync(NodePath.resolve(b), { recursive: true });
    try {
      up(instance, "lifecycle");
      for (const [id, generation] of selected) {
        const prompt = [...prompts, ...stressPrompts].find((one) => one.id === id)!;
        const path = NodePath.join(NodePath.resolve(b), `${id}.ndjson`);
        await recordTape(instance, prompt, null, [generation], path);
        await verifyReplay(instance, path, {
          out: NodePath.resolve(c),
          width: id === "arabic-review" || id === "launch-choice" ? 390 : 1280,
        });
        console.log(`Offline fixture verified: ${id}`);
      }
    } finally {
      down(instance);
    }
    return;
  }
  console.log(usage);
  process.exitCode = 1;
}

if (import.meta.main)
  try {
    await runAgentTapes(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Agent tapes failed");
    process.exitCode = 1;
  }
