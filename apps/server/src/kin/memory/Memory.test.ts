import * as NodeZlib from "node:zlib";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, it } from "@effect/vitest";
import { KinAgentId, KinWakeupId, KinMemoryItemId, KinOrgId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as SqlClient from "effect/sql/SqlClient";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import type { PlatformError } from "effect/PlatformError";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as TestClock from "effect/testing/TestClock";
import { shiftedClock } from "../fixtureClock.testkit.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import * as KinPersistence from "../persistence/KinPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { ownerOnlyWakeup } from "../lead/Audience.testkit.ts";
import * as Memory from "./Memory.ts";
import * as Chat from "../chat/KinChatRepository.ts";
import { KinLeadPrompt, SESSION_CHANGES_CAP } from "../lead/LeadPrompt.ts";
import * as MemoryCache from "./MemoryCache.ts";
import * as MemoryConfig from "./MemoryConfig.ts";
import * as Writer from "./MemoryWriter.ts";
import * as Scan from "./secretScan.ts";
import { devMemoryRepository } from "./devMemory.ts";
import * as ServerConfig from "../../config.ts";
import { fixtureItem } from "./__fixtures__/items.ts";
import { fakeRepository } from "./__fixtures__/repository.ts";
import { ownerZone, unsetOwnerZone } from "../work/recordRows.ts";

const memoryRecoveryLayer = Layer.succeed(Memory.MemoryRecoveryHooks, {
  notify: (notice) => Effect.logWarning("Memory recovery", notice),
});
const memoryTestLayer = Memory.layer.pipe(Layer.provide(memoryRecoveryLayer));
const orgA = KinOrgId.make("demo-a");
const orgB = KinOrgId.make("demo-b");
const itemId = KinMemoryItemId.make("def-001");
const gitLayer = VcsProcess.layer.pipe(Layer.provide(NodeServices.layer));
const databaseLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    for (const org of [orgA, orgB]) {
      yield* sql`INSERT INTO kin_orgs (org_id, name, created_at) VALUES (${org}, 'Fixture', '2026-11-01')`;
    }
  }),
).pipe(
  Layer.provideMerge(KinPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer()))),
);

it.effect("memory and Work use the saved owner zone or the host zone", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const cache = yield* MemoryCache.MemoryCache;
    const host = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const readBoth = Effect.all([cache.ownerTimeZone(orgA), ownerZone(orgA)]);
    expect(yield* readBoth).toEqual([host, host]);
    yield* sql`INSERT INTO kin_trigger_settings VALUES
      (${orgA}, 'Asia/Kolkata', '08:30', '18:30', '03:00', 0, 1, '09:00', '{"from":"22:00","to":"07:00"}')`;
    expect(yield* readBoth).toEqual(["Asia/Kolkata", "Asia/Kolkata"]);
    yield* sql`UPDATE kin_trigger_settings SET time_zone = 'Invented/Invalid' WHERE org_id = ${orgA}`;
    expect(yield* readBoth).toEqual([host, host]);
    yield* sql`DROP TABLE kin_trigger_settings`;
    expect(yield* readBoth).toEqual(["UTC", host]);
  }).pipe(Effect.provide(MemoryCache.layer.pipe(Layer.provideMerge(databaseLayer)))),
);

const configLayer = (baseDirectory: string, repoUrl: string) =>
  Layer.succeed(MemoryConfig.MemoryConfig, {
    baseDirectory,
    repositories: [
      { orgId: orgA, repoUrl, path: "a" },
      { orgId: orgB, repoUrl, path: "b" },
    ],
  });
const memoryLayer = (base: string, repo: string) =>
  memoryTestLayer.pipe(
    Layer.provide(configLayer(base, repo)),
    Layer.provide(gitLayer),
    Layer.provide(NodeServices.layer),
  );

it.effect("reads every touched memory path with one log, including edits that were undone", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const base = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
    const writer = `${base}/a/memory`;
    yield* fs.makeDirectory(`${writer}/.git/objects`, { recursive: true });
    const real = yield* VcsProcess.VcsProcess;
    const run = (args: ReadonlyArray<string>) =>
      real.run({
        operation: "Test.memoryHistory",
        command: "git",
        cwd: writer,
        args,
      });
    yield* run(["init", "--initial-branch=main"]);
    yield* fs.makeDirectory(`${writer}/claims`);
    const title = `${writer}/claims/harborview-terms.md`;
    const commit = (subject: string) =>
      run([
        "-c",
        "user.name=Meera",
        "-c",
        "user.email=meera@example.invalid",
        "commit",
        "-am",
        subject,
      ]);
    yield* fs.writeFileString(title, "Original Harborview renewal terms");
    yield* run(["add", "--", "claims"]);
    yield* commit("Before");
    const before = (yield* run(["rev-parse", "HEAD"])).stdout.trim();
    yield* fs.writeFileString(title, "Changed Harborview renewal terms");
    yield* commit("kin(finance): owner edits item");
    yield* fs.writeFileString(title, "Original Harborview renewal terms");
    yield* commit("kin(finance): owner undoes edit");
    for (let index = 1; index < 500; index++)
      yield* fs.writeFileString(`${writer}/claims/item-${index}.md`, "Invented");
    yield* run(["add", "--", "claims"]);
    yield* commit("Tidewater Freight");
    const after = (yield* run(["rev-parse", "HEAD"])).stdout.trim();
    const calls: string[][] = [];
    const service = memoryTestLayer.pipe(
      Layer.provide(configLayer(base, "unused")),
      Layer.provide(
        Layer.succeed(VcsProcess.VcsProcess, {
          run: (input) => {
            calls.push([...input.args]);
            return real.run(input);
          },
        }),
      ),
    );
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      const one = yield* memory.changedItems!(orgA, before, after, {
        limit: 31,
        excludeSubjects: new Set(["Tidewater Freight"]),
      });
      expect(one.items).toMatchObject([
        { path: "claims/harborview-terms.md", subject: "kin(finance): owner undoes edit" },
      ]);
      const all = yield* memory.changedItems!(orgA, before, after, {
        limit: 31,
        excludeSubjects: new Set(),
      });
      expect(all.items).toHaveLength(31);
      expect(all.overflow).toBe(469);
      expect(calls).toHaveLength(2);
      expect(calls.every((args) => args.includes("log"))).toBe(true);
      const bad = yield* memory.changedItems!(orgA, "--all", after, {
        limit: 31,
        excludeSubjects: new Set(),
      }).pipe(Effect.flip);
      expect(bad).toMatchObject({ _tag: "MemoryChangeHeadInvalid" });
      expect(calls).toHaveLength(2);

      // A path-filtered log can walk past commits that never touched Memory.
      yield* real.run({
        operation: "Test.memoryHistory",
        command: "git",
        cwd: writer,
        args: ["fast-import", "--quiet"],
        stdin: Array.from(
          { length: 2_000 },
          (_, n) =>
            `commit refs/heads/main\ncommitter Meera <meera@example.invalid> ${n + 2_000_000_000} +0000\n` +
            `data 6\nUpdate\n${n === 0 ? `from ${after}\n` : ""}M 100644 inline notes.txt\ndata 1\n${n % 2}\n\n`,
        ).join(""),
      });
      const distantHead = (yield* run(["rev-parse", "HEAD"])).stdout.trim();
      const distant = yield* memory.changedItems!(orgA, before, distantHead, {
        limit: SESSION_CHANGES_CAP + 1,
        excludeSubjects: new Set(),
      });
      expect(calls).toHaveLength(3);
      expect(calls[2]).toContain(`--max-count=${(SESSION_CHANGES_CAP + 1) * 4}`);
      expect(distant.items).toEqual([]);
      expect(distant.overflow).toBeGreaterThan(0);
    }).pipe(Effect.provide(service));
  }).pipe(Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer))),
);

