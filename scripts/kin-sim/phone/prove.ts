// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- runs and records isolated real-device proofs.
import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { readHost, type Host } from "../capture/host.ts";
import { ensureOutsideProtected, writeJson } from "../capture/manifest.ts";
import { withCleanup } from "../capture/lifecycle.ts";
import type { SimRule, TapeEntry } from "../types.ts";
import { connectPhone, phoneConnection, phoneSession, type PhoneSession } from "./connection.ts";
import { requireWitness } from "./witness.ts";

const tasksRoute = "kin/{environmentId}/{orgId}/work?show=tasks";
const chatsRoute = "kin";
const inbox = "kin.chats.subscribe";
const tasks = "kin.work.list";
const loaded = "Design the booking flow screens";
const loading = "Loading Tasks";

async function incident(
  host: Host,
  phone: PhoneSession,
  rawOut: string,
  only: ReadonlySet<string>,
) {
  const out = await ensureOutsideProtected(rawOut);
  await NodeFSP.mkdir(out, { recursive: true });
  const log: Array<{ name: string; picture?: string; error?: string }> = [];
  const role = "owner";
  const sim = host.sim;
  await connectPhone(host, phone, role);
  const open = (route: string) => phone.open(phone.link(host.route(route)));
  const wait = (text: string, timeout = 16_000) => phone.run("wait", "text", text, String(timeout));
  const fresh = async () => {
    await phone.launch();
    await phoneConnection(host, role);
  };
  const shape = (method: string, action: SimRule["action"]) =>
    sim.setRules([{ id: "phone-power", match: { method, person: role }, action }]);
  const hit = async () =>
    NodeAssert.ok(
      (await sim.state()).rules.some((rule) => rule.id === "phone-power" && rule.hits > 0),
      "No simulator rule hit",
    );
  const shot = async (name: string, text: string) => {
    await wait(text);
    requireWitness(await phone.snapshot(), { text });
    const picture = NodePath.join(out, `${name}.png`);
    await phone.run("screenshot", picture);
    return picture;
  };
  const reset = async () => {
    if ((await sim.state()).tape.recording) await sim.stopTape();
    await sim.setRules([]);
    await sim.unloadTape();
    await sim.clock(1);
    await sim.online();
  };
  const prove = async (name: string, body: () => Promise<string>) => {
    if (only.size > 0 && !only.has(name)) return;
    try {
      const picture = await withCleanup(body, reset, "Power proof and control cleanup failed");
      log.push({ name, picture });
      console.log(`seen: ${name}: ${picture}`);
    } catch (error) {
      log.push({ name, error: String(error) });
      console.log(`failed: ${name}: ${String(error)}`);
    }
    await writeJson(NodePath.join(out, "powers.json"), log);
  };

  await phone.run("settings", "appearance", "light");
  await phone.run("settings", "text-size", "large");
  const loadTasks = async () => {
    await fresh();
    await open(tasksRoute);
  };
  await prove("delay", async () => {
    await shape(tasks, { kind: "delay", ms: 8500 });
    await loadTasks();
    const file = await shot("delay", loading);
    await wait(loaded);
    await hit();
    return file;
  });
  await prove("declared-error", async () => {
    await shape(tasks, {
      kind: "fail",
      error: { _tag: "KinChatError", reason: "unavailable", message: "The invented host is busy." },
    });
    await loadTasks();
    const file = await shot("declared-error", "Couldn't load tasks");
    await hit();
    return file;
  });
  await prove("hang", async () => {
    await shape(tasks, { kind: "hang" });
    await loadTasks();
    await wait(loading);
    await phone.run("wait", "10000");
    const file = await shot("hang", loading);
    await hit();
    return file;
  });
  for (const [profile, expected] of [
    ["empty", 0],
    ["huge", 2000],
    ["long-text", 3],
  ] as const) {
    await prove(`synthetic-${profile}`, async () => {
      await shape(tasks, { kind: "synth", profile });
      const result = (await sim.rpc(role, tasks, { acceptCompactRows: true })) as {
        rows?: ReadonlyArray<{ title?: string }>;
        records: ReadonlyArray<{ title?: string }>;
      };
      const rows = result.rows ?? result.records;
      NodeAssert.equal(rows.length, expected);
      await shape(tasks, { kind: "synth", profile });
      await loadTasks();
      const witness = expected === 0 ? "No tasks" : rows[0]?.title;
      if (!witness) throw new Error("No synthetic title for the phone witness");
      if (expected !== 0) {
        const node = (await phone.snapshot()).nodes.find(
          ({ label, rect }) =>
            /^Team(?:\s|$)/.test(label ?? "") &&
            rect !== undefined &&
            rect.y < 180 &&
            rect.height > 0,
        );
        if (!node) throw new Error("Tasks did not show the Team filter");
        await phone.run("press", `@${node.ref}`);
      }
      const file = await shot(`synthetic-${profile}`, witness.slice(0, 36));
      await hit();
      return file;
    });
  }
  await prove("cut-stream", async () => {
    const tape = NodePath.join(out, "phone-cut.ndjson");
    await sim.recordTape(tape);
    await shape(inbox, { kind: "cut", afterItems: 1 });
    await fresh();
    await open(chatsRoute);
    const file = await shot("cut-stream", "Chief of staff");
    await hit();
    await sim.stopTape();
    const [, ...lines] = (await NodeFSP.readFile(tape, "utf8")).trim().split("\n");
    const frames = lines.map((line) => JSON.parse(line) as TapeEntry);
    const matching = frames.filter((frame) => frame.kind === "request" && frame.method === inbox);
    NodeAssert.ok(
      matching.some((request) => {
        const replies = frames.filter(
          (reply) => reply.conn === request.conn && reply.id === request.id,
        );
        return (
          replies.filter((reply) => reply.kind === "item").length === 1 &&
          replies.some(
            (reply) =>
              reply.kind === "exit" && (reply.payload as { _tag?: string })?._tag === "Success",
          )
        );
      }),
      "No phone inbox request with one item and a successful Exit in the tape",
    );
    return file;
  });
  await prove("offline-online", async () => {
    await fresh();
    await open(chatsRoute);
    await wait("Chief of staff");
    await sim.offline(60_000);
    await sim.drop();
    const file = await shot("offline-online", "Offline");
    await sim.online();
    await phoneConnection(host, role);
    await phone.run("wait", "absent", 'label="Reconnect"', "18000");
    return file;
  });
  await prove("drop-reconnect", async () => {
    await fresh();
    const before = await phoneConnection(host, role);
    await sim.drop(before.conn);
    await phoneConnection(host, role, (connection) => connection.conn !== before.conn);
    return shot("drop-reconnect", "Chief of staff");
  });
  await prove("inject", async () => {
    const result = (await sim.rpc(role, inbox, { resumeFrom: null })) as Array<{
      _tag: string;
      chats: Array<{ title: string }>;
      waiting: unknown[];
    }>;
    const [list] = result;
    NodeAssert.ok(list?._tag === "snapshot" && list.chats.length > 0);
    const witness = "Ambermill paper samples";
    const push = { ...list, chats: [{ ...list.chats[0]!, title: witness, unread: 1 }] };
    await fresh();
    await open(chatsRoute);
    await wait("Chief of staff");
    NodeAssert.equal(await sim.inject(inbox, push), 1);
    return shot("inject", witness);
  });
  await prove("clock-0.1", async () => {
    await sim.clock(0.1);
    await shape(tasks, { kind: "delay", ms: 750 });
    await fresh();
    const start = performance.now();
    await open(tasksRoute);
    const file = await shot("clock-0.1", loading);
    await wait(loaded);
    NodeAssert.ok(performance.now() - start >= 7000, "Clock did not hold the Tasks result");
    await hit();
    return file;
  });
  await prove("tape", async () => {
    const tape = NodePath.join(out, "phone-tasks.ndjson");
    await sim.recordTape(tape);
    await loadTasks();
    await wait(loaded);
    await sim.stopTape();
    await sim.loadTape(tape);
    await shape(tasks, { kind: "tape" });
    await loadTasks();
    const file = await shot("tape", loaded);
    await hit();
    return file;
  });
  return log;
}

export async function provePhone(name: string, out: string, only: ReadonlySet<string>) {
  const summary = await incident(
    await readHost(name, process.env, true),
    phoneSession(),
    out,
    only,
  );
  if (summary.some((item) => item.error))
    throw new Error("Some phone powers did not pass; see powers.json");
}

if (import.meta.main) {
  const [name, out, ...only] = process.argv.slice(2);
  if (!name || !out) throw new Error("Usage: prove.ts <instance> <new-evidence-dir> [power ...]");
  await provePhone(name, out, new Set(only));
}
