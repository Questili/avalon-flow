// @effect-diagnostics globalFetch:off nodeBuiltinImport:off - fixture responses; tests never use the network.
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { offline } from "./fixture.ts";
import { plan } from "./plan.ts";
import { benchmark, prompts, stressPrompts } from "./prompts.ts";
import { fixturePrompt, hostedModel, parseProposals } from "./provider.ts";
import { budgetAvailable } from "./ledger.ts";
import { methods, playbackRules, readTape, selectedEntries } from "./record.ts";
import { TapeIndex } from "../core/tape.ts";
import type { TapeEntry } from "../types.ts";

describe("signed-in recording boundary", () => {
  it("only allows one retry per prompt and stops at 200 reserved generations", () => {
    expect(() => budgetAvailable(["old", "one"], "one")).not.toThrow();
    expect(() => budgetAvailable(["old", "one", "one"], "one")).toThrow(/one-retry/);
    expect(() =>
      budgetAvailable(
        Array.from({ length: 200 }, () => "other"),
        "one",
      ),
    ).toThrow(/budget/);
    expect(hostedModel).toBe("openrouter/particle-ai/particle-1");
    expect(fixturePrompt(benchmark[0])).toContain("To PROPOSE");
  });

  it("preserves fragmented prose and proposals while removing only the directive line", () => {
    const result = parseProposals([
      { text: "Ready 🪴.\n@kin-t", atMs: 100 },
      { text: 'ools [{"name":"people_read","arguments":"{"}]\nLater.', atMs: 180 },
    ]);
    expect(result.chunks).toEqual([
      { text: "Ready 🪴.\n", atMs: 100 },
      { text: "Later.", atMs: 180 },
    ]);
    expect(result.calls).toEqual([{ name: "people_read", arguments: "{", atMs: 100 }]);
    expect(plan({ ...offline["one-line"], ...result }).rejected[0]?.reason).toBe(
      "malformed arguments",
    );
  });

  it("leaves malformed directive text and refusals visible", () => {
    const malformed = "@kin-tools [{broken\nI cannot access that.";
    const result = parseProposals([{ text: malformed, atMs: 10 }]);
    expect(result.chunks[0]?.text).toBe(malformed);
    expect(result.calls).toEqual([]);
    expect(result.proposalError).toMatch(/retained/);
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

  it("covers the complete paid-model corpus with a loadable recorded owner chat in each tape", () => {
    for (const prompt of [...prompts, ...stressPrompts]) {
      const file = NodeURL.fileURLToPath(new URL(`./hosted/${prompt.id}.ndjson`, import.meta.url));
      const { header, entries } = readTape(file);
      expect(header.agentTape).toMatchObject({ model: hostedModel, source: "hosted", prompt });
      const request = entries.find(({ method }) => method === methods.chat);
      expect(request).toBeDefined();
      expect(
        new TapeIndex(entries).take(request?.person, methods.chat, request?.payload)?.length,
      ).toBeGreaterThan(1);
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
