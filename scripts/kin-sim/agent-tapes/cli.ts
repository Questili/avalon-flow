// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - operator's fixture CLI.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { instanceOf } from "../../kin-verify/instance.ts";
import { down, up } from "../core/instance.ts";
import { offline } from "./fixture.ts";
import { benchmark, instructions, prompts, type Prompt } from "./prompts.ts";
import {
  freeModel,
  freeModels,
  generate,
  ProviderFailure,
  type FreeModel,
  type Generation,
} from "./provider.ts";
import { recordTape, assertRecordingInstance } from "./record.ts";
import { verifyReplay } from "./replay.ts";

async function cachedGeneration(out: string, model: FreeModel, prompt: Prompt) {
  const directory = NodePath.join(out, "generations");
  NodeFS.mkdirSync(directory, { recursive: true });
  const key = `${prompt.id}-${prompt.agent}-${model.slice("opencode/".length)}`;
  const path = NodePath.join(directory, key + ".json");
  const input = { text: prompt.text, instructions: instructions(prompt.agent) };
  let saved: { input: unknown; generation: Generation } | undefined;
  try {
    saved = JSON.parse(NodeFS.readFileSync(path, "utf8")) as typeof saved;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (saved !== undefined) {
    if (JSON.stringify(saved.input) !== JSON.stringify(input))
      throw new Error("Prompt changed since this generation; choose a fresh output directory");
    return saved.generation;
  }
  const generation = await generate(model, prompt);
  NodeFS.writeFileSync(path, JSON.stringify({ input, generation }, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  return generation;
}

const usage = `node scripts/kin-sim/agent-tapes/cli.ts …
  list
  benchmark <out>
  record <instance> <free-model> <out> [prompt-id,…]
  verify <instance> <tape.ndjson> [art-dir] [width]
  offline-proof <new-instance> <scratch-dir> <art-dir> [prompt-id,…]`;

export async function runAgentTapes(args: ReadonlyArray<string>) {
  const [command, a, b, c, d] = args;
  if (command === "list") {
    for (const prompt of prompts) console.log(`${prompt.id}\t${prompt.shape}\t${prompt.expect}`);
    return;
  }
  if (command === "benchmark" && a !== undefined) {
    const limited = new Set<FreeModel>();
    for (const prompt of benchmark)
      for (const model of freeModels) {
        if (limited.has(model)) {
          console.log(
            JSON.stringify({ model, prompt: prompt.id, failure: "not-run-after-rate-limit" }),
          );
          continue;
        }
        try {
          const generation = await cachedGeneration(NodePath.resolve(a), model, prompt);
          console.log(
            JSON.stringify({ model, prompt: prompt.id, expected: prompt.expect, ...generation }),
          );
        } catch (error) {
          if (!(error instanceof ProviderFailure) || error.kind === "payment") throw error;
          if (error.kind === "rate-limit") limited.add(model);
          console.log(
            JSON.stringify({ model, prompt: prompt.id, failure: error.kind, status: error.status }),
          );
        }
      }
    return;
  }
  if (command === "record" && a !== undefined && b !== undefined && c !== undefined) {
    const model = freeModel(b);
    const instance = instanceOf(a);
    const out = NodePath.resolve(c);
    const ids = d?.split(",") ?? prompts.map((prompt) => prompt.id);
    if (new Set(ids).size !== ids.length) throw new Error("Do not repeat prompt IDs");
    const selected = ids.map((id) => {
      const prompt = prompts.find((one) => one.id === id);
      if (prompt === undefined) throw new Error(`Unknown prompt: ${id}`);
      return prompt;
    });
    await assertRecordingInstance(instance);
    for (const prompt of selected) {
      const id = prompt.id;
      const destination = NodePath.join(out, `${id}.ndjson`);
      if (NodeFS.existsSync(destination)) throw new Error(`Tape already exists: ${destination}`);
      const roles =
        prompt.mode === "group" || prompt.mode === "overlap"
          ? (["chief", "finance"] as const)
          : [prompt.agent];
      const generations: Array<Generation> = [];
      for (const agent of roles)
        generations.push(await cachedGeneration(out, model, { ...prompt, agent }));
      await recordTape(instance, prompt, model, generations, destination);
      console.log(destination);
    }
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
        const prompt = prompts.find((one) => one.id === id)!;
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
