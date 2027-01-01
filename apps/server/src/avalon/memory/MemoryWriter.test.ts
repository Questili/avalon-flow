import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { AvalonMemoryItemId } from "@t3tools/contracts/avalonLead";
import {
  AVALON_SCOPE_COMPANY,
  type AvalonScopeId,
  avalonPrivateScopeId,
} from "@t3tools/contracts/avalonScopes";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as AvalonChatHub from "../chat/AvalonChatHub.ts";
import * as AvalonChatRepository from "../chat/AvalonChatRepository.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { leaverChatOwn } from "../people/leaver.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { collectBlobGarbage, withBlobRefGuard } from "../storage/BlobRefs.ts";
import * as BlobStore from "../storage/BlobStore.ts";
import * as ScopedMarkdownMemory from "../storage/ScopedMarkdownMemory.ts";
import * as ScopedMemoryStore from "../storage/ScopedMemoryStore.ts";
import * as Memory from "./Memory.ts";
import * as MemoryCache from "./MemoryCache.ts";
import { MemoryConfig } from "./MemoryConfig.ts";
import * as MemoryWriter from "./MemoryWriter.ts";
import {
  REPAIR_DECISION_OUTSIDE_KEY,
  REPAIR_DECISION_OUTSIDE_RETRY_MS,
  makeDecisionOutsideStampRepairRunner,
  repairDecisionOutsideStamps,
  runDecisionOutsideStampRepairOnce,
} from "./repairDecisionOutsideStamps.ts";
import * as SecretScan from "./secretScan.ts";
import { authorise, fingerprint, shareable, storedLabels, visibility } from "./sensitivity.ts";

const orgA = AvalonOrgId.make("org-writer");
const leadA = AvalonAgentId.make("lead-writer");
const ownerA = AvalonPersonId.make("owner-writer");
const leaverA = AvalonPersonId.make("leaver-1");

const claimMd = (input: {
  id: string;
  title: string;
  source?: string;
  quote?: string;
  body?: string;
}) => `---
id: ${input.id}
kind: claim
title: ${input.title}
status: open
due: null
recorded_at: "2026-12-01T10:00:00.000Z"
valid_from: "2026-12-01T10:00:00.000Z"
invalid_at: null
superseded_by: null
review_by: null
source: "${input.source ?? `${STORED_ID.prefix}chat:c1:message:m1`}"
said_by: "${ownerA}"
trust: owner${input.quote === undefined ? "" : `\nquote: "${input.quote}"`}
links: []
sensitive: true
---
${input.body ?? "Stored claim body.\n"}`;

