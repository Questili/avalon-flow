// oxlint-disable effecttsgo/global-console, effecttsgo/global-date, effecttsgo/global-fetch, effecttsgo/node-builtin-import -- standalone Node tool, outside an Effect runtime.
// One command: fresh Avalon with an invented company, then Bombadil walks the web UI as each role.
// node verification/avalon/ui/run.ts --out <dir> [--strict] [--time 3m] [--roles owner,coowner,lead,member,member2,member3] [--viewport desktop|mobile]
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeUtil from "node:util";

import { logPath, startServer, stopTree } from "../../../scripts/avalon-verify/instance.ts";
import { FORBIDDEN } from "./roles.ts";
import { seed } from "./seed.ts";
import { bombadilAvailable, summarizeUiFuzz } from "./summarize.ts";

const here = import.meta.dirname;
const root = NodePath.resolve(here, "../../..");
const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  mobile: { width: 390, height: 844 },
} as const;
type ViewportName = keyof typeof VIEWPORTS;

const resolveDefaultBombadil = () => {
  if (process.env.BOMBADIL) return process.env.BOMBADIL;
  const cached = NodePath.join(NodeOS.homedir(), ".cache", "avalon-bombadil", "bombadil");
  if (bombadilAvailable(cached)) return cached;
  return "bombadil";
};

const { values: args } = NodeUtil.parseArgs({
  options: {
    out: { type: "string" },
    time: { type: "string", default: "3m" },
    roles: { type: "string", default: Object.keys(FORBIDDEN).join(",") },
    viewport: { type: "string", default: "desktop" },
    bombadil: { type: "string", default: resolveDefaultBombadil() },
    strict: { type: "boolean", default: false },
    headed: { type: "boolean", default: false },
  },
});
if (!args.out) throw new Error("--out <dir> is required (outside ~/.t3)");
if (!(args.viewport in VIEWPORTS))
  throw new Error(`--viewport must be "desktop" or "mobile" (got "${args.viewport}")`);
const viewportName = args.viewport as ViewportName;
const viewport = VIEWPORTS[viewportName];
if (!bombadilAvailable(args.bombadil)) {
  console.error(
    `[avalon-ui] could not run Bombadil at ${args.bombadil}: set BOMBADIL to its executable path or install it at ~/.cache/avalon-bombadil/bombadil`,
  );
  process.exit(1);
}
const roles = args.roles.split(",");
for (const role of roles)
  if (!Object.hasOwn(FORBIDDEN, role)) throw new Error(`Unknown role: ${role}`);
const out = NodePath.resolve(args.out);
if (out.startsWith(NodePath.join(NodeOS.homedir(), ".t3")))
  throw new Error(`Refusing to write under ~/.t3: ${out}`);
NodeFS.mkdirSync(out, { recursive: true });

const state = NodePath.join(root, ".t3", "avalon-ui-fuzz");
const home = NodePath.join(state, "home");
const snapshot = NodePath.join(state, "seeded");
const instance = {
  name: "ui-fuzz",
  home,
  userdata: NodePath.join(home, "userdata"),
  meta: NodePath.join(state, "verify"),
};
NodeFS.rmSync(state, { recursive: true, force: true });
process.env.AVALON_VERIFY_REAL_MODELS = "0";
delete process.env.AVALON_VERIFY_NO_MODELS;

let serverPid: number | undefined;
let serverLog: string | undefined;
const start = async (log: string) => {
  NodeFS.mkdirSync(instance.meta, { recursive: true });
  NodeFS.writeFileSync(logPath(instance), "");
  const server = await startServer(instance, undefined, (pid) => {
    serverPid = pid;
    serverLog = log;
  });
  if (!server.web) throw new Error("dev server has no web origin");
  await fetch(`${server.web}/avalon`);
  return server.web;
};
const stopServer = async () => {
  await stopTree(serverPid);
  serverPid = undefined;
  if (serverLog) NodeFS.copyFileSync(logPath(instance), serverLog);
  serverLog = undefined;
};
let shutdown: Promise<void> | undefined;
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    shutdown ??= stopServer().finally(() => process.exit(130));
  });

// Every agent turn must fail at the stub; a wake-up that reached a model is a broken guard.
const modelTurns = () => {
  const db = new NodeSqlite.DatabaseSync(NodePath.join(home, "userdata", "statev2.sqlite"), {
    readOnly: true,
  });
  try {
    const row = db
      .prepare("SELECT count(*) AS n FROM avalon_wakeups WHERE first_token_at IS NOT NULL")
      .get() as { n: number };
    return row.n;
  } finally {
    db.close();
  }
};

