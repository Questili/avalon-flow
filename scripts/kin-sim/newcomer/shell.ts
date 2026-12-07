// @effect-diagnostics nodeBuiltinImport:off -- readline owns the restricted terminal prompt.
import * as NodeReadlinePromises from "node:readline/promises";
import type { SessionPaths } from "./journal.ts";
import {
  requiresExpectation,
  pointerActions,
  validate,
  type Args,
  type Input,
} from "./protocol.ts";
import { ask, type Reply } from "./session.ts";

export function words(line: string, externalShell = false) {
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
      if (externalShell && quote && !/[\\"$`]/.test(escaped))
        throw new Error("Unsupported escape in double quotes");
      word += escaped;
    } else if (!quote && /\s/.test(char)) {
      if (started) result.push(word);
      started = false;
      word = "";
      continue;
    } else {
      if (
        (!quote && /[;&|<>()[\]{}*?!#~]/.test(char)) ||
        (externalShell && quote !== "'" && /[$`!]/.test(char))
      )
        throw new Error("Shell operators and expansions are not worker commands");
      word += char;
    }
    started = true;
  }
  if (quote) throw new Error("Close the quoted argument");
  if (started) result.push(word);
  return result;
}

export function workerInput(tokens: readonly string[]) {
  const [command, ...values] = tokens;
  const expectAt = values.indexOf("--expect");
  let expect: string | undefined;
  if (expectAt >= 0 && typeof command === "string" && requiresExpectation(command)) {
    if (expectAt === values.length - 1) throw new Error("Write what you expect to happen");
    [expect] = values.splice(expectAt, 2).slice(1);
  }
  let args: Args = values;
  if (
    pointerActions.some((action) => action === command) ||
    command === "wait" ||
    command === "look-closer"
  )
    args = values.map(Number);
  if (command === "note" && values[0] === "drop" && values.length === 2)
    args = ["drop", Number(values[1])];
  return validate({ command, args, ...(expect === undefined ? {} : { expect }) } as Input);
}

export function replyLines(reply: Reply) {
  return [
    ...(reply.messages ?? []),
    ...(reply.look ? [JSON.stringify(reply.look)] : []),
    ...(!reply.ok ? [`Error: ${reply.message}`] : []),
  ];
}

export async function workerShell(paths: SessionPaths) {
  const reply = await ask(paths, null);
  const phone = reply.ok && reply.surface === "phone";
  const prompt = NodeReadlinePromises.createInterface({ input: process.stdin, terminal: false });
  const print = (line: string) => process.stdout.write(line + "\n");
  print("First-time worker. Type help for commands or exit to leave the prompt.");
  if (process.stdin.isTTY) process.stdout.write("hands> ");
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
        for (const output of replyLines(await ask(paths, workerInput(tokens)))) print(output);
      }
    } catch (error) {
      print(`Error: ${error instanceof Error ? error.message : "Command failed"}`);
    } finally {
      if (process.stdin.isTTY) process.stdout.write("hands> ");
    }
  }
  prompt.close();
}