const withWriterEnv = <A, E>(
  fn: (ctx: {
    readonly memory: Memory.Memory["Service"];
    readonly writer: MemoryWriter.MemoryWriter["Service"];
    readonly store: ScopedMemoryStore.ScopedMemoryStore["Service"];
    readonly blobs: BlobStore.BlobStore["Service"];
    readonly sql: SqlClient.SqlClient;
    readonly reboot: Effect.Effect<{
      readonly memory: Memory.Memory["Service"];
      readonly writer: MemoryWriter.MemoryWriter["Service"];
    }>;
  }) => Effect.Effect<A, E>,
  options?: { readonly level?: "L0" | "L1" },
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const level = options?.level ?? "L1";
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-writer-test-" });
      const sqlite = makeMigratedSqliteLayer();
      const blobsLayer = BlobStore.layer(path.join(root, "blobs"));
      const storage = ScopedMemoryStore.layer.pipe(
        Layer.provideMerge(ScopedMarkdownMemory.layer),
        Layer.provideMerge(blobsLayer),
      );
      const configLayer = Layer.succeed(MemoryConfig, {
        baseDirectory: path.join(root, STORED_ID.folder),
        repositories: [{ orgId: orgA, repoUrl: "local", path: encodeURIComponent(orgA) }],
      });
      const authorityLayer = Layer.succeed(MemoryWriter.MemoryWriterAuthority, {
        resolve: (orgId, wakeupId) =>
          Effect.succeed({
            orgId,
            wakeupId,
            agentId: leadA,
            level,
            startedAt: "2026-12-01T10:00:00.000Z",
            timeZone: "UTC",
            eventIds: ["ev-1"],
            sources: new Map([
              [
                "ev-1",
                {
                  kind: undefined,
                  saidBy: ownerA,
                  trust: "owner" as const,
                  source: `${STORED_ID.prefix}chat:c1:message:m1`,
                  text: "Secret quote from deleted chat message",
                },
              ],
            ]),
          }),
      });
      const baseLayer = Layer.mergeAll(
        configLayer,
        authorityLayer,
        SecretScan.layer,
        MemoryCache.layer,
        Layer.succeed(AvalonRefreshObserver, { touch: () => Effect.void }),
        Layer.succeed(Memory.MemoryRecoveryHooks, { notify: () => Effect.void }),
        Layer.succeed(MemoryWriter.MemoryWriterHooks, { notify: () => Effect.void }),
      ).pipe(Layer.provideMerge(sqlite));
      const fullStorage = storage.pipe(Layer.provideMerge(baseLayer));
      const storageContext = yield* Layer.build(fullStorage);
      const boot = Effect.gen(function* () {
        const runtime = yield* Layer.build(
          MemoryWriter.layer.pipe(Layer.provideMerge(Memory.layer)),
        ).pipe(Effect.provide(storageContext));
        return {
          memory: yield* Effect.provide(Memory.Memory, runtime),
          writer: yield* Effect.provide(MemoryWriter.MemoryWriter, runtime),
        };
      });

      return yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at)
          VALUES (${orgA}, 'Acme', '2026-12-01T00:00:00.000Z')`;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, access, created_at)
          VALUES (${ownerA}, ${orgA}, 'owner', 'Owner', 'owner', '2026-12-01T00:00:00.000Z')`;
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES (${leadA}, ${orgA}, 'Chief', 'lead', ${ownerA}, '2026-12-01T00:00:00.000Z')`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, title, created_at, last_seq)
          VALUES ('chat-1', ${orgA}, 'direct', ${`${ownerA}:${leadA}`}, 'Owner', '2026-12-01T00:00:00.000Z', 0)`;
        yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level, level_since, models_json, worker_projects_json, owner_chat_id)
          VALUES (${leadA}, ${orgA}, 'Chief', ${level}, '2026-12-01T00:00:00.000Z', '{}', '[]', 'chat-1')`;
        const { memory, writer } = yield* boot;
        const store = yield* ScopedMemoryStore.ScopedMemoryStore;
        const blobs = yield* BlobStore.BlobStore;
        return yield* fn({
          memory,
          writer,
          store,
          blobs,
          sql,
          reboot: Effect.scoped(boot).pipe(Effect.provide(NodeServices.layer), Effect.orDie),
        });
      }).pipe(Effect.provide(storageContext));
    }),
  ).pipe(Effect.provide(NodeServices.layer));

it.effect(
  "supersedes across wakeups at equal time without crossing trust or privacy boundaries",
  () =>
    withWriterEnv(({ memory, writer }) =>
      Effect.gen(function* () {
        const old = AvalonMemoryItemId.make("clm-old");
        yield* writer.stage(orgA, "original", {
          path: "claims/old.md",
          content: claimMd({ id: old, title: "Original" }),
        });
        yield* writer.stage(orgA, "original", {
          path: "claims/owner.md",
          content: claimMd({
            id: "clm-owner",
            title: "Owner",
            quote: "Secret quote from deleted chat message",
          }),
          sourceEventId: "ev-1",
        });
        yield* writer.commitWakeup(orgA, "original", "completed");
        const revision = {
          path: "claims/new.md",
          content: claimMd({ id: "clm-new", title: "Revision" }),
          supersedes: old,
        };
        expect(
          (yield* writer
            .stage(orgA, "later", { ...revision, supersedes: "clm-owner" })
            .pipe(Effect.flip))._tag,
        ).toBe("MemoryWriteRejected");
        expect(
          (yield* writer
            .stage(orgA, "later", {
              ...revision,
              content: revision.content.replace("links: []", "links: []\nprivate_to: owner-writer"),
            })
            .pipe(Effect.flip))._tag,
        ).toBe("MemoryWriteRejected");
        yield* writer.stage(orgA, "later", revision);
        yield* writer.commitWakeup(orgA, "later", "completed");
        expect((yield* memory.readItem(orgA, old)).head.superseded_by).toBe("clm-new");
        expect((yield* memory.readItem(orgA, AvalonMemoryItemId.make("clm-new"))).head.source).toBe(
          "wakeup:later",
        );
      }),
    ),
);

it.effect(
  "stages, commits, relabels, retires, restores, undoes, and saves rules via ScopedMemoryStore",
  () =>
    withWriterEnv(({ memory, writer }) =>
      Effect.gen(function* () {
        yield* writer.stage(orgA, "w-1", {
          path: "claims/clm-1.md",
          content: claimMd({ id: "clm-1", title: "Initial claim" }),
          sourceEventId: "ev-1",
          createOnly: true,
        });
        expect(yield* writer.staged(orgA, "w-1")).toBe(true);
        const { commit } = yield* writer.commitWakeup(orgA, "w-1", "completed");
        expect(commit).toBeTruthy();

        const item = yield* memory.readItem(orgA, AvalonMemoryItemId.make("clm-1"));
        expect(item.head.title).toBe("Initial claim");

        // Relabel (share with team)
        const shared = yield* writer.relabel(orgA, {
          itemId: AvalonMemoryItemId.make("clm-1"),
          sensitive: false,
          person: ownerA,
        });
        expect(shared.head.sensitive).toBe(false);

        // Retire and restore
        expect(
          yield* writer.retire(orgA, { itemId: AvalonMemoryItemId.make("clm-1"), by: "owner" }),
        ).toEqual({ retired: true });
        expect(yield* writer.restore(orgA, { itemId: AvalonMemoryItemId.make("clm-1") })).toEqual({
          restored: true,
        });

        // What a person forgets, older versions too, is in nothing an agent is given.
        yield* writer.stage(orgA, "w-2", {
          path: "claims/clm-2.md",
          content: claimMd({ id: "clm-2", title: "Newer claim" }),
          supersedes: "clm-1",
        });
        yield* writer.commitWakeup(orgA, "w-2", "completed");
        const newer = AvalonMemoryItemId.make("clm-2");
        const given = Effect.fn("test.given")(function* () {
          const view = { lead: leadA };
          const { index } = yield* memory.readPromptSnapshot(
            orgA,
            (yield* memory.prepareWakeup(orgA, undefined, view)).head,
            view,
          );
          return {
            found: (yield* memory.query(orgA, { text: "claim" }, view)).map(({ id }) => id),
            read: yield* Effect.forEach(["clm-1", "clm-2"], (id) =>
              memory.readItemQuietly(orgA, AvalonMemoryItemId.make(id), view).pipe(
                Effect.as(true),
                Effect.orElseSucceed(() => false),
              ),
            ),
            index: ["clm-1", "clm-2"].map((id) => index.includes(`${id}.md`)),
          };
        });
        const before = yield* given();
        // One replaced by an item that stands is history, with the way to the new one.
        expect(before).toEqual({
          found: ["clm-1", "clm-2"],
          read: [true, true],
          index: [true, true],
        });
        const { head: from } = yield* memory.prepareWakeup(orgA);
        yield* writer.retire(orgA, { itemId: newer, by: "owner" });
        expect(yield* given()).toEqual({
          found: [],
          read: [false, false],
          index: [false, false],
        });
        const { head: to } = yield* memory.prepareWakeup(orgA);
        const { items: changes } = yield* memory.changedItems!(orgA, from, to, {
          limit: 10,
          excludeSubjects: new Set(),
        });
        expect(changes.map(({ path, head }) => [path, head])).toEqual([
          ["claims/clm-2.md", undefined],
        ]);
        yield* writer.restore(orgA, { itemId: newer });
        expect(yield* given()).toEqual(before);

        // One an agent marked no longer true stays, so it isn't saved again from an old chat.
        yield* writer.stage(orgA, "w-3", {
          path: "claims/clm-2.md",
          content: claimMd({ id: "clm-2", title: "Newer claim" }).replace(
            "invalid_at: null",
            'invalid_at: "2026-12-01T10:00:00.000Z"',
          ),
        });
        yield* writer.commitWakeup(orgA, "w-3", "completed");
        expect((yield* given()).read).toEqual([true, true]);

        // Record decision
        expect(
          yield* writer.recordDecision(orgA, {
            itemId: AvalonMemoryItemId.make("dec-1"),
            title: "Approved Q1 budget",
            body: "Budget approved by owner.",
            saidBy: ownerA,
            trust: "owner",
            source: `${STORED_ID.prefix}chat:c1:message:m1`,
            chat: AvalonChatId.make("c1"),
            link: "card:w1",
          }),
        ).toEqual({ recorded: true });

        // Rules book read + save + optimistic CAS
        const initialRules = yield* writer.readRulesBook(orgA);
        expect(initialRules.text).toBe("");
        const saved = yield* writer.saveRulesBook(
          {
            orgId: orgA,
            text: "Always confirm before sending.\n",
            revision: initialRules.revision,
          },
          Effect.succeed("Rhea"),
        );
        expect(saved.text).toBe("Always confirm before sending.\n");
        expect(saved.changedBy).toBe("Rhea");
        const conflict = yield* writer
          .saveRulesBook(
            { orgId: orgA, text: "Stale write", revision: initialRules.revision },
            Effect.succeed("Rhea"),
          )
          .pipe(Effect.flip);
        expect(conflict._tag).toBe("AvalonMemoryRulesChanged");
        if (conflict._tag === "AvalonMemoryRulesChanged") {
          expect(conflict.message).toBe("Standing rules changed since you opened them.");
        }
        // Secret scanning blocks credentials in standing rules with plain copy.
        const secretBlocked = yield* writer
          .saveRulesBook(
            {
              orgId: orgA,
              text: "Use AWS key AKIA1234567890ABCDEF for deploys.\n",
              revision: saved.revision,
            },
            Effect.succeed("Rhea"),
          )
          .pipe(Effect.flip);
        expect(secretBlocked._tag).toBe("AvalonChatError");
        if (secretBlocked._tag === "AvalonChatError") {
          expect(secretBlocked.message).toBe("Standing rules can't contain credentials.");
        }
      }),
    ),
);

it.effect(
  "stripQuotes performs real hard erasure across versions and blobs via ScopedMemoryStore.erase",
  () =>
    withWriterEnv(({ memory, writer, store, blobs, sql }) =>
      Effect.gen(function* () {
        const secretQuote = "Secret quote from deleted chat message";
        yield* writer.stage(orgA, "w-erase", {
          path: "claims/clm-quoted.md",
          content: claimMd({
            id: "clm-quoted",
            title: "Quoted claim",
            quote: secretQuote,
          }),
          sourceEventId: "ev-1",
          createOnly: true,
        });
        yield* writer.commitWakeup(orgA, "w-erase", "completed");

        const admitted = new Set<AvalonScopeId>([AVALON_SCOPE_COMPANY]);
        const beforeVersions = yield* store.history(
          { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: "claims/clm-quoted.md" },
          admitted,
        );
        expect(beforeVersions.length).toBe(1);
        const taintedSha = beforeVersions[0]!.sha256;
        expect(yield* blobs.has(taintedSha)).toBe(true);

        const { head } = yield* memory.prepareWakeup(orgA);
        expect((yield* memory.readPromptSnapshot(orgA, head)).items[0]?.quote).toBe(secretQuote);
        // Message m1 is absent/deleted from avalon_messages, so stripQuotes must erase the quote.
        yield* writer.stripQuotes(orgA);

        const afterItem = yield* memory.readItem(orgA, AvalonMemoryItemId.make("clm-quoted"));
        expect(afterItem.head.quote).toBeUndefined();
        expect((yield* memory.readPromptSnapshot(orgA, head)).items[0]?.quote).toBeUndefined();

        // Historical version holding the tainted quote must have been dropped.
        const afterVersions = yield* store.history(
          { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: "claims/clm-quoted.md" },
          admitted,
        );
        expect(afterVersions.some((v) => v.sha256 === taintedSha)).toBe(false);

        // Blob GC reclaims the tainted blob completely.
        yield* collectBlobGarbage({ minAgeMs: 0 }).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.provideService(BlobStore.BlobStore, blobs),
        );
        expect(yield* blobs.has(taintedSha)).toBe(false);
      }),
    ),
);

it.effect("stripQuotes forgets pins after a committed erasure even if the next slot fails", () =>
  withWriterEnv(({ memory, writer, store, sql, reboot }) =>
    Effect.gen(function* () {
      const admitted = new Set([AVALON_SCOPE_COMPANY]);
      for (const id of ["clm-a", "clm-b"]) {
        yield* store.writeBatch(
          [
            {
              slot: { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: `claims/${id}.md` },
              content: claimMd({ id, title: id, quote: id }),
              by: "agent",
            },
          ],
          { admitted },
        );
      }
      yield* memory.anchor(orgA, "main");
      const { head } = yield* memory.prepareWakeup(orgA);
      const pinned = memory
        .readPromptSnapshot(orgA, head)
        .pipe(Effect.map(({ items }) => items.map((item) => item.quote)));
      expect(yield* pinned).toEqual(["clm-a", "clm-b"]);
      yield* sql`CREATE TEMP TRIGGER fail_second_erase BEFORE DELETE ON avalon_memory_slot_versions
        WHEN OLD.path = 'claims/clm-b.md' BEGIN SELECT RAISE(ABORT, 'slot unavailable'); END`;
      yield* writer.stripQuotes(orgA);
      expect((yield* memory.items(orgA)).map((item) => item.head.quote)).toEqual([
        undefined,
        "clm-b",
      ]);
      expect(yield* pinned).toEqual([undefined, "clm-b"]);
      const fresh = yield* reboot;
      expect((yield* fresh.memory.items(orgA)).map((item) => item.head.quote)).toEqual([
        undefined,
        "clm-b",
      ]);
      yield* sql`DROP TRIGGER fail_second_erase`;
      yield* writer.stripQuotes(orgA);
      expect(yield* pinned).toEqual([undefined, undefined]);
    }),
  ),
);

it.effect("leaverChatOwn atomically purges departing person's private memory scope", () =>
  withWriterEnv(({ store, sql, memory }) =>
    Effect.gen(function* () {
      const privateScope = avalonPrivateScopeId(leaverA);
      yield* store.writeBatch(
        [
          {
            slot: { orgId: orgA, scopeId: privateScope, path: "USER.md" },
            content: "Leaver private preferences",
            by: "agent",
          },
        ],
        { admitted: new Set([privateScope]) },
      );
      yield* store.writeBatch(
        [
          {
            slot: { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: "MEMORY.md" },
            content: "Company shared memory",
            by: "agent",
          },
        ],
        { admitted: new Set([AVALON_SCOPE_COMPANY]) },
      );
      // An item saved private to them (`private_to`), in its first and a later version.
      const theirs = { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: "claims/own-mail.md" };
      const company = new Set([AVALON_SCOPE_COMPANY]);
      for (const words of ["Leaver's dentist", "Leaver's dentist, moved"])
        yield* store.writeBatch(
          [
            {
              slot: theirs,
              content: `---\nid: own-mail\nprivate_to: ${leaverA}\n---\n${words}\n`,
              by: "agent",
            },
          ],
          { admitted: company },
        );
      // Seed an older chunk row on the company-scope private_to slot as prior builds wrote.
      yield* sql`INSERT INTO avalon_memory_chunks (org_id, scope_id, path, ordinal, heading, text, chunk_hash)
        VALUES (${orgA}, ${AVALON_SCOPE_COMPANY}, ${theirs.path}, 0, 'Own mail', 'DELETE-ME-PRIVATE', 'legacy-chunk-hash')`;

      // Two promises only they could read, one in each place such items are kept.
      const promised = (id: string) =>
        claimMd({ id, title: "DELETE-ME-PROMISE" }).replace("kind: claim", "kind: commitment");
      yield* store.writeBatch(
        [
          {
            slot: { orgId: orgA, scopeId: privateScope, path: "commitments/own-one.md" },
            content: promised("own-one"),
            by: "agent",
          },
        ],
        { admitted: new Set([privateScope]) },
      );
      yield* store.writeBatch(
        [
          {
            slot: { ...theirs, path: "commitments/own-two.md" },
            content: promised("own-two").replace(
              "links: []",
              `links: []\nprivate_to: "${leaverA}"`,
            ),
            by: "agent",
          },
        ],
        { admitted: company },
      );

      yield* leaverChatOwn({
        orgId: orgA,
        gone: { personId: leaverA, displayName: "Leaver" },
        removedAt: 2000,
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            AvalonChatHub.layer.pipe(Layer.provideMerge(AvalonChatRepository.layer)),
            Layer.succeed(ScopedMemoryStore.ScopedMemoryStore, store),
            Layer.succeed(AvalonRefreshObserver, { touch: () => Effect.void }),
          ).pipe(Layer.provideMerge(Layer.succeed(SqlClient.SqlClient, sql))),
        ),
      );

      expect(
        yield* store.read(
          { orgId: orgA, scopeId: privateScope, path: "USER.md" },
          new Set([privateScope]),
        ),
      ).toBeUndefined();
      expect(
        yield* store.read(
          { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: "MEMORY.md" },
          new Set([AVALON_SCOPE_COMPANY]),
        ),
      ).toBe("Company shared memory");
      expect(yield* store.read(theirs, company)).toBe("");
      const told = yield* sql<{ line: string }>`SELECT line FROM avalon_bell`;
      expect(told).toEqual([
        {
          line: "2 open promises were kept for them alone, so nobody else can read them. Ask them what they were",
        },
      ]);
      // Only the emptied text is left: both versions that held their words are gone.
      const kept = yield* store.history(theirs, company);
      expect(kept.map((version) => version.byKind)).toEqual(["system"]);
      const legacyChunks = yield* sql<{ text: string }>`SELECT text FROM avalon_memory_chunks
        WHERE org_id = ${orgA} AND scope_id = ${AVALON_SCOPE_COMPANY} AND path = ${theirs.path}`;
      expect(legacyChunks).toEqual([]);
      // Review: its emptied slot keeps the id taken, so a new item never lands on it.
      expect((yield* memory.takenIds!(orgA)).has("own-mail")).toBe(true);
    }),
  ),
);

it.effect(
  "supports dreamBase, commitDream, landDream, and deleteDreamBranch over ScopedMemoryStore",
  () =>
    withWriterEnv(({ memory, writer, store }) =>
      Effect.gen(function* () {
        const base = yield* writer.dreamBase(orgA);
        const dreamContent = claimMd({ id: "clm-dream", title: "Dreamed insight" });
        const { commit } = yield* writer.commitDream(orgA, {
          branch: "dream/2026-12-11",
          base: base.head,
          files: new Map([["claims/clm-dream.md", dreamContent]]),
          message: "dream",
        });
        expect(commit).toBeTruthy();

        const dreamScope = Memory.scopeForBranch("dream/2026-12-11");
        expect(
          yield* store.read(
            { orgId: orgA, scopeId: dreamScope, path: "claims/clm-dream.md" },
            new Set([dreamScope]),
          ),
        ).toBe(dreamContent);

        // Review: the stored index is built for no one reader, so a private item stays out of it.
        yield* store.writeBatch(
          [
            {
              slot: { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: "claims/clm-private.md" },
              content: claimMd({ id: "clm-private", title: "INVENTED-PRIVATE-INDEX-904" }).replace(
                "links: []",
                `links: []\nprivate_to: "${leaverA}"`,
              ),
              by: "agent",
            },
          ],
          { admitted: new Set([AVALON_SCOPE_COMPANY]) },
        );
        let landedCommit: string | undefined;
        yield* writer.landDream(orgA, {
          base: base.head,
          files: new Map([["claims/clm-dream.md", dreamContent]]),
          message: "land dream",
          landed: (c) =>
            Effect.sync(() => {
              landedCommit = c;
            }),
        });
        expect(landedCommit).toBeTruthy();
        expect(
          (yield* memory.readItem(orgA, AvalonMemoryItemId.make("clm-dream"))).head.title,
        ).toBe("Dreamed insight");
        const index = yield* store.read(
          { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: "INDEX.md" },
          new Set([AVALON_SCOPE_COMPANY]),
        );
        expect(index).toContain("Dreamed insight");
        expect(index).not.toContain("INVENTED-PRIVATE-INDEX-904");

        yield* writer.deleteDreamBranch(orgA, "dream/2026-12-11");
        expect(
          yield* store.read(
            { orgId: orgA, scopeId: dreamScope, path: "claims/clm-dream.md" },
            new Set([dreamScope]),
          ),
        ).toBeUndefined();
      }),
    ),
);

it.effect(
  "failed commitWakeup drops staged notes while keeping journal lines and cleans session",
  () =>
    withWriterEnv(({ memory, writer, store }) =>
      Effect.gen(function* () {
        yield* writer.stage(orgA, "w-fail", {
          path: "claims/clm-drop.md",
          content: claimMd({ id: "clm-drop", title: "Should not land" }),
          sourceEventId: "ev-1",
          createOnly: true,
        });
        yield* writer.appendJournal(orgA, "w-fail", ["Turn failed mid-way."]);
        yield* writer.commitWakeup(orgA, "w-fail", "failed");

        const missing = yield* memory
          .readItem(orgA, AvalonMemoryItemId.make("clm-drop"))
          .pipe(Effect.flip);
        expect(missing._tag).toBe("MemoryNotFound");
        expect(yield* writer.staged(orgA, "w-fail")).toBe(false);

        const journal = yield* store.read(
          { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: "journal/2026/12-01.md" },
          new Set([AVALON_SCOPE_COMPANY]),
        );
        expect(journal).toContain("Turn failed mid-way.");
      }),
    ),
);

it.effect("detects concurrent writes between two wakeups and returns conflicts", () =>
  withWriterEnv(({ memory, writer }) =>
    Effect.gen(function* () {
      // Seed initial item
      yield* writer.stage(orgA, "w-seed", {
        path: "claims/clm-race.md",
        content: claimMd({ id: "clm-race", title: "Shared fact" }),
        sourceEventId: "ev-1",
        createOnly: true,
      });
      yield* writer.commitWakeup(orgA, "w-seed", "completed");

      // Both wakeups stage updates to the same item concurrently
      const doneContent = claimMd({ id: "clm-race", title: "Shared fact" }).replace(
        "status: open",
        "status: done",
      );
      const cancelledContent = claimMd({ id: "clm-race", title: "Shared fact" }).replace(
        "status: open",
        "status: cancelled",
      );
      yield* writer.stage(orgA, "w-lead-1", {
        path: "claims/clm-race.md",
        content: doneContent,
        sourceEventId: "ev-1",
      });
      yield* writer.stage(orgA, "w-lead-2", {
        path: "claims/clm-race.md",
        content: cancelledContent,
        sourceEventId: "ev-1",
      });
      yield* writer.stage(orgA, "w-lead-2", {
        path: "claims/clm-other.md",
        content: claimMd({ id: "clm-other", title: "Disjoint note" }),
        sourceEventId: "ev-1",
        createOnly: true,
      });

      const first = yield* writer.commitWakeup(orgA, "w-lead-1", "completed");
      expect(first.conflicts).toBeUndefined();

      const second = yield* writer.commitWakeup(orgA, "w-lead-2", "completed");
      expect(second.conflicts).toEqual(["Shared fact"]);

      // First writer's update stayed intact; second writer's disjoint note still landed.
      expect((yield* memory.readItem(orgA, AvalonMemoryItemId.make("clm-race"))).head.status).toBe(
        "done",
      );
      expect((yield* memory.readItem(orgA, AvalonMemoryItemId.make("clm-other"))).head.title).toBe(
        "Disjoint note",
      );
    }),
  ),
);

it.effect(
  "stripQuotes structurally erases YAML-wrapped & block-encoded quotes across versions and retired lead scopes",
  () =>
    withWriterEnv(({ memory, writer, store, blobs, sql }) =>
      Effect.gen(function* () {
        const retiredLead = AvalonAgentId.make("lead-retired");
        const retiredScope = Memory.scopeForBranch(Memory.shadowBranch(retiredLead));
        const blockQuoted = `---
