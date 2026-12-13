// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- durable one-at-a-time fixture recording budget.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  fixturePrompt,
  generationLimit,
  hostedModel,
  openRecorder,
  type Generation,
} from "./provider.ts";
import type { Prompt } from "./prompts.ts";

const roles = (prompt: Prompt) =>
  prompt.mode === "group" || prompt.mode === "overlap"
    ? (["chief", "finance"] as const)
    : [prompt.agent];
export const individual = (prompts: ReadonlyArray<Prompt>) =>
  prompts.flatMap((prompt) => roles(prompt).map((agent) => ({ ...prompt, agent })));
const key = (prompt: Prompt) => `${prompt.id}-${prompt.agent}`;
const file = (out: string, prompt: Prompt) =>
  NodePath.join(out, "generations", `${key(prompt)}.json`);
const ledgerPath = (out: string) => NodePath.join(out, "generations.ndjson");
const defaultDailyDir = () => NodePath.join(NodeOS.homedir(), ".kin-sim", "daily-spend");
const utcDay = () => new Date().toISOString().slice(0, 10);
const dailyLedgerPath = (dailyDir: string, day: string) => NodePath.join(dailyDir, `${day}.ndjson`);

function readText(path: string): string | undefined {
  try {
    return NodeFS.readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}
export function cachedGeneration(out: string, prompt: Prompt) {
  const contents = readText(file(out, prompt));
  if (contents === undefined) return undefined;
  const saved = JSON.parse(contents) as { model: string; input: string; generation: Generation };
  if (saved.model !== hostedModel || saved.input !== fixturePrompt(prompt))
    throw new Error(`Hosted recording input changed: ${key(prompt)}`);
  return saved.generation;
}
export function recordGenerations(out: string, prompt: Prompt) {
  return individual([prompt]).map((one) => {
    const saved = cachedGeneration(out, one);
    if (saved === undefined) throw new Error(`Collect ${key(one)} before recording`);
    return saved;
  });
}
type Attempt = {
  readonly key: string;
  readonly event: "start" | "finished" | "failed";
  readonly costUsd?: number | null;
};
const attemptsAt = (path: string) =>
  (readText(path) ?? "")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Attempt);
const attempts = (out: string) => attemptsAt(ledgerPath(out));
export function spending(out: string) {
  const rows = attempts(out);
  const used = rows.filter(({ event }) => event === "start").length;
  const finished = rows.filter(({ event }) => event === "finished");
  return {
    used,
    completed: finished.length,
    budget: generationLimit,
    knownCostUsd: finished.reduce((sum, item) => sum + (item.costUsd ?? 0), 0),
    unknownCostCount: used - finished.filter((item) => item.costUsd != null).length,
  };
}

export function budgetAvailable(
  priorStarts: ReadonlyArray<string>,
  key: string,
  dailyStarts: ReadonlyArray<string> = priorStarts,
) {
  if (dailyStarts.length >= generationLimit || priorStarts.length >= generationLimit)
    throw new Error(`The ${generationLimit}-generation daily budget is exhausted`);
  if (priorStarts.filter((one) => one === key).length >= 2)
    throw new Error(`The one-retry limit is exhausted for ${key}`);
}

export async function collect(
  out: string,
  prompts: ReadonlyArray<Prompt>,
  onResult: (prompt: Prompt, generation: Generation) => void,
  options: {
    readonly spend?: boolean;
    readonly dailyDir?: string;
    readonly day?: string;
  } = {},
) {
  if (options.spend !== true) {
    throw new Error(
      `Paid model recording refused: pass --spend to authorize calls to ${hostedModel}.`,
    );
  }
  const dailyDir = options.dailyDir ?? defaultDailyDir();
  const day = options.day ?? utcDay();
  const dailyPath = dailyLedgerPath(dailyDir, day);
  NodeFS.mkdirSync(NodePath.join(out, "generations"), { recursive: true, mode: 0o700 });
  NodeFS.mkdirSync(dailyDir, { recursive: true, mode: 0o700 });
  const lock = NodePath.join(out, "generation.lock");
  const fd = NodeFS.openSync(lock, "wx", 0o600);
  const append = (attempt: Attempt) => {
    const line = JSON.stringify(attempt) + "\n";
    NodeFS.appendFileSync(ledgerPath(out), line, { mode: 0o600 });
    if (attempt.event === "start") NodeFS.appendFileSync(dailyPath, line, { mode: 0o600 });
  };

  let provider: Awaited<ReturnType<typeof openRecorder>> | undefined;
  try {
    for (const prompt of individual(prompts)) {
      const saved = cachedGeneration(out, prompt);
      if (saved !== undefined) {
        onResult(prompt, saved);
        continue;
      }
      const name = key(prompt);
      budgetAvailable(
        attempts(out)
          .filter((item) => item.event === "start")
          .map((item) => item.key),
        name,
        attemptsAt(dailyPath)
          .filter((item) => item.event === "start")
          .map((item) => item.key),
      );
      provider ??= await openRecorder();
      append({ event: "start", key: name });
      let generation: Generation;
      try {
        generation = await provider.run(prompt);
      } catch (error) {
        append({ event: "failed", key: name });
        throw error;
      }
      append({ event: "finished", key: name, costUsd: generation.costUsd ?? null });
      NodeFS.writeFileSync(
        file(out, prompt),
        JSON.stringify({
          model: hostedModel,
          input: fixturePrompt(prompt),
          generation,
        }) + "\n",
        { flag: "wx", mode: 0o600 },
      );
      onResult(prompt, generation);
    }
  } finally {
    try {
      await provider?.close();
    } finally {
      NodeFS.closeSync(fd);
      NodeFS.unlinkSync(lock);
    }
  }
}
