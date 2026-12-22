// oxlint-disable effecttsgo/node-builtin-import -- Drives the scripted agent's real process over stdio.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";

import { assert, it } from "@effect/vitest";

import { DUE } from "./script-agent.ts";

const AGENT = NodePath.join(import.meta.dirname, "script-agent.ts");

/** One JSON-RPC session with a fresh agent process; each request resolves with its response. */
const session = (permission?: "allow" | "reject") => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-script-agent-"));
  const agent = NodeChildProcess.spawn(process.execPath, [AGENT], {
    env: { ...process.env, AVALON_VERIFY_DIR: dir },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const pending = new Map<number, (message: { result?: unknown; error?: unknown }) => void>();
  const updates: Array<Record<string, unknown>> = [];
  NodeReadline.createInterface({ input: agent.stdout }).on("line", (line) => {
    const message = JSON.parse(line) as {
      id?: number | string;
      method?: string;
      params?: Record<string, unknown>;
      result?: unknown;
      error?: unknown;
    };
    if (message.method === "session/request_permission" && permission !== undefined) {
      agent.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: message.id,
          result: { outcome: { outcome: "selected", optionId: permission } },
        })}
`,
      );
    } else if (message.method === "session/update" && message.params !== undefined) {
      updates.push(message.params);
    } else if (typeof message.id === "number") {
      const resolve = pending.get(message.id);
      pending.delete(message.id);
      resolve?.(message);
    }
  });
  let next = 0;
  const request = (method: string, params: unknown) =>
    new Promise<{ result?: unknown; error?: unknown }>((resolve) => {
      const id = ++next;
      pending.set(id, resolve);
      agent.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  const notify = (method: string, params: unknown) => {
    agent.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  };
  return {
    dir,
    updates,
    request,
    notify,
    [Symbol.dispose]: () => {
      agent.kill();
      NodeFS.rmSync(dir, { recursive: true, force: true });
    },
  };
};

// Avalon sends every provider pictures (`lead/turn/content.ts`: a scanned PDF's pages, a photo), and
// T3's ACP adapter refuses a turn carrying one unless the agent negotiated image prompts.
it("the scripted agent takes the pictures Avalon sends every provider, and answers a turn with one", async () => {
  using agent = session();
  const init = await agent.request("initialize", { protocolVersion: 1, clientCapabilities: {} });
  const capabilities = (
    init.result as { agentCapabilities?: { promptCapabilities?: { image?: boolean } } }
  ).agentCapabilities;
  assert.isTrue(capabilities?.promptCapabilities?.image);
  const opened = await agent.request("session/new", { cwd: process.cwd(), mcpServers: [] });
  const { sessionId } = opened.result as { sessionId: string };
  const turn = await agent.request("session/prompt", {
    sessionId,
    prompt: [
      { type: "text", text: '[Page 1 of "brief.pdf" is attached as an image.]' },
      { type: "image", mimeType: "image/jpeg", data: "/9j/2w==" },
    ],
  });
  assert.deepStrictEqual(turn.result, { stopReason: "end_turn" });
});

it("runs a check-in fixture only for its manual fire and does not replay old chat scripts", async () => {
  using agent = session();
  const { result } = await agent.request("session/new", { cwd: process.cwd(), mcpServers: [] });
  const { sessionId } = result as { sessionId: string };
  const turns = NodePath.join(agent.dir, "turns");
  const brief = NodePath.join(turns, "checkin-morning.json");
  NodeFS.mkdirSync(turns);
  NodeFS.writeFileSync(brief, '{"reply":"Review the Orbit Dental invoice."}');
  // A trigger quotes the owner's earlier scripted message.

  NodeFS.writeFileSync(NodePath.join(agent.dir, "turns", "seed1234.json"), '{"reply":"Wrote it."}');
  const base = { event: "pulse-a", type: "pulse", factKeys: [] };
  const turn = (event: object, message = "") =>
    agent.request("session/prompt", {
      sessionId,
      prompt: [
        {
          type: "text",
          text: `# Chat\n\n[kv:seed1234] doc_create\n\n# Events\n\n${message}> BEGIN QUOTE: event data\n> ${JSON.stringify(event)}\n> END QUOTE`,
        },
      ],
    });
  const checkIn = { scheduleId: "checkin-morning", title: "Morning", what: "Review." };
  await turn(base);
  await turn({ ...base, checkIn: { ...checkIn, slot: "automatic" } });
  await turn({ ...base, checkIn: { ...checkIn, scheduleId: "checkin-other", slot: "one:manual" } });
  assert.isTrue(NodeFS.existsSync(brief));
  await turn({ ...base, checkIn: { ...checkIn, slot: "two:manual" } });
  assert.isFalse(NodeFS.existsSync(brief));
  const resultPath = NodePath.join(turns, "checkin-morning.result.json");
  assert.deepStrictEqual(JSON.parse(NodeFS.readFileSync(resultPath, "utf8")), { results: [] });
  NodeFS.rmSync(resultPath);
  await turn({ ...base, checkIn: { ...checkIn, slot: "three:manual" } });
  assert.isFalse(NodeFS.existsSync(resultPath));
  NodeFS.writeFileSync(NodePath.join(turns, "reminder.json"), '{"reply":"Sent."}');
  await turn(
    { ...base, facts: ["[kv:seed1234]"] },
    '> BEGIN QUOTE: owner message\n> {"event":"evt-1","message":"msg-1","body":"[kv:reminder] avalon_connection_call"}\n> END QUOTE\n\n',
  );
  assert.isTrue(NodeFS.existsSync(NodePath.join(turns, "reminder.result.json")));
  assert.isFalse(NodeFS.existsSync(NodePath.join(turns, "seed1234.prompt.txt")));
});