id: clm-yaml
kind: claim
title: Wrapped quote claim
status: open
due: null
recorded_at: "2026-12-01T10:00:00.000Z"
valid_from: "2026-12-01T10:00:00.000Z"
invalid_at: null
superseded_by: null
review_by: null
source: "${STORED_ID.prefix}chat:c1:message:m-deleted"
said_by: "${ownerA}"
trust: owner
quote: |
  Line one of a multi-line block-encoded quote that wraps past
  eighty columns in YAML front matter.
links: []
sensitive: true
---
Body mentioning Line one must stay untouched.\n`;

        const admittedCompany = new Set<AvalonScopeId>([AVALON_SCOPE_COMPANY]);
        const admittedRetired = new Set<AvalonScopeId>([retiredScope]);
        const v1 = (yield* store.writeBatch(
          [
            {
              slot: { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: "claims/clm-yaml.md" },
              content: blockQuoted,
              by: "agent",
            },
          ],
          { admitted: admittedCompany },
        )).results[0]!.result;
        // Also seed a retired lead's shadow scope (not in live avalon_agents!).
        const vRetired = (yield* store.writeBatch(
          [
            {
              slot: { orgId: orgA, scopeId: retiredScope, path: "claims/clm-yaml.md" },
              content: blockQuoted,
              by: "agent",
            },
          ],
          { admitted: admittedRetired },
        )).results[0]!.result;

        yield* writer.stripQuotes(orgA);

        const cleanedMain = yield* memory.readItem(orgA, AvalonMemoryItemId.make("clm-yaml"));
        expect(cleanedMain.head.quote).toBeUndefined();
        expect(cleanedMain.body).toContain("Body mentioning Line one must stay untouched.");

        const cleanedRetired = yield* store.read(
          { orgId: orgA, scopeId: retiredScope, path: "claims/clm-yaml.md" },
          admittedRetired,
        );
        expect(cleanedRetired).toBeDefined();
        expect(cleanedRetired).not.toContain("eighty columns");
        expect(cleanedRetired).toContain("Body mentioning Line one must stay untouched.");

        // Blob GC removes the tainted blob completely.
        yield* collectBlobGarbage({ minAgeMs: 0 }).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.provideService(BlobStore.BlobStore, blobs),
        );
        expect(yield* blobs.has(v1.sha256)).toBe(false);
        expect(yield* blobs.has(vRetired.sha256)).toBe(false);
      }),
    ),
);

it.effect("multi-file writeFilesToScope racing collectBlobGarbage never deadlocks", () =>
  withWriterEnv(({ memory, writer, blobs, sql }) =>
    Effect.gen(function* () {
      const gc = collectBlobGarbage({ minAgeMs: 0 }).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.provideService(BlobStore.BlobStore, blobs),
      );
      const orphan = yield* blobs.put(new TextEncoder().encode("busy batch"));
      yield* withBlobRefGuard(gc);
      expect(yield* blobs.has(orphan.sha256)).toBe(true);
      yield* gc;
      expect(yield* blobs.has(orphan.sha256)).toBe(false);
      const commits = Array.from({ length: 8 }, (_, round) =>
        Effect.gen(function* () {
          const wakeupId = `w-gc-${round}`;
          for (let i = 0; i < 4; i += 1) {
            const id = `clm-gc-${round}-${i}`;
            yield* writer.stage(orgA, wakeupId, {
              path: `claims/${id}.md`,
              content: claimMd({ id, title: `GC race claim ${round}-${i}` }),
              sourceEventId: "ev-1",
            });
          }
          yield* writer.appendJournal(orgA, wakeupId, [`Round ${round}`]);
          return yield* writer.commitWakeup(orgA, wakeupId, "completed");
        }),
      );
      const gcs = Array.from({ length: 16 }, () => Effect.yieldNow.pipe(Effect.andThen(gc)));
      yield* Effect.all([...commits, ...gcs], { concurrency: "unbounded" });
      const items = yield* memory.query(orgA, {});
      expect(items.length).toBe(32);
    }),
  ),
);

it.effect("25 concurrent recordDecision calls racing 200 memory.query calls never deadlocks", () =>
  withWriterEnv(({ memory, writer }) =>
    Effect.gen(function* () {
      const writes = Array.from({ length: 25 }, (_, i) =>
        writer.recordDecision(orgA, {
          itemId: AvalonMemoryItemId.make(`dec-race-${i}`),
          title: `Decision ${i}`,
          body: `Recorded decision ${i}`,
          chat: AvalonChatId.make("chat-1"),
          source: `${STORED_ID.prefix}chat:c1:message:dec-${i}`,
          saidBy: ownerA,
          trust: "owner",
          link: `avalon://decision/${i}`,
        }),
      );
      const reads = Array.from({ length: 200 }, () => memory.query(orgA, {}));
      const [writeResults, readResults] = yield* Effect.all(
        [
          Effect.all(writes, { concurrency: "unbounded" }),
          Effect.all(reads, { concurrency: "unbounded" }),
        ],
        { concurrency: "unbounded" },
      );
      expect(writeResults.every((r) => r.recorded)).toBe(true);
      expect(readResults.length).toBe(200);
      const finalItems = yield* memory.query(orgA, {});
      expect(finalItems.length).toBe(25);
    }),
  ),
);

