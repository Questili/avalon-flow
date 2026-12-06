// @effect-diagnostics nodeBuiltinImport:off globalFetch:off - drives the stub over HTTP and checks the panel's pure helpers.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";

import { assert, describe, it } from "@effect/vitest";

import { methodsWithFaults } from "../core/methods.ts";
import { profiles } from "../synth/profiles.ts";
import { METHODS_FIXTURE, methodsFromContracts } from "./methods.ts";
import { allowedOrigin, panelAsset, standalonePanel } from "./serve.ts";
import {
  actionChips,
  buildRule,
  controlAddress,
  coverage,
  describeAction,
  eventMatches,
  fuzzy,
  groupScenarios,
  nearestStop,
  rankMethods,
  ruleDraftFromEvent,
} from "./static/logic.js";
import { globMatches, payloadMatches, startStub } from "./stub-server.ts";
import type { CatalogueEntry, ScenarioSummary, SimEvent, SimMethod, SimState } from "../types.ts";

const methods: Array<SimMethod> = JSON.parse(NodeFS.readFileSync(METHODS_FIXTURE, "utf8"));

describe("method list", () => {
  it("matches the contracts, so a renamed or added RPC shows up as a failing test", () => {
    assert.deepStrictEqual(methodsFromContracts(), methods);
    assert.ok(methods.some((one) => one.method === "kin.chat.subscribe" && one.stream));
    assert.ok(
      methods.some((one) => one.method === "kin.chats.mute" && one.errors.includes("KinChatError")),
    );
  });
});

