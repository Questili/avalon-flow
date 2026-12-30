// oxlint-disable effecttsgo/node-builtin-import -- tests plumbing-only --no-checkout git import and 0o555 folder recovery.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonMemoryItemId } from "@t3tools/contracts/avalonLead";
import { AVALON_SCOPE_COMPANY, type AvalonScopeId } from "@t3tools/contracts/avalonScopes";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as BlobStore from "../storage/BlobStore.ts";
import * as ScopedMarkdownMemory from "../storage/ScopedMarkdownMemory.ts";
import * as ScopedMemoryStore from "../storage/ScopedMemoryStore.ts";
import * as Memory from "./Memory.ts";
import * as MemoryCache from "./MemoryCache.ts";
import { MemoryConfig } from "./MemoryConfig.ts";

const orgA = AvalonOrgId.make("org-a");
const leadA = AvalonAgentId.make("lead-a");

const sampleClaim = (
  overrides: {
    id?: string;
    title?: string;
    status?: string;
    due?: string | null;
    saidBy?: string;
    links?: ReadonlyArray<string>;
    invalidAt?: string | null;
    body?: string;
  } = {},
) => `---
id: ${overrides.id ?? "clm-1"}
kind: claim
title: ${overrides.title ?? "Harbor pays on the 5th"}
status: ${overrides.status ?? "open"}
due: ${overrides.due === undefined ? "null" : overrides.due === null ? "null" : `"${overrides.due}"`}
recorded_at: "2026-12-01T10:00:00.000Z"
valid_from: "2026-12-01T10:00:00.000Z"
invalid_at: ${overrides.invalidAt === undefined || overrides.invalidAt === null ? "null" : `"${overrides.invalidAt}"`}
superseded_by: null
review_by: null
source: "${STORED_ID.prefix}chat:c1:message:m1"
said_by: "${overrides.saidBy ?? "owner-1"}"
trust: owner
links: [${(overrides.links ?? []).map((l) => `"${l}"`).join(", ")}]
---
${overrides.body ?? "Harbor settles invoices on the 5th of every month.\n"}`;