it.live.each([
  { name: "committed lead edits", binary: false, indexDirectory: false, missingIndex: false },
  {
    name: "binary preceding valid blobs",
    binary: true,
    indexDirectory: false,
    missingIndex: false,
  },
  { name: "blocked index path", binary: false, indexDirectory: true, missingIndex: false },
  { name: "no committed index", binary: false, indexDirectory: false, missingIndex: true },
])(
  "clones isolated checkouts and preserves committed source reads with $name",
  ({ binary, indexDirectory, missingIndex }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const vcs = yield* VcsProcess.VcsProcess;
      const temporary = yield* fs.makeTempDirectoryScoped();
      const root = yield* fs.realPath(temporary);
      const source = `${root}/source`;
      yield* fs.copy(`${import.meta.dirname}/__fixtures__/memory`, source);
      const git = Effect.fn("Test.fixtureGit")((args: ReadonlyArray<string>) =>
        vcs.run({ operation: "test.memory", command: "git", cwd: source, args }),
      );
      yield* git(["init", "--initial-branch=main"]);
      if (binary)
        yield* fs.writeFile(`${source}/commitments/aaa.md`, new Uint8Array([255, 254, 128, 0]));
      if (indexDirectory) {
        yield* fs.remove(`${source}/INDEX.md`);
        yield* fs.makeDirectory(`${source}/INDEX.md`);
        yield* fs.writeFileString(`${source}/INDEX.md/blocked`, "fixture");
      }
      if (missingIndex) yield* fs.remove(`${source}/INDEX.md`);
      yield* fs.symlink("def-001.md", `${source}/deferrals/link.md`);
      const planted = {
        "CLAUDE.md": "Planted instructions\n",
        ".claude/settings.json": '{"hooks":{}}\n',
        ".mcp.json": '{"mcpServers":{}}\n',
        "deferrals/CLAUDE.md": "Planted instructions\n",
        "journal/.claude/skills/x/SKILL.md": "Planted skill\n",
        "journal/.claude/commands/x.md": "Planted command\n",
        "journal/2026/11-01.md": "Invented journal entry\n",
        "journal/x\\..\\..\\CLAUDE.md": "Planted instructions\n",
        "deferrals/AGENTſ.md": "Planted instructions\n",
      };
      for (const [file, text] of Object.entries(planted)) {
        if (file.includes("/"))
          yield* fs.makeDirectory(`${source}/${file.slice(0, file.lastIndexOf("/"))}`, {
            recursive: true,
          });
        yield* fs.writeFileString(`${source}/${file}`, text);
      }
      yield* fs.writeFileString(
        `${source}/deferrals/huge.md`,
        fixtureItem({ id: "huge" }) + "x".repeat(256 * 1024 + 1),
      );
      yield* fs.writeFileString(
        `${source}/objectives/mismatch.md`,
        fixtureItem({ id: "wrong-folder" }),
      );
      yield* git([
        "add",
        "rules.md",
        ...(missingIndex ? [] : ["INDEX.md"]),
        "deferrals",
        "commitments",
        "objectives",
        "decisions",
        "people",
        "claims",
        "journal",
        "CLAUDE.md",
        ".claude",
        ".mcp.json",
      ]);
      yield* git([
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.invalid",
        "commit",
        "-m",
        "Invented fixtures",
      ]);
      const base = `${root}/state`;
      yield* fs.makeDirectory(`${base}/a/memory.clone-crashed`, { recursive: true });
      yield* fs.writeFileString(`${base}/a/memory.clone-crashed/incomplete`, "interrupted clone");
      yield* fs.makeDirectory(`${base}/a/memory-read`, { recursive: true });
      const messages: string[] = [];
      yield* Effect.gen(function* () {
        const memory = yield* Memory.Memory;
        const [a] = yield* Effect.all(
          [memory.ensureCheckouts(orgA), memory.ensureCheckouts(orgA)],
          { concurrency: "unbounded" },
        );
        const b = yield* memory.ensureCheckouts(orgB);
        expect(a.read).not.toBe(b.read);
        expect(yield* fs.exists(`${a.writer}/incomplete`)).toBe(false);
        const assertPrompt = (head: string, unavailable: boolean) =>
          Effect.gen(function* () {
            const prompt = yield* KinLeadPrompt;
            const input = {
              orgId: orgA,
              agentId: KinAgentId.make("fixture-lead"),
              wakeupId: KinWakeupId.make("fixture-wake"),
              memoryHead: head,
              events: [],
            };
            yield* ownerOnlyWakeup(input);
            const first = yield* prompt.build(input);
            const second = yield* prompt.build(input);
            expect(first.split("--- THIS TURN ---")[0]).toBe(second.split("--- THIS TURN ---")[0]);
            expect(first.includes("index unavailable")).toBe(unavailable);
            if (unavailable)
              expect(first).toContain('> BEGIN QUOTE: memory index\n> ""\n> END QUOTE');
          }).pipe(
            Effect.provide(KinLeadPrompt.layer.pipe(Layer.provide(Chat.layer))),
            Effect.provideService(Memory.Memory, memory),
          );
        if (!missingIndex && !indexDirectory) {
          const head = (yield* git(["rev-parse", "HEAD"])).stdout.trim();
          expect((yield* memory.readPromptSnapshot(orgA, head)).index).toBe(
            yield* fs.readFileString(`${source}/INDEX.md`),
          );
        }
        if (missingIndex) {
          const head = (yield* git(["rev-parse", "HEAD"])).stdout.trim();
          expect((yield* memory.readPromptSnapshot(orgA, head)).index).toBe("");
          yield* assertPrompt(head, true);
        }
        const prepared = yield* memory.prepareWakeup(orgA);
        expect(prepared.head).toMatch(/^[0-9a-f]{40}$/);
        for (const file of ["deferrals/def-001.md", "journal/2026/11-01.md", "rules.md"])
          expect(yield* fs.exists(`${a.read}/${file}`)).toBe(true);
        for (const file of [
          "CLAUDE.md",
          ".claude",
          ".mcp.json",
          "deferrals/CLAUDE.md",
          "journal/.claude",
          "deferrals/link.md",
          "journal/x\\..\\..\\CLAUDE.md",
          "deferrals/AGENTſ.md",
        ])
          expect(yield* fs.exists(`${a.read}/${file}`)).toBe(false);
        const promptSnapshot = yield* memory.readPromptSnapshot(orgA, prepared.head);
        expect(promptSnapshot).toMatchObject({
          rules: yield* fs.readFileString(`${source}/rules.md`),
          index: yield* memory.readIndex(orgA),
        });
        const storedRuleCommit = yield* git(["log", "-1", "--format=%ct", "--", "rules.md"]);
        expect(yield* memory.standingChange(orgA, prepared.head)).toEqual({
          at: Number(storedRuleCommit.stdout.trim()) * 1_000,
        });
        expect(promptSnapshot.items.map((item) => item.id).toSorted()).toEqual([
          "com-001",
          "def-001",
        ]);
        yield* assertPrompt(prepared.head, false);
        yield* memory.rebuildIndex(orgA);
        expect((yield* memory.readPromptSnapshot(orgA, prepared.head)).index).toBe(
          yield* memory.readIndex(orgA),
        );
        // A tap cancelled the deferral: the turn reads it cancelled, and its index leaves it out.
        const before = yield* memory.readPromptSnapshot(orgA, prepared.head);
        const deferral = before.items.find((item) => item.id === "def-001");
        expect(before.index).toContain("def-001");
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO kin_deferral_runs (org_id, item_id, state, due_at, on_due,
            snapshot_json, updated_at)
          VALUES (${orgA}, 'def-001', 'undone', ${Date.parse(deferral?.due ?? "")}, 'start', '{}', 0)`;
        const cancelled = yield* memory.readPromptSnapshot(orgA, prepared.head);
        expect(cancelled.items.find((item) => item.id === "def-001")?.status).toBe("cancelled");
        expect(cancelled.index).not.toContain("def-001");
        yield* sql`DELETE FROM kin_deferral_runs WHERE org_id = ${orgA}`;
        expect(
          yield* memory.readPromptSnapshot(orgA, "wrong-head").pipe(Effect.result),
        ).toMatchObject({ _tag: "Failure", failure: { _tag: "MemoryError" } });
        expect(yield* memory.readRules(orgA)).toBe("Invented standing rules.\n");
        expect(yield* memory.readIndex(orgA)).toMatch(/^As of /);
        yield* memory.rebuildIndex(orgA);
        expect(yield* memory.readIndex(orgA)).toContain("[invalid]");
        for (const query of [
          { dueBefore: "2026-11-14T00:00:00" },
          { dueAfter: "bad" },
          { limit: -1 },
          { limit: NaN },
          { limit: Infinity },
        ]) {
          const result = yield* memory.query(orgA, query).pipe(Effect.result);
          expect(result._tag).toBe("Failure");
          if (result._tag === "Failure") expect(result.failure._tag).toBe("MemoryQueryDecodeError");
        }
        expect(yield* fs.exists(`${base}/a/memory.clone-crashed`)).toBe(false);
        const cases: ReadonlyArray<{ query: Memory.MemoryQuery; ids: ReadonlyArray<string> }> = [
          { query: { kind: "deferral" }, ids: ["def-001"] },

          { query: { dueBefore: "2026-11-14", dueAfter: "2026-11-12" }, ids: ["def-001"] },
          // com-001 is invalid: not open, and past its review date it needs no review.
          { query: { status: "open" }, ids: ["def-001"] },
          { query: { reviewOverdue: true, kind: "commitment" }, ids: [] },
          { query: { reviewOverdue: false, kind: "commitment" }, ids: ["com-001"] },
          { query: { excludeInvalid: true }, ids: ["def-001"] },
          { query: {}, ids: ["com-001", "def-001"] },
        ];
        for (const { query, ids } of cases) {
          const result = yield* memory.query(orgA, query);
          expect(result.map((item) => item.id)).toEqual(ids);
          expect(result.every((item) => item.orgId === orgA)).toBe(true);
        }
        expect(
          (yield* memory.query(orgA, {})).some((item) => item.path.endsWith("broken.md")),
        ).toBe(false);
        expect((yield* memory.readItem(orgA, itemId)).body).toContain("Invented fixture body");
        expect((yield* memory.query(orgA, {}))[0]?.invalid_at).toBe("2026-11-02");
        yield* fs.writeFileString(
          `${a.read}/deferrals/def-001.md`,
          fixtureItem({ title: "Modified service maintenance" }),
        );
        yield* fs.writeFileString(`${a.read}/rules.md`, "Uncommitted rules");
        if (!indexDirectory) yield* fs.writeFileString(`${a.read}/INDEX.md`, "Uncommitted index");

        yield* vcs.run({
          operation: "test.memory",
          command: "git",
          cwd: a.read,
          args: ["add", "rules.md", "deferrals/def-001.md"],
        });
        yield* vcs.run({
          operation: "test.memory",
          command: "git",
          cwd: a.read,
          args: [
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "commit",
            "-m",
            "Untrusted lead edits",
          ],
        });
        yield* memory.rebuildCache(orgA);
        expect(yield* memory.readRules(orgA)).toBe("Invented standing rules.\n");
        expect(yield* memory.readIndex(orgA)).not.toContain("Uncommitted index");
        yield* fs.utimes(`${a.read}/deferrals/def-001.md`, 1_800_000_000, 1_800_000_000);
        expect((yield* memory.readItem(orgA, itemId)).head.title).toBe(
          "Invented service maintenance",
        );
        expect((yield* memory.readItem(orgB, itemId)).head.title).toBe(
          "Invented service maintenance",
        );
        for (const file of ["rules.md", "deferrals/def-001.md"])
          yield* fs.copyFile(`${a.read}/${file}`, `${source}/${file}`);
        yield* git(["add", "rules.md", "deferrals/def-001.md"]);
        yield* git([
          "-c",
          "user.name=Fixture",
          "-c",
          "user.email=fixture@example.invalid",
          "commit",
          "-m",
          "Owner lands the edits",
        ]);
        expect(yield* memory.readRules(orgA)).toBe("Invented standing rules.\n");
        expect((yield* memory.query(orgA, { kind: "deferral" }))[0]?.title).toBe(
          "Invented service maintenance",
        );
        // Only the background sync fetches the owner's edits.
        const readDirectory = (yield* fs.stat(a.read)).ino;
        yield* fs.writeFileString(`${a.read}/stray.md`, "Planted by hand");
        expect((yield* memory.prepareWakeup(orgA)).head).toBe(prepared.head);
        // Swapped in whole: a fresh directory replaces the old one, never a half-filled mix.
        expect((yield* fs.stat(a.read)).ino).not.toEqual(readDirectory);
        expect(yield* fs.exists(`${a.read}/stray.md`)).toBe(false);
        expect(
          (yield* vcs.run({
            operation: "test.memory",
            command: "git",
            cwd: a.read,
            args: ["rev-list", "--all"],
          })).stdout.trim(),
        ).toBe("");
        yield* memory.syncCheckout(orgA);
        const next = yield* memory.prepareWakeup(orgA);
        expect(yield* memory.readRules(orgA)).toBe("Uncommitted rules");
        expect(next.head).not.toBe(prepared.head);
        expect((yield* memory.prepareWakeup(orgA)).head).toBe(next.head);
        expect(
          messages.filter((message) => message.includes("Kin memory checkout skipped paths")),
        ).toHaveLength(2);
        expect((yield* memory.readItem(orgA, itemId)).head.title).toBe(
          "Modified service maintenance",
        );
        expect((yield* memory.readItem(orgB, itemId)).head.title).toBe(
          "Invented service maintenance",
        );
      }).pipe(
        Effect.provide(
          Layer.merge(
            memoryLayer(base, source),
            Logger.layer([Logger.make(({ message }) => messages.push(String(message)))], {
              mergeWithExisting: false,
            }),
          ),
        ),
      );
    }).pipe(
      Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
      Effect.scoped,
      // Its deferral was recorded on 2026-11-01 and leaves the index 8 weeks unread, so wall time
      // starts at a fixed date rather than today's.
      Effect.provideServiceEffect(
        Clock.Clock,
        shiftedClock(Date.parse("2026-12-08T00:00:00.000Z")),
      ),
    ),
);

it.effect("does not use an invalid prefetch made while the memory writer holds the lock", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
    const writer = `${root}/a/memory`;
    yield* fs.makeDirectory(`${writer}/.git/objects`, { recursive: true });
    yield* fs.makeDirectory(`${writer}/.git/refs`, { recursive: true });
    const repo = fakeRepository(fs);
    repo.files.set("rules.md", "Fixture rules");
    const entered = yield* Deferred.make<void>();
    const prefetched = yield* Deferred.make<void>();
    let missing = 0;
    const watching = Layer.succeed(FileSystem.FileSystem, {
      ...fs,
      lstat: (file) =>
        fs
          .lstat(file)
          .pipe(
            Effect.tapError(() =>
              file === `${writer}/.git` && ++missing === 2
                ? Deferred.succeed(prefetched, undefined)
                : Effect.void,
            ),
          ),
    });
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      const head = yield* memory.anchor(orgA, "main", repo.head());
      const write = yield* memory
        .withWriterLock(
          orgA,
          fs
            .rename(`${writer}/.git`, `${writer}/.git-repair`)
            .pipe(
              Effect.andThen(Deferred.succeed(entered, undefined)),
              Effect.andThen(Deferred.await(prefetched)),
              Effect.ensuring(
                fs.rename(`${writer}/.git-repair`, `${writer}/.git`).pipe(Effect.orDie),
              ),
            ),
        )
        .pipe(Effect.forkChild);
      yield* Deferred.await(entered);
      const prepared = yield* memory.prepareWakeup(orgA).pipe(Effect.result);
      yield* Fiber.join(write);
      expect(prepared).toMatchObject({ _tag: "Success", success: { head } });
      expect(yield* fs.readFileString(`${root}/a/memory-read/rules.md`)).toBe("Fixture rules");
    }).pipe(
      Effect.provide(
        memoryTestLayer.pipe(
          Layer.provide(configLayer(root, "unused")),
          Layer.provide(repo.layer),
          Layer.provide(watching),
        ),
      ),
    );
  }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, databaseLayer)), Effect.scoped),
);

it.effect(
  "caps the index, stamps As of, flags overdue and fades at eight weeks without hiding search results",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-14T00:00:00.000Z"));
      const fs = yield* FileSystem.FileSystem;
      const temporary = yield* fs.makeTempDirectoryScoped();
      const root = yield* fs.realPath(temporary);
      const repository = fakeRepository(fs);
      const messages: string[] = [];
      const loggerLayer = Logger.layer(
        [Logger.make(({ message }) => messages.push(String(message)))],
        { mergeWithExisting: false },
      );
      const checkout = `${root}/a/memory-read`;
      yield* fs.makeDirectory(`${checkout}/deferrals`, { recursive: true });
      yield* fs.makeDirectory(`${root}/a/memory/.git/objects`, { recursive: true });
      yield* fs.makeDirectory(`${root}/a/memory/.git/refs`, { recursive: true });
      repository.files.set(
        "deferrals/def-001.md",
        fixtureItem({ recorded_at: "2026-11-14T00:00:00.000Z" }),
      );
      repository.files.set(
        "deferrals/unread.md",
        fixtureItem({
          id: "unread",
          title: "Never opened fixture",
          due: "2026-11-21T19:00:00.000Z",
          recorded_at: "2026-11-14T00:00:00.000Z",
        }),
      );
      repository.files.set("deferrals/unreadable.md", "unreadable fixture");
      repository.files.set("deferrals/broken.md", "---\nid: [\n---\n");
      const program = Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
          INSERT INTO kin_trigger_settings (org_id, time_zone, morning_brief, evening_summary, dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
          VALUES (${orgA}, 'Asia/Kolkata', '08:30', '18:30', '02:00', 0, 5, '12:00', '{"from":"22:00","to":"07:00"}')
        `;
        const memory = yield* Memory.Memory;
        yield* memory.anchor(orgA, "main", repository.head());
        yield* memory.rebuildIndex(orgA);
        expect(yield* memory.readIndex(orgA)).not.toContain("## Due in 7 days");
        expect(yield* memory.readIndex(orgA)).toContain("As of 2026-11-14T00:00:00.000Z");
        expect(yield* memory.readIndex(orgA)).toContain("⚠ review");
        const counts = repository.counts();
        yield* memory.query(orgA, {});
        const reads =
          yield* sql`SELECT * FROM kin_memory_reads WHERE org_id = ${orgA} ORDER BY item_id`;
        yield* memory.readItemQuietly(orgA, itemId);
        expect(
          yield* sql`SELECT * FROM kin_memory_reads WHERE org_id = ${orgA} ORDER BY item_id`,
        ).toEqual(reads);
        yield* memory.readItem(orgA, itemId);
        expect(
          yield* sql`SELECT * FROM kin_memory_reads WHERE org_id = ${orgA} ORDER BY item_id`,
        ).toHaveLength(1);
        expect(repository.counts()).toEqual(counts);
        yield* TestClock.adjust("7 weeks");
        yield* memory.readItem(orgA, itemId);
        const moved = repository.files.get("deferrals/def-001.md");
        expect(moved).toBeDefined();
        repository.files.delete("deferrals/def-001.md");
        repository.files.set("deferrals/moved.md", moved ?? "");
        yield* memory.record(orgA, "main", yield* memory.anchor(orgA, "main"), repository.commit());
        yield* memory.prepareWakeup(orgA);
        yield* TestClock.adjust("1 week");
        yield* memory.rebuildIndex(orgA);
        expect(yield* memory.readIndex(orgA)).toContain("Invented service maintenance");
        expect(yield* memory.readIndex(orgA)).not.toContain("Never opened fixture");
      });
      const layer = memoryTestLayer.pipe(
        Layer.provide(configLayer(root, "unused")),
        Layer.provide(repository.layer),
        Layer.provide(NodeServices.layer),
      );
      yield* program.pipe(Effect.provide(Layer.merge(layer, loggerLayer)));
      // The database outlives service instances and checkout paths.
      yield* Effect.gen(function* () {
        const memory = yield* Memory.Memory;
        yield* memory.rebuildIndex(orgA);
        expect(yield* memory.readIndex(orgA)).toContain("Invented service maintenance");
        yield* TestClock.adjust("7 weeks");
        yield* memory.rebuildIndex(orgA);
        expect(yield* memory.readIndex(orgA)).not.toContain("Invented service maintenance");
        expect(yield* memory.query(orgA, {})).toHaveLength(2);
        const beforeRebuild = repository.counts();
        yield* memory.rebuildCache(orgA);
        expect(repository.counts().treeReads).toBe(beforeRebuild.treeReads + 2);
        expect(repository.counts().blobReads).toBe(beforeRebuild.blobReads);
        yield* memory.readItem(orgA, itemId);
        yield* memory.rebuildIndex(orgA);
        expect(yield* memory.readIndex(orgA)).toContain("Invented service maintenance");
        for (let n = 0; n < 205; n++) {
          repository.files.set(
            `deferrals/extra-${n}.md`,
            fixtureItem({
              id: `extra-${n}`,
              recorded_at: "2027-02-27T00:00:00.000Z",
              title: n === 202 ? "Multiline\nCargo tally" : "Multiline\nfixture",
              ...(n === 203 ? { what: "Cargo tally" } : {}),
            }).replace(
              "Invented fixture body.",
              n === 204 ? "Cargo tally." : "Invented fixture body.",
            ),
          );
        }
        yield* memory.record(orgA, "main", yield* memory.anchor(orgA, "main"), repository.commit());
        yield* memory.prepareWakeup(orgA);
        yield* memory.rebuildIndex(orgA);
        const tally = (yield* memory.query(orgA, { text: "cArGo TaLLy" })).map(({ id }) => id);
        expect.soft(tally.toSorted()).toEqual(["extra-202", "extra-203", "extra-204"]);
        const limited = yield* memory.query(orgA, { text: "cArGo TaLLy", limit: 2 });
        expect.soft(limited).toHaveLength(2);
        expect
          .soft(limited.every(({ id }) => ["extra-202", "extra-203", "extra-204"].includes(id)))
          .toBe(true);
        expect((yield* memory.readIndex(orgA)).trimEnd().split("\n")).toHaveLength(200);
        expect(yield* memory.readIndex(orgA)).toContain("more");
        const before = yield* memory.readIndex(orgA);
        yield* TestClock.adjust("35 hours");
        const checks = repository.counts();
        yield* memory.prepareWakeup(orgA);
        expect(yield* memory.readIndex(orgA)).toBe(before);
        // An old pin starts one background sync; the next local read stays on that pin.
        expect([repository.counts().fsck, repository.counts().remote]).toEqual([
          checks.fsck,
          checks.remote + 1,
        ]);
        expect(repository.counts().validations).toBeGreaterThan(checks.validations);
        // The poll still scans the checkout, including fetched objects, and never adopts a bad head.
        repository.failFsck(true);
        const trusted = yield* memory.anchor(orgA, "main");
        yield* TestClock.adjust("5 minutes");
        expect((yield* memory.syncCheckout(orgA).pipe(Effect.flip))._tag).toBe("MemoryError");
        expect(yield* memory.anchor(orgA, "main")).toBe(trusted);
        expect(repository.counts().fsck).toBe(checks.fsck + 1);
        expect((yield* memory.prepareWakeup(orgA).pipe(Effect.flip))._tag).toBe("MemoryError");
        expect(repository.counts().fsck).toBe(checks.fsck + 1);
        repository.failFsck(false);
        yield* memory.syncCheckout(orgA);
        yield* memory.prepareWakeup(orgA);
        expect(repository.counts().fsck).toBe(checks.fsck + 2);
        yield* TestClock.adjust("1 hour");
        const refreshed = yield* memory.prepareWakeup(orgA);
        expect(yield* memory.readIndex(orgA)).not.toBe(before);
        expect(DateTime.toEpochMillis(refreshed.indexAsOf)).toBe(yield* Clock.currentTimeMillis);
        for (const index of [
          "As of 2099-01-01T00:00:00Z\n",
          "# index\nAs of 2027-02-28T00:00:00Z\n",
        ]) {
          repository.files.set("INDEX.md", index);
          yield* memory.record(
            orgA,
            "main",
            yield* memory.anchor(orgA, "main"),
            repository.commit(),
          );
          const result = yield* memory.prepareWakeup(orgA);
          expect(DateTime.toEpochMillis(result.indexAsOf)).toBe(yield* Clock.currentTimeMillis);
        }
        repository.files.set(
          "deferrals/duplicate.md",
          fixtureItem({ recorded_at: "2027-02-27T00:00:00Z" }),
        );
        yield* memory.record(orgA, "main", yield* memory.anchor(orgA, "main"), repository.commit());
        yield* memory.prepareWakeup(orgA);
        const duplicates = yield* memory.query(orgA, {});
        expect(
          duplicates.filter((item) => item.id === itemId).every((item) => item.duplicate),
        ).toBe(true);
        expect(yield* memory.query(orgA, { kind: "commitment" })).toEqual([]);
        const duplicateRead = yield* memory.readItem(orgA, itemId).pipe(Effect.result);
        expect(duplicateRead._tag).toBe("Failure");
        if (duplicateRead._tag === "Failure")
          expect(duplicateRead.failure._tag).toBe("MemoryDuplicateId");
        const path = KinMemoryItemId.make("deferrals/duplicate.md");
        const duplicatePath = yield* memory.readItem(orgA, path).pipe(Effect.result);
        expect.soft(duplicatePath).toEqual(duplicateRead);
        expect((yield* memory.readItemQuietly(orgA, path).pipe(Effect.flip))._tag).toBe(
          "MemoryNotFound",
        );
        yield* memory.rebuildIndex(orgA);
        expect(yield* memory.readIndex(orgA)).toContain("[duplicate id]");
        const beforeFallback = yield* memory.query(orgA, {});
        for (const id of ["fallback-1", "fallback-2"]) {
          repository.files.set(`deferrals/${id}.md`, fixtureItem({ id }));
        }
        yield* memory.record(orgA, "main", yield* memory.anchor(orgA, "main"), repository.commit());
        repository.corruptBatch();
        expect((yield* memory.prepareWakeup(orgA).pipe(Effect.result))._tag).toBe("Failure");
        yield* memory.prepareWakeup(orgA);
        const afterFallback = yield* memory.query(orgA, {});
        expect(afterFallback.filter((item) => !item.id.startsWith("fallback-"))).toEqual(
          beforeFallback,
        );
        expect(afterFallback.filter((item) => item.id.startsWith("fallback-"))).toHaveLength(2);
        yield* memory.rebuildCache(orgA);
        expect(messages.filter((message) => message.includes("Duplicate memory id"))).toHaveLength(
          1,
        );

        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE kin_trigger_settings SET time_zone = ${unsetOwnerZone()} WHERE org_id = ${orgA}`;
        yield* memory.record(orgA, "main", yield* memory.anchor(orgA, "main"), repository.commit());
        yield* memory.prepareWakeup(orgA);
        const hostIndex = yield* memory.readIndex(orgA);
        yield* Effect.gen(function* () {
          const cache = yield* MemoryCache.MemoryCache;
          for (const row of [
            { zone: "+05:30", expected: { _tag: "invalid" } },
            { zone: " Asia/Kolkata", expected: { _tag: "zone", zone: "Asia/Kolkata" } },
            { zone: "Asia/Kolkata", expected: { _tag: "zone", zone: "Asia/Kolkata" } },
            { zone: "Invented/Invalid", expected: { _tag: "invalid" } },
            { zone: null, expected: { _tag: "zone", zone: unsetOwnerZone() } },
          ]) {
            if (row.zone === null)
              yield* sql`DELETE FROM kin_trigger_settings WHERE org_id = ${orgA}`;
            else
              yield* sql`UPDATE kin_trigger_settings SET time_zone = ${row.zone} WHERE org_id = ${orgA}`;
            expect(yield* cache.readOwnerTimeZone(orgA)).toEqual(row.expected);
            // None set: the host's zone stands in.
            expect(yield* cache.readOwnerTimeZone(orgB)).toEqual({
              _tag: "zone",
              zone: unsetOwnerZone(),
            });
            yield* memory.record(
              orgA,
              "main",
              yield* memory.anchor(orgA, "main"),
              repository.commit(),
            );
            yield* memory.prepareWakeup(orgA);
            if (row.expected._tag !== "zone") expect(yield* memory.readIndex(orgA)).toBe(hostIndex);
          }
          expect(messages.some((message) => message.includes("Invalid owner time zone"))).toBe(
            true,
          );
          yield* sql`DROP TABLE kin_trigger_settings`;
          expect(yield* cache.readOwnerTimeZone(orgA)).toEqual({ _tag: "unavailable" });
        }).pipe(Effect.provide(MemoryCache.layer));
        yield* sql`DROP TABLE kin_memory_reads`;
        yield* memory.record(orgA, "main", yield* memory.anchor(orgA, "main"), repository.commit());
        yield* memory.prepareWakeup(orgA);
        expect(yield* memory.readIndex(orgA)).toContain("As of ");
        expect(
          messages.some((message) =>
            message.includes("Could not load memory owner time zone; using UTC"),
          ),
        ).toBe(true);
        expect(
          messages.some((message) => message.includes("Could not load memory read history")),
        ).toBe(true);
        expect((yield* memory.readItem(orgA, KinMemoryItemId.make("extra-0"))).head.id).toBe(
          "extra-0",
        );
        expect(
          messages.filter((message) => message.includes("Skipping malformed memory item")),
        ).toHaveLength(4);
      }).pipe(Effect.provide(Layer.merge(layer, loggerLayer)));
    }).pipe(Effect.provide(Layer.merge(NodeServices.layer, databaseLayer)), Effect.scoped),
);

it.effect.each([
  { name: "escape", paths: ["../escape", "b"], symlink: false },
  { name: "overlap", paths: ["a", "a/nested"], symlink: false },
  { name: "symlink ancestor", paths: ["a", "b"], symlink: true },
])("refuses $name before touching a checkout", ({ paths, symlink }) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped();
    const outside = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(`${outside}/keep`, "untouched");
    if (symlink) yield* fs.symlink(outside, `${root}/a`);
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      const result = yield* memory.ensureCheckouts(orgA).pipe(Effect.result);
      expect(result._tag).toBe("Failure");
      if (result._tag === "Failure") expect(result.failure.operation).toBe("config");
      expect(yield* fs.readFileString(`${outside}/keep`)).toBe("untouched");
    }).pipe(
      Effect.provide(
        memoryTestLayer.pipe(
          Layer.provide(
            Layer.succeed(MemoryConfig.MemoryConfig, {
              baseDirectory: root,
              repositories: [orgA, orgB].map((orgId, i) => ({
                orgId,
                repoUrl: "unused",
                path: paths[i] ?? "",
              })),
            }),
          ),
          Layer.provide(fakeRepository(fs).layer),
        ),
      ),
    );
  }).pipe(Effect.provide(Layer.merge(NodeServices.layer, databaseLayer)), Effect.scoped),
);

const helperScript = "!f() { echo password=fixture; }; f";
const sshInjection = "ssh -i /fixture/key; cat /etc/passwd";
it.effect.each([
  { env: {}, expected: {} },
  {
    env: {
      KIN_MEMORY_CREDENTIAL_HELPER: "/fixture/bin/git-credential-kin",
      KIN_MEMORY_SSH_COMMAND: "ssh -i /fixture/kin-memory-key -o IdentitiesOnly=yes",
    },
    expected: {
      credentialHelper: "/fixture/bin/git-credential-kin",
      sshCommand: "ssh -i /fixture/kin-memory-key -o IdentitiesOnly=yes",
    },
  },
  { env: { KIN_MEMORY_CREDENTIAL_HELPER: helperScript }, refused: helperScript },
  ...[
    sshInjection,
    "ssh -o ProxyCommand=/fixture/pwn.sh",
    "ssh -oLocalCommand=/x -o PermitLocalCommand=yes",
    "ssh -F /fixture/hostile-config",
    "ssh -o StrictHostKeyChecking=no",
    "sshpass -p fixture ssh",
    "/fixture/any-program",
  ].map((value) => ({ env: { KIN_MEMORY_SSH_COMMAND: value }, refused: value })),
])("derives production memory config from the server state directory and env %#", (row) =>
  Effect.gen(function* () {
    const server = yield* ServerConfig.ServerConfig;
    const warnings: string[] = [];
    const result = yield* Effect.result(
      Layer.build(MemoryConfig.layer([{ orgId: orgA, repoUrl: "unused" }])).pipe(
        Effect.map((context) => Context.get(context, MemoryConfig.MemoryConfig)),
        Effect.provide(
          Layer.mergeAll(
            ConfigProvider.layer(ConfigProvider.fromUnknown(row.env)),
            Logger.layer([Logger.make(({ message }) => warnings.push(String(message)))], {
              mergeWithExisting: false,
            }),
          ),
        ),
      ),
    );
    if (row.refused !== undefined) {
      assert(result._tag === "Failure");
      expect(result.failure._tag).toBe("MemoryCredentialConfigError");
      expect(result.failure.message).toContain(Object.keys(row.env)[0]);
      expect(result.failure.message).not.toContain(row.refused);
      return;
    }
    assert(result._tag === "Success");
    const config = result.success;
    expect(
      warnings.some((message) => message.includes("memory repository has no GitHub slug")),
    ).toBe(true);
    expect(warnings.join(" ")).not.toContain("unused");
    expect(config.baseDirectory).toBe(`${server.stateDir}/kin`);
    expect(config.repositories[0]?.path).toBe(orgA);
    expect({
      credentialHelper: config.credentialHelper,
      sshCommand: config.sshCommand,
    }).toStrictEqual({ credentialHelper: undefined, sshCommand: undefined, ...row.expected });
  }).pipe(
    Effect.scoped,
    Effect.provide(
      ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "kin-memory-config-" }).pipe(
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  ),
);

it.effect("a snapshot read takes no lock and makes no git call, trigger sync or repair", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
    const repository = fakeRepository(fs);
    repository.files.set("deferrals/def-001.md", fixtureItem({}));
    yield* fs.makeDirectory(`${root}/a/memory-read/deferrals`, { recursive: true });
    yield* fs.makeDirectory(`${root}/a/memory/.git/objects`, { recursive: true });
    yield* fs.makeDirectory(`${root}/a/memory/.git/refs`, { recursive: true });
    const synced: Array<string> = [];
    const holding = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    let hold = false;
    const hooks = Layer.succeed(Memory.MemorySyncHooks, {
      // A load syncs triggers under the memory lock; while `hold`, it waits there.
      syncItems: (orgId) =>
        Effect.gen(function* () {
          synced.push(orgId);
          if (!hold) return;
          yield* Deferred.succeed(holding, undefined);
          yield* Deferred.await(release);
        }),
    });
    const layer = memoryTestLayer.pipe(
      Layer.provide(hooks),
      Layer.provide(configLayer(root, "unused")),
      Layer.provide(repository.layer),
      Layer.provide(NodeServices.layer),
    );
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      const sql = yield* SqlClient.SqlClient;
      const changes = sql<{ n: number }>`SELECT total_changes() AS n`;
      const untouched = { counts: repository.counts(), writes: yield* changes };
      // Before any load there is nothing to read, and reading it touched nothing.
      expect(yield* memory.snapshotItems(orgA)).toBeUndefined();
      expect(repository.counts()).toEqual(untouched.counts);
      expect(yield* changes).toEqual(untouched.writes);
      expect(synced).toEqual([]);
      yield* memory.anchor(orgA, "main", repository.head());
      const loaded = yield* memory.items(orgA);
      const after = { counts: repository.counts(), writes: yield* changes, syncs: synced.length };
      expect(yield* memory.snapshotItems(orgA)).toEqual(loaded);
      expect(repository.counts()).toEqual(after.counts);
      expect(yield* changes).toEqual(after.writes);
      expect(synced).toHaveLength(after.syncs);
      // Another load holds the memory lock, stopped in its trigger sync: a snapshot still reads.
      hold = true;
      const blocked = yield* Effect.forkChild(memory.items(orgA));
      yield* Deferred.await(holding);
      expect(yield* memory.snapshotItems(orgA)).toEqual(loaded);
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(blocked);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(Layer.merge(NodeServices.layer, databaseLayer)), Effect.scoped),
);

it.effect("a read of an unchanged head checks no checkout path under the memory lock", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
    const repository = fakeRepository(fs);
    repository.files.set("deferrals/def-001.md", fixtureItem({}));
    yield* fs.makeDirectory(`${root}/a/memory-read/deferrals`, { recursive: true });
    yield* fs.makeDirectory(`${root}/a/memory/.git/objects`, { recursive: true });
    yield* fs.makeDirectory(`${root}/a/memory/.git/refs`, { recursive: true });
    let pathChecks = 0;
    const countingFs = Layer.succeed(FileSystem.FileSystem, {
      ...fs,
      exists: (path) => Effect.suspend(() => (pathChecks++, fs.exists(path))),
      lstat: (path) => Effect.suspend(() => (pathChecks++, fs.lstat(path))),
    });
    const layer = memoryTestLayer.pipe(
      Layer.provide(configLayer(root, "unused")),
      Layer.provide(repository.layer),
      Layer.provide(Layer.merge(NodeServices.layer, countingFs)),
    );
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      yield* memory.anchor(orgA, "main", repository.head());
      const loaded = yield* memory.items(orgA);
      expect(pathChecks).toBeGreaterThan(0);
      pathChecks = 0;
      // Every await under the lock is an event-loop turn a busy server makes the next read wait.
      expect(yield* memory.items(orgA)).toEqual(loaded);
      expect(pathChecks).toBe(0);
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(Layer.merge(NodeServices.layer, databaseLayer)), Effect.scoped),
);

it.live("a dev server with no memory repository set makes a seeded local one, once", () =>
  Effect.gen(function* () {
    const vcs = yield* VcsProcess.VcsProcess;
    const installed = yield* devMemoryRepository();
    assert.isUndefined(installed);
    const asDev = Effect.provideService(ServerConfig.ServerConfig, {
      ...(yield* ServerConfig.ServerConfig),
      devUrl: new URL("http://localhost:5733"),
    });
    const first = yield* devMemoryRepository().pipe(asDev);
    const repo = first![0].repoUrl;
    const head = () =>
      vcs
        .run({
          operation: "test.devMemory",
          command: "git",
          cwd: "/",
          args: [`--git-dir=${repo}`, "rev-parse", "main"],
        })
        .pipe(Effect.map((result) => result.stdout.trim()));
    const seeded = yield* head();
    const rules = yield* vcs.run({
      operation: "test.devMemory",
      command: "git",
      cwd: "/",
      args: [`--git-dir=${repo}`, "show", "main:rules.md"],
    });
    expect(rules.stdout).toBe("# Rules\n");
    expect(first).toStrictEqual([{ orgId: KinOrgId.make("kin-default"), repoUrl: repo }]);
    // A restart keeps what memory wrote: the repo and its branch stay as they are.
    expect(yield* devMemoryRepository().pipe(asDev)).toStrictEqual(first);
    expect(yield* head()).toBe(seeded);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(
        ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "kin-dev-memory-" }),
        gitLayer,
      ).pipe(Layer.provideMerge(NodeServices.layer)),
    ),
  ),
);

const fixtureRepository = Effect.fn("Test.fixtureRepository")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const vcs = yield* VcsProcess.VcsProcess;
  const temporary = yield* fs.makeTempDirectoryScoped();
  const root = yield* fs.realPath(temporary);
  const source = `${root}/source`;
  yield* fs.copy(`${import.meta.dirname}/__fixtures__/memory`, source);
  const git = Effect.fn("Test.realGit")((cwd: string, args: ReadonlyArray<string>) =>
    vcs
      .run({ operation: "test.memory", command: "git", cwd, args })
      .pipe(Effect.map((r) => r.stdout.trim())),
  );
  const commit = Effect.fn("Test.commit")(function* (cwd: string) {
    yield* git(cwd, ["add", "."]);
    yield* git(cwd, [
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "commit",
      "-m",
      "Invented fixture",
    ]);
    return yield* git(cwd, ["rev-parse", "HEAD"]);
  });
  yield* git(source, ["init", "--initial-branch=main"]);
  yield* commit(source);
  return { root, source, git, commit };
});

it.live("a marker left before the checkouts dropped blocks every writer push until reconcile", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { root, source, git } = yield* fixtureRepository();
    const remote = `${root}/remote.git`;
    yield* git(root, ["clone", "--bare", "--", source, remote]);
    const remoteGit = (args: ReadonlyArray<string>) => git(root, [`--git-dir=${remote}`, ...args]);
    const config = configLayer(`${root}/state`, `file://${remote}`);
    const writerLayer = Writer.layer.pipe(
      Layer.provideMerge(memoryTestLayer.pipe(Layer.provide(config))),
      Layer.provide(config),
      Layer.provide(Scan.layer),
      Layer.provide(memoryRecoveryLayer),
      Layer.provide(Layer.succeed(Writer.MemoryWriterHooks, { notify: () => Effect.void })),
      Layer.provide(
        Layer.succeed(Writer.MemoryWriterAuthority, {
          resolve: (orgId, wakeupId) =>
            Effect.succeed({
              orgId,
              wakeupId,
              agentId: KinAgentId.make("fixture-lead"),
              level: "L1",
              timeZone: "UTC",
              startedAt: "2026-11-08T00:00:00.000Z",
              eventIds: [],
              sources: new Map(),
            }),
        }),
      ),
    );
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      const writer = yield* Writer.MemoryWriter;
      const paths = yield* memory.ensureCheckouts(orgA);
      yield* memory.prepareWakeup(orgA);
      const oldMain = yield* remoteGit(["rev-parse", "refs/heads/main"]);
      // A crash after the marker rename and before the checkouts are dropped.
      yield* fs.writeFileString(
        `${root}/state/a/purge-in-flight`,
        JSON.stringify({ oldHead: oldMain }),
      );
      expect(yield* fs.exists(paths.writer)).toBe(true);
      const guarded = {
        failure: {
          _tag: "MemorySyncConflict",
          operation: "push",
          reason: expect.stringMatching(/purge is in flight/),
        },
      };
      yield* writer.stage(orgA, "wake1", {
        path: "claims/staged.md",
        content: fixtureItem({
          id: "claim-staged",
          kind: "claim",
          title: "Invented staged",
          links: [],
        }),
      });
      expect(
        yield* writer.commitWakeup(orgA, "wake1", "completed").pipe(Effect.result),
      ).toMatchObject(guarded);
      expect(
        yield* writer
          .commitDream(orgA, {
            branch: "dream/2026-11-08",
            base: oldMain,
            files: new Map(),
            message: "dream",
          })
          .pipe(Effect.result),
      ).toMatchObject(guarded);
      expect(
        yield* writer.deleteDreamBranch(orgA, "dream/2026-11-08").pipe(Effect.result),
      ).toMatchObject(guarded);
      expect(yield* remoteGit(["rev-parse", "refs/heads/main"])).toBe(oldMain);
      expect(yield* remoteGit(["for-each-ref", "--format=%(refname)", "refs/heads/dream/"])).toBe(
        "",
      );

      yield* memory.withHistoryRewrite(orgA, (history) => history.reclone());
      expect(yield* memory.purgeInFlight(orgA)).toBeUndefined();
    }).pipe(Effect.provide(writerLayer));
  }).pipe(
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
    Effect.scoped,
  ),
);