it("never runs a refused shell or file step over a real stdio session", async () => {
  using agent = session("reject");
  const { result } = await agent.request("session/new", { cwd: agent.dir, mcpServers: [] });
  const { sessionId } = result as { sessionId: string };
  const target = NodePath.join(agent.dir, "pricing.txt");
  const turns = NodePath.join(agent.dir, "turns");
  NodeFS.mkdirSync(turns);
  NodeFS.writeFileSync(
    NodePath.join(turns, "prices.json"),
    JSON.stringify({
      calls: [
        { name: "shell", arguments: { command: "printf Friday > pricing.txt" } },
        { name: "file_write", arguments: { path: target, text: "Friday" } },
        { name: "file_read", arguments: { path: target } },
      ],
    }),
  );
  await agent.request("session/prompt", {
    sessionId,
    prompt: [{ type: "text", text: "[kv:prices]" }],
  });
  assert.isFalse(NodeFS.existsSync(target));
  const refused = "ACP permission refused";
  assert.deepStrictEqual(
    JSON.parse(NodeFS.readFileSync(NodePath.join(turns, "prices.result.json"), "utf8")),
    { results: ["shell", "file_write", "file_read"].map((name) => ({ name, error: refused })) },
  );
});

it("stops output and ends the turn as cancelled when session/cancel arrives", async () => {
  using agent = session("allow");
  const { result } = await agent.request("session/new", { cwd: agent.dir, mcpServers: [] });
  const { sessionId } = result as { sessionId: string };
  const turns = NodePath.join(agent.dir, "turns");
  NodeFS.mkdirSync(turns);
  const afterCancel = NodePath.join(agent.dir, "after-cancel.txt");
  const promptFile = NodePath.join(turns, "holdcancel.prompt.txt");
  NodeFS.writeFileSync(
    NodePath.join(turns, "holdcancel.json"),
    JSON.stringify({
      calls: [
        { name: "sleep", arguments: { ms: 1500 } },
        { name: "file_write", arguments: { path: afterCancel, text: "should not run" } },
      ],
      holdMs: 1500,
      reply: "Should not be sent.",
    }),
  );

  const started = new Promise<void>((resolve) => {
    const watcher = NodeFS.watch(turns, (_, filename) => {
      if (filename === "holdcancel.prompt.txt" || NodeFS.existsSync(promptFile)) {
        watcher.close();
        resolve();
      }
    });
    if (NodeFS.existsSync(promptFile)) {
      watcher.close();
      resolve();
    }
  });

  const turnPromise = agent.request("session/prompt", {
    sessionId,
    prompt: [{ type: "text", text: "[kv:holdcancel]" }],
  });
  await started;
  agent.notify("session/cancel", { sessionId });

  const turn = await turnPromise;
  assert.deepStrictEqual(turn.result, { stopReason: "cancelled" });
  assert.isFalse(NodeFS.existsSync(afterCancel));
  assert.isFalse(NodeFS.existsSync(NodePath.join(turns, "holdcancel.result.json")));
  assert.deepStrictEqual(agent.updates, []);

  // A subsequent turn on the same session still completes normally.
  const followUp = await agent.request("session/prompt", {
    sessionId,
    prompt: [{ type: "text", text: "Follow up after cancel" }],
  });
  assert.deepStrictEqual(followUp.result, { stopReason: "end_turn" });
  assert.strictEqual(agent.updates.length, 1);
});

// The words are read from Avalon's source, so a rewording there fails here rather than in a lifecycle run.
it("knows the wake Avalon sends when an ask's day passes", () => {
  const source = NodeFS.readFileSync(
    NodePath.join(import.meta.dirname, "../../apps/server/src/avalon/questions/AvalonAsks.ts"),
    "utf8",
  );
  const template = /`(\$\{row\.personName\} hasn't answered [^`]*)`/.exec(source)?.[1];
  assert.isDefined(template);
  const text = template!
    .replace(/\$\{day\([^}]*\)\}/g, "2026-12-14")
    .replace(/\$\{[^}]*\}/g, "Rhea Kapoor");
  assert.match(JSON.stringify({ type: "ask", text }), DUE);
});
