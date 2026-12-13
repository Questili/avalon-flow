// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-fetch -- developer replay commands.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type * as NodeSqlite from "node:sqlite";

import { KIN_REPLAY_STATE_ROUTE } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { database, sqlite } from "./actors.ts";
import {
  type Instance,
  isAlive,
  logPath,
  mintPairing,
  ORG,
  OWNER_PERSON,
  processTree,
  readJson,
  readState,
  startServer,
  stopTree,
  writeSeed,
} from "./instance.ts";
import { BASELINE, DATABASE, importSnapshot, pathOutside } from "./replayImport.ts";
import { recordedMoments } from "./replayMoments.ts";
import { keepsRows } from "./replayPolicy.ts";
import {
  chooseReplayPort,
  prepareReplayProcess,
  probeReplaySandbox,
  replayProcess,
  sandboxAvailable,
} from "./replayProcess.ts";
import { exchangePairing, RpcConnection, VerifyError } from "./rpc.ts";
import * as Web from "./web.ts";

export const REPLAY_HELP = `replay import <snapshot> [--dir <new directory>]
  replay [--dir <directory>] up | down | doctor | people | moments
  replay [--dir <directory>] as <person-id-or-role>
  replay [--dir <directory>] open <moment-number>`;

const RUN_MARKER = ".kin-replay-run";
const defaultHome = () =>
  NodePath.join(NodeOS.homedir(), ".local", "share", "kin-rehearsal", "replay", "default");

function instance(root: string): Instance {
  const home = NodePath.join(root, "run");
  const name = `kin-replay-${NodeCrypto.createHash("sha256").update(root).digest("hex").slice(0, 12)}`;
  return {
    home,
    name,
    userdata: NodePath.join(home, "userdata"),
    meta: NodePath.join(home, "verify"),
  };
}

const usingBaseline = <A>(root: string, use: (db: NodeSqlite.DatabaseSync) => A): A => {
  const file = NodePath.join(root, BASELINE);
  if (!NodeFS.lstatSync(file, { throwIfNoEntry: false })?.isFile())
    throw new VerifyError("Replay is not imported. Run replay import first.");
  const db = new (sqlite().DatabaseSync)(file, { readOnly: true });
  try {
    if (db.prepare("SELECT taken_at FROM kin_replay_seal").all().length !== 1)
      throw new VerifyError("Replay seal is invalid. Import the snapshot again.");
    if (
      !db
        .prepare("SELECT 1 FROM sqlite_schema WHERE name='kin_replay_parked' AND type='table'")
        .get()
    )
      throw new VerifyError(
        "This copy predates backlog parking. Import the original snapshot into a new directory.",
      );
    return use(db);
  } finally {
    db.close();
  }
};

function loopbackOrigin(candidate: string): string {
  const url = new URL(candidate);
  if (
    url.origin !== candidate ||
    url.protocol !== "http:" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  )
    throw new VerifyError("Replay only uses its own loopback server.");
  return url.origin;
}

export async function requireSealedView(origin: string) {
  const response = await fetch(new URL(KIN_REPLAY_STATE_ROUTE, loopbackOrigin(origin)), {
    redirect: "error",
    signal: AbortSignal.timeout(3000),
  }).catch(() => undefined);
  if (!response?.ok || (await response.json().catch(() => null))?.sealed !== true)
    throw new VerifyError("View-as refused: this is not a running sealed copy.");
}

function running(one: Instance) {
  const state = readState(one);
  const runtime = readJson<{ pid: number; origin: string }>(
    NodePath.join(one.userdata, "server-runtime.json"),
  );
  if (
    state?.web === undefined ||
    state.origin === undefined ||
    runtime?.origin !== state.origin ||
    !isAlive(runtime.pid) ||
    !processTree(state.pid).includes(runtime.pid)
  )
    throw new VerifyError("Replay is not running; use replay up.");
  return {
    ...state,
    web: loopbackOrigin(state.web),
    origin: loopbackOrigin(state.origin),
    serverPid: runtime.pid,
  };
}

