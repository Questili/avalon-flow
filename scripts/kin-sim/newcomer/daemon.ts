// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- owns one test surface and a private Unix socket.
import * as NodeEvents from "node:events";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";
import { phoneSurface, PhoneStartError } from "./phone.ts";
import { webSurface } from "./browser.ts";
import type { SessionPaths } from "./journal.ts";
import { isAction, validate, validateSurface, type Input, type Start } from "./protocol.ts";
import { jobPolicy } from "./job-policy.ts";
import { taskEvents } from "./tasks.ts";
import { editNotes } from "./notes.ts";
import { recorder } from "./record.ts";
import { bossKeyPath, type Reply } from "./session.ts";

const isPhoneStartError = Schema.is(PhoneStartError);

export interface BootRequest {
  readonly config: Start;
  readonly paths: SessionPaths;
  readonly socket: string;
  readonly bossKey?: string | undefined;
}

async function serve({ config, paths, socket, bossKey }: BootRequest) {
  const surface = await { web: webSurface, phone: phoneSurface }[config.surface].open(config);
  const capture = recorder(paths, surface, undefined, config.hidePath, config.temperament);
  const policy = jobPolicy(config.temperament, () => new Date().getTime());
  let tail: Promise<unknown> = Promise.resolve();
  let stopping = false;
  let notificationPending = false;
  const server = NodeHttp.createServer(async (req, res) => {
    let reply: Reply;
    try {
      let body = "";
      for await (const part of req.setEncoding("utf8")) {
        body += String(part);
        if (body.length > 96_000) throw new Error("Command is too large");
      }
      if (req.method !== "POST" || req.url !== "/") throw new Error("Invalid request");
      const input = JSON.parse(body) as Input | null | { notification: unknown };
      if (input === null) {
        reply = { ok: true, pid: process.pid, surface: config.surface };
      } else if (typeof input === "object" && "notification" in input) {
        if (!bossKey || req.headers.authorization !== `Bearer ${bossKey}`)
          throw new Error("Notifications are a boss command");
        if (stopping || typeof input.notification !== "string")
          throw new Error("Invalid notification");
        const link = input.notification;
        const result = tail.then(async () => {
          const captured = await capture({ command: "open-notification", link, args: [] });
          if (captured.actionError)
            throw new Error("The phone could not open the fixture notification");
          notificationPending = true;
          return { ok: true } as const;
        });
        tail = result.catch(() => undefined);
        reply = await result;
      } else {
        validate(input);
        validateSurface(input, config.surface);
        if (stopping) throw new Error("First-time worker is stopping");
        const result = tail.then(async () => {
          const context = policy.next(await taskEvents(paths), input);
          const messages: string[] = [];
          if (notificationPending) {
            notificationPending = false;
            messages.push(
              "INTERRUPTION: A notification opened another screen. Deal with it now, then return to your job.",
            );
          }
          if (context.interruption)
            messages.push(
              `INTERRUPTION: ${context.interruption.replace(/[.!?]+$/, "")}. Deal with it now, then return to your job.`,
            );
          let noteError: string | undefined;
          if (!context.refused && input.command === "note")
            await editNotes(paths.dir, input.args).then(
              (lines) => messages.push(...lines),
              (error: unknown) => {
                noteError = error instanceof Error ? error.message : "Note command failed";
              },
            );
          const captured = await capture(input, context).catch(() => {
            throw new Error("Could not capture or journal the command");
          });
          if (captured.waitAnnouncementMs !== undefined) {
            policy.announce(captured.seq, input);
            messages.push(`Nothing has changed for ${captured.waitAnnouncementMs / 1000} seconds.`);
          }
          messages.push(policy.remaining());
          const look =
            !context.refused &&
            captured.after &&
            (isAction(input.command) || input.command === "look")
              ? { look: captured.after }
              : {};
          const message = context.refused
            ? "Job limit reached. Only give-up and done are accepted."
            : (noteError ??
              (captured.actionError ? "The app could not complete this command" : undefined));
          return message
            ? ({ ok: false, message, ...look, messages } as const)
            : ({ ok: true, ...look, messages } as const);
        });
        tail = result.catch(() => undefined);
        reply = await result;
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
      await surface.close().catch(() => {
        process.exitCode = 1;
      });
      if (bossKey) await NodeFSP.rm(bossKeyPath(paths), { force: true });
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
        "--hide-path",
        String(config.hidePath),
        "--surface",
        config.surface,
        "--instance",
        config.instance,
        "--as",
        config.as,
        "--width",
        surface.view.width,
        "--height",
        surface.view.height,
        ...(config.surface === "phone" ? ["--platform", config.platform] : []),
        "--theme",
        config.theme,
      ],
    });
    if (!opened.after) throw new Error("The first screen did not render");
    await NodeEvents.EventEmitter.once(server.listen(socket), "listening");
    await NodeFSP.writeFile(paths.socket, socket + "\n", { flag: "wx", mode: 0o600 });
    if (bossKey)
      await NodeFSP.writeFile(bossKeyPath(paths), bossKey + "\n", { flag: "wx", mode: 0o600 });
    await NodeFSP.writeFile(paths.pid, String(process.pid) + "\n", { flag: "wx", mode: 0o600 });
    process.send?.({ ok: true } satisfies Reply);
  } catch (error) {
    server.close();
    await surface.close().catch(() => undefined);
    if (bossKey) await NodeFSP.rm(bossKeyPath(paths), { force: true });
    throw error;
  }
}

if (import.meta.main && process.send) {
  process.once("message", (data: BootRequest) => {
    void serve(data).catch((error: unknown) => {
      process.send?.({
        ok: false,
        message: isPhoneStartError(error)
          ? error.message
          : data.config.surface === "phone"
            ? "Could not open first-time worker. Check the seeded simulator, bound device and branded Metro."
            : "Could not open first-time worker. Check the seeded simulator and headless Chrome.",
      } satisfies Reply);
      process.exitCode = 1;
    });
  });
}
