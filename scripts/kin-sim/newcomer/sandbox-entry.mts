// Minimal, self-contained allow-listed hands shell entrypoint launched inside the OS sandbox.
// Uses .mts with only node:* imports so Node never reads package.json or any repository file.
// oxlint-disable effecttsgo/node-builtin-import
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeReadlinePromises from "node:readline/promises";

const pointerActions = new Set([
  "click",
  "double-click",
  "right-click",
  "hover",
  "scroll",
  "tap",
  "long-press",
  "swipe",
]);
const allowedCommands = new Set([
  ...pointerActions,
  "type",
  "key",
  "back",
  "forward",
  "reload",
  "open-app",
  "home-and-return",
  "wait",
  "look-closer",
  "look",
  "note",
  "resumed",
  "say",
  "give-up",
  "done",
]);
const noExpect = new Set(["look", "look-closer", "note", "resumed", "say", "give-up", "done"]);

function words(line: string): string[] {
  const result: string[] = [];
  let word = "";
  let started = false;
  let quote: "'" | '"' | null = null;
  for (let index = 0; index < line.length; index++) {
    const char = line[index]!;
    if (char === "\n" || char === "\r" || char === "\0") throw new Error("One command per line");
    if (char === quote) quote = null;
    else if (!quote && (char === "'" || char === '"')) quote = char;
    else if (char === "\\" && quote !== "'") {
      const escaped = line[++index];
      if (escaped === undefined || /[\r\n\0]/.test(escaped)) throw new Error("Invalid escape");
      word += escaped;
    } else if (!quote && /\s/.test(char)) {
      if (started) result.push(word);
      started = false;
      word = "";
      continue;
    } else {
      if (!quote && /[;&|<>()[\]{}*?!#~]/.test(char))
        throw new Error("Shell operators and expansions are not worker commands");
      word += char;
    }
    started = true;
  }
  if (quote) throw new Error("Close the quoted argument");
  if (started) result.push(word);
  return result;
}

function parseInput(tokens: readonly string[]) {
  const [command, ...values] = tokens;
  if (!command || !allowedCommands.has(command)) throw new Error("Unknown hands command");
  const expectAt = values.indexOf("--expect");
  let expect: string | undefined;
  if (expectAt >= 0 && !noExpect.has(command)) {
    if (expectAt === values.length - 1) throw new Error("Write what you expect to happen");
    [expect] = values.splice(expectAt, 2).slice(1);
  }
  let args: (string | number)[] = values;
  if (pointerActions.has(command) || command === "wait" || command === "look-closer") {
    args = values.map(Number);
  } else if (command === "note" && values[0] === "drop" && values.length === 2) {
    args = ["drop", Number(values[1])];
  }
  return { command, args, ...(expect === undefined ? {} : { expect }) };
}

interface Reply {
  readonly ok: boolean;
  readonly surface?: string;
  readonly message?: string;
  readonly messages?: readonly string[];
  readonly look?: unknown;
}

function socketRequest(socketPath: string, payload: unknown): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = NodeHttp.request(
      {
        socketPath,
        method: "POST",
        headers: { "Content-Length": Buffer.byteLength(body) },
        agent: false,
        signal: AbortSignal.timeout(45_000),
      },
      (response) => {
        response.setEncoding("utf8");
        let data = "";
        response.on("data", (part: string) => {
          data += part;
        });
        response.on("error", reject);
        response.on("end", () => {
          try {
            resolve(JSON.parse(data) as Reply);
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

const sessionDir = process.argv[2];
if (!sessionDir) {
  process.stderr.write("Usage: sandbox-entry <sessionDir>\n");
  process.exit(2);
}

const socketPath = (
  await NodeFSP.readFile(NodePath.join(sessionDir, "hands.socket"), "utf8")
).trim();
const probe = await socketRequest(socketPath, null);
const phone = probe.ok && probe.surface === "phone";

const prompt = NodeReadlinePromises.createInterface({ input: process.stdin, terminal: false });
const print = (line: string) => process.stdout.write(line + "\n");
print("First-time worker (sandboxed). Type help for commands or exit to leave the prompt.");
for await (const line of prompt) {
  try {
    const tokens = words(line);
    if (!tokens.length) continue;
    if (tokens.length === 1 && tokens[0] === "exit") break;
    if (tokens.length === 1 && tokens[0] === "help") {
      print(
        "look; look-closer x y [width height]; resumed; " +
          (phone
            ? "click/tap/long-press x y; swipe x1 y1 x2 y2; scroll x y deltaY; key Enter/Return/Delete; back; home-and-return; "
            : "click/double-click/right-click/hover x y; scroll x y deltaY; key combo; back; forward; reload; ") +
          'type text; wait ms; open-app; note add/drop/list; say; done; give-up. App actions need --expect "what will happen".',
      );
    } else {
      const reply = await socketRequest(socketPath, parseInput(tokens));
      for (const message of reply.messages ?? []) print(message);
      if (reply.look) print(JSON.stringify(reply.look));
      if (!reply.ok) print(`Error: ${reply.message ?? "Command failed"}`);
    }
  } catch (error) {
    print(`Error: ${error instanceof Error ? error.message : "Command failed"}`);
  }
}
prompt.close();