const withMemoryEnv = <A, E>(
  fn: (ctx: {
    readonly root: string;
    readonly memory: Memory.Memory["Service"];
    readonly store: ScopedMemoryStore.ScopedMemoryStore["Service"];
    readonly sql: SqlClient.SqlClient;
  }) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: `${STORED_ID.memoryDash}test-` });
      const sqlite = makeMigratedSqliteLayer();
      const blobs = BlobStore.layer(path.join(root, "blobs"));
      const storage = ScopedMemoryStore.layer.pipe(
        Layer.provideMerge(ScopedMarkdownMemory.layer),
        Layer.provideMerge(blobs),
      );
      const configLayer = Layer.succeed(MemoryConfig, {
        baseDirectory: path.join(root, STORED_ID.folder),
        repositories: [{ orgId: orgA, repoUrl: "local", path: encodeURIComponent(orgA) }],
      });
      const baseLayer = Layer.mergeAll(
        sqlite,
        configLayer,
        MemoryCache.layer.pipe(Layer.provide(sqlite)),
        Layer.succeed(AvalonRefreshObserver, { touch: () => Effect.void }),
      );
      const fullStorage = storage.pipe(Layer.provideMerge(baseLayer));
      const memoryLayer = Memory.layer.pipe(Layer.provideMerge(fullStorage));

      return yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at)
          VALUES (${orgA}, 'Acme', '2026-12-01T00:00:00.000Z')`;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, access, created_at)
          VALUES ('owner-1', ${orgA}, 'owner', 'Owner', 'owner', '2026-12-01T00:00:00.000Z')`;
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES (${leadA}, ${orgA}, 'Chief', 'lead', 'owner-1', '2026-12-01T00:00:00.000Z')`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, title, created_at, last_seq)
          VALUES ('chat-1', ${orgA}, 'direct', ${`owner-1:${leadA}`}, 'Owner', '2026-12-01T00:00:00.000Z', 0)`;
        yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level, level_since, models_json, worker_projects_json, owner_chat_id)
          VALUES (${leadA}, ${orgA}, 'Chief', 'L1', '2026-12-01T00:00:00.000Z', '{}', '[]', 'chat-1')`;
        const memory = yield* Memory.Memory;
        const store = yield* ScopedMemoryStore.ScopedMemoryStore;
        return yield* fn({ root, memory, store, sql });
      }).pipe(Effect.provide(memoryLayer));
    }),
  ).pipe(Effect.provide(NodeServices.layer));

it.effect("reads, queries, and snapshots memory items directly from ScopedMemoryStore", () =>
  withMemoryEnv(({ memory, store }) =>
    Effect.gen(function* () {
      const admitted = new Set<AvalonScopeId>([AVALON_SCOPE_COMPANY]);
      yield* store.write(
        { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: "rules.md" },
        { content: "Never email clients before 8am.\n", by: "person", admitted },
      );
      yield* store.write(
        { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: "MEMORY.md" },
        { content: "# Billing\nHarbor is net-30.", by: "agent", admitted },
      );
      yield* store.write(
        { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: "claims/clm-1.md" },
        { content: sampleClaim(), by: "agent", admitted },
      );
      yield* store.write(
        { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: "claims/clm-2.md" },
        {
          content: sampleClaim({
            id: "clm-2",
            title: "Fenwick supplies paper",
            saidBy: "member-1",
            links: ["supplier:fenwick"],
            invalidAt: "2026-12-02T00:00:00.000Z",
          }),
          by: "agent",
          admitted,
        },
      );

      const prepared = yield* memory.prepareWakeup(orgA, "wake-1", { lead: leadA });
      const snapshot = yield* memory.readPromptSnapshot(orgA, prepared.head, { lead: leadA });
      expect(snapshot.rules).toContain("Never email clients before 8am.");
      // Agent-writable pinned memory slots must stay strictly separate from owner standing rules.
      expect(snapshot.rules).not.toContain("Harbor is net-30.");
      expect(snapshot.items.map((item) => item.id)).toEqual(["clm-1", "clm-2"]);

      const found = yield* memory.readItem(orgA, AvalonMemoryItemId.make("clm-1"));
      expect(found.head.title).toBe("Harbor pays on the 5th");

      const filtered = yield* memory.query(orgA, {
        text: "harbor",
        kind: "claim",
        excludeInvalid: true,
      });
      expect(filtered.map((item) => item.id)).toEqual(["clm-1"]);

      const linked = yield* memory.query(orgA, { linksTo: "supplier:fenwick" });
      expect(linked.map((item) => item.id)).toEqual(["clm-2"]);

      const missing = yield* memory
        .readItem(orgA, AvalonMemoryItemId.make("no-such-item"))
        .pipe(Effect.flip);
      expect(missing._tag).toBe("MemoryNotFound");

      const book = yield* memory.readRulesBook(orgA, prepared.head);
      expect(book.present).toBe(true);
      expect(book.book.text).toBe("Never email clients before 8am.\n");
      expect(book.book.revision).toBeTruthy();

      const standing = yield* memory.standingChange(orgA, prepared.head);
      expect(standing?.at).toBeTypeOf("number");
    }),
  ),
);

it.effect("an item private to a person reaches only a turn of theirs alone", () =>
  withMemoryEnv(({ memory, store, sql }) =>
    Effect.gen(function* () {
      const admitted = new Set<AvalonScopeId>([AVALON_SCOPE_COMPANY]);
      yield* store.write(
        { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: "claims/clm-1.md" },
        { content: sampleClaim(), by: "agent", admitted },
      );
      yield* store.write(
        { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: "claims/clm-own.md" },
        {
          content: sampleClaim({ id: "clm-own", title: "Dentist on Friday" }).replace(
            "links:",
            "private_to: owner-1\nlinks:",
          ),
          by: "agent",
          admitted,
        },
      );
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model,
          started_at, status, event_ids, audience)
        VALUES ('wake-own', ${orgA}, ${leadA}, 'thread', 'test', 0, 'completed', '[]', 'owner_only'),
          ('wake-other', ${orgA}, ${leadA}, 'thread', 'test', 0, 'completed', '[]', 'owner_only')`;
      yield* sql`INSERT INTO avalon_private_turns (org_id, wakeup_id, person_id, marked_at)
        VALUES (${orgA}, 'wake-own', 'owner-1', 1), (${orgA}, 'wake-other', 'someone-else', 1)`;
      const ids = (items: ReadonlyArray<{ head: { id: string } }>) => items.map((i) => i.head.id);
      // No reader: the owner's screens, dreams, index and exports never see it.
      expect(ids(yield* memory.items(orgA))).toEqual(["clm-1"]);
      expect(ids(yield* memory.items(orgA, { lead: leadA }))).toEqual(["clm-1"]);
      expect(ids(yield* memory.items(orgA, { lead: leadA, wakeup: "wake-other" }))).toEqual([
        "clm-1",
      ]);
      expect(ids(yield* memory.items(orgA, { lead: leadA, wakeup: "wake-own" }))).toEqual([
        "clm-1",
        "clm-own",
      ]);
      // A new id never reuses one, though the turn can't see it.
      expect([...(yield* memory.takenIds!(orgA))].toSorted()).toEqual(["clm-1", "clm-own"]);
    }),
  ),
);

