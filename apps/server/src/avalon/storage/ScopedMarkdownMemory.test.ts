// oxlint-disable effecttsgo/node-builtin-import -- tests create temporary directories for the backing BlobStore.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as BlobStore from "./BlobStore.ts";
import * as ScopedMarkdownMemory from "./ScopedMarkdownMemory.ts";

const withMemoryEnv = <A, E>(
  fn: (ctx: {
    readonly store: BlobStore.BlobStore["Service"];
    readonly memory: ScopedMarkdownMemory.ScopedMarkdownMemory["Service"];
  }) => Effect.Effect<A, E>,
) =>
  Effect.acquireUseRelease(
    Effect.promise(() =>
      NodeFS.promises.mkdtemp(NodePath.join(NodeOS.tmpdir(), "avalon-scoped-md-")),
    ),
    (rootDir) => {
      const blobLayer = BlobStore.layer(rootDir);
      const combinedLayer = Layer.merge(
        blobLayer,
        ScopedMarkdownMemory.layer.pipe(Layer.provide(blobLayer)),
      );
      return Effect.gen(function* () {
        const store = yield* BlobStore.BlobStore;
        const memory = yield* ScopedMarkdownMemory.ScopedMarkdownMemory;
        return yield* fn({ store, memory });
      }).pipe(Effect.provide(combinedLayer));
    },
    (rootDir) =>
      Effect.promise(() =>
        NodeFS.promises.rm(rootDir, { recursive: true, force: true }).catch(() => undefined),
      ),
  );

describe("ScopedMarkdownMemory", () => {
  it.effect(
    "enforces Hermes caps on MEMORY.md and USER.md (UTF-16 code units) and 256 KB caps on RULES.md and journals",
    () =>
      withMemoryEnv(({ memory }) =>
        Effect.gen(function* () {
          const exactMemory = "a".repeat(ScopedMarkdownMemory.MEMORY_SLOT_CHARS);
          const okMemory = yield* memory.putMarkdown({
            scopeId: "org:acme",
            path: "MEMORY.md",
            content: exactMemory,
          });
          assert.isTrue(okMemory.created);

          const exactEmojiMemory = "😀".repeat(ScopedMarkdownMemory.MEMORY_SLOT_CHARS / 2);
          yield* memory.putMarkdown({
            scopeId: "org:acme",
            path: "MEMORY.md",
            content: exactEmojiMemory,
          });

          const overEmojiMemory = yield* Effect.flip(
            memory.putMarkdown({
              scopeId: "org:acme",
              path: "MEMORY.md",
              content: exactEmojiMemory + "a",
            }),
          );
          assert.instanceOf(overEmojiMemory, ScopedMarkdownMemory.MarkdownSlotCapExceededError);
          assert.strictEqual(
            overEmojiMemory.actualChars,
            ScopedMarkdownMemory.MEMORY_SLOT_CHARS + 1,
          );

          const overMemory = yield* Effect.flip(
            memory.putMarkdown({
              scopeId: "org:acme",
              path: "MEMORY.md",
              content: "a".repeat(ScopedMarkdownMemory.MEMORY_SLOT_CHARS + 1),
            }),
          );
          assert.instanceOf(overMemory, ScopedMarkdownMemory.MarkdownSlotCapExceededError);
          assert.strictEqual(overMemory.actualChars, ScopedMarkdownMemory.MEMORY_SLOT_CHARS + 1);
          assert.strictEqual(overMemory.limitChars, ScopedMarkdownMemory.MEMORY_SLOT_CHARS);

          const exactUser = "u".repeat(ScopedMarkdownMemory.USER_SLOT_CHARS);
          const okUser = yield* memory.putMarkdown({
            scopeId: "private:alice",
            path: "USER.md",
            content: exactUser,
          });
          assert.isTrue(okUser.created);

          const overUser = yield* Effect.flip(
            memory.putMarkdown({
              scopeId: "private:alice",
              path: "USER.md",
              content: "u".repeat(ScopedMarkdownMemory.USER_SLOT_CHARS + 1),
            }),
          );
          assert.instanceOf(overUser, ScopedMarkdownMemory.MarkdownSlotCapExceededError);
          assert.strictEqual(overUser.actualChars, ScopedMarkdownMemory.USER_SLOT_CHARS + 1);
          assert.strictEqual(overUser.limitChars, ScopedMarkdownMemory.USER_SLOT_CHARS);

          const nonPrivateUser = yield* Effect.flip(
            memory.putMarkdown({
              scopeId: "team:eng",
              path: "USER.md",
              content: "not allowed",
            }),
          );
          assert.instanceOf(nonPrivateUser, ScopedMarkdownMemory.MarkdownInvalidSlotError);
          assert.strictEqual(nonPrivateUser.reason, "user_slot_requires_private_scope");

          const largeJournal = "# Daily Log\n" + "x".repeat(5_000);
          const okJournal = yield* memory.putMarkdown({
            scopeId: "team:eng",
            path: "journal/2026-12-11.md",
            content: largeJournal,
          });
          assert.isAbove(okJournal.bytes, 5_000);

          const overJournal = yield* Effect.flip(
            memory.putMarkdown({
              scopeId: "team:eng",
              path: "journal/2026-12-11.md",
              content: "x".repeat(ScopedMarkdownMemory.LARGE_SLOT_CHARS + 1),
            }),
          );
          assert.instanceOf(overJournal, ScopedMarkdownMemory.MarkdownSlotCapExceededError);
          assert.strictEqual(overJournal.limitChars, ScopedMarkdownMemory.LARGE_SLOT_CHARS);

          const largeRules = "# Rules\n" + "r".repeat(4_000);
          const okRules = yield* memory.putMarkdown({
            scopeId: "org:acme",
            path: "RULES.md",
            content: largeRules,
          });
          assert.isAbove(okRules.bytes, 4_000);

          const overRules = yield* Effect.flip(
            memory.putMarkdown({
              scopeId: "org:acme",
              path: "RULES.md",
              content: "r".repeat(ScopedMarkdownMemory.LARGE_SLOT_CHARS + 1),
            }),
          );
          assert.instanceOf(overRules, ScopedMarkdownMemory.MarkdownSlotCapExceededError);
          assert.strictEqual(overRules.limitChars, ScopedMarkdownMemory.LARGE_SLOT_CHARS);

          const badDate = yield* Effect.flip(
            memory.putMarkdown({
              scopeId: "org:acme",
              path: "journal/2026-02-30.md",
              content: "invalid date",
            }),
          );
          assert.instanceOf(badDate, ScopedMarkdownMemory.MarkdownInvalidSlotError);
          assert.strictEqual(badDate.reason, "invalid_journal_date");

          const badSlot = yield* Effect.flip(
            memory.putMarkdown({
              scopeId: "org:acme",
              path: "notes.md",
              content: "unsupported",
            }),
          );
          assert.instanceOf(badSlot, ScopedMarkdownMemory.MarkdownInvalidSlotError);
          assert.strictEqual(badSlot.reason, "unsupported_slot");
        }),
      ),
  );
});