try {
  let origin = await start(NodePath.join(out, "seed.log"));
  console.log(`[avalon-ui] web ${origin}, state ${home}`);
  const { people, cookies } = await seed(instance);
  const session = await fetch(`${origin}/api/auth/session`, {
    headers: { authorization: `Bearer ${cookies.owner}` },
  }).then((r) => r.json());
  if (!session.authenticated) throw new Error("Seed owner is not signed in");
  const cookieName: string = session.auth.sessionCookieName;
  await stopServer();
  NodeFS.cpSync(home, snapshot, { recursive: true });
  console.log(
    `[avalon-ui] seeded: owner, ${Object.keys(people).join(", ")} | viewport ${viewportName} (${viewport.width}x${viewport.height})`,
  );

  const summary: Record<string, { exit: number; seconds: number; modelTurns: number }> = {};
  for (const role of roles) {
    if (!cookies[role]) throw new Error(`no session for role ${role}`);
    const dir = NodePath.join(out, role);
    NodeFS.rmSync(dir, { recursive: true, force: true });
    NodeFS.mkdirSync(dir, { recursive: true });
    // Each walk starts from the same seeded company, so one role's taps can't change another's.
    NodeFS.rmSync(home, { recursive: true, force: true });
    NodeFS.cpSync(snapshot, home, { recursive: true });
    origin = await start(NodePath.join(dir, "dev.log"));
    const cookie = `${cookieName}=${cookies[role]}`;
    const signedIn = await fetch(`${origin}/api/auth/session`, { headers: { cookie } });
    if (!signedIn.ok || !(await signedIn.json()).authenticated)
      throw new Error(`${role}: restored session is not signed in`);
    // Bombadil bundles the spec from this folder; the role travels as an imported JSON file.
    NodeFS.writeFileSync(NodePath.join(dir, "role.json"), JSON.stringify({ role }));
    NodeFS.writeFileSync(
      NodePath.join(dir, "spec.ts"),
      `export * from ${JSON.stringify(NodePath.join(here, "spec.ts"))};\nimport role from "./role.json";\nimport { setRole } from ${JSON.stringify(NodePath.join(here, "roles.ts"))};\nsetRole(role.role);\n`,
    );
    const started = Date.now();
    const log = NodeFS.openSync(NodePath.join(dir, "bombadil.log"), "w");
    const code = await new Promise<number>((resolve, reject) => {
      NodeChildProcess.spawn(
        args.bombadil,
        [
          "browser",
          "test",
          `${origin}/avalon`,
          NodePath.join(dir, "spec.ts"),
          "--time-limit",
          args.time,
          "--output-path",
          NodePath.join(dir, "trace"),
          "--output-path-overwrite",
          "--cookie",
          `${cookie}; Path=/; HttpOnly`,
          "--allow-url",
          `${origin}/avalon*`,
          "--width",
          String(viewport.width),
          "--height",
          String(viewport.height),
          // Its coverage hook fails on Vite dev modules and stalls them; Avalon needs none.
          "--instrument-javascript",
          "",
          ...(args.headed ? [] : ["--headless"]),
          // Chromium refuses to start as root with its sandbox on (a container or WSL runner).
          ...(process.getuid?.() === 0 ? ["--no-sandbox"] : []),
        ],
        { stdio: ["ignore", log, log] },
      )
        .once("error", (error) =>
          reject(
            new Error(`${role}: could not run Bombadil at ${args.bombadil}: ${error.message}`),
          ),
        )
        .once("exit", (c) => resolve(c ?? 1));
    });
    NodeFS.closeSync(log);
    await stopServer();
    summary[role] = {
      exit: code,
      seconds: Math.round((Date.now() - started) / 1000),
      modelTurns: modelTurns(),
    };
    console.log(
      `[avalon-ui] ${role}: bombadil exit ${code} (0 clean, 2 violations, 1 error) in ${summary[role].seconds}s`,
    );
    if (summary[role].modelTurns > 0)
      throw new Error(`${role}: ${summary[role].modelTurns} agent turns reached a model`);
  }
  NodeFS.writeFileSync(
    NodePath.join(out, "run.json"),
    JSON.stringify(
      {
        viewport: { name: viewportName, width: viewport.width, height: viewport.height },
        people,
        summary,
      },
      null,
      2,
    ),
  );
  const { summary: summarized, problems } = summarizeUiFuzz(out, {
    roles,
    bombadil: args.bombadil,
  });
  const incomplete = roles.flatMap((role) => {
    const one = summary[role];
    if (problems[role] !== undefined)
      return [`${role}: ${problems[role]} (exit ${one?.exit ?? "?"})`];
    if (one === undefined) return [`${role}: missing run result`];
    if (one.exit === 0) return [];
    if (one.exit === 2 && Object.keys(summarized[role]?.violations ?? {}).length > 0) return [];
    return [
      one.exit === 2
        ? `${role}: exited 2 with no violations in trace`
        : `${role}: bombadil exit ${one.exit}`,
    ];
  });
  if (incomplete.length > 0 || Object.keys(problems).length > 0) {
    const detail =
      incomplete.length > 0 ? incomplete.join("; ") : Object.values(problems).join("; ");
    throw new Error(`ui fuzz incomplete: ${detail}`);
  }
  if (
    args.strict &&
    Object.values(summarized).some((one) => Object.keys(one.violations).length > 0)
  )
    process.exitCode = 2;
} finally {
  await (shutdown ?? stopServer());
}