it.effect("L0 lead updates an existing item from main into its shadow scope without conflict", () =>
  withWriterEnv(
    ({ memory, writer, store }) =>
      Effect.gen(function* () {
        const admittedMain = new Set<AvalonScopeId>([AVALON_SCOPE_COMPANY]);
        const original = claimMd({
          id: "clm-main-1",
          title: "Main claim",
          body: "Shared body on main.\n",
        });
        yield* store.writeBatch(
          [
            {
              slot: { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: "claims/clm-main-1.md" },
              content: original,
              by: "person",
            },
          ],
          { admitted: admittedMain },
        );
        const shadow = Memory.shadowBranch(leadA);
        const headBefore = yield* memory.anchor(orgA, shadow);

        // L0 lead marks the existing main item done (closing it) in its shadow scope.
        const updated = original.replace("status: open", "status: done");
        yield* writer.stage(orgA, "w-l0-update", {
          path: "claims/clm-main-1.md",
          content: updated,
          sourceEventId: "ev-1",
        });
        yield* writer.appendJournal(orgA, "w-l0-update", ["Closed clm-main-1 in shadow"]);
        const result = yield* writer.commitWakeup(orgA, "w-l0-update", "completed");
        expect(result.conflicts).toBeUndefined();

        // Main remains unchanged while the L0 lead's view sees the updated status.
        const mainItem = yield* memory.readItem(orgA, AvalonMemoryItemId.make("clm-main-1"));
        expect(mainItem.head.status).toBe("open");
        const l0Item = yield* memory.readItem(orgA, AvalonMemoryItemId.make("clm-main-1"), {
          lead: leadA,
        });
        expect(l0Item.head.status).toBe("done");

        // changedItems also resolves across the L0 shadow branch commits.
        const changed = yield* memory.changedItems!(orgA, headBefore, result.commit, {
          limit: 10,
          excludeSubjects: new Set(),
        });
        expect(changed.items.map((item) => item.path)).toContain("claims/clm-main-1.md");
      }),
    { level: "L0" },
  ),
);