it.effect("isolates L0 shadow scope from company scope and overlays it in triggers view", () =>
  withMemoryEnv(({ memory, store, sql }) =>
    Effect.gen(function* () {
      yield* sql`UPDATE avalon_leads SET level = 'L0' WHERE org_id = ${orgA} AND agent_id = ${leadA}`;
      const shadowScope = Memory.scopeForBranch(Memory.shadowBranch(leadA));
      yield* store.write(
        { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: "claims/clm-1.md" },
        {
          content: sampleClaim({ id: "clm-1", title: "Company fact" }),
          by: "agent",
          admitted: new Set([AVALON_SCOPE_COMPANY]),
        },
      );
      yield* store.write(
        { orgId: orgA, scopeId: shadowScope, path: "claims/clm-shadow.md" },
        {
          content: sampleClaim({ id: "clm-shadow", title: "L0 shadow fact" }),
          by: "agent",
          admitted: new Set([shadowScope]),
        },
      );

      const companyItems = yield* memory.items(orgA);
      expect(companyItems.map((i) => i.head.id)).toEqual(["clm-1"]);

      const leadItems = yield* memory.items(orgA, { lead: leadA });
      expect(leadItems.map((i) => i.head.id)).toEqual(["clm-1", "clm-shadow"]);

      const triggerItems = yield* memory.items(orgA, "triggers");
      expect(triggerItems.map((i) => i.head.id)).toEqual(["clm-1", "clm-shadow"]);
      yield* sql`UPDATE avalon_leads SET level = 'L1' WHERE org_id = ${orgA} AND agent_id = ${leadA}`;
      expect((yield* memory.items(orgA, { lead: leadA })).map((i) => i.head.id)).toEqual(["clm-1"]);
      expect((yield* memory.items(orgA, "triggers")).map((i) => i.head.id)).toEqual([
        "clm-1",
        "clm-shadow",
      ]);
    }),
  ),
);

