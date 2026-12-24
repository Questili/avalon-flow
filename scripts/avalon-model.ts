// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-fetch, effecttsgo/global-date -- a plain CLI around the TLC model checker.
// Checks one of Avalon's TLA+ models in verification/avalon/<name>/ with TLC and tells the result in
// the owner's words, through the model's view.ts.
//
//   node scripts/avalon-model.ts <name>                      check every rule; exit 1 if one breaks
//   node scripts/avalon-model.ts <name> --rules <list>       check only listed rules ("invariants" or rule names)
//   node scripts/avalon-model.ts <name> --chart <file.md>    also draw the statechart to <file.md>
//   node scripts/avalon-model.ts <name> --broken <variant>   check a deliberately broken variant
//   node scripts/avalon-model.ts <name> --variants           every broken variant must break its rule
//   node scripts/avalon-model.ts <name> --concurrency <n>    limit parallel TLC workers (default: CPUs)
//   node scripts/avalon-model.ts <name> --bound <bound>      check with a larger bound the view names
//   node scripts/avalon-model.ts <name> --if-java            skip, and pass, when no Java is installed
//
// TLC is the pinned tla2tools.jar, fetched once into ~/.cache/avalon-model (or $AVALON_MODEL_CACHE) and
// checked against its sha256. It needs Java 11 or newer on PATH, or mise to run Temurin 21.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

export const TLC_VERSION = "1.7.4";
const TLC_URL = `https://github.com/tlaplus/tlaplus/releases/download/v${TLC_VERSION}/tla2tools.jar`;
export const TLC_SHA256 = "936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88";
const MISE_JAVA = "java@temurin-21";

const ROOT = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");

/**
 * Files each TLC TLA+ model covers (matching its README's Covers).
 * Wave 9 Space and client/UI TLA-ts specs live in `verification/avalon/ts/*.tla.ts` (`scripts/avalon-tla-ts.ts`).
 */
export const MODEL_COVERS: Readonly<Record<string, ReadonlyArray<string>>> = {
  send: [
    "apps/server/src/avalon/connections/ConnectionsService.ts",
    "apps/server/src/avalon/connections/Sending.ts",
    "apps/server/src/avalon/files/mailFiles.ts",
    "apps/server/src/avalon/work/cardAnswers.ts",
    "apps/server/src/avalon/layer.ts",
  ],
  reply: [
    "apps/server/src/avalon/reply/AvalonReplyBridge.ts",
    "apps/server/src/avalon/reply/replyLane.ts",
    "apps/server/src/avalon/reply/turnVoice.ts",
    "apps/server/src/avalon/reply/classify.ts",
    "apps/server/src/avalon/reply/promises.ts",
    "apps/server/src/avalon/lead/WakeupRunner.ts",
    "apps/server/src/avalon/lead/AvalonEventQueue.ts",
    "apps/server/src/avalon/lead/AvalonStop.ts",
    "apps/server/src/avalon/lead/typedRetry.ts",
    "apps/server/src/avalon/lead/LevelGate.ts",
    "apps/server/src/avalon/lead/ChatSharing.ts",
    "apps/server/src/avalon/lead/Audience.ts",
    "apps/server/src/avalon/lead/sessionCarry.ts",
    "apps/server/src/avalon/lead/sessionAudience.ts",
    "apps/server/src/avalon/lead/Handoff.ts",
    "apps/server/src/avalon/floor/AvalonFloor.ts",
    "apps/server/src/avalon/chat/AvalonGroups.ts",
    "apps/server/src/avalon/people/AvalonPeople.ts",
    "apps/server/src/avalon/pulse/nudge.ts",
  ],
  checkin: [
    "apps/server/src/scheduledTasks/Schedule.ts",
    "apps/server/src/scheduledTasks/ScheduledTaskService.ts",
    "apps/server/src/avalon/pulse/checkIn.ts",
    "apps/server/src/avalon/pulse/checkIns.ts",
    "apps/server/src/avalon/pulse/checkInSeeds.ts",
    "apps/server/src/avalon/pulse/checkInCatchUp.ts",
    "apps/server/src/avalon/persistence/migrations/K314_CheckInNativeEdit.ts",
    "apps/server/src/avalon/pulse/AvalonPulse.ts",
    "apps/server/src/avalon/triggers/scheduledTasks.ts",
    "apps/server/src/avalon/triggers/AvalonTriggerSink.ts",
    "apps/server/src/avalon/triggers/avalonSchedules.ts",
    "apps/server/src/avalon/lead/AvalonEventQueue.ts",
    "apps/server/src/avalon/pulse/told.ts",
    "apps/server/src/avalon/triggers/quietHold.ts",
    "apps/server/src/avalon/triggers/quietHours.ts",
    "apps/server/src/avalon/triggers/heldDelivery.ts",
    "apps/server/src/avalon/push/AvalonPushSender.ts",
    "apps/server/src/avalon/lead/LevelGate.ts",
    "apps/server/src/avalon/lead/Handoff.ts",
    "apps/server/src/avalon/pulse/nudge.ts",
    "apps/server/src/avalon/pulse/leftForCheckIn.ts",
    "apps/server/src/avalon/handler/kinds/checkIn.ts",
    "apps/server/src/avalon/handler/kinds/nativeTask.ts",
  ],
  turns: [
    "apps/server/src/avalon/lead/AvalonEventQueue.ts",
    "apps/server/src/avalon/lead/WakeupRunner.ts",
    "apps/server/src/avalon/persistence/migrations/K271_RunningChatKey.ts",
    "apps/server/src/avalon/persistence/migrations/K326_TurnsPerChat.ts",
  ],
  people: [
    "apps/server/src/avalon/people/AvalonPeople.ts",
    "apps/server/src/avalon/people/AvalonAccess.ts",
    "apps/server/src/avalon/people/personNamed.ts",
    "apps/server/src/avalon/work/teamView.ts",
    "apps/server/src/avalon/lead/Audience.ts",
    "apps/server/src/avalon/lead/ChatSharing.ts",
  ],
  // Frozen: superseded by `ask` (see verification/avalon/questions/README.md); retained here so
  // historical re-confirmation coverage and check-changed tests remain consistent.
  questions: [
    "apps/server/src/avalon/questions/openQuestions.ts",
    "apps/server/src/avalon/questions/askPerson.ts",
    "apps/server/src/avalon/questions/rules.ts",
    "apps/server/src/avalon/widgets/choiceCard.ts",
    "apps/server/src/avalon/work/cardAnswers.ts",
    "apps/server/src/avalon/lead/mcp/handlers.ts",
    "apps/server/src/avalon/triggers/deferralFlow.ts",
  ],
  "github-events": [
    "apps/server/src/avalon/github/GitHubWatch.ts",
    "apps/server/src/avalon/github/githubTriggers.ts",
    "apps/server/src/avalon/github/agentMark.ts",
    "apps/server/src/avalon/github/ghSign.ts",
  ],
  ask: [
    "apps/server/src/avalon/questions/AvalonAsks.ts",
    "apps/server/src/avalon/questions/openQuestions.ts",
    "apps/server/src/avalon/questions/dismissed.ts",
    "apps/server/src/avalon/questions/answerFromWords.ts",
    "apps/server/src/avalon/widgets/cardPlans.ts",
    "apps/server/src/avalon/widgets/actionCatalogue.ts",
    "apps/server/src/avalon/widgets/cardActions.ts",
    "apps/server/src/avalon/work/cardAnswers.ts",
    "apps/server/src/avalon/lead/cardTapDeliveries.ts",
    "apps/server/src/avalon/connections/ConnectionsService.ts",
  ],
  "space-version": [
    "apps/server/src/avalon/spaceEngine/build/build.ts",
    "apps/server/src/avalon/spaceEngine/build/standsOn.ts",
    "apps/server/src/avalon/spaceEngine/build/together.ts",
    "apps/server/src/avalon/spaceEngine/build/govern.ts",
    "apps/server/src/avalon/spaceEngine/build/drafts.ts",
    "apps/server/src/avalon/spaceEngine/build/joinedChecks.ts",
    "apps/server/src/avalon/spaceEngine/build/chatCard.ts",
    "apps/server/src/avalon/spaceEngine/checker/full.ts",
    "apps/server/src/avalon/spaceEngine/checker/passes.ts",
    "apps/server/src/avalon/spaceEngine/checker/keptPasses.ts",
    "apps/server/src/avalon/spaceEngine/adjust/service.ts",
    "apps/server/src/avalon/spaceEngine/adjust/migrate.ts",
    "apps/server/src/avalon/spaceEngine/asleep.ts",
    "apps/server/src/avalon/spaceEngine/many/putBack.ts",
    "apps/server/src/avalon/spaceEngine/store/SqlSpaceStore.ts",
    "apps/server/src/avalon/spaceEngine/store/fits.ts",
    "apps/server/src/avalon/spaceEngine/service/SpaceEngine.ts",
    "apps/server/src/avalon/spaceEngine/service/memoryStore.ts",
    "apps/server/src/avalon/spaceEngine/engine.ts",
    "packages/client-runtime/src/avalon/engine/act.ts",
  ],
};
/**
 * The models a change can break: its own folder or this runner. TLC reads only the spec, so a
 * change to covered code cannot fail a model; `modelsToReconfirm` names those instead.
 */
