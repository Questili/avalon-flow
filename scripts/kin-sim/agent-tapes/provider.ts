// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch, effecttsgo/extends-native-error -- explicit, budgeted fixture CLI.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import { afterBounded } from "../core/delay.ts";
import { chartTool, fixtureTools, instructions, type Prompt } from "./prompts.ts";

export const hostedModel = "openrouter/particle-ai/particle-1";
export type HostedModel = typeof hostedModel;
export const generationLimit = 200;

export interface Chunk {
  readonly atMs: number;
  readonly text: string;
}
export interface ModelCall {
  readonly atMs: number;
  readonly name: string;
  readonly arguments: string;
}
export interface Generation {
  readonly chunks: ReadonlyArray<Chunk>;
  readonly calls: ReadonlyArray<ModelCall>;
  readonly firstTextMs: number | null;
  readonly elapsedMs: number;
  readonly outputTokens: number | null;
  readonly tokensPerSecond: number | null;
  readonly finish: string;
  readonly costUsd?: number | null;
  readonly endToEndTokensPerSecond?: number | null;
  readonly proposalError?: string;
}
type Dict = Record<string, unknown>;
const row = (value: unknown): Dict =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Dict) : {};
const str = (value: unknown) => (typeof value === "string" ? value : "");
const amount = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;

export class ProviderFailure extends Error {
  readonly kind: string;
  constructor(kind: string) {
    super(`OpenCode turn stopped: ${kind}`);
    this.kind = kind;
  }
}

export function parseProposals(chunks: ReadonlyArray<Chunk>) {
  const text = chunks.map((chunk) => chunk.text).join("");
  const markers = [...text.matchAll(/^@kin-tools([^\r\n]*)(?:\r?\n|$)/gm)];
  const output: Array<Chunk> = [...chunks];
  const calls: Array<ModelCall> = [];
  let proposalError: string | undefined;
  let removed = 0;
  for (const marker of markers) {
    let proposed: unknown;
    try {
      proposed = JSON.parse(marker[1] ?? "") as unknown;
    } catch {
      /* visible as returned */
    }
    if (!Array.isArray(proposed) || proposed.length > 24) {
      proposalError = "Malformed tool directive retained as visible text";
      continue;
    }
    const from = marker.index - removed;
    const through = from + marker[0].length;
    let offset = 0;
    let atMs = 0;
    let found = false;
    const keep = output.flatMap((chunk) => {
      const begin = offset;
      offset += chunk.text.length;
      if (offset <= from || begin >= through) return [chunk];
      if (!found) {
        atMs = chunk.atMs;
        found = true;
      }
      const keepText =
        chunk.text.slice(0, Math.max(0, from - begin)) +
        (offset > through ? chunk.text.slice(through - begin) : "");
      return keepText === "" ? [] : [{ ...chunk, text: keepText }];
    });
    for (const candidate of proposed) {
      const call = row(candidate);
      calls.push({
        name: str(call.name) || "(missing tool name)",
        arguments:
          typeof call.arguments === "string"
            ? call.arguments
            : (JSON.stringify(call.arguments) ?? ""),
        atMs,
      });
    }
    output.splice(0, output.length, ...keep);
    removed += marker[0].length;
  }
  return { chunks: output, calls, ...(proposalError === undefined ? {} : { proposalError }) };
}

export function fixturePrompt(prompt: Prompt) {
  return `Recorder protocol v2. ${instructions(prompt.agent)}
OpenCode built-in tools are disabled. To PROPOSE product tool calls (not execute them), include one standalone line starting @kin-tools followed by one compact JSON array of objects with "name" and "arguments" keys. "arguments" must be an object. If a tool is needed between two pieces of text, place the directive on its own line between those pieces. Do not put the directive in a code fence. Omit it entirely if no tool is needed. You're not writing code for the computer or reading any files. Do not include fake tool results.
Available tool proposal schemas: ${JSON.stringify(prompt.shape === "chart" ? [...fixtureTools, chartTool] : fixtureTools)}

The person's message:
${prompt.text}`;
}

