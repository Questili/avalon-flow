import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  AgentScope,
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
        cwd: "/var/lib/kin-agent/work/thread-1",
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
      command: "/opt/kin-agent/node",
      args: [
        "/opt/kin-agent/client.ts",
        "--request-file",
        "/tmp/kin run/req-1.json",
        "--socket",
        "/run/kin-agent/runner.sock",
      ],
    });
    expect(script).toContain("'/opt/kin-agent/node'");
    expect(script).toContain("'--request-file'");
    expect(script).toContain("'/tmp/kin run/req-1.json'");
  });
});