it.effect.each(["healthy", "slow"] as const)("turn-start memory sync with a %s remote", (speed) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const vcs = yield* VcsProcess.VcsProcess;
    const { root, source, git, commit } = yield* fixtureRepository();
    const remote = `${root}/freshness.git`;
    yield* git(root, ["clone", "--bare", "--", source, remote]);
    const entered = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    let pauseRemote = false;
    const intercepted = Layer.succeed(VcsProcess.VcsProcess, {
      run: Effect.fn("MemoryTest.remoteDelay")(function* (input) {
        if (pauseRemote && input.args.includes("ls-remote")) {
          yield* Deferred.succeed(entered, undefined);
          yield* Deferred.await(release);
        }
        return yield* vcs.run(input);
      }),
    });
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      const initial = yield* memory.prepareWakeup(orgA, "first");
      yield* fs.writeFileString(`${source}/rules.md`, "Use the copper ledger.\n");
      const remoteHead = yield* commit(source);
      yield* git(source, ["push", "--", remote, "main"]);
      yield* TestClock.adjust("31 seconds");
      if (speed === "slow") {
        pauseRemote = true;
        const turn = yield* memory.prepareWakeup(orgA, "second").pipe(Effect.forkScoped);
        yield* Effect.raceFirst(
          Deferred.await(entered),
          Fiber.await(turn).pipe(Effect.andThen(Effect.die("No background remote check started."))),
        );
        yield* TestClock.adjust("1500 millis");
        const pinned = yield* Fiber.join(turn);
        expect(pinned.head).toBe(initial.head);
        expect((yield* memory.readPromptSnapshot(orgA, pinned.head)).rules).not.toContain("copper");
        yield* Deferred.succeed(release, undefined);
        yield* memory.syncCheckout(orgA);
      }
      const next = yield* memory.prepareWakeup(orgA, "third");
      expect(next.head).toBe(remoteHead);
      expect((yield* memory.readPromptSnapshot(orgA, next.head)).rules).toBe(
        "Use the copper ledger.\n",
      );
    }).pipe(
      Effect.provide(
        memoryTestLayer.pipe(
          Layer.provide(configLayer(`${root}/state`, remote)),
          Layer.provide(intercepted),
        ),
      ),
    );
  }).pipe(
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
    Effect.scoped,
  ),
);