export const modelsFor = (files: ReadonlyArray<string>) =>
  Object.keys(MODEL_COVERS).filter((name) =>
    files.some(
      (file) =>
        file.startsWith(`verification/avalon/${name}/`) || file === "scripts/avalon-model.ts",
    ),
  );
/**
 * Models whose covered code changed while their own folder is untouched: a reminder to re-confirm
 * them against the change, which fails nothing.
 */
export const modelsToReconfirm = (files: ReadonlyArray<string>) =>
  Object.keys(MODEL_COVERS).filter(
    (name) =>
      files.some((file) => MODEL_COVERS[name]!.includes(file)) &&
      !files.some((file) => file.startsWith(`verification/avalon/${name}/`)),
  );
const MODELS = NodePath.join(ROOT, "verification", "avalon");
// reply explores 4.93M states; one of its two temporal properties alone takes 8 min on a Mac, so each gets a CI leg.
const SHARDED_CI_MODELS: ReadonlySet<string> = new Set(["reply"]);

export interface CiModelJob {
  readonly label: string;
  readonly model: string;
  readonly rules: string;
}

const configRules = (config: string) => ({
  invariants: [...config.matchAll(/^INVARIANTS?\s+(\w+)/gm)].map((m) => m[1] ?? ""),
  properties: [...config.matchAll(/^PROPERTY\s+(\w+)/gm)].map((m) => m[1] ?? ""),
});

export const resolveRules = (
  config: string,
  raw: string | undefined,
): { readonly invariants: ReadonlyArray<string>; readonly properties: ReadonlyArray<string> } => {
  const all = configRules(config);
  if (raw === undefined) return all;
  const tokens = raw
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (tokens.length === 0) throw new Error("--rules requires at least one rule name.");
  const invSet = new Set<string>();
  const propSet = new Set<string>();
  for (const token of tokens) {
    if (token === "invariants") {
      for (const inv of all.invariants) invSet.add(inv);
    } else if (all.invariants.includes(token)) {
      invSet.add(token);
    } else if (all.properties.includes(token)) {
      propSet.add(token);
    } else {
      throw new Error(
        `Unknown rule ${token}; known rules: invariants, ${[...all.invariants, ...all.properties].join(", ")}.`,
      );
    }
  }
  return {
    invariants: all.invariants.filter((inv) => invSet.has(inv)),
    properties: all.properties.filter((prop) => propSet.has(prop)),
  };
};