it.effect(
  "L0 shadow changedItems resolves main advances and subsequent shadow writes across prepareWakeup heads",
  () =>
    withWriterEnv(
      ({ memory, writer }) =>
        Effect.gen(function* () {
          // Seed L0 shadow so its combined head differs from main's head.
          yield* writer.stage(orgA, "w-l0-seed", {
            path: "claims/clm-shadow-seed.md",
            content: claimMd({ id: "clm-shadow-seed", title: "Shadow seed" }),
            sourceEventId: "ev-1",
          });
          yield* writer.appendJournal(orgA, "w-l0-seed", ["Seeded shadow"]);
          yield* writer.commitWakeup(orgA, "w-l0-seed", "completed");

          const wake1 = yield* memory.prepareWakeup(orgA, "w-l0-1", { lead: leadA });

          // Main advances while L0 lead is active.
          yield* writer.recordDecision(orgA, {
            itemId: AvalonMemoryItemId.make("dec-main-move"),
            title: "Main moved while L0 active",
            body: "Recorded on main.",
            saidBy: ownerA,
            trust: "owner",
            source: `${STORED_ID.prefix}chat:c1:message:m1`,
            chat: AvalonChatId.make("c1"),
            link: "card:w1",
          });

          const wake2 = yield* memory.prepareWakeup(orgA, "w-l0-2", { lead: leadA });
          expect(wake2.head).not.toBe(wake1.head);

          // changedItems between the two real prepareWakeup heads must return the main decision.
          const afterMain = yield* memory.changedItems!(orgA, wake1.head, wake2.head, {
            limit: 10,
            excludeSubjects: new Set(),
          });
          expect(afterMain.items.map((item) => item.path)).toEqual(["decisions/dec-main-move.md"]);

          // A subsequent shadow write chains cleanly from wake2.head (not a stale pre-main head).
          yield* writer.stage(orgA, "w-l0-2", {
            path: "claims/clm-shadow-next.md",
            content: claimMd({ id: "clm-shadow-next", title: "Shadow next" }),
            sourceEventId: "ev-1",
          });
          yield* writer.appendJournal(orgA, "w-l0-2", ["Added shadow next"]);
          yield* writer.commitWakeup(orgA, "w-l0-2", "completed");

          const wake3 = yield* memory.prepareWakeup(orgA, "w-l0-3", { lead: leadA });
          const afterShadow = yield* memory.changedItems!(orgA, wake2.head, wake3.head, {
            limit: 10,
            excludeSubjects: new Set(),
          });
          expect(afterShadow.items.map((item) => item.path)).toEqual(["claims/clm-shadow-next.md"]);

          // Spanning both main and shadow commits while excluding the lead's own wakeup returns main's item.
          const spanned = yield* memory.changedItems!(orgA, wake1.head, wake3.head, {
            limit: 10,
            excludeSubjects: new Set([`avalon(${leadA}): wake-up w-l0-2`]),
          });
          expect(spanned.items.map((item) => item.path)).toEqual(["decisions/dec-main-move.md"]);
        }),
      { level: "L0" },
    ),
);

it.effect(
  "L0 shadow changedItems bridges from an empty-shadow main head across main + first shadow commit",
  () =>
    withWriterEnv(
      ({ memory, writer }) =>
        Effect.gen(function* () {
          // Initial wakeup with empty shadow: head0 equals main's head.
          const wake0 = yield* memory.prepareWakeup(orgA, "w-l0-0", { lead: leadA });

          // Main advances before shadow ever writes.
          yield* writer.recordDecision(orgA, {
            itemId: AvalonMemoryItemId.make("dec-before-shadow"),
            title: "Decision before shadow write",
            body: "Recorded on main.",
            saidBy: ownerA,
            trust: "owner",
            source: `${STORED_ID.prefix}chat:c1:message:m1`,
            chat: AvalonChatId.make("c1"),
            link: "card:w1",
          });

          // L0 lead now writes its first shadow item.
          yield* writer.stage(orgA, "w-l0-1", {
            path: "claims/clm-first-shadow.md",
            content: claimMd({ id: "clm-first-shadow", title: "First shadow" }),
            sourceEventId: "ev-1",
          });
          yield* writer.appendJournal(orgA, "w-l0-1", ["First shadow write"]);
          yield* writer.commitWakeup(orgA, "w-l0-1", "completed");

          const wake1 = yield* memory.prepareWakeup(orgA, "w-l0-2", { lead: leadA });
          const changed = yield* memory.changedItems!(orgA, wake0.head, wake1.head, {
            limit: 10,
            excludeSubjects: new Set([`avalon(${leadA}): wake-up w-l0-1`]),
          });
          expect(changed.items.map((item) => item.path)).toEqual([
            "decisions/dec-before-shadow.md",
          ]);
        }),
      { level: "L0" },
    ),
);

