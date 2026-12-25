// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-fetch -- a plain CLI around the shipped server.
/**
 * Starts the shipped server on an empty home and fails when Avalon looked for a service that wasn't
 * there. `Effect.serviceOption` answers a missing service with nothing, so a feature built before
 * the service it needs is off for good, silently, and tests that hand the service in never see it.
 * It sees only what is looked up in the first seconds, not what a later click or timer asks for.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

/** Missing on purpose, and why. */
const EXPECTED: Readonly<Record<string, string>> = {
  "t3/avalon/lead/turn/sessionContext/AvalonSessionFileProbe": "only tests provide it",
  "t3/avalon/lead/WakeupRunner/AvalonWakeupHooks": "only tests provide it",
  "t3/avalon/operations/Operations": "built on the spot when nobody provides it",
  "t3/avalon/connections/marking/AvalonDecisionModel": "attached later, by attachDecisionModel",
};

const root = NodePath.join(import.meta.dirname, "..");
const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-service-lookups-"));
const report = NodePath.join(home, "lookups.json");
const port = 20_000 + (process.pid % 20_000);
const { T3CODE_HOST: _host, VITE_DEV_SERVER_URL: _web, ...inherited } = process.env;
const server = NodeChildProcess.spawn(
  process.execPath,
  [
    "--import",
    NodePath.join(import.meta.dirname, "avalon-service-lookups.hook.mjs"),
    "src/bin.ts",
    "serve",
    "--no-browser",
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    "--base-dir",
    home,
  ],
  {
    cwd: NodePath.join(root, "apps/server"),
    env: { ...inherited, HOME: home, AVALON_ENABLED: "true", AVALON_SERVICE_LOOKUPS: report },
    stdio: ["ignore", "pipe", "pipe"],
  },
);
let log = "";
for (const stream of [server.stdout, server.stderr])
  stream.on("data", (text: Buffer) => (log = (log + text.toString()).slice(-20_000)));
const ended = new Promise((resolve) => server.once("exit", resolve));

const answers = () =>
  fetch(`http://127.0.0.1:${port}/.well-known/t3/environment`).then(
    (response) => response.ok,
    () => false,
  );
const up = await Effect.runPromise(
  Effect.promise(answers).pipe(
    Effect.flatMap((ok) => (ok ? Effect.void : Effect.fail("not yet"))),
    Effect.retry({
      times: 120,
      schedule: Schedule.spaced("500 millis"),
      while: () => server.exitCode === null,
    }),
    // The loops that start after the server answers look their services up too.
    Effect.andThen(Effect.sleep("10 seconds")),
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  ),
);
server.kill("SIGTERM");
await ended;

try {
  if (!up || !NodeFS.existsSync(report)) throw new Error(`The server didn't start:\n${log}`);
  const { found, missed } = JSON.parse(NodeFS.readFileSync(report, "utf8")) as {
    readonly found: ReadonlyArray<string>;
    readonly missed: ReadonlyArray<{ readonly service: string; readonly site: string }>;
  };
  const ours = missed.filter(
    ({ service, site }) => service.startsWith("t3/") && site.startsWith("avalon/"),
  );
  const problems = ours.filter(({ service }) => EXPECTED[service] === undefined);
  for (const { service, site } of problems)
    console.error(
      `apps/server/src/${site} looked for ${service}, which ${found.includes(service) ? "starts later" : "nothing provides"}. That feature is off until the server restarts, or always.`,
    );
  for (const service of Object.keys(EXPECTED))
    if (!ours.some((one) => one.service === service))
      console.log(`${service} is no longer missing: take it off the list in this script.`);
  if (problems.length > 0) process.exitCode = 1;
  else console.log(`${found.length} services found where Avalon looked for them.`);
} finally {
  NodeFS.rmSync(home, { recursive: true, force: true });
}
