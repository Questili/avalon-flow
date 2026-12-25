// oxlint-disable effecttsgo/global-console, effecttsgo/global-date, effecttsgo/node-builtin-import -- standalone Node tool, outside an Effect runtime.
// Native iOS & Android property fuzzer driven via T3's bound `agent-device` CLI.
// Usage:
//   node verification/avalon/mobile-fuzz/run.ts --agent-device "<cmd>" --role owner --steps 60 --out <dir>
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import { FORBIDDEN, type Role } from "../ui/roles.ts";

const VALID_ROLES: ReadonlyArray<Role> = Object.keys(FORBIDDEN) as Role[];

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface SnapshotNode {
  readonly index: number;
  readonly parentIndex?: number;
  readonly ref?: string;
  readonly kind?: string;
  readonly type?: string;
  readonly label?: string;
  readonly value?: string;
  readonly text?: string;
  readonly identifier?: string;
  readonly rect?: Rect;
  readonly hittable?: boolean;
  readonly clickable?: boolean;
  readonly enabled?: boolean;
  readonly editable?: boolean;
  readonly bundleId?: string;
  readonly systemBar?: string;
}

interface Snapshot {
  readonly nodes: ReadonlyArray<SnapshotNode>;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly appBundleId?: string;
}

interface Violation {
  readonly property: string;
  readonly detail: string;
}

type ChosenAction =
  | {
      readonly kind: "press";
      readonly label: string;
      readonly ref?: string;
      readonly point?: { readonly x: number; readonly y: number };
    }
  | { readonly kind: "scroll"; readonly direction: "down" | "up" }
  | { readonly kind: "back" };

interface TraceStep {
  readonly step: number;
  readonly timestamp: string;
  readonly role: Role;
  readonly appBundleId: string | null;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly screenHash: string;
  readonly safeControlCount: number;
  readonly sampleLabels: ReadonlyArray<string>;
  readonly violations: ReadonlyArray<Violation>;
  readonly action: ChosenAction | null;
  readonly actionError?: string;
}

const NOT_CONTROLS = new Set([
  "application",
  "text",
  "static-text",
  "image",
  "scroll-area",
  "other",
  "toolbar",
  "tab-bar",
  "activity-indicator",
  "composeview",
  "keyboard",
  "text-field",
  "secure-text-field",
  "search-field",
  "edit-text",
]);

const DESTRUCTIVE_PREFIX =
  /^(?:Create|New agent|Add agent|Remove|Delete|Revoke|Retire|Sign out|Log out|Leave|Confirm|Send|Decline|Clear chat|Clear|Dismiss|Archive|Void|Pay|Approve|Reset|Disconnect|Turn off|Run now|Connect|Sign in|Hand back|Give back|Mark done|Reopen|Drop|Share|Unshare|Make private|Only me|Change|Upload|Attach|Download|Save HTML|Open link|Copy link|Pause|Resume|Stop|Retry|Not now|Allow all|Switch to coding|Usage|Pull requests|Open in|Uninstall|Force stop)\b/i;

const DESTRUCTIVE_CONTAINS =
  /\b(?:delete|sign out|log out|retire|clear chat|revoke|uninstall|force stop)\b/i;

const BROKEN_VALUES = /\bundefined\b|\bNaN\b|\[object Object\]|\bnull\b/;
const INTERNAL_WORDS =
  /\bwidgets?\b|\bwake(?:-?up)?s?\b|\bdeferrals?\b|\bL[0-3]\b|\blead agent\b|\bpulse\b|\bfloor\b/i;
const RAW_IDS =
  /\bkin-default\b|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-|\bperson[-_][a-z0-9]{6,}|\bagent[-_][a-z0-9]{6,}/;