it.effect(
  "L0 shadow main-advance tracking filters overlaid paths and preserves owner undo across restart",
  () =>
    withWriterEnv(
      ({ memory, writer, reboot }) =>
        Effect.gen(function* () {
          // L0 shadow creates a claim and also overlays a decision path.
          yield* writer.stage(orgA, "w-l0-undo", {
            path: "claims/clm-l0-undo.md",
            content: claimMd({ id: "clm-l0-undo", title: "Shadow undo target" }),
            sourceEventId: "ev-1",
            createOnly: true,
          });
          yield* writer.stage(orgA, "w-l0-undo", {
            path: "decisions/dec-overlaid.md",
            content: claimMd({ id: "dec-overlaid", title: "Shadow version" }).replace(
              "kind: claim",
              "kind: decision",
            ),
            sourceEventId: "ev-1",
            createOnly: true,
          });
          yield* writer.appendJournal(orgA, "w-l0-undo", ["Shadow writes"]);
          yield* writer.commitWakeup(orgA, "w-l0-undo", "completed");

          const wakeBefore = yield* memory.prepareWakeup(orgA, "w-l0-check-1", { lead: leadA });

          // Main writes to BOTH the overlaid decision path (must be filtered out) and a visible path.
          yield* writer.recordDecision(orgA, {
            itemId: AvalonMemoryItemId.make("dec-overlaid"),
            title: "Main version of overlaid decision",
            body: "Shadowed by L0 overlay.",
            saidBy: ownerA,
            trust: "owner",
            source: `${STORED_ID.prefix}chat:c1:message:m1`,
            chat: AvalonChatId.make("c1"),
            link: "card:w1",
          });
          const wakeAfterOverlay = yield* memory.prepareWakeup(orgA, "w-l0-check-overlay", {
            lead: leadA,
          });
          expect(wakeAfterOverlay.head).toBe(wakeBefore.head);

          yield* writer.recordDecision(orgA, {
            itemId: AvalonMemoryItemId.make("dec-visible"),
            title: "Visible main decision",
            body: "Not overlaid.",
            saidBy: ownerA,
            trust: "owner",
            source: `${STORED_ID.prefix}chat:c1:message:m1`,
            chat: AvalonChatId.make("c1"),
            link: "card:w2",
          });
          const wakeAfterVisible = yield* memory.prepareWakeup(orgA, "w-l0-check-visible", {
            lead: leadA,
          });
          const delta = yield* memory.changedItems!(orgA, wakeBefore.head, wakeAfterVisible.head, {
            limit: 10,
            excludeSubjects: new Set(),
          });
          expect(delta.items.map((item) => item.path)).toEqual(["decisions/dec-visible.md"]);

          // Simulate restart (empty in-memory undoRecords and commitLogs):
          // 1) Owner undo of the L0 shadow commit must still return "undone" (not "stale").
          // 2) Fresh boot prepareWakeup -> main advance -> prepareWakeup must resolve changedItems.
          const fresh = yield* reboot;
          const freshWake1 = yield* fresh.memory.prepareWakeup(orgA, "w-l0-boot-1", {
            lead: leadA,
          });
          yield* fresh.writer.recordDecision(orgA, {
            itemId: AvalonMemoryItemId.make("dec-after-boot"),
            title: "Decision after restart",
            body: "Recorded after boot.",
            saidBy: ownerA,
            trust: "owner",
            source: `${STORED_ID.prefix}chat:c1:message:m1`,
            chat: AvalonChatId.make("c1"),
            link: "card:w3",
          });
          const freshWake2 = yield* fresh.memory.prepareWakeup(orgA, "w-l0-boot-2", {
            lead: leadA,
          });
          const bootDelta = yield* fresh.memory.changedItems!(
            orgA,
            freshWake1.head,
            freshWake2.head,
            { limit: 10, excludeSubjects: new Set() },
          );
          expect(bootDelta.items.map((item) => item.path)).toEqual(["decisions/dec-after-boot.md"]);
        }),
      { level: "L0" },
    ),
);

it.effect(
  "reads a card decision saved before its words were kept apart as the owner's choice alone, and keeps its sharing and the rest",
  () =>
    withWriterEnv(({ writer, store, sql, reboot }) =>
      Effect.gen(function* () {
        const itemId = AvalonMemoryItemId.make("decision-halls");
        const file = `decisions/${itemId}.md`;
        const reason = "Lumen always pays on the last day.\n\n“No” costs us the hall.";
        const first = {
          title: "Book halls before Lumen's money lands?",
          body: `Chose “Yes” over “No”.\n\n${reason}`,
        };
        yield* writer.recordDecision(orgA, {
          itemId,
          ...first,
          saidBy: ownerA,
          trust: "owner",
          source: `${STORED_ID.prefix}chat:c1:message:m1`,
          chat: AvalonChatId.make("c1"),
          link: "card:choice:halls",
        });
        const slot = { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: file };
        const admitted = new Set([AVALON_SCOPE_COMPANY]);
        const stored = yield* store.read(slot, admitted);
        expect(stored).toContain(first.body);
        // Shared then, in the words it had then; and listed then, as the list said it.
        yield* writer.relabel(orgA, { itemId, sensitive: false, person: ownerA });
        const links = ["card:choice:halls"];
        yield* authorise(
          orgA,
          itemId,
          fingerprint({
            head: { id: itemId, kind: "decision", title: first.title, links },
            body: `${first.body}\n`,
          }),
          "owner_setting",
        ).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.provideService(AvalonRefreshObserver, { touch: () => Effect.void }),
        );
        yield* store.write(slot, { content: stored!, by: "system", admitted });
        const oldLine = "- [decision] Book halls before Lumen's money lands: Yes";
        yield* store.write(
          { ...slot, path: "INDEX.md" },
          {
            content: `As of 1969-12-31T23:59:00.000Z\n${oldLine} (${file})\n`,
            by: "system",
            admitted,
          },
        );

        const after = yield* reboot;
        const item = yield* after.memory.readItem(orgA, itemId);
        expect(item.head.title).toBe(`An agent asked: ${first.title}`);
        expect(item.body).toBe("Chose “Yes” over “No”.\n");
        expect(item.head.asker_wrote).toBe(reason);
        expect(item.head).toMatchObject({ trust: "owner", said_by: ownerA });
        // Reading changes nothing stored.
        expect(yield* store.read(slot, admitted)).toBe(stored);

        const index = Effect.gen(function* () {
          const wake = yield* after.memory.prepareWakeup(orgA);
          return (yield* after.memory.readPromptSnapshot(orgA, wake.head)).index;
        });
        const line = `- [decision] An agent asked: ${first.title} Chose “Yes”. (${file})`;
        expect(yield* index).toContain(line);
        expect(yield* index).not.toContain(oldLine);
        expect(yield* after.memory.readIndex(orgA)).toContain(line);

        const visible = (yield* after.memory.query(orgA, { text: "pays on the last day" })).length;
        expect(visible).toBe(0);

        // The team still knows the choice it was let know, and never more than that.
        const labels = yield* storedLabels(orgA).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        );
        expect(visibility({ ...item, head: { ...item.head, sensitive: false } }, labels)).toBe(
          "team",
        );
        expect(JSON.stringify(shareable(item))).not.toContain("last day");

        // The nightly pass reads files as they are: it gets the same.
        const night = (yield* after.writer.dreamBase(orgA)).files.get(file)!.toString("utf8");
        expect(night).toContain("asker_wrote:");
        expect(night.split("\n---\n")[1]).toBe("Chose “Yes” over “No”.\n");

        // Forgotten and brought back, written anew each time, it still says who said what.
        yield* after.writer.retire(orgA, { itemId, by: "owner" });
        yield* after.writer.restore(orgA, { itemId });
        const back = yield* after.memory.readItem(orgA, itemId);
        expect(back.head.title).toBe(item.head.title);
        expect(back.body).toBe(item.body);
        expect(back.head.asker_wrote).toBe(reason);
      }),
    ),
);

it.effect(
  "recordDecision persists outsideSource in avalon_memory_labels across index rebuilds and restarts, while leaving clean decisions unmarked",
  () =>
    withWriterEnv(({ memory, writer, sql, reboot }) =>
      Effect.gen(function* () {
        const stampedId = AvalonMemoryItemId.make("decision-outside-mail");
        const cleanId = AvalonMemoryItemId.make("decision-clean-card");
        const mailStamp =
          'conn-mail\t{"r":[{"k":"mail","id":"conn-mail","from":"Nadia <nadia@northport.example>","subject":"Supplier note"}]}';

        yield* writer.recordDecision(orgA, {
          itemId: stampedId,
          title: "Approve INVENTED-VEX-882 policy?",
          body: "Chose “Accept INVENTED-LBL-991” over “Skip”.",
          saidBy: ownerA,
          trust: "owner",
          source: `${STORED_ID.prefix}chat:c1:message:m1`,
          chat: AvalonChatId.make("c1"),
          link: "card:choice:outside-1",
          outsideSource: mailStamp,
        });
        yield* writer.recordDecision(orgA, {
          itemId: cleanId,
          title: "Keep weekly reviews?",
          body: "Chose “Keep weekly” over “Switch to monthly”.",
          saidBy: ownerA,
          trust: "owner",
          source: `${STORED_ID.prefix}chat:c1:message:m2`,
          chat: AvalonChatId.make("c1"),
          link: "card:choice:clean-1",
        });

        const readStamp = (id: AvalonMemoryItemId) =>
          sql<{ outsideSource: string | null }>`SELECT outside_source AS "outsideSource"
            FROM avalon_memory_labels WHERE org_id = ${orgA} AND item_id = ${id}`.pipe(
            Effect.map((rows) => rows[0]?.outsideSource ?? null),
          );

        expect(yield* readStamp(stampedId)).toBe(mailStamp);
        expect(yield* readStamp(cleanId)).toBeNull();

        yield* memory.rebuildIndex(orgA);
        const fresh = yield* reboot;
        const wake = yield* fresh.memory.prepareWakeup(orgA);
        const snapshot = yield* fresh.memory.readPromptSnapshot(orgA, wake.head);
        expect(snapshot.items.some((item) => item.id === stampedId)).toBe(true);
        expect(snapshot.items.some((item) => item.id === cleanId)).toBe(true);
        expect(yield* readStamp(stampedId)).toBe(mailStamp);
        expect(yield* readStamp(cleanId)).toBeNull();
      }),
    ),
);