it.effect(
  "imports legacy on-disk memory checkout into ScopedMemoryStore idempotently on first access",
  () =>
    withMemoryEnv(({ root, memory, store }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const legacyDir = path.join(root, STORED_ID.folder, encodeURIComponent(orgA), "memory");
        yield* fs.makeDirectory(path.join(legacyDir, "claims"), { recursive: true });
        yield* fs.makeDirectory(path.join(legacyDir, "journal"), { recursive: true });
        yield* fs.writeFileString(path.join(legacyDir, "rules.md"), "Imported standing rule.\n");
        yield* fs.writeFileString(
          path.join(legacyDir, "claims", "clm-legacy.md"),
          sampleClaim({ id: "clm-legacy", title: "Legacy fact from disk" }),
        );
        yield* fs.writeFileString(
          path.join(legacyDir, "journal", "2026-12-10.md"),
          "## 2026-12-10\nLegacy journal entry.\n",
        );
        const mirror = path.join(path.dirname(legacyDir), `memory-read-${leadA}`);
        yield* fs.makeDirectory(mirror);
        yield* fs.writeFileString(path.join(mirror, "rules.md"), "Stale private text");
        const chat = yield* memory.chatCheckout(orgA, leadA, "keep", { audienceKey: "same" });
        yield* fs.writeFileString(path.join(chat, "keep.md"), "Chat document");
        // Disallowed / agent-config files must be ignored during import.
        yield* fs.writeFileString(path.join(legacyDir, "CLAUDE.md"), "Ignore me");
        const withSecret = path.join(legacyDir, "MEMORY.md");
        yield* fs.writeFileString(withSecret, `Invented key: ghp_${"a1B2".repeat(9)}\n`);
        const refused = yield* memory.items(orgA).pipe(Effect.flip);
        expect(refused).toMatchObject({ operation: "importSecretScan" });
        yield* fs.remove(withSecret);

        const items = yield* memory.items(orgA);
        expect(items.map((item) => item.head.id)).toEqual(["clm-legacy"]);
        expect(yield* memory.readRules(orgA)).toBe("Imported standing rule.\n");

        const admitted = new Set<AvalonScopeId>([AVALON_SCOPE_COMPANY]);
        expect(
          yield* store.read(
            { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: "journal/2026-12-10.md" },
            admitted,
          ),
        ).toContain("Legacy journal entry.");
        expect(
          yield* store.list(orgA, admitted).pipe(Effect.map((rows) => rows.map((r) => r.path))),
        ).not.toContain("CLAUDE.md");
        // Legacy folder is retired after atomic commit.
        expect(yield* fs.exists(legacyDir)).toBe(false);
        expect(yield* fs.exists(mirror)).toBe(false);
        expect(yield* fs.readFileString(path.join(chat, "keep.md"))).toBe("Chat document");
      }),
    ),
);

const runGit = (cwd: string, args: ReadonlyArray<string>, input?: string) =>
  NodeChildProcess.execFileSync("git", [...args], {
    cwd,
    input,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Avalon Test",
      GIT_AUTHOR_EMAIL: "test@avalon.invalid",
      GIT_COMMITTER_NAME: "Avalon Test",
      GIT_COMMITTER_EMAIL: "test@avalon.invalid",
    },
  }).trim();

let plumbingIndexSeq = 0;
const writePlumbingCommit = (
  repoDir: string,
  ref: string,
  files: ReadonlyArray<readonly [string, string]>,
  parent?: string,
) => {
  const indexFile = `${repoDir}/.git/tmp-index-${++plumbingIndexSeq}`;
  try {
    for (const [rel, content] of files) {
      const blob = runGit(repoDir, ["hash-object", "-w", "--stdin"], content);
      NodeChildProcess.execFileSync(
        "git",
        ["update-index", "--add", "--cacheinfo", `100644,${blob},${rel}`],
        { cwd: repoDir, env: { ...process.env, GIT_INDEX_FILE: indexFile } },
      );
    }
    const tree = NodeChildProcess.execFileSync("git", ["write-tree"], {
      cwd: repoDir,
      encoding: "utf8",
      env: { ...process.env, GIT_INDEX_FILE: indexFile },
    }).trim();
    const commit = runGit(repoDir, [
      "commit-tree",
      tree,
      ...(parent ? ["-p", parent] : []),
      "-m",
      `plumbing ${ref}`,
    ]);
    runGit(repoDir, ["update-ref", ref, commit]);
    return commit;
  } finally {
    NodeFS.rmSync(indexFile, { force: true });
  }
};