type NativeEvent = { readonly type: string; readonly data: Dict };

async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<NativeEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    let done = false;
    while (!done) {
      const next = await reader.read();
      done = next.done;
      if (done) break;
      buffer += decoder.decode(next.value, { stream: true });
      let end: RegExpExecArray | null;
      while ((end = /\r?\n\r?\n/.exec(buffer)) !== null) {
        const data = buffer
          .slice(0, end.index)
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        buffer = buffer.slice(end.index + end[0].length);
        if (data !== "") {
          const frame = row(JSON.parse(data));
          yield { type: str(frame.type), data: row(frame.data) };
        }
      }
      if (buffer.length > 2_000_000) throw new ProviderFailure("event buffer exceeded");
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function fixtureEnvironment(directory: string, password: string) {
  for (const dir of ["config", "state", "work"]) NodeFS.mkdirSync(NodePath.join(directory, dir));
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of [
    "OPENCODE_CONFIG",
    "OPENCODE_CLI_CONFIG_CONTENT",
    "OPENCODE_SERVER_USERNAME",
    "OPENCODE_SERVER_URL",
  ])
    delete env[name];
  const deny = [{ action: "*", resource: "*", effect: "deny" }];
  return {
    ...env,
    OPENCODE_CONFIG_DIR: NodePath.join(directory, "config"),
    XDG_STATE_HOME: NodePath.join(directory, "state"),
    OPENCODE_DISABLE_PROJECT_CONFIG: "1",
    OPENCODE_DISABLE_CLAUDE_CODE: "1",
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    OPENCODE_SERVER_PASSWORD: password,
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      model: hostedModel,
      default_agent: "tape",
      share: "disabled",
      update: "disable",
      snapshots: false,
      warming: false,
      compaction: { auto: false },
      permissions: deny,
      agents: {
        tape: {
          model: hostedModel,
          mode: "primary",
          steps: 2,
          permissions: deny,
          system:
            "Write the fictional agent reply requested. Native tools and files are forbidden. An @kin-tools line is plain text for the fixture recorder, not an instruction to use a native tool. When asked for a product tool, write its proposal line exactly as specified and do not execute it.",
        },
      },
    }),
  };
}

async function close(child: NodeChildProcess.ChildProcess) {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  const done = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  child.kill();
  const cancelKill = afterBounded(4_000, () => child.kill("SIGKILL"));
  try {
    await done;
  } finally {
    cancelKill();
  }
}

