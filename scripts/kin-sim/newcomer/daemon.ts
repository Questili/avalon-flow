// @effect-diagnostics nodeBuiltinImport:off -- owns one Playwright process and a private Unix socket.
import * as NodeEvents from "node:events";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import { act, openBrowser, targetAt } from "./browser.ts";
import type { SessionPaths } from "./journal.ts";
import { isAction, validate, type Input, type Start } from "./protocol.ts";
import { recorder } from "./record.ts";
import type { Reply } from "./session.ts";

export interface BootRequest {
  readonly config: Start;
  readonly paths: SessionPaths;
  readonly socket: string;
}

async function serve({ config, paths, socket }: BootRequest) {
  const connection = await openBrowser(config);
  const { page, browser } = connection;
  const capture = recorder(paths, {
    sample: async (timeout) => ({
      png: await page.screenshot({ scale: "css", caret: "hide", timeout }),
      address: page.url(),
      title: await page.title(),
    }),
    act: (input, point) => act(page, input, point),
    targetAt: (point) => targetAt(connection, point),
    diagnostics: connection.diagnostics,
    view: { width: config.width, height: config.height },
  });
  let tail: Promise<unknown> = Promise.resolve();
  let stopping = false;
  const server = NodeHttp.createServer(async (req, res) => {
    let reply: Reply;
    try {
      let body = "";
      for await (const part of req.setEncoding("utf8")) {
        body += String(part);
        if (body.length > 96_000) throw new Error("Command is too large");
      }
      if (req.method !== "POST" || req.url !== "/") throw new Error("Invalid request");
      const input = JSON.parse(body) as Input | null;
      if (input === null) {
        reply = { ok: true, pid: process.pid };
      } else {
        validate(input);
        if (stopping) throw new Error("First-time worker is stopping");
        const result = tail.then(() => capture(input));
        tail = result.catch(() => undefined);
        const { after, actionError } = await result.catch(() => {
          throw new Error("Could not capture or journal the command");
        });
        const look =
          after && (isAction(input.command) || input.command === "look") ? { look: after } : {};
        reply = actionError
          ? { ok: false, message: "The browser could not complete this command", ...look }
          : { ok: true, ...look };
      }
    } catch (error) {
      reply = { ok: false, message: error instanceof Error ? error.message : "Command failed" };
    }
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(reply));
  });
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    server.close();
    try {
      await tail;
      await capture({ command: "stop", args: [] });
    } finally {
      await browser.close();
      await NodeFSP.rm(paths.socket, { force: true });
      await NodeFSP.rmdir(NodePath.dirname(socket));
      await NodeFSP.rm(paths.pid, { force: true });
    }
  };
  process.once("SIGTERM", () => {
    void shutdown().catch(() => {
      process.exitCode = 1;
    });
  });
  try {
    const opened = await capture({
      command: "start",
      args: [
        "--instance",
        config.instance,
        "--as",
        config.as,
        "--width",
        config.width,
        "--height",
        config.height,
        "--theme",
        config.theme,
      ],
    });
    if (!opened.after) throw new Error("The first screen did not render");
    await NodeEvents.EventEmitter.once(server.listen(socket), "listening");
    await NodeFSP.writeFile(paths.socket, socket + "\n", { flag: "wx", mode: 0o600 });
    await NodeFSP.writeFile(paths.pid, String(process.pid) + "\n", { flag: "wx", mode: 0o600 });
    process.send?.({ ok: true } satisfies Reply);
  } catch (error) {
    server.close();
    await browser.close();
    throw error;
  }
}

if (import.meta.main && process.send) {
  process.once("message", (data: BootRequest) => {
    void serve(data).catch(() => {
      process.send?.({
        ok: false,
        message:
          "Could not open first-time worker. Check the seeded simulator and headless Chrome.",
      } satisfies Reply);
      process.exitCode = 1;
    });
  });
}