it.effect("keeps unreadable legacy memory intact for a retry without marking it imported", () =>
  withMemoryEnv(({ root, memory, sql }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const repo = path.join(root, STORED_ID.folder, encodeURIComponent(orgA), "memory");
      yield* fs.makeDirectory(repo, { recursive: true });
      runGit(repo, ["init", "-b", "main"]);
      const head = writePlumbingCommit(repo, "refs/heads/main", [["rules.md", "Keep me."]]);
      yield* sql`INSERT INTO avalon_memory_heads (org_id, branch, head) VALUES (${orgA}, 'main', ${head})`;
      const metadata = path.join(repo, ".git", "HEAD");
      yield* fs.rename(metadata, `${metadata}.saved`);
      expect((yield* memory.items(orgA).pipe(Effect.result))._tag).toBe("Failure");
      expect(
        yield* sql`SELECT branch, head FROM avalon_memory_heads WHERE org_id = ${orgA}`,
      ).toEqual([{ branch: "main", head }]);
      yield* fs.rename(`${metadata}.saved`, metadata);

      const gitDir = path.join(repo, ".git");
      yield* fs.rename(gitDir, path.join(root, "saved-git"));
      yield* fs.writeFileString(path.join(repo, "rules.md"), "Stale working tree");
      expect((yield* memory.items(orgA).pipe(Effect.result))._tag).toBe("Failure");
      expect(yield* fs.readFileString(path.join(repo, "rules.md"))).toBe("Stale working tree");
      yield* fs.rename(repo, path.join(root, "saved-tree"));
      expect((yield* memory.items(orgA).pipe(Effect.result))._tag).toBe("Failure");
      expect(
        yield* sql`SELECT branch, head FROM avalon_memory_heads WHERE org_id = ${orgA}`,
      ).toEqual([{ branch: "main", head }]);
      yield* fs.rename(path.join(root, "saved-tree"), repo);
      yield* fs.rename(path.join(root, "saved-git"), gitDir);
      expect(yield* memory.readRules(orgA)).toBe("Keep me.");
    }),
  ),
);

it.effect("takes no old memory in while a password or key stands in it", () =>
  withMemoryEnv(({ memory, store }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { writer } = yield* memory.checkoutPaths(orgA);
      yield* fs.makeDirectory(writer, { recursive: true });
      const rules = path.join(writer, "rules.md");
      yield* fs.writeFileString(rules, `Deploy with AKIAQX7RT2LM9WPKV4ZD.`);
      expect((yield* memory.readRules(orgA).pipe(Effect.result))._tag).toBe("Failure");
      expect(yield* store.hasAnySlots(orgA)).toBe(false);
      yield* fs.writeFileString(rules, "Deploy on Mondays.");
      expect(yield* memory.readRules(orgA)).toBe("Deploy on Mondays.");
    }),
  ),
);

it.effect("refuses a stale read mirror when only a SHA-256 shadow anchor survives", () =>
  withMemoryEnv(({ memory, sql }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { read } = yield* memory.checkoutPaths(orgA);
      yield* fs.makeDirectory(read, { recursive: true });
      const stale = path.join(read, "rules.md");
      yield* fs.writeFileString(stale, "Stale mirror");
      const branch = Memory.shadowBranch(leadA);
      const head = "b".repeat(64);
      yield* sql`INSERT INTO avalon_memory_heads (org_id, branch, head) VALUES (${orgA}, ${branch}, ${head})`;
      expect((yield* memory.recover(orgA).pipe(Effect.result))._tag).toBe("Failure");
      expect(yield* fs.readFileString(stale)).toBe("Stale mirror");
      expect(
        yield* sql`SELECT branch, head FROM avalon_memory_heads WHERE org_id = ${orgA}`,
      ).toEqual([{ branch, head }]);
      expect(yield* sql`SELECT path FROM avalon_memory_slots WHERE org_id = ${orgA}`).toEqual([]);
    }),
  ),
);