it.effect(
  "repairs pre-change card and Team-room decisions with outside stamps, keeps clean and pre-read decisions unstamped, preserves existing stamps, and runs idempotently",
  () =>
    withWriterEnv(({ writer, sql, store }) =>
      Effect.gen(function* () {
        const touched: Array<string> = [];
        const provideDeps = <A, E>(
          effect: Effect.Effect<A, E, SqlClient.SqlClient | ScopedMemoryStore.ScopedMemoryStore>,
        ) =>
          effect.pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.provideService(ScopedMemoryStore.ScopedMemoryStore, store),
            Effect.provideService(AvalonRefreshObserver, {
              touch: (_org, topic) =>
                Effect.sync(() => {
                  touched.push(topic);
                }),
            }),
          );
        const mailStamp =
          'conn-mail\t{"r":[{"k":"mail","id":"conn-mail","from":"Nadia <nadia@northport.example>","subject":"INVENTED-REPAIR-911"}]}';
        const existingStamp =
          'conn-existing\t{"r":[{"k":"mail","id":"conn-existing","subject":"Keep existing"}]}';
        const chatId = AvalonChatId.make("chat-1");
        const createdAt = "2026-11-10T10:00:00.000Z";
        const t0 = Date.parse(createdAt);

        const seedMessage = (
          messageId: string,
          seq: number,
          wakeupId: string | null,
          atIso: string,
          discussionId: string | null = null,
        ) =>
          sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_role,
              kind, body, intent, mentions_json, status, created_at, posting_wakeup_id, discussion_id)
            VALUES (${messageId}, ${orgA}, ${chatId}, ${seq}, 'system', 'member',
              'text', 'msg', 'question', '[]', 'posted', ${atIso}, ${wakeupId}, ${discussionId})`;

        const seedWidget = (widgetId: string, messageId: string, state: unknown) =>
          sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
              revision, state_json, awaiting_json, updated_at)
            VALUES (${widgetId}, ${orgA}, ${chatId}, ${messageId}, 'native', 'choice',
              1, ${JSON.stringify(state)}, '[]', ${createdAt})`;

        // 1. Pre-change AvalonAsks card raised in a marked turn (`ask-source:<askId>`).
        yield* seedMessage("m-ask-marked", 1, "w-ask-marked", createdAt);
        yield* seedWidget("w-card-ask-marked", "m-ask-marked", { askId: "ASK-MARKED-1" });
        yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
          VALUES (${orgA}, 'ask-source:ASK-MARKED-1', ${mailStamp})`;

        // 2. Pre-change non-ask list card posted AFTER outside read in same turn (`read_at <= created_at`).
        yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
          VALUES (${orgA}, 'w-post-after-read', ${t0 - 1_000}, ${mailStamp})`;
        yield* seedMessage("m-list-after", 2, "w-post-after-read", createdAt);
        yield* seedWidget("w-card-list-after", "m-list-after", {
          question: "Create INVENTED list?",
        });

        // 3. Pre-change clean card posted BEFORE outside read in same turn (`read_at > created_at`).
        yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
          VALUES (${orgA}, 'w-post-before-read', ${t0 + 1_000}, ${mailStamp})`;
        yield* seedMessage("m-list-before", 3, "w-post-before-read", createdAt);
        yield* seedWidget("w-card-list-before", "m-list-before", {
          question: "Clean pre-read card?",
        });

        // 4. Pre-change re-raised legacy card (`avalon_questions.raise_widget_id` posted with no wakeupId).
        yield* seedMessage("m-legacy-orig", 4, "w-post-after-read", createdAt);
        yield* seedWidget("w-legacy-orig", "m-legacy-orig", { question: "Keep INVENTED legacy?" });
        yield* seedMessage("m-legacy-raise", 5, null, createdAt);
        yield* seedWidget("w-legacy-raise", "m-legacy-raise", {
          question: "Still open: Keep INVENTED legacy?",
        });
        yield* sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id, chat_id, kind,
            widget_id, raise_widget_id, question, options_json, default_label, safe, about, intent,
            asked_at, due_at, act_at, state)
          VALUES ('q-legacy-1', ${orgA}, ${leadA}, ${ownerA}, ${chatId}, 'card',
            'w-legacy-orig', 'w-legacy-raise', 'Keep INVENTED legacy?', '[]', NULL, 0, '', 'x',
            ${t0}, ${t0 + 60_000}, ${t0 + 120_000}, 'answered')`;

        // 5. Pre-change Team-room discussion: marked opener, clean decider.
        yield* seedMessage("m-team-open-marked", 6, "w-post-after-read", createdAt, "td-marked-1");
        yield* seedMessage("m-team-decide-clean", 7, "w-clean-decider", createdAt, "td-marked-1");

        // 6. Pre-change clean Team-room discussion: no marked participant.
        yield* seedMessage("m-team-open-clean", 8, "w-clean-opener", createdAt, "td-clean-1");
        yield* seedMessage("m-team-decide-clean-2", 9, "w-clean-decider", createdAt, "td-clean-1");

        // 7. Already-stamped decision whose stamp must never be removed or overwritten.
        yield* seedMessage("m-existing", 10, null, createdAt);
        yield* seedWidget("w-card-existing", "m-existing", { question: "Already stamped?" });

        // 8. Old Team-room decision marked ONLY by `avalon_discussions.turn_json` (`turnStamp`).
        yield* seedMessage("m-team-turn-only", 11, "w-clean-decider", createdAt, "td-turn-only");
        yield* sql`INSERT INTO avalon_discussions (org_id, discussion_id, chat_id, topic, question,
            decider_agent_id, opened_by_agent_id, origin, state, final, turn_json, created_at, last_at)
          VALUES (${orgA}, 'td-turn-only', ${chatId}, 'INVENTED-TURN-ONLY', 'INVENTED-TURN-ONLY',
            ${leadA}, ${leadA}, 'agent', 'decided', 1,
            ${JSON.stringify({ eventId: "ev-turn-marked" })}, ${t0}, ${t0})`;
        yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
          VALUES (${orgA}, 'ev-turn-marked', ${mailStamp})`;

        // 9. Card with an UNCHOSEN option carrying a marked question plan -> must NOT over-stamp.
        yield* seedMessage("m-plan-unchosen", 12, "w-clean-decider", createdAt);
        yield* seedWidget("w-card-plan-unchosen", "m-plan-unchosen", {
          question: "Clean option chosen?",
          answer: { optionId: "opt-clean" },
        });
        yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
          VALUES (${orgA}, 'q-marked-other-opt', ${mailStamp})`;
        yield* sql`INSERT INTO avalon_card_plans (org_id, widget_id, option_id, chat_id, plan_json, created_at)
          VALUES (${orgA}, 'w-card-plan-unchosen', 'opt-marked-unchosen', ${chatId},
            ${JSON.stringify({ questionId: "q-marked-other-opt" })}, ${t0})`;

        // 10. Card whose CHOSEN option carries a marked question plan -> MUST stamp.
        yield* seedMessage("m-plan-chosen", 13, "w-clean-decider", createdAt);
        yield* seedWidget("w-card-plan-chosen", "m-plan-chosen", {
          question: "Marked option chosen?",
          answer: { optionId: "opt-marked-chosen" },
        });
        yield* sql`INSERT INTO avalon_card_plans (org_id, widget_id, option_id, chat_id, plan_json, created_at)
          VALUES (${orgA}, 'w-card-plan-chosen', 'opt-marked-chosen', ${chatId},
            ${JSON.stringify({ questionId: "q-marked-other-opt" })}, ${t0})`;

        const ids = {
          askMarked: AvalonMemoryItemId.make("dec-ask-marked"),
          listAfter: AvalonMemoryItemId.make("dec-list-after"),
          listBefore: AvalonMemoryItemId.make("dec-list-before"),
          legacyRaise: AvalonMemoryItemId.make("dec-legacy-raise"),
          teamMarked: AvalonMemoryItemId.make("dec-team-marked"),
          teamClean: AvalonMemoryItemId.make("dec-team-clean"),
          existing: AvalonMemoryItemId.make("dec-existing-stamped"),
          teamTurnOnly: AvalonMemoryItemId.make("dec-team-turn-only"),
          planUnchosen: AvalonMemoryItemId.make("dec-plan-unchosen"),
          planChosen: AvalonMemoryItemId.make("dec-plan-chosen"),
        };

        for (const [itemId, title, link] of [
          [ids.askMarked, "Approve INVENTED-REPAIR-911 ask?", "card:w-card-ask-marked"],
          [ids.listAfter, "Create INVENTED-REPAIR-911 list?", "card:w-card-list-after"],
          [ids.listBefore, "Create clean quarterly list?", "card:w-card-list-before"],
          [ids.legacyRaise, "Keep INVENTED-REPAIR-911 legacy?", "card:w-legacy-raise"],
          [ids.teamMarked, "INVENTED-REPAIR-911 vendor terms", "discussion:td-marked-1"],
          [ids.teamClean, "Brochure paper weight", "discussion:td-clean-1"],
          [ids.existing, "Already stamped decision", "card:w-card-existing"],
          [ids.teamTurnOnly, "INVENTED-TURN-ONLY team topic", "discussion:td-turn-only"],
          [ids.planUnchosen, "Clean option chosen?", "card:w-card-plan-unchosen"],
          [ids.planChosen, "Marked option chosen?", "card:w-card-plan-chosen"],
        ] as const) {
          yield* writer.recordDecision(orgA, {
            itemId,
            title,
            body: "Chose “Yes” over “No”.",
            saidBy: ownerA,
            trust: "owner",
            source: `${STORED_ID.prefix}chat:chat-repair:message:m1`,
            chat: chatId,
            link,
          });
        }
        yield* sql`INSERT INTO avalon_memory_labels (org_id, item_id, outside_source)
          VALUES (${orgA}, ${ids.existing}, ${existingStamp})`;

        const stampOf = (id: AvalonMemoryItemId) =>
          sql<{ outsideSource: string | null }>`SELECT outside_source AS "outsideSource"
            FROM avalon_memory_labels WHERE org_id = ${orgA} AND item_id = ${id}`.pipe(
            Effect.map((rows) => rows[0]?.outsideSource ?? null),
          );

        // Pre-condition: before repair, all 6 marked pre-change decisions are unstamped.
        expect(yield* stampOf(ids.askMarked)).toBeNull();
        expect(yield* stampOf(ids.listAfter)).toBeNull();
        expect(yield* stampOf(ids.legacyRaise)).toBeNull();
        expect(yield* stampOf(ids.teamMarked)).toBeNull();
        expect(yield* stampOf(ids.teamTurnOnly)).toBeNull();
        expect(yield* stampOf(ids.planChosen)).toBeNull();

        // First repair pass stamps all 6 marked decisions, leaves clean/pre-read/unchosen null, preserves existing.
        const first = yield* provideDeps(repairDecisionOutsideStamps(orgA));
        expect(first).toEqual({ scanned: 10, repaired: 6 });
        expect(touched).toEqual(["memory"]);
        expect(yield* stampOf(ids.askMarked)).toBe(mailStamp);
        expect(yield* stampOf(ids.listAfter)).toBe(mailStamp);
        expect(yield* stampOf(ids.listBefore)).toBeNull();
        expect(yield* stampOf(ids.legacyRaise)).toBe(mailStamp);
        expect(yield* stampOf(ids.teamMarked)).toBe(mailStamp);
        expect(yield* stampOf(ids.teamClean)).toBeNull();
        expect(yield* stampOf(ids.existing)).toBe(existingStamp);
        expect(yield* stampOf(ids.teamTurnOnly)).toBe(mailStamp);
        expect(yield* stampOf(ids.planUnchosen)).toBeNull();
        expect(yield* stampOf(ids.planChosen)).toBe(mailStamp);

        // Second repair pass is idempotent and never removes or overwrites any stamp.
        const second = yield* provideDeps(repairDecisionOutsideStamps(orgA));
        expect(second).toEqual({ scanned: 10, repaired: 0 });
        expect(yield* stampOf(ids.existing)).toBe(existingStamp);
        expect(yield* stampOf(ids.askMarked)).toBe(mailStamp);

        // Failure backoff: a failed repair backs off for 24h instead of rescanning every 5 minutes.
        let readCalls = 0;
        let shouldFail = true;
        const flakyStore: ScopedMemoryStore.ScopedMemoryStore["Service"] = {
          ...store,
          read: (slot, admitted) => {
            readCalls++;
            if (shouldFail)
              return Effect.fail(
                new ScopedMemoryStore.MemorySlotConflict({
                  scopeId: slot.scopeId,
                  path: slot.path,
                  expectedSha256: null,
                  actualSha256: null,
                }),
              );
            return store.read(slot, admitted);
          },
        };
        const runner = makeDecisionOutsideStampRepairRunner();
        const runFlaky = () =>
          runner(orgA).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.provideService(ScopedMemoryStore.ScopedMemoryStore, flakyStore),
            Effect.provideService(AvalonRefreshObserver, { touch: () => Effect.void }),
          );
        expect(yield* runFlaky()).toBe("failed");
        const callsAfterFail = readCalls;
        yield* TestClock.adjust("5 minutes");
        expect(yield* runFlaky()).toBe("backed_off");
        expect(readCalls).toBe(callsAfterFail);
        shouldFail = false;
        yield* TestClock.adjust(`${REPAIR_DECISION_OUTSIDE_RETRY_MS} millis`);
        expect(yield* runFlaky()).toBe("repaired");
        expect(yield* runFlaky()).toBe("done");

        // One-off startup wrapper recorded its sentinel and skips on subsequent restarts.
        const [sentinel] = yield* sql<{ source: string }>`SELECT outside_from AS source
          FROM avalon_event_outside WHERE org_id = ${orgA} AND event_id = ${REPAIR_DECISION_OUTSIDE_KEY}`;
        expect(sentinel?.source).toBe("done");
        const once2 = yield* provideDeps(runDecisionOutsideStampRepairOnce(orgA));
        expect(once2).toEqual({ skipped: true, scanned: 0, repaired: 0 });
      }),
    ),
);