/** CI matrix entries for the models a diff can break, sharding large multi-property models. */
export const ciModelJobs = (files: ReadonlyArray<string>): Array<CiModelJob> => {
  const jobs: Array<CiModelJob> = [];
  for (const name of modelsFor(files)) {
    if (!SHARDED_CI_MODELS.has(name)) {
      jobs.push({ label: name, model: name, rules: "" });
      continue;
    }
    const dir = NodePath.join(MODELS, name);
    const cfg = NodeFS.readdirSync(dir).find((file) => file.endsWith(".cfg"));
    if (cfg === undefined) {
      jobs.push({ label: name, model: name, rules: "" });
      continue;
    }
    const { invariants, properties } = configRules(
      NodeFS.readFileSync(NodePath.join(dir, cfg), "utf8"),
    );
    if (properties.length === 0) {
      jobs.push({ label: name, model: name, rules: "" });
      continue;
    }
    if (invariants.length > 0)
      jobs.push({ label: `${name} (invariants)`, model: name, rules: "invariants" });
    for (const prop of properties)
      jobs.push({ label: `${name} (${prop})`, model: name, rules: prop });
  }
  return jobs;
};

export type Value = string | number | boolean | Value[] | { [key: string]: Value };
export type Vars = Record<string, Value>;

export interface View {
  readonly title: string;
  readonly guide: string;
  readonly rules: Readonly<Record<string, string>>;
  readonly variants: ReadonlyArray<{
    readonly name: string;
    readonly breaks: string;
    readonly what: string;
  }>;
  readonly state: (vars: Vars) => string;
  readonly step: (action: string, from: Vars, to: Vars) => string | null;
  /** Smaller constants for drawing a chart whose full graph is too large to draw. */
  readonly chartConstants?: Readonly<Record<string, string>>;
  /** Named larger bounds (constants to set), checked only when asked for with `--bound`. */
  readonly bounds?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Several smaller charts in place of one, each its own lens on the same graph. */
  readonly charts?: ReadonlyArray<Pick<View, "title" | "guide" | "state" | "step">>;
}

export const parseValue = (text: string): Value => {
  let at = 0;
  const space = () => {
    while (at < text.length && /\s/.test(text[at] ?? "")) at++;
  };
  const eat = (token: string) => {
    space();
    if (!text.startsWith(token, at)) throw new Error(`expected ${token} at ${at} in ${text}`);
    at += token.length;
  };
  const peek = (token: string) => {
    space();
    return text.startsWith(token, at);
  };
  const list = (close: string): Value[] => {
    const items: Value[] = [];
    if (peek(close)) {
      eat(close);
      return items;
    }
    for (;;) {
      items.push(value());
      if (peek(",")) eat(",");
      else break;
    }
    eat(close);
    return items;
  };
  const value = (): Value => {
    space();
    if (peek("<<")) {
      eat("<<");
      return list(">>");
    }
    if (peek("{")) {
      eat("{");
      return list("}");
    }
    if (peek("[")) {
      eat("[");
      const record: Record<string, Value> = {};
      if (peek("]")) {
        eat("]");
        return record;
      }
      for (;;) {
        space();
        const key = /^[A-Za-z_]\w*/.exec(text.slice(at))?.[0];
        if (key === undefined) throw new Error(`expected a field at ${at} in ${text}`);
        at += key.length;
        eat("|->");
        record[key] = value();
        if (peek(",")) eat(",");
        else break;
      }
      eat("]");
      return record;
    }
    if (peek("(")) {
      eat("(");
      const fn: Record<string, Value> = {};
      for (;;) {
        const key = value();
        eat(":>");
        fn[typeof key === "string" ? key : JSON.stringify(key)] = value();
        if (peek("@@")) eat("@@");
        else break;
      }
      eat(")");
      return fn;
    }
    if (text[at] === '"') {
      let out = "";
      at++;
      while (at < text.length && text[at] !== '"') {
        if (text[at] === "\\") at++;
        out += text[at] ?? "";
        at++;
      }
      at++;
      return out;
    }
    const word = /^-?\w+/.exec(text.slice(at))?.[0];
    if (word === undefined) throw new Error(`cannot read a value at ${at} in ${text}`);
    at += word.length;
    if (word === "TRUE") return true;
    if (word === "FALSE") return false;
    return /^-?\d+$/.test(word) ? Number(word) : word;
  };
  const result = value();
  space();
  if (at !== text.length) throw new Error(`unread text after ${at} in ${text}`);
  return result;
};

/** `/\ a = 1` lines (a state as TLC prints it) to variables. */
export const parseState = (text: string): Vars => {
  const vars: Vars = {};
  const body = text.trim().replace(/^\/\\ /, "");
  for (const part of body.split(/\n\/\\ /)) {
    const match = /^(\w+) = ([\s\S]*)$/.exec(part.trim());
    if (match?.[1] === undefined || match[2] === undefined)
      throw new Error(`cannot read the state line ${part}`);
    vars[match[1]] = parseValue(match[2]);
  }
  return vars;
};

export interface TraceStep {
  readonly action: string;
  readonly vars: Vars;
}
export type Verdict =
  | { readonly _tag: "pass"; readonly distinct: number; readonly generated: number }
  | {
      readonly _tag: "invariant" | "property" | "deadlock";
      readonly rule: string | null;
      readonly trace: ReadonlyArray<TraceStep>;
      /** Where a lasso loops back to, or "stutter" when the run stops there for good. */
      readonly loop: number | "stutter" | null;
      readonly distinct: number;
      readonly generated: number;
    }
  | { readonly _tag: "error"; readonly message: string };