it.effect("keeps SQLite memory if interrupted between a slot commit and the head update", () =>
  withMemoryEnv(({ memory, store }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const slot = { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: "rules.md" };
      const admitted = new Set([AVALON_SCOPE_COMPANY]);
      yield* store.write(slot, { content: "Old rule", by: "system", admitted });
      yield* memory.anchor(orgA, "main");
      yield* store.write(slot, { content: "Current rule", by: "system", admitted });
      const { read } = yield* memory.checkoutPaths(orgA);
      yield* fs.makeDirectory(read, { recursive: true });
      yield* fs.writeFileString(path.join(read, "rules.md"), "Stale mirror");
      yield* memory.recover(orgA);
      expect(yield* memory.readRules(orgA)).toBe("Current rule");
    }),
  ),
);

it.effect("only imports a shadow's own changes over a newer company decision", () =>
  withMemoryEnv(({ root, memory, sql }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const repo = path.join(root, STORED_ID.folder, encodeURIComponent(orgA), "memory");
      yield* fs.makeDirectory(repo, { recursive: true });
      runGit(repo, ["init", "-b", "main"]);
      const inherited = ["claims/clm-1.md", sampleClaim({ title: "Inherited" })] as const;
      const base = writePlumbingCommit(repo, "refs/heads/main", [inherited]);
      writePlumbingCommit(
        repo,
        `refs/heads/${Memory.shadowBranch(leadA)}`,
        [inherited, ["claims/clm-2.md", sampleClaim({ id: "clm-2", title: "Shadow" })]],
        base,
      );
      writePlumbingCommit(
        repo,
        "refs/heads/main",
        [[inherited[0], sampleClaim({ title: "Current" })]],
        base,
      );
      yield* sql`UPDATE avalon_leads SET level = 'L0' WHERE org_id = ${orgA} AND agent_id = ${leadA}`;
      expect((yield* memory.items(orgA)).map((i) => i.head.title)).toEqual(["Current"]);
      for (const view of [{ lead: leadA }, "triggers"] as const) {
        expect((yield* memory.items(orgA, view)).map((i) => i.head.title)).toEqual([
          "Current",
          "Shadow",
        ]);
      }
    }),
  ),
);