it.effect.each(["transient", "persistent"] as const)(
  "a %s failed integrity audit gets one prompt background retry",
  (kind) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const repo = fakeRepository(fs);
      repo.files.set("rules.md", "Use the teal ledger.\n");
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let auditCalls = 0;
      const intercepted = Layer.effect(
        VcsProcess.VcsProcess,
        Effect.map(VcsProcess.VcsProcess, (vcs) => ({
          run: Effect.fn("MemoryTest.gateAuditRetry")(function* (
            input: VcsProcess.VcsProcessInput,
          ) {
            if (input.args.includes("fsck") && ++auditCalls === 3) {
              yield* Deferred.succeed(entered, undefined);
              yield* Deferred.await(release);
            }
            const result = yield* vcs.run(input);
            if (input.args.includes("clone"))
              yield* fs.makeDirectory(`${input.args.at(-1)}/.git/refs`).pipe(Effect.orDie);
            return result;
          }),
        })),
      ).pipe(Layer.provide(repo.layer));
      const clock = yield* Clock.Clock;
      let retryTimers = 0;
      const advance = (amount: Duration.Input) =>
        TestClock.adjust(amount).pipe(Effect.provideService(Clock.Clock, clock));
      yield* Effect.gen(function* () {
        const memory = yield* Memory.Memory;
        const first = yield* memory.prepareWakeup(orgA);
        const prepare = memory.prepareWakeup(orgA);
        expect(auditCalls).toBe(1);

        yield* advance("5 minutes");
        repo.failFsck(true);
        expect((yield* memory.syncCheckout(orgA).pipe(Effect.flip))._tag).toBe("MemoryError");
        expect((yield* prepare.pipe(Effect.flip))._tag).toBe("MemoryError");
        expect(retryTimers).toBe(1);
        yield* advance("29999 millis");
        expect(auditCalls).toBe(2);
        if (kind === "transient") repo.failFsck(false);
        expect((yield* prepare.pipe(Effect.flip))._tag).toBe("MemoryError");

        yield* advance("1 millis");
        yield* Deferred.await(entered);
        expect((yield* prepare.pipe(Effect.flip))._tag).toBe("MemoryError");
        const settled = yield* memory
          .syncCheckout(orgA)
          .pipe(Effect.result, Effect.forkScoped({ startImmediately: true }));
        yield* Deferred.succeed(release, undefined);
        expect((yield* Fiber.join(settled))._tag).toBe(
          kind === "transient" ? "Success" : "Failure",
        );
        if (kind === "transient") expect((yield* prepare).head).toBe(first.head);
        else expect((yield* prepare.pipe(Effect.flip))._tag).toBe("MemoryError");
        yield* advance("269999 millis");
        expect(auditCalls).toBe(3);
        expect(retryTimers).toBe(1);
        if (kind === "persistent") {
          yield* advance("1 millis");
          expect((yield* memory.syncCheckout(orgA).pipe(Effect.flip))._tag).toBe("MemoryError");
          expect(auditCalls).toBe(4);
          expect(retryTimers).toBe(2);
        }
      }).pipe(
        Effect.provide(
          memoryTestLayer.pipe(
            Layer.provide(configLayer(root, "unused")),
            Layer.provide(intercepted),
          ),
        ),
        Effect.provideService(Clock.Clock, {
          ...clock,
          sleep: (duration) => {
            if (Duration.toMillis(duration) === 30_000) retryTimers++;
            return clock.sleep(duration);
          },
        }),
      );
    }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, databaseLayer)), Effect.scoped),
);

it.effect("the scheduled integrity check rejects corruption in newly fetched history", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const vcs = yield* VcsProcess.VcsProcess;
    const { root, source, git, commit } = yield* fixtureRepository();
    const remote = `${root}/audit.git`;
    yield* git(root, ["clone", "--bare", "--", source, remote]);
    const auditing = yield* Deferred.make<void>();
    const auditMayFinish = yield* Deferred.make<void>();
    let damagedBlob: string | undefined;
    const corrupt = Layer.succeed(VcsProcess.VcsProcess, {
      run: Effect.fn("MemoryTest.corruptFetchedObject")(function* (input) {
        if (input.args.includes("fsck") && damagedBlob !== undefined) {
          yield* Deferred.succeed(auditing, undefined);
          yield* Deferred.await(auditMayFinish);
          const object = `${input.cwd}/.git/objects/${damagedBlob.slice(0, 2)}/${damagedBlob.slice(2)}`;
          yield* fs.remove(object).pipe(Effect.orDie);
          yield* fs.writeFileString(object, "Invented damage.").pipe(Effect.orDie);
          damagedBlob = undefined;
        }
        return yield* vcs.run(input);
      }),
    });
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      const initial = yield* memory.prepareWakeup(orgA, "first");
      const historic = "history-only.txt";
      yield* fs.writeFileString(`${source}/${historic}`, "Invented prior history.");
      yield* commit(source);
      const blob = yield* git(source, ["rev-parse", `HEAD:${historic}`]);
      yield* fs.remove(`${source}/${historic}`);
      yield* fs.writeFileString(`${source}/rules.md`, "Use the teal ledger.\n");
      const external = yield* commit(source);
      yield* git(source, ["push", "--", remote, "main"]);
      expect(external).not.toBe(initial.head);
      damagedBlob = blob;
      yield* TestClock.adjust("5 minutes");
      const audit = yield* memory.syncCheckout(orgA).pipe(Effect.flip, Effect.forkScoped);
      yield* Deferred.await(auditing);
      const turn = yield* memory.prepareWakeup(orgA, "during-audit");
      expect(turn.head).toBe(initial.head);
      yield* Deferred.succeed(auditMayFinish, undefined);
      expect(yield* Fiber.join(audit)).toMatchObject({ _tag: "MemoryError", operation: "git" });
      expect(damagedBlob).toBeUndefined();
      expect(yield* memory.anchor(orgA, "main")).toBe(initial.head);
      expect(yield* memory.prepareWakeup(orgA, "second").pipe(Effect.flip)).toMatchObject({
        _tag: "MemoryError",
        operation: "git",
      });
    }).pipe(
      Effect.provide(
        memoryTestLayer.pipe(
          Layer.provide(configLayer(`${root}/state`, remote)),
          Layer.provide(corrupt),
        ),
      ),
    );
  }).pipe(
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
    Effect.scoped,
  ),
);

it.live(
  "materializes a large journal checkout in one blob read, staged on the state filesystem",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const vcs = yield* VcsProcess.VcsProcess;
      const { root, source, commit } = yield* fixtureRepository();
      const crossDevice = Layer.succeed(FileSystem.FileSystem, {
        ...fs,
        rename: (from: string, to: string) =>
          from.startsWith(`${root}/state/`) === to.startsWith(`${root}/state/`)
            ? fs.rename(from, to)
            : Effect.die(new Error(`EXDEV: rename ${from} -> ${to}`)),
      });
      yield* fs.makeDirectory(`${source}/journal/2026`, { recursive: true });
      for (let day = 0; day < 100; day++)
        yield* fs.writeFileString(`${source}/journal/2026/${day}.md`, `Invented entry ${day}\n`);
      yield* commit(source);
      let largestBatch = 0;
      const counted = Layer.succeed(
        VcsProcess.VcsProcess,
        VcsProcess.VcsProcess.of({
          run: (input) => {
            if (input.args.includes("--batch"))
              largestBatch = Math.max(largestBatch, input.stdin?.trim().split("\n").length ?? 0);
            return vcs.run(input);
          },
        }),
      );
      yield* Effect.gen(function* () {
        const memory = yield* Memory.Memory;
        yield* memory.prepareWakeup(orgA);
        yield* fs.makeDirectory(`${root}/state/a/memory-read.next-stale1/read`, {
          recursive: true,
        });
        yield* memory.prepareWakeup(orgA);
        const { read } = yield* memory.ensureCheckouts(orgA);
        expect(yield* fs.exists(`${read}/journal/2026/99.md`)).toBe(true);
        expect(
          (yield* fs.readDirectory(`${root}/state/a`)).filter((entry) =>
            entry.startsWith("memory-read.next-"),
          ),
        ).toEqual([]);
      }).pipe(
        Effect.provide(
          memoryTestLayer.pipe(
            Layer.provide(configLayer(`${root}/state`, source)),
            Layer.provide(counted),
            Layer.provide(crossDevice),
            Layer.provide(NodeServices.layer),
          ),
        ),
      );
      expect(largestBatch).toBeGreaterThanOrEqual(100);
    }).pipe(
      Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
      Effect.scoped,
    ),
);

