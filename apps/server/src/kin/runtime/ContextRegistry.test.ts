import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  ContextRegistry,
  ContextRegistryError,
  makeContextRegistry,
  type ContextProvider,
} from "./ContextRegistry.ts";

interface TestCtx {
  readonly orgId: string;
  readonly viewer: string;
}

describe("ContextRegistry", () => {
  it.effect("strictly omits providers whose requiredScopes are not a subset of allowedScopes", () =>
    Effect.gen(function* () {
      let secretExecuted = false;
      const registry = yield* makeContextRegistry<TestCtx>([
        {
          id: "core",
          priority: 10,
          staticPrefix: () => Effect.succeed("Core rules."),
          tools: () => [{ name: "kin_status", description: "Read status" }],
        },
        {
          id: "money",
          priority: 20,
          requiredScopes: ["money:read", "owner"],
          staticPrefix: () =>
            Effect.sync(() => {
              secretExecuted = true;
              return "Sensitive ledger figures.";
            }),
          dynamicSlice: () =>
            Effect.sync(() => {
              secretExecuted = true;
              return "Unpaid invoice #42.";
            }),
          tools: () => {
            secretExecuted = true;
            return [{ name: "kin_ledger_read", description: "Read ledger" }];
          },
        },
        {
          id: "work",
          priority: 15,
          requiredScopes: ["work:read"],
          staticPrefix: () => Effect.succeed("Work rules."),
          dynamicSlice: (ctx) => Effect.succeed(`Open tasks for ${ctx.viewer}.`),
          tools: () => [{ name: "kin_tasks_list", description: "List tasks" }],
        },
      ]);

      const partial = yield* registry.assemble({
        context: { orgId: "org-1", viewer: "alice" },
        allowedScopes: ["work:read", "money:read"],
        maxStaticChars: 2_000,
        maxDynamicChars: 2_000,
      });

      assert.isFalse(secretExecuted);
      assert.deepStrictEqual(partial.admittedProviderIds, ["core", "work"]);
      assert.deepStrictEqual(partial.omittedProviderIds, ["money"]);
      assert.isFalse(partial.staticPrefix.includes("Sensitive"));
      assert.isFalse(partial.dynamicSlice.includes("Unpaid"));
      assert.deepStrictEqual(
        partial.tools.map((tool) => tool.name),
        ["kin_status", "kin_tasks_list"],
      );

      // Empty allowedScopes admits only unscoped providers (fail-closed).
      const empty = yield* registry.assemble({
        context: { orgId: "org-1", viewer: "guest" },
        allowedScopes: [],
        maxStaticChars: 2_000,
        maxDynamicChars: 2_000,
      });
      assert.deepStrictEqual(empty.admittedProviderIds, ["core"]);
      assert.deepStrictEqual(empty.omittedProviderIds, ["work", "money"]);
    }),
  );

  it.effect(
    "produces byte-identical staticPrefix, dynamicSlice, and tool lists across registration orders",
    () =>
      Effect.gen(function* () {
        const providers: ReadonlyArray<ContextProvider<TestCtx>> = [
          {
            id: "zeta",
            priority: 20,
            staticPrefix: () => Effect.succeed("Zeta static."),
            dynamicSlice: () => Effect.succeed("Zeta dynamic."),
            tools: () => [{ name: "z_tool", description: "Z tool" }],
          },
          {
            id: "alpha",
            priority: 20,
            staticPrefix: () => Effect.succeed("Alpha static."),
            dynamicSlice: () => Effect.succeed("Alpha dynamic."),
            tools: () => [{ name: "a_tool", description: "A tool" }],
          },
          {
            id: "identity",
            priority: 1,
            staticPrefix: () => Effect.succeed("Identity static."),
            dynamicSlice: () => Effect.succeed("Identity dynamic."),
            tools: () => [{ name: "m_tool", description: "M tool" }],
          },
        ];

        const regA = yield* makeContextRegistry(providers);
        const regB = yield* makeContextRegistry([...providers].toReversed());
        const regC = yield* makeContextRegistry([providers[1]!, providers[2]!, providers[0]!]);

        const input = {
          context: { orgId: "org-1", viewer: "owner" },
          allowedScopes: [],
          maxStaticChars: 4_000,
          maxDynamicChars: 4_000,
        };

        const outA = yield* regA.assemble(input);
        const outB = yield* regB.assemble(input);
        const outC = yield* regC.assemble(input);

        assert.strictEqual(outA.staticPrefix, outB.staticPrefix);
        assert.strictEqual(outA.staticPrefix, outC.staticPrefix);
        assert.strictEqual(outA.dynamicSlice, outB.dynamicSlice);
        assert.strictEqual(outA.dynamicSlice, outC.dynamicSlice);
        assert.deepStrictEqual(outA.tools, outB.tools);
        assert.deepStrictEqual(outA.tools, outC.tools);
        assert.deepStrictEqual(outA.admittedProviderIds, ["identity", "alpha", "zeta"]);
        assert.deepStrictEqual(
          outA.tools.map((tool) => tool.name),
          ["a_tool", "m_tool", "z_tool"],
        );
      }),
  );

  it.effect("enforces explicit character budgets with deterministic section attribution", () =>
    Effect.gen(function* () {
      const registry = yield* makeContextRegistry<TestCtx>([
        {
          id: "first",
          priority: 10,
          staticPrefix: () => Effect.succeed("A".repeat(40)),
          dynamicSlice: () => Effect.succeed("D".repeat(30)),
        },
        {
          id: "second",
          priority: 20,
          staticPrefix: () => Effect.succeed("B".repeat(40)),
          dynamicSlice: () => Effect.succeed("E".repeat(30)),
        },
      ]);

      const assembled = yield* registry.assemble({
        context: { orgId: "org-1", viewer: "owner" },
        allowedScopes: [],
        maxStaticChars: 60,
        maxDynamicChars: 40,
      });

      assert.isTrue(assembled.staticTruncated);
      assert.isAtMost(assembled.staticPrefix.length, 60);
      assert.isTrue(assembled.staticPrefix.startsWith("## first\n"));
      assert.strictEqual(assembled.staticSections[0]?.providerId, "first");
      assert.isFalse(assembled.staticSections[0]?.truncated);
      assert.strictEqual(assembled.staticSections[1]?.providerId, "second");
      assert.isTrue(assembled.staticSections[1]?.truncated);

      assert.isTrue(assembled.dynamicTruncated);
      assert.isAtMost(assembled.dynamicSlice.length, 40);
      assert.strictEqual(assembled.dynamicSections.length, 1);
      assert.strictEqual(assembled.dynamicSections[0]?.providerId, "first");
    }),
  );

  it.effect("deduplicates tools deterministically by canonical provider priority then id", () =>
    Effect.gen(function* () {
      const lowPriority: ContextProvider<TestCtx> = {
        id: "fallback",
        priority: 50,
        tools: () => [
          { name: "kin_search", description: "Fallback search" },
          { name: "kin_archive", description: "Archive item" },
        ],
      };
      const highPriority: ContextProvider<TestCtx> = {
        id: "primary",
        priority: 10,
        tools: () => [{ name: "kin_search", description: "Primary search", alwaysLoaded: true }],
      };

      const regForward = yield* makeContextRegistry([lowPriority, highPriority]);
      const regReverse = yield* makeContextRegistry([highPriority, lowPriority]);

      const input = {
        context: { orgId: "org-1", viewer: "owner" },
        allowedScopes: [],
        maxStaticChars: 1_000,
        maxDynamicChars: 1_000,
      };

      const outForward = yield* regForward.assemble(input);
      const outReverse = yield* regReverse.assemble(input);

      assert.deepStrictEqual(outForward.tools, outReverse.tools);
      assert.deepStrictEqual(outForward.tools, [
        { name: "kin_archive", description: "Archive item" },
        { name: "kin_search", description: "Primary search", alwaysLoaded: true },
      ]);
    }),
  );

  it.effect("rejects duplicate provider ids and negative budgets with ContextRegistryError", () =>
    Effect.gen(function* () {
      const registry = yield* makeContextRegistry<TestCtx>([{ id: "core", priority: 1 }]);
      const dupErr = yield* Effect.flip(registry.register({ id: "core", priority: 2 }));
      assert.instanceOf(dupErr, ContextRegistryError);
      assert.strictEqual(dupErr.providerId, "core");

      const budgetErr = yield* Effect.flip(
        registry.assemble({
          context: { orgId: "org-1", viewer: "owner" },
          allowedScopes: [],
          maxStaticChars: -1,
          maxDynamicChars: 100,
        }),
      );
      assert.instanceOf(budgetErr, ContextRegistryError);

      const svcRegistry = yield* makeContextRegistry([{ id: "core", priority: 1 }]);
      const listed = yield* Effect.gen(function* () {
        const svc = yield* ContextRegistry;
        return yield* svc.list();
      }).pipe(Effect.provideService(ContextRegistry, svcRegistry));
      assert.deepStrictEqual(listed, ["core"]);
    }),
  );
});