export async function openRecorder() {
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-hosted-agent-"));
  const cwd = NodePath.join(directory, "work");
  const password = NodeCrypto.randomBytes(24).toString("hex");
  const env = fixtureEnvironment(directory, password);
  const server = NodeChildProcess.spawn(
    "opencode",
    ["serve", "--hostname", "127.0.0.1", "--port", "0"],
    { cwd, env, stdio: ["ignore", "pipe", "ignore"] },
  );
  try {
    const origin = await new Promise<string>((resolve, reject) => {
      const cancelTimer = afterBounded(15_000, () =>
        reject(new ProviderFailure("private server startup timeout")),
      );
      server.once("error", () => {
        cancelTimer();
        reject(new ProviderFailure("client not installed"));
      });
      server.once("exit", () => {
        cancelTimer();
        reject(new ProviderFailure("private server exited"));
      });
      let buffer = "";
      server.stdout.on("data", (chunk: Buffer) => {
        buffer = (buffer + chunk.toString()).slice(-4096);
        const match = /server listening on (http:\/\/127\.0\.0\.1:\d+)\s/i.exec(buffer);
        if (match?.[1] !== undefined) {
          cancelTimer();
          resolve(match[1]);
        }
      });
    });
    let running = false;
    return {
      async run(prompt: Prompt): Promise<Generation> {
        if (running) throw new ProviderFailure("parallel generation prohibited");
        running = true;
        const abort = new AbortController();
        const cancelTimer = afterBounded(120_000, () =>
          abort.abort(new ProviderFailure("turn timeout")),
        );
        let child: NodeChildProcess.ChildProcess | undefined;
        try {
          const reply = await fetch(`${origin}/api/event`, {
            redirect: "error",
            signal: abort.signal,
            headers: {
              accept: "text/event-stream",
              authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`,
            },
          });
          if (!reply.ok || reply.body === null)
            throw new ProviderFailure("private event stream refused");
          const stream = events(reply.body);
          const start = performance.now();
          const at = () => Math.round(performance.now() - start);
          const chunks: Array<Chunk> = [];
          let outputTokens: number | null = null;
          let costUsd: number | null = null;
          let finish = "";
          let firstProviderText: number | null = null;
          let lastProviderText = 0;
          let execution: string | undefined;
          let stdoutError = "";
          let steps = 0;
          let ended = false;
          const opened = NodeChildProcess.spawn(
            "opencode",
            [
              "run",
              "--server",
              origin,
              "--archived",
              "--format",
              "json",
              "--agent",
              "tape",
              "--title",
              "Invented fixture tape",
              "--model",
              hostedModel,
              "--",
              fixturePrompt(prompt),
            ],
            { cwd, env, stdio: ["ignore", "pipe", "ignore"] },
          );
          child = opened;
          const lines = NodeReadline.createInterface({ input: opened.stdout });
          lines.on("line", (line) => {
            try {
              const frame = row(JSON.parse(line));
              if (frame.type === "error")
                stdoutError = str(row(frame.error).type) || "client error";
            } catch {
              /* non-JSON CLI logging is not model output */
            }
          });
          const exited = new Promise<number | null>((resolve) => {
            opened.once("exit", resolve);
            opened.once("error", () => resolve(null));
          });
          const consume = async () => {
            for await (const event of stream) {
              const data = event.data;
              if (event.type === "session.execution.started") execution ??= str(data.sessionID);
              if (execution === undefined || str(data.sessionID) !== execution) continue;
              if (event.type === "session.retry.scheduled")
                throw new ProviderFailure("provider retry suppressed");
              if (event.type === "permission.asked" || event.type.startsWith("session.tool.")) {
                throw new ProviderFailure("unexpected native tool activity");
              }
              if (event.type === "session.step.started" && ++steps > 1)
                throw new ProviderFailure("extra generation step suppressed");
              if (event.type === "session.text.delta" && str(data.delta) !== "") {
                lastProviderText = at();
                firstProviderText ??= lastProviderText;
                chunks.push({ text: str(data.delta), atMs: lastProviderText });
              }
              if (event.type === "session.step.ended") {
                outputTokens = amount(row(data.tokens).output);
                costUsd = amount(data.cost);
                finish = str(data.finish);
              }
              if (event.type === "session.execution.succeeded") {
                ended = true;
                return;
              }
              if (
                event.type === "session.execution.failed" ||
                event.type === "session.execution.interrupted"
              )
                throw new ProviderFailure(str(row(data.error).type) || event.type);
            }
          };
          const consuming = consume();
          await Promise.race([consuming, exited]);
          const result = await exited;
          // The CLI and subscription are separate sockets; let the terminal event flush.
          if (result === 0 && !ended) await consuming;
          if (result !== 0 || !ended || finish === "")
            throw new ProviderFailure(stdoutError || "missing terminal or usage event");
          const parsed = parseProposals(chunks);
          const duration = firstProviderText === null ? 0 : lastProviderText - firstProviderText;
          return {
            ...parsed,
            firstTextMs: parsed.chunks.find((chunk) => chunk.text.trim() !== "")?.atMs ?? null,
            elapsedMs: at(),
            outputTokens,
            costUsd,
            finish,
            tokensPerSecond:
              outputTokens === null || duration <= 0 ? null : (outputTokens * 1000) / duration,
            endToEndTokensPerSecond:
              outputTokens === null ? null : (outputTokens * 1000) / Math.max(1, at()),
          };
        } finally {
          abort.abort();
          cancelTimer();
          if (child !== undefined) await close(child);
          running = false;
        }
      },
      close: async () => {
        await close(server);
        NodeFS.rmSync(directory, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await close(server);
    NodeFS.rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}