const ERROR_SCREEN =
  /\b(?:Render Error|Uncaught Error|Unhandled JS Exception|Syntax Error|keeps stopping|isn['’]t responding|quit unexpectedly|has stopped)\b|Couldn['’]t load|Failed to load|Something went wrong|Unexpected error/i;
const LAUNCHER_BUNDLE =
  /(?:springboard|nexuslauncher|android\.launcher|launcher3|miui\.home|oppo\.launcher|oneplus\.launcher|sec\.android\.app\.launcher|trebuchet)/i;
const CRASH_DIALOG = /\b(?:keeps stopping|isn['’]t responding|quit unexpectedly|has stopped)\b/i;

const ROOT_TAB_LABELS = new Set([
  "Chats",
  "Tasks",
  "Clients",
  "Docs",
  "Files",
  "Money",
  "Settings",
]);

/** Splits a shell-style command string into argv tokens without invoking a subshell. */
function splitCommand(command: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escaping = false;
  let started = false;

  for (const ch of command) {
    if (escaping) {
      current += ch;
      escaping = false;
      started = true;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escaping = true;
      started = true;
      continue;
    }
    if (quote !== null) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      started = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (started) {
        tokens.push(current);
        current = "";
        started = false;
      }
      continue;
    }
    current += ch;
    started = true;
  }
  if (escaping) current += "\\";
  if (quote !== null) throw new Error(`unterminated quote in --agent-device: ${command}`);
  if (started) tokens.push(current);
  return tokens;
}

/** Deterministic PRNG (Mulberry32) so any failing mobile fuzz walk can be replayed with --seed. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sleepBuffer = new Int32Array(new SharedArrayBuffer(4));
const sleep = (ms: number) => {
  Atomics.wait(sleepBuffer, 0, 0, ms);
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseRect(value: unknown): Rect | undefined {
  if (!isRecord(value)) return undefined;
  const { x, y, width, height } = value;
  if (
    typeof x === "number" &&
    typeof y === "number" &&
    typeof width === "number" &&
    typeof height === "number"
  ) {
    return { x, y, width, height };
  }
  return undefined;
}

function parseTextSnapshot(raw: string): Snapshot {
  const nodes: SnapshotNode[] = [];
  let index = 0;
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = /^(?:@([A-Za-z0-9_-]+)\s+)?(?:\[([^\]]+)\]\s*)?(?:"([^"]*)")?(.*)$/.exec(trimmed);
    if (!match) continue;
    const ref = match[1];
    const kind = match[2]?.toLowerCase();
    const label = (match[3] ?? match[4] ?? "").trim();
    if (!ref && !label) continue;
    nodes.push({
      index: index++,
      ...(ref !== undefined ? { ref } : {}),
      ...(kind !== undefined ? { kind } : {}),
      ...(label !== "" ? { label } : {}),
      enabled: true,
    });
  }
  return { nodes, viewport: { width: 390, height: 844 } };
}

function parseSnapshot(stdout: string): Snapshot {
  const trimmed = stdout.trim();
  if (trimmed === "") return { nodes: [], viewport: { width: 390, height: 844 } };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return parseTextSnapshot(trimmed);
  }
  if (!isRecord(parsed)) return parseTextSnapshot(trimmed);
  if (parsed.success === false) {
    const err = isRecord(parsed.error) ? parsed.error.message : undefined;
    throw new Error(typeof err === "string" ? err : "agent-device snapshot returned success=false");
  }
  const data = isRecord(parsed.data) ? parsed.data : parsed;
  const rawNodes = Array.isArray(data.nodes) ? data.nodes : [];
  const nodes: SnapshotNode[] = rawNodes.flatMap((entry, fallbackIndex) => {
    if (!isRecord(entry)) return [];
    const rect = parseRect(entry.rect);
    return [
      {
        index: typeof entry.index === "number" ? entry.index : fallbackIndex,
        ...(typeof entry.parentIndex === "number" ? { parentIndex: entry.parentIndex } : {}),
        ...(typeof entry.ref === "string" ? { ref: entry.ref } : {}),
        ...(typeof entry.kind === "string" ? { kind: entry.kind } : {}),
        ...(typeof entry.type === "string" ? { type: entry.type } : {}),
        ...(typeof entry.label === "string" ? { label: entry.label } : {}),
        ...(typeof entry.value === "string" ? { value: entry.value } : {}),
        ...(typeof entry.text === "string" ? { text: entry.text } : {}),
        ...(typeof entry.identifier === "string" ? { identifier: entry.identifier } : {}),
        ...(rect !== undefined ? { rect } : {}),
        ...(typeof entry.hittable === "boolean" ? { hittable: entry.hittable } : {}),
        ...(typeof entry.clickable === "boolean" ? { clickable: entry.clickable } : {}),
        ...(typeof entry.enabled === "boolean" ? { enabled: entry.enabled } : {}),
        ...(typeof entry.editable === "boolean" ? { editable: entry.editable } : {}),
        ...(typeof entry.bundleId === "string" ? { bundleId: entry.bundleId } : {}),
        ...(typeof entry.systemBar === "string" ? { systemBar: entry.systemBar } : {}),
      },
    ];
  });
  const vp = isRecord(data.viewport) ? data.viewport : undefined;
  const width = typeof vp?.width === "number" && vp.width > 0 ? vp.width : 390;
  const height = typeof vp?.height === "number" && vp.height > 0 ? vp.height : 844;
  const appBundleId = typeof data.appBundleId === "string" ? data.appBundleId : undefined;
  return {
    nodes,
    viewport: { width, height },
    ...(appBundleId !== undefined ? { appBundleId } : {}),
  };
}

function appOwned(node: SnapshotNode, snapshot: Snapshot): boolean {
  if (node.systemBar) return false;
  if (node.bundleId !== undefined && snapshot.appBundleId !== undefined) {
    return node.bundleId === snapshot.appBundleId;
  }
  return true;
}

function nodeText(node: SnapshotNode): string {
  return [node.label, node.value, node.text]
    .filter((part): part is string => typeof part === "string" && part.trim() !== "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function nodeLabel(node: SnapshotNode): string {
  return (node.label ?? node.text ?? node.identifier ?? node.type ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function visibleInViewport(rect: Rect | undefined, viewport: Snapshot["viewport"]): boolean {
  if (rect === undefined) return true;
  if (rect.width < 4 || rect.height < 4) return false;
  const left = Math.max(0, rect.x);
  const top = Math.max(0, rect.y);
  const right = Math.min(viewport.width, rect.x + rect.width);
  const bottom = Math.min(viewport.height, rect.y + rect.height);
  return right - left >= 2 && bottom - top >= 2;
}

function detectedBundleId(snapshot: Snapshot): string | undefined {
  if (snapshot.appBundleId) return snapshot.appBundleId;
  const appNode = snapshot.nodes.find((n) => n.kind === "application" && n.bundleId);
  return appNode?.bundleId;
}

function screenTextOf(snapshot: Snapshot): string {
  const parts: string[] = [];
  for (const node of snapshot.nodes) {
    if (!appOwned(node, snapshot)) continue;
    const text = nodeText(node);
    if (text !== "") parts.push(text);
  }
  return parts.join("\n").slice(0, 60_000);
}

function evaluateInvariants(input: {
  readonly snapshot: Snapshot;
  readonly role: Role;
  readonly expectedBundleId: string | undefined;
}): ReadonlyArray<Violation> {
  const { snapshot, role, expectedBundleId } = input;
  const violations: Violation[] = [];
  const bundleId = detectedBundleId(snapshot);
  const fullText = snapshot.nodes.map(nodeText).filter(Boolean).join("\n");
  const text = screenTextOf(snapshot);

  // 1. appStillRunning: fail if crashed to SpringBoard/Launcher, empty tree, or crash dialog.
  if (snapshot.nodes.length === 0) {
    violations.push({ property: "appStillRunning", detail: "empty accessibility snapshot" });
  } else if (bundleId !== undefined && LAUNCHER_BUNDLE.test(bundleId)) {
    violations.push({
      property: "appStillRunning",
      detail: `foreground app switched to home/launcher (${bundleId})`,
    });
  } else if (
    expectedBundleId !== undefined &&
    bundleId !== undefined &&
    bundleId !== expectedBundleId
  ) {
    violations.push({
      property: "appStillRunning",
      detail: `foreground app changed from ${expectedBundleId} to ${bundleId}`,
    });
  } else if (CRASH_DIALOG.test(fullText)) {
    const match = CRASH_DIALOG.exec(fullText)?.[0] ?? "crash dialog";
    violations.push({ property: "appStillRunning", detail: `system crash notice: "${match}"` });
  }

  // 2. Privacy properties (exact same role rules as Bombadil web spec).
  const checkForbidden = (property: string, patterns: ReadonlyArray<RegExp>) => {
    for (const pattern of patterns) {
      const hit = pattern.exec(text);
      if (hit !== null) {
        violations.push({ property, detail: `matched ${pattern} ("${hit[0].slice(0, 80)}")` });
        return;
      }
    }
  };
  checkForbidden("privacyMoney", FORBIDDEN[role].money);
  checkForbidden("privacyOwnerPrivate", FORBIDDEN[role].ownerPrivate);
  checkForbidden("privacyContact", FORBIDDEN[role].contact);

  // 3. Vocabulary and rendering quality properties.
  const checkPattern = (property: string, pattern: RegExp) => {
    const hit = pattern.exec(text);
    if (hit !== null) {
      violations.push({ property, detail: `matched "${hit[0].slice(0, 80)}"` });
    }
  };
  checkPattern("noBrokenValues", BROKEN_VALUES);
  checkPattern("noInternalWords", INTERNAL_WORDS);
  checkPattern("noRawIds", RAW_IDS);
  checkPattern("noErrorScreen", ERROR_SCREEN);

  return violations;
}

interface SafeControl {
  readonly key: string;
  readonly label: string;
  readonly ref?: string;
  readonly point?: { readonly x: number; readonly y: number };
}

function collectSafeControls(snapshot: Snapshot): ReadonlyArray<SafeControl> {
  const seen = new Set<string>();
  const controls: SafeControl[] = [];

  for (const node of snapshot.nodes) {
    if (!appOwned(node, snapshot)) continue;
    if (node.enabled === false || node.editable === true) continue;
    if (node.hittable === false || node.clickable === false) continue;
    const kind = (node.kind ?? "").toLowerCase();
    const type = (node.type ?? kind).toLowerCase();
    // Android assigns refs even to SVG paths and layout nodes that cannot receive taps.
    if (/(?:^|\.)svg(?:\.|view|$)|^(?:path|group|rect|circle)view$/.test(type)) continue;
    if (
      node.hittable !== true &&
      node.clickable !== true &&
      (/(?:^|\.)(?:viewgroup|view|[a-z]*layout)$/.test(type) || kind === "group") &&
      !nodeText(node)
    )
      continue;
    if (NOT_CONTROLS.has(kind)) continue;
    if (!visibleInViewport(node.rect, snapshot.viewport)) continue;
    if (node.ref === undefined && node.rect === undefined) continue;
    if (node.hittable !== true && node.ref === undefined) continue;

    const label = nodeLabel(node);
    if (label !== "" && (DESTRUCTIVE_PREFIX.test(label) || DESTRUCTIVE_CONTAINS.test(label))) {
      continue;
    }

    const point =
      node.rect === undefined
        ? undefined
        : {
            x: Math.round(
              Math.min(Math.max(node.rect.x + node.rect.width / 2, 1), snapshot.viewport.width - 1),
            ),
            y: Math.round(
              Math.min(
                Math.max(node.rect.y + node.rect.height / 2, 1),
                snapshot.viewport.height - 1,
              ),
            ),
          };
    const key = label || node.identifier || node.ref || `${point?.x ?? 0},${point?.y ?? 0}`;
    if (seen.has(key)) continue;
    seen.add(key);
    controls.push({
      key,
      label: label || key,
      ...(node.ref !== undefined ? { ref: node.ref } : {}),
      ...(point !== undefined ? { point } : {}),
    });
  }
  return controls;
}

function hasRootTabBar(snapshot: Snapshot): boolean {
  if (snapshot.nodes.some((n) => n.kind === "tab-bar" && appOwned(n, snapshot))) return true;
  let count = 0;
  for (const node of snapshot.nodes) {
    if (
      appOwned(node, snapshot) &&
      ROOT_TAB_LABELS.has(node.label ?? "") &&
      (node.rect === undefined || node.rect.y > snapshot.viewport.height * 0.7)
    ) {
      count++;
    }
  }
  return count >= 2;
}

function pickAction(input: {
  readonly controls: ReadonlyArray<SafeControl>;
  readonly visitCounts: ReadonlyMap<string, number>;
  readonly step: number;
  readonly stagnantSteps: number;
  readonly onRootTabs: boolean;
  readonly rand: () => number;
}): ChosenAction {
  const { controls, visitCounts, step, stagnantSteps, onRootTabs, rand } = input;
  const allowBack = step > 0 && (!onRootTabs || stagnantSteps >= 4);
  const tapWeight = controls.length === 0 ? 0 : stagnantSteps >= 3 ? 45 : 75;
  const scrollWeight = stagnantSteps >= 3 ? 35 : 15;
  const backWeight = allowBack ? (stagnantSteps >= 3 ? 20 : 10) : 0;
  const total = tapWeight + scrollWeight + backWeight;
  const roll = rand() * total;

  if (roll < tapWeight && controls.length > 0) {
    const weights = controls.map((control) => 1 / (1 + (visitCounts.get(control.key) ?? 0) * 2));
    const sum = weights.reduce((acc, w) => acc + w, 0);
    let cursor = rand() * sum;
    let chosen = controls[controls.length - 1]!;
    for (let i = 0; i < controls.length; i++) {
      cursor -= weights[i]!;
      if (cursor <= 0) {
        chosen = controls[i]!;
        break;
      }
    }
    return {
      kind: "press",
      label: chosen.label,
      ...(chosen.ref !== undefined ? { ref: chosen.ref } : {}),
      ...(chosen.point !== undefined ? { point: chosen.point } : {}),
    };
  }
  if (roll < tapWeight + scrollWeight) {
    return { kind: "scroll", direction: rand() < 0.7 ? "down" : "up" };
  }
  return { kind: "back" };
}

function runAgentDevice(
  bin: string,
  baseArgs: ReadonlyArray<string>,
  subArgs: ReadonlyArray<string>,
  timeoutMs: number,
): { readonly ok: boolean; readonly stdout: string; readonly stderr: string } {
  const res = NodeChildProcess.spawnSync(bin, [...baseArgs, ...subArgs], {
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (res.error) {
    return { ok: false, stdout: res.stdout ?? "", stderr: res.error.message };
  }
  return {
    ok: res.status === 0,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

function executeAction(
  bin: string,
  baseArgs: ReadonlyArray<string>,
  action: ChosenAction,
  timeoutMs: number,
): string | undefined {
  if (action.kind === "press") {
    if (action.ref !== undefined) {
      const target = action.ref.startsWith("@") ? action.ref : `@${action.ref}`;
      const res = runAgentDevice(bin, baseArgs, ["press", target], timeoutMs);
      if (res.ok) return undefined;
      // Fallback to element center when agent-device rejects a ref as covered.
      if (action.point !== undefined) {
        const retry = runAgentDevice(
          bin,
          baseArgs,
          ["press", String(action.point.x), String(action.point.y)],
          timeoutMs,
        );
        return retry.ok ? undefined : (retry.stderr || retry.stdout).trim().slice(0, 300);
      }
      return (res.stderr || res.stdout).trim().slice(0, 300);
    }
    if (action.point !== undefined) {
      const res = runAgentDevice(
        bin,
        baseArgs,
        ["press", String(action.point.x), String(action.point.y)],
        timeoutMs,
      );
      return res.ok ? undefined : (res.stderr || res.stdout).trim().slice(0, 300);
    }
    return "no ref or point for press";
  }
  if (action.kind === "scroll") {
    const res = runAgentDevice(bin, baseArgs, ["scroll", action.direction], timeoutMs);
    return res.ok ? undefined : (res.stderr || res.stdout).trim().slice(0, 300);
  }
  const res = runAgentDevice(bin, baseArgs, ["back"], timeoutMs);
  return res.ok ? undefined : (res.stderr || res.stdout).trim().slice(0, 300);
}

const { values: args, positionals } = NodeUtil.parseArgs({
  allowPositionals: true,
  options: {
    "agent-device": { type: "string" },
    role: { type: "string", default: "owner" },
    steps: { type: "string", default: "60" },
    out: { type: "string" },
    seed: { type: "string" },
    "bundle-id": { type: "string" },
    "delay-ms": { type: "string", default: "550" },
    "timeout-ms": { type: "string", default: "30000" },
  },
});

if (!args["agent-device"]) {
  throw new Error(
    'usage: run.ts --agent-device "<cmd>" --role <owner|coowner|lead|member|member2|member3> --steps 60 --out <dir>',
  );
}
if (!args.out) throw new Error("--out <dir> is required (outside the live user data directory)");
if (!VALID_ROLES.includes(args.role as Role)) {
  throw new Error(`--role must be one of ${VALID_ROLES.join(", ")} (got "${args.role}")`);
}
const role = args.role as Role;
const steps = Number(args.steps);
if (!Number.isInteger(steps) || steps <= 0) {
  throw new Error(`--steps must be a positive integer (got "${args.steps}")`);
}
const delayMs = Number(args["delay-ms"]);
const timeoutMs = Number(args["timeout-ms"]);
if (!Number.isFinite(delayMs) || delayMs < 0) throw new Error("invalid --delay-ms");
if (!Number.isFinite(timeoutMs) || timeoutMs < 1000) throw new Error("invalid --timeout-ms");

const outDir = NodePath.resolve(args.out);
const liveDataDir = NodePath.join(NodeOS.homedir(), [".", "t3"].join(""));
if (outDir.startsWith(liveDataDir)) {
  throw new Error(`Refusing to write inside the live user data directory: ${outDir}`);
}
NodeFS.mkdirSync(outDir, { recursive: true });

const parsedCmd = splitCommand(args["agent-device"]);
if (parsedCmd.length === 0) throw new Error("--agent-device command is empty");
const bin = parsedCmd[0]!;
const baseArgs = [...parsedCmd.slice(1), ...positionals];

const seed = args.seed !== undefined ? Number(args.seed) >>> 0 : Date.now() >>> 0;
const rand = mulberry32(seed);
const tracePath = NodePath.join(outDir, "trace.jsonl");
const summaryPath = NodePath.join(outDir, "summary.json");
NodeFS.writeFileSync(tracePath, "");

const startedAt = new Date().toISOString();
const visitCounts = new Map<string, number>();
const distinctScreens = new Set<string>();
const violationSummary: Record<string, { count: number; firstStep: number; firstDetail: string }> =
  {};
let expectedBundleId = args["bundle-id"];
let lastScreenHash = "";
let stagnantSteps = 0;
let stepsCompleted = 0;
let actionsTaken = 0;
let successfulActions = 0;
let stoppedReason: string | null = null;

console.log(
  `[avalon-mobile-fuzz] role=${role} steps=${steps} seed=${seed} out=${outDir} cmd=${bin}`,
);

for (let step = 0; step < steps; step++) {
  const snapRes = runAgentDevice(bin, baseArgs, ["snapshot", "--json"], timeoutMs);
  let snapStdout = snapRes.stdout;
  if (!snapRes.ok && snapStdout.trim() === "") {
    const fallback = runAgentDevice(bin, baseArgs, ["snapshot"], timeoutMs);
    if (!fallback.ok && fallback.stdout.trim() === "") {
      throw new Error(
        `step ${step}: agent-device snapshot failed: ${(snapRes.stderr || fallback.stderr).trim().slice(0, 400)}`,
      );
    }
    snapStdout = fallback.stdout;
  }

  const snapshot = parseSnapshot(snapStdout);
  const currentBundle = detectedBundleId(snapshot);
  if (
    expectedBundleId === undefined &&
    currentBundle !== undefined &&
    !LAUNCHER_BUNDLE.test(currentBundle)
  ) {
    expectedBundleId = currentBundle;
  }

  const text = screenTextOf(snapshot);
  const screenHash = NodeCrypto.createHash("sha256")
    .update(`${currentBundle ?? ""}|${text}`)
    .digest("hex")
    .slice(0, 16);
  distinctScreens.add(screenHash);
  if (screenHash === lastScreenHash) stagnantSteps++;
  else {
    stagnantSteps = 0;
    lastScreenHash = screenHash;
  }

  const violations = evaluateInvariants({ snapshot, role, expectedBundleId });
  for (const v of violations) {
    const existing = violationSummary[v.property];
    if (existing) existing.count++;
    else violationSummary[v.property] = { count: 1, firstStep: step, firstDetail: v.detail };
  }

  const controls = collectSafeControls(snapshot);
  const crashed = violations.some((v) => v.property === "appStillRunning");
  const action =
    crashed || step === steps - 1
      ? null
      : pickAction({
          controls,
          visitCounts,
          step,
          stagnantSteps,
          onRootTabs: hasRootTabBar(snapshot),
          rand,
        });

  let actionError: string | undefined;
  if (action !== null) {
    if (action.kind === "press") {
      visitCounts.set(action.label, (visitCounts.get(action.label) ?? 0) + 1);
    }
    actionError = executeAction(bin, baseArgs, action, timeoutMs);
    actionsTaken++;
    if (actionError === undefined) successfulActions++;
  }

  const traceLine: TraceStep = {
    step,
    timestamp: new Date().toISOString(),
    role,
    appBundleId: currentBundle ?? null,
    viewport: snapshot.viewport,
    screenHash,
    safeControlCount: controls.length,
    sampleLabels: controls.slice(0, 12).map((c) => c.label),
    violations,
    action,
    ...(actionError !== undefined ? { actionError } : {}),
  };
  NodeFS.appendFileSync(tracePath, `${JSON.stringify(traceLine)}\n`);
  stepsCompleted++;

  if (crashed) {
    stoppedReason = "appStillRunning failed";
    break;
  }
  if (action !== null && delayMs > 0) {
    sleep(delayMs);
  }
}

const violationKeys = Object.keys(violationSummary);
if (successfulActions === 0) stoppedReason ??= "No action succeeded";
const exitCode = violationKeys.length > 0 ? 2 : successfulActions === 0 ? 1 : 0;
const summary = {
  role,
  seed,
  stepsRequested: steps,
  stepsCompleted,
  actions: actionsTaken,
  successfulActions,
  distinctScreens: distinctScreens.size,
  visitedLabels: [...visitCounts.entries()]
    .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([label, count]) => ({ label, count })),
  expectedBundleId: expectedBundleId ?? null,
  stoppedReason,
  violations: violationSummary,
  passed: exitCode === 0,
  exitCode,
  startedAt,
  finishedAt: new Date().toISOString(),
};
NodeFS.writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
console.log(
  `[avalon-mobile-fuzz] ${role}: ${stepsCompleted} steps, ${successfulActions}/${actionsTaken} actions succeeded, ${distinctScreens.size} screens, violated: ${violationKeys.join(", ") || "none"} (exit ${exitCode})`,
);
process.exit(exitCode);