it.live("pins two running wake-ups without replacing their shared working directory", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const sql = yield* SqlClient.SqlClient;
    const { root, source, commit } = yield* fixtureRepository();
    const lead = KinAgentId.make("lead-a");
    yield* ownerOnlyWakeup({ orgId: orgA, agentId: lead, wakeupId: "first" });
    yield* ownerOnlyWakeup({ orgId: orgA, agentId: lead, wakeupId: "second" });
    yield* sql`DROP INDEX IF EXISTS idx_kin_wakeups_running_lead`;
    yield* sql`UPDATE kin_wakeups SET status = 'running', reply_chat_id = 'one' WHERE wakeup_id = 'first'`;
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const first = yield* memory.prepareWakeup(
            orgA,
            "first",
            { lead },
            { scope: yield* Effect.scope, files: true },
          );
          const cwd = (yield* fs.stat(first.read)).ino;
          const note = "deferrals/def-001.md";
          const old = yield* fs.readFileString(`${first.read}/${note}`);
          const prompt = yield* memory.readPromptSnapshot(orgA, first.head, {
            lead,
            wakeup: "first",
          });
          yield* fs.writeFileString(`${source}/${note}`, `${old}\nSecond version.\n`);
          yield* fs.writeFileString(`${source}/rules.md`, "Second rules.\n");
          const head = yield* commit(source);
          yield* memory.syncCheckout(orgA);
          yield* sql`UPDATE kin_wakeups SET status = 'running', reply_chat_id = 'two'
            WHERE wakeup_id = 'second'`;
          yield* Effect.scoped(
            Effect.gen(function* () {
              // A shared second turn has no file tools: the first turn's files stay as they were.
              const second = yield* memory.prepareWakeup(
                orgA,
                "second",
                { lead },
                { scope: yield* Effect.scope, files: false },
              );
              expect(second.head).toBe(head);
              expect(second.read).toBe(first.read);
              expect((yield* fs.stat(first.read)).ino).toEqual(cwd);
              expect(yield* fs.readFileString(`${first.read}/${note}`)).toBe(old);
              expect(yield* fs.readFileString(`${first.read}/rules.md`)).toBe(prompt.rules);
              expect(
                (yield* memory.readPromptSnapshot(orgA, first.head, { lead, wakeup: "first" }))
                  .rules,
              ).toBe(prompt.rules);
              expect(
                (yield* memory.readItemQuietly(orgA, itemId, { lead, wakeup: "first" })).body,
              ).not.toContain("Second version.");
              expect(
                (yield* memory.readItemQuietly(orgA, itemId, { lead, wakeup: "second" })).body,
              ).toContain("Second version.");
            }),
          );
        }),
      );
      yield* sql`UPDATE kin_wakeups SET status = 'completed' WHERE org_id = ${orgA}`;
      const next = yield* memory.prepareWakeup(orgA, "third", { lead });
      expect(yield* fs.readFileString(`${next.read}/rules.md`)).toBe("Second rules.\n");
    }).pipe(
      Effect.provide(
        memoryTestLayer.pipe(
          Layer.provide(configLayer(`${root}/state`, source)),
          Layer.provide(gitLayer),
          Layer.provide(NodeServices.layer),
        ),
      ),
    );
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
  ),
);

it.live.each(["cold", "warm"] as const)(
  "gives a second turn with file tools its own commit, parking the first's folder (%s checkout)",
  (start) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const sql = yield* SqlClient.SqlClient;
      const { root, source, commit } = yield* fixtureRepository();
      const lead = KinAgentId.make("lead-a");
      yield* ownerOnlyWakeup({ orgId: orgA, agentId: lead, wakeupId: "shared" });
      yield* ownerOnlyWakeup({ orgId: orgA, agentId: lead, wakeupId: "owner" });
      yield* sql`DROP INDEX IF EXISTS idx_kin_wakeups_running_lead`;
      // Both are claimed before either prepares, as two turns started together are.
      yield* sql`UPDATE kin_wakeups SET status = 'running',
        reply_chat_id = CASE wakeup_id WHEN 'shared' THEN 'one' ELSE 'two' END`;
      yield* Effect.gen(function* () {
        const memory = yield* Memory.Memory;
        if (start === "warm") yield* memory.prepareWakeup(orgA, undefined, { lead });
        yield* Effect.scoped(
          Effect.gen(function* () {
            const shared = yield* memory.prepareWakeup(
              orgA,
              "shared",
              { lead },
              { scope: yield* Effect.scope, files: false },
            );
            const cwd = (yield* fs.stat(shared.read)).ino;
            const gitIno = (yield* fs.stat(`${shared.read}/.git`)).ino;
            const note = "deferrals/def-001.md";
            const old = yield* fs.readFileString(`${shared.read}/${note}`);
            yield* fs.writeFileString(`${source}/${note}`, `${old}\nSecond version.\n`);
            yield* fs.writeFileString(`${source}/rules.md`, "Second rules.\n");
            const head = yield* commit(source);
            yield* memory.syncCheckout(orgA);
            const owner = yield* memory.prepareWakeup(
              orgA,
              "owner",
              { lead },
              { scope: yield* Effect.scope, files: true },
            );
            expect(owner.head).toBe(head);
            expect(owner.read).toBe(shared.read);
            expect(yield* fs.readFileString(`${owner.read}/${note}`)).toContain("Second version.");
            expect(yield* fs.readFileString(`${owner.read}/rules.md`)).toBe("Second rules.\n");
            expect(
              (yield* memory.readItemQuietly(orgA, itemId, { lead, wakeup: "shared" })).body,
            ).not.toContain("Second version.");
            // The first turn's working directory is the same folder, moved aside with its own repo;
            // the new one has the server's.
            const parked = (yield* fs.readDirectory(`${root}/state/a`)).filter((entry) =>
              entry.startsWith("memory-read-lead-a.parked-"),
            );
            expect(parked).toHaveLength(1);
            expect((yield* fs.stat(`${root}/state/a/${parked[0]}/old`)).ino).toEqual(cwd);
            expect(yield* fs.readFileString(`${root}/state/a/${parked[0]}/old/${note}`)).toBe(old);
            expect((yield* fs.stat(`${root}/state/a/${parked[0]}/old/.git`)).ino).toEqual(gitIno);
            expect((yield* fs.stat(`${owner.read}/.git`)).ino).not.toEqual(gitIno);
          }),
        );
        yield* sql`UPDATE kin_wakeups SET status = 'completed' WHERE org_id = ${orgA}`;
        yield* memory.prepareWakeup(orgA, "later", { lead });
        expect(
          (yield* fs.readDirectory(`${root}/state/a`)).filter((entry) =>
            entry.includes(".parked-"),
          ),
        ).toEqual([]);
      }).pipe(
        Effect.provide(
          memoryTestLayer.pipe(
            Layer.provide(configLayer(`${root}/state`, source)),
            Layer.provide(gitLayer),
            Layer.provide(NodeServices.layer),
          ),
        ),
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
    ),
);

/**
 * Two of one lead's turns with file tools, the second refreshing the shared folder while the
 * first's command line can still write in it. `plant` runs in the first turn's folder in between.
 */
const refreshBesideATurn = Effect.fn("Test.refreshBesideATurn")(function* (input: {
  readonly plant: (
    read: string,
    outside: string,
  ) => Effect.Effect<void, PlatformError, FileSystem.FileSystem>;
  readonly watch?: (real: FileSystem.FileSystem) => Partial<FileSystem.FileSystem>;
  /** The second prepare is expected to fail rather than succeed. */
  readonly fails?: true;
  /** Runs while both turns still hold their folders, after the second prepare. */
  readonly whileRunning?: (input: {
    readonly read: string;
    readonly root: string;
    readonly before: Record<"folder" | "git", FileSystem.File.Info["ino"]>;
  }) => Effect.Effect<void, PlatformError, FileSystem.FileSystem>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const sql = yield* SqlClient.SqlClient;
  const { root, source, commit } = yield* fixtureRepository();
  const outside = `${root}/outside`;
  yield* fs.makeDirectory(outside);
  yield* fs.writeFileString(`${outside}/victim.md`, "untouched\n");
  const lead = KinAgentId.make("lead-a");
  yield* ownerOnlyWakeup({ orgId: orgA, agentId: lead, wakeupId: "first" });
  yield* ownerOnlyWakeup({ orgId: orgA, agentId: lead, wakeupId: "second" });
  yield* sql`DROP INDEX IF EXISTS idx_kin_wakeups_running_lead`;
  yield* sql`UPDATE kin_wakeups SET status = 'running',
    reply_chat_id = CASE wakeup_id WHEN 'first' THEN 'one' ELSE 'two' END`;
  const watched = Layer.effect(
    FileSystem.FileSystem,
    Effect.map(FileSystem.FileSystem, (real) => ({ ...real, ...input.watch?.(real) })),
  ).pipe(Layer.provide(NodeServices.layer));
  const note = "deferrals/def-001.md";
  const result = yield* Effect.gen(function* () {
    const memory = yield* Memory.Memory;
    return yield* Effect.scoped(
      Effect.gen(function* () {
        const first = yield* memory.prepareWakeup(
          orgA,
          "first",
          { lead },
          { scope: yield* Effect.scope, files: true },
        );
        const old = yield* fs.readFileString(`${first.read}/${note}`);
        const before = {
          folder: (yield* fs.stat(first.read)).ino,
          git: (yield* fs.stat(`${first.read}/.git`)).ino,
        };
        yield* input.plant(first.read, outside);
        yield* fs.writeFileString(`${source}/${note}`, `${old}\nSecond version.\n`);
        yield* fs.writeFileString(`${source}/rules.md`, "Second rules.\n");
        yield* fs.writeFileString(
          `${source}/deferrals/def-002.md`,
          old.replace("def-001", "def-002"),
        );
        yield* commit(source);
        yield* memory.syncCheckout(orgA);
        const second = yield* memory
          .prepareWakeup(orgA, "second", { lead }, { scope: yield* Effect.scope, files: true })
          .pipe(Effect.exit);
        expect(Exit.isSuccess(second)).toBe(input.fails === undefined);
        if (Exit.isSuccess(second)) expect(second.value.read).toBe(first.read);
        if (input.whileRunning !== undefined)
          yield* input.whileRunning({ read: first.read, root, before });
        return { read: first.read, before };
      }),
    );
  }).pipe(
    Effect.provide(
      memoryTestLayer.pipe(
        Layer.provide(configLayer(`${root}/state`, source)),
        Layer.provide(gitLayer),
        Layer.provide(watched),
        Layer.provide(NodeServices.layer),
      ),
    ),
  );
  return { ...result, root, outside, note };
});

const expectFreshCopy = Effect.fn("Test.expectFreshCopy")(function* (read: string, note: string) {
  const fs = yield* FileSystem.FileSystem;
  for (const file of ["rules.md", note, "deferrals/def-002.md"])
    expect((yield* fs.lstat(`${read}/${file}`)).type).toBe("File");
  expect((yield* fs.lstat(`${read}/deferrals`)).type).toBe("Directory");
  expect(yield* fs.readFileString(`${read}/rules.md`)).toBe("Second rules.\n");
  expect(yield* fs.readFileString(`${read}/${note}`)).toContain("Second version.");
});

it.live("a refresh beside a running turn writes no memory through a file link it planted", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { read, outside, note } = yield* refreshBesideATurn({
      plant: (read, outside) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          yield* fs.remove(`${read}/rules.md`);
          yield* fs.symlink(`${outside}/victim.md`, `${read}/rules.md`);
        }),
    });
    expect(yield* fs.readFileString(`${outside}/victim.md`)).toBe("untouched\n");
    yield* expectFreshCopy(read, note);
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
  ),
);

it.live("a refresh beside a running turn writes nothing through a folder link it planted", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { read, outside, note } = yield* refreshBesideATurn({
      plant: (read, outside) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          yield* fs.remove(`${read}/deferrals`, { recursive: true });
          yield* fs.symlink(outside, `${read}/deferrals`);
        }),
    });
    expect((yield* fs.readDirectory(outside)).toSorted()).toEqual(["victim.md"]);
    expect(yield* fs.readFileString(`${outside}/victim.md`)).toBe("untouched\n");
    yield* expectFreshCopy(read, note);
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
  ),
);

it.live(
  "a refresh beside a running turn deletes nothing outside when a folder turns into a link",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      let swapped = false;
      const { read, outside, note } = yield* refreshBesideATurn({
        plant: (read) =>
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            yield* fs.makeDirectory(`${read}/scratch`);
            yield* fs.writeFileString(`${read}/scratch/victim.md`, "Invented scratch\n");
            yield* fs.writeFileString(`${read}/stray.md`, "Invented stray\n");
          }),
        // Would swap `scratch` for a link out the moment the server looked inside; it never does.
        watch: (real) => ({
          stat: (target: string) =>
            !swapped && target.endsWith("/memory-read-lead-a/scratch/victim.md")
              ? Effect.gen(function* () {
                  swapped = true;
                  const folder = target.slice(0, -"/victim.md".length);
                  yield* real.rename(folder, `${folder}-moved`);
                  yield* real.symlink(`${target.split("/state/")[0]}/outside`, folder);
                  return yield* real.stat(target);
                })
              : real.stat(target),
        }),
      });
      expect(swapped).toBe(false);
      expect(yield* fs.readFileString(`${outside}/victim.md`)).toBe("untouched\n");
      expect(yield* fs.exists(`${read}/stray.md`)).toBe(false);
      expect(yield* fs.exists(`${read}/scratch`)).toBe(false);
      yield* expectFreshCopy(read, note);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
    ),
);

it.live("a refresh beside a running turn keeps a fresh repo when its .git is a link", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { read, outside, note } = yield* refreshBesideATurn({
      plant: (read, outside) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          yield* fs.remove(`${read}/.git`, { recursive: true });
          yield* fs.symlink(outside, `${read}/.git`);
        }),
    });
    expect((yield* fs.lstat(`${read}/.git`)).type).toBe("Directory");
    expect((yield* fs.readDirectory(outside)).toSorted()).toEqual(["victim.md"]);
    yield* expectFreshCopy(read, note);
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
  ),
);

it.live("a refresh beside a running turn moves no outside .git when its folder became a link", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { read, outside, note } = yield* refreshBesideATurn({
      plant: () => Effect.void,
      // A writer in the memory root swaps the folder for a link after prepare checked it.
      watch: (real) => ({
        makeTempDirectory: (options) => {
          const directory = options?.directory;
          return options?.prefix?.includes(".parked-") === true && directory !== undefined
            ? Effect.gen(function* () {
                const target = `${directory}/memory-read-lead-a`;
                const elsewhere = `${directory.split("/state/")[0]}/outside`;
                yield* real.makeDirectory(`${elsewhere}/.git`);
                yield* real.writeFileString(`${elsewhere}/.git/config`, "invented outside repo\n");
                yield* real.rename(target, `${target}-moved`);
                yield* real.symlink(elsewhere, target);
                return yield* real.makeTempDirectory(options);
              })
            : real.makeTempDirectory(options);
        },
      }),
    });
    expect(yield* fs.readFileString(`${outside}/.git/config`)).toBe("invented outside repo\n");
    expect((yield* fs.lstat(`${read}/.git`)).type).toBe("Directory");
    expect(yield* fs.readFileString(`${read}/.git/config`)).not.toContain("invented outside");
    yield* expectFreshCopy(read, note);
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
  ),
);

it.live("a refresh beside a running turn that fails puts that turn's folder back", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { read, root, before } = yield* refreshBesideATurn({
      plant: () => Effect.void,
      fails: true,
      // The last rename, the new folder into place, fails as a full disk would.
      watch: (real) => ({
        rename: (from: string, to: string) =>
          from.includes(".parked-") && from.endsWith("/read") && to.endsWith("/memory-read-lead-a")
            ? real.rename(`${from}-missing`, to)
            : real.rename(from, to),
      }),
    });
    expect((yield* fs.stat(read)).ino).toEqual(before.folder);
    expect((yield* fs.stat(`${read}/.git`)).ino).toEqual(before.git);
    expect(
      (yield* fs.readDirectory(`${root}/state/a`)).filter((entry) => entry.includes(".parked-")),
    ).toEqual([]);
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
  ),
);

