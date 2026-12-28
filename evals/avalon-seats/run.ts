#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- the standalone eval CLI writes local files and spawns the runner.
/**
 * Compiles the seat scenarios' live parts and hands them to the MCP tool-use runner for the model:
 * `node avalon-seats/run.ts [--dry] [--model <id>] [--case <ids>] [--area <area>] [--samples <n>] [--out <dir>]`
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import { avalonSeatOf } from "../mcp-tool-use/avalon-seat.ts";
import type { McpToolUseCase } from "../mcp-tool-use/run.ts";
import { compileScenarios, toNdjson } from "./compile.ts";
import type { SeatScenario } from "./scenario.ts";
import { BASE_SCENARIOS } from "./scenarios/index.ts";

const REPO_ROOT = NodePath.join(import.meta.dirname, "../..");
const RUNNERS = NodePath.join(REPO_ROOT, "evals/mcp-tool-use");
const DEFAULT_MODEL = "claude-sonnet-5-6";

/** The runner that plays Avalon Flow's seats on this model, and its flags. */
export const routeFor = (model: string) => {
  if (model.startsWith("claude-")) return { runner: "run.ts", args: [] };
  if (model.startsWith("gpt-")) return { runner: "run.ts", args: ["--harness", "app-server"] };
  if (model.startsWith("gemini-"))
    return {
      runner: "avalon-gemini.ts",
      args: [],
      note: "Gemini on Claude's seat: the model gets the tools and prompt a Claude agent gets, not Antigravity's own.",
    };
  throw new Error(`No runner for ${model}: use a claude-*, gpt-* or gemini-* model.`);
};

/** The cases the model's runner plays, by the rules it picks its own cases with, and the rest. */
export const playable = (model: string, cases: ReadonlyArray<McpToolUseCase>) => {
  const args: ReadonlyArray<string> = routeFor(model).args;
  const appServer = args.includes("app-server");
  const harness = appServer ? "codex" : "claude";
  const played = cases.filter(
    (one) =>
      (one.setup.harness === undefined || one.setup.harness === harness) &&
      (!appServer || one.setup.world?.avalonLead === true || avalonSeatOf(one) !== undefined),
  );
  const skipped = cases.filter((one) => !played.includes(one)).map(({ id }) => id);
  if (played.length === 0)
    throw new Error(`${model} plays none of the selected scenarios: ${skipped.join(", ")}.`);
  return { played, skipped };
};

export const selectScenarios = (
  scenarios: ReadonlyArray<SeatScenario>,
  only: { readonly ids?: ReadonlyArray<string>; readonly area?: string },
) => {
  const live = scenarios.filter((one) => one.live !== undefined);
  const missing = (only.ids ?? []).filter((id) => !live.some((one) => one.id === id));
  if (missing.length > 0) throw new Error(`No live scenario ${missing.join(", ")}.`);
  const selected = live.filter(
    (one) =>
      (only.ids === undefined || only.ids.includes(one.id)) &&
      (only.area === undefined || one.area === only.area || one.live?.area === only.area),
  );
  if (selected.length === 0) throw new Error(`No live scenario in area ${only.area}.`);
  return selected;
};

const main = () => {
  const { values } = NodeUtil.parseArgs({
    // pnpm passes a `--` between a script and its flags on.
    args: process.argv.slice(2).filter((arg) => arg !== "--"),
    options: {
      dry: { type: "boolean", default: false },
      model: { type: "string", default: DEFAULT_MODEL },
      out: { type: "string" },
      case: { type: "string", multiple: true },
      area: { type: "string" },
      samples: { type: "string" },
    },
  });
  const route = routeFor(values.model);
  // Every scenario compiles, whichever run: a broken one must not hide behind a filter.
  compileScenarios(BASE_SCENARIOS);
  const selected = selectScenarios(BASE_SCENARIOS, {
    ...(values.case === undefined
      ? {}
      : { ids: values.case.flatMap((ids) => ids.split(",")).map((id) => id.trim()) }),
    ...(values.area === undefined ? {} : { area: values.area }),
  });
  const { cases, files } = compileScenarios(selected);
  const { played, skipped } = playable(values.model, cases);
  for (const { path, text } of files) {
    const file = NodePath.join(REPO_ROOT, path);
    NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
    NodeFS.writeFileSync(file, text);
  }

  const out = values.out === undefined ? undefined : NodePath.resolve(values.out);
  const dir =
    out === undefined
      ? NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-seats-"))
      : NodePath.join(out, "cases");
  try {
    NodeFS.mkdirSync(dir, { recursive: true });
    const compiled = NodePath.join(dir, "avalon-seats.ndjson");
    NodeFS.writeFileSync(compiled, toNdjson(played));
    console.log(
      `Seat scenarios: ${played.length} live of ${BASE_SCENARIOS.length} (${values.dry ? "dry run, no model called" : `live on ${values.model}`}).`,
    );
    if (skipped.length > 0)
      console.log(
        `Not played on ${values.model}, whose runner lacks their seat or hooks: ${skipped.join(", ")}.`,
      );
    if (route.note !== undefined) console.log(route.note);
    const run = NodeChildProcess.spawnSync(
      process.execPath,
      [
        NodePath.join(RUNNERS, route.runner),
        "--no-step-limit",
        "--cases",
        compiled,
        "--model",
        values.model,
        ...route.args,
        ...(values.samples === undefined ? [] : ["--samples", values.samples]),
        ...(out === undefined ? [] : ["--out", out]),
        ...(values.dry ? ["--estimate"] : []),
      ],
      { stdio: "inherit" },
    );
    return run.status ?? 1;
  } finally {
    if (out === undefined) NodeFS.rmSync(dir, { recursive: true, force: true });
  }
};

if (import.meta.main) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