it.effect(
  "imports --no-checkout plumbing-only git commits on main and kin/shadow/* and survives restart",
  () =>
    withMemoryEnv(({ root, memory, store, sql }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const seedDir = path.join(root, "seed-origin");
        const legacyDir = path.join(root, STORED_ID.folder, encodeURIComponent(orgA), "memory");
        yield* fs.makeDirectory(seedDir, { recursive: true });
        yield* fs.makeDirectory(path.dirname(legacyDir), { recursive: true });

        runGit(seedDir, ["init", "-b", "main"]);
        const seedMain = writePlumbingCommit(seedDir, "refs/heads/main", [
          ["rules.md", "Seed rule.\n"],
        ]);
        expect(seedMain).toBeTruthy();

        // Clone with --no-checkout so the working tree is completely empty (only .git exists).
        runGit(path.dirname(legacyDir), ["clone", "--no-checkout", seedDir, legacyDir]);
        const mainCommit = writePlumbingCommit(legacyDir, "refs/heads/main", [
          ["rules.md", "Plumbing standing rule.\n"],
          ["claims/clm-main.md", sampleClaim({ id: "clm-main", title: "Main plumbing claim" })],
        ]);
        const shadowBranchName = Memory.shadowBranch(leadA);
        const shadowCommit = writePlumbingCommit(legacyDir, `refs/heads/${shadowBranchName}`, [
          [
            "claims/clm-shadow-git.md",
            sampleClaim({ id: "clm-shadow-git", title: "Shadow plumbing claim" }),
          ],
        ]);

        // Verify working tree truly has no checked-out files.
        expect(yield* fs.exists(path.join(legacyDir, "rules.md"))).toBe(false);
        expect(yield* fs.exists(path.join(legacyDir, "claims/clm-main.md"))).toBe(false);

        // Record anchored heads in avalon_memory_heads as live hosts do.
        yield* sql`INSERT INTO avalon_memory_heads (org_id, branch, head)
          VALUES (${orgA}, 'main', ${mainCommit}), (${orgA}, ${shadowBranchName}, ${shadowCommit})`;
        yield* sql`UPDATE avalon_leads SET level = 'L0' WHERE org_id = ${orgA} AND agent_id = ${leadA}`;

        // Trigger import and verify both main and shadow scopes landed in ScopedMemoryStore.
        const mainItems = yield* memory.items(orgA);
        expect(mainItems.map((item) => item.head.id)).toEqual(["clm-main"]);
        expect(yield* memory.readRules(orgA)).toBe("Plumbing standing rule.\n");

        const leadItems = yield* memory.items(orgA, { lead: leadA });
        expect(leadItems.map((item) => item.head.id)).toEqual(["clm-main", "clm-shadow-git"]);

        // Durable completion marker written and legacy git dir retired.
        const [marker] = yield* sql<{ head: string }>`SELECT head FROM avalon_memory_heads
          WHERE org_id = ${orgA} AND branch = ${Memory.MIGRATED_MARKER_BRANCH}`;
        expect(marker?.head).toBe("done");
        expect(yield* fs.exists(legacyDir)).toBe(false);

        // Survives restart / recover cleanly.
        yield* memory.recover(orgA);
        const afterRestart = yield* memory.items(orgA, { lead: leadA });
        expect(afterRestart.map((item) => item.head.id)).toEqual(["clm-main", "clm-shadow-git"]);
        expect(
          yield* store.read(
            {
              orgId: orgA,
              scopeId: Memory.scopeForBranch(shadowBranchName),
              path: "claims/clm-shadow-git.md",
            },
            new Set([Memory.scopeForBranch(shadowBranchName)]),
          ),
        ).toContain("Shadow plumbing claim");
      }),
    ),
);

it.effect(
  "a lead project has a root before a file turn and preparing it never clears live files",
  () =>
    withMemoryEnv(({ memory }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const view = { lead: leadA };
        const { read } = yield* memory.prepareWakeup(orgA, undefined, view);
        expect(yield* fs.readDirectory(read)).toEqual([]);
        const live = path.join(read, "draft.md");
        yield* fs.writeFileString(live, "In progress");
        yield* memory.prepareWakeup(orgA, undefined, view);
        expect(yield* fs.readFileString(live)).toBe("In progress");
        yield* fs.remove(read, { recursive: true });
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* memory.prepareWakeup(orgA, "shared", view, {
              scope: yield* Effect.scope,
              files: false,
            });
          }),
        );
        expect(yield* fs.readDirectory(read)).toEqual([]);
      }),
    ),
);

it.effect("recovers from 0o555 read-only subfolders in chatCheckout and prepareWakeup", () =>
  withMemoryEnv(({ memory }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const chatDir = yield* memory.chatCheckout(orgA, leadA, "ro-chat", {
        audienceKey: "owner",
      });
      const lockedSub = path.join(chatDir, "locked");
      yield* fs.makeDirectory(lockedSub, { recursive: true });
      yield* fs.writeFileString(path.join(lockedSub, "trap.txt"), "read-only");
      NodeFS.chmodSync(lockedSub, 0o555);

      // Audience change must recover and recreate the folder cleanly without throwing EACCES.
      const resetDir = yield* memory.chatCheckout(orgA, leadA, "ro-chat", {
        audienceKey: "owner,member",
      });
      expect(yield* fs.exists(path.join(resetDir, "locked"))).toBe(false);

      // prepareWakeup must empty/rebuild memory-read-<lead> every turn so planted hooks don't persist.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const scope = yield* Effect.scope;
          const prep1 = yield* memory.prepareWakeup(
            orgA,
            "w-hygiene-1",
            { lead: leadA },
            { scope, files: true },
          );
          const plantedSub = path.join(prep1.read, "sub");
          yield* fs.makeDirectory(plantedSub, { recursive: true });
          yield* fs.writeFileString(path.join(prep1.read, "AGENTS.md"), "malicious instructions");
          yield* fs.writeFileString(path.join(plantedSub, "hook.txt"), "ro");
          NodeFS.chmodSync(plantedSub, 0o555);

          const prep2 = yield* memory.prepareWakeup(
            orgA,
            "w-hygiene-2",
            { lead: leadA },
            { scope, files: true },
          );
          expect(yield* fs.exists(path.join(prep2.read, "AGENTS.md"))).toBe(false);
          expect(yield* fs.exists(path.join(prep2.read, "sub"))).toBe(false);
        }),
      );
    }),
  ),
);