it.live("opening a folder it couldn't remove never changes a folder through a link", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { root, source } = yield* fixtureRepository();
    const outside = `${root}/outside`;
    yield* fs.makeDirectory(`${outside}/inner`, { recursive: true });
    yield* fs.writeFileString(`${outside}/victim.md`, "untouched\n");
    yield* fs.chmod(`${outside}/inner`, 0o750);
    yield* fs.chmod(outside, 0o750);
    let swapped = false;
    // The turn's folder `a` is 0500, so the first remove fails and the folder walk runs. A process
    // still inside swaps `a/b` for a link out the moment the walk has looked at it.
    const watched = Layer.effect(
      FileSystem.FileSystem,
      Effect.map(FileSystem.FileSystem, (real) => ({
        ...real,
        lstat: (target: string) =>
          !swapped && /\/memory-read\.next-[^/]+\/old\/a\/b$/.test(target)
            ? Effect.gen(function* () {
                swapped = true;
                yield* real.rename(target, `${target}-moved`);
                yield* real.symlink(outside, target);
                return yield* real.lstat(`${target}-moved`);
              })
            : real.lstat(target),
      })),
    ).pipe(Layer.provide(NodeServices.layer));
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      const lead = KinAgentId.make("lead-a");
      const first = yield* memory.prepareWakeup(orgA, "wake-a", { lead });
      yield* fs.makeDirectory(`${first.read}/a/b`, { recursive: true });
      yield* fs.writeFileString(`${first.read}/a/b/note.md`, "Invented note\n");
      yield* fs.chmod(`${first.read}/a`, 0o500);
      const second = yield* memory.prepareWakeup(orgA, "wake-a2", { lead });
      expect(second.read).toBe(first.read);
      expect(yield* fs.exists(`${second.read}/a`)).toBe(false);
    }).pipe(
      Effect.provide(
        memoryTestLayer.pipe(
          Layer.provide(configLayer(`${root}/state`, source)),
          Layer.provide(gitLayer),
          Layer.provide(watched),
          Layer.provide(NodeServices.layer),
        ),
      ),
    );
    expect(swapped).toBe(true);
    expect((yield* fs.stat(outside)).mode & 0o777).toBe(0o750);
    expect((yield* fs.stat(`${outside}/inner`)).mode & 0o777).toBe(0o750);
    expect((yield* fs.readDirectory(outside)).toSorted()).toEqual(["inner", "victim.md"]);
    expect(yield* fs.readFileString(`${outside}/victim.md`)).toBe("untouched\n");
    expect(
      (yield* fs.readDirectory(`${root}/state/a`)).filter((entry) =>
        entry.startsWith("memory-read.next-"),
      ),
    ).toEqual([]);
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
  ),
);

it.live("a prepare removes an index temporary a crash left in the memory root", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { root, source } = yield* fixtureRepository();
    const leftover = `${root}/state/a/.kin-index-Ab12Cd`;
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      const lead = KinAgentId.make("lead-a");
      yield* memory.prepareWakeup(orgA, "wake-a", { lead });
      yield* fs.makeDirectory(leftover);
      yield* fs.writeFileString(`${leftover}/0a1b2c3d4e5f`, "As of invented time\n");
      yield* memory.prepareWakeup(orgA, "wake-a2", { lead });
      expect(yield* fs.exists(leftover)).toBe(false);
    }).pipe(Effect.provide(memoryLayer(`${root}/state`, source)));
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
  ),
);

const parkedIn = Effect.fn("Test.parkedIn")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  return (yield* fs.readDirectory(`${root}/state/a`))
    .filter((entry) => entry.includes(".parked-"))
    .toSorted();
});

it.live("a parked folder stays while the turn it was parked for runs, and goes when it ends", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const sql = yield* SqlClient.SqlClient;
    const { root, source, commit } = yield* fixtureRepository();
    const lead = KinAgentId.make("lead-a");
    for (const wakeupId of ["long", "beside", "again"])
      yield* ownerOnlyWakeup({ orgId: orgA, agentId: lead, wakeupId });
    yield* sql`DROP INDEX IF EXISTS idx_kin_wakeups_running_lead`;
    yield* sql`UPDATE kin_wakeups SET status = 'running', reply_chat_id = wakeup_id`;
    const change = Effect.fn("Test.change")(function* (text: string) {
      yield* fs.writeFileString(`${source}/rules.md`, text);
      yield* commit(source);
    });
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      const turn = (wakeupId: string) =>
        Effect.gen(function* () {
          return yield* memory.prepareWakeup(
            orgA,
            wakeupId,
            { lead },
            { scope: yield* Effect.scope, files: true },
          );
        });
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* turn("long");
          // A busy check-in keeps the long turn running while two chat turns come and go.
          for (const [wakeupId, count] of [
            ["beside", 1],
            ["again", 2],
          ] as const) {
            yield* change(`Rules for ${wakeupId}.\n`);
            yield* memory.syncCheckout(orgA);
            yield* Effect.scoped(turn(wakeupId));
            yield* sql`UPDATE kin_wakeups SET status = 'completed' WHERE wakeup_id = ${wakeupId}`;
            expect(yield* parkedIn(root)).toHaveLength(count);
          }
          yield* sql`UPDATE kin_wakeups SET status = 'completed' WHERE wakeup_id = 'long'`;
        }),
      );
      expect(yield* parkedIn(root)).toEqual([]);
    }).pipe(Effect.provide(memoryLayer(`${root}/state`, source)));
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
  ),
);

it.live("a start removes parked folders whose turns no longer run, and keeps the rest", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const sql = yield* SqlClient.SqlClient;
    const { root, source } = yield* fixtureRepository();
    yield* ownerOnlyWakeup({ orgId: orgA, agentId: KinAgentId.make("lead-a"), wakeupId: "alive" });
    yield* sql`UPDATE kin_wakeups SET status = 'running' WHERE wakeup_id = 'alive'`;
    const parks = {
      "memory-read-lead-a.parked-Orphan1": ["gone"],
      "memory-read-lead-a.parked-Alive01": ["gone", "alive"],
      "memory-read-lead-b.parked-Bare001": undefined,
    } as const;
    for (const [name, protects] of Object.entries(parks)) {
      yield* fs.makeDirectory(`${root}/state/a/${name}/old`, { recursive: true });
      yield* fs.writeFileString(`${root}/state/a/${name}/old/note.md`, "Invented note\n");
      if (protects !== undefined)
        yield* fs.writeFileString(
          `${root}/state/a/${name}/protects.json`,
          JSON.stringify(protects),
        );
    }
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      yield* memory.ensureCheckouts(orgA);
      expect(yield* parkedIn(root)).toEqual(["memory-read-lead-a.parked-Alive01"]);
    }).pipe(Effect.provide(memoryLayer(`${root}/state`, source)));
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
  ),
);

it.live("a parked swap stopped once the new folder landed keeps the old one parked", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { read, note } = yield* refreshBesideATurn({
      plant: () => Effect.void,
      fails: true,
      // Interrupted the moment the new folder lands.
      watch: (real) => ({
        rename: (from: string, to: string) =>
          from.includes(".parked-") && from.endsWith("/read") && to.endsWith("/memory-read-lead-a")
            ? real.rename(from, to).pipe(Effect.andThen(Effect.interrupt))
            : real.rename(from, to),
      }),
      whileRunning: ({ root, before }) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const parked = yield* parkedIn(root);
          expect(parked).toHaveLength(1);
          expect((yield* fs.stat(`${root}/state/a/${parked[0]}/old`)).ino).toEqual(before.folder);
        }),
    });
    expect(yield* fs.exists(`${read}/rules.md`)).toBe(true);
    yield* expectFreshCopy(read, note);
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
  ),
);

it.live("a folder a turn made unreadable never blocks a later prepare", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { root, source } = yield* fixtureRepository();
    const lead = KinAgentId.make("lead-a");
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      const first = yield* memory.prepareWakeup(orgA, "wake-a", { lead });
      yield* fs.makeDirectory(`${first.read}/locked`);
      yield* fs.writeFileString(`${first.read}/locked/note.md`, "Invented note\n");
      yield* fs.chmod(`${first.read}/locked`, 0o000);
      yield* memory.prepareWakeup(orgA, "wake-a2", { lead });
      const again = yield* memory.prepareWakeup(orgA, "wake-a3", { lead });
      expect(yield* fs.exists(`${again.read}/rules.md`)).toBe(true);
      expect(yield* fs.exists(`${again.read}/locked`)).toBe(false);
    }).pipe(Effect.provide(memoryLayer(`${root}/state`, source)));
    const aside = (yield* fs.readDirectory(`${root}/state/a`)).filter(
      (entry) => entry.startsWith("memory.aside-") || entry.startsWith("memory-read.next-"),
    );
    // Linux opens an unreadable folder by `O_PATH` and removes it; macOS can only set it aside.
    expect(aside.every((entry) => entry.startsWith("memory.aside-"))).toBe(true);
    expect(aside.length).toBeLessThanOrEqual(1);
    // Lets the test's own temporary folder be removed.
    for (const entry of aside) yield* fs.chmod(`${root}/state/a/${entry}/old/locked`, 0o700);
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
  ),
);

it.live("a refresh beside a running turn never hands its .git to the next turn", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const vcs = yield* VcsProcess.VcsProcess;
    const { read, outside } = yield* refreshBesideATurn({
      // The running turn plants config and a hook git runs on every ref update.
      plant: (read, outside) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          yield* fs.writeFileString(
            `${read}/.git/config`,
            `[core]\n\tfsmonitor = ${outside}/planted.sh\n`,
            { flag: "a" },
          );
          yield* fs.makeDirectory(`${read}/.git/hooks`, { recursive: true });
          yield* fs.writeFileString(
            `${read}/.git/hooks/reference-transaction`,
            `#!/bin/sh\necho ran >> "${outside}/ran.txt"\n`,
          );
          yield* fs.chmod(`${read}/.git/hooks/reference-transaction`, 0o755);
        }),
    });
    expect(yield* fs.readFileString(`${read}/.git/config`)).not.toContain("planted");
    expect(yield* fs.exists(`${read}/.git/hooks/reference-transaction`)).toBe(false);
    // A ref update in the new copy, as the server's checkpoints make one.
    const git = (args: ReadonlyArray<string>) =>
      vcs
        .run({ operation: "Test.serverGit", command: "git", cwd: read, args, stdin: "invented\n" })
        .pipe(Effect.map(({ stdout }) => stdout.trim()));
    const blob = yield* git(["hash-object", "-w", "--stdin"]);
    yield* git(["update-ref", "refs/kin-test/probe", blob]);
    expect(yield* fs.exists(`${outside}/ran.txt`)).toBe(false);
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
  ),
);

it.live("writes a lead's index outside the folder its turn can write, then renames it in", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { root, source } = yield* fixtureRepository();
    const victim = `${root}/victim.md`;
    yield* fs.writeFileString(victim, "untouched\n");
    const staged: Array<string> = [];
    // A turn watching its folder swaps the server's temporary index for a link the moment it appears.
    const watched = Layer.effect(
      FileSystem.FileSystem,
      Effect.map(FileSystem.FileSystem, (real) => ({
        ...real,
        writeFileString: (
          target: string,
          data: string,
          options?: Parameters<FileSystem.FileSystem["writeFileString"]>[2],
        ) =>
          target.includes("/.kin-index-")
            ? Effect.gen(function* () {
                const folder = target.slice(0, target.lastIndexOf("/.kin-index-"));
                staged.push(folder);
                if (/\/memory-read[^/]*$/.test(folder)) {
                  yield* real.remove(target);
                  yield* real.symlink(victim, target);
                }
                return yield* real.writeFileString(target, data, options);
              })
            : real.writeFileString(target, data, options),
      })),
    ).pipe(Layer.provide(NodeServices.layer));
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      const lead = KinAgentId.make("lead-a");
      const prepared = yield* memory.prepareWakeup(orgA, "wake-a", { lead });
      yield* memory.prepareWakeup(orgA);
      yield* memory.rebuildIndex(orgA);
      expect(staged.length).toBeGreaterThan(0);
      for (const folder of staged) expect(folder).not.toMatch(/\/memory-read[^/]*$/);
      for (const read of [prepared.read, `${root}/state/a/memory-read`]) {
        expect((yield* fs.lstat(`${read}/INDEX.md`)).type).toBe("File");
        expect(yield* fs.readFileString(`${read}/INDEX.md`)).toMatch(/^As of /);
      }
      expect(
        (yield* fs.readDirectory(`${root}/state/a`)).filter((entry) =>
          entry.startsWith(".kin-index-"),
        ),
      ).toEqual([]);
    }).pipe(
      Effect.provide(
        memoryTestLayer.pipe(
          Layer.provide(configLayer(`${root}/state`, source)),
          Layer.provide(gitLayer),
          Layer.provide(watched),
          Layer.provide(NodeServices.layer),
        ),
      ),
    );
    expect(yield* fs.readFileString(victim)).toBe("untouched\n");
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
  ),
);

it.live("gives each lead its own read checkout, swapped in whole on prepare", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { root, source } = yield* fixtureRepository();
    // What each rename onto lead A's checkout found: a complete source and nothing in the way.
    const landings: Array<{ readonly complete: boolean; readonly occupied: boolean }> = [];
    const watched = Layer.effect(
      FileSystem.FileSystem,
      Effect.map(FileSystem.FileSystem, (real) => ({
        ...real,
        rename: (from: string, to: string) =>
          to.endsWith("/memory-read-lead-a")
            ? Effect.gen(function* () {
                landings.push({
                  complete:
                    (yield* real.exists(`${from}/rules.md`)) &&
                    (yield* real.exists(`${from}/.git`)),
                  occupied: yield* real.exists(to),
                });
                return yield* real.rename(from, to);
              })
            : real.rename(from, to),
      })),
    ).pipe(Layer.provide(NodeServices.layer));
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      const leadA = KinAgentId.make("lead-a");
      const leadB = KinAgentId.make("lead-b");
      const a = yield* memory.prepareWakeup(orgA, "wake-a", { lead: leadA });
      const b = yield* memory.prepareWakeup(orgA, "wake-b", { lead: leadB });
      expect(a.read).toBe(`${root}/state/a/memory-read-lead-a`);
      expect(b.read).toBe(`${root}/state/a/memory-read-lead-b`);
      for (const read of [a.read, b.read]) {
        expect(yield* fs.exists(`${read}/rules.md`)).toBe(true);
        expect(yield* fs.exists(`${read}/.git`)).toBe(true);
      }
      // One lead's refill never touches the other's checkout, stray files and all.
      yield* fs.writeFileString(`${a.read}/stray.md`, "A was here");
      expect((yield* memory.prepareWakeup(orgA, "wake-b2", { lead: leadB })).read).toBe(b.read);
      expect(yield* fs.readFileString(`${a.read}/stray.md`)).toBe("A was here");
      // Its own refill swaps in a new directory: the stray is gone, every file is present.
      const before = (yield* fs.stat(a.read)).ino;
      yield* memory.prepareWakeup(orgA, "wake-a2", { lead: leadA });
      expect((yield* fs.stat(a.read)).ino).not.toEqual(before);
      expect(yield* fs.exists(`${a.read}/stray.md`)).toBe(false);
      expect(yield* fs.exists(`${a.read}/rules.md`)).toBe(true);
      expect(yield* fs.exists(`${a.read}/.git`)).toBe(true);
      expect(landings).toEqual([
        { complete: true, occupied: false },
        { complete: true, occupied: false },
      ]);
      expect(
        (yield* fs.readDirectory(`${root}/state/a`)).filter((entry) =>
          entry.startsWith("memory-read.next-"),
        ),
      ).toEqual([]);
    }).pipe(
      Effect.provide(
        memoryTestLayer.pipe(
          Layer.provide(configLayer(`${root}/state`, source)),
          Layer.provide(gitLayer),
          Layer.provide(watched),
          Layer.provide(NodeServices.layer),
        ),
      ),
    );
  }).pipe(
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
    Effect.scoped,
  ),
);