async function up(root: string, one: Instance) {
  usingBaseline(root, () => undefined);
  if (NodeFS.existsSync(one.home)) {
    try {
      const live = running(one);
      await requireSealedView(live.origin);
      console.log(live.web);
      return;
    } catch {
      throw new VerifyError("A replay run already exists. Use replay down before restarting it.");
    }
  }
  if (!sandboxAvailable())
    throw new VerifyError("Replay up only runs with the macOS loopback sandbox.");
  NodeFS.mkdirSync(one.home, { mode: 0o700 });
  NodeFS.writeFileSync(NodePath.join(one.home, RUN_MARKER), one.name, { mode: 0o600, flag: "wx" });
  try {
    NodeFS.mkdirSync(one.userdata, { mode: 0o700 });
    NodeFS.copyFileSync(
      NodePath.join(root, BASELINE),
      NodePath.join(one.userdata, DATABASE),
      NodeFS.constants.COPYFILE_EXCL,
    );
    const isolated = replayProcess(one, await chooseReplayPort());
    prepareReplayProcess(one, isolated);
    const state = await startServer(one, isolated);
    await requireSealedView(state.origin!);
    const environmentId = NodeFS.readFileSync(
      NodePath.join(one.userdata, "environment-id"),
      "utf8",
    ).trim();
    writeSeed(one, {
      name: "replay",
      seededAt: DateTime.formatIso(DateTime.nowUnsafe()),
      people: {},
      agents: {},
      environmentId,
    });
    console.log(state.web);
  } catch (error) {
    await stopTree(readState(one)?.pid);
    throw error;
  }
}

async function down(one: Instance) {
  const state = readState(one);
  if (!NodeFS.lstatSync(one.home, { throwIfNoEntry: false })?.isDirectory()) return;
  if (!NodeFS.lstatSync(NodePath.join(one.home, RUN_MARKER), { throwIfNoEntry: false })?.isFile())
    throw new VerifyError("Refusing to stop or delete a directory replay did not create.");
  if (state !== undefined) {
    for (const pid of [...Object.values(state.chrome ?? {}), state.pid]) await stopTree(pid);
  }
  NodeFS.rmSync(one.home, { recursive: true, force: true });
  console.log("Replay stopped; the sealed baseline is unchanged.");
}

type Person = {
  readonly person_id: string;
  readonly display_name: string;
  readonly access: string;
  readonly handle: string;
};

function selectPerson(db: NodeSqlite.DatabaseSync, match: string) {
  const matches = db
    .prepare(`
    SELECT person_id, display_name, access, handle FROM kin_people
    WHERE org_id = ? AND removed_at IS NULL
      AND (person_id = ? OR handle = ? OR access = ?)
    ORDER BY (person_id = ?) DESC, (handle = ?) DESC, person_id
  `)
    .all(ORG, match, match, match, match, match) as unknown as ReadonlyArray<Person>;
  const selected = matches[0];
  if (selected === undefined)
    throw new VerifyError("No such active person. Use replay people for their ids.");
  if (selected.person_id !== match && selected.handle !== match && matches.length > 1)
    throw new VerifyError("Several people have that level. Use a person id from replay people.");
  return selected;
}

async function replayActor(one: Instance, selector: string) {
  const state = running(one);
  await requireSealedView(state.origin);
  const db = database(one);
  let selected: Person;
  try {
    selected = selectPerson(db, selector);
  } finally {
    db.close();
  }
  const mint = () =>
    mintPairing(one, "Avalon Flow replay", replayProcess(one, Number(new URL(state.origin).port)))
      .token;
  const owner = selected.person_id === OWNER_PERSON;
  const pairingUrl = () => `${state.web}/pair#token=${mint()}`;
  const inviteSecret = async () => {
    const rpc = await RpcConnection.open(state.origin, await exchangePairing(state.origin, mint()));
    try {
      const { secret } = (await rpc.call("kin.people.createInvite", {
        orgId: ORG,
        displayName: selected.display_name,
        personId: selected.person_id,
      })) as { readonly secret: string };
      return secret;
    } finally {
      rpc.close();
    }
  };
  return {
    person: owner
      ? "owner"
      : NodeCrypto.createHash("sha256").update(selected.person_id).digest("hex").slice(0, 20),
    pairingUrl,
    inviteSecret,
    link: async () => (owner ? pairingUrl() : `${state.web}/kin/invite#${await inviteSecret()}`),
  };
}

