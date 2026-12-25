// oxlint-disable effecttsgo/global-console, effecttsgo/node-builtin-import -- standalone Node tool, outside an Effect runtime.
// Reads each role's Bombadil trace and writes summary.json: actions, distinct screens, violations.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

export const bombadilAvailable = (binary: string, env: NodeJS.ProcessEnv = process.env) =>
  NodeChildProcess.spawnSync(
    "sh",
    ["-c", 'bin=$(command -v "$0") && test -f "$bin" && test -x "$bin"', binary],
    { env },
  ).status === 0;

export interface TraceViolation {
  readonly name?: string;
  readonly property?: string;
}

export interface TraceLine {
  readonly action: unknown;
  readonly state: { readonly url: string };
  readonly snapshots?: ReadonlyArray<{ readonly name: string; readonly value: unknown }>;
  readonly violations?: ReadonlyArray<TraceViolation>;
}

export interface RoleTraceSummary {
  readonly states: number;
  readonly actions: number;
  readonly screens: number;
  readonly urls: number;
  readonly screenList: string[];
  readonly violations: Record<string, { count: number; first: number }>;
}

const isFile = (path: string) => {
  try {
    return NodeFS.statSync(path).isFile();
  } catch {
    return false;
  }
};

/** Bombadil 0.8+ writes a single file at `<role>/trace`; older builds wrote `<role>/trace/trace.jsonl`. */
export const tracePathOf = (roleDir: string): string | undefined => {
  const nested = NodePath.join(roleDir, "trace", "trace.jsonl");
  if (isFile(nested)) return nested;
  const single = NodePath.join(roleDir, "trace");
  if (isFile(single)) return single;
  return undefined;
};