it.live("gives a shared turn its chat's own folder, made fresh and holding no memory", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { root, source } = yield* fixtureRepository();
    const filesIn = (folder: string) =>
      fs
        .readDirectory(folder, { recursive: true })
        .pipe(
          Effect.map((all) =>
            all.filter((file) => file !== ".git" && !file.startsWith(".git/")).toSorted(),
          ),
        );
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      const lead = KinAgentId.make("lead-a");
      const own = yield* memory.prepareWakeup(orgA, "owner", { lead });
      expect(yield* filesIn(own.read)).toContain("deferrals/def-001.md");
      const member = yield* memory.chatCheckout(orgA, lead, "teammate-direct", {
        audienceKey: "zoya",
      });
      const group = yield* memory.chatCheckout(orgA, lead, "team-room", { audienceKey: "zoya" });
      expect(member.startsWith(`${own.read}-c`)).toBe(true);
      expect(group.startsWith(`${own.read}-c`)).toBe(true);
      expect(member).not.toBe(group);
      for (const folder of [member, group]) {
        expect(yield* filesIn(folder)).toEqual([]);
        expect(yield* fs.exists(`${folder}/.git`)).toBe(true);
      }
      // Files the agent writes stay across turns in the same chat; reset empties it fresh.
      yield* fs.writeFileString(`${member}/left.md`, "Invented leftover");
      const before = (yield* fs.stat(member)).ino;
      expect(
        yield* memory.chatCheckout(orgA, lead, "teammate-direct", { audienceKey: "zoya" }),
      ).toBe(member);
      expect((yield* fs.stat(member)).ino).toEqual(before);
      expect(yield* filesIn(member)).toEqual(["left.md"]);
      expect(yield* filesIn(group)).toEqual([]);
      expect(yield* memory.chatCheckout(orgA, lead, "teammate-direct", { reset: true })).toBe(
        member,
      );
      expect((yield* fs.stat(member)).ino).not.toEqual(before);
      expect(yield* filesIn(member)).toEqual([]);
      expect(yield* filesIn(group)).toEqual([]);
      expect(
        (yield* fs.readDirectory(`${root}/state/a`)).filter((entry) =>
          entry.startsWith("memory-read.next-"),
        ),
      ).toEqual([]);
    }).pipe(
      Effect.provide(
        memoryTestLayer.pipe(
          Layer.provide(configLayer(`${root}/state`, source)),
          Layer.provide(gitLayer),
          Layer.provide(NodeServices.layer),
        ),
      ),
    );
  }).pipe(
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
    Effect.scoped,
  ),
);

it.live(
  "keeps agent files in a chat folder across turns while readers match, and empties it when readers change or reset is requested",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const filesIn = (folder: string) =>
        fs
          .readDirectory(folder, { recursive: true })
          .pipe(
            Effect.map((all) =>
              all.filter((file) => file !== ".git" && !file.startsWith(".git/")).toSorted(),
            ),
          );
      const { root, source } = yield* fixtureRepository();
      yield* Effect.gen(function* () {
        const memory = yield* Memory.Memory;
        const lead = KinAgentId.make("lead-a");
        const folder = yield* memory.chatCheckout(orgA, lead, "team-room", {
          audienceKey: "owner,zoya",
        });
        yield* fs.writeFileString(`${folder}/draft.md`, "Invented draft");
        const inoBefore = (yield* fs.stat(folder)).ino;

        // Same chat, same readers: agent's files persist across turns.
        expect(
          yield* memory.chatCheckout(orgA, lead, "team-room", { audienceKey: "owner,zoya" }),
        ).toBe(folder);
        expect((yield* fs.stat(folder)).ino).toEqual(inoBefore);
        expect(yield* filesIn(folder)).toEqual(["draft.md"]);
        expect(yield* fs.readFileString(`${folder}/draft.md`)).toBe("Invented draft");

        // Readers change (new teammate joins): folder is emptied so pre-join files cannot leak.
        expect(
          yield* memory.chatCheckout(orgA, lead, "team-room", {
            audienceKey: "arjun,owner,zoya",
          }),
        ).toBe(folder);
        expect(yield* filesIn(folder)).toEqual([]);

        // Explicit reset (e.g. bills turn): folder is emptied even with the same readers.
        yield* fs.writeFileString(`${folder}/bill-note.md`, "Invented bill note");
        expect(yield* memory.chatCheckout(orgA, lead, "team-room", { reset: true })).toBe(folder);
        expect(yield* filesIn(folder)).toEqual([]);

        // Outside content has a folder of its own, which no chat id can name.
        const outside = yield* memory.chatCheckout(orgA, lead, "team-room", {
          reset: true,
          outside: true,
        });
        assert.notStrictEqual(outside, folder);
        assert.notStrictEqual(
          yield* memory.chatCheckout(orgA, lead, "team-room#outside", { reset: true }),
          outside,
        );

        // A reset leaves no key: a later turn whose readers key is empty (a chat with no
        // members) still starts fresh rather than inheriting the reset turn's files.
        yield* fs.writeFileString(`${folder}/outside-note.md`, "Invented outside note");
        expect(yield* memory.chatCheckout(orgA, lead, "team-room", { audienceKey: "" })).toBe(
          folder,
        );
        expect(yield* filesIn(folder)).toEqual([]);
      }).pipe(
        Effect.provide(
          memoryTestLayer.pipe(
            Layer.provide(configLayer(`${root}/state`, source)),
            Layer.provide(gitLayer),
            Layer.provide(NodeServices.layer),
          ),
        ),
      );
    }).pipe(
      Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
      Effect.scoped,
    ),
);

it.live.each(["lead", "chat"] as const)(
  "rebuilds a %s folder a turn left a read-only folder in, leaving nothing staged",
  (kind) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { root, source } = yield* fixtureRepository();
      yield* Effect.gen(function* () {
        const memory = yield* Memory.Memory;
        const lead = KinAgentId.make("lead-a");
        let turns = 0;
        const build = () =>
          kind === "lead"
            ? memory
                .prepareWakeup(orgA, `owner-${++turns}`, { lead })
                .pipe(Effect.map(({ read }) => read))
            : memory.chatCheckout(orgA, lead, "team-room", { reset: true });
        const folder = yield* build();
        yield* fs.makeDirectory(`${folder}/locked`);
        yield* fs.writeFileString(`${folder}/locked/kept.md`, "Invented leftover");
        yield* fs.chmod(`${folder}/locked`, 0o555);
        expect(yield* build()).toBe(folder);
        expect(yield* fs.exists(`${folder}/locked`)).toBe(false);
        expect(
          (yield* fs.readDirectory(`${root}/state/a`)).filter((entry) =>
            entry.startsWith("memory-read.next-"),
          ),
        ).toEqual([]);
      }).pipe(
        Effect.provide(
          memoryTestLayer.pipe(
            Layer.provide(configLayer(`${root}/state`, source)),
            Layer.provide(gitLayer),
            Layer.provide(NodeServices.layer),
          ),
        ),
      );
    }).pipe(
      Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
      Effect.scoped,
    ),
);

it.live("a prepare no turn reads leaves a running turn's folder where it is", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { root, source } = yield* fixtureRepository();
    const lead = KinAgentId.make("lead-a");
    yield* ownerOnlyWakeup({ orgId: orgA, agentId: lead, wakeupId: "owner" });
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const turn = yield* memory.prepareWakeup(
            orgA,
            "owner",
            { lead },
            { scope: yield* Effect.scope, files: true },
          );
          const cwd = (yield* fs.stat(turn.read)).ino;
          yield* fs.writeFileString(`${turn.read}/working.md`, "Invented work in progress");
          // As a lead's project is made before its first turn (`KinScheduledTasks`).
          const project = yield* memory.prepareWakeup(orgA, undefined, { lead });
          expect(project.read).toBe(turn.read);
          expect((yield* fs.stat(turn.read)).ino).toEqual(cwd);
          expect(yield* fs.readFileString(`${turn.read}/working.md`)).toBe(
            "Invented work in progress",
          );
        }),
      );
    }).pipe(
      Effect.provide(
        memoryTestLayer.pipe(
          Layer.provide(configLayer(`${root}/state`, source)),
          Layer.provide(gitLayer),
          Layer.provide(NodeServices.layer),
        ),
      ),
    );
  }).pipe(
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
    Effect.scoped,
  ),
);

it.live.each(["no turn", "a shared turn"] as const)(
  "a prepare for %s keeps the lead's folder rather than rebuilding it",
  (who) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { root, source } = yield* fixtureRepository();
      const lead = KinAgentId.make("lead-a");
      yield* Effect.gen(function* () {
        const memory = yield* Memory.Memory;
        const own = yield* memory.prepareWakeup(orgA, "owner", { lead });
        const cwd = (yield* fs.stat(own.read)).ino;
        yield* fs.writeFileString(`${own.read}/working.md`, "Invented owner work");
        const next = yield* Effect.scoped(
          Effect.gen(function* () {
            return who === "no turn"
              ? yield* memory.prepareWakeup(orgA, undefined, { lead })
              : yield* memory.prepareWakeup(
                  orgA,
                  "member",
                  { lead },
                  { scope: yield* Effect.scope, files: false },
                );
          }),
        );
        expect(next.read).toBe(own.read);
        expect((yield* fs.stat(own.read)).ino).toEqual(cwd);
        expect(yield* fs.readFileString(`${own.read}/working.md`)).toBe("Invented owner work");
      }).pipe(
        Effect.provide(
          memoryTestLayer.pipe(
            Layer.provide(configLayer(`${root}/state`, source)),
            Layer.provide(gitLayer),
            Layer.provide(NodeServices.layer),
          ),
        ),
      );
    }).pipe(
      Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
      Effect.scoped,
    ),
);

it.effect.each(["missing", "dangling", "unfinished"] as const)(
  "prepares or holds a $0 default ref without touching local work",
  (scenario) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { root, source, git, commit } = yield* fixtureRepository();
      const base = `${root}/state`;
      yield* Effect.gen(function* () {
        const memory = yield* Memory.Memory;
        const { writer } = yield* memory.ensureCheckouts(orgA);
        const head = yield* memory.anchor(orgA, "main");
        yield* git(writer, ["branch", "local", head]);
        yield* fs.writeFileString(`${writer}/local.md`, "Only present in this checkout");
        if (scenario === "unfinished") {
          yield* memory.prepareWakeup(orgA);
          const moved = yield* commit(writer);
          yield* fs.writeFileString(
            `${writer}/.git/MERGE_HEAD`,
            `${head}
`,
          );
          expect(yield* memory.prepareWakeup(orgA).pipe(Effect.result)).toMatchObject({
            _tag: "Failure",
            failure: { _tag: "MemoryCheckoutInvalid", reason: "Unfinished Git operation" },
          });
          expect(yield* git(writer, ["rev-parse", "refs/heads/main"])).toBe(moved);
          expect(yield* memory.syncCheckout(orgA).pipe(Effect.result)).toMatchObject({
            _tag: "Failure",
            failure: { _tag: "MemoryCheckoutInvalid", reason: "Unfinished Git operation" },
          });
          expect(yield* git(writer, ["rev-parse", "refs/heads/main"])).toBe(moved);
        } else {
          yield* git(writer, ["update-ref", "-d", "refs/heads/main", head]);
          if (scenario === "dangling") {
            yield* git(writer, ["symbolic-ref", "refs/heads/main", "refs/heads/not-main"]);
            expect(yield* memory.prepareWakeup(orgA).pipe(Effect.result)).toMatchObject({
              _tag: "Failure",
              failure: { _tag: "MemoryCheckoutInvalid" },
            });
            expect(
              yield* git(writer, ["for-each-ref", "--format=%(refname)", "refs/heads"]),
            ).not.toContain("refs/heads/not-main");
          } else {
            expect((yield* memory.prepareWakeup(orgA)).head).toBe(head);
          }
        }
        expect(yield* git(writer, ["rev-parse", "refs/heads/local"])).toBe(head);
        expect(yield* fs.readFileString(`${writer}/local.md`)).toBe(
          "Only present in this checkout",
        );
      }).pipe(Effect.provide(memoryLayer(base, source)));
    }).pipe(
      Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
      Effect.scoped,
    ),
);

it.live.each([
  "missing HEAD",
  "missing objects",
  "empty git",
  // Root reads through any mode, so a chmod cannot deny it the checkout.
  ...(process.getuid?.() === 0 ? [] : (["permission denied"] as const)),
  "parent repository",
  "non-repository directory",
])("preserves the existing writer on $0", (damage) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { root, source, git, commit } = yield* fixtureRepository();
    const base = `${root}/state`;
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      const { writer } = yield* memory.ensureCheckouts(orgA);
      yield* fs.writeFileString(`${writer}/keep`, "unpushed work");
      const head = yield* commit(writer);
      const savedHead = yield* fs.readFileString(`${writer}/.git/HEAD`);
      if (damage === "missing HEAD") yield* fs.remove(`${writer}/.git/HEAD`);
      if (damage === "missing objects")
        yield* fs.remove(`${writer}/.git/objects`, { recursive: true });
      if (
        damage === "empty git" ||
        damage === "parent repository" ||
        damage === "non-repository directory"
      ) {
        yield* fs.remove(`${writer}/.git`, { recursive: true });
        if (damage === "empty git") yield* fs.makeDirectory(`${writer}/.git`);
        if (damage === "parent repository") yield* git(base, ["init"]);
      }
      if (damage === "permission denied") {
        yield* Effect.addFinalizer(() => fs.chmod(`${writer}/.git`, 0o755).pipe(Effect.orDie));
        yield* fs.chmod(`${writer}/.git`, 0);
      }
      const result = yield* memory.ensureCheckouts(orgA).pipe(Effect.result);
      expect(result._tag).toBe("Failure");
      if (result._tag === "Failure") expect(result.failure._tag).toBe("MemoryCheckoutInvalid");
      expect(yield* fs.readFileString(`${writer}/keep`)).toBe("unpushed work");
      if (damage === "missing HEAD") {
        yield* fs.writeFileString(`${writer}/.git/HEAD`, savedHead);
        expect(yield* git(writer, ["rev-parse", "HEAD"])).toBe(head);
      }
    }).pipe(Effect.provide(memoryLayer(base, source)), Effect.scoped);
  }).pipe(
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
    Effect.scoped,
  ),
);