export const readVerdict = (output: string): Verdict => {
  const counts = /(\d+) states generated, (\d+) distinct states found/.exec(output);
  const generated = Number(counts?.[1] ?? 0);
  const distinct = Number(counts?.[2] ?? 0);
  if (/Model checking completed\. No error has been found\./.test(output))
    return { _tag: "pass", distinct, generated };
  const invariant = /Error: Invariant (\w+) is violated/.exec(output);
  const property = /Error: Temporal properties were violated\./.test(output);
  const deadlock = /Error: Deadlock reached\./.test(output);
  if (!invariant && !property && !deadlock)
    return { _tag: "error", message: output.split("\n").slice(-40).join("\n") };
  const trace: TraceStep[] = [];
  let loop: number | "stutter" | null = null;
  const blocks = output.split(/\n(?=State \d+: |Back to state \d+)/);
  for (const block of blocks) {
    if (/^State \d+: Stuttering/.test(block)) {
      loop = "stutter";
      continue;
    }
    const head = /^State (\d+): <?([^\n>]*)>?\n([\s\S]*)$/.exec(block);
    if (head?.[2] !== undefined && head[3] !== undefined) {
      const action = /^(\w+)/.exec(head[2])?.[1] ?? "";
      const stateText = head[3].split(/\n(?!\/\\ | )/)[0] ?? "";
      trace.push({ action: action === "Initial" ? "" : action, vars: parseState(stateText) });
      continue;
    }
    const back = /^Back to state (\d+)/.exec(block);
    if (back?.[1] !== undefined) loop = Number(back[1]) - 1;
  }
  return {
    _tag: invariant ? "invariant" : property ? "property" : "deadlock",
    rule: invariant?.[1] ?? null,
    trace,
    loop,
    distinct,
    generated,
  };
};

export interface Graph {
  readonly states: Map<string, { readonly vars: Vars; readonly start: boolean }>;
  readonly steps: ReadonlyArray<{
    readonly from: string;
    readonly to: string;
    readonly action: string;
  }>;
}

const unescapeDot = (text: string) => {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\" && i + 1 < text.length) {
      const next = text[++i];
      out += next === "n" ? "\n" : next;
    } else out += c;
  }
  return out;
};

export const parseDot = (dot: string): Graph => {
  const states = new Map<string, { vars: Vars; start: boolean }>();
  const steps: Array<{ from: string; to: string; action: string }> = [];
  for (const line of dot.split("\n")) {
    const edge = /^(-?\d+) -> (-?\d+) \[label="([^"]*)"/.exec(line);
    if (edge?.[1] !== undefined && edge[2] !== undefined && edge[3] !== undefined) {
      steps.push({ from: edge[1], to: edge[2], action: edge[3] });
      continue;
    }
    const node = /^(-?\d+) \[label="((?:[^"\\]|\\.)*)"(,style = filled)?/.exec(line);
    if (node?.[1] !== undefined && node[2] !== undefined)
      states.set(node[1], { vars: parseState(unescapeDot(node[2])), start: node[3] !== undefined });
  }
  return { states, steps };
};

const cacheDir = () =>
  process.env["AVALON_MODEL_CACHE"] ?? NodePath.join(NodeOS.homedir(), ".cache", "avalon-model");

const LOCK_POLL_MS = 100;
const LOCK_STALE_MS = 2 * 60 * 1000;
const LOCK_WAIT_TIMEOUT_MS = 5 * 60 * 1000;
const LOCK_MAX_ATTEMPTS = Math.ceil(LOCK_WAIT_TIMEOUT_MS / LOCK_POLL_MS);

const isProcessAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

const isLockStale = (lockDir: string): boolean => {
  try {
    const stat = NodeFS.statSync(lockDir);
    if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) return true;
    const pidFile = NodePath.join(lockDir, "pid");
    if (!NodeFS.existsSync(pidFile)) return false;
    const pid = Number(NodeFS.readFileSync(pidFile, "utf8").trim());
    return Number.isSafeInteger(pid) && pid > 0 && !isProcessAlive(pid);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
};

