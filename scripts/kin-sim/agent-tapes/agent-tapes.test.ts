// @effect-diagnostics globalFetch:off nodeBuiltinImport:off - fixture responses; tests never use the network.
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { offline } from "./fixture.ts";
import { plan } from "./plan.ts";
import { benchmark, prompts } from "./prompts.ts";
import { freeModel, freeModels, generate } from "./provider.ts";
import { methods, playbackRules, readTape, selectedEntries } from "./record.ts";
import { TapeIndex } from "../core/tape.ts";
import type { TapeEntry } from "../types.ts";

const sse = (...frames: ReadonlyArray<unknown>) =>
  new Response(
    frames
      .map((frame) => `data: ${frame === "[DONE]" ? frame : JSON.stringify(frame)}\r\n\r\n`)
      .join(""),
    { headers: { "content-type": "text/event-stream" } },
  );

describe("free-only recording", () => {
  it("uses one exact model request and preserves text, malformed tool calls, provider token usage and measured time", async () => {
    const times = [0, 100, 100, 180, 180, 250, 250, 280];
    let requests = 0;
    const fake: typeof fetch = async (url, options) => {
      requests++;
      expect(url).toBe("https://opencode.ai/inference/openai/v1/chat/completions");
      expect(options?.redirect).toBe("error");
      expect(JSON.parse(String(options?.body))).toMatchObject({
        model: "seaglass-alpha-free",
        stream: true,
        max_tokens: 2048,
      });
      return sse(
        { choices: [{ delta: { content: "Ready 🪴" } }] },
        {
          choices: [
            {
              delta: {
                tool_calls: [{ index: 0, function: { name: "people_read", arguments: "{" } }],
              },
            },
          ],
        },
        { choices: [{ delta: { content: "." }, finish_reason: "tool_calls" }] },
        { choices: [], usage: { completion_tokens: 15, cost: 0 } },
        "[DONE]",
      );
    };
    const result = await generate(freeModels[0], benchmark[0], fake, () => times.shift() ?? 280);
    expect(requests).toBe(1);
    expect(result.chunks.map(({ text }) => text).join("")).toBe("Ready 🪴.");
    expect(result.calls).toEqual([{ name: "people_read", arguments: "{", atMs: 180 }]);
    expect(result.firstTextMs).toBe(100);
    expect(result.outputTokens).toBe(15);
    expect(result.tokensPerSecond).toBeCloseTo(100);
    expect(plan(result).rejected[0]?.reason).toBe("malformed arguments");
  });

  it("uses Responses for Tinsel and retains refusals as model text", async () => {
    const result = await generate(freeModels[2], benchmark[8], async (url, options) => {
      expect(url).toBe("https://opencode.ai/inference/openai/v1/responses");
      expect(JSON.parse(String(options?.body))).toMatchObject({
        model: "tinsel-alpha-free",
        store: false,
      });
      return sse(
        { type: "response.refusal.delta", delta: "I can't access that." },
        {
          type: "response.completed",
          response: {
            status: "completed",
            model: "tinsel-alpha-free",
            usage: { output_tokens: 9 },
          },
        },
      );
    });
    expect(result.chunks[0]?.text).toBe("I can't access that.");
    expect(result.outputTokens).toBe(9);
    expect(result.finish).toBe("completed");
  });

  it.each([
    [429, "Free usage limit reached. Subscribe to keep going.", "payment"],
    [402, "Payment required", "payment"],
    [429, "Too many requests", "rate-limit"],
  ] as const)("classifies HTTP %i without retry (%s)", async (status, detail, kind) => {
    let requests = 0;
    await expect(
      generate(freeModels[1], benchmark[0], async () => {
        requests++;
        return new Response(JSON.stringify({ error: { message: detail } }), { status });
      }),
    ).rejects.toMatchObject({ kind, status });
    expect(requests).toBe(1);
  });

  it("aborts positive charges, mismatched models and incomplete transport", async () => {
    expect(() => freeModel("opencode/paid")).toThrow(/allowlisted/);
    const request = (frame: unknown) =>
      generate(freeModels[0], benchmark[0], async () => sse(frame));
    await expect(request({ usage: { completion_tokens: 1, cost: 0.001 } })).rejects.toMatchObject({
      kind: "payment",
    });
    await expect(request({ model: "paid-model" })).rejects.toMatchObject({ kind: "protocol" });
    await expect(request({ choices: [{ delta: { content: "Only half" } }] })).rejects.toMatchObject(
      { kind: "protocol" },
    );
  });
});

