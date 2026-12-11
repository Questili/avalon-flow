import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  KIN_SCOPE_COMPANY,
  KinAgentId,
  KinChatId,
  KinMemoryItemId,
  KinOrgId,
  KinPersonId,
  type KinScopeId,
  kinPrivateScopeId,
} from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import * as KinChatHub from "../chat/KinChatHub.ts";
import * as KinChatRepository from "../chat/KinChatRepository.ts";
import { KinRefreshObserver } from "../chat/KinRefreshHub.ts";
import { leaverChatOwn } from "../people/leaver.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { collectBlobGarbage } from "../storage/BlobRefs.ts";
import * as BlobStore from "../storage/BlobStore.ts";
import * as ScopedMarkdownMemory from "../storage/ScopedMarkdownMemory.ts";
import * as ScopedMemoryStore from "../storage/ScopedMemoryStore.ts";
import * as Memory from "./Memory.ts";
import * as MemoryCache from "./MemoryCache.ts";
import { MemoryConfig } from "./MemoryConfig.ts";
import * as MemoryWriter from "./MemoryWriter.ts";
import * as SecretScan from "./secretScan.ts";

const orgA = KinOrgId.make("org-writer");
const leadA = KinAgentId.make("lead-writer");
const ownerA = KinPersonId.make("owner-writer");
const leaverA = KinPersonId.make("leaver-1");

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
source: "${input.source ?? "kin:chat:c1:message:m1"}"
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
  }) => Effect.Effect<A, E>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "kin-writer-test-" });
      const sqlite = makeMigratedSqliteLayer();
      const blobsLayer = BlobStore.layer(path.join(root, "blobs"));
      const storage = ScopedMemoryStore.layer.pipe(
        Layer.provideMerge(ScopedMarkdownMemory.layer),
        Layer.provideMerge(blobsLayer),
      );
      const configLayer = Layer.succeed(MemoryConfig, {
        baseDirectory: path.join(root, "kin"),
        repositories: [{ orgId: orgA, repoUrl: "local", path: encodeURIComponent(orgA) }],
      });
      const authorityLayer = Layer.succeed(MemoryWriter.MemoryWriterAuthority, {
        resolve: (orgId, wakeupId) =>
          Effect.succeed({
            orgId,
            wakeupId,
            agentId: leadA,
            level: "L1" as const,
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
                  source: "kin:chat:c1:message:m1",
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
        Layer.succeed(KinRefreshObserver, { touch: () => Effect.void }),
        Layer.succeed(Memory.MemoryRecoveryHooks, { notify: () => Effect.void }),
        Layer.succeed(MemoryWriter.MemoryWriterHooks, { notify: () => Effect.void }),
      ).pipe(Layer.provideMerge(sqlite));
      const fullStorage = storage.pipe(Layer.provideMerge(baseLayer));
      const memoryLayer = Memory.layer.pipe(Layer.provideMerge(fullStorage));
      const writerLayer = MemoryWriter.layer.pipe(Layer.provideMerge(memoryLayer));

      return yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO kin_orgs (org_id, name, created_at)
          VALUES (${orgA}, 'Acme', '2026-12-01T00:00:00.000Z')`;
        yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, access, created_at)
          VALUES (${ownerA}, ${orgA}, 'owner', 'Owner', 'owner', '2026-12-01T00:00:00.000Z')`;
        yield* sql`INSERT INTO kin_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES (${leadA}, ${orgA}, 'Chief', 'lead', ${ownerA}, '2026-12-01T00:00:00.000Z')`;
        yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, direct_key, title, created_at, last_seq)
          VALUES ('chat-1', ${orgA}, 'direct', ${`${ownerA}:${leadA}`}, 'Owner', '2026-12-01T00:00:00.000Z', 0)`;
        yield* sql`INSERT INTO kin_leads (agent_id, org_id, name, level, level_since, models_json, worker_projects_json, owner_chat_id)
          VALUES (${leadA}, ${orgA}, 'Chief', 'L1', '2026-12-01T00:00:00.000Z', '{}', '[]', 'chat-1')`;
        const memory = yield* Memory.Memory;
        const writer = yield* MemoryWriter.MemoryWriter;
        const store = yield* ScopedMemoryStore.ScopedMemoryStore;
        const blobs = yield* BlobStore.BlobStore;
        return yield* fn({ memory, writer, store, blobs, sql });
      }).pipe(Effect.provide(writerLayer));
    }),
  ).pipe(Effect.provide(NodeServices.layer));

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

        const item = yield* memory.readItem(orgA, KinMemoryItemId.make("clm-1"));
        expect(item.head.title).toBe("Initial claim");

        // Relabel (share with team)
        const shared = yield* writer.relabel(orgA, {
          itemId: KinMemoryItemId.make("clm-1"),
          sensitive: false,
          person: ownerA,
        });
        expect(shared.head.sensitive).toBe(false);

        // Retire and restore
        expect(
          yield* writer.retire(orgA, { itemId: KinMemoryItemId.make("clm-1"), by: "owner" }),
        ).toEqual({ retired: true });
        expect(yield* writer.restore(orgA, { itemId: KinMemoryItemId.make("clm-1") })).toEqual({
          restored: true,
        });

        // Record decision
        expect(
          yield* writer.recordDecision(orgA, {
            itemId: KinMemoryItemId.make("dec-1"),
            title: "Approved Q1 budget",
            body: "Budget approved by owner.",
            saidBy: ownerA,
            trust: "owner",
            source: "kin:chat:c1:message:m1",
            chat: KinChatId.make("c1"),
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
          Effect.succeed("Owner"),
        );
        expect(saved.text).toBe("Always confirm before sending.\n");
        const conflict = yield* writer
          .saveRulesBook(
            { orgId: orgA, text: "Stale write", revision: initialRules.revision },
            Effect.succeed("Owner"),
          )
          .pipe(Effect.flip);
        expect(conflict._tag).toBe("KinMemoryRulesChanged");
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

        const admitted = new Set<KinScopeId>([KIN_SCOPE_COMPANY]);
        const beforeVersions = yield* store.history(
          { orgId: orgA, scopeId: KIN_SCOPE_COMPANY, path: "claims/clm-quoted.md" },
          admitted,
        );
        expect(beforeVersions.length).toBe(1);
        const taintedSha = beforeVersions[0]!.sha256;
        expect(yield* blobs.has(taintedSha)).toBe(true);

        // Message m1 is absent/deleted from kin_messages, so stripQuotes must erase the quote.
        yield* writer.stripQuotes(orgA);

        const afterItem = yield* memory.readItem(orgA, KinMemoryItemId.make("clm-quoted"));
        expect(afterItem.head.quote).toBeUndefined();

        // Historical version holding the tainted quote must have been dropped.
        const afterVersions = yield* store.history(
          { orgId: orgA, scopeId: KIN_SCOPE_COMPANY, path: "claims/clm-quoted.md" },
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

it.effect("leaverChatOwn atomically purges departing person's private memory scope", () =>
  withWriterEnv(({ store, sql }) =>
    Effect.gen(function* () {
      const privateScope = kinPrivateScopeId(leaverA);
      yield* store.write(
        { orgId: orgA, scopeId: privateScope, path: "USER.md" },
        { content: "Leaver private preferences", by: "agent", admitted: new Set([privateScope]) },
      );
      yield* store.write(
        { orgId: orgA, scopeId: KIN_SCOPE_COMPANY, path: "MEMORY.md" },
        { content: "Company shared memory", by: "agent", admitted: new Set([KIN_SCOPE_COMPANY]) },
      );

      yield* leaverChatOwn({
        orgId: orgA,
        gone: { personId: leaverA, displayName: "Leaver" },
        removedAt: 2000,
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            KinChatHub.layer.pipe(Layer.provideMerge(KinChatRepository.layer)),
            Layer.succeed(ScopedMemoryStore.ScopedMemoryStore, store),
            Layer.succeed(KinRefreshObserver, { touch: () => Effect.void }),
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
          { orgId: orgA, scopeId: KIN_SCOPE_COMPANY, path: "MEMORY.md" },
          new Set([KIN_SCOPE_COMPANY]),
        ),
      ).toBe("Company shared memory");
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
        expect((yield* memory.readItem(orgA, KinMemoryItemId.make("clm-dream"))).head.title).toBe(
          "Dreamed insight",
        );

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