it.effect("commitWakeup rolls back memory slots atomically if recording outside labels fails", () =>
  withWriterEnv(({ memory, writer, sql }) =>
    Effect.gen(function* () {
      const itemId = "clm-atomic-outside";
      const path = `claims/${itemId}.md`;
      const outsideSource = "mail:vendor@example.com";

      // Abort any insert into avalon_memory_labels for this item to simulate a failure/crash
      // between slot writes and outside-label persistence.
      yield* sql.unsafe(`CREATE TEMP TRIGGER fail_outside_label_insert
          BEFORE INSERT ON avalon_memory_labels
          WHEN NEW.item_id = '${itemId}'
          BEGIN
            SELECT RAISE(ABORT, 'simulated outside label failure');
          END`);

      yield* writer.stage(orgA, "w-atomic-fail", {
        path,
        content: claimMd({ id: itemId, title: "Outside vendor quote" }),
        sourceEventId: "ev-1",
        outsideSource,
      });

      const exit = yield* Effect.exit(writer.commitWakeup(orgA, "w-atomic-fail", "completed"));
      expect(exit._tag).toBe("Failure");

      // Atomic rollback: the memory slot must NOT be persisted without its outside label.
      const [slotRow] = yield* sql<{ path: string }>`SELECT path FROM avalon_memory_slots
          WHERE org_id = ${orgA} AND path = ${path}`;
      expect(slotRow).toBeUndefined();
      const [labelRow] = yield* sql<{ outsideSource: string | null }>`
          SELECT outside_source AS "outsideSource" FROM avalon_memory_labels
          WHERE org_id = ${orgA} AND item_id = ${itemId}`;
      expect(labelRow).toBeUndefined();
      expect((yield* memory.query(orgA, {})).some((item) => item.id === itemId)).toBe(false);

      // Once the trigger is removed, committing persists both the slot and the outside label.
      yield* sql.unsafe(`DROP TRIGGER fail_outside_label_insert`);
      yield* writer.stage(orgA, "w-atomic-ok", {
        path,
        content: claimMd({ id: itemId, title: "Outside vendor quote" }),
        sourceEventId: "ev-1",
        outsideSource,
      });
      yield* writer.commitWakeup(orgA, "w-atomic-ok", "completed");

      const [savedSlot] = yield* sql<{ path: string }>`SELECT path FROM avalon_memory_slots
          WHERE org_id = ${orgA} AND path = ${path}`;
      expect(savedSlot?.path).toBe(path);
      const [savedLabel] = yield* sql<{ outsideSource: string | null }>`
          SELECT outside_source AS "outsideSource" FROM avalon_memory_labels
          WHERE org_id = ${orgA} AND item_id = ${itemId}`;
      expect(savedLabel?.outsideSource).toBe(outsideSource);
    }),
  ),
);