async function doctor(root: string, one: Instance) {
  const leftover = usingBaseline(root, (db) =>
    db
      .prepare(
        "SELECT name FROM pragma_table_list WHERE schema='main' AND type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name",
      )
      .all()
      .map(({ name }) => String(name))
      .filter((name) => !keepsRows(name))
      .reduce(
        (n, name) =>
          n +
          Number(
            db.prepare(`SELECT count(*) AS count FROM "${name.replaceAll('"', '""')}"`).get()
              ?.count,
          ),
        0,
      ),
  );
  const state = running(one);
  await requireSealedView(state.origin);
  const settings = readJson<{ providerInstances: Record<string, { enabled: boolean }> }>(
    NodePath.join(one.userdata, "settings.json"),
  );
  const providersOff =
    settings !== undefined &&
    Object.values(settings.providerInstances).every((provider) => !provider.enabled);
  const profile = await probeReplaySandbox(replayProcess(one, Number(new URL(state.origin).port)));
  const stubLog = NodePath.join(one.meta, "no-models", "calls.log");
  const providersInvoked = NodeFS.existsSync(stubLog) && NodeFS.statSync(stubLog).size > 0;
  const sockets = NodeChildProcess.spawnSync(
    "lsof",
    ["-nP", "-a", "-i", "-p", processTree(state.pid).join(","), "-Fn"],
    { encoding: "utf8" },
  );
  const names = (sockets.stdout ?? "")
    .split("\n")
    .filter((line) => line.startsWith("n"))
    .map((line) => line.slice(1));
  const loopback =
    names.length > 0 &&
    names.every((name) =>
      name.split("->").every((side) => /^(?:127\.0\.0\.1|\[::1\]):\d+$/.test(side)),
    );
  const skipped = new Set(
    Array.from(
      NodeFS.readFileSync(logPath(one), "utf8").matchAll(
        /Replay did not register scheduler source\s+\{ source: '([^']+)' \}/g,
      ),
      ([, source]) => source,
    ),
  );
  console.log(
    `Lock 1 · stripped baseline: ${leftover === 0 ? "on" : "OFF"} (${leftover} rows in cleared tables)`,
  );
  console.log(
    "Lock 2 · running server validated stamp, dev mode, loopback bind and no host markers: on",
  );
  console.log(
    `Lock 3 · macOS sandbox outbound probe: ${profile}; providers disabled: ${providersOff ? "on" : "off"}; provider stub calls ${providersInvoked ? "present" : "none"}; sockets ${loopback ? "loopback only" : "not verified"}`,
  );
  const fileVault = NodeChildProcess.spawnSync("/usr/bin/fdesetup", ["status"], {
    encoding: "utf8",
  });
  console.log(
    `Storage · FileVault: ${fileVault.stdout?.includes("FileVault is On") ? "on" : "not verified"}`,
  );
  for (const source of [...skipped].sort()) console.log(`  off · scheduler: ${source}`);
  for (const path of [
    "turn engine",
    "offline catch-up",
    "retention",
    "connection sweep and relist",
    "interrupted sends",
    "push sends and recovery",
    "GitHub refresh and hook",
    "social posting",
    "memory lander, audit, sync and quote rewrite",
    "file sweep",
    "document toolchain and font downloads",
    "reference rates",
    "startup seeds and Work upkeep",
    "stray task watch",
    "T3 tasks, webhooks and workflows",
    "telemetry, external updates, relay and tunnels",
  ])
    console.log(`  off · ${path} (seal policy)`);
  if (leftover !== 0 || profile !== "on" || !providersOff || providersInvoked || !loopback)
    throw new VerifyError("One of the replay locks could not be verified.");
}

