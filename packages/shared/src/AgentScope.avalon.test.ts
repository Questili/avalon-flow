import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  AgentScope,
  agentFenceFolderId,
  agentFenceLabel,
  agentScopeLauncherScript,
  type AgentFenceBackend,
} from "./AgentScope.ts";

describe("AgentScope fence seam", () => {
  it.effect("default AgentScope leaves command unchanged when cwd and fence are supplied", () =>
    Effect.gen(function* () {
      const scope = AgentScope.defaultValue();
      const result = yield* scope.wrap({
        command: "/usr/bin/env",
        args: ["true"],
        name: "test",
        threadId: "thread-1",
        cwd: "/var/lib/avalon-agent/work/thread-1",
        fence: {
          thread: "thread-1",
          run: "run-1",
          provider: "none",
          internet: { mode: "full", trusted: [] },
        },
      });
      expect(result).toEqual({ command: "/usr/bin/env", args: ["true"] });
    }),
  );

  it("formats backend labels by guarantee name", () => {
    const cases: ReadonlyArray<readonly [AgentFenceBackend, string | undefined, string]> = [
      ["linux-runner", undefined, "Agent fence: on (separate user and sandbox)"],
      ["local-sandbox", undefined, "fence only (same user)"],
      ["none", "run setup.sh as administrator", "off: run setup.sh as administrator"],
      ["none", undefined, "off"],
    ];
    for (const [backend, reason, expected] of cases) {
      expect(agentFenceLabel(backend, reason)).toBe(expected);
    }
  });

  it("builds a launcher script preserving --request-file args safely", () => {
    const script = agentScopeLauncherScript({
      command: "/opt/avalon-agent/node",
      args: [
        "/opt/avalon-agent/client.ts",
        "--request-file",
        "/tmp/avalon run/req-1.json",
        "--socket",
        "/run/avalon-agent/runner.sock",
      ],
    });
    expect(script).toContain("'/opt/avalon-agent/node'");
    expect(script).toContain("'--request-file'");
    expect(script).toContain("'/tmp/avalon run/req-1.json'");
  });

  it("derives valid, stable, distinct folder-safe fence ids for every real thread id shape", () => {
    const safePattern = /^[a-z0-9-]{1,64}$/;
    const realShapes = [
      `mcp:launch:${"a".repeat(64)}`,
      "thread:delegated-task:command%3Amcp%3Aa1%3Adelegate-task%3Ab2%3Avery-long-suffix-over-64-chars",
      "550e8400-e29b-41d4-a716-446655440000",
      `${STORED_ID.prefix}lead`,
      `${STORED_ID.host}zoya`,
      "shared:finance:group",
    ];
    const derived = new Set<string>();
    for (const raw of realShapes) {
      const first = agentFenceFolderId(raw, "t");
      const second = agentFenceFolderId(raw, "t");
      expect(first).toMatch(safePattern);
      expect(first).toBe(second);
      expect(first.startsWith("t-")).toBe(true);
      derived.add(first);
    }
    expect(derived.size).toBe(realShapes.length);
    expect(agentFenceFolderId("run:1", "r")).toMatch(/^r-[0-9a-f]{32}$/);
    expect(() => agentFenceFolderId("   ", "t")).toThrow(/non-empty/i);
  });

  it("gives ids that differ only by surrounding spaces their own folders", () => {
    expect(agentFenceFolderId(` ${STORED_ID.prefix}lead`, "t")).not.toBe(
      agentFenceFolderId(`${STORED_ID.prefix}lead`, "t"),
    );
    expect(agentFenceFolderId("run:1 ", "r")).not.toBe(agentFenceFolderId("run:1", "r"));
  });
});
