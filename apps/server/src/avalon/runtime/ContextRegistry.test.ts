import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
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
          requiredScopes: [],
          entries: () => Effect.succeed([{ text: "Core rules.", bucket: "static" }]),
        },
        {
          id: "money",
          priority: 20,
          requiredScopes: ["money:read", "owner"],
          entries: () =>
            Effect.sync(() => {
              secretExecuted = true;
              return [{ text: "Sensitive ledger figures.", bucket: "dynamic" }];
            }),
        },
        {
          id: "work",
          priority: 15,
          requiredScopes: ["work:read"],
          entries: (ctx) =>
            Effect.succeed([{ text: `Open tasks for ${ctx.viewer}.`, bucket: "dynamic" }]),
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
      assert.deepStrictEqual(partial.failedProviderIds, []);
      assert.isFalse(partial.entries.some((entry) => entry.text.includes("Sensitive")));

      // Empty allowedScopes admits only public (requiredScopes: []) providers (fail-closed).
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
    "rejects invalid provider ids, non-finite priorities, duplicates, and negative budgets",
    () =>
      Effect.gen(function* () {
        const registry = yield* makeContextRegistry<TestCtx>([
          { id: "core", priority: 1, requiredScopes: [] },
        ]);

        const dupErr = yield* Effect.flip(
          registry.register({ id: "core", priority: 2, requiredScopes: [] }),
        );
        assert.instanceOf(dupErr, ContextRegistryError);
        assert.strictEqual(dupErr.providerId, "core");

        for (const badId of ["", "Bad Upper", "a/b", "has space", "foo:bar"]) {
          const idErr = yield* Effect.flip(
            registry.register({ id: badId, priority: 1, requiredScopes: [] }),
          );
          assert.instanceOf(idErr, ContextRegistryError);
        }

        for (const badPriority of [
          Number.NaN,
          Number.POSITIVE_INFINITY,
          Number.NEGATIVE_INFINITY,
        ]) {
          const prioErr = yield* Effect.flip(
            registry.register({ id: "valid-id", priority: badPriority, requiredScopes: [] }),
          );
          assert.instanceOf(prioErr, ContextRegistryError);
        }

        const budgetErr = yield* Effect.flip(
          registry.assemble({
            context: { orgId: "org-1", viewer: "owner" },
            allowedScopes: [],
            maxStaticChars: -1,
            maxDynamicChars: 100,
          }),
        );
        assert.instanceOf(budgetErr, ContextRegistryError);
      }),
  );

  it.effect(
    "assembles structured entries with deterministic order, independent bucket budgets, and fault isolation",
    () =>
      Effect.gen(function* () {
        interface EntryMeta {
          readonly kind: string;
        }
        const providers: ReadonlyArray<ContextProvider<TestCtx, string, never, EntryMeta>> = [
          {
            id: "late.dynamic",
            priority: 30,
            requiredScopes: [],
            entries: () =>
              Effect.succeed([
                { text: "🚀".repeat(10), bucket: "dynamic", meta: { kind: "emoji" } },
              ]),
          },
          {
            id: "flaky.optional",
            priority: 20,
            requiredScopes: [],
            entries: () => Effect.fail("optional entry error"),
          },
          {
            id: "early.static",
            priority: 10,
            requiredScopes: [],
            entries: () =>
              Effect.succeed([
                { text: "Static heading", bucket: "static", meta: { kind: "heading" } },
                { text: "Static body", bucket: "static", meta: { kind: "body" } },
              ]),
          },
          {
            id: "secret.owner",
            priority: 5,
            requiredScopes: ["owner"],
            entries: () =>
              Effect.succeed([
                { text: "Owner secret", bucket: "static", meta: { kind: "secret" } },
              ]),
          },
        ];

        const regA = yield* makeContextRegistry(providers);
        const regB = yield* makeContextRegistry([...providers].toReversed());

        const outA = yield* regA.assemble({
          context: { orgId: "org-1", viewer: "alice" },
          allowedScopes: [],
          maxStaticChars: 100,
          maxDynamicChars: 5,
        });
        const outB = yield* regB.assemble({
          context: { orgId: "org-1", viewer: "alice" },
          allowedScopes: [],
          maxStaticChars: 100,
          maxDynamicChars: 5,
        });

        assert.deepStrictEqual(outA, outB);
        assert.deepStrictEqual(outA.omittedProviderIds, ["secret.owner"]);
        assert.deepStrictEqual(outA.failedProviderIds, ["flaky.optional"]);
        assert.deepStrictEqual(
          outA.entries.map((entry) => ({
            providerId: entry.providerId,
            bucket: entry.bucket,
            truncated: entry.truncated,
            kind: entry.meta?.kind,
          })),
          [
            { providerId: "early.static", bucket: "static", truncated: false, kind: "heading" },
            { providerId: "early.static", bucket: "static", truncated: false, kind: "body" },
            { providerId: "late.dynamic", bucket: "dynamic", truncated: true, kind: "emoji" },
          ],
        );
        assert.isAtMost(outA.entries[2]!.text.length, 5);
        assert.isTrue(outA.entries[2]!.text.isWellFormed());

        // Required structured entry provider failure propagates.
        const requiredReg = yield* makeContextRegistry<TestCtx, string, never, EntryMeta>([
          {
            id: "must.succeed",
            priority: 1,
            requiredScopes: [],
            required: true,
            entries: () => Effect.fail("fatal entry failure"),
          },
        ]);
        const fatal = yield* Effect.flip(
          requiredReg.assemble({
            context: { orgId: "org-1", viewer: "alice" },
            allowedScopes: [],
            maxStaticChars: 100,
            maxDynamicChars: 100,
          }),
        );
        assert.strictEqual(fatal, "fatal entry failure");
      }),
  );
});