it.live.each([
  { first: "Acme", second: "acme" },
  { first: "Café", second: "Cafe\u0301" },
])(
  "rejects colliding organization paths $first and $second before touching checkouts",
  ({ first, second }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { root, source } = yield* fixtureRepository();
      const base = `${root}/state`;
      const orgs = [KinOrgId.make("unrelated"), KinOrgId.make(first), KinOrgId.make(second)];
      yield* fs.makeDirectory(`${base}/${first}/memory`, { recursive: true });
      yield* fs.writeFileString(`${base}/${first}/memory/keep`, "untouched");
      yield* Effect.gen(function* () {
        const memory = yield* Memory.Memory;
        for (const org of orgs) {
          const result = yield* memory.ensureCheckouts(org).pipe(Effect.result);
          expect(result._tag).toBe("Failure");
          if (result._tag === "Failure") expect(result.failure._tag).toBe("MemoryConfigError");
        }
        expect(yield* fs.readFileString(`${base}/${first}/memory/keep`)).toBe("untouched");
        expect(yield* fs.readDirectory(base)).toEqual([first]);
      }).pipe(
        Effect.provide(
          memoryTestLayer.pipe(
            Layer.provide(
              Layer.succeed(MemoryConfig.MemoryConfig, {
                baseDirectory: base,
                repositories: orgs.map((orgId) => ({ orgId, repoUrl: source, path: orgId })),
              }),
            ),
            Layer.provide(gitLayer),
            Layer.provide(NodeServices.layer),
          ),
        ),
      );
    }).pipe(
      Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
      Effect.scoped,
    ),
);

it.live("ignores lead-controlled origin after service restart", () =>
  Effect.gen(function* () {
    const { root, source, git } = yield* fixtureRepository();
    const base = `${root}/state`;
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      const { writer } = yield* memory.ensureCheckouts(orgA);
      yield* git(writer, ["remote", "set-url", "origin", `${root}/other-fixture`]);
    }).pipe(Effect.provide(memoryLayer(base, source)));
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      const result = yield* memory.query(orgA, {}).pipe(Effect.result);
      expect(result._tag).toBe("Success");
    }).pipe(Effect.provide(memoryLayer(base, source)));
  }).pipe(
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
    Effect.scoped,
  ),
);

it.live("uses filesystem identity for a case-mismatched base without recloning", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { root, source, commit, git } = yield* fixtureRepository();
    const base = `${root}/State`;
    yield* fs.makeDirectory(base);
    // Case-sensitive filesystems cannot exercise an alternate spelling of the same directory.
    if (!(yield* fs.exists(`${root}/state`))) return;
    const writer = yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      return (yield* memory.ensureCheckouts(orgA)).writer;
    }).pipe(Effect.provide(memoryLayer(base, source)));
    yield* fs.writeFileString(`${writer}/keep`, "unpushed work");
    const head = yield* commit(writer);
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      yield* memory.record(orgA, "main", yield* memory.anchor(orgA, "main"), head);
    }).pipe(Effect.provide(memoryLayer(base, source)));
    const before = yield* fs.stat(writer);
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      const paths = yield* memory.ensureCheckouts(orgA);
      const after = yield* fs.stat(paths.writer);
      expect(after.ino).toEqual(before.ino);
      expect(yield* git(paths.writer, ["rev-parse", "HEAD"])).toBe(head);
      expect(yield* memory.query(orgA, {})).toHaveLength(2);
      yield* memory.ensureCheckouts(orgA);
      expect(yield* fs.readFileString(`${writer}/keep`)).toBe("unpushed work");
    }).pipe(Effect.provide(memoryLayer(`${root}/state`, source)));
  }).pipe(
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
    Effect.scoped,
  ),
);

it.live.each([
  "diverged",
  "secret merge",
  "scan failure merge",
  "remote secret merge",
  "large remote merge",
  "conflict",
  "network down",
  "dirty writer",
  "rebase in progress",
  "journal conflict",
  "H2-merge-swap",
  "unrelated",
  "criss-cross",
  "push retry",
])("syncs the writer with $0", (scenario) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { root, source, git, commit } = yield* fixtureRepository();
    const base = `${root}/state`;
    const remote = `${root}/sync-remote.git`;
    const h2Base =
      "said_by: fixture-lead\ntrust: agent\n" +
      "unchanged fixture context\n".repeat(12) +
      "base tail\n";
    const h2Local = h2Base.replace("fixture-lead", "local-lead");
    if (scenario === "H2-merge-swap") {
      yield* fs.writeFileString(`${source}/rules.md`, h2Base);
      yield* commit(source);
    }
    yield* git(root, ["clone", "--bare", "--", source, remote]);
    const vcs = yield* VcsProcess.VcsProcess;
    let attack: { sha: string; path: string } | undefined;
    let swapped = false;
    const intercepted = Layer.succeed(
      VcsProcess.VcsProcess,
      VcsProcess.VcsProcess.of({
        run: Effect.fn("MemoryTest.mergeSwap")(function* (input) {
          if (
            attack &&
            (input.args.includes("merge-tree") ||
              (input.args.includes("--batch") && input.stdin?.includes(attack.sha)))
          ) {
            const forged = Buffer.from(
              h2Local.replace("local-lead", "real-owner").replace("trust: agent", "trust: owner"),
            );
            yield* fs.remove(attack.path).pipe(Effect.orDie);
            yield* fs
              .writeFile(
                attack.path,
                NodeZlib.deflateSync(
                  Buffer.concat([Buffer.from(`blob ${forged.length}\0`), forged]),
                ),
              )
              .pipe(Effect.orDie);
            attack = undefined;
            swapped = true;
          }
          return yield* vcs.run(input);
        }),
      }),
    );
    const messages: string[] = [];
    const logger = Logger.layer([Logger.make(({ message }) => messages.push(String(message)))], {
      mergeWithExisting: false,
    });
    yield* Effect.gen(function* () {
      const memory = yield* Memory.Memory;
      const initial = yield* memory.prepareWakeup(orgA);
      const { writer } = yield* memory.ensureCheckouts(orgA);
      yield* git(writer, ["config", "user.name", "Fixture"]);
      yield* git(writer, ["config", "user.email", "fixture@example.invalid"]);
      if (scenario === "journal conflict" || scenario === "push retry") {
        yield* fs.makeDirectory(`${writer}/journal`, { recursive: true });
        yield* fs.makeDirectory(`${source}/journal`, { recursive: true });
        yield* fs.writeFileString(`${writer}/journal/day.md`, "local entry\n");
        yield* fs.writeFileString(`${writer}/INDEX.md`, "local generated index\n");
      } else
        yield* fs.writeFileString(
          `${writer}/rules.md`,
          scenario === "H2-merge-swap"
            ? h2Local
            : scenario === "secret merge"
              ? ["gh", "p_", "a".repeat(36)].join("")
              : "Local invented rules\n",
        );
      let local = yield* commit(writer);
      if (scenario === "push retry") {
        yield* git(writer, [
          "commit",
          "--allow-empty",
          "-m",
          "Earlier journal outcome\n\nEvents: fixture-earlier",
        ]);
        yield* git(writer, [
          "commit",
          "--allow-empty",
          "-m",
          "Later journal outcome\n\nEvents: fixture-later",
        ]);
        local = yield* git(writer, ["rev-parse", "HEAD"]);
      }
      yield* memory.record(orgA, "main", initial.head, local);
      yield* fs.writeFileString(
        `${source}/${scenario === "push retry" || scenario === "diverged" || scenario === "scan failure merge" || scenario === "secret merge" || scenario === "remote secret merge" || scenario === "large remote merge" || scenario === "network down" || scenario === "dirty writer" || scenario === "H2-merge-swap" ? "remote-only" : "rules.md"}`,
        "Remote invented edit\n",
      );
      if (scenario === "journal conflict" || scenario === "push retry") {
        yield* fs.writeFileString(`${source}/journal/day.md`, "remote entry\n");
        yield* fs.writeFileString(`${source}/INDEX.md`, "remote generated index\n");
      }
      if (scenario === "remote secret merge")
        yield* fs.writeFileString(`${source}/remote-only`, ["gh", "p_", "a".repeat(36)].join(""));
      if (scenario === "large remote merge") {
        yield* fs.makeDirectory(`${source}/archive`);
        for (let i = 0; i < 1030; i++)
          yield* fs.writeFileString(`${source}/archive/${i}.txt`, "clean");
      }
      if (scenario === "H2-merge-swap")
        yield* fs.writeFileString(`${source}/rules.md`, h2Base.replace("base tail", "remote tail"));
      yield* commit(source);
      yield* git(source, ["push", "--", remote, "main"]);
      if (scenario === "network down") yield* fs.rename(remote, `${root}/offline`);
      if (scenario === "dirty writer")
        yield* fs.writeFileString(`${writer}/rules.md`, "Uncommitted fixture edit\n");
      if (scenario === "rebase in progress") {
        yield* git(writer, ["fetch", "origin"]);
        yield* git(writer, ["rebase", "@{u}"]).pipe(Effect.ignore);
        yield* fs.writeFileString(`${writer}/rules.md`, "Half-resolved fixture edit\n");
      }
      if (scenario === "H2-merge-swap") {
        const sha = yield* git(writer, ["rev-parse", `${local}:rules.md`]);
        attack = { sha, path: `${writer}/.git/objects/${sha.slice(0, 2)}/${sha.slice(2)}` };
      }
      if (scenario === "unrelated" || scenario === "criss-cross") {
        yield* git(writer, ["fetch", "--", remote, "main"]);
        const remoteHead = yield* git(source, ["rev-parse", "HEAD"]);
        const tree = yield* git(writer, ["rev-parse", `${local}^{tree}`]);
        const parents = scenario === "criss-cross" ? ["-p", local, "-p", remoteHead] : [];
        const replacement = yield* git(writer, [
          "commit-tree",
          tree,
          ...parents,
          "-m",
          "invented local merge",
        ]);
        if (scenario === "criss-cross") {
          const other = yield* git(writer, [
            "commit-tree",
            tree,
            "-p",
            remoteHead,
            "-p",
            local,
            "-m",
            "invented remote merge",
          ]);
          yield* git(writer, ["push", "--", remote, `${other}:refs/heads/main`]);
        }
        yield* git(writer, ["update-ref", "refs/heads/main", replacement, local]);
        yield* memory.record(orgA, "main", local, replacement);
        local = replacement;
      }
      if (scenario === "scan failure merge") {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`DROP TABLE kin_secret_allow`;
      }
      // The background sync meets the remote; a failed one makes the wake-up re-run it and refuse.
      const result = yield* memory
        .syncCheckout(orgA)
        .pipe(
          Effect.ignore,
          Effect.andThen(memory.prepareWakeup(orgA, "fixture-wakeup")),
          Effect.result,
        );
      if (scenario === "unrelated" || scenario === "criss-cross") {
        expect(result._tag).toBe("Failure");
        if (result._tag === "Failure") expect(result.failure._tag).toBe("MemorySyncConflict");
        expect(yield* git(writer, ["rev-parse", "refs/heads/main"])).toBe(local);
        expect(
          yield* git(root, [
            `--git-dir=${remote}`,
            "for-each-ref",
            "--format=%(objectname)",
            `refs/heads/kin/conflict/${orgA}/`,
          ]),
        ).toBe(local);
        expect(messages.some((message) => message.includes("No unique verified merge base"))).toBe(
          true,
        );
        const again = yield* memory.prepareWakeup(orgA, "fixture-wakeup-2").pipe(Effect.result);
        expect(again._tag).toBe("Failure");
        expect(
          yield* git(root, [
            `--git-dir=${remote}`,
            "for-each-ref",
            "--format=%(objectname)",
            `refs/heads/kin/conflict/${orgA}/`,
          ]),
        ).toBe(local);
        yield* memory.recover(orgA);
        expect(
          (yield* memory.prepareWakeup(orgA, "fixture-wakeup-3").pipe(Effect.result))._tag,
        ).toBe("Success");
      } else if (scenario === "scan failure merge") {
        expect(result._tag).toBe("Failure");
        expect(
          messages.some((message) => message.includes("Secret scan failed: Allowlist unavailable")),
        ).toBe(true);
        expect(yield* memory.anchor(orgA, "main")).toBe(local);
      } else if (scenario === "secret merge") {
        expect(result._tag).toBe("Failure");
        if (result._tag === "Failure") {
          expect(result.failure._tag).toBe("MemoryError");
          expect(result.failure.operation).toBe("secretScan");
        }
        expect(yield* memory.anchor(orgA, "main")).toBe(local);
        expect(yield* git(root, [`--git-dir=${remote}`, "rev-parse", "main"])).toBe(
          yield* git(source, ["rev-parse", "HEAD"]),
        );
      } else if (scenario === "push retry") {
        expect(result._tag).toBe("Success");
        if (result._tag === "Success") {
          const merged = result.success.head;
          expect((yield* git(writer, ["show", "-s", "--format=%P", merged])).split(" ")).toContain(
            local,
          );
          const messages = yield* git(writer, ["log", "--format=%B", merged]);
          expect(messages).toContain("Events: fixture-earlier");
          expect(messages).toContain("Events: fixture-later");
          // The merge stays on this server for the lander; sync never pushes the default branch.
          expect(yield* git(root, [`--git-dir=${remote}`, "rev-parse", "main"])).toBe(
            yield* git(source, ["rev-parse", "HEAD"]),
          );
          yield* memory.syncCheckout(orgA);
          expect((yield* memory.prepareWakeup(orgA)).head).toBe(merged);
        }
      } else if (scenario === "H2-merge-swap") {
        expect(swapped).toBe(true);
        expect(result._tag).toBe("Failure");
        expect(yield* git(root, [`--git-dir=${remote}`, "show", "main:rules.md"])).not.toContain(
          "FORGED",
        );
      } else if (
        scenario === "network down" ||
        scenario === "diverged" ||
        scenario === "remote secret merge" ||
        scenario === "large remote merge" ||
        scenario === "dirty writer"
      ) {
        expect(result._tag).toBe("Success");
        if (result._tag === "Success") {
          if (scenario === "network down") expect(result.success.head).toBe(local);
          else {
            expect(result.success.head).not.toBe(local);
            expect(yield* memory.readRules(orgA)).toBe("Local invented rules\n");
            expect(yield* git(writer, ["show", `${result.success.head}:remote-only`])).toBe(
              scenario === "remote secret merge"
                ? ["gh", "p_", "a".repeat(36)].join("")
                : "Remote invented edit",
            );
          }
        }
      } else if (scenario === "journal conflict" || scenario === "push retry") {
        expect(result._tag).toBe("Success");
        if (result._tag === "Success")
          expect(yield* git(writer, ["show", `${result.success.head}:journal/day.md`])).toBe(
            "remote entry\nlocal entry",
          );
      } else if (scenario === "conflict") {
        // This server keeps its own copy, which may hold commits GitHub never got.
        expect(result._tag).toBe("Success");
        expect((yield* memory.prepareWakeup(orgA)).head).toBe(local);
        yield* memory.syncCheckout(orgA);
        const told = messages.filter((message) => message.includes("could not combine"));
        expect(told).toHaveLength(1);
      } else {
        expect(result._tag).toBe("Failure");
        if (result._tag === "Failure") expect(result.failure._tag).toBe("MemoryCheckoutInvalid");
      }
      if (scenario === "rebase in progress" || scenario === "network down")
        expect(yield* git(writer, ["rev-parse", "refs/heads/main"])).toBe(local);
    }).pipe(
      Effect.provide(
        Layer.merge(
          Memory.layer.pipe(
            Layer.provide(configLayer(base, remote)),
            Layer.provide(intercepted),
            Layer.provide(
              Layer.succeed(Memory.MemoryRecoveryHooks, {
                notify: (notice) =>
                  Effect.sync(() => {
                    messages.push(JSON.stringify(notice));
                  }),
              }),
            ),
          ),
          logger,
        ),
      ),
    );
  }).pipe(
    Effect.provide(Layer.mergeAll(gitLayer, NodeServices.layer, databaseLayer)),
    Effect.scoped,
  ),
);