const peekPrefix = (path: string): { readonly size: number; readonly prefix: Buffer } => {
  const size = NodeFS.statSync(path).size;
  if (size === 0) return { size: 0, prefix: Buffer.alloc(0) };
  const fd = NodeFS.openSync(path, "r");
  try {
    const prefix = Buffer.alloc(Math.min(size, 4096));
    const read = NodeFS.readSync(fd, prefix, 0, prefix.length, 0);
    return { size, prefix: prefix.subarray(0, read) };
  } finally {
    NodeFS.closeSync(fd);
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** True when a single-file trace is Bombadil's binary format rather than plain or empty JSONL text. */
export const isBinaryTrace = (tracePath: string): boolean => {
  if (tracePath.endsWith(".jsonl")) return false;
  const { size, prefix } = peekPrefix(tracePath);
  if (size === 0) return false;
  const trimmed = prefix.toString("utf8").trimStart();
  if (trimmed.length === 0) return false;
  return !trimmed.startsWith("{");
};

const validateTraceLine = (parsed: unknown, index: number): TraceLine => {
  if (!isRecord(parsed)) throw new Error(`trace line ${index + 1} is not a JSON object`);
  const entry: unknown = "metadata" in parsed ? parsed.metadata : parsed;
  if (!isRecord(entry)) throw new Error(`trace line ${index + 1} metadata is not an object`);
  if (!isRecord(entry.state) || typeof entry.state.url !== "string" || entry.state.url.length === 0)
    throw new Error(`trace line ${index + 1} has no state.url`);
  if (!URL.canParse(entry.state.url))
    throw new Error(`trace line ${index + 1} has invalid state.url`);
  if (!("action" in entry)) throw new Error(`trace line ${index + 1} has no action field`);
  const { action } = entry;
  if (action !== null && !(typeof action === "string" && action.length > 0) && !isRecord(action))
    throw new Error(`trace line ${index + 1} has invalid action`);
  if (!("violations" in entry) || !Array.isArray(entry.violations))
    throw new Error(`trace line ${index + 1} has no violations array`);
  for (const violation of entry.violations) {
    if (!isRecord(violation))
      throw new Error(`trace line ${index + 1} has non-object violation entry`);
    const hasName = typeof violation.name === "string" && violation.name.length > 0;
    const hasProperty = typeof violation.property === "string" && violation.property.length > 0;
    if (!hasName && !hasProperty)
      throw new Error(`trace line ${index + 1} has violation without name or property`);
  }
  return entry as unknown as TraceLine;
};

export const parseTraceJsonl = (text: string): TraceLine[] => {
  const rawLines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return rawLines.flatMap((raw, index) => {
    const entry: unknown = JSON.parse(raw);
    // Bombadil can end with an interrupted action, without a resulting screen.
    if (
      index === rawLines.length - 1 &&
      isRecord(entry) &&
      "action" in entry &&
      !("state" in entry || "metadata" in entry || "violations" in entry) &&
      isRecord(entry.error) &&
      entry.error.kind === "time_limit"
    )
      return [];
    return [validateTraceLine(entry, index)];
  });
};

export const readTraceLines = (
  roleDir: string,
  bombadil = process.env.BOMBADIL ?? "bombadil",
): TraceLine[] => {
  const tracePath = tracePathOf(roleDir);
  if (tracePath === undefined) throw new Error("no trace file");
  if (NodeFS.statSync(tracePath).size === 0) throw new Error("empty trace");
  let text: string;
  if (isBinaryTrace(tracePath)) {
    const decoded = NodeChildProcess.spawnSync(bombadil, ["trace", tracePath, "--json"], {
      encoding: "utf8",
      maxBuffer: 512 * 1024 * 1024,
    });
    if (decoded.error !== undefined || decoded.status !== 0) {
      const detail =
        decoded.error?.message ?? (decoded.stderr?.trim() || `exit ${decoded.status ?? 1}`);
      throw new Error(`could not decode trace with ${bombadil}: ${detail}`);
    }
    text = decoded.stdout;
  } else {
    text = NodeFS.readFileSync(tracePath, "utf8");
  }
  const lines = parseTraceJsonl(text);
  if (lines.length === 0) throw new Error("empty trace");
  return lines;
};

const screenOf = (url: string) => {
  const u = new URL(url);
  const keys = [...u.searchParams.keys()].sort().join("+");
  return u.pathname.replace(/^\/avalon\/[^/]+\/[^/]+/, "") + (keys ? `?${keys}` : "");
};

export const summarizeRoleTrace = (roleDir: string, bombadil?: string): RoleTraceSummary => {
  const lines = readTraceLines(roleDir, bombadil);
  const screens = new Set<string>();
  const exact = new Set<string>();
  const violations = new Map<string, { count: number; first: number }>();
  lines.forEach((line, i) => {
    screens.add(screenOf(line.state.url));
    exact.add(line.state.url.replace(/^https?:\/\/[^/]+\/avalon\/[^/]+\/[^/]+/, ""));
    for (const v of line.violations ?? []) {
      const name = v.name ?? v.property ?? JSON.stringify(v).slice(0, 80);
      const seen = violations.get(name);
      if (seen) seen.count++;
      else violations.set(name, { count: 1, first: i });
    }
  });
  const actions = lines.filter((l) => l.action !== null && l.action !== "Wait").length;
  if (actions === 0) throw new Error("no actions recorded");
  return {
    states: lines.length,
    actions,
    screens: screens.size,
    urls: exact.size,
    screenList: [...screens].sort(),
    violations: Object.fromEntries(violations),
  };
};

const expectedRolesOf = (out: string, explicit?: ReadonlyArray<string>): string[] => {
  if (explicit !== undefined && explicit.length > 0) return [...explicit];
  const runPath = NodePath.join(out, "run.json");
  if (isFile(runPath)) {
    try {
      const parsed = JSON.parse(NodeFS.readFileSync(runPath, "utf8")) as {
        summary?: Record<string, unknown>;
      };
      const names = Object.keys(parsed.summary ?? {});
      if (names.length > 0) return names;
    } catch {}
  }
  return NodeFS.readdirSync(out, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .toSorted();
};

export const summarizeUiFuzz = (
  out: string,
  options: {
    readonly roles?: ReadonlyArray<string>;
    readonly bombadil?: string;
    readonly quiet?: boolean;
  } = {},
): {
  readonly summary: Record<string, RoleTraceSummary>;
  readonly problems: Record<string, string>;
} => {
  const roles = expectedRolesOf(out, options.roles);
  const summary: Record<string, RoleTraceSummary> = {};
  const problems: Record<string, string> = {};
  if (roles.length === 0) problems["-"] = "no role traces found";
  for (const role of roles) {
    try {
      const one = summarizeRoleTrace(NodePath.join(out, role), options.bombadil);
      summary[role] = one;
      if (!options.quiet)
        console.log(
          `[avalon-ui] ${role}: ${one.actions} actions, ${one.screens} screens (${one.urls} addresses), violated: ${Object.keys(one.violations).join(", ") || "none"}`,
        );
    } catch (error) {
      const message = (error as Error).message;
      problems[role] = message;
      if (!options.quiet) console.error(`[avalon-ui] ${role}: ${message}`);
    }
  }
  NodeFS.writeFileSync(NodePath.join(out, "summary.json"), JSON.stringify(summary, null, 2));
  return { summary, problems };
};

if (import.meta.main) {
  const { values, positionals } = NodeUtil.parseArgs({
    allowPositionals: true,
    options: {
      roles: { type: "string" },
      bombadil: { type: "string" },
    },
  });
  const out = NodePath.resolve(positionals[0] ?? ".");
  const roles = values.roles?.split(",").filter(Boolean);
  const { problems } = summarizeUiFuzz(out, {
    ...(roles !== undefined ? { roles } : {}),
    ...(values.bombadil !== undefined ? { bombadil: values.bombadil } : {}),
  });
  if (Object.keys(problems).length > 0) process.exit(1);
}