export async function replayCommand(args: ReadonlyArray<string>): Promise<void> {
  const parts = [...args];
  const dirAt = parts.indexOf("--dir");
  if (dirAt >= 0 && (parts[dirAt + 1] === undefined || parts[dirAt + 1]!.startsWith("--")))
    throw new VerifyError("--dir needs a path");
  const custom = dirAt < 0 ? undefined : parts.splice(dirAt, 2)[1];
  const root = NodePath.resolve(custom ?? defaultHome());
  const one = instance(root);
  pathOutside(root, one.home);
  if (NodeFS.lstatSync(one.home, { throwIfNoEntry: false })?.isSymbolicLink())
    throw new VerifyError("The replay run directory cannot be a symlink.");
  const [command, arg, ...rest] = parts;
  switch (command) {
    case "import": {
      if (arg === undefined) throw new VerifyError("Replay import needs a detached snapshot path.");
      const result = importSnapshot(arg, root);
      console.log(JSON.stringify(result, null, 2));
      console.log(`Replay stored under ${root}`);
      break;
    }
    case "up":
      return up(root, one);
    case "down":
      return down(one);
    case "doctor":
      return doctor(root, one);
    case "people":
      usingBaseline(root, (db) => {
        for (const { person_id, access } of db
          .prepare(`
          SELECT person_id, access FROM kin_people WHERE org_id = ? AND removed_at IS NULL ORDER BY access, person_id
        `)
          .all(ORG))
          console.log(`${person_id}\t${access}`);
      });
      break;
    case "as": {
      if (arg === undefined) throw new VerifyError("Replay as needs a person id or level.");
      const actor = await replayActor(one, arg);
      if (rest[0] !== "web") {
        console.log(await actor.link());
        return;
      }
      const web = await Web.openWeb(one, actor.person, actor);
      switch (rest[1]) {
        case "open": {
          const route = rest[2] ?? "home";
          if (URL.canParse(route) && new URL(route).origin !== web.web)
            throw new VerifyError("Replay browser commands only open the running sealed origin.");
          if (route.startsWith("//") || route.includes("\\"))
            throw new VerifyError("Replay browser commands only open local routes.");
          return Web.open(web, route);
        }
        case "snapshot":
          console.log(await Web.snapshot(web, true));
          return;
        case "screenshot":
          if (rest[2] === undefined)
            throw new VerifyError("Replay screenshot needs an output path.");
          pathOutside(NodePath.resolve(rest[2]), NodePath.dirname(rest[2]));
          if (rest[3] !== undefined)
            await Web.view(web, { width: Number(rest[3]), colorScheme: null });
          console.log(await Web.screenshot(web, rest[2], false));
          return;
        default:
          throw new VerifyError("Replay web: open [route] | snapshot | screenshot <path> [width].");
      }
    }
    case "moments":
      usingBaseline(root, (db) =>
        recordedMoments(db, ORG).forEach((m, i) =>
          console.log(
            [
              i + 1,
              DateTime.formatIso(DateTime.makeUnsafe(m.at)),
              m.kind,
              m.code,
              m.ref,
              m.chatId ?? "-",
              m.personId ?? "-",
            ].join("\t"),
          ),
        ),
      );
      break;
    case "open": {
      if (arg === undefined || !/^[1-9]\d*$/.test(arg))
        throw new VerifyError("Use a number from replay moments.");
      const moment = usingBaseline(root, (db) => recordedMoments(db, ORG)[Number(arg) - 1]);
      if (moment === undefined) throw new VerifyError("No such recorded moment.");
      if (moment.chatId === null || moment.personId === null)
        throw new VerifyError("This recorded moment has no known chat and person.");
      const { web } = running(one);
      const environmentId = NodeFS.readFileSync(
        NodePath.join(one.userdata, "environment-id"),
        "utf8",
      ).trim();
      const actor = await replayActor(one, moment.personId);
      console.log(
        `Sign in first: ${await actor.link()}\nThen open: ${web}/kin/${encodeURIComponent(environmentId)}/${ORG}/${encodeURIComponent(moment.chatId)}`,
      );
      break;
    }
    default:
      console.log(REPLAY_HELP);
  }
}
