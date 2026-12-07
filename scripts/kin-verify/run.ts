// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalDate:off globalTimers:off - a dev CLI running scenario scripts.
/**
 * `kin-verify verify <scenario>…`: one yes or no for a change. Starts (or reuses) the seeded
 * instance, records every person's wire traffic, runs each scenario script, and keeps the evidence
 * (logs, wire summary, mail and pushes sent during the run) in one folder.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { summarizeWire } from "./evidence.ts";
import { gitHead, type Instance, readState, ROOT, stopTree, writeState } from "./instance.ts";
import { mailSentJson, pushSentJson } from "./observe.ts";
import { VerifyError } from "./rpc.ts";

export const SCENARIO_DIR = NodePath.join(ROOT, ".agents", "skills", "verify-kin", "scripts");

function scenarioPath(name: string): string {
  const candidates = [
    name,
    NodePath.join(SCENARIO_DIR, name),
    NodePath.join(SCENARIO_DIR, `${name}.sh`),
  ];
  const found = candidates.find((one) => NodeFS.existsSync(one) && NodeFS.statSync(one).isFile());
  if (found === undefined)
    throw new VerifyError(
      `no scenario "${name}"; give a path or a name in ${NodePath.relative(ROOT, SCENARIO_DIR)}`,
    );
  return NodePath.resolve(found);
}

const stamp = (date: Date) =>
  date.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);

interface Outcome {
  readonly name: string;
  readonly pass: boolean;
  readonly seconds: number;
  readonly line: string;
  readonly known: ReadonlyArray<string>;
}

async function runScenario(
  file: string,
  evidence: string,
  env: NodeJS.ProcessEnv,
): Promise<Outcome> {
  const name = NodePath.basename(file, ".sh");
  const own = NodePath.join(evidence, name);
  NodeFS.mkdirSync(own, { recursive: true });
  const started = Date.now();
  const child = NodeChildProcess.spawn("bash", [file], {
    cwd: ROOT,
    env: { ...env, KV_SCENARIO_EVIDENCE: own },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (out += chunk.toString()));
  const status = await new Promise<number>((resolve) =>
    child.on("close", (code) => resolve(code ?? 1)),
  );
  NodeFS.writeFileSync(NodePath.join(evidence, `${name}.log`), out);
  const lines = out.split("\n").filter(Boolean);
  const verdict =
    lines.findLast((line) => /^(ok|FAIL) /.test(line)) ?? lines.at(-1) ?? "(no output)";
  return {
    name,
    pass: status === 0,
    seconds: (Date.now() - started) / 1000,
    line: verdict.replace(/^(ok|FAIL)\s+[^:]+:\s*/, ""),
    known: lines.filter((line) => line.startsWith("known ")),
  };
}

export async function verify(
  instance: Instance,
  names: ReadonlyArray<string>,
  options: {
    readonly up: () => Promise<void>;
    readonly down: () => Promise<void>;
    readonly stopAfter: boolean;
  },
) {
  if (names.length === 0)
    throw new VerifyError(
      `verify needs scenarios: names in ${NodePath.relative(ROOT, SCENARIO_DIR)} or paths to .sh files`,
    );
  const files = names.map(scenarioPath);
  const started = Date.now();
  await options.up();
  // Beside the instance, not in it: `up --fresh` and `down --wipe` delete the instance's folder.
  const evidence = NodePath.join(instance.home, "..", "evidence", instance.name, stamp(new Date()));
  NodeFS.mkdirSync(evidence, { recursive: true });
  // Every page of the run loads under the recorder, so its first frames are in the log too.
  const state = readState(instance)!;
  for (const pid of Object.values(state.chrome ?? {})) await stopTree(pid);
  writeState(instance, { ...readState(instance)!, chrome: {} });
  const mailBefore = mailSentJson(instance).length;
  const pushBefore = pushSentJson(instance).length;
  const env = { ...process.env, KIN_VERIFY_INSTANCE: instance.name, KV_EVIDENCE: evidence };
  const recorder = NodeChildProcess.spawn(
    process.execPath,
    [NodePath.join(import.meta.dirname, "recorder.ts"), instance.name],
    {
      cwd: ROOT,
      env,
      stdio: ["ignore", NodeFS.openSync(NodePath.join(evidence, "recorder.log"), "a"), "inherit"],
    },
  );
  const outcomes: Array<Outcome> = [];
  try {
    for (const file of files) {
      const outcome = await runScenario(file, evidence, env);
      outcomes.push(outcome);
      console.log(
        `${outcome.pass ? "PASS" : "FAIL"} ${outcome.name} ${outcome.seconds.toFixed(1)}s: ${outcome.line}`,
      );
      for (const known of outcome.known) console.log(`     ${known}`);
    }
  } finally {
    recorder.kill("SIGTERM");
    await new Promise((resolve) => recorder.once("close", resolve));
  }
  NodeFS.writeFileSync(
    NodePath.join(evidence, "wire-summary.md"),
    summarizeWire(NodePath.join(evidence, "wire.jsonl")),
  );
  const write = (file: string, value: unknown) =>
    NodeFS.writeFileSync(NodePath.join(evidence, file), `${JSON.stringify(value, null, 2)}\n`);
  write("mail-sent.json", mailSentJson(instance).slice(mailBefore));
  write("push-sent.json", pushSentJson(instance).slice(pushBefore));
  const passed = outcomes.filter((one) => one.pass).length;
  const seconds = (Date.now() - started) / 1000;
  write("result.json", { commit: gitHead(), seconds, passed, outcomes });
  if (options.stopAfter) await options.down();
  console.log(
    `verify: ${passed === outcomes.length ? "PASS" : "FAIL"} ${passed}/${outcomes.length} in ${seconds.toFixed(0)}s · evidence ${NodePath.relative(ROOT, evidence)}`,
  );
  if (passed !== outcomes.length) process.exitCode = 1;
}