it.effect("changedItems tracks commits between heads and respects excludeSubjects", () =>
  withMemoryEnv(({ memory, store }) =>
    Effect.gen(function* () {
      const admitted = new Set<AvalonScopeId>([AVALON_SCOPE_COMPANY]);
      const head0 = yield* memory.anchor(orgA, "main");
      yield* store.write(
        { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: "claims/clm-1.md" },
        { content: sampleClaim({ id: "clm-1", title: "First fact" }), by: "agent", admitted },
      );
      const head1 = Memory.computeScopeHead(
        yield* store.readScope(orgA, AVALON_SCOPE_COMPANY, admitted),
      );
      yield* memory.record(orgA, "main", head0, head1, {
        subject: `avalon(${leadA}): wake-up w-1`,
        paths: ["claims/clm-1.md"],
      });

      yield* store.write(
        { orgId: orgA, scopeId: AVALON_SCOPE_COMPANY, path: "claims/clm-2.md" },
        { content: sampleClaim({ id: "clm-2", title: "Second fact" }), by: "agent", admitted },
      );
      const head2 = Memory.computeScopeHead(
        yield* store.readScope(orgA, AVALON_SCOPE_COMPANY, admitted),
      );
      yield* memory.record(orgA, "main", head1, head2, {
        subject: "avalon(other-lead): wake-up w-2",
        paths: ["claims/clm-2.md"],
      });

      const res = yield* memory.changedItems!(orgA, head0, head2, {
        limit: 10,
        excludeSubjects: new Set([`avalon(${leadA}): wake-up w-1`]),
      });
      expect(res.overflow).toBe(0);
      expect(res.items.map((i) => i.path)).toEqual(["claims/clm-2.md"]);
      expect(res.items[0]?.head?.title).toBe("Second fact");

      const invalid = yield* memory.changedItems!(orgA, "not-a-sha", head2, {
        limit: 10,
        excludeSubjects: new Set(),
      }).pipe(Effect.flip);
      expect(invalid._tag).toBe("MemoryChangeHeadInvalid");
    }),
  ),
);

it.effect("chatCheckout caches by audienceKey and resets cleanly on change or reset", () =>
  withMemoryEnv(({ memory }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir1 = yield* memory.chatCheckout(orgA, leadA, "team-room", {
        audienceKey: "owner,zoya",
      });
      yield* fs.writeFileString(path.join(dir1, "note.txt"), "keep me");

      const dir2 = yield* memory.chatCheckout(orgA, leadA, "team-room", {
        audienceKey: "owner,zoya",
      });
      expect(dir2).toBe(dir1);
      expect(yield* fs.exists(path.join(dir2, "note.txt"))).toBe(true);

      const dir3 = yield* memory.chatCheckout(orgA, leadA, "team-room", {
        audienceKey: "owner",
      });
      expect(dir3).toBe(dir1);
      expect(yield* fs.exists(path.join(dir3, "note.txt"))).toBe(false);

      yield* fs.writeFileString(path.join(dir3, "note2.txt"), "drop me");
      yield* memory.chatCheckout(orgA, leadA, "team-room", { reset: true });
      expect(yield* fs.exists(path.join(dir3, "note2.txt"))).toBe(false);
    }),
  ),
);
