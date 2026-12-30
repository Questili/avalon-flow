import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OpenCodeRuntime } from "@t3tools/provider-opencode/server/OpenCodeRuntime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { OpenCodeSessionShaper } from "../../../../../../../packages/provider-opencode/src/server/adapter.ts";
import type { Answer, ProviderFake } from "../conformance.testkit.ts";
import { opencode } from "./opencode.ts";

export const openCodeFake = {
  driver: opencode.driver,
  models: ["fixture/standard", "fixture/unlisted"],
  open: ({ thread, cwd, environment }) =>
    Effect.gen(function* () {
      const shape = yield* (yield* OpenCodeSessionShaper)(ThreadId.make(thread), environment);
      let env: NodeJS.ProcessEnv = {};
      const start: OpenCodeRuntime["Service"]["connectToOpenCodeServer"] = (input) => {
        env = input.environment ?? {};
        return Effect.succeed({
          url: "http://fixture.invalid",
          version: "1.15.13",
          external: false,
          exitCode: null,
        });
      };
      yield* (shape?.connect(start) ?? start)({
        binaryPath: "opencode",
        directory: cwd,
        environment,
      });
      const action = (name: string) =>
        shape?.permission.findLast(
          (rule) =>
            rule.permission === "*" ||
            rule.permission === name ||
            (rule.permission.endsWith("*") && name.startsWith(rule.permission.slice(0, -1))),
        )?.action;
      const ask = (permission: string, ...patterns: string[]): Effect.Effect<Answer> => {
        if (!shape) return Effect.succeed("person" as const);
        return shape
          .answer({
            id: "req",
            sessionID: "native",
            permission,
            patterns,
            always: [],
            metadata: {},
          })
          .pipe(
            Effect.map(({ reply, message }) =>
              reply === "once" ? ("allowed" as const) : { refused: message },
            ),
          );
      };
      const outsideServers = shape?.includeUserServers !== false;
      const mounted = action("t3-code_tool_call") === "allow";
      return {
        changed: shape !== undefined,
        instructions: shape?.system,
        avalonToolsMounted: mounted,
        holdsBack: opencode.lookup === "avalon",
        deferredFindable: mounted,
        personalConfig:
          env.HOME === environment.HOME || env.OPENCODE_DISABLE_PROJECT_CONFIG !== "1",
        outsideServers,
        // The SDK adds servers to the connection, not to individual threads.
        starts: Effect.succeed({
          start: outsideServers,
          resume: outsideServers,
          fork: outsideServers,
        }),
        builtins: ["bash", "read", "edit", "webfetch"].some((name) => action(name) !== "deny"),
        webSearch: action("websearch") === "ask",
        shell: { path: env.PATH, agentName: env.AVALON_AGENT_NAME, variables: Object.keys(env) },
        askShell: ask("bash", "gh pr list"),
        askRead: ask("read", "memory.md"),
        action,
        ask,
      };
    }).pipe(Effect.provide(opencode.install(Layer.empty)), Effect.scoped, Effect.orDie),
} satisfies ProviderFake;