const downloadTlcJar = async (dir: string, jar: string): Promise<string> => {
  console.error(`Fetching TLC ${TLC_VERSION} into ${dir}…`);
  const response = await fetch(TLC_URL);
  if (!response.ok) throw new Error(`Could not fetch ${TLC_URL}: ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const sha = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
  if (sha !== TLC_SHA256) throw new Error(`${TLC_URL} has sha256 ${sha}, expected ${TLC_SHA256}.`);
  const download = NodeFS.mkdtempSync(NodePath.join(dir, "download-"));
  try {
    const part = NodePath.join(download, "tla2tools.jar");
    NodeFS.writeFileSync(part, bytes);
    NodeFS.renameSync(part, jar);
  } finally {
    NodeFS.rmSync(download, { recursive: true, force: true });
  }
  return jar;
};

const tlcJarInFlight = new Map<string, Promise<string>>();

const acquireTlcJar = async (dir: string, jar: string): Promise<string> => {
  if (NodeFS.existsSync(jar)) return jar;
  NodeFS.mkdirSync(dir, { recursive: true });
  const lockDir = NodePath.join(dir, `tla2tools-${TLC_VERSION}.lock`);
  for (let attempt = 0; attempt < LOCK_MAX_ATTEMPTS; attempt++) {
    if (NodeFS.existsSync(jar)) return jar;
    let acquired = false;
    try {
      NodeFS.mkdirSync(lockDir);
      acquired = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    if (acquired) {
      try {
        NodeFS.writeFileSync(NodePath.join(lockDir, "pid"), String(process.pid));
        if (NodeFS.existsSync(jar)) return jar;
        return await downloadTlcJar(dir, jar);
      } finally {
        NodeFS.rmSync(lockDir, { recursive: true, force: true });
      }
    }
    if (isLockStale(lockDir)) {
      NodeFS.rmSync(lockDir, { recursive: true, force: true });
      continue;
    }
    // Selection runs in a standalone scripts checkout; load the shared timer only for contention.
    const { scheduleAvalonBounded } = await import("@t3tools/shared/avalonBoundedTimer");
    // A pending promise alone does not keep the CLI alive while another process downloads TLC.
    await new Promise<void>((resolve) =>
      scheduleAvalonBounded({ delayMs: LOCK_POLL_MS, maxRuns: 1 }, resolve),
    );
  }
  if (NodeFS.existsSync(jar)) return jar;
  throw new Error(`Timed out waiting for TLC download lock at ${lockDir}.`);
};

const tlcJar = async () => {
  const dir = cacheDir();
  const jar = NodePath.join(dir, `tla2tools-${TLC_VERSION}.jar`);
  if (NodeFS.existsSync(jar)) return jar;
  const existing = tlcJarInFlight.get(jar);
  if (existing !== undefined) return existing;
  const pending = acquireTlcJar(dir, jar).finally(() => {
    tlcJarInFlight.delete(jar);
  });
  tlcJarInFlight.set(jar, pending);
  return pending;
};

const javaMajor = (command: ReadonlyArray<string>) => {
  const [file, ...args] = command;
  if (file === undefined) return 0;
  const run = NodeChildProcess.spawnSync(file, [...args, "-version"], { encoding: "utf8" });
  const version = /version "(\d+)(?:\.(\d+))?/.exec(`${run.stderr}${run.stdout}`);
  if (version?.[1] === undefined) return 0;
  return version[1] === "1" ? Number(version[2] ?? 0) : Number(version[1]);
};

// Only a Java already there: `mise exec` would otherwise download one mid-check.
const miseJavaInstalled = () =>
  NodeChildProcess.spawnSync("mise", ["where", MISE_JAVA], { encoding: "utf8" }).status === 0;
let javaCommand: ReadonlyArray<string> | undefined;
const java = () => {
  if (javaCommand !== undefined) return javaCommand;
  if (javaMajor(["java"]) >= 11) return (javaCommand = ["java"]);
  const mise = ["mise", "exec", MISE_JAVA, "--", "java"];
  if (miseJavaInstalled() && javaMajor(mise) >= 11) return (javaCommand = mise);
  throw new Error(
    `TLC needs Java 11 or newer. Install one with: mise use -g ${MISE_JAVA}  (or brew install --cask temurin)`,
  );
};

interface Model {
  readonly name: string;
  readonly dir: string;
  readonly module: string;
  readonly spec: string;
  readonly config: string;
  readonly view: View;
}

const isView = (value: unknown): value is View =>
  typeof value === "object" &&
  value !== null &&
  "state" in value &&
  typeof value.state === "function" &&
  "step" in value &&
  typeof value.step === "function" &&
  "rules" in value &&
  "variants" in value;

const loadModel = async (name: string): Promise<Model> => {
  const dir = NodePath.join(MODELS, name);
  const tla = NodeFS.existsSync(dir)
    ? NodeFS.readdirSync(dir).filter((file) => file.endsWith(".tla"))
    : [];
  if (tla.length !== 1 || tla[0] === undefined) {
    const known = NodeFS.existsSync(MODELS) ? NodeFS.readdirSync(MODELS).join(", ") : "none";
    throw new Error(`No model ${name} in verification/avalon (models: ${known}).`);
  }
  const module = tla[0].slice(0, -4);
  const view: unknown = await import(NodeURL.pathToFileURL(NodePath.join(dir, "view.ts")).href);
  if (!isView(view))
    throw new Error(`${name}/view.ts must export title, rules, variants, state and step.`);
  return {
    name,
    dir,
    module,
    spec: NodeFS.readFileSync(NodePath.join(dir, `${module}.tla`), "utf8"),
    config: NodeFS.readFileSync(NodePath.join(dir, `${module}.cfg`), "utf8"),
    view,
  };
};

/** The config as written, with only `keep` of its rules and `Broken` set to `broken`. */
const configWith = (config: string, keep: ReadonlyArray<string>, broken: string) =>
  config
    .split("\n")
    .filter((line) => {
      const rule = /^(?:INVARIANTS?|PROPERTY)\s+(\w+)/.exec(line)?.[1];
      return rule === undefined || keep.includes(rule);
    })
    .map((line) => line.replace(/^(\s*Broken\s*=\s*)"[^"]*"/, `$1"${broken}"`))
    .join("\n");

/** The config with some constants set to other values. */
const withConstants = (config: string, constants: Readonly<Record<string, string>>) =>
  Object.entries(constants).reduce(
    (text, [name, value]) =>
      text.replace(new RegExp(`^(\\s*${name}\\s*=\\s*).*$`, "m"), `$1${value}`),
    config,
  );

const spawnTlc = (
  file: string,
  args: ReadonlyArray<string>,
  cwd: string,
): Promise<{ stdout: string; stderr: string }> =>
  new Promise((resolve, reject) => {
    const child = NodeChildProcess.spawn(file, [...args], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => {
      stdout.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr.push(chunk);
    });
    child.once("error", reject);
    child.once("close", () => {
      resolve({
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      });
    });
  });

const defaultHeapMb = (parallelJvms = 1) => {
  const halfSystemMb = Math.floor(NodeOS.totalmem() / (1024 * 1024) / 2);
  const totalBudget = Math.min(8192, Math.max(1024, halfSystemMb));
  return Math.max(1024, Math.floor(totalBudget / Math.max(1, parallelJvms)));
};

interface RunTlcOptions {
  readonly workers?: number;
  readonly heapMb?: number;
  readonly finalLiveness?: boolean;
}

const runTlc = async (
  model: Model,
  config: string,
  dumpDot: boolean,
  options: RunTlcOptions = {},
): Promise<{ verdict: Verdict; dot: string | null; ms: number }> => {
  const jar = await tlcJar();
  const work = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), `avalon-model-${model.name}-`));
  const workers = Math.max(1, options.workers ?? 1);
  const heapMb = options.heapMb ?? defaultHeapMb(1);
  try {
    NodeFS.writeFileSync(NodePath.join(work, `${model.module}.tla`), model.spec);
    NodeFS.writeFileSync(NodePath.join(work, `${model.module}.cfg`), config);
    const [file, ...prefix] = java();
    if (file === undefined) throw new Error("No Java command.");
    const started = performance.now();
    const run = await spawnTlc(
      file,
      [
        ...prefix,
        `-Xmx${heapMb}m`,
        // TLC unpacks Naturals.tla and friends into java.io.tmpdir; a shared one races between runs.
        `-Djava.io.tmpdir=${work}`,
        "-XX:+UseParallelGC",
        // The default MSBDiskFPSet can report a duplicate fingerprint and crash dividing by zero
        // in reportSuccess after a clean search (seen on macOS, JBR 21); this set does not.
        "-Dtlc2.tool.fp.FPSet.impl=tlc2.tool.fp.OffHeapDiskFPSet",
        "-cp",
        jar,
        "tlc2.TLC",
        "-workers",
        String(workers),
        "-checkpoint",
        "0",
        ...(options.finalLiveness ? ["-lncheck", "final"] : []),
        "-cleanup",
        "-metadir",
        NodePath.join(work, "states"),
        ...(dumpDot ? ["-dump", "dot,actionlabels", NodePath.join(work, "graph")] : []),
        "-config",
        `${model.module}.cfg`,
        `${model.module}.tla`,
      ],
      work,
    );
    const ms = Math.round(performance.now() - started);
    const output = `${run.stdout}\n${run.stderr}`;
    const dotFile = NodePath.join(work, "graph.dot");
    return {
      verdict: readVerdict(output),
      dot: dumpDot && NodeFS.existsSync(dotFile) ? NodeFS.readFileSync(dotFile, "utf8") : null,
      ms,
    };
  } finally {
    NodeFS.rmSync(work, { recursive: true, force: true });
  }
};

export interface RuleResult {
  readonly rule: string;
  readonly verdict: Verdict;
  readonly ms: number;
}

export type TlcRuleRunner = (
  keep: ReadonlyArray<string>,
  options: RunTlcOptions,
) => Promise<{ readonly verdict: Verdict; readonly ms: number }>;

/**
 * Checks all selected invariants and temporal properties in one state-space exploration when all
 * pass. Falls back to dropping broken invariants or isolating individual properties on failure,
 * since TLC does not name which property a liveness lasso broke and may stop exploring before
 * visiting every state.
 */
export const checkRulesWith = async (
  selected: {
    readonly invariants: ReadonlyArray<string>;
    readonly properties: ReadonlyArray<string>;
  },
  broken: string,
  workers: number,
  exec: TlcRuleRunner,
): Promise<RuleResult[]> => {
  const { invariants, properties } = selected;
  const results: RuleResult[] = [];
  let left = [...invariants];
  if (broken === "none" && invariants.length > 0 && properties.length > 0) {
    const { verdict, ms } = await exec([...invariants, ...properties], {
      workers,
      heapMb: defaultHeapMb(1),
      finalLiveness: true,
    });
    if (verdict._tag === "pass") {
      return [...invariants, ...properties].map((rule) => ({ rule, verdict, ms }));
    }
    if (verdict._tag === "property") {
      // Fall through so invariants-only runs cleanly: TLC can stop on a liveness lasso before
      // exploring every reachable state, so unvisited states must still be checked for invariants.
    } else if (
      verdict._tag === "invariant" &&
      verdict.rule !== null &&
      left.includes(verdict.rule)
    ) {
      results.push({ rule: verdict.rule, verdict, ms });
      left = left.filter((rule) => rule !== verdict.rule);
    } else {
      return [...invariants, ...properties].map((rule) => ({ rule, verdict, ms }));
    }
  }
  while (left.length > 0) {
    const { verdict, ms } = await exec(left, { workers, heapMb: defaultHeapMb(1) });
    if (verdict._tag === "invariant" && verdict.rule !== null && left.includes(verdict.rule)) {
      results.push({ rule: verdict.rule, verdict, ms });
      left = left.filter((rule) => rule !== verdict.rule);
      continue;
    }
    for (const rule of left) results.push({ rule, verdict, ms });
    break;
  }
  if (properties.length === 1 && properties[0] !== undefined) {
    const rule = properties[0];
    const { verdict, ms } = await exec([rule], {
      workers,
      heapMb: defaultHeapMb(1),
      finalLiveness: broken === "none",
    });
    results.push({ rule, verdict, ms });
  } else if (properties.length > 1) {
    const pool = Math.min(2, workers, properties.length);
    const perProp = new Array<RuleResult>(properties.length);
    await runPool(properties, pool, async (rule, index) => {
      const { verdict, ms } = await exec([rule], {
        workers: Math.max(1, Math.floor(workers / pool)),
        heapMb: defaultHeapMb(pool),
      });
      perProp[index] = { rule, verdict, ms };
    });
    results.push(...perProp);
  }
  return results;
};

const checkRules = (
  model: Model,
  broken: string,
  workers = 1,
  selected: {
    readonly invariants: ReadonlyArray<string>;
    readonly properties: ReadonlyArray<string>;
  } = configRules(model.config),
): Promise<RuleResult[]> =>
  checkRulesWith(selected, broken, workers, (keep, options) =>
    runTlc(model, configWith(model.config, keep, broken), false, options),
  );

const storyOf = (view: View, verdict: Extract<Verdict, { trace: unknown }>) => {
  const lines: string[] = [];
  const first = verdict.trace[0];
  if (first !== undefined) lines.push(`Start: ${view.state(first.vars)}.`);
  verdict.trace.slice(1).forEach((step, index) => {
    const before = verdict.trace[index];
    const label =
      before === undefined
        ? step.action
        : (view.step(step.action, before.vars, step.vars) ?? step.action);
    lines.push(`${index + 1}. ${label}. Now: ${view.state(step.vars)}.`);
  });
  if (verdict.loop === "stutter") lines.push("…and then nothing else ever happens.");
  else if (typeof verdict.loop === "number")
    lines.push(`…and from here it repeats from step ${verdict.loop} forever.`);
  return lines;
};

const say = (view: View, result: RuleResult) => {
  const sentence = view.rules[result.rule] ?? result.rule;
  const { verdict } = result;
  if (verdict._tag === "pass")
    return [`PASS  ${result.rule}: ${sentence}  (${verdict.distinct} states, ${result.ms} ms)`];
  if (verdict._tag === "error")
    return [`ERROR ${result.rule}: TLC could not check it.`, verdict.message];
  return [
    `FAIL  ${result.rule}: ${sentence}  (${verdict.distinct} states, ${result.ms} ms)`,
    ...(verdict._tag === "deadlock" ? ["  (TLC reached a state with no step out.)"] : []),
    ...storyOf(view, verdict).map((line) => `      ${line}`),
  ];
};

const mermaidText = (text: string) =>
  text
    .replace(/[:;]/g, ",")
    .replace(/["#{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();

export const chartOf = (
  view: View,
  graph: Graph,
  breaking: ReadonlyArray<{ readonly rule: string; readonly trace: ReadonlyArray<TraceStep> }>,
) => {
  const labelOf = new Map<string, string>();
  for (const [id, state] of graph.states) labelOf.set(id, view.state(state.vars));
  const ids = new Map<string, string>();
  const idOf = (label: string) => {
    let id = ids.get(label);
    if (id === undefined) ids.set(label, (id = `s${ids.size}`));
    return id;
  };
  const startLabels = new Set<string>();
  for (const [id, state] of graph.states) if (state.start) startLabels.add(labelOf.get(id) ?? "");
  const drawn: Array<{ readonly a: string; readonly b: string; readonly label: string }> = [];
  for (const step of graph.steps) {
    const from = graph.states.get(step.from);
    const to = graph.states.get(step.to);
    if (from === undefined || to === undefined) continue;
    const a = labelOf.get(step.from) ?? "";
    const b = labelOf.get(step.to) ?? "";
    if (a === b) continue;
    const label = view.step(step.action, from.vars, to.vars);
    if (label !== null) drawn.push({ a, b, label });
  }
  // A start is s0; one a lens gives no step of its own is left out, unless nothing moves at all.
  const used = new Set(drawn.flatMap((one) => [one.a, one.b]));
  const starts = [...startLabels]
    .filter((label) => used.has(label) || drawn.length === 0)
    .map(idOf);
  const arrows = new Map<string, Set<string>>();
  for (const { a, b, label } of drawn) {
    const key = `${idOf(a)} ${idOf(b)}`;
    const set = arrows.get(key) ?? new Set<string>();
    set.add(label);
    arrows.set(key, set);
  }
  const marked = new Map<string, Set<string>>();
  for (const { rule, trace } of breaking) {
    const last = trace.at(-1);
    if (last === undefined) continue;
    const label = view.state(last.vars);
    if (!ids.has(label)) continue;
    const id = idOf(label);
    const rules = marked.get(id) ?? new Set<string>();
    rules.add(rule);
    marked.set(id, rules);
  }
  const lines = ["stateDiagram-v2", "  direction LR"];
  if (view.title) lines.unshift("---", `title: ${mermaidText(view.title)}`, "---");
  for (const [label, id] of ids) lines.push(`  state "${mermaidText(label)}" as ${id}`);
  for (const id of starts) lines.push(`  [*] --> ${id}`);
  for (const [key, labels] of arrows) {
    const [a, b] = key.split(" ");
    lines.push(`  ${a} --> ${b}: ${mermaidText([...labels].join(" / "))}`);
  }
  if (marked.size > 0) {
    lines.push("  classDef breaks fill:#fde2e2,stroke:#b91c1c,stroke-width:2px");
    for (const id of marked.keys()) lines.push(`  class ${id} breaks`);
  }
  return { mermaid: lines.join("\n"), states: ids.size, arrows: arrows.size, marked };
};

const argValue = (args: ReadonlyArray<string>, flag: string) => {
  const index = args.indexOf(flag);
  return index === -1 ? undefined : args[index + 1];
};

const parsePositiveInt = (raw: string | undefined, source: string): number => {
  if (raw === undefined || !/^[1-9]\d*$/.test(raw))
    throw new Error(`Invalid ${source} value: ${raw ?? "(missing)"}; expected a positive integer.`);
  return Number(raw);
};

const resolveConcurrency = (args: ReadonlyArray<string>): number => {
  if (args.includes("--concurrency"))
    return parsePositiveInt(argValue(args, "--concurrency"), "--concurrency");
  const envValue = process.env["AVALON_MODEL_CONCURRENCY"]?.trim();
  if (envValue !== undefined && envValue !== "")
    return parsePositiveInt(envValue, "AVALON_MODEL_CONCURRENCY");
  return Math.max(1, NodeOS.availableParallelism());
};

const runPool = async <T>(
  items: ReadonlyArray<T>,
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> => {
  let next = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      for (let index = next++; index < items.length; index = next++) {
        await worker(items[index]!, index);
      }
    }),
  );
};

const main = async (args: ReadonlyArray<string>) => {
  const name = args[0];
  if (name === undefined || name.startsWith("-")) {
    console.error(
      "Usage: node scripts/avalon-model.ts <name> [--rules <list>] [--chart <file.md>] [--broken <variant>] [--variants] [--concurrency <n>] [--bound <bound>]",
    );
    return 2;
  }
  if (args.includes("--if-java")) {
    try {
      java();
    } catch {
      console.log(`${name}: skipped: Java not found (install Java 11+ to check this model).`);
      return 0;
    }
  }
  const loaded = await loadModel(name);
  const bound = argValue(args, "--bound");
  const constants = bound === undefined ? undefined : loaded.view.bounds?.[bound];
  if (bound !== undefined && constants === undefined)
    throw new Error(
      `No bound ${bound}; bounds: ${Object.keys(loaded.view.bounds ?? {}).join(", ") || "none"}.`,
    );
  const model =
    constants === undefined
      ? loaded
      : { ...loaded, config: withConstants(loaded.config, constants) };
  const { view } = model;
  const started = performance.now();

  if (args.includes("--variants")) {
    const concurrency = resolveConcurrency(args);
    java();
    await tlcJar();
    const completed = new Map<
      number,
      { readonly ok: boolean; readonly lines: ReadonlyArray<string> }
    >();
    let nextToPrint = 0;
    let missed = 0;
    const flush = () => {
      for (; nextToPrint < view.variants.length; nextToPrint++) {
        const entry = completed.get(nextToPrint);
        if (entry === undefined) break;
        completed.delete(nextToPrint);
        if (!entry.ok) missed++;
        for (const line of entry.lines) console.log(line);
      }
    };
    const variantHeapMb = defaultHeapMb(Math.min(concurrency, view.variants.length));
    await runPool(view.variants, concurrency, async (variant, index) => {
      const { verdict, ms } = await runTlc(
        model,
        configWith(model.config, [variant.breaks], variant.name),
        false,
        { heapMb: variantHeapMb },
      );
      const caught: RuleResult = { rule: variant.breaks, verdict, ms };
      const ok = caught.verdict._tag !== "pass" && caught.verdict._tag !== "error";
      const lines = [
        `${ok ? "caught" : "MISSED"}  ${variant.name}: ${variant.what} → ${variant.breaks}`,
        ...(ok ? say(view, caught).slice(1) : []),
      ];
      completed.set(index, { ok, lines });
      flush();
    });
    console.log(
      `\n${view.variants.length - missed}/${view.variants.length} broken variants caught in ${Math.round(performance.now() - started)} ms.`,
    );
    return missed === 0 ? 0 : 1;
  }

  const rulesArg = argValue(args, "--rules");
  const selectedRules = resolveRules(model.config, rulesArg);
  const broken = argValue(args, "--broken") ?? "none";
  if (broken !== "none" && !view.variants.some((one) => one.name === broken))
    throw new Error(
      `No variant ${broken}; variants: ${view.variants.map((one) => one.name).join(", ")}.`,
    );
  console.log(
    `${view.title}${broken === "none" ? "" : `  [broken: ${broken}]`}${bound === undefined ? "" : `  [bound: ${bound}]`}${rulesArg === undefined ? "" : `  [rules: ${rulesArg}]`}\n`,
  );
  const workers = Math.min(4, resolveConcurrency(args));
  const results = await checkRules(model, broken, workers, selectedRules);
  for (const result of results) for (const line of say(view, result)) console.log(line);
  const failed = results.filter((one) => one.verdict._tag !== "pass");

  const chartPath = argValue(args, "--chart");
  if (chartPath !== undefined) {
    const drawn = withConstants(configWith(model.config, [], broken), view.chartConstants ?? {});
    const { verdict, dot } = await runTlc(model, drawn, true);
    if (dot === null) throw new Error(`TLC drew no state graph: ${JSON.stringify(verdict)}`);
    const breaking = failed.flatMap((one) =>
      "trace" in one.verdict ? [{ rule: one.rule, trace: one.verdict.trace }] : [],
    );
    const graph = parseDot(dot);
    const charts = (view.charts ?? [view]).map((lens) => ({
      lens,
      chart: chartOf({ ...view, ...lens }, graph, breaking),
    }));
    const findings = failed.flatMap((one) => [
      "",
      `**${view.rules[one.rule] ?? one.rule}** does not hold:`,
      "",
      ...("trace" in one.verdict ? storyOf(view, one.verdict) : ["TLC could not check it."]),
    ]);
    NodeFS.mkdirSync(NodePath.dirname(NodePath.resolve(chartPath)), { recursive: true });
    NodeFS.writeFileSync(
      chartPath,
      [
        `# ${view.title}`,
        "",
        ...(view.charts === undefined ? [] : [view.guide, ""]),
        ...charts.flatMap(({ lens, chart }) => [
          ...(view.charts === undefined ? [] : [`## ${lens.title}`, ""]),
          lens.guide,
          "",
          "```mermaid",
          chart.mermaid,
          "```",
          "",
        ]),
        "## Rules",
        "",
        ...results.map(
          (one) =>
            `- ${one.verdict._tag === "pass" ? "Holds" : "**Breaks**"}: ${view.rules[one.rule] ?? one.rule}`,
        ),
        ...findings,
        "",
        `Checked by \`node scripts/avalon-model.ts ${name}\` with TLC ${TLC_VERSION}: ${
          results[0]?.verdict._tag === "pass" ? results[0].verdict.distinct : "?"
        } model states, drawn as ${charts
          .map(({ chart }) => `${chart.states} chart states and ${chart.arrows} arrows`)
          .join(", then ")}${
          view.chartConstants === undefined
            ? ""
            : ` (drawn with ${Object.entries(view.chartConstants)
                .map(([name, value]) => `${name} = ${value}`)
                .join(", ")})`
        }.`,
        "",
      ].join("\n"),
    );
    for (const { lens, chart } of charts)
      console.log(
        `\nChart: ${chartPath}: ${lens.title} (${chart.states} states, ${chart.arrows} arrows)`,
      );
  }
  console.log(
    `\n${failed.length === 0 ? "All rules hold" : `${failed.length} rule(s) break`} (${Math.round(performance.now() - started)} ms).`,
  );
  return failed.length === 0 ? 0 : 1;
};

if (import.meta.main)
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(2);
    },
  );

/** Splits the models a local check would run from the ones `CHECK_CHANGED_SKIP_MODELS` names. */
export const splitSkippedModels = (models: ReadonlyArray<string>, skip: string) => {
  const named = new Set(
    skip.split(",").flatMap((name) => (name.trim() === "" ? [] : [name.trim()])),
  );
  return {
    run: models.filter((name) => !named.has(name)),
    skipped: models.filter((name) => named.has(name)),
  };
};