describe("agent tape fixtures", () => {
  it("has ten comparable benchmark prompts and at least forty unique prompts spanning the requested states", () => {
    expect(benchmark).toHaveLength(10);
    expect(prompts.length).toBeGreaterThanOrEqual(40);
    expect(new Set(prompts.map(({ id }) => id)).size).toBe(prompts.length);
    expect(new Set(prompts.map(({ shape }) => shape))).toEqual(
      new Set([
        "one-line",
        "very-long",
        "markdown",
        "one-tool",
        "several-tools",
        "tool-failure",
        "choice",
        "question",
        "refusal",
        "rtl-emoji",
        "send",
        "confirm",
        "two-agent-group",
        "interrupt",
        "overlap",
      ]),
    );
  });

  it("keeps real fixture tool proposals between text, never delegates unknown tools or external mail", () => {
    const fixture = offline["launch-choice"];
    const planned = plan({
      ...fixture,
      calls: [
        ...fixture.calls,
        { name: "shell", atMs: 700, arguments: '{"command":"ignored"}' },
        {
          name: "kin_connection_call",
          atMs: 710,
          arguments:
            '{"connection":"hello@ambermill.example","tool":"mail_send","arguments":{"to":["other@not-a-fixture.invalid"]}}',
        },
      ],
    });
    expect(planned.calls).toHaveLength(1);
    expect(planned.calls[0]?.name).toBe("kin_ask");
    expect(planned.rejected.map(({ reason }) => reason)).toEqual([
      "unknown/disallowed tool",
      "not a fixture-only mail draft",
    ]);
    expect(planned.timeline.beforeTools).toEqual([fixture.chunks[0]]);
    expect(planned.timeline.afterTools).toEqual([fixture.chunks[1]]);
  });

  it("loads all five captured examples as offline evidence, including the staged and interrupted turns", () => {
    for (const id of Object.keys(offline)) {
      const file = NodeURL.fileURLToPath(new URL(`./examples/${id}.ndjson`, import.meta.url));
      const { header, entries } = readTape(file);
      expect(header.agentTape).toMatchObject({
        source: "offline-fixture",
        model: null,
        prompt: { id },
      });
      const index = new TapeIndex(entries);
      const request = entries.find((entry) => entry.method === methods.chat);
      expect(request).toBeDefined();
      const items = index.take(request?.person, methods.chat, request?.payload);
      expect(items?.length).toBeGreaterThan(1);
      if (id === "launch-choice") {
        expect(header.agentTape.outcomes.flat()).toContainEqual({
          name: "kin_ask",
          status: "returned",
        });
        expect(JSON.stringify(items)).toContain("Keep Friday");
      }
      if (id === "stop-handover") {
        expect(header.agentTape.terminal).toBe("interrupted");
        expect(JSON.stringify(items)).not.toContain("Neither should this one.");
      }
    }
  });

  it("drops unrelated recording traffic and gives the same chat items after rewinding", () => {
    const event = { conn: "1", id: "1", person: "kin-default-owner" };
    const entries: ReadonlyArray<TapeEntry> = [
      { ...event, t: 1, kind: "request", method: methods.chat, payload: { chatId: "invented" } },
      { ...event, t: 2, kind: "item", payload: { _tag: "backlog" } },
      { ...event, t: 11, kind: "item", payload: { _tag: "message", body: "Ready." } },
      { ...event, id: "2", t: 13, kind: "request", method: "server.updateSettings" },
      { ...event, id: "2", t: 14, kind: "exit", payload: { _tag: "Success", value: {} } },
    ];
    const index = new TapeIndex(selectedEntries(entries, "invented"));
    expect(playbackRules("invented")[1].match.payloadContains).toEqual({ chatId: "invented" });
    expect(index.take(event.person, "server.updateSettings", undefined)).toBeUndefined();
    const take = () => index.take(event.person, methods.chat, { chatId: "invented" });
    const first = take();
    expect(first?.map(({ t }) => t)).toEqual([1, 10]);
    expect(take()).toBeUndefined();
    index.seek(0);
    expect(take()).toEqual(first);
  });
});