describe("finding a method", () => {
  it("ranks a direct hit at a segment start first and marks the matched letters", () => {
    const [first] = rankMethods(methods, "chat.sub");
    assert.strictEqual(first?.method, "kin.chat.subscribe");
    assert.deepStrictEqual(first?.marks, [4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it("accepts letters spread across the name", () => {
    assert.ok(fuzzy("kcs", "kin.chat.subscribe") !== null);
    assert.strictEqual(fuzzy("zzz", "kin.chat.subscribe"), null);
  });

  it("offers a glob as its own first choice with a count", () => {
    const [first, second] = rankMethods(methods, "kin.chat.*");
    assert.strictEqual(first?.glob, true);
    assert.ok((first?.count ?? 0) > 3);
    assert.ok(second?.method.startsWith("kin.chat."));
  });
});

describe("rule chips", () => {
  it("offers each declared error, and stream actions only on streams", () => {
    const mute = methodsWithFaults().find((one) => one.method === "kin.chats.mute")!;
    const chips = actionChips({ ...mute, marks: [] });
    const declared = chips.find((chip) => chip.label === "KinChatError");
    assert.deepStrictEqual(declared?.action, {
      kind: "fail",
      error: mute.errorExamples?.KinChatError,
    });
    assert.ok(!chips.some((chip) => chip.group === "Stream"));
    const stream = actionChips({
      ...methods.find((one) => one.method === "kin.chat.subscribe")!,
      marks: [],
    });
    assert.ok(stream.some((chip) => chip.action.kind === "pace"));
    assert.ok(stream.some((chip) => chip.action.kind === "cut"));
    assert.deepStrictEqual(
      stream.flatMap(({ action }) => (action.kind === "synth" ? [action.profile] : [])),
      profiles,
    );
    assert.deepStrictEqual(
      stream.filter((chip) => chip.group === "Synthetic").map((chip) => chip.label),
      [
        "Empty",
        "One",
        "Typical",
        "Many",
        "Huge",
        "Long text",
        "Right-to-left",
        "Bidirectional text",
        "CJK text",
        "Zero-width text",
        "Past due",
        "Far future",
        "Midnight",
        "DST gap",
        "DST fold",
        "Zero amounts",
        "Negative amounts",
        "Large amounts",
        "Missing optionals",
        "Emoji",
        "All optionals",
        "Boundaries",
        "Each error",
        "From tape",
      ],
    );
  });

  it("builds the spec's rule shape, leaving out what was not chosen", () => {
    const rule = buildRule({ method: "kin.chat.*", action: { kind: "hang" }, id: "r1" });
    assert.deepStrictEqual(rule, {
      id: "r1",
      match: { method: "kin.chat.*" },
      action: { kind: "hang" },
    });
    const full = buildRule({
      method: "kin.chats.mute",
      action: { kind: "delay", ms: 3000 },
      person: "Meera Iyer",
      times: 1,
      payloadContains: { chatId: "c-finance" },
      id: "r2",
    });
    assert.deepStrictEqual(full.match, {
      method: "kin.chats.mute",
      person: "Meera Iyer",
      payloadContains: { chatId: "c-finance" },
    });
    assert.strictEqual(full.times, 1);
    assert.strictEqual(describeAction({ kind: "delay", ms: 3000 }), "wait 3 s");
    assert.strictEqual(
      describeAction({ kind: "fail", error: { _tag: "KinChatError" } }),
      "fail KinChatError",
    );
  });

  it("drafts a rule from a traffic line with the request's payload", () => {
    const event: SimEvent = {
      seq: 1,
      at: 0,
      kind: "exit",
      method: "kin.chats.mute",
      person: "Dev Malhotra",
    };
    assert.deepStrictEqual(ruleDraftFromEvent(event, { chatId: "c1" }), {
      method: "kin.chats.mute",
      person: "Dev Malhotra",
      payloadContains: { chatId: "c1" },
    });
  });
});

describe("traffic filter", () => {
  const event: SimEvent = {
    seq: 1,
    at: 0,
    kind: "request",
    method: "kin.chat.history",
    person: "Rhea Kapoor",
  };
  it("matches every word, excludes -words and hidden kinds", () => {
    assert.ok(eventMatches(event, "chat rhea", new Set()));
    assert.ok(!eventMatches(event, "chat -history", new Set()));
    assert.ok(!eventMatches(event, "", new Set(["request"])));
  });
});

describe("scenarios and coverage", () => {
  const catalogue: Array<CatalogueEntry> = [
    {
      id: "web.a.empty",
      surface: "web",
      screen: "A",
      reach: "/",
      state: "empty",
      roles: ["owner"],
      source: "a:1",
      cause: "x",
    },
    {
      id: "web.a.failed",
      surface: "web",
      screen: "A",
      reach: "/",
      state: "failed:network",
      roles: ["owner"],
      source: "a:1",
      cause: "x",
    },
    {
      id: "web.b.one",
      surface: "web",
      screen: "B",
      reach: "/",
      state: "one",
      roles: ["owner"],
      source: "b:1",
      cause: "x",
    },
  ];
  const scenarios: Array<ScenarioSummary> = [
    { id: "a.empty", title: "A with nothing", covers: ["web.a.empty"], as: "owner", open: {} },
    { id: "a.failed", title: "A fails", covers: ["web.a.failed"], as: "teammate", open: {} },
  ];

  it("groups by area and filters by state kind", () => {
    const groups = groupScenarios(scenarios, catalogue, "", "failed");
    assert.deepStrictEqual(
      groups.map((group) => [group.area, group.items.map((one) => one.id)]),
      [["a", ["a.failed"]]],
    );
    assert.strictEqual(groupScenarios(scenarios, catalogue, "nothing", "").at(0)?.items.length, 1);
  });

  it("counts total, covered and seen", () => {
    const numbers = coverage(catalogue, scenarios, ["a.empty"]);
    assert.deepStrictEqual([numbers.total, numbers.covered, numbers.seen], [3, 2, 1]);
    assert.deepStrictEqual(
      numbers.uncovered.map((entry) => entry.id),
      ["web.b.one"],
    );
  });
});

describe("addresses and clock", () => {
  it("takes ?control= first, then the page's origin, then the last one used", () => {
    assert.strictEqual(
      controlAddress(
        { search: "?control=http://127.0.0.1:9/", protocol: "file:", origin: "null" },
        null,
      ),
      "http://127.0.0.1:9",
    );
    assert.strictEqual(
      controlAddress({ search: "", protocol: "http:", origin: "http://127.0.0.1:7" }, "http://x"),
      "http://127.0.0.1:7",
    );
    assert.strictEqual(
      controlAddress({ search: "", protocol: "file:", origin: "null" }, "http://127.0.0.1:5"),
      "http://127.0.0.1:5",
    );
  });

  it("snaps a scale to the nearest stop", () => {
    assert.strictEqual(nearestStop(0), 0);
    assert.strictEqual(nearestStop(0.12), 1);
    assert.strictEqual(nearestStop(1), 4);
  });
});

describe("serving the page", () => {
  it("inlines the stylesheet and every module into one page that parses", () => {
    const page = standalonePanel();
    assert.ok(!page.includes('src="main.js"'));
    assert.ok(!page.includes('href="panel.css"'));
    const script = /<script type="module">\n([\s\S]*)<\/script>/.exec(page)?.[1] ?? "";
    assert.ok(!/^\s*(import|export) /m.test(script));
    assert.doesNotThrow(() => new NodeVM.Script(`"use strict";\n${script}`));
    assert.strictEqual(panelAsset("/sim/panel/")?.body, page);
    assert.strictEqual(panelAsset("/sim/panelx"), undefined);
    assert.strictEqual(panelAsset("/sim/panel/../stub-server.ts"), undefined);
  });

  it("lets only loopback pages and file pages call the control API", () => {
    assert.strictEqual(allowedOrigin("null"), "null");
    assert.strictEqual(allowedOrigin("http://127.0.0.1:5173"), "http://127.0.0.1:5173");
    assert.strictEqual(allowedOrigin("http://localhost:3000"), "http://localhost:3000");
    assert.strictEqual(allowedOrigin("https://example.com"), undefined);
    assert.strictEqual(allowedOrigin(undefined), undefined);
  });
});

describe("stub control API", () => {
  it("matches globs and shallow payloads as the spec says", () => {
    assert.ok(globMatches("kin.chat.*", "kin.chat.subscribe"));
    assert.ok(!globMatches("kin.chat.*", "kin.chats.mute"));
    assert.ok(globMatches("*", "anything"));
    assert.ok(payloadMatches({ chatId: "c1" }, { chatId: "c1", muted: true }));
    assert.ok(!payloadMatches({ chatId: "c1" }, { chatId: "c2" }));
  });

  it("keeps rules, clock, connections and tapes, and counts rule hits", async () => {
    const stub = await startStub({ rate: 0 });
    const call = async (method: string, path: string, body?: unknown) => {
      const response = await fetch(`${stub.url}${path}`, {
        method,
        ...(body === undefined
          ? {}
          : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      });
      return {
        status: response.status,
        body: (await response.json()) as SimState & { error?: string },
      };
    };
    try {
      assert.strictEqual((await call("GET", "/sim/state")).body.mode, "live");
      await call("POST", "/sim/rules", {
        id: "all",
        match: { method: "*" },
        action: { kind: "delay", ms: 1 },
      });
      assert.strictEqual((await call("GET", "/sim/state")).body.mode, "shaped");
      const bad = await call("POST", "/sim/rules", { id: "x" });
      assert.strictEqual(bad.status, 400);
      assert.match(bad.body.error ?? "", /match.method/);
      stub.pump(5);
      assert.strictEqual((await call("GET", "/sim/state")).body.rules[0]?.hits, 5);
      await call("DELETE", "/sim/rules/all");
      assert.strictEqual((await call("GET", "/sim/state")).body.rules.length, 0);

      await call("POST", "/sim/clock", { scale: 0.1 });
      assert.strictEqual((await call("GET", "/sim/state")).body.clock.scale, 0.1);
      assert.strictEqual((await call("POST", "/sim/clock", { scale: -1 })).status, 400);

      await call("POST", "/sim/connection", { action: "offline", ms: 60_000 });
      const offline = (await call("GET", "/sim/state")).body;
      assert.strictEqual(offline.connections.length, 0);
      assert.strictEqual(typeof offline.offlineUntil, "number");
      await call("POST", "/sim/connection", { action: "online" });
      stub.pump(0);
      assert.strictEqual((await call("GET", "/sim/state")).body.connections.length, 3);

      const tape = NodePath.join(NodeOS.tmpdir(), `kin-sim-panel-test-${process.pid}.jsonl`);
      await call("POST", "/sim/tape/record", { action: "start", path: tape });
      stub.pump(3);
      await call("POST", "/sim/tape/record", { action: "stop" });
      const lines = NodeFS.readFileSync(tape, "utf8").trim().split("\n");
      assert.strictEqual(JSON.parse(lines[0]!).tape, 1);
      assert.ok(lines.length > 1);
      await call("POST", "/sim/tape/load", { path: tape });
      assert.strictEqual((await call("GET", "/sim/state")).body.mode, "taped");
      assert.strictEqual(
        (await call("POST", "/sim/tape/load", { path: `${tape}.missing` })).status,
        404,
      );
      NodeFS.rmSync(tape, { force: true });

      const missing = await call("GET", "/sim/nothing");
      assert.strictEqual(missing.status, 404);
    } finally {
      await stub.close();
    }
  });

  it("streams events as server-sent events", async () => {
    const stub = await startStub({ rate: 0 });
    const controller = new AbortController();
    try {
      const response = await fetch(`${stub.url}/sim/events`, { signal: controller.signal });
      assert.strictEqual(response.headers.get("content-type"), "text/event-stream");
      const reader = response.body!.getReader();
      stub.pump(1);
      let text = "";
      while (!text.includes('"kind":"request"'))
        text += new TextDecoder().decode((await reader.read()).value);
      const line = text.split("\n").find((one) => one.startsWith("data: {"))!;
      const event = JSON.parse(line.slice(6)) as SimEvent;
      assert.ok(event.seq > 0 && typeof event.at === "number");
    } finally {
      controller.abort();
      await stub.close();
    }
  });
});
