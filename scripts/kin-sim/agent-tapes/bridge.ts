// @effect-diagnostics nodeBuiltinImport:off - isolated ACP playback, no model or credentials.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeTimersPromises from "node:timers/promises";
import { createScriptAgent } from "../../kin-verify/script-agent.ts";
import type { Chunk } from "./provider.ts";

export interface Timeline {
  readonly beforeTools: ReadonlyArray<Chunk>;
  readonly afterTools: ReadonlyArray<Chunk>;
}

type Message = Parameters<ReturnType<typeof createScriptAgent>>[0];

export function bridge(send: (message: Message) => void, directory: string) {
  const active = new Map<string, AbortController>();
  const finish = new Map<Message["id"], (reply: Message) => void>();
  const delegate = createScriptAgent((message) => {
    const end = finish.get(message.id);
    if (end !== undefined) end(message);
    else send(message);
  }, directory);
  const emit = async (
    sessionId: string,
    chunks: ReadonlyArray<Chunk>,
    signal: AbortSignal,
    previous = chunks[0]?.atMs ?? 0,
  ) => {
    for (const chunk of chunks) {
      const gap = chunk.atMs - previous;
      if (gap > 0) await NodeTimersPromises.setTimeout(gap, undefined, { signal });
      signal.throwIfAborted();
      send({
        method: "session/update",
        params: {
          sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: chunk.text },
          },
        },
      });
      previous = chunk.atMs;
    }
  };

  return (message: Message) => {
    const sessionId = String(message.params?.sessionId);
    if (message.method === "session/cancel" || message.method === "session/close")
      active.get(sessionId)?.abort();
    if (message.method !== "session/prompt" || message.id === undefined || message.id === null)
      return delegate(message);
    const parts = message.params?.prompt as
      | ReadonlyArray<{ type?: string; text?: string }>
      | undefined;
    const text =
      parts
        ?.filter((part) => part.type === "text")
        .map((part) => part.text ?? "")
        .join("\n") ?? "";
    const id = [...text.matchAll(/\[kv:(tape-[a-z0-9-]{4,56})\]/g)].at(-1)?.[1];
    if (id === undefined) return delegate(message);
    let timeline: Timeline;
    try {
      timeline = JSON.parse(
        NodeFS.readFileSync(NodePath.join(directory, "turns", `${id}.timeline.json`), "utf8"),
      ) as Timeline;
    } catch {
      return delegate(message);
    }

    const requestId = message.id;
    const controller = new AbortController();
    active.set(sessionId, controller);
    const waitForTools = () =>
      new Promise<Message>((resolve) => {
        finish.set(requestId, resolve);
        delegate(message);
      });
    void (async () => {
      try {
        // Let the real ACP adapter mark the turn started before its first draft or tool update.
        await NodeTimersPromises.setTimeout(120, undefined, { signal: controller.signal });
        await emit(sessionId, timeline.beforeTools, controller.signal);
        const reply = await waitForTools();
        if (reply.error !== undefined) return send(reply);
        await emit(
          sessionId,
          timeline.afterTools,
          controller.signal,
          timeline.beforeTools.at(-1)?.atMs,
        );
        await NodeTimersPromises.setTimeout(650, undefined, { signal: controller.signal });
        send(reply);
      } catch {
        send(
          controller.signal.aborted
            ? { id: requestId, result: { stopReason: "cancelled" } }
            : {
                id: requestId,
                error: { code: -32603, message: "Fixture timeline playback failed" },
              },
        );
      } finally {
        active.delete(sessionId);
        finish.delete(requestId);
      }
    })();
  };
}

if (import.meta.main) {
  const directory = process.env.KIN_VERIFY_DIR;
  if (directory === undefined) throw new Error("The tape bridge runs inside kin-verify only");
  const receive = bridge(
    (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`),
    directory,
  );
  const lines = NodeReadline.createInterface({ input: process.stdin });
  for await (const line of lines) receive(JSON.parse(line) as Message);
}
